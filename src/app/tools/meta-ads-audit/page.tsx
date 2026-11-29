import type { Metadata } from "next";
import { FreebieOff, FreebiePage } from "@/components/tools/freebie-page";
import { MetaAdsAuditTool } from "@/components/tools/meta-ads-audit-tool";
import { loadAdlibReport } from "@/lib/growth/adlib-report-server";
import { FREEBIE_LIMITS } from "@/lib/growth/freebies";
import { getFreeTool } from "@/lib/growth/free-tools";
import { AUDIT_RUBRIC, AUDIT_STALE_DAYS, auditTradeOptions } from "@/lib/growth/meta-ads-audit";
import { auditEnabled } from "@/lib/growth/meta-ads-audit-server";
import { vocab } from "@/lib/growth/vocabulary";

// Canonical home of the old Meta Ad Check too: /tools/meta-ad-check 308s here (LEGACY_TOOL_SLUGS).
export const revalidate = 300;

const SLUG = "meta-ads-audit";
const t = getFreeTool(SLUG)!;
const v = vocab(`tool:${SLUG}`)!;
const PATH = `/tools/${SLUG}`;

export const metadata: Metadata = { title: v.title, description: t.description, alternates: { canonical: PATH }, openGraph: { title: v.title, description: t.description, url: PATH } };

export default async function MetaAdsAuditPage() {
  const [on, report] = await Promise.all([auditEnabled().catch(() => false), loadAdlibReport()]);
  return (
    <FreebiePage
      slug={SLUG}
      name={t.name}
      description={t.description}
      h1={v.h1}
      intro={v.intro}
      tool={on ? <MetaAdsAuditTool trades={auditTradeOptions(report)} /> : <FreebieOff />}
      checks={{ title: "How the score works", items: AUDIT_RUBRIC.map((r) => ({ label: `${r.label} (${r.max} points)`, body: r.rule })) }}
      example={{
        title: "A worked example",
        body: (
          <>
            <p>Take a made-up plumber with 2 live ads. One is an image that started 95 days ago. The other is an image that started 20 days ago. Neither names an offer.</p>
            <p>Score: ads running now 15/15. Enough ads at once: it depends on your trade&apos;s median; with a median of 1, 2 ads earn 20/20. No stale ads 10/25, since one ad is over {AUDIT_STALE_DAYS} days but the other is newer. A recent new ad 15/15. Format mix 5/10 (images only). Offer 0/15. Total: 65/100.</p>
            <p>The fixes: replace the 95-day ad, add an offer like a free estimate, and add a video ad. Every point and fix traces back to a fact you can check in the Ad Library.</p>
          </>
        ),
      }}
      how={{
        title: "How this works and where the data comes from",
        body: (
          <>
            <p>We read Meta&apos;s public Ad Library for the Page you paste: active ads shown in the US, with each ad&apos;s start date, format and text. We don&apos;t log in to your account, and we can&apos;t see spend, reach or results.</p>
            <p>The benchmark comes from Komendly&apos;s Ad Library snapshot of {report.advertisers} local service advertisers, collected {report.collectedOn}: median live ads, median days running and the share that name an offer, per trade. Trades with fewer than 20 advertisers use the all-trades figures. <a href="/reports/local-service-meta-ads" className="underline">See the full report</a>.</p>
            <p>The score uses fixed rules, not AI, so the same ads always get the same score. Free limit: {FREEBIE_LIMITS[SLUG].perDay} audits per visitor per day. Your audit is private. Komendly made this tool. Meta did not make or endorse it.</p>
          </>
        ),
      }}
      faq={[...v.faq, ...t.faq, { q: "Is this the old Meta Ad Check?", a: "Yes, upgraded. It now compares you with your trade's numbers, flags ads over 60 days as stale, checks for an offer and gives you 3-5 fixes." }, { q: "Why does it say no ads were found?", a: "The Ad Library lists only active ads. If yours are paused, or your Page runs none in the US, there is nothing to audit. Paste your Facebook Page link if your website didn't match." }]}
      related={[{ href: "/tools/competitor-ad-teardown", label: "Tear down a competitor's ads" }, { href: "/tools/ad-score", label: "Score an ad" }, { href: "/tools/competitor-ad-watch", label: "Weekly competitor ad watch" }]}
    />
  );
}
