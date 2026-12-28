import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Bell,
  Brain,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  Cpu,
  ExternalLink,
  FileText,
  FolderOpen,
  LineChart,
  Loader2,
  Monitor,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
  Wand2,
  Wrench,
  X,
} from 'lucide-react';
import { BOT_AVATAR_STYLES, type BotAvatarStyleId } from '@rokbot/design-tokens';
import type {
  AgentSummary,
  EffortLevel,
  ModelSummaryProfile,
  RouteFallback,
  UsageReportResponse,
  WorkflowSummary,
} from '@rokbot/protocol';
import { CANONICAL_SWATCH_LIST, PICKER_AVATAR_SHAPES, resolveAvatarShape } from '@/lib/avatar-shapes';
import { focusInputElement } from '@/lib/desktop-focus';
import {
  USAGE_COMPOSITION_COLORS,
  contextHealthColor,
  formatClockTime,
  formatCacheHitPct,
  formatCompactCount,
  formatDeltaPct,
  formatKindLabel,
  formatLatencyMs,
  formatSpeedTps,
  formatTokenShort,
  resolveRequestCacheHitRate,
  resolveRequestOutputTps,
  normalizeContextBreakdown,
  resolveContextCategoryStyle,
  usageSeriesColor,
} from '@/lib/usage-palette';
import {
  detailCacheKeys,
  fetchWithSwr,
  getBotDetailCacheValue,
  getDetailScrollTop,
  invalidateBotDetailCacheKey,
  setBotDetailCache,
  setDetailScrollTop,
} from '@/lib/bot-detail-cache';
import {
  ContextWindowVisualizer,
  TokenCompositionBar,
  UsageStackedTrendChart,
  type UsageBucketLike,
  type UsageTrendMode,
} from '@/components/usage/UsageCharts';
import { bi } from '@/lib/i18n';
import { useChatStore } from '@/stores/chat-store';
import { useRosterStore } from '@/stores/roster-store';
import { useSessionStore } from '@/stores/session-store';
import { useUiStore, type RightPanelTab } from '@/stores/ui-store';
import { api, getDesktopBridge, isMacDesktopFrameless, isWindowsDesktopOverlay, type ContextOverviewItem } from '@/transport';
import {
  RokBotLivingAvatar,
  resolveAvatarStyle,
} from '@/components/common/LivingAvatar';
import { Modal } from '@/components/common/Modal';
import { MarkdownContent } from '@/components/chat/MarkdownContent';
import { MarkdownDocumentEditor } from '@/components/common/MarkdownDocumentEditor';
import { RokBotSwitch } from '@/components/common/RokBotSwitch';
import { RokBotSelect } from '@/components/common/RokBotSelect';
import { HostModelPicker } from '@/components/common/HostModelPicker';
import { ModelBrandIcon, resolveProfileBrandKey, formatShortContext } from '@/components/common/model-brand-icons';
import { SegmentedTabs } from '@/components/common/SegmentedTabs';
import { AvatarPhotoCropperModal } from './AvatarPhotoCropperModal';
import { SkillsPanel } from './SkillsPanel';
import {
  BotToolsSubTab,
  ComputerSubTab,
  ContextSubTab,
  LibrarySubTab,
  RoutinesSubTab,
} from './BotDetailSubTabs';

import {
  FALLBACK_BOT_VOICES,
  BOT_VOICE_SPEED_OPTIONS,
  resolveBotVoiceProfile,
  CANONICAL_AVATAR_SWATCHES,
  resolveCanonicalStyle,
  fileToResizedPngBase64,
  type BotVoiceOption,
} from './panel/helpers';
import { BotModelRoutingSubView } from './panel/BotModelRoutingSubView';
import { BotUsageSubView } from './panel/BotUsageSubView';
import { BotContextInspectorSubView } from './panel/BotContextInspectorSubView';
import { BotDetailModals } from './panel/BotDetailModals';

export { FALLBACK_BOT_VOICES, BOT_VOICE_SPEED_OPTIONS, resolveBotVoiceProfile };
export type { BotVoiceOption };

export const BotDetailPanel: React.FC<{ isCompact?: boolean }> = ({ isCompact = false }) => {
  const lang = useSessionStore((s) => s.lang);
  const modelSummary = useSessionStore((s) => s.modelSummary);
  const loadModelSummary = useSessionStore((s) => s.loadModelSummary);
  const switchBotModelRoute = useSessionStore((s) => s.switchBotModelRoute);
  const agents = useRosterStore((s) => s.agents);
  const selectedAgentId = useRosterStore((s) => s.selectedAgentId);
  const loadAgents = useRosterStore((s) => s.loadAgents);
  const upsertAgent = useRosterStore((s) => s.upsertAgent);
  const deleteAgents = useRosterStore((s) => s.deleteAgents);

  const tab = useUiStore((s) => s.rightPanelTab);
  const setTab = useUiStore((s) => s.setRightPanelTab);
  const setRightPanelOpen = useUiStore((s) => s.setRightPanelOpen);
  const setMobileView = useUiStore((s) => s.setMobileView);
  const setVoiceCallAgentId = useUiStore((s) => s.setVoiceCallAgentId);
  const setNewGroupOpen = useUiStore((s) => s.setNewGroupOpen);
  const openFullUsage = useUiStore((s) => s.openFullUsage);
  const pushToast = useUiStore((s) => s.pushToast);

  const agent = agents.find((a) => a.id === selectedAgentId) ?? null;
  const agentId = agent?.id ?? null;
  const isGroup = Boolean(agent?.isGroup);
  const chatEntriesCount = useChatStore((s) =>
    agentId ? (s.entriesByAgent[agentId]?.length ?? 0) : 0,
  );
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const [localSubView, setLocalSubView] = useState<'model' | 'usage' | 'context' | 'persona' | null>(null);
  const [usageRange, setUsageRange] = useState<'today' | '7d' | '30d' | 'all'>('today');
  const [usageTrendMode, setUsageTrendMode] = useState<UsageTrendMode>('type');
  const [contextChartMode, setContextChartMode] = useState<'treemap' | 'grid'>('treemap');
  const [editOpen, setEditOpen] = useState(false);
  const editNameInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!editOpen) return;
    const raf = requestAnimationFrame(() => {
      focusInputElement(editNameInputRef.current, { moveCaretToEnd: true });
    });
    return () => cancelAnimationFrame(raf);
  }, [editOpen]);
  const [editName, setEditName] = useState('');
  const [editTitle, setEditTitle] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [instructionsOpen, setInstructionsOpen] = useState(false);
  const [instructionsDraft, setInstructionsDraft] = useState('');
  const [instructionsSaving, setInstructionsSaving] = useState(false);
  const [editVoiceId, setEditVoiceId] = useState('');
  const [editVoiceSpeed, setEditVoiceSpeed] = useState(1.0);
  const [voiceOptions, setVoiceOptions] = useState<BotVoiceOption[]>(FALLBACK_BOT_VOICES);

  const [avatarModalOpen, setAvatarModalOpen] = useState(false);
  const [studioTab, setStudioTab] = useState<'custom' | 'photo' | 'ai'>('custom');
  const [avatarPrompt, setAvatarPrompt] = useState('');
  const [avatarGenerating, setAvatarGenerating] = useState(false);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [generatedPreview, setGeneratedPreview] = useState<string | null>(null);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [cropInitialSrc, setCropInitialSrc] = useState<string | null>(null);
  const [cropperOpen, setCropperOpen] = useState(false);

  const [fallbackSummary, setFallbackSummary] = useState<{
    profiles: ModelSummaryProfile[];
    defaultProfileId: string;
    defaultEffort: EffortLevel;
    botRoutes: Record<string, { profileId: string; effort?: EffortLevel; fallbacks?: RouteFallback[] }>;
  } | null>(null);
  const [modelUpdating, setModelUpdating] = useState(false);
  const [memberAddOpen, setMemberAddOpen] = useState(false);

  const [contextDetail, setContextDetail] = useState<ContextOverviewItem | null>(() =>
    agentId && !isGroup
      ? (getBotDetailCacheValue<ContextOverviewItem | null>(detailCacheKeys.contextDetail(agentId)) ?? null)
      : null,
  );
  const [contextLoading, setContextLoading] = useState(false);
  const [compacting, setCompacting] = useState(false);
  const [slimming, setSlimming] = useState(false);
  const [busyWorkerId, setBusyWorkerId] = useState<string | null>(null);
  const [selectedWorkerId, setSelectedWorkerId] = useState<string | null>(null);
  const [compactMenuOpen, setCompactMenuOpen] = useState(false);
  const [usageReport, setUsageReport] = useState<UsageReportResponse | null>(() =>
    agentId && !isGroup
      ? (getBotDetailCacheValue<UsageReportResponse | null>(
          detailCacheKeys.usageReport(agentId, 'today'),
        ) ?? null)
      : null,
  );
  const [usageLoading, setUsageLoading] = useState(false);

  const [workflows, setWorkflows] = useState<WorkflowSummary[]>(() =>
    agentId ? (getBotDetailCacheValue<WorkflowSummary[]>(detailCacheKeys.workflows(agentId)) ?? []) : [],
  );
  const [proactiveCfg, setProactiveCfg] = useState<Record<string, unknown>>(() =>
    agentId
      ? (getBotDetailCacheValue<Record<string, unknown>>(detailCacheKeys.proactiveCfg(agentId)) ?? {})
      : {},
  );

  useEffect(() => {
    setLocalSubView(null);
    setMemberAddOpen(false);
    setSelectedWorkerId(null);
    setCompactMenuOpen(false);
    useUiStore.setState((s) => (s.rightPanelTab === 'computer' ? { rightPanelTab: 'detail' } : s));
  }, [selectedAgentId]);

  const agentName = agent?.name ?? '';
  const agentTitle = agent?.title ?? '';
  const agentDesc = agent?.description ?? '';
  const agentVoiceProfile = agent ? resolveBotVoiceProfile(agent) : null;
  const agentVoiceId = agentVoiceProfile?.voiceId ?? '';
  const agentVoiceSpeed = agentVoiceProfile?.voiceSpeed ?? 1;

  useEffect(() => {
    if (!agentId) return;
    setEditName(agentName);
    setEditTitle(agentTitle);
    setEditDesc(agentDesc);
    setEditVoiceId(agentVoiceId);
    setEditVoiceSpeed(agentVoiceSpeed);
  }, [agentId, agentName, agentTitle, agentDesc, agentVoiceId, agentVoiceSpeed]);

  useEffect(() => {
    if (!editOpen || !agentId || isGroup) return;
    const currentAgent = useRosterStore.getState().agents.find((a) => a.id === agentId);
    if (currentAgent) {
      const vp = resolveBotVoiceProfile(currentAgent);
      setEditVoiceId(vp.voiceId);
      setEditVoiceSpeed(vp.voiceSpeed);
    }
    let cancelled = false;
    void api
      .getVoiceOptions()
      .then((res) => {
        if (!cancelled && Array.isArray(res?.voices) && res.voices.length > 0) {
          setVoiceOptions(res.voices);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [editOpen, agentId, isGroup]);

  const loadContext = useCallback(
    (force = false, workerId?: string | null) => {
      if (!agentId || isGroup) {
        setContextDetail(null);
        setContextLoading(false);
        return;
      }
      const targetWorkerId = workerId === undefined ? selectedWorkerId : workerId;
      const key = detailCacheKeys.contextDetail(agentId);
      if (targetWorkerId) {
        setContextLoading(true);
        void api
          .getContextDetail(agentId, true, targetWorkerId)
          .then((res) => setContextDetail(res))
          .catch(() => undefined)
          .finally(() => setContextLoading(false));
        return;
      }
      const cached = getBotDetailCacheValue<ContextOverviewItem | null>(key);
      if (cached !== undefined) {
        setContextDetail(cached);
        setContextLoading(false);
      } else {
        setContextLoading(true);
      }
      void fetchWithSwr(key, () => api.getContextDetail(agentId, true), { force })
        .then((res) => setContextDetail(res))
        .catch(() => {
          if (cached === undefined) setContextDetail(null);
        })
        .finally(() => setContextLoading(false));
    },
    [agentId, isGroup, selectedWorkerId],
  );

  useEffect(() => {
    if (!agentId || isGroup) {
      setFallbackSummary(null);
      setContextDetail(null);
      return;
    }
    let cancelled = false;
    void loadModelSummary().then((summary) => {
      if (cancelled || summary) return;
      void api
        .getModelConfig()
        .then((res) => {
          if (cancelled) return;
          const providerMap = new Map(
            (res.config.providers ?? []).map((pr) => [pr.id, pr]),
          );
          const mappedProfiles: ModelSummaryProfile[] = (res.config.profiles ?? []).map((p) => {
            const prov = providerMap.get(p.providerId);
            return {
              id: p.id,
              name: p.name,
              providerId: p.providerId,
              providerName: prov?.name ?? p.providerId,
              model: p.model,
              authType: prov?.authType ?? 'api-key',
              ...(p.efforts ? { efforts: p.efforts } : {}),
              ...(p.contextWindowTokens !== undefined
                ? { contextWindowTokens: p.contextWindowTokens }
                : {}),
              ...(p.summaryThresholdTokens !== undefined
                ? { summaryThresholdTokens: p.summaryThresholdTokens }
                : {}),
            };
          });
          setFallbackSummary({
            profiles: mappedProfiles,
            defaultProfileId: res.config.defaultRoute?.profileId ?? '',
            defaultEffort: (res.config.defaultRoute?.effort ?? 'default') as EffortLevel,
            botRoutes: res.config.botRoutes ?? {},
          });
        })
        .catch(() => undefined);
    });
    loadContext(false);
    // Defer secondary tab cache warm-up so switching bots paints the transcript at 60fps first.
    const warmTimer = window.setTimeout(() => {
      if (cancelled) return;
      if (typeof api.getBotToolPermissions === 'function') {
        void fetchWithSwr(detailCacheKeys.toolPerms(agentId), () =>
          api.getBotToolPermissions(agentId),
        ).catch(() => undefined);
      }
      if (typeof api.listConnectors === 'function') {
        void fetchWithSwr(detailCacheKeys.connectors(), () => api.listConnectors()).catch(
          () => undefined,
        );
      }
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(warmTimer);
    };
  }, [agentId, isGroup, loadContext, loadModelSummary]);

  useEffect(() => {
    if (!agentId || isGroup) {
      setUsageReport(null);
      setUsageLoading(false);
      return;
    }
    const key = detailCacheKeys.usageReport(agentId, usageRange);
    const cached = getBotDetailCacheValue<UsageReportResponse | null>(key);
    if (cached !== undefined) {
      setUsageReport(cached);
      setUsageLoading(false);
    } else {
      setUsageLoading(true);
    }
    let cancelled = false;
    const usageTimer = window.setTimeout(() => {
      if (cancelled) return;
      void fetchWithSwr(key, () => api.getUsageReport({ range: usageRange, agent: agentId, limit: 200 }))
        .then((res) => {
          if (!cancelled) setUsageReport(res);
        })
        .catch(() => {
          if (!cancelled && cached === undefined) setUsageReport(null);
        })
        .finally(() => {
          if (!cancelled) setUsageLoading(false);
        });
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(usageTimer);
    };
  }, [agentId, isGroup, usageRange]);

  const liveRefreshRef = useRef<{
    agentId: string | null;
    wasRunning: boolean;
    lastActivityAtMs: number;
    entryCount: number;
  }>({ agentId: null, wasRunning: false, lastActivityAtMs: 0, entryCount: 0 });

  useEffect(() => {
    if (!agentId || isGroup) {
      liveRefreshRef.current = { agentId: null, wasRunning: false, lastActivityAtMs: 0, entryCount: 0 };
      return;
    }
    const isRunning = Boolean(agent?.isRunning);
    const lastActivity = Number(agent?.lastActivityAtMs ?? 0);
    const prev = liveRefreshRef.current;
    if (prev.agentId !== agentId) {
      liveRefreshRef.current = {
        agentId,
        wasRunning: isRunning,
        lastActivityAtMs: lastActivity,
        entryCount: chatEntriesCount,
      };
      return;
    }
    const finishedRun = prev.wasRunning && !isRunning;
    const advancedActivity = lastActivity > prev.lastActivityAtMs;
    const grewEntries = chatEntriesCount > prev.entryCount;
    liveRefreshRef.current = {
      agentId,
      wasRunning: isRunning,
      lastActivityAtMs: Math.max(prev.lastActivityAtMs, lastActivity),
      entryCount: Math.max(prev.entryCount, chatEntriesCount),
    };
    if (!finishedRun && !advancedActivity && !grewEntries) return;

    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      loadContext(true);
      const key = detailCacheKeys.usageReport(agentId, usageRange);
      void fetchWithSwr(
        key,
        () => api.getUsageReport({ range: usageRange, agent: agentId, limit: 200 }),
        { force: true },
      )
        .then((res) => {
          if (!cancelled) setUsageReport(res);
        })
        .catch(() => undefined);
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [agentId, isGroup, agent?.isRunning, agent?.lastActivityAtMs, chatEntriesCount, usageRange, loadContext]);

  useEffect(() => {
    if (!agentId) return;
    if (tab === 'skills') {
      const key = detailCacheKeys.workflows(agentId);
      const cached = getBotDetailCacheValue<WorkflowSummary[]>(key);
      if (cached !== undefined) setWorkflows(cached);
      void fetchWithSwr(key, () => api.getAgentWorkflows(agentId))
        .then(setWorkflows)
        .catch(() => {
          if (cached === undefined) setWorkflows([]);
        });
    } else if (tab === 'notifications') {
      const key = detailCacheKeys.proactiveCfg(agentId);
      const cached = getBotDetailCacheValue<Record<string, unknown>>(key);
      if (cached !== undefined) setProactiveCfg(cached);
      void fetchWithSwr(key, () =>
        api.getBotProactive(agentId).then((res) => {
          const cfg = (res as { config?: Record<string, unknown> }).config ?? res;
          return cfg && typeof cfg === 'object' ? (cfg as Record<string, unknown>) : {};
        }),
      )
        .then(setProactiveCfg)
        .catch(() => {
          if (cached === undefined) setProactiveCfg({});
        });
    }
  }, [agentId, tab]);

  const normalizedTab: RightPanelTab =
    tab === 'library'
      ? 'files'
      : tab === 'context'
        ? 'memory'
        : tab === 'browser' || tab === 'canvas'
          ? 'computer'
          : tab;
  const isSubTabActive = normalizedTab !== 'detail';
  const activeViewKey = isSubTabActive
    ? `tab:${normalizedTab}`
    : localSubView
      ? `sub:${localSubView}`
      : 'overview';

  useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    if (!el || !agentId) return;
    const saved = getDetailScrollTop(agentId, activeViewKey);
    el.scrollTop = saved;
    const raf = requestAnimationFrame(() => {
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = saved;
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [agentId, activeViewKey]);

  if (!agent) return null;

  const members = agent.isGroup
    ? agents.filter((a) => (agent.memberIds ?? []).includes(a.id))
    : [];

  const currentAvatarStyle = resolveCanonicalStyle(
    (agent as { avatarStyle?: string }).avatarStyle,
  );

  const currentAvatarShape = (agent as { avatarShape?: string }).avatarShape ?? 'blob';
  const currentAvatarColor =
    (agent as { avatarColor?: string }).avatarColor ?? CANONICAL_AVATAR_SWATCHES[8] ?? '#2563EB';
  const currentAvatarVersion = (agent as { avatarVersion?: string | number | null }).avatarVersion;
  const hasCustomAvatarImage = Boolean(
    agent.avatarUrl ||
      agent.avatarDataUrl ||
      (currentAvatarVersion != null &&
        String(currentAvatarVersion).trim() !== '' &&
        String(currentAvatarVersion).trim() !== '0'),
  );
  const avatarBusy = avatarUploading || avatarGenerating;

  const handleStyleChange = async (styleId: BotAvatarStyleId) => {
    // Optimistically update in roster store
    upsertAgent({ ...agent, avatarStyle: styleId } as typeof agent);
    try {
      const updated = await api.setAgentAvatarStyle(agent.id, styleId);
      upsertAgent({ ...updated, avatarStyle: styleId } as typeof agent);
      pushToast(bi('外观样式已更新', 'Appearance style updated', lang), 'success');
    } catch {
      // Keep local preview if older host endpoint is unavailable
    }
  };

  const handleShapeChange = async (shapeId: string) => {
    upsertAgent({ ...agent, avatarShape: shapeId } as typeof agent);
    try {
      const updated = await api.updateAgent(agent.id, { avatarShape: shapeId });
      upsertAgent({ ...updated, avatarShape: shapeId } as typeof agent);
      pushToast(bi('头像轮廓已更新', 'Avatar shape updated', lang), 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('更新失败', 'Update failed', lang), 'danger');
    }
  };

  const handleColorChange = async (colorHex: string) => {
    upsertAgent({ ...agent, avatarColor: colorHex } as typeof agent);
    try {
      const updated = await api.updateAgent(agent.id, { avatarColor: colorHex });
      upsertAgent({ ...updated, avatarColor: colorHex } as typeof agent);
      pushToast(bi('头像配色已更新', 'Avatar color updated', lang), 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('更新失败', 'Update failed', lang), 'danger');
    }
  };

  const resizeDataUrlToAvatarPng = (
    dataUrl: string,
    targetSize = 256,
  ): Promise<{ dataUrl: string; base64: string }> =>
    new Promise((resolve) => {
      const fallback = () => {
        const b64 = dataUrl.includes(',') ? (dataUrl.split(',')[1] ?? '') : dataUrl;
        resolve({ dataUrl, base64: b64 });
      };
      if (typeof Image === 'undefined' || typeof document === 'undefined') {
        fallback();
        return;
      }
      const img = new Image();
      let settled = false;
      const done = (res: { dataUrl: string; base64: string }) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(res);
      };
      const timer = setTimeout(() => {
        const b64 = dataUrl.includes(',') ? (dataUrl.split(',')[1] ?? '') : dataUrl;
        done({ dataUrl, base64: b64 });
      }, 1000);
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = targetSize;
          canvas.height = targetSize;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            const b64 = dataUrl.includes(',') ? (dataUrl.split(',')[1] ?? '') : dataUrl;
            done({ dataUrl, base64: b64 });
            return;
          }
          const side = Math.min(img.naturalWidth || targetSize, img.naturalHeight || targetSize);
          const sx = Math.max(0, Math.round(((img.naturalWidth || side) - side) / 2));
          const sy = Math.max(0, Math.round(((img.naturalHeight || side) - side) / 2));
          ctx.drawImage(img, sx, sy, side, side, 0, 0, targetSize, targetSize);
          const compressedUrl = canvas.toDataURL('image/png');
          const b64 = compressedUrl.split(',')[1] ?? '';
          done({ dataUrl: compressedUrl, base64: b64 });
        } catch {
          const b64 = dataUrl.includes(',') ? (dataUrl.split(',')[1] ?? '') : dataUrl;
          done({ dataUrl, base64: b64 });
        }
      };
      img.onerror = () => {
        const b64 = dataUrl.includes(',') ? (dataUrl.split(',')[1] ?? '') : dataUrl;
        done({ dataUrl, base64: b64 });
      };
      img.src = dataUrl;
    });

  const handleSaveCroppedAvatar = async (pngBase64: string) => {
    setAvatarUploading(true);
    const prevAgent = agent;
    const optimisticDataUrl = `data:image/png;base64,${pngBase64}`;
    const ver = String(Date.now());
    upsertAgent({
      ...agent,
      avatarDataUrl: optimisticDataUrl,
      avatarVersion: ver,
    } as typeof agent);
    try {
      const updated = await api.setAgentAvatarBytes(agent.id, pngBase64);
      upsertAgent({
        ...agent,
        ...updated,
        avatarDataUrl: updated.avatarDataUrl || optimisticDataUrl,
        avatarVersion: (updated as { avatarVersion?: string | number | null }).avatarVersion ?? ver,
      } as typeof agent);
      setGeneratedPreview(null);
      setCropperOpen(false);
      setCropFile(null);
      setCropInitialSrc(null);
      setAvatarModalOpen(false);
      pushToast(bi('头像已更新', 'Avatar updated', lang), 'success');
    } catch (err) {
      upsertAgent(prevAgent);
      pushToast(err instanceof Error ? err.message : bi('上传头像失败', 'Avatar upload failed', lang), 'danger');
    } finally {
      setAvatarUploading(false);
    }
  };

  const handleOpenPhotoCropper = (file: File) => {
    setCropFile(file);
    setCropInitialSrc(null);
    setCropperOpen(true);
  };

  const handleClearCustomAvatar = async () => {
    setAvatarUploading(true);
    try {
      const updated = await api.setAgentAvatarBytes(agent.id, '');
      upsertAgent({
        ...agent,
        ...updated,
        avatarUrl: null,
        avatarDataUrl: null,
      });
      setGeneratedPreview(null);
      pushToast(bi('已恢复默认灵动头像', 'Restored default living avatar', lang), 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('清除头像失败', 'Clear avatar failed', lang), 'danger');
    } finally {
      setAvatarUploading(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const voicePayload = !agent.isGroup
        ? {
            ...(editVoiceId ? { voiceId: editVoiceId } : {}),
            voiceSpeed: editVoiceSpeed,
          }
        : {};
      const updated = await api.updateAgent(agent.id, {
        name: editName.trim() || agent.name,
        title: editTitle.trim(),
        description: editDesc.trim(),
        ...voicePayload,
      });
      if (!agent.isGroup && (editVoiceId || editVoiceSpeed !== 1.0)) {
        await api
          .updateVoicePreference(agent.id, {
            ...(editVoiceId ? { voiceId: editVoiceId } : {}),
            speed: editVoiceSpeed,
          })
          .catch(() => undefined);
      }
      upsertAgent({
        ...updated,
        ...(!agent.isGroup
          ? {
              voiceId: editVoiceId || undefined,
              voiceSpeed: editVoiceSpeed,
              voice: { ...(editVoiceId ? { voiceId: editVoiceId } : {}), speed: editVoiceSpeed },
            }
          : {}),
      } as AgentSummary);
      setEditOpen(false);
      pushToast(bi('已保存', 'Saved', lang), 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Save failed', 'danger');
    }
  };

  const handleGenerateAvatar = async () => {
    if (!avatarPrompt.trim()) return;
    setAvatarGenerating(true);
    try {
      const res = await api.generateAvatar(avatarPrompt.trim(), undefined, agent.id);
      const b64 = res.imageBase64 ?? (res.dataUrl ? res.dataUrl.split(',')[1] : undefined);
      if (b64) {
        setGeneratedPreview(res.dataUrl ?? `data:image/png;base64,${b64}`);
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Avatar generation failed', 'danger');
    } finally {
      setAvatarGenerating(false);
    }
  };

  const handleApplyGeneratedAvatar = async () => {
    if (!generatedPreview || avatarUploading) return;
    setAvatarUploading(true);
    const prevAgent = agent;
    try {
      const resized = await resizeDataUrlToAvatarPng(generatedPreview, 256);
      const ver = String(Date.now());
      upsertAgent({
        ...agent,
        avatarDataUrl: resized.dataUrl,
        avatarVersion: ver,
      } as typeof agent);
      setGeneratedPreview(null);
      setAvatarModalOpen(false);
      const updated = await api.setAgentAvatarBytes(agent.id, resized.base64);
      upsertAgent({
        ...agent,
        ...updated,
        avatarDataUrl: updated.avatarDataUrl || resized.dataUrl,
        avatarVersion: (updated as { avatarVersion?: string | number | null }).avatarVersion ?? ver,
      } as typeof agent);
      pushToast(bi('AI 头像已应用', 'AI avatar applied', lang), 'success');
    } catch (err) {
      upsertAgent(prevAgent);
      pushToast(err instanceof Error ? err.message : 'Failed', 'danger');
    } finally {
      setAvatarUploading(false);
    }
  };

  const summaryProfiles: ModelSummaryProfile[] =
    modelSummary?.profiles ?? fallbackSummary?.profiles ?? [];
  const summaryDefaultProfileId =
    modelSummary?.defaultRoute?.profileId ?? fallbackSummary?.defaultProfileId ?? '';
  const summaryDefaultEffort: EffortLevel = (
    modelSummary?.defaultRoute?.effort ??
    fallbackSummary?.defaultEffort ??
    'default'
  ) as EffortLevel;
  const currentBotRoute =
    modelSummary?.botRoutes?.[agent.id] ?? fallbackSummary?.botRoutes?.[agent.id] ?? null;
  const botProfileId = currentBotRoute?.profileId ?? '';
  const botEffort: EffortLevel = (currentBotRoute?.effort ?? summaryDefaultEffort) as EffortLevel;
  const botFallbacks: RouteFallback[] = Array.isArray(currentBotRoute?.fallbacks)
    ? currentBotRoute.fallbacks
    : [];

  const activeProfile =
    summaryProfiles.find((p) => p.id === botProfileId) ??
    summaryProfiles.find((p) => p.id === summaryDefaultProfileId) ??
    null;

  const handleRouteChange = async (
    profileId: string,
    effortOverride?: EffortLevel,
    fallbacksOverride?: RouteFallback[],
  ) => {
    if (modelUpdating) return;
    setModelUpdating(true);
    try {
      const targetProf = profileId
        ? summaryProfiles.find((p) => p.id === profileId) ?? null
        : null;
      const nextEffort = effortOverride ?? botEffort;
      const compatibleEffort =
        targetProf?.efforts && targetProf.efforts.length > 0 && !targetProf.efforts.includes(nextEffort)
          ? 'default'
          : nextEffort;
      const nextFallbacks = profileId
        ? (fallbacksOverride ?? botFallbacks).slice(0, 12).map((fb, idx) => ({
            profileId: fb.profileId,
            effort: (fb.effort || 'default') as EffortLevel,
            order: idx,
          }))
        : undefined;
      const res = await switchBotModelRoute(agent.id, {
        profileId: profileId || null,
        ...(profileId ? { effort: compatibleEffort, fallbacks: nextFallbacks ?? [] } : {}),
      });
      if (fallbackSummary && !modelSummary) {
        setFallbackSummary((prev) => {
          if (!prev) return prev;
          const nextBotRoutes = { ...prev.botRoutes };
          if (res.route) {
            nextBotRoutes[agent.id] = res.route;
          } else if (!profileId) {
            delete nextBotRoutes[agent.id];
          } else {
            nextBotRoutes[agent.id] = {
              profileId,
              effort: compatibleEffort,
              fallbacks: nextFallbacks ?? [],
            };
          }
          return { ...prev, botRoutes: nextBotRoutes };
        });
      }
      const label = targetProf?.model || targetProf?.name || bi('默认路由', 'Default route', lang);
      pushToast(
        fallbacksOverride !== undefined
          ? bi('次选回退模型已更新', 'Fallback models updated', lang)
          : res.applied === 'next_turn'
            ? bi('模型路由已保存，下一轮生效', 'Model route saved — applied for next turn', lang)
            : bi(`模型已切换至 ${label}`, `Switched to ${label}`, lang),
        'success',
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Update failed', 'danger');
    } finally {
      setModelUpdating(false);
    }
  };

  const handleGroupMemberToggle = async (memberId: string) => {
    const current = agent.memberIds ?? [];
    const exists = current.includes(memberId);
    if (!exists && current.length >= 6) {
      pushToast(bi('群聊最多 6 个成员', 'Max 6 members', lang), 'warning');
      return;
    }
    const next = exists ? current.filter((x) => x !== memberId) : [...current, memberId];
    if (next.length === 0) {
      pushToast(bi('群聊至少需要保留 1 个成员', 'Group requires at least 1 member', lang), 'warning');
      return;
    }
    try {
      const res = await api.setGroupMembers(agent.id, next);
      const updated = (res && 'agent' in res ? res.agent : res) as AgentSummary;
      upsertAgent(updated ?? { ...agent, memberIds: next });
      pushToast(
        exists
          ? bi('已移除群成员', 'Removed group member', lang)
          : bi('已添加群成员', 'Added group member', lang),
        'success',
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Update failed', 'danger');
    }
  };

  const handleCompactContext = async (scope?: 'main' | 'workers' | 'all') => {
    setCompacting(true);
    setCompactMenuOpen(false);
    try {
      if (scope) {
        await api.compactContext(agent.id, true, scope, scope === 'all' ? true : undefined);
      } else {
        await api.compactContext(agent.id, true);
      }
      pushToast(
        scope === 'workers'
          ? bi('全部子线程已压缩', 'All workers compacted', lang)
          : scope === 'all'
            ? bi('主线程已压缩并清理空闲子线程', 'Main compacted and idle workers reset', lang)
            : bi('上下文已压缩', 'Context compacted', lang),
        'success',
      );
      if (scope === 'all') {
        setSelectedWorkerId(null);
      }
      invalidateBotDetailCacheKey(detailCacheKeys.contextDetail(agent.id));
      loadContext(true, scope === 'all' ? null : selectedWorkerId);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('压缩失败', 'Compact failed', lang), 'danger');
    } finally {
      setCompacting(false);
    }
  };

  const handleSlimContext = async () => {
    setSlimming(true);
    try {
      const res = await api.slimContext(agent.id);
      const saved = Number(res?.savedTokens ?? 0);
      const slimmed = Boolean(res?.slimmed);
      pushToast(
        slimmed
          ? bi(`已瘦身旧工具上下文（节省 ${formatTokenShort(saved)} tokens）`, `Slimmed tool history (saved ${formatTokenShort(saved)} tokens)`, lang)
          : bi('当前上下文已足够精简，无需拆分', 'Context is already slim', lang),
        'success',
      );
      invalidateBotDetailCacheKey(detailCacheKeys.contextDetail(agent.id));
      loadContext(true);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('瘦身失败', 'Slim failed', lang), 'danger');
    } finally {
      setSlimming(false);
    }
  };

  const handleCompactWorker = async (subagentId: string) => {
    setBusyWorkerId(subagentId);
    try {
      const res = await api.compactWorkerContext(agent.id, subagentId);
      pushToast(
        res?.compacted
          ? bi('子线程上下文已压缩', 'Worker context compacted', lang)
          : bi('子线程消息较短，无需压缩', 'Worker history is too short to compact', lang),
        'success',
      );
      invalidateBotDetailCacheKey(detailCacheKeys.contextDetail(agent.id));
      loadContext(true);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('子线程压缩失败', 'Worker compact failed', lang), 'danger');
    } finally {
      setBusyWorkerId(null);
    }
  };

  const handleResetWorker = async (subagentId: string) => {
    setBusyWorkerId(subagentId);
    try {
      await api.resetWorkerContext(agent.id, subagentId);
      pushToast(bi('子线程上下文已重置', 'Worker context reset', lang), 'success');
      invalidateBotDetailCacheKey(detailCacheKeys.contextDetail(agent.id));
      loadContext(true);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('重置失败', 'Reset failed', lang), 'danger');
    } finally {
      setBusyWorkerId(null);
    }
  };

  const activeSubTitle = isSubTabActive
    ? normalizedTab === 'files'
      ? bi('文件', 'Files', lang)
      : normalizedTab === 'skills'
        ? bi('技能', 'Skills', lang)
        : normalizedTab === 'memory'
          ? bi('记忆', 'Memory', lang)
          : normalizedTab === 'routines'
            ? bi('例行任务', 'Routines', lang)
            : normalizedTab === 'tools'
              ? bi('工具与权限', 'Tools & Permissions', lang)
              : normalizedTab === 'notifications'
                ? bi('通知', 'Notifications', lang)
                : bi('电脑', 'Computer', lang)
    : localSubView === 'model'
      ? bi('模型', 'Model', lang)
      : localSubView === 'usage'
        ? bi('用量', 'Usage', lang)
        : localSubView === 'context'
          ? bi('上下文窗口', 'Context Window', lang)
          : localSubView === 'persona'
            ? bi('简介与人设', 'Bio & Persona', lang)
            : null;

  const inSubView = Boolean(activeSubTitle);

  const handleHeaderBack = () => {
    if (inSubView) {
      setLocalSubView(null);
      setTab('detail');
      return;
    }
    if (isCompact) {
      setMobileView('chat');
    } else {
      setRightPanelOpen(false);
    }
  };

  const activeModelSummary = botProfileId
    ? activeProfile
      ? `${activeProfile.name} (${activeProfile.model})${activeProfile.authType === 'oauth' ? ' · OAuth' : ''}`
      : bi('自定义路由', 'Custom route', lang)
    : activeProfile
      ? `${bi('默认', 'Default', lang)} · ${activeProfile.name}${activeProfile.authType === 'oauth' ? ' · OAuth' : ''}`
      : bi('跟随默认路由', 'Follow default route', lang);

  const agentUsageItem = usageReport?.dimensions?.agent?.find((d) => d.key === agent.id);
  const usageTotalTokens =
    agentUsageItem?.total ??
    (usageReport?.filters?.agent === agent.id ? usageReport?.totals?.total ?? 0 : 0);
  const usageTotalRequests =
    agentUsageItem?.requests ??
    (usageReport?.filters?.agent === agent.id ? usageReport?.totals?.requests ?? 0 : 0);
  const usageInputTokens =
    (usageReport?.filters?.agent === agent.id ? usageReport?.totals?.input : agentUsageItem?.input) ?? 0;
  const usageOutputTokens =
    (usageReport?.filters?.agent === agent.id ? usageReport?.totals?.output : agentUsageItem?.output) ?? 0;
  const usageCachedTokens =
    (usageReport?.filters?.agent === agent.id ? usageReport?.totals?.cached : agentUsageItem?.cached) ?? 0;
  const usageReasoningTokens =
    (usageReport?.filters?.agent === agent.id ? usageReport?.totals?.reasoning : agentUsageItem?.reasoning) ?? 0;
  const usageSummaryText = usageLoading
    ? bi('加载中…', 'Loading…', lang)
    : usageTotalTokens > 0
      ? usageRange === 'today'
        ? bi(`今日 ${formatTokenShort(usageTotalTokens)} tokens · ${usageTotalRequests} 次`, `Today ${formatTokenShort(usageTotalTokens)} tok · ${usageTotalRequests} reqs`, lang)
        : `${formatTokenShort(usageTotalTokens)} tokens`
      : usageRange === 'today'
        ? bi('今日暂无用量', 'No usage today', lang)
        : bi('暂无用量', 'No usage yet', lang);

  const ctxUsed = contextDetail?.usedTokens ?? 0;
  const ctxTotal = Math.max(1, contextDetail?.contextWindowTokens ?? 128000);
  const ctxPct = contextDetail ? Math.min(100, Math.round((ctxUsed / ctxTotal) * 100)) : 0;

  const drillDownItems: Array<{
    id: Exclude<RightPanelTab, 'detail' | 'library' | 'context' | 'browser' | 'canvas'>;
    label: string;
    icon: React.ReactNode;
  }> = [
    ...(!agent.isGroup
      ? [
          {
            id: 'computer' as const,
            label: bi('电脑', 'Computer', lang),
            icon: <Monitor className="w-4 h-4 text-[var(--rok-text-secondary)]" />,
          },
        ]
      : []),
    { id: 'files', label: bi('文件', 'Files', lang), icon: <FolderOpen className="w-4 h-4 text-[var(--rok-text-secondary)]" /> },
    { id: 'skills', label: bi('技能', 'Skills', lang), icon: <Wand2 className="w-4 h-4 text-[var(--rok-text-secondary)]" /> },
    { id: 'memory', label: bi('记忆', 'Memory', lang), icon: <Brain className="w-4 h-4 text-[var(--rok-text-secondary)]" /> },
    { id: 'routines', label: bi('例行任务', 'Routines', lang), icon: <Clock className="w-4 h-4 text-[var(--rok-text-secondary)]" /> },
    { id: 'tools', label: bi('工具与权限', 'Tools & Permissions', lang), icon: <Wrench className="w-4 h-4 text-[var(--rok-text-secondary)]" /> },
    { id: 'notifications', label: bi('通知', 'Notifications', lang), icon: <Bell className="w-4 h-4 text-[var(--rok-text-secondary)]" /> },
  ];

  return (
    <aside
      data-testid="bot-detail-panel"
      className="h-full flex flex-col bg-[var(--rok-bg-chrome)] overflow-hidden"
    >
      {/* Top bar matching 48px chat header height */}
      <div
        className={`h-[48px] ${
          isCompact && isMacDesktopFrameless() ? 'pl-[78px]' : 'pl-3.5'
        } flex items-center justify-between shrink-0 ${
          getDesktopBridge() ? 'rok-titlebar-drag' : ''
        } ${isWindowsDesktopOverlay() ? 'pr-[148px]' : 'pr-3.5'}`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {(isCompact || inSubView) && (
            <button
              type="button"
              data-testid={inSubView ? 'detail-subview-back-btn' : 'detail-back-btn'}
              onClick={handleHeaderBack}
              className="w-7 h-7 rounded-full flex items-center justify-center text-[var(--rok-text-primary)] hover:bg-[var(--rok-bg-surface-2)] cursor-pointer transition shrink-0"
              aria-label={bi('返回', 'Back', lang)}
            >
              <ChevronLeft className="w-[18px] h-[18px]" />
            </button>
          )}
          <span className="font-semibold text-[14.5px] truncate">
            {activeSubTitle ??
              (agent.isGroup ? bi('群组详情', 'Group Detail', lang) : bi('Bot 详情', 'Bot Detail', lang))}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0 rok-titlebar-no-drag">
          {!isCompact && (
            <button
              type="button"
              data-testid="detail-close-btn"
              onClick={() => setRightPanelOpen(false)}
              className="w-7 h-7 rounded-full flex items-center justify-center text-[var(--rok-text-muted)] hover:text-[var(--rok-text-primary)] hover:bg-[var(--rok-bg-surface-2)] cursor-pointer transition"
              aria-label={bi('收起面板', 'Close panel', lang)}
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      <div
        ref={scrollContainerRef}
        onScroll={(e) => {
          setDetailScrollTop(agentId, activeViewKey, e.currentTarget.scrollTop);
        }}
        className="flex-1 overflow-y-auto rok-no-scrollbar px-4 pb-6 pt-1 space-y-4"
      >
        {!inSubView && (
          <>
            {/* Centered Hero: 80px Living Avatar (tap -> Avatar Studio) + Name + [✏️ 编辑] pill */}
            <div className="flex flex-col items-center text-center pt-1 pb-1">
              <button
                type="button"
                data-testid="detail-avatar-studio-btn"
                onClick={() => {
                  setStudioTab(agent.isGroup ? 'photo' : 'custom');
                  setAvatarModalOpen(true);
                }}
                aria-label={bi('更换头像', 'Change avatar', lang)}
                title={bi('点击更换头像', 'Click to edit avatar', lang)}
                className="relative group cursor-pointer rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--rok-accent)]"
              >
                <RokBotLivingAvatar
                  id={agent.id}
                  name={agent.name}
                  avatarStyle={currentAvatarStyle}
                  avatarShape={(agent as { avatarShape?: string }).avatarShape}
                  avatarColor={(agent as { avatarColor?: string }).avatarColor}
                  avatarUrl={agent.avatarUrl}
                  avatarDataUrl={agent.avatarDataUrl}
                  avatarVersion={currentAvatarVersion}
                  isGroup={agent.isGroup}
                  memberAgents={members}
                  size={80}
                />
                {avatarBusy && (
                  <span
                    data-testid="detail-avatar-loading"
                    className="absolute inset-0 rounded-full bg-black/45 flex items-center justify-center"
                  >
                    <Loader2 className="w-6 h-6 text-white animate-spin" />
                  </span>
                )}
                <span
                  data-testid="detail-avatar-camera-badge"
                  className="absolute -bottom-0.5 -right-0.5 w-6 h-6 rounded-full bg-[var(--rok-bg-card)] border border-[var(--rok-border)] shadow-xs flex items-center justify-center text-[var(--rok-text-primary)] opacity-90 group-hover:opacity-100 group-hover:scale-105 transition"
                >
                  <Camera className="w-3 h-3" />
                </span>
              </button>
              <h2 className="text-[20px] font-bold tracking-tight mt-2.5 text-[var(--rok-text-primary)]">
                {agent.name}
              </h2>
              {agent.title && (
                <p className="text-[12.5px] text-[var(--rok-text-secondary)] mt-0.5">{agent.title}</p>
              )}
              <button
                type="button"
                data-testid="detail-edit-btn"
                onClick={() => setEditOpen(true)}
                className="mt-2.5 h-8 px-3.5 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-card)] hover:bg-[var(--rok-bg-surface-2)] text-[12.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition"
              >
                <Pencil className="w-3 h-3" />
                <span>{bi('编辑', 'Edit', lang)}</span>
              </button>
            </div>

            {/* 2. 群成员 (n/6) */}
            <section className="space-y-1.5">
              <div className="px-0.5 flex items-center justify-between text-[12px] font-medium text-[var(--rok-text-muted)]">
                <span>{bi('群成员', 'Group Members', lang)}</span>
                <span className="tabular-nums">{agent.isGroup ? members.length : 0}/6</span>
              </div>
              <div className="rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] divide-y divide-[var(--rok-border-subtle)] overflow-hidden">
                {agent.isGroup && members.length > 0 && (
                  <div className="px-3.5 py-2.5 flex flex-wrap gap-1.5">
                    {members.map((m) => (
                      <div
                        key={m.id}
                        className="inline-flex items-center gap-1.5 pl-1 pr-2.5 py-1 rounded-full bg-[var(--rok-bg-surface-2)] text-[12.5px] font-medium"
                      >
                        <RokBotLivingAvatar
                          id={m.id}
                          name={m.name}
                          avatarStyle={(m as { avatarStyle?: string }).avatarStyle}
                          avatarShape={(m as { avatarShape?: string }).avatarShape}
                          avatarColor={(m as { avatarColor?: string }).avatarColor}
                          avatarUrl={m.avatarUrl}
                          avatarDataUrl={m.avatarDataUrl}
                          avatarVersion={(m as { avatarVersion?: string | number | null }).avatarVersion}
                          size={20}
                        />
                        <span className="truncate max-w-[110px]">{m.name}</span>
                      </div>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  data-testid="detail-add-member-btn"
                  onClick={() => {
                    if (agent.isGroup) {
                      setMemberAddOpen((o) => !o);
                    } else {
                      setNewGroupOpen(true);
                    }
                  }}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between text-[13.5px] font-medium text-[var(--rok-text-primary)] hover:bg-[var(--rok-bg-surface-2)]/50 cursor-pointer transition text-left"
                >
                  <span className="inline-flex items-center gap-2">
                    <Plus className="w-4 h-4 text-[var(--rok-text-secondary)]" />
                    <span>
                      {agent.isGroup && memberAddOpen
                        ? bi('完成管理', 'Done', lang)
                        : bi('添加 Bot', 'Add Bot', lang)}
                    </span>
                  </span>
                </button>

                {agent.isGroup && memberAddOpen && (
                  <div
                    data-testid="group-member-manager"
                    className="px-3.5 py-2.5 space-y-1.5 max-h-44 overflow-y-auto bg-[var(--rok-bg-surface-2)]/25"
                  >
                    {agents
                      .filter((a) => !a.isGroup)
                      .map((candidate) => {
                        const checked = (agent.memberIds ?? []).includes(candidate.id);
                        return (
                          <div
                            key={candidate.id}
                            className="flex items-center justify-between gap-2 text-[13px] py-1"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <RokBotLivingAvatar
                                id={candidate.id}
                                name={candidate.name}
                                avatarStyle={(candidate as { avatarStyle?: string }).avatarStyle}
                                avatarShape={(candidate as { avatarShape?: string }).avatarShape}
                                avatarColor={(candidate as { avatarColor?: string }).avatarColor}
                                avatarUrl={candidate.avatarUrl}
                                avatarDataUrl={candidate.avatarDataUrl}
                                avatarVersion={(candidate as { avatarVersion?: string | number | null }).avatarVersion}
                                size={24}
                              />
                              <span className="truncate">{candidate.name}</span>
                            </div>
                            <RokBotSwitch
                              size="sm"
                              testId={`group-member-toggle-${candidate.id}`}
                              checked={checked}
                              onChange={() => void handleGroupMemberToggle(candidate.id)}
                            />
                          </div>
                        );
                      })}
                  </div>
                )}
              </div>
            </section>

            {/* 3. 模型与状态 */}
            {!agent.isGroup && (
              <section className="space-y-1.5">
                <div className="px-0.5 text-[12px] font-medium text-[var(--rok-text-muted)]">
                  {bi('模型与状态', 'Model & Status', lang)}
                </div>
                <div className="rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] divide-y divide-[var(--rok-border-subtle)] overflow-hidden">
                  <button
                    type="button"
                    data-testid="detail-nav-model"
                    onClick={() => setLocalSubView('model')}
                    className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2.5 hover:bg-[var(--rok-bg-surface-2)]/50 cursor-pointer transition text-left"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Cpu className="w-4 h-4 text-[var(--rok-text-secondary)] shrink-0" />
                      <div className="min-w-0">
                        <div className="text-[11.5px] text-[var(--rok-text-muted)] leading-tight">
                          {bi('模型', 'Model', lang)}
                        </div>
                        <div className="text-[13.5px] font-medium text-[var(--rok-text-primary)] truncate mt-0.5">
                          {activeModelSummary}
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-[var(--rok-text-muted)] shrink-0" />
                  </button>

                  <button
                    type="button"
                    data-testid="detail-nav-usage"
                    onClick={() => setLocalSubView('usage')}
                    className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2.5 hover:bg-[var(--rok-bg-surface-2)]/50 cursor-pointer transition text-left"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <LineChart className="w-4 h-4 text-[var(--rok-text-secondary)] shrink-0" />
                      <div className="min-w-0">
                        <div className="text-[11.5px] text-[var(--rok-text-muted)] leading-tight">
                          {bi('用量', 'Usage', lang)}
                        </div>
                        <div className="text-[13.5px] font-medium text-[var(--rok-text-primary)] truncate mt-0.5">
                          {usageSummaryText}
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-[var(--rok-text-muted)] shrink-0" />
                  </button>
                </div>
              </section>
            )}

            {/* 4. 上下文窗口 (clickable -> detailed context inspector) + compact button */}
            {!agent.isGroup && (
              <section className="space-y-2">
                <div className="px-0.5 flex items-center justify-between text-[12px] font-medium text-[var(--rok-text-muted)]">
                  <span>{bi('上下文窗口', 'Context Window', lang)}</span>
                  <button
                    type="button"
                    data-testid="detail-compact-context-btn"
                    disabled={compacting}
                    onClick={() => void handleCompactContext()}
                    className="h-6 px-2.5 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-card)] text-[var(--rok-text-primary)] text-[11px] font-medium hover:bg-[var(--rok-bg-surface-2)] disabled:opacity-50 cursor-pointer transition"
                  >
                    {compacting
                      ? bi('压缩中…', 'Compacting…', lang)
                      : bi('压缩', 'Compact', lang)}
                  </button>
                </div>
                <button
                  type="button"
                  data-testid="detail-nav-context"
                  onClick={() => setLocalSubView('context')}
                  className="w-full rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] hover:bg-[var(--rok-bg-surface-2)]/50 p-3.5 space-y-2.5 text-left cursor-pointer transition"
                >
                  <div className="flex items-center justify-between gap-2 text-[12.5px]">
                    <span
                      className="text-[var(--rok-text-muted)] tabular-nums truncate"
                      title={contextDetail ? `${ctxUsed.toLocaleString()} / ${ctxTotal.toLocaleString()} tokens` : undefined}
                    >
                      {contextLoading ? (
                        bi('加载中…', 'Loading…', lang)
                      ) : contextDetail ? (
                        <>
                          <span className="font-semibold text-[var(--rok-text-primary)]">
                            {formatTokenShort(ctxUsed)}
                          </span>
                          <span>{` / ${formatTokenShort(ctxTotal)} tokens`}</span>
                        </>
                      ) : (
                        bi('未统计', 'Unavailable', lang)
                      )}
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono text-[12px] text-[var(--rok-text-muted)] shrink-0">
                      <span>{contextDetail ? `${ctxPct}%` : '—'}</span>
                      <ChevronRight className="w-4 h-4 text-[var(--rok-text-muted)]" />
                    </span>
                  </div>
                  <div
                    data-testid="detail-context-track"
                    className="h-2 rounded-full bg-[var(--rok-bg-surface-2)] overflow-hidden"
                  >
                    {(() => {
                      const entries = normalizeContextBreakdown(contextDetail?.breakdown);
                      const workerList = contextDetail?.workers ?? [];
                      const agg = contextDetail?.aggregate;
                      const maxWorkerPct =
                        agg?.maxWorkerUsagePercent ??
                        (workerList.length > 0 ? Math.max(...workerList.map((w) => w.usagePercent)) : 0);
                      const overallPct = Math.max(ctxPct, maxWorkerPct);
                      const usedTrackPct =
                        ctxUsed > 0 ? Math.min(100, Math.max(1, (ctxUsed / Math.max(1, ctxTotal)) * 100)) : 0;
                      if (usedTrackPct <= 0) return null;
                      return (
                        <div
                          data-testid="detail-context-fill"
                          className="h-full rounded-full overflow-hidden flex gap-[1px] transition-all"
                          style={{ width: `${usedTrackPct}%` }}
                        >
                          {entries.length > 0 ? (
                            entries.map(([k, v], idx) => (
                              <div
                                key={k}
                                className="h-full min-w-[2px]"
                                style={{
                                  flex: `${Math.max(1, Number(v))} 1 0%`,
                                  backgroundColor:
                                    overallPct >= 90 && ctxPct < 90
                                      ? contextHealthColor(overallPct)
                                      : resolveContextCategoryStyle(k, idx).solid,
                                }}
                              />
                            ))
                          ) : (
                            <div
                              className="w-full h-full rounded-full"
                              style={{ backgroundColor: contextHealthColor(overallPct) }}
                            />
                          )}
                        </div>
                      );
                    })()}
                  </div>
                  {(() => {
                    const workerList = contextDetail?.workers ?? [];
                    const workerCount = contextDetail?.aggregate?.workerCount ?? workerList.length;
                    const maxWorkerPct =
                      contextDetail?.aggregate?.maxWorkerUsagePercent ??
                      (workerList.length > 0 ? Math.max(...workerList.map((w) => w.usagePercent)) : 0);
                    if (workerCount > 0) {
                      return (
                        <div
                          data-testid="detail-context-worker-badge"
                          className="flex items-center justify-between gap-2 text-[11px]"
                        >
                          <span
                            className="font-medium tabular-nums"
                            style={{ color: contextHealthColor(maxWorkerPct) }}
                          >
                            {bi(
                              `+${workerCount} 子线程 · 最高 ${maxWorkerPct}%`,
                              `+${workerCount} workers · max ${maxWorkerPct}%`,
                              lang,
                            )}
                          </span>
                          <span className="text-[var(--rok-text-muted)] shrink-0">
                            {bi('点击查看构成', 'Tap for breakdown', lang)}
                          </span>
                        </div>
                      );
                    }
                    if (contextDetail?.compaction?.entryCount !== undefined) {
                      return (
                        <div className="text-[11px] text-[var(--rok-text-muted)]">
                          {bi(
                            `共 ${contextDetail.compaction.entryCount} 条会话记录 · 点击查看构成`,
                            `${contextDetail.compaction.entryCount} entries · Tap for breakdown`,
                            lang,
                          )}
                        </div>
                      );
                    }
                    return null;
                  })()}
                </button>
              </section>
            )}

            {/* 5. Sub-page Drill-Down List (includes 简介与人设 >, 电脑 >, Webhook >) */}
            <section className="space-y-1.5">
              <div className="px-0.5 text-[12px] font-medium text-[var(--rok-text-muted)]">
                {bi('能力与设置', 'Workspace & Settings', lang)}
              </div>
              <div className="rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] divide-y divide-[var(--rok-border-subtle)] overflow-hidden">
                <button
                  type="button"
                  data-testid="detail-nav-persona"
                  onClick={() => setLocalSubView('persona')}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-[13.5px] font-medium text-[var(--rok-text-primary)] hover:bg-[var(--rok-bg-surface-2)]/50 cursor-pointer transition text-left"
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <FileText className="w-4 h-4 text-[var(--rok-text-secondary)] shrink-0" />
                    <span className="min-w-0">
                      <span className="block">{bi('简介与人设', 'Bio & Persona', lang)}</span>
                      <span className="block text-[11.5px] font-normal text-[var(--rok-text-muted)] truncate max-w-[180px]">
                        {agent.description?.trim()
                          ? agent.description.replace(/[#*`>\-\n]+/g, ' ').trim().slice(0, 48)
                          : bi('未设置，点击编辑', 'Not set · tap to edit', lang)}
                      </span>
                    </span>
                  </span>
                  <ChevronRight className="w-4 h-4 text-[var(--rok-text-muted)] shrink-0" />
                </button>
                {drillDownItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`detail-tab-${item.id}`}
                    onClick={() => setTab(item.id)}
                    className="w-full px-3.5 py-2.5 flex items-center justify-between text-[13.5px] font-medium text-[var(--rok-text-primary)] hover:bg-[var(--rok-bg-surface-2)]/50 cursor-pointer transition text-left"
                  >
                    <span className="flex items-center gap-3">
                      {item.icon}
                      <span>{item.label}</span>
                    </span>
                    <ChevronRight className="w-4 h-4 text-[var(--rok-text-muted)] shrink-0" />
                  </button>
                ))}
              </div>
            </section>

            {/* 7. Footer Actions */}
            <section className="pt-1">
              <div className="rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] divide-y divide-[var(--rok-border-subtle)] overflow-hidden">
                <button
                  type="button"
                  data-testid="detail-duplicate-btn"
                  onClick={() =>
                    void api.duplicateAgent(agent.id).then(() => {
                      void loadAgents();
                      pushToast(bi('已复制 Bot', 'Bot duplicated', lang), 'success');
                    })
                  }
                  className="w-full px-3.5 py-2.5 flex items-center gap-3 text-[13.5px] font-medium hover:bg-[var(--rok-bg-surface-2)]/50 text-left cursor-pointer transition"
                >
                  <Copy className="w-4 h-4 text-[var(--rok-text-secondary)]" />
                  <span>{bi('复制 Bot', 'Duplicate', lang)}</span>
                </button>
                <button
                  type="button"
                  data-testid="detail-delete-btn"
                  onClick={() => void deleteAgents([agent.id])}
                  className="w-full px-3.5 py-2.5 flex items-center gap-3 text-[13.5px] font-medium text-[var(--rok-danger)] hover:bg-[var(--rok-danger)]/10 text-left cursor-pointer transition"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>{bi('删除', 'Delete', lang)}</span>
                </button>
              </div>
            </section>
          </>
        )}

        {/* Drill-down: Model Routing ONLY (no appearance picker) */}
        <BotModelRoutingSubView
        activeProfile={activeProfile}
        agent={agent}
        botEffort={botEffort}
        botFallbacks={botFallbacks}
        botProfileId={botProfileId}
        handleRouteChange={handleRouteChange}
        isSubTabActive={isSubTabActive}
        lang={lang}
        localSubView={localSubView}
        modelUpdating={modelUpdating}
        pushToast={pushToast}
        summaryDefaultProfileId={summaryDefaultProfileId}
        summaryProfiles={summaryProfiles}
        upsertAgent={upsertAgent}
      />

        {/* Drill-down: Per-Bot Detailed Usage (default Today, colorful charts, one-click full report) */}
        <BotUsageSubView
        agent={agent}
        isSubTabActive={isSubTabActive}
        lang={lang}
        localSubView={localSubView}
        openFullUsage={openFullUsage}
        setUsageRange={setUsageRange}
        setUsageTrendMode={setUsageTrendMode}
        usageCachedTokens={usageCachedTokens}
        usageInputTokens={usageInputTokens}
        usageLoading={usageLoading}
        usageOutputTokens={usageOutputTokens}
        usageRange={usageRange}
        usageReasoningTokens={usageReasoningTokens}
        usageReport={usageReport}
        usageTotalRequests={usageTotalRequests}
        usageTotalTokens={usageTotalTokens}
        usageTrendMode={usageTrendMode}
      />

        {/* Drill-down: Detailed Context Window Inspector (Magpie colorful Treemap / Grid) */}
        <BotContextInspectorSubView
        activeProfile={activeProfile}
        busyWorkerId={busyWorkerId}
        chatEntriesCount={chatEntriesCount}
        compactMenuOpen={compactMenuOpen}
        compacting={compacting}
        contextChartMode={contextChartMode}
        contextDetail={contextDetail}
        contextLoading={contextLoading}
        ctxPct={ctxPct}
        ctxTotal={ctxTotal}
        ctxUsed={ctxUsed}
        handleCompactContext={handleCompactContext}
        handleCompactWorker={handleCompactWorker}
        handleResetWorker={handleResetWorker}
        handleSlimContext={handleSlimContext}
        isSubTabActive={isSubTabActive}
        lang={lang}
        loadContext={loadContext}
        localSubView={localSubView}
        selectedWorkerId={selectedWorkerId}
        setCompactMenuOpen={setCompactMenuOpen}
        setContextChartMode={setContextChartMode}
        setSelectedWorkerId={setSelectedWorkerId}
        slimming={slimming}
      />
        {!isSubTabActive && localSubView === 'persona' && (
          <div data-testid="detail-persona-subview" className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-medium text-[var(--rok-text-muted)]">
                {bi('完整简介与指令', 'Full Bio & Instructions', lang)}
              </span>
              <button
                type="button"
                data-testid="detail-instructions-edit-btn"
                onClick={() => {
                  setInstructionsDraft(agent.description ?? '');
                  setInstructionsOpen(true);
                }}
                className="h-7 px-3 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-card)] hover:bg-[var(--rok-bg-surface-2)] text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer transition"
              >
                <Pencil className="w-3 h-3" />
                <span>{bi('编辑', 'Edit', lang)}</span>
              </button>
            </div>
            <div className="rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] p-3.5 text-[13px] leading-relaxed">
              {agent.description?.trim() ? (
                <MarkdownContent content={agent.description} />
              ) : (
                <p className="text-[var(--rok-text-muted)]">
                  {bi('还没有设置简介与人设，点击右上角「编辑」使用 Markdown 编写。', 'No bio or persona set yet. Tap Edit to write instructions in Markdown.', lang)}
                </p>
              )}
            </div>
          </div>
        )}

        {normalizedTab === 'files' && <LibrarySubTab agentId={agent.id} />}

        {normalizedTab === 'tools' && <BotToolsSubTab agentId={agent.id} />}

        {normalizedTab === 'skills' && (
          <div data-testid="detail-skills-tab" className="space-y-4">
            <SkillsPanel agentId={agent.id} />

            <div className="pt-3 border-t border-[var(--rok-border-subtle)] space-y-2">
              <h3 className="text-[12px] font-medium text-[var(--rok-text-muted)]">
                {bi('已绑定工作流', 'Bound Workflows', lang)}
              </h3>
              {workflows.length === 0 ? (
                <div className="p-3 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] text-xs text-[var(--rok-text-muted)]">
                  {bi('暂无已绑定工作流', 'No workflows bound yet', lang)}
                </div>
              ) : (
                <div className="space-y-2">
                  {workflows.map((w) => (
                    <div
                      key={w.id}
                      className="p-3 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] flex items-center justify-between text-[13.5px]"
                    >
                      <span className="font-medium truncate">{w.name}</span>
                      {w.publishedByCurrentUser && (
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-secondary)]">
                          {bi('已发布', 'Published', lang)}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {normalizedTab === 'routines' && <RoutinesSubTab agentId={agent.id} />}

        {normalizedTab === 'notifications' && (
          <div data-testid="detail-notifications-tab" className="space-y-3.5">
            <div className="p-3.5 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[13.5px] font-semibold text-[var(--rok-text-primary)]">
                  {bi('推送更新通知', 'Notify on updates', lang)}
                </div>
                <div className="text-[11.5px] text-[var(--rok-text-muted)] mt-0.5">
                  {bi('该 Bot 完成回复或需要确认时发送通知', 'Alert when this Bot replies or needs input', lang)}
                </div>
              </div>
              <RokBotSwitch
                checked={agent.notifyOnUpdatesEnabled}
                onChange={(checked) =>
                  void api.setAgentNotifyOnUpdates(agent.id, checked).then(() => loadAgents())
                }
              />
            </div>

            <div className="p-3.5 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[13.5px] font-semibold text-[var(--rok-text-primary)]">
                    {bi('主动互动模式', 'Proactive outreach', lang)}
                  </div>
                  <div className="text-[11.5px] text-[var(--rok-text-muted)] mt-0.5">
                    {bi('控制此 Bot 是否会主动跟进或汇报', 'Control whether this Bot checks in proactively', lang)}
                  </div>
                </div>
                <RokBotSwitch
                  checked={Boolean(proactiveCfg.enabled)}
                  onChange={(checked) =>
                    void api
                      .updateBotProactive(agent.id, { ...proactiveCfg, enabled: checked })
                      .then((res) => {
                        const cfg = (res as { config?: Record<string, unknown> }).config ?? res;
                        setProactiveCfg(cfg && typeof cfg === 'object' ? cfg : { ...proactiveCfg, enabled: checked });
                      })
                      .catch(() => setProactiveCfg({ ...proactiveCfg, enabled: checked }))
                  }
                />
              </div>

              <div className="flex flex-wrap gap-1 p-1 rounded-[12px] bg-[var(--rok-bg-surface-2)]">
                {(
                  [
                    { id: 'inherit', zh: '跟随全局', en: 'Inherit' },
                    { id: 'full', zh: '全量', en: 'Full' },
                    { id: 'task_only', zh: '仅任务', en: 'Tasks' },
                    { id: 'off', zh: '关闭', en: 'Off' },
                  ] as const
                ).map((opt) => {
                  const curMode = String(proactiveCfg.mode ?? 'inherit');
                  const active = curMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        void api
                          .updateBotProactive(agent.id, { ...proactiveCfg, mode: opt.id })
                          .then((res) => {
                            const cfg = (res as { config?: Record<string, unknown> }).config ?? res;
                            setProactiveCfg(cfg && typeof cfg === 'object' ? cfg : { ...proactiveCfg, mode: opt.id });
                          })
                          .catch(() => setProactiveCfg({ ...proactiveCfg, mode: opt.id }))
                      }
                      className={`flex-1 h-7 px-2 rounded-[9px] text-[11px] font-semibold cursor-pointer transition ${
                        active
                          ? 'bg-[var(--rok-bg-card)] text-[var(--rok-text-primary)] shadow-xs'
                          : 'text-[var(--rok-text-muted)] hover:text-[var(--rok-text-primary)]'
                      }`}
                    >
                      {bi(opt.zh, opt.en, lang)}
                    </button>
                  );
                })}
              </div>

              <div className="pt-2 border-t border-[var(--rok-border-subtle)] space-y-2">
                <div className="text-[12px] font-semibold text-[var(--rok-text-primary)]">
                  {bi('主动语音来电', 'Proactive voice calls', lang)}
                </div>
                <div className="flex flex-wrap gap-1 p-1 rounded-[12px] bg-[var(--rok-bg-surface-2)]">
                  {(
                    [
                      { id: 'inherit', zh: '跟随全局', en: 'Inherit' },
                      { id: 'on', zh: '允许来电', en: 'Allow' },
                      { id: 'off', zh: '关闭', en: 'Off' },
                    ] as const
                  ).map((opt) => {
                    const curCallMode = String(proactiveCfg.proactiveCallMode ?? 'inherit');
                    const active = curCallMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          void api
                            .updateBotProactive(agent.id, { ...proactiveCfg, proactiveCallMode: opt.id })
                            .then((res) => {
                              const cfg = (res as { config?: Record<string, unknown> }).config ?? res;
                              setProactiveCfg(cfg && typeof cfg === 'object' ? cfg : { ...proactiveCfg, proactiveCallMode: opt.id });
                            })
                            .catch(() => setProactiveCfg({ ...proactiveCfg, proactiveCallMode: opt.id }))
                        }
                        className={`flex-1 h-7 px-2 rounded-[9px] text-[11px] font-semibold cursor-pointer transition ${
                          active
                            ? 'bg-[var(--rok-bg-card)] text-[var(--rok-text-primary)] shadow-xs'
                            : 'text-[var(--rok-text-muted)] hover:text-[var(--rok-text-primary)]'
                        }`}
                      >
                        {bi(opt.zh, opt.en, lang)}
                      </button>
                    );
                  })}
                </div>
              </div>

              <button
                type="button"
                onClick={() =>
                  void api
                    .testBotProactive(agent.id)
                    .then(() => pushToast(bi('已触发测试互动', 'Proactive test triggered', lang), 'success'))
                    .catch((err) => pushToast(err instanceof Error ? err.message : 'Failed', 'danger'))
                }
                className="w-full h-8 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-surface-2)] hover:bg-[var(--rok-ripple)] text-[12px] font-semibold cursor-pointer transition"
              >
                {bi('立即测试主动互动', 'Test proactive outreach', lang)}
              </button>
            </div>
          </div>
        )}

        {normalizedTab === 'memory' && <ContextSubTab agentId={agent.id} />}

        {normalizedTab === 'computer' && <ComputerSubTab agentId={agent.id} />}
      </div>

      <BotDetailModals
        agent={agent}
        avatarBusy={avatarBusy}
        avatarGenerating={avatarGenerating}
        avatarModalOpen={avatarModalOpen}
        avatarPrompt={avatarPrompt}
        avatarUploading={avatarUploading}
        cropFile={cropFile}
        cropInitialSrc={cropInitialSrc}
        cropperOpen={cropperOpen}
        currentAvatarColor={currentAvatarColor}
        currentAvatarShape={currentAvatarShape}
        currentAvatarStyle={currentAvatarStyle}
        currentAvatarVersion={currentAvatarVersion}
        editDesc={editDesc}
        editName={editName}
        editNameInputRef={editNameInputRef}
        editOpen={editOpen}
        editTitle={editTitle}
        editVoiceId={editVoiceId}
        editVoiceSpeed={editVoiceSpeed}
        generatedPreview={generatedPreview}
        handleApplyGeneratedAvatar={handleApplyGeneratedAvatar}
        handleClearCustomAvatar={handleClearCustomAvatar}
        handleColorChange={handleColorChange}
        handleGenerateAvatar={handleGenerateAvatar}
        handleOpenPhotoCropper={handleOpenPhotoCropper}
        handleSaveCroppedAvatar={handleSaveCroppedAvatar}
        handleSaveProfile={handleSaveProfile}
        handleShapeChange={handleShapeChange}
        handleStyleChange={handleStyleChange}
        hasCustomAvatarImage={hasCustomAvatarImage}
        instructionsDraft={instructionsDraft}
        instructionsOpen={instructionsOpen}
        instructionsSaving={instructionsSaving}
        lang={lang}
        members={members}
        pushToast={pushToast}
        setAvatarModalOpen={setAvatarModalOpen}
        setAvatarPrompt={setAvatarPrompt}
        setCropFile={setCropFile}
        setCropInitialSrc={setCropInitialSrc}
        setCropperOpen={setCropperOpen}
        setEditDesc={setEditDesc}
        setEditName={setEditName}
        setEditOpen={setEditOpen}
        setEditTitle={setEditTitle}
        setEditVoiceId={setEditVoiceId}
        setEditVoiceSpeed={setEditVoiceSpeed}
        setInstructionsDraft={setInstructionsDraft}
        setInstructionsOpen={setInstructionsOpen}
        setInstructionsSaving={setInstructionsSaving}
        setStudioTab={setStudioTab}
        studioTab={studioTab}
        upsertAgent={upsertAgent}
        voiceOptions={voiceOptions}
      />
    </aside>
  );
};
