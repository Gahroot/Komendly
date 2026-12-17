/** Turn the picture's event clock into a single original Foley stem. No source media or agent round trip. */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  bank,
  scoreSound,
} from "../../../src/lib/reference-library/sound-score";
import {
  pcm,
  renderSound,
  wav,
} from "../../../src/lib/reference-library/sound-render";
import { studies } from "../../../src/lib/reference-library/sound-studies";
import type { PlannedCue } from "./frame-qa";
import { physicalActions } from "./physical-actions";
import { withSfxTrack } from "./sound-qa";

const hash = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
export async function readRecordedSound(id: string) {
  const asset = bank.get(id);
  if (!asset) throw Error("Unknown sound");
  const bytes = await readFile(
    new URL(`../modules/ezmotion/vendor/sfx/${asset.kit}`, import.meta.url),
  );
  if (hash(bytes) !== asset.sha256) throw Error("Invalid sound");
  return bytes;
}

// Evidence points to an editorial technique, never an instruction to replay the source clock.
const countPattern = /\b(countdown|three|two|one|[123])\b/;
const metalPattern =
  /\b(metal|metallic|machined|brass|steel|dial|gear|mechanical|ratchet|watch|timepiece|bezel|compass|escapement|clockwork)\b/;
const cameraActions = ["focus", "exposure", "eject"];
const gestures = [
  [/\b(focus|exposure|eject)\b/, "figure-03-8000", 6],
  [
    /\b(watch|bezel|timepiece|compass|escapement|clockwork)\b/,
    "figure-03-8000",
    3,
  ],
  [
    /\b(countdown|metal|metallic|machined|brass|steel|dial|gear|ratchet)\b/,
    "figure-03-8000",
    3,
  ],
  [/\b(logo|outro|end card|closing|resolve)\b/, "figure-03-40000", 4],
  [/\b(tap|touch|finger\w*|button|glass|click|detail)\b/, "figure-03-28000", 2],
  [
    /\b(carousel|cards?|paper|page|fan|deck|swipe)\b/,
    "linkedin-year-in-review-11000",
    2,
  ],
  [
    /\b(typing|type|input|reply|confirm\w*|counter|notification)\b/,
    "google-vids-0",
    3,
  ],
  [/\b(character|reaction|expression)\b/, "notion-ai-38000", 2],
  [/\b(snap|lock|assembly|joint|mechanical|select)\b/, "figure-03-8000", 3],
  [
    /\b(hero|reveal|riser|swell|drop|payoff|slam)\b/,
    "nba-on-nbc-process-14000",
    5,
  ],
  [/\b(impact|landing|hit)\b/, "figure-03-8000", 3],
  [/\b(glitch|scratch|rewind)\b/, "burst", 2],
  [/\b(shutter|camera|photo)\b/, "close", 2],
  [
    /\b(whip|slide|transition|move|zoom|whoosh|cut|wipe|scene)\b/,
    "grok-bot-68750",
    1,
  ],
] as const;

// Prefer the material that moves over a generic reveal or a neighbouring latch.
// Only use recordings available in the verified bank. Never turn a note into a click.
function materialFor(name: string, action: string) {
  if (cameraActions.includes(action) || /^(logo|outro|countdown)$/.test(action)) return;
  if (/\b(piano|flute|guitar|violin|melody|chord)\b/.test(name)) return "music";
  if (/\b(button|icon|toggle|screen|dial|switch|latch|seal|lock)\b/.test(name)) return;
  if (/\b(match head|wick|firewood|campfire)\b/.test(name)) return "fire";
  if (/\b(wiper|squeegee)\b/.test(name)) return "wipe";
  if (/\b(droplets?|raindrops?|splash|plip|water drop|bubbles?)\b/.test(name)) return "drop";
  if (action === "foley water" || /\b(water|liquid|juice|tea|coffee)\b/.test(name) &&
      /\b(pour\w*|swirl\w*|fill\w*|stream|drip\w*|touch\w*|flows?)\b/.test(name)) return "water";
  if (/\b(wind|gust|breeze)\b/.test(name) && !/\b(watch|clock|key|turn|up)\b/.test(name)) return "wind";
  if (/\b(towels?|fabric|laundry|ribbon|scarf|silk|cloth|linen)\b/.test(name)) return "fabric";
  if (/\bpaper\b/.test(name) && action === "tap") return "paperTap";
  if (/\b(paper|invoices?|index card|envelope|pages?)\b/.test(name)) return "paper";
}

export function planGestures(
  cues: PlannedCue[],
  duration: number,
  speech: boolean,
  context = "",
) {
  const hardware = cues.filter((c) =>
    metalPattern.test(`${c.name ?? ""} ${c.sfx}`.toLowerCase()),
  );
  const precision =
    /\b(?:watch|mechanical|clockwork|bezel|timepiece|compass|dial|escapement)\b/i.test(
      context,
    );
  // A glint on a rotating bevel is not a shutter. Some motion timelines use
  // camera verbs metaphorically, even when describing a physical dial assembly.
  const precisionObject = (precision || hardware.length >= 3) &&
    !/\b(camera|photograph|photo|lens|shutter|film|printer)\b/i.test(
      [context, ...cues.map(c => c.name)].join(" "),
    );
  const candidates = cues
    .slice(0, 200)
    .map(c => !precisionObject || !cameraActions.includes(c.sfx) ? c :
      { ...c, sfx: c.sfx === "exposure" ? "quiet" : "metal" })
    .flatMap((c) => {
      const ms = Math.round(c.t * 1000);
      const text = `${c.name ?? ""} ${c.sfx}`
        .toLowerCase()
        .replace(/[-_]/g, " ");
      if (
        !Number.isFinite(ms) ||
        ms < 0 ||
        ms >= duration - 90 ||
        /\b(hold|still|caption|subtitle|silent|pause|breath|quiet|none)\b/.test(
          text,
        )
      )
        return [];
      // An explicit action wins over incidental words in its description (e.g. “reveal: assembly”).
      const action = c.sfx.toLowerCase().replace(/[-_]/g, " ");
      const material = materialFor((c.name ?? "").toLowerCase().replace(/[-_]/g, " "), action);
      if (material === "music") return [];
      const match = material ? [null, "figure-03-8000", 4] as const :
        (action !== "transition" &&
          gestures.find(([pattern]) => pattern.test(action))) ||
        gestures.find(([pattern]) => pattern.test(text));
      if (!match) return [];
      const [, key, weight] = match;
      const study = studies.find((s) => s.id === key);
      const isCount =
        countPattern.test(text) &&
        /^(tap|countdown|lock|impact|hit)$/.test(c.sfx);
      const camera = cameraActions.includes(action);
      const mechanical =
        !material && !camera &&
        !isCount &&
        !/\b(button|screen|cursor|swipe|ui|app|phone)\b/.test(text) &&
        (precision || hardware.some((h) => Math.abs(h.t - c.t) < 3.5));
      const metal =
        mechanical &&
        (/^(metal|tap|lock|impact|hit|snap|assembly)$/.test(action) ||
          key === "figure-03-8000");
      const design = material || isCount || metal ? "lock" : (study?.design ?? key);
      // A travel-only gesture needs an approach. Never manufacture an attack on a hold.
      if (design === "soften" && ms < 250) return [];
      return [
        {
          ms, material,
          weight: metal && action === "lock" ? 5 : weight,
          design,
          isCount,
          camera,
          mechanical,
          kind: action,
          metal,
          studyId: isCount || metal ? "figure-03-8000" : study?.id,
          action: text.slice(0, 100),
        },
      ];
    })
    .sort((a, b) => b.weight - a.weight || a.ms - b.ms);
  const chosen: typeof candidates = [];
  for (const c of candidates) {
    if (
      chosen.some(
        (p) =>
          Math.abs(p.ms - c.ms) <
          (c.camera || p.camera
            ? c.camera && p.camera
              ? 150
              : 260
            : speech
              ? 1350
              : p.isCount && c.isCount
                ? 300
                : p.metal || c.metal
                  ? 500
                  : 780),
      )
    )
      continue;
    chosen.push(c);
    if (
      chosen.length >=
      Math.min(64, Math.ceil(duration / (speech ? 2100 : 1350)))
    )
      break;
  }
  return chosen
    .sort((a, b) => a.ms - b.ms)
    .map((c, i, list) => {
      const gap = c.ms - (list[i - 1]?.ms ?? -200);
      // One high point per phrase. A repeated payoff gets a smaller material, not another trailer drop.
      const repeat =
        c.design === "lift" &&
        list.slice(0, i).some((p) => p.design === "lift" && p.ms > c.ms - 6000);
      const restrained =
        c.design === "lift" && (speech || repeat || c.ms < 450);
      const design = restrained ? "lock" : c.design;
      const lead = Math.min(
        c.ms,
        Math.round(gap * 0.62),
        design === "lift"
          ? 1450
          : design === "soften"
            ? 960
            : design === "reply"
              ? 650
              : 460,
      );
      const from = Math.max(
        0,
        c.ms - Math.max(lead + 200, design === "lift" ? 1600 : 600),
      );
      const until = Math.min(duration, c.ms + 2200);
      const mechanical = c.mechanical;
      const rank = list.slice(0, i).filter((p) => p.metal).length;
      const stop = /\b(lock|latch|detent|stop|snap)\b/.test(c.action);
      const physical = (
        edge: string,
        body: string,
        gain: number,
        bodyGain: number,
        delay = 0,
      ) => [
        { role: "Travel", mute: true },
        { role: "Contact", sound: edge, gain },
        { role: "Weight", sound: body, gain: bodyGain, offset: delay },
      ];
      // A soft landing and a real texture. The ambience is deliberately below
      // the foreground, especially when the event is a single drop.
      // Rotate within a suitable family, never across unrelated materials.
      // A stable starting take keeps rerenders and backward seeks repeatable.
      const take = (family: string, ...ids: string[]) => {
        const prior = list.slice(0,i).filter(p => p.material === c.material && p.design === c.design).length;
        const seed = createHash("sha256").update(context + ":" + family).digest()[0]!;
        return ids[(seed + prior) % ids.length]!;
      };
      const edits =
        c.material === "fire" ? physical("foley-fire-02", "impact-soft-04", -22, -30) :
        c.material === "paperTap" ? physical("impact-soft-04", "paper-01", -22, -31) :
        c.material === "drop" ? physical("foley-water-02", "foley-water-01", -18, -35) :
        c.material === "water" ? physical("foley-water-01", "foley-water-02", -18, -31) :
        c.material === "wind" ? physical("foley-wind-01", "whoosh-soft-04", -21, -28) :
        c.material === "wipe" ? physical("whoosh-soft-03", "foley-water-01", -21, -33) :
        c.material === "fabric" ? physical("impact-soft-04", take("air", "whoosh-soft-02", "whoosh-soft-03"), -19, -27) :
        c.material === "paper" ? physical(take("paper", "paper-02", "paper-03", "paper-04"), "impact-soft-04", -19, -27) :
        c.kind === "focus"
          ? physical("camera-drive-01", "escapement-02", -13, -16, 480)
          : c.kind === "exposure"
            ? physical("shutter-03", "snap-02", -6, -11)
            : c.kind === "eject"
              ? physical("camera-drive-02", "camera-drive-03", -10, -15, 435)
              : c.metal
                ? [
                    {
                      role: "Travel",
                      sound: stop
                        ? "escapement-07"
                        : rank === 1
                          ? "escapement-06"
                          : "escapement-08",
                      gain: stop ? -17 : -25,
                      offset: stop ? -100 : 50,
                    },
                    {
                      role: "Contact",
                      sound: stop
                        ? "escapement-04"
                        : ["escapement-01", "escapement-02", "escapement-03"][
                            rank % 3
                          ],
                      gain: stop ? -12 : -15,
                    },
                    {
                      role: "Weight",
                      sound: "escapement-02", gain: -23, offset: 12, mute: !stop,
                    },
                  ]
                : design === "soften" &&
                    (mechanical || list.some((p) => p.camera || p.metal))
                  ? [
                      { role: "Body", mute: true },
                      { role: "Brush", mute: true },
                      { role: "Air", gain: -26 },
                    ]
                  : c.isCount
                    ? [
                        { role: "Travel", mute: true },
                        {
                          role: "Contact",
                          sound: ["click-03", "click-05", "click-06"][i % 3],
                          gain: -12,
                        },
                        {
                          role: "Weight",
                          sound: "impact-soft-04",
                          gain: -13,
                        },
                      ]
                    : design === "lift" && list.some((p) => p.camera)
                      ? [
                          { role: "Build", mute: true },
                          { role: "Body", sound: "paper-03", gain: -20 },
                          { role: "Release", mute: true },
                        ]
                      : design === "lift" && mechanical
                        ? [
                            { role: "Build", sound: "swell-03", gain: -20 },
                            { role: "Body", sound: "escapement-08", gain: -21 },
                            { role: "Release", mute: true },
                          ]
                        : design === "lift" && !/\b(trailer|cinematic|epic|dramatic|shimmer)\b/i.test(context + " " + c.action)
                          ? [
                              { role:"Build", mute:true },
                              { role:"Body", sound:take("lift", "swell-01", "swell-02", "swell-03"), gain:-19 },
                              { role:"Release", mute:true },
                            ]
                        : design === "surface"
                          ? [
                              { role: "Brush", mute: true },
                              { role: "Contact", sound:take("touch", "click-03", "click-05", "click-06"), gain:-20 },
                              { role: "Body", gain: -18 },
                            ]
                          : design === "soften"
                            ? [{ role: "Brush", mute: true }]
                            : design === "paper"
                              ? [
                                  {
                                    role: "Turn",
                                    sound: i % 2 ? "paper-03" : "paper-02",
                                  },
                                ]
                              : undefined;
      const score = scoreSound({
        design,
        edits,
        ...(c.camera ? { bedDuckDb: 8 } : {}),
        studyId: restrained ? "figure-03-8000" : c.studyId,
        speech,
        durationMs: Math.max(500, until - from),
        landMs: c.ms - from,
        leadMs: Math.max(40, lead),
      });
      return { ...c, design, studyId: score.study?.id, from, score };
    });
}

export async function renderGestures(
  plan: ReturnType<typeof planGestures>,
  duration: number,
) {
  const samples = new Float32Array(duration * 48);
  const cache = new Map<string, Promise<Uint8Array>>();
  for (const [i, event] of plan.entries()) {
    const audio = pcm(
      await renderSound(event.score, (id) => {
        if (!cache.has(id)) cache.set(id, readRecordedSound(id));
        return cache.get(id)!;
      }),
    );
    const start = event.from * 48;
    const previous = plan[i - 1],
      next = plan[i + 1];
    const first = previous ? Math.max(0, (previous.ms + 150) * 48 - start) : 0;
    const end = Math.min(
      samples.length - start,
      audio.length,
      // A puddle recording is not a tiny drop. Keep its contact and short tail.
      (event.ms + (event.material === "drop" ? 290 : event.material === "paperTap" ? 180 : Infinity)) * 48 - start,
      next && !event.camera ? (next.ms - 140) * 48 - start : Infinity,
    );
    const level = event.camera
      ? 1
      : event.weight === 1
        ? 0.64
        : previous?.design === event.design
          ? 0.77
          : 1;
    // Soften close, small props only. Don't filter music, speech or the master.
    let body = 0;
    for (let j = first; j < end; j++) {
      if (event.material && event.material !== "wind") {
        body += 0.28 * (audio[j]! - body);
        audio[j] = body;
      }
      const fade = Math.min(1, (j - first) / 240, (end - j) / 2400);
      samples[start + j] = samples[start + j]! + level * fade * audio[j]!;
    }
  }
  let peak = 0;
  for (const v of samples) peak = Math.max(peak, Math.abs(v));
  if (!Number.isFinite(peak) || peak < 0.001) return null;
  if (peak > 0.74)
    for (let n = 0; n < samples.length; n++)
      samples[n] = (samples[n]! * 0.74) / peak;
  return wav(samples);
}

export function skipEffects(text: string) {
  return /\b(?:no|without|skip|remove|mute|zero)\s+(?:any |the |all |extra |added |background )*(?:sfx|effects|audio|sound(?:s|track)?|foley)\b|\b(?:silent|muted)\b|\b(?:voice(?:over)?|narration|music|dialogue|original audio) only\b|\b(?:keep|preserve|leave) (?:the )?(?:original |existing )?(?:audio|mix|soundtrack)\b/i.test(
    text,
  );
}
const owned =
  /(?:\n  )?<audio\b[^>]*\bsrc="audio\/ozzy-sfx-[a-f0-9]{16}\.wav"[^>]*data-ozzy-sound="1"[^>]*>\s*<\/audio>/gi;
export const effectsTrack =
  /<audio\b[^>]*\b(?:id|src)\s*=\s*["'][^"']*(?:foley|sfx|effects|\bfx\b|whoosh|impact|riser|shutter|click|stinger)[^"']*["']/i;

// Only automate an explicitly named, otherwise untouched music stem. Never lower a video/voice mix.
export function shapeMusic(
  html: string,
  plan: ReturnType<typeof planGestures>,
  duration: number,
  finalHoldMs?: number,
) {
  return html.replace(/<audio\b[^>]*>/gi, (tag) => {
    if (
      !/\bid=['"]music['"]/i.test(tag) ||
      (tag.includes("data-volume=") && !plan.some((e) => e.camera)) ||
      /data-automation|(?:^|\s)volume=|voice|narrat|speech|dialog|mixed|master/i.test(
        tag,
      )
    )
      return tag;
    const start = Number(tag.match(/data-start=['"]([\d.]+)['"]/i)?.[1] ?? 0);
    const length = Number(
      tag.match(/data-duration=['"]([\d.]+)['"]/i)?.[1] ?? duration / 1000,
    );
    if (start !== 0 || length < duration / 1000 - 0.05) return tag;
    const base = Math.min(
      Number(tag.match(/data-volume=["']([\d.]+)["']/)?.[1] ?? 1),
      plan.some((e) => e.score.input.speech)
        ? 0.19
        : plan.some((e) => e.camera)
          ? 0.43
          : 0.54,
    );
    if (!(base > 0)) return tag;
    const points = [{ t: 0, v: base }];
    for (const e of plan) {
      const d = e.score.ducking;
      const low = base * 10 ** (-Math.min(9, d.db) / 20);
      if (e.camera) {
        const end =
          e.ms + (e.kind === "eject" ? 960 : e.kind === "focus" ? 480 : 225);
        for (const [ms, v] of [
          [e.ms - 180, base],
          [e.ms - 30, low],
          [end, low],
          [end + 190, base],
        ] as const) {
          if (ms / 1000 > points.at(-1)!.t && ms / 1000 < length - 0.45)
            points.push({ t: ms / 1000, v });
        }
        continue;
      }
      for (const [ms, v] of [
        [d.startMs, base],
        [d.lowMs, low],
        [d.holdMs, low],
        [d.releaseMs, base],
      ] as const) {
        const t = (e.from + ms) / 1000;
        if (
          t > points.at(-1)!.t &&
          t < length - 0.45 &&
          (finalHoldMs === undefined || t < finalHoldMs / 1000 - 0.18)
        )
          points.push({ t, v: Math.round(v * 1000) / 1000 });
      }
    }
    // Don't add another beat during a held end card.
    if (
      finalHoldMs !== undefined &&
      finalHoldMs > 0 &&
      finalHoldMs < duration - 450
    ) {
      const t = finalHoldMs / 1000;
      if (t - 0.16 > points.at(-1)!.t)
        points.push({ t: t - 0.16, v: points.at(-1)!.v });
      if (t > points.at(-1)!.t)
        points.push({ t, v: Math.min(base * 0.38, points.at(-1)!.v) });
    }
    const tail = Math.max(points.at(-1)!.t + 0.001, length - 0.8);
    if (tail < length) points.push({ t: tail, v: points.at(-1)!.v });
    points.push({ t: length, v: 0 });
    const lane = JSON.stringify({
      version: 1,
      lanes: [{ target: "volume", points }],
    });
    return tag.replace(
      /(\/?>)$/,
      ` data-ozzy-bed="${hash(Buffer.from(lane)).slice(0, 16)}" data-automation='${lane}'$1`,
    );
  });
}

export async function directSound(
  dir: string,
  cues: PlannedCue[],
  options: { text: string; speech: boolean; clockRead?: boolean },
) {
  const file = join(dir, "index.html");
  const original = await readFile(file, "utf8");
  const html = original
    .replace(owned, "")
    .replace(
      / data-ozzy-bed="([a-f0-9]{16})" data-automation='([^']+)'/g,
      (whole, id, lane) =>
        hash(Buffer.from(lane)).slice(0, 16) === id ? "" : whole,
    );
  const root = html.match(/<[a-z][\w:-]*\b[^>]*\sdata-composition-id\s*=[^>]*>/i)?.[0];
  const duration = Math.round(
    Number(root?.match(/\bdata-duration\s*=\s*["']([\d.]+)["']/i)?.[1]) * 1000,
  );
  const save = async (updated: string) => {
    if (updated === original) return;
    const tmp = join(dir, `.ozzy-${randomUUID()}.tmp`);
    await writeFile(tmp, updated, { flag: "wx" });
    await rename(tmp, file);
  };
  if (
    process.env.STUDIO_AUTO_SFX === "0" ||
    skipEffects(options.text) ||
    effectsTrack.test(html) ||
    /<audio\b[^>]*\bdata-sound-design=["']authored["']/i.test(html) ||
    /<meta\b[^>]*\bmixed with [^>]*sound effects/i.test(html)
  ) {
    await save(html);
    return { added: false, cues: 0, reason: "off or authored" };
  }
  if (!(duration >= 500 && duration <= 180000))
    return { added: false, cues: 0, reason: "duration out of range" };
  const speech =
    options.speech ||
    /<(?:video\b|audio\b[^>]*(?:voice|dialog|speech|\bvo\b|narrat|tts))/i.test(
      html,
    );
  cues = physicalActions(html, cues);
  const plan = planGestures(cues, duration, speech, options.text);
  if (!plan.length) {
    if (cues.length || options.clockRead) await save(html);
    return { added: false, cues: 0, reason: "no gestures" };
  }
  const audio = await renderGestures(plan, duration);
  if (!audio) return { added: false, cues: 0, reason: "inaudible" };
  const notes = JSON.stringify(
    {
      durationMs: duration,
      speech,
      cues: plan.map((e) => ({
        t: e.ms / 1000,
        action: e.action,
        offsetMs: e.from,
        input: e.score.input,
        layers: e.score.layers
          .filter((l) => !l.mute)
          .map((l) => ({
            role: l.role,
            asset: l.asset.id,
            anchorMs: e.from + l.anchorMs,
            gainDb: l.gainDb,
          })),
      })),
    },
    null,
    2,
  );
  const base = `audio/ozzy-sfx-${createHash("sha256").update(audio).update(notes).digest("hex").slice(0, 16)}`;
  await mkdir(join(dir, "audio"), { recursive: true });
  for (const [ext, bytes] of [
    ["wav", audio],
    ["json", Buffer.from(notes)],
  ] as const) {
    const path = join(dir, `${base}.${ext}`);
    try {
      await writeFile(path, bytes, { flag: "wx" });
    } catch (err) {
      if (
        (err as NodeJS.ErrnoException).code !== "EEXIST" ||
        !(await readFile(path)).equals(bytes)
      )
        throw err;
    }
  }
  const tag = `<audio id="sfx" src="${base}.wav"`;
  const updated = withSfxTrack(
    shapeMusic(
      html,
      plan,
      duration,
      cues
        .map((c) => Math.round(c.t * 1000))
        .filter(
          (ms, i) =>
            ms > plan.at(-1)!.ms &&
            ms >= duration * 0.55 &&
            /^hold$/i.test(cues[i]!.sfx),
        )
        .sort((a, b) => a - b)[0],
    ),
    `${base}.wav`,
    duration / 1000,
  ).replace(tag, `${tag} data-ozzy-sound="1"`);
  await save(updated);
  return { added: true, cues: plan.length };
}
