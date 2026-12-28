import React, { useEffect, useState } from 'react';
import { RokBotSelect } from '@/components/common/RokBotSelect';
import { RokBotDatePicker } from '@/components/common/RokBotDateTimePickers';
import { ChevronLeft, ChevronRight, Download, RefreshCw } from 'lucide-react';
import type { UsageReportResponse } from '@rokbot/protocol';
import { USAGE_COMPOSITION_COLORS, formatCacheHitPct, formatClockTime, formatCompactCount, formatDeltaPct, formatKindLabel, formatLatencyMs, formatSpeedTps, formatTokenShort, resolveRequestCacheHitRate, resolveRequestOutputTps, usageSeriesColor } from '@/lib/usage-palette';
import { TokenCompositionBar, UsageDonutChart, UsageStackedTrendChart, type UsageBucketLike, type UsageTrendMode } from '@/components/usage/UsageCharts';
import { bi } from '@/lib/i18n';
import { isAdminAccount } from '@/lib/permissions';
import { useRosterStore } from '@/stores/roster-store';
import { useSessionStore } from '@/stores/session-store';
import { useUiStore } from '@/stores/ui-store';
import { api } from '@/transport';

export const UsageSettingsPanel: React.FC = () => {
  const lang = useSessionStore((s) => s.lang);
  const activeAccount = useSessionStore((s) => s.activeAccount);
  const agents = useRosterStore((s) => s.agents);
  const pushToast = useUiStore((s) => s.pushToast);
  const usageFilterAgentId = useUiStore((s) => s.usageFilterAgentId);
  const setUsageFilterAgentId = useUiStore((s) => s.setUsageFilterAgentId);

  const isAdmin = isAdminAccount(activeAccount);
  const [range, setRange] = useState<'today' | '7d' | '30d' | 'all' | 'custom'>('today');
  const [customFrom, setCustomFrom] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 6);
    return d.toISOString().slice(0, 10);
  });
  const [customTo, setCustomTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [scope, setScope] = useState<'self' | 'all'>(() => (isAdmin ? 'all' : 'self'));
  const [filters, setFilters] = useState<{
    model?: string;
    provider?: string;
    profile?: string;
    kind?: string;
    role?: string;
    user?: string;
    status?: string;
  }>({});
  const [breakdownDim, setBreakdownDim] = useState<'model' | 'provider' | 'profile' | 'kind' | 'agent' | 'user'>('model');

  useEffect(() => {
    if (!isAdmin && scope !== 'self') {
      setScope('self');
    }
    if (!isAdmin || scope === 'self') {
      setFilters((prev) => (prev.user ? { ...prev, user: undefined } : prev));
      setBreakdownDim((prev) => (prev === 'user' ? 'model' : prev));
    }
  }, [isAdmin, scope]);
  const [sortBy, setSortBy] = useState<'total' | 'requests' | 'cacheHitRate' | 'avgDurationMs' | 'outputTokensPerSec' | 'failureRate' | 'cost'>('total');
  const [offset, setOffset] = useState(0);
  const pageSize = 20;
  const [refreshTick, setRefreshTick] = useState(0);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [trendMode, setTrendMode] = useState<UsageTrendMode>('type');
  const [report, setReport] = useState<UsageReportResponse | null>(null);

  useEffect(() => {
    setOffset(0);
  }, [range, customFrom, customTo, scope, usageFilterAgentId, filters.model, filters.provider, filters.profile, filters.kind, filters.role, filters.user, filters.status]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void api
      .getUsageReport({
        range,
        ...(range === 'custom' ? { from: customFrom, to: customTo } : {}),
        ...(isAdmin ? { scope } : {}),
        ...(usageFilterAgentId ? { agent: usageFilterAgentId } : {}),
        ...(filters.model ? { model: filters.model } : {}),
        ...(filters.provider ? { provider: filters.provider } : {}),
        ...(filters.profile ? { profile: filters.profile } : {}),
        ...(filters.kind ? { kind: filters.kind } : {}),
        ...(filters.role ? { role: filters.role } : {}),
        ...(filters.user ? { user: filters.user } : {}),
        ...(filters.status ? { status: filters.status } : {}),
        offset,
        limit: pageSize,
      })
      .then((res) => {
        if (!cancelled) setReport(res);
      })
      .catch(() => {
        if (!cancelled) setReport(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [range, customFrom, customTo, scope, isAdmin, usageFilterAgentId, filters, offset, refreshTick]);

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      const res = await api.exportUsageCsv({
        range,
        ...(range === 'custom' ? { from: customFrom, to: customTo } : {}),
        ...(isAdmin ? { scope } : {}),
        ...(usageFilterAgentId ? { agent: usageFilterAgentId } : {}),
        ...(filters.model ? { model: filters.model } : {}),
        ...(filters.provider ? { provider: filters.provider } : {}),
        ...(filters.profile ? { profile: filters.profile } : {}),
        ...(filters.kind ? { kind: filters.kind } : {}),
        ...(filters.role ? { role: filters.role } : {}),
        ...(filters.user ? { user: filters.user } : {}),
        ...(filters.status ? { status: filters.status } : {}),
      });
      if (!res.csv) {
        pushToast(bi('暂无可导出的记录', 'No rows to export', lang), 'info');
        return;
      }
      const blob = new Blob([res.csv.startsWith('\uFEFF') ? res.csv : `\uFEFF${res.csv}`], {
        type: 'text/csv;charset=utf-8;',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = res.filename || `rokbot-usage-${range}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      pushToast(bi(`已导出 ${res.filename}`, `Exported ${res.filename}`, lang), 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('导出失败', 'Export failed', lang), 'danger');
    } finally {
      setExporting(false);
    }
  };

  const totals = (report?.totals ?? {}) as {
    total?: number;
    input?: number;
    output?: number;
    cached?: number;
    cacheWrite?: number;
    reasoning?: number;
    requests?: number;
    failed?: number;
    cancelled?: number;
    failureRate?: number | null;
    cacheHitRate?: number | null;
    avgDurationMs?: number | null;
    p50DurationMs?: number | null;
    p95DurationMs?: number | null;
    avgTtftMs?: number | null;
    p50TtftMs?: number | null;
    outputTokensPerSec?: number | null;
    totalTokensPerSec?: number | null;
    cost?: number | null;
  };
  const changes = (report as {
    changes?: {
      total?: number | null;
      totalTokens?: number | null;
      requests?: number | null;
      input?: number | null;
      output?: number | null;
      cacheHitRate?: number | null;
      avgDurationMs?: number | null;
      outputTokensPerSec?: number | null;
      failureRate?: number | null;
      cost?: number | null;
    } | null;
  } | null)?.changes;
  const buckets = ((report?.buckets ?? []) as UsageBucketLike[]);
  const reportUnit = report?.range?.unit ?? (range === 'today' ? 'hour' : 'day');
  const reportSeries = report?.series ?? [];
  const optionsMap = report?.options ?? {};
  const byModel = report?.dimensions?.model ?? [];
  const activeDimRows = [...(report?.dimensions?.[breakdownDim] ?? [])].sort((a, b) => {
    const va = Number((a as Record<string, unknown>)[sortBy] ?? -1);
    const vb = Number((b as Record<string, unknown>)[sortBy] ?? -1);
    return vb - va;
  });
  const totalTok = totals.total ?? 0;
  const maxActiveRow = Math.max(1, ...activeDimRows.map((r) => r.total));
  const reqPage = report?.requests;
  const recentItems: Array<Record<string, unknown>> =
    (reqPage?.items as Array<Record<string, unknown>> | undefined) ??
    ((report as { items?: Array<Record<string, unknown>> } | null)?.items ?? []);
  const totalRequestsCount = reqPage?.total ?? recentItems.length;
  const botList = agents.filter((a) => !a.isGroup);

  const deltaTone = (raw: number | null | undefined, invert = false) => {
    if (raw == null || !Number.isFinite(raw) || raw === 0) {
      return 'bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-muted)]';
    }
    const isGood = invert ? raw < 0 : raw > 0;
    return isGood ? 'bg-[#1BAF7A]/12 text-[#1BAF7A]' : 'bg-[#E5484D]/12 text-[#E5484D]';
  };
  const deltaTotal = formatDeltaPct(changes?.total ?? changes?.totalTokens);
  const deltaReqs = formatDeltaPct(changes?.requests);
  const deltaCache = formatDeltaPct(changes?.cacheHitRate);
  const deltaDur = formatDeltaPct(changes?.avgDurationMs);
  const deltaSpeed = formatDeltaPct(changes?.outputTokensPerSec);
  const deltaFail = formatDeltaPct(changes?.failureRate);
  const deltaCost = formatDeltaPct(changes?.cost);

  const currencySym = report?.currency === 'CNY' ? '¥' : report?.currency === 'EUR' ? '€' : '$';
  const activeFilterEntries: Array<{ key: string; label: string; onClear: () => void }> = [];
  if (usageFilterAgentId) {
    const bName = botList.find((b) => b.id === usageFilterAgentId)?.name || usageFilterAgentId;
    activeFilterEntries.push({ key: 'agent', label: `${bi('Bot', 'Bot', lang)}: ${bName}`, onClear: () => setUsageFilterAgentId(null) });
  }
  (['model', 'provider', 'profile', 'kind', 'role', 'user', 'status'] as const).forEach((k) => {
    const v = filters[k];
    if (v) {
      const roleMap: Record<string, { zh: string; en: string }> = {
        main: { zh: '前台主线程', en: 'Main Thread' },
        worker: { zh: '工作子线程', en: 'Workers' },
        decision: { zh: '决策与旁路', en: 'Decision & Sidecar' },
        compaction: { zh: '压缩与摘要', en: 'Compaction & Memory' },
        other: { zh: '其他', en: 'Other' },
      };
      activeFilterEntries.push({
        key: k,
        label: `${k}: ${
          k === 'kind'
            ? formatKindLabel(v, lang)
            : k === 'role'
              ? bi(roleMap[v]?.zh ?? v, roleMap[v]?.en ?? v, lang)
              : v
        }`,
        onClear: () => setFilters((prev) => ({ ...prev, [k]: undefined })),
      });
    }
  });

  const canViewAllUsers = isAdmin && (report as { canViewAllUsers?: boolean } | null)?.canViewAllUsers !== false;
  const showUserDimension = canViewAllUsers && scope === 'all';
  const dimTabs: Array<{ id: typeof breakdownDim; zh: string; en: string }> = [
    { id: 'model', zh: '模型', en: 'Model' },
    { id: 'provider', zh: '提供商', en: 'Provider' },
    { id: 'profile', zh: '配置', en: 'Profile' },
    { id: 'kind', zh: '场景', en: 'Kind' },
    { id: 'agent', zh: 'Bot', en: 'Bot' },
    ...(showUserDimension ? [{ id: 'user' as const, zh: '用户', en: 'User' }] : []),
  ];

  const donutItems = activeDimRows.slice(0, 6).map((row, idx) => ({
    key: row.key,
    label: breakdownDim === 'kind' ? formatKindLabel(row.key, lang) : row.label || row.key,
    value: row.total,
    color: usageSeriesColor(idx + 1),
  }));

  const canPrev = offset > 0;
  const canNext = offset + pageSize < totalRequestsCount;

  return (
    <div data-testid="settings-panel-usage" data-setting-item-id="usage.tokens" className="space-y-4">
      {/* Range tabs + Scope + Refresh/Export */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex flex-wrap gap-1.5">
          {(['today', '7d', '30d', 'all', 'custom'] as const).map((r) => (
            <button
              key={r}
              type="button"
              data-testid={`usage-range-${r}`}
              onClick={() => setRange(r)}
              className={`h-8 px-3 rounded-full text-xs font-semibold cursor-pointer transition ${
                range === r
                  ? 'bg-[var(--rok-accent)] text-[var(--rok-accent-text)]'
                  : 'bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-secondary)] hover:text-[var(--rok-text-primary)]'
              }`}
            >
              {r === 'today'
                ? bi('今天', 'Today', lang)
                : r === '7d'
                  ? bi('近 7 天', '7D', lang)
                  : r === '30d'
                    ? bi('近 30 天', '30D', lang)
                    : r === 'all'
                      ? bi('全部', 'All', lang)
                      : bi('自定义', 'Custom', lang)}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {canViewAllUsers && (
            <div className="inline-flex p-0.5 rounded-full bg-[var(--rok-bg-surface-2)] border border-[var(--rok-border-subtle)]">
              {(['self', 'all'] as const).map((sc) => (
                <button
                  key={sc}
                  type="button"
                  data-testid={`usage-scope-${sc}`}
                  onClick={() => setScope(sc)}
                  className={`h-7 px-2.5 rounded-full text-[11px] font-semibold cursor-pointer transition ${
                    scope === sc
                      ? 'bg-[var(--rok-bg-card)] text-[var(--rok-text-primary)] shadow-xs'
                      : 'text-[var(--rok-text-muted)]'
                  }`}
                >
                  {sc === 'self' ? bi('仅自己', 'Mine', lang) : bi('全局', 'All', lang)}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={() => setRefreshTick((t) => t + 1)}
            title={bi('刷新', 'Refresh', lang)}
            className="h-8 w-8 rounded-full bg-[var(--rok-bg-surface-2)] border border-[var(--rok-border-subtle)] flex items-center justify-center text-[var(--rok-text-secondary)] hover:text-[var(--rok-text-primary)] cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            data-testid="usage-export-csv"
            disabled={exporting}
            onClick={() => void handleExportCsv()}
            className="h-8 px-3 rounded-full bg-[var(--rok-bg-surface-2)] border border-[var(--rok-border-subtle)] text-xs font-medium text-[var(--rok-text-primary)] hover:bg-[var(--rok-bg-card)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
        </div>
      </div>

      {/* Custom date picker */}
      {range === 'custom' && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <RokBotDatePicker
            value={customFrom}
            onChange={(val) => setCustomFrom(val)}
          />
          <span className="text-[var(--rok-text-muted)]">—</span>
          <RokBotDatePicker
            value={customTo}
            onChange={(val) => setCustomTo(val)}
          />
        </div>
      )}

      {/* 7-dimension filters */}
      <div className="flex flex-wrap items-center gap-1.5">
        <RokBotSelect
          size="pill"
          testId="usage-agent-filter"
          ariaLabel={bi('筛选 Bot', 'Filter Bot', lang)}
          value={usageFilterAgentId ?? ''}
          options={[
            { value: '', label: bi('全部 Bot', 'All Bots', lang) },
            ...botList.map((b) => ({ value: b.id, label: b.name })),
          ]}
          onChange={(val) => setUsageFilterAgentId(val || null)}
        />

        {(
          [
            { key: 'model', zh: '模型', en: 'Model' },
            { key: 'provider', zh: '提供商', en: 'Provider' },
            { key: 'profile', zh: '配置', en: 'Profile' },
            { key: 'kind', zh: '场景', en: 'Kind' },
            ...(showUserDimension ? [{ key: 'user' as const, zh: '用户', en: 'User' }] : []),
            { key: 'status', zh: '状态', en: 'Status' },
          ] as const
        ).map((f) => {
          const opts = optionsMap[f.key] ?? [];
          if (opts.length === 0 && !filters[f.key]) return null;
          return (
            <RokBotSelect
              key={f.key}
              size="pill"
              testId={`usage-filter-${f.key}`}
              ariaLabel={bi(`全部${f.zh}`, `All ${f.en}`, lang)}
              value={filters[f.key] ?? ''}
              options={[
                { value: '', label: bi(`全部${f.zh}`, `All ${f.en}`, lang) },
                ...opts.map((o) => ({
                  value: o.key,
                  label: `${f.key === 'kind' ? formatKindLabel(o.key, lang) : o.label || o.key} (${o.requests})`,
                })),
              ]}
              onChange={(val) => setFilters((prev) => ({ ...prev, [f.key]: val || undefined }))}
              menuMinWidth={210}
              className="max-w-[180px]"
            />
          );
        })}
      </div>

      {/* Active filter chips */}
      {activeFilterEntries.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {activeFilterEntries.map((entry) => (
            <button
              key={entry.key}
              type="button"
              onClick={entry.onClear}
              className="h-6 px-2 rounded-full bg-[var(--rok-accent)]/12 text-[var(--rok-accent)] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer hover:opacity-80"
            >
              <span>{entry.label}</span>
              <span>×</span>
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              setUsageFilterAgentId(null);
              setFilters({});
            }}
            className="text-[11px] text-[var(--rok-text-muted)] hover:text-[var(--rok-text-primary)] underline cursor-pointer ml-1"
          >
            {bi('清空筛选', 'Clear', lang)}
          </button>
        </div>
      )}

      {/* 8-Card KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="p-3 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)]">
          <div className="flex items-center justify-between gap-1 text-[11px] text-[var(--rok-text-muted)]">
            <span>{bi('总 Token', 'Total Tokens', lang)}</span>
            {deltaTotal && (
              <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold ${deltaTone(changes?.total ?? changes?.totalTokens)}`}>
                {deltaTotal}
              </span>
            )}
          </div>
          <div
            data-testid="usage-total-tokens"
            title={totalTok.toLocaleString()}
            className="text-[18px] font-bold font-mono tabular-nums mt-0.5 truncate"
          >
            {formatCompactCount(totalTok, lang)}
          </div>
          <div className="text-[10.5px] text-[var(--rok-text-muted)] tabular-nums mt-0.5">
            {bi(`入 ${formatCompactCount(totals.input ?? 0, lang)} / 出 ${formatCompactCount(totals.output ?? 0, lang)}`, `In ${formatCompactCount(totals.input ?? 0, lang)} / Out ${formatCompactCount(totals.output ?? 0, lang)}`, lang)}
          </div>
        </div>

        <div className="p-3 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)]">
          <div className="flex items-center justify-between gap-1 text-[11px] text-[var(--rok-text-muted)]">
            <span>{bi('请求次数', 'Requests', lang)}</span>
            {deltaReqs && (
              <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold ${deltaTone(changes?.requests)}`}>
                {deltaReqs}
              </span>
            )}
          </div>
          <div
            title={(totals.requests ?? 0).toLocaleString()}
            className="text-[18px] font-bold font-mono tabular-nums mt-0.5 truncate"
          >
            {formatCompactCount(totals.requests ?? 0, lang)}
          </div>
          <div className="text-[10.5px] text-[var(--rok-text-muted)] tabular-nums mt-0.5">
            {(totals.failed ?? 0) > 0
              ? bi(`失败 ${totals.failed} · 取消 ${totals.cancelled ?? 0}`, `${totals.failed} failed · ${totals.cancelled ?? 0} canceled`, lang)
              : bi(`取消 ${totals.cancelled ?? 0}`, `${totals.cancelled ?? 0} canceled`, lang)}
          </div>
        </div>

        <div className="p-3 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)]">
          <div className="flex items-center justify-between gap-1 text-[11px] text-[var(--rok-text-muted)]">
            <span>{bi('缓存命中率', 'Cache Hit', lang)}</span>
            {deltaCache && (
              <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold ${deltaTone(changes?.cacheHitRate)}`}>
                {deltaCache}
              </span>
            )}
          </div>
          <div className="text-[18px] font-bold font-mono tabular-nums mt-0.5 text-[#1BAF7A]">
            {totals.cacheHitRate != null ? `${Math.round(totals.cacheHitRate * 100)}%` : '—'}
          </div>
          <div className="text-[10.5px] text-[var(--rok-text-muted)] tabular-nums mt-0.5">
            {bi(`命中 ${formatCompactCount(totals.cached ?? 0, lang)}`, `Read ${formatCompactCount(totals.cached ?? 0, lang)}`, lang)}
          </div>
        </div>

        <div className="p-3 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)]">
          <div className="flex items-center justify-between gap-1 text-[11px] text-[var(--rok-text-muted)]">
            <span>{bi('平均耗时', 'Avg Duration', lang)}</span>
            {deltaDur && (
              <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold ${deltaTone(changes?.avgDurationMs, true)}`}>
                {deltaDur}
              </span>
            )}
          </div>
          <div className="text-[18px] font-bold font-mono tabular-nums mt-0.5">{formatLatencyMs(totals.avgDurationMs)}</div>
          <div className="text-[10.5px] text-[var(--rok-text-muted)] tabular-nums mt-0.5">
            P50 {formatLatencyMs(totals.p50DurationMs)} · P95 {formatLatencyMs(totals.p95DurationMs)}
          </div>
        </div>

        <div className="p-3 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)]">
          <div className="flex items-center justify-between gap-1 text-[11px] text-[var(--rok-text-muted)]">
            <span>{bi('输出速度', 'Output Speed', lang)}</span>
            {deltaSpeed && (
              <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold ${deltaTone(changes?.outputTokensPerSec)}`}>
                {deltaSpeed}
              </span>
            )}
          </div>
          <div className="text-[16px] font-bold font-mono tabular-nums mt-0.5">{formatSpeedTps(totals.outputTokensPerSec)}</div>
          <div className="text-[10.5px] text-[var(--rok-text-muted)] tabular-nums mt-0.5">
            {bi('总速', 'Total', lang)} {formatSpeedTps(totals.totalTokensPerSec)}
          </div>
        </div>

        <div className="p-3 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)]">
          <div className="text-[11px] text-[var(--rok-text-muted)]">{bi('首字延迟 (TTFT)', 'TTFT', lang)}</div>
          <div className="text-[16px] font-bold font-mono tabular-nums mt-0.5">{formatLatencyMs(totals.avgTtftMs)}</div>
          <div className="text-[10.5px] text-[var(--rok-text-muted)] tabular-nums mt-0.5">
            P50 {formatLatencyMs(totals.p50TtftMs)}
          </div>
        </div>

        <div className="p-3 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)]">
          <div className="flex items-center justify-between gap-1 text-[11px] text-[var(--rok-text-muted)]">
            <span>{bi('失败率', 'Failure Rate', lang)}</span>
            {deltaFail && (
              <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold ${deltaTone(changes?.failureRate, true)}`}>
                {deltaFail}
              </span>
            )}
          </div>
          <div
            className="text-[16px] font-bold font-mono tabular-nums mt-0.5"
            style={{ color: (totals.failureRate ?? 0) > 0 ? USAGE_COMPOSITION_COLORS.failed : USAGE_COMPOSITION_COLORS.cacheRead }}
          >
            {totals.failureRate != null ? `${Math.round(totals.failureRate * 1000) / 10}%` : '0%'}
          </div>
          <div className="text-[10.5px] text-[var(--rok-text-muted)] tabular-nums mt-0.5">
            {bi(`推理 ${formatCompactCount(totals.reasoning ?? 0, lang)}`, `Reason ${formatCompactCount(totals.reasoning ?? 0, lang)}`, lang)}
          </div>
        </div>

        <div className="p-3 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)]">
          <div className="flex items-center justify-between gap-1 text-[11px] text-[var(--rok-text-muted)]">
            <span>{bi('预估花费', 'Estimated Cost', lang)}</span>
            {deltaCost && (
              <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold ${deltaTone(changes?.cost, true)}`}>
                {deltaCost}
              </span>
            )}
          </div>
          <div className="text-[16px] font-bold font-mono tabular-nums mt-0.5">
            {report?.priced && totals.cost != null
              ? `${currencySym}${totals.cost.toFixed(totals.cost >= 1 ? 2 : 4)}`
              : bi('未配置单价', 'Unpriced', lang)}
          </div>
          <div className="text-[10.5px] text-[var(--rok-text-muted)] tabular-nums mt-0.5">
            {bi(`缓存写 ${formatCompactCount(totals.cacheWrite ?? 0, lang)}`, `CacheW ${formatCompactCount(totals.cacheWrite ?? 0, lang)}`, lang)}
          </div>
        </div>
      </div>

      {/* Role-separated breakdown cards */}
      {(report?.roleBreakdown?.length ?? 0) > 0 && (
        <div data-testid="usage-role-breakdown" className="space-y-1.5">
          <div className="px-0.5 text-[11.5px] font-medium text-[var(--rok-text-muted)]">
            {bi('按执行角色拆分对比', 'By Execution Role', lang)}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {report!.roleBreakdown!.map((rb) => {
              const selected = filters.role === rb.role;
              const hitPct = rb.cacheHitRate != null ? `${Math.round(rb.cacheHitRate * 100)}%` : '—';
              const sharePct = `${Math.round((rb.share ?? 0) * 100)}%`;
              return (
                <button
                  key={rb.role}
                  type="button"
                  data-testid={`usage-role-card-${rb.role}`}
                  onClick={() =>
                    setFilters((prev) => ({
                      ...prev,
                      role: prev.role === rb.role ? undefined : rb.role,
                    }))
                  }
                  className={`p-3 rounded-[14px] border text-left cursor-pointer transition ${
                    selected
                      ? 'bg-[var(--rok-accent)]/10 border-[var(--rok-accent)]'
                      : 'bg-[var(--rok-bg-card)] border-[var(--rok-border-subtle)] hover:bg-[var(--rok-bg-surface-2)]/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 text-[11px] text-[var(--rok-text-muted)]">
                    <span className="truncate font-medium">{bi(rb.labelZh, rb.labelEn, lang)}</span>
                    <span className="font-mono tabular-nums shrink-0">{sharePct}</span>
                  </div>
                  <div className="text-[16px] font-bold font-mono tabular-nums mt-0.5 truncate">
                    {formatCompactCount(rb.total, lang)}
                  </div>
                  <div className="text-[10.5px] text-[var(--rok-text-muted)] tabular-nums mt-0.5 flex items-center justify-between gap-1">
                    <span className={rb.cacheHitRate != null && rb.cacheHitRate > 0 ? 'text-[#1BAF7A]' : undefined}>
                      {bi('缓存', 'Cache', lang)} {hitPct}
                    </span>
                    <span className="font-mono">{formatLatencyMs(rb.avgDurationMs)}</span>
                  </div>
                  {rb.cost != null && (
                    <div className="text-[10px] font-mono text-[var(--rok-text-muted)] mt-0.5">
                      {currencySym}{rb.cost.toFixed(rb.cost >= 1 ? 2 : 4)}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 4-segment Token composition */}
      <TokenCompositionBar
        input={totals.input ?? 0}
        output={totals.output ?? 0}
        cached={totals.cached ?? 0}
        reasoning={totals.reasoning ?? 0}
        cacheWrite={totals.cacheWrite ?? 0}
        lang={lang}
      />

      {/* Interactive 3-mode trend chart */}
      <UsageStackedTrendChart
        buckets={buckets}
        unit={reportUnit}
        series={reportSeries.length > 0 ? reportSeries : byModel.map((m) => m.label || m.key)}
        mode={trendMode}
        onModeChange={setTrendMode}
        lang={lang}
      />

      {/* Breakdown Donut + 6-dimension Tabs + Sortable Table */}
      <div className="p-4 rounded-[16px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex flex-wrap gap-1 p-0.5 rounded-[10px] bg-[var(--rok-bg-surface-2)]">
            {dimTabs.map((t) => (
              <button
                key={t.id}
                type="button"
                data-testid={`usage-dim-tab-${t.id}`}
                onClick={() => setBreakdownDim(t.id)}
                className={`h-6 px-2.5 rounded-[8px] text-[11px] font-semibold cursor-pointer transition ${
                  breakdownDim === t.id
                    ? 'bg-[var(--rok-bg-card)] text-[var(--rok-text-primary)] shadow-xs'
                    : 'text-[var(--rok-text-muted)] hover:text-[var(--rok-text-primary)]'
                }`}
              >
                {bi(t.zh, t.en, lang)}
              </button>
            ))}
          </div>

          <RokBotSelect
            size="pill"
            value={sortBy}
            options={[
              { value: 'total', label: bi('按 Token 排序', 'Sort: Tokens', lang) },
              { value: 'requests', label: bi('按请求数排序', 'Sort: Requests', lang) },
              { value: 'cacheHitRate', label: bi('按缓存命中排序', 'Sort: Cache Hit', lang) },
              { value: 'avgDurationMs', label: bi('按耗时排序', 'Sort: Latency', lang) },
              { value: 'outputTokensPerSec', label: bi('按速度排序', 'Sort: Speed', lang) },
              { value: 'failureRate', label: bi('按失败率排序', 'Sort: Failures', lang) },
              { value: 'cost', label: bi('按花费排序', 'Sort: Cost', lang) },
            ]}
            onChange={(val) => setSortBy(val as typeof sortBy)}
            className="rounded-[8px]"
          />
        </div>

        {activeDimRows.length === 0 ? (
          <div className="py-6 text-center text-xs text-[var(--rok-text-muted)]">
            {bi('暂无分布数据', 'No breakdown data', lang)}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-5 gap-4 items-center">
            <div className="md:col-span-2">
              <UsageDonutChart
                items={donutItems}
                totalLabel={formatCompactCount(totalTok, lang)}
                centerSub="Tokens"
                onSelect={(key) => {
                  if (breakdownDim === 'agent') setUsageFilterAgentId(usageFilterAgentId === key ? null : key);
                  else setFilters((prev) => ({ ...prev, [breakdownDim]: prev[breakdownDim] === key ? undefined : key }));
                }}
              />
            </div>
            <div className="md:col-span-3 space-y-2 max-h-[260px] overflow-y-auto pr-1">
              {activeDimRows.map((row, idx) => {
                const color = usageSeriesColor(idx + 1);
                const label = breakdownDim === 'kind' ? formatKindLabel(row.key, lang) : row.label || row.key;
                const share = Math.round((row.share ?? (totalTok > 0 ? row.total / totalTok : 0)) * 100);
                return (
                  <div key={row.key} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[11.5px]">
                      <button
                        type="button"
                        onClick={() => {
                          if (breakdownDim === 'agent') setUsageFilterAgentId(usageFilterAgentId === row.key ? null : row.key);
                          else setFilters((prev) => ({ ...prev, [breakdownDim]: prev[breakdownDim] === row.key ? undefined : row.key }));
                        }}
                        className="inline-flex items-center gap-1.5 min-w-0 hover:underline cursor-pointer text-left"
                      >
                        <span className="w-2.5 h-2.5 rounded-[3px] shrink-0" style={{ backgroundColor: color }} />
                        <span className="truncate font-mono">{label}</span>
                      </button>
                      <span className="font-mono tabular-nums text-[var(--rok-text-secondary)] shrink-0">
                        {formatCompactCount(row.total, lang)} ({share}%) · {row.requests} · {formatLatencyMs(row.avgDurationMs)}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-[var(--rok-bg-surface-2)] overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${Math.max(3, Math.round((row.total / maxActiveRow) * 100))}%`,
                          backgroundColor: color,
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

      {/* Paginated Request Log (20/page) */}
      <div className="p-4 rounded-[16px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="text-xs font-semibold text-[var(--rok-text-secondary)]">
            {bi(`请求明细 (${totalRequestsCount})`, `Request Log (${totalRequestsCount})`, lang)}
          </div>
          {totalRequestsCount > pageSize && (
            <div className="flex items-center gap-1.5 text-[11px] font-mono tabular-nums">
              <button
                type="button"
                data-testid="usage-requests-prev"
                disabled={!canPrev}
                onClick={() => setOffset((o) => Math.max(0, o - pageSize))}
                className="h-6 w-6 rounded-full bg-[var(--rok-bg-surface-2)] flex items-center justify-center disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="text-[var(--rok-text-muted)]">
                {offset + 1}-{Math.min(totalRequestsCount, offset + pageSize)} / {totalRequestsCount}
              </span>
              <button
                type="button"
                data-testid="usage-requests-next"
                disabled={!canNext}
                onClick={() => setOffset((o) => o + pageSize)}
                className="h-6 w-6 rounded-full bg-[var(--rok-bg-surface-2)] flex items-center justify-center disabled:opacity-40 cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {recentItems.length === 0 ? (
          <div className="py-5 text-center text-xs text-[var(--rok-text-muted)]">
            {bi('暂无请求记录', 'No requests recorded', lang)}
          </div>
        ) : (
          <div className="divide-y divide-[var(--rok-border-subtle)]">
            {recentItems.map((it, idx) => {
              const st = String(it.status ?? '').toLowerCase();
              const failed = st === 'error' || st === 'failed';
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
              const rawAt = (it.at as string | undefined) ?? (it.createdAtMs as number | undefined);
              return (
                <div
                  key={String(it.id ?? idx)}
                  data-testid="usage-request-row"
                  className="py-2.5 first:pt-0 last:pb-0 space-y-1 text-[11.5px]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: failed ? USAGE_COMPOSITION_COLORS.failed : USAGE_COMPOSITION_COLORS.cacheRead }}
                      />
                      <span className="font-mono truncate text-[var(--rok-text-primary)]">{String(it.model ?? '—')}</span>
                      <span className="px-1.5 py-0.5 rounded-full bg-[var(--rok-bg-surface-2)] text-[10px] text-[var(--rok-text-secondary)] shrink-0">
                        {formatKindLabel(String(it.kind ?? 'chat'), lang)}
                      </span>
                      {typeof it.subagentId === 'string' && it.subagentId && (
                        <span
                          data-testid="usage-request-subagent-tag"
                          className="px-1.5 py-0.5 rounded-full bg-[var(--rok-accent)]/12 text-[10px] font-mono text-[var(--rok-accent)] shrink-0"
                          title={it.subagentId}
                        >
                          #{it.subagentId.slice(0, 8)}
                        </span>
                      )}
                      {Boolean(it.provider) && (
                        <span className="text-[10.5px] text-[var(--rok-text-muted)] truncate">{String(it.provider)}</span>
                      )}
                      {Boolean(it.agent) && (
                        <span className="text-[10.5px] text-[var(--rok-text-muted)] truncate">· {String(it.agent)}</span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 font-mono tabular-nums text-[var(--rok-text-muted)] shrink-0">
                      {typeof it.cost === 'number' && (
                        <span>{currencySym}{it.cost.toFixed(it.cost >= 1 ? 2 : 4)}</span>
                      )}
                      <span title={rawAt !== undefined ? String(rawAt) : undefined}>
                        {formatClockTime(rawAt)}
                      </span>
                    </div>
                  </div>
                  <div className="pl-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 font-mono tabular-nums text-[11px] text-[var(--rok-text-muted)]">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                      <span
                        data-testid="usage-request-input"
                        title={`${reqInput.toLocaleString()} tokens`}
                        className="text-[#2A78D6]"
                      >
                        {formatTokenShort(reqInput)}↑
                      </span>
                      <span
                        data-testid="usage-request-output"
                        title={`${reqOutput.toLocaleString()} tokens`}
                        className="text-[#EB6834]"
                      >
                        {formatTokenShort(reqOutput)}↓
                      </span>
                      <span
                        data-testid="usage-request-cache-hit"
                        title={`${reqCached.toLocaleString()} / ${reqInput.toLocaleString()} tokens`}
                        className={reqCacheHitRate !== null && reqCacheHitRate > 0 ? 'text-[#1BAF7A]' : undefined}
                      >
                        {bi('缓存', 'Cache', lang)} {formatCacheHitPct(reqCacheHitRate)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                      <span>
                        {bi('耗时', 'Dur', lang)} {formatLatencyMs(reqDurationMs)}
                      </span>
                      <span data-testid="usage-request-ttft">
                        {bi('首字', 'TTFT', lang)} {formatLatencyMs(reqTtftMs)}
                      </span>
                      <span data-testid="usage-request-speed">
                        {bi('速度', 'Speed', lang)} {formatSpeedTps(reqOutputTps)}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
