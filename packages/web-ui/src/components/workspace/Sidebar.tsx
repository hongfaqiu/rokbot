import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { resolvePopoverPlacement } from '../../lib/popover-placement';
import {
  AlertTriangle,
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  AudioLines,
  Bell,
  BellOff,
  Bot,
  Check,
  CheckCheck,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Film,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  ListChecks,
  ListPlus,
  LogOut,
  MailCheck,
  MoreHorizontal,
  PanelLeft,
  Paperclip,
  Pencil,
  Phone,
  Pin,
  Plus,
  RotateCw,
  Search,
  Settings,
  Sparkles,
  Square,
  Star,
  Terminal,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { AgentSummary, SidebarSection } from '@rokbot/protocol';
import { getDesktopBridge, isMacDesktopFrameless } from '@/transport/desktop-bridge';
import {
  bi,
  parseRichPreviewDisplaySegments,
  parseSidebarRichPreview,
  type PreviewMediaBadge,
} from '@/lib/i18n';
import { isAdminAccount } from '@/lib/permissions';
import { focusInputElement, requestComposerFocus } from '@/lib/desktop-focus';
import { humanizeProgressText } from '@/components/chat/BotActivityRow';
import {
  buildOfficialBotSections,
  classifyAgentGroup,
  groupAgentsForSidebar,
  selectPinnedAgentsForSidebar,
  useRosterStore,
  type RosterGroupKey,
} from '@/stores/roster-store';
import { useChatStore } from '@/stores/chat-store';
import { useOutboxStore } from '@/stores/outbox-store';
import { useSessionStore } from '@/stores/session-store';
import { useUiStore } from '@/stores/ui-store';
import { api } from '@/transport';
import { RokBotLivingAvatar } from '@/components/common/LivingAvatar';
import { RokBotLivingLogo } from '@/components/common/LivingLogo';
import { Modal } from '@/components/common/Modal';
import { usePluginRuntime } from '@/components/plugins/PluginSlotRenderer';

import {
  MAX_SECTION_TITLE_LEN,
  SidebarCollapsible,
  GROUP_TITLES,
  PreviewMediaPill,
  RichPreviewText,
  formatRunningSidebarProgress,
  renderPreviewText,
} from './sidebar/helpers';
import { SidebarCollapsedRail } from './sidebar/SidebarCollapsedRail';
import { SidebarFooter } from './sidebar/SidebarFooter';
import { SidebarMenusAndModals } from './sidebar/SidebarMenusAndModals';

export { formatRunningSidebarProgress };

export const Sidebar: React.FC<{ isCompact?: boolean }> = ({ isCompact = false }) => {
  const lang = useSessionStore((s) => s.lang);
  const profile = useSessionStore((s) => s.profile);
  const accounts = useSessionStore((s) => s.accounts);
  const activeAccount = useSessionStore((s) => s.activeAccount);
  const connectionState = useSessionStore((s) => s.connectionState);
  const switchAccount = useSessionStore((s) => s.switchAccount);
  const refreshHostContext = useSessionStore((s) => s.refreshHostContext);
  const hostSettings = useSessionStore((s) => s.hostSettings);
  const updateHostSettings = useSessionStore((s) => s.updateHostSettings);
  const needsModel = useSessionStore((s) => s.needsModel);
  const unreadNotificationCount = useSessionStore((s) => s.unreadNotificationCount);

  const agents = useRosterStore((s) => s.agents);
  const selectedAgentId = useRosterStore((s) => s.selectedAgentId);
  const collapsedSections = useRosterStore((s) => s.collapsedSections);
  const draftPreviews = useRosterStore((s) => s.draftPreviews);
  const offline = useRosterStore((s) => s.offline);
  const snapshotStale = useRosterStore((s) => s.snapshotStale);
  const sidebarFilter = useRosterStore((s) => s.sidebarFilter);
  const setSidebarFilter = useRosterStore((s) => s.setSidebarFilter);
  const listArrangement = useRosterStore((s) => s.listArrangement);
  const setListArrangement = useRosterStore((s) => s.setListArrangement);
  const toggleListArrangement = useRosterStore((s) => s.toggleListArrangement);
  const markAllAgentsRead = useRosterStore((s) => s.markAllAgentsRead);
  const upsertAgent = useRosterStore((s) => s.upsertAgent);
  const selectAgent = useRosterStore((s) => s.selectAgent);
  const toggleSection = useRosterStore((s) => s.toggleSection);
  const toggleCustomSection = useRosterStore((s) => s.toggleCustomSection);
  const pruneCustomSectionCollapse = useRosterStore((s) => s.pruneCustomSectionCollapse);
  const togglePin = useRosterStore((s) => s.togglePin);
  const loadAgents = useRosterStore((s) => s.loadAgents);
  const deleteAgents = useRosterStore((s) => s.deleteAgents);
  const isAdmin = isAdminAccount(activeAccount);

  const openSettings = useUiStore((s) => s.openSettings);
  const setChangelogOpen = useUiStore((s) => s.setChangelogOpen);
  const setRoute = useUiStore((s) => s.setRoute);
  const openConnectors = useUiStore((s) => s.openConnectors);
  const workspaceMode = useUiStore((s) => s.workspaceMode);
  const openWorkbenchTab = useUiStore((s) => s.openWorkbenchTab);
  const closeWorkbench = useUiStore((s) => s.closeWorkbench);
  const setAccountSwitcherOpen = useUiStore((s) => s.setAccountSwitcherOpen);
  const cuaStatus = useUiStore((s) => s.cuaStatus);
  const setNewBotOpen = useUiStore((s) => s.setNewBotOpen);
  const setNewGroupOpen = useUiStore((s) => s.setNewGroupOpen);
  const setSearchOpen = useUiStore((s) => s.setSearchOpen);
  const setNotificationsOpen = useUiStore((s) => s.setNotificationsOpen);
  const sidebarCollapsed = useUiStore((s) => s.sidebarCollapsed);
  const toggleSidebarCollapsed = useUiStore((s) => s.toggleSidebarCollapsed);
  const hiddenDrawerOpen = useUiStore((s) => s.hiddenDrawerOpen);
  const setHiddenDrawerOpen = useUiStore((s) => s.setHiddenDrawerOpen);
  const setTraysOpen = useUiStore((s) => s.setTraysOpen);
  const setTasksHubOpen = useUiStore((s) => s.setTasksHubOpen);
  const appUpdateNotice = useUiStore((s) => s.appUpdateNotice);
  const { runtime: pluginRuntime } = usePluginRuntime();
  const workbenchTabs = pluginRuntime?.workbenchTabs ?? [];
  const trays = useSessionStore((s) => s.trays);
  const pushToast = useUiStore((s) => s.pushToast);

  const isGrouped = listArrangement === 'lastMessage';
  const handleToggleArrangement = () => {
    const next = toggleListArrangement();
    pushToast(
      next === 'lastMessage'
        ? bi(
            '会话列表：待处理 → 进行中 → 未读 → 已读，按最后消息排序',
            'Chat list: Needs attention → In progress → Unread → Read, sorted by last message',
            lang,
          )
        : bi('会话列表：默认 BOT 分组', 'Chat list: Default Bot groups', lang),
      'info',
    );
  };

  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const newMenuContainerRef = useRef<HTMLDivElement>(null);
  const [outboxOpen, setOutboxOpen] = useState(false);
  const outboxContainerRef = useRef<HTMLDivElement>(null);
  const outboxItems = useOutboxStore((s) => s.items);
  const failedOutboxItems = useMemo(
    () =>
      outboxItems.filter(
        (item) => Boolean(item.permanentError) || item.attempts > 1 || Boolean(item.lastError),
      ),
    [outboxItems],
  );
  const [filterOpen, setFilterOpen] = useState(false);
  const [menuAgent, setMenuAgent] = useState<{ agent: AgentSummary; x: number; y: number } | null>(
    null,
  );
  const [bellMenu, setBellMenu] = useState<{ x: number; y: number } | null>(null);
  const [menuClosing, setMenuClosing] = useState(false);
  const menuCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverPrefetchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (hoverPrefetchTimerRef.current) {
        clearTimeout(hoverPrefetchTimerRef.current);
        hoverPrefetchTimerRef.current = null;
      }
    };
  }, []);

  const scheduleHoverPrefetch = useCallback(
    (agentId: string) => {
      if (hoverPrefetchTimerRef.current) {
        clearTimeout(hoverPrefetchTimerRef.current);
        hoverPrefetchTimerRef.current = null;
      }
      if (!agentId || agentId === selectedAgentId) return;
      hoverPrefetchTimerRef.current = setTimeout(() => {
        hoverPrefetchTimerRef.current = null;
        void useChatStore.getState().prefetchChat(agentId);
      }, 90);
    },
    [selectedAgentId],
  );

  const cancelHoverPrefetch = useCallback(() => {
    if (hoverPrefetchTimerRef.current) {
      clearTimeout(hoverPrefetchTimerRef.current);
      hoverPrefetchTimerRef.current = null;
    }
  }, []);

  const eagerPrefetchOnPress = useCallback((target: AgentSummary) => {
    cancelHoverPrefetch();
    useChatStore.getState().primeFromCache(target.id, target);
    void useChatStore.getState().prefetchChat(target.id);
  }, [cancelHoverPrefetch]);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const [menuPos, setMenuPos] = useState<{ left: number; top: number }>({ left: 8, top: 8 });
  const [moveGroupOpen, setMoveGroupOpen] = useState(false);
  const [confirmDeleteAgent, setConfirmDeleteAgent] = useState<AgentSummary | null>(null);
  const [newSectionOpen, setNewSectionOpen] = useState(false);
  const newSectionInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!newSectionOpen) return;
    const raf = requestAnimationFrame(() => {
      focusInputElement(newSectionInputRef.current);
    });
    return () => cancelAnimationFrame(raf);
  }, [newSectionOpen]);
  const [newSectionName, setNewSectionName] = useState('');
  const [newSectionAgentIds, setNewSectionAgentIds] = useState<string[]>([]);
  const [savingSection, setSavingSection] = useState(false);
  const [editingSectionId, setEditingSectionId] = useState<string | null>(null);
  const [editingSectionName, setEditingSectionName] = useState('');
  const [sectionMenuId, setSectionMenuId] = useState<string | null>(null);
  // Section drag-and-drop reordering state (custom sidebar sections)
  const [draggingSectionId, setDraggingSectionId] = useState<string | null>(null);
  const [sectionDropHint, setSectionDropHint] = useState<{ id: string; pos: 'before' | 'after' } | null>(null);
  const sectionMenuRef = useRef<HTMLDivElement | null>(null);
  const sidebarListRef = useRef<HTMLDivElement | null>(null);
  const [sectionMenuPlacement, setSectionMenuPlacement] = useState<Record<string, 'up' | 'down'>>({});

  useEffect(() => {
    if (!sectionMenuId) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (sectionMenuRef.current && ev.target instanceof Node && !sectionMenuRef.current.contains(ev.target)) {
        setSectionMenuId(null);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setSectionMenuId(null);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [sectionMenuId]);
  useLayoutEffect(() => {
    if (!sectionMenuId) return;
    const menuEl = sectionMenuRef.current;
    const containerEl = sidebarListRef.current;
    if (!menuEl || !containerEl) return;
    const anchorEl = menuEl.parentElement;
    if (!anchorEl) return;
    const a = anchorEl.getBoundingClientRect();
    const c = containerEl.getBoundingClientRect();
    const placement = resolvePopoverPlacement({
      anchorTop: a.top,
      anchorBottom: a.bottom,
      containerTop: c.top,
      containerBottom: c.bottom,
      menuHeight: menuEl.getBoundingClientRect().height,
    });
    setSectionMenuPlacement((prev) => (prev[sectionMenuId] === placement ? prev : { ...prev, [sectionMenuId]: placement }));
  }, [sectionMenuId]);
  const [editBotsSection, setEditBotsSection] = useState<SidebarSection | null>(null);
  const [editBotsAgentIds, setEditBotsAgentIds] = useState<string[]>([]);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [switchingAccountId, setSwitchingAccountId] = useState<string | null>(null);
  const [pendingDropOver, setPendingDropOver] = useState(false);
  const [pinnedDropOver, setPinnedDropOver] = useState(false);
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [selectedBatchIds, setSelectedBatchIds] = useState<string[]>([]);
  const [batchBusy, setBatchBusy] = useState(false);
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressFiredRef = useRef(false);

  const pinnedIds = hostSettings.pinnedAgentIds ?? [];
  const sidebarSections: SidebarSection[] = hostSettings.sidebarSections ?? [];
  const mainAgentId = hostSettings.mainAgentId ?? null;
  const hiddenAgents = useMemo(() => agents.filter((a) => a.isHiddenFromSidebar), [agents]);
  const visibleAgents = useMemo(() => agents.filter((a) => !a.isHiddenFromSidebar), [agents]);
  const unreadBotCount = useMemo(
    () =>
      agents.filter((a) => {
        if (a.isHiddenFromSidebar) return false;
        const g = classifyAgentGroup(a);
        return g === 'unread' || g === 'pending';
      }).length,
    [agents],
  );
  const [framelessMacState, setFramelessMacState] = useState<boolean>(() => isMacDesktopFrameless());
  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge?.window) return;
    void bridge.window.getState?.()?.then((s) => setFramelessMacState(isMacDesktopFrameless(s)));
    const unsub = bridge.window.onWindowStateChanged?.((s) => {
      setFramelessMacState(isMacDesktopFrameless(s));
    });
    return () => {
      unsub?.();
    };
  }, []);
  const framelessMac = framelessMacState;

  const toggleBatchId = useCallback((id: string) => {
    setSelectedBatchIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }, []);

  const isAgentMain = useCallback(
    (agent: AgentSummary) =>
      Boolean((agent as { isMain?: boolean }).isMain) || (Boolean(mainAgentId) && agent.id === mainAgentId),
    [mainAgentId],
  );

  const handleBatchPin = async () => {
    if (selectedBatchIds.length === 0 || batchBusy) return;
    setBatchBusy(true);
    try {
      for (const id of selectedBatchIds) {
        if (!pinnedIds.includes(id)) {
          await togglePin(id);
        }
      }
      pushToast(bi(`已置顶 ${selectedBatchIds.length} 个 Bot`, `Pinned ${selectedBatchIds.length} bots`, lang), 'success');
      setMultiSelectMode(false);
      setSelectedBatchIds([]);
    } finally {
      setBatchBusy(false);
    }
  };

  const handleBatchHide = async () => {
    if (selectedBatchIds.length === 0 || batchBusy) return;
    setBatchBusy(true);
    try {
      await Promise.all(selectedBatchIds.map((id) => api.setAgentHiddenFromSidebar(id, true)));
      await loadAgents();
      pushToast(bi(`已隐藏 ${selectedBatchIds.length} 个 Bot`, `Hidden ${selectedBatchIds.length} bots`, lang), 'info');
      setMultiSelectMode(false);
      setSelectedBatchIds([]);
    } finally {
      setBatchBusy(false);
    }
  };

  const handleBatchDelete = async () => {
    if (selectedBatchIds.length === 0 || batchBusy) return;
    setBatchBusy(true);
    try {
      await deleteAgents(selectedBatchIds);
      pushToast(bi(`已删除 ${selectedBatchIds.length} 个 Bot`, `Deleted ${selectedBatchIds.length} bots`, lang), 'success');
      setMultiSelectMode(false);
      setSelectedBatchIds([]);
    } finally {
      setBatchBusy(false);
    }
  };

  const openContextMenu = useCallback(
    (agent: AgentSummary, x: number, y: number) => {
      if (menuCloseTimerRef.current) {
        clearTimeout(menuCloseTimerRef.current);
        menuCloseTimerRef.current = null;
      }
      setMenuClosing(false);
      setMoveGroupOpen(false);
      setBellMenu(null);
      const vw = typeof window !== 'undefined' ? window.innerWidth : 400;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 600;
      setMenuPos({
        left: Math.max(8, Math.min(x, vw - 204)),
        top: Math.max(8, Math.min(y, vh - 248)),
      });
      setMenuAgent({ agent, x, y });
    },
    [],
  );

  const closeContextMenu = useCallback((immediate = false) => {
    if (menuCloseTimerRef.current) {
      clearTimeout(menuCloseTimerRef.current);
      menuCloseTimerRef.current = null;
    }
    if (immediate) {
      setMenuClosing(false);
      setMenuAgent(null);
      return;
    }
    setMenuClosing(true);
    menuCloseTimerRef.current = setTimeout(() => {
      menuCloseTimerRef.current = null;
      setMenuClosing(false);
      setMenuAgent(null);
    }, 130);
  }, []);

  useEffect(() => {
    return () => {
      if (menuCloseTimerRef.current) clearTimeout(menuCloseTimerRef.current);
    };
  }, []);

  // Click-outside + Escape handling for desktop '+' dropdown
  useEffect(() => {
    if (!newMenuOpen || isCompact) return;
    const onPointerDown = (e: MouseEvent) => {
      const container = newMenuContainerRef.current;
      if (container && !container.contains(e.target as Node)) {
        setNewMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setNewMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [newMenuOpen, isCompact]);

  // Click-outside + Escape handling for failed outbox popover
  useEffect(() => {
    if (!outboxOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const container = outboxContainerRef.current;
      if (container && !container.contains(e.target as Node)) {
        setOutboxOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOutboxOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [outboxOpen]);

  // Escape key close for row context menu
  useEffect(() => {
    if (!menuAgent) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeContextMenu();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [menuAgent, closeContextMenu]);

  useEffect(() => {
    if (!bellMenu) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setBellMenu(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [bellMenu]);

  // Clamp context menu within viewport (accounting for expanded Move to Group submenu)
  useLayoutEffect(() => {
    if (!menuAgent) return;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 400;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 600;
    const el = contextMenuRef.current;
    const estimatedSubmenuH = moveGroupOpen
      ? Math.min(200, 44 + sidebarSections.length * 34)
      : 0;
    const menuW = el && el.offsetWidth > 0 ? el.offsetWidth : 196;
    const menuH =
      el && el.offsetHeight > 0 ? el.offsetHeight : 240 + estimatedSubmenuH;
    setMenuPos({
      left: Math.max(8, Math.min(menuAgent.x, vw - menuW - 8)),
      top: Math.max(8, Math.min(menuAgent.y, vh - menuH - 8)),
    });
  }, [menuAgent, moveGroupOpen, sidebarSections.length]);

  const agentMap = useMemo(() => {
    const m = new Map<string, AgentSummary>();
    for (const a of agents) m.set(a.id, a);
    return m;
  }, [agents]);

  const pinnedAgents = useMemo(
    () => selectPinnedAgentsForSidebar(agents, pinnedIds, sidebarFilter),
    [agents, pinnedIds, sidebarFilter],
  );

  const grouped = useMemo(
    () =>
      isGrouped
        ? groupAgentsForSidebar(agents, pinnedIds, sidebarFilter)
        : { pending: [], running: [], unread: [], read: [] },
    [isGrouped, agents, pinnedIds, sidebarFilter],
  );

  const officialSections = useMemo(
    () =>
      !isGrouped
        ? buildOfficialBotSections(agents, pinnedIds, sidebarSections, sidebarFilter)
        : { pinned: [], custom: [], others: [] },
    [isGrouped, agents, pinnedIds, sidebarSections, sidebarFilter],
  );
  const pinnedIdSet = useMemo(
    () => new Set(pinnedAgents.map((a) => a.id)),
    [pinnedAgents],
  );

  const totalVisible = isGrouped
    ? grouped.pending.length + grouped.running.length + grouped.unread.length + grouped.read.length
    : pinnedAgents.length +
      officialSections.custom.reduce((sum, s) => sum + s.items.length, 0) +
      officialSections.others.length;

  const openNewSectionModal = (initialAgentIds: string[] = []) => {
    setNewSectionName('');
    setNewSectionAgentIds(initialAgentIds);
    setNewSectionOpen(true);
  };

  const handleCreateSection = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newSectionName.trim().slice(0, MAX_SECTION_TITLE_LEN);
    if (!title) return;
    setSavingSection(true);
    try {
      const nextSection: SidebarSection = {
        id: `sec-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        name: title,
        title,
        agentIds: newSectionAgentIds,
        collapsed: false,
      };
      const nextSections = [...sidebarSections, nextSection];
      await updateHostSettings({ sidebarSections: nextSections });
      if (listArrangement !== 'official') {
        setListArrangement('official');
      }
      setNewSectionOpen(false);
      setNewSectionName('');
      setNewSectionAgentIds([]);
      pushToast(bi(`已创建分组「${title}」`, `Created section "${title}"`, lang), 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('创建分组失败', 'Failed to create section', lang), 'danger');
    } finally {
      setSavingSection(false);
    }
  };

  const handleRenameSection = async (sectionId: string) => {
    const title = editingSectionName.trim().slice(0, MAX_SECTION_TITLE_LEN);
    setEditingSectionId(null);
    if (!title) return;
    const nextSections = sidebarSections.map((s) =>
      s.id === sectionId ? { ...s, name: title, title } : s,
    );
    try {
      await updateHostSettings({ sidebarSections: nextSections });
      pushToast(bi('分组已重命名', 'Section renamed', lang), 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('重命名失败', 'Rename failed', lang), 'danger');
    }
  };

  const handleDeleteSection = async (section: SidebarSection) => {
    const nextSections = sidebarSections.filter((s) => s.id !== section.id);
    setSectionMenuId(null);
    try {
      await updateHostSettings({ sidebarSections: nextSections });
      pruneCustomSectionCollapse(section.id);
      pushToast(
        bi(`已删除分组「${section.name || section.title || ''}」`, `Deleted section`, lang),
        'info',
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('删除失败', 'Delete failed', lang), 'danger');
    }
  };

  const handleMoveSection = async (sectionId: string, direction: 'up' | 'down') => {
    const idx = sidebarSections.findIndex((s) => s.id === sectionId);
    if (idx === -1) return;
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= sidebarSections.length) return;
    const nextSections = [...sidebarSections];
    const [moved] = nextSections.splice(idx, 1);
    nextSections.splice(targetIdx, 0, moved!);
    setSectionMenuId(null);
    try {
      await updateHostSettings({ sidebarSections: nextSections });
      pushToast(
        direction === 'up'
          ? bi('分组已上移', 'Section moved up', lang)
          : bi('分组已下移', 'Section moved down', lang),
        'success',
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('排序失败', 'Reorder failed', lang), 'danger');
    }
  };

  // Drag-and-drop reorder: drop a custom section before/after another one.
  const handleDropSection = async (draggedId: string, targetId: string, pos: 'before' | 'after') => {
    setSectionDropHint(null);
    setDraggingSectionId(null);
    if (!draggedId || draggedId === targetId) return;
    const from = sidebarSections.findIndex((s) => s.id === draggedId);
    if (from === -1) return;
    const nextSections = [...sidebarSections];
    const [moved] = nextSections.splice(from, 1);
    const targetIdx = nextSections.findIndex((s) => s.id === targetId);
    if (targetIdx === -1 || !moved) return;
    nextSections.splice(pos === 'before' ? targetIdx : targetIdx + 1, 0, moved);
    if (nextSections.every((s, i) => s.id === sidebarSections[i]?.id)) return;
    try {
      await updateHostSettings({ sidebarSections: nextSections });
      pushToast(bi('分组顺序已更新', 'Section order updated', lang), 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('排序失败', 'Reorder failed', lang), 'danger');
    }
  };

  const openEditSectionBots = (section: SidebarSection) => {
    setSectionMenuId(null);
    setEditBotsSection(section);
    setEditBotsAgentIds([...(section.agentIds ?? [])]);
  };

  const handleSaveEditSectionBots = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editBotsSection) return;
    setSavingSection(true);
    try {
      const nextSections = sidebarSections.map((s) =>
        s.id === editBotsSection.id ? { ...s, agentIds: editBotsAgentIds } : s,
      );
      await updateHostSettings({ sidebarSections: nextSections });
      setEditBotsSection(null);
      pushToast(bi('分组 Bot 列表已更新', 'Section Bots updated', lang), 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('更新失败', 'Update failed', lang), 'danger');
    } finally {
      setSavingSection(false);
    }
  };

  const handleQuickSwitchAccount = async (accountId: string) => {
    if (accountId === activeAccount?.id) {
      setAccountMenuOpen(false);
      return;
    }
    setSwitchingAccountId(accountId);
    try {
      await switchAccount(accountId);
      setAccountMenuOpen(false);
      void Promise.all([refreshHostContext(), loadAgents()]);
      pushToast(bi('已切换账号', 'Switched account', lang), 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('切换失败', 'Switch failed', lang), 'danger');
    } finally {
      setSwitchingAccountId(null);
    }
  };

  const handleToggleAgentInSection = async (agentId: string, sectionId: string) => {
    const target = sidebarSections.find((s) => s.id === sectionId);
    if (!target) return;
    const exists = (target.agentIds ?? []).includes(agentId);
    const nextSections = sidebarSections.map((s) => {
      if (s.id !== sectionId) return s;
      const cur = s.agentIds ?? [];
      return {
        ...s,
        agentIds: exists ? cur.filter((id) => id !== agentId) : [...cur, agentId],
      };
    });
    try {
      await updateHostSettings({ sidebarSections: nextSections });
      const secName = target.name || target.title || '';
      pushToast(
        exists
          ? bi(`已从「${secName}」移除`, `Removed from "${secName}"`, lang)
          : bi(`已移入「${secName}」`, `Moved to "${secName}"`, lang),
        'success',
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('更新分组失败', 'Failed to update section', lang), 'danger');
    }
  };

  const handleRemoveAgentFromAllSections = async (agentId: string) => {
    const nextSections = sidebarSections.map((s) => ({
      ...s,
      agentIds: (s.agentIds ?? []).filter((id) => id !== agentId),
    }));
    try {
      await updateHostSettings({ sidebarSections: nextSections });
      pushToast(bi('已移回「其他 Bot」', 'Moved back to All Bots', lang), 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('更新分组失败', 'Failed to update section', lang), 'danger');
    }
  };

  const renderPinnedTile = (agent: AgentSummary) => {
    const isSelected = agent.id === selectedAgentId;
    const groupKey = classifyAgentGroup(agent);
    const isUnread = agent.hasUnread || (agent.unreadCount ?? 0) > 0;
    const members = agent.isGroup
      ? (agent.memberIds ?? [])
          .map((id) => agentMap.get(id))
          .filter((x): x is AgentSummary => Boolean(x))
      : [];

    return (
      <div
        key={agent.id}
        data-testid={`sidebar-agent-${agent.id}`}
        role="button"
        tabIndex={0}
        draggable
        onDragStart={(e) => {
          e.stopPropagation();
          e.dataTransfer?.setData('text/plain', agent.id);
        }}
        onPointerEnter={() => scheduleHoverPrefetch(agent.id)}
        onPointerLeave={cancelHoverPrefetch}
        onPointerDown={() => eagerPrefetchOnPress(agent)}
        onClick={() => {
          if (longPressTimer.current) {
            clearTimeout(longPressTimer.current);
            longPressTimer.current = null;
          }
          if (longPressFiredRef.current) {
            longPressFiredRef.current = false;
            return;
          }
          if (multiSelectMode) {
            toggleBatchId(agent.id);
            return;
          }
          selectAgent(agent.id);
          requestComposerFocus();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            if (multiSelectMode) {
              toggleBatchId(agent.id);
              return;
            }
            selectAgent(agent.id);
            requestComposerFocus();
          }
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          openContextMenu(agent, e.clientX, e.clientY);
        }}
        onTouchStart={(e) => {
          longPressFiredRef.current = false;
          const touch = e.touches[0];
          if (!touch) return;
          const { clientX, clientY } = touch;
          longPressTimer.current = setTimeout(() => {
            longPressFiredRef.current = true;
            openContextMenu(agent, clientX, clientY);
          }, 450);
        }}
        onTouchEnd={() => {
          if (longPressTimer.current) clearTimeout(longPressTimer.current);
        }}
        onTouchCancel={() => {
          if (longPressTimer.current) clearTimeout(longPressTimer.current);
        }}
        onTouchMove={() => {
          if (longPressTimer.current) clearTimeout(longPressTimer.current);
        }}
        className={`w-full max-w-[104px] mx-auto rounded-[14px] px-2 py-3 flex flex-col items-center justify-center gap-1.5 cursor-pointer transition relative ${
          isSelected
            ? 'bg-[#1c1c1c14] dark:bg-white/10'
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
            memberAgents={members}
            showRunningDot={false}
            showPendingDot={groupKey === 'pending'}
            livingState={groupKey === 'running' || agent.isRunning || agent.isComposingMessage ? 'working' : undefined}
            idleAnimated={false}
            dimmed={offline}
            size={pinnedAgents.length >= 4 ? 56 : 80}
            className="max-w-full h-auto"
          />
          {isAgentMain(agent) && (
            <span
              data-testid={`sidebar-main-badge-${agent.id}`}
              title={bi('主要 Bot', 'Main Bot', lang)}
              className="absolute -top-0.5 -right-0.5 w-5 h-5 rounded-full bg-amber-400 text-[#0B0B0B] ring-2 ring-[var(--rok-surface-sidebar)] flex items-center justify-center shadow-sm"
            >
              <Star className="w-2.5 h-2.5 fill-current" />
            </span>
          )}
          {isUnread && groupKey !== 'running' && groupKey !== 'pending' && (
            <span
              data-testid={`sidebar-unread-dot-${agent.id}`}
              className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-[var(--rok-blue-accent)] ring-2 ring-[var(--rok-surface-sidebar)]"
            />
          )}
        </div>
        <span className="flex items-center justify-center gap-1 max-w-full px-1">
          <span className="text-[12.5px] font-normal text-[#141416] dark:text-[#F3F4F6] truncate text-center">
            {agent.name}
          </span>
        </span>
      </div>
    );
  };

  const renderAgentRow = (agent: AgentSummary, groupKey: RosterGroupKey) => {
    const isSelected = agent.id === selectedAgentId;
    const isUnread =
      groupKey === 'unread' || agent.hasUnread || (agent.unreadCount ?? 0) > 0;
    const members = agent.isGroup
      ? (agent.memberIds ?? [])
          .map((id) => agentMap.get(id))
          .filter((x): x is AgentSummary => Boolean(x))
      : [];
    const preview = renderPreviewText(
      agent,
      groupKey,
      draftPreviews[agent.id],
      agentMap,
      lang,
    );

    return (
      <div
        key={agent.id}
        data-testid={`sidebar-agent-${agent.id}`}
        role="button"
        tabIndex={0}
        draggable
        onDragStart={(e) => {
          e.stopPropagation();
          e.dataTransfer?.setData('text/plain', agent.id);
        }}
        onPointerEnter={() => scheduleHoverPrefetch(agent.id)}
        onPointerLeave={cancelHoverPrefetch}
        onPointerDown={() => eagerPrefetchOnPress(agent)}
        onClick={() => {
          if (longPressTimer.current) {
            clearTimeout(longPressTimer.current);
            longPressTimer.current = null;
          }
          if (longPressFiredRef.current) {
            longPressFiredRef.current = false;
            return;
          }
          if (multiSelectMode) {
            toggleBatchId(agent.id);
            return;
          }
          selectAgent(agent.id);
          requestComposerFocus();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            if (multiSelectMode) {
              toggleBatchId(agent.id);
              return;
            }
            selectAgent(agent.id);
            requestComposerFocus();
          }
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          openContextMenu(agent, e.clientX, e.clientY);
        }}
        onTouchStart={(e) => {
          longPressFiredRef.current = false;
          const touch = e.touches[0];
          if (!touch) return;
          const { clientX, clientY } = touch;
          longPressTimer.current = setTimeout(() => {
            longPressFiredRef.current = true;
            openContextMenu(agent, clientX, clientY);
          }, 450);
        }}
        onTouchEnd={() => {
          if (longPressTimer.current) clearTimeout(longPressTimer.current);
        }}
        onTouchCancel={() => {
          if (longPressTimer.current) clearTimeout(longPressTimer.current);
        }}
        onTouchMove={() => {
          if (longPressTimer.current) clearTimeout(longPressTimer.current);
        }}
        className={`mx-1 px-2.5 py-2 rounded-[12px] flex items-center gap-2.5 cursor-pointer transition ${
          isSelected
            ? 'bg-[#1c1c1c14] dark:bg-white/10'
            : 'hover:bg-[#1c1c1c0a] dark:hover:bg-white/6'
        }`}
      >
        {multiSelectMode && (
          <span
            data-testid={`sidebar-batch-checkbox-${agent.id}`}
            className="shrink-0 text-[var(--rok-blue-accent)]"
          >
            {selectedBatchIds.includes(agent.id) ? (
              <CheckSquare className="w-4 h-4" />
            ) : (
              <Square className="w-4 h-4 text-[var(--rok-text-muted)]" />
            )}
          </span>
        )}
        <div className="relative shrink-0">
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
            memberAgents={members}
            showRunningDot={false}
            showPendingDot={groupKey === 'pending'}
            livingState={groupKey === 'running' || agent.isRunning || agent.isComposingMessage ? 'working' : undefined}
            idleAnimated={false}
            dimmed={offline}
            size={36}
          />
          {isAgentMain(agent) && (
            <span
              data-testid={`sidebar-main-badge-${agent.id}`}
              title={bi('主要 Bot', 'Main Bot', lang)}
              className="absolute -top-0.5 -right-0.5 w-4 h-4 rounded-full bg-amber-400 text-[#0B0B0B] ring-2 ring-[var(--rok-surface-sidebar)] flex items-center justify-center"
            >
              <Star className="w-2.5 h-2.5 fill-current" />
            </span>
          )}
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-[13.5px] font-normal truncate text-[#141416] dark:text-[#F3F4F6]">
              {agent.name}
            </span>
          </div>
          <p className="flex items-center gap-1 min-w-0 text-[12px] leading-[17px] text-[#5A5E66] dark:text-[#A4A8B2] mt-0.5">
            {preview.draft && (
              <span
                data-testid="sidebar-preview-draft-badge"
                className="inline-flex items-center px-[5px] h-[16px] rounded-[5px] bg-[var(--rok-danger)]/10 text-[var(--rok-danger)] text-[10.5px] font-medium shrink-0"
              >
                {bi('草稿', 'Draft', lang)}
              </span>
            )}
            {preview.authorPrefix && (
              <span
                className={`shrink-0 max-w-[38%] truncate ${
                  groupKey === 'pending' ? 'text-[var(--rok-warning)] font-medium' : ''
                }`}
              >
                {preview.authorPrefix}
              </span>
            )}
            {preview.mediaBadge && <PreviewMediaPill badge={preview.mediaBadge} lang={lang} />}
            {preview.toneTags.map((tone, idx) => (
              <span
                key={`${tone}-${idx}`}
                data-testid="sidebar-preview-tone-tag"
                className="inline-flex items-center px-[4.5px] h-[15px] rounded-[4px] bg-[#1c1c1c08] dark:bg-white/[0.07] text-[10.5px] italic text-[var(--rok-text-secondary)] shrink-0"
              >
                {tone}
              </span>
            ))}
            {preview.text && (
              <span className="truncate min-w-0 flex-1">
                <RichPreviewText text={preview.text} />
              </span>
            )}
          </p>
        </div>

        {groupKey === 'pending' && (
          <span className="w-2 h-2 rounded-full bg-[var(--rok-warning)] shrink-0" />
        )}
        {isUnread && groupKey !== 'pending' && groupKey !== 'running' && (
          <span
            data-testid={`sidebar-unread-dot-${agent.id}`}
            className="w-2 h-2 rounded-full bg-[#1084FE] shrink-0"
          />
        )}
      </div>
    );
  };

  const userName = profile.displayName || activeAccount?.user?.displayName || 'RokBot';
  const userInitial = (userName.trim()[0] || 'R').toUpperCase();

  if (sidebarCollapsed && !isCompact) {
    return (
      <SidebarCollapsedRail
        framelessMac={framelessMac}
        isAgentMain={isAgentMain}
        isCompact={isCompact}
        lang={lang}
        offline={offline}
        openContextMenu={openContextMenu}
        openSettings={openSettings}
        selectAgent={selectAgent}
        selectedAgentId={selectedAgentId}
        setNewBotOpen={setNewBotOpen}
        setSearchOpen={setSearchOpen}
        setTraysOpen={setTraysOpen}
        sidebarCollapsed={sidebarCollapsed}
        toggleSidebarCollapsed={toggleSidebarCollapsed}
        trays={trays}
        visibleAgents={visibleAgents}
      />
    );
  }

  return (
    <aside
      data-testid="sidebar"
      className="h-full flex flex-col rok-tier-sidebar bg-[var(--rok-surface-sidebar)] border-r border-[var(--rok-border-subtle)] select-none relative"
    >
      {/* Clean single-row 44px toolbar (shares macOS traffic-light row via pl-[78px]) */}
      <div
        className={`h-11 pr-3 flex items-center justify-between gap-1 shrink-0 relative ${
          getDesktopBridge() ? 'rok-titlebar-drag' : ''
        } ${framelessMac ? 'pl-[78px]' : 'pl-3'}`}
      >
        <div className="flex items-center gap-1">
          {trays.length > 0 && (
            <button
              type="button"
              data-testid="sidebar-trays-btn"
              onClick={() => setTraysOpen(true)}
              aria-label={bi('异常与托盘通知', 'Failures & Trays', lang)}
              title={bi('异常与托盘通知', 'Failures & Trays', lang)}
              className="rok-titlebar-no-drag h-7 px-2 rounded-full bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 flex items-center gap-1 text-[11px] font-semibold transition cursor-pointer"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>{trays.length}</span>
            </button>
          )}
          {failedOutboxItems.length > 0 && (
            <div ref={outboxContainerRef} className="relative">
              <button
                type="button"
                data-testid="sidebar-outbox-badge"
                onClick={() => setOutboxOpen((v) => !v)}
                aria-expanded={outboxOpen}
                aria-label={bi('待重发失败消息', 'Failed outbox messages', lang)}
                title={bi('待重发失败消息', 'Failed outbox messages', lang)}
                className="rok-titlebar-no-drag h-7 px-2 rounded-full bg-[var(--rok-danger)]/14 hover:bg-[var(--rok-danger)]/22 text-[var(--rok-danger)] flex items-center gap-1 text-[11px] font-semibold transition cursor-pointer"
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span className="tabular-nums">{failedOutboxItems.length}</span>
              </button>
              {outboxOpen && (
                <div
                  data-testid="sidebar-outbox-popover"
                  className="rok-titlebar-no-drag rok-pop-glass rok-popover-spring absolute left-0 top-9 w-72 rounded-[16px] p-2.5 z-50 bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] shadow-[var(--rok-shadow-popover)] space-y-2"
                >
                  <div className="flex items-center justify-between gap-2 px-1">
                    <span className="text-[11.5px] font-semibold text-[var(--rok-text-primary)]">
                      {bi(
                        `发送失败 (${failedOutboxItems.length})`,
                        `Failed Sends (${failedOutboxItems.length})`,
                        lang,
                      )}
                    </span>
                    <button
                      type="button"
                      data-testid="sidebar-outbox-retry-all"
                      onClick={() => {
                        void (async () => {
                          for (const it of failedOutboxItems) {
                            await useOutboxStore.getState().retryItem(it.id, true);
                          }
                          if (useOutboxStore.getState().items.length === 0) {
                            setOutboxOpen(false);
                          }
                        })();
                      }}
                      className="h-6 px-2.5 rounded-full bg-[var(--rok-blue-accent)]/12 hover:bg-[var(--rok-blue-accent)]/20 text-[var(--rok-blue-accent)] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCw className="w-3 h-3" />
                      <span>{bi('全部重试', 'Retry All', lang)}</span>
                    </button>
                  </div>
                  <div className="max-h-60 overflow-y-auto divide-y divide-[var(--rok-border-subtle)]">
                    {failedOutboxItems.map((item) => {
                      const targetBot = agentMap.get(item.agentId);
                      return (
                        <div
                          key={item.id}
                          data-testid={`sidebar-outbox-item-${item.id}`}
                          className="py-2 px-1 space-y-1.5"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              selectAgent(item.agentId);
                              setOutboxOpen(false);
                            }}
                            className="w-full text-left cursor-pointer hover:opacity-80"
                          >
                            <div className="text-[12px] font-semibold text-[var(--rok-text-primary)] truncate">
                              {targetBot?.name || item.agentId}
                            </div>
                            <div className="text-[11.5px] text-[var(--rok-text-secondary)] truncate">
                              {item.prompt || bi('[附件]', '[Attachment]', lang)}
                            </div>
                            {item.lastError && (
                              <div className="text-[10.5px] text-[var(--rok-danger)] truncate">
                                {item.lastError}
                              </div>
                            )}
                          </button>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              data-testid={`sidebar-outbox-retry-${item.id}`}
                              onClick={() => void useOutboxStore.getState().retryItem(item.id, true)}
                              className="h-6 px-2 rounded-full bg-[var(--rok-bg-surface-2)] hover:bg-[var(--rok-border)] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                            >
                              <RotateCw className="w-2.5 h-2.5" />
                              <span>{bi('重试', 'Retry', lang)}</span>
                            </button>
                            <button
                              type="button"
                              data-testid={`sidebar-outbox-discard-${item.id}`}
                              onClick={() => useOutboxStore.getState().discardItem(item.id)}
                              className="h-6 px-2 rounded-full hover:bg-[var(--rok-danger)]/12 text-[var(--rok-danger)] text-[11px] font-medium cursor-pointer"
                            >
                              {bi('丢弃', 'Discard', lang)}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-0.5">
        <button
          type="button"
          data-testid="sidebar-notifications-btn"
          data-arrangement={listArrangement}
          aria-pressed={isGrouped}
          onClick={(e) => {
            if (e.shiftKey) {
              e.preventDefault();
              setNotificationsOpen(true);
              return;
            }
            handleToggleArrangement();
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            closeContextMenu(true);
            setBellMenu({ x: e.clientX, y: e.clientY });
          }}
          aria-label={
            isGrouped
              ? bi('会话列表：按状态分组（点击切回 BOT 分组，右键全部已读或打开通知中心）', 'Chat list: grouped by status (click for Bot groups, right-click for Mark all read or Notifications)', lang)
              : bi('会话列表：默认 BOT 分组（点击按状态分组，右键全部已读或打开通知中心）', 'Chat list: default Bot groups (click to group by status, right-click for Mark all read or Notifications)', lang)
          }
          title={
            isGrouped
              ? bi('按状态分组 · 点击切回 BOT 分组 · 右键全部已读/通知中心', 'Grouped by status · Click for Bot groups · Right-click for Mark all read / Notifications', lang)
              : bi('默认 BOT 分组 · 点击按状态分组 · 右键全部已读/通知中心', 'Default Bot groups · Click to group by status · Right-click for Mark all read / Notifications', lang)
          }
          className={`rok-titlebar-no-drag w-8 h-8 rounded-full flex items-center justify-center relative transition-colors cursor-pointer ${
            isGrouped
              ? 'bg-[#1c1c1c0f] dark:bg-white/12'
              : 'hover:bg-[#1c1c1c0f] dark:hover:bg-white/10'
          }`}
        >
          <Bell
            className={`w-4 h-4 ${
              isGrouped
                ? 'text-[var(--rok-text-primary)]'
                : 'text-[var(--rok-text-secondary)]'
            }`}
          />
          {unreadNotificationCount > 0 && (
            <span
              data-testid="sidebar-notifications-dot"
              aria-hidden="true"
              className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[var(--rok-blue-accent)] ring-1 ring-[var(--rok-surface-sidebar)]"
            />
          )}
        </button>

        <button
          type="button"
          data-testid="sidebar-search-toggle-btn"
          onClick={() => setSearchOpen(true)}
          onContextMenu={(e) => {
            e.preventDefault();
            setFilterOpen((o) => !o);
          }}
          aria-label={bi('搜索 (⌘K)', 'Search (⌘K)', lang)}
          title={bi('搜索 (⌘K)', 'Search (⌘K)', lang)}
          className={`rok-titlebar-no-drag w-8 h-8 rounded-full hover:bg-[#1c1c1c0f] dark:hover:bg-white/10 flex items-center justify-center transition cursor-pointer ${
            filterOpen || sidebarFilter ? 'ring-1 ring-[var(--rok-blue-accent)]' : ''
          }`}
        >
          <Search className="w-4 h-4 text-[var(--rok-text-secondary)]" />
        </button>

        <div ref={newMenuContainerRef} className="relative">
          <button
            type="button"
            data-testid="sidebar-new-btn"
            onClick={() => setNewMenuOpen((o) => !o)}
            aria-label={bi('新建', 'New', lang)}
            aria-expanded={newMenuOpen}
            className="rok-titlebar-no-drag w-8 h-8 rounded-full hover:bg-[#1c1c1c0f] dark:hover:bg-white/10 flex items-center justify-center transition cursor-pointer"
          >
            <Plus className="w-4 h-4 text-[var(--rok-text-secondary)]" />
          </button>

          {!isCompact && newMenuOpen && (
            <div
              data-testid="sidebar-new-dropdown"
              style={{ '--rok-pop-origin': '100% 0%' } as React.CSSProperties}
              className="rok-titlebar-no-drag rok-spring-pop origin-top-right absolute right-0 top-10 w-48 bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] rounded-[16px] shadow-[var(--rok-shadow-popover)] py-1.5 z-40 text-[13.5px]"
            >
              <button
                type="button"
                data-testid="sidebar-new-bot-btn"
                onClick={() => {
                  setNewMenuOpen(false);
                  setNewBotOpen(true);
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--rok-bg-surface-2)] text-left cursor-pointer"
              >
                <Bot className="w-4 h-4 text-[var(--rok-text-secondary)]" />
                <span className="font-medium">{bi('新建 Bot', 'New Bot', lang)}</span>
              </button>
              <button
                type="button"
                data-testid="sidebar-new-group-btn"
                onClick={() => {
                  setNewMenuOpen(false);
                  setNewGroupOpen(true);
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--rok-bg-surface-2)] text-left cursor-pointer"
              >
                <Users className="w-4 h-4 text-[var(--rok-text-secondary)]" />
                <span className="font-medium">{bi('新建群组', 'New Group', lang)}</span>
              </button>
              <div className="my-1 border-t border-[var(--rok-border-subtle)]" />
              <button
                type="button"
                data-testid="sidebar-new-section-btn"
                onClick={() => {
                  setNewMenuOpen(false);
                  openNewSectionModal();
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--rok-bg-surface-2)] text-left cursor-pointer"
              >
                <ListPlus className="w-4 h-4 text-[var(--rok-text-secondary)]" />
                <span className="font-medium">{bi('新建分组', 'New Section', lang)}</span>
              </button>
              <button
                type="button"
                data-testid="sidebar-tasks-hub-btn"
                onClick={() => {
                  setNewMenuOpen(false);
                  setTasksHubOpen(true);
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--rok-bg-surface-2)] text-left cursor-pointer"
              >
                <ListChecks className="w-4 h-4 text-[var(--rok-text-secondary)]" />
                <span className="font-medium">{bi('任务与线程中心', 'Tasks & Threads', lang)}</span>
              </button>
            </div>
          )}
        </div>
        </div>
      </div>

      {/* Inline filter bar (collapsible or visible when active) */}
      {(filterOpen || sidebarFilter) && (
        <div className="px-3 pb-2">
          <div className="flex items-center gap-2 h-8 px-3 rounded-full bg-[var(--rok-bg-card)] border border-[var(--rok-border)]">
            <Search className="w-3.5 h-3.5 text-[var(--rok-text-muted)] shrink-0" />
            <input
              type="search"
              data-testid="sidebar-search-input"
              value={sidebarFilter}
              onChange={(e) => setSidebarFilter(e.target.value)}
              placeholder={bi('筛选对话…', 'Filter chats…', lang)}
              className="flex-1 min-w-0 bg-transparent text-[13px] outline-none placeholder:text-[var(--rok-text-muted)]"
            />
            <button
              type="button"
              data-testid="sidebar-global-search-btn"
              onClick={() => setSearchOpen(true)}
              className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-secondary)] hover:text-[var(--rok-text-primary)] cursor-pointer"
            >
              {bi('全文', 'All', lang)}
            </button>
          </div>
        </div>
      )}

      {/* Offline / needsModel banners */}
      {(offline || snapshotStale) && (
        <div
          data-testid="sidebar-offline-banner"
          className="mx-3 mb-2 px-3 py-1.5 rounded-[12px] bg-[var(--rok-warning)]/12 border border-[var(--rok-warning)]/30 text-[12px] flex items-center justify-between"
        >
          <span className="text-[var(--rok-warning)] font-medium">
            {bi('未连接到 Host', 'Not connected to Host', lang)}
          </span>
          <button
            type="button"
            onClick={() => void loadAgents()}
            className="text-[12px] font-semibold underline text-[var(--rok-text-primary)] cursor-pointer"
          >
            {bi('重试', 'Retry', lang)}
          </button>
        </div>
      )}

      {needsModel && (
        <div
          data-testid="sidebar-needs-model-banner"
          className="mx-3 mb-2 px-3 py-2 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border)] flex items-center justify-between gap-2"
        >
          <span className="text-[12px] font-medium text-[var(--rok-text-primary)]">
            {bi('尚未配置模型', 'Model not configured', lang)}
          </span>
          <button
            type="button"
            onClick={() => openSettings('models')}
            className="px-2.5 py-1 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-[11px] font-semibold cursor-pointer"
          >
            {bi('去配置', 'Configure', lang)}
          </button>
        </div>
      )}

      {/* Sidebar list: standalone top PinnedTileGrid + 4-status grouping ('lastMessage') OR BOT 分组 ('official') */}
      <div ref={sidebarListRef} className="flex-1 overflow-y-auto rok-no-scrollbar px-2 pb-20 sm:pb-2">
        {totalVisible === 0 && (isGrouped || sidebarSections.length === 0 || Boolean(sidebarFilter)) ? (
          <div
            data-testid="sidebar-empty"
            className="flex flex-col items-center justify-center text-center py-14 px-5"
          >
            <RokBotLivingLogo state="idle" size={52} className="mb-3 opacity-85" />
            <p className="text-[14.5px] font-medium text-[var(--rok-text-secondary)] mb-3">
              {sidebarFilter
                ? bi('没有匹配的会话', 'No matching chats', lang)
                : bi('还没有 Bot', 'No Bots yet', lang)}
            </p>
            {!sidebarFilter && (
              <button
                type="button"
                onClick={() => setNewBotOpen(true)}
                className="h-9 px-5 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-[13px] font-semibold cursor-pointer"
              >
                {bi('新建 Bot', 'New Bot', lang)}
              </button>
            )}
          </div>
        ) : (
          <>
            {pinnedAgents.length > 0 && (
              <section
                data-testid="sidebar-section-pinned"
                onDragOver={(e) => {
                  e.preventDefault();
                  setPinnedDropOver(true);
                }}
                onDragLeave={() => setPinnedDropOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setPinnedDropOver(false);
                  const id = e.dataTransfer?.getData('text/plain');
                  if (id && !pinnedIds.includes(id)) {
                    void togglePin(id);
                  }
                }}
                className={`mb-1 pt-1 rounded-[14px] transition-colors ${
                  pinnedDropOver ? 'bg-[#1c1c1c0a] dark:bg-white/6' : ''
                }`}
              >
                <div
                  data-testid="sidebar-pinned-grid"
                  data-cols={Math.min(4, Math.max(1, pinnedAgents.length))}
                  style={{
                    gridTemplateColumns: `repeat(${Math.min(4, Math.max(1, pinnedAgents.length))}, minmax(0, 104px))`,
                  }}
                  className="grid justify-center gap-2 px-1 pb-2"
                >
                  {pinnedAgents.map(renderPinnedTile)}
                </div>
              </section>
            )}

            {isGrouped ? (
              <>
                {(['pending', 'running', 'unread', 'read'] as RosterGroupKey[]).map((groupKey) => {
                  const items = grouped[groupKey].filter((a) => !pinnedIdSet.has(a.id));
                  if (items.length === 0) return null;
                  const isPendingDropZone = groupKey === 'pending';
                  const collapsed = collapsedSections[groupKey];
                  const label = bi(GROUP_TITLES[groupKey].zh, GROUP_TITLES[groupKey].en, lang);

                  return (
                    <section
                      key={groupKey}
                      data-testid={`sidebar-group-${groupKey}`}
                      onDragOver={
                        isPendingDropZone
                          ? (e) => {
                              e.preventDefault();
                              setPendingDropOver(true);
                            }
                          : undefined
                      }
                      onDragLeave={isPendingDropZone ? () => setPendingDropOver(false) : undefined}
                      onDrop={
                        isPendingDropZone
                          ? (e) => {
                              e.preventDefault();
                              setPendingDropOver(false);
                              const droppedId = e.dataTransfer?.getData('text/plain');
                              if (droppedId) {
                                void api
                                  .setAgentUnread(droppedId, true)
                                  .then(() => loadAgents())
                                  .catch(() => undefined);
                              }
                            }
                          : undefined
                      }
                      className={`mb-1 rounded-[12px] transition-colors ${
                        isPendingDropZone && pendingDropOver ? 'bg-[#1c1c1c0a] dark:bg-white/6' : ''
                      }`}
                    >
                      <button
                        type="button"
                        data-testid={`sidebar-group-toggle-${groupKey}`}
                        aria-expanded={!collapsed}
                        title={label}
                        onClick={() => toggleSection(groupKey)}
                        className="w-full min-w-0 flex items-center gap-1.5 px-2.5 pt-2.5 pb-1 text-left text-[12px] font-medium text-[#8e8e93] hover:text-[var(--rok-text-primary)] cursor-pointer"
                      >
                        <span className="truncate whitespace-nowrap min-w-0">
                          {label}
                          {collapsed && items.length > 0 ? ` · ${items.length}` : ''}
                        </span>
                        {items.length > 0 && (
                          <ChevronDown
                            className={`w-3.5 h-3.5 shrink-0 transition-transform duration-200 ${
                              collapsed ? '-rotate-90' : ''
                            }`}
                          />
                        )}
                      </button>

                      <SidebarCollapsible open={!collapsed}>
                        <div className="space-y-0.5">
                          {items.length > 0 ? (
                            items.map((agent) => renderAgentRow(agent, groupKey))
                          ) : (
                            <div
                              data-testid="sidebar-pending-drop-hint"
                              className={`mx-1 px-2.5 py-2 rounded-[12px] text-[12.5px] text-[#8e8e93] transition ${
                                pendingDropOver ? 'bg-[#1c1c1c10] text-[var(--rok-text-primary)]' : ''
                              }`}
                            >
                              {bi('将 Bot 拖到这里', 'Drag a Bot here', lang)}
                            </div>
                          )}
                        </div>
                      </SidebarCollapsible>
                    </section>
                  );
                })}
              </>
            ) : (
              <div data-testid="sidebar-official-groups" className="space-y-1 pt-0.5">

            {/* Custom Bot Sections from hostSettings.sidebarSections */}
            {officialSections.custom.map(({ section, items }, secIndex) => {
              if (sidebarFilter && items.length === 0) return null;
              const hostCollapsed =
                Boolean(section.collapsed) ||
                Boolean(hostSettings.collapsedSectionIds?.includes(section.id));
              const secCollapsed = collapsedSections.custom?.[section.id] ?? hostCollapsed;
              const secLabel = section.name || section.title || bi('未命名分组', 'Untitled', lang);
              const isEditing = editingSectionId === section.id;
              const isMenuOpen = sectionMenuId === section.id;
              const isFirst = secIndex === 0;
              const isLast = secIndex === officialSections.custom.length - 1;

              return (
                <section
                  key={section.id}
                  data-testid={`sidebar-section-${section.id}`}
                  onDragOver={(e) => {
                    if (!draggingSectionId || draggingSectionId === section.id) return;
                    const types = e.dataTransfer?.types ? Array.from(e.dataTransfer.types) : [];
                    if (!types.includes('application/x-rok-section')) return;
                    e.preventDefault();
                    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
                    const rect = e.currentTarget.getBoundingClientRect();
                    const pos: 'before' | 'after' = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                    setSectionDropHint((cur) => (cur && cur.id === section.id && cur.pos === pos ? cur : { id: section.id, pos }));
                  }}
                  onDragLeave={(e) => {
                    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                    setSectionDropHint((cur) => (cur && cur.id === section.id ? null : cur));
                  }}
                  onDrop={(e) => {
                    const draggedId = e.dataTransfer?.getData('application/x-rok-section');
                    if (!draggedId) return;
                    e.preventDefault();
                    const rect = e.currentTarget.getBoundingClientRect();
                    const fallbackPos: 'before' | 'after' = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                    const pos = sectionDropHint && sectionDropHint.id === section.id ? sectionDropHint.pos : fallbackPos;
                    void handleDropSection(draggedId, section.id, pos);
                  }}
                  className={`mb-1 relative transition-colors rounded-[10px] ${
                    draggingSectionId === section.id ? 'opacity-50' : ''
                  } ${
                    sectionDropHint && sectionDropHint.id === section.id
                      ? sectionDropHint.pos === 'before'
                        ? 'before:content-[""] before:absolute before:left-2 before:right-2 before:top-0 before:h-[2px] before:rounded-full before:bg-[var(--rok-blue-accent)]'
                        : 'after:content-[""] after:absolute after:left-2 after:right-2 after:bottom-0 after:h-[2px] after:rounded-full after:bg-[var(--rok-blue-accent)]'
                      : ''
                  }`}
                >
                  <div
                    data-testid={`sidebar-section-header-${section.id}`}
                    draggable={!isEditing}
                    onDragStart={(e) => {
                      if (isEditing) return;
                      e.dataTransfer?.setData('application/x-rok-section', section.id);
                      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
                      setDraggingSectionId(section.id);
                      setSectionMenuId(null);
                    }}
                    onDragEnd={() => {
                      setDraggingSectionId(null);
                      setSectionDropHint(null);
                    }}
                    className="group/sec relative flex items-center justify-between gap-1 px-2.5 pt-2 pb-1 min-w-0"
                  >
                    {isEditing ? (
                      <form
                        className="flex-1 flex items-center gap-1 min-w-0"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleRenameSection(section.id);
                        }}
                      >
                        <input
                          type="text"
                          data-testid={`sidebar-section-rename-input-${section.id}`}
                          maxLength={MAX_SECTION_TITLE_LEN}
                          value={editingSectionName}
                          onChange={(e) => setEditingSectionName(e.target.value.slice(0, MAX_SECTION_TITLE_LEN))}
                          onKeyDown={(e) => {
                            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                            if (e.key === 'Escape') setEditingSectionId(null);
                          }}
                          autoFocus
                          className="flex-1 min-w-0 h-6 px-2 rounded-md bg-[var(--rok-bg-card)] border border-[var(--rok-blue-accent)] text-[12px] text-[var(--rok-text-primary)] outline-none"
                        />
                        <button
                          type="submit"
                          aria-label={bi('保存', 'Save', lang)}
                          className="w-5 h-5 rounded hover:bg-[var(--rok-bg-surface-2)] flex items-center justify-center text-[var(--rok-blue-accent)] cursor-pointer shrink-0"
                        >
                          <Check className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingSectionId(null)}
                          aria-label={bi('取消', 'Cancel', lang)}
                          className="w-5 h-5 rounded hover:bg-[var(--rok-bg-surface-2)] flex items-center justify-center text-[var(--rok-text-muted)] cursor-pointer shrink-0"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </form>
                    ) : (
                      <>
                        <button
                          type="button"
                          data-testid={`sidebar-section-toggle-${section.id}`}
                          aria-expanded={!secCollapsed}
                          title={secLabel}
                          onClick={() => toggleCustomSection(section.id, secCollapsed)}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            setSectionMenuId((cur) => (cur === section.id ? null : section.id));
                          }}
                          className="flex-1 min-w-0 flex items-center gap-1.5 text-left text-[12px] font-semibold text-[#686D76] dark:text-[#9CA3AF] hover:text-[var(--rok-text-primary)] cursor-pointer"
                        >
                          <ChevronDown
                            className={`w-3.5 h-3.5 shrink-0 transition-transform duration-200 ${
                              secCollapsed ? '-rotate-90' : ''
                            }`}
                          />
                          <span className="truncate whitespace-nowrap min-w-0" title={secLabel}>
                            {secLabel}
                          </span>
                          <span
                            data-testid={`sidebar-section-count-${section.id}`}
                            className="text-[11px] font-mono px-1.5 py-0 rounded-full bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-muted)] shrink-0 whitespace-nowrap"
                          >
                            {items.length}
                          </span>
                        </button>
                        <div className="flex items-center gap-0.5 opacity-70 sm:opacity-0 sm:group-hover/sec:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
                          <button
                            type="button"
                            data-testid={`sidebar-section-rename-${section.id}`}
                            onClick={() => {
                              setSectionMenuId(null);
                              setEditingSectionId(section.id);
                              setEditingSectionName(secLabel.slice(0, MAX_SECTION_TITLE_LEN));
                            }}
                            title={bi('重命名分组', 'Rename section', lang)}
                            aria-label={bi('重命名分组', 'Rename section', lang)}
                            className="w-5 h-5 rounded hover:bg-[var(--rok-bg-surface-2)] flex items-center justify-center text-[var(--rok-text-muted)] hover:text-[var(--rok-text-primary)] cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            data-testid={`sidebar-section-more-${section.id}`}
                            onClick={() =>
                              setSectionMenuId((cur) => (cur === section.id ? null : section.id))
                            }
                            title={bi('更多分组操作', 'More section actions', lang)}
                            aria-label={bi('更多分组操作', 'More section actions', lang)}
                            className="w-5 h-5 rounded hover:bg-[var(--rok-bg-surface-2)] flex items-center justify-center text-[var(--rok-text-muted)] hover:text-[var(--rok-text-primary)] cursor-pointer"
                          >
                            <MoreHorizontal className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            data-testid={`sidebar-section-delete-${section.id}`}
                            onClick={() => void handleDeleteSection(section)}
                            title={bi('删除分组', 'Delete section', lang)}
                            aria-label={bi('删除分组', 'Delete section', lang)}
                            className="w-5 h-5 rounded hover:bg-[var(--rok-danger)]/10 flex items-center justify-center text-[var(--rok-text-muted)] hover:text-[var(--rok-danger)] cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </>
                    )}
                  {isMenuOpen && (
                    <div
                      ref={sectionMenuRef}
                      data-testid={`sidebar-section-menu-${section.id}`}
                      onMouseLeave={() => setSectionMenuId(null)}
                      className={`rok-popover-spring absolute right-2 z-30 w-44 bg-[var(--rok-bg-card)] border border-[var(--rok-border)] rounded-[12px] shadow-xl py-1 text-[12.5px] ${
                        sectionMenuPlacement[section.id] === 'up' ? 'bottom-full mb-1' : 'top-full mt-1'
                      }`}
                    >
                      <button
                        type="button"
                        data-testid={`sidebar-section-edit-bots-${section.id}`}
                        onClick={() => openEditSectionBots(section)}
                        className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--rok-bg-surface-2)] text-left cursor-pointer"
                      >
                        <ListChecks className="w-3.5 h-3.5 text-[var(--rok-text-secondary)]" />
                        <span>{bi('管理分组 Bot', 'Edit Bots in section', lang)}</span>
                      </button>
                      <button
                        type="button"
                        data-testid={`sidebar-section-move-up-${section.id}`}
                        disabled={isFirst}
                        onClick={() => void handleMoveSection(section.id, 'up')}
                        className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--rok-bg-surface-2)] text-left cursor-pointer disabled:opacity-40 disabled:cursor-default"
                      >
                        <ArrowUp className="w-3.5 h-3.5 text-[var(--rok-text-secondary)]" />
                        <span>{bi('上移分组', 'Move up', lang)}</span>
                      </button>
                      <button
                        type="button"
                        data-testid={`sidebar-section-move-down-${section.id}`}
                        disabled={isLast}
                        onClick={() => void handleMoveSection(section.id, 'down')}
                        className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--rok-bg-surface-2)] text-left cursor-pointer disabled:opacity-40 disabled:cursor-default"
                      >
                        <ArrowDown className="w-3.5 h-3.5 text-[var(--rok-text-secondary)]" />
                        <span>{bi('下移分组', 'Move down', lang)}</span>
                      </button>
                      <div className="my-1 border-t border-[var(--rok-border-subtle)]" />
                      <button
                        type="button"
                        onClick={() => {
                          setSectionMenuId(null);
                          setEditingSectionId(section.id);
                          setEditingSectionName(secLabel.slice(0, MAX_SECTION_TITLE_LEN));
                        }}
                        className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-[var(--rok-bg-surface-2)] text-left cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5 text-[var(--rok-text-secondary)]" />
                        <span>{bi('重命名分组', 'Rename section', lang)}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteSection(section)}
                        className="w-full px-3 py-1.5 flex items-center gap-2 text-[var(--rok-danger)] hover:bg-[var(--rok-danger)]/10 text-left cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{bi('删除分组', 'Delete section', lang)}</span>
                      </button>
                    </div>
                  )}
                  </div>

                  <SidebarCollapsible open={!secCollapsed}>
                    <div className="space-y-0.5">
                      {items.length > 0 ? (
                        items.map((agent) =>
                          renderAgentRow(agent, classifyAgentGroup(agent)),
                        )
                      ) : (
                        <button
                          type="button"
                          data-testid={`sidebar-section-empty-add-${section.id}`}
                          onClick={() => openEditSectionBots(section)}
                          className="w-full px-3 py-2 text-left text-[11.5px] text-[var(--rok-text-muted)] hover:text-[var(--rok-blue-accent)] hover:bg-[var(--rok-bg-surface-2)]/50 rounded-[10px] transition cursor-pointer"
                        >
                          {bi('+ 点击添加 Bot 到此分组', '+ Tap to add Bots to section', lang)}
                        </button>
                      )}
                    </div>
                  </SidebarCollapsible>
                </section>
              );
            })}

            {/* Other / Ungrouped Bots section */}
            {officialSections.others.length > 0 && (() => {
              const othersCollapsed = Boolean(collapsedSections.custom?.['__others__']);
              const hasTopSections =
                pinnedAgents.length > 0 || officialSections.custom.length > 0;
              const othersLabel = hasTopSections
                ? bi('其他 Bot', 'All Bots', lang)
                : bi('全部 Bot', 'All Bots', lang);
              return (
                <section data-testid="sidebar-section-others" className="mb-1">
                  <button
                    type="button"
                    data-testid="sidebar-section-toggle-others"
                    aria-expanded={!othersCollapsed}
                    title={othersLabel}
                    onClick={() => toggleCustomSection('__others__', othersCollapsed)}
                    className="w-full min-w-0 flex items-center justify-between gap-1.5 px-2.5 pt-2 pb-1 text-left text-[12px] font-semibold text-[var(--rok-text-muted)] hover:text-[var(--rok-text-primary)] cursor-pointer"
                  >
                    <span className="flex items-center gap-1.5 min-w-0">
                      <span className="truncate whitespace-nowrap min-w-0" title={othersLabel}>
                        {othersLabel}
                      </span>
                      <span className="text-[11px] font-mono px-1.5 py-0 rounded-full bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-muted)] shrink-0 whitespace-nowrap">
                        {officialSections.others.length}
                      </span>
                    </span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 shrink-0 transition-transform duration-200 ${
                        othersCollapsed ? '-rotate-90' : ''
                      }`}
                    />
                  </button>
                  <SidebarCollapsible open={!othersCollapsed}>
                    <div className="space-y-0.5">
                      {officialSections.others.map((agent) =>
                        renderAgentRow(agent, classifyAgentGroup(agent)),
                      )}
                    </div>
                  </SidebarCollapsible>
                </section>
              );
            })()}
              </div>
            )}
          </>
        )}
        {hiddenAgents.length > 0 && (
          <div className="px-2 pt-2">
            <button
              type="button"
              data-testid="sidebar-hidden-bots-btn"
              onClick={() => setHiddenDrawerOpen(true)}
              className="w-full h-8 px-2.5 rounded-[10px] flex items-center justify-between text-[12px] text-[var(--rok-text-secondary)] hover:bg-[#1c1c1c0a] dark:hover:bg-white/10 cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <EyeOff className="w-3.5 h-3.5" />
                <span>{bi('已隐藏 Bot', 'Hidden Bots', lang)}</span>
              </span>
              <span className="text-[11px] font-mono px-1.5 rounded-full bg-[var(--rok-bg-surface-2)]">
                {hiddenAgents.length}
              </span>
            </button>
          </div>
        )}
      </div>

      {multiSelectMode && (
        <div
          data-testid="sidebar-batch-bar"
          className="mx-2 mb-1.5 px-2.5 py-2 rounded-[12px] bg-[var(--rok-surface-elevated)] border border-[var(--rok-hairline-ring)] shadow-sm flex items-center justify-between gap-1.5 text-[12px] shrink-0"
        >
          <span className="font-semibold truncate">
            {bi(`已选 ${selectedBatchIds.length}`, `${selectedBatchIds.length} selected`, lang)}
          </span>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              data-testid="sidebar-batch-pin-btn"
              disabled={selectedBatchIds.length === 0 || batchBusy}
              onClick={() => void handleBatchPin()}
              className="h-7 px-2 rounded-[8px] bg-[var(--rok-bg-surface-2)] hover:bg-[var(--rok-border)] font-medium disabled:opacity-40 cursor-pointer"
            >
              {bi('置顶', 'Pin', lang)}
            </button>
            <button
              type="button"
              data-testid="sidebar-batch-hide-btn"
              disabled={selectedBatchIds.length === 0 || batchBusy}
              onClick={() => void handleBatchHide()}
              className="h-7 px-2 rounded-[8px] bg-[var(--rok-bg-surface-2)] hover:bg-[var(--rok-border)] font-medium disabled:opacity-40 cursor-pointer"
            >
              {bi('隐藏', 'Hide', lang)}
            </button>
            <button
              type="button"
              data-testid="sidebar-batch-delete-btn"
              disabled={selectedBatchIds.length === 0 || batchBusy}
              onClick={() => void handleBatchDelete()}
              className="h-7 px-2 rounded-[8px] bg-[var(--rok-danger)]/15 text-[var(--rok-danger)] font-medium disabled:opacity-40 cursor-pointer"
            >
              {bi('删除', 'Delete', lang)}
            </button>
            <button
              type="button"
              data-testid="sidebar-batch-cancel-btn"
              onClick={() => {
                setMultiSelectMode(false);
                setSelectedBatchIds([]);
              }}
              aria-label={bi('取消多选', 'Cancel multi-select', lang)}
              className="w-7 h-7 rounded-[8px] hover:bg-[var(--rok-bg-surface-2)] flex items-center justify-center cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      <SidebarFooter
        accountMenuOpen={accountMenuOpen}
        accounts={accounts}
        activeAccount={activeAccount}
        appUpdateNotice={appUpdateNotice}
        closeWorkbench={closeWorkbench}
        cuaStatus={cuaStatus}
        handleQuickSwitchAccount={handleQuickSwitchAccount}
        isAdmin={isAdmin}
        lang={lang}
        openConnectors={openConnectors}
        openSettings={openSettings}
        openWorkbenchTab={openWorkbenchTab}
        profile={profile}
        setAccountMenuOpen={setAccountMenuOpen}
        setAccountSwitcherOpen={setAccountSwitcherOpen}
        setChangelogOpen={setChangelogOpen}
        setRoute={setRoute}
        switchingAccountId={switchingAccountId}
        userInitial={userInitial}
        userName={userName}
        workbenchTabs={workbenchTabs}
        workspaceMode={workspaceMode}
      />
      <SidebarMenusAndModals
        agentMap={agentMap}
        agents={agents}
        bellMenu={bellMenu}
        closeContextMenu={closeContextMenu}
        confirmDeleteAgent={confirmDeleteAgent}
        contextMenuRef={contextMenuRef}
        deleteAgents={deleteAgents}
        editBotsAgentIds={editBotsAgentIds}
        editBotsSection={editBotsSection}
        handleCreateSection={handleCreateSection}
        handleRemoveAgentFromAllSections={handleRemoveAgentFromAllSections}
        handleSaveEditSectionBots={handleSaveEditSectionBots}
        handleToggleAgentInSection={handleToggleAgentInSection}
        hiddenAgents={hiddenAgents}
        hiddenDrawerOpen={hiddenDrawerOpen}
        isAgentMain={isAgentMain}
        isCompact={isCompact}
        lang={lang}
        loadAgents={loadAgents}
        markAllAgentsRead={markAllAgentsRead}
        menuAgent={menuAgent}
        menuClosing={menuClosing}
        menuPos={menuPos}
        moveGroupOpen={moveGroupOpen}
        newMenuOpen={newMenuOpen}
        newSectionAgentIds={newSectionAgentIds}
        newSectionInputRef={newSectionInputRef}
        newSectionName={newSectionName}
        newSectionOpen={newSectionOpen}
        openNewSectionModal={openNewSectionModal}
        pinnedIds={pinnedIds}
        pushToast={pushToast}
        refreshHostContext={refreshHostContext}
        savingSection={savingSection}
        selectAgent={selectAgent}
        setBellMenu={setBellMenu}
        setConfirmDeleteAgent={setConfirmDeleteAgent}
        setEditBotsAgentIds={setEditBotsAgentIds}
        setEditBotsSection={setEditBotsSection}
        setHiddenDrawerOpen={setHiddenDrawerOpen}
        setMoveGroupOpen={setMoveGroupOpen}
        setMultiSelectMode={setMultiSelectMode}
        setNewBotOpen={setNewBotOpen}
        setNewGroupOpen={setNewGroupOpen}
        setNewMenuOpen={setNewMenuOpen}
        setNewSectionAgentIds={setNewSectionAgentIds}
        setNewSectionName={setNewSectionName}
        setNewSectionOpen={setNewSectionOpen}
        setNotificationsOpen={setNotificationsOpen}
        setSelectedBatchIds={setSelectedBatchIds}
        sidebarSections={sidebarSections}
        togglePin={togglePin}
        unreadBotCount={unreadBotCount}
        unreadNotificationCount={unreadNotificationCount}
        upsertAgent={upsertAgent}
      />
    </aside>
  );
};
