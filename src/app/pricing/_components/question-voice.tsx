'use client';

import { useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Mic, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getSpeechCtor, SPEECH_MAX_MS, type SpeechCtor, type SpeechRecognitionLike } from '@/lib/speech-input';
import {
  DICTATION_LOCALES, REPLY_LANGUAGES, dictationError, finalDictation, isReplyLanguage, type ReplyLanguage,
} from '@/lib/owner-growth/reply-languages';

const subscribeNever = () => () => undefined;

export function QuestionVoice({ language, onLanguage, onTranscript, disabled }: {
  language: string;
  onLanguage: (lang: string) => void;
  onTranscript: (text: string) => void;
  disabled: boolean;
}) {
  const selected = isReplyLanguage(language) ? language : 'en';
  const Recognition = useSyncExternalStore(subscribeNever, getSpeechCtor, () => null);

  return (
    <div className="flex flex-wrap items-end gap-x-3 gap-y-2 text-sm">
      <label className="grid min-w-0 gap-2 font-medium">
        Preferred reply language
        <select
          value={selected}
          disabled={disabled}
          onChange={event => onLanguage(event.currentTarget.value)}
          className="min-h-11 min-w-0 rounded-lg border border-muted-foreground bg-background px-3 py-2 text-base font-normal text-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary disabled:opacity-50 md:text-sm"
        >
          {Object.entries(REPLY_LANGUAGES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
        </select>
      </label>
      {Recognition ? (
        <Dictation key={`${selected}:${disabled}`} Recognition={Recognition} language={selected} disabled={disabled} onTranscript={onTranscript} />
      ) : (
        <p className="basis-full text-muted-foreground">Dictation isn’t available in this browser. Type your question instead.</p>
      )}
    </div>
  );
}

// A language change or pending submission unmounts the old session, discarding late results.
function Dictation({ Recognition, language, disabled, onTranscript }: {
  Recognition: SpeechCtor;
  language: ReplyLanguage;
  disabled: boolean;
  onTranscript: (text: string) => void;
}) {
  const hintId = useId();
  const [phase, setPhase] = useState<'idle' | 'starting' | 'listening' | 'finishing'>('idle');
  const [message, setMessage] = useState('');
  const active = useRef<SpeechRecognitionLike | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const deliver = useRef(onTranscript);
  useLayoutEffect(() => { deliver.current = onTranscript; }, [onTranscript]);

  function dispose() {
    window.clearTimeout(timer.current);
    const rec = active.current;
    if (!rec) return;
    active.current = null;
    rec.onstart = rec.onresult = rec.onerror = rec.onend = null;
    try { rec.abort(); } catch { /* Already ended. */ }
  }

  useLayoutEffect(() => () => dispose(), []);

  function finish(status: string) {
    dispose();
    setPhase('idle');
    setMessage(status);
  }

  function toggle() {
    if (disabled) return;
    try {
      if (active.current) {
        if (phase !== 'listening') return finish('Dictation canceled.');
        setPhase('finishing');
        setMessage('Turning speech into text…');
        // stop() still allows the final result through. Bound the wait for a stalled service.
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => finish(dictationError()), 5000);
        active.current.stop();
        return;
      }

      const rec = new Recognition();
      active.current = rec;
      rec.lang = DICTATION_LOCALES[language];
      rec.continuous = false;
      rec.interimResults = false;
      rec.onstart = () => {
        if (active.current !== rec) return;
        setPhase('listening');
        setMessage(`Listening in ${REPLY_LANGUAGES[language]}…`);
      };
      rec.onresult = event => {
        if (active.current !== rec) return;
        const text = finalDictation(event.results);
        if (!text) return;
        finish('Review and edit your question before sending.');
        deliver.current(text);
      };
      rec.onerror = event => {
        if (active.current === rec) finish(dictationError(event.error));
      };
      rec.onend = () => {
        if (active.current === rec) finish(dictationError('no-speech'));
      };
      setPhase('starting');
      setMessage('Allow microphone access if prompted.');
      timer.current = window.setTimeout(() => finish(dictationError()), SPEECH_MAX_MS);
      rec.start();
    } catch (error) {
      finish(dictationError(error instanceof Error ? error.name : undefined));
    }
  }

  return (
    <>
      <Button
        type="button" variant="outline" disabled={disabled} onClick={toggle} aria-describedby={hintId}
        className="h-auto min-h-11 max-w-full shrink whitespace-normal border-muted-foreground text-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary motion-reduce:transition-none"
      >
        {phase === 'idle' ? <Mic aria-hidden /> : <Square aria-hidden />}
        {phase === 'idle' ? `Dictate in ${REPLY_LANGUAGES[language]}` : phase === 'listening' ? 'Stop dictation' : 'Cancel dictation'}
      </Button>
      <div className="basis-full">
        <p id={hintId} className="text-muted-foreground">When you dictate, your browser may send audio to its speech provider. You can edit the text before sending.</p>
        <p role="status" className="font-medium">{message}</p>
      </div>
    </>
  );
}
