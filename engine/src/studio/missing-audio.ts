// Studio safety net: the agent sometimes points an <audio> element at a music file it never created or moved.
// The renderer then refuses the whole video ("Source not found for audio element"). Dropping the dangling
// audio element and rendering again delivers the video (without that track) instead of failing the turn.
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";

export function isMissingAudioError(output: string): boolean {
  return /Source not found for audio element|audio_processing_failed/i.test(output);
}

const AUDIO_RE = /<audio\b[^>]*?\bsrc\s*=\s*(["'])(.*?)\1[^>]*?(?:\/>|>[\s\S]*?<\/audio>)/gi;

async function exists(p: string): Promise<boolean> {
  return Boolean(await stat(p).catch(() => null));
}

/** Remove <audio> elements whose local src doesn't exist, in the composition's HTML files. Returns how many. */
export async function dropMissingAudio(compDir: string): Promise<number> {
  let removed = 0;
  const files = (await readdir(compDir).catch(() => [] as string[])).filter((f) => f.endsWith(".html"));
  for (const f of files) {
    const path = join(compDir, f);
    const html = await readFile(path, "utf8");
    const keep = new Map<string, boolean>();
    for (const m of html.matchAll(AUDIO_RE)) {
      const src = (m[2] ?? "").trim();
      if (!src || /^(https?:|data:|blob:)/i.test(src)) continue;
      const clean = decodeURI(src.replace(/^file:\/\//, "").split(/[?#]/)[0] ?? "");
      keep.set(m[0], await exists(isAbsolute(clean) ? clean : resolve(dirname(path), clean)));
    }
    let out = html;
    for (const [el, ok] of keep) if (!ok) { out = out.split(el).join(""); removed++; }
    if (out !== html) await writeFile(path, out);
  }
  return removed;
}

// ---- data-automation (volume lanes on an <audio> element) ----
// The renderer parses it as JSON and refuses the whole video when it is malformed ("Automation is not valid JSON"). A hand-edited
// or half-written lane must cost at most the volume dips, never the video: repair it when the damage is plain, else drop the attribute.
const AUTOMATION_RE = /(\bdata-automation\s*=\s*)(?:'([^']*)'|"([^"]*)")/gi;

const unescapeAttr = (v: string) => v.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** Pure: a parsed automation object for the raw attribute text, repairing trailing commas and unclosed brackets; null when hopeless. */
export function repairAutomation(raw: string): Record<string, unknown> | null {
  const text = unescapeAttr(raw).trim();
  const tries = [text, text.replace(/,\s*([\]}])/g, "$1")];
  // unbalanced: close what is open (a lane cut off mid-way)
  const stack: string[] = [];
  let inStr = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\\" && inStr) { i++; continue; }
    if (c === '"') inStr = !inStr;
    else if (!inStr && (c === "{" || c === "[")) stack.push(c === "{" ? "}" : "]");
    else if (!inStr && (c === "}" || c === "]")) stack.pop();
  }
  if (!inStr && stack.length) tries.push(text.replace(/[,\s]+$/, "").replace(/,\s*([\]}])/g, "$1") + stack.reverse().join(""));
  for (const t of tries) {
    try {
      const v = JSON.parse(t) as unknown;
      if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
    } catch { /* next */ }
  }
  return null;
}

/** Make every <audio data-automation> in the composition's HTML files valid JSON (repair, else remove the attribute). Returns how many were touched. */
export async function repairAudioAutomation(compDir: string): Promise<number> {
  let touched = 0;
  const files = (await readdir(compDir).catch(() => [] as string[])).filter((f) => f.endsWith(".html"));
  for (const f of files) {
    const path = join(compDir, f);
    const html = await readFile(path, "utf8");
    const out = html.replace(AUTOMATION_RE, (m, pre: string, single: string | undefined, dbl: string | undefined) => {
      const raw = single ?? dbl ?? "";
      let ok = false;
      try { ok = typeof JSON.parse(unescapeAttr(raw)) === "object"; } catch { ok = false; }
      if (ok) return m;
      touched++;
      const fixed = repairAutomation(raw);
      return fixed ? `${pre}'${JSON.stringify(fixed).replace(/'/g, "&#39;")}'` : "";
    });
    if (out !== html) await writeFile(path, out);
  }
  return touched;
}
