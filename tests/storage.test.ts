import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { afterAll, describe, expect, it } from 'vitest';
import {
  buildBlueprintZipBuffer,
  deleteSession,
  saveBlueprintToFolder,
  slugifyProjectName,
} from '../server/storage.ts';
import type { DebateSession } from '../server/types.ts';

describe('Storage, ZIP Export & AGENTS.md Bridge Generation', () => {
  const testSessionId = `cpt_unit_${Date.now().toString(36)}`;
  const tempExportDir = fs.mkdtempSync(path.join(os.tmpdir(), 'conceptus-export-test-'));

  afterAll(() => {
    deleteSession(testSessionId);
    fs.rmSync(tempExportDir, { recursive: true, force: true });
  });

  it('slugifies Turkish project names cleanly into ASCII paths', () => {
    expect(slugifyProjectName('OdakKalkanı & Şef Ürünü!')).toBe('odakkalkani-sef-urunu');
    expect(slugifyProjectName('   ')).toBe('conceptus-proje');
  });

  it('packages numbered MDs, MASTER_DECISION.md, README.md, PROJECT_CONTRACT.json, and Multi-IDE rules in ZIP & folder exports', async () => {
    const session: DebateSession = {
      id: testSessionId,
      title: 'Şef Tarifi',
      idea: 'Dolap tarif uygulaması',
      domain: 'app_product',
      constraints: '',
      contextText: '',
      seats: [],
      rounds: [],
      synthesis: {
        seatId: 'judge',
        provider: 'antigravity',
        model: 'gemini-4-neon-high',
        status: 'done',
        content: '# Master Karar\nPWA olarak geliştir.',
        startedAt: Date.now(),
      },
      blueprint: {
        provider: 'antigravity',
        model: 'gemini-4-neon-medium',
        depth: 'concise',
        startedAt: Date.now(),
        contract: {
          projectName: 'Şef Tarifi',
          stack: ['React 19', 'IndexedDB'],
          entities: ['PantryItem', 'RecipeCard'],
          routes: ['/pantry', '/recipes'],
          folderTree: ['src/features/pantry'],
          hardInvariants: ['Offline-first çalışmalı'],
          nonGoals: ['Sosyal ağ yok'],
          rawJson: JSON.stringify({ projectName: 'Şef Tarifi', entities: ['PantryItem', 'RecipeCard'] }, null, 2),
          generatedAt: Date.now(),
        },
        files: [
          {
            id: 'f1',
            filename: '01_PRODUCT_VISION.md',
            title: 'Ürün Vizyonu',
            purpose: 'Kapsam',
            status: 'done',
            content: '# 01 Product Vision\nNet kapsam.',
            provider: 'antigravity',
            model: 'gemini-4-neon-medium',
          },
          {
            id: 'f2',
            filename: '05_AGENTS_START_HERE.md',
            title: 'Ajan Başlangıç',
            purpose: 'Kurallar',
            status: 'done',
            content: '# 05 Agents Start Here\nHard invariants.',
            provider: 'codex',
            model: 'gpt-6-luna',
          },
          ...(['running', 'error', 'pending', 'aborted'] as const).map((status) => ({
            id: status, filename: status + '.md', title: status, purpose: 'Incomplete file',
            status, content: 'Partial content', provider: 'codex' as const, model: 'gpt-6-luna',
          })),
        ],
      },
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    // 1. Default ZIP export must stay universal & clean (NO .cursor/ or CLAUDE.md unless explicitly opted in!)
    const zipBuf = await buildBlueprintZipBuffer(session);
    const zip = await JSZip.loadAsync(zipBuf);
    const zipPaths = Object.keys(zip.files);
    expect(zipPaths.some((p) => p.endsWith('/README.md'))).toBe(true);
    expect(zipPaths.some((p) => p.endsWith('/AGENTS.md'))).toBe(true);
    expect(zipPaths.some((p) => p.endsWith('/PROJECT_CONTRACT.json'))).toBe(true);
    expect(zipPaths.some((p) => p.endsWith('/MASTER_DECISION.md'))).toBe(true);
    expect(zipPaths.some((p) => p.endsWith('/01_PRODUCT_VISION.md'))).toBe(true);
    expect(zipPaths.some((p) => p.endsWith('/05_AGENTS_START_HERE.md'))).toBe(true);
    expect(zipPaths.some((p) => p.endsWith('/CLAUDE.md'))).toBe(false);
    expect(zipPaths.some((p) => p.endsWith('/.cursor/rules/conceptus-architecture.mdc'))).toBe(false);
    const incompleteNames = ['running.md', 'error.md', 'pending.md', 'aborted.md'];
    for (const filename of incompleteNames) {
      expect(zipPaths.some((p) => p.endsWith('/' + filename))).toBe(false);
    }

    // 2. Default Folder export writes only universal files (6 total: 2 MDs + README + AGENTS + MASTER_DECISION + PROJECT_CONTRACT)
    fs.writeFileSync(path.join(tempExportDir, 'README.md'), 'Owner notes');
    const exported = saveBlueprintToFolder(session, tempExportDir);
    expect(fs.readFileSync(path.join(tempExportDir, 'README.md'), 'utf8')).toBe('Owner notes');
    expect(exported.fileCount).toBe(6);
    expect(fs.existsSync(path.join(exported.folderPath, 'AGENTS.md'))).toBe(true);
    expect(fs.existsSync(path.join(exported.folderPath, 'PROJECT_CONTRACT.json'))).toBe(true);
    expect(fs.existsSync(path.join(exported.folderPath, '01_PRODUCT_VISION.md'))).toBe(true);
    expect(fs.existsSync(path.join(exported.folderPath, 'CLAUDE.md'))).toBe(false);
    expect(fs.existsSync(path.join(exported.folderPath, '.cursor', 'rules', 'conceptus-architecture.mdc'))).toBe(false);
    for (const filename of incompleteNames) {
      expect(fs.existsSync(path.join(exported.folderPath, filename))).toBe(false);
    }

    const bridge = fs.readFileSync(path.join(exported.folderPath, 'AGENTS.md'), 'utf8');
    expect(bridge).toContain('01_PRODUCT_VISION.md');
    expect(bridge).toContain('05_AGENTS_START_HERE.md');
    expect(bridge).toContain('Offline-first çalışmalı');

    // 3. Explicit opt-in writes CLAUDE.md and .cursor/rules/conceptus-architecture.mdc cleanly
    session.blueprint!.files[0].content = 'Revised blueprint';
    const updated = saveBlueprintToFolder(session);
    expect(path.dirname(updated.folderPath)).toBe(tempExportDir);
    expect(updated.folderPath).not.toBe(exported.folderPath);
    const name = session.blueprint!.files[0].filename;
    expect(fs.readFileSync(path.join(updated.folderPath, name), 'utf8')).toBe('Revised blueprint');
    expect(fs.readFileSync(path.join(exported.folderPath, name), 'utf8')).not.toBe('Revised blueprint');

    const optInDir = fs.mkdtempSync(path.join(os.tmpdir(), 'conceptus-optin-test-'));
    try {
      const optInExport = saveBlueprintToFolder(session, optInDir, {
        includeClaudeMd: true,
        includeCursorRules: true,
      });
      expect(optInExport.fileCount).toBe(8);
      expect(fs.existsSync(path.join(optInExport.folderPath, 'CLAUDE.md'))).toBe(true);
      const cursorRule = fs.readFileSync(
        path.join(optInExport.folderPath, '.cursor', 'rules', 'conceptus-architecture.mdc'),
        'utf8'
      );
      expect(cursorRule).toContain('alwaysApply: true');
      expect(cursorRule).toContain('PantryItem');
    } finally {
      fs.rmSync(optInDir, { recursive: true, force: true });
    }
  });
});
