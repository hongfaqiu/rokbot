import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { AgentSummary } from '@rokbot/protocol';

vi.mock('react-virtuoso', async () => {
  const ReactActual = await import('react');
  return {
    Virtuoso: ReactActual.forwardRef((props: Record<string, unknown>, _ref: React.Ref<unknown>) => {
      const data = (props.data as unknown[]) ?? [];
      const itemContent = props.itemContent as (idx: number, item: unknown) => React.ReactNode;
      const firstItemIndex = (props.firstItemIndex as number) ?? 0;
      return ReactActual.createElement(
        'div',
        { 'data-testid': 'virtuoso-item-list' },
        data.map((item, i) =>
          ReactActual.createElement(
            ReactActual.Fragment,
            { key: i },
            itemContent(firstItemIndex + i, item),
          ),
        ),
      );
    }),
  };
});

import { Sidebar } from '@/components/workspace/Sidebar';
import { useRosterStore } from '@/stores/roster-store';
import { useSessionStore } from '@/stores/session-store';
import { useUiStore } from '@/stores/ui-store';

function makeAgent(id: string, name: string, overrides: Partial<AgentSummary> = {}): AgentSummary {
  return {
    id,
    name,
    title: '',
    description: '',
    role: 'assistant',
    createdAtMs: 1_700_000_000_000,
    updatedAtMs: 1_700_000_000_000,
    isActive: false,
    isRunning: false,
    isComposingMessage: false,
    lastEntry: null,
    lastMessageId: null,
    lastMessagePreview: null,
    lastMessagePreviewSource: null,
    lastMessageAuthorId: null,
    lastMessageAt: 1_700_000_000_000,
    newestEntryId: null,
    hasUnread: false,
    unreadCount: 0,
    lastViewedAt: 1_700_000_000_000,
    lastActivityAt: 1_700_000_000_000,
    awaitingUserResponse: null,
    notificationsEnabled: false,
    notifyOnUpdatesEnabled: true,
    isHiddenFromSidebar: false,
    origin: 'user',
    isGroup: false,
    memberIds: [],
    ...overrides,
  };
}

const ownerAgent = makeAgent('alpha', 'Alpha', {
  lastMessagePreview: 'Latest message from alpha',
  hasUnread: true,
  unreadCount: 1,
});
const quietAgent = makeAgent('beta', 'Beta');
const runningAgent = makeAgent('gamma', 'Gamma', {
  hasUnread: true,
  unreadCount: 1,
  isRunning: true,
});

describe('Sidebar rail UX (#573)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useSessionStore.setState({ lang: 'en' });
    useRosterStore.setState({
      agents: [ownerAgent, quietAgent, runningAgent],
      selectedAgentId: null,
      draftPreviews: {},
      listArrangement: 'lastMessage',
      sidebarFilter: '',
    });
    useUiStore.setState({ sidebarCollapsed: false });
  });

  it('shows the collapse button in desktop expanded sidebar, hidden in compact mode', () => {
    const { rerender } = render(<Sidebar />);
    expect(screen.getByTestId('sidebar-collapse-btn')).toBeTruthy();

    rerender(<Sidebar isCompact />);
    expect(screen.queryByTestId('sidebar-collapse-btn')).toBeNull();
  });

  it('collapses via the collapse button', () => {
    render(<Sidebar />);
    fireEvent.click(screen.getByTestId('sidebar-collapse-btn'));
    expect(useUiStore.getState().sidebarCollapsed).toBe(true);
  });

  it('renders the rail unread dot only for idle agents with unread messages', () => {
    useUiStore.setState({ sidebarCollapsed: true });
    render(<Sidebar />);
    expect(screen.getByTestId('sidebar-rail-unread-dot-alpha')).toBeTruthy();
    expect(screen.queryByTestId('sidebar-rail-unread-dot-beta')).toBeNull();
    // Running agent: no unread dot on the rail (dot means "idle & unseen").
    expect(screen.queryByTestId('sidebar-rail-unread-dot-gamma')).toBeNull();
  });

  it('opens the row context menu on right-click in the collapsed rail', () => {
    useUiStore.setState({ sidebarCollapsed: true });
    render(<Sidebar />);
    const railBtn = screen.getByTestId('sidebar-agent-alpha');
    fireEvent.contextMenu(railBtn, { clientX: 40, clientY: 120 });
    expect(screen.getByTestId('sidebar-context-menu')).toBeTruthy();
    // The same menu as in the expanded view.
    expect(screen.getByTestId('sidebar-menu-set-main')).toBeTruthy();
  });

  it('shows a hover preview card with the last message and clears it on leave / empty preview', () => {
    useUiStore.setState({ sidebarCollapsed: true });
    render(<Sidebar />);

    fireEvent.mouseEnter(screen.getByTestId('sidebar-agent-alpha'));
    const preview = screen.getByTestId('sidebar-rail-hover-preview');
    expect(preview.textContent).toContain('Alpha');
    expect(preview.textContent).toContain('Latest message from alpha');

    // Moving to an agent with no preview clears the previous card.
    fireEvent.mouseEnter(screen.getByTestId('sidebar-agent-beta'));
    expect(screen.queryByTestId('sidebar-rail-hover-preview')).toBeNull();

    // Hovering again then leaving clears it too.
    fireEvent.mouseEnter(screen.getByTestId('sidebar-agent-alpha'));
    expect(screen.getByTestId('sidebar-rail-hover-preview')).toBeTruthy();
    fireEvent.pointerLeave(screen.getByTestId('sidebar-collapsed-rail'));
    expect(screen.queryByTestId('sidebar-rail-hover-preview')).toBeNull();
  });

  it('clears the hover preview when the context menu opens', () => {
    useUiStore.setState({ sidebarCollapsed: true });
    render(<Sidebar />);
    fireEvent.mouseEnter(screen.getByTestId('sidebar-agent-alpha'));
    expect(screen.getByTestId('sidebar-rail-hover-preview')).toBeTruthy();
    fireEvent.contextMenu(screen.getByTestId('sidebar-agent-alpha'), { clientX: 40, clientY: 120 });
    expect(screen.queryByTestId('sidebar-rail-hover-preview')).toBeNull();
    expect(screen.getByTestId('sidebar-context-menu')).toBeTruthy();
  });

  it('clears the hover preview when the rail is expanded back', () => {
    useUiStore.setState({ sidebarCollapsed: true });
    render(<Sidebar />);
    fireEvent.mouseEnter(screen.getByTestId('sidebar-agent-alpha'));
    expect(screen.getByTestId('sidebar-rail-hover-preview')).toBeTruthy();
    act(() => {
      useUiStore.setState({ sidebarCollapsed: false });
    });
    expect(screen.queryByTestId('sidebar-rail-hover-preview')).toBeNull();
  });
});

describe('LivingAvatar eye-only gaze', () => {
  it('renders the current gaze on the eye group (data-gaze) when not reduced-motion', async () => {
    const { RokBotLivingAvatar } = await import('@/components/common/LivingAvatar');
    // jsdom setup mocks matchMedia with matches:false
    const { container } = render(
      <RokBotLivingAvatar id="gaze-a" name="Gaze" avatarStyle="blob" avatarShape="blob" avatarColor="#22c55e" lookAt={{ x: 1, y: 0 }} size={42} />,
    );
    const gaze = container.querySelector('[data-gaze="1"]');
    expect(gaze).toBeTruthy();
    // The whole avatar body is NOT rotated/translated (eye-only gaze).
    const root = container.firstElementChild as HTMLElement | null;
    expect(root?.style.transform ?? '').not.toContain('rotate');
    expect(container.querySelector('[data-look]')).toBeTruthy();
  });

  it('does not move the eyes when prefers-reduced-motion: reduce is set', async () => {
    const { RokBotLivingAvatar } = await import('@/components/common/LivingAvatar');
    const original = window.matchMedia;
    window.matchMedia = ((q: string) => ({
      matches: q.includes('prefers-reduced-motion'),
      media: q,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    try {
      const { container } = render(
        <RokBotLivingAvatar id="gaze-b" name="Gaze" avatarStyle="blob" avatarShape="blob" avatarColor="#22c55e" lookAt={{ x: 1, y: 0 }} size={42} />,
      );
      // lookAt is still recorded on the root, but eyes stay centred (no data-gaze marker / zero shift).
      const gaze = container.querySelector('[data-gaze]') as SVGElement | null;
      const style = gaze?.getAttribute('style') ?? '';
      expect(style).toContain('translate(0.00px, 0.00px)');
    } finally {
      window.matchMedia = original;
    }
  });
});
