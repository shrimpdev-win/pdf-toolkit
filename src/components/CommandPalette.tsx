import { useEffect, useRef, useState } from 'react';
import { L } from '../i18n';
import { Modal } from './LightboxModal';
import type { CommandItem } from '../types/pdf';
import type { UI } from './shared';

export function CommandPalette({ commands, actions }: UI) {
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const matches = commands.filter((c) =>
    [c.label, c.kbd, c.keywords].join(' ').toLowerCase().includes(query.trim().toLowerCase())
  );
  useEffect(() => {
    input.current?.focus();
  }, []);
  useEffect(() => {
    list.current?.children[index]?.scrollIntoView({ block: 'nearest' });
  }, [index, query]);
  function run(command: CommandItem) {
    actions.setPaletteOpen(false);
    command.run();
  }
  return (
    <Modal
      className="pal-bg"
      label={L({ ko: '빠른 명령 검색', en: 'Search commands' })}
      close={() => actions.setPaletteOpen(false)}>
      <div className="pal">
        <input
          ref={input}
          id="palInput"
          role="combobox"
          aria-expanded="true"
          aria-controls="command-list"
          aria-activedescendant={matches[index] ? 'cmd-' + matches[index].id : undefined}
          aria-label={L({ ko: '빠른 명령 검색', en: 'Search commands' })}
          placeholder={L({ ko: '명령 검색 (예: 회전, 저장, 설정)', en: 'Search commands (e.g. rotate, save, settings)' })}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || !matches.length) return;
            if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) return;
            e.preventDefault();
            e.stopPropagation();
            if (e.key === 'Enter') run(matches[index]);
            else setIndex((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length);
          }}
        />
        <div className="pal-list" id="command-list" ref={list} role="listbox" aria-label={L({ ko: '명령 목록', en: 'Commands' })}>
          {matches.map((command, i) => (
            <button
              role="option"
              id={'cmd-' + command.id}
              key={command.id}
              aria-selected={i === index}
              className={'pal-item' + (i === index ? ' active' : '')}
              onClick={() => run(command)}
            >
              <span>{command.label}</span>
              <kbd>{command.kbd}</kbd>
            </button>
          ))}
          {!matches.length && <div className="empty-row">{L({ ko: '일치하는 명령이 없습니다.', en: 'No matching commands.' })}</div>}
        </div>
      </div>
    </Modal>
  );
}
