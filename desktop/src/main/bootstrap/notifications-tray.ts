import { nativeImage, Notification, session } from 'electron';
import path from 'node:path';
import { IPC } from '../../shared/ipc-channels.js';
import { parseDeepLink } from '../deep-link.js';
import { playSoundNative, type NotificationDecision } from '../notifications.js';
import { normalizeCookieOrigin, PluginSessionCookieJar } from '../plugin-session.js';
import { buildTrayStateSignature } from '../stream-coalescer.js';
import { deriveTrayAttentionBots, resolveIconAsset } from '../tray-menu.js';
import type { DesktopMainRuntime } from './runtime.js';
import { isHeadlessSmoke, desktopPlatform } from './helpers.js';

export function initNotificationHelpers(rt: DesktopMainRuntime): void {
  const resolveTrackedAgentIdByTitle = (title: string): string | undefined => {
      const normTitle = title.trim().toLowerCase();
      if (!normTitle) return undefined;
      const sepChars = new Set([' ', '·', ':', '：', '-', '—']);
      let bestId: string | undefined;
      let bestLen = 0;
      for (const a of rt.trackedTrayAgents.values()) {
        const n = (a.name || '').trim().toLowerCase();
        if (!n) continue;
        if (normTitle === n) return a.id;
        if (n.length > bestLen && normTitle.startsWith(n) && normTitle.length > n.length) {
          if (sepChars.has(normTitle[n.length]!)) {
            bestId = a.id;
            bestLen = n.length;
          }
        }
      }
      return bestId;
    };

  rt.activeIncomingCallAlert = null;

  rt.dismissIncomingCallAlert = (callId?: string) => {
      if (rt.activeIncomingCallAlert && (!callId || rt.activeIncomingCallAlert.callId === callId)) {
        try {
          rt.activeIncomingCallAlert.notif?.close();
        } catch {
          // ignore
        }
        rt.activeIncomingCallAlert = null;
      }
      if (rt.mainWindow && !rt.mainWindow.isDestroyed()) {
        try {
          rt.mainWindow.flashFrame(false);
        } catch {
          // ignore
        }
      }
    };

  rt.dispatchNativeNotification = async (decision: NotificationDecision): Promise<void> => {
      const openDecisionTarget = () => {
        const parsedLink = decision.deepLink ? parseDeepLink(decision.deepLink) : null;
        if (parsedLink?.kind === 'plugin') {
          rt.openDeepLinkInMainWindow(parsedLink);
          if (decision.title.trim()) rt.toastManager.dismissByTitle(decision.title.trim());
          return;
        }
        if (decision.agentId?.toLowerCase() === 'agy-remote') {
          rt.openDeepLinkInMainWindow({
            kind: 'plugin',
            pluginId: 'agy-remote',
            tabId: 'agy-remote',
            query: {},
          });
          if (decision.title.trim()) rt.toastManager.dismissByTitle(decision.title.trim());
          return;
        }
        let targetAgentId =
          decision.agentId && decision.agentId.toLowerCase() !== 'system'
            ? decision.agentId
            : undefined;
        if (!targetAgentId && parsedLink?.kind === 'agent' && parsedLink.agentId.toLowerCase() !== 'system') {
          targetAgentId = parsedLink.agentId;
        }
        if (!targetAgentId) {
          targetAgentId =
            rt.notificationDecider.resolveAgentIdByName(decision.title) ??
            resolveTrackedAgentIdByTitle(decision.title);
        }

        const trimmedTitle = decision.title.trim();
        const lowerTitle = trimmedTitle.toLowerCase();
        const isGenericTitle =
          !trimmedTitle ||
          lowerTitle === 'rokbot' ||
          lowerTitle === 'rokbot test notification' ||
          lowerTitle === 'rokbot 测试通知' ||
          lowerTitle === 'rokbot 通知测试';

        // CRITICAL: focus & navigate mainWindow FIRST while the clicked toast still owns foreground rights.
        if (targetAgentId) {
          rt.openAgentInMainWindow(targetAgentId, trimmedTitle || undefined);
        } else if (parsedLink && !(parsedLink.kind === 'agent' && parsedLink.agentId.toLowerCase() === 'system')) {
          rt.openDeepLinkInMainWindow(parsedLink);
        } else if (!isGenericTitle) {
          rt.openAgentInMainWindow('', trimmedTitle);
        } else {
          rt.showAndFocusMainWindow();
        }

        if (targetAgentId) {
          const tracked = rt.trackedTrayAgents.get(targetAgentId);
          if (tracked) {
            tracked.hasUnread = false;
            tracked.unreadCount = 0;
          }
          rt.toastManager.dismissByAgent(targetAgentId);
          rt.syncTrackedAgentAttention();
        } else if (trimmedTitle) {
          rt.toastManager.dismissByTitle(trimmedTitle);
        }
      };

      let shownCustomToast = false;
      if (!isHeadlessSmoke) {
        try {
          rt.toastManager.show({
            id: decision.messageId || (decision.agentId ? `${decision.agentId}-${decision.kind}-${Date.now()}` : undefined),
            title: decision.title,
            body: decision.body,
            agentId: decision.agentId,
            appIconPath: resolveIconAsset(rt.assetsDir, 'rokbot-icon-128.png'),
            onClick: openDecisionTarget,
          });
          shownCustomToast = true;
        } catch {
          shownCustomToast = false;
        }
      }

      if (!shownCustomToast && Notification.isSupported()) {
        const icon = nativeImage.createFromPath(resolveIconAsset(rt.assetsDir, 'rokbot-icon-128.png'));
        const notif = new Notification({
          title: decision.title,
          body: decision.body,
          silent: true,
          urgency: decision.urgency,
          icon: icon.isEmpty() ? undefined : icon,
        });
        rt.activeNotifications.add(notif);
        const releaseNotif = () => {
          rt.activeNotifications.delete(notif);
        };
        notif.on('close', releaseNotif);
        notif.on('failed', releaseNotif);
        notif.on('click', () => {
          releaseNotif();
          openDecisionTarget();
        });
        notif.show();
      }
      if (decision.playSound) {
        const customPath = rt.notificationPrefsStore.getSync().customSoundPath;
        const playedNative = await playSoundNative(
          rt.soundsDir,
          decision.sound,
          desktopPlatform(),
          undefined,
          customPath,
        ).catch(() => false);
        if (!playedNative && rt.mainWindow && !rt.mainWindow.isDestroyed()) {
          const payload = await rt.readSoundPayloadForRenderer(decision.sound);
          if (payload) {
            rt.mainWindow.webContents.send(IPC.NOTIFY_SOUND_RENDERER_PLAY, payload);
          }
        }
      }
    };

  rt.cuaDriverRef = null;

  rt.cuaRelayRef = null;

  rt.agyRemoteServiceRef = null;

  rt.workbenchRemoteServiceRef = null;

  rt.updaterRef = null;

  rt.dockMenuSyncedRef = null;

  rt.syncTrayStatus = () => {
      if (!rt.trayController) return;
      const updState = rt.updaterRef?.getState();
      const cuaStopped = rt.cuaDriverRef?.isEmergencyStopped() ?? false;
      const isUpdating = updState?.status === 'checking' || updState?.status === 'downloading';
      const needsAttention =
        cuaStopped ||
        rt.currentBadgeCount > 0 ||
        rt.currentAttentionBots.length > 0 ||
        updState?.status === 'available' ||
        updState?.status === 'downloaded' ||
        updState?.status === 'error' ||
        !rt.latestHostStreamOpen;

      const isZh = rt.currentLanguage === 'zh-CN';
      const status: 'updating' | 'attention' | 'connected' = isUpdating
        ? 'updating'
        : needsAttention
          ? 'attention'
          : 'connected';
      let detail: string | undefined;
      if (updState?.status === 'downloading') detail = isZh ? '正在下载更新' : 'Downloading update';
      else if (updState?.status === 'downloaded')
        detail = isZh ? `更新已就绪 v${updState.latestVersion ?? ''}`.trim() : `Ready: v${updState.latestVersion ?? ''}`.trim();
      else if (updState?.status === 'available')
        detail = isZh ? `发现新版本 v${updState.latestVersion ?? ''}`.trim() : `Update v${updState.latestVersion ?? ''}`.trim();
      else if (cuaStopped) detail = isZh ? 'CUA 已急停' : 'CUA Halted';
      else if (!rt.latestHostStreamOpen) detail = isZh ? '重新连接中' : 'Reconnecting';
      else if (rt.currentAttentionBots.length > 0)
        detail = isZh ? `${rt.currentAttentionBots.length} 个待处理` : `${rt.currentAttentionBots.length} active`;

      const showBadge = rt.notificationPrefsStore.getSync().showBadge !== false;
      const trayPatch = {
        status,
        detail,
        updateAvailable: Boolean(updState?.available),
        updateReadyToInstall: updState?.status === 'downloaded',
        badgeCount: showBadge ? rt.currentBadgeCount : 0,
        attentionBots: rt.currentAttentionBots,
        language: rt.currentLanguage,
        isAdmin: rt.currentAccountIsAdmin,
        desktopMountVisible: rt.currentDesktopMountState.visible,
        spotlightShortcut: rt.currentSpotlightShortcut,
      };
      const nextSig = buildTrayStateSignature(trayPatch);
      if (nextSig === rt.lastTraySignature) return;
      rt.lastTraySignature = nextSig;
      rt.trayController.updateState(trayPatch);
      rt.dockMenuSyncedRef?.();
    };

  rt.syncTrackedAgentAttention = () => {
      rt.currentAttentionBots = deriveTrayAttentionBots(rt.trackedTrayAgents.values(), 3, rt.currentLanguage);
      let totalUnread = 0;
      for (const a of rt.trackedTrayAgents.values()) {
        if (a.isHiddenFromSidebar) continue;
        if (typeof a.unreadCount === 'number' && a.unreadCount > 0) {
          totalUnread += Math.floor(a.unreadCount);
        } else if (a.hasUnread || a.pendingApproval) {
          totalUnread += 1;
        }
      }
      rt.applyBadgeCount(rt.trayBadgeCoordinator.setFromSseAgents(totalUnread));
    };

  rt.resetAccountTrayState = () => {
      rt.notificationDecider.resetAccountState();
      rt.trayBadgeCoordinator.reset();
      rt.trackedTrayAgents.clear();
      rt.currentAttentionBots = [];
      rt.applyBadgeCount(0);
    };

  rt.hostSettingsPermSyncSeq = 0;

  rt.pluginCookieJar = new PluginSessionCookieJar({
      filePath: path.join(rt.userDataDir, 'plugin-session-cookies.json'),
    });

  rt.pluginCookieJar.loadSync();

  rt.recentDownloadedPaths = new Set<string>();

  rt.recordDownloadedPath = (rawPath: string) => {
      const abs = path.resolve(rawPath);
      if (rt.recentDownloadedPaths.has(abs)) rt.recentDownloadedPaths.delete(abs);
      rt.recentDownloadedPaths.add(abs);
      while (rt.recentDownloadedPaths.size > 200) {
        const oldest = rt.recentDownloadedPaths.values().next().value;
        if (oldest === undefined) break;
        rt.recentDownloadedPaths.delete(oldest);
      }
    };

  rt.isLocalAgyUrl = (rawUrl: string): boolean => {
      const proxyUrl = rt.agyRemoteServiceRef?.getStatus().proxyUrl;
      if (!proxyUrl) return false;
      const reqOrigin = normalizeCookieOrigin(rawUrl);
      const proxyOrigin = normalizeCookieOrigin(proxyUrl);
      return Boolean(reqOrigin && proxyOrigin && reqOrigin === proxyOrigin);
    };
}
