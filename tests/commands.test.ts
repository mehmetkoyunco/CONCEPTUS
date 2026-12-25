import { expect, it, vi } from 'vitest';
import { buildCommands, filterCommands, recentSessionCommands } from '../src/utils/commands.ts';
import type { SessionSummary } from '../src/types.ts';

it('localizes commands and exposes only actions available in the current workspace', () => {
  const newSession = vi.fn();
  const exportSession = vi.fn();
  const setup = buildCommands('en', { new: newSession });
  expect(setup.map(({ id, label }) => [id, label])).toEqual([['new', 'New Session']]);
  setup[0].run();
  expect(newSession).toHaveBeenCalledOnce();

  const session = buildCommands('tr', { new: newSession, export: exportSession });
  expect(session.map(({ label }) => label)).toEqual(['Yeni Oturum', 'Oturum Raporunu Dışa Aktar']);
  session.find(({ id }) => id === 'export')?.run();
  expect(exportSession).toHaveBeenCalledOnce();
});

it('matches query tokens regardless of order, case, or Turkish diacritics', () => {
  const noop = () => {};
  const commands = buildCommands('tr', { sample: noop, recent: noop, synthesis: noop });
  expect(filterCommands(commands, '  DENE ornek ', 'tr').map(({ id }) => id)).toEqual(['sample']);
  expect(filterCommands(commands, 'karara git', 'tr').map(({ id }) => id)).toEqual(['synthesis']);
  expect(filterCommands(commands, ' ', 'tr')).toEqual(commands);
  expect(filterCommands(commands, 'no match', 'tr')).toEqual([]);
});

it('offers the active session rerun command in both languages', () => {
  const rerun = vi.fn();
  expect(buildCommands('en', {})).toEqual([]);
  const [english] = buildCommands('en', { rerun });
  expect(english.label).toBe('Re-run with different models');
  const [turkish] = filterCommands(buildCommands('tr', { rerun }), 'farkli modellerle', 'tr');
  expect(turkish.label).toBe('Farklı modellerle baştan çalıştır');
  turkish.run();
  expect(rerun).toHaveBeenCalledOnce();
});

it('presents recent sessions newest first and dispatches the selected session ID', () => {
  const select = vi.fn();
  const older: SessionSummary = {
    id: 'older', title: 'Orbit Notebook', updatedAt: 10, createdAt: 1,
    domain: 'app_product', roundCount: 0, hasSynthesis: false, blueprintFileCount: 0, seatCount: 1,
  };
  const newest: SessionSummary = { ...older, id: 'newest', title: 'Release Atlas', updatedAt: 20 };
  const sessions = [older, newest];
  const commands = recentSessionCommands(sessions, select);
  expect(commands.map(({ id }) => id)).toEqual(['newest', 'older']);
  expect(sessions.map(({ id }) => id)).toEqual(['older', 'newest']);
  filterCommands(commands, 'release', 'en')[0].run();
  expect(select).toHaveBeenCalledExactlyOnceWith('newest');
  expect(recentSessionCommands([], select)).toEqual([]);
});
