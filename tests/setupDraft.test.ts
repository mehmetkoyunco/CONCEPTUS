import { expect, it } from 'vitest';
import {
  clearSetupDraft,
  EMPTY_SETUP_DRAFT,
  getComparisonDraft,
  loadSetupDraft,
  saveSetupDraft,
} from '../src/utils/setupDraft.ts';

function memoryStorage() {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => { items.set(key, value); },
    removeItem: (key: string) => { items.delete(key); },
  };
}

const draft = {
  title: 'Çevrimdışı Stüdyo',
  idea: 'A long idea.\n'.repeat(1000),
  constraints: 'No remote database.',
  context: '  Compare two approaches.\n',
};

it('saves and restores the four draft fields with a schema version', () => {
  const storage = memoryStorage();
  expect(loadSetupDraft(storage)).toEqual(EMPTY_SETUP_DRAFT);
  const withAttachment = { ...draft, repoSnapshot: 'A repo snapshot that must not be persisted' };
  saveSetupDraft(withAttachment, storage);
  expect(JSON.parse([...storage.items.values()][0])).toEqual({ version: 1, ...draft });
  expect(loadSetupDraft(storage)).toEqual(draft);
});

it.each(['{not json', 'null', '{"version":2}', '{"version":1,"idea":42}'])(
  'falls back to a clean draft when storage contains %s',
  (raw) => {
    const storage = memoryStorage();
    saveSetupDraft(draft, storage);
    const [key] = storage.items.keys();
    storage.setItem(key, raw);
    expect(loadSetupDraft(storage)).toEqual(EMPTY_SETUP_DRAFT);
  }
);

it('handles quota and blocked storage without discarding earlier data or throwing', () => {
  const storage = memoryStorage();
  saveSetupDraft(draft, storage);
  const quotaExceeded = { ...storage, setItem: () => { throw new DOMException('Full', 'QuotaExceededError'); } };
  expect(() => saveSetupDraft({ ...draft, idea: 'New text' }, quotaExceeded)).not.toThrow();
  expect(loadSetupDraft(storage)).toEqual(draft);

  const blocked = () => { throw new DOMException('Blocked', 'SecurityError'); };
  expect(loadSetupDraft({ getItem: blocked })).toEqual(EMPTY_SETUP_DRAFT);
  expect(() => clearSetupDraft({ removeItem: blocked })).not.toThrow();
});

it('clears only the setup draft, including when all four fields are emptied', () => {
  const storage = memoryStorage();
  storage.setItem('unrelated', 'keep');
  saveSetupDraft(draft, storage);
  clearSetupDraft(storage);
  expect(loadSetupDraft(storage)).toEqual(EMPTY_SETUP_DRAFT);
  saveSetupDraft(draft, storage);
  saveSetupDraft(EMPTY_SETUP_DRAFT, storage);
  expect([...storage.items]).toEqual([['unrelated', 'keep']]);
});

it('prefills the comparison without persisting its linked repository snapshot or modifying its source', () => {
  const { title, idea, constraints } = draft;
  const snapshot = '## BAĞLI PROJE KLASÖRÜ: `sample`\n\nRepository snapshot';
  const notes = 'Compare local storage options.';
  const repoMeta = {
    rootName: 'sample', folderPath: '/repo/sample', totalFilesScanned: 1,
    includedFiles: ['README.md'], totalChars: snapshot.length,
  };
  const source = Object.freeze({ title, idea, constraints, contextText: snapshot + '\n\n' + notes, repoMeta });
  const prefill = getComparisonDraft(source);
  const storage = memoryStorage();
  saveSetupDraft(prefill.draft, storage);
  expect(loadSetupDraft(storage)).toEqual({ title, idea, constraints, context: notes });
  expect(prefill.repo).toEqual({ meta: repoMeta, snapshot });
  expect([prefill.repo?.snapshot, prefill.draft.context].join('\n\n')).toBe(source.contextText);
  expect(getComparisonDraft({ title, idea, constraints, contextText: notes })).toEqual({
    draft: { title, idea, constraints, context: notes }, repo: undefined,
  });
});
