type SpeechResultsLike = ArrayLike<({
  readonly isFinal: boolean;
} & ArrayLike<{ transcript: string } | undefined>) | undefined>;

export const REPLY_LANGUAGES = {
  en: 'English',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  it: 'Italian',
  pt: 'Portuguese',
} as const;

export type ReplyLanguage = keyof typeof REPLY_LANGUAGES;

export function isReplyLanguage(value: unknown): value is ReplyLanguage {
  return typeof value === 'string' && Object.hasOwn(REPLY_LANGUAGES, value);
}

// Region defaults are for the speech engine only, not the reply preference.
export const DICTATION_LOCALES = {
  en: 'en-US', es: 'es-ES', fr: 'fr-FR', de: 'de-DE', it: 'it-IT', pt: 'pt-BR',
} as const satisfies Record<ReplyLanguage, string>;

/** A single utterance, never partial hypotheses or lower-ranked alternatives. */
export function finalDictation(results: SpeechResultsLike): string {
  const parts: string[] = [];
  for (let i = 0; i < results.length; i++) {
    const result = results[i];
    if (!result?.isFinal) return '';
    const text = result[0]?.transcript.trim();
    if (text) parts.push(text);
  }
  return parts.join(' ');
}

export function dictationError(code?: string): string {
  switch (code) {
    case 'not-allowed':
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Allow microphone access in your browser settings, or type your question.';
    case 'service-not-allowed':
      return 'Your browser blocked speech recognition. Check your settings or type your question.';
    case 'audio-capture':
      return 'Check that your microphone is connected and available, or type your question.';
    case 'language-not-supported':
      return 'Your browser can’t dictate in this language. You can still type your question.';
    case 'network':
      return 'Your browser couldn’t reach its speech service. Try again or type your question.';
    case 'no-speech':
      return 'No speech detected. Try again or type your question.';
    default:
      return 'Dictation stopped. Try again or type your question.';
  }
}
