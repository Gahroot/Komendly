"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { normalizeRemixUrl } from "@/lib/studio/contracts";
import { toast } from "sonner";
import { ozzy } from "@/components/ozzy";
import { bigStartPrompt, STUDIO_BIG_STARTS } from "@/lib/studio/contracts";
import type { StudioAccountView } from "@/lib/studio/thread";
import { api } from "./api";
import { Composer } from "./composer";
import { OzzyPerch } from "./ozzy-perch";
import { StudioShell } from "./shell";
import type { SessionSummary } from "./types";
import { useUploads } from "./use-uploads";

/** sessionStorage handoff: the new chat page sends this once on mount. */
export const pendingKey = (id: string) => `studio-send:${id}`;

export function StudioHome({ sessions, account, initialPrompt, initialRemix = null, initialSource }: { sessions: SessionSummary[]; account: StudioAccountView; initialPrompt: string | null; initialRemix?: string | null; initialSource?: string }) {
  const router = useRouter();
  const [value, setValue] = useState("");
  // No saved brand yet: the tapped button waits for her website (one plain field), then starts.
  const [needSite, setNeedSite] = useState<string | null>(null);
  const [site, setSite] = useState("");
  const brandName = account.brand?.name?.trim() || account.brand?.site || null;
  const tapStart = (id: string) => {
    ozzy.emit({ type: "goal:select" });
    if (brandName) return void start(bigStartPrompt(id, brandName), [], id);
    setNeedSite(id);
  };
  const submitSite = () => {
    const u = normalizeRemixUrl(site);
    if (!u || !needSite) return toast.error("Type your website, like mybakery.com");
    void start(bigStartPrompt(needSite, u), [], needSite);
  };
  const [busy, setBusy] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const uploads = useUploads({ onError: (m) => toast.error(m) });
  const once = useRef(false);

  const start = async (content: string, uploadIds: string[], starter?: string, source?: string) => {
    setBusy(true);
    ozzy.emit({ type: "url:submit" });
    const r = await api<{ session: SessionSummary }>("/api/studio/sessions", { body: { prompt: content, starterId: starter, ...(source ? { source } : {}) } });
    if (!r.ok) {
      setBusy(false);
      setValue((v) => v || content);
      ozzy.emit({ type: "error", kind: "network" });
      return toast.error(r.error);
    }
    sessionStorage.setItem(pendingKey(r.data.session.id), JSON.stringify({ content, uploadIds }));
    router.replace(`/studio/${r.data.session.id}`);
  };

  useEffect(() => {
    ozzy.emit({ type: "page:landing" });
    if (initialRemix?.trim()) return;
    if (initialPrompt?.trim() && !once.current) {
      once.current = true;
      void start(initialPrompt.trim(), [], undefined, initialSource);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <StudioShell sessions={sessions} account={account} title="New video">
      <main className="studio-scroll flex flex-1 flex-col overflow-y-auto">
        <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center px-4 py-10">
          <p className="studio-rise text-center font-mono text-[11px] uppercase tracking-[0.2em] text-[var(--studio-gold)]">Ozzy Studio</p>
          <h2 className="studio-rise mt-3 text-balance text-center font-display text-4xl text-[oklch(0.97_0.03_80)] sm:text-5xl">What shall we make <em>today</em>?</h2>
          <p className="studio-rise mx-auto mt-3 max-w-md text-center text-[15px] text-[oklch(0.84_0.03_80)]">
            Promos, launch videos, motion graphics, or your own footage cut into an ad. Just tell Ozzy.
            {!account.paid && account.freeVideosLeft > 0 && <> Your first {account.freeVideosLeft === 1 ? "video is" : `${account.freeVideosLeft} videos are`} free.</>}
          </p>
          <div className="mt-8">
            <OzzyPerch line={busy ? "Opening a fresh scroll…" : "G'day! Pick one and I'll start."} size={72} />
            <ul className="mt-4 grid gap-3" aria-label="Pick a video to make">
              {STUDIO_BIG_STARTS.map((b) => (
                <li key={b.id}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => tapStart(b.id)}
                    className={`flex min-h-16 w-full flex-col items-start justify-center rounded-2xl border px-5 py-3 text-left disabled:opacity-60 ${needSite === b.id ? "border-[var(--studio-gold)] bg-white/10" : "border-white/15 bg-white/[0.06]"}`}
                  >
                    <span className="font-display text-xl text-[oklch(0.97_0.03_80)]">{b.label}</span>
                    <span className="text-[13px] text-[oklch(0.84_0.03_80)]">{b.hint}</span>
                  </button>
                </li>
              ))}
            </ul>
            {needSite && (
              <form className="mt-3 flex flex-col gap-2 sm:flex-row" onSubmit={(e) => { e.preventDefault(); submitSite(); }}>
                <label htmlFor="site-url" className="sr-only">Your website</label>
                <input
                  id="site-url"
                  type="text"
                  inputMode="url"
                  autoFocus
                  autoComplete="url"
                  value={site}
                  onChange={(e) => setSite(e.target.value)}
                  placeholder="Your website, like mybakery.com"
                  className="min-h-12 flex-1 rounded-xl bg-black/30 px-3 text-base text-[oklch(0.97_0.03_80)] placeholder:text-[oklch(0.7_0.03_290)] focus:outline-none focus:ring-2 focus:ring-[var(--studio-gold)]"
                />
                <button type="submit" disabled={busy || !site.trim()} className="min-h-12 rounded-xl bg-[var(--studio-gold)] px-5 text-base font-semibold text-[oklch(0.2_0.04_290)] disabled:opacity-50">{busy ? "Opening…" : "Make my video"}</button>
              </form>
            )}
          </div>
          <details className="mt-6 rounded-2xl border border-white/10 p-3" open={Boolean(initialRemix)}>
            <summary className="cursor-pointer text-sm text-[oklch(0.84_0.03_80)]">Something else? Describe it, add your clips, or copy an ad you like</summary>
            <div className="mt-3">
              <Composer
                hero
                value={value}
                onChange={setValue}
                onSubmit={() => void start(value, uploads.readyIds)}
                streaming={false}
                disabled={busy}
                chips={uploads.chips}
                onFiles={uploads.add}
                onRemoveChip={uploads.remove}
                uploading={uploads.busy}
                textareaRef={textareaRef}
              />
              <RemixCard initialUrl={initialRemix} account={account} />
            </div>
          </details>
          {sessions.length > 0 && (
            <section className="mt-10 md:hidden" aria-label="Recent chats">
              <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.18em] text-[oklch(0.72_0.04_290)]">Recent</p>
              <ul className="space-y-1">
                {sessions.slice(0, 5).map((s) => (
                  <li key={s.id}><a href={`/studio/${s.id}`} className="block truncate rounded-lg bg-white/5 px-3 py-2.5 text-sm text-[oklch(0.92_0.03_80)]">{s.title}</a></li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </main>
    </StudioShell>
  );
}

/** "Remix an ad": paste a link to any ad (or upload a screen recording / screenshot) and Ozzy makes your version. */
function RemixCard({ initialUrl, account }: { initialUrl: string | null; account: StudioAccountView }) {
  const router = useRouter();
  const [url, setUrl] = useState(initialUrl ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const upload = useUploads({ onError: (m) => setError(m) });
  const chip = upload.chips[0];

  const go = async (body: { url?: string; uploadId?: string }) => {
    setBusy(true);
    setError(null);
    ozzy.emit({ type: "url:submit" });
    const r = await api<{ url: string }>("/api/studio/remix", { body });
    if (!r.ok) {
      setBusy(false);
      ozzy.emit({ type: "error", kind: "network" });
      if (r.status === 402) return router.push("/pricing?utm_source=studio_remix");
      return setError(r.error);
    }
    router.replace(r.data.url);
  };

  const submitLink = () => {
    if (chip?.upload) return void go({ uploadId: chip.upload.id });
    const u = normalizeRemixUrl(url);
    if (!u) return setError("Paste a link to the ad (TikTok, Instagram, Facebook, X or any page with the ad).");
    void go({ url: u });
  };

  return (
    <section aria-labelledby="remix-title" className="mt-6 rounded-2xl border border-[var(--studio-gold)]/40 bg-white/[0.04] p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h3 id="remix-title" className="font-display text-xl text-[oklch(0.97_0.03_80)]">Remix an ad</h3>
        <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--studio-gold)]">Show Ozzy any ad. Get yours.</span>
      </div>
      <p className="mt-1 text-[13px] text-[oklch(0.84_0.03_80)]">
        Paste a link to an ad you love. Ozzy copies its hook, pacing and style, and rebuilds it for your brand.
        {!account.paid && account.freeVideosLeft > 0 && " Your first video is free."}
      </p>
      <form
        className="mt-3 flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          submitLink();
        }}
      >
        <label htmlFor="remix-url" className="sr-only">Link to the ad</label>
        <input
          id="remix-url"
          type="url"
          inputMode="url"
          value={chip ? chip.name : url}
          readOnly={Boolean(chip)}
          onChange={(e) => {
            setUrl(e.target.value);
            setError(null);
          }}
          placeholder="https://www.tiktok.com/@brand/video/…"
          className="min-h-11 flex-1 rounded-xl bg-black/30 px-3 text-sm text-[oklch(0.97_0.03_80)] placeholder:text-[oklch(0.7_0.03_290)] focus:outline-none focus:ring-2 focus:ring-[var(--studio-gold)]"
        />
        <input
          ref={fileRef}
          type="file"
          accept="video/mp4,video/quicktime,video/webm,image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) {
              if (chip) upload.remove(chip.localId);
              upload.add([f]);
            }
            e.target.value = "";
          }}
        />
        <button
          type="button"
          className="studio-chip !min-h-11 !px-3 !text-xs"
          onClick={() => (chip ? upload.remove(chip.localId) : fileRef.current?.click())}
          disabled={busy}
        >
          {chip ? (chip.status === "uploading" ? `Uploading ${Math.round(chip.progress * 100)}%` : "Remove file") : "Upload a recording"}
        </button>
        <button
          type="submit"
          disabled={busy || upload.busy || (!url.trim() && !chip?.upload)}
          className="min-h-11 rounded-xl bg-[var(--studio-gold)] px-4 text-sm font-semibold text-[oklch(0.2_0.04_290)] disabled:opacity-50"
        >
          {busy ? "Opening…" : "Remix it"}
        </button>
      </form>
      {(error ?? chip?.error) && <p role="alert" className="mt-2 text-[13px] text-[oklch(0.8_0.12_30)]">{error ?? chip?.error}</p>}
    </section>
  );
}
