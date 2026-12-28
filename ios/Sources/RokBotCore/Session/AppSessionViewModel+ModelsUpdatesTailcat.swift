import Foundation
import Network
import SwiftUI
#if os(iOS) && canImport(AVFoundation)
import AVFoundation
#endif

extension AppSessionViewModel {
    // MARK: - Model Summary & Quick Routing (R1/R2)

    public func loadModelSummary() async {
        guard isPaired else { return }
        if let summary = try? await http.getModelSummary() {
            applyModelSummary(summary)
        }
    }

    public func applyModelSummary(_ summary: ModelSummaryResponse) {
        if summary.ok || !summary.profiles.isEmpty {
            modelSummary = summary
            modelSummaryRevision += 1
            needsModel = summary.profiles.isEmpty
        }
    }

    @discardableResult
    public func switchBotModelRoute(
        agentId: String,
        profileId: String?,
        effort: String? = nil
    ) async throws -> SetBotModelRouteResult {
        let result = try await http.setBotModelRoute(agentId: agentId, profileId: profileId, effort: effort)
        if var summary = modelSummary {
            if let route = result.route {
                summary.botRoutes[agentId] = route
            } else {
                summary.botRoutes.removeValue(forKey: agentId)
            }
            if !result.revision.isEmpty {
                summary.revision = result.revision
            }
            applyModelSummary(summary)
        } else {
            await loadModelSummary()
        }
        return result
    }

    @discardableResult
    public func switchBotVoiceModelRoute(
        agentId: String,
        profileId: String?,
        effort: String? = nil
    ) async throws -> SetBotVoiceModelRouteResult {
        let result = try await http.setBotVoiceModelRoute(agentId: agentId, profileId: profileId, effort: effort)
        if var summary = modelSummary {
            if let route = result.route {
                summary.botVoiceRoutes[agentId] = route
            } else {
                summary.botVoiceRoutes.removeValue(forKey: agentId)
            }
            if !result.revision.isEmpty {
                summary.revision = result.revision
            }
            applyModelSummary(summary)
        } else {
            await loadModelSummary()
        }
        return result
    }

    @discardableResult
    public func switchDefaultModelRoute(
        profileId: String?,
        effort: String? = nil
    ) async throws -> SetDefaultModelRouteResult {
        let result = try await http.setDefaultModelRoute(profileId: profileId, effort: effort)
        if var summary = modelSummary {
            summary.defaultRoute = result.defaultRoute
            if !result.revision.isEmpty {
                summary.revision = result.revision
            }
            applyModelSummary(summary)
        } else {
            await loadModelSummary()
        }
        return result
    }

    func handleNotificationSSE(_ event: HostSSEEvent) async {
        if let notif = HostNotification(json: event.payload),
           notif.type.lowercased() == "incoming-call" {
            let action = event.payload["action"]?.text ?? "ringing"
            let callId = event.payload["callId"]?.text ?? ""
            if action == "ringing" {
                if !isForegroundScene {
                    onIncomingNotification?(notif)
                } else {
                    Task { [weak self] in
                        await self?.refreshActiveIncomingCall()
                    }
                }
            } else if !callId.isEmpty {
                onCancelIncomingCallNotification?(callId)
            }
            return
        }
        if let id = event.id, let hostId = hostProfile?.hostId {
            scheduleLastEventIdSave(stream: "notifications", hostId: hostId, id: id)
        }
        if let notif = HostNotification(json: event.payload) {
            if notif.type.lowercased() == "update" {
                Task { [weak self] in
                    await self?.checkAppUpdates(force: true)
                }
            }
            if !notifications.contains(where: { $0.id == notif.id }) {
                notifications.insert(notif, at: 0)
            }
            if activeChatAgentId == notif.agentId && notif.type != "test" {
                recordNotificationReadWatermark(ids: [notif.id], maxTimestampMs: notif.createdAtMs)
            } else if !isNotificationWatermarked(notif) {
                unreadNotificationIds.insert(notif.id)
                hasUnreadNotification = true
            }
            if notif.type == "test" || activeChatAgentId != notif.agentId || !isForegroundScene {
                onIncomingNotification?(notif)
            }
        }
    }

    // MARK: - App Updates & Push (R33)

    public func checkAppUpdates(force: Bool = false) async {
        if isCheckingAppUpdate { return }
        if !force, let last = lastUpdateCheckAt, Date().timeIntervalSince(last) < 6 * 3600 {
            return
        }
        isCheckingAppUpdate = true
        lastUpdateCheckAt = Date()
        defer { isCheckingAppUpdate = false }
        let curVer = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0.1.34"
        let curBuild = Int(Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "34") ?? 34
        if let manifest = try? await http.getUpdatesManifest(platform: "ios", refresh: force) {
            if manifest.isNewerThan(currentVersion: curVer, currentBuild: curBuild) {
                availableAppUpdate = manifest
                if force {
                    isAppUpdateDismissed = false
                }
            } else {
                availableAppUpdate = nil
            }
        }
    }

    public func dismissAppUpdateBanner() {
        isAppUpdateDismissed = true
    }

    func scheduleSnapshotSave() {
        snapshotSaveTask?.cancel()
        snapshotSaveTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 1_000_000_000)
            guard !Task.isCancelled, let self, let hostId = self.hostProfile?.hostId else { return }
            let snap = HomeSnapshot(
                agents: self.home.agents,
                pinnedAgentIds: self.home.settings.pinnedAgentIds,
                sidebarSections: self.home.settings.sidebarSections,
                profileDisplayName: self.profileDisplayName,
                profileAvatarUrl: self.profileAvatarDataUrl
            )
            try? await self.store.saveHomeSnapshot(snap, hostId: hostId)
            await self.syncWidgetDeckSnapshot()
        }
    }

    public func syncWidgetDeckSnapshot(contextOverride: String? = nil) async {
        guard isPaired else {
            lastObservedWidgetContext = nil
            WidgetDeckSharedStore.save(.unpaired())
            onWidgetDeckUpdated?()
            return
        }
        let ctx = contextOverride ?? WidgetDeckContextDetector.currentContext()
        lastObservedWidgetContext = ctx
        // 1. Immediately publish local smart deck so widgets update without waiting for network.
        let localDeck = WidgetDeckLocalBuilder.build(
            agents: home.agents,
            pinnedIds: home.settings.pinnedAgentIds,
            isPaired: true,
            context: ctx,
            userTaskHints: lastUserTaskHints
        )
        WidgetDeckSharedStore.save(localDeck)
        onWidgetDeckUpdated?()

        // 2. Upgrade with Host-computed smart context deck (time habits, voice affinity, routines, audio/focus).
        if let remoteDeck = try? await http.fetchWidgetDeck(
            timeZone: TimeZone.current.identifier,
            context: ctx
        ) {
            WidgetDeckSharedStore.save(remoteDeck)
            onWidgetDeckUpdated?()
        }
    }

    /// Lightweight refresh entry point for `BGAppRefreshTask` and silent remote pushes.
    @discardableResult
    public func refreshWidgetDeckInBackground() async -> Bool {
        if !isPaired {
            guard let savedHost = await store.loadHostProfile(),
                  let token = try? secrets.loadSecret(forAccount: savedHost.hostId),
                  !token.isEmpty,
                  let baseURL = URL(string: savedHost.gatewayUrl) else {
                return false
            }
            await http.configure(baseURL: baseURL, token: token)
        }
        let ctx = WidgetDeckContextDetector.currentContext()
        lastObservedWidgetContext = ctx
        guard let remoteDeck = try? await http.fetchWidgetDeck(
            timeZone: TimeZone.current.identifier,
            context: ctx
        ) else {
            return false
        }
        WidgetDeckSharedStore.save(remoteDeck)
        onWidgetDeckUpdated?()
        return true
    }

    public func startAudioRouteMonitoring() {
        #if os(iOS) && canImport(AVFoundation)
        guard audioRouteObserver == nil else { return }
        audioRouteObserver = NotificationCenter.default.addObserver(
            forName: AVAudioSession.routeChangeNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self, self.isPaired else { return }
                self.audioRouteRefreshTask?.cancel()
                self.audioRouteRefreshTask = Task { @MainActor [weak self] in
                    try? await Task.sleep(nanoseconds: 600_000_000)
                    guard !Task.isCancelled, let self, self.isPaired else { return }
                    let nextCtx = WidgetDeckContextDetector.currentContext()
                    guard nextCtx != self.lastObservedWidgetContext else { return }
                    await self.syncWidgetDeckSnapshot(contextOverride: nextCtx)
                }
            }
        }
        #endif
    }

    func startNetworkMonitor() {
        pathMonitor?.cancel()
        lastNetworkSignature = nil
        let monitor = NWPathMonitor()
        monitor.pathUpdateHandler = { [weak self] path in
            let nextSig = NetworkPathSignature(path: path)
            Task { @MainActor [weak self] in
                guard let self else { return }
                let prevSig = self.lastNetworkSignature
                self.lastNetworkSignature = nextSig
                // Ignore the initial startup callback and identical-path churn.
                guard let prevSig, prevSig != nextSig else { return }
                guard nextSig.status == .satisfied else { return }
                let transitionedOnline = prevSig.status != .satisfied
                let interfaceChanged = prevSig.interfaces != nextSig.interfaces
                guard transitionedOnline || interfaceChanged else { return }
                guard self.isForegroundScene, self.isPaired else { return }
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
                await self.mainSSE?.reconnectNow()
                await self.notifSSE?.reconnectNow()
                await self.processOutboxQueue()
            }
        }
        monitor.start(queue: DispatchQueue(label: "dev.rokbot.network"))
        pathMonitor = monitor
    }

    // MARK: - Tailcat Dual-Path Sync, Failover & Recovery

    public func syncTailcatFromStatus(_ status: ConnectStatus) async {
        guard let tc = status.tailcat, var profile = hostProfile else { return }
        let rawLink = tc.link?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if tc.enabled, let normalized = TailcatTunnelManager.normalizeLink(rawLink) {
            let linkChanged = profile.tailcatLink != normalized
            if linkChanged {
                profile.tailcatLink = normalized
                self.hostProfile = profile
                try? await store.saveHostProfile(profile)
                await syncCurrentAccountToStore()
                await tailcat.resetRecoveryBackoff()
            }
            guard profile.preferTailcat,
                  await tailcat.isRuntimeAvailable(),
                  let directURL = URL(string: profile.gatewayUrl),
                  let token = await http.currentToken() else {
                return
            }
            let shouldRecover = await tailcat.shouldAttemptRecovery(hasConfiguredLink: true, preferTailcat: true)
            if linkChanged || shouldRecover {
                scheduleTailcatActivation(link: normalized, directURL: directURL, token: token, epoch: sessionEpoch)
            }
        } else if !tc.enabled && rawLink.isEmpty {
            let gwLower = profile.gatewayUrl.lowercased()
            let hasHttpFallback = gwLower.hasPrefix("http://") || gwLower.hasPrefix("https://")
            if hasHttpFallback, profile.tailcatLink != nil {
                profile.tailcatLink = nil
                self.hostProfile = profile
                try? await store.saveHostProfile(profile)
                await tailcat.stop()
                isTailcatActive = false
                if let directURL = URL(string: profile.gatewayUrl), let token = await http.currentToken() {
                    await http.configureDualPath(directBaseURL: directURL, tailcatBaseURL: nil, token: token)
                    await mainSSE?.updateCredentials(baseURL: directURL, token: token)
                    await notifSSE?.updateCredentials(baseURL: directURL, token: token)
                    await mainSSE?.resume(resetSession: true)
                    await notifSSE?.resume(resetSession: true)
                }
                routeMode = "direct"
            }
        }
    }

    func handleTailcatTransportFailure() {
        guard isTailcatActive || (hostProfile?.tailcatLink != nil) else { return }
        isTailcatActive = false
        routeMode = "fallback"
        Task { [weak self] in
            guard let self else { return }
            await self.tailcat.markFallbackActive(cooldownSeconds: 20)
            if let directURL = await self.http.currentDirectBaseURL(),
               let token = await self.http.currentToken() {
                await self.mainSSE?.updateCredentials(baseURL: directURL, token: token)
                await self.notifSSE?.updateCredentials(baseURL: directURL, token: token)
                await self.mainSSE?.resume(resetSession: true)
                await self.notifSSE?.resume(resetSession: true)
            }
        }
    }

    func scheduleTailcatActivation(link: String, directURL: URL, token: String, epoch: Int) {
        Task { [weak self] in
            guard let self else { return }
            guard let started = await self.tailcat.startAndProbe(link: link, timeoutSeconds: 8, probe: { [http = self.http] u in
                await http.probeHealth(baseURL: u)
            }) else {
                await self.tailcat.markFallbackActive(cooldownSeconds: 20)
                return
            }
            guard self.sessionEpoch == epoch, self.isPaired else {
                await self.tailcat.stop()
                return
            }
            await self.http.configureDualPath(directBaseURL: directURL, tailcatBaseURL: started.localURL, token: token)
            await self.mainSSE?.updateCredentials(baseURL: started.localURL, token: token)
            await self.notifSSE?.updateCredentials(baseURL: started.localURL, token: token)
            await self.mainSSE?.resume(resetSession: true)
            await self.notifSSE?.resume(resetSession: true)
            self.isTailcatActive = true
            self.routeMode = await self.tailcat.routeLabel(hasConfiguredLink: true, preferTailcat: true)
        }
    }

    func getOrCreateInstallId() -> String {
        let key = "rokbot.install.deviceId"
        if let existing = UserDefaults.standard.string(forKey: key), !existing.isEmpty {
            return existing
        }
        let created = UUID().uuidString
        UserDefaults.standard.set(created, forKey: key)
        return created
    }

    func currentDeviceName() -> String {
#if os(iOS)
        return ProcessInfo.processInfo.hostName.isEmpty ? "iPhone" : ProcessInfo.processInfo.hostName
#else
        return Host.current().localizedName ?? "Apple Device"
#endif
    }
}
