import { lazy, Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { X } from 'lucide-react';
import {
  abortRun,
  checkForAppUpdates,
  createSession,
  extractSessionDecisionGates,
  fetchDetectedIdes,
  fetchProvidersState,
  fetchSession,
  fetchSessions,
  getExportUrl,
  probeProviderPoolsClient,
  removeSession,
  resetQuotaCooldowns,
  saveDecisionGates,
  subscribeSessionStream,
  triggerAutoPilot,
  triggerBlueprintAudit,
  triggerBlueprintFix,
  triggerBlueprintGeneration,
  triggerBlueprintLint,
  triggerForkSession,
  triggerRedTeam,
  triggerRegenerateFile,
  triggerRetryFailedBlueprint,
  triggerRound,
  triggerSynthesis,
  triggerTargetedChallenge,
  updateFallbackPolicy,
  updateSessionSeats,
} from './api.ts';
import { CommandPalette } from './components/CommandPalette.tsx';
import { LeftRail } from './components/LeftRail.tsx';
import { OverlayDialog } from './components/OverlayDialog.tsx';
import { RightToolsBox } from './components/RightToolsBox.tsx';
import { SetupStage } from './components/SetupStage.tsx';
import { ToastHost, ToastProvider } from './components/ToastHost.tsx';
import { TopBar, type StageTab } from './components/TopBar.tsx';
import { ViewLoading } from './components/ViewLoading.tsx';
import { useI18n } from './i18n.tsx';
import {
  getQuotaPoolKey,
  type AutopilotStage,
  type BlueprintDepth,
  type BlueprintFileSpec,
  type CaliberPreference,
  type CodingToolId,
  type DebateSession,
  type DecisionGate,
  type DetectedIde,
  type DomainMode,
  type FallbackPolicy,
  type BlueprintLintReport,
  type GeneratedMdFile,
  type PoolCooldown,
  type ProjectMode,
  type ProviderId,
  type ProviderInfo,
  type ProviderPoolHealth,
  type RepoSnapshotMeta,
  type SeatConfig,
  type SessionSummary,
  type SimplePresetId,
  type StreamConnectionStatus,
  type StreamEvent,
  type UiMode,
  type UpdateCheckResult,
} from './types.ts';
import { buildSeatsForPreset, reconcilePresetSeats } from './utils/seatPresets.ts';
import { createSessionSelection, getRestorableSessionId, LAST_SESSION_KEY } from './utils/sessionSelection.ts';
import { EMPTY_SETUP_DRAFT, getComparisonDraft, loadSetupDraft, saveSetupDraft, type SetupDraft } from './utils/setupDraft.ts';

const DebateStage = lazy(() => import('./components/DebateStage.tsx').then(({ DebateStage }) => ({ default: DebateStage })));
const UpdateModal = lazy(() => import('./components/UpdateModal.tsx').then(({ UpdateModal }) => ({ default: UpdateModal })));
const ShowcaseStage = lazy(() => import('./components/ShowcaseStage.tsx').then(({ ShowcaseStage }) => ({ default: ShowcaseStage })));

function subscribeToWideLayout(onChange: () => void) {
  const media = window.matchMedia('(min-width: 64rem)');
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

function isWideLayout() {
  return window.matchMedia('(min-width: 64rem)').matches;
}

function pickDefaultJudge(
  providers: ProviderInfo[],
  seats: SeatConfig[]
): { provider: ProviderId; model: string } {
  const agy = providers.find((p) => p.id === 'antigravity' && p.installed);
  if (agy) {
    const pref = ['gemini-4-neon-high', 'gemini-4-neon-medium', 'claude-opus-5-5-medium'];
    for (const m of pref) {
      if (agy.models.some((x) => x.id === m)) {
        return { provider: 'antigravity', model: m };
      }
    }
  }
  const active = seats.find((s) => s.enabled);
  if (active) return { provider: active.provider, model: active.model };
  const first = providers.find((p) => p.installed) || providers[0];
  return {
    provider: (first?.id || 'antigravity') as ProviderId,
    model: first?.models[1]?.id || first?.models[0]?.id || 'auto',
  };
}

export default function App() {
  return <ToastProvider><Workspace /></ToastProvider>;
}

function Workspace() {
  const { lang, setLang, t } = useI18n();
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [poolHealth, setPoolHealth] = useState<ProviderPoolHealth[]>([]);
  const [probingPools, setProbingPools] = useState(false);
  const [detectedIdes, setDetectedIdes] = useState<DetectedIde[]>([]);
  const [cooldowns, setCooldowns] = useState<PoolCooldown[]>([]);
  const [fallbackPolicy, setFallbackPolicy] = useState<FallbackPolicy>({
    mode: 'quality_auto',
    preventDowngrade: true,
  });
  const [loadingProviders, setLoadingProviders] = useState(true);
  const [providerLoadFailed, setProviderLoadFailed] = useState(false);
  const [loadingIdes, setLoadingIdes] = useState(true);
  const [ideLoadFailed, setIdeLoadFailed] = useState(false);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [sessionsLoaded, setSessionsLoaded] = useState(false);
  const [sessionsStatus, setSessionsStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const sessionsRequest = useRef(0);
  const [activeSession, setActiveSession] = useState<DebateSession | null>(null);
  const activeSessionId = useRef<string | null>(null);
  const [sessionSelection] = useState(createSessionSelection);
  const restoreAttempted = useRef(false);
  const [activeStage, setActiveStage] = useState<StageTab>('debate');
  const [activeRun, setActiveRun] = useState(false);
  const [autopilotStage, setAutopilotStage] = useState<AutopilotStage | null>(null);
  const [streamStatus, setStreamStatus] = useState<StreamConnectionStatus>('reconnecting');
  const [extractingGates, setExtractingGates] = useState(false);
  const [draftSeats, setDraftSeats] = useState<SeatConfig[]>([]);
  const [setupDraft, setSetupDraft] = useState(loadSetupDraft);
  const setupDraftRef = useRef(setupDraft);
  const [comparison, setComparison] = useState<{ repo?: ReturnType<typeof getComparisonDraft>['repo'] } | null>(null);
  const [activePreset, setActivePreset] = useState<SimplePresetId>('balanced');
  const activePresetRef = useRef<SimplePresetId>(activePreset);
  const [uiMode, setUiMode] = useState<UiMode>(() => {
    const saved = localStorage.getItem('conceptus_ui_mode');
    return saved === 'pro' ? 'pro' : 'simple';
  });
  const [submitting, setSubmitting] = useState(false);
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(() => {
    const saved = localStorage.getItem('conceptus_right_open');
    return saved === '1';
  });
  const wideLayout = useSyncExternalStore(subscribeToWideLayout, isWideLayout);
  const [drawer, setDrawer] = useState<'sessions' | 'tools' | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateModalOpen, setUpdateModalOpen] = useState<boolean | null>(null);
  const [showcaseOpen, setShowcaseOpen] = useState(false);
  const autoCheckStarted = useRef(false);
  const [autoCheckUpdates, setAutoCheckUpdates] = useState<boolean>(() => {
    const saved = localStorage.getItem('conceptus_auto_update');
    return saved !== '0';
  });

  const closeUpdateModal = () => setUpdateModalOpen(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat || updateModalOpen) return;
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [updateModalOpen]);

  const handleCheckUpdates = useCallback(async (force = false) => {
    setCheckingUpdate(true);
    try {
      const res = await checkForAppUpdates(force);
      setUpdateInfo(res);
    } catch {
      // silent offline fallback
    } finally {
      setCheckingUpdate(false);
    }
  }, []);

  useEffect(() => {
    if (!autoCheckUpdates || showcaseOpen || autoCheckStarted.current) return;
    const timer = window.setTimeout(() => {
      autoCheckStarted.current = true;
      void handleCheckUpdates(false);
    }, 2400);
    return () => window.clearTimeout(timer);
  }, [autoCheckUpdates, handleCheckUpdates, showcaseOpen]);

  const handleToggleAutoCheck = (next: boolean) => {
    autoCheckStarted.current = false;
    setAutoCheckUpdates(next);
    localStorage.setItem('conceptus_auto_update', next ? '1' : '0');
  };

  const handleUiModeChange = (mode: UiMode) => {
    setUiMode(mode);
    localStorage.setItem('conceptus_ui_mode', mode);
  };

  const handleApplySimplePreset = (preset: SimplePresetId) => {
    activePresetRef.current = preset;
    setActivePreset(preset);
    if (providers.length > 0) {
      setDraftSeats(buildSeatsForPreset(providers, preset));
    }
  };

  const loadProviders = useCallback(async (refresh = false) => {
    setLoadingProviders(true);
    try {
      const state = await fetchProvidersState(refresh);
      setProviders(state.providers);
      setCooldowns(state.cooldowns);
      setFallbackPolicy(state.fallbackPolicy);
      setPoolHealth(state.poolHealth);
      setDraftSeats((prev) =>
        reconcilePresetSeats(prev, state.providers, activePresetRef.current)
      );
      setProviderLoadFailed(false);
    } catch {
      setProviderLoadFailed(true);
    } finally {
      setLoadingProviders(false);
    }
  }, []);

  const loadIdes = useCallback(async (refresh = false) => {
    setLoadingIdes(true);
    try {
      setDetectedIdes(await fetchDetectedIdes(refresh));
      setIdeLoadFailed(false);
    } catch {
      setIdeLoadFailed(true);
    } finally {
      setLoadingIdes(false);
    }
  }, []);

  const handleProbePools = async () => {
    setProbingPools(true);
    try {
      const res = await probeProviderPoolsClient();
      setPoolHealth(res.poolHealth);
      setCooldowns(res.cooldowns);
    } finally {
      setProbingPools(false);
    }
  };

  const handleSwitchToHealthySeats = () => {
    const blockedPools = new Set(
      poolHealth
        .filter((h) => h.status === 'limited' || h.status === 'auth_required' || h.status === 'offline')
        .map((h) => h.pool)
    );
    const healthyPool = poolHealth.find(
      (h) => h.installed && (h.status === 'ready' || h.status === 'unknown')
    );
    setDraftSeats((prev) => {
      const updated = prev.map((seat) => {
        if (!seat.enabled) return seat;
        const pool = getQuotaPoolKey(seat.provider, seat.model);
        if (!blockedPools.has(pool)) return seat;
        if (healthyPool) {
          return {
            ...seat,
            provider: healthyPool.provider,
            model: healthyPool.sampleModel,
          };
        }
        return { ...seat, enabled: false };
      });
      return updated;
    });
  };

  const handleUpdateFallbackPolicy = async (patch: Partial<FallbackPolicy>) => {
    const updated = await updateFallbackPolicy(patch);
    setFallbackPolicy(updated);
  };

  const handleResetCooldowns = async () => {
    const next = await resetQuotaCooldowns();
    setCooldowns(next.cooldowns);
    setPoolHealth(next.poolHealth);
  };

  const loadSessionsList = useCallback(async () => {
    const request = ++sessionsRequest.current;
    setSessionsStatus((status) => status === 'error' ? 'loading' : status);
    try {
      const list = await fetchSessions();
      if (request !== sessionsRequest.current) return;
      setSessions(list);
      setSessionsLoaded(true);
      setSessionsStatus('ready');
    } catch {
      if (request === sessionsRequest.current) setSessionsStatus('error');
    }
  }, []);

  useEffect(() => {
    void loadProviders(false);
    void loadSessionsList();
    void loadIdes();
  }, [loadProviders, loadIdes, loadSessionsList]);

  useEffect(() => {
    if (!activeSession?.id) return;
    const sessionId = activeSession.id;
    let phase: AutopilotStage | null = null;
    const buf = {
      seats: new Map<string, { roundNumber: number; seatId: string; text: string }>(),
      synthesis: '',
      blueprintFiles: new Map<string, string>(),
    };

    const flushTimer = window.setInterval(() => {
      if (
        buf.seats.size === 0 &&
        buf.synthesis === '' &&
        buf.blueprintFiles.size === 0
      ) {
        return;
      }

      const seatDeltas = Array.from(buf.seats.values());
      const synthDelta = buf.synthesis;
      const bpDeltas = new Map(buf.blueprintFiles);

      buf.seats.clear();
      buf.synthesis = '';
      buf.blueprintFiles.clear();

      setActiveSession((prev) => {
        if (!prev || prev.id !== sessionId) return prev;
        let next = prev;

        if (seatDeltas.length > 0) {
          next = {
            ...next,
            rounds: next.rounds.map((r) => {
              const relevant = seatDeltas.filter(
                (d) => d.roundNumber === r.roundNumber
              );
              if (relevant.length === 0) return r;
              return {
                ...r,
                responses: r.responses.map((resp) => {
                  const found = relevant.find((d) => d.seatId === resp.seatId);
                  return found
                    ? { ...resp, content: resp.content + found.text }
                    : resp;
                }),
              };
            }),
          };
        }

        if (synthDelta && next.synthesis) {
          next = {
            ...next,
            synthesis: {
              ...next.synthesis,
              content: next.synthesis.content + synthDelta,
            },
          };
        }

        if (bpDeltas.size > 0 && next.blueprint) {
          next = {
            ...next,
            blueprint: {
              ...next.blueprint,
              files: next.blueprint.files.map((f) => {
                const add = bpDeltas.get(f.id);
                return add ? { ...f, content: f.content + add } : f;
              }),
            },
          };
        }

        return next;
      });
    }, 65);

    const unsubscribe = subscribeSessionStream(sessionId, (event: StreamEvent) => {
      if (activeSessionId.current !== sessionId) return;

      if (event.type === 'seat_delta') {
        const key = `${event.roundNumber}:${event.seatId}`;
        const existing = buf.seats.get(key);
        if (existing) existing.text += event.delta;
        else
          buf.seats.set(key, {
            roundNumber: event.roundNumber,
            seatId: event.seatId,
            text: event.delta,
          });
        return;
      }

      if (event.type === 'synthesis_delta') {
        buf.synthesis += event.delta;
        return;
      }

      if (event.type === 'blueprint_file_delta') {
        buf.blueprintFiles.set(
          event.fileId,
          (buf.blueprintFiles.get(event.fileId) || '') + event.delta
        );
        return;
      }

      if (event.type === 'autopilot_stage') {
        phase = event.stage;
        setAutopilotStage(phase);
        setActiveRun(event.activeRun);
        return;
      }

      if (event.type === 'session_snapshot') {
        buf.seats.clear();
        buf.synthesis = '';
        buf.blueprintFiles.clear();
        setActiveSession(event.session);
        setActiveRun(event.activeRun);
        phase = event.autopilotStage;
        setAutopilotStage(phase);
        return;
      }

      if (event.type === 'round_started') {
        setActiveRun(true);
        setActiveStage('debate');
        setActiveSession((prev) => {
          if (!prev || prev.id !== sessionId) return prev;
          const exists = prev.rounds.some(
            (r) => r.roundNumber === event.round.roundNumber
          );
          const rounds = exists
            ? prev.rounds.map((r) =>
                r.roundNumber === event.round.roundNumber ? event.round : r
              )
            : [...prev.rounds, event.round];
          return { ...prev, rounds };
        });
        void loadSessionsList();
        return;
      }

      if (event.type === 'seat_started') {
        setActiveSession((prev) => {
          if (!prev || prev.id !== sessionId) return prev;
          return {
            ...prev,
            rounds: prev.rounds.map((r) =>
              r.roundNumber !== event.roundNumber
                ? r
                : {
                    ...r,
                    responses: r.responses.map((resp) =>
                      resp.seatId === event.seatId
                        ? { ...resp, status: 'running', startedAt: Date.now() }
                        : resp
                    ),
                  }
            ),
          };
        });
        return;
      }

      if (event.type === 'seat_completed') {
        buf.seats.delete(`${event.roundNumber}:${event.response.seatId}`);
        setActiveSession((prev) => {
          if (!prev || prev.id !== sessionId) return prev;
          return {
            ...prev,
            rounds: prev.rounds.map((r) =>
              r.roundNumber !== event.roundNumber
                ? r
                : {
                    ...r,
                    responses: r.responses.map((resp) =>
                      resp.seatId === event.response.seatId ? event.response : resp
                    ),
                  }
            ),
          };
        });
        return;
      }

      if (event.type === 'round_completed') {
        setActiveSession((prev) => {
          if (!prev || prev.id !== sessionId) return prev;
          return {
            ...prev,
            rounds: prev.rounds.map((r) =>
              r.roundNumber === event.roundNumber
                ? { ...r, finishedAt: event.finishedAt }
                : r
            ),
          };
        });
        if (!phase) setActiveRun(false);
        void loadSessionsList();
        return;
      }

      if (event.type === 'synthesis_started') {
        buf.synthesis = '';
        setActiveRun(true);
        setActiveStage('synthesis');
        setActiveSession((prev) =>
          prev && prev.id === sessionId
            ? { ...prev, synthesis: event.synthesis }
            : prev
        );
        return;
      }

      if (event.type === 'synthesis_completed') {
        buf.synthesis = '';
        if (!phase) setActiveRun(false);
        setActiveSession((prev) =>
          prev && prev.id === sessionId
            ? { ...prev, synthesis: event.synthesis }
            : prev
        );
        void loadSessionsList();
        return;
      }

      if (event.type === 'blueprint_started') {
        buf.blueprintFiles.clear();
        setActiveRun(true);
        setActiveStage('blueprint');
        setActiveSession((prev) =>
          prev && prev.id === sessionId
            ? { ...prev, blueprint: event.blueprint }
            : prev
        );
        return;
      }

      if (event.type === 'blueprint_contract_ready') {
        setActiveSession((prev) =>
          prev && prev.id === sessionId && prev.blueprint
            ? {
                ...prev,
                blueprint: { ...prev.blueprint, contract: event.contract },
              }
            : prev
        );
        return;
      }

      if (event.type === 'blueprint_lint_completed') {
        setActiveSession((prev) =>
          prev && prev.id === sessionId && prev.blueprint
            ? {
                ...prev,
                blueprint: { ...prev.blueprint, lint: event.lint },
              }
            : prev
        );
        return;
      }

      if (event.type === 'blueprint_file_started') {
        buf.blueprintFiles.delete(event.fileId);
        setActiveSession((prev) => {
          if (!prev || prev.id !== sessionId || !prev.blueprint) return prev;
          return {
            ...prev,
            blueprint: {
              ...prev.blueprint,
              files: prev.blueprint.files.map((f) =>
                f.id === event.fileId
                  ? { ...f, status: 'running', content: '', error: undefined, startedAt: Date.now() }
                  : f
              ),
            },
          };
        });
        return;
      }

      if (event.type === 'blueprint_file_completed') {
        buf.blueprintFiles.delete(event.file.id);
        setActiveSession((prev) => {
          if (!prev || prev.id !== sessionId || !prev.blueprint) return prev;
          return {
            ...prev,
            blueprint: {
              ...prev.blueprint,
              files: prev.blueprint.files.map((f) =>
                f.id === event.file.id ? event.file : f
              ),
            },
          };
        });
        return;
      }

      if (event.type === 'blueprint_completed') {
        setActiveRun(false);
        setActiveSession((prev) =>
          prev && prev.id === sessionId && prev.blueprint
            ? {
                ...prev,
                blueprint: { ...prev.blueprint, finishedAt: event.finishedAt },
              }
            : prev
        );
        void loadSessionsList();
        void loadProviders(false);
        return;
      }

      if (event.type === 'blueprint_audit_completed') {
        setActiveSession((prev) =>
          prev && prev.id === sessionId && prev.blueprint
            ? {
                ...prev,
                blueprint: { ...prev.blueprint, audit: event.audit },
              }
            : prev
        );
        return;
      }

      if (event.type === 'run_aborted') {
        setActiveRun(false);
        phase = null;
        setAutopilotStage(null);
      }
    }, (status) => {
      if (activeSessionId.current === sessionId) setStreamStatus(status);
    });

    return () => {
      window.clearInterval(flushTimer);
      unsubscribe();
    };
  }, [activeSession?.id, loadSessionsList]);

  const activateSession = useCallback((
    session: DebateSession | null,
    stage: StageTab,
    busy = false,
    phase: AutopilotStage | null = null,
  ) => {
    activeSessionId.current = session?.id ?? null;
    setActiveSession(session);
    setActiveStage(stage);
    setActiveRun(busy);
    setAutopilotStage(phase);
    setStreamStatus('reconnecting');
    try {
      if (session) sessionStorage.setItem(LAST_SESSION_KEY, session.id);
      else sessionStorage.removeItem(LAST_SESSION_KEY);
    } catch {
      // Storage can be disabled by the browser.
    }
  }, []);

  const handleSelectSession = useCallback(async (id: string) => {
    const isCurrent = sessionSelection.begin(id);
    if (activeSessionId.current === id) return;
    try {
      const { session, activeRun, autopilotStage } = await fetchSession(id);
      if (!isCurrent()) return;
      const stage = autopilotStage === 'round_one' || autopilotStage === 'round_two' ? 'debate'
        : autopilotStage === 'synthesis' ? 'synthesis'
        : autopilotStage === 'blueprint_contract' || session.blueprint?.files.length ? 'blueprint'
        : session.synthesis?.content ? 'synthesis' : 'debate';
      activateSession(session, stage, activeRun, autopilotStage);
    } catch {
      if (isCurrent()) void loadSessionsList();
    }
  }, [activateSession, loadSessionsList, sessionSelection]);

  useEffect(() => {
    if (!sessionsLoaded || restoreAttempted.current) return;
    restoreAttempted.current = true;
    if (showcaseOpen || sessionSelection.hasSelectionIntent()) return;
    try {
      const savedId = sessionStorage.getItem(LAST_SESSION_KEY);
      const id = getRestorableSessionId(sessions, savedId);
      if (id) void handleSelectSession(id);
      else if (savedId) sessionStorage.removeItem(LAST_SESSION_KEY);
    } catch {
      // Storage can be disabled by the browser.
    }
  }, [handleSelectSession, sessions, sessionsLoaded, sessionSelection, showcaseOpen]);

  const handleDeleteSession = async (id: string) => {
    await removeSession(id);
    sessionSelection.cancelTarget(id);
    if (activeSessionId.current === id) activateSession(null, 'debate');
    await loadSessionsList();
  };

  const sessionProviders = activeSession?.allowedProviders
    ? providers.filter(p => activeSession.allowedProviders!.includes(p.id))
    : providers;

  const updateSetupDraft = (update: (draft: SetupDraft) => SetupDraft) => {
    const draft = update(setupDraftRef.current);
    setupDraftRef.current = draft;
    setSetupDraft(draft);
    saveSetupDraft(draft);
  };

  const clearDraft = () => {
    updateSetupDraft(() => EMPTY_SETUP_DRAFT);
    setComparison(null);
  };

  const handleStartNewDebate = async (payload: {
    title: string;
    idea: string;
    domain: DomainMode;
    projectMode?: ProjectMode;
    targetCodingTools?: CodingToolId[];
    caliber?: CaliberPreference;
    constraints: string;
    contextText: string;
    repoMeta?: RepoSnapshotMeta;
    seats: SeatConfig[];
    autoPilot: boolean;
    limitProviders?: boolean;
  }) => {
    const isCurrent = sessionSelection.begin();
    const submittedDraft = setupDraftRef.current;
    let createdId: string | undefined;
    setSubmitting(true);
    try {
      const created = await createSession({
        title: payload.title,
        idea: payload.idea,
        domain: payload.domain,
        projectMode: payload.projectMode || 'new_app',
        targetCodingTools: payload.targetCodingTools,
        language: lang,
        caliber: payload.caliber,
        constraints: payload.constraints,
        contextText: payload.contextText,
        limitProviders: payload.limitProviders,
        repoMeta: payload.repoMeta,
        seats: payload.seats,
      });
      createdId = created.id;
      if (payload.autoPilot) {
        const judge = pickDefaultJudge(providers.filter(p => !created.allowedProviders || created.allowedProviders.includes(p.id)), payload.seats);
        await triggerAutoPilot(created.id, { seats: payload.seats, judge });
      } else {
        await triggerRound(created.id, undefined, payload.seats);
      }
      if (setupDraftRef.current === submittedDraft) clearDraft();
      if (isCurrent()) activateSession(created, 'debate', true);
      await loadSessionsList();
    } catch (err) {
      if (createdId) void loadSessionsList();
      throw err;
    } finally {
      setSubmitting(false);
    }
  };

  const handleNextRound = async (guidance: string, seats: SeatConfig[]) => {
    if (!activeSession) return;
    setActiveRun(true);
    try {
      await triggerRound(activeSession.id, guidance, seats);
    } catch (err) {
      setActiveRun(false);
      throw err;
    }
  };

  const handleSynthesis = async (judge: {
    provider: ProviderId;
    model: string;
  }) => {
    if (!activeSession) return;
    setActiveRun(true);
    try {
      await triggerSynthesis(activeSession.id, judge);
    } catch (err) {
      setActiveRun(false);
      throw err;
    }
  };

  const decisionWrites = useRef(Promise.resolve());
  const handleUpdateDecisionGates = (gates: DecisionGate[]) => {
    if (!activeSession?.synthesis) return;
    setActiveSession({
      ...activeSession,
      synthesis: { ...activeSession.synthesis, decisionGates: gates },
    });
    const id = activeSession.id;
    decisionWrites.current = decisionWrites.current.then(async () => {
      try { await saveDecisionGates(id, gates); }
      catch (err) {
        const persisted = await fetchSession(id).catch(() => null);
        if (persisted) setActiveSession(prev => prev?.id === id ? persisted.session : prev);
        window.alert(t(err instanceof Error ? err.message : 'Kararlar kaydedilemedi.', 'Could not save decisions.'));
      }
    });
  };

  const handleExtractGates = async () => {
    if (!activeSession) return;
    setExtractingGates(true);
    try {
      const agy = sessionProviders.find((p) => p.id === 'antigravity' && p.installed);
      const extractor = agy
        ? {
            provider: 'antigravity' as ProviderId,
            model:
              agy.models.find((m) => m.id === 'gemini-3.8-flash-low')?.id ||
              agy.models[1]?.id ||
              'auto',
          }
        : pickDefaultJudge(sessionProviders, activeSession.seats);
      const updated = await extractSessionDecisionGates(
        activeSession.id,
        extractor
      );
      setActiveSession((prev) => (prev ? { ...prev, synthesis: updated } : prev));
    } finally {
      setExtractingGates(false);
    }
  };

  const handleGenerateBlueprint = async (options: {
    provider: ProviderId;
    model: string;
    depth: BlueprintDepth;
    files: BlueprintFileSpec[];
  }) => {
    if (!activeSession) return;
    setActiveRun(true);
    try {
      await triggerBlueprintGeneration(activeSession.id, options);
    } catch (err) {
      setActiveRun(false);
      throw err;
    }
  };

  const handleRegenerateBlueprintFile = async (
    fileId: string,
    options: {
      provider: ProviderId;
      model: string;
      depth: BlueprintDepth;
      revisionNote?: string;
    }
  ) => {
    if (!activeSession) return;
    setActiveRun(true);
    try {
      await triggerRegenerateFile(activeSession.id, fileId, options);
    } catch (err) {
      setActiveRun(false);
      throw err;
    }
  };

  const handleRetryFailedBlueprint = async (options?: {
    depth?: BlueprintDepth;
    provider?: ProviderId;
    model?: string;
  }) => {
    if (!activeSession) return;
    setActiveRun(true);
    try {
      await triggerRetryFailedBlueprint(activeSession.id, options);
    } catch (err) {
      setActiveRun(false);
      throw err;
    }
  };

  const handleRunAudit = async (auditor: {
    provider: ProviderId;
    model: string;
  }) => {
    if (!activeSession) return;
    const audit = await triggerBlueprintAudit(activeSession.id, auditor);
    setActiveSession((prev) =>
      prev && prev.blueprint
        ? { ...prev, blueprint: { ...prev.blueprint, audit } }
        : prev
    );
  };

  const handleFixAuditIssues = async (options: {
    issueIds: string[];
    provider: ProviderId;
    model: string;
  }) => {
    if (!activeSession) return;
    setActiveRun(true);
    try {
      await triggerBlueprintFix(activeSession.id, options);
    } catch (err) {
      setActiveRun(false);
      throw err;
    }
  };

  const handleBlueprintFileUpdated = (sessionId: string, file: GeneratedMdFile, lint?: BlueprintLintReport) => {
    setActiveSession((prev) => {
      if (!prev || prev.id !== sessionId || !prev.blueprint) return prev;
      return {
        ...prev,
        blueprint: {
          ...prev.blueprint,
          lint,
          files: prev.blueprint.files.map((f) => (f.id === file.id ? file : f)),
        },
      };
    });
  };

  const handleAbort = async () => {
    if (!activeSession) return;
    await abortRun(activeSession.id);
    if (activeSessionId.current === activeSession.id) {
      setActiveRun(false);
      setAutopilotStage(null);
    }
  };

  const handleActiveSeatsChange = (seats: SeatConfig[]) => {
    if (!activeSession) return;
    setActiveSession({ ...activeSession, seats });
    void updateSessionSeats(activeSession.id, seats);
  };

  const handleRedTeam = async (seatId?: string) => {
    if (!activeSession) return;
    setActiveRun(true);
    try {
      await triggerRedTeam(activeSession.id, seatId);
    } catch (err) {
      setActiveRun(false);
      throw err;
    }
  };

  const handleTargetedChallenge = async (question: string, targetSeatId?: string) => {
    if (!activeSession) return;
    setActiveRun(true);
    try {
      await triggerTargetedChallenge(activeSession.id, question, targetSeatId);
    } catch (err) {
      setActiveRun(false);
      throw err;
    }
  };

  const handleForkSession = async (options: {
    forkLabel?: string;
    extraConstraint?: string;
  }) => {
    if (!activeSession) return;
    const isCurrent = sessionSelection.begin();
    const forked = await triggerForkSession(activeSession.id, options);
    if (isCurrent()) activateSession(forked, 'debate');
    await loadSessionsList();
  };

  const handleRunLint = async () => {
    if (!activeSession) return;
    const lint = await triggerBlueprintLint(activeSession.id);
    setActiveSession((prev) =>
      prev && prev.id === activeSession.id && prev.blueprint
        ? { ...prev, blueprint: { ...prev.blueprint, lint } }
        : prev
    );
  };

  const installedCount = providers.filter((p) => p.installed).length;
  const phaseLabel = autopilotStage ? {
    round_one: t('Oto-Pilot 1/3 · Bağımsız fikirler toplanıyor…', 'Autopilot 1/3 · Gathering independent ideas…'),
    round_two: t('Oto-Pilot 2/3 · Ajanlar fikirleri tartışıyor…', 'Autopilot 2/3 · Agents are debating ideas…'),
    synthesis: t('Oto-Pilot 3/3 · Nihai karar hazırlanıyor…', 'Autopilot 3/3 · Synthesizing the final decision…'),
    blueprint_contract: t('Dalga 0 · Proje sözleşmesi kilitleniyor…', 'Wave 0 · Locking the project contract…'),
  }[autopilotStage] : '';

  const toolsVisible = wideLayout ? rightOpen : drawer === 'tools';
  const toggleSessions = () => {
    if (wideLayout) setLeftOpen((open) => !open);
    else setDrawer((open) => open === 'sessions' ? null : 'sessions');
  };
  const toggleTools = () => {
    if (wideLayout) {
      setRightOpen(!rightOpen);
      localStorage.setItem('conceptus_right_open', rightOpen ? '0' : '1');
    } else setDrawer((open) => open === 'tools' ? null : 'tools');
  };
  const closeDrawer = () => setDrawer(null);
  const selectSession = (id: string) => {
    closeDrawer();
    setShowcaseOpen(false);
    void handleSelectSession(id);
  };
  const newSession = () => {
    closeDrawer();
    sessionSelection.begin();
    setShowcaseOpen(false);
    activateSession(null, 'debate');
  };
  const rerunWithDifferentModels = () => {
    if (!activeSession || submitting) return;
    const { draft, repo } = getComparisonDraft(activeSession);
    updateSetupDraft(() => draft);
    setComparison({ repo });
    newSession();
  };
  const openShowcase = () => {
    closeDrawer();
    sessionSelection.begin();
    if (activeSessionId.current) activateSession(null, 'debate');
    setShowcaseOpen(true);
  };
  const sessionsPanel = (
    <LeftRail
      sessions={sessions}
      listStatus={sessionsStatus}
      onRetry={() => void loadSessionsList()}
      activeSession={activeSession}
      onSelectSession={selectSession}
      onNewSession={newSession}
      onDeleteSession={handleDeleteSession}
      onCollapse={wideLayout ? () => setLeftOpen(false) : closeDrawer}
    />
  );
  const toolsPanel = (
    <RightToolsBox
      providers={providers}
      cooldowns={cooldowns}
      fallbackPolicy={fallbackPolicy}
      onUpdateFallbackPolicy={handleUpdateFallbackPolicy}
      onResetCooldowns={handleResetCooldowns}
      loadingProviders={loadingProviders}
      onRefreshProviders={() => void loadProviders(true)}
      activeSession={activeSession}
      draftSeats={draftSeats}
      onSelectStage={(stage) => { setActiveStage(stage); closeDrawer(); }}
    />
  );

  return (
    <div className="conceptus-bg flex h-screen w-screen overflow-hidden text-[#f7f8f8]">
      {wideLayout && leftOpen && sessionsPanel}

      <div className="flex-1 flex flex-col min-w-0 h-screen overflow-hidden">
        <TopBar
          activeSession={activeSession}
          streamStatus={streamStatus}
          activeStage={activeStage}
          onSelectStage={setActiveStage}
          uiMode={uiMode}
          onUiModeChange={handleUiModeChange}
          leftOpen={wideLayout && leftOpen}
          onToggleLeft={toggleSessions}
          rightOpen={toolsVisible}
          onToggleRight={toggleTools}
          onOpenCommandPalette={() => setPaletteOpen(true)}
          installedCount={installedCount}
          totalProviders={providers.length}
          updateInfo={updateInfo}
          onOpenUpdateModal={() => {
            setUpdateModalOpen(true);
            if (!updateInfo) void handleCheckUpdates(false);
          }}
        />

        {(providerLoadFailed || ideLoadFailed) && (
          <div className="mx-3 mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#f0b44c]/40 bg-[#f0b44c]/10 px-4 py-3 text-sm text-[#fde3a7]">
            <div role="alert">
              {providerLoadFailed && <p>{t('Yerel AI araçları yüklenemedi.', 'Could not load local AI tools.')}</p>}
              {ideLoadFailed && <p>{t('Yerel kod editörleri yüklenemedi.', 'Could not load local code editors.')}</p>}
              <p className="text-xs">{t('CONCEPTUS başlatıcısındaki özel bağlantıyı açtığından emin ol ve tekrar dene.', 'Make sure you opened the private link from the CONCEPTUS launcher, then retry.')}</p>
            </div>
            <button
              type="button"
              className="btn-white shrink-0 rounded-full px-4 py-2 text-xs disabled:opacity-50"
              disabled={(providerLoadFailed && loadingProviders) || (ideLoadFailed && loadingIdes)}
              onClick={() => {
                if (providerLoadFailed) void loadProviders(true);
                if (ideLoadFailed) void loadIdes(true);
              }}
            >
              {(providerLoadFailed && loadingProviders) || (ideLoadFailed && loadingIdes)
                ? t('Yeniden deneniyor...', 'Retrying...')
                : t('Tekrar Dene', 'Retry')}
            </button>
          </div>
        )}

        <div className="flex-1 flex min-h-0 overflow-hidden gap-3">
          <div
            className={`flex-1 flex flex-col min-w-0 my-3 ml-3 mr-3 ${
              rightOpen ? 'lg:mr-0' : ''
            } rounded-2xl border border-white/[0.07] bg-[#0b0c10]/70 backdrop-blur-xl shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] overflow-hidden`}
          >
            {activeSession && (
              <Suspense fallback={<ViewLoading />}>
                <DebateStage
                  session={activeSession}
                  providers={sessionProviders}
                  detectedIdes={detectedIdes}
                  cooldowns={cooldowns}
                  fallbackPolicy={fallbackPolicy}
                  uiMode={uiMode}
                  activeRun={activeRun}
                  autopilotStage={phaseLabel}
                  activeStage={activeStage}
                  onSelectStage={setActiveStage}
                  onStartNextRound={handleNextRound}
                  onStartRedTeam={handleRedTeam}
                  onStartChallenge={handleTargetedChallenge}
                  onForkSession={handleForkSession}
                  onRerun={submitting ? undefined : rerunWithDifferentModels}
                  onStartSynthesis={handleSynthesis}
                  onUpdateDecisionGates={handleUpdateDecisionGates}
                  onExtractGates={handleExtractGates}
                  extractingGates={extractingGates}
                  onGenerateBlueprint={handleGenerateBlueprint}
                  onRegenerateBlueprintFile={handleRegenerateBlueprintFile}
                  onRetryFailedBlueprint={handleRetryFailedBlueprint}
                  onRunLint={handleRunLint}
                  onRunAudit={handleRunAudit}
                  onFixAuditIssues={handleFixAuditIssues}
                  onBlueprintFileUpdated={handleBlueprintFileUpdated}
                  onAbort={handleAbort}
                  onSeatsChange={handleActiveSeatsChange}
                />
              </Suspense>
            )}
            {!activeSession && (
              <div className={showcaseOpen ? 'hidden' : 'flex min-h-0 flex-1 flex-col'}>
                <SetupStage
                  draft={setupDraft}
                  onDraftChange={updateSetupDraft}
                  onClearDraft={clearDraft}
                  comparison={comparison}
                  onDiscardComparisonRepo={() => setComparison((current) => current ? {} : null)}
                  providers={sessionProviders}
                  poolHealth={poolHealth}
                  probingPools={probingPools}
                  onProbePools={handleProbePools}
                  onSwitchToHealthySeats={handleSwitchToHealthySeats}
                  loadingProviders={loadingProviders}
                  onRefreshProviders={() => void loadProviders(true)}
                  uiMode={uiMode}
                  seats={draftSeats}
                  onSeatsChange={setDraftSeats}
                  onApplySimplePreset={handleApplySimplePreset}
                  activePreset={activePreset}
                  onStartDebate={handleStartNewDebate}
                  onOpenShowcase={openShowcase}
                  paused={showcaseOpen}
                  submitting={submitting}
                />
              </div>
            )}
            {!activeSession && showcaseOpen && (
              <Suspense fallback={<ViewLoading />}>
                <ShowcaseStage onExit={() => setShowcaseOpen(false)} />
              </Suspense>
            )}
          </div>

          {wideLayout && rightOpen && toolsPanel}
        </div>
      </div>

      {!wideLayout && drawer === 'sessions' && (
        <OverlayDialog label={t('Oturumlar', 'Sessions')} onClose={closeDrawer} className="fixed inset-y-0 left-0 m-0 max-h-none max-w-[90vw] overflow-hidden border-r border-white/10 bg-[#090a0e] p-0 text-zinc-100 shadow-2xl backdrop:bg-black/65">
          {sessionsPanel}
        </OverlayDialog>
      )}
      {!wideLayout && drawer === 'tools' && (
        <OverlayDialog label={t('Araçlar', 'Tools')} onClose={closeDrawer} className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-[min(20rem,90vw)] overflow-hidden border-l border-white/10 bg-[#090a0e] p-0 text-zinc-100 shadow-2xl backdrop:bg-black/65">
          <div className="flex h-full min-h-0 flex-col">
            <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-4 py-2 text-sm font-semibold">
              {t('Araçlar', 'Tools')}
              <button type="button" data-initial-focus onClick={closeDrawer} aria-label={t('Araçları kapat', 'Close tools')} className="rounded-lg p-2 hover:bg-white/10">
                <X className="size-4" />
              </button>
            </div>
            {toolsPanel}
          </div>
          <ToastHost />
        </OverlayDialog>
      )}
      {(wideLayout || drawer !== 'tools') && <ToastHost />}
      {paletteOpen && (
        <CommandPalette
          sessions={sessions}
          onSelectSession={selectSession}
          onClose={() => setPaletteOpen(false)}
          actions={{
            new: newSession,
            sample: submitting ? undefined : openShowcase,
            language: () => setLang(lang === 'tr' ? 'en' : 'tr'),
            sessions: toggleSessions,
            tools: toggleTools,
            ...(activeSession && {
              rerun: submitting ? undefined : rerunWithDifferentModels,
              debate: () => { closeDrawer(); setActiveStage('debate'); },
              synthesis: () => { closeDrawer(); setActiveStage('synthesis'); },
              blueprint: () => { closeDrawer(); setActiveStage('blueprint'); },
              export: () => { window.location.assign(getExportUrl(activeSession.id)); },
            }),
          }}
        />
      )}
      {updateModalOpen !== null && (
        <Suspense fallback={updateModalOpen && (
          <OverlayDialog label={t('Güncelleme Merkezi', 'Update Center')} onClose={closeUpdateModal} className="m-auto rounded-2xl bg-[#0b0c10] p-6 text-zinc-100 backdrop:bg-black/70">
            <ViewLoading />
          </OverlayDialog>
        )}>
          <UpdateModal
            open={updateModalOpen}
            onClose={closeUpdateModal}
            updateInfo={updateInfo}
            checking={checkingUpdate}
            autoCheckEnabled={autoCheckUpdates}
            onToggleAutoCheck={handleToggleAutoCheck}
            onCheckNow={() => handleCheckUpdates(true)}
          />
        </Suspense>
      )}
    </div>
  );
}
