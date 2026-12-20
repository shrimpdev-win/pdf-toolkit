import { useEffect, useRef, useState } from 'react';
import { L, type Msg } from '../i18n';
import { policyApplies } from '../state/model';
import type { CompressPreset, ImageFormat, TextPolicy } from '../types/pdf';
import { Icon } from './Icons';
import { isExtract, type UI } from './shared';
import type { ProtectSession } from './useProtect';

const goals: [CompressPreset, Msg][] = [
  ['5mb', { ko: '5 MB', en: '5 MB' }], ['10mb', { ko: '10 MB', en: '10 MB' }], ['custom', { ko: '직접 입력', en: 'Custom' }],
];
const qualities: [CompressPreset, Msg][] = [
  ['high', { ko: '고화질', en: 'High' }], ['balanced', { ko: '균형', en: 'Balanced' }], ['ultra', { ko: '최대', en: 'Smallest' }],
];
const policies: [TextPolicy, Msg, Msg][] = [
  ['preserve', { ko: '글자 유지', en: 'Keep text' },
    { ko: '줄일 수 있는 만큼만 줄입니다. 글자 검색과 복사가 됩니다.', en: 'Reduces as far as possible. Text stays searchable.' }],
  ['allowRaster', { ko: '용량 맞추기', en: 'Fit the size' },
    { ko: '모든 쪽을 그림으로 변환합니다. 글자 검색·복사 불가.', en: 'Turns every page into a picture. Text can’t be searched or copied.' }],
];

function CustomTarget({ state, actions }: UI) {
  const [draft, setDraft] = useState(String(state.customTargetMB));
  const invalid = !(Number(draft) > 0);
  return (
    <label className="inline-field custom-target">
      <input className={'inp num' + (invalid ? ' invalid' : '')} type="number" min={0.1} step={0.1} value={draft} aria-invalid={invalid}
        aria-label={L({ ko: '목표 용량(MB)', en: 'Target size (MB)' })}
        onChange={e => { setDraft(e.target.value); actions.setCustomTargetMB(Number(e.target.value)); }}
        onBlur={() => setDraft(String(state.customTargetMB))} />
      {L({ ko: 'MB 이하로', en: 'MB or less' })}
    </label>
  );
}

function CompressOptions(ui: UI) {
  const { state: s, actions: a } = ui;
  const choices = (list: [CompressPreset, Msg][]) => (
    <div className="choice-row">
      {list.map(([id, label]) => (
        <button key={id} className="choice-btn num" data-cp={id} aria-pressed={s.compressPreset === id} onClick={() => a.setCompressPreset(id)}>{L(label)}</button>
      ))}
    </div>
  );
  return (
    <>
      <section className="ins-section">
        <h3>{L({ ko: '목표 용량', en: 'Target size' })}</h3>
        {choices(goals)}
        {s.compressPreset === 'custom' && <CustomTarget {...ui} />}
        <h4>{L({ ko: '목표 없이 줄이기', en: 'No target' })}</h4>
        {choices(qualities)}
      </section>
      {policyApplies(s) && (
        <fieldset className="ins-section">
          <legend>{L({ ko: '목표에 못 미치면', en: 'If the target can’t be met' })}</legend>
          {policies.map(([id, label, hint]) => (
            <label key={id} className={'radio-card' + (s.textPolicy === id ? ' on' : '')}>
              <input type="radio" name="text-policy" value={id} checked={s.textPolicy === id} onChange={() => a.setTextPolicy(id)} />
              <span><b>{L(label)}</b><small>{L(hint)}</small></span>
            </label>
          ))}
          <p className="hint">{L({ ko: '그림 변환은 이번 작업에만 적용됩니다.', en: 'Turning pages into pictures applies to this job only.' })}</p>
        </fieldset>
      )}
    </>
  );
}

/** Pages worth a look before saving. Hidden when there is nothing to fix. */
function FixList({ stats, actions }: UI) {
  const rot = stats.rotPages.length, blank = stats.blankPages.length;
  if (!rot && !blank) return null;
  return (
    <section className="ins-section fix-list">
      <h3>{L({ ko: '손볼 곳', en: 'Needs a look' })}</h3>
      {rot > 0 && (
        <div className="fix-row">
          <span>{L({ ko: '누운 쪽 {n}개', en: rot === 1 ? '{n} rotated page' : '{n} rotated pages' }, { n: rot })}</span>
          <button className="btn sm" onClick={actions.fixAllRotatedPages}>{L({ ko: '바로 세우기', en: 'Straighten' })}</button>
        </div>
      )}
      {blank > 0 && (
        <div className="fix-row">
          <span>{L({ ko: '빈 쪽 같은 쪽 {n}개', en: blank === 1 ? '{n} likely blank page' : '{n} likely blank pages' }, { n: blank })}</span>
          <button className="btn sm" onClick={actions.excludeBlankSuspectPages}>{L({ ko: '빈 쪽 제외', en: 'Exclude blanks' })}</button>
        </div>
      )}
    </section>
  );
}

function ImageFit({ state, stats, actions }: UI) {
  if (!stats.checkedOk.some(d => d.sourceType === 'image')) return null;
  return (
    <section className="ins-section">
      <h3>{L({ ko: '사진 용지', en: 'Image page size' })}</h3>
      <div className="choice-row two">
        <button className="choice-btn" aria-pressed={state.imagePageFit === 'a4'} onClick={() => actions.setImagePageFit('a4')}>{L({ ko: 'A4에 맞춤', en: 'Fit to A4' })}</button>
        <button className="choice-btn" aria-pressed={state.imagePageFit === 'original'} onClick={() => actions.setImagePageFit('original')}>{L({ ko: '사진 크기대로', en: 'Image size' })}</button>
      </div>
    </section>
  );
}

function SinglePage({ ui, formats }: { ui: UI; formats: ImageFormat[] }) {
  const page = ui.state.pages.find(p => p.uid === ui.state.focusPageUid) || ui.stats.activePages[0];
  return (
    <section className="ins-section">
      <h3>{L({ ko: '지금 보는 한 쪽만', en: 'Just the current page' })}</h3>
      <div className="choice-row two">
        {formats.map(fmt => (
          <button key={fmt} className="btn" disabled={!page} onClick={() => page && ui.actions.exportSinglePage(page.uid, fmt)}>
            {L({ ko: '{fmt}로 저장', en: 'Save as {fmt}' }, { fmt: fmt.toUpperCase() })}
          </button>
        ))}
      </div>
      {page && <p className="hint ell num" title={page.docName}>{page.docName} p.{page.pageInDoc}</p>}
    </section>
  );
}

function ProtectOptions({ ui, protect: p }: { ui: UI; protect: ProtectSession }) {
  const type = p.show ? 'text' : 'password';
  const modes = [['lock', L({ ko: '걸기', en: 'Lock' })], ['unlock', L({ ko: '풀기', en: 'Unlock' })]] as const;
  const message = p.tooLong ? L({ ko: '비밀번호가 너무 깁니다 (최대 127바이트)', en: 'Password is too long (127 bytes max)' })
    : p.mismatch ? L({ ko: '두 비밀번호가 서로 다릅니다', en: 'The passwords don’t match' }) : '';
  return (
    <section className="ins-section">
      <div className="seg wide" role="group" aria-label={L({ ko: '비밀번호 작업', en: 'Password task' })}>
        {modes.map(([mode, label]) => (
          <button key={mode} data-protect={mode} aria-pressed={p.mode === mode} onClick={() => ui.actions.setProtectMode(mode)}>
            <Icon name={mode} size={16} />{label}
          </button>
        ))}
      </div>
      {p.mode === 'lock' ? (
        <form className="lock-form" onSubmit={e => { e.preventDefault(); void p.run(); }}>
          <label htmlFor="pw-new">{L({ ko: '새 비밀번호', en: 'New password' })}</label>
          <div className="pw-field">
            <input id="pw-new" className="inp" type={type} autoComplete="new-password" value={p.password} onChange={e => p.setPassword(e.target.value)} />
            <button type="button" className="btn icon-only" aria-pressed={p.show} aria-label={L({ ko: '비밀번호 보기', en: 'Show password' })}
              title={L({ ko: '비밀번호 보기', en: 'Show password' })} onClick={() => p.setShow(!p.show)}><Icon name={p.show ? 'eyeOff' : 'eye'} size={18} /></button>
          </div>
          <label htmlFor="pw-confirm">{L({ ko: '한 번 더 입력', en: 'Repeat password' })}</label>
          <input id="pw-confirm" className={'inp' + (p.mismatch ? ' invalid' : '')} type={type} autoComplete="new-password" aria-invalid={p.mismatch}
            value={p.confirm} onChange={e => p.setConfirm(e.target.value)} />
          <span className="field-message err" role="alert">{message}</span>
          <button type="submit" hidden />
          <p className="callout warn"><Icon name="warn" size={18} />
            <span>{L({ ko: '비밀번호를 잊으면 복구할 수 없으며, 원본은 잠금 없이 그대로 남습니다.', en: 'A forgotten password can’t be recovered. The original file stays unlocked.' })}</span></p>
        </form>
      ) : (
        <p className="callout"><Icon name="info" size={18} />
          <span>{p.targets.length
            ? L({ ko: '왼쪽 목록에서 파일마다 지금 비밀번호를 입력하세요. 비밀번호 없는 사본을 새로 저장합니다.', en: 'Enter each file’s current password in the list. A copy without a password is saved.' })
            : L({ ko: '비밀번호가 걸린 파일이 없습니다.', en: 'None of these files has a password.' })}</span></p>
      )}
      <p className="hint">{L({ ko: '파일 전체를 원본 그대로 처리합니다. 입력한 비밀번호는 작업이 끝나면 바로 지웁니다.', en: 'Works on whole, unedited files. Passwords are erased as soon as the job ends.' })}</p>
    </section>
  );
}

function ToolOptions({ ui, protect }: { ui: UI; protect: ProtectSession }) {
  const { state: s, actions: a, stats } = ui;
  switch (s.tool) {
    case 'merge':
      return (
        <>
          <FixList {...ui} />
          <section className="ins-section">
            <h3>{L({ ko: '합치기 옵션', en: 'Merge options' })}</h3>
            {stats.rotPages.length > 0 && (
              <label className="check-row">
                <input type="checkbox" checked={s.mergeAutoFixRot} onChange={e => a.setMergeAutoFixRot(e.target.checked)} />
                {L({ ko: '저장할 때 누운 쪽 바로 세우기 ({n}쪽)', en: 'Straighten rotated pages on save ({n})' }, { n: stats.rotPages.length })}
              </label>
            )}
            <label className="check-row">
              <input type="checkbox" checked={s.mergeAlsoCompress} onChange={e => a.setMergeAlsoCompress(e.target.checked)} />
              {L({ ko: '합치면서 용량도 줄이기', en: 'Also reduce the file size' })}
            </label>
          </section>
          {s.mergeAlsoCompress && <CompressOptions {...ui} />}
          <ImageFit {...ui} />
        </>
      );
    case 'compress': return <><CompressOptions {...ui} /><ImageFit {...ui} /></>;
    case 'organize': return <><FixList {...ui} /><SinglePage ui={ui} formats={['png', 'jpg']} /><ImageFit {...ui} /></>;
    case 'split': {
      const n = isExtract(ui) ? stats.splitOutPages : stats.splitParts;
      return (
        <>
          <section className="ins-section">
            <h3>{L({ ko: '나누기 결과', en: 'Result' })}</h3>
            <p className="big-number num">{isExtract(ui)
              ? L({ ko: '{n}쪽을 파일 1개로', en: n === 1 ? '{n} page into 1 file' : '{n} pages into 1 file' }, { n })
              : L({ ko: '파일 {n}개로', en: n === 1 ? 'Into {n} file' : 'Into {n} files' }, { n })}</p>
            {isExtract(ui) && <p className="hint num">{L({ ko: '예상 크기 {mb} MB', en: 'About {mb} MB' }, { mb: stats.splitEstMB.toFixed(1) })}</p>}
            <p className="hint">{{
              pick: L({ ko: '보드에서 필요한 쪽을 누르세요.', en: 'Click the pages you need on the board.' }),
              cut: L({ ko: '쪽 사이의 가위를 눌러 자를 곳을 정하세요.', en: 'Click the scissors between pages to set cut points.' }),
              range: L({ ko: '위쪽 칸에 쪽 번호를 입력하세요.', en: 'Type page numbers in the bar above.' }),
              every: L({ ko: '정한 쪽수마다 새 파일을 만듭니다.', en: 'Starts a new file after every set of pages.' }),
            }[s.splitMode]}</p>
          </section>
          <ImageFit {...ui} />
        </>
      );
    }
    case 'image':
      return (
        <>
          <section className="ins-section">
            <h3>{L({ ko: '이미지 형식', en: 'Image format' })}</h3>
            {(['jpg', 'png'] as const).map(fmt => (
              <label key={fmt} className={'radio-card' + (s.imgFmt === fmt ? ' on' : '')}>
                <input type="radio" name="image-format" checked={s.imgFmt === fmt} onChange={() => a.setImgFmt(fmt)} />
                <span><b>{fmt.toUpperCase()}</b><small>{fmt === 'jpg'
                  ? L({ ko: '가벼워서 메신저나 웹에 올리기 좋음', en: 'Light, good for chat and the web' })
                  : L({ ko: '작은 글씨와 표가 또렷함', en: 'Crisp small text and tables' })}</small></span>
              </label>
            ))}
          </section>
          <section className="ins-section">
            <h3>{L({ ko: '선명도', en: 'Sharpness' })}</h3>
            <div className="choice-row two">
              {([150, 300] as const).map(dpi => (
                <button key={dpi} className="choice-btn tall" aria-pressed={dpi === s.imgDpi} onClick={() => a.setImgDpi(dpi)}>
                  <b>{dpi === 150 ? L({ ko: '화면용', en: 'Screen' }) : L({ ko: '인쇄용', en: 'Print' })}</b><span className="num">{dpi} DPI</span>
                </button>
              ))}
            </div>
          </section>
          <SinglePage ui={ui} formats={[s.imgFmt]} />
        </>
      );
    case 'protect': return <ProtectOptions ui={ui} protect={protect} />;
  }
}

function DoneCard(ui: UI) {
  const { state: { done }, actions } = ui;
  if (!done) return null;
  const canCompress = (done.tool === 'merge' || done.tool === 'organize' || done.tool === 'split') && done.fileCount === 1;
  return (
    <section className="done-card" aria-label={L({ ko: '완료 결과', en: 'Result' })}>
      <div className="done-head">
        <Icon name="ok" size={20} /><b>{L({ ko: '저장했습니다', en: 'Saved' })}</b><span className="sp" />
        <button className="btn xs icon-only quiet" aria-label={L({ ko: '완료 안내 닫기', en: 'Dismiss result' })} onClick={actions.dismissDone}><Icon name="close" size={14} /></button>
      </div>
      <b className="doc-name" title={done.primaryOutputPath}>{done.fileName}</b>
      <p className="num">{done.detail}<br />{done.beforeMB} MB{L({ ko: '에서 ', en: ' to ' })}{done.afterMB} MB{L({ ko: '로', en: '' })}
        {done.savedPct > 0 && (done.isSplitExtract
          ? L({ ko: ' · 뺀 쪽 {mb} MB', en: ' · {mb} MB left out' }, { mb: done.savedMB })
          : L({ ko: ' · {pct}% 줄임', en: ' · {pct}% smaller' }, { pct: done.savedPct }))}</p>
      {done.targetMissed && (
        <p className="callout warn"><Icon name="warn" size={18} /><span>
          {L({ ko: '목표 {limit} MB보다 큽니다.', en: 'Larger than the {limit} MB target.' }, { limit: done.targetMB ?? '' })}
          {done.preservedText && !done.rasterized && ' ' + L({ ko: '글자는 그대로 남아 있습니다.', en: 'The text is intact.' })}</span></p>
      )}
      {done.rasterized && (
        <p className="callout warn"><Icon name="warn" size={18} /><span>
          {L({ ko: '모든 쪽이 그림으로 바뀌어 글자 검색과 복사가 안 됩니다. 원본은 그대로 있습니다.', en: 'Every page is now a picture, so text can’t be searched or copied. The original is unchanged.' })}</span></p>
      )}
      <div className="choice-row two">
        <button className="btn" onClick={() => actions.openResultFolder(done.primaryOutputPath)}><Icon name="folder" size={18} />{L({ ko: '폴더 열기', en: 'Open folder' })}</button>
        <button className="btn" onClick={() => actions.openOutputFile(done.primaryOutputPath)}><Icon name="file" size={18} />{L({ ko: '파일 열기', en: 'Open file' })}</button>
      </div>
      {canCompress && <button className="btn" onClick={actions.continueWithCompress}><Icon name="compress" size={18} />{L({ ko: '이어서 용량 줄이기', en: 'Reduce its size next' })}</button>}
    </section>
  );
}

function SaveOptions({ state, actions, resolvedOutputFileName }: UI) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <>
      <input className="inp" aria-label={L({ ko: '저장 파일명', en: 'Output file name' })} title={resolvedOutputFileName}
        value={draft ?? resolvedOutputFileName} disabled={state.isBusy}
        onFocus={e => { setDraft(resolvedOutputFileName); e.target.select(); }} onBlur={() => setDraft(null)}
        onChange={e => { setDraft(e.target.value); actions.setOutNameCustom(e.target.value); }} />
      <div className="folder-row">
        <select className="sel" aria-label={L({ ko: '저장 위치', en: 'Save location' })} value={state.outputDirPolicy} disabled={state.isBusy}
          title={state.outputDirPolicy === 'customFolder' ? state.customOutputDir : undefined}
          onChange={e => { if (e.target.value === 'customFolder') void actions.pickOutputFolder(); else actions.setOutputDirPolicy('sameAsSource'); }}>
          <option value="sameAsSource">{L({ ko: '원본과 같은 폴더', en: 'Same folder as original' })}</option>
          <option value="customFolder">{state.customOutputDir || L({ ko: '다른 폴더 고르기', en: 'Choose another folder' })}</option>
        </select>
        {state.outputDirPolicy === 'customFolder' && (
          <button className="btn icon-only" aria-label={L({ ko: '저장 폴더 바꾸기', en: 'Change folder' })} title={L({ ko: '저장 폴더 바꾸기', en: 'Change folder' })}
            disabled={state.isBusy} onClick={actions.pickOutputFolder}><Icon name="folder" size={18} /></button>
        )}
      </div>
    </>
  );
}

function runLabel(ui: UI, protect: ProtectSession, runnable: boolean): string {
  const { state: s, stats: st } = ui;
  if (s.isBusy) return L({ ko: '처리 중 {pct}%', en: 'Working {pct}%' }, { pct: s.busyPct });
  if (!s.docs.length) return L({ ko: '파일을 먼저 추가하세요', en: 'Add files first' });
  if (s.tool === 'protect') {
    const n = protect.ready.length;
    if (!protect.targets.length) return s.protectMode === 'lock' ? L({ ko: '비밀번호를 걸 파일이 없습니다', en: 'No files to lock' }) : L({ ko: '비밀번호를 풀 파일이 없습니다', en: 'No files to unlock' });
    if (!runnable) return L({ ko: '비밀번호를 입력하세요', en: 'Enter the password' });
    return s.protectMode === 'lock' ? L({ ko: '{n}개 파일에 비밀번호 걸기', en: n === 1 ? 'Lock {n} file' : 'Lock {n} files' }, { n })
      : L({ ko: '{n}개 파일 비밀번호 풀기', en: n === 1 ? 'Unlock {n} file' : 'Unlock {n} files' }, { n });
  }
  if (s.tool === 'split' && s.splitMode === 'range' && !s.splitRange.trim()) return L({ ko: '추출할 쪽 번호를 입력하세요', en: 'Enter page numbers to extract' });
  if (!runnable) return st.hasInvalidRange ? L({ ko: '표의 쪽 범위 오류를 고치세요', en: 'Fix page range errors in the table' }) : L({ ko: '고른 쪽이 없습니다', en: 'No pages selected' });
  const n = st.effectivePages;
  switch (s.tool) {
    case 'merge': return L({ ko: 'PDF로 합쳐 저장 ({n}쪽)', en: n === 1 ? 'Merge and save ({n} page)' : 'Merge and save ({n} pages)' }, { n });
    case 'organize': return L({ ko: '정리한 {n}쪽 저장', en: n === 1 ? 'Save {n} organized page' : 'Save {n} organized pages' }, { n });
    case 'compress': return L({ ko: '용량 줄여 저장', en: 'Reduce and save' });
    case 'image': return L({ ko: '{fmt} {n}장 저장', en: st.imgOutCount === 1 ? 'Save {n} {fmt} image' : 'Save {n} {fmt} images' }, { fmt: s.imgFmt.toUpperCase(), n: st.imgOutCount });
    case 'split': return isExtract(ui)
      ? L({ ko: '고른 {n}쪽을 PDF로 저장', en: st.splitOutPages === 1 ? 'Save {n} page as PDF' : 'Save {n} pages as PDF' }, { n: st.splitOutPages })
      : L({ ko: 'PDF {n}개로 나눠 저장', en: st.splitParts === 1 ? 'Split into {n} PDF' : 'Split into {n} PDFs' }, { n: st.splitParts });
  }
}

export function Inspector({ ui, protect }: { ui: UI; protect: ProtectSession }) {
  const { state: s, stats: st, actions } = ui;
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => { body.current?.scrollTo?.(0, 0); }, [s.done, s.tool]);
  const runnable = s.tool === 'protect' ? protect.runnable : !s.isBusy && st.checkedOk.length > 0 && st.runnableCount > 0;
  const losesPassword = s.tool !== 'protect' && s.tool !== 'image' && st.checkedOk.some(d => d.unlockSession !== undefined);
  return (
    <aside className="inspector" aria-label={L({ ko: '도구와 저장 옵션', en: 'Tool and save options' })}>
      <div className="ins-body" ref={body}>
        <DoneCard {...ui} />
        <ToolOptions ui={ui} protect={protect} />
      </div>
      <div className="ins-foot">
        {losesPassword && <p className="hint">{L({ ko: '저장한 파일에는 비밀번호가 없습니다.', en: 'The saved file will not have a password.' })}</p>}
        <SaveOptions {...ui} />
        <div className="between">
          <span className="kept"><Icon name="check" size={16} />{L({ ko: '원본 파일 유지', en: 'Original kept' })}</span>
          <label className="check-row"><input type="checkbox" checked={s.autoOpenFolder} onChange={e => actions.setAutoOpenFolder(e.target.checked)} />
            {L({ ko: '끝나면 폴더 열기', en: 'Open folder after' })}</label>
        </div>
        <div className="run-row">
          <button id="btnExec" className="btn primary" disabled={!runnable} onClick={() => s.tool === 'protect' ? protect.run() : actions.executeJob()}>
            {runLabel(ui, protect, runnable)}
          </button>
          {s.isBusy && <button className="btn cancel" title="Esc" onClick={actions.cancelJob}>{L({ ko: '취소', en: 'Cancel' })}</button>}
        </div>
      </div>
    </aside>
  );
}
