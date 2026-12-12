import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/ui/page-header";
import { secondaryActionClass } from "@/components/ui/action-styles";
import { AdsHttpError } from "@/lib/ads/workspace";
import { exploreLibrary } from "@/lib/reference-library/explore-server";
import { exploreInput, type ExploreResult } from "@/lib/reference-library/explore";
import { AskBar } from "./ask-bar";
import { ReferenceCard } from "./card";
import { Filters } from "./filters";

export const metadata = { title: { absolute: "Explore the reference library" }, robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

type Search = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;

export default async function ExplorePage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const params: Record<string, string> = {};
  for (const k of ["category", "contentClass", "format", "niche"]) { const v = one(sp[k]); if (v) params[k] = v; }
  const question = (one(sp.q) ?? "").slice(0, 300);
  const after = Number(one(sp.after)) || 0;
  return (
    <section className="min-w-0 space-y-6">
      <PageHeader title="Reference library" description="Ask in plain English, or browse everything. Open any edit to see its frames, cuts and sound." />
      <nav aria-label="Reference views" className="flex flex-wrap gap-2">
        <Link href="/dashboard/references/explore" aria-current="page" className={secondaryActionClass}>Explore</Link>
        <Link href="/dashboard/references" className={secondaryActionClass}>Search by keyword</Link>
        <Link href="/dashboard/references/sound" className={secondaryActionClass}>Sound design</Link>
        <Link href="/dashboard/references?view=saved" className={secondaryActionClass}>Saved moments</Link>
      </nav>
      <AskBar question={question} params={params} />
      <Suspense key={`${question}|${JSON.stringify(params)}|${after}`} fallback={<Loading asking={Boolean(question)} />}>
        <Results question={question} params={params} after={after} />
      </Suspense>
    </section>
  );
}

async function Results({ question, params, after }: { question: string; params: Record<string, string>; after: number }) {
  let result: ExploreResult;
  try {
    result = await exploreLibrary(exploreInput.parse({ question, offset: after, ...params }));
  } catch (error) {
    const message = error instanceof AdsHttpError ? error.message : "We couldn’t load the library. Try again in a moment.";
    return <p role="status" className="rounded-xl border border-border p-4 text-foreground">{message}</p>;
  }
  const filtered = Boolean(question || Object.keys(params).length);
  const more = result.nextOffset != null ? new URLSearchParams({ ...params, ...(question ? { q: question } : {}), after: String(result.nextOffset) }) : null;
  return (
    <div className="space-y-5">
      <Filters facets={result.facets} params={params} question={question} />
      {result.understood && (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground" aria-live="polite">
          <span className="font-medium text-foreground">{result.understood.by === "ai" ? "Looking for" : "Searching for"}: {result.understood.summary || question}</span>
          {result.understood.words.slice(0, 8).map((w) => <span key={w} className="rounded-full border border-border px-2 py-0.5 text-xs">{w}</span>)}
        </p>
      )}
      <p className="text-sm text-muted-foreground">
        {filtered ? `${result.total} match${result.total === 1 ? "" : "es"}` : `${result.total} references`} · {result.facets.inspectable} with frames and editing notes · {result.facets.linkOnly} public links to the original
      </p>
      {result.items.length ? (
        <ol className="grid grid-cols-2 gap-x-4 gap-y-7 md:grid-cols-3 xl:grid-cols-4">
          {result.items.map((item) => <li key={item.id} className="min-w-0"><ReferenceCard item={item} /></li>)}
        </ol>
      ) : (
        <div className="rounded-2xl border border-dashed border-border p-8 text-center">
          <p className="font-medium text-foreground">{filtered ? "Nothing matches that yet." : "The library is empty right now."}</p>
          <p className="mt-1 text-sm text-muted-foreground">{filtered ? "Try fewer words, a different technique, or clear the filters." : "Entries show up here as publishers are added."}</p>
          {filtered && <Link href="/dashboard/references/explore" className={`${secondaryActionClass} mt-4`}>Show everything</Link>}
        </div>
      )}
      {more && <Link className={secondaryActionClass} href={`/dashboard/references/explore?${more}`}>More references</Link>}
    </div>
  );
}

function Loading({ asking }: { asking: boolean }) {
  return (
    <div className="space-y-5" aria-busy="true">
      <p className="text-sm text-muted-foreground">{asking ? "Reading your question and searching…" : "Loading the library…"}</p>
      <div className="grid grid-cols-2 gap-x-4 gap-y-7 md:grid-cols-3 xl:grid-cols-4">
        {Array.from({ length: 8 }, (_, i) => <div key={i} className="space-y-2"><div className="aspect-video animate-pulse rounded-xl bg-muted" /><div className="h-3 w-3/4 animate-pulse rounded bg-muted" /><div className="h-3 w-1/2 animate-pulse rounded bg-muted" /></div>)}
      </div>
    </div>
  );
}
