import { describe, expect, it } from 'vitest';
import type { ProviderInfo } from '../src/types.ts';
import { buildSeatsForPreset, getUsableSeats, reconcilePresetSeats } from '../src/utils/seatPresets.ts';

const gemini: ProviderInfo = {
  id: 'gemini',
  name: 'Gemini CLI',
  command: 'gemini',
  installed: true,
  supportsEffort: false,
  models: [
    { id: 'auto', label: 'Auto' },
    { id: 'gemini-2.5-pro', label: 'Pro' },
    { id: 'gemini-2.5-flash', label: 'Flash' },
  ],
};

const codex: ProviderInfo = {
  id: 'codex',
  name: 'Codex CLI',
  command: 'codex',
  installed: true,
  supportsEffort: true,
  models: [{ id: 'default', label: 'Default' }],
};

const claude: ProviderInfo = {
  id: 'claude',
  name: 'Claude Code',
  command: 'claude',
  installed: true,
  supportsEffort: true,
  models: [{ id: 'sonnet', label: 'Sonnet' }],
};

describe('Balanced seat preset', () => {
  it('starts with two usable seats when Gemini CLI is the only installed provider', () => {
    const providers = [gemini, { ...codex, installed: false }, { ...claude, installed: false }];
    const seats = getUsableSeats(buildSeatsForPreset(providers, 'balanced'), providers);

    expect(seats.map(({ provider, model }) => [provider, model])).toEqual([
      ['gemini', 'gemini-2.5-pro'],
      ['gemini', 'gemini-2.5-flash'],
    ]);
  });

  it('uses Gemini rather than duplicating a seat for the only other installed provider', () => {
    const providers = [gemini, codex];

    expect(getUsableSeats(buildSeatsForPreset(providers, 'balanced'), providers).map(seat => seat.provider))
      .toEqual(['codex', 'gemini']);
  });

  it('keeps the existing pair when two other usable seats are available', () => {
    const providers = [gemini, codex, claude];

    expect(getUsableSeats(buildSeatsForPreset(providers, 'balanced'), providers).map(seat => seat.provider))
      .toEqual(['codex', 'claude']);
  });
});

describe('reconciling seats after provider discovery', () => {
  it('recovers from disabled cold-scan seats when a provider is installed', () => {
    const cold = [gemini, codex, claude].map(provider => ({ ...provider, installed: false }));
    const initial = reconcilePresetSeats([], cold, 'balanced');
    expect(initial.length).toBeGreaterThan(0);
    expect(getUsableSeats(initial, cold)).toEqual([]);

    const refreshed = [gemini, ...cold.slice(1)];
    const recovered = reconcilePresetSeats(initial, refreshed, 'balanced');
    expect(getUsableSeats(recovered, refreshed).map(seat => seat.provider)).toEqual(['gemini', 'gemini']);
  });

  it('replaces enabled seats for a provider that is no longer installed using the selected preset', () => {
    const initial = buildSeatsForPreset([claude], 'balanced');
    const refreshed = [gemini, codex, { ...claude, installed: false }];

    const recovered = getUsableSeats(reconcilePresetSeats(initial, refreshed, 'fast'), refreshed);
    expect(recovered.length).toBeGreaterThan(0);
    expect(recovered[0]).toMatchObject({ provider: 'codex', effort: 'low', economyMode: true });
  });

  it('retains customized seats when at least one can still run', () => {
    const initial = buildSeatsForPreset([codex], 'balanced').map(seat => ({ ...seat, label: 'Custom agent' }));

    expect(reconcilePresetSeats(initial, [gemini, codex], 'balanced')).toBe(initial);
  });

  it('does not invent usable seats when no providers are returned', () => {
    expect(reconcilePresetSeats([], [], 'balanced')).toEqual([]);
  });
});
