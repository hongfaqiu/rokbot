import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentSummary, TolerantTranscriptEntry } from '@rokbot/protocol';
import { Composer } from '@/components/chat/Composer';
import { useChatStore } from '@/stores/chat-store';
import { useOutboxStore } from '@/stores/outbox-store';
import { useRosterStore } from '@/stores/roster-store';
import { useSessionStore } from '@/stores/session-store';
import { useUiStore } from '@/stores/ui-store';
import { api } from '@/transport';

function makeAgent(id: string, name: string, extra?: Partial<AgentSummary>): AgentSummary {
  return {
    id,
    name,
    title: name,
    description: `${name} assistant`,
    isMain: false,
    isGroup: false,
    isRunning: false,
    isComposingMessage: false,
    unreadCount: 0,
    hasUnread: false,
    lastActivityAtMs: Date.now(),
    ...extra,
  } as AgentSummary;
}

describe('Smart Input Suggestions UX, context invalidation, gestures & preview', () => {
  beforeEach(() => {
    localStorage.clear();
    useSessionStore.setState({
      hostId: 'host-ux-test',
      lang: 'zh',
      connectionState: 'open',
    });
    useChatStore.setState({
      entriesByAgent: {},
      optimisticByAgent: {},
      draftByAgent: {},
    });
    useOutboxStore.setState({ items: [], pendingKeys: new Set() });
    useUiStore.setState({
      composerSuggestionsVisible: false,
      voiceCallAgentId: null,
      pendingComposerQuote: null,
    });
    vi.restoreAllMocks();
  });

  it('refreshes on streaming settlement, message edit, quote change, and clears stale chips on Bot switch', async () => {
    const botA = makeAgent('bot-a', 'BotA');
    const botB = makeAgent('bot-b', 'BotB');
    useRosterStore.setState({ agents: [botA, botB] });
    useChatStore.setState({
      entriesByAgent: {
        'bot-a': [
          {
            id: 'm-1',
            kind: 'message',
            role: 'assistant',
            content: '正在生成',
            isStreaming: true,
            timestampMs: 1000,
          } as unknown as TolerantTranscriptEntry,
        ],
        'bot-b': [
          {
            id: 'b-1',
            kind: 'message',
            role: 'assistant',
            content: 'Bot B ready',
            timestampMs: 2000,
          } as unknown as TolerantTranscriptEntry,
        ],
      },
    });

    vi.spyOn(api, 'listPlugins').mockResolvedValue({ ok: true, machines: [] });
    const sugSpy = vi.spyOn(api, 'getSuggestions').mockImplementation(async (body) => {
      if (body.agentId === 'bot-b') {
        return {
          enabled: true,
          aiEnabled: true,
          quickPhrases: [],
          aiSuggestions: ['BotB exclusive chip'],
          frequentSuggestions: [],
          suggestions: [],
          items: [],
          source: 'model',
          cached: false,
          lang: 'zh',
          agentId: 'bot-b',
          requestId: 'rb',
          historyId: 'hb',
        };
      }
      if (body.quotes && body.quotes.length > 0) {
        return {
          enabled: true,
          aiEnabled: true,
          quickPhrases: [],
          aiSuggestions: ['解释一下这段引用'],
          frequentSuggestions: [],
          suggestions: [],
          items: [],
          source: 'model',
          cached: false,
          lang: 'zh',
          agentId: 'bot-a',
          requestId: 'rq',
          historyId: 'hq',
        };
      }
      return {
        enabled: true,
        aiEnabled: true,
        quickPhrases: [],
        aiSuggestions: ['BotA settled chip'],
        frequentSuggestions: [],
        suggestions: [],
        items: [],
        source: 'model',
        cached: false,
        lang: 'zh',
        agentId: 'bot-a',
        requestId: 'ra',
        historyId: 'ha',
      };
    });

    const { rerender } = render(<Composer agent={botA} />);
    const input = screen.getByTestId('composer-input');
    fireEvent.focus(input);

    // While last entry is streaming, does not fire settled suggestions fetch yet
    expect(sugSpy).not.toHaveBeenCalled();

    // Streaming settles in-place (same entry ID m-1, isStreaming -> false) -> immediately fetches
    act(() => {
      useChatStore.setState({
        entriesByAgent: {
          ...useChatStore.getState().entriesByAgent,
          'bot-a': [
            {
              id: 'm-1',
              kind: 'message',
              role: 'assistant',
              content: '已完成完整分析，请查看第 3 项结论。',
              isStreaming: false,
              timestampMs: 1000,
            } as unknown as TolerantTranscriptEntry,
          ],
        },
      });
    });

    await waitFor(() => expect(screen.getByTestId('suggestion-chip-0')).toHaveTextContent('BotA settled chip'));

    // Adding a quote passes quotes to API and updates chips
    act(() => {
      useChatStore.getState().setQuote('bot-a', { entryId: 'm-1', excerpt: '第 3 项结论' });
    });
    await waitFor(() => expect(screen.getByTestId('suggestion-chip-0')).toHaveTextContent('解释一下这段引用'));
    expect(sugSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        agentId: 'bot-a',
        quotes: [{ id: 'm-1', text: '第 3 项结论' }],
      }),
    );

    // Switching Bot immediately clears BotA chips and loads BotB chips
    rerender(<Composer agent={botB} />);
    expect(screen.queryByText('解释一下这段引用')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('suggestion-chip-0')).toHaveTextContent('BotB exclusive chip'));
  });

  it('supports long-press/context-menu full preview, expand-wrap toggle, refresh batch, swipe-up chip remove, and swipe-down bar dismiss', async () => {
    const bot = makeAgent('bot-ux', 'UXBot');
    useRosterStore.setState({ agents: [bot] });

    const longText = '这是一条非常长的智能输入建议，用来验证在窄屏和桌面端都可以完整预览、展开多行显示而不会被截断丢失核心信息';
    const sugSpy = vi
      .spyOn(api, 'getSuggestions')
      .mockResolvedValueOnce({
        enabled: true,
        aiEnabled: true,
        quickPhrases: [{ id: 'qp1', text: '总结一下' }],
        aiSuggestions: [longText, '补充测试用例', '检查边界条件'],
        frequentSuggestions: [],
        suggestions: [],
        items: [],
        source: 'model',
        cached: false,
        lang: 'zh',
        agentId: 'bot-ux',
        requestId: 'r1',
        historyId: 'h1',
      })
      .mockResolvedValueOnce({
        enabled: true,
        aiEnabled: true,
        quickPhrases: [{ id: 'qp1', text: '总结一下' }],
        aiSuggestions: ['换一批后的新建议 A', '换一批后的新建议 B'],
        frequentSuggestions: [],
        suggestions: [],
        items: [],
        source: 'model',
        cached: false,
        lang: 'zh',
        agentId: 'bot-ux',
        requestId: 'r2',
        historyId: 'h2',
      });
    vi.spyOn(api, 'listPlugins').mockResolvedValue({ ok: true, machines: [] });
    vi.spyOn(api, 'sendSuggestionFeedback').mockResolvedValue(undefined);
    const sendSpy = vi.spyOn(api, 'sendPrompt').mockResolvedValue({ ok: true, runId: 'run-ux' } as never);

    render(<Composer agent={bot} />);
    const input = screen.getByTestId('composer-input') as HTMLTextAreaElement;
    fireEvent.focus(input);

    await waitFor(() => expect(screen.getByTestId('suggestion-chip-1')).toHaveTextContent(longText));

    // 1. Expand toggle switches track to wrapped full-text mode
    fireEvent.click(screen.getByTestId('suggestions-expand-btn'));
    expect(screen.getByTestId('suggestions-scroll-track').className).toContain('flex-wrap');

    // 2. Right-click opens full-text preview popover with Insert / Send / Refresh / Remove
    fireEvent.contextMenu(screen.getByTestId('suggestion-chip-1'));
    expect(screen.getByTestId('suggestion-preview-popover')).toBeInTheDocument();
    expect(screen.getByTestId('suggestion-preview-text')).toHaveTextContent(longText);

    // Insert from preview fills draft without auto-sending
    fireEvent.click(screen.getByTestId('suggestion-preview-insert'));
    expect(sendSpy).not.toHaveBeenCalled();
    expect(input.value).toBe(longText);
    expect(screen.queryByTestId('suggestion-preview-popover')).not.toBeInTheDocument();

    // Undo restores empty draft
    fireEvent.click(screen.getByTestId('suggestions-undo-btn'));
    expect(input.value).toBe('');

    // 3. Touch swipe-up on chip removes that single chip
    const dispatchTouchPointer = (target: Element, type: string, clientX: number, clientY: number) => {
      const ev = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0 });
      Object.defineProperty(ev, 'pointerType', { value: 'touch' });
      fireEvent(target, ev);
    };
    const chip2 = screen.getByTestId('suggestion-chip-2');
    dispatchTouchPointer(chip2, 'pointerdown', 100, 200);
    dispatchTouchPointer(chip2, 'pointermove', 100, 160);
    dispatchTouchPointer(chip2, 'pointerup', 100, 160);
    expect(screen.queryByText('补充测试用例')).not.toBeInTheDocument();

    // 4. Refresh button calls API with refresh: true and excludeSuggestions
    fireEvent.click(screen.getByTestId('suggestions-refresh-btn'));
    await waitFor(() => expect(screen.getByText('换一批后的新建议 A')).toBeInTheDocument());
    expect(sugSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        agentId: 'bot-ux',
        refresh: true,
        excludeSuggestions: [longText, '补充测试用例', '检查边界条件'],
      }),
    );

    // 5. Touch swipe-down on suggestions bar dismisses bar
    const bar = screen.getByTestId('suggestions-bar');
    dispatchTouchPointer(bar, 'pointerdown', 120, 100);
    dispatchTouchPointer(bar, 'pointermove', 120, 145);
    dispatchTouchPointer(bar, 'pointerup', 120, 145);
    expect(screen.queryByTestId('suggestions-bar')).not.toBeInTheDocument();
  });
});
