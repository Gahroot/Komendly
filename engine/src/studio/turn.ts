import { homedir } from "node:os";
// studio_turn job: one conversational turn of Ozzy Studio.
// Restore the session (project tar + agent session file from S3) -> run the EZ Motion agent for ONE turn in a
// child process (run-studio-agent.mjs) -> stream friendly StudioEvent rows -> deliver the newest MP4 the agent
// rendered (watermark + length cap by the engine) -> charge in one transaction -> persist the session.
import { spawn } from "node:child_process";
import { dropMissingAudio, isMissingAudioError } from "./missing-audio";
import { access, appendFile, copyFile, mkdir, readFile, rm, rmdir, stat, writeFile } from "node:fs/promises";
import { basename, delimiter, dirname, extname, join, relative } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import {
  STUDIO_MAX_SECONDS,
  StudioTurnPayloadSchema,
  isReferenceAttachment,
  studioKeys,
  type StudioPhase,
} from "../../../src/lib/studio/contracts";
import type { Db } from "../db";
import { JobAbortedError } from "../jobs/abort";
import { PermanentJobError, type JobContext, type JobHandler } from "../jobs/context";
import { errMsg, log } from "../log";
import { agentUsage } from "../modules/ezmotion/agent";
// @ts-expect-error plain .mjs helper shared with the agent child process
import { flashSafe } from "../modules/ezmotion/agent/pixel-qa.mjs";
import { isRenderOverload, renderWithRetries } from "./render-retry";
import { isLatestReply, studioWorkdir, waitForEarlierTurns } from "./turn-order";
import { type RenderProgress, ffmpegPath, probe, renderComposition } from "../modules/ezmotion/runtime";
import { Limiter } from "../providers/limiter";
import { pickStudioModel } from "./model-choice";
import { installStudioKit } from "./kit-install";
import { installBrandPhotos } from "./brand-photos";
import { installSiteComponents } from "./site-components";
import { compositionMusicCredits, ensureMusic, withMusicCredit } from "./music-fallback";
import { ensureBrandWorld } from "./brand-world";
import { fixCompositionScripts } from "./script-urls";

/** The user says this video is for someone else (a client, a friend), so their own brand must stay out. */
export function isForSomeoneElse(text: string): boolean {
  return /\b(for (a|my) client|client'?s (business|brand)|not (for )?my (own )?(business|brand)|don'?t use my (logo|brand|photos|website))/i.test(text);
}

/** Same website (host without www), for matching a brand profile to a launch URL. */
export function sameSite(a: string | null | undefined, b: string | null | undefined): boolean {
  const host = (u: string | null | undefined) => { try { return new URL(String(u)).hostname.replace(/^www\./, "").toLowerCase(); } catch { return null; } };
  const x = host(a), y = host(b);
  return Boolean(x && y && x === y);
}
import { compositionSheet, editReworkPrompt, needsRework, reworkPrompt, tasteCheck, writeConcept } from "./creative";
import { guardRoute } from "../jobs/extract/crawl";
import { assertPublicUrl } from "../net/ssrf";
import { chooseStudioBrain, codexWeeklyPctSeen, isCodexLimitError, mimoAtPct, mimoAuth, MIMO_DEFAULT_MODEL, type StudioBrain } from "./brain";
import { type BriefUpload, cleanUploadNames, launchBrief, studioBrief, turnPrompt } from "./brief";
import { chargeAndRecord, decideCharge, isPaidStudioWorkspace } from "./charge";
import { errorReply, friendlyError } from "./failure";
import { failStudioTurn, studioTurnMaxAgeMs } from "./stuck";
import { freshAutopilotMessage, retryAutopilotTurn } from "../jobs/autopilot-retry";
import { type StudioEventRow, StudioEventMapper, finalReply, parseChildLine, userFacingText } from "./events";
import { finalizeDelivery, posterFrame, probeMedia, ratioOf } from "./media";
import { changedComposition, packProject, pickDelivered, unpackProject, videoFiles } from "./project";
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

/** Time the taste rework may use: what's left of the turn minus 6 minutes for render and delivery; 0 = skip (under 4 minutes). */
export function reworkBudgetMs(leftMs: number): number {
  const b = leftMs - 6 * 60_000;
  return b >= 4 * 60_000 ? b : 0;
}

export function studioTurnTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  return Number(env.STUDIO_TURN_TIMEOUT_MS) || 25 * 60_000;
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
  return (ctx) => limiter.run(() => studioTurn(ctx), ctx.signal);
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
  if (ctx.now().getTime() - asstMsg.createdAt.getTime() > studioTurnMaxAgeMs(autopilot)) {
    await failStudioTurn(db, { sessionId, assistantMessageId, code: "stale", note: "waited too long in the queue", now: ctx.now() });
    return { skipped: "stale" };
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
  const ws = await db.adsWorkspace.findUniqueOrThrow({ where: { id: session.workspaceId } });
  const started = Date.now();
  const tm = turnTimer(Date.now);
  tm.phase("setup");
  const ev = eventWriter(db, sessionId, assistantMessageId);
  const mapper = new StudioEventMapper(ev.write, Date.now);
  await db.studioMessage.update({ where: { id: assistantMessageId }, data: { status: "streaming", jobId: ctx.job.id } });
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
  const cancelPoll = setInterval(() => {
    db.studioMessage.findUnique({ where: { id: assistantMessageId }, select: { status: true } })
      .then((m) => { if (m?.status === "cancelled") turnAbort.abort("cancelled"); })
      .catch(() => undefined);
  }, 2_000);
  const tick = setInterval(() => mapper.tick(), 150);
  const creds = ctx.provider.agentCredentials;
  let leased: Awaited<ReturnType<NonNullable<typeof creds>["lease"]>> | null = null;
  // First video of a chat on Sol, edits of an existing video on Luna (see ./model-choice.ts).
  const { model, thinking, edit: editTurn } = pickStudioModel({ env: process.env, hasVideo: (await db.studioRender.count({ where: { sessionId } })) > 0 });
  let sessionFile: string | null = null;
  let deliveredRel: string | null = null;
  const musicCredits: string[] = [];
  let liveTimer: ReturnType<typeof setInterval> | undefined;
  try {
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
    // 2. Uploads (this message's attachments + every earlier one in the session) and the brand.
    const msgs = await db.studioMessage.findMany({ where: { sessionId, role: "user", createdAt: { lte: userMsg.createdAt } }, select: { attachments: true } });
    const ids = [...new Set(msgs.flatMap((m) => attachmentIds(m.attachments)))];
    const referenceIds = new Set(msgs.flatMap((m) => (Array.isArray(m.attachments) ? m.attachments.flatMap((a: unknown) => (isReferenceAttachment(a) ? [a.uploadId] : [])) : [])));
    const uploads = await db.studioUpload.findMany({
      where: { workspaceId: session.workspaceId, status: { in: ["uploaded", "ready"] }, OR: [{ sessionId }, { id: { in: ids } }] },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    const names = cleanUploadNames(uploads.map((u) => u.filename));
    const briefUploads: BriefUpload[] = [];
    const thisMsg = new Set(attachmentIds(userMsg.attachments));
    const attached: BriefUpload[] = [];
    for (const [i, u] of uploads.entries()) {
      const file = names[i] ?? `file-${i + 1}`;
      await writeFile(join(project, "uploads", file), await storage.get(u.key));
      const b: BriefUpload = { file, kind: kindOf(u.mime), durationSec: u.durationSec, width: u.width, height: u.height, ...(referenceIds.has(u.id) ? { reference: true } : {}) };
      briefUploads.push(b);
      if (thisMsg.has(u.id)) attached.push(b);
    }
    const latestBp = await db.brandProfile.findFirst({ where: { workspaceId: session.workspaceId }, orderBy: { updatedAt: "desc" } });
    // A launch video is about the site they launched: never mix in another brand from the workspace (agencies keep many).
    const launchUrl = parsed.data.launch?.url ?? (/\bon (https?:\/\/\S+)/.exec(await readFile(join(project, "launch.md"), "utf8").catch(() => ""))?.[1] ?? null);
    // The whole conversation so far (the first message holds the brief; later ones are answers and changes).
    const convo = (await db.studioMessage.findMany({ where: { sessionId, role: "user", createdAt: { lte: userMsg.createdAt } }, orderBy: { createdAt: "asc" }, select: { content: true } })).map((m) => m.content.trim()).filter(Boolean);
    const forClient = convo.some(isForSomeoneElse);
    const bp = forClient || (launchUrl && latestBp && !sameSite(latestBp.url, launchUrl)) ? null : latestBp;
    let logoFile: string | null = null;
    if (bp?.logoKey) {
      logoFile = `logo${extname(bp.logoKey) || ".png"}`;
      await storage.get(bp.logoKey).then((b) => writeFile(join(project, "brand", logoFile as string), b)).catch(() => { logoFile = null; });
    }
    // Real pieces of their website (cached per brand version; first capture ~6-10 s, never fails the turn).
    const site = bp?.url && process.env.STUDIO_SITE_COMPONENTS !== "0"
      ? await installSiteComponents({ storage, project, workspaceId: session.workspaceId, brandProfileId: bp.id, version: String(bp.updatedAt.getTime()), url: bp.url, browser: () => ctx.shared.renderBrowser(), guard: guardRoute, assertUrl: (u) => assertPublicUrl(u), log: (m, d) => log("warn", m, d) })
      : [];
    const photos = bp ? await installBrandPhotos({ storage, project, assets: bp.assets, logoKey: bp.logoKey, onError: (error, key) => log("warn", "studio brand photo skipped", { key, error }) }) : [];
    const paid = isPaidStudioWorkspace(ws);
    const brand = bp ? {
      name: bp.name, url: bp.url,
      colors: (Array.isArray(bp.colors) ? bp.colors : []).flatMap((c) => (c && typeof c === "object" && typeof (c as { hex?: unknown }).hex === "string" ? [{ hex: (c as { hex: string }).hex, role: (c as { role?: string }).role }] : [])).slice(0, 6),
      fonts: (Array.isArray(bp.fonts) ? bp.fonts : []).flatMap((f) => (f && typeof f === "object" && typeof (f as { family?: unknown }).family === "string" ? [{ family: (f as { family: string }).family, role: (f as { role?: string }).role }] : [])).slice(0, 3),
      logoFile,
      photos,
      site,
    } : null;
    await installStudioKit(project, brand).catch((e) => log("warn", "studio kit install failed", { error: errMsg(e) }));
    // The recipe is picked from the whole conversation (the first message holds the brief), so "bigger text" keeps the job's recipe.
    await writeFile(join(project, "studio.md"), studioBrief({ brand, uploads: briefUploads, paid, userText: convo.join("\n") || userMsg.content }));
    // Launch video: real recorded footage + the launch structure (./launch.md stays in the project for revisions).
    const launch = parsed.data.launch;
    if (launch) {
      const byName = new Map<string, string>();
      uploads.forEach((u, i) => { if (!byName.has(u.filename)) byName.set(u.filename, names[i] ?? ""); });
      await writeFile(join(project, "launch.md"), launchBrief(launch, (n) => byName.get(n) || null));
    }
    if (await access(join(project, "launch.md")).then(() => true, () => false)) {
      await appendFile(join(project, "studio.md"), "\n## Launch video\n- This chat is a product launch video: read ./launch.md (what they shipped, the recorded footage of their product and the structure). Their recorded footage is the hero, shown inside a device or browser frame in a lit scene with depth; never full-bleed with captions over it (the site's own text clashes with yours). Your words go in clear space beside, above or below the frame, on a calm background, and only one caption at a time.\n");
    }
    // Brand world: the director designs this brand's world, type and components once (cached per brand version).
    let world: string | null = null;
    if (!editTurn && bp && brand && process.env.STUDIO_CONCEPT !== "0") {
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
    if (!editTurn && process.env.STUDIO_CONCEPT !== "0") {
      tm.phase("concept");
      mapper.setPhase("thinking", "Planning the look");
      concept = await writeConcept(ctx.provider, { userText: convo.length > 1 ? convo.map((c, i) => (i === 0 ? c : `Then the user added: ${c}`)).join("\n\n") : userMsg.content, brand, uploads: briefUploads, launch: Boolean(parsed.data.launch), ...(world ? { world } : {}) }, ctx.usage, turnAbort.signal).catch((e) => { log("warn", "studio concept failed", { error: errMsg(e) }); return null; });
      if (concept) await writeFile(join(project, "concept.md"), `${concept}\n`);
    }
    const promptFile = join(root, "prompt.txt");
    await writeFile(promptFile, turnPrompt({ userText: userMsg.content, firstTurn, attached, concept: Boolean(concept) }));
    if (attached.some((a) => a.reference)) mapper.setPhase("looking", "Studying the ad");
    else if (attached.some((a) => a.kind === "video")) mapper.setPhase("looking", "Watching your footage");

    tm.phase("login");
    // 3. Login for the child (leased; a refreshed pair is adopted back after the run).
    await writeAgentSettings(home);
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home, EZCODER_NO_UPDATE_CHECK: "1", HYPERFRAMES_NO_TELEMETRY: "1", HYPERFRAMES_NO_UPDATE_CHECK: "1" };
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
    // A refreshed Codex pair is adopted back (before any switch to MiMo rewrites auth.json).
    const adoptBack = async () => {
      if (!creds || !leased) return;
      try {
        const after = (JSON.parse(await readFile(join(home, ".ezcoder", "auth.json"), "utf8")) as { openai?: typeof leased }).openai;
        if (after?.refreshToken && after.refreshToken !== leased.refreshToken) await creds.adopt(after);
      } catch { /* unchanged */ }
    };
    const resumeSnapshot = resume ? await readFile(resume).catch(() => null) : null;

    // 4. Run one turn.
    const before = await videoFiles(project);
    const turnStart = Date.now() - 1_000;
    // The last turn's final render failed: render the saved composition this time even if the agent leaves it untouched.
    const lastReply = await db.studioMessage.findFirst({ where: { sessionId, role: "assistant", id: { not: assistantMessageId } }, orderBy: { createdAt: "desc" }, select: { status: true, error: true } });
    const rerender = lastReply?.status === "error" && (lastReply.error ?? "").startsWith(RENDER_FAILED);
    let lastTool = { name: "", arg: "" };
    let previews = 0;
    const previewSeen = new Set<string>();
    const scanPreviews = async () => {
      if (previews >= 8) return;
      const { readdir } = await import("node:fs/promises");
      const found: string[] = [];
      const walk = async (d: string, rel: string, depth: number): Promise<void> => {
        if (depth > 4) return;
        for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
          if (e.isDirectory()) { if (!["uploads", "brand", "node_modules", "assets", ".git"].includes(e.name)) await walk(join(d, e.name), `${rel}${e.name}/`, depth + 1); }
          else if (/\.(png|jpe?g)$/i.test(e.name)) found.push(`${rel}${e.name}`);
        }
      };
      await walk(project, "", 0);
      for (const rel of found.sort()) {
        if (previews >= 8 || previewSeen.has(rel)) continue;
        const s = await stat(join(project, rel)).catch(() => null);
        if (!s || s.mtimeMs < turnStart || s.size > 6_000_000) continue;
        previewSeen.add(rel);
        previews++;
        const name = `${assistantMessageId}-${previews}${extname(rel).toLowerCase()}`;
        const key = studioKeys.preview(session.workspaceId, sessionId, name);
        await storage.put(key, await readFile(join(project, rel)), /\.png$/i.test(rel) ? "image/png" : "image/jpeg");
        ev.write([{ type: "preview", data: { key, caption: /contact|sheet/i.test(rel) ? "Checking the frames" : "A look at the work in progress" } }]);
      }
    };
    // How many user turns came before this one (0 = first message of the session): Ozzy only asks the user in turn 0.
    const priorUserTurns = Math.max(0, (await db.studioMessage.count({ where: { sessionId, role: "user" } })) - 1);
    // Live preview: publish the playable composition as soon as it exists (and again when it changes, throttled).
    const live = livePublisher({ storage, workspaceId: session.workspaceId, sessionId, messageId: assistantMessageId, project, findComposition: () => changedComposition(project, turnStart), emit: (row) => ev.write([row]), now: Date.now });
    liveTimer = setInterval(() => void live.tick(), 3_000);
    const runAgent = (promptPath: string = promptFile, sessionPath: string | null | undefined = resume, budgetMs?: number) => new Promise<{ ok: boolean; error?: string; asked: boolean; usage?: { inputTokens: number; outputTokens: number; cacheRead: number } }>((resolve) => {
      const brainArgs = brain === "mimo" ? ["--provider", "xiaomi", "--model", process.env.STUDIO_MIMO_MODEL || MIMO_DEFAULT_MODEL] : ["--model", model];
      const child = spawn(process.execPath, [RUNNER, project, promptPath, ...brainArgs, "--thinking", thinking, "--turn", String(priorUserTurns), ...(sessionPath ? ["--session", sessionPath] : [])], { cwd: project, env, stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32" });
      // The agent's own preview/snapshot servers and background tasks share its process group: kill the whole group.
      const killGroup = (sig: NodeJS.Signals) => {
        try {
          if (child.pid && process.platform !== "win32") process.kill(-child.pid, sig);
          else child.kill(sig);
        } catch { /* already gone */ }
      };
      let done: { ok: boolean; error?: string; asked: boolean; usage?: { inputTokens: number; outputTokens: number; cacheRead: number } } = { ok: false, error: "agent exited without a result", asked: false };
      let stderr = "";
      child.stderr.on("data", (d: Buffer) => (stderr = (stderr + d.toString()).slice(-4_000)));
      createInterface({ input: child.stdout }).on("line", (raw) => {
        const line = parseChildLine(raw);
        if (!line) return;
        if (line.type === "session") sessionFile = line.path;
        else if (line.type === "usage") done.usage = line;
        else if (line.type === "qa") log("info", "studio qa", { sessionId, ...(line as Record<string, unknown>) });
        else if (line.type === "done") done = { ...done, ok: line.ok, error: line.error, asked: (line as { asked?: boolean }).asked === true };
        else {
          if (line.type === "tool_end" && (lastTool.name === "screenshot" || /contact-sheet/.test(lastTool.arg))) void scanPreviews().catch(() => undefined);
          if (line.type === "tool") { lastTool = { name: line.name, arg: line.arg }; tm.toolStart(line.name, line.arg); }
          else if (line.type === "tool_end") tm.toolEnd();
          mapper.handle(line);
        }
      });
      const kill = () => killGroup("SIGTERM");
      // A spawn that fails under load (EAGAIN) fails this turn, not the whole engine.
      child.on("error", (e) => { done = { ...done, ok: false, error: `spawn failed: ${e.message}` }; resolve(done); });
      turnAbort.signal.addEventListener("abort", kill, { once: true });
      // An optional round (the taste rework) gets its own budget so it can't eat the time the delivery needs.
      const budget = budgetMs ? setTimeout(() => { done = { ...done, ok: false, error: "round budget used up" }; kill(); }, budgetMs) : null;
      child.on("close", (code) => {
        if (budget) clearTimeout(budget);
        turnAbort.signal.removeEventListener("abort", kill);
        // Leftover preview servers from this turn (so "too many preview sessions" can never build up).
        killGroup("SIGKILL");
        if (!done.ok && code !== 0) log("warn", "studio agent exited", { code, stderr: stderr.slice(-600) });
        setTimeout(() => resolve(done), 50);
      });
    });
    tm.phase("agent");
    // The build gets the turn's time minus 5 minutes: when it runs long (e.g. still polishing after QA),
    // the composition it has so far is delivered instead of the whole turn timing out with nothing.
    const buildBudget = Math.max(60_000, studioTurnTimeoutMs() - 5 * 60_000 - (Date.now() - started));
    let result = await runAgent(promptFile, resume, buildBudget);
    let outOfTime = false;
    if (!result.ok && result.error === "round budget used up" && !turnAbort.signal.aborted && (await changedComposition(project, turnStart))) {
      log("warn", "studio build ran long: delivering the composition so far", { sessionId });
      result = { ok: true, asked: false, ...(result.usage ? { usage: result.usage } : {}) };
      outOfTime = true;
    }
    // Codex hit its plan limit mid-turn: put the session back as it was and run the same turn once on MiMo.
    if (!result.ok && !result.asked && brain === "codex" && mimo && !turnAbort.signal.aborted && isCodexLimitError(result.error)) {
      log("warn", "studio turn: Codex limit, retrying on MiMo", { sessionId, error: (result.error ?? "").slice(0, 200) });
      await adoptBack();
      if (resume && resumeSnapshot) await writeFile(resume, resumeSnapshot);
      await useMimo();
      result = await runAgent();
    }
    // The agent sometimes ends its turn with a progress note ("I'm checking the photos so...") and no video, or crashes
    // right after starting the canvas (only placeholder content): send it back once.
    const startedComp = await changedComposition(project, turnStart);
    const onlyPlaceholder = startedComp ? placeholderComposition(await readFile(join(startedComp, "index.html"), "utf8").catch(() => "")) : false;
    if (!result.asked && mapper.questions.length === 0 && !turnAbort.signal.aborted && sessionFile && process.env.STUDIO_CONTINUE !== "0"
      && ((result.ok && stoppedMidWork(mapper.finalText()) && !startedComp) || onlyPlaceholder)) {
      log("warn", "studio agent stopped mid-work, continuing", { sessionId, text: mapper.finalText().slice(-200) });
      const contFile = join(root, "continue.txt");
      await writeFile(contFile, "[Automatic] You stopped before the video was built. Keep going now: finish the whole composition, check it with stills as studio.md says, then reply to the user in one or two plain lines. Don't stop to report progress.");
      const again = await runAgent(contFile, sessionFile);
      if (again.ok || again.asked) result = again;
    }
    // Taste check: the director looks at 10 frames of the finished composition against the concept; one rework round.
    // Revisions get it too (STUDIO_EDIT_TASTE=0 off): did the requested change land, is anything broken. They rework only for that.
    const editReview = editTurn && process.env.STUDIO_EDIT_TASTE !== "0";
    if (editReview) concept = await readFile(join(project, "concept.md"), "utf8").catch(() => null);
    if ((concept || editReview) && result.ok && !outOfTime && !result.asked && mapper.questions.length === 0 && !turnAbort.signal.aborted && sessionFile && process.env.STUDIO_TASTE !== "0") {
      tm.phase("taste");
      // Director loop: review -> rework, up to STUDIO_TASTE_ROUNDS times for a new video (revisions: once), keeping
      // whichever version the director scored best. STUDIO_TASTE_BAR is the score that ends the loop (default 7).
      const rounds = editReview ? 1 : Math.max(1, Math.min(4, Number(process.env.STUDIO_TASTE_ROUNDS) || 1));
      const bar = Number(process.env.STUDIO_TASTE_BAR) || 7;
      let best: { score: number; html: string } | null = null;
      for (let round = 0; round <= rounds && !turnAbort.signal.aborted; round++) {
        const compPath = await changedComposition(project, turnStart);
        const html = compPath ? await readFile(join(compPath, "index.html"), "utf8").catch(() => "") : "";
        const dur = Number(/data-duration="([\d.]+)"/.exec(html)?.[1] ?? 0);
        const sheet = compPath && dur > 0 ? await compositionSheet(compPath, dur, turnAbort.signal).catch(() => null) : null;
        const taste = sheet ? await tasteCheck(ctx.provider, { sheet, concept, userText: convo.join("\n\n") || userMsg.content, ...(editReview ? { latest: userMsg.content } : {}) }, ctx.usage, turnAbort.signal) : null;
        if (taste && html && compPath) {
          if (best && taste.score < best.score) {
            // The last rework made it worse: put the better version back and stop.
            log("info", "studio taste: kept the earlier version", { sessionId, round, score: taste.score, best: best.score });
            await writeFile(join(compPath, "index.html"), best.html);
            break;
          }
          if (!best || taste.score >= best.score) best = { score: taste.score, html };
        }
        const rework = taste ? needsRework(taste, editReview) || (!editReview && taste.score < bar) : false;
        log("info", "studio taste", { sessionId, round, edit: editReview, score: taste?.score ?? null, templated: taste?.templated ?? null, broken: taste?.broken.length ?? null, requestDone: taste?.requestDone ?? null, rework });
        if (round === rounds || !taste || !rework || !compPath) break;
        // The rework must leave time to render and deliver; a run that is cut short puts the checked composition back.
        const reworkBudget = reworkBudgetMs(studioTurnTimeoutMs() - (Date.now() - started));
        if (reworkBudget <= 0) { log("info", "studio rework skipped: no time left", { sessionId, round }); break; }
        mapper.setPhase("building", "Polishing the details");
        const reworkFile = join(root, `rework-${round}.txt`);
        await writeFile(reworkFile, editReview ? editReworkPrompt(taste) : reworkPrompt(taste));
        let again = await runAgent(reworkFile, sessionFile, reworkBudget);
        // A long build session can outgrow the model's request limit ("Bad Request"): redo the rework in a fresh session.
        if (!again.ok && !turnAbort.signal.aborted && /bad request|context|too long|maximum|too large/i.test(again.error ?? "")) {
          log("warn", "studio rework: fresh session", { sessionId, error: (again.error ?? "").slice(0, 120) });
          if (html) await writeFile(join(compPath, "index.html"), html);
          const fresh = join(root, `rework-fresh-${round}.txt`);
          await writeFile(fresh, `Read ./studio.md and ./concept.md first. The video's composition is ${relative(project, compPath)}/index.html (already built; keep its structure, words and assets).\n\n${editReview ? editReworkPrompt(taste) : reworkPrompt(taste)}`);
          const left = reworkBudgetMs(studioTurnTimeoutMs() - (Date.now() - started));
          if (left > 0) again = await runAgent(fresh, null, left);
        }
        if (again.ok) result = again;
        else {
          log("warn", "studio rework failed", { sessionId, error: (again.error ?? "").slice(0, 200) });
          if (!turnAbort.signal.aborted && html) await writeFile(join(compPath, "index.html"), html);
          break;
        }
      }
    }
    tm.phase("agent_after");
    mapper.flush();
    clearInterval(liveTimer);
    // The latest edit plays in the chat while the final video is made.
    if (!turnAbort.signal.aborted && !result.asked) await live.flush();
    await scanPreviews().catch(() => undefined);
    await adoptBack();
    const usage = await agentUsage(home, brain === "mimo" ? process.env.STUDIO_MIMO_MODEL || MIMO_DEFAULT_MODEL : model).catch(() => ({ costMicros: 0, inputTokens: 0, outputTokens: 0 }));
    ctx.usage.push({ costMicros: usage.costMicros, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, latencyMs: Date.now() - started });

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
    let renderFailed = false;
    if (!reason && !asked) {
      const agentRel = pickDelivered(before, await videoFiles(project));
      const agentMtime = agentRel ? (before.get(agentRel) === undefined ? (await stat(join(project, agentRel)).catch(() => null))?.mtimeMs ?? 0 : 0) : 0;
      const comp = (await changedComposition(project, turnStart)) ?? (rerender ? await changedComposition(project, 0) : null);
      const compMtime = comp ? (await stat(join(comp, "index.html")).catch(() => null))?.mtimeMs ?? 0 : 0;
      let source: string | null = null;
      if (comp) musicCredits.push(...(await compositionMusicCredits(await readFile(join(comp, "index.html"), "utf8").catch(() => "")).catch(() => [])));
      // The engine owns the final render; an agent MP4 wins only as a footage-only edit newer than any composition.
      // ...but not a clip the composition itself uses, nor a scratch cut much shorter than the composition (a 3 s trim once shipped as the ad).
      const agentIsFinal = agentRel && comp ? await agentCutIsFinal(join(project, agentRel), comp, turnAbort.signal) : true;
      if (agentRel && agentIsFinal && (!comp || agentMtime > compMtime)) {
        deliveredRel = agentRel;
        source = join(project, agentRel);
      } else if (comp && placeholderComposition(await readFile(join(comp, "index.html"), "utf8").catch(() => ""))) {
        // Never deliver the starter canvas or the sample ad as the user's video.
        log("warn", "studio: composition still placeholder, not delivering", { sessionId });
        renderFailed = true;
      } else if (comp) {
        tm.phase("render");
        mapper.setPhase("rendering", "Rendering your video");
        const out = join(root, "engine-render.mp4");
        const prog = progressThrottle(ev.write, "Rendering your video", Date.now);
        prog.emit({ pct: 0, stage: "start" }, true);
        const fixedUrls = await fixCompositionScripts(comp).catch(() => 0);
        if (fixedUrls) log("warn", "studio render: repaired library URLs", { sessionId, fixed: fixedUrls });
        // Retries with backoff (longer when the box is out of threads/Chrome slots); later tries use one Chrome worker.
        let rr = await renderWithRetries(
          ({ attempt, workers1 }) => renderComposition(comp, out, { fps: 30, signal: turnAbort.signal, timeoutMs: 10 * 60_000, onProgress: (p) => prog.emit(p, attempt > 0 && p.pct === 0), ...(workers1 ? { workers: 1 } : {}) }),
          { signal: turnAbort.signal, onRetry: (attempt, r) => log("warn", "studio render retry", { sessionId, attempt, overload: isRenderOverload(r), error: (r.stderr || r.stdout).slice(-300) }) },
        );
        // A dangling music/audio reference blocks the whole render: drop it and render once more.
        if (rr.code !== 0 && !turnAbort.signal.aborted && isMissingAudioError(rr.stderr || rr.stdout) && (await dropMissingAudio(comp)) > 0) {
          log("warn", "studio render: dropped missing audio, rendering again", {});
          rr = await renderComposition(comp, out, { fps: 30, signal: turnAbort.signal, timeoutMs: 10 * 60_000, onProgress: (p) => prog.emit(p, p.pct === 0) });
        }
        log("info", "studio render", { ms: rr.ms, code: rr.code });
        if (rr.code === 0 && (await stat(out).catch(() => null))?.size) {
          source = out;
          // Safety net: no sound in the finished video (and silence wasn't asked for) -> original music fitted to the request.
          if (process.env.STUDIO_MUSIC_FALLBACK !== "0") {
            const info = await probe(out, turnAbort.signal).catch(() => null);
            const withMusic = info ? await ensureMusic({ video: out, workDir: root, userText: userMsg.content, durationSec: info.durationSec, salt: sessionId, signal: turnAbort.signal }).catch((e) => { log("warn", "studio music fallback failed", { error: errMsg(e) }); return null; }) : null;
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
        // An older agent MP4 is only an intermediate (often a raw footage cut): never pass it off as the finished video.
        if (!source && agentRel) log("warn", "studio render failed; not delivering the older agent file", { sessionId, agentRel });
      }
      renderFailed = !source && Boolean(comp);
      if (source) {
        delivered = await deliver(ctx, { sessionId, assistantMessageId, workspaceId: session.workspaceId, source, root, costMicros: usage.costMicros, signal: turnAbort.signal, ev: ev.write, mapper, tm });
        if (delivered) attachments.push({ renderId: delivered.renderId });
      }
    }
    tm.phase("pack");
    // 6. Persist the session (project tar + agent session file).
    const tgz = join(root, "out.tar.gz");
    const packed = await packProject(project, tgz, new Set(deliveredRel ? [deliveredRel] : []));
    const update: { projectKey?: string; agentStateKey?: string } = {};
    if (packed.ok) {
      update.projectKey = studioKeys.project(session.workspaceId, sessionId);
      await storage.put(update.projectKey, await readFile(tgz), "application/gzip");
    } else log("warn", "studio pack failed", { error: packed.error });
    if (sessionFile && (await stat(sessionFile).catch(() => null))?.size) {
      update.agentStateKey = studioKeys.agentState(session.workspaceId, sessionId);
      await storage.put(update.agentStateKey, await readFile(sessionFile), "application/x-ndjson");
    }
    // Never end a "your video is ready" turn without a video: say so (nothing is charged); the project is saved above.
    if (renderFailed && !reason) throw Object.assign(new Error(RENDER_FAILED), { studioCode: "render" });
    tm.phase("finish");
    // 7. Finish the message.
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
    if (delivered && musicCredits.length) content = withMusicCredit(content, musicCredits);
    mapper.setPhase("done", "Done");
    await db.studioMessage.update({ where: { id: assistantMessageId }, data: { status: "done", content, attachments } });
    await db.studioSession.update({ where: { id: sessionId }, data: { ...update, status: asked ? "awaiting_user" : "idle", lastActivityAt: new Date() } });
    if (session.title === "New video") await nameSession(ctx, sessionId, userMsg.content, content).catch((e) => log("warn", "studio title failed", { error: errMsg(e) }));
    ev.write([{ type: "done", data: { messageId: assistantMessageId } }]);
    await ev.drain();
    const timing = tm.summary();
    log("info", "studio turn timing", { sessionId, model, ...timing });
    return { ok: true, asked, timing, renderId: delivered?.renderId ?? null, version: delivered?.version ?? null, ms: Date.now() - started, costMicros: usage.costMicros };
  } catch (e) {
    if (e instanceof JobAbortedError) throw e;
    const code = (e as { studioCode?: string }).studioCode ?? "failed";
    log("error", "studio turn failed", { sessionId, error: errMsg(e) });
    mapper.flush();
    // The video was already made and charged, then something small failed (saving the project, the title...): it is delivered. Never say "failed" or "not charged" over it.
    const made = await db.studioRender.findFirst({ where: { messageId: assistantMessageId }, select: { id: true } }).catch(() => null);
    if (made) {
      ev.write([{ type: "done", data: { messageId: assistantMessageId } }]);
      await db.studioMessage.update({ where: { id: assistantMessageId }, data: { status: "done", content: userFacingText(mapper.finalText()) || "Here's your video.", attachments: [{ renderId: made.id }] } }).catch(() => undefined);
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
    if (!process.env.STUDIO_KEEP_WORKDIR) {
      await rm(root, { recursive: true, force: true }).catch(() => undefined);
      await rmdir(dirname(root)).catch(() => undefined); // only when no other turn of this session is using it
    }
  }
}

/** Probe, watermark/cap, upload, then charge + record in one transaction. Null when nothing deliverable. */
async function deliver(ctx: JobContext, o: { sessionId: string; assistantMessageId: string; workspaceId: string; source: string; root: string; costMicros: number; signal: AbortSignal; ev: (rows: StudioEventRow[]) => void; mapper: StudioEventMapper; tm?: TurnTimer }): Promise<{ renderId: string; version: number } | null> {
  const { db, storage } = ctx;
  const info = await probeMedia(o.source, o.signal);
  if (!info?.hasVideo || !info.width || !info.height) throw Object.assign(new Error("delivered file is not a video"), { studioCode: "delivery" });
  o.mapper.setPhase("reviewing", "Finishing your video");
  o.tm?.phase("finalize");
  const ws = await db.adsWorkspace.findUniqueOrThrow({ where: { id: o.workspaceId } });
  const session = await db.studioSession.findUniqueOrThrow({ where: { id: o.sessionId }, select: { freeVideo: true, autopilotWeek: true } });
  const priorRenders = await db.studioRender.count({ where: { sessionId: o.sessionId } });
  const maxSeconds = isPaidStudioWorkspace(ws) ? STUDIO_MAX_SECONDS.paid : STUDIO_MAX_SECONDS.free;
  const seconds = Math.min(info.durationSec ?? 0, maxSeconds);
  let watermark = decideCharge(ws, { priorRenders, seconds, sessionFree: session.freeVideo, autopilot: session.autopilotWeek !== null }).watermark;
  for (let attempt = 0; attempt < 2; attempt++) {
    const out = join(o.root, `deliver-${attempt}.mp4`);
    o.ev([{ type: "progress", data: { pct: 0, label: "Finishing your video" } }]);
    const fin = await finalizeDelivery({ input: o.source, output: out, maxSeconds, watermark, width: info.width, height: info.height, hasAudio: info.hasAudio, pngPath: join(o.root, "wm.png"), signal: o.signal, info });
    if (!fin.ok) throw Object.assign(new Error(`finalize failed: ${fin.error}`), { studioCode: "delivery" });
    o.ev([{ type: "progress", data: { pct: 100, label: "Finishing your video" } }]);
    o.tm?.phase("upload");
    const final = await probeMedia(out, o.signal);
    const version = priorRenders + 1 + attempt;
    const key = studioKeys.render(o.workspaceId, o.sessionId, version);
    const posterKey = studioKeys.poster(o.workspaceId, o.sessionId, version);
    await storage.put(key, await readFile(out), "video/mp4");
    const jpg = join(o.root, `poster-${attempt}.jpg`);
    const hasPoster = await posterFrame(out, jpg, final?.durationSec ?? seconds, o.signal);
    if (hasPoster) await storage.put(posterKey, await readFile(jpg), "image/jpeg");
    o.tm?.phase("charge");
    const r = await chargeAndRecord(db, {
      sessionId: o.sessionId, messageId: o.assistantMessageId, workspaceId: o.workspaceId,
      key: () => key, posterKey: () => (hasPoster ? posterKey : null),
      ratio: ratioOf(info.width, info.height), seconds: final?.durationSec ?? seconds, width: info.width, height: info.height, costMicros: o.costMicros,
    }, watermark, ctx.now());
    if (!r.ok) { watermark = true; continue; }
    if (r.version !== version) log("warn", "studio render version moved", { expected: version, got: r.version });
    o.ev([
      { type: "render", data: { renderId: r.renderId, version: r.version, ratio: ratioOf(info.width, info.height), seconds: Math.round((final?.durationSec ?? seconds) * 10) / 10, watermarked: watermark, free: r.decision.useFreeVideo || session.freeVideo === true || r.decision.insufficient, ...(hasPoster ? { posterKey } : {}) } },
      { type: "charge", data: { renderId: r.renderId, credits: r.decision.deducted, free: r.decision.deducted === 0, balanceAfter: r.balanceAfter, freeVideosLeft: r.freeVideosLeft, ...(r.decision.insufficient ? { insufficient: true, neededCredits: r.decision.credits } : {}) } },
    ]);
    return { renderId: r.renderId, version: r.version };
  }
  throw Object.assign(new Error("charge state kept changing"), { studioCode: "delivery" });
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
  const dur = Number(/data-duration="([\d.]+)"/.exec(html)?.[1] ?? 0);
  if (!(dur > 0)) return true;
  const info = await probe(file, signal).catch(() => null);
  return !info?.durationSec || info.durationSec >= dur * 0.7;
}

/** Pure: is this still the kit's starter content (the blank canvas placeholder or an unrewritten sample ad)? */
export function placeholderComposition(html: string): boolean {
  return />line here\.<|Northside Bikes|Quillo\b|Studio Rue|Priya R\./.test(html);
}
