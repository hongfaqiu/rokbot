import { app, BrowserWindow, dialog, ipcMain, nativeTheme, Notification, screen, session, shell } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { DesktopBootSnapshot, DesktopNotificationPreferences, DesktopUpdatePreferences } from '../../shared/desktop-bridge.js';
import { IPC } from '../../shared/ipc-channels.js';
import { serializeRpcFailure } from '../../shared/ipc-envelope.js';
import { fetchDesktopLinkPreview } from '../link-preview.js';
import { createSecureIpcRegistrar, IPC_ARG_SCHEMAS } from '../ipc-security.js';
import { playSoundNative } from '../notifications.js';
import { CUSTOM_SOUND_EXTENSIONS } from '../sound-assets.js';
import { deriveTrayAttentionBots, installApplicationMenu, toTrackedTrayAgent } from '../tray-menu.js';
import type { DesktopMainRuntime } from './runtime.js';
import { desktopPlatform, isAllowedExternalUrl, navigateWebContentsHistory } from './helpers.js';

export function registerAppHostWindowIpc(rt: DesktopMainRuntime): void {
  rt.secureIpc = createSecureIpcRegistrar(ipcMain, rt.getSenderOptions);

  rt.secureIpc.onSync(IPC.BOOT_SNAPSHOT_SYNC, (event): DesktopBootSnapshot => {
      const senderWin = BrowserWindow.fromWebContents(event.sender);
      let windowRole: 'main' | 'popout' | 'spotlight' | 'desktop-mount' | 'call-bar' | 'workbench-popout' | 'cua-indicator' | 'screen-pick-overlay' | 'floating-approval' | 'teach-bar' | 'teach-annotate' = 'main';
      let popoutAgentId: string | null = null;
      let popoutWorkbenchTabId: string | null = null;
      let popoutWorkbenchTitle: string | null = null;
      if (senderWin && senderWin === rt.spotlightWindow) {
        windowRole = 'spotlight';
      } else if (senderWin && senderWin === rt.desktopMountWindow) {
        windowRole = 'desktop-mount';
      } else if (senderWin && senderWin === rt.callBarWindow) {
        windowRole = 'call-bar';
      } else if (senderWin && senderWin === rt.teachBarWindow) {
        windowRole = 'teach-bar';
      } else if (senderWin && senderWin === rt.teachAnnotateWindow) {
        windowRole = 'teach-annotate';
      } else if (senderWin && senderWin === rt.cuaIndicatorWindow) {
        windowRole = 'cua-indicator';
      } else if (senderWin && senderWin === rt.floatingApprovalWindow) {
        windowRole = 'floating-approval';
      } else if (senderWin && [...rt.screenPickOverlays.values()].includes(senderWin)) {
        windowRole = 'screen-pick-overlay';
      } else if (senderWin) {
        for (const [aid, pw] of rt.popoutWindows.entries()) {
          if (!pw.isDestroyed() && pw === senderWin) {
            windowRole = 'popout';
            popoutAgentId = aid;
            break;
          }
        }
        if (windowRole === 'main') {
          for (const [tid, entry] of rt.workbenchPopoutWindows.entries()) {
            if (!entry.win.isDestroyed() && entry.win === senderWin) {
              windowRole = 'workbench-popout';
              popoutWorkbenchTabId = tid;
              popoutWorkbenchTitle = entry.title ?? null;
              break;
            }
          }
        }
      }

      const justUpdated = windowRole === 'main' ? rt.pendingJustUpdated : null;
      if (justUpdated) rt.pendingJustUpdated = null;

      return {
        windowState: rt.getWindowStateSnapshot(senderWin ?? rt.mainWindow),
        appVersion: app.getVersion(),
        platform: desktopPlatform(),
        updateState: rt.updater.getState(),
        preferences: {
          runtime: rt.runtimeSettingsStore.get(),
          notifications: rt.notificationDecider.getPreferences(),
          update: rt.updater.getPreferencesSync(),
          openAtLogin: rt.getOpenAtLogin(),
        },
        activeAccountId: rt.credentialStore.getActiveAccountIdSync(),
        windowRole,
        popoutAgentId,
        popoutWorkbenchTabId,
        popoutWorkbenchTitle,
        ...(justUpdated ? { justUpdated } : {}),
      };
    });

  rt.secureIpc.handle(IPC.NAV_CONSUME_DEEP_LINK, () => {
      const link = rt.pendingDeepLink;
      rt.pendingDeepLink = null;
      return link;
    });

  rt.secureIpc.handle(IPC.NAV_GO_BACK, (event) => navigateWebContentsHistory(event.sender, 'back'));

  rt.secureIpc.handle(IPC.NAV_GO_FORWARD, (event) => navigateWebContentsHistory(event.sender, 'forward'));

  rt.secureIpc.handle(IPC.APP_INFO, () => ({
      version: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      locale: app.getLocale(),
    }));

  rt.secureIpc.handle(IPC.APP_CHECK_UPDATES, () => rt.updater.checkForUpdates());

  rt.secureIpc.handle(IPC.APP_DOWNLOAD_UPDATE, () => rt.updater.downloadUpdate({ autoInstall: true }));

  rt.secureIpc.handle(IPC.APP_INSTALL_UPDATE, () => rt.updater.installUpdate());

  rt.secureIpc.handle(IPC.APP_GET_UPDATE_STATE, () => rt.updater.getState());

  rt.secureIpc.handle(IPC.APP_GET_UPDATE_PREFS, () => rt.updater.getPreferences());

  rt.secureIpc.handleValidated(
      IPC.APP_SET_UPDATE_PREFS,
      IPC_ARG_SCHEMAS[IPC.APP_SET_UPDATE_PREFS],
      (_event, patch: Partial<DesktopUpdatePreferences>) => rt.updater.setPreferences(patch),
    );

  rt.secureIpc.handle(IPC.APP_DISMISS_UPDATE_RESTART, () => {
      rt.updater.dismissRestart();
    });

  rt.secureIpc.handle(IPC.APP_QUIT_AND_INSTALL_UPDATE, () => rt.updater.quitAndInstall());

  rt.secureIpc.handle(IPC.APP_GET_RUNTIME_PREFS, () => rt.runtimeSettingsStore.get());

  rt.secureIpc.handleValidated(
      IPC.APP_SET_SPELLCHECK,
      IPC_ARG_SCHEMAS[IPC.APP_SET_SPELLCHECK],
      async (_event, enabled: boolean) => {
        const next = await rt.runtimeSettingsStore.setSpellCheckEnabled(enabled);
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed()) {
            win.webContents.session.setSpellCheckerEnabled(next.spellCheckEnabled);
          }
        }
        return next;
      },
    );

  rt.secureIpc.handleValidated(
      IPC.APP_SET_HW_ACCEL,
      IPC_ARG_SCHEMAS[IPC.APP_SET_HW_ACCEL],
      (_event, enabled: boolean) => rt.runtimeSettingsStore.setHardwareAccelerationEnabled(enabled),
    );

  rt.secureIpc.handleValidated(
      IPC.APP_SET_CUA_INDICATOR_ENABLED,
      IPC_ARG_SCHEMAS[IPC.APP_SET_CUA_INDICATOR_ENABLED],
      async (_event, enabled: boolean) => {
        const next = await rt.runtimeSettingsStore.setCuaIndicatorEnabled(enabled);
        rt.cuaIndicatorVisibility.setEnabled(next.cuaIndicatorEnabled !== false);
        rt.broadcastToAllRenderers(IPC.APP_RUNTIME_PREFS_CHANGED, next);
        return next;
      },
    );

  rt.secureIpc.handle(IPC.APP_GET_OPEN_AT_LOGIN, () => rt.getOpenAtLogin());

  rt.secureIpc.handleValidated(
      IPC.APP_SET_OPEN_AT_LOGIN,
      IPC_ARG_SCHEMAS[IPC.APP_SET_OPEN_AT_LOGIN],
      (_event, enabled: boolean) => rt.setOpenAtLogin(enabled),
    );

  rt.secureIpc.handleValidated(
      IPC.APP_SET_LANGUAGE,
      IPC_ARG_SCHEMAS[IPC.APP_SET_LANGUAGE],
      async (_event, lang: string) => {
        rt.currentLanguage = await rt.runtimeSettingsStore.setLanguage(lang);
        rt.toastManager.setLanguage(rt.currentLanguage);
        rt.currentAttentionBots = deriveTrayAttentionBots(rt.trackedTrayAgents.values(), 3, rt.currentLanguage);
        rt.syncTrayStatus();
        installApplicationMenu(
          rt.emitMenuCommand,
          rt.quitApp,
          rt.triggerCuaEmergencyStop,
          () => {
            void rt.openHostAdminConsole().catch(() => undefined);
          },
          () => {
            void rt.toggleSpotlight().catch(() => undefined);
          },
          rt.triggerCheckForUpdates,
          rt.currentLanguage,
          rt.currentAccountIsAdmin,
        );
        return rt.currentLanguage;
      },
    );

  rt.secureIpc.handle(IPC.APP_RELAUNCH, () => {
      rt.relaunchDesktop();
    });

  rt.secureIpc.handle(IPC.APP_OPEN_HOST_ADMIN, () => rt.openHostAdminConsole());

  rt.secureIpc.handleValidated(
      IPC.APP_OPEN_EXTERNAL,
      IPC_ARG_SCHEMAS[IPC.APP_OPEN_EXTERNAL],
      async (_event, rawUrl: string) => {
        if (!isAllowedExternalUrl(rawUrl)) {
          throw new Error('Only http(s) URLs may be opened externally');
        }
        await shell.openExternal(rawUrl);
      },
    );

  rt.secureIpc.handleValidated(
      IPC.APP_FETCH_LINK_PREVIEW,
      IPC_ARG_SCHEMAS[IPC.APP_FETCH_LINK_PREVIEW],
      (_event, rawUrl: string) => fetchDesktopLinkPreview(rawUrl),
    );

  rt.secureIpc.onSync(IPC.ACCOUNTS_ACTIVE_ID_SYNC, () => rt.credentialStore.getActiveAccountIdSync());

  rt.secureIpc.handle(IPC.ACCOUNTS_LIST, () => rt.credentialStore.listAccounts());

  rt.secureIpc.handle(IPC.ACCOUNTS_ACTIVE, () => rt.credentialStore.getActiveAccount());

  rt.secureIpc.handleValidated(
      IPC.ACCOUNTS_PAIR,
      IPC_ARG_SCHEMAS[IPC.ACCOUNTS_PAIR],
      async (_event, req) => {
        try {
          const account = await rt.hostBridge.pair(req);
          if (!account.tailcatLink && account.preferTailcat !== false) {
            void rt.hostBridge
              .discoverTailcatLink()
              .then(async (discovered) => {
                if (discovered) {
                  const refreshed = await rt.credentialStore.getActiveAccount();
                  await rt.tailcat.syncAccount(refreshed);
                }
              })
              .catch(() => undefined);
          }
          await rt.tailcat.syncAccount(account).catch(() => undefined);
          rt.currentAccountIsAdmin = account?.user?.role?.toLowerCase() === 'admin';
          rt.resetAccountTrayState();
          installApplicationMenu(
            rt.emitMenuCommand,
            rt.quitApp,
            rt.triggerCuaEmergencyStop,
            () => {
              void rt.openHostAdminConsole().catch(() => undefined);
            },
            () => {
              void rt.toggleSpotlight().catch(() => undefined);
            },
            rt.triggerCheckForUpdates,
            rt.currentLanguage,
            rt.currentAccountIsAdmin,
          );
          rt.broadcastToAllRenderers(IPC.ACCOUNTS_CHANGED, account);
          rt.cuaRelay.reconnect();
          void rt.agyRemoteService.start().catch(() => undefined);
          void rt.workbenchRemoteServiceRef?.start().catch(() => undefined);
          return { ok: true, value: account };
        } catch (err) {
          return serializeRpcFailure(err);
        }
      },
    );

  rt.secureIpc.handleValidated(
      IPC.ACCOUNTS_SWITCH,
      IPC_ARG_SCHEMAS[IPC.ACCOUNTS_SWITCH],
      async (_event, id) => {
        const account = await rt.credentialStore.switchActive(id);
        await rt.clearStableProxyCookies();
        await rt.tailcat.syncAccount(account).catch(() => undefined);
        if (account && account.preferTailcat !== false) {
          void rt.refreshTailcatLinkFromHost({ force: true, minIntervalMs: 0 });
        }
        rt.currentAccountIsAdmin = account?.user?.role?.toLowerCase() === 'admin';
        rt.resetAccountTrayState();
        installApplicationMenu(
          rt.emitMenuCommand,
          rt.quitApp,
          rt.triggerCuaEmergencyStop,
          () => {
            void rt.openHostAdminConsole().catch(() => undefined);
          },
          () => {
            void rt.toggleSpotlight().catch(() => undefined);
          },
          rt.triggerCheckForUpdates,
          rt.currentLanguage,
          rt.currentAccountIsAdmin,
        );
        rt.hostBridge.restartStreams();
        rt.broadcastToAllRenderers(IPC.ACCOUNTS_CHANGED, account);
        rt.cuaRelay.reconnect();
        rt.agyRemoteService.reconnect();
        rt.workbenchRemoteServiceRef?.reconnect();
        return account;
      },
    );

  rt.secureIpc.handleValidated(
      IPC.ACCOUNTS_REMOVE,
      IPC_ARG_SCHEMAS[IPC.ACCOUNTS_REMOVE],
      async (_event, id) => {
        const removedAcc = (await rt.credentialStore.listAccounts()).find((a) => a.id === id);
        const nextActive = await rt.credentialStore.removeAccount(id);
        await rt.clearStableProxyCookies();
        if (!nextActive) {
          rt.pluginCookieJar.clearAll();
        } else if (removedAcc) {
          for (const raw of [removedAcc.gatewayUrl, removedAcc.publicServer]) {
            if (!raw) continue;
            try {
              rt.pluginCookieJar.clearOrigin(new URL(raw).origin);
            } catch {
              // ignore
            }
          }
        }
        await session.defaultSession.clearCache().catch(() => undefined);
        await rt.tailcat.syncAccount(nextActive).catch(() => undefined);
        rt.currentAccountIsAdmin = nextActive?.user?.role?.toLowerCase() === 'admin';
        rt.resetAccountTrayState();
        installApplicationMenu(
          rt.emitMenuCommand,
          rt.quitApp,
          rt.triggerCuaEmergencyStop,
          () => {
            void rt.openHostAdminConsole().catch(() => undefined);
          },
          () => {
            void rt.toggleSpotlight().catch(() => undefined);
          },
          rt.triggerCheckForUpdates,
          rt.currentLanguage,
          rt.currentAccountIsAdmin,
        );
        rt.hostBridge.restartStreams();
        rt.broadcastToAllRenderers(IPC.ACCOUNTS_CHANGED, nextActive);
        if (!nextActive) {
          rt.cuaRelay.stop();
          void rt.agyRemoteService.stop().catch(() => undefined);
          void rt.workbenchRemoteServiceRef?.stop().catch(() => undefined);
        } else {
          rt.cuaRelay.reconnect();
          rt.agyRemoteService.reconnect();
          rt.workbenchRemoteServiceRef?.reconnect();
        }
      },
    );

  rt.secureIpc.handleValidated(IPC.HOST_REQUEST, IPC_ARG_SCHEMAS[IPC.HOST_REQUEST], (_event, req) =>
      rt.hostBridge.request(req),
    );

  rt.secureIpc.handleValidated(IPC.HOST_ABORT, IPC_ARG_SCHEMAS[IPC.HOST_ABORT], (_event, requestId) =>
      rt.hostBridge.abortRequest(requestId),
    );

  rt.secureIpc.handleValidatedTuple(IPC.HOST_RPC, IPC_ARG_SCHEMAS[IPC.HOST_RPC], async (_event, method, args) => {
      try {
        const value = await rt.hostBridge.rpc(method, args);
        if ((method === 'listAgents' || method === 'getAgent') && value) {
          const list = Array.isArray(value)
            ? value
            : typeof value === 'object' && Array.isArray((value as { agents?: unknown[] }).agents)
              ? (value as { agents: unknown[] }).agents
              : typeof value === 'object'
                ? [value]
                : [];
          const pairs: Array<{ id: string; name: string }> = [];
          for (const raw of list) {
            if (raw && typeof raw === 'object') {
              const id = (raw as { id?: unknown }).id;
              const name = (raw as { name?: unknown }).name;
              if (typeof id === 'string' && typeof name === 'string') {
                pairs.push({ id, name });
              }
              const tracked = toTrackedTrayAgent(raw);
              if (tracked && !rt.trackedTrayAgents.has(tracked.id)) {
                rt.trackedTrayAgents.set(tracked.id, tracked);
              }
            }
          }
          if (pairs.length > 0) {
            rt.notificationDecider.registerAgentNames(pairs);
          }
        }
        return { ok: true, value };
      } catch (err) {
        return serializeRpcFailure(err);
      }
    });

  rt.secureIpc.handleValidated(
      IPC.HOST_RESOLVE_VNC_URL,
      IPC_ARG_SCHEMAS[IPC.HOST_RESOLVE_VNC_URL],
      (_event, vncPath) => rt.hostBridge.resolveVncUrl(vncPath),
    );

  rt.secureIpc.handleValidated(
      IPC.HOST_RESOLVE_PLUGIN_UI_URL,
      IPC_ARG_SCHEMAS[IPC.HOST_RESOLVE_PLUGIN_UI_URL],
      (_event, rawPath) => rt.hostBridge.resolvePluginUiUrl(rawPath),
    );

  rt.secureIpc.handleValidated(
      IPC.HOST_RESOLVE_VOICE_WS_URL,
      IPC_ARG_SCHEMAS[IPC.HOST_RESOLVE_VOICE_WS_URL],
      (_event, rawUrl) => rt.hostBridge.resolveVoiceWsUrl(rawUrl),
    );

  rt.secureIpc.handle(IPC.HOST_NETWORK_DIAGNOSTICS, () => rt.hostBridge.runNetworkDiagnostics());

  const streamSubscribers = new Map<'events' | 'notifications', Set<number>>([
      ['events', new Set()],
      ['notifications', new Set()],
    ]);

  const streamCleanupAttached = new Map<'events' | 'notifications', Set<number>>([
      ['events', new Set()],
      ['notifications', new Set()],
    ]);

  const releaseStreamSubscriber = (stream: 'events' | 'notifications', senderId: number) => {
      const subs = streamSubscribers.get(stream);
      if (!subs) return;
      subs.delete(senderId);
      if (subs.size === 0) {
        rt.hostBridge.stopStream(stream);
      }
    };

  rt.secureIpc.handleValidated(
      IPC.HOST_STREAM_SUBSCRIBE,
      IPC_ARG_SCHEMAS[IPC.HOST_STREAM_SUBSCRIBE],
      (event, args) => {
        const senderId = event.sender.id;
        const subs = streamSubscribers.get(args.stream);
        const attached = streamCleanupAttached.get(args.stream);
        if (subs && attached) {
          subs.add(senderId);
          if (!attached.has(senderId)) {
            attached.add(senderId);
            event.sender.once('destroyed', () => {
              attached.delete(senderId);
              releaseStreamSubscriber(args.stream, senderId);
            });
          }
        }
        rt.hostBridge.ensureStream(args.stream, args.channels);
      },
    );

  rt.secureIpc.handleValidated(
      IPC.HOST_STREAM_UNSUBSCRIBE,
      IPC_ARG_SCHEMAS[IPC.HOST_STREAM_UNSUBSCRIBE],
      (event, args) => {
        releaseStreamSubscriber(args.stream, event.sender.id);
      },
    );

  rt.secureIpc.handleValidated(IPC.NOTIFY_SHOW, IPC_ARG_SCHEMAS[IPC.NOTIFY_SHOW], async (_event, n) => {
      if (n.force === true) {
        const prefs = rt.notificationDecider.getPreferences();
        const shouldPlaySound = n.silent !== true && prefs.playSound;
        await rt.dispatchNativeNotification({
          kind: 'notification',
          agentId: n.agentId,
          messageId: n.messageId ?? `test-${Date.now()}`,
          title: n.title,
          body: n.body ?? '',
          urgency: 'normal',
          sound: n.sound ?? prefs.sound,
          playSound: shouldPlaySound,
          silentOsNotification: true,
        });
        return;
      }
      const decision = rt.notificationDecider.decide({
        kind: 'notification',
        agentId: n.agentId,
        messageId: n.messageId,
        title: n.title,
        body: n.body,
        soundOverride: n.sound,
        forceSilent: n.silent === true,
      });
      if (!decision) return;
      await rt.dispatchNativeNotification(decision);
    });

  rt.secureIpc.handleValidated(IPC.NOTIFY_PLAY_SOUND, IPC_ARG_SCHEMAS[IPC.NOTIFY_PLAY_SOUND], async (_event, name) => {
      const customPath = rt.notificationPrefsStore.getSync().customSoundPath;
      const playedNative = await playSoundNative(
        rt.soundsDir,
        name,
        desktopPlatform(),
        undefined,
        customPath,
      ).catch(() => false);
      if (playedNative) return '';
      return rt.readSoundPayloadForRenderer(name);
    });

  rt.secureIpc.handle(IPC.NOTIFY_PICK_CUSTOM_SOUND, async () => {
      const targetWin = rt.mainWindow && !rt.mainWindow.isDestroyed() ? rt.mainWindow : undefined;
      const res = targetWin
        ? await dialog.showOpenDialog(targetWin, {
            properties: ['openFile'],
            filters: [{ name: 'Audio', extensions: [...CUSTOM_SOUND_EXTENSIONS] }],
          })
        : await dialog.showOpenDialog({
            properties: ['openFile'],
            filters: [{ name: 'Audio', extensions: [...CUSTOM_SOUND_EXTENSIONS] }],
          });
      if (res.canceled || !res.filePaths[0]) return null;
      const picked = res.filePaths[0];
      const stat = await fs.stat(picked);
      if (!stat.isFile() || stat.size <= 0) {
        throw new Error('Selected audio file is empty or unreadable');
      }
      if (stat.size > 10 * 1024 * 1024) {
        throw new Error('Custom notification sound must be 10 MB or smaller');
      }
      const ext = path.extname(picked).toLowerCase() || '.wav';
      const customDir = path.join(rt.userDataDir, 'custom-sounds');
      await fs.mkdir(customDir, { recursive: true, mode: 0o700 });
      const existing = await fs.readdir(customDir).catch(() => [] as string[]);
      for (const f of existing) {
        if (f.startsWith('custom-alert.')) {
          await fs.unlink(path.join(customDir, f)).catch(() => {});
        }
      }
      const destPath = path.join(customDir, `custom-alert${ext}`);
      await fs.copyFile(picked, destPath);
      const next = await rt.notificationPrefsStore.update({
        sound: 'custom',
        customSoundPath: destPath,
        customSoundName: path.basename(picked),
      });
      rt.notificationDecider.setPreferences(next);
      rt.broadcastToAllRenderers(IPC.NOTIFY_PREFS_CHANGED, next);
      return next;
    });

  rt.secureIpc.handle(IPC.NOTIFY_CLEAR_CUSTOM_SOUND, async () => {
      const customDir = path.join(rt.userDataDir, 'custom-sounds');
      const existing = await fs.readdir(customDir).catch(() => [] as string[]);
      for (const f of existing) {
        if (f.startsWith('custom-alert.')) {
          await fs.unlink(path.join(customDir, f)).catch(() => {});
        }
      }
      const cur = await rt.notificationPrefsStore.load();
      const next = await rt.notificationPrefsStore.update({
        sound: cur.sound === 'custom' ? 'ping-1-open-blip' : cur.sound,
        customSoundPath: null,
        customSoundName: null,
      });
      rt.notificationDecider.setPreferences(next);
      rt.broadcastToAllRenderers(IPC.NOTIFY_PREFS_CHANGED, next);
      return next;
    });

  rt.secureIpc.handleValidated(IPC.NOTIFY_SET_BADGE, IPC_ARG_SCHEMAS[IPC.NOTIFY_SET_BADGE], (_event, count) => {
      rt.applyBadgeCount(rt.trayBadgeCoordinator.setFromRenderer(count));
    });

  rt.secureIpc.handle(IPC.NOTIFY_GET_PREFS, () => rt.notificationPrefsStore.load());

  rt.secureIpc.handleValidated(
      IPC.NOTIFY_SET_PREFS,
      IPC_ARG_SCHEMAS[IPC.NOTIFY_SET_PREFS],
      async (_event, patch: Partial<DesktopNotificationPreferences>) => {
        const next = await rt.notificationPrefsStore.update(patch);
        rt.notificationDecider.setPreferences(next);
        rt.applyBadgeCount(rt.currentBadgeCount);
        rt.broadcastToAllRenderers(IPC.NOTIFY_PREFS_CHANGED, next);
        return next;
      },
    );

  rt.secureIpc.handle(IPC.NOTIFY_GET_PERMISSION, () => (Notification.isSupported() ? 'granted' : 'denied'));

  rt.secureIpc.handle(IPC.NOTIFY_REQUEST_PERMISSION, () => (Notification.isSupported() ? 'granted' : 'denied'));

  rt.secureIpc.handle(IPC.NOTIFY_OPEN_SETTINGS, async () => {
      if (process.platform === 'darwin') {
        await shell.openExternal('x-apple.systempreferences:com.apple.Notifications-Settings.extension');
        return true;
      }
      if (process.platform === 'win32') {
        await shell.openExternal('ms-settings:notifications');
        return true;
      }
      return false;
    });

  rt.secureIpc.on(IPC.WINDOW_MINIMIZE, (event) => {
      const win = BrowserWindow.fromWebContents(event.sender) ?? rt.mainWindow;
      win?.minimize();
    });

  rt.secureIpc.on(IPC.WINDOW_TOGGLE_MAXIMIZE, (event) => {
      const win = BrowserWindow.fromWebContents(event.sender) ?? rt.mainWindow;
      if (!win) return;
      if (win.isMaximized()) win.unmaximize();
      else win.maximize();
    });

  rt.secureIpc.on(IPC.WINDOW_CLOSE, (event) => {
      const win = BrowserWindow.fromWebContents(event.sender) ?? rt.mainWindow;
      win?.close();
    });

  rt.secureIpc.on(IPC.WINDOW_SHOW, (event) => {
      const win = BrowserWindow.fromWebContents(event.sender) ?? rt.mainWindow;
      if (!win || win.isDestroyed()) return;
      if (win.isMinimized()) win.restore();
      win.show();
    });

  rt.secureIpc.on(IPC.WINDOW_HIDE, (event) => {
      const win = BrowserWindow.fromWebContents(event.sender) ?? rt.mainWindow;
      if (!win || win.isDestroyed()) return;
      win.hide();
    });

  rt.secureIpc.on(IPC.WINDOW_FOCUS, (event) => {
      const win = BrowserWindow.fromWebContents(event.sender) ?? rt.mainWindow;
      if (!win || win.isDestroyed()) return;
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    });

  rt.secureIpc.onValidated(
      IPC.WINDOW_SET_FULLSCREEN,
      IPC_ARG_SCHEMAS[IPC.WINDOW_SET_FULLSCREEN],
      (event, fullscreen) => {
        const win = BrowserWindow.fromWebContents(event.sender) ?? rt.mainWindow;
        if (!win || win.isDestroyed()) return;
        win.setFullScreen(fullscreen);
      },
    );

  rt.secureIpc.handle(IPC.WINDOW_GET_STATE, (event) => {
      const win = BrowserWindow.fromWebContents(event.sender) ?? rt.mainWindow;
      return rt.getWindowStateSnapshot(win);
    });

  rt.secureIpc.onValidated(
      IPC.WINDOW_SET_THEME_SOURCE,
      IPC_ARG_SCHEMAS[IPC.WINDOW_SET_THEME_SOURCE],
      (_event, source) => {
        nativeTheme.themeSource = source;
        void rt.runtimeSettingsStore.setThemeSource(source).catch(() => undefined);
        rt.applyTitleBarOverlayTone(nativeTheme.shouldUseDarkColors ? 'dark' : 'light');
      },
    );

  rt.secureIpc.onValidated(
      IPC.WINDOW_SET_TITLEBAR_OVERLAY_TONE,
      IPC_ARG_SCHEMAS[IPC.WINDOW_SET_TITLEBAR_OVERLAY_TONE],
      (_event, tone) => {
        rt.applyTitleBarOverlayTone(tone);
      },
    );

  rt.secureIpc.onValidated(
      IPC.WINDOW_SET_VIEWING_AGENT,
      IPC_ARG_SCHEMAS[IPC.WINDOW_SET_VIEWING_AGENT],
      (_event, agentId) => {
        rt.currentViewingAgentId = agentId;
        rt.notificationDecider.setViewingAgent(agentId);
        if (agentId) {
          const tracked = rt.trackedTrayAgents.get(agentId);
          if (tracked) {
            tracked.hasUnread = false;
            tracked.unreadCount = 0;
            if (tracked.name) rt.toastManager.dismissByTitle(tracked.name);
          }
          rt.toastManager.dismissByAgent(agentId);
          rt.syncTrackedAgentAttention();
        }
      },
    );

  rt.secureIpc.handleValidated(IPC.WINDOW_OPEN_POPOUT, IPC_ARG_SCHEMAS[IPC.WINDOW_OPEN_POPOUT], (_event, agentId) =>
      rt.openPopoutWindow(agentId),
    );

  rt.secureIpc.handle(
      IPC.WINDOW_OPEN_WORKBENCH_POPOUT,
      (_event, payload?: { tabId?: string; title?: string; alwaysOnTop?: boolean; machineId?: string }) =>
        rt.openWorkbenchPopoutWindow(String(payload?.tabId ?? ''), {
          title: typeof payload?.title === 'string' ? payload.title : undefined,
          alwaysOnTop: typeof payload?.alwaysOnTop === 'boolean' ? payload.alwaysOnTop : undefined,
          machineId: typeof payload?.machineId === 'string' ? payload.machineId : undefined,
        }),
    );

  rt.secureIpc.handle(IPC.WINDOW_SET_ALWAYS_ON_TOP, (event, alwaysOnTop?: boolean) => {
      const win = BrowserWindow.fromWebContents(event.sender);
      if (!win || win.isDestroyed()) return false;
      const next = Boolean(alwaysOnTop);
      rt.applyWindowAlwaysOnTop(win, next);
      return win.isAlwaysOnTop();
    });

  rt.secureIpc.handle(IPC.WINDOW_GET_ALWAYS_ON_TOP, (event) => {
      const win = BrowserWindow.fromWebContents(event.sender);
      if (!win || win.isDestroyed()) return false;
      return win.isAlwaysOnTop();
    });

  rt.secureIpc.handle(IPC.WINDOW_TOGGLE_SPOTLIGHT, () => rt.toggleSpotlight());

  rt.secureIpc.on(IPC.ATTACHMENT_STAGE_OPEN_PORT, (event, metaRaw) => {
      const port = event.ports?.[0];
      if (!port) return;
      const meta = (metaRaw && typeof metaRaw === 'object' ? metaRaw : {}) as {
        filename?: string;
        mimeType?: string;
        totalSize?: number;
      };
      rt.attachmentStaging.openPort(port, meta);
    });

  rt.secureIpc.handle(
      IPC.ATTACHMENT_STAGE_READ_CHUNK,
      (_event, payload: { stageId: string; offset: number; length: number }) =>
        rt.attachmentStaging.readSlice(String(payload?.stageId ?? ''), Number(payload?.offset ?? 0), Number(payload?.length ?? 0)),
    );

  rt.secureIpc.handle(IPC.ATTACHMENT_STAGE_RELEASE, (_event, stageId: string) =>
      rt.attachmentStaging.release(String(stageId ?? '')),
    );
}
