import type { DebateSession } from '../types.ts';

export interface SetupDraft {
  title: string;
  idea: string;
  constraints: string;
  context: string;
}

const KEY = 'conceptus_setup_draft';
const VERSION = 1;

export const EMPTY_SETUP_DRAFT: SetupDraft = { title: '', idea: '', constraints: '', context: '' };

export function hasSetupDraft(draft: SetupDraft): boolean {
  return Boolean(draft.title || draft.idea || draft.constraints || draft.context);
}

export function loadSetupDraft(storage?: Pick<Storage, 'getItem'>): SetupDraft {
  try {
    const raw = (storage ?? globalThis.localStorage).getItem(KEY);
    if (raw) {
      const { version, title, idea, constraints, context } = JSON.parse(raw);
      if (version === VERSION && typeof title === 'string' && typeof idea === 'string' &&
          typeof constraints === 'string' && typeof context === 'string') {
        return { title, idea, constraints, context };
      }
    }
  } catch {
    // Unavailable storage or invalid data should not block setup.
  }
  return { ...EMPTY_SETUP_DRAFT };
}

export function saveSetupDraft(draft: SetupDraft, storage?: Pick<Storage, 'setItem' | 'removeItem'>): void {
  try {
    if (!hasSetupDraft(draft)) {
      clearSetupDraft(storage);
      return;
    }
    const { title, idea, constraints, context } = draft;
    (storage ?? globalThis.localStorage).setItem(KEY, JSON.stringify({ version: VERSION, title, idea, constraints, context }));
  } catch {
    // The in-memory draft remains usable if storage is blocked or full.
  }
}

export function clearSetupDraft(storage?: Pick<Storage, 'removeItem'>): void {
  try {
    (storage ?? globalThis.localStorage).removeItem(KEY);
  } catch {
    // Storage can be disabled by the browser.
  }
}

export function getComparisonDraft(session: Pick<DebateSession, 'title' | 'idea' | 'constraints' | 'contextText' | 'repoMeta'>) {
  const { title, idea, constraints, contextText, repoMeta } = session;
  const length = repoMeta?.totalChars ?? 0;
  const hasSnapshot = length > 0 && contextText.startsWith('## BAĞLI PROJE KLASÖRÜ:') &&
    (contextText.length === length || contextText.startsWith('\n\n', length));
  return {
    draft: { title, idea, constraints, context: hasSnapshot ? contextText.slice(length + 2) : contextText },
    repo: hasSnapshot && repoMeta ? { meta: repoMeta, snapshot: contextText.slice(0, length) } : undefined,
  };
}
