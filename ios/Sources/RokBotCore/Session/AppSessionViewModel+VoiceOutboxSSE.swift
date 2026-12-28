import Foundation
import Network
import SwiftUI
#if os(iOS) && canImport(AVFoundation)
import AVFoundation
#endif

extension AppSessionViewModel {
    // MARK: - App-Wide Voice Call Controls

    public func startVoiceCall(agentId: String, incomingCallId: String? = nil) {
        if activeVoiceCallNudge?.agentId == agentId {
            activeVoiceCallNudge = nil
        }
        if let incomingCallId, !incomingCallId.isEmpty {
            pendingIncomingCallId = incomingCallId
        }
        if let hostId = hostProfile?.hostId, !hostId.isEmpty {
            voiceCall.configure(hostId: hostId)
        }
        if isVoiceCallPresented, voiceCallAgentId == agentId {
            isVoiceCallExpanded = true
            return
        }
        if isVoiceCallPresented, voiceCallAgentId != agentId {
            endVoiceCall(showFeedbackIfTurns: false)
        }
        voiceCallAgentId = agentId
        isVoiceCallExpanded = true
        isVoiceCallPresented = true
    }

    public func consumePendingIncomingCallId() -> String? {
        defer { pendingIncomingCallId = nil }
        return pendingIncomingCallId
    }

    public func minimizeVoiceCall() {
        isVoiceCallExpanded = false
    }

    public func expandVoiceCall() {
        guard isVoiceCallPresented else { return }
        isVoiceCallExpanded = true
    }

    public func endVoiceCall(ending: String = "hung-up", showFeedbackIfTurns: Bool = true) {
        let targetAgentId = voiceCallAgentId ?? voiceCall.activeAgentId
        let hadTurns = !voiceCall.recordedTurns.isEmpty || !voiceCall.botTranscript.isEmpty || !voiceCall.userTranscript.isEmpty
        var receipt: VoiceCallReceipt?
        if voiceCall.isCallActive {
            receipt = voiceCall.stopCall(ending: ending, recordReceipt: false)
        } else {
            receipt = voiceCall.lastCompletedReceipt
        }
        isVoiceCallPresented = false
        isVoiceCallExpanded = true
        voiceCallAgentId = nil

        if let targetAgentId, let receipt, (receipt.durationMs > 0 || !receipt.turns.isEmpty) {
            pendingOptimisticVoiceReceiptsByAgent[targetAgentId, default: []].append(receipt)
            onOptimisticVoiceReceiptCreated?(targetAgentId, receipt)
        }

        // Post-call feedback sheet intentionally disabled per user preference.
        if false, showFeedbackIfTurns, hadTurns, let targetAgentId = targetAgentId {
            voiceCallFeedbackAgentId = targetAgentId
            voiceCallFeedbackReceipt = receipt
        }
    }

    public func consumeOptimisticVoiceReceipts(for agentId: String) -> [VoiceCallReceipt] {
        pendingOptimisticVoiceReceiptsByAgent.removeValue(forKey: agentId) ?? []
    }

    public func transferVoiceCall(toAgentId: String, reason: String? = nil, greeting: String? = nil) async -> Bool {
        let ok = await voiceCall.transferCall(toAgentId: toAgentId, reason: reason)
        if ok {
            voiceCallAgentId = toAgentId
            let targetName = home.agent(for: toAgentId)?.name ?? toAgentId
            let msg = (greeting?.isEmpty == false)
                ? greeting!
                : L10n.t("已转接通话至 \(targetName)", "Transferred call to \(targetName)")
            showToast(msg)
        }
        return ok
    }

    public func dismissVoiceCallFeedback() {
        voiceCallFeedbackReceipt = nil
        voiceCallFeedbackAgentId = nil
    }

    // MARK: - Outbox Retry Worker (UX_SPEC §9.3)

    public func enqueueOutbox(_ item: OutboxItem) async {
        guard let hostId = hostProfile?.hostId else { return }
        var list = await store.loadOutbox(hostId: hostId)
        list.append(item)
        try? await store.saveOutbox(list, hostId: hostId)
    }

    public func retryOutboxItem(id: String) async {
        guard let hostId = hostProfile?.hostId else { return }
        var list = await store.loadOutbox(hostId: hostId)
        if let idx = list.firstIndex(where: { $0.id == id }) {
            list[idx].isPermanentFailure = false
            list[idx].nextAttemptAtMs = 0
            list[idx].attempts = 0
            try? await store.saveOutbox(list, hostId: hostId)
        }
        await processOutboxQueue()
    }

    public func discardOutboxItem(id: String) async {
        guard let hostId = hostProfile?.hostId else { return }
        var list = await store.loadOutbox(hostId: hostId)
        list.removeAll { $0.id == id }
        try? await store.saveOutbox(list, hostId: hostId)
    }

    public func processOutboxQueue(ignoreBackoff: Bool = false) async {
        guard isPaired, let hostId = hostProfile?.hostId else { return }
        let queue = await store.loadOutbox(hostId: hostId)
        guard !queue.isEmpty else { return }

        let now = Date().timeIntervalSince1970 * 1000
        var blockedAgents: Set<String> = []
        var updated: [OutboxItem] = []

        for var item in queue {
            // FIFO per agent (`UX_SPEC` §9.3)
            if blockedAgents.contains(item.agentId) || item.isPermanentFailure || item.attempts >= 5 || (!ignoreBackoff && item.nextAttemptAtMs > now) {
                blockedAgents.insert(item.agentId)
                updated.append(item)
                continue
            }

            do {
                let alreadyAccepted = (try? await http.promptAcceptanceStatus(agentId: item.agentId, clientNonce: item.clientNonce)) ?? false
                if !alreadyAccepted {
                    // Finish pending uploads if any
                    var committedPaths = item.attachmentPaths
                    var committedNames = item.attachmentNames
                    for att in item.pendingUploads {
                        if let path = att.committedPath {
                            committedPaths.append(path)
                            committedNames.append(att.name)
                        } else if let fileData = try? Data(contentsOf: URL(fileURLWithPath: att.localPath)) {
                            let path = try await http.uploadAttachmentChunked(
                                agentId: item.agentId,
                                uploadId: att.uploadId,
                                filename: att.name,
                                data: fileData,
                                startOffset: att.uploadedOffset
                            )
                            committedPaths.append(path)
                            committedNames.append(att.name)
                        }
                    }
                    _ = try await http.sendPrompt(
                        agentId: item.agentId,
                        clientNonce: item.clientNonce,
                        prompt: item.prompt,
                        attachmentPaths: committedPaths,
                        attachmentNames: committedNames
                    )
                }
                // Succeeded — drop from outbox!
            } catch let err as RokBotError {
                item.lastError = err.localizedDescription
                item.attempts += 1
                if err.isPermanentSendFailure {
                    item.isPermanentFailure = true
                } else {
                    let backoffSec = min(60.0, pow(2.0, Double(item.attempts)))
                    item.nextAttemptAtMs = now + backoffSec * 1000
                }
                blockedAgents.insert(item.agentId)
                updated.append(item)
            } catch {
                item.lastError = error.localizedDescription
                item.attempts += 1
                let backoffSec = min(60.0, pow(2.0, Double(item.attempts)))
                item.nextAttemptAtMs = now + backoffSec * 1000
                blockedAgents.insert(item.agentId)
                updated.append(item)
            }
        }

        try? await store.saveOutbox(updated, hostId: hostId)
    }

    // MARK: - Private SSE & Cache

    func loadCachedHome(hostId: String) async {
        notificationWatermark = await store.loadNotificationWatermark(hostId: hostId)
        await home.configure(hostId: hostId)
        if let snap = await store.loadHomeSnapshot(hostId: hostId) {
            self.isSnapshotStale = snap.isStale()
            self.profileDisplayName = snap.profileDisplayName ?? hostProfile?.user?.displayName
            await home.applyCachedSnapshot(snap)
        }
    }

    func startStreams(profile: HostProfile, baseURL: URL, token: String) async {
        await stopStreams()

        let lastMainId = await store.loadLastEventId(hostId: profile.hostId, stream: "main")
        // Subscribe to unfiltered /events so all channels (incl. app-update, notifications-read, voice-transfer, skills-review, main-agent) arrive.
        let main = SSEStreamClient(
            baseURL: baseURL,
            token: token,
            path: "/events",
            initialLastEventId: lastMainId
        )
        await main.setHandlers(
            onEvent: { [weak self] event in
                await self?.handleMainSSE(event)
            },
            onState: { [weak self] state in
                await MainActor.run {
                    guard let self else { return }
                    self.connectionState = state
                    if state == .connected {
                        self.markConnectionHealthy()
                        Task { await self.processOutboxQueue(ignoreBackoff: true) }
                        if self.isSnapshotStale {
                            Task { await self.refreshAll() }
                        }
                    } else {
                        self.evaluateOfflineGrace(
                            state: state,
                            isStale: self.isSnapshotStale,
                            isForeground: self.isForegroundScene
                        )
                    }
                }
            },
            onUnauthorized: { [weak self] in
                await MainActor.run { self?.handleUnauthorized() }
            }
        )
        self.mainSSE = main
        await main.start()

        let lastNotifId = await store.loadLastEventId(hostId: profile.hostId, stream: "notifications")
        let notif = SSEStreamClient(
            baseURL: baseURL,
            token: token,
            path: "/notifications/events",
            extraHeaders: ["x-rokbot-foreground": "1"],
            initialLastEventId: lastNotifId
        )
        await notif.setHandlers(
            onEvent: { [weak self] event in
                await self?.handleNotificationSSE(event)
            },
            onState: { _ in },
            onUnauthorized: { [weak self] in
                await MainActor.run { self?.handleUnauthorized() }
            }
        )
        self.notifSSE = notif
        await notif.start()
    }

    func stopStreams() async {
        flushLastEventIdsNow()
        await mainSSE?.stop()
        await notifSSE?.stop()
        mainSSE = nil
        notifSSE = nil
        connectionState = .disconnected
    }

    func scheduleLastEventIdSave(stream: String, hostId: String, id: String) {
        pendingLastEventIds[stream] = (hostId: hostId, id: id)
        guard lastEventIdFlushTask == nil else { return }
        lastEventIdFlushTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 3_000_000_000)
            guard !Task.isCancelled else { return }
            self?.flushLastEventIdsNow()
        }
    }

    func flushLastEventIdsNow() {
        lastEventIdFlushTask?.cancel()
        lastEventIdFlushTask = nil
        guard !pendingLastEventIds.isEmpty else { return }
        let batch = pendingLastEventIds
        pendingLastEventIds.removeAll()
        let storeRef = store
        let runWrite: @Sendable (@escaping @Sendable () -> Void) -> Void = { onDone in
            Task.detached(priority: .utility) {
                for (stream, entry) in batch {
                    try? await storeRef.saveLastEventId(entry.id, hostId: entry.hostId, stream: stream)
                }
                onDone()
            }
        }
        if let runner = backgroundTaskRunner {
            runner(runWrite)
        } else {
            runWrite {}
        }
    }

    public static func parseDiskPressureWarning(_ payload: JSONValue) -> String? {
        guard !payload.isNull, let obj = payload.object else { return nil }
        if obj["active"]?.bool == false || obj["isLow"]?.bool == false { return nil }
        let level = (obj["level"]?.text ?? obj["severity"]?.text ?? obj["state"]?.text ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()
        guard level == "warn" || level == "warning" || level == "critical" else { return nil }
        let freeBytes = positiveDiskBytes(obj, keys: ["freeBytes", "availableBytes", "diskFreeBytes"])
            ?? positiveDiskBytes(obj, keys: ["freeMb", "availableMb"], multiplier: 1024 * 1024)
            ?? 0
        let totalBytes = positiveDiskBytes(obj, keys: ["totalBytes", "diskTotalBytes"])
            ?? positiveDiskBytes(obj, keys: ["totalMb"], multiplier: 1024 * 1024)
            ?? 0
        guard freeBytes > 0 || totalBytes > 0 else { return nil }
        let freeMb = Int64(freeBytes / (1024 * 1024))
        if level == "critical" {
            return freeMb > 0
                ? L10n.t("云端存储空间严重不足（剩余 \(freeMb) MB）", "Box disk space critically low (\(freeMb) MB free)")
                : L10n.t("云端存储空间严重不足", "Box disk space critically low")
        }
        return freeMb > 0
            ? L10n.t("云端存储空间偏低（剩余 \(freeMb) MB）", "Box disk space low (\(freeMb) MB free)")
            : L10n.t("云端存储空间偏低", "Box disk space low")
    }

    static func positiveDiskBytes(_ obj: [String: JSONValue], keys: [String], multiplier: Double = 1) -> Double? {
        for key in keys {
            if let v = obj[key]?.double, v.isFinite, v > 0 {
                return v * multiplier
            }
        }
        return nil
    }

    func setPairedForTesting(_ paired: Bool) {
        isPaired = paired
    }

    func setHostProfileForTesting(_ profile: HostProfile?) {
        hostProfile = profile
    }

    func handleMainSSE(_ event: HostSSEEvent) async {
        if let id = event.id, let hostId = hostProfile?.hostId {
            scheduleLastEventIdSave(stream: "main", hostId: hostId, id: id)
        }

        switch event.channel {
        case "agents":
            if let arr = event.payload["agents"]?.array {
                let list = arr.compactMap(AgentSummary.init(json:))
                home.replaceRoster(list)
                scheduleSnapshotSave()
            }

        case "agent-upserted":
            if let agentJson = event.payload["agent"] ?? Optional(event.payload),
               let agent = AgentSummary(json: agentJson) {
                if agent.id == activeChatAgentId,
                   !home.isExplicitlyUnread(agent.id),
                   (agent.hasUnread || agent.unreadCount > 0 || (agent.lastMessageAt ?? 0) > agent.lastViewedAt) {
                    syncActiveChatReadDebounced(agentId: agent.id)
                }
                home.upsertAgent(agent)
                if agent.id != activeChatAgentId, (agent.hasUnread || agent.unreadCount > 0 || (agent.lastMessageAt ?? 0) > 0) {
                    prefetchAgentTailReadOnlyIfStale(agent: agent)
                }
                scheduleSnapshotSave()
            }

        case "agent-deleted":
            if let id = event.payload["id"]?.text {
                transcriptTailCache.removeValue(forKey: id)
                home.removeAgent(id: id)
                if let hostId = hostProfile?.hostId {
                    await store.purgeAgentData(hostId: hostId, agentId: id)
                }
                if activeChatAgentId == id {
                    activeChatAgentId = nil
                }
                scheduleSnapshotSave()
            }

        case "host-settings":
            if event.payload["fields"] != nil {
                if let fields = event.payload["fields"]?.array,
                   fields.contains(where: { $0.text == "updates" }) {
                    updatesConfigRevision += 1
                }
                if let settings = try? await http.getHostSettings() {
                    home.updateSettings(settings)
                    scheduleSnapshotSave()
                }
            } else if event.payload["pinnedAgentIds"] != nil {
                home.updateSettings(HostSettings(raw: event.payload))
                scheduleSnapshotSave()
            }

        case "app-update":
            let targetPlat = (event.payload["platform"]?.text ?? "").lowercased()
            if targetPlat.isEmpty || targetPlat == "ios" || targetPlat == "all" {
                if let interim = AppUpdateManifest(json: event.payload, defaultPlatform: "ios") {
                    let curVer = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0.1.34"
                    let curBuild = Int(Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "34") ?? 34
                    if interim.isNewerThan(currentVersion: curVer, currentBuild: curBuild) {
                        availableAppUpdate = interim
                        isAppUpdateDismissed = false
                        showToast(L10n.t("发现新版本 v\(interim.versionName)", "Update v\(interim.versionName) available"))
                    }
                }
                Task { [weak self] in
                    await self?.checkAppUpdates(force: true)
                }
            }
            updatesConfigRevision += 1

        case "box-disk-pressure":
            diskPressureWarning = Self.parseDiskPressureWarning(event.payload)

        case "transcript":
            mergeTranscriptEventIntoCache(event)
            activeTranscriptListener?(event)

        case "reasoning":
            activeTranscriptListener?(event)

        case "task-progress":
            if let agentId = event.payload["agentId"]?.text, !agentId.isEmpty {
                let rawSnap = event.payload["snapshot"]
                let progressJSON = rawSnap?["activeProgress"] ?? rawSnap ?? event.payload["activeProgress"]
                let parsed = progressJSON.flatMap { $0.isNull ? nil : AgentActiveProgress(json: $0) }
                home.updateAgentActiveProgress(agentId: agentId, progress: parsed)
            }
            activeTranscriptListener?(event)

        case "notifications-read":
            unreadNotificationIds.removeAll()
            hasUnreadNotification = false

        case "voice-transfer":
            if let toAgentId = event.payload["toAgentId"]?.text, !toAgentId.isEmpty, isVoiceCallPresented {
                voiceCallAgentId = toAgentId
                let greeting = event.payload["handoffGreeting"]?.text
                showToast((greeting?.isEmpty == false) ? greeting! : L10n.t("已转接通话", "Call transferred"))
            }

        case "model-config":
            Task { [weak self] in
                await self?.loadModelSummary()
            }

        case "voice-call-nudge":
            handleVoiceCallNudge(event.payload)

        case "incoming-call":
            handleIncomingCallEvent(event.payload)

        case "activity-inbox":
            Task { [weak self] in
                await self?.loadActivityInbox()
            }

        default:
            activeExtrasListener?(event)
        }
    }

    // MARK: - Voice Call Nudge & Activity Inbox (Track D2 / D3)

    public var unreadActivityInboxCount: Int {
        activityInbox.filter(\.isUnread).count
    }

    public func handleVoiceCallNudge(_ payload: JSONValue) {
        guard let nudge = VoiceCallNudge(json: payload) else { return }
        if voiceCall.isCallActive {
            if voiceCallAgentId == nudge.agentId || voiceCall.activeAgentId == nudge.agentId {
                return
            }
            if let callId = nudge.callId, !callId.isEmpty, voiceCall.activeCallId == callId {
                return
            }
        }
        activeVoiceCallNudge = nudge
    }

    public func dismissVoiceCallNudge() {
        activeVoiceCallNudge = nil
    }

    public func joinVoiceCallFromNudge(_ nudge: VoiceCallNudge) {
        activeVoiceCallNudge = nil
        startVoiceCall(agentId: nudge.agentId)
    }

    // MARK: - Proactive Incoming Call Popup

    public func handleIncomingCallEvent(_ payload: JSONValue) {
        let action = payload["action"]?.text ?? ""
        let callId = payload["callId"]?.text ?? ""
        guard !callId.isEmpty else { return }
        if action == "ringing" {
            guard !voiceCall.isCallActive else { return }
            if let call = IncomingVoiceCall(json: payload) {
                activeIncomingCall = call
            }
        } else if action == "accepted" || action == "declined" || action == "missed" || action == "cancelled" {
            onCancelIncomingCallNotification?(callId)
            if activeIncomingCall?.callId == callId {
                activeIncomingCall = nil
            }
        }
    }

    public func refreshActiveIncomingCall() async {
        guard isPaired, !voiceCall.isCallActive else { return }
        if let call = try? await http.getActiveIncomingCall() {
            activeIncomingCall = call
        }
    }

    public func acceptIncomingCall(_ call: IncomingVoiceCall) {
        activeIncomingCall = nil
        onCancelIncomingCallNotification?(call.callId)
        Task { [weak self] in
            guard let self else { return }
            _ = try? await self.http.respondIncomingCall(callId: call.callId, action: "accept")
        }
        startVoiceCall(agentId: call.agentId, incomingCallId: call.callId)
    }

    public func declineIncomingCall(_ call: IncomingVoiceCall) {
        activeIncomingCall = nil
        onCancelIncomingCallNotification?(call.callId)
        Task { [weak self] in
            guard let self else { return }
            _ = try? await self.http.respondIncomingCall(callId: call.callId, action: "decline")
        }
    }

    #if DEBUG
    public func presentDebugIncomingCall(
        agentId: String? = nil,
        agentName: String? = nil,
        reason: String? = nil,
        urgent: Bool = false
    ) {
        let matched = (agentId.flatMap { home.agent(for: $0) }) ?? home.agents.first(where: { !$0.isGroup })
        let id = agentId?.isEmpty == false ? agentId! : (matched?.id ?? "nova")
        let name = agentName?.isEmpty == false ? agentName! : (matched?.name ?? "Nova")
        activeIncomingCall = IncomingVoiceCall(
            callId: "debug-\(UUID().uuidString.prefix(8))",
            agentId: id,
            agentName: name,
            agentTitle: matched?.title ?? L10n.t("AI 专属助理", "AI Assistant"),
            avatarColor: matched?.avatarColor ?? "#3B82F6",
            avatarShape: matched?.avatarShape ?? "orb",
            avatarStyle: matched?.avatarStyle.rawValue,
            avatarUrl: matched?.avatarUrl,
            reason: (reason?.isEmpty == false)
                ? reason
                : L10n.t("部署已完成，有个上线细节想和你快速确认一下", "Deployment is complete — quick detail to confirm with you"),
            urgent: urgent
        )
    }
    #endif

    public func loadActivityInbox(status: String? = nil, agentId: String? = nil, limit: Int = 50) async {
        guard isPaired else { return }
        if let items = try? await http.getActivityInbox(status: status, agentId: agentId, limit: limit) {
            activityInbox = items
            activityInboxRevision += 1
        }
    }

    public func markAllActivityInboxRead() async {
        do {
            try await http.markAllActivityInboxRead()
            let now = Date().timeIntervalSince1970 * 1000
            activityInbox = activityInbox.map { item in
                guard item.isUnread else { return item }
                var copy = item
                copy.status = "read"
                copy.readAtMs = now
                copy.updatedAtMs = now
                return copy
            }
            activityInboxRevision += 1
        } catch {
            showToast(error.localizedDescription)
        }
    }

    public func setActivityInboxState(id: String, state: String, resolution: String? = nil) async {
        do {
            let updated = try await http.setActivityInboxState(id: id, state: state, resolution: resolution)
            let now = Date().timeIntervalSince1970 * 1000
            if let idx = activityInbox.firstIndex(where: { $0.id == id }) {
                if let updated {
                    activityInbox[idx] = updated
                } else {
                    activityInbox[idx].status = state
                    activityInbox[idx].updatedAtMs = now
                    if state == "resolved" {
                        activityInbox[idx].resolvedAtMs = now
                    }
                }
            }
            activityInboxRevision += 1
        } catch {
            showToast(error.localizedDescription)
        }
    }

    public func rerunAutomationFromCard(automationId: String, agentId: String? = nil) async {
        do {
            _ = try await http.rerunAutomationFromCard(automationId: automationId, agentId: agentId)
            showToast(L10n.t("已触发重新运行", "Rerun started"))
            await loadActivityInbox()
        } catch {
            showToast(error.localizedDescription)
        }
    }
}
