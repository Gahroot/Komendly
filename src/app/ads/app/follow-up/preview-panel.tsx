"use client";

import { useEffect, useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { Activity, ArrowLeft, ArrowRight, ArrowUpRight, Beaker, Check, ChevronDown, CirclePause, Clock3, Link2, Mail, Package, Play, ShieldCheck, ShoppingBag, Sparkles, TriangleAlert } from "lucide-react";
import type { PreviewScenario, PreviewState, PreviewTransition } from "@/lib/follow-up/preview";
import { readPreviewProgress, updatePreview } from "./actions";
import { delayLabel, draftMessage, productFromUrl, templates, tests, type Draft } from "./preview-copy";

const surface = "min-w-0 rounded-2xl border border-[#e6e1ef] bg-white shadow-[0_2px_4px_#23163b05]";
const outline = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600";
const button = `inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${outline}`;
const primary = `${button} bg-[#6038c5] text-white hover:bg-[#4e2ba9]`;
const quiet = `${button} border border-[#ded7eb] bg-white text-[#35274d] hover:bg-violet-50`;
const field = `block min-h-12 w-full rounded-xl border border-[#dcd5e9] bg-white px-3.5 py-2.5 text-base text-[#211631] placeholder:text-[#776f84] ${outline}`;
const muted = "text-[#625970]";
const steps = ["Product", "Review", "Test"];
const messageParts = (draft: Draft) => draft.message.endsWith(`\n${draft.url}`) && draft.url
  ? { copy: draft.message.slice(0, -(draft.url.length + 1)), url: draft.url }
  : { copy: draft.message, url: null };
const blank: Draft = { url: "", offer: "", message: "", kind: "conversion", delayHours: "24" };
const fromRule = (rule: NonNullable<PreviewState["rule"]>): Draft => ({ ...rule, delayHours: String(rule.delayHours) });
const DATE_FMT = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
const date = (at: number) => `${DATE_FMT.format(at)} UTC`;

function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "good" | "warn" }) {
  return <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${tone === "good" ? "bg-[#e8f6ee] text-[#176542]" : tone === "warn" ? "bg-[#fff1d6] text-[#795011]" : "bg-[#eee9fa] text-[#5433a3]"}`}>{children}</span>;
}

export function PreviewPanel({ initial, shop, hasOrders, shopifyPaymentTest, live = false }: { initial: PreviewTransition; shop: string | null; hasOrders: boolean; shopifyPaymentTest: boolean; live?: boolean }) {
  const [view, setView] = useState(initial);
  const { revision, rule, history } = view.state;
  const [step, setStep] = useState(rule ? 2 : 0);
  const [draft, setDraft] = useState<Draft>(rule ? fromRule(rule) : blank);
  const [preparedUrl, setPreparedUrl] = useState(rule?.url ?? "");
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const [busy, transition] = useTransition();
  const heading = useRef<HTMLHeadingElement>(null);
  const [testOverride, setTestOverride] = useState<PreviewScenario | null>(null);
  const [stillWaiting, setStillWaiting] = useState(false);
  const recommended = shopifyPaymentTest && rule?.kind === "conversion" ? "shopify_payment" : "empty";
  const results = history.filter((row) => row.version === rule?.version);
  const isRun = (value: PreviewScenario) => results.some((row) => row.scenario === value);
  const isAvailable = (value: PreviewScenario) => value !== "shopify_payment" || (shopifyPaymentTest && rule?.kind === "conversion");
  const nextTest = ([recommended, "eligible", "empty", "paid", "opt_out", "background", "shopify_payment"] as const).find((value) => isAvailable(value) && !isRun(value));
  const selected = testOverride ?? nextTest ?? recommended;
  const last = results[0];
  const checked = !!last && last.outcome !== "payment_unverified";
  const pending = view.job?.status === "pending";
  const clearProgress = () => { setError(""); setStillWaiting(false); };

  function go(next: number) {
    setStep(next);
    requestAnimationFrame(() => heading.current?.focus());
  }

  useEffect(() => {
    if (!pending || stillWaiting) return;
    let canceled = false;
    const start = Date.now();
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const fresh = await readPreviewProgress();
        if (canceled) return;
        if (fresh && (!fresh.job || fresh.job.status !== "pending" || fresh.state.revision > revision)) {
          setView((prev) => prev.state.revision > fresh.state.revision ? prev : fresh);
          return;
        }
      } catch { /* Let the owner check again if the server is unreachable. */ }
      if (canceled) return;
      if (Date.now() - start > 45_000) { setStillWaiting(true); return; }
      timer = setTimeout(refresh, 4000);
    };
    timer = setTimeout(refresh, 4000);
    return () => { canceled = true; clearTimeout(timer); };
  }, [pending, revision, stillWaiting, view.job?.scenario]);

  function submit(command: "approve" | "test" | "pause" | "resume") {
    const form = new FormData();
    form.set("action", command); form.set("revision", String(revision));
    if (command === "approve") Object.entries(draft).forEach(([key, value]) => form.set(key, value));
    if (command === "test") form.set("scenario", selected);
    clearProgress();
    transition(async () => {
      try {
        const fresh = await updatePreview(view, form);
        setView(fresh);
        if (fresh.error) { setError(fresh.error); return; }
        if (command === "approve") { setEditing(false); setTestOverride(null); go(2); }
        if (command === "test") setTestOverride(null);
      } catch { setError("Couldn’t save this change. Try again."); }
    });
  }

  function review(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const product = productFromUrl(draft.url);
    if (!product) { setError("Enter a product page link, like yourstore.com/products/refill."); return; }
    const existing = product.url === preparedUrl && draft.offer && draft.message;
    setDraft(existing ? { ...draft, url: product.url } : { url: product.url, offer: product.name, kind: "conversion", delayHours: "24", message: draftMessage("conversion", product.name, product.url) });
    setPreparedUrl(product.url); clearProgress(); setEditing(false); go(1);
  }

  function editDraft(patch: Partial<Draft>) { setDraft((current) => ({ ...current, ...patch })); }
  const template = templates[draft.kind];
  const message = messageParts(draft);
  const reviewTitle = step === 0 ? "What are you promoting?" : step === 1 ? "Review your follow-up" : rule?.paused ? "Your test rule is paused" : pending ? "Your test is queued" : checked ? "Your test result is in" : "Run your first test";
  const statusLabel = !rule ? "Not started" : rule.paused ? "Paused" : pending ? "Queued" : checked ? "Tested" : "Test rule ready";

  return (
    <main className="relative isolate min-h-[calc(100svh-3.75rem)] bg-[#f7f5fb] font-sans text-[#211631]">
      <div className="mx-auto max-w-6xl px-4 pb-14 pt-5 sm:px-8 sm:pt-8">
        <Link href="/ads/app" className={`inline-flex min-h-10 items-center gap-2 rounded-lg pr-2 text-sm font-medium text-[#625970] hover:text-violet-800 ${outline}`}><ArrowLeft size={16} aria-hidden /> Back to Ads</Link>
        <header className="mb-4 mt-2 flex flex-wrap items-end justify-between gap-3 sm:mb-8">
          <div><p className="mb-1 flex items-center gap-2 text-xs font-semibold text-[#61459d]"><Beaker size={14} aria-hidden /> {live ? "Rule and tests" : <>Test mode <span className="font-normal text-[#625970]">· No messages sent</span></>}</p><h1 className="font-sans text-[2rem] font-bold leading-tight tracking-[-0.045em] sm:text-[2.6rem]">{live ? "Your follow-up rule" : "Ozzy follow-up"}</h1><p className={`mt-1 text-sm ${muted}`}>{live ? "Scenario tests here never contact buyers. Edits apply after you confirm them above." : "See how Ozzy follows up before you reach out to buyers."}</p></div>
          {rule && <div className="flex items-center gap-2"><Badge tone={rule.paused ? "warn" : checked ? "good" : "neutral"}>{statusLabel}</Badge><button type="button" className={quiet} disabled={busy} onClick={() => submit(rule.paused ? "resume" : "pause")}>{rule.paused ? <Play size={15} aria-hidden /> : <CirclePause size={16} aria-hidden />}{rule.paused ? "Resume" : "Pause"}</button></div>}
        </header>
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className={surface}>
            <nav aria-label="Setup progress" className="border-b border-[#eee9f4] px-4 py-3 sm:px-6">
              <ol className="flex justify-between gap-1 sm:justify-start sm:gap-4">{steps.map((label, i) => <li key={label} className="flex min-w-0 items-center gap-2 sm:gap-4">{i > 0 && <span className="hidden h-px w-7 bg-[#ded6ee] sm:block" />}<button type="button" disabled={i > step && (i === 2 ? !rule : !preparedUrl || productFromUrl(draft.url)?.url !== preparedUrl)} aria-current={i === step ? "step" : undefined} onClick={() => { clearProgress(); if (i === 1 && rule && step === 2) { setDraft(fromRule(rule)); setPreparedUrl(rule.url); } go(i); }} className={`flex min-h-10 items-center gap-1.5 rounded-lg px-1.5 text-[13px] font-semibold transition-colors sm:gap-2 sm:px-2 ${outline} ${i === step ? "bg-violet-50 text-[#5433a3]" : "text-[#625970]"} disabled:opacity-60`}><span className={`grid size-5 place-items-center rounded-full text-[11px] ${i === step ? "bg-[#6038c5] text-white" : i < step ? "bg-violet-100 text-violet-800" : "bg-[#f2eef6]"}`}>{i < step ? <Check size={12} aria-hidden /> : i + 1}</span>{label}</button></li>)}</ol>
            </nav>
            <section className="p-4 sm:p-7" aria-labelledby="next-action-title">
              <div className="mb-4 flex items-start gap-3">
                <Image src={checked && step === 2 ? "/brand/ozzy-joyful-happy.png" : "/brand/ozzy-creator-focused.png"} alt="" width={56} height={56} unoptimized className="size-12 shrink-0 rounded-xl bg-[#f0eafa] p-1 [image-rendering:pixelated] sm:size-14" />
                <div className="min-w-0 pt-0.5"><h2 ref={heading} tabIndex={-1} id="next-action-title" className="font-sans text-xl font-bold leading-tight tracking-tight outline-none sm:text-[1.65rem]">{reviewTitle}</h2><p className={`mt-1 text-sm ${muted}`}>{step === 0 ? "Paste a product link. I’ll draft the follow-up." : step === 1 ? "I’ve filled in a starting point. Approve it or make it yours." : rule?.paused ? "Queued tests won’t run while paused." : pending ? "You can close this page. The result will be here when you return." : checked ? "No message was sent." : "See what Ozzy would do. No buyer details needed."}</p></div>
              </div>
              {error && <p role="alert" className="mb-4 rounded-xl bg-red-50 px-3 py-2 text-sm font-medium text-red-800">{error}</p>}
              {step === 0 && <form onSubmit={review} className="space-y-3">
                <label className="block text-sm font-semibold" htmlFor="ozzy-url">Product link</label><input id="ozzy-url" className={field} inputMode="url" autoCapitalize="none" autoComplete="url" placeholder="yourstore.com/products/refill" required maxLength={1024} value={draft.url} onChange={(e) => editDraft({ url: e.target.value })} />
                <div className="flex flex-wrap gap-2 pt-1"><button className={primary}>Draft my follow-up <ArrowRight size={16} aria-hidden /></button><button type="button" className={quiet} onClick={() => { const url = "https://example.test/products/hand-soap-refill"; setDraft({ ...blank, url, offer: "Hand soap refill", message: draftMessage("conversion", "Hand soap refill", url) }); setPreparedUrl(url); clearProgress(); setEditing(false); go(1); }}>Try an example</button></div>
              </form>}
              {step === 1 && <form onSubmit={(e) => { e.preventDefault(); submit("approve"); }}>
                <div className="rounded-xl border border-[#e5deef] bg-[#fbf9fe] p-4">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1"><h3 className="font-sans text-base font-bold">{template.title}</h3>{draft.kind === "conversion" && <Badge>Suggested</Badge>}</div>
                  <p className={`mt-1 break-words text-sm ${muted}`}>{draft.offer}</p>
                  <dl className="mt-3 space-y-2 text-sm"><div className="flex gap-3"><ShoppingBag size={17} className="mt-0.5 shrink-0 text-violet-700" aria-hidden /><div><dt className="inline font-semibold">Who: </dt><dd className="inline">{template.audience}</dd></div></div><div className="flex gap-3"><Clock3 size={17} className="mt-0.5 shrink-0 text-violet-700" aria-hidden /><div><dt className="inline font-semibold">When: </dt><dd className="inline">{delayLabel(draft.delayHours)} after {draft.kind === "conversion" ? "checkout is left" : "purchase"}</dd></div></div><div className="flex gap-3"><ShieldCheck size={17} className="mt-0.5 shrink-0 text-violet-700" aria-hidden /><div><dt className="inline font-semibold">Stop if: </dt><dd className="inline">{template.stop}</dd></div></div></dl>
                </div>
                <div className="mt-3 rounded-xl border border-[#e5deef] p-4"><p className="flex items-center gap-2 text-sm font-semibold"><Mail size={16} aria-hidden className="text-violet-700" /> Example message</p><p className={`mt-2 whitespace-pre-wrap break-words text-sm leading-5 [overflow-wrap:anywhere] ${muted}`}>{message.copy}</p>{message.url && <span className="mt-1 inline-flex items-center gap-1 text-sm text-violet-800" title={message.url}><Link2 size={13} aria-hidden /> Product link included</span>}</div>
                {editing && <div className="mt-4 grid gap-3 rounded-xl border border-[#e5deef] p-4"><label className="text-sm font-semibold">Offer<input className={`${field} mt-1`} maxLength={160} required value={draft.offer} onChange={(e) => editDraft({ offer: e.target.value })} /></label><div className="grid gap-3 sm:grid-cols-[1fr_130px]"><label className="text-sm font-semibold">Workflow<select className={`${field} mt-1`} value={draft.kind} onChange={(e) => { const kind = e.target.value === "repeat_sale" ? "repeat_sale" : "conversion"; editDraft({ kind, delayHours: templates[kind].delay, message: draft.message === draftMessage(draft.kind, draft.offer, draft.url) ? draftMessage(kind, draft.offer, draft.url) : draft.message }); }}><option value="conversion">Checkout follow-up</option><option value="repeat_sale">Refill reminder</option></select></label><label className="text-sm font-semibold">Delay (hours)<input className={`${field} mt-1`} type="number" min="1" max="2160" required value={draft.delayHours} onChange={(e) => editDraft({ delayHours: e.target.value })} /></label></div><label className="text-sm font-semibold">Example message<textarea className={`${field} mt-1`} rows={3} required maxLength={600} value={draft.message} onChange={(e) => editDraft({ message: e.target.value })} /></label></div>}
                <div className="mt-4 flex flex-wrap gap-2"><button className={primary} disabled={busy || !draft.delayHours}>{busy ? "Saving…" : "Approve test rule"} <ArrowRight size={16} aria-hidden /></button><button className={quiet} type="button" aria-expanded={editing} onClick={() => setEditing(!editing)}>{editing ? "Hide settings" : "Edit rule"}</button></div>
                <p className={`mt-2 text-xs ${muted}`}>Approving a test rule doesn’t turn on live sending.</p>
              </form>}
              {step === 2 && rule && <div className="space-y-3">
                {(last || pending || view.job?.status === "failed") && <div aria-live="polite" className={`flex items-start gap-3 rounded-xl border p-3.5 ${pending || view.job?.status === "failed" || last?.outcome === "payment_unverified" ? "border-amber-200 bg-amber-50 text-[#694309]" : "border-emerald-200 bg-emerald-50 text-[#174f39]"}`}>
                  {pending ? <Clock3 size={18} className="mt-0.5 shrink-0" aria-hidden /> : view.job?.status === "failed" || last?.outcome === "payment_unverified" ? <TriangleAlert size={18} className="mt-0.5 shrink-0" aria-hidden /> : <Check size={18} className="mt-0.5 shrink-0" aria-hidden />}<div className="min-w-0 text-sm"><p className="font-semibold">{pending ? tests[view.job!.scenario].title : view.job?.status === "failed" ? "The background test couldn’t finish" : last?.outcome === "payment_unverified" ? "Held: Shopify payment couldn’t be verified" : last?.paymentEvidence ? "Follow-up stopped: Shopify confirmed the test payment." : last && tests[last.scenario].result}</p><p className="mt-0.5">{pending ? (stillWaiting ? "Still waiting on the background worker." : "Usually ready in about 30 seconds.") : view.job?.status === "failed" ? "Review and reapprove the rule to try again." : last?.outcome === "payment_unverified" ? "Nothing was sent. Check the store connection before trying again." : "Test only · No messages sent"}</p></div>
                </div>}
                {!rule.paused && !pending && (!checked || testOverride) && <div className="rounded-xl border border-[#e5deef] bg-[#fbf9fe] p-4"><p className="flex items-center justify-between gap-2 text-sm font-semibold">{tests[selected].title}{selected === recommended && <Badge>Suggested</Badge>}</p><p className={`mt-1 text-sm ${muted}`}>{tests[selected].detail}</p></div>}
                {!rule.paused && !pending && <div className="flex flex-wrap items-center gap-2">{checked && <a className={primary} href="#preview-activity">View activity <ArrowRight size={16} aria-hidden /></a>}{(!checked || testOverride) && <button type="button" className={primary} disabled={busy || isRun(selected)} onClick={() => submit("test")}><Play size={15} aria-hidden />{busy ? "Running…" : `Run ${selected === "shopify_payment" ? "Shopify " : ""}test`}</button>}</div>}
                {rule.paused && <button type="button" className={primary} disabled={busy} onClick={() => submit("resume")}><Play size={16} aria-hidden /> Resume testing</button>}
                {pending && <button type="button" className={quiet} disabled={busy} onClick={() => { setStillWaiting(false); transition(async () => { try { const fresh = await readPreviewProgress(); if (fresh) setView(fresh); } catch { setError("Couldn’t check the result. Try again."); } }); }}>Refresh result</button>}
                {!rule.paused && !pending && <details className="group rounded-xl border border-[#e5deef]"><summary className={`flex min-h-11 cursor-pointer list-none items-center justify-between rounded-xl px-3.5 text-sm font-semibold [&::-webkit-details-marker]:hidden ${outline}`}>More test scenarios <ChevronDown size={16} className="transition-transform group-open:rotate-180" aria-hidden /></summary><div className="border-t border-[#eee9f4] px-3.5 pb-3.5 pt-3"><label className="block text-sm font-semibold" htmlFor="test-scenario">Test scenario</label><select className={`${field} mt-1`} id="test-scenario" value={checked && !testOverride ? "" : selected} onChange={(e) => setTestOverride(e.target.value ? e.target.value as PreviewScenario : null)}><option value="" disabled>Choose another scenario</option>{Object.entries(tests).filter(([key]) => isAvailable(key as PreviewScenario)).map(([value, info]) => <option key={value} value={value} disabled={isRun(value as PreviewScenario)}>{info.title}{isRun(value as PreviewScenario) ? " · already tested" : ""}</option>)}</select><p className={`mt-2 text-sm ${muted}`}>{tests[selected].detail}</p></div></details>}
              </div>}
            </section>
          </div>
          <aside aria-label="Workflow context" className="order-3 space-y-4 lg:order-none">
            <section className={`${surface} p-4 sm:p-5`} aria-labelledby="connection-title"><div className="flex items-center gap-2.5"><span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[#eee9fa] text-violet-700"><ShoppingBag size={18} aria-hidden /></span><div className="min-w-0"><h2 id="connection-title" className="font-sans text-sm font-bold">Shopify</h2><p className={`break-words text-xs [overflow-wrap:anywhere] ${muted}`}>{shop ?? "No store connected"}</p></div><span className="ml-auto"><Badge tone={shopifyPaymentTest ? "good" : "neutral"}>{shopifyPaymentTest ? "Test store" : shop ? "Linked" : "Optional"}</Badge></span></div><p className={`mt-3 text-sm ${muted}`}>{shopifyPaymentTest ? "Check a Shopify test payment here. Live delivery is off." : hasOrders ? "Order permissions are on record. Live delivery isn’t connected." : shop ? "Order access is missing. You can still run an example." : "You can try this without connecting a store."}</p></section>
            {rule && <section className={`${surface} p-4 sm:p-5`} aria-labelledby="saved-rule-title"><div className="flex items-start justify-between gap-2"><div><h2 id="saved-rule-title" className="font-sans text-sm font-bold">Saved rule</h2><p className={`mt-1 break-words text-sm ${muted}`}>{rule.offer}</p></div><button type="button" className={`min-h-9 shrink-0 rounded-lg px-2 text-sm font-semibold text-violet-800 hover:bg-violet-50 ${outline}`} onClick={() => { setDraft(fromRule(rule)); setPreparedUrl(rule.url); setEditing(true); clearProgress(); go(1); }}>Edit</button></div><ul className="mt-3 space-y-2.5 border-t border-[#eee9f4] pt-3 text-sm"><li className="flex items-center gap-2"><Package size={16} className="text-violet-700" aria-hidden />{templates[rule.kind].trigger}</li><li className="flex items-center gap-2"><Clock3 size={16} className="text-violet-700" aria-hidden />Wait {delayLabel(rule.delayHours)}</li><li className="flex items-center gap-2"><Mail size={16} className="text-violet-700" aria-hidden />One follow-up</li></ul></section>}
          </aside>
          <section id="preview-activity" aria-labelledby="activity-title" className={`${surface} order-2 scroll-mt-20 lg:order-none lg:col-start-1`}>
            <header className="flex items-center justify-between gap-2 px-4 py-4 sm:px-6"><div><h2 id="activity-title" className="flex items-center gap-2 font-sans text-base font-bold"><Activity size={17} className="text-violet-700" aria-hidden /> Test activity</h2><p className={`mt-1 text-sm ${muted}`}>Test results aren’t sales or buyer activity.</p></div>{history.length > 0 && <Badge>{history.length} {history.length === 1 ? "test" : "tests"}</Badge>}</header>
            {history.length ? <ul className="divide-y divide-[#eee9f4] border-t border-[#eee9f4]">{history.map((row) => <li key={`${row.version}:${row.scenario}`}><details className="group"><summary className={`flex min-h-14 cursor-pointer list-none items-center gap-2 rounded-lg px-4 py-2.5 hover:bg-violet-50/60 sm:px-6 [&::-webkit-details-marker]:hidden ${outline}`}><span className={`grid size-7 shrink-0 place-items-center rounded-full ${row.outcome === "payment_unverified" ? "bg-amber-100 text-amber-800" : "bg-[#e8f6ee] text-[#176542]"}`}>{row.outcome === "payment_unverified" ? <TriangleAlert size={14} aria-hidden /> : <Check size={15} aria-hidden />}</span><span className="min-w-0 flex-1 text-sm font-semibold">{row.outcome === "payment_unverified" ? "Payment check held" : tests[row.scenario].result}<span className={`mt-0.5 block text-xs font-normal ${muted}`}>{row.paymentEvidence ? "Shopify test evidence" : "Simulation"}{row.version !== rule?.version ? " · Previous rule" : ""}</span></span><ChevronDown size={16} className="shrink-0 text-violet-700 group-open:rotate-180" aria-hidden /></summary><dl className={`space-y-1 pb-3 pl-[3.25rem] pr-4 text-sm sm:pl-[3.75rem] ${muted}`}><div><dt className="inline font-semibold">Checked: </dt><dd className="inline">{date(row.at)}</dd></div>{row.outcome === "would_send" && row.dueAt !== null && <div><dt className="inline font-semibold">Simulated due time: </dt><dd className="inline">{date(row.dueAt)}</dd></div>}<div><dt className="inline font-semibold">Source: </dt><dd className="inline">{row.paymentEvidence ? "Shopify’s count for one tagged, paid test order. No customer fields read." : "Ozzy test scenario. No message sent."}</dd></div></dl></details></li>)}</ul> : <p className={`border-t border-[#eee9f4] px-4 py-4 text-sm sm:px-6 ${muted}`}>No tests yet. Your first result will appear here.</p>}
          </section>
          {rule && <section className={`${surface} order-4 p-4 sm:p-5 lg:order-none`} aria-labelledby="creative-title"><h2 id="creative-title" className="flex items-center gap-2 font-sans text-sm font-bold"><Sparkles size={16} className="text-violet-700" aria-hidden /> Create for this offer</h2><p className={`mt-1 text-sm ${muted}`}>Take your saved product into a new ad or video.</p><div className="mt-3 flex flex-wrap gap-2"><Link className={quiet} href={`/ads/start?${new URLSearchParams({ url: rule.url, goal: "auto" })}`}>Ad Packs <ArrowUpRight size={14} aria-hidden /></Link><Link className={quiet} href={`/studio?${new URLSearchParams({ prompt: `Make a promotion for ${rule.offer}. Product page: ${rule.url}` })}`}>Studio <ArrowUpRight size={14} aria-hidden /></Link></div><p className={`mt-3 flex items-center gap-2 text-xs ${muted}`}><Link2 size={14} aria-hidden /> Your store and checkout stay as they are.</p></section>}
        </div>
      </div>
    </main>
  );
}
