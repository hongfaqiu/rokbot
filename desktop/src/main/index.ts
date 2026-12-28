import { app, BrowserWindow, Notification, protocol, safeStorage, screen } from 'electron';
import os from 'node:os';
import path from 'node:path';
import type { DesktopDeepLink, SoundName, WindowStateSnapshot } from '../shared/desktop-bridge.js';
import { IPC } from '../shared/ipc-channels.js';
import { CredentialStore } from './credential-store.js';
import { AttachmentStagingManager } from './attachment-staging.js';
import { defaultSpotlightShortcut } from './screen-pick.js';
import { findDeepLinkInArgv, parseDeepLink } from './deep-link.js';
import { appendChromiumFeatureSwitch, DesktopRuntimeSettingsStore } from './desktop-settings.js';
import { createClientDeviceId } from './host-bridge.js';
import { LocalPermissionStore } from './local-permissions.js';
import { NotificationDecider, NotificationPreferencesStore } from './notifications.js';
import { PluginHost } from './plugin-sdk.js';
import { readAudioFileAsDataUrl, readSoundBase64 } from './sound-assets.js';
import { detectSetupWizardMode, runDesktopSetupWizard } from './setup-wizard.js';
import { StreamEventCoalescer } from './stream-coalescer.js';
import { getTailcatBinaryName, TailcatManager } from './tailcat.js';
import { ToastWindowManager } from './toast-window.js';
import { normalizeDesktopLang } from './i18n.js';
import { resolveIconAsset, TrayBadgeCoordinator, type TrackedTrayAgent } from './tray-menu.js';
import { WindowStateStore } from './window-state.js';
import type { DesktopMainRuntime } from './bootstrap/runtime.js';
import { desktopPlatform, resolveAssetsRoot, resolveExistingDir } from './bootstrap/helpers.js';
import { initNotificationHelpers } from './bootstrap/notifications-tray.js';
import { initHostAndCuaSubsystems } from './bootstrap/host-cua-bridge.js';
import { registerRokbotProtocols } from './bootstrap/protocols.js';
import { initPopoutAndSpotlightWindows } from './bootstrap/windows-popout-spotlight.js';
import { initOverlayAndTeachWindows } from './bootstrap/windows-overlay-teach.js';
import { registerAppHostWindowIpc } from './bootstrap/ipc-app-host-window.js';
import { registerOverlayAndMediaIpc } from './bootstrap/ipc-overlays-media.js';
import { registerFilesPluginsWorkbenchIpc } from './bootstrap/ipc-files-plugins-workbench.js';
import { createAndWireMainWindow } from './bootstrap/main-window.js';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'rokbot-app',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
  {
    scheme: 'rokbot-host',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
  {
    scheme: 'rokbot-canvas',
    privileges: { standard: true, secure: true, supportFetchAPI: false, allowServiceWorkers: false },
  },
]);

async function main(): Promise<void> {
app.setName('RokBot');

if (process.platform === 'win32') {
    app.setAppUserModelId('com.cosfoc.rokbot.desktop');
    // Prevent Chromium WebRTC APM from lowering the Windows WASAPI microphone input slider.
    appendChromiumFeatureSwitch(app.commandLine, 'disable-features', 'WebRtcAllowInputVolumeAdjustment');
  }

const setupMode = detectSetupWizardMode(process.argv);

if (setupMode) {
    const tempSetupData = path.join(os.tmpdir(), `rokbot-setup-runtime-${process.pid}`);
    app.setPath('userData', tempSetupData);
    await app.whenReady();
    const setupAssetsDir =
      (await resolveExistingDir([
        process.env.ROKBOT_ASSETS_DIR ?? '',
        path.join(app.getAppPath(), 'assets'),
        path.join(__dirname, '..', '..', 'assets'),
        path.join(__dirname, '..', '..', '..', 'packages', 'design-tokens', 'assets'),
      ])) ?? resolveAssetsRoot();
    await runDesktopSetupWizard({
      mode: setupMode,
      argv: process.argv,
      assetsDir: setupAssetsDir,
      tempUserDataDir: tempSetupData,
    });
    return;
  }

if (process.env.ROKBOT_USER_DATA_DIR?.trim()) {
    app.setPath('userData', path.resolve(process.env.ROKBOT_USER_DATA_DIR.trim()));
  } else {
    // Isolate cleanroom desktop state from old patched RokBot (`RokBot` / `RokBot Local`).
    app.setPath('userData', path.join(app.getPath('appData'), 'RokBotDesktop'));
  }

const preReadyUserDataDir = app.getPath('userData');

const runtimeSettingsStore = new DesktopRuntimeSettingsStore(
    path.join(preReadyUserDataDir, 'desktop-settings.json'),
  );

if (!runtimeSettingsStore.get().hardwareAccelerationEnabled) {
    app.disableHardwareAcceleration();
  }

const gotLock = app.requestSingleInstanceLock();

if (!gotLock) {
    app.quit();
    return;
  }

app.setAsDefaultProtocolClient('rokbot-local');

app.setAsDefaultProtocolClient('rokbot');

  const rt = {} as DesktopMainRuntime;
rt.mainWindow = null;

rt.spotlightWindow = null;

rt.spotlightWidth = 640;

rt.spotlightHeight = 172;

rt.spotlightDragSession = null;

rt.desktopMountWindow = null;

rt.desktopMountMenuOpen = false;

rt.desktopMountOrbAnchor = null;

rt.desktopMountDragSession = null;

rt.callBarWindow = null;

rt.teachBarWindow = null;

rt.teachAnnotateWindow = null;

rt.teachBarAnchor = null;

rt.teachBarDragSession = null;

rt.teachShortcutsRegistered = false;

rt.currentTeachBarState = { visible: false };

rt.currentTeachAnnotateState = { visible: false };

rt.cuaIndicatorWindow = null;

rt.floatingApprovalWindow = null;

rt.desktopMountSuspendedBySpotlight = false;

rt.spotlightHiddenForScreenPick = false;

rt.spotlightShouldRestoreOnPickCancel = false;

rt.screenPickOverlays = new Map<string, BrowserWindow>();

rt.cuaEscRegistered = false;

rt.cuaIndicatorShowGen = 0;

rt.callBarAnchor = null;

rt.callBarVerticalAlign = 'top';

rt.callBarDragSession = null;

rt.sharedBrowserLoginWindow = null;

rt.currentSpotlightShortcut = rt.runtimeSettingsStore.getSpotlightShortcut() || defaultSpotlightShortcut(process.platform);

rt.currentFloatingApprovalState = {
    visible: false,
  };

rt.currentDesktopMountState = {
    visible: false,
    agentId: rt.runtimeSettingsStore.getDesktopMount().agentId,
    x: rt.runtimeSettingsStore.getDesktopMount().x,
    y: rt.runtimeSettingsStore.getDesktopMount().y,
  };

rt.currentCallBarState = { visible: false };

rt.attachmentStaging = new AttachmentStagingManager({
    baseDir: path.join(preReadyUserDataDir, 'staged-attachments'),
  });

rt.popoutWindows = new Map<string, BrowserWindow>();

rt.workbenchPopoutWindows = new Map<string, { win: BrowserWindow; title?: string }>();

rt.trayController = null;

rt.isQuitting = false;

rt.pendingDeepLink = null;

rt.currentBadgeCount = 0;

rt.currentAccountIsAdmin = false;

rt.currentLanguage = rt.runtimeSettingsStore.getLanguage() ?? normalizeDesktopLang(app.getLocale());

rt.currentViewingAgentId = null;

rt.latestHostStreamOpen = true;

rt.blurIdleTimer = null;

let winFocusTopTimer: ReturnType<typeof setTimeout> | null = null;

let winFocusRetryTimer: ReturnType<typeof setTimeout> | null = null;

rt.clearWinFocusTimers = () => {
    if (winFocusTopTimer) {
      clearTimeout(winFocusTopTimer);
      winFocusTopTimer = null;
    }
    if (winFocusRetryTimer) {
      clearTimeout(winFocusRetryTimer);
      winFocusRetryTimer = null;
    }
  };

rt.trayBadgeCoordinator = new TrayBadgeCoordinator();

rt.trackedTrayAgents = new Map<string, TrackedTrayAgent>();

rt.currentAttentionBots = [];

rt.lastAppliedBadgeCount = null;

rt.lastTraySignature = '';

rt.lastDockMenuSignature = '';

rt.cachedOpenAtLogin = null;

rt.winBadgeImageCache = new Map<number, Electron.NativeImage | null>();

const initialArgLink = findDeepLinkInArgv(process.argv);

if (initialArgLink) {
    rt.pendingDeepLink = parseDeepLink(initialArgLink);
  }

rt.broadcastToAllRenderers = (channel: string, ...args: unknown[]) => {
    let targetAgentId: string | null = null;
    if (channel === IPC.HOST_STREAM_EVENT && args[0] && typeof args[0] === 'object') {
      const evt = (args[0] as { event?: { channel?: string; payload?: unknown } }).event;
      if (
        (evt?.channel === 'transcript' || evt?.channel === 'reasoning') &&
        evt.payload &&
        typeof evt.payload === 'object'
      ) {
        const aid = (evt.payload as { agentId?: unknown }).agentId;
        if (typeof aid === 'string' && aid) targetAgentId = aid;
      }
    }
    for (const win of BrowserWindow.getAllWindows()) {
      if (win.isDestroyed()) continue;
      if (channel === IPC.HOST_STREAM_EVENT) {
        if (win === rt.spotlightWindow && !win.isVisible()) continue;
        if (targetAgentId) {
          let isOtherPopout = false;
          for (const [popAgentId, pw] of rt.popoutWindows.entries()) {
            if (pw === win && popAgentId !== targetAgentId) {
              isOtherPopout = true;
              break;
            }
          }
          if (isOtherPopout) continue;
        }
      }
      win.webContents.send(channel, ...args);
    }
  };

rt.streamEventCoalescer = new StreamEventCoalescer((envelope) => {
    rt.broadcastToAllRenderers(IPC.HOST_STREAM_EVENT, envelope);
  }, 16);

rt.getWindowStateSnapshot = (win: BrowserWindow | null): WindowStateSnapshot => ({
    isMaximized: win && !win.isDestroyed() ? win.isMaximized() : false,
    isFullscreen: win && !win.isDestroyed() ? win.isFullScreen() : false,
    isFocused: win && !win.isDestroyed() ? win.isFocused() : false,
    platform: desktopPlatform(),
  });

rt.pushWindowState = (win: BrowserWindow | null) => {
    if (!win || win.isDestroyed()) return;
    win.webContents.send(IPC.WINDOW_STATE_CHANGED, rt.getWindowStateSnapshot(win));
  };

rt.showAndFocusMainWindow = () => {
    if (!rt.mainWindow || rt.mainWindow.isDestroyed()) return;
    if (rt.mainWindow.isMinimized()) rt.mainWindow.restore();
    if (process.platform === 'win32') {
      rt.clearWinFocusTimers();
      rt.mainWindow.show();
      rt.mainWindow.setAlwaysOnTop(true, 'screen-saver');
      rt.mainWindow.moveTop();
      rt.mainWindow.focus();
      rt.mainWindow.webContents.focus();
      winFocusRetryTimer = setTimeout(() => {
        winFocusRetryTimer = null;
        if (rt.mainWindow && !rt.mainWindow.isDestroyed()) {
          rt.mainWindow.moveTop();
          rt.mainWindow.focus();
          rt.mainWindow.webContents.focus();
        }
      }, 40);
      winFocusRetryTimer.unref?.();
      winFocusTopTimer = setTimeout(() => {
        winFocusTopTimer = null;
        if (rt.mainWindow && !rt.mainWindow.isDestroyed()) {
          rt.mainWindow.setAlwaysOnTop(false);
        }
      }, 200);
      winFocusTopTimer.unref?.();
    } else if (process.platform === 'darwin') {
      app.show();
      app.focus({ steal: true });
      rt.mainWindow.show();
      rt.mainWindow.moveTop();
      rt.mainWindow.focus();
      rt.mainWindow.webContents.focus();
    } else {
      rt.mainWindow.show();
      rt.mainWindow.moveTop();
      rt.mainWindow.focus();
      rt.mainWindow.webContents.focus();
    }
  };

rt.openDeepLinkInMainWindow = (link: DesktopDeepLink) => {
    rt.showAndFocusMainWindow();
    if (rt.mainWindow && !rt.mainWindow.isDestroyed() && !rt.mainWindow.webContents.isLoadingMainFrame()) {
      rt.mainWindow.webContents.send(IPC.NAV_DEEP_LINK, link);
    } else {
      rt.pendingDeepLink = link;
    }
  };

app.on('open-url', (event, url) => {
    event.preventDefault();
    const parsed = parseDeepLink(url);
    if (!parsed) return;
    rt.openDeepLinkInMainWindow(parsed);
  });

app.on('second-instance', (_event, argv) => {
    const raw = findDeepLinkInArgv(argv);
    const parsed = raw ? parseDeepLink(raw) : null;
    if (parsed) {
      rt.openDeepLinkInMainWindow(parsed);
    } else {
      rt.showAndFocusMainWindow();
    }
  });

rt.userDataDir = app.getPath('userData');

rt.assetsDir = (await resolveExistingDir([
      process.env.ROKBOT_ASSETS_DIR ?? '',
      path.join(app.getAppPath(), 'assets'),
      path.join(__dirname, '..', '..', 'assets'),
      path.join(__dirname, '..', '..', '..', 'packages', 'design-tokens', 'assets'),
    ])) ?? resolveAssetsRoot();

rt.soundsDir = path.join(rt.assetsDir, 'sounds');

rt.credentialStore = new CredentialStore({
    filePath: path.join(rt.userDataDir, 'accounts.json'),
    cipher: safeStorage,
  });

await rt.credentialStore.load();

rt.localPermissions = new LocalPermissionStore({
    baseDir: path.join(rt.userDataDir, 'local-exec'),
    defaultPermission: 'ask',
  });

await rt.localPermissions.load();

rt.notificationPrefsStore = new NotificationPreferencesStore(path.join(rt.userDataDir, 'notifications.json'));

const initialNotifPrefs = await rt.notificationPrefsStore.load();

rt.notificationDecider = new NotificationDecider({
    prefs: initialNotifPrefs,
    isWindowFocusedFn: () =>
      Boolean(
        (rt.mainWindow && !rt.mainWindow.isDestroyed() && rt.mainWindow.isFocused() && rt.mainWindow.isVisible()) ||
          Array.from(rt.popoutWindows.values()).some(
            (w) => !w.isDestroyed() && w.isVisible() && w.isFocused(),
          ),
      ),
  });

rt.windowStateStore = new WindowStateStore(path.join(rt.userDataDir, 'window-state.json'));

rt.pluginHost = new PluginHost(path.join(rt.userDataDir, 'plugins'));

rt.clientDeviceId = createClientDeviceId(rt.userDataDir);

const unpackedAssetsDir = rt.assetsDir.replace(/([\\/])app\.asar([\\/]|$)/i, '$1app.asar.unpacked$2');

rt.tailcat = new TailcatManager({
    binaryPath: process.env.ROKBOT_TAILCAT_BIN,
    stateDir: path.join(rt.userDataDir, 'tailcat'),
    enabled: rt.runtimeSettingsStore.getTailcatEnabled(),
    extraCandidatePaths: [
      path.join(unpackedAssetsDir, 'bin', getTailcatBinaryName()),
    ],
  });

rt.activeNotifications = new Set<Notification>();

rt.toastManager = new ToastWindowManager({
    appIconPath: resolveIconAsset(rt.assetsDir, 'rokbot-icon-128.png'),
  });

rt.toastManager.setLanguage(rt.currentLanguage);

rt.openAgentInMainWindow = (agentId: string, title?: string) => {
    rt.openDeepLinkInMainWindow({
      kind: 'agent',
      agentId,
      ...(title ? { title } : {}),
    });
  };

rt.readSoundPayloadForRenderer = async (soundName: SoundName): Promise<string> => {
    if (soundName === 'custom') {
      const customPath = rt.notificationPrefsStore.getSync().customSoundPath;
      if (customPath) {
        const dataUrl = await readAudioFileAsDataUrl(customPath).catch(() => '');
        if (dataUrl) return dataUrl;
      }
      return readSoundBase64(rt.soundsDir, 'ping-1-open-blip').catch(() => '');
    }
    return readSoundBase64(rt.soundsDir, soundName).catch(() => '');
  };

  initNotificationHelpers(rt);
  await initHostAndCuaSubsystems(rt);
  registerRokbotProtocols(rt);
  initPopoutAndSpotlightWindows(rt);
  initOverlayAndTeachWindows(rt);
  registerAppHostWindowIpc(rt);
  registerOverlayAndMediaIpc(rt);
  await registerFilesPluginsWorkbenchIpc(rt);
  await createAndWireMainWindow(rt);
}

main().catch((err) => {
  console.error('RokBot desktop failed to start:', err);
  app.quit();
});
