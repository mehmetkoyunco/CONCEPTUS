import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { LeftRail } from '../src/components/LeftRail.tsx';
import type { SessionSummary } from '../src/types.ts';

function renderRail(listStatus: 'loading' | 'ready' | 'error', sessions: SessionSummary[] = []) {
  return renderToStaticMarkup(createElement(LeftRail, {
    sessions, listStatus, onRetry: () => {}, activeSession: null, onSelectSession: () => {},
    onNewSession: () => {}, onDeleteSession: async () => {}, onCollapse: () => {},
  }));
}

it('distinguishes loading, empty history, and a failed request with a Retry control', () => {
  expect(renderRail('loading')).toContain('Oturumlar yükleniyor…');
  expect(renderRail('ready')).toContain('Henüz oturum yok.');
  const failure = renderRail('error');
  expect(failure).toContain('Oturumlar yüklenemedi.');
  expect(failure).toContain('Tekrar Dene');
  expect(failure).not.toContain('Henüz oturum yok.');
});

it('renders keyboard-native session and delete controls without showing confirmation initially', () => {
  const markup = renderRail('ready', [{
    id: 'release', title: 'Release Atlas', updatedAt: 10, createdAt: 1,
    domain: 'app_product', roundCount: 2, hasSynthesis: true, blueprintFileCount: 0, seatCount: 1,
  }]);
  expect(markup).toMatch(/<button[^>]*><span[^>]*>Release Atlas<\/span>/);
  expect(markup).toMatch(/<button[^>]*aria-expanded="false"[^>]*aria-label="Release Atlas oturumunu sil"/);
  expect(markup).toContain('Tamamlananlar');
  expect(markup).not.toContain('kalıcı olarak silinsin mi?');
});
