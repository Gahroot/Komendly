import type { Metadata } from "next";
import Link from "next/link";
import { JsonLd } from "@/components/json-ld";
import { Breadcrumbs, CtaButton } from "@/components/ad-examples/parts";
import { ReviewVideoTool } from "@/components/growth/review-video-tool";
import { fraunces } from "@/components/studio/fonts";
import { StudioFooter } from "@/components/studio/studio-footer";
import { StudioNav } from "@/components/studio/studio-nav";
import { StudioRoot } from "@/components/studio/studio-spell";
import { toolCtaHref } from "@/lib/growth/free-tools-links";
import { REVIEW_TOOL_PATH, REVIEW_TOOL_SLUG } from "@/lib/growth/review-video-tool";
import { reviewToolEnabled } from "@/lib/growth/review-video-tool-server";
import { absoluteUrl } from "@/lib/site";
import { breadcrumbJsonLd, faqJsonLd, freeToolJsonLd, graph } from "@/lib/seo/jsonld";
import "@/components/studio/studio.css";

// Public, cacheable (ISR 5 min so the sys_review_video_tool kill switch shows quickly). No cookies read here.
export const revalidate = 300;

const TITLE = "Free Review Video Maker: Turn a Customer Review Into a Video Ad";
const DESCRIPTION = "Turn your best customer review into a short animated video ad, free. Paste your website. We find a real review on it and make a 9:16 video for Reels, Stories and TikTok.";

export const metadata: Metadata = { title: TITLE, description: DESCRIPTION, alternates: { canonical: REVIEW_TOOL_PATH }, openGraph: { title: TITLE, description: DESCRIPTION, url: REVIEW_TOOL_PATH } };

const WHY = [
  { title: "People trust people", body: "Shoppers believe other customers more than they believe ads. A real review says what you can't say about yourself." },
  { title: "Motion stops the scroll", body: "A still post is easy to skip. Words that move on screen catch the eye in Reels and Stories." },
  { title: "No filming needed", body: "You don't need a camera, an actor or an editor. Your customer already wrote the script." },
] as const;

const STEPS = [
  { title: "Paste your website", body: "We read your own site. We look for reviews you posted there, like a testimonial with a name." },
  { title: "We pick one review", body: "We choose one good review and use its first sentences, word for word. No site review? Paste one you got." },
  { title: "Watch your video", body: "Our own video engine draws the video in about a minute. You see a small preview right here." },
  { title: "Download it free", body: "Make a free account to get the full-size MP4 with no mark. Then Ozzy starts your 10 free ads." },
] as const;

const FAQ = [
  { q: "Is it really free?", a: "Yes. The video is free and so is the account you need to download it. No card." },
  { q: "Where do the reviews come from?", a: "Only from your own website, or from a review you paste. We never take reviews from Google, Yelp or other review sites." },
  { q: "Do you change the review's words?", a: "No. We use whole sentences, exactly as your customer wrote them. Long reviews get cut at the end of a sentence." },
  { q: "Can I write my own review?", a: "No. Use a real review from a real customer. You tick a box to confirm that before we make the video." },
  { q: "What size is the video?", a: "It is 9:16 and 1080 by 1920, about 10 to 20 seconds long. It fits Reels, Stories, TikTok and Shorts. It has no sound, so add music in the app if you like." },
  { q: "How many can I make?", a: "Two videos per day, and one video per website. Want more? Your free account comes with 10 free ads for your business." },
  { q: "Will you post it for me?", a: "No. You download the MP4 and post it where you want. Komendly can help you set up Facebook and Instagram ads later. You stay in control of what goes live." },
] as const;

export default async function ReviewVideoAdPage() {
  const on = await reviewToolEnabled();
  const freeAds = toolCtaHref(REVIEW_TOOL_SLUG, "page");
  return (
    <StudioRoot className={`${fraunces.variable} min-h-screen bg-[#0c0820]`}>
      <JsonLd data={graph(freeToolJsonLd({ name: "Review video ad maker", description: DESCRIPTION, path: REVIEW_TOOL_PATH }), breadcrumbJsonLd([{ name: "Home", path: "/" }, { name: "Free tools", path: "/tools" }, { name: "Review video ad maker", path: REVIEW_TOOL_PATH }]), faqJsonLd([...FAQ], absoluteUrl(REVIEW_TOOL_PATH)))} />
      <StudioNav signedIn={false} />
      <main className="px-4 sm:px-6">
        <header className="mx-auto max-w-3xl pt-6 text-center sm:pt-12">
          <div className="flex justify-center"><Breadcrumbs items={[{ name: "Home", href: "/" }, { name: "Free tools", href: "/tools" }, { name: "Review video ad" }]} /></div>
          <h1 className="font-display mt-4 text-balance text-[2rem] font-medium leading-[1.05] tracking-[-0.025em] sm:text-5xl">Turn your best customer review into an animated video ad</h1>
          <p className="mx-auto mt-4 max-w-2xl text-muted-foreground sm:text-lg">Paste your website. We find a real review on it and turn it into a short video. Free.</p>
        </header>
        <section className="mx-auto mt-6 max-w-2xl sm:mt-8" aria-label="Make your review video">
          {on ? <ReviewVideoTool freeAdsHref={freeAds} /> : <p className="studio-frame rounded-2xl p-6 text-center text-muted-foreground">This tool is taking a short break. Back soon! <Link href={freeAds} className="text-[var(--studio-gold)] underline">Get 10 free ads from your website</Link> instead.</p>}
        </section>

        <section className="mx-auto mt-16 max-w-5xl" aria-labelledby="why-title">
          <h2 id="why-title" className="font-display text-2xl font-medium sm:text-3xl">Why review videos work</h2>
          <ul className="mt-6 grid gap-4 md:grid-cols-3">
            {WHY.map((w) => (
              <li key={w.title} className="rounded-2xl border border-border p-6">
                <h3 className="font-display text-xl font-medium">{w.title}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{w.body}</p>
              </li>
            ))}
          </ul>
        </section>

        <section className="mx-auto mt-16 max-w-4xl" aria-labelledby="example-title">
          <h2 id="example-title" className="font-display text-2xl font-medium sm:text-3xl">A worked example</h2>
          <p className="mt-2 text-sm font-semibold text-[var(--studio-gold)]">Demo only: Maple Lane Family Dental is a made-up business. We wrote this sample review to show the steps.</p>
          <div className="mt-6 grid items-start gap-6 sm:grid-cols-[minmax(0,15rem)_1fr]">
            <video src="/tools/review-video-ad/maple-lane-demo.mp4" poster="/tools/review-video-ad/maple-lane-demo-poster.webp" controls playsInline muted preload="none" width={540} height={960} className="mx-auto aspect-[9/16] w-full max-w-[15rem] rounded-2xl bg-black" />
            <ol className="space-y-4 text-sm text-muted-foreground">
              <li><span className="font-semibold text-foreground">1. The website.</span> Our <a href="/demo-sites/maple-lane-dental" className="text-[var(--studio-gold)] underline">demo dental site</a> has no review on it. So the tool asks for one.</li>
              <li><span className="font-semibold text-foreground">2. The review.</span> &ldquo;I used to dread the dentist. The team at Maple Lane made me feel calm from the start. Now my kids ask to go back!&rdquo; from Dana. It is short, so all three sentences fit.</li>
              <li><span className="font-semibold text-foreground">3. The brand.</span> We take the teal color from the site and its name. Your video uses your colors the same way.</li>
              <li><span className="font-semibold text-foreground">4. The video.</span> A title card, the review in big words, the reviewer&apos;s name and an end card with the business. This is the small preview with our mark. Your download is full size with no mark.</li>
            </ol>
          </div>
        </section>

        <section className="mx-auto mt-16 max-w-5xl" aria-labelledby="how-title">
          <h2 id="how-title" className="font-display text-2xl font-medium sm:text-3xl">How it works</h2>
          <ol className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((s, i) => (
              <li key={s.title} className="rounded-2xl border border-border p-6">
                <span className="font-mono text-sm text-[var(--studio-gold)]">0{i + 1}</span>
                <h3 className="mt-2 font-display text-xl font-medium">{s.title}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{s.body}</p>
              </li>
            ))}
          </ol>
          <p className="mt-4 text-sm text-muted-foreground">We draw the video with our own engine. No AI actor and no AI voice. Only your customer&apos;s real words, your name and your colors.</p>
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
          <h2 className="font-display text-2xl font-medium sm:text-3xl">Want ads, not only one video?</h2>
          <p className="mt-3 text-muted-foreground">Paste your website and Ozzy makes 10 ready-to-run Facebook and Instagram ads, free.</p>
          <div className="mt-6 flex justify-center"><CtaButton href={toolCtaHref(REVIEW_TOOL_SLUG, "end")}>Make my free ads</CtaButton></div>
          <p className="mt-6 text-sm text-muted-foreground">More free tools: <Link href="/tools/testimonial-generator" className="text-[var(--studio-gold)] hover:underline">testimonial generator</Link> and <Link href="/tools" className="text-[var(--studio-gold)] hover:underline">all free tools</Link>.</p>
        </section>
      </main>
      <StudioFooter />
    </StudioRoot>
  );
}
