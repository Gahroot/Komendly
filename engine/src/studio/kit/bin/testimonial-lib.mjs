// Pure helpers for kit/bin/testimonial.mjs: spoken-phrase matching, the A/B cut plans, number pops, headline markup,
// bridge/CTA parsing, brand palette and filling kit/starters/testimonial-clip.html. No IO: the engine's unit tests load
// this straight from the source tree.
import { normalizeSpans, parseSpans, suggestKeep } from "./footage-lib.mjs";

const r2 = (n) => Math.round(n * 100) / 100;
/** Letters, digits, $ and % only (case, spacing and punctuation ignored): "We actually…" ~ "Weactually". */
export const norm = (t) => String(t ?? "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9$%]/g, "");
/** The starter's own word key (testimonial-clip.html `bare`), so a pop's `word` + `nth` find the same word there. */
export const bare = (t) => String(t ?? "").toLowerCase().replace(/[^a-z0-9$%]/g, "");
const endsSentence = (w) => /[.!?…]["')\]]*$/.test(w?.text ?? "");
const endsClause = (w) => /[,;:.!?…]["')\]]*$/.test(w?.text ?? "");
const strip = (t) => String(t).replace(/^["'“(]+|[.,!?;:…"'”)]+$/g, "");

/** Every place a spoken phrase is said: [{ from, to }] word indexes (case, spacing and punctuation ignored). */
export function findPhrase(words, phrase) {
  const p = norm(phrase);
  const out = [];
  if (!p) return out;
  for (let i = 0; i < words.length; i++) {
    if (!norm(words[i].text)) continue;
    let acc = "";
    for (let j = i; j < words.length; j++) {
      const w = norm(words[j].text);
      acc += w;
      if (acc === p || (acc.startsWith(p) && acc.length - w.length < p.length)) { out.push({ from: i, to: j }); break; }
      if (!p.startsWith(acc)) break;
    }
  }
  return out;
}

/** First match of a phrase; when the whole phrase isn't found (misheard ending), its longest matching start (8+ chars). */
export function findStart(words, phrase) {
  const p = norm(phrase);
  for (let n = p.length; n >= Math.min(8, p.length); n--) {
    const hit = findPhrase(words, p.slice(0, n))[0];
    if (hit) return hit;
  }
  return null;
}

/** Index of the first word of the sentence holding word i (back to a . ! ? or a long pause). */
export function sentenceStart(words, i, pauseSec = 0.6) {
  let s = i;
  while (s > 0 && !endsSentence(words[s - 1]) && words[s].start - words[s - 1].end < pauseSec) s--;
  return s;
}

/** Sentences as [from, to] word indexes. */
export function sentences(words, pauseSec = 0.6) {
  const out = [];
  let s = 0;
  words.forEach((w, i) => {
    const next = words[i + 1];
    if (!next || endsSentence(w) || next.start - w.end >= pauseSec) { out.push([s, i]); s = i + 1; }
  });
  return out;
}

const MONEY = /^\$\d|^\d[\d,.]*(k|m)?$/i;
const TIME = /^(hours?|days?|weeks?|minutes?|months?|overnight)$/i;
const RESULT = /^(closed|booked|made|sold|got|doubled|tripled|saved|signed|landed|won|earned|grew|brought)$/i;
/**
 * Where a hook-first cut opens when the user named no line: the clause holding the first number of the sentence with the
 * strongest result (money > numbers > timeframes > result verbs). 0 = the clip already opens on it (no reordering).
 */
export function strongestStart(words) {
  let best = null;
  for (const [a, b] of sentences(words)) {
    let score = 0;
    let digits = 0;
    for (let k = a; k <= b; k++) {
      const t = strip(words[k].text);
      if (/^\$\d/.test(t)) score += 3;
      else if (MONEY.test(t) && digits++ < 2) score += 2;
      if (TIME.test(t)) score += 1;
      if (RESULT.test(t)) score += 1;
    }
    if (!best || score > best.score) best = { a, b, score };
  }
  if (!best || best.score < 3 || best.a === 0) return 0;
  const k = (() => { for (let x = best.a; x <= best.b; x++) if (/\d/.test(words[x].text)) return x; return best.a; })();
  let c = k;
  while (c > best.a && !endsClause(words[c - 1])) c--;
  return c;
}

/** Keep-spans for words[from..to] (fillers and pauses out), clamped to [lo, hi] seconds. */
function rangeSpans(words, from, to, lo, hi, o) {
  const spans = suggestKeep(words.slice(from, to + 1), o).map(([s, e]) => [r2(Math.max(lo, s)), r2(Math.min(hi, e))]);
  return spans.filter(([s, e]) => e - s >= 0.04);
}

/**
 * The cut for one variant. A: the clip in its own order with fillers and pauses cut. B (hook-first): from the start line
 * (`start` phrase, else the strongest result) to the end, then what came before that sentence (its warm-up is dropped).
 * `keep` (source seconds: a list, or { a, b } per variant) overrides both, but only when it keeps at least
 * `minCoverage` of the spoken (non-filler) words: a keep that drops most of the story falls back to the default plan
 * with a warning, unless `allowShort`. Returns { spans, startWord, coverage, warnings }.
 */
export function planCut(words, { variant = "b", start = null, keep = null, duration = Infinity, pad = 0.08, pauseSec = 0.35, minCoverage = MIN_COVERAGE, allowShort = false } = {}) {
  const warnings = [];
  const own = keepFor(keep, variant);
  if (own) {
    let spans = null;
    try { spans = normalizeSpans(parseSpans(own), duration); } catch (e) { warnings.push(`keep ignored (${e.message})`); }
    if (spans?.length) {
      const cov = coverage(words, spans);
      if (allowShort || cov >= minCoverage || !words.length) return { spans, startWord: null, coverage: cov, warnings };
      warnings.push(`keep for ${variant.toUpperCase()} kept only ${Math.round(cov * 100)}% of the spoken words (min ${Math.round(minCoverage * 100)}%): used the default cut instead. "Start on <line>" means OPEN on that line, then the rest of the story follows: keep the story, cut only fillers and pauses`);
    }
  }
  const plan = defaultPlan(words, { variant, start, duration, pad, pauseSec, warnings });
  return { ...plan, coverage: coverage(words, plan.spans), warnings };
}

/** Share of the spoken words a cut must keep (B reorders, it never drops the story). */
export const MIN_COVERAGE = 0.75;

/** The keep for one variant: a string/list for all, or { a, b } per variant. */
export function keepFor(keep, variant) {
  if (!keep) return null;
  if (typeof keep === "object" && !Array.isArray(keep)) return keep[variant] ?? keep[String(variant).toUpperCase()] ?? null;
  return keep;
}

/** Share of the non-filler words whose middle falls inside the spans (0..1; 1 when nothing is said). */
export function coverage(words, spans) {
  const said = words.filter((w) => !w.filler && norm(w.text));
  if (!said.length) return 1;
  const inside = said.filter((w) => { const m = (w.start + w.end) / 2; return spans.some(([a, b]) => m >= a && m <= b); });
  return inside.length / said.length;
}

function defaultPlan(words, { variant, start, duration, pad, pauseSec, warnings }) {
  const o = { pad, pauseSec, duration };
  const all = suggestKeep(words, o);
  if (variant !== "b" || !words.length) return { spans: all, startWord: 0, warnings };
  let i = 0;
  if (start) {
    const hit = findStart(words, start);
    if (hit) i = hit.from;
    else { warnings.push(`start line not found in the transcript: "${String(start).slice(0, 60)}" (opened on the strongest result instead)`); i = strongestStart(words); }
  } else i = strongestStart(words);
  if (i <= 0) return { spans: all, startWord: 0, warnings };
  const s = sentenceStart(words, i);
  const tail = rangeSpans(words, i, words.length - 1, words[i - 1].end + 0.01, duration, o);
  const head = s > 0 ? rangeSpans(words, 0, s - 1, 0, words[s].start - 0.01, o) : [];
  return { spans: [...tail, ...head], startWord: i, warnings };
}

/** Running sums of the span lengths (except the last): where the hard cuts fall on the new clip. */
export function cutTimes(spans) {
  const out = [];
  let acc = 0;
  for (const [a, b] of spans.slice(0, -1)) { acc += b - a; out.push(r2(acc)); }
  return out;
}

/**
 * Pops for the starter from spoken phrases ("24 hours", "$5,000") or starter objects ({ word, label, nth }). A phrase pops
 * every time it is said: its first word is the big number, the rest the label. A one-word phrase takes the next words
 * up to the end of the clause as its label (at most 3: "$5,000" -> "worth of business"). Unmatched phrases are reported.
 */
export function resolvePops(words, pops = []) {
  const out = [];
  const missing = [];
  const used = new Set();
  for (const p of pops ?? []) {
    if (p && typeof p === "object" && p.word && !p.phrase) {
      // a starter object pops only on a word the cut kept (its nth time)
      const at = words.flatMap((x, k) => (bare(x.text) === bare(p.word) ? [k] : []))[(p.nth ?? 1) - 1];
      if (at === undefined) { missing.push(p.word); continue; }
      out.push(p.label === undefined ? { ...p, label: labelAfter(words, at) } : p);
      continue;
    }
    const phrase = typeof p === "string" ? p : p?.phrase;
    if (!phrase) continue;
    const hits = findPhrase(words, phrase);
    if (!hits.length) { missing.push(phrase); continue; }
    for (const h of (p?.first ? hits.slice(0, 1) : hits)) {
      if (used.has(h.from)) continue;
      used.add(h.from);
      const w = words[h.from];
      const nth = words.slice(0, h.from + 1).filter((x) => bare(x.text) === bare(w.text)).length;
      const label = h.to > h.from ? words.slice(h.from + 1, h.to + 1).map((x) => strip(x.text)).filter(Boolean).join(" ") : labelAfter(words, h.from);
      out.push({ word: w.text, nth, label: typeof p === "object" && p.label !== undefined ? p.label : label, ...(typeof p === "object" && p.num ? { num: p.num } : {}) });
    }
  }
  return { pops: out, missing };
}

/** A one-word pop's label: the next words up to the end of the clause (at most 3), else none. */
function labelAfter(words, i) {
  if (endsClause(words[i])) return "";
  const next = [];
  for (let k = i + 1; k < words.length && next.length < 3; k++) { next.push(strip(words[k].text)); if (endsClause(words[k])) break; }
  const k = i + next.length;
  return endsClause(words[k]) || k === words.length - 1 ? next.join(" ") : "";
}

const HAS_MARK = /[[\]_{}]/;
/**
 * Plain words -> the starter's headline lines with its mini-markup ([accent] _italic_ {counter}). Strings that already
 * carry markup (or arrays) pass through; "a | b" splits lines. Numbers lead line 1 ("Got {10} ads" / "_in minutes._"),
 * else "free" starts the accented line 2, else the last word is the accent.
 */
export function headlineLines(text, { counter = false } = {}) {
  if (Array.isArray(text)) return text.map(String);
  const t = String(text ?? "").trim();
  if (!t) return [];
  if (HAS_MARK.test(t) || t.includes("|")) return t.split(/\s*\|\s*/);
  const ws = t.split(/\s+/);
  if (ws.length <= 2) return [`_[${t}]_`];
  const num = ws.findIndex((w) => /\d/.test(w));
  if (num >= 0 && num < ws.length - 1) {
    const cut = Math.min(ws.length - 1, num + 2);
    const mark = (w) => (counter && /^\d{1,3}$/.test(w) ? `{${w}}` : `[${w}]`);
    const rest = ws.slice(cut);
    return [ws.slice(0, cut).map((w, i) => (i === num ? mark(w) : w)).join(" "), ...(rest.length ? [`_${rest.join(" ")}_`] : [])];
  }
  const free = ws.findIndex((w) => /^free\b/i.test(w));
  if (free > 0) return [ws.slice(0, free).join(" "), `_[${ws[free]}]_ ${ws.slice(free + 1).join(" ")}`.trim()];
  return [ws.slice(0, -1).join(" "), `_[${ws[ws.length - 1]}]_`];
}

/**
 * Hook over the face: { kicker, lines } (lines may be a plain sentence) or a plain sentence. A sentence becomes a small
 * kicker (who: the words before the result verb, "Roofer") and 2-3 short lines broken before "in/from/within/..." with
 * numbers and their unit accented: "Roofer closed $5,000 in 24 hours." -> Roofer / closed [$5,000] / _in [24 hours.]_
 */
export function hookFrom(hook) {
  if (!hook) return null;
  if (typeof hook === "object" && !Array.isArray(hook)) {
    const h = hookLines(hook.lines ?? hook.text ?? "");
    return { ...hook, kicker: hook.kicker ?? h.kicker, lines: h.lines };
  }
  const h = hookLines(hook);
  return { ...(h.kicker ? { kicker: h.kicker } : {}), lines: h.lines };
}
const BREAK = /^(in|within|from|with|for|after|by|on|using|thanks)$/i;
const UNIT = /^(hours?|days?|weeks?|months?|minutes?|years?|clients?|customers?|jobs?|leads?|calls?|sales?|ads?|bookings?)[.,!?]*$/i;
function hookLines(text) {
  if (Array.isArray(text)) return { lines: text.map(String) };
  const t = String(text).trim();
  if (!t) return { lines: [] };
  if (HAS_MARK.test(t) || t.includes("|")) return { lines: t.split(/\s*\|\s*/) };
  let ws = t.split(/\s+/);
  let kicker;
  const v = ws.findIndex((w) => RESULT.test(strip(w)));
  if (v >= 1 && v <= 3) { kicker = ws.slice(0, v).join(" "); ws = ws.slice(v); }
  // accent numbers (with their unit word)
  const marked = [];
  for (let i = 0; i < ws.length; i++) {
    if (/\d/.test(ws[i]) && UNIT.test(ws[i + 1] ?? "")) { marked.push(`[${ws[i]} ${ws[i + 1]}]`); i++; }
    else marked.push(/\d/.test(ws[i]) ? `[${ws[i]}]` : ws[i]);
  }
  const lines = [];
  let cur = [];
  for (const w of marked) {
    if (cur.length && BREAK.test(w) && lines.length < 2) { lines.push(cur.join(" ")); cur = []; }
    cur.push(w);
  }
  if (cur.length) lines.push(cur.join(" "));
  // one long line: break near the middle instead
  if (lines.length === 1 && marked.length > 4) {
    const mid = Math.ceil(marked.length / 2);
    lines.splice(0, 1, marked.slice(0, mid).join(" "), marked.slice(mid).join(" "));
  }
  return { ...(kicker ? { kicker } : {}), lines: lines.map((l, i) => (i ? `_${l}_` : l)) };
}

const URL_RE = /(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:\/[^\s,"”)]*)?/i;
/** CTA: { headline, button, sub } passes through (headline auto-marked); "Get your free ad pack at site.com/x" splits. */
export function ctaFrom(cta) {
  if (!cta) return null;
  if (typeof cta === "object" && !Array.isArray(cta)) return { headline: headlineLines(cta.headline ?? ""), button: String(cta.button ?? cta.url ?? ""), ...(cta.sub ? { sub: cta.sub } : {}) };
  const s = String(cta).trim();
  const url = URL_RE.exec(s);
  const head = (url ? s.slice(0, url.index) : s).replace(/\b(at|on|via|from|visit)\s*$/i, "").replace(/[\s:,–—-]+$/, "");
  return { headline: headlineLines(head), button: url ? url[0].replace(/^https?:\/\//, "").replace(/[.,;]+$/, "") : "" };
}

/**
 * Bridge beats from plain lines ("He put in his website. Got 10 ads in minutes. Free.") or the starter's own
 * { type, cards, offer }: the line about a website types the URL, the one with the result fans the ad cards out, a
 * one/two-word line ("Free.") slams as the offer.
 */
export function bridgeFrom(b, { site = "", images = [] } = {}) {
  if (!b) return null;
  const imgs = images.length ? images : undefined;
  if (typeof b === "object" && !Array.isArray(b) && (b.type || b.cards || b.offer)) {
    const out = { at: b.at ?? null };
    if (b.type) out.type = { ...b.type, headline: headlineLines(b.type.headline), text: b.type.text ?? site, button: b.type.button ?? "Get started →" };
    if (b.cards) out.cards = { ...b.cards, headline: headlineLines(b.cards.headline, { counter: true }), images: b.cards.images ?? imgs ?? [] };
    if (b.offer) out.offer = b.offer;
    return out;
  }
  const raw = Array.isArray(b) ? b : Array.isArray(b.lines) ? b.lines : [b.lines ?? b];
  const lines = raw.flatMap((l) => String(l).split(/(?<=[.!?])\s+/)).map((l) => l.trim()).filter(Boolean);
  const o = Array.isArray(b) || typeof b !== "object" ? {} : b;
  const typeLine = lines.find((l) => /\b(website|site|url|link|address|domain)\b/i.test(l));
  const offerLine = lines.find((l) => l !== typeLine && l.split(/\s+/).length <= 2);
  const cardsLine = lines.find((l) => l !== typeLine && l !== offerLine);
  const out = { at: null };
  if (typeLine) out.type = { headline: headlineLines(typeLine), text: String(o.site ?? site ?? ""), button: o.button ?? "Get started →" };
  if (cardsLine) out.cards = { headline: headlineLines(cardsLine, { counter: true }), images: imgs ?? [], ...(o.label !== undefined ? (o.label ? { label: o.label } : {}) : site ? { label: `[★] Real ads, made from ${site}` } : {}) };
  if (offerLine) out.offer = { big: offerLine, ...(o.sub ? { sub: o.sub } : {}) };
  return out;
}

/** Seconds the starter spends on the bridge (mirrors its timeline): typing 2.6, cards 2.95, offer 2.17; none 0.2. */
export function bridgeSeconds(bridge, hasCardImages) {
  if (!bridge) return 0.2;
  const h = (x) => Math.max(0, Math.min(3, +(x?.hold ?? 0) || 0)); // the starter's own cap
  let t = bridge.type ? 2.6 + h(bridge.type) : 0.2;
  if (bridge.cards && hasCardImages) t += 2.95 + h(bridge.cards);
  if (bridge.offer?.big) t += 2.17 + h(bridge.offer);
  return t;
}

/**
 * Pacing guard, so the talking footage stays the biggest part of the video: extra `hold` seconds per bridge beat are
 * clamped (type beat <= 2.6 + 0.5 s, cards beat <= 2.95 + 0.5 s: about 3 s each; offer >= its own 2.2 s, + at most
 * 0.5 s) and the end card holds 4-6 s. Returns { bridge, endHold, warnings }.
 */
export const HOLD_LIMITS = { type: 0.5, cards: 0.5, offer: 0.5, endMin: 4, endMax: 6 };
export function clampPacing(bridge, endHold) {
  const warnings = [];
  let out = bridge;
  if (bridge) {
    out = { ...bridge };
    for (const k of ["type", "cards", "offer"]) {
      const beat = bridge[k];
      if (!beat || beat.hold === undefined) continue;
      const v = Math.max(0, Math.min(HOLD_LIMITS[k], +beat.hold || 0));
      if (v !== +beat.hold) warnings.push(`bridge.${k}.hold ${beat.hold}s clamped to ${v}s (the testimonial stays the longest part)`);
      out[k] = { ...beat, hold: v };
    }
  }
  const e = Number.isFinite(+endHold) && endHold !== null ? +endHold : 5;
  const end = Math.max(HOLD_LIMITS.endMin, Math.min(HOLD_LIMITS.endMax, e));
  if (end !== e) warnings.push(`endHold ${e}s clamped to ${end}s`);
  return { bridge: out, endHold: end, warnings };
}

/** Starter's bridge start for these words (D.bridge.at ?? last word end - 0.08). */
export function bridgeStart(words, clipSeconds) {
  const last = words.length ? words[words.length - 1].end : clipSeconds || 8;
  return Math.max(1, last - 0.08);
}

/** Music volume points: ducked to 0.16 under the voice, up at the bridge, a touch down on the end card. */
export function musicPoints(t0, endAt, variant) {
  const pts = [{ t: 0, v: 0.16 }, { t: r2(Math.max(0, t0 - 0.1)), v: 0.16 }, { t: r2(t0 + 0.3), v: variant === "a" ? 0.5 : 0.55 }];
  if (variant !== "a" && endAt > t0 + 0.9) pts.push({ t: r2(endAt - 0.3), v: 0.55 }, { t: r2(endAt + 0.3), v: 0.45 });
  return pts;
}

// ---- colour ----
const hexRgb = (h) => { const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(h ?? "").trim()); if (!m) return null; const s = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1]; return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16)); };
const rgbHex = (c) => `#${c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("")}`;
const mixRgb = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const lum = (c) => { const [r, g, b] = c.map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
/** The starter's own palette (a night sky with a warm accent): kept as is when the brand gives the same base + accent. */
export const STARTER_PALETTE = { bg: "#0c0820", accent: "#ffcf4a" };

/**
 * Brand colours -> the starter's CSS variables. `colors` is { bg, accent, glow?, ink?, paper?, card? } or a brand
 * profile list [{ hex, role }]. The world stays dark (the starter is built on it): a light background colour becomes a
 * deep shade of the brand's primary. Returns {} when nothing is given or it is the starter's own palette.
 */
export function paletteVars(colors) {
  if (!colors) return {};
  let c = colors;
  if (Array.isArray(colors)) {
    const by = (re) => colors.find((x) => re.test(String(x.role ?? "").toLowerCase()))?.hex;
    c = { bg: by(/background|bg|surface/), accent: by(/accent|highlight|cta/) ?? by(/secondary/) ?? by(/primary|brand/), primary: by(/primary|brand|main/), glow: by(/secondary/), ink: by(/text|ink/) };
  }
  const accent = hexRgb(c.accent);
  if (!accent) return {};
  if (String(c.bg ?? "").toLowerCase() === STARTER_PALETTE.bg && String(c.accent).toLowerCase() === STARTER_PALETTE.accent) return {};
  let base = hexRgb(c.bg);
  const primary = hexRgb(c.primary) ?? accent;
  if (!base || lum(base) > 0.08) base = mixRgb(primary, [6, 6, 10], lum(primary) > 0.2 ? 0.9 : 0.75);
  const glow = hexRgb(c.glow) ?? (rgbHex(primary) !== rgbHex(accent) ? primary : accent);
  const black = [0, 0, 0], white = [255, 255, 255];
  const v = {
    "--sky-1": rgbHex(base), "--sky-2": rgbHex(mixRgb(base, glow, 0.14)), "--sky-3": rgbHex(mixRgb(base, glow, 0.3)), "--sky-4": rgbHex(mixRgb(base, accent, 0.4)), "--horizon": rgbHex(mixRgb(base, accent, 0.72)),
    "--accent": rgbHex(accent), "--accent-deep": rgbHex(mixRgb(accent, black, 0.28)), "--glow": rgbHex(glow),
    "--accent-ink": rgbHex(hexRgb(c.ink) && lum(hexRgb(c.ink)) < 0.1 ? hexRgb(c.ink) : lum(accent) > 0.35 ? mixRgb(base, black, 0.3) : white),
    "--paper": rgbHex(hexRgb(c.paper) ?? mixRgb(white, accent, 0.06)), "--card": rgbHex(hexRgb(c.card) ?? mixRgb(base, white, 0.07)),
  };
  return v;
}

/** Mascot art -> { guide, cheer, end }: by pose words in the file names (focused/thinking guide, joyful/excited cheer, happy end). */
export function mascotRoles(files) {
  const list = files.filter(Boolean);
  if (!list.length) return null;
  const take = (re, not = []) => list.find((f) => re.test(f) && !not.includes(f));
  const guide = take(/focus|think|curious|creator|explor|point|wave/i) ?? list[0];
  const cheer = take(/joy|excit|cheer|celebrat|love|jump|party/i, [guide]) ?? list.find((f) => f !== guide) ?? guide;
  const end = take(/happy|classic|smile|proud/i, [guide, cheer]) ?? list.find((f) => f !== guide && f !== cheer) ?? cheer;
  return { guide, cheer, end };
}

/**
 * Fill the starter (SIZE, MEDIA, BRAND, DATA). Throws when a marked place is missing (the starter changed).
 * o: { width, height, duration, clipSeconds, music: { src, points } | null, vars: {"--x": v}, fontCss, data }
 */
export function fillStarter(html, o) {
  let h = html;
  const rep = (a, b) => { const hit = typeof a === "string" ? h.includes(a) : a.test(h); if (!hit) throw new Error(`starter changed, missing: ${String(a).slice(0, 60)}`); h = h.replace(a, typeof b === "function" ? b : () => b); };
  rep('content="width=1080, height=1920"', `content="width=${o.width}, height=${o.height}"`);
  rep(/data-width="1080" data-height="1920" data-duration="[\d.]+"/, `data-width="${o.width}" data-height="${o.height}" data-duration="${o.duration}"`);
  rep(/src="assets\/clip-cut\.mp4" data-start="0" data-duration="[\d.]+"/, `src="assets/clip-cut.mp4" data-start="0" data-duration="${o.clipSeconds}"`);
  const audio = /<audio id="music" src=[^>]*><\/audio>/; // the element, never the header comment that names it
  if (o.music) rep(audio, `<audio id="music" src="${o.music.src}" data-start="0" data-duration="${o.duration}" data-fade-out="0.8"\n    data-automation='${JSON.stringify({ version: 1, lanes: [{ target: "volume", points: o.music.points }] })}'></audio>`);
  else rep(audio, "");
  for (const [k, v] of Object.entries(o.vars ?? {})) rep(new RegExp(`(${k.replace(/[-]/g, "\\-")}:\\s*)[^;]+;`), (_m, p1) => `${p1}${v};`);
  if (o.fontCss) rep("</style>", `${o.fontCss}\n</style>`);
  rep(/<script type="application\/json" id="DATA">[\s\S]*?<\/script>/, `<script type="application/json" id="DATA">\n${JSON.stringify(o.data, null, 1).replace(/<\//g, "<\\/")}\n</script>`);
  return h;
}

/**
 * The name plate shares the hook's spot at the top of the frame: in a framed video it comes in only after the hook
 * leaves (hook.until, default 2.85 s, + 0.25 s). Returns { person, warning }.
 */
export function personAfterHook(person, hook) {
  if (!person || !hook) return { person, warning: null };
  const until = Number(hook.until ?? 2.85);
  if (person.from === undefined || person.from === null || +person.from >= until + 0.2) return { person, warning: null };
  const from = r2(until + 0.25);
  return { person: { ...person, from }, warning: `person.from ${person.from}s would cover the hook: moved to ${from}s` };
}
