import React, { useEffect, useState } from 'react';
import { RefreshCw, Wifi, Zap } from 'lucide-react';
import { bi } from '@/lib/i18n';
import { useSessionStore } from '@/stores/session-store';
import { useUiStore } from '@/stores/ui-store';
import { api } from '@/transport';
import { getDesktopBridge, type DesktopTailcatStatus, type NetworkDiagnosticsReport } from '@/transport/desktop-bridge';
import { RokBotSwitch } from '@/components/common/RokBotSwitch';

export const DiagnosticsSettingsPanel: React.FC = () => {
  const lang = useSessionStore((s) => s.lang);
  const routeType = useSessionStore((s) => s.routeType);
  const connectionState = useSessionStore((s) => s.connectionState);
  const boxDiskPressure = useSessionStore((s) => s.boxDiskPressure);
  const cache = useSessionStore((s) => s.cache);
  const pushToast = useUiStore((s) => s.pushToast);

  const [rttMs, setRttMs] = useState<number | null>(null);
  const [speedResult, setSpeedResult] = useState<{
    rttMs: number;
    downloadMbps: number | null;
    uploadMbps: number | null;
  } | null>(null);
  const [speedRunning, setSpeedRunning] = useState(false);
  const [hostVersion, setHostVersion] = useState<string | null>(null);
  const [diagReport, setDiagReport] = useState<NetworkDiagnosticsReport | null>(null);
  const [diagRunning, setDiagRunning] = useState(false);
  const [tailcatStatus, setTailcatStatus] = useState<DesktopTailcatStatus | null>(null);
  const [tailcatBusy, setTailcatBusy] = useState(false);
  const bridge = getDesktopBridge();

  const refreshTailcatStatus = () => {
    if (!bridge?.tailcat?.status) return;
    void bridge.tailcat.status().then(setTailcatStatus).catch(() => undefined);
  };

  useEffect(() => {
    void api
      .getHostStatus()
      .then((st) => {
        const stRec = st as Record<string, unknown> | null | undefined;
        const ver =
          typeof st?.hostVersion === 'string'
            ? st.hostVersion
            : typeof stRec?.version === 'string'
              ? stRec.version
              : null;
        setHostVersion(ver);
      })
      .catch(() => undefined);
    refreshTailcatStatus();
  }, [bridge]);

  useEffect(() => {
    const cleanPath =
      tailcatStatus?.path && tailcatStatus.path !== 'unknown' ? tailcatStatus.path : '';
    const shouldPoll =
      Boolean(bridge?.tailcat?.status) &&
      Boolean(tailcatStatus?.enabled) &&
      (tailcatStatus?.state === 'starting' ||
        (tailcatStatus?.state === 'running' && cleanPath !== 'direct'));
    if (!shouldPoll) {
      return;
    }
    const timer = window.setInterval(() => {
      refreshTailcatStatus();
    }, 3_000);
    return () => window.clearInterval(timer);
  }, [bridge, tailcatStatus?.enabled, tailcatStatus?.state, tailcatStatus?.path]);

  const handleToggleTailcat = async (enabled: boolean) => {
    if (!bridge?.tailcat?.setEnabled || tailcatBusy) return;
    setTailcatBusy(true);
    try {
      const next = await bridge.tailcat.setEnabled(enabled);
      setTailcatStatus(next);
      pushToast(
        enabled
          ? bi('已开启 Tailcat 加密连接', 'Tailcat enabled', lang)
          : bi('已关闭 Tailcat 连接', 'Tailcat disabled', lang),
        'success',
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('切换 Tailcat 失败', 'Failed to toggle Tailcat', lang), 'danger');
    } finally {
      setTailcatBusy(false);
    }
  };

  const runPing = async () => {
    if (speedRunning) return;
    setSpeedRunning(true);
    try {
      const r = await api.speedtestBandwidth();
      setRttMs(r.rttMs);
      setSpeedResult({
        rttMs: r.rttMs,
        downloadMbps: r.downloadMbps,
        uploadMbps: r.uploadMbps,
      });
    } catch {
      pushToast(bi('测速失败', 'Speedtest failed', lang), 'danger');
    } finally {
      setSpeedRunning(false);
      refreshTailcatStatus();
    }
  };

  const runFullNetworkDiagnostics = async () => {
    setDiagRunning(true);
    try {
      if (bridge?.host?.runNetworkDiagnostics) {
        const rep = await bridge.host.runNetworkDiagnostics();
        setDiagReport(rep);
        return;
      }
      const samples: number[] = [];
      let lastPing = { ok: false, rttMs: 0 };
      for (let i = 0; i < 3; i += 1) {
        lastPing = await api.speedtestPing();
        samples.push(lastPing.rttMs);
      }
      const minMs = Math.min(...samples);
      const maxMs = Math.max(...samples);
      const avgMs = Math.round(samples.reduce((a, b) => a + b, 0) / samples.length);
      const jitterMs = maxMs - minMs;
      let voiceOk = false;
      let voiceDetail = bi('未检测到语音服务', 'Voice service unavailable', lang);
      try {
        const vs = await api.getVoiceStatus();
        voiceOk = Boolean(vs?.enabled ?? vs?.configured);
        voiceDetail = voiceOk ? bi('语音服务可用', 'Voice service available', lang) : bi('语音服务未启用', 'Voice service disabled', lang);
      } catch {
        voiceOk = false;
        voiceDetail = bi('当前 Host 暂不支持语音状态探测', 'Voice status unsupported on this Host', lang);
      }
      let downloadMbps: number | null = null;
      let uploadMbps: number | null = null;
      try {
        const bw = await api.speedtestBandwidth({ downloadBytes: 512 * 1024, uploadBytes: 256 * 1024 });
        downloadMbps = bw.downloadMbps;
        uploadMbps = bw.uploadMbps;
      } catch {
        // Legacy Host may omit bandwidth endpoints
      }
      setDiagReport({
        ok: lastPing.ok,
        timestampMs: Date.now(),
        gatewayUrl: null,
        categories: {
          api: { ok: lastPing.ok, status: 200, latencyMs: avgMs, detail: 'REST API reachable' },
          sse: { ok: connectionState === 'open', latencyMs: avgMs, detail: `SSE ${connectionState}` },
          voiceWs: { ok: voiceOk, latencyMs: avgMs, detail: voiceDetail },
          latency: {
            ok: lastPing.ok,
            latencyMs: avgMs,
            detail: `Avg ${avgMs} ms · Jitter ${jitterMs} ms`,
            samplesMs: samples,
            minMs,
            avgMs,
            maxMs,
            jitterMs,
            downloadMbps: downloadMbps ?? undefined,
            uploadMbps: uploadMbps ?? undefined,
            route: routeType === 'relay' ? 'tailcat' : 'direct',
          },
        },
      });
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Diagnostics failed', 'danger');
    } finally {
      setDiagRunning(false);
      refreshTailcatStatus();
    }
  };

  return (
    <div data-testid="settings-panel-diagnostics" className="space-y-4">
      <div className="p-4 rounded-[18px] bg-[var(--rok-bg-card)] border border-[var(--rok-border)] space-y-2.5 text-sm">
        <div className="flex items-center justify-between">
          <span className="text-[var(--rok-text-secondary)]">{bi('传输模式', 'Transport', lang)}</span>
          <span className="font-mono font-semibold">{api.transport.mode}</span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[var(--rok-text-secondary)]">{bi('连接路由', 'Route', lang)}</span>
          <span className="font-semibold flex items-center gap-1">
            <Wifi className="w-3.5 h-3.5" />
            {routeType === 'relay' ? 'Relay' : 'Direct'}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[var(--rok-text-secondary)]">{bi('实时事件流', 'SSE Stream', lang)}</span>
          <span className="font-mono">{connectionState}</span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[var(--rok-text-secondary)]">Last-Event-ID</span>
          <span className="font-mono text-xs truncate max-w-[180px]">
            {api.transport.lastEventId ?? '—'}
          </span>
        </div>
        {hostVersion && (
          <div className="flex items-center justify-between">
            <span className="text-[var(--rok-text-secondary)]">{bi('Host 版本', 'Host Version', lang)}</span>
            <span className="font-mono text-xs">{hostVersion}</span>
          </div>
        )}
        {boxDiskPressure && (
          <div className="flex items-center justify-between text-[var(--rok-warning)]">
            <span>{bi('Box 磁盘告警', 'Box Disk Pressure', lang)}</span>
            <span className="font-mono">{boxDiskPressure.level}</span>
          </div>
        )}
        {bridge?.tailcat && (
          <div data-setting-item-id="diagnostics.tailcat" className="pt-2.5 mt-2 border-t border-[var(--rok-border-subtle)] flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-[var(--rok-text-primary)]">
                {bi('Tailcat 加密连接', 'Tailcat Tunnel', lang)}
              </div>
              <div className="text-[11.5px] text-[var(--rok-text-muted)]">
                {(() => {
                  const cleanPath =
                    tailcatStatus?.path && tailcatStatus.path !== 'unknown' ? tailcatStatus.path : '';
                  if (!tailcatStatus?.enabled) return bi('已关闭', 'Disabled', lang);
                  if (tailcatStatus.state === 'running') {
                    return bi(
                      `已连接${cleanPath ? ` · ${cleanPath}` : ''}`,
                      `Connected${cleanPath ? ` · ${cleanPath}` : ''}`,
                      lang,
                    );
                  }
                  if (tailcatStatus.state === 'starting') return bi('正在建立隧道…', 'Connecting tunnel…', lang);
                  if (tailcatStatus.state === 'unavailable') {
                    return bi('未检测到 tailcat 组件', 'Tailcat binary unavailable', lang);
                  }
                  if (tailcatStatus.state === 'error') {
                    return bi(
                      `连接异常：${tailcatStatus.error || '重试中'}`,
                      `Error: ${tailcatStatus.error || 'retrying'}`,
                      lang,
                    );
                  }
                  return bi(
                    '已默认开启 · 等待 Host 分配隧道链接（当前直连）',
                    'Enabled by default · Standby (direct until Host provides link)',
                    lang,
                  );
                })()}
              </div>
            </div>
            <RokBotSwitch
              testId="diagnostics-tailcat-switch"
              checked={tailcatStatus?.enabled ?? true}
              disabled={tailcatBusy}
              onChange={(checked) => void handleToggleTailcat(checked)}
            />
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          data-testid="diagnostics-speedtest-btn"
          data-setting-item-id="diagnostics.speedtest"
          disabled={speedRunning}
          onClick={() => void runPing()}
          className="h-9 px-4 rounded-full bg-[var(--rok-bg-card)] border border-[var(--rok-border)] text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${speedRunning ? 'animate-spin' : ''}`} />
          <span>
            {speedRunning
              ? bi('测速中…', 'Testing…', lang)
              : rttMs !== null
                ? bi(`重新测速 (${rttMs} ms)`, `Retest (${rttMs} ms)`, lang)
                : bi('延迟与网速测试', 'Speedtest', lang)}
          </span>
        </button>

        <button
          type="button"
          data-testid="diagnostics-run-4cat-btn"
          data-setting-item-id="diagnostics.network"
          disabled={diagRunning}
          onClick={() => void runFullNetworkDiagnostics()}
          className="h-9 px-4 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <Zap className="w-3.5 h-3.5" />
          <span>{diagRunning ? bi('诊断中…', 'Running…', lang) : bi('四维网络诊断', 'Run 4-Category Diagnostics', lang)}</span>
        </button>

        <button
          type="button"
          data-setting-item-id="diagnostics.cache"
          onClick={() => {
            cache?.clearAll();
            pushToast(bi('本地缓存已清除', 'Local cache cleared', lang), 'success');
          }}
          className="h-9 px-4 rounded-full bg-[var(--rok-bg-card)] border border-[var(--rok-border)] text-xs font-semibold text-[var(--rok-danger)] cursor-pointer"
        >
          {bi('清除本地缓存', 'Clear local cache', lang)}
        </button>
      </div>

      {speedResult && (
        <div
          data-testid="diagnostics-speedtest-result"
          className="p-3.5 rounded-[16px] bg-[var(--rok-bg-card)] border border-[var(--rok-border)] grid grid-cols-3 gap-2.5 text-center"
        >
          <div className="p-2.5 rounded-[12px] bg-[var(--rok-bg-surface-2)]/65">
            <div className="text-[11px] text-[var(--rok-text-muted)]">{bi('延迟', 'Ping', lang)}</div>
            <div className="text-[15px] font-mono font-semibold tabular-nums mt-0.5">{speedResult.rttMs} ms</div>
          </div>
          <div className="p-2.5 rounded-[12px] bg-[var(--rok-bg-surface-2)]/65">
            <div className="text-[11px] text-[var(--rok-text-muted)]">{bi('下载速度', 'Download', lang)}</div>
            <div className="text-[15px] font-mono font-semibold tabular-nums mt-0.5">
              {speedResult.downloadMbps !== null ? `${speedResult.downloadMbps} Mbps` : '—'}
            </div>
          </div>
          <div className="p-2.5 rounded-[12px] bg-[var(--rok-bg-surface-2)]/65">
            <div className="text-[11px] text-[var(--rok-text-muted)]">{bi('上传速度', 'Upload', lang)}</div>
            <div className="text-[15px] font-mono font-semibold tabular-nums mt-0.5">
              {speedResult.uploadMbps !== null ? `${speedResult.uploadMbps} Mbps` : '—'}
            </div>
          </div>
        </div>
      )}

      {diagReport && (
        <div
          data-testid="diagnostics-4cat-report"
          className="p-4 rounded-[16px] bg-[var(--rok-bg-card)] border border-[var(--rok-border)] grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs"
        >
          {(
            [
              ['API', diagReport.categories.api],
              ['SSE', diagReport.categories.sse],
              ['Voice WS', diagReport.categories.voiceWs],
              ['Latency', diagReport.categories.latency],
            ] as const
          ).map(([label, cat]) => (
            <div
              key={label}
              data-testid={`diag-cat-${label.toLowerCase().replace(/\s+/g, '-')}`}
              className="p-2.5 rounded-[12px] bg-[var(--rok-bg-surface-2)]/70 space-y-1"
            >
              <div className="flex items-center justify-between font-semibold">
                <span>{label}</span>
                <span className={cat.ok ? 'text-[var(--rok-success)]' : 'text-[var(--rok-danger)]'}>
                  {cat.ok ? 'OK' : 'FAIL'} · {cat.latencyMs}ms
                </span>
              </div>
              <div className="text-[var(--rok-text-muted)] truncate">{cat.detail}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
