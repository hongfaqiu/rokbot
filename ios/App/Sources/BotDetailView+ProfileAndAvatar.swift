import PhotosUI
import RokBotCore
import SwiftUI
import UIKit
import UniformTypeIdentifiers


// MARK: - Edit Bot / Group Profile Sheet (1:1 Android EditBotProfileSheet)

struct EditBotProfileSheet: View {
    let agent: AgentSummary
    @Bindable var session: AppSessionViewModel
    let onOpenAvatarEditor: (AvatarEditorTab) -> Void
    let onSave: (String, String, String, String?, Double?, Bool) async throws -> Void

    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme

    @State private var name: String
    @State private var title: String
    @State private var description: String
    @State private var voiceOptions: VoiceOptionsResponse?
    @State private var selectedVoiceId: String? = nil
    @State private var selectedSpeed: Double = 1.0
    @State private var voiceChanged: Bool = false
    @State private var isSaving: Bool = false
    @State private var showDiscardAlert: Bool = false

    init(
        agent: AgentSummary,
        session: AppSessionViewModel,
        onOpenAvatarEditor: @escaping (AvatarEditorTab) -> Void,
        onSave: @escaping (String, String, String, String?, Double?, Bool) async throws -> Void
    ) {
        self.agent = agent
        self.session = session
        self.onOpenAvatarEditor = onOpenAvatarEditor
        self.onSave = onSave
        _name = State(initialValue: agent.name)
        _title = State(initialValue: agent.title)
        _description = State(initialValue: agent.description)
    }

    private var isDirty: Bool {
        name.trimmingCharacters(in: .whitespacesAndNewlines) != agent.name.trimmingCharacters(in: .whitespacesAndNewlines)
            || title.trimmingCharacters(in: .whitespacesAndNewlines) != agent.title.trimmingCharacters(in: .whitespacesAndNewlines)
            || description.trimmingCharacters(in: .whitespacesAndNewlines) != agent.description.trimmingCharacters(in: .whitespacesAndNewlines)
            || voiceChanged
    }

    private var availableSpeeds: [Double] {
        let fromHost = (voiceOptions?.speeds ?? []).filter { $0 >= 0.5 && $0 <= 2.0 }
        return fromHost.isEmpty ? [0.75, 1.0, 1.25, 1.5] : fromHost
    }

    private var currentVoiceLabel: String {
        guard let selectedVoiceId, !selectedVoiceId.isEmpty else {
            return L10n.t("自动", "Automatic")
        }
        return voiceOptions?.voices.first(where: { $0.id == selectedVoiceId })?.name ?? selectedVoiceId
    }

    private func requestClose() {
        guard !isSaving else { return }
        if isDirty {
            showDiscardAlert = true
        } else {
            dismiss()
        }
    }

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        let liveAgent = session.home.agent(for: agent.id) ?? agent

        VStack(spacing: 0) {
            // Top Bar: [ < Back | "Edit Bot" | Done ]
            ZStack {
                HStack {
                    CircleIconButton(systemName: "chevron.left", accessibilityLabel: L10n.t("返回", "Back")) {
                        requestClose()
                    }
                    Spacer()
                    Button {
                        if !isDirty {
                            dismiss()
                            return
                        }
                        isSaving = true
                        Task {
                            do {
                                try await onSave(
                                    name.trimmingCharacters(in: .whitespacesAndNewlines),
                                    title.trimmingCharacters(in: .whitespacesAndNewlines),
                                    description.trimmingCharacters(in: .whitespacesAndNewlines),
                                    selectedVoiceId,
                                    selectedSpeed,
                                    voiceChanged
                                )
                                RokBotHaptics.confirm()
                                isSaving = false
                                dismiss()
                            } catch {
                                RokBotHaptics.reject()
                                isSaving = false
                            }
                        }
                    } label: {
                        Group {
                            if isSaving {
                                ProgressView().tint(p.accentText)
                            } else {
                                Text(L10n.t("完成", "Done"))
                                    .font(.system(size: 15, weight: .semibold))
                                    .foregroundStyle(p.accentText)
                            }
                        }
                        .padding(.horizontal, 18)
                        .frame(height: 38)
                        .background(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? p.accent.opacity(0.3) : p.accent)
                        .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || isSaving)
                }

                Text(agent.isGroup ? L10n.t("编辑群聊", "Edit Group") : L10n.t("编辑 Bot", "Edit Bot"))
                    .font(.system(size: 18, weight: .semibold))
                    .foregroundStyle(p.textPrimary)
            }
            .padding(.horizontal, RokBotPad.headerHorizontal)
            .padding(.vertical, RokBotPad.headerVertical)

            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    // Centered 96pt Hero Avatar with circular white pencil badge
                    HStack {
                        Spacer()
                        Button {
                            RokBotHaptics.tick()
                            onOpenAvatarEditor(agent.isGroup ? .upload : .bot)
                        } label: {
                            ZStack(alignment: .bottomTrailing) {
                                AgentAvatarView(
                                    agent: liveAgent,
                                    members: session.home.memberAvatars(for: liveAgent),
                                    size: RokBotSize.detailAvatar,
                                    globalStyle: session.globalAvatarStyle,
                                    http: session.http
                                )
                                Image(systemName: "pencil")
                                    .font(.system(size: 14, weight: .semibold))
                                    .foregroundStyle(p.textPrimary)
                                    .frame(width: 32, height: 32)
                                    .background(Circle().fill(p.bgCard))
                                    .overlay(Circle().stroke(p.border, lineWidth: 1))
                                    .shadow(color: p.shadowAmbient, radius: 4, y: 2)
                                    .offset(x: 2, y: 2)
                            }
                        }
                        .buttonStyle(AvatarHeroPressStyle())
                        .disabled(isSaving)
                        .accessibilityLabel(L10n.t("编辑头像", "Edit avatar"))
                        Spacer()
                    }
                    .padding(.vertical, 8)

                    // Name Card
                    sectionTitle(L10n.t("名称", "Name"), palette: p)
                    RokBotCardGroup {
                        TextField(
                            agent.isGroup ? L10n.t("群聊名称", "Group name") : L10n.t("Bot 名称", "Bot name"),
                            text: Binding(
                                get: { name },
                                set: { name = String($0.prefix(120)) }
                            )
                        )
                        .font(.system(size: 16))
                        .foregroundStyle(p.textPrimary)
                        .disabled(isSaving)
                        .padding(.horizontal, 16)
                        .frame(minHeight: RokBotSize.rowMin)
                    }

                    // Appearance -> Avatar >
                    sectionTitle(L10n.t("外观", "Appearance"), palette: p)
                    RokBotCardGroup {
                        Button {
                            RokBotHaptics.tick()
                            onOpenAvatarEditor(agent.isGroup ? .upload : .bot)
                        } label: {
                            HStack {
                                Text(L10n.t("头像", "Avatar"))
                                    .font(.system(size: RokBotType.navRowSize))
                                    .foregroundStyle(p.textPrimary)
                                Spacer()
                                ChevronGlyph()
                            }
                            .padding(.horizontal, 16)
                            .frame(minHeight: RokBotSize.rowMin)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .disabled(isSaving)
                    }

                    // Voice calls (non-group only)
                    if !agent.isGroup {
                        sectionTitle(L10n.t("语音通话", "Voice calls"), palette: p)
                        RokBotCardGroup {
                            Menu {
                                Button {
                                    if selectedVoiceId != nil {
                                        RokBotHaptics.tick()
                                        selectedVoiceId = nil
                                        voiceChanged = true
                                    }
                                } label: {
                                    if selectedVoiceId == nil {
                                        Label(L10n.t("自动", "Automatic"), systemImage: "checkmark")
                                    } else {
                                        Text(L10n.t("自动", "Automatic"))
                                    }
                                }
                                ForEach(voiceOptions?.voices ?? []) { opt in
                                    Button {
                                        if selectedVoiceId != opt.id {
                                            RokBotHaptics.tick()
                                            selectedVoiceId = opt.id
                                            voiceChanged = true
                                        }
                                    } label: {
                                        let label = opt.name.isEmpty ? opt.id : opt.name
                                        if selectedVoiceId == opt.id {
                                            Label(label, systemImage: "checkmark")
                                        } else {
                                            Text(label)
                                        }
                                    }
                                }
                            } label: {
                                HStack {
                                    Text(L10n.t("音色", "Voice"))
                                        .font(.system(size: RokBotType.navRowSize))
                                        .foregroundStyle(p.textPrimary)
                                    Spacer()
                                    Text(currentVoiceLabel)
                                        .font(.system(size: 14))
                                        .foregroundStyle(p.textSecondary)
                                    Image(systemName: "chevron.up.chevron.down")
                                        .font(.system(size: 12))
                                        .foregroundStyle(p.textMuted)
                                }
                                .padding(.horizontal, 16)
                                .frame(minHeight: RokBotSize.rowMin)
                                .contentShape(Rectangle())
                            }
                            .disabled(isSaving)

                            RokBotDivider()

                            Menu {
                                ForEach(availableSpeeds, id: \.self) { spd in
                                    Button {
                                        if selectedSpeed != spd {
                                            RokBotHaptics.tick()
                                            selectedSpeed = spd
                                            voiceChanged = true
                                        }
                                    } label: {
                                        let label = String(format: "%.2gx", spd)
                                        if abs(selectedSpeed - spd) < 0.01 {
                                            Label(label, systemImage: "checkmark")
                                        } else {
                                            Text(label)
                                        }
                                    }
                                }
                            } label: {
                                HStack {
                                    Text(L10n.t("语速", "Speed"))
                                        .font(.system(size: RokBotType.navRowSize))
                                        .foregroundStyle(p.textPrimary)
                                    Spacer()
                                    Text(String(format: "%.2gx", selectedSpeed))
                                        .font(.system(size: 14))
                                        .foregroundStyle(p.textSecondary)
                                    Image(systemName: "chevron.up.chevron.down")
                                        .font(.system(size: 12))
                                        .foregroundStyle(p.textMuted)
                                }
                                .padding(.horizontal, 16)
                                .frame(minHeight: RokBotSize.rowMin)
                                .contentShape(Rectangle())
                            }
                            .disabled(isSaving)
                        }
                    }

                    // Details Card (Title & Instructions)
                    sectionTitle(L10n.t("详细信息", "Details"), palette: p)
                    RokBotCardGroup {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(L10n.t("副标题", "Title"))
                                .font(.system(size: 12, weight: .medium))
                                .foregroundStyle(p.textSecondary)
                            TextField(L10n.t("例如：个人助理", "e.g. Personal Assistant"), text: $title)
                                .font(.system(size: 15))
                                .foregroundStyle(p.textPrimary)
                                .disabled(isSaving)
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 12)

                        RokBotDivider()

                        VStack(alignment: .leading, spacing: 6) {
                            Text(L10n.t("指令", "Instructions"))
                                .font(.system(size: 12, weight: .medium))
                                .foregroundStyle(p.textSecondary)
                            TextEditor(text: $description)
                                .font(.system(size: 15))
                                .foregroundStyle(p.textPrimary)
                                .scrollContentBackground(.hidden)
                                .frame(minHeight: 110)
                                .disabled(isSaving)
                        }
                        .padding(.horizontal, 14)
                        .padding(.vertical, 10)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 32)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .background(p.bgSidebar.ignoresSafeArea())
        .task {
            if !agent.isGroup {
                voiceOptions = try? await session.http.fetchVoiceOptions()
                if let hostId = session.hostProfile?.hostId,
                   let pref = await session.store.loadVoicePreference(hostId: hostId, agentId: agent.id) {
                    selectedVoiceId = pref.voiceId
                    if let spd = pref.speed { selectedSpeed = spd }
                }
            }
        }
        .alert(L10n.t("放弃未保存的更改？", "Discard changes?"), isPresented: $showDiscardAlert) {
            Button(L10n.t("放弃", "Discard"), role: .destructive) { dismiss() }
            Button(L10n.t("继续编辑", "Keep editing"), role: .cancel) {}
        } message: {
            Text(L10n.t("你的资料修改尚未保存。", "Your profile changes haven't been saved yet."))
        }
    }

    private func sectionTitle(_ text: String, palette p: RokBotPalette) -> some View {
        Text(text)
            .font(.system(size: RokBotType.sectionLabelSize, weight: RokBotType.sectionLabelWeight))
            .foregroundStyle(p.textSecondary)
            .padding(.leading, 6)
            .padding(.top, 2)
    }
}

// MARK: - Unified 3-Tab Avatar Editor Sheet (1:1 r7-android-avatar-edit.png)

enum DraftAvatarImage {
    case existing
    case cleared
    case newImage(pngBase64: String, preview: UIImage)
}

struct BotAvatarEditorSheet: View {
    let agent: AgentSummary
    @Bindable var session: AppSessionViewModel
    @Bindable var vm: BotDetailViewModel
    let initialTab: AvatarEditorTab

    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme

    private let savedStyle: BotAvatarStyle
    private let savedShape: BotAvatarShapeKind
    private let savedColorId: String
    private let hasSavedCustomPhoto: Bool

    @State private var activeTab: AvatarEditorTab
    @State private var draftStyle: BotAvatarStyle
    @State private var draftShape: BotAvatarShapeKind
    @State private var draftColorId: String
    @State private var draftImage: DraftAvatarImage = .existing

    @State private var isSaving = false
    @State private var isGenerating = false
    @State private var showDiscardAlert = false

    // Upload / Camera -> AdjustPhotoSheet state
    @State private var photoPickerItem: PhotosPickerItem? = nil
    @State private var showPhotoPicker = false
    @State private var showCameraPicker = false
    @State private var pendingCropImage: UIImage? = nil
    @State private var showAdjustPhotoSheet = false
    @State private var uploadErrorMessage: String? = nil

    // AI Generate state
    @State private var prompt: String = ""
    @State private var generateError: String? = nil
    @State private var hasGeneratedOnce: Bool = false

    // 14 canonical organic shapes in 4 + 5 + 5 centered grid (1:1 r7-android-avatar-edit.png)
    private static let shapeRows: [[BotAvatarShapeKind]] = [
        [.blob, .cloud, .square, .sparkle],
        [.clover, .heart, .flower, .teardrop, .tablet],
        [.wedge, .house, .star, .hex, .tile],
    ]

    // 12 canonical color swatches in 2 x 6 grid backed by AvatarHelpers.allPalette
    private static let colorRows: [[AvatarColorSwatch]] = [
        Array(AvatarHelpers.allPalette.prefix(6)),
        Array(AvatarHelpers.allPalette.dropFirst(6).prefix(6)),
    ]

    private static var generatePresets: [(label: String, prompt: String)] {
        if L10n.isChinese {
            return [
                ("赛博工程师", "赛博工程师，霓虹蓝紫光影，极简头像"),
                ("星空猫咪", "星空猫咪，柔和夜空星云背景，可爱扁平插画"),
                ("温暖柴犬", "温暖柴犬，暖橙阳光配色，圆润现代图标"),
                ("极简几何", "极简几何，清新高级渐变立体图形"),
            ]
        } else {
            return [
                ("Cyber Engineer", "Cyber engineer portrait, neon blue violet lighting, clean avatar"),
                ("Starry Cat", "Starry cat in soft nebula night sky, cute modern flat illustration"),
                ("Warm Shiba", "Warm shiba inu dog, sunny amber palette, clean rounded emblem"),
                ("Minimal Geo", "Minimal geometric 3D gradient emblem, crisp modern avatar"),
            ]
        }
    }

    init(
        agent: AgentSummary,
        session: AppSessionViewModel,
        vm: BotDetailViewModel,
        initialTab: AvatarEditorTab
    ) {
        self.agent = agent
        self.session = session
        self.vm = vm
        self.initialTab = initialTab

        let hasPhoto = (agent.avatarUrl?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false)
            || (agent.avatarDataUrl?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false)
            || (agent.avatarVersion.map { let v = $0.trimmingCharacters(in: .whitespacesAndNewlines); return !v.isEmpty && v != "0" && v.lowercased() != "null" } ?? false)
        self.hasSavedCustomPhoto = hasPhoto

        let resolvedStyle = session.resolvedAvatarStyle(for: agent)
        let resolvedShape = BotAvatarShapeKind.from(agent.avatarShape)
        let resolvedColorId = Self.resolveInitialColorId(agent: agent)

        self.savedStyle = resolvedStyle
        self.savedShape = resolvedShape
        self.savedColorId = resolvedColorId

        let tabs: [AvatarEditorTab] = agent.isGroup ? [.generate, .upload] : [.bot, .generate, .upload]
        let defaultTab: AvatarEditorTab
        if tabs.contains(initialTab) {
            defaultTab = initialTab
        } else {
            defaultTab = (agent.isGroup || hasPhoto) ? .upload : .bot
        }

        _activeTab = State(initialValue: defaultTab)
        _draftStyle = State(initialValue: resolvedStyle)
        _draftShape = State(initialValue: resolvedShape)
        _draftColorId = State(initialValue: resolvedColorId)
    }

    private static func resolveInitialColorId(agent: AgentSummary) -> String {
        if let hit = AvatarHelpers.canonicalColorId(agent.avatarColor) {
            return hit
        }
        let fallbackHex: String = {
            let vibrant = ["#1084FE", "#9159FE", "#00BCA6", "#FF6700", "#FF309B", "#00C972", "#FF263C"]
            guard !agent.id.isEmpty else { return vibrant[0] }
            var hash: UInt64 = 14695981039346656037
            for byte in agent.id.utf8 {
                hash ^= UInt64(byte)
                hash &*= 1099511628211
            }
            return vibrant[Int(hash % UInt64(vibrant.count))]
        }()
        return AvatarHelpers.canonicalColorId(fallbackHex) ?? "blue"
    }

    private var availableTabs: [AvatarEditorTab] {
        agent.isGroup ? [.generate, .upload] : [.bot, .generate, .upload]
    }

    private var draftSwatch: AvatarColorSwatch {
        AvatarHelpers.swatch(for: draftColorId) ?? AvatarHelpers.allPalette.first(where: { $0.id == "blue" }) ?? AvatarHelpers.allPalette[0]
    }

    private var draftAccentHex: String {
        scheme == .dark ? draftSwatch.darkHex : draftSwatch.hex
    }

    private var appearanceChanged: Bool {
        !agent.isGroup && (draftStyle != savedStyle || draftShape != savedShape || draftColorId != savedColorId)
    }

    private var imageChanged: Bool {
        switch draftImage {
        case .newImage: return true
        case .cleared: return hasSavedCustomPhoto
        case .existing: return false
        }
    }

    private var isDirty: Bool {
        appearanceChanged || imageChanged
    }

    private var isBusy: Bool {
        isSaving || isGenerating
    }

    private var isAlreadyDefaultBot: Bool {
        if case .newImage = draftImage { return false }
        return !agent.isGroup
            && !hasSavedCustomPhoto
            && draftStyle == BotAvatarStyle.defaultStyle
            && draftShape == .blob
            && draftColorId == "blue"
    }

    private var hasAnyCustomImage: Bool {
        switch draftImage {
        case .newImage: return true
        case .existing: return hasSavedCustomPhoto
        case .cleared: return false
        }
    }

    private func requestClose() {
        guard !isBusy else { return }
        if isDirty {
            showDiscardAlert = true
        } else {
            dismiss()
        }
    }

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)

        VStack(spacing: 0) {
            // Top bar: [ < Back | "Avatar" | Done ]
            ZStack {
                HStack {
                    CircleIconButton(systemName: "chevron.left", accessibilityLabel: L10n.t("返回", "Back")) {
                        requestClose()
                    }
                    Spacer()
                    Button {
                        Task { await commitChanges() }
                    } label: {
                        Group {
                            if isSaving {
                                ProgressView().tint(p.accentText)
                            } else {
                                Text(L10n.t("完成", "Done"))
                                    .font(.system(size: 15, weight: .semibold))
                                    .foregroundStyle(isDirty ? p.accentText : p.accentText.opacity(0.75))
                            }
                        }
                        .padding(.horizontal, 20)
                        .frame(height: 38)
                        .background(isDirty ? p.accent : p.accent.opacity(0.30))
                        .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .disabled(!isDirty || isBusy)
                }

                Text(L10n.t("头像", "Avatar"))
                    .font(.system(size: 18, weight: .semibold))
                    .foregroundStyle(p.textPrimary)
            }
            .padding(.horizontal, RokBotPad.headerHorizontal)
            .padding(.vertical, RokBotPad.headerVertical)

            ScrollView {
                VStack(spacing: 22) {
                    // Centered RokBotSegmentedTabs: Bot | Generate | Upload
                    RokBotSegmentedTabs(
                        options: availableTabs.map { RokBotSegmentedTabOption(value: $0, label: tabLabel($0)) },
                        selection: $activeTab
                    )
                    .frame(maxWidth: 320)
                    .disabled(isBusy)
                    .padding(.top, 4)

                    // Centered 104pt Live Hero Preview Stage with animated crossfade
                    heroPreviewStage(palette: p)
                        .animation(.easeInOut(duration: 0.22), value: "\(draftStyle.rawValue)-\(draftShape.rawValue)-\(draftColorId)")

                    // Active Tab Pane
                    Group {
                        switch activeTab {
                        case .bot:
                            botOrganicPane(palette: p)
                        case .generate:
                            generatePane(palette: p)
                        case .upload:
                            uploadPane(palette: p)
                        }
                    }

                    // Group Reset Action below active pane
                    if agent.isGroup {
                        Button {
                            RokBotHaptics.tick()
                            draftImage = .cleared
                        } label: {
                            Text(L10n.t("恢复成员拼接头像", "Reset to members' avatars"))
                                .font(.system(size: 14, weight: .medium))
                                .foregroundStyle((hasAnyCustomImage && !isBusy) ? p.textPrimary : p.textMuted)
                        }
                        .buttonStyle(.plain)
                        .disabled(!hasAnyCustomImage || isBusy)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 32)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .background(p.bgSidebar.ignoresSafeArea())
        .photosPicker(isPresented: $showPhotoPicker, selection: $photoPickerItem, matching: .images)
        .onChange(of: photoPickerItem) { _, newItem in
            guard let newItem else { return }
            Task { await loadPickedPhoto(newItem) }
        }
        .sheet(isPresented: $showCameraPicker) {
            CameraCapturePicker(
                onPicked: { image in
                    showCameraPicker = false
                    pendingCropImage = image
                    showAdjustPhotoSheet = true
                },
                onCancel: {
                    showCameraPicker = false
                }
            )
            .ignoresSafeArea()
        }
        .sheet(isPresented: $showAdjustPhotoSheet) {
            AdjustPhotoSheet(
                title: L10n.t("调整头像", "Adjust Photo"),
                initialImage: pendingCropImage,
                onConfirm: { pngBase64, croppedImage in
                    draftImage = .newImage(pngBase64: pngBase64, preview: croppedImage)
                    uploadErrorMessage = nil
                    pendingCropImage = nil
                    showAdjustPhotoSheet = false
                },
                onCancel: {
                    pendingCropImage = nil
                    showAdjustPhotoSheet = false
                }
            )
        }
        .alert(L10n.t("放弃未保存的更改？", "Discard changes?"), isPresented: $showDiscardAlert) {
            Button(L10n.t("放弃", "Discard"), role: .destructive) { dismiss() }
            Button(L10n.t("继续编辑", "Keep editing"), role: .cancel) {}
        } message: {
            Text(L10n.t("你的头像修改尚未保存，离开后将不会生效。", "Your avatar changes haven't been saved yet."))
        }
    }

    private func tabLabel(_ tab: AvatarEditorTab) -> String {
        switch tab {
        case .bot: return L10n.t("形象", "Bot")
        case .generate: return L10n.t("生成", "Generate")
        case .upload: return L10n.t("上传", "Upload")
        }
    }

    // MARK: - 104pt Hero Preview Stage

    @ViewBuilder
    private func heroPreviewStage(palette p: RokBotPalette) -> some View {
        let stageSize: CGFloat = 104
        let clipShape = BotAvatarClipShape(kind: draftShape)

        ZStack {
            if isGenerating {
                Circle()
                    .fill(p.bgSurface2)
                    .frame(width: stageSize, height: stageSize)
                ProgressView()
                    .tint(p.textPrimary)
            } else {
                switch draftImage {
                case .newImage(_, let preview):
                    if agent.isGroup {
                        Image(uiImage: preview)
                            .resizable()
                            .scaledToFill()
                            .frame(width: stageSize, height: stageSize)
                            .clipShape(Circle())
                    } else {
                        Image(uiImage: preview)
                            .resizable()
                            .scaledToFill()
                            .frame(width: stageSize, height: stageSize)
                            .clipShape(clipShape)
                    }

                case .existing:
                    if hasSavedCustomPhoto {
                        AgentAvatarView(
                            agent: agent,
                            members: session.home.memberAvatars(for: agent),
                            size: stageSize,
                            styleOverride: draftStyle,
                            globalStyle: session.globalAvatarStyle,
                            http: session.http
                        )
                    } else if agent.isGroup {
                        GroupLivingMosaicView(
                            members: session.home.memberAvatars(for: agent),
                            globalStyle: session.globalAvatarStyle,
                            size: stageSize
                        )
                    } else {
                        RokBotLivingAvatar(
                            style: draftStyle,
                            seed: agent.id,
                            name: agent.name,
                            shape: draftShape.rawValue,
                            accentHex: draftAccentHex,
                            size: stageSize,
                            isActive: true
                        )
                        .id("live-\(draftStyle.rawValue)-\(draftShape.rawValue)-\(draftColorId)")
                        .transition(.opacity)
                    }

                case .cleared:
                    if agent.isGroup {
                        GroupLivingMosaicView(
                            members: session.home.memberAvatars(for: agent),
                            globalStyle: session.globalAvatarStyle,
                            size: stageSize
                        )
                    } else {
                        RokBotLivingAvatar(
                            style: draftStyle,
                            seed: agent.id,
                            name: agent.name,
                            shape: draftShape.rawValue,
                            accentHex: draftAccentHex,
                            size: stageSize,
                            isActive: true
                        )
                        .id("cleared-\(draftStyle.rawValue)-\(draftShape.rawValue)-\(draftColorId)")
                        .transition(.opacity)
                    }
                }
            }
        }
        .frame(width: stageSize, height: stageSize)
    }

    // MARK: - Bot Tab (5 Living Styles + 14 Shapes 4+5+5 + 12 Swatches 2x6 + Reset)

    private func botOrganicPane(palette p: RokBotPalette) -> some View {
        RokBotCardGroup {
            VStack(spacing: 16) {
                // 5 Living Styles Horizontal Strip (`orb` #1 official default!)
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(RokBotAvatarStyles.all) { st in
                            let selected = st == draftStyle
                            Button {
                                RokBotHaptics.tick()
                                withAnimation(.easeInOut(duration: 0.22)) {
                                    draftStyle = st
                                    draftImage = .cleared
                                }
                            } label: {
                                HStack(spacing: 6) {
                                    RokBotLivingAvatar(
                                        style: st,
                                        seed: "chip-\(st.rawValue)",
                                        name: st.nameEn,
                                        shape: draftShape.rawValue,
                                        accentHex: draftAccentHex,
                                        size: 22,
                                        isActive: selected
                                    )
                                    Text(L10n.isChinese ? st.nameZh : st.nameEn)
                                        .font(.system(size: 12.5, weight: selected ? .semibold : .regular))
                                        .foregroundStyle(selected ? p.textPrimary : p.textSecondary)
                                }
                                .padding(.leading, 6)
                                .padding(.trailing, 11)
                                .padding(.vertical, 5)
                                .background(selected ? p.bgSurface2 : Color.clear)
                                .clipShape(Capsule())
                                .overlay(
                                    Capsule().stroke(
                                        selected ? p.textPrimary.opacity(0.45) : p.border,
                                        lineWidth: selected ? 1.5 : 1
                                    )
                                )
                            }
                            .buttonStyle(.plain)
                            .disabled(isBusy)
                        }
                    }
                    .padding(.horizontal, 14)
                }

                // 14 Canonical Organic Shapes in 4 + 5 + 5 centered grid
                VStack(spacing: 10) {
                    ForEach(Array(Self.shapeRows.enumerated()), id: \.offset) { _, row in
                        HStack(spacing: 12) {
                            ForEach(row) { shapeKind in
                                let selected = draftShape == shapeKind
                                Button {
                                    RokBotHaptics.tick()
                                    withAnimation(.easeInOut(duration: 0.22)) {
                                        draftShape = shapeKind
                                        draftImage = .cleared
                                    }
                                } label: {
                                    RokBotLivingAvatar(
                                        style: draftStyle,
                                        seed: "shape-\(shapeKind.rawValue)",
                                        name: shapeKind.label,
                                        shape: shapeKind.rawValue,
                                        accentHex: draftAccentHex,
                                        size: 38,
                                        isActive: false
                                    )
                                    .frame(width: 50, height: 50)
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 16, style: .continuous)
                                            .stroke(selected ? p.textMuted.opacity(0.65) : Color.clear, lineWidth: 2)
                                    )
                                }
                                .buttonStyle(.plain)
                                .disabled(isBusy)
                                .accessibilityLabel(shapeKind.label)
                            }
                        }
                        .frame(maxWidth: .infinity)
                    }
                }
                .padding(.horizontal, 12)

                // 12 Canonical Color Swatches in 2 x 6 grid
                VStack(spacing: 10) {
                    ForEach(Array(Self.colorRows.enumerated()), id: \.offset) { _, row in
                        HStack {
                            ForEach(Array(row.enumerated()), id: \.element.id) { idx, swatch in
                                if idx > 0 { Spacer(minLength: 0) }
                                colorSwatchButton(swatch: swatch, palette: p)
                            }
                        }
                    }
                }
                .padding(.horizontal, 14)

                // Hairline divider + Reset to default
                VStack(spacing: 0) {
                    Rectangle()
                        .fill(p.border)
                        .frame(height: RokBotSize.divider)
                        .padding(.horizontal, 16)

                    Button {
                        RokBotHaptics.tick()
                        draftStyle = BotAvatarStyle.defaultStyle
                        draftShape = .blob
                        draftColorId = "blue"
                        draftImage = .cleared
                    } label: {
                        HStack {
                            Text(L10n.t("恢复默认", "Reset to default"))
                                .font(.system(size: 16))
                                .foregroundStyle(p.textPrimary)
                            Spacer()
                        }
                        .padding(.horizontal, 18)
                        .frame(minHeight: 50)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .disabled(isBusy || isAlreadyDefaultBot)
                    .opacity((!isBusy && !isAlreadyDefaultBot) ? 1.0 : 0.38)
                }
            }
            .padding(.top, 14)
            .padding(.bottom, 4)
        }
    }

    private func colorSwatchButton(swatch: AvatarColorSwatch, palette p: RokBotPalette) -> some View {
        let selected = draftColorId == swatch.id
        let fill = scheme == .dark ? swatch.darkColor : swatch.color
        let isLightFill = (swatch.id == "yellow") || (swatch.id == "black" && scheme == .dark)
        let checkTint: Color = isLightFill ? .black : .white

        return Button {
            RokBotHaptics.tick()
            withAnimation(.easeInOut(duration: 0.22)) {
                draftColorId = swatch.id
                draftImage = .cleared
            }
        } label: {
            ZStack {
                if selected {
                    Circle()
                        .stroke(p.textMuted.opacity(0.72), lineWidth: 2)
                        .frame(width: 38, height: 38)
                }
                Circle()
                    .fill(fill)
                    .frame(width: 28, height: 28)
                    .overlay(
                        Circle().stroke(
                            (swatch.id == "black" && scheme == .dark) ? p.border : Color.clear,
                            lineWidth: 1
                        )
                    )
                if selected {
                    Image(systemName: "checkmark")
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(checkTint)
                }
            }
            .frame(width: 44, height: 44)
            .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .disabled(isBusy)
        .accessibilityLabel(L10n.isChinese ? swatch.labelZh : swatch.labelEn)
    }

    // MARK: - Generate Tab

    private func generatePane(palette p: RokBotPalette) -> some View {
        let cleanPrompt = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        let canGenerate = !cleanPrompt.isEmpty && !isGenerating && !isSaving
        let useSecondaryStyle = hasGeneratedOnce && !isGenerating

        return VStack(alignment: .leading, spacing: 12) {
            ZStack(alignment: .topLeading) {
                RoundedRectangle(cornerRadius: 20, style: .continuous)
                    .fill(p.bgSurface2)
                if prompt.isEmpty {
                    Text(L10n.t("描述你想要的头像…", "Describe your avatar…"))
                        .font(.system(size: 15))
                        .foregroundStyle(p.textMuted)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 14)
                        .allowsHitTesting(false)
                }
                TextEditor(text: Binding(
                    get: { prompt },
                    set: {
                        prompt = String($0.prefix(500))
                        if generateError != nil { generateError = nil }
                    }
                ))
                .font(.system(size: 15))
                .foregroundStyle(p.textPrimary)
                .scrollContentBackground(.hidden)
                .disabled(isBusy)
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
            }
            .frame(minHeight: 112, maxHeight: 150)

            // 4 Quick Preset Chips
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(Self.generatePresets, id: \.label) { preset in
                        let active = cleanPrompt == preset.prompt
                        Button {
                            RokBotHaptics.tick()
                            prompt = preset.prompt
                            generateError = nil
                        } label: {
                            Text(preset.label)
                                .font(.system(size: 13, weight: active ? .semibold : .regular))
                                .foregroundStyle(active ? p.accentText : p.textPrimary)
                                .padding(.horizontal, 13)
                                .padding(.vertical, 7)
                                .background(active ? p.accent : p.bgCard)
                                .clipShape(Capsule())
                                .overlay(Capsule().stroke(active ? p.accent : p.border, lineWidth: 1))
                        }
                        .buttonStyle(.plain)
                        .disabled(isBusy)
                    }
                }
            }

            if let generateError {
                Text(generateError)
                    .font(.system(size: 13))
                    .foregroundStyle(p.danger)
                    .padding(.horizontal, 4)
            }

            // Full-width Generate / Try again button
            Button {
                Task { await runAiGeneration() }
            } label: {
                HStack(spacing: 8) {
                    if isGenerating {
                        ProgressView().tint(p.textMuted)
                        Text(L10n.t("生成中…", "Generating…"))
                            .font(.system(size: 16, weight: .medium))
                            .foregroundStyle(p.textMuted)
                    } else {
                        Text(hasGeneratedOnce ? L10n.t("换一张", "Try again") : L10n.t("生成", "Generate"))
                            .font(.system(size: 16, weight: .medium))
                            .foregroundStyle(
                                canGenerate
                                    ? (useSecondaryStyle ? p.textPrimary : p.accentText)
                                    : p.textMuted
                            )
                    }
                }
                .frame(maxWidth: .infinity)
                .frame(height: 50)
                .background(
                    canGenerate
                        ? (useSecondaryStyle ? p.bgSurface2 : p.accent)
                        : p.bgSurface2
                )
                .clipShape(Capsule())
            }
            .buttonStyle(.plain)
            .disabled(!canGenerate)
        }
    }

    // MARK: - Upload Tab

    private func uploadPane(palette p: RokBotPalette) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            RokBotCardGroup {
                Button {
                    RokBotHaptics.lightClick()
                    uploadErrorMessage = nil
                    showPhotoPicker = true
                } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "photo")
                            .font(.system(size: 17))
                            .foregroundStyle(p.textPrimary)
                            .frame(width: 24)
                        Text(L10n.t("从相册选择", "Choose from Photos"))
                            .font(.system(size: RokBotType.navRowSize))
                            .foregroundStyle(p.textPrimary)
                        Spacer()
                        ChevronGlyph()
                    }
                    .padding(.horizontal, 16)
                    .frame(minHeight: RokBotSize.rowMin)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(isBusy)

                RokBotDivider()

                Button {
                    RokBotHaptics.lightClick()
                    uploadErrorMessage = nil
                    if UIImagePickerController.isSourceTypeAvailable(.camera) {
                        showCameraPicker = true
                    } else {
                        RokBotHaptics.reject()
                        uploadErrorMessage = L10n.t("此设备没有可用相机（请在真机上拍照或从相册选择）", "No camera available on this device. Choose from Photos instead.")
                        session.showToast(L10n.t("此设备没有可用相机", "No camera available on this device"))
                    }
                } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "camera")
                            .font(.system(size: 17))
                            .foregroundStyle(p.textPrimary)
                            .frame(width: 24)
                        Text(L10n.t("拍照", "Take photo"))
                            .font(.system(size: RokBotType.navRowSize))
                            .foregroundStyle(p.textPrimary)
                        Spacer()
                        ChevronGlyph()
                    }
                    .padding(.horizontal, 16)
                    .frame(minHeight: RokBotSize.rowMin)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(isBusy)
            }

            if let uploadErrorMessage {
                Text(uploadErrorMessage)
                    .font(.system(size: 13))
                    .foregroundStyle(p.danger)
                    .padding(.horizontal, 8)
            }

            Text(L10n.t("支持最大 25 MB 的图片，选择后可裁剪调整。", "Images up to 25 MB. You can crop it next."))
                .font(.system(size: 13))
                .foregroundStyle(p.textMuted)
                .padding(.horizontal, 8)
        }
    }

    // MARK: - Actions

    private func loadPickedPhoto(_ item: PhotosPickerItem) async {
        defer { photoPickerItem = nil }
        uploadErrorMessage = nil
        guard let data = try? await item.loadTransferable(type: Data.self) else {
            RokBotHaptics.reject()
            uploadErrorMessage = L10n.t("无法打开此图片，请重新选择", "Couldn't open this photo. Choose another.")
            return
        }
        if data.count > AvatarCropMath.maxSourceBytes {
            RokBotHaptics.reject()
            uploadErrorMessage = L10n.t("请选择小于 25 MB 的图片", "Choose a photo under 25 MB.")
            return
        }
        guard let img = UIImage(data: data) else {
            RokBotHaptics.reject()
            uploadErrorMessage = L10n.t("无法解析此图片，请重新选择", "Couldn't open this photo. Choose another.")
            return
        }
        pendingCropImage = img
        showAdjustPhotoSheet = true
    }

    private func runAiGeneration() async {
        let cleanPrompt = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanPrompt.isEmpty, !isGenerating, !isSaving else { return }
        isGenerating = true
        generateError = nil
        defer { isGenerating = false }

        do {
            let resp = try await vm.generateAvatarDetailed(prompt: cleanPrompt)
            if let raw = resp.resolvedImageBase64, !raw.isEmpty {
                let b64 = raw.firstIndex(of: ",").map { String(raw[raw.index(after: $0)...]) } ?? raw
                guard let data = Data(base64Encoded: b64), let rawImg = UIImage(data: data) else {
                    RokBotHaptics.reject()
                    generateError = L10n.t("生成的图像数据无法解析，请重试。", "Generated image could not be decoded. Try again.")
                    return
                }
                // Center-crop to 256x256 square PNG matching Android 1:1
                let rendered = AdjustPhotoSheet.renderSquareAvatarPNG(
                    source: rawImg,
                    zoom: 1.0,
                    offset: .zero,
                    viewportSize: 272,
                    outputSize: AvatarCropMath.outputSizePx
                )
                switch rendered {
                case .success(let (normB64, squareImg)):
                    RokBotHaptics.confirm()
                    hasGeneratedOnce = true
                    generateError = nil
                    draftImage = .newImage(pngBase64: normB64, preview: squareImg)
                case .failure:
                    RokBotHaptics.confirm()
                    hasGeneratedOnce = true
                    generateError = nil
                    draftImage = .newImage(pngBase64: b64, preview: rawImg)
                }
            } else {
                RokBotHaptics.reject()
                generateError = Self.classifyResponseError(resp)
            }
        } catch {
            RokBotHaptics.reject()
            generateError = Self.classifyThrowableError(error)
        }
    }

    private func commitChanges() async {
        guard isDirty, !isBusy else { return }
        isSaving = true
        defer { isSaving = false }

        do {
            switch draftImage {
            case .newImage(let pngBase64, _):
                await AvatarImageCache.shared.clear(for: agent.id)
                try await vm.uploadAvatar(pngBase64: pngBase64)
                if appearanceChanged {
                    try await vm.saveAppearance(
                        avatarStyle: draftStyle,
                        avatarShape: draftShape.rawValue,
                        avatarColor: draftColorId
                    )
                }
            case .cleared:
                if hasSavedCustomPhoto {
                    await AvatarImageCache.shared.clear(for: agent.id)
                    try await vm.clearAvatar()
                }
                if !agent.isGroup {
                    try await vm.saveAppearance(
                        avatarStyle: draftStyle,
                        avatarShape: draftShape.rawValue,
                        avatarColor: draftColorId
                    )
                }
            case .existing:
                if appearanceChanged {
                    try await vm.saveAppearance(
                        avatarStyle: draftStyle,
                        avatarShape: draftShape.rawValue,
                        avatarColor: draftColorId
                    )
                }
            }
            RokBotHaptics.confirm()
            dismiss()
        } catch {
            RokBotHaptics.reject()
            session.showToast(L10n.t("头像保存失败：\(error.localizedDescription)", "Couldn't save avatar: \(error.localizedDescription)"))
        }
    }

    private static func classifyResponseError(_ resp: AvatarGenerateResponse) -> String {
        let parsed = resp.parsedError
        let verbatim = resp.errorMessage?.trimmingCharacters(in: .whitespacesAndNewlines)
        let nonEmptyVerbatim = (verbatim?.isEmpty == false) ? verbatim : nil
        let statusCode = parsed?.providerStatusCode
        let code = (parsed?.code ?? "").lowercased()

        if resp.isModelRestricted || code.contains("not-configured") || code.contains("not_configured") {
            return nonEmptyVerbatim ?? L10n.t(
                "尚未配置图片生成模型，请在 Host 管理后台的媒体服务中设置默认生图模型。",
                "Image generation is not configured. Set a default image model under Media services in the Host admin."
            )
        }
        if resp.isContentSafetyBlocked || code.contains("safety") || code.contains("policy") {
            return L10n.t(
                "图片服务根据内容安全策略拒绝了此描述，请换一种表达再试。",
                "The image provider declined this description under its content policy. Try describing the look in your own words."
            )
        }
        if statusCode == 429 || statusCode == 503 || code.contains("busy") || code.contains("unavailable") {
            return L10n.t(
                "图片生成服务暂时繁忙，请稍后再试。",
                "The image provider isn't available right now. Try again in a moment."
            )
        }
        if statusCode == 400 || code.contains("rejected") {
            return nonEmptyVerbatim ?? L10n.t(
                "图片服务未能接受此描述，请调整描述后重试。",
                "The image provider rejected this description. Try rewording it."
            )
        }
        return nonEmptyVerbatim ?? L10n.t("头像生成失败，请重试。", "Couldn't generate an avatar. Try again.")
    }

    private static func classifyThrowableError(_ err: Error) -> String {
        if let urlErr = err as? URLError, urlErr.code == .timedOut {
            return L10n.t("头像生成超时，请稍后再试。", "Avatar generation timed out. Try again later.")
        }
        if let rokErr = err as? RokBotError, let code = rokErr.statusCode {
            if code == 429 || code == 503 {
                return L10n.t("图片生成服务暂时繁忙，请稍后再试。", "The image provider isn't available right now. Try again in a moment.")
            }
            if code == 504 {
                return L10n.t("头像生成超时，请稍后再试。", "Avatar generation timed out. Try again later.")
            }
        }
        let msg = err.localizedDescription.trimmingCharacters(in: .whitespacesAndNewlines)
        return msg.isEmpty ? L10n.t("头像生成失败，请重试。", "Couldn't generate an avatar. Try again.") : msg
    }
}

