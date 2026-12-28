import type { AgentSummary } from '@rokbot/protocol';
import React from 'react';
import type { Lang } from '@/lib/i18n';
import { ExternalLink } from 'lucide-react';
import { USAGE_COMPOSITION_COLORS, formatClockTime, formatCacheHitPct, formatCompactCount, formatDeltaPct, formatKindLabel, formatLatencyMs, formatSpeedTps, formatTokenShort, resolveRequestCacheHitRate, resolveRequestOutputTps, usageSeriesColor } from '@/lib/usage-palette';
import { TokenCompositionBar, UsageStackedTrendChart, type UsageBucketLike, type UsageTrendMode } from '@/components/usage/UsageCharts';
import { bi } from '@/lib/i18n';

export interface BotUsageSubViewProps {
  agent: AgentSummary;
  isSubTabActive: boolean;
  lang: Lang;
  localSubView: "model" | "usage" | "context" | "persona" | null;
  openFullUsage: (agentId?: string | null) => void;
  setUsageRange: React.Dispatch<React.SetStateAction<"today" | "7d" | "30d" | "all">>;
  setUsageTrendMode: React.Dispatch<React.SetStateAction<UsageTrendMode>>;
  usageCachedTokens: number;
  usageInputTokens: number;
  usageLoading: boolean;
  usageOutputTokens: number;
  usageRange: "today" | "7d" | "30d" | "all";
  usageReasoningTokens: number;
  usageReport: { version: 2; timeZone: string; generatedAt: string; today: string; range: { id: "custom" | "today" | "7d" | "30d" | "all"; from: string; to: string; days: number; unit: "hour" | "day" | "month"; }; previous: { from: string; to: string; } | null; filters: Record<string, string>; priced: boolean; currency: string | null; totals: { requests: number; input: number; output: number; cached: number; cacheWrite: number; reasoning: number; total: number; failed: number; cancelled: number; statusRecorded: number; durationRecorded: number; ttftRecorded: number; avgDurationMs: number | null; p50DurationMs: number | null; p95DurationMs: number | null; avgTtftMs: number | null; p50TtftMs: number | null; outputTokensPerSec: number | null; totalTokensPerSec: number | null; failureRate: number | null; cacheHitRate: number | null; cost: number | null; costRecorded: number; }; previousTotals: { requests: number; input: number; output: number; cached: number; cacheWrite: number; reasoning: number; total: number; failed: number; cancelled: number; statusRecorded: number; durationRecorded: number; ttftRecorded: number; avgDurationMs: number | null; p50DurationMs: number | null; p95DurationMs: number | null; avgTtftMs: number | null; p50TtftMs: number | null; outputTokensPerSec: number | null; totalTokensPerSec: number | null; failureRate: number | null; cacheHitRate: number | null; cost: number | null; costRecorded: number; } | null; changes: Record<string, number | null> | null; series: Array<string>; buckets: Array<{ start: string; requests: number; total: number; input: number; output: number; cached: number; cacheWrite: number; reasoning: number; failed: number; avgDurationMs: number | null; p50DurationMs: number | null; p95DurationMs: number | null; avgTtftMs: number | null; p50TtftMs: number | null; outputTokensPerSec: number | null; totalTokensPerSec: number | null; cacheHitRate: number | null; cost: number | null; models: Array<{ model: string; total: number; }>; }>; dimensions: Record<"kind" | "user" | "agent" | "model" | "profile" | "provider", Array<{ requests: number; input: number; output: number; cached: number; cacheWrite: number; reasoning: number; total: number; failed: number; cancelled: number; statusRecorded: number; durationRecorded: number; ttftRecorded: number; avgDurationMs: number | null; p50DurationMs: number | null; p95DurationMs: number | null; avgTtftMs: number | null; p50TtftMs: number | null; outputTokensPerSec: number | null; totalTokensPerSec: number | null; failureRate: number | null; cacheHitRate: number | null; cost: number | null; costRecorded: number; key: string; label: string | null; share: number; }>>; options: Record<string, Array<{ key: string; label: string | null; requests: number; }>>; recorded: { rows: number; agent: number; duration: number; status: number; profile: number; }; requests: { total: number; offset: number; limit: number; items: Array<{ id: string; at: string; kind: string | null; model: string | null; agentId: string | null; agent: string | null; userId: string | null; user: string | null; profileId: string | null; profile: string | null; providerId: string | null; provider: string | null; effort: string | null; input: number; cached: number; cacheWrite: number; output: number; reasoning: number; total: number; durationMs: number | null; ttftMs: number | null; generationMs: number | null; cacheHitRate: number | null; outputTokensPerSec: number | null; totalTokensPerSec: number | null; status: string | null; error: string | null; cost: number | null; requestId: string | null; role?: string | null | undefined; subagentId?: string | null | undefined; }>; }; roleBreakdown?: Array<{ requests: number; input: number; output: number; cached: number; cacheWrite: number; reasoning: number; total: number; failed: number; cancelled: number; statusRecorded: number; durationRecorded: number; ttftRecorded: number; avgDurationMs: number | null; p50DurationMs: number | null; p95DurationMs: number | null; avgTtftMs: number | null; p50TtftMs: number | null; outputTokensPerSec: number | null; totalTokensPerSec: number | null; failureRate: number | null; cacheHitRate: number | null; cost: number | null; costRecorded: number; role: string; labelZh: string; labelEn: string; share: number; }> | undefined; } | null;
  usageTotalRequests: number;
  usageTotalTokens: number;
  usageTrendMode: UsageTrendMode;
}

export const BotUsageSubView: React.FC<BotUsageSubViewProps> = ({
  agent,
  isSubTabActive,
  lang,
  localSubView,
  openFullUsage,
  setUsageRange,
  setUsageTrendMode,
  usageCachedTokens,
  usageInputTokens,
  usageLoading,
  usageOutputTokens,
  usageRange,
  usageReasoningTokens,
  usageReport,
  usageTotalRequests,
  usageTotalTokens,
  usageTrendMode,
}) => (
  <>
        {!isSubTabActive && localSubView === 'usage' && (() => {
          const totalsObj = (usageReport?.totals ?? {}) as {
            total?: number;
            input?: number;
            output?: number;
            cached?: number;
            cacheWrite?: number;
            reasoning?: number;
            requests?: number;
            failed?: number;
            cacheHitRate?: number | null;
            avgDurationMs?: number | null;
            p50DurationMs?: number | null;
            p95DurationMs?: number | null;
            avgTtftMs?: number | null;
            outputTokensPerSec?: number | null;
          };
          const changes = (usageReport as {
            changes?: {
              total?: number | null;
              totalTokens?: number | null;
              requests?: number | null;
            } | null;
          } | null)?.changes;
          const buckets = ((usageReport as { buckets?: UsageBucketLike[] } | null)?.buckets ?? []);
          const reportUnit = (usageReport as { range?: { unit?: string } } | null)?.range?.unit ?? (usageRange === 'today' ? 'hour' : 'day');
          const reportSeries = ((usageReport as { series?: string[] } | null)?.series ?? []);
          const recentItems = (
            (usageReport?.requests?.items as Array<Record<string, unknown>> | undefined) ??
            ((usageReport as { items?: Array<Record<string, unknown>> } | null)?.items ?? [])
          ).slice(0, 10);
          const models = usageReport?.dimensions?.model ?? [];
          const kinds = usageReport?.dimensions?.kind ?? [];
          const maxModelTotal = Math.max(1, ...models.map((m) => m.total));
          const maxKindTotal = Math.max(1, ...kinds.map((k) => k.total));
          const deltaTotal = formatDeltaPct(changes?.total ?? changes?.totalTokens);
          const deltaReqs = formatDeltaPct(changes?.requests);
          const cacheHitPct =
            totalsObj.cacheHitRate != null
              ? `${Math.round(totalsObj.cacheHitRate * 100)}%`
              : usageInputTokens > 0
                ? `${Math.round((usageCachedTokens / usageInputTokens) * 100)}%`
                : '—';

          return (
            <div data-testid="detail-usage-subview" className="space-y-3">
              {/* Top action bar: Bot label + one-click open full usage */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-medium text-[var(--rok-text-muted)] truncate">
                  {agent.name}
                </span>
                <button
                  type="button"
                  data-testid="detail-usage-open-full-btn"
                  onClick={() => openFullUsage(null)}
                  className="h-7 px-2.5 rounded-full bg-[var(--rok-bg-card)] border border-[var(--rok-border)] hover:bg-[var(--rok-bg-surface-2)] text-[11px] font-semibold text-[var(--rok-text-primary)] inline-flex items-center gap-1 shrink-0 cursor-pointer transition"
                >
                  <span>{bi('完整用量统计', 'Full Usage', lang)}</span>
                  <ExternalLink className="w-3 h-3" />
                </button>
              </div>

              {/* Period selector (default Today) */}
              <div className="flex p-1 rounded-[12px] bg-[var(--rok-bg-surface-2)] gap-0.5 w-full">
                {(['today', '7d', '30d', 'all'] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    data-testid={`detail-usage-range-${r}`}
                    onClick={() => setUsageRange(r)}
                    className={`flex-1 h-6 px-2 rounded-[8px] text-[11px] font-semibold cursor-pointer transition whitespace-nowrap ${
                      usageRange === r
                        ? 'bg-[var(--rok-bg-card)] text-[var(--rok-text-primary)] shadow-xs'
                        : 'text-[var(--rok-text-muted)] hover:text-[var(--rok-text-primary)]'
                    }`}
                  >
                    {r === 'today'
                      ? bi('今天', 'Today', lang)
                      : r === '7d'
                        ? bi('7 天', '7d', lang)
                        : r === '30d'
                          ? bi('30 天', '30d', lang)
                          : bi('全部', 'All', lang)}
                  </button>
                ))}
              </div>

              {/* 2x3 Rich KPI Summary */}
              <div className="grid grid-cols-2 gap-2">
                <div className="p-3 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)]">
                  <div className="flex items-center justify-between gap-1 text-[11px] text-[var(--rok-text-muted)]">
                    <span>{bi('总 Token', 'Total Tokens', lang)}</span>
                    {deltaTotal && (
                      <span className="px-1.5 py-0.5 rounded-full text-[9.5px] font-semibold bg-[#2A78D6]/12 text-[#2A78D6]">
                        {deltaTotal}
                      </span>
                    )}
                  </div>
                  <div className="text-[17px] font-bold font-mono tabular-nums mt-0.5" title={usageTotalTokens.toLocaleString()}>
                    {formatTokenShort(usageTotalTokens)}
                  </div>
                </div>

                <div className="p-3 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)]">
                  <div className="flex items-center justify-between gap-1 text-[11px] text-[var(--rok-text-muted)]">
                    <span>{bi('请求次数', 'Requests', lang)}</span>
                    {deltaReqs && (
                      <span className="px-1.5 py-0.5 rounded-full text-[9.5px] font-semibold bg-[#1BAF7A]/12 text-[#1BAF7A]">
                        {deltaReqs}
                      </span>
                    )}
                  </div>
                  <div className="text-[17px] font-bold font-mono tabular-nums mt-0.5">
                    {usageTotalRequests.toLocaleString()}
                  </div>
                  {(totalsObj.failed ?? 0) > 0 && (
                    <div className="text-[10.5px] text-[#E5484D] mt-0.5">
                      {bi(`失败 ${totalsObj.failed} 次`, `${totalsObj.failed} failed`, lang)}
                    </div>
                  )}
                </div>

                <div className="p-3 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)]">
                  <div className="text-[11px] text-[var(--rok-text-muted)]">{bi('缓存命中率', 'Cache Hit Rate', lang)}</div>
                  <div className="text-[16px] font-bold font-mono tabular-nums mt-0.5 text-[#1BAF7A]">
                    {cacheHitPct}
                  </div>
                  <div className="text-[10.5px] text-[var(--rok-text-muted)] tabular-nums mt-0.5">
                    {bi(`命中 ${formatCompactCount(usageCachedTokens, lang)}`, `Read ${formatCompactCount(usageCachedTokens, lang)}`, lang)}
                  </div>
                </div>

                <div className="p-3 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)]">
                  <div className="text-[11px] text-[var(--rok-text-muted)]">{bi('平均耗时', 'Avg. Latency', lang)}</div>
                  <div className="text-[16px] font-bold font-mono tabular-nums mt-0.5">
                    {formatLatencyMs(totalsObj.avgDurationMs)}
                  </div>
                  <div className="text-[10.5px] text-[var(--rok-text-muted)] tabular-nums mt-0.5">
                    {totalsObj.avgTtftMs != null
                      ? `${bi('首字', 'TTFT', lang)} ${formatLatencyMs(totalsObj.avgTtftMs)}`
                      : totalsObj.p50DurationMs != null
                        ? `P50 ${formatLatencyMs(totalsObj.p50DurationMs)}`
                        : bi('端到端平均', 'End-to-end avg', lang)}
                    {totalsObj.p95DurationMs != null ? ` · P95 ${formatLatencyMs(totalsObj.p95DurationMs)}` : ''}
                    {totalsObj.outputTokensPerSec != null && totalsObj.outputTokensPerSec > 0
                      ? ` · ${totalsObj.outputTokensPerSec.toFixed(1)} tok/s`
                      : ''}
                  </div>
                </div>

                <div className="p-3 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)]">
                  <div className="flex items-center gap-1.5 text-[11px] text-[var(--rok-text-muted)]">
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: USAGE_COMPOSITION_COLORS.uncachedInput }} />
                    <span>{bi('输入 Token', 'Input', lang)}</span>
                  </div>
                  <div className="text-[15px] font-bold font-mono tabular-nums mt-0.5">
                    {usageInputTokens.toLocaleString()}
                  </div>
                  <div className="text-[10.5px] text-[var(--rok-text-muted)] tabular-nums mt-0.5">
                    {bi(
                      `未命中 ${Math.max(0, usageInputTokens - usageCachedTokens).toLocaleString()}`,
                      `Uncached ${Math.max(0, usageInputTokens - usageCachedTokens).toLocaleString()}`,
                      lang,
                    )}
                  </div>
                </div>

                <div className="p-3 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)]">
                  <div className="flex items-center gap-1.5 text-[11px] text-[var(--rok-text-muted)]">
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: USAGE_COMPOSITION_COLORS.output }} />
                    <span>{bi('输出 Token', 'Output', lang)}</span>
                  </div>
                  <div className="text-[15px] font-bold font-mono tabular-nums mt-0.5">
                    {usageOutputTokens.toLocaleString()}
                  </div>
                  <div className="text-[10.5px] text-[var(--rok-text-muted)] tabular-nums mt-0.5">
                    {bi(`推理 ${usageReasoningTokens.toLocaleString()}`, `Reasoning ${usageReasoningTokens.toLocaleString()}`, lang)}
                  </div>
                </div>
              </div>

              {/* Colorful 4-segment Token composition bar */}
              <TokenCompositionBar
                input={usageInputTokens}
                output={usageOutputTokens}
                cached={usageCachedTokens}
                reasoning={usageReasoningTokens}
                cacheWrite={totalsObj.cacheWrite ?? 0}
                lang={lang}
                compact
              />

              {/* Colorful interactive stacked Trend chart */}
              <UsageStackedTrendChart
                buckets={buckets}
                unit={reportUnit}
                series={reportSeries.length > 0 ? reportSeries : models.map((m) => m.label || m.key)}
                mode={usageTrendMode}
                onModeChange={setUsageTrendMode}
                lang={lang}
                compact
                chartTestId="detail-usage-chart"
                tooltipTestId="detail-usage-tooltip"
                barTestIdPrefix="detail-usage-bar-"
              />

              {/* Colorful Model breakdown for THIS Bot */}
              {models.length > 0 && (
                <div className="p-3.5 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] space-y-2.5">
                  <div className="text-[12px] font-semibold text-[var(--rok-text-secondary)]">
                    {bi('模型分布', 'By Model', lang)}
                  </div>
                  {models.map((row, idx) => {
                    const color = usageSeriesColor(idx + 1);
                    const share = usageTotalTokens > 0 ? Math.round((row.total / usageTotalTokens) * 100) : 0;
                    return (
                      <div key={row.key} className="space-y-1">
                        <div className="flex items-center justify-between text-[12px] gap-2">
                          <span className="inline-flex items-center gap-1.5 min-w-0">
                            <span className="w-2.5 h-2.5 rounded-[3px] shrink-0" style={{ backgroundColor: color }} />
                            <span className="font-mono truncate text-[var(--rok-text-primary)]">{row.label || row.key}</span>
                          </span>
                          <span className="font-mono tabular-nums text-[var(--rok-text-secondary)] shrink-0">
                            {formatCompactCount(row.total, lang)} · {share}%
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-[var(--rok-bg-surface-2)] overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${Math.max(4, Math.round((row.total / maxModelTotal) * 100))}%`,
                              backgroundColor: color,
                            }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-[10.5px] font-mono text-[var(--rok-text-muted)]">
                          <span>{row.requests} {bi('次请求', 'reqs', lang)}</span>
                          <span>
                            {formatCompactCount(row.input ?? 0, lang)}↑ · {formatCompactCount(row.output ?? 0, lang)}↓
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Request kind breakdown */}
              {kinds.length > 0 && (
                <div className="p-3.5 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] space-y-2">
                  <div className="text-[12px] font-semibold text-[var(--rok-text-secondary)]">
                    {bi('调用场景', 'By Kind', lang)}
                  </div>
                  {kinds.map((row, idx) => {
                    const color = usageSeriesColor(idx + 3);
                    return (
                      <div key={row.key} className="space-y-1">
                        <div className="flex items-center justify-between text-[12px] gap-2">
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
                            <span className="text-[var(--rok-text-primary)]">{formatKindLabel(row.key, lang)}</span>
                          </span>
                          <span className="font-mono tabular-nums text-[var(--rok-text-muted)] shrink-0">
                            {formatCompactCount(row.total, lang)} · {row.requests}
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-[var(--rok-bg-surface-2)] overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${Math.max(4, Math.round((row.total / maxKindTotal) * 100))}%`,
                              backgroundColor: color,
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Rich Recent calls */}
              {recentItems.length > 0 && (
                <div className="p-3.5 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] space-y-2">
                  <div className="text-[12px] font-semibold text-[var(--rok-text-secondary)]">
                    {bi('最近调用', 'Recent Calls', lang)}
                  </div>
                  <div className="divide-y divide-[var(--rok-border-subtle)]">
                    {recentItems.map((it, idx) => {
                      const failed = String(it.status ?? '').toLowerCase() === 'error' || String(it.status ?? '').toLowerCase() === 'failed';
                      const reqInput = Number(it.input ?? 0);
                      const reqOutput = Number(it.output ?? 0);
                      const reqCached = Number(it.cached ?? 0);
                      const reqDurationMs =
                        typeof it.durationMs === 'number' && Number.isFinite(it.durationMs) ? it.durationMs : null;
                      const reqTtftMs =
                        typeof it.ttftMs === 'number' && Number.isFinite(it.ttftMs) ? it.ttftMs : null;
                      const reqCacheHitRate = resolveRequestCacheHitRate({
                        cacheHitRate: it.cacheHitRate,
                        cached: reqCached,
                        input: reqInput,
                      });
                      const reqOutputTps = resolveRequestOutputTps({
                        outputTokensPerSec: it.outputTokensPerSec,
                        output: reqOutput,
                        generationMs: it.generationMs,
                        durationMs: reqDurationMs,
                      });
                      return (
                        <div key={String(it.id ?? idx)} className="py-1.5 first:pt-0 last:pb-0 space-y-0.5 text-[11px]">
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 min-w-0">
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: failed ? USAGE_COMPOSITION_COLORS.failed : USAGE_COMPOSITION_COLORS.cacheRead }}
                              />
                              <span className="font-mono truncate text-[var(--rok-text-primary)]">{String(it.model ?? '—')}</span>
                              <span className="px-1.5 py-0.2 rounded-full bg-[var(--rok-bg-surface-2)] text-[9.5px] text-[var(--rok-text-secondary)] shrink-0">
                                {formatKindLabel(String(it.kind ?? 'chat'), lang)}
                              </span>
                            </span>
                            <span className="font-mono tabular-nums text-[var(--rok-text-muted)] shrink-0">
                              {formatClockTime((it.at as string | undefined) ?? (it.createdAtMs as number | undefined))}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 font-mono tabular-nums text-[10.5px] text-[var(--rok-text-muted)] pl-3.5">
                            <span className="inline-flex items-center gap-1.5">
                              <span className="text-[#2A78D6]" title={`${reqInput.toLocaleString()} tokens`}>
                                {formatTokenShort(reqInput)}↑
                              </span>
                              <span className="text-[#EB6834]" title={`${reqOutput.toLocaleString()} tokens`}>
                                {formatTokenShort(reqOutput)}↓
                              </span>
                              <span
                                className={reqCacheHitRate !== null && reqCacheHitRate > 0 ? 'text-[#1BAF7A]' : undefined}
                                title={`${reqCached.toLocaleString()} / ${reqInput.toLocaleString()} tokens`}
                              >
                                {bi('缓存', 'Cache', lang)} {formatCacheHitPct(reqCacheHitRate)}
                              </span>
                            </span>
                            <span>{formatLatencyMs(reqDurationMs)}</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono tabular-nums text-[10px] text-[var(--rok-text-muted)] pl-3.5">
                            <span>{bi('首字', 'TTFT', lang)} {formatLatencyMs(reqTtftMs)}</span>
                            <span>{bi('速度', 'Speed', lang)} {formatSpeedTps(reqOutputTps)}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {!usageLoading && usageTotalTokens === 0 && (
                <div className="py-5 text-center text-[12px] text-[var(--rok-text-muted)]">
                  {usageRange === 'today'
                    ? bi('今天此 Bot 暂无用量记录，可切换时间范围或打开完整统计', 'No usage recorded today — switch period or open full stats', lang)
                    : bi('该时间段内此 Bot 暂无用量记录', 'No usage recorded for this Bot in this period', lang)}
                </div>
              )}
            </div>
          );
        })()}
  </>
);
