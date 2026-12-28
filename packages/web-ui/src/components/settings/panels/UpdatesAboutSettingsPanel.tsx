import React, { useEffect, useState } from 'react';
import { RokBotSelect } from '@/components/common/RokBotSelect';
import { CheckCircle2, Download, Loader2, Sparkles } from 'lucide-react';
import { compareSemver, isNewerSemver, WEB_UI_VERSION } from '@/lib/app-version';
import { bi } from '@/lib/i18n';
import { isAdminAccount, isMemberAccount } from '@/lib/permissions';
import { useSessionStore } from '@/stores/session-store';
import { useUiStore } from '@/stores/ui-store';
import { api } from '@/transport';
import { getDesktopBridge, openHostAdminUrl, type DesktopUpdateInfo, type DesktopUpdatePreferences, type DesktopUpdateTrack } from '@/transport/desktop-bridge';
import { RokBotSwitch } from '@/components/common/RokBotSwitch';
import { ChangelogList } from '../ChangelogModal';

export const UpdatesAboutSettingsPanel: React.FC = () => {
  const lang = useSessionStore((s) => s.lang);
  const hostVersion = useSessionStore((s) => s.hostVersion);
  const activeAccount = useSessionStore((s) => s.activeAccount);
  const isMember = isMemberAccount(activeAccount);
  const isStrictAdmin = isAdminAccount(activeAccount);
  const closeSettings = useUiStore((s) => s.closeSettings);
  const setOnboardingOpen = useUiStore((s) => s.setOnboardingOpen);
  const appUpdateNotice = useUiStore((s) => s.appUpdateNotice);
  const setAppUpdateNotice = useUiStore((s) => s.setAppUpdateNotice);
  const updatesRevision = useUiStore((s) => s.updatesRevision);
  const pushToast = useUiStore((s) => s.pushToast);
  const bridge = getDesktopBridge();
  const [desktopVersion, setDesktopVersion] = useState<string | null>(
    () => bridge?.bootSnapshot?.appVersion ?? null,
  );
  const [updateState, setUpdateState] = useState<DesktopUpdateInfo | null>(
    () => bridge?.bootSnapshot?.updateState ?? null,
  );
  const [updatePrefs, setUpdatePrefs] = useState<DesktopUpdatePreferences>(() => ({
    track: bridge?.bootSnapshot?.preferences?.update?.track ?? 'update',
    autoUpdateWhenIdle: bridge?.bootSnapshot?.preferences?.update?.autoUpdateWhenIdle ?? true,
  }));
  const [updateInfo, setUpdateInfo] = useState<string | null>(null);
  const [webUpdateAvailable, setWebUpdateAvailable] = useState<{
    version: string;
    notes?: string;
    notesZh?: string;
    notesEn?: string;
    notesByLocale?: Record<string, string>;
    downloadUrl?: string;
  } | null>(() =>
    !bridge &&
    appUpdateNotice?.platform === 'web' &&
    isNewerSemver(appUpdateNotice.versionName, WEB_UI_VERSION)
      ? {
          version: appUpdateNotice.versionName,
          notes: appUpdateNotice.releaseNotes,
          notesZh: appUpdateNotice.releaseNotesZh,
          notesEn: appUpdateNotice.releaseNotesEn,
          notesByLocale: appUpdateNotice.releaseNotesByLocale,
          downloadUrl: appUpdateNotice.downloadUrl,
        }
      : null,
  );
  const [webUpdating, setWebUpdating] = useState(false);
  const [webUpdateError, setWebUpdateError] = useState<string | null>(null);

  // Host update backend config state (admin-only)
  const [hostCfgLoading, setHostCfgLoading] = useState(!isMember);
  const [hostCfgSaving, setHostCfgSaving] = useState(false);
  const [hostCfgSyncing, setHostCfgSyncing] = useState(false);
  const [hostCfgNotifying, setHostCfgNotifying] = useState(false);
  const [canEditHostCfg, setCanEditHostCfg] = useState(false);
  const [hostCfg, setHostCfg] = useState<import('@/transport/api-client').HostUpdatesConfig | null>(null);
  const [hostStatus, setHostStatus] = useState<import('@/transport/api-client').HostUpdatesStatus | null>(null);
  const [upstreamBaseUrl, setUpstreamBaseUrl] = useState('https://updates.rokbot.cosfoc.com');
  const [androidFeedOverride, setAndroidFeedOverride] = useState('');
  const [intervalMin, setIntervalMin] = useState('30');
  const [adminOverview, setAdminOverview] = useState<Awaited<ReturnType<typeof api.getUpdatesOverview>> | null>(null);
  const [hostUpdating, setHostUpdating] = useState(false);
  const [hostUpdatingNotice, setHostUpdatingNotice] = useState<string | null>(null);
  const [remoteWebUpdating, setRemoteWebUpdating] = useState(false);
  const [remoteComputerBusyId, setRemoteComputerBusyId] = useState<string | null>(null);

  const loadHostUpdatesConfig = async () => {
    if (isMember) {
      setHostCfg(null);
      setHostStatus(null);
      setAdminOverview(null);
      setCanEditHostCfg(false);
      setHostCfgLoading(false);
      return;
    }
    setHostCfgLoading(true);
    try {
      const res = await api.getUpdatesConfig();
      setCanEditHostCfg(Boolean(res.canEdit));
      setHostCfg(res.config);
      setHostStatus(res.status);
      setUpstreamBaseUrl(res.config.upstreamBaseUrl);
      setAndroidFeedOverride(res.config.platformUrls?.android ?? '');
      setIntervalMin(String(res.config.autoCheckIntervalMinutes ?? 30));
      if (res.canEdit) {
        try {
          const ov = await api.getUpdatesOverview();
          setAdminOverview(ov);
        } catch {
          setAdminOverview(null);
        }
      }
    } catch {
      // Older host may not support /local/updates/config
    } finally {
      setHostCfgLoading(false);
    }
  };

  const refreshAdminOverview = async () => {
    if (isMember || hostUpdating) return;
    try {
      const ov = await api.getUpdatesOverview({ refresh: true });
      setAdminOverview(ov);
      setHostStatus(ov.status);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'danger');
    }
  };

  const hasAvailableRemoteUpdate = (info: {
    currentVersion?: string | null;
    latestVersion?: string | null;
    updateAvailable?: boolean;
  }): boolean => {
    const latest = typeof info.latestVersion === 'string' ? info.latestVersion.trim() : '';
    if (!latest) return false;
    const current = typeof info.currentVersion === 'string' ? info.currentVersion.trim() : '';
    if (current && !isNewerSemver(latest, current)) return false;
    if (typeof info.updateAvailable === 'boolean') return info.updateAvailable;
    return Boolean(current);
  };

  const triggerSeamlessHostUpdate = async () => {
    if (hostUpdating || !adminOverview || !hasAvailableRemoteUpdate(adminOverview.host)) return;
    setHostUpdating(true);
    setHostUpdatingNotice(bi('正在下载并无感更新 Host 服务…', 'Downloading & applying seamless Host update…', lang));
    try {
      const res = await api.applyHostUpdate();
      setHostUpdatingNotice(
        bi(
          `Host 已更新至 v${res.version}，正在无感重启恢复连接…`,
          `Host updated to v${res.version}, restarting seamlessly…`,
          lang,
        ),
      );
      // Poll until the restarted Host is back online on the target version
      const started = Date.now();
      const targetVersion = typeof res.version === 'string' ? res.version.trim() : '';
      const requireVersionMatch = Boolean(targetVersion && res.restarting);
      let recovered = false;
      while (Date.now() - started < 45_000) {
        await new Promise((r) => setTimeout(r, 1200));
        try {
          const st = await api.getHostStatus();
          if (st?.hostVersion) {
            const reachedTarget =
              !requireVersionMatch || compareSemver(st.hostVersion, targetVersion) >= 0;
            if (reachedTarget) {
              recovered = true;
              useSessionStore.setState({ hostVersion: st.hostVersion });
              setHostUpdatingNotice(null);
              pushToast(
                bi(`Host 无感更新完成：v${st.hostVersion}`, `Host updated seamlessly: v${st.hostVersion}`, lang),
                'success',
              );
              await loadHostUpdatesConfig();
              break;
            }
          }
        } catch {
          // still restarting (502 / connection reset during handoff is expected)
        }
      }
      if (!recovered) {
        setHostUpdatingNotice(
          bi(
            'Host 仍在重启恢复中，请稍后点击刷新查看状态。',
            'Host is still restarting; please click Refresh shortly to check status.',
            lang,
          ),
        );
      }
    } catch (err) {
      setHostUpdatingNotice(null);
      pushToast(err instanceof Error ? err.message : String(err), 'danger');
    } finally {
      setHostUpdating(false);
    }
  };

  const triggerRemoteWebUpdate = async () => {
    if (remoteWebUpdating || !adminOverview || !hasAvailableRemoteUpdate(adminOverview.web)) return;
    setRemoteWebUpdating(true);
    try {
      const res = await api.applyWebUpdate();
      pushToast(bi(`Web UI 已热更新至 v${res.version}`, `Web UI updated to v${res.version}`, lang), 'success');
      if (!bridge) {
        window.location.reload();
      } else {
        await loadHostUpdatesConfig();
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'danger');
    } finally {
      setRemoteWebUpdating(false);
    }
  };

  const triggerRemoteComputerUpdate = async (computerId: string, targetVersion?: string | null) => {
    const targetPc = adminOverview?.computers.find((c) => c.id === computerId);
    if (
      remoteComputerBusyId === computerId ||
      !targetPc ||
      !hasAvailableRemoteUpdate({
        currentVersion: targetPc.appVersion,
        latestVersion: targetPc.latestVersion,
        updateAvailable: targetPc.updateAvailable,
      })
    ) {
      return;
    }
    setRemoteComputerBusyId(computerId);
    try {
      await api.applyComputerUpdate(computerId, {
        ...(targetVersion ? { targetVersion } : {}),
        autoRestart: true,
      });
      pushToast(bi('已下发桌面端更新并自动重启指令', 'Remote desktop update & auto-restart queued', lang), 'success');
      await loadHostUpdatesConfig();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'danger');
    } finally {
      setRemoteComputerBusyId(null);
    }
  };

  useEffect(() => {
    void loadHostUpdatesConfig();
  }, [updatesRevision, isMember]);

  useEffect(() => {
    if (bridge) return;
    if (appUpdateNotice?.platform === 'web' && isNewerSemver(appUpdateNotice.versionName, WEB_UI_VERSION)) {
      setWebUpdateAvailable({
        version: appUpdateNotice.versionName,
        notes: appUpdateNotice.releaseNotes,
        notesZh: appUpdateNotice.releaseNotesZh,
        notesEn: appUpdateNotice.releaseNotesEn,
        notesByLocale: appUpdateNotice.releaseNotesByLocale,
        downloadUrl: appUpdateNotice.downloadUrl,
      });
    }
  }, [bridge, appUpdateNotice]);

  const saveHostUpdatesConfig = async () => {
    if (!hostCfg) return;
    setHostCfgSaving(true);
    try {
      const parsedInterval = Math.max(5, Math.min(1440, Number.parseInt(intervalMin, 10) || 30));
      const res = await api.updateUpdatesConfig({
        enabled: hostCfg.enabled,
        upstreamBaseUrl: upstreamBaseUrl.trim(),
        track: hostCfg.track,
        autoCheckEnabled: hostCfg.autoCheckEnabled,
        autoCheckIntervalMinutes: parsedInterval,
        autoPushEnabled: hostCfg.autoPushEnabled,
        allowProxyDownload: hostCfg.allowProxyDownload,
        platformUrls: {
          ...hostCfg.platformUrls,
          android: androidFeedOverride.trim(),
        },
      });
      setHostCfg(res.config);
      setHostStatus(res.status);
      setUpstreamBaseUrl(res.config.upstreamBaseUrl);
      setAndroidFeedOverride(res.config.platformUrls?.android ?? '');
      setIntervalMin(String(res.config.autoCheckIntervalMinutes));
      pushToast(bi('更新源配置已保存并热生效', 'Update backend config saved live', lang), 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'danger');
    } finally {
      setHostCfgSaving(false);
    }
  };

  const syncHostUpdates = async () => {
    setHostCfgSyncing(true);
    try {
      const res = await api.syncUpdates({ notify: false });
      setHostStatus(res.status);
      const androidRes = res.results.find((r) => r.platform === 'android');
      if (androidRes?.ok && androidRes.versionName) {
        pushToast(
          bi(
            `已同步最新清单：Android v${androidRes.versionName}`,
            `Synced: Android v${androidRes.versionName}`,
            lang,
          ),
          'success',
        );
      } else {
        pushToast(bi('清单同步完成', 'Manifest sync completed', lang), 'info');
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'danger');
    } finally {
      setHostCfgSyncing(false);
    }
  };

  const pushHostUpdateAlert = async () => {
    setHostCfgNotifying(true);
    try {
      const res = await api.notifyUpdates({ platform: 'all', force: true, locale: lang });
      setHostStatus(res.status);
      pushToast(
        bi(
          `已向 ${res.deliveredUsers} 个账号推送更新提醒`,
          `Pushed update alert to ${res.deliveredUsers} user(s)`,
          lang,
        ),
        'success',
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'danger');
    } finally {
      setHostCfgNotifying(false);
    }
  };

  useEffect(() => {
    if (!bridge) return;
    void bridge.app.info().then((i) => setDesktopVersion(i.version)).catch(() => undefined);
    void bridge.updater?.getState().then(setUpdateState).catch(() => undefined);
    void bridge.updater?.getPreferences().then(setUpdatePrefs).catch(() => undefined);
    const unsub =
      bridge.updater?.onStateChanged(setUpdateState) ??
      bridge.app.onUpdateStateChanged?.(setUpdateState);
    return () => unsub?.();
  }, [bridge]);

  const checkWebManifest = async (opts: { refresh?: boolean; silent?: boolean } = {}) => {
    const manifest = await api.getUpdatesManifest('web', { refresh: opts.refresh });
    const remoteVerRaw =
      manifest && typeof manifest.versionName === 'string'
        ? manifest.versionName.trim()
        : manifest && typeof manifest.version === 'string'
          ? manifest.version.trim()
          : '';
    if (remoteVerRaw && isNewerSemver(remoteVerRaw, WEB_UI_VERSION)) {
      const notes =
        typeof manifest?.releaseNotes === 'string'
          ? manifest.releaseNotes
          : typeof manifest?.notes === 'string'
            ? manifest.notes
            : undefined;
      const notesZh =
        typeof manifest?.releaseNotesZh === 'string' && manifest.releaseNotesZh.trim()
          ? manifest.releaseNotesZh.trim()
          : undefined;
      const notesEn =
        typeof manifest?.releaseNotesEn === 'string' && manifest.releaseNotesEn.trim()
          ? manifest.releaseNotesEn.trim()
          : undefined;
      const rawByLocale = manifest?.releaseNotesByLocale;
      const notesByLocale =
        rawByLocale && typeof rawByLocale === 'object' && !Array.isArray(rawByLocale)
          ? (rawByLocale as Record<string, string>)
          : undefined;
      const downloadUrl =
        typeof manifest?.downloadUrl === 'string'
          ? manifest.downloadUrl
          : typeof manifest?.url === 'string'
            ? manifest.url
            : undefined;
      setWebUpdateAvailable({ version: remoteVerRaw, notes, notesZh, notesEn, notesByLocale, downloadUrl });
      setAppUpdateNotice({
        platform: 'web',
        versionName: remoteVerRaw,
        releaseNotes: notes,
        ...(notesZh ? { releaseNotesZh: notesZh } : {}),
        ...(notesEn ? { releaseNotesEn: notesEn } : {}),
        ...(notesByLocale ? { releaseNotesByLocale: notesByLocale } : {}),
        downloadUrl,
        source: 'auto-check',
      });
      if (!opts.silent) {
        setUpdateInfo(bi(`发现新版本 v${remoteVerRaw}`, `Update available: v${remoteVerRaw}`, lang));
      }
      return;
    }
    setWebUpdateAvailable(null);
    if (appUpdateNotice?.platform === 'web') {
      setAppUpdateNotice(null);
    }
    if (!opts.silent) {
      setUpdateInfo(
        bi(
          `当前为最新 Web 版本 (${WEB_UI_VERSION})`,
          `Web UI is up to date (${WEB_UI_VERSION})`,
          lang,
        ),
      );
    }
  };

  useEffect(() => {
    if (bridge) return;
    void checkWebManifest({ silent: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge]);

  const applyWebUpdate = async () => {
    if (bridge || webUpdating) return;
    if (isMember) {
      window.location.reload();
      return;
    }
    setWebUpdating(true);
    setWebUpdateError(null);
    try {
      const res = await api.applyWebUpdate();
      setAppUpdateNotice(null);
      setWebUpdateAvailable(null);
      try {
        if (typeof caches !== 'undefined' && typeof caches.keys === 'function') {
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k)));
        }
      } catch {
        // ignore cache storage errors
      }
      pushToast(
        bi(`Web UI 已更新至 v${res.version}，正在重新加载…`, `Web UI updated to v${res.version}, reloading…`, lang),
        'success',
      );
      window.location.reload();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isLegacy404 = /\b404\b|not found|unknown/i.test(msg);
      setWebUpdateError(
        isLegacy404
          ? bi(
              '当前连接的 Host 暂不支持自动热更新 Web UI，请升级 Host 或手动刷新页面。',
              'This Host does not support in-app Web UI hot updates yet. Upgrade Host or reload manually.',
              lang,
            )
          : bi(`Web UI 更新失败：${msg}`, `Web UI update failed: ${msg}`, lang),
      );
    } finally {
      setWebUpdating(false);
    }
  };

  const checkUpdates = async () => {
    if (bridge) {
      const res = bridge.updater
        ? await bridge.updater.check()
        : await bridge.app.checkForUpdates();
      setUpdateState(res);
      setUpdateInfo(
        res.available
          ? bi(`发现新版本 ${res.latestVersion}`, `Update available: ${res.latestVersion}`, lang)
          : bi(`已是最新版本 (${res.currentVersion})`, `Up to date (${res.currentVersion})`, lang),
      );
      return;
    }
    await checkWebManifest({ refresh: true, silent: false });
  };

  const downloadUpdate = async () => {
    if (!bridge) return;
    if (bridge.updater?.download) {
      const res = await bridge.updater.download();
      if (res) setUpdateState(res);
      return;
    }
    if (bridge.updater?.install) {
      await bridge.updater.install();
      return;
    }
    const res = await bridge.app.downloadUpdate?.();
    if (res) setUpdateState(res);
  };

  const installUpdate = async () => {
    if (!bridge) return;
    if (bridge.updater) {
      await bridge.updater.quitAndInstall();
    } else {
      await bridge.app.quitAndInstallUpdate?.();
    }
  };

  const hasNewerDesktopUpdate = Boolean(
    bridge &&
      updateState?.available &&
      Boolean(updateState.latestVersion) &&
      updateState.latestVersion !== (desktopVersion ?? updateState.currentVersion),
  );
  const isUpdateBusy =
    updateState?.status === 'downloading' ||
    updateState?.status === 'verifying' ||
    updateState?.status === 'installing';
  const statusPillText = hasNewerDesktopUpdate
    ? bi(`有新版本 v${updateState?.latestVersion}`, `Update v${updateState?.latestVersion}`, lang)
    : !bridge && webUpdateAvailable
      ? bi(`有新版本 v${webUpdateAvailable.version}`, `Update v${webUpdateAvailable.version}`, lang)
    : updateState?.status === 'installing'
      ? bi('正在安装并重启…', 'Installing…', lang)
      : updateState?.status === 'verifying'
        ? bi('校验中…', 'Verifying…', lang)
        : updateState?.status === 'downloaded'
          ? bi('已就绪待安装', 'Ready to install', lang)
          : updateState?.status === 'downloading'
            ? bi('下载中…', 'Downloading…', lang)
            : updateState?.status === 'checking'
              ? bi('检查中…', 'Checking…', lang)
              : bi('已是最新', 'Up to date', lang);
  const updateModeLabel =
    updateState?.updateKind === 'asar-delta' || updateState?.updateKind === 'zip-delta' || updateState?.usedDelta
      ? bi('增量更新', 'Delta Update', lang)
      : updateState?.updateKind === 'asar-full'
        ? bi('轻量包更新', 'Lite Bundle', lang)
        : bi('完整更新', 'Full Update', lang);
  const formatMiB = (bytes?: number) => {
    if (!bytes || !Number.isFinite(bytes)) return '0 MB';
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <div data-testid="settings-panel-about" className="space-y-4">
      <div className="p-5 rounded-[16px] bg-[var(--rok-bg-card)] border border-[var(--rok-border)] space-y-4">
        {/* Clean monochrome header — no side logo, no dark hero banner */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[16px] font-semibold text-[var(--rok-text-primary)] tracking-tight">
                RokBot
              </span>
              <span className="h-5 px-2 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-surface-2)] text-[11px] font-medium text-[var(--rok-text-secondary)] inline-flex items-center">
                {statusPillText}
              </span>
            </div>
            <div data-testid="settings-version-line" className="text-[12px] text-[var(--rok-text-muted)] font-mono tabular-nums">
              Web UI {WEB_UI_VERSION}{desktopVersion ? ` · Desktop ${desktopVersion}` : ''}
              {hostVersion ? ` · Host ${hostVersion}` : ''}
            </div>
            <div className="text-[11.5px] text-[var(--rok-text-muted)]">
              {bi(
                '私有部署多端原生工作区 · AGPL-3.0-or-later + No Claude',
                'Self-hosted multi-platform workspace · AGPL-3.0-or-later + No Claude',
                lang,
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="settings-check-updates-btn"
              data-setting-item-id="updates.check"
              onClick={() => void checkUpdates()}
              className="h-8 px-4 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer hover:opacity-90 transition"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{bi('检查更新', 'Check for updates', lang)}</span>
            </button>

            {!bridge && webUpdateAvailable && (
              <button
                type="button"
                data-testid="settings-reload-web-update-btn"
                disabled={webUpdating}
                onClick={() => void applyWebUpdate()}
                className="h-8 px-3.5 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer hover:opacity-90 disabled:opacity-60 disabled:cursor-not-allowed transition"
              >
                {webUpdating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {isMember
                    ? bi('刷新页面', 'Reload Page', lang)
                    : webUpdating
                      ? bi('正在更新…', 'Updating…', lang)
                      : bi('立即更新', 'Update Now', lang)}
                </span>
              </button>
            )}

            {hasNewerDesktopUpdate && updateState?.status !== 'downloaded' && (
              <button
                type="button"
                data-testid="settings-download-update-btn"
                disabled={isUpdateBusy}
                onClick={() => void downloadUpdate()}
                className="h-8 px-3.5 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer hover:opacity-90 disabled:opacity-60 disabled:cursor-not-allowed transition"
              >
                {isUpdateBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {updateState?.status === 'error'
                    ? bi('重试更新', 'Retry Update', lang)
                    : isUpdateBusy
                      ? bi('更新中…', 'Updating…', lang)
                      : bi('立即更新', 'Update Now', lang)}
                </span>
              </button>
            )}

            {bridge && updateState?.status === 'downloaded' && (
              <button
                type="button"
                data-testid="settings-install-update-btn"
                onClick={() => void installUpdate()}
                className="h-8 px-3.5 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-xs font-medium cursor-pointer hover:opacity-90 transition"
              >
                {bi('重启并安装', 'Restart & Install', lang)}
              </button>
            )}
          </div>
        </div>

        {isUpdateBusy && (
          <div
            data-testid="settings-update-progress"
            className="p-3 rounded-[12px] bg-[var(--rok-bg-surface-2)] border border-[var(--rok-border-subtle)] space-y-2 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--rok-text-primary)] shrink-0" />
                <span className="font-medium text-[var(--rok-text-primary)] truncate">
                  {updateState?.status === 'installing'
                    ? bi('更新完成，正在自动重启…', 'Applying update and restarting…', lang)
                    : updateState?.status === 'verifying'
                      ? bi('正在校验更新包完整性…', 'Verifying update integrity…', lang)
                      : bi(
                          `正在应用内下载${updateState?.usedDelta ? '增量' : ''}更新…`,
                          `Downloading ${updateState?.usedDelta ? 'delta ' : ''}update in app…`,
                          lang,
                        )}
                </span>
              </div>
              <span className="px-1.5 py-0.5 rounded bg-[var(--rok-bg-card)] border border-[var(--rok-border)] text-[10.5px] font-medium text-[var(--rok-text-secondary)] shrink-0">
                {updateModeLabel}
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-[var(--rok-bg-card)] overflow-hidden">
              <div
                className="h-full rounded-full bg-[var(--rok-accent)] transition-[width] duration-200"
                style={{ width: `${Math.max(4, Math.min(100, updateState?.progressPercent ?? 0))}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-[var(--rok-text-muted)] tabular-nums">
              <span>{`${Math.round(updateState?.progressPercent ?? 0)}%`}</span>
              <span>
                {updateState?.downloadedBytes
                  ? `${formatMiB(updateState.downloadedBytes)}${
                      updateState.totalBytes ? ` / ${formatMiB(updateState.totalBytes)}` : ''
                    }`
                  : ''}
              </span>
            </div>
          </div>
        )}

        {updateState?.status === 'error' && updateState.error && (
          <div className="text-xs text-[var(--rok-danger)] flex flex-wrap items-center justify-between gap-2">
            <span>{updateState.error}</span>
            {updateState.downloadUrl && (
              <a
                href={updateState.downloadUrl}
                target="_blank"
                rel="noreferrer"
                className="underline underline-offset-2 text-[var(--rok-text-secondary)] hover:text-[var(--rok-text-primary)]"
              >
                {bi('手动下载安装包', 'Download manually', lang)}
              </a>
            )}
          </div>
        )}

        {!bridge && webUpdateAvailable && isMember && (
          <div className="text-xs text-[var(--rok-text-secondary)]">
            {bi(
              `发现新版本 v${webUpdateAvailable.version}，请联系管理员更新 Host 后刷新页面。`,
              `Update v${webUpdateAvailable.version} is available. Ask an admin to update the Host, then reload.`,
              lang,
            )}
          </div>
        )}

        {!bridge && webUpdateError && (
          <div
            data-testid="settings-web-update-error"
            className="text-xs text-[var(--rok-danger)] flex flex-wrap items-center justify-between gap-2"
          >
            <span>{webUpdateError}</span>
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="underline underline-offset-2 text-[var(--rok-text-secondary)] hover:text-[var(--rok-text-primary)] cursor-pointer"
              >
                {bi('仅刷新页面', 'Reload only', lang)}
              </button>
              {webUpdateAvailable?.downloadUrl && (
                <a
                  href={webUpdateAvailable.downloadUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="underline underline-offset-2 text-[var(--rok-text-secondary)] hover:text-[var(--rok-text-primary)]"
                >
                  {bi('下载更新包', 'Download bundle', lang)}
                </a>
              )}
            </div>
          </div>
        )}

        {updateInfo && (
          <div className="text-xs text-[var(--rok-text-secondary)] flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-[var(--rok-text-secondary)] shrink-0" />
            <span>{updateInfo}</span>
          </div>
        )}

        {bridge && (
          <div
            data-testid="settings-updater-prefs"
            data-setting-item-id="updates.channel"
            className="pt-3 border-t border-[var(--rok-border-subtle)] space-y-2.5 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-[var(--rok-text-primary)]">{bi('更新频道', 'Release Channel', lang)}</span>
              <RokBotSelect
                size="pill"
                testId="settings-updater-channel-select"
                value={updatePrefs.track}
                options={[
                  { value: 'update', label: 'Update' },
                  { value: 'stable', label: 'Stable' },
                  { value: 'beta', label: 'Beta' },
                ]}
                onChange={(val) => {
                  const track = val as DesktopUpdateTrack;
                  setUpdatePrefs((p) => ({ ...p, track }));
                  void (bridge.updater?.setChannel(track) ?? bridge.app.setUpdatePreferences?.({ track }));
                }}
                className="rounded-lg"
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-[var(--rok-text-primary)]">{bi('空闲时自动更新', 'Auto-check & update when idle', lang)}</span>
              <RokBotSwitch
                testId="settings-updater-autocheck-switch"
                checked={updatePrefs.autoUpdateWhenIdle}
                onChange={(checked) => {
                  setUpdatePrefs((p) => ({ ...p, autoUpdateWhenIdle: checked }));
                  void (bridge.updater?.setAutoCheck(checked) ?? bridge.app.setUpdatePreferences?.({ autoUpdateWhenIdle: checked }));
                }}
              />
            </div>
          </div>
        )}

        <div className="pt-3 border-t border-[var(--rok-border-subtle)] flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="settings-replay-onboarding-btn"
            data-setting-item-id="updates.onboarding"
            onClick={() => {
              closeSettings();
              setOnboardingOpen(true);
            }}
            className="h-7 px-3 rounded-full border border-[var(--rok-border)] bg-transparent hover:bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-secondary)] hover:text-[var(--rok-text-primary)] text-[11.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition"
          >
            <Sparkles className="w-3 h-3" />
            <span>{bi('重新查看新手引导', 'Replay Onboarding Tour', lang)}</span>
          </button>

          {!isMember && (
          <button
            type="button"
            data-testid="updates-open-host-admin-btn"
            onClick={() => void openHostAdminUrl(activeAccount?.gatewayUrl)}
            className="h-7 px-3 rounded-full border border-[var(--rok-border)] bg-transparent hover:bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-secondary)] hover:text-[var(--rok-text-primary)] text-[11.5px] font-medium cursor-pointer transition"
          >
            {bi('Host Admin (/admin/)', 'Host Admin (/admin/)', lang)}
          </button>
          )}
        </div>
      </div>

      <div
        data-testid="settings-changelog-card"
        data-setting-item-id="updates.changelog"
        className="p-5 rounded-[16px] bg-[var(--rok-bg-card)] border border-[var(--rok-border)] space-y-3"
      >
        <div className="text-[14px] font-semibold text-[var(--rok-text-primary)]">
          {bi('更新日志', 'Changelog', lang)}
        </div>
        <ChangelogList
          maxInitial={2}
          compact
          latestRemoteVersion={
            hasNewerDesktopUpdate
              ? updateState?.latestVersion
              : !bridge && webUpdateAvailable
                ? webUpdateAvailable.version
                : null
          }
          latestRemoteNotes={
            hasNewerDesktopUpdate
              ? updateState?.notes
              : !bridge && webUpdateAvailable
                ? webUpdateAvailable.notes
                : null
          }
          latestRemoteNotesZh={
            hasNewerDesktopUpdate
              ? updateState?.notesZh
              : !bridge && webUpdateAvailable
                ? webUpdateAvailable.notesZh
                : null
          }
          latestRemoteNotesEn={
            hasNewerDesktopUpdate
              ? updateState?.notesEn
              : !bridge && webUpdateAvailable
                ? webUpdateAvailable.notesEn
                : null
          }
          latestRemoteNotesByLocale={
            hasNewerDesktopUpdate
              ? updateState?.notesByLocale
              : !bridge && webUpdateAvailable
                ? webUpdateAvailable.notesByLocale
                : null
          }
        />
      </div>

      {!isMember && canEditHostCfg && adminOverview && (
        <div
          data-testid="admin-remote-update-center"
          data-setting-item-id="updates.admin-center"
          className="p-5 rounded-[18px] bg-[var(--rok-bg-card)] border border-[var(--rok-border)] space-y-4 text-xs"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-[14px] font-semibold text-[var(--rok-text-primary)]">
                {bi('管理员远程更新中心', 'Admin Remote Update Center', lang)}
              </div>
              <p className="text-[var(--rok-text-muted)] mt-0.5">
                {bi(
                  '可在任意端无感更新 Host 服务端、热更新 Web UI，或远程更新已连接的桌面端并自动重启。',
                  'Seamlessly update Host, hot-update Web UI, or remotely update and restart connected desktop clients.',
                  lang,
                )}
              </p>
            </div>
            <button
              type="button"
              data-testid="admin-updates-refresh-btn"
              onClick={() => void refreshAdminOverview()}
              className="h-7 px-3 rounded-full border border-[var(--rok-border)] hover:bg-[var(--rok-bg-surface-2)] text-[11px] font-medium shrink-0 cursor-pointer"
            >
              {bi('刷新', 'Refresh', lang)}
            </button>
          </div>

          {(() => {
            const hostCanUpdate = hasAvailableRemoteUpdate(adminOverview.host);
            const webCanUpdate = hasAvailableRemoteUpdate(adminOverview.web);
            const hostBtnDisabled = hostUpdating || !hostCanUpdate;
            const webBtnDisabled = remoteWebUpdating || !webCanUpdate;
            const disabledPrimaryCls =
              'bg-black/8 dark:bg-white/10 border border-[var(--rok-border)] text-[var(--rok-text-muted)] cursor-not-allowed';
            const enabledPrimaryCls =
              'bg-[var(--rok-accent)] text-[var(--rok-accent-text)] hover:opacity-90 cursor-pointer';
            return (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="p-3.5 rounded-xl bg-[var(--rok-bg-surface-2)] border border-[var(--rok-border-subtle)] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="font-semibold text-[var(--rok-text-primary)]">
                  {bi('Host 服务端', 'Host Server', lang)}
                </div>
                <div className="text-[11px] font-mono text-[var(--rok-text-muted)] mt-0.5">
                  v{adminOverview.host.currentVersion}
                  {adminOverview.host.latestVersion ? ` → v${adminOverview.host.latestVersion}` : ''}
                </div>
                {hostUpdatingNotice && (
                  <div className="text-[11px] text-[var(--rok-text-secondary)] mt-1">{hostUpdatingNotice}</div>
                )}
              </div>
              <button
                type="button"
                data-testid="admin-apply-host-update-btn"
                disabled={hostBtnDisabled}
                title={!hostCanUpdate ? bi('当前已是最新版本', 'Already up to date', lang) : undefined}
                onClick={() => void triggerSeamlessHostUpdate()}
                className={`h-7 px-3 rounded-full text-[11px] font-medium shrink-0 transition ${
                  hostBtnDisabled ? disabledPrimaryCls : enabledPrimaryCls
                }`}
              >
                {hostUpdating ? bi('更新中…', 'Updating…', lang) : bi('无感更新 Host', 'Update Host', lang)}
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-[var(--rok-bg-surface-2)] border border-[var(--rok-border-subtle)] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="font-semibold text-[var(--rok-text-primary)]">Web UI</div>
                <div className="text-[11px] font-mono text-[var(--rok-text-muted)] mt-0.5">
                  v{adminOverview.web.currentVersion}
                  {adminOverview.web.latestVersion ? ` → v${adminOverview.web.latestVersion}` : ''}
                </div>
              </div>
              <button
                type="button"
                data-testid="admin-apply-web-update-btn"
                disabled={webBtnDisabled}
                title={!webCanUpdate ? bi('当前已是最新版本', 'Already up to date', lang) : undefined}
                onClick={() => void triggerRemoteWebUpdate()}
                className={`h-7 px-3 rounded-full text-[11px] font-medium shrink-0 transition ${
                  webBtnDisabled ? disabledPrimaryCls : enabledPrimaryCls
                }`}
              >
                {remoteWebUpdating ? bi('更新中…', 'Updating…', lang) : bi('热更新 Web UI', 'Update Web UI', lang)}
              </button>
            </div>
          </div>
            );
          })()}

          <div className="space-y-2">
            <div className="font-medium text-[var(--rok-text-secondary)]">
              {bi('已安装桌面端设备', 'Connected Desktop Clients', lang)} ({adminOverview.computers.length})
            </div>
            {adminOverview.computers.length === 0 ? (
              <div className="p-3 rounded-xl bg-[var(--rok-bg-surface-2)] border border-[var(--rok-border-subtle)] text-[var(--rok-text-muted)]">
                {bi('暂无已注册的桌面端电脑', 'No registered desktop computers yet', lang)}
              </div>
            ) : (
              <div className="space-y-2">
                {adminOverview.computers.map((pc) => {
                  const pcCanUpdate = hasAvailableRemoteUpdate({
                    currentVersion: pc.appVersion,
                    latestVersion: pc.latestVersion,
                    updateAvailable: pc.updateAvailable,
                  });
                  const trimmedAppVersion = typeof pc.appVersion === 'string' ? pc.appVersion.trim() : '';
                  const hasValidSemver = /^v?\d+\.\d+/i.test(trimmedAppVersion);
                  const isLegacyLinuxVersion =
                    hasValidSemver && compareSemver(trimmedAppVersion, '0.2.0') < 0;
                  const isLegacyLinuxError =
                    typeof pc.updateError === 'string' &&
                    /not implemented for platform:\s*linux/i.test(pc.updateError);
                  const needsManualLinuxUpdate =
                    pc.normalizedPlatform === 'linux' &&
                    (isLegacyLinuxVersion || (!hasValidSemver && isLegacyLinuxError));
                  const visibleUpdateError =
                    pc.normalizedPlatform === 'linux' &&
                    hasValidSemver &&
                    !isLegacyLinuxVersion &&
                    isLegacyLinuxError
                      ? null
                      : pc.updateError;
                  const pcInProgress =
                    remoteComputerBusyId === pc.id ||
                    pc.updateState === 'downloading' ||
                    pc.updateState === 'verifying' ||
                    pc.updateState === 'installing';
                  const pcBtnDisabled = pcInProgress || !pcCanUpdate || needsManualLinuxUpdate;
                  const manualLinuxHint = bi(
                    'Linux v0.2.0 以前版本不支持远程自动更新，请在该设备手动升级一次至 v0.2.0 后即可启用。',
                    'Linux clients below v0.2.0 do not support remote auto-update. Manually upgrade this device to v0.2.0 once to enable it.',
                    lang,
                  );
                  return (
                  <div
                    key={pc.id}
                    data-testid={`admin-computer-update-row-${pc.id}`}
                    className="p-3 rounded-xl bg-[var(--rok-bg-surface-2)] border border-[var(--rok-border-subtle)] flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${pc.online ? 'bg-emerald-500' : 'bg-[var(--rok-text-muted)] opacity-40'}`}
                        />
                        <span className="font-semibold text-[var(--rok-text-primary)] truncate">{pc.label}</span>
                        <span className="text-[10.5px] uppercase text-[var(--rok-text-muted)] shrink-0">
                          {pc.normalizedPlatform}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-[var(--rok-text-muted)]">
                        {pc.appVersion ? `v${pc.appVersion}` : bi('未知版本', 'Unknown', lang)}
                        {pc.latestVersion ? ` → v${pc.latestVersion}` : ''}
                        {pc.updateState && pc.updateState !== 'idle' && pc.updateState !== 'up_to_date'
                          ? ` · ${pc.updateState}${pc.updateProgress > 0 ? ` ${pc.updateProgress}%` : ''}`
                          : ''}
                      </div>
                      {needsManualLinuxUpdate && (pcCanUpdate || isLegacyLinuxError) ? (
                        <div className="text-[10.5px] text-amber-600 dark:text-amber-400">
                          {manualLinuxHint}
                        </div>
                      ) : visibleUpdateError ? (
                        <div className="text-[10.5px] text-[var(--rok-danger)] truncate">{visibleUpdateError}</div>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      data-testid={`admin-apply-computer-update-${pc.id}`}
                      disabled={pcBtnDisabled}
                      title={
                        needsManualLinuxUpdate && pcCanUpdate
                          ? manualLinuxHint
                          : !pcCanUpdate
                            ? bi('当前已是最新版本', 'Already up to date', lang)
                            : undefined
                      }
                      onClick={() => void triggerRemoteComputerUpdate(pc.id, pc.latestVersion)}
                      className={`h-7 px-3 rounded-full border border-[var(--rok-border)] text-[11px] font-medium shrink-0 transition ${
                        pcBtnDisabled
                          ? 'bg-black/8 dark:bg-white/10 text-[var(--rok-text-muted)] cursor-not-allowed'
                          : 'bg-[var(--rok-bg-card)] text-[var(--rok-text-primary)] hover:bg-[var(--rok-bg-surface)] cursor-pointer'
                      }`}
                    >
                      {remoteComputerBusyId === pc.id
                        ? bi('下发中…', 'Sending…', lang)
                        : needsManualLinuxUpdate && pcCanUpdate
                          ? bi('需手动更新', 'Manual Update', lang)
                          : bi('更新并重启', 'Update & Restart', lang)}
                    </button>
                  </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {!isMember && !hostCfgLoading && hostCfg && (
      <div
        data-testid="host-updates-config-card"
        className="p-5 rounded-[18px] bg-[var(--rok-bg-card)] border border-[var(--rok-border)] space-y-4 text-xs"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-[14px] font-semibold text-[var(--rok-text-primary)]">
              {bi('Host 更新后端配置', 'Host Update Backend', lang)}
            </div>
            <p className="text-[var(--rok-text-muted)] mt-0.5">
              {bi(
                '统一配置 Cloudflare 更新域名、增量更新清单同步与实时推送提醒，修改后热生效无需重启 Host。',
                'Configure Cloudflare update origin, incremental delta sync, and live push alerts with zero Host restart.',
                lang,
              )}
            </p>
          </div>
          {canEditHostCfg && (
            <RokBotSwitch
              testId="host-updates-enabled-switch"
              checked={hostCfg.enabled}
              onChange={(checked) => setHostCfg((prev) => (prev ? { ...prev, enabled: checked } : prev))}
            />
          )}
        </div>

            {/* Live platform status cards */}
            {hostStatus && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {(['android', 'ios', 'mac', 'win', 'web'] as const).map((plat) => {
                  const st = hostStatus.platforms[plat];
                  const label =
                    plat === 'android'
                      ? 'Android'
                      : plat === 'ios'
                        ? 'iOS'
                        : plat === 'mac'
                          ? 'macOS'
                          : plat === 'win'
                            ? 'Windows'
                            : 'Web';
                  return (
                    <div
                      key={plat}
                      data-testid={`host-updates-status-${plat}`}
                      className="p-3 rounded-xl bg-[var(--rok-bg-surface-2)] border border-[var(--rok-border-subtle)] space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[var(--rok-text-primary)]">{label}</span>
                        <span className="text-[11px] font-mono text-[var(--rok-text-secondary)]">
                          {st?.versionName
                            ? `v${st.versionName}${st.versionCode ? ` (${st.versionCode})` : ''}`
                            : '—'}
                        </span>
                      </div>
                      <div className="text-[11px] text-[var(--rok-text-muted)]">
                        {(st?.deltaCount ?? 0) > 0
                          ? bi(`${st.deltaCount} 个 RBDELTA1 增量包`, `${st.deltaCount} RBDELTA1 delta(s)`, lang)
                          : st?.fetchedAt
                            ? bi(`已同步`, `Synced`, lang)
                            : bi('待同步', 'Not synced', lang)}
                      </div>
                      {st?.downloadUrl && (
                        <a
                          href={st.downloadUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-medium underline underline-offset-2 text-[var(--rok-text-primary)]"
                        >
                          <Download className="w-3 h-3" />
                          <span>{bi('直链下载', 'Direct Download', lang)}</span>
                        </a>
                      )}
                      {st?.lastError && (
                        <div className="text-[10px] text-amber-600 truncate" title={st.lastError}>
                          {st.lastError}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {canEditHostCfg ? (
              <div className="space-y-3 pt-1">
                <div className="space-y-1">
                  <label className="font-medium text-[var(--rok-text-secondary)]">
                    {bi('上游更新域名 (Cloudflare R2 / 自定义)', 'Upstream Update Base URL', lang)}
                  </label>
                  <div className="flex gap-2">
                    <input
                      data-testid="host-updates-upstream-input"
                      type="url"
                      value={upstreamBaseUrl}
                      onChange={(e) => setUpstreamBaseUrl(e.target.value)}
                      placeholder="https://updates.rokbot.cosfoc.com"
                      className="flex-1 h-9 px-3 rounded-xl bg-[var(--rok-bg-surface-2)] border border-[var(--rok-border-subtle)] outline-none font-mono text-[12px]"
                    />
                    <button
                      type="button"
                      onClick={() => setUpstreamBaseUrl('https://updates.rokbot.cosfoc.com')}
                      className="h-9 px-3 rounded-xl border border-[var(--rok-border)] hover:bg-[var(--rok-bg-surface-2)] text-[11px] font-medium shrink-0 cursor-pointer"
                    >
                      {bi('默认 CF', 'CF Default', lang)}
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="font-medium text-[var(--rok-text-secondary)]">
                    {bi('Android 清单自定义 URL（可选覆盖）', 'Android Manifest Override (optional)', lang)}
                  </label>
                  <input
                    data-testid="host-updates-android-url-input"
                    type="url"
                    value={androidFeedOverride}
                    onChange={(e) => setAndroidFeedOverride(e.target.value)}
                    placeholder={`${upstreamBaseUrl.replace(/\/+$/, '')}/android.json`}
                    className="w-full h-9 px-3 rounded-xl bg-[var(--rok-bg-surface-2)] border border-[var(--rok-border-subtle)] outline-none font-mono text-[12px]"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{bi('发布频道', 'Channel', lang)}</span>
                    <RokBotSelect
                      size="sm"
                      testId="host-updates-track-select"
                      value={hostCfg.track}
                      options={[
                        { value: 'stable', label: 'Stable' },
                        { value: 'beta', label: 'Beta' },
                      ]}
                      onChange={(val) =>
                        setHostCfg((prev) =>
                          prev ? { ...prev, track: val === 'beta' ? 'beta' : 'stable' } : prev,
                        )
                      }
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{bi('轮询间隔 (分钟)', 'Poll Interval (min)', lang)}</span>
                    <input
                      data-testid="host-updates-interval-input"
                      type="number"
                      min={5}
                      max={1440}
                      value={intervalMin}
                      onChange={(e) => setIntervalMin(e.target.value)}
                      className="w-20 h-8 px-2.5 rounded-lg bg-[var(--rok-bg-surface-2)] outline-none text-right font-mono"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{bi('自动检测更新', 'Auto-check Upstream', lang)}</span>
                    <RokBotSwitch
                      testId="host-updates-autocheck-switch"
                      checked={hostCfg.autoCheckEnabled}
                      onChange={(checked) =>
                        setHostCfg((prev) => (prev ? { ...prev, autoCheckEnabled: checked } : prev))
                      }
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{bi('发现新版本自动推送', 'Auto-push Update Alerts', lang)}</span>
                    <RokBotSwitch
                      testId="host-updates-autopush-switch"
                      checked={hostCfg.autoPushEnabled}
                      onChange={(checked) =>
                        setHostCfg((prev) => (prev ? { ...prev, autoPushEnabled: checked } : prev))
                      }
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 sm:col-span-2">
                    <span className="font-medium">
                      {bi('允许 Host/Tailcat 代理下载安装包', 'Allow Host/Tailcat Download Proxy', lang)}
                    </span>
                    <RokBotSwitch
                      testId="host-updates-proxy-switch"
                      checked={hostCfg.allowProxyDownload}
                      onChange={(checked) =>
                        setHostCfg((prev) => (prev ? { ...prev, allowProxyDownload: checked } : prev))
                      }
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--rok-border-subtle)]">
                  <button
                    type="button"
                    data-testid="host-updates-save-btn"
                    disabled={hostCfgSaving}
                    onClick={() => void saveHostUpdatesConfig()}
                    className="h-8 px-4 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {hostCfgSaving ? bi('保存中…', 'Saving…', lang) : bi('保存配置', 'Save Config', lang)}
                  </button>
                  <button
                    type="button"
                    data-testid="host-updates-sync-btn"
                    disabled={hostCfgSyncing}
                    onClick={() => void syncHostUpdates()}
                    className="h-8 px-4 rounded-full border border-[var(--rok-border)] hover:bg-[var(--rok-bg-surface-2)] font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {hostCfgSyncing ? bi('同步中…', 'Syncing…', lang) : bi('立即检测同步', 'Sync Now', lang)}
                  </button>
                  <button
                    type="button"
                    data-testid="host-updates-notify-btn"
                    disabled={hostCfgNotifying}
                    onClick={() => void pushHostUpdateAlert()}
                    className="h-8 px-4 rounded-full border border-[var(--rok-border)] hover:bg-[var(--rok-bg-surface-2)] font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {hostCfgNotifying ? bi('推送中…', 'Pushing…', lang) : bi('推送更新通知', 'Push Alert', lang)}
                  </button>
                </div>
              </div>
            ) : (
              <div className="text-[var(--rok-text-muted)]">
                {bi(
                  `当前上游源：${hostCfg.upstreamBaseUrl}（仅管理员可修改）`,
                  `Upstream: ${hostCfg.upstreamBaseUrl} (admin required to edit)`,
                  lang,
                )}
              </div>
            )}
      </div>
      )}
    </div>
  );
};
