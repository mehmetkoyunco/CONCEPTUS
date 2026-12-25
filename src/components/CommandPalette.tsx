import { useId, useState } from 'react';
import { Search, X } from 'lucide-react';
import { useI18n } from '../i18n.tsx';
import type { SessionSummary } from '../types.ts';
import { buildCommands, filterCommands, recentSessionCommands, type Command, type CommandId } from '../utils/commands.ts';
import { OverlayDialog } from './OverlayDialog.tsx';

export function CommandPalette({ actions, sessions, onSelectSession, onClose }: {
  actions: Partial<Record<CommandId, () => void>>;
  sessions: SessionSummary[];
  onSelectSession: (id: string) => void;
  onClose: () => void;
}) {
  const { t, lang } = useI18n();
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const [recent, setRecent] = useState(false);
  const listId = useId();
  const commands = recent ? recentSessionCommands(sessions, onSelectSession) : buildCommands(lang, { ...actions, recent: () => {
    setRecent(true);
    setQuery('');
    setIndex(0);
  } });
  const matches = filterCommands(commands, query, lang);
  const current = Math.min(index, matches.length - 1);
  const title = recent ? t('Son Oturumlar', 'Recent Sessions') : t('Komut Paleti', 'Command Palette');
  const choose = (command: Command) => {
    if (recent || command.id !== 'recent') onClose();
    command.run();
  };

  return (
    <OverlayDialog label={title} onClose={onClose} className="fixed top-[12vh] m-0 mx-auto w-[calc(100%-2rem)] max-w-lg rounded-2xl border border-white/15 bg-[#111218] p-0 text-zinc-100 shadow-2xl backdrop:bg-black/65">
      <section>
        <div className="flex items-center gap-3 border-b border-white/10 p-3">
          <Search aria-hidden="true" className="size-4 text-zinc-400" />
          <input
            data-initial-focus
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={current >= 0 ? `${listId}-${current}` : undefined}
            aria-label={title}
            value={query}
            placeholder={recent ? t('Oturum ara…', 'Search sessions…') : t('Komut ara…', 'Search commands…')}
            onChange={(event) => { setQuery(event.target.value); setIndex(0); }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || !matches.length) return;
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                const next = (current + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length;
                setIndex(next);
                document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: 'nearest' });
              } else if (event.key === 'Enter') {
                event.preventDefault();
                choose(matches[current]);
              }
            }}
            className="min-w-0 flex-1 bg-transparent py-1 text-sm outline-none placeholder:text-zinc-400"
          />
          <button type="button" onClick={onClose} aria-label={t('Kapat', 'Close')} className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white">
            <X className="size-4" />
          </button>
        </div>
        <ul role="listbox" aria-label={title} id={listId} className="max-h-[50dvh] overflow-y-auto p-2">
          {matches.map((command, i) => (
            <li
              key={command.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={current === i}
              onPointerMove={() => setIndex(i)}
              onClick={() => choose(command)}
              className={`cursor-pointer rounded-lg px-3 py-2 text-sm ${current === i ? 'bg-indigo-400/20 text-white' : 'text-zinc-300'}`}
            >
              {command.label}
            </li>
          ))}
        </ul>
        {!matches.length && <p role="status" className="px-4 pb-4 text-sm text-zinc-400">{t('Sonuç bulunamadı.', 'No results found.')}</p>}
      </section>
    </OverlayDialog>
  );
}
