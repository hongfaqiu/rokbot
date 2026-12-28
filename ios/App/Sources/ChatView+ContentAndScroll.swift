import AVFoundation
import AVKit
import ImageIO
import Photos
import PhotosUI
import QuickLook
import RokBotCore
import SwiftUI
import UIKit
import UniformTypeIdentifiers


// MARK: - Thin ChatContentView Shell (tiny value-type footprint)

struct ChatContentView: View {
    let agentId: String
    @Bindable var session: AppSessionViewModel
    @State private var controller: ChatScreenController
    @Environment(\.colorScheme) private var scheme

    init(agentId: String, session: AppSessionViewModel, onBack: @escaping () -> Void, onOpenDetail: @escaping (String) -> Void) {
        self.agentId = agentId
        self.session = session
        _controller = State(initialValue: ChatScreenController(agentId: agentId, session: session, onBack: onBack, onOpenDetail: onOpenDetail))
    }

    var body: some View {
        let _ = session.language
        let p = RokBotPalette.forScheme(scheme)
        VStack(spacing: 0) {
            if controller.vm.isMultiSelectMode {
                ChatMultiSelectHeaderView(controller: controller)
            }
            ZStack(alignment: .top) {
                ZStack(alignment: .bottom) {
                    ChatTranscriptScrollView(controller: controller)
                    ChatBottomDockHostView(controller: controller)
                    ChatFloatingOverlaysHostView(controller: controller)
                    ChatJumpToBottomHostView(controller: controller)
                    ChatProgressPopoversHostView(controller: controller)
                }
                ChatTopBarHostView(controller: controller)
            }
        }
        .background(p.bgPaper.ignoresSafeArea())
        .background {
            ZStack {
                ChatSafeAreaReaderView(ui: controller.ui)
                ChatLifecycleHostView(controller: controller)
                ChatActivityLifecycleHostView(controller: controller)
                ChatPrimaryPresentationsHostView(controller: controller, presentations: controller.presentations)
                ChatSecondaryPresentationsHostView(controller: controller, presentations: controller.presentations)
                ChatDialogsHostView(controller: controller, presentations: controller.presentations)
            }
        }
        .overlay {
            ChatMessageOverlayHostView(controller: controller)
        }
        .navigationBarBackButtonHidden(true)
        .enableInteractivePopGesture(enabled: controller.isInteractivePopEnabled)
    }
}

// MARK: - Sibling Lifecycle, Presentation & Dialog Hosts

struct ChatSafeAreaReaderView: View {
    let ui: ChatUIState

    var body: some View {
        GeometryReader { geo in
            Color.clear
                .onAppear { ui.bottomSafeInset = geo.safeAreaInsets.bottom }
                .onChange(of: geo.safeAreaInsets.bottom) { _, next in ui.bottomSafeInset = next }
        }
    }
}

struct ChatLifecycleHostView: View {
    let controller: ChatScreenController
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        let ui = controller.ui
        let vm = controller.vm
        let session = controller.session
        Color.clear
            .onAppear {
                ui.pasteboardHasImages = UIPasteboard.general.hasImages
                vm.streamingRepliesEnabled = session.streamingReplies
                if session.pendingChatSearchAgentId == controller.agentId {
                    session.pendingChatSearchAgentId = nil
                    ui.showFindBar = true
                }
            }
            .onReceive(NotificationCenter.default.publisher(for: UIPasteboard.changedNotification)) { _ in
                ui.pasteboardHasImages = UIPasteboard.general.hasImages
            }
            .onReceive(NotificationCenter.default.publisher(for: UIApplication.willEnterForegroundNotification)) { _ in
                ui.pasteboardHasImages = UIPasteboard.general.hasImages
            }
            .onReceive(NotificationCenter.default.publisher(for: .rokbotOpenCanvasLink)) { note in
                if let cid = note.object as? String, !cid.isEmpty {
                    controller.presentations.tappedCanvasRef = CanvasLinkExtractor.CanvasRef(
                        id: "id:\(cid)",
                        canvasId: cid,
                        publicToken: nil,
                        title: "Canvas",
                        inlineHTML: nil
                    )
                }
            }
            .task(id: controller.agentId) {
                let client = session.http
                InlineLinkFaviconStore.shared.hostFaviconFetcher = { url in
                    try? await client.getLinkPreview(url: url, cacheOnly: false).preview?.faviconDataUrl
                }
                await controller.runAgentAppearTask()
            }
            .task(id: "\(ui.showFindBar)|\(ui.findQuery)") {
                await controller.runFindQueryTask()
            }
            .task(id: vm.isSuggestionsLoading && ui.composerFocused && !controller.isAgentActiveRunning && !vm.entries.isEmpty) {
                let loading = vm.isSuggestionsLoading && ui.composerFocused && !controller.isAgentActiveRunning && !vm.entries.isEmpty
                if loading {
                    try? await Task.sleep(nanoseconds: 140_000_000)
                    guard !Task.isCancelled else { return }
                    ui.showSuggestionSkeletons = true
                } else {
                    ui.showSuggestionSkeletons = false
                }
            }
            .onChange(of: session.streamingReplies) { _, enabled in
                controller.vm.streamingRepliesEnabled = enabled
            }
            .onChange(of: session.pendingChatSearchAgentId) { _, targetId in
                if targetId == controller.agentId {
                    session.pendingChatSearchAgentId = nil
                    ui.showFindBar = true
                }
            }
            .onChange(of: scenePhase) { oldPhase, newPhase in
                if oldPhase != .active && newPhase == .active {
                    Task { await controller.vm.refreshTailOnResume() }
                }
            }
            .onDisappear {
                controller.handleDisappear()
            }
    }
}

struct ChatActivityLifecycleHostView: View {
    let controller: ChatScreenController

    var body: some View {
        let ui = controller.ui
        let vm = controller.vm
        let prog = controller.resolvedActiveProgress
        Color.clear
            .onChange(of: controller.isAgentActiveRunning) { wasRunning, nowRunning in
                controller.recomputeActivityPacing()
                ui.headerFinishedTask?.cancel()
                if nowRunning {
                    ui.headerFinishedHold = false
                } else if wasRunning {
                    ui.suppressSuggestionsUntilRefocus = false
                    if !vm.tailUserMessageFailed {
                        ui.headerFinishedHold = true
                        ui.headerFinishedTask = Task {
                            try? await Task.sleep(nanoseconds: 8_000_000_000)
                            guard !Task.isCancelled else { return }
                            ui.headerFinishedHold = false
                        }
                    }
                }
            }
            .onChange(of: vm.visibleEntries.count) { _, _ in
                if !ui.settledTracker.hasSeeded && !vm.isLoadingInitial {
                    ui.settledTracker.ids = Set(vm.visibleEntries.map(\.id))
                    ui.settledTracker.hasSeeded = true
                } else if vm.isLoadingOlder {
                    ui.settledTracker.ids.formUnion(vm.visibleEntries.map(\.id))
                }
            }
            .onChange(of: vm.isLoadingInitial) { _, loading in
                if !loading && !ui.settledTracker.hasSeeded {
                    ui.settledTracker.ids = Set(vm.visibleEntries.map(\.id))
                    ui.settledTracker.hasSeeded = true
                }
            }
            .onChange(of: vm.isLoadingOlder) { wasLoading, nowLoading in
                if wasLoading && !nowLoading {
                    ui.settledTracker.ids.formUnion(vm.visibleEntries.map(\.id))
                }
            }
            .onChange(of: vm.activeToolName) { _, _ in
                controller.recomputeActivityPacing()
            }
            .onChange(of: vm.isThinkingActive) { _, _ in
                controller.recomputeActivityPacing()
            }
            .onChange(of: vm.isStreamingAssistantText) { _, _ in
                controller.recomputeActivityPacing()
            }
            .onChange(of: prog?.runningWorkers) { _, _ in
                controller.recomputeActivityPacing()
            }
            .onChange(of: prog?.runningJobs) { _, _ in
                controller.recomputeActivityPacing()
            }
            .onChange(of: controller.agent?.activeProgress) { _, nextProgress in
                vm.syncActiveProgressFromAgent(nextProgress)
                controller.recomputeActivityPacing()
            }
            .onChange(of: ui.composerFocused) { _, focused in
                ui.suppressSuggestionsUntilRefocus = false
                if focused {
                    let isDraftEmpty = vm.composerText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                    if isDraftEmpty, !controller.isAgentActiveRunning, !vm.isSuggestionsDismissed, ui.suggestionSettings.enabled {
                        let needsAI = ui.suggestionSettings.aiEnabled && !vm.entries.isEmpty && !vm.hasDisplayableAISuggestions
                        if vm.suggestions.isEmpty || needsAI {
                            Task { await vm.loadSuggestionsIfNeeded(force: false) }
                        }
                    }
                }
            }
            .onChange(of: controller.lastEntryId) { _, _ in
                ui.suppressSuggestionsUntilRefocus = false
            }
            .onChange(of: vm.quote?.entryId) { _, _ in
                ui.suppressSuggestionsUntilRefocus = false
                if !controller.isAgentActiveRunning {
                    Task { await vm.loadSuggestionsIfNeeded(force: false, isPrefetch: !ui.composerFocused) }
                }
            }
            .onChange(of: vm.composerText) { _, next in
                if ui.dismissedMatchDraft != nil && next != ui.dismissedMatchDraft {
                    ui.dismissedMatchDraft = nil
                }
            }
            .onChange(of: ui.editingEntryId) { _, nextId in
                vm.isEditingMessage = (nextId != nil)
            }
    }
}

struct ChatPrimaryPresentationsHostView: View {
    let controller: ChatScreenController
    @Bindable var presentations: ChatPresentationState

    var body: some View {
        let vm = controller.vm
        let session = controller.session
        Color.clear
            .photosPicker(
                isPresented: $presentations.showPhotosPicker,
                selection: $presentations.selectedPhotoItems,
                maxSelectionCount: 6,
                matching: .any(of: [.images, .videos])
            )
            .onChange(of: presentations.selectedPhotoItems) { _, items in
                controller.handleSelectedPhotoItems(items)
            }
            .fileImporter(
                isPresented: $presentations.showFileImporter,
                allowedContentTypes: [.item],
                allowsMultipleSelection: true
            ) { result in
                controller.handleFileImporterResult(result)
            }
            .sheet(item: $presentations.exchangePeerAgentId) { peer in
                AgentExchangeSheet(
                    agentId: controller.agentId,
                    peerAgentId: peer.id,
                    session: session,
                    onOpenPeerChat: { targetId in
                        presentations.exchangePeerAgentId = nil
                        session.activeChatAgentId = targetId
                    }
                )
            }
            .sheet(item: $presentations.tappedCanvasRef) { canvasRef in
                CanvasInteractiveSheet(
                    title: canvasRef.title,
                    initialHTML: canvasRef.inlineHTML,
                    ref: canvasRef,
                    http: session.http
                )
            }
            .sheet(item: $presentations.previewQueuedAttachment) { att in
                QueuedAttachmentPreviewSheet(att: att)
            }
            .sheet(isPresented: $presentations.showContextSheet) {
                ContextInspectorSheet(agentId: controller.agentId, session: session)
            }
            .sheet(item: $presentations.activeVoiceReceipt) { receipt in
                VoiceCallTranscriptSheet(
                    agentId: controller.agentId,
                    agentName: controller.agent?.name ?? controller.agentId,
                    receipt: receipt,
                    session: session,
                    voiceId: vm.voiceCall.selectedVoiceId,
                    speed: vm.voiceCall.selectedSpeed
                )
                .presentationDetents([.medium, .large])
                .presentationCornerRadius(RokBotRadius.sheet)
            }
            .fullScreenCover(isPresented: $presentations.showCameraPicker) {
                CameraCapturePicker(
                    onPicked: { img in
                        presentations.showCameraPicker = false
                        if let jpeg = img.jpegData(compressionQuality: 0.88) {
                            let name = "camera-\(UUID().uuidString.prefix(6)).jpg"
                            vm.addAttachment(data: jpeg, filename: name, mimeType: "image/jpeg")
                        }
                    },
                    onCancel: {
                        presentations.showCameraPicker = false
                    }
                )
                .ignoresSafeArea()
            }
    }
}

struct ChatSecondaryPresentationsHostView: View {
    let controller: ChatScreenController
    @Bindable var presentations: ChatPresentationState

    var body: some View {
        let vm = controller.vm
        let session = controller.session
        Color.clear
            .fullScreenCover(item: $presentations.vncPayload) { payload in
                VNCWebViewSheet(
                    title: controller.agent?.name ?? L10n.t("Bot 电脑", "Bot computer"),
                    payload: payload,
                    http: session.http,
                    availableBots: session.home.agents.filter { !$0.isGroup && !$0.isHiddenFromSidebar },
                    onHandBack: { targetAgentId in
                        Task {
                            try? await session.http.handBackForeverBox(id: targetAgentId)
                            session.showToast(L10n.t("已交还控制权", "Control handed back"))
                        }
                    }
                )
            }
            .sheet(isPresented: Binding(get: { presentations.selectTextContent != nil }, set: { if !$0 { presentations.selectTextContent = nil } })) {
                if let txt = presentations.selectTextContent {
                    SelectMessageTextSheet(text: txt)
                }
            }
            .sheet(item: $presentations.fullScreenReaderEntry) { readerEntry in
                FullScreenMessageReaderSheet(
                    entry: readerEntry,
                    knownBots: session.home.agents.filter { !$0.isHiddenFromSidebar },
                    onTapBot: { bot in
                        presentations.fullScreenReaderEntry = nil
                        session.activeChatAgentId = bot.id
                    },
                    onOpenDeepLink: { url in
                        presentations.fullScreenReaderEntry = nil
                        session.handleMarkdownDeepLink(url)
                    },
                    onReadAloud: {
                        Task { await vm.readAloud(readerEntry.content ?? "") }
                    }
                )
            }
            .sheet(item: $presentations.activeApprovalDetail) { apr in
                ApprovalDetailSheet(approval: apr)
                    .presentationDetents([.medium, .large])
                    .presentationCornerRadius(RokBotRadius.sheet)
            }
            .sheet(isPresented: $presentations.showMultiSelectForwardSheet) {
                MultiSelectForwardTargetSheet(
                    agents: session.home.agents.filter { !$0.isHiddenFromSidebar && $0.id != controller.agentId },
                    globalStyle: session.globalAvatarStyle,
                    http: session.http,
                    memberAvatars: { session.home.memberAvatars(for: $0) }
                ) { target in
                    presentations.showMultiSelectForwardSheet = false
                    Task {
                        await vm.forwardSelectedMessages(to: target)
                        RokBotHaptics.confirm()
                    }
                }
                .presentationDetents([.medium, .large])
                .presentationCornerRadius(RokBotRadius.sheet)
            }
            .fullScreenCover(item: $presentations.lightboxSession) { lbSession in
                ZoomableLightboxView(
                    items: lbSession.items,
                    initialIndex: lbSession.initialIndex,
                    sourceAgentId: controller.agentId,
                    agents: session.home.agents.filter { !$0.isHiddenFromSidebar },
                    globalStyle: session.globalAvatarStyle,
                    http: session.http,
                    memberAvatars: { session.home.memberAvatars(for: $0) },
                    onSaveStatus: { saved in
                        session.showToast(
                            saved
                                ? L10n.t("已保存到相册", "Saved to Photos")
                                : L10n.t("保存失败，请检查相册权限", "Failed to save to Photos")
                        )
                    },
                    onSaveMessage: { message in
                        session.showToast(message)
                    },
                    onForwardImage: { targetAgent, item, image in
                        Task {
                            await controller.forwardLightboxImage(image: image, item: item, to: targetAgent)
                        }
                    },
                    onSendReply: { item, replyText in
                        presentations.lightboxSession = nil
                        if let targetEntry = vm.entry(withId: item.entryId) {
                            vm.quoteEntry(targetEntry)
                            vm.composerText = replyText
                        } else {
                            vm.composerText = "[\(item.displayName)] \(replyText)"
                        }
                        controller.sendAndScrollToBottom()
                    },
                    onStartVoiceCall: controller.agent?.isGroup != true ? {
                        presentations.lightboxSession = nil
                        session.startVoiceCall(agentId: controller.agentId)
                    } : nil,
                    onDismiss: { presentations.lightboxSession = nil }
                )
                .presentationBackground(.clear)
            }
    }
}

struct ChatDialogsHostView: View {
    let controller: ChatScreenController
    @Bindable var presentations: ChatPresentationState

    var body: some View {
        let vm = controller.vm
        Color.clear
            .alert(L10n.t("需要麦克风权限", "Microphone Access Required"), isPresented: $presentations.showMicDeniedAlert) {
                Button(L10n.t("打开设置", "Open Settings")) {
                    if let url = URL(string: UIApplication.openSettingsURLString) {
                        UIApplication.shared.open(url)
                    }
                }
                Button(L10n.t("取消", "Cancel"), role: .cancel) {}
            } message: {
                Text(L10n.t("请在 iOS 设置中允许 RokBot 使用麦克风以进行语音输入。", "Please allow microphone access in iOS Settings to use voice dictation."))
            }
            .confirmationDialog(
                presentations.memberQuickMenuAgent?.name ?? "Bot",
                isPresented: Binding(get: { presentations.memberQuickMenuAgent != nil }, set: { if !$0 { presentations.memberQuickMenuAgent = nil } }),
                titleVisibility: .visible
            ) {
                if let member = presentations.memberQuickMenuAgent {
                    Button(L10n.t("@提及 \(member.name)", "@Mention \(member.name)")) {
                        let token = "@\(member.name) "
                        if !vm.composerText.contains(token) {
                            vm.composerText = vm.composerText.isEmpty ? token : "\(vm.composerText) \(token)"
                        }
                        presentations.memberQuickMenuAgent = nil
                        controller.ui.composerFocused = true
                    }
                    Button(L10n.t("打开单聊", "Open 1:1 Chat")) {
                        let id = member.id
                        presentations.memberQuickMenuAgent = nil
                        controller.session.openAgent(id)
                    }
                    Button(L10n.t("查看 Bot 详情", "Bot Details")) {
                        let id = member.id
                        presentations.memberQuickMenuAgent = nil
                        controller.onOpenDetail(id)
                    }
                    Button(L10n.t("取消", "Cancel"), role: .cancel) {
                        presentations.memberQuickMenuAgent = nil
                    }
                }
            }
            .confirmationDialog(
                L10n.t("开始新对话？", "Start fresh conversation?"),
                isPresented: $presentations.showStartFreshConfirm,
                titleVisibility: .visible
            ) {
                Button(L10n.t("开始新对话", "Start fresh"), role: .destructive) {
                    Task { await vm.startFreshConversation() }
                }
                Button(L10n.t("取消", "Cancel"), role: .cancel) {}
            }
            .confirmationDialog(
                L10n.t("删除 \(vm.selectedIds.count) 条消息？仅从本会话记录中移除，Bot 的记忆不受影响。",
                       "Delete \(vm.selectedIds.count) messages? They are removed from this conversation history only."),
                isPresented: $presentations.showDeleteConfirm,
                titleVisibility: .visible
            ) {
                Button(L10n.t("删除", "Delete"), role: .destructive) {
                    Task { await vm.deleteSelectedMessages() }
                }
                Button(L10n.t("取消", "Cancel"), role: .cancel) {}
            }
            .confirmationDialog(
                L10n.t("删除此消息？", "Delete this message?"),
                isPresented: Binding(get: { presentations.singleDeleteCandidate != nil }, set: { if !$0 { presentations.singleDeleteCandidate = nil } }),
                titleVisibility: .visible
            ) {
                Button(L10n.t("删除", "Delete"), role: .destructive) {
                    if let target = presentations.singleDeleteCandidate {
                        presentations.singleDeleteCandidate = nil
                        Task { await controller.deleteSingleMessageWithoutMultiSelect(target) }
                    }
                }
                Button(L10n.t("取消", "Cancel"), role: .cancel) {
                    presentations.singleDeleteCandidate = nil
                }
            } message: {
                if let target = presentations.singleDeleteCandidate {
                    let preview = TranscriptNormaliser.stripMarkdownForPreview(target.content ?? target.attachments.first?.name ?? "")
                    Text(preview.isEmpty
                         ? L10n.t("仅从本会话记录中移除，Bot 的记忆不受影响。", "Removed from this conversation history only.")
                         : "「\(String(preview.prefix(80)))」")
                }
            }
    }
}

// MARK: - Transcript Scroll & Render Item Subviews

struct ChatTranscriptActivitySlotView: View {
    let controller: ChatScreenController
    let palette: RokBotPalette
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        let vm = controller.vm
        let ui = controller.ui
        let presentations = controller.presentations
        if !vm.isMultiSelectMode && ui.showInTranscriptActivity && !vm.isStreamingAssistantText && !vm.tailUserMessageFailed {
            let isActivityOccluded = scenePhase != .active
                || ui.overlayEntryId != nil
                || presentations.lightboxSession != nil
                || presentations.showTaskProgressCard
                || presentations.showActivityProgressPopover
                || presentations.showContextSheet
                || presentations.fullScreenReaderEntry != nil
                || presentations.exchangePeerAgentId != nil
                || presentations.activeApprovalDetail != nil
                || presentations.activeVoiceReceipt != nil
            ActiveThinkingStatusRow(
                agent: controller.agent,
                agentId: controller.agentId,
                members: controller.agent.map { controller.session.home.memberAvatars(for: $0) } ?? [],
                globalStyle: controller.session.globalAvatarStyle,
                http: controller.session.http,
                livingState: ui.activityLivingState,
                isRunning: controller.isAgentActiveRunning,
                toolName: ui.activityDisplayTool,
                activeProgress: controller.resolvedActiveProgress,
                startedAt: ui.activityStartedAt,
                isOccluded: isActivityOccluded,
                palette: palette,
                onTap: {
                    withAnimation(.spring(response: 0.25, dampingFraction: 0.85)) {
                        presentations.showTaskProgressCard = false
                        presentations.showActivityProgressPopover.toggle()
                    }
                }
            )
            .padding(.top, 10)
            .transition(
                .asymmetric(
                    insertion: .scale(scale: 0.72, anchor: .leading)
                        .combined(with: .opacity)
                        .animation(.spring(response: 0.34, dampingFraction: 0.72)),
                    removal: .opacity.animation(.timingCurve(0.22, 1.0, 0.36, 1.0, duration: 0.26))
                )
            )
            .id("in-transcript-activity")
        }
    }
}

struct ChatTranscriptTailSpacerView: View {
    let controller: ChatScreenController

    var body: some View {
        Color.clear
            .frame(
                height: ChatTranscriptLayoutRules.computeTranscriptTailHeight(
                    measuredDockHeight: controller.ui.measuredBottomDockHeight,
                    isMultiSelect: controller.vm.isMultiSelectMode,
                    hasFloatingOverlay: controller.hasFloatingComposerOverlay,
                    showActivityIndicator: controller.ui.showInTranscriptActivity
                )
            )
            .id("transcript-tail")
    }
}

struct ChatTranscriptScrollView: View {
    let controller: ChatScreenController
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        let vm = controller.vm
        let ui = controller.ui
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(spacing: 0) {
                    if !vm.isMultiSelectMode {
                        Color.clear.frame(height: 74)
                    }
                    if !vm.windowReachesBoundary, vm.nextBeforeSeq != nil {
                        HStack {
                            Spacer()
                            if vm.isLoadingOlder {
                                ProgressView()
                            } else {
                                Button(L10n.t("加载更早消息", "Load older")) {
                                    Task { await controller.loadOlderPreservingPosition(proxy: proxy) }
                                }
                                .font(.system(size: 13))
                                .foregroundStyle(p.textSecondary)
                            }
                            Spacer()
                        }
                        .padding(.vertical, 8)
                        .onAppear {
                            if ui.userScrolledSinceOpen && !vm.isLoadingInitial {
                                Task { await controller.loadOlderPreservingPosition(proxy: proxy) }
                            }
                        }
                    }

                    if vm.isLoadingInitial && vm.visibleEntries.isEmpty {
                        ProgressView()
                            .padding(.top, 60)
                    }

                    let _ = controller.session.home.visibleBotsAppearanceVersion
                    let cachedRender = controller.cachedRenderItems(from: vm.visibleEntries)
                    let renderItems = cachedRender.items
                    let knownBots = controller.session.home.cachedVisibleBotsSnapshot()
                    let knownBotsRev = controller.session.home.visibleBotsAppearanceVersion
                    let pendingApprovals = cachedRender.pendingApprovals
                    let queuedDividerId = vm.queuedDividerEntryId

                    ForEach(renderItems, id: \.item.id) { prepared in
                        ChatRenderItemRowView(
                            controller: controller,
                            input: ChatRenderRowInput(
                                prepared: prepared,
                                knownBots: knownBots,
                                knownBotsHash: knownBotsRev,
                                pendingApprovalsCount: pendingApprovals.count,
                                queuedDividerId: queuedDividerId
                            )
                        )
                    }

                    ChatTranscriptActivitySlotView(controller: controller, palette: p)
                    ChatTranscriptTailSpacerView(controller: controller)
                }
                .padding(.horizontal, 14)
                .padding(.top, 10)
                .padding(.bottom, 12)
                .background(
                    ChatTranscriptGestureBridge(
                        coordinator: ui.gestureCoordinator,
                        onScrollDragChanged: { dragging, dy in
                            ui.scrollMetricsBox.isUserDragging = dragging
                            ui.scrollMetricsBox.isUserInteracting = dragging
                            if dragging && dy > 4 {
                                ui.userScrolledSinceOpen = true
                                ui.isPinnedToBottom = false
                                vm.isReaderPinnedToBottom = false
                            }
                        },
                        onScrollPositionChanged: { isScrolledPast, isSettledAtBottom, isInteracting in
                            ui.scrollMetricsBox.distanceFromBottom = isSettledAtBottom ? 0 : (isScrolledPast ? 260 : 80)
                            ui.scrollMetricsBox.isUserInteracting = isInteracting
                            if isScrolledPast {
                                ui.isPinnedToBottom = false
                                vm.isReaderPinnedToBottom = false
                            } else if isSettledAtBottom {
                                ui.isPinnedToBottom = true
                                vm.isReaderPinnedToBottom = true
                                if ui.userScrolledSinceOpen, let key = controller.currentUnreadAnchorKey {
                                    ui.seenUnreadAnchorKey = key
                                }
                                vm.resetUnreadBelow()
                            }
                            if ui.scrollHUD.showJumpToBottom != isScrolledPast {
                                withAnimation(.easeOut(duration: 0.16)) {
                                    ui.scrollHUD.showJumpToBottom = isScrolledPast
                                }
                            }
                        },
                        onSwipeReplyChanged: { entryId, dampedX in
                            ui.swipeReplyEntryId = entryId
                            ui.swipeReplyOffset = dampedX
                        },
                        onSwipeReplyEnded: { entryId, reached in
                            if reached, let targetEntry = vm.entry(withId: entryId) {
                                vm.quoteEntry(targetEntry)
                                ui.composerFocused = true
                            }
                            withAnimation(.spring(response: 0.28, dampingFraction: 0.78)) {
                                ui.swipeReplyOffset = 0
                                ui.swipeReplyEntryId = nil
                            }
                        },
                        onTimestampPeekChanged: { nextOffset in
                            if nextOffset == 0 {
                                withAnimation(.spring(response: 0.28, dampingFraction: 0.84)) {
                                    ui.timestampPeekOffset = 0
                                }
                            } else {
                                ui.timestampPeekOffset = nextOffset
                            }
                        },
                        onLongPress: { entryId, frame in
                            ui.rowFrameRegistry.frames[entryId] = frame
                            ui.holdOverlayDragPoint = nil
                            ui.liftedHiddenEntryId = entryId
                            withAnimation(.spring(response: 0.36, dampingFraction: 0.82)) {
                                ui.overlayEntryId = entryId
                            }
                        },
                        onHoldDragChanged: { pt in
                            ui.holdOverlayDragPoint = pt
                        },
                        onHoldDragEnded: {
                            ui.holdOverlayDragPoint = nil
                            ui.holdOverlayEndedNonce += 1
                        }
                    )
                )
            }
            .coordinateSpace(name: "chat-scroll")
            .modifier(ChatBottomScrollAnchorModifier())
            .scrollDismissesKeyboard(.interactively)
            .background(ChatScrollSyncObserverView(controller: controller, proxy: proxy))
        }
    }
}

struct ChatScrollSyncObserverView: View {
    let controller: ChatScreenController
    let proxy: ScrollViewProxy

    var body: some View {
        let ui = controller.ui
        let vm = controller.vm
        Color.clear
            .onChange(of: ui.overlayEntryId) { _, next in
                ui.gestureCoordinator.isOverlayActive = (next != nil)
            }
            .onChange(of: vm.isMultiSelectMode) { _, next in
                ui.gestureCoordinator.isMultiSelectMode = next
            }
            .onChange(of: ui.isTableDragActive) { _, next in
                ui.gestureCoordinator.isTableDragActive = next
            }
            .onChange(of: ui.isMediaDragActive) { _, next in
                ui.gestureCoordinator.isMediaDragActive = next
            }
            .onChange(of: ui.jumpTargetId) { _, target in
                controller.handleJumpTargetChange(target, proxy: proxy)
            }
            .onChange(of: vm.firstNewEntryId) { _, unreadId in
                if let unreadId,
                   !ui.userScrolledSinceOpen,
                   vm.pendingJumpEntryId == nil,
                   ui.jumpTargetId == nil,
                   ui.autoJumpedUnreadId != unreadId {
                    controller.performUnreadAutoJump(unreadId: unreadId, proxy: proxy)
                }
            }
            .onChange(of: vm.visibleEntries.last?.id) { _, _ in
                if let unreadId = vm.firstNewEntryId,
                   !ui.userScrolledSinceOpen,
                   ui.autoJumpedUnreadId != unreadId,
                   vm.pendingJumpEntryId == nil,
                   ui.jumpTargetId == nil {
                    controller.performUnreadAutoJump(unreadId: unreadId, proxy: proxy)
                } else if ui.isPinnedToBottom && !ui.scrollMetricsBox.isUserDragging && !ui.scrollMetricsBox.isUserInteracting && !vm.isLoadingOlder && !ui.showFindBar && ui.highlightedEntryId == nil {
                    proxy.scrollTo("transcript-tail", anchor: .bottom)
                }
            }
            .onChange(of: vm.bottomStreamingLength) { _, _ in
                if ui.isPinnedToBottom && !ui.scrollMetricsBox.isUserDragging && !ui.scrollMetricsBox.isUserInteracting && !vm.isLoadingOlder && !ui.showFindBar && ui.highlightedEntryId == nil {
                    let nowNs = DispatchTime.now().uptimeNanoseconds
                    if nowNs &- ui.scrollMetricsBox.lastStreamScrollNs >= 150_000_000 {
                        ui.scrollMetricsBox.lastStreamScrollNs = nowNs
                        var tx = Transaction()
                        tx.disablesAnimations = true
                        withTransaction(tx) {
                            proxy.scrollTo("transcript-tail", anchor: .bottom)
                        }
                    }
                }
            }
            .onChange(of: ui.showInTranscriptActivity) { _, visible in
                if !visible {
                    controller.presentations.showActivityProgressPopover = false
                }
                if ui.isPinnedToBottom && !ui.scrollMetricsBox.isUserDragging && !ui.scrollMetricsBox.isUserInteracting && !vm.isLoadingOlder && !ui.showFindBar && ui.highlightedEntryId == nil {
                    proxy.scrollTo("transcript-tail", anchor: .bottom)
                }
            }
            .onChange(of: ui.measuredBottomDockHeight) { _, _ in
                if ui.isPinnedToBottom && !ui.scrollMetricsBox.isUserDragging && !ui.scrollMetricsBox.isUserInteracting && !vm.isLoadingOlder && !ui.showFindBar && ui.highlightedEntryId == nil {
                    proxy.scrollTo("transcript-tail", anchor: .bottom)
                }
            }
            .onChange(of: ui.composerFocused) { _, focused in
                if focused && ui.isPinnedToBottom {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.08) {
                        proxy.scrollTo("transcript-tail", anchor: .bottom)
                    }
                }
            }
            .onChange(of: ui.forceScrollTrigger) { _, _ in
                ui.isPinnedToBottom = true
                vm.isReaderPinnedToBottom = true
                vm.resetUnreadBelow()
                withAnimation(.easeOut(duration: 0.2)) {
                    proxy.scrollTo("transcript-tail", anchor: .bottom)
                }
            }
    }
}

final class ChatRenderRowInput {
    let renderItem: TranscriptRenderItem
    let prevEntry: TranscriptEntry?
    let nextEntry: TranscriptEntry?
    let showTs: Bool
    let timestampLabel: String?
    let firstInRun: Bool
    let lastInRun: Bool
    let showGroupAuthor: Bool
    let knownBots: [AgentSummary]
    let knownBotsHash: Int
    let pendingApprovalsCount: Int
    let queuedDividerId: String?
    let entryId: String
    let timestampMs: Double
    let hasPrevEntry: Bool
    let itemId: String

    init(
        prepared: PreparedRenderRow<TranscriptRenderItem>,
        knownBots: [AgentSummary],
        knownBotsHash: Int,
        pendingApprovalsCount: Int,
        queuedDividerId: String?
    ) {
        self.renderItem = prepared.item
        self.prevEntry = prepared.prevEntry
        self.nextEntry = prepared.nextEntry
        self.showTs = prepared.showTs
        self.timestampLabel = prepared.timestampLabel
        self.firstInRun = prepared.firstInRun
        self.lastInRun = prepared.lastInRun
        self.showGroupAuthor = prepared.showGroupAuthor
        self.knownBots = knownBots
        self.knownBotsHash = knownBotsHash
        self.pendingApprovalsCount = pendingApprovalsCount
        self.queuedDividerId = queuedDividerId
        let rep = prepared.item.representativeEntry
        self.entryId = rep.id
        self.timestampMs = rep.timestampMs
        self.hasPrevEntry = (prepared.prevEntry != nil)
        self.itemId = prepared.item.id
    }
}

struct ChatRenderItemRowView: View {
    let controller: ChatScreenController
    let input: ChatRenderRowInput
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        let vm = controller.vm
        let ui = controller.ui

        Group {
            if input.showTs, let label = input.timestampLabel {
                Text(label)
                    .font(.system(size: 13.5))
                    .foregroundStyle(p.textMuted)
                    .padding(.top, input.hasPrevEntry ? 22 : 8)
                    .padding(.bottom, 16)
            } else {
                Spacer().frame(height: input.firstInRun ? 20 : 12)
            }

            if vm.firstNewEntryId == input.entryId {
                ChatUnreadDividerView()
                    .id("unread-divider")
                    .padding(.vertical, 8)
                    .onAppear {
                        ui.unreadDividerVisible = true
                        ui.seenUnreadAnchorKey = "\(controller.agentId)::\(input.entryId)"
                    }
                    .onDisappear { ui.unreadDividerVisible = false }
            }

            if input.queuedDividerId == input.entryId {
                ChatQueuedDividerView()
                    .padding(.vertical, 6)
            }

            ChatRenderItemSwitchView(
                controller: controller,
                input: input,
                firstInRun: input.firstInRun,
                lastInRun: input.lastInRun
            )
        }
    }
}

struct ChatRenderItemSwitchView: View {
    let controller: ChatScreenController
    let input: ChatRenderRowInput
    let firstInRun: Bool
    let lastInRun: Bool

    var body: some View {
        switch input.renderItem {
        case .cuaMedia:
            ChatCuaMediaRowView(controller: controller, input: input)
        case .approvalStack:
            ChatApprovalStackRowView(controller: controller, input: input)
        case .single:
            ChatSingleTranscriptRowView(
                controller: controller,
                input: input,
                firstInRun: firstInRun,
                lastInRun: lastInRun
            )
        }
    }
}

struct ChatCuaMediaRowView: View {
    let controller: ChatScreenController
    let input: ChatRenderRowInput
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        if case .cuaMedia(_, let cuaEntry, let cuaAtts) = input.renderItem {
            let p = RokBotPalette.forScheme(scheme)
            let ui = controller.ui
            HStack {
                AttachmentBubbleList(
                    attachments: cuaAtts,
                    agentId: controller.agentId,
                    isUser: false,
                    http: controller.session.http,
                    palette: p,
                    gestureCoordinator: ui.gestureCoordinator,
                    onMediaDragActive: { active in
                        ui.isMediaDragActive = active
                    },
                    onOpenImage: { att, img in
                        controller.openImageLightbox(entryId: cuaEntry.id, attachment: att, tappedImage: img, cardAttachments: cuaAtts)
                    }
                )
                Spacer(minLength: 36)
            }
            .padding(.leading, (controller.agent?.isGroup ?? false) ? 36 : 0)
            .id(input.itemId)
        }
    }
}

struct ChatApprovalStackRowView: View {
    let controller: ChatScreenController
    let input: ChatRenderRowInput
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        if case .approvalStack(_, let stackEntries) = input.renderItem {
            let p = RokBotPalette.forScheme(scheme)
            let vm = controller.vm
            ApprovalStackCard(
                entries: stackEntries,
                resolvingIds: vm.resolvingApprovalIds,
                errorsByEntryId: vm.approvalErrorByEntryId,
                palette: p,
                onResolve: { target, decision in
                    await vm.resolveApproval(target, decision: decision)
                },
                onResolveAll: { decision in
                    await vm.resolveAllApprovals(stackEntries, decision: decision)
                },
                onSubmitSecret: { target, secret in
                    await vm.submitSecret(target, value: secret)
                },
                onExpire: { targetId in
                    withAnimation(.easeOut(duration: 0.26)) {
                        vm.expireApproval(entryId: targetId)
                    }
                },
                onOpenDetail: { apr in
                    controller.presentations.activeApprovalDetail = apr
                }
            )
            .id(stackEntries[0].id)
        }
    }
}

struct ChatSingleTranscriptRowView: View {
    let controller: ChatScreenController
    let input: ChatRenderRowInput
    let firstInRun: Bool
    let lastInRun: Bool

    @inline(never)
    private func makeRowPayload() -> TranscriptRowPayload {
        let vm = controller.vm
        let ui = controller.ui
        let entry = input.renderItem.representativeEntry
        let speakerAgent = entry.author.flatMap { controller.session.home.agent(for: $0.id) }
            ?? entry.senderName.flatMap { name in controller.session.home.agents.first { $0.name == name } }
        let isGroup = controller.agent?.isGroup ?? false
        let quotedEntry = entry.replyTo.flatMap { vm.entry(withId: $0) }
        let activeMatch = controller.activeFindMatch

        return TranscriptRowPayload(
            entry: entry,
            agent: controller.agent,
            authorAgent: speakerAgent,
            quotedEntry: quotedEntry,
            knownBots: input.knownBots,
            knownBotsHash: input.knownBotsHash,
            globalStyle: controller.session.globalAvatarStyle,
            isGroup: isGroup,
            isFirstInRun: firstInRun,
            isLastInRun: lastInRun,
            showGroupAuthor: input.showGroupAuthor,
            toolResult: entry.toolCallId.flatMap { vm.toolResultsByCallId[$0] },
            pendingApprovalsCount: input.pendingApprovalsCount,
            isResolvingApproval: vm.resolvingApprovalIds.contains(entry.id),
            approvalError: vm.approvalErrorByEntryId[entry.id],
            isMultiSelect: vm.isMultiSelectMode,
            isSelected: vm.selectedIds.contains(entry.id),
            timestampPeekOffset: ui.timestampPeekOffset,
            swipeReplyOffsetX: ui.swipeReplyEntryId == entry.id ? ui.swipeReplyOffset : 0,
            gestureCoordinator: ui.gestureCoordinator,
            findQuery: ui.showFindBar ? ui.findQuery : "",
            isActiveFindEntry: activeMatch?.entryId == entry.id,
            activeFindOccurrence: activeMatch?.entryId == entry.id ? activeMatch?.occurrenceInEntry ?? 0 : 0,
            animateEntrance: ui.settledTracker.hasSeeded && !ui.settledTracker.ids.contains(entry.id),
            vm: vm,
            http: controller.session.http,
            myReactorId: vm.myReactorId,
            isHighlighted: ui.highlightedEntryId == entry.id,
            actions: controller.rowActions
        )
    }

    var body: some View {
        TranscriptRowView(data: makeRowPayload())
            .equatable()
            .opacity(controller.ui.liftedHiddenEntryId == input.entryId ? 0 : 1)
            .id(input.entryId)
    }
}

struct ChatUnreadDividerView: View {
    @Environment(\.colorScheme) private var scheme
    @Environment(\.botTint) private var botTint

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        let color = botTint.enabled ? botTint.strong : p.blueAccent
        HStack(spacing: 10) {
            Rectangle().fill(color.opacity(0.6)).frame(height: 1)
            Text(L10n.t("新消息", "NEW"))
                .font(.system(size: 11, weight: .bold))
                .foregroundStyle(color)
            Rectangle().fill(color.opacity(0.6)).frame(height: 1)
        }
        .padding(.vertical, 6)
    }
}

struct ChatQueuedDividerView: View {
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        HStack(spacing: 10) {
            Rectangle().fill(p.warning.opacity(0.45)).frame(height: 1)
            Text(L10n.t("排队中", "QUEUED"))
                .font(.system(size: 10.5, weight: .bold))
                .foregroundStyle(p.warning)
            Rectangle().fill(p.warning.opacity(0.45)).frame(height: 1)
        }
        .padding(.vertical, 4)
    }
}

