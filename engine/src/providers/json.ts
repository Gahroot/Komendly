// Parse the model's JSON answer (tolerates ```json fences, leading/trailing prose, balanced spans, and trailing commas).
function stripTrailingCommas(s: string): string {
  let out = "";
  let inString = false;
  let escape = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (inString) {
      out += ch;
      if (escape) escape = false;
      else if (ch === "\\") escape = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === ",") {
      let j = i + 1;
      while (j < s.length && /\s/.test(s[j]!)) j++;
      if (s[j] === "}" || s[j] === "]") continue;
    }
    out += ch;
  }
  return out;
}

function tryJson(raw: string): { ok: true; value: unknown } | { ok: false; error: string } {
  const s = raw.trim();
  if (!s) return { ok: false, error: "empty" };
  try {
    return { ok: true, value: JSON.parse(s) };
  } catch (e) {
    const cleaned = stripTrailingCommas(s);
    if (cleaned !== s) {
      try {
        return { ok: true, value: JSON.parse(cleaned) };
      } catch {
        /* report original parse error */
      }
    }
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

function balancedSlices(text: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i++) {
    const open = text[i];
    if (open !== "{" && open !== "[") continue;
    let depth = 0;
    let inString = false;
    let escape = false;
    for (let j = i; j < text.length; j++) {
      const ch = text[j]!;
      if (inString) {
        if (escape) escape = false;
        else if (ch === "\\") escape = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === "{" || ch === "[") depth++;
      else if (ch === "}" || ch === "]") {
        depth--;
        if (depth === 0) {
          out.push(text.slice(i, j + 1));
          break;
        }
      }
    }
  }
  return out;
}

export function tryParseModelJson(text: string): { ok: true; value: unknown } | { ok: false; error: string } {
  const t = text.trim();
  const direct = tryJson(t);
  if (direct.ok) return direct;
  let lastErr: string | null = null;
  for (const m of t.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) {
    const r = tryJson(m[1] ?? "");
    if (r.ok) return r;
    lastErr = r.error;
  }
  for (const slice of balancedSlices(t)) {
    const r = tryJson(slice);
    if (r.ok) return r;
    lastErr = r.error;
  }
  return { ok: false, error: lastErr ?? "model did not return JSON" };
}

export function parseModelJson(text: string): unknown {
  const res = tryParseModelJson(text);
  if (res.ok) return res.value;
  if (res.error === "model did not return JSON") throw new Error(res.error);
  throw new SyntaxError(res.error);
}

export function jsonInstruction(schema: Record<string, unknown>): string {
  return `\n\nRespond with ONLY valid JSON (no prose, no code fences, numbers as digits not words) that validates against this JSON Schema:\n${JSON.stringify(schema)}`;
}
