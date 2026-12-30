import { withHome } from "../../../src/lib/ads/client-workspaces";
import { homedir } from "node:os";
// studio_turn job: one conversational turn of Ozzy Studio.
// Restore the session (project tar + agent session file from S3) -> run the EZ Motion agent for ONE turn in a
// child process (run-studio-agent.mjs) -> stream friendly StudioEvent rows -> deliver the newest MP4 the agent
// rendered (watermark + length cap by the engine) -> charge in one transaction -> persist the session.
import { spawn } from "node:child_process";
import { dropMissingAudio, isMissingAudioError, repairAudioAutomation } from "./missing-audio";
import { access, appendFile, copyFile, mkdir, readdir, readFile, rm, rmdir, stat, writeFile } from "node:fs/promises";
import { basename, delimiter, dirname, extname, join, relative } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import {
  STUDIO_MAX_SECONDS,
  StudioTurnPayloadSchema,
  isReferenceAttachment,
  studioKeys,
  type StudioRenderAttachment,
  type StudioPhase,
 steerForOf } from "../../../src/lib/studio/contracts";
import type { Db } from "../db";
import { JobAbortedError } from "../jobs/abort";
import { PermanentJobError, type JobContext, type JobHandler } from "../jobs/context";
import { errMsg, log } from "../log";
import { agentUsage } from "../modules/ezmotion/agent";
import { SPECIALISTS, pipelineMode, playbookNote, specialistPrompt } from "./specialists";
import { hasOwnConcept, isPromoStarterTurn, ownConceptBrief, promoBrief, promoStarterMode, STAGED_MTIME, stagePromoCarrier } from "./promo";
import { promptColors } from "../render/composed/prompt";
import { settleBrandColors } from "../jobs/extract/brand-colors";
// @ts-expect-error plain .mjs helper shared with the agent child process
import { flashSafe } from "../modules/ezmotion/agent/pixel-qa.mjs";
import { isRenderOverload, renderWithRetries } from "./render-retry";
import { waitForTaskRoom } from "../queue/task-budget";
import { isLatestReply, studioWorkdir, waitForEarlierTurns } from "./turn-order";
import { type RenderProgress, ffmpegPath, probe, renderComposition } from "../modules/ezmotion/runtime";
import { Limiter } from "../providers/limiter";
import { pickStudioModel } from "./model-choice";
import { installStudioKit } from "./kit-install";
import { installBrandPhotos } from "./brand-photos";
import { markPhotoWords } from "./photo-words";
import { writeDirection } from "./director";
import { LEAN_BAR, leanExemplar, leanPromoBrief, leanStudioMd, leanTurnPrompt } from "./lean-brief";
import { WATCH_AND_LISTEN } from "./look-rules";
import { installSiteComponents } from "./site-components";
import { compositionMusicCredits, ensureMusic, withMusicCredit } from "./music-fallback";
import { ensureBrandWorld } from "./brand-world";
import { fixCompositionScripts } from "./script-urls";
import { markSteered, queuedMessages, startQueuedSafely, steerText, type QueuedMessage } from "./queued";
import { isWorkStill, PREVIEW_SKIP_DIRS, showsSomething } from "./previews";
import { ownWords, requestSoFar } from "./request";

/** The user says this video is for someone else (a client, a friend), so their own brand must stay out. */

/** Run a kit script with this Node (no shell), 60 s cap. */
function runNode(args: string[], cwd: string, signal?: AbortSignal): Promise<{ code: number; stderr: string }> {
  return new Promise((res) => {
    const p = spawn(process.execPath, args, { cwd, stdio: ["ignore", "ignore", "pipe"], detached: true });
    let err = "";
    const killGroup = () => {
      if (!p.pid) return;
      try { process.kill(-p.pid, "SIGKILL"); } catch { try { p.kill("SIGKILL"); } catch { /* exited */ } }
    };
    const onAbort = () => killGroup();
    const t = setTimeout(killGroup, 60_000);
    t.unref();
    if (signal?.aborted) killGroup();
    else signal?.addEventListener("abort", onAbort, { once: true });
    const cleanup = () => {
      clearTimeout(t);
      signal?.removeEventListener("abort", onAbort);
    };
    p.stderr?.on("data", (d) => { err = (err + String(d)).slice(-2000); });
    p.on("error", (e) => { cleanup(); res({ code: -1, stderr: String(e) }); });
    p.on("close", (code) => { cleanup(); res({ code: code ?? -1, stderr: err }); });
  });
}

export function isForSomeoneElse(text: string): boolean {
  return /\b(for (a|my) client|client'?s (business|brand)|not (for )?my (own )?(business|brand)|don'?t use my (logo|brand|photos|website))/i.test(text);
}

/** Same website (host without www), for matching a brand profile to a launch URL. */
export function sameSite(a: string | null | undefined, b: string | null | undefined): boolean {
  const host = (u: string | null | undefined) => { try { return new URL(String(u)).hostname.replace(/^www\./, "").toLowerCase(); } catch { return null; } };
  const x = host(a), y = host(b);
  return Boolean(x && y && x === y);
}
import { filmSheet, sourceFilm } from "./source-film";
import { reviewSnapshot } from "./review-snapshot";
import { compositionSheet, compositionStyles, editReworkPrompt, exemplarFor, fixConceptPalette, loadExemplar, needsReworkWithQa, reviewTier, type QaNotes, reworkPrompt, tasteCheck, withPaletteNote, writeConcept } from "./creative";
import { candidateNotes, type FrameQa, frameQaSafe, mergeQa, motionSummary, PROMO_MOTION, qaRework } from "./frame-qa";
import { finishExport } from './sound-finish';
import { physicalActions } from './physical-actions';
import { directSound, skipEffects } from './sound-direction';
import { autoSound, bigEvents, compositionCues, soundFinding } from "./sound-qa";
import { namedSites, studioBrandPick } from "./brand-pick";
import { offPalette, paletteNote, videoPalette } from "./palette";
import { guardRoute } from "../jobs/extract/crawl";
import { assertPublicUrl } from "../net/ssrf";
import { chooseStudioBrain, codexWeeklyPctSeen, isCodexLimitError, mimoAtPct, mimoAuth, MIMO_DEFAULT_MODEL, type StudioBrain } from "./brain";
import { type BriefUpload, cleanUploadNames, contentAdsBrief, launchBrief, studioBrief, turnPrompt } from "./brief";
import { chooseBrandProfile } from "./brand-pick";
import { contentAdSites, installContentAds } from "./content-ads";
import { chargeAndRecord, isPaidStudioWorkspace, planTurnCharge } from "./charge";
import { errorReply, friendlyError } from "./failure";
import { failStudioTurn, restartsOf, STUDIO_MAX_RESTARTS, studioTurnMaxAgeMs } from "./stuck";

/** The agent printed nothing (no words, no tool start or end) this long: a hung command or a stalled model call (12 Dec: 53 min). */
export function agentSilenceLimitMs(env: NodeJS.ProcessEnv = process.env): number {
  return Number(env.STUDIO_AGENT_SILENCE_MS) || 20 * 60_000;
}

/** Shown at the top of a reply whose first attempt was cut off by a worker restart (the reset event clears that attempt). */
export const RESTART_NOTE = "Quick heads-up: my studio restarted while I was making this, so I'm building it again from the start. Nothing is charged until your video is done.\n\n";
import { freshAutopilotMessage, retryAutopilotTurn } from "../jobs/autopilot-retry";
import { type StudioEventRow, StudioEventMapper, finalReply, parseChildLine, userFacingText } from "./events";
import { finalizeDelivery, posterFrame, probeMedia, ratioOf } from "./media";
import { type ClipUpload, heroComposition, isTestimonialTurn, wantsShortCut, missingDeliverables, restoreDeliverables, requestedRatios, requestedVariants, testimonialBrief, testimonialTurnNote } from "./testimonial";
import { DELIVERABLES_FILE, type Deliverable, changedComposition, packProject, parseDeliverables, pickDelivered, selectDeliverables, unpackProject, videoFiles } from "./project";
import { livePublisher } from "./live";
import { linkBrowserCache } from "./browser-cache";
import { writeAgentSettings } from "../modules/ezmotion/agent-settings";
import { type TurnTimer, turnTimer } from "./timing";

const HERE = dirname(fileURLToPath(import.meta.url));
const RUNNER = join(HERE, "..", "modules", "ezmotion", "agent", "run-studio-agent.mjs");

const OPT_SHELL = "/opt/headless-shell";

/** Browser for the agent's snapshots: the engine's own Chrome (env), else the image's /opt/headless-shell. */
export function studioBrowserPath(env: NodeJS.ProcessEnv, optShellExists: boolean): string | null {
  return env.HYPERFRAMES_BROWSER_PATH?.trim() || env.PRODUCER_HEADLESS_SHELL_PATH?.trim() || (optShellExists ? OPT_SHELL : null);
}

/** Render progress -> StudioEvent `progress`, at most once per ~1s (forced rows always go out); ETA from frame rate. */
export function progressThrottle(write: (rows: StudioEventRow[]) => void, label: string, now: () => number, everyMs = 1_000) {
  let lastAt = -Infinity;
  let lastPct = -1;
  let firstFrame: { at: number; frame: number } | null = null;
  return {
    emit(p: RenderProgress, force = false): void {
      const t = now();
      if (p.frame !== undefined && p.total && !firstFrame) firstFrame = { at: t, frame: p.frame };
      if (!force && (t - lastAt < everyMs || p.pct <= lastPct)) return;
      let etaSec: number | undefined;
      if (firstFrame && p.frame !== undefined && p.total && p.frame > firstFrame.frame) {
        const perFrame = (t - firstFrame.at) / (p.frame - firstFrame.frame);
        etaSec = Math.max(1, Math.round(((p.total - p.frame) * perFrame) / 1000 + 2));
      }
      lastAt = t;
      lastPct = p.pct;
      write([{ type: "progress", data: { pct: Math.round(p.pct), label, ...(etaSec !== undefined && p.pct < 100 ? { etaSec } : {}) } }]);
    },
  };
}

/** Every rework needs another look before delivery. */
const RECHECK_MS = 2 * 60_000;

/** The builder deadline is not a review veto. Only salvage a real changed draft. */
export function reviewableBuild(result: { ok: boolean; asked: boolean; error?: string }, changed: boolean): boolean {
  return !result.asked && (result.ok || (changed && (result.error === "round budget used up" || result.error === "agent went silent")));
}
/** Render + deliver reserve: ~6 min for the first video, ~3 min for each further one (renders run one after another). */
export function renderReserveMs(renders = 1): number {
  return (6 + 3 * Math.max(0, Math.min(6, renders) - 1)) * 60_000;
}

export function reviewBudgetMs(leftMs: number, renders = 1): number {
  const available = leftMs - renderReserveMs(renders);
  return available >= 30_000 ? available : 0;
}

export function freshReworkPrompt(request: string, path: string, concept: boolean, fixes: string): string {
  return `Read ./studio.md${concept ? " and ./concept.md" : ""} first. The video's composition is ${path || "."}/index.html (already built; keep its structure, words and assets).

User requests in order (later changes override earlier ones; preserve all other constraints):
${request}

Director notes (apply only where consistent with the user requests):
${fixes}`;
}

/** Discovery by mtime is unsafe after rollback: the discarded cut may be newer. */
export function deliverySelection(restored: string | null, newest: string | null, agentFile: string | null) {
  return { comp: restored ?? newest, agentRel: restored ? null : agentFile };
}

export function reworkBudgetMs(leftMs: number, renders = 1): number {
  const b = reviewBudgetMs(leftMs, renders) - RECHECK_MS;
  return b >= 4 * 60_000 ? b : 0;
}

/** Model used when the Codex login refuses the configured one. */
export const STUDIO_FALLBACK_MODEL = "gpt-6.2-sol";
/** Pure: the agent failed because the login's plan doesn't include the model. */
export function modelRefused(error: string | undefined): boolean {
  return /not supported when using Codex with a ChatGPT account|isn't included in your ChatGPT plan|model_not_found|not available through your ChatGPT account/i.test(error ?? "");
}

/** Time kept back from a reviewed new video's build for the director review + one rework. */
export const REVIEW_RESERVE_MS = 15 * 60_000;

export function studioTurnTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  // Sol on high thinking builds in ~20 min (prod 4 Dec); the director review and one rework need ~10-15 more.
  return Number(env.STUDIO_TURN_TIMEOUT_MS) || 40 * 60_000;
}

/** Ordered event writer: rows are inserted in emit order, one insert at a time. */
export function eventWriter(db: Db, sessionId: string, messageId: string) {
  let chain: Promise<unknown> = Promise.resolve();
  const write = (rows: StudioEventRow[]) => {
    chain = chain
      .then(() => db.studioEvent.createMany({ data: rows.map((r) => ({ sessionId, messageId, type: r.type, data: r.data as object })) }))
      .catch((e) => log("warn", "studio event write failed", { error: errMsg(e) }));
  };
  return { write, drain: () => chain };
}

const kindOf = (mime: string): BriefUpload["kind"] => (mime.startsWith("video/") ? "video" : mime.startsWith("image/") ? "image" : mime.startsWith("audio/") ? "audio" : "file");

function attachmentIds(attachments: unknown): string[] {
  if (!Array.isArray(attachments)) return [];
  return attachments.flatMap((a) => (a && typeof a === "object" && typeof (a as { uploadId?: unknown }).uploadId === "string" ? [(a as { uploadId: string }).uploadId] : []));
}

/** StudioMessage.error prefix for a turn whose final render failed (the next turn re-renders). */
export const RENDER_FAILED = "final render failed";

export { errorReply, friendlyError };

export function createStudioTurnHandler(maxConcurrent = Number(process.env.STUDIO_MAX_CONCURRENT) || 3): JobHandler {
  const limiter = new Limiter({ maxConcurrent: Math.max(1, maxConcurrent), maxPerWindow: 10_000, windowMs: 60_000 });
  return (ctx) => limiter.run(async () => {
    try {
      return await studioTurn(ctx);
    } finally {
      await startQueuedSafely(ctx.db, (ctx.job.payload as { sessionId?: unknown } | null)?.sessionId);
    }
  }, ctx.signal);
}

/** The agent's newest memory file under its own HOME (null when it never started). */
async function newestSession(dir: string): Promise<string | null> {
  let best: { p: string; m: number } | null = null;
  const names = await readdir(dirname(dir), { recursive: true }).catch(() => [] as string[]);
  for (const n of names) {
    if (!/\.jsonl(\.gz)?$/.test(n)) continue;
    const p = join(dirname(dir), n);
    const s = await stat(p).catch(() => null);
    if (s?.isFile() && s.size > 0 && (!best || s.mtimeMs > best.m)) best = { p, m: s.mtimeMs };
  }
  return best?.p ?? null;
}

/** Pure: the reply is a progress note, not a finished answer or a question ("I'm checking the roof photos so the ad..."). */
export function stoppedMidWork(text: string): boolean {
  const t = text.trim();
  if (!t || /\?\s*$/.test(t)) return false;
  const last = t.split(/(?<=[.!])\s+/).slice(-2).join(" ");
  return /\b(I['’]m|I am|I['’]ll|I will|let me|now I|next,? I|first,? I)\b[^.!]*\b(check|checking|build|building|mak(e|ing)|work(ing)?|look(ing)?|start(ing)?|creat(e|ing)|render(ing)?|add(ing)?|pull(ing)?|set(ting)? up|put(ting)?|grab(bing)?|review(ing)?)\b/i.test(last)
    && !/\b(here['’]s|is ready|ready to|done|finished|all set|take a look)\b/i.test(last);
}

export async function studioTurn(ctx: JobContext): Promise<unknown> {
  const parsed = StudioTurnPayloadSchema.safeParse(ctx.job.payload);
  if (!parsed.success) throw new PermanentJobError("bad studio_turn payload");
  const { sessionId, userMessageId, assistantMessageId } = parsed.data;
  const { db, storage } = ctx;
  const firstUserMsg = await db.studioMessage.findUnique({ where: { id: userMessageId } });
  // The previous turn may still be winding down (just cancelled): let it save first, then read the session.
  if (firstUserMsg && !(await waitForEarlierTurns(db, { sessionId, jobId: ctx.job.id, createdAt: firstUserMsg.createdAt, signal: ctx.signal }))) {
    log("warn", "studio turn: earlier turn still running, going ahead", { sessionId });
  }
  const session = await db.studioSession.findUnique({ where: { id: sessionId } });
  const asstMsg = await db.studioMessage.findUnique({ where: { id: assistantMessageId } });
  if (!session || !firstUserMsg || !asstMsg) throw new PermanentJobError("studio session or message not found");
  // "error": the sweep (stuck.ts) already told the customer this one failed; running it now would surprise them (and could charge a second video).
  if (asstMsg.status === "cancelled" || asstMsg.status === "done" || asstMsg.status === "error") return { skipped: asstMsg.status };
  // A video for this reply already exists (the worker died after charging, then the job came back): finish the reply, never render or charge again.
  if (await db.studioRender.findFirst({ where: { messageId: assistantMessageId }, select: { id: true } })) {
    await failStudioTurn(db, { sessionId, assistantMessageId, code: "interrupted", note: "re-run after delivery", now: ctx.now() });
    return { skipped: "already_delivered" };
  }
  // Waited hours in the queue (30 Nov: engine frozen ~5h): don't start it now, the customer was told it failed and can make it again.
  const autopilot = ctx.job.payload.autopilot === true && session.autopilotWeek !== null;
  const waited = ctx.now().getTime() - asstMsg.createdAt.getTime();
  if (waited > studioTurnMaxAgeMs(autopilot)) {
    await failStudioTurn(db, { sessionId, assistantMessageId, code: "stale", note: "waited too long in the queue", now: ctx.now() });
    return { skipped: "stale" };
  }
  // Cut off by worker restarts twice already: close it plainly (no charge, "Make it again") instead of a third gamble.
  const restarts = restartsOf(ctx.job.payload);
  if (restarts >= STUDIO_MAX_RESTARTS) {
    await failStudioTurn(db, { sessionId, assistantMessageId, code: "interrupted", note: `restarted ${restarts} times`, now: ctx.now() });
    return { skipped: "restarted" };
  }
  // The user already moved on (a newer reply exists): this older turn must not run, or one chat could be charged twice.
  if (!(await isLatestReply(db, sessionId, assistantMessageId))) {
    await db.studioMessage.updateMany({ where: { id: assistantMessageId, status: { in: ["queued", "streaming"] } }, data: { status: "cancelled" } });
    return { skipped: "superseded" };
  }
  // Monday video: the stored message is a placeholder from when it was queued. Rebuild it from today's data (first run only; a resumed agent keeps its prompt).
  let userMsg = firstUserMsg;
  if (autopilot && !session.agentStateKey) {
    const fresh = await freshAutopilotMessage(db, session.workspaceId, ctx.now()).catch((e: unknown) => { log("warn", "autopilot prompt not refreshed", { sessionId, error: errMsg(e) }); return null; });
    if (fresh && fresh.content !== firstUserMsg.content) userMsg = await db.studioMessage.update({ where: { id: userMessageId }, data: { content: fresh.content, attachments: fresh.uploads } });
  }
  const ws = await withHome(db, await db.adsWorkspace.findUniqueOrThrow({ where: { id: session.workspaceId } }));
  const started = Date.now();
  const tm = turnTimer(Date.now);
  tm.phase("setup");
  const ev = eventWriter(db, sessionId, assistantMessageId);
  const mapper = new StudioEventMapper(ev.write, Date.now);
  // A second start of this reply (worker restart or deploy): clear the dead attempt's text ("your ad is ready"), steps and live
  // preview from the chat, and say plainly that it is being made again.
  const earlier = await db.studioEvent.count({ where: { messageId: assistantMessageId, type: { in: ["text_delta", "tool", "live", "preview"] } } }).catch(() => 0);
  if (restarts > 0 || earlier > 0) {
    ev.write([{ type: "reset", data: { text: RESTART_NOTE, label: "Starting again" } }]);
    log("warn", "studio turn restarted", { sessionId, restarts, earlierEvents: earlier });
  }
  await db.studioMessage.update({ where: { id: assistantMessageId }, data: { status: "streaming", jobId: ctx.job.id } });
  // The sweep times this attempt from here (a restarted turn gets its full time).
  await db.$executeRaw`UPDATE "AdJob" SET payload = jsonb_set(COALESCE(payload, '{}'::jsonb), '{attemptStartedAt}', to_jsonb(${new Date().toISOString()}::text)) WHERE id = ${ctx.job.id}`.catch(() => undefined);
  await db.studioSession.update({ where: { id: sessionId }, data: { status: "working", lastActivityAt: new Date() } });
  mapper.setPhase("thinking", "Thinking");

  const root = studioWorkdir(ctx.config.scratchDir, sessionId, ctx.job.id);
  const home = join(root, "home");
  const project = join(root, "project");
  const motionSessions = join(home, ".ezcoder", "motion-sessions", "studio");
  await rm(root, { recursive: true, force: true });
  await mkdir(motionSessions, { recursive: true });
  await mkdir(join(project, "uploads"), { recursive: true });
  await mkdir(join(project, "brand"), { recursive: true });
  await mkdir(join(project, "renders"), { recursive: true });

  const turnAbort = new AbortController();
  const onShutdown = () => turnAbort.abort("shutdown");
  ctx.signal.addEventListener("abort", onShutdown, { once: true });
  const timer = setTimeout(() => turnAbort.abort("timeout"), studioTurnTimeoutMs());
  let cancelPollBusy = false;
  const cancelPoll = setInterval(() => {
    if (cancelPollBusy) return;
    cancelPollBusy = true;
    db.studioMessage.findUnique({ where: { id: assistantMessageId }, select: { status: true } })
      // "error" while running = the sweep closed it at the deadline (stuck.ts): stop at once, the reply is already written.
      .then((m) => { if (m?.status === "cancelled") turnAbort.abort("cancelled"); else if (m?.status === "error") turnAbort.abort("closed"); })
      .catch(() => undefined)
      .finally(() => { cancelPollBusy = false; });
  }, 2_000);
  const tick = setInterval(() => mapper.tick(), 150);
  const creds = ctx.provider.agentCredentials;
  let leased: Awaited<ReturnType<NonNullable<typeof creds>["lease"]>> | null = null;
  let model = pickStudioModel({ env: process.env, hasVideo: false }).model;
  let thinking = pickStudioModel({ env: process.env, hasVideo: false }).thinking;
  let editTurn = false;
  let sessionFile: string | null = null;
  /** Agent MP4s delivered as they are (kept out of the project snapshot). */
  const deliveredRels = new Set<string>();
  /** This turn's delivered videos, in order, labelled when the agent declared several (StudioMessage.attachments). */
  const renderAtts: StudioRenderAttachment[] = [];
  const musicCredits: string[] = [];
  let liveTimer: ReturnType<typeof setInterval> | undefined;
  let adoptBackFn: (() => Promise<void>) | null = null;
  let recordUsageFn: (() => Promise<{ costMicros: number; inputTokens: number; outputTokens: number }>) | null = null;
  let usageRecorded = false;
  try {
    // First video of a chat on Sol, edits of an existing video on Luna (see ./model-choice.ts).
    const picked = pickStudioModel({ env: process.env, hasVideo: (await db.studioRender.count({ where: { sessionId } })) > 0 });
    model = picked.model;
    thinking = picked.thinking;
    editTurn = picked.edit;
    // 1. Restore the project and the agent session.
    tm.phase("restore");
    const firstTurn = !session.agentStateKey;
    if (session.projectKey) {
      const tgz = join(root, "project.tar.gz");
      await writeFile(tgz, await storage.get(session.projectKey));
      if (!(await unpackProject(tgz, project, turnAbort.signal))) throw new Error("project restore failed");
    }
    let resume: string | undefined;
    if (session.agentStateKey) {
      const buf = await storage.get(session.agentStateKey);
      resume = join(motionSessions, buf[0] === 0x1f && buf[1] === 0x8b ? `${sessionId}.jsonl.gz` : `${sessionId}.jsonl`);
      await writeFile(resume, buf);
    }
    tm.phase("brief");
    // 2. Uploads (this message's attachments + every earlier one in the session, plus any steered into an earlier try of this reply) and the brand.
    // Single query feeds attachment ids, conversation text (said), and priorUserTurns count.
    const allUserMsgs = await db.studioMessage.findMany({
      where: { sessionId, role: "user", status: { not: "queued" } },
      orderBy: { createdAt: "asc" },
      select: { id: true, content: true, attachments: true, createdAt: true },
    });
    const priorUserTurns = Math.max(0, allUserMsgs.length - 1);
    const msgs = allUserMsgs.filter((m) => m.createdAt <= userMsg.createdAt || steerForOf(m.attachments) === assistantMessageId);
    const ids = [...new Set(msgs.flatMap((m) => attachmentIds(m.attachments)))];
    const referenceIds = new Set(msgs.flatMap((m) => (Array.isArray(m.attachments) ? m.attachments.flatMap((a: unknown) => (isReferenceAttachment(a) ? [a.uploadId] : [])) : [])));
    const uploads = await db.studioUpload.findMany({
      where: { workspaceId: session.workspaceId, status: { in: ["uploaded", "ready"] }, OR: [{ sessionId }, { id: { in: ids } }] },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    const names = cleanUploadNames(uploads.map((u) => u.filename));
    const briefUploads: BriefUpload[] = new Array(uploads.length);
    const clipInfo: ClipUpload[] = new Array(uploads.length);
    const thisMsg = new Set(attachmentIds(userMsg.attachments));
    // Fetch, write, and probe uploaded media with bounded concurrency while keeping original order.
    let nextUploadIdx = 0;
    const uploadWorker = async () => {
      for (;;) {
        const i = nextUploadIdx++;
        const u = uploads[i];
        if (!u) break;
        const file = names[i] ?? `file-${i + 1}`;
        const dest = join(project, "uploads", file);
        await writeFile(dest, await storage.get(u.key));
        const b: BriefUpload = { file, kind: kindOf(u.mime), durationSec: u.durationSec, width: u.width, height: u.height, ...(referenceIds.has(u.id) ? { reference: true } : {}) };
        briefUploads[i] = b;
        // Sound on each uploaded video: a clip with a voice is a talking clip (testimonial ads, below).
        clipInfo[i] = { ...b, hasAudio: b.kind === "video" ? ((await probeMedia(dest).catch(() => null))?.hasAudio ?? null) : null };
      }
    };
    await Promise.all(Array.from({ length: Math.min(6, uploads.length) }, uploadWorker));
    const attached = uploads.flatMap((u, i) => (thisMsg.has(u.id) ? [briefUploads[i]!] : []));
    // A launch video is about the site they launched: never mix in another brand from the workspace (agencies keep many).
    const launchUrl = parsed.data.launch?.url ?? (/\bon (https?:\/\/\S+)/.exec(await readFile(join(project, "launch.md"), "utf8").catch(() => ""))?.[1] ?? null);
    // The whole conversation so far (the first message holds the brief; later ones are answers and changes),
    // including anything steered into an earlier try of this same reply.
    const said = msgs.filter((m) => m.content.trim());
    const convo = said.map((m) => m.content.trim());
    const film = editTurn ? null : sourceFilm(convo[0] ?? userMsg.content, briefUploads, launchUrl);
    const forClient = Boolean(film) || convo.some(isForSomeoneElse);
    // The brand is the site (or business name) the conversation names as the advertised business: agencies keep many
    // profiles, so "the latest updated" once put another client's green on a Komendly ad. The latest profile is used only
    // when nothing is named; a named site without a profile goes brandless (never another brand's look).
    const profiles = await db.brandProfile.findMany({ where: { workspaceId: session.workspaceId }, select: { id: true, url: true, updatedAt: true, name: true } });
    const brandPick = studioBrandPick({ text: convo.join("\n") || userMsg.content, profiles, launchUrl, forClient });
    // Other businesses are content only when the owner named them: a brief Ozzy wrote said "not a replacement for Komendly.com" and six
    // Komendly ads went into a Bringit video's folder (23 Dec).
    const ownHosts = new Set(namedSites(ownWords(said)).map((s) => s.host));
    brandPick.contentHosts = brandPick.contentHosts.filter((h) => ownHosts.has(h));
    const bp = brandPick.profileId ? await db.brandProfile.findFirst({ where: { id: brandPick.profileId, workspaceId: session.workspaceId } }) : null;
    log("info", "studio brand pick", { sessionId, profileId: brandPick.profileId, missingHost: brandPick.missingHost, contentSites: brandPick.contentHosts.length });
    let logoFile: string | null = null;
    if (bp?.logoKey) {
      logoFile = `logo${extname(bp.logoKey) || ".png"}`;
      await storage.get(bp.logoKey).then((b) => writeFile(join(project, "brand", logoFile as string), b)).catch(() => { logoFile = null; });
    }
    // Real pieces of their website (cached per brand version; first capture ~6-10 s, never fails the turn).
    const site = bp?.url && process.env.STUDIO_SITE_COMPONENTS !== "0"
      ? await installSiteComponents({ storage, project, workspaceId: session.workspaceId, brandProfileId: bp.id, version: String(bp.updatedAt.getTime()), url: bp.url, browser: () => ctx.shared.renderBrowser(), guard: guardRoute, assertUrl: (u) => assertPublicUrl(u), log: (m, d) => log("warn", m, d) })
      : [];
    let photos = bp ? await installBrandPhotos({ storage, project, assets: bp.assets, logoKey: bp.logoKey, onError: (error, key) => log("warn", "studio brand photo skipped", { key, error }) }) : [];
    // Graphics with words in them (ads, flyers, banners) are shown whole, never cropped or written over: mark them for the agent and the frame check.
    if (photos.length && !editTurn && process.env.STUDIO_PHOTO_WORDS !== "0") {
      const pw = await markPhotoWords({ provider: ctx.provider, project, photos, usage: ctx.usage, signal: ctx.signal });
      photos = pw.photos;
      const words = photos.filter((p) => p.words).map((p) => p.file);
      if (words.length) log("info", "studio brand graphics with words", { sessionId, words });
    }
    const paid = isPaidStudioWorkspace(ws);
    const brand = bp ? {
      name: bp.name, url: bp.url,
      // The site's raw palette often holds a muddy grey or taupe (maxteriors' #514F46) next to the real brand colour: lead with the
      // vivid colours and give the video a deep near-black ground instead of the mud (same cleanup the ad packs use).
      colors: promptColors({ colors: settleBrandColors((Array.isArray(bp.colors) ? bp.colors : []).flatMap((c) => (c && typeof c === "object" && typeof (c as { hex?: unknown }).hex === "string" ? [{ hex: (c as { hex: string }).hex, role: (c as { role?: string }).role ?? "", ...((c as { source?: string }).source ? { source: (c as { source: string }).source } : {}) }] : []))), fonts: [], brandName: bp.name ?? "" } as unknown as Parameters<typeof promptColors>[0]).map((c) => ({ hex: c.hex, role: c.role || undefined })),
      fonts: (Array.isArray(bp.fonts) ? bp.fonts : []).flatMap((f) => (f && typeof f === "object" && typeof (f as { family?: unknown }).family === "string" ? [{ family: (f as { family: string }).family, role: (f as { role?: string }).role }] : [])).slice(0, 3),
      logoFile,
      photos,
      site,
    } : null;
    await installStudioKit(project, brand, convo.join("\n")).catch((e) => log("warn", "studio kit install failed", { error: errMsg(e) }));
    // The recipe is picked from the whole conversation (the first message holds the brief), so "bigger text" keeps the job's recipe.
    const lean = process.env.STUDIO_BRIEF === "lean";
    const refs = process.env.STUDIO_REFS === "1";
    await writeFile(join(project, "studio.md"), studioBrief({ brand, uploads: briefUploads, paid, userText: convo.join("\n") || userMsg.content, missingBrandSite: brandPick.missingHost, contentSites: brandPick.contentHosts }));
    // Launch video: real recorded footage + the launch structure (./launch.md stays in the project for revisions).
    const launch = parsed.data.launch;
    if (launch) {
      const byName = new Map<string, string>();
      uploads.forEach((u, i) => { if (!byName.has(u.filename)) byName.set(u.filename, names[i] ?? ""); });
      await writeFile(join(project, "launch.md"), launchBrief(launch, (n) => byName.get(n) || null));
    }
    // Real ad images of the other businesses the chat names (a testimonial customer's site with an ad pack here), for scenes
    // that show "the ads he got": installed into ./content/<host>/ and listed in the brief (never fails the turn).
    if (process.env.STUDIO_CONTENT_ADS !== "0") {
      const choice = chooseBrandProfile(convo.join("\n") || userMsg.content, profiles);
      const sites = contentAdSites(choice.content.filter((c) => ownHosts.has(c.host)), bp?.id ?? (choice.kind === "named" ? choice.profileId : null));
      const installed = await Promise.all(sites.map(async (c) => ({ host: c.host, ads: await installContentAds({ db, storage, project, workspaceId: session.workspaceId, profileId: c.profileId, host: c.host, max: 6, log: (m, d) => log("warn", m, { sessionId, ...d }) }) })));
      const section = contentAdsBrief(installed);
      if (section) {
        await appendFile(join(project, "studio.md"), section);
        log("info", "studio content ads", { sessionId, sites: installed.map((x) => ({ host: x.host, ads: x.ads.length })) });
      }
    }
    if (await access(join(project, "launch.md")).then(() => true, () => false)) {
      await appendFile(join(project, "studio.md"), "\n## Launch video\n- This chat is a product launch video: read ./launch.md (what they shipped, the recorded footage of their product and the structure). Their recorded footage is the hero, shown inside a device or browser frame in a lit scene with depth; never full-bleed with captions over it (the site's own text clashes with yours). Your words go in clear space beside, above or below the frame, on a calm background, and only one caption at a time.\n");
    }
    // Testimonial ad from an uploaded talking clip: kit/bin/testimonial.mjs builds every variant and ratio from the
    // starter, so no concept or brand world this turn (they designed their own piece and the agent followed it).
    const requestText = convo.join("\n\n") || userMsg.content;
    const testimonial = !film && !editTurn && process.env.STUDIO_TESTIMONIAL !== "0" && isTestimonialTurn(requestText, clipInfo)
      ? { variants: requestedVariants(requestText), ratios: requestedRatios(requestText) }
      : null;
    // Photo-led business promo: the designed carrier (kit/starters/service-promo.html) instead of a concept that frames small photos.
    // Their own creative direction (a concept, skit, story, detailed brief): build their idea, not the carrier or a concept of ours.
    let ownConcept = !editTurn && !testimonial && (Boolean(film) || hasOwnConcept(requestText));
    // Director (STUDIO_DIRECTOR=1): a plain ask gets a creative brief written for it (idea, hook, timed scenes, sound), built like their own.
    let direction: string | null = null;
    if (!editTurn && !testimonial && !ownConcept && process.env.STUDIO_DIRECTOR === "1" && !attached.some((x) => x.reference)) {
      tm.phase("concept");
      mapper.setPhase("thinking", "Planning the idea");
      direction = await writeDirection(ctx.provider, project, { userText: requestText, brand: bp ? { name: bp.name ?? null, url: brand?.url ?? null, colors: brand?.colors.map((c) => c.hex) ?? [] } : null, photos }, ctx.usage, turnAbort.signal);
      if (direction) {
        ownConcept = true;
        await writeFile(join(project, "direction.md"), `${direction}\n`);
        log("info", "studio direction", { sessionId, words: direction.split(/\s+/).length, head: direction.slice(0, 200) });
      }
    }
    const promoStarter = !editTurn && !testimonial && !ownConcept && promoStarterMode() && isPromoStarterTurn(requestText, { photos: photos.length, uploads: attached.length, remix: attached.some((x) => x.reference), launch: await access(join(project, "launch.md")).then(() => true, () => false) });
    if (promoStarter) {
      // The request is complete as given: the generic "you may ask one question" rule would only make it stop and ask.
      const md = await readFile(join(project, "studio.md"), "utf8");
      await writeFile(join(project, "studio.md"), md.replace(/^- Questions: if the request is clear enough[^\n]*$/m, "- Questions: none this turn. The request is complete: decide everything yourself and build (a question card ends the turn with no video)."));
      await appendFile(join(project, "studio.md"), lean ? leanPromoBrief() : promoBrief());
      // The carrier crops and punches into every photo: graphics with words in them stay out of it (when 4+ real photos remain).
      const realPhotos = photos.filter((p) => !p.words);
      const staged = await stagePromoCarrier(project, { name: bp?.name ?? "", logoFile, photos: realPhotos.length >= 4 ? realPhotos : photos }).catch(() => false);
      log("info", "studio promo starter turn", { sessionId, photos: photos.length, staged });
    }
    if (ownConcept) {
      const md = await readFile(join(project, "studio.md"), "utf8");
      await writeFile(join(project, "studio.md"), md.replace(/^- Questions: if the request is clear enough[^\n]*$/m, "- Questions: none this turn. The request is complete: decide everything yourself and build (a question card ends the turn with no video)."));
      await appendFile(join(project, "studio.md"), ownConceptBrief(direction));
      log("info", "studio own-concept turn", { sessionId });
    }
    if (testimonial) {
      await appendFile(join(project, "studio.md"), testimonialBrief(testimonial));
      log("info", "studio testimonial turn", { sessionId, ...testimonial });
    }
    // Brand world: the director designs this brand's world, type and components once (cached per brand version).
    let world: string | null = null;
    if (!editTurn && !testimonial && !promoStarter && !ownConcept && bp && brand && process.env.STUDIO_CONCEPT !== "0") {
      tm.phase("world");
      mapper.setPhase("thinking", "Designing your brand's look");
      const imgs = [
        ...uploads.flatMap((u, i) => (kindOf(u.mime) === "image" && !referenceIds.has(u.id) ? [{ abs: join(project, "uploads", names[i] ?? ""), path: `../uploads/${names[i] ?? ""}` }] : [])),
        ...(logoFile ? [{ abs: join(project, "brand", logoFile), path: logoFile, caption: "logo" }] : []),
        ...photos.map((p) => ({ abs: join(project, "brand", "photos", p.file), path: `photos/${p.file}`, caption: p.alt ?? p.kind })),
      ];
      world = await ensureBrandWorld({ storage, provider: ctx.provider, project, workspaceId: session.workspaceId, brandProfileId: bp.id, version: String(bp.updatedAt.getTime()), brand, voice: typeof bp.voice === "string" ? bp.voice : null, images: imgs, usage: ctx.usage, signal: turnAbort.signal, log: (m, d) => log("warn", m, { sessionId, ...d }) });
      log("info", "studio brand world", { sessionId, ok: Boolean(world) });
    }
    if (world !== null || (await access(join(project, "brand", "world.css")).then(() => true, () => false))) {
      await appendFile(join(project, "studio.md"), `\n## This brand's world (./brand/world.css)\n- Your art director designed this brand's design system: ${world || "see the comment at the top of ./brand/world.css"}\n- Link it in index.html (<link rel="stylesheet" href="../brand/world.css">), put its .world layers (sky, mid, fg) behind every scene (they can move: drift, parallax, light shifts), and build the type and UI from its classes (.t-hero, .t-accent, .t-label, .t-body, .card, .chip, .bubble, .btn, .quote, .price, .check, .frame, .mascot, .stack). ./brand/world.html shows them all in use. Adjust sizes and layout per scene, never the look.\n`);
    }
    // Creative direction: the strong text model writes ./concept.md for a new video (world, atmosphere, scenes, images,
    // sound); the builder follows it and the same director reviews the frames once at the end (STUDIO_CONCEPT=0 off).
    let concept: string | null = null;
    // The brand palette the concept and the finished composition are held to (empty: no brand, or the user named colours).
    const palette = videoPalette(brand?.colors.map((c) => c.hex) ?? [], convo.join("\n") || userMsg.content);
    if (!editTurn && !testimonial && !promoStarter && !ownConcept && !lean && process.env.STUDIO_CONCEPT !== "0") {
      tm.phase("concept");
      mapper.setPhase("thinking", "Planning the look");
      concept = await writeConcept(ctx.provider, { userText: convo.length > 1 ? convo.map((c, i) => (i === 0 ? c : `Then the user added: ${c}`)).join("\n\n") : userMsg.content, brand, uploads: briefUploads, launch: Boolean(parsed.data.launch), missingBrandSite: brandPick.missingHost, ...(world ? { world } : {}) }, ctx.usage, turnAbort.signal).catch((e) => { log("warn", "studio concept failed", { error: errMsg(e) }); return null; });
      if (concept && palette.length) {
        const fixed = await fixConceptPalette(ctx.provider, concept, palette, ctx.usage, turnAbort.signal);
        if (fixed.off.length) log("info", "studio concept palette corrected", { sessionId, off: fixed.off });
        concept = fixed.text;
      }
      if (concept) await writeFile(join(project, "concept.md"), `${concept}\n`);
    }
    const promptFile = join(root, "prompt.txt");
    // gpt-6.3 Astra perceives video and audio (the read tool returns an .mp4's frames + soundtrack): it reviews a draft of its own cut.
    const watch = /^gpt-6\.3-astra/.test(model) && process.env.STUDIO_WATCH !== "0";
    if (watch) { await appendFile(join(project, "studio.md"), `\n${WATCH_AND_LISTEN.join("\n")}\n`); log("info", "studio watch and listen on", { sessionId, model }); }
    // Lean brief (STUDIO_BRIEF=lean): style standards out, references in (for a strong model).
    if (lean) await writeFile(join(project, "studio.md"), leanStudioMd(await readFile(join(project, "studio.md"), "utf8")));
    // The owner's reference edits as the bar (STUDIO_REFS=1): the full brief plus ./kit/references, and the director compares with them.
    else if (refs && !editTurn) await appendFile(join(project, "studio.md"), `\n${LEAN_BAR.join("\n")}\n`);
    // The last reply other than this one: did the owner get anything from it?
    const replies = await db.studioMessage.findMany({ where: { sessionId, role: "assistant", id: { not: assistantMessageId } }, orderBy: { createdAt: "desc" }, take: 10, select: { id: true, status: true, error: true, createdAt: true } });
    const lastReply = replies[0] ?? null;
    const askText = requestSoFar({ said, newestId: userMsg.id, replyId: assistantMessageId, hasVideo: editTurn, replies });
    await writeFile(promptFile, lean ? leanTurnPrompt({ userText: askText, firstTurn, attached, extra: testimonial ? testimonialTurnNote(testimonial) : null }) : turnPrompt({ userText: askText, firstTurn, attached, concept: Boolean(concept), extra: testimonial ? testimonialTurnNote(testimonial) : null, design: !editTurn }));
    if (attached.some((a) => a.reference)) mapper.setPhase("looking", "Studying the ad");
    else if (attached.some((a) => a.kind === "video")) mapper.setPhase("looking", "Watching your footage");

    tm.phase("login");
    // 3. Login for the child (leased; a refreshed pair is adopted back after the run).
    await writeAgentSettings(home);
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home, EZCODER_NO_UPDATE_CHECK: "1", HYPERFRAMES_NO_TELEMETRY: "1", HYPERFRAMES_NO_UPDATE_CHECK: "1" };
    // kit/bin/testimonial.mjs keeps the whole story unless the user explicitly asked for a short cut.
    if (wantsShortCut(convo.join("\n\n") || userMsg.content)) env.STUDIO_ALLOW_SHORT = "1";
    else delete env.STUDIO_ALLOW_SHORT;
    if (testimonial) env.STUDIO_TESTIMONIAL_TURN = "1";
    else delete env.STUDIO_TESTIMONIAL_TURN;
    delete env.DATABASE_URL; delete env.POSTGRES_URL_NON_POOLING; delete env.S3_SECRET_ACCESS_KEY; delete env.STRIPE_SECRET_KEY; delete env.CODEX_AUTH_FILE;
    const browser = studioBrowserPath(process.env, await access(OPT_SHELL).then(() => true, () => false));
    if (browser) { env.HYPERFRAMES_BROWSER_PATH = browser; env.PRODUCER_HEADLESS_SHELL_PATH = browser; }
    // The agent gets its own HOME, so Playwright (used by the QA text check) must be told where the real browsers live.
    if (!env.PLAYWRIGHT_BROWSERS_PATH) env.PLAYWRIGHT_BROWSERS_PATH = join(homedir(), process.platform === "darwin" ? "Library/Caches/ms-playwright" : ".cache/ms-playwright");
    // The agent's shell drops those env vars, so also put the browser where `hf snapshot` looks by default.
    if (browser) await linkBrowserCache(home, browser).catch((e) => log("warn", "studio browser link failed", { sessionId, error: errMsg(e) }));
    const ff = await ffmpegPath();
    if (ff) env.PATH = `${dirname(ff)}${delimiter}${env.PATH ?? ""}`;
    // Brain: Codex unless its weekly window is nearly used up (then MiMo); see ./brain.ts.
    const mimo = mimoAuth();
    const hasCodex = Boolean(creds);
    let brain: StudioBrain = chooseStudioBrain({ forced: process.env.STUDIO_BRAIN ?? null, codexPct: mimo ? await codexWeeklyPctSeen(db) : null, atPct: mimoAtPct(), hasMimo: Boolean(mimo), hasCodex });
    const useMimo = async () => {
      await writeFile(join(home, ".ezcoder", "auth.json"), JSON.stringify({ xiaomi: mimo }), { mode: 0o600 });
      brain = "mimo";
    };
    if (brain === "mimo") await useMimo();
    else if (creds) {
      leased = await creds.lease(studioTurnTimeoutMs() + 5 * 60_000);
      await writeFile(join(home, ".ezcoder", "auth.json"), JSON.stringify({ openai: leased }), { mode: 0o600 });
    } else {
      throw Object.assign(new Error("no Codex login for the studio agent"), { studioCode: "no_login" });
    }
    if (brain === "mimo") log("info", "studio turn on MiMo", { sessionId });
    else log("info", "studio turn model", { sessionId, model, thinking, edit: editTurn });
    // The agent starts its own Chrome previews: wait for task room first (prod 4 Dec: an agent launched at 905/1000 tasks died with SIGSEGV).
    {
      const w = await waitForTaskRoom({ signal: ctx.signal, maxMs: 3 * 60_000 });
      if (w.waitedMs > 1000) log("warn", "studio turn waited for task room", { sessionId, ...w });
    }
    // A refreshed Codex pair is adopted back (before any switch to MiMo rewrites auth.json).
    const adoptBack = async () => {
      if (!creds || !leased) return;
      try {
        const after = (JSON.parse(await readFile(join(home, ".ezcoder", "auth.json"), "utf8")) as { openai?: typeof leased }).openai;
        if (after?.refreshToken && after.refreshToken !== leased.refreshToken) {
          await creds.adopt(after);
          leased = after;
        }
      } catch { /* unchanged */ }
    };
    adoptBackFn = adoptBack;
    recordUsageFn = async () => {
      const u = await agentUsage(home, brain === "mimo" ? process.env.STUDIO_MIMO_MODEL || MIMO_DEFAULT_MODEL : model).catch(() => ({ costMicros: 0, inputTokens: 0, outputTokens: 0 }));
      ctx.usage.push({ costMicros: u.costMicros, inputTokens: u.inputTokens, outputTokens: u.outputTokens, latencyMs: Date.now() - started });
      usageRecorded = true;
      return u;
    };
    const resumeSnapshot = resume ? await readFile(resume).catch(() => null) : null;

    // 4. Run one turn.
    const before = await videoFiles(project);
    const turnStart = Date.now() - 1_000;
    // The last turn's final render failed: render the saved composition this time even if the agent leaves it untouched.
    const rerender = lastReply?.status === "error" && (lastReply.error ?? "").startsWith(RENDER_FAILED);
    let lastTool = { name: "", arg: "" };
    let previews = 0;
    const previewSeen = new Map<string, number>();
    let previewInFlight = Promise.resolve();
    const runScanPreviews = async () => {
      if (previews >= 8) return;
      const found: string[] = [];
      const walk = async (d: string, rel: string, depth: number): Promise<void> => {
        if (depth > 4) return;
        for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
          if (e.isDirectory()) { if (!PREVIEW_SKIP_DIRS.has(e.name.toLowerCase())) await walk(join(d, e.name), `${rel}${e.name}/`, depth + 1); }
          else if (isWorkStill(`${rel}${e.name}`)) found.push(`${rel}${e.name}`);
        }
      };
      await walk(project, "", 0);
      for (const rel of found.sort()) {
        if (previews >= 8) break;
        const s = await stat(join(project, rel)).catch(() => null);
        if (!s || s.mtimeMs < turnStart || s.size > 6_000_000) continue;
        if (previewSeen.get(rel) === s.mtimeMs) continue;
        const picture = await readFile(join(project, rel)).catch(() => null);
        if (!picture) continue;
        previewSeen.set(rel, s.mtimeMs);
        if (!(await showsSomething(picture)) || previews >= 8) continue;
        previews++;
        const name = `${assistantMessageId}-${previews}${extname(rel).toLowerCase()}`;
        const key = studioKeys.preview(session.workspaceId, sessionId, name);
        await storage.put(key, picture, /\.png$/i.test(rel) ? "image/png" : "image/jpeg");
        ev.write([{ type: "preview", data: { key, caption: /contact|sheet/i.test(rel) ? "Checking the frames" : "Work in progress" } }]);
      }
    };
    const scanPreviews = () => {
      const next = previewInFlight.then(runScanPreviews, runScanPreviews);
      previewInFlight = next.catch(() => undefined);
      return next;
    };
    // Live preview: publish the playable composition as soon as it exists (and again when it changes, throttled).
    let restoredComp: string | null = null;
    const live = livePublisher({ storage, workspaceId: session.workspaceId, sessionId, messageId: assistantMessageId, project, findComposition: async () => restoredComp ?? changedComposition(project, turnStart), emit: (row) => ev.write([row]), now: Date.now });
    liveTimer = setInterval(() => void live.tick(), 3_000);
    /** Files sent along with a mid-run message go into ./uploads under names nothing else uses. */
    const steerFilesCache = new Map<string, string[]>();
    const addSteerFiles = async (m: QueuedMessage): Promise<string[]> => {
      const cached = steerFilesCache.get(m.id);
      if (cached) return cached;
      const ids = attachmentIds(m.attachments);
      if (!ids.length) { steerFilesCache.set(m.id, []); return []; }
      const rows = await db.studioUpload.findMany({ where: { id: { in: ids }, workspaceId: session.workspaceId, status: { in: ["uploaded", "ready"] } }, orderBy: { id: "asc" } });
      const out = new Array<string>(rows.length);
      let nextIdx = 0;
      const worker = async () => {
        for (;;) {
          const i = nextIdx++;
          const u = rows[i];
          if (!u) break;
          const file = `added-${m.id}-${i + 1}-${cleanUploadNames([u.filename])[0] ?? "file"}`;
          await writeFile(join(project, "uploads", file), await storage.get(u.key));
          out[i] = file;
        }
      };
      await Promise.all(Array.from({ length: Math.min(3, rows.length) }, worker));
      steerFilesCache.set(m.id, out);
      return out;
    };
    /** The agent has read it: it belongs to this reply, and the later checks judge the video by it too. */
    const takeSteer = async (m: QueuedMessage): Promise<boolean> => {
      if (!(await markSteered(db, m, assistantMessageId))) return false;
      convo.push(m.content.trim());
      ev.write([{ type: "steer", data: { userMessageId: m.id } }]);
      log("info", "studio message added mid-run", { sessionId, words: m.content.split(/\s+/).length });
      return true;
    };
    const runAgent = (promptPath: string = promptFile, sessionPath: string | null | undefined = resume, budgetMs?: number, skipSteerIds?: ReadonlySet<string>) => new Promise<{ ok: boolean; error?: string; asked: boolean; usage?: { inputTokens: number; outputTokens: number; cacheRead: number } }>((resolve) => {
      const brainArgs = brain === "mimo" ? ["--provider", "xiaomi", "--model", process.env.STUDIO_MIMO_MODEL || MIMO_DEFAULT_MODEL] : ["--model", model];
      const child = spawn(process.execPath, [RUNNER, project, promptPath, ...brainArgs, "--thinking", thinking, "--turn", String(promoStarter || ownConcept ? Math.max(1, priorUserTurns) : priorUserTurns), ...(sessionPath ? ["--session", sessionPath] : [])], { cwd: project, env, stdio: ["pipe", "pipe", "pipe"], detached: process.platform !== "win32" });
      // The agent's own preview/snapshot servers and background tasks share its process group: kill the whole group.
      const killGroup = (sig: NodeJS.Signals) => {
        try {
          if (child.pid && process.platform !== "win32") process.kill(-child.pid, sig);
          else child.kill(sig);
        } catch { /* already gone */ }
      };
      let done: { ok: boolean; error?: string; asked: boolean; usage?: { inputTokens: number; outputTokens: number; cacheRead: number } } = { ok: false, error: "agent exited without a result", asked: false };
      let finished = false;
      const pendingSteers: Promise<unknown>[] = [];
      let killForce: NodeJS.Timeout | undefined;
      let closeGrace: NodeJS.Timeout | undefined;
      let budget: NodeJS.Timeout | null = null;
      // What the owner says while this agent works goes straight in (EZ Coder's own mid-run steering). It counts as read only when
      // the agent confirms it; anything unconfirmed waits for the next round or the next turn.
      child.stdin.on("error", () => undefined);
      const offered = new Map<string, QueuedMessage>();
      let offering = false;
      const offer = async () => {
        if (offering || finished || !child.stdin.writable) return;
        offering = true;
        try {
          for (const m of await queuedMessages(db, sessionId)) {
            if (finished || !child.stdin.writable) break;
            if (offered.has(m.id) || skipSteerIds?.has(m.id)) continue;
            try {
              const files = await addSteerFiles(m);
              if (finished || !child.stdin.writable) break;
              child.stdin.write(`${JSON.stringify({ type: "steer", id: m.id, text: steerText(m.content, files) })}\n`);
              offered.set(m.id, m);
            } catch (e) {
              log("warn", "studio steer failed", { sessionId, messageId: m.id, error: errMsg(e) });
            }
          }
        } catch (e) {
          log("warn", "studio steer poll failed", { sessionId, error: errMsg(e) });
        } finally {
          offering = false;
        }
      };
      const steerPoll = setInterval(() => void offer(), 1_000);
      let stderr = "";
      child.stderr.on("data", (d: Buffer) => (stderr = (stderr + d.toString()).slice(-4_000)));
      // Silence watchdog: a hung command or a stalled model call. Stop the agent; the turn goes on to deliver what is built.
      let lastLineAt = Date.now();
      const silence = setInterval(() => {
        if (Date.now() - lastLineAt < agentSilenceLimitMs()) return;
        log("warn", "studio agent silent: stopping it", { sessionId, silentMin: Math.round((Date.now() - lastLineAt) / 60_000), lastTool: lastTool.name, lastArg: lastTool.arg.slice(0, 160) });
        finished = true;
        done = { ...done, ok: false, error: "agent went silent" };
        clearInterval(silence);
        clearInterval(steerPoll);
        kill();
      }, 30_000);
      const stopTimers = () => {
        if (budget) clearTimeout(budget);
        clearTimeout(closeGrace);
        clearTimeout(killForce);
        clearInterval(silence);
        clearInterval(steerPoll);
        turnAbort.signal.removeEventListener("abort", kill);
      };
      const rl = createInterface({ input: child.stdout });
      rl.on("line", (raw) => {
        lastLineAt = Date.now();
        const line = parseChildLine(raw);
        if (!line) return;
        if (line.type === "session") sessionFile = line.path;
        else if (line.type === "steered") {
          const m = offered.get(line.id);
          if (m) {
            pendingSteers.push(takeSteer(m).catch((e) => log("warn", "studio steer not saved", { sessionId, error: errMsg(e) })));
          }
        }
        else if (line.type === "usage") done.usage = line;
        else if (line.type === "qa") log("info", "studio qa", { sessionId, ...(line as Record<string, unknown>) });
        else if (line.type === "done") {
          // Final protocol message: session and usage were already emitted. A
          // leftover shell can otherwise keep the pipes open until the deadline.
          finished = true;
          if (budget) clearTimeout(budget);
          clearInterval(silence);
          clearInterval(steerPoll);
          child.stdin.end();
          if (done.error !== "round budget used up" && done.error !== "agent went silent") {
            done = { ...done, ok: line.ok, error: line.error, asked: (line as { asked?: boolean }).asked === true };
          }
          closeGrace ??= setTimeout(() => killGroup("SIGKILL"), 5_000);
        }
        else {
          if (line.type === "tool_end" && (lastTool.name === "screenshot" || /contact-sheet/.test(lastTool.arg))) void scanPreviews().catch(() => undefined);
          if (line.type === "tool") { lastTool = { name: line.name, arg: line.arg }; tm.toolStart(line.name, line.arg); }
          else if (line.type === "tool_end") tm.toolEnd();
          mapper.handle(line);
        }
      });
      // A hung command can ignore SIGTERM (12 Dec: a closed Kodiak turn held a Studio slot for an hour): force it 10 s later.
      const kill = () => {
        finished = true;
        clearInterval(steerPoll);
        killGroup("SIGTERM");
        killForce ??= setTimeout(() => killGroup("SIGKILL"), 10_000);
        killForce.unref();
      };
      // A spawn that fails under load (EAGAIN) fails this turn, not the whole engine.
      child.on("error", (e) => {
        finished = true;
        stopTimers();
        rl.close();
        done = { ...done, ok: false, error: `spawn failed: ${e.message}` };
        void Promise.allSettled(pendingSteers).then(() => resolve(done));
      });
      turnAbort.signal.addEventListener("abort", kill, { once: true });
      if (turnAbort.signal.aborted) kill();
      // An optional round (the taste rework) gets its own budget so it can't eat the time the delivery needs.
      budget = budgetMs ? setTimeout(() => { finished = true; done = { ...done, ok: false, error: "round budget used up" }; kill(); }, budgetMs) : null;
      child.on("close", (code) => {
        finished = true;
        stopTimers();
        rl.close();
        // Leftover preview servers from this turn (so "too many preview sessions" can never build up).
        killGroup("SIGKILL");
        if (!done.ok && code !== 0) log("warn", "studio agent exited", { code, stderr: stderr.slice(-600) });
        void Promise.allSettled(pendingSteers).then(() => setTimeout(() => resolve(done), 50));
      });
    });
    tm.phase("agent");
    // The build gets the turn's time minus 5 minutes: when it runs long (e.g. still polishing after QA),
    // the composition it has so far is delivered instead of the whole turn timing out with nothing.
    // A new video that the director reviews keeps 15 minutes for the review and one rework (prod 4 Dec: a 19.6-min build left no time,
    // so a 4/10 "slideshow" went out unreviewed). Revisions keep 5.
    const editReview = editTurn && process.env.STUDIO_EDIT_TASTE !== "0";
    const reviewEnabled = process.env.STUDIO_TASTE !== "0" && (!editTurn || editReview);
    const reviewReserve = reviewEnabled ? (editTurn ? renderReserveMs() + RECHECK_MS : REVIEW_RESERVE_MS) : 5 * 60_000;
    const buildDeadline = started + studioTurnTimeoutMs() - reviewReserve;
    const remainingBuild = () => Math.max(0, buildDeadline - Date.now());
    const buildBudget = Math.max(60_000, remainingBuild());
    // Benchmark arms (off unless STUDIO_PIPELINE is set): "specialists" = a crew of focused agents, one after the other, each with a
    // fresh context on the same project; "playbook" = one agent given the same roles as an ordered playbook. See specialists.ts.
    const crewMode = !editTurn && !testimonial && !resume ? pipelineMode() : "single";
    let result: Awaited<ReturnType<typeof runAgent>>;
    if (crewMode === "playbook") {
      await writeFile(promptFile, `${await readFile(promptFile, "utf8")}\n\n${playbookNote()}`);
      result = await runAgent(promptFile, resume, buildBudget);
    } else if (crewMode === "specialists") {
      const base = await readFile(promptFile, "utf8");
      const used = { inputTokens: 0, outputTokens: 0, cacheRead: 0 };
      result = { ok: true, asked: false };
      for (const [i, member] of SPECIALISTS.entries()) {
        if (turnAbort.signal.aborted) break;
        mapper.setPhase(member.id === "finish" ? "reviewing" : "building", member.label);
        const file = join(root, `crew-${member.id}.txt`);
        await writeFile(file, specialistPrompt(member, { userText: userMsg.content, basePrompt: base }));
        const left = remainingBuild();
        if (!left) break;
        // each member may use its share of what's left, never borrow from the review
        const share = Math.max(1, Math.round(left / Math.max(1, SPECIALISTS.length - i) * (i === 0 ? 0.6 : 1.4)));
        const t0 = Date.now();
        const r = await runAgent(file, null, Math.min(left, share));
        log("info", "studio crew member done", { sessionId, member: member.id, ok: r.ok, asked: r.asked, ms: Date.now() - t0, error: r.error?.slice(0, 160) });
        if (r.usage) { used.inputTokens += r.usage.inputTokens; used.outputTokens += r.usage.outputTokens; used.cacheRead += r.usage.cacheRead; }
        if (r.asked) { result = { ...r, usage: used }; break; }
        // a member that ran out of its time or failed hands over what exists; only a missing composition stops the crew
        if (!r.ok && !(await changedComposition(project, turnStart))) { result = { ...r, usage: used }; break; }
        result = { ok: true, asked: false, usage: used };
      }
      if (result.ok && !(await changedComposition(project, turnStart))) result = { ok: false, asked: false, error: "crew produced no composition", usage: used };
    } else {
      const t0 = Date.now();
      result = await runAgent(promptFile, resume, buildBudget);
      // Died at launch (spawn EAGAIN, a signal in its first minute) before building anything: wait for room and start it once more.
      if (!result.ok && !result.asked && !turnAbort.signal.aborted && Date.now() - t0 < 90_000 && !(await changedComposition(project, turnStart))) {
        // The login's plan doesn't include this model (prod 4 Dec: gpt-6.2-sol refused): run on the fallback instead of failing every turn.
        const fallback = modelRefused(result.error) ? (process.env.STUDIO_AGENT_FALLBACK_MODEL?.trim() || STUDIO_FALLBACK_MODEL) : null;
        if (fallback && fallback !== model) { log("error", "studio model refused by the Codex login, using the fallback", { sessionId, model, fallback }); model = fallback; }
        log("warn", "studio agent died at launch, starting it again", { sessionId, error: (result.error ?? "").slice(0, 200), ms: Date.now() - t0 });
        await waitForTaskRoom({ signal: turnAbort.signal, maxMs: 3 * 60_000 });
        if (!turnAbort.signal.aborted && remainingBuild()) result = await runAgent(promptFile, resume, Math.max(1, remainingBuild()));
      }
    }
    // Codex hit its plan limit mid-turn: put the session back as it was and run the same turn once on MiMo.
    if (!result.ok && !result.asked && brain === "codex" && mimo && remainingBuild() > 0 && !turnAbort.signal.aborted && isCodexLimitError(result.error)) {
      log("warn", "studio turn: Codex limit, retrying on MiMo", { sessionId, error: (result.error ?? "").slice(0, 200) });
      await adoptBack();
      leased = null;
      if (resume && resumeSnapshot) await writeFile(resume, resumeSnapshot);
      await useMimo();
      result = await runAgent(promptFile, resume, Math.max(1, remainingBuild()));
    }
    // The agent sometimes ends its turn with a progress note ("I'm checking the photos so...") and no video, or crashes
    // right after starting the canvas (only placeholder content): send it back once.
    const startedComp = await changedComposition(project, turnStart);
    const onlyPlaceholder = startedComp ? placeholderComposition(await readFile(join(startedComp, "index.html"), "utf8").catch(() => "")) : false;
    if (!result.asked && mapper.questions.length === 0 && !turnAbort.signal.aborted && sessionFile && remainingBuild() > 0 && process.env.STUDIO_CONTINUE !== "0"
      && ((result.ok && stoppedMidWork(mapper.finalText()) && !startedComp) || onlyPlaceholder)) {
      log("warn", "studio agent stopped mid-work, continuing", { sessionId, text: mapper.finalText().slice(-200) });
      const contFile = join(root, "continue.txt");
      await writeFile(contFile, "[Automatic] You stopped before the video was built. Keep going now: finish the whole composition, check it with stills as studio.md says, then reply to the user in one or two plain lines. Don't stop to report progress.");
      const again = await runAgent(contFile, sessionFile, Math.max(1, remainingBuild()));
      if (again.ok || again.asked || onlyPlaceholder) result = again;
    }
    // This also covers fallback and continuation rounds. Never treat a placeholder
    // that survived a deadline as a finished draft.
    const changed = !result.ok && !turnAbort.signal.aborted ? await changedComposition(project, turnStart) : null;
    const built = !!changed && !placeholderComposition(await readFile(join(changed, "index.html"), "utf8").catch(() => ""));
    if (!result.ok && reviewableBuild(result, built)) {
      log("warn", "studio build ran long: checking the composition so far", { sessionId, why: result.error });
      result = { ok: true, asked: false, ...(result.usage ? { usage: result.usage } : {}) };
    }
    // Taste check: inspect the composition against the user's request, not just the plan.
    // Revisions get it too (STUDIO_EDIT_TASTE=0 off): did the requested change land, is anything broken. They rework only for that.
    if (editReview) concept = await readFile(join(project, "concept.md"), "utf8").catch(() => null);
    // The budget ends the build, not the turn. Neither a resumable session nor
    // a written concept is needed to inspect the actual draft.
    if (reviewEnabled && reviewableBuild(result, built) && mapper.questions.length === 0 && !turnAbort.signal.aborted) {
      tm.phase("taste");
      // Director loop: review -> rework, up to STUDIO_TASTE_ROUNDS times for a new video (revisions: once), keeping
      // the best on-brief version before comparing scores. STUDIO_TASTE_BAR is the score that ends the loop (default 7).
      const rounds = editReview ? 1 : Math.max(1, Math.min(4, Number(process.env.STUDIO_TASTE_ROUNDS) || 2));
      const bar = Number(process.env.STUDIO_TASTE_BAR) || 7;
      let comparison: Buffer | null = null;
      let best: { tier: number; score: number; restore: () => Promise<boolean>; path: string } | null = null;
      // Shrink guard (testimonial turns): the agent once rewrote ./deliverables.json to fewer videos than were asked
      // for; requested ones it declared earlier and whose folders still exist are put back.
      let declaredMax: Deliverable[] = [];
      const guardDeliverables = async (): Promise<Deliverable[]> => {
        const now = parseDeliverables(await readFile(join(project, DELIVERABLES_FILE), "utf8").catch(() => ""));
        if (!testimonial) return now;
        const prev = (await Promise.all(declaredMax.map(async (d) => (d.composition && await access(join(project, d.composition, "index.html")).then(() => true, () => false) ? d : null)))).filter((d): d is Deliverable => d !== null);
        const { list, restored } = restoreDeliverables(testimonial.variants, testimonial.ratios, prev, now);
        if (restored.length) {
          await writeFile(join(project, DELIVERABLES_FILE), JSON.stringify({ videos: list }, null, 2));
          log("info", "studio deliverables restored", { sessionId, restored });
        }
        if (list.length >= declaredMax.length) declaredMax = list;
        return list;
      };
      const design = editReview ? null : await readFile(join(project, "design.md"), "utf8").catch(() => null);
      for (let round = 0; round <= rounds && !turnAbort.signal.aborted; round++) {
        const declaredNow = await guardDeliverables();
        const renders = Math.max(1, declaredNow.length);
        const reviewMs = reviewBudgetMs(studioTurnTimeoutMs() - (Date.now() - started), renders);
        if (!reviewMs) {
          log("warn", "studio review skipped: preserving render time", { sessionId, round, renders });
          if (best && await best.restore()) restoredComp = best.path;
          break;
        }
        const reviewSignal = AbortSignal.any([turnAbort.signal, AbortSignal.timeout(reviewMs)]);
        if (film && !comparison) comparison = await filmSheet(join(project, "uploads", film.file), film.durationSec, reviewSignal).catch(() => null);
        // New videos: review the hero deliverable (the framed tall cut of a testimonial set), not whichever folder was
        // saved last; revisions review what changed.
        const hero = editReview ? null : heroComposition(declaredNow);
        const heroPath = hero && await access(join(project, hero, "index.html")).then(() => true, () => false) ? join(project, hero) : null;
        const compPath = heroPath ?? await changedComposition(project, turnStart);
        const html = compPath ? await readFile(join(compPath, "index.html"), "utf8").catch(() => "") : "";
        const dur = Number(/data-duration="([\d.]+)"/.exec(html)?.[1] ?? 0);
        // The sheet and the frame check each start Chrome: wait for task room first (prod 4 Dec: at 1000/1000 tasks both failed and the
        // director review came back empty, so the round ran unreviewed).
        { const w = await waitForTaskRoom({ signal: reviewSignal, maxMs: 4 * 60_000 }); if (w.waitedMs > 1000) log("warn", "studio review waited for task room", { sessionId, round, ...w }); }
        if (!compPath || !(dur > 0)) log("warn", "studio review: no composition to review", { sessionId, round, compPath: compPath ? relative(project, compPath) : null, dur });
        const sheetOnce = () => compositionSheet(compPath!, dur, reviewSignal, (why) => log("warn", "studio review sheet failed", { sessionId, round, why })).catch((e) => { log("warn", "studio review sheet failed", { sessionId, round, why: errMsg(e).slice(0, 300) }); return null; });
        // One retry after waiting for room: under load the snapshot browser fails to start and the round went unreviewed.
        let sheet = !reviewSignal.aborted && compPath && dur > 0 ? await sheetOnce() : null;
        if (!sheet && compPath && dur > 0 && !reviewSignal.aborted) { await waitForTaskRoom({ signal: reviewSignal, maxMs: 2 * 60_000 }); if (!reviewSignal.aborted) sheet = await sheetOnce(); }
        const exemplar = film ? comparison : editReview ? null : await loadExemplar(((lean || refs) ? leanExemplar({ testimonial: Boolean(testimonial), promo: promoStarter }) : null) ?? exemplarFor({ testimonial: Boolean(testimonial), width: Number(/data-width="(\d+)"/.exec(html)?.[1] ?? 0), height: Number(/data-height="(\d+)"/.exec(html)?.[1] ?? 0) }));
        // Deterministic frame QA on every declared composition (or the one built): cut-off text, covered words, messy
        // scene changes, blown-up/badly cropped pictures. Also check a final candidate before ranking it against an earlier version.
        const checkFrames: boolean = round < rounds || best !== null;
        const qaDirs: string[] = checkFrames ? [...new Set(declaredNow.flatMap((d) => (d.composition ? [d.composition] : [])))].map((c) => join(project, c)) : [];
        if (checkFrames && !qaDirs.length && compPath) qaDirs.push(compPath);
        const qaRuns: { label: string; qa: FrameQa }[] = [];
        let sequence: FrameQa["sequence"];
        for (const dir of qaDirs.slice(0, 6)) {
          if (reviewSignal.aborted) break;
          const qa = await frameQaSafe(dir, { projectDir: project, sequence: dir === compPath && !film && !editReview, signal: reviewSignal, timeoutMs: 90_000, ...(promoStarter ? { motionBar: PROMO_MOTION } : {}) });
          if (qa) {
            // Photo promos: deliberate punch-ins and big pushes crop and enlarge by design (pro edits live on them); crop/upscale
            // notes there only made the agent shrink every move (prod 3 Dec: 1.8x punch-ins cut to 1.12x, motion 0.18 -> 0.096).
            if (film) qa.findings = qa.findings.filter(f => f.kind !== "motion-low");
            if (promoStarter) qa.findings = qa.findings.filter((f) => f.level === "hard" || (f.kind !== "image-crop" && f.kind !== "image-upscale"));
            // The director can't hear: flag big visual moments that have no sound effect (advisory).
            const cues = await compositionCues(dir, project).catch(() => null);
            const sf = cues ? soundFinding(bigEvents(qa), cues.cues, cues.hasSfxTrack, qa.cues ?? []) : null;
            if (sf) qa.findings.push(sf);
            if (dir === compPath) sequence = qa.sequence;
            qaRuns.push({ label: relative(project, dir), qa });
          }
          else log("warn", "studio frame qa skipped", { sessionId, round, comp: relative(project, dir) });
        }
        const qaAll = qaRuns.length ? mergeQa(qaRuns) : null;
        // The director can't see motion in 10 stills: give it the measured motion of each checked composition.
        const motion = qaRuns.flatMap((r) => { const m = motionSummary(r.qa.motion ?? null); return m ? [qaRuns.length > 1 ? `[${r.label}] ${m}` : m] : []; }).join("\n") || null;
        if (qaRuns.length) log("info", "studio motion", { sessionId, round, comps: qaRuns.map((r) => ({ comp: r.label, median: r.qa.motion?.median ?? null, moving: r.qa.motion?.movingShare ?? null, still: r.qa.motion?.still ?? null })) });
        const review = sheet && !reviewSignal.aborted ? await tasteCheck(ctx.provider, { sheet, sequence, film: Boolean(film), concept: concept ?? direction, userText: convo.join("\n\n") || userMsg.content, ...(editReview ? { latest: userMsg.content } : {}), motion, design, exemplar, candidates: (qaAll?.candidates ?? []).map((c, i) => ({ jpeg: c.jpeg, note: candidateNotes(qaAll!.candidates)[i]! })) }, ctx.usage, reviewSignal, (e) => log("warn", "studio director review failed", { sessionId, round, error: errMsg(e).slice(0, 300) })) : null;
        if (!review) {
          log("warn", "studio creative review unavailable", { sessionId, round, sheet: Boolean(sheet) });
          if (best && round > 0 && !turnAbort.signal.aborted && await best.restore()) {
            restoredComp = best.path;
            log("info", "studio taste: restored checked version after missing review", { sessionId, round });
            break;
          }
        }
        // Brand palette: foreign accent hues in the composition become one more note for the same rework round (new videos).
        const reviewed = withPaletteNote(review, !editReview && palette.length && compPath ? paletteNote(offPalette(await compositionStyles(compPath), palette), palette, "The video") : null);
        // Testimonial turns: every requested variant and ratio must be declared; a missing one is an unfinished request.
        const missing = testimonial ? missingDeliverables(testimonial.variants, testimonial.ratios, declaredNow) : [];
        const missedLine = missing.length ? `Build and declare in ./deliverables.json the missing video(s): ${missing.join(", ")} (node kit/bin/testimonial.mjs work/testimonial.json --only <a|b> --ratio <ratio>).` : "";
        const taste = missing.length
          ? { ...(reviewed ?? { score: 7, templated: false, broken: [], notes: [] }), requestDone: false, missed: [missedLine, reviewed?.requestDone === false ? reviewed.missed : ""].filter(Boolean).join(" ") }
          : reviewed;
        // Hard frame-QA findings (and layering the director says blocks) force the rework; advisories only ride along.
        const qaNotes: QaNotes | null = qaAll ? qaRework(qaAll, taste?.blocks ?? [], { edit: editReview, notSlideshow: !promoStarter && qaRuns.length === 1 && !!sequence && review?.slideshow === false }) : null;
        const restore = html && compPath ? await reviewSnapshot(project, [compPath, ...qaDirs]) : null;
        if (review && taste && restore && compPath) {
          const tier = reviewTier(taste, qaNotes, editReview || Boolean(film));
          if (best && best.path === compPath && (tier < best.tier || (tier === best.tier && taste.score < best.score)) && await best.restore()) {
            restoredComp = best.path;
            // The last rework made it worse: put the better version back and stop.
            log("info", "studio taste: kept the earlier version", { sessionId, round, score: taste.score, best: best.score });
            break;
          }
          best = { tier, score: taste.score, restore, path: compPath };
        }
        const rework = needsReworkWithQa(taste, qaNotes, editReview || Boolean(film), bar);
        log("info", "studio taste", { sessionId, round, edit: editReview, score: taste?.score ?? null, composition: taste?.composition ?? null, storytelling: taste?.storytelling ?? null, artDirection: taste?.artDirection ?? null, viewpoint: review?.viewpoint ?? null, action: review?.action ?? null, actionFrames: sequence?.times.length ?? 0, motion: taste?.motion ?? null, transitions: taste?.transitions ?? null, slideshow: taste?.slideshow ?? null, templated: taste?.templated ?? null, broken: taste?.broken.length ?? null, requestDone: taste?.requestDone ?? null, qaHard: qaNotes?.hard.length ?? null, qaAdvisory: qaNotes?.advisory.length ?? null, candidates: qaAll?.candidates.length ?? 0, blocks: taste?.blocks ?? [], remove: taste?.remove?.length ?? 0, exemplar: Boolean(exemplar), hero, rework });
        if (qaNotes?.hard.length) log("info", "studio frame qa", { sessionId, round, hard: qaNotes.hard.slice(0, 4) });
        if (round === rounds || (!taste && !qaNotes?.hard.length) || !rework || !compPath) break;
        // The rework must leave time to render and deliver every declared video; a run that is cut short puts the checked composition back.
        const reworkBudget = reworkBudgetMs(studioTurnTimeoutMs() - (Date.now() - started), renders);
        if (reworkBudget <= 0) { log("info", "studio rework skipped: no time left", { sessionId, round, renders }); break; }
        mapper.setPhase("building", "Polishing the details");
        const reworkFile = join(root, `rework-${round}.txt`);
        const notes = qaNotes ?? undefined;
        const fixPrompt = editReview || film ? editReworkPrompt(taste, notes) : reworkPrompt(taste, notes, { concept: Boolean(concept), design: Boolean(design) });
        const freshPrompt = freshReworkPrompt(requestText, relative(project, compPath), Boolean(concept), fixPrompt);
        await writeFile(reworkFile, sessionFile ? fixPrompt : freshPrompt);
        let again = await runAgent(reworkFile, sessionFile, reworkBudget);
        // A long build session can outgrow the model's request limit ("Bad Request"): redo the rework in a fresh session.
        if (!again.ok && !turnAbort.signal.aborted && /bad request|context|too long|maximum|too large/i.test(again.error ?? "")) {
          log("warn", "studio rework: fresh session", { sessionId, error: (again.error ?? "").slice(0, 120) });
          await restore?.();
          const fresh = join(root, `rework-fresh-${round}.txt`);
          await writeFile(fresh, freshPrompt);
          const left = reworkBudgetMs(studioTurnTimeoutMs() - (Date.now() - started), renders);
          if (left > 0) again = await runAgent(fresh, null, left);
        }
        if (again.ok) result = again;
        else {
          log("warn", "studio rework failed", { sessionId, error: (again.error ?? "").slice(0, 200) });
          if (!turnAbort.signal.aborted && await restore?.()) restoredComp = compPath;
          break;
        }
      }
      // The last rework may have shrunk the list too.
      await guardDeliverables().catch(() => undefined);
    }
    // Sent while the video was being checked (no agent was running to hear it): one more round before it is rendered and charged.
    if (!result.asked && mapper.questions.length === 0 && !turnAbort.signal.aborted && sessionFile) {
      const declaredCount = Math.max(1, parseDeliverables(await readFile(join(project, DELIVERABLES_FILE), "utf8").catch(() => "")).length);
      const left = studioTurnTimeoutMs() - (Date.now() - started) - renderReserveMs(declaredCount);
      const late = left > 90_000 ? await queuedMessages(db, sessionId).catch(() => []) : [];
      const prepared: Array<{ m: QueuedMessage; text: string }> = [];
      for (const m of late) {
        const files = await addSteerFiles(m).catch((e) => { log("warn", "studio late steer files failed", { sessionId, messageId: m.id, error: errMsg(e) }); return [] as string[]; });
        prepared.push({ m, text: steerText(m.content, files) });
      }
      if (prepared.length) {
        const file = join(root, "late.txt");
        await writeFile(file, prepared.map((p) => p.text).join("\n\n"));
        const again = await runAgent(file, sessionFile, left, new Set(prepared.map((p) => p.m.id)));
        // Mark read only if the late round succeeded; on failure/shutdown leave them queued so nothing is silently dropped.
        if (again.ok) {
          restoredComp = null;
          for (const p of prepared) await takeSteer(p.m).catch((e) => log("warn", "studio late steer not saved", { sessionId, messageId: p.m.id, error: errMsg(e) }));
        } else {
          log("warn", "studio late steer round did not complete", { sessionId, count: prepared.length, error: (again.error ?? "").slice(0, 160) });
        }
        if (again.asked) result = again;
      }
    }
    tm.phase("agent_after");
    mapper.flush();
    clearInterval(liveTimer);
    // The latest edit plays in the chat while the final video is made.
    if (!turnAbort.signal.aborted && !result.asked) await live.flush();
    await scanPreviews().catch(() => undefined);
    await adoptBack();
    const usage = recordUsageFn ? await recordUsageFn() : { costMicros: 0, inputTokens: 0, outputTokens: 0 };
    const totalTurnCostMicros = ctx.usage.reduce((sum, u) => sum + (u.costMicros || 0), 0);

    const reason = turnAbort.signal.aborted ? String(turnAbort.signal.reason) : null;
    if (reason === "shutdown") {
      await db.studioMessage.update({ where: { id: assistantMessageId }, data: { status: "queued" } });
      await db.studioSession.update({ where: { id: sessionId }, data: { status: "queued" } });
      throw new JobAbortedError("shutdown");
    }
    const asked = result.asked || mapper.questions.length > 0;
    // 5. Delivery (not after a question, a cancel or a timeout).
    const attachments: object[] = [];
    let delivered: { renderId: string; version: number } | null = null;
    log("info", "studio agent usage", { sessionId, model, thinking, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, costMicros: usage.costMicros, agentMs: Date.now() - started });
    let renderFailed = false;
    /** Declared videos that didn't finish (the reply names them). */
    const unfinished: string[] = [];
    // Render one composition the engine's way (retries, missing audio, music safety net, flash check). Null = not deliverable.
    // Preserve explicit sound choices across visual-only revisions.
    const soundIntent = [...convo].reverse().find(line=>skipEffects(line) || /\b(?:add|restore|enable|use|include) (?:the )?(?:sound|effects|sfx|foley|audio)\b/i.test(line)) ?? userMsg.content;
    const soundExport = async (file: string, workDir: string) => {
      const result = await finishExport(file, workDir, skipEffects(soundIntent) ? soundIntent : userMsg.content, sessionId, turnAbort.signal)
        .catch(e => { log('warn','studio export sound failed',{error:errMsg(e)}); return null; });
      if (result?.credit) musicCredits.push(result.credit);
      return result?.file ?? file;
    };
    const renderComp = async (comp: string, workDir: string, label: string): Promise<string | null> => {
      let source: string | null = null;
      musicCredits.push(...(await compositionMusicCredits(await readFile(join(comp, "index.html"), "utf8").catch(() => "")).catch(() => [])));
      tm.phase("render");
      mapper.setPhase("rendering", label);
      const out = join(workDir, "engine-render.mp4");
      const prog = progressThrottle(ev.write, label, Date.now);
      prog.emit({ pct: 0, stage: "start" }, true);
      // Sound design pass: a composition with no effects track gets its own listed moments scored with the recorded library.
      try {
        const result = await frameQaSafe(comp, { projectDir: project, signal: turnAbort.signal, timeoutMs: 30_000, cuesOnly: true });
        const planned = result?.cues ?? [];
        let snd = await directSound(comp, planned, {clockRead: Boolean(result), text:soundIntent, speech:Boolean(testimonial) || clipInfo.some(c=>c.hasAudio && !c.reference)});
        // Preserve specialised environmental recordings that have no layered recipe.
        if (snd.reason==='no gestures' && planned.some(c=>c.sfx.startsWith('foley-'))) {
          snd=await autoSound(comp, project, planned, (args, cwd) => runNode(args, cwd, turnAbort.signal));
        }
        if (snd.added || snd.cues) log("info", "studio auto sound", { sessionId, comp: relative(project, comp), ...snd });
      } catch (e) {
        log("warn", "studio auto sound failed", { sessionId, error: String(e).slice(0, 200) });
      }
      const fixedLanes = await repairAudioAutomation(comp).catch(() => 0);
      if (fixedLanes) log("warn", "studio render: repaired audio volume lanes", { sessionId, fixed: fixedLanes });
      const fixedUrls = await fixCompositionScripts(comp).catch(() => 0);
      if (fixedUrls) log("warn", "studio render: repaired library URLs", { sessionId, fixed: fixedUrls });
      // Retries with backoff (longer when the box is out of threads/Chrome slots); later tries use one Chrome worker.
      let rr = await renderWithRetries(
        ({ attempt, workers1 }) => renderComposition(comp, out, { fps: 30, signal: turnAbort.signal, timeoutMs: 10 * 60_000, onProgress: (p) => prog.emit(p, attempt > 0 && p.pct === 0), ...(workers1 ? { workers: 1 } : {}) }),
        {
          signal: turnAbort.signal,
          onRetry: (attempt, r) => log("warn", "studio render retry", { sessionId, attempt, overload: isRenderOverload(r), error: (r.stderr || r.stdout).slice(-300) }),
          waitForRoom: async () => { const w = await waitForTaskRoom({ signal: turnAbort.signal }); if (w.waitedMs > 1000) log("warn", "studio render waited for task room", { sessionId, ...w }); },
        },
      );
      // A dangling music/audio reference blocks the whole render: drop it and render once more.
      if (rr.code !== 0 && !turnAbort.signal.aborted && isMissingAudioError(rr.stderr || rr.stdout) && ((await dropMissingAudio(comp)) + (await repairAudioAutomation(comp))) > 0) {
        log("warn", "studio render: dropped missing audio, rendering again", {});
        rr = await renderComposition(comp, out, { fps: 30, signal: turnAbort.signal, timeoutMs: 10 * 60_000, onProgress: (p) => prog.emit(p, p.pct === 0) });
      }
      log("info", "studio render", { ms: rr.ms, code: rr.code });
      if (rr.code === 0 && (await stat(out).catch(() => null))?.size) {
        source = out;
        // Safety net: no sound in the finished video (and silence wasn't asked for) -> original music fitted to the request.
        if (process.env.STUDIO_MUSIC_FALLBACK !== "0") {
          const info = await probe(out, turnAbort.signal).catch(() => null);
          const withMusic = info ? await ensureMusic({ video: out, workDir, composition: comp, userText: skipEffects(soundIntent) ? soundIntent : userMsg.content, durationSec: info.durationSec, salt: sessionId, signal: turnAbort.signal }).catch((e) => { log("warn", "studio music fallback failed", { error: errMsg(e) }); return null; }) : null;
          if (withMusic) { source = withMusic.file; if (withMusic.credit) musicCredits.push(withMusic.credit); log("info", "studio music fallback", { sessionId, style: withMusic.style, track: withMusic.trackId ?? null }); }
        }
        // Flash safety (WCAG 2.3.1): soften failing seconds; still flashing -> not delivered (handled as a failed render).
        if (process.env.STUDIO_FLASH_CHECK !== "0") {
          const fs = await flashSafe(source, { ffmpeg: (await ffmpegPath()) ?? undefined, signal: turnAbort.signal }).catch(() => null);
          if (fs) log(fs.ok ? "info" : "warn", "studio flash check", { sessionId, ok: fs.ok, windows: fs.windows, softened: fs.softened, ms: fs.ms });
          if (fs && !fs.ok) source = null;
          else if (fs?.file) source = fs.file;
        }
        if (source) prog.emit({ pct: 100, stage: "done" }, true);
      }
      else log("warn", "studio render failed", { error: (rr.stderr || rr.stdout).slice(-300) });
      return source;
    };
    // Several videos declared in ./deliverables.json (variants x ratios): each is rendered and delivered on its own.
    const afterVideos = await videoFiles(project);
    const manifestAt = (await stat(join(project, DELIVERABLES_FILE)).catch(() => null))?.mtimeMs ?? null;
    const declared = manifestAt !== null ? parseDeliverables(await readFile(join(project, DELIVERABLES_FILE), "utf8").catch(() => "")) : [];
    const changedPaths = new Set<string>();
    for (const d of declared) {
      if (d.file && afterVideos.has(d.file) && before.get(d.file) !== afterVideos.get(d.file)) changedPaths.add(d.file);
      if (d.composition && ((await stat(join(project, d.composition, "index.html")).catch(() => null))?.mtimeMs ?? 0) >= turnStart) changedPaths.add(d.composition);
    }
    const set = !reason && !asked ? selectDeliverables(declared, { manifestFresh: manifestAt !== null && manifestAt >= turnStart, rerender, changed: (d) => changedPaths.has(d.composition ?? d.file ?? "") }) : [];
    if (set.length) {
      log("info", "studio deliverables", { sessionId, declared: declared.length, delivering: set.map((d) => d.label) });
      const made: Array<{ d: Deliverable; source: string; dir: string }> = [];
      for (const [i, d] of set.entries()) {
        if (turnAbort.signal.aborted) break;
        const dir = join(root, `deliverable-${i + 1}`);
        await mkdir(dir, { recursive: true });
        let src: string | null = null;
        if (d.file) {
          if (afterVideos.has(d.file)) { src = await soundExport(join(project, d.file), dir); deliveredRels.add(d.file); }
        } else if (d.composition) {
          const comp = join(project, d.composition);
          const html = await readFile(join(comp, "index.html"), "utf8").catch(() => "");
          if (html && !placeholderComposition(html)) src = await renderComp(comp, dir, set.length > 1 ? `Rendering ${d.label} (${i + 1} of ${set.length})` : "Rendering your video");
        }
        if (src) made.push({ d, source: src, dir });
        else { unfinished.push(d.label); log("warn", "studio deliverable not rendered", { sessionId, label: d.label, path: d.composition ?? d.file }); }
      }
      // The set is priced once, on its longest video.
      const lengths = await Promise.all(made.map((m) => probe(m.source, turnAbort.signal).then((x) => x?.durationSec ?? 0, () => 0)));
      const chargeSeconds = Math.max(0, ...lengths);
      let lastError: unknown = null;
      for (const m of made) {
        if (turnAbort.signal.aborted) break;
        try {
          const r = await deliver(ctx, { sessionId, assistantMessageId, workspaceId: session.workspaceId, source: m.source, root: m.dir, costMicros: delivered ? 0 : totalTurnCostMicros, signal: turnAbort.signal, ev: ev.write, mapper, tm, label: m.d.label, declaredRatio: m.d.ratio, chargeSeconds });
          delivered ??= r;
          renderAtts.push({ renderId: r.renderId, label: m.d.label });
        } catch (e) {
          lastError = e;
          unfinished.push(m.d.label);
          log("warn", "studio deliverable delivery failed", { sessionId, label: m.d.label, error: errMsg(e) });
        }
      }
      if (!delivered && lastError) throw lastError;
      renderFailed = !delivered && !reason && !turnAbort.signal.aborted;
    } else if (!reason && !asked) {
      const { comp, agentRel } = deliverySelection(restoredComp,
        restoredComp ? null : (await changedComposition(project, turnStart)) ?? (rerender ? await changedComposition(project, STAGED_MTIME * 1000 + 1) : null),
        pickDelivered(before, afterVideos));
      const agentMtime = agentRel ? (before.get(agentRel) === undefined ? (await stat(join(project, agentRel)).catch(() => null))?.mtimeMs ?? 0 : 0) : 0;
      const compMtime = comp ? (await stat(join(comp, "index.html")).catch(() => null))?.mtimeMs ?? 0 : 0;
      let source: string | null = null;
      // The engine owns the final render; an agent MP4 wins only as a footage-only edit newer than any composition.
      // ...but not a clip the composition itself uses, nor a scratch cut much shorter than the composition (a 3 s trim once shipped as the ad).
      const agentIsFinal = agentRel && comp ? await agentCutIsFinal(join(project, agentRel), comp, turnAbort.signal) : true;
      if (agentRel && agentIsFinal && (!comp || agentMtime > compMtime)) {
        deliveredRels.add(agentRel);
        source = await soundExport(join(project, agentRel), root);
      } else if (comp && placeholderComposition(await readFile(join(comp, "index.html"), "utf8").catch(() => ""))) {
        // Never deliver the starter canvas or the sample ad as the user's video.
        log("warn", "studio: composition still placeholder, not delivering", { sessionId });
        renderFailed = true;
      } else if (comp) {
        source = await renderComp(comp, root, "Rendering your video");
        // An older agent MP4 is only an intermediate (often a raw footage cut): never pass it off as the finished video.
        if (!source && agentRel) log("warn", "studio render failed; not delivering the older agent file", { sessionId, agentRel });
      }
      renderFailed = !source && Boolean(comp);
      if (source) {
        delivered = await deliver(ctx, { sessionId, assistantMessageId, workspaceId: session.workspaceId, source, root, costMicros: totalTurnCostMicros, signal: turnAbort.signal, ev: ev.write, mapper, tm });
        renderAtts.push({ renderId: delivered.renderId });
      }
    }
    attachments.push(...renderAtts);
    tm.phase("pack");
    // 6. Persist the session (project tar + agent session file).
    const tgz = join(root, "out.tar.gz");
    const packed = await packProject(project, tgz, deliveredRels);
    const update: { projectKey?: string; agentStateKey?: string } = {};
    if (packed.ok) {
      update.projectKey = studioKeys.project(session.workspaceId, sessionId);
      await storage.put(update.projectKey, await readFile(tgz), "application/gzip");
    } else log("warn", "studio pack failed", { error: packed.error });
    // Stopped before the agent said where its memory is: take the newest one, so "not like that" after a Stop still knows the video.
    sessionFile ??= await newestSession(motionSessions);
    if (sessionFile && (await stat(sessionFile).catch(() => null))?.size) {
      update.agentStateKey = studioKeys.agentState(session.workspaceId, sessionId);
      await storage.put(update.agentStateKey, await readFile(sessionFile), "application/x-ndjson");
    }
    // Never end a "your video is ready" turn without a video: say so (nothing is charged); the project is saved above.
    if (renderFailed && !reason) throw Object.assign(new Error(RENDER_FAILED), { studioCode: "render" });
    tm.phase("finish");
    // 7. Finish the message.
    if (reason === "closed") {
      await ev.drain();
      return { ok: false, code: "closed" };
    }
    if (reason) {
      const code = reason === "cancelled" ? "cancelled" : "timeout";
      ev.write([{ type: "error", data: { message: friendlyError(code), code } }]);
      await db.studioMessage.update({ where: { id: assistantMessageId }, data: { status: code === "cancelled" ? "cancelled" : "error", content: code === "cancelled" ? userFacingText(mapper.finalText()) : errorReply(code), error: code, attachments } });
      // A newer turn already owns the session (the user moved on): keep its status and project.
      if (await isLatestReply(db, sessionId, assistantMessageId)) await db.studioSession.update({ where: { id: sessionId }, data: { ...update, status: code === "cancelled" ? "idle" : "error", lastActivityAt: new Date() } });
      ev.write([{ type: "done", data: { messageId: assistantMessageId } }]);
      await ev.drain();
      // The Monday video timed out: make it once more by itself (not after a cancel: the customer stopped it).
      if (code === "timeout" && session.autopilotWeek !== null) await retryAutopilotTurn(db, sessionId, ctx.now()).catch((e) => log("warn", "autopilot retry failed", { sessionId, error: errMsg(e) }));
      return { ok: false, code };
    }
    if (!result.ok && !asked && !delivered) throw new Error(result.error ?? "agent failed");
    for (const q of mapper.questions) attachments.push({ question: q });
    let content = finalReply(mapper.finalText(), { delivered: Boolean(delivered), asked });
    if (!content && delivered) content = "Here's your video.";
    if (delivered && unfinished.length) content = `${content}\n\n${unfinishedNote(unfinished)}`;
    if (delivered && musicCredits.length) content = withMusicCredit(content, [...new Set(musicCredits)]);
    mapper.setPhase("done", "Done");
    await db.studioMessage.update({ where: { id: assistantMessageId }, data: { status: "done", content, attachments } });
    await db.studioSession.update({ where: { id: sessionId }, data: { ...update, status: asked ? "awaiting_user" : "idle", lastActivityAt: new Date() } });
    if (session.title === "New video") await nameSession(ctx, sessionId, userMsg.content, content).catch((e) => log("warn", "studio title failed", { error: errMsg(e) }));
    ev.write([{ type: "done", data: { messageId: assistantMessageId } }]);
    await ev.drain();
    const timing = tm.summary();
    log("info", "studio turn timing", { sessionId, model, ...timing });
    return { ok: true, asked, timing, renderId: delivered?.renderId ?? null, version: delivered?.version ?? null, renders: renderAtts.length, ms: Date.now() - started, costMicros: usage.costMicros };
  } catch (e) {
    if (e instanceof JobAbortedError) throw e;
    const code = (e as { studioCode?: string }).studioCode ?? "failed";
    log("error", "studio turn failed", { sessionId, error: errMsg(e) });
    mapper.flush();
    // The video was already made and charged, then something small failed (saving the project, the title...): it is delivered. Never say "failed" or "not charged" over it.
    const madeAll = await db.studioRender.findMany({ where: { messageId: assistantMessageId }, orderBy: { version: "asc" }, select: { id: true } }).catch(() => []);
    const made = madeAll[0];
    if (made) {
      const atts = renderAtts.length ? renderAtts : madeAll.map((r) => ({ renderId: r.id }));
      ev.write([{ type: "done", data: { messageId: assistantMessageId } }]);
      await db.studioMessage.update({ where: { id: assistantMessageId }, data: { status: "done", content: userFacingText(mapper.finalText()) || "Here's your video.", attachments: atts } }).catch(() => undefined);
      if (await isLatestReply(db, sessionId, assistantMessageId).catch(() => true)) await db.studioSession.update({ where: { id: sessionId }, data: { status: "idle", lastActivityAt: new Date() } }).catch(() => undefined);
      await ev.drain();
      return { ok: true, renderId: made.id, note: errMsg(e).slice(0, 200) };
    }
    ev.write([{ type: "status", data: { phase: "error" satisfies StudioPhase, label: "Something went wrong" } }, { type: "error", data: { message: friendlyError(code), code } }, { type: "done", data: { messageId: assistantMessageId } }]);
    // The reply is the one plain sentence; the chat shows it once (a failed render must not leave Ozzy's "it's ready" text standing either).
    const content = errorReply(code);
    await db.studioMessage.update({ where: { id: assistantMessageId }, data: { status: "error", error: errMsg(e).slice(0, 500), content } }).catch(() => undefined);
    if (await isLatestReply(db, sessionId, assistantMessageId).catch(() => true)) await db.studioSession.update({ where: { id: sessionId }, data: { status: "error", lastActivityAt: new Date() } }).catch(() => undefined);
    await ev.drain();
    // The Monday video gets one automatic retry (rebuilt from today's data when it starts).
    if (session.autopilotWeek !== null) await retryAutopilotTurn(db, sessionId, ctx.now()).catch((err) => log("warn", "autopilot retry failed", { sessionId, error: errMsg(err) }));
    return { ok: false, error: errMsg(e).slice(0, 300) };
  } finally {
    clearTimeout(timer);
    clearInterval(cancelPoll);
    clearInterval(tick);
    clearInterval(liveTimer);
    ctx.signal.removeEventListener("abort", onShutdown);
    if (adoptBackFn) await adoptBackFn().catch(() => undefined);
    if (!usageRecorded && recordUsageFn) await recordUsageFn().catch(() => undefined);
    if (!process.env.STUDIO_KEEP_WORKDIR) {
      await rm(root, { recursive: true, force: true }).catch(() => undefined);
      await rmdir(dirname(root)).catch(() => undefined); // only when no other turn of this session is using it
    }
  }
}

/**
 * Probe, watermark/cap, upload, then charge + record in one transaction. One call per delivered video; a turn's further
 * videos (label set, from ./deliverables.json) are recorded on the same message and never charged again (planTurnCharge).
 * `root` must be a folder of its own per video (its scratch files have fixed names).
 */
async function deliver(ctx: JobContext, o: { sessionId: string; assistantMessageId: string; workspaceId: string; source: string; root: string; costMicros: number; signal: AbortSignal; ev: (rows: StudioEventRow[]) => void; mapper: StudioEventMapper; tm?: TurnTimer; label?: string; declaredRatio?: string; chargeSeconds?: number }): Promise<{ renderId: string; version: number }> {
  const { db, storage } = ctx;
  const info = await probeMedia(o.source, o.signal);
  if (!info?.hasVideo || !info.width || !info.height) throw Object.assign(new Error("delivered file is not a video"), { studioCode: "delivery" });
  const finishing = o.label ? `Finishing ${o.label}` : "Finishing your video";
  o.mapper.setPhase("reviewing", finishing);
  o.tm?.phase("finalize");
  const ratio = ratioOf(info.width, info.height);
  if (o.declaredRatio && o.declaredRatio !== ratio) log("warn", "studio deliverable ratio differs from its declaration", { sessionId: o.sessionId, label: o.label, declared: o.declaredRatio, rendered: ratio });
  const ws = await withHome(db, await db.adsWorkspace.findUniqueOrThrow({ where: { id: o.workspaceId } }));
  const session = await db.studioSession.findUniqueOrThrow({ where: { id: o.sessionId }, select: { freeVideo: true, autopilotWeek: true } });
  const prior = await db.studioRender.findMany({ where: { sessionId: o.sessionId }, orderBy: { version: "asc" }, select: { messageId: true, watermarked: true, free: true, kind: true } });
  const priorRenders = prior.length;
  // Watermark and length cap apply to every video of the set.
  const maxSeconds = isPaidStudioWorkspace(ws) ? STUDIO_MAX_SECONDS.paid : STUDIO_MAX_SECONDS.free;
  const seconds = Math.min(info.durationSec ?? 0, maxSeconds);
  const chargeSeconds = o.chargeSeconds !== undefined ? Math.min(Math.max(o.chargeSeconds, seconds), maxSeconds) : undefined;
  let watermark = planTurnCharge(ws, { prior, messageId: o.assistantMessageId, seconds: chargeSeconds ?? seconds, sessionFree: session.freeVideo, autopilot: session.autopilotWeek !== null }).watermark;
  for (let attempt = 0; attempt < 2; attempt++) {
    const out = join(o.root, `deliver-${attempt}.mp4`);
    o.ev([{ type: "progress", data: { pct: 0, label: finishing } }]);
    const fin = await finalizeDelivery({ input: o.source, output: out, maxSeconds, watermark, width: info.width, height: info.height, hasAudio: info.hasAudio, pngPath: join(o.root, "wm.png"), signal: o.signal, info });
    if (!fin.ok) throw Object.assign(new Error(`finalize failed: ${fin.error}`), { studioCode: "delivery" });
    if (fin.error) log("warn", "studio finalize fallback", { sessionId: o.sessionId, detail: fin.error });
    o.ev([{ type: "progress", data: { pct: 100, label: finishing } }]);
    o.tm?.phase("upload");
    const final = await probeMedia(out, o.signal);
    const version = priorRenders + 1 + attempt;
    const key = studioKeys.render(o.workspaceId, o.sessionId, version);
    const posterKey = studioKeys.poster(o.workspaceId, o.sessionId, version);
    const jpg = join(o.root, `poster-${attempt}.jpg`);
    const [, hasPoster] = await Promise.all([
      readFile(out).then((buf) => storage.put(key, buf, "video/mp4")),
      posterFrame(out, jpg, final?.durationSec ?? seconds, o.signal).then(async (ok) => {
        if (ok) await storage.put(posterKey, await readFile(jpg), "image/jpeg");
        return ok;
      }),
    ]);
    const uploadedKeys = hasPoster ? [key, posterKey] : [key];
    o.tm?.phase("charge");
    let r: Awaited<ReturnType<typeof chargeAndRecord>>;
    try {
      r = await chargeAndRecord(db, {
        sessionId: o.sessionId, messageId: o.assistantMessageId, workspaceId: o.workspaceId,
        key: () => key, posterKey: () => (hasPoster ? posterKey : null),
        ratio, seconds: final?.durationSec ?? seconds, ...(chargeSeconds !== undefined ? { chargeSeconds } : {}), width: info.width, height: info.height, costMicros: o.costMicros,
      }, watermark, ctx.now());
    } catch (e) {
      await storage.deleteRunObjects(uploadedKeys).catch(() => undefined);
      throw e;
    }
    if (!r.ok) {
      await storage.deleteRunObjects(uploadedKeys).catch(() => undefined);
      watermark = true;
      continue;
    }
    if (r.version !== version) log("warn", "studio render version moved", { expected: version, got: r.version });
    o.ev([
      { type: "render", data: { renderId: r.renderId, version: r.version, ratio, seconds: Math.round((final?.durationSec ?? seconds) * 10) / 10, watermarked: watermark, free: r.decision.free || r.decision.useFreeVideo || session.freeVideo === true || r.decision.insufficient, ...(hasPoster ? { posterKey } : {}), ...(o.label ? { label: o.label } : {}) } },
      { type: "charge", data: { renderId: r.renderId, credits: r.decision.deducted, free: r.decision.deducted === 0, balanceAfter: r.balanceAfter, freeVideosLeft: r.freeVideosLeft, ...(r.decision.insufficient ? { insufficient: true, neededCredits: r.decision.credits } : {}) } },
    ]);
    return { renderId: r.renderId, version: r.version };
  }
  throw Object.assign(new Error("charge state kept changing"), { studioCode: "delivery" });
}

/** Pure: the reply line for declared videos that didn't finish (the rest were delivered). */
export function unfinishedNote(labels: readonly string[]): string {
  const list = labels.join(", ");
  return labels.length === 1 ? `${list} didn't finish. Ask me to render it again.` : `${list} didn't finish. Ask me to render them again.`;
}

/** A 3-6 word title from the first exchange (cheap call, low reasoning). */
async function nameSession(ctx: JobContext, sessionId: string, userText: string, reply: string): Promise<void> {
  const r = await ctx.provider.text({
    system: "You name video projects. Reply with a 3-6 word title in plain words, no quotes, no trailing punctuation.",
    prompt: `User's request: ${userText.slice(0, 600)}\nReply: ${reply.slice(0, 300)}`,
    reasoning: "low",
    signal: ctx.signal,
  });
  ctx.usage.push(r.usage);
  const title = r.text.trim().replace(/^["'“]+|["'”.]+$/g, "").split(/\s+/).slice(0, 6).join(" ").slice(0, 60);
  if (title) await ctx.db.studioSession.updateMany({ where: { id: sessionId, title: "New video" }, data: { title } });
}

/** An agent-written MP4 counts as the finished video only if the composition doesn't use it and it's about as long as the composition. */
export async function agentCutIsFinal(file: string, comp: string, signal: AbortSignal): Promise<boolean> {
  const html = await readFile(join(comp, "index.html"), "utf8").catch(() => "");
  if (!html) return true;
  if (html.includes(basename(file))) return false;
  // The agent's own preview can be newer than its HTML, but cannot include a pending automatic stem.
  // A preview can live anywhere in the project. The clock and the isolated bed, not the
  // output folder, tell us that Studio still owns the final mix. Keep authored cuts intact.
  if (process.env.STUDIO_AUTO_SFX !== "0" &&
      !/<video\b|data-(?:sound-design|ozzy-sound)\s*=|<meta\b[^>]*mixed with [^>]*sound effects/i.test(html)) {
    const audio = html.match(/<audio\b[^>]*>/gi) ?? [];
    const musicOnly = audio.length === 1 && /\bid\s*=\s*["'](?:music|bed|soundtrack|bgm)["']/i.test(audio[0]!);
    if ((musicOnly || (!audio.length && dirname(file) === join(comp, "renders"))) &&
        (/window\.__cues\s*=|\bid\s*=\s*["']CUES["']/.test(html) || physicalActions(html, []).length > 0)) return false;
  }
  const dur = Number(/data-duration="([\d.]+)"/.exec(html)?.[1] ?? 0);
  if (!(dur > 0)) return true;
  const info = await probe(file, signal).catch(() => null);
  return !info?.durationSec || info.durationSec >= dur * 0.7;
}

/** Pure: is this still the kit's starter content (the blank canvas placeholder or an unrewritten sample ad)? */
export function placeholderComposition(html: string): boolean {
  // Comments and notes are not on screen: only markup, scripts and DATA count.
  const live = html.replace(/<!--[\s\S]*?-->/g, " ").replace(/\/\*[\s\S]*?\*\//g, " ");
  return />line here\.<|Northside Bikes|Quillo\b|Studio Rue|Priya R\.|Lumen &(amp;)? Lace|lumenandlace\.example|555\.010\.0134|Sample City/.test(live);
}
