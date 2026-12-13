import { expect, it, describe } from "vitest";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  directSound,
  planGestures,
  renderGestures,
  skipEffects,
} from "../src/studio/sound-direction";
import { compositionCues } from "../src/studio/sound-qa";
import { pcm } from "../../src/lib/reference-library/sound-render";
import { findStudies } from "../../src/lib/reference-library/sound-studies";
const brief = { text: "Show our new app", speech: false };
const cues = [
  { t: 1, sfx: "tap" },
  { t: 1.06, sfx: "tap" },
  { t: 2.7, sfx: "cards" },
  { t: 4.9, sfx: "reveal" },
  { t: 5.9, sfx: "hold" },
];
const rms = (v: Float32Array) =>
  Math.sqrt(v.reduce((n, x) => n + x * x, 0) / v.length);
describe("reference-led direction", () => {
  it("maps gesture groups to production notes without copying the source clock", () => {
    expect(findStudies("figure f.03")).toHaveLength(3);
    const plan = planGestures(cues, 8000, false);
    expect(plan.map((c) => [c.ms, c.design])).toEqual([
      [1000, "surface"],
      [2700, "paper"],
      [4900, "lift"],
    ]);
    expect(plan.map((c) => c.score.study?.source)).toEqual([
      "Figure 03",
      "LinkedIn Year in Review",
      "NBA on NBC Process",
    ]);
    expect(
      plan[0]!.score.layers.find((l) => l.role === "Contact")!.anchorMs +
        plan[0]!.from,
    ).toBe(1000);
    expect(
      planGestures(
        [
          { t: 2, sfx: "typing" },
          { t: 4, sfx: "lock" },
          { t: 6, sfx: "character" },
          { t: 7, sfx: "logo" },
        ],
        8200,
        false,
      ).map((e) => e.design),
    ).toEqual(["reply", "lock", "space", "soften"]);
  });
  it("renders real audible contacts, protects dialogue, holds still after the motion and leaves headroom", async () => {
    const make = async (speech: boolean) =>
      pcm((await renderGestures(planGestures(cues, 8000, speech), 8000))!);
    const a = await make(false),
      b = await make(true);
    expect(a.length).toBe(48000 * 8);
    expect(rms(a.slice(47000, 53000))).toBeGreaterThan(0.003);
    expect(rms(b.slice(47000, 53000))).toBeLessThan(
      rms(a.slice(47000, 53000)) * 0.5,
    );
    expect(a.every((x) => Math.abs(x) < 0.75)).toBe(true);
    expect(rms(a.slice(7200 * 48))).toBe(0);
    expect(
      planGestures(cues, 8000, true).some((e) => e.design === "lift"),
    ).toBe(false);
  });
  it("one gesture is enough; retiming replaces only the generated tag; respects authored tracks and silence", async () => {
    const dir = await mkdtemp(join(tmpdir(), "direction-")),
      file = join(dir, "index.html");
    const html = `<div data-composition-id='main' data-duration='8'><audio id="music" src="bed.wav"></audio></div>`;
    await writeFile(file, html);
    expect((await directSound(dir, cues.slice(0, 1), brief)).added).toBe(true);
    await directSound(dir, [{ t: 3, sfx: "tap" }], brief);
    const version = await readFile(file, "utf8");
    expect(version.match(/ozzy-sfx-/g)).toHaveLength(1);
    expect(await compositionCues(dir)).toEqual({
      hasSfxTrack: true,
      cues: [3],
    });
    await directSound(dir, [{ t: 3, sfx: "tap" }], brief);
    expect(await readFile(file, "utf8")).toBe(version);
    await directSound(dir, cues, { ...brief, text: "silent video" });
    expect((await readFile(file, "utf8")).replace(/\s+<\/div>/, "</div>")).toBe(
      html,
    );
    const authored = html.replace("bed.wav", "foley-abc.wav");
    await writeFile(file, authored);
    expect((await directSound(dir, cues, brief)).added).toBe(false);
    expect(await readFile(file, "utf8")).toBe(authored);
  });
  it("respects opt outs and never makes a sound for idle frames", () => {
    for (const t of [
      "no sound",
      "no effects",
      "no sfx",
      "music only",
      "preserve original audio",
      "silent",
    ])
      expect(skipEffects(t)).toBe(true);
    expect(skipEffects("use our music")).toBe(false);
    expect(
      planGestures(
        [
          { t: 2, sfx: "hold" },
          { t: 3, sfx: "caption" },
          { t: NaN, sfx: "tap" },
        ],
        5000,
        false,
      ),
    ).toEqual([]);
  });
});

import { shapeMusic } from "../src/studio/sound-direction";
it("ducks only unautomated music under a detail and preserves hand-built lanes", () => {
  const plan = planGestures(cues, 8000, false);
  const html = `<audio id="music" src="bed.wav"></audio><audio src="voice.wav"></audio>`;
  const result = shapeMusic(html, plan, 8000);
  expect(result).toContain('<audio src="voice.wav"></audio>');
  const points = JSON.parse(result.match(/data-automation='([^']+)'/)![1]!)
    .lanes[0].points;
  expect(points[1].v).toBeGreaterThan(points[2].v);
  expect(points.at(-1)).toEqual({ t: 8, v: 0 });
  for (const attr of [
    'data-volume="0.4"',
    "data-automation='{}'",
    'data-start="3"',
  ]) {
    const custom = html.replace('src="bed.wav"', `src="bed.wav" ${attr}`);
    expect(shapeMusic(custom, plan, 8000)).toBe(custom);
  }
});

it("retains individual countdown contacts without adding beats to a hold", async () => {
  const plan = planGestures(
    ["three", "two", "one"].map((name, i) => ({
      t: 1 + i * 0.47,
      sfx: i ? "tap" : "lock",
      name,
    })),
    8000,
    false,
  );
  expect(plan.map((e) => e.ms)).toEqual([1000, 1470, 1940]);
  expect(
    new Set(
      plan.map(
        (e) => e.score.layers.find((l) => l.role === "Contact")?.asset.id,
      ),
    ).size,
  ).toBe(3);
  const html = shapeMusic(
    '<audio id="music" src="clean.mp3"></audio>',
    plan,
    8000,
    5700,
  );
  const points = JSON.parse(html.match(/data-automation='([^']+)'/)![1]!)
    .lanes[0].points;
  expect(points.find((x: { t: number }) => x.t === 5.7).v).toBeLessThan(0.24);
  const data = pcm((await renderGestures(plan, 8000))!);
  for (const item of plan)
    expect(rms(data.slice(item.ms * 48, (item.ms + 80) * 48))).toBeGreaterThan(
      0.005,
    );
});
it("protects a custom mixed score from duplicate effects", async () => {
  const dir = await mkdtemp(join(tmpdir(), "mix-")),
    file = join(dir, "index.html");
  const html =
    '<div data-composition-id="main" data-duration="8"><audio id="score" data-sound-design="authored" src="film.wav"></audio></div>';
  await writeFile(file, html);
  expect((await directSound(dir, cues, brief)).added).toBe(false);
  expect(await readFile(file, "utf8")).toBe(html);
});

import {literalSoundClock} from '../src/studio/frame-qa';
it('gets the declared clock even if canvas initialization stalls, and defers dynamic JS',()=>{
  expect(literalSoundClock(`<script>window.__cues=[{t:0.30,sfx:'hold',name:'raking light'},{t:2.55,sfx:'tap',name:'brass race'}];</script>`)).toEqual([{t:.3,sfx:'hold',name:'raking light'},{t:2.55,sfx:'tap',name:'brass race'}]);
  expect(literalSoundClock(`<script>window.__cues=[{t:time(),sfx:'tap'}];</script>`)).toBeNull();
  expect(literalSoundClock(`<script>window.__cues=[{t:1,sfx:'tap'}]; window.__cues.push({t:3,sfx:'tap'})</script>`)).toBeNull();
});

import {physicalActions} from '../src/studio/physical-actions';
it('derives focus, exposure and one roller pass from motion alone, including a fast cut into printing',async()=>{
 const html=`<div id="camera"><div id="feed"></div></div><script>
 move('focus',.52,1.08,{rotation:0});move('bloom',1.825,.055,{opacity:1});move('bloom',1.88,.31,{opacity:0});
 move('card',2.26,1.01,{y:0});move('card',3.27,.3,{y:30});</script>`;
 const actions=physicalActions(html,[]);
 const plan=planGestures(actions,7000,false);
 expect(plan.map(p=>p.ms)).toEqual([785,1880,2260]);
 const rendered=pcm((await renderGestures(plan,7000))!);
 for (const p of plan) expect(rms(rendered.slice(p.ms*48,(p.ms+150)*48))).toBeGreaterThan(.01);
 expect(rendered.slice(3600*48).every(x=>x===0)).toBe(true);
 expect(physicalActions('<script>move("focus",0,.5,{rotation:0});</script>',[])).toEqual([]);
});
it('avoids game clicks for a rotating watch without changing a neighbouring screen tap',()=>{
 const p=planGestures([{t:1,sfx:'metal',name:'dial'},{t:2,sfx:'lock',name:'crown'},{t:4,sfx:'tap',name:'screen button'}],6500,false);
 expect(p.slice(0,2).flatMap(c=>c.score.layers).every(l=>l.asset.family==='escapement')).toBe(true);
 expect(p[2]?.design).toBe('surface');
});

it('matches camera moves without treating a detent or print settling as another motor',()=>{
 const html=`<div id="camera"><div id="feed"></div></div><script>
 at('#focus',1.4,.52,{rotation:-26});tl.set('#flash',{visibility:'visible'},2.165);
 at('#print',2.8,.25,{y:-245});at('#print',3.2,.31,{y:8});at('#print',4.9,.22,{scale:1,y:-425});</script>`;
 const cues=physicalActions(html,[{t:0,sfx:'metal',name:'brass focus ring dry detent'}, {t:2.1,sfx:'tap',name:'cream enamel shutter release'}, {t:5.12,sfx:'lock',name:'print settles flat'}]);
 expect(cues.filter(c=>['focus','exposure','eject'].includes(c.sfx)).map(c=>c.t)).toEqual([1.4,2.165,2.8]);
});

it('scores semantic composition roots and inserts the effects inside the frame without a bed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-main-'));
  const file = join(dir, 'index.html');
  await writeFile(file, '<main data-composition-id="camera" data-duration="7"></main>');
  const result = await directSound(dir, [{ t: 2.17, sfx: 'shutter' }], { text: '', speech: false });
  expect(result.added).toBe(true);
  expect(await readFile(file, 'utf8')).toMatch(/<main[^>]*>\s*<audio [^>]*data-ozzy-sound="1"[^>]*><\/audio>\s*<\/main>/);
});

it('reserves a stop on a dial and does not use camera motors for mechanical slides or light glints',()=>{
 const cues=[{t:.3,sfx:'exposure',name:'light crests on steel edge'}, {t:1.68,sfx:'eject',name:'slide of brass carrier'}, {t:3.48,sfx:'focus',name:'machined crown ratchet friction'}, {t:4.1,sfx:'metal',name:'pointer'}, {t:4.47,sfx:'lock',name:'steel stop'}];
 const plan=planGestures(cues,6000,false,'a precision dial');
 expect(plan.map(p=>p.ms)).toEqual([1680,3480,4470]);
 expect(plan.every(p=>p.score.layers.filter(l=>!l.mute).every(l=>l.asset.family==='escapement'))).toBe(true);
 expect(planGestures(cues,6000,false,'camera with a dial').some(p=>p.camera)).toBe(true);
});
