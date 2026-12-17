import { it, expect } from "vitest";
import { chromium } from "playwright";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { KIT_DIR } from "../src/studio/kit-install";
import { planGestures, renderGestures } from "../src/studio/sound-direction";
import { turnPrompt } from "../src/studio/brief";
import { leanTurnPrompt } from "../src/studio/lean-brief";

it("offers finishing on first builds in either mode", () => {
  for (const prompt of [leanTurnPrompt, turnPrompt])
    expect(
      prompt({ firstTurn: true, userText: "A short spot", attached: [] }),
    ).toContain("kit/finish.md");
});
const assets = (name: string, sfx = "reveal") =>
  planGestures([{ t: 1, name, sfx }], 5000, false).flatMap((p) =>
    p.score.layers.filter((l) => !l.mute).map((l) => l.asset.id),
  );
it("prioritizes material over a placeholder effect, but protects genuine hardware and deliberate stillness", () => {
  expect(assets("a raindrop on the roof", "metal")).toContain("foley-water-02");
  expect(assets("tea pours into the cup")).toContain("foley-water-01");
  expect(assets("folded linen slides onto the shelf")).toContain(
    "impact-soft-04",
  );
  expect(assets("silver latch clicks home", "metal")).toContain(
    "escapement-04",
  );
  expect(assets("water button", "tap")).not.toContain("foley-water-02");
  expect(assets("towels", "hold")).toEqual([]);
  expect(assets("guitar chord", "metal")).toEqual([]);
});
it("varies paper takes without changing the clock or changing a rerender", async () => {
  const make = () =>
    planGestures(
      [1, 2, 3].map((t) => ({ t, name: "envelope folds", sfx: "reveal" })),
      6000,
      false,
      "stationery",
    );
  const a = make();
  expect(
    new Set(
      a.map((e) => e.score.layers.find((l) => l.role === "Contact")?.asset.id),
    ).size,
  ).toBe(3);
  expect(a.map((e) => e.ms)).toEqual([1000, 2000, 3000]);
  expect(await renderGestures(a, 6000)).toEqual(
    await renderGestures(make(), 6000),
  );
});
it("an opt-in minimal pad is audible without a glass strike at every beat", async () => {
  const dir = await mkdtemp(join(tmpdir(), "oz-score-"));
  try {
    const path = join(dir, "score.json");
    await writeFile(
      path,
      JSON.stringify({
        duration: 4,
        bpm: 80,
        style: "minimal",
        seed: 53,
        music: true,
        sections: [{ from: 0, name: "soft", energy: 0.24 }],
      }),
    );
    await promisify(execFile)(
      process.execPath,
      [
        join(__dirname, "../src/modules/ezmotion/vendor/bin/score-synth.mjs"),
        path,
        dir,
      ],
      { env: { ...process.env, SCORE_ALLOW_MUSIC: "1" } },
    );
    const a = await readFile(join(dir, "music.wav"));
    let power = 0;
    for (let i = 44; i < a.length; i += 4) power += a.readInt16LE(i) ** 2;
    const rms = Math.sqrt(power / ((a.length - 44) / 4));
    expect(rms).toBeGreaterThan(50);
    for (const t of [0, 0.75, 1.5, 2.25, 3]) {
      let re = 0,
        im = 0;
      for (let k = 0; k < 4800; k++) {
        const x = a.readInt16LE(44 + (t * 48000 + k) * 4);
        re += x * Math.cos((k * Math.PI) / 10);
        im += x * Math.sin((k * Math.PI) / 10);
      }
      expect(Math.hypot(re, im) / 4800 / rms).toBeLessThan(0.05);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 30000);
const available = await chromium
  .launch()
  .then(async (b) => {
    await b.close();
    return true;
  })
  .catch(() => false);
it.runIf(available)(
  "preserves words, fits new square, tall and wide shots, rejects blocked space and maps both clocks",
  async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.addScriptTag({ path: join(KIT_DIR, "finish.js") });
      const check = await page.evaluate(() => {
        const { title, pace } = Reflect.get(window, "OzFinish");
        const out = [];
        for (const [w, h] of [
          [1080, 1080],
          [720, 1280],
          [1280, 720],
        ] as const) {
          const stage = document.createElement("div");
          stage.style.cssText = `position:relative;width:${w}px;height:${h}px`;
          document.body.append(stage);
          const options = {
            frame: [w, h],
            zone: [w * 0.05, h * 0.05, w * 0.9, h * 0.75],
            brand: "MOSS",
            line: "Explore the collection",
            ink: "#fefefe",
            field: "#ffffff",
          };
          const el = title(options);
          stage.append(el);
          const text = Array.from(
            el.querySelectorAll("text"),
          ) as SVGTextElement[];
          const box = el.getBoundingClientRect();
          out.push(
            text
              .slice(1)
              .map((n) => n.textContent)
              .join(" ") === options.line &&
              text.every((n, i) => {
                const r = n.getBoundingClientRect();
                return (
                  getComputedStyle(n).fill === "rgb(0, 0, 0)" &&
                  r.left >= box.left &&
                  r.right <= box.right &&
                  r.bottom <= box.bottom &&
                  r.top >=
                    (i ? text[i - 1]!.getBoundingClientRect().bottom : box.top)
                );
              }),
          );
          try {
            title({ ...options, avoid: [[0, 0, w, h]] });
            out.push(false);
          } catch {
            out.push(true);
          }
        }
        const edit = pace(1.55, 4.75);
        out.push(
          edit.at(1.55) < 0.5,
          edit.at(4.75) === 4.75,
          edit.at(5) === 5,
          pace(0.4, 4).at(0.2) === 0.2,
          pace(2, 4, { preserve: true }).at(2) === 2,
        );
        for (let i = 180; i >= 0; i--)
          out.push(Math.abs(edit.source(edit.at(i / 30)) - i / 30) < 1e-7);
        return out;
      });
      expect(check.every(Boolean)).toBe(true);
    } finally {
      await browser.close();
    }
  },
  30000,
);
