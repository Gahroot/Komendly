"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Check, Loader2, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { RATIO_LABELS } from "@/lib/ads/run-labels";
import type { SaveItem } from "@/lib/ads/save-pack";
import { cn } from "@/lib/utils";

const never = () => () => undefined;
const useUa = () => useSyncExternalStore(never, () => navigator.userAgent, () => "");
/** Pictures handed to the phone at once. More than this and some phones refuse the whole lot. */
const PER_SAVE = 10;

function canShareFiles(): boolean {
  try {
    return typeof navigator.canShare === "function" && navigator.canShare({ files: [new File(["x"], "ad.png", { type: "image/png" })] });
  } catch {
    return false;
  }
}

const isAndroid = (ua: string) => /Android/i.test(ua);

export type SaveMethod = "share" | "said_so";

/** Tells the server the save screen was opened, or that the pictures were saved. Never blocks anything. */
function postSaveNote(runId: string, body: Record<string, unknown>): void {
  void fetch(`/api/ads/runs/${runId}/save-pictures`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), keepalive: true }).catch(() => undefined);
}

/**
 * Save ads on a phone without a ZIP. Pictures load first, so one tap opens the phone's own save sheet (a slow tap is refused by
 * iPhones). Where the browser can't do that, press and hold works: the real pictures are on the page.
 */
export function SaveScreen({ items, runId, adId, startRatio, onSaved }: { items: SaveItem[]; runId: string; adId?: string; startRatio?: string; onSaved: (method: SaveMethod) => void }) {
  const ua = useUa();
  const share = useSyncExternalStore(never, canShareFiles, () => false);
  const mine = useMemo(() => (adId ? items.filter((i) => i.adId === adId) : items), [items, adId]);
  const ratios = useMemo(() => ["4:5", "1:1", "9:16"].filter((r) => mine.some((i) => i.ratio === r)), [mine]);
  const [ratio, setRatio] = useState(startRatio && mine.some((i) => i.ratio === startRatio) ? startRatio : (ratios[0] ?? "4:5"));
  const shown = useMemo(() => mine.filter((i) => i.ratio === ratio), [mine, ratio]);
  const [files, setFiles] = useState<Record<string, File>>({});
  const [failed, setFailed] = useState(false);
  const [batch, setBatch] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const [retryGen, setRetryGen] = useState(0);
  const opened = useRef(false);

  useEffect(() => {
    if (!ua || opened.current) return;
    opened.current = true;
    postSaveNote(runId, { event: "opened", canShare: share });
  }, [ua, share, runId]);

  // Load the pictures of the size on screen, a few at a time, so the save tap has them in hand.
  useEffect(() => {
    if (!share) return;
    const stop = new AbortController();
    const queue = shown.filter((i) => !files[i.id]);
    const work = async () => {
      for (let i = queue.shift(); i; i = queue.shift()) {
        const res = await fetch(i.src, { signal: stop.signal });
        if (!res.ok) throw new Error("picture");
        const blob = await res.blob();
        const file = new File([blob], i.name, { type: blob.type || "image/png" });
        if (!stop.signal.aborted) setFiles((f) => ({ ...f, [i.id]: file }));
      }
    };
    void Promise.all([work(), work(), work()]).catch(() => { if (!stop.signal.aborted) { stop.abort(); setFailed(true); } });
    return () => stop.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `files` only skips what is already loaded
  }, [share, shown, retryGen]);

  const ready = shown.filter((i) => files[i.id]).length;
  const groups = Math.max(1, Math.ceil(shown.length / PER_SAVE));
  const now = shown.slice(batch * PER_SAVE, (batch + 1) * PER_SAVE);
  const loaded = now.length > 0 && now.every((i) => files[i.id]);
  const shareOn = share && !failed;

  const save = async () => {
    setNote(null);
    try {
      await navigator.share({ files: now.map((i) => files[i.id]!) });
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return setNote("Nothing was saved. Tap the button to try again.");
      setFailed(true);
      return;
    }
    if (batch + 1 < groups) {
      setBatch(batch + 1);
      return setNote("Saved. Tap again for the next pictures.");
    }
    postSaveNote(runId, { event: "saved", method: "share", files: shown.length });
    onSaved("share");
  };
  const saidSo = () => {
    postSaveNote(runId, { event: "saved", method: "said_so" });
    onSaved("said_so");
  };

  if (shown.length === 0) return <p className="text-sm text-muted-foreground">There are no pictures to save here yet.</p>;
  const one = shown.length === 1;
  return (
    <div className="space-y-4" data-testid="save-screen" data-share={shareOn}>
      {ratios.length > 1 && (
        <div role="group" aria-label="Picture size" className="grid auto-cols-fr grid-flow-col gap-1 rounded-xl border p-1">
          {ratios.map((r) => (
            <button key={r} type="button" aria-pressed={r === ratio} onClick={() => { setRatio(r); setBatch(0); setFailed(false); setNote(null); }} className={cn("min-h-11 rounded-lg px-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring", r === ratio ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>{RATIO_LABELS[r] ?? r}</button>
          ))}
        </div>
      )}
      {shareOn ? (
        <div className="space-y-2">
          <Button type="button" size="lg" className="h-12 w-full text-base" disabled={!loaded} onClick={() => void save()} data-testid="save-share">
            {loaded ? <Smartphone aria-hidden /> : <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />}
            {loaded ? (one ? "Save this picture" : groups > 1 ? `Save pictures ${batch * PER_SAVE + 1} to ${batch * PER_SAVE + now.length}` : `Save all ${shown.length} pictures`) : `Getting your pictures (${ready} of ${shown.length})`}
          </Button>
          <p className="text-sm text-muted-foreground">Then pick <span className="font-medium text-foreground">{isAndroid(ua) ? "Photos" : one ? "Save Image" : `Save ${now.length} Images`}</span>. They go to your camera roll.</p>
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-sm">Press and hold a picture below, then tap <span className="font-medium">{isAndroid(ua) ? "Download image" : "Save to Photos"}</span>.</p>
          {share && failed && (
            <Button type="button" variant="outline" size="sm" onClick={() => { setFailed(false); setRetryGen((g) => g + 1); }}>Try saving all at once again</Button>
          )}
        </div>
      )}
      {note && <p role="status" className="text-sm font-medium">{note}</p>}
      <ul className={cn("grid gap-3", one ? "grid-cols-1" : "grid-cols-2")} aria-label="Your pictures">
        {shown.map((i) => (
          <li key={i.id}>
            {/* eslint-disable-next-line @next/next/no-img-element -- the real file, so press and hold saves the ad itself */}
            <img src={i.src} alt={i.headline} width={i.width} height={i.height} loading="lazy" className="h-auto w-full rounded-xl border bg-muted" style={{ WebkitTouchCallout: "default", WebkitUserSelect: "auto" }} />
          </li>
        ))}
      </ul>
      {!shareOn && <Button type="button" variant="outline" className="h-auto min-h-11 w-full" onClick={saidSo} data-testid="save-done"><Check aria-hidden /> I&apos;ve saved {one ? "it" : "them"}</Button>}
    </div>
  );
}
