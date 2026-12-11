import Link from "next/link";
import { PageHeader } from "@/components/ui/page-header";
import { primaryActionClass, secondaryActionClass, textLinkClass } from "@/components/ui/action-styles";
import { AdsHttpError } from "@/lib/ads/workspace";
import { requireReferenceAccess, searchLibrary } from "@/lib/reference-library/catalog-server";
import { findReferences, type ReferenceMoment } from "@/lib/reference-library/contracts";
import { browsePublicLeads } from "@/lib/reference-library/research-server";
import { savedReferenceMoments } from "@/lib/reference-library/selections-server";
import { referenceLibraryBillingOptions } from "@/lib/reference-library/billing-checkout-server";
import { LibraryBilling } from "./library-controls";
import { PlanDraft } from "./plan-draft";

export const metadata = { title: { absolute: "Reference library" }, robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const fields = "min-h-11 min-w-0 rounded-lg border border-input bg-background px-3 text-foreground focus-visible:ring-2 focus-visible:ring-ring";
const labels: Record<ReferenceMoment["category"], string> = { picture: "Picture and cuts", motion_graphics: "Motion graphics", structure: "Story and structure", sound_design: "Sound design" };

export default async function ReferenceLibraryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { q, category, contentClass, after, view, session_id: sessionId } = await searchParams;
  const parsed = findReferences.safeParse({ query: q, category: category || undefined, contentClass: contentClass || undefined, offset: typeof after === "string" ? Number(after) : undefined });
  const input = parsed.success ? parsed.data : findReferences.parse({});
  let result: Awaited<ReturnType<typeof searchLibrary>> | undefined;
  let message = "";
  const discovery = view === "discovery";
  let leads: Awaited<ReturnType<typeof browsePublicLeads>> | undefined;
  const saved = view === "saved";
  let savedItems: Awaited<ReturnType<typeof savedReferenceMoments>> | undefined;
  let offer = false;
  try {
    await requireReferenceAccess();
    if (discovery) leads = await browsePublicLeads({ query: input.query.slice(0, 120), limit: 24 });
    else if (saved) savedItems = await savedReferenceMoments();
    else result = await searchLibrary(input);
  }
  catch (error) {
    offer = error instanceof AdsHttpError && error.code === "reference_access_required";
    message = error instanceof AdsHttpError ? error.message : "We couldn’t load the library. Try again in a moment.";
  }
  const billing = await referenceLibraryBillingOptions().catch(() => null);
  const canCheckout = offer && Boolean(billing?.canCheckout);
  const canManage = Boolean(billing?.canManage);
  const checkoutSession = typeof sessionId === "string" ? sessionId : undefined;
  const next = result?.nextOffset != null ? new URLSearchParams({ q: input.query, category: input.category ?? "", contentClass: input.contentClass ?? "", after: String(result.nextOffset) }) : null;
  return (
    <section className="min-w-0 space-y-6">
      <PageHeader title="Reference library" description="Find an edit worth studying. See when it happens, who made it, and what you can take into your own work." />
      <nav aria-label="Reference catalog views" className="flex flex-wrap gap-2">
        <Link href="/dashboard/references" aria-current={!discovery && !saved ? "page" : undefined} className={secondaryActionClass}>Inspectable references</Link>
        <Link href="/dashboard/references?view=discovery" aria-current={discovery ? "page" : undefined} className={secondaryActionClass}>Public discovery</Link>
        <Link href="/dashboard/references?view=saved" aria-current={saved ? "page" : undefined} className={secondaryActionClass}>Saved moments</Link>
      </nav>
      {(canCheckout || canManage || checkoutSession) && <LibraryBilling canCheckout={canCheckout} canManage={canManage} sessionId={checkoutSession} />}
      {message ? <p role="status" className="rounded-xl border border-border p-4 text-foreground">{message}</p> : (
        <>
          {saved ? <section className="space-y-3" aria-label="Workspace saved moments">
            <p className="text-sm text-muted-foreground">Moments and notes saved to this workspace.</p>
            {savedItems?.length ? <ol className="divide-y divide-border border-y border-border">{savedItems.map((item) => <li key={item.id} className="space-y-1 py-3">
              {item.available ? <><Link className={textLinkClass} href={`/dashboard/references/${item.referenceId}#${item.momentId}`}>{item.title}: {item.moment.technique}</Link>{item.note && <p className="break-words text-sm">{item.note}</p>}</> : <p className="text-sm">This saved moment is no longer available.</p>}
            </li>)}</ol> : <p className="text-sm">No moments saved yet.</p>}
            <PlanDraft choices={(savedItems ?? []).flatMap((item) => item.available && item.canPlan ? [{ id: item.referenceId, momentId: item.momentId, title: item.title, technique: item.moment.technique }] : [])} />
          </section> : discovery ? (
            <section aria-label="Public publisher links" className="space-y-3">
              <p className="text-sm text-muted-foreground">Official launches and studio portfolios. These links don’t include timed frames or listening, and paid delivery isn’t inferred.</p>
              <form action="/dashboard/references" className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="view" value="discovery" />
                <label className="grid gap-1 text-sm">Search public links<input name="q" className={fields} maxLength={120} defaultValue={input.query} /></label>
                <button className={primaryActionClass} type="submit">Search</button>
              </form>
              {leads?.items.length ? <ol className="divide-y divide-border border-y border-border">{leads.items.map((item) => <li key={item.id} className="min-w-0 space-y-1 py-3">
                <a href={item.sourceUrl} target="_blank" rel="noopener noreferrer" className={textLinkClass}>{item.title}</a>
                <p className="break-words text-sm text-muted-foreground">{item.credit} / {item.niche}</p>
              </li>)}</ol> : <p role="status" className="text-sm">No publisher links match yet.</p>}
            </section>
          ) : <>
          <form className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto_auto_auto] lg:items-end" action="/dashboard/references">
            <label className="grid min-w-0 gap-1 text-sm font-medium" htmlFor="ref-q">Search techniques or sounds
              <input id="ref-q" name="q" maxLength={240} className={fields} defaultValue={input.query} placeholder="Close Foley, then a warmer music cue" />
            </label>
            <label className="grid gap-1 text-sm font-medium" htmlFor="ref-category">Technique
              <select id="ref-category" name="category" className={fields} defaultValue={input.category ?? ""}>
                <option value="">All techniques</option>{Object.entries(labels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-sm font-medium" htmlFor="ref-class">Content
              <select id="ref-class" name="contentClass" className={fields} defaultValue={input.contentClass ?? ""}>
                <option value="">All content</option><option value="paid_ad">Paid ads</option><option value="organic_edit">Organic edits</option>
              </select>
            </label>
            <button className={primaryActionClass} type="submit">Search</button>
          </form>
          {!result?.items.length ? <p className="rounded-xl border border-border p-4 text-foreground">{input.query || input.category || input.contentClass ? "No inspectable references match. Try a broader search." : "No inspectable references have been published yet."}</p> : (
            <ol className="divide-y divide-border border-y border-border">
              {result.items.map((item) => (
                <li key={item.id} className="space-y-1 py-3">
                  <Link href={`/dashboard/references/${item.id}`} className={textLinkClass}>{item.title}</Link>
                  <p className="break-words text-sm text-muted-foreground">{item.citation.credit} / {item.niche} / {item.contentClass === "paid_ad" ? "Paid ad" : "Organic edit"}</p>
                  {item.match && <p className="break-words text-sm"><strong>{item.match.technique}:</strong> {item.match.listenerEffect ?? item.match.observation}</p>}
                </li>
              ))}
            </ol>
          )}
          {result?.limitedSearchWindow && <p className="text-sm text-muted-foreground">This search covers up to 400 recent candidates. Narrow your filters to see more precise matches.</p>}
          {next && <Link className={secondaryActionClass} href={`/dashboard/references?${next}`}>More references</Link>}
          </>}
        </>
      )}
    </section>
  );
}
