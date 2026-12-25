import JSZip from 'jszip';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShowcaseStage } from '../src/components/ShowcaseStage.tsx';
import { createShowcaseZip, showcase, showcaseArchitecture, showcaseFiles } from '../src/data/showcaseFixture.ts';

describe('prerecorded sample session', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('has distinct agents, ordered timestamps, a valid decision reference and non-empty bilingual content', () => {
    expect(new Set(showcase.turns.map((turn) => turn.agent)).size).toBeGreaterThanOrEqual(2);
    const times = showcase.turns.map((turn) => turn.at);
    expect(times).toEqual([...new Set(times)].sort());
    times.forEach((at) => expect(at).toMatch(/^\d{2}:\d{2}:\d{2}$/));
    expect(showcase.decision.options.map((option) => option.id)).toContain(showcase.decision.recommendation);

    for (const lang of ['tr', 'en'] as const) {
      for (const turn of showcase.turns) {
        expect(turn.role[lang].trim()).not.toBe('');
        expect(turn.response[lang].trim()).not.toBe('');
      }
      expect(showcase.decision.rationale[lang].trim()).not.toBe('');
      for (const option of showcase.decision.options) {
        expect(option.benefit[lang].trim()).not.toBe('');
        expect(option.cost[lang].trim()).not.toBe('');
      }
      const architecture = showcaseFiles.find((file) => file.name === '01_ARCHITECTURE.md');
      expect(architecture?.markdown[lang]).toContain(`\`\`\`mermaid\n${showcaseArchitecture}\n\`\`\``);
    }
  });

  it.each(['tr', 'en'] as const)('creates a valid %s ZIP with exactly the previewed Markdown files', async (lang) => {
    const bytes = await createShowcaseZip(lang);
    expect(Array.from(new Uint8Array(bytes, 0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
    const archive = await JSZip.loadAsync(bytes, { checkCRC32: true });
    expect(Object.keys(archive.files).sort()).toEqual([
      '01_ARCHITECTURE.md', '02_DELIVERY_PLAN.md', '03_RELEASE_CHECKLIST.md', 'README.md',
    ]);
    for (const file of showcaseFiles) {
      expect(await archive.file(file.name)?.async('string')).toBe(file.markdown[lang]);
    }
  });

  it('renders the sample on its own, reveals only the first turn, and needs no session or provider API for export', async () => {
    const fetch = vi.fn(() => Promise.reject(new Error('offline')));
    vi.stubGlobal('fetch', fetch);
    const onExit = vi.fn();
    const markup = renderToStaticMarkup(createElement(ShowcaseStage, { onExit }));
    expect(markup).toContain('Örnek Oturum · Kayıtlı Demo');
    expect(markup).toContain(showcase.turns[0].headline.tr);
    expect(markup).not.toContain(showcase.turns[1].headline.tr);
    expect(markup).not.toContain('/api/sessions');
    await createShowcaseZip('tr');
    expect(fetch).not.toHaveBeenCalled();
    expect(onExit).not.toHaveBeenCalled();
  });

  it('propagates ZIP generation errors instead of returning an invalid archive', async () => {
    vi.spyOn(JSZip.prototype, 'generateAsync').mockRejectedValueOnce(new Error('compression failed'));
    await expect(createShowcaseZip('en')).rejects.toThrow('compression failed');
  });
});
