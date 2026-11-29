import type { Metadata } from "next";
import { AdTeardownTool } from "@/components/tools/ad-teardown-tool";
import { FreebieOff, FreebiePage } from "@/components/tools/freebie-page";
import { teardownEnabled } from "@/lib/growth/ad-teardown-server";
import { TEARDOWN_STALE_DAYS } from "@/lib/growth/ad-teardown";
import { FREEBIE_LIMITS } from "@/lib/growth/freebies";
import { getFreeTool } from "@/lib/growth/free-tools";
import { vocab } from "@/lib/growth/vocabulary";

export const revalidate = 300;

const SLUG = "competitor-ad-teardown";
const t = getFreeTool(SLUG)!;
const v = vocab(`tool:${SLUG}`)!;
const PATH = `/tools/${SLUG}`;

export const metadata: Metadata = { title: v.title, description: t.description, alternates: { canonical: PATH }, openGraph: { title: v.title, description: t.description, url: PATH } };

export default async function CompetitorAdTeardownPage() {
  const on = await teardownEnabled().catch(() => false);
  return (
    <FreebiePage
      slug={SLUG}
      name={t.name}
      description={t.description}
      h1={v.h1}
      intro={v.intro}
      tool={on ? <AdTeardownTool /> : <FreebieOff />}
      checks={{
        title: "What the teardown checks",
        items: [
          { label: "How many ads they run", body: "The count of active ads Meta shows for their Page in the US. One ad means they can't test. Several means they can." },
          { label: "How long each ad has run", body: `The start date of every ad. A long runner is worth a close look. Ads over ${TEARDOWN_STALE_DAYS} days are marked stale.` },
          { label: "Format", body: "Image, video or carousel. A format they never use is an open lane for you." },
          { label: "Offer and hook", body: "The first line people read, and any offer words: something free, a price, a % off or a deal." },
          { label: "Button", body: "The call to action on each ad. \"Learn more\" asks for little. \"Get a free quote\" asks for one clear step." },
        ],
      }}
      example={{
        title: "A worked example",
        body: (
          <>
            <p>Say you run a roofing company and paste a rival roofer&apos;s Page (a made-up example). The Ad Library shows 2 live ads. Both are images. One started 140 days ago with the first line &quot;Storm damage? We can help.&quot; and a &quot;Learn more&quot; button. Neither names an offer.</p>
            <p>The teardown says: they keep paying for that storm ad, so storm damage is the problem their buyers have. What&apos;s missing: no offer, no video, a vague button and nothing new in months. Your play: a short video of a real inspection, with &quot;Book your free roof check&quot; as the one action.</p>
          </>
        ),
      }}
      how={{
        title: "How this works and where the data comes from",
        body: (
          <>
            <p>We read Meta&apos;s public Ad Library: the same page anyone can open at facebook.com/ads/library. We look at active US ads for the Page you paste. We don&apos;t log in to any account, and we can&apos;t see spend or results.</p>
            <p>The counts, dates, formats, offers and buttons come straight from that page. AI writes the plain-words summary from those facts only. We check it so it adds no numbers that aren&apos;t in the data. If the AI is busy, you get the rule-based teardown.</p>
            <p>Your teardown is private. We never publish it and never show it to the competitor. Free limit: {FREEBIE_LIMITS[SLUG].perDay} teardowns per visitor per day. Komendly made this tool. Meta did not make or endorse it.</p>
          </>
        ),
      }}
      faq={[...v.faq, ...t.faq, { q: "What if they run no ads?", a: "Then the teardown says so. The feed in your area is open, and your ads won't compete with theirs." }, { q: "Why can't you find their Page?", a: "Some Pages run no ads, and some names match many businesses. Paste their Facebook Page link or the website their ads link to." }]}
      related={[{ href: "/tools/meta-ads-audit", label: "Audit your own ads" }, { href: "/tools/ad-score", label: "Score an ad" }, { href: "/tools/competitor-ad-watch", label: "Weekly competitor ad watch" }]}
    />
  );
}
