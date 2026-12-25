import {
  FileCode2,
  PanelLeftClose,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useRef, useState } from 'react';
import { useI18n } from '../i18n.tsx';
import type { DebateSession, SessionSummary } from '../types.ts';

interface LeftRailProps {
  sessions: SessionSummary[];
  listStatus: 'loading' | 'ready' | 'error';
  onRetry: () => void;
  activeSession: DebateSession | null;
  onSelectSession: (id: string) => void;
  onNewSession: () => void;
  onDeleteSession: (id: string) => Promise<void>;
  onCollapse: () => void;
}

function formatRelativeTime(timestamp: number, lang: 'tr' | 'en'): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return lang === 'en' ? 'now' : 'şimdi';
  const min = Math.floor(diffSec / 60);
  if (min < 60) return lang === 'en' ? `${min}m` : `${min}dk`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return lang === 'en' ? `${hr}h` : `${hr}sa`;
  const day = Math.floor(hr / 24);
  if (day < 30) return lang === 'en' ? `${day}d` : `${day}g`;
  return lang === 'en' ? `${Math.floor(day / 30)}mo` : `${Math.floor(day / 30)}ay`;
}

export function LeftRail({
  sessions,
  listStatus,
  onRetry,
  activeSession,
  onSelectSession,
  onNewSession,
  onDeleteSession,
  onCollapse,
}: LeftRailProps) {
  const { lang, t } = useI18n();
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [completedOnly, setCompletedOnly] = useState(false);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteFailed, setDeleteFailed] = useState(false);
  const deleteTrigger = useRef<HTMLButtonElement | null>(null);
  const filterRef = useRef<HTMLButtonElement>(null);

  const term = query.trim().toLocaleLowerCase(lang);
  const filtered = sessions.filter((session) =>
    (!completedOnly || session.hasSynthesis) && session.title.toLocaleLowerCase(lang).includes(term)
  );

  const closeConfirmation = () => {
    setConfirmingId(null);
    setDeleteFailed(false);
    deleteTrigger.current?.focus();
  };

  const confirmDeletion = async (id: string) => {
    setDeleting(true);
    setDeleteFailed(false);
    try {
      await onDeleteSession(id);
      setConfirmingId(null);
      filterRef.current?.focus();
    } catch {
      setDeleteFailed(true);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <aside className="w-[min(18rem,90vw)] shrink-0 h-dvh flex flex-col px-2.5 py-3 select-none border-r border-white/[0.06] bg-[#07080b]/85 backdrop-blur-2xl lg:w-[244px]">
      {/* Top Brand + Controls Row (draggable in Desktop frameless mode) */}
      <div className="desktop-drag flex items-center justify-between px-1.5 pb-3">
        <button
          onClick={onNewSession}
          className="desktop-no-drag flex items-center gap-2 group cursor-pointer"
        >
          <img
            src="/icon.png"
            alt="CONCEPTUS"
            className="w-[22px] h-[22px] rounded-[6px] shrink-0 shadow-[0_2px_10px_-2px_rgba(91,75,255,0.6)]"
          />
          <span className="text-[12px] font-bold tracking-[0.18em] text-[#f7f8f8] group-hover:text-white">
            CONCEPTUS
          </span>
        </button>

        <div className="desktop-no-drag flex items-center gap-0.5">
          <button
            onClick={() => {
              setSearchOpen((v) => !v);
              if (searchOpen) setQuery('');
            }}
            title={t('Oturumlarda ara', 'Search sessions')}
            className={`p-1.5 rounded-lg transition cursor-pointer ${
              searchOpen
                ? 'bg-white/10 text-white'
                : 'text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.05]'
            }`}
          >
            <Search className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onCollapse}
            data-initial-focus
            aria-label={t('Oturumlar panelini kapat', 'Close sessions panel')}
            className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.05] transition cursor-pointer"
          >
            <PanelLeftClose className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Primary New Session Pill */}
      <button
        onClick={onNewSession}
        className="w-full flex items-center gap-2 px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.10] border border-white/[0.08] text-xs font-medium text-[#f7f8f8] transition cursor-pointer shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
      >
        <Plus className="w-3.5 h-3.5 text-zinc-300" />
        {t('Yeni Oturum', 'New Session')}
      </button>

      {/* Optional inline search */}
      {searchOpen && (
        <div className="mt-2">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoFocus
            aria-label={t('Oturumlarda ara', 'Search sessions')}
            placeholder={t('Oturum ara...', 'Search sessions...')}
            className="glass-input w-full text-xs rounded-xl px-2.5 py-1.5 text-zinc-200 placeholder:text-zinc-600"
          />
        </div>
      )}

      {/* Sessions Section */}
      <div className="mt-5 flex items-center justify-between px-2 pb-1.5">
        <span className="text-[11px] font-medium text-zinc-500">
          {t('Oturumlar', 'Sessions')}
        </span>
        <button
          onClick={onNewSession}
          title={t('Yeni oturum', 'New session')}
          className="text-zinc-500 hover:text-zinc-200 transition cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>

      <div role="group" aria-label={t('Oturum filtresi', 'Session filter')} className="mb-2 flex gap-1 px-2">
        {[false, true].map((completed) => (
          <button
            type="button"
            key={String(completed)}
            ref={completed ? undefined : filterRef}
            aria-pressed={completedOnly === completed}
            onClick={() => setCompletedOnly(completed)}
            className={`rounded-lg px-2 py-1 text-[11px] ${completedOnly === completed ? 'bg-white/10 text-white' : 'text-zinc-400 hover:bg-white/5'}`}
          >
            {completed ? t('Tamamlananlar', 'Completed') : t('Tümü', 'All')}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto space-y-0.5 pr-0.5">
        {listStatus === 'error' && (
          <div className="mx-1 my-1 rounded-lg border border-amber-400/25 bg-amber-400/10 p-2.5 text-xs text-amber-200">
            <p role="alert">{t('Oturumlar yüklenemedi.', 'Could not load sessions.')}</p>
            <button type="button" onClick={onRetry} className="mt-1.5 rounded-md bg-white/10 px-2 py-1 hover:bg-white/15">
              {t('Tekrar Dene', 'Retry')}
            </button>
          </div>
        )}
        {listStatus === 'loading' && filtered.length === 0 && (
          <p role="status" className="px-2.5 py-6 text-xs text-zinc-400">{t('Oturumlar yükleniyor…', 'Loading sessions…')}</p>
        )}
        {listStatus === 'ready' && filtered.length === 0 && (
          <div className="px-2.5 py-6 text-[11px] text-zinc-600">
            {term || completedOnly
              ? t('Eşleşen oturum yok.', 'No matching sessions.')
              : t('Henüz oturum yok.', 'No sessions yet.')}
          </div>
        )}
        {filtered.map((s) => {
            const isActive = s.id === activeSession?.id;
            return (
              <div
                key={s.id}
                className={`rounded-xl border transition ${
                  isActive
                    ? 'bg-white/[0.09] text-white border-white/[0.10] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                    : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04] border-transparent'
                }`}
              >
                <div className="flex items-center gap-1 pr-1.5">
                  <button
                    type="button"
                    aria-current={isActive ? 'true' : undefined}
                    onClick={() => onSelectSession(s.id)}
                    className="min-w-0 flex-1 rounded-lg px-2.5 py-2 text-left"
                  >
                  <span className="block text-[12px] font-medium truncate leading-snug">{s.title}</span>
                  {(s.hasSynthesis || s.blueprintFileCount > 0) && (
                    <span className="flex items-center gap-2 mt-0.5 text-[10px]">
                      {s.hasSynthesis && (
                        <span className="inline-flex items-center gap-0.5 text-[#3fd0c9]/90">
                          <Sparkles className="w-2.5 h-2.5" />
                          {t('Karar', 'Decision')}
                        </span>
                      )}
                      {s.blueprintFileCount > 0 && (
                        <span className="inline-flex items-center gap-0.5 text-[#958fff]/90">
                          <FileCode2 className="w-2.5 h-2.5" />
                          {s.blueprintFileCount} MD
                        </span>
                      )}
                    </span>
                  )}
                  </button>
                  <span className="shrink-0 text-[10px] font-mono text-zinc-500">{formatRelativeTime(s.updatedAt, lang)}</span>
                  <button
                    type="button"
                    disabled={deleting}
                    aria-expanded={confirmingId === s.id}
                    onClick={(event) => {
                      deleteTrigger.current = event.currentTarget;
                      setConfirmingId(s.id);
                      setDeleteFailed(false);
                    }}
                    aria-label={t(`${s.title} oturumunu sil`, `Delete session: ${s.title}`)}
                    className="shrink-0 rounded-md p-1.5 text-zinc-400 hover:bg-red-500/20 hover:text-[#ff7a6e] disabled:opacity-50"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
                {confirmingId === s.id && (
                  <div className="border-t border-white/10 px-2.5 py-2 text-[11px]" onKeyDown={(event) => {
                    if (event.key === 'Escape' && !deleting) {
                      event.preventDefault();
                      closeConfirmation();
                    }
                  }}>
                    <p className="text-zinc-200">{t('Bu oturum kalıcı olarak silinsin mi?', 'Permanently delete this session?')}</p>
                    {deleteFailed && <p role="alert" className="mt-1 text-rose-300">{t('Oturum silinemedi. Tekrar dene.', 'Could not delete the session. Try again.')}</p>}
                    <div className="mt-2 flex flex-wrap gap-1">
                      <button type="button" autoFocus disabled={deleting} onClick={closeConfirmation} className="rounded-md bg-white/10 px-2 py-1">
                        {t('Vazgeç', 'Cancel')}
                      </button>
                      <button type="button" disabled={deleting} onClick={() => void confirmDeletion(s.id)} className="rounded-md bg-rose-400/15 px-2 py-1 text-rose-200">
                        {deleting ? t('Siliniyor…', 'Deleting…') : t('Oturumu Sil', 'Delete Session')}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
      </div>
    </aside>
  );
}
