"use client";
import { useEffect, useId, useRef, useState } from "react";
import { Loader2, Mic, Send, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useSpeechInput } from "@/hooks/use-speech-input";
import { askEditChat } from "@/lib/ads/edit-chat-client";
import { EDIT_CHAT_MAX_CHARS } from "@/lib/ads/edit-chat";
import type { AdEditPatch } from "@/lib/ads/edit-contract";
import { SPEECH_PRIVACY_LINE } from "@/lib/speech-input";

const CHIP = "rounded-full border bg-background px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60";

/**
 * Change an ad by typing (or saying) one sentence. The server turns it into a proposed edit; this box only passes the
 * proposal up with `onProposal` (the panel shows it and the customer confirms). It never applies anything itself.
 * On a refusal the sentence stays in the box so it can be fixed; on a proposal the box clears.
 */
export function EditChatBox({
  adId,
  current,
  disabled,
  onProposal,
}: {
  adId: string;
  current: { headline: string; body: string | null; cta: string | null; layout: string };
  disabled?: boolean;
  onProposal: (patch: AdEditPatch, summary: string) => void;
}) {
  const id = useId();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  // Interim words stream into the box, the final words replace them.
  const speech = useSpeechInput((said) => {
    setText(said.slice(0, EDIT_CHAT_MAX_CHARS));
    setError(null);
    setSent(false);
  });
  const { stop: stopSpeech } = speech;
  useEffect(() => () => abortRef.current?.abort(), []);

  const locked = Boolean(disabled);
  const trimmed = text.trim();
  const canSend = !locked && !busy && !speech.listening && trimmed.length > 0;
  const examples = ["Make it dark with a blue accent", current.cta ? "Remove the button text" : "Hide the logo", "Make the headline say …"];
  const shownError = error ?? speech.error;

  async function submit() {
    if (!canSend) return;
    stopSpeech();
    abortRef.current?.abort();
    const ctl = new AbortController();
    abortRef.current = ctl;
    setBusy(true);
    setError(null);
    setSent(false);
    let reply: Awaited<ReturnType<typeof askEditChat>>;
    try {
      reply = await askEditChat(adId, trimmed, ctl.signal);
    } catch {
      return; // unmounted or replaced: nothing to show
    }
    if (ctl.signal.aborted) return;
    setBusy(false);
    if (reply.ok) {
      setText("");
      setSent(true);
      onProposal(reply.patch, reply.summary);
    } else {
      setError(reply.message); // the sentence stays so it can be fixed
    }
  }

  const label = speech.listening ? "Stop voice typing" : "Start voice typing";
  return (
    <form
      className="space-y-2 rounded-xl border bg-muted/30 p-3"
      aria-busy={busy}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Label htmlFor={`${id}-msg`} className="text-sm font-medium">Tell me what to change</Label>
      <Textarea
        id={`${id}-msg`}
        ref={inputRef}
        value={text}
        rows={2}
        maxLength={EDIT_CHAT_MAX_CHARS}
        disabled={locked || busy}
        placeholder={speech.listening ? "Listening… say what you'd like to change" : 'e.g. "make it dark with a blue accent"'}
        enterKeyHint="send"
        autoComplete="off"
        aria-describedby={[`${id}-hint`, shownError ? `${id}-err` : null, speech.supported ? `${id}-privacy` : null].filter(Boolean).join(" ")}
        aria-invalid={shownError ? true : undefined}
        className="min-h-[4rem] resize-none"
        onChange={(e) => {
          if (speech.listening) stopSpeech();
          speech.clearError();
          setText(e.target.value);
          setError(null);
          setSent(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void submit();
          }
        }}
      />
      {!trimmed && !busy && !locked && (
        <div className="flex flex-wrap gap-1.5" aria-label="Examples">
          {examples.map((ex) => (
            <button key={ex} type="button" className={CHIP} onClick={() => { setText(ex.endsWith("…") ? ex.slice(0, -1) : ex); setError(null); inputRef.current?.focus(); }}>
              {ex}
            </button>
          ))}
        </div>
      )}
      <div className="flex items-center justify-between gap-2">
        <p id={`${id}-hint`} className="min-w-0 text-xs text-muted-foreground">
          {speech.listening ? (
            <span role="status" className="font-medium text-destructive">Listening… tap the mic to stop</span>
          ) : busy ? (
            <span role="status" className="inline-flex items-center gap-1.5"><Loader2 className="size-3 animate-spin" aria-hidden /> Working on it…</span>
          ) : trimmed.length > EDIT_CHAT_MAX_CHARS - 100 ? (
            <span className="tabular-nums">{trimmed.length} / {EDIT_CHAT_MAX_CHARS}</span>
          ) : (
            "Nothing changes until you confirm."
          )}
        </p>
        <div className="flex shrink-0 items-center gap-2">
          {speech.supported && (
            <Button
              type="button"
              variant={speech.listening ? "destructive" : "outline"}
              className="size-11 rounded-full sm:size-9"
              disabled={locked || busy}
              aria-label={label}
              aria-pressed={speech.listening}
              title={label}
              onClick={() => speech.toggle(text)}
            >
              {speech.listening ? <Square aria-hidden className="fill-current" /> : <Mic aria-hidden />}
            </Button>
          )}
          <Button type="submit" className="h-11 px-5 sm:h-9 sm:px-4" disabled={!canSend} aria-label="Send">
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}
            <span>Send</span>
          </Button>
        </div>
      </div>
      {shownError && <p id={`${id}-err`} role="alert" className="text-xs text-destructive">{shownError}</p>}
      <span className="sr-only" role="status">{sent ? "Change ready. Review it, then confirm." : ""}</span>
      {speech.supported && <p id={`${id}-privacy`} className="text-xs text-muted-foreground">{SPEECH_PRIVACY_LINE}</p>}
    </form>
  );
}
