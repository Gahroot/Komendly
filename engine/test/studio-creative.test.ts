import { describe, expect, it } from "vitest";
import { conceptPrompt, editReworkPrompt, needsRework, reworkPrompt, tastePrompt } from "../src/studio/creative";
import { turnPrompt } from "../src/studio/brief";

describe("creative direction", () => {
  it("concept prompt carries the request and the brand assets", () => {
    const p = conceptPrompt({ userText: "15s promo for my bakery", brand: { name: "Crumb", url: "https://crumb.co", colors: [{ hex: "#C05A3A", role: "primary" }], photos: [{ file: "a.jpg", caption: "croissants" }], site: [{ file: "01-hero.png", kind: "hero", label: "Fresh daily" }] } });
    expect(p).toContain("15s promo for my bakery");
    expect(p).toContain("brand/photos/a.jpg (croissants)");
    expect(p).toContain("brand/site/01-hero.png");
    expect(conceptPrompt({ userText: "x", brand: null })).toContain("No brand on file");
  });
  it("rework only when it matters", () => {
    expect(needsRework({ score: 8, templated: false, broken: [], notes: ["x"], requestDone: true, missed: "" })).toBe(false);
    expect(needsRework({ score: 9, templated: false, broken: ["2s text overlaps"], notes: [], requestDone: true, missed: "" })).toBe(true);
    expect(needsRework({ score: 6, templated: false, broken: [], notes: [], requestDone: true, missed: "" })).toBe(true);
    expect(needsRework({ score: 7, templated: true, broken: [], notes: [], requestDone: true, missed: "" })).toBe(true);
    expect(reworkPrompt({ score: 5, templated: true, broken: ["3s cut-off text"], notes: ["add depth"], requestDone: true, missed: "" })).toContain("FIX: 3s cut-off text");
  });
  it("turn prompt points the builder at the concept", () => {
    expect(turnPrompt({ userText: "hi", firstTurn: true, attached: [], concept: true })).toContain("./concept.md");
    expect(turnPrompt({ userText: "hi", firstTurn: true, attached: [] })).not.toContain("concept.md");
  });
});

import { sameSite } from "../src/studio/turn";
describe("launch brand match", () => {
  it("matches hosts without www", () => {
    expect(sameSite("https://www.komendly.com", "https://komendly.com/x")).toBe(true);
    expect(sameSite("https://bridgetowndental.com", "https://www.komendly.com")).toBe(false);
    expect(sameSite(null, "https://a.com")).toBe(false);
  });
});

import { isForSomeoneElse } from "../src/studio/turn";
describe("client work", () => {
  it("spots videos for someone else", () => {
    expect(isForSomeoneElse("This one is for a client, not my business: don't use my logo")).toBe(true);
    expect(isForSomeoneElse("make a promo for my bakery")).toBe(false);
  });
});

describe("taste review on revisions", () => {
  const base = { score: 5, templated: true, broken: [] as string[], notes: [] as string[], requestDone: true, missed: "" };
  it("reworks a revision only when the change didn't land or something is broken", () => {
    expect(needsRework(base, true)).toBe(false);
    expect(needsRework({ ...base, requestDone: false, missed: "the end card is still green" }, true)).toBe(true);
    expect(needsRework({ ...base, broken: ["14s headline unreadable"] }, true)).toBe(true);
    const p = editReworkPrompt({ ...base, requestDone: false, missed: "the end card is still green", broken: ["14s headline unreadable"] });
    expect(p).toContain("NOT DONE YET: the end card is still green");
    expect(p).toContain("FIX: 14s headline unreadable");
    expect(p).toContain("Keep everything else exactly");
  });
  it("the revision prompt names the latest message and works without a concept", () => {
    const p = tastePrompt({ sheet: { times: [1, 2] }, concept: null, userText: "make a promo\n\nmake the end card blue", latest: "make the end card blue" });
    expect(p).toContain("LATEST message (the change to check):\nmake the end card blue");
    expect(p).not.toContain("original concept");
    expect(tastePrompt({ sheet: { times: [1] }, concept: "C", userText: "x" })).toContain("The original concept:\nC");
  });
});

describe("stoppedMidWork", () => {
  it("spots a progress note and leaves real replies alone", async () => {
    const { stoppedMidWork } = await import("../src/studio/turn");
    expect(stoppedMidWork("I’m checking the roof photos so the ad can use real Lakeside project imagery and keep the urgency calm and credible.")).toBe(true);
    expect(stoppedMidWork("Let me build the scenes now.")).toBe(true);
    expect(stoppedMidWork("Here's your video: warm amber light and the preorder date up front.")).toBe(false);
    expect(stoppedMidWork("Do you want it vertical or square?")).toBe(false);
    expect(stoppedMidWork("Your video is ready. I made the end card bigger.")).toBe(false);
  });
});

import { needsReworkWithQa, reviewTier, tasteCheck, TASTE_SYSTEM, EDIT_TASTE_SYSTEM } from '../src/studio/creative';
import { leanTurnPrompt } from '../src/studio/lean-brief';
import type { AIProvider } from '../src/providers/types';

describe('creative review of new videos', () => {
  const strong = { score: 9, templated: false, broken: [], notes: [], requestDone: true, missed: '', motion: 10, transitions: 10, composition: 8, viewpoint: 8, action: 8, actionEvidence: '2s: the latch releases and the lid pivots on its hinge.', storytelling: 8, artDirection: 8 };
  it.each(['composition', 'storytelling', 'artDirection', 'action', 'viewpoint'] as const)('does not let movement compensate for weak %s', key => {
    const draft = { ...strong, [key]: 6, notes: ['4s: let the result fill the frame before the words arrive.'] };
    expect(needsReworkWithQa(draft, null)).toBe(true);
    expect(reworkPrompt(draft)).toContain(`REWORK ${key} (6/10)`);
    expect(reworkPrompt(draft)).toContain('4s: let the result');
    expect(needsRework(draft, true)).toBe(false);
    expect(needsRework({...draft, [key]: 7})).toBe(false);
    expect(reviewTier({...draft, [key]: 7, score: 7}, null)).toBeGreaterThan(reviewTier(draft, null));
  });
  it('prefers the on-brief cut to a higher-scoring wrong colour or defective frame', () => {
    const corrected = reviewTier({...strong, score: 7}, null);
    expect(corrected).toBeGreaterThan(reviewTier({...strong, requestDone: false, missed:'print is gold instead of green'}, null));
    expect(corrected).toBeGreaterThan(reviewTier(strong, {hard:['title cropped'], advisory:[]}));
    expect(corrected).toBe(reviewTier(strong, {hard:[], advisory:['crop?']}));
  });
  it('protects requested colours at concept, builder and review without the user intervening', () => {
    const request = {userText:'Slide a mint green landscape print onto a cream background.', firstTurn:true, attached:[]};
    const concept = conceptPrompt({...request, brand:{name:'Sample',colors:[{hex:'#c8a34a'}]}});
    expect(concept).not.toContain('use ONLY these colours');
    for (const p of [turnPrompt(request), leanTurnPrompt(request), concept, TASTE_SYSTEM]) expect(p).toContain('Explicit colours in the request take precedence');
    expect(TASTE_SYSTEM).toContain('set requestDone false');
    expect(EDIT_TASTE_SYSTEM).not.toContain('score three things');
  });
  it('requires scores on new designs, retries incomplete reviews and leaves edits and faithful reconstructions alone', async () => {
    const base = { score: 9, templated: false, broken: [], notes: [], requestDone: true, missed: '' };
    const inputs = [base, {...strong, storytelling:4}, base, base];
    const provider = { text: async () => ({json:inputs.shift(), text:'', usage:{}}) } as unknown as AIProvider;
    const opts = {sheet:{jpeg:Buffer.from('test'),times:[1,2]}, concept:null, userText:'show a demo'};
    const result = await tasteCheck(provider,opts,[]);
    expect(result?.storytelling).toBe(4);
    expect(needsReworkWithQa(result,null)).toBe(true);
    expect(await tasteCheck(provider,{...opts,latest:'change the title'},[])).toEqual(base);
    expect(await tasteCheck(provider,{...opts,film:true},[])).toEqual(base);
    expect(inputs).toHaveLength(0);
  });
});

import { sourceFilm } from '../src/studio/source-film';
import { reviewSnapshot } from '../src/studio/review-snapshot';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

it('distinguishes too much motion from a static slideshow', () => {
  const busy = {score:8, templated:false, broken:[], notes:['2s: remove the bounce'], requestDone:true, missed:'', motion:3};
  expect(needsRework(busy)).toBe(true);
  expect(reworkPrompt(busy)).toContain('remove the bounce');
  expect(reworkPrompt(busy)).not.toContain('plain slideshow');
  expect(reworkPrompt({...busy, slideshow:true})).toContain('plain slideshow');
});

it('compares reconstructions, not ordinary edits or ad remixes, with the uploaded film', () => {
  const file = { file:'sample.mp4', kind:'video' as const, width:1280, height:720, durationSec:7 };
  expect(sourceFilm('Rebuild this film', [file])).toBe(file);
  expect(sourceFilm('Change the title', [file])).toBeNull();
  expect(sourceFilm('Rebuild this film', [{...file,reference:true}])).toBeNull();
});

it('rolls back the whole reviewed set and its manifest together', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'review-set-'));
  try {
    const dirs = ['wide', 'tall'].map(name => join(dir, name));
    for (const d of dirs) await mkdir(d);
    const files = [...dirs.map(d => join(d,'index.html')), join(dir,'deliverables.json')];
    for (const file of files) await writeFile(file, 'original '+file);
    const restore = await reviewSnapshot(dir, dirs);
    for (const file of files) await writeFile(file,'changed');
    expect(await restore?.()).toBe(true);
    for (const file of files) expect(await readFile(file,'utf8')).toBe('original '+file);
  } finally { await rm(dir, {recursive:true,force:true}); }
});

it('judges continuous action from the actual sequence, not from the planned landing', async () => {
  const calls: {prompt:string; images: {base64:string}[]}[] = [];
  const grade = {score:9, templated:false, broken:[], notes:[], requestDone:true, missed:'', composition:8, viewpoint:8, storytelling:8, artDirection:8, motion:8, transitions:8, action:5, actionEvidence:'3s: released object moves with the departing carrier.'};
  const provider = {text: async (r: typeof calls[number]) => { calls.push(r); return {json:grade, text:'', usage:{}}; }} as unknown as AIProvider;
  const sequence = {jpeg:Buffer.from('samples'),times:[0,0.125,0.25]};
  const input = {sheet:{jpeg:Buffer.from('hero'),times:[0,1]}, sequence, concept:'The perfect landing', design:'Beautifully independent motion', userText:'Release the parcel'};
  const result = await tasteCheck(provider,input,[]);
  expect(calls).toHaveLength(1);
  expect(calls[0]!.prompt).toContain(input.userText);
  expect(calls[0]!.prompt).not.toContain(input.concept);
  expect(calls[0]!.prompt).not.toContain(input.design);
  expect(calls[0]!.prompt).toContain('0, 0.125, 0.25');
  expect(calls[0]!.images[1]!.base64).toBe(sequence.jpeg.toString('base64'));
  expect(result?.action).toBe(5);
  expect(needsReworkWithQa(result,null)).toBe(true);
  expect(reworkPrompt(result!)).toContain(grade.actionEvidence);
  await tasteCheck(provider,{...input, latest:'adjust the text',sequence:undefined},[]);
  expect(calls[1]!.prompt).toContain(input.concept);
  expect(calls[1]!.prompt).toContain(input.design);
});
