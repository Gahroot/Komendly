#!/usr/bin/env node
// Testimonial ad from a talking clip, built on kit/starters/testimonial-clip.html: transcribe, cut (fillers and pauses
// out; variant B opens mid-story on the strongest line), fill the starter's DATA, copy clip/face/logo/mascot/ads/music/
// fonts. One ready composition folder per (variant, ratio). You write the spec (the words); this does the craft.
//   node kit/bin/testimonial.mjs <spec.json> [--only a|b] [--ratio 9:16|16:9] [--no-declare]
// spec.json (paths relative to the current folder, the project root):
// {
//   "clip": "uploads/clip.mp4",
//   "variants": ["a", "b"],            // a = raw clip + captions + lower third + end card; b = framed (hook, pops, bridge)
//   "ratios": ["9:16", "16:9"],
//   "folder": "ad-{variant}/{ratio}",  // optional; {ratio} becomes 9x16 / 16x9
//   "start": "We actually closed within 24 hours",   // B opens on this spoken line (else: the strongest result line)
//   "keep": null,                      // optional own spans in source seconds ("6.8-11.1,0-4.5", or { "a": ..., "b": ... }),
//                                      // used only when it keeps >= 75% of the spoken words (the full story is the point of a testimonial)
//   "hook": "Lighting installer closed $5,000 in 24 hours.",   // or { "kicker": "...", "lines": ["closed [$5,000]", "_in [24 hours.]_"] }
//   "pops": ["24 hours", "$5,000"],    // spoken phrases that pop as big numbers (or starter objects { word, label, nth })
//   "person": { "name": "Max Sherrod", "line1": "MaxteriorsLighting.com", "line2": "Birmingham, MI" },
//   "bridge": { "lines": "He put in his website. Got 10 ads in minutes. Free.", "site": "maxteriorslighting.com", "button": "Get my free ads →", "sub": "No card needed.", "label": "[★] Max's real ads, made from his website" },
//   "ads": ["content/maxteriorslighting.com/ad-1.jpg", "..."],   // up to 4 real images for the cards beat
//   "cta": "Get your free ad pack at komendly.com/free-ads",     // or { "headline": "...", "button": "...", "sub": "..." }
//   "ctaSub": "[10 free ads] · No card needed",
//   "brand": { "name": "Komendly", "logo": "brand/extras/komendly-mark.svg", "logoHasName": false, "pixelLogo": true,
//              "colors": [{ "hex": "#ffcf4a", "role": "accent" }, { "hex": "#0c0820", "role": "bg" }], "fonts": { "display": "Fraunces", "text": "Host Grotesk" } },
//   "mascot": { "files": ["brand/extras/ozzy-creator-focused.png", "brand/extras/ozzy-joyful-happy.png", "brand/extras/ozzy-classic-happy.png"], "pixel": true },
//   "world": "pixel",                  // pixel (stepped hills, pixel moon) or soft
//   "photos": [],                      // brand photos when there is no mascot
//   "music": "auto",                   // a kit music id, a file path, "auto" (upbeat library track), null, or { "a": ..., "b": ... }
//   "captions": { "font": "Host Grotesk" },   // optional: captions are always a heavy kit sans unless set here
//   "endHold": 6, "focus": { "tall": "50% 45%", "wide": "50% 25%" }
// Pacing is guarded: bridge.<type|cards|offer>.hold (extra seconds) is clamped to 0.5 s and endHold to 4-6 s.
// }
// Prints one JSON line per video: { ok, folder, variant, ratio, seconds, warnings } and merges them into ./deliverables.json.
import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { findBinary } from "./footage-lib.mjs";
import { bridgeFrom, bridgeSeconds, bridgeStart, clampPacing, ctaFrom, cutTimes, hookFrom, mascotRoles, musicPoints, paletteVars, planCut, personAfterHook, resolvePops, fillStarter } from "./testimonial-lib.mjs";

const run = promisify(execFile);
const HERE = dirname(fileURLToPath(import.meta.url));
const KIT = resolve(HERE, "..");
const VENDOR = resolve(KIT, "..", "..", "modules", "ezmotion", "vendor"); // source tree only
const args = process.argv.slice(2);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const fail = (error) => { console.log(JSON.stringify({ ok: false, error })); process.exit(1); };
const specFile = args.find((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--") || (i === 0 && !a.startsWith("--")));
if (!specFile || !existsSync(specFile)) fail("usage: node kit/bin/testimonial.mjs <spec.json> [--only a|b] [--ratio 9:16|16:9] [--no-declare]");
const spec = JSON.parse(readFileSync(specFile, "utf8"));
if (!spec.clip || !existsSync(spec.clip)) fail(`clip not found: ${spec.clip}`);
const SIZES = { "9:16": [1080, 1920], "16:9": [1920, 1080] };
const variants = (opt("--only") ? [opt("--only")] : spec.variants ?? [spec.variant ?? "b"]).map((v) => String(v).toLowerCase());
const ratios = opt("--ratio") ? [opt("--ratio")] : spec.ratios ?? [spec.ratio ?? "9:16"];
for (const r of ratios) if (!SIZES[r]) fail(`ratio ${r}: this starter makes 9:16 and 16:9 only`);
for (const v of variants) if (!["a", "b"].includes(v)) fail(`variant ${v}: use a (raw) or b (framed)`);

const first = (...ps) => ps.find((p) => p && existsSync(p));
const ffmpeg = process.env.HYPERFRAMES_FFMPEG_PATH?.trim() || (await findBinary("ffmpeg"));
const ffprobe =
  process.env.HYPERFRAMES_FFPROBE_PATH?.trim() ||
  (ffmpeg && /ffmpeg(\.exe)?$/.test(ffmpeg) ? ffmpeg.replace(/ffmpeg(\.exe)?$/, "ffprobe$1") : null) ||
  (await findBinary("ffprobe")) ||
  "ffprobe";
if (!ffmpeg) fail("ffmpeg not found");
const node = (script, a) => run(process.execPath, [join(HERE, script), ...a], { maxBuffer: 1 << 26, timeout: 15 * 60_000 }).then((r) => JSON.parse(r.stdout.trim().split("\n").pop()));
const size = async (f) => { const r = await run(ffprobe, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", f], { timeout: 30_000 }).catch(() => ({ stdout: "" })); const [w, h] = r.stdout.trim().split(",").map(Number); return w && h ? `${w}:${h}` : "1:1"; };

// fonts: kit/fonts/<file>, kit/fonts/<dir>/<file> (installed kit) or the vendored library (source tree)
const fontsDir = first(join(KIT, "fonts", "fonts.json")) ? join(KIT, "fonts") : join(VENDOR, "fonts");
const fontList = (() => { try { return JSON.parse(readFileSync(join(fontsDir, "fonts.json"), "utf8")); } catch { return []; } })();
const fontFile = (file) => { const dir = file.replace(/-(normal|italic)\.woff2$/, ""); return first(join(KIT, "fonts", file), join(KIT, "fonts", dir, file), join(VENDOR, "fonts", dir, file)); };
const familyFiles = (family) => fontList.find((f) => f.family.toLowerCase() === String(family ?? "").toLowerCase())?.files ?? [];

// music: library id, a file, "auto" (an upbeat, punchy, ad-friendly library track), or one per variant
async function pickMusic(want) {
  if (want === null || want === false) return null;
  if (typeof want === "string" && want !== "auto" && existsSync(want)) return { src: want, name: basename(want) };
  const lib = first(join(KIT, "bin", "music.mjs"), join(VENDOR, "bin", "music.mjs"));
  if (!lib) return null;
  const m = await import(pathToFileURL(lib).href);
  const dir = m.libraryDir();
  const tracks = m.loadTracks(dir);
  const t = tracks.find((x) => x.id === want) ?? m.rank(tracks, ["upbeat", "punchy", "playful", "launch", "local service"], { energy: 4, seconds: 30 })[0];
  return t ? { src: join(dir, t.file), name: t.file, credit: t.credit } : null;
}

// 1. words (once per clip)
const stem = basename(spec.clip).replace(/\.[^.]+$/, "").replace(/[^a-z0-9-]+/gi, "-");
mkdirSync("work", { recursive: true });
const wordsFile = join("work", `${stem}.words.json`);
if (!existsSync(wordsFile)) {
  const t = await node("transcribe.mjs", [spec.clip, "--out", wordsFile]).catch((e) => ({ ok: false, error: String(e?.stderr || e?.message || e).slice(-400) }));
  if (!t.ok) fail(`transcribe: ${t.error}`);
}
const doc = JSON.parse(readFileSync(wordsFile, "utf8"));
const declared = [];

for (const variant of variants) {
  // 2. the cut for this variant
  const plan = planCut(doc.words, { variant, start: spec.start ?? null, keep: spec.keep ?? null, allowShort: process.env.STUDIO_ALLOW_SHORT === "1", duration: doc.duration ?? Infinity });
  const music = await pickMusic(spec.music && typeof spec.music === "object" ? spec.music[variant] ?? "auto" : spec.music ?? "auto");
  const keepFile = join("work", `${stem}-${variant}.keep.json`);
  writeFileSync(keepFile, JSON.stringify({ keep: plan.spans }));
  const cutOut = join("work", `${stem}-${variant}-cut.mp4`);
  const c = await node("cut.mjs", [spec.clip, "--keep", keepFile, "--words", wordsFile, "--out", cutOut]).catch((e) => ({ ok: false, error: String(e?.stderr || e?.message || e).slice(-400) }));
  if (!c.ok) fail(`cut: ${c.error}`);
  const cut = JSON.parse(readFileSync(c.words, "utf8"));
  const warnings = [...plan.warnings];
  const { pops, missing } = resolvePops(cut.words, spec.pops ?? []);
  if (missing.length) warnings.push(`pops not said in the cut: ${missing.join(", ")}`);

  for (const ratio of ratios) {
    const [W, H] = SIZES[ratio];
    const folder = String(spec.folder ?? "ad-{variant}/{ratio}").replace("{variant}", variant).replace("{ratio}", ratio.replace(":", "x"));
    const assets = join(folder, "assets");
    mkdirSync(assets, { recursive: true });
    mkdirSync(join(folder, "kit", "fonts"), { recursive: true });
    const put = (src) => { if (!src || !existsSync(src)) { if (src) warnings.push(`missing file: ${src}`); return null; } const name = basename(src).replace(/[^a-z0-9._@-]+/gi, "-"); copyFileSync(src, join(assets, name)); return `assets/${name}`; };
    copyFileSync(cutOut, join(assets, "clip-cut.mp4"));
    await run(ffmpeg, ["-v", "error", "-y", "-ss", String(Math.min(1, (cut.duration || 2) / 3)), "-i", cutOut, "-frames:v", "1", "-q:v", "3", join(assets, "face.jpg")]).catch(() => warnings.push("no face still"));
    for (const f of ["fraunces-normal.woff2", "fraunces-italic.woff2", "host-grotesk-normal.woff2"]) { const p = fontFile(f); if (p) copyFileSync(p, join(folder, "kit", "fonts", f)); else warnings.push(`font missing: ${f}`); }

    // brand: colours -> starter vars, fonts -> @font-face for vendored families
    const B = spec.brand ?? {};
    const vars = paletteVars(B.colors);
    let fontCss = "";
    for (const [role, v, fallback] of [["display", "--display", "Georgia, serif"], ["text", "--text", "system-ui, sans-serif"]]) {
      const fam = B.fonts?.[role];
      const files = familyFiles(fam);
      if (!fam || !files.length) continue;
      for (const f of files) { const p = fontFile(f.file); if (!p) continue; copyFileSync(p, join(folder, "kit", "fonts", f.file)); fontCss += `  @font-face { font-family: "${fam}"; src: url("kit/fonts/${f.file}") format("woff2"); font-style: ${f.style}; font-weight: ${f.weight}; font-display: block; }\n`; }
      vars[v] = `"${fam}", ${fallback}`;
    }
    // a brand font file the agent supplied (not in the kit): copied and declared under its family name
    for (const [role, v, fallback] of [["display", "--display", "Georgia, serif"], ["text", "--text", "system-ui, sans-serif"]]) {
      const file = B.fonts?.files?.[role], fam = B.fonts?.[role];
      if (!file || !fam || familyFiles(fam).length) continue;
      const src = put(file);
      if (!src) continue;
      fontCss += `  @font-face { font-family: "${fam}"; src: url("${src}") format("${extname(file) === ".ttf" ? "truetype" : extname(file) === ".otf" ? "opentype" : "woff2"}"); font-weight: 100 900; font-display: block; }\n`;
      vars[v] = `"${fam}", ${fallback}`;
    }
    // captions: a heavy readable sans whatever the brand's body font is (Host Grotesk, in the starter); only an explicit override changes it
    const capFam = spec.captions?.font;
    if (capFam && familyFiles(capFam).length) {
      for (const f of familyFiles(capFam)) { const p = fontFile(f.file); if (!p) continue; copyFileSync(p, join(folder, "kit", "fonts", f.file)); fontCss += `  @font-face { font-family: "${capFam}"; src: url("kit/fonts/${f.file}") format("woff2"); font-style: ${f.style}; font-weight: ${f.weight}; font-display: block; }\n`; }
      vars["--caption"] = `"${capFam}", system-ui, sans-serif`;
    } else if (capFam) warnings.push(`captions.font ${capFam} is not a kit font: kept Host Grotesk`);
    const logo = put(B.logo);
    const mfiles = (Array.isArray(spec.mascot) ? spec.mascot : spec.mascot?.files ?? []).filter(Boolean);
    const roles = spec.mascot?.guide ? { guide: spec.mascot.guide, cheer: spec.mascot.cheer, end: spec.mascot.end } : mascotRoles(mfiles);
    const mascot = roles ? { guide: put(roles.guide), cheer: put(roles.cheer), end: put(roles.end), pixel: Boolean(spec.mascot?.pixel) } : null;
    const photos = (spec.photos ?? []).map((p) => (typeof p === "string" ? { src: put(p) } : { ...p, src: put(p.src) })).filter((p) => p.src);
    const ads = [];
    for (const a of (spec.ads ?? []).slice(0, 4)) { const src = typeof a === "string" ? a : a.src; const r = typeof a === "object" && a.ratio ? a.ratio : await size(src); const p = put(src); if (p) ads.push({ src: p, ratio: r }); }

    // timing: bridge from the end of speech; end card holds endHold seconds
    const framed = variant === "b";
    const paced = clampPacing(framed ? bridgeFrom(spec.bridge, { site: spec.bridge?.site ?? spec.person?.line1 ?? "", images: ads }) : null, spec.endHold ?? (framed ? 6 : 5));
    const bridge = paced.bridge;
    if (ratio === ratios[0]) warnings.push(...paced.warnings);
    if (framed && bridge?.cards && !ads.length && !photos.length) warnings.push("bridge cards beat skipped: no ads or photos given");
    const T0 = bridgeStart(cut.words, cut.duration);
    const endAt = T0 + bridgeSeconds(bridge, ads.length > 0 || photos.length > 0);
    const duration = Math.round((endAt + paced.endHold) * 100) / 100;
    const musicFile = music ? put(music.src) : null;
    const hook = framed ? hookFrom(spec.hook) : null;
    const placed = personAfterHook(spec.person?.name ? { ...spec.person, photo: "assets/face.jpg" } : null, hook);
    if (placed.warning && ratio === ratios[0]) warnings.push(placed.warning);
    const cta = ctaFrom(spec.cta);
    if (cta && spec.ctaSub) cta.sub = spec.ctaSub;
    const data = {
      mode: framed ? "framed" : "raw",
      brand: { name: B.name ?? "", logo, logoHasName: Boolean(B.logoHasName), pixelLogo: Boolean(B.pixelLogo) },
      world: spec.world ?? (mascot?.pixel ? "pixel" : "soft"),
      mascot,
      photos,
      clip: { cuts: cutTimes(cut.spans), focusTall: spec.focus?.tall ?? "50% 45%", focusWide: spec.focus?.wide ?? "50% 25%" },
      words: cut.words.map(({ text, start, end }) => ({ text, start, end })),
      pops,
      hook,
      person: placed.person,
      bridge,
      cta,
    };
    const html = fillStarter(readFileSync(join(KIT, "starters", "testimonial-clip.html"), "utf8"), {
      width: W, height: H, duration, clipSeconds: cut.duration,
      music: musicFile ? { src: musicFile, points: musicPoints(T0, endAt, variant) } : null,
      vars, fontCss, data,
    });
    writeFileSync(join(folder, "index.html"), html);
    const label = `${framed ? "B: framed" : "A: raw clip"} · ${ratio}`;
    declared.push({ label, composition: folder, ratio });
    console.log(JSON.stringify({ ok: true, folder, variant, ratio, seconds: duration, clipSeconds: cut.duration, spokenKept: Math.round(plan.coverage * 100) / 100, bridgeAt: Math.round(T0 * 100) / 100, endCardAt: Math.round(endAt * 100) / 100, spans: cut.spans, pops: pops.length, ...(music?.credit ? { musicCredit: music.credit } : {}), warnings }));
  }
}

if (!args.includes("--no-declare")) {
  const f = "deliverables.json";
  let cur = { videos: [] };
  try { cur = JSON.parse(readFileSync(f, "utf8")); } catch { /* new */ }
  const keep = (cur.videos ?? []).filter((v) => !declared.some((d) => d.composition === v.composition));
  writeFileSync(f, `${JSON.stringify({ ...cur, videos: [...keep, ...declared] }, null, 2)}\n`);
}
