import { useState } from 'react';
import type { PdfDoc } from '../types/pdf';
import { L } from '../i18n';
import { effectiveTextPolicy } from '../state/model';
import { Icon } from './Icons';
import { formatMB, type UI } from './shared';

function UnlockForm({ doc, ui }: { doc: PdfDoc; ui: UI }) {
  const [password, setPassword] = useState('');
  const [empty, setEmpty] = useState(false);
  const invalid = empty || ui.state.pwErrId === doc.id;
  return (
    <form className="unlock-field" onSubmit={e => {
      e.preventDefault();
      if (!password.trim()) setEmpty(true);
      else void ui.actions.unlockLockedDoc(doc.id, password);
    }}>
      <label htmlFor={'pw_' + doc.id} className="ell" title={doc.name}>{doc.name}</label>
      <input id={'pw_' + doc.id} className={'inp' + (invalid ? ' invalid' : '')} type="password" autoComplete="off" aria-invalid={invalid} value={password}
        placeholder={L({ ko: '열기 비밀번호', en: 'Open password' })} onChange={e => { setPassword(e.target.value); setEmpty(false); }} />
      <button className="btn">{L({ ko: '잠금 풀고 포함', en: 'Unlock and include' })}</button>
      {invalid && <span className="field-message err" role="alert">{empty
        ? L({ ko: '비밀번호를 입력해 주세요', en: 'Enter the password' }) : L({ ko: '비밀번호가 맞지 않습니다', en: 'Incorrect password' })}</span>}
    </form>
  );
}

function TargetBanner({ state, outlook, actions }: UI) {
  if (!outlook?.missed || !outlook.targetBytes || state.done || state.isBusy) return null;
  const size = formatMB(outlook.bytes), goal = formatMB(outlook.targetBytes), gap = formatMB(outlook.bytes - outlook.targetBytes);
  // What happened to the text comes from the measured file; the chosen policy only says what was allowed.
  const keeping = effectiveTextPolicy(state) === 'preserve';
  return (
    <section className="banner warn" aria-label={L({ ko: '목표 용량 안내', en: 'Target size' })}>
      <Icon name="warn" />
      <div className="banner-text">
        <b className="num">{outlook.rasterized ? L({ ko: '그림으로 바꿔도 {size}입니다', en: 'Even as pictures it is {size}' }, { size })
          : !keeping ? L({ ko: '그림 변환으로도 더 줄지 않아 글자를 유지한 {size}입니다', en: 'Pictures would not be smaller, so text is kept at {size}' }, { size })
          : outlook.measured ? L({ ko: '글자를 유지하면 {size}입니다', en: 'Keeping text gives {size}' }, { size })
            : L({ ko: '글자를 유지하면 약 {size}입니다', en: 'Keeping text gives about {size}' }, { size })}</b>
        <span className="num">{L({ ko: '목표 {goal}보다 {gap} 큽니다.', en: '{gap} over the {goal} target.' }, { goal, gap })}</span>
      </div>
      <div className="button-row">
        <button className="btn sm" onClick={() => actions.executeJob()}>{outlook.measured
          ? L({ ko: '실측 크기로 저장', en: 'Save at this size' }) : L({ ko: '이 크기로 저장', en: 'Save anyway' })}</button>
        {keeping && <button className="btn sm" onClick={() => actions.setTextPolicy('allowRaster')}>{L({ ko: '그림으로 바꿔 맞추기', en: 'Turn into pictures' })}</button>}
        {outlook.splitParts > 1 && <button className="btn sm" onClick={actions.switchToSplitForTarget}>
          {L({ ko: '{n}개로 나누기', en: 'Split into {n}' }, { n: outlook.splitParts })}</button>}
      </div>
    </section>
  );
}

function ErrorBanner(ui: UI) {
  const { state, stats, actions } = ui;
  // The password tool asks for passwords in its own list.
  const docs = stats.errDocs.filter(d => state.tool !== 'protect' || d.status === 'corrupt');
  if (!docs.length) return null;
  const locked = docs.filter(d => d.status === 'locked'), n = docs.length;
  return (
    <section className="banner err stacked">
      <div className="between wrap">
        <div className="banner-text">
          <b><Icon name="warn" size={18} />{L({ ko: '열 수 없는 파일 {n}개', en: n === 1 ? '{n} file can’t be opened' : '{n} files can’t be opened' }, { n })}</b>
          {docs.filter(d => d.status === 'corrupt').map(d => <span key={d.id} className="ell">{d.name} · {d.errorMessage || L({ ko: '파일 손상', en: 'Damaged file' })}</span>)}
        </div>
        {state.tool !== 'protect' && <button className="btn sm" onClick={actions.skipErrorDocs}>
          {L({ ko: '빼고 계속', en: 'Skip and continue' })}</button>}
      </div>
      {/* A new password session starts with empty fields. */}
      {locked.map(doc => <UnlockForm key={doc.id + ':' + state.authSession} doc={doc} ui={ui} />)}
    </section>
  );
}

/** Messages that need a decision. They sit above the canvas and never scroll away with it. */
export function Banners(ui: UI) {
  const { state, stats, actions } = ui;
  const showsOrder = stats.pagesMixed && (state.viewMode === 'list' || state.viewMode === 'table') && state.tool !== 'protect';
  return (
    <div className="notices">
      <ErrorBanner {...ui} />
      <TargetBanner {...ui} />
      {showsOrder && (
        <section className="banner">
          <Icon name="info" />
          <div className="banner-text"><b>{L({ ko: '쪽 순서를 직접 바꾼 상태입니다', en: 'Pages are in a custom order' })}</b>
            <span>{L({ ko: '파일 단위 이동은 잠시 잠겨 있습니다.', en: 'Moving whole files is paused.' })}</span></div>
          <button className="btn sm" onClick={actions.restoreDocOrder}>{L({ ko: '문서 순서로 되돌리기', en: 'Restore document order' })}</button>
        </section>
      )}
      {state.viewMode === 'board' && state.filterDoc !== 'all' && stats.docMap.get(state.filterDoc)?.status === 'ok' && (
        <section className="banner">
          <Icon name="info" />
          <div className="banner-text"><span>{L({ ko: '한 문서만 보는 중이라 쪽을 옮길 수 없습니다.', en: 'Showing one document, so pages can’t be moved.' })}</span></div>
          <button className="btn sm" onClick={() => actions.setFilterDoc('all')}>{L({ ko: '전체 보기', en: 'Show all' })}</button>
        </section>
      )}
    </div>
  );
}
