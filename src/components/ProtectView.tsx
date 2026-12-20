import { useState } from 'react';
import { L } from '../i18n';
import type { PdfDoc } from '../types/pdf';
import { Icon } from './Icons';
import { formatMB, type UI } from './shared';
import type { ProtectSession } from './useProtect';

function UnlockField({ doc, protect }: { doc: PdfDoc; protect: ProtectSession }) {
  const [value, setValue] = useState('');
  const error = protect.errors.get(doc.id);
  return (
    <form className="unlock-field" onSubmit={e => { e.preventDefault(); void protect.tryUnlock([doc.id], value); }}>
      <input className={'inp' + (error ? ' invalid' : '')} type="password" autoComplete="off" value={value} aria-invalid={!!error}
        aria-label={L({ ko: '{name} 비밀번호', en: 'Password for {name}' }, { name: doc.name })}
        placeholder={L({ ko: '현재 비밀번호', en: 'Current password' })} onChange={e => setValue(e.target.value)} />
      <button className="btn" disabled={protect.checking}>{L({ ko: '확인', en: 'Check' })}</button>
      {error && <span className="field-message err" role="alert">{error}</span>}
    </form>
  );
}

function TryAll({ protect }: { protect: ProtectSession }) {
  const [value, setValue] = useState('');
  const waiting = protect.locked.filter(d => !protect.verified.has(d.id));
  if (protect.mode !== 'unlock' || waiting.length < 2) return null;
  return (
    <form className="try-all" onSubmit={e => { e.preventDefault(); void protect.tryUnlock(waiting.map(d => d.id), value); setValue(''); }}>
      <input className="inp" type="password" autoComplete="off" value={value} onChange={e => setValue(e.target.value)}
        aria-label={L({ ko: '모든 파일에 시도할 비밀번호', en: 'Password to try on every file' })}
        placeholder={L({ ko: '공통 비밀번호', en: 'Shared password' })} />
      <button className="btn" disabled={!value || protect.checking}>{L({ ko: '같은 비밀번호로 모두 시도', en: 'Try on all files' })}</button>
    </form>
  );
}

export function ProtectView({ ui, protect }: { ui: UI; protect: ProtectSession }) {
  const { state, actions } = ui;
  const targets = new Set(protect.targets.map(d => d.id));
  function status(doc: PdfDoc): [string, string] {
    if (doc.sourceType === 'image') return ['', L({ ko: '사진은 대상이 아님', en: 'Images are skipped' })];
    if (doc.status === 'corrupt') return ['err', L({ ko: '읽을 수 없음', en: 'Unreadable' })];
    const hasPassword = doc.status === 'locked' || doc.unlockSession !== undefined;
    if (protect.mode === 'lock') {
      return hasPassword ? ['', L({ ko: '이미 비밀번호가 있음', en: 'Already locked' })]
        : targets.has(doc.id) ? ['ok', L({ ko: '비밀번호 걸기', en: 'Will be locked' })] : ['', L({ ko: '미포함', en: 'Not included' })];
    }
    if (!hasPassword) return ['', L({ ko: '비밀번호 없음', en: 'No password' })];
    return protect.isReady(doc) ? ['ok', L({ ko: '확인됨', en: 'Password accepted' })] : ['warn', L({ ko: '비밀번호 필요', en: 'Password needed' })];
  }
  return (
    <div className="canvas-scroll protect-view">
      {/* Every end of a session changes the key, which throws the typed values away with the fields. */}
      <TryAll key={protect.resetKey} protect={protect} />
      <ul className="doc-list" aria-label={L({ ko: '파일 목록', en: 'Files' })}>
        {state.docs.map(doc => {
          const [tone, label] = status(doc);
          const asks = protect.mode === 'unlock' && doc.status === 'locked' && !protect.verified.has(doc.id);
          return (
            <li key={doc.id} data-protect-doc={doc.id} className={'doc-row protect-row' + (targets.has(doc.id) ? '' : ' dim')}>
              <input type="checkbox" checked={doc.checked && targets.has(doc.id)} disabled={!targets.has(doc.id) && doc.checked || doc.status === 'locked'}
                aria-label={L({ ko: '{name} 포함', en: 'Include {name}' }, { name: doc.name })} onChange={() => actions.toggleDocChecked(doc.id)} />
              <span className="lock-mark"><Icon name={doc.status === 'locked' || doc.unlockSession !== undefined ? 'lock' : 'file'} size={24} /></span>
              <div className="doc-info">
                <b className="doc-name" title={doc.name}>{doc.name}</b>
                <span className="doc-meta num">
                  {formatMB(doc.sizeBytes)}<span className={'tag ' + tone}>{label}</span>
                </span>
              </div>
              {asks && <UnlockField key={protect.resetKey} doc={doc} protect={protect} />}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
