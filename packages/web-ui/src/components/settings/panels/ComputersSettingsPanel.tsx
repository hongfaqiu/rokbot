import React, { useEffect, useState } from 'react';
import { RokBotSelect } from '@/components/common/RokBotSelect';
import { Camera, ChevronRight, Cpu, HardDrive, Loader2, RefreshCw } from 'lucide-react';
import type { LocalToolPermission } from '@rokbot/protocol';
import { bi } from '@/lib/i18n';
import { isAdminAccount, isMemberAccount } from '@/lib/permissions';
import { useSessionStore } from '@/stores/session-store';
import { useUiStore } from '@/stores/ui-store';
import { api, type AgyMachineInfo, type ComputerNodeInfo } from '@/transport';
import { isPluginEnabledInRuntime, usePluginRuntime } from '@/components/plugins/PluginSlotRenderer';
import { getDesktopBridge } from '@/transport/desktop-bridge';
import { ComputerScreenshotPreview, extractComputerScreenshot, type ComputerShotPreview } from './ComputerScreenshotPreview';

export const ComputersSettingsPanel: React.FC = () => {
  const lang = useSessionStore((s) => s.lang);
  const activeAccount = useSessionStore((s) => s.activeAccount);
  const isMember = isMemberAccount(activeAccount);
  const isStrictAdmin = isAdminAccount(activeAccount);
  const hostSettings = useSessionStore((s) => s.hostSettings);
  const updateHostSettings = useSessionStore((s) => s.updateHostSettings);
  const openSettings = useUiStore((s) => s.openSettings);
  const openLightbox = useUiStore((s) => s.openLightbox);
  const openWorkbenchTab = useUiStore((s) => s.openWorkbenchTab);
  const pushToast = useUiStore((s) => s.pushToast);
  const { runtime: pluginRuntime } = usePluginRuntime();
  const agyRemoteEnabled = isPluginEnabledInRuntime(pluginRuntime, 'agy-remote');
  const codingWorkbenchEnabled = isPluginEnabledInRuntime(pluginRuntime, 'coding-workbench');
  const [computers, setComputers] = useState<ComputerNodeInfo[]>([]);
  const [cuaBusyId, setCuaBusyId] = useState<string | null>(null);
  const [permBusyId, setPermBusyId] = useState<string | null>(null);
  const [shotsByComputerId, setShotsByComputerId] = useState<Record<string, ComputerShotPreview>>({});
  const [agyMachines, setAgyMachines] = useState<AgyMachineInfo[]>([]);
  const [agyBusyId, setAgyBusyId] = useState<string | null>(null);
  const [wbMachines, setWbMachines] = useState<
    Array<{
      machineId: string;
      label: string;
      platform: string;
      hubOnline: boolean;
      runningCount?: number;
      waitingCount?: number;
      engines?: { codex?: boolean; claude?: boolean; agy?: boolean; acp?: boolean };
      transport?: string;
    }>
  >([]);
  const [refreshing, setRefreshing] = useState(false);
  const [otherExpanded, setOtherExpanded] = useState(true);
  const [desktopLocalPerm, setDesktopLocalPerm] = useState<LocalToolPermission | null>(null);

  const loadComputers = () => {
    setRefreshing(true);
    void api
      .getComputers()
      .then((r) => {
        setComputers(r.computers ?? []);
      })
      .catch(() => undefined)
      .finally(() => setRefreshing(false));
    if (agyRemoteEnabled) {
      void api
        .listAgyMachines()
        .then((list) => setAgyMachines(list))
        .catch(() => undefined);
    } else {
      setAgyMachines([]);
    }
    if (codingWorkbenchEnabled && typeof api.listWorkbenchProxyMachines === 'function') {
      void api
        .listWorkbenchProxyMachines()
        .then((list) => setWbMachines(list))
        .catch(() => setWbMachines([]));
    } else {
      setWbMachines([]);
    }
  };

  const handleRemoteStopComputer = async (computerId: string) => {
    setCuaBusyId(computerId);
    try {
      await api.emergencyStopComputer(computerId, 'settings-panel');
      pushToast(bi('已发送急停指令', 'Emergency stop sent', lang), 'warning');
      loadComputers();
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
      setShotsByComputerId((prev) => ({ ...prev, [computerId]: shot }));
      pushToast(bi('已获取屏幕截图', 'Screenshot captured', lang), 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('截屏失败', 'Screenshot failed', lang), 'danger');
    } finally {
      setCuaBusyId(null);
    }
  };

  const handleUpdateComputerPermission = async (computer: ComputerNodeInfo, mode: LocalToolPermission) => {
    setPermBusyId(computer.id);
    setComputers((prev) =>
      prev.map((item) => (item.id === computer.id ? { ...item, localToolPermission: mode } : item)),
    );
    try {
      await updateHostSettings({
        localToolPermission: mode,
        localToolPermissionMachineId: computer.id,
      });
      const modeLabel =
        mode === 'always'
          ? bi('始终允许', 'Always', lang)
          : mode === 'never'
            ? bi('从不允许', 'Never', lang)
            : bi('每次询问', 'Ask', lang);
      pushToast(
        bi(`${computer.label} 执行权限已设为「${modeLabel}」`, `${computer.label} permission set to ${modeLabel}`, lang),
        'success',
      );
    } catch (err) {
      loadComputers();
      pushToast(
        err instanceof Error ? err.message : bi('更新电脑执行权限失败', 'Failed to update computer permission', lang),
        'danger',
      );
    } finally {
      setPermBusyId(null);
    }
  };

  const toggleAgyCaffeinate = async (machine: AgyMachineInfo) => {
    if (agyBusyId) return;
    setAgyBusyId(machine.machineId);
    const next = !(machine.caffeinate?.enabled ?? false);
    try {
      const res = await api.executePluginAction('agy-remote', {
        actionId: 'caffeinate',
        payload: { enabled: next, machineId: machine.machineId },
      });
      const enabled = Boolean((res.data as { enabled?: boolean } | undefined)?.enabled ?? next);
      setAgyMachines((prev) =>
        prev.map((m) =>
          m.machineId === machine.machineId
            ? { ...m, caffeinate: { ...(m.caffeinate ?? { pid: null, since: null }), enabled } }
            : m,
        ),
      );
      pushToast(
        enabled
          ? bi('已开启防休眠', 'Keep-awake enabled', lang)
          : bi('已关闭防休眠', 'Keep-awake disabled', lang),
        'success',
      );
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : bi('切换防休眠失败', 'Failed to toggle keep-awake', lang),
        'danger',
      );
    } finally {
      setAgyBusyId(null);
    }
  };

  useEffect(() => {
    loadComputers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agyRemoteEnabled, codingWorkbenchEnabled]);

  useEffect(() => {
    const bridge = getDesktopBridge();
    const getter = bridge?.exec?.getLocalToolPermission ?? bridge?.getLocalToolPermission;
    if (!getter) {
      setDesktopLocalPerm(null);
      return;
    }
    let cancelled = false;
    void getter()
      .then((mode) => {
        if (!cancelled && (mode === 'ask' || mode === 'always' || mode === 'never')) {
          setDesktopLocalPerm(mode);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [hostSettings.localToolPermission, hostSettings.localToolPermissionByMachineId]);

  const primaryHost =
    computers.find((c) => c.connected)?.hostname ||
    computers.find((c) => c.connected)?.label ||
    (typeof window !== 'undefined' ? window.location.hostname : 'localhost');

  return (
    <div data-testid="settings-panel-computers" className="space-y-5">
      {/* 1. 你的电脑 (Your Computer grouped card matching orig-rokbot-desktop-computer-manage.png) */}
      <section className="space-y-2" data-setting-item-id="computers.local">
        <div className="flex items-center justify-between gap-2 text-[12px] font-medium text-[var(--rok-text-muted)]">
          <span>{bi('你的电脑', 'Your Computer', lang)}</span>
          <span className="truncate max-w-[260px] text-[var(--rok-text-secondary)]">{primaryHost}</span>
        </div>
        <div className="rounded-[16px] bg-[var(--rok-bg-paper)] border border-[var(--rok-border-subtle)] divide-y divide-[var(--rok-border-subtle)] overflow-hidden">
          <div className="p-4 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="text-[13.5px] font-medium text-[var(--rok-text-primary)]">
                {bi('在这台电脑上执行', 'Execute on this computer', lang)}
              </div>
              <div className="text-[12px] text-[var(--rok-text-muted)] mt-0.5">
                {getDesktopBridge()
                  ? bi(
                      '允许 RokBot 在你的电脑上打开文件并运行任务。自动审核仍会先检查所有操作。',
                      'Allow RokBot to open files and run tasks on this computer. Auto-review still checks actions first.',
                      lang,
                    )
                  : bi(
                      '允许 RokBot 在未单独配置的电脑上默认执行任务，可在下方为每台电脑单独调整权限。自动审核仍会先检查所有操作。',
                      'Default execution permission for computers without a custom override below. Auto-review still checks actions first.',
                      lang,
                    )}
              </div>
            </div>
            <RokBotSelect
              size="pill"
              testId="computers-local-tool-perm-select"
              value={desktopLocalPerm ?? hostSettings.localToolPermission ?? 'ask'}
              disabled={isMember && !(getDesktopBridge()?.exec?.setLocalToolPermission ?? getDesktopBridge()?.setLocalToolPermission)}
              options={[
                { value: 'ask', label: bi('每次询问', 'Ask', lang) },
                { value: 'always', label: bi('始终允许', 'Always', lang) },
                { value: 'never', label: bi('从不允许', 'Never', lang) },
              ]}
              onChange={(val) => {
                const mode = val as LocalToolPermission;
                const bridge = getDesktopBridge();
                const desktopSetter = bridge?.exec?.setLocalToolPermission ?? bridge?.setLocalToolPermission;
                if (desktopSetter) {
                  void desktopSetter(mode)
                    .then((next) => {
                      setDesktopLocalPerm(next);
                      void api
                        .getHostSettings()
                        .then((s) => useSessionStore.getState().setHostSettingsLocal(s))
                        .catch(() => undefined);
                      pushToast(bi('本地工具权限已更新', 'Local tool permission updated', lang), 'success');
                    })
                    .catch((err) => {
                      pushToast(
                        err instanceof Error ? err.message : bi('更新本地工具权限失败', 'Failed to update local tool permission', lang),
                        'danger',
                      );
                    });
                  return;
                }
                void updateHostSettings({
                  localToolPermission: mode,
                })
                  .then(() => pushToast(bi('本地工具权限已更新', 'Local tool permission updated', lang), 'success'))
                  .catch((err) => {
                    pushToast(
                      err instanceof Error ? err.message : bi('更新本地工具权限失败', 'Failed to update local tool permission', lang),
                      'danger',
                    );
                  });
              }}
              className="h-8 px-3 bg-[var(--rok-bg-card)] shrink-0"
            />
          </div>

          <div className="px-4 py-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <Cpu className="w-4 h-4 text-[var(--rok-text-primary)] shrink-0" />
              <div className="min-w-0">
                <div className="text-[13.5px] font-medium text-[var(--rok-text-primary)] truncate">
                  {bi('已连接电脑与执行节点', 'Execution Nodes & Tailnet', lang)}
                </div>
              </div>
            </div>
            <button
              type="button"
              data-testid="computers-refresh-btn"
              onClick={loadComputers}
              className="h-8 px-3.5 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-card)] hover:bg-[var(--rok-bg-surface-2)] text-[12.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition shrink-0"
              aria-label={bi('刷新节点', 'Refresh nodes', lang)}
            >
              <RefreshCw className={`w-3 h-3 ${refreshing ? 'animate-spin' : ''}`} />
              <span>{bi('重试', 'Retry', lang)}</span>
            </button>
          </div>

          <div data-setting-item-id="computers.remote">
            <button
              type="button"
              onClick={() => setOtherExpanded((o) => !o)}
              className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[var(--rok-bg-surface-2)]/40 cursor-pointer transition"
            >
              <div className="min-w-0">
                <div className="text-[13.5px] font-medium text-[var(--rok-text-primary)]">
                  {bi('其他电脑', 'Other Computers', lang)}
                </div>
                <div className="text-[12px] text-[var(--rok-text-muted)] truncate mt-0.5">
                  {computers.length === 0
                    ? bi('暂无已注册节点', 'No execution nodes registered', lang)
                    : computers.map((c) => c.hostname || c.label).join(' · ')}
                </div>
              </div>
              <span className="inline-flex items-center gap-1 text-[12.5px] text-[var(--rok-text-muted)] tabular-nums shrink-0">
                <span>{computers.length}</span>
                <ChevronRight className={`w-3.5 h-3.5 transition-transform ${otherExpanded ? 'rotate-90' : ''}`} />
              </span>
            </button>

            {otherExpanded && computers.length > 0 && (
              <div className="px-4 pb-3 divide-y divide-[var(--rok-border-subtle)] border-t border-[var(--rok-border-subtle)] bg-[var(--rok-bg-card)]/50">
                {computers.map((c) => {
                  const isBoxd = c.id === 'boxd-primary' || c.id.startsWith('boxd');
                  const rawPerm =
                    hostSettings.localToolPermissionByMachineId?.[c.id] ??
                    c.localToolPermission ??
                    hostSettings.localToolPermission;
                  const effectivePerm: LocalToolPermission =
                    rawPerm === 'always' || rawPerm === 'never' || rawPerm === 'ask' ? rawPerm : 'ask';
                  const canEditPerm =
                    !isMember || (!isBoxd && c.id !== 'local-virtual' && c.id !== 'host-local');
                  const shot = shotsByComputerId[c.id];
                  return (
                    <div
                      key={c.id}
                      data-testid={`computer-node-${c.id}`}
                      className="py-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2.5">
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <HardDrive className="w-4 h-4 text-[var(--rok-text-secondary)] shrink-0" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[13px] font-medium truncate">{c.label}</span>
                              {isBoxd && (
                                <span className="text-[10.5px] px-1.5 py-0.5 rounded-full bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-secondary)] font-semibold">
                                  boxd
                                </span>
                              )}
                              {c.cuaReady || (c.connected && c.capabilities?.includes('gui')) ? (
                                <span className="text-[10.5px] px-1.5 py-0.5 rounded-full bg-[var(--rok-success)]/12 text-[var(--rok-success)] font-semibold">
                                  {bi('CUA 就绪', 'CUA Ready', lang)}
                                </span>
                              ) : c.cuaEnabled ? (
                                <span className="text-[10.5px] px-1.5 py-0.5 rounded-full bg-[var(--rok-warning)]/15 text-[var(--rok-warning)] font-semibold">
                                  {bi('CUA 已启用', 'CUA Enabled', lang)}
                                </span>
                              ) : null}
                            </div>
                            <div className="text-[11.5px] text-[var(--rok-text-muted)] truncate">
                              {[c.platform, c.arch, c.hostname, c.capabilities?.join(' · ')].filter(Boolean).join(' · ')}
                            </div>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <RokBotSelect
                            size="pill"
                            testId={`computer-perm-select-${c.id}`}
                            value={effectivePerm}
                            disabled={!canEditPerm || permBusyId === c.id}
                            options={[
                              { value: 'ask', label: bi('每次询问', 'Ask', lang) },
                              { value: 'always', label: bi('始终允许', 'Always', lang) },
                              { value: 'never', label: bi('从不允许', 'Never', lang) },
                            ]}
                            onChange={(val) => void handleUpdateComputerPermission(c, val as LocalToolPermission)}
                            className="h-7 px-2.5 text-[11px] bg-[var(--rok-bg-card)] shrink-0"
                          />
                          {c.connected && !isBoxd && c.cuaEnabled !== false && (
                            <>
                              <button
                                type="button"
                                data-testid={`computer-screenshot-btn-${c.id}`}
                                title={bi('截取该电脑当前屏幕画面', 'Capture current screen of this computer', lang)}
                                disabled={cuaBusyId === c.id}
                                onClick={() => void handleCaptureComputerScreenshot(c.id)}
                                className="h-6.5 px-2 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-card)] hover:bg-[var(--rok-bg-surface-2)] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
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
                                className="h-6.5 px-2 rounded-full bg-rose-500/12 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 text-[11px] font-semibold cursor-pointer disabled:opacity-40"
                              >
                                {bi('急停', 'Stop', lang)}
                              </button>
                            </>
                          )}
                          <span className={`text-xs font-semibold shrink-0 ${c.connected ? 'text-[var(--rok-success)]' : 'text-[var(--rok-text-muted)]'}`}>
                            {c.connected ? bi('在线', 'Online', lang) : bi('离线', 'Offline', lang)}
                          </span>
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
                          onZoom={() => openLightbox([{ id: `computer-shot-${c.id}`, src: shot.dataUrl, name: `${c.label}.jpg` }], 0)}
                          onClose={() =>
                            setShotsByComputerId((prev) => {
                              const next = { ...prev };
                              delete next[c.id];
                              return next;
                            })
                          }
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 3. Antigravity 远程托管 (AGY Remote L2 Fusion — admin only when plugin is enabled) */}
      {agyRemoteEnabled && isStrictAdmin && (
      <section data-testid="computers-agy-remote-section" className="space-y-2">
        <div className="flex items-center justify-between gap-2 text-[12px] font-medium text-[var(--rok-text-muted)]">
          <span>{bi('Antigravity 远程托管', 'Antigravity Remote Hosting', lang)}</span>
          <button
            type="button"
            onClick={() => openWorkbenchTab('agy-remote')}
            className="text-[11.5px] font-semibold text-[var(--rok-blue-accent)] hover:underline cursor-pointer"
          >
            {bi('打开工作台', 'Open Workbench', lang)}
          </button>
        </div>
        <div className="rounded-[16px] bg-[var(--rok-bg-paper)] border border-[var(--rok-border-subtle)] divide-y divide-[var(--rok-border-subtle)] overflow-hidden">
          {agyMachines.length === 0 ? (
            <div className="p-4 flex items-center justify-between gap-3">
              <div className="text-[12.5px] text-[var(--rok-text-muted)]">
                {bi(
                  '未检测到在线的 Antigravity 托管节点，启动桌面端后将自动通过安全隧道注册。',
                  'No active Antigravity nodes detected. Open the desktop app to auto-register over the tunnel.',
                  lang,
                )}
              </div>
              <button
                type="button"
                onClick={() => openWorkbenchTab('agy-remote')}
                className="h-7 px-3 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-card)] hover:bg-[var(--rok-bg-surface-2)] text-[11.5px] font-semibold cursor-pointer shrink-0"
              >
                {bi('打开', 'Open', lang)}
              </button>
            </div>
          ) : (
            agyMachines.map((m) => (
              <div
                key={m.machineId}
                data-testid={`computers-agy-node-${m.machineId}`}
                className="p-3.5 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        m.hubOnline ? 'bg-[var(--rok-success)]' : 'bg-[var(--rok-text-muted)]/50'
                      }`}
                    />
                    <span className="text-[13.5px] font-semibold text-[var(--rok-text-primary)] truncate">
                      {m.label}
                    </span>
                    <span className="text-[10.5px] px-1.5 py-0.5 rounded-full bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-secondary)] font-semibold">
                      {m.source === 'tunnel' ? bi('隧道', 'Tunnel', lang) : bi('本地', 'Local', lang)}
                    </span>
                    {typeof m.runningCount === 'number' && m.runningCount > 0 && (
                      <span className="text-[10.5px] px-1.5 py-0.5 rounded-full bg-[var(--rok-blue-accent)]/12 text-[var(--rok-blue-accent)] font-semibold">
                        {bi(`${m.runningCount} 运行中`, `${m.runningCount} running`, lang)}
                      </span>
                    )}
                  </div>
                  <div className="text-[11.5px] text-[var(--rok-text-muted)] mt-0.5 truncate">
                    {[m.platform, m.machineId].filter(Boolean).join(' · ')}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={agyBusyId === m.machineId}
                    onClick={() => void toggleAgyCaffeinate(m)}
                    className={`h-7 px-2.5 rounded-full border text-[11.5px] font-medium cursor-pointer transition ${
                      m.caffeinate?.enabled
                        ? 'border-amber-500/40 bg-amber-500/12 text-amber-600 dark:text-amber-400'
                        : 'border-[var(--rok-border)] bg-[var(--rok-bg-card)] text-[var(--rok-text-secondary)] hover:bg-[var(--rok-bg-surface-2)]'
                    }`}
                  >
                    {m.caffeinate?.enabled
                      ? bi('防休眠开', 'Awake On', lang)
                      : bi('防休眠关', 'Awake Off', lang)}
                  </button>
                  <button
                    type="button"
                    onClick={() => openWorkbenchTab('agy-lan-ports', { machineId: m.machineId })}
                    className="h-7 px-2.5 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-card)] hover:bg-[var(--rok-bg-surface-2)] text-[11.5px] font-medium cursor-pointer"
                  >
                    {bi('端口', 'Ports', lang)}
                  </button>
                  <button
                    type="button"
                    onClick={() => openWorkbenchTab('agy-remote', { machineId: m.machineId })}
                    className="h-7 px-3 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-[11.5px] font-semibold cursor-pointer"
                  >
                    {bi('打开', 'Open', lang)}
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </section>
      )}

      {/* 4. 编码工作台托管节点 (Coding Workbench plugin — admin only when plugin is enabled) */}
      {codingWorkbenchEnabled && isStrictAdmin && (
      <section data-testid="computers-coding-workbench-section" className="space-y-2">
        <div className="flex items-center justify-between gap-2 text-[12px] font-medium text-[var(--rok-text-muted)]">
          <span>{bi('编码工作台节点', 'Coding Workbench Nodes', lang)}</span>
          <button
            type="button"
            onClick={() => openWorkbenchTab('coding-workbench')}
            className="text-[11.5px] font-semibold text-[var(--rok-blue-accent)] hover:underline cursor-pointer"
          >
            {bi('打开工作台', 'Open Workbench', lang)}
          </button>
        </div>
        <div className="rounded-[16px] bg-[var(--rok-bg-paper)] border border-[var(--rok-border-subtle)] divide-y divide-[var(--rok-border-subtle)] overflow-hidden">
          {wbMachines.length === 0 ? (
            <div className="p-4 flex items-center justify-between gap-3">
              <div className="text-[12.5px] text-[var(--rok-text-muted)]">
                {bi(
                  '未检测到在线的编码工作台节点，启动桌面端后将自动通过安全隧道注册。',
                  'No active Coding Workbench nodes detected. Open the desktop app to auto-register over the tunnel.',
                  lang,
                )}
              </div>
              <button
                type="button"
                onClick={() => openWorkbenchTab('coding-workbench')}
                className="h-7 px-3 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-card)] hover:bg-[var(--rok-bg-surface-2)] text-[11.5px] font-semibold cursor-pointer shrink-0"
              >
                {bi('打开', 'Open', lang)}
              </button>
            </div>
          ) : (
            wbMachines.map((m) => (
              <div
                key={m.machineId}
                data-testid={`computers-wb-node-${m.machineId}`}
                className="p-3.5 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        m.hubOnline ? 'bg-[var(--rok-success)]' : 'bg-[var(--rok-text-muted)]/50'
                      }`}
                    />
                    <span className="text-[13.5px] font-semibold text-[var(--rok-text-primary)] truncate">
                      {m.label}
                    </span>
                    <span className="text-[10.5px] px-1.5 py-0.5 rounded-full bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-secondary)] font-semibold">
                      {m.transport === 'tunnel' ? bi('隧道', 'Tunnel', lang) : bi('本地', 'Local', lang)}
                    </span>
                    {m.engines?.codex && (
                      <span className="text-[10.5px] px-1.5 py-0.5 rounded-full bg-[var(--rok-success)]/12 text-[var(--rok-success)] font-semibold">
                        Codex
                      </span>
                    )}
                    {m.engines?.claude && (
                      <span className="text-[10.5px] px-1.5 py-0.5 rounded-full bg-[var(--rok-success)]/12 text-[var(--rok-success)] font-semibold">
                        Claude
                      </span>
                    )}
                    {m.engines?.agy && (
                      <span className="text-[10.5px] px-1.5 py-0.5 rounded-full bg-[var(--rok-success)]/12 text-[var(--rok-success)] font-semibold">
                        AGY ACP
                      </span>
                    )}
                    {m.engines?.acp && (
                      <span className="text-[10.5px] px-1.5 py-0.5 rounded-full bg-[var(--rok-success)]/12 text-[var(--rok-success)] font-semibold">
                        ACP
                      </span>
                    )}
                  </div>
                  <div className="text-[11.5px] text-[var(--rok-text-muted)] mt-0.5 truncate">
                    {[m.platform, m.machineId].filter(Boolean).join(' · ')}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => openWorkbenchTab('coding-workbench', { machineId: m.machineId })}
                  className="h-7 px-3 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-[11.5px] font-semibold cursor-pointer shrink-0"
                >
                  {bi('打开', 'Open', lang)}
                </button>
              </div>
            ))
          )}
        </div>
      </section>
      )}

      {/* Quick links to Auto Review & Diagnostics (admin-only host diagnostics) */}
      {isStrictAdmin && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => openSettings('autoreview')}
            className="h-8 px-3.5 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-card)] hover:bg-[var(--rok-bg-surface-2)] text-xs font-medium cursor-pointer transition"
          >
            {bi('自动审查规则', 'Auto Review Rules', lang)}
          </button>
          <button
            type="button"
            onClick={() => openSettings('diagnostics')}
            className="h-8 px-3.5 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-card)] hover:bg-[var(--rok-bg-surface-2)] text-xs font-medium cursor-pointer transition"
          >
            {bi('运行诊断', 'Run Diagnostics', lang)}
          </button>
        </div>
      )}
    </div>
  );
};
