/* eslint-disable @next/next/no-img-element -- presigned bucket URLs via redirect; next/image can't optimise them */
import { GOAL_PLAIN } from "@/lib/ads/run-labels";
import type { AdGoalValue, Extraction } from "@/lib/ads/contracts";

const SHOWN_WORRIES = 3;

/** "example.com/services" from a full URL (the page ads link to), never the raw https:// string. */
export function shortPage(url: string): string {
  try {
    const u = new URL(url);
    return `${u.host.replace(/^www\./, "")}${u.pathname === "/" ? "" : u.pathname}`;
  } catch {
    return url;
  }
}

export interface SummaryDraft {
  audience: string;
  mainOffer: string;
  pains: string[];
  landingPage: string;
  goal: AdGoalValue;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 py-4 sm:grid-cols-[11rem_1fr] sm:gap-6">
      <dt className="text-sm font-medium text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-base leading-relaxed [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

const NOT_FOUND = <span className="text-muted-foreground">Ozzy couldn&apos;t tell. Tap Change something to add it.</span>;

/** What Ozzy found, in plain words and read-only: the whole check on one short card. Shows the live draft, so edits show here. */
export function ConfirmSummary({ extraction, logoUrl, draft, footer }: { extraction: Extraction; logoUrl: string | null; draft: SummaryDraft; footer?: React.ReactNode }) {
  const worries = draft.pains.map((p) => p.trim()).filter(Boolean);
  const more = Math.max(0, worries.length - SHOWN_WORRIES);
  return (
    <section aria-label="What Ozzy found" data-testid="confirm-summary" className="overflow-hidden rounded-2xl border bg-card/80 shadow-sm backdrop-blur">
      <div className="flex items-center gap-4 border-b p-5">
        {logoUrl ? (
          <img src={logoUrl} alt={`${extraction.brandName} logo`} className="size-14 shrink-0 rounded-xl border bg-white object-contain p-1.5" />
        ) : (
          <div aria-hidden className="flex size-14 shrink-0 items-center justify-center rounded-xl border bg-muted text-xl font-semibold">{extraction.brandName.slice(0, 1).toUpperCase()}</div>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-lg font-semibold leading-tight">{extraction.brandName}</p>
          <p className="truncate text-sm text-muted-foreground">{extraction.domain}</p>
        </div>
        {extraction.colors.length > 0 && (
          <div className="flex shrink-0 -space-x-1.5" role="img" aria-label="Your brand colours">
            {extraction.colors.slice(0, 4).map((c) => (
              // brand colour swatch: user data, intentionally inline. Swatches only, no codes.
              <span key={`${c.hex}-${c.role}`} aria-hidden className="size-6 rounded-full border-2 border-card" style={{ backgroundColor: c.hex }} />
            ))}
          </div>
        )}
      </div>
      <dl className="divide-y px-5">
        <Row label="What you sell">{draft.mainOffer.trim() || NOT_FOUND}</Row>
        <Row label="Who it's for">{draft.audience.trim() || NOT_FOUND}</Row>
        <Row label="What your ads will say">
          {worries.length === 0 ? (
            <span className="text-muted-foreground">Ozzy will pick the strongest points from your website.</span>
          ) : (
            <>
              <ul className="list-disc space-y-1 pl-5">
                {worries.slice(0, SHOWN_WORRIES).map((w, i) => <li key={`${i}-${w}`}>{w}</li>)}
              </ul>
              {more > 0 && <p className="mt-1 text-sm text-muted-foreground">and {more} more</p>}
            </>
          )}
        </Row>
        <Row label="Your ads send people to">{shortPage(draft.landingPage) || NOT_FOUND}</Row>
        <Row label="What your ads are for">{GOAL_PLAIN[draft.goal]}</Row>
      </dl>
      {footer && <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t bg-muted/30 px-5 py-3">{footer}</div>}
    </section>
  );
}
