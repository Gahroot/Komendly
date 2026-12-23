// Captain Ozzy's turn (AdJob `ozzy_captain_turn`): one owner message -> up to CAPTAIN_MAX_STEPS structured model steps that
// run tools (real data only) -> one guarded reply with cards. Progress streams as StudioEvent rows (captain_step,
// captain_blocks, done) like a Studio turn; the reply is written once (compare-and-set) and the session never stays busy.
import {
  CAPTAIN_ACTIONS_FLAG, CAPTAIN_FOLLOWUP_EVENT, CAPTAIN_MAX_STEPS, CAPTAIN_MAX_TOOL_CALLS, CAPTAIN_TOOLS, CaptainTurnPayloadSchema, READ_TOOLS, TOOL_LABELS,
  captainBlockSchema, captainFollowupSchema, captainSalesFlagKeys, captainStepOutputSchema,
  type CaptainBlock, type CaptainStep, type CaptainStepOutput, type CaptainToolName,
} from "../../../src/lib/captain/contracts";
import { MetaApiError } from "../../../src/lib/ads/meta/core/types";
import { PermanentJobError, type JobContext, type JobHandler } from "../jobs/context";
import { errMsg, log } from "../log";
import { startQueuedSafely } from "../studio/queued";
import { tryParseModelJson } from "../providers/json";
import { parseLenient } from "../providers/structured";
import type { AIProvider, UsageMeter } from "../providers/types";
import { clip } from "./format";
import { evidenceNumbers, unsupportedNumbers } from "./guard";
import { CHECKIN_RULES, captainSystemPrompt, contextFacts, renewalReportContext, turnPrompt, WEEKLY_CHECK_CONTEXT, type TurnContext } from "./prompt";
import { prismaCaptainStore } from "./prisma-store";
import { captainStepJsonSchema } from "./schema";
import type { CaptainStore, EventInput } from "./store";
import { loadMemory, loadObjective, loadOwnerLimits, runTool, ToolRefusal, type ToolEnv } from "./tools";

export const CAPTAIN_EVENT_KINDS = ["captain_step", "captain_blocks"] as const;
const RESULT_CHARS = 3500;
const HISTORY = 12;
/** A suggestion that reads like consent. Self-started turns drop these: approvals happen only by a click on a proposal card. */
const APPROVAL_LIKE = /\b(approve|approved|approval|confirm|go ahead|do it|yes|launch it|accept)\b/i;

export const REFUSALS = {
  not_owner: "Only the account owner can work with Captain Ozzy. Ask the owner to send this from their login.",
  suspended: "This workspace is on hold, so I can't work on it right now.",
  archived: "This chat is archived. Restore it to keep going.",
  error: "Sorry, something went wrong on my side and I couldn't finish that. Nothing was changed. Please ask me again.",
} as const;
export const NUMBERS_FALLBACK = "I couldn't back every number in my answer with data I read just now, so I left them out. The cards show what the data says.";
export const STEPS_FALLBACK = "I couldn't finish working that out this time. Nothing was changed. The cards show what I read so far; ask me again and I'll pick it up.";

export interface CaptainTurnDeps {
  store: CaptainStore;
  provider: AIProvider;
  usage: UsageMeter[];
  now: () => Date;
  signal: AbortSignal;
  jobId: string;
}

export function createCaptainTurnHandler(storeFor: (ctx: JobContext) => CaptainStore = (ctx) => prismaCaptainStore(ctx.db)): JobHandler {
  return async (ctx) => {
    try {
      return await runCaptainTurn(ctx.job.payload, { store: storeFor(ctx), provider: ctx.provider, usage: ctx.usage, now: ctx.now, signal: ctx.signal, jobId: ctx.job.id });
    } finally {
      // What the owner sent while he was answering is next (a video he just handed over takes it instead: the chat is busy again).
      await startQueuedSafely(ctx.db, (ctx.job.payload as { sessionId?: unknown } | null)?.sessionId);
    }
  };
}

/** Reply text without the sentences that carry unsupported numbers (empty when nothing is left). */
export function withoutNumbers(text: string, allowed: readonly number[]): string {
  const parts = text.split(/(?<=[.!?])\s+|\n+/);
  return parts.filter((p) => p.trim() && !unsupportedNumbers(p, allowed).length).join(" ").trim();
}

export async function runCaptainTurn(rawPayload: unknown, d: CaptainTurnDeps): Promise<unknown> {
  const parsed = CaptainTurnPayloadSchema.safeParse(rawPayload);
  if (!parsed.success) throw new PermanentJobError("bad ozzy_captain_turn payload");
  const payload = parsed.data;
  const { store } = d;
  const [session, reply, userMsg] = await Promise.all([
    store.session(payload.sessionId), store.message(payload.assistantMessageId), payload.userMessageId ? store.message(payload.userMessageId) : Promise.resolve(null),
  ]);
  if (!session || !reply || reply.sessionId !== session.id) throw new PermanentJobError("captain session or message not found");
  // Only a follow-up turn Captain started itself (check-in, finished work) may come without an owner message.
  if (payload.userMessageId ? !userMsg || userMsg.sessionId !== session.id : !payload.followupId) throw new PermanentJobError("captain session or message not found");
  // Already answered (a retried job after the reply was written): never post twice.
  if (reply.status !== "queued" && reply.status !== "streaming") return { skipped: reply.status };

  const { sessionId, assistantMessageId } = payload;
  const events: EventInput[] = [];
  let chain: Promise<unknown> = Promise.resolve();
  const emit = (rows: EventInput[]) => {
    events.push(...rows);
    chain = chain.then(() => store.writeEvents(sessionId, assistantMessageId, rows)).catch((e) => log("warn", "captain event write failed", { error: errMsg(e) }));
  };
  const close = async (status: "done" | "error", content: string, attachments: unknown[], error: string | null): Promise<boolean> => {
    await chain;
    const ok = await store.finishTurn({ sessionId, assistantMessageId, status, content, attachments, error });
    if (ok) {
      emit([...(status === "error" ? [{ type: "error", data: { message: content, ...(error ? { code: error } : {}) } }] : []), { type: "done", data: { messageId: assistantMessageId } }]);
      await chain;
    }
    return ok;
  };

  try {
    const ws = await store.workspace(session.workspaceId);
    const refusal = !ws || ws.ownerId !== payload.userId ? "not_owner" : ws.suspendedAt ? "suspended" : session.archivedAt ? "archived" : null;
    if (refusal || !ws) {
      const code = refusal ?? "not_owner";
      await close("error", REFUSALS[code], [], code);
      return { refused: code };
    }

    // A second start of this reply (worker restart): clear the dead attempt's progress in the chat first.
    if ((await store.countEvents(assistantMessageId, CAPTAIN_EVENT_KINDS)) > 0) emit([{ type: "reset", data: { label: "Starting again" } }]);
    if (!(await store.startTurn({ sessionId, assistantMessageId, jobId: d.jobId }))) return { skipped: "closed" };

    const now = d.now();
    let seq = 0;
    const env: ToolEnv = { store, ws, session, userId: payload.userId, assistantMessageId, now, signal: d.signal, nextBlockId: () => `b${++seq}`, cache: new Map() };
    const tc = await turnContext(env, userMsg?.content ?? "", userMsg?.createdAt ?? reply.createdAt, payload.followupId ?? null);

    const steps: CaptainStep[] = [];
    const putStep = (s: CaptainStep) => {
      const i = steps.findIndex((x) => x.id === s.id);
      if (i >= 0) steps[i] = s;
      else steps.push(s);
      emit([{ type: "captain_step", data: { ...s } }]);
    };
    const blocks = new Map<string, CaptainBlock>();
    const evidence: string[] = [];
    const transcript: string[] = [];
    const system = captainSystemPrompt();
    let calls = 0;
    let stepSeq = 0;

    const READ_TOOL_SET = new Set<CaptainToolName>(READ_TOOLS);
    const model = async (prompt: string): Promise<CaptainStepOutput | null> => {
      if (d.signal.aborted) throw new Error("aborted");
      const r = await d.provider.text({ system, prompt, jsonSchema: captainStepJsonSchema(), reasoning: "medium", signal: d.signal });
      d.usage.push(r.usage);
      let json = r.json;
      if (json === undefined) {
        const recovered = tryParseModelJson(r.text);
        json = recovered.ok ? recovered.value : null;
      }
      const p = parseLenient(captainStepOutputSchema, json);
      return p.success ? p.data : null;
    };

    const parseCall = (tool: CaptainToolName, argsJson: string): { ok: true; args: unknown } | { ok: false; error: string } => {
      let raw: unknown;
      try {
        raw = argsJson.trim() ? JSON.parse(argsJson) : {};
      } catch {
        return { ok: false, error: "argsJson is not valid JSON. Send the arguments as a JSON object string." };
      }
      const v = CAPTAIN_TOOLS[tool].safeParse(raw);
      if (!v.success) {
        return { ok: false, error: `invalid arguments: ${v.error.issues.slice(0, 6).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")}. Fix them and call again.` };
      }
      return { ok: true, args: v.data };
    };

    const finishCallError = (tool: CaptainToolName, s: CaptainStep, e: unknown) => {
      const owner = e instanceof ToolRefusal ? e.message : e instanceof MetaApiError ? `Meta said: ${clip(e.message, 200)}` : null;
      if (!owner) log("warn", "captain tool failed", { tool, sessionId, error: errMsg(e) });
      const forModel = owner ?? `the tool failed (${clip(errMsg(e), 200)}). Don't retry it more than once; tell the owner plainly if it keeps failing.`;
      const detail = owner ?? "Couldn't read that just now";
      putStep({ ...s, status: "failed", ...(detail ? { detail: clip(detail, 300) } : {}) });
      transcript.push(`[${tool}] ERROR: ${forModel}`);
    };

    const runCall = async (tool: CaptainToolName, argsJson: string) => {
      const s: CaptainStep = { id: `s${++stepSeq}`, label: TOOL_LABELS[tool], status: "running", tool };
      putStep(s);
      const parsedArgs = parseCall(tool, argsJson);
      if (!parsedArgs.ok) {
        putStep({ ...s, status: "failed" });
        transcript.push(`[${tool}] ERROR: ${parsedArgs.error}`);
        return;
      }
      try {
        const out = await runTool(env, tool, parsedArgs.args as never);
        for (const b of out.blocks) blocks.set(b.id, b);
        evidence.push(out.text);
        transcript.push(`[${tool}] ${clip(out.text, RESULT_CHARS)}`);
        putStep({ ...s, status: "done" });
        if (out.blocks.length) emit([{ type: "captain_blocks", data: { blocks: [...blocks.values()] } }]);
      } catch (e) {
        if (d.signal.aborted) throw e;
        finishCallError(tool, s, e);
      }
    };

    const runReadBatch = async (batch: Array<{ tool: CaptainToolName; argsJson: string }>) => {
      const prepared = batch.map((c, idx) => {
        const s: CaptainStep = { id: `s${++stepSeq}`, label: TOOL_LABELS[c.tool], status: "running", tool: c.tool };
        putStep(s);
        return { tool: c.tool, step: s, parsed: parseCall(c.tool, c.argsJson), idx };
      });
      const results = await Promise.all(prepared.map(async (item) => {
        if (!item.parsed.ok) return { kind: "bad_args" as const, error: item.parsed.error };
        let localSeq = 0;
        const scopedEnv: ToolEnv = { ...env, nextBlockId: () => `__cb_${item.idx}_${++localSeq}` };
        try {
          const out = await runTool(scopedEnv, item.tool, item.parsed.args as never);
          return { kind: "ok" as const, out };
        } catch (e) {
          if (d.signal.aborted) throw e;
          return { kind: "error" as const, error: e };
        }
      }));
      for (let i = 0; i < prepared.length; i++) {
        const item = prepared[i]!;
        const res = results[i]!;
        if (res.kind === "bad_args") {
          putStep({ ...item.step, status: "failed" });
          transcript.push(`[${item.tool}] ERROR: ${res.error}`);
          continue;
        }
        if (res.kind === "error") {
          finishCallError(item.tool, item.step, res.error);
          continue;
        }
        const idMap = new Map<string, string>();
        const remappedBlocks = res.out.blocks.map((b) => {
          const id = env.nextBlockId();
          idMap.set(b.id, id);
          const next = { ...b, id };
          blocks.set(id, next);
          return next;
        });
        const text = idMap.size ? res.out.text.replace(/__cb_\d+_\d+/g, (m) => idMap.get(m) ?? m) : res.out.text;
        evidence.push(text);
        transcript.push(`[${item.tool}] ${clip(text, RESULT_CHARS)}`);
        putStep({ ...item.step, status: "done" });
        if (remappedBlocks.length) emit([{ type: "captain_blocks", data: { blocks: [...blocks.values()] } }]);
      }
    };

    let answer: NonNullable<CaptainStepOutput["reply"]> | null = null;
    let capped = false;
    for (let step = 0; step < CAPTAIN_MAX_STEPS && !answer; step++) {
      const last = step === CAPTAIN_MAX_STEPS - 1 || capped;
      const out = await model(turnPrompt(tc, transcript, last ? "Reply now: calls are ignored from here on." : null));
      if (!out) { transcript.push("(Your last step didn't match the JSON format. Return one valid step.)"); continue; }
      if (out.reply) { answer = out.reply; break; }
      if (last) { transcript.push("(Calls ignored: reply now with what you have.)"); continue; }
      if (!out.calls.length) { transcript.push("(No calls and no reply: call a tool or reply.)"); continue; }
      const runnable: Array<{ tool: CaptainToolName; argsJson: string }> = [];
      for (const c of out.calls) {
        if (calls >= CAPTAIN_MAX_TOOL_CALLS) {
          capped = true;
          transcript.push(`[${c.tool}] NOT RUN: the tool limit for this turn (${CAPTAIN_MAX_TOOL_CALLS}) is reached. Reply with what you have.`);
          continue;
        }
        calls++;
        runnable.push(c);
      }
      for (let i = 0; i < runnable.length; ) {
        if (READ_TOOL_SET.has(runnable[i]!.tool)) {
          let j = i + 1;
          while (j < runnable.length && READ_TOOL_SET.has(runnable[j]!.tool)) j++;
          if (j - i > 1) await runReadBatch(runnable.slice(i, j));
          else await runCall(runnable[i]!.tool, runnable[i]!.argsJson);
          i = j;
        } else {
          await runCall(runnable[i]!.tool, runnable[i]!.argsJson);
          i++;
        }
      }
    }

    // ---- number guard: every number must come from this turn's tool results or the owner's own words ----
    const allowed = evidenceNumbers([...evidence, userMsg?.content ?? "", contextFacts(tc), JSON.stringify([...blocks.values()])]);
    let text: string;
    let attach: string[];
    let suggestions: string[];
    if (!answer) {
      text = STEPS_FALLBACK;
      attach = [...blocks.keys()];
      suggestions = [];
    } else {
      let final = answer;
      let bad = unsupportedNumbers(final.text, allowed);
      if (bad.length) {
        const check: CaptainStep = { id: `s${++stepSeq}`, label: "Double-checking the numbers", status: "running" };
        putStep(check);
        const fixed = await model(turnPrompt(tc, [...transcript, `Your draft reply:\n${final.text}`],
          `These numbers in your draft are not in any tool result from this turn or the owner's words: ${bad.join(", ")}. Rewrite the reply without them (say the number is unknown, or leave it out). Reply now; calls are ignored.`)).catch((e) => {
          if (d.signal.aborted) throw e;
          return null;
        });
        if (fixed?.reply) {
          final = fixed.reply;
          bad = unsupportedNumbers(final.text, allowed);
        }
        if (bad.length) final = { ...final, text: withoutNumbers(final.text, allowed) || NUMBERS_FALLBACK };
        putStep({ ...check, status: "done" });
      }
      text = final.text;
      attach = final.attach;
      suggestions = final.suggestions.filter((s) => !unsupportedNumbers(s, allowed).length && !(tc.followup && APPROVAL_LIKE.test(s)));
    }
    const shown: CaptainBlock[] = [];
    for (const id of attach) {
      const b = blocks.get(id);
      if (b && !shown.includes(b) && captainBlockSchema.safeParse(b).success) shown.push(b);
      if (shown.length >= 8) break;
    }
    const attachment = { captain: { v: 1 as const, steps: steps.slice(-40), blocks: shown, suggestions: suggestions.slice(0, 3).map((s) => clip(s, 90)) } };
    const ok = await close("done", text, [attachment], null);
    return { ok, steps: steps.length, toolCalls: calls, blocks: shown.length };
  } catch (e) {
    log("warn", "captain turn failed", { sessionId, error: errMsg(e) });
    try {
      await close("error", REFUSALS.error, [], d.signal.aborted ? "timeout" : "failed");
    } catch (e2) {
      log("error", "captain turn could not close its reply", { sessionId, error: errMsg(e2) });
      throw e2;
    }
    return { failed: clip(errMsg(e), 200) };
  }
}

/** What the model sees besides the transcript: history, memory, objective, limits, a short account status. */
async function turnContext(env: ToolEnv, ownerMessage: string, before: Date, followupId: string | null): Promise<TurnContext> {
  const { store, ws } = env;
  const [history, memory, objective, limits, meta, mandate, actions, followup, sales] = await Promise.all([
    store.recentMessages(env.session.id, before, HISTORY),
    loadMemory(env),
    loadObjective(env),
    loadOwnerLimits(env),
    store.meta(ws.id, env.now).catch(() => null),
    store.mandate(ws.id).catch(() => null),
    store.flag(CAPTAIN_ACTIONS_FLAG).catch(() => null),
    followupId ? store.event(followupId).catch(() => null) : Promise.resolve(null),
    Promise.all(captainSalesFlagKeys(ws.id).map((k) => store.flag(k).catch(() => null))).then((v) => v.some((x) => x === true)),
  ]);
  if (meta) env.cache.set("meta", Promise.resolve(meta));
  const status = [
    meta?.connected ? `Meta connected${meta.adAccountId ? "" : " (no ad account picked)"}` : meta?.needsReconnect ? "Meta needs reconnecting" : "Meta not connected",
    mandate ? `team lead campaign ${mandate.status}/${mandate.state}` : "no team lead campaign",
    `plan ${ws.adsPlan} (${ws.subscriptionStatus})`,
    actions === true ? "actions on" : "actions switched off (read-only)",
    sales ? "sales launches on" : "sales launches off",
  ].join("; ");
  let followupText: string | null = null;
  if (followup?.name === CAPTAIN_FOLLOWUP_EVENT && followup.workspaceId === ws.id) {
    const f = captainFollowupSchema.safeParse(followup.props);
    if (f.success && f.data.kind === "weekly_check") followupText = `${WEEKLY_CHECK_CONTEXT} ${CHECKIN_RULES}`;
    else if (f.success && f.data.kind === "renewal_report") followupText = `${renewalReportContext(f.data.ref ?? "their next billing date")} ${CHECKIN_RULES}`;
    else if (f.success) followupText = `delegated work finished (${f.data.kind}${f.data.ref ? `, ref ${f.data.ref}` : ""}). Report back briefly.`;
  }
  // A self-started turn whose follow-up row is gone still needs a task: never answer an empty owner message.
  if (followupId && !followupText && !ownerMessage.trim()) followupText = `a check-in while the owner was away. Say briefly what changed, or that nothing did. ${CHECKIN_RULES}`;
  return { ownerMessage, history, memory, objective, limits, status, followup: followupText, today: env.now.toISOString().slice(0, 10) };
}
