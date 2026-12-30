"use client";
// The visitor's side of Ozzy's ad check: start, six questions (one per screen, one press each), a short "reading" moment, the
// answer, then the full plan for an email. The answer is worked out here from the taps, so a slow or missing AI never blocks it.
import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { BrandMark } from "@/components/brand-mark";
import { OzzyLazy, type OzzyExpression, type OzzyForm, type OzzyMotion } from "@/components/ozzy";
import { ProofCard } from "@/components/proof/proof-card";
import { emailProblem } from "@/lib/ads/auth-flow";
import { LAUNCH_QUARTER_GUARANTEE } from "@/lib/ads/billing-config";
import { FREE_TRIAL_ADS } from "@/lib/ads/bonus-access";
import { adDepartmentOffer } from "@/lib/ads/offer-value";
import { CHECK_FIX_LINES, CUSTOMER_OPTIONS, JOB_OPTIONS, SPEND_OPTIONS, TEXT_MAX, WHO_OPTIONS, checkFix, checkPayHref, checkResult, type CheckAnswers, type CheckExtras, type CheckKind } from "@/lib/ads/ozzy-check";
import { OZZY_SPEND_LINE } from "@/lib/ads/ozzy-offer";
import { normalizePageUrl, PAGE_URL_PROBLEM, startHref } from "@/lib/ads/url-submit";
import { track } from "@/lib/analytics/track";
import "./ozzy-check.css";

type Draft = Partial<CheckAnswers>;
type Screen = "start" | 1 | 2 | 3 | 4 | 5 | 6 | "reading" | "result" | "plan";
interface Saved { screen: Screen; draft: Draft; id: string | null; extras: CheckExtras | null; website: string }

const STORE = "kmd_check_v1";
const READ_MS = 170;
const MIN_READING_MS = 2600;
const MAX_READING_MS = 16_000;

type Pose = { form: OzzyForm; expression: OzzyExpression; motion?: OzzyMotion };
const POSE: Record<CheckKind, Pose> = {
  none: { form: "explorer", expression: "happy", motion: "nod" }, unsure: { form: "classic", expression: "confused", motion: "think" }, zero: { form: "classic", expression: "surprised" },
  high: { form: "classic", expression: "surprised" }, mid: { form: "classic", expression: "focused", motion: "think" }, good: { form: "joyful", expression: "excited", motion: "celebrate" },
};

export function OzzyCheck({ title, previewKey }: { title: string; previewKey?: string }) {
  const [screen, setScreen] = useState<Screen>("start");
  const [draft, setDraft] = useState<Draft>({});
  const [id, setId] = useState<string | null>(null);
  const [extras, setExtras] = useState<CheckExtras | null>(null);
  const [website, setWebsite] = useState("");
  const [emailed, setEmailed] = useState(true);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);

  // A refresh, or coming back from the sign-up page, keeps their answers.
  useEffect(() => {
    try {
      const s = JSON.parse(sessionStorage.getItem(STORE) ?? "null") as Saved | null;
      if (!s) return;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the server can't know what this tab saved
      setDraft(s.draft); setId(s.id); setExtras(s.extras); setWebsite(s.website); setScreen(s.screen === "reading" ? 6 : s.screen);
    } catch { /* private mode or an old shape: start fresh */ }
  }, []);
  useEffect(() => {
    if (!moved.current) return;
    try { sessionStorage.setItem(STORE, JSON.stringify({ screen, draft, id, extras, website } satisfies Saved)); } catch { /* storage off */ }
    window.scrollTo({ top: 0 });
    if (screen !== 1 && screen !== 6) heading.current?.focus({ preventScroll: true });
  }, [screen, draft, id, extras, website]);

  const send = useCallback((body: object) => fetch("/api/check-my-ads", { method: "POST", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, ...(previewKey ? { key: previewKey } : {}) }) }), [previewKey]);
  const go = useCallback((to: Screen) => { moved.current = true; setScreen(to); }, []);
  /** An answer moves on by itself; the beacon says which question people stop at. */
  const answer = useCallback((step: 1 | 2 | 3 | 4 | 5 | 6, patch: Draft) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    track("ad_check_step", { step });
    void send({ step }).catch(() => undefined);
    // Nothing spent on ads yet: "who runs them" and "how many customers" don't apply.
    if (step === 3 && next.spend === 0) { setDraft({ ...next, who: "nobody", customers: 0 }); go(6); return; }
    if (step === 6) go("reading");
    else go((step + 1) as Screen);
  }, [draft, go, send]);

  const back = () => {
    if (screen === 1) go("start");
    else if (screen === 6 && draft.spend === 0) go(3);
    else if (typeof screen === "number") go((screen - 1) as Screen);
    else if (screen === "result") go(6);
  };

  useEffect(() => {
    if (screen !== "reading") return;
    let live = true;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const wait = (ms: number) => new Promise<void>((r) => { timers.push(setTimeout(r, ms)); });
    const words = (draft.bug ?? "").split(/\s+/).length;
    const ask = send({ answers: draft }).then((r) => (r.ok ? r.json() : null)).then((j: { id: string | null; extras: CheckExtras | null } | null) => { if (live && j) { setId(j.id); setExtras(j.extras); } }).catch(() => undefined);
    void Promise.all([Promise.race([ask, wait(MAX_READING_MS)]), wait(Math.min(5000, Math.max(MIN_READING_MS, words * READ_MS + 600)))]).then(() => {
      if (!live) return;
      track("ad_check_result", { kind: checkResult(draft as CheckAnswers).kind });
      go("result");
    });
    return () => { live = false; for (const t of timers) clearTimeout(t); };
  }, [screen, draft, go, send]);

  const complete = screen === "result" || screen === "plan" ? checkResult(draft as CheckAnswers) : null;
  const step = typeof screen === "number" ? screen : 0;

  return (
    <div className="check">
      <header className="check__top">
        <span className="font-display flex items-center gap-2 text-xl font-semibold tracking-tight"><BrandMark className="size-8" />Komendly</span>
        {step ? <div className="check__dots" role="img" aria-label={`Question ${step} of 6`}>{[1, 2, 3, 4, 5, 6].map((n) => <i key={n} data-now={n === step} data-done={n < step} />)}</div> : null}
      </header>

      <main className={`check__stage ${step || screen === "reading" ? "check__stage--question" : ""}`}>
        <div className="check__in" key={String(screen)}>
          {screen === "start" ? (
            <>
              <OzzyLazy size={132} speech={false} pose={{ form: "classic", expression: "happy", motion: "wave" }} />
              <h1 className="check__title font-display mt-2">{title}</h1>
              <p className="check__hint">For service businesses. Six quick questions, one straight answer.</p>
              <button type="button" className="spellbar__cta check__cta mt-7" onClick={() => go(1)}>Check my ads</button>
              <ProofCard who="max" placement="ad_check_start" className="mt-12 w-full text-left" />
            </>
          ) : null}

          {screen === 1 ? <TextQuestion key="q1" headingRef={heading} title="What do you do, and where?" hint="A few words is plenty." placeholder="I put up outdoor lighting around Birmingham, Michigan" initial={draft.what} onNext={(what) => answer(1, { what })} /> : null}
          {screen === 2 ? <TapQuestion headingRef={heading} title="What’s a typical job worth?" hint="Pick the closest." options={JOB_OPTIONS} value={draft.job} onPick={(job) => answer(2, { job })} /> : null}
          {screen === 3 ? <TapQuestion headingRef={heading} title="What do you spend on ads a month?" hint="Facebook, Instagram, Google, all of it. Pick the closest." options={SPEND_OPTIONS} value={draft.spend} onPick={(spend) => answer(3, { spend })} /> : null}
          {screen === 4 ? <TapQuestion headingRef={heading} title="Who runs them?" options={WHO_OPTIONS} value={draft.who} onPick={(who) => answer(4, { who })} /> : null}
          {screen === 5 ? <TapQuestion headingRef={heading} title="How many customers did they bring in last month?" hint="A guess is fine." options={CUSTOMER_OPTIONS} value={draft.customers} onPick={(customers) => answer(5, { customers })} /> : null}
          {screen === 6 ? (
            <TextQuestion key="q6" headingRef={heading} title={draft.spend === 0 ? "What’s kept you from running ads?" : "What bugs you most about your ads?"} hint="Say it how you’d say it to a friend."
              placeholder={draft.spend === 0 ? "I don’t know where to start" : "I get calls, but they all want it cheap"} initial={draft.bug} cta="Show me my answer" onNext={(bug) => answer(6, { bug })} />
          ) : null}
          {step ? <button type="button" className="check__back" onClick={back}>Back</button> : null}

          {screen === "reading" ? <Reading words={draft.bug ?? ""} headingRef={heading} /> : null}

          {screen === "result" && complete ? (
            <>
              <OzzyLazy size={104} speech={false} pose={POSE[complete.kind]} />
              <h1 ref={heading} tabIndex={-1} className="check__big font-display mt-2">{complete.big}</h1>
              <p className="font-display mt-3 text-balance text-2xl sm:text-3xl">{complete.caption}</p>
              <p className="check__hint mt-6 max-w-xl">{complete.meaning}</p>
              {extras?.reply ? <p className="mt-6 max-w-xl text-pretty text-lg"><span className="font-semibold text-[var(--studio-gold)]">Ozzy says: </span>{extras.reply}</p> : null}
              <section className="check__panel mt-9 text-left" aria-labelledby="fix-title">
                <h2 id="fix-title" className="font-display text-2xl font-medium">Do this first: {lowerFirst(complete.fix.title)}</h2>
                <p className="mt-2 text-lg leading-relaxed">{complete.fix.text}</p>
              </section>
              <PlanForm id={id} previewKey={previewKey} website={website} setWebsite={setWebsite} ideas={extras?.ideas.length ?? 0} onDone={(sent) => { setEmailed(sent); go("plan"); }} />
              <ProofCard who="max" placement="ad_check_result" className="mt-10 w-full text-left" />
              <button type="button" className="check__back" onClick={back}>Back</button>
            </>
          ) : null}

          {screen === "plan" && complete ? (
            <>
              <h1 ref={heading} tabIndex={-1} className="check__q font-display mt-4">Your ad plan</h1>
              <p className="check__hint">{emailed ? "Do it yourself, or hand it to Ozzy. We’re emailing you a copy too." : "Do it yourself, or hand it to Ozzy."}</p>
              <a href="#fix" className="spellbar__cta check__cta mt-6">Have Ozzy do it for me</a>
              <ol className="check__steps mt-9">
                {[complete.fix, ...complete.more].map((s, i) => (
                  <li key={s.title}><span className="check__num font-display" aria-hidden>{i + 1}</span><div><h2 className="font-display text-2xl font-medium">{s.title}</h2><p className="mt-1.5 text-lg leading-relaxed text-foreground/90">{s.text}</p></div></li>
                ))}
              </ol>
              {extras?.ideas.length ? (
                <section className="mt-10 w-full text-left" aria-labelledby="ideas-title">
                  <h2 id="ideas-title" className="font-display text-2xl font-medium">First lines to try in your next ad</h2>
                  <ul className="mt-3 divide-y divide-border border-y border-border">{extras.ideas.map((t) => <li key={t} className="py-3.5 text-lg">{t}</li>)}</ul>
                </section>
              ) : null}
              <FixOffer answers={draft as CheckAnswers} website={website} setWebsite={setWebsite} />
              <ProofCard who="max" placement="ad_check_plan" className="mt-10 w-full text-left" />
            </>
          ) : null}
        </div>
      </main>
      {screen === "start" || screen === "result" || screen === "plan" ? <footer className="pb-8 text-center text-sm text-muted-foreground"><a href="/privacy" className="inline-flex min-h-11 items-center px-3 underline underline-offset-4">Privacy</a><a href="/terms" className="inline-flex min-h-11 items-center px-3 underline underline-offset-4">Terms</a></footer> : null}
    </div>
  );
}

/** The offer that answers the problem they just saw: $97 with a card first, the free ads as the small second choice. */
function FixOffer({ answers, website, setWebsite }: { answers: CheckAnswers; website: string; setWebsite: (v: string) => void }) {
  const [site, setSite] = useState(website);
  const [error, setError] = useState(false);
  const [hadSite] = useState(() => Boolean(normalizePageUrl(website)));
  const plan = adDepartmentOffer(true);
  const fix = checkFix(answers, plan.todayCents / 100);
  const open = (href: (url: string) => string, choice: "pay" | "free") => {
    const url = normalizePageUrl(site);
    if (!url) { setError(true); return; }
    setWebsite(url);
    track("ad_check_offer", { choice });
    window.location.assign(href(url));
  };
  return (
    <section id="fix" className="check__panel mt-10 scroll-mt-6" aria-labelledby="fix-offer">
      <h2 id="fix-offer" className="font-display text-balance text-3xl font-medium sm:text-4xl">{fix.title}</h2>
      <p className="check__hint">{fix.compare}</p>
      <ul className="mx-auto mt-6 max-w-[520px] space-y-3 text-left text-lg">{CHECK_FIX_LINES.map((l) => <li key={l} className="flex items-start gap-3"><Check aria-hidden className="mt-1 size-5 shrink-0 text-[var(--studio-gold)]" />{l}</li>)}</ul>
      <p className="mt-7"><span className="font-display text-5xl font-medium text-[var(--studio-gold)]">${plan.todayCents / 100}</span> <span className="text-lg">your first month</span></p>
      <p className="mt-1 text-base text-muted-foreground">Then ${plan.thenCents / 100} a month. Cancel anytime online.</p>
      {hadSite ? null : (
        <div className="mx-auto mt-6 max-w-[520px] text-left">
          <label htmlFor="fix-site" className="block text-base font-semibold">Your website <span className="font-normal text-muted-foreground">(Ozzy makes your ads from it)</span></label>
          <input id="fix-site" type="text" autoComplete="url" inputMode="url" autoCapitalize="none" spellCheck={false} className="check__field check__field--line mt-1.5" value={site} onChange={(e) => { setSite(e.target.value); setError(false); }} aria-invalid={error || undefined} aria-describedby={error ? "fix-error" : undefined} />
          {error ? <p id="fix-error" role="alert" className="mt-2 text-base">{site.trim() ? PAGE_URL_PROBLEM : "Add your website so Ozzy can make your ads."}</p> : null}
        </div>
      )}
      <button type="button" onClick={() => open((url) => `/ads/signup?next=${encodeURIComponent(checkPayHref(url))}`, "pay")} className="spellbar__cta check__cta mt-6 w-full max-w-[520px]">Yes, fix my ads for ${plan.todayCents / 100}</button>
      <p className="mx-auto mt-4 max-w-[520px] text-pretty text-sm text-muted-foreground">{LAUNCH_QUARTER_GUARANTEE} {OZZY_SPEND_LINE}</p>
      <button type="button" onClick={() => open((url) => startHref(url, "leads", false), "free")} className="check__back">Not yet. Make me {FREE_TRIAL_ADS} free ads first</button>
    </section>
  );
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
type HeadingRef = React.RefObject<HTMLHeadingElement | null>;

function TapQuestion<T extends string | number | null>({ title, hint, options, value, onPick, headingRef }: { title: string; hint?: string; options: readonly { value: T; label: string }[]; value: T | undefined; onPick: (v: T) => void; headingRef: HeadingRef }) {
  return (
    <>
      <h1 ref={headingRef} tabIndex={-1} className="check__q font-display">{title}</h1>
      {hint ? <p className="check__hint">{hint}</p> : null}
      <div className="check__options">
        {options.map((o) => <button key={o.label} type="button" className="check__option" aria-pressed={value === o.value} onClick={() => onPick(o.value)}>{o.label}</button>)}
      </div>
    </>
  );
}

function TextQuestion({ title, hint, placeholder, initial, cta = "Next", onNext, headingRef }: { title: string; hint: string; placeholder: string; initial?: string; cta?: string; onNext: (v: string) => void; headingRef: HeadingRef }) {
  const [text, setText] = useState(initial ?? "");
  const [error, setError] = useState(false);
  const submit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (text.trim().length < 2) { setError(true); return; }
    onNext(text.trim());
  };
  return (
    <form onSubmit={submit} noValidate className="flex w-full max-w-[560px] flex-col items-center">
      <h1 ref={headingRef} tabIndex={-1} id="check-q" className="check__q font-display">{title}</h1>
      <p className="check__hint" id="check-hint">{hint}</p>
      <textarea autoFocus aria-labelledby="check-q" aria-describedby={error ? "check-error" : "check-hint"} aria-invalid={error || undefined} className="check__field mt-7" rows={3} maxLength={TEXT_MAX} enterKeyHint="next" placeholder={placeholder} value={text}
        onChange={(e) => { setText(e.target.value); setError(false); }} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }} />
      {error ? <p id="check-error" role="alert" className="mt-3 text-base">Type a few words so Ozzy knows.</p> : null}
      <button type="submit" className="spellbar__cta check__cta mt-4 min-w-[200px]">{cta}</button>
    </form>
  );
}

function Reading({ words, headingRef }: { words: string; headingRef: HeadingRef }) {
  const list = words.split(/\s+/).filter(Boolean);
  const [at, setAt] = useState(0);
  useEffect(() => {
    const limit = list.length + 4;
    const t = setInterval(() => setAt((n) => {
      if (n >= limit) { clearInterval(t); return n; }
      return n + 1;
    }), READ_MS);
    return () => clearInterval(t);
  }, [list.length]);
  const done = at > list.length + 3;
  return (
    <>
      <OzzyLazy size={104} speech={false} pose={{ form: "classic", expression: "focused", motion: done ? "think" : "scan" }} />
      <h1 ref={headingRef} tabIndex={-1} className="sr-only">Ozzy is reading your answers</h1>
      <p className="check__words font-display mt-4" aria-hidden>{list.map((w, i) => <span key={i} data-read={i < at ? "true" : i === at ? "now" : "false"}>{w}{i < list.length - 1 ? " " : ""}</span>)}</p>
      <p className="check__hint mt-6" role="status">{done ? "Doing the math." : "Reading every word."}</p>
    </>
  );
}

function PlanForm({ id, previewKey, website, setWebsite, ideas, onDone }: { id: string | null; previewKey?: string; website: string; setWebsite: (v: string) => void; ideas: number; onDone: (sent: boolean) => void }) {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const bad = emailProblem(email) ?? (website.trim() && !normalizePageUrl(website) ? PAGE_URL_PROBLEM : null);
    if (bad) { setError(bad); return; }
    setBusy(true); setError(null);
    // Their check couldn't be saved (our problem, not theirs): give them the plan anyway.
    if (!id) { onDone(false); return; }
    try {
      const r = await fetch("/api/check-my-ads/plan", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, email, website, ...(previewKey ? { key: previewKey } : {}) }) });
      if (!r.ok) { setError(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? "That didn't send. Please try again."); setBusy(false); return; }
      track("ad_check_lead", {});
      onDone(true);
    } catch { setError("We couldn't connect. Check your internet and try again."); setBusy(false); }
  }
  return (
    <form onSubmit={submit} noValidate className="mt-10 w-full max-w-[560px] text-left">
      <h2 className="font-display text-balance text-center text-3xl font-medium">Get your full plan, free</h2>
      <p className="check__hint text-center">{ideas ? `The next two steps, and ${ideas} first line${ideas === 1 ? "" : "s"} for your next ad.` : "The next two steps, on this page and in your inbox."}</p>
      <label htmlFor="check-email" className="mt-6 block text-base font-semibold">Email</label>
      <input id="check-email" type="email" autoComplete="email" inputMode="email" autoCapitalize="none" spellCheck={false} className="check__field check__field--line mt-1.5" value={email} onChange={(e) => { setEmail(e.target.value); setError(null); }} aria-describedby={error ? "plan-error" : undefined} />
      <label htmlFor="check-site" className="mt-4 block text-base font-semibold">Website <span className="font-normal text-muted-foreground">(if you have one)</span></label>
      <input id="check-site" type="text" autoComplete="url" inputMode="url" autoCapitalize="none" spellCheck={false} className="check__field check__field--line mt-1.5" value={website} onChange={(e) => { setWebsite(e.target.value); setError(null); }} aria-describedby={error ? "plan-error" : undefined} />
      {error ? <p id="plan-error" role="alert" className="mt-3 text-base">{error}</p> : null}
      <button type="submit" disabled={busy} className="spellbar__cta check__cta mt-5 w-full">{busy ? <Loader2 aria-hidden className="size-5 animate-spin" /> : null}Show my plan</button>
      <p className="mt-3 text-center text-sm text-muted-foreground">We’ll email you a copy. See our <a href="/privacy" className="underline underline-offset-2">Privacy Policy</a>.</p>
    </form>
  );
}
