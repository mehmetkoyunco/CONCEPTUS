import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { expect, it, vi } from 'vitest';
import { startConceptusServer } from '../server/index.ts';
import { runCliSeatWithFallback } from '../server/fallback.ts';
import { loadSession, saveSession } from '../server/storage.ts';
import type { DebateSession, GeneratedMdFile, StreamEvent } from '../server/types.ts';

vi.mock('../server/discovery.ts', async (load) => ({
  ...await load<typeof import('../server/discovery.ts')>(),
  prewarmProviders: () => {},
}));
vi.mock('../server/fallback.ts', async (load) => ({
  ...await load<typeof import('../server/fallback.ts')>(),
  runCliSeatWithFallback: vi.fn(),
}));

const codex = { provider: 'codex', model: 'default' } as const;
const goodFile: GeneratedMdFile = {
  ...codex, id: 'ready', filename: 'ready.md', title: 'Ready', purpose: 'Spec',
  status: 'done', content: '# Ready\n\nPreviously accepted content.',
};

async function withRecoverySession(
  run: (session: DebateSession, request: (route?: string, method?: string, body?: unknown) => Promise<Response>) => Promise<void>
) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conceptus-recovery-'));
  vi.stubEnv('CONCEPTUS_DATA_DIR', dir);
  const { server, url, launchUrl } = await startConceptusServer({ port: 0 });
  const token = new URLSearchParams(new URL(launchUrl).hash.slice(1)).get('access');
  const send = (route: string, method = 'GET', body?: unknown) => fetch(url + '/api/sessions' + route, {
    method, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(3000),
  });
  let id: string | undefined;
  try {
    const response = await send('', 'POST', {
      idea: 'Recover an interrupted run',
      seats: ['first', 'second'].map((id) => ({ ...codex, id, enabled: true })),
    });
    expect(response.status).toBe(201);
    const { session } = await response.json() as { session: DebateSession };
    id = session.id;
    session.blueprint = { ...codex, depth: 'concise', startedAt: Date.now(), files: [{ ...goodFile }] };
    saveSession(session);
    await run(session, (route = '', method, body) => send('/' + id + route, method, body));
  } finally {
    if (id) await send('/' + id + '/abort', 'POST').catch(() => {});
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    vi.unstubAllEnvs();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

it('recovers stale blueprint jobs from disk without modifying completed files', async () => {
  await withRecoverySession(async (session, request) => {
    const jobs = [
      ['pending', ''], ['running', '# Unfinished output'],
      ['error', '# Failed output'], ['aborted', '# Aborted output'],
    ] as const;
    session.blueprint!.files.push(...jobs.map(([status, content]) => ({
      ...goodFile, id: status, filename: status + '.md', status, content,
    })));
    saveSession(session);
    const snapshot = await (await request()).json();
    expect(snapshot.activeRun).toBe(false);
    expect(snapshot.session.blueprint.files.map((file: GeneratedMdFile) => file.status))
      .toEqual(['done', 'pending', 'running', 'error', 'aborted']);

    const worker = vi.mocked(runCliSeatWithFallback).mockReset().mockResolvedValue({
      content: '# Recovered', durationMs: 1, usedProvider: 'codex', usedModel: 'default',
    });
    const retry = await request('/blueprint/retry-failed', 'POST');
    expect(retry.status).toBe(202);
    expect(await retry.json()).toEqual({ retryingFiles: jobs.map(([status]) => status + '.md') });
    await vi.waitFor(async () => expect((await (await request()).json()).activeRun).toBe(false));
    expect(worker).toHaveBeenCalledTimes(jobs.length);
    const files = loadSession(session.id)!.blueprint!.files;
    expect(files[0]).toEqual(goodFile);
    for (const file of files.slice(1)) expect(file).toMatchObject({ status: 'done', content: '# Recovered' });
    expect((await request('/blueprint/retry-failed', 'POST')).status).toBe(400);
  });
});

it.each(['failure', 'cancellation', 'empty output', 'success'] as const)(
  'keeps the accepted blueprint export during regeneration and handles %s',
  async (outcome) => {
    await withRecoverySession(async (session, request) => {
      let finish!: () => void;
      const worker = vi.mocked(runCliSeatWithFallback).mockReset().mockImplementation(({ signal, onDelta }) =>
        new Promise((resolve, reject) => {
          onDelta?.('# Partial replacement');
          const replacement = { content: '# Replacement', durationMs: 1, usedProvider: 'codex', usedModel: 'default' } as const;
          signal.addEventListener('abort', () => resolve(replacement), { once: true });
          finish = () => outcome === 'failure'
            ? reject(new Error('Worker failed'))
            : resolve({ ...replacement, content: outcome === 'empty output' ? ' ' : replacement.content });
        })
      );
      const regen = await request('/blueprint/files/ready/regenerate', 'POST', { ...codex, model: 'revision' });
      expect(regen.status).toBe(202);
      expect(worker).toHaveBeenCalledOnce();
      expect(loadSession(session.id)!.blueprint!.files[0]).toEqual(goodFile);
      const exported = async () => {
        const zip = await request('/blueprint.zip');
        expect(zip.status).toBe(200);
        const archive = await JSZip.loadAsync(await zip.arrayBuffer());
        return archive.file(/\/ready\.md$/)[0].async('string');
      };
      expect(await exported()).toBe(goodFile.content);
      if (outcome === 'cancellation') {
        expect(await (await request('/abort', 'POST')).json()).toEqual({ aborted: true });
      } else {
        finish();
      }
      await vi.waitFor(async () => expect((await (await request()).json()).activeRun).toBe(false));
      const file = loadSession(session.id)!.blueprint!.files[0];
      if (outcome === 'success') {
        expect(file).toMatchObject({ status: 'done', content: '# Replacement' });
        expect(file.error).toBeUndefined();
      } else {
        const error = {
          failure: 'Worker failed',
          cancellation: 'Kullanıcı tarafından durduruldu.',
          'empty output': 'Üretilen dosya boş.',
        }[outcome];
        expect(file).toEqual({ ...goodFile, error });
      }
      expect(await exported()).toBe(outcome === 'success' ? '# Replacement' : goodFile.content);
    });
  }
);

it('refreshes and persists lint when a blueprint file is edited', async () => {
  await withRecoverySession(async (session, request) => {
    const before = await (await request('/blueprint/lint', 'POST')).json();
    expect(before.lint.issues.length).toBeGreaterThan(0);
    const response = await request('/blueprint/files/ready', 'PATCH', { content: 'No heading' });
    expect(response.status).toBe(200);
    const { file, lint } = await response.json();
    expect(file.content).toBe('No heading');
    expect(lint).not.toEqual(before.lint);
    expect(lint.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ file: 'ready.md', description: expect.stringContaining('H1') }),
    ]));
    expect(loadSession(session.id)!.blueprint!.lint).toEqual(lint);
  });
});

it('resumes the unfinished first round before starting round two and synthesis', async () => {
  await withRecoverySession(async (session, request) => {
    session.rounds.push({
      roundNumber: 1, kind: 'blind_analysis', title: 'Round one', startedAt: Date.now(),
      responses: session.seats.map((seat, index) => ({
        ...codex, seatId: seat.id, seatLabel: seat.label, anonymousId: 'Agent ' + index, role: seat.role,
        status: index === 0 ? 'done' : 'running',
        content: index === 0 ? 'Accepted response' : 'Partial response',
      })),
    });
    saveSession(session);
    const worker = vi.mocked(runCliSeatWithFallback).mockReset().mockResolvedValue({
      content: 'Recovered response', durationMs: 1, usedProvider: 'codex', usedModel: 'default',
    });
    expect((await request('/autopilot', 'POST', { judge: codex })).status).toBe(202);
    await vi.waitFor(async () => expect((await (await request()).json()).activeRun).toBe(false));
    expect(worker.mock.calls.map(([options]) => options.jobType)).toEqual(['debate', 'debate', 'debate', 'synthesis']);
    const recovered = loadSession(session.id)!;
    expect(recovered.rounds.map((round) => round.roundNumber)).toEqual([1, 2]);
    expect(recovered.rounds[0].finishedAt).toBeDefined();
    expect(recovered.rounds[0].responses[0]).toEqual(session.rounds[0].responses[0]);
    expect(recovered.rounds[0].responses[1]).toMatchObject({ status: 'done', content: 'Recovered response' });
    expect(recovered.synthesis?.status).toBe('done');
  });
});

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
