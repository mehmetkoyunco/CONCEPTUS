import { memo, useId, useRef } from 'react';
import { ChevronDown, Copy, ListTree } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useI18n } from '../i18n.tsx';
import { markdownNodeText, rehypeMarkdownOutline } from '../utils/markdownOutline.ts';
import { MermaidDiagram } from './MermaidDiagram.tsx';
import { useCopyFeedback } from './ToastHost.tsx';

interface MarkdownViewProps {
  content: string;
  className?: string;
  showOutline?: boolean;
}

export const MarkdownView = memo(function MarkdownView({
  content,
  className = '',
  showOutline = false,
}: MarkdownViewProps) {
  const { t } = useI18n();
  const copy = useCopyFeedback();
  const rootRef = useRef<HTMLDivElement>(null);
  const prefix = `md-${useId().replace(/[^\w-]/g, '')}-`;
  const outlineLabel = t('Bu sayfada', 'On this page');

  return (
    <div ref={rootRef} className={`conceptus-md ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={showOutline ? [[rehypeMarkdownOutline, { prefix, fallbackLabel: t('İsimsiz bölüm', 'Untitled section') }]] : []}
        components={{
          nav({ children }) {
            return (
              <nav
                aria-label={outlineLabel}
                className="mb-4 rounded-xl border border-white/10 bg-white/[0.03]"
                onClick={(event) => {
                  if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
                  const href = (event.target as HTMLElement).closest('a[href^="#"]')?.getAttribute('href');
                  if (!href) return;
                  const heading = document.getElementById(href.slice(1));
                  if (!heading || !rootRef.current?.contains(heading)) return;
                  event.preventDefault();
                  heading.focus({ preventScroll: true });
                  heading.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
                }}
              >
                <details className="group">
                  <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-zinc-200 hover:bg-white/5 [&::-webkit-details-marker]:hidden">
                    <ListTree aria-hidden="true" className="size-3.5 text-indigo-300" />
                    {outlineLabel}
                    <ChevronDown aria-hidden="true" className="ml-auto size-3.5 text-zinc-400 group-open:rotate-180" />
                  </summary>
                  <div className="max-h-48 overflow-y-auto border-t border-white/10 px-3 py-1.5 text-zinc-300">{children}</div>
                </details>
              </nav>
            );
          },
          pre({ children, node }) {
            const code = node?.children.find((child) => child.type === 'element' && child.tagName === 'code');
            if (!code || code.type !== 'element') return <pre>{children}</pre>;
            const text = markdownNodeText(code).replace(/\n$/, '');
            const classes = code.properties.className;
            if (Array.isArray(classes) && classes.some((name) => String(name).toLowerCase() === 'language-mermaid')) {
              return <MermaidDiagram code={text} />;
            }
            return (
              <div className="group relative">
                <button
                  type="button"
                  onClick={() => void copy(text)}
                  aria-label={t('Kod bloğunu kopyala', 'Copy code block')}
                  className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-md border border-white/15 bg-[#161820] px-2 py-1 text-[11px] font-medium text-zinc-200 hover:bg-[#262935] focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-indigo-300 pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100"
                >
                  <Copy aria-hidden="true" className="size-3" />
                  {t('Kopyala', 'Copy')}
                </button>
                <pre className="pr-20!">{children}</pre>
              </div>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
});
