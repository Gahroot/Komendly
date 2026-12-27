"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ImagePlus, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { COACH_LIMITS, normalizeMime, uploadKind } from "@/lib/ads/coach/contracts";
import { SAMPLE_VERDICT } from "@/lib/ads/coach/sample";
import type { CoachHome, CoachReviewView } from "@/lib/ads/coach/view";
import { GOLD_BUTTON, OzzyPageHeader, PANEL, QUIET_BUTTON, WorkingBar } from "../ozzy-page-ui";
import { COACH_COPY, COACH_EXAMPLE_QUESTIONS, pickQuestion } from "./coach-helpers";
import { CoachVerdictView } from "./coach-verdict";

const ACCEPT = ".png,.jpg,.jpeg,.webp,.csv,.xlsx";

async function api<T>(url: string, init?: RequestInit): Promise<{ ok: true; data: T } | { ok: false; error: string; code?: string }> {
  try {
    const res = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
    const body = (await res.json().catch(() => ({}))) as T & { error?: string; code?: string };
    return res.ok ? { ok: true, data: body } : { ok: false, error: body.error ?? "Something went wrong. Try again.", code: body.code };
  } catch {
    return { ok: false, error: "Couldn't reach Komendly. Check your connection and try again." };
  }
}

export function CoachApp() {
  const router = useRouter();
  const [home, setHome] = useState<CoachHome | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [note, setNote] = useState("");
  const [drag, setDrag] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failedSend, setFailedSend] = useState(false);
  const [busy, setBusy] = useState<"uploading" | "more" | null>(null);
  const [current, setCurrent] = useState<CoachReviewView | null>(null);
  const [askUrl, setAskUrl] = useState(false);
  const [url, setUrl] = useState("");

  const load = useCallback(async () => {
    const r = await api<CoachHome>("/api/ads/coach");
    if (r.ok) {
      setHome(r.data);
      setLoadError(null);
    } else setLoadError(r.error);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  // Poll the open check-up until Ozzy is done.
  const currentId = current?.id;
  const currentStatus = current?.status;
  useEffect(() => {
    if (!currentId || currentStatus === "ready" || currentStatus === "failed") return;
    let active = true;
    let inFlight = false;
    const t = setInterval(async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const r = await api<{ review: CoachReviewView }>(`/api/ads/coach/${currentId}`);
        if (!active) return;
        if (r.ok) {
          setCurrent(r.data.review);
          if (r.data.review.status === "ready" || r.data.review.status === "failed") void load();
        }
      } finally {
        inFlight = false;
      }
    }, 2500);
    return () => {
      active = false;
      clearInterval(t);
    };
  }, [currentId, currentStatus, load]);

  const addFiles = (list: FileList | File[]) => {
    setError(null);
    setFailedSend(false);
    const next = [...files, ...Array.from(list)].slice(0, COACH_LIMITS.maxScreenshots + 1);
    const check = uploadKind(next.map((f) => ({ mime: normalizeMime(f.name, f.type), bytes: f.size })));
    if (!check.ok) setError(check.message);
    setFiles(next);
  };

  const submit = async () => {
    const check = uploadKind(files.map((f) => ({ mime: normalizeMime(f.name, f.type), bytes: f.size })));
    if (!check.ok) return setError(check.message);
    setBusy("uploading");
    setError(null);
    setFailedSend(false);
    const fail = (message: string) => {
      setError(message);
      setFailedSend(true);
    };
    try {
      const start = await api<{ reviewId: string; uploads: Array<{ putUrl: string; headers: Record<string, string> }> }>("/api/ads/coach", {
        method: "POST",
        body: JSON.stringify({ files: files.map((f) => ({ name: f.name, mime: normalizeMime(f.name, f.type), bytes: f.size })), note: note.trim() || undefined }),
      });
      if (!start.ok) return fail(start.error);
      let puts: Response[];
      try {
        puts = await Promise.all(start.data.uploads.map((u, i) => fetch(u.putUrl, { method: "PUT", headers: u.headers, body: files[i] })));
      } catch {
        return fail("The upload didn't finish. Check your connection and try again.");
      }
      if (puts.some((p) => !p.ok)) return fail("The upload didn't finish. Check your connection and try again.");
      const done = await api<{ review: CoachReviewView }>(`/api/ads/coach/${start.data.reviewId}/submit`, { method: "POST" });
      if (!done.ok) return fail(done.error);
      setCurrent(done.data.review);
      setFiles([]);
      setNote("");
    } finally {
      setBusy(null);
    }
  };

  const more = async (review: CoachReviewView) => {
    setBusy("more");
    setError(null);
    try {
      const r = await api<{ runId: string }>(`/api/ads/coach/${review.id}/more`, { method: "POST", body: JSON.stringify(askUrl && url.trim() ? { url: url.trim() } : {}) });
      if (r.ok) return router.push(`/ads/runs/${r.data.runId}`);
      if (r.code === "need_url") setAskUrl(true);
      setError(r.error);
    } finally {
      setBusy(null);
    }
  };

  return (
    <CoachScreen
      home={home}
      loadError={loadError}
      current={current}
      files={files}
      note={note}
      error={error}
      failedSend={failedSend}
      busy={busy}
      drag={drag}
      askUrl={askUrl}
      url={url}
      on={{
        addFiles,
        removeFile: (i) => {
          setFiles(files.filter((_, j) => j !== i));
          setError(null);
          setFailedSend(false);
        },
        setNote,
        setDrag,
        setUrl,
        submit: () => void submit(),
        more: (r) => void more(r),
        newCheckup: () => {
          setCurrent(null);
          setError(null);
        },
        open: setCurrent,
        reload: () => {
          setLoadError(null);
          void load();
        },
      }}
    />
  );
}

export interface CoachScreenProps {
  /** null = still loading. */
  home: CoachHome | null;
  loadError: string | null;
  current: CoachReviewView | null;
  files: Array<{ name: string; size: number }>;
  note: string;
  error: string | null;
  /** The last send failed after the files were chosen: the button says "Try again". */
  failedSend: boolean;
  busy: "uploading" | "more" | null;
  drag: boolean;
  askUrl: boolean;
  url: string;
  on: {
    addFiles: (list: FileList) => void;
    removeFile: (i: number) => void;
    setNote: (v: string) => void;
    setDrag: (v: boolean) => void;
    setUrl: (v: string) => void;
    submit: () => void;
    more: (r: CoachReviewView) => void;
    newCheckup: () => void;
    open: (r: CoachReviewView) => void;
    reload: () => void;
  };
}

type Mood = "hello" | "working" | "done" | "oops";

/** Everything the Ad Coach page draws, from plain props (the state and the network live in CoachApp). */
export function CoachScreen(p: CoachScreenProps) {
  const { home, current } = p;
  const running = Boolean(current && current.status !== "ready" && current.status !== "failed");
  const mood: Mood = running ? "working" : current?.status === "ready" ? "done" : current?.status === "failed" ? "oops" : "hello";
  const header = <OzzyPageHeader kicker="Ozzy Ad Coach" title={COACH_COPY.title} line={COACH_COPY.line} mood={mood} />;

  if (!home) {
    return p.loadError ? (
      <div className="space-y-6">
        {header}
        <section role="alert" className={cn(PANEL, "space-y-3 p-5")}>
          <p className="font-semibold">Ozzy couldn&apos;t open your check-ups.</p>
          <p className="text-sm text-muted-foreground">{p.loadError}</p>
          <button type="button" onClick={p.on.reload} className={GOLD_BUTTON}>Try again</button>
        </section>
      </div>
    ) : (
      <div className="space-y-6" aria-busy="true">
        {header}
        <Skeleton className="h-40 rounded-2xl" />
        <Skeleton className="h-28 rounded-2xl" />
      </div>
    );
  }

  const { access } = home;
  const sample = access.mode === "sample";
  const showComposer = !sample && !current && access.canReview;

  const moreButton = (r: CoachReviewView) =>
    r.moreRunId ? (
      <Link href={`/ads/runs/${r.moreRunId}`} className={cn(GOLD_BUTTON, "w-full sm:w-auto")}>See your 5 new ads</Link>
    ) : sample ? null : (
      <div className="space-y-2">
        {p.askUrl ? (
          <>
            <label htmlFor="coach-more-url" className="block text-sm text-muted-foreground">What&apos;s your website? Ozzy needs it to make the new ads.</label>
            <Input id="coach-more-url" value={p.url} onChange={(e) => p.on.setUrl(e.target.value)} placeholder="yourshop.com" className="h-11 max-w-sm" />
          </>
        ) : null}
        <button type="button" onClick={() => p.on.more(r)} disabled={p.busy !== null || (p.askUrl && p.url.trim().length < 3)} className={cn(GOLD_BUTTON, "w-full sm:w-auto")}>
          {p.busy === "more" ? "Starting…" : "Make 5 more like the winner"}
        </button>
        <p className="text-xs text-muted-foreground">{COACH_COPY.moreHelp}</p>
      </div>
    );

  return (
    <div className={cn("space-y-8", showComposer && "pb-56 sm:pb-0")}>
      {header}

      {sample ? (
        <section className="space-y-4">
          <div className={cn(PANEL, "space-y-4 p-5")}>
            <p className="text-[15px] leading-relaxed">{COACH_COPY.sampleLocked}</p>
            <Link href={COACH_COPY.plansHref} className={cn(GOLD_BUTTON, "w-full sm:w-auto")}>{COACH_COPY.plansLabel}</Link>
          </div>
          <details className="group">
            <summary className={cn(QUIET_BUTTON, "cursor-pointer list-none [&::-webkit-details-marker]:hidden")}>{COACH_COPY.exampleToggle}</summary>
            <div className="mt-4"><CoachVerdictView verdict={SAMPLE_VERDICT} example /></div>
          </details>
        </section>
      ) : current ? (
        <section className="space-y-4">
          {current.status === "ready" && current.verdict ? (
            <CoachVerdictView verdict={current.verdict} action={moreButton(current)} />
          ) : current.status === "failed" ? (
            <div role="alert" className="space-y-3 rounded-2xl border border-destructive/50 bg-destructive/10 p-5">
              <p className="font-semibold">{COACH_COPY.failedTitle}</p>
              <p className="text-sm">{current.error ?? COACH_COPY.failedTip}</p>
              {current.error ? <p className="text-sm text-muted-foreground">{COACH_COPY.failedTip}</p> : null}
              <button type="button" onClick={p.on.newCheckup} className={GOLD_BUTTON}>Try again</button>
            </div>
          ) : (
            <CoachWorking line={current.status === "queued" ? COACH_COPY.queued : COACH_COPY.working} />
          )}
          {current.status === "ready" ? <button type="button" onClick={p.on.newCheckup} className={QUIET_BUTTON}>Start a new check-up</button> : null}
          {current.status === "ready" && p.error ? <p role="alert" className="text-sm text-destructive">{p.error}</p> : null}
        </section>
      ) : access.canReview ? (
        <section className="space-y-6">
          {home.guideHref ? (
            <p className="text-[15px] leading-snug">
              {COACH_COPY.notPostedLine} <Link href={home.guideHref} className="inline-flex min-h-11 items-center font-medium text-[var(--studio-gold)] underline underline-offset-4">{COACH_COPY.notPostedLink}</Link>
            </p>
          ) : null}
          <ol className="space-y-2.5">
            {COACH_COPY.steps.map((s, i) => (
              <li key={s} className="flex items-start gap-3 text-[15px] leading-snug">
                <span aria-hidden className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border border-[var(--studio-gold)]/50 font-mono text-xs text-[var(--studio-gold)]">{i + 1}</span>
                <span>{s}</span>
              </li>
            ))}
          </ol>
          <div>
            <p className="mb-2 text-sm text-muted-foreground">Not sure what to ask? Tap one to add it as your note.</p>
            <div className="flex flex-wrap gap-2">
              {COACH_EXAMPLE_QUESTIONS.map((q) => (
                <button key={q} type="button" aria-pressed={p.note.trim() === q} onClick={() => p.on.setNote(pickQuestion(p.note, q))} className={cn(QUIET_BUTTON, "h-auto min-h-11 py-2 text-left", p.note.trim() === q && "border-[var(--studio-gold)] bg-[var(--studio-gold)]/15")}>{q}</button>
              ))}
            </div>
          </div>
          {access.mode === "one_free" ? <p className="text-sm text-muted-foreground">{COACH_COPY.oneFreeNote}</p> : null}
        </section>
      ) : access.reason === "daily_limit" ? (
        <section className={cn(PANEL, "p-5")}><p className="font-semibold">{COACH_COPY.dailyLimit}</p></section>
      ) : (
        <section className={cn(PANEL, "space-y-4 p-5")}>
          <p className="text-[15px] leading-relaxed">{COACH_COPY.freeUsed}</p>
          <Link href={COACH_COPY.plansHref} className={cn(GOLD_BUTTON, "w-full sm:w-auto")}>{COACH_COPY.plansLabel}</Link>
        </section>
      )}

      {!showComposer && !current && !sample && p.error ? <p role="alert" className="text-sm text-destructive">{p.error}</p> : null}

      {home.reviews.length ? (
        <section aria-labelledby="coach-past">
          <h2 id="coach-past" className="font-display mb-2 text-xl font-medium">Past check-ups</h2>
          <ul className={cn(PANEL, "divide-y divide-white/10")}>
            {home.reviews.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => p.on.open(r)} className="flex min-h-14 w-full items-center gap-3 p-3.5 text-left transition-colors hover:bg-white/[0.05]">
                  <span className="text-sm tabular-nums text-muted-foreground">{new Date(r.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>
                  <span className="min-w-0 flex-1 truncate text-sm">{r.verdict?.summary ?? (r.status === "failed" ? "Couldn't read this one" : "Ozzy is working on it…")}</span>
                  {r.verdict?.winner ? <span className="shrink-0 rounded-full bg-[var(--studio-gold)]/20 px-2 py-0.5 text-xs">Winner found</span> : null}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {showComposer ? <Composer {...p} /> : null}
    </div>
  );
}

/** "Ozzy is thinking": a real label from the check-up's status, no made-up percentage, and the shape of the answer as a skeleton. */
export function CoachWorking({ line }: { line: string }) {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className={cn(PANEL, "space-y-4 p-5")}>
      <p className="font-display text-xl font-medium">{line}</p>
      <WorkingBar />
      <div className="space-y-2" aria-hidden>
        <Skeleton className="h-16 rounded-xl" />
        <Skeleton className="h-12 rounded-xl" />
        <Skeleton className="h-12 rounded-xl" />
      </div>
      <p className="text-sm text-muted-foreground">Usually under a minute. You can leave this page. Your check-up will be in Past check-ups.</p>
    </div>
  );
}

/** Pinned to the bottom of the screen on phones (above the keyboard's safe area), a normal block from `sm` up. */
function Composer(p: CoachScreenProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const sending = p.busy === "uploading";
  const hasFiles = p.files.length > 0;
  return (
    <div
      className="fixed inset-x-0 bottom-0 z-30 border-t border-white/10 bg-[#0c0820]/90 px-3 pb-[max(12px,env(safe-area-inset-bottom))] pt-3 backdrop-blur-md sm:static sm:border-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none"
      onDragOver={(e) => {
        e.preventDefault();
        p.on.setDrag(true);
      }}
      onDragLeave={() => p.on.setDrag(false)}
      onDrop={(e) => {
        e.preventDefault();
        p.on.setDrag(false);
        p.on.addFiles(e.dataTransfer.files);
      }}
    >
      <div className={cn("mx-auto max-w-3xl space-y-2.5 rounded-[22px] border bg-[#1a0f30] p-3 shadow-[0_20px_50px_-20px_#000c]", p.drag ? "border-[var(--studio-gold)] bg-[var(--studio-gold)]/10" : "border-[var(--studio-gold)]/20")}>
        {p.error ? <p role="alert" className="rounded-lg bg-destructive/15 px-3 py-2 text-sm text-destructive">{p.error}</p> : null}
        {hasFiles ? (
          <ul className="flex flex-wrap gap-2">
            {p.files.map((f, i) => (
              <li key={`${f.name}-${i}`} className="flex min-h-11 max-w-full items-center gap-2 rounded-xl border border-white/10 bg-white/[0.05] pl-3 text-sm">
                <span className="min-w-0 max-w-[12rem] truncate">{f.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{(f.size / 1024 / 1024).toFixed(1)} MB</span>
                <button type="button" aria-label={`Remove ${f.name}`} onClick={() => p.on.removeFile(i)} className="grid size-11 shrink-0 place-items-center text-muted-foreground hover:text-foreground"><X aria-hidden className="size-4" /></button>
              </li>
            ))}
          </ul>
        ) : null}
        <label htmlFor="coach-note" className="sr-only">Your question or goal for Ozzy (optional)</label>
        <input
          id="coach-note"
          value={p.note}
          onChange={(e) => p.on.setNote(e.target.value)}
          maxLength={COACH_LIMITS.noteMax}
          enterKeyHint="done"
          placeholder="Ask Ozzy something (optional)"
          className="h-11 w-full rounded-xl border border-white/10 bg-white/[0.04] px-3 text-[15px] text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-[var(--studio-gold)]/60"
        />
        <input ref={fileInput} type="file" accept={ACCEPT} multiple hidden aria-label="Choose screenshots or a report" onChange={(e) => e.target.files && p.on.addFiles(e.target.files)} />
        <div className="flex gap-2">
          {hasFiles ? (
            <>
              <button type="button" onClick={() => fileInput.current?.click()} disabled={sending} className={QUIET_BUTTON}>Add more</button>
              <button type="button" onClick={p.on.submit} disabled={sending} className={cn(GOLD_BUTTON, "flex-1")}>{sending ? COACH_COPY.uploading : p.failedSend ? "Try again" : "Check my ads"}</button>
            </>
          ) : (
            <button type="button" onClick={() => fileInput.current?.click()} className={cn(GOLD_BUTTON, "w-full")}><ImagePlus aria-hidden className="size-5" />Add screenshots</button>
          )}
        </div>
        <p className="text-center text-xs text-muted-foreground">{COACH_COPY.limitsHint}</p>
      </div>
    </div>
  );
}
