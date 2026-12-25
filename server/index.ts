import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { Server } from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';
import cors from 'cors';
import express from 'express';

const execFileAsync = promisify(execFile);
import { lintBlueprintPack } from './blueprintLinter.ts';
import { analyzeIdeaComplexity, estimateSessionBudget } from './complexity.ts';
import { discoverProviders, prewarmProviders } from './discovery.ts';
import {
  clearAllCooldowns,
  getFallbackPolicy,
  listActiveCooldowns,
  reloadFallbackStateFromDisk,
  setFallbackPolicy,
} from './fallback.ts';
import { detectInstalledIdes, openFolderInIde } from './ideLauncher.ts';
import { getProviderPoolsHealth, probeProviderPools } from './quotaProbe.ts';
import {
  abortAndWait,
  clarifyRawIdea,
  extractDecisionGates,
  forkSessionScenario,
  getLiveSession,
  getRunStatus,
  isSessionRunning,
  regenerateBlueprintFile,
  retryFailedBlueprintFiles,
  runBlueprintAudit,
  runBlueprintLint,
  startAutoPilot,
  startBlueprintGeneration,
  startFixBlueprintIssues,
  startMasterSynthesis,
  startNextRound,
  startRedTeamRound,
  startTargetedChallenge,
  subscribeSessionEvents,
  suggestBlueprintPlan,
} from './orchestrator.ts';
import { getDefaultBlueprintPlan } from './prompts.ts';
import { scanLocalRepo } from './repoContext.ts';
import {
  buildBlueprintZipBuffer,
  deleteSession,
  exportSessionMarkdown,
  listSessions,
  loadSession,
  saveBlueprintToFolder,
  saveSession,
  slugifyProjectName,
} from './storage.ts';
import {
  APP_VERSION,
  checkForUpdates,
  runLocalGitSelfUpdate,
} from './updater.ts';
import type {
  CaliberPreference,
  CodingToolId,
  ComplexityLevel,
  DebateSession,
  DecisionGate,
  DomainMode,
  EffortLevel,
  IdeId,
  ProjectMode,
  ProviderId,
  RepoSnapshotMeta,
  SeatConfig,
  SeatRole,
} from './types.ts';

const app = express();
const accessKey = crypto.randomBytes(32).toString("hex");
const downloadKey = crypto.randomBytes(32).toString('hex');
let serverHostPort = 0;
const PORT = Number(process.env.PORT || 3847);

export const MAX_SEATS = 6;
const ALLOWED_PROVIDERS = new Set<ProviderId>(['claude', 'antigravity', 'codex', 'gemini']);
const ALLOWED_ROLES = new Set<SeatRole>([
  'general',
  'chief_architect',
  'product_ux',
  'risk_auditor',
  'growth_strategist',
  'mvp_pragmatist',
  'root_cause',
  'custom',
]);
const ALLOWED_EFFORTS = new Set<EffortLevel>(['default', 'low', 'medium', 'high', 'max']);

// Strictly port-pinned origin allowlist (blocks foreign localhost ports like localhost:3000 too!)
const allowedOrigins = new Set<string>();

function registerAllowedOriginsForPort(actualPort: number) {
  allowedOrigins.clear();
  allowedOrigins.add(`http://127.0.0.1:${actualPort}`);
  allowedOrigins.add(`http://localhost:${actualPort}`);
  // Only allow Vite dev server origin during non-packaged local development
  if (process.env.CONCEPTUS_EMBEDDED !== '1' && process.argv.includes('--vite-dev')) {
    allowedOrigins.add('http://127.0.0.1:5173');
    allowedOrigins.add('http://localhost:5173');
  }
}

export function isAllowedOrigin(origin: string): boolean {
  return allowedOrigins.has(origin.trim().toLowerCase());
}

export function validateSeatsInput(
  raw: unknown
): { ok: true; seats: SeatConfig[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'Ajan koltukları geçerli bir liste olmalıdır.' };
  }
  if (raw.length > MAX_SEATS) {
    return { ok: false, error: `En fazla ${MAX_SEATS} ajan koltuğu tanımlanabilir.` };
  }
  const clean: SeatConfig[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object') {
      return { ok: false, error: `Geçersiz ajan koltuğu tanımı (#${i + 1}).` };
    }
    const obj = item as Record<string, unknown>;
    const provider = String(obj.provider || '').trim() as ProviderId;
    if (!ALLOWED_PROVIDERS.has(provider)) {
      return { ok: false, error: `Desteklenmeyen sağlayıcı: ${provider || 'boş'}` };
    }
    const model = String(obj.model || '').trim().slice(0, 120);
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._:/@+-]{0,119}$/.test(model)) {
      return { ok: false, error: `Ajan koltuğu #${i + 1} için geçerli model adı gerekli.` };
    }
    const roleRaw = String(obj.role || 'general').trim() as SeatRole;
    const role: SeatRole = ALLOWED_ROLES.has(roleRaw) ? roleRaw : 'general';
    const effortRaw = String(obj.effort || 'default').trim() as EffortLevel;
    const effort: EffortLevel = ALLOWED_EFFORTS.has(effortRaw) ? effortRaw : 'default';
    clean.push({
      id:
        typeof obj.id === 'string' && obj.id.trim()
          ? obj.id.trim().slice(0, 64)
          : `seat_${i + 1}`,
      label:
        typeof obj.label === 'string' && obj.label.trim()
          ? obj.label.trim().slice(0, 80)
          : `${provider} #${i + 1}`,
      provider,
      model,
      role,
      customRoleTitle:
        typeof obj.customRoleTitle === 'string'
          ? obj.customRoleTitle.trim().slice(0, 80) || undefined
          : undefined,
      customRolePrompt:
        typeof obj.customRolePrompt === 'string'
          ? obj.customRolePrompt.trim().slice(0, 1500) || undefined
          : undefined,
      effort,
      economyMode: Boolean(obj.economyMode),
      enabled: obj.enabled !== false,
    });
  }
  if (new Set(clean.map((seat) => seat.id)).size !== clean.length)
    return { ok: false, error: 'Koltuk kimlikleri benzersiz olmalıdır.' };
  return { ok: true, seats: clean };
}

export function validateDecisionGatesInput(
  raw: unknown
): { ok: true; gates: DecisionGate[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'Karar kapıları geçerli bir liste olmalıdır.' };
  }
  if (raw.length > 8) {
    return { ok: false, error: 'En fazla 8 karar kapısı kaydedilebilir.' };
  }
  const clean: DecisionGate[] = [];
  for (let i = 0; i < raw.length; i++) {
    const g = raw[i];
    if (!g || typeof g !== 'object') {
      return { ok: false, error: `Geçersiz karar kapısı (#${i + 1}).` };
    }
    const obj = g as Record<string, unknown>;
    const question = typeof obj.question === 'string' ? obj.question.trim().slice(0, 400) : '';
    if (!question || !Array.isArray(obj.options) || obj.options.length < 1) {
      return { ok: false, error: `Karar kapısı #${i + 1} eksik soru veya seçenek içeriyor.` };
    }
    const options = obj.options.slice(0, 6).map((opt: any, oIdx: number) => ({
      id:
        typeof opt?.id === 'string' && opt.id.trim()
          ? opt.id.trim().slice(0, 16)
          : String.fromCharCode(65 + oIdx),
      label: String(opt?.label || '').trim().slice(0, 180),
      tradeoff: String(opt?.tradeoff || '').trim().slice(0, 320),
    }));
    clean.push({
      id:
        typeof obj.id === 'string' && obj.id.trim()
          ? obj.id.trim().slice(0, 48)
          : `gate_${i + 1}`,
      question,
      recommendation:
        typeof obj.recommendation === 'string'
          ? obj.recommendation.trim().slice(0, 16)
          : undefined,
      options,
      selectedOptionId:
        typeof obj.selectedOptionId === 'string'
          ? obj.selectedOptionId.trim().slice(0, 16) || undefined
          : undefined,
      customNote:
        typeof obj.customNote === 'string'
          ? obj.customNote.trim().slice(0, 500) || undefined
          : undefined,
    });
  }
  return { ok: true, gates: clean };
}

// Hardened local security headers (prevents clickjacking, MIME sniffing, XSS data exfiltration)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self';"
  );
  next();
});

// Guard /api/* routes against both external sites AND foreign localhost ports
app.use('/api', (req, res, next) => {
  const origin = req.headers.origin;
  if (origin && !isAllowedOrigin(origin)) {
    res.status(403).json({
      error: 'Yetkisiz kaynaktan (farklı domain veya farklı localhost portu) CONCEPTUS API çağrısı engellendi.',
    });
    return;
  }
  const host = req.headers.host;
  if (host !== '127.0.0.1:' + serverHostPort && host !== 'localhost:' + serverHostPort) {
    res.status(403).json({ error: 'Geçersiz yerel sunucu adresi.' });
    return;
  }
  const linkRequest = req.method === 'GET' && /^\/sessions\/[\w-]+\/(events|export|blueprint\.zip)$/.test(req.path);
  if (req.path !== '/health' && req.get('authorization') !== 'Bearer ' + accessKey &&
      !(linkRequest && req.query.access === downloadKey)) {
    res.status(401).json({ error: 'Başlatıcıdaki erişim bağlantısını açın.' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  next();
});

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || isAllowedOrigin(origin)) {
        callback(null, true);
      } else {
        callback(null, false);
      }
    },
  })
);
app.use(express.json({ limit: '6mb' }));

// Health check endpoint (used by CLI launcher, Electron desktop & diagnostics)
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    name: 'CONCEPTUS',
    version: APP_VERSION,
    uptimeSec: Math.round(process.uptime()),
  });
});

// Auto-Update Check (Zero-telemetry GitHub Releases latest version check)
app.get('/api/update/check', async (req, res) => {
  try {
    const force = req.query.force === '1' || req.query.force === 'true';
    const result = await checkForUpdates(force);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Güncelleme kontrolü başarısız oldu.' });
  }
});

// Safe 1-Click Local Web Self-Updater (git pull --ff-only + conditional npm install + vite build)
app.post('/api/update/self-update', async (_req, res) => {
  try {
    const result = await runLocalGitSelfUpdate();
    res.status(result.ok ? 200 : 409).json(result);
  } catch (err: any) {
    res.status(500).json({
      ok: false,
      restartRequired: false,
      message: err?.message || 'Otomatik güncelleme çalıştırılamadı.',
    });
  }
});

// Instant 0-Token Idea Complexity & Budget Estimator (<5ms)
app.post('/api/idea/analyze', (req, res) => {
  const idea = String(req.body?.idea || '');
  const constraints = String(req.body?.constraints || '');
  const contextText = String(req.body?.contextText || '');
  const domain = (req.body?.domain || 'app_product') as DomainMode;
  const caliberOverride = req.body?.caliber as CaliberPreference | undefined;
  const seatCountOverride = Number(req.body?.seatCount || 0);

  const complexity = analyzeIdeaComplexity({ idea, constraints, contextText, domain });
  const caliber: CaliberPreference =
    caliberOverride === 'flagship' || caliberOverride === 'hybrid' || caliberOverride === 'economy'
      ? caliberOverride
      : complexity.recommendedCaliber;
  const budget = estimateSessionBudget({
    seatCount: seatCountOverride > 0 ? seatCountOverride : complexity.recommendedSeatCount,
    blueprintFileCount: complexity.recommendedFileCount,
    caliber,
  });

  res.json({ complexity, budget });
});

// Providers & Models (instant cached boot + active quota cooldowns + fallback policy + pool health)
app.get('/api/providers', async (req, res) => {
  try {
    const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const providers = await discoverProviders(refresh);
    res.json({
      providers,
      cooldowns: listActiveCooldowns(),
      fallbackPolicy: getFallbackPolicy(),
      poolHealth: getProviderPoolsHealth(providers),
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Sağlayıcılar okunamadı.' });
  }
});

// 0-Token instant snapshot of all quota pools (auth + cooldown + recent probe)
app.get('/api/providers/health', async (_req, res) => {
  try {
    const providers = await discoverProviders(false);
    res.json({
      poolHealth: getProviderPoolsHealth(providers),
      cooldowns: listActiveCooldowns(),
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Kota sağlığı okunamadı.' });
  }
});

// Live parallel 1-word quota probe across installed pools
app.post('/api/providers/probe', async (req, res) => {
  try {
    const providers = await discoverProviders(false);
    const pools = Array.isArray(req.body?.pools)
      ? req.body.pools.map((x: unknown) => String(x))
      : undefined;
    const poolHealth = await probeProviderPools(providers, pools);
    res.json({
      poolHealth,
      cooldowns: listActiveCooldowns(),
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Kota testi çalıştırılamadı.' });
  }
});

// Update user fallback policy (quality_auto | custom | ask + preferred backup agent)
app.put('/api/settings/fallback', (req, res) => {
  try {
    const updated = setFallbackPolicy(req.body || {});
    res.json({ fallbackPolicy: updated });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Yedek model ayarı kaydedilemedi.' });
  }
});

// Clear quota circuit-breaker cooldowns manually (e.g., after quota resets)
app.post('/api/providers/reset-cooldowns', async (_req, res) => {
  clearAllCooldowns();
  const providers = await discoverProviders(false).catch(() => []);
  res.json({
    ok: true,
    cooldowns: [],
    poolHealth: getProviderPoolsHealth(providers),
  });
});

// Fast Idea Clarifier (3-4 crisp multiple-choice questions for raw user thoughts)
app.post('/api/idea/clarify', async (req, res) => {
  try {
    const idea = String(req.body?.idea || '').trim();
    const domain = (req.body?.domain || 'app_product') as DomainMode;
    const language: 'tr' | 'en' = req.body?.language === 'en' ? 'en' : 'tr';
    if (idea.length < 10) {
      res.status(400).json({ error: 'Fikrini en az birkaç kelimeyle yazmalısın.' });
      return;
    }

    let provider = req.body?.provider;
    let model = req.body?.model;

    if (!provider || !model) {
      const providers = await discoverProviders(false);
      const agy = providers.find((p) => p.id === 'antigravity' && p.installed);
      const claude = providers.find((p) => p.id === 'claude' && p.installed);
      const codex = providers.find((p) => p.id === 'codex' && p.installed);
      if (agy) {
        provider = 'antigravity';
        model =
          agy.models.find((m) => m.id === 'gemini-3.8-flash-low')?.id ||
          agy.models.find((m) => m.id === 'gemini-3.8-flash-medium')?.id ||
          agy.models[1]?.id ||
          'auto';
      } else if (claude) {
        provider = 'claude';
        model = 'haiku';
      } else if (codex) {
        provider = 'codex';
        model = codex.models[1]?.id || 'default';
      } else {
        res.status(400).json({ error: 'Kurulu CLI aracı bulunamadı.' });
        return;
      }
    }

    const preAnalysis = analyzeIdeaComplexity({ idea, domain });
    const result = await clarifyRawIdea({
      idea,
      domain,
      language,
      missingSpecs: preAnalysis.missingSpecs,
      provider,
      model,
    });
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Fikir netleştirme soruları üretilemedi.' });
  }
});

// Native OS Folder Picker (Windows + macOS + Linux)
app.post('/api/system/pick-folder', async (req, res) => {
  try {
    const description = String(req.body?.title || 'CONCEPTUS — Proje Klasörü Seç').replace(/['"]/g, '');
    let folderPath: string | null = null;

    if (process.platform === 'win32') {
      const scriptPath = path.resolve(process.cwd(), 'server', 'pick-folder.ps1');
      const { stdout } = await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-STA',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          scriptPath,
          '-Title',
          description,
        ],
        { timeout: 120_000, windowsHide: true }
      );
      folderPath = stdout.trim() || null;
    } else if (process.platform === 'darwin') {
      const { stdout } = await execFileAsync(
        'osascript',
        ['-e', 'on run argv', '-e', 'return POSIX path of (choose folder with prompt (item 1 of argv))', '-e', 'end run', '--', description],
        { timeout: 120_000 }
      );
      folderPath = stdout.trim() || null;
    } else {
      const { stdout } = await execFileAsync(
        'zenity',
        ['--file-selection', '--directory', `--title=${description}`],
        { timeout: 120_000 }
      );
      folderPath = stdout.trim() || null;
    }

    res.json({ folderPath, cancelled: !folderPath });
  } catch (err: any) {
    // macOS/Linux user cancel returns non-zero exit code
    if (String(err?.message || '').includes('User canceled') || err?.code === 1) {
      res.json({ folderPath: null, cancelled: true });
      return;
    }
    res.status(500).json({ error: err?.message || 'Klasör seçici açılamadı.' });
  }
});

// Detect locally installed AI coding IDEs (Antigravity, Cursor, VS Code) — read-only
app.get('/api/system/ides', async (req, res) => {
  try {
    const force = req.query.refresh === '1';
    const ides = await detectInstalledIdes(force);
    res.json({ ides });
  } catch {
    res.status(500).json({ error: 'Kod editörleri algılanamadı.' });
  }
});

// Open a validated local directory in an allowlisted IDE or OS Explorer
app.post('/api/system/open-ide', async (req, res) => {
  try {
    const folderPath = String(req.body?.folderPath || '').trim();
    const ide = String(req.body?.ide || 'explorer').trim() as IdeId | 'explorer';
    const result = await openFolderInIde(folderPath, ide);
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'IDE açılamadı.' });
      return;
    }
    res.json({ ok: true });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'IDE açılamadı.' });
  }
});

// Local Repo Context Scanner (read-only + secret filtered)
app.post('/api/repo/scan', (req, res) => {
  try {
    const folderPath = String(req.body?.folderPath || '').trim();
    if (!folderPath) {
      res.status(400).json({ error: 'Lütfen taranacak proje klasör yolunu gir.' });
      return;
    }
    const result = scanLocalRepo(folderPath);
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Klasör taranamadı.' });
  }
});

// Default MD Blueprint plan per domain (+ optional XL complexity or existing_feature mode)
app.get('/api/blueprint/defaults/:domain', (req, res) => {
  const domain = req.params.domain as DomainMode;
  const complexity = req.query.complexity as ComplexityLevel | undefined;
  const projectMode: ProjectMode =
    req.query.mode === 'existing_feature' ? 'existing_feature' : 'new_app';
  res.json({ files: getDefaultBlueprintPlan(domain, complexity, projectMode) });
});

// List sessions
app.get('/api/sessions', (_req, res) => {
  res.json({ sessions: listSessions() });
});

// Create session
app.post('/api/sessions', (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const {
      title,
      idea,
      domain = 'app_product',
      projectMode = 'new_app',
      targetCodingTools,
      language = 'tr',
      caliber,
      constraints = '',
      contextText = '',
      repoMeta,
      seats = [],
    } = body as Record<string, unknown>;

    if (typeof idea !== 'string' || !idea.trim()) {
      res.status(400).json({ error: 'Lütfen tartışılacak fikri veya problemi metin olarak yaz.' });
      return;
    }
    if (title !== undefined && typeof title !== 'string') {
      res.status(400).json({ error: 'Proje başlığı geçerli bir metin olmalıdır.' });
      return;
    }
    if (constraints !== undefined && typeof constraints !== 'string') {
      res.status(400).json({ error: 'Kısıtlar alanı geçerli bir metin olmalıdır.' });
      return;
    }
    if (contextText !== undefined && typeof contextText !== 'string') {
      res.status(400).json({ error: 'Bağlam alanı geçerli bir metin olmalıdır.' });
      return;
    }
    const seatsCheck = validateSeatsInput(seats);
    if (!seatsCheck.ok) {
      res.status(400).json({ error: seatsCheck.error });
      return;
    }

    const cleanIdea = idea.trim().slice(0, 40_000);
    const cleanConstraints = String(constraints || '').trim().slice(0, 40_000);
    const cleanContext = String(contextText || '').trim().slice(0, 200_000);
    const allowedDomains: DomainMode[] = [
      'app_product',
      'tech_project',
      'problem_solving',
      'strategy_general',
    ];
    const safeDomain: DomainMode = allowedDomains.includes(domain as DomainMode)
      ? (domain as DomainMode)
      : 'app_product';
    const safeLang: 'tr' | 'en' = language === 'en' ? 'en' : 'tr';

    const cleanTitle =
      (typeof title === 'string' && title.trim().slice(0, 120)) ||
      cleanIdea.split(/\r?\n/)[0].slice(0, 64) ||
      (safeLang === 'en' ? 'New Idea Session' : 'Yeni Fikir Oturumu');

    const complexity = analyzeIdeaComplexity({
      idea: cleanIdea,
      constraints: cleanConstraints,
      contextText: cleanContext,
      domain: safeDomain,
    });

    const allowedTools: CodingToolId[] = ['antigravity', 'claude_code', 'cursor', 'codex'];
    const cleanCodingTools = Array.isArray(targetCodingTools)
      ? Array.from(
          new Set(
            targetCodingTools.filter((t): t is CodingToolId =>
              allowedTools.includes(t as CodingToolId)
            )
          )
        )
      : undefined;

    const safeCaliber: CaliberPreference =
      caliber === 'flagship' || caliber === 'hybrid' || caliber === 'economy'
        ? caliber
        : complexity.recommendedCaliber;

    const session: DebateSession = {
      id: `cpt_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      title: cleanTitle,
      idea: cleanIdea,
      domain: safeDomain,
      projectMode: projectMode === 'existing_feature' ? 'existing_feature' : 'new_app',
      targetCodingTools: cleanCodingTools && cleanCodingTools.length > 0 ? cleanCodingTools : undefined,
      language: safeLang,
      complexity,
      caliber: safeCaliber,
      constraints: cleanConstraints,
      contextText: cleanContext,
      repoMeta: repoMeta as RepoSnapshotMeta | undefined,
      allowedProviders: body.limitProviders === true
        ? [...new Set(seatsCheck.seats.filter((seat) => seat.enabled).map((seat) => seat.provider))]
        : undefined,
      seats: seatsCheck.seats,
      rounds: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    saveSession(session);
    res.status(201).json({ session });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Oturum oluşturulamadı.' });
  }
});

app.use('/api/sessions/:id', (req, res, next) => {
  if (!/^[\w-]+$/.test(req.params.id)) {
    res.status(400).json({ error: 'Geçersiz oturum kimliği.' });
    return;
  }
  if (isSessionRunning(req.params.id) && !['GET', 'HEAD', 'DELETE'].includes(req.method) && req.path !== '/abort') {
    res.status(409).json({ error: 'Oturumda işlem sürüyor. Tamamlandığında yeniden deneyin.' });
    return;
  }
  next();
});

// Get session (prefers live in-memory streaming session during an active run)
app.get('/api/sessions/:id', (req, res) => {
  const session = getLiveSession(req.params.id) || loadSession(req.params.id);
  if (!session) {
    res.status(404).json({ error: 'Oturum bulunamadı.' });
    return;
  }
  res.json({ session, ...getRunStatus(session.id) });
});

// Update seats / metadata (runtime validated)
app.patch('/api/sessions/:id', (req, res) => {
  const session = loadSession(req.params.id);
  if (!session) {
    res.status(404).json({ error: 'Oturum bulunamadı.' });
    return;
  }
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const { seats, title, constraints, contextText } = body as Record<string, unknown>;
  if (seats !== undefined) {
    const seatsCheck = validateSeatsInput(seats);
    if (!seatsCheck.ok) {
      res.status(400).json({ error: seatsCheck.error });
      return;
    }
    session.seats = seatsCheck.seats;
  }
  if (title !== undefined) {
    if (typeof title !== 'string') {
      res.status(400).json({ error: 'Başlık metin olmalıdır.' });
      return;
    }
    if (title.trim()) session.title = title.trim().slice(0, 120);
  }
  if (constraints !== undefined) {
    if (typeof constraints !== 'string') {
      res.status(400).json({ error: 'Kısıtlar metin olmalıdır.' });
      return;
    }
    session.constraints = constraints.slice(0, 40_000);
  }
  if (contextText !== undefined) {
    if (typeof contextText !== 'string') {
      res.status(400).json({ error: 'Bağlam metin olmalıdır.' });
      return;
    }
    session.contextText = contextText.slice(0, 200_000);
  }
  saveSession(session);
  res.json({ session });
});

// Save locked user choices on Decision Gates (runtime validated)
app.patch('/api/sessions/:id/decisions', (req, res) => {
  const session = loadSession(req.params.id);
  if (!session || !session.synthesis) {
    res.status(404).json({ error: 'Master Karar bulunamadı.' });
    return;
  }
  const rawGates = req.body?.decisionGates;
  if (rawGates !== undefined) {
    const check = validateDecisionGatesInput(rawGates);
    if (!check.ok) {
      res.status(400).json({ error: check.error });
      return;
    }
    session.synthesis.decisionGates = check.gates;
    saveSession(session);
  }
  res.json({ synthesis: session.synthesis });
});

// Extract Decision Gates + Evolution Highlights for older sessions
app.post('/api/sessions/:id/decisions/extract', async (req, res) => {
  try {
    const { provider, model } = req.body || {};
    if (!provider || !model) {
      res.status(400).json({ error: 'Model seçilmelidir.' });
      return;
    }
    const synthesis = await extractDecisionGates(req.params.id, { provider, model });
    res.json({ synthesis });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Karar kapıları çıkarılamadı.' });
  }
});

// Delete session
app.delete('/api/sessions/:id', async (req, res) => {
  await abortAndWait(req.params.id);
  const ok = deleteSession(req.params.id);
  res.json({ ok });
});

// SSE live stream (sends live in-memory snapshot so browser refresh mid-stream preserves deltas)
app.get('/api/sessions/:id/events', (req, res) => {
  const session = getLiveSession(req.params.id) || loadSession(req.params.id);
  if (!session) {
    res.status(404).json({ error: 'Oturum bulunamadı.' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  res.write(
    `data: ${JSON.stringify({
      type: 'session_snapshot',
      session,
      ...getRunStatus(session.id),
    })}\n\n`
  );

  subscribeSessionEvents(session.id, res);

  const ping = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(ping);
    }
  }, 20_000);

  res.on('close', () => clearInterval(ping));
});

// Start Auto-Pilot (Round 1 -> Round 2 -> Master Karar automatically)
app.post('/api/sessions/:id/autopilot', async (req, res) => {
  try {
    const { seats, judge } = req.body || {};
    if (!judge?.provider || !judge?.model || !ALLOWED_PROVIDERS.has(judge.provider)) {
      res.status(400).json({ error: 'Oto-Pilot için geçerli hakem sağlayıcı ve model gereklidir.' });
      return;
    }
    let validatedSeats: SeatConfig[] | undefined;
    if (seats !== undefined) {
      const check = validateSeatsInput(seats);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      validatedSeats = check.seats;
    }
    const result = await startAutoPilot(req.params.id, { seats: validatedSeats, judge });
    res.status(202).json(result);
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Oto-Pilot başlatılamadı.' });
  }
});

// Start next debate round
app.post('/api/sessions/:id/rounds', async (req, res) => {
  try {
    const { userGuidance, seats } = req.body || {};
    if (userGuidance !== undefined && typeof userGuidance !== 'string') {
      res.status(400).json({ error: 'Tur yönlendirmesi geçerli bir metin olmalıdır.' });
      return;
    }
    let validatedSeats: SeatConfig[] | undefined;
    if (seats !== undefined) {
      const check = validateSeatsInput(seats);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      validatedSeats = check.seats;
    }
    const result = await startNextRound(req.params.id, userGuidance, validatedSeats);
    res.status(202).json(result);
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Tur başlatılamadı.' });
  }
});

// War Room: 1-Click Red-Team / Devil's Advocate Stress Test
app.post('/api/sessions/:id/red-team', async (req, res) => {
  try {
    const result = await startRedTeamRound(req.params.id, {
      seatId: req.body?.seatId ? String(req.body.seatId) : undefined,
    });
    res.status(202).json(result);
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Red-Team saldırısı başlatılamadı.' });
  }
});

// War Room: Targeted Live Chair Challenge (@Agent or @All)
app.post('/api/sessions/:id/challenge', async (req, res) => {
  try {
    const question = String(req.body?.question || '').trim();
    const targetSeatId = req.body?.targetSeatId ? String(req.body.targetSeatId) : undefined;
    const result = await startTargetedChallenge(req.params.id, { question, targetSeatId });
    res.status(202).json(result);
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Canlı müdahale başlatılamadı.' });
  }
});

// War Room: Fork session into a parallel What-If scenario
app.post('/api/sessions/:id/fork', (req, res) => {
  try {
    const forked = forkSessionScenario(req.params.id, {
      forkLabel: req.body?.forkLabel ? String(req.body.forkLabel) : undefined,
      extraConstraint: req.body?.extraConstraint ? String(req.body.extraConstraint) : undefined,
    });
    res.status(201).json({ session: forked });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Senaryo çatallanamadı.' });
  }
});

// Start Master Synthesis
app.post('/api/sessions/:id/synthesize', async (req, res) => {
  try {
    const { provider, model, effort, seatId } = req.body || {};
    if (!provider || !model) {
      res.status(400).json({ error: 'Hakem sağlayıcı ve model seçilmelidir.' });
      return;
    }
    const result = await startMasterSynthesis(req.params.id, {
      seatId,
      provider,
      model,
      effort,
    });
    res.status(202).json(result);
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Master Karar başlatılamadı.' });
  }
});

// AI Suggest tailored MD blueprint file plan
app.post('/api/sessions/:id/blueprint/suggest', async (req, res) => {
  try {
    const { provider, model } = req.body || {};
    if (!provider || !model) {
      res.status(400).json({ error: 'Planlayıcı model seçilmelidir.' });
      return;
    }
    const files = await suggestBlueprintPlan(req.params.id, { provider, model });
    res.json({ files });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Dosya planı önerilemedi.' });
  }
});

// Generate MD Blueprint Pack (single-wave parallel + multi-model + depth)
app.post('/api/sessions/:id/blueprint/generate', async (req, res) => {
  try {
    const { provider, model, effort, depth, files } = req.body || {};
    if (!provider || !model || !Array.isArray(files)) {
      res.status(400).json({ error: 'Sağlayıcı, model ve dosya listesi gereklidir.' });
      return;
    }
    const blueprint = await startBlueprintGeneration(req.params.id, {
      provider,
      model,
      effort,
      depth,
      files,
    });
    res.status(202).json({ blueprint });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'MD paketi başlatılamadı.' });
  }
});

// Instant 0-Token Local Deterministic Blueprint Linter
app.post('/api/sessions/:id/blueprint/lint', (req, res) => {
  try {
    const lint = runBlueprintLint(req.params.id);
    res.json({ lint });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Yerel doğrulama çalıştırılamadı.' });
  }
});

// Cross-Agent QA Consistency Audit on generated MD Pack
app.post('/api/sessions/:id/blueprint/audit', async (req, res) => {
  try {
    const { provider, model } = req.body || {};
    if (!provider || !model) {
      res.status(400).json({ error: 'Denetçi model seçilmelidir.' });
      return;
    }
    const audit = await runBlueprintAudit(req.params.id, { provider, model });
    res.json({ audit });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'QA denetimi başarısız oldu.' });
  }
});

// 1-Click Surgical Fix for selected QA issues
app.post('/api/sessions/:id/blueprint/fix', async (req, res) => {
  try {
    const { issueIds, provider, model } = req.body || {};
    if (!Array.isArray(issueIds) || issueIds.length === 0 || !provider || !model) {
      res.status(400).json({ error: 'Sorun listesi ve model gereklidir.' });
      return;
    }
    const result = await startFixBlueprintIssues(req.params.id, {
      issueIds,
      provider,
      model,
    });
    res.status(202).json(result);
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Düzeltme başlatılamadı.' });
  }
});

// 1-Click Retry ONLY failed/missing MD files with automatic quota fallback
app.post('/api/sessions/:id/blueprint/retry-failed', async (req, res) => {
  try {
    const result = await retryFailedBlueprintFiles(req.params.id, req.body || {});
    res.status(202).json(result);
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Eksik dosyalar tamamlanamadı.' });
  }
});

// Regenerate a single MD file (with optional custom revision note)
app.post('/api/sessions/:id/blueprint/files/:fileId/regenerate', async (req, res) => {
  try {
    const { provider, model, effort, depth, revisionNote } = req.body || {};
    if (!provider || !model) {
      res.status(400).json({ error: 'Sağlayıcı ve model seçilmelidir.' });
      return;
    }
    const file = await regenerateBlueprintFile(req.params.id, req.params.fileId, {
      provider,
      model,
      effort,
      depth,
      revisionNote: typeof revisionNote === 'string' ? revisionNote : undefined,
    });
    res.status(202).json({ file });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Dosya yeniden üretilemedi.' });
  }
});

// Inline edit a generated MD file
app.patch('/api/sessions/:id/blueprint/files/:fileId', (req, res) => {
  const session = loadSession(req.params.id);
  if (!session || !session.blueprint) {
    res.status(404).json({ error: 'MD paketi bulunamadı.' });
    return;
  }
  const file = session.blueprint.files.find((f) => f.id === req.params.fileId);
  if (!file) {
    res.status(404).json({ error: 'Dosya bulunamadı.' });
    return;
  }
  if (typeof req.body?.content === 'string') {
    file.content = req.body.content;
    session.blueprint.lint = lintBlueprintPack(session);
    saveSession(session);
  }
  res.json({ file, lint: session.blueprint.lint });
});

// Download all generated MD files as a .zip pack
app.get('/api/sessions/:id/blueprint.zip', async (req, res) => {
  try {
    const session = loadSession(req.params.id);
    if (!session) {
      res.status(404).json({ error: 'Oturum bulunamadı.' });
      return;
    }
    const includeClaudeMd =
      req.query.claude !== undefined
        ? req.query.claude === '1'
        : req.query.ide === '1'
          ? true
          : undefined;
    const includeCursorRules =
      req.query.cursor !== undefined
        ? req.query.cursor === '1'
        : req.query.ide === '1'
          ? true
          : undefined;
    const includeAntigravityRules =
      req.query.antigravity !== undefined ? req.query.antigravity === '1' : undefined;
    const buf = await buildBlueprintZipBuffer(session, {
      includeClaudeMd,
      includeCursorRules,
      includeAntigravityRules,
    });
    const slug = slugifyProjectName(session.title);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${slug}-md-paketi.zip"`);
    res.send(buf);
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'ZIP oluşturulamadı.' });
  }
});

// Save MD Pack directly to local exports folder, linked project folder, or user-picked folder
app.post('/api/sessions/:id/blueprint/save-folder', (req, res) => {
  try {
    const session = loadSession(req.params.id);
    if (!session) {
      res.status(404).json({ error: 'Oturum bulunamadı.' });
      return;
    }
    let targetPath: string | undefined = req.body?.folderPath
      ? String(req.body.folderPath).trim()
      : undefined;
    if (req.body?.useLinkedRepo && session.repoMeta?.folderPath) {
      const root = fs.realpathSync(session.repoMeta.folderPath);
      const docs = path.join(root, 'docs');
      if (fs.existsSync(docs) && fs.realpathSync(docs) !== docs)
        throw new Error('Bağlı projenin docs klasörü sembolik bağlantı içeriyor.');
      targetPath = path.join(docs, 'conceptus');
      if (fs.existsSync(targetPath) && fs.realpathSync(targetPath) !== targetPath)
        throw new Error('Hedef klasör sembolik bağlantı içeriyor.');
    }
    const includeClaudeMd =
      req.body?.includeClaudeMd !== undefined
        ? Boolean(req.body.includeClaudeMd)
        : req.body?.includeIdeRules !== undefined
          ? Boolean(req.body.includeIdeRules)
          : undefined;
    const includeCursorRules =
      req.body?.includeCursorRules !== undefined
        ? Boolean(req.body.includeCursorRules)
        : req.body?.includeIdeRules !== undefined
          ? Boolean(req.body.includeIdeRules)
          : undefined;
    const includeAntigravityRules =
      req.body?.includeAntigravityRules !== undefined
        ? Boolean(req.body.includeAntigravityRules)
        : undefined;
    const result = saveBlueprintToFolder(session, targetPath, {
      includeClaudeMd,
      includeCursorRules,
      includeAntigravityRules,
    });
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Klasöre kaydedilemedi.' });
  }
});

// Abort running round, synthesis, autopilot, or blueprint
app.post('/api/sessions/:id/abort', async (req, res) => {
  const aborted = await abortAndWait(req.params.id);
  res.json({ aborted });
});

// Export full debate report as single Markdown
app.get('/api/sessions/:id/export', (req, res) => {
  const session = loadSession(req.params.id);
  if (!session) {
    res.status(404).json({ error: 'Oturum bulunamadı.' });
    return;
  }
  const md = exportSessionMarkdown(session);
  const slug = slugifyProjectName(session.title);
  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${slug}-rapor.md"`);
  res.send(md);
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

let staticMounted = false;

export function mountFrontendStatic(customDistDir?: string) {
  if (staticMounted) return;
  const resolvedDist = customDistDir
    ? path.resolve(customDistDir)
    : path.resolve(process.cwd(), 'dist');

  if (fs.existsSync(resolvedDist)) {
    staticMounted = true;
    app.use(express.static(resolvedDist));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(resolvedDist, 'index.html'));
    });
  }
}

export async function startConceptusServer(options?: {
  port?: number;
  distDir?: string;
}): Promise<{ server: Server; port: number; url: string; launchUrl: string }> {
  reloadFallbackStateFromDisk();
  prewarmProviders();

  if (options?.distDir || process.argv.includes('--serve') || fs.existsSync(path.resolve(process.cwd(), 'dist'))) {
    mountFrontendStatic(options?.distDir);
  }

  const requestedPort = options?.port !== undefined ? options.port : PORT;

  return new Promise((resolve, reject) => {
    const server = app.listen(requestedPort, '127.0.0.1', () => {
      const addr = server.address();
      const actualPort =
        typeof addr === 'object' && addr ? addr.port : requestedPort;
      serverHostPort = actualPort;
      registerAllowedOriginsForPort(actualPort);
      const url = `http://127.0.0.1:${actualPort}`;
      console.log(`CONCEPTUS v${APP_VERSION} hazır.`);
      resolve({ server, port: actualPort, url, launchUrl: url + "/#access=" + accessKey + "&read=" + downloadKey });
    });
    server.on('error', reject);
  });
}
