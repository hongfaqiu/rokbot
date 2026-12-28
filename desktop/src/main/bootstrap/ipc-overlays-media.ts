import { BrowserWindow, protocol, screen, session } from 'electron';
import path from 'node:path';
import { IPC } from '../../shared/ipc-channels.js';
import { probeWaylandGlobalShortcutsPortal } from '../wayland-shortcuts.js';
import { CALL_BAR_COMPACT_HEIGHT, CALL_BAR_WIDTH, clampCallBarPosition, clampOrbPosition, computeAnchoredCallBarBounds, computeAnchoredMountBounds, createHiddenCallBarState, createShownCallBarState, DESKTOP_MOUNT_COMPACT_SIZE } from '../desktop-mount-geometry.js';
import { parseSpotlightHoldPickKey, type SpotlightHoldPickKey, type SpotlightOpenTrigger } from '../desktop-settings.js';
import { clampSpotlightDragPosition, enforceAuxiliaryWindowSkipTaskbar, setAuxiliaryWindowFocusable } from '../window-state.js';
import type { DesktopMainRuntime } from './runtime.js';
import { getActiveDisplayWorkArea } from './helpers.js';

export function registerOverlayAndMediaIpc(rt: DesktopMainRuntime): void {
  rt.secureIpc.handle(IPC.DESKTOP_MOUNT_GET, () => ({ ...rt.currentDesktopMountState }));

  rt.secureIpc.handle(IPC.DESKTOP_MOUNT_SHOW, (_event, agentId?: string) => rt.showDesktopMount(agentId));

  rt.secureIpc.handle(IPC.DESKTOP_MOUNT_HIDE, () => rt.hideDesktopMount());

  rt.secureIpc.handle(IPC.DESKTOP_MOUNT_SET_IGNORE_MOUSE, (_event, ignore: boolean) => {
      if (rt.desktopMountWindow && !rt.desktopMountWindow.isDestroyed()) {
        rt.desktopMountWindow.setIgnoreMouseEvents(Boolean(ignore), { forward: true });
      }
    });

  rt.secureIpc.handle(IPC.DESKTOP_MOUNT_MOVE, async (_event, pos: { x: number; y: number }) => {
      if (!rt.desktopMountWindow || rt.desktopMountWindow.isDestroyed()) return;
      const bounds = rt.desktopMountWindow.getBounds();
      const rawX = Number(pos?.x ?? bounds.x);
      const rawY = Number(pos?.y ?? bounds.y);
      let area = getActiveDisplayWorkArea();
      try {
        area = screen.getDisplayNearestPoint({ x: Math.round(rawX), y: Math.round(rawY) }).workArea;
      } catch {
        area = getActiveDisplayWorkArea();
      }
      const clamped = clampOrbPosition(rawX, rawY, area, DESKTOP_MOUNT_COMPACT_SIZE);
      rt.desktopMountOrbAnchor = clamped;
      rt.desktopMountWindow.setBounds({
        x: clamped.x,
        y: clamped.y,
        width: bounds.width,
        height: bounds.height,
      });
      rt.currentDesktopMountState = { ...rt.currentDesktopMountState, x: clamped.x, y: clamped.y };
      await rt.runtimeSettingsStore.setDesktopMount({ x: clamped.x, y: clamped.y });
    });

  rt.secureIpc.handle(
      IPC.DESKTOP_MOUNT_RESIZE,
      (_event, size: { width: number; height: number; focusable?: boolean }) => {
        if (!rt.desktopMountWindow || rt.desktopMountWindow.isDestroyed()) return;
        const bounds = rt.desktopMountWindow.getBounds();
        const anchor = rt.desktopMountOrbAnchor ?? { x: bounds.x, y: bounds.y };
        let area = getActiveDisplayWorkArea();
        try {
          area = screen.getDisplayNearestPoint({
            x: Math.round(anchor.x + DESKTOP_MOUNT_COMPACT_SIZE / 2),
            y: Math.round(anchor.y + DESKTOP_MOUNT_COMPACT_SIZE / 2),
          }).workArea;
        } catch {
          area = getActiveDisplayWorkArea();
        }
        const next = computeAnchoredMountBounds(
          anchor,
          { width: Number(size?.width ?? bounds.width), height: Number(size?.height ?? bounds.height) },
          area,
          DESKTOP_MOUNT_COMPACT_SIZE,
        );
        rt.desktopMountOrbAnchor = { x: next.orbX, y: next.orbY };
        rt.desktopMountWindow.setBounds({
          x: next.x,
          y: next.y,
          width: next.width,
          height: next.height,
        });
        if (size?.focusable === true) {
          rt.desktopMountMenuOpen = true;
          setAuxiliaryWindowFocusable(rt.desktopMountWindow, true);
          rt.desktopMountWindow.show();
          rt.desktopMountWindow.focus();
          enforceAuxiliaryWindowSkipTaskbar(rt.desktopMountWindow);
        } else if (size?.focusable === false) {
          rt.desktopMountMenuOpen = false;
          if (rt.desktopMountWindow.isFocused()) {
            rt.desktopMountWindow.blur();
          }
        }
        return {
          x: next.x,
          y: next.y,
          width: next.width,
          height: next.height,
          horizontalAlign: next.horizontalAlign,
          verticalAlign: next.verticalAlign,
        };
      },
    );

  rt.secureIpc.handle(IPC.DESKTOP_MOUNT_DRAG_START, () => {
      if (!rt.desktopMountWindow || rt.desktopMountWindow.isDestroyed()) return;
      rt.desktopMountWindow.setIgnoreMouseEvents(false);
      const cur = screen.getCursorScreenPoint();
      const bounds = rt.desktopMountWindow.getBounds();
      const startOrb = rt.desktopMountOrbAnchor ?? { x: bounds.x, y: bounds.y };
      rt.desktopMountDragSession = {
        startCursorX: cur.x,
        startCursorY: cur.y,
        startOrbX: startOrb.x,
        startOrbY: startOrb.y,
      };
      return startOrb;
    });

  rt.secureIpc.on(IPC.DESKTOP_MOUNT_DRAG_MOVE, () => {
      if (!rt.desktopMountDragSession || !rt.desktopMountWindow || rt.desktopMountWindow.isDestroyed()) return;
      const cur = screen.getCursorScreenPoint();
      const rawX = rt.desktopMountDragSession.startOrbX + (cur.x - rt.desktopMountDragSession.startCursorX);
      const rawY = rt.desktopMountDragSession.startOrbY + (cur.y - rt.desktopMountDragSession.startCursorY);
      let area = getActiveDisplayWorkArea();
      try {
        area = screen.getDisplayNearestPoint(cur).workArea;
      } catch {
        area = getActiveDisplayWorkArea();
      }
      const clamped = clampOrbPosition(rawX, rawY, area, DESKTOP_MOUNT_COMPACT_SIZE);
      rt.desktopMountOrbAnchor = clamped;
      if (process.platform === 'win32') {
        rt.desktopMountWindow.setBounds({
          x: clamped.x,
          y: clamped.y,
          width: DESKTOP_MOUNT_COMPACT_SIZE,
          height: DESKTOP_MOUNT_COMPACT_SIZE,
        });
      } else {
        rt.desktopMountWindow.setPosition(clamped.x, clamped.y, false);
      }
    });

  rt.secureIpc.handle(IPC.DESKTOP_MOUNT_DRAG_END, async (_event, persist?: boolean) => {
      rt.desktopMountDragSession = null;
      if (!rt.desktopMountOrbAnchor) return;
      const anchor = { ...rt.desktopMountOrbAnchor };
      if (persist !== false) {
        rt.currentDesktopMountState = { ...rt.currentDesktopMountState, x: anchor.x, y: anchor.y };
        await rt.runtimeSettingsStore.setDesktopMount({ x: anchor.x, y: anchor.y });
      }
      return anchor;
    });

  rt.secureIpc.handle(IPC.DESKTOP_MOUNT_SET_AGENT, async (_event, agentId: string) => {
      const clean = String(agentId ?? '').trim();
      rt.currentDesktopMountState = { ...rt.currentDesktopMountState, agentId: clean || undefined };
      await rt.runtimeSettingsStore.setDesktopMount({ agentId: clean || undefined });
      rt.broadcastDesktopMountState();
      return { ...rt.currentDesktopMountState };
    });

  const getCallBarDisplayWorkArea = (anchor: { x: number; y: number } | null) => {
      if (!anchor) return getActiveDisplayWorkArea();
      try {
        return screen.getDisplayNearestPoint({
          x: Math.round(anchor.x + CALL_BAR_WIDTH / 2),
          y: Math.round(anchor.y + CALL_BAR_COMPACT_HEIGHT / 2),
        }).workArea;
      } catch {
        return getActiveDisplayWorkArea();
      }
    };

  const setCallBarWindowBounds = (
      win: BrowserWindow,
      bounds: { x: number; y: number; width: number; height: number },
    ) => {
      if (process.platform === 'win32') {
        // Avoid Electron Windows HiDPI hit-test drift when resizing a `resizable: false` HWND.
        win.setResizable(true);
        win.setBounds(bounds);
        win.setResizable(false);
      } else {
        win.setBounds(bounds);
      }
    };

  rt.secureIpc.handle(IPC.CALL_BAR_GET, () => ({ ...rt.currentCallBarState }));

  rt.secureIpc.handle(IPC.CALL_BAR_SHOW, async (_event, patch?: Record<string, unknown>) => {
      const win = await rt.ensureCallBarWindow();
      const wasVisible = win.isVisible();
      if (rt.mainWindow && !rt.mainWindow.isDestroyed()) {
        rt.mainWindow.webContents.setBackgroundThrottling(false);
      }
      rt.currentCallBarState = createShownCallBarState(
        rt.currentCallBarState,
        patch as Partial<typeof rt.currentCallBarState> | undefined,
        wasVisible,
      );
      if (!wasVisible) {
        const area = getCallBarDisplayWorkArea(rt.callBarAnchor);
        const clamped = clampCallBarPosition(
          rt.callBarAnchor?.x,
          rt.callBarAnchor?.y,
          area,
          CALL_BAR_WIDTH,
          CALL_BAR_COMPACT_HEIGHT,
        );
        rt.callBarDragSession = null;
        rt.callBarAnchor = clamped;
        rt.callBarVerticalAlign = 'top';
        setAuxiliaryWindowFocusable(win, false);
        setCallBarWindowBounds(win, {
          x: clamped.x,
          y: clamped.y,
          width: CALL_BAR_WIDTH,
          height: CALL_BAR_COMPACT_HEIGHT,
        });
        win.setIgnoreMouseEvents(true, { forward: true });
        if (typeof win.showInactive === 'function') win.showInactive();
        else win.show();
        enforceAuxiliaryWindowSkipTaskbar(win);
      }
      rt.broadcastCallBarState();
      return { ...rt.currentCallBarState };
    });

  rt.secureIpc.handle(IPC.CALL_BAR_HIDE, () => {
      if (rt.mainWindow && !rt.mainWindow.isDestroyed() && !rt.currentTeachBarState.visible) {
        rt.mainWindow.webContents.setBackgroundThrottling(true);
      }
      if (rt.callBarWindow && !rt.callBarWindow.isDestroyed()) {
        rt.callBarDragSession = null;
        if (rt.callBarWindow.isFocused()) {
          rt.callBarWindow.blur();
        }
        setAuxiliaryWindowFocusable(rt.callBarWindow, false);
        const area = getCallBarDisplayWorkArea(rt.callBarAnchor);
        const clamped = clampCallBarPosition(
          rt.callBarAnchor?.x,
          rt.callBarAnchor?.y,
          area,
          CALL_BAR_WIDTH,
          CALL_BAR_COMPACT_HEIGHT,
        );
        rt.callBarAnchor = clamped;
        rt.callBarVerticalAlign = 'top';
        setCallBarWindowBounds(rt.callBarWindow, {
          x: clamped.x,
          y: clamped.y,
          width: CALL_BAR_WIDTH,
          height: CALL_BAR_COMPACT_HEIGHT,
        });
        rt.callBarWindow.setIgnoreMouseEvents(true, { forward: true });
        rt.callBarWindow.hide();
      }
      rt.currentCallBarState = createHiddenCallBarState(rt.currentCallBarState);
      rt.broadcastCallBarState();
      return { ...rt.currentCallBarState };
    });

  rt.secureIpc.handle(IPC.CALL_BAR_UPDATE_STATE, (_event, patch?: Record<string, unknown>) => {
      rt.currentCallBarState = { ...rt.currentCallBarState, ...(patch ?? {}) };
      rt.broadcastCallBarState();
      return { ...rt.currentCallBarState };
    });

  rt.secureIpc.handle(IPC.CALL_BAR_SET_INTERACTIVE, (_event, interactive: boolean) => {
      if (rt.callBarWindow && !rt.callBarWindow.isDestroyed()) {
        rt.callBarWindow.setIgnoreMouseEvents(!interactive, { forward: true });
      }
    });

  rt.secureIpc.handle(
      IPC.CALL_BAR_RESIZE,
      (_event, payload?: { width?: number; height?: number; focusable?: boolean }) => {
        if (!rt.callBarWindow || rt.callBarWindow.isDestroyed() || !rt.currentCallBarState.visible) return;
        const bounds = rt.callBarWindow.getBounds();
        const anchor = rt.callBarAnchor ?? { x: bounds.x, y: bounds.y };
        const area = getCallBarDisplayWorkArea(anchor);
        const next = computeAnchoredCallBarBounds(
          anchor,
          {
            width: Number(payload?.width ?? bounds.width),
            height: Number(payload?.height ?? bounds.height),
          },
          area,
          CALL_BAR_COMPACT_HEIGHT,
        );
        rt.callBarAnchor = { x: next.anchorX, y: next.anchorY };
        rt.callBarVerticalAlign = next.verticalAlign;
        setCallBarWindowBounds(rt.callBarWindow, {
          x: next.x,
          y: next.y,
          width: next.width,
          height: next.height,
        });
        if (payload?.focusable === true) {
          rt.callBarWindow.setIgnoreMouseEvents(false);
          setAuxiliaryWindowFocusable(rt.callBarWindow, true);
          rt.callBarWindow.show();
          rt.callBarWindow.focus();
          enforceAuxiliaryWindowSkipTaskbar(rt.callBarWindow);
        } else if (payload?.focusable === false) {
          if (rt.callBarWindow.isFocused()) {
            rt.callBarWindow.blur();
          }
          setAuxiliaryWindowFocusable(rt.callBarWindow, false);
        }
        return {
          x: next.x,
          y: next.y,
          width: next.width,
          height: next.height,
          verticalAlign: next.verticalAlign,
        };
      },
    );

  rt.secureIpc.handle(IPC.CALL_BAR_DRAG_START, () => {
      if (!rt.callBarWindow || rt.callBarWindow.isDestroyed()) return;
      rt.callBarWindow.setIgnoreMouseEvents(false);
      const cur = screen.getCursorScreenPoint();
      const bounds = rt.callBarWindow.getBounds();
      rt.callBarDragSession = {
        startCursorX: cur.x,
        startCursorY: cur.y,
        startWinX: bounds.x,
        startWinY: bounds.y,
        width: bounds.width,
        height: bounds.height,
        verticalAlign: rt.callBarVerticalAlign,
      };
      return rt.callBarAnchor ?? { x: bounds.x, y: bounds.y };
    });

  rt.secureIpc.on(IPC.CALL_BAR_DRAG_MOVE, () => {
      if (!rt.callBarDragSession || !rt.callBarWindow || rt.callBarWindow.isDestroyed()) return;
      const cur = screen.getCursorScreenPoint();
      const rawX = rt.callBarDragSession.startWinX + (cur.x - rt.callBarDragSession.startCursorX);
      const rawY = rt.callBarDragSession.startWinY + (cur.y - rt.callBarDragSession.startCursorY);
      let area = getActiveDisplayWorkArea();
      try {
        area = screen.getDisplayNearestPoint(cur).workArea;
      } catch {
        area = getActiveDisplayWorkArea();
      }
      const clamped = clampCallBarPosition(
        rawX,
        rawY,
        area,
        rt.callBarDragSession.width,
        rt.callBarDragSession.height,
      );
      rt.callBarAnchor = {
        x: clamped.x,
        y:
          rt.callBarDragSession.verticalAlign === 'bottom'
            ? clamped.y + rt.callBarDragSession.height - CALL_BAR_COMPACT_HEIGHT
            : clamped.y,
      };
      if (process.platform === 'win32') {
        rt.callBarWindow.setBounds({
          x: clamped.x,
          y: clamped.y,
          width: rt.callBarDragSession.width,
          height: rt.callBarDragSession.height,
        });
      } else {
        rt.callBarWindow.setPosition(clamped.x, clamped.y, false);
      }
    });

  rt.secureIpc.handle(IPC.CALL_BAR_DRAG_END, () => {
      rt.callBarDragSession = null;
      return rt.callBarAnchor ?? undefined;
    });

  rt.secureIpc.handle(IPC.CALL_BAR_SEND_TEXT, (_event, rawText: string) => {
      const text = String(rawText ?? '').trim();
      if (!text) return false;
      let delivered = false;
      if (rt.mainWindow && !rt.mainWindow.isDestroyed()) {
        rt.mainWindow.webContents.send(IPC.CALL_BAR_TEXT_EVENT, text);
        delivered = true;
      }
      if (rt.spotlightWindow && !rt.spotlightWindow.isDestroyed()) {
        rt.spotlightWindow.webContents.send(IPC.CALL_BAR_TEXT_EVENT, text);
        delivered = true;
      }
      for (const popout of rt.popoutWindows.values()) {
        if (!popout.isDestroyed()) {
          popout.webContents.send(IPC.CALL_BAR_TEXT_EVENT, text);
          delivered = true;
        }
      }
      return delivered;
    });

  rt.secureIpc.handle(IPC.CALL_BAR_ACTION, (_event, action: string) => {
      if (action === 'focus-chat') {
        if (rt.callBarWindow && !rt.callBarWindow.isDestroyed()) {
          rt.callBarWindow.webContents.send(IPC.CALL_BAR_ACTION_EVENT, 'focus-chat');
        }
        return;
      }
      if (rt.mainWindow && !rt.mainWindow.isDestroyed()) {
        rt.mainWindow.webContents.send(IPC.CALL_BAR_ACTION_EVENT, action);
      }
      if (rt.spotlightWindow && !rt.spotlightWindow.isDestroyed()) {
        rt.spotlightWindow.webContents.send(IPC.CALL_BAR_ACTION_EVENT, action);
      }
      for (const popout of rt.popoutWindows.values()) {
        if (!popout.isDestroyed()) {
          popout.webContents.send(IPC.CALL_BAR_ACTION_EVENT, action);
        }
      }
    });

  rt.secureIpc.handle(
      IPC.VOICE_CAPTURE_SCREEN_FRAME,
      (_event, params?: { callId?: string; includeContext?: boolean; force?: boolean }) =>
        rt.liveVisionController.captureTurnFrame(params ?? {}),
    );

  rt.secureIpc.handle(IPC.VOICE_RESET_VISION_SESSION, (_event, callId?: string) => {
      rt.liveVisionController.reset(callId ?? null);
    });

  rt.secureIpc.handle(
      IPC.TEACH_CAPTURE_STEP_FRAME,
      (_event, params?: { sessionId?: string; trigger?: string; force?: boolean; inspectCursor?: boolean }) =>
        rt.teachCaptureController.captureStepFrame(params ?? {}),
    );

  rt.secureIpc.handle(IPC.TEACH_RESET_SESSION, (_event, sessionId?: string) => {
      rt.teachCaptureController.reset(sessionId ?? null);
    });

  rt.secureIpc.handle(IPC.TEACH_BAR_GET, () => ({ ...rt.currentTeachBarState }));

  rt.secureIpc.handle(
      IPC.TEACH_BAR_SHOW,
      async (_event, patch?: Partial<import('../../shared/desktop-bridge.js').DesktopTeachBarState>) => {
        const win = await rt.ensureTeachBarWindow();
        if (rt.mainWindow && !rt.mainWindow.isDestroyed()) {
          rt.mainWindow.webContents.setBackgroundThrottling(false);
        }
        rt.currentTeachBarState = { ...rt.currentTeachBarState, ...(patch ?? {}), visible: true };
        rt.registerTeachShortcuts();
        if (!win.isVisible()) {
          win.setIgnoreMouseEvents(true, { forward: true });
          if (typeof win.showInactive === 'function') win.showInactive();
          else win.show();
          enforceAuxiliaryWindowSkipTaskbar(win);
        }
        rt.broadcastTeachBarState();
        return { ...rt.currentTeachBarState };
      },
    );

  rt.secureIpc.handle(
      IPC.TEACH_BAR_UPDATE,
      (_event, patch?: Partial<import('../../shared/desktop-bridge.js').DesktopTeachBarState>) => {
        rt.currentTeachBarState = { ...rt.currentTeachBarState, ...(patch ?? {}) };
        rt.broadcastTeachBarState();
        return { ...rt.currentTeachBarState };
      },
    );

  rt.secureIpc.handle(IPC.TEACH_BAR_HIDE, () => {
      rt.unregisterTeachShortcuts();
      rt.closeTeachAnnotateOverlay();
      if (rt.mainWindow && !rt.mainWindow.isDestroyed() && !rt.currentCallBarState.visible) {
        rt.mainWindow.webContents.setBackgroundThrottling(true);
      }
      rt.currentTeachBarState = { ...rt.currentTeachBarState, visible: false };
      if (rt.teachBarWindow && !rt.teachBarWindow.isDestroyed()) {
        rt.teachBarDragSession = null;
        rt.teachBarWindow.setIgnoreMouseEvents(true, { forward: true });
        rt.teachBarWindow.hide();
      }
      rt.broadcastTeachBarState();
    });

  rt.secureIpc.handle(IPC.TEACH_BAR_SET_INTERACTIVE, (_event, interactive: boolean) => {
      if (rt.teachBarWindow && !rt.teachBarWindow.isDestroyed()) {
        rt.teachBarWindow.setIgnoreMouseEvents(!interactive, { forward: true });
      }
    });

  rt.secureIpc.handle(IPC.TEACH_BAR_DRAG_START, () => {
      if (!rt.teachBarWindow || rt.teachBarWindow.isDestroyed()) return;
      rt.teachBarWindow.setIgnoreMouseEvents(false);
      const cur = screen.getCursorScreenPoint();
      const bounds = rt.teachBarWindow.getBounds();
      rt.teachBarDragSession = {
        startCursorX: cur.x,
        startCursorY: cur.y,
        startWinX: bounds.x,
        startWinY: bounds.y,
      };
    });

  rt.secureIpc.on(IPC.TEACH_BAR_DRAG_MOVE, () => {
      if (!rt.teachBarDragSession || !rt.teachBarWindow || rt.teachBarWindow.isDestroyed()) return;
      const cur = screen.getCursorScreenPoint();
      const rawX = rt.teachBarDragSession.startWinX + (cur.x - rt.teachBarDragSession.startCursorX);
      const rawY = rt.teachBarDragSession.startWinY + (cur.y - rt.teachBarDragSession.startCursorY);
      rt.teachBarAnchor = { x: Math.round(rawX), y: Math.round(rawY) };
      rt.teachBarWindow.setPosition(rt.teachBarAnchor.x, rt.teachBarAnchor.y, false);
    });

  rt.secureIpc.handle(IPC.TEACH_BAR_DRAG_END, () => {
      rt.teachBarDragSession = null;
    });

  rt.secureIpc.handle(
      IPC.TEACH_BAR_ACTION,
      (_event, action: import('../../shared/desktop-bridge.js').TeachBarAction) => {
        if (action === 'open-annotate') {
          void rt.openTeachAnnotateOverlay({
            agentId: rt.currentTeachBarState.agentId,
            agentName: rt.currentTeachBarState.agentName,
            title: rt.currentTeachBarState.title,
          });
          return;
        }
        rt.broadcastTeachBarAction(action);
      },
    );

  rt.secureIpc.handle(IPC.TEACH_ANNOTATE_GET, () => ({ ...rt.currentTeachAnnotateState }));

  rt.secureIpc.handle(
      IPC.TEACH_ANNOTATE_OPEN,
      (_event, patch?: Partial<import('../../shared/desktop-bridge.js').DesktopTeachAnnotateState>) =>
        rt.openTeachAnnotateOverlay(patch),
    );

  rt.secureIpc.handle(IPC.TEACH_ANNOTATE_CLOSE, () => {
      rt.closeTeachAnnotateOverlay();
    });

  rt.secureIpc.handle(
      IPC.TEACH_ANNOTATE_SUBMIT,
      async (_event, payload: import('../../shared/desktop-bridge.js').DesktopTeachAnnotateSubmitPayload) => {
        rt.closeTeachAnnotateOverlay();
        await new Promise((r) => setTimeout(r, 60));
        const shot = await rt.teachCaptureController.captureStepFrame({
          force: true,
          trigger: 'annotation',
          inspectCursor: true,
        });
        const merged = {
          ...payload,
          ...(shot.imageDataUrl ? { baseImageDataUrl: shot.imageDataUrl } : {}),
          ...(shot.cursor ? { cursor: shot.cursor } : {}),
          ...(shot.note ? { note: shot.note } : {}),
          capturedAtMs: shot.capturedAtMs,
        };
        if (rt.mainWindow && !rt.mainWindow.isDestroyed()) {
          rt.mainWindow.webContents.send(IPC.TEACH_ANNOTATE_SUBMITTED, merged);
        }
        if (rt.spotlightWindow && !rt.spotlightWindow.isDestroyed()) {
          rt.spotlightWindow.webContents.send(IPC.TEACH_ANNOTATE_SUBMITTED, merged);
        }
        for (const popout of rt.popoutWindows.values()) {
          if (!popout.isDestroyed()) {
            popout.webContents.send(IPC.TEACH_ANNOTATE_SUBMITTED, merged);
          }
        }
      },
    );

  rt.secureIpc.handle(IPC.SPOTLIGHT_RESIZE, (_event, size?: { width?: number; height?: number }) => {
      const nextW = Math.max(420, Math.min(1200, Math.round(Number(size?.width ?? rt.spotlightWidth) || 500)));
      const nextH = Math.max(120, Math.min(840, Math.round(Number(size?.height ?? rt.spotlightHeight) || 136)));
      rt.spotlightWidth = nextW;
      rt.spotlightHeight = nextH;
      if (!rt.spotlightWindow || rt.spotlightWindow.isDestroyed()) return;
      const bounds = rt.spotlightWindow.getBounds();
      let area = getActiveDisplayWorkArea();
      try {
        area = screen.getDisplayNearestPoint({
          x: Math.round(bounds.x + nextW / 2),
          y: Math.round(bounds.y + 40),
        }).workArea;
      } catch {
        area = getActiveDisplayWorkArea();
      }
      const x = Math.max(area.x, Math.min(area.x + Math.max(0, area.width - nextW), bounds.x));
      const y = Math.max(area.y, Math.min(area.y + Math.max(0, area.height - nextH), bounds.y));
      rt.spotlightWindow.setBounds({ x, y, width: nextW, height: nextH });
    });

  rt.secureIpc.handle(IPC.SPOTLIGHT_SET_IGNORE_MOUSE, (_event, ignore: boolean) => {
      if (!rt.spotlightWindow || rt.spotlightWindow.isDestroyed()) return;
      if (ignore && rt.spotlightDragSession) return;
      rt.spotlightWindow.setIgnoreMouseEvents(Boolean(ignore), { forward: true });
    });

  rt.secureIpc.handle(IPC.SPOTLIGHT_DRAG_START, () => {
      if (!rt.spotlightWindow || rt.spotlightWindow.isDestroyed()) return;
      rt.spotlightWindow.setIgnoreMouseEvents(false);
      const cur = screen.getCursorScreenPoint();
      const bounds = rt.spotlightWindow.getBounds();
      rt.spotlightDragSession = {
        startCursorX: cur.x,
        startCursorY: cur.y,
        startWinX: bounds.x,
        startWinY: bounds.y,
        width: bounds.width,
        height: bounds.height,
      };
      return { x: bounds.x, y: bounds.y };
    });

  rt.secureIpc.on(IPC.SPOTLIGHT_DRAG_MOVE, () => {
      if (!rt.spotlightDragSession || !rt.spotlightWindow || rt.spotlightWindow.isDestroyed()) return;
      const cur = screen.getCursorScreenPoint();
      const rawX = rt.spotlightDragSession.startWinX + (cur.x - rt.spotlightDragSession.startCursorX);
      const rawY = rt.spotlightDragSession.startWinY + (cur.y - rt.spotlightDragSession.startCursorY);
      let area = getActiveDisplayWorkArea();
      try {
        area = screen.getDisplayNearestPoint(cur).workArea;
      } catch {
        area = getActiveDisplayWorkArea();
      }
      const clamped = clampSpotlightDragPosition(
        rawX,
        rawY,
        rt.spotlightDragSession.width,
        rt.spotlightDragSession.height,
        area,
      );
      if (process.platform === 'win32') {
        rt.spotlightWindow.setBounds({
          x: clamped.x,
          y: clamped.y,
          width: rt.spotlightDragSession.width,
          height: rt.spotlightDragSession.height,
        });
      } else {
        rt.spotlightWindow.setPosition(clamped.x, clamped.y, false);
      }
    });

  rt.secureIpc.handle(IPC.SPOTLIGHT_DRAG_END, () => {
      rt.spotlightDragSession = null;
    });

  rt.secureIpc.handle(
      IPC.SPOTLIGHT_OPEN_WITH_BOT,
      (
        _event,
        payload?: { agentId?: string; startPick?: boolean; trigger?: SpotlightOpenTrigger },
      ) => {
        const trigger: SpotlightOpenTrigger | undefined =
          payload?.trigger === 'floating-button' || payload?.trigger === 'shortcut'
            ? payload.trigger
            : undefined;
        return rt.openSpotlight({
          agentId: typeof payload?.agentId === 'string' ? payload.agentId : undefined,
          ...(typeof payload?.startPick === 'boolean' ? { startPick: payload.startPick } : {}),
          ...(trigger ? { trigger } : {}),
        });
      },
    );

  rt.finishScreenPickWithOptionalRestore = () => {
      const res = rt.screenPickController.stop();
      if (rt.spotlightHiddenForScreenPick) {
        const shouldRestore = rt.spotlightShouldRestoreOnPickCancel;
        rt.spotlightHiddenForScreenPick = false;
        rt.spotlightShouldRestoreOnPickCancel = false;
        if (shouldRestore && rt.spotlightWindow && !rt.spotlightWindow.isDestroyed()) {
          rt.positionAndShowSpotlight(rt.spotlightWindow);
        } else {
          rt.restoreDesktopMountAfterSpotlight();
        }
      }
      return res;
    };

  rt.secureIpc.handle(
      IPC.SCREEN_PICK_START,
      (_event, opts?: { bot?: import('../../shared/desktop-bridge.js').ScreenPickBotMeta | null; voiceActive?: boolean }) => {
        if (!opts?.voiceActive && rt.spotlightWindow && !rt.spotlightWindow.isDestroyed() && rt.spotlightWindow.isVisible()) {
          rt.spotlightHiddenForScreenPick = true;
          rt.spotlightShouldRestoreOnPickCancel = true;
          rt.spotlightWindow.hide();
        }
        return rt.screenPickController.start(opts);
      },
    );

  rt.secureIpc.handle(IPC.SCREEN_PICK_STOP, () => rt.finishScreenPickWithOptionalRestore());

  rt.secureIpc.handle(
      IPC.SCREEN_PICK_SET_BOT,
      (_event, bot: import('../../shared/desktop-bridge.js').ScreenPickBotMeta | null) =>
        rt.screenPickController.setBot(bot),
    );

  rt.secureIpc.handle(IPC.SCREEN_PICK_UNSELECT, (_event, pickId: string) =>
      rt.screenPickController.unselect(String(pickId ?? '')),
    );

  rt.secureIpc.handle(IPC.SCREEN_PICK_GET_STATE, () => rt.screenPickController.getState());

  rt.secureIpc.on(IPC.SCREEN_PICK_OVERLAY_HOVER, (_event, rawPoint: unknown) => {
      const point = rawPoint as { x?: number; y?: number } | undefined;
      if (typeof point?.x === 'number' && typeof point?.y === 'number') {
        void rt.screenPickController.hoverAt({ x: point.x, y: point.y });
      }
    });

  rt.secureIpc.handle(
      IPC.SCREEN_PICK_OVERLAY_PICK,
      (_event, payload?: { point?: { x: number; y: number }; additive?: boolean }) => {
        if (!payload?.point) return null;
        return rt.screenPickController.pickAt(payload.point, { additive: Boolean(payload.additive) });
      },
    );

  rt.secureIpc.handle(
      IPC.SCREEN_PICK_OVERLAY_PICK_AREA,
      (_event, payload?: { rect?: import('../../shared/desktop-bridge.js').ScreenPickRect; additive?: boolean }) => {
        if (!payload?.rect) return null;
        return rt.screenPickController.pickArea(payload.rect, { additive: Boolean(payload.additive) });
      },
    );

  rt.secureIpc.on(IPC.SCREEN_PICK_OVERLAY_TAB_SWITCH, (_event, rawDelta: unknown) => {
      const dir: 1 | -1 = rawDelta === -1 ? -1 : 1;
      if (rt.spotlightWindow && !rt.spotlightWindow.isDestroyed()) {
        rt.spotlightWindow.webContents.send(IPC.SCREEN_PICK_TAB_SWITCH, dir);
        if (!rt.spotlightHiddenForScreenPick && rt.spotlightWindow.isVisible()) {
          rt.spotlightWindow.focus();
        }
      }
    });

  rt.secureIpc.on(IPC.SCREEN_PICK_OVERLAY_CANCEL, () => {
      rt.finishScreenPickWithOptionalRestore();
    });

  rt.secureIpc.handle(IPC.FLOATING_APPROVAL_GET, () => ({ ...rt.currentFloatingApprovalState }));

  rt.secureIpc.handle(
      IPC.FLOATING_APPROVAL_SHOW,
      async (_event, payload?: Omit<import('../../shared/desktop-bridge.js').FloatingApprovalState, 'visible'>) => {
        const win = await rt.ensureFloatingApprovalWindow();
        rt.currentFloatingApprovalState = {
          ...(payload ?? {}),
          visible: true,
        };
        if (typeof win.showInactive === 'function') win.showInactive();
        else win.show();
        rt.broadcastFloatingApprovalState();
        return { ...rt.currentFloatingApprovalState };
      },
    );

  rt.secureIpc.handle(IPC.FLOATING_APPROVAL_HIDE, () => {
      rt.currentFloatingApprovalState = { visible: false };
      if (rt.floatingApprovalWindow && !rt.floatingApprovalWindow.isDestroyed()) {
        rt.floatingApprovalWindow.hide();
      }
      rt.broadcastFloatingApprovalState();
      return { ...rt.currentFloatingApprovalState };
    });

  rt.secureIpc.handle(
      IPC.FLOATING_APPROVAL_RESOLVE,
      (_event, payload: import('../../shared/desktop-bridge.js').FloatingApprovalResolvePayload) => {
        rt.currentFloatingApprovalState = { visible: false };
        if (rt.floatingApprovalWindow && !rt.floatingApprovalWindow.isDestroyed()) {
          rt.floatingApprovalWindow.hide();
        }
        rt.broadcastFloatingApprovalState();
        if (rt.mainWindow && !rt.mainWindow.isDestroyed()) {
          rt.mainWindow.webContents.send(IPC.FLOATING_APPROVAL_RESOLVED, payload);
        }
        return true;
      },
    );

  rt.secureIpc.handle(IPC.FLOATING_APPROVAL_SET_IGNORE_MOUSE, (_event, ignore: boolean) => {
      if (!rt.floatingApprovalWindow || rt.floatingApprovalWindow.isDestroyed()) return;
      rt.floatingApprovalWindow.setIgnoreMouseEvents(Boolean(ignore), { forward: true });
    });

  rt.secureIpc.handle(IPC.CUA_INDICATOR_SET_IGNORE_MOUSE, (_event, ignore: boolean) => {
      if (!rt.cuaIndicatorWindow || rt.cuaIndicatorWindow.isDestroyed()) return;
      rt.cuaIndicatorWindow.setIgnoreMouseEvents(Boolean(ignore), { forward: true });
    });

  rt.secureIpc.handle(IPC.SPOTLIGHT_GET_PREFS, async () => {
      const wayland = await probeWaylandGlobalShortcutsPortal(rt.currentSpotlightShortcut);
      return {
        shortcut: rt.currentSpotlightShortcut,
        cursorFollow: rt.runtimeSettingsStore.getSpotlightCursorFollow(),
        autoPickOnShortcut: rt.runtimeSettingsStore.getSpotlightAutoPickOnShortcut(),
        autoPickOnFloatingButton: rt.runtimeSettingsStore.getSpotlightAutoPickOnFloatingButton(),
        holdPickKey: rt.runtimeSettingsStore.getSpotlightHoldPickKey(),
        waylandPortalStatus: wayland.status,
      };
    });

  rt.secureIpc.handle(
      IPC.SPOTLIGHT_SET_PREFS,
      async (
        _event,
        patch?: {
          shortcut?: string;
          cursorFollow?: boolean;
          autoPickOnShortcut?: boolean;
          autoPickOnFloatingButton?: boolean;
          holdPickKey?: SpotlightHoldPickKey;
        },
      ) => {
        let registered = true;
        let error: string | undefined;
        if (typeof patch?.shortcut === 'string' && patch.shortcut.trim()) {
          const res = rt.registerSpotlightShortcut(patch.shortcut);
          registered = res.ok;
          error = res.error;
        }
        if (registered) {
          await rt.runtimeSettingsStore.setSpotlightPrefs({
            ...(typeof patch?.shortcut === 'string' && patch.shortcut.trim()
              ? { shortcut: rt.currentSpotlightShortcut }
              : {}),
            ...(typeof patch?.cursorFollow === 'boolean' ? { cursorFollow: patch.cursorFollow } : {}),
            ...(typeof patch?.autoPickOnShortcut === 'boolean'
              ? { autoPickOnShortcut: patch.autoPickOnShortcut }
              : {}),
            ...(typeof patch?.autoPickOnFloatingButton === 'boolean'
              ? { autoPickOnFloatingButton: patch.autoPickOnFloatingButton }
              : {}),
            ...(patch?.holdPickKey !== undefined
              ? { holdPickKey: parseSpotlightHoldPickKey(patch.holdPickKey) }
              : {}),
          });
        }
        const wayland = await probeWaylandGlobalShortcutsPortal(rt.currentSpotlightShortcut);
        rt.syncTrayStatus();
        return {
          shortcut: rt.currentSpotlightShortcut,
          cursorFollow: rt.runtimeSettingsStore.getSpotlightCursorFollow(),
          autoPickOnShortcut: rt.runtimeSettingsStore.getSpotlightAutoPickOnShortcut(),
          autoPickOnFloatingButton: rt.runtimeSettingsStore.getSpotlightAutoPickOnFloatingButton(),
          holdPickKey: rt.runtimeSettingsStore.getSpotlightHoldPickKey(),
          waylandPortalStatus: wayland.status,
          registered,
          ...(error ? { error } : {}),
        };
      },
    );

  rt.secureIpc.handle(IPC.SHARED_BROWSER_OPEN_LOGIN, async (_event, rawUrl: string) => {
      const target = String(rawUrl ?? '').trim();
      let parsed: URL;
      try {
        parsed = new URL(target);
      } catch {
        throw new Error('Invalid URL');
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('Only http(s) URLs are allowed');
      }
      if (rt.sharedBrowserLoginWindow && !rt.sharedBrowserLoginWindow.isDestroyed()) {
        rt.sharedBrowserLoginWindow.focus();
        await rt.sharedBrowserLoginWindow.loadURL(parsed.href);
        return { ok: true, url: parsed.href };
      }
      const win = new BrowserWindow({
        width: 1080,
        height: 760,
        title: `RokBot Login — ${parsed.hostname}`,
        webPreferences: {
          partition: 'persist:rokbot-shared-browser',
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      rt.sharedBrowserLoginWindow = win;
      win.on('closed', () => {
        if (rt.sharedBrowserLoginWindow === win) rt.sharedBrowserLoginWindow = null;
      });
      await win.loadURL(parsed.href);
      return { ok: true, url: parsed.href };
    });

  rt.secureIpc.handle(IPC.SHARED_BROWSER_EXTRACT_COOKIES, async (_event, domains: string[]) => {
      const ses = session.fromPartition('persist:rokbot-shared-browser');
      const cleanDomains = [...new Set((Array.isArray(domains) ? domains : []).map((d) => String(d ?? '').trim().toLowerCase().replace(/^\.+/, '')).filter(Boolean))];
      if (cleanDomains.length === 0) {
        throw new Error('At least one domain is required');
      }
      const seen = new Set<string>();
      const cookies: Array<{
        name: string;
        value: string;
        domain: string;
        path?: string;
        secure?: boolean;
        httpOnly?: boolean;
        sameSite?: 'Strict' | 'Lax' | 'None';
        expires?: number;
      }> = [];
      for (const domain of cleanDomains) {
        const list = await ses.cookies.get({ domain });
        for (const c of list) {
          const key = `${c.domain}\t${c.path}\t${c.name}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const secure = Boolean(c.secure);
          const sameSite =
            c.sameSite === 'strict'
              ? 'Strict'
              : c.sameSite === 'no_restriction' && secure
                ? 'None'
                : 'Lax';
          cookies.push({
            name: c.name,
            value: c.value,
            domain: c.domain ?? domain,
            path: c.path ?? '/',
            secure,
            httpOnly: Boolean(c.httpOnly),
            sameSite,
            ...(typeof c.expirationDate === 'number' && c.expirationDate > 0
              ? { expires: Math.floor(c.expirationDate) }
              : {}),
          });
        }
      }
      return { ok: true, cookies };
    });

  rt.secureIpc.handle(IPC.SHARED_BROWSER_CLEAR, async () => {
      const ses = session.fromPartition('persist:rokbot-shared-browser');
      await ses.clearStorageData();
      return true;
    });
}
