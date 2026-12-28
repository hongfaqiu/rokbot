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


@MainActor
@Observable
final class ChatScreenController {
    static let unreadUpperMiddleAnchor = UnitPoint(x: 0.5, y: 0.28)

    @ObservationIgnored let agentId: String
    @ObservationIgnored let session: AppSessionViewModel
    @ObservationIgnored let onBack: () -> Void
    @ObservationIgnored let onOpenDetail: (String) -> Void
    @ObservationIgnored let ui = ChatUIState()
    @ObservationIgnored let presentations = ChatPresentationState()
    @ObservationIgnored lazy var rowActions = TranscriptRowActionHandler(controller: self)

    var vm: ChatViewModel

    init(
        agentId: String,
        session: AppSessionViewModel,
        onBack: @escaping () -> Void,
        onOpenDetail: @escaping (String) -> Void
    ) {
        self.agentId = agentId
        self.session = session
        self.onBack = onBack
        self.onOpenDetail = onOpenDetail
        self.vm = ChatViewModel(agentId: agentId, session: session)
    }

    var agent: AgentSummary? { session.home.agent(for: agentId) }
    @inline(never) var lastEntryId: String? { vm.entries.last?.id }

    var otherUnreadCount: Int {
        session.home.agents.filter {
            !$0.isHiddenFromSidebar && $0.id != agentId && HomeArrangement.matchesUnreadFilter($0, filter: .unread)
        }.count
    }

    var resolvedActiveProgress: AgentActiveProgress? {
        vm.activeProgress ?? agent?.activeProgress
    }

    var isAgentActiveRunning: Bool {
        vm.isRunning || (agent?.isRunning ?? false) || (agent?.isComposingMessage ?? false)
    }

    var hasActiveBackgroundWorkers: Bool {
        guard let prog = resolvedActiveProgress else { return false }
        if max(0, prog.runningWorkers) + max(0, prog.runningJobs) > 0 { return true }
        if !prog.workersPreview.isEmpty { return true }
        if prog.phase?.lowercased() == "working",
           prog.lane?.lowercased() == "worker" || prog.kind?.lowercased() == "workers" {
            return true
        }
        return false
    }

    var headerBotLivingState: BotLivingState {
        if isAgentActiveRunning {
            if vm.isStreamingAssistantText { return .streaming }
            if let tool = vm.activeToolName?.lowercased(), !tool.isEmpty {
                if tool.contains("search") || tool.contains("grep") || tool.contains("fetch") || tool.contains("web") {
                    return .searching
                }
                return .thinking
            }
            if agent?.pendingAction != nil || agent?.awaitingUserResponse == true {
                return .waiting
            }
            return .thinking
        }
        if ui.headerFinishedHold { return .finished }
        return .idle
    }

    var shouldShowTaskCapsule: Bool {
        if vm.activeBackgroundTasks > 0 || hasActiveBackgroundWorkers { return true }
        if let prog = resolvedActiveProgress {
            if prog.pendingApprovals > 0 || prog.planStatus == "awaiting_approval" || prog.goalStatus == "blocked" || prog.goalStatus == "active" {
                return true
            }
            if prog.open > 0 || prog.blocked > 0 || prog.phase == "background" || prog.phase == "scheduled" {
                return true
            }
        }
        return false
    }

    var currentUnreadAnchorKey: String? {
        guard let firstNewId = vm.firstNewEntryId else { return nil }
        return "\(agentId)::\(firstNewId)"
    }

    var canShowJumpToUnreadAnchor: Bool {
        guard let anchorKey = currentUnreadAnchorKey,
              ui.seenUnreadAnchorKey != anchorKey,
              !ui.unreadDividerVisible,
              !vm.isMultiSelectMode,
              !ui.showFindBar else {
            return false
        }
        return true
    }

    var resolvedTaskHeadline: String {
        let prog = resolvedActiveProgress
        let fallbackHint = session.lastUserTaskHints[agentId]
        let formatted = TaskDescriptionFormatter.formatProgressHeadlineAndDetail(
            progress: prog,
            fallbackUserTask: fallbackHint,
            isRunning: isAgentActiveRunning,
            isChinese: L10n.isChinese
        )
        if !formatted.headline.isEmpty {
            return formatted.headline
        }
        if let txt = TaskDescriptionFormatter.cleanNaturalTaskText(vm.taskProgressText, isChinese: L10n.isChinese) {
            return txt
        }
        return L10n.t("正在处理你的请求", "Working on your request")
    }

    var resolvedTaskSubtitle: String {
        if let prog = resolvedActiveProgress {
            if prog.planStatus == "awaiting_approval" {
                return L10n.t("待你确认 · 计划评审", "Needs you · Plan review")
            }
            if prog.pendingApprovals > 0 {
                return L10n.t("待确认 (\(prog.pendingApprovals))", "Needs approval (\(prog.pendingApprovals))")
            }
            if prog.goalStatus == "blocked" {
                return L10n.t("任务受阻", "Goal blocked")
            }
            let bgTotal = max(0, prog.runningWorkers) + max(0, prog.runningJobs)
            if prog.lane == "worker" || (bgTotal > 0 && !isAgentActiveRunning) {
                return L10n.t("后台处理中 · 主聊可用", "Background · Chat ready")
            }
            if bgTotal > 0 && isAgentActiveRunning {
                return L10n.t("多路并行处理", "Main + Background")
            }
            if let maxR = prog.goalMaxRounds, maxR > 0, prog.goalStatus == "active" {
                return L10n.t("推进目标", "Working on goal")
            }
            if TaskDescriptionFormatter.hasGenuineOpenTaskRatio(done: prog.done, total: prog.total, open: TaskDescriptionFormatter.effectiveOpenCount(for: prog)) {
                return "\(prog.done)/\(prog.total) · \(isAgentActiveRunning ? L10n.t("处理中", "Working") : L10n.t("任务进度", "Progress"))"
            }
        }
        if isAgentActiveRunning {
            return "• \(L10n.t("处理中", "Working"))"
        }
        return L10n.t("任务进度", "Task progress")
    }

    var isInteractivePopEnabled: Bool {
        ui.overlayEntryId == nil
            && !(session.isVoiceCallPresented && session.isVoiceCallExpanded)
            && presentations.lightboxSession == nil
            && !ui.showFindBar
            && !presentations.showTaskProgressCard
            && !ui.isHoldDictating
            && !ui.isTableDragActive
            && !ui.isMediaDragActive
    }

    var effectiveGhostCompletion: String {
        guard !ui.composerHasMarkedText else { return "" }
        return vm.ghostCompletion ?? ""
    }

    var activeMentionTrigger: (prefix: String, query: String)? {
        guard let result = BotMentionBoundaryHelper.activeMentionQuery(in: vm.composerText, caretUTF16Offset: ui.composerCaretOffset) else {
            return nil
        }
        return ("@", result.query)
    }

    var activeSlashQuery: String? {
        let trimmed = vm.composerText.trimmingCharacters(in: .whitespaces)
        guard trimmed.hasPrefix("/"), !trimmed.contains(" "), !trimmed.contains("\n") else { return nil }
        return String(trimmed.dropFirst()).lowercased()
    }

    var emptyModeChips: [ComposerSuggestionChip] {
        guard ui.suggestionSettings.enabled else { return [] }
        var out: [ComposerSuggestionChip] = []
        var seen = Set<String>()

        let phrasesFromVM = vm.suggestions.filter { $0.kind == "phrase" || $0.kind == "quick_phrase" }.map(\.text)
        let phrasesFromSettings = ui.suggestionSettings.quickPhrases.map(\.text)
        for raw in (phrasesFromVM.isEmpty ? phrasesFromSettings : phrasesFromVM) {
            let clean = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            if !clean.isEmpty && seen.insert(clean).inserted {
                out.append(.init(id: "p-\(clean)", text: clean, kind: .phrase))
            }
        }

        if !isAgentActiveRunning && ui.suggestionSettings.aiEnabled {
            var count = 0
            for chip in vm.suggestions where chip.kind != "phrase" && chip.kind != "quick_phrase" {
                let clean = chip.text.trimmingCharacters(in: .whitespacesAndNewlines)
                if clean.isEmpty || GhostCompletionHelper.isAssistantOfferPhrase(clean) { continue }
                if seen.insert(clean).inserted {
                    out.append(.init(id: "ai-\(clean)", text: clean, kind: chip.kind == "frequent" ? .frequent : .ai))
                    count += 1
                    if count >= 3 { break }
                }
            }
        }
        return out
    }

    var localMatchChips: [ComposerSuggestionChip] {
        guard ui.suggestionSettings.enabled, ui.suggestionSettings.localCompletionEnabled else { return [] }
        let q = vm.composerText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty, effectiveGhostCompletion.isEmpty else { return [] }
        var pool: [String] = []
        var seen = Set<String>()
        for s in ui.suggestionSettings.quickPhrases.map(\.text) + vm.completionCandidates + vm.suggestions.map(\.text) {
            let clean = s.trimmingCharacters(in: .whitespacesAndNewlines)
            if !clean.isEmpty && seen.insert(clean).inserted { pool.append(clean) }
        }
        let lowerQ = q.lowercased()
        var prefix: [String] = []
        var substr: [String] = []
        var fuzzy: [String] = []
        for cand in pool {
            let lowerC = cand.lowercased()
            if lowerC == lowerQ { continue }
            if lowerC.hasPrefix(lowerQ) { prefix.append(cand) }
            else if lowerC.contains(lowerQ) { substr.append(cand) }
            else if isOrderedFuzzyMatch(query: lowerQ, target: lowerC) { fuzzy.append(cand) }
        }
        return (prefix + substr + fuzzy).prefix(3).map {
            ComposerSuggestionChip(id: "lm-\($0)", text: $0, kind: .localMatch)
        }
    }

    var hasFloatingComposerOverlay: Bool {
        let showGhost = !effectiveGhostCompletion.isEmpty && !ui.isEditingMessage
        let showStrip = !ui.isEditingMessage && shouldShowSuggestionsStrip
        return activeMentionTrigger != nil || activeSlashQuery != nil || showGhost || showStrip
    }

    var shouldShowSuggestionsStrip: Bool {
        guard ui.composerFocused, !ui.suppressSuggestionsUntilRefocus, activeMentionTrigger == nil else { return false }
        if vm.composerText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            let showShimmer = ui.showSuggestionSkeletons && ui.suggestionSettings.aiEnabled && !isAgentActiveRunning && !vm.entries.isEmpty
            return !vm.isSuggestionsDismissed && ui.suggestionSettings.enabled && (!emptyModeChips.isEmpty || showShimmer)
        }
        return vm.composerText != ui.dismissedMatchDraft && !localMatchChips.isEmpty
    }

    var isComposerTextSingleLine: Bool {
        let text = vm.composerText
        guard !text.contains("\n"), !text.isEmpty else { return !text.contains("\n") }
        let width = (text as NSString).size(withAttributes: [.font: UIFont.systemFont(ofSize: RokBotType.inputSize)]).width
        return width + 18 < max(80, ui.composerTextFieldWidth)
    }

    var findMatches: [ChatFindMatch] {
        let q = ui.findQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        guard ui.showFindBar, !q.isEmpty else { return [] }
        let cache = ui.findMatchesCache
        if cache.showFindBar == ui.showFindBar
            && cache.query == q
            && cache.entriesRevision == vm.entriesRevision
            && cache.searchHitsCount == vm.searchHits.count {
            return cache.matches
        }
        var localMatches: [ChatFindMatch] = []
        var localIds = Set<String>()
        for entry in vm.visibleEntries {
            localIds.insert(entry.id)
            let searchable = searchableText(for: entry)
            guard !searchable.isEmpty else { continue }
            var searchStart = searchable.startIndex
            var occ = 0
            while searchStart < searchable.endIndex,
                  let range = searchable.range(of: q, options: [.caseInsensitive, .diacriticInsensitive], range: searchStart..<searchable.endIndex) {
                localMatches.append(ChatFindMatch(entryId: entry.id, occurrenceInEntry: occ, isRemoteOlder: false))
                occ += 1
                searchStart = range.upperBound
            }
        }
        var out = Array(localMatches.reversed())
        var seenRemote = Set<String>()
        for hit in vm.searchHits {
            guard let eid = hit.entryId, !eid.isEmpty, !localIds.contains(eid), seenRemote.insert(eid).inserted else { continue }
            out.append(ChatFindMatch(entryId: eid, occurrenceInEntry: 0, isRemoteOlder: true))
        }
        cache.showFindBar = ui.showFindBar
        cache.query = q
        cache.entriesRevision = vm.entriesRevision
        cache.searchHitsCount = vm.searchHits.count
        cache.matches = out
        return out
    }

    var activeFindMatch: ChatFindMatch? {
        guard !findMatches.isEmpty else { return nil }
        let idx = min(max(0, ui.findMatchIndex), findMatches.count - 1)
        return findMatches[idx]
    }

    static func computeKnownBotsHash(_ bots: [AgentSummary]) -> Int {
        var hasher = Hasher()
        hasher.combine(bots.count)
        for b in bots {
            hasher.combine(b.id)
            hasher.combine(b.avatarUrl ?? "")
            hasher.combine(b.avatarVersion ?? "")
            hasher.combine(b.avatarDataUrl?.count ?? 0)
        }
        return hasher.finalize()
    }

    func cuaAttachments(for entry: TranscriptEntry, seenCallIds: inout Set<String>) -> [AttachmentRef] {
        var found: [AttachmentRef] = []
        var seenKeys = Set<String>()

        func appendIfNew(_ att: AttachmentRef) {
            let key = att.path ?? att.dataUrl ?? att.id
            guard seenKeys.insert(key).inserted else { return }
            found.append(att)
        }

        for att in entry.attachments where attachmentKindResolved(att) == "image" {
            appendIfNew(att)
        }
        if entry.kind == "tool-call", let callId = entry.toolCallId, !callId.isEmpty {
            seenCallIds.insert(callId)
            if let res = vm.toolResultsByCallId[callId] {
                for att in res.attachments where attachmentKindResolved(att) == "image" {
                    appendIfNew(att)
                }
                if let out = res.toolOutput, out.contains("data:image/") {
                    appendIfNew(AttachmentRef(
                        kind: "image",
                        name: "\(entry.toolName ?? "cua").png",
                        dataUrl: out.trimmingCharacters(in: .whitespacesAndNewlines)
                    ))
                }
            }
        } else if entry.kind == "tool-result" {
            if let callId = entry.toolCallId, seenCallIds.contains(callId) {
                return []
            }
            if let out = entry.toolOutput, out.contains("data:image/") {
                appendIfNew(AttachmentRef(
                    kind: "image",
                    name: "\(entry.toolName ?? "cua").png",
                    dataUrl: out.trimmingCharacters(in: .whitespacesAndNewlines)
                ))
            }
        }
        return found
    }

    func cachedRenderItems(from entries: [TranscriptEntry]) -> (items: [PreparedRenderRow<TranscriptRenderItem>], pendingApprovals: [TranscriptEntry]) {
        let rev = vm.entriesRevision
        if ui.renderItemsCache.hasValue && ui.renderItemsCache.entriesRevision == rev {
            rowActions.updatePendingApprovals(ui.renderItemsCache.pendingApprovals)
            return (ui.renderItemsCache.items, ui.renderItemsCache.pendingApprovals)
        }
        let rawItems = buildRenderItems(from: entries)
        let cal = Calendar.current
        var prepared: [PreparedRenderRow<TranscriptRenderItem>] = []
        prepared.reserveCapacity(rawItems.count)
        for index in rawItems.indices {
            let item = rawItems[index]
            let rep = item.representativeEntry
            let prev = index > 0 ? rawItems[index - 1].representativeEntry : nil
            let next = index + 1 < rawItems.count ? rawItems[index + 1].representativeEntry : nil
            let showTs = shouldShowTimestamp(entry: rep, previous: prev, calendar: cal)
            let tsLabel = showTs ? RokBotDateFormatter.chatSeparator(rep.timestampMs) : nil
            let firstInRun = showTs || !isSameSenderRun(rep, prev)
            let lastInRun = (next.map { shouldShowTimestamp(entry: $0, previous: rep, calendar: cal) } ?? true) || !isSameSenderRun(rep, next)
            let showGroupAuthor = shouldShowGroupAuthor(entry: rep, previous: prev)
            prepared.append(
                PreparedRenderRow(
                    item: item,
                    prevEntry: prev,
                    nextEntry: next,
                    showTs: showTs,
                    timestampLabel: tsLabel,
                    firstInRun: firstInRun,
                    lastInRun: lastInRun,
                    showGroupAuthor: showGroupAuthor
                )
            )
        }
        let pending = entries.filter { $0.kind == "approval" && $0.approval?.status == .pending }
        ui.renderItemsCache.entriesRevision = rev
        ui.renderItemsCache.signature = rev
        ui.renderItemsCache.items = prepared
        ui.renderItemsCache.pendingApprovals = pending
        ui.renderItemsCache.hasValue = true
        rowActions.updatePendingApprovals(pending)
        return (prepared, pending)
    }

    func buildRenderItems(from entries: [TranscriptEntry]) -> [TranscriptRenderItem] {
        var out: [TranscriptRenderItem] = []
        var seenCuaCallIds = Set<String>()
        var i = 0
        while i < entries.count {
            let current = entries[i]
            if current.kind == "tool-call" || current.kind == "tool-result" {
                let mediaAtts = cuaAttachments(for: current, seenCallIds: &seenCuaCallIds)
                if !mediaAtts.isEmpty {
                    out.append(.cuaMedia(id: "cua-\(current.id)", entry: current, attachments: mediaAtts))
                }
                i += 1
            } else if current.kind == "approval", current.approval?.status == .pending {
                var j = i + 1
                while j < entries.count, entries[j].kind == "approval", entries[j].approval?.status == .pending {
                    j += 1
                }
                let slice = Array(entries[i..<j])
                if slice.count >= 2 {
                    out.append(.approvalStack(id: "apstack-\(slice[0].id)", entries: slice))
                } else {
                    out.append(.single(current))
                }
                i = j
            } else {
                out.append(.single(current))
                i += 1
            }
        }
        return out
    }

    func searchableText(for entry: TranscriptEntry) -> String {
        if let receipt = entry.voiceCallReceipt {
            return ([receipt.summary ?? ""] + receipt.turns.map(\.text)).joined(separator: "\n")
        }
        if let apr = entry.approval {
            return [apr.title, apr.subtitle ?? "", apr.detail ?? ""].joined(separator: "\n")
        }
        if let form = entry.form {
            return form.prompt
        }
        if !entry.attachments.isEmpty && (entry.content ?? "").isEmpty {
            return entry.attachments.map(\.name).joined(separator: " ")
        }
        return entry.content ?? ""
    }

    func shouldShowTimestamp(entry: TranscriptEntry, previous: TranscriptEntry?, calendar: Calendar = Calendar.current) -> Bool {
        guard let previous else { return true }
        let d1 = Date(timeIntervalSince1970: previous.timestampMs / 1000)
        let d2 = Date(timeIntervalSince1970: entry.timestampMs / 1000)
        if !calendar.isDate(d1, inSameDayAs: d2) { return true }
        return (entry.timestampMs - previous.timestampMs) > 5 * 60 * 1000
    }

    func isSameSenderRun(_ a: TranscriptEntry, _ b: TranscriptEntry?) -> Bool {
        guard let b else { return false }
        let aIsUser = a.role == "user" || a.kind == "user-attachment"
        let bIsUser = b.role == "user" || b.kind == "user-attachment"
        if aIsUser != bIsUser { return false }
        if a.author?.id != b.author?.id { return false }
        return true
    }

    func shouldShowGroupAuthor(entry: TranscriptEntry, previous: TranscriptEntry?) -> Bool {
        guard let authorId = entry.author?.id else { return false }
        return previous?.author?.id != authorId
    }

    func isOrderedFuzzyMatch(query: String, target: String) -> Bool {
        guard query.count >= 2, query.count < target.count else { return false }
        var qi = query.startIndex
        for ch in target {
            if ch == query[qi] {
                qi = query.index(after: qi)
                if qi == query.endIndex { return true }
            }
        }
        return false
    }

    func loadOlderPreservingPosition(proxy: ScrollViewProxy) async {
        guard !vm.windowReachesBoundary, !vm.isLoadingOlder, !vm.isLoadingInitial else { return }
        let anchorId = vm.visibleEntries.first?.id
        await vm.loadOlderPage()
        if let anchorId,
           vm.visibleEntries.first?.id != anchorId,
           vm.visibleEntries.contains(where: { $0.id == anchorId }) {
            var tx = Transaction()
            tx.disablesAnimations = true
            withTransaction(tx) {
                proxy.scrollTo(anchorId, anchor: .top)
            }
        }
    }

    func resolvedScrollTargetId(for entryId: String) -> String {
        let renderItems = buildRenderItems(from: vm.visibleEntries)
        for item in renderItems {
            switch item {
            case .single(let e):
                if e.id == entryId { return e.id }
            case .cuaMedia(let id, let e, _):
                if e.id == entryId { return id }
            case .approvalStack(_, let list):
                if list.contains(where: { $0.id == entryId }) { return list[0].id }
            }
        }
        return entryId
    }

    func performUnreadAutoJump(unreadId: String, proxy: ScrollViewProxy) {
        ui.autoJumpedUnreadId = unreadId
        ui.seenUnreadAnchorKey = "\(agentId)::\(unreadId)"
        ui.isPinnedToBottom = false
        vm.isReaderPinnedToBottom = false
        let fallbackId = resolvedScrollTargetId(for: unreadId)
        proxy.scrollTo("unread-divider", anchor: Self.unreadUpperMiddleAnchor)
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            if !self.ui.userScrolledSinceOpen && self.ui.autoJumpedUnreadId == unreadId {
                proxy.scrollTo(fallbackId, anchor: Self.unreadUpperMiddleAnchor)
                proxy.scrollTo("unread-divider", anchor: Self.unreadUpperMiddleAnchor)
            }
        }
    }

    func handleJumpTargetChange(_ target: String?, proxy: ScrollViewProxy) {
        guard let target else { return }
        if target == "unread-divider" {
            let fallbackId = vm.firstNewEntryId.map { resolvedScrollTargetId(for: $0) }
            ui.isPinnedToBottom = false
            vm.isReaderPinnedToBottom = false
            withAnimation(.easeInOut(duration: 0.35)) {
                if let fallbackId {
                    proxy.scrollTo(fallbackId, anchor: Self.unreadUpperMiddleAnchor)
                }
                proxy.scrollTo("unread-divider", anchor: Self.unreadUpperMiddleAnchor)
            }
            ui.jumpTargetId = nil
            return
        }
        let scrollId = resolvedScrollTargetId(for: target)
        let pulseDelay = ui.jumpPulseDelayNs
        ui.jumpPulseDelayNs = 0
        ui.isPinnedToBottom = false
        vm.isReaderPinnedToBottom = false
        withAnimation(.easeInOut(duration: 0.42)) {
            proxy.scrollTo(scrollId, anchor: .center)
        }
        ui.jumpTargetId = nil
        ui.jumpHighlightTask?.cancel()
        ui.jumpHighlightTask = Task { [weak self] in
            if pulseDelay > 0 {
                try? await Task.sleep(nanoseconds: pulseDelay)
                guard !Task.isCancelled else { return }
                withAnimation(.easeOut(duration: 0.20)) {
                    proxy.scrollTo(scrollId, anchor: .center)
                }
            }
            withAnimation(.spring(response: 0.28, dampingFraction: 0.65)) {
                self?.ui.highlightedEntryId = target
            }
            try? await Task.sleep(nanoseconds: 1_800_000_000)
            guard !Task.isCancelled else { return }
            withAnimation(.easeOut(duration: 0.4)) {
                if self?.ui.highlightedEntryId == target { self?.ui.highlightedEntryId = nil }
            }
        }
    }

    func jumpToEntryId(_ eid: String, expectedAgentId: String? = nil, pushStartedAt: Date? = nil) async {
        let targetAgent = expectedAgentId ?? agentId
        guard !Task.isCancelled, !vm.isLoading, vm.agentId == agentId, agentId == targetAgent else { return }
        if !vm.visibleEntries.contains(where: { $0.id == eid }) {
            var pages = 0
            while !vm.visibleEntries.contains(where: { $0.id == eid }), vm.nextBeforeSeq != nil, pages < 12 {
                guard !Task.isCancelled, vm.agentId == agentId, agentId == targetAgent else { return }
                await vm.loadOlderPage()
                pages += 1
            }
            try? await Task.sleep(nanoseconds: 120_000_000)
        }
        guard !Task.isCancelled, !vm.isLoading, vm.agentId == agentId, agentId == targetAgent else { return }
        if vm.visibleEntries.contains(where: { $0.id == eid }) {
            if let pushStartedAt {
                let pushSettleSeconds = 0.35
                let elapsed = Date().timeIntervalSince(pushStartedAt)
                let remainingPushNs = UInt64(max(0, pushSettleSeconds - elapsed) * 1_000_000_000)
                ui.jumpPulseDelayNs = remainingPushNs + 280_000_000
            } else {
                ui.jumpPulseDelayNs = 0
            }
            ui.jumpTargetId = eid
        } else {
            session.showToast(L10n.t("未找到该消息", "Message not found"))
        }
    }

    func stepFind(delta: Int) {
        let matches = findMatches
        guard !matches.isEmpty else { return }
        let next = (ui.findMatchIndex + delta + matches.count) % matches.count
        ui.findMatchIndex = next
        let target = matches[next]
        Task { await jumpToFindMatch(target) }
    }

    func jumpToFindMatch(_ match: ChatFindMatch) async {
        await jumpToEntryId(match.entryId)
    }

    func runFindQueryTask() async {
        guard ui.showFindBar else { return }
        let trimmed = ui.findQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        ui.findMatchIndex = 0
        if trimmed.isEmpty {
            vm.searchQuery = ""
            await vm.searchInChat()
            return
        }
        try? await Task.sleep(nanoseconds: 250_000_000)
        guard !Task.isCancelled else { return }
        ui.isFindingRemote = true
        vm.searchQuery = trimmed
        await vm.searchInChat()
        ui.isFindingRemote = false
        if let first = findMatches.first {
            await jumpToFindMatch(first)
        }
    }

    func handleSelectedPhotoItems(_ items: [PhotosPickerItem]) {
        guard !items.isEmpty else { return }
        Task {
            for item in items {
                if let picked = try? await item.loadTransferable(type: PickedMediaTransferable.self) {
                    let resolvedType = item.supportedContentTypes.first(where: {
                        $0.conforms(to: .movie) || $0.conforms(to: .video) || $0.conforms(to: .image)
                    }) ?? item.supportedContentTypes.first
                    let ext = resolvedType?.preferredFilenameExtension ?? picked.filenameExtension
                    let mime = resolvedType?.preferredMIMEType ?? picked.mimeType
                    let prefix = mime.hasPrefix("video/") ? "video" : "photo"
                    let name = "\(prefix)-\(UUID().uuidString.prefix(6)).\(ext)"
                    vm.addAttachment(data: picked.data, filename: name, mimeType: mime)
                } else if let data = try? await item.loadTransferable(type: Data.self) {
                    let resolvedType = item.supportedContentTypes.first
                    let ext = resolvedType?.preferredFilenameExtension ?? "jpg"
                    let mime = resolvedType?.preferredMIMEType ?? "image/jpeg"
                    let prefix = mime.hasPrefix("video/") ? "video" : "photo"
                    let name = "\(prefix)-\(UUID().uuidString.prefix(6)).\(ext)"
                    vm.addAttachment(data: data, filename: name, mimeType: mime)
                }
            }
            presentations.selectedPhotoItems = []
        }
    }

    func openImageLightbox(
        entryId: String,
        attachment: AttachmentRef,
        tappedImage: UIImage,
        cardAttachments: [AttachmentRef]? = nil
    ) {
        let scopeAtts: [AttachmentRef]
        if let cardAttachments {
            scopeAtts = cardAttachments.filter { attachmentKindResolved($0) == "image" }
        } else if let entry = vm.visibleEntries.first(where: { $0.id == entryId }) {
            scopeAtts = entry.attachments.filter { attachmentKindResolved($0) == "image" }
        } else {
            scopeAtts = [attachment]
        }

        var collected: [LightboxImageItem] = []
        var initialIdx = 0
        for att in scopeAtts {
            let itemId = "\(entryId):\(att.id)"
            let isTapped = (att.id == attachment.id)
            if isTapped {
                initialIdx = collected.count
            }
            collected.append(
                LightboxImageItem(
                    id: itemId,
                    entryId: entryId,
                    attachment: att,
                    displayName: LightboxImageItem.cleanDisplayName(from: att.name),
                    initialImage: isTapped
                        ? tappedImage
                        : ChatAttachmentImageCache.shared.bestImage(agentId: agentId, attachment: att)
                )
            )
        }
        if collected.isEmpty {
            collected.append(
                LightboxImageItem(
                    id: "\(entryId):\(attachment.id)",
                    entryId: entryId,
                    attachment: attachment,
                    displayName: LightboxImageItem.cleanDisplayName(from: attachment.name),
                    initialImage: tappedImage
                )
            )
            initialIdx = 0
        }
        presentations.lightboxSession = LightboxSessionState(items: collected, initialIndex: initialIdx)
    }

    func forwardLightboxImage(image: UIImage, item: LightboxImageItem, to target: AgentSummary) async {
        guard let data = image.jpegData(compressionQuality: 0.92) ?? image.pngData() else {
            session.showToast(L10n.t("无法导出图片", "Unable to export image"))
            return
        }
        let filename = item.attachment.name.isEmpty ? "\(item.displayName).jpg" : item.attachment.name
        do {
            let committedPath = try await session.http.uploadAttachmentChunked(
                agentId: target.id,
                filename: filename,
                data: data
            )
            _ = try await session.http.sendPrompt(
                agentId: target.id,
                clientNonce: UUID().uuidString.lowercased(),
                prompt: "",
                attachmentPaths: [committedPath],
                attachmentNames: [filename]
            )
            RokBotHaptics.confirm()
            session.showToast(L10n.t("已转发给 \(target.name)", "Forwarded to \(target.name)"))
        } catch {
            RokBotHaptics.reject()
            session.showToast(error.localizedDescription)
        }
    }

    func deleteSingleMessageWithoutMultiSelect(_ entry: TranscriptEntry) async {
        if entry.localSendStatus != nil {
            await vm.discardFailedEntry(entry)
            return
        }
        do {
            _ = try await session.http.deleteMessages(agentId: agentId, ids: [entry.id])
            await vm.loadInitialWindow()
            session.showToast(L10n.t("已删除消息", "Message deleted"))
        } catch {
            session.showToast(error.localizedDescription)
        }
    }

    func handleFileImporterResult(_ result: Result<[URL], Error>) {
        guard case .success(let urls) = result else { return }
        for url in urls {
            let secured = url.startAccessingSecurityScopedResource()
            defer { if secured { url.stopAccessingSecurityScopedResource() } }
            if let data = try? Data(contentsOf: url) {
                let mime = mimeTypeForFilename(url.lastPathComponent)
                vm.addAttachment(data: data, filename: url.lastPathComponent, mimeType: mime)
            }
        }
    }

    func runAgentAppearTask() async {
        let pushStartedAt = Date()
        if vm.agentId != agentId {
            ui.jumpHighlightTask?.cancel()
            ui.jumpTargetId = nil
            ui.jumpPulseDelayNs = 0
            ui.highlightedEntryId = nil
            ui.unreadDividerVisible = false
            ui.autoJumpedUnreadId = nil
            ui.userScrolledSinceOpen = false
            vm.onDisappear()
            vm = ChatViewModel(agentId: agentId, session: session)
        }
        await vm.onAppear()
        guard !Task.isCancelled, vm.agentId == agentId else { return }
        if !vm.isLoading && vm.agentId == agentId,
           let pending = vm.consumePendingJumpEntryId(for: agentId) {
            ui.isPinnedToBottom = false
            vm.isReaderPinnedToBottom = false
            await jumpToEntryId(pending, expectedAgentId: agentId, pushStartedAt: pushStartedAt)
        }
        if let fetched = try? await session.http.fetchSuggestionSettings() {
            guard !Task.isCancelled, vm.agentId == agentId else { return }
            ui.suggestionSettings = fetched
            vm.suggestionSettings = fetched
        }
        await session.refreshPluginRuntime(agentId: agentId)
    }

    func insertMention(_ replacement: String) {
        RokBotHaptics.tick()
        let text = vm.composerText
        let utf16 = text.utf16
        let safeCaret = max(0, min(ui.composerCaretOffset, utf16.count))
        if let match = BotMentionBoundaryHelper.activeMentionQuery(in: text, caretUTF16Offset: safeCaret),
           let swiftRange = Range(match.replacementRangeUTF16, in: text) {
            let inserted = "\(replacement) "
            var updated = text
            updated.replaceSubrange(swiftRange, with: inserted)
            vm.composerText = updated
            ui.composerCaretOffset = match.replacementRangeUTF16.location + inserted.utf16.count
            ui.composerFocused = true
            return
        }
        if let idx = text.lastIndex(where: { $0 == " " || $0 == "\n" }) {
            let head = String(text[...idx])
            let updated = "\(head)\(replacement) "
            vm.composerText = updated
            ui.composerCaretOffset = updated.utf16.count
        } else {
            let updated = "\(replacement) "
            vm.composerText = updated
            ui.composerCaretOffset = updated.utf16.count
        }
        ui.composerFocused = true
    }

    func insertPluginText(_ text: String) {
        let trimmed = vm.composerText.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty || trimmed.hasPrefix("/") {
            vm.composerText = text
        } else {
            vm.composerText = "\(vm.composerText) \(text)"
        }
        ui.composerFocused = true
    }

    func pasteImageFromClipboard() {
        if let img = UIPasteboard.general.image,
           let data = img.jpegData(compressionQuality: 0.88) ?? img.pngData() {
            RokBotHaptics.confirm()
            let name = "paste-\(UUID().uuidString.prefix(6)).jpg"
            vm.addAttachment(data: data, filename: name, mimeType: "image/jpeg")
        } else {
            RokBotHaptics.reject()
            session.showToast(L10n.t("剪贴板中没有图片", "No image in clipboard"))
        }
    }

    func startDictationWithPermissionCheck() {
        Task {
            do {
                try await vm.audioHelper.requestAndStartDictationRecording()
                vm.startDictationStreaming()
                RokBotHaptics.lightClick()
            } catch DictationError.permissionDenied {
                RokBotHaptics.reject()
                presentations.showMicDeniedAlert = true
            } catch {
                RokBotHaptics.reject()
                session.showToast(error.localizedDescription)
            }
        }
    }

    func sendAndScrollToBottom() {
        let trimmedCmd = vm.composerText.trimmingCharacters(in: .whitespacesAndNewlines)
        if vm.attachments.isEmpty && vm.quote == nil {
            if trimmedCmd == "/call" && agent?.isGroup != true {
                vm.composerText = ""
                session.startVoiceCall(agentId: agentId)
                return
            }
            if trimmedCmd == "/compact" {
                vm.composerText = ""
                Task {
                    do {
                        let res = try await session.http.compactContext(agentId: agentId, force: true)
                        let msg = res["message"]?.text
                        session.showToast(msg?.isEmpty == false ? msg! : L10n.t("已压缩上下文", "Context compacted"))
                        await vm.loadInitialWindow()
                    } catch {
                        session.showToast(L10n.t("压缩失败: \(error.localizedDescription)", "Compaction failed: \(error.localizedDescription)"))
                    }
                }
                return
            }
        }
        ui.forceScrollTrigger += 1
        Task { await vm.sendMessage() }
    }

    func recomputeActivityPacing() {
        ui.activityGraceTask?.cancel()
        ui.activityToolDebounceTask?.cancel()

        let exitAnim = Animation.timingCurve(0.22, 1.0, 0.36, 1.0, duration: 0.26)

        if (!isAgentActiveRunning && !hasActiveBackgroundWorkers) || vm.tailUserMessageFailed {
            withAnimation(exitAnim) {
                ui.showInTranscriptActivity = false
            }
            ui.activityDisplayTool = nil
            ui.activityStepChangedAt = .distantPast
            return
        }

        if ui.activityStartedAt == .distantPast || (!ui.showInTranscriptActivity && ui.activityDisplayTool == nil && !vm.isStreamingAssistantText) {
            ui.activityStartedAt = Date()
        }

        if !isAgentActiveRunning && hasActiveBackgroundWorkers {
            ui.activityDisplayTool = nil
            ui.activityLivingState = .working
            if !ui.showInTranscriptActivity {
                ui.activityStepChangedAt = Date()
                withAnimation(.spring(response: 0.34, dampingFraction: 0.72)) {
                    ui.showInTranscriptActivity = true
                }
            }
            return
        }

        if let tool = vm.activeToolName, !tool.isEmpty {
            if ui.activityDisplayTool == tool {
                ui.activityLivingState = .working
                if !ui.showInTranscriptActivity {
                    withAnimation(.spring(response: 0.34, dampingFraction: 0.72)) {
                        ui.showInTranscriptActivity = true
                    }
                }
                return
            }

            let elapsedSinceStep = Date().timeIntervalSince(ui.activityStepChangedAt)
            if ui.showInTranscriptActivity && ui.activityStepChangedAt != .distantPast && elapsedSinceStep < 0.8 {
                let remainingNs = UInt64(max(0, (0.8 - elapsedSinceStep)) * 1_000_000_000)
                ui.activityToolDebounceTask = Task { [weak self] in
                    try? await Task.sleep(nanoseconds: remainingNs)
                    guard let self, !Task.isCancelled, self.isAgentActiveRunning, !self.vm.isStreamingAssistantText else { return }
                    self.ui.activityDisplayTool = tool
                    self.ui.activityStepChangedAt = Date()
                    self.ui.activityLivingState = .working
                }
                return
            }

            ui.activityDisplayTool = tool
            ui.activityStepChangedAt = Date()
            ui.activityLivingState = .working
            withAnimation(.spring(response: 0.34, dampingFraction: 0.72)) {
                ui.showInTranscriptActivity = true
            }
            return
        }

        if ui.activityDisplayTool != nil {
            let elapsedSinceStep = Date().timeIntervalSince(ui.activityStepChangedAt)
            let remainingNs = UInt64(max(0, 0.8 - elapsedSinceStep) * 1_000_000_000)
            ui.activityToolDebounceTask = Task { [weak self] in
                if remainingNs > 0 {
                    try? await Task.sleep(nanoseconds: remainingNs)
                }
                guard let self, !Task.isCancelled else { return }
                self.ui.activityDisplayTool = nil
                self.ui.activityStepChangedAt = Date()
                self.ui.activityLivingState = self.vm.isThinkingActive ? .thinking : .working
            }
            return
        }

        if vm.isStreamingAssistantText {
            ui.activityLivingState = .typing
            withAnimation(exitAnim) {
                ui.showInTranscriptActivity = false
            }
            return
        }

        if vm.isThinkingActive {
            ui.activityLivingState = .thinking
            if ui.showInTranscriptActivity { return }
            ui.activityGraceTask = Task { [weak self] in
                try? await Task.sleep(nanoseconds: 2_500_000_000)
                guard let self, !Task.isCancelled, self.isAgentActiveRunning, !self.vm.isStreamingAssistantText else { return }
                self.ui.activityStepChangedAt = Date()
                withAnimation(.spring(response: 0.34, dampingFraction: 0.72)) {
                    self.ui.showInTranscriptActivity = true
                }
            }
            return
        }

        ui.activityLivingState = .working
        if ui.showInTranscriptActivity { return }
        ui.activityGraceTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 5_000_000_000)
            guard let self, !Task.isCancelled, self.isAgentActiveRunning, !self.vm.isStreamingAssistantText else { return }
            self.ui.activityStepChangedAt = Date()
            withAnimation(.spring(response: 0.34, dampingFraction: 0.72)) {
                self.ui.showInTranscriptActivity = true
            }
        }
    }

    func openComputerVNC(interactive: Bool = false) async {
        guard !presentations.isOpeningVNC else { return }
        presentations.isOpeningVNC = true
        defer { presentations.isOpeningVNC = false }
        presentations.vncPayload = VNCLaunchPayload(agentId: agentId, interactive: interactive)
    }

    func handleDisappear() {
        ui.headerFinishedTask?.cancel()
        ui.jumpHighlightTask?.cancel()
        ui.activityGraceTask?.cancel()
        ui.activityToolDebounceTask?.cancel()
        vm.onDisappear()
    }
}

