import { L } from '../i18n';
import { Icon } from './Icons';
import { toolList, type UI } from './shared';

export function ToolRail({ state, actions }: UI) {
  return (
    <nav className="tool-rail" aria-label={L({ ko: 'PDF 도구', en: 'PDF tools' })}>
      {toolList.map(({ id, rail, home }) => (
        <button key={id} data-tool={id} className={'rail-btn' + (id === 'protect' ? ' after-rule' : '')} title={L(home)}
          aria-current={state.tool === id ? 'page' : undefined} disabled={state.isBusy} onClick={() => actions.selectTool(id)}>
          <Icon name={id} size={24} />
          <span>{L(rail)}</span>
        </button>
      ))}
    </nav>
  );
}
