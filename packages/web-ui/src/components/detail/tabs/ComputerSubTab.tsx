import React, { useCallback, useState } from 'react';
import { ExternalLink, Hand, Monitor, Play, RefreshCw, Undo2 } from 'lucide-react';
import { type ForeverBoxStatusResponse } from '@rokbot/protocol';
import { bi } from '@/lib/i18n';
import { useRosterStore } from '@/stores/roster-store';
import { useSessionStore } from '@/stores/session-store';
import { useUiStore } from '@/stores/ui-store';
import { api } from '@/transport';
import { BotScreenPreviewCard } from '@/components/computer/BotScreenPreviewCard';

export const ComputerSubTab: React.FC<{ agentId: string }> = ({ agentId }) => {
  const lang = useSessionStore((s) => s.lang);
  const agent = useRosterStore((s) => s.agents.find((a) => a.id === agentId) ?? null);
  const openComputerModal = useUiStore((s) => s.openComputerModal);
  const bumpForeverBoxRevision = useUiStore((s) => s.bumpForeverBoxRevision);
  const pushToast = useUiStore((s) => s.pushToast);

  const [box, setBox] = useState<ForeverBoxStatusResponse | null>(null);
  const [vncSrc, setVncSrc] = useState<string>('');
  const [starting, setStarting] = useState(false);

  const handleStatusChange = useCallback(
    (nextBox: ForeverBoxStatusResponse | null, resolvedUrl: string) => {
      setBox(nextBox);
      setVncSrc(resolvedUrl);
    },
    [],
  );

  const handleRefresh = () => {
    bumpForeverBoxRevision(agentId);
  };

  const handleStart = async () => {
    setStarting(true);
    try {
      const res = await api.ensureForeverBox(agentId);
      setBox(res);
      bumpForeverBoxRevision(agentId);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to start computer', 'danger');
    } finally {
      setStarting(false);
    }
  };

  const handleHandBack = async () => {
    try {
      await api.handBackForeverBox(agentId);
      pushToast(bi('已交还给 Bot', 'Handed back to Bot', lang), 'success');
      bumpForeverBoxRevision(agentId);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to hand back computer', 'danger');
    }
  };

  const handlePopOut = () => {
    if (!vncSrc) return;
    window.open(vncSrc, '_blank', 'noopener,noreferrer');
  };

  const isDisabledMode = box?.mode === 'none' || box?.state === 'disabled';
  const isRunning = !isDisabledMode && box?.state === 'running';
  const isLiveVnc = isRunning && Boolean(vncSrc);

  return (
    <div data-testid="detail-computer-tab" className="space-y-3">
      <BotScreenPreviewCard
        agentId={agentId}
        agentName={agent?.name ?? 'Bot'}
        onStatusChange={handleStatusChange}
      />

      <div className="rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] p-3 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[13px] min-w-0">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                isDisabledMode
                  ? 'bg-[var(--rok-text-muted)]/50'
                  : isRunning
                    ? 'bg-[var(--rok-success)]'
                    : box?.state === 'starting'
                      ? 'bg-[var(--rok-warning)] animate-pulse'
                      : box?.state === 'error'
                        ? 'bg-[var(--rok-danger)]'
                        : 'bg-[var(--rok-text-muted)]/50'
              }`}
            />
            <span className="font-semibold text-[var(--rok-text-primary)] truncate">
              {isDisabledMode
                ? bi('已禁用（无 Box 模式）', 'Disabled (No-Box Mode)', lang)
                : box?.mode === 'host' && isRunning
                  ? bi('宿主模式运行中', 'Host Mode Running', lang)
                  : isRunning
                    ? bi('运行中', 'Running', lang)
                    : box?.state === 'starting'
                      ? bi('启动中…', 'Starting…', lang)
                      : box?.state === 'stopped'
                        ? bi('已停止', 'Stopped', lang)
                        : box?.state === 'error'
                          ? bi('连接异常', 'Error', lang)
                          : bi('空闲', 'Idle', lang)}
            </span>
            <span
              data-testid="computer-clipboard-auto-badge"
              className="px-2 py-0.5 rounded-full bg-[var(--rok-bg-surface-2)] text-[10.5px] font-medium text-[var(--rok-text-secondary)] whitespace-nowrap shrink-0"
            >
              {bi('剪贴板自动同步', 'Auto clipboard sync', lang)}
            </span>
          </div>

          <button
            type="button"
            data-testid="computer-refresh-btn"
            onClick={handleRefresh}
            className="w-7 h-7 rounded-full hover:bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-secondary)] flex items-center justify-center cursor-pointer shrink-0 transition"
            aria-label={bi('刷新状态', 'Refresh status', lang)}
            title={bi('刷新状态', 'Refresh status', lang)}
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isRunning ? (
            <>
              <button
                type="button"
                data-testid="computer-open-modal-btn"
                onClick={() => openComputerModal(agentId, { initialInteractive: false })}
                className="h-8 px-3.5 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:opacity-90 transition"
              >
                <Monitor className="w-3.5 h-3.5" />
                <span>{bi('打开云电脑', 'Open Computer', lang)}</span>
              </button>

              <button
                type="button"
                data-testid="computer-tab-takeover-btn"
                onClick={() => openComputerModal(agentId, { initialInteractive: true })}
                className="h-8 px-3 rounded-full bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-primary)] hover:bg-[var(--rok-border)] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition"
              >
                <Hand className="w-3.5 h-3.5" />
                <span>{bi('接管控制', 'Take Control', lang)}</span>
              </button>

              <button
                type="button"
                data-testid="computer-handback-btn"
                onClick={() => void handleHandBack()}
                className="h-8 px-3 rounded-full bg-[var(--rok-bg-surface-2)] hover:bg-[var(--rok-border)] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition"
              >
                <Undo2 className="w-3.5 h-3.5" />
                <span>{bi('交还给 Bot', 'Hand back', lang)}</span>
              </button>

              {isLiveVnc && (
                <button
                  type="button"
                  data-testid="computer-popout-btn"
                  onClick={handlePopOut}
                  aria-label={bi('在新窗口打开', 'Open in new window', lang)}
                  title={bi('在新窗口打开', 'Open in new window', lang)}
                  className="ml-auto w-8 h-8 rounded-full bg-[var(--rok-bg-surface-2)] hover:bg-[var(--rok-border)] flex items-center justify-center cursor-pointer transition"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
              )}
            </>
          ) : (
            <button
              type="button"
              data-testid="computer-open-vnc-btn"
              disabled={starting}
              onClick={() => void handleStart()}
              className="w-full h-9 px-4 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer hover:opacity-90 transition disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>{starting ? bi('启动中…', 'Starting…', lang) : bi('启动云电脑', 'Start Computer', lang)}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
