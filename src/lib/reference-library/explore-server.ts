import type { Prisma } from "@prisma/client";
import { rateLimit } from "@/lib/ads/abuse";
import { gatewayText } from "@/lib/ai-gateway/client";
import { prisma } from "@/lib/prisma";
import { momentSchema, searchedWords, type ReferenceMoment } from "./contracts";
import { readyLibraryReference, requireReferenceAccess, framePath } from "./catalog-server";
import { displayTitle, exploreInput, INTERPRET_SYSTEM, parseInterpretation, relevance, type ExploreCard, type ExploreInput, type ExploreResult, type Interpretation } from "./explore";
import { z } from "zod";

const momentList = z.array(momentSchema);
const select = {
  id: true, title: true, niche: true, format: true, contentClass: true, status: true, sourceUrl: true, durationMs: true, width: true, height: true,
  moments: true, pictureIndex: true, soundIndex: true, reason: true,
  publisher: { select: { credit: true, allowSound: true } },
} as const satisfies Prisma.LibraryReferenceSelect;
type Row = Prisma.LibraryReferenceGetPayload<{ select: typeof select }>;

/** Everything a person may browse: inspectable references plus public link-only leads (never withdrawn or rejected ones). */
// Link-only leads are other people's public work: never Komendly's own pages or test fixtures.
const notOurs: Prisma.LibraryReferenceWhereInput = {
  NOT: [
    { sourceUrl: { contains: "komendly", mode: "insensitive" } },
    { sourceUrl: { contains: "/studio-examples/", mode: "insensitive" } },
    { publisher: { credit: { contains: "komendly", mode: "insensitive" } } },
    { sourceUrl: { contains: ".test/" } },
  ],
};

function visible(now: Date): Prisma.LibraryReferenceWhereInput {
  return {
    OR: [
      readyLibraryReference(now),
      { ...notOurs, status: "limited", reason: "public_discovery", publisherId: { startsWith: "public-index-" }, publisher: { enabled: true, expiresAt: { gt: now } } },
    ],
  };
}

const permitted = (r: Row): ReferenceMoment[] => {
  const p = momentList.safeParse(r.moments);
  return p.success ? p.data.filter((m) => m.category !== "sound_design" || r.publisher.allowSound) : [];
};

/** The AI reads the question; any failure (gateway off, slow, off-schema) falls back to the question's own words. */
async function interpret(question: string, workspaceId: string): Promise<{ by: "ai" | "words"; i: Interpretation }> {
  const raw = searchedWords(question);
  const fallback = { by: "words" as const, i: { words: raw, summary: question.slice(0, 160), category: null, contentClass: null, format: null } };
  if (!raw.length) return fallback;
  try {
    if (!(await rateLimit(`reference-explore:${workspaceId}`, 40, 3600))) return fallback;
    const res = await gatewayText({ system: INTERPRET_SYSTEM, prompt: question, jsonSchema: {
      type: "object", additionalProperties: false, required: ["words", "category", "contentClass", "format", "summary"],
      properties: {
        words: { type: "array", items: { type: "string" } },
        category: { type: ["string", "null"], enum: ["picture", "motion_graphics", "structure", "sound_design", null] },
        contentClass: { type: ["string", "null"], enum: ["paid_ad", "organic_edit", null] },
        format: { type: ["string", "null"] },
        summary: { type: "string" },
      },
    } }, { purpose: "reference_explore", requester: "web", timeoutMs: 20_000 });
    const parsed = parseInterpretation(res.json);
    if (!parsed) return fallback;
    return { by: "ai", i: { ...parsed, words: [...new Set([...raw, ...parsed.words])].slice(0, 28) } };
  } catch {
    return fallback;
  }
}

export async function exploreLibrary(rawInput: ExploreInput): Promise<ExploreResult> {
  const { workspaceId } = await requireReferenceAccess();
  const q = exploreInput.parse(rawInput);
  const read = q.question ? await interpret(q.question, workspaceId) : null;
  const words = read?.i.words ?? [];
  const category = q.category ?? read?.i.category ?? undefined;
  const contentClass = q.contentClass ?? read?.i.contentClass ?? undefined;
  const format = q.format ?? (read?.i.format && (["product_launch", "motion_design", "talking_head", "explainer", "product_demo", "teaser", "tiktok", "reel", "short", "long_form", "other"] as const).find((f) => f === read.i.format)) ?? undefined;
  const now = new Date();
  const base = visible(now);

  // Facets: what exists, so the filter chips show real counts (over everything visible, before the question).
  const [niches, formats, classes, byStatus] = await Promise.all([
    prisma.libraryReference.groupBy({ by: ["niche"], where: base, _count: true, orderBy: { _count: { niche: "desc" } }, take: 24 }),
    prisma.libraryReference.groupBy({ by: ["format"], where: base, _count: true, orderBy: { _count: { format: "desc" } } }),
    prisma.libraryReference.groupBy({ by: ["contentClass"], where: base, _count: true }),
    prisma.libraryReference.groupBy({ by: ["status"], where: base, _count: true }),
  ]);
  const facets: ExploreResult["facets"] = {
    niche: niches.map((n) => ({ value: n.niche, count: n._count })),
    format: formats.map((n) => ({ value: n.format, count: n._count })),
    contentClass: classes.map((n) => ({ value: n.contentClass, count: n._count })),
    inspectable: byStatus.find((s) => s.status === "ready")?._count ?? 0,
    linkOnly: byStatus.find((s) => s.status === "limited")?._count ?? 0,
  };

  const where: Prisma.LibraryReferenceWhereInput = {
    AND: [base, { ...(contentClass ? { contentClass } : {}), ...(format ? { format } : {}), ...(q.niche ? { niche: { equals: q.niche, mode: "insensitive" as const } } : {}) }],
  };
  const rows = await prisma.libraryReference.findMany({ where, orderBy: [{ publishedAt: "desc" }, { id: "asc" }], select, take: 600 });

  const scored = rows.flatMap((r) => {
    const moments = permitted(r).filter((m) => !category || m.category === category);
    if (category && r.status === "ready" && !moments.length) return [];
    const notes = [r.status === "ready" ? r.pictureIndex : "", r.status === "ready" && r.publisher.allowSound ? r.soundIndex : "", ...moments.map((m) => `${m.technique} ${m.observation} ${m.listenerEffect ?? ""} ${m.pictureSync ?? ""} ${m.layers.map((l) => `${l.layer} ${l.role}`).join(" ")}`)].join(" ");
    const title = displayTitle(r.title, r.publisher.credit, r.sourceUrl);
    const top = moments.map((m) => ({ m, s: relevance({ title: "", niche: "", credit: "", notes: `${m.technique} ${m.observation} ${m.listenerEffect ?? ""} ${m.layers.map((l) => l.role).join(" ")}` }, words) })).sort((a, b) => b.s - a.s)[0];
    const s = relevance({ title, niche: r.niche, credit: r.publisher.credit, notes }, words);
    if (words.length && !s) return [];
    // Inspectable work (frames + notes) outranks a bare link at equal relevance.
    return [{ r, title, score: s * 2 + (r.status === "ready" ? 1 : 0), moment: top && (top.s > 0 || !words.length) ? top.m : (moments[0] ?? null) }];
  }).sort((a, b) => b.score - a.score);

  const page = scored.slice(q.offset, q.offset + q.limit);
  const ids = page.filter(({ r }) => r.status === "ready").map(({ r }) => r.id);
  const firstFrames = ids.length ? await prisma.referenceFrame.groupBy({ by: ["referenceId"], where: { referenceId: { in: ids } }, _min: { timestampMs: true } }) : [];
  const frameOf = new Map(firstFrames.map((f) => [f.referenceId, f._min.timestampMs]));

  const items: ExploreCard[] = page.map(({ r, title, moment }) => {
    const ts = frameOf.get(r.id);
    return {
      id: r.id, title, credit: r.publisher.credit, niche: r.niche, format: r.format, contentClass: r.contentClass === "paid_ad" ? "paid_ad" : "organic_edit",
      availability: r.status === "ready" ? "inspectable" : "link_only", sourceUrl: r.sourceUrl, durationMs: r.durationMs,
      aspect: r.width && r.height ? r.width / r.height : null,
      thumb: r.status === "ready" && ts != null ? framePath(r.id, ts) : null,
      match: moment ? { technique: moment.technique, text: moment.listenerEffect ?? moment.observation, startMs: moment.startMs, category: moment.category } : null,
    };
  });
  return {
    items, total: scored.length, nextOffset: scored.length > q.offset + q.limit ? q.offset + q.limit : null, facets,
    understood: read ? { by: read.by, summary: read.i.summary, words: read.i.words.slice(0, 14), category: category ?? null, contentClass: contentClass ?? null, format: format ?? null } : null,
  };
}
