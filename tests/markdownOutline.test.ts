import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { MarkdownView } from '../src/components/MarkdownView.tsx';
import { headingSlug } from '../src/utils/markdownOutline.ts';

const renderMarkdown = (content: string, showOutline = true) =>
  renderToStaticMarkup(createElement(MarkdownView, { content, showOutline }));

it('normalizes Turkish letters, decomposed accents, and punctuation into readable slugs', () => {
  expect(headingSlug('  İŞ Akışı — Çözüm, Ölçü & Ürün!  ')).toBe('is-akisi-cozum-olcu-urun');
  expect(headingSlug('Café'.normalize('NFD'))).toBe('cafe');
  expect(headingSlug('!!!')).toBe('section');
});

it('extracts rendered headings in order and resolves duplicates and suffix collisions', () => {
  const markup = renderMarkdown([
    '# **İş Akışı**', '## İş Akışı', '### İş Akışı 2', '### İş Akışı',
    'Setext Heading', '--------------', '#### Not in outline', '',
    '```md', '## Also not in outline', '```',
  ].join('\n'));
  const ids = [...markup.matchAll(/<h[123] id="([^"]+)"/g)].map((match) => match[1]);
  const hrefs = [...markup.matchAll(/href="#([^"]+)"/g)].map((match) => match[1]);
  expect(ids).toHaveLength(5);
  const prefix = ids[0].slice(0, -'is-akisi'.length);
  expect(ids.map((id) => id.slice(prefix.length))).toEqual([
    'is-akisi', 'is-akisi-2', 'is-akisi-2-2', 'is-akisi-3', 'setext-heading',
  ]);
  expect(hrefs).toEqual(ids);
  expect(markup).toContain('Bu sayfada');
  expect(markup).toContain('>İş Akışı</a>');
  expect(renderMarkdown('# One\n## Two')).not.toContain('<nav');
  expect(renderMarkdown('')).not.toContain('<nav');
  expect(renderMarkdown('# One\n## Two\n### Three', false)).not.toContain('<nav');
});

it('offers copy for fenced blocks with and without a language, not inline code', () => {
  const markup = renderMarkdown([
    'Inline `npm install` stays inline.', '',
    '```sh', '  npm run check', '```', '',
    '```', 'plain', '```', '',
    '```mermaid', 'graph TD; A --> B', '```',
  ].join('\n'));
  expect(markup.match(/aria-label="Kod bloğunu kopyala"/g)).toHaveLength(2);
  expect(markup).toContain('<code>npm install</code>');
  expect(markup).toContain('<code class="language-sh">  npm run check');
  expect(markup).not.toContain('language-mermaid');
  expect(markup).toContain('graph TD; A --&gt; B');
});
