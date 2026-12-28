import React from 'react';
import type { Lang } from '@/lib/i18n';
import type { SettingsAnchor } from '@/stores/ui-store';
import type { TrayAlert } from '@/stores/session-store';
import { AlertTriangle, PanelLeft, Plus, Search, Settings, Star } from 'lucide-react';
import type { AgentSummary } from '@rokbot/protocol';
import { getDesktopBridge } from '@/transport/desktop-bridge';
import { bi } from '@/lib/i18n';
import { requestComposerFocus } from '@/lib/desktop-focus';
import { classifyAgentGroup } from '@/stores/roster-store';
import { RokBotLivingAvatar } from '@/components/common/LivingAvatar';

export interface SidebarCollapsedRailProps {
  framelessMac: boolean;
  isAgentMain: (agent: AgentSummary) => boolean;
  isCompact: boolean;
  lang: Lang;
  offline: boolean;
  openContextMenu: (agent: AgentSummary, x: number, y: number) => void;
  openSettings: (section?: SettingsAnchor, highlightItemId?: string | null) => void;
  selectAgent: (id: string | null) => void;
  selectedAgentId: string | null;
  setNewBotOpen: (open: boolean) => void;
  setSearchOpen: (open: boolean) => void;
  setTraysOpen: (open: boolean) => void;
  sidebarCollapsed: boolean;
  toggleSidebarCollapsed: () => void;
  trays: Array<TrayAlert>;
  visibleAgents: Array<{ [x: string]: unknown; id: string; name: string; title: string; description: string; role: string; createdAtMs: number; updatedAtMs: number; isActive: boolean; isRunning: boolean; isComposingMessage: boolean; lastEntry: { kind: "text"; text: string; } | { kind: "attachment"; count: number; kinds: Array<{ kind: string; count: number; }>; } | null; lastMessageId: string | null; lastMessagePreview: string | null; lastMessagePreviewSource: string | null; lastMessageAuthorId: string | null; newestEntryId: string | null; hasUnread: boolean; unreadCount: number; lastViewedAt: number; lastActivityAt: number; awaitingUserResponse: unknown; notificationsEnabled: boolean; notifyOnUpdatesEnabled: boolean; isHiddenFromSidebar: boolean; origin: string; isGroup: boolean; memberIds: Array<string>; avatarDataUrl?: string | null | undefined; avatarUrl?: string | null | undefined; avatarVersion?: string | number | null | undefined; avatarShape?: string | undefined; avatarColor?: string | undefined; avatarStyle?: string | undefined; createdAt?: number | undefined; updatedAt?: number | undefined; lastMessageAt?: number | null | undefined; pushMessageContent?: { v: 1; predecessorMessageId: string; message: { kind: "send-message"; id: string; message: Record<string, unknown>; author?: { id: string; name: string; kind?: string | undefined; } | undefined; replyTo?: string | undefined; batchId?: string | undefined; timestampMs?: number | undefined; }; } | null | undefined; unreadThreadCount?: number | undefined; snapshotEpoch?: number | undefined; snapshotSeq?: number | undefined; pendingAction?: { kind: "approval" | "question"; since: number; entryId: string | null; } | null | undefined; activeProgress?: unknown; isMain?: boolean | undefined; executionMode?: "inherit" | "adaptive" | "single" | undefined; ownerUserId?: string | undefined; ownerUsername?: string | undefined; ownerDisplayName?: string | undefined; }>;
}

export const SidebarCollapsedRail: React.FC<SidebarCollapsedRailProps> = ({
  framelessMac,
  isAgentMain,
  isCompact,
  lang,
  offline,
  openContextMenu,
  openSettings,
  selectAgent,
  selectedAgentId,
  setNewBotOpen,
  setSearchOpen,
  setTraysOpen,
  sidebarCollapsed,
  toggleSidebarCollapsed,
  trays,
  visibleAgents,
}) => {
  if (sidebarCollapsed && !isCompact) {
    return (
      <aside
        data-testid="sidebar-collapsed-rail"
        className="w-[88px] h-full flex flex-col items-center rok-tier-sidebar border-r border-[#1c1c1c0f] dark:border-[var(--rok-border-subtle)] select-none relative"
      >
        <div
          className={`w-full flex flex-col items-center gap-2 pb-2 shrink-0 ${
            getDesktopBridge() ? 'rok-titlebar-drag' : ''
          } ${framelessMac ? 'pt-[44px]' : 'pt-3'}`}
        >
          <button
            type="button"
            data-testid="sidebar-rail-toggle-btn"
            onClick={toggleSidebarCollapsed}
            title={bi('展开侧边栏 (⌘B)', 'Expand sidebar (⌘B)', lang)}
            aria-label={bi('展开侧边栏', 'Expand sidebar', lang)}
            className="rok-titlebar-no-drag w-9 h-9 rounded-full hover:bg-[#1c1c1c0f] dark:hover:bg-white/10 flex items-center justify-center cursor-pointer transition-colors"
          >
            <PanelLeft className="w-4 h-4 text-[var(--rok-text-primary)]" />
          </button>
          <button
            type="button"
            data-testid="sidebar-search-toggle-btn"
            onClick={() => setSearchOpen(true)}
            title={bi('搜索 (⌘K)', 'Search (⌘K)', lang)}
            className="rok-titlebar-no-drag w-9 h-9 rounded-full bg-[#1c1c1c0d] hover:bg-[#1c1c1c17] dark:bg-white/10 dark:hover:bg-white/15 flex items-center justify-center cursor-pointer"
          >
            <Search className="w-4 h-4 text-[var(--rok-text-primary)]" />
          </button>
        </div>

        <div className="flex-1 w-full overflow-y-auto rok-no-scrollbar px-2 py-1 space-y-2 flex flex-col items-center">
          {visibleAgents.map((agent) => {
            const gKey = classifyAgentGroup(agent);
            const selected = agent.id === selectedAgentId;
            return (
              <button
                key={agent.id}
                type="button"
                data-testid={`sidebar-agent-${agent.id}`}
                onClick={() => {
                  selectAgent(agent.id);
                  requestComposerFocus();
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  openContextMenu(agent, e.clientX, e.clientY);
                }}
                title={agent.name}
                className={`relative w-[68px] py-1.5 rounded-[14px] flex flex-col items-center gap-1 transition cursor-pointer ${
                  selected
                    ? 'bg-[#1c1c1c16] dark:bg-white/14'
                    : 'hover:bg-[#1c1c1c0a] dark:hover:bg-white/6'
                }`}
              >
                <div className="relative">
                  <RokBotLivingAvatar
                    id={agent.id}
                    name={agent.name}
                    avatarStyle={(agent as { avatarStyle?: string }).avatarStyle}
                    avatarShape={(agent as { avatarShape?: string }).avatarShape}
                    avatarColor={(agent as { avatarColor?: string }).avatarColor}
                    avatarUrl={agent.avatarUrl}
                    avatarDataUrl={agent.avatarDataUrl}
                    avatarVersion={(agent as { avatarVersion?: string | number | null }).avatarVersion}
                    isGroup={agent.isGroup}
                    showRunningDot={false}
                    showPendingDot={gKey === 'pending'}
                    livingState={gKey === 'running' || agent.isRunning || agent.isComposingMessage ? 'working' : undefined}
                    idleAnimated={false}
                    dimmed={offline}
                    size={42}
                  />
                  {isAgentMain(agent) && (
                    <span
                      data-testid={`sidebar-main-badge-${agent.id}`}
                      className="absolute -top-0.5 -right-0.5 w-4 h-4 rounded-full bg-amber-400 text-[#0B0B0B] ring-2 ring-[var(--rok-surface-sidebar)] flex items-center justify-center"
                    >
                      <Star className="w-2.5 h-2.5 fill-current" />
                    </span>
                  )}
                </div>
                <span className="text-[10.5px] font-normal leading-tight truncate max-w-[64px] text-[#141416] dark:text-[#F3F4F6]">
                  {agent.name}
                </span>
              </button>
            );
          })}
        </div>

        <div className="w-full py-2.5 flex flex-col items-center gap-1.5 border-t border-[var(--rok-border-subtle)] shrink-0">
          {trays.length > 0 && (
            <button
              type="button"
              data-testid="sidebar-trays-btn"
              onClick={() => setTraysOpen(true)}
              title={bi('异常托盘中心', 'Failures & Trays', lang)}
              className="w-9 h-9 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-300 flex items-center justify-center cursor-pointer"
            >
              <AlertTriangle className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            data-testid="sidebar-new-bot-btn"
            onClick={() => setNewBotOpen(true)}
            title={bi('新建 Bot (⌘N)', 'New Bot (⌘N)', lang)}
            className="w-9 h-9 rounded-full bg-[#1c1c1c0d] hover:bg-[#1c1c1c17] dark:bg-white/10 flex items-center justify-center cursor-pointer"
          >
            <Plus className="w-4 h-4 text-[var(--rok-text-primary)]" />
          </button>
          <button
            type="button"
            data-testid="sidebar-open-settings-btn"
            onClick={() => openSettings('account')}
            title={bi('设置', 'Settings', lang)}
            className="w-9 h-9 rounded-full hover:bg-[#1c1c1c0d] dark:hover:bg-white/10 flex items-center justify-center cursor-pointer"
          >
            <Settings className="w-4 h-4 text-[var(--rok-text-secondary)]" />
          </button>
        </div>
      </aside>
    );
  }
  return null;
};
