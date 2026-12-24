import { prisma } from "@/lib/prisma";
import { ClientPage, LEAD_EVENT, PAGE_EVENT, type PageStatus } from "./contract";

export interface SavedPage { page: ClientPage; status: PageStatus; savedAt: Date }

function read(row: { props: unknown; createdAt: Date } | null): SavedPage | null {
  const p = row?.props as { page?: unknown; status?: PageStatus } | undefined;
  const parsed = ClientPage.safeParse(p?.page);
  return row && parsed.success ? { page: parsed.data, status: p?.status ?? "draft", savedAt: row.createdAt } : null;
}
const latest = (slug: string, and: object[] = []) =>
  prisma.adsEvent.findFirst({ where: { name: PAGE_EVENT, AND: [{ props: { path: ["slug"], equals: slug } }, ...and] }, orderBy: { createdAt: "desc" }, select: { props: true, createdAt: true } });

/** What visitors see: the newest version that was published, unless it has been taken down since. */
export async function livePage(slug: string): Promise<ClientPage | null> {
  const s = read(await latest(slug, [{ OR: [{ props: { path: ["status"], equals: "live" } }, { props: { path: ["status"], equals: "off" } }] }]));
  return s?.status === "live" ? s.page : null;
}
export const newestPage = async (slug: string): Promise<SavedPage | null> => read(await latest(slug));

export async function savePage(page: ClientPage, status: PageStatus): Promise<void> {
  await prisma.adsEvent.create({ data: { name: PAGE_EVENT, props: { slug: page.slug, status, page: { ...page } } } });
}

export async function freeSlug(base: string): Promise<string> {
  const candidates = Array.from({ length: 49 }, (_, i) => (i === 0 ? base : `${base}-${i + 1}`));
  const rows = await prisma.$queryRaw<{ slug: string }[]>`
    SELECT DISTINCT props->>'slug' AS slug
    FROM "AdsEvent"
    WHERE name = ${PAGE_EVENT} AND props->>'slug' = ANY(${candidates})`;
  const taken = new Set(rows.map((r) => r.slug));
  const free = candidates.find((c) => !taken.has(c));
  if (free) return free;
  throw new Error("No free page address left for this name.");
}

export async function listPages(): Promise<(SavedPage & { live: boolean; leads: number })[]> {
  const [newest, decided, leadRows] = await Promise.all([
    prisma.$queryRaw<{ props: unknown; createdAt: Date }[]>`
      SELECT DISTINCT ON (props->>'slug') props, "createdAt"
      FROM "AdsEvent"
      WHERE name = ${PAGE_EVENT} AND props->>'slug' IS NOT NULL
      ORDER BY props->>'slug', "createdAt" DESC`,
    prisma.$queryRaw<{ slug: string; status: string | null }[]>`
      SELECT DISTINCT ON (props->>'slug') props->>'slug' AS slug, props->>'status' AS status
      FROM "AdsEvent"
      WHERE name = ${PAGE_EVENT} AND props->>'slug' IS NOT NULL AND COALESCE(props->>'status', 'draft') <> 'draft'
      ORDER BY props->>'slug', "createdAt" DESC`,
    prisma.$queryRaw<{ slug: string; leads: number }[]>`
      SELECT props->>'slug' AS slug, COUNT(*)::int AS leads
      FROM "AdsEvent"
      WHERE name = ${LEAD_EVENT} AND props->>'slug' IS NOT NULL
      GROUP BY 1`,
  ]);
  const liveBySlug = new Map(decided.map((r) => [r.slug, r.status === "live"]));
  const leadsBySlug = new Map(leadRows.map((r) => [r.slug, r.leads]));
  return newest
    .map((row) => read(row))
    .filter((s): s is SavedPage => s !== null)
    .sort((a, b) => b.savedAt.getTime() - a.savedAt.getTime())
    .map((s) => ({ ...s, live: liveBySlug.get(s.page.slug) ?? false, leads: leadsBySlug.get(s.page.slug) ?? 0 }));
}
