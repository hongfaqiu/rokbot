import { app, BrowserWindow, desktopCapturer, nativeTheme, screen, session, shell } from 'electron';
import path from 'node:path';
import type { DesktopAppCommand, DesktopSwipeDirection } from '../../shared/desktop-bridge.js';
import { IPC } from '../../shared/ipc-channels.js';
import { parseMediaSourceWindowId, resolveDefaultMacCuaHelperPath, ScreenPickController } from '../screen-pick.js';
import { resolveSpotlightAutoPick, type SpotlightOpenTrigger } from '../desktop-settings.js';
import { isAllowedSubframeNavigation } from '../ipc-security.js';
import { buildPopoutWindowOptions, buildRendererAppUrl, buildSpotlightWindowOptions, computeSpotlightBounds, enforceAuxiliaryWindowSkipTaskbar, getSurfaceBackgroundColor, resolveFloatingOverlayWindowType } from '../window-state.js';
import type { DesktopMainRuntime } from './runtime.js';
import { isHeadlessSmoke, desktopPlatform, isAllowedExternalUrl, getActiveDisplayWorkArea } from './helpers.js';

export function initPopoutAndSpotlightWindows(rt: DesktopMainRuntime): void {
  rt.attachWindowNavigationAndState = (win: BrowserWindow) => {
      win.on('maximize', () => rt.pushWindowState(win));
      win.on('unmaximize', () => rt.pushWindowState(win));
      win.on('enter-full-screen', () => rt.pushWindowState(win));
      win.on('leave-full-screen', () => rt.pushWindowState(win));
      win.on('focus', () => rt.pushWindowState(win));
      win.on('blur', () => rt.pushWindowState(win));

      // macOS 3-finger horizontal trackpad swipe navigation (renderer-owned)
      win.on('swipe', (_event, direction) => {
        if (win.isDestroyed()) return;
        const dir = direction as DesktopSwipeDirection;
        win.webContents.send(IPC.NAV_SWIPE, dir);
      });

      // Windows/Linux mouse back/forward buttons (renderer-owned)
      win.on('app-command', (_event, cmd) => {
        if (win.isDestroyed()) return;
        if (cmd === 'browser-backward' || cmd === 'browser-forward') {
          win.webContents.send(IPC.NAV_APP_COMMAND, cmd as DesktopAppCommand);
        }
      });

      win.webContents.on('will-navigate', (event, url) => {
        if (rt.isAllowedMainAppNavigation(url)) return;
        event.preventDefault();
        if (isAllowedExternalUrl(url)) {
          void shell.openExternal(url);
        }
      });

      win.webContents.on('will-frame-navigate', (details) => {
        if (details.isMainFrame) {
          if (!rt.isAllowedMainAppNavigation(details.url)) {
            details.preventDefault();
            if (isAllowedExternalUrl(details.url)) {
              void shell.openExternal(details.url);
            }
          }
          return;
        }
        if (!isAllowedSubframeNavigation(details.url)) {
          details.preventDefault();
        }
      });

      win.webContents.setWindowOpenHandler(({ url, frameName, disposition }) => {
        let parsed: URL | null = null;
        try {
          parsed = new URL(url);
          const canvasMatch = /^\/canvas\/app\/([^/?#]+)/i.exec(parsed.pathname);
          if (canvasMatch?.[1]) {
            const canvasWin = new BrowserWindow({
              width: 960,
              height: 720,
              title: `RokBot Canvas — ${decodeURIComponent(canvasMatch[1])}`,
              icon: rt.windowIcon.isEmpty() ? undefined : rt.windowIcon,
              backgroundColor: getSurfaceBackgroundColor(nativeTheme.shouldUseDarkColors),
              webPreferences: {
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: true,
              },
            });
            const canvasTheme = nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
            void canvasWin.loadURL(
              `rokbot-canvas://app/${encodeURIComponent(canvasMatch[1])}/frame?theme=${canvasTheme}`,
            );
            return { action: 'deny' };
          }
        } catch {
          // ignore URL parse errors and fall through
        }
        if (url.startsWith('rokbot-host://')) {
          win.webContents.downloadURL(url);
          return { action: 'deny' };
        }
        if (url.startsWith('blob:') && isAllowedSubframeNavigation(url)) {
          win.webContents.downloadURL(url);
          return { action: 'deny' };
        }
        if ((disposition as string) === 'save-to-disk' && isAllowedExternalUrl(url)) {
          win.webContents.downloadURL(url);
          return { action: 'deny' };
        }
        if (
          parsed &&
          isAllowedExternalUrl(url) &&
          (rt.hostBridge.getPluginUiRequestAuthHeaders(url) || rt.isLocalAgyUrl(url)) &&
          (parsed.pathname.includes('/__agy_brain/') || parsed.searchParams.has('download'))
        ) {
          win.webContents.downloadURL(url);
          return { action: 'deny' };
        }
        if (frameName === 'rokbot-oauth' && isAllowedExternalUrl(url)) {
          return {
            action: 'allow',
            overrideBrowserWindowOptions: {
              width: 560,
              height: 720,
              autoHideMenuBar: true,
              webPreferences: {
                nodeIntegration: false,
                contextIsolation: true,
                sandbox: true,
                partition: 'ephemeral-oauth',
              },
            },
          };
        }
        if (isAllowedExternalUrl(url)) {
          void shell.openExternal(url);
        }
        return { action: 'deny' };
      });
    };

  rt.openPopoutWindow = async (agentId: string): Promise<boolean> => {
      const cleanId = agentId.trim();
      if (!cleanId) return false;

      const existing = rt.popoutWindows.get(cleanId);
      if (existing && !existing.isDestroyed()) {
        if (existing.isMinimized()) existing.restore();
        existing.show();
        existing.focus();
        return true;
      }

      const opts = buildPopoutWindowOptions(
        desktopPlatform(),
        nativeTheme.shouldUseDarkColors,
        getActiveDisplayWorkArea(),
      );

      const popout = new BrowserWindow({
        ...opts,
        title: `RokBot — ${cleanId}`,
        icon: rt.windowIcon.isEmpty() ? undefined : rt.windowIcon,
        webPreferences: {
          preload: rt.preloadPath,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          spellcheck: rt.runtimeSettingsStore.get().spellCheckEnabled,
        },
      });

      rt.popoutWindows.set(cleanId, popout);
      popout.webContents.session.setSpellCheckerEnabled(rt.runtimeSettingsStore.get().spellCheckEnabled);
      rt.attachWindowNavigationAndState(popout);

      popout.once('ready-to-show', () => {
        if (!popout.isDestroyed() && !isHeadlessSmoke) {
          popout.show();
          popout.focus();
        }
      });

      popout.on('closed', () => {
        rt.popoutWindows.delete(cleanId);
      });

      const url = buildRendererAppUrl(rt.resolveBaseAppUrl(), { popout: '1', agentId: cleanId });
      void popout.loadURL(url).catch(() => undefined);
      return true;
    };

  rt.applyWindowAlwaysOnTop = (win: BrowserWindow, onTop: boolean): void => {
      if (process.platform === 'darwin') {
        win.setAlwaysOnTop(onTop, onTop ? 'floating' : 'normal');
        win.setVisibleOnAllWorkspaces(onTop, { visibleOnFullScreen: onTop });
      } else {
        win.setAlwaysOnTop(onTop);
      }
    };

  rt.openWorkbenchPopoutWindow = async (
      tabId: string,
      opts?: { title?: string; alwaysOnTop?: boolean; machineId?: string },
    ): Promise<boolean> => {
      const cleanTabId = String(tabId || '').trim().slice(0, 80);
      if (!cleanTabId) return false;
      const desiredTitle =
        typeof opts?.title === 'string' && opts.title.trim()
          ? opts.title.trim().slice(0, 80)
          : cleanTabId === 'coding-workbench'
            ? '编码工作台'
            : cleanTabId === 'agy-remote'
              ? 'Antigravity 远程'
              : cleanTabId;

      const existing = rt.workbenchPopoutWindows.get(cleanTabId);
      if (existing && !existing.win.isDestroyed()) {
        if (typeof opts?.alwaysOnTop === 'boolean') {
          rt.applyWindowAlwaysOnTop(existing.win, opts.alwaysOnTop);
        }
        if (existing.win.isMinimized()) existing.win.restore();
        existing.win.show();
        existing.win.focus();
        return true;
      }

      const baseOpts = buildPopoutWindowOptions(
        desktopPlatform(),
        nativeTheme.shouldUseDarkColors,
        getActiveDisplayWorkArea(),
      );
      const shouldPin = opts?.alwaysOnTop !== false;
      const win = new BrowserWindow({
        ...baseOpts,
        width: 1080,
        height: 740,
        minWidth: 520,
        minHeight: 400,
        title: `RokBot — ${desiredTitle}`,
        icon: rt.windowIcon.isEmpty() ? undefined : rt.windowIcon,
        webPreferences: {
          preload: rt.preloadPath,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          spellcheck: rt.runtimeSettingsStore.get().spellCheckEnabled,
        },
      });
      if (shouldPin) {
        rt.applyWindowAlwaysOnTop(win, true);
      }
      rt.workbenchPopoutWindows.set(cleanTabId, { win, title: desiredTitle });
      win.webContents.session.setSpellCheckerEnabled(rt.runtimeSettingsStore.get().spellCheckEnabled);
      rt.attachWindowNavigationAndState(win);

      win.once('ready-to-show', () => {
        if (!win.isDestroyed() && !isHeadlessSmoke) {
          win.show();
          win.focus();
        }
      });
      win.on('closed', () => {
        rt.workbenchPopoutWindows.delete(cleanTabId);
      });

      const url = buildRendererAppUrl(rt.resolveBaseAppUrl(), {
        workbenchPopout: '1',
        tabId: cleanTabId,
        title: desiredTitle,
        ...(opts?.machineId ? { machineId: String(opts.machineId) } : {}),
      });
      await win.loadURL(url);
      return true;
    };

  const ensureSpotlightWindow = async (): Promise<BrowserWindow> => {
      if (rt.spotlightWindow && !rt.spotlightWindow.isDestroyed()) {
        return rt.spotlightWindow;
      }

      const opts = buildSpotlightWindowOptions(nativeTheme.shouldUseDarkColors, getActiveDisplayWorkArea());
      const win = new BrowserWindow({
        ...opts,
        width: rt.spotlightWidth,
        height: rt.spotlightHeight,
        ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
        title: 'RokBot Spotlight',
        icon: rt.windowIcon.isEmpty() ? undefined : rt.windowIcon,
        webPreferences: {
          preload: rt.preloadPath,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          spellcheck: rt.runtimeSettingsStore.get().spellCheckEnabled,
        },
      });

      if (process.platform === 'darwin') {
        win.setAlwaysOnTop(true, 'pop-up-menu', 2);
        win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      }
      win.setIgnoreMouseEvents(true, { forward: true });

      rt.spotlightWindow = win;
      rt.attachWindowNavigationAndState(win);

      win.on('show', () => {
        enforceAuxiliaryWindowSkipTaskbar(win);
        rt.suspendDesktopMountForSpotlight();
      });

      win.on('hide', () => {
        rt.restoreDesktopMountAfterSpotlight();
      });

      win.on('close', (event) => {
        if (!rt.isQuitting) {
          event.preventDefault();
          rt.spotlightDragSession = null;
          rt.screenPickController.stop();
          win.hide();
        }
      });

      win.on('closed', () => {
        if (rt.spotlightWindow === win) {
          rt.spotlightWindow = null;
          rt.spotlightDragSession = null;
          rt.screenPickController.stop();
          rt.restoreDesktopMountAfterSpotlight();
        }
      });

      const url = buildRendererAppUrl(rt.resolveBaseAppUrl(), { spotlight: '1' });
      await win.loadURL(url);
      return win;
    };

  const broadcastScreenPickState = (state: import('../../shared/desktop-bridge.js').ScreenPickOverlayState) => {
      for (const overlay of rt.screenPickOverlays.values()) {
        if (!overlay.isDestroyed()) {
          overlay.webContents.send(IPC.SCREEN_PICK_STATE_CHANGED, state);
        }
      }
      if (rt.spotlightWindow && !rt.spotlightWindow.isDestroyed()) {
        rt.spotlightWindow.webContents.send(IPC.SCREEN_PICK_STATE_CHANGED, state);
      }
      if (rt.mainWindow && !rt.mainWindow.isDestroyed()) {
        rt.mainWindow.webContents.send(IPC.SCREEN_PICK_STATE_CHANGED, state);
      }
    };

  const ensureScreenPickOverlays = async (
      displaysList: Array<{ id: string; bounds: { x: number; y: number; width: number; height: number }; scaleFactor: number }>,
    ) => {
      const activeIds = new Set(displaysList.map((d) => d.id));
      for (const [id, win] of rt.screenPickOverlays.entries()) {
        if (!activeIds.has(id) || win.isDestroyed()) {
          if (!win.isDestroyed()) win.destroy();
          rt.screenPickOverlays.delete(id);
        }
      }
      for (const d of displaysList) {
        let win = rt.screenPickOverlays.get(d.id);
        if (!win || win.isDestroyed()) {
          const overlayWindowType = resolveFloatingOverlayWindowType(process.platform);
          win = new BrowserWindow({
            x: d.bounds.x,
            y: d.bounds.y,
            width: d.bounds.width,
            height: d.bounds.height,
            frame: false,
            transparent: true,
            backgroundColor: '#00000000',
            hasShadow: false,
            resizable: false,
            movable: false,
            minimizable: false,
            maximizable: false,
            fullscreenable: false,
            skipTaskbar: true,
            focusable: true,
            acceptFirstMouse: true,
            show: false,
            ...(overlayWindowType ? { type: overlayWindowType } : {}),
            webPreferences: {
              preload: rt.preloadPath,
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: true,
            },
          });
          rt.attachAuxiliarySkipTaskbarGuards(win);
          if (process.platform === 'darwin') {
            win.setAlwaysOnTop(true, 'pop-up-menu', 1);
            win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
          } else {
            win.setAlwaysOnTop(true, 'screen-saver');
          }
          win.setIgnoreMouseEvents(false);
          rt.screenPickOverlays.set(d.id, win);
          win.on('closed', () => {
            if (rt.screenPickOverlays.get(d.id) === win) {
              rt.screenPickOverlays.delete(d.id);
            }
          });
          const overlayUrl = buildRendererAppUrl(rt.resolveBaseAppUrl(), {
            screenPickOverlay: '1',
            displayId: d.id,
          });
          await win.loadURL(overlayUrl);
        } else {
          win.setBounds(d.bounds);
        }
        if (!win.isDestroyed()) {
          if (typeof win.showInactive === 'function') win.showInactive();
          else win.show();
        }
      }
      try {
        const pt = screen.getCursorScreenPoint();
        const nearest = screen.getDisplayNearestPoint(pt);
        const focusedOverlay = rt.screenPickOverlays.get(String(nearest.id));
        if (focusedOverlay && !focusedOverlay.isDestroyed()) {
          focusedOverlay.focus();
        }
      } catch {
        // ignore focus lookup errors
      }
      if (!rt.spotlightHiddenForScreenPick && rt.spotlightWindow && !rt.spotlightWindow.isDestroyed() && rt.spotlightWindow.isVisible()) {
        if (process.platform === 'darwin') {
          rt.spotlightWindow.setAlwaysOnTop(true, 'pop-up-menu', 2);
        }
        rt.spotlightWindow.moveTop?.();
      }
    };

  const hideScreenPickOverlays = () => {
      for (const win of rt.screenPickOverlays.values()) {
        if (!win.isDestroyed()) {
          win.hide();
        }
      }
    };

  const collectScreenPickExcludedWindowIds = (): number[] => {
      const candidates: Array<BrowserWindow | null | undefined> = [
        ...rt.screenPickOverlays.values(),
        rt.spotlightWindow,
        rt.desktopMountWindow,
        rt.floatingApprovalWindow,
        rt.cuaIndicatorWindow,
        rt.callBarWindow,
        rt.teachBarWindow,
        rt.teachAnnotateWindow,
      ];
      const ids: number[] = [];
      for (const win of candidates) {
        if (!win || win.isDestroyed()) continue;
        try {
          const wid = parseMediaSourceWindowId(win.getMediaSourceId?.());
          if (wid !== null) ids.push(wid);
        } catch {
          // ignore window lookup failures
        }
      }
      return ids;
    };

  rt.screenPickController = new ScreenPickController({
      platform: desktopPlatform(),
      getExcludeWindowIds: collectScreenPickExcludedWindowIds,
      helperPath: resolveDefaultMacCuaHelperPath(path.resolve(__dirname, '../..')),
      getDisplays: () =>
        screen.getAllDisplays().map((d) => ({
          id: String(d.id),
          bounds: { x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height },
          scaleFactor: d.scaleFactor || 1,
        })),
      getDisplayNearestPoint: (pt) => {
        const d = screen.getDisplayNearestPoint({ x: Math.round(pt.x), y: Math.round(pt.y) });
        return {
          id: String(d.id),
          bounds: { x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height },
          scaleFactor: d.scaleFactor || 1,
        };
      },
      ensureOverlays: ensureScreenPickOverlays,
      hideOverlays: hideScreenPickOverlays,
      broadcastState: broadcastScreenPickState,
      emitPicked: (item, mode, replaces) => {
        const payload = { item, mode, replaces };
        if (rt.spotlightWindow && !rt.spotlightWindow.isDestroyed()) {
          rt.spotlightWindow.webContents.send(IPC.SCREEN_PICK_PICKED, payload);
        }
        if (mode !== 'add') {
          rt.screenPickController.stop();
          rt.spotlightHiddenForScreenPick = false;
          rt.spotlightShouldRestoreOnPickCancel = false;
          if (rt.spotlightWindow && !rt.spotlightWindow.isDestroyed()) {
            rt.positionAndShowSpotlight(rt.spotlightWindow);
          }
        }
      },
      emitUnpicked: (pickId) => {
        if (rt.spotlightWindow && !rt.spotlightWindow.isDestroyed()) {
          rt.spotlightWindow.webContents.send(IPC.SCREEN_PICK_UNPICKED, pickId);
        }
      },
      emitVoicePicked: (item) => {
        if (rt.mainWindow && !rt.mainWindow.isDestroyed()) {
          rt.mainWindow.webContents.send(IPC.SCREEN_PICK_VOICE_PICKED, item);
        }
        if (rt.spotlightWindow && !rt.spotlightWindow.isDestroyed()) {
          rt.spotlightWindow.webContents.send(IPC.SCREEN_PICK_VOICE_PICKED, item);
        }
        for (const popout of rt.popoutWindows.values()) {
          if (!popout.isDestroyed()) {
            popout.webContents.send(IPC.SCREEN_PICK_VOICE_PICKED, item);
          }
        }
      },
      listWindowsFallback: async () => {
        try {
          const res = await rt.cuaDriver.executeCommand('cua_list_windows', {}, { skipPermissionCheck: true, silent: true });
          const list = Array.isArray(res.windows) ? res.windows : [];
          return list.map((w: Record<string, unknown>) => ({
            appName: String(w.appName ?? ''),
            title: String(w.title ?? ''),
            bounds: (w.bounds as { x: number; y: number; width: number; height: number }) ?? { x: 0, y: 0, width: 0, height: 0 },
            ...(typeof w.pid === 'number' ? { pid: w.pid } : {}),
          }));
        } catch {
          return [];
        }
      },
      captureDisplayFallback: async (display, localRect) => {
        const hiddenOverlays: BrowserWindow[] = [];
        try {
          for (const ov of rt.screenPickOverlays.values()) {
            if (!ov.isDestroyed() && ov.isVisible()) {
              ov.hide();
              hiddenOverlays.push(ov);
            }
          }
          if (hiddenOverlays.length > 0) {
            await new Promise((r) => setTimeout(r, 40));
          }
          const sources = await desktopCapturer.getSources({
            types: ['screen'],
            thumbnailSize: {
              width: Math.max(1, Math.round(display.bounds.width * display.scaleFactor)),
              height: Math.max(1, Math.round(display.bounds.height * display.scaleFactor)),
            },
          });
          const src = sources.find((s) => s.display_id === display.id) ?? sources[0];
          if (!src || src.thumbnail.isEmpty()) return null;
          const size = src.thumbnail.getSize();
          const sx = size.width / Math.max(1, display.bounds.width);
          const sy = size.height / Math.max(1, display.bounds.height);
          const cropped = src.thumbnail.crop({
            x: Math.max(0, Math.round(localRect.x * sx)),
            y: Math.max(0, Math.round(localRect.y * sy)),
            width: Math.max(1, Math.min(size.width, Math.round(localRect.width * sx))),
            height: Math.max(1, Math.min(size.height, Math.round(localRect.height * sy))),
          });
          const png = cropped.toPNG();
          const cs = cropped.getSize();
          return {
            base64: png.toString('base64'),
            mimeType: 'image/png',
            width: cs.width,
            height: cs.height,
            filename: `screen-pick-${Date.now()}-${cs.width}x${cs.height}.png`,
          };
        } catch {
          return null;
        } finally {
          if (hiddenOverlays.length > 0 && rt.screenPickController.isActive()) {
            for (const ov of hiddenOverlays) {
              if (!ov.isDestroyed()) {
                if (typeof ov.showInactive === 'function') ov.showInactive();
                else ov.show();
              }
            }
          }
        }
      },
    });

  rt.positionAndShowSpotlight = (win: BrowserWindow) => {
      const cursorFollow = rt.runtimeSettingsStore.getSpotlightCursorFollow();
      if (cursorFollow) {
        const pt = screen.getCursorScreenPoint();
        const area = screen.getDisplayNearestPoint(pt).workArea;
        const computed = computeSpotlightBounds(area, { cursorFollow: true, cursor: pt });
        const maxX = area.x + Math.max(8, area.width - rt.spotlightWidth - 8);
        const maxY = area.y + Math.max(8, area.height - rt.spotlightHeight - 8);
        const x = Math.max(area.x + 8, Math.min(maxX, Math.round(pt.x - rt.spotlightWidth / 2)));
        const y = Math.max(area.y + 8, Math.min(maxY, Math.round(pt.y - 12)));
        win.setBounds({
          x: Number.isFinite(x) ? x : computed.x,
          y: Number.isFinite(y) ? y : computed.y,
          width: rt.spotlightWidth,
          height: rt.spotlightHeight,
        });
      } else {
        const area = getActiveDisplayWorkArea();
        const x = Math.round(area.x + (area.width - rt.spotlightWidth) / 2);
        const y = Math.round(area.y + Math.max(48, area.height - rt.spotlightHeight - 64));
        win.setBounds({ x, y, width: rt.spotlightWidth, height: rt.spotlightHeight });
      }
      rt.suspendDesktopMountForSpotlight();
      win.show();
      win.focus();
    };

  rt.openSpotlight = async (opts?: {
      agentId?: string;
      startPick?: boolean;
      trigger?: SpotlightOpenTrigger;
    }): Promise<boolean> => {
      rt.spotlightDragSession = null;
      rt.suspendDesktopMountForSpotlight();
      const win = await ensureSpotlightWindow();
      if (opts?.agentId?.trim()) {
        win.webContents.send(IPC.SPOTLIGHT_FOCUS_AGENT, opts.agentId.trim());
      }
      const shouldStartPick = resolveSpotlightAutoPick(
        opts?.trigger,
        {
          autoPickOnShortcut: rt.runtimeSettingsStore.getSpotlightAutoPickOnShortcut(),
          autoPickOnFloatingButton: rt.runtimeSettingsStore.getSpotlightAutoPickOnFloatingButton(),
        },
        opts?.startPick,
      );
      if (shouldStartPick) {
        if (win.isVisible()) win.hide();
        rt.spotlightHiddenForScreenPick = true;
        rt.spotlightShouldRestoreOnPickCancel = false;
        const voiceLive = rt.currentCallBarState.visible && rt.currentCallBarState.phase === 'live';
        await rt.screenPickController.start({ voiceActive: voiceLive });
        return true;
      }
      rt.spotlightHiddenForScreenPick = false;
      rt.spotlightShouldRestoreOnPickCancel = false;
      rt.positionAndShowSpotlight(win);
      return true;
    };

  rt.toggleSpotlight = async (): Promise<boolean> => {
      rt.spotlightDragSession = null;
      if (rt.screenPickController.getState().active) {
        rt.finishScreenPickWithOptionalRestore();
        return false;
      }
      if (rt.spotlightWindow && !rt.spotlightWindow.isDestroyed() && rt.spotlightWindow.isVisible()) {
        rt.screenPickController.stop();
        rt.spotlightWindow.hide();
        return false;
      }
      return rt.openSpotlight({ trigger: 'shortcut' });
    };

  rt.ensureFloatingApprovalWindow = async (): Promise<BrowserWindow> => {
      if (rt.floatingApprovalWindow && !rt.floatingApprovalWindow.isDestroyed()) {
        return rt.floatingApprovalWindow;
      }
      const area = getActiveDisplayWorkArea();
      const width = 420;
      const height = 276;
      const overlayWindowType = resolveFloatingOverlayWindowType(process.platform);
      const win = new BrowserWindow({
        x: Math.round(area.x + area.width - width - 20),
        y: Math.round(area.y + 20),
        width,
        height,
        frame: false,
        transparent: true,
        alwaysOnTop: true,
        resizable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        hasShadow: false,
        roundedCorners: false,
        acceptFirstMouse: true,
        show: false,
        backgroundColor: '#00000000',
        ...(overlayWindowType ? { type: overlayWindowType } : {}),
        webPreferences: {
          preload: rt.preloadPath,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      rt.attachAuxiliarySkipTaskbarGuards(win);
      if (process.platform === 'darwin') {
        win.setAlwaysOnTop(true, 'pop-up-menu', 3);
        win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      }
      win.setIgnoreMouseEvents(true, { forward: true });
      rt.floatingApprovalWindow = win;
      rt.attachWindowNavigationAndState(win);
      win.on('closed', () => {
        if (rt.floatingApprovalWindow === win) {
          rt.floatingApprovalWindow = null;
        }
      });
      const url = buildRendererAppUrl(rt.resolveBaseAppUrl(), { floatingApproval: '1' });
      await win.loadURL(url);
      return win;
    };
}
