import React from 'react';
import type { Lang } from '@/lib/i18n';
import { RefreshCw } from 'lucide-react';
import { contextHealthColor, formatTokenShort, normalizeContextBreakdown, resolveContextCategoryStyle } from '@/lib/usage-palette';
import { ContextWindowVisualizer } from '@/components/usage/UsageCharts';
import { bi } from '@/lib/i18n';
import { type ContextOverviewItem } from '@/transport';

export interface BotContextInspectorSubViewProps {
  activeProfile: { id: string; name: string; providerId: string; providerName: string; model: string; authType: "none" | "api-key" | "oauth"; accountLabel?: string | undefined; oauthStatus?: "error" | "expired" | "connected" | undefined; oauthExpiresAtMs?: number | undefined; efforts?: Array<"auto" | "none" | "default" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra" | "persistent"> | undefined; contextWindowTokens?: number | undefined; summaryThresholdTokens?: number | undefined; } | null;
  busyWorkerId: string | null;
  chatEntriesCount: number;
  compactMenuOpen: boolean;
  compacting: boolean;
  contextChartMode: "treemap" | "grid";
  contextDetail: ContextOverviewItem | null;
  contextLoading: boolean;
  ctxPct: number;
  ctxTotal: number;
  ctxUsed: number;
  handleCompactContext: (scope?: "main" | "workers" | "all") => Promise<void>;
  handleCompactWorker: (subagentId: string) => Promise<void>;
  handleResetWorker: (subagentId: string) => Promise<void>;
  handleSlimContext: () => Promise<void>;
  isSubTabActive: boolean;
  lang: Lang;
  loadContext: (force?: boolean, workerId?: string | null) => void;
  localSubView: "model" | "usage" | "context" | "persona" | null;
  selectedWorkerId: string | null;
  setCompactMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setContextChartMode: React.Dispatch<React.SetStateAction<"treemap" | "grid">>;
  setSelectedWorkerId: React.Dispatch<React.SetStateAction<string | null>>;
  slimming: boolean;
}

export const BotContextInspectorSubView: React.FC<BotContextInspectorSubViewProps> = ({
  activeProfile,
  busyWorkerId,
  chatEntriesCount,
  compactMenuOpen,
  compacting,
  contextChartMode,
  contextDetail,
  contextLoading,
  ctxPct,
  ctxTotal,
  ctxUsed,
  handleCompactContext,
  handleCompactWorker,
  handleResetWorker,
  handleSlimContext,
  isSubTabActive,
  lang,
  loadContext,
  localSubView,
  selectedWorkerId,
  setCompactMenuOpen,
  setContextChartMode,
  setSelectedWorkerId,
  slimming,
}) => (
  <>
        {!isSubTabActive && localSubView === 'context' && (() => {
          const workerList = contextDetail?.workers ?? [];
          const activeWorker = selectedWorkerId
            ? workerList.find((w) => w.subagentId === selectedWorkerId) ?? null
            : null;
          const displayUsed = activeWorker ? activeWorker.usedTokens : ctxUsed;
          const displayTotal = activeWorker ? Math.max(1, activeWorker.contextWindowTokens) : ctxTotal;
          const displayPct = activeWorker
            ? activeWorker.usagePercent
            : ctxPct;
          const breakdownEntries = normalizeContextBreakdown(
            activeWorker ? activeWorker.breakdown : contextDetail?.breakdown,
          );
          const displayEntryCount = activeWorker
            ? activeWorker.messageCount
            : contextDetail?.compaction?.entryCount || chatEntriesCount;
          const breakdownTotal = Math.max(
            1,
            displayTotal,
            breakdownEntries.reduce((acc, [, v]) => acc + Number(v), 0),
          );
          const lastCompactedAtRaw = contextDetail?.compaction?.lastCompactedAtMs;
          const lastCompactedAt =
            typeof lastCompactedAtRaw === 'number' && Number.isFinite(lastCompactedAtRaw)
              ? lastCompactedAtRaw
              : null;
          const remainingTokens = Math.max(0, displayTotal - displayUsed);
          const thresholdTokens = activeWorker
            ? Math.round(displayTotal * ((contextDetail?.compaction?.workerPolicy?.stepThresholdPercent ?? 78) / 100))
            : typeof contextDetail?.compaction?.thresholdTokens === 'number'
              ? contextDetail.compaction.thresholdTokens
              : activeProfile?.summaryThresholdTokens ?? null;
          const agg = contextDetail?.aggregate;
          const workerPolicy = contextDetail?.compaction?.workerPolicy;
          const activeWorkerCachePct = activeWorker
            ? Math.round((activeWorker.promptCache?.hitRatio ?? 0) * 100)
            : 0;
          const explorerItems = activeWorker ? (contextDetail?.workerItems ?? []) : [];

          return (
            <div data-testid="detail-context-subview" className="space-y-3">
              {workerList.length > 0 && (
                <>
                  <div
                    data-testid="context-aggregate-bar"
                    className="px-3 py-2 rounded-[12px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] flex flex-wrap items-center justify-between gap-2 text-[11px]"
                  >
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 tabular-nums">
                      <span className="font-semibold text-[var(--rok-text-primary)]">
                        {bi(`主 ${agg?.mainUsagePercent ?? ctxPct}%`, `Main ${agg?.mainUsagePercent ?? ctxPct}%`, lang)}
                      </span>
                      <span className="text-[var(--rok-text-muted)]">·</span>
                      <span className="text-[var(--rok-text-secondary)]">
                        {bi(
                          `子线程 ${agg?.workerCount ?? workerList.length}（运行 ${agg?.activeWorkerCount ?? workerList.filter((w) => w.status === 'running').length}）`,
                          `${agg?.workerCount ?? workerList.length} workers (${agg?.activeWorkerCount ?? workerList.filter((w) => w.status === 'running').length} active)`,
                          lang,
                        )}
                      </span>
                      <span className="text-[var(--rok-text-muted)]">·</span>
                      <span
                        className="font-semibold"
                        style={{
                          color: contextHealthColor(
                            agg?.maxUsagePercent ?? Math.max(ctxPct, ...workerList.map((w) => w.usagePercent)),
                          ),
                        }}
                      >
                        {bi(
                          `最高 ${agg?.maxUsagePercent ?? Math.max(ctxPct, ...workerList.map((w) => w.usagePercent))}%`,
                          `Max ${agg?.maxUsagePercent ?? Math.max(ctxPct, ...workerList.map((w) => w.usagePercent))}%`,
                          lang,
                        )}
                      </span>
                    </div>
                    <span className="font-mono text-[10.5px] text-[var(--rok-text-muted)] tabular-nums">
                      {bi('累计', 'Total', lang)}{' '}
                      {formatTokenShort(
                        agg?.totalUsedTokens ?? ctxUsed + workerList.reduce((s, w) => s + w.usedTokens, 0),
                      )}
                    </span>
                  </div>

                  <div
                    data-testid="context-thread-switcher"
                    className="flex items-center gap-1.5 overflow-x-auto rok-no-scrollbar pb-0.5"
                  >
                    <button
                      type="button"
                      data-testid="context-thread-tab-main"
                      onClick={() => {
                        setSelectedWorkerId(null);
                        loadContext(false, null);
                      }}
                      className={`h-7 px-2.5 rounded-full text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition border ${
                        !selectedWorkerId
                          ? 'bg-[var(--rok-accent)] text-[var(--rok-accent-text)] border-transparent'
                          : 'bg-[var(--rok-bg-card)] text-[var(--rok-text-secondary)] border-[var(--rok-border-subtle)] hover:text-[var(--rok-text-primary)]'
                      }`}
                    >
                      {bi(`主线程 ${ctxPct}%`, `Main ${ctxPct}%`, lang)}
                    </button>
                    {workerList.map((w) => {
                      const active = selectedWorkerId === w.subagentId;
                      const shortName = (w.promptPreview || w.subagentType).slice(0, 14);
                      return (
                        <button
                          key={w.subagentId}
                          type="button"
                          data-testid={`context-thread-tab-${w.subagentId}`}
                          onClick={() => {
                            setSelectedWorkerId(w.subagentId);
                            loadContext(true, w.subagentId);
                          }}
                          className={`h-7 px-2.5 rounded-full text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition border inline-flex items-center gap-1 ${
                            active
                              ? 'bg-[var(--rok-accent)] text-[var(--rok-accent-text)] border-transparent'
                              : 'bg-[var(--rok-bg-card)] text-[var(--rok-text-secondary)] border-[var(--rok-border-subtle)] hover:text-[var(--rok-text-primary)]'
                          }`}
                        >
                          <span className="truncate max-w-[110px]">{shortName}</span>
                          {w.isSticky && (
                            <span className={`text-[9.5px] px-1 rounded-full ${active ? 'bg-white/20' : 'bg-[var(--rok-accent)]/15 text-[var(--rok-accent)]'}`}>
                              Sticky
                            </span>
                          )}
                          <span className="font-mono tabular-nums opacity-90">{w.usagePercent}%</span>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              <div className="p-3.5 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[11.5px] text-[var(--rok-text-muted)]">
                      {activeWorker
                        ? bi('子线程已占用上下文', 'Worker Used Context', lang)
                        : bi('已占用上下文', 'Used Context', lang)}
                    </div>
                    <div
                      className="text-[20px] font-bold font-mono tabular-nums mt-0.5"
                      style={{ color: contextHealthColor(displayPct) }}
                    >
                      {displayPct}%
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 relative">
                    <button
                      type="button"
                      onClick={() => loadContext(true, selectedWorkerId)}
                      disabled={contextLoading}
                      className="h-7 px-2.5 rounded-full bg-[var(--rok-bg-surface-2)] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3 h-3 ${contextLoading ? 'animate-spin' : ''}`} />
                      <span>{bi('刷新', 'Refresh', lang)}</span>
                    </button>
                    {workerList.length > 0 ? (
                      <div className="relative">
                        <button
                          type="button"
                          data-testid="compact-scope-menu-btn"
                          disabled={compacting}
                          onClick={() => setCompactMenuOpen((v) => !v)}
                          className="h-7 px-3 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                        >
                          {compacting ? bi('压缩中…', 'Compacting…', lang) : bi('压缩 ▾', 'Compact ▾', lang)}
                        </button>
                        {compactMenuOpen && (
                          <div
                            data-testid="compact-scope-menu"
                            className="absolute right-0 mt-1 w-48 rounded-[12px] bg-[var(--rok-bg-card)] border border-[var(--rok-border)] shadow-lg py-1 z-20 text-[11.5px]"
                          >
                            <button
                              type="button"
                              data-testid="compact-scope-main"
                              onClick={() => void handleCompactContext('main')}
                              className="w-full px-3 py-1.5 text-left hover:bg-[var(--rok-bg-surface-2)] cursor-pointer"
                            >
                              {bi('仅压缩主线程', 'Compact main only', lang)}
                            </button>
                            <button
                              type="button"
                              data-testid="compact-scope-workers"
                              onClick={() => void handleCompactContext('workers')}
                              className="w-full px-3 py-1.5 text-left hover:bg-[var(--rok-bg-surface-2)] cursor-pointer"
                            >
                              {bi('仅压缩子线程', 'Compact workers only', lang)}
                            </button>
                            <button
                              type="button"
                              data-testid="compact-scope-all"
                              onClick={() => void handleCompactContext('all')}
                              className="w-full px-3 py-1.5 text-left text-[var(--rok-danger)] hover:bg-[var(--rok-bg-surface-2)] cursor-pointer"
                            >
                              {bi('压缩主线程并清理空闲子线程', 'Compact main & reset idle workers', lang)}
                            </button>
                          </div>
                        )}
                      </div>
                    ) : (
                      <button
                        type="button"
                        data-testid="detail-context-compact-now-btn"
                        disabled={compacting}
                        onClick={() => void handleCompactContext()}
                        className="h-7 px-3 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {compacting ? bi('压缩中…', 'Compacting…', lang) : bi('立即压缩', 'Compact', lang)}
                      </button>
                    )}
                  </div>
                </div>

                {/* Mode switcher: Treemap vs 100-Cell Grid */}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-[var(--rok-text-muted)]">
                    {bi('窗口可视化', 'Visualization', lang)}
                  </span>
                  <div className="inline-flex p-0.5 rounded-[10px] bg-[var(--rok-bg-surface-2)] gap-0.5">
                    {(
                      [
                        { id: 'treemap', zh: '色块', en: 'Treemap' },
                        { id: 'grid', zh: '网格', en: 'Grid' },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        data-testid={`context-mode-${m.id}`}
                        onClick={() => setContextChartMode(m.id)}
                        className={`h-6 px-2.5 rounded-[8px] text-[10.5px] font-semibold cursor-pointer transition ${
                          contextChartMode === m.id
                            ? 'bg-[var(--rok-bg-card)] text-[var(--rok-text-primary)] shadow-xs'
                            : 'text-[var(--rok-text-muted)] hover:text-[var(--rok-text-primary)]'
                        }`}
                      >
                        {bi(m.zh, m.en, lang)}
                      </button>
                    ))}
                  </div>
                </div>

                <ContextWindowVisualizer
                  breakdownEntries={breakdownEntries}
                  usedTokens={displayUsed}
                  totalTokens={displayTotal}
                  thresholdTokens={thresholdTokens}
                  mode={contextChartMode}
                  lang={lang}
                />

                <div className="grid grid-cols-3 gap-2 pt-0.5 text-[11.5px]">
                  <div className="p-2 rounded-[10px] bg-[var(--rok-bg-surface-2)]/60" title={displayUsed.toLocaleString()}>
                    <div className="text-[10.5px] text-[var(--rok-text-muted)]">{bi('已用', 'Used', lang)}</div>
                    <div className="font-mono font-semibold tabular-nums mt-0.5">{formatTokenShort(displayUsed)}</div>
                  </div>
                  <div className="p-2 rounded-[10px] bg-[var(--rok-bg-surface-2)]/60" title={remainingTokens.toLocaleString()}>
                    <div className="text-[10.5px] text-[var(--rok-text-muted)]">{bi('剩余', 'Remaining', lang)}</div>
                    <div className="font-mono font-semibold tabular-nums mt-0.5">{formatTokenShort(remainingTokens)}</div>
                  </div>
                  <div className="p-2 rounded-[10px] bg-[var(--rok-bg-surface-2)]/60" title={displayTotal.toLocaleString()}>
                    <div className="text-[10.5px] text-[var(--rok-text-muted)]">{bi('上限', 'Window', lang)}</div>
                    <div className="font-mono font-semibold tabular-nums mt-0.5">{formatTokenShort(displayTotal)}</div>
                  </div>
                </div>

                {activeWorker ? (
                  <div className="text-[11px] text-[var(--rok-text-muted)] flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--rok-border-subtle)] tabular-nums">
                    <span>
                      {bi(`消息：${displayEntryCount} 条 · ${activeWorker.stepsCompleted} 步`, `Messages: ${displayEntryCount} · ${activeWorker.stepsCompleted} steps`, lang)}
                    </span>
                    <span>
                      {activeWorkerCachePct > 0 ? `Cache ${activeWorkerCachePct}%` : bi('暂无缓存命中', 'No cache hits', lang)}
                      {activeWorker.usageTotals
                        ? ` · ${bi('累计', 'Total', lang)} ${formatTokenShort(activeWorker.usageTotals.totalTokens)}${
                            activeWorker.usageTotals.costUsd != null && activeWorker.usageTotals.costUsd > 0
                              ? ` ($${activeWorker.usageTotals.costUsd.toFixed(activeWorker.usageTotals.costUsd >= 1 ? 2 : 4)})`
                              : ''
                          }`
                        : ''}
                    </span>
                  </div>
                ) : (
                  <div className="text-[11px] text-[var(--rok-text-muted)] flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--rok-border-subtle)]">
                    <span>{bi(`消息记录：${displayEntryCount} 条`, `Entries: ${displayEntryCount}`, lang)}</span>
                    <span>
                      {lastCompactedAt
                        ? bi(`上次压缩：${new Date(lastCompactedAt).toLocaleDateString()}`, `Compacted: ${new Date(lastCompactedAt).toLocaleDateString()}`, lang)
                        : bi('尚未压缩过', 'Never compacted', lang)}
                    </span>
                  </div>
                )}

                {workerPolicy && !activeWorker && (
                  <div
                    data-testid="context-worker-policy"
                    className="text-[10.5px] text-[var(--rok-text-muted)] bg-[var(--rok-bg-surface-2)]/50 rounded-[8px] px-2.5 py-1.5"
                  >
                    {bi(
                      `子线程策略：${workerPolicy.resumeThresholdPercent}% 续接 / ${workerPolicy.stepThresholdPercent}% 步前自动压缩 · ${workerPolicy.idleCompactionEnabled ? '闲置自动压缩' : ''}${workerPolicy.overflowRetryEnabled ? ' · 溢出自动压缩重试' : ''}`,
                      `Worker policy: ${workerPolicy.resumeThresholdPercent}% resume / ${workerPolicy.stepThresholdPercent}% step compact${workerPolicy.idleCompactionEnabled ? ' · idle compact' : ''}${workerPolicy.overflowRetryEnabled ? ' · overflow retry' : ''}`,
                      lang,
                    )}
                  </div>
                )}
              </div>

              {activeWorker && explorerItems.length > 0 && (
                <div
                  data-testid="context-worker-items-card"
                  className="p-3.5 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] space-y-2"
                >
                  <div className="text-[12px] font-semibold text-[var(--rok-text-secondary)]">
                    {bi('子线程上下文条目', 'Worker Context Items', lang)}
                  </div>
                  <div className="space-y-1.5 max-h-[220px] overflow-y-auto pr-1">
                    {explorerItems.slice(0, 30).map((it, idx) => (
                      <div
                        key={it.id || `${idx}`}
                        className="p-2 rounded-[8px] bg-[var(--rok-bg-surface-2)]/60 text-[11px] flex items-start justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-[var(--rok-text-primary)] truncate">
                            {it.label || it.category || 'item'}
                          </div>
                          {it.preview && (
                            <div className="text-[10.5px] text-[var(--rok-text-muted)] line-clamp-2 mt-0.5">
                              {it.preview}
                            </div>
                          )}
                        </div>
                        <span className="font-mono text-[10.5px] text-[var(--rok-text-muted)] shrink-0 tabular-nums">
                          {formatTokenShort(it.tokens)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {breakdownEntries.length > 0 && (
                <div className="p-3.5 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] space-y-2.5">
                  <div className="text-[12px] font-semibold text-[var(--rok-text-secondary)]">
                    {bi('分类构成', 'Breakdown', lang)}
                  </div>
                  <div className="space-y-2.5">
                    {breakdownEntries.map(([k, v], idx) => {
                      const val = Number(v);
                      const style = resolveContextCategoryStyle(k, idx);
                      const sharePct = Math.round((val / breakdownTotal) * 1000) / 10;
                      return (
                        <div key={k} className="space-y-1">
                          <div className="flex items-center justify-between text-[12px] gap-2">
                            <span className="inline-flex items-center gap-2 text-[var(--rok-text-primary)] truncate">
                              <span
                                className="w-2.5 h-2.5 rounded-[3px] shrink-0"
                                style={{ backgroundColor: style.solid }}
                              />
                              <span className="truncate font-medium">{bi(style.zh, style.en, lang)}</span>
                            </span>
                            <span className="font-mono tabular-nums text-[var(--rok-text-primary)] shrink-0" title={val.toLocaleString()}>
                              {formatTokenShort(val)}{' '}
                              <span className="text-[var(--rok-text-muted)]">({sharePct}%)</span>
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full bg-[var(--rok-bg-surface-2)] overflow-hidden">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${Math.max(2, sharePct)}%`,
                                backgroundColor: style.solid,
                              }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {contextDetail?.legacyToolBloat && contextDetail.legacyToolBloat.toolEntries > 0 && (
                <div
                  data-testid="detail-context-slim-card"
                  className="p-3.5 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-semibold text-[var(--rok-text-primary)]">
                      {bi('旧工具上下文瘦身', 'Slim Tool History', lang)}
                    </div>
                    <div className="text-[11px] text-[var(--rok-text-muted)] mt-0.5 tabular-nums">
                      {bi(
                        `历史工具记录 ${contextDetail.legacyToolBloat.toolEntries} 条（占比 ${contextDetail.legacyToolBloat.toolSharePercent}%）· 仅归档模型上下文，不删聊天展示`,
                        `${contextDetail.legacyToolBloat.toolEntries} tool entries (${contextDetail.legacyToolBloat.toolSharePercent}% share) · keeps visual chat history intact`,
                        lang,
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid="detail-context-slim-btn"
                    disabled={slimming}
                    onClick={() => void handleSlimContext()}
                    className="h-7 px-3 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-surface-2)] hover:bg-[var(--rok-ripple)] text-[11px] font-semibold cursor-pointer shrink-0 disabled:opacity-50"
                  >
                    {slimming ? bi('瘦身中…', 'Slimming…', lang) : bi('瘦身旧上下文', 'Slim Tool History', lang)}
                  </button>
                </div>
              )}

              {(contextDetail?.workers?.length ?? 0) > 0 && (
                <div
                  data-testid="detail-worker-contexts-card"
                  className="p-3.5 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-[12px] font-semibold text-[var(--rok-text-secondary)]">
                      {bi('工作子线程上下文', 'Worker Contexts', lang)}
                    </div>
                    <span className="text-[10.5px] font-mono text-[var(--rok-text-muted)] tabular-nums">
                      {contextDetail!.workers!.length}
                    </span>
                  </div>
                  <div className="space-y-2.5">
                    {contextDetail!.workers!.map((w) => {
                      const isBusy = busyWorkerId === w.subagentId;
                      const cachePct = Math.round((w.promptCache?.hitRatio ?? 0) * 100);
                      const canCompact = w.status !== 'running' && w.status !== 'archived';
                      return (
                        <div
                          key={w.subagentId}
                          data-testid={`worker-context-row-${w.subagentId}`}
                          className="p-2.5 rounded-[10px] bg-[var(--rok-bg-surface-2)]/60 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                className={`w-2 h-2 rounded-full shrink-0 ${
                                  w.status === 'running'
                                    ? 'bg-[var(--rok-success)] animate-pulse'
                                    : w.status === 'error'
                                      ? 'bg-[var(--rok-danger)]'
                                      : 'bg-[var(--rok-text-muted)]/60'
                                }`}
                              />
                              <span className="text-[11.5px] font-medium truncate text-[var(--rok-text-primary)]">
                                {w.promptPreview || w.subagentType}
                              </span>
                              {w.isSticky && (
                                <span
                                  data-testid={`worker-sticky-badge-${w.subagentId}`}
                                  className="px-1.5 py-0.5 rounded-full bg-[var(--rok-accent)]/15 text-[var(--rok-accent)] text-[10px] font-semibold shrink-0"
                                >
                                  Sticky
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                data-testid={`worker-compact-btn-${w.subagentId}`}
                                disabled={!canCompact || isBusy}
                                onClick={() => void handleCompactWorker(w.subagentId)}
                                className="h-6 px-2 rounded-full border border-[var(--rok-border-subtle)] bg-[var(--rok-bg-card)] text-[10.5px] font-medium cursor-pointer disabled:opacity-40"
                              >
                                {bi('压缩', 'Compact', lang)}
                              </button>
                              <button
                                type="button"
                                data-testid={`worker-reset-btn-${w.subagentId}`}
                                disabled={isBusy}
                                onClick={() => void handleResetWorker(w.subagentId)}
                                className="h-6 px-2 rounded-full border border-[var(--rok-border-subtle)] bg-[var(--rok-bg-card)] text-[10.5px] font-medium text-[var(--rok-text-secondary)] cursor-pointer disabled:opacity-40"
                              >
                                {bi('重置', 'Reset', lang)}
                              </button>
                            </div>
                          </div>
                          <div className="flex items-center justify-between text-[10.5px] text-[var(--rok-text-muted)] font-mono gap-2">
                            <span className="truncate">
                              {w.model || w.subagentType} · {bi(`${w.stepsCompleted} 步`, `${w.stepsCompleted} steps`, lang)}
                              {cachePct > 0 ? ` · cache ${cachePct}%` : ''}
                              {w.usageTotals
                                ? ` · ${formatTokenShort(w.usageTotals.totalTokens)}${
                                    w.usageTotals.costUsd != null && w.usageTotals.costUsd > 0
                                      ? ` ($${w.usageTotals.costUsd.toFixed(w.usageTotals.costUsd >= 1 ? 2 : 4)})`
                                      : ''
                                  }`
                                : ''}
                            </span>
                            <span className="tabular-nums shrink-0">
                              {formatTokenShort(w.usedTokens)} / {formatTokenShort(w.contextWindowTokens)} ({w.usagePercent}%)
                            </span>
                          </div>
                          <div className="h-1 rounded-full bg-[var(--rok-bg-card)] overflow-hidden">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${Math.min(100, Math.max(w.usedTokens > 0 ? 2 : 0, w.usagePercent))}%`,
                                backgroundColor: contextHealthColor(w.usagePercent),
                              }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          );
        })()}

  </>
);
