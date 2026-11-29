import type { Metadata } from "next";
import { AdScoreTool } from "@/components/tools/ad-score-tool";
import { FreebieOff, FreebiePage } from "@/components/tools/freebie-page";
import { AD_SCORE_RUBRIC } from "@/lib/growth/ad-score";
import { adScoreEnabled } from "@/lib/growth/ad-score-server";
import { FREEBIE_LIMITS } from "@/lib/growth/freebies";
import { getFreeTool } from "@/lib/growth/free-tools";
import { vocab } from "@/lib/growth/vocabulary";

// Canonical home of the old ad copy grader too: /tools/ad-copy-grader 308s here (LEGACY_TOOL_SLUGS).
export const revalidate = 300;

const SLUG = "ad-score";
const t = getFreeTool(SLUG)!;
const v = vocab(`tool:${SLUG}`)!;
const PATH = `/tools/${SLUG}`;

export const metadata: Metadata = { title: v.title, description: t.description, alternates: { canonical: PATH }, openGraph: { title: v.title, description: t.description, url: PATH } };

export default async function AdScorePage() {
  const on = await adScoreEnabled().catch(() => false);
  return (
    <FreebiePage
      slug={SLUG}
      name={t.name}
      description={t.description}
      h1={v.h1}
      intro={v.intro}
      tool={on ? <AdScoreTool /> : <FreebieOff />}
      checks={{ title: "The 4 rules behind the score", items: AD_SCORE_RUBRIC.map((r) => ({ label: `${r.label} (${r.max} points)`, body: r.rule })) }}
      example={{
        title: "A worked example",
        body: (
          <>
            <p>Before: &quot;We are a family business that has been providing quality cleaning services for many years. Contact us today or visit our website to learn more!&quot;</p>
            <p>Callout 0/25: nothing says who it&apos;s for. Outcome 0/25: no result and no detail. Call to action 10/25: it asks for two things (contact, visit) plus a vague &quot;learn more&quot;. Plain words 25/25: short sentences, no filler. Total: 35/100.</p>
            <p>After: &quot;Austin homeowners: come home to a spotless kitchen. We clean while you&apos;re at work. Book your clean.&quot; Callout 25, call to action 25, plain words 25. Outcome gets 15, not 25: it names a result but no price or time frame, because the original gave none and the rewrite never invents one. Total: 90/100.</p>
          </>
        ),
      }}
      how={{
        title: "How this works",
        body: (
          <>
            <p>The score uses fixed rules, not AI, so the same ad always gets the same score. The rules come from the direct-response method Komendly&apos;s own ad writer follows: every ad needs a callout, a concrete outcome and one call to action. The plain-words check uses our house writing rules: short sentences, active voice and no filler words.</p>
            <p>The rewrite is one version written by AI from your ad only. We reject it if it adds a number that wasn&apos;t in your ad. Free limit: {FREEBIE_LIMITS[SLUG].perDay} scores per visitor per day, because each rewrite costs us an AI run. We don&apos;t store your ad text.</p>
          </>
        ),
      }}
      faq={[...v.faq, ...t.faq, { q: "Is this the old ad copy grader?", a: "Yes, upgraded. It now scores on 4 selling rules and writes one better version for you." }, { q: "What is a callout?", a: "The first words that make the right buyer think \"this is for me\", like \"Tampa pet owners\" or \"Is your AC blowing warm air?\"" }]}
      related={[{ href: "/tools/meta-ads-audit", label: "Audit your live ads" }, { href: "/tools/competitor-ad-teardown", label: "Tear down a competitor's ads" }, { href: "/tools/ad-copy-generator", label: "Ad copy generator" }]}
    />
  );
}
