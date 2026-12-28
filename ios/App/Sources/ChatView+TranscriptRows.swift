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


// MARK: - Transcript Row & Special Cards

final class TranscriptRowPayload: @unchecked Sendable {
    let entry: TranscriptEntry
    let agent: AgentSummary?
    let agentIdentity: RowBotVisualIdentity?
    let authorAgent: AgentSummary?
    let authorIdentity: RowBotVisualIdentity?
    let quotedEntry: TranscriptEntry?
    let knownBots: [AgentSummary]
    let knownBotsHash: Int
    let globalStyle: BotAvatarStyle
    let isGroup: Bool
    let isFirstInRun: Bool
    let isLastInRun: Bool
    let showGroupAuthor: Bool
    let toolResult: TranscriptEntry?
    let pendingApprovalsCount: Int
    let isResolvingApproval: Bool
    let approvalError: String?
    let isMultiSelect: Bool
    let isSelected: Bool
    let timestampPeekOffset: CGFloat
    let swipeReplyOffsetX: CGFloat
    let gestureCoordinator: ChatGestureCoordinator?
    let findQuery: String
    let isActiveFindEntry: Bool
    let activeFindOccurrence: Int
    let animateEntrance: Bool
    let vm: ChatViewModel
    let http: RokBotHTTPClient
    let myReactorId: String
    let isHighlighted: Bool
    let actions: TranscriptRowActionHandler

    init(
        entry: TranscriptEntry,
        agent: AgentSummary?,
        authorAgent: AgentSummary?,
        quotedEntry: TranscriptEntry?,
        knownBots: [AgentSummary],
        knownBotsHash: Int,
        globalStyle: BotAvatarStyle,
        isGroup: Bool,
        isFirstInRun: Bool,
        isLastInRun: Bool,
        showGroupAuthor: Bool,
        toolResult: TranscriptEntry?,
        pendingApprovalsCount: Int,
        isResolvingApproval: Bool,
        approvalError: String?,
        isMultiSelect: Bool,
        isSelected: Bool,
        timestampPeekOffset: CGFloat,
        swipeReplyOffsetX: CGFloat = 0,
        gestureCoordinator: ChatGestureCoordinator? = nil,
        findQuery: String,
        isActiveFindEntry: Bool,
        activeFindOccurrence: Int,
        animateEntrance: Bool,
        vm: ChatViewModel,
        http: RokBotHTTPClient,
        myReactorId: String,
        isHighlighted: Bool,
        actions: TranscriptRowActionHandler
    ) {
        self.entry = entry
        self.agent = agent
        self.agentIdentity = agent.map { RowBotVisualIdentity(from: $0) }
        self.authorAgent = authorAgent
        self.authorIdentity = authorAgent.map { RowBotVisualIdentity(from: $0) }
        self.quotedEntry = quotedEntry
        self.knownBots = knownBots
        self.knownBotsHash = knownBotsHash
        self.globalStyle = globalStyle
        self.isGroup = isGroup
        self.isFirstInRun = isFirstInRun
        self.isLastInRun = isLastInRun
        self.showGroupAuthor = showGroupAuthor
        self.toolResult = toolResult
        self.pendingApprovalsCount = pendingApprovalsCount
        self.isResolvingApproval = isResolvingApproval
        self.approvalError = approvalError
        self.isMultiSelect = isMultiSelect
        self.isSelected = isSelected
        self.timestampPeekOffset = timestampPeekOffset
        self.swipeReplyOffsetX = swipeReplyOffsetX
        self.gestureCoordinator = gestureCoordinator
        self.findQuery = findQuery
        self.isActiveFindEntry = isActiveFindEntry
        self.activeFindOccurrence = activeFindOccurrence
        self.animateEntrance = animateEntrance
        self.vm = vm
        self.http = http
        self.myReactorId = myReactorId
        self.isHighlighted = isHighlighted
        self.actions = actions
    }
}

struct TranscriptRowView: View, Equatable {
    @inline(never) nonisolated private static func entryEquals(_ a: TranscriptEntry, _ b: TranscriptEntry) -> Bool {
        if a.id != b.id
            || a.kind != b.kind
            || a.role != b.role
            || a.seq != b.seq
            || a.timestampMs != b.timestampMs
            || a.content != b.content
            || a.isStreaming != b.isStreaming
            || a.editedAtMs != b.editedAtMs
            || a.localSendStatus != b.localSendStatus
            || a.voiceMemo != b.voiceMemo
            || a.replyTo != b.replyTo
            || a.senderName != b.senderName
            || a.author != b.author
            || a.fromAgent != b.fromAgent
            || a.toAgent != b.toAgent
            || a.turnStatus != b.turnStatus
            || a.turnError != b.turnError
            || a.handoffReason != b.handoffReason
            || a.handoffPreviewDataUrl != b.handoffPreviewDataUrl
            || a.attachments != b.attachments
            || a.reactions != b.reactions
            || a.approval != b.approval
            || a.form != b.form
            || a.routineSuggestion != b.routineSuggestion
            || a.voiceCallReceipt != b.voiceCallReceipt {
            return false
        }
        if a.kind == "form" || a.kind == "render-card" || a.kind == "approval" {
            return a.raw == b.raw
        }
        return true
    }
    @inline(never) nonisolated private static func agentsEqual(_ a: TranscriptRowPayload, _ b: TranscriptRowPayload) -> Bool {
        a.agentIdentity == b.agentIdentity && a.authorIdentity == b.authorIdentity
    }
    @inline(never) nonisolated private static func optEntriesEqual(_ a: TranscriptRowPayload, _ b: TranscriptRowPayload) -> Bool {
        let qEq: Bool = {
            switch (a.quotedEntry, b.quotedEntry) {
            case (nil, nil): return true
            case let (qa?, qb?): return entryEquals(qa, qb)
            default: return false
            }
        }()
        let tEq: Bool = {
            switch (a.toolResult, b.toolResult) {
            case (nil, nil): return true
            case let (ta?, tb?): return entryEquals(ta, tb)
            default: return false
            }
        }()
        return qEq && tEq
    }

    nonisolated static func == (lhs: TranscriptRowView, rhs: TranscriptRowView) -> Bool {
        if lhs.data === rhs.data { return true }
        return lhs.data.knownBotsHash == rhs.data.knownBotsHash
            && lhs.data.globalStyle == rhs.data.globalStyle
            && lhs.data.isGroup == rhs.data.isGroup
            && lhs.data.isFirstInRun == rhs.data.isFirstInRun
            && lhs.data.isLastInRun == rhs.data.isLastInRun
            && lhs.data.showGroupAuthor == rhs.data.showGroupAuthor
            && lhs.data.pendingApprovalsCount == rhs.data.pendingApprovalsCount
            && lhs.data.isResolvingApproval == rhs.data.isResolvingApproval
            && lhs.data.approvalError == rhs.data.approvalError
            && lhs.data.isMultiSelect == rhs.data.isMultiSelect
            && lhs.data.isSelected == rhs.data.isSelected
            && lhs.data.timestampPeekOffset == rhs.data.timestampPeekOffset
            && lhs.data.swipeReplyOffsetX == rhs.data.swipeReplyOffsetX
            && lhs.data.findQuery == rhs.data.findQuery
            && lhs.data.isActiveFindEntry == rhs.data.isActiveFindEntry
            && lhs.data.activeFindOccurrence == rhs.data.activeFindOccurrence
            && lhs.data.animateEntrance == rhs.data.animateEntrance
            && lhs.data.myReactorId == rhs.data.myReactorId
            && lhs.data.isHighlighted == rhs.data.isHighlighted
            && entryEquals(lhs.data.entry, rhs.data.entry)
            && agentsEqual(lhs.data, rhs.data)
            && optEntriesEqual(lhs.data, rhs.data)
    }

    let data: TranscriptRowPayload

    @Environment(\.colorScheme) private var scheme
    @Environment(\.botTint) private var botTint
    @State private var entranceAppeared: Bool = true
    @State private var didCheckEntrance = false

    private var isMessageLike: Bool {
        guard data.entry.localSendStatus == nil || data.entry.localSendStatus == .failed || data.entry.localSendStatus == .sending else { return false }
        switch data.entry.kind {
        case "message", "send-message", "agent-message":
            return !(data.entry.content ?? "").isEmpty || !data.entry.attachments.isEmpty
        case "user-attachment":
            return true
        default:
            return false
        }
    }

    private var isUserSide: Bool { data.entry.role == "user" || data.entry.kind == "user-attachment" }
    private var deletable: Bool { TranscriptNormaliser.isDeletable(data.entry) }

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        ZStack(alignment: .trailing) {
            if data.timestampPeekOffset < -4 {
                Text(RokBotDateFormatter.exactHourMinute(data.entry.timestampMs))
                    .font(.system(size: 12))
                    .monospacedDigit()
                    .foregroundStyle(p.textMuted)
                    .padding(.trailing, 4)
            }

            HStack(spacing: 10) {
                if data.isMultiSelect {
                    Image(systemName: data.isSelected ? "checkmark.circle.fill" : "circle")
                        .font(.system(size: 22))
                        .foregroundStyle(deletable ? (data.isSelected ? p.blueAccent : p.textMuted) : p.textMuted.opacity(0.3))
                        .opacity(deletable ? 1.0 : 0.4)
                }

                ZStack(alignment: .leading) {
                    if data.swipeReplyOffsetX > 2 {
                        let progress = min(1.0, max(0.0, (data.swipeReplyOffsetX - 6.0) / 28.0))
                        let reached = data.swipeReplyOffsetX >= 34.0
                        Circle()
                            .fill(reached ? p.blueAccent : p.bgSurface2)
                            .frame(width: 28, height: 28)
                            .overlay(
                                Image(systemName: "arrowshape.turn.up.left.fill")
                                    .font(.system(size: 13, weight: .semibold))
                                    .foregroundStyle(reached ? Color.white : p.textSecondary)
                            )
                            .scaleEffect(reached ? 1.08 : (0.45 + 0.55 * progress))
                            .opacity(progress)
                            .padding(.leading, 4)
                            .animation(.spring(response: 0.22, dampingFraction: 0.72), value: reached)
                    }

                    VStack(alignment: isUserSide ? .trailing : .leading, spacing: 4) {
                        if let peerId = data.entry.fromAgent ?? data.entry.toAgent, !peerId.isEmpty {
                            AgentCommEventRow(
                                peerId: peerId,
                                isIncoming: data.entry.fromAgent != nil,
                                data: data,
                                onTap: {
                                    RokBotHaptics.lightClick()
                                    data.actions.openExchange(peerId)
                                }
                            )
                        }

                        TranscriptRowContentView(
                            data: data,
                            isMessageLike: isMessageLike
                        )

                        if isMessageLike, !data.entry.reactions.isEmpty {
                            ReactionPillsRow(
                                summaries: data.entry.reactionSummaries,
                                myReactorId: data.myReactorId,
                                alignTrailing: isUserSide,
                                onToggle: { emoji in data.actions.toggleReaction(entryId: data.entry.id, emoji: emoji) }
                            )
                            .padding(.horizontal, 4)
                        }
                    }
                    .scaleEffect(data.isHighlighted ? 1.02 : 1.0, anchor: isUserSide ? .trailing : .leading)
                    .animation(.spring(response: 0.28, dampingFraction: 0.65), value: data.isHighlighted)
                    .background(
                        RoundedRectangle(cornerRadius: RokBotRadius.bubble, style: .continuous)
                            .fill((botTint.enabled ? botTint.strong : p.blueAccent).opacity(data.isHighlighted ? 0.18 : 0))
                            .padding(-4)
                    )
                    .animation(.easeInOut(duration: 0.24), value: data.isHighlighted)
                    .offset(x: data.swipeReplyOffsetX)
                }
            }
            .offset(x: data.timestampPeekOffset)
            .background {
                if let gestureCoordinator = data.gestureCoordinator {
                    ChatRowAnchorView(
                        coordinator: gestureCoordinator,
                        entryId: data.entry.id,
                        isMessageLike: isMessageLike,
                        deletable: deletable
                    )
                }
            }
            .overlay {
                if data.isMultiSelect {
                    Color.clear
                        .contentShape(Rectangle())
                        .onTapGesture {
                            data.actions.toggleSelect(data.entry)
                        }
                }
            }
        }
        .offset(y: (data.animateEntrance && !didCheckEntrance) ? 12 : (entranceAppeared ? 0 : 12))
        .opacity((data.animateEntrance && !didCheckEntrance) ? 0 : (entranceAppeared ? 1 : 0))
        .onAppear {
            guard data.animateEntrance, !didCheckEntrance else { return }
            didCheckEntrance = true
            entranceAppeared = false
            withAnimation(.timingCurve(0.22, 1.0, 0.36, 1.0, duration: 0.26)) {
                entranceAppeared = true
            }
            data.actions.entranceAnimated(entryId: data.entry.id)
        }
    }
}

struct TranscriptRowContentView: View {
    @MainActor static let linkDetector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue)

    private final class UserBubbleAttrBox: NSObject {
        let source: String
        let value: AttributedString
        init(source: String, value: AttributedString) {
            self.source = source
            self.value = value
        }
    }

    @MainActor private static let userBubbleAttrCache: NSCache<NSString, UserBubbleAttrBox> = {
        let c = NSCache<NSString, UserBubbleAttrBox>()
        c.countLimit = 256
        return c
    }()

    let data: TranscriptRowPayload
    let isMessageLike: Bool

    @Environment(\.colorScheme) private var scheme
    @Environment(\.botTint) private var botTint

    private var resolvedAuthorTint: BotTint? {
        guard data.isGroup, let speaker = data.authorAgent else { return nil }
        let pair = BotHueTokens.forAgent(speaker, isDark: scheme == .dark)
        return BotTint(hueId: pair.id, strong: pair.strong, onSolid: pair.onSolid, pale: pair.pale, enabled: true)
    }

    private var p: RokBotPalette { RokBotPalette.forScheme(scheme) }
    @inline(__always) private var entry: TranscriptEntry { data.entry }
    @inline(__always) private var agent: AgentSummary? { data.agent }
    @inline(__always) private var authorAgent: AgentSummary? { data.authorAgent }
    @inline(__always) private var quotedEntry: TranscriptEntry? { data.quotedEntry }
    @inline(__always) private var knownBots: [AgentSummary] { data.knownBots }
    @inline(__always) private var globalStyle: BotAvatarStyle { data.globalStyle }
    @inline(__always) private var isGroup: Bool { data.isGroup }
    @inline(__always) private var isFirstInRun: Bool { data.isFirstInRun }
    @inline(__always) private var isLastInRun: Bool { data.isLastInRun }
    @inline(__always) private var showGroupAuthor: Bool { data.showGroupAuthor }
    @inline(__always) private var toolResult: TranscriptEntry? { data.toolResult }
    @inline(__always) private var pendingApprovalsCount: Int { data.pendingApprovalsCount }
    @inline(__always) private var isResolvingApproval: Bool { data.isResolvingApproval }
    @inline(__always) private var approvalError: String? { data.approvalError }
    @inline(__always) private var gestureCoordinator: ChatGestureCoordinator? { data.gestureCoordinator }
    @inline(__always) private var findQuery: String { data.findQuery }
    @inline(__always) private var isActiveFindEntry: Bool { data.isActiveFindEntry }
    @inline(__always) private var activeFindOccurrence: Int { data.activeFindOccurrence }
    @inline(__always) private var vm: ChatViewModel { data.vm }
    @inline(__always) private var http: RokBotHTTPClient { data.http }
    @inline(__always) private var actions: TranscriptRowActionHandler { data.actions }

    private var userBubbleShape: UnevenRoundedRectangle {
        UnevenRoundedRectangle(
            topLeadingRadius: 20,
            bottomLeadingRadius: 20,
            bottomTrailingRadius: isLastInRun ? 20 : 8,
            topTrailingRadius: isFirstInRun ? 20 : 8,
            style: .continuous
        )
    }

    private var assistantBubbleShape: UnevenRoundedRectangle {
        UnevenRoundedRectangle(
            topLeadingRadius: isFirstInRun ? 20 : 8,
            bottomLeadingRadius: isLastInRun ? 20 : 8,
            bottomTrailingRadius: 20,
            topTrailingRadius: 20,
            style: .continuous
        )
    }

    var body: some View {
        if let receipt = entry.voiceCallReceipt {
            VoiceCallReceiptCard(receipt: receipt) {
                actions.openVoiceReceipt(receipt)
            }
        } else {
            switch entry.kind {
            case "reasoning":
                ReasoningCard(entry: entry, palette: p)
            case "tool-call":
                ToolCallCard(
                    entry: entry,
                    result: toolResult,
                    agentId: vm.agentId,
                    http: http,
                    palette: p,
                    onOpenImage: { att, img in actions.openImage(entryId: entry.id, attachment: att, tappedImage: img) }
                )
            case "approval":
                if let apr = entry.approval {
                    ApprovalCard(
                        approval: apr,
                        pendingCount: pendingApprovalsCount,
                        isBusy: isResolvingApproval,
                        inlineError: approvalError,
                        palette: p,
                        onResolve: { decision in await actions.resolveApproval(entry, decision: decision) },
                        onResolveAll: { decision in await actions.resolveAllApprovals(decision: decision) },
                        onSubmitSecret: { secret in await vm.submitSecret(entry, value: secret) },
                        onExpire: { actions.expireApproval(entryId: entry.id) },
                        onOpenDetail: { actions.openApprovalDetail(apr) }
                    )
                }
            case "form":
                if let form = entry.form {
                    InteractiveFormCard(
                        entryId: entry.id,
                        form: form,
                        raw: entry.raw,
                        vm: vm,
                        palette: p,
                        onRespondWidget: { val in await actions.respondWidget(entry, value: val) },
                        onDismiss: { await actions.dismissWidget(entry) },
                        onSubmitForm: { vals in await actions.submitForm(entry, values: vals) }
                    )
                }
            case "routine-suggestion":
                if let suggestion = entry.routineSuggestion {
                    RoutineSuggestionCard(
                        suggestion: suggestion,
                        palette: p,
                        onAccept: { await vm.acceptRoutineSuggestion(entry) },
                        onDismiss: { await vm.dismissRoutineSuggestion(entry) }
                    )
                }
            case "handoff":
                BoxHandoffCard(
                    reason: entry.handoffReason ?? L10n.t("接管电脑", "Take over computer"),
                    previewDataUrl: entry.handoffPreviewDataUrl,
                    palette: p,
                    onTap: { actions.takeOverComputer() }
                )
            case "subagent":
                AgentCommChip(
                    entry: entry,
                    knownBots: knownBots,
                    globalStyle: globalStyle,
                    http: http,
                    palette: p,
                    onOpenExchange: { peerId in actions.openExchange(peerId) }
                )
            case "context-compaction":
                HStack(spacing: 10) {
                    Rectangle().fill(p.border).frame(height: 1)
                    Text(L10n.t("上下文已压缩", "Context compacted"))
                        .font(.system(size: 12))
                        .foregroundStyle(p.textMuted)
                    Rectangle().fill(p.border).frame(height: 1)
                }
                .padding(.vertical, 6)
            case "turn-ended":
                if entry.turnStatus == "error" {
                    HStack(spacing: 6) {
                        Image(systemName: "exclamationmark.triangle.fill")
                        Text(entry.turnError ?? L10n.t("生成出错", "Run error"))
                    }
                    .font(.system(size: 13))
                    .foregroundStyle(p.danger)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(p.danger.opacity(0.1))
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                }
            case "user-attachment":
                HStack {
                    Spacer(minLength: 44)
                    AttachmentBubbleList(
                        attachments: entry.attachments,
                        agentId: vm.agentId,
                        entryId: entry.id,
                        isUser: true,
                        isVoiceMemoMessage: entry.voiceMemo,
                        http: http,
                        palette: p,
                        fallbackTranscript: entry.voiceMemo ? entry.content : nil,
                        onLongPress: isMessageLike ? { actions.longPress(entryId: entry.id) } : nil,
                        gestureCoordinator: gestureCoordinator,
                        onMediaDragActive: { active in actions.mediaDragActive(active) },
                        onOpenImage: { att, img in actions.openImage(entryId: entry.id, attachment: att, tappedImage: img) }
                    )
                }
            default:
                messageBubble
            }
        }
    }

    @ViewBuilder
    private func replyToQuotePill(replyId: String, isUser: Bool) -> some View {
        let excerpt: String = {
            if let q = quotedEntry {
                let cleaned = TranscriptNormaliser.stripMarkdownForPreview(q.content ?? "")
                if !cleaned.isEmpty { return cleaned }
                if let att = q.attachments.first { return "📎 \(att.name)" }
            }
            return L10n.t("引用消息", "Quoted message")
        }()
        let barColor = botTint.enabled ? botTint.strong : p.blueAccent

        Button {
            RokBotHaptics.tick()
            actions.tapReplyQuote(replyId)
        } label: {
            HStack(spacing: 6) {
                RoundedRectangle(cornerRadius: 1.5)
                    .fill(barColor)
                    .frame(width: 2.5, height: 16)
                Text(excerpt)
                    .font(.system(size: 12.5))
                    .foregroundStyle(p.textSecondary)
                    .lineLimit(1)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .frame(maxWidth: 252, alignment: .leading)
            .background(p.bgSurface2)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder
    private func linkPreviewsSection(for text: String) -> some View {
        if !entry.isStreaming {
            let urls = LinkPreviewExtractor.extractUrls(from: text, maxCount: 3)
            if !urls.isEmpty {
                let isLone = urls.count == 1 && text.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: urls[0], with: "").replacingOccurrences(of: "<>", with: "").trimmingCharacters(in: CharacterSet(charactersIn: "[]().,;:!?。，！？ \n\t")).isEmpty
                VStack(spacing: 6) {
                    ForEach(urls, id: \.self) { url in
                        LinkPreviewCardView(url: url, vm: vm, onCopyUrl: { actions.copyUrlToast() }, fallbackToCompactUrl: isLone)
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func userBubbleTextView(_ raw: String, userInk: Color) -> some View {
        let baseAttr: AttributedString = {
            let q = findQuery.trimmingCharacters(in: .whitespacesAndNewlines)
            let botsKey = data.knownBotsHash
            let cacheKey: NSString? = (!isActiveFindEntry && raw.count <= 2000)
                ? "\(p.isDark ? 1 : 0)|\(botsKey)|\(q)|\(raw.count):\(MarkdownBlockParser.fastHash64(raw))" as NSString
                : nil
            if let cacheKey, let hit = Self.userBubbleAttrCache.object(forKey: cacheKey), hit.source == raw {
                return hit.value
            }
            var a = AttributedString(raw)
            a.foregroundColor = userInk
            if raw.contains("://") || raw.contains("www."), let detector = Self.linkDetector {
                let ns = raw as NSString
                let matches = detector.matches(in: raw, range: NSRange(location: 0, length: ns.length))
                for match in matches {
                    guard let url = match.url,
                          let strRange = Range(match.range, in: raw),
                          let attrRange = Range(strRange, in: a) else { continue }
                    a[attrRange].link = url
                    a[attrRange].underlineStyle = .single
                    a[attrRange].foregroundColor = userInk
                }
            }
            if !knownBots.isEmpty && raw.contains("@") {
                a = InlineBotMentionHelper.applyBotMentions(to: a, knownBots: knownBots, isDark: p.isDark)
            }
            if !q.isEmpty {
                a = RokBotFindHighlightHelper.apply(
                    to: a,
                    query: q,
                    isActiveEntry: isActiveFindEntry,
                    activeOccurrence: activeFindOccurrence
                )
            }
            if let cacheKey {
                Self.userBubbleAttrCache.setObject(UserBubbleAttrBox(source: raw, value: a), forKey: cacheKey)
            }
            return a
        }()

        Text(baseAttr)
            .font(.system(size: 17.5))
            .lineSpacing(5)
            .foregroundStyle(userInk)
            .environment(\.openURL, OpenURLAction { url in
                if url.scheme == InlineBotMentionHelper.scheme,
                   let host = url.host?.removingPercentEncoding,
                   let bot = knownBots.first(where: { $0.id == host }) {
                    RokBotHaptics.lightClick()
                    actions.tapBotChip(bot)
                    return .handled
                }
                if let canvasId = CanvasLinkExtractor.extractCanvasId(from: url) {
                    RokBotHaptics.lightClick()
                    NotificationCenter.default.post(name: .rokbotOpenCanvasLink, object: canvasId)
                    return .handled
                }
                return .systemAction
            })
    }

    @ViewBuilder
    private func assistantProseAndTables(text: String, mdAccent: Color) -> some View {
        let isCacheable = !entry.isStreaming
        let segments = MarkdownBlockParser.segmentBlocks(from: text, cacheable: isCacheable)
        if segments.isEmpty && entry.isStreaming {
            MarkdownRenderer(
                text: text,
                textColor: p.assistantBubbleText,
                accentColor: mdAccent,
                surfaceColor: p.bgSurface2,
                borderColor: p.border,
                findQuery: findQuery,
                isActiveFindEntry: isActiveFindEntry,
                activeFindOccurrence: activeFindOccurrence,
                knownBots: knownBots,
                wrapContentWidth: true,
                onTapBotMention: { bot in actions.tapBotChip(bot) },
                onOpenDeepLink: { url in actions.openDeepLink(url) },
                onTableDragActive: { active in actions.tableDragActive(active) },
                cacheable: false
            )
            .padding(.horizontal, 15)
            .padding(.vertical, 11)
            .background(p.assistantBubble)
            .clipShape(assistantBubbleShape)
        } else {
            ForEach(Array(segments.enumerated()), id: \.offset) { _, seg in
                switch seg {
                case .prose(_, let blocks):
                    MarkdownRenderer(
                        text: text,
                        preparsedBlocks: blocks,
                        textColor: p.assistantBubbleText,
                        accentColor: mdAccent,
                        surfaceColor: p.bgSurface2,
                        borderColor: p.border,
                        findQuery: findQuery,
                        isActiveFindEntry: isActiveFindEntry,
                        activeFindOccurrence: activeFindOccurrence,
                        knownBots: knownBots,
                        wrapContentWidth: true,
                        onTapBotMention: { bot in actions.tapBotChip(bot) },
                        onOpenDeepLink: { url in actions.openDeepLink(url) },
                        onTableDragActive: { active in actions.tableDragActive(active) },
                        cacheable: isCacheable
                    )
                    .padding(.horizontal, 15)
                    .padding(.vertical, 11)
                    .background(p.assistantBubble)
                    .clipShape(assistantBubbleShape)
                case .table(_, let headers, let alignments, let rows):
                    StandaloneMarkdownTableCard(
                        headers: headers,
                        alignments: alignments,
                        rows: rows,
                        textColor: p.assistantBubbleText,
                        accentColor: mdAccent,
                        palette: p,
                        findQuery: findQuery,
                        isActiveFindEntry: isActiveFindEntry,
                        activeFindOccurrence: activeFindOccurrence,
                        onTableDragActive: { active in actions.tableDragActive(active) }
                    )
                }
            }
        }
    }

    @ViewBuilder
    private func canvasPreviewSection(for text: String) -> some View {
        if !entry.isStreaming {
            RichCardRouter(text: text, raw: entry.raw, palette: p)
            let canvasRefs = CanvasLinkExtractor.extractRefs(from: text, raw: entry.raw)
            if !canvasRefs.isEmpty {
                ForEach(canvasRefs) { ref in
                    CanvasPreviewCard(ref: ref, http: http, palette: p)
                        .padding(.top, 2)
                }
            }
        }
    }

    @ViewBuilder
    private var messageBubble: some View {
        let isUser = entry.role == "user"
        let text = entry.content ?? ""
        let userBg = botTint.enabled ? botTint.strong : p.userBubble
        let userInk = botTint.enabled ? botTint.onSolid : p.userBubbleText
        let mdAccent = botTint.enabled ? botTint.strong : p.blueAccent
        let imageAtts = entry.attachments.filter { attachmentKindResolved($0) == "image" }
        let nonImageAtts = entry.attachments.filter { attachmentKindResolved($0) != "image" }

        if isUser {
            HStack {
                Spacer(minLength: 44)
                VStack(alignment: .trailing, spacing: 8) {
                    if let rid = entry.replyTo, !rid.isEmpty {
                        replyToQuotePill(replyId: rid, isUser: true)
                    }

                    if entry.voiceMemo {
                        let audioAtt = nonImageAtts.first(where: { attachmentKindResolved($0) == "audio" })
                        let otherAtts = nonImageAtts.filter { attachmentKindResolved($0) != "audio" }
                        VoiceMemoPellet(
                            att: audioAtt,
                            agentId: vm.agentId,
                            entryId: entry.id,
                            isUser: true,
                            http: http,
                            palette: p,
                            fallbackTranscript: text,
                            onLongPress: isMessageLike ? { actions.longPress(entryId: entry.id) } : nil
                        )
                        if !otherAtts.isEmpty {
                            AttachmentBubbleList(
                                attachments: otherAtts,
                                agentId: vm.agentId,
                                isUser: true,
                                isVoiceMemoMessage: false,
                                http: http,
                                palette: p,
                                onLongPress: isMessageLike ? { actions.longPress(entryId: entry.id) } : nil,
                                onOpenImage: { att, img in actions.openImage(entryId: entry.id, attachment: att, tappedImage: img) }
                            )
                        }
                    } else {
                        if !nonImageAtts.isEmpty {
                            AttachmentBubbleList(
                                attachments: nonImageAtts,
                                agentId: vm.agentId,
                                isUser: true,
                                isVoiceMemoMessage: false,
                                http: http,
                                palette: p,
                                fallbackTranscript: nil,
                                onLongPress: isMessageLike ? { actions.longPress(entryId: entry.id) } : nil,
                                onOpenImage: { att, img in actions.openImage(entryId: entry.id, attachment: att, tappedImage: img) }
                            )
                        }

                        if !text.isEmpty {
                            userBubbleTextView(text, userInk: userInk)
                                .padding(.horizontal, 15)
                                .padding(.vertical, 10)
                                .background(userBg)
                                .clipShape(userBubbleShape)
                        }
                    }

                    if !imageAtts.isEmpty {
                        AttachmentBubbleList(
                            attachments: imageAtts,
                            agentId: vm.agentId,
                            isUser: true,
                            http: http,
                            palette: p,
                            onMediaDragActive: { active in actions.mediaDragActive(active) },
                            onOpenImage: { att, img in actions.openImage(entryId: entry.id, attachment: att, tappedImage: img) }
                        )
                        .padding(.top, text.isEmpty ? 0 : 2)
                    }

                    if entry.editedAtMs != nil {
                        Text(L10n.t("已编辑", "Edited"))
                            .font(.system(size: 10.5))
                            .foregroundStyle(p.textMuted)
                    }
                    linkPreviewsSection(for: text)
                    if entry.localSendStatus == .failed {
                        Button { actions.retryFailed(entry) } label: {
                            HStack(spacing: 4) {
                                Image(systemName: "exclamationmark.triangle.fill")
                                Text(L10n.t("点按重试", "Tap to retry"))
                            }
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(p.danger)
                        }
                    }
                }
            }
        } else if isGroup {
            HStack {
                VStack(alignment: .leading, spacing: 4) {
                    if showGroupAuthor, let speakerName = authorAgent?.name ?? entry.author?.name ?? entry.senderName, !speakerName.isEmpty {
                        let headerContent = HStack(spacing: 6) {
                            if let authorAgent {
                                AgentAvatarView(
                                    agent: authorAgent,
                                    size: 20,
                                    showRunningDot: false,
                                    globalStyle: globalStyle,
                                    http: http,
                                    livingState: .idle
                                )
                            } else if let author = entry.author {
                                RokBotLivingAvatar(
                                    style: globalStyle,
                                    seed: author.id,
                                    name: speakerName,
                                    size: 20
                                )
                            }
                            Text(speakerName)
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(resolvedAuthorTint?.strong ?? p.textSecondary)
                        }
                        .padding(.leading, 2)
                        if let authorAgent {
                            Button {
                                actions.tapMemberAvatar(authorAgent)
                            } label: {
                                headerContent
                            }
                            .buttonStyle(.plain)
                        } else {
                            headerContent
                        }
                    }
                    if let rid = entry.replyTo, !rid.isEmpty {
                        replyToQuotePill(replyId: rid, isUser: false)
                    }
                    if entry.voiceMemo {
                        let audioAtt = nonImageAtts.first(where: { attachmentKindResolved($0) == "audio" })
                        let otherAtts = nonImageAtts.filter { attachmentKindResolved($0) != "audio" }
                        VoiceMemoPellet(
                            att: audioAtt,
                            agentId: vm.agentId,
                            entryId: entry.id,
                            isUser: false,
                            http: http,
                            palette: p,
                            fallbackTranscript: text,
                            onLongPress: isMessageLike ? { actions.longPress(entryId: entry.id) } : nil
                        )
                        if !otherAtts.isEmpty {
                            AttachmentBubbleList(
                                attachments: otherAtts,
                                agentId: vm.agentId,
                                isUser: false,
                                isVoiceMemoMessage: false,
                                http: http,
                                palette: p,
                                onLongPress: isMessageLike ? { actions.longPress(entryId: entry.id) } : nil,
                                onOpenImage: { att, img in actions.openImage(entryId: entry.id, attachment: att, tappedImage: img) }
                            )
                        }
                    } else {
                        if !nonImageAtts.isEmpty {
                            AttachmentBubbleList(
                                attachments: nonImageAtts,
                                agentId: vm.agentId,
                                isUser: false,
                                isVoiceMemoMessage: false,
                                http: http,
                                palette: p,
                                fallbackTranscript: nil,
                                onLongPress: isMessageLike ? { actions.longPress(entryId: entry.id) } : nil,
                                onOpenImage: { att, img in actions.openImage(entryId: entry.id, attachment: att, tappedImage: img) }
                            )
                        }
                        assistantProseAndTables(text: text, mdAccent: resolvedAuthorTint?.strong ?? p.blueAccent)
                    }
                    if !imageAtts.isEmpty {
                        AttachmentBubbleList(
                            attachments: imageAtts,
                            agentId: vm.agentId,
                            isUser: false,
                            http: http,
                            palette: p,
                            onMediaDragActive: { active in actions.mediaDragActive(active) },
                            onOpenImage: { att, img in actions.openImage(entryId: entry.id, attachment: att, tappedImage: img) }
                        )
                        .padding(.top, 2)
                    }
                    linkPreviewsSection(for: text)
                    canvasPreviewSection(for: text)
                }
                Spacer(minLength: 44)
            }
        } else {
            HStack {
                VStack(alignment: .leading, spacing: 4) {
                    if let rid = entry.replyTo, !rid.isEmpty {
                        replyToQuotePill(replyId: rid, isUser: false)
                    }
                    if entry.voiceMemo {
                        let audioAtt = nonImageAtts.first(where: { attachmentKindResolved($0) == "audio" })
                        let otherAtts = nonImageAtts.filter { attachmentKindResolved($0) != "audio" }
                        VoiceMemoPellet(
                            att: audioAtt,
                            agentId: vm.agentId,
                            entryId: entry.id,
                            isUser: false,
                            http: http,
                            palette: p,
                            fallbackTranscript: text,
                            onLongPress: isMessageLike ? { actions.longPress(entryId: entry.id) } : nil
                        )
                        if !otherAtts.isEmpty {
                            AttachmentBubbleList(
                                attachments: otherAtts,
                                agentId: vm.agentId,
                                isUser: false,
                                isVoiceMemoMessage: false,
                                http: http,
                                palette: p,
                                onLongPress: isMessageLike ? { actions.longPress(entryId: entry.id) } : nil,
                                onOpenImage: { att, img in actions.openImage(entryId: entry.id, attachment: att, tappedImage: img) }
                            )
                        }
                    } else {
                        if !nonImageAtts.isEmpty {
                            AttachmentBubbleList(
                                attachments: nonImageAtts,
                                agentId: vm.agentId,
                                isUser: false,
                                isVoiceMemoMessage: false,
                                http: http,
                                palette: p,
                                fallbackTranscript: nil,
                                onLongPress: isMessageLike ? { actions.longPress(entryId: entry.id) } : nil,
                                onOpenImage: { att, img in actions.openImage(entryId: entry.id, attachment: att, tappedImage: img) }
                            )
                        }
                        assistantProseAndTables(text: text, mdAccent: mdAccent)
                    }
                    if !imageAtts.isEmpty {
                        AttachmentBubbleList(
                            attachments: imageAtts,
                            agentId: vm.agentId,
                            isUser: false,
                            http: http,
                            palette: p,
                            onMediaDragActive: { active in actions.mediaDragActive(active) },
                            onOpenImage: { att, img in actions.openImage(entryId: entry.id, attachment: att, tappedImage: img) }
                        )
                        .padding(.top, 2)
                    }
                    linkPreviewsSection(for: text)
                    canvasPreviewSection(for: text)
                }
                Spacer(minLength: 44)
            }
        }
    }
}

