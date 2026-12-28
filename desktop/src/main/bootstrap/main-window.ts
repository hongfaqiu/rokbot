import { app, BrowserWindow, globalShortcut, Menu, nativeTheme, powerMonitor, protocol, screen, session, shell } from 'electron';
import path from 'node:path';
import type { DesktopMenuCommand } from '../../shared/desktop-bridge.js';
import { IPC } from '../../shared/ipc-channels.js';
import { rewritePluginSetCookieHeader, sanitizeDownloadFilename } from '../plugin-session.js';
import { buildVncFallbackStyleInjectionCode, buildVncSubframeInjectionCode, isVncViewerFrameUrl, loadVncEmbedBridgeAssets } from '../vnc-bridge.js';
import { buildDockMenuTemplate, createTrayController, installApplicationMenu, resolveIconAsset } from '../tray-menu.js';
import { UPDATE_CHECK_INTERVAL_MS } from '../updater.js';
import { buildFramelessChromeOptions } from '../window-state.js';
import type { DesktopMainRuntime } from './runtime.js';
import { isHeadlessSmoke, desktopPlatform } from './helpers.js';

export async function createAndWireMainWindow(rt: DesktopMainRuntime): Promise<void> {
  const chromeOpts = buildFramelessChromeOptions(desktopPlatform(), nativeTheme.shouldUseDarkColors);

  rt.mainWindow = new BrowserWindow({
      x: rt.bounds.x,
      y: rt.bounds.y,
      width: rt.bounds.width,
      height: rt.bounds.height,
      minWidth: 520,
      minHeight: 480,
      show: false,
      title: 'RokBot',
      icon: rt.windowIcon.isEmpty() ? undefined : rt.windowIcon,
      ...chromeOpts,
      webPreferences: {
        preload: rt.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: true,
        spellcheck: rt.runtimeSettingsStore.get().spellCheckEnabled,
      },
    });

  rt.mainWindow.webContents.on('will-attach-webview', (event, webPreferences, params) => {
      if (params.partition !== 'persist:rokbot-shared-browser') {
        event.preventDefault();
        return;
      }
      const rawSrc = String(params.src ?? 'about:blank').trim();
      if (rawSrc !== 'about:blank' && rawSrc !== '') {
        try {
          const parsed = new URL(rawSrc);
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            event.preventDefault();
            return;
          }
        } catch {
          event.preventDefault();
          return;
        }
      }
      delete webPreferences.preload;
      webPreferences.nodeIntegration = false;
      webPreferences.contextIsolation = true;
      webPreferences.sandbox = true;
    });

  rt.mainWindow.webContents.session.setSpellCheckerEnabled(rt.runtimeSettingsStore.get().spellCheckEnabled);

  rt.mainWindow.webContents.session.webRequest.onHeadersReceived((details, callback) => {
      const responseHeaders = details.responseHeaders;
      const isVnc = details.url.includes('/vnc/');
      const isPluginUi =
        details.url.includes('/plugins/') ||
        details.url.includes('/plugin-ui/') ||
        details.url.includes('/local/plugins/');
      const isLocalAgy = rt.isLocalAgyUrl(details.url);
      if (!responseHeaders || (!isVnc && !isPluginUi && !isLocalAgy)) {
        callback({ responseHeaders });
        return;
      }
      const vncAuth = isVnc ? rt.hostBridge.getVncRequestAuthHeaders(details.url) : null;
      const pluginAuth = !vncAuth && isPluginUi ? rt.hostBridge.getPluginUiRequestAuthHeaders(details.url) : null;
      if (!vncAuth && !pluginAuth && !isLocalAgy) {
        callback({ responseHeaders });
        return;
      }
      const filtered: Record<string, string[]> = {};
      for (const [k, v] of Object.entries(responseHeaders)) {
        const lower = k.toLowerCase();
        if (lower === 'x-frame-options') continue;
        if (lower === 'content-security-policy' && Array.isArray(v)) {
          filtered[k] = v
            .map((policy) =>
              policy
                .split(';')
                .map((dir) => dir.trim())
                .filter((dir) => dir && !/^frame-ancestors\b/i.test(dir))
                .join('; '),
            )
            .filter(Boolean);
          continue;
        }
        if (lower === 'set-cookie' && Array.isArray(v)) {
          if (vncAuth) {
            const isHttps = details.url.startsWith('https://');
            filtered[k] = v.map((cookie) => {
              if (!/rokbot_vnc_/i.test(cookie)) return cookie;
              const stripped = cookie.replace(/;\s*SameSite=[^;]*/gi, '');
              if (isHttps) {
                const withSameSite = `${stripped}; SameSite=None`;
                return /;\s*Secure\b/i.test(withSameSite) ? withSameSite : `${withSameSite}; Secure`;
              }
              return stripped.replace(/;\s*Secure\b/gi, '');
            });
          } else {
            rt.pluginCookieJar.captureSetCookieHeaders(details.url, v);
            filtered[k] = v.map((cookie) => rewritePluginSetCookieHeader(cookie, details.url));
          }
          continue;
        }
        filtered[k] = v;
      }
      callback({ responseHeaders: filtered });
    });

  rt.mainWindow.webContents.session.webRequest.onBeforeSendHeaders(
      { urls: ['ws://*/*', 'wss://*/*', 'http://*/*', 'https://*/*'] },
      (details, callback) => {
        const maybeVoice = details.url.includes('/local/voice/');
        const maybeVnc = details.url.includes('/vnc/');
        const maybePluginUi =
          details.url.includes('/plugins/') ||
          details.url.includes('/plugin-ui/') ||
          details.url.includes('/local/plugins/');
        const isLocalAgy = rt.isLocalAgyUrl(details.url);
        if (!maybeVoice && !maybeVnc && !maybePluginUi && !isLocalAgy) {
          callback({ requestHeaders: details.requestHeaders });
          return;
        }
        try {
          const parsed = new URL(details.url);
          if (parsed.pathname.includes('/local/voice/')) {
            const requestHeaders = { ...details.requestHeaders };
            const httpProto =
              parsed.protocol === 'wss:' ? 'https:' : parsed.protocol === 'ws:' ? 'http:' : parsed.protocol;
            const targetOrigin = `${httpProto}//${parsed.host}`;
            let replacedOrigin = false;
            for (const key of Object.keys(requestHeaders)) {
              if (key.toLowerCase() === 'origin') {
                requestHeaders[key] = targetOrigin;
                replacedOrigin = true;
              }
            }
            if (!replacedOrigin) {
              requestHeaders.Origin = targetOrigin;
            }
            callback({ requestHeaders });
            return;
          }
          if (parsed.pathname.startsWith('/vnc/')) {
            const vncAuth = rt.hostBridge.getVncRequestAuthHeaders(details.url);
            if (vncAuth) {
              const requestHeaders = { ...details.requestHeaders };
              if (vncAuth.cookie) {
                const existingKey = Object.keys(requestHeaders).find((k) => k.toLowerCase() === 'cookie');
                const existingVal = existingKey ? requestHeaders[existingKey] : '';
                if (!existingVal || !/rokbot_vnc_/i.test(existingVal)) {
                  requestHeaders[existingKey ?? 'Cookie'] = existingVal
                    ? `${existingVal}; ${vncAuth.cookie}`
                    : vncAuth.cookie;
                }
              }
              if (vncAuth.hasTicket) {
                for (const key of Object.keys(requestHeaders)) {
                  if (key.toLowerCase() === 'authorization') {
                    delete requestHeaders[key];
                  }
                }
              } else if (vncAuth.authorization) {
                const hasAuth = Object.keys(requestHeaders).some((k) => k.toLowerCase() === 'authorization');
                if (!hasAuth) {
                  requestHeaders.Authorization = vncAuth.authorization;
                }
              }
              const isWs = parsed.protocol === 'ws:' || parsed.protocol === 'wss:';
              const isLoopback =
                parsed.hostname === '127.0.0.1' ||
                parsed.hostname === 'localhost' ||
                parsed.hostname === '[::1]';
              const httpProto =
                parsed.protocol === 'wss:' ? 'https:' : parsed.protocol === 'ws:' ? 'http:' : parsed.protocol;
              const targetOrigin = `${httpProto}//${parsed.host}`;
              for (const key of Object.keys(requestHeaders)) {
                if (key.toLowerCase() === 'origin') {
                  if (isWs && isLoopback) {
                    delete requestHeaders[key];
                  } else {
                    requestHeaders[key] = targetOrigin;
                  }
                }
              }
              callback({ requestHeaders });
              return;
            }
          }
          if (isLocalAgy) {
            const requestHeaders = { ...details.requestHeaders };
            const cookieKey = Object.keys(requestHeaders).find((k) => k.toLowerCase() === 'cookie');
            const mergedCookie = rt.pluginCookieJar.buildMergedCookieHeader(
              details.url,
              cookieKey ? requestHeaders[cookieKey] : undefined,
            );
            if (mergedCookie) {
              requestHeaders[cookieKey ?? 'Cookie'] = mergedCookie;
            }
            const isWs = parsed.protocol === 'ws:' || parsed.protocol === 'wss:';
            if (isWs) {
              for (const key of Object.keys(requestHeaders)) {
                if (key.toLowerCase() === 'origin') {
                  delete requestHeaders[key];
                }
              }
            }
            callback({ requestHeaders });
            return;
          }
          if (maybePluginUi) {
            const pluginAuth = rt.hostBridge.getPluginUiRequestAuthHeaders(details.url);
            if (pluginAuth) {
              const requestHeaders = { ...details.requestHeaders };
              const cookieKey = Object.keys(requestHeaders).find((k) => k.toLowerCase() === 'cookie');
              const mergedCookie = rt.pluginCookieJar.buildMergedCookieHeader(
                details.url,
                cookieKey ? requestHeaders[cookieKey] : undefined,
              );
              if (mergedCookie) {
                requestHeaders[cookieKey ?? 'Cookie'] = mergedCookie;
              }
              if (pluginAuth.authorization) {
                const hasAuth = Object.keys(requestHeaders).some((k) => k.toLowerCase() === 'authorization');
                if (!hasAuth) {
                  requestHeaders.Authorization = pluginAuth.authorization;
                }
              }
              const isWs = parsed.protocol === 'ws:' || parsed.protocol === 'wss:';
              const isLoopback =
                parsed.hostname === '127.0.0.1' ||
                parsed.hostname === 'localhost' ||
                parsed.hostname === '[::1]';
              const httpProto =
                parsed.protocol === 'wss:' ? 'https:' : parsed.protocol === 'ws:' ? 'http:' : parsed.protocol;
              const targetOrigin = `${httpProto}//${parsed.host}`;
              for (const key of Object.keys(requestHeaders)) {
                if (key.toLowerCase() === 'origin') {
                  if (isWs && isLoopback) {
                    delete requestHeaders[key];
                  } else {
                    requestHeaders[key] = targetOrigin;
                  }
                }
              }
              callback({ requestHeaders });
              return;
            }
          }
        } catch {
          // ignore invalid URL
        }
        callback({ requestHeaders: details.requestHeaders });
      },
    );

  const dlSession = session.defaultSession as typeof session.defaultSession & {
      __rokbotWillDownloadAttached?: boolean;
    };

  if (!dlSession.__rokbotWillDownloadAttached) {
      dlSession.__rokbotWillDownloadAttached = true;
      dlSession.on('will-download', (_event, item) => {
        const downloadId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const suggestedName = sanitizeDownloadFilename(item.getFilename());
        if (!isHeadlessSmoke) {
          try {
            const defaultPath = path.join(app.getPath('downloads'), suggestedName);
            item.setSaveDialogOptions({
              title: rt.currentLanguage.startsWith('zh') ? '保存文件' : 'Save File',
              defaultPath,
            });
          } catch {
            // ignore if downloads path unavailable
          }
        }
        item.once('done', (_doneEvent, state) => {
          if (state === 'completed') {
            const savePath = item.getSavePath();
            const fileName = savePath ? path.basename(savePath) : suggestedName;
            if (savePath) rt.recordDownloadedPath(savePath);
            rt.broadcastToAllRenderers(IPC.FILES_DOWNLOAD_EVENT, {
              id: downloadId,
              state: 'completed',
              fileName,
              ...(savePath ? { savePath } : {}),
              totalBytes: item.getReceivedBytes(),
            });
            if (!isHeadlessSmoke) {
              try {
                rt.toastManager.show({
                  id: `download-${downloadId}`,
                  title: rt.currentLanguage.startsWith('zh') ? '文件下载完成' : 'Download Complete',
                  body:
                    rt.currentLanguage.startsWith('zh')
                      ? `${fileName} — 点击在文件夹中显示`
                      : `${fileName} — Click to show in folder`,
                  appIconPath: resolveIconAsset(rt.assetsDir, 'rokbot-icon-128.png'),
                  onClick: () => {
                    if (savePath) shell.showItemInFolder(savePath);
                  },
                });
              } catch {
                // ignore toast errors
              }
            }
          } else if (state === 'interrupted') {
            rt.broadcastToAllRenderers(IPC.FILES_DOWNLOAD_EVENT, {
              id: downloadId,
              state: 'interrupted',
              fileName: suggestedName,
            });
          }
        });
      });
    }

  rt.mainWindow.webContents.on('did-frame-finish-load', () => {
      if (!rt.mainWindow || rt.mainWindow.isDestroyed()) return;
      const frames = rt.mainWindow.webContents.mainFrame?.framesInSubtree ?? [];
      for (const frame of frames) {
        if (frame === rt.mainWindow.webContents.mainFrame) continue;
        if (!isVncViewerFrameUrl(frame.url)) continue;
        if (!rt.hostBridge.getVncRequestAuthHeaders(frame.url)) continue;
        const bridgeAssets = loadVncEmbedBridgeAssets();
        const code = bridgeAssets
          ? buildVncSubframeInjectionCode(bridgeAssets)
          : buildVncFallbackStyleInjectionCode();
        void frame.executeJavaScript(code).catch(() => undefined);
      }
    });

  nativeTheme.on('updated', () => {
      rt.applyTitleBarOverlayTone(nativeTheme.shouldUseDarkColors ? 'dark' : 'light');
    });

  if (rt.bounds.isMaximized) {
      rt.mainWindow.maximize();
    }

  const persistBounds = () => {
      if (!rt.mainWindow || rt.mainWindow.isDestroyed()) return;
      const isMaximized = rt.mainWindow.isMaximized();
      const b = rt.mainWindow.getNormalBounds();
      void rt.windowStateStore.save({ ...b, isMaximized }).catch(() => {});
    };

  let boundsTimer: ReturnType<typeof setTimeout> | null = null;

  const scheduleBoundsSave = () => {
      if (boundsTimer) clearTimeout(boundsTimer);
      boundsTimer = setTimeout(persistBounds, 250);
    };

  rt.mainWindow.on('resize', scheduleBoundsSave);

  rt.mainWindow.on('move', scheduleBoundsSave);

  rt.attachWindowNavigationAndState(rt.mainWindow);

  let windowInactiveAtMs = 0;

  const clearActiveChatNotificationsOnShowOrFocus = () => {
      if (rt.blurIdleTimer) {
        clearTimeout(rt.blurIdleTimer);
        rt.blurIdleTimer = null;
      }
      const inactiveMs = windowInactiveAtMs > 0 ? Date.now() - windowInactiveAtMs : 0;
      windowInactiveAtMs = 0;
      rt.hostBridge.setForeground(true);
      if (inactiveMs >= 5 * 60_000 || (inactiveMs >= 30_000 && !rt.hostBridge.isEventsStreamHealthy(20_000))) {
        void rt.tailcat
          .ensureHealthyOnWake()
          .then((ok) => {
            if (!ok) {
              void rt.refreshTailcatLinkFromHost({ force: true, minIntervalMs: 15_000 });
            }
          })
          .catch(() => undefined);
      }
      rt.notificationDecider.setWindowFocused(true);
      if (rt.currentViewingAgentId) {
        const tracked = rt.trackedTrayAgents.get(rt.currentViewingAgentId);
        if (tracked) {
          tracked.hasUnread = false;
          tracked.unreadCount = 0;
          if (tracked.name) rt.toastManager.dismissByTitle(tracked.name);
        }
        rt.toastManager.dismissByAgent(rt.currentViewingAgentId);
        const anyOtherUnread = Array.from(rt.trackedTrayAgents.values()).some(
          (a) => !a.isHiddenFromSidebar && (a.hasUnread || (a.unreadCount ?? 0) > 0 || a.pendingApproval),
        );
        if (!anyOtherUnread) {
          rt.trayBadgeCoordinator.clearFromSseNotificationsRead();
        }
        rt.syncTrackedAgentAttention();
      }
      rt.mainWindow?.webContents.send(IPC.WINDOW_FOCUS_CHANGED, true);
    };

  rt.mainWindow.on('focus', clearActiveChatNotificationsOnShowOrFocus);

  rt.mainWindow.on('show', clearActiveChatNotificationsOnShowOrFocus);

  const handleWindowInactive = (startIdleTimer: boolean) => {
      if (windowInactiveAtMs === 0) {
        windowInactiveAtMs = Date.now();
      }
      rt.hostBridge.setForeground(false);
      rt.notificationDecider.setWindowFocused(false);
      rt.mainWindow?.webContents.send(IPC.WINDOW_FOCUS_CHANGED, false);
      if (!startIdleTimer) return;
      // Debounced idle guard: do not trigger update relaunch when switching to Spotlight/Popout/dialogs.
      if (rt.blurIdleTimer) clearTimeout(rt.blurIdleTimer);
      rt.blurIdleTimer = setTimeout(() => {
        rt.blurIdleTimer = null;
        const anyFocused = BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && w.isFocused());
        if (!anyFocused) {
          void rt.updater.onAppIdle().catch(() => undefined);
        }
      }, 1500);
      rt.blurIdleTimer.unref?.();
    };

  rt.mainWindow.on('blur', () => handleWindowInactive(true));

  rt.mainWindow.on('hide', () => handleWindowInactive(false));

  rt.mainWindow.on('minimize', () => handleWindowInactive(false));

  rt.mainWindow.on('close', (event) => {
      persistBounds();
      if (!rt.isQuitting && !isHeadlessSmoke && rt.trayController) {
        event.preventDefault();
        rt.mainWindow?.hide();
      }
    });

  rt.emitMenuCommand = (cmd: DesktopMenuCommand) => {
      if (rt.mainWindow && !rt.mainWindow.isDestroyed()) {
        rt.mainWindow.webContents.send(IPC.NAV_MENU_COMMAND, cmd);
      }
    };

  rt.quitApp = () => {
      rt.isQuitting = true;
      app.quit();
    };

  rt.triggerCuaEmergencyStop = () => {
      void rt.cuaDriver.emergencyStop('shortcut-or-tray').then(() => {
        rt.emitMenuCommand('cua-emergency-stop');
      });
    };

  rt.triggerCheckForUpdates = () => {
      const state = rt.updater.getState();
      if (state.status === 'downloaded') {
        void rt.updater.quitAndInstall();
      } else if (state.available) {
        void rt.updater.installUpdate();
      } else {
        void rt.updater.checkForUpdates();
      }
    };

  if (!isHeadlessSmoke) {
      rt.trayController = createTrayController({
        iconPath: resolveIconAsset(rt.assetsDir, process.platform === 'darwin' ? 'trayTemplate.png' : 'rokbot-icon-64.png'),
        attentionIconPath: process.platform === 'darwin' ? resolveIconAsset(rt.assetsDir, 'trayAttentionTemplate.png') : undefined,
        updatingIconPath: process.platform === 'darwin' ? resolveIconAsset(rt.assetsDir, 'trayUpdatingTemplate.png') : undefined,
        onShowWindow: rt.showAndFocusMainWindow,
        onToggleSpotlight: () => {
          void rt.toggleSpotlight().catch(() => undefined);
        },
        onToggleDesktopMount: () => {
          if (rt.currentDesktopMountState.visible) {
            void rt.hideDesktopMount().catch(() => undefined);
          } else {
            void rt.showDesktopMount().catch(() => undefined);
          }
        },
        onOpenWorkbenchPopout: (tabId, title) => {
          void rt.openWorkbenchPopoutWindow(tabId, { title, alwaysOnTop: true }).catch(() => undefined);
        },
        onCheckForUpdates: rt.triggerCheckForUpdates,
        onMenuCommand: rt.emitMenuCommand,
        onOpenAgent: rt.openAgentInMainWindow,
        onOpenHostAdmin: () => {
          void rt.openHostAdminConsole().catch(() => undefined);
        },
        onCuaEmergencyStop: rt.triggerCuaEmergencyStop,
        onQuit: rt.quitApp,
      });
      if (process.platform === 'darwin' && app.dock?.setMenu) {
        rt.dockMenuSyncedRef = () => {
          const dockSig = `${rt.currentLanguage}\x1f${rt.currentAccountIsAdmin ? '1' : '0'}\x1f${rt.currentAttentionBots.map((b) => `${b.id}:${b.label}`).join('|')}`;
          if (dockSig === rt.lastDockMenuSignature) return;
          rt.lastDockMenuSignature = dockSig;
          app.dock?.setMenu(
            Menu.buildFromTemplate(
              buildDockMenuTemplate({
                onShowWindow: rt.showAndFocusMainWindow,
                onToggleSpotlight: () => {
                  void rt.toggleSpotlight().catch(() => undefined);
                },
                onMenuCommand: rt.emitMenuCommand,
                onOpenAgent: rt.openAgentInMainWindow,
                onOpenHostAdmin: () => {
                  void rt.openHostAdminConsole().catch(() => undefined);
                },
                attentionBots: rt.currentAttentionBots,
                language: rt.currentLanguage,
                isAdmin: rt.currentAccountIsAdmin,
              }),
            ),
          );
        };
        rt.dockMenuSyncedRef();
      }
      void rt.credentialStore.getActiveAccount().then((acc) => {
        rt.currentAccountIsAdmin = acc?.user?.role?.toLowerCase() === 'admin';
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
      }).catch(() => undefined);
      rt.syncTrayStatus();

      try {
        globalShortcut.register('CmdOrCtrl+Shift+.', rt.triggerCuaEmergencyStop);
      } catch {
        // ignore if shortcut already bound by OS
      }
      rt.registerSpotlightShortcut(rt.currentSpotlightShortcut);
      if (rt.runtimeSettingsStore.getDesktopMount().enabled) {
        void rt.showDesktopMount().catch(() => undefined);
      }

      // Start 3600s (1h) periodic update check interval.
      rt.updater.startPeriodicChecks(UPDATE_CHECK_INTERVAL_MS);
    }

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

  const handlePowerWake = () => {
      rt.broadcastToAllRenderers(IPC.POWER_RESUME);
      rt.hostBridge.restartStreams();
      void rt.tailcat
        .ensureHealthyOnWake()
        .then((ok) => {
          if (!ok) {
            void rt.refreshTailcatLinkFromHost({ force: true, minIntervalMs: 15_000 });
          }
        })
        .catch(() => undefined);
      void rt.credentialStore.getActiveAccount().then((acc) => {
        if (acc) {
          rt.cuaRelay.reconnect();
        }
      });
    };

  try {
      powerMonitor.on('resume', handlePowerWake);
      powerMonitor.on('unlock-screen', handlePowerWake);
    } catch {
      // ignore in headless/non-supported test environments
    }

  rt.mainWindow.once('ready-to-show', () => {
      if (!isHeadlessSmoke) {
        rt.mainWindow?.show();
      }
    });

  if (isHeadlessSmoke) {
      rt.mainWindow.webContents.once('did-fail-load', (_e, code, desc) => {
        console.error(`[headless-smoke] did-fail-load (${code}): ${desc}`);
        process.exitCode = 1;
        rt.isQuitting = true;
        app.quit();
      });
      rt.mainWindow.webContents.once('did-finish-load', () => {
        setTimeout(() => {
          void (async () => {
            try {
              if (!rt.mainWindow || rt.mainWindow.isDestroyed()) {
                throw new Error('MainWindow destroyed before smoke check');
              }
              const res = (await rt.mainWindow.webContents.executeJavaScript(`(() => {
                const bridgeOk = Boolean(window.rokbot && window.rokbot.version === 1);
                const rootEl = document.getElementById('root');
                const rootChildren = rootEl ? rootEl.childElementCount : 0;
                const isStub = Boolean(document.getElementById('app') && document.body?.textContent?.includes('RokBot Desktop Shell'));
                return { bridgeOk, rootChildren, isStub, url: window.location.href };
              })()`)) as { bridgeOk: boolean; rootChildren: number; isStub: boolean; url: string };
              if (!res.bridgeOk) {
                throw new Error(`window.rokbot bridge missing or invalid: ${JSON.stringify(res)}`);
              }
              if (res.isStub || res.rootChildren === 0) {
                throw new Error(`Renderer DOM check failed (expected mounted #root): ${JSON.stringify(res)}`);
              }
              console.log(`[headless-smoke] Verified bridge v1 + mounted #root (${res.rootChildren} nodes) at ${res.url}`);
            } catch (err) {
              console.error('[headless-smoke] Verification failed:', err);
              process.exitCode = 1;
            } finally {
              rt.isQuitting = true;
              app.quit();
            }
          })();
        }, 450);
      });
    }

  await rt.mainWindow.loadURL(rt.resolveBaseAppUrl());

  if (!isHeadlessSmoke) {
      void rt.stablePluginProxy.start().catch(() => undefined);
      void rt.credentialStore.getActiveAccount().then((acc) => {
        if (acc) {
          void rt.cuaRelay.registerNow().catch(() => undefined);
          rt.cuaRelay.start();
          void rt.agyRemoteService.start().catch(() => undefined);
          void rt.workbenchRemoteServiceRef?.start().catch(() => undefined);
        }
      });
    }

  app.on('activate', () => {
      rt.showAndFocusMainWindow();
    });

  app.on('before-quit', () => {
      rt.isQuitting = true;
      rt.clearWinFocusTimers();
      if (rt.blurIdleTimer) {
        clearTimeout(rt.blurIdleTimer);
        rt.blurIdleTimer = null;
      }
      rt.updater.stopPeriodicChecks();
      rt.cuaIndicatorVisibility.dispose();
      rt.cuaRelay.stop();
      void rt.agyRemoteService.stop();
      void rt.workbenchRemoteServiceRef?.stop().catch(() => undefined);
      void rt.stablePluginProxy.stop();
      rt.hostBridge.stopAllStreams();
      rt.hostBridge.disposeVoiceProxy();
      rt.attachmentStaging.resetForAccountSwitch();
      void rt.pluginHost.closeAll();
      rt.toastManager.destroy();
      void rt.tailcat.stop();
    });

  app.on('will-quit', () => {
      globalShortcut.unregisterAll();
    });

  app.on('window-all-closed', () => {
      if (isHeadlessSmoke || process.platform !== 'darwin' || !rt.trayController) {
        app.quit();
      }
    });
}
