/**
 * PDF 툴킷 i18n core — the one contract every UI module builds on.
 *
 * Rules
 *  - Write user-facing text inline as a message object: L({ ko: '…', en: '…' }).
 *    Adding a locale to `Locale` makes TypeScript flag every untranslated message.
 *  - Placeholders use {name}: L({ ko: '{n}쪽', en: '{n} pages' }, { n }).
 *  - Never call L() at module scope. Keep Msg objects in module constants and
 *    resolve them at render/call time so a language switch takes effect.
 *  - React components that are memo()'d or rendered outside <App> must call
 *    useLocale() so they re-render when the language changes.
 */
import { useSyncExternalStore } from 'react';

export const locales = ['ko', 'en'] as const;
export type Locale = (typeof locales)[number];
export type LocalePref = Locale | 'system';
export type Msg = Record<Locale, string>;
export type MsgParams = Record<string, string | number>;

/** Display names, always shown in their own language. */
export const localeNames: Record<Locale, string> = { ko: '한국어', en: 'English' };
/** BCP-47 tags for Intl / localeCompare. */
export const localeTags: Record<Locale, string> = { ko: 'ko-KR', en: 'en-US' };

const prefKey = 'pdf-toolkit-locale';
const listeners = new Set<(locale: Locale) => void>();

export function systemLocale(): Locale {
  const langs = typeof navigator === 'undefined' ? [] : [...(navigator.languages ?? []), navigator.language];
  return langs.some((l) => /^ko\b/i.test(l ?? '')) ? 'ko' : langs.length ? 'en' : 'ko';
}

export function readLocalePref(): LocalePref {
  try {
    const v = localStorage.getItem(prefKey);
    return v === 'system' || (locales as readonly string[]).includes(v ?? '') ? (v as LocalePref) : 'system';
  } catch {
    return 'system';
  }
}

const resolve = (pref: LocalePref): Locale => (pref === 'system' ? systemLocale() : pref);

let pref: LocalePref = readLocalePref();
let current: Locale = resolve(pref);

function apply(next: Locale) {
  const changed = next !== current;
  current = next;
  if (typeof document !== 'undefined') document.documentElement.lang = next;
  if (changed) listeners.forEach((fn) => fn(next));
}

export const getLocale = (): Locale => current;
export const getLocalePref = (): LocalePref => pref;
export const getLocaleTag = (): string => localeTags[current];

/** Persist the user's choice ('system' follows the OS language) and switch immediately. */
export function setLocalePref(next: LocalePref) {
  pref = next;
  try {
    localStorage.setItem(prefKey, next);
  } catch {
    /* Storage is optional. */
  }
  apply(resolve(next));
}

/** Subscribe to language changes. Returns an unsubscribe function. */
export function onLocaleChange(fn: (locale: Locale) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Resolve a message in the current language and fill {placeholders}. */
export function L(msg: Msg, params?: MsgParams): string {
  const text = msg[current] ?? msg.ko;
  return params ? text.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m)) : text;
}

/** Re-render on language change. Returns the active locale. */
export function useLocale(): Locale {
  return useSyncExternalStore(onLocaleChange, getLocale, getLocale);
}

/** Locale-aware number formatting (e.g. 1,234.5). */
export function fmtNumber(n: number, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(localeTags[current], options).format(n);
}

/** Initialise <html lang> on startup. */
export function initLocale() {
  apply(current);
  if (typeof document !== 'undefined') document.documentElement.lang = current;
}
