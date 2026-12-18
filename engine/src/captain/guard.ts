// Number guard: every number in Captain's reply must come from this turn's tool results or the owner's own message.
// Years, calendar dates and ordinals ("1st", "2nd") are allowed; anything else unsupported triggers one correction round.

const MONTHS = "jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december";
const DATE_RE = new RegExp(`\\b\\d{4}-\\d{2}-\\d{2}\\b|\\b(?:${MONTHS})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b|\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?:${MONTHS})\\b|\\b\\d{1,2}:\\d{2}\\b`, "gi");
const NUM_RE = /(\d[\d,]*(?:\.\d+)?)(st|nd|rd|th|k|K|m|M)?/g;

/** Plain numeric values of the numbers in a text ("$1,234.50" -> 1234.5; "2.1%" -> 2.1; "1.2k" -> 1200). */
export function numbersIn(text: string): Array<{ raw: string; value: number; decimals: number }> {
  const out: Array<{ raw: string; value: number; decimals: number }> = [];
  for (const m of text.matchAll(NUM_RE)) {
    const digits = (m[1] ?? "").replace(/,/g, "");
    if (!digits || !/^\d+(\.\d+)?$/.test(digits)) continue;
    const suffix = m[2] ?? "";
    const mult = /k/i.test(suffix) ? 1000 : /m/i.test(suffix) ? 1_000_000 : 1;
    const decimals = digits.includes(".") ? digits.split(".")[1]!.length : 0;
    out.push({ raw: m[0], value: Number(digits) * mult, decimals: mult === 1 ? decimals : -1 });
  }
  return out;
}

/** The numbers a text may use: everything in the evidence texts. */
export function evidenceNumbers(texts: readonly string[]): number[] {
  const set = new Set<number>();
  for (const t of texts) for (const n of numbersIn(t)) set.add(n.value);
  return [...set];
}

function supported(n: { value: number; decimals: number }, allowed: readonly number[]): boolean {
  for (const a of allowed) {
    if (a === n.value) return true;
    // Rounded copies of a known number ("about $100" from $100.50, "2%" from 2.07%, "1.2k" from 1,234).
    if (n.decimals >= 0) {
      const f = 10 ** n.decimals;
      if (Math.round(a * f) / f === n.value || Math.floor(a * f) / f === n.value) return true;
    } else if (n.value >= 1000 && Math.abs(a - n.value) / n.value < 0.05) return true;
  }
  return false;
}

/** Numbers in `reply` that no evidence supports. Dates, years and ordinals are ignored. */
export function unsupportedNumbers(reply: string, allowed: readonly number[]): string[] {
  const stripped = reply.replace(DATE_RE, " ");
  const bad: string[] = [];
  for (const n of numbersIn(stripped)) {
    if (/(st|nd|rd|th)$/.test(n.raw) && n.value <= 31) continue;
    if (n.decimals === 0 && n.value >= 2000 && n.value <= 2100) continue; // a year
    if (!supported(n, allowed)) bad.push(n.raw);
  }
  return [...new Set(bad)];
}
