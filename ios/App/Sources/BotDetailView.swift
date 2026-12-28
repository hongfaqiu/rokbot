import PhotosUI
import RokBotCore
import SwiftUI
import UIKit
import UniformTypeIdentifiers

// MARK: - Formatting & Cron Helpers

/// Formats token counts cleanly so sub-1000 values never collapse to `"0k"`:
/// e.g. `481 / 128K (0%)`, `1.2K / 128K (1%)`, `64K / 128K (50%)`.
func formatContextWindowLabel(usedTokens: Int, contextWindowTokens: Int) -> String {
    let safeUsed = max(0, usedTokens)
    let safeWindow = max(1, contextWindowTokens)
    let pct = min(100, max(0, Int((Double(safeUsed) / Double(safeWindow) * 100.0).rounded())))
    return "\(formatCompactTokenCount(safeUsed)) / \(formatCompactTokenCount(safeWindow)) (\(pct)%)"
}

func formatCompactTokenCount(_ tokens: Int) -> String {
    let absVal = abs(tokens)
    if L10n.isChinese {
        if absVal >= 100_000_000 {
            let s = String(format: "%.2f", Double(tokens) / 100_000_000.0).replacingOccurrences(of: #"\.?0+$"#, with: "", options: .regularExpression)
            return "\(s)亿"
        }
        if absVal >= 10_000 {
            let s = absVal >= 1_000_000 ? String(format: "%.0f", Double(tokens) / 10_000.0) : String(format: "%.1f", Double(tokens) / 10_000.0).replacingOccurrences(of: ".0", with: "")
            return "\(s)万"
        }
        return "\(tokens)"
    }
    if absVal < 1_000 {
        return "\(tokens)"
    }
    if absVal < 1_000_000 {
        if absVal % 1_000 == 0 || absVal >= 10_000 {
            return "\(tokens / 1_000)K"
        }
        return String(format: "%.1fK", Double(tokens) / 1_000.0)
    }
    if absVal >= 1_000_000_000 {
        let s = String(format: "%.2f", Double(tokens) / 1_000_000_000.0).replacingOccurrences(of: #"\.?0+$"#, with: "", options: .regularExpression)
        return "\(s)B"
    }
    if absVal % 1_000_000 == 0 {
        return "\(tokens / 1_000_000)M"
    }
    return String(format: "%.1fM", Double(tokens) / 1_000_000.0)
}

let routineCommonTimeZones: [String] = [
    "UTC",
    "America/Los_Angeles",
    "America/New_York",
    "Europe/London",
    "Europe/Berlin",
    "Asia/Shanghai",
    "Asia/Tokyo",
    "Asia/Singapore",
]

func routineGregorianCalendar() -> Calendar {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone.current
    return calendar
}

func routineTimeDate(hour: Int, minute: Int) -> Date {
    let calendar = routineGregorianCalendar()
    let clampedHour = min(23, max(0, hour))
    let clampedMinute = min(59, max(0, minute))
    let components = DateComponents(
        year: 2001,
        month: 1,
        day: 1,
        hour: clampedHour,
        minute: clampedMinute
    )
    return calendar.date(from: components) ?? Date(timeIntervalSince1970: 0)
}

func routineHourMinute(from date: Date) -> (hour: Int, minute: Int) {
    let calendar = routineGregorianCalendar()
    let components = calendar.dateComponents([.hour, .minute], from: date)
    return (
        min(23, max(0, components.hour ?? 0)),
        min(59, max(0, components.minute ?? 0))
    )
}

func routineFrequencyLabel(_ frequency: VisualCronFrequency) -> String {
    switch frequency {
    case .hourly: return L10n.t("每小时", "Hourly")
    case .daily: return L10n.t("每天", "Daily")
    case .weekdays: return L10n.t("工作日", "Weekdays")
    case .weekly: return L10n.t("每周", "Weekly")
    case .monthly: return L10n.t("每月", "Monthly")
    case .interval: return L10n.t("间隔", "Interval")
    case .custom: return L10n.t("自定义", "Custom")
    }
}

func routineWeekdayShortLabel(_ day: Int) -> String {
    let safe = min(6, max(0, day))
    if L10n.isChinese {
        return ["日", "一", "二", "三", "四", "五", "六"][safe]
    }
    return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][safe]
}

func routineTriggerIconName(for triggerType: String) -> String {
    switch triggerType {
    case "webhook": return "globe"
    case "event": return "bolt.fill"
    case "manual": return "hand.tap"
    default: return "clock"
    }
}

func routineNextRunAtMs(for item: JSONValue) -> Int64? {
    if let ms = item["nextRunAtMs"]?.double ?? item["nextRunAt"]?.double {
        return Int64(ms)
    }
    return nil
}

func routineTimeZoneId(for item: JSONValue) -> String? {
    item["timeZone"]?.text ?? item["schedule"]?["timeZone"]?.text
}

// MARK: - Shared Camera Picker (with Simulator / No-Camera Graceful Fallback)

struct CameraCapturePicker: UIViewControllerRepresentable {
    var onPicked: (UIImage) -> Void
    var onCancel: () -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(onPicked: onPicked, onCancel: onCancel)
    }

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.cameraCaptureMode = .photo
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ uiViewController: UIImagePickerController, context: Context) {}

    final class Coordinator: NSObject, UINavigationControllerDelegate, UIImagePickerControllerDelegate {
        let onPicked: (UIImage) -> Void
        let onCancel: () -> Void

        init(onPicked: @escaping (UIImage) -> Void, onCancel: @escaping () -> Void) {
            self.onPicked = onPicked
            self.onCancel = onCancel
        }

        func imagePickerController(
            _ picker: UIImagePickerController,
            didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
        ) {
            if let img = (info[.editedImage] ?? info[.originalImage]) as? UIImage {
                onPicked(img)
            } else {
                onCancel()
            }
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
            onCancel()
        }
    }
}

// MARK: - Scroll Offset Tracking (72..128pt Nav Title Reveal)

struct BotDetailScrollOffsetKey: PreferenceKey {
    nonisolated(unsafe) static var defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) {
        value = nextValue()
    }
}

// MARK: - Avatar Editor Tab

enum AvatarEditorTab: String, CaseIterable, Identifiable {
    case bot
    case generate
    case upload

    var id: String { rawValue }
}

// MARK: - BotDetailView

struct BotDetailView: View {
    let agentId: String
    @Bindable var session: AppSessionViewModel
    let onBack: () -> Void
    let onDeleted: () -> Void
    let onOpenAgent: (String) -> Void

    @State private var vm: BotDetailViewModel
    @Environment(\.colorScheme) private var scheme

    @State private var showEditSheet = false
    @State private var avatarEditorTab: AvatarEditorTab? = nil
    @State private var showInstructionsSheet = false
    @State private var showRoutinesSheet = false
    @State private var showLibrarySheet = false
    @State private var showContextSheet = false
    @State private var showUsageSheet = false
    @State private var showTaskProgressSheet = false
    @State private var showProactiveSheet = false
    @State private var showModelSheet = false
    @State private var showMembersSheet = false
    @State private var showToolPermissionsSheet = false
    @State private var showSkillsSheet = false
    @State private var showMemorySheet = false
    @State private var showVaultSheet = false
    @State private var showDeleteConfirm = false
    @State private var showCompactConfirm = false
    @State private var isCompacting = false
    @State private var isDuplicating = false
    @State private var vncPayload: VNCLaunchPayload? = nil
    @State private var isOpeningComputer = false
    @State private var titleRevealAlpha: Double = 0

    init(
        agentId: String,
        session: AppSessionViewModel,
        onBack: @escaping () -> Void,
        onDeleted: @escaping () -> Void,
        onOpenAgent: @escaping (String) -> Void
    ) {
        self.agentId = agentId
        self.session = session
        self.onBack = onBack
        self.onDeleted = onDeleted
        self.onOpenAgent = onOpenAgent
        _vm = State(initialValue: BotDetailViewModel(agentId: agentId, session: session))
    }

    private var currentAgent: AgentSummary {
        session.home.agent(for: agentId) ?? vm.agent ?? AgentSummary(id: agentId, name: agentId)
    }

    private func hasCustomAvatar(_ agent: AgentSummary) -> Bool {
        let hasUrl = agent.avatarUrl?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
        let hasData = agent.avatarDataUrl?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
        let hasVer = agent.avatarVersion.map { let v = $0.trimmingCharacters(in: .whitespacesAndNewlines); return !v.isEmpty && v != "0" && v.lowercased() != "null" } ?? false
        return hasUrl || hasData || hasVer
    }

    var body: some View {
        let _ = session.language
        let p = RokBotPalette.forScheme(scheme)
        let agent = currentAgent
        let resolvedStyle = session.resolvedAvatarStyle(for: agent)
        let isPinned = session.home.isPinned(agentId)

        ZStack(alignment: .top) {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    GeometryReader { geo in
                        Color.clear
                            .preference(
                                key: BotDetailScrollOffsetKey.self,
                                value: max(0, -geo.frame(in: .named("botDetailScroll")).minY)
                            )
                    }
                    .frame(height: 64)
                    // Hero Section (1:1 ref-09-bot-detail.png + direct tap-avatar-to-edit)
                    VStack(spacing: 10) {
                        Button {
                            RokBotHaptics.tick()
                            avatarEditorTab = (agent.isGroup || hasCustomAvatar(agent)) ? .upload : .bot
                        } label: {
                            AgentAvatarView(
                                agent: agent,
                                members: session.home.memberAvatars(for: agent),
                                size: RokBotSize.detailAvatar,
                                globalStyle: session.globalAvatarStyle,
                                http: session.http
                            )
                        }
                        .buttonStyle(AvatarHeroPressStyle())
                        .accessibilityLabel(L10n.t("编辑头像", "Edit avatar"))

                        Text(agent.name.isEmpty ? agent.id : agent.name)
                            .font(.system(size: 24, weight: .bold))
                            .foregroundStyle(p.textPrimary)
                            .multilineTextAlignment(.center)

                        if !agent.title.isEmpty {
                            Text(agent.title)
                                .font(.system(size: 15))
                                .foregroundStyle(p.textSecondary)
                                .multilineTextAlignment(.center)
                                .padding(.horizontal, 16)
                        }

                        Button {
                            RokBotHaptics.lightClick()
                            showEditSheet = true
                        } label: {
                            Text(L10n.t("编辑", "Edit"))
                                .font(.system(size: 15, weight: .medium))
                                .foregroundStyle(p.textPrimary)
                                .padding(.horizontal, 20)
                                .frame(height: 36)
                                .background(p.bgSurface2)
                                .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)
                        .padding(.top, 2)

                        // Hero Quick-Action Pills: Voice, Search, Mute, Pin, Computer
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                if !agent.isGroup {
                                    heroQuickPill(
                                        icon: "phone.fill",
                                        label: L10n.t("语音通话", "Voice"),
                                        isActive: false,
                                        palette: p
                                    ) {
                                        RokBotHaptics.lightClick()
                                        session.startVoiceCall(agentId: agentId)
                                    }
                                }

                                heroQuickPill(
                                    icon: "magnifyingglass",
                                    label: L10n.t("搜索", "Search"),
                                    isActive: false,
                                    palette: p
                                ) {
                                    RokBotHaptics.lightClick()
                                    session.pendingChatSearchAgentId = agentId
                                    onBack()
                                }

                                heroQuickPill(
                                    icon: agent.notifyOnUpdatesEnabled ? "bell.fill" : "bell.slash.fill",
                                    label: agent.notifyOnUpdatesEnabled ? L10n.t("静音", "Mute") : L10n.t("已静音", "Muted"),
                                    isActive: !agent.notifyOnUpdatesEnabled,
                                    palette: p
                                ) {
                                    RokBotHaptics.tick()
                                    Task { try? await vm.toggleNotifications() }
                                }

                                heroQuickPill(
                                    icon: isPinned ? "pin.fill" : "pin",
                                    label: isPinned ? L10n.t("已置顶", "Pinned") : L10n.t("置顶", "Pin"),
                                    isActive: isPinned,
                                    palette: p
                                ) {
                                    RokBotHaptics.tick()
                                    Task { try? await session.home.togglePin(agentId) }
                                }

                                if !agent.isGroup {
                                    heroQuickPill(
                                        icon: "desktopcomputer",
                                        label: L10n.t("电脑", "Computer"),
                                        isActive: vm.computerStatus.state.lowercased() == "running",
                                        isBusy: vm.isEnsuringComputer || isOpeningComputer,
                                        palette: p
                                    ) {
                                        guard !vm.isEnsuringComputer, !isOpeningComputer else { return }
                                        Task { await openComputer() }
                                    }
                                }
                            }
                            .padding(.horizontal, 8)
                        }
                        .padding(.top, 6)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.top, 6)
                    .padding(.bottom, 6)

                    // Group Members Card (Groups only)
                    if agent.isGroup {
                        let memberNames = agent.memberIds.compactMap { session.home.agent(for: $0)?.name }.joined(separator: ", ")
                        RokBotCardGroup {
                            detailSubtitleRow(
                                icon: "person.2",
                                title: L10n.t("群成员 (\(agent.memberIds.count)/6)", "Members (\(agent.memberIds.count)/6)"),
                                subtitle: memberNames.isEmpty ? L10n.t("点击管理成员", "Tap to manage members") : memberNames,
                                palette: p
                            ) {
                                showMembersSheet = true
                            }
                        }
                    }

                    // Section 1: Model & Status (1:1 r7-android-bot-detail.png)
                    detailSectionLabel(L10n.t("模型与状态", "Model & Status"), palette: p)
                    RokBotCardGroup {
                        if !agent.isGroup {
                            let modelSubtitle: String = {
                                let base: String
                                if let overrideId = vm.modelProfileId, !overrideId.isEmpty {
                                    base = vm.modelProfileName ?? overrideId
                                } else if let defName = vm.modelProfileName, !defName.isEmpty {
                                    base = L10n.t("跟随默认 (\(defName))", "Follow default (\(defName))")
                                } else {
                                    return L10n.t("跟随默认", "Follow default")
                                }
                                if vm.modelEffort != "default", !vm.modelEffort.isEmpty {
                                    return "\(base) · \(ModelSummaryProfile.effortLabel(vm.modelEffort))"
                                }
                                return base
                            }()
                            detailSubtitleRow(
                                title: L10n.t("模型", "Model"),
                                subtitle: modelSubtitle,
                                palette: p
                            ) {
                                showModelSheet = true
                            }
                            RokBotDivider()

                            detailSubtitleRow(
                                title: L10n.t("用量", "Usage"),
                                subtitle: L10n.t("查看 Token 用量与请求统计", "View token usage & requests"),
                                palette: p
                            ) {
                                showUsageSheet = true
                            }
                            RokBotDivider()
                        }

                        // Context Window with exact < 1000 token formatting + multi-thread aggregate
                        let used = vm.contextInfo?["usedTokens"]?.int ?? 0
                        let win = vm.contextInfo?["contextWindowTokens"]?.int ?? 0
                        let hasCtx = vm.contextInfo != nil && win > 0
                        let aggObj = vm.contextInfo?["aggregate"]?.object
                        let workerArrCount = vm.contextInfo?["workers"]?.array?.count ?? 0
                        let workerCount = aggObj?["workerCount"]?.int ?? workerArrCount
                        let maxWorkerPct = aggObj?["maxWorkerUsagePercent"]?.double ?? 0
                        let baseSubtitle = hasCtx
                            ? formatContextWindowLabel(usedTokens: used, contextWindowTokens: win)
                            : L10n.t("查看上下文占用与摘要", "Inspect context usage & summary")
                        let ctxSubtitle = workerCount > 0
                            ? "\(baseSubtitle) · +\(workerCount) \(L10n.t("子线程", "workers")) (\(L10n.t("最高", "max")) \(Int(maxWorkerPct.rounded()))%)"
                            : baseSubtitle

                        VStack(spacing: 0) {
                            detailSubtitleRow(
                                title: L10n.t("上下文窗口", "Context Window"),
                                subtitle: ctxSubtitle,
                                palette: p
                            ) {
                                showContextSheet = true
                            }
                            if hasCtx {
                                let mainRatio = min(1.0, max(0.0, Double(used) / Double(max(1, win))))
                                let overallRatio = max(mainRatio, min(1.0, max(0.0, maxWorkerPct / 100.0)))
                                GeometryReader { geo in
                                    ZStack(alignment: .leading) {
                                        Capsule()
                                            .fill(p.bgSurface2)
                                            .frame(height: 4)
                                        Capsule()
                                            .fill(overallRatio >= 0.9 ? p.danger : (overallRatio >= 0.75 ? p.warning : p.accent))
                                            .frame(width: mainRatio > 0 ? max(4, geo.size.width * mainRatio) : 0, height: 4)
                                    }
                                }
                                .frame(height: 4)
                                .padding(.horizontal, 16)
                                .padding(.bottom, 12)
                            }
                        }

                        RokBotDivider()

                        // Task Progress
                        let taskSubtitle: String = {
                            if let summary = agent.activeProgress?.summary, !summary.isEmpty { return summary }
                            if let title = agent.activeProgress?.title, !title.isEmpty { return title }
                            return L10n.t("查看任务进度与后台状态", "View task progress & background status")
                        }()
                        detailSubtitleRow(
                            title: L10n.t("任务进度", "Task Progress"),
                            subtitle: taskSubtitle,
                            palette: p
                        ) {
                            showTaskProgressSheet = true
                        }

                        if !agent.isGroup {
                            RokBotDivider()
                            detailSubtitleRow(
                                title: L10n.t("主动互动", "Proactive Interaction"),
                                subtitle: L10n.t("配置主动关怀、频率与人设", "Configure proactive check-ins & persona"),
                                palette: p
                            ) {
                                showProactiveSheet = true
                            }
                        }
                    }

                    // Card 2: Library, Computer (non-group), Routines (1:1 r7-android-bot-detail.png)
                    RokBotCardGroup {
                        detailRow(
                            icon: "folder",
                            title: L10n.t("资料库", "Library"),
                            trailing: vm.libraryFiles.isEmpty ? nil : "\(vm.libraryFiles.count)",
                            palette: p
                        ) {
                            showLibrarySheet = true
                        }
                        if !agent.isGroup {
                            RokBotDivider()
                            VStack(spacing: 0) {
                                detailRow(
                                    icon: "desktopcomputer",
                                    title: L10n.t("电脑", "Computer"),
                                    trailing: (vm.isEnsuringComputer || isOpeningComputer)
                                        ? L10n.t("启动中…", "Starting…")
                                        : computerStateLabel(vm.computerStatus.state),
                                    palette: p
                                ) {
                                    guard !vm.isEnsuringComputer, !isOpeningComputer else { return }
                                    Task { await openComputer() }
                                }
                                if vm.isEnsuringComputer || isOpeningComputer {
                                    ProgressView()
                                        .progressViewStyle(.linear)
                                        .tint(p.accent)
                                        .padding(.horizontal, 16)
                                        .padding(.bottom, 10)
                                }
                            }
                        }
                        RokBotDivider()
                        detailRow(
                            icon: "clock",
                            title: L10n.t("例行任务", "Routines"),
                            trailing: vm.automations.isEmpty ? nil : "\(vm.automations.count)",
                            palette: p
                        ) {
                            showRoutinesSheet = true
                        }
                    }

                    PluginSlotRenderer(
                        slot: PluginSlotLocation.botDetailSections,
                        agentId: agentId,
                        session: session
                    )

                    // Card 3: Instructions, Skills, Tools & Permissions, Appearance Style (Bots only!)
                    RokBotCardGroup {
                        detailSubtitleRow(
                            icon: "doc.text",
                            title: L10n.t("指令", "Instructions"),
                            subtitle: agent.description.isEmpty
                                ? L10n.t("点击设置 Bot 人设与指令", "Tap to set instructions")
                                : agent.description,
                            palette: p
                        ) {
                            showInstructionsSheet = true
                        }
                        if !agent.isGroup {
                            RokBotDivider()
                            detailRow(
                                icon: "brain.head.profile",
                                title: L10n.t("记忆", "Memory"),
                                trailing: vm.memoryDocument.items.isEmpty ? nil : "\(vm.memoryDocument.items.count)",
                                palette: p
                            ) {
                                showMemorySheet = true
                            }
                            RokBotDivider()
                            detailRow(
                                icon: "wand.and.stars",
                                title: L10n.t("技能", "Skills"),
                                trailing: vm.skills.isEmpty ? nil : "\(vm.skills.count)",
                                palette: p
                            ) {
                                showSkillsSheet = true
                            }
                            RokBotDivider()
                            detailRow(
                                icon: "lock.shield",
                                title: L10n.t("工具与权限", "Tools & Permissions"),
                                trailing: vm.toolPermissions.defaultLevel.label,
                                palette: p
                            ) {
                                showToolPermissionsSheet = true
                            }
                            RokBotDivider()
                            detailRow(
                                icon: "key.fill",
                                title: L10n.t("密钥保险库", "Vault Secrets"),
                                trailing: nil,
                                palette: p
                            ) {
                                showVaultSheet = true
                            }
                            RokBotDivider()
                            detailRow(
                                icon: "paintpalette",
                                title: L10n.t("外观样式", "Appearance Style"),
                                trailing: L10n.isChinese ? resolvedStyle.nameZh : resolvedStyle.nameEn,
                                palette: p
                            ) {
                                RokBotHaptics.tick()
                                avatarEditorTab = .bot
                            }
                        }
                    }

                    // Card 4: Compact Context & Notifications
                    RokBotCardGroup {
                        VStack(spacing: 0) {
                            Button {
                                guard !isCompacting else { return }
                                RokBotHaptics.tick()
                                showCompactConfirm = true
                            } label: {
                                HStack(spacing: 12) {
                                    Image(systemName: "arrow.down.right.and.arrow.up.left")
                                        .font(.system(size: 16))
                                        .foregroundStyle(p.textSecondary)
                                        .frame(width: 24)
                                    Text(isCompacting
                                         ? L10n.t("正在压缩上下文…", "Compacting context…")
                                         : L10n.t("立即压缩上下文", "Compact context now"))
                                        .font(.system(size: RokBotType.navRowSize))
                                        .foregroundStyle(isCompacting ? p.textMuted : p.textPrimary)
                                    Spacer()
                                }
                                .padding(.horizontal, 16)
                                .frame(minHeight: RokBotSize.rowMin)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .disabled(isCompacting)

                            if isCompacting {
                                ProgressView()
                                    .progressViewStyle(.linear)
                                    .tint(p.accent)
                                    .padding(.horizontal, 16)
                                    .padding(.bottom, 10)
                            }
                        }

                        RokBotDivider()

                        HStack(spacing: 12) {
                            Image(systemName: "bell")
                                .font(.system(size: 16))
                                .foregroundStyle(p.textSecondary)
                                .frame(width: 24)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(L10n.t("通知", "Notifications"))
                                    .font(.system(size: RokBotType.navRowSize))
                                    .foregroundStyle(p.textPrimary)
                                Text(L10n.t("当 Bot 完成或等待你时通知", "Get notified when this Bot finishes or is waiting for you"))
                                    .font(.system(size: 13))
                                    .foregroundStyle(p.textSecondary)
                            }
                            Spacer()
                            Toggle("", isOn: Binding(
                                get: { agent.notifyOnUpdatesEnabled },
                                set: { _ in Task { try? await vm.toggleNotifications() } }
                            ))
                            .labelsHidden()
                            .toggleStyle(RokBotMonochromeToggleStyle())
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 12)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 32)
            }
            .coordinateSpace(name: "botDetailScroll")
            .onPreferenceChange(BotDetailScrollOffsetKey.self) { val in
                let clamped = min(max(val - 72.0, 0.0), 56.0)
                let nextAlpha = Double(clamped / 56.0)
                if nextAlpha != titleRevealAlpha && (nextAlpha == 0 || nextAlpha == 1 || abs(nextAlpha - titleRevealAlpha) >= 0.02) {
                    titleRevealAlpha = nextAlpha
                }
            }

            // Floating frosted top bar with scroll-linked title reveal [72..128pt]
            ZStack(alignment: .top) {
                LinearGradient(
                    colors: [p.bgPaper, p.bgPaper.opacity(0.86 + 0.12 * titleRevealAlpha), p.bgPaper.opacity(0.45 * titleRevealAlpha)],
                    startPoint: .top,
                    endPoint: .bottom
                )
                .frame(height: 72)
                .allowsHitTesting(false)

                HStack {
                    Button {
                        RokBotHaptics.lightClick()
                        onBack()
                    } label: {
                        Image(systemName: "chevron.left")
                            .font(.system(size: 20, weight: .semibold))
                            .foregroundStyle(p.textPrimary)
                            .frame(width: 42, height: 42)
                            .rokBotGlassPill(in: Circle(), palette: p, scheme: scheme)
                    }
                    .buttonStyle(.plain)
                    .frame(minWidth: RokBotSize.minTouchTarget, minHeight: RokBotSize.minTouchTarget)
                    .accessibilityLabel(L10n.t("返回", "Back"))

                    Spacer(minLength: 8)

                    Text(agent.name.isEmpty ? agent.id : agent.name)
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(p.textPrimary)
                        .lineLimit(1)
                        .opacity(titleRevealAlpha)
                        .offset(y: (1.0 - titleRevealAlpha) * 6.0)

                    Spacer(minLength: 8)

                    Menu {
                        Button {
                            showEditSheet = true
                        } label: {
                            Label(L10n.t("编辑资料", "Edit profile"), systemImage: "pencil")
                        }
                        if !agent.isGroup {
                            Button {
                                guard !isDuplicating else { return }
                                isDuplicating = true
                                Task {
                                    defer { isDuplicating = false }
                                    if let dup = try? await vm.duplicate() {
                                        RokBotHaptics.confirm()
                                        onOpenAgent(dup.id)
                                    } else {
                                        RokBotHaptics.reject()
                                    }
                                }
                            } label: {
                                Label(L10n.t("复制 Bot", "Duplicate"), systemImage: "doc.on.doc")
                            }
                            .disabled(isDuplicating)
                        }
                        Divider()
                        Button(role: .destructive) {
                            showDeleteConfirm = true
                        } label: {
                            Label(
                                agent.isGroup ? L10n.t("删除群聊", "Delete group") : L10n.t("删除 Bot", "Delete"),
                                systemImage: "trash"
                            )
                        }
                    } label: {
                        Image(systemName: "ellipsis")
                            .font(.system(size: 20, weight: .medium))
                            .foregroundStyle(p.textPrimary)
                            .frame(width: 42, height: 42)
                            .rokBotGlassPill(in: Circle(), palette: p, scheme: scheme)
                    }
                    .accessibilityLabel(L10n.t("更多", "More"))
                }
                .padding(.horizontal, RokBotPad.headerHorizontal)
                .padding(.vertical, RokBotPad.headerVertical)
            }
        }
        .background(p.bgSidebar.ignoresSafeArea())
        .navigationBarBackButtonHidden(true)
        .enableInteractivePopGesture()
        .task {
            await vm.load()
            await session.refreshPluginRuntime(agentId: agentId)
        }
        .confirmationDialog(
            agent.isGroup ? L10n.t("删除群聊？", "Delete group?") : L10n.t("删除 Bot？", "Delete Bot?"),
            isPresented: $showDeleteConfirm,
            titleVisibility: .visible
        ) {
            Button(L10n.t("删除", "Delete"), role: .destructive) {
                Task {
                    do {
                        try await vm.deleteBot()
                        RokBotHaptics.confirm()
                        onDeleted()
                    } catch {
                        RokBotHaptics.reject()
                    }
                }
            }
            Button(L10n.t("取消", "Cancel"), role: .cancel) {}
        }
        .alert(L10n.t("立即压缩上下文？", "Compact context now?"), isPresented: $showCompactConfirm) {
            Button(L10n.t("立即压缩", "Compact Now")) {
                isCompacting = true
                Task {
                    await vm.compactContext()
                    isCompacting = false
                }
            }
            Button(L10n.t("取消", "Cancel"), role: .cancel) {}
        } message: {
            Text(L10n.t("将立即对此 Bot 的上下文生成摘要（原始对话记录会保留，会消耗少量模型 Token）。", "Summarizes older conversation turns immediately (original transcript is preserved; uses a small number of tokens)."))
        }
        .fullScreenCover(isPresented: $showEditSheet) {
            EditBotProfileSheet(
                agent: currentAgent,
                session: session,
                onOpenAvatarEditor: { tab in
                    showEditSheet = false
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) {
                        avatarEditorTab = tab
                    }
                },
                onSave: { name, title, desc, voiceId, voiceSpeed, voiceChanged in
                    try await vm.updateProfile(name: name, title: title, description: desc)
                    if !currentAgent.isGroup && voiceChanged {
                        _ = try? await session.http.setVoicePreference(agentId: agentId, voiceId: voiceId, speed: voiceSpeed)
                    }
                }
            )
        }
        .fullScreenCover(item: $avatarEditorTab) { initialTab in
            BotAvatarEditorSheet(
                agent: currentAgent,
                session: session,
                vm: vm,
                initialTab: initialTab
            )
        }
        .sheet(isPresented: $showInstructionsSheet) {
            EditInstructionsSheet(agent: currentAgent) { desc in
                try? await vm.updateProfile(name: currentAgent.name, title: currentAgent.title, description: desc)
            }
        }
        .sheet(isPresented: $showRoutinesSheet) {
            RoutinesSheet(vm: vm, session: session)
        }
        .sheet(isPresented: $showLibrarySheet) {
            LibraryFilesSheet(vm: vm, http: session.http)
        }
        .sheet(isPresented: $showContextSheet) {
            ContextInspectorSheet(agentId: agentId, session: session)
        }
        .sheet(isPresented: $showUsageSheet) {
            BotUsageSheet(session: session, agentId: agentId)
        }
        .sheet(isPresented: $showTaskProgressSheet) {
            BotTaskProgressSheet(agent: currentAgent)
        }
        .sheet(isPresented: $showProactiveSheet) {
            NavigationStack {
                RokBotProactiveSettingsView(
                    agentId: agentId,
                    agentName: currentAgent.name,
                    session: session
                )
            }
        }
        .sheet(isPresented: $showModelSheet) {
            BotModelPickerSheet(vm: vm)
        }
        .sheet(isPresented: $showMembersSheet) {
            GroupMembersSheet(
                vm: vm,
                session: session,
                allBots: session.home.agents.filter { !$0.isGroup && !$0.isHiddenFromSidebar }
            )
        }
        .sheet(isPresented: $showToolPermissionsSheet) {
            BotToolPermissionsSheet(vm: vm)
        }
        .sheet(isPresented: $showSkillsSheet) {
            BotSkillsSheet(vm: vm)
        }
        .sheet(isPresented: $showMemorySheet) {
            BotMemorySheet(vm: vm)
        }
        .sheet(isPresented: $showVaultSheet) {
            VaultSecretsView(session: session, initialAgentId: agentId, isPresentedAsSheet: true)
        }
        .fullScreenCover(item: $vncPayload) { payload in
            VNCWebViewSheet(
                title: currentAgent.name,
                payload: payload,
                http: session.http,
                availableBots: session.home.agents.filter { !$0.isGroup && !$0.isHiddenFromSidebar },
                onHandBack: { targetAgentId in
                    Task {
                        if targetAgentId == agentId {
                            await vm.handBackComputer()
                        } else {
                            try? await session.http.handBackForeverBox(id: targetAgentId)
                        }
                    }
                }
            )
        }
    }

    private func heroQuickPill(
        icon: String,
        label: String,
        isActive: Bool,
        isBusy: Bool = false,
        palette p: RokBotPalette,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            HStack(spacing: 5) {
                if isBusy {
                    ProgressView()
                        .scaleEffect(0.65)
                        .tint(isActive ? p.accentText : p.textPrimary)
                } else {
                    Image(systemName: icon)
                        .font(.system(size: 15.5, weight: .semibold))
                }
                Text(label)
                    .font(.system(size: 13.5, weight: .medium))
            }
            .foregroundStyle(isActive ? p.accentText : p.textPrimary)
            .padding(.horizontal, 14)
            .frame(height: 36)
            .background(isActive ? p.accent : p.bgSurface2)
            .clipShape(Capsule())
            .overlay(Capsule().stroke(isActive ? Color.clear : p.borderSubtle, lineWidth: 1))
        }
        .buttonStyle(RokBotTactileButtonStyle())
        .disabled(isBusy)
    }

    private func detailSectionLabel(_ title: String, palette p: RokBotPalette) -> some View {
        Text(title)
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(p.textMuted)
            .padding(.leading, 8)
            .padding(.top, 4)
    }

    private func detailRow(
        icon: String,
        title: String,
        trailing: String? = nil,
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
                Text(title)
                    .font(.system(size: 16.5))
                    .foregroundStyle(p.textPrimary)
                Spacer()
                if let trailing, !trailing.isEmpty {
                    Text(trailing)
                        .font(.system(size: 14))
                        .foregroundStyle(p.textMuted)
                }
                ChevronGlyph()
            }
            .padding(.horizontal, 16)
            .frame(minHeight: 56)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func detailSubtitleRow(
        icon: String? = nil,
        title: String,
        subtitle: String,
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

    private func computerStateLabel(_ state: String) -> String {
        switch state.lowercased() {
        case "running": return L10n.t("运行中", "Running")
        case "starting", "booting", "initializing": return L10n.t("启动中", "Starting")
        case "error": return L10n.t("异常", "Error")
        default: return L10n.t("空闲", "Idle")
        }
    }

    private func openComputer() async {
        guard !isOpeningComputer else { return }
        isOpeningComputer = true
        defer { isOpeningComputer = false }
        RokBotHaptics.tick()
        vncPayload = VNCLaunchPayload(agentId: agentId, interactive: false)
    }
}

