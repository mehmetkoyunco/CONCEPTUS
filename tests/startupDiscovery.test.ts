import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchDetectedIdes, fetchProvidersState } from '../src/api.ts';

describe('startup discovery requests', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('location', { hash: '' });
    vi.stubGlobal('localStorage', { getItem: () => null });
  });

  afterEach(() => vi.unstubAllGlobals());

  it('reports a failed IDE request and supports another discovery attempt', async () => {
    const ides = [{ id: 'vscode', name: 'VS Code', installed: true }];
    fetchMock
      .mockResolvedValueOnce(Response.json({ error: 'Detection failed' }, { status: 500 }))
      .mockResolvedValueOnce(Response.json({ ides }));

    await expect(fetchDetectedIdes()).rejects.toThrow('Detection failed');
    await expect(fetchDetectedIdes(true)).resolves.toEqual(ides);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/system/ides', '/api/system/ides?refresh=1']);
  });

  it('allows an empty IDE result and still reports provider transport errors', async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json({ ides: [] }))
      .mockRejectedValueOnce(new Error('Network unavailable'));

    await expect(fetchDetectedIdes()).resolves.toEqual([]);
    await expect(fetchProvidersState()).rejects.toThrow('Network unavailable');
  });
});
