import { afterEach, describe, expect, it } from 'vitest';
import { L, getLocale, onLocaleChange, readLocalePref, setLocalePref } from '.';

describe('i18n core', () => {
  afterEach(() => setLocalePref('ko'));

  it('resolves the active language and fills placeholders', () => {
    setLocalePref('ko');
    expect(L({ ko: '{n}쪽', en: '{n} pages' }, { n: 3 })).toBe('3쪽');
    setLocalePref('en');
    expect(L({ ko: '{n}쪽', en: '{n} pages' }, { n: 3 })).toBe('3 pages');
    expect(L({ ko: '{a}', en: '{a} {missing}' }, { a: 'x' })).toBe('x {missing}');
  });

  it('persists the preference, updates <html lang> and notifies listeners', () => {
    const seen: string[] = [];
    const stop = onLocaleChange((l) => seen.push(l));
    setLocalePref('en');
    expect(readLocalePref()).toBe('en');
    expect(getLocale()).toBe('en');
    expect(document.documentElement.lang).toBe('en');
    stop();
    setLocalePref('ko');
    expect(seen).toEqual(['en']);
  });
});
