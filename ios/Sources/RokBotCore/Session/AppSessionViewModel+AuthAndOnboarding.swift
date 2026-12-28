import Foundation
import Network
import SwiftUI
#if os(iOS) && canImport(AVFoundation)
import AVFoundation
#endif

extension AppSessionViewModel {
    // MARK: - Sign In & Multi-Account

    public static func savedAccountTokenKey(for accountId: String) -> String {
        "saved-account:\(accountId)"
    }

    public func isCurrentAccount(_ account: SavedAccount) -> Bool {
        guard isPaired, let currentUrl = hostProfile?.gatewayUrl else { return false }
        let currentUser = hostProfile?.user?.username ?? ""
        return SavedAccount.makeId(hostUrl: currentUrl, username: currentUser) == account.id
    }

    public nonisolated static func resolveCanonicalOrigin(enteredURL: URL, reportedGatewayURL: String?) -> URL {
        func isLoopbackHost(_ host: String?) -> Bool {
            guard let h = host?.lowercased() else { return false }
            return h == "127.0.0.1" || h == "localhost" || h == "::1" || h == "[::1]"
        }
        func strippingTrailingSlash(_ u: URL) -> URL {
            var s = u.absoluteString
            while s.hasSuffix("/") {
                s.removeLast()
            }
            return URL(string: s) ?? u
        }

        let fallback = strippingTrailingSlash(enteredURL)
        guard let raw = reportedGatewayURL?.trimmingCharacters(in: .whitespacesAndNewlines),
              !raw.isEmpty,
              let reported = URL(string: raw),
              let scheme = reported.scheme?.lowercased(),
              (scheme == "http" || scheme == "https"),
              reported.host != nil else {
            return fallback
        }
        if isLoopbackHost(reported.host) && !isLoopbackHost(enteredURL.host) {
            return fallback
        }
        if enteredURL.scheme?.lowercased() == "https" && scheme == "http" {
            return fallback
        }
        return strippingTrailingSlash(reported)
    }

    public func login(
        hostURLString: String,
        username: String,
        password: String,
        preferTailcat: Bool = true,
        explicitTailcatLink: String? = nil
    ) async throws {
        var trimmed = hostURLString.trimmingCharacters(in: .whitespacesAndNewlines)
        let isTailcatEntry = TailcatTunnelManager.looksLikeTailcatInput(trimmed)
        UserDefaults.standard.set(preferTailcat, forKey: "rokbot.preferTailcat")

        if isPaired {
            await syncCurrentAccountToStore()
        }

        let clientId = getOrCreateInstallId()
        let deviceName = currentDeviceName()
        let req = PairRequest(
            deviceName: deviceName,
            clientDeviceId: clientId,
            username: username.isEmpty ? "admin" : username,
            password: password
        )

        if isTailcatEntry {
            guard await tailcat.isRuntimeAvailable() else {
                throw RokBotError.invalidURL(
                    L10n.t(
                        "当前 iOS 版本暂未内置 Tailcat 运行时，请填写 HTTP/HTTPS Host 地址。",
                        "This iOS build does not bundle the Tailcat runtime yet. Please enter an HTTP(S) Host URL."
                    )
                )
            }
            guard let normalizedTc = TailcatTunnelManager.normalizeLink(trimmed) else {
                throw RokBotError.invalidURL(L10n.t("请输入有效的 Tailcat 链接", "Enter a valid Tailcat link"))
            }
            guard let started = await tailcat.startAndProbe(link: normalizedTc, timeoutSeconds: 12, probe: { [http] u in
                await http.probeHealth(baseURL: u)
            }) else {
                throw RokBotError.network(
                    L10n.t("无法通过 Tailcat 连接到 Host，请检查链接或稍后重试。", "Unable to reach Host over Tailcat. Check the link and try again.")
                )
            }
            let resp: PairResponse
            do {
                resp = try await http.login(hostURL: started.localURL, request: req)
            } catch {
                await tailcat.stop()
                throw error
            }
            let fallbackHTTP: URL? = {
                let raw = resp.gatewayUrl.trimmingCharacters(in: .whitespacesAndNewlines)
                guard let u = URL(string: raw),
                      let scheme = u.scheme?.lowercased(),
                      (scheme == "http" || scheme == "https"),
                      let host = u.host?.lowercased(),
                      host != "127.0.0.1", host != "localhost", host != "::1", host != "[::1]" else {
                    return nil
                }
                return u
            }()
            let profile = HostProfile(
                gatewayUrl: fallbackHTTP?.absoluteString ?? normalizedTc,
                deviceId: resp.deviceId,
                user: resp.user,
                tailcatLink: normalizedTc,
                preferTailcat: true
            )
            try secrets.saveSecret(resp.token, forAccount: profile.hostId)
            try await store.saveHostProfile(profile)
            self.hostProfile = profile
            self.isPaired = true
            self.isTailcatActive = true
            self.routeMode = await tailcat.routeLabel(hasConfiguredLink: true, preferTailcat: true)
            self.profileDisplayName = resp.user?.displayName ?? resp.user?.username
            self.profileAvatarDataUrl = nil
            await http.setTailcatFailureHandler { [weak self] in
                await MainActor.run {
                    self?.handleTailcatTransportFailure()
                }
            }
            await http.configureDualPath(directBaseURL: fallbackHTTP, tailcatBaseURL: started.localURL, token: resp.token)
            voiceCall.configure(hostId: profile.hostId)
            await syncCurrentAccountToStore(token: resp.token)
            await evaluateOnboardingStatus(for: profile)
            notificationWatermark = await store.loadNotificationWatermark(hostId: profile.hostId)
            await home.configure(hostId: profile.hostId)
            await startStreams(profile: profile, baseURL: started.localURL, token: resp.token)
            await refreshAll()
            startNetworkMonitor()
            startAudioRouteMonitoring()
            return
        }

        if !trimmed.contains("://") {
            trimmed = "http://\(trimmed)"
        }
        while trimmed.hasSuffix("/") {
            trimmed.removeLast()
        }
        guard let url = URL(string: trimmed), url.host != nil else {
            throw RokBotError.invalidURL(L10n.t("请输入有效的 Host 地址", "Enter a valid Host URL"))
        }

        let resp = try await http.login(hostURL: url, request: req)
        let canonicalOrigin = Self.resolveCanonicalOrigin(enteredURL: url, reportedGatewayURL: resp.gatewayUrl)
        let rawTailcat = resp.tailcatLink ?? resp.tailcat?.link ?? explicitTailcatLink ?? ""
        let discoveredTailcat = TailcatTunnelManager.normalizeLink(rawTailcat)
        let profile = HostProfile(
            gatewayUrl: canonicalOrigin.absoluteString,
            deviceId: resp.deviceId,
            user: resp.user,
            tailcatLink: discoveredTailcat,
            preferTailcat: preferTailcat
        )

        try secrets.saveSecret(resp.token, forAccount: profile.hostId)
        try await store.saveHostProfile(profile)

        self.hostProfile = profile
        self.isPaired = true
        self.isTailcatActive = false
        self.profileDisplayName = resp.user?.displayName ?? resp.user?.username
        self.profileAvatarDataUrl = nil
        await http.setTailcatFailureHandler { [weak self] in
            await MainActor.run {
                self?.handleTailcatTransportFailure()
            }
        }
        await http.configureDualPath(directBaseURL: canonicalOrigin, tailcatBaseURL: nil, token: resp.token)
        voiceCall.configure(hostId: profile.hostId)
        await syncCurrentAccountToStore(token: resp.token)
        await evaluateOnboardingStatus(for: profile)
        notificationWatermark = await store.loadNotificationWatermark(hostId: profile.hostId)
        await home.configure(hostId: profile.hostId)
        await startStreams(profile: profile, baseURL: canonicalOrigin, token: resp.token)
        await refreshAll()
        if preferTailcat, let tc = discoveredTailcat, await tailcat.isRuntimeAvailable() {
            scheduleTailcatActivation(link: tc, directURL: canonicalOrigin, token: resp.token, epoch: sessionEpoch)
        }
        startNetworkMonitor()
        startAudioRouteMonitoring()
    }

    @discardableResult
    public func switchAccount(_ account: SavedAccount) async -> Bool {
        await syncCurrentAccountToStore()

        let tokenKey = Self.savedAccountTokenKey(for: account.id)
        guard let token = try? secrets.loadSecret(forAccount: tokenKey),
              !token.isEmpty,
              let baseURL = URL(string: account.hostUrl) else {
            return false
        }

        sessionEpoch += 1
        await stopStreams()
        await tailcat.stop()
        isTailcatActive = false
        endVoiceCall(showFeedbackIfTurns: false)
        activeChatAgentId = nil
        pendingJumpEntryId = nil
        isSettingsPresented = false
        isConnectorsPresented = false
        isPluginsPresented = false
        isWorkbenchPresented = false
        activeWorkbenchTabId = nil
        workbenchLaunchParams = nil
        isAvatarStylePresented = false
        let deviceId = account.deviceId.isEmpty ? getOrCreateInstallId() : account.deviceId
        let user = PairUser(
            id: nil,
            username: account.username.isEmpty ? nil : account.username,
            displayName: account.displayName.isEmpty ? nil : account.displayName,
            role: account.role.isEmpty ? nil : account.role
        )
        let profile = HostProfile(
            gatewayUrl: baseURL.absoluteString,
            deviceId: deviceId,
            user: user,
            tailcatLink: account.tailcatLink,
            preferTailcat: account.preferTailcat
        )

        await tailcat.stop()
        self.isTailcatActive = false

        home.reset()
        await home.configure(hostId: profile.hostId)
        notifications = []
        unreadNotificationIds = []
        hasUnreadNotification = false
        notificationWatermark = NotificationReadWatermark()
        needsModel = false
        diskPressureWarning = nil
        pluginRuntime = nil
        pluginAccentHex = nil
        modelSummary = nil
        modelSummaryRevision += 1
        activityInbox = []
        activityInboxRevision += 1
        activeVoiceCallNudge = nil
        activeIncomingCall = nil
        pendingIncomingCallId = nil
        transcriptTailCache.removeAll()
        tailPrefetchTimestamps.removeAll()
        tailPrefetchInFlight.removeAll()
        deferredRefreshTask?.cancel()

        try? secrets.saveSecret(token, forAccount: profile.hostId)
        try? await store.saveHostProfile(profile)

        self.hostProfile = profile
        self.isPaired = true
        self.profileDisplayName = account.displayName.isEmpty ? account.username : account.displayName
        self.profileAvatarDataUrl = account.avatarDataUrl

        await http.configureDualPath(directBaseURL: baseURL, tailcatBaseURL: nil, token: token)
        voiceCall.configure(hostId: profile.hostId)
        await loadCachedHome(hostId: profile.hostId)
        await startStreams(profile: profile, baseURL: baseURL, token: token)
        await refreshAll()
        if profile.preferTailcat, let tc = profile.tailcatLink, await tailcat.isRuntimeAvailable() {
            scheduleTailcatActivation(link: tc, directURL: baseURL, token: token, epoch: sessionEpoch)
        }
        await syncCurrentAccountToStore(token: token)
        startNetworkMonitor()
        startAudioRouteMonitoring()
        return true
    }

    public func syncCurrentAccountToStore(token overrideToken: String? = nil) async {
        guard let profile = hostProfile else { return }
        let token: String?
        if let overrideToken {
            token = overrideToken
        } else {
            token = await http.currentToken()
        }
        let user = profile.user?.username ?? ""
        let disp = profileDisplayName ?? profile.user?.displayName ?? user
        let role = profile.user?.role ?? ""
        let accountId = SavedAccount.makeId(hostUrl: profile.gatewayUrl, username: user)

        var list = await store.loadSavedAccounts()
        let existing = list.first(where: { $0.id == accountId })
        list.removeAll { $0.id == accountId }
        let entry = SavedAccount(
            id: accountId,
            hostUrl: profile.gatewayUrl,
            username: user,
            displayName: disp,
            customLabel: existing?.customLabel ?? "",
            role: role,
            deviceId: profile.deviceId,
            avatarDataUrl: profileAvatarDataUrl ?? existing?.avatarDataUrl,
            updatedAtMs: Date().timeIntervalSince1970 * 1000,
            tailcatLink: profile.tailcatLink ?? existing?.tailcatLink,
            preferTailcat: profile.preferTailcat
        )
        list.insert(entry, at: 0)
        self.savedAccounts = list
        try? await store.saveSavedAccounts(list)
        if let token, !token.isEmpty {
            try? secrets.saveSecret(token, forAccount: Self.savedAccountTokenKey(for: accountId))
        }
    }

    public func renameSavedAccount(id: String, label: String) async {
        var list = await store.loadSavedAccounts()
        if let idx = list.firstIndex(where: { $0.id == id }) {
            list[idx].customLabel = label.trimmingCharacters(in: .whitespacesAndNewlines)
            self.savedAccounts = list
            try? await store.saveSavedAccounts(list)
        }
    }

    public func removeSavedAccount(id: String) async {
        var list = await store.loadSavedAccounts()
        let removed = list.first(where: { $0.id == id })
        list.removeAll { $0.id == id }
        self.savedAccounts = list
        try? await store.saveSavedAccounts(list)
        try? secrets.deleteSecret(forAccount: Self.savedAccountTokenKey(for: id))
        await store.purgeHostData(hostId: id)
        if let removed {
            let deviceId = removed.deviceId.isEmpty ? getOrCreateInstallId() : removed.deviceId
            let user = PairUser(
                id: nil,
                username: removed.username.isEmpty ? nil : removed.username,
                displayName: removed.displayName.isEmpty ? nil : removed.displayName,
                role: removed.role.isEmpty ? nil : removed.role
            )
            let profile = HostProfile(gatewayUrl: removed.hostUrl, deviceId: deviceId, user: user)
            await store.purgeHostData(hostId: profile.hostId)
            try? secrets.deleteSecret(forAccount: profile.hostId)
        }
    }

    public func signOut(revokeOnHost: Bool = false) async {
        if revokeOnHost {
            try? await http.revokeThisDevice()
        }
        await stopStreams()
        await tailcat.stop()
        isTailcatActive = false
        endVoiceCall(showFeedbackIfTurns: false)
        if let profile = hostProfile {
            if revokeOnHost {
                let accountId = SavedAccount.makeId(hostUrl: profile.gatewayUrl, username: profile.user?.username ?? "")
                await removeSavedAccount(id: accountId)
            }
            try? secrets.deleteSecret(forAccount: profile.hostId)
            await store.purgeHostData(hostId: profile.hostId)
        }
        try? await store.saveHostProfile(nil)
        await http.configure(baseURL: nil, token: nil)
        hostProfile = nil
        lastSyncedHostLocaleKey = nil
        isPaired = false
        activeChatAgentId = nil
        isSettingsPresented = false
        isConnectorsPresented = false
        isPluginsPresented = false
        isWorkbenchPresented = false
        activeWorkbenchTabId = nil
        workbenchLaunchParams = nil
        showOnboarding = false
        pluginRuntime = nil
        pluginAccentHex = nil
        modelSummary = nil
        modelSummaryRevision += 1
        activityInbox = []
        activityInboxRevision += 1
        activeVoiceCallNudge = nil
        activeIncomingCall = nil
        pendingIncomingCallId = nil
        transcriptTailCache.removeAll()
        tailPrefetchTimestamps.removeAll()
        tailPrefetchInFlight.removeAll()
        deferredRefreshTask?.cancel()
        home.reset()
        notifications = []
        WidgetDeckSharedStore.save(.unpaired())
        onWidgetDeckUpdated?()
        unreadNotificationIds = []
        hasUnreadNotification = false
        notificationWatermark = NotificationReadWatermark()
        needsModel = false
        diskPressureWarning = nil
    }

    // MARK: - Onboarding & Plugin Runtime

    func evaluateOnboardingStatus(for profile: HostProfile) async {
        // Do not auto-present blocking OnboardingOverlay on launch/login; keep replayable on demand from Settings -> About.
        _ = profile
        showOnboarding = false
    }

    public func completeOnboarding() {
        showOnboarding = false
        let key: String
        if let profile = hostProfile {
            key = SavedAccount.makeId(hostUrl: profile.gatewayUrl, username: profile.user?.username ?? "")
        } else {
            key = "default"
        }
        Task {
            try? await store.setCompletedOnboarding(true, accountKey: key)
        }
    }

    public func replayOnboarding() {
        isSettingsPresented = false
        isConnectorsPresented = false
        isPluginsPresented = false
        isWorkbenchPresented = false
        activeWorkbenchTabId = nil
        workbenchLaunchParams = nil
        showOnboarding = true
    }

    public func refreshPluginRuntime(agentId: String? = nil) async {
        guard isPaired else { return }
        let targetAgent = agentId ?? activeChatAgentId ?? "main"
        if let runtime = try? await http.getPluginRuntime(agentId: targetAgent) {
            self.pluginRuntime = runtime
            self.pluginAccentHex = runtime.resolvedAccentHex
        }
    }

    public func executePluginAction(
        pluginId: String,
        actionId: String? = nil,
        slotId: String? = nil,
        agentId: String? = nil,
        payload: [String: JSONValue]? = nil
    ) async throws -> PluginActionResult {
        let res = try await http.executePluginAction(
            pluginId: pluginId,
            actionId: actionId,
            slotId: slotId,
            agentId: agentId ?? activeChatAgentId ?? "main",
            payload: payload
        )
        if let toast = res.toast {
            showToast(toast.localized)
        }
        await refreshPluginRuntime(agentId: agentId)
        return res
    }

    func handleUnauthorized() {
        Task {
            await signOut(revokeOnHost: false)
            showToast(L10n.t("登录凭据已失效，请重新登录", "Session expired, please sign in again"))
        }
    }
}
