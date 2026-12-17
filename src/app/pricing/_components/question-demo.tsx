"use client";

import Image from "next/image";
import { useId, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, ChevronDown, RotateCcw } from "lucide-react";
import type { Ratio } from "@/lib/ads/contracts";
import { ratioLabel } from "@/lib/ads/run-labels";
import { DEMO_SITES, DEMO_SIZES, matchQuestionDemo, STUDIO_SAMPLE, type DemoTopic } from "@/lib/owner-growth/question-demo";

const tours = {
  pack: {
    title: "From website to ad pack", cover: DEMO_SITES[0].image,
    steps: ["Choose a sample website", "What Ozzy found", "One ad from the pack"],
    next: ["Check the details", "Preview the ad"],
  },
  sizes: {
    title: "Make ads in multiple sizes", cover: DEMO_SIZES[0].image,
    steps: ["Generate more", "Choose sizes", "Compare the formats"],
    next: ["Choose sizes", "Preview sizes"],
  },
  studio: {
    title: "Make a video in Ozzy Studio", cover: STUDIO_SAMPLE.poster,
    steps: ["Tell Ozzy what you want", "Preview the video", "Revise by chatting"],
    next: ["View sample video", "Try a revision"],
  },
};

const focus = "scroll-mt-24 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary";
const control = `inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium hover:underline underline-offset-4 ${focus}`;
const choice = `${control} border border-muted-foreground aria-pressed:border-primary aria-pressed:text-primary`;

export function QuestionDemo({ question }: { question: string }) {
  const topic = matchQuestionDemo(question);
  return topic ? <Tour key={topic} topic={topic} /> : null;
}

function Tour({ topic }: { topic: DemoTopic }) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const panel = useId();
  const tour = tours[topic];
  const last = step === tour.steps.length - 1;
  function go(to: number) {
    setStep(to);
    requestAnimationFrame(() => heading.current?.focus());
  }

  return (
    <section aria-label={tour.title} className="mt-5 rounded-2xl border bg-card p-4 text-sm text-card-foreground [overflow-wrap:anywhere] sm:p-5">
      <div className="flex flex-wrap items-center gap-3">
        <Image unoptimized src={tour.cover} alt="" width={48} height={60} className="h-15 w-12 rounded-lg object-cover" />
        <h3 className="min-w-32 flex-1 font-display text-xl font-medium leading-tight">{tour.title}</h3>
        <button type="button" className={`${choice} text-primary`} aria-expanded={open} aria-controls={panel} onClick={() => { setStep(0); setOpen(!open); }}>
          {open ? "Close demo" : "Show me how"}<ChevronDown aria-hidden className={`size-4 ${open ? "rotate-180" : ""}`} />
        </button>
      </div>
      <p className="mt-3 text-muted-foreground">Sample only. Nothing is sent or published.</p>
      <div id={panel} hidden={!open}>
        {open && <div className="mt-4 space-y-4 border-t pt-4">
          <h4 ref={heading} tabIndex={-1} className={`flex flex-wrap items-baseline gap-x-3 gap-y-1 text-base font-medium ${focus}`}>
            <span className="text-sm tabular-nums text-primary">Step {step + 1} of {tour.steps.length}</span>{" "}
            {tour.steps[step]}
          </h4>
          {topic === "pack" && <Pack step={step} />}
          {topic === "sizes" && <Sizes step={step} />}
          {topic === "studio" && <Studio step={step} />}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {step > 0 && <button type="button" className={`${control} mr-auto`} onClick={() => go(step - 1)}><ArrowLeft aria-hidden className="size-4" />Back</button>}
            <button type="button" className={`${control} bg-primary text-primary-foreground`} onClick={() => go(last ? 0 : step + 1)}>
              {last ? <><RotateCcw aria-hidden className="size-4" />Start again</> : <>{tour.next[step]}<ArrowRight aria-hidden className="size-4" /></>}
            </button>
          </div>
        </div>}
      </div>
    </section>
  );
}

function Pack({ step }: { step: number }) {
  const [site, setSite] = useState(DEMO_SITES[0]);
  if (step === 0) return (
    <div className="space-y-3">
      <p>Start with the business’s web address. Pick a site to see how its services become an ad.</p>
      {DEMO_SITES.map(s => (
        <button key={s.address} type="button" aria-pressed={s === site} className={`${choice} w-full justify-start text-left`} onClick={() => setSite(s)}>
          <Image unoptimized src={s.logo} alt="" width={36} height={36} />
          <span>{s.name}<span className="block font-normal text-muted-foreground">{s.address}</span></span>
          {s === site && <Check aria-hidden className="ml-auto size-5 shrink-0" />}
        </button>
      ))}
    </div>
  );
  if (step === 1) return (
    <div className="space-y-3">
      <p>Check the offer and audience before choosing “Looks right, make my ads”.</p>
      <div className="rounded-xl bg-muted p-4 text-foreground">
        <p className="flex items-center gap-3 font-semibold"><Image unoptimized src={site.logo} alt="" width={36} height={36} />{site.name}</p>
        <dl className="mt-3 grid gap-3 sm:grid-cols-2">
          <div><dt className="text-muted-foreground">What you sell</dt><dd>{site.offer}</dd></div>
          <div><dt className="text-muted-foreground">Who it’s for</dt><dd>{site.audience}</dd></div>
        </dl>
      </div>
    </div>
  );
  return (
    <figure className="grid items-center gap-4 sm:grid-cols-2">
      <Image unoptimized src={site.image} width={800} height={800} alt={`${site.name} sample ad`} className="mx-auto w-full max-w-64 rounded-xl" />
      <figcaption><p className="text-muted-foreground">Headline</p><p className="text-base font-medium">{site.headline}</p><p className="mt-3 text-muted-foreground">Call to action</p>{site.action}</figcaption>
    </figure>
  );
}

function Sizes({ step }: { step: number }) {
  const [count, setCount] = useState(1);
  const [sizes, setSizes] = useState<Ratio[]>(["4:5"]);
  if (step === 0) return (
    <div className="space-y-3">
      <p>Open “Generate more” under your ad pack. It uses your saved brand and leaves the original ads alone.</p>
      <fieldset>
        <legend className="mb-2 font-medium">Number of ads</legend>
        <div className="flex flex-wrap gap-2">{[1, 2, 3].map(n => (
          <button type="button" className={`${choice} min-w-11`} aria-pressed={n === count} key={n} onClick={() => setCount(n)}>
            {n === count && <Check aria-hidden className="size-4" />}{n}
          </button>
        ))}</div>
      </fieldset>
    </div>
  );
  const selected = DEMO_SIZES.filter(s => sizes.includes(s.ratio));
  const total = count * selected.length;
  return (
    <div className="space-y-3">
      {step === 1 ? <fieldset>
        <legend className="mb-3">In “Sizes”, add another format or switch off one you don’t need. Keep at least one.</legend>
        <div className="flex flex-wrap gap-2">{DEMO_SIZES.map(({ ratio }) => {
          const on = sizes.includes(ratio);
          return (
            <button key={ratio} type="button" className={choice} aria-pressed={on} disabled={on && sizes.length === 1}
              onClick={() => setSizes(on ? sizes.filter(r => r !== ratio) : [...sizes, ratio])}>
              {on && <Check aria-hidden className="size-4" />}{ratioLabel(ratio)}
            </button>
          );
        })}</div>
      </fieldset> : <p>Each ad comes in every selected size. These examples show the shapes using different ads.</p>}
      <p role="status" className="font-medium tabular-nums">{count} {count === 1 ? "ad" : "ads"} × {sizes.length} {sizes.length === 1 ? "size" : "sizes"} = {total} {total === 1 ? "image" : "images"}</p>
      {step === 2 && <div className="flex flex-wrap items-end justify-center gap-3">
        {selected.map(s => <figure key={s.ratio} className="flex min-w-28 max-w-48 flex-1 flex-col items-center gap-2">
          <Image unoptimized src={s.image} width={192} height={192} className="h-auto max-h-60 w-auto rounded-lg" alt={s.alt} />
          <figcaption>{ratioLabel(s.ratio)}</figcaption>
        </figure>)}
      </div>}
    </div>
  );
}

const revisions = [
  { label: "Timing", message: "Hold the sandwich photo for two more seconds." },
  { label: "Opening", message: "Start with the sandwich photo instead of the question." },
];

function Studio({ step }: { step: number }) {
  const video = useRef<HTMLVideoElement>(null);
  const [edit, setEdit] = useState(revisions[0].message);
  if (step === 0) return (
    <div className="space-y-3">
      <p>Start with “Hype ad” in Ozzy Studio. Describe the product, pace and length in the chat.</p>
      <blockquote className="ml-auto max-w-sm rounded-2xl rounded-br-sm bg-muted p-4 text-foreground">Make a 15-second vertical ad for our ice cream sandwiches. Use fast cuts. Show how the cookies and ice cream stack up.</blockquote>
    </div>
  );
  if (step === 1) return (
    <div className="flex flex-wrap items-center justify-center gap-4">
      <video ref={video} aria-label="Dessert shop sample with instrumental music and on-screen captions" controls muted playsInline preload="metadata" src={STUDIO_SAMPLE.video} poster={STUDIO_SAMPLE.poster} className="aspect-[9/16] w-44 max-w-full rounded-xl" />
      <div className="min-w-40 flex-1 space-y-2">
        <p className="font-medium">15 seconds, 9:16</p>
        <p>Jump to a scene to check the timing.</p>
        <details>
          <summary className={`cursor-pointer py-3 underline underline-offset-4 ${focus}`}>Video description</summary>
          <p className="text-muted-foreground">Over instrumental music, the ad asks “Why can’t I have cookies AND ice cream?” Illustrated cookies close around a scoop, then a photo shows the sandwich. Captions list chocolate chip and vanilla before the pickup instructions.</p>
        </details>
        {STUDIO_SAMPLE.scenes.map(scene => <button type="button" key={scene.at} className={`${choice} w-full`} onClick={() => {
          if (video.current) {
            video.current.pause();
            video.current.currentTime = scene.at;
          }
        }}>{scene.label}</button>)}
      </div>
    </div>
  );
  return (
    <div className="space-y-3">
      <p>Ask for a change in the same chat. Choose a detail to preview the message you’d send.</p>
      <div className="flex flex-wrap gap-2">
        {revisions.map(({ label, message }) => (
          <button key={label} type="button" aria-pressed={edit === message} className={choice} onClick={() => setEdit(message)}>{edit === message && <Check aria-hidden className="size-4" />}{label}</button>
        ))}
      </div>
      <p role="status" className="ml-auto max-w-sm rounded-2xl rounded-br-sm bg-muted p-4 text-foreground">{edit}</p>
    </div>
  );
}
