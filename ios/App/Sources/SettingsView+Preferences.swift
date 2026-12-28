import AVFoundation
import Charts
import PhotosUI
import RokBotCore
import SwiftUI
import UIKit
import UniformTypeIdentifiers


// MARK: - Appearance (with Bot Color in Chat), Language (with zh-TW), Haptics, Timezone, Task Progress Board

struct AppearanceSettingsView: View {
    @Bindable var session: AppSessionViewModel
    var onOpenAvatarStyle: () -> Void = {}
    var onOpenLanguage: () -> Void = {}
    var onOpenHaptics: () -> Void = {}
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text(L10n.t("主题模式", "Theme"))
                    .font(.system(size: RokBotType.sectionLabelSize, weight: RokBotType.sectionLabelWeight))
                    .foregroundStyle(p.textSecondary)
                    .padding(.leading, 6)

                // 3 Visual Light / Dark / System Mini-Chat Preview Cards
                HStack(spacing: 10) {
                    ForEach(AppAppearance.allCases) { item in
                        appearancePreviewCard(item, selected: session.appearance == item, palette: p)
                    }
                }

                Text(L10n.t("聊天个性化", "Chat Personalization"))
                    .font(.system(size: RokBotType.sectionLabelSize, weight: RokBotType.sectionLabelWeight))
                    .foregroundStyle(p.textSecondary)
                    .padding(.leading, 6)

                RokBotCardGroup {
                    HStack(spacing: 12) {
                        Image(systemName: "paintpalette")
                            .font(.system(size: 16))
                            .foregroundStyle(p.textPrimary)
                            .frame(width: 24)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(L10n.t("聊天中使用 Bot 主题色", "Bot Color in Chat"))
                                .font(.system(size: RokBotType.navRowSize))
                                .foregroundStyle(p.textPrimary)
                            Text(L10n.t("使用每个 Bot 的主题色柔和点缀聊天界面", "Tint chat accents subtly with each Bot's color"))
                                .font(.system(size: 13))
                                .foregroundStyle(p.textSecondary)
                        }
                        Spacer()
                        Toggle("", isOn: Binding(
                            get: { session.botColorInChat },
                            set: { enabled in session.setBotColorInChat(enabled) }
                        ))
                        .labelsHidden()
                        .toggleStyle(RokBotMonochromeToggleStyle())
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 12)

                    RokBotDivider()

                    // Live Bot Color Preview
                    liveBotColorPreview(enabled: session.botColorInChat, palette: p)
                }

                Text(L10n.t("图标、语言与触感", "Icon, Language & Haptics"))
                    .font(.system(size: RokBotType.sectionLabelSize, weight: RokBotType.sectionLabelWeight))
                    .foregroundStyle(p.textSecondary)
                    .padding(.leading, 6)

                RokBotCardGroup {
                    Button {
                        RokBotHaptics.lightClick()
                        onOpenAvatarStyle()
                    } label: {
                        HStack(spacing: 12) {
                            RokBotLivingAvatar(
                                style: session.globalAvatarStyle,
                                seed: "settings-preview",
                                name: "RokBot",
                                size: 26,
                                isActive: false
                            )
                            Text(L10n.t("Bot 图标样式", "Bot Icon Style"))
                                .font(.system(size: RokBotType.navRowSize))
                                .foregroundStyle(p.textPrimary)
                            Spacer()
                            Text(L10n.t(session.globalAvatarStyle.nameZh, session.globalAvatarStyle.nameEn))
                                .font(.system(size: 14))
                                .foregroundStyle(p.textSecondary)
                            ChevronGlyph()
                        }
                        .padding(.horizontal, 16)
                        .frame(minHeight: RokBotSize.rowMin)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)

                    RokBotDivider()

                    Button {
                        RokBotHaptics.lightClick()
                        onOpenLanguage()
                    } label: {
                        HStack(spacing: 12) {
                            Image(systemName: "globe.badge.chevron.backward")
                                .font(.system(size: 16))
                                .foregroundStyle(p.textPrimary)
                                .frame(width: 24)
                            Text(L10n.t("语言", "Language"))
                                .font(.system(size: RokBotType.navRowSize))
                                .foregroundStyle(p.textPrimary)
                            Spacer()
                            Text(friendlyLanguageLabel(effectiveLanguageKey(for: session.language)))
                                .font(.system(size: 14))
                                .foregroundStyle(p.textSecondary)
                            ChevronGlyph()
                        }
                        .padding(.horizontal, 16)
                        .frame(minHeight: RokBotSize.rowMin)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)

                    RokBotDivider()

                    Button {
                        RokBotHaptics.lightClick()
                        onOpenHaptics()
                    } label: {
                        HStack(spacing: 12) {
                            Image(systemName: "iphone.radiowaves.left.and.right")
                                .font(.system(size: 16))
                                .foregroundStyle(p.textPrimary)
                                .frame(width: 24)
                            Text(L10n.t("触感反馈", "Haptics"))
                                .font(.system(size: RokBotType.navRowSize))
                                .foregroundStyle(p.textPrimary)
                            Spacer()
                            Text(session.hapticsEnabled ? L10n.t("开", "On") : L10n.t("关", "Off"))
                                .font(.system(size: 14))
                                .foregroundStyle(p.textSecondary)
                            ChevronGlyph()
                        }
                        .padding(.horizontal, 16)
                        .frame(minHeight: RokBotSize.rowMin)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(16)
        }
        .background(p.bgPaper.ignoresSafeArea())
        .navigationTitle(L10n.t("外观与交互", "Appearance & Interaction"))
        .navigationBarTitleDisplayMode(.inline)
    }

    private func appearancePreviewCard(_ item: AppAppearance, selected: Bool, palette p: RokBotPalette) -> some View {
        Button {
            RokBotHaptics.tick()
            withAnimation(.easeInOut(duration: 0.2)) {
                session.setAppearance(item)
            }
        } label: {
            VStack(spacing: 8) {
                ZStack {
                    switch item {
                    case .light:
                        miniChatPreviewCanvas(dark: false)
                    case .dark:
                        miniChatPreviewCanvas(dark: true)
                    case .system:
                        GeometryReader { geo in
                            HStack(spacing: 0) {
                                miniChatPreviewCanvas(dark: false)
                                    .frame(width: geo.size.width / 2)
                                    .clipped()
                                miniChatPreviewCanvas(dark: true)
                                    .frame(width: geo.size.width / 2)
                                    .clipped()
                            }
                        }
                    }
                }
                .frame(height: 108)
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                        .stroke(selected ? p.accent : p.border, lineWidth: selected ? 2.2 : 1)
                )

                HStack(spacing: 4) {
                    Text(item.displayName)
                        .font(.system(size: 13, weight: selected ? .semibold : .medium))
                        .foregroundStyle(selected ? p.textPrimary : p.textSecondary)
                    if selected {
                        Image(systemName: "checkmark.circle.fill")
                            .font(.system(size: 13))
                            .foregroundStyle(p.accent)
                    }
                }
            }
            .frame(maxWidth: .infinity)
            .contentShape(Rectangle())
        }
        .buttonStyle(RokBotRowPressStyle())
    }

    private func miniChatPreviewCanvas(dark: Bool) -> some View {
        let bg = dark ? Color(rokHex: "#141414") : Color(rokHex: "#FCFCFC")
        let botBubble = dark ? Color(rokHex: "#242426") : Color(rokHex: "#F1F1F3")
        let userBubble = dark ? Color(rokHex: "#F3F3F5") : Color(rokHex: "#18181B")
        let lineCol = dark ? Color.white.opacity(0.35) : Color.black.opacity(0.28)
        let userLineCol = dark ? Color.black.opacity(0.45) : Color.white.opacity(0.65)

        return ZStack {
            bg
            VStack(alignment: .leading, spacing: 7) {
                HStack(spacing: 5) {
                    Circle().fill(Color(rokHex: "#1084FE")).frame(width: 10, height: 10)
                    RoundedRectangle(cornerRadius: 3).fill(lineCol).frame(width: 34, height: 5)
                    Spacer()
                }
                RoundedRectangle(cornerRadius: 7, style: .continuous)
                    .fill(botBubble)
                    .frame(width: 66, height: 22)
                    .overlay(
                        VStack(alignment: .leading, spacing: 3) {
                            RoundedRectangle(cornerRadius: 2).fill(lineCol).frame(width: 44, height: 3.5)
                            RoundedRectangle(cornerRadius: 2).fill(lineCol).frame(width: 28, height: 3.5)
                        }
                        .padding(.horizontal, 6),
                        alignment: .leading
                    )
                HStack {
                    Spacer()
                    RoundedRectangle(cornerRadius: 7, style: .continuous)
                        .fill(userBubble)
                        .frame(width: 52, height: 18)
                        .overlay(
                            RoundedRectangle(cornerRadius: 2).fill(userLineCol).frame(width: 34, height: 3.5)
                        )
                }
                Spacer()
                RoundedRectangle(cornerRadius: 7, style: .continuous)
                    .fill(botBubble)
                    .frame(height: 16)
            }
            .padding(8)
        }
    }

    private func liveBotColorPreview(enabled: Bool, palette p: RokBotPalette) -> some View {
        let hue = BotHueTokens.forHue("purple", isDark: scheme == .dark)
        let userBg = enabled ? hue.strong : p.accent
        let userText = enabled ? hue.onSolid : p.accentText
        let badgeBg = enabled ? hue.pale : p.bgSurface2
        let badgeFg = enabled ? hue.strong : p.textSecondary

        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Text(L10n.t("实时预览", "Live Preview"))
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(p.textSecondary)
                Spacer()
                Text(enabled ? L10n.t("已启用 Bot 主题色", "Bot Tint Active") : L10n.t("经典单色", "Monochrome"))
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(badgeFg)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(badgeBg)
                    .clipShape(Capsule())
            }

            VStack(spacing: 8) {
                HStack {
                    Text(L10n.t("需要我帮你整理今天的重点吗？", "Want me to summarize today's highlights?"))
                        .font(.system(size: 12.5))
                        .foregroundStyle(p.textPrimary)
                        .padding(.horizontal, 11)
                        .padding(.vertical, 7)
                        .background(p.bgSurface2)
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    Spacer()
                }
                HStack {
                    Spacer()
                    Text(L10n.t("好的，列出 3 条最关键的。", "Yes, list the top 3 takeaways."))
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(userText)
                        .padding(.horizontal, 11)
                        .padding(.vertical, 7)
                        .background(userBg)
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                }
            }
            .padding(10)
            .background(p.bgPaper)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(p.borderSubtle, lineWidth: 1))
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .animation(.easeInOut(duration: 0.22), value: enabled)
    }
}

struct LanguageSettingsView: View {
    @Bindable var session: AppSessionViewModel
    @Environment(\.colorScheme) private var scheme
    @State private var searchText: String = ""

    private var filteredLanguages: [AppLanguage] {
        let q = searchText.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if q.isEmpty { return AppLanguage.supportedLanguages }
        return AppLanguage.supportedLanguages.filter {
            $0.rawValue.lowercased().contains(q)
                || $0.nativeName.lowercased().contains(q)
                || $0.englishName.lowercased().contains(q)
        }
    }

    var body: some View {
        let selectedKey = effectiveLanguageKey(for: session.language)
        let p = RokBotPalette.forScheme(scheme)
        ScrollView {
            VStack(spacing: 12) {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass")
                        .foregroundStyle(p.textMuted)
                    TextField(L10n.t("搜索语言…", "Search languages..."), text: $searchText)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                }
                .padding(.horizontal, 12)
                .frame(height: 40)
                .background(p.bgCard, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .padding(.horizontal, 16)

                RokBotCardGroup {
                    if searchText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        languageRow(
                            key: "system",
                            selectedKey: selectedKey,
                            title: L10n.t("跟随系统", "System"),
                            subtitle: nil,
                            palette: p
                        ) {
                            UserDefaults.standard.set("", forKey: languageVariantDefaultsKey)
                            session.setLanguage(.system)
                        }
                    }
                    ForEach(Array(filteredLanguages.enumerated()), id: \.element.rawValue) { idx, lang in
                        if idx > 0 || searchText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                            RokBotDivider()
                        }
                        languageRow(
                            key: lang.rawValue,
                            selectedKey: selectedKey,
                            title: lang.nativeName,
                            subtitle: lang.nativeName == lang.englishName ? nil : lang.englishName,
                            palette: p
                        ) {
                            UserDefaults.standard.set(lang == .zhTW ? "zh-TW" : "", forKey: languageVariantDefaultsKey)
                            session.setLanguage(lang)
                        }
                    }
                }
                .padding(.horizontal, 16)
            }
            .padding(.vertical, 16)
        }
        .background(p.bgPaper.ignoresSafeArea())
        .navigationTitle(L10n.t("语言", "Language"))
        .navigationBarTitleDisplayMode(.inline)
    }

    private func languageRow(
        key: String,
        selectedKey: String,
        title: String,
        subtitle: String?,
        palette p: RokBotPalette,
        action: @escaping () -> Void
    ) -> some View {
        Button {
            RokBotHaptics.tick()
            action()
        } label: {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .font(.system(size: RokBotType.navRowSize))
                        .foregroundStyle(p.textPrimary)
                    if let subtitle {
                        Text(subtitle)
                            .font(.system(size: 12))
                            .foregroundStyle(p.textMuted)
                    }
                }
                Spacer()
                if selectedKey == key {
                    Image(systemName: "checkmark")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(p.accent)
                }
            }
            .padding(.horizontal, 16)
            .frame(minHeight: 56)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

struct HapticsSettingsView: View {
    @Bindable var session: AppSessionViewModel
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        ScrollView {
            RokBotCardGroup {
                HStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(L10n.t("启用触感反馈", "Enable haptic feedback"))
                            .font(.system(size: RokBotType.navRowSize))
                            .foregroundStyle(p.textPrimary)
                        Text(L10n.t("长按消息、开关切换与滑动引用时触发震动反馈", "Vibrate on long-press, switches, and swipe-to-quote"))
                            .font(.system(size: 13))
                            .foregroundStyle(p.textSecondary)
                    }
                    Spacer()
                    Toggle("", isOn: Binding(
                        get: { session.hapticsEnabled },
                        set: { enabled in
                            session.setHapticsEnabled(enabled)
                            if enabled { RokBotHaptics.heavyClick() }
                        }
                    ))
                    .labelsHidden()
                    .toggleStyle(RokBotMonochromeToggleStyle())
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)

                RokBotDivider()

                Button {
                    if session.hapticsEnabled { RokBotHaptics.heavyClick() }
                } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "iphone.radiowaves.left.and.right")
                            .font(.system(size: 16))
                            .foregroundStyle(session.hapticsEnabled ? p.textPrimary : p.textMuted)
                            .frame(width: 24)
                        Text(L10n.t("测试长按触感", "Test long-press pulse"))
                            .font(.system(size: RokBotType.navRowSize))
                            .foregroundStyle(session.hapticsEnabled ? p.textPrimary : p.textMuted)
                        Spacer()
                    }
                    .padding(.horizontal, 16)
                    .frame(minHeight: RokBotSize.rowMin)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(!session.hapticsEnabled)

                RokBotDivider()

                Button {
                    if session.hapticsEnabled { RokBotHaptics.tick() }
                } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "hand.tap")
                            .font(.system(size: 16))
                            .foregroundStyle(session.hapticsEnabled ? p.textPrimary : p.textMuted)
                            .frame(width: 24)
                        Text(L10n.t("测试滑动阈值触感", "Test quote threshold tick"))
                            .font(.system(size: RokBotType.navRowSize))
                            .foregroundStyle(session.hapticsEnabled ? p.textPrimary : p.textMuted)
                        Spacer()
                    }
                    .padding(.horizontal, 16)
                    .frame(minHeight: RokBotSize.rowMin)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(!session.hapticsEnabled)
            }
            .padding(16)
        }
        .background(p.bgPaper.ignoresSafeArea())
        .navigationTitle(L10n.t("触感反馈", "Haptics"))
        .navigationBarTitleDisplayMode(.inline)
    }
}

struct TimezoneSettingsView: View {
    let session: AppSessionViewModel
    @Binding var autoTimeZone: Bool
    let onChanged: () async -> Void

    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme
    @State private var search = ""
    @State private var saving = false
    @State private var errorMessage: String? = nil

    private var currentZone: String {
        session.home.settings.userTimeZone ?? TimeZone.current.identifier
    }

    private var filteredZones: [String] {
        let all = TimeZone.knownTimeZoneIdentifiers.sorted()
        let q = search.trimmingCharacters(in: .whitespacesAndNewlines)
        if q.isEmpty {
            return [currentZone] + all.filter { $0 != currentZone }
        }
        return all.filter { $0.localizedCaseInsensitiveContains(q) }
    }

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        List {
            if let errorMessage {
                Text(errorMessage).foregroundStyle(p.danger).font(.caption)
            }
            Section {
                Toggle(isOn: Binding(
                    get: { autoTimeZone },
                    set: { next in Task { await mutateAutoTimeZone(next) } }
                )) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(L10n.t("自动设置时区", "Set time zone automatically"))
                            .foregroundStyle(p.textPrimary)
                        Text(L10n.t("Bot 的电脑跟随本设备时区", "Your Bot's computer follows this device's time zone"))
                            .font(.caption)
                            .foregroundStyle(p.textSecondary)
                    }
                }
                .toggleStyle(RokBotMonochromeToggleStyle())
                .disabled(saving)
            }
            Section(L10n.t("手动选择时区", "Manual Time Zone")) {
                ForEach(filteredZones, id: \.self) { zone in
                    Button {
                        guard !saving, !autoTimeZone else { return }
                        saving = true
                        errorMessage = nil
                        Task {
                            defer { saving = false }
                            do {
                                let updated = try await session.http.setHostSettings([
                                    "userTimeZoneOverride": .bool(true),
                                    "userTimeZone": .string(zone),
                                ])
                                session.home.updateSettings(updated)
                                RokBotHaptics.confirm()
                                session.showToast(L10n.t("已设置时区：\(zone)", "Time zone set to \(zone)"))
                                await onChanged()
                                dismiss()
                            } catch {
                                RokBotHaptics.reject()
                                errorMessage = error.localizedDescription
                            }
                        }
                    } label: {
                        HStack {
                            Text(zone).foregroundStyle(p.textPrimary)
                            Spacer()
                            if currentZone == zone {
                                Image(systemName: "checkmark").foregroundStyle(p.accent)
                            }
                        }
                    }
                    .disabled(saving || autoTimeZone)
                }
            }
            .opacity(autoTimeZone ? 0.45 : 1.0)
        }
        .searchable(text: $search, prompt: L10n.t("搜索 IANA 时区…", "Search IANA time zone…"))
        .navigationTitle(L10n.t("时区", "Time zone"))
        .navigationBarTitleDisplayMode(.inline)
    }

    private func mutateAutoTimeZone(_ auto: Bool) async {
        let prev = autoTimeZone
        autoTimeZone = auto
        saving = true
        errorMessage = nil
        defer { saving = false }
        let tz = TimeZone.current.identifier
        do {
            let updated = try await session.http.setHostSettings([
                "userTimeZoneOverride": .bool(!auto),
                "userTimeZone": .string(tz),
            ])
            session.home.updateSettings(updated)
            autoTimeZone = !updated.userTimeZoneOverride
            RokBotHaptics.confirm()
            await onChanged()
        } catch {
            autoTimeZone = prev
            RokBotHaptics.reject()
            errorMessage = error.localizedDescription
        }
    }
}

struct TaskProgressBoardView: View {
    @Bindable var session: AppSessionViewModel
    @Environment(\.colorScheme) private var scheme

    private var activeAgents: [AgentSummary] {
        session.home.agents.filter { $0.activeProgress != nil || $0.isRunning }
    }

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if activeAgents.isEmpty {
                    ContentUnavailableView(
                        L10n.t("暂无进行中的任务", "No active tasks"),
                        systemImage: "checklist",
                        description: Text(L10n.t("所有 Bot 当前均处于空闲状态。", "All Bots are currently idle."))
                    )
                    .padding(.top, 48)
                } else {
                    ForEach(activeAgents) { agent in
                        RokBotCardGroup {
                            Button {
                                session.openAgent(agent.id)
                            } label: {
                                VStack(alignment: .leading, spacing: 8) {
                                    HStack(spacing: 10) {
                                        AgentAvatarView(
                                            agent: agent,
                                            size: 36,
                                            showRunningDot: agent.isRunning,
                                            globalStyle: session.globalAvatarStyle,
                                            http: session.http
                                        )
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(agent.name)
                                                .font(.system(size: 16, weight: .semibold))
                                                .foregroundStyle(p.textPrimary)
                                            Text(agent.activeProgress?.cardTitle ?? L10n.t("运行中", "Running"))
                                                .font(.system(size: 13))
                                                .foregroundStyle(p.textSecondary)
                                        }
                                        Spacer()
                                        ChevronGlyph()
                                    }
                                    if let summary = agent.activeProgress?.summary, !summary.isEmpty {
                                        Text(summary)
                                            .font(.system(size: 13))
                                            .foregroundStyle(p.textSecondary)
                                    }
                                }
                                .padding(14)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
            .padding(16)
        }
        .background(p.bgPaper.ignoresSafeArea())
        .navigationTitle(L10n.t("任务进度看板", "Task Progress Board"))
        .navigationBarTitleDisplayMode(.inline)
    }
}

