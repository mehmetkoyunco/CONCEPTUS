import { expect, it } from 'vitest';
import { createSessionSelection, getRestorableSessionId } from '../src/utils/sessionSelection.ts';

it('applies only the latest session selection even when an older request finishes last', async () => {
  const selection = createSessionSelection();
  const applied: string[] = [];
  const select = async (id: string, result: Promise<string>) => {
    const isCurrent = selection.begin(id);
    const session = await result;
    if (isCurrent()) applied.push(session);
  };

  const older = Promise.withResolvers<string>();
  const pending = select('old', older.promise);
  await select('new', Promise.resolve('new'));
  older.resolve('old');
  await pending;
  expect(applied).toEqual(['new']);
});

it('invalidates selections on new-session/showcase intent or when their target is deleted', () => {
  const selection = createSessionSelection();
  expect(selection.hasSelectionIntent()).toBe(false);
  const first = selection.begin('first');
  selection.cancelTarget('other');
  expect(first()).toBe(true);
  selection.cancelTarget('first');
  expect(first()).toBe(false);
  const second = selection.begin('second');
  selection.begin();
  expect(second()).toBe(false);
  expect(selection.hasSelectionIntent()).toBe(true);
});

it('only restores a saved session still present in the loaded list', () => {
  expect(getRestorableSessionId([{ id: 'saved' }], 'saved')).toBe('saved');
  expect(getRestorableSessionId([{ id: 'other' }], 'saved')).toBeNull();
  expect(getRestorableSessionId([], 'saved')).toBeNull();
  expect(getRestorableSessionId([{ id: 'saved' }], null)).toBeNull();
});
