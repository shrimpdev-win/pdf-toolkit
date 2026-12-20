/// <reference types="vite/client" />
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { initialTheme } from './lib/theme';
import { syncNativeLocale } from './lib/backend';
import { getLocale, initLocale, L, onLocaleChange, type Locale } from './i18n';
import './styles/app.css';

initLocale();

/** Tell the native side which language to use (window title, native errors). Never breaks the UI. */
function syncLocale(locale: Locale) {
  try {
    void Promise.resolve(syncNativeLocale(locale)).catch(() => {});
  } catch {
    /* Native locale sync is best-effort. */
  }
}
syncLocale(getLocale());
onLocaleChange(syncLocale);

const root = document.getElementById('root');
if (!root) throw new Error(L({ ko: '앱을 표시할 요소를 찾지 못했습니다.', en: 'Could not find the element to render the app into.' }));
document.documentElement.dataset.theme = initialTheme();
createRoot(root).render(<StrictMode><App /></StrictMode>);
