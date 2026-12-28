import Foundation
import Network
import SwiftUI
#if os(iOS) && canImport(AVFoundation)
import AVFoundation
#endif

extension AppSessionViewModel {
    // MARK: - Refresh & Lifecycle

    public func cachedTranscriptTail(for agentId: String) -> [TranscriptEntry]? {
        guard let list = transcriptTailCache[agentId], !list.isEmpty else { return nil }
        return list
    }

    public func updateTranscriptTailCache(agentId: String, entries: [TranscriptEntry], maxEntries: Int = 80) {
        let cleaned = entries.filter { !$0.id.hasPrefix("local-") }
        guard !cleaned.isEmpty else { return }
        let capped = cleaned.count > maxEntries ? Array(cleaned.suffix(maxEntries)) : cleaned
        transcriptTailCache[agentId] = capped
    }

    func mergeTranscriptEventIntoCache(_ event: HostSSEEvent, maxEntries: Int = 80) {
        let payload = event.payload
        guard let agentId = payload["agentId"]?.text ?? payload["activeAgentId"]?.text, !agentId.isEmpty else {
            return
        }
        let type = (payload["type"]?.text ?? "").lowercased()
        let hostId = hostProfile?.hostId ?? ""
        var updated: [TranscriptEntry]?

        switch type {
        case "snapshot":
            if let arr = payload["entries"]?.array {
                let parsed = arr.compactMap { TranscriptNormaliser.normalise($0) }.filter { !$0.id.hasPrefix("local-") }
                let capped = parsed.count > maxEntries ? Array(parsed.suffix(maxEntries)) : parsed
                transcriptTailCache[agentId] = capped
                updated = capped
            }
        case "removed":
            let ids = Set((payload["entryIds"]?.array ?? payload["ids"]?.array ?? []).compactMap(\.text))
            if !ids.isEmpty, var existing = transcriptTailCache[agentId] {
                existing.removeAll { ids.contains($0.id) }
                transcriptTailCache[agentId] = existing
                updated = existing
            }
        case "appended", "updated":
            guard let entryJson = payload["entry"],
                  let entry = TranscriptNormaliser.normalise(entryJson),
                  !entry.id.hasPrefix("local-") else {
                return
            }
            if entry.isStreaming {
                // Fast path for live streaming deltas: update in-place without O(n log n) sorting or disk SQLite writes.
                if var list = transcriptTailCache[agentId],
                   let idx = list.firstIndex(where: { $0.id == entry.id }) {
                    list[idx] = entry
                    transcriptTailCache[agentId] = list
                    return
                }
                var list = transcriptTailCache[agentId] ?? []
                list.append(entry)
                if list.count > maxEntries {
                    list = Array(list.suffix(maxEntries))
                }
                transcriptTailCache[agentId] = list
                return
            }
            var list = (transcriptTailCache[agentId] ?? []).filter { !$0.id.hasPrefix("local-") }
            if let idx = list.firstIndex(where: { $0.id == entry.id }) {
                list[idx] = entry
            } else {
                list.append(entry)
            }
            list.sort { lhs, rhs in
                let ls = lhs.seq ?? .infinity
                let rs = rhs.seq ?? .infinity
                if ls != rs { return ls < rs }
                return lhs.timestampMs < rhs.timestampMs
            }
            if list.count > maxEntries {
                list = Array(list.suffix(maxEntries))
            }
            transcriptTailCache[agentId] = list
            updated = list
        default:
            break
        }

        if let updated, !hostId.isEmpty {
            let storeRef = store
            Task.detached(priority: .utility) {
                try? await storeRef.saveTail(updated, hostId: hostId, agentId: agentId)
            }
        }
    }

    func prefetchAgentTailReadOnlyIfStale(agent: AgentSummary) {
        let agentId = agent.id
        guard !agentId.isEmpty, agentId != activeChatAgentId, isPaired else { return }
        let cached = transcriptTailCache[agentId] ?? []
        let lastMsgAt = agent.lastMessageAt ?? 0
        let newestCachedTs = cached.map(\.timestampMs).max() ?? 0
        let isStale = agent.hasUnread
            || agent.unreadCount > 0
            || (lastMsgAt > 0 && (cached.isEmpty || lastMsgAt > newestCachedTs + 1000))
        guard isStale else { return }
        let now = Date()
        if let prev = tailPrefetchTimestamps[agentId], now.timeIntervalSince(prev) < 4 {
            return
        }
        guard tailPrefetchInFlight.insert(agentId).inserted else { return }
        tailPrefetchTimestamps[agentId] = now
        let reqEpoch = sessionEpoch
        let hostId = hostProfile?.hostId ?? ""
        Task { [weak self] in
            guard let self else { return }
            defer { self.tailPrefetchInFlight.remove(agentId) }
            guard let page = try? await self.http.getAgentTranscriptWindow(id: agentId, limit: 30),
                  !page.entries.isEmpty,
                  self.sessionEpoch == reqEpoch else { return }
            self.updateTranscriptTailCache(agentId: agentId, entries: page.entries)
            if !hostId.isEmpty, let merged = self.transcriptTailCache[agentId] {
                let storeRef = self.store
                Task.detached(priority: .utility) {
                    try? await storeRef.saveTail(merged, hostId: hostId, agentId: agentId)
                }
            }
        }
    }

    public func refreshAll() async {
        guard isPaired else { return }
        let reqEpoch = sessionEpoch
        do {
            // Phase 1 (critical): fetch roster first; secondary status/settings timeouts must not drop agents.
            async let agentsTask = http.listAgents()
            async let statusTask = try? http.getConnectStatus()
            async let settingsTask = try? http.getHostSettings()

            let agents = try await agentsTask
            let status = await statusTask
            let settings = await settingsTask
            guard reqEpoch == sessionEpoch else { return }
            foregroundRetryTask?.cancel()
            foregroundRetryTask = nil
            if let status {
                self.needsModel = status.needsModel
                await self.syncTailcatFromStatus(status)
            }
            if self.isTailcatActive {
                self.routeMode = await self.tailcat.routeLabel(
                    hasConfiguredLink: self.hostProfile?.tailcatLink != nil,
                    preferTailcat: self.hostProfile?.preferTailcat ?? true
                )
            } else {
                self.routeMode = await http.lastRouteHeader ?? self.routeMode
            }
            self.isSnapshotStale = false
            self.markConnectionHealthy()
            if let settings {
                self.globalAvatarStyle = settings.defaultBotAvatarStyle
                try? await store.saveGlobalAvatarStyle(settings.defaultBotAvatarStyle)
                if let hostHaptics = settings.raw["hapticFeedbackEnabled"]?.bool {
                    self.hapticsEnabled = hostHaptics
                    RokBotHaptics.isEnabled = hostHaptics
                    try? await store.saveHapticsEnabled(hostHaptics)
                }
                if let hostBotColor = settings.raw["botColorInChatEnabled"]?.bool {
                    self.botColorInChat = hostBotColor
                    try? await store.saveBotColorInChat(hostBotColor)
                }
                if let hostStreaming = settings.raw["streamingReplies"]?.bool {
                    self.streamingReplies = hostStreaming
                    try? await store.saveStreamingReplies(hostStreaming)
                }
                let interimMainId = settings.raw["mainAgentId"]?.text
                await home.applyFreshData(agents: agents, settings: settings, mainAgentId: interimMainId)
                let effective = self.effectiveLocaleCode
                let syncKey = "\(self.hostProfile?.hostId ?? ""):\(effective)"
                if settings.raw["osLocale"]?.text != effective, self.lastSyncedHostLocaleKey != syncKey {
                    self.lastSyncedHostLocaleKey = syncKey
                    Task { _ = try? await self.http.setHostSettings(["osLocale": .string(effective)]) }
                }
            } else {
                await home.applyFreshData(agents: agents, settings: home.settings, mainAgentId: home.mainAgentId)
            }
            scheduleSnapshotSave()

            if activeChatAgentId == nil {
                let topUnread = agents
                    .filter { $0.hasUnread || $0.unreadCount > 0 }
                    .sorted { ($0.lastMessageAt ?? 0) > ($1.lastMessageAt ?? 0) }
                    .prefix(2)
                for ag in topUnread {
                    prefetchAgentTailReadOnlyIfStale(agent: ag)
                }
            }

            // Phase 2 (deferred): secondary metadata loaded asynchronously without blocking chat opening.
            deferredRefreshTask?.cancel()
            deferredRefreshTask = Task { [weak self] in
                try? await Task.sleep(nanoseconds: 180_000_000)
                guard let self, !Task.isCancelled, self.sessionEpoch == reqEpoch, self.isPaired else { return }
                async let profileTask = try? self.http.getProfile()
                async let notifsTask = try? self.http.getNotifications()
                async let mainAgentTask = try? self.http.getMainAgentId()
                async let notifSettingsTask = try? self.http.fetchNotificationSettings()

                let (prof, notifs, fetchedMainId, fetchedNotifSettings) = await (profileTask, notifsTask, mainAgentTask, notifSettingsTask)
                guard !Task.isCancelled, self.sessionEpoch == reqEpoch else { return }
                if let fetchedNotifSettings {
                    self.onHostNotificationSettingsLoaded?(fetchedNotifSettings)
                }
                if let prof {
                    let unwrapped = prof["profile"] ?? prof
                    let resolvedDisplay = unwrapped["displayName"]?.text?.trimmingCharacters(in: .whitespacesAndNewlines)
                    let resolvedUsername = unwrapped["username"]?.text?.trimmingCharacters(in: .whitespacesAndNewlines)
                    let resolvedRole = unwrapped["role"]?.text?.trimmingCharacters(in: .whitespacesAndNewlines)
                    self.profileDisplayName = (resolvedDisplay?.isEmpty == false ? resolvedDisplay : nil)
                        ?? self.hostProfile?.user?.displayName
                    self.profileAvatarDataUrl = unwrapped["avatarDataUrl"]?.text
                    if var hp = self.hostProfile {
                        let prevUser = hp.user
                        hp.user = PairUser(
                            id: unwrapped["id"]?.text ?? prevUser?.id,
                            username: (resolvedUsername?.isEmpty == false ? resolvedUsername : nil) ?? prevUser?.username,
                            displayName: self.profileDisplayName ?? prevUser?.displayName,
                            role: (resolvedRole?.isEmpty == false ? resolvedRole : nil) ?? prevUser?.role
                        )
                        self.hostProfile = hp
                        try? await self.store.saveHostProfile(hp)
                    }
                } else {
                    self.profileDisplayName = self.hostProfile?.user?.displayName
                }
                if let notifs {
                    self.notifications = notifs
                    for n in notifs where n.read != true && !self.isNotificationWatermarked(n) {
                        self.unreadNotificationIds.insert(n.id)
                    }
                    self.pruneUnreadAgainstWatermark()
                }
                if let fetchedMainId {
                    await self.home.applyFreshData(agents: self.home.agents, settings: self.home.settings, mainAgentId: fetchedMainId)
                }
                await self.syncCurrentAccountToStore()
                await self.refreshPluginRuntime()
                await self.loadModelSummary()
                await self.loadActivityInbox()
                self.scheduleSnapshotSave()
                await self.processOutboxQueue(ignoreBackoff: true)
            }
        } catch {
            // Keep cached snapshot on failure and retry quickly if still foreground.
            if isForegroundScene {
                scheduleForegroundRefreshRetry()
            }
        }
    }

    func scheduleForegroundRefreshRetry(attempt: Int = 0) {
        let delays: [UInt64] = [700_000_000, 1_500_000_000, 3_000_000_000, 5_000_000_000]
        guard attempt < delays.count else { return }
        foregroundRetryTask?.cancel()
        let delayNs = delays[attempt]
        let reqEpoch = sessionEpoch
        foregroundRetryTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: delayNs)
            guard let self, !Task.isCancelled, self.isForegroundScene, self.isPaired, self.sessionEpoch == reqEpoch else { return }
            if attempt >= 1 {
                await self.http.resetConnectionsForForegroundResume()
                if self.connectionState != .connected {
                    await self.mainSSE?.resume(resetSession: true)
                    await self.notifSSE?.resume(resetSession: true)
                }
            }
            await self.refreshAll()
            if self.isSnapshotStale && attempt + 1 < delays.count {
                self.scheduleForegroundRefreshRetry(attempt: attempt + 1)
            }
        }
    }

    struct NetworkPathSignature: Equatable {
        let status: NWPath.Status
        let interfaces: [NWInterface.InterfaceType]
        let isExpensive: Bool
        let isConstrained: Bool

        init(path: NWPath) {
            self.status = path.status
            self.interfaces = path.availableInterfaces.map(\.type)
            self.isExpensive = path.isExpensive
            self.isConstrained = path.isConstrained
        }
    }

    public func evaluateOfflineGrace(state: SSEConnectionState, isStale: Bool, isForeground: Bool) {
        guard isForeground else {
            offlineGraceTask?.cancel()
            offlineGraceTask = nil
            shouldShowOfflineUI = false
            return
        }
        if state == .connected {
            if !isManualReconnecting && lastReconnectError == nil {
                offlineGraceTask?.cancel()
                offlineGraceTask = nil
                shouldShowOfflineUI = false
            }
            return
        }
        if isManualReconnecting || lastReconnectError != nil {
            offlineGraceTask?.cancel()
            offlineGraceTask = nil
            shouldShowOfflineUI = true
            return
        }
        if !isStale && state == .connecting {
            offlineGraceTask?.cancel()
            offlineGraceTask = nil
            shouldShowOfflineUI = false
            return
        }
        if state == .paused {
            return
        }
        if offlineGraceTask == nil && !shouldShowOfflineUI {
            let graceNs = UInt64(Self.foregroundOfflineGraceSeconds * 1_000_000_000)
            offlineGraceTask = Task { [weak self] in
                try? await Task.sleep(nanoseconds: graceNs)
                guard !Task.isCancelled, let self else { return }
                self.offlineGraceTask = nil
                if self.isForegroundScene && (self.connectionState != .connected || self.isSnapshotStale) {
                    self.shouldShowOfflineUI = true
                }
            }
        }
    }

    func markConnectionHealthy() {
        offlineGraceTask?.cancel()
        offlineGraceTask = nil
        isManualReconnecting = false
        lastReconnectError = nil
        shouldShowOfflineUI = false
    }

    public static func humanizeReconnectError(_ error: Error) -> String {
        if let rokErr = error as? RokBotError {
            if rokErr.statusCode == 401 || rokErr.statusCode == 403 {
                return L10n.t("登录凭证已失效，请重新登录", "Session expired, please sign in again")
            }
            if let code = rokErr.statusCode {
                return L10n.t("服务器返回 HTTP \(code)", "Host returned HTTP \(code)")
            }
            let msg = rokErr.localizedDescription.trimmingCharacters(in: .whitespacesAndNewlines)
            return msg.isEmpty ? L10n.t("无法连接到 Host", "Unable to reach Host") : String(msg.prefix(120))
        }
        if let urlErr = error as? URLError {
            switch urlErr.code {
            case .timedOut:
                return L10n.t("连接超时", "Connection timed out")
            case .cannotFindHost, .dnsLookupFailed:
                return L10n.t("域名解析失败", "DNS lookup failed")
            case .cannotConnectToHost:
                return L10n.t("服务器拒绝连接或不可达", "Connection refused or unreachable")
            case .notConnectedToInternet, .networkConnectionLost, .dataNotAllowed:
                return L10n.t("当前网络不可用", "Network unavailable")
            case .serverCertificateUntrusted, .serverCertificateHasBadDate, .serverCertificateNotYetValid, .secureConnectionFailed:
                return L10n.t("TLS/证书校验失败", "TLS handshake failed")
            default:
                break
            }
        }
        let msg = error.localizedDescription.trimmingCharacters(in: .whitespacesAndNewlines)
        return msg.isEmpty ? L10n.t("无法连接到 Host", "Unable to reach Host") : String(msg.prefix(120))
    }

    public func handleScenePhase(_ phase: ScenePhase) {
        guard isPaired else { return }
        scenePhaseTask?.cancel()
        scenePhaseTask = nil

        switch phase {
        case .active:
            let wasBackgrounded = backgroundedAt != nil
            let shouldResetSockets = wasBackgrounded
                || Self.shouldResetSocketsOnResume(backgroundedAt: backgroundedAt)
                || connectionState != .connected
            backgroundedAt = nil
            isForegroundScene = true
            evaluateOfflineGrace(state: connectionState, isStale: isSnapshotStale, isForeground: true)
            if shouldResetSockets {
                // Reset synchronously before launching async tasks so ChatView's onChange(scenePhase) uses fresh sockets.
                http.resetConnectionsSync()
            }
            scenePhaseTask = Task { [weak self] in
                guard let self, !Task.isCancelled, self.isForegroundScene else { return }
                var resetSSE = shouldResetSockets
                if !resetSSE {
                    let mainStale = await self.mainSSE?.isStale(maxIdleSeconds: 20) ?? true
                    if mainStale {
                        self.http.resetConnectionsSync()
                        resetSSE = true
                    }
                }
                let finalResetSSE = resetSSE
                guard !Task.isCancelled, self.isForegroundScene else { return }
                async let focusTask: Void = { _ = try? await self.http.setWindowFocused(true) }()
                async let incomingTask: Void = { await self.refreshActiveIncomingCall() }()
                async let mainTask: Void = { await self.mainSSE?.resume(resetSession: finalResetSSE) }()
                async let notifTask: Void = {
                    await self.notifSSE?.setExtraHeaders(["x-rokbot-foreground": "1"], reconnect: false)
                    await self.notifSSE?.resume(resetSession: finalResetSSE)
                }()
                await self.tailcat.resetRecoveryBackoff()
                if let profile = self.hostProfile,
                   profile.preferTailcat,
                   let tc = profile.tailcatLink,
                   !self.isTailcatActive,
                   let directURL = URL(string: profile.gatewayUrl),
                   let token = await self.http.currentToken(),
                   await self.tailcat.isRuntimeAvailable() {
                    self.scheduleTailcatActivation(link: tc, directURL: directURL, token: token, epoch: self.sessionEpoch)
                }
                await self.refreshAll()
                _ = await (focusTask, incomingTask, mainTask, notifTask)
            }
        case .background:
            isForegroundScene = false
            backgroundedAt = Date()
            foregroundRetryTask?.cancel()
            foregroundRetryTask = nil
            offlineGraceTask?.cancel()
            offlineGraceTask = nil
            shouldShowOfflineUI = false
            flushLastEventIdsNow()
            scenePhaseTask = Task { [weak self] in
                guard let self, !Task.isCancelled, !self.isForegroundScene else { return }
                // Pause both SSE streams immediately so iOS doesn't freeze a brand-new half-open socket.
                await self.mainSSE?.pause()
                guard !Task.isCancelled, !self.isForegroundScene else { return }
                await self.notifSSE?.pause()
                guard !Task.isCancelled, !self.isForegroundScene else { return }
                _ = try? await self.http.setWindowFocused(false)
            }
        default:
            break
        }
    }

    public func reconnectNow() {
        guard !isManualReconnecting else { return }
        scenePhaseTask?.cancel()
        scenePhaseTask = nil
        offlineGraceTask?.cancel()
        offlineGraceTask = nil
        isManualReconnecting = true
        lastReconnectError = nil
        shouldShowOfflineUI = true
        scenePhaseTask = Task { [weak self] in
            guard let self else { return }
            await self.http.resetConnectionsForForegroundResume()
            await self.mainSSE?.resume(resetSession: true)
            await self.notifSSE?.resume(resetSession: true)
            let baseURL = await self.http.currentBaseURL() ?? self.hostProfile.flatMap { URL(string: $0.gatewayUrl) }
            guard let targetURL = baseURL else {
                self.isManualReconnecting = false
                let reason = L10n.t("未配置 Host 地址", "No Host URL configured")
                self.lastReconnectError = reason
                self.shouldShowOfflineUI = true
                RokBotHaptics.reject()
                self.showToast(L10n.t("未连接到 Host：\(reason)", "Could not connect to Host: \(reason)"))
                return
            }
            do {
                _ = try await self.http.checkHealth(hostURL: targetURL)
            } catch {
                guard !Task.isCancelled else {
                    self.isManualReconnecting = false
                    return
                }
                let reason = Self.humanizeReconnectError(error)
                self.isManualReconnecting = false
                self.lastReconnectError = reason
                self.shouldShowOfflineUI = true
                RokBotHaptics.reject()
                self.showToast(L10n.t("未连接到 Host：\(reason)", "Could not connect to Host: \(reason)"))
                return
            }
            await self.refreshAll()
            await self.processOutboxQueue(ignoreBackoff: true)
            self.isManualReconnecting = false
            self.lastReconnectError = nil
            self.markConnectionHealthy()
            RokBotHaptics.confirm()
            self.showToast(L10n.t("已重新连接到 Host", "Reconnected to Host"))
        }
    }

    public func openNotifications() async {
        if let list = try? await http.getNotifications() {
            self.notifications = list
            for n in list where n.read != true && !isNotificationWatermarked(n) {
                unreadNotificationIds.insert(n.id)
            }
            pruneUnreadAgainstWatermark()
        }
        markAllNotificationsRead()
    }

    /// Global notifications switch as last reported by the Host.
    public var notificationsEnabled: Bool { !home.settings.notificationsMuted }

    public var unreadNotificationCount: Int { unreadNotificationIds.count }

    public func isNotificationUnread(_ id: String) -> Bool { unreadNotificationIds.contains(id) }

    public func markNotificationRead(_ id: String) {
        unreadNotificationIds.remove(id)
        hasUnreadNotification = !unreadNotificationIds.isEmpty
        let ts = notifications.first(where: { $0.id == id })?.createdAtMs
        recordNotificationReadWatermark(ids: [id], maxTimestampMs: unreadNotificationIds.isEmpty ? max(ts ?? 0, Date().timeIntervalSince1970 * 1000) : ts)
        Task {
            try? await http.markNotificationRead(id: id)
        }
    }

    public func markAllNotificationsRead() {
        unreadNotificationIds.removeAll()
        hasUnreadNotification = false
        let maxNotifTs = notifications.compactMap(\.createdAtMs).max() ?? 0
        let nowMs = Date().timeIntervalSince1970 * 1000
        recordNotificationReadWatermark(ids: notifications.map(\.id), maxTimestampMs: max(maxNotifTs, nowMs))
        Task {
            try? await http.markAllNotificationsRead()
        }
    }

    public func markNotificationsReadForAgent(_ agentId: String) {
        let matching = notifications.filter { $0.agentId == agentId }
        let matchingIds = matching.map(\.id)
        if !matchingIds.isEmpty {
            unreadNotificationIds.subtract(matchingIds)
            hasUnreadNotification = !unreadNotificationIds.isEmpty
            let maxTs = matching.compactMap(\.createdAtMs).max()
            recordNotificationReadWatermark(ids: matchingIds, maxTimestampMs: maxTs)
        }
    }

    func isNotificationWatermarked(_ notif: HostNotification) -> Bool {
        if notificationWatermark.readIds.contains(notif.id) {
            return true
        }
        if notificationWatermark.watermarkMs > 0, let ts = notif.createdAtMs, ts <= notificationWatermark.watermarkMs {
            return true
        }
        return false
    }

    func pruneUnreadAgainstWatermark() {
        unreadNotificationIds = unreadNotificationIds.filter { id in
            if let notif = notifications.first(where: { $0.id == id }) {
                return !isNotificationWatermarked(notif)
            }
            return !notificationWatermark.readIds.contains(id)
        }
        hasUnreadNotification = !unreadNotificationIds.isEmpty
    }

    func recordNotificationReadWatermark(ids: [String], maxTimestampMs: Double?) {
        var next = notificationWatermark
        if let ts = maxTimestampMs, ts > next.watermarkMs {
            next.watermarkMs = ts
        }
        if !ids.isEmpty {
            var seen = Set(next.readIds)
            for id in ids where !id.isEmpty && seen.insert(id).inserted {
                next.readIds.append(id)
            }
            if next.readIds.count > 200 {
                next.readIds = Array(next.readIds.suffix(200))
            }
        }
        notificationWatermark = next
        if let hostId = hostProfile?.hostId, !hostId.isEmpty {
            let snapshot = next
            Task { try? await store.saveNotificationWatermark(snapshot, hostId: hostId) }
        }
    }

    /// Master notifications switch (`HostSettings.notifications.isEnabled`), applied optimistically.
    public func setNotificationsEnabled(_ enabled: Bool) async {
        let previous = home.settings
        var raw = previous.raw.object ?? [:]
        var notif = raw["notifications"]?.object ?? [:]
        notif["isEnabled"] = .bool(enabled)
        raw["notifications"] = .object(notif)
        home.updateSettings(HostSettings(raw: .object(raw)))
        do {
            let updated = try await http.setHostSettings(["notifications": .object(["isEnabled": .bool(enabled)])])
            home.updateSettings(updated)
            showToast(enabled ? L10n.t("通知已开启", "Notifications on") : L10n.t("通知已静音", "Notifications muted"))
        } catch {
            home.updateSettings(previous)
            showToast(error.localizedDescription)
        }
    }

    public func clearAllNotifications() async {
        do {
            try await http.clearNotifications()
            notifications = []
            markAllNotificationsRead()
            showToast(L10n.t("已清空通知", "Notifications cleared"))
        } catch {
            showToast(error.localizedDescription)
        }
    }

    public func sendTestNotification() async {
        do {
            let res = try await http.sendTestPush()
            if res["delivered"]?.bool == false, let reason = res["reason"]?.text {
                showToast(reason)
            } else {
                showToast(L10n.t("测试通知已发送", "Test notification sent"))
            }
            if let list = try? await http.getNotifications() { notifications = list }
        } catch {
            showToast(error.localizedDescription)
        }
    }

    public static func parseMarkdownDeepLink(_ url: URL) -> RokBotDeepLink? {
        return RokBotDeepLink.parse(url)
    }

    public func handleMarkdownDeepLink(_ url: URL) {
        handleDeepLink(url)
    }

    public func handleDeepLink(_ url: URL) {
        guard let target = RokBotDeepLink.parse(url) else { return }
        switch target {
        case .connect(let params):
            if let theme = params.theme {
                setAppearance(theme)
            }
            pendingConnectParams = params
            if params.auto && (params.password != nil || params.token != nil) && params.url != nil {
                Task { await performAutoConnect(params) }
            } else if isPaired {
                navigateForDeepLinkTab(params.tab, agentId: params.agentId)
            }
        case .home:
            guard isPaired else { return }
            isSettingsPresented = false
            isConnectorsPresented = false
            isAvatarStylePresented = false
            activeChatAgentId = nil
        case .connectors:
            guard isPaired else { return }
            isSettingsPresented = false
            isAvatarStylePresented = false
            isConnectorsPresented = true
        case .avatarStyle(let agentId):
            guard isPaired else { return }
            isSettingsPresented = false
            isConnectorsPresented = false
            avatarStyleTargetAgentId = agentId
            isAvatarStylePresented = true
        case .plugin(let pluginId, let conversationId, let machineId, let tabId):
            guard isPaired else { return }
            isSettingsPresented = false
            isConnectorsPresented = false
            isAvatarStylePresented = false
            let cid = pluginId == "coding-agents" ? "coding-workbench" : pluginId
            let matchedTab = normalizedWorkbenchTabs.first {
                ($0.id == tabId) || ($0.pluginId == cid) || ($0.id == cid)
            }
            if let matchedTab {
                openWorkbench(
                    tabId: matchedTab.id,
                    params: WorkbenchLaunchParams(
                        tabId: matchedTab.id,
                        machineId: machineId,
                        conversationId: conversationId
                    )
                )
            } else {
                pendingPluginPanel = PluginPanelLaunchTarget(
                    pluginId: pluginId,
                    conversationId: conversationId,
                    machineId: machineId,
                    tabId: tabId
                )
            }
        case .agent(let id):
            guard isPaired else { return }
            isSettingsPresented = false
            isConnectorsPresented = false
            isAvatarStylePresented = false
            if id.lowercased() == "agy-remote" {
                if normalizedWorkbenchTabs.contains(where: { $0.id == "agy-remote" || $0.pluginId == "agy-remote" }) {
                    openWorkbench(tabId: "agy-remote")
                } else {
                    pendingPluginPanel = PluginPanelLaunchTarget(pluginId: "agy-remote")
                }
            } else {
                activeChatAgentId = id
            }
        case .agentVoice(let id):
            guard isPaired else { return }
            isSettingsPresented = false
            isConnectorsPresented = false
            isAvatarStylePresented = false
            activeChatAgentId = id
            let target = home.agent(for: id)
            if target?.isGroup != true {
                startVoiceCall(agentId: id)
            }
        case .incomingCall(let agentId, let callId, let autoAccept):
            guard isPaired else { return }
            isSettingsPresented = false
            isConnectorsPresented = false
            isAvatarStylePresented = false
            activeChatAgentId = agentId
            onCancelIncomingCallNotification?(callId)
            if autoAccept {
                if activeIncomingCall?.callId == callId {
                    activeIncomingCall = nil
                }
                Task { [weak self] in
                    guard let self else { return }
                    _ = try? await self.http.respondIncomingCall(callId: callId, action: "accept")
                }
                startVoiceCall(agentId: agentId, incomingCallId: callId)
            } else {
                Task { [weak self] in
                    await self?.refreshActiveIncomingCall()
                }
            }
        case .settings(let anchor, let agentId):
            if !isPaired {
                if anchor == "about" {
                    isAboutOnlyPresented = true
                }
                return
            }
            if anchor == "connectors" {
                isSettingsPresented = false
                isPluginsPresented = false
                isConnectorsPresented = true
                return
            }
            if anchor == "plugins" {
                isSettingsPresented = false
                isConnectorsPresented = false
                isPluginsPresented = true
                return
            }
            if anchor == "avatar-style" {
                isSettingsPresented = false
                avatarStyleTargetAgentId = agentId
                isAvatarStylePresented = true
                return
            }
            if anchor == "context", let agentId {
                activeChatAgentId = agentId
            }
            settingsDeepLinkAnchor = anchor
            isSettingsPresented = true
        }
    }

    public func performAutoConnect(_ params: RokBotConnectUriParams) async {
        isAutoPairing = true
        defer { isAutoPairing = false }
        do {
            guard let targetUrl = params.url ?? params.tailcat ?? hostProfile?.gatewayUrl else { return }
            if let password = params.password, !password.isEmpty {
                try await login(
                    hostURLString: targetUrl,
                    username: params.username ?? "admin",
                    password: password,
                    explicitTailcatLink: params.tailcat
                )
            } else if let token = params.token, !token.isEmpty,
                      let baseURL = URL(string: targetUrl) {
                let profile = HostProfile(
                    gatewayUrl: baseURL.absoluteString,
                    deviceId: getOrCreateInstallId(),
                    user: nil,
                    tailcatLink: TailcatTunnelManager.normalizeLink(params.tailcat ?? "")
                )
                try secrets.saveSecret(token, forAccount: profile.hostId)
                try await store.saveHostProfile(profile)
                self.hostProfile = profile
                self.isPaired = true
                await http.configure(baseURL: baseURL, token: token)
                await home.configure(hostId: profile.hostId)
                await syncCurrentAccountToStore(token: token)
                await evaluateOnboardingStatus(for: profile)
                await startStreams(profile: profile, baseURL: baseURL, token: token)
                await refreshAll()
                startNetworkMonitor()
                startAudioRouteMonitoring()
            } else {
                return
            }
            navigateForDeepLinkTab(params.tab, agentId: params.agentId)
            pendingConnectParams = nil
        } catch {
            showToast(error.localizedDescription)
        }
    }

    func navigateForDeepLinkTab(_ tab: String?, agentId: String?) {
        guard isPaired else { return }
        isSettingsPresented = false
        isConnectorsPresented = false
        isAvatarStylePresented = false
        switch tab?.lowercased() {
        case "connectors":
            isConnectorsPresented = true
        case "avatar", "avatar-style":
            avatarStyleTargetAgentId = agentId
            isAvatarStylePresented = true
        case "settings":
            isSettingsPresented = true
        case "chat":
            if let agentId, !agentId.isEmpty {
                activeChatAgentId = agentId
            } else if let first = home.agents.first(where: { !$0.isHiddenFromSidebar }) {
                activeChatAgentId = first.id
            }
        default:
            activeChatAgentId = nil
        }
    }

    public func registerChatListeners(
        transcript: @escaping @MainActor (HostSSEEvent) -> Void,
        extras: @escaping @MainActor (HostSSEEvent) -> Void
    ) {
        activeTranscriptListener = transcript
        activeExtrasListener = extras
    }

    public func clearChatListeners() {
        activeTranscriptListener = nil
        activeExtrasListener = nil
    }

    public func showToast(_ message: String) {
        toastMessage = message
        Task {
            try? await Task.sleep(nanoseconds: 2_800_000_000)
            if toastMessage == message {
                toastMessage = nil
            }
        }
    }
}
