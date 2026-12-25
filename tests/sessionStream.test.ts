import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { subscribeSessionStream } from '../src/api.ts';

class MockEventSource {
  static current: MockEventSource;
  onmessage?: (msg: { data: string }) => void;
  onerror?: () => void;
  close = vi.fn();

  constructor() {
    MockEventSource.current = this;
  }

  send(data: string) {
    this.onmessage?.({ data });
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('EventSource', MockEventSource);
  vi.stubGlobal('location', { origin: 'http://localhost', hash: '' });
  vi.stubGlobal('localStorage', { getItem: () => null });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('reports Live only after a snapshot and Resynced only after restoring a reconnect snapshot', () => {
  const calls: string[] = [];
  const disconnect = subscribeSessionStream('session', (event) => calls.push(event.type), (status) => calls.push(status));
  const stream = MockEventSource.current;
  const snapshot = JSON.stringify({ type: 'session_snapshot', session: { id: 'session' }, activeRun: true, autopilotStage: 'round_two' });
  stream.send(snapshot);
  stream.onerror?.();
  stream.send('invalid json');
  stream.send(JSON.stringify({ type: 'run_aborted' }));
  expect(calls).toEqual(['session_snapshot', 'live', 'reconnecting', 'run_aborted']);
  stream.send(snapshot);
  expect(calls.slice(-2)).toEqual(['session_snapshot', 'resynced']);
  vi.runAllTimers();
  expect(calls.at(-1)).toBe('live');
  disconnect();
  expect(stream.close).toHaveBeenCalledOnce();
});

it('cancels pending status changes and ignores late events when a subscription closes', () => {
  const onEvent = vi.fn();
  const onStatus = vi.fn();
  const disconnect = subscribeSessionStream('session', onEvent, onStatus);
  const stream = MockEventSource.current;
  stream.onerror?.();
  stream.send(JSON.stringify({ type: 'session_snapshot' }));
  disconnect();
  stream.onerror?.();
  stream.send(JSON.stringify({ type: 'session_snapshot' }));
  vi.runAllTimers();
  expect(onEvent).toHaveBeenCalledOnce();
  expect(onStatus.mock.calls).toEqual([['reconnecting'], ['resynced']]);
});
