// Owner growth service: "one person, one reply". Cross-source person matching on GrowthOpportunity. Pure TS (engine COPYs it).
// Two opportunities are the same person when they share a normalised email OR a normalised phone, in the same workspace and
// the same mode (a test row never merges with a live one), within MERGE_WINDOW_MS, arriving through a DIFFERENT source
// (Meta lead + web form: one person, two doors). The same source writing again is a new message and is answered as before. A merge is a LINK (`mergedIntoId`), never
// a delete: the duplicate stays visible and `unmerge` (set the link to null) restores it. The earliest arrival is the canonical one.

export const MERGE_WINDOW_MS = 14 * 86_400_000;

/** Lower-cased, trimmed. Gmail ignores dots and +tags, so those are folded; other domains keep them (a +tag can be a real mailbox). */
export function normaliseEmail(raw: string | null | undefined): string | null {
  const e = (raw ?? "").trim().toLowerCase();
  const at = e.lastIndexOf("@");
  if (at <= 0 || at === e.length - 1 || /\s/.test(e)) return null;
  let local = e.slice(0, at);
  let domain = e.slice(at + 1);
  if (domain === "googlemail.com") domain = "gmail.com";
  if (domain === "gmail.com") local = local.split("+")[0]!.replace(/\./g, "");
  return local ? `${local}@${domain}` : null;
}

/** Digits only; a US/Canada number is compared without its leading 1. Anything under 7 digits is not a usable key. */
export function normalisePhone(raw: string | null | undefined): string | null {
  let d = (raw ?? "").replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.length === 11 && d.startsWith("1")) d = d.slice(1);
  return d.length >= 7 && d.length <= 15 ? d : null;
}

export interface PersonRow { id: string; workspaceId: string; mode: string; source: string; contactEmail: string | null; contactPhone: string | null; receivedAt: number; mergedIntoId: string | null }

export const personKeys = (r: Pick<PersonRow, "contactEmail" | "contactPhone">): string[] => {
  const e = normaliseEmail(r.contactEmail), p = normalisePhone(r.contactPhone);
  return [...(e ? [`e:${e}`] : []), ...(p ? [`p:${p}`] : [])];
};

const before = (a: Pick<PersonRow, "id" | "receivedAt">, b: Pick<PersonRow, "id" | "receivedAt">) => a.receivedAt < b.receivedAt || (a.receivedAt === b.receivedAt && a.id < b.id);

/**
 * The canonical (earliest-arrived, itself not merged away) opportunity this one duplicates, or null when it is the first.
 * A candidate that is itself a link points at its own canonical row, so the answer is always an unmerged row.
 */
export function findCanonical(self: PersonRow, others: PersonRow[]): string | null {
  const mine = new Set(personKeys(self));
  if (!mine.size) return null;
  const rows = new Map(others.map((o) => [o.id, o]));
  let best: PersonRow | null = null;
  for (const o of others) {
    if (o.id === self.id || o.workspaceId !== self.workspaceId || o.mode !== self.mode || o.source === self.source) continue;
    if (!before(o, self) || self.receivedAt - o.receivedAt > MERGE_WINDOW_MS) continue;
    if (!personKeys(o).some((k) => mine.has(k))) continue;
    const root = o.mergedIntoId ? rows.get(o.mergedIntoId) ?? o : o;
    if (root.mergedIntoId) continue; // chain we can't resolve here: skip rather than guess
    if (!best || before(root, best)) best = root;
  }
  return best?.id ?? null;
}
