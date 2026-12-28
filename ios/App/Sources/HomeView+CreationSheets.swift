import RokBotCore
import SwiftUI
import UIKit

// MARK: - Notification Bell / Create Bot / Create Group / Section Sheets (ZERO folder icons!)

/// Home top-bar bell: toggles session list grouping (`"lastMessage"` warm amber `p.warning` vs `"official"` monochrome `p.textPrimary`).
/// Long-press opens `NotificationsCenterSheet` (`通知中心`).
struct NotificationBellButton: View {
    let isGrouped: Bool
    let hasUnreadNotifications: Bool
    let onTap: () -> Void
    let onLongPress: () -> Void

    @Environment(\.colorScheme) private var scheme
    @State private var pressed = false

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        let tint: Color = isGrouped ? p.warning : p.textPrimary
        ZStack(alignment: .topTrailing) {
            Image(systemName: "bell")
                .font(.system(size: 18, weight: .semibold))
                .foregroundStyle(tint)
                .frame(width: 42, height: 42)
                .rokBotGlassPill(in: Circle(), palette: p, scheme: scheme)
                .overlay(Circle().stroke(isGrouped ? p.warning.opacity(0.45) : Color.clear, lineWidth: 1))

            if hasUnreadNotifications {
                Circle()
                    .fill(p.warning)
                    .frame(width: 8, height: 8)
                    .overlay(Circle().stroke(p.bgCard, lineWidth: 1.5))
                    .offset(x: -4, y: 4)
            }
        }
        .scaleEffect(pressed ? 0.95 : 1)
        .frame(minWidth: RokBotSize.minTouchTarget, minHeight: RokBotSize.minTouchTarget)
        .contentShape(Rectangle())
        .animation(.spring(response: 0.28, dampingFraction: 0.7), value: isGrouped)
        .onTapGesture {
            RokBotHaptics.bellToggle()
            onTap()
        }
        .onLongPressGesture(minimumDuration: 0.45, perform: {
            RokBotHaptics.heavyClick()
            onLongPress()
        }, onPressingChanged: { isPressing in
            withAnimation(RokBotMotion.tactile) { pressed = isPressing }
        })
        .accessibilityElement()
        .accessibilityLabel(isGrouped
                            ? L10n.t("会话列表：状态分组已开启", "Session list: Grouped by status")
                            : L10n.t("会话列表：默认 BOT 分组", "Session list: Default BOT grouping"))
        .accessibilityHint(L10n.t("轻点切换会话分组，长按打开通知中心", "Tap to toggle session grouping, long press for Notification Center"))
        .accessibilityAddTraits(.isButton)
    }
}

struct CreateBotSheet: View {
    let home: HomeViewModel
    var globalAvatarStyle: BotAvatarStyle = .orb
    let onCreated: (AgentSummary) -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme
    @FocusState private var nameFocused: Bool

    @State private var name = ""
    @State private var description = ""
    @State private var shape: BotAvatarShapeKind = .blob
    @State private var colorId = "blue"
    @State private var instructions = ""
    @State private var selectedTemplate: BotPersonaTemplate?
    @State private var templates: [BotPersonaTemplate] = BotPersonaTemplate.builtInPresets
    @State private var showInstructionsField = false
    @State private var keyboardProgress: CGFloat = 0
    @State private var error: String?
    @State private var isCreating = false

    private var trimmedName: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

    // 20 canonical organic shapes (4 rows x 5) + Fluid Orb #1
    private static let creationShapes: [BotAvatarShapeKind] = BotAvatarShapeKind.pickerShapes
    private static let shapeRows: [[BotAvatarShapeKind]] = stride(from: 0, to: creationShapes.count, by: 5).map {
        Array(creationShapes[$0..<min($0 + 5, creationShapes.count)])
    }
    private static let colorRows: [[AvatarColorSwatch]] = [
        Array(AvatarHelpers.allPalette.prefix(6)),
        Array(AvatarHelpers.allPalette.dropFirst(6).prefix(6)),
    ]

    private let restAvatarSize: CGFloat = 168

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        let collapseScale = RokBotAvatarCollapseMath.scaleFactor(
            restSize: restAvatarSize,
            collapsedSize: 64,
            progress: keyboardProgress
        )
        let avatarContainerHeight = RokBotAvatarCollapseMath.containerHeight(
            restSize: restAvatarSize,
            collapsedSize: 64,
            progress: keyboardProgress
        )
        VStack(spacing: 0) {
            // Header
            HStack {
                CircleIconButton(systemName: "xmark", accessibilityLabel: L10n.t("关闭", "Close")) {
                    dismiss()
                }
                .disabled(isCreating)
                Spacer()
                Text(L10n.t("新建 Bot", "New Bot"))
                    .font(.system(size: RokBotType.headerTitleSize, weight: RokBotType.headerTitleWeight))
                    .foregroundStyle(p.textPrimary)
                Spacer()
                Color.clear.frame(width: RokBotSize.minTouchTarget, height: RokBotSize.minTouchTarget)
            }
            .padding(.horizontal, RokBotPad.headerHorizontal)
            .padding(.top, 10)
            .padding(.bottom, 4)

            ScrollView {
                VStack(spacing: 18) {
                    // Block 1: Live 168pt Avatar GPU-scaled to 64pt on keyboard open
                    RokBotLivingAvatar(
                        style: globalAvatarStyle,
                        seed: trimmedName.isEmpty ? "new-bot" : trimmedName,
                        name: trimmedName.isEmpty ? "Bot" : trimmedName,
                        shape: shape.rawValue,
                        accentHex: colorId,
                        size: restAvatarSize,
                        isActive: true
                    )
                    .scaleEffect(collapseScale)
                    .frame(width: restAvatarSize, height: avatarContainerHeight)
                    .animation(.spring(response: 0.34, dampingFraction: 0.82), value: shape)
                    .animation(.easeInOut(duration: 0.2), value: colorId)
                    .animation(.spring(response: 0.30, dampingFraction: 0.86), value: keyboardProgress)
                    .padding(.top, 4)

                    // Block 2: Centered 22pt semibold NameField directly below avatar
                    VStack(spacing: 6) {
                        TextField(L10n.t("输入名称", "Name"), text: $name)
                            .font(.system(size: 22, weight: .semibold))
                            .foregroundStyle(p.textPrimary)
                            .multilineTextAlignment(.center)
                            .autocorrectionDisabled()
                            .focused($nameFocused)
                            .submitLabel(.done)
                            .onSubmit {
                                guard !trimmedName.isEmpty, !isCreating else { return }
                                Task { await create() }
                            }
                            .padding(.horizontal, 16)
                            .frame(height: 44)
                        Rectangle()
                            .fill(nameFocused ? p.textPrimary : p.border)
                            .frame(width: 220, height: nameFocused ? 1.5 : 1.0)
                            .animation(.easeInOut(duration: 0.18), value: nameFocused)
                        TextField(L10n.t("一句话简介（可选）", "Short description (optional)"), text: $description)
                            .font(.system(size: 13.5))
                            .foregroundStyle(p.textSecondary)
                            .multilineTextAlignment(.center)
                            .padding(.horizontal, 28)
                            .padding(.top, 4)
                    }

                    // Block 2.5: Optional custom instructions toggle (no persona suggestion chips near Name input)
                    VStack(alignment: .leading, spacing: 10) {
                        HStack {
                            Spacer()
                            Button {
                                RokBotHaptics.tick()
                                withAnimation(.spring(response: 0.28, dampingFraction: 0.84)) {
                                    showInstructionsField.toggle()
                                }
                            } label: {
                                Text(showInstructionsField
                                     ? L10n.t("收起指令", "Hide instructions")
                                     : L10n.t("自定义指令（可选）", "Instructions (optional)"))
                                    .font(.system(size: 11.5, weight: .semibold))
                                    .foregroundStyle(p.blueAccent)
                            }
                            .buttonStyle(.plain)
                            Spacer()
                        }

                        if showInstructionsField {
                            TextField(
                                L10n.t("系统指令 / 角色设定（可选）", "System instructions (optional)"),
                                text: $instructions,
                                axis: .vertical
                            )
                            .lineLimit(2...4)
                            .font(.system(size: 13.5))
                            .foregroundStyle(p.textPrimary)
                            .padding(10)
                            .background(p.bgCard)
                            .clipShape(RoundedRectangle(cornerRadius: RokBotRadius.input, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: RokBotRadius.input, style: .continuous)
                                    .stroke(p.borderSubtle, lineWidth: 0.8)
                            )
                            .transition(.opacity.combined(with: .move(edge: .top)))
                        }
                    }

                    // Block 3: CharacterPicker (13 shapes 5/row + 2x6 spectrum ROKBOT_COLORS)
                    VStack(spacing: 14) {
                        VStack(spacing: 8) {
                            ForEach(Array(Self.shapeRows.enumerated()), id: \.offset) { _, row in
                                HStack(spacing: 8) {
                                    ForEach(row) { kind in
                                        let selected = kind == shape
                                        Button {
                                            RokBotHaptics.tick()
                                            withAnimation(.spring(response: 0.28, dampingFraction: 0.76)) {
                                                shape = kind
                                            }
                                        } label: {
                                            RokBotLivingAvatar(
                                                style: globalAvatarStyle,
                                                seed: "pick-\(kind.rawValue)",
                                                name: kind.label,
                                                shape: kind.rawValue,
                                                accentHex: colorId,
                                                size: 40,
                                                isActive: false
                                            )
                                            .frame(width: 60, height: 60)
                                            .background(
                                                RoundedRectangle(cornerRadius: 16, style: .continuous)
                                                    .fill(selected ? p.bgSurface2 : Color.clear)
                                            )
                                            .overlay(
                                                RoundedRectangle(cornerRadius: 16, style: .continuous)
                                                    .stroke(selected ? p.textPrimary.opacity(0.65) : Color.clear, lineWidth: 2)
                                            )
                                        }
                                        .buttonStyle(.plain)
                                        .accessibilityLabel(kind.label)
                                    }
                                }
                            }
                        }

                        RokBotDivider()
                            .padding(.horizontal, 8)

                        VStack(spacing: 8) {
                            ForEach(Array(Self.colorRows.enumerated()), id: \.offset) { _, row in
                                HStack(spacing: 10) {
                                    ForEach(row) { sw in
                                        let selected = sw.id == colorId
                                        let fill = scheme == .dark ? sw.darkColor : sw.color
                                        Button {
                                            RokBotHaptics.tick()
                                            withAnimation(.easeInOut(duration: 0.22)) {
                                                colorId = sw.id
                                            }
                                        } label: {
                                            ZStack {
                                                Circle()
                                                    .stroke(selected ? fill : Color.clear, lineWidth: 2.2)
                                                    .frame(width: 34, height: 34)
                                                Circle()
                                                    .fill(fill)
                                                    .frame(width: 26, height: 26)
                                            }
                                            .frame(width: 44, height: 44)
                                            .contentShape(Rectangle())
                                        }
                                        .buttonStyle(.plain)
                                        .accessibilityLabel(sw.id)
                                    }
                                }
                            }
                        }
                    }
                    .padding(.vertical, 14)
                    .padding(.horizontal, 10)
                    .background(p.bgCard)
                    .clipShape(RoundedRectangle(cornerRadius: RokBotRadius.card, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: RokBotRadius.card, style: .continuous)
                            .stroke(p.border, lineWidth: 1)
                    )

                    if let error {
                        Text(error)
                            .font(.system(size: 13))
                            .foregroundStyle(p.danger)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 20)
            }
            .scrollDismissesKeyboard(.interactively)

            // Sticky full-width 48pt accent Create footer
            VStack(spacing: 0) {
                Rectangle().fill(p.border).frame(height: 0.5)
                Button {
                    Task { await create() }
                } label: {
                    HStack(spacing: 8) {
                        if isCreating { ProgressView().tint(p.accentText) }
                        Text(L10n.t("创建", "Create"))
                            .font(.system(size: 16, weight: .bold))
                            .foregroundStyle(p.accentText)
                    }
                    .frame(maxWidth: .infinity)
                    .frame(height: 48)
                    .background(trimmedName.isEmpty ? p.textMuted.opacity(0.35) : p.accent)
                    .clipShape(Capsule())
                }
                .buttonStyle(RokBotTactileButtonStyle())
                .disabled(trimmedName.isEmpty || isCreating)
                .padding(.horizontal, 16)
                .padding(.top, 12)
                .padding(.bottom, 14)
            }
            .background(p.bgPaper)
        }
        .background(p.bgPaper.ignoresSafeArea())
        .interactiveDismissDisabled(isCreating)
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { note in
            let frame = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect) ?? .zero
            let progress = RokBotAvatarCollapseMath.keyboardProgress(forKeyboardHeight: frame.height)
            withAnimation(.spring(response: 0.30, dampingFraction: 0.86)) {
                keyboardProgress = progress
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in
            withAnimation(.spring(response: 0.30, dampingFraction: 0.86)) {
                keyboardProgress = 0
            }
        }
        .task {
            templates = await home.loadBotTemplates()
        }
        .task {
            try? await Task.sleep(for: .milliseconds(250))
            nameFocused = true
        }
    }

    private func create() async {
        guard !trimmedName.isEmpty else { return }
        isCreating = true
        error = nil
        defer { isCreating = false }
        let trimmedInst = instructions.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedDesc = description.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            let bot: AgentSummary
            if let tpl = selectedTemplate, !tpl.isBuiltIn {
                bot = try await home.createBotFromTemplate(
                    templateId: tpl.id,
                    name: trimmedName,
                    title: tpl.title.isEmpty ? nil : tpl.title,
                    instructions: trimmedInst.isEmpty ? nil : trimmedInst,
                    avatarShape: shape.rawValue,
                    avatarColor: colorId,
                    avatarStyle: nil
                )
            } else {
                bot = try await home.createBot(
                    name: trimmedName,
                    title: selectedTemplate?.title.isEmpty == false ? selectedTemplate?.title : nil,
                    description: trimmedDesc.isEmpty ? nil : trimmedDesc,
                    instructions: trimmedInst.isEmpty ? nil : trimmedInst,
                    avatarShape: shape.rawValue,
                    avatarColor: colorId,
                    avatarStyle: nil
                )
            }
            RokBotHaptics.confirm()
            onCreated(bot)
        } catch {
            RokBotHaptics.reject()
            self.error = error.localizedDescription
        }
    }
}

struct ChannelAvatarPreview: View {
    let members: [AgentSummary]
    let totalCount: Int
    var size: CGFloat = 96
    var globalStyle: BotAvatarStyle = .orb
    var http: RokBotHTTPClient? = nil

    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        let ringWidth = max(1.5, 2.0 * (size / 36.0))
        let count = max(totalCount, members.count)

        ZStack {
            if count <= 2 {
                let d = size * 0.68
                let shift = size * 0.16
                if let m0 = members.first {
                    memberNode(m0, diameter: d, ringWidth: ringWidth, bg: p.bgPaper)
                        .offset(x: -shift, y: -shift)
                }
                if members.count > 1 {
                    memberNode(members[1], diameter: d, ringWidth: ringWidth, bg: p.bgPaper)
                        .offset(x: shift, y: shift)
                }
            } else if count == 3 {
                let d = size * 0.58
                let sx = size * 0.21
                let syTop = -size * 0.19
                let syBot = size * 0.19
                if members.indices.contains(0) {
                    memberNode(members[0], diameter: d, ringWidth: ringWidth, bg: p.bgPaper)
                        .offset(x: 0, y: syTop)
                }
                if members.indices.contains(1) {
                    memberNode(members[1], diameter: d, ringWidth: ringWidth, bg: p.bgPaper)
                        .offset(x: -sx, y: syBot)
                }
                if members.indices.contains(2) {
                    memberNode(members[2], diameter: d, ringWidth: ringWidth, bg: p.bgPaper)
                        .offset(x: sx, y: syBot)
                }
            } else {
                let d = size * 0.5628
                let shift = size * 0.215
                if members.indices.contains(0) {
                    memberNode(members[0], diameter: d, ringWidth: ringWidth, bg: p.bgPaper)
                        .offset(x: -shift, y: -shift)
                }
                if members.indices.contains(1) {
                    memberNode(members[1], diameter: d, ringWidth: ringWidth, bg: p.bgPaper)
                        .offset(x: shift, y: -shift)
                }
                if members.indices.contains(2) {
                    memberNode(members[2], diameter: d, ringWidth: ringWidth, bg: p.bgPaper)
                        .offset(x: -shift, y: shift)
                }
                if count > 4 {
                    ZStack {
                        Circle()
                            .fill(p.bgSurface2)
                        Text("+\(count - 3)")
                            .font(.system(size: max(12, d * 0.34), weight: .bold, design: .rounded))
                            .foregroundStyle(p.textPrimary)
                    }
                    .frame(width: d, height: d)
                    .clipShape(Circle())
                    .overlay(Circle().stroke(p.bgPaper, lineWidth: ringWidth))
                    .offset(x: shift, y: shift)
                } else if members.indices.contains(3) {
                    memberNode(members[3], diameter: d, ringWidth: ringWidth, bg: p.bgPaper)
                        .offset(x: shift, y: shift)
                }
            }
        }
        .frame(width: size, height: size)
    }

    private func memberNode(_ member: AgentSummary, diameter: CGFloat, ringWidth: CGFloat, bg: Color) -> some View {
        AgentAvatarView(
            agent: member,
            size: diameter,
            globalStyle: globalStyle,
            http: http
        )
        .frame(width: diameter, height: diameter)
        .background(bg)
        .clipShape(Circle())
        .overlay(Circle().stroke(bg, lineWidth: ringWidth))
    }
}

struct CreateGroupSheet: View {
    let home: HomeViewModel
    let session: AppSessionViewModel
    let onCreated: (AgentSummary) -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme
    @FocusState private var nameFocused: Bool

    @State private var step: Int = 1
    @State private var searchQuery = ""
    @State private var name = ""
    @State private var selectedIds: [String] = []
    @State private var keyboardProgress: CGFloat = 0
    @State private var error: String?
    @State private var isCreating = false

    private let restAvatarSize: CGFloat = 96

    private var allDirectBots: [AgentSummary] {
        home.agents.filter { !$0.isGroup && !$0.isHiddenFromSidebar }
    }

    private var filteredBots: [AgentSummary] {
        let q = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return allDirectBots }
        return allDirectBots.filter { $0.name.lowercased().contains(q) || $0.title.lowercased().contains(q) }
    }

    private var selectedMembers: [AgentSummary] {
        selectedIds.compactMap { home.agent(for: $0) }
    }

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        VStack(spacing: 0) {
            // Top bar
            HStack {
                if step == 2 {
                    CircleIconButton(systemName: "chevron.left", accessibilityLabel: L10n.t("上一步", "Back")) {
                        withAnimation(RokBotMotion.tactile) {
                            nameFocused = false
                            step = 1
                        }
                    }
                    .disabled(isCreating)
                } else {
                    CircleIconButton(systemName: "xmark", accessibilityLabel: L10n.t("关闭", "Close")) {
                        dismiss()
                    }
                    .disabled(isCreating)
                }
                Spacer()
                Text(step == 1
                     ? L10n.t("选择群成员", "Select Members")
                     : L10n.t("新建群聊", "New Group"))
                    .font(.system(size: RokBotType.headerTitleSize, weight: RokBotType.headerTitleWeight))
                    .foregroundStyle(p.textPrimary)
                Spacer()
                if step == 1 {
                    Text("\(selectedIds.count)/6")
                        .font(.system(size: 13, weight: .semibold).monospacedDigit())
                        .foregroundStyle(selectedIds.count >= 2 ? p.blueAccent : p.textMuted)
                        .frame(minWidth: RokBotSize.minTouchTarget, minHeight: RokBotSize.minTouchTarget)
                } else {
                    Color.clear.frame(width: RokBotSize.minTouchTarget, height: RokBotSize.minTouchTarget)
                }
            }
            .padding(.horizontal, RokBotPad.headerHorizontal)
            .padding(.vertical, 10)

            if step == 1 {
                // Step 1: Searchable member picker (min=2, max=6)
                VStack(spacing: 10) {
                    HStack(spacing: 8) {
                        Image(systemName: "magnifyingglass")
                            .font(.system(size: 14))
                            .foregroundStyle(p.textMuted)
                        TextField(L10n.t("搜索 Bot…", "Search Bots…"), text: $searchQuery)
                            .font(.system(size: 15))
                            .foregroundStyle(p.textPrimary)
                            .autocorrectionDisabled()
                        if !searchQuery.isEmpty {
                            Button { searchQuery = "" } label: {
                                Image(systemName: "xmark.circle.fill").foregroundStyle(p.textMuted)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(.horizontal, 12)
                    .frame(height: 40)
                    .background(p.bgSurface2)
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .padding(.horizontal, 16)

                    Text(L10n.t("至少选择 2 个、最多 6 个 Bot", "Select 2 to 6 Bots"))
                        .font(.system(size: 12.5))
                        .foregroundStyle(p.textSecondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 18)

                    ScrollView {
                        LazyVStack(spacing: 0) {
                            ForEach(filteredBots) { bot in
                                let selected = selectedIds.contains(bot.id)
                                Button {
                                    RokBotHaptics.tick()
                                    if selected {
                                        selectedIds.removeAll { $0 == bot.id }
                                    } else if selectedIds.count < 6 {
                                        selectedIds.append(bot.id)
                                    }
                                } label: {
                                    HStack(spacing: 12) {
                                        AgentAvatarView(
                                            agent: bot,
                                            size: 44,
                                            globalStyle: session.globalAvatarStyle,
                                            http: session.http
                                        )
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(bot.name)
                                                .font(.system(size: 16, weight: .semibold))
                                                .foregroundStyle(p.textPrimary)
                                                .lineLimit(1)
                                            if !bot.title.isEmpty {
                                                Text(bot.title)
                                                    .font(.system(size: 13))
                                                    .foregroundStyle(p.textSecondary)
                                                    .lineLimit(1)
                                            }
                                        }
                                        Spacer()
                                        Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                                            .font(.system(size: 22))
                                            .foregroundStyle(selected ? p.blueAccent : p.textMuted.opacity(0.45))
                                    }
                                    .padding(.horizontal, 18)
                                    .padding(.vertical, 10)
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }

                // Sticky Step 1 Next button
                VStack(spacing: 0) {
                    Rectangle().fill(p.border).frame(height: 0.5)
                    Button {
                        RokBotHaptics.lightClick()
                        withAnimation(RokBotMotion.tactile) {
                            step = 2
                        }
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) {
                            nameFocused = true
                        }
                    } label: {
                        Text(L10n.t("下一步（\(selectedIds.count)）", "Next (\(selectedIds.count))"))
                            .font(.system(size: 16, weight: .bold))
                            .foregroundStyle(p.accentText)
                            .frame(maxWidth: .infinity)
                            .frame(height: 48)
                            .background(selectedIds.count >= 2 ? p.accent : p.textMuted.opacity(0.35))
                            .clipShape(Capsule())
                    }
                    .buttonStyle(RokBotTactileButtonStyle())
                    .disabled(selectedIds.count < 2)
                    .padding(.horizontal, 16)
                    .padding(.top, 12)
                    .padding(.bottom, 14)
                }
                .background(p.bgPaper)
            } else {
                // Step 2: 96pt live overlapping group avatar GPU-scaled to 64pt + auto-focused 22pt NameField + sticky 48pt Skip/Create
                let isNameBlank = name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                let collapseScale = RokBotAvatarCollapseMath.scaleFactor(
                    restSize: restAvatarSize,
                    collapsedSize: 64,
                    progress: keyboardProgress
                )
                let avatarContainerHeight = RokBotAvatarCollapseMath.containerHeight(
                    restSize: restAvatarSize,
                    collapsedSize: 64,
                    progress: keyboardProgress
                )
                ScrollView {
                    VStack(spacing: 20) {
                        ChannelAvatarPreview(
                            members: selectedMembers,
                            totalCount: selectedIds.count,
                            size: restAvatarSize,
                            globalStyle: session.globalAvatarStyle,
                            http: session.http
                        )
                        .scaleEffect(collapseScale)
                        .frame(width: restAvatarSize, height: avatarContainerHeight)
                        .animation(.spring(response: 0.30, dampingFraction: 0.86), value: keyboardProgress)
                        .padding(.top, 18)

                        VStack(spacing: 6) {
                            TextField(
                                selectedMembers.map(\.name).prefix(3).joined(separator: ", "),
                                text: $name
                            )
                            .font(.system(size: 22, weight: .semibold))
                            .foregroundStyle(p.textPrimary)
                            .multilineTextAlignment(.center)
                            .autocorrectionDisabled()
                            .focused($nameFocused)
                            .submitLabel(.done)
                            .onSubmit {
                                guard selectedIds.count >= 2, !isCreating else { return }
                                Task { await create() }
                            }
                            .padding(.horizontal, 16)
                            .frame(height: 44)

                            Rectangle()
                                .fill(nameFocused ? p.textPrimary : p.border)
                                .frame(width: 240, height: nameFocused ? 1.5 : 1.0)
                        }

                        Text(L10n.t("\(selectedIds.count) 位成员：\(selectedMembers.map(\.name).joined(separator: "、"))",
                                    "\(selectedIds.count) members: \(selectedMembers.map(\.name).joined(separator: ", "))"))
                            .font(.system(size: 13))
                            .foregroundStyle(p.textSecondary)
                            .multilineTextAlignment(.center)
                            .padding(.horizontal, 24)

                        if let error {
                            Text(error)
                                .font(.system(size: 13))
                                .foregroundStyle(p.danger)
                                .padding(.horizontal, 16)
                        }
                    }
                    .frame(maxWidth: .infinity)
                }
                .scrollDismissesKeyboard(.interactively)

                VStack(spacing: 0) {
                    Rectangle().fill(p.border).frame(height: 0.5)
                    Button {
                        Task { await create() }
                    } label: {
                        HStack(spacing: 8) {
                            if isCreating {
                                ProgressView()
                                    .tint(isNameBlank ? p.textPrimary : p.accentText)
                            }
                            Text(isNameBlank ? L10n.t("跳过", "Skip") : L10n.t("创建", "Create"))
                                .font(.system(size: 16, weight: .bold))
                                .foregroundStyle(isNameBlank ? p.textPrimary : p.accentText)
                        }
                        .frame(maxWidth: .infinity)
                        .frame(height: 48)
                        .background(isNameBlank ? p.bgSurface2 : p.accent)
                        .clipShape(Capsule())
                        .overlay(
                            Capsule()
                                .stroke(isNameBlank ? p.border : Color.clear, lineWidth: 1)
                        )
                        .animation(.easeInOut(duration: 0.16), value: isNameBlank)
                    }
                    .buttonStyle(RokBotTactileButtonStyle())
                    .disabled(selectedIds.count < 2 || isCreating)
                    .padding(.horizontal, 16)
                    .padding(.top, 12)
                    .padding(.bottom, 14)
                }
                .background(p.bgPaper)
            }
        }
        .background(p.bgPaper.ignoresSafeArea())
        .interactiveDismissDisabled(isCreating)
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { note in
            let frame = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect) ?? .zero
            let progress = RokBotAvatarCollapseMath.keyboardProgress(forKeyboardHeight: frame.height)
            withAnimation(.spring(response: 0.30, dampingFraction: 0.86)) {
                keyboardProgress = progress
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in
            withAnimation(.spring(response: 0.30, dampingFraction: 0.86)) {
                keyboardProgress = 0
            }
        }
    }

    private func create() async {
        guard selectedIds.count >= 2 else { return }
        isCreating = true
        error = nil
        defer { isCreating = false }
        do {
            let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
            let group = try await home.createGroup(name: trimmed.isEmpty ? nil : trimmed, memberIds: selectedIds)
            RokBotHaptics.confirm()
            onCreated(group)
        } catch {
            RokBotHaptics.reject()
            self.error = error.localizedDescription
        }
    }
}

struct CreateSectionSheet: View {
    let home: HomeViewModel
    let session: AppSessionViewModel
    let preselectedIds: [String]
    let onCreated: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme

    @State private var name = ""
    @State private var selectedIds: [String] = []
    @State private var error: String?
    @State private var isSaving = false

    private var trimmedName: String { SidebarSection.normalizeTitle(name) }

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        let visibleBots = home.agents.filter { !$0.isHiddenFromSidebar }
        NavigationStack {
            List {
                Section(L10n.t("分组名称（最多 32 字）", "Section name (max 32 chars)")) {
                    TextField(L10n.t("例如：工作、研发、日常助手", "e.g. Work, Dev, Daily"), text: $name)
                }
                Section(L10n.t("选择要加入此分组的 Bot（可选）", "Select Bots for this section (optional)")) {
                    ForEach(visibleBots) { bot in
                        let selected = selectedIds.contains(bot.id)
                        Button {
                            RokBotHaptics.tick()
                            if selected {
                                selectedIds.removeAll { $0 == bot.id }
                            } else {
                                selectedIds.append(bot.id)
                            }
                        } label: {
                            HStack(spacing: 10) {
                                AgentAvatarView(
                                    agent: bot,
                                    members: home.memberAvatars(for: bot),
                                    size: 28,
                                    globalStyle: session.globalAvatarStyle,
                                    http: session.http
                                )
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(bot.name)
                                        .font(.system(size: 15, weight: .medium))
                                        .foregroundStyle(p.textPrimary)
                                    if let existing = home.sectionForAgent(bot.id) {
                                        Text(L10n.t("当前在「\(existing.displayTitle)」", "Currently in \"\(existing.displayTitle)\""))
                                            .font(.system(size: 11))
                                            .foregroundStyle(p.textMuted)
                                    }
                                }
                                Spacer()
                                Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                                    .foregroundStyle(selected ? p.blueAccent : p.textMuted.opacity(0.45))
                            }
                        }
                    }
                }
                if let error {
                    Text(error).foregroundStyle(p.danger)
                }
            }
            .navigationTitle(L10n.t("新建分组", "New Section"))
            .navigationBarTitleDisplayMode(.inline)
            .onAppear {
                if selectedIds.isEmpty && !preselectedIds.isEmpty {
                    selectedIds = preselectedIds
                }
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L10n.t("取消", "Cancel")) { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(L10n.t("创建", "Create")) {
                        Task { await create() }
                    }
                    .disabled(trimmedName.isEmpty || isSaving)
                }
            }
        }
    }

    private func create() async {
        isSaving = true
        error = nil
        defer { isSaving = false }
        do {
            try await home.createSidebarSection(name: trimmedName, agentIds: selectedIds)
            RokBotHaptics.confirm()
            onCreated(trimmedName)
        } catch {
            self.error = error.localizedDescription
        }
    }
}

struct EditSectionBotsSheet: View {
    let section: SidebarSection
    let home: HomeViewModel
    let session: AppSessionViewModel
    let onSaved: () -> Void

    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme
    @State private var selectedIds: Set<String> = []
    @State private var isSaving = false

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        let visibleBots = home.agents.filter { !$0.isHiddenFromSidebar }
        NavigationStack {
            List {
                Section(L10n.t("勾选属于「\(section.displayTitle)」的 Bot", "Select Bots for \"\(section.displayTitle)\"")) {
                    ForEach(visibleBots) { bot in
                        let selected = selectedIds.contains(bot.id)
                        Button {
                            RokBotHaptics.tick()
                            if selected {
                                selectedIds.remove(bot.id)
                            } else {
                                selectedIds.insert(bot.id)
                            }
                        } label: {
                            HStack(spacing: 10) {
                                AgentAvatarView(
                                    agent: bot,
                                    members: home.memberAvatars(for: bot),
                                    size: 28,
                                    globalStyle: session.globalAvatarStyle,
                                    http: session.http
                                )
                                Text(bot.name)
                                    .font(.system(size: 15, weight: .medium))
                                    .foregroundStyle(p.textPrimary)
                                Spacer()
                                Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                                    .foregroundStyle(selected ? p.blueAccent : p.textMuted.opacity(0.45))
                            }
                        }
                    }
                }
            }
            .navigationTitle(L10n.t("管理分组 Bot", "Edit Bots"))
            .navigationBarTitleDisplayMode(.inline)
            .onAppear {
                selectedIds = Set(section.agentIds)
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L10n.t("取消", "Cancel")) { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(L10n.t("保存", "Save")) {
                        Task { await save() }
                    }
                    .disabled(isSaving)
                }
            }
        }
    }

    private func save() async {
        isSaving = true
        defer { isSaving = false }
        let orderedSelection = home.agents.map(\.id).filter { selectedIds.contains($0) }
        let sections = home.settings.sidebarSections.map { sec -> SidebarSection in
            if sec.id == section.id {
                return SidebarSection(id: sec.id, name: sec.displayTitle, agentIds: orderedSelection, title: sec.displayTitle, collapsed: sec.collapsed)
            }
            return SidebarSection(
                id: sec.id,
                name: sec.displayTitle,
                agentIds: sec.agentIds.filter { !selectedIds.contains($0) },
                title: sec.displayTitle,
                collapsed: sec.collapsed
            )
        }
        let encoded: [JSONValue] = sections.map { sec in
            .object([
                "id": .string(sec.id),
                "name": .string(sec.displayTitle),
                "title": .string(sec.displayTitle),
                "agentIds": .array(sec.agentIds.map(JSONValue.string)),
            ])
        }
        if let updated = try? await session.http.setHostSettings(["sidebarSections": .array(encoded)]) {
            home.updateSettings(updated)
            RokBotHaptics.confirm()
            onSaved()
        }
    }
}
