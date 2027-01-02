import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AgentSummary, ModelRoutingConfig, UsageReportResponse } from '@rokbot/protocol';
import { BotDetailPanel } from '@/components/detail/BotDetailPanel';
import {
  BOT_DETAIL_MAX_TRACKED_AGENTS,
  BOT_DETAIL_QUICK_ACTIONS_STORAGE_KEY,
  emptyBotDetailQuickActionUsage,
  loadBotDetailQuickActionUsage,
  recordBotDetailQuickActionUsage,
  resolveBotDetailQuickActions,
  resolveStoredBotDetailQuickActions,
} from '@/lib/bot-detail-quick-actions';
import { api } from '@/transport';
import { useRosterStore } from '@/stores/roster-store';
import { useSessionStore } from '@/stores/session-store';
import { useUiStore } from '@/stores/ui-store';

function makeAgent(id: string, name: string, isGroup = false): AgentSummary {
  return {
    id,
    name,
    title: '',
    description: 'Helper bot',
    avatar: null,
    avatarUrl: null,
    avatarDataUrl: null,
    isGroup,
    isRunning: false,
    notifyOnUpdatesEnabled: true,
    unreadCount: 0,
    lastActivityAtMs: 0,
  } as unknown as AgentSummary;
}

describe('bot-detail-quick-actions frecency engine', () => {
  it('returns exact cold-start defaults for bot and group', () => {
    const empty = emptyBotDetailQuickActionUsage();
    expect(resolveBotDetailQuickActions(empty, 'bot-a', false, 1000)).toEqual([
      'voice',
      'search',
      'mute',
      'pin',
      'computer',
    ]);
    expect(resolveBotDetailQuickActions(empty, 'grp-1', true, 1000)).toEqual([
      'search',
      'mute',
      'pin',
    ]);
  });

  it('promotes frequently used actions, caps at 5, and retains essential fallbacks', () => {
    let state = emptyBotDetailQuickActionUsage();
    const t = 1_700_000_000_000;
    const used = ['model', 'usage', 'context', 'persona', 'files', 'skills', 'memory'] as const;
    used.forEach((id, idx) => {
      state = recordBotDetailQuickActionUsage(state, 'bot-a', id, t + idx);
      state = recordBotDetailQuickActionUsage(state, 'bot-a', id, t + idx + 100);
    });
    const resolved = resolveBotDetailQuickActions(state, 'bot-a', false, t + 200);
    expect(resolved.slice(0, 5).every((id) => (used as readonly string[]).includes(id))).toBe(true);
    expect(resolved).toContain('voice');
    expect(resolved).toContain('search');
    expect(resolved).toContain('mute');
    expect(resolved).toContain('pin');
    expect(resolved).not.toContain('computer');
  });

  it('blends per-bot and global scores and decays stale habits with 14-day half-life', () => {
    const dayMs = 24 * 60 * 60 * 1000;
    const t0 = 1_700_000_000_000;
    let state = emptyBotDetailQuickActionUsage();
    for (let i = 0; i < 4; i++) {
      state = recordBotDetailQuickActionUsage(state, 'bot-a', 'usage', t0 + i);
    }
    // New bot inherits global favorite
    expect(resolveBotDetailQuickActions(state, 'bot-new', false, t0 + 10)[0]).toBe('usage');

    // After 3 half-lives (42 days), a single fresh tap on memory beats decayed usage
    const later = t0 + 42 * dayMs;
    state = recordBotDetailQuickActionUsage(state, 'bot-a', 'memory', later);
    const resolved = resolveBotDetailQuickActions(state, 'bot-a', false, later);
    expect(resolved[0]).toBe('memory');
    expect(resolved[1]).toBe('usage');
  });

  it('recovers from corrupt storage and enforces 64-agent LRU cap', () => {
    const store = new Map<string, string>();
    const fakeStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    };
    fakeStorage.setItem(BOT_DETAIL_QUICK_ACTIONS_STORAGE_KEY, '{bad-json');
    expect(loadBotDetailQuickActionUsage(fakeStorage)).toEqual(emptyBotDetailQuickActionUsage());
    expect(resolveStoredBotDetailQuickActions('bot-a', false, fakeStorage, 1000)).toEqual([
      'voice',
      'search',
      'mute',
      'pin',
      'computer',
    ]);

    let state = emptyBotDetailQuickActionUsage();
    for (let i = 0; i < 80; i++) {
      state = recordBotDetailQuickActionUsage(state, `bot-${i}`, 'skills', 10_000 + i);
    }
    expect(Object.keys(state.byAgent).length).toBe(BOT_DETAIL_MAX_TRACKED_AGENTS);
    expect(state.byAgent['bot-79']).toBeDefined();
    expect(state.byAgent['bot-0']).toBeUndefined();
  });
});

describe('BotDetailPanel dynamic quick-action pills', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useSessionStore.setState({
      lang: 'zh',
      hostSettings: { pinnedAgentIds: [] } as never,
    });
    useUiStore.setState({
      rightPanelTab: 'detail',
      rightPanelOpen: true,
      searchOpen: false,
      voiceCallAgentId: null,
    });
    const bot = makeAgent('bot-q1', 'QuickBot');
    useRosterStore.setState({ agents: [bot], selectedAgentId: 'bot-q1' });

    vi.spyOn(api, 'getModelConfig').mockResolvedValue({
      ok: true,
      config: { providers: [], profiles: [], defaultRoute: { profileId: '' }, botRoutes: {} } as unknown as ModelRoutingConfig,
      configured: true,
      needsModel: false,
      reload: { revision: '1', status: 'applied', error: null, updatedAt: '' },
      canConfigureModel: true,
    });
    vi.spyOn(api, 'getContextDetail').mockResolvedValue({
      agentId: 'bot-q1',
      usedTokens: 1000,
      remainingTokens: 127000,
      contextWindowTokens: 128000,
    });
    vi.spyOn(api, 'getUsageReport').mockResolvedValue({} as UsageReportResponse);
    vi.spyOn(api, 'getAgentMemory').mockResolvedValue({ content: '', entries: [], updatedAtMs: 0 } as never);
    vi.spyOn(api, 'setAgentNotifyOnUpdates').mockResolvedValue({ ok: true } as never);
  });

  function orderedPillIds(): string[] {
    const row = screen.getByTestId('detail-quick-actions');
    return within(row)
      .getAllByRole('button')
      .map((el) => el.getAttribute('data-testid')?.replace('detail-quick-action-', '') ?? '');
  }

  it('renders defaults on cold start and promotes used card features immediately', async () => {
    render(<BotDetailPanel />);
    expect(orderedPillIds()).toEqual(['voice', 'search', 'mute', 'pin', 'computer']);

    await userEvent.click(screen.getByTestId('detail-nav-model'));
    await userEvent.click(screen.getByTestId('detail-subview-back-btn'));
    expect(orderedPillIds()[0]).toBe('model');

    await userEvent.click(screen.getByTestId('detail-tab-memory'));
    await userEvent.click(screen.getByTestId('detail-subview-back-btn'));
    expect(orderedPillIds().slice(0, 2)).toEqual(['memory', 'model']);
    expect(orderedPillIds()).toContain('voice');
    expect(orderedPillIds()).toContain('search');
    expect(orderedPillIds()).toContain('mute');
    expect(orderedPillIds()).toContain('pin');
  });

  it('keeps in-place toggles anchored on the current visit, then reorders on reopen', async () => {
    const { unmount } = render(<BotDetailPanel />);
    expect(orderedPillIds()).toEqual(['voice', 'search', 'mute', 'pin', 'computer']);

    await userEvent.click(screen.getByTestId('detail-quick-action-mute'));
    await waitFor(() => expect(api.setAgentNotifyOnUpdates).toHaveBeenCalledWith('bot-q1', false));
    // Anti-jump: order stays unchanged while on the same screen visit
    expect(orderedPillIds()).toEqual(['voice', 'search', 'mute', 'pin', 'computer']);

    unmount();
    render(<BotDetailPanel />);
    expect(orderedPillIds()[0]).toBe('mute');
  });

  it('wires search pill to open chat search and promoted model pill to model subview', async () => {
    render(<BotDetailPanel />);
    await userEvent.click(screen.getByTestId('detail-quick-action-search'));
    expect(useUiStore.getState().searchOpen).toBe(true);

    await userEvent.click(screen.getByTestId('detail-nav-model'));
    await userEvent.click(screen.getByTestId('detail-subview-back-btn'));
    await userEvent.click(screen.getByTestId('detail-quick-action-model'));
    expect(screen.getByTestId('detail-model-subview')).toBeInTheDocument();
  });
});
