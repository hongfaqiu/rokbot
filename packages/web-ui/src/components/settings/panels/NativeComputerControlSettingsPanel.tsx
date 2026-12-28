import React, { useEffect, useState } from 'react';
import { RokBotSelect } from '@/components/common/RokBotSelect';
import { AlertOctagon, Camera, ChevronDown, History, Loader2, RefreshCw, Shield, ShieldCheck, TreePine } from 'lucide-react';
import { bi } from '@/lib/i18n';
import { useSessionStore } from '@/stores/session-store';
import { useUiStore } from '@/stores/ui-store';
import { api, type ComputerNodeInfo } from '@/transport';
import { getDesktopBridge, type CuaActionLogEntry } from '@/transport/desktop-bridge';
import { RokBotSwitch } from '@/components/common/RokBotSwitch';
import { ComputerScreenshotPreview, extractComputerScreenshot, type ComputerShotPreview } from './ComputerScreenshotPreview';

export const NativeComputerControlSettingsPanel: React.FC = () => {
  const lang = useSessionStore((s) => s.lang);
  const cuaStatus = useUiStore((s) => s.cuaStatus);
  const setCuaStatus = useUiStore((s) => s.setCuaStatus);
  const cuaIndicatorEnabled = useUiStore((s) => s.cuaIndicatorEnabled);
  const setCuaIndicatorEnabled = useUiStore((s) => s.setCuaIndicatorEnabled);
  const openLightbox = useUiStore((s) => s.openLightbox);
  const pushToast = useUiStore((s) => s.pushToast);
  const bridge = getDesktopBridge();

  const [computers, setComputers] = useState<ComputerNodeInfo[]>([]);
  const [selectedDisplayId, setSelectedDisplayId] = useState<string>('');
  const [cuaBusy, setCuaBusy] = useState(false);
  const [cuaBusyId, setCuaBusyId] = useState<string | null>(null);
  const [shotDataUrl, setShotDataUrl] = useState<string | null>(null);
  const [remoteShots, setRemoteShots] = useState<Record<string, ComputerShotPreview>>({});
  const [uiTreePreview, setUiTreePreview] = useState<string | null>(null);
  const [actionLogOpen, setActionLogOpen] = useState(false);
  const [actionLogLoading, setActionLogLoading] = useState(false);
  const [actionLog, setActionLog] = useState<CuaActionLogEntry[]>([]);

  const loadActionLog = async () => {
    if (!bridge?.cua?.actionLog) return;
    setActionLogLoading(true);
    try {
      const entries = await bridge.cua.actionLog();
      setActionLog(Array.isArray(entries) ? [...entries].reverse() : []);
    } catch {
      // ignore
    } finally {
      setActionLogLoading(false);
    }
  };

  useEffect(() => {
    if (bridge?.cua?.status) {
      void bridge.cua.status().then(setCuaStatus).catch(() => undefined);
    }
    if (!bridge?.cua) {
      void api
        .getComputers()
        .then((r) => setComputers(r.computers ?? []))
        .catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleTestScreenshot = async () => {
    if (!bridge?.cua?.screenshot) return;
    setCuaBusy(true);
    try {
      const res = await bridge.cua.screenshot(selectedDisplayId ? { displayId: selectedDisplayId } : undefined);
      const b64 = typeof res.screenshotBase64 === 'string' ? res.screenshotBase64 : '';
      const dataUrl =
        typeof res.dataUrl === 'string' && res.dataUrl
          ? res.dataUrl
          : b64
            ? `data:${typeof res.mimeType === 'string' ? res.mimeType : 'image/png'};base64,${b64}`
            : null;
      if (dataUrl) {
        setShotDataUrl(dataUrl);
        pushToast(bi('截屏测试成功', 'Screenshot captured', lang), 'success');
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('截屏测试失败', 'Screenshot failed', lang), 'danger');
    } finally {
      setCuaBusy(false);
    }
  };

  const handleInspectUiTree = async () => {
    if (!bridge?.cua?.uiTree) return;
    setCuaBusy(true);
    try {
      const res = await bridge.cua.uiTree({ maxDepth: 3, maxNodes: 40 });
      setUiTreePreview(JSON.stringify(res, null, 2));
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('获取 UI 树失败', 'Failed to inspect UI tree', lang), 'danger');
    } finally {
      setCuaBusy(false);
    }
  };

  const handleRemoteStopComputer = async (computerId: string) => {
    setCuaBusyId(computerId);
    try {
      await api.emergencyStopComputer(computerId, 'settings-panel');
      pushToast(bi('已发送急停指令', 'Emergency stop sent', lang), 'warning');
      const r = await api.getComputers().catch(() => null);
      if (r) setComputers(r.computers ?? []);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('急停失败', 'Emergency stop failed', lang), 'danger');
    } finally {
      setCuaBusyId(null);
    }
  };

  const handleCaptureComputerScreenshot = async (computerId: string) => {
    setCuaBusyId(computerId);
    try {
      const res = await api.sendComputerCuaCommand(computerId, 'computer_observe', {
        format: 'jpeg',
        quality: 80,
      });
      const shot = extractComputerScreenshot(res, bi('截屏失败', 'Screenshot failed', lang));
      if (!shot) {
        pushToast(bi('未返回屏幕截图', 'No screenshot returned', lang), 'warning');
        return;
      }
      setRemoteShots((prev) => ({ ...prev, [computerId]: shot }));
      pushToast(bi('已获取屏幕截图', 'Screenshot captured', lang), 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('截屏失败', 'Screenshot failed', lang), 'danger');
    } finally {
      setCuaBusyId(null);
    }
  };

  const remoteDesktops = computers.filter(
    (c) => c.connected && c.id !== 'boxd-primary' && !c.id.startsWith('boxd'),
  );

  return (
    <div data-testid="settings-panel-computer-control" className="space-y-5">
      {/* 1. 概览与急停 (Always-on Native CUA v2, no master toggle) */}
      <section className="space-y-2" data-setting-item-id="computer-control.overview">
        <div className="text-[12px] font-medium text-[var(--rok-text-muted)]">
          {bi('状态与急停', 'Status & Emergency Stop', lang)}
        </div>
        <div
          data-testid="computer-control-status-card"
          className="p-4 rounded-[16px] bg-[var(--rok-bg-paper)] border border-[var(--rok-border-subtle)] space-y-3"
        >
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[13.5px] font-semibold text-[var(--rok-text-primary)]">
                  {bi('桌面视觉与键鼠控制 (Native CUA v2)', 'Desktop Vision & Input Control (Native CUA v2)', lang)}
                </span>
                {cuaStatus?.engine && (
                  <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-secondary)] font-mono">
                    {cuaStatus.engine}
                  </span>
                )}
                {cuaStatus?.emergencyStopped ? (
                  <span
                    data-testid="computer-control-always-on-badge"
                    className="text-[10.5px] px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-500 font-semibold"
                  >
                    {bi('已急停', 'Emergency Stopped', lang)}
                  </span>
                ) : (
                  <span
                    data-testid="computer-control-always-on-badge"
                    className="text-[10.5px] px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 font-semibold"
                  >
                    {bi('默认已开启', 'Enabled by default', lang)}
                  </span>
                )}
              </div>
              <div className="text-[12px] text-[var(--rok-text-muted)]">
                {bi(
                  '已内化为核心能力并默认开启，支持 computer_observe / zoom / act（批量动作与 0–999 归一化坐标）、AX 无障碍树与 ⌘/Ctrl+Shift+. 一键急停。',
                  'Built-in core capability enabled by default with computer_observe / zoom / act, AX tree & Cmd/Ctrl+Shift+. emergency stop.',
                  lang,
                )}
              </div>
            </div>

            {bridge?.cua && cuaStatus && (
              cuaStatus.emergencyStopped ? (
                <button
                  type="button"
                  data-testid="computer-control-reset-stop-btn"
                  onClick={() => void bridge.cua?.resetEmergencyStop().then(setCuaStatus)}
                  className="h-8 px-3.5 rounded-full bg-emerald-500 text-white text-[12px] font-semibold cursor-pointer shrink-0"
                >
                  {bi('恢复控制', 'Resume Control', lang)}
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="computer-control-stop-btn"
                  onClick={() => void bridge.cua?.emergencyStop('settings').then(setCuaStatus)}
                  className="h-8 px-3.5 rounded-full bg-rose-500/15 text-rose-600 dark:text-rose-400 hover:bg-rose-500/25 text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <AlertOctagon className="w-3.5 h-3.5" />
                  <span>{bi('急停本机', 'Stop Local', lang)}</span>
                </button>
              )
            )}
          </div>
        </div>
      </section>

      {/* 2. 展示配置 */}
      <section className="space-y-2" data-setting-item-id="computer-control.cua-indicator">
        <div className="text-[12px] font-medium text-[var(--rok-text-muted)]">
          {bi('展示配置', 'Indicator Display', lang)}
        </div>
        <div className="p-4 rounded-[16px] bg-[var(--rok-bg-paper)] border border-[var(--rok-border-subtle)] flex items-center justify-between gap-4">
          <div className="min-w-0 space-y-0.5">
            <div className="text-[13.5px] font-medium text-[var(--rok-text-primary)]">
              {bi('显示 CUA 运行状态提示', 'Show CUA running indicator', lang)}
            </div>
            <div className="text-[12px] text-[var(--rok-text-muted)]">
              {bi(
                '仅在长耗时 CUA 任务（≥ 3 秒）期间于底部悬浮条和当前 Bot 胶囊右侧展示；关闭后仅隐藏展示，不影响执行与 ⌘/Ctrl+Shift+. 急停',
                'Shown only during long-running CUA tasks (≥ 3s) in the bottom floating bar and active Bot header; hiding does not pause execution or Cmd/Ctrl+Shift+. stop',
                lang,
              )}
            </div>
          </div>
          <RokBotSwitch
            testId="computer-control-cua-indicator-switch"
            checked={cuaIndicatorEnabled}
            onChange={(checked) => {
              setCuaIndicatorEnabled(checked);
              void bridge?.app?.setCuaIndicatorEnabled?.(checked).catch(() => undefined);
            }}
          />
        </div>
      </section>

      {/* 3. 系统权限 (Desktop) */}
      {bridge?.cua && cuaStatus && (
        <section className="space-y-2" data-setting-item-id="computer-control.permissions">
          <div className="text-[12px] font-medium text-[var(--rok-text-muted)]">
            {bi('系统权限', 'System Permissions', lang)}
          </div>
          <div className="rounded-[16px] bg-[var(--rok-bg-paper)] border border-[var(--rok-border-subtle)] divide-y divide-[var(--rok-border-subtle)] overflow-hidden">
            <div className="p-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <ShieldCheck className="w-4 h-4 text-[var(--rok-text-secondary)] shrink-0" />
                <div className="min-w-0">
                  <div className="text-[13.5px] font-medium text-[var(--rok-text-primary)]">
                    {bi('屏幕录制', 'Screen Recording', lang)}
                  </div>
                  <div className="text-[12px] text-[var(--rok-text-muted)]">
                    {bi('用于截图观测与视觉理解当前桌面内容', 'Required for screenshot observation and visual grounding', lang)}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void bridge.cua?.openPermissionSettings('screenRecording')}
                className={`h-7 px-3 rounded-full text-[11.5px] font-semibold cursor-pointer border shrink-0 ${
                  cuaStatus.permissions.screenRecording === 'granted'
                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25'
                    : 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/25'
                }`}
              >
                {cuaStatus.permissions.screenRecording}
              </button>
            </div>

            <div className="p-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <Shield className="w-4 h-4 text-[var(--rok-text-secondary)] shrink-0" />
                <div className="min-w-0">
                  <div className="text-[13.5px] font-medium text-[var(--rok-text-primary)]">
                    {bi('辅助功能', 'Accessibility', lang)}
                  </div>
                  <div className="text-[12px] text-[var(--rok-text-muted)]">
                    {bi('用于读取 AX 无障碍元素树与执行键鼠操控', 'Required for AX UI tree inspection and pointer/keyboard control', lang)}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void bridge.cua?.openPermissionSettings('accessibility')}
                className={`h-7 px-3 rounded-full text-[11.5px] font-semibold cursor-pointer border shrink-0 ${
                  cuaStatus.permissions.accessibility === 'granted'
                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25'
                    : 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/25'
                }`}
              >
                {cuaStatus.permissions.accessibility}
              </button>
            </div>
          </div>
        </section>
      )}

      {/* 4. 显示器与自检诊断 (Desktop) */}
      {bridge?.cua && (
        <section className="space-y-2" data-setting-item-id="computer-control.diagnostics">
          <div className="text-[12px] font-medium text-[var(--rok-text-muted)]">
            {bi('显示器与自检诊断', 'Displays & Diagnostics', lang)}
          </div>
          <div className="p-4 rounded-[16px] bg-[var(--rok-bg-paper)] border border-[var(--rok-border-subtle)] space-y-3">
            {(cuaStatus?.displays?.length ?? 0) > 0 && (
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <label
                  htmlFor="computer-control-display-select"
                  className="text-[13px] font-medium text-[var(--rok-text-primary)] shrink-0"
                >
                  {bi('目标显示器', 'Target Display', lang)} ({cuaStatus!.displays.length})
                </label>
                <RokBotSelect
                  id="computer-control-display-select"
                  size="sm"
                  testId="computer-control-display-select"
                  value={selectedDisplayId}
                  options={[
                    { value: '', label: bi('默认主显示器', 'Primary display (auto)', lang) },
                    ...cuaStatus!.displays.map((d, idx) => ({
                      value: d.id,
                      label: `${d.name || `${bi('显示器', 'Display', lang)} ${idx + 1}`} · ${d.width}×${d.height}${d.isPrimary ? ` (${bi('主屏', 'Primary', lang)})` : ''}`,
                    })),
                  ]}
                  onChange={(val) => setSelectedDisplayId(val)}
                  className="max-w-[280px]"
                />
              </div>
            )}

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                data-testid="computer-control-test-screenshot-btn"
                disabled={cuaBusy}
                onClick={() => void handleTestScreenshot()}
                className="h-8 px-3.5 rounded-full bg-[var(--rok-bg-card)] border border-[var(--rok-border)] hover:bg-[var(--rok-bg-surface-2)] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>{bi('测试截屏', 'Test Screenshot', lang)}</span>
              </button>
              <button
                type="button"
                data-testid="computer-control-ui-tree-btn"
                disabled={cuaBusy}
                onClick={() => void handleInspectUiTree()}
                className="h-8 px-3.5 rounded-full bg-[var(--rok-bg-card)] border border-[var(--rok-border)] hover:bg-[var(--rok-bg-surface-2)] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <TreePine className="w-3.5 h-3.5" />
                <span>{bi('检查 UI 树', 'Inspect UI Tree', lang)}</span>
              </button>
            </div>

            {shotDataUrl && (
              <button
                type="button"
                onClick={() => openLightbox([{ id: 'cua-shot', src: shotDataUrl, name: 'cua-screenshot.png' }], 0)}
                className="block rounded-[12px] overflow-hidden border border-[var(--rok-border)] cursor-zoom-in"
              >
                <img src={shotDataUrl} alt="CUA test screenshot" className="max-h-48 object-contain" />
              </button>
            )}
            {uiTreePreview && (
              <pre className="p-2.5 rounded-[12px] bg-[var(--rok-bg-code-block)] text-[11.5px] font-mono max-h-40 overflow-auto m-0">
                {uiTreePreview}
              </pre>
            )}
          </div>
        </section>
      )}

      {/* 5. 最近 CUA 操作日志 (Desktop) */}
      {bridge?.cua && (
        <section className="space-y-2" data-setting-item-id="computer-control.action-log">
          <div className="text-[12px] font-medium text-[var(--rok-text-muted)]">
            {bi('操作记录', 'Action History', lang)}
          </div>
          <div
            data-testid="computer-control-action-log"
            className="p-4 rounded-[16px] bg-[var(--rok-bg-paper)] border border-[var(--rok-border-subtle)] space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                data-testid="computer-control-action-log-toggle"
                onClick={() => {
                  const next = !actionLogOpen;
                  setActionLogOpen(next);
                  if (next) void loadActionLog();
                }}
                className="flex items-center gap-1.5 text-[13px] font-medium text-[var(--rok-text-primary)] cursor-pointer"
              >
                <History className="w-4 h-4 text-[var(--rok-text-secondary)]" />
                <span>
                  {bi('最近 CUA 操作日志', 'Recent CUA Action Log', lang)} (
                  {actionLog.length || cuaStatus?.actionLogCount || 0})
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform duration-200 ${
                    actionLogOpen ? '' : '-rotate-90'
                  }`}
                />
              </button>
              {actionLogOpen && (
                <button
                  type="button"
                  data-testid="computer-control-action-log-refresh"
                  disabled={actionLogLoading}
                  onClick={() => void loadActionLog()}
                  className="h-7 px-2.5 rounded-full bg-[var(--rok-bg-surface-2)] text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${actionLogLoading ? 'animate-spin' : ''}`} />
                  <span>{bi('刷新', 'Refresh', lang)}</span>
                </button>
              )}
            </div>

            {actionLogOpen && (
              <div className="rounded-[12px] border border-[var(--rok-border-subtle)] bg-[var(--rok-bg-card)] max-h-48 overflow-y-auto divide-y divide-[var(--rok-border-subtle)] text-[11.5px]">
                {actionLog.length === 0 ? (
                  <div className="py-4 text-center text-[var(--rok-text-muted)]">
                    {bi('暂无 CUA 操作记录', 'No CUA actions recorded yet', lang)}
                  </div>
                ) : (
                  actionLog.map((entry) => (
                    <div key={entry.id} className="px-3 py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`px-1.5 py-0 rounded text-[10px] font-bold uppercase ${
                              entry.ok
                                ? 'bg-[var(--rok-success)]/15 text-[var(--rok-success)]'
                                : 'bg-[var(--rok-danger)]/15 text-[var(--rok-danger)]'
                            }`}
                          >
                            {entry.ok ? 'OK' : 'ERR'}
                          </span>
                          <span className="font-mono font-semibold truncate">{entry.action}</span>
                        </div>
                        {entry.summary && (
                          <div className="text-[var(--rok-text-muted)] truncate mt-0.5">{entry.summary}</div>
                        )}
                      </div>
                      <span className="font-mono text-[10.5px] text-[var(--rok-text-muted)] shrink-0">
                        {entry.durationMs}ms
                      </span>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {/* 6. 远程已连接桌面控制 (Web) */}
      {!bridge?.cua && (
        <section className="space-y-2">
          <div className="text-[12px] font-medium text-[var(--rok-text-muted)]">
            {bi('远程桌面控制节点', 'Connected Desktop Nodes', lang)}
          </div>
          <div className="rounded-[16px] bg-[var(--rok-bg-paper)] border border-[var(--rok-border-subtle)] divide-y divide-[var(--rok-border-subtle)] overflow-hidden">
            {remoteDesktops.length === 0 ? (
              <div className="p-4 text-[12.5px] text-[var(--rok-text-muted)]">
                {bi(
                  '当前暂无在线桌面端连接。在桌面端登录后，可在此截屏或急停对应设备。',
                  'No desktop clients connected. Sign in on RokBot Desktop to capture screenshots or stop it from here.',
                  lang,
                )}
              </div>
            ) : (
              remoteDesktops.map((c) => {
                const shot = remoteShots[c.id];
                return (
                  <div key={c.id} className="p-4">
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-[13.5px] font-medium truncate">{c.label}</div>
                        <div className="text-[12px] text-[var(--rok-text-muted)] truncate">
                          {[c.platform, c.arch, c.hostname].filter(Boolean).join(' · ')}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          data-testid={`remote-cua-screenshot-btn-${c.id}`}
                          title={bi('截取该电脑当前屏幕画面', 'Capture current screen of this computer', lang)}
                          disabled={cuaBusyId === c.id}
                          onClick={() => void handleCaptureComputerScreenshot(c.id)}
                          className="h-7 px-3 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-card)] hover:bg-[var(--rok-bg-surface-2)] text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                        >
                          {cuaBusyId === c.id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Camera className="w-3 h-3" />
                          )}
                          <span>{bi('截屏', 'Screenshot', lang)}</span>
                        </button>
                        <button
                          type="button"
                          disabled={cuaBusyId === c.id}
                          onClick={() => void handleRemoteStopComputer(c.id)}
                          className="h-7 px-3 rounded-full bg-rose-500/12 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 text-[11.5px] font-semibold cursor-pointer disabled:opacity-40"
                        >
                          {bi('急停', 'Stop', lang)}
                        </button>
                      </div>
                    </div>
                    {shot && (
                      <ComputerScreenshotPreview
                        computerId={c.id}
                        label={c.label}
                        shot={shot}
                        busy={cuaBusyId === c.id}
                        lang={lang}
                        onRefresh={() => void handleCaptureComputerScreenshot(c.id)}
                        onZoom={() => openLightbox([{ id: `cua-remote-${c.id}`, src: shot.dataUrl, name: `${c.label}.jpg` }], 0)}
                        onClose={() =>
                          setRemoteShots((prev) => {
                            const next = { ...prev };
                            delete next[c.id];
                            return next;
                          })
                        }
                      />
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>
      )}
    </div>
  );
};
