import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ADVISOR_CONFIG,
  type AdvisorResultView,
  type AgentSummary,
} from '@rokbot/protocol';
import { Composer } from '@/components/chat/Composer';
import { useChatStore } from '@/stores/chat-store';
import { useOutboxStore } from '@/stores/outbox-store';
import { useRosterStore } from '@/stores/roster-store';
import { useSessionStore } from '@/stores/session-store';
import { useUiStore } from '@/stores/ui-store';
import { api } from '@/transport';

function makeAgent(id = 'bot-a', name = 'BotA'): AgentSummary {
  return {
    id,
    name,
    title: 'Assistant',
    description: '',
    role: 'assistant',
    createdAtMs: 1000,
    updatedAtMs: 1000,
    isActive: false,
    isRunning: false,
    isComposingMessage: false,
    lastEntry: null,
    lastMessageId: null,
    lastMessagePreview: null,
    lastMessagePreviewSource: null,
    lastMessageAuthorId: null,
    newestEntryId: null,
    hasUnread: false,
    unreadCount: 0,
    lastViewedAt: 0,
    lastActivityAt: 1000,
    awaitingUserResponse: null,
    notificationsEnabled: false,
    notifyOnUpdatesEnabled: true,
    isHiddenFromSidebar: false,
    origin: 'user',
    isGroup: false,
    memberIds: [],
  };
}

function mockEnhancedSettings() {
  vi.spyOn(api, 'getSuggestionsSettings').mockResolvedValue({
    enabled: true,
    aiEnabled: true,
    completionEnabled: true,
    learningEnabled: true,
    localCompletionEnabled: true,
    quickPhrases: [],
    ...DEFAULT_ADVISOR_CONFIG,
    advisorEnhancedEnabled: true,
    updatedAt: null,
  });
  vi.spyOn(api, 'getSuggestions').mockResolvedValue({
    enabled: true,
    aiEnabled: true,
    quickPhrases: [],
    aiSuggestions: [],
    frequentSuggestions: [],
    completionCandidates: [],
    learningEnabled: true,
    localCompletionEnabled: true,
    suggestions: [],
    items: [],
    source: 'model',
    cached: false,
    lang: 'zh-CN',
    agentId: 'bot-a',
    requestId: 'req-1',
    historyId: 'hist-1',
  });
}

function makeBaseResult(patch: Partial<AdvisorResultView>): AdvisorResultView {
  return {
    template: 'rewrite',
    summary: '',
    strategies: [],
    draft: '',
    changes: [],
    terms: [],
    options: [],
    sections: [],
    suggestedFollowUp: '',
    noHistory: false,
    highRisk: false,
    ...patch,
  };
}

beforeEach(() => {
  localStorage.clear();
  useSessionStore.setState({
    initialized: true,
    authenticated: true,
    hostId: 'host-test',
    lang: 'zh-CN',
    appearance: 'light',
    hostSettings: { pinnedAgentIds: [], sidebarSections: [], notifications: { isEnabled: false } },
  });
  useUiStore.setState({
    searchOpen: false,
    settingsOpen: false,
    connectorsOpen: false,
    newBotOpen: false,
    newGroupOpen: false,
    voiceCallAgentId: null,
    pendingJumpEntryId: null,
    botColorInChatEnabled: true,
    toasts: [],
  });
  useChatStore.setState({
    entriesByAgent: {},
    nextBeforeSeqByAgent: {},
    loadingInitialByAgent: {},
    loadingOlderByAgent: {},
    optimisticByAgent: {},
    draftByAgent: {},
    multiSelectMode: false,
    selectedEntryIds: [],
  });
  mockEnhancedSettings();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('PromptAdvisorPopup & Safety (M3)', () => {
  it('renders rewrite template with auto-grow textarea, collapsible diff, truncation meta, direct-send, and normal-flow undo', async () => {
    const agent = makeAgent('bot-a', 'BotA');
    useRosterStore.setState({ agents: [agent], selectedAgentId: agent.id });
    useChatStore.getState().setDraftText(agent.id, '帮我看看这个接口');

    vi.spyOn(api, 'advisePrompt').mockResolvedValue(
      makeBaseResult({
        template: 'rewrite',
        summary: '补全了目标、边界和真证据要求',
        draft: '请检查 /api/v1/orders 接口的 500 报错，范围仅限订单查询，交付前贴出真实 curl 输出。',
        changes: ['明确排查目标与路径', '补充范围边界与真实输出证据'],
        contextMessageCount: 10,
        contextTruncated: true,
      }),
    );

    render(<Composer agent={agent} />);
    await waitFor(() => expect(screen.getByTestId('advisor-toolbar')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('advisor-btn-advisor-polish'));
    await waitFor(() => expect(screen.getByTestId('advisor-template-rewrite')).toBeInTheDocument());

    // Truncation metadata badge & direct-send button present
    expect(screen.getByTestId('advisor-context-meta').textContent).toContain('基于最近 10 条对话');
    expect(screen.getByTestId('advisor-direct-send-btn')).toBeInTheDocument();

    // Collapsible original & changes
    expect(screen.queryByTestId('advisor-rewrite-diff-body')).toBeNull();
    fireEvent.click(screen.getByTestId('advisor-rewrite-diff-toggle'));
    const diffBody = screen.getByTestId('advisor-rewrite-diff-body');
    expect(diffBody.textContent).toContain('帮我看看这个接口');
    expect(diffBody.textContent).toContain('明确排查目标与路径');

    // Edit rewritten text before replacing
    const textarea = screen.getByTestId('advisor-rewrite-textarea') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: `${textarea.value} 谢谢` } });

    // Replace draft -> closes popup, updates draft, and shows normal-flow undo banner (not inside absolute bottom:100% overlay)
    fireEvent.click(screen.getByTestId('advisor-replace-draft-btn'));
    expect(screen.queryByTestId('advisor-popup')).toBeNull();
    expect(useChatStore.getState().draftByAgent[agent.id]?.text).toContain('谢谢');

    const undoBanner = screen.getByTestId('advisor-undo-banner');
    expect(undoBanner).toBeInTheDocument();
    expect(undoBanner.closest('[style*="bottom: 100%"]')).toBeNull();

    // One-click undo restores exact original draft
    fireEvent.click(screen.getByTestId('advisor-undo-btn'));
    expect(useChatStore.getState().draftByAgent[agent.id]?.text).toBe('帮我看看这个接口');
    expect(screen.queryByTestId('advisor-undo-banner')).toBeNull();
  });

  it('handles options template append vs fill when draft is empty vs non-empty', async () => {
    const agent = makeAgent('bot-a', 'BotA');
    useRosterStore.setState({ agents: [agent], selectedAgentId: agent.id });

    vi.spyOn(api, 'advisePrompt').mockResolvedValue(
      makeBaseResult({
        template: 'options',
        summary: '当前卡在需求范围还没收口',
        terms: [{ term: '边界', explanation: '明确这次不做什么' }],
        options: [
          {
            id: 'opt-a',
            label: '先对齐边界',
            prompt: '请先复述这次目标与边界，再动手。',
            rationale: '避免返工',
          },
        ],
      }),
    );

    render(<Composer agent={agent} />);
    await waitFor(() => expect(screen.getByTestId('advisor-toolbar')).toBeInTheDocument());

    // 1. Empty draft -> shows 填入草稿 (not 追加填入)
    fireEvent.click(screen.getByTestId('advisor-btn-advisor-stuck'));
    await waitFor(() => expect(screen.getByTestId('advisor-template-options')).toBeInTheDocument());
    expect(screen.getByTestId('advisor-term-chip').textContent).toContain('边界');
    expect(screen.getByTestId('advisor-option-fill-opt-a')).toBeInTheDocument();
    expect(screen.queryByTestId('advisor-option-append-opt-a')).toBeNull();

    fireEvent.click(screen.getByTestId('advisor-option-fill-opt-a'));
    expect(useChatStore.getState().draftByAgent[agent.id]?.text).toBe('请先复述这次目标与边界，再动手。');

    // 2. Non-empty draft -> shows 追加填入 and 替换草稿
    fireEvent.click(screen.getByTestId('advisor-btn-advisor-stuck'));
    await waitFor(() => expect(screen.getByTestId('advisor-option-append-opt-a')).toBeInTheDocument());
    expect(screen.getByTestId('advisor-option-replace-opt-a')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('advisor-option-append-opt-a'));
    expect(useChatStore.getState().draftByAgent[agent.id]?.text).toBe(
      '请先复述这次目标与边界，再动手。\n请先复述这次目标与边界，再动手。',
    );
  });

  it('renders explain template with header copy (no bottom close footer) and follow-up fill + direct-send only when present', async () => {
    const agent = makeAgent('bot-a', 'BotA');
    useRosterStore.setState({ agents: [agent], selectedAgentId: agent.id });

    const adviseSpy = vi.spyOn(api, 'advisePrompt').mockResolvedValueOnce(
      makeBaseResult({
        template: 'explain',
        summary: '大白话：接口超时是因为锁冲突。',
        sections: [{ title: '结论', items: ['先释放旧连接再重试'] }],
        suggestedFollowUp: '',
      }),
    );

    render(<Composer agent={agent} />);
    await waitFor(() => expect(screen.getByTestId('advisor-toolbar')).toBeInTheDocument());

    // Without suggestedFollowUp -> header copy present, NO bottom close footer, NO direct-send on summary body
    fireEvent.click(screen.getByTestId('advisor-btn-advisor-plain'));
    await waitFor(() => expect(screen.getByTestId('advisor-template-explain')).toBeInTheDocument());
    expect(screen.getByTestId('advisor-copy-btn')).toBeInTheDocument();
    expect(screen.queryByTestId('advisor-explain-close-btn')).toBeNull();
    expect(screen.queryByTestId('advisor-followup-fill-btn')).toBeNull();
    expect(screen.queryByTestId('advisor-followup-send-btn')).toBeNull();
    expect(screen.getByTestId('advisor-popup').textContent).not.toContain('直接发送');
    fireEvent.click(screen.getByTestId('advisor-close-btn'));

    // With suggestedFollowUp -> both 填入草稿 and 直接发送 appear on the follow-up row
    adviseSpy.mockResolvedValueOnce(
      makeBaseResult({
        template: 'explain',
        summary: '进展梳理完成',
        sections: [{ title: '等我拍板的决定', items: ['是否保留旧接口'] }],
        suggestedFollowUp: '请告诉我保留旧接口会多花多少成本？',
      }),
    );
    fireEvent.click(screen.getByTestId('advisor-btn-advisor-plain'));
    await waitFor(() => expect(screen.getByTestId('advisor-followup-fill-btn')).toBeInTheDocument());
    expect(screen.getByTestId('advisor-followup-send-btn')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('advisor-followup-fill-btn'));
    expect(useChatStore.getState().draftByAgent[agent.id]?.text).toBe('请告诉我保留旧接口会多花多少成本？');
  });

  it('supports direct-send on rewrite (clears main draft), options (sends option only without concatenating), explain follow-up, and enforces mismatch/uploading guards', async () => {
    const botA = makeAgent('bot-a', 'BotA');
    const botB = makeAgent('bot-b', 'BotB');
    useRosterStore.setState({ agents: [botA, botB], selectedAgentId: botA.id });
    useChatStore.getState().setDraftText(botA.id, '旧的粗糙草稿');

    const sendSpy = vi.spyOn(useChatStore.getState(), 'sendMessage').mockResolvedValue();
    const onBeforeSend = vi.fn();
    const onSent = vi.fn();
    const adviseSpy = vi.spyOn(api, 'advisePrompt');

    const { rerender } = render(
      <Composer agent={botA} onBeforeSend={onBeforeSend} onSent={onSent} />,
    );
    await waitFor(() => expect(screen.getByTestId('advisor-toolbar')).toBeInTheDocument());

    // 1. Rewrite direct-send: sends editable text, clears old rough draft in main input, closes popup
    adviseSpy.mockResolvedValueOnce(
      makeBaseResult({ template: 'rewrite', summary: '已优化', draft: '优化后的完整提示词' }),
    );
    fireEvent.click(screen.getByTestId('advisor-btn-advisor-polish'));
    await waitFor(() => expect(screen.getByTestId('advisor-direct-send-btn')).toBeInTheDocument());
    fireEvent.change(screen.getByTestId('advisor-rewrite-textarea'), {
      target: { value: '优化后的完整提示词（已微调）' },
    });
    fireEvent.click(screen.getByTestId('advisor-direct-send-btn'));
    expect(screen.queryByTestId('advisor-popup')).toBeNull();
    expect(useChatStore.getState().draftByAgent[botA.id]?.text).toBe('');
    expect(sendSpy).toHaveBeenCalledWith(botA.id, {
      overrideText: '优化后的完整提示词（已微调）',
      clearDraft: true,
    });
    expect(onBeforeSend).toHaveBeenCalledTimes(1);
    expect(onSent).toHaveBeenCalledTimes(1);

    // 2. Options direct-send: sends ONLY option prompt, never concatenates unsent main draft
    act(() => {
      useChatStore.getState().setDraftText(botA.id, '未发送的主输入框草稿');
    });
    adviseSpy.mockResolvedValueOnce(
      makeBaseResult({
        template: 'options',
        summary: '诊断完成',
        options: [{ id: 'opt-a', label: '先查前提', prompt: '请先列出所有默认前提', rationale: '' }],
      }),
    );
    fireEvent.click(screen.getByTestId('advisor-btn-advisor-stuck'));
    await waitFor(() => expect(screen.getByTestId('advisor-option-send-opt-a')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('advisor-option-send-opt-a'));
    expect(screen.queryByTestId('advisor-popup')).toBeNull();
    expect(sendSpy).toHaveBeenCalledWith(botA.id, {
      overrideText: '请先列出所有默认前提',
      clearDraft: false,
    });
    expect(useChatStore.getState().draftByAgent[botA.id]?.text).toBe('未发送的主输入框草稿');

    // 3. Guards: uploading attachment disables direct-send; switching bot disables direct-send
    act(() => {
      useChatStore.getState().addDraftAttachment(botA.id, {
        id: 'att-up',
        name: 'big.png',
        mimeType: 'image/png',
        size: 1000,
        status: 'uploading',
      });
    });
    adviseSpy.mockResolvedValueOnce(
      makeBaseResult({
        template: 'explain',
        summary: '结论',
        suggestedFollowUp: '下一步先验什么？',
      }),
    );
    fireEvent.click(screen.getByTestId('advisor-btn-advisor-plain'));
    await waitFor(() => expect(screen.getByTestId('advisor-followup-send-btn')).toBeInTheDocument());
    expect(screen.getByTestId('advisor-followup-send-btn')).toBeDisabled();

    // Remove uploading attachment -> enabled, then switch bot -> disabled again
    act(() => {
      useChatStore.getState().removeDraftAttachment(botA.id, 'att-up');
    });
    await waitFor(() => expect(screen.getByTestId('advisor-followup-send-btn')).not.toBeDisabled());
    rerender(<Composer agent={botB} onBeforeSend={onBeforeSend} onSent={onSent} />);
    expect(screen.getByTestId('advisor-followup-send-btn')).toBeDisabled();
  });

  it('guards against draftHash conflict instead of silently overwriting, offering overwrite/copy/cancel', async () => {
    const agent = makeAgent('bot-a', 'BotA');
    useRosterStore.setState({ agents: [agent], selectedAgentId: agent.id });
    useChatStore.getState().setDraftText(agent.id, '原始草稿');

    let resolveReq!: (val: AdvisorResultView) => void;
    vi.spyOn(api, 'advisePrompt').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveReq = resolve;
        }),
    );

    render(<Composer agent={agent} />);
    await waitFor(() => expect(screen.getByTestId('advisor-toolbar')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('advisor-btn-advisor-polish'));
    await waitFor(() => expect(screen.getByTestId('advisor-loading')).toBeInTheDocument());

    // User edits draft while request is in flight!
    act(() => {
      useChatStore.getState().setDraftText(agent.id, '用户刚补充的新内容');
    });

    await act(async () => {
      resolveReq(
        makeBaseResult({
          template: 'rewrite',
          summary: '打磨完成',
          draft: 'AI 改写后的草稿',
        }),
      );
    });
    await waitFor(() => expect(screen.getByTestId('advisor-replace-draft-btn')).toBeInTheDocument());

    // Clicking 替换草稿 MUST NOT overwrite silently — must show conflict prompt
    fireEvent.click(screen.getByTestId('advisor-replace-draft-btn'));
    expect(screen.getByTestId('advisor-draft-conflict')).toBeInTheDocument();
    expect(useChatStore.getState().draftByAgent[agent.id]?.text).toBe('用户刚补充的新内容');

    // Cancel keeps user's edited draft
    fireEvent.click(screen.getByTestId('advisor-conflict-cancel'));
    expect(screen.queryByTestId('advisor-draft-conflict')).toBeNull();
    expect(useChatStore.getState().draftByAgent[agent.id]?.text).toBe('用户刚补充的新内容');

    // Trigger again and confirm Overwrite -> replaces draft AND allows undo back to edited draft
    fireEvent.click(screen.getByTestId('advisor-replace-draft-btn'));
    fireEvent.click(screen.getByTestId('advisor-conflict-overwrite'));
    expect(useChatStore.getState().draftByAgent[agent.id]?.text).toBe('AI 改写后的草稿');
    fireEvent.click(screen.getByTestId('advisor-undo-btn'));
    expect(useChatStore.getState().draftByAgent[agent.id]?.text).toBe('用户刚补充的新内容');
  });

  it('refuses to fill draft when user switches to a different agent', async () => {
    const botA = makeAgent('bot-a', 'BotA');
    const botB = makeAgent('bot-b', 'BotB');
    useRosterStore.setState({ agents: [botA, botB], selectedAgentId: botA.id });
    useChatStore.getState().setDraftText(botA.id, 'Bot A 的草稿');
    useChatStore.getState().setDraftText(botB.id, 'Bot B 原草稿');

    vi.spyOn(api, 'advisePrompt').mockResolvedValue(
      makeBaseResult({
        template: 'rewrite',
        summary: '打磨完成',
        draft: '应该属于 Bot A 的改写',
      }),
    );

    const { rerender } = render(<Composer agent={botA} />);
    await waitFor(() => expect(screen.getByTestId('advisor-toolbar')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('advisor-btn-advisor-polish'));
    await waitFor(() => expect(screen.getByTestId('advisor-replace-draft-btn')).toBeInTheDocument());

    // Switch active agent to Bot B
    rerender(<Composer agent={botB} />);

    expect(screen.getByTestId('advisor-agent-mismatch')).toBeInTheDocument();
    expect(screen.getByTestId('advisor-replace-draft-btn')).toBeDisabled();
    fireEvent.click(screen.getByTestId('advisor-replace-draft-btn'));
    // Bot B's draft is untouched
    expect(useChatStore.getState().draftByAgent[botB.id]?.text).toBe('Bot B 原草稿');
  });

  it('supports AbortController Stop while generating, Esc close, and light error + Retry without losing draft', async () => {
    const agent = makeAgent('bot-a', 'BotA');
    useRosterStore.setState({ agents: [agent], selectedAgentId: agent.id });
    useChatStore.getState().setDraftText(agent.id, '绝不能丢失的草稿');

    let capturedSignal: AbortSignal | undefined;
    const adviseSpy = vi.spyOn(api, 'advisePrompt').mockImplementation((_body, signal) => {
      capturedSignal = signal;
      return new Promise(() => undefined);
    });

    render(<Composer agent={agent} />);
    await waitFor(() => expect(screen.getByTestId('advisor-toolbar')).toBeInTheDocument());

    // Stop via AbortController + progress hint visible
    fireEvent.click(screen.getByTestId('advisor-btn-advisor-polish'));
    await waitFor(() => expect(screen.getByTestId('advisor-stop-btn')).toBeInTheDocument());
    expect(screen.getByTestId('advisor-loading').textContent).toContain('正在结合最近上文思考… 通常需 5–12 秒');
    expect(capturedSignal?.aborted).toBe(false);
    fireEvent.click(screen.getByTestId('advisor-stop-btn'));
    expect(capturedSignal?.aborted).toBe(true);
    expect(screen.queryByTestId('advisor-popup')).toBeNull();
    expect(useChatStore.getState().draftByAgent[agent.id]?.text).toBe('绝不能丢失的草稿');

    // Error + Retry + Esc close
    adviseSpy.mockRejectedValueOnce(new Error('参谋生成超时（25s），请重试'));
    fireEvent.click(screen.getByTestId('advisor-btn-advisor-polish'));
    await waitFor(() => expect(screen.getByTestId('advisor-error')).toBeInTheDocument());
    expect(screen.getByTestId('advisor-error').textContent).toContain('超时');
    expect(useChatStore.getState().draftByAgent[agent.id]?.text).toBe('绝不能丢失的草稿');

    adviseSpy.mockResolvedValueOnce(
      makeBaseResult({ template: 'rewrite', summary: '重试成功', draft: '重试后的草稿' }),
    );
    fireEvent.click(screen.getByTestId('advisor-retry-btn'));
    await waitFor(() => expect(screen.getByTestId('advisor-template-rewrite')).toBeInTheDocument());

    // Esc closes popup
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('advisor-popup')).toBeNull();
    expect(useChatStore.getState().draftByAgent[agent.id]?.text).toBe('绝不能丢失的草稿');
  });

  it('invalidates undo banner on any non-undo draft edit (typing or shortcut append)', async () => {
    const agent = makeAgent('bot-a', 'BotA');
    useRosterStore.setState({ agents: [agent], selectedAgentId: agent.id });
    useChatStore.getState().setDraftText(agent.id, '原始草稿');

    vi.spyOn(api, 'advisePrompt').mockResolvedValue(
      makeBaseResult({
        template: 'rewrite',
        summary: '打磨完成',
        draft: '改写后的草稿',
      }),
    );

    render(<Composer agent={agent} />);
    await waitFor(() => expect(screen.getByTestId('advisor-toolbar')).toBeInTheDocument());

    // Replace draft -> undo banner appears
    fireEvent.click(screen.getByTestId('advisor-btn-advisor-polish'));
    await waitFor(() => expect(screen.getByTestId('advisor-replace-draft-btn')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('advisor-replace-draft-btn'));
    expect(screen.getByTestId('advisor-undo-banner')).toBeInTheDocument();

    // User manually edits draft -> undo banner disappears automatically
    const composerInput = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(composerInput, { target: { value: '改写后的草稿 + 手动补充' } });
    await waitFor(() => expect(screen.queryByTestId('advisor-undo-banner')).toBeNull());

    // Replace again, then click a shortcut to append -> undo banner also disappears automatically
    fireEvent.click(screen.getByTestId('advisor-btn-advisor-polish'));
    await waitFor(() => expect(screen.getByTestId('advisor-replace-draft-btn')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('advisor-replace-draft-btn'));
    expect(screen.getByTestId('advisor-undo-banner')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('shortcut-btn-shortcut-real-evidence'));
    await waitFor(() => expect(screen.queryByTestId('advisor-undo-banner')).toBeNull());
  });

  it('clears undo banner when switching bot and keeps it cleared after switching back', async () => {
    const botA = makeAgent('bot-a', 'BotA');
    const botB = makeAgent('bot-b', 'BotB');
    useRosterStore.setState({ agents: [botA, botB], selectedAgentId: botA.id });
    useChatStore.getState().setDraftText(botA.id, 'Bot A 原稿');

    vi.spyOn(api, 'advisePrompt').mockResolvedValue(
      makeBaseResult({
        template: 'rewrite',
        summary: '打磨完成',
        draft: 'Bot A 改写稿',
      }),
    );

    const { rerender } = render(<Composer agent={botA} />);
    await waitFor(() => expect(screen.getByTestId('advisor-toolbar')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('advisor-btn-advisor-polish'));
    await waitFor(() => expect(screen.getByTestId('advisor-replace-draft-btn')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('advisor-replace-draft-btn'));
    expect(screen.getByTestId('advisor-undo-banner')).toBeInTheDocument();

    // Switch to Bot B -> undo banner cleared
    rerender(<Composer agent={botB} />);
    await waitFor(() => expect(screen.queryByTestId('advisor-undo-banner')).toBeNull());

    // Switch back to Bot A -> stale undo banner must NOT reappear
    rerender(<Composer agent={botA} />);
    expect(screen.queryByTestId('advisor-undo-banner')).toBeNull();
  });

  it('closes only the topmost layer on Esc when both toolbar menu and advisor popup are open', async () => {
    const agent = makeAgent('bot-a', 'BotA');
    useRosterStore.setState({ agents: [agent], selectedAgentId: agent.id });

    vi.spyOn(api, 'advisePrompt').mockResolvedValue(
      makeBaseResult({
        template: 'options',
        summary: '诊断结果',
        options: [{ id: 'opt-a', label: '选项 A', prompt: '追问 A', rationale: '' }],
      }),
    );

    render(<Composer agent={agent} />);
    await waitFor(() => expect(screen.getByTestId('advisor-toolbar')).toBeInTheDocument());

    // Open advisor popup
    fireEvent.click(screen.getByTestId('advisor-btn-advisor-stuck'));
    await waitFor(() => expect(screen.getByTestId('advisor-popup')).toBeInTheDocument());

    // Also open toolbar shortcut menu (topmost layer)
    fireEvent.click(screen.getByTestId('shortcut-menu-btn'));
    expect(screen.getByTestId('shortcut-menu')).toBeInTheDocument();

    // First Esc closes ONLY the toolbar menu, leaving the advisor popup open
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('shortcut-menu')).toBeNull();
    expect(screen.getByTestId('advisor-popup')).toBeInTheDocument();

    // Second Esc closes the advisor popup
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('advisor-popup')).toBeNull();
  });

  it('pins conflict prompt outside scrollable body and disables Retry when switched to another bot', async () => {
    const botA = makeAgent('bot-a', 'BotA');
    const botB = makeAgent('bot-b', 'BotB');
    useRosterStore.setState({ agents: [botA, botB], selectedAgentId: botA.id });
    useChatStore.getState().setDraftText(botA.id, '原始草稿');

    const adviseSpy = vi.spyOn(api, 'advisePrompt').mockResolvedValueOnce(
      makeBaseResult({
        template: 'options',
        summary: '诊断',
        options: [{ id: 'opt-a', label: '选项 A', prompt: '替换为选项 A', rationale: '' }],
      }),
    );

    const { rerender } = render(<Composer agent={botA} />);
    await waitFor(() => expect(screen.getByTestId('advisor-toolbar')).toBeInTheDocument());

    // Trigger conflict in options template and verify conflict banner is pinned outside scrollable body
    fireEvent.click(screen.getByTestId('advisor-btn-advisor-stuck'));
    await waitFor(() => expect(screen.getByTestId('advisor-option-replace-opt-a')).toBeInTheDocument());
    act(() => {
      useChatStore.getState().setDraftText(botA.id, '刚编辑过的草稿');
    });
    fireEvent.click(screen.getByTestId('advisor-option-replace-opt-a'));
    const conflict = screen.getByTestId('advisor-draft-conflict');
    const body = screen.getByTestId('advisor-popup-body');
    expect(body.contains(conflict)).toBe(false);

    // Close and trigger an error on Bot A, then switch to Bot B -> Retry must be disabled
    fireEvent.click(screen.getByTestId('advisor-close-btn'));
    adviseSpy.mockRejectedValueOnce(new Error('参谋生成超时（25s），请重试'));
    fireEvent.click(screen.getByTestId('advisor-btn-advisor-polish'));
    await waitFor(() => expect(screen.getByTestId('advisor-retry-btn')).toBeInTheDocument());

    rerender(<Composer agent={botB} />);
    const retryBtn = screen.getByTestId('advisor-retry-btn');
    expect(retryBtn).toBeDisabled();
    fireEvent.click(retryBtn);
    expect(adviseSpy).toHaveBeenCalledTimes(2);
  });

  it('clears inline ghost completion and recomputes textarea height on programmatic shortcut/advisor writes', async () => {
    const agent = makeAgent('bot-a', 'BotA');
    useRosterStore.setState({ agents: [agent], selectedAgentId: agent.id });
    vi.spyOn(api, 'getInlineCompletion').mockResolvedValue({
      enabled: true,
      text: '帮我查',
      completion: '一下日志',
      source: 'model',
      cached: false,
      lang: 'zh-CN',
    });

    render(<Composer agent={agent} />);
    await waitFor(() => expect(screen.getByTestId('advisor-toolbar')).toBeInTheDocument());

    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;
    Object.defineProperty(textarea, 'scrollHeight', { configurable: true, value: 120 });
    fireEvent.focus(textarea);
    fireEvent.change(textarea, { target: { value: '帮我查' } });

    // Wait for ghost completion to appear
    await waitFor(() => expect(screen.getByText('一下日志')).toBeInTheDocument(), { timeout: 2000 });

    // Clicking a shortcut programmatically inserts text, clears stale ghost completion, and recomputes textarea height
    fireEvent.click(screen.getByTestId('shortcut-btn-shortcut-real-evidence'));
    await waitFor(() => expect(screen.queryByText('一下日志')).toBeNull());
    await waitFor(() => expect(textarea.style.height).toBe('120px'));
  });

  it('sends only shortcut text in send mode while preserving main draft, staged attachments, and quote, and resetting ghost/undo state', async () => {
    const agent = makeAgent('bot-a', 'BotA');
    useRosterStore.setState({ agents: [agent], selectedAgentId: agent.id });
    vi.spyOn(api, 'getSuggestionsSettings').mockResolvedValue({
      enabled: true,
      aiEnabled: true,
      completionEnabled: true,
      learningEnabled: true,
      localCompletionEnabled: true,
      quickPhrases: [],
      ...DEFAULT_ADVISOR_CONFIG,
      advisorEnhancedEnabled: true,
      shortcutClickMode: 'send',
      updatedAt: null,
    });
    vi.spyOn(api, 'advisePrompt').mockResolvedValue(
      makeBaseResult({
        template: 'rewrite',
        summary: '已优化',
        draft: '这是主输入框里未发出去的旧草稿',
      }),
    );
    const sendPromptSpy = vi.spyOn(api, 'sendPrompt').mockResolvedValue({ ok: true, accepted: true } as never);
    const clearDraftSpy = vi.spyOn(api, 'clearAgentDraft').mockResolvedValue({ ok: true } as never);
    const onBeforeSend = vi.fn();
    const onSent = vi.fn();

    useChatStore.getState().setDraftText(agent.id, '原始草稿');
    useChatStore.getState().addDraftAttachment(agent.id, {
      id: 'att-ready-1',
      name: 'notes.md',
      mimeType: 'text/markdown',
      size: 256,
      status: 'ready',
      committedPath: '/tmp/notes.md',
    });
    useChatStore.getState().setQuote(agent.id, {
      entryId: 'entry-quote-1',
      excerpt: '被引用的历史消息',
    });

    render(<Composer agent={agent} onBeforeSend={onBeforeSend} onSent={onSent} />);
    await waitFor(() => expect(screen.getByTestId('advisor-toolbar')).toBeInTheDocument());

    // Create an active undo banner first so we verify shortcut send clears it
    fireEvent.click(screen.getByTestId('advisor-btn-advisor-polish'));
    await waitFor(() => expect(screen.getByTestId('advisor-replace-draft-btn')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('advisor-replace-draft-btn'));
    expect(screen.getByTestId('advisor-undo-banner')).toBeInTheDocument();

    // Click shortcut "给依据" in click-to-send mode
    fireEvent.click(screen.getByTestId('shortcut-btn-shortcut-real-evidence'));

    await waitFor(() => expect(sendPromptSpy).toHaveBeenCalledTimes(1));
    const sentPayload = sendPromptSpy.mock.calls[0]?.[0];
    expect(sentPayload?.prompt).toContain('交付前请对真实产物跑验证');
    expect(sentPayload?.prompt).not.toContain('这是主输入框里未发出去的旧草稿');
    expect(sentPayload?.attachmentPaths).toBeUndefined();
    expect(sentPayload?.replyTo).toBeUndefined();
    expect(sentPayload?.clearDraft).toBe(false);
    expect(clearDraftSpy).not.toHaveBeenCalled();
    expect(onBeforeSend).toHaveBeenCalledTimes(1);
    expect(onSent).toHaveBeenCalledTimes(1);

    // Undo banner is cleared, while main draft, staged attachment, and quote remain intact
    expect(screen.queryByTestId('advisor-undo-banner')).toBeNull();
    const preservedDraft = useChatStore.getState().draftByAgent[agent.id];
    expect(preservedDraft?.text).toBe('这是主输入框里未发出去的旧草稿');
    expect(preservedDraft?.attachments).toHaveLength(1);
    expect(preservedDraft?.attachments[0]?.id).toBe('att-ready-1');
    expect(preservedDraft?.quote?.entryId).toBe('entry-quote-1');

    // Guard: when an attachment is uploading, shortcut send does not fire and does not touch draft
    act(() => {
      useChatStore.getState().addDraftAttachment(agent.id, {
        id: 'att-up-1',
        name: 'uploading.png',
        mimeType: 'image/png',
        size: 512,
        status: 'uploading',
      });
    });
    fireEvent.click(screen.getByTestId('shortcut-btn-shortcut-grill-me'));
    expect(sendPromptSpy).toHaveBeenCalledTimes(1);
    expect(useChatStore.getState().draftByAgent[agent.id]?.text).toBe('这是主输入框里未发出去的旧草稿');
  });

  it('keeps server draft intact when clearDraft is false and isolates outbox replyTo on send failure', async () => {
    const agent = makeAgent('bot-a', 'BotA');
    useRosterStore.setState({ agents: [agent], selectedAgentId: agent.id });
    useOutboxStore.setState({ items: [] });

    useChatStore.getState().setDraftText(agent.id, '服务端也要保留的旧草稿');
    useChatStore.getState().addDraftAttachment(agent.id, {
      id: 'att-r1',
      name: 'report.txt',
      mimeType: 'text/plain',
      size: 64,
      status: 'ready',
      committedPath: '/tmp/report.txt',
    });
    useChatStore.getState().setQuote(agent.id, {
      entryId: 'entry-quote-99',
      excerpt: '主输入框引用',
    });

    const sendPromptSpy = vi.spyOn(api, 'sendPrompt').mockResolvedValueOnce({ ok: true, accepted: true } as never);
    const clearDraftSpy = vi.spyOn(api, 'clearAgentDraft').mockResolvedValue({ ok: true } as never);

    // 1. Success with clearDraft: false -> api.clearAgentDraft MUST NOT be called
    await useChatStore.getState().sendMessage(agent.id, {
      overrideText: '仅发送选项文本',
      clearDraft: false,
    });
    expect(sendPromptSpy).toHaveBeenCalledTimes(1);
    expect(sendPromptSpy.mock.calls[0]?.[0]).toMatchObject({
      agentId: agent.id,
      prompt: '仅发送选项文本',
      clearDraft: false,
    });
    expect(sendPromptSpy.mock.calls[0]?.[0]?.replyTo).toBeUndefined();
    expect(sendPromptSpy.mock.calls[0]?.[0]?.attachmentPaths).toBeUndefined();
    expect(clearDraftSpy).not.toHaveBeenCalled();
    expect(useChatStore.getState().draftByAgent[agent.id]?.text).toBe('服务端也要保留的旧草稿');

    // 2. Failure with overrideText + clearDraft: false -> outbox entry must isolate replyTo (undefined) and preserve clearDraft: false on retry
    sendPromptSpy.mockRejectedValueOnce(new Error('network down'));
    vi.spyOn(api, 'promptAcceptanceStatus').mockRejectedValueOnce(new Error('404'));

    await useChatStore.getState().sendMessage(agent.id, {
      overrideText: '失败后进入 outbox 的独立消息',
      clearDraft: false,
    });

    const outboxItems = useOutboxStore.getState().items;
    expect(outboxItems).toHaveLength(1);
    expect(outboxItems[0]).toMatchObject({
      agentId: agent.id,
      prompt: '失败后进入 outbox 的独立消息',
      attachmentPaths: [],
      attachmentNames: [],
      clearDraft: false,
    });
    expect(outboxItems[0]?.replyTo).toBeUndefined();
    expect(clearDraftSpy).not.toHaveBeenCalled();
    expect(useChatStore.getState().draftByAgent[agent.id]?.quote?.entryId).toBe('entry-quote-99');

    // Retrying the outbox item also forwards clearDraft: false to api.sendPrompt
    vi.spyOn(api, 'promptAcceptanceStatus').mockResolvedValueOnce({ accepted: false } as never);
    sendPromptSpy.mockResolvedValueOnce({ ok: true, accepted: true } as never);
    await useOutboxStore.getState().retryItem(outboxItems[0]!.id, true);
    expect(sendPromptSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        agentId: agent.id,
        prompt: '失败后进入 outbox 的独立消息',
        clearDraft: false,
      }),
    );
  });

  it('forwards clearDraft: false through api.sendPrompt for options and explain follow-up direct sends, and omits it for rewrite direct send', async () => {
    const agent = makeAgent('bot-a', 'BotA');
    useRosterStore.setState({ agents: [agent], selectedAgentId: agent.id });
    useChatStore.getState().setDraftText(agent.id, '主输入框未发送旧草稿');

    const sendPromptSpy = vi.spyOn(api, 'sendPrompt').mockResolvedValue({ ok: true, accepted: true } as never);
    const clearDraftSpy = vi.spyOn(api, 'clearAgentDraft').mockResolvedValue({ ok: true } as never);
    const adviseSpy = vi.spyOn(api, 'advisePrompt');

    render(<Composer agent={agent} />);
    await waitFor(() => expect(screen.getByTestId('advisor-toolbar')).toBeInTheDocument());

    // 1. Options direct-send -> api.sendPrompt receives clearDraft: false
    adviseSpy.mockResolvedValueOnce(
      makeBaseResult({
        template: 'options',
        summary: '诊断',
        options: [{ id: 'opt-1', label: '先对齐', prompt: '请先列出前提', rationale: '' }],
      }),
    );
    fireEvent.click(screen.getByTestId('advisor-btn-advisor-stuck'));
    await waitFor(() => expect(screen.getByTestId('advisor-option-send-opt-1')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('advisor-option-send-opt-1'));
    await waitFor(() => expect(sendPromptSpy).toHaveBeenCalledTimes(1));
    expect(sendPromptSpy.mock.calls[0]?.[0]).toMatchObject({
      agentId: agent.id,
      prompt: '请先列出前提',
      clearDraft: false,
    });
    expect(clearDraftSpy).not.toHaveBeenCalled();

    // 2. Explain follow-up direct-send -> api.sendPrompt receives clearDraft: false
    adviseSpy.mockResolvedValueOnce(
      makeBaseResult({
        template: 'explain',
        summary: '结论',
        suggestedFollowUp: '下一步先验哪条接口？',
      }),
    );
    fireEvent.click(screen.getByTestId('advisor-btn-advisor-plain'));
    await waitFor(() => expect(screen.getByTestId('advisor-followup-send-btn')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('advisor-followup-send-btn'));
    await waitFor(() => expect(sendPromptSpy).toHaveBeenCalledTimes(2));
    expect(sendPromptSpy.mock.calls[1]?.[0]).toMatchObject({
      agentId: agent.id,
      prompt: '下一步先验哪条接口？',
      clearDraft: false,
    });
    expect(clearDraftSpy).not.toHaveBeenCalled();

    // 3. Rewrite direct-send -> clears main draft and omits clearDraft: false
    adviseSpy.mockResolvedValueOnce(
      makeBaseResult({
        template: 'rewrite',
        summary: '已优化',
        draft: '优化后的完整提示词',
      }),
    );
    fireEvent.click(screen.getByTestId('advisor-btn-advisor-polish'));
    await waitFor(() => expect(screen.getByTestId('advisor-direct-send-btn')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('advisor-direct-send-btn'));
    await waitFor(() => expect(sendPromptSpy).toHaveBeenCalledTimes(3));
    expect(sendPromptSpy.mock.calls[2]?.[0]?.prompt).toBe('优化后的完整提示词');
    expect(sendPromptSpy.mock.calls[2]?.[0]?.clearDraft).toBeUndefined();
    expect(clearDraftSpy).toHaveBeenCalledWith(agent.id);
  });

  it('closes open popup, aborts in-flight request, and clears undo banner when enhanced mode is disabled', async () => {
    const agent = makeAgent('bot-a', 'BotA');
    useRosterStore.setState({ agents: [agent], selectedAgentId: agent.id });
    useChatStore.getState().setDraftText(agent.id, '原始草稿');

    let capturedSignal: AbortSignal | undefined;
    const adviseSpy = vi.spyOn(api, 'advisePrompt').mockImplementationOnce((_body, signal) => {
      capturedSignal = signal;
      return new Promise(() => undefined);
    });

    render(<Composer agent={agent} />);
    await waitFor(() => expect(screen.getByTestId('advisor-toolbar')).toBeInTheDocument());

    // 1. Open popup with in-flight request, then disable enhanced mode via settings event
    fireEvent.click(screen.getByTestId('advisor-btn-advisor-polish'));
    await waitFor(() => expect(screen.getByTestId('advisor-popup')).toBeInTheDocument());
    expect(capturedSignal?.aborted).toBe(false);

    act(() => {
      window.dispatchEvent(
        new CustomEvent('rokbot:advisor-settings-updated', {
          detail: { ...DEFAULT_ADVISOR_CONFIG, advisorEnhancedEnabled: false },
        }),
      );
    });

    await waitFor(() => {
      expect(screen.queryByTestId('advisor-popup')).toBeNull();
      expect(screen.queryByTestId('advisor-toolbar')).toBeNull();
    });
    expect(capturedSignal?.aborted).toBe(true);

    // 2. Re-enable enhanced mode, produce an undo banner, then disable enhanced mode -> undo banner cleared
    act(() => {
      window.dispatchEvent(
        new CustomEvent('rokbot:advisor-settings-updated', {
          detail: { ...DEFAULT_ADVISOR_CONFIG, advisorEnhancedEnabled: true },
        }),
      );
    });
    await waitFor(() => expect(screen.getByTestId('advisor-toolbar')).toBeInTheDocument());

    adviseSpy.mockResolvedValueOnce(
      makeBaseResult({ template: 'rewrite', summary: '完成', draft: '替换后的草稿' }),
    );
    fireEvent.click(screen.getByTestId('advisor-btn-advisor-polish'));
    await waitFor(() => expect(screen.getByTestId('advisor-replace-draft-btn')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('advisor-replace-draft-btn'));
    expect(screen.getByTestId('advisor-undo-banner')).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(
        new CustomEvent('rokbot:advisor-settings-updated', {
          detail: { ...DEFAULT_ADVISOR_CONFIG, advisorEnhancedEnabled: false },
        }),
      );
    });
    await waitFor(() => expect(screen.queryByTestId('advisor-undo-banner')).toBeNull());

    // Re-enabling enhanced mode must NOT resurrect the cleared undo banner
    act(() => {
      window.dispatchEvent(
        new CustomEvent('rokbot:advisor-settings-updated', {
          detail: { ...DEFAULT_ADVISOR_CONFIG, advisorEnhancedEnabled: true },
        }),
      );
    });
    await waitFor(() => expect(screen.getByTestId('advisor-toolbar')).toBeInTheDocument());
    expect(screen.queryByTestId('advisor-undo-banner')).toBeNull();
  });

  it('allows overrideText sendMessage even while main draft has an uploading attachment, without clearing main draft', async () => {
    const agent = makeAgent('bot-a', 'BotA');
    useRosterStore.setState({ agents: [agent], selectedAgentId: agent.id });
    const sendPromptSpy = vi.spyOn(api, 'sendPrompt').mockResolvedValue({ ok: true } as any);

    useChatStore.setState((s) => ({
      draftByAgent: {
        ...s.draftByAgent,
        [agent.id]: {
          text: '主输入框未发送草稿',
          attachments: [
            {
              id: 'att-uploading-1',
              name: 'large-video.mp4',
              size: 1024,
              mimeType: 'video/mp4',
              status: 'uploading',
              progress: 40,
            },
          ],
          updatedAt: Date.now(),
        },
      },
    }));

    // Normal draft send is still blocked while main draft attachment is uploading
    await useChatStore.getState().sendMessage(agent.id);
    expect(sendPromptSpy).not.toHaveBeenCalled();

    // Override direct-send (shortcut / advisor) bypasses main draft uploading attachment and preserves draft
    await useChatStore.getState().sendMessage(agent.id, {
      overrideText: '帮我确认一下关键边界',
      clearDraft: false,
    });
    expect(sendPromptSpy).toHaveBeenCalledTimes(1);
    expect(sendPromptSpy.mock.calls[0]?.[0]).toMatchObject({
      agentId: agent.id,
      prompt: '帮我确认一下关键边界',
      clearDraft: false,
    });
    expect(useChatStore.getState().draftByAgent[agent.id]?.text).toBe('主输入框未发送草稿');
    expect(useChatStore.getState().draftByAgent[agent.id]?.attachments).toHaveLength(1);
  });
});
