import type { Element, ElementContent, Root, RootContent } from 'hast';

type HeadingLevel = 1 | 2 | 3;

export function headingSlug(text: string): string {
  return text.normalize('NFD').toLowerCase().replace(/\p{M}/gu, '').replace(/ı/g, 'i')
    .replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'section';
}

export function markdownNodeText(node: RootContent): string {
  if (node.type === 'text') return node.value;
  if (node.type !== 'element') return '';
  if (node.tagName === 'img') return String(node.properties.alt ?? '');
  if (node.tagName === 'br') return ' ';
  return node.children.map(markdownNodeText).join('');
}

export function extractMarkdownHeadings(tree: Root) {
  const headings: Array<{ level: HeadingLevel; text: string; slug: string; node: Element }> = [];
  const used = new Set<string>();
  const nextSuffix = new Map<string, number>();

  function visit(node: RootContent) {
    if (node.type !== 'element') return;
    const level = node.tagName === 'h1' ? 1 : node.tagName === 'h2' ? 2 : node.tagName === 'h3' ? 3 : 0;
    if (level) {
      const text = markdownNodeText(node).trim().replace(/\s+/g, ' ');
      const base = headingSlug(text);
      let slug = base;
      let suffix = nextSuffix.get(base) ?? 2;
      while (used.has(slug)) slug = `${base}-${suffix++}`;
      nextSuffix.set(base, suffix);
      used.add(slug);
      headings.push({ level, text, slug, node });
    }
    node.children.forEach(visit);
  }

  tree.children.forEach(visit);
  return headings;
}

export function rehypeMarkdownOutline({ prefix, fallbackLabel }: { prefix: string; fallbackLabel: string }) {
  return (tree: Root) => {
    const headings = extractMarkdownHeadings(tree);
    const links = headings.map(({ node, text, slug, level }): ElementContent => {
      const id = prefix + slug;
      node.properties.id = id;
      node.properties.tabIndex = -1;
      const indent = level === 2 ? 'pl-3' : level === 3 ? 'pl-6' : '';
      return {
        type: 'element',
        tagName: 'a',
        properties: {
          href: '#' + id,
          className: ['block', 'rounded-md', 'py-1', 'text-xs', 'hover:bg-white/5', 'focus-visible:outline-2', 'focus-visible:outline-indigo-300', indent],
        },
        children: [{ type: 'text', value: text || fallbackLabel }],
      };
    });
    if (links.length >= 3) {
      tree.children.unshift({ type: 'element', tagName: 'nav', properties: {}, children: links });
    }
  };
}
