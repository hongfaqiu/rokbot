import Foundation
import Network
import SwiftUI
#if os(iOS) && canImport(AVFoundation)
import AVFoundation
#endif

// MARK: - App Session Coordinator

@MainActor
@Observable
public final class AppSessionViewModel {
    public internal(set) var hostProfile: HostProfile?
    public internal(set) var isPaired: Bool = false
    public internal(set) var isBootstrapping: Bool = true
    public internal(set) var connectionState: SSEConnectionState = .disconnected
    public internal(set) var routeMode: String?
    public internal(set) var needsModel: Bool = false
    public internal(set) var diskPressureWarning: String?
    public internal(set) var profileDisplayName: String?
    public internal(set) var profileAvatarDataUrl: String?
    public internal(set) var notifications: [HostNotification] = []
    public internal(set) var hasUnreadNotification: Bool = false
    public internal(set) var unreadNotificationIds: Set<String> = []
    public internal(set) var isSnapshotStale: Bool = false
    public internal(set) var savedAccounts: [SavedAccount] = []
    public internal(set) var pluginRuntime: PluginRuntimePayload?
    public internal(set) var pluginAccentHex: String?
    public internal(set) var modelSummary: ModelSummaryResponse?
    public internal(set) var modelSummaryRevision: Int = 0
    public internal(set) var activityInbox: [ActivityInboxItem] = []
    public internal(set) var activityInboxRevision: Int = 0
    public internal(set) var activeVoiceCallNudge: VoiceCallNudge?
    public internal(set) var activeIncomingCall: IncomingVoiceCall?
    public internal(set) var pendingIncomingCallId: String?
    public internal(set) var availableAppUpdate: AppUpdateManifest?
    public var isAppUpdateDismissed: Bool = false
    public internal(set) var isCheckingAppUpdate: Bool = false
    public internal(set) var updatesConfigRevision: Int = 0
    var lastUpdateCheckAt: Date?
    var sessionEpoch: Int = 0
    var transcriptTailCache: [String: [TranscriptEntry]] = [:]
    var tailPrefetchTimestamps: [String: Date] = [:]
    var tailPrefetchInFlight: Set<String> = []
    var deferredRefreshTask: Task<Void, Never>?
    var lastMarkReadSentAt: [String: Date] = [:]

    public var appearance: AppAppearance = .system
    public var language: AppLanguage = .system
    var languageManuallySet: Bool = false

    public var effectiveLocaleCode: String {
        L10n.effectiveLocaleCode(for: language)
    }
    public var globalAvatarStyle: BotAvatarStyle = .orb
    public var widgetStyle: WidgetStyleConfig = WidgetDeckSharedStore.loadStyle()
    public var lastUserTaskHints: [String: String] = [:]

    public func recordUserTaskHint(agentId: String, rawUserText: String) {
        guard !agentId.isEmpty else { return }
        if let hint = TaskDescriptionFormatter.summarizeUserPromptForTask(rawUserText, maxLen: 44) {
            lastUserTaskHints[agentId] = hint
        }
    }
    public var botColorInChat: Bool = false
    public var streamingReplies: Bool = false
    public var hapticsEnabled: Bool = true
    public internal(set) var isForegroundScene: Bool = true
    public var onIncomingNotification: (@MainActor @Sendable (HostNotification) -> Void)?
    public var onCancelIncomingCallNotification: (@MainActor @Sendable (String) -> Void)?
    /// Injected by the iOS app target to wrap background SQLite WAL writes inside `beginBackgroundTask`.
    public var backgroundTaskRunner: (@MainActor (@escaping @Sendable (@escaping @Sendable () -> Void) -> Void) -> Void)?
    /// Called after Host notification settings are fetched (when `sound` or `playSound` fields are present).
    public var onHostNotificationSettingsLoaded: (@MainActor @Sendable (NotificationSettings) -> Void)?
    /// Injected by the iOS app target to trigger `WidgetCenter.shared.reloadTimelines(ofKind:)`.
    public var onWidgetDeckUpdated: (@MainActor @Sendable () -> Void)?
    public internal(set) var shouldShowOfflineUI: Bool = false
    public internal(set) var isManualReconnecting: Bool = false
    public internal(set) var lastReconnectError: String? = nil
    public static let foregroundOfflineGraceSeconds: TimeInterval = 8.0
    public var activeChatAgentId: String? {
        didSet {
            home.setActiveChatAgentId(activeChatAgentId)
            if let agentId = activeChatAgentId, !agentId.isEmpty {
                markNotificationsReadForAgent(agentId)
            }
        }
    }

    func syncActiveChatReadDebounced(agentId: String, force: Bool = false) {
        guard !agentId.isEmpty, isPaired else { return }
        let now = Date()
        if !force, let prev = lastMarkReadSentAt[agentId], now.timeIntervalSince(prev) < 0.5 {
            return
        }
        lastMarkReadSentAt[agentId] = now
        let httpRef = http
        Task {
            try? await httpRef.markAgentRead(id: agentId)
            try? await httpRef.markAgentViewed(id: agentId)
        }
    }
    public var pendingJumpEntryId: String?
    public var pendingChatSearchAgentId: String?
    public var isSettingsPresented: Bool = false
    public var settingsDeepLinkAnchor: String?
    public var settingsDeepLinkDestination: String?
    public var isAboutOnlyPresented: Bool = false
    public var isConnectorsPresented: Bool = false
    public var isPluginsPresented: Bool = false
    public var isWorkbenchPresented: Bool = false
    public var activeWorkbenchTabId: String? = nil
    public var workbenchLaunchParams: WorkbenchLaunchParams? = nil
    public var pendingPluginPanel: PluginPanelLaunchTarget? = nil

    public var normalizedWorkbenchTabs: [PluginRuntimeWorkbenchTab] {
        pluginRuntime?.normalizedWorkbenchTabs ?? []
    }

    public func openWorkbench(tabId: String? = nil, params: WorkbenchLaunchParams? = nil) {
        isSettingsPresented = false
        isConnectorsPresented = false
        isPluginsPresented = false
        let tabs = normalizedWorkbenchTabs
        if let tabId, tabs.contains(where: { $0.id == tabId }) {
            activeWorkbenchTabId = tabId
        } else if let paramsTab = params?.tabId, tabs.contains(where: { $0.id == paramsTab }) {
            activeWorkbenchTabId = paramsTab
        } else {
            activeWorkbenchTabId = tabs.first?.id ?? tabId
        }
        workbenchLaunchParams = params
        isWorkbenchPresented = true
    }

    public func closeWorkbench() {
        isWorkbenchPresented = false
        workbenchLaunchParams = nil
    }
    public var isAvatarStylePresented: Bool = false
    public var isAddAccountPresented: Bool = false
    public var showOnboarding: Bool = false
    public var avatarStyleTargetAgentId: String?
    public var pendingConnectParams: RokBotConnectUriParams?
    public var isAutoPairing: Bool = false
    public var toastMessage: String?

    // App-wide Voice Call state (persists across Home / Chat / Settings navigation)
    public var voiceCallAgentId: String?
    public var isVoiceCallPresented: Bool = false
    public var isVoiceCallExpanded: Bool = true
    public var voiceCallFeedbackAgentId: String?
    public var voiceCallFeedbackReceipt: VoiceCallReceipt?
    public internal(set) var pendingOptimisticVoiceReceiptsByAgent: [String: [VoiceCallReceipt]] = [:]
    public var onOptimisticVoiceReceiptCreated: (@MainActor (String, VoiceCallReceipt) -> Void)?

    public let http: RokBotHTTPClient
    public let secrets: any SecretStore
    public let store: PersistenceStore
    public let home: HomeViewModel
    public let voiceCall: VoiceCallEngine
    public let tailcat: TailcatTunnelManager
    public var isTailcatActive: Bool = false

    public static let longBackgroundThresholdSeconds: TimeInterval = 30
    public static let socketResetBackgroundThresholdSeconds: TimeInterval = 5

    public static func shouldResetSocketsOnResume(backgroundedAt: Date?, now: Date = Date()) -> Bool {
        guard let backgroundedAt else { return false }
        return now.timeIntervalSince(backgroundedAt) >= socketResetBackgroundThresholdSeconds
    }

    var mainSSE: SSEStreamClient?
    var notifSSE: SSEStreamClient?
    var pathMonitor: NWPathMonitor?
    var lastNetworkSignature: NetworkPathSignature?
    var audioRouteObserver: NSObjectProtocol?
    var audioRouteRefreshTask: Task<Void, Never>?
    var lastObservedWidgetContext: String?
    var scenePhaseTask: Task<Void, Never>?
    var offlineGraceTask: Task<Void, Never>?
    var snapshotSaveTask: Task<Void, Never>?
    var foregroundRetryTask: Task<Void, Never>?
    var lastSyncedHostLocaleKey: String?
    var backgroundedAt: Date?
    var pendingLastEventIds: [String: (hostId: String, id: String)] = [:]
    var lastEventIdFlushTask: Task<Void, Never>?
    var outboxTask: Task<Void, Never>?
    var activeTranscriptListener: (@MainActor (HostSSEEvent) -> Void)?
    var activeExtrasListener: (@MainActor (HostSSEEvent) -> Void)?
    var notificationWatermark = NotificationReadWatermark()

    public init(
        http: RokBotHTTPClient? = nil,
        secrets: (any SecretStore)? = nil,
        store: PersistenceStore? = nil,
        tailcatRuntime: (any TailcatNativeRuntime)? = nil
    ) {
        let resolvedHTTP = http ?? RokBotHTTPClient()
        let resolvedSecrets = secrets ?? KeychainStore()
        let resolvedStore: PersistenceStore
        if let store {
            resolvedStore = store
        } else {
            resolvedStore = (try? PersistenceStore(databaseURL: PersistenceStore.defaultDatabaseURL()))
                ?? (try! PersistenceStore(databaseURL: nil))
        }
        self.http = resolvedHTTP
        self.secrets = resolvedSecrets
        self.store = resolvedStore
        self.tailcat = TailcatTunnelManager(runtime: tailcatRuntime, secrets: resolvedSecrets)
        self.home = HomeViewModel(http: resolvedHTTP, store: resolvedStore)
        self.voiceCall = VoiceCallEngine(http: resolvedHTTP, store: resolvedStore)

        Task { [weak self] in
            await self?.bootstrap()
        }
    }

    public func bootstrap() async {
        defer { isBootstrapping = false }
        appearance = await store.loadAppearance()
        let savedLanguage = await store.loadLanguage()
        if !languageManuallySet {
            language = savedLanguage
            L10n.language = savedLanguage
        }
        globalAvatarStyle = await store.loadGlobalAvatarStyle()
        hapticsEnabled = await store.loadHapticsEnabled()
        botColorInChat = await store.loadBotColorInChat()
        streamingReplies = await store.loadStreamingReplies()
        RokBotHaptics.isEnabled = hapticsEnabled

        await http.setUnauthorizedHandler { [weak self] in
            await MainActor.run {
                self?.handleUnauthorized()
            }
        }
        await http.setTailcatFailureHandler { [weak self] in
            await MainActor.run {
                self?.handleTailcatTransportFailure()
            }
        }

        self.savedAccounts = await store.loadSavedAccounts()

        if let savedHost = await store.loadHostProfile(),
           let token = try? secrets.loadSecret(forAccount: savedHost.hostId),
           !token.isEmpty {
            let isTcGateway = TailcatTunnelManager.looksLikeTailcatInput(savedHost.gatewayUrl)
            let directURL = isTcGateway ? nil : URL(string: savedHost.gatewayUrl)
            let savedTcLink = TailcatTunnelManager.normalizeLink(savedHost.tailcatLink ?? (isTcGateway ? savedHost.gatewayUrl : ""))
            self.hostProfile = savedHost
            self.isPaired = true
            self.isBootstrapping = false
            voiceCall.configure(hostId: savedHost.hostId)
            if let directURL {
                await http.configureDualPath(directBaseURL: directURL, tailcatBaseURL: nil, token: token)
                await syncCurrentAccountToStore(token: token)
                await evaluateOnboardingStatus(for: savedHost)
                await loadCachedHome(hostId: savedHost.hostId)
                await startStreams(profile: savedHost, baseURL: directURL, token: token)
                await refreshAll()
                if savedHost.preferTailcat, let tc = savedTcLink, await tailcat.isRuntimeAvailable() {
                    scheduleTailcatActivation(link: tc, directURL: directURL, token: token, epoch: sessionEpoch)
                }
            } else if let tc = savedTcLink, await tailcat.isRuntimeAvailable() {
                if let started = await tailcat.startAndProbe(link: tc, timeoutSeconds: 10, probe: { [http] u in
                    await http.probeHealth(baseURL: u)
                }) {
                    await http.configureDualPath(directBaseURL: nil, tailcatBaseURL: started.localURL, token: token)
                    self.isTailcatActive = true
                    self.routeMode = await tailcat.routeLabel(hasConfiguredLink: true, preferTailcat: true)
                    await syncCurrentAccountToStore(token: token)
                    await evaluateOnboardingStatus(for: savedHost)
                    await loadCachedHome(hostId: savedHost.hostId)
                    await startStreams(profile: savedHost, baseURL: started.localURL, token: token)
                    await refreshAll()
                }
            }
            startNetworkMonitor()
            startAudioRouteMonitoring()
            Task { [weak self] in
                await self?.checkAppUpdates(force: false)
            }
        } else {
            self.isBootstrapping = false
        }
    }

    public func setAppearance(_ newAppearance: AppAppearance) {
        appearance = newAppearance
        Task { try? await store.saveAppearance(newAppearance) }
    }

    public func setLanguage(_ newLanguage: AppLanguage) {
        languageManuallySet = true
        language = newLanguage
        L10n.language = newLanguage
        Task { try? await store.saveLanguage(newLanguage) }
        if isPaired {
            let effective = L10n.effectiveLocaleCode(for: newLanguage)
            lastSyncedHostLocaleKey = "\(hostProfile?.hostId ?? ""):\(effective)"
            Task { _ = try? await http.setHostSettings(["osLocale": .string(effective)]) }
        }
    }

    public func setGlobalAvatarStyle(_ style: BotAvatarStyle) {
        globalAvatarStyle = style
        Task {
            try? await store.saveGlobalAvatarStyle(style)
            _ = try? await http.setHostSettings(["defaultBotAvatarStyle": .string(style.rawValue)])
        }
    }

    public func setWidgetStyle(_ config: WidgetStyleConfig) {
        widgetStyle = config
        WidgetDeckSharedStore.saveStyle(config)
        onWidgetDeckUpdated?()
    }

    public func setHapticsEnabled(_ enabled: Bool) {
        hapticsEnabled = enabled
        RokBotHaptics.isEnabled = enabled
        Task {
            try? await store.saveHapticsEnabled(enabled)
            if let updated = try? await http.setHostSettings(["hapticFeedbackEnabled": .bool(enabled)]) {
                home.updateSettings(updated)
            }
        }
    }

    public func setBotColorInChat(_ enabled: Bool) {
        botColorInChat = enabled
        Task {
            try? await store.saveBotColorInChat(enabled)
            if let updated = try? await http.setHostSettings(["botColorInChatEnabled": .bool(enabled)]) {
                home.updateSettings(updated)
            }
        }
    }

    public func setStreamingReplies(_ enabled: Bool) {
        streamingReplies = enabled
        Task {
            try? await store.saveStreamingReplies(enabled)
            if let updated = try? await http.setHostSettings(["streamingReplies": .bool(enabled)]) {
                home.updateSettings(updated)
            }
        }
    }

    public func openAgent(_ agentId: String, jumpToEntryId: String? = nil) {
        pendingJumpEntryId = jumpToEntryId
        home.pendingJumpEntryId = jumpToEntryId
        isSettingsPresented = false
        isConnectorsPresented = false
        isAvatarStylePresented = false
        activeChatAgentId = agentId
    }

    public func consumePendingJumpEntryId() -> String? {
        let id = pendingJumpEntryId ?? home.consumePendingJumpEntryId()
        pendingJumpEntryId = nil
        return id
    }

    public func updateCachedProfile(displayName: String?, avatarDataUrl: String?) {
        if let displayName { self.profileDisplayName = displayName }
        self.profileAvatarDataUrl = avatarDataUrl
    }

    public func setAgentAvatarStyle(agentId: String, style: BotAvatarStyle) async throws {
        if let updated = try await http.patchAgentAvatarStyle(id: agentId, style: style) {
            home.upsertAgent(updated)
        } else if var local = home.agent(for: agentId) {
            local.avatarStyle = style
            local.explicitAvatarStyle = style
            home.upsertAgent(local)
        }
    }

    public func resolvedAvatarStyle(for agent: AgentSummary) -> BotAvatarStyle {
        agent.explicitAvatarStyle ?? globalAvatarStyle
    }
}
