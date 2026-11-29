"use client";
// Working preview for the /tools generator pages: website (or listing) in, brand card + 3 drafts out, no sign-up.
// The 10 finished ads come with a free account (goFromUrlBox = the same next step as the /free-ads form).
import { useState } from "react";
import { Check, Copy, Download, Loader2 } from "lucide-react";
import { goFromUrlBox } from "@/components/ad-examples/url-box";
import { isValidSiteUrl } from "@/lib/ads/url-submit";
import { DRAFT_LIMITS, PREVIEW_ERRORS, textOn, type AdDraft, type GeneratorSlug, type ListingInput, type PreviewOk, type PreviewResult, type SiteBrand } from "@/lib/growth/organic/brand-preview";
import { BRAND_TEMPLATE_LAYOUTS, BRAND_TEMPLATE_SIZES, brandColors, brandedTemplateSvg } from "@/lib/growth/organic/brand-templates";
import type { ToolVariant } from "@/lib/growth/organic/generators";

export const field = "w-full rounded-xl border border-border bg-white/5 px-4 py-3 text-base outline-none focus:border-[var(--studio-gold)]";
export const btn = "inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-[var(--studio-gold)] px-6 font-semibold text-[#2a0f10] transition hover:brightness-105 disabled:opacity-60";
const chip = "inline-flex rounded-full border border-border px-3 py-1 text-sm";

const NOTE = {
  honest: "The preview needs no sign-up. The 10 finished ads come with a free account. No card.",
  ai: "Ozzy, our AI, wrote these drafts from your page. Check every fact before you run them.",
  quick: "Our AI was busy, so these drafts use the words on your page. Edit them to fit.",
};

type State = { phase: "idle" | "working" | "done" | "error"; res?: PreviewOk; error?: string; code?: string };

export function usePreview(tool: GeneratorSlug) {
  const [state, setState] = useState<State>({ phase: "idle" });
  async function run(body: { url?: string; listing?: ListingInput; trade?: string }) {
    setState({ phase: "working" });
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 55_000);
    try {
      const r = await fetch("/api/free-tools/brand-preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tool, ...body }), signal: ctrl.signal });
      const j = (await r.json().catch(() => null)) as PreviewResult | null;
      if (j?.ok) setState({ phase: "done", res: j });
      else setState({ phase: "error", error: j && !j.ok ? j.error : "Something went wrong. Please try again.", code: j && !j.ok ? j.code : undefined });
    } catch {
      setState({ phase: "error", error: ctrl.signal.aborted ? PREVIEW_ERRORS.slow : "We couldn't reach the tool. Check your connection and try again.", code: "slow" });
    } finally {
      clearTimeout(timer);
    }
  }
  return { state, run };
}

export function download(name: string, mime: string, data: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([data], { type: mime }));
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
}

function CopyBtn({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" aria-label="Copy" onClick={() => { void navigator.clipboard?.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500); }} className="shrink-0 text-muted-foreground hover:text-foreground">
      {done ? <Check className="size-4" /> : <Copy className="size-4" />}
    </button>
  );
}

export function UrlForm({ button, busy, onSubmit, placeholder = "yourbusiness.com", label = "Your website" }: { button: string; busy: boolean; onSubmit: (url: string) => void; placeholder?: string; label?: string }) {
  const [url, setUrl] = useState("");
  const [err, setErr] = useState("");
  return (
    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (!isValidSiteUrl(url.trim())) return setErr(PREVIEW_ERRORS.bad_input); onSubmit(url.trim()); }}>
      <label className="block text-sm font-medium" htmlFor="gen-site">{label}</label>
      <div className="flex flex-col gap-3 sm:flex-row">
        <input id="gen-site" type="text" inputMode="url" autoComplete="url" value={url} onChange={(e) => { setUrl(e.target.value); setErr(""); }} placeholder={placeholder} className={field} />
        <button className={`${btn} shrink-0`} disabled={busy}>{busy ? <><Loader2 className="size-4 animate-spin" /> Reading your site…</> : button}</button>
      </div>
      {err && <p role="alert" className="text-sm text-red-300">{err}</p>}
    </form>
  );
}

/** The next step after a result: same flow as /free-ads (sign-up = email capture, then the app shows the plans). */
export function GetAdsButton({ url, slug, fallbackHref, label = "Get my 10 free ads" }: { url?: string; slug: GeneratorSlug; fallbackHref: string; label?: string }) {
  const [busy, setBusy] = useState(false);
  const utm = new URLSearchParams({ utm_source: "free_tool", utm_medium: "acquire", utm_campaign: slug, utm_content: "result" });
  if (!url) return <a href={fallbackHref} className={btn}>{label}</a>;
  return <button type="button" className={btn} disabled={busy} onClick={async () => { setBusy(true); if (!(await goFromUrlBox(url, utm))) { setBusy(false); window.location.href = fallbackHref; } }}>{busy ? "One moment…" : label}</button>;
}

function Logo({ brand, size = 40 }: { brand: Pick<SiteBrand, "logoUrl" | "name" | "colors">; size?: number }) {
  const bg = brand.colors[0] ?? "#444";
  // eslint-disable-next-line @next/next/no-img-element
  return brand.logoUrl ? <img src={brand.logoUrl} alt="" width={size} height={size} loading="lazy" className="shrink-0 rounded-full bg-white object-contain p-0.5" style={{ width: size, height: size }} /> : <span className="inline-flex shrink-0 items-center justify-center rounded-full font-bold" style={{ width: size, height: size, background: bg, color: textOn(bg) }}>{brand.name.charAt(0)}</span>;
}

export function BrandCard({ brand }: { brand: SiteBrand }) {
  return (
    <div className="flex flex-wrap items-center gap-4 rounded-xl border border-border p-4">
      <Logo brand={brand} size={48} />
      <div className="min-w-0 flex-1"><p className="font-medium">{brand.name}</p><p className="text-sm text-muted-foreground">{brand.domain}</p></div>
      <ul className="flex gap-2" aria-label="Brand colors">
        {brand.colors.length ? brand.colors.map((c) => <li key={c} className="text-center"><span className="block size-9 rounded-lg border border-white/20" style={{ background: c }} /><span className="font-mono text-[10px] text-muted-foreground">{c}</span></li>) : <li className="text-sm text-muted-foreground">No colors found</li>}
      </ul>
    </div>
  );
}

export function DraftCards({ drafts }: { drafts: AdDraft[] }) {
  return (
    <ol className="space-y-3">
      {drafts.map((d, i) => (
        <li key={i} className="rounded-xl border border-border p-4">
          <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--studio-gold)]">{d.angle}</p>
          <div className="mt-2 flex items-start justify-between gap-3"><p className="font-medium">{d.headline} <span className="text-xs text-muted-foreground">({d.headline.length}/{DRAFT_LIMITS.headline})</span></p><CopyBtn text={d.headline} /></div>
          <div className="mt-1 flex items-start justify-between gap-3"><p className="text-sm text-muted-foreground">{d.primaryText} <span className="text-xs">({d.primaryText.length}/{DRAFT_LIMITS.primaryText})</span></p><CopyBtn text={d.primaryText} /></div>
          <p className="mt-2 text-xs text-muted-foreground">Button: {d.cta}</p>
        </li>
      ))}
    </ol>
  );
}

function FeedAd({ brand, d }: { brand: SiteBrand; d: AdDraft }) {
  const { main, dark } = brandColors(brand);
  return (
    <figure className="overflow-hidden rounded-xl bg-white text-[#1c1e21]">
      <div className="flex items-center gap-2 p-3"><Logo brand={brand} size={36} /><div><p className="text-sm font-semibold">{brand.name}</p><p className="text-xs text-[#65676b]">Sponsored</p></div></div>
      <p className="px-3 pb-3 text-sm">{d.primaryText}</p>
      <div className="flex aspect-[4/5] items-center justify-center p-6 text-center" style={{ background: main, color: textOn(main) }}><p className="text-2xl font-extrabold leading-tight">{d.overlay || d.headline}</p></div>
      <div className="flex items-center justify-between gap-3 bg-[#f0f2f5] p-3">
        <div className="min-w-0"><p className="truncate text-xs uppercase text-[#65676b]">{brand.domain}</p><p className="truncate text-sm font-semibold">{d.headline}</p></div>
        <span className="shrink-0 rounded-md px-3 py-1.5 text-sm font-semibold" style={{ background: dark, color: textOn(dark) }}>{d.cta}</span>
      </div>
    </figure>
  );
}

const FRAMES = [{ id: "story", label: "Story 9:16", ratio: "9/16" }, { id: "portrait", label: "Feed 4:5", ratio: "4/5" }, { id: "square", label: "Square 1:1", ratio: "1/1" }] as const;
function InstagramFrames({ brand, drafts }: { brand: SiteBrand; drafts: AdDraft[] }) {
  const [frame, setFrame] = useState<(typeof FRAMES)[number]["id"]>("story");
  const [i, setI] = useState(0);
  const d = drafts[i] ?? drafts[0]!;
  const f = FRAMES.find((x) => x.id === frame)!;
  const { main } = brandColors(brand);
  const size = BRAND_TEMPLATE_SIZES.find((s) => s.id === frame)!;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="tablist">{FRAMES.map((x) => <button key={x.id} type="button" role="tab" aria-selected={frame === x.id} onClick={() => setFrame(x.id)} className={`${chip} ${frame === x.id ? "border-[var(--studio-gold)] text-foreground" : "text-muted-foreground"}`}>{x.label}</button>)}</div>
      <div className="flex flex-wrap gap-2">{drafts.map((x, n) => <button key={n} type="button" onClick={() => setI(n)} className={`${chip} ${n === i ? "border-[var(--studio-gold)]" : "text-muted-foreground"}`}>{x.angle}</button>)}</div>
      <div className="relative mx-auto w-full max-w-[280px] overflow-hidden rounded-2xl" style={{ aspectRatio: f.ratio, background: main, color: textOn(main) }}>
        {frame === "story" && <><div className="absolute inset-x-0 top-0 h-[14%] border-b border-dashed border-white/70 bg-black/25 text-[10px] p-1">Profile bar: keep clear</div><div className="absolute inset-x-0 bottom-0 h-[20%] border-t border-dashed border-white/70 bg-black/25 text-[10px] p-1">Reply and button: keep clear</div></>}
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center"><Logo brand={brand} size={40} /><p className="text-2xl font-extrabold leading-tight">{d.overlay || d.headline}</p><span className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-[#111]">{d.cta}</span></div>
      </div>
      <div className="text-center"><button type="button" className={`${chip} gap-2`} onClick={() => download(`${brand.domain}-${frame}.svg`, "image/svg+xml", brandedTemplateSvg("offer", size, brand, { headline: d.overlay || d.headline, line: d.primaryText, cta: d.cta }))}><Download className="size-4" /> Download this frame (SVG)</button></div>
      <p className="text-center text-xs text-muted-foreground">Caption to paste: {d.primaryText}</p>
    </div>
  );
}

function FoundList({ brand }: { brand: SiteBrand }) {
  const services = brand.headings.slice(1, 7);
  const rows: Array<[string, string]> = [
    ["Name", brand.name], ["Offer", brand.offer ?? "None found. Add a clear offer to your page, like a free quote."],
    ["Phone", brand.phone ?? "None found"], ["Services", services.length ? services.join(", ") : "None found"],
    ["Logo", brand.logoUrl ? "Found" : "None found. You can upload one in the app."], ["Colors", brand.colors.join(", ") || "None found"],
  ];
  return <dl className="divide-y divide-border rounded-xl border border-border text-sm">{rows.map(([k, v]) => <div key={k} className="grid grid-cols-[6rem_1fr] gap-3 px-4 py-2"><dt className="text-muted-foreground">{k}</dt><dd>{v}</dd></div>)}</dl>;
}

function TemplatesView({ brand, drafts }: { brand: SiteBrand; drafts: AdDraft[] }) {
  const [sizeId, setSizeId] = useState("square");
  const size = BRAND_TEMPLATE_SIZES.find((s) => s.id === sizeId)!;
  const copyFor = (layout: string, n: number) => { const d = drafts[n % drafts.length]!; return { headline: layout === "review" ? "" : d.overlay || d.headline, line: d.primaryText, cta: d.cta }; };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">{BRAND_TEMPLATE_SIZES.map((s) => <button key={s.id} type="button" onClick={() => setSizeId(s.id)} className={`${chip} ${s.id === sizeId ? "border-[var(--studio-gold)]" : "text-muted-foreground"}`}>{s.label}</button>)}</div>
      <ul className="grid grid-cols-2 gap-4">
        {BRAND_TEMPLATE_LAYOUTS.map((l, n) => {
          const svg = brandedTemplateSvg(l.id, size, brand, copyFor(l.id, n));
          return (
            <li key={l.id} className="space-y-2">
              <div className="overflow-hidden rounded-lg border border-border [&>svg]:h-auto [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: svg }} />
              <p className="text-sm font-medium">{l.name}</p>
              <button type="button" className={`${chip} gap-1 text-xs`} onClick={() => download(`${brand.domain}-${l.id}-${size.id}.svg`, "image/svg+xml", svg)}><Download className="size-3.5" /> SVG</button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Result block shared by every variant. */
export function PreviewResultView({ res, variant, url, slug, fallbackHref }: { res: PreviewOk; variant: ToolVariant; url?: string; slug: GeneratorSlug; fallbackHref: string }) {
  const b = res.brand;
  return (
    <div className="space-y-6" aria-live="polite">
      {b && <BrandCard brand={b} />}
      {variant === "website" && b && <FoundList brand={b} />}
      {variant === "facebook" && b ? <div className="grid gap-4 sm:grid-cols-3">{res.drafts.map((d, i) => <FeedAd key={i} brand={b} d={d} />)}</div>
        : variant === "instagram" && b ? <InstagramFrames brand={b} drafts={res.drafts} />
        : variant === "templates" && b ? <TemplatesView brand={b} drafts={res.drafts} />
        : <DraftCards drafts={res.drafts} />}
      <p className="text-xs text-muted-foreground">{res.source === "ai" ? NOTE.ai : NOTE.quick}</p>
      <div className="studio-frame space-y-3 rounded-xl p-5 text-center">
        <p className="font-medium">Like these? Get the 10 finished ads, designed in your brand.</p>
        <GetAdsButton url={url} slug={slug} fallbackHref={fallbackHref} />
        <p className="text-xs text-muted-foreground">{NOTE.honest}</p>
      </div>
    </div>
  );
}

export function ErrorView({ state, url, slug, fallbackHref }: { state: State; url?: string; slug: GeneratorSlug; fallbackHref: string }) {
  if (state.phase !== "error") return null;
  return (
    <div role="alert" className="space-y-3 rounded-xl border border-red-300/40 p-4 text-sm">
      <p className="text-red-200">{state.error}</p>
      {(state.code === "unreadable" || state.code === "slow" || state.code === "rate_limited" || state.code === "off") && <GetAdsButton url={url} slug={slug} fallbackHref={fallbackHref} label="Get my 10 free ads anyway" />}
    </div>
  );
}

/** Website-in tools: ad-maker, facebook, instagram, website-to-ads, templates. */
export function GeneratorTool({ slug, variant, button, fallbackHref }: { slug: GeneratorSlug; variant: ToolVariant; button: string; fallbackHref: string }) {
  const { state, run } = usePreview(slug);
  const [url, setUrl] = useState<string>();
  return (
    <div className="space-y-6">
      <UrlForm button={button} busy={state.phase === "working"} onSubmit={(u) => { setUrl(u); void run({ url: u }); }} />
      <p className="text-xs text-muted-foreground">{NOTE.honest}</p>
      <ErrorView state={state} url={url} slug={slug} fallbackHref={fallbackHref} />
      {state.phase === "done" && state.res && <PreviewResultView res={state.res} variant={variant} url={url} slug={slug} fallbackHref={fallbackHref} />}
    </div>
  );
}

const EMPTY: ListingInput = { area: "", price: "", beds: "", baths: "", sqft: "", highlights: "" };
/** Real estate: listing facts and/or the listing URL. */
export function ListingTool({ fallbackHref }: { fallbackHref: string }) {
  const { state, run } = usePreview("real-estate-ad-generator");
  const [l, setL] = useState<ListingInput>(EMPTY);
  const [url, setUrl] = useState("");
  const [err, setErr] = useState("");
  const set = (k: keyof ListingInput) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => { setL({ ...l, [k]: e.target.value }); setErr(""); };
  const lab = "block text-sm font-medium text-muted-foreground";
  return (
    <div className="space-y-6">
      <form className="space-y-4" onSubmit={(e) => {
        e.preventDefault();
        const u = url.trim();
        if (u && !isValidSiteUrl(u)) return setErr("That link doesn't look right. Paste the full listing link.");
        if (!u && !(l.area || l.price || l.beds)) return setErr("Add the area, price or beds, or paste the listing link.");
        void run({ url: u || undefined, listing: l });
      }}>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className={lab}>Area or street<input className={`${field} mt-1`} value={l.area} onChange={set("area")} placeholder="Elm Park" /></label>
          <label className={lab}>Price<input className={`${field} mt-1`} value={l.price} onChange={set("price")} placeholder="$389,000" /></label>
          <label className={lab}>Square feet<input className={`${field} mt-1`} inputMode="numeric" value={l.sqft} onChange={set("sqft")} placeholder="1,640" /></label>
          <label className={lab}>Beds<input className={`${field} mt-1`} inputMode="numeric" value={l.beds} onChange={set("beds")} placeholder="3" /></label>
          <label className={lab}>Baths<input className={`${field} mt-1`} inputMode="decimal" value={l.baths} onChange={set("baths")} placeholder="2" /></label>
        </div>
        <label className={lab}>Best features (your words)<textarea className={`${field} mt-1`} rows={3} maxLength={800} value={l.highlights} onChange={set("highlights")} placeholder="New roof. Fenced back yard. Two blocks from the park." /></label>
        <label className={lab}>Or the listing link (optional)<input className={`${field} mt-1`} inputMode="url" value={url} onChange={(e) => { setUrl(e.target.value); setErr(""); }} placeholder="yourbrokerage.com/listing/123" /></label>
        <button className={btn} disabled={state.phase === "working"}>{state.phase === "working" ? <><Loader2 className="size-4 animate-spin" /> Writing…</> : "Write my listing ads"}</button>
        {err && <p role="alert" className="text-sm text-red-300">{err}</p>}
      </form>
      <ErrorView state={state} slug="real-estate-ad-generator" fallbackHref={fallbackHref} />
      {state.phase === "done" && state.res && <PreviewResultView res={state.res} variant="listing" slug="real-estate-ad-generator" fallbackHref={fallbackHref} />}
    </div>
  );
}
