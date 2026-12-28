import { type AgentSummary } from '@rokbot/protocol';
import React from 'react';
import { Bot, CheckCircle2, ChevronDown, Loader2, Monitor, Sparkles, XCircle } from 'lucide-react';
import { type HandoffTranscriptEntry, type SubagentTranscriptEntry, type ToolResultTranscriptEntry } from '@rokbot/protocol';
import { bi } from '@/lib/i18n';
import { useRosterStore } from '@/stores/roster-store';
import { type LightboxImageItem, type RightPanelTab } from '@/stores/ui-store';
import { api } from '@/transport';
import { RokBotLivingAvatar } from '@/components/common/LivingAvatar';
import { RichDomainCard } from '../cards/RichDomainCard';
import { MarkdownContent } from '../MarkdownContent';
import type { AgentExchangeTarget } from '../AgentExchangeDrawer';
import type { TranscriptEntry } from '@rokbot/protocol';
import type { Lang } from '@/lib/i18n';
import { extractToolScreenshotUrl, resolvePeerRef, type RenderRowItem } from './helpers';
import { StreamingHeightBubble } from './RichPreviewCards';
import { SizedStreamImage, AttachmentImage } from './MediaAttachments';

export interface ToolMediaEntryCardProps {
  agentId: string;
  item: RenderRowItem;
  multiSelectMode: boolean;
  openLightbox: (images: LightboxImageItem[], index?: number, opts?: { selectMode?: boolean; }) => void;
  resolveGalleryImages: () => LightboxImageItem[];
}

export const ToolMediaEntryCard: React.FC<ToolMediaEntryCardProps> = ({
  agentId,
  item,
  multiSelectMode,
  openLightbox,
  resolveGalleryImages,
}) => {
  if (item.kind === 'tool-media') {
    return (
      <div className={`my-1.5 ${multiSelectMode ? 'opacity-50' : ''}`}>
        <button
          type="button"
          data-testid={`tool-screenshot-${item.id}`}
          onClick={() => {
            const gallery = resolveGalleryImages();
            const matchedIdx = gallery.findIndex(
              (img) => img.id === `tool-${item.id}` || img.src === item.imageUrl,
            );
            if (matchedIdx >= 0) {
              openLightbox(gallery, matchedIdx);
            } else {
              openLightbox(
                [{ id: `tool-${item.id}`, src: item.imageUrl, name: item.name, agentId }],
                0,
              );
            }
          }}
          className="block rounded-[14px] overflow-hidden border border-[var(--rok-border)] cursor-zoom-in shadow-xs"
        >
          <SizedStreamImage src={item.imageUrl} alt={item.name} />
        </button>
      </div>
    );
  }
};

export interface AgentCommGroupCardProps {
  agentId: string;
  commPeerMenuOpen: boolean;
  item: RenderRowItem;
  lang: Lang;
  openAgentExchange: (target: AgentExchangeTarget) => void;
  setCommPeerMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
}

export const AgentCommGroupCard: React.FC<AgentCommGroupCardProps> = ({
  agentId,
  commPeerMenuOpen,
  item,
  lang,
  openAgentExchange,
  setCommPeerMenuOpen,
}) => {
  if (item.kind === 'agent-comm-group') {
    const allAgentsNow = useRosterStore.getState().agents;
    const peers = new Map<string, { id: string; name: string; direction: 'from' | 'to'; agent?: AgentSummary }>();
    for (const e of item.entries) {
      const raw = e as { fromAgent?: unknown; toAgent?: unknown };
      const ref = resolvePeerRef(raw.fromAgent) ?? resolvePeerRef(raw.toAgent);
      if (!ref) continue;
      const dir: 'from' | 'to' = resolvePeerRef(raw.fromAgent) ? 'from' : 'to';
      const matched = allAgentsNow.find(
        (a) => (ref.id && a.id === ref.id) || (ref.name && a.name === ref.name),
      );
      const pid = matched?.id ?? ref.id ?? ref.name ?? '';
      const pname = matched?.name ?? ref.name ?? ref.id ?? '';
      if (!pname) continue;
      const key = pid || pname;
      if (!peers.has(key)) {
        peers.set(key, { id: pid, name: pname, direction: dir, agent: matched });
      }
    }
    const peerList = Array.from(peers.values());
    if (peerList.length === 0) return null;
    const stackPeers = peerList.slice(0, 3);
    const allFrom = peerList.every((p) => p.direction === 'from');
    const summaryText =
      peerList.length === 1
        ? item.entries.length > 1
          ? bi(
              `${item.entries.length} 条消息，与 ${peerList[0]!.name}`,
              `${item.entries.length} messages with ${peerList[0]!.name}`,
              lang,
            )
          : `${allFrom ? bi('消息来自', 'From', lang) : bi('已发消息给', 'Messaged', lang)} ${peerList[0]!.name}`
        : bi(
            `${item.entries.length} 条消息，与 ${peerList[0]!.name} 等 ${peerList.length} 个 Bot`,
            `${item.entries.length} messages with ${peerList[0]!.name} +${peerList.length - 1}`,
            lang,
          );

    return (
      <>
        <div
          data-testid={`agent-comm-group-${item.id}`}
          className="relative my-2 flex flex-col items-center justify-center"
        >
          <button
            type="button"
            data-testid={`agent-comm-row-btn-${item.id}`}
            onClick={() => {
              if (peerList.length === 1) {
                const p = peerList[0]!;
                openAgentExchange({ agentId, peerAgentId: p.id, peerName: p.name });
              } else {
                setCommPeerMenuOpen((o) => !o);
              }
            }}
            className="inline-flex items-center gap-2 px-2 py-0.5 text-[13px] text-[var(--rok-text-secondary)] hover:text-[var(--rok-text-primary)] cursor-pointer transition-colors"
          >
            <span className="inline-flex items-center">
              {stackPeers.map((p, idx) => (
                <span
                  key={p.id || p.name}
                  className={idx > 0 ? '-ml-[5px] rounded-full ring-2 ring-[var(--rok-bg-paper)]' : 'rounded-full'}
                >
                  <RokBotLivingAvatar
                    id={p.id || p.name}
                    name={p.name}
                    avatarStyle={(p.agent as { avatarStyle?: string } | undefined)?.avatarStyle}
                    avatarShape={(p.agent as { avatarShape?: string } | undefined)?.avatarShape}
                    avatarColor={(p.agent as { avatarColor?: string } | undefined)?.avatarColor}
                    avatarUrl={p.agent?.avatarUrl}
                    avatarDataUrl={p.agent?.avatarDataUrl}
                    avatarVersion={(p.agent as { avatarVersion?: string | number | null } | undefined)?.avatarVersion}
                    idleAnimated={false}
                    size={18}
                  />
                </span>
              ))}
            </span>
            <span>{summaryText}</span>
          </button>

          {commPeerMenuOpen && peerList.length > 1 && (
            <div
              data-testid={`agent-comm-peer-menu-${item.id}`}
              className="rok-menu-opaque rok-pop-spring mt-1.5 z-20 min-w-[180px] rounded-[14px] p-1"
            >
              {peerList.map((p) => (
                <button
                  key={p.id || p.name}
                  type="button"
                  onClick={() => {
                    setCommPeerMenuOpen(false);
                    openAgentExchange({ agentId, peerAgentId: p.id, peerName: p.name });
                  }}
                  className="w-full px-2.5 py-1.5 rounded-[10px] flex items-center gap-2 text-left text-[13px] hover:bg-[var(--rok-bg-surface-2)] cursor-pointer"
                >
                  <RokBotLivingAvatar
                    id={p.id || p.name}
                    name={p.name}
                    avatarStyle={(p.agent as { avatarStyle?: string } | undefined)?.avatarStyle}
                    avatarShape={(p.agent as { avatarShape?: string } | undefined)?.avatarShape}
                    avatarColor={(p.agent as { avatarColor?: string } | undefined)?.avatarColor}
                    avatarUrl={p.agent?.avatarUrl}
                    avatarDataUrl={p.agent?.avatarDataUrl}
                    avatarVersion={(p.agent as { avatarVersion?: string | number | null } | undefined)?.avatarVersion}
                    idleAnimated={false}
                    size={18}
                  />
                  <span className="truncate font-medium text-[var(--rok-text-primary)]">{p.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </>
    );
  }
};

export interface ReasoningEntryCardProps {
  entry: TranscriptEntry | { [x: string]: unknown; kind: string; id?: string; seq?: number; timestampMs?: number };
  lang: Lang;
  multiSelectMode: boolean;
  setThinkingOpen: React.Dispatch<React.SetStateAction<boolean>>;
  thinkingOpen: boolean;
}

export const ReasoningEntryCard: React.FC<ReasoningEntryCardProps> = ({
  entry,
  lang,
  multiSelectMode,
  setThinkingOpen,
  thinkingOpen,
}) => {
  if (entry.kind === 'reasoning') {
    const r = entry as { content?: string; text?: string; isStreaming?: boolean; durationMs?: number };
    const text = r.content ?? r.text ?? '';
    const secs = r.durationMs ? Math.max(1, Math.round(r.durationMs / 1000)) : null;
    return (
      <div
        data-testid={`reasoning-card-${entry.id}`}
        className={`my-1.5 ${multiSelectMode ? 'opacity-50' : ''}`}
      >
        <div className="inline-block max-w-full bg-[var(--rok-tool-bubble)] rounded-[14px] border border-[var(--rok-border)] overflow-hidden">
          <button
            type="button"
            onClick={() => setThinkingOpen((o) => !o)}
            className="px-3 py-1.5 flex items-center gap-2 text-[12.5px] font-medium text-[var(--rok-text-secondary)] cursor-pointer"
          >
            <Sparkles
              data-testid={`reasoning-sparkles-${entry.id}`}
              className={`w-3.5 h-3.5 text-[var(--rok-blue-accent)] ${r.isStreaming ? 'animate-pulse' : ''}`}
            />
            <span>
              {r.isStreaming
                ? bi('思考中…', 'Thinking…', lang)
                : secs
                  ? bi(`已思考 ${secs}s`, `Thought for ${secs}s`, lang)
                  : bi('思考过程', 'Thinking', lang)}
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform duration-200 ${thinkingOpen ? 'rotate-180' : ''}`}
            />
          </button>
          <div className="rok-accordion" data-open={thinkingOpen ? 'true' : 'false'}>
            <div className="rok-accordion-inner">
              {thinkingOpen && (
                <div
                  data-testid={`reasoning-body-${entry.id}`}
                  className="px-3 py-2 border-t border-[var(--rok-border)] text-[13px] text-[var(--rok-text-secondary)] [&_.rok-prose]:text-[13px] [&_.rok-prose]:leading-[1.55]"
                >
                  <MarkdownContent content={text} streaming={Boolean(r.isStreaming)} />
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }
};

export interface HandoffEntryCardProps {
  agentId: string;
  entry: TranscriptEntry | { [x: string]: unknown; kind: string; id?: string; seq?: number; timestampMs?: number };
  lang: Lang;
  onOpenDetailTab: ((tab: RightPanelTab) => void) | undefined;
  openComputerModal: (agentId: string, opts?: { initialInteractive?: boolean; windowIndex?: number; }) => void;
}

export const HandoffEntryCard: React.FC<HandoffEntryCardProps> = ({
  agentId,
  entry,
  lang,
  onOpenDetailTab,
  openComputerModal,
}) => {
  if (entry.kind === 'handoff') {
    const h = entry as HandoffTranscriptEntry & {
      screenshotUrl?: string;
      snapshotUrl?: string;
      thumbnailUrl?: string;
      previewUrl?: string;
    };
    const isResolved = Boolean(h.resolved || h.status === 'resolved');
    const rawSnapshot = h.snapshotUrl ?? h.screenshotUrl ?? h.thumbnailUrl ?? h.previewUrl;
    const snapshotSrc = rawSnapshot ? api.transport.assetUrl(rawSnapshot) : undefined;
    const handleTakeOver = () => {
      if (onOpenDetailTab) {
        onOpenDetailTab('computer');
      } else {
        openComputerModal(agentId, { initialInteractive: true });
      }
    };
    return (
      <div
        data-testid={`handoff-card-${entry.id}`}
        className="my-2 p-3.5 rounded-[var(--rok-radius-card)] bg-[var(--rok-bg-card)] border border-[var(--rok-border)] space-y-2.5 shadow-xs"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-[10px] bg-[var(--rok-blue-accent)]/12 text-[var(--rok-blue-accent)] flex items-center justify-center shrink-0">
              <Monitor className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-[14px] font-semibold">
                  {bi('请求接管电脑', 'Computer takeover requested', lang)}
                </span>
                {isResolved && (
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-muted)]">
                    {bi('已结束', 'Resolved', lang)}
                  </span>
                )}
              </div>
              <div className="text-[12.5px] text-[var(--rok-text-secondary)] line-clamp-2">
                {h.reason || bi('点击右侧「接管电脑」即可查看并操作实时桌面', 'Click "Take over" to open the live desktop view', lang)}
              </div>
            </div>
          </div>
          <button
            type="button"
            data-testid={`handoff-takeover-${entry.id}`}
            onClick={handleTakeOver}
            className="h-8 px-3.5 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-[12.5px] font-semibold shrink-0 cursor-pointer hover:opacity-90"
          >
            {isResolved ? bi('打开云电脑', 'Open Cloud Computer', lang) : bi('接管电脑', 'Take over', lang)}
          </button>
        </div>
        {snapshotSrc && (
          <button
            type="button"
            data-testid={`handoff-snapshot-${entry.id}`}
            onClick={handleTakeOver}
            className="block w-full rounded-[12px] overflow-hidden border border-[var(--rok-border)] cursor-pointer hover:opacity-95 transition"
          >
            <img
              src={snapshotSrc}
              alt={bi('桌面快照', 'Desktop snapshot', lang)}
              className="w-full max-h-44 object-cover"
            />
          </button>
        )}
      </div>
    );
  }
};

export interface SubagentEntryCardProps {
  agentId: string;
  entry: TranscriptEntry | { [x: string]: unknown; kind: string; id?: string; seq?: number; timestampMs?: number };
  lang: Lang;
  openAgentExchange: (target: AgentExchangeTarget) => void;
  setSubagentOpen: React.Dispatch<React.SetStateAction<boolean>>;
  subagentOpen: boolean;
}

export const SubagentEntryCard: React.FC<SubagentEntryCardProps> = ({
  agentId,
  entry,
  lang,
  openAgentExchange,
  setSubagentOpen,
  subagentOpen,
}) => {
  if (entry.kind === 'subagent') {
    const sub = entry as SubagentTranscriptEntry;
    const isRunningSub = sub.status === 'running';
    const isErrorSub = sub.status === 'error' || sub.status === 'failed' || sub.status === 'cancelled';
    const statusLabel =
      sub.status === 'running'
        ? bi('运行中', 'Running', lang)
        : sub.status === 'done' || sub.status === 'completed'
          ? bi('已完成', 'Done', lang)
          : sub.status === 'cancelled'
            ? bi('已取消', 'Cancelled', lang)
            : bi('失败', 'Failed', lang);
    const peerTarget: AgentExchangeTarget = {
      agentId,
      peerAgentId: sub.subagentId || sub.workId,
      peerName: sub.name || sub.title,
    };

    return (
      <>
        <div data-testid={`subagent-card-${entry.id}`} className="my-1.5">
          <div className="inline-block max-w-full bg-[var(--rok-tool-bubble)] rounded-[14px] border border-[var(--rok-border)] overflow-hidden">
            <div className="px-3 py-1.5 flex items-center gap-2 text-[12.5px] font-medium">
              <button
                type="button"
                data-testid={`subagent-open-exchange-${entry.id}`}
                onClick={() => openAgentExchange(peerTarget)}
                className="flex items-center gap-2 min-w-0 text-left hover:opacity-80 cursor-pointer transition"
              >
                <Bot className="w-3.5 h-3.5 text-[var(--rok-blue-accent)] shrink-0" />
                <span className="truncate">{sub.name || sub.title}</span>
                <span
                  data-testid={`subagent-status-${entry.id}`}
                  className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded-full bg-[var(--rok-bg-card)] text-[var(--rok-text-muted)] shrink-0"
                >
                  {isRunningSub ? (
                    <Loader2 className="w-3 h-3 animate-spin text-[var(--rok-blue-accent)]" />
                  ) : isErrorSub ? (
                    <XCircle className="w-3 h-3 text-[var(--rok-danger)]" />
                  ) : (
                    <CheckCircle2 className="w-3 h-3 text-[var(--rok-success)]" />
                  )}
                  <span>{statusLabel}</span>
                </span>
              </button>
              {sub.summary && (
                <button
                  type="button"
                  data-testid={`subagent-expand-${entry.id}`}
                  onClick={() => setSubagentOpen((o) => !o)}
                  aria-expanded={subagentOpen}
                  aria-label={bi('展开摘要', 'Toggle summary', lang)}
                  className="w-5 h-5 rounded-full hover:bg-[var(--rok-bg-card)] flex items-center justify-center cursor-pointer shrink-0"
                >
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform duration-200 ${subagentOpen ? 'rotate-180' : ''}`}
                  />
                </button>
              )}
            </div>
            {sub.summary && (
              <div className="rok-collapse-grid" data-open={subagentOpen ? 'true' : 'false'}>
                <div className="rok-collapse-grid-inner">
                  <div className="px-3 py-2 border-t border-[var(--rok-border)] text-[13px] text-[var(--rok-text-secondary)]">
                    {sub.summary}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </>
    );
  }
};

export interface RenderCardEntryProps {
  entry: TranscriptEntry | { [x: string]: unknown; kind: string; id?: string; seq?: number; timestampMs?: number };
}

export const RenderCardEntry: React.FC<RenderCardEntryProps> = ({
  entry,
}) => {
  if ((entry.kind as string) === 'render-card') {
    const rawCard = entry as {
      cardType?: string;
      title?: string;
      subtitle?: string;
      summary?: string;
      data?: Record<string, unknown>;
      payload?: Record<string, unknown>;
    };
    return (
      <div
        data-entry-id={entry.id}
        data-testid={`render-card-entry-${entry.id ?? 'card'}`}
        className="my-2 flex justify-start"
      >
        <RichDomainCard
          cardType={rawCard.cardType || 'generic'}
          title={rawCard.title}
          subtitle={rawCard.subtitle}
          summary={rawCard.summary}
          data={rawCard.data ?? rawCard.payload ?? {}}
        />
      </div>
    );
  }
};

export interface ToolCallOrResultEntryCardProps {
  agentId: string;
  entry: TranscriptEntry | { [x: string]: unknown; kind: string; id?: string; seq?: number; timestampMs?: number };
  openLightbox: (images: LightboxImageItem[], index?: number, opts?: { selectMode?: boolean; }) => void;
  resolveGalleryImages: () => LightboxImageItem[];
}

export const ToolCallOrResultEntryCard: React.FC<ToolCallOrResultEntryCardProps> = ({
  agentId,
  entry,
  openLightbox,
  resolveGalleryImages,
}) => {
  if (entry.kind === 'tool-result' || entry.kind === 'tool-call') {
    const shotUrl =
      entry.kind === 'tool-result'
        ? extractToolScreenshotUrl(entry as ToolResultTranscriptEntry)
        : null;
    if (shotUrl) {
      return (
        <div className="my-1.5">
          <button
            type="button"
            data-testid={`tool-screenshot-${entry.id}`}
            onClick={() => {
              const gallery = resolveGalleryImages();
              const matchedIdx = gallery.findIndex(
                (img) => img.id === `tool-${entry.id}` || img.src === shotUrl,
              );
              if (matchedIdx >= 0) {
                openLightbox(gallery, matchedIdx);
              } else {
                openLightbox([{ id: `tool-${entry.id}`, src: shotUrl, name: 'screenshot.png', agentId }], 0);
              }
            }}
            className="block rounded-[14px] overflow-hidden border border-[var(--rok-border)] cursor-zoom-in shadow-xs"
          >
            <SizedStreamImage src={shotUrl} alt="Screenshot" />
          </button>
        </div>
      );
    }
    return null;
  }
};
