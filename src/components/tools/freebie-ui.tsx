"use client";
// Small client pieces shared by the freebie tools: the error box with a next step, and the signup hand-off.
import { MakeYoursUrlBox } from "@/components/ad-examples/url-box";
import { toolCtaHref } from "@/lib/growth/free-tools-links";

export const field = "w-full rounded-xl border border-border bg-white/5 px-4 py-3 text-base outline-none focus:border-[var(--studio-gold)]";
export const btn = "inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-[var(--studio-gold)] px-6 font-semibold text-[#2a0f10] transition hover:brightness-105 disabled:opacity-60";

/** Error with a next step: retry for transient errors; the free pack when limited. */
export function FreebieError({ message, limited, slug }: { message: string; limited?: boolean; slug: string }) {
  return (
    <div role="alert" className="rounded-xl border border-red-400/40 bg-red-500/5 p-4 text-sm">
      <p className="text-red-200">{message}</p>
      {limited && <div className="mt-4"><MakeYoursUrlBox id={`mk-url-${slug}-limit`} href={toolCtaHref(slug, "limit")} /></div>}
    </div>
  );
}

/** The capture point after the quick win: the visitor's website into the free pack sign-up. */
export function FreebieHandoff({ slug, title, body, label }: { slug: string; title: string; body: string; label: string }) {
  return (
    <section className="studio-frame mt-8 rounded-2xl p-6 text-center" aria-label={title}>
      <h3 className="font-display text-2xl font-medium">{title}</h3>
      <p className="mx-auto mt-2 max-w-xl text-sm text-muted-foreground">{body}</p>
      <div className="mt-5"><MakeYoursUrlBox id={`mk-url-${slug}-result`} href={toolCtaHref(slug, "result")} label={label} /></div>
      <p className="mt-2 text-xs text-muted-foreground">Free, no card. You see the plans after sign-up, and you post the ads yourself.</p>
    </section>
  );
}
