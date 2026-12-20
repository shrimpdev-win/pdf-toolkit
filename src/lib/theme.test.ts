import { afterEach, expect, it, vi } from 'vitest';

const observedTheme = vi.hoisted(() => vi.fn());
vi.mock('react-dom/client', () => ({
  createRoot() {
    observedTheme(document.documentElement.dataset.theme);
    return { render: vi.fn() };
  },
}));
vi.mock('../App', () => ({ default: () => null }));

afterEach(() => {
  document.body.replaceChildren();
  delete document.documentElement.dataset.theme;
  localStorage.clear();
  vi.unstubAllGlobals();
  observedTheme.mockClear();
});

it.each([
  { saved: null, systemDark: true, expected: 'dark' },
  { saved: 'dark', systemDark: false, expected: 'dark' },
  { saved: 'light', systemDark: true, expected: 'light' },
])('sets $expected before creating the React root (saved=$saved, systemDark=$systemDark)', async ({ saved, systemDark, expected }) => {
  vi.resetModules();
  document.documentElement.dataset.theme = 'light';
  document.body.innerHTML = '<div id="root"></div>';
  vi.stubGlobal('matchMedia', () => ({ matches: systemDark }));
  if (saved !== null) localStorage.setItem('pdf-toolkit-theme', saved);
  await import('../main');
  expect(observedTheme).toHaveBeenCalledWith(expected);
  expect(localStorage.getItem('pdf-toolkit-theme')).toBe(saved);
});

it('clearManualTheme forgets the saved choice so the OS scheme wins again', async () => {
  const { clearManualTheme, initialTheme, readManualTheme, saveManualTheme } = await import('./theme');
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  saveManualTheme('light');
  expect(readManualTheme()).toBe('light');
  expect(initialTheme()).toBe('light');
  clearManualTheme();
  expect(readManualTheme()).toBeNull();
  expect(localStorage.getItem('pdf-toolkit-theme')).toBeNull();
  expect(initialTheme()).toBe('dark');
});
