import React from 'react';
import { render, cleanup, fireEvent, act } from '@testing-library/react';
import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import { useRosterStore } from '@/stores/roster-store';
import { useChatStore, syncRosterFromTranscriptEntry } from '@/stores/chat-store';
import { syncUnreadBadge, resetUnreadBadgeMemoForTests } from '@/stores/sse-coordinator';
import { RokBotLivingAvatar } from '@/components/common/LivingAvatar';
import { MarkdownContent } from '@/components/chat/MarkdownContent';
import { TranscriptList } from '@/components/chat/TranscriptList';
import { formatChatDividerTime, formatExactClock } from '@/lib/i18n';
import { installAutoHideScrollbars } from '@/lib/auto-hide-scrollbars';
import { api } from '@/transport';
import type { AgentSummary, TolerantTranscriptEntry } from '@rokbot/protocol';

const makeAgent = (id: string, overrides: Partial<AgentSummary> = {}): AgentSummary => ({
  id,
  name: `Bot ${id}`,
  isGroup: false,
  isRunning: false,
  hasUnread: false,
  unreadCount: 0,
  lastViewedAt: 1000,
  lastMessageAt: 1000,
  lastMessageId: 'm0',
  lastMessagePreview: 'hello',
  ...overrides,
} as AgentSummary);

describe('Web UI 60fps perf guards', () => {
  beforeEach(() => {
    resetUnreadBadgeMemoForTests();
    useRosterStore.setState({ agents: [], selectedAgentId: null, draftPreviews: {}, manualUnreadAgentIds: {} });
    useChatStore.setState({ entriesByAgent: {}, optimisticByAgent: {}, draftByAgent: {} });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    delete (window as { rokbot?: unknown }).rokbot;
  });

  it('dedupes syncUnreadBadge IPC calls when unread count is unchanged', () => {
    const setBadge = vi.fn().mockResolvedValue(undefined);
    (window as { rokbot?: unknown }).rokbot = { version: 1, notify: { setBadge } };

    syncUnreadBadge(0);
    syncUnreadBadge(0);
    syncUnreadBadge(0);
    expect(setBadge).toHaveBeenCalledTimes(1);
    expect(setBadge).toHaveBeenCalledWith(0);

    syncUnreadBadge(2);
    syncUnreadBadge(2);
    expect(setBadge).toHaveBeenCalledTimes(2);
    expect(setBadge).toHaveBeenLastCalledWith(2);
  });

  it('does not reallocate roster agents array when upsertAgent or syncRosterFromTranscriptEntry receives identical data', () => {
    const a1 = makeAgent('a1');
    useRosterStore.setState({ agents: [a1], selectedAgentId: 'a1' });
    // First sync populates derived preview metadata; subsequent identical updates must preserve array reference.
    syncRosterFromTranscriptEntry(
      'a1',
      { id: 'm0', kind: 'message', role: 'assistant', content: 'hello', timestampMs: 1000 } as never,
      { isViewed: true, eventType: 'updated' },
    );
    const refAfterFirst = useRosterStore.getState().agents;
    const normalizedA1 = refAfterFirst[0]!;

    useRosterStore.getState().upsertAgent({ ...normalizedA1 });
    expect(useRosterStore.getState().agents).toBe(refAfterFirst);

    syncRosterFromTranscriptEntry(
      'a1',
      { id: 'm0', kind: 'message', role: 'assistant', content: 'hello', timestampMs: 1000 } as never,
      { isViewed: true, eventType: 'updated' },
    );
    expect(useRosterStore.getState().agents).toBe(refAfterFirst);
  });

  it('does not reallocate roster agents array when selectAgent picks an already-read agent', () => {
    const a1 = makeAgent('a1', { hasUnread: false, unreadCount: 0, lastViewedAt: 2000, lastMessageAt: 1000 });
    useRosterStore.setState({ agents: [a1], selectedAgentId: null });
    const refBefore = useRosterStore.getState().agents;

    useRosterStore.getState().selectAgent('a1');
    expect(useRosterStore.getState().selectedAgentId).toBe('a1');
    expect(useRosterStore.getState().agents).toBe(refBefore);
  });

  it('patches draftPreviews incrementally via setDraftPreview without reallocating on no-op', () => {
    useRosterStore.getState().setDraftPreview('a1', 'hello draft');
    const ref1 = useRosterStore.getState().draftPreviews;
    expect(ref1.a1).toBe('hello draft');

    useRosterStore.getState().setDraftPreview('a1', 'hello draft');
    expect(useRosterStore.getState().draftPreviews).toBe(ref1);

    useRosterStore.getState().setDraftPreview('a1', null);
    expect(useRosterStore.getState().draftPreviews.a1).toBeUndefined();
  });

  it('renders idle list RokBotLivingAvatar without continuous SVG idle animation classes when idleAnimated=false', () => {
    const { container } = render(
      <RokBotLivingAvatar
        id="idle-bot"
        name="Idle"
        size={40}
        livingState="idle"
        avatarStyle="orb"
        idleAnimated={false}
      />,
    );
    expect(container.querySelector('.rok-living-breathe-idle')).toBeNull();
    expect(container.querySelector('.rok-orb-core-drift')).toBeNull();
    expect(container.querySelector('.rok-orb-satellite-active')).toBeNull();
    expect(container.querySelector('.rok-orb-satellite')).not.toBeNull();
    expect(container.querySelector('.rok-orb-satellite-static')).not.toBeNull();

    const active = render(
      <RokBotLivingAvatar id="work-bot" name="Work" size={40} livingState="working" avatarStyle="orb" />,
    );
    expect(active.container.querySelector('.rok-avatar-wiggle')).not.toBeNull();
    expect(active.container.querySelector('.rok-living-breathe')).not.toBeNull();
  });

  it('caches Intl.DateTimeFormat output and skips auto-hide scrollbars on coarse touch devices', () => {
    const ts = Date.UTC(2026, 5, 15, 9, 30);
    expect(formatExactClock(ts, 'UTC')).toBe('09:30');
    expect(formatExactClock(ts, 'UTC')).toBe('09:30');
    expect(formatChatDividerTime(ts, 'en', 'UTC')).toContain('09:30');

    const origMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('pointer: coarse'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    try {
      const cleanup = installAutoHideScrollbars(100);
      const el = document.createElement('div');
      document.body.appendChild(el);
      el.dispatchEvent(new Event('scroll', { bubbles: false }));
      expect(el.classList.contains('rok-scrolling')).toBe(false);
      cleanup();
      el.remove();
    } finally {
      window.matchMedia = origMatchMedia;
    }
  });

  it('skips KaTeX on plain text and ignores unrelated roster updates when @ is present', () => {
    const bot = makeAgent('bot-alpha', { name: 'Alpha', lastMessagePreview: 'old', unreadCount: 0 });
    useRosterStore.setState({ agents: [bot], selectedAgentId: 'bot-alpha' });

    const { container } = render(
      <MarkdownContent content="Hello @Alpha, no math here." />,
    );
    expect(container.querySelector('.katex')).toBeNull();
    const firstText = container.textContent;

    const agentsBefore = useRosterStore.getState().agents;
    const updatedBot = {
      ...bot,
      lastMessagePreview: 'new preview',
      unreadCount: 5,
      isRunning: true,
    };
    act(() => {
      useRosterStore.setState({ agents: [updatedBot] });
    });
    expect(useRosterStore.getState().agents).not.toBe(agentsBefore);
    expect(container.textContent).toBe(firstText);
    expect(container.querySelector('.katex')).toBeNull();
  });

  it('preserves MdImg DOM node identity across onLoad', () => {
    const { container } = render(
      <MarkdownContent content="![sample](https://example.com/pic.png)" />,
    );
    const imgBefore = container.querySelector('img');
    expect(imgBefore).not.toBeNull();
    Object.defineProperty(imgBefore!, 'naturalWidth', { value: 640, configurable: true });
    Object.defineProperty(imgBefore!, 'naturalHeight', { value: 480, configurable: true });
    fireEvent.load(imgBefore!);
    const imgAfter = container.querySelector('img');
    expect(imgAfter).toBe(imgBefore);
  });

  it('does not tag prepended loadOlder rows with data-enter and removes touch listeners on unmount', () => {
    vi.spyOn(api, 'openAgentWindowed').mockResolvedValue({
      entries: [],
      nextBeforeSeq: null,
      windowReachesBoundary: true,
    } as never);
    const origAdd = HTMLElement.prototype.addEventListener;
    const origRemove = HTMLElement.prototype.removeEventListener;
    const addedTouchListeners: Array<{ el: HTMLElement; type: string; listener: EventListenerOrEventListenerObject }> = [];
    const removedTouchListeners: Array<{ el: HTMLElement; type: string; listener: EventListenerOrEventListenerObject }> = [];
    vi.spyOn(HTMLElement.prototype, 'addEventListener').mockImplementation(function (
      this: HTMLElement,
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions,
    ) {
      if (type === 'touchend' || type === 'touchcancel') {
        addedTouchListeners.push({ el: this, type, listener });
      }
      return origAdd.call(this, type, listener, options);
    });
    vi.spyOn(HTMLElement.prototype, 'removeEventListener').mockImplementation(function (
      this: HTMLElement,
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | EventListenerOptions,
    ) {
      if (type === 'touchend' || type === 'touchcancel') {
        removedTouchListeners.push({ el: this, type, listener });
      }
      return origRemove.call(this, type, listener, options);
    });

    const msg2: TolerantTranscriptEntry = {
      id: 'm2',
      seq: 2,
      kind: 'message',
      role: 'assistant',
      content: 'Second message',
      timestampMs: 2000,
    };
    const msg1: TolerantTranscriptEntry = {
      id: 'm1',
      seq: 1,
      kind: 'message',
      role: 'user',
      content: 'Older message',
      timestampMs: 1000,
    };

    useChatStore.setState({
      entriesByAgent: { 'bot-t': [msg2] },
      loadingInitialByAgent: { 'bot-t': false },
      nextBeforeSeqByAgent: { 'bot-t': 2 },
    } as never);

    const origScrollBy = HTMLElement.prototype.scrollBy;
    HTMLElement.prototype.scrollBy = vi.fn();
    const view = render(
      <TranscriptList
        agentId="bot-t"
        agentName="Bot T"
        isGroup={false}
        isActive
        isMobileViewport
        onOpenToolDrawer={vi.fn()}
      />,
    );

    const scroller = view.container.querySelector('.rok-transcript-scroller') as HTMLElement | null;
    expect(scroller).not.toBeNull();

    act(() => {
      useChatStore.setState({
        entriesByAgent: { 'bot-t': [msg1, msg2] },
        loadingInitialByAgent: { 'bot-t': false },
        nextBeforeSeqByAgent: { 'bot-t': null },
      } as never);
    });

    const olderNode = view.container.querySelector('[data-entry-id="m1"]');
    if (olderNode) {
      expect(olderNode.getAttribute('data-enter')).toBeNull();
    }

    view.unmount();
    HTMLElement.prototype.scrollBy = origScrollBy;
    const scrollerAddedEnd = addedTouchListeners.filter((x) => x.el === scroller && x.type === 'touchend');
    const scrollerRemovedEnd = removedTouchListeners.filter((x) => x.el === scroller && x.type === 'touchend');
    const scrollerAddedCancel = addedTouchListeners.filter((x) => x.el === scroller && x.type === 'touchcancel');
    const scrollerRemovedCancel = removedTouchListeners.filter((x) => x.el === scroller && x.type === 'touchcancel');
    expect(scrollerAddedEnd.length).toBeGreaterThanOrEqual(1);
    expect(scrollerRemovedEnd.length).toBe(scrollerAddedEnd.length);
    expect(scrollerAddedCancel.length).toBeGreaterThanOrEqual(1);
    expect(scrollerRemovedCancel.length).toBe(scrollerAddedCancel.length);
  });
});
