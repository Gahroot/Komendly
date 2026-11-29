import type { Metadata } from "next";
import Link from "next/link";
import { JsonLd } from "@/components/json-ld";
import { Breadcrumbs } from "@/components/ad-examples/parts";
import { fraunces } from "@/components/studio/fonts";
import { StudioFooter } from "@/components/studio/studio-footer";
import { StudioNav } from "@/components/studio/studio-nav";
import { StudioRoot } from "@/components/studio/studio-spell";
import { toolCtaHref } from "@/lib/growth/free-tools-links";
import { freeToolsEnabled } from "@/lib/growth/free-tools-server";
import { absoluteUrl } from "@/lib/site";
import { breadcrumbJsonLd, faqJsonLd, freeToolJsonLd, graph } from "@/lib/seo/jsonld";
import { STUDIO_EXAMPLES, studioExamplePoster, studioExampleSrc } from "@/lib/studio/examples";
import { STUDIO_MAX_SECONDS, STUDIO_PRICE } from "@/lib/studio/contracts";
import { sampleTrade, STUDIO_TOOL_SLUG } from "@/lib/studio/tool";
import { AnimatedAdTool } from "./tool-form";
import "@/components/studio/studio.css";

// Public, cacheable (ISR 5 min so the sys_free_tools kill switch shows quickly). No cookies read here.
export const revalidate = 300;

const PATH = `/tools/${STUDIO_TOOL_SLUG}`;
const TITLE = "Make an animated video ad for your business in one sentence";
const DESCRIPTION = "Free animated video ad maker. Type one sentence and your website. Ozzy makes a finished animated ad in your logo and colors. Your first video is free, no card.";

export const metadata: Metadata = { title: TITLE, description: DESCRIPTION, alternates: { canonical: PATH }, openGraph: { title: TITLE, description: DESCRIPTION, url: PATH } };

const DEMOS = ["roofer", "dentist", "landscaper"].map((id) => STUDIO_EXAMPLES.find((e) => e.id === id)).filter((e) => e !== undefined);

const STEPS = [
  { title: "Website", body: "Ozzy reads your site for your name, offer and photos." },
  { title: "Brand", body: "He pulls your logo, colors and fonts." },
  { title: "Script", body: "He writes short lines from your sentence." },
  { title: "Animation", body: "He writes code that moves your words and logo. No stock AI clips." },
  { title: "MP4", body: "You get a video file in 9:16, 1:1 or 16:9. Download it and post it." },
] as const;

const FAQ = [
  { q: "Is it free?", a: `Yes. Your first Ozzy Studio video is free, with no card. After that, a new video costs ${STUDIO_PRICE.newShort} credits. Plans add credits each month.` },
  { q: "Why not ask a general AI chat tool?", a: "General AI chat tools can write a script. For a finished video, they make you write code or set up add-ons, then run many steps. Ozzy does all of it from one sentence." },
  { q: "Is this AI video footage?", a: "No. Ozzy writes code that animates your text, logo and colors. Then he renders it into an MP4. That keeps your brand sharp and the words spelled right." },
  { q: "What sizes and lengths do I get?", a: `Ask for 9:16 for Reels and Stories, 1:1 for the feed or 16:9 for YouTube. Your free video runs up to ${STUDIO_MAX_SECONDS.free} seconds.` },
  { q: "Can I change it?", a: `Yes. Tell Ozzy what to change in the chat. The first ${STUDIO_PRICE.includedRevisions} changes to each video are included.` },
  { q: "Will it bring me more customers?", a: "We can't promise that. You get a finished ad to test. How it does depends on your offer, your audience and where you post it." },
] as const;

export default async function AnimatedVideoAdPage() {
  const on = await freeToolsEnabled();
  const freeAdsHref = toolCtaHref(STUDIO_TOOL_SLUG, "cap");
  return (
    <StudioRoot className={`${fraunces.variable} min-h-screen bg-[#0c0820]`}>
      <JsonLd data={graph(freeToolJsonLd({ name: "Animated video ad maker", description: DESCRIPTION, path: PATH }), breadcrumbJsonLd([{ name: "Home", path: "/" }, { name: "Free tools", path: "/tools" }, { name: "Animated video ad", path: PATH }]), faqJsonLd([...FAQ], absoluteUrl(PATH)))} />
      <StudioNav signedIn={false} />
      <main className="px-4 sm:px-6">
        <header className="mx-auto max-w-2xl pt-8 text-center sm:pt-12">
          <div className="flex justify-center"><Breadcrumbs items={[{ name: "Home", href: "/" }, { name: "Free tools", href: "/tools" }, { name: "Animated video ad" }]} /></div>
          <h1 className="font-display mt-4 text-balance text-[2rem] font-medium leading-[1.08] tracking-[-0.025em] sm:text-5xl">Make an animated video ad for your business in one sentence</h1>
          <p className="mx-auto mt-4 max-w-xl text-muted-foreground sm:text-lg">One sentence in. A finished animated ad out, in your logo and colors.</p>
        </header>
        <section className="mx-auto mt-6 max-w-xl" aria-label="Make your animated video ad">
          <AnimatedAdTool on={on} freeAdsHref={freeAdsHref} />
        </section>

        <section className="mx-auto mt-16 max-w-3xl" aria-labelledby="why-title">
          <h2 id="why-title" className="font-display text-2xl font-medium sm:text-3xl">One sentence, not ten steps</h2>
          <p className="mt-3 text-muted-foreground">General AI chat tools make you write code or set up add-ons. Then you run many steps to get a video file. With Ozzy, you type one sentence. He reads your site, writes the script, animates it and hands you the MP4.</p>
        </section>

        <section className="mx-auto mt-14 max-w-5xl" aria-labelledby="demo-title">
          <h2 id="demo-title" className="font-display text-2xl font-medium sm:text-3xl">Example videos</h2>
          <p className="mt-3 text-sm text-muted-foreground">Made by Ozzy&apos;s motion engine for demo businesses. Tap to play.</p>
          <ul className="mt-6 grid grid-cols-3 gap-3 sm:gap-5">
            {DEMOS.map((v) => (
              <li key={v.id} className="space-y-2">
                <video className="aspect-[9/16] w-full rounded-xl border border-border bg-[#0c0820] object-cover" src={studioExampleSrc(v)} poster={studioExamplePoster(v)} controls muted playsInline preload="none" aria-label={`Demo business: ${v.label}`} />
                <p className="text-xs text-muted-foreground">Demo business · {sampleTrade(v)}</p>
              </li>
            ))}
          </ul>
        </section>

        <section className="mx-auto mt-16 max-w-5xl" aria-labelledby="how-title">
          <h2 id="how-title" className="font-display text-2xl font-medium sm:text-3xl">How it works</h2>
          <ol className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {STEPS.map((s, i) => (
              <li key={s.title} className="rounded-2xl border border-border p-5">
                <span className="font-mono text-sm text-[var(--studio-gold)]">0{i + 1}</span>
                <h3 className="mt-2 font-display text-lg font-medium">{s.title}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{s.body}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="mx-auto mt-16 max-w-3xl" aria-labelledby="faq-title">
          <h2 id="faq-title" className="font-display text-2xl font-medium sm:text-3xl">Questions</h2>
          <div className="mt-6 divide-y divide-border rounded-xl border border-border">
            {FAQ.map((f) => (
              <details key={f.q} className="px-5 py-4"><summary className="cursor-pointer list-none font-medium">{f.q}</summary><p className="mt-2 text-sm text-muted-foreground">{f.a}</p></details>
            ))}
          </div>
        </section>

        <section className="mx-auto max-w-3xl py-16 text-center">
          <p className="text-muted-foreground">Want logo intros, launch videos or edits of your own clips?</p>
          <Link href="/ozzy-studio" className="mt-2 inline-block font-medium text-[var(--studio-gold)] hover:underline">See everything Ozzy Studio makes</Link>
        </section>
      </main>
      <StudioFooter />
    </StudioRoot>
  );
}
