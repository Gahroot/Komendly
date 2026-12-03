// DEV harness: ONE Ozzy Studio turn on the DEV database (.env.local), optionally with a real uploaded + probed clip.
// Downloads every StudioRender of that turn, the reply text, the events and the project tarball to --out.
// Usage: set -a; . ../.env.local; set +a; export CODEX_AUTH_FILE=... EZMOTION_CLI_DIST=... WHISPER_MODEL=...
//   npx tsx scripts/.tmp-studio-run.ts --prompt-file p.md [--clip file.mp4] --out dir [--email dev@komendly.dev]
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { chromium, type Browser } from "playwright";
import { STUDIO_PROBE_JOB_TYPE, STUDIO_TURN_JOB_TYPE, studioKeys } from "../../src/lib/studio/contracts";
import { loadConfig } from "../src/config";
import { createDb } from "../src/db";
import type { JobContext } from "../src/jobs/context";
import { createProvider } from "../src/providers/index";
import { completeJob } from "../src/queue/queue";
import { createStorage } from "../src/storage/s3";
import { studioProbeJob } from "../src/studio/probe";
import { studioTurn } from "../src/studio/turn";

const arg = (n: string) => { const i = process.argv.indexOf(`--${n}`); return i >= 0 ? process.argv[i + 1] : undefined; };
const promptFile = arg("prompt-file");
const outDir = arg("out");
const clipPath = arg("clip");
if (!promptFile || !outDir) throw new Error("usage: --prompt-file <file> --out <dir> [--clip <file>]");
const text = (await readFile(promptFile, "utf8")).trim();
const email = arg("email") ?? "dev@komendly.dev";
const db = createDb();
const storage = createStorage();
const config = { ...loadConfig(), workerId: `worker:studio-run:${process.pid}` };
const provider = createProvider(config.aiProvider);
await mkdir(outDir, { recursive: true });
let browser: Promise<Browser> | null = null;
const shared = { renderBrowser: () => (browser ??= chromium.launch({ args: ["--force-color-profile=srgb", "--font-render-hinting=none", "--disable-dev-shm-usage"] })) };

const user = await db.user.findFirstOrThrow({ where: { email } });
const ws = await db.adsWorkspace.findFirstOrThrow({ where: { ownerId: user.id }, orderBy: { createdAt: "asc" } });
console.log("workspace", { id: ws.id, plan: ws.adsPlan, balance: ws.creditBalance });

async function runJob(type: string, payload: Record<string, unknown>, fn: (c: JobContext) => Promise<unknown>) {
  const job = await db.adJob.create({ data: { type, workspaceId: ws.id, payload: payload as object, status: "running", lockedBy: config.workerId, lockedAt: new Date(), attempts: 1, maxAttempts: 1 } });
  const usage: JobContext["usage"] = [];
  const t0 = Date.now();
  const result = await fn({ db, storage, provider, config, job: { id: job.id, type: type as never, runId: null, adId: null, workspaceId: ws.id, payload, attempts: 1, maxAttempts: 1 }, signal: new AbortController().signal, usage, now: () => new Date(), shared });
  await completeJob(db, job.id, { result, durationMs: Date.now() - t0, costMicros: usage.reduce((a, u) => a + u.costMicros, 0) });
  return { result, ms: Date.now() - t0 };
}

const session = await db.studioSession.create({ data: { workspaceId: ws.id, userId: user.id } });
console.log("session", session.id);
const attachments: object[] = [];
if (clipPath) {
  // Uploaded like the browser: an upload row, the bytes in S3 under the upload key, then the probe job.
  const filename = basename(clipPath);
  const upload = await db.studioUpload.create({ data: { workspaceId: ws.id, userId: user.id, sessionId: session.id, key: `pending-${session.id}`, filename, mime: "video/mp4", bytes: 0, status: "uploaded" } });
  const key = studioKeys.upload(ws.id, upload.id, upload.filename);
  const body = await readFile(clipPath);
  await storage.put(key, body, "video/mp4");
  await db.studioUpload.update({ where: { id: upload.id }, data: { key, bytes: body.length } });
  const probe = await runJob(STUDIO_PROBE_JOB_TYPE, { uploadId: upload.id }, studioProbeJob);
  console.log("probe", probe.ms, "ms", JSON.stringify(probe.result));
  attachments.push({ uploadId: upload.id });
}

const um = await db.studioMessage.create({ data: { sessionId: session.id, role: "user", content: text, attachments } });
const am = await db.studioMessage.create({ data: { sessionId: session.id, role: "assistant", status: "queued" } });
console.log(`=== TURN (${text.length} chars)`);
let turnError: unknown = null;
const r = await runJob(STUDIO_TURN_JOB_TYPE, { sessionId: session.id, userMessageId: um.id, assistantMessageId: am.id }, studioTurn).catch((e) => { turnError = e; return null; });
const events = await db.studioEvent.findMany({ where: { sessionId: session.id }, orderBy: { id: "asc" } });
await writeFile(join(outDir, "events.jsonl"), events.filter((e) => e.type !== "text_delta").map((e) => JSON.stringify({ type: e.type, at: e.createdAt, data: e.data })).join("\n"));
const msg = await db.studioMessage.findUniqueOrThrow({ where: { id: am.id } });
await writeFile(join(outDir, "reply.md"), `status: ${msg.status}${msg.error ? `\nerror: ${msg.error}` : ""}\n\n${msg.content}\n`);
const labels = new Map((Array.isArray(msg.attachments) ? msg.attachments : []).flatMap((a) => (a && typeof a === "object" && "renderId" in a ? [[String((a as { renderId: unknown }).renderId), String((a as { label?: unknown }).label ?? "")]] : [])));
const renders = await db.studioRender.findMany({ where: { sessionId: session.id, messageId: am.id }, orderBy: { version: "asc" } });
const files: string[] = [];
for (const x of renders) {
  const slug = (labels.get(x.id) || `v${x.version}`).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const file = `${String(x.version).padStart(2, "0")}-${slug}-${x.ratio.replace(":", "x")}.mp4`;
  await writeFile(join(outDir, file), await storage.get(x.key));
  files.push(file);
}
const s = await db.studioSession.findUniqueOrThrow({ where: { id: session.id } });
if (s.projectKey) await writeFile(join(outDir, "project.tar.gz"), await storage.get(s.projectKey));
const summary = {
  sessionId: session.id, status: msg.status, error: msg.error ?? (turnError ? String(turnError) : null), seconds: r ? Math.round(r.ms / 1000) : null, result: r?.result ?? null,
  renders: renders.map((x, i) => ({ file: files[i], label: labels.get(x.id) ?? null, ratio: x.ratio, seconds: x.seconds, size: `${x.width}x${x.height}`, watermarked: x.watermarked, credits: x.creditsCharged })),
};
await writeFile(join(outDir, "summary.json"), JSON.stringify(summary, null, 1));
console.log("SUMMARY", JSON.stringify(summary, null, 1));
if (browser) await (await browser).close().catch(() => undefined);
await db.$disconnect();
process.exit(turnError ? 1 : 0);
