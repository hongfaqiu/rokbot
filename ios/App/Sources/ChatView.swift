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

struct ChatView: View {
    let agentId: String
    @Bindable var session: AppSessionViewModel
    let onBack: () -> Void
    let onOpenDetail: (String) -> Void

    private var agent: AgentSummary? { session.home.agent(for: agentId) }

    var body: some View {
        ChatContentView(
            agentId: agentId,
            session: session,
            onBack: onBack,
            onOpenDetail: onOpenDetail
        )
        .botTintScope(agent: agent, enabled: session.botColorInChat)
    }
}

// MARK: - Inline Chat Find Match Model

struct ChatFindMatch: Equatable {
    let entryId: String
    let occurrenceInEntry: Int
    let isRemoteOlder: Bool
}

struct BottomDockHeightKey: PreferenceKey {
    static let defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) {
        value = max(value, nextValue())
    }
}

final class SettledEntryTracker {
    var ids: Set<String> = []
    var hasSeeded: Bool = false
}

enum ActivityLivingState: Equatable {
    case spawning
    case thinking
    case working
    case typing
    case needsYou
    case turnFailed
}

struct IdentifiableString: Identifiable, Hashable {
    let id: String
}

final class RowFrameRegistry {
    var frames: [String: CGRect] = [:]
}

final class ScrollMetricsBox {
    var distanceFromBottom: CGFloat = 0
    var lastStreamScrollNs: UInt64 = 0
    var isUserDragging: Bool = false
    var isUserInteracting: Bool = false
}

@MainActor
@Observable
final class ChatScrollHUDState {
    var showJumpToBottom: Bool = false
}

struct RowBotVisualIdentity: Equatable {
    let id: String
    let name: String
    let avatarUrl: String?
    let avatarVersion: String?
    let avatarColor: String?
    let avatarShape: String?
    let avatarDataUrlCount: Int
    let explicitAvatarStyle: BotAvatarStyle?

    init(from agent: AgentSummary) {
        self.id = agent.id
        self.name = agent.name
        self.avatarUrl = agent.avatarUrl
        self.avatarVersion = agent.avatarVersion
        self.avatarColor = agent.avatarColor
        self.avatarShape = agent.avatarShape
        self.avatarDataUrlCount = agent.avatarDataUrl?.count ?? 0
        self.explicitAvatarStyle = agent.explicitAvatarStyle
    }
}

struct PreparedRenderRow<Item> {
    let item: Item
    let prevEntry: TranscriptEntry?
    let nextEntry: TranscriptEntry?
    let showTs: Bool
    let timestampLabel: String?
    let firstInRun: Bool
    let lastInRun: Bool
    let showGroupAuthor: Bool
}

final class RenderItemsCacheBox<Item> {
    var signature: Int = 0
    var entriesRevision: Int = -1
    var hasValue: Bool = false
    var items: [PreparedRenderRow<Item>] = []
    var pendingApprovals: [TranscriptEntry] = []
}

final class FindMatchesCacheBox {
    var showFindBar: Bool = false
    var query: String = ""
    var entriesRevision: Int = -1
    var searchHitsCount: Int = -1
    var matches: [ChatFindMatch] = []
}

struct ChatBottomScrollAnchorModifier: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 18.4, *) {
            content
                .defaultScrollAnchor(.bottom, for: .initialOffset)
                .defaultScrollAnchor(.bottom, for: .sizeChanges)
        } else {
            content.defaultScrollAnchor(.bottom)
        }
    }
}

struct ChatJumpToBottomPill: View {
    let scrollHUD: ChatScrollHUDState
    let unreadBelowCount: Int
    let isMultiSelectMode: Bool
    let measuredBottomDockHeight: CGFloat
    let hasFloatingComposerOverlay: Bool
    let palette: RokBotPalette
    let scheme: ColorScheme
    let onJumpUnread: () -> Void
    let onJumpBottom: () -> Void

    var body: some View {
        if !isMultiSelectMode && (unreadBelowCount > 0 || scrollHUD.showJumpToBottom) {
            HStack(spacing: 8) {
                if unreadBelowCount > 0 {
                    Button {
                        RokBotHaptics.lightClick()
                        onJumpUnread()
                    } label: {
                        HStack(spacing: 5) {
                            Image(systemName: "arrow.down")
                                .font(.system(size: 13, weight: .bold))
                            Text(L10n.t("\(unreadBelowCount) 条新消息", "\(unreadBelowCount) new"))
                                .font(.system(size: 12.5, weight: .semibold))
                                .monospacedDigit()
                        }
                        .foregroundStyle(palette.accentText)
                        .padding(.horizontal, 12)
                        .frame(height: 32)
                        .background(palette.blueAccent)
                        .clipShape(Capsule())
                        .shadow(color: Color.black.opacity(0.14), radius: 6, y: 2)
                    }
                    .buttonStyle(RokBotTactileButtonStyle())
                    .transition(.scale(scale: 0.9).combined(with: .opacity))
                }

                Button {
                    RokBotHaptics.lightClick()
                    onJumpBottom()
                } label: {
                    Image(systemName: "arrow.down")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(palette.textPrimary)
                        .frame(width: 36, height: 36)
                        .rokBotGlassPill(in: Circle(), palette: palette, scheme: scheme)
                        .frame(width: 42, height: 42)
                        .contentShape(Circle())
                }
                .buttonStyle(RokBotTactileButtonStyle())
            }
            .padding(
                .bottom,
                ChatTranscriptLayoutRules.computeJumpFabBottomPadding(
                    measuredDockHeight: measuredBottomDockHeight,
                    hasFloatingOverlay: hasFloatingComposerOverlay
                )
            )
            .animation(.easeOut(duration: RokBotMotion.suggestionBarFade), value: hasFloatingComposerOverlay)
            .transition(.scale(scale: 0.9).combined(with: .opacity))
        }
    }
}

struct ChatJumpToUnreadPill: View {
    let scrollHUD: ChatScrollHUDState
    let isPinnedToBottom: Bool
    let anchorVisible: Bool
    let palette: RokBotPalette
    let onTap: () -> Void

    var body: some View {
        let show = anchorVisible && (isPinnedToBottom || scrollHUD.showJumpToBottom)
        Group {
            if show {
                Button {
                    RokBotHaptics.lightClick()
                    onTap()
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "arrow.up")
                            .font(.system(size: 12.5, weight: .bold))
                        Text(L10n.t("跳到未读消息", "Jump to unread"))
                            .font(.system(size: 13, weight: .semibold))
                    }
                    .foregroundStyle(palette.accentText)
                    .padding(.horizontal, 14)
                    .frame(height: 34)
                    .background(palette.accent)
                    .clipShape(Capsule())
                    .shadow(color: Color.black.opacity(0.16), radius: 6, y: 2)
                }
                .buttonStyle(RokBotTactileButtonStyle())
                .padding(.top, 8)
                .transition(.scale(scale: 0.92).combined(with: .opacity))
                .accessibilityLabel(L10n.t("跳到未读消息", "Jump to unread"))
            }
        }
        .animation(.spring(response: 0.28, dampingFraction: 0.84), value: show)
    }
}

struct ChatHeaderCallTimerPill: View {
    let session: AppSessionViewModel

    var body: some View {
        HiddenCallButton(
            durationSeconds: session.voiceCall.durationSeconds,
            compact: true,
            agent: session.voiceCallAgentId.flatMap { session.home.agent(for: $0) },
            avatarStyle: session.globalAvatarStyle,
            isMuted: session.voiceCall.isMuted,
            callState: session.voiceCall.state,
            http: session.http
        ) {
            session.expandVoiceCall()
        }
    }
}

struct DictationBarHost: View {
    let vm: ChatViewModel
    let isHoldMode: Bool
    let isLockedMode: Bool
    let dragTranslation: CGSize
    let accentColor: Color
    let onAccentColor: Color
    let palette: RokBotPalette
    let onCancel: () -> Void
    let onSend: () -> Void

    var body: some View {
        DictationPillBar(
            level: vm.audioHelper.recordingLevel,
            durationSec: vm.audioHelper.recordingDurationSec,
            isPaused: vm.audioHelper.isDictationPaused,
            isTranscribing: vm.isTranscribingDictation,
            isHoldMode: isHoldMode,
            isLockedMode: isLockedMode,
            dragTranslation: dragTranslation,
            accentColor: accentColor,
            onAccentColor: onAccentColor,
            palette: palette,
            onTogglePause: {
                RokBotHaptics.tick()
                if vm.audioHelper.isDictationPaused {
                    vm.audioHelper.resumeDictationRecording()
                } else {
                    vm.audioHelper.pauseDictationRecording()
                }
            },
            onCancel: onCancel,
            onSend: onSend
        )
    }
}

struct RokBotListScrollingKey: EnvironmentKey {
    static let defaultValue: Bool = false
}

extension EnvironmentValues {
    var rokBotListScrolling: Bool {
        get { self[RokBotListScrollingKey.self] }
        set { self[RokBotListScrollingKey.self] = newValue }
    }
}

struct TrackTranscriptScrollPhaseModifier: ViewModifier {
    @Binding var isScrolling: Bool

    func body(content: Content) -> some View {
        if #available(iOS 18.0, *) {
            content.onScrollPhaseChange { _, phase in
                let next = phase != .idle
                if isScrolling != next {
                    isScrolling = next
                }
            }
        } else {
            content
        }
    }
}

// MARK: - Reference-Type Chat State & Controller (keeps SwiftUI value frames minimal)

enum TranscriptRenderItem: Identifiable {
    case single(TranscriptEntry)
    case approvalStack(id: String, entries: [TranscriptEntry])
    case cuaMedia(id: String, entry: TranscriptEntry, attachments: [AttachmentRef])

    var id: String {
        switch self {
        case .single(let e): return e.id
        case .approvalStack(let id, _): return id
        case .cuaMedia(let id, _, _): return id
        }
    }

    var representativeEntry: TranscriptEntry {
        switch self {
        case .single(let e): return e
        case .approvalStack(_, let list): return list[0]
        case .cuaMedia(_, let e, _): return e
        }
    }
}

struct ComposerSuggestionChip: Identifiable {
    enum Kind { case phrase, ai, frequent, localMatch }
    let id: String
    let text: String
    let kind: Kind
}

enum TrailingComposerMode: Equatable {
    case edit(canSave: Bool)
    case sendAndStop(canSend: Bool)
    case send(canSend: Bool)
    case stop
    case dictation
}

@MainActor
@Observable
final class ChatPresentationState {
    var showPhotosPicker = false
    var showCameraPicker = false
    var selectedPhotoItems: [PhotosPickerItem] = []
    var showFileImporter = false
    var previewQueuedAttachment: ComposerAttachment? = nil
    var showTaskProgressCard = false
    var showActivityProgressPopover = false
    var sessionProjection: SessionProjection? = nil
    var activityActionBusy: String? = nil
    var showStartFreshConfirm = false
    var showDeleteConfirm = false
    var singleDeleteCandidate: TranscriptEntry? = nil
    var selectTextContent: String? = nil
    var activeVoiceReceipt: VoiceCallReceipt? = nil
    var memberQuickMenuAgent: AgentSummary? = nil
    var vncPayload: VNCLaunchPayload? = nil
    var isOpeningVNC = false
    var showContextSheet = false
    var lightboxSession: LightboxSessionState? = nil
    var exchangePeerAgentId: IdentifiableString? = nil
    var showMicDeniedAlert = false
    var fullScreenReaderEntry: TranscriptEntry? = nil
    var showMultiSelectForwardSheet = false
    var activeApprovalDetail: NormalisedApproval? = nil
    var tappedCanvasRef: CanvasLinkExtractor.CanvasRef? = nil
}

@MainActor
@Observable
final class ChatUIState {
    var editingEntry: TranscriptEntry? = nil
    @inline(never) var isEditingMessage: Bool { editingEntry != nil }
    @inline(never) var editingEntryId: String? { editingEntry?.id }
    @inline(never) var editingEntryContent: String? { editingEntry?.content }
    var timestampPeekOffset: CGFloat = 0
    var measuredBottomDockHeight: CGFloat = 76
    var isPinnedToBottom: Bool = true
    var forceScrollTrigger: Int = 0
    var overlayEntryId: String? = nil
    var liftedHiddenEntryId: String? = nil
    var pasteboardHasImages: Bool = false
    var autoJumpedUnreadId: String? = nil
    var userScrolledSinceOpen: Bool = false
    var jumpTargetId: String? = nil
    var jumpPulseDelayNs: UInt64 = 0
    var highlightedEntryId: String? = nil
    var showInTranscriptActivity: Bool = false
    var activityLivingState: ActivityLivingState = .working
    var activityDisplayTool: String? = nil
    var activityStartedAt: Date = Date()
    var activityStepChangedAt: Date = .distantPast
    var headerFinishedHold: Bool = false
    var showFindBar: Bool = false
    var findQuery: String = ""
    var findMatchIndex: Int = 0
    var isFindingRemote: Bool = false
    var suggestionSettings = SuggestionSettings()
    var suppressSuggestionsUntilRefocus: Bool = false
    var showSuggestionSkeletons: Bool = false
    var dismissedMatchDraft: String? = nil
    var isHoldDictating: Bool = false
    var isDictationLocked: Bool = false
    var dictationDragTranslation: CGSize = .zero
    var dictationCancelHapticFired: Bool = false
    var dictationLockHapticFired: Bool = false
    var holdOverlayDragPoint: CGPoint? = nil
    var holdOverlayEndedNonce: Int = 0
    var composerTextFieldWidth: CGFloat = 240
    var composerCaretOffset: Int = 0
    var composerHasMarkedText: Bool = false
    var composerMeasuredHeight: CGFloat = 36
    var isComposerExpanded: Bool = false
    var isTableDragActive: Bool = false
    var isMediaDragActive: Bool = false
    var swipeReplyEntryId: String? = nil
    var swipeReplyOffset: CGFloat = 0
    var unreadDividerVisible: Bool = false
    var seenUnreadAnchorKey: String? = nil
    var bottomSafeInset: CGFloat = 0
    var composerFocused: Bool = false

    @ObservationIgnored let scrollMetricsBox = ScrollMetricsBox()
    @ObservationIgnored let scrollHUD = ChatScrollHUDState()
    @ObservationIgnored let renderItemsCache = RenderItemsCacheBox<TranscriptRenderItem>()
    @ObservationIgnored let findMatchesCache = FindMatchesCacheBox()
    @ObservationIgnored let rowFrameRegistry = RowFrameRegistry()
    @ObservationIgnored let settledTracker = SettledEntryTracker()
    @ObservationIgnored let gestureCoordinator = ChatGestureCoordinator()
    @ObservationIgnored var jumpHighlightTask: Task<Void, Never>? = nil
    @ObservationIgnored var activityGraceTask: Task<Void, Never>? = nil
    @ObservationIgnored var activityToolDebounceTask: Task<Void, Never>? = nil
    @ObservationIgnored var headerFinishedTask: Task<Void, Never>? = nil
}

@MainActor
final class TranscriptRowActionHandler {
    static let noop = TranscriptRowActionHandler(controller: nil)

    private weak var controller: ChatScreenController?
    private var latestPendingApprovals: [TranscriptEntry] = []

    init(controller: ChatScreenController?) {
        self.controller = controller
    }

    func updatePendingApprovals(_ list: [TranscriptEntry]) {
        latestPendingApprovals = list
    }

    func entranceAnimated(entryId: String) {
        controller?.ui.settledTracker.ids.insert(entryId)
    }

    func toggleSelect(_ entry: TranscriptEntry) {
        controller?.vm.toggleSelect(entry)
    }

    func quote(_ entry: TranscriptEntry) {
        guard let c = controller else { return }
        c.vm.quoteEntry(entry)
        c.ui.composerFocused = true
    }

    func tapReplyQuote(_ targetId: String) {
        guard let c = controller else { return }
        Task { await c.jumpToEntryId(targetId) }
    }

    func doubleTapHeart(_ entry: TranscriptEntry) {
        guard let c = controller, entry.localSendStatus == nil else { return }
        RokBotHaptics.emojiPop()
        Task { await c.vm.toggleReaction(entryId: entry.id, emoji: "❤️") }
    }

    func tapMemberAvatar(_ member: AgentSummary) {
        guard let c = controller else { return }
        RokBotHaptics.lightClick()
        c.presentations.memberQuickMenuAgent = member
    }

    func tapBotChip(_ bot: AgentSummary) {
        controller?.session.activeChatAgentId = bot.id
    }

    func openDeepLink(_ url: URL) {
        controller?.session.handleMarkdownDeepLink(url)
    }

    func tableDragActive(_ active: Bool) {
        controller?.ui.isTableDragActive = active
    }

    func mediaDragActive(_ active: Bool) {
        controller?.ui.isMediaDragActive = active
    }

    func openExchange(_ peerId: String) {
        controller?.presentations.exchangePeerAgentId = IdentifiableString(id: peerId)
    }

    func openVoiceReceipt(_ receipt: VoiceCallReceipt) {
        controller?.presentations.activeVoiceReceipt = receipt
    }

    func toggleReaction(entryId: String, emoji: String) {
        guard let c = controller else { return }
        Task { await c.vm.toggleReaction(entryId: entryId, emoji: emoji) }
    }

    func longPress(entryId: String) {
        guard let c = controller else { return }
        c.ui.holdOverlayDragPoint = nil
        c.ui.liftedHiddenEntryId = entryId
        withAnimation(.spring(response: 0.36, dampingFraction: 0.82)) {
            c.ui.overlayEntryId = entryId
        }
    }

    func holdDragChanged(_ pt: CGPoint) {
        controller?.ui.holdOverlayDragPoint = pt
    }

    func holdDragEnded() {
        guard let c = controller else { return }
        c.ui.holdOverlayDragPoint = nil
        c.ui.holdOverlayEndedNonce += 1
    }

    func retryFailed(_ entry: TranscriptEntry) {
        guard let c = controller else { return }
        Task { await c.vm.retryFailedEntry(entry) }
    }

    func cancelSending(_ entry: TranscriptEntry) {
        guard let c = controller else { return }
        Task { await c.vm.cancelSendingEntry(entry) }
    }

    func resolveApproval(_ entry: TranscriptEntry, decision: String) async -> Bool {
        guard let c = controller else { return false }
        return await c.vm.resolveApproval(entry, decision: decision)
    }

    func resolveAllApprovals(decision: String) async {
        guard let c = controller else { return }
        await c.vm.resolveAllApprovals(latestPendingApprovals, decision: decision)
    }

    func expireApproval(entryId: String) {
        guard let c = controller else { return }
        withAnimation(.easeOut(duration: 0.26)) {
            c.vm.expireApproval(entryId: entryId)
        }
    }

    func openApprovalDetail(_ apr: NormalisedApproval) {
        controller?.presentations.activeApprovalDetail = apr
    }

    func respondWidget(_ entry: TranscriptEntry, value: String) async -> Bool {
        guard let c = controller else { return false }
        return await c.vm.respondWidget(entry, value: value)
    }

    func dismissWidget(_ entry: TranscriptEntry) async -> Bool {
        guard let c = controller else { return false }
        return await c.vm.dismissWidget(entry)
    }

    func submitForm(_ entry: TranscriptEntry, values: [String: String]) async -> Bool {
        guard let c = controller else { return false }
        return await c.vm.submitForm(entry, values: values)
    }

    func takeOverComputer() {
        guard let c = controller else { return }
        Task { await c.openComputerVNC(interactive: true) }
    }

    func openImage(entryId: String, attachment: AttachmentRef, tappedImage: UIImage) {
        controller?.openImageLightbox(entryId: entryId, attachment: attachment, tappedImage: tappedImage)
    }

    func copyUrlToast() {
        controller?.session.showToast(L10n.t("已复制链接", "Link copied"))
    }
}
