import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { agentCutIsFinal, reworkBudgetMs, reviewableBuild } from "../src/studio/turn";
import { ffmpegPath } from "../src/modules/ezmotion/runtime";

const ctl = new AbortController().signal;

describe("delivery guards", () => {
  it("rework keeps 6 minutes for delivery and is skipped under 4", () => {
    expect(reworkBudgetMs(20 * 60_000)).toBe(12 * 60_000);
    expect(reworkBudgetMs(9 * 60_000)).toBe(0);
    expect(reworkBudgetMs(-1)).toBe(0);
  });
  it("a scratch cut shorter than the composition, or a clip it uses, is not the final video", async () => {
    const d = mkdtempSync(join(tmpdir(), "dg-"));
    writeFileSync(join(d, "index.html"), '<div data-composition-id="m" data-duration="15"><video src="media/clip-a.mp4"></video></div>');
    const ff = await ffmpegPath();
    if (!ff) return;
    const mk = (name: string, sec: number) => {
      execFileSync(ff, ["-v", "error", "-y", "-f", "lavfi", "-i", `color=c=black:s=64x64:d=${sec}`, join(d, name)]);
      return join(d, name);
    };
    expect(await agentCutIsFinal(mk("clip-a.mp4", 1), d, ctl)).toBe(false);
    expect(await agentCutIsFinal(mk("trim.mp4", 3), d, ctl)).toBe(false);
    expect(await agentCutIsFinal(mk("final.mp4", 14), d, ctl)).toBe(true);
  }, 30_000);
});

import { readFileSync as readKit } from "node:fs";
import { placeholderComposition } from "../src/studio/turn";
describe("placeholder guard", () => {
  it("catches the blank canvas and both sample ads, not a real composition", () => {
    for (const f of ["canvas.html", "punch-9x16.html", "punch-16x9.html"]) expect(placeholderComposition(readKit(new URL(`../src/studio/kit/punch/${f}`, import.meta.url), "utf8")), f).toBe(true);
    expect(placeholderComposition('<!-- PLACEHOLDER: replace --><div class="ln"><span class="t d">Fresh bread daily</span></div>')).toBe(false);
  });
});

it('does not ship a music-only camera preview in place of the auto-scored composition',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'camera-guard-'));
  const html=`<div id="camera"><audio id="music" src="bed.wav"></audio></div><script>move('focus',.4,.5,{rotation:0});</script>`;
  writeFileSync(join(dir,'index.html'),html);
  expect(await agentCutIsFinal(join(dir,'renders','preview.mp4'),dir,ctl)).toBe(false);
  writeFileSync(join(dir,'index.html'),html.replace('<audio','<audio data-sound-design="authored"'));
  expect(await agentCutIsFinal(join(dir,'renders','preview.mp4'),dir,ctl)).toBe(true);
});

it('a timed music bed still needs scoring when the preview is in the project root',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'root-preview-'));
  const html=`<audio id="music" src="assets/audio/music.wav"></audio><script>window.__cues=[{t:2.16,sfx:'shutter'}];</script>`;
  writeFileSync(join(dir,'index.html'),html);
  const preview=join(dir,'..','preview.mp4');
  expect(await agentCutIsFinal(preview,dir,ctl)).toBe(false);
  writeFileSync(join(dir,'index.html'),html+'<audio id="fx" src="fx.wav"></audio>');
  expect(await agentCutIsFinal(preview,dir,ctl)).toBe(true);
});

it("still reviews a finished draft when the builder uses up its round, not when it crashes or asks", () => {
  for (const error of ["round budget used up", "agent went silent"]) {
    const run = { ok: false, asked: false, error };
    expect(reviewableBuild(run, true)).toBe(true);
    expect(reviewableBuild(run, false)).toBe(false);
    expect(reviewableBuild({ ...run, asked: true }, true)).toBe(false);
    expect(reviewableBuild({ ...run, error: "spawn failed" }, true)).toBe(false);
  }
  expect(reworkBudgetMs(11 * 60_000)).toBe(0);
  expect(reworkBudgetMs(12 * 60_000)).toBe(4 * 60_000);
});

import { deliverySelection, freshReworkPrompt, reviewBudgetMs } from '../src/studio/turn';
import { changedComposition } from '../src/studio/project';
import { reviewSnapshot } from '../src/studio/review-snapshot';
import { mkdirSync, rmSync, utimesSync } from 'node:fs';

it('protects the full render window before starting even a first review', () => {
  const minute = 60_000;
  expect(reviewBudgetMs(5 * minute)).toBe(0);
  expect(reviewBudgetMs(6 * minute + 1000)).toBe(0);
  expect(reviewBudgetMs(8 * minute)).toBe(2 * minute);
  expect(reviewBudgetMs(15 * minute, 4)).toBe(0);
  expect(reviewBudgetMs(17 * minute, 4)).toBe(2 * minute);
});

it('hands a fresh worker the original constraints and later overrides before the director notes', async () => {
  // @ts-expect-error plain .mjs helper shared with the agent child process
  const { wantsSilence } = await import('../src/modules/ezmotion/agent/blank-check.mjs');
  const request = 'Keep the logo. No audio. Cream background.\n\nMake the background green instead.';
  const p = freshReworkPrompt(request, '', false, 'Fix the landing.');
  expect(p).toContain('./index.html');
  expect(p).toContain(request);
  expect(p.indexOf(request)).toBeLessThan(p.indexOf('Fix the landing.'));
  expect(wantsSilence(p)).toBe(true);
});

it('delivers the restored cut even when the rework saved a newer directory and an MP4', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'review-rollback-'));
  try {
    const good = join(dir, 'checked');
    const bad = join(dir, 'replacement');
    mkdirSync(good);
    const index = join(good, 'index.html');
    writeFileSync(index, 'reviewed');
    utimesSync(index, 1, 1);
    const rollback = await reviewSnapshot(dir, [good]);
    mkdirSync(bad);
    writeFileSync(join(bad, 'index.html'), 'unreviewed');
    expect(await rollback?.()).toBe(true);
    const newest = await changedComposition(dir, 0);
    expect(newest).toBe(bad);
    expect(deliverySelection(good, newest, 'bad.mp4')).toEqual({ comp: good, agentRel: null });
    expect(deliverySelection(null, newest, 'ok.mp4')).toEqual({ comp: bad, agentRel: 'ok.mp4' });
  } finally { rmSync(dir, {recursive:true, force:true}); }
});
