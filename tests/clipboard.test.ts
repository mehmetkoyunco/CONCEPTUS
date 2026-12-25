import { afterEach, expect, it, vi } from 'vitest';
import { copyText } from '../src/utils/clipboard.ts';

afterEach(() => vi.unstubAllGlobals());

it('passes the original text through and only resolves after the clipboard write', async () => {
  const write = Promise.withResolvers<void>();
  const writeText = vi.fn(() => write.promise);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const resolved = vi.fn();
  const copying = copyText('  exact text\n').then(resolved);
  await Promise.resolve();
  expect(writeText).toHaveBeenCalledExactlyOnceWith('  exact text\n');
  expect(resolved).not.toHaveBeenCalled();
  write.resolve();
  await copying;
  expect(resolved).toHaveBeenCalledOnce();
});

it('rejects when clipboard permissions are denied', async () => {
  const denied = new DOMException('Permission denied', 'NotAllowedError');
  vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(denied) } });
  await expect(copyText('text')).rejects.toBe(denied);
});

it('rejects if the browser does not provide a clipboard', async () => {
  vi.stubGlobal('navigator', {});
  await expect(copyText('text')).rejects.toThrow('Clipboard is unavailable');
});
