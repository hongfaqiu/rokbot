import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentSummary } from '@rokbot/protocol';
import { BotDetailPanel } from '@/components/detail/BotDetailPanel';
import { formatKindLabel } from '@/lib/usage-palette';
import { api } from '@/transport/api-client';
import { useRosterStore } from '@/stores/roster-store';
import { useSessionStore } from '@/stores/session-store';
import { useUiStore } from '@/stores/ui-store';

function makeAgent(id: string, name: string): AgentSummary {
  return {
    id,
    name,
    role: 'assistant',
    isGroup: false,
    isRunning: false,
    isComposingMessage: false,
    hasUnread: false,
    unreadCount: 0,
    lastActivityAtMs: Date.now(),
  } as unknown as AgentSummary;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('BotDetailPanel multi-context inspector & legacy slimming', () => {
  it('renders legacy tool slim card and worker context rows and dispatches slim/compact/reset APIs', async () => {
    const bot = makeAgent('bot-ctx-1', 'Monitor Bot');
    useSessionStore.setState({ lang: 'zh' });
    useRosterStore.setState({ agents: [bot], selectedAgentId: bot.id });
    useUiStore.setState({ rightPanelOpen: true, rightPanelTab: 'detail' });

    vi.spyOn(api, 'getModelConfig').mockResolvedValue({
      providers: [],
      profiles: [],
      defaultRoute: { profileId: 'default', effort: 'default', fallbacks: [] },
      botRoutes: {},
    } as never);
    vi.spyOn(api, 'setAgentAvatarStyle').mockResolvedValue({ ...bot, avatarStyle: 'orb' } as never);
    vi.spyOn(api, 'getForeverBoxStatus').mockResolvedValue({ mode: 'none', state: 'disabled' } as never);
    vi.spyOn(api, 'getContextDetail').mockResolvedValue({
      agentId: bot.id,
      usedTokens: 42_000,
      contextWindowTokens: 128_000,
      remainingTokens: 86_000,
      breakdown: { system: 4_000, conversation: 8_000, toolResults: 30_000 },
      compaction: { lastCompactedAtMs: null, entryCount: 120, thresholdTokens: 96_000 },
      legacyToolBloat: {
        toolEntries: 48,
        totalEntries: 120,
        toolTokens: 30_000,
        conversationTokens: 8_000,
        toolSharePercent: 79,
        recommendSlim: true,
      },
      stickyWorkerId: 'sub-sticky-1',
      workers: [
        {
          subagentId: 'sub-sticky-1',
          subagentType: 'generalPurpose',
          status: 'done',
          isSticky: true,
          model: 'codex/gpt-6.3-astra',
          usedTokens: 18_000,
          contextWindowTokens: 200_000,
          remainingTokens: 182_000,
          usagePercent: 9,
          health: 'ok',
          source: 'live',
          inFlight: false,
          stepsCompleted: 5,
          messageCount: 14,
          promptPreview: 'Benchmark TTS latency across routes',
          promptCache: { cacheReadTokens: 14_000, cacheWriteTokens: 0, hitRatio: 0.78 },
          startedAtMs: Date.now() - 60_000,
          endedAtMs: Date.now() - 10_000,
          updatedAtMs: Date.now() - 10_000,
        },
      ],
    });

    const slimSpy = vi.spyOn(api, 'slimContext').mockResolvedValue({ ok: true, slimmed: true, savedTokens: 24_000 });
    const cmpWorkerSpy = vi.spyOn(api, 'compactWorkerContext').mockResolvedValue({ ok: true, compacted: true });
    const resetWorkerSpy = vi.spyOn(api, 'resetWorkerContext').mockResolvedValue({ ok: true, resetSubagentId: 'sub-sticky-1' });

    render(<BotDetailPanel />);

    await userEvent.click(screen.getByTestId('detail-nav-context'));
    await waitFor(() => expect(screen.getByTestId('detail-context-slim-card')).toBeInTheDocument());
    expect(screen.getByTestId('detail-context-slim-card').textContent).toContain('48');
    expect(screen.getByTestId('detail-context-slim-card').textContent).toContain('79%');

    expect(screen.getByTestId('detail-worker-contexts-card')).toBeInTheDocument();
    expect(screen.getByTestId('worker-sticky-badge-sub-sticky-1')).toHaveTextContent('Sticky');
    expect(screen.getByTestId('worker-context-row-sub-sticky-1').textContent).toContain('codex/gpt-6.3-astra');
    expect(screen.getByTestId('worker-context-row-sub-sticky-1').textContent).toContain('cache 78%');

    await userEvent.click(screen.getByTestId('detail-context-slim-btn'));
    await waitFor(() => expect(slimSpy).toHaveBeenCalledWith(bot.id));

    await userEvent.click(screen.getByTestId('worker-compact-btn-sub-sticky-1'));
    await waitFor(() => expect(cmpWorkerSpy).toHaveBeenCalledWith(bot.id, 'sub-sticky-1'));

    await userEvent.click(screen.getByTestId('worker-reset-btn-sub-sticky-1'));
    await waitFor(() => expect(resetWorkerSpy).toHaveBeenCalledWith(bot.id, 'sub-sticky-1'));
  });

  it('formats new architecture usage scene labels in ZH and EN', () => {
    expect(formatKindLabel('subagent', 'zh')).toBe('工作子线程');
    expect(formatKindLabel('subagent', 'en')).toBe('Worker');
    expect(formatKindLabel('decision', 'zh')).toBe('智能决策');
    expect(formatKindLabel('classifier', 'en')).toBe('Decision');
    expect(formatKindLabel('sidecar', 'zh')).toBe('旁路快回复');
    expect(formatKindLabel('sidecar', 'en')).toBe('Quick Sidecar');
    expect(formatKindLabel('review', 'zh')).toBe('自动审查');
  });
});
