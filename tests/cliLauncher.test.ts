import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

const execFileAsync = promisify(execFile);

it('guides a repeat CLI launch to the right browser profile without printing credentials', async () => {
  const server = createServer((req, res) => {
    if (req.url !== '/api/health') {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ name: 'CONCEPTUS' }));
  });
  const listening = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  await listening;

  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected a local TCP listener');
    const { stdout, stderr } = await execFileAsync(process.execPath, [
      'bin/conceptus.mjs', '--port', String(address.port), '--no-open',
    ], { timeout: 4000 });
    expect(stderr).toBe('');
    expect(stdout).toContain(`http://127.0.0.1:${address.port}`);
    expect(stdout).toContain('tarayıcı profili');
    expect(stdout).toContain('ilk başlatma terminalinde');
    expect(stdout).toContain('Ctrl+C');
    expect(stdout).not.toMatch(/[#&](access|read)=/);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
  }
});
