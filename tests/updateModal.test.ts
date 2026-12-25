import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildReleaseFromTag } from '../server/updater.ts';
import { UpdateModal } from '../src/components/UpdateModal.tsx';

describe('update center platform actions', () => {
  const release = { ...buildReleaseFromTag('v5.4.0', '5.3.4'), releaseNotes: '', isGitRepo: false };

  function renderUpdate(platform?: string, updateInfo: typeof release | null = release) {
    vi.stubGlobal('window', platform ? {
      conceptusDesktop: { isDesktop: true, platform, downloadAndInstallUpdate: vi.fn() },
    } : {});
    return renderToStaticMarkup(createElement(UpdateModal, {
      open: true,
      onClose: () => {},
      updateInfo,
      checking: false,
      autoCheckEnabled: true,
      onToggleAutoCheck: () => {},
      onCheckNow: async () => {},
    }));
  }

  afterEach(() => vi.unstubAllGlobals());

  it('offers the in-app installer on Windows Electron', () => {
    const html = renderUpdate('win32');
    expect(html).toContain('İndir &amp; Güncelle (.exe)');
    expect(html).toContain(`href="${release.releaseUrl}"`);
  });

  it.each(['darwin', 'linux', undefined])('links to the release without offering an .exe for %s', (platform) => {
    const html = renderUpdate(platform);
    expect(html).toContain(`href="${release.releaseUrl}"`);
    expect(html).not.toContain('.exe');
  });

  it('links to canonical releases even before metadata is available', () => {
    const html = renderUpdate('linux', null);
    expect(html).toContain('href="https://github.com/mehmetkoyunco/CONCEPTUS/releases"');
    expect(html).not.toContain('.exe');
  });

  it('does not offer the installer when checksum metadata is missing', () => {
    const html = renderUpdate('win32', { ...release, checksumsUrl: undefined });
    expect(html).toContain(`href="${release.releaseUrl}"`);
    expect(html).not.toContain('.exe');
  });
});
