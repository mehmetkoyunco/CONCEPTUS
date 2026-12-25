import type { AppLang } from '../i18n.tsx';
import type { SessionSummary } from '../types.ts';

export type CommandId = 'new' | 'sample' | 'language' | 'sessions' | 'tools' | 'recent' | 'rerun' | 'debate' | 'synthesis' | 'blueprint' | 'export';

export interface Command {
  id: string;
  label: string;
  run: () => void;
}

export function buildCommands(
  lang: AppLang,
  actions: Partial<Record<CommandId, () => void>>
): Command[] {
  const entries: [CommandId, string, string][] = [
    ['new', 'Yeni Oturum', 'New Session'],
    ['sample', 'Örnek Oturumu Dene', 'Try Sample Session'],
    ['language', 'Dili İngilizceye Değiştir (EN)', 'Switch Language to Turkish (TR)'],
    ['sessions', 'Oturumlar Panelini Aç / Kapat', 'Toggle Sessions Rail'],
    ['tools', 'Araçlar Panelini Aç / Kapat', 'Toggle Tools Drawer'],
    ['recent', 'Son Oturumları Aç', 'Open Recent Sessions'],
    ['rerun', 'Farklı modellerle baştan çalıştır', 'Re-run with different models'],
    ['debate', 'Tartışmaya Git', 'Go to Debate'],
    ['synthesis', 'Karara Git', 'Go to Decision'],
    ['blueprint', 'Proje Planına Git', 'Go to Blueprint'],
    ['export', 'Oturum Raporunu Dışa Aktar', 'Export Session Report'],
  ];
  return entries.flatMap(([id, tr, en]) => {
    const run = actions[id];
    return run ? [{ id, label: lang === 'tr' ? tr : en, run }] : [];
  });
}

export function recentSessionCommands(
  sessions: readonly SessionSummary[],
  select: (id: string) => void,
): Command[] {
  return [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)
    .map((session) => ({ id: session.id, label: session.title, run: () => select(session.id) }));
}

export function filterCommands(commands: readonly Command[], query: string, lang: AppLang): Command[] {
  const normalize = (text: string) => text.toLocaleLowerCase(lang)
    .normalize('NFD').replace(/\p{M}/gu, '').replace(/ı/g, 'i');
  const terms = normalize(query).trim().split(/\s+/);
  return commands.filter(({ label }) => terms.every((term) => normalize(label).includes(term)));
}
