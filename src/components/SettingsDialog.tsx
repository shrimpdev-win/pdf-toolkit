import { useEffect, useId, useRef, useState } from 'react';
import { getAppInfo, getExplorerMenuStatus, setExplorerMenuEnabled } from '../lib/backend';
import { clearManualTheme, readManualTheme, systemTheme } from '../lib/theme';
import { getLocalePref, L, localeNames, setLocalePref, type LocalePref } from '../i18n';
import type { ExplorerMenuStatus, ThemeMode } from '../types/pdf';
import { BrandMark, Icon, type IconName } from './Icons';
import type { UI } from './shared';

type ThemePref = ThemeMode | 'system';

function Choices<T extends string>({ name, legend, options, value, onChange }: {
  name: string; legend: string; options: [T, string, IconName?][]; value: T; onChange: (value: T) => void;
}) {
  return (
    <fieldset className="set-row">
      <legend>{legend}</legend>
      <div className="seg wide">
        {options.map(([id, label, icon]) => (
          <label key={id} className={value === id ? 'on' : ''} lang={id === 'ko' || id === 'en' ? id : undefined}>
            <input type="radio" name={name} value={id} checked={value === id} onChange={() => onChange(id)} />
            {icon && <Icon name={icon} size={16} />}{label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** The switch always shows what the registry says, not what was clicked last. */
function ExplorerMenu({ preview }: { preview: boolean }) {
  const [status, setStatus] = useState<ExplorerMenuStatus | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const alive = useRef(true);
  const labelId = useId(), hintId = useId();
  async function load(request: Promise<ExplorerMenuStatus>) {
    setBusy(true); setError('');
    try {
      const next = await request;
      if (alive.current) setStatus(next);
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : String(e));
    } finally { if (alive.current) setBusy(false); }
  }
  useEffect(() => {
    alive.current = true;
    void load(getExplorerMenuStatus());
    return () => { alive.current = false; };
  }, []);
  const on = !!status?.enabled;
  return (
    <section className="set-row explorer">
      <div>
        <b id={labelId}>{L({ ko: 'Windows 탐색기 우클릭 메뉴', en: 'Windows Explorer right-click menu' })}</b>
        <p id={hintId} className="hint">{L({ ko: 'PDF 파일에서 우클릭해 바로 용량 줄이기(글자 유지) 또는 앱 열기', en: 'Right-click a PDF to reduce its size (keeping text) or open it in this app' })}</p>
        <p className="hint">{L({ ko: 'Windows 11에서는 "추가 옵션 표시" 안에 나타납니다.', en: 'On Windows 11 it appears under "Show more options".' })}</p>
        {preview && <p className="hint">{L({ ko: '브라우저 미리보기에서는 실제 메뉴가 바뀌지 않습니다.', en: 'In the browser preview the real menu is not changed.' })}</p>}
        {status?.needsRepair && (
          <p className="callout warn"><Icon name="warn" size={18} /><span>{L({ ko: '앱 위치가 바뀌어 다시 연결해야 합니다.', en: 'The app has moved and needs to be linked again.' })}</span>
            <button className="btn sm" disabled={busy} onClick={() => load(setExplorerMenuEnabled(true))}>{L({ ko: '고치기', en: 'Repair' })}</button></p>
        )}
        {error && <p className="field-message err" role="alert">{error}</p>}
      </div>
      <button type="button" role="switch" className="switch" aria-checked={on} aria-labelledby={labelId} aria-describedby={hintId} disabled={busy || !status}
        onClick={() => load(setExplorerMenuEnabled(!on))}><i /></button>
    </section>
  );
}

export function SettingsDialog({ state, actions }: UI) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [localePref, setLocale] = useState<LocalePref>(getLocalePref);
  const [themePref, setTheme] = useState<ThemePref>(() => readManualTheme() ?? 'system');
  const [version, setVersion] = useState('0.4.0');
  const close = () => actions.setSettingsOpen(false);

  useEffect(() => {
    const node = ref.current!;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // showModal() keeps Tab inside the dialog and makes the rest of the page inert.
    if (!node.open) node.showModal();
    node.querySelector<HTMLInputElement>('input[name="settings-locale"]:checked')?.focus();
    return () => { node.close(); opener?.focus(); };
  }, []);
  useEffect(() => {
    let alive = true;
    getAppInfo().then(info => { if (alive && info?.version) setVersion(info.version); }, () => {});
    return () => { alive = false; };
  }, []);

  function chooseTheme(next: ThemePref) {
    setTheme(next);
    // setTheme persists a manual choice, so clear it afterwards to keep following the OS.
    actions.setTheme(next === 'system' ? systemTheme() : next);
    if (next === 'system') clearManualTheme();
  }
  const system = L({ ko: '시스템', en: 'System' });
  return (
    <dialog ref={ref} className="modal-bg" aria-labelledby={titleId} aria-modal="true"
      onCancel={e => { e.preventDefault(); close(); }} onClick={e => { if (e.target === e.currentTarget) close(); }}>
      <div className="settings-box">
        <header className="between">
          <h2 id={titleId}>{L({ ko: '설정', en: 'Settings' })}</h2>
          <button className="btn" title="Esc" onClick={close}>{L({ ko: '닫기', en: 'Close' })}</button>
        </header>
        <Choices name="settings-locale" legend={L({ ko: '언어', en: 'Language' })} value={localePref}
          options={[['system', system], ['ko', localeNames.ko], ['en', localeNames.en]]} onChange={next => { setLocale(next); setLocalePref(next); }} />
        <Choices name="settings-theme" legend={L({ ko: '테마', en: 'Theme' })} value={themePref} onChange={chooseTheme}
          options={[['system', system, 'system'], ['light', L({ ko: '라이트', en: 'Light' }), 'sun'], ['dark', L({ ko: '다크', en: 'Dark' }), 'moon']]} />
        <ExplorerMenu preview={!state.isTauriRuntime} />
        <footer className="settings-about">
          <BrandMark size={36} />
          <span><b className="num">PDF Toolkit v{version}</b><br />
            <span className="hint">{L({ ko: '100% 오프라인으로 동작합니다. 파일은 이 PC를 벗어나지 않습니다.', en: 'Works 100% offline. Files never leave this PC.' })}</span></span>
        </footer>
      </div>
    </dialog>
  );
}
