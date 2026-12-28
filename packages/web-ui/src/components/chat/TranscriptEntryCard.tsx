import { formatCronSchedule, type AgentSummary } from '@rokbot/protocol';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Bot,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  GitBranch,
  Globe,
  Loader2,
  MailCheck,
  Maximize2,
  Monitor,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Reply,
  RotateCcw,
  Share2,
  Smile,
  Sparkles,
  SquareCheck,
  Trash2,
  Volume2,
  XCircle,
} from 'lucide-react';
import {
  isEntryDeletable,
  type ApprovalTranscriptEntry,
  type FormTranscriptEntry,
  type HandoffTranscriptEntry,
  type LinkPreview,
  type SubagentTranscriptEntry,
  type TolerantTranscriptEntry,
  type ToolCallTranscriptEntry,
  type ToolResultTranscriptEntry,
} from '@rokbot/protocol';
import { resolveAvatarColorHex } from '@/lib/avatar-shapes';
import { copyTextToClipboard } from '@/lib/clipboard';
import { bi, formatExactClock } from '@/lib/i18n';
import {
  clearLinkFaviconCacheForTesting,
  getSafeOrigin,
  seedOriginFavicon,
  useVerifiedFavicon,
} from '@/lib/link-favicon';
import { resolveEffectiveTheme } from '@/lib/theme';
import {
  appendThumbnailWidthParam,
  computeConstrainedImageBox,
  getCachedMediaDims,
  isImageSrcLoaded,
  markImageSrcLoaded,
  readCachedMediaBlobUrl,
  setCachedMediaDims,
  writeCachedMediaBlob,
  writeCachedMediaDataUrl,
} from '@/lib/media-cache';
import { useViewportMediaVisible } from '@/lib/viewport-lazy';
import { loadAttachmentBlobUrlViaChunks } from '@/lib/legacy-media-fallback';
import { useTtsStore } from '@/lib/tts-player';
import { useChatStore } from '@/stores/chat-store';
import { useRosterStore } from '@/stores/roster-store';
import { useSessionStore } from '@/stores/session-store';
import { useUiStore, type LightboxImageItem, type RightPanelTab } from '@/stores/ui-store';
import { api } from '@/transport';
import { RokBotLivingAvatar } from '@/components/common/LivingAvatar';
import { usePluginRuntime } from '@/components/plugins/PluginSlotRenderer';
import { RichDomainCard } from './cards/RichDomainCard';
import { Modal } from '@/components/common/Modal';
import { ApprovalCard, ApprovalStackCard } from './ApprovalCard';
import {
  AudioNowPlayingModal,
  DocumentPreviewModal,
  FileAttachmentCard,
  ImageFanPile,
  VideoDurationPill,
  buildSandboxedHtmlSrcDoc,
  detectDocumentPreviewKind,
} from './AttachmentPreview';
import {
  AudioWaveformBubble,
  VoiceMemoTranscriptModal,
  type VoiceMemoTranscriptResult,
  type VoiceMemoTranscriptState,
} from './AudioWaveformBubble';
import {
  InteractiveFormCard,
  resolveWidgetOptionLabel,
  resolveWidgetOptionValue,
} from './InteractiveFormCard';
import { MarkdownContent, splitMarkdownTableSegments } from './MarkdownContent';
import { CanvasFeedbackCard, parseCanvasFeedbackPrompt } from './CanvasFeedbackCard';
import { InboundWebhookCard, parseInboundWebhookPayload } from './InboundWebhookCard';
import {
  extractEntryAttachments,
  resolveLegacyAttachmentFallbackText,
  type ExtractedAttachment,
} from '@/lib/entry-attachments';
import type { AgentExchangeTarget } from './AgentExchangeDrawer';
import { renderTextWithBotChips } from './InlineBotChip';
import { MessagePopover, ReactionPills, type MessagePopoverAction } from './MessagePopover';
import { MediaContextMenu, type MediaContextMenuItem } from './MediaContextMenu';
import { getReactionPills, pointAnchor, type Rect } from '@/lib/reactions';
import {
  clearWindowSelection,
  computeSelectionToolbarPosition,
  formatSelectionQuoteExcerpt,
  getSelectionWithin,
} from '@/lib/selection-quote';
import { isVoiceCallReceiptEntry, VoiceCallReceiptCard } from './VoiceCallReceiptCard';

export { ApprovalCard, ApprovalStackCard, resolveWidgetOptionLabel, resolveWidgetOptionValue };

import {
  extractToolScreenshotUrl,
  extractPreviewableUrls,
  extractFirstPreviewableUrl,
  isLoneLinksMessage,
  clearLinkPreviewCacheForTesting,
  extractProseMirrorText,
  stripScreenContextPrefix,
  extractCanvasTargets,
  computeDampedLeftPeek,
  resolvePeerRef,
  uint8ArrayToBase64,
  buildAttachmentStreamUrl,
  type CanvasPreviewTarget,
  type ToolMediaItem,
  type AgentCommGroupItem,
  type RenderRowItem,
  type EntryCardProps,
} from './transcript-card/helpers';
import {
  CanvasPreviewCard,
  LinkPreviewCard,
  UserTextWithMentions,
  StreamingHeightBubble,
  RoutineSuggestionCard,
} from './transcript-card/RichPreviewCards';
import {
  SizedStreamImage,
  AttachmentImage,
  VideoPosterTile,
} from './transcript-card/MediaAttachments';
import {
  ToolMediaEntryCard,
  AgentCommGroupCard,
  ReasoningEntryCard,
  HandoffEntryCard,
  SubagentEntryCard,
  RenderCardEntry,
  ToolCallOrResultEntryCard,
} from './transcript-card/SpecialEntryCards';
import { TranscriptEntryModals } from './transcript-card/TranscriptEntryModals';

export {
  extractToolScreenshotUrl,
  extractPreviewableUrls,
  extractFirstPreviewableUrl,
  isLoneLinksMessage,
  clearLinkPreviewCacheForTesting,
  extractProseMirrorText,
  stripScreenContextPrefix,
  extractCanvasTargets,
  computeDampedLeftPeek,
};
export type { CanvasPreviewTarget, ToolMediaItem, AgentCommGroupItem, RenderRowItem };

const TranscriptEntryCardInner: React.FC<EntryCardProps> = ({
  agentId,
  item,
  allEntries,
  allImages,
  allImagesRef,
  replyToEntry,
  isGroup = false,
  showAuthorHeader,
  groupedWithPrev = false,
  groupedWithNext = false,
  isHighlighted = false,
  highlightQuery = '',
  enterAnimation,
  onOpenToolDrawer: _onOpenToolDrawer,
  onJumpToEntry,
  onOpenDetailTab,
  onPeekSwipeChange,
}) => {
  const currentEntryId = item.kind === 'entry' ? (item.entry.id ?? null) : item.id;
  const lang = useSessionStore((s) => s.lang);
  const localePackVersion = useSessionStore((s) => s.localePackVersion);
  void localePackVersion;
  const hostSettings = useSessionStore((s) => s.hostSettings);
  const multiSelectMode = useChatStore((s) => s.multiSelectMode);
  const selected = useChatStore((s) =>
    Boolean(item.kind === 'entry' && item.entry.id && s.selectedEntryIds.includes(item.entry.id)),
  );
  const toggleSelectEntry = useChatStore((s) => s.toggleSelectEntry);
  const enterMultiSelect = useChatStore((s) => s.enterMultiSelect);
  const setQuote = useChatStore((s) => s.setQuote);
  const deleteSingleEntry = useChatStore((s) => s.deleteSingleEntry);
  const editMessage = useChatStore((s) => s.editMessage);
  const regenerateMessage = useChatStore((s) => s.regenerateMessage);
  const branchConversation = useChatStore((s) => s.branchConversation);
  const markAsUnreadFromEntry = useChatStore((s) => s.markAsUnreadFromEntry);
  const activeUserId = useSessionStore((s) => s.activeAccount?.user?.id ?? null);
  const toggleReaction = useChatStore((s) => s.toggleReaction);
  const retryMessage = useChatStore((s) => s.retryMessage);
  const openLightbox = useUiStore((s) => s.openLightbox);
  const openComputerModal = useUiStore((s) => s.openComputerModal);
  const botColorInChatEnabled = useUiStore((s) => s.botColorInChatEnabled);
  const isContextIdActive = useUiStore((s) =>
    Boolean(currentEntryId && s.activeContextEntryId === currentEntryId),
  );
  const setActiveContextEntryId = useUiStore((s) => s.setActiveContextEntryId);
  const pushToast = useUiStore((s) => s.pushToast);
  const { runtime: pluginRuntime } = usePluginRuntime(agentId);

  const rawEntryAuthor =
    item.kind === 'entry'
      ? (item.entry as {
          author?: { id?: string; name?: string };
          authorId?: string;
          senderId?: string;
          senderName?: string;
          authorName?: string;
        })
      : undefined;
  const authorIdForLookup =
    rawEntryAuthor?.author?.id || rawEntryAuthor?.authorId || rawEntryAuthor?.senderId;
  const authorNameForLookup =
    rawEntryAuthor?.author?.name || rawEntryAuthor?.senderName || rawEntryAuthor?.authorName;
  const matchedAuthor = useRosterStore((s) => {
    if (!isGroup || (!authorIdForLookup && !authorNameForLookup)) return undefined;
    if (authorIdForLookup) {
      const byId = s.agents.find((a) => a.id === authorIdForLookup);
      if (byId) return byId;
    }
    return authorNameForLookup
      ? s.agents.find((a) => a.name === authorNameForLookup)
      : undefined;
  });
  const rawInterBotTop =
    item.kind === 'entry'
      ? (item.entry as { fromAgent?: unknown; toAgent?: unknown })
      : undefined;
  const fromRefTop = rawInterBotTop ? resolvePeerRef(rawInterBotTop.fromAgent) : null;
  const toRefTop = rawInterBotTop ? resolvePeerRef(rawInterBotTop.toAgent) : null;
  const interBotAttrTop = fromRefTop
    ? { direction: 'from' as const, peer: fromRefTop }
    : toRefTop
      ? { direction: 'to' as const, peer: toRefTop }
      : null;
  const interBotPeerAgent = useRosterStore((s) =>
    interBotAttrTop
      ? s.agents.find(
          (a) =>
            (interBotAttrTop.peer.id && a.id === interBotAttrTop.peer.id) ||
            (interBotAttrTop.peer.name && a.name === interBotAttrTop.peer.name),
        )
      : undefined,
  );
  const currentAgentColorHex = useRosterStore((s) => {
    const a = s.agents.find((x) => x.id === agentId);
    return (a as { avatarColor?: string } | undefined)?.avatarColor;
  });
  const currentAgentName = useRosterStore((s) => s.agents.find((x) => x.id === agentId)?.name);

  const resolveGalleryImages = (): LightboxImageItem[] =>
    allImages ?? allImagesRef?.current ?? [];

  const [thinkingOpen, setThinkingOpen] = useState(false);
  const [subagentOpen, setSubagentOpen] = useState(false);
  const [commPeerMenuOpen, setCommPeerMenuOpen] = useState(false);
  const bubbleContentRef = useRef<HTMLDivElement>(null);
  const selectionToolbarRef = useRef<HTMLDivElement>(null);
  const [selectionToolbar, setSelectionToolbar] = useState<{ text: string; anchor: Rect } | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    anchor: Rect;
    align: 'start' | 'end';
    reactionsOnly?: boolean;
    selectedText?: string;
  } | null>(null);
  const isContextActive = contextMenu !== null && isContextIdActive;
  const openContextMenu = (anchor: Rect, align: 'start' | 'end', reactionsOnly = false) => {
    const selectedText = getSelectionWithin(bubbleContentRef.current)?.text;
    setSelectionToolbar(null);
    if (currentEntryId) setActiveContextEntryId(currentEntryId);
    setContextMenu({ anchor, align, reactionsOnly, selectedText });
  };
  const closeContextMenu = () => {
    setContextMenu(null);
    if (currentEntryId && useUiStore.getState().activeContextEntryId === currentEntryId) {
      setActiveContextEntryId(null);
    }
  };
  useEffect(() => {
    if (contextMenu && currentEntryId && !isContextIdActive) {
      setContextMenu(null);
    }
  }, [isContextIdActive, contextMenu, currentEntryId]);
  useEffect(() => {
    if (!selectionToolbar) return;
    const dismiss = () => setSelectionToolbar(null);
    const onSelectionChange = () => {
      if (!getSelectionWithin(bubbleContentRef.current)) {
        setSelectionToolbar(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectionToolbar(null);
    };
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target;
      if (target instanceof Node && selectionToolbarRef.current?.contains(target)) {
        return;
      }
      setSelectionToolbar(null);
    };
    document.addEventListener('selectionchange', onSelectionChange);
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('resize', dismiss);
    return () => {
      document.removeEventListener('selectionchange', onSelectionChange);
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('resize', dismiss);
    };
  }, [selectionToolbar]);
  const userContextBgClass = isContextActive
    ? 'brightness-90 dark:brightness-110 transition-all duration-150'
    : 'transition-colors duration-150';
  const assistantContextBgClass = isContextActive
    ? '!bg-[#E3E4E8] dark:!bg-[#2B2C33] transition-colors duration-150'
    : 'transition-colors duration-150';
  const [mediaMenu, setMediaMenu] = useState<{
    kind: 'image' | 'video';
    x: number;
    y: number;
    name: string;
    src: string;
    path?: string;
    url?: string;
    onOpen: () => void;
  } | null>(null);
  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState('');
  const [editBusy, setEditBusy] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [fullscreenReaderOpen, setFullscreenReaderOpen] = useState(false);
  const [audioNowPlayingAtt, setAudioNowPlayingAtt] = useState<{
    src: string;
    name: string;
    path?: string;
    url?: string;
    mimeType?: string;
    durationMs?: number;
    peaks?: number[];
    transcript?: string;
  } | null>(null);
  const [docPreviewAtt, setDocPreviewAtt] = useState<{
    name: string;
    mimeType?: string;
    path?: string;
    url?: string;
    streamUrl?: string;
  } | null>(null);
  const openAgentExchange = useUiStore((s) => s.openAgentExchange);
  const [transcriptCache, setTranscriptCache] = useState<Record<string, string>>({});
  const [transcriptModal, setTranscriptModal] = useState<{
    open: boolean;
    state: VoiceMemoTranscriptState;
    transcript: string;
    error?: string;
    att?: {
      kind: string;
      path?: string;
      url?: string;
      name: string;
      mimeType?: string;
      transcript?: string;
      durationMs?: number;
      peaks?: number[];
    };
  }>({ open: false, state: 'loading', transcript: '' });
  const [swipeX, setSwipeX] = useState(0);
  const [isSwiping, setIsSwiping] = useState(false);
  const swipeStartRef = useRef<{ x: number; y: number; locked: 'h' | 'v' | null } | null>(null);
  const wheelResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);

  useEffect(() => {
    return () => {
      if (wheelResetTimerRef.current) clearTimeout(wheelResetTimerRef.current);
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
      onPeekSwipeChange?.(0);
    };
  }, [onPeekSwipeChange]);

  const timeZone = hostSettings.userTimeZoneOverride ? hostSettings.userTimeZone : undefined;
  const hostBotColorFlag = (hostSettings as { botColorInChatEnabled?: boolean })
    .botColorInChatEnabled;
  const effectiveBotColorInChat =
    hostBotColorFlag !== undefined ? hostBotColorFlag : botColorInChatEnabled;

  if (item.kind === 'tool-media') {
    return (
      <ToolMediaEntryCard
        agentId={agentId}
        item={item}
        multiSelectMode={multiSelectMode}
        openLightbox={openLightbox}
        resolveGalleryImages={resolveGalleryImages}
      />
    );
  }

  if (item.kind === 'agent-comm-group') {
    return (
      <AgentCommGroupCard
        agentId={agentId}
        commPeerMenuOpen={commPeerMenuOpen}
        item={item}
        lang={lang}
        openAgentExchange={openAgentExchange}
        setCommPeerMenuOpen={setCommPeerMenuOpen}
      />
    );
  }

  const entry = item.entry;

  if (entry.kind === 'reasoning') {
    return (
      <ReasoningEntryCard
        entry={entry}
        lang={lang}
        multiSelectMode={multiSelectMode}
        setThinkingOpen={setThinkingOpen}
        thinkingOpen={thinkingOpen}
      />
    );
  }

  if (entry.kind === 'approval') {
    return <ApprovalCard agentId={agentId} entry={entry as ApprovalTranscriptEntry} />;
  }

  if (entry.kind === 'form') {
    return <InteractiveFormCard agentId={agentId} entry={entry as FormTranscriptEntry} />;
  }

  if (entry.kind === 'handoff') {
    return (
      <HandoffEntryCard
        agentId={agentId}
        entry={entry}
        lang={lang}
        onOpenDetailTab={onOpenDetailTab}
        openComputerModal={openComputerModal}
      />
    );
  }

  if (entry.kind === 'subagent') {
    return (
      <SubagentEntryCard
        agentId={agentId}
        entry={entry}
        lang={lang}
        openAgentExchange={openAgentExchange}
        setSubagentOpen={setSubagentOpen}
        subagentOpen={subagentOpen}
      />
    );
  }

  if (entry.kind === 'context-compaction') {
    return (
      <div
        data-testid={`compaction-divider-${entry.id}`}
        className="my-4 flex items-center gap-3 text-[12px] text-[var(--rok-text-muted)]"
      >
        <div className="flex-1 h-px bg-[var(--rok-border)]" />
        <span>{bi('上下文已压缩', 'Context compacted', lang)}</span>
        <div className="flex-1 h-px bg-[var(--rok-border)]" />
      </div>
    );
  }

  if (entry.kind === 'turn-ended') {
    const te = entry as { error?: string; status?: string };
    if (te.status !== 'error') return null;
    return (
      <div className="my-1.5 inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-[var(--rok-danger)]/10 text-[var(--rok-danger)] text-[12.5px]">
        <AlertTriangle className="w-3.5 h-3.5" />
        <span>{te.error || bi('生成出错', 'Turn failed', lang)}</span>
      </div>
    );
  }

  if (isVoiceCallReceiptEntry(entry)) {
    return (
      <VoiceCallReceiptCard
        agentId={agentId}
        entry={entry}
        isHighlighted={isHighlighted}
        highlightQuery={highlightQuery}
      />
    );
  }

  const rawRoutine =
    (entry as { kind?: string; routineSuggestion?: { name: string; cron?: string; prompt: string; triggerType?: 'cron' | 'webhook' } })
      .routineSuggestion ??
    (entry.kind === 'routine-suggestion'
      ? (entry as unknown as { name: string; cron?: string; prompt: string; triggerType?: 'cron' | 'webhook' })
      : undefined) ??
    (entry.kind === 'send-message' &&
    (entry as { message?: { type?: string; name?: string; cron?: string; prompt?: string; triggerType?: 'cron' | 'webhook' } })
      .message?.type === 'routine-suggestion'
      ? (entry as { message: { name?: string; cron?: string; prompt?: string; triggerType?: 'cron' | 'webhook' } }).message
      : undefined);
  if (rawRoutine && rawRoutine.name && rawRoutine.prompt) {
    return (
      <RoutineSuggestionCard
        agentId={agentId}
        suggestion={{
          name: rawRoutine.name,
          cron: rawRoutine.cron,
          prompt: rawRoutine.prompt,
          triggerType: rawRoutine.triggerType,
        }}
      />
    );
  }

  if ((entry.kind as string) === 'render-card') {
    return (
      <RenderCardEntry
        entry={entry}
      />
    );
  }

  // Tool silence: never render inline tool-call pills or RawBoxExecCard JSON in stream;
  // only surface generated screenshots as clean media.
  if (entry.kind === 'tool-result' || entry.kind === 'tool-call') {
    return (
      <ToolCallOrResultEntryCard
        agentId={agentId}
        entry={entry}
        openLightbox={openLightbox}
        resolveGalleryImages={resolveGalleryImages}
      />
    );
  }

  // Message, send-message, agent-message, user-attachment
  const deletable = isEntryDeletable(entry);
  const isUser =
    entry.kind === 'user-attachment' ||
    (entry.kind === 'message' && (entry as { role?: string }).role === 'user');

  // Extract text content and attachments (supports legacy Host direct send-message images/files)
  let textContent = '';
  let isStreaming = false;
  const rawEntryForVoiceMemo = entry as {
    voice_memo?: boolean;
    voiceMemo?: boolean;
    message?: { voice_memo?: boolean; voiceMemo?: boolean };
  };
  const isVoiceMemo = Boolean(
    rawEntryForVoiceMemo.voice_memo ??
      rawEntryForVoiceMemo.voiceMemo ??
      rawEntryForVoiceMemo.message?.voice_memo ??
      rawEntryForVoiceMemo.message?.voiceMemo,
  );
  const attachments: ExtractedAttachment[] = useMemo(() => extractEntryAttachments(entry), [entry]);

  if (entry.kind === 'user-attachment') {
    // Text stays empty for standalone user-attachment tiles
  } else if (entry.kind === 'send-message') {
    const sm = entry as {
      streaming?: boolean;
      richText?: unknown;
      message?: {
        type?: string;
        content?: string;
        text?: string;
        caption?: string;
        richText?: unknown;
      };
    };
    isStreaming = Boolean(sm.streaming);
    textContent =
      sm.message?.content ??
      sm.message?.text ??
      sm.message?.caption ??
      extractProseMirrorText(sm.message?.richText ?? sm.richText) ??
      '';
    if (!textContent.trim()) {
      textContent = resolveLegacyAttachmentFallbackText(entry, attachments);
    }
  } else {
    const msg = entry as {
      content?: string;
      richText?: unknown;
      isStreaming?: boolean;
    };
    isStreaming = Boolean(msg.isStreaming);
    textContent = msg.content || extractProseMirrorText(msg.richText);
  }
  const displayUserText = isUser ? stripScreenContextPrefix(textContent) : textContent;
  if (isUser && displayUserText !== textContent) {
    textContent = displayUserText;
  }

  const replyToId = (entry as { replyTo?: string }).replyTo;
  const quotedTarget =
    replyToEntry ?? (replyToId && allEntries ? allEntries.find((e) => e.id === replyToId) : undefined);
  const quotedExcerpt = quotedTarget
    ? ((quotedTarget as { content?: string }).content ??
      (quotedTarget as { message?: { content?: string } }).message?.content ??
      '')
    : '';

  const rawAuthor = entry as {
    author?: { id?: string; name?: string };
    authorId?: string;
    senderId?: string;
    senderName?: string;
    authorName?: string;
  };
  const authorId = rawAuthor.author?.id || rawAuthor.authorId || rawAuthor.senderId;
  const senderLabel =
    matchedAuthor?.name ||
    rawAuthor.author?.name ||
    rawAuthor.senderName ||
    rawAuthor.authorName;
  const showGroupSpeakerName = isGroup && !isUser && !groupedWithPrev && Boolean(senderLabel);
  void showAuthorHeader;

  // Resolve Bot color for Group Chat per-author hue & botColorInChat accent
  const speakerColorId = matchedAuthor?.id ?? authorId ?? senderLabel ?? agentId;
  const speakerRawColor = isGroup
    ? (matchedAuthor as { avatarColor?: string } | undefined)?.avatarColor
    : currentAgentColorHex;
  const botColorHex = !isUser ? resolveAvatarColorHex(speakerRawColor, speakerColorId) : undefined;
  const isEdited = Boolean((entry as { editedAtMs?: number }).editedAtMs);
  const previewUrls = useMemo(
    () => (!isStreaming ? extractPreviewableUrls(textContent, 3) : []),
    [isStreaming, textContent],
  );
  const loneLinkMsg = !editing && previewUrls.length > 0 && isLoneLinksMessage(textContent, previewUrls);
  const entryCanvasMeta = (entry as { canvas?: unknown }).canvas;
  const canvasTargets = useMemo(
    () =>
      !isStreaming && !editing
        ? extractCanvasTargets(textContent, attachments, entryCanvasMeta)
        : [],
    [isStreaming, editing, textContent, attachments, entryCanvasMeta],
  );

  const handleReplyCode = useCallback(
    (code: string, codeLang?: string) => {
      if (!entry.id) return;
      const fence = codeLang ? `\`\`\`${codeLang}` : '```';
      setQuote(agentId, {
        entryId: entry.id,
        excerpt: `${fence}\n${code.slice(0, 140)}\n\`\`\``,
        authorName: senderLabel,
      });
    },
    [agentId, entry.id, senderLabel, setQuote],
  );

  const handleCopy = async (explicitSelection?: string) => {
    const selected = explicitSelection?.trim() || getSelectionWithin(bubbleContentRef.current)?.text;
    const textToCopy = selected || textContent;
    setSelectionToolbar(null);
    try {
      await copyTextToClipboard(textToCopy);
      pushToast(bi('已复制', 'Copied', lang), 'success');
    } catch {
      pushToast(bi('复制失败', 'Copy failed', lang), 'danger');
    }
  };

  const handleQuote = (explicitSelection?: string) => {
    if (!entry.id) return;
    const selected = explicitSelection?.trim() || getSelectionWithin(bubbleContentRef.current)?.text;
    const excerpt = selected
      ? formatSelectionQuoteExcerpt(selected)
      : textContent.slice(0, 140) || attachments[0]?.name || '[Message]';
    setQuote(agentId, {
      entryId: entry.id,
      excerpt,
      authorName: senderLabel,
    });
    if (selected) {
      clearWindowSelection();
    }
    setSelectionToolbar(null);
  };

  const handleBubbleMouseUp = () => {
    if (multiSelectMode || editing || isContextActive || !entry.id || !deletable) {
      setSelectionToolbar(null);
      return;
    }
    const match = getSelectionWithin(bubbleContentRef.current);
    if (match) {
      setSelectionToolbar({ text: match.text, anchor: match.rect });
    } else {
      setSelectionToolbar(null);
    }
  };

  const handleReadAloud = async () => {
    if (!textContent.trim()) return;
    try {
      await useTtsStore.getState().startReadAloud(agentId, entry.id || 'msg', textContent);
    } catch {
      pushToast(bi('语音合成不可用', 'TTS unavailable', lang), 'warning');
    }
  };

  const handleDownloadFile = async (att: { path?: string; url?: string; name: string; mimeType?: string }) => {
    try {
      const streamBase = buildAttachmentStreamUrl(agentId, att);
      if (streamBase) {
        try {
          const dlUrl = streamBase.includes('/local/attachments/stream')
            ? `${streamBase}&download=1`
            : streamBase;
          const resp = await fetch(dlUrl, { credentials: 'include' });
          if (resp.ok) {
            const bytes = new Uint8Array(await resp.arrayBuffer());
            const ct = resp.headers.get('content-type') || att.mimeType;
            await api.transport.saveFile(att.name, bytes, ct);
            return;
          }
        } catch {
          // fall through to chunked RPC assembly
        }
      }
      if (att.path) {
        const CHUNK_READ = 4 * 1024 * 1024;
        const parts: Uint8Array[] = [];
        let offset = 0;
        let totalSize = Infinity;
        let resolvedMime = att.mimeType;
        while (offset < totalSize) {
          const chunk = await api.readAttachmentChunk(agentId, att.path, offset, CHUNK_READ);
          if (chunk.mime) resolvedMime = chunk.mime;
          totalSize = chunk.totalSize;
          const bin = atob(chunk.bytesBase64);
          const arr = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i += 1) arr[i] = bin.charCodeAt(i);
          parts.push(arr);
          if (arr.length === 0) break;
          offset += arr.length;
        }
        const totalBytes = parts.reduce((acc, p) => acc + p.length, 0);
        const merged = new Uint8Array(totalBytes);
        let cursor = 0;
        for (const p of parts) {
          merged.set(p, cursor);
          cursor += p.length;
        }
        await api.transport.saveFile(att.name, merged, resolvedMime);
      } else if (att.url) {
        window.open(api.transport.assetUrl(att.url), '_blank', 'noopener');
      }
    } catch {
      pushToast(bi('下载失败', 'Download failed', lang), 'danger');
    }
  };

  const fetchVoiceMemoTranscript = async (
    att: (typeof attachments)[number],
  ): Promise<VoiceMemoTranscriptResult> => {
    const cacheKey = att.path || att.url || att.name;
    const preloaded = att.transcript?.trim() || transcriptCache[cacheKey];
    if (typeof preloaded === 'string' && preloaded.length > 0) {
      return { state: 'ready', transcript: preloaded };
    }

    const streamUrl = buildAttachmentStreamUrl(agentId, att);
    if (!streamUrl && !att.path) {
      return { state: 'gone' };
    }

    try {
      let bytes: Uint8Array | null = null;
      let resolvedMime = att.mimeType || 'audio/webm';

      if (streamUrl) {
        try {
          const resp = await fetch(streamUrl, { credentials: 'include' });
          if (resp.status === 404 || resp.status === 410) {
            if (!att.path) {
              return { state: 'gone' };
            }
          } else if (resp.ok) {
            bytes = new Uint8Array(await resp.arrayBuffer());
            resolvedMime = resp.headers.get('content-type') || resolvedMime;
          } else if (!att.path) {
            throw new Error(`HTTP ${resp.status}`);
          }
        } catch (err) {
          if (!att.path) throw err;
        }
      }

      if (!bytes && att.path) {
        const CHUNK_READ = 4 * 1024 * 1024;
        const parts: Uint8Array[] = [];
        let offset = 0;
        let totalSize = Infinity;
        while (offset < totalSize) {
          const chunk = await api.readAttachmentChunk(agentId, att.path, offset, CHUNK_READ);
          if (chunk.mime) resolvedMime = chunk.mime;
          totalSize = chunk.totalSize;
          const bin = atob(chunk.bytesBase64);
          const arr = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i += 1) arr[i] = bin.charCodeAt(i);
          parts.push(arr);
          if (arr.length === 0) break;
          offset += arr.length;
        }
        const totalBytes = parts.reduce((acc, p) => acc + p.length, 0);
        bytes = new Uint8Array(totalBytes);
        let cursor = 0;
        for (const p of parts) {
          bytes.set(p, cursor);
          cursor += p.length;
        }
      }

      if (!bytes || bytes.length === 0) {
        return { state: 'gone' };
      }

      const b64 = uint8ArrayToBase64(bytes);
      const res = await api.transcribeAudio(b64, resolvedMime);
      const text = (res.text ?? '').trim();
      if (text) {
        setTranscriptCache((prev) => ({ ...prev, [cacheKey]: text }));
        return { state: 'ready', transcript: text };
      }
      return {
        state: 'failed',
        error: bi('未能识别出语音内容', 'No speech detected in audio', lang),
      };
    } catch (err) {
      const status = (err as { status?: number })?.status;
      const msg = err instanceof Error ? err.message : '';
      if (status === 404 || status === 410 || /\b(404|410|ENOENT|not found|gone)\b/i.test(msg)) {
        return { state: 'gone' };
      }
      return { state: 'failed', error: msg || undefined };
    }
  };

  const loadVoiceMemoTranscript = async (att: (typeof attachments)[number]) => {
    const cacheKey = att.path || att.url || att.name;
    const preloaded = att.transcript ?? transcriptCache[cacheKey];
    if (typeof preloaded === 'string' && preloaded.length > 0) {
      setTranscriptModal({ open: true, state: 'ready', transcript: preloaded, att });
      return;
    }

    setTranscriptModal({ open: true, state: 'loading', transcript: '', att });
    const result = await fetchVoiceMemoTranscript(att);
    if (result.state === 'ready') {
      setTranscriptModal({ open: true, state: 'ready', transcript: result.transcript, att });
    } else if (result.state === 'gone') {
      setTranscriptModal({ open: true, state: 'gone', transcript: '', att });
    } else {
      setTranscriptModal({
        open: true,
        state: 'failed',
        transcript: '',
        error: result.error,
        att,
      });
    }
  };

  const openMenuFromButton = (e: React.MouseEvent<HTMLElement>, reactionsOnly = false) => {
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    openContextMenu(
      { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height },
      isUser ? 'end' : 'start',
      reactionsOnly,
    );
  };

  const reactionPills = getReactionPills(entry, activeUserId);
  const canReact = Boolean(entry.id);
  const handleReact = (emoji: string) => {
    if (entry.id) void toggleReaction(agentId, entry.id, emoji);
  };

  // Retry: resend this user prompt, or (for Bot replies) the user prompt that preceded it.
  // Computed lazily ONLY when the context menu is open so normal scrolling does zero O(N) scans.
  const retryPrompt =
    contextMenu !== null && isUser
      ? textContent.trim()
      : contextMenu !== null
        ? (() => {
            const list = allEntries ?? useChatStore.getState().entriesByAgent[agentId] ?? [];
            const idx = entry.id ? list.findIndex((e) => e.id === entry.id) : -1;
            for (let i = idx - 1; i >= 0; i -= 1) {
              const cand = list[i]!;
              const ck = cand.kind as string;
              const role = (cand as { role?: string }).role;
              if (ck === 'user-attachment' || (ck === 'message' && role === 'user')) {
                const c = cand as { content?: string; text?: string };
                const t = (c.content ?? c.text ?? '').trim();
                if (t) return t;
              }
            }
            return '';
          })()
        : '';

  const canEdit = isUser && entry.kind === 'message' && Boolean(entry.id);
  const canRegenerate = !isUser && Boolean(entry.id);
  const canBranch = Boolean(entry.id);

  const handleSaveEdit = async (rerun: boolean) => {
    const next = editDraft.trim();
    if (!entry.id || !next || editBusy) return;
    setEditBusy(true);
    try {
      await editMessage(agentId, entry.id, next, rerun);
      setEditing(false);
    } finally {
      setEditBusy(false);
    }
  };

  // Harmonized grouped action menu order:
  // Group 1: Quote / Copy / Edit / Regenerate / Branch
  // Group 2: Read aloud / Open full screen
  // Group 3: Mark as unread / Select / Retry
  // Group 4: Delete
  const menuActions: MessagePopoverAction[] = contextMenu === null ? [] : (() => {
    const activeSelectedText = contextMenu?.selectedText;
    const group1: MessagePopoverAction[] = [
      ...(deletable
        ? [
            {
              id: 'quote',
              label: activeSelectedText
                ? bi('引用选中内容', 'Quote selection', lang)
                : bi('引用', 'Quote', lang),
              icon: <Reply className="w-4 h-4" />,
              onSelect: () => handleQuote(activeSelectedText),
            },
          ]
        : []),
      {
        id: 'copy',
        label: activeSelectedText
          ? bi('复制选中内容', 'Copy selection', lang)
          : bi('复制', 'Copy', lang),
        icon: <Copy className="w-4 h-4" />,
        onSelect: () => void handleCopy(activeSelectedText),
      },
      ...(canEdit
        ? [
            {
              id: 'edit',
              label: bi('编辑', 'Edit', lang),
              icon: <Pencil className="w-4 h-4" />,
              onSelect: () => {
                setEditDraft(textContent);
                setEditing(true);
              },
            },
          ]
        : []),
      ...(canRegenerate
        ? [
            {
              id: 'regenerate',
              label: bi('重新生成', 'Regenerate', lang),
              icon: <RefreshCw className="w-4 h-4" />,
              onSelect: () => void regenerateMessage(agentId, entry.id!),
            },
          ]
        : []),
      ...(canBranch
        ? [
            {
              id: 'branch',
              label: bi('从此分支', 'Branch from here', lang),
              icon: <GitBranch className="w-4 h-4" />,
              onSelect: () => void branchConversation(agentId, entry.id!),
            },
          ]
        : []),
    ];

    const group2: MessagePopoverAction[] = textContent.trim()
      ? [
          {
            id: 'speak',
            label: bi('朗读', 'Read aloud', lang),
            icon: <Volume2 className="w-4 h-4" />,
            dividerBefore: group1.length > 0,
            onSelect: () => void handleReadAloud(),
          },
          {
            id: 'fullscreen',
            label: bi('全屏阅读', 'Open full screen', lang),
            icon: <Maximize2 className="w-4 h-4" />,
            onSelect: () => setFullscreenReaderOpen(true),
          },
        ]
      : [];

    const group3Raw: MessagePopoverAction[] = [
      ...(entry.id
        ? [
            {
              id: 'mark-unread',
              label: bi('标为未读', 'Mark as unread', lang),
              icon: <MailCheck className="w-4 h-4" />,
              onSelect: () => markAsUnreadFromEntry(agentId, entry.id!),
            },
          ]
        : []),
      ...(deletable && entry.id
        ? [
            {
              id: 'select',
              label: bi('多选', 'Select', lang),
              icon: <SquareCheck className="w-4 h-4" />,
              onSelect: () => enterMultiSelect(entry.id!),
            },
          ]
        : []),
      ...(retryPrompt && isUser
        ? [
            {
              id: 'retry',
              label: bi('重试', 'Retry', lang),
              icon: <RotateCcw className="w-4 h-4" />,
              onSelect: () => void retryMessage(agentId, retryPrompt),
            },
          ]
        : []),
    ];
    const pluginMessageActions: MessagePopoverAction[] = textContent.trim()
      ? [
          ...(pluginRuntime?.slots?.['chat.message.actions'] ?? [])
            .filter((item) => Boolean(item.actionId))
            .map((item, idx) => ({
              id: `plugin-msg-${item.pluginId}-${item.slotDefId}`,
              label: bi(item.title?.zh || item.title?.en || item.pluginId, item.title?.en || item.title?.zh || item.pluginId, lang),
              icon: <Monitor className="w-4 h-4" />,
              dividerBefore: idx === 0 && group1.length + group2.length > 0,
              onSelect: () => {
                void api
                  .executePluginAction(item.pluginId, {
                    actionId: item.actionId,
                    slotId: item.slotDefId,
                    agentId,
                    payload: { text: textContent, ...(entry.id ? { entryId: entry.id } : {}) },
                  })
                  .then((res) => {
                    if (res.openWorkbenchTab) {
                      useUiStore.getState().openWorkbenchTab(res.openWorkbenchTab.tabId, {
                        ...(res.openWorkbenchTab.machineId ? { machineId: res.openWorkbenchTab.machineId } : {}),
                        ...(res.openWorkbenchTab.conversationId
                          ? { conversationId: res.openWorkbenchTab.conversationId }
                          : {}),
                        ...(res.openWorkbenchTab.prompt ? { prompt: res.openWorkbenchTab.prompt } : {}),
                        ...(res.openWorkbenchTab.handoffId ? { handoffId: res.openWorkbenchTab.handoffId } : {}),
                      });
                    }
                    if (res.toast) {
                      pushToast(bi(res.toast.zh || res.toast.en, res.toast.en || res.toast.zh, lang), 'success');
                    }
                  })
                  .catch((err) => {
                    pushToast(err instanceof Error ? err.message : bi('插件操作失败', 'Plugin action failed', lang), 'danger');
                  });
              },
            })),
          {
            id: 'mcp-copy-handoff',
            label: bi('复制跨工具交接 (MCP)', 'Copy MCP Handoff', lang),
            icon: <Share2 className="w-4 h-4" />,
            dividerBefore:
              (pluginRuntime?.slots?.['chat.message.actions'] ?? []).filter((item) => Boolean(item.actionId)).length === 0 &&
              group1.length + group2.length > 0,
            onSelect: () => {
              void api
                .createMcpHandoff({
                  agentId,
                  entryId: entry.id || undefined,
                  text: textContent,
                  targetTool: 'external',
                })
                .then(async (res) => {
                  const textToCopy = res.handoff.mcpPrompt || res.handoff.prompt;
                  let copiedOk = false;
                  try {
                    await copyTextToClipboard(textToCopy);
                    copiedOk = true;
                  } catch {
                    copiedOk = false;
                  }
                  if (copiedOk) {
                    pushToast(
                      bi(
                        `已复制交接指令 (${res.handoff.id})，可粘贴到 Antigravity / Cursor / Claude Code / Codex`,
                        `Copied MCP handoff (${res.handoff.id}) for Antigravity / Cursor / Claude Code / Codex`,
                        lang,
                      ),
                      'success',
                    );
                  } else {
                    pushToast(
                      bi(
                        `已生成交接指令 (${res.handoff.id})，但复制失败，请手动复制`,
                        `MCP handoff (${res.handoff.id}) created, but copy failed`,
                        lang,
                      ),
                      'warning',
                    );
                  }
                })
                .catch((err) => {
                  pushToast(err instanceof Error ? err.message : bi('生成交接单失败', 'Failed to create handoff', lang), 'danger');
                });
            },
          },
        ]
      : [];

    const group3 = group3Raw.map((a, idx) =>
      idx === 0 && (group1.length > 0 || group2.length > 0 || pluginMessageActions.length > 0)
        ? { ...a, dividerBefore: true }
        : a,
    );

    const group4: MessagePopoverAction[] =
      deletable && entry.id
        ? [
            {
              id: 'delete',
              label: bi('删除', 'Delete', lang),
              icon: <Trash2 className="w-4 h-4" />,
              danger: true,
              dividerBefore: group1.length + group2.length + pluginMessageActions.length + group3.length > 0,
              onSelect: () => setConfirmDeleteOpen(true),
            },
          ]
        : [];

    return [...group1, ...group2, ...pluginMessageActions, ...group3, ...group4];
  })();

  const imageAtts = useMemo(() => attachments.filter((a) => a.kind === 'image'), [attachments]);
  const otherAtts = useMemo(() => attachments.filter((a) => a.kind !== 'image'), [attachments]);
  const hasUserTextBubble = Boolean(editing || textContent.trim());
  const parsedCanvasFeedback = useMemo(
    () => (isUser && !editing && textContent ? parseCanvasFeedbackPrompt(textContent) : null),
    [isUser, editing, textContent],
  );
  const parsedInboundWebhook = useMemo(
    () =>
      isUser && !editing && !parsedCanvasFeedback && textContent
        ? parseInboundWebhookPayload(textContent)
        : null,
    [isUser, editing, parsedCanvasFeedback, textContent],
  );

  const rawInterBot = entry as { fromAgent?: unknown; toAgent?: unknown };
  const fromRef = resolvePeerRef(rawInterBot.fromAgent);
  const toRef = resolvePeerRef(rawInterBot.toAgent);
  const interBotAttr = fromRef
    ? { direction: 'from' as const, peer: fromRef }
    : toRef
      ? { direction: 'to' as const, peer: toRef }
      : null;
  const interBotPeerId =
    interBotPeerAgent?.id ?? interBotAttr?.peer.id ?? interBotAttr?.peer.name ?? '';
  const interBotPeerName =
    interBotPeerAgent?.name ?? interBotAttr?.peer.name ?? interBotAttr?.peer.id ?? '';

  // Sand gO bubble corners (18px outer / 6px tucked inner)
  const bubbleCornersClass = isUser
    ? groupedWithPrev && groupedWithNext
      ? 'rounded-[18px] rounded-tr-[6px] rounded-br-[6px]'
      : !groupedWithPrev && groupedWithNext
        ? 'rounded-[18px] rounded-br-[6px]'
        : groupedWithPrev && !groupedWithNext
          ? 'rounded-[18px] rounded-tr-[6px]'
          : 'rounded-[18px]'
    : groupedWithPrev && groupedWithNext
      ? 'rounded-[18px] rounded-tl-[6px] rounded-bl-[6px]'
      : !groupedWithPrev && groupedWithNext
        ? 'rounded-[18px] rounded-bl-[6px]'
        : groupedWithPrev && !groupedWithNext
          ? 'rounded-[18px] rounded-tl-[6px]'
          : 'rounded-[18px]';

  // Enable live streaming table segmentation so tables render directly without popping at end of stream.
  const markdownSegments = useMemo(
    () =>
      !isUser && !editing && textContent && !loneLinkMsg
        ? splitMarkdownTableSegments(textContent)
        : null,
    [isUser, editing, textContent, loneLinkMsg],
  );

  const isInsideHorizScroll = (target: EventTarget | null): boolean => {
    if (!(target instanceof HTMLElement)) return false;
    return Boolean(target.closest('.rok-table-wrap, pre, input, textarea, select'));
  };

  const clearLongPress = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleRowPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (multiSelectMode || editing || e.button !== 0 || isInsideHorizScroll(e.target)) return;
    // Only enable horizontal swipe-to-peek / swipe-to-quote on touch devices so desktop text selection never shifts the transcript.
    if (e.pointerType !== 'touch') {
      swipeStartRef.current = null;
      return;
    }
    swipeStartRef.current = { x: e.clientX, y: e.clientY, locked: null };
    const cx = e.clientX;
    const cy = e.clientY;
    clearLongPress();
    longPressTimerRef.current = setTimeout(() => {
      longPressTimerRef.current = null;
      swipeStartRef.current = null;
      openContextMenu(pointAnchor(cx, cy), isUser ? 'end' : 'start');
    }, 320);
  };

  const handleRowPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = swipeStartRef.current;
    if (!start || e.pointerType !== 'touch') return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dx) > 8 || Math.abs(dy) > 8) {
      clearLongPress();
    }
    if (!start.locked) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      start.locked = Math.abs(dx) > Math.abs(dy) * 1.2 ? 'h' : 'v';
    }
    if (start.locked !== 'h') return;
    setIsSwiping(true);
    if (dx < 0) {
      const peek = computeDampedLeftPeek(-dx);
      setSwipeX(-peek);
      onPeekSwipeChange?.(peek);
    } else if (deletable) {
      onPeekSwipeChange?.(0);
      setSwipeX(Math.min(54, dx * 0.72));
    }
  };

  const handleRowPointerEnd = (e?: React.PointerEvent<HTMLDivElement>) => {
    clearLongPress();
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start || start.locked !== 'h') {
      setIsSwiping(false);
      // Touch / mobile double-tap ❤️ quick react
      if (
        e &&
        !multiSelectMode &&
        !editing &&
        canReact &&
        (e.pointerType === 'touch' || (typeof window !== 'undefined' && window.innerWidth < 768))
      ) {
        const now = Date.now();
        const prev = lastTapRef.current;
        if (
          prev &&
          now - prev.time < 280 &&
          Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 32
        ) {
          lastTapRef.current = null;
          void handleReact('❤️');
        } else {
          lastTapRef.current = { time: now, x: e.clientX, y: e.clientY };
        }
      }
      return;
    }
    if (swipeX >= 34 && deletable) {
      handleQuote();
    }
    setIsSwiping(false);
    setSwipeX(0);
    onPeekSwipeChange?.(0);
  };

  const handleRowWheel = (_e: React.WheelEvent<HTMLDivElement>) => {
    // Desktop trackpad horizontal wheel drift must never shift the transcript left or clip bubbles.
    return;
  };

  const renderImagesBlock = (spacingClass: string) =>
    imageAtts.length > 0 ? (
      <div
        data-testid={isUser ? 'user-images-block' : 'after-bubble-images'}
        className={
          imageAtts.length >= 3
            ? spacingClass
            : `grid gap-1.5 w-full max-w-full ${
                imageAtts.length === 1
                  ? isUser
                    ? 'grid-cols-1 justify-items-end'
                    : 'grid-cols-1 justify-items-start'
                  : 'grid-cols-2 items-start'
              } ${spacingClass}`
        }
      >
        {imageAtts.length >= 3 ? (
          <ImageFanPile
            agentId={agentId}
            images={imageAtts}
            onOpenIndex={(index, resolvedUrls) => {
              const items: LightboxImageItem[] = imageAtts.map((img, i) => ({
                id: `${entry.id ?? 'img'}-${i}`,
                src: resolvedUrls[i] || (img.url ? api.transport.assetUrl(img.url) : ''),
                name: img.name,
                path: img.path,
              }));
              openLightbox(items, index);
            }}
          />
        ) : (
          imageAtts.map((img, i) => (
            <AttachmentImage
              key={`${img.path ?? img.url ?? img.name}-${i}`}
              agentId={agentId}
              path={img.path}
              src={img.url}
              name={img.name}
              width={img.width}
              height={img.height}
              onClick={(resolvedSrc) => {
                const gallery = resolveGalleryImages();
                const idx = gallery.findIndex(
                  (x) => (img.path && x.path === img.path) || x.name === img.name,
                );
                const items =
                  gallery.length > 0
                    ? gallery.map((x, j) =>
                        j === idx && resolvedSrc ? { ...x, src: resolvedSrc, agentId } : { ...x, agentId },
                      )
                    : [{ id: String(i), src: resolvedSrc, name: img.name, path: img.path, agentId }];
                openLightbox(items, Math.max(0, idx));
              }}
              onContextMenu={(e, resolvedSrc) => {
                const gallery = resolveGalleryImages();
                const idx = gallery.findIndex(
                  (x) => (img.path && x.path === img.path) || x.name === img.name,
                );
                const items =
                  gallery.length > 0
                    ? gallery.map((x, j) =>
                        j === idx && resolvedSrc ? { ...x, src: resolvedSrc, agentId } : { ...x, agentId },
                      )
                    : [{ id: String(i), src: resolvedSrc, name: img.name, path: img.path, agentId }];
                setMediaMenu({
                  kind: 'image',
                  x: e.clientX,
                  y: e.clientY,
                  name: img.name,
                  src: resolvedSrc,
                  path: img.path,
                  url: img.url,
                  onOpen: () => openLightbox(items, Math.max(0, idx)),
                });
              }}
            />
          ))
        )}
      </div>
    ) : null;

  const renderOtherAttachmentsBlock = () => (
    <>
      {otherAtts.map((att, idx) => {
        const streamUrl = buildAttachmentStreamUrl(agentId, att);
        if (isVoiceMemo && att.kind !== 'video') {
          const cacheKey = att.path || att.url || att.name;
          const cachedTranscript =
            att.transcript?.trim() ||
            transcriptCache[cacheKey] ||
            (!isUser ? textContent.trim() || undefined : undefined);
          const sortOrder =
            ((entry as { seq?: number }).seq ?? entry.timestampMs ?? 0) * 100 + idx;
          return (
            <AudioWaveformBubble
              key={idx}
              src={streamUrl}
              name={att.name}
              isUser={isUser}
              durationMs={att.durationMs}
              peaks={att.peaks}
              voiceMemo
              transcript={cachedTranscript}
              cacheKey={`${agentId}:${cacheKey}`}
              sortOrder={sortOrder}
              lang={lang}
              audioStatus={att.audioStatus}
              audioError={att.audioError}
              onRetrySynthesis={
                entry.id
                  ? () => api.retryVoiceMemo(agentId, entry.id!).then(() => undefined)
                  : undefined
              }
              onRequestTranscript={() => fetchVoiceMemoTranscript(att)}
              onDownload={streamUrl || att.path ? () => void handleDownloadFile(att) : undefined}
            />
          );
        }
        if (att.kind === 'audio') {
          const cacheKey = att.path || att.url || att.name;
          const cachedTranscript = att.transcript ?? transcriptCache[cacheKey];
          return (
            <FileAttachmentCard
              key={idx}
              name={att.name}
              mimeType={att.mimeType}
              sizeBytes={att.sizeBytes}
              durationMs={att.durationMs}
              lang={lang}
              onOpen={() =>
                setAudioNowPlayingAtt({
                  src: streamUrl,
                  name: att.name,
                  path: att.path,
                  url: att.url,
                  mimeType: att.mimeType,
                  durationMs: att.durationMs,
                  peaks: att.peaks,
                  transcript: cachedTranscript,
                })
              }
              onDownload={streamUrl || att.path ? () => void handleDownloadFile(att) : undefined}
            />
          );
        }
        if (att.kind === 'video' && streamUrl) {
          return (
            <VideoPosterTile
              key={idx}
              src={streamUrl}
              posterUrl={att.posterUrl}
              durationMs={att.durationMs}
              name={att.name}
              agentId={agentId}
              path={att.path}
              onOpen={() =>
                openLightbox(
                  [
                    {
                      id: `vid-${entry.id ?? 'v'}-${idx}`,
                      kind: 'video',
                      src: streamUrl,
                      name: att.name,
                      path: att.path,
                      posterUrl: att.posterUrl,
                      agentId,
                    },
                  ],
                  0,
                )
              }
              onContextMenu={(e) => {
                setMediaMenu({
                  kind: 'video',
                  x: e.clientX,
                  y: e.clientY,
                  name: att.name,
                  src: streamUrl,
                  path: att.path,
                  url: att.url,
                  onOpen: () =>
                    openLightbox(
                      [
                        {
                          id: `vid-${entry.id ?? 'v'}-${idx}`,
                          kind: 'video',
                          src: streamUrl,
                          name: att.name,
                          path: att.path,
                          posterUrl: att.posterUrl,
                          agentId,
                        },
                      ],
                      0,
                    ),
                });
              }}
            />
          );
        }
        const docPreviewKind = detectDocumentPreviewKind(att.name, att.mimeType);
        return (
          <FileAttachmentCard
            key={idx}
            name={att.name}
            mimeType={att.mimeType}
            sizeBytes={att.sizeBytes}
            lang={lang}
            onOpen={() => {
              if (docPreviewKind) {
                setDocPreviewAtt({
                  name: att.name,
                  mimeType: att.mimeType,
                  path: att.path,
                  url: att.url,
                  streamUrl: streamUrl || undefined,
                });
              } else {
                void handleDownloadFile(att);
              }
            }}
            onDownload={() => void handleDownloadFile(att)}
          />
        );
      })}
    </>
  );

  const replySwipeProgress = swipeX > 0 ? Math.min(1, swipeX / 34) : 0;
  const timestampPeekPx = swipeX < 0 ? Math.abs(swipeX) : 0;

  return (
    <div
      data-testid={`transcript-entry-${entry.id}`}
      data-highlighted={isHighlighted ? 'true' : undefined}
      data-enter={enterAnimation}
      onClick={() => {
        if (!multiSelectMode) return;
        if (deletable && entry.id) {
          toggleSelectEntry(entry.id);
        }
      }}
      onPointerDown={handleRowPointerDown}
      onPointerMove={handleRowPointerMove}
      onPointerUp={handleRowPointerEnd}
      onPointerCancel={() => handleRowPointerEnd()}
      onWheel={handleRowWheel}
      style={isHighlighted ? { transformOrigin: isUser ? '100% 50%' : '0% 50%' } : undefined}
      className={`group relative overflow-x-clip flex flex-col ${
        groupedWithPrev ? 'mt-2 mb-0' : 'mt-3 mb-0'
      } rounded-[16px] transition-colors ${multiSelectMode && !deletable ? 'opacity-45' : ''} ${
        isHighlighted
          ? 'ring-2 ring-[var(--rok-blue-accent)] bg-[var(--rok-blue-accent)]/8 px-1.5 py-1 rok-anchor-highlight'
          : ''
      }`}
    >
      {/* Inter-bot attribution is rendered solely as centered agent-comm-group rows in TranscriptList */}

      {/* Right-swipe reply cue */}
      {replySwipeProgress > 0 && (
        <div
          aria-hidden="true"
          style={{
            opacity: replySwipeProgress,
            transform: `translateY(-50%) scale(${0.4 + 0.6 * replySwipeProgress})`,
          }}
          className="pointer-events-none absolute left-1 top-1/2 w-7 h-7 rounded-full bg-[var(--rok-bg-card)] border border-[var(--rok-border)] shadow-xs flex items-center justify-center text-[var(--rok-blue-accent)]"
        >
          <Reply className="w-3.5 h-3.5" />
        </div>
      )}

      {/* Swipe-left right-margin timestamp peek (shared ClockLane CSS var + row swipe) */}
      {entry.timestampMs && (
        <div
          data-testid="row-timestamp-peek"
          aria-hidden={timestampPeekPx < 8}
          style={{
            opacity:
              swipeX < 0
                ? Math.min(1, timestampPeekPx / 36)
                : ('var(--rok-peek-opacity, 0)' as unknown as number),
            transition: isSwiping ? 'none' : 'opacity 435ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
          className="pointer-events-none absolute right-1 top-1/2 -translate-y-1/2 text-[11.5px] text-[var(--rok-text-muted)] tabular-nums select-none"
        >
          {formatExactClock(entry.timestampMs, timeZone)}
        </div>
      )}

      <div
        style={
          swipeX !== 0 || isSwiping
            ? {
                transform: `translateX(${swipeX}px)`,
                transition: isSwiping ? 'none' : 'transform 435ms cubic-bezier(0.22, 1, 0.36, 1)',
              }
            : undefined
        }
        className={`flex items-end gap-2 w-full ${
          isUser ? 'justify-end' : 'justify-start'
        }`}
      >
      {multiSelectMode && (
        <button
          type="button"
          disabled={!deletable}
          onClick={(e) => {
            e.stopPropagation();
            if (deletable && entry.id) toggleSelectEntry(entry.id);
          }}
          className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 mb-2 ${
            selected
              ? 'bg-[var(--rok-blue-accent)] border-[var(--rok-blue-accent)] text-white'
              : 'border-[var(--rok-border)] bg-[var(--rok-bg-card)]'
          }`}
        >
          {selected && <Check className="w-3 h-3" />}
        </button>
      )}

      <div
        className={`flex w-full min-w-0 items-center gap-1.5 ${
          isUser ? 'justify-end' : 'justify-start'
        }`}
      >
        {/* Desktop hover toolbar (left of user bubble, 82px trailing clearance) */}
        {isUser && !multiSelectMode && (
          <div
            data-testid="msg-hover-clearance-user"
            className="hidden sm:flex min-w-[82px] justify-end shrink-0 items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity"
          >
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => openMenuFromButton(e, false)}
              aria-label="More"
              className="w-6 h-6 flex items-center justify-center text-[#8e8e93] hover:text-[#1c1c1c] dark:hover:text-white transition-colors cursor-pointer"
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>
            {deletable && (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handleQuote()}
                aria-label="Quote"
                className="w-6 h-6 flex items-center justify-center text-[#8e8e93] hover:text-[#1c1c1c] dark:hover:text-white transition-colors cursor-pointer"
              >
                <Reply className="w-4 h-4" />
              </button>
            )}
            {canReact && (
              <button
                type="button"
                data-testid="msg-react-btn"
                onClick={(e) => openMenuFromButton(e, true)}
                aria-label="React"
                className="w-6 h-6 flex items-center justify-center text-[#8e8e93] hover:text-[#1c1c1c] dark:hover:text-white transition-colors cursor-pointer"
              >
                <Smile className="w-4 h-4" />
              </button>
            )}
          </div>
        )}

        <div
          className={`flex flex-col min-w-0 ${
            isUser ? 'items-end gap-1.5 max-w-[min(78%,600px)]' : 'items-start max-w-[min(86%,680px)]'
          }`}
        >
          {showGroupSpeakerName && senderLabel && (
            <div
              data-testid="group-speaker-header"
              className="flex items-center gap-1.5 mb-1 pl-0.5"
            >
              <div
                data-testid={`group-speaker-avatar-${matchedAuthor?.id ?? authorId ?? senderLabel}`}
                className="shrink-0"
              >
                <RokBotLivingAvatar
                  id={matchedAuthor?.id ?? authorId ?? senderLabel}
                  name={senderLabel}
                  avatarStyle={(matchedAuthor as { avatarStyle?: string } | undefined)?.avatarStyle}
                  avatarShape={(matchedAuthor as { avatarShape?: string } | undefined)?.avatarShape}
                  avatarColor={(matchedAuthor as { avatarColor?: string } | undefined)?.avatarColor}
                  avatarUrl={matchedAuthor?.avatarUrl}
                  avatarDataUrl={matchedAuthor?.avatarDataUrl}
                  avatarVersion={(matchedAuthor as { avatarVersion?: string | number | null } | undefined)?.avatarVersion}
                  idleAnimated={false}
                  size={20}
                />
              </div>
              <span
                data-testid="group-speaker-name"
                style={
                  effectiveBotColorInChat && botColorHex ? { color: botColorHex } : undefined
                }
                className="text-[12px] font-semibold text-[var(--rok-text-secondary)]"
              >
                {senderLabel}
              </span>
            </div>
          )}

          {isUser && otherAtts.length > 0 && renderOtherAttachmentsBlock()}

          {/* ReplyQuote OUTSIDE above bubble */}
          {quotedTarget && (
            <button
              type="button"
              data-testid={`reply-quote-${entry.id}`}
              onClick={() => replyToId && onJumpToEntry?.(replyToId)}
              style={
                !isUser && effectiveBotColorInChat && botColorHex
                  ? { borderLeftColor: botColorHex }
                  : undefined
              }
              className="mb-1 max-w-[252px] text-left pl-2.5 pr-2 py-1 rounded-[10px] bg-[var(--rok-bg-surface-2)]/75 border-l-2 border-[var(--rok-blue-accent)] text-[12px] text-[var(--rok-text-secondary)] line-clamp-2 cursor-pointer hover:bg-[var(--rok-bg-surface-2)] transition"
            >
              {quotedExcerpt || '[Message]'}
            </button>
          )}

          <div
            ref={bubbleContentRef}
            onMouseUp={handleBubbleMouseUp}
            className={`w-full flex flex-col min-w-0 ${isUser ? 'items-end gap-1.5' : 'items-start'}`}
          >
          {isUser ? (
            <>
              {hasUserTextBubble && !loneLinkMsg && (
                parsedCanvasFeedback ? (
                  <div
                    data-context-selected={isContextActive ? 'true' : undefined}
                    onContextMenu={(e) => {
                      if (multiSelectMode) return;
                      e.preventDefault();
                      e.stopPropagation();
                      openContextMenu(pointAnchor(e.clientX, e.clientY), 'end');
                    }}
                    className={`max-w-full min-w-0 ${userContextBgClass}`}
                  >
                    <CanvasFeedbackCard
                      feedback={parsedCanvasFeedback}
                      highlightQuery={highlightQuery}
                    />
                    {isEdited && (
                      <div className="mt-1 text-[10.5px] opacity-65 text-right">
                        {bi('已编辑', 'edited', lang)}
                      </div>
                    )}
                  </div>
                ) : parsedInboundWebhook ? (
                  <div
                    data-context-selected={isContextActive ? 'true' : undefined}
                    onContextMenu={(e) => {
                      if (multiSelectMode) return;
                      e.preventDefault();
                      e.stopPropagation();
                      openContextMenu(pointAnchor(e.clientX, e.clientY), 'end');
                    }}
                    className={`max-w-full min-w-0 ${userContextBgClass}`}
                  >
                    <InboundWebhookCard
                      webhook={parsedInboundWebhook}
                      highlightQuery={highlightQuery}
                    />
                    {isEdited && (
                      <div className="mt-1 text-[10.5px] opacity-65 text-right">
                        {bi('已编辑', 'edited', lang)}
                      </div>
                    )}
                  </div>
                ) : (
                <div
                  data-context-selected={isContextActive ? 'true' : undefined}
                  onContextMenu={(e) => {
                    if (multiSelectMode) return;
                    e.preventDefault();
                    e.stopPropagation();
                    openContextMenu(pointAnchor(e.clientX, e.clientY), 'end');
                  }}
                  className={`rok-go-bubble rok-user-bubble max-w-full min-w-0 ${bubbleCornersClass} px-3.5 py-2 bg-[var(--rok-user-bubble)] text-[var(--rok-user-bubble-text)] ${userContextBgClass}`}
                >
                  {editing ? (
                    <div data-testid={`edit-message-form-${entry.id}`} className="space-y-2 min-w-[240px]">
                      <textarea
                        data-testid={`edit-message-input-${entry.id}`}
                        value={editDraft}
                        onChange={(e) => setEditDraft(e.target.value)}
                        rows={3}
                        autoFocus
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.preventDefault();
                            setEditing(false);
                          } else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                            e.preventDefault();
                            void handleSaveEdit(true);
                          }
                        }}
                        className="w-full p-2 rounded-[10px] bg-white/15 text-inherit text-[14.5px] leading-[1.45] outline-none resize-y border border-white/25"
                      />
                      <div className="flex items-center justify-end gap-1.5 text-[12px]">
                        <button
                          type="button"
                          data-testid={`edit-message-cancel-${entry.id}`}
                          disabled={editBusy}
                          onClick={() => setEditing(false)}
                          className="h-7 px-2.5 rounded-full bg-white/15 hover:bg-white/25 cursor-pointer"
                        >
                          {bi('取消', 'Cancel', lang)}
                        </button>
                        <button
                          type="button"
                          data-testid={`edit-message-save-only-${entry.id}`}
                          disabled={editBusy || !editDraft.trim()}
                          onClick={() => void handleSaveEdit(false)}
                          className="h-7 px-2.5 rounded-full bg-white/20 hover:bg-white/30 cursor-pointer disabled:opacity-40"
                        >
                          {bi('仅保存', 'Save', lang)}
                        </button>
                        <button
                          type="button"
                          data-testid={`edit-message-save-rerun-${entry.id}`}
                          disabled={editBusy || !editDraft.trim()}
                          onClick={() => void handleSaveEdit(true)}
                          className="h-7 px-3 rounded-full bg-white text-black font-semibold hover:opacity-90 cursor-pointer disabled:opacity-40"
                        >
                          {bi('保存并重新生成', 'Save & Rerun', lang)}
                        </button>
                      </div>
                    </div>
                  ) : (
                    textContent && (
                      <div className="text-[17px] leading-[24px] md:text-[15px] md:leading-[22px] tracking-[0.01em] whitespace-pre-wrap break-words select-text cursor-text">
                        <UserTextWithMentions text={textContent} highlightQuery={highlightQuery} />
                      </div>
                    )
                  )}
                  {isEdited && !editing && (
                    <div className="mt-1 text-[10.5px] opacity-65 text-right">
                      {bi('已编辑', 'edited', lang)}
                    </div>
                  )}
                </div>
                )
              )}
              {/* AfterBubbleImages BELOW user bubble */}
              {renderImagesBlock('mt-0.5')}
            </>
          ) : (
            <>
              {otherAtts.length > 0 && (
                <div className="mb-1.5 space-y-1.5">{renderOtherAttachmentsBlock()}</div>
              )}

              {editing ? (
                <div
                  className={`max-w-full min-w-0 ${bubbleCornersClass} px-3.5 py-2 bg-[var(--sand-transcript-bubble-agent-fill,var(--rok-assistant-bubble))] text-[var(--rok-assistant-bubble-text)]`}
                >
                  <div data-testid={`edit-message-form-${entry.id}`} className="space-y-2 min-w-[240px]">
                    <textarea
                      data-testid={`edit-message-input-${entry.id}`}
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      rows={3}
                      autoFocus
                      className="w-full p-2 rounded-[10px] bg-black/5 dark:bg-white/10 text-inherit text-[14.5px] leading-[1.45] outline-none resize-y border border-[var(--rok-border)]"
                    />
                    <div className="flex items-center justify-end gap-1.5 text-[12px]">
                      <button
                        type="button"
                        data-testid={`edit-message-cancel-${entry.id}`}
                        disabled={editBusy}
                        onClick={() => setEditing(false)}
                        className="h-7 px-2.5 rounded-full bg-[var(--rok-bg-surface-2)] cursor-pointer"
                      >
                        {bi('取消', 'Cancel', lang)}
                      </button>
                      <button
                        type="button"
                        data-testid={`edit-message-save-only-${entry.id}`}
                        disabled={editBusy || !editDraft.trim()}
                        onClick={() => void handleSaveEdit(false)}
                        className="h-7 px-2.5 rounded-full bg-[var(--rok-bg-surface-2)] cursor-pointer disabled:opacity-40"
                      >
                        {bi('仅保存', 'Save', lang)}
                      </button>
                      <button
                        type="button"
                        data-testid={`edit-message-save-rerun-${entry.id}`}
                        disabled={editBusy || !editDraft.trim()}
                        onClick={() => void handleSaveEdit(true)}
                        className="h-7 px-3 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] font-semibold cursor-pointer disabled:opacity-40"
                      >
                        {bi('保存并重新生成', 'Save & Rerun', lang)}
                      </button>
                    </div>
                  </div>
                </div>
              ) : loneLinkMsg || (!isUser && isVoiceMemo && otherAtts.some((a) => a.kind !== 'video')) ? null : markdownSegments && markdownSegments.length > 0 ? (
                <StreamingHeightBubble streaming={isStreaming} className="max-w-full min-w-0 space-y-1.5">
                  {markdownSegments.map((seg, segIdx) =>
                    seg.type === 'table' ? (
                      <MarkdownContent
                        key={`tbl-${segIdx}`}
                        content={seg.content}
                        streaming={isStreaming}
                        highlightQuery={highlightQuery}
                        onReplyCode={handleReplyCode}
                      />
                    ) : (
                      <div
                        key={`md-${segIdx}`}
                        data-context-selected={isContextActive ? 'true' : undefined}
                        onContextMenu={(e) => {
                          if (multiSelectMode) return;
                          e.preventDefault();
                          e.stopPropagation();
                          openContextMenu(pointAnchor(e.clientX, e.clientY), 'start');
                        }}
                        className={`rok-go-bubble max-w-full min-w-0 ${bubbleCornersClass} px-3.5 py-2.5 bg-[var(--sand-transcript-bubble-agent-fill,var(--rok-assistant-bubble))] text-[var(--rok-assistant-bubble-text)] select-text cursor-text ${assistantContextBgClass}`}
                      >
                        <MarkdownContent
                          content={seg.content}
                          streaming={isStreaming}
                          highlightQuery={highlightQuery}
                          onReplyCode={handleReplyCode}
                        />
                        {isEdited && segIdx === markdownSegments.length - 1 && (
                          <div className="mt-1 text-[10.5px] opacity-65 text-right">
                            {bi('已编辑', 'edited', lang)}
                          </div>
                        )}
                      </div>
                    ),
                  )}
                </StreamingHeightBubble>
              ) : (
                textContent && (
                  <StreamingHeightBubble
                    streaming={isStreaming}
                    onContextMenu={(e) => {
                      if (multiSelectMode) return;
                      e.preventDefault();
                      e.stopPropagation();
                      openContextMenu(pointAnchor(e.clientX, e.clientY), 'start');
                    }}
                    className={`rok-go-bubble max-w-full min-w-0 ${bubbleCornersClass} px-3.5 py-2.5 bg-[var(--sand-transcript-bubble-agent-fill,var(--rok-assistant-bubble))] text-[var(--rok-assistant-bubble-text)] ${assistantContextBgClass}`}
                  >
                    <MarkdownContent
                      content={textContent}
                      streaming={isStreaming}
                      highlightQuery={highlightQuery}
                      onReplyCode={handleReplyCode}
                    />
                    {isEdited && (
                      <div className="mt-1 text-[10.5px] opacity-65 text-right">
                        {bi('已编辑', 'edited', lang)}
                      </div>
                    )}
                  </StreamingHeightBubble>
                )
              )}

              {/* Inline Canvas Preview Cards */}
              {canvasTargets.map((ct) => (
                <CanvasPreviewCard key={ct.id} target={ct} />
              ))}

              {/* AfterBubbleImages OUTSIDE below assistant bubble */}
              {renderImagesBlock('mt-1.5')}
            </>
          )}
          </div>
          {previewUrls.length > 0 && !editing && (
            <div className="w-full space-y-1.5">
              {previewUrls.map((u) => (
                <LinkPreviewCard key={u} url={u} fullWidth={loneLinkMsg} fallbackToCompactUrl={loneLinkMsg} />
              ))}
            </div>
          )}
          <ReactionPills
            pills={reactionPills}
            onToggle={handleReact}
            align={isUser ? 'end' : 'start'}
          />
        </div>

        {/* Desktop hover toolbar (right of assistant bubble, 82px trailing clearance) */}
        {!isUser && !multiSelectMode && (
          <div
            data-testid="msg-hover-clearance-assistant"
            className="hidden sm:flex min-w-[82px] shrink-0 items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity"
          >
            {canReact && (
              <button
                type="button"
                data-testid="msg-react-btn"
                onClick={(e) => openMenuFromButton(e, true)}
                aria-label="React"
                className="w-6 h-6 flex items-center justify-center text-[#8e8e93] hover:text-[#1c1c1c] dark:hover:text-white transition-colors cursor-pointer"
              >
                <Smile className="w-4 h-4" />
              </button>
            )}
            {deletable && (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handleQuote()}
                aria-label="Quote"
                className="w-6 h-6 flex items-center justify-center text-[#8e8e93] hover:text-[#1c1c1c] dark:hover:text-white transition-colors cursor-pointer"
              >
                <Reply className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => openMenuFromButton(e, false)}
              aria-label="More"
              className="w-6 h-6 flex items-center justify-center text-[#8e8e93] hover:text-[#1c1c1c] dark:hover:text-white transition-colors cursor-pointer"
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
      </div>

      {/* Floating selection quick-quote/copy toolbar */}
      {selectionToolbar && !isContextActive && !editing && !multiSelectMode && typeof document !== 'undefined' &&
        createPortal(
          (() => {
            const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
            const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
            const pos = computeSelectionToolbarPosition(
              selectionToolbar.anchor,
              { width: 156, height: 34 },
              { width: vw, height: vh },
            );
            return (
              <div
                ref={selectionToolbarRef}
                data-testid="selection-quote-toolbar"
                style={{ left: pos.left, top: pos.top }}
                onMouseDown={(e) => e.preventDefault()}
                className="rok-menu-opaque fixed z-[65] h-[34px] px-1 rounded-full flex items-center gap-0.5 text-[12.5px] font-medium"
              >
                <button
                  type="button"
                  data-testid="selection-quote-btn"
                  onClick={() => handleQuote(selectionToolbar.text)}
                  className="h-7 px-2.5 rounded-full flex items-center gap-1.5 text-[var(--rok-text-primary)] hover:bg-[var(--rok-bg-surface-2)] transition-colors cursor-pointer"
                >
                  <Reply className="w-3.5 h-3.5" />
                  <span>{bi('引用', 'Quote', lang)}</span>
                </button>
                <div className="w-px h-3.5 bg-[var(--rok-border-subtle)]" />
                <button
                  type="button"
                  data-testid="selection-copy-btn"
                  onClick={() => void handleCopy(selectionToolbar.text)}
                  className="h-7 px-2.5 rounded-full flex items-center gap-1.5 text-[var(--rok-text-primary)] hover:bg-[var(--rok-bg-surface-2)] transition-colors cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{bi('复制', 'Copy', lang)}</span>
                </button>
              </div>
            );
          })(),
          document.body,
        )}

      {/* Anchored action popover */}
      {isContextActive && contextMenu && (
        <MessagePopover
          anchor={contextMenu.anchor}
          align={contextMenu.align}
          activeEmojis={reactionPills.filter((p) => p.mine).map((p) => p.emoji)}
          actions={menuActions}
          reactionsOnly={Boolean(contextMenu.reactionsOnly)}
          onReact={canReact ? handleReact : () => undefined}
          onClose={closeContextMenu}
          moreLabel={bi('更多表情', 'More reactions', lang)}
        />
      )}

      <TranscriptEntryModals
        agentId={agentId}
        audioNowPlayingAtt={audioNowPlayingAtt}
        confirmDeleteOpen={confirmDeleteOpen}
        currentAgentName={currentAgentName}
        deleteSingleEntry={deleteSingleEntry}
        docPreviewAtt={docPreviewAtt}
        enterMultiSelect={enterMultiSelect}
        entry={entry}
        fullscreenReaderOpen={fullscreenReaderOpen}
        handleCopy={handleCopy}
        handleDownloadFile={handleDownloadFile}
        handleReadAloud={handleReadAloud}
        highlightQuery={highlightQuery}
        isUser={isUser}
        lang={lang}
        loadVoiceMemoTranscript={loadVoiceMemoTranscript}
        mediaMenu={mediaMenu}
        pushToast={pushToast}
        senderLabel={senderLabel}
        setAudioNowPlayingAtt={setAudioNowPlayingAtt}
        setConfirmDeleteOpen={setConfirmDeleteOpen}
        setDocPreviewAtt={setDocPreviewAtt}
        setFullscreenReaderOpen={setFullscreenReaderOpen}
        setMediaMenu={setMediaMenu}
        setQuote={setQuote}
        setTranscriptModal={setTranscriptModal}
        textContent={textContent}
        transcriptModal={transcriptModal}
      />
    </div>
  );
};

export const TranscriptEntryCard = React.memo(TranscriptEntryCardInner);
TranscriptEntryCard.displayName = 'TranscriptEntryCard';
