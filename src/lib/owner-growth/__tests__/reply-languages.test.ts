import { describe, expect, it } from 'vitest';
import { DICTATION_LOCALES, REPLY_LANGUAGES, dictationError, finalDictation, isReplyLanguage } from '../reply-languages';

it('keeps the same six reply and dictation languages without exposing locale tags as preferences', () => {
  expect(REPLY_LANGUAGES).toEqual({
    en: 'English', es: 'Spanish', fr: 'French', de: 'German', it: 'Italian', pt: 'Portuguese',
  });
  expect(Object.keys(DICTATION_LOCALES)).toEqual(Object.keys(REPLY_LANGUAGES));
  for (const [code, locale] of Object.entries(DICTATION_LOCALES)) {
    expect(isReplyLanguage(code)).toBe(true);
    expect(locale).toMatch(new RegExp(`^${code}-[A-Z]{2}$`));
    expect(isReplyLanguage(locale)).toBe(false);
  }
});

it('rejects unsupported codes, inherited keys and non-string preferences', () => {
  for (const value of ['ja', 'EN', ' en', '', 'toString', 'constructor', '__proto__', null, ['de'], 1]) {
    expect(isReplyLanguage(value)).toBe(false);
  }
});

describe('one dictation for the editable question', () => {
  const result = (transcript: string, isFinal = true) => ({
    isFinal, length: 2, 0: { transcript }, 1: { transcript: 'less likely' },
  });

  it('returns only the top final text in order and preserves punctuation and accents', () => {
    expect(finalDictation([result('  ¿Cuánto '), result(' cuesta el plan? ')])).toBe('¿Cuánto cuesta el plan?');
  });

  it('never inserts silence, missing words or interim guesses', () => {
    expect(finalDictation([])).toBe('');
    expect(finalDictation([{ isFinal: true, length: 0 }])).toBe('');
    expect(finalDictation([result('  ')])).toBe('');
    expect(finalDictation([result('How'), result('much', false)])).toBe('');
  });

  it('explains permission errors and always offers typing without echoing engine details', () => {
    for (const code of ['not-allowed', 'NotAllowedError', 'SecurityError']) {
      expect(dictationError(code)).toMatch(/allow microphone access.*type/i);
    }
    for (const code of ['service-not-allowed', 'network', 'no-speech', 'language-not-supported', 'audio-capture', 'private detail']) {
      expect(dictationError(code)).toContain('type your question');
      expect(dictationError(code)).not.toContain(code);
    }
  });
});
