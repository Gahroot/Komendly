import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Cards, Faq, FinalCta, Hero, LINK, Section, Shell, Steps } from "@/components/integrations/parts";
import { faqJsonLd, graph, jsonLdString } from "@/lib/seo/jsonld";
import { SITE_URL } from "@/lib/site";

// Service-business entry point for the owner growth service (docs/product/owner-growth-service.md). Plain words, no
// promised lead or sales numbers. Sign-up reuses /ads/signup and lands on /ads/growth onboarding.
const TITLE = "Ozzy answers your new inquiries in minutes";
const DESCRIPTION = "For local and professional service businesses. Ozzy replies to new website, Facebook lead ad and Jobber inquiries within minutes, inside rules you approve, and shows which jobs got paid.";
const START = "/ads/signup?next=%2Fads%2Fgrowth&utm_source=grow&utm_campaign=grow";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "/grow" },
  openGraph: { title: TITLE, description: DESCRIPTION, url: "/grow" },
};

const DOES = [
  { title: "Replies while you're on a job", line: "When someone fills in your website form or lead ad, Ozzy writes back within minutes. He thanks them, repeats what they asked for and asks the one or two questions you'd ask: the address, the size of the job, when suits them." },
  { title: "Never makes up prices or dates", line: "Ozzy only uses facts you confirmed. Price questions, urgent jobs, out-of-area requests and anything on your \"always hand to me\" list come to you, with a draft ready." },
  { title: "You set the rules", line: "Start in practice mode: Ozzy drafts and you approve each reply. When you're happy, approve a written rule (ZIP codes, daily limit, quiet hours) and he replies on his own inside it. Pause him with one tap." },
  { title: "Shows what got paid", line: "Connect Stripe (read-only) or Jobber and paid invoices show up as verified results. What you type in yourself is labelled separately, and so is open work by stage." },
];

const FAQ = [
  { q: "Who is this for?", a: "Local and professional service businesses that get inquiries by web form, Facebook or Instagram lead ads, or Jobber requests: trades, home services, cleaners and consultants." },
  { q: "Will Ozzy send anything without my OK?", a: "Not at first. New accounts start in practice mode: every reply waits for your approval. Ozzy only replies on his own after you approve a written rule, and only inside it." },
  { q: "Does it get me more leads?", a: "We don't promise numbers. Ozzy makes sure every inquiry gets a fast, useful reply and shows you what happened to it, with paid jobs verified from Stripe or Jobber." },
  { q: "What does it cost?", a: "Setting up and practice mode are free. Letting Ozzy send replies to your customers needs a paid Komendly plan; see pricing." },
  { q: "What can Komendly see in Stripe?", a: "Only what a read-only restricted key allows: invoices, checkout payments and refunds. It can't charge, refund or change anything." },
];

function StartButton({ children }: { children: React.ReactNode }) {
  return (
    <Link href={START} prefetch={false} className="inline-flex h-12 items-center gap-2 rounded-xl bg-[var(--studio-gold)] px-6 text-base font-semibold text-[#2a0f10] shadow-[0_0_24px_#ffcf4a55] transition hover:brightness-105">
      {children} <ArrowRight className="size-4" aria-hidden />
    </Link>
  );
}

const jsonLd = jsonLdString(graph(faqJsonLd(FAQ, `${SITE_URL}/grow`)));

export default function GrowPage() {
  return (
    <Shell jsonLd={jsonLd}>
      <Hero
        kicker="For service businesses"
        title="Every new inquiry gets a useful reply in minutes"
        also="Website forms, Facebook and Instagram lead ads, and Jobber requests, in one inbox."
        intro={<p>Ozzy answers new inquiries for you, inside rules you approve, and hands you the ones that need your judgment. Each month you see what moved forward and which jobs were paid.</p>}
        cta={<StartButton>Set up Ozzy, free</StartButton>}
      />
      <Section id="how-title" title="How it works">
        <Steps steps={[
          { title: "Paste your website", body: <p>Ozzy reads it and proposes a short brief: your services, area, hours. You fix anything that&apos;s wrong.</p> },
          { title: "Connect your form", body: <p>Copy one link into your website form, Zapier or email forwarding. Lead ads and Jobber connect too.</p> },
          { title: "See a real reply", body: <p>Send a test inquiry and approve or edit Ozzy&apos;s draft.</p> },
        ]} />
      </Section>
      <Section id="does-title" title="What Ozzy does">
        <Cards items={DOES} />
        <p className="mt-6 text-sm text-muted-foreground">Use Jobber? See <Link href="/integrations/jobber" className={LINK}>the Jobber app</Link>. Plans are on <Link href="/ads/pricing" className={LINK}>pricing</Link>.</p>
      </Section>
      <Faq items={FAQ} />
      <FinalCta title="Stop losing inquiries to slow replies." line="Practice mode is free. Nothing is sent until you say so." cta={<StartButton>Set up Ozzy</StartButton>} />
    </Shell>
  );
}
