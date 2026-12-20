import { compressBar, ribbonGroups } from '../lib/ribbon';
import { protectTargets } from '../lib/pdfMath';
import { L } from '../i18n';
import { Icon } from './Icons';
import { ShortcutsButton } from './KbdHelp';
import { estimatedSize, formatMB, isExtract, type UI } from './shared';

/** The text alone is enough to finish the job; the strip below it only illustrates the same facts. */
export function resultSummary(ui: UI): string {
  const { state, stats, outlook, compressEstimate } = ui;
  if (!state.docs.length) return L({ ko: '준비됨', en: 'Ready' });
  const mb = stats.totalMB.toFixed(1), pages = stats.effectivePages;
  const pageText = (n: number) => L({ ko: '{n}쪽', en: n === 1 ? '{n} page' : '{n} pages' }, { n });
  const fileText = (n: number) => L({ ko: '결과 {n}개 파일', en: n === 1 ? '{n} output file' : '{n} output files' }, { n });
  if (state.done) {
    return L({ ko: '저장됨 · {name} · {mb} MB', en: 'Saved · {name} · {mb} MB' }, { name: state.done.fileName, mb: state.done.afterMB });
  }
  switch (state.tool) {
    case 'image':
      return L({ ko: '{fmt} {n}장 · {dpi} DPI', en: stats.imgOutCount === 1 ? '{n} {fmt} image · {dpi} DPI' : '{n} {fmt} images · {dpi} DPI' },
        { fmt: state.imgFmt.toUpperCase(), n: stats.imgOutCount, dpi: state.imgDpi });
    case 'split':
      return isExtract(ui)
        ? [fileText(stats.splitOutPages ? 1 : 0), pageText(stats.splitOutPages), stats.splitEstMB.toFixed(1) + ' MB'].join(' · ')
        : [fileText(stats.splitParts), pageText(pages), mb + ' MB'].join(' · ');
    case 'protect': {
      const n = protectTargets(state).length;
      return state.protectMode === 'lock'
        ? L({ ko: '{n}개 파일에 비밀번호를 겁니다', en: n === 1 ? '{n} file to lock' : '{n} files to lock' }, { n })
        : L({ ko: '{n}개 파일의 비밀번호를 풉니다', en: n === 1 ? '{n} file to unlock' : '{n} files to unlock' }, { n });
    }
  }
  const base = [fileText(pages ? 1 : 0), pageText(pages)];
  if (!stats.willCompress) return [...base, mb + ' MB'].join(' · ');
  const before = formatMB(stats.totalMB * 1e6);
  const after = outlook?.measured ? formatMB(outlook.bytes)
    : compressEstimate.result ? estimatedSize(compressEstimate.result) : compressEstimate.loading ? L({ ko: '계산 중', en: 'calculating' }) : '';
  return base.join(' · ') + ' · ' + (after ? L({ ko: '{before}에서 {after}로', en: '{before} to {after}' }, { before, after }) : before);
}

function Track(ui: UI) {
  const { state, stats, outlook } = ui;
  if (state.isBusy) {
    return (
      <div className="track" role="progressbar" aria-label={L({ ko: '작업 진행률', en: 'Progress' })}
        aria-valuenow={state.busyPct} aria-valuemin={0} aria-valuemax={100}>
        <i className="track-fill" style={{ width: state.busyPct + '%' }} />
      </div>
    );
  }
  if (state.done) return <div className="track" aria-hidden="true"><i className="track-done" /></div>;
  if (stats.willCompress && state.tool === 'compress' && outlook) {
    const bar = compressBar(outlook.beforeBytes, outlook.bytes, outlook.targetBytes);
    return (
      <div className="track" aria-hidden="true">
        <i className="track-before" style={{ width: bar.before + '%' }} />
        <i className={'track-after' + (outlook.missed ? ' missed' : '')} style={{ width: bar.after + '%' }} />
        {bar.target !== null && <i className="track-goal" style={{ left: bar.target + '%' }} />}
      </div>
    );
  }
  return (
    <div className="track strips" aria-hidden="true">
      {ribbonGroups(state, stats).map((group, i) => (
        <span key={i} className="strip" style={{ flexGrow: group.reduce((sum, s) => sum + s.weight, 0) }}>
          {group.map((segment, j) => <i key={j} style={{ flexGrow: segment.weight, background: `var(--doc-${segment.colorIndex})` }} />)}
        </span>
      ))}
    </div>
  );
}

export function ResultRibbon(ui: UI) {
  const { state } = ui;
  const compact = !state.isBusy && !state.done && (!state.docs.length || state.viewMode === 'table');
  return (
    <footer className={'result-ribbon' + (compact ? ' compact' : '')}>
      <div className="ribbon-text">
        {state.done && <Icon name="ok" size={16} />}
        <span id="sbStats" className="num ell">
          {state.isBusy ? (state.busyStep || L({ ko: '처리 중', en: 'Working' })) + ' · ' + state.busyPct + '%' : resultSummary(ui)}
        </span>
        <div className="sp" />
        <ShortcutsButton {...ui} />
      </div>
      {!compact && <Track {...ui} />}
    </footer>
  );
}
