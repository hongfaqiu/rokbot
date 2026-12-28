import React from 'react';
import { Bell, BellOff, Bot, Check, CheckCheck, CheckSquare, ChevronRight, Copy, ExternalLink, Eye, EyeOff, Layers, ListPlus, MailCheck, Pin, Star, Trash2, Users } from 'lucide-react';
import type { AgentSummary } from '@rokbot/protocol';
import { getDesktopBridge } from '@/transport/desktop-bridge';
import { bi } from '@/lib/i18n';
import { api } from '@/transport';
import { RokBotLivingAvatar } from '@/components/common/LivingAvatar';
import { Modal } from '@/components/common/Modal';
import type { Lang } from '@/lib/i18n';
import type { ToastItem } from '@/stores/ui-store';
import { MAX_SECTION_TITLE_LEN } from './helpers';

export interface SidebarMenusAndModalsProps {
  agentMap: Map<string, { [x: string]: unknown; id: string; name: string; title: string; description: string; role: string; createdAtMs: number; updatedAtMs: number; isActive: boolean; isRunning: boolean; isComposingMessage: boolean; lastEntry: { kind: "text"; text: string; } | { kind: "attachment"; count: number; kinds: Array<{ kind: string; count: number; }>; } | null; lastMessageId: string | null; lastMessagePreview: string | null; lastMessagePreviewSource: string | null; lastMessageAuthorId: string | null; newestEntryId: string | null; hasUnread: boolean; unreadCount: number; lastViewedAt: number; lastActivityAt: number; awaitingUserResponse: unknown; notificationsEnabled: boolean; notifyOnUpdatesEnabled: boolean; isHiddenFromSidebar: boolean; origin: string; isGroup: boolean; memberIds: Array<string>; avatarDataUrl?: string | null | undefined; avatarUrl?: string | null | undefined; avatarVersion?: string | number | null | undefined; avatarShape?: string | undefined; avatarColor?: string | undefined; avatarStyle?: string | undefined; createdAt?: number | undefined; updatedAt?: number | undefined; lastMessageAt?: number | null | undefined; pushMessageContent?: { v: 1; predecessorMessageId: string; message: { kind: "send-message"; id: string; message: Record<string, unknown>; author?: { id: string; name: string; kind?: string | undefined; } | undefined; replyTo?: string | undefined; batchId?: string | undefined; timestampMs?: number | undefined; }; } | null | undefined; unreadThreadCount?: number | undefined; snapshotEpoch?: number | undefined; snapshotSeq?: number | undefined; pendingAction?: { kind: "approval" | "question"; since: number; entryId: string | null; } | null | undefined; activeProgress?: unknown; isMain?: boolean | undefined; executionMode?: "inherit" | "adaptive" | "single" | undefined; ownerUserId?: string | undefined; ownerUsername?: string | undefined; ownerDisplayName?: string | undefined; }>;
  agents: Array<{ [x: string]: unknown; id: string; name: string; title: string; description: string; role: string; createdAtMs: number; updatedAtMs: number; isActive: boolean; isRunning: boolean; isComposingMessage: boolean; lastEntry: { kind: "text"; text: string; } | { kind: "attachment"; count: number; kinds: Array<{ kind: string; count: number; }>; } | null; lastMessageId: string | null; lastMessagePreview: string | null; lastMessagePreviewSource: string | null; lastMessageAuthorId: string | null; newestEntryId: string | null; hasUnread: boolean; unreadCount: number; lastViewedAt: number; lastActivityAt: number; awaitingUserResponse: unknown; notificationsEnabled: boolean; notifyOnUpdatesEnabled: boolean; isHiddenFromSidebar: boolean; origin: string; isGroup: boolean; memberIds: Array<string>; avatarDataUrl?: string | null | undefined; avatarUrl?: string | null | undefined; avatarVersion?: string | number | null | undefined; avatarShape?: string | undefined; avatarColor?: string | undefined; avatarStyle?: string | undefined; createdAt?: number | undefined; updatedAt?: number | undefined; lastMessageAt?: number | null | undefined; pushMessageContent?: { v: 1; predecessorMessageId: string; message: { kind: "send-message"; id: string; message: Record<string, unknown>; author?: { id: string; name: string; kind?: string | undefined; } | undefined; replyTo?: string | undefined; batchId?: string | undefined; timestampMs?: number | undefined; }; } | null | undefined; unreadThreadCount?: number | undefined; snapshotEpoch?: number | undefined; snapshotSeq?: number | undefined; pendingAction?: { kind: "approval" | "question"; since: number; entryId: string | null; } | null | undefined; activeProgress?: unknown; isMain?: boolean | undefined; executionMode?: "inherit" | "adaptive" | "single" | undefined; ownerUserId?: string | undefined; ownerUsername?: string | undefined; ownerDisplayName?: string | undefined; }>;
  bellMenu: { x: number; y: number; } | null;
  closeContextMenu: (immediate?: boolean) => void;
  confirmDeleteAgent: { [x: string]: unknown; id: string; name: string; title: string; description: string; role: string; createdAtMs: number; updatedAtMs: number; isActive: boolean; isRunning: boolean; isComposingMessage: boolean; lastEntry: { kind: "text"; text: string; } | { kind: "attachment"; count: number; kinds: Array<{ kind: string; count: number; }>; } | null; lastMessageId: string | null; lastMessagePreview: string | null; lastMessagePreviewSource: string | null; lastMessageAuthorId: string | null; newestEntryId: string | null; hasUnread: boolean; unreadCount: number; lastViewedAt: number; lastActivityAt: number; awaitingUserResponse: unknown; notificationsEnabled: boolean; notifyOnUpdatesEnabled: boolean; isHiddenFromSidebar: boolean; origin: string; isGroup: boolean; memberIds: Array<string>; avatarDataUrl?: string | null | undefined; avatarUrl?: string | null | undefined; avatarVersion?: string | number | null | undefined; avatarShape?: string | undefined; avatarColor?: string | undefined; avatarStyle?: string | undefined; createdAt?: number | undefined; updatedAt?: number | undefined; lastMessageAt?: number | null | undefined; pushMessageContent?: { v: 1; predecessorMessageId: string; message: { kind: "send-message"; id: string; message: Record<string, unknown>; author?: { id: string; name: string; kind?: string | undefined; } | undefined; replyTo?: string | undefined; batchId?: string | undefined; timestampMs?: number | undefined; }; } | null | undefined; unreadThreadCount?: number | undefined; snapshotEpoch?: number | undefined; snapshotSeq?: number | undefined; pendingAction?: { kind: "approval" | "question"; since: number; entryId: string | null; } | null | undefined; activeProgress?: unknown; isMain?: boolean | undefined; executionMode?: "inherit" | "adaptive" | "single" | undefined; ownerUserId?: string | undefined; ownerUsername?: string | undefined; ownerDisplayName?: string | undefined; } | null;
  contextMenuRef: React.RefObject<HTMLDivElement | null>;
  deleteAgents: (ids: string[]) => Promise<void>;
  editBotsAgentIds: Array<string>;
  editBotsSection: { [x: string]: unknown; id: string; agentIds: Array<string>; name?: string | undefined; title?: string | undefined; collapsed?: boolean | undefined; } | null;
  handleCreateSection: (e: React.FormEvent) => Promise<void>;
  handleRemoveAgentFromAllSections: (agentId: string) => Promise<void>;
  handleSaveEditSectionBots: (e: React.FormEvent) => Promise<void>;
  handleToggleAgentInSection: (agentId: string, sectionId: string) => Promise<void>;
  hiddenAgents: Array<{ [x: string]: unknown; id: string; name: string; title: string; description: string; role: string; createdAtMs: number; updatedAtMs: number; isActive: boolean; isRunning: boolean; isComposingMessage: boolean; lastEntry: { kind: "text"; text: string; } | { kind: "attachment"; count: number; kinds: Array<{ kind: string; count: number; }>; } | null; lastMessageId: string | null; lastMessagePreview: string | null; lastMessagePreviewSource: string | null; lastMessageAuthorId: string | null; newestEntryId: string | null; hasUnread: boolean; unreadCount: number; lastViewedAt: number; lastActivityAt: number; awaitingUserResponse: unknown; notificationsEnabled: boolean; notifyOnUpdatesEnabled: boolean; isHiddenFromSidebar: boolean; origin: string; isGroup: boolean; memberIds: Array<string>; avatarDataUrl?: string | null | undefined; avatarUrl?: string | null | undefined; avatarVersion?: string | number | null | undefined; avatarShape?: string | undefined; avatarColor?: string | undefined; avatarStyle?: string | undefined; createdAt?: number | undefined; updatedAt?: number | undefined; lastMessageAt?: number | null | undefined; pushMessageContent?: { v: 1; predecessorMessageId: string; message: { kind: "send-message"; id: string; message: Record<string, unknown>; author?: { id: string; name: string; kind?: string | undefined; } | undefined; replyTo?: string | undefined; batchId?: string | undefined; timestampMs?: number | undefined; }; } | null | undefined; unreadThreadCount?: number | undefined; snapshotEpoch?: number | undefined; snapshotSeq?: number | undefined; pendingAction?: { kind: "approval" | "question"; since: number; entryId: string | null; } | null | undefined; activeProgress?: unknown; isMain?: boolean | undefined; executionMode?: "inherit" | "adaptive" | "single" | undefined; ownerUserId?: string | undefined; ownerUsername?: string | undefined; ownerDisplayName?: string | undefined; }>;
  hiddenDrawerOpen: boolean;
  isAgentMain: (agent: AgentSummary) => boolean;
  isCompact: boolean;
  lang: Lang;
  loadAgents: () => Promise<void>;
  markAllAgentsRead: () => Promise<void>;
  menuAgent: { agent: AgentSummary; x: number; y: number; } | null;
  menuClosing: boolean;
  menuPos: { left: number; top: number; };
  moveGroupOpen: boolean;
  newMenuOpen: boolean;
  newSectionAgentIds: Array<string>;
  newSectionInputRef: React.RefObject<HTMLInputElement | null>;
  newSectionName: string;
  newSectionOpen: boolean;
  openNewSectionModal: (initialAgentIds?: string[]) => void;
  pinnedIds: Array<string>;
  pushToast: (message: string, tone?: ToastItem["tone"], opts?: { durationMs?: number; action?: { label: string; onClick: () => void; }; }) => void;
  refreshHostContext: () => Promise<void>;
  savingSection: boolean;
  selectAgent: (id: string | null) => void;
  setBellMenu: React.Dispatch<React.SetStateAction<{ x: number; y: number; } | null>>;
  setConfirmDeleteAgent: React.Dispatch<React.SetStateAction<{ [x: string]: unknown; id: string; name: string; title: string; description: string; role: string; createdAtMs: number; updatedAtMs: number; isActive: boolean; isRunning: boolean; isComposingMessage: boolean; lastEntry: { kind: "text"; text: string; } | { kind: "attachment"; count: number; kinds: Array<{ kind: string; count: number; }>; } | null; lastMessageId: string | null; lastMessagePreview: string | null; lastMessagePreviewSource: string | null; lastMessageAuthorId: string | null; newestEntryId: string | null; hasUnread: boolean; unreadCount: number; lastViewedAt: number; lastActivityAt: number; awaitingUserResponse: unknown; notificationsEnabled: boolean; notifyOnUpdatesEnabled: boolean; isHiddenFromSidebar: boolean; origin: string; isGroup: boolean; memberIds: Array<string>; avatarDataUrl?: string | null | undefined; avatarUrl?: string | null | undefined; avatarVersion?: string | number | null | undefined; avatarShape?: string | undefined; avatarColor?: string | undefined; avatarStyle?: string | undefined; createdAt?: number | undefined; updatedAt?: number | undefined; lastMessageAt?: number | null | undefined; pushMessageContent?: { v: 1; predecessorMessageId: string; message: { kind: "send-message"; id: string; message: Record<string, unknown>; author?: { id: string; name: string; kind?: string | undefined; } | undefined; replyTo?: string | undefined; batchId?: string | undefined; timestampMs?: number | undefined; }; } | null | undefined; unreadThreadCount?: number | undefined; snapshotEpoch?: number | undefined; snapshotSeq?: number | undefined; pendingAction?: { kind: "approval" | "question"; since: number; entryId: string | null; } | null | undefined; activeProgress?: unknown; isMain?: boolean | undefined; executionMode?: "inherit" | "adaptive" | "single" | undefined; ownerUserId?: string | undefined; ownerUsername?: string | undefined; ownerDisplayName?: string | undefined; } | null>>;
  setEditBotsAgentIds: React.Dispatch<React.SetStateAction<Array<string>>>;
  setEditBotsSection: React.Dispatch<React.SetStateAction<{ [x: string]: unknown; id: string; agentIds: Array<string>; name?: string | undefined; title?: string | undefined; collapsed?: boolean | undefined; } | null>>;
  setHiddenDrawerOpen: (open: boolean) => void;
  setMoveGroupOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setMultiSelectMode: React.Dispatch<React.SetStateAction<boolean>>;
  setNewBotOpen: (open: boolean) => void;
  setNewGroupOpen: (open: boolean) => void;
  setNewMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setNewSectionAgentIds: React.Dispatch<React.SetStateAction<Array<string>>>;
  setNewSectionName: React.Dispatch<React.SetStateAction<string>>;
  setNewSectionOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setNotificationsOpen: (open: boolean) => void;
  setSelectedBatchIds: React.Dispatch<React.SetStateAction<Array<string>>>;
  sidebarSections: Array<{ [x: string]: unknown; id: string; agentIds: Array<string>; name?: string | undefined; title?: string | undefined; collapsed?: boolean | undefined; }>;
  togglePin: (agentId: string) => Promise<void>;
  unreadBotCount: number;
  unreadNotificationCount: number;
  upsertAgent: (agent: AgentSummary) => void;
}

export const SidebarMenusAndModals: React.FC<SidebarMenusAndModalsProps> = ({
  agentMap,
  agents,
  bellMenu,
  closeContextMenu,
  confirmDeleteAgent,
  contextMenuRef,
  deleteAgents,
  editBotsAgentIds,
  editBotsSection,
  handleCreateSection,
  handleRemoveAgentFromAllSections,
  handleSaveEditSectionBots,
  handleToggleAgentInSection,
  hiddenAgents,
  hiddenDrawerOpen,
  isAgentMain,
  isCompact,
  lang,
  loadAgents,
  markAllAgentsRead,
  menuAgent,
  menuClosing,
  menuPos,
  moveGroupOpen,
  newMenuOpen,
  newSectionAgentIds,
  newSectionInputRef,
  newSectionName,
  newSectionOpen,
  openNewSectionModal,
  pinnedIds,
  pushToast,
  refreshHostContext,
  savingSection,
  selectAgent,
  setBellMenu,
  setConfirmDeleteAgent,
  setEditBotsAgentIds,
  setEditBotsSection,
  setHiddenDrawerOpen,
  setMoveGroupOpen,
  setMultiSelectMode,
  setNewBotOpen,
  setNewGroupOpen,
  setNewMenuOpen,
  setNewSectionAgentIds,
  setNewSectionName,
  setNewSectionOpen,
  setNotificationsOpen,
  setSelectedBatchIds,
  sidebarSections,
  togglePin,
  unreadBotCount,
  unreadNotificationCount,
  upsertAgent,
}) => (
  <>
      {/* Mobile New sheet */}
      {isCompact && newMenuOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-end"
          onClick={() => setNewMenuOpen(false)}
        >
          <div
            className="w-full bg-[var(--rok-bg-card)] rounded-t-[28px] p-4 pb-8 space-y-2 border-t border-[var(--rok-border)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1 rounded-full bg-[var(--rok-border)] mx-auto mb-3" />
            <h3 className="text-[17px] font-bold px-2 mb-2">{bi('新建', 'New', lang)}</h3>
            <button
              type="button"
              data-testid="sidebar-new-bot-btn"
              onClick={() => {
                setNewMenuOpen(false);
                setNewBotOpen(true);
              }}
              className="w-full flex items-center gap-3 p-3 rounded-[16px] hover:bg-[var(--rok-bg-surface-2)] text-left"
            >
              <div className="w-11 h-11 rounded-full border border-[var(--rok-border)] flex items-center justify-center">
                <Bot className="w-5 h-5" />
              </div>
              <div>
                <div className="font-semibold text-[15px]">{bi('新建 Bot', 'New Bot', lang)}</div>
                <div className="text-[13px] text-[var(--rok-text-secondary)]">
                  {bi('创建一个新的专属 AI 助手', 'Create a new personal AI assistant', lang)}
                </div>
              </div>
            </button>
            <button
              type="button"
              data-testid="sidebar-new-group-btn"
              onClick={() => {
                setNewMenuOpen(false);
                setNewGroupOpen(true);
              }}
              className="w-full flex items-center gap-3 p-3 rounded-[16px] hover:bg-[var(--rok-bg-surface-2)] text-left"
            >
              <div className="w-11 h-11 rounded-full border border-[var(--rok-border)] flex items-center justify-center">
                <Users className="w-5 h-5" />
              </div>
              <div>
                <div className="font-semibold text-[15px]">{bi('新建群组', 'New Group', lang)}</div>
                <div className="text-[13px] text-[var(--rok-text-secondary)]">
                  {bi('拉多个 Bot 在同一群聊中协作', 'Bring several Bots into one group chat', lang)}
                </div>
              </div>
            </button>
            <button
              type="button"
              data-testid="sidebar-new-section-btn"
              onClick={() => {
                setNewMenuOpen(false);
                openNewSectionModal();
              }}
              className="w-full flex items-center gap-3 p-3 rounded-[16px] hover:bg-[var(--rok-bg-surface-2)] text-left"
            >
              <div className="w-11 h-11 rounded-full border border-[var(--rok-border)] flex items-center justify-center">
                <ListPlus className="w-5 h-5" />
              </div>
              <div>
                <div className="font-semibold text-[15px]">{bi('新建分组', 'New Section', lang)}</div>
                <div className="text-[13px] text-[var(--rok-text-secondary)]">
                  {bi('创建自定义 Bot 侧栏分组', 'Organize Bots into custom sidebar sections', lang)}
                </div>
              </div>
            </button>
          </div>
        </div>
      )}

      {/* Row context menu */}
      {menuAgent && (
        <div
          className="fixed inset-0 z-50"
          onClick={() => closeContextMenu()}
          onContextMenu={(e) => {
            e.preventDefault();
            closeContextMenu();
          }}
        >
          <div
            ref={contextMenuRef}
            data-testid="sidebar-context-menu"
            data-state={menuClosing ? 'closing' : 'open'}
            style={{
              left: menuPos.left,
              top: menuPos.top,
              '--rok-pop-origin': '0% 0%',
            } as React.CSSProperties}
            className={`rok-menu-opaque fixed w-48 max-h-[calc(100vh-16px)] overflow-y-auto rounded-[14px] py-1.5 text-[14px] ${
              menuClosing ? 'rok-pop-spring-exit pointer-events-none' : 'rok-pop-spring'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => {
                void togglePin(menuAgent.agent.id);
                closeContextMenu();
              }}
              className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--rok-bg-surface-2)] text-left cursor-pointer"
            >
              <Pin className="w-4 h-4" />
              <span>
                {pinnedIds.includes(menuAgent.agent.id)
                  ? bi('取消置顶', 'Unpin', lang)
                  : bi('置顶', 'Pin', lang)}
              </span>
            </button>
            <button
              type="button"
              data-testid="sidebar-menu-move-group"
              onClick={() => setMoveGroupOpen((o) => !o)}
              className="w-full px-3.5 py-2 flex items-center justify-between gap-2 hover:bg-[var(--rok-bg-surface-2)] text-left cursor-pointer"
            >
              <span className="flex items-center gap-2.5">
                <Layers className="w-4 h-4" />
                <span>{bi('移入分组', 'Move to Group', lang)}</span>
              </span>
              <ChevronRight
                className={`w-3.5 h-3.5 text-[var(--rok-text-muted)] transition-transform ${
                  moveGroupOpen ? 'rotate-90' : ''
                }`}
              />
            </button>
            {moveGroupOpen && (
              <div
                data-testid="sidebar-menu-move-group-list"
                className="mx-2 my-1 py-1 max-h-44 overflow-y-auto rounded-[10px] bg-[var(--rok-bg-surface-2)] border border-[var(--rok-border-subtle)] space-y-0.5 text-[13px]"
              >
                {sidebarSections.map((sec) => {
                  const inSec = (sec.agentIds ?? []).includes(menuAgent.agent.id);
                  const secLabel = sec.name || sec.title || bi('未命名分组', 'Untitled', lang);
                  return (
                    <button
                      key={sec.id}
                      type="button"
                      data-testid={`sidebar-move-to-section-${sec.id}`}
                      onClick={() => {
                        void handleToggleAgentInSection(menuAgent.agent.id, sec.id);
                        closeContextMenu();
                        setMoveGroupOpen(false);
                      }}
                      className="w-full px-2.5 py-1.5 flex items-center justify-between gap-2 hover:bg-[var(--rok-bg-surface-2)] text-left cursor-pointer"
                    >
                      <span className="truncate">{secLabel}</span>
                      {inSec && <Check className="w-3.5 h-3.5 text-[var(--rok-blue-accent)] shrink-0" />}
                    </button>
                  );
                })}
                {sidebarSections.some((s) => (s.agentIds ?? []).includes(menuAgent.agent.id)) && (
                  <button
                    type="button"
                    data-testid="sidebar-move-to-others"
                    onClick={() => {
                      void handleRemoveAgentFromAllSections(menuAgent.agent.id);
                      closeContextMenu();
                      setMoveGroupOpen(false);
                    }}
                    className="w-full px-2.5 py-1.5 text-left text-[var(--rok-text-secondary)] hover:bg-[var(--rok-bg-surface-2)] cursor-pointer"
                  >
                    {bi('移回其他 Bot', 'Move to All Bots', lang)}
                  </button>
                )}
                <button
                  type="button"
                  data-testid="sidebar-move-new-section"
                  onClick={() => {
                    const targetId = menuAgent.agent.id;
                    closeContextMenu(true);
                    setMoveGroupOpen(false);
                    openNewSectionModal([targetId]);
                  }}
                  className="w-full px-2.5 py-1.5 flex items-center gap-1.5 text-[var(--rok-blue-accent)] font-medium hover:bg-[var(--rok-bg-surface-2)] text-left cursor-pointer"
                >
                  <ListPlus className="w-3.5 h-3.5 shrink-0" />
                  <span>{bi('新建分组…', 'New Section…', lang)}</span>
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                const isUnread =
                  menuAgent.agent.hasUnread || (menuAgent.agent.unreadCount ?? 0) > 0;
                void (isUnread
                  ? api.markAgentRead(menuAgent.agent.id)
                  : api.setAgentUnread(menuAgent.agent.id, true)
                ).then(() => loadAgents());
                closeContextMenu();
              }}
              className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--rok-bg-surface-2)] text-left"
            >
              <MailCheck className="w-4 h-4" />
              <span>
                {menuAgent.agent.hasUnread || (menuAgent.agent.unreadCount ?? 0) > 0
                  ? bi('标为已读', 'Mark read', lang)
                  : bi('标为未读', 'Mark unread', lang)}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                const next = !menuAgent.agent.notifyOnUpdatesEnabled;
                void api
                  .setAgentNotifyOnUpdates(menuAgent.agent.id, next)
                  .then(() => loadAgents());
                closeContextMenu();
              }}
              className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--rok-bg-surface-2)] text-left"
            >
              {menuAgent.agent.notifyOnUpdatesEnabled ? (
                <BellOff className="w-4 h-4" />
              ) : (
                <Bell className="w-4 h-4" />
              )}
              <span>
                {menuAgent.agent.notifyOnUpdatesEnabled
                  ? bi('静音通知', 'Mute notifications', lang)
                  : bi('开启通知', 'Enable notifications', lang)}
              </span>
            </button>
            <button
              type="button"
              data-testid="sidebar-menu-set-main"
              onClick={() => {
                const targetId = isAgentMain(menuAgent.agent) ? null : menuAgent.agent.id;
                void api
                  .setMainAgent(targetId)
                  .then(async () => {
                    await Promise.all([refreshHostContext(), loadAgents()]);
                    pushToast(
                      targetId
                        ? bi(`已将 ${menuAgent.agent.name} 设为主要 Bot`, `Set ${menuAgent.agent.name} as Main Bot`, lang)
                        : bi('已取消主要 Bot 标记', 'Cleared Main Bot', lang),
                      'success',
                    );
                  })
                  .catch((err) => pushToast(err instanceof Error ? err.message : 'Failed', 'danger'));
                closeContextMenu();
              }}
              className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--rok-bg-surface-2)] text-left"
            >
              <Star className={`w-4 h-4 ${isAgentMain(menuAgent.agent) ? 'text-amber-500 fill-current' : ''}`} />
              <span>
                {isAgentMain(menuAgent.agent)
                  ? bi('取消主要 Bot', 'Unset Main Bot', lang)
                  : bi('设为主要 Bot', 'Set as Main Bot', lang)}
              </span>
            </button>
            {!menuAgent.agent.isGroup && (
              <button
                type="button"
                data-testid="sidebar-menu-duplicate"
                onClick={() => {
                  const target = menuAgent.agent;
                  void api
                    .duplicateAgent(target.id)
                    .then(async (res) => {
                      if (res?.agent) {
                        upsertAgent(res.agent);
                        selectAgent(res.agent.id);
                      }
                      await loadAgents();
                      pushToast(
                        bi(`已复制 ${target.name}`, `Duplicated ${target.name}`, lang),
                        'success',
                      );
                    })
                    .catch((err) =>
                      pushToast(err instanceof Error ? err.message : 'Duplicate failed', 'danger'),
                    );
                  closeContextMenu();
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--rok-bg-surface-2)] text-left"
              >
                <Copy className="w-4 h-4" />
                <span>{bi('复制 Bot', 'Duplicate Bot', lang)}</span>
              </button>
            )}
            <button
              type="button"
              data-testid="sidebar-menu-popout"
              onClick={() => {
                const targetId = menuAgent.agent.id;
                const bridge = getDesktopBridge();
                if (bridge?.window?.openPopout) {
                  void bridge.window.openPopout(targetId);
                } else if (bridge?.openPopout) {
                  void bridge.openPopout(targetId);
                } else if (typeof window !== 'undefined') {
                  window.open(`?popout=1&agentId=${encodeURIComponent(targetId)}`, '_blank', 'width=520,height=720');
                }
                closeContextMenu();
              }}
              className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--rok-bg-surface-2)] text-left"
            >
              <ExternalLink className="w-4 h-4" />
              <span>{bi('独立窗口打开', 'Open Popout', lang)}</span>
            </button>
            <button
              type="button"
              data-testid="sidebar-menu-multi-select"
              onClick={() => {
                setMultiSelectMode(true);
                setSelectedBatchIds([menuAgent.agent.id]);
                closeContextMenu();
              }}
              className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--rok-bg-surface-2)] text-left"
            >
              <CheckSquare className="w-4 h-4" />
              <span>{bi('多选批量操作', 'Multi-select', lang)}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                void api
                  .setAgentHiddenFromSidebar(menuAgent.agent.id, true)
                  .then(() => loadAgents());
                closeContextMenu();
              }}
              className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--rok-bg-surface-2)] text-left"
            >
              <EyeOff className="w-4 h-4" />
              <span>{bi('从列表隐藏', 'Hide', lang)}</span>
            </button>
            <div className="my-1 border-t border-[var(--rok-border)]" />
            <button
              type="button"
              onClick={() => {
                setConfirmDeleteAgent(menuAgent.agent);
                closeContextMenu(true);
              }}
              className="w-full px-3.5 py-2 flex items-center gap-2.5 text-[var(--rok-danger)] hover:bg-[var(--rok-danger)]/10 text-left"
            >
              <Trash2 className="w-4 h-4" />
              <span>{bi('删除', 'Delete', lang)}</span>
            </button>
          </div>
        </div>
      )}

      {/* Bell right-click context menu (Mark all read & Notifications) */}
      {bellMenu && (
        <div
          className="fixed inset-0 z-[65]"
          onClick={() => setBellMenu(null)}
          onContextMenu={(e) => {
            e.preventDefault();
            setBellMenu(null);
          }}
        >
          <div
            data-testid="sidebar-bell-context-menu"
            style={{
              left: Math.max(
                8,
                Math.min(
                  bellMenu.x,
                  (typeof window !== 'undefined' ? window.innerWidth : 400) - 200,
                ),
              ),
              top: Math.max(
                8,
                Math.min(
                  bellMenu.y,
                  (typeof window !== 'undefined' ? window.innerHeight : 600) - 108,
                ),
              ),
              '--rok-pop-origin': '0% 0%',
            } as React.CSSProperties}
            className="rok-menu-opaque rok-pop-spring fixed w-48 rounded-[14px] py-1.5 text-[13.5px]"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              data-testid="sidebar-mark-all-read"
              onClick={() => {
                setBellMenu(null);
                void markAllAgentsRead()
                  .then(() =>
                    pushToast(bi('已全部标为已读', 'Marked all read', lang), 'success'),
                  )
                  .catch((err) =>
                    pushToast(err instanceof Error ? err.message : 'Failed', 'danger'),
                  );
              }}
              className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--rok-bg-surface-2)] text-left cursor-pointer text-[var(--rok-text-primary)]"
            >
              <CheckCheck className="w-4 h-4 shrink-0" />
              <span>{bi('全部已读', 'Mark all read', lang)}</span>
              {unreadBotCount > 0 && (
                <span className="ml-auto px-1.5 py-0.5 rounded-full bg-[var(--rok-blue-accent)]/12 text-[var(--rok-blue-accent)] text-[11px] font-semibold tabular-nums">
                  {unreadBotCount}
                </span>
              )}
            </button>
            <button
              type="button"
              data-testid="sidebar-bell-open-notifications"
              onClick={() => {
                setBellMenu(null);
                setNotificationsOpen(true);
              }}
              className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--rok-bg-surface-2)] text-left cursor-pointer text-[var(--rok-text-primary)]"
            >
              <Bell className="w-4 h-4 shrink-0" />
              <span>{bi('通知中心', 'Notifications', lang)}</span>
              {unreadNotificationCount > 0 && (
                <span className="ml-auto px-1.5 py-0.5 rounded-full bg-[var(--rok-blue-accent)]/12 text-[var(--rok-blue-accent)] text-[11px] font-semibold tabular-nums">
                  {unreadNotificationCount}
                </span>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Delete confirmation */}
      {confirmDeleteAgent && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          onClick={() => setConfirmDeleteAgent(null)}
        >
          <div
            className="w-full max-w-sm bg-[var(--rok-bg-card)] border border-[var(--rok-border)] rounded-[20px] p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[17px] font-semibold">
              {bi(`删除 ${confirmDeleteAgent.name}？`, `Delete ${confirmDeleteAgent.name}?`, lang)}
            </h3>
            <p className="text-[14px] text-[var(--rok-text-secondary)]">
              {bi(
                '此操作将永久移除该 Bot 及其会话记录。',
                'This permanently removes this Bot and its conversation history.',
                lang,
              )}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteAgent(null)}
                className="h-9 px-4 rounded-full bg-[var(--rok-bg-surface-2)] text-[14px] font-medium"
              >
                {bi('取消', 'Cancel', lang)}
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = confirmDeleteAgent;
                  setConfirmDeleteAgent(null);
                  void deleteAgents([target.id]).catch((err) => {
                    pushToast(err instanceof Error ? err.message : 'Delete failed', 'danger');
                  });
                }}
                className="h-9 px-4 rounded-full bg-[var(--rok-danger)] text-white text-[14px] font-semibold"
              >
                {bi('删除', 'Delete', lang)}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* New Custom Bot Section Modal */}
      <Modal
        open={newSectionOpen}
        onClose={() => setNewSectionOpen(false)}
        title={bi('新建分组', 'New Section', lang)}
        testId="new-section-modal"
      >
        <form onSubmit={handleCreateSection} className="p-4 space-y-4">
          <div>
            <label className="block text-[13px] font-semibold text-[var(--rok-text-secondary)] mb-1">
              {bi('分组名称 *', 'Section name *', lang)}
            </label>
            <input
              ref={newSectionInputRef}
              data-testid="new-section-name-input"
              type="text"
              autoFocus
              required
              maxLength={MAX_SECTION_TITLE_LEN}
              value={newSectionName}
              onChange={(e) => setNewSectionName(e.target.value.slice(0, MAX_SECTION_TITLE_LEN))}
              placeholder={bi('例如：研发助手、日常协作', 'e.g. Engineering, Daily Ops', lang)}
              className="w-full h-10 px-3 rounded-[var(--rok-radius-input)] bg-[var(--rok-bg-surface-2)] text-[14.5px] outline-none focus:ring-2 focus:ring-[var(--rok-blue-accent)]"
            />
            <div className="mt-1 text-right text-[11px] font-mono text-[var(--rok-text-muted)]">
              {newSectionName.length}/{MAX_SECTION_TITLE_LEN}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[13px] font-semibold text-[var(--rok-text-secondary)]">
                {bi('选择包含的 Bot（可选）', 'Select Bots to include (optional)', lang)}
              </span>
              <span className="text-[12px] font-mono text-[var(--rok-text-muted)]">
                {newSectionAgentIds.length}
              </span>
            </div>
            <div className="max-h-56 overflow-y-auto border border-[var(--rok-border)] rounded-[14px] divide-y divide-[var(--rok-border)]">
              {agents.filter((a) => !a.isHiddenFromSidebar).length === 0 ? (
                <div className="p-4 text-center text-[13px] text-[var(--rok-text-muted)]">
                  {bi('暂无可添加的 Bot', 'No Bots available', lang)}
                </div>
              ) : (
                agents
                  .filter((a) => !a.isHiddenFromSidebar)
                  .map((bot) => {
                    const checked = newSectionAgentIds.includes(bot.id);
                    const members = bot.isGroup
                      ? (bot.memberIds ?? [])
                          .map((id) => agentMap.get(id))
                          .filter((x): x is AgentSummary => Boolean(x))
                      : [];
                    return (
                      <button
                        key={bot.id}
                        type="button"
                        data-testid={`new-section-bot-${bot.id}`}
                        onClick={() =>
                          setNewSectionAgentIds((prev) =>
                            prev.includes(bot.id)
                              ? prev.filter((id) => id !== bot.id)
                              : [...prev, bot.id],
                          )
                        }
                        className="w-full px-3 py-2.5 flex items-center gap-3 hover:bg-[var(--rok-bg-surface-2)]/60 text-left cursor-pointer"
                      >
                        <RokBotLivingAvatar
                          id={bot.id}
                          name={bot.name}
                          avatarStyle={(bot as { avatarStyle?: string }).avatarStyle}
                          avatarShape={(bot as { avatarShape?: string }).avatarShape}
                          avatarColor={(bot as { avatarColor?: string }).avatarColor}
                          avatarUrl={bot.avatarUrl}
                          avatarDataUrl={bot.avatarDataUrl}
                          isGroup={bot.isGroup}
                          memberAgents={members}
                          idleAnimated={false}
                          size={32}
                        />
                        <div className="flex-1 min-w-0">
                          <div className="text-[13.5px] font-medium truncate">{bot.name}</div>
                          {bot.title && (
                            <div className="text-[11.5px] text-[var(--rok-text-muted)] truncate">
                              {bot.title}
                            </div>
                          )}
                        </div>
                        <div
                          className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                            checked
                              ? 'bg-[var(--rok-accent)] border-[var(--rok-accent)] text-[var(--rok-accent-text)]'
                              : 'border-[var(--rok-border)]'
                          }`}
                        >
                          {checked && <Check className="w-3.5 h-3.5" />}
                        </div>
                      </button>
                    );
                  })
              )}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setNewSectionOpen(false)}
              className="h-9 px-4 rounded-full bg-[var(--rok-bg-surface-2)] text-[14px] font-medium cursor-pointer"
            >
              {bi('取消', 'Cancel', lang)}
            </button>
            <button
              type="submit"
              data-testid="new-section-submit-btn"
              disabled={savingSection || !newSectionName.trim()}
              className="h-9 px-5 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-[14px] font-semibold disabled:opacity-40 cursor-pointer"
            >
              {savingSection ? bi('保存中…', 'Saving…', lang) : bi('创建分组', 'Create Section', lang)}
            </button>
          </div>
        </form>
      </Modal>

      {/* Edit Bots in Custom Section Modal */}
      <Modal
        open={Boolean(editBotsSection)}
        onClose={() => setEditBotsSection(null)}
        title={
          editBotsSection
            ? bi(
                `管理分组 Bot · ${editBotsSection.name || editBotsSection.title || ''}`,
                `Edit Bots · ${editBotsSection.name || editBotsSection.title || ''}`,
                lang,
              )
            : bi('管理分组 Bot', 'Edit Bots in section', lang)
        }
        testId="edit-section-bots-modal"
      >
        <form onSubmit={handleSaveEditSectionBots} className="p-4 space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-semibold text-[var(--rok-text-secondary)]">
              {bi('勾选要包含在此分组的 Bot', 'Select Bots included in this section', lang)}
            </span>
            <span className="text-[12px] font-mono text-[var(--rok-text-muted)]">
              {editBotsAgentIds.length}
            </span>
          </div>

          <div className="max-h-64 overflow-y-auto border border-[var(--rok-border)] rounded-[14px] divide-y divide-[var(--rok-border)]">
            {agents.filter((a) => !a.isHiddenFromSidebar).length === 0 ? (
              <div className="p-4 text-center text-[13px] text-[var(--rok-text-muted)]">
                {bi('暂无可添加的 Bot', 'No Bots available', lang)}
              </div>
            ) : (
              agents
                .filter((a) => !a.isHiddenFromSidebar)
                .map((bot) => {
                  const checked = editBotsAgentIds.includes(bot.id);
                  const members = bot.isGroup
                    ? (bot.memberIds ?? [])
                        .map((id) => agentMap.get(id))
                        .filter((x): x is AgentSummary => Boolean(x))
                    : [];
                  return (
                    <button
                      key={bot.id}
                      type="button"
                      data-testid={`edit-section-bot-${bot.id}`}
                      onClick={() =>
                        setEditBotsAgentIds((prev) =>
                          prev.includes(bot.id)
                            ? prev.filter((id) => id !== bot.id)
                            : [...prev, bot.id],
                        )
                      }
                      className="w-full px-3 py-2.5 flex items-center gap-3 hover:bg-[var(--rok-bg-surface-2)]/60 text-left cursor-pointer"
                    >
                      <RokBotLivingAvatar
                        id={bot.id}
                        name={bot.name}
                        avatarStyle={(bot as { avatarStyle?: string }).avatarStyle}
                        avatarShape={(bot as { avatarShape?: string }).avatarShape}
                        avatarColor={(bot as { avatarColor?: string }).avatarColor}
                        avatarUrl={bot.avatarUrl}
                        avatarDataUrl={bot.avatarDataUrl}
                        isGroup={bot.isGroup}
                        memberAgents={members}
                        idleAnimated={false}
                        size={32}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="text-[13.5px] font-medium truncate">{bot.name}</div>
                        {bot.title && (
                          <div className="text-[11.5px] text-[var(--rok-text-muted)] truncate">
                            {bot.title}
                          </div>
                        )}
                      </div>
                      <div
                        className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                          checked
                            ? 'bg-[var(--rok-accent)] border-[var(--rok-accent)] text-[var(--rok-accent-text)]'
                            : 'border-[var(--rok-border)]'
                        }`}
                      >
                        {checked && <Check className="w-3.5 h-3.5" />}
                      </div>
                    </button>
                  );
                })
            )}
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setEditBotsSection(null)}
              className="h-9 px-4 rounded-full bg-[var(--rok-bg-surface-2)] text-[14px] font-medium cursor-pointer"
            >
              {bi('取消', 'Cancel', lang)}
            </button>
            <button
              type="submit"
              data-testid="edit-section-bots-save-btn"
              disabled={savingSection}
              className="h-9 px-5 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-[14px] font-semibold disabled:opacity-40 cursor-pointer"
            >
              {savingSection ? bi('保存中…', 'Saving…', lang) : bi('保存', 'Save', lang)}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={hiddenDrawerOpen}
        onClose={() => setHiddenDrawerOpen(false)}
        title={bi('已隐藏的 Bot', 'Hidden Bots', lang)}
        maxWidthClass="max-w-md"
      >
        <div data-testid="hidden-bots-drawer" className="p-4 space-y-2.5">
          {hiddenAgents.length === 0 ? (
            <p className="text-[13px] text-[var(--rok-text-muted)] text-center py-6">
              {bi('当前没有被隐藏的 Bot', 'No hidden bots right now', lang)}
            </p>
          ) : (
            hiddenAgents.map((agent) => (
              <div
                key={agent.id}
                className="flex items-center justify-between gap-3 px-3 py-2 rounded-[12px] bg-[var(--rok-bg-surface-2)] border border-[var(--rok-border-subtle)]"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <RokBotLivingAvatar id={agent.id} name={agent.name} idleAnimated={false} size={32} />
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-normal text-[#141416] dark:text-[#F3F4F6] truncate">{agent.name}</div>
                    {typeof agent.subtitle === 'string' && agent.subtitle && (
                      <div className="text-[11.5px] text-[var(--rok-text-muted)] truncate">
                        {agent.subtitle}
                      </div>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  data-testid={`hidden-bot-unhide-${agent.id}`}
                  onClick={() => {
                    void api
                      .setAgentHiddenFromSidebar(agent.id, false)
                      .then(async () => {
                        await loadAgents();
                        pushToast(bi(`已恢复 ${agent.name}`, `Restored ${agent.name}`, lang), 'success');
                      });
                  }}
                  className="h-8 px-3 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-[12px] font-medium flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>{bi('恢复', 'Unhide', lang)}</span>
                </button>
              </div>
            ))
          )}
        </div>
      </Modal>
  </>
);
