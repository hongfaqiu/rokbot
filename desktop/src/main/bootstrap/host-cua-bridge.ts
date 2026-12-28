import { app, BrowserWindow, clipboard, desktopCapturer, globalShortcut, nativeImage, Notification, screen, session, shell, systemPreferences } from 'electron';
import path from 'node:path';
import { IPC } from '../../shared/ipc-channels.js';
import { CuaIndicatorVisibilityController } from '../cua-indicator-visibility.js';
import { createElectronPlatformAdapter, CuaDriver, CuaHostRelay, resolveDesktopLocalToolPermission, shouldSyncLocalToolPermissionFromSse, type HostLocalToolPermissionSettings } from '../cua-driver.js';
import { readWindowsAutoStartRegistry, syncWindowsAutoStartRegistry } from '../desktop-settings.js';
import { DesktopAgyRemoteService } from '../agy-remote.js';
import { HostBridge } from '../host-bridge.js';
import type { SenderValidationOptions } from '../ipc-security.js';
import { renderWindowsBadgeOverlayPng } from '../notifications.js';
import { StableLoopbackProxy } from '../stable-loopback-proxy.js';
import { resolveIconAsset, toTrackedTrayAgent } from '../tray-menu.js';
import { UpdaterController, applyStagedDesktopUpdate, consumePendingUpdateToast, extractLinuxRelaunchArgs } from '../updater.js';
import { getTitleBarOverlayOptions } from '../window-state.js';
import type { DesktopMainRuntime } from './runtime.js';
import { isHeadlessSmoke, desktopPlatform, resolveWebDistDir, isAllowedExternalUrl } from './helpers.js';

export async function initHostAndCuaSubsystems(rt: DesktopMainRuntime): Promise<void> {
  rt.stablePluginProxy = new StableLoopbackProxy({
      preferredPort: 18996,
      resolveUpstream: async () => {
        const directTailcat = rt.tailcat.getLocalBaseUrl();
        if (directTailcat) return directTailcat;
        if (rt.tailcat.getStatus().state === 'starting') {
          const deadline = Date.now() + 3_000;
          while (Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, 100));
            const ready = rt.tailcat.getLocalBaseUrl();
            if (ready) return ready;
            if (rt.tailcat.getStatus().state !== 'starting') break;
          }
        }
        const acc = await rt.credentialStore.getActiveAccount().catch(() => null);
        if (!acc) return null;
        const candidates = [acc.publicServer, acc.gatewayUrl].filter((v): v is string => Boolean(v));
        for (const raw of candidates) {
          try {
            const u = new URL(raw);
            const h = u.hostname.toLowerCase();
            if (h !== '127.0.0.1' && h !== 'localhost' && h !== '::1' && h !== '[::1]') {
              return raw.replace(/\/+$/, '');
            }
          } catch {
            // ignore
          }
        }
        return acc.gatewayUrl ? acc.gatewayUrl.replace(/\/+$/, '') : null;
      },
    });

  rt.clearStableProxyCookies = async () => {
      const stableUrl = rt.stablePluginProxy.url;
      if (!stableUrl) return;
      rt.pluginCookieJar.clearOrigin(stableUrl);
      await session.defaultSession
        .clearStorageData({ origin: stableUrl, storages: ['cookies'] })
        .catch(() => undefined);
    };

  rt.hostBridge = new HostBridge({
      store: rt.credentialStore,
      platform: desktopPlatform(),
      clientDeviceId: rt.clientDeviceId,
      clientVersion: app.getVersion(),
      getTailcatBaseUrl: () => rt.tailcat.getLocalBaseUrl(),
      getTailcatStatus: () => rt.tailcat.getStatus(),
      getLocalAgyProxy: () => {
        const st = rt.agyRemoteServiceRef?.getStatus();
        return st ? { proxyUrl: st.proxyUrl, machineId: rt.clientDeviceId, hubOnline: st.hubOnline } : null;
      },
      getStablePluginUiBaseUrl: () => rt.stablePluginProxy.url,
      requiredEventChannels: [
        'agents',
        'agent-upserted',
        'agent-deleted',
        'activity-inbox',
        'notifications-read',
        'voice-call-nudge',
        'incoming-call',
        'app-update',
        'desktop-update-command',
        'host-updating',
        'host-settings',
      ],
      onConnectionChange: (state) => {
        if (state.stream === 'events') {
          rt.latestHostStreamOpen = state.state === 'open';
          rt.syncTrayStatus();
        }
        rt.broadcastToAllRenderers(IPC.HOST_CONNECTION_STATE, state);
      },
      onEvent: (stream, event) => {
        rt.streamEventCoalescer.enqueue({ stream, event });
        if (stream === 'events' && event.channel === 'agents' && event.payload && typeof event.payload === 'object') {
          const list = (event.payload as { agents?: unknown[] }).agents;
          if (Array.isArray(list)) {
            rt.trackedTrayAgents.clear();
            for (const raw of list) {
              const item = toTrackedTrayAgent(raw);
              if (item) rt.trackedTrayAgents.set(item.id, item);
            }
            rt.syncTrackedAgentAttention();
          }
        } else if (
          stream === 'events' &&
          event.channel === 'agent-upserted' &&
          event.payload &&
          typeof event.payload === 'object'
        ) {
          const item = toTrackedTrayAgent((event.payload as { agent?: unknown }).agent);
          if (item) {
            rt.trackedTrayAgents.set(item.id, item);
            rt.syncTrackedAgentAttention();
          }
        } else if (
          stream === 'events' &&
          event.channel === 'agent-deleted' &&
          event.payload &&
          typeof event.payload === 'object'
        ) {
          const id = (event.payload as { id?: unknown }).id;
          if (typeof id === 'string' && rt.trackedTrayAgents.delete(id)) {
            rt.syncTrackedAgentAttention();
          }
        } else if (stream === 'events' && event.channel === 'activity-inbox') {
          const action = (event.payload as { action?: unknown } | undefined)?.action;
          if (action === 'read-all') {
            rt.applyBadgeCount(rt.trayBadgeCoordinator.setFromSseActivity(0));
          } else {
            void rt.hostBridge
              .request({ method: 'GET', path: '/local/activity-inbox?status=unread&limit=50', responseType: 'json' })
              .then((res) => {
                if (res.status >= 200 && res.status < 300) {
                  const items = Array.isArray(res.body)
                    ? res.body
                    : res.body && typeof res.body === 'object' && Array.isArray((res.body as { items?: unknown[] }).items)
                      ? (res.body as { items: unknown[] }).items
                      : [];
                  rt.applyBadgeCount(rt.trayBadgeCoordinator.setFromSseActivity(items.length));
                }
              })
              .catch(() => undefined);
          }
        } else if (stream === 'events' && event.channel === 'notifications-read') {
          rt.applyBadgeCount(rt.trayBadgeCoordinator.clearFromSseNotificationsRead());
        } else if (stream === 'notifications') {
          const nType = (event.payload as { type?: unknown } | undefined)?.type;
          if (nType === 'update') {
            void rt.updater.checkForUpdates().catch(() => undefined);
          }
        } else if (stream === 'events' && event.channel === 'app-update') {
          void rt.updater.checkForUpdates().catch(() => undefined);
        } else if (stream === 'events' && event.channel === 'desktop-update-command') {
          const p = (event.payload ?? {}) as Record<string, unknown>;
          if (!p.computerId || p.computerId === rt.clientDeviceId) {
            void handleRemoteDesktopUpdateCommand(p);
          }
        } else if (stream === 'events' && event.channel === 'host-updating') {
          // Seamless Host self-update restart window (~15s); let SSE reconnect cleanly without noisy error toast.
          rt.syncTrayStatus();
        } else if (stream === 'events' && event.channel === 'incoming-call' && event.payload && typeof event.payload === 'object') {
          const p = event.payload as Record<string, unknown>;
          const action = typeof p.action === 'string' ? p.action : '';
          const callId = typeof p.callId === 'string' ? p.callId : '';
          const agentName = typeof p.agentName === 'string' && p.agentName.trim() ? p.agentName.trim() : 'RokBot';
          const reason = typeof p.reason === 'string' && p.reason.trim() ? p.reason.trim() : '正在向你发起语音来电';
          if (action === 'ringing' && callId && !isHeadlessSmoke) {
            rt.showAndFocusMainWindow();
            if (!rt.mainWindow || rt.mainWindow.isDestroyed() || !rt.mainWindow.isFocused()) {
              if (process.platform === 'darwin') {
                try {
                  app.dock?.bounce?.('critical');
                } catch {
                  // ignore
                }
              } else {
                try {
                  rt.mainWindow?.flashFrame?.(true);
                } catch {
                  // ignore
                }
              }
            }
            rt.dismissIncomingCallAlert();
            if (Notification.isSupported()) {
              try {
                const icon = nativeImage.createFromPath(resolveIconAsset(rt.assetsDir, 'rokbot-icon-128.png'));
                const notif = new Notification({
                  title: agentName,
                  body: reason,
                  urgency: 'critical',
                  icon: icon.isEmpty() ? undefined : icon,
                });
                rt.activeNotifications.add(notif);
                const release = () => {
                  rt.activeNotifications.delete(notif);
                  if (rt.activeIncomingCallAlert?.notif === notif) {
                    rt.activeIncomingCallAlert = null;
                  }
                };
                notif.on('close', release);
                notif.on('failed', release);
                notif.on('click', () => {
                  release();
                  rt.showAndFocusMainWindow();
                });
                rt.activeIncomingCallAlert = { callId, notif };
                notif.show();
              } catch {
                rt.activeIncomingCallAlert = { callId, notif: null };
              }
            } else {
              rt.activeIncomingCallAlert = { callId, notif: null };
            }
          } else if (action && action !== 'ringing') {
            rt.dismissIncomingCallAlert(callId || undefined);
          }
        }
        if (stream === 'events' && event.channel === 'host-settings' && shouldSyncLocalToolPermissionFromSse(event.payload)) {
          const seq = ++rt.hostSettingsPermSyncSeq;
          const payload = event.payload as HostLocalToolPermissionSettings & { fields?: unknown };
          const applyResolvedSettings = async (settings: HostLocalToolPermissionSettings | null | undefined) => {
            if (seq !== rt.hostSettingsPermSyncSeq) return;
            const activeAccount = await rt.credentialStore.getActiveAccount();
            const candidateIds = rt.cuaRelayRef?.getCandidateMachineIds(activeAccount) ?? [rt.clientDeviceId];
            const mode = resolveDesktopLocalToolPermission(settings, candidateIds);
            if (!mode || seq !== rt.hostSettingsPermSyncSeq) return;
            const prev = await rt.localPermissions.getPermission();
            if (seq !== rt.hostSettingsPermSyncSeq || mode === prev) return;
            await rt.localPermissions.setPermission(mode);
            if (activeAccount) {
              void rt.cuaRelayRef?.registerNow().catch(() => undefined);
              rt.cuaRelayRef?.refreshLegacyCatalog();
              rt.cuaRelayRef?.start();
            }
          };
          const hasFullPermissionPayload =
            payload.localToolPermission !== undefined && payload.localToolPermissionByMachineId !== undefined;
          if (hasFullPermissionPayload) {
            void applyResolvedSettings(payload).catch(() => undefined);
          } else {
            void rt.hostBridge
              .rpc<HostLocalToolPermissionSettings>('getHostSettings', {})
              .then((s) => applyResolvedSettings(s))
              .catch(() => undefined);
          }
        }
        if (!isHeadlessSmoke) {
          const decisions = rt.notificationDecider.evaluateHostEvent(stream, event);
          if (stream === 'notifications' && decisions.length > 0) {
            rt.applyBadgeCount(rt.trayBadgeCoordinator.bumpFromSseNotification());
          }
          for (const decision of decisions) {
            void rt.dispatchNativeNotification(decision).catch(() => undefined);
          }
        }
      },
      startTailcatForward: (link) => rt.tailcat.startForward(link),
      onTailcatTransportFailure: (reason) => rt.tailcat.reportTransportFailure(reason),
      onAuthInvalid: (accountId) => {
        rt.latestHostStreamOpen = false;
        rt.broadcastToAllRenderers(IPC.HOST_AUTH_INVALID, accountId);
        rt.syncTrayStatus();
      },
    });

  let tailcatLinkRefreshInFlight: Promise<void> | null = null;

  let lastTailcatLinkRefreshAt = 0;

  rt.refreshTailcatLinkFromHost = async (opts?: {
      force?: boolean;
      minIntervalMs?: number;
    }): Promise<void> => {
      const minIntervalMs = opts?.minIntervalMs ?? 0;
      const now = Date.now();
      if (tailcatLinkRefreshInFlight) {
        return await tailcatLinkRefreshInFlight;
      }
      if (minIntervalMs > 0 && now - lastTailcatLinkRefreshAt < minIntervalMs) {
        return;
      }
      const task = (async (): Promise<void> => {
        lastTailcatLinkRefreshAt = Date.now();
        const current = await rt.credentialStore.getActiveAccount();
        if (!current || current.preferTailcat === false) return;
        await rt.hostBridge.discoverTailcatLink({ force: opts?.force ?? true }).catch(() => null);
        const refreshed = await rt.credentialStore.getActiveAccount();
        if (!refreshed) return;
        const nextLink = refreshed.tailcatLink ?? null;
        const currentStatusLink = rt.tailcat.getStatus().link ?? null;
        if (nextLink !== currentStatusLink || (!nextLink && currentStatusLink)) {
          await rt.tailcat.syncAccount(refreshed).catch(() => undefined);
        }
      })();
      tailcatLinkRefreshInFlight = task;
      try {
        await task;
      } finally {
        if (tailcatLinkRefreshInFlight === task) {
          tailcatLinkRefreshInFlight = null;
        }
      }
    };

  rt.relaunchDesktop = () => {
      rt.isQuitting = true;
      app.relaunch();
      app.quit();
    };

  const updateStagingDir = path.join(rt.userDataDir, 'updates');

  rt.pendingJustUpdated = await consumePendingUpdateToast(rt.userDataDir, app.getVersion());

  rt.updater = new UpdaterController({
      prefsFilePath: path.join(rt.userDataDir, 'updater-prefs.json'),
      userDataDir: rt.userDataDir,
      currentVersion: app.getVersion(),
      platform: desktopPlatform(),
      hostBridge: rt.hostBridge,
      manifestUrl: process.env.ROKBOT_UPDATE_MANIFEST_URL,
      stagingDir: updateStagingDir,
      execPath: process.execPath,
      installedAsarPath: path.join(process.resourcesPath, 'app.asar'),
      appImagePath: process.env.APPIMAGE,
      currentElectronVersion: process.versions.electron,
      applyUpdate: async ({ stagedPath, updateKind, version }) => {
        await applyStagedDesktopUpdate({
          platform: desktopPlatform(),
          execPath: process.execPath,
          stagedPath,
          updateKind,
          version,
          parentPid: process.pid,
          stagingDir: updateStagingDir,
          appImagePath: process.env.APPIMAGE,
          launchArgs: extractLinuxRelaunchArgs(process.argv),
        });
      },
      onExitForUpdate: () => {
        rt.isQuitting = true;
        rt.clearWinFocusTimers();
        if (rt.blurIdleTimer) {
          clearTimeout(rt.blurIdleTimer);
          rt.blurIdleTimer = null;
        }
        try {
          rt.updater.stopPeriodicChecks();
          rt.cuaRelay.stop();
          void rt.agyRemoteServiceRef?.stop();
          void rt.workbenchRemoteServiceRef?.stop();
          void rt.stablePluginProxy.stop();
          rt.hostBridge.stopAllStreams();
          rt.hostBridge.disposeVoiceProxy();
          void rt.pluginHost.closeAll();
          rt.toastManager.destroy();
          void rt.tailcat.stop();
        } catch {
          // ensure app exits for swap even if cleanup throws
        }
        app.exit(0);
      },
      onRelaunch: rt.relaunchDesktop,
      onStateChange: (info) => {
        rt.broadcastToAllRenderers(IPC.APP_UPDATE_STATE_CHANGED, info);
        rt.syncTrayStatus();
        forwardRemoteUpdateProgressRef?.(info);
      },
    });

  rt.updaterRef = rt.updater;

  await rt.updater.getPreferences();

  rt.openHostAdminConsole = async (): Promise<boolean> => {
      const active = await rt.credentialStore.getActiveAccount();
      if (!active) return false;
      const adminUrl = `${active.gatewayUrl.replace(/\/+$/, '')}/admin/`;
      if (!isAllowedExternalUrl(adminUrl)) return false;
      await shell.openExternal(adminUrl);
      return true;
    };

  rt.getOpenAtLogin = (): boolean => {
      if (rt.cachedOpenAtLogin !== null) {
        return rt.cachedOpenAtLogin;
      }
      if (process.platform === 'win32') {
        void readWindowsAutoStartRegistry()
          .then((val) => {
            if (typeof val === 'boolean') {
              rt.cachedOpenAtLogin = val;
              if (val !== rt.runtimeSettingsStore.getOpenAtLogin()) {
                void rt.runtimeSettingsStore.setOpenAtLogin(val).catch(() => undefined);
              }
            }
          })
          .catch(() => undefined);
        rt.cachedOpenAtLogin = rt.runtimeSettingsStore.getOpenAtLogin();
        return rt.cachedOpenAtLogin;
      }
      try {
        const info = app.getLoginItemSettings();
        if (typeof info?.openAtLogin === 'boolean') {
          rt.cachedOpenAtLogin = info.openAtLogin;
          return info.openAtLogin;
        }
      } catch {
        // fallback to stored pref
      }
      rt.cachedOpenAtLogin = rt.runtimeSettingsStore.getOpenAtLogin();
      return rt.cachedOpenAtLogin;
    };

  rt.setOpenAtLogin = async (enabled: boolean): Promise<boolean> => {
      const next = await rt.runtimeSettingsStore.setOpenAtLogin(enabled);
      rt.cachedOpenAtLogin = next;
      if (process.platform === 'win32') {
        await syncWindowsAutoStartRegistry(next, process.execPath);
        try {
          // Remove any legacy duplicate electron.app.RokBot login item key on Windows
          app.setLoginItemSettings({ openAtLogin: false });
        } catch {
          // ignore
        }
        return next;
      }
      try {
        app.setLoginItemSettings({ openAtLogin: next });
        const actual = app.getLoginItemSettings();
        if (typeof actual?.openAtLogin === 'boolean') {
          rt.cachedOpenAtLogin = actual.openAtLogin;
          if (actual.openAtLogin !== next) {
            await rt.runtimeSettingsStore.setOpenAtLogin(actual.openAtLogin);
          }
          return actual.openAtLogin;
        }
      } catch {
        // ignore on unsupported platforms/headless environments
      }
      return next;
    };

  rt.applyBadgeCount = (count: number) => {
      const safeCount = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
      rt.currentBadgeCount = safeCount;
      const showBadge = rt.notificationPrefsStore.getSync().showBadge !== false;
      const visibleCount = showBadge ? safeCount : 0;
      if (visibleCount !== rt.lastAppliedBadgeCount) {
        rt.lastAppliedBadgeCount = visibleCount;
        if (process.platform === 'darwin') {
          app.setBadgeCount(visibleCount);
          app.dock?.setBadge(visibleCount > 0 ? (visibleCount > 99 ? '99+' : String(visibleCount)) : '');
        } else if (process.platform === 'linux') {
          app.setBadgeCount(visibleCount);
        } else if (process.platform === 'win32' && rt.mainWindow && !rt.mainWindow.isDestroyed()) {
          let img = rt.winBadgeImageCache.get(visibleCount);
          if (img === undefined) {
            const png = renderWindowsBadgeOverlayPng(visibleCount);
            img = png ? nativeImage.createFromBuffer(png) : null;
            if (rt.winBadgeImageCache.size > 100) rt.winBadgeImageCache.clear();
            rt.winBadgeImageCache.set(visibleCount, img);
          }
          rt.mainWindow.setOverlayIcon(img, visibleCount > 0 ? String(visibleCount) : '');
        }
      }
      rt.syncTrayStatus();
    };

  const applyTitleBarOverlayToneToWindow = (win: BrowserWindow | null, tone: 'light' | 'dark') => {
      if (!win || win.isDestroyed()) return;
      const overlay = getTitleBarOverlayOptions(tone === 'dark');
      win.setBackgroundColor(overlay.color);
      const maybeOverlay = win as unknown as {
        setTitleBarOverlay?: (opts: { color: string; symbolColor: string; height: number }) => void;
      };
      if (typeof maybeOverlay.setTitleBarOverlay === 'function') {
        try {
          maybeOverlay.setTitleBarOverlay(overlay);
        } catch {
          // Ignore on platforms where titleBarOverlay is not enabled.
        }
      }
    };

  rt.applyTitleBarOverlayTone = (tone: 'light' | 'dark') => {
      applyTitleBarOverlayToneToWindow(rt.mainWindow, tone);
      for (const popout of rt.popoutWindows.values()) {
        applyTitleBarOverlayToneToWindow(popout, tone);
      }
      for (const entry of rt.workbenchPopoutWindows.values()) {
        applyTitleBarOverlayToneToWindow(entry.win, tone);
      }
    };

  await app.whenReady();

  rt.cuaIndicatorVisibility = new CuaIndicatorVisibilityController({
      enabled: rt.runtimeSettingsStore.get().cuaIndicatorEnabled !== false,
      onShow: () => {
        const gen = ++rt.cuaIndicatorShowGen;
        if (!rt.cuaEscRegistered) {
          try {
            rt.cuaEscRegistered = globalShortcut.register('Escape', () => {
              void rt.triggerCuaEmergencyStop();
            });
          } catch {
            rt.cuaEscRegistered = false;
          }
        }
        void rt.ensureCuaIndicatorWindow()
          .then((win) => {
            if (gen !== rt.cuaIndicatorShowGen || !rt.cuaIndicatorVisibility.isVisible()) {
              return;
            }
            if (!win.isDestroyed() && !win.isVisible()) {
              if (typeof win.showInactive === 'function') win.showInactive();
              else win.show();
            }
          })
          .catch(() => undefined);
      },
      onHide: () => {
        rt.cuaIndicatorShowGen += 1;
        if (rt.cuaEscRegistered) {
          try {
            globalShortcut.unregister('Escape');
          } catch {
            // ignore
          }
          rt.cuaEscRegistered = false;
        }
        if (rt.cuaIndicatorWindow && !rt.cuaIndicatorWindow.isDestroyed() && rt.cuaIndicatorWindow.isVisible()) {
          rt.cuaIndicatorWindow.hide();
        }
      },
    });

  rt.cuaDriver = new CuaDriver({
      platform: desktopPlatform(),
      machineId: rt.clientDeviceId,
      version: app.getVersion(),
      enabled: true,
      permissionStore: rt.localPermissions,
      userDataDir: rt.userDataDir,
      adapter: createElectronPlatformAdapter({
        platform: desktopPlatform(),
        screen,
        desktopCapturer,
        systemPreferences,
        clipboard,
        shell,
      }),
      onStatusChange: (snap) => {
        rt.cuaIndicatorVisibility.update(snap);
        rt.broadcastToAllRenderers(IPC.CUA_STATUS_CHANGED, snap);
        rt.syncTrayStatus();
      },
    });

  rt.cuaDriverRef = rt.cuaDriver;

  const reportRemoteUpdateStatus = async (patch: {
      state: string;
      progress?: number;
      latestVersion?: string | null;
      error?: string | null;
      commandId?: string | null;
    }) => {
      try {
        await rt.hostBridge.request({
          method: 'POST',
          path: `/local/updates/computers/${encodeURIComponent(rt.clientDeviceId)}/status`,
          body: {
            ...patch,
            appVersion: app.getVersion(),
          },
        });
      } catch {
        // ignore transient errors during update / host restart
      }
    };

  let forwardRemoteUpdateProgressRef: ((info: import('../../shared/desktop-bridge.js').DesktopUpdateInfo) => void) | null = null;

  let remoteUpdateInFlightId: string | null = null;

  const handledRemoteUpdateIds = new Set<string>();

  const handleRemoteDesktopUpdateCommand = async (cmd: Record<string, unknown>) => {
      const cmdId = typeof cmd.commandId === 'string' && cmd.commandId.trim() ? cmd.commandId.trim() : `cmd-${Date.now()}`;
      if (handledRemoteUpdateIds.has(cmdId) || remoteUpdateInFlightId === cmdId) return;
      handledRemoteUpdateIds.add(cmdId);
      remoteUpdateInFlightId = cmdId;
      try {
        await reportRemoteUpdateStatus({ state: 'checking', progress: 5, commandId: cmdId });
        const checkRes = await rt.updater.checkForUpdates();
        if (!checkRes.available || !checkRes.latestVersion || checkRes.latestVersion === app.getVersion()) {
          await reportRemoteUpdateStatus({
            state: 'up_to_date',
            progress: 100,
            latestVersion: checkRes.latestVersion ?? app.getVersion(),
            commandId: cmdId,
          });
          return;
        }
        await reportRemoteUpdateStatus({
          state: 'downloading',
          progress: 10,
          latestVersion: checkRes.latestVersion,
          commandId: cmdId,
        });
        await rt.updater.downloadUpdate({ autoInstall: true });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await reportRemoteUpdateStatus({
          state: 'error',
          progress: 0,
          error: msg,
          commandId: cmdId,
        });
      } finally {
        if (remoteUpdateInFlightId === cmdId) remoteUpdateInFlightId = null;
      }
    };

  let lastReportedUpdaterState = '';

  let lastReportedUpdaterPct = -1;

  forwardRemoteUpdateProgressRef = (info: import('../../shared/desktop-bridge.js').DesktopUpdateInfo) => {
      if (!remoteUpdateInFlightId) return;
      const pct = Math.round(info.progressPercent ?? 0);
      const mapped = info.status === 'installing' ? 'restarting' : (info.status ?? 'idle');
      if (mapped !== lastReportedUpdaterState || Math.abs(pct - lastReportedUpdaterPct) >= 10) {
        lastReportedUpdaterState = mapped;
        lastReportedUpdaterPct = pct;
        void reportRemoteUpdateStatus({
          state: mapped,
          progress: pct,
          latestVersion: info.latestVersion ?? null,
          error: info.error ?? null,
          commandId: remoteUpdateInFlightId,
        });
      }
    };

  rt.cuaRelay = new CuaHostRelay({
      driver: rt.cuaDriver,
      hostBridge: rt.hostBridge,
      store: rt.credentialStore,
      machineId: rt.clientDeviceId,
      permissionStore: rt.localPermissions,
      pluginHost: rt.pluginHost,
      userDataDir: rt.userDataDir,
      onUnauthorized: (accountId) => {
        rt.latestHostStreamOpen = false;
        rt.broadcastToAllRenderers(IPC.HOST_AUTH_INVALID, accountId);
        rt.syncTrayStatus();
      },
      getDesktopMeta: () => {
        const st = rt.updater.getState();
        return {
          appVersion: app.getVersion(),
          updateChannel: 'update',
          updateState: st.status === 'idle' ? 'idle' : st.status,
          updateProgress: Math.round(st.progressPercent ?? 0),
          latestVersion: st.latestVersion ?? undefined,
        };
      },
      onRemoteUpdateCommand: (cmd) => {
        void handleRemoteDesktopUpdateCommand(cmd);
      },
    });

  rt.cuaRelayRef = rt.cuaRelay;

  rt.agyRemoteService = new DesktopAgyRemoteService({
      stateDir: path.join(rt.userDataDir, 'agy-remote'),
      machineId: rt.clientDeviceId,
      preferredProxyPort: 18997,
      getAccount: async () => {
        const creds = await rt.credentialStore.getCredentials();
        if (!creds) return null;
        return { id: creds.account.id, gatewayUrl: creds.account.gatewayUrl, token: creds.token };
      },
      getTailcatBaseUrl: () => rt.tailcat.getLocalBaseUrl(),
    });

  rt.agyRemoteServiceRef = rt.agyRemoteService;

  rt.webDistDir = await resolveWebDistDir();

  rt.resolveBaseAppUrl = (): string => {
      const devUrl = process.env.ROKBOT_WEB_URL?.trim();
      if (devUrl && isAllowedExternalUrl(devUrl)) {
        return devUrl;
      }
      return 'rokbot-app://app/index.html';
    };

  rt.getSenderOptions = (): SenderValidationOptions => ({
      devUrl: process.env.ROKBOT_WEB_URL?.trim() || null,
    });
}
