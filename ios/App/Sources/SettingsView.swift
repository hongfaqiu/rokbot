import AVFoundation
import Charts
import PhotosUI
import RokBotCore
import SwiftUI
import UIKit
import UniformTypeIdentifiers

// MARK: - Helpers (Language Variant, Friendly Sound Labels)

let languageVariantDefaultsKey = "rokbot.languageVariant"
let maxQuickPhraseLength = 120

func effectiveLanguageKey(for language: AppLanguage) -> String {
    if language == .zhCN, UserDefaults.standard.string(forKey: languageVariantDefaultsKey) == "zh-TW" {
        return "zh-TW"
    }
    return language.rawValue
}

func friendlyLanguageLabel(_ key: String) -> String {
    if key == "system" { return L10n.t("跟随系统", "System") }
    return AppLanguage.fromCode(key).nativeName
}

func friendlySoundLabel(_ soundKey: String) -> String {
    let norm = NotificationSoundCatalog.normalize(soundKey)
    switch norm {
    case "ping-1-open-blip": return L10n.t("轻柔提示音", "Open Blip")
    case "ping-2-tick": return L10n.t("清脆滴答", "Tick")
    case "ping-3-double-tick": return L10n.t("双响提示", "Double Tick")
    case "ping-4-chime-a": return L10n.t("铃音 A", "Chime A")
    case "ping-5-chime-b": return L10n.t("铃音 B", "Chime B")
    case "custom": return L10n.t("自定义", "Custom")
    default: return L10n.t("轻柔提示音", "Open Blip")
    }
}

// MARK: - SettingsView

struct SettingsHiddenCallButtonHost: View {
    let session: AppSessionViewModel
    let onTap: () -> Void

    var body: some View {
        let agent = session.voiceCallAgentId.flatMap { session.home.agent(for: $0) }
        HiddenCallButton(
            durationSeconds: session.voiceCall.durationSeconds,
            compact: true,
            agent: agent,
            avatarStyle: session.globalAvatarStyle,
            isMuted: session.voiceCall.isMuted,
            callState: session.voiceCall.state,
            http: session.http,
            onTap: onTap
        )
    }
}

struct SettingsView: View {
    @Bindable var session: AppSessionViewModel
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme
    @State private var vm: SettingsViewModel
    @State private var path: [SettingsPage] = []
    @State private var highlightedAnchor: String?

    // Account metadata fetched from /local/profile
    @State private var profileMeta: ProfileResponse? = nil

    // Local optimistic states for Host settings so failed mutations roll back cleanly with explicit error banner
    @State private var autoTimeZone: Bool = true
    @State private var autoReviewEnabled: Bool = false
    @State private var localToolPermission: String = "ask"
    @State private var highRiskCommandApprovalEnabled: Bool = true
    @State private var notificationsEnabled: Bool = true
    @State private var notificationFrequency: String = "every-reply"
    @State private var notificationSound: String = LocalNotificationManager.shared.selectedSound
    @State private var playNotificationSound: Bool = LocalNotificationManager.shared.playSound

    @State private var mutationError: String? = nil

    @State private var showSignOutConfirm = false
    @State private var showAccountSignInSheet = false
    @State private var showAccountSwitcher = false

    init(session: AppSessionViewModel) {
        self.session = session
        _vm = State(initialValue: SettingsViewModel(session: session))
    }

    enum SettingsPage: String, Hashable {
        case account, usage, autoReview, vault, memory, plugins, connectors, avatarStyle, widgetStyle, computers, timezone, migrate, models, suggestions, proactive, taskProgress, notifications, appearance, language, haptics, context, library, connection, diagnostics, updates, about
    }

    private var accountDisplayName: String {
        if let name = profileMeta?.displayName, !name.isEmpty { return name }
        if !vm.profileName.isEmpty { return vm.profileName }
        if let name = session.profileDisplayName, !name.isEmpty { return name }
        if let name = session.hostProfile?.user?.displayName, !name.isEmpty { return name }
        return accountUsername.isEmpty ? "RokBot" : accountUsername
    }

    private var accountAvatarDataUrl: String? {
        profileMeta?.avatarDataUrl ?? vm.profileAvatarDataUrl ?? session.profileAvatarDataUrl
    }

    private var accountUsername: String {
        profileMeta?.username ?? session.hostProfile?.user?.username ?? ""
    }

    private var accountRole: String {
        profileMeta?.role ?? session.hostProfile?.user?.role ?? ""
    }

    private var isMemberRole: Bool {
        accountRole.lowercased() == "member"
    }

    private var isAdminRole: Bool {
        accountRole.lowercased() == "admin"
    }

    private var accountHostLabel: String {
        if let hostName = profileMeta?.hostName, !hostName.isEmpty { return hostName }
        if let raw = session.hostProfile?.gatewayUrl, let url = URL(string: raw), let h = url.host, !h.isEmpty {
            return h
        }
        return session.hostProfile?.gatewayUrl ?? "RokBot Host"
    }

    private var accountSubtitle: String {
        var parts: [String] = []
        if !accountUsername.isEmpty { parts.append("@\(accountUsername)") }
        parts.append(accountHostLabel)
        return parts.joined(separator: " · ")
    }

    var body: some View {
        let _ = session.language
        let p = RokBotPalette.forScheme(scheme)
        NavigationStack(path: $path) {
            ZStack(alignment: .top) {
                ScrollViewReader { proxy in
                    ScrollView {
                        VStack(alignment: .leading, spacing: 14) {
                            Color.clear.frame(height: 64)
                            if let mutationError {
                                errorBanner(mutationError, palette: p) {
                                    self.mutationError = nil
                                }
                            }

                            // 1. Account & Usage (1:1 r7-android-settings.png)
                            RokBotCardGroup {
                                Button {
                                    RokBotHaptics.lightClick()
                                    path.append(.account)
                                } label: {
                                    HStack(spacing: 12) {
                                        UserProfileAvatarView(
                                            name: accountDisplayName,
                                            dataUrl: accountAvatarDataUrl,
                                            size: 48
                                        )
                                        VStack(alignment: .leading, spacing: 3) {
                                            HStack(spacing: 6) {
                                                Text(accountDisplayName)
                                                    .font(.system(size: RokBotType.listTitleSize, weight: .semibold))
                                                    .foregroundStyle(p.textPrimary)
                                                    .lineLimit(1)
                                                if !accountRole.isEmpty {
                                                    let isAdmin = accountRole.lowercased() == "admin"
                                                    Text(isAdmin ? L10n.t("管理员", "Admin") : L10n.t("成员", "Member"))
                                                        .font(.system(size: 10.5, weight: .semibold))
                                                        .foregroundStyle(p.textPrimary)
                                                        .padding(.horizontal, 7)
                                                        .padding(.vertical, 2)
                                                        .background(isAdmin ? p.accent.opacity(0.12) : p.bgSurface2)
                                                        .clipShape(Capsule())
                                                        .overlay(Capsule().stroke(p.border, lineWidth: 0.8))
                                                }
                                            }
                                            Text(accountSubtitle)
                                                .font(.system(size: 13))
                                                .foregroundStyle(p.textSecondary)
                                                .lineLimit(1)
                                        }
                                        Spacer()
                                        ChevronGlyph()
                                    }
                                    .padding(.horizontal, 16)
                                    .padding(.vertical, 12)
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                                .id("account")
                                .background(highlightBg("account", palette: p))

                                RokBotDivider()

                                navRow(
                                    title: L10n.t("切换 / 管理账号", "Switch / Manage Accounts"),
                                    icon: "person.2.circle",
                                    trailing: session.savedAccounts.count > 1 ? "\(session.savedAccounts.count)" : nil,
                                    palette: p
                                ) {
                                    showAccountSwitcher = true
                                }
                            }

                            // 1. Preferences
                            let freqLabel: String = {
                                switch notificationFrequency {
                                case "task-complete": return L10n.t("仅任务完成", "Task complete")
                                case "attention-only", "action-needed": return L10n.t("仅需处理", "Needs attention")
                                default: return L10n.t("每条回复", "Every reply")
                                }
                            }()
                            sectionLabel(L10n.t("偏好设置", "Preferences"), palette: p)
                            RokBotCardGroup {
                                navRow(
                                    title: L10n.t("外观与交互", "Appearance & Interaction"),
                                    icon: "paintpalette",
                                    trailing: "\(session.appearance.displayName) · \(friendlyLanguageLabel(effectiveLanguageKey(for: session.language)))",
                                    palette: p
                                ) {
                                    path.append(.appearance)
                                }
                                .id("appearance")
                                .background(highlightBg("appearance", palette: p))

                                RokBotDivider()

                                navRow(
                                    title: L10n.t("桌面小卡片", "Home Screen Widgets"),
                                    icon: "square.grid.2x2",
                                    trailing: session.widgetStyle.summaryLabel(isChinese: session.effectiveLocaleCode.lowercased().hasPrefix("zh")),
                                    palette: p
                                ) {
                                    path.append(.widgetStyle)
                                }
                                .id("widget-style")
                                .background(highlightBg("widget-style", palette: p))

                                RokBotDivider()

                                navRow(
                                    title: L10n.t("对话与流式", "Chat & Streaming"),
                                    icon: "sparkles",
                                    trailing: session.streamingReplies ? L10n.t("流式开", "Streaming on") : L10n.t("流式关", "Streaming off"),
                                    palette: p
                                ) {
                                    path.append(.suggestions)
                                }
                                .id("input-suggestions")
                                .background(highlightBg("input-suggestions", palette: p))

                                RokBotDivider()

                                navRow(title: L10n.t("主动互动", "Proactive"), icon: "bolt.fill", palette: p) {
                                    path.append(.proactive)
                                }
                                .id("proactive-interaction")
                                .background(highlightBg("proactive-interaction", palette: p))

                                RokBotDivider()

                                navSubtitleRow(
                                    title: L10n.t("任务进度看板", "Task Progress Board"),
                                    subtitle: L10n.t("查看并管理所有 Bot 的进行中任务", "Track and manage active tasks across Bots"),
                                    icon: "checklist",
                                    palette: p
                                ) {
                                    path.append(.taskProgress)
                                }
                                .id("task-progress")
                                .background(highlightBg("task-progress", palette: p))

                                RokBotDivider()

                                navRow(
                                    title: L10n.t("通知与音效", "Notifications & Sound"),
                                    icon: "bell",
                                    trailing: notificationsEnabled ? freqLabel : L10n.t("已关闭", "Off"),
                                    palette: p
                                ) {
                                    path.append(.notifications)
                                }
                                .id("notifications")
                                .background(highlightBg("notifications", palette: p))
                            }

                            // 2. Models & Safety
                            let toolPermLabel: String = {
                                switch localToolPermission {
                                case "always": return L10n.t("始终允许", "Always")
                                case "never": return L10n.t("禁止", "Never")
                                default: return L10n.t("每次询问", "Ask")
                                }
                            }()
                            sectionLabel(L10n.t("模型与安全", "Models & Safety"), palette: p)
                            RokBotCardGroup {
                                if isAdminRole {
                                    navRow(
                                        title: L10n.t("默认模型", "Default Model"),
                                        icon: "cpu",
                                        palette: p
                                    ) {
                                        path.append(.models)
                                    }
                                    .id("model")
                                    .background(highlightBg("model", palette: p))

                                    RokBotDivider()
                                }

                                navRow(title: L10n.t("用量统计", "Usage"), icon: "chart.bar.fill", palette: p) {
                                    path.append(.usage)
                                }
                                .id("usage")
                                .background(highlightBg("usage", palette: p))

                                if isAdminRole {
                                    RokBotDivider()

                                    navRow(
                                        title: L10n.t("自动审查", "Auto Review"),
                                        icon: "checkmark.shield",
                                        trailing: autoReviewEnabled ? "\(L10n.t("开", "On")) · \(toolPermLabel)" : L10n.t("关", "Off"),
                                        palette: p
                                    ) {
                                        path.append(.autoReview)
                                    }
                                    .id("auto-review")
                                    .background(highlightBg("auto-review", palette: p))
                                }

                                RokBotDivider()

                                navSubtitleRow(
                                    title: L10n.t("密钥保险库", "Vault Secrets"),
                                    subtitle: L10n.t("加密环境变量与全局 / Bot 密钥", "Encrypted env vars & global/Bot secrets"),
                                    icon: "key.fill",
                                    palette: p
                                ) {
                                    path.append(.vault)
                                }
                                .id("vault")
                                .background(highlightBg("vault", palette: p))
                            }

                            // 3. Extensions
                            sectionLabel(L10n.t("扩展与能力", "Extensions"), palette: p)
                            RokBotCardGroup {
                                if isAdminRole {
                                    navSubtitleRow(
                                        title: L10n.t("插件市场与扩展", "Plugins & Marketplace"),
                                        subtitle: L10n.t("UI 主题、扩展槽位与自定义插件工坊", "UI themes, slot extensions & custom studio"),
                                        icon: "puzzlepiece.extension.fill",
                                        palette: p
                                    ) {
                                        path.append(.plugins)
                                    }
                                    .id("plugins")
                                    .background(highlightBg("plugins", palette: p))

                                    RokBotDivider()

                                    navSubtitleRow(
                                        title: L10n.t("连接应用", "Connect apps"),
                                        subtitle: L10n.t("MCP、CUA 桌面操控与 OAuth 连接器", "MCP, Desktop CUA & OAuth connectors"),
                                        icon: "point.3.connected.trianglepath.dotted",
                                        palette: p
                                    ) {
                                        path.append(.connectors)
                                    }
                                    .id("connectors")
                                    .background(highlightBg("connectors", palette: p))

                                    RokBotDivider()
                                }

                                navRow(title: L10n.t("Bot 的电脑", "Bot computer"), icon: "laptopcomputer", palette: p) {
                                    path.append(.computers)
                                }
                                .id("computers")
                                .background(highlightBg("computers", palette: p))
                            }

                            // 4. System & Data
                            sectionLabel(L10n.t("系统与数据", "System & Data"), palette: p)
                            RokBotCardGroup {
                                navSubtitleRow(
                                    title: L10n.t("长期记忆", "Memory"),
                                    subtitle: L10n.t("共享用户画像、自动提炼条目与归档", "Shared user memory, extracted items & archive"),
                                    icon: "brain.head.profile",
                                    palette: p
                                ) {
                                    path.append(.memory)
                                }
                                .id("memory")
                                .background(highlightBg("memory", palette: p))

                                RokBotDivider()

                                if isAdminRole {
                                    navRow(title: L10n.t("数据与迁移", "Data & Migration"), icon: "square.and.arrow.down", palette: p) {
                                        path.append(.migrate)
                                    }
                                    .id("migrate")
                                    .background(highlightBg("migrate", palette: p))

                                    RokBotDivider()
                                }

                                navRow(title: L10n.t("资料库", "Library"), icon: "folder", palette: p) {
                                    path.append(.library)
                                }
                                .id("library")
                                .background(highlightBg("library", palette: p))

                                RokBotDivider()

                                navRow(title: L10n.t("上下文总览", "Context"), icon: "square.stack.3d.up", palette: p) {
                                    path.append(.context)
                                }
                                .id("context")
                                .background(highlightBg("context", palette: p))

                                RokBotDivider()

                                navRow(
                                    title: L10n.t("时区", "Time zone"),
                                    icon: "globe",
                                    trailing: autoTimeZone ? L10n.t("自动", "Auto") : (vm.hostSettings.userTimeZone ?? TimeZone.current.identifier),
                                    palette: p
                                ) {
                                    path.append(.timezone)
                                }
                                .id("timezone")
                                .background(highlightBg("timezone", palette: p))

                                RokBotDivider()

                                navRow(title: L10n.t("运行诊断", "Run Diagnostics"), icon: "waveform.path.ecg", palette: p) {
                                    path.append(.diagnostics)
                                }
                                .id("diagnostics")
                                .background(highlightBg("diagnostics", palette: p))

                                RokBotDivider()

                                navRow(title: L10n.t("更新", "Updates"), icon: "arrow.down.circle", palette: p) {
                                    path.append(.updates)
                                }
                                .id("updates")
                                .background(highlightBg("updates", palette: p))

                                RokBotDivider()

                                navRow(title: L10n.t("关于", "About"), icon: "info.circle", palette: p) {
                                    path.append(.about)
                                }
                                .id("about")
                                .background(highlightBg("about", palette: p))
                            }

                            RokBotCardGroup {
                                Button {
                                    showSignOutConfirm = true
                                } label: {
                                    HStack(spacing: 12) {
                                        Image(systemName: "rectangle.portrait.and.arrow.right")
                                            .font(.system(size: 16))
                                            .foregroundStyle(p.danger)
                                            .frame(width: 22)
                                        Text(L10n.t("退出登录", "Sign out"))
                                            .font(.system(size: RokBotType.navRowSize, weight: .medium))
                                            .foregroundStyle(p.danger)
                                        Spacer()
                                    }
                                    .padding(.horizontal, 16)
                                    .frame(minHeight: RokBotSize.rowMin)
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        .padding(.horizontal, 16)
                        .padding(.bottom, 32)
                    }
                    .onAppear {
                        let rawDest = session.settingsDeepLinkDestination
                        session.settingsDeepLinkDestination = nil
                        if let rawDest {
                            if rawDest == "accountSwitcher" {
                                showAccountSwitcher = true
                            } else if rawDest == "signOut" {
                                showSignOutConfirm = true
                            } else if let targetPage = SettingsPage(rawValue: rawDest), path.last != targetPage {
                                path.append(targetPage)
                            }
                        }
                        if let rawAnchor = session.settingsDeepLinkAnchor {
                            let anchor = Self.resolveScrollAnchor(rawAnchor)
                            highlightedAnchor = anchor
                            withAnimation { proxy.scrollTo(anchor, anchor: .center) }
                            if rawDest == nil && anchor == "diagnostics" && path.isEmpty {
                                path.append(.diagnostics)
                            } else if rawDest == nil && anchor == "vault" && path.isEmpty {
                                path.append(.vault)
                            } else if rawDest == nil && anchor == "memory" && path.isEmpty {
                                path.append(.memory)
                            }
                            Task {
                                try? await Task.sleep(nanoseconds: 1_200_000_000)
                                highlightedAnchor = nil
                                session.settingsDeepLinkAnchor = nil
                            }
                        }
                    }
                }

                // Floating frosted [X] close button over subtle scroll fade (1:1 ref-11-settings.png)
                ZStack(alignment: .topLeading) {
                    LinearGradient(
                        colors: [p.bgPaper, p.bgPaper.opacity(0.86), p.bgPaper.opacity(0)],
                        startPoint: .top,
                        endPoint: .bottom
                    )
                    .frame(height: 72)
                    .allowsHitTesting(false)

                    HStack(spacing: 10) {
                        Button {
                            RokBotHaptics.lightClick()
                            dismiss()
                        } label: {
                            Image(systemName: "xmark")
                                .font(.system(size: 20, weight: .semibold))
                                .foregroundStyle(p.textPrimary)
                                .frame(width: 42, height: 42)
                                .rokBotGlassPill(in: Circle(), palette: p, scheme: scheme)
                        }
                        .buttonStyle(.plain)
                        .frame(minWidth: RokBotSize.minTouchTarget, minHeight: RokBotSize.minTouchTarget)
                        .accessibilityLabel(L10n.t("关闭", "Close"))

                        Text(L10n.t("设置", "Settings"))
                            .font(.system(size: 20, weight: .bold))
                            .foregroundStyle(p.textPrimary)

                        Spacer()

                        if session.isVoiceCallPresented && !session.isVoiceCallExpanded {
                            SettingsHiddenCallButtonHost(session: session) {
                                dismiss()
                                session.expandVoiceCall()
                            }
                        }
                    }
                    .padding(.horizontal, RokBotPad.headerHorizontal)
                    .padding(.vertical, RokBotPad.headerVertical)
                }
            }
            .background(p.bgSidebar.ignoresSafeArea())
            .navigationBarHidden(true)
            .task { await loadAllMain() }
            .navigationDestination(for: SettingsPage.self) { page in
                destination(for: page)
                    .enableInteractivePopGesture()
            }
            .sheet(isPresented: $showAccountSignInSheet) {
                PairingView(session: session, isModal: true, startInLoginForm: true) {
                    showAccountSignInSheet = false
                }
            }
            .sheet(isPresented: $showAccountSwitcher) {
                AccountSwitcherSheet(
                    session: session,
                    onOpenAccountProfile: {
                        showAccountSwitcher = false
                        path.append(.account)
                    },
                    onAddAccount: {
                        showAccountSwitcher = false
                        showAccountSignInSheet = true
                    }
                )
                .presentationDetents([.medium, .large])
                .presentationCornerRadius(RokBotRadius.sheet)
            }
            .alert(L10n.t("退出登录？", "Sign out?"), isPresented: $showSignOutConfirm) {
                Button(L10n.t("退出登录", "Sign out"), role: .destructive) {
                    Task {
                        await session.signOut(revokeOnHost: false)
                        dismiss()
                    }
                }
                Button(L10n.t("取消", "Cancel"), role: .cancel) {}
            } message: {
                Text(L10n.t("将退出当前设备会话并返回登录页面。", "Signs out of this device and returns to the Sign In screen."))
            }
            .overlay {
                IncomingCallOverlayHost(session: session)
            }
        }
    }

    private func loadAllMain() async {
        await vm.loadMain()
        if let fetchedProfile = try? await session.http.fetchProfile() {
            profileMeta = fetchedProfile
        }
        autoTimeZone = !vm.hostSettings.userTimeZoneOverride
        autoReviewEnabled = vm.hostSettings.autoReviewEnabled
        localToolPermission = vm.hostSettings.localToolPermission
        highRiskCommandApprovalEnabled = vm.hostSettings.highRiskCommandApprovalEnabled
        notificationsEnabled = vm.hostSettings.notificationsEnabled
        notificationFrequency = vm.notificationSettings.frequency
        LocalNotificationManager.shared.syncFromHost(vm.notificationSettings)
        notificationSound = LocalNotificationManager.shared.selectedSound
        playNotificationSound = LocalNotificationManager.shared.playSound
    }

    private static func resolveScrollAnchor(_ raw: String) -> String {
        switch raw.lowercased() {
        case "streaming", "suggestions": return "input-suggestions"
        case "avatar-style", "language", "haptics", "theme": return "appearance"
        case "widget", "widgets", "widget-style": return "widget-style"
        case "autoreview", "auto-review": return "auto-review"
        case "vault", "secrets", "vault-secrets": return "vault"
        case "memory", "shared-memory": return "memory"
        case "models": return "model"
        case "proactive": return "proactive-interaction"
        case "tasks": return "task-progress"
        case "notification-sound", "sound", "push": return "notifications"
        default: return raw.lowercased()
        }
    }

    @ViewBuilder
    private func destination(for page: SettingsPage) -> some View {
        switch page {
        case .account:
            AccountProfileView(
                vm: vm,
                session: session,
                initialProfile: profileMeta,
                onOpenConnection: { path.append(.connection) }
            ) { updated in
                profileMeta = updated
            }
        case .usage:
            UsageReportView(session: session, initialAgentId: nil) {
                if !path.isEmpty { path.removeLast() }
            }
            .navigationBarBackButtonHidden(true)
        case .autoReview:
            AutoReviewSettingsView(
                vm: vm,
                session: session,
                autoReviewEnabled: $autoReviewEnabled,
                localToolPermission: $localToolPermission,
                highRiskCommandApprovalEnabled: $highRiskCommandApprovalEnabled,
                isAdminRole: isAdminRole
            )
        case .vault:
            VaultSecretsView(session: session)
        case .memory:
            SharedMemorySettingsView(session: session)
        case .plugins: PluginMarketplaceView(session: session, embeddedInNavigation: true, onOpenComputers: { path.append(.computers) })
        case .connectors: ConnectorsView(session: session, embeddedInNavigation: true, onOpenComputers: { path.append(.computers) })
        case .avatarStyle: AvatarStyleView(session: session)
        case .widgetStyle: WidgetStyleSettingsView(session: session)
        case .computers: ComputersSettingsView(vm: vm, session: session)
        case .timezone: TimezoneSettingsView(session: session, autoTimeZone: $autoTimeZone) { await loadAllMain() }
        case .library: GlobalLibrarySettingsView(session: session)
        case .context: GlobalContextSettingsView(vm: vm, session: session)
        case .migrate: MigrateSettingsView(session: session)
        case .models: ModelsSettingsView(vm: vm, session: session)
        case .suggestions: InputSuggestionsView(session: session)
        case .proactive:
            RokBotProactiveSettingsView(
                session: session,
                onOpenModels: { path.append(.models) }
            )
        case .taskProgress: TaskProgressBoardView(session: session)
        case .notifications:
            NotificationSoundsView(
                session: session,
                notificationsEnabled: $notificationsEnabled,
                notificationFrequency: $notificationFrequency,
                selectedSound: $notificationSound,
                playSound: $playNotificationSound
            )
        case .appearance:
            AppearanceSettingsView(
                session: session,
                onOpenAvatarStyle: { path.append(.avatarStyle) },
                onOpenLanguage: { path.append(.language) },
                onOpenHaptics: { path.append(.haptics) }
            )
        case .language: LanguageSettingsView(session: session)
        case .haptics: HapticsSettingsView(session: session)
        case .connection: ConnectionSettingsView(session: session, onOpenDiagnostics: { path.append(.diagnostics) }) { dismiss() }
        case .diagnostics: DiagnosticsSettingsView(session: session)
        case .updates: UpdatesSettingsView(session: session)
        case .about: AboutSettingsView(session: session, onReplayOnboarding: { dismiss() })
        }
    }

    private func highlightBg(_ anchor: String, palette p: RokBotPalette) -> Color {
        highlightedAnchor == anchor ? p.accent.opacity(0.08) : Color.clear
    }

    private func errorBanner(_ message: String, palette p: RokBotPalette, onDismiss: @escaping () -> Void) -> some View {
        HStack(spacing: 10) {
            Image(systemName: "exclamationmark.triangle.fill")
                .foregroundStyle(p.danger)
            Text(message)
                .font(.system(size: 13))
                .foregroundStyle(p.textPrimary)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button(action: onDismiss) {
                Image(systemName: "xmark")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(p.textSecondary)
            }
            .buttonStyle(.plain)
        }
        .padding(12)
        .background(p.danger.opacity(scheme == .dark ? 0.18 : 0.09))
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .stroke(p.danger.opacity(0.35), lineWidth: 1)
        )
    }

    private func sectionLabel(_ title: String, palette p: RokBotPalette) -> some View {
        Text(title)
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(p.textMuted)
            .padding(.leading, 8)
            .padding(.top, 4)
    }

    private func navRow(
        title: String,
        icon: String? = nil,
        trailing: String? = nil,
        trailingIcon: String? = nil,
        palette p: RokBotPalette,
        action: @escaping () -> Void
    ) -> some View {
        Button {
            RokBotHaptics.lightClick()
            action()
        } label: {
            HStack(spacing: 12) {
                if let icon {
                    Image(systemName: icon)
                        .font(.system(size: 21))
                        .foregroundStyle(p.textPrimary)
                        .frame(width: 26)
                }
                Text(title)
                    .font(.system(size: 16.5))
                    .foregroundStyle(p.textPrimary)
                Spacer()
                if let trailing, !trailing.isEmpty {
                    Text(trailing)
                        .font(.system(size: 14))
                        .foregroundStyle(p.textSecondary)
                }
                if let trailingIcon {
                    Image(systemName: trailingIcon)
                        .font(.system(size: 14))
                        .foregroundStyle(p.textMuted)
                } else {
                    ChevronGlyph()
                }
            }
            .padding(.horizontal, 16)
            .frame(minHeight: 56)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func navSubtitleRow(
        title: String,
        subtitle: String,
        icon: String,
        palette p: RokBotPalette,
        action: @escaping () -> Void
    ) -> some View {
        Button {
            RokBotHaptics.lightClick()
            action()
        } label: {
            HStack(spacing: 12) {
                Image(systemName: icon)
                    .font(.system(size: 21))
                    .foregroundStyle(p.textPrimary)
                    .frame(width: 26)
                VStack(alignment: .leading, spacing: 3) {
                    Text(title)
                        .font(.system(size: 16.5))
                        .foregroundStyle(p.textPrimary)
                    Text(subtitle)
                        .font(.system(size: 13.5))
                        .foregroundStyle(p.textSecondary)
                        .lineLimit(2)
                }
                Spacer()
                ChevronGlyph()
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 13)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

