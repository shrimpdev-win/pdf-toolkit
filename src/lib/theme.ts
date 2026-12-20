import type { ThemeMode } from '../types/pdf';

export const darkThemeQuery = '(prefers-color-scheme: dark)';
const themeKey = 'pdf-toolkit-theme';

export function readManualTheme(): ThemeMode | null {
  try {
    const theme = localStorage.getItem(themeKey);
    return theme === 'dark' || theme === 'light' ? theme : null;
  } catch { return null; }
}

export function initialTheme(): ThemeMode {
  return readManualTheme() ?? systemTheme();
}

export function saveManualTheme(theme: ThemeMode) {
  try { localStorage.setItem(themeKey, theme); } catch { /* Storage is optional. */ }
}

/** Forget the manual choice so the app follows the OS colour scheme again. */
export function clearManualTheme() {
  try { localStorage.removeItem(themeKey); } catch { /* Storage is optional. */ }
}

export function systemTheme(): ThemeMode {
  return window.matchMedia?.(darkThemeQuery).matches ? 'dark' : 'light';
}
