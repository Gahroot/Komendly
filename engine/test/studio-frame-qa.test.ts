// Frame QA on small hand-made compositions in a real headless Chromium (the engine's Playwright build).
// Locally: export PLAYWRIGHT_BROWSERS_PATH to a folder holding the engine's chromium_headless_shell revision; without a
// launchable browser the browser tests are skipped with a message (the pure tests always run).
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { candidatePrompt, needsReworkWithQa, reworkPrompt, TASTE_SYSTEM } from "../src/studio/creative";
import { reworkBudgetMs } from "../src/studio/turn";
import { boundaries, dirtyBoundary, type FrameQa, frameChange, frameQa, MOTION, motionFindings, motionStats, motionSummary, persists, qaRework, type QaSample } from "../src/studio/frame-qa";

const { chromium } = await import("playwright");
const browserOk = await chromium.launch().then((b) => b.close().then(() => true)).catch(() => false);
if (!browserOk) console.warn("studio-frame-qa: no launchable Chromium for this Playwright (set PLAYWRIGHT_BROWSERS_PATH to a folder with its chromium_headless_shell build); skipping the browser tests");

let dir = "";
const comp = async (name: string, body: string, script = "", css = "", duration = 3) => {
  const d = join(dir, name);
  await mkdir(d, { recursive: true });
  for (const f of ["photo.jpg", "small.jpg", "wide.jpg", "cutout.png", "flyer.png"]) await writeFile(join(d, f), images[f]!);
  await writeFile(join(d, "index.html"), `<!doctype html><html><head><meta charset="utf-8"><script src="https://cdn.jsdelivr.net/npm/gsap@3.14.2/dist/gsap.min.js"></script><style>html,body{margin:0;width:1080px;height:1920px;overflow:hidden;background:#123}#root{position:relative;width:1080px;height:1920px;overflow:hidden;font-family:Arial,sans-serif;color:#fff}.abs{position:absolute}h1{margin:0;font-size:150px;line-height:1}${css}</style></head><body><div id="root" data-composition-id="main" data-start="0" data-width="1080" data-height="1920" data-duration="${duration}">${body}</div><script>const tl=gsap.timeline({paused:true});tl.to({},{duration:${duration}},0);${script}window.__timelines=window.__timelines||{};window.__timelines.main=tl;</script></body></html>`);
  return d;
};
const images: Record<string, Buffer> = {};
const hard = (r: FrameQa | null) => (r?.findings ?? []).filter((f) => f.level === "hard");
// The layout tests use deliberately still compositions: leave the motion-density findings (rule 7) out of them.
const layout = (r: FrameQa | null) => (r?.findings ?? []).filter((f) => !f.kind.startsWith("motion-"));
const layoutHard = (r: FrameQa | null) => layout(r).filter((f) => f.level === "hard");

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "frame-qa-"));
  // A photo with a detailed subject in the middle (saliency focal near the centre) on a calm background.
  let seed = 7;
  const noise = Buffer.from(Array.from({ length: 500 * 500 * 3 }, () => ((seed = (seed * 1103515245 + 12345) % 2147483648) >> 16) & 255));
  const subject = await sharp(noise, { raw: { width: 500, height: 500, channels: 3 } }).png().toBuffer();
  images["photo.jpg"] = await sharp({ create: { width: 1600, height: 1600, channels: 3, background: "#6a7f8f" } }).composite([{ input: subject, left: 550, top: 550 }]).jpeg().toBuffer();
  images["small.jpg"] = await sharp({ create: { width: 300, height: 300, channels: 3, background: "#808080" } }).composite([{ input: await sharp(subject).resize(120, 120).toBuffer(), left: 90, top: 90 }]).jpeg().toBuffer();
  // A wide picture whose subject sits at the far left.
  images["wide.jpg"] = await sharp({ create: { width: 1600, height: 400, channels: 3, background: "#555555" } }).composite([{ input: await sharp(subject).resize(260, 260).toBuffer(), left: 60, top: 70 }]).jpeg().toBuffer();
  // A cut-out (a round "head" on transparency), as for text tucked behind a subject.
  // A flyer: white page with big words on it (a designed graphic, not a photo).
  images["flyer.png"] = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="#ffffff"/><text x="60" y="220" font-family="Arial" font-weight="700" font-size="150" fill="#0a1f44">The best carpet</text><text x="60" y="420" font-family="Arial" font-weight="700" font-size="150" fill="#0a1f44">cleaning method</text><text x="60" y="640" font-family="Arial" font-weight="700" font-size="170" fill="#2f6b2a">CLEANERS</text></svg>`)).png().toBuffer();
  images["cutout.png"] = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><circle cx="200" cy="200" r="120" fill="#e0b090"/></svg>`)).png().toBuffer();
});
afterAll(async () => { if (dir && !process.env.FQA_KEEP) await rm(dir, { recursive: true, force: true }); });

describe("frame QA: pure rules", () => {
  it("persistence needs 2+ samples over 0.2 s", () => {
    expect(persists([1])).toBe(false);
    expect(persists([1, 1.03])).toBe(false);
    expect(persists([1, 1.25])).toBe(true);
    // two blips at different moments (a word sliding past the edge in two wipes) are not one lasting defect
    expect(persists([2.6, 2.63, 5.5])).toBe(false);
    expect(persists([2.6, 2.63, 5.5, 5.75])).toBe(true);
  });
  const el = (id: number, r: [number, number, number, number], op = 1) => ({ id, k: "t" as const, sel: `#e${id}`, r, op });
  const s = (t: number, els: ReturnType<typeof el>[]): QaSample => ({ t, dense: true, els, texts: [], covers: [], media: [], decor: [] });
  it("finds a scene change and judges its first frame", () => {
    const a = s(1.75, [el(1, [100, 100, 900, 300]), el(2, [0, 0, 1080, 1000])]);
    const b = s(2, [el(3, [100, 150, 900, 350]), el(4, [100, 800, 900, 900])]);
    const bs = boundaries([a, b]);
    expect(bs).toEqual([{ tA: 1.75, tB: 2, incoming: [3, 4], outgoing: [1, 2] }]);
    // A slow crossfade still reads as one change, found within ~0.75 s.
    expect(boundaries([{ ...a, t: 1 }, { ...a, t: 1.25 }, { ...a, t: 1.5 }, { ...b, t: 1.75 }])[0]).toMatchObject({ tA: 1, tB: 1.75 });
    const dirty = s(1.83, [el(1, [100, 100, 900, 300], 0.8), el(2, [0, 0, 1080, 1000], 0.8), el(3, [100, 150, 900, 350]), el(4, [100, 800, 900, 900], 0)]);
    expect(dirtyBoundary(dirty, b, [3, 4], [1, 2], { width: 1080, height: 1920 })?.level).toBe("hard");
    const entering = s(1.83, [el(1, [100, 100, 900, 300], 0.8), el(3, [100, 230, 900, 430], 0.2)]);
    expect(dirtyBoundary(entering, b, [3, 4], [1, 2], { width: 1080, height: 1920 })).toBeNull();
    const cut = s(1.83, [el(3, [100, 150, 900, 350])]);
    expect(dirtyBoundary(cut, b, [3, 4], [1, 2], { width: 1080, height: 1920 })).toBeNull();
  });
  it("candidates rework only when the judge says they block; advisories never force", () => {
    const f = (level: "hard" | "advisory" | "candidate", target: string) => ({ kind: "text-cut" as const, level, target, times: [1], what: "w", fix: "f" });
    const qa = { findings: [f("candidate", "a"), f("advisory", "b"), f("candidate", "c")], candidates: [{ finding: f("candidate", "x"), at: 1, jpeg: Buffer.alloc(0) }] };
    qa.candidates[0]!.finding = qa.findings[0]!;
    expect(qaRework(qa, []).hard).toEqual([]);
    expect(qaRework(qa, []).advisory).toHaveLength(1);
    expect(qaRework(qa, [1]).hard[0]).toContain("1s a: w. Fix: f.");
  });
  it("hard frame findings force a rework and land in the notes; advisories only ride along", () => {
    const t = { score: 9, templated: false, broken: [], notes: [], requestDone: true, missed: "" };
    expect(needsReworkWithQa(t, { hard: [], advisory: ["x"] })).toBe(false);
    expect(needsReworkWithQa(t, { hard: ["1s \"AMAZING\": cut off"], advisory: [] })).toBe(true);
    expect(needsReworkWithQa(null, { hard: ["y"], advisory: [] })).toBe(true);
    const p = reworkPrompt(null, { hard: ["cut word"], advisory: ["soft crop"] });
    expect(p).toContain("FIX (frame check): cut word");
    expect(p).toContain("Consider (frame check): soft crop");
    expect(TASTE_SYSTEM).toMatch(/cut off at a frame edge/);
    expect(candidatePrompt(["1. at 1s: ribbon"])).toContain("blocks");
    expect(reworkBudgetMs(20 * 60_000, 1)).toBe(12 * 60_000);
    expect(reworkBudgetMs(21 * 60_000, 4)).toBe(4 * 60_000);
    expect(reworkBudgetMs(20 * 60_000, 6)).toBe(0);
  });
});

describe.skipIf(!browserOk)("frame QA in Chromium", () => {
  it("flags a word cut off at the right edge (hard)", async () => {
    const r = await frameQa(await comp("overflow", `<h1 class="abs" id="word" style="left:640px;top:600px;font-size:200px">AMAZING</h1>`));
    const h = hard(r);
    expect(h.map((f) => f.kind)).toContain("text-cut");
    expect(h.find((f) => f.kind === "text-cut")?.target).toContain("AMAZING");
    expect(h.find((f) => f.kind === "text-cut")?.what).toContain("right edge");
  }, 60_000);

  it("flags a photo card covering half a headline (hard)", async () => {
    const r = await frameQa(await comp("card", `<h1 class="abs" id="head" style="left:80px;top:500px">SHUTTERS</h1><img class="abs" id="card" src="photo.jpg" style="left:480px;top:420px;width:560px;height:560px;object-fit:cover;z-index:3">`));
    const f = hard(r).find((x) => x.kind === "text-covered");
    expect(f?.target).toContain("SHUTTERS");
    expect(f?.what).toContain("#card");
  }, 60_000);

  it("a ribbon over a photo's subject is a candidate for the judge, not a fail", async () => {
    const r = await frameQa(await comp("ribbon", `<img class="abs" id="people" src="photo.jpg" style="left:0;top:400px;width:1080px;height:1080px;object-fit:cover"><div class="abs" id="ribbon" style="left:0;top:850px;width:1080px;height:200px;z-index:6"><svg viewBox="0 0 1080 200" width="1080" height="200"><path d="M0 150 C300 0 600 200 1080 40" fill="none" stroke="#2db7ff" stroke-width="40"/></svg></div>`));
    expect(layoutHard(r)).toEqual([]);
    expect(r?.findings.find((f) => f.level === "candidate")?.target).toBe("#ribbon");
    expect(r?.candidates).toHaveLength(1);
    expect(r?.candidates[0]?.jpeg.length).toBeGreaterThan(1000);
  }, 60_000);

  it("flags a dirty scene change (new scene fully placed over the outgoing one)", async () => {
    const r = await frameQa(await comp("dirty", `<section class="abs" id="s1" style="inset:0"><img class="abs" src="photo.jpg" style="left:90px;top:300px;width:900px;height:900px;object-fit:cover"><h1 class="abs" style="left:90px;top:1300px">BEFORE</h1></section><section class="abs" id="s2" style="inset:0;visibility:hidden"><h1 class="abs" style="left:90px;top:1280px">AFTER</h1><img class="abs" src="photo.jpg" style="left:140px;top:350px;width:800px;height:800px;object-fit:cover"></section>`,
      `tl.set('#s2',{visibility:'visible'},1.5).to('#s1',{opacity:0,duration:0.6},1.5);`));
    const f = hard(r).find((x) => x.kind === "scene-change");
    expect(f).toBeTruthy();
    expect(f?.times[0]).toBeCloseTo(1.5, 1);
  }, 60_000);

  it("notes a blown-up picture and a crop that misses the subject (advisory: big and moving beats small and static)", async () => {
    const r = await frameQa(await comp("images", `<img class="abs" id="tiny" src="small.jpg" style="left:0;top:0;width:1080px;height:1080px;object-fit:cover"><img class="abs" id="wide" src="wide.jpg" style="left:300px;top:1100px;width:400px;height:800px;object-fit:cover">`));
    expect(layoutHard(r)).toEqual([]);
    const up = layout(r).find((f) => f.kind === "image-upscale");
    expect(up?.target).toContain("#tiny");
    expect(up?.level).toBe("advisory");
    expect(up?.fix).toMatch(/never shrink it/);
    const crop = layout(r).find((f) => f.kind === "image-crop");
    expect(crop?.target).toBe("#wide");
    expect(crop?.fix).toMatch(/object-position: \d/);
  }, 60_000);

  it("a graphic with words in it: a tall cover crop that cuts its words fails, so does a headline over it; shown whole it passes", async () => {
    const strip = await frameQa(await comp("words-strip", `<img class="abs" id="flyer" src="flyer.png" style="left:340px;top:300px;width:400px;height:900px;object-fit:cover">`));
    const crop = layoutHard(strip).find((f) => f.kind === "image-crop");
    expect(crop?.target).toBe("#flyer");
    expect(crop?.what).toMatch(/words are cut off/);
    const over = await frameQa(await comp("words-over", `<img class="abs" id="flyer" src="flyer.png" style="left:40px;top:500px;width:1000px;height:667px;object-fit:contain"><h1 class="abs" id="hl" style="left:120px;top:700px">Ready now</h1>`));
    expect(layoutHard(over).map((f) => f.kind)).toEqual(["text-covered"]);
    expect(layoutHard(over)[0]?.what).toMatch(/its own words/);
    const whole = await frameQa(await comp("words-whole", `<img class="abs" id="flyer" src="flyer.png" style="left:40px;top:500px;width:1000px;height:667px;object-fit:contain"><h1 class="abs" id="hl" style="left:120px;top:1300px">Ready now</h1>`));
    expect(layoutHard(whole)).toEqual([]);
  }, 90_000);

  it("a clean video passes: cut-off-free text, entrances after a clean cut, sharp pictures", async () => {
    const r = await frameQa(await comp("clean", `<section class="abs" id="s1" style="inset:0"><img class="abs" src="photo.jpg" style="left:90px;top:300px;width:900px;height:900px;object-fit:cover"><h1 class="abs" style="left:90px;top:1300px">BEFORE</h1></section><section class="abs" id="s2" style="inset:0;visibility:hidden"><h1 class="abs" id="after" style="left:90px;top:1280px;opacity:0">AFTER</h1><img class="abs" id="p2" src="photo.jpg" style="left:140px;top:350px;width:800px;height:800px;object-fit:cover;opacity:0"></section>`,
      `tl.set('#s1',{visibility:'hidden'},1.5).set('#s2',{visibility:'visible'},1.5).fromTo('#p2',{opacity:0,scale:0.9},{opacity:1,scale:1,duration:0.4},1.5).fromTo('#after',{opacity:0,y:60},{opacity:1,y:0,duration:0.4},1.7);`));
    expect(r).not.toBeNull();
    expect(r?.boundaries.length).toBeGreaterThan(0);
    expect(layout(r)).toEqual([]);
  }, 60_000);

  it("deliberate tasteful layering passes: text tucked behind a subject's head, a light leak over words and photo", async () => {
    const r = await frameQa(await comp("tasteful", `<img class="abs" src="photo.jpg" style="left:90px;top:900px;width:900px;height:900px;object-fit:cover"><h1 class="abs" id="big" style="left:80px;top:420px;font-size:190px">SUMMER</h1><img class="abs" id="head" src="cutout.png" style="left:640px;top:330px;width:400px;height:400px;z-index:4"><div class="abs" id="leak" style="left:0;top:300px;width:1080px;height:1200px;z-index:5;background:radial-gradient(ellipse at 60% 40%,#ffd9a066,#ff8a0000 70%);mix-blend-mode:screen"></div>`));
    expect(r).not.toBeNull();
    expect(layoutHard(r)).toEqual([]);
    expect(r?.candidates).toEqual([]);
  }, 60_000);
});

describe("frame QA: motion density (rule 7)", () => {
  const W = 72, H = 128;
  const flat = (v: number) => new Uint8Array(W * H).fill(v);
  // A frame with a bright block at column x (a word or card in a new place).
  const block = (x: number, bg = 40) => { const a = flat(bg); for (let r = 40; r < 80; r++) for (let c = x; c < x + 20; c++) a[r * W + c] = 230; return a; };
  const frames = (list: Uint8Array[], footage = false) => list.map((px, i) => ({ t: i * 0.25, px, footage }));
  it("a whole-frame fade is not change; a word landing somewhere new is", () => {
    expect(frameChange(flat(80), flat(110))).toBe(0);
    expect(frameChange(block(0), block(0))).toBe(0);
    expect(frameChange(block(0), block(40))).toBeGreaterThan(MOTION.moving);
  });
  it("a slideshow (one change every few seconds) is flagged hard; beats every ~0.75 s pass", () => {
    const still = Array.from({ length: 60 }, (_, i) => block(i < 20 ? 0 : i < 40 ? 25 : 50));
    const m = motionStats(frames(still), 15)!;
    expect(m.still.length).toBeGreaterThan(0);
    const f = motionFindings(m);
    expect(f.map((x) => x.kind)).toEqual(expect.arrayContaining(["motion-still", "motion-low"]));
    expect(f.find((x) => x.kind === "motion-low")?.level).toBe("hard");
    expect(motionSummary(m)).toMatch(/still stretches/);
    const lively = Array.from({ length: 60 }, (_, i) => block((i * 7) % 52));
    const ok = motionStats(frames(lively), 15)!;
    expect(ok.still).toEqual([]);
    expect(motionFindings(ok)).toEqual([]);
  });
  it("a 2 s hold is advisory, an end-card hold is fine, playing footage counts as motion", () => {
    const hold = Array.from({ length: 24 }, (_, i) => block(i >= 8 && i <= 16 ? 30 : (i * 7) % 52));
    const m = motionStats(frames(hold), 6)!;
    expect(m.still).toEqual([[2, 4]]);
    expect(motionFindings(m).find((x) => x.kind === "motion-still")?.level).toBe("advisory");
    const end = Array.from({ length: 24 }, (_, i) => block(i >= 14 ? 30 : (i * 7) % 52));
    expect(motionStats(frames(end), 6)!.still).toEqual([]);
    expect(motionStats(frames(Array.from({ length: 24 }, () => block(10)), true), 6)!.still).toEqual([]);
  });
  it("a revision keeps its look: motion findings only ride along there", () => {
    const f = { kind: "motion-low" as const, level: "hard" as const, target: "the whole video", times: [], what: "slideshow", fix: "f" };
    expect(qaRework({ findings: [f], candidates: [] }).hard).toHaveLength(1);
    expect(qaRework({ findings: [f], candidates: [] }, [], { edit: true })).toEqual({ hard: [], advisory: [expect.stringContaining("slideshow")] });
  });
});

describe.skipIf(!browserOk)("frame QA motion density in Chromium", () => {
  const photo = `<img class="abs" id="ph" src="photo.jpg" style="left:0;top:0;width:1080px;height:1920px;object-fit:cover">`;
  it("a static photo with centred fading text is flagged as a slideshow", async () => {
    const r = await frameQa(await comp("slideshow", `${photo}<h1 class="abs" id="t1" style="left:140px;top:860px;opacity:0">CUSTOM</h1>`,
      `tl.to('#t1',{opacity:1,duration:1.2},0.5).to('#ph',{scale:1.04,duration:6,ease:'none'},0);`, "", 6));
    expect(r?.motion?.median).toBeLessThan(MOTION.medianHard);
    expect(r?.findings.find((f) => f.kind === "motion-low")?.level).toBe("hard");
  }, 90_000);
  it("kinetic type, a push-in and a mask-wipe transition pass, and the wipe is not a messy scene change", async () => {
    const words = ["MADE", "FOR", "YOUR", "HOME", "BOOK", "NOW"];
    const body = `${photo}<div class="abs" id="s2" style="inset:0;clip-path:inset(0 100% 0 0);background:#0a6"><img class="abs" src="photo.jpg" style="left:0;top:0;width:1080px;height:1920px;object-fit:cover;opacity:.6"><h1 class="abs" style="left:120px;top:1300px">AFTER</h1></div>${words.map((w, i) => `<h1 class="abs w" id="w${i}" style="left:${100 + (i % 2) * 300}px;top:${300 + i * 170}px;opacity:0">${w}</h1>`).join("")}<div class="abs" id="bar" style="left:0;top:1560px;width:1080px;height:140px;background:#0a6;transform-origin:left center;transform:scaleX(0)"></div>`;
    const script = `${words.map((_, i) => `tl.fromTo('#w${i}',{opacity:0,scale:2.2,y:-80},{opacity:1,scale:1,y:0,duration:0.3},${0.2 + i * 0.7});tl.to('#w${i}',{x:${i % 2 ? -700 : 700},duration:0.25},${0.75 + i * 0.7});`).join("")}tl.fromTo('#ph',{scale:1.3},{scale:1,duration:0.5},0).to('#ph',{scale:1.2,duration:0.3},1.6).to('#ph',{scale:1,duration:0.3},2.8);tl.to('#s2',{clipPath:'inset(0 0% 0 0)',duration:0.4},4.6);for(let i=0;i<8;i++)tl.to('#bar',{scaleX:i%2?0:1,transformOrigin:i%4<2?'left center':'right center',duration:0.35},0.1+i*0.7);`;
    const r = await frameQa(await comp("kinetic", body, script, "", 6));
    expect(r?.motion?.median).toBeGreaterThan(MOTION.medianLow);
    expect(r?.findings.filter((f) => f.kind.startsWith("motion-"))).toEqual([]);
    expect(r?.findings.filter((f) => f.kind === "scene-change")).toEqual([]);
  }, 90_000);
});

describe.skipIf(!browserOk)('default sound clock',()=>{
  it('reads a real unlabelled movement and scores its stop without a sound request',async()=>{
    const dir=await comp('implicit-motion',`<div id="button" class="abs" style="width:500px;height:300px;background:red"></div>`, `tl.from('#button',{x:-500,duration:0.5},0.75);`);
    const qa=await frameQa(dir,{cuesOnly:true});
    expect(qa?.cues).toEqual([{t:1.25,name:'button',sfx:'transition'}]);
    const {directSound}=await import('../src/studio/sound-direction');
    expect((await directSound(dir,qa!.cues!,{text:'Introduce our product',speech:false})).added).toBe(true);
    const {compositionCues}=await import('../src/studio/sound-qa');
    expect(await compositionCues(dir)).toEqual({hasSfxTrack:true,cues:[1.25]});
  });
});

it.skipIf(!browserOk)("shows the reviewer a brief event between normal samples without changing the 4 fps motion signal", async () => {
  const dir = await comp("brief-event", `<div id="event" class="abs" style="inset:0;background:#fff;opacity:0"></div>`,
    `tl.set('#event',{opacity:1},0.1).set('#event',{opacity:0},0.2);`, "", 1);
  const qa = await frameQa(dir, { sequence: true });
  expect(qa?.sequence?.times).toEqual([0,0.125,0.25,0.375,0.5,0.625,0.75,0.875]);
  expect(qa?.motion?.step).toBe(0.25);
  const row = await sharp(qa!.sequence!.jpeg).resize(8, 1, {fit:"fill"}).greyscale().raw().toBuffer();
  expect(row[1]).toBeGreaterThan(170);
  expect(row[0]).toBeLessThan(90);
  expect(row[2]).toBeLessThan(90);
}, 30000);

it.skipIf(!browserOk)("checks lettering after an inset mask opens, not while parked behind it", async () => {
  const body = `<div id="mask" class="abs" style="top:500px;left:80px;width:900px;height:180px;overflow:hidden;clip-path:inset(100% 0 0)"><h1 id="title">Photo</h1></div>`;
  const open = `tl.to('#mask',{clipPath:'inset(0% 0 0)',duration:.2},1.5);`;
  const good = await frameQa(await comp("hidden",body,open + `tl.fromTo('#title',{y:90},{y:0,duration:.2},1.5);`));
  expect(good).not.toBeNull();
  expect(layoutHard(good)).toEqual([]);
  const bad = await frameQa(await comp("cropped",body,open + `tl.set('#title',{y:90},0);`));
  expect(layoutHard(bad).find(f => f.kind === "text-cut")?.times[0]).toBeGreaterThan(1.5);
},30000);

it('repairs the action instead of asking for more movement when the director rules out a slideshow', () => {
  const low = {kind:'motion-low' as const, level:'hard' as const, target:'whole video', times:[], what:'low change', fix:'move'};
  const freeze = {...low, kind:'motion-still' as const, what:'frozen', times:[2,5]};
  const qa = {findings:[low,freeze], candidates:[]};
  expect(qaRework(qa).hard).toHaveLength(2);
  const notes = qaRework(qa,[],{notSlideshow:true});
  expect(notes.hard).toEqual([expect.stringContaining('frozen')]);
  expect(notes.advisory).toEqual([]);
});

it.skipIf(!browserOk)('keeps checking visible type inside a downscaled pixel inset', async () => {
  const body = `<div class="abs" style="top:500px;left:80px;width:900px;height:300px;transform-origin:top left;transform:scale(.4);clip-path:inset(140px 0 0 0)"><div style="margin-top:150px;width:240px;overflow:hidden"><h1>Photograph</h1></div></div>`;
  const result = await frameQa(await comp('scaled-mask', body));
  expect(layoutHard(result).some(f => f.kind === 'text-cut')).toBe(true);
}, 30000);

it('frameChange preserves RGB per-cell spatial indexing when shifting channels', () => {
  // 4 RGB pixels: pixel 0 changes only R, pixel 1 changes only G -> union is 2/4 = 0.5 (not 1/4 if sorted in place).
  const a = new Uint8Array([10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10]);
  const b = new Uint8Array([120, 10, 10, 10, 120, 10, 10, 10, 10, 10, 10, 10]);
  expect(frameChange(a, b, 48, 3)).toBe(0.5);
});
