// Ozzy Studio frame QA: deterministic layout checks on a finished HyperFrames composition. The composition is loaded
// in Chromium with the HyperFrames runtime (as in agent/pixel-qa.mjs), seeked every ~0.25 s plus the frames around each
// scene change, and the live DOM is measured:
//  1. text cut off by the frame edge or an overflow:hidden box (hard; never intentional)
//  2. text covered by a later-painted opaque picture/card/shape (hard only when it hurts reading, else advisory)
//  3. decoration (svg shapes, cards, other photos) over a photo's subject: candidates for the vision judge, never a fail
//  4. a dirty scene change: the incoming scene already fully placed while the outgoing one still shows under it (hard)
//  5. pictures upscaled past their pixels (advisory: soft but big and moving beats small and static)
//  6. cover crops that throw most of the picture away or miss its main subject (advisory)
//  7. motion density: a small thumbnail per sample; still stretches (> 1.5 s of only a slow fade/zoom/drift) and a
//     slideshow-flat median are rework notes (hard only when clearly static)
// The subject of a photo is the saliency focal point from render/static/imagery.ts (no cheap face detector exists in
// headless Chromium: FaceDetector is not exposed). Every tool step returns null on failure (never blocks delivery).
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, extname, join, normalize, resolve } from "node:path";
import sharp from "sharp";
import { gsapPath } from "../modules/ezmotion/runtime";
import { type BrandAsset, bakedText, loadImageMeta, placeImage } from "../render/static/imagery";
import { wordsFiles } from "./photo-words";

export type QaKind = "joint-edge" | "joint-drift" | "text-cut" | "text-edge" | "text-covered" | "decor-over-subject" | "scene-change" | "image-upscale" | "image-crop" | "motion-still" | "motion-low" | "sound-missing";
export type QaLevel = "hard" | "advisory" | "candidate";
export interface QaFinding { kind: QaKind; level: QaLevel; target: string; times: number[]; what: string; fix: string }
export interface QaCandidate { finding: QaFinding; at: number; jpeg: Buffer }
/** A sound moment the composition declares itself (window.__cues, e.g. the promo carrier's whips and slams). */
export interface PlannedCue { t: number; sfx: string; name?: string }
/** Small, chronological samples for the director, independent of 4 fps motion stats. */
export interface ActionSequence { jpeg: Buffer; times: number[] }

export async function actionSequence(tiles: { jpeg: Buffer; t: number }[]): Promise<ActionSequence | null> {
  if (tiles.length < 2) return null;
  const { width, height } = await sharp(tiles[0]!.jpeg).metadata();
  const cols = Math.min(tiles.length, width >= height ? 8 : 10);
  const jpeg = await sharp({ create: { width: width * cols, height: height * Math.ceil(tiles.length / cols), channels: 3, background: "black" } })
    .composite(tiles.map(({ jpeg: input }, i) => ({ input, left: i % cols * width, top: Math.floor(i / cols) * height })))
    .jpeg({ quality: 88 }).toBuffer();
  return { jpeg, times: tiles.map(tile => tile.t) };
}

export interface FrameQa {
  sequence?: ActionSequence; width: number; height: number; duration: number; samples: number; boundaries: number[]; findings: QaFinding[]; candidates: QaCandidate[]; motion?: MotionStats | null; cues?: PlannedCue[]; ms: number }

type Rect = [number, number, number, number]; // left, top, right, bottom
/** `cp`: the clip-path/mask chain of the element and its ancestors (a changing one = a wipe or mask reveal in progress). */
export interface QaEl { id: number; k: "t" | "m"; sel: string; r: Rect; op: number; cp?: string; /** a picture with words in it */ w?: 1 }
export interface QaText { sel: string; text: string; px: number; issue: "frame" | "margin" | "clip"; side: string; by?: string }
export interface QaCover { sel: string; text: string; px: number; share: number; opaque: number; by: string }
export interface QaMedia { sel: string; key: string; up: number; loss: number; cover: boolean; focalOut: boolean; bw: number; bh: number; nw: number; nh: number; /** a graphic with words in it (banner, flyer, finished ad, page capture) */ words?: boolean }
export interface QaDecor { mediaSel: string; decoSel: string; share: number; r: Rect; pic?: boolean }
export interface QaSample { overhang?: {part:string; side:string; px:number}[]; joints?: { part: string; support: string; gap: number }[]; t: number; dense: boolean; els: QaEl[]; texts: QaText[]; covers: QaCover[]; media: QaMedia[]; decor: QaDecor[] }
export interface ImgMeta { w: number; h: number; focal: { x: number; y: number } | null; words?: boolean }

/** Thresholds (owner calibration: hard rules only where a defect is never intentional). */
export const QA = { wordsLoss: 0.06, wordsOverlap: 0.3, step: 0.25, upAdvisory: 1.6, upHard: 2, lossAdvisory: 0.85, coverAdvisory: 0.15, coverHardHeadline: 0.25, coverHardBody: 0.5, headlinePx: 0.045, bodyPx: 0.03, decorShare: 0.15 };

// ---------- pure ----------

const r2 = (n: number) => Math.round(n * 100) / 100;
const area = (r: Rect) => Math.max(0, r[2] - r[0]) * Math.max(0, r[3] - r[1]);
const inter = (a: Rect, b: Rect): Rect => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
const span = (ts: number[]) => (ts.length ? `${ts[0]}s${ts.length > 1 && ts[ts.length - 1] !== ts[0] ? `-${ts[ts.length - 1]}s` : ""}` : "");

/** Seen long enough to be a real state, not a frame of an entrance: one unbroken run (samples <= RUN_GAP apart) of 2+ samples spanning 0.2 s+.
 * Two split-second blips at different moments (a word sliding past the edge in two wipes) are not one lasting defect. */
export const RUN_GAP = 0.3;
export function persists(times: number[], min = 2, minSpan = 0.2): boolean {
  const u = [...new Set(times)].sort((a, b) => a - b);
  let start = 0;
  for (let i = 0; i < u.length; i++) {
    if (i > 0 && u[i]! - u[i - 1]! > RUN_GAP + 1e-9) start = i;
    if (i - start + 1 >= min && u[i]! - u[start]! >= minSpan - 1e-9) return true;
  }
  return false;
}

const mainIds = (s: QaSample) => new Set(s.els.filter((e) => e.op >= 0.5).map((e) => e.id));

/** Scene changes: the visible main elements change by more than half within `look` dense steps (~0.75 s, so a
 * crossfade or a staggered entrance still reads as one change). The change happens in (tA, tB]. */
export function boundaries(dense: QaSample[], look = 3): { tA: number; tB: number; incoming: number[]; outgoing: number[] }[] {
  const out = [];
  for (let i = 0; i + 1 < dense.length; i++) {
    const a = mainIds(dense[i]!), b = mainIds(dense[Math.min(dense.length - 1, i + look)]!);
    const incoming = [...b].filter((x) => !a.has(x)), outgoing = [...a].filter((x) => !b.has(x));
    const union = new Set([...a, ...b]).size;
    const jac = union ? (union - incoming.length - outgoing.length) / union : 1;
    if (union >= 2 && jac < 0.5 && incoming.length && outgoing.length) out.push({ tA: dense[i]!.t, tB: dense[Math.min(dense.length - 1, i + look)]!.t, incoming, outgoing });
  }
  return out;
}

/** Rule 4 on the first frame of a new scene: incoming main elements already at full opacity in their final place while
 * outgoing ones are still visible under/over them. `settled` is a later sample of the incoming scene. */
export function dirtyBoundary(first: QaSample, settled: QaSample, incoming: number[], outgoing: number[], frame: { width: number; height: number }): QaFinding | null {
  const full = frame.width * frame.height;
  const inc = new Set(incoming), out = new Set(outgoing);
  const later = new Map(settled.els.map((e) => [e.id, e]));
  const near = (a: Rect, b: Rect) => a.every((v, i) => Math.abs(v - b[i]!) <= Math.max(6, 0.02 * (i % 2 ? a[3] - a[1] : a[2] - a[0])));
  const placed = first.els.filter((e) => {
    const s = later.get(e.id);
    // A clip-path/mask still changing is a wipe or masked reveal arriving: a designed transition, not a pile-up.
    return inc.has(e.id) && e.op >= 0.9 && area(e.r) < 0.8 * full && s && s.op >= 0.9 && near(e.r, s.r) && (e.cp ?? "") === (s.cp ?? "");
  });
  const old = first.els.filter((e) => out.has(e.id) && e.op >= 0.3);
  const hits = placed.filter((p) => old.some((o) => area(inter(p.r, o.r)) / Math.max(1, Math.min(area(p.r), area(o.r))) >= 0.15));
  if (!hits.length) return null;
  const olds = old.filter((o) => hits.some((p) => area(inter(p.r, o.r)) > 0)).slice(0, 2).map((o) => o.sel);
  return {
    kind: "scene-change", level: "hard", target: hits.slice(0, 3).map((h) => h.sel).join(", "), times: [r2(first.t)],
    what: `messy scene change: on the first frame of the new scene these are already fully on screen in their final place while the outgoing ${olds.join(", ")} is still visible under them`,
    fix: "make it a clean transition: clear the old scene first (hard cut or quick fade-out) or bring each new element in with its own entrance (fade/slide/scale from 0) starting at the cut",
  };
}

/** Pure: rules 1, 2, 3, 5, 6 from all samples (dense and boundary frames). */
export function sampleFindings(samples: QaSample[], frame: { width: number; height: number }, meta: Record<string, ImgMeta> = {}, transitions: [number, number][] = []): QaFinding[] {
  // Pictures over pictures during a scene change are the crossfade itself, not decoration.
  const inTransition = (t: number) => transitions.some(([a, b]) => t >= a - 1e-6 && t <= b + 1e-6);
  const out: QaFinding[] = [];
  const group = <T>(get: (s: QaSample) => T[], key: (x: T) => string) => {
    const m = new Map<string, { t: number; x: T }[]>();
    for (const s of samples) for (const x of get(s)) { const k = key(x); const l = m.get(k) ?? []; l.push({ t: s.t, x }); m.set(k, l); }
    return m;
  };
  const times = (l: { t: number }[]) => [...new Set(l.map((h) => r2(h.t)))].sort((a, b) => a - b);
  // Only explicit fixed pins, not moving hinges guessed from silhouette centers.
  for (const [, hits] of group(s => (s.joints ?? []).filter(j => j.gap > 2), j => `${j.part}|${j.support}`)) {
    const worst = hits.reduce((a,b) => a.x.gap >= b.x.gap ? a : b);
    const {part,support,gap} = worst.x;
    out.push({kind:"joint-drift",level:"hard",target:part,times:[r2(worst.t)],
      what:`fixed pin separated from ${support} by ${Math.round(gap)}px`,
      fix:"Keep the pin in the support's coordinates. Remove competing CSS/GSAP transforms from the joint. Put travel on the parent, use OzRig.joint on a fresh child and verify at this time"});
  }
  // A stationary pivot does not guarantee its swinging tip stays in shot. Bounds can
  // include unpainted corners, so advise, never force a repair or reject a draft.
  for (const [, hits] of group(s => inTransition(s.t) ? [] : s.overhang ?? [], x => `${x.part}|${x.side}`)) {
    if (!persists(times(hits))) continue;
    const worst = hits.reduce((a,b) => a.x.px >= b.x.px ? a : b);
    const {part,side,px} = worst.x;
    out.push({kind:"joint-edge",level:"advisory",target:part,times:[r2(worst.t)],
      what:`moving part bounds extend ${Math.ceil(px)}px past the ${side} edge`,
      fix:"Check the actual tip at this time. If cropped unintentionally, pull the camera back or move the whole assembly inward, not its pivot. Check the full sweep again"});
  }
  // 1. cut off text
  for (const [, l] of group((s) => s.texts, (x) => `${x.issue === "margin" ? "m" : "c"}|${x.sel}|${x.text}`)) {
    const x = l[0]!.x;
    if (!persists(l.map((h) => h.t))) continue;
    const word = `"${x.text}" (${x.sel})`;
    if (x.issue === "margin") out.push({ kind: "text-edge", level: "advisory", target: word, times: times(l), what: `text sits in the outer 2% of the frame (${x.side} edge)`, fix: "move it in from the edge or reduce its size so it keeps a safe margin" });
    else out.push({ kind: "text-cut", level: "hard", target: word, times: times(l), what: x.issue === "frame" ? `text is cut off by the ${x.side} edge of the frame` : `text is cut off by the overflow:hidden box ${x.by} (${x.side} side)`, fix: "reduce the font size or letter-spacing, allow wrapping, or move it so the whole word stays inside the frame with a margin; check the largest scale of its animation" });
  }
  // 2. covered text
  for (const [, l] of group((s) => s.covers, (x) => `${x.sel}|${x.text}|${x.by}`)) {
    const x = l[0]!.x;
    const headline = x.px >= QA.headlinePx * frame.width, body = x.px >= QA.bodyPx * frame.width;
    const hardAt = l.filter((h) => (headline && h.x.opaque > QA.coverHardHeadline) || (body && h.x.opaque > QA.coverHardBody));
    const softAt = l.filter((h) => h.x.share > QA.coverAdvisory);
    const hard = persists(hardAt.map((h) => h.t));
    if (!hard && !persists(softAt.map((h) => h.t))) continue;
    const worst = Math.max(...l.map((h) => h.x.share));
    out.push({ kind: "text-covered", level: hard ? "hard" : "advisory", target: `"${x.text}" (${x.sel})`, times: times(hard ? hardAt : softAt), what: `${Math.round(worst * 100)}% of the words are covered by ${x.by}, painted on top`, fix: `move ${x.by} or the words so they don't overlap, or put the words above it (z-index) on a clear area` });
  }
  // 5/6. images
  for (const [, l] of group((s) => s.media, (x) => x.sel)) {
    const x = l[0]!.x;
    const m = meta[x.key];
    // A graphic with words in it (banner, flyer, finished ad, page capture): a cover crop or punch-in cuts its words. Never intentional.
    const wordsCut = l.filter((h) => h.x.words && h.x.cover && h.x.loss > QA.wordsLoss && !inTransition(h.t));
    if (persists(wordsCut.map((h) => h.t))) {
      const loss = Math.max(...wordsCut.map((h) => h.x.loss));
      const aspect = x.nw / x.nh;
      out.push({ kind: "image-crop", level: "hard", target: x.sel, times: times(wordsCut), what: `this picture has words in it (a banner, flyer, ad or page capture) and ${Math.round(loss * 100)}% of it is cropped away, so its words are cut off`, fix: `show it whole: object-fit: contain in a box of its own ${aspect >= 1 ? `${aspect.toFixed(2)}:1` : `1:${(1 / aspect).toFixed(2)}`} shape (no punch-in, no tall strip), or use a real photo here instead` });
      continue;
    }
    const upHard = l.filter((h) => h.x.up > QA.upHard), upSoft = l.filter((h) => h.x.up > QA.upAdvisory);
    if (persists(upSoft.map((h) => h.t))) {
      const up = Math.max(...l.map((h) => h.x.up));
      // Advisory only: a soft photo that fills the frame and moves beats a sharp thumbnail in dead space.
      const big = persists(upHard.map((h) => h.t));
      out.push({ kind: "image-upscale", level: "advisory", target: x.sel, times: times(big ? upHard : upSoft), what: `picture is blown up ${up.toFixed(1)}x past its ${x.nw}x${x.nh} pixels (soft)`, fix: `keep it big: use a sharper photo for the hero moment if one exists, or hide the softness with motion (a fast push-in or pan), a duotone/scrim, or moving tiles/strips; never shrink it into a small static box with empty space around it` });
    }
    const cut = l.filter((h) => h.x.focalOut), lossy = l.filter((h) => h.x.loss > QA.lossAdvisory);
    const hardCrop = persists(cut.map((h) => h.t));
    if (hardCrop || persists(lossy.map((h) => h.t))) {
      const loss = Math.max(...l.map((h) => h.x.loss));
      const pos = m?.focal ? placeImage({ width: m.w, height: m.h, hasFace: false, faceBox: null, focal: m.focal }, x.bw, x.bh) : null;
      const aspect = x.nw / x.nh;
      const fix = `${pos?.fit === "cover" ? `set object-position: ${pos.position} (centres the subject)` : "use object-fit: contain"}${loss > QA.lossAdvisory ? `, or give it a box closer to the picture's ${aspect >= 1 ? `${aspect.toFixed(2)}:1` : `1:${(1 / aspect).toFixed(2)}`} shape` : ""}`;
      out.push({ kind: "image-crop", level: "advisory", target: x.sel, times: times(hardCrop ? cut : lossy), what: hardCrop ? `the crop cuts away the picture's main subject (${Math.round(loss * 100)}% of the picture is cropped off)` : `${Math.round(loss * 100)}% of the picture is cropped away by object-fit: cover`, fix });
    }
  }
  // 2c. our words laid over a picture's own words (two layers of text fighting): never intentional
  const over = new Map<string, { t: number }[]>();
  for (const s of samples) {
    if (inTransition(s.t)) continue;
    const pics = s.els.filter((e) => e.k === "m" && e.w && e.op >= 0.5);
    if (!pics.length) continue;
    for (const t of s.els) {
      if (t.k !== "t" || t.op < 0.5) continue;
      const ta = Math.max(1, (t.r[2] - t.r[0]) * (t.r[3] - t.r[1]));
      for (const m of pics) {
        const ix = Math.max(0, Math.min(t.r[2], m.r[2]) - Math.max(t.r[0], m.r[0])), iy = Math.max(0, Math.min(t.r[3], m.r[3]) - Math.max(t.r[1], m.r[1]));
        if ((ix * iy) / ta < QA.wordsOverlap) continue;
        const k = `${t.sel}|${m.sel}`; const l = over.get(k) ?? []; l.push({ t: s.t }); over.set(k, l);
      }
    }
  }
  for (const [k, l] of over) {
    if (!persists(l.map((h) => h.t))) continue;
    const [tsel, msel] = k.split("|");
    out.push({ kind: "text-covered", level: "hard", target: tsel!, times: times(l), what: `${tsel} sits on top of ${msel}, a picture that has its own words in it: two layers of words fight and neither reads`, fix: `put the words beside or above the picture (or on a clear panel), or shrink the picture and give the words their own space` });
  }
  // 3. decoration over a photo's subject: only candidates for the vision judge
  for (const [, l] of group((s) => s.decor.filter((d) => !(d.pic && inTransition(s.t))), (x) => `${x.decoSel}|${x.mediaSel}`)) {
    if (!persists(l.map((h) => h.t))) continue;
    const x = l.reduce((a, b) => (b.x.share > a.x.share ? b : a)).x;
    out.push({ kind: "decor-over-subject", level: "candidate", target: x.decoSel, times: times(l), what: `${x.decoSel} is painted over the subject of ${x.mediaSel} (${Math.round(x.share * 100)}% of the subject area)`, fix: `move ${x.decoSel} off the subject (or under the photo / to a different moment)` });
  }
  return out;
}

// ---------- motion density (7) ----------

/** Motion density: every dense sample is also a small RGB thumbnail (cells of `cell` px). A step "moves" when enough
 * cells change by more than `delta` (0-255, in any channel) after removing a uniform colour shift, so a whole-frame fade
 * and a slow Ken Burns zoom or drift (a pixel or two per step) read as still, while slams, wipes, whips, push-ins,
 * cards flying and counters read as motion. Calibrated at 4 fps (RGB) on rendered videos: the owner's reference ad and the kit's starter proof have a median change
 * of 0.048-0.055 and move 83-88% of the time; the plain "photo + fading text" v2 studio videos 0.002-0.010 and 32-47%. */
export const MOTION = { cell: 15, delta: 48, moving: 0.012, stillRun: 1.5, hardRun: 3, medianLow: 0.02, medianHard: 0.012, endHold: 3, footage: 0.25 };

/** Pure: share of cells that changed between two same-size thumbnails with `ch` interleaved channels (1 grey, 3 RGB;
 * colour matters: a brand-green panel can have the luminance of a grey photo), uniform shift per channel removed. */
export function frameChange(a: Uint8Array, b: Uint8Array, delta = MOTION.delta, ch = 1): number {
  const n = Math.floor(Math.min(a.length, b.length) / ch);
  if (!n) return 0;
  const moved = new Uint8Array(n);
  const d = new Int16Array(n);
  const sorted = new Int16Array(n);
  for (let k = 0; k < ch; k++) {
    for (let i = 0; i < n; i++) d[i] = b[i * ch + k]! - a[i * ch + k]!;
    sorted.set(d);
    sorted.sort();
    const shift = sorted[n >> 1]!;
    for (let i = 0; i < n; i++) if (Math.abs(d[i]! - shift) > delta) moved[i] = 1;
  }
  let c = 0;
  for (let i = 0; i < n; i++) c += moved[i]!;
  return c / n;
}

export interface MotionFrame { t: number; px: Uint8Array; ch?: number; footage?: boolean }
export interface MotionStats { step: number; changes: number[]; median: number; movingShare: number; still: [number, number][] }

/** Pure: per-step change, its median, the share of moving steps and the still stretches (> MOTION.stillRun s) where
 * nothing moves but a slow fade, zoom or drift. Steps over playing footage (a video filling a quarter of the frame or
 * more) count as moving. A hold that runs into the end and starts in the last MOTION.endHold s is the end card. */
export function motionStats(frames: MotionFrame[], duration: number): MotionStats | null {
  if (frames.length < 4) return null;
  const step = r2((frames[frames.length - 1]!.t - frames[0]!.t) / (frames.length - 1));
  const changes: number[] = [], moving: boolean[] = [];
  for (let i = 1; i < frames.length; i++) {
    const c = frameChange(frames[i - 1]!.px, frames[i]!.px, MOTION.delta, frames[i]!.ch ?? 1);
    changes.push(Math.round(c * 1000) / 1000);
    moving.push(c >= MOTION.moving || Boolean(frames[i]!.footage && frames[i - 1]!.footage));
  }
  const still: [number, number][] = [];
  for (let i = 0; i < moving.length;) {
    if (moving[i]) { i++; continue; }
    let j = i;
    while (j < moving.length && !moving[j]) j++;
    const a = frames[i]!.t, b = j >= moving.length ? duration : frames[j]!.t;
    const endCard = j >= moving.length && a >= duration - MOTION.endHold - 1e-6;
    if (b - a > MOTION.stillRun + 1e-6 && !endCard) still.push([r2(a), r2(b)]);
    i = j;
  }
  const sorted = [...changes].sort((x, y) => x - y);
  return { step, changes, median: sorted[sorted.length >> 1] ?? 0, movingShare: Math.round((moving.filter(Boolean).length / moving.length) * 100) / 100, still };
}

/** Pure: rework notes from the motion stats. Advisory by default; hard only when the video is clearly static (a
 * still stretch of MOTION.hardRun s or more, or a median change so low that most of it is a slideshow). */
/** Photo-led promo bar (reference study: still-object edits 0.33-0.50, the promo carrier 0.18; a slideshow 0.02). */
// The untouched carrier measures ~0.23; Sol tends to soften it (prod 4 Dec: 0.09 and 0.024 delivered). Below 0.11 is sent back.
export const PROMO_MOTION = { medianLow: 0.16, medianHard: 0.11 };

export function motionFindings(m: MotionStats | null, bar: { medianLow: number; medianHard: number } = MOTION): QaFinding[] {
  if (!m) return [];
  const out: QaFinding[] = [];
  const fix = "if this is not a deliberate hold, show the subject acting or its result; for still-photo montages use purposeful reframing";
  for (const [a, b] of m.still) {
    const hard = b - a >= MOTION.hardRun - 1e-6;
    out.push({ kind: "motion-still", level: hard ? "hard" : "advisory", target: "the whole frame", times: [a, b], what: `${(b - a).toFixed(1)} s where nothing moves except a slow fade, zoom or drift`, fix });
  }
  const flat = m.median < bar.medianLow;
  if (flat) {
    const hard = bar === MOTION ? m.median < MOTION.medianHard && m.movingShare < 0.5 : m.median < bar.medianHard;
    out.push({ kind: "motion-low", level: hard ? "hard" : "advisory", target: "the whole video", times: [], what: `limited pixel change (median ${m.median} per ${m.step}s step, moving ${Math.round(m.movingShare * 100)}% of the time)`, fix });
  }
  return out;
}

/** One line for the director: how much the video moves (null when not measured). */
export function motionSummary(m: MotionStats | null): string | null {
  if (!m) return null;
  return `Measured motion (frame check, a sample every ${m.step}s): median visual change ${m.median} per step (area changed, not quality or legibility of action), moving ${Math.round(m.movingShare * 100)}% of the time${m.still.length ? `; still stretches (only a slow fade/zoom/drift): ${m.still.map(([a, b]) => `${a}-${b}s`).join(", ")}` : "; no still stretches"}.`;
}

/** One line per finding, as the rework notes read it. */
export function findingLine(f: QaFinding): string {
  return `${span(f.times)} ${f.target}: ${f.what}. Fix: ${f.fix}.`;
}

/** Pure: rework notes from frame QA plus the judge's verdict on the layering candidates (`blocks` = 1-based numbers). */
export function qaRework(qa: Pick<FrameQa, "findings" | "candidates"> | null, blocks: number[] = [], o: { edit?: boolean; notSlideshow?: boolean } = {}): { hard: string[]; advisory: string[] } {
  if (!qa) return { hard: [], advisory: [] };
  const blocking = new Set(blocks.map((b) => qa.candidates[b - 1]?.finding).filter(Boolean));
  // A revision keeps the look the user chose: motion findings only ride along there.
  const soft = (f: QaFinding) => Boolean(o.edit && f.kind.startsWith("motion-"));
  // A weak handoff is a reason to repair the trajectory, not a slideshow.
  // Suppress only the aggregate pixel heuristic, never a specific frozen span.
  const findings = qa.findings.filter(f => !(o.notSlideshow && f.kind === "motion-low"));
  const hard = findings.filter((f) => (f.level === "hard" && !soft(f)) || blocking.has(f));
  const advisory = findings.filter((f) => f.level === "advisory" || (f.level === "hard" && soft(f)));
  return { hard: hard.slice(0, 8).map(findingLine), advisory: advisory.slice(0, 5).map(findingLine) };
}

/** Several compositions (deliverables) as one result: targets get the composition's name when there are 2+. */
export function mergeQa(list: { label: string; qa: FrameQa }[], maxCandidates = 4): Pick<FrameQa, "findings" | "candidates"> {
  const tag = (label: string, f: QaFinding): QaFinding => (list.length > 1 ? { ...f, target: `[${label}] ${f.target}` } : f);
  const findings: QaFinding[] = [], candidates: QaCandidate[] = [];
  for (const { label, qa } of list) {
    const map = new Map(qa.findings.map((f) => [f, tag(label, f)]));
    findings.push(...map.values());
    for (const c of qa.candidates) if (candidates.length < maxCandidates) candidates.push({ ...c, finding: map.get(c.finding) ?? tag(label, c.finding) });
  }
  return { findings, candidates };
}


/** Literal clock for canvas-heavy compositions. Never execute project code in the worker.
 * Dynamic schedules, reassignment and unfamiliar syntax use normal browser inspection. */
export function literalSoundClock(html:string): PlannedCue[] | null {
  const blocks = Array.from(html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi),m=>m[1]!).join('\n');
  if ((blocks.match(/\b__cues\b/g)??[]).length !== 1) return null;
  const literal = blocks.match(/(?:^|[;\n])\s*window\.__cues\s*=\s*(\[[^\[\]]{1,24000}\])\s*;/)?.[1];
  if (!literal) return null;
  try {
    const list=JSON.parse(literal.replace(/(\bt\s*:\s*)\.(\d+)/g, (_,key,digits)=>`${key}0.${digits}`).replace(/'([^'"\\\n]*)'/g,'"$1"').replace(/([{,]\s*)(t|name|sfx|kind)\s*:/g,'$1"$2":'));
    if (!Array.isArray(list) || !list.length || list.length>200 || !list.every(c=>c && Number.isFinite(c.t) && typeof (c.sfx??c.kind)==='string')) return null;
    return list.map(c=>({t:Math.round(c.t*100)/100,sfx:c.sfx??c.kind,...(typeof c.name==='string'?{name:c.name.slice(0,60)}:{})}));
  } catch { return null; }
}

/** The sound moments a composition lists itself (window.__cues or a #CUES JSON block), read from the loaded page. */
async function readCues(page: import("playwright").Page): Promise<PlannedCue[]> {
  return page.evaluate(() => {
      const w = window as unknown as { __cues?: unknown };
      let list: unknown = w.__cues;
      if (!list) { try { list = JSON.parse(document.getElementById("CUES")?.textContent || "null"); } catch { list = null; } }
      const arr = Array.isArray(list) ? list : (list as { cues?: unknown } | null)?.cues;
      // Explicit direction wins. Otherwise use the actual timeline, never a metronome or caption timestamps.
      if (!Array.isArray(arr) || !arr.length) {
        const timelines = (window as unknown as {__timelines?:Record<string,{labels?:Record<string,number>}>}).__timelines;
        const root=document.querySelector('[data-composition-id]');
        const labels=timelines?.[root?.getAttribute('data-composition-id') ?? '']?.labels;
        const named=Object.entries(labels ?? {}).filter(([key,t])=>Number.isFinite(t) && t>0 && /scene|cut|reveal|hero|button|card|lock|logo|tap|reply|swipe|typing|transition/i.test(key))
          .map(([name,t])=>({t,name:name.slice(0,60),sfx:'transition'}));
        if (named.length) return named.slice(0,200);
        // Unlabelled GSAP edits: follow the actual end of significant top-level moves.
        // Ignore text runs, invisible proxies, looping decoration and idle time.
        type Move = { targets():unknown[]; startTime():number; duration():number; repeat():number; vars:Record<string,unknown> };
        const timeline=timelines?.[root?.getAttribute('data-composition-id') ?? ''] as { getChildren?:(nested:boolean,tweens:boolean,timelines:boolean)=>Move[] } | undefined;
        const moves=timeline?.getChildren?.(false,true,false)?.slice(0,600).flatMap(move=>{
          const node=move.targets()[0];
          if (!(node instanceof Element) || move.repeat()!==0 || move.duration()>2.2 || !node.matches('img, video, section, .scene, [data-scene], [data-sound], [id], .card')) return [];
          if (node.closest('audio, [data-caption], .caption, .word, .letter') || !Object.keys(move.vars).some(key=>/^(?:x|y|xPercent|yPercent|scale|clipPath|rotation|autoAlpha)$/.test(key))) return [];
          const t=Math.round((move.startTime()+move.duration())*1000)/1000;
          if(t<.25)return [];
          const name=(node.getAttribute('data-sound') || node.id || node.getAttribute('class') || 'transition').slice(0,60);
          return [{t,name,sfx:'transition'}];
        });
        if (moves?.length) return moves.slice(0,200);
        return Array.from(document.querySelectorAll('[data-start]')).flatMap(el=>{
          const t=Number(el.getAttribute('data-start'));
          if (!(t>0 && Number.isFinite(t)) || el.matches('audio, [data-composition-id]') || !el.matches('video, img, section, [data-scene], .scene, [data-sound]')) return [];
          return [{t,name:(el.getAttribute('data-sound') || el.id || 'scene').slice(0,60),sfx:'transition'}];
        }).slice(0,200);
      }
      return Array.isArray(arr) ? arr.slice(0, 200).flatMap((c) => (c && typeof c.t === "number" ? [{ t: Math.round(c.t * 100) / 100, sfx: String(c.sfx ?? c.kind ?? "whoosh"), ...(c.name ? { name: String(c.name).slice(0, 60) } : {}) }] : [])) : [];
    }).catch(() => [] as PlannedCue[]);
}

/** Frame QA that never throws and gives up after `timeoutMs` (null = skipped). */
export async function frameQaSafe(compDir: string, opts: Parameters<typeof frameQa>[1] = {}): Promise<FrameQa | null> {
  const ms = opts.timeoutMs ?? 120_000;
  let timer: NodeJS.Timeout | undefined;
  const ac = new AbortController();
  const onAbort = () => ac.abort();
  opts.signal?.addEventListener("abort", onAbort, { once: true });
  try {
    return await Promise.race([
      frameQa(compDir, { ...opts, signal: ac.signal, timeoutMs: ms }),
      new Promise<null>((r) => { timer = setTimeout(() => { ac.abort(); r(null); }, ms + 5_000); }),
    ]);
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onAbort);
  }
}

/** What the vision judge reads for each layering candidate (1-based, same order as the images). */
export function candidateNotes(c: QaCandidate[]): string[] {
  return c.map((x, i) => `${i + 1}. at ${x.at}s: ${x.finding.what}`);
}

// ---------- browser ----------

const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".avif": "image/avif", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".otf": "font/otf", ".json": "application/json", ".mp4": "video/mp4", ".webm": "video/webm", ".wav": "audio/wav", ".mp3": "audio/mpeg" };
const IMG_EXT = /\.(jpe?g|png|webp|gif|avif)$/i;
const ORIGIN = "http://ozzy-qa.local";

function hyperframesRuntime(): string | null {
  try {
    const req = createRequire(import.meta.url);
    return join(dirname(req.resolve("hyperframes/package.json")), "dist", "hyperframe.runtime.iife.js");
  } catch {
    return null;
  }
}

/** Saliency focal point and size of every local image the composition references (keyed by URL path). */
async function imageMeta(html: string, roots: string[]): Promise<Record<string, ImgMeta>> {
  const refs = new Set<string>();
  for (const m of html.matchAll(/(?:src=["']|url\(["']?|"src"\s*:\s*")([^"')\s]+)/g)) if (IMG_EXT.test(m[1]!.split("?")[0]!) && !/^(https?:|data:)/.test(m[1]!)) refs.add(m[1]!.split("?")[0]!);
  const out: Record<string, ImgMeta> = {};
  // Brand pictures marked as graphics with words (./brand/photos/manifest.json); copies keep their file names.
  const marked = new Set<string>();
  for (const root of roots) for (const f of await wordsFiles(root).catch(() => new Set<string>())) marked.add(f);
  const list = [...refs].slice(0, 24);
  let nextIdx = 0;
  await Promise.all(
    Array.from({ length: Math.min(4, list.length) }, async () => {
      for (;;) {
        const i = nextIdx++;
        const ref = list[i];
        if (!ref) return;
        const p = decodeURIComponent(new URL(ref, `${ORIGIN}/`).pathname);
        for (const root of roots) {
          const f = normalize(join(root, p));
          if (!f.startsWith(root)) continue;
          const m = await loadImageMeta({ key: p, path: f, kind: "photo", width: 0, height: 0, hasFace: false, sourceUrl: "" } as unknown as BrandAsset, { includeUri: false, includeAlpha: false }).catch(() => null);
          if (m) {
            const words = marked.has(p.split("/").pop() ?? "") || /(^|\/)(content\/|ad-\d+\.)/i.test(p) || bakedText(m.textStats ?? null);
            out[p] = { w: m.width, h: m.height, focal: m.focal, ...(words ? { words: true } : {}) };
            break;
          }
        }
      }
    }),
  );
  return out;
}

// In-page measurement code, as a plain string (functions passed to page.evaluate pick up tsx/esbuild helpers).
const PAGE_JS = String.raw`(() => {
  let seq = 0;
  const all = [];
  const idOf = (el) => { if (!el.__fqa) { el.__fqa = ++seq; all[seq] = el; } return el.__fqa; };
  let cache = new Map();
  const alphaChain = (el) => {
    if (!el || el === document.documentElement) return 1;
    if (cache.has(el)) return cache.get(el);
    const cs = getComputedStyle(el);
    const v = cs.display === 'none' ? 0 : Number(cs.opacity) * alphaChain(el.parentElement);
    cache.set(el, v); return v;
  };
  const op = (el) => getComputedStyle(el).visibility !== 'visible' ? 0 : alphaChain(el);
  const R = (r) => [r.left, r.top, r.right, r.bottom];
  const area = (r) => Math.max(0, r[2] - r[0]) * Math.max(0, r[3] - r[1]);
  const inter = (a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
  const clsOf = (el) => (typeof el.className === 'string' ? el.className : (el.className && el.className.baseVal) || '').trim().split(/\s+/).filter((c) => c && !c.startsWith('__'));
  const sel = (el, depth = 0) => {
    if (el.id) return '#' + el.id;
    const tag = el.tagName.toLowerCase();
    const cls = clsOf(el).slice(0, 2);
    let s = tag + cls.map((c) => '.' + c).join('');
    if (tag === 'img' || tag === 'video') { const src = (el.getAttribute('src') || '').split('/').pop().split('?')[0]; if (src) s += '[src*="' + src.slice(0, 40) + '"]'; }
    else if (!cls.length && depth < 2 && el.parentElement && el.parentElement !== document.body) s = sel(el.parentElement, depth + 1) + ' > ' + s;
    return s;
  };
  const ownText = (el) => [...el.childNodes].some((n) => n.nodeType === 3 && /[\p{L}\p{N}]/u.test(n.textContent || ''));
  const clipInset = (el, r) => {
    const m = /^inset\(([^)]*)\)/.exec(getComputedStyle(el).clipPath || '');
    if (!m) return r;
    const v = m[1].split(' round ')[0].trim().split(/\s+/);
    const [t, ri, b, l] = [v[0], v[1] ?? v[0], v[2] ?? v[0], v[3] ?? v[1] ?? v[0]];
    const px = (s, len) => s && s.endsWith('%') ? len * parseFloat(s) / 100 : parseFloat(s) || 0;
    const w = r[2] - r[0], h = r[3] - r[1];
    return [r[0] + px(l, w), r[1] + px(t, h), r[2] - px(ri, w), r[3] - px(b, h)];
  };
  const srcKey = (u) => { try { return decodeURIComponent(new URL(u, location.href).pathname); } catch { return null; } };
  const kw = { left: '0%', top: '0%', center: '50%', right: '100%', bottom: '100%' };
  const posOf = (pos, freeX, freeY) => {
    const p = (pos || '50% 50%').trim().split(/\s+/).map((x) => kw[x] || x);
    const one = (v, free) => v == null ? free * 0.5 : v.endsWith('%') ? free * parseFloat(v) / 100 : parseFloat(v) || 0;
    return [one(p[0], freeX), one(p[1] ?? '50%', freeY)];
  };
  const geom = (el, META) => {
    const cs = getComputedStyle(el);
    let nw, nh, fit, pos, key, bg = false;
    if (el.tagName === 'IMG') { nw = el.naturalWidth; nh = el.naturalHeight; fit = cs.objectFit; pos = cs.objectPosition; key = srcKey(el.currentSrc || el.src); }
    else if (el.tagName === 'VIDEO') { nw = el.videoWidth; nh = el.videoHeight; fit = cs.objectFit; pos = cs.objectPosition; key = srcKey(el.currentSrc || el.src); }
    else {
      const m = /url\(["']?([^"')]+)["']?\)/.exec(cs.backgroundImage);
      if (!m || m[1].startsWith('data:')) return null;
      key = srcKey(m[1]); const mm = META[key]; if (!mm) return null;
      nw = mm.w; nh = mm.h; fit = cs.backgroundSize.split(',')[0].trim(); pos = cs.backgroundPosition.split(',')[0]; bg = true;
    }
    if (!nw || !nh) return null;
    const r = el.getBoundingClientRect();
    const bw = el.offsetWidth || r.width, bh = el.offsetHeight || r.height;
    if (!bw || !bh) return null;
    const sx = r.width / bw, sy = r.height / bh;
    let s, cover = false;
    if (fit === 'cover') { s = Math.max(bw / nw, bh / nh); cover = true; }
    else if (fit === 'contain') s = Math.min(bw / nw, bh / nh);
    else if (fit === 'scale-down') s = Math.min(1, bw / nw, bh / nh);
    else if (fit === 'none' || (bg && /^auto/.test(fit))) s = 1;
    else if (bg) { const p0 = fit.split(/\s+/)[0]; s = p0.endsWith('%') ? bw * parseFloat(p0) / 100 / nw : p0.endsWith('px') ? parseFloat(p0) / nw : NaN; if (!(s > 0)) return null; }
    else s = Math.max(bw / nw, bh / nh);
    const [ox, oy] = posOf(pos, bw - nw * s, bh - nh * s);
    const win = cover ? [-ox / s / nw, -oy / s / nh, bw / s / nw, bh / s / nh] : [0, 0, 1, 1];
    // source point (0..1) -> screen
    const toScreen = (fx, fy) => [r.left + (ox + fx * nw * s) * sx, r.top + (oy + fy * nh * s) * sy];
    return { key, nw, nh, bw, bh, s, sx, sy, up: s * Math.max(sx, sy), cover, win, toScreen };
  };
  const alphaCanvas = new Map();
  const imgAlpha = (img, x, y, META) => {
    const key = srcKey(img.currentSrc || img.src) || '';
    if (/\.(jpe?g)$/i.test(key)) return 1;
    const g = geom(img, META); if (!g) return 1;
    let c = alphaCanvas.get(key);
    if (c === undefined) {
      try { const cv = document.createElement('canvas'); cv.width = 64; cv.height = 64; const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(img, 0, 0, 64, 64); c = cx.getImageData(0, 0, 64, 64).data; } catch { c = null; }
      alphaCanvas.set(key, c);
    }
    if (!c) return 1;
    const [x0, y0] = g.toScreen(0, 0), [x1, y1] = g.toScreen(1, 1);
    const fx = (x - x0) / (x1 - x0), fy = (y - y0) / (y1 - y0);
    if (fx < 0 || fx >= 1 || fy < 0 || fy >= 1) return 0;
    return c[(Math.floor(fy * 64) * 64 + Math.floor(fx * 64)) * 4 + 3] / 255;
  };
  const paintAlpha = (c, x, y, META) => {
    const o = op(c); if (o < 0.05) return 0;
    if (c instanceof SVGElement) return /^(svg|g|defs|clipPath|mask|linearGradient|radialGradient|stop|filter|title|desc|symbol|use)$/i.test(c.tagName) ? 0 : o;
    if (c.tagName === 'IMG') return o * imgAlpha(c, x, y, META);
    if (c.tagName === 'VIDEO' || c.tagName === 'CANVAS') return o;
    const cs = getComputedStyle(c);
    if (/url\(/.test(cs.backgroundImage) && !/url\(["']?data:/.test(cs.backgroundImage)) return o;
    const m = /rgba?\(([^)]+)\)/.exec(cs.backgroundColor);
    if (!m) return 0;
    const p = m[1].split(/[\s,\/]+/).filter(Boolean);
    return o * (p.length >= 4 ? parseFloat(p[3]) : 1);
  };
  const grid = (r, nx, ny) => { const pts = []; for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) pts.push([r[0] + (i + 0.5) * (r[2] - r[0]) / nx, r[1] + (j + 0.5) * (r[3] - r[1]) / ny]); return pts; };
  const ownerSel = (c) => { if (c instanceof SVGElement) { const svg = c.ownerSVGElement || c; return sel(svg.parentElement && !svg.id && !clsOf(svg).length && svg.parentElement !== document.body ? svg.parentElement : svg); } return sel(c); };

  const cpChain = (el) => { let s = ''; for (let a = el; a && a !== document.body; a = a.parentElement) { const cs = getComputedStyle(a); if (cs.clipPath && cs.clipPath !== 'none') s += cs.clipPath + ';'; const mk = cs.maskImage || cs.webkitMaskImage; if (mk && mk !== 'none') s += (cs.maskPosition || '') + (cs.maskSize || '') + ';'; } return s; };
  window.__fqaFootage = () => { cache = new Map(); const W = window.innerWidth, H = window.innerHeight; let a = 0; for (const v of document.querySelectorAll('video')) { if (op(v) < 0.3) continue; a += area(inter(R(v.getBoundingClientRect()), [0, 0, W, H])); } return Math.min(1, a / (W * H)); };
  window.__fqaOps = (ids) => ids.map((id) => { cache = new Map(); const el = all[id]; return el ? op(el) : 0; });
  window.__fqaOutline = (r) => { const d = document.createElement('div'); d.id = '__fqa_box'; d.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;border:6px dashed #ff00ff;left:' + (r[0] - 6) + 'px;top:' + (r[1] - 6) + 'px;width:' + (r[2] - r[0] + 12) + 'px;height:' + (r[3] - r[1] + 12) + 'px'; document.body.appendChild(d); };
  window.__fqaUnoutline = () => document.getElementById('__fqa_box')?.remove();
  window.__fqaCollect = (META) => {
    cache = new Map();
    const W = window.innerWidth, H = window.innerHeight, F = [0, 0, W, H], FA = W * H;
    const margin = Math.round(0.02 * Math.min(W, H));
    const els = [], texts = [], covers = [], media = [], decor = [];
    // text: elements that own visible text nodes
    const byEl = new Map();
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const el = n.parentElement;
      if (!el || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TITLE)$/.test(el.tagName) || el.closest('svg') || !/[\p{L}\p{N}]/u.test(n.textContent || '')) continue;
      const l = byEl.get(el) || []; l.push(n); byEl.set(el, l);
    }
    const rg = document.createRange();
    for (const [el, nodes] of byEl) {
      const o = op(el); if (o <= 0.1) continue;
      let ink = null;
      for (const n of nodes) { rg.selectNodeContents(n); for (const q of rg.getClientRects()) { if (!q.width || !q.height) continue; const p = q.height * 0.15; const b = [q.left, q.top + p, q.right, q.bottom - p]; ink = ink ? [Math.min(ink[0], b[0]), Math.min(ink[1], b[1]), Math.max(ink[2], b[2]), Math.max(ink[3], b[3])] : b; } }
      if (!ink) continue;
      // An inset mask can park lettering inside the frame for several seconds
      // before revealing it. Test overflow only once it can actually be seen.
      let masked = false;
      for (let a = el; a && a !== document.body; a = a.parentElement) {
        if (!getComputedStyle(a).clipPath.startsWith('inset(')) continue;
        // clip-path is defined in local CSS pixels, not the transformed viewport.
        // Only a fully closed inset is certain to hide all descendants.
        if (a.offsetWidth && a.offsetHeight && !area(clipInset(a, [0, 0, a.offsetWidth, a.offsetHeight]))) { masked = true; break; }
      }
      if (masked) continue;
      const vis = area(inter(ink, F)) / Math.max(1, area(ink));
      if (vis <= 0.02) continue;
      const er = el.getBoundingClientRect();
      const px = Math.round(parseFloat(getComputedStyle(el).fontSize) * (el.offsetHeight > 0 ? er.height / el.offsetHeight : 1));
      const text = nodes.map((n) => n.textContent).join(' ').replace(/\s+/g, ' ').trim().slice(0, 40);
      const s = sel(el);
      els.push({ id: idOf(el), k: 't', sel: '"' + text.slice(0, 24) + '"', r: ink, op: px >= 20 ? o : Math.min(o, 0.49), cp: cpChain(el) });
      // 1. frame edge, then overflow:hidden boxes
      const over = { left: -ink[0], top: -ink[1], right: ink[2] - W, bottom: ink[3] - H };
      const worst = Object.entries(over).sort((a, b) => b[1] - a[1])[0];
      let clipped = false;
      if (worst[1] > 4) { texts.push({ sel: s, text, px, issue: 'frame', side: worst[0] }); clipped = true; }
      for (let a = el.parentElement; !clipped && a && a !== document.body && a !== document.documentElement && !a.hasAttribute('data-composition-id'); a = a.parentElement) {
        const cs = getComputedStyle(a);
        const hx = /hidden|clip/.test(cs.overflowX), hy = /hidden|clip/.test(cs.overflowY);
        if (!hx && !hy) continue;
        const ar = a.getBoundingClientRect();
        if (ar.left <= 0 && ar.top <= 0 && ar.right >= W && ar.bottom >= H) continue;
        const inside = area(inter(ink, R(ar))) / Math.max(1, area(ink));
        if (inside <= 0.02) { clipped = true; break; }
        const o2 = { left: hx ? ar.left - ink[0] : 0, right: hx ? ink[2] - ar.right : 0, top: hy ? ar.top - ink[1] : 0, bottom: hy ? ink[3] - ar.bottom : 0 };
        const w2 = Object.entries(o2).sort((x, y) => y[1] - x[1])[0];
        if (w2[1] > 4) { texts.push({ sel: s, text, px, issue: 'clip', side: w2[0], by: sel(a) }); clipped = true; }
      }
      if (!clipped && Math.min(ink[0], ink[1], W - ink[2], H - ink[3]) < margin) texts.push({ sel: s, text, px, issue: 'margin', side: Object.entries({ left: ink[0], top: ink[1], right: W - ink[2], bottom: H - ink[3] }).sort((a, b) => a[1] - b[1])[0][0] });
      // 2. covered by something painted later
      const vr = inter(ink, F);
      let n = 0, cov = 0, opq = 0; const by = new Map();
      for (const [x, y] of grid(vr, 8, 3)) {
        const stack = document.elementsFromPoint(x, y);
        const i = stack.findIndex((e) => e === el || el.contains(e));
        if (i < 0) continue;
        n++;
        let a = 0, who = null;
        for (let k = 0; k < i; k++) { const c = stack[k]; if (c.contains(el)) continue; const pa = paintAlpha(c, x, y, META); if (pa > a) { a = pa; who = c; } }
        if (a >= 0.5) { cov++; const w = ownerSel(who); by.set(w, (by.get(w) || 0) + 1); }
        if (a >= 0.85) opq++;
      }
      if (n && cov / n > 0.1) covers.push({ sel: s, text, px, share: cov / n, opaque: opq / n, by: [...by].sort((a, b) => b[1] - a[1])[0][0] });
    }
    // pictures: img, video, CSS background images
    const pics = [...document.querySelectorAll('img, video')];
    for (const el of document.body.querySelectorAll('*')) { if (el.tagName !== 'IMG' && el.tagName !== 'VIDEO' && !(el instanceof SVGElement) && /url\(/.test(getComputedStyle(el).backgroundImage)) pics.push(el); }
    for (const el of pics) {
      const o = op(el); if (o < 0.3) continue;
      const r = clipInset(el, R(el.getBoundingClientRect()));
      const vis = inter(r, F);
      if (area(vis) < 0.02 * FA) continue;
      const g = geom(el, META);
      const g0 = g && META[g.key];
      els.push(Object.assign({ id: idOf(el), k: 'm', sel: sel(el), r, op: o, cp: cpChain(el) }, g0 && g0.words ? { w: 1 } : {}));
      if (!g) continue;
      const m = META[g.key] || null;
      const f = m && m.focal;
      const w = g.win, mg = 0.03;
      const focalOut = !!(g.cover && f && (f.x < w[0] - mg || f.x > w[0] + w[2] + mg || f.y < w[1] - mg || f.y > w[1] + w[3] + mg));
      media.push({ sel: sel(el), key: g.key, up: Math.round(g.up * 100) / 100, loss: g.cover ? Math.round((1 - Math.min(1, w[2]) * Math.min(1, w[3])) * 100) / 100 : 0, cover: g.cover, focalOut, bw: Math.round(g.bw), bh: Math.round(g.bh), nw: g.nw, nh: g.nh, words: !!(m && m.words) });
      // 3. decoration over the subject (focal point area)
      if (!f || focalOut) continue;
      const [cx, cy] = g.toScreen(f.x, f.y);
      const hw = 0.15 * (vis[2] - vis[0]), hh = 0.12 * (vis[3] - vis[1]);
      const sub = inter([cx - hw, cy - hh, cx + hw, cy + hh], vis);
      if (area(sub) <= 0) continue;
      const bg = area(vis) > 0.85 * FA;
      const found = new Map();
      for (const [x, y] of grid(sub, 6, 6)) {
        const stack = document.elementsFromPoint(x, y);
        const i = stack.indexOf(el);
        if (i < 0) continue;
        for (let k = 0; k < i; k++) {
          const c = stack[k];
          if (c.contains(el) || el.contains(c) || ownText(c) || c.id === '__fqa_box') continue;
          const shape = c instanceof SVGElement;
          if (bg && !shape) continue;
          const cr = R(c.getBoundingClientRect());
          if (area(cr) > 0.7 * FA || paintAlpha(c, x, y, META) < 0.3) continue;
          const key = ownerSel(c);
          const share = area(inter(cr, sub)) / area(sub);
          const prev = found.get(key);
          if (!prev || share > prev.share) found.set(key, { share, r: cr, pic: c.tagName === 'IMG' || c.tagName === 'VIDEO' || /url\(/.test(getComputedStyle(c).backgroundImage) });
        }
      }
      for (const [decoSel, v] of found) if (v.share >= ${QA.decorShare}) decor.push({ mediaSel: sel(el), decoSel, share: Math.round(v.share * 100) / 100, r: v.r, pic: v.pic });
    }
    const joints = [], overhang = [];
    let geometryBudget=512;
    for (const el of Array.from(document.querySelectorAll('svg [data-oz-joint]')).slice(0,64)) {
      const raw = el.getAttribute('data-oz-joint');
      if (!raw || raw.length > 200 || !(el instanceof SVGGraphicsElement) || op(el) < 0.05) continue;
      try {
        const [id,x,y] = JSON.parse(raw);
        const support = document.getElementById(id);
        if (support !== el.parentElement || !(support instanceof SVGGraphicsElement) || !Number.isFinite(x) || !Number.isFinite(y)) continue;
        const childMatrix = el.getScreenCTM(), parentMatrix = support.getScreenCTM();
        if (!childMatrix || !parentMatrix) continue;
        const pin = new DOMPoint(x,y);
        const a = pin.matrixTransform(childMatrix), b = pin.matrixTransform(parentMatrix);
        const gap = Math.hypot(a.x-b.x,a.y-b.y);
        if (b.x>=0 && b.x<=W && b.y>=0 && b.y<=H && !el.closest('[data-oz-allow-crop], [clip-path], [mask]')) {
          const bounds = el.getBoundingClientRect();
          const edges = {top:-bounds.top, bottom:bounds.bottom-H, left:-bounds.left, right:bounds.right-W};
          if (Object.values(edges).some(d => d>2)) {
            // A rotated group rectangle includes empty corners. Only report an edge
            // crossed by actual SVG geometry. Bound the extra work per sample.
            const shapeEdges = {top:0,bottom:0,left:0,right:0};
            const shapes = el instanceof SVGGeometryElement ? [el] : el.querySelectorAll('path,rect,ellipse,circle,line,polygon,polyline');
            for (const shape of shapes) {
              if (geometryBudget<=0) break;
              if (shape.closest('defs, clipPath, mask, [clip-path], [mask], [data-oz-allow-crop]') || op(shape)<0.05) continue;
              const rect=shape.getBoundingClientRect();
              if (rect.left>=0 && rect.top>=0 && rect.right<=W && rect.bottom<=H) continue;
              const length=shape.getTotalLength(), matrix=shape.getScreenCTM();
              if (!matrix || !length) continue;
              const steps=Math.min(32,Math.max(4,Math.ceil(length/20)));
              geometryBudget-=steps+1;
              for (let i=0; i<=steps; i++) {
                const point=shape.getPointAtLength(i*length/steps).matrixTransform(matrix);
                shapeEdges.left=Math.max(shapeEdges.left,-point.x);
                shapeEdges.right=Math.max(shapeEdges.right,point.x-W);
                shapeEdges.top=Math.max(shapeEdges.top,-point.y);
                shapeEdges.bottom=Math.max(shapeEdges.bottom,point.y-H);
              }
            }
            for (const [side,px] of Object.entries(shapeEdges)) {
              if (px>2 && Number.isFinite(px)) overhang.push({part:sel(el),side,px});
            }
          }
        }
        if (Number.isFinite(gap) && gap > 2) joints.push({part:sel(el),support:sel(support),gap});
      } catch { /* Malformed optional metadata is not evidence of drift. */ }
    }
    return { els, texts, covers, media, decor, joints, overhang };
  };
})();`;

/** Frame QA of a composition folder (index.html). Null when it can't be measured (no browser, no runtime, broken page). */
export async function frameQa(compDir: string, opts: { projectDir?: string; signal?: AbortSignal; timeoutMs?: number; step?: number; sequence?: boolean; maxCandidates?: number; /** only load it and read its cue list */ cuesOnly?: boolean; /** stricter motion bar (PROMO_MOTION for photo promos) */ motionBar?: { medianLow: number; medianHard: number } } = {}): Promise<FrameQa | null> {
  const t0 = Date.now();
  const html = await readFile(join(compDir, "index.html"), "utf8").catch(() => null);
  const runtimeFile = hyperframesRuntime();
  if (!html || !runtimeFile) return null;
  const num = (k: string) => Number(new RegExp(`data-${k}="([\\d.]+)"`).exec(html)?.[1] ?? 0);
  const width = num("width") || 1080, height = num("height") || 1920, duration = num("duration");
  if (!(duration > 0)) return null;
  const literal=opts.cuesOnly ? literalSoundClock(html) : null;
  if (literal) return {width,height,duration,samples:0,boundaries:[],findings:[],candidates:[],motion:null,cues:literal,ms:Date.now()-t0};
  const runtime = await readFile(runtimeFile, "utf8").catch(() => null);
  if (!runtime) return null;
  const roots = [resolve(compDir), resolve(opts.projectDir ?? compDir)];
  const meta = await imageMeta(html, roots);
  let chromium: typeof import("playwright").chromium;
  try { ({ chromium } = await import("playwright")); } catch { return null; }
  if (opts.signal?.aborted) return null;
  const browser = await chromium.launch({ args: ["--force-color-profile=srgb", "--disable-dev-shm-usage"] }).catch(() => null);
  if (!browser) return null;
  const timeoutMs = opts.timeoutMs ?? 120_000;
  const kill = () => void browser.close().catch(() => undefined);
  const timer = setTimeout(kill, timeoutMs);
  opts.signal?.addEventListener("abort", kill, { once: true });
  if (opts.signal?.aborted) kill();
  try {
    const page = await browser.newPage({ viewport: { width, height } });
    const gsap = gsapPath();
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      // A CDN GSAP is served from the engine's own copy (offline, and the same version family the renderer uses).
      if (url.origin !== ORIGIN) {
        const name = /\/gsap(?:@[^/]+)?\/dist\/([\w.-]+\.js)$/.exec(url.pathname)?.[1];
        const body = name && gsap ? await readFile(join(dirname(gsap), name)).catch(() => null) : null;
        return body ? route.fulfill({ body, contentType: "text/javascript" }) : route.continue();
      }
      const p = decodeURIComponent(url.pathname);
      if (p === "/") return route.fulfill({ body: html.replace(/<\/body>/i, () => `<style>*{pointer-events:auto!important}</style><script>${runtime}</script><script>${PAGE_JS}</script></body>`), contentType: "text/html" });
      for (const root of roots) {
        const f = normalize(join(root, p));
        if (!f.startsWith(root)) continue;
        const body = await readFile(f).catch(() => null);
        if (body) return route.fulfill({ body, contentType: TYPES[extname(f).toLowerCase()] ?? "application/octet-stream" });
      }
      return route.fulfill({ status: 404, body: "" });
    });
    await page.goto(`${ORIGIN}/`, { waitUntil: opts.cuesOnly ? 'domcontentloaded' : 'load', timeout: 45_000 });
    // The picture clock can already be present while a heavy canvas, fonts or audio are loading.
    if (opts.cuesOnly) {
      const explicit = await page.evaluate(() => Array.isArray((window as unknown as {__cues?:unknown}).__cues) || !!document.getElementById('CUES'));
      if (explicit) return { width, height, duration, samples: 0, boundaries: [], findings: [], candidates: [], motion: null, cues: await readCues(page), ms: Date.now() - t0 };
    }
    await page.waitForFunction(() => (window as unknown as { __playerReady?: boolean }).__playerReady === true, null, { timeout: 15_000 });
    await page.evaluate(() => document.fonts?.ready);
    if (opts.cuesOnly) return { width, height, duration, samples: 0, boundaries: [], findings: [], candidates: [], motion: null, cues: await readCues(page), ms: Date.now() - t0 };
    const seek = (t: number) => page.evaluate((s) => (window as unknown as { __player: { renderSeek(t: number): void } }).__player.renderSeek(s), t);
    const collect = async (t: number, dense: boolean): Promise<QaSample> => {
      await seek(t);
      const r = await page.evaluate((m) => (window as unknown as { __fqaCollect(m: unknown): Omit<QaSample, "t" | "dense"> }).__fqaCollect(m), meta);
      return { t: r2(t), dense, ...r };
    };
    const step = opts.step ?? QA.step;
    const dense: QaSample[] = [];
    // Rule 7: a small RGB thumbnail of every dense sample (plus how much of the frame is playing footage).
    const gw = Math.max(8, Math.round(width / MOTION.cell)), gh = Math.max(8, Math.round(height / MOTION.cell));
    const frames: MotionFrame[] = [];
    // Double the sampling rate for short gestures. Reuse existing shots on longer cuts.
    const tiles: { jpeg: Buffer; t: number }[] = [];
    const stride = Math.max(1, Math.ceil(duration / step / 64));
    const addTile = async (t: number, img: ReturnType<typeof sharp> | null, shot: Buffer | null) => {
      if ((!img && !shot) || tiles.length >= 64) return;
      const src = img ? img.clone() : sharp(shot!);
      const jpeg = await src.resize(240, 240, { fit: "inside" }).jpeg().toBuffer().catch(() => null);
      if (jpeg) tiles.push({ jpeg, t: Math.round(t * 1000) / 1000 });
    };
    for (let t = 0; t < duration - 0.05; t += step) {
      dense.push(await collect(t, true));
      const shot = await page.screenshot({ type: "jpeg", quality: 70 }).catch(() => null);
      const base = shot ? sharp(shot) : null;
      const px = base ? await base.clone().removeAlpha().resize(gw, gh, { fit: "fill" }).raw().toBuffer().catch(() => null) : null;
      const footage = await page.evaluate(() => (window as unknown as { __fqaFootage(): number }).__fqaFootage()).catch(() => 0);
      if (px) frames.push({ t: r2(t), px: new Uint8Array(px), ch: 3, footage: footage >= MOTION.footage });
      if (opts.sequence && (dense.length - 1) % stride === 0) {
        await addTile(t, base, shot);
        if (duration <= 32 * step && t + step / 2 < duration - 0.02) {
          await seek(t + step / 2);
          await addTile(t + step / 2, null, await page.screenshot({ type: "jpeg", quality: 70 }).catch(() => null));
        }
      }
    }
    const sequence = await actionSequence(tiles).catch(() => null);
    const motion = frames.length === dense.length ? motionStats(frames, duration) : null;
    // Sound moments the composition lists itself (window.__cues or a #CUES JSON block), for the sound check.
    const cues = await readCues(page);
    // Scene changes: find each one's first frame (1/60 s), measure it and the frame before.
    const extra: QaSample[] = [];
    const found: QaFinding[] = [];
    const fps = 30;
    const firsts: number[] = [];
    const windows: [number, number][] = [];
    const opsAt = async (t: number, ids: number[]) => { await seek(t); return page.evaluate((i) => (window as unknown as { __fqaOps(i: number[]): number[] }).__fqaOps(i), ids); };
    for (const b of boundaries(dense)) {
      // Already partly in at tA: this change was found from an earlier sample.
      if ((await opsAt(b.tA, b.incoming)).some((o) => o > 0.1)) continue;
      let lo = b.tA, hi = b.tB;
      while (hi - lo > 1 / 60) {
        const mid = (lo + hi) / 2;
        if ((await opsAt(mid, b.incoming)).some((o) => o > 0.1)) hi = mid; else lo = mid;
      }
      const f0 = Math.min(b.tB, Math.ceil(hi * fps - 1e-6) / fps);
      if (firsts.some((x) => Math.abs(x - f0) < 0.1)) continue;
      firsts.push(f0);
      windows.push([b.tA, b.tB]);
      const first = await collect(f0, false);
      extra.push(first, await collect(Math.max(0, f0 - 1 / fps), false));
      const settled = dense.find((s) => s.t >= f0 + 0.5) ?? dense.find((s) => s.t >= b.tB) ?? dense[dense.length - 1]!;
      const f = dirtyBoundary(first, settled, b.incoming, b.outgoing, { width, height });
      if (f) found.push(f);
    }
    const findings = [...motionFindings(motion, opts.motionBar ?? MOTION), ...found, ...sampleFindings([...dense, ...extra].sort((a, b) => a.t - b.t), { width, height }, meta, windows)];
    // Layering candidates for the vision judge: one full frame each with the element outlined.
    const candidates: QaCandidate[] = [];
    for (const f of findings.filter((x) => x.level === "candidate").slice(0, opts.maxCandidates ?? 3)) {
      const s = dense.filter((d) => f.times.includes(d.t)).flatMap((d) => d.decor.filter((x) => x.decoSel === f.target).map((x) => ({ t: d.t, x })));
      const best = s.sort((a, b) => b.x.share - a.x.share)[0];
      if (!best) continue;
      await seek(best.t);
      await page.evaluate((r) => (window as unknown as { __fqaOutline(r: number[]): void }).__fqaOutline(r), best.x.r);
      const jpeg = await page.screenshot({ type: "jpeg", quality: 60 });
      await page.evaluate(() => (window as unknown as { __fqaUnoutline(): void }).__fqaUnoutline());
      candidates.push({ finding: f, at: best.t, jpeg });
    }
    return { ...(sequence ? { sequence } : {}), width, height, duration, samples: dense.length + extra.length, boundaries: firsts.map(r2), findings, candidates, motion, cues, ms: Date.now() - t0 };
  } catch (e) {
    if (process.env.STUDIO_DEBUG) console.error("frame-qa", e);
    return null;
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", kill);
    await browser.close().catch(() => undefined);
  }
}
