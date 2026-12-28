import RokBotCore
import SwiftUI
import UIKit

// MARK: - 1:1 Full-Screen Crossfade Search (`HomeSearchOverlay`, mirrors `r7-android-search.png`)

struct RoutineSearchHit: Identifiable {
    let agent: AgentSummary
    let automationId: String
    let name: String
    let cron: String
    let prompt: String
    let enabled: Bool
    var id: String { "\(agent.id):\(automationId)" }
}

struct HomeSearchOverlay<AgentMenuContent: View, AgentPreviewContent: View>: View {
    let session: AppSessionViewModel
    @Binding var query: String
    @Binding var filter: HomeSearchFilter
    let onClose: () -> Void
    let onOpenAgent: (String) -> Void
    let onOpenMessageHit: (String, String?) -> Void
    @ViewBuilder let agentContextMenu: (AgentSummary) -> AgentMenuContent
    @ViewBuilder let agentPreview: (AgentSummary) -> AgentPreviewContent

    @Environment(\.colorScheme) private var scheme
    @FocusState private var fieldFocused: Bool

    @State private var messageHits: [SearchAgentHit] = []
    @State private var messageCoverage: SearchCoverage?
    @State private var messageContinuation: String?
    @State private var answeredMessageQuery: String = ""
    @State private var isLoadingMessages: Bool = false
    @State private var isLoadingOlderMessages: Bool = false
    @State private var messageError: String?

    @State private var fileHits: [SearchMediaHit] = []
    @State private var fileCoverage: SearchCoverage?
    @State private var fileContinuation: String?
    @State private var answeredFileQuery: String = ""
    @State private var isLoadingFiles: Bool = false
    @State private var isLoadingOlderFiles: Bool = false
    @State private var fileError: String?

    @State private var routines: [RoutineSearchHit] = []
    @State private var routinesLoaded: Bool = false
    @State private var isLoadingRoutines: Bool = false
    @State private var retryNonce: Int = 0
    @State private var hasAppearedOnce: Bool = false
    @State private var lastServerRetryNonce: Int = -1
    @State private var searchScrollId: String? = nil

    private var normalizedQuery: String { SearchScoring.normalize(query) }
    private var hasActiveQuery: Bool { !normalizedQuery.isEmpty }

    private var localAgents: [AgentSummary] {
        SearchScoring.rankAgents(
            session.home.agents,
            pinnedIds: session.home.settings.pinnedAgentIds,
            query: query,
            filter: filter
        )
    }

    private var localRoutines: [RoutineSearchHit] {
        guard filter == .routines || (filter == .all && hasActiveQuery) else { return [] }
        let terms = SearchScoring.tokenize(query)
        if terms.isEmpty {
            return routines.sorted { a, b in
                if a.enabled != b.enabled { return a.enabled }
                return a.name.localizedCaseInsensitiveCompare(b.name) == .orderedAscending
            }
        }
        return routines.compactMap { rec -> (RoutineSearchHit, Int)? in
            let s = SearchScoring.scoreFields([
                (rec.name, 4),
                (rec.agent.name, 2),
                (rec.cron, 2),
                (rec.prompt, 1),
            ], terms: terms)
            return s > 0 ? (rec, s) : nil
        }
        .sorted { $0.1 > $1.1 }
        .map(\.0)
    }

    private var displayedMessages: [SearchAgentHit] {
        guard hasActiveQuery, filter == .all || filter == .messages else { return [] }
        return messageHits
    }

    private var displayedFiles: [SearchMediaHit] {
        guard filter == .files || (hasActiveQuery && filter == .all) else { return [] }
        return fileHits
    }

    private var isAdminRole: Bool {
        session.hostProfile?.user?.role?.lowercased() == "admin"
    }

    private var localSettings: [SettingsSearchItem] {
        switch filter {
        case .settings:
            return SearchScoring.rankSettings(query: query, isAdmin: isAdminRole)
        case .all:
            guard hasActiveQuery else { return [] }
            return Array(SearchScoring.rankSettings(query: query, isAdmin: isAdminRole).prefix(6))
        default:
            return []
        }
    }

    private var totalResultCount: Int {
        localAgents.count + localSettings.count + displayedMessages.count + displayedFiles.count + localRoutines.count
    }

    private var isAwaitingFreshServer: Bool {
        switch filter {
        case .messages: return hasActiveQuery && (isLoadingMessages || answeredMessageQuery != normalizedQuery)
        case .files: return isLoadingFiles || answeredFileQuery != normalizedQuery
        case .all: return hasActiveQuery && (isLoadingMessages || isLoadingFiles || answeredMessageQuery != normalizedQuery || answeredFileQuery != normalizedQuery)
        case .routines: return isLoadingRoutines && !routinesLoaded
        default: return false
        }
    }

    private var resolvedTimeZone: TimeZone {
        if session.home.settings.userTimeZoneOverride,
           let id = session.home.settings.userTimeZone,
           let tz = TimeZone(identifier: id) {
            return tz
        }
        return .current
    }

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)

        ZStack(alignment: .bottom) {
            VStack(spacing: 0) {
                // Top horizontal scrollable 6-chip FilterChipBar (1:1 r7-android-search.png)
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(HomeSearchFilter.allCases) { item in
                            let selected = filter == item
                            Button {
                                RokBotHaptics.tick()
                                filter = item
                            } label: {
                                Text(item.label)
                                    .font(.system(size: 14, weight: selected ? .semibold : .medium))
                                    .foregroundStyle(selected ? p.accentText : p.textPrimary)
                                    .padding(.horizontal, 15)
                                    .frame(height: 36)
                                    .background(selected ? p.accent : p.bgSurface2)
                                    .clipShape(Capsule())
                            }
                            .buttonStyle(.plain)
                            .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                }

                // Results / Empty / Loading
                if totalResultCount == 0 && isAwaitingFreshServer {
                    VStack {
                        Spacer()
                        ProgressView()
                            .tint(p.textSecondary)
                        Spacer()
                    }
                    .padding(.bottom, 76)
                } else if totalResultCount == 0 {
                    searchEmptyView(palette: p)
                } else {
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 0) {
                            // 1. Bots & Group chats (instant 0ms local matches)
                            if filter == .all && !localAgents.isEmpty {
                                searchSectionHeader(L10n.t("Bots", "Bots"), palette: p)
                                    .id("sec-bots")
                            }
                            ForEach(localAgents) { agent in
                                searchAgentRow(agent: agent, palette: p)
                                    .id("bot-\(agent.id)")
                            }

                            // 1.5 Local Settings (instant 0ms fuzzy search)
                            if filter == .all && !localSettings.isEmpty {
                                searchSectionHeader(L10n.t("设置", "Settings"), palette: p)
                                    .id("sec-settings")
                            }
                            ForEach(localSettings) { item in
                                searchSettingRow(item: item, palette: p)
                                    .id("setting-\(item.id)")
                            }

                            // 2. Server Message hits (direction-aware titles + bold highlights + tap-to-jump)
                            if filter == .all && !displayedMessages.isEmpty {
                                searchSectionHeader(L10n.t("消息", "Messages"), palette: p)
                                    .id("sec-messages")
                            }
                            ForEach(displayedMessages) { hit in
                                searchMessageRow(hit: hit, palette: p)
                                    .id("msg-\(hit.id)")
                            }

                            // 3. Server File / Media hits
                            if filter == .all && !displayedFiles.isEmpty {
                                searchSectionHeader(L10n.t("文件", "Files"), palette: p)
                                    .id("sec-files")
                            }
                            ForEach(displayedFiles) { hit in
                                searchFileRow(hit: hit, palette: p)
                                    .id("file-\(hit.id)")
                            }

                            // 4. Local Routines
                            if filter == .all && !localRoutines.isEmpty {
                                searchSectionHeader(L10n.t("定时任务", "Routines"), palette: p)
                                    .id("sec-routines")
                            }
                            ForEach(localRoutines) { rec in
                                searchRoutineRow(record: rec, palette: p)
                                    .id("routine-\(rec.id)")
                            }

                            // 5. Coverage / "Search older" continuation footer
                            if hasActiveQuery && (filter == .all || filter == .messages),
                               let cov = messageCoverage,
                               cov.kind == "resumable" || cov.kind == "recent" {
                                searchCoverageFooter(
                                    coverage: cov,
                                    hasContinuation: !(messageContinuation?.isEmpty ?? true),
                                    isLoading: isLoadingOlderMessages,
                                    palette: p
                                ) {
                                    Task { await loadOlderMessages() }
                                }
                            }

                            if filter == .files,
                               let cov = fileCoverage,
                               cov.kind == "resumable" || cov.kind == "recent" {
                                searchCoverageFooter(
                                    coverage: cov,
                                    hasContinuation: !(fileContinuation?.isEmpty ?? true),
                                    isLoading: isLoadingOlderFiles,
                                    palette: p
                                ) {
                                    Task { await loadOlderFiles() }
                                }
                            }

                            if filter == .all && hasActiveQuery && (messageError != nil || fileError != nil) {
                                Button {
                                    retryNonce += 1
                                } label: {
                                    HStack(spacing: 6) {
                                        Image(systemName: "icloud.slash")
                                            .font(.system(size: 13))
                                        Text(L10n.t("消息搜索暂不可用 · 点按重试", "Message search unavailable · Tap to retry"))
                                            .font(.system(size: 13))
                                    }
                                    .foregroundStyle(p.textMuted)
                                    .frame(maxWidth: .infinity)
                                    .padding(.vertical, 14)
                                }
                                .buttonStyle(.plain)
                            }

                            Spacer().frame(height: 92)
                        }
                        .scrollTargetLayout()
                    }
                    .scrollPosition(id: $searchScrollId, anchor: .top)
                    .scrollDismissesKeyboard(.interactively)
                }
            }

            // Subtle bottom edge fade behind active search bar
            LinearGradient(
                colors: [p.bgPaper.opacity(0), p.bgPaper.opacity(0.92), p.bgPaper],
                startPoint: .top,
                endPoint: .bottom
            )
            .frame(height: 84)
            .allowsHitTesting(false)

            // Bottom-anchored active Search pill (shifted left) + circular X Close button on bottom-right
            HStack(spacing: 10) {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass")
                        .font(.system(size: 16, weight: .medium))
                        .foregroundStyle(p.textPrimary)

                    TextField(L10n.t("搜索", "Search"), text: $query)
                        .font(.system(size: 16))
                        .foregroundStyle(p.textPrimary)
                        .focused($fieldFocused)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .submitLabel(.search)

                    if isAwaitingFreshServer && totalResultCount > 0 {
                        ProgressView()
                            .scaleEffect(0.75)
                            .tint(p.textMuted)
                    }

                    if !query.isEmpty {
                        Button {
                            RokBotHaptics.tick()
                            query = ""
                        } label: {
                            Image(systemName: "xmark")
                                .font(.system(size: 10, weight: .bold))
                                .foregroundStyle(p.bgCard)
                                .frame(width: 20, height: 20)
                                .background(p.textMuted.opacity(0.6))
                                .clipShape(Circle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(L10n.t("清除搜索", "Clear search"))
                    }
                }
                .padding(.leading, 16)
                .padding(.trailing, 12)
                .frame(height: 44)
                .rokBotGlassPill(in: Capsule(), palette: p, scheme: scheme)

                Button {
                    RokBotHaptics.tick()
                    fieldFocused = false
                    onClose()
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(p.textPrimary)
                        .frame(width: 44, height: 44)
                        .rokBotGlassPill(in: Circle(), palette: p, scheme: scheme)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(L10n.t("关闭搜索", "Close search"))
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 10)
        }
        .background(p.bgPaper.ignoresSafeArea())
        .onAppear {
            if !hasAppearedOnce {
                hasAppearedOnce = true
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.08) {
                    fieldFocused = true
                }
            }
        }
        .task(id: "\(query)|\(filter.rawValue)|\(retryNonce)") {
            await runDebouncedServerSearch()
        }
        .task(id: "routines|\(filter.rawValue)|\(hasActiveQuery)") {
            await loadRoutinesIfNeeded()
        }
    }

    private func searchSectionHeader(_ title: String, palette p: RokBotPalette) -> some View {
        Text(title)
            .font(.system(size: RokBotType.sectionLabelSize, weight: RokBotType.sectionLabelWeight))
            .foregroundStyle(p.textMuted)
            .textCase(nil)
            .padding(.horizontal, 18)
            .padding(.top, 14)
            .padding(.bottom, 4)
    }

    private func loadRoutinesIfNeeded() async {
        guard !routinesLoaded else { return }
        guard filter == .routines || (filter == .all && hasActiveQuery) else { return }
        isLoadingRoutines = true
        defer { isLoadingRoutines = false }
        let directBots = session.home.agents.filter { !$0.isGroup }.prefix(12)
        var collected: [RoutineSearchHit] = []
        for bot in directBots {
            if let list = try? await session.http.getAgentAutomations(id: bot.id) {
                for item in list {
                    let aid = item["id"]?.text ?? UUID().uuidString
                    let name = item["name"]?.text ?? item["prompt"]?.text ?? L10n.t("定时任务", "Routine")
                    let cron = item["cron"]?.text ?? ""
                    let prompt = item["prompt"]?.text ?? ""
                    let enabled = item["enabled"]?.bool ?? true
                    collected.append(RoutineSearchHit(
                        agent: bot,
                        automationId: aid,
                        name: name,
                        cron: cron,
                        prompt: prompt,
                        enabled: enabled
                    ))
                }
            }
        }
        routines = collected
        routinesLoaded = true
    }

    private func runDebouncedServerSearch() async {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let needsMessages = !trimmed.isEmpty && (filter == .all || filter == .messages)
        let needsFiles = (!trimmed.isEmpty && (filter == .all || filter == .files)) || (trimmed.isEmpty && filter == .files)

        if trimmed.isEmpty {
            messageHits = []
            messageCoverage = nil
            messageContinuation = nil
            messageError = nil
            answeredMessageQuery = ""
            isLoadingMessages = false
            if filter != .files {
                fileHits = []
                fileCoverage = nil
                fileContinuation = nil
                fileError = nil
                answeredFileQuery = ""
                isLoadingFiles = false
            }
        }

        let queryNorm = SearchScoring.normalize(trimmed)
        let shouldFetchMessages = needsMessages && (lastServerRetryNonce != retryNonce || answeredMessageQuery != queryNorm || messageError != nil)
        let shouldFetchFiles = needsFiles && (lastServerRetryNonce != retryNonce || answeredFileQuery != queryNorm || fileError != nil)
        lastServerRetryNonce = retryNonce
        guard shouldFetchMessages || shouldFetchFiles else { return }

        if !trimmed.isEmpty {
            try? await Task.sleep(nanoseconds: 250_000_000)
            guard !Task.isCancelled else { return }
        }

        if shouldFetchMessages {
            isLoadingMessages = true
            messageError = nil
            do {
                let resp = try await session.http.searchMessages(query: trimmed, limit: 30)
                if !Task.isCancelled && SearchScoring.isSameQuery(queryNorm, query) {
                    messageHits = SearchScoring.dedupMessageHits(existing: [], incoming: resp.resolvedMatches)
                    messageCoverage = resp.coverage
                    messageContinuation = resp.effectiveContinuation
                    answeredMessageQuery = queryNorm
                }
            } catch is CancellationError {
                isLoadingMessages = false
                return
            } catch {
                if SearchScoring.isSameQuery(queryNorm, query) {
                    messageError = error.localizedDescription
                    answeredMessageQuery = queryNorm
                }
            }
            isLoadingMessages = false
        }

        if shouldFetchFiles {
            isLoadingFiles = true
            fileError = nil
            do {
                let resp = try await session.http.searchMedia(query: trimmed.isEmpty ? nil : trimmed, limit: 40)
                if !Task.isCancelled && SearchScoring.isSameQuery(queryNorm, query) {
                    fileHits = SearchScoring.dedupFileHits(existing: [], incoming: resp.resolvedMatches)
                    fileCoverage = resp.coverage
                    fileContinuation = resp.effectiveContinuation
                    answeredFileQuery = queryNorm
                }
            } catch is CancellationError {
                isLoadingFiles = false
                return
            } catch {
                if SearchScoring.isSameQuery(queryNorm, query) {
                    fileError = error.localizedDescription
                    answeredFileQuery = queryNorm
                }
            }
            isLoadingFiles = false
        }
    }

    private func loadOlderMessages() async {
        guard let cursor = messageContinuation, !cursor.isEmpty, !isLoadingOlderMessages else { return }
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let queryNorm = SearchScoring.normalize(trimmed)
        isLoadingOlderMessages = true
        defer { isLoadingOlderMessages = false }
        if let resp = try? await session.http.searchMessages(query: trimmed, limit: 30, continuation: cursor),
           SearchScoring.isSameQuery(queryNorm, query) {
            messageHits = SearchScoring.dedupMessageHits(existing: messageHits, incoming: resp.resolvedMatches)
            messageCoverage = resp.coverage
            messageContinuation = resp.effectiveContinuation
        }
    }

    private func loadOlderFiles() async {
        guard let cursor = fileContinuation, !cursor.isEmpty, !isLoadingOlderFiles else { return }
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let queryNorm = SearchScoring.normalize(trimmed)
        isLoadingOlderFiles = true
        defer { isLoadingOlderFiles = false }
        if let resp = try? await session.http.searchMedia(query: trimmed.isEmpty ? nil : trimmed, limit: 40, continuation: cursor),
           SearchScoring.isSameQuery(queryNorm, query) {
            fileHits = SearchScoring.dedupFileHits(existing: fileHits, incoming: resp.resolvedMatches)
            fileCoverage = resp.coverage
            fileContinuation = resp.effectiveContinuation
        }
    }

    // MARK: Search Result Rows

    private func searchAgentRow(agent: AgentSummary, palette p: RokBotPalette) -> some View {
        let subtitle: String = {
            if agent.isGroup { return L10n.t("群聊", "Group chat") }
            let raw = agent.description.isEmpty ? agent.title : agent.description
            let clean = TranscriptNormaliser.stripMarkdownForPreview(raw)
            return clean.isEmpty ? L10n.t("AI 助手", "AI assistant") : clean
        }()
        let trailing: String = {
            if filter == .all { return agent.isGroup ? L10n.t("群聊", "Group chat") : "Bot" }
            if agent.sortTimestamp > 0 { return RokBotDateFormatter.listTime(agent.sortTimestamp, timeZone: resolvedTimeZone) }
            return ""
        }()

        return Button {
            RokBotHaptics.lightClick()
            fieldFocused = false
            onOpenAgent(agent.id)
        } label: {
            HStack(spacing: 12) {
                AgentAvatarView(
                    agent: agent,
                    members: session.home.memberAvatars(for: agent),
                    size: RokBotSize.listAvatar,
                    globalStyle: session.globalAvatarStyle,
                    http: session.http
                )
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 6) {
                        Text(highlightedAttributed(agent.name, query: query, normalColor: p.textPrimary, highlightColor: p.textPrimary))
                            .font(.system(size: RokBotType.listTitleSize, weight: RokBotType.listTitleWeight))
                            .lineLimit(1)
                        if agent.isHiddenFromSidebar {
                            Text(L10n.t("已隐藏", "Hidden"))
                                .font(.system(size: 11, weight: .medium))
                                .foregroundStyle(p.textMuted)
                                .padding(.horizontal, 6)
                                .padding(.vertical, 2)
                                .background(p.bgSurface2)
                                .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                        }
                        Spacer(minLength: 8)
                        if !trailing.isEmpty {
                            Text(trailing)
                                .font(.system(size: RokBotType.timestampSize))
                                .foregroundStyle(p.textMuted)
                        }
                    }
                    Text(highlightedAttributed(subtitle, query: query, normalColor: p.textSecondary, highlightColor: p.textPrimary))
                        .font(.system(size: RokBotType.listPreviewSize))
                        .lineLimit(1)
                }
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 10)
            .frame(minHeight: 74)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .contextMenu {
            agentContextMenu(agent)
        } preview: {
            agentPreview(agent)
        }
    }

    private func searchMessageRow(hit: SearchAgentHit, palette p: RokBotPalette) -> some View {
        let agent = session.home.agent(for: hit.agentId)
        let title = SearchScoring.formatMessageHitTitle(hit: hit, agent: agent)
        let snippet = TranscriptNormaliser.stripMarkdownForPreview(hit.snippet)
        let trailing: String = {
            if filter == .all { return L10n.t("消息", "Message") }
            if hit.effectiveTimestampMs > 0 {
                return RokBotDateFormatter.listTime(hit.effectiveTimestampMs, timeZone: resolvedTimeZone)
            }
            return ""
        }()

        return Button {
            RokBotHaptics.lightClick()
            fieldFocused = false
            onOpenMessageHit(hit.agentId, hit.entryId)
        } label: {
            HStack(spacing: 12) {
                if let agent {
                    AgentAvatarView(
                        agent: agent,
                        members: session.home.memberAvatars(for: agent),
                        size: RokBotSize.listAvatar,
                        globalStyle: session.globalAvatarStyle,
                        http: session.http
                    )
                } else {
                    RokBotLivingAvatar(
                        style: session.globalAvatarStyle,
                        seed: hit.agentId.isEmpty ? "bot" : hit.agentId,
                        name: hit.agentName ?? "Bot",
                        size: RokBotSize.listAvatar
                    )
                }
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 6) {
                        Text(title)
                            .font(.system(size: RokBotType.listTitleSize, weight: RokBotType.listTitleWeight))
                            .foregroundStyle(p.textPrimary)
                            .lineLimit(1)
                        Spacer(minLength: 8)
                        if !trailing.isEmpty {
                            Text(trailing)
                                .font(.system(size: RokBotType.timestampSize))
                                .foregroundStyle(p.textMuted)
                        }
                    }
                    Text(highlightedAttributed(snippet, query: query, normalColor: p.textSecondary, highlightColor: p.textPrimary))
                        .font(.system(size: RokBotType.listPreviewSize))
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                }
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 10)
            .frame(minHeight: 74)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func searchFileRow(hit: SearchMediaHit, palette p: RokBotPalette) -> some View {
        let agent = session.home.agent(for: hit.agentId)
        let botName = agent?.name ?? hit.agentName ?? hit.agentId
        let displayName = hit.fileName.isEmpty ? URL(fileURLWithPath: hit.path).lastPathComponent : hit.fileName
        let isImage = hit.kind == "image" || hit.mimeType.hasPrefix("image/")
        let trailing: String = {
            if filter == .all { return L10n.t("文件", "File") }
            if hit.effectiveTimestampMs > 0 {
                return RokBotDateFormatter.listTime(hit.effectiveTimestampMs, timeZone: resolvedTimeZone)
            }
            return ""
        }()

        return Button {
            RokBotHaptics.lightClick()
            fieldFocused = false
            onOpenMessageHit(hit.agentId, hit.entryId.isEmpty ? nil : hit.entryId)
        } label: {
            HStack(spacing: 12) {
                Image(systemName: isImage ? "photo" : "doc.fill")
                    .font(.system(size: 18))
                    .foregroundStyle(p.textSecondary)
                    .frame(width: RokBotSize.listAvatar, height: RokBotSize.listAvatar)
                    .background(p.bgSurface2)
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))

                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 6) {
                        Text(highlightedAttributed(displayName, query: query, normalColor: p.textPrimary, highlightColor: p.textPrimary))
                            .font(.system(size: 15, weight: .semibold))
                            .lineLimit(1)
                        Spacer(minLength: 8)
                        if !trailing.isEmpty {
                            Text(trailing)
                                .font(.system(size: RokBotType.timestampSize))
                                .foregroundStyle(p.textMuted)
                        }
                    }
                    Text(botName)
                        .font(.system(size: 13))
                        .foregroundStyle(p.textSecondary)
                        .lineLimit(1)
                }
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 10)
            .frame(minHeight: 70)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func searchRoutineRow(record: RoutineSearchHit, palette p: RokBotPalette) -> some View {
        Button {
            RokBotHaptics.lightClick()
            fieldFocused = false
            onOpenAgent(record.agent.id)
        } label: {
            HStack(spacing: 12) {
                Image(systemName: "clock.arrow.2.circlepath")
                    .font(.system(size: 18))
                    .foregroundStyle(record.enabled ? p.blueAccent : p.textMuted)
                    .frame(width: RokBotSize.listAvatar, height: RokBotSize.listAvatar)
                    .background(p.bgSurface2)
                    .clipShape(Circle())

                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 6) {
                        Text(highlightedAttributed(record.name, query: query, normalColor: p.textPrimary, highlightColor: p.textPrimary))
                            .font(.system(size: 15, weight: .semibold))
                            .lineLimit(1)
                        Spacer(minLength: 8)
                        Text(L10n.t("定时任务", "Routine"))
                            .font(.system(size: RokBotType.timestampSize))
                            .foregroundStyle(p.textMuted)
                    }
                    Text("\(record.agent.name)\(record.cron.isEmpty ? "" : " · \(record.cron)")")
                        .font(.system(size: 13))
                        .foregroundStyle(p.textSecondary)
                        .lineLimit(1)
                }
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 10)
            .frame(minHeight: 70)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func searchCoverageFooter(
        coverage: SearchCoverage,
        hasContinuation: Bool,
        isLoading: Bool,
        palette p: RokBotPalette,
        onLoadOlder: @escaping () -> Void
    ) -> some View {
        HStack(spacing: 10) {
            Text(
                coverage.kind == "recent"
                    ? L10n.t("仅搜索了近期消息", "Searched recent messages")
                    : L10n.t("还有更早的历史记录", "More older history available")
            )
            .font(.system(size: 12.5))
            .foregroundStyle(p.textMuted)

            if hasContinuation {
                Button(action: onLoadOlder) {
                    if isLoading {
                        ProgressView().scaleEffect(0.75)
                    } else {
                        Text(L10n.t("搜索更早", "Search older"))
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(p.blueAccent)
                    }
                }
                .buttonStyle(.plain)
                .disabled(isLoading)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 14)
    }

    private func searchSettingRow(item: SettingsSearchItem, palette p: RokBotPalette) -> some View {
        let isZh = L10n.isChinese
        let title = isZh ? item.titleZh : item.titleEn
        let subtitle = isZh ? item.subtitleZh : item.subtitleEn
        let sectionLabel = isZh ? item.sectionZh : item.sectionEn
        return Button {
            RokBotHaptics.lightClick()
            fieldFocused = false
            session.settingsDeepLinkAnchor = item.anchor
            session.settingsDeepLinkDestination = item.destination.rawValue
            session.isSettingsPresented = true
        } label: {
            HStack(spacing: 12) {
                Image(systemName: item.sfSymbol)
                    .font(.system(size: 18))
                    .foregroundStyle(p.textPrimary)
                    .frame(width: RokBotSize.listAvatar, height: RokBotSize.listAvatar)
                    .background(p.bgSurface2)
                    .clipShape(Circle())

                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 6) {
                        Text(highlightedAttributed(title, query: query, normalColor: p.textPrimary, highlightColor: p.blueAccent))
                            .font(.system(size: 15, weight: .semibold))
                            .lineLimit(1)
                        Spacer(minLength: 8)
                        Text(sectionLabel)
                            .font(.system(size: RokBotType.timestampSize))
                            .foregroundStyle(p.textMuted)
                            .lineLimit(1)
                    }
                    Text(highlightedAttributed(subtitle, query: query, normalColor: p.textSecondary, highlightColor: p.textPrimary))
                        .font(.system(size: 13))
                        .lineLimit(1)
                }
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 10)
            .frame(minHeight: 70)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func searchEmptyView(palette p: RokBotPalette) -> some View {
        VStack(spacing: 12) {
            Spacer()
            Image(systemName: hasActiveQuery ? "magnifyingglass" : "sparkle.magnifyingglass")
                .font(.system(size: 38))
                .foregroundStyle(p.textMuted)
            Text(
                hasActiveQuery
                    ? L10n.t("未找到匹配结果", "No results found")
                    : filter == .settings
                        ? L10n.t("输入关键词、拼音或简写搜索设置", "Type a keyword, pinyin, or abbreviation to search settings")
                        : L10n.t("输入关键词搜索消息、Bot、文件或设置", "Type to search messages, Bots, files, or settings")
            )
            .font(.system(size: 15, weight: .medium))
            .foregroundStyle(p.textSecondary)

            if hasActiveQuery && (filter == .all || filter == .messages),
               let cont = messageContinuation, !cont.isEmpty {
                Button {
                    Task { await loadOlderMessages() }
                } label: {
                    Text(L10n.t("搜索更早消息", "Search older"))
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(p.blueAccent)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 8)
                        .background(p.bgSurface2)
                        .clipShape(Capsule())
                }
                .buttonStyle(.plain)
            }

            if hasActiveQuery {
                Button {
                    RokBotHaptics.lightClick()
                    query = ""
                } label: {
                    Text(L10n.t("清除搜索", "Clear Search"))
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(p.textPrimary)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 8)
                        .background(p.bgSurface2)
                        .clipShape(Capsule())
                        .overlay(Capsule().stroke(p.borderSubtle, lineWidth: 0.75))
                }
                .buttonStyle(.plain)
            }
            Spacer()
        }
        .frame(maxWidth: .infinity)
        .padding(.bottom, 80)
    }

    private func highlightedAttributed(
        _ text: String,
        query: String,
        normalColor: Color,
        highlightColor: Color
    ) -> AttributedString {
        var attr = AttributedString(text)
        attr.foregroundColor = normalColor
        let ranges = SearchScoring.findFuzzyHighlightRanges(in: text, query: query)
        for range in ranges {
            if let lower = AttributedString.Index(range.lowerBound, within: attr),
               let upper = AttributedString.Index(range.upperBound, within: attr),
               lower < upper {
                attr[lower..<upper].foregroundColor = highlightColor
                attr[lower..<upper].inlinePresentationIntent = .stronglyEmphasized
            }
        }
        return attr
    }
}
