// TEMPORARY (never commit). Blind vision judge for the Ozzy Studio arm benchmark. Run via bench/run-judge.mjs.
// npx tsx scripts/.tmp-bench-judge.ts <runsDir> [--out judge.json] [--seed N] [--force] [--skip-score] [--only prompt]
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";
import { createProvider } from "../src/providers/index";
import { structured as structuredOnce } from "../src/providers/structured";
async function structured(...a: Parameters<typeof structuredOnce>): ReturnType<typeof structuredOnce> {
  let last: unknown;
  for (let i = 0; i < 5; i++) { try { return await structuredOnce(...a); } catch (e) { last = e; await new Promise((r) => setTimeout(r, 4000 * (i + 1))); } }
  throw last;
}
import type { UsageMeter } from "../src/providers/types";

const BENCH = process.env.BENCH_DIR ?? "/Users/groot/.ezcoder/goals/ozzy-studio-buf/bench";
const contact = await import(join(BENCH, "contact.mjs"));
const metrics = await import(join(BENCH, "metrics.mjs"));
const EXEMPLAR = new URL("../src/studio/kit/exemplars/promo-9x16.jpg", import.meta.url).pathname;

const argv = process.argv.slice(2);
const flag = (n: string) => argv.includes(`--${n}`);
const opt = (n: string) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined; };
const runsDir = resolve(argv.find((a, i) => !a.startsWith("--") && !(i > 0 && argv[i - 1]!.startsWith("--") && ["out", "seed", "only"].includes(argv[i - 1]!.slice(2)))) ?? join(BENCH, "runs"));
const outFile = resolve(opt("out") ?? join(BENCH, "results", "judge.json"));
const SEED = Number(opt("seed") ?? 20261203);

// ---------- schema ----------
const Dim = z.object({ reason: z.string().max(320).describe("one sentence quoting what you SEE (tile seconds, words on screen, shapes) that justifies the score"), score: z.number().int().min(1).max(10) });
const Scores = z.object({
  motion_graphics: Dim.describe("animated shapes, masks, lines, counters, UI/graphic elements built for the brand beyond photos sliding or fading"),
  text_motion: Dim.describe("kinetic type: per-letter/word reveals, emphasis, hierarchy while moving"),
  transitions: Dim.describe("designed, varied, clean, hide the cut; not plain fades or hard cuts"),
  camera_and_depth: Dim.describe("push-ins, parallax, layering, camera moves on photos"),
  hierarchy_and_layout: Dim.describe("one hero per moment, readable on a phone, fills the 9:16 frame, no empty bands or cut-off text"),
  brand_fidelity: Dim.describe("real photos, logo and colours of the business; nothing invented or off-brand"),
  professionalism: Dim.describe("would a client think a professional motion designer made it, or PowerPoint / Windows Movie Maker?"),
  overall: z.number().int().min(1).max(10).describe("overall, calibrated to the reference = 8"),
  defects: z.array(z.string().max(200)).max(5).describe("up to 5 concrete visible defects, each with the second"),
});
type ScoresT = z.infer<typeof Scores>;
const DIMS = ["motion_graphics", "text_motion", "transitions", "camera_and_depth", "hierarchy_and_layout", "brand_fidelity", "professionalism"] as const;
const Ranking = z.object({
  order: z.array(z.string()).describe("every video label from BEST to WORST, e.g. [\"V2\",\"V1\",\"V3\"]"),
  why_best: z.string().max(400), why_worst: z.string().max(400),
  notes: z.array(z.object({ label: z.string(), note: z.string().max(200) })).max(8).describe("one short note per video: what sets it apart"),
});

const SYSTEM = `You are a demanding creative director at a top motion-design studio, judging AI-made 15-second vertical (9:16) promo videos for small businesses. You see still frames only: contact sheets (frames in time order, left to right, top to bottom; the prompt gives each sheet's time range) and motion bursts (6 consecutive frames 0.15 s apart, showing HOW something moves). Read motion from how much changes between neighbouring tiles: layouts changing, words mid-reveal, shapes mid-sweep, photos pushed in or masked. You cannot hear audio; ignore sound. The first image is a REFERENCE sheet of a finished video that scores 8/10; it is the bar, not a template (never reward copying its look). Calibrate hard: 9-10 = agency work people would share; 8 = matches the reference; 5 = forgettable template or slideshow; 3 = PowerPoint; 1-2 = broken. Most AI output deserves 3-6. A slideshow (photo + centred text that fades or drifts) scores 4 or less on motion_graphics, text_motion and transitions. Any cut-off, overlapping or unreadable text, empty or half-built frames, or invented facts cap hierarchy_and_layout or brand_fidelity at 4. Ignore a tiny 'Made with Ozzy' credit line if present. Facts in the request or from the business's own site/photos are real. Each reason must quote something concrete you see. Reply with JSON only.`;

// ---------- helpers ----------
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function hash(s: string) { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; }
function shuffle<T>(xs: T[], r: () => number): T[] { const a = [...xs]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!]; } return a; }
const img = async (f: string) => ({ mediaType: "image/jpeg" as const, base64: (await readFile(f)).toString("base64") });
const usage: UsageMeter[] = [];
const provider = createProvider((process.env.AI_PROVIDER as "codex" | "openai") ?? "codex");

interface Run { prompt: string; arm: string; dir: string; video: string; request: string | null }
async function findRuns(): Promise<Run[]> {
  const out: Run[] = [];
  for (const prompt of (await readdir(runsDir)).sort()) {
    if (opt("only") && prompt !== opt("only")) continue;
    const pdir = join(runsDir, prompt);
    let arms: string[] = []; try { arms = (await readdir(pdir)).sort(); } catch { continue; }
    const promptTxt = [join(pdir, "prompt.md"), join(pdir, "prompt.txt"), join(BENCH, "prompts", `${prompt}.md`)].find(existsSync);
    for (const arm of arms) {
      const dir = join(pdir, arm);
      const mp4s = (await readdir(dir).catch(() => [])).filter((f) => f.endsWith(".mp4")).sort();
      if (!mp4s.length) continue;
      const rj = await readFile(join(dir, "run.json"), "utf8").then(JSON.parse).catch(() => ({}));
      const request = promptTxt ? await readFile(promptTxt, "utf8") : typeof rj.prompt === "string" && rj.prompt.length > 40 ? rj.prompt : null;
      out.push({ prompt, arm, dir, video: join(dir, rj.video && existsSync(join(dir, rj.video)) ? rj.video : mp4s[0]!), request });
    }
  }
  return out;
}

/** The images for one video in one pass. Pass 0: tiles mid-step, bursts at the two biggest moves; pass 1: tiles a quarter step in, bursts shifted. */
async function prepare(run: Run, pass: number, tmp: string, peaks: number[], tag = "") {
  const dur = (await metrics.computeMetrics(run.video, undefined, { quick: true })).probe?.duration ?? 15;
  const half = dur / 2, phase = pass === 0 ? 0.5 : 0.2;
  const files = [join(tmp, `${run.prompt}-${run.arm}-${tag}${pass}-a.jpg`), join(tmp, `${run.prompt}-${run.arm}-${tag}${pass}-b.jpg`)];
  await contact.contactSheet(run.video, files[0], 12, 6, { from: 0, to: half, phase });
  await contact.contactSheet(run.video, files[1], 12, 6, { from: half, to: dur, phase });
  const bursts: { file: string; t: number }[] = [];
  const ps = (pass === 0 ? peaks : [...peaks].reverse()).slice(0, 2);
  for (const [i, p] of ps.entries()) {
    const t = Math.max(0, Math.min(dur - 1, p - (pass === 0 ? 0.3 : 0.45)));
    const f = join(tmp, `${run.prompt}-${run.arm}-${tag}${pass}-burst${i}.jpg`);
    await contact.burst(run.video, f, t); bursts.push({ file: f, t: Math.round(t * 100) / 100 });
  }
  return { files, bursts, half, dur };
}
const sec = (x: number) => `${Math.round(x * 10) / 10}`;

async function scoreOne(run: Run, label: string, pass: number, tmp: string, peaks: number[]): Promise<ScoresT> {
  const p = await prepare(run, pass, tmp, peaks);
  const ref = await img(EXEMPLAR);
  const imgs = [await img(p.files[0]!), await img(p.files[1]!), ...(await Promise.all(p.bursts.map((b) => img(b.file))))];
  const desc = [`Contact sheet 1: 12 frames of ${label} from 0 to ${sec(p.half)} s.`, `Contact sheet 2: 12 frames from ${sec(p.half)} to ${sec(p.dur)} s.`, ...p.bursts.map((b, i) => `Motion burst ${i + 1}: 6 consecutive frames 0.15 s apart starting at ${b.t} s (read left to right, then the next row).`)];
  // Pass 1 puts the reference last, so neither position biases the score.
  const order = pass === 0 ? [ref, ...imgs] : [...imgs, ref];
  const refNote = "The REFERENCE sheet (an 8/10 finished video, 24 frames in time order)";
  const list = pass === 0 ? [refNote, ...desc] : [...desc, refNote];
  const prompt = `${run.request ? `The request the maker was given:\n${run.request.slice(0, 1800)}\n\n` : "The request text is not available: judge brand_fidelity from internal consistency (a real-looking logo, photos and colours that belong to one business, nothing that looks invented).\n\n"}Judge ${label} (${sec(p.dur)} s). Images in order:\n${list.map((d, i) => `Image ${i + 1}: ${d}`).join("\n")}\n\nScore the 7 dimensions, the overall, and list up to 5 concrete defects.`;
  return structured(provider, Scores, { system: SYSTEM, prompt, images: order, reasoning: "high" }, usage);
}

async function rankPrompt(runs: Run[], labels: Record<string, string>, tmp: string, peaks: Record<string, number[]>, pass: number) {
  const names = Object.keys(labels).sort(); // V1..Vn
  const seq = pass === 0 ? names : [...names].reverse();
  const images = [await img(EXEMPLAR)], desc = ["The REFERENCE sheet (an 8/10 finished video)."];
  for (const l of seq) {
    const run = runs.find((r) => labels[l] === r.arm)!;
    const p = await prepare(run, 0, tmp, peaks[run.arm]!, `rank${pass}-`);
    for (const f of p.files) { images.push(await img(f)); desc.push(`${l}: contact sheet ${p.files.indexOf(f) + 1} of 2 (${p.files.indexOf(f) ? `${sec(p.half)}-${sec(p.dur)}` : `0-${sec(p.half)}`} s).`); }
    for (const b of p.bursts) { images.push(await img(b.file)); desc.push(`${l}: motion burst from ${b.t} s (6 frames, 0.15 s apart).`); }
  }
  const req = runs[0]!.request;
  const prompt = `${req ? `The request all videos answer:\n${req.slice(0, 1800)}\n\n` : "All videos answer the same request (text not available).\n\n"}Videos: ${seq.join(", ")}. Images in order:\n${desc.map((d, i) => `Image ${i + 1}: ${d}`).join("\n")}\n\nHead to head: rank ALL videos from best to worst as a client paying for motion design would (motion graphics, kinetic type, transitions, depth, hierarchy, brand fidelity, professionalism), say why the best is best and why the worst is worst.`;
  return structured(provider, Ranking, { system: SYSTEM, prompt, images, reasoning: "high" }, usage);
}

// ---------- main ----------
const runs = await findRuns();
if (!runs.length) { console.error(`no runs with an mp4 under ${runsDir}`); process.exit(1); }
const prev = await readFile(outFile, "utf8").then(JSON.parse).catch(() => null);
const result: any = { seed: SEED, provider: provider.name, model: process.env.CODEX_TEXT_MODEL ?? "gpt-6.2-sol", createdAt: new Date().toISOString(), note: "Judge sees frames only (no audio, no arm names). Labels are shuffled per prompt with the recorded seed.", prompts: { ...(prev?.prompts ?? {}) } };
const tmp = await mkdtemp(join(tmpdir(), "bench-judge-"));
try {
  const byPrompt = new Map<string, Run[]>();
  for (const r of runs) byPrompt.set(r.prompt, [...(byPrompt.get(r.prompt) ?? []), r]);
  for (const [prompt, rs] of byPrompt) {
    const armsSorted = rs.map((r) => r.arm).sort();
    const shuffled = shuffle(armsSorted, rng(SEED ^ hash(prompt)));
    const labels = Object.fromEntries(shuffled.map((arm, i) => [`V${i + 1}`, arm])) as Record<string, string>;
    const entry = result.prompts[prompt] = { ...(result.prompts[prompt] ?? {}), labels, videos: result.prompts[prompt]?.videos ?? {} };
    const peaks: Record<string, number[]> = {};
    for (const r of rs) peaks[r.arm] = await metrics.motionPeaks(r.video, 2).catch(() => [3, 8]);
    if (!flag("skip-score")) {
      await Promise.all(rs.map(async (r) => {
        const label = Object.keys(labels).find((l) => labels[l] === r.arm)!;
        const old = entry.videos[r.arm];
        if (old && old.passes?.length === 2 && old.video === r.video && !flag("force")) return;
        const passes = await Promise.all([0, 1].map((p) => scoreOne(r, label, p, tmp, peaks[r.arm]!)));
        const mean = (f: (s: ScoresT) => number) => Math.round(((f(passes[0]!) + f(passes[1]!)) / 2) * 100) / 100;
        entry.videos[r.arm] = { label, video: r.video, passes, mean: { ...Object.fromEntries(DIMS.map((d) => [d, mean((s) => s[d].score)])), overall: mean((s) => s.overall) }, defects: [...new Set(passes.flatMap((s) => s.defects))] };
        console.log(`judged ${prompt}/${r.arm} as ${label}: overall ${entry.videos[r.arm].mean.overall}`);
      }));
    }
    if (rs.length > 1) {
      const rk = await Promise.all([0, 1].map((p) => rankPrompt(rs, labels, tmp, peaks, p)));
      const points: Record<string, number> = Object.fromEntries(Object.keys(labels).map((l) => [l, 0]));
      for (const x of rk) x.order.forEach((l, i) => { if (l in points) points[l]! += Object.keys(labels).length - 1 - i; });
      const order = Object.keys(points).sort((a, b) => points[b]! - points[a]!).map((l) => labels[l]!);
      entry.ranking = { order, points: Object.fromEntries(Object.entries(points).map(([l, v]) => [labels[l]!, v])), passes: rk.map((x) => ({ ...x, orderArms: x.order.map((l) => labels[l] ?? l) })) };
      console.log(`ranked ${prompt}: ${order.join(" > ")}`);
    }
  }
  result.usage = { calls: usage.length, inputTokens: usage.reduce((a, u) => a + (u.inputTokens ?? 0), 0), outputTokens: usage.reduce((a, u) => a + (u.outputTokens ?? 0), 0), costMicros: usage.reduce((a, u) => a + u.costMicros, 0) };
  await writeFile(outFile, JSON.stringify(result, null, 1));
  console.log(`wrote ${outFile}`);
} finally { await rm(tmp, { recursive: true, force: true }); }
