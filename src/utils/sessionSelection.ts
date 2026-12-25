export const LAST_SESSION_KEY = 'conceptus_last_session';

export function createSessionSelection() {
  let sequence = 0;
  let targetId: string | undefined;

  function begin(id?: string) {
    targetId = id;
    const request = ++sequence;
    return () => request === sequence;
  }

  return {
    begin,
    hasSelectionIntent: () => sequence !== 0,
    cancelTarget(id: string) {
      if (targetId === id) begin();
    },
  };
}

export function getRestorableSessionId(
  sessions: readonly { id: string }[],
  savedId: string | null
) {
  return sessions.some((session) => session.id === savedId) ? savedId : null;
}
