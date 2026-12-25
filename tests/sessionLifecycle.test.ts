import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { startConceptusServer } from '../server/index.ts';
import { runCliSeatWithFallback } from '../server/fallback.ts';
import type { StreamEvent } from '../server/types.ts';

vi.mock('../server/discovery.ts', async (load) => ({
  ...await load<typeof import('../server/discovery.ts')>(),
  prewarmProviders: () => {},
}));
vi.mock('../server/fallback.ts', async (load) => ({
  ...await load<typeof import('../server/fallback.ts')>(),
  runCliSeatWithFallback: vi.fn(),
}));

it('guards writes during a round, drains cancellation, and deletes only after workers finish', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conceptus-lifecycle-'));
  vi.stubEnv('CONCEPTUS_DATA_DIR', dir);
  const { server, url, launchUrl } = await startConceptusServer({ port: 0 });
  const token = new URLSearchParams(new URL(launchUrl).hash.slice(1)).get('access');
  const request = (route: string, method = 'GET', body?: unknown) => fetch(url + '/api/sessions' + route, {
    method, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  vi.mocked(runCliSeatWithFallback).mockImplementation(({ signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => setTimeout(() => reject(new Error('ABORTED')), 20), { once: true });
  }));
  try {
    const created = await request('', 'POST', {
      idea: 'A reproducible integration test', limitProviders: true,
      seats: [{ provider: 'codex', model: 'default', enabled: true }],
    });
    expect(created.status).toBe(201);
    const { session } = await created.json();
    expect(session.allowedProviders).toEqual(['codex']);
    const route = '/' + session.id;
    expect((await request(route + '/rounds', 'POST')).status).toBe(202);
    expect((await request(route, 'PATCH', { title: 'racing change' })).status).toBe(409);
    expect((await request(route + '/abort', 'POST')).status).toBe(200);
    expect((await request(route, 'PATCH', { title: 'saved change' })).status).toBe(200);
    expect((await request(route + '/rounds', 'POST')).status).toBe(202);
    expect(await (await request(route, 'DELETE')).json()).toEqual({ ok: true });
    expect((await request(route)).status).toBe(404);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    vi.unstubAllEnvs();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

it('serves JSON 404s before the SPA fallback and preserves API auth', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conceptus-api-'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<title>Studio shell</title>');
  const { server, url, launchUrl } = await startConceptusServer({ port: 0, distDir: dir });
  const token = new URLSearchParams(new URL(launchUrl).hash.slice(1)).get('access');
  try {
    const frontend = await fetch(url + '/workspace');
    expect(frontend.status).toBe(200);
    expect(frontend.headers.get('content-type')).toMatch(/^text\/html\b/);
    await frontend.text();
    for (const method of ['GET', 'POST']) {
      const response = await fetch(url + '/api/unknown/nested', {
        method, headers: { authorization: 'Bearer ' + token },
      });
      expect(response.status).toBe(404);
      expect(response.headers.get('content-type')).toMatch(/^application\/json\b/);
      expect(await response.json()).toEqual({ error: 'Not found' });
    }
    expect((await fetch(url + '/api/unknown')).status).toBe(401);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

it('snapshots the current phase on each SSE connection and clears it on abort', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conceptus-autopilot-'));
  vi.stubEnv('CONCEPTUS_DATA_DIR', dir);
  const { server, url, launchUrl } = await startConceptusServer({ port: 0 });
  const token = new URLSearchParams(new URL(launchUrl).hash.slice(1)).get('access');
  const request = (route: string, method = 'GET', body?: unknown) => fetch(url + '/api/sessions' + route, {
    method, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(2000),
  });
  let finishFirstRound!: () => void;
  vi.mocked(runCliSeatWithFallback).mockReset()
    .mockImplementationOnce(() => new Promise((resolve) => {
      finishFirstRound = () => resolve({
        content: 'First perspective', durationMs: 1, usedProvider: 'codex', usedModel: 'default',
      });
    }))
    .mockImplementation(({ signal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(new Error('ABORTED')), { once: true });
    }));
  let route: string | undefined;
  try {
    const response = await request('', 'POST', {
      idea: 'A reconnect test', limitProviders: true,
      seats: [{ provider: 'codex', model: 'default', enabled: true }],
    });
    expect(response.status).toBe(201);
    const { session } = await response.json();
    route = '/' + session.id;
    const snapshot = async (): Promise<StreamEvent> => {
      const stream = await request(route + '/events');
      expect(stream.headers.get('content-type')).toMatch(/^text\/event-stream\b/);
      const reader = stream.body!.getReader();
      try {
        const decoder = new TextDecoder();
        let data = '';
        while (!data.includes('\n\n')) {
          const { done, value } = await reader.read();
          if (done) throw new Error('Missing SSE snapshot');
          data += decoder.decode(value, { stream: true });
        }
        return JSON.parse(data.split('\n\n', 1)[0].slice('data: '.length));
      } finally {
        await reader.cancel();
      }
    };
    expect(await snapshot()).toMatchObject({ type: 'session_snapshot', activeRun: false, autopilotStage: null });
    expect((await request(route + '/autopilot', 'POST', {
      judge: { provider: 'codex', model: 'default' },
    })).status).toBe(202);
    expect(await snapshot()).toMatchObject({ type: 'session_snapshot', activeRun: true, autopilotStage: 'round_one' });
    finishFirstRound();
    await vi.waitFor(() => expect(runCliSeatWithFallback).toHaveBeenCalledTimes(2));
    expect(await snapshot()).toMatchObject({ type: 'session_snapshot', activeRun: true, autopilotStage: 'round_two' });
    expect((await request(route + '/abort', 'POST')).status).toBe(200);
    expect(await snapshot()).toMatchObject({ type: 'session_snapshot', activeRun: false, autopilotStage: null });
  } finally {
    finishFirstRound?.();
    if (route) await request(route + '/abort', 'POST').catch(() => {});
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    vi.unstubAllEnvs();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
