import type { ProviderInfo, SeatConfig, SimplePresetId } from '../types.ts';

function pickFrom(info: ProviderInfo | undefined, candidates: string[], fallback: string): string {
  if (!info) return fallback;
  for (const id of candidates) {
    if (info.models.some((m) => m.id === id)) return id;
  }
  return info.models[1]?.id || info.models[0]?.id || fallback;
}

export function buildSeatsForPreset(
  providers: ProviderInfo[],
  preset: SimplePresetId = 'balanced'
): SeatConfig[] {
  const byId = new Map(providers.map((p) => [p.id, p]));
  const seats: SeatConfig[] = [];

  const agy = byId.get('antigravity');
  if (agy && agy.installed) {
    const geminiMap: Record<SimplePresetId, string[]> = {
      fast: ['gemini-3.8-flash-medium', 'gemini-3.8-flash-low', 'gemini-4-neon-low'],
      balanced: ['gemini-4-neon-medium', 'gemini-4-argon-medium', 'gemini-4-neon-high'],
      deep: ['gemini-4-neon-high', 'gemini-4-neon-xhigh', 'gemini-4-argon-high'],
    };
    const claudeMap: Record<SimplePresetId, string[]> = {
      fast: ['claude-sonnet-5-5-low', 'claude-sonnet-5-5-medium', 'gemini-3.8-flash-high'],
      balanced: ['claude-opus-5-5-medium', 'claude-sonnet-5-5-high', 'claude-opus-5-5-high'],
      deep: ['claude-opus-5-5-high', 'claude-opus-5-5-medium', 'claude-sonnet-5-5-high'],
    };

    seats.push({
      id: 'seat_agy_gemini',
      label: 'Gemini · Mimar',
      provider: 'antigravity',
      model: pickFrom(agy, geminiMap[preset], 'auto'),
      role: 'chief_architect',
      effort: 'default',
      economyMode: preset === 'fast',
      enabled: true,
    });

    seats.push({
      id: 'seat_agy_claude',
      label: 'Claude · Risk',
      provider: 'antigravity',
      model: pickFrom(agy, claudeMap[preset], 'auto'),
      role: 'risk_auditor',
      effort: 'default',
      economyMode: preset === 'fast',
      enabled: true,
    });
  }

  const codex = byId.get('codex');
  if (codex) {
    const codexMap: Record<SimplePresetId, string[]> = {
      fast: ['gpt-5.6-luna', 'gpt-6-luna'],
      balanced: ['gpt-6-luna', 'gpt-5.6-terra'],
      deep: ['gpt-6-luna', 'gpt-5.6-terra'],
    };
    seats.push({
      id: 'seat_codex_1',
      label: 'Codex · MVP',
      provider: 'codex',
      model: pickFrom(codex, codexMap[preset], 'default'),
      role: 'mvp_pragmatist',
      effort: preset === 'fast' ? 'low' : preset === 'deep' ? 'high' : 'medium',
      economyMode: preset !== 'deep',
      enabled: codex.installed,
    });
  }

  const claude = byId.get('claude');
  if (claude) {
    seats.push({
      id: 'seat_claude_1',
      label: 'Claude Code · Ürün',
      provider: 'claude',
      model: preset === 'deep' ? 'opus' : preset === 'fast' ? 'haiku' : 'sonnet',
      role: 'product_ux',
      effort: 'default',
      economyMode: preset === 'fast',
      enabled: claude.installed && (preset === 'deep' || !(agy && agy.installed)),
    });
  }

  const geminiCli = byId.get('gemini');
  const enabledCount = seats.filter((s) => s.enabled).length;
  if (geminiCli?.installed && ((preset === 'balanced' && enabledCount < 2) || (preset === 'deep' && enabledCount < 4))) {
    seats.push({
      id: 'seat_gemini_cli',
      label: 'Gemini CLI · Ölçek',
      provider: 'gemini',
      model: pickFrom(geminiCli, ['gemini-2.5-pro', 'auto'], 'auto'),
      role: 'growth_strategist',
      effort: 'default',
      economyMode: false,
      enabled: true,
    });
  }

  if (seats.filter((s) => s.enabled).length === 1) {
    const base = seats.find((s) => s.enabled)!;
    const info = byId.get(base.provider);
    const altModel =
      info?.models.find(
        (m) => m.id !== base.model && m.id !== 'default' && m.id !== 'auto'
      )?.id || base.model;
    seats.push({
      id: 'seat_counter_2',
      label: `${info?.name || base.provider} · Risk`,
      provider: base.provider,
      model: altModel,
      role: 'risk_auditor',
      effort: base.effort,
      economyMode: base.economyMode,
      enabled: true,
    });
  }

  return seats;
}

export function getUsableSeats(seats: SeatConfig[], providers: ProviderInfo[]): SeatConfig[] {
  const installed = new Set(providers.filter((provider) => provider.installed).map((provider) => provider.id));
  return seats.filter((seat) => seat.enabled && installed.has(seat.provider));
}

export function reconcilePresetSeats(
  seats: SeatConfig[],
  providers: ProviderInfo[],
  preset: SimplePresetId
): SeatConfig[] {
  return getUsableSeats(seats, providers).length > 0 ? seats : buildSeatsForPreset(providers, preset);
}
