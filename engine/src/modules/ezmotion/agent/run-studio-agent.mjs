#!/usr/bin/env node
// Ozzy Studio: ONE conversational turn of the real EZ Motion agent (@prestyj/cli Motion mode), headless.
// Usage: node run-studio-agent.mjs <projectDir> <promptFile> [--provider openai|xiaomi] [--model m] [--thinking t] [--session <file>]
// --session resumes a prior Motion session file (must live under $HOME/.ezcoder/motion-sessions).
// Auth: the openai (or xiaomi) entry of $HOME/.ezcoder/auth.json (the engine writes a per-run HOME).
// stdout: one JSON line per event: text_delta | tool | tool_end | question | session | usage | done (last).
// stdin: {"type":"steer","id","text"} lines, any time: what the user says while the agent works. It reaches the agent at once (a running
// tool is cut short, like a message typed in EZ Coder) and is confirmed with {"type":"steered","id"}; unconfirmed ones were not read.
// ask_user: the question is printed, the tool tells the agent the user's next message is the answer,
// and the run stops at the next step boundary (after the tool result is persisted) so the turn ends cleanly.
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createInterface } from "node:readline";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
const [projectDir, promptFile] = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
if (!projectDir || !promptFile) { out({ type: "done", ok: false, error: "usage: run-studio-agent.mjs <projectDir> <promptFile>" }); process.exit(2); }

const require = createRequire(import.meta.url);
let cliDist = process.env.STUDIO_AGENT_CLI_DIST; // tests only
if (!cliDist) try { cliDist = dirname(require.resolve("@prestyj/cli")); } catch { cliDist = process.env.EZMOTION_CLI_DIST; }
if (!cliDist) { out({ type: "done", ok: false, error: "@prestyj/cli not installed" }); process.exit(3); }
const load = (p) => import(pathToFileURL(join(cliDist, p)).href);
const { createMotionAgentSession } = await load("motion-agent/motion-agent.js");
// @prestyj/cli <= 5.43 ships the tool in dist/tools; 5.44+ (and gpt-6.3-astra support, 6.7+) moved it into @prestyj/engine.
const { createAskUserTool } = await load("tools/ask-user.js").catch(() => import(pathToFileURL(join(cliDist, "..", "node_modules", "@prestyj", "engine", "dist", "tools", "ask-user.js")).href));
const { decideAsk } = await import(new URL("./ask-filter.mjs", import.meta.url).href);
const { pixelQa } = await import(new URL("./pixel-qa.mjs", import.meta.url).href);
const { findFrameIssues, findMissingAssets, findLayoutProblems, findUnreadableText, missingPrices, qaFixPrompt, hasAudio, wantsSilence, newestCompositionHtml, newestCompositionDir } = await import(new URL("./blank-check.mjs", import.meta.url).href);

const ac = new AbortController();
process.on("SIGTERM", () => ac.abort());
process.on("SIGINT", () => ac.abort());
const prompt = await readFile(promptFile, "utf8");
const home = process.env.HOME ?? "";
let asked = false;
let stoppedForQuestion = false;
const turnIndex = Number(opt("--turn", "0")) || 0;
let building = false;
const askUserTool = createAskUserTool(async (request) => {
  const { forward, answers } = decideAsk(request.questions ?? [], { turnIndex, building, askedBefore: asked });
  if (!forward.length) {
    process.stderr.write(`${JSON.stringify({ askFiltered: (request.questions ?? []).map((q) => String(q.question).slice(0, 120)) })}\n`);
    return { action: "answer", answers: { ...answers, _note: "The user is not a technician: decide technical things yourself and keep going. Don't ask them again this turn." } };
  }
  for (const q of forward) {
    const options = (q.options ?? []).map((o) => ({ label: String(o.label ?? ""), value: o.value ?? o.label, hint: o.hint, recommended: o.recommended }));
    if (q.kind === "confirm" && !options.length) options.push({ label: "Yes", value: "yes" }, { label: "No", value: "no" });
    out({ type: "question", question: [q.question, q.detail].filter(Boolean).join(" — "), options, allowOther: q.allowOther ?? true });
  }
  asked = true;
  // The answer arrives as the user's next chat message (a new turn).
  return { action: "cancel", superseded: true };
});

let session;
// The user's messages mid-run. Held until the session exists; refused (never confirmed) once the run is wrapping up.
let accepting = true;
const early = [];
const steer = (m) => { session.queueMessage(m.text); out({ type: "steered", id: m.id }); };
const input = createInterface({ input: process.stdin });
input.on("line", (raw) => {
  let m;
  try { m = JSON.parse(raw); } catch { return; }
  if (m?.type !== "steer" || typeof m.id !== "string" || typeof m.text !== "string" || !accepting || asked || ac.signal.aborted) return;
  if (session) steer(m);
  else early.push(m);
});
let usage = { inputTokens: 0, outputTokens: 0, cacheRead: 0 };
try {
  session = await createMotionAgentSession({
    // --provider xiaomi: MiMo fallback when the Codex weekly window is nearly used up (studio/brain.ts).
    provider: opt("--provider", "openai"),
    model: opt("--model", "gpt-6.2-sol"),
    thinkingLevel: opt("--thinking", "high"),
    cwd: resolve(projectDir),
    signal: ac.signal,
    sessionsDir: join(home, ".ezcoder", "sessions"),
    sessionId: opt("--session", undefined),
    backgroundMcpConnect: true,
    additionalTools: [askUserTool],
  });
  if (accepting && !asked && !ac.signal.aborted) {
    for (const m of early.splice(0)) {
      if (!accepting || asked || ac.signal.aborted) break;
      steer(m);
    }
  } else {
    early.length = 0;
  }
  const names = new Map();
  session.eventBus.on("text_delta", ({ text }) => { if (!stoppedForQuestion) out({ type: "text_delta", text }); });
  session.eventBus.on("tool_call_start", ({ toolCallId, name, args: a }) => {
    names.set(toolCallId, name);
    if (name === "write" || name === "edit" || name === "bash") building = true;
    const arg = typeof a?.command === "string" ? a.command : typeof a?.path === "string" ? a.path : typeof a?.file_path === "string" ? a.file_path : typeof a?.url === "string" ? a.url : typeof a?.pattern === "string" ? a.pattern : "";
    out({ type: "tool", name, arg: String(arg).slice(0, 400) });
  });
  session.eventBus.on("tool_call_end", ({ toolCallId }) => out({ type: "tool_end", name: names.get(toolCallId) ?? "" }));
  session.eventBus.on("turn_end", ({ usage: u }) => {
    usage = { inputTokens: usage.inputTokens + (u?.inputTokens ?? 0), outputTokens: usage.outputTokens + (u?.outputTokens ?? 0), cacheRead: usage.cacheRead + (u?.cacheRead ?? 0) };
  });
  // Step boundary after the ask_user result: its messages are flushed to the session file; stop here.
  session.eventBus.on("checkpoint", () => { if (asked && !stoppedForQuestion) { stoppedForQuestion = true; ac.abort(); } });
  session.eventBus.on("error", ({ error }) => process.stderr.write(`${JSON.stringify({ error: String(error?.message ?? error).slice(0, 300) })}\n`));
  const keepAlive = setInterval(() => undefined, 1000);
  try {
    await session.initialize();
    const promptStart = Date.now();
    await session.prompt(prompt);
    // Quality gate: blank frames, stacked/covered text, unreadable text, missing music/files/prices. After a fix round the
    // checks run again, and a second (last) round goes out only if problems remain, so a "fix" that didn't work can't ship.
    // STUDIO_QA=0 turns it all off; STUDIO_BLANK_CHECK / STUDIO_LAYOUT_CHECK / STUDIO_CONTRAST_CHECK / STUDIO_MUSIC_CHECK=0 turn off one check.
    if (!asked && !ac.signal.aborted && process.env.STUDIO_QA !== "0") {
      const dir = resolve(projectDir);
      const since = promptStart - 1000;
      const rounds = Math.max(0, Math.min(3, Number(process.env.STUDIO_QA_ROUNDS ?? 2)));
      for (let round = 0; round <= rounds && !ac.signal.aborted && !asked; round++) {
        const [missing, frames, layout, unreadable, html] = await Promise.all([
          findMissingAssets(dir, { sinceMs: since }).catch(() => []),
          process.env.STUDIO_BLANK_CHECK === "0" ? { blank: [], sparse: [], empty: [] } : findFrameIssues(dir, { sinceMs: since }).catch(() => ({ blank: [], sparse: [], empty: [] })),
          process.env.STUDIO_LAYOUT_CHECK === "0" ? [] : findLayoutProblems(dir, { sinceMs: since }).catch(() => []),
          process.env.STUDIO_CONTRAST_CHECK === "0" ? [] : findUnreadableText(dir, { sinceMs: since }).catch(() => []),
          newestCompositionHtml(dir, since).catch(() => null),
        ]);
        const { blank, sparse, empty } = frames;
        // Measured motion (stills, dead hook, pacing) and phone text sizes: STUDIO_MOTION_QA=0 / STUDIO_TEXT_QA=0.
        const wantMotion = process.env.STUDIO_MOTION_QA !== "0", wantText = process.env.STUDIO_TEXT_QA !== "0";
        const compDir = html !== null && (wantMotion || wantText) ? await newestCompositionDir(dir, since).catch(() => null) : null;
        const px = compDir ? await pixelQa(compDir, { motion: wantMotion, text: wantText, projectDir: dir }).catch(() => null) : null;
        const pixel = px?.defects ?? [];
        const music = process.env.STUDIO_MUSIC_CHECK !== "0" && !wantsSilence(prompt) && html !== null && !hasAudio(html);
        const prices = html !== null ? missingPrices(prompt, html) : [];
        const problems = blank.length > 0 || empty.length > 0 || layout.length > 0 || unreadable.length > 0 || music || missing.length > 0 || prices.length > 0 || pixel.length > 0;
        const fix = problems && round < rounds;
        out({ type: "qa", round, checked: html !== null, blank, sparse, empty, layout: layout.length, unreadable: unreadable.length, musicMissing: music, missing: missing.length, prices: prices.length, pixel: px ? { ...px.numbers, defects: pixel.length, advice: px.advice.length, ms: px.ms } : null, fix, shippedWithProblems: problems && !fix });
        if (!fix) break;
        await session.prompt(qaFixPrompt({ blank, sparse, empty, layout, music, missing, prices, unreadable, pixel, advice: px?.advice ?? [], again: round > 0 }));
      }
    }
    // Said while the checks ran (no model step was left to read it): one more round. Nothing is accepted after the last look.
    while (!asked && !ac.signal.aborted) {
      const late = session.drainQueue();
      if (!late) break;
      await session.prompt(late);
    }
    accepting = false;
  } finally {
    accepting = false;
    clearInterval(keepAlive);
  }
  const st = session.getState?.();
  if (st?.sessionPath) out({ type: "session", path: st.sessionPath });
  out({ type: "usage", ...usage });
  out({ type: "done", ok: true, asked });
} catch (e) {
  const st = session?.getState?.();
  if (st?.sessionPath) out({ type: "session", path: st.sessionPath });
  if (stoppedForQuestion) out({ type: "done", ok: true, asked: true });
  else out({ type: "done", ok: false, error: e instanceof Error ? e.message.slice(0, 600) : String(e) });
  process.exitCode = stoppedForQuestion ? 0 : 1;
} finally {
  input.close();
  process.stdin.destroy();
  await session?.dispose?.().catch?.(() => undefined);
}
