import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as ideLauncher from '../server/ideLauncher.ts';
import { isSecretFilename, redactSecrets } from '../server/repoContext.ts';
import { deleteSession, loadSession, saveSession, writeFileAtomic } from '../server/storage.ts';
import {
  isBlockedUploadFilename,
  redactUploadedSecrets,
} from '../src/utils/fileSafety.ts';

describe('v5.3.1 Hardening — Atomic Storage, Secret Redaction & HTTP API Integration', () => {
  let server: Server | null = null;
  let baseUrl = '';
  let auth = '';
  function apiFetch(url: string, init?: RequestInit) {
    return fetch(url, { ...init, headers: { authorization: auth, ...init?.headers } });
  }
  const createdSessionIds: string[] = [];

  beforeAll(async () => {
    process.env.CONCEPTUS_EMBEDDED = '1';
    const { startConceptusServer } = await import('../server/index.ts');
    const started = await startConceptusServer({ port: 0 });
    server = started.server;
    baseUrl = started.url;
    auth = 'Bearer ' + new URLSearchParams(new URL(started.launchUrl).hash.slice(1)).get('access');
  });

  afterAll(async () => {
    for (const id of createdSessionIds) {
      deleteSession(id);
    }
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
    }
  });

  it('writes files atomically without leaving leftover .tmp files', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'conceptus-atomic-'));
    try {
      const target = path.join(tmpDir, 'session.json');
      writeFileAtomic(target, JSON.stringify({ ok: true, step: 1 }));
      writeFileAtomic(target, JSON.stringify({ ok: true, step: 2 }));

      const entries = fs.readdirSync(tmpDir);
      expect(entries).toEqual(['session.json']);
      expect(JSON.parse(fs.readFileSync(target, 'utf8'))).toEqual({ ok: true, step: 2 });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('persists and reloads sessions cleanly via atomic saveSession', () => {
    const id = `cpt_atomic_${Date.now().toString(36)}`;
    createdSessionIds.push(id);
    saveSession({
      id,
      title: 'Atomik Test',
      idea: 'Atomik kayıt doğrulama fikri',
      domain: 'app_product',
      constraints: '',
      contextText: '',
      seats: [],
      rounds: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    const loaded = loadSession(id);
    expect(loaded?.id).toBe(id);
    expect(loaded?.title).toBe('Atomik Test');
  });

  it('blocks sensitive filenames and redacts extended token/key formats on both server and client', () => {
    for (const bad of ['.env', '.env.production', 'cert.pem', 'id_rsa', 'service-account-prod.json', 'my-secret.txt']) {
      expect(isSecretFilename(bad)).toBe(true);
      expect(isBlockedUploadFilename(bad)).toBe(true);
    }
    expect(isBlockedUploadFilename('ARCHITECTURE.md')).toBe(false);

    const sample = [
      'OPENAI_KEY=sk-proj-abcdefghijklmnopqrstuvwxyz123456',
      'ANTHROPIC=sk-ant-abcdefghijklmnopqrstuvwxyz123456',
      'AWS=AKIAIOSFODNN7EXAMPLE',
      'GH=github_pat_11ABCDEF123456789012345678901234567890',
      'SLACK=xoxb-123456789012-123456789012-abcdefghijkl',
      'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig',
      '-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEAtoken\n-----END RSA PRIVATE KEY-----',
    ].join('\n');

    const serverRedacted = redactSecrets(sample);
    expect(serverRedacted).not.toContain('sk-proj-');
    expect(serverRedacted).not.toContain('sk-ant-');
    expect(serverRedacted).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(serverRedacted).not.toContain('github_pat_');
    expect(serverRedacted).not.toContain('xoxb-');
    expect(serverRedacted).not.toContain('MIIEpAIBAAKCAQEAtoken');

    const clientResult = redactUploadedSecrets(sample);
    expect(clientResult.redactedCount).toBeGreaterThanOrEqual(6);
    expect(clientResult.text).not.toContain('sk-ant-');
    expect(clientResult.text).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(clientResult.text).not.toContain('MIIEpAIBAAKCAQEAtoken');
  });

  it('rejects malformed non-string payloads with 400 and blocks cross-origin requests with 403', async () => {
    // 1. Cross-origin AND foreign localhost port requests must BOTH be blocked with 403 JSON
    const crossOrigin = await apiFetch(`${baseUrl}/api/sessions`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    expect(crossOrigin.status).toBe(403);

    const foreignLocalhost = await apiFetch(`${baseUrl}/api/sessions`, {
      headers: { Origin: 'http://localhost:9999' },
    });
    expect(foreignLocalhost.status).toBe(403);

    expect((await fetch(baseUrl + '/api/sessions')).status).toBe(401);

    // Own bound origin must be allowed
    const ownOrigin = await apiFetch(`${baseUrl}/api/sessions`, {
      headers: { Origin: baseUrl },
    });
    expect(ownOrigin.status).toBe(200);

    // 2. Non-string constraints / idea, >6 seats, or invalid seat provider must return clean 400
    const badConstraints = await apiFetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        idea: 'Valid idea text here',
        constraints: { nested: 'not a string' },
      }),
    });
    expect(badConstraints.status).toBe(400);

    const badIdea = await apiFetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idea: 12345 }),
    });
    expect(badIdea.status).toBe(400);

    const tooManySeats = await apiFetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        idea: 'Valid idea',
        seats: Array.from({ length: 7 }, (_, i) => ({
          id: `s${i}`,
          label: `Seat ${i}`,
          provider: 'antigravity',
          model: 'auto',
          role: 'general',
          effort: 'default',
          economyMode: false,
          enabled: true,
        })),
      }),
    });
    expect(tooManySeats.status).toBe(400);

    const badProviderSeat = await apiFetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        idea: 'Valid idea',
        seats: [{ id: 's1', provider: 'evil_shell', model: 'x' }],
      }),
    });
    expect(badProviderSeat.status).toBe(400);

    // 3. Valid session creation returns 201 and persists targetCodingTools + projectMode
    const validRes = await apiFetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        idea: 'Karmaşık çoklu kiracılı fatura yönetim ve otomatik hatırlatma SaaS uygulaması.',
        domain: 'app_product',
        projectMode: 'existing_feature',
        targetCodingTools: ['antigravity', 'codex'],
        constraints: 'Mevcut testler kırılmamalı.',
        contextText: '',
        seats: [],
      }),
    });
    expect(validRes.status).toBe(201);
    const createdJson = (await validRes.json()) as { session: any };
    expect(createdJson.session.projectMode).toBe('existing_feature');
    expect(createdJson.session.targetCodingTools).toEqual(['antigravity', 'codex']);
    createdSessionIds.push(createdJson.session.id);

  });

  it('detects locally installed providers and IDEs', async () => {
    // 4. Health & IDE detection endpoints return 200
    const healthRes = await apiFetch(`${baseUrl}/api/providers/health`);
    expect(healthRes.status).toBe(200);
    const idesRes = await apiFetch(`${baseUrl}/api/system/ides`);
    expect(idesRes.status).toBe(200);
  }, 30_000);

  it('distinguishes an IDE detection failure from a successful empty scan', async () => {
    const scanner = vi.spyOn(ideLauncher, 'detectInstalledIdes')
      .mockRejectedValueOnce(new Error('Could not scan'))
      .mockResolvedValueOnce([]);
    try {
      expect((await apiFetch(`${baseUrl}/api/system/ides`)).status).toBe(500);
      const retry = await apiFetch(`${baseUrl}/api/system/ides?refresh=1`);
      expect(retry.status).toBe(200);
      expect(await retry.json()).toEqual({ ides: [] });
      expect(scanner).toHaveBeenLastCalledWith(true);
    } finally {
      scanner.mockRestore();
    }
  });
});
