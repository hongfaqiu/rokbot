import { app, BrowserWindow, globalShortcut, nativeImage, screen } from 'electron';
import { IPC } from '../../shared/ipc-channels.js';
import { attachWebContentsContextMenu } from '../context-menu.js';
import { LiveScreenVisionController } from '../live-vision.js';
import { TeachDesktopCaptureController } from '../teach-recorder.js';
import { defaultSpotlightShortcut } from '../screen-pick.js';
import { CALL_BAR_COMPACT_HEIGHT, CALL_BAR_WIDTH, clampCallBarPosition, clampOrbPosition, DESKTOP_MOUNT_COMPACT_SIZE } from '../desktop-mount-geometry.js';
import { buildDesktopMountWindowOptions, buildRendererAppUrl, enforceAuxiliaryWindowSkipTaskbar, resolveFloatingOverlayWindowType } from '../window-state.js';
import type { DesktopMainRuntime } from './runtime.js';
import { getActiveDisplayWorkArea } from './helpers.js';

export function initOverlayAndTeachWindows(rt: DesktopMainRuntime): void {
  rt.broadcastFloatingApprovalState = () => {
      const payload = { ...rt.currentFloatingApprovalState };
      if (rt.floatingApprovalWindow && !rt.floatingApprovalWindow.isDestroyed()) {
        rt.floatingApprovalWindow.webContents.send(IPC.FLOATING_APPROVAL_STATE_CHANGED, payload);
      }
      if (rt.mainWindow && !rt.mainWindow.isDestroyed()) {
        rt.mainWindow.webContents.send(IPC.FLOATING_APPROVAL_STATE_CHANGED, payload);
      }
    };

  rt.broadcastDesktopMountState = () => {
      const payload = { ...rt.currentDesktopMountState };
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send(IPC.DESKTOP_MOUNT_STATE_CHANGED, payload);
        }
      }
      rt.syncTrayStatus();
    };

  rt.broadcastCallBarState = () => {
      const payload = { ...rt.currentCallBarState };
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send(IPC.CALL_BAR_STATE_CHANGED, payload);
        }
      }
    };

  const ensureDesktopMountWindow = async (): Promise<BrowserWindow> => {
      if (rt.desktopMountWindow && !rt.desktopMountWindow.isDestroyed()) {
        return rt.desktopMountWindow;
      }
      const saved = rt.runtimeSettingsStore.getDesktopMount();
      let area = getActiveDisplayWorkArea();
      if (typeof saved.x === 'number' && typeof saved.y === 'number') {
        try {
          area = screen.getDisplayNearestPoint({ x: saved.x, y: saved.y }).workArea;
        } catch {
          area = getActiveDisplayWorkArea();
        }
      }
      const moveFloatingWindow = (win: BrowserWindow, x: number, y: number, width: number, height: number) => {
        if (process.platform === 'win32') {
          win.setBounds({ x, y, width, height });
        } else {
          win.setPosition(x, y, false);
        }
      };
      const anchor = clampOrbPosition(saved.x, saved.y, area, DESKTOP_MOUNT_COMPACT_SIZE);
      rt.desktopMountOrbAnchor = anchor;
      const width = DESKTOP_MOUNT_COMPACT_SIZE;
      const height = DESKTOP_MOUNT_COMPACT_SIZE;
      const win = new BrowserWindow({
        ...buildDesktopMountWindowOptions(process.platform, {
          x: anchor.x,
          y: anchor.y,
          width,
          height,
        }),
        webPreferences: {
          preload: rt.preloadPath,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      rt.attachAuxiliarySkipTaskbarGuards(win);
      if (process.platform === 'darwin') {
        win.setAlwaysOnTop(true, 'floating');
        win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      }
      // Pass transparent outer margins through to apps beneath; orb/pill/menu opt in on hover.
      win.setIgnoreMouseEvents(true, { forward: true });
      void moveFloatingWindow;
      rt.desktopMountWindow = win;
      rt.attachWindowNavigationAndState(win);
      win.on('blur', () => {
        if (rt.desktopMountDragSession) return;
        if (rt.desktopMountMenuOpen && !win.isDestroyed()) {
          rt.desktopMountMenuOpen = false;
          win.webContents.send(IPC.DESKTOP_MOUNT_DISMISS_MENU);
        }
      });
      win.on('closed', () => {
        if (rt.desktopMountWindow === win) {
          rt.desktopMountWindow = null;
          rt.desktopMountMenuOpen = false;
          rt.desktopMountDragSession = null;
          if (rt.currentDesktopMountState.visible) {
            rt.currentDesktopMountState = { ...rt.currentDesktopMountState, visible: false };
            rt.broadcastDesktopMountState();
          }
        }
      });
      const url = buildRendererAppUrl(rt.resolveBaseAppUrl(), { desktopMount: '1' });
      await win.loadURL(url);
      return win;
    };

  rt.showDesktopMount = async (agentId?: string) => {
      const win = await ensureDesktopMountWindow();
      const nextAgentId = agentId?.trim() || rt.currentDesktopMountState.agentId || rt.currentViewingAgentId || undefined;
      rt.currentDesktopMountState = {
        ...rt.currentDesktopMountState,
        visible: true,
        ...(nextAgentId ? { agentId: nextAgentId } : {}),
      };
      await rt.runtimeSettingsStore.setDesktopMount({
        enabled: true,
        ...(nextAgentId ? { agentId: nextAgentId } : {}),
      });
      if (typeof win.showInactive === 'function') win.showInactive();
      else win.show();
      enforceAuxiliaryWindowSkipTaskbar(win);
      rt.broadcastDesktopMountState();
      return { ...rt.currentDesktopMountState };
    };

  rt.suspendDesktopMountForSpotlight = () => {
      if (
        rt.currentDesktopMountState.visible &&
        rt.desktopMountWindow &&
        !rt.desktopMountWindow.isDestroyed() &&
        rt.desktopMountWindow.isVisible()
      ) {
        rt.desktopMountSuspendedBySpotlight = true;
        rt.desktopMountWindow.hide();
      }
    };

  rt.restoreDesktopMountAfterSpotlight = () => {
      if (!rt.desktopMountSuspendedBySpotlight) return;
      if (rt.spotlightHiddenForScreenPick || rt.screenPickController.getState().active) return;
      rt.desktopMountSuspendedBySpotlight = false;
      if (
        rt.currentDesktopMountState.visible &&
        rt.desktopMountWindow &&
        !rt.desktopMountWindow.isDestroyed()
      ) {
        if (typeof rt.desktopMountWindow.showInactive === 'function') rt.desktopMountWindow.showInactive();
        else rt.desktopMountWindow.show();
        enforceAuxiliaryWindowSkipTaskbar(rt.desktopMountWindow);
      }
    };

  rt.hideDesktopMount = async () => {
      rt.desktopMountSuspendedBySpotlight = false;
      if (rt.desktopMountWindow && !rt.desktopMountWindow.isDestroyed()) {
        rt.desktopMountWindow.hide();
      }
      rt.currentDesktopMountState = { ...rt.currentDesktopMountState, visible: false };
      await rt.runtimeSettingsStore.setDesktopMount({ enabled: false });
      rt.broadcastDesktopMountState();
      return { ...rt.currentDesktopMountState };
    };

  rt.ensureCallBarWindow = async (): Promise<BrowserWindow> => {
      if (rt.callBarWindow && !rt.callBarWindow.isDestroyed()) {
        return rt.callBarWindow;
      }
      const area = getActiveDisplayWorkArea();
      const initialPos = clampCallBarPosition(
        rt.callBarAnchor?.x,
        rt.callBarAnchor?.y,
        area,
        CALL_BAR_WIDTH,
        CALL_BAR_COMPACT_HEIGHT,
      );
      rt.callBarAnchor = initialPos;
      rt.callBarVerticalAlign = 'top';
      const overlayWindowType = resolveFloatingOverlayWindowType(process.platform);
      const win = new BrowserWindow({
        x: initialPos.x,
        y: initialPos.y,
        width: CALL_BAR_WIDTH,
        height: CALL_BAR_COMPACT_HEIGHT,
        frame: false,
        transparent: true,
        alwaysOnTop: true,
        focusable: false,
        ...(overlayWindowType ? { type: overlayWindowType } : {}),
        skipTaskbar: true,
        hasShadow: false,
        resizable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        roundedCorners: false,
        acceptFirstMouse: true,
        show: false,
        backgroundColor: '#00000000',
        webPreferences: {
          preload: rt.preloadPath,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      rt.attachAuxiliarySkipTaskbarGuards(win);
      if (process.platform === 'darwin') {
        win.setAlwaysOnTop(true, 'floating');
        win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      }
      win.setIgnoreMouseEvents(true, { forward: true });
      rt.callBarWindow = win;
      rt.attachWindowNavigationAndState(win);
      win.on('closed', () => {
        if (rt.callBarWindow === win) {
          rt.callBarWindow = null;
          rt.callBarDragSession = null;
        }
      });
      const url = buildRendererAppUrl(rt.resolveBaseAppUrl(), { callBar: '1' });
      await win.loadURL(url);
      return win;
    };

  rt.ensureCuaIndicatorWindow = async (): Promise<BrowserWindow> => {
      if (rt.cuaIndicatorWindow && !rt.cuaIndicatorWindow.isDestroyed()) {
        return rt.cuaIndicatorWindow;
      }
      const area = getActiveDisplayWorkArea();
      const width = 380;
      const height = 58;
      const x = Math.round(area.x + (area.width - width) / 2);
      const y = Math.round(area.y + area.height - height - 22);
      const overlayWindowType = resolveFloatingOverlayWindowType(process.platform);
      const win = new BrowserWindow({
        x,
        y,
        width,
        height,
        frame: false,
        transparent: true,
        alwaysOnTop: true,
        focusable: false,
        ...(overlayWindowType ? { type: overlayWindowType } : {}),
        skipTaskbar: true,
        hasShadow: false,
        resizable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        roundedCorners: false,
        acceptFirstMouse: true,
        show: false,
        backgroundColor: '#00000000',
        webPreferences: {
          preload: rt.preloadPath,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      rt.attachAuxiliarySkipTaskbarGuards(win);
      if (process.platform === 'darwin') {
        win.setAlwaysOnTop(true, 'floating');
        win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      }
      win.setIgnoreMouseEvents(true, { forward: true });
      rt.cuaIndicatorWindow = win;
      rt.attachWindowNavigationAndState(win);
      win.on('closed', () => {
        if (rt.cuaIndicatorWindow === win) {
          rt.cuaIndicatorWindow = null;
        }
      });
      const url = buildRendererAppUrl(rt.resolveBaseAppUrl(), { cuaIndicator: '1' });
      await win.loadURL(url);
      return win;
    };

  const captureCappedDesktopScreenshot = async (): Promise<{
      base64: string;
      mimeType: 'image/jpeg' | 'image/png';
      width: number;
      height: number;
    } | null> => {
      try {
        const res = await rt.cuaDriver.executeCommand(
          'cua_screenshot',
          { format: 'jpeg', quality: 68 },
          { skipPermissionCheck: true, silent: true },
        );
        if (typeof res.screenshotBase64 === 'string' && res.screenshotBase64.length > 0) {
          let base64 = res.screenshotBase64;
          let mimeType: 'image/jpeg' | 'image/png' = res.mimeType === 'image/png' ? 'image/png' : 'image/jpeg';
          let width = Number(res.width ?? 1280);
          let height = Number(res.height ?? 720);
          if (base64.length > 1_400_000) {
            try {
              const rawImg = nativeImage.createFromBuffer(Buffer.from(base64, 'base64'));
              if (!rawImg.isEmpty()) {
                const sz = rawImg.getSize();
                const maxEdge = Math.max(sz.width, sz.height);
                const scaled =
                  maxEdge > 1280
                    ? sz.width >= sz.height
                      ? rawImg.resize({ width: 1280 })
                      : rawImg.resize({ height: 1280 })
                    : rawImg;
                const jpeg = scaled.toJPEG(65);
                if (jpeg.length > 0) {
                  base64 = jpeg.toString('base64');
                  mimeType = 'image/jpeg';
                  const outSz = scaled.getSize();
                  width = outSz.width || width;
                  height = outSz.height || height;
                }
              }
            } catch {
              // keep original screenshot if re-encoding fails
            }
          }
          return { base64, mimeType, width, height };
        }
      } catch {
        // ignore screenshot errors
      }
      return null;
    };

  const readCuaActiveWindowContext = async (): Promise<{ appName?: string; title?: string } | null> => {
      try {
        const winRes = await rt.cuaDriver.executeCommand(
          'cua_active_window',
          {},
          { skipPermissionCheck: true, silent: true },
        );
        const w = (winRes.window ?? null) as { appName?: string; title?: string } | null;
        if (!w) return null;
        return { appName: w.appName, title: w.title };
      } catch {
        return null;
      }
    };

  rt.liveVisionController = new LiveScreenVisionController({
      captureScreen: captureCappedDesktopScreenshot,
      readContext: readCuaActiveWindowContext,
    });

  rt.teachCaptureController = new TeachDesktopCaptureController({
      captureScreen: captureCappedDesktopScreenshot,
      readActiveWindow: readCuaActiveWindowContext,
      getCursorPoint: () => {
        try {
          return screen.getCursorScreenPoint();
        } catch {
          return { x: 0, y: 0 };
        }
      },
      getDisplayForPoint: (pt) => {
        try {
          const b = screen.getDisplayNearestPoint({ x: Math.round(pt.x), y: Math.round(pt.y) }).bounds;
          return { x: b.x, y: b.y, width: b.width, height: b.height };
        } catch {
          const area = getActiveDisplayWorkArea();
          return { x: area.x, y: area.y, width: area.width, height: area.height };
        }
      },
      inspectCursorPoint: async (pt) => {
        const hit = await rt.screenPickController.inspectPointAt(pt);
        if (!hit) return null;
        return {
          appName: hit.appName,
          windowTitle: hit.windowTitle,
          ...(hit.element
            ? {
                element: {
                  role: hit.element.role,
                  roleDescription: hit.element.roleDescription,
                  label: hit.element.label,
                  value: hit.element.value,
                  url: hit.element.url,
                },
              }
            : {}),
        };
      },
    });

  const TEACH_BAR_WIDTH = 440;

  const TEACH_BAR_HEIGHT = 60;

  rt.broadcastTeachBarState = () => {
      const snap = { ...rt.currentTeachBarState };
      if (rt.teachBarWindow && !rt.teachBarWindow.isDestroyed()) {
        rt.teachBarWindow.webContents.send(IPC.TEACH_BAR_STATE_CHANGED, snap);
      }
      if (rt.mainWindow && !rt.mainWindow.isDestroyed()) {
        rt.mainWindow.webContents.send(IPC.TEACH_BAR_STATE_CHANGED, snap);
      }
    };

  rt.broadcastTeachBarAction = (action: import('../../shared/desktop-bridge.js').TeachBarAction) => {
      if (rt.mainWindow && !rt.mainWindow.isDestroyed()) {
        rt.mainWindow.webContents.send(IPC.TEACH_BAR_ACTION_EVENT, action);
      }
      if (rt.spotlightWindow && !rt.spotlightWindow.isDestroyed()) {
        rt.spotlightWindow.webContents.send(IPC.TEACH_BAR_ACTION_EVENT, action);
      }
      for (const popout of rt.popoutWindows.values()) {
        if (!popout.isDestroyed()) {
          popout.webContents.send(IPC.TEACH_BAR_ACTION_EVENT, action);
        }
      }
    };

  const broadcastTeachAnnotateState = () => {
      const snap = { ...rt.currentTeachAnnotateState };
      if (rt.teachAnnotateWindow && !rt.teachAnnotateWindow.isDestroyed()) {
        rt.teachAnnotateWindow.webContents.send(IPC.TEACH_ANNOTATE_STATE_CHANGED, snap);
      }
    };

  rt.ensureTeachBarWindow = async (): Promise<BrowserWindow> => {
      if (rt.teachBarWindow && !rt.teachBarWindow.isDestroyed()) {
        return rt.teachBarWindow;
      }
      const area = getActiveDisplayWorkArea();
      const x = rt.teachBarAnchor?.x ?? Math.round(area.x + (area.width - TEACH_BAR_WIDTH) / 2);
      const y = rt.teachBarAnchor?.y ?? Math.round(area.y + 18);
      rt.teachBarAnchor = { x, y };
      const overlayWindowType = resolveFloatingOverlayWindowType(process.platform);
      const win = new BrowserWindow({
        x,
        y,
        width: TEACH_BAR_WIDTH,
        height: TEACH_BAR_HEIGHT,
        frame: false,
        transparent: true,
        alwaysOnTop: true,
        focusable: false,
        ...(overlayWindowType ? { type: overlayWindowType } : {}),
        skipTaskbar: true,
        hasShadow: false,
        resizable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        roundedCorners: false,
        acceptFirstMouse: true,
        show: false,
        backgroundColor: '#00000000',
        webPreferences: {
          preload: rt.preloadPath,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      rt.attachAuxiliarySkipTaskbarGuards(win);
      if (process.platform === 'darwin') {
        win.setAlwaysOnTop(true, 'floating');
        win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      }
      win.setIgnoreMouseEvents(true, { forward: true });
      rt.teachBarWindow = win;
      rt.attachWindowNavigationAndState(win);
      win.on('closed', () => {
        if (rt.teachBarWindow === win) {
          rt.teachBarWindow = null;
          rt.teachBarDragSession = null;
        }
      });
      const url = buildRendererAppUrl(rt.resolveBaseAppUrl(), { teachBar: '1' });
      await win.loadURL(url);
      return win;
    };

  const ensureTeachAnnotateWindow = async (): Promise<BrowserWindow> => {
      if (rt.teachAnnotateWindow && !rt.teachAnnotateWindow.isDestroyed()) {
        return rt.teachAnnotateWindow;
      }
      const cur = (() => {
        try {
          return screen.getCursorScreenPoint();
        } catch {
          return { x: 0, y: 0 };
        }
      })();
      const bounds = (() => {
        try {
          return screen.getDisplayNearestPoint(cur).bounds;
        } catch {
          return getActiveDisplayWorkArea();
        }
      })();
      const overlayWindowType = resolveFloatingOverlayWindowType(process.platform);
      const win = new BrowserWindow({
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
        frame: false,
        transparent: true,
        alwaysOnTop: true,
        focusable: true,
        ...(overlayWindowType ? { type: overlayWindowType } : {}),
        skipTaskbar: true,
        hasShadow: false,
        resizable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        roundedCorners: false,
        acceptFirstMouse: true,
        show: false,
        backgroundColor: '#00000000',
        webPreferences: {
          preload: rt.preloadPath,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      rt.attachAuxiliarySkipTaskbarGuards(win);
      if (process.platform === 'darwin') {
        win.setAlwaysOnTop(true, 'screen-saver');
        win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      }
      rt.teachAnnotateWindow = win;
      rt.attachWindowNavigationAndState(win);
      win.on('closed', () => {
        if (rt.teachAnnotateWindow === win) {
          rt.teachAnnotateWindow = null;
        }
      });
      const url = buildRendererAppUrl(rt.resolveBaseAppUrl(), { teachAnnotate: '1' });
      await win.loadURL(url);
      return win;
    };

  rt.openTeachAnnotateOverlay = async (
      patch?: Partial<import('../../shared/desktop-bridge.js').DesktopTeachAnnotateState>,
    ) => {
      const win = await ensureTeachAnnotateWindow();
      const cur = (() => {
        try {
          return screen.getCursorScreenPoint();
        } catch {
          return { x: 0, y: 0 };
        }
      })();
      const bounds = (() => {
        try {
          return screen.getDisplayNearestPoint(cur).bounds;
        } catch {
          return getActiveDisplayWorkArea();
        }
      })();
      win.setBounds(bounds);
      rt.currentTeachAnnotateState = {
        ...rt.currentTeachAnnotateState,
        ...(patch ?? {}),
        visible: true,
      };
      win.setIgnoreMouseEvents(false);
      win.show();
      win.focus();
      enforceAuxiliaryWindowSkipTaskbar(win);
      broadcastTeachAnnotateState();
      return { ...rt.currentTeachAnnotateState };
    };

  rt.closeTeachAnnotateOverlay = () => {
      rt.currentTeachAnnotateState = { ...rt.currentTeachAnnotateState, visible: false };
      if (rt.teachAnnotateWindow && !rt.teachAnnotateWindow.isDestroyed()) {
        rt.teachAnnotateWindow.hide();
      }
      broadcastTeachAnnotateState();
    };

  rt.registerTeachShortcuts = () => {
      if (rt.teachShortcutsRegistered) return;
      rt.teachShortcutsRegistered = true;
      try {
        globalShortcut.register('Alt+Shift+D', () => {
          if (rt.currentTeachAnnotateState.visible) {
            rt.closeTeachAnnotateOverlay();
          } else {
            void rt.openTeachAnnotateOverlay({
              agentId: rt.currentTeachBarState.agentId,
              agentName: rt.currentTeachBarState.agentName,
              title: rt.currentTeachBarState.title,
            });
          }
        });
      } catch {
        // ignore if shortcut unavailable
      }
      try {
        globalShortcut.register('Alt+Shift+P', () => {
          rt.broadcastTeachBarAction('capture-step');
        });
      } catch {
        // ignore if shortcut unavailable
      }
    };

  rt.unregisterTeachShortcuts = () => {
      if (!rt.teachShortcutsRegistered) return;
      rt.teachShortcutsRegistered = false;
      for (const acc of ['Alt+Shift+D', 'Alt+Shift+P']) {
        try {
          globalShortcut.unregister(acc);
        } catch {
          // ignore
        }
      }
    };

  rt.registerSpotlightShortcut = (accel: string): { ok: boolean; error?: string } => {
      const clean = accel.trim() || defaultSpotlightShortcut(process.platform);
      const prev = rt.currentSpotlightShortcut;
      if (prev && prev !== clean) {
        try {
          globalShortcut.unregister(prev);
        } catch {
          // ignore
        }
      }
      try {
        const ok = globalShortcut.register(clean, () => {
          void rt.toggleSpotlight().catch(() => undefined);
        });
        if (!ok) {
          if (prev && prev !== clean) {
            try {
              globalShortcut.register(prev, () => {
                void rt.toggleSpotlight().catch(() => undefined);
              });
            } catch {
              // ignore rollback failure
            }
          }
          return { ok: false, error: `Shortcut unavailable or already registered: ${clean}` };
        }
        rt.currentSpotlightShortcut = clean;
        return { ok: true };
      } catch (err) {
        if (prev && prev !== clean) {
          try {
            globalShortcut.register(prev, () => {
              void rt.toggleSpotlight().catch(() => undefined);
            });
          } catch {
            // ignore
          }
        }
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    };

  rt.hideSpotlight = (): boolean => {
      rt.screenPickController.stop();
      if (rt.spotlightWindow && !rt.spotlightWindow.isDestroyed() && rt.spotlightWindow.isVisible()) {
        rt.spotlightWindow.hide();
        return true;
      }
      return false;
    };

  app.on('web-contents-created', (_event, contents) => {
      attachWebContentsContextMenu(contents, {
        getActiveAgentId: (wc) => {
          for (const [aid, pw] of rt.popoutWindows.entries()) {
            if (!pw.isDestroyed() && pw.webContents === wc) return aid;
          }
          return rt.currentViewingAgentId;
        },
        onOpenPopout: (agentId) => {
          void rt.openPopoutWindow(agentId).catch(() => undefined);
        },
        onReload: (wc) => {
          if (!wc.isDestroyed()) wc.reload();
        },
        onOpenSettings: () => {
          rt.showAndFocusMainWindow();
          rt.emitMenuCommand('settings');
        },
        onToggleSpotlight: () => {
          void rt.toggleSpotlight().catch(() => undefined);
        },
        allowInspect: process.env.ROKBOT_ENABLE_INSPECT === '1',
        suppressOnBlank: true,
        getLanguage: () => rt.currentLanguage,
      });
    });
}
