import RokBotCore
import SwiftUI
import UIKit

struct HomeView: View {
    @Bindable var session: AppSessionViewModel
    let onOpenAgent: (String) -> Void

    @Environment(\.colorScheme) private var scheme
    @State private var showNewBotForm: Bool = false
    @State private var showNewGroupForm: Bool = false
    @State private var showNewSectionForm: Bool = false
    @State private var newSectionPreselectedIds: [String] = []
    @State private var editingBotsSection: SidebarSection?
    @State private var renamingSection: SidebarSection?
    @State private var renameSectionText: String = ""
    @State private var deletingSection: SidebarSection?
    @State private var renamingAgent: AgentSummary?
    @State private var renameAgentText: String = ""
    @State private var showNotificationsSheet: Bool = false
    @State private var showAccountSwitcherSheet: Bool = false
    @State private var showHiddenBotsSheet: Bool = false
    @State private var showFailuresSheet: Bool = false
    @State private var showSignInSheet: Bool = false
    @State private var deleteCandidate: AgentSummary?
    @State private var openSwipeAgentId: String? = nil
    @State private var listWidth: CGFloat = 390
    @State private var avatarPressed: Bool = false
    @State private var failedOutboxCount: Int = 0

    // Full-screen in-place crossfade Search state (1:1 r7-android-search.png)
    @State private var isSearchActive: Bool = false
    @State private var searchQuery: String = ""
    @State private var searchFilter: HomeSearchFilter = .all

    private var visibleAgents: [AgentSummary] {
        session.home.agents.filter { !$0.isHiddenFromSidebar }
    }

    private var hiddenAgents: [AgentSummary] {
        session.home.agents.filter { $0.isHiddenFromSidebar }
    }

    var body: some View {
        let _ = session.language
        let p = RokBotPalette.forScheme(scheme)
        let home = session.home

        ZStack(alignment: .bottom) {
            // MARK: Main Home Content (scroll-safe floating top bar via safeAreaInset)
            Group {
                if home.flatAgents.isEmpty {
                    ScrollView {
                        VStack(spacing: 0) {
                            bannersView(palette: p)
                            emptyStateView(palette: p)
                                .frame(minHeight: 420)
                        }
                        .padding(.bottom, 96)
                    }
                    .refreshable {
                        await session.refreshAll()
                        await refreshFailedOutboxCount()
                        RokBotHaptics.confirm()
                    }
                } else {
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 0) {
                            // Status Banners (UX_SPEC §3.5)
                            bannersView(palette: p)
                            if home.isGroupedArrangement {
                                if let pinnedSection = home.officialSections.first(where: {
                                    if case .pinned = $0.kind { return true }
                                    return false
                                }) {
                                    PinnedStrip(
                                        agents: pinnedSection.agents,
                                        pinnedIds: home.settings.pinnedAgentIds,
                                        containerWidth: listWidth,
                                        home: home,
                                        session: session,
                                        isOffline: session.shouldShowOfflineUI,
                                        onOpenAgent: { onOpenAgent($0) },
                                        menuContent: { agent in
                                            rowMenu(agent: agent, isPinned: true)
                                        }
                                    )
                                }
                                ForEach(home.groups) { group in
                                    let collapsed = home.collapseState.isCollapsed(group.key, rowCount: group.agents.count)
                                    sectionHeader(group: group, collapsed: collapsed, palette: p)

                                    if !collapsed {
                                        ForEach(group.agents) { agent in
                                            agentRow(agent: agent, groupKey: group.key, listWidth: listWidth, home: home, palette: p)
                                        }
                                    }
                                }
                            } else {
                                let sections = home.officialSections
                                let hasNamedSections = sections.contains { sec in
                                    if case .custom = sec.kind { return true }
                                    return false
                                }
                                ForEach(sections) { section in
                                    if case .pinned = section.kind {
                                        // Standalone 3-column centered PinnedStrip (no header, no divider)
                                        PinnedStrip(
                                            agents: section.agents,
                                            pinnedIds: home.settings.pinnedAgentIds,
                                            containerWidth: listWidth,
                                            home: home,
                                            session: session,
                                            isOffline: session.shouldShowOfflineUI,
                                            onOpenAgent: { onOpenAgent($0) },
                                            menuContent: { agent in
                                                rowMenu(agent: agent, isPinned: true)
                                            }
                                        )
                                    } else if !hasNamedSections, case .other = section.kind {
                                        // Clean flat list when user has no custom sections
                                        ForEach(section.agents) { agent in
                                            agentRow(agent: agent, groupKey: HomeArrangement.groupFor(agent), listWidth: listWidth, home: home, palette: p)
                                        }
                                    } else {
                                        let collapsed = home.isSectionCollapsed(section.id)
                                        officialSectionHeader(section: section, collapsed: collapsed, palette: p)

                                        if !collapsed {
                                            if section.agents.isEmpty {
                                                if case .custom(let customSec) = section.kind {
                                                    Button {
                                                        RokBotHaptics.tick()
                                                        editingBotsSection = customSec
                                                    } label: {
                                                        Text(L10n.t("暂无 Bot，点击添加或长按 Bot 移入此分组", "No Bots yet — tap to add or long-press a Bot to move here"))
                                                            .font(.system(size: 13))
                                                            .foregroundStyle(p.textMuted)
                                                            .padding(.horizontal, 16)
                                                            .padding(.vertical, 10)
                                                            .frame(maxWidth: .infinity, alignment: .leading)
                                                    }
                                                    .buttonStyle(.plain)
                                                } else {
                                                    Text(L10n.t("暂无 Bot", "No Bots yet"))
                                                        .font(.system(size: 13))
                                                        .foregroundStyle(p.textMuted)
                                                        .padding(.horizontal, 16)
                                                        .padding(.vertical, 10)
                                                }
                                            } else {
                                                ForEach(section.agents) { agent in
                                                    agentRow(agent: agent, groupKey: HomeArrangement.groupFor(agent), listWidth: listWidth, home: home, palette: p)
                                                }
                                            }
                                        }
                                    }
                                }
                            }

                            // Hidden Bots Section at bottom of list
                            if !hiddenAgents.isEmpty {
                                HiddenBotsSection(count: hiddenAgents.count) {
                                    RokBotHaptics.tick()
                                    showHiddenBotsSheet = true
                                }
                            }

                            Spacer().frame(height: 88)
                        }
                    }
                    .background(
                        GeometryReader { geo in
                            Color.clear
                                .onAppear { listWidth = geo.size.width }
                                .onChange(of: geo.size.width) { _, w in listWidth = w }
                        }
                    )
                    .refreshable {
                        withAnimation(RokBotMotion.swipe) {
                            openSwipeAgentId = nil
                        }
                        await session.refreshAll()
                        await refreshFailedOutboxCount()
                        RokBotHaptics.confirm()
                    }
                }

            }
            .safeAreaInset(edge: .top, spacing: 0) {
                topBar(home: home, palette: p)
                    .background(
                        LinearGradient(
                            gradient: Gradient(stops: [
                                .init(color: p.bgPaper.opacity(0.94), location: 0.0),
                                .init(color: p.bgPaper.opacity(0.76), location: 0.55),
                                .init(color: p.bgPaper.opacity(0.0), location: 1.0)
                            ]),
                            startPoint: .top,
                            endPoint: .bottom
                        )
                        .ignoresSafeArea(edges: .top)
                        .allowsHitTesting(false)
                    )
            }
            .opacity(isSearchActive ? 0 : 1)
            .allowsHitTesting(!isSearchActive)

            // Bottom Floating Bar (Connectors + Search Pill) over subtle scroll fade
            if !isSearchActive {
                ZStack(alignment: .bottom) {
                    LinearGradient(
                        colors: [p.bgPaper.opacity(0), p.bgPaper.opacity(0.86), p.bgPaper],
                        startPoint: .top,
                        endPoint: .bottom
                    )
                    .frame(height: 84)
                    .ignoresSafeArea(edges: .bottom)
                    .allowsHitTesting(false)

                    HStack(spacing: 10) {
                        let isAdminRole = (session.hostProfile?.user?.role ?? "").lowercased() == "admin"
                        if isAdminRole {
                            Button {
                                RokBotHaptics.lightClick()
                                session.isConnectorsPresented = true
                            } label: {
                                ZStack(alignment: .topTrailing) {
                                    Image(systemName: "square.grid.2x2")
                                        .font(.system(size: 21, weight: .semibold))
                                        .foregroundStyle(p.textPrimary)
                                    Image(systemName: "plus.circle.fill")
                                        .font(.system(size: 11, weight: .bold))
                                        .foregroundStyle(p.textPrimary)
                                        .background(p.bgCard.clipShape(Circle()))
                                        .offset(x: 5, y: -4)
                                }
                                .frame(width: 48, height: 48)
                                .rokBotGlassPill(in: Circle(), palette: p, scheme: scheme)
                            }
                            .buttonStyle(RokBotTactileButtonStyle())
                            .contextMenu {
                                Button {
                                    session.isConnectorsPresented = true
                                } label: {
                                    Label(L10n.t("连接应用与 MCP", "Connectors & Apps"), systemImage: "square.grid.2x2")
                                }
                                Button {
                                    session.isPluginsPresented = true
                                } label: {
                                    Label(L10n.t("插件市场与扩展", "Plugins Marketplace"), systemImage: "puzzlepiece.extension")
                                }
                                Button {
                                    showSignInSheet = true
                                } label: {
                                    Label(L10n.t("添加或切换账号", "Add / Switch Account"), systemImage: "person.2")
                                }
                            }
                            .accessibilityLabel(L10n.t("连接应用与 MCP", "Connectors & Apps"))
                        }

                        if !session.normalizedWorkbenchTabs.isEmpty {
                            Button {
                                RokBotHaptics.lightClick()
                                session.openWorkbench(tabId: nil)
                            } label: {
                                LucideTerminalIcon(lineWidth: 2.0)
                                    .foregroundStyle(p.textPrimary)
                                    .frame(width: 20, height: 20)
                                    .frame(width: 48, height: 48)
                                    .rokBotGlassPill(in: Circle(), palette: p, scheme: scheme)
                            }
                            .buttonStyle(RokBotTactileButtonStyle())
                            .contextMenu {
                                ForEach(session.normalizedWorkbenchTabs) { tab in
                                    Button {
                                        session.openWorkbench(tabId: tab.id)
                                    } label: {
                                        let sym = tab.icon == "terminal" ? "terminal" : (tab.icon == "globe" ? "globe" : "desktopcomputer")
                                        Label(tab.title.localized, systemImage: sym)
                                    }
                                }
                                Divider()
                                Button {
                                    session.isPluginsPresented = true
                                } label: {
                                    Label(L10n.t("插件市场与扩展", "Plugins Marketplace"), systemImage: "puzzlepiece.extension")
                                }
                            }
                            .accessibilityLabel(L10n.t("工作台", "Workbench"))
                        }

                        Button {
                            RokBotHaptics.lightClick()
                            withAnimation(.spring(response: 0.28, dampingFraction: 0.86)) {
                                isSearchActive = true
                            }
                        } label: {
                            HStack(spacing: 9) {
                                Image(systemName: "magnifyingglass")
                                    .font(.system(size: 20, weight: .medium))
                                    .foregroundStyle(p.textSecondary)
                                Text(L10n.t("搜索", "Search"))
                                    .font(.system(size: 16))
                                    .foregroundStyle(p.textMuted)
                                Spacer()
                            }
                            .padding(.horizontal, 18)
                            .frame(height: 48)
                            .rokBotGlassPill(in: Capsule(), palette: p, scheme: scheme)
                        }
                        .buttonStyle(RokBotTactileButtonStyle())
                        .accessibilityLabel(L10n.t("搜索", "Search"))
                    }
                    .padding(.horizontal, 18)
                    .padding(.bottom, 10)
                }
                .transition(.opacity)
            }

            // MARK: 1:1 Full-Screen Crossfade Search Overlay (`HomeSearchOverlay`)
            if isSearchActive {
                HomeSearchOverlay(
                    session: session,
                    query: $searchQuery,
                    filter: $searchFilter,
                    onClose: {
                        withAnimation(.spring(response: 0.26, dampingFraction: 0.88)) {
                            isSearchActive = false
                            searchQuery = ""
                            searchFilter = .all
                        }
                    },
                    onOpenAgent: { agentId in
                        onOpenAgent(agentId)
                    },
                    onOpenMessageHit: { agentId, entryId in
                        session.pendingJumpEntryId = entryId
                        session.home.pendingJumpEntryId = entryId
                        onOpenAgent(agentId)
                    },
                    agentContextMenu: { agent in
                        rowMenu(agent: agent, isPinned: home.isPinned(agent.id))
                    },
                    agentPreview: { agent in
                        AgentChatPreview(agent: agent, session: session)
                    }
                )
                .transition(.opacity)
                .zIndex(30)
            }
        }
        .background(p.bgPaper.ignoresSafeArea())
        .onAppear {
            if session.home.unreadFilter != .all {
                session.home.setUnreadFilter(.all)
            }
            if session.pluginRuntime == nil {
                Task { await session.refreshPluginRuntime() }
            }
            Task { await refreshFailedOutboxCount() }
        }
        .onChange(of: session.home.agents.count) { _, _ in
            Task { await refreshFailedOutboxCount() }
        }
        .sheet(isPresented: $showNewBotForm) {
            CreateBotSheet(home: home, globalAvatarStyle: session.globalAvatarStyle) { created in
                showNewBotForm = false
                onOpenAgent(created.id)
            }
            .presentationDetents([.fraction(0.95)])
            .presentationCornerRadius(RokBotRadius.sheet)
        }
        .sheet(isPresented: $showNewGroupForm) {
            CreateGroupSheet(home: home, session: session) { created in
                showNewGroupForm = false
                onOpenAgent(created.id)
            }
            .presentationDetents([.fraction(0.95)])
            .presentationCornerRadius(RokBotRadius.sheet)
        }
        .sheet(isPresented: $showNewSectionForm) {
            CreateSectionSheet(
                home: home,
                session: session,
                preselectedIds: newSectionPreselectedIds
            ) { sectionName in
                showNewSectionForm = false
                newSectionPreselectedIds = []
                session.showToast(L10n.t("已创建分组「\(sectionName)」", "Created section \"\(sectionName)\""))
            }
        }
        .sheet(item: $editingBotsSection) { sec in
            EditSectionBotsSheet(
                section: sec,
                home: home,
                session: session
            ) {
                editingBotsSection = nil
                session.showToast(L10n.t("分组 Bot 已更新", "Section updated"))
            }
        }
        .alert(
            L10n.t("重命名分组", "Rename Section"),
            isPresented: Binding(get: { renamingSection != nil }, set: { if !$0 { renamingSection = nil } })
        ) {
            TextField(L10n.t("分组名称（最多 32 字）", "Section name (max 32 chars)"), text: $renameSectionText)
            Button(L10n.t("保存", "Save")) {
                if let sec = renamingSection {
                    let nextName = SidebarSection.normalizeTitle(renameSectionText)
                    renamingSection = nil
                    if !nextName.isEmpty {
                        Task {
                            try? await home.renameSidebarSection(id: sec.id, name: nextName)
                            session.showToast(L10n.t("分组已重命名", "Section renamed"))
                        }
                    }
                }
            }
            Button(L10n.t("取消", "Cancel"), role: .cancel) { renamingSection = nil }
        }
        .alert(
            L10n.t("重命名 Bot", "Rename Bot"),
            isPresented: Binding(get: { renamingAgent != nil }, set: { if !$0 { renamingAgent = nil } })
        ) {
            TextField(L10n.t("名称", "Name"), text: $renameAgentText)
            Button(L10n.t("保存", "Save")) {
                if let target = renamingAgent {
                    let nextName = renameAgentText.trimmingCharacters(in: .whitespacesAndNewlines)
                    renamingAgent = nil
                    if !nextName.isEmpty {
                        Task {
                            do {
                                if let updated = try await session.http.updateAgent(
                                    id: target.id,
                                    name: nextName,
                                    title: nil,
                                    description: nil
                                ) {
                                    home.upsertAgent(updated)
                                } else {
                                    var copy = target
                                    copy.name = nextName
                                    home.upsertAgent(copy)
                                }
                                session.showToast(L10n.t("已重命名", "Renamed"))
                            } catch {
                                session.showToast(error.localizedDescription)
                            }
                        }
                    }
                }
            }
            Button(L10n.t("取消", "Cancel"), role: .cancel) { renamingAgent = nil }
        }
        .confirmationDialog(
            L10n.t("删除分组？", "Delete Section?"),
            isPresented: Binding(get: { deletingSection != nil }, set: { if !$0 { deletingSection = nil } }),
            titleVisibility: .visible
        ) {
            Button(L10n.t("删除分组", "Delete Section"), role: .destructive) {
                if let sec = deletingSection {
                    deletingSection = nil
                    Task {
                        try? await home.deleteSidebarSection(id: sec.id)
                        session.showToast(L10n.t("已删除分组，Bot 已移回其他 Bot", "Section deleted; Bots moved to Other Bots"))
                    }
                }
            }
            Button(L10n.t("取消", "Cancel"), role: .cancel) { deletingSection = nil }
        } message: {
            Text(L10n.t("仅删除分组，其中的 Bot 不会被删除。", "Only removes the section. Bots inside will stay in Other Bots."))
        }
        .sheet(isPresented: $showNotificationsSheet) {
            NotificationsCenterSheet(session: session) { agentId in
                showNotificationsSheet = false
                onOpenAgent(agentId)
            }
        }
        .sheet(isPresented: $showAccountSwitcherSheet) {
            AccountSwitcherSheet(
                session: session,
                onOpenSettings: {
                    showAccountSwitcherSheet = false
                    session.isSettingsPresented = true
                },
                onAddAccount: {
                    showAccountSwitcherSheet = false
                    showSignInSheet = true
                }
            )
            .presentationDetents([.medium, .large])
            .presentationCornerRadius(RokBotRadius.sheet)
        }
        .sheet(isPresented: $showHiddenBotsSheet) {
            HiddenBotsSheet(
                hiddenAgents: hiddenAgents,
                session: session,
                onOpenAgent: { agentId in
                    showHiddenBotsSheet = false
                    onOpenAgent(agentId)
                },
                onUnhide: { agent in
                    let wasLastHidden = hiddenAgents.count <= 1
                    Task {
                        do {
                            try await home.unhideAgent(agent.id)
                            if wasLastHidden { showHiddenBotsSheet = false }
                            session.showToast(L10n.t("已恢复显示 \(agent.name)", "Unhid \(agent.name)"))
                        } catch {
                            session.showToast(error.localizedDescription)
                        }
                    }
                }
            )
            .presentationDetents([.medium, .large])
            .presentationCornerRadius(RokBotRadius.sheet)
        }
        .sheet(isPresented: $showFailuresSheet, onDismiss: {
            Task { await refreshFailedOutboxCount() }
        }) {
            FailedSendsSheet(session: session) { agentId in
                showFailuresSheet = false
                onOpenAgent(agentId)
            }
            .presentationDetents([.medium, .large])
            .presentationCornerRadius(RokBotRadius.sheet)
        }
        .sheet(isPresented: $showSignInSheet) {
            PairingView(session: session, isModal: true, startInLoginForm: true) {
                showSignInSheet = false
            }
        }
        .confirmationDialog(
            L10n.t("删除 Bot？", "Delete Bot?"),
            isPresented: Binding(get: { deleteCandidate != nil }, set: { if !$0 { deleteCandidate = nil } }),
            titleVisibility: .visible
        ) {
            Button(L10n.t("删除", "Delete"), role: .destructive) {
                if let target = deleteCandidate {
                    deleteCandidate = nil
                    Task {
                        do {
                            try await home.deleteAgent(target.id)
                            session.showToast(L10n.t("已删除 \(target.name)", "\(target.name) deleted"))
                        } catch {
                            session.showToast(error.localizedDescription)
                        }
                    }
                }
            }
            Button(L10n.t("取消", "Cancel"), role: .cancel) {
                deleteCandidate = nil
            }
        } message: {
            Text(L10n.t("删除后将清除该对话。", "This removes the Bot and its conversation."))
        }
    }

    // MARK: - Top Bar

    private func topBar(home: HomeViewModel, palette p: RokBotPalette) -> some View {
        HStack(spacing: 8) {
            // Crisp User Avatar (42pt frosted glass): single-tap -> Settings, long-press -> Account Switcher Sheet
            ZStack(alignment: .topTrailing) {
                UserProfileAvatarView(
                    name: session.profileDisplayName ?? session.hostProfile?.user?.displayName ?? "R",
                    dataUrl: session.profileAvatarDataUrl,
                    size: 40
                )
                .padding(2)
                .rokBotGlassPill(in: Circle(), palette: p, scheme: scheme)

                if session.availableAppUpdate != nil {
                    Circle()
                        .fill(p.blueAccent)
                        .frame(width: 9, height: 9)
                        .overlay(Circle().stroke(p.bgPaper, lineWidth: 1.5))
                        .offset(x: 1, y: 1)
                }
            }
            .scaleEffect(avatarPressed ? 0.95 : 1.0)
            .animation(RokBotMotion.tactile, value: avatarPressed)
            .frame(minWidth: RokBotSize.minTouchTarget, minHeight: RokBotSize.minTouchTarget)
            .contentShape(Circle())
            .onTapGesture {
                RokBotHaptics.lightClick()
                session.isSettingsPresented = true
            }
            .onLongPressGesture(minimumDuration: 0.45, perform: {
                RokBotHaptics.heavyClick()
                showAccountSwitcherSheet = true
            }, onPressingChanged: { pressing in
                avatarPressed = pressing
            })
            .accessibilityElement()
            .accessibilityLabel(L10n.t("设置与切换账号", "Settings and switch account"))
            .accessibilityHint(L10n.t("轻点打开设置，长按切换账号", "Tap for Settings, long press to switch account"))
            .accessibilityAddTraits(.isButton)

            Spacer(minLength: 4)

            if session.isVoiceCallPresented && !session.isVoiceCallExpanded {
                HomeHiddenCallButtonHost(session: session)
            }

            if failedOutboxCount > 0 {
                FailuresButton(count: failedOutboxCount) {
                    RokBotHaptics.lightClick()
                    showFailuresSheet = true
                }
            }

            NotificationBellButton(
                isGrouped: home.isGroupedArrangement,
                hasUnreadNotifications: session.hasUnreadNotification,
                onTap: {
                    let next = home.toggleListArrangement()
                    session.showToast(
                        next == HomeListArrangement.lastMessage.rawValue
                            ? L10n.t("会话列表：待处理 → 进行中 → 未读 → 已读，按最后消息排序", "Chats: needs attention → in progress → unread → read, by last message")
                            : L10n.t("会话列表：默认 BOT 分组", "Chats: default BOT grouping")
                    )
                },
                onLongPress: {
                    Task { await session.openNotifications() }
                    showNotificationsSheet = true
                }
            )

            Menu {
                Button {
                    RokBotHaptics.menuSelect()
                    showNewBotForm = true
                } label: {
                    Label(L10n.t("新建 Bot", "New Bot"), systemImage: "sparkles")
                }
                Button {
                    RokBotHaptics.menuSelect()
                    showNewGroupForm = true
                } label: {
                    Label(L10n.t("新建群组", "New Group"), systemImage: "person.2")
                }
                Button {
                    RokBotHaptics.menuSelect()
                    newSectionPreselectedIds = []
                    showNewSectionForm = true
                } label: {
                    Label(L10n.t("新建分组", "New Section"), systemImage: "rectangle.stack.badge.plus")
                }
            } label: {
                Image(systemName: "plus")
                    .font(.system(size: 21, weight: .medium))
                    .foregroundStyle(p.textPrimary)
                    .frame(width: 44, height: 44)
                    .rokBotGlassPill(in: Circle(), palette: p, scheme: scheme)
                    .contentShape(Circle())
            }
            .frame(minWidth: RokBotSize.minTouchTarget, minHeight: RokBotSize.minTouchTarget)
            .accessibilityLabel(L10n.t("新建", "New"))
        }
        .padding(.horizontal, 18)
        .padding(.vertical, RokBotPad.headerVertical)
    }

    private func refreshFailedOutboxCount() async {
        guard let hostId = session.hostProfile?.hostId, !hostId.isEmpty else {
            failedOutboxCount = 0
            return
        }
        let items = await session.store.loadOutbox(hostId: hostId)
        failedOutboxCount = items.count
    }

    private var resolvedTimeZone: TimeZone {
        if session.home.settings.userTimeZoneOverride,
           let id = session.home.settings.userTimeZone,
           let tz = TimeZone(identifier: id) {
            return tz
        }
        return .current
    }

    @ViewBuilder
    private func bannersView(palette p: RokBotPalette) -> some View {
        VStack(spacing: 6) {
            if let upd = session.availableAppUpdate, !session.isAppUpdateDismissed {
                HStack(spacing: 10) {
                    Image(systemName: "arrow.down.circle.fill")
                        .font(.system(size: 16))
                        .foregroundStyle(p.textPrimary)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(L10n.t("发现新版本 v\(upd.versionName)", "Update v\(upd.versionName) available"))
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(p.textPrimary)
                        Text(upd.deltas.isEmpty
                             ? L10n.t("点击查看更新说明与安装", "Tap to view details and install")
                             : L10n.t("支持 RBDELTA1 增量更新 · 点击查看", "Delta update available · Tap to view"))
                            .font(.system(size: 11.5))
                            .foregroundStyle(p.textSecondary)
                            .lineLimit(1)
                    }
                    Spacer()
                    Button {
                        session.dismissAppUpdateBanner()
                    } label: {
                        Image(systemName: "xmark")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(p.textMuted)
                            .padding(4)
                    }
                    .buttonStyle(.plain)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 9)
                .background(p.bgCard)
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(p.border, lineWidth: 0.8))
                .padding(.horizontal, 16)
                .contentShape(Rectangle())
                .onTapGesture {
                    session.settingsDeepLinkAnchor = "updates"
                    session.isSettingsPresented = true
                }
            }

            if session.shouldShowOfflineUI || session.isManualReconnecting || session.lastReconnectError != nil {
                let isRetrying = session.isManualReconnecting
                let errText = isRetrying ? nil : session.lastReconnectError
                let hasErr = (errText?.isEmpty == false)
                let tint = hasErr ? p.danger : p.warning
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 8) {
                        if isRetrying {
                            ProgressView()
                                .scaleEffect(0.75)
                                .tint(p.warning)
                        } else {
                            Image(systemName: hasErr ? "exclamationmark.triangle.fill" : "wifi.slash")
                                .font(.system(size: 13))
                                .foregroundStyle(tint)
                        }
                        VStack(alignment: .leading, spacing: 2) {
                            Text(isRetrying
                                 ? L10n.t("正在重连 Host…", "Reconnecting to Host…")
                                 : (hasErr ? L10n.t("仍未连接到 Host", "Still not connected") : L10n.t("未连接到 Host", "Not connected")))
                                .font(.system(size: 13, weight: .medium))
                                .foregroundStyle(p.textPrimary)
                                .lineLimit(1)
                            if let errText, !errText.isEmpty {
                                Text(errText)
                                    .font(.system(size: 11.5))
                                    .foregroundStyle(p.danger)
                                    .lineLimit(2)
                            }
                        }
                        Spacer(minLength: 4)
                        Button(L10n.t("诊断", "Diag")) {
                            RokBotHaptics.lightClick()
                            session.settingsDeepLinkAnchor = "diagnostics"
                            session.isSettingsPresented = true
                        }
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(p.blueAccent)
                        Button(isRetrying ? L10n.t("重连中…", "Retrying…") : L10n.t("重试", "Retry")) {
                            RokBotHaptics.lightClick()
                            session.reconnectNow()
                        }
                        .disabled(isRetrying)
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(isRetrying ? tint.opacity(0.6) : tint)
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .background(tint.opacity(0.12))
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(tint.opacity(0.28), lineWidth: 0.8))
                .padding(.horizontal, 16)
            }

            if session.needsModel {
                HStack {
                    Image(systemName: "cpu")
                    Text(L10n.t("尚未配置模型", "Model not configured"))
                        .font(.system(size: 13, weight: .medium))
                    Spacer()
                    Button(L10n.t("去配置", "Configure")) {
                        session.settingsDeepLinkAnchor = "model"
                        session.isSettingsPresented = true
                    }
                    .font(.system(size: 13, weight: .bold))
                }
                .foregroundStyle(p.blueAccent)
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .background(p.blueAccent.opacity(0.1))
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                .padding(.horizontal, 16)
            }

            if let diskWarn = session.diskPressureWarning {
                HStack {
                    Image(systemName: "externaldrive.badge.exclamationmark")
                    Text(diskWarn)
                        .font(.system(size: 13, weight: .medium))
                    Spacer()
                }
                .foregroundStyle(p.danger)
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .background(p.danger.opacity(0.1))
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                .padding(.horizontal, 16)
            }
        }
    }

    private func agentRow(agent: AgentSummary, groupKey: HomeGroupKey, listWidth: CGFloat, home: HomeViewModel, palette p: RokBotPalette) -> some View {
        let pinned = home.isPinned(agent.id)
        let isMain = home.isMainBot(agent)
        return AgentSwipeRow(
            agent: agent,
            isPinned: pinned,
            containerWidth: listWidth,
            openSwipeAgentId: $openSwipeAgentId,
            onOpen: { onOpenAgent(agent.id) },
            onTogglePin: {
                Task {
                    do {
                        try await home.togglePin(agent.id)
                        RokBotHaptics.confirm()
                    } catch {
                        RokBotHaptics.reject()
                        session.showToast(error.localizedDescription)
                    }
                }
            },
            onToggleRead: {
                Task {
                    do {
                        try await home.toggleReadState(agent)
                        RokBotHaptics.confirm()
                    } catch {
                        RokBotHaptics.reject()
                        session.showToast(error.localizedDescription)
                    }
                }
            },
            onHide: {
                Task {
                    do {
                        try await home.hideAgent(agent.id)
                        RokBotHaptics.confirm()
                        session.showToast(L10n.t("已隐藏，可在列表底部恢复", "Hidden — restore from Hidden Bots"))
                    } catch {
                        RokBotHaptics.reject()
                        session.showToast(error.localizedDescription)
                    }
                }
            }
        ) {
            AgentListRow(
                agent: agent,
                groupKey: groupKey,
                members: home.memberAvatars(for: agent),
                draft: home.draftsByAgentId[agent.id],
                isPinned: pinned,
                isMain: isMain,
                isOffline: session.shouldShowOfflineUI,
                globalStyle: session.globalAvatarStyle,
                timeZone: resolvedTimeZone,
                http: session.http
            )
            .equatable()
        } contextMenuContent: {
            rowMenu(agent: agent, isPinned: pinned)
        } previewContent: {
            AgentChatPreview(agent: agent, session: session)
        }
    }

    private func sectionHeader(group: HomeSectionGroup, collapsed: Bool, palette p: RokBotPalette) -> some View {
        Button {
            RokBotHaptics.tick()
            withAnimation(RokBotMotion.tactile) {
                session.home.toggleSection(group.key, rowCount: group.agents.count)
            }
        } label: {
            HStack(spacing: 6) {
                Text(collapsed ? "\(group.key.title) · \(group.agents.count)" : group.key.title)
                    .font(.system(size: 14.5, weight: .semibold))
                    .foregroundStyle(p.textSecondary)
                Image(systemName: "chevron.down")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(p.textMuted)
                    .rotationEffect(.degrees(collapsed ? -90 : 0))
                    .animation(RokBotMotion.tactile, value: collapsed)
                Spacer()
            }
            .padding(.horizontal, 16)
            .padding(.top, RokBotPad.sectionLabelTop)
            .padding(.bottom, RokBotPad.sectionLabelBottom)
            .contentShape(Rectangle())
        }
        .buttonStyle(RokBotRowPressStyle())
        .accessibilityValue(collapsed ? L10n.t("已折叠", "Collapsed") : L10n.t("已展开", "Expanded"))
    }

    /// Clean sentence-case custom section headers — ZERO folder icons anywhere!
    @ViewBuilder
    private func officialSectionHeader(section: HomeOfficialSection, collapsed: Bool, palette p: RokBotPalette) -> some View {
        let displayTitle = SidebarSection.normalizeTitle(section.title)
        let headerButton = Button {
            RokBotHaptics.tick()
            withAnimation(RokBotMotion.tactile) {
                session.home.toggleCollapsedSectionId(section.id)
            }
        } label: {
            HStack(spacing: 6) {
                if case .pinned = section.kind {
                    Image(systemName: "pin.fill")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(p.textMuted)
                }
                Text(displayTitle.isEmpty ? section.title : displayTitle)
                    .font(.system(size: 14.5, weight: .semibold))
                    .foregroundStyle(p.textSecondary)
                    .lineLimit(1)
                    .truncationMode(.tail)
                if collapsed {
                    Text("\(section.agents.count)")
                        .font(.system(size: 11.5, weight: .medium, design: .rounded))
                        .foregroundStyle(p.textMuted)
                }
                Image(systemName: "chevron.down")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(p.textMuted)
                    .rotationEffect(.degrees(collapsed ? -90 : 0))
                    .animation(RokBotMotion.tactile, value: collapsed)
                Spacer(minLength: 8)
            }
            .padding(.horizontal, 16)
            .padding(.top, RokBotPad.sectionLabelTop)
            .padding(.bottom, RokBotPad.sectionLabelBottom)
            .contentShape(Rectangle())
        }
        .buttonStyle(RokBotRowPressStyle())
        .accessibilityValue(collapsed ? L10n.t("已折叠", "Collapsed") : L10n.t("已展开", "Expanded"))

        if case .custom(let customSec) = section.kind {
            headerButton.contextMenu {
                if session.home.canMoveSectionUp(id: customSec.id) {
                    Button {
                        Task { try? await session.home.moveSidebarSectionUp(id: customSec.id) }
                    } label: {
                        Label(L10n.t("上移分组", "Move up"), systemImage: "arrow.up")
                    }
                }
                if session.home.canMoveSectionDown(id: customSec.id) {
                    Button {
                        Task { try? await session.home.moveSidebarSectionDown(id: customSec.id) }
                    } label: {
                        Label(L10n.t("下移分组", "Move down"), systemImage: "arrow.down")
                    }
                }
                Button {
                    renameSectionText = customSec.displayTitle
                    renamingSection = customSec
                } label: {
                    Label(L10n.t("重命名分组", "Rename"), systemImage: "pencil")
                }
                Button {
                    editingBotsSection = customSec
                } label: {
                    Label(L10n.t("管理分组 Bot", "Edit Bots"), systemImage: "checklist")
                }
                Divider()
                Button(role: .destructive) {
                    deletingSection = customSec
                } label: {
                    Label(L10n.t("删除分组", "Delete"), systemImage: "trash")
                }
            }
        } else {
            headerButton
        }
    }

    private func emptyStateView(palette p: RokBotPalette) -> some View {
        VStack(spacing: 14) {
            Spacer()
            if session.connectionState == .connecting && session.home.agents.isEmpty {
                ProgressView()
                    .tint(p.textPrimary)
                Text(L10n.t("正在同步 Bot 列表…", "Loading Bots…"))
                    .font(.system(size: 14.5))
                    .foregroundStyle(p.textSecondary)
            } else if (session.shouldShowOfflineUI || session.isManualReconnecting || session.lastReconnectError != nil) && session.home.agents.isEmpty {
                let isRetrying = session.isManualReconnecting
                let errText = isRetrying ? nil : session.lastReconnectError
                let hasErr = (errText?.isEmpty == false)
                if isRetrying {
                    ProgressView()
                        .tint(p.warning)
                        .scaleEffect(1.2)
                } else {
                    Image(systemName: hasErr ? "exclamationmark.triangle" : "wifi.slash")
                        .font(.system(size: 44))
                        .foregroundStyle(hasErr ? p.danger : p.textMuted)
                }
                Text(isRetrying
                     ? L10n.t("正在重连 Host…", "Reconnecting to Host…")
                     : (hasErr ? L10n.t("仍无法连接到 Host", "Still unable to reach Host") : L10n.t("暂时无法连接到 Host", "Unable to reach Host")))
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(p.textPrimary)
                if let errText, !errText.isEmpty {
                    Text(errText)
                        .font(.system(size: 13))
                        .foregroundStyle(p.danger)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 28)
                }
                Button {
                    RokBotHaptics.lightClick()
                    session.reconnectNow()
                } label: {
                    Text(isRetrying ? L10n.t("重连中…", "Retrying…") : L10n.t("重试连接", "Retry"))
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(p.accentText)
                        .padding(.horizontal, 22)
                        .frame(height: 40)
                        .background(isRetrying ? p.accent.opacity(0.6) : p.accent)
                        .clipShape(Capsule())
                }
                .disabled(isRetrying)
                .buttonStyle(.plain)
                Button {
                    RokBotHaptics.lightClick()
                    session.settingsDeepLinkAnchor = "diagnostics"
                    session.isSettingsPresented = true
                } label: {
                    Text(L10n.t("运行诊断", "Run Diagnostics"))
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(p.textPrimary)
                        .padding(.horizontal, 20)
                        .frame(height: 36)
                        .background(p.bgCard)
                        .clipShape(Capsule())
                        .overlay(Capsule().stroke(p.border, lineWidth: 1))
                }
                .buttonStyle(.plain)
            } else if visibleAgents.isEmpty && !hiddenAgents.isEmpty {
                Image(systemName: "eye.slash")
                    .font(.system(size: 44))
                    .foregroundStyle(p.textMuted)
                Text(L10n.t("所有 Bot 均已隐藏", "All Bots are hidden"))
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(p.textPrimary)
                Button {
                    RokBotHaptics.lightClick()
                    showHiddenBotsSheet = true
                } label: {
                    Text(L10n.t("查看已隐藏的 Bot (\(hiddenAgents.count))", "Show hidden Bots (\(hiddenAgents.count))"))
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(p.accentText)
                        .padding(.horizontal, 20)
                        .frame(height: 40)
                        .background(p.accent)
                        .clipShape(Capsule())
                }
                .buttonStyle(.plain)
                Button {
                    showNewBotForm = true
                } label: {
                    Text(L10n.t("新建 Bot", "New Bot"))
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(p.textPrimary)
                        .padding(.horizontal, 20)
                        .frame(height: 38)
                        .background(p.bgSurface2)
                        .clipShape(Capsule())
                }
                .buttonStyle(.plain)
            } else {
                Image(systemName: "bubble.left.and.bubble.right")
                    .font(.system(size: 48))
                    .foregroundStyle(p.textMuted)
                Text(L10n.t("还没有 Bot", "No Bots yet"))
                    .font(.system(size: 18, weight: .semibold))
                    .foregroundStyle(p.textPrimary)
                Button {
                    showNewBotForm = true
                } label: {
                    Text(L10n.t("新建 Bot", "New Bot"))
                        .font(.system(size: 15, weight: .bold))
                        .foregroundStyle(p.accentText)
                        .padding(.horizontal, 24)
                        .frame(height: 44)
                        .background(p.accent)
                        .clipShape(Capsule())
                }
                .buttonStyle(.plain)
            }
            Spacer()
        }
        .frame(maxWidth: .infinity)
    }

    @ViewBuilder
    private func rowMenu(agent: AgentSummary, isPinned: Bool) -> some View {
        let currentSection = session.home.sectionForAgent(agent.id)
        let customSections = session.home.settings.sidebarSections
        let isUnread = HomeArrangement.groupFor(agent) == .unread || agent.hasUnread || agent.unreadCount > 0

        Button {
            Task {
                do {
                    try await session.home.toggleReadState(agent)
                    RokBotHaptics.confirm()
                } catch {
                    RokBotHaptics.reject()
                    session.showToast(error.localizedDescription)
                }
            }
        } label: {
            Label(
                isUnread ? L10n.t("标为已读", "Mark Read") : L10n.t("标为未读", "Mark Unread"),
                systemImage: isUnread ? "envelope.open" : "envelope.badge"
            )
        }

        if isPinned {
            Button {
                Task {
                    do {
                        try await session.home.togglePin(agent.id)
                        RokBotHaptics.confirm()
                        session.showToast(L10n.t("已取消置顶", "Unpinned"))
                    } catch {
                        RokBotHaptics.reject()
                        session.showToast(error.localizedDescription)
                    }
                }
            } label: {
                Label(L10n.t("取消置顶", "Unpin"), systemImage: "pin.slash")
            }

            if !agent.isGroup {
                let isMain = session.home.isMainBot(agent)
                Button {
                    RokBotHaptics.menuSelect()
                    Task {
                        do {
                            try await session.home.setMainAgent(isMain ? nil : agent.id)
                            session.showToast(
                                isMain
                                    ? L10n.t("已取消主 Bot 标记", "Cleared Main Bot")
                                    : L10n.t("已将 \(agent.name) 设为主 Bot", "Set \(agent.name) as Main Bot")
                            )
                        } catch {
                            session.showToast(error.localizedDescription)
                        }
                    }
                } label: {
                    Label(
                        isMain ? L10n.t("取消主 Bot", "Unset Main Bot") : L10n.t("设为主 Bot", "Set as Main Bot"),
                        systemImage: isMain ? "star.fill" : "star"
                    )
                }
            }
        } else {
            Button {
                Task {
                    do {
                        try await session.home.togglePin(agent.id)
                        RokBotHaptics.confirm()
                        session.showToast(L10n.t("已置顶到首页", "Pinned to Home"))
                    } catch {
                        RokBotHaptics.reject()
                        session.showToast(error.localizedDescription)
                    }
                }
            } label: {
                Label(L10n.t("置顶", "Pin"), systemImage: "pin")
            }

            if !agent.isGroup {
                let isMain = session.home.isMainBot(agent)
                Button {
                    RokBotHaptics.menuSelect()
                    Task {
                        do {
                            try await session.home.setMainAgent(isMain ? nil : agent.id)
                            session.showToast(
                                isMain
                                    ? L10n.t("已取消主 Bot 标记", "Cleared Main Bot")
                                    : L10n.t("已将 \(agent.name) 设为主 Bot", "Set \(agent.name) as Main Bot")
                            )
                        } catch {
                            session.showToast(error.localizedDescription)
                        }
                    }
                } label: {
                    Label(
                        isMain ? L10n.t("取消主 Bot", "Unset Main Bot") : L10n.t("设为主 Bot", "Set as Main Bot"),
                        systemImage: isMain ? "star.fill" : "star"
                    )
                }
            }

            Menu {
                ForEach(customSections) { sec in
                    Button {
                        Task {
                            do {
                                try await session.home.moveAgent(agent.id, toSectionId: sec.id)
                                RokBotHaptics.confirm()
                                session.showToast(L10n.t("已移入「\(sec.displayTitle)」", "Moved to \"\(sec.displayTitle)\""))
                            } catch {
                                RokBotHaptics.reject()
                                session.showToast(error.localizedDescription)
                            }
                        }
                    } label: {
                        if currentSection?.id == sec.id {
                            Label(sec.displayTitle, systemImage: "checkmark")
                        } else {
                            Text(sec.displayTitle)
                        }
                    }
                }
                if currentSection != nil {
                    Divider()
                    Button {
                        Task {
                            do {
                                try await session.home.moveAgent(agent.id, toSectionId: nil)
                                RokBotHaptics.confirm()
                                session.showToast(L10n.t("已移至其他 Bot", "Moved to Other Bots"))
                            } catch {
                                RokBotHaptics.reject()
                                session.showToast(error.localizedDescription)
                            }
                        }
                    } label: {
                        Label(L10n.t("移出分组（其他 Bot）", "Remove from Group"), systemImage: "minus.circle")
                    }
                }
                Divider()
                Button {
                    newSectionPreselectedIds = [agent.id]
                    showNewSectionForm = true
                } label: {
                    Label(L10n.t("新建分组…", "New Section…"), systemImage: "plus.circle")
                }
            } label: {
                Label(L10n.t("移入分组", "Move to"), systemImage: "rectangle.stack")
            }
        }

        Button {
            renameAgentText = agent.name
            renamingAgent = agent
        } label: {
            Label(L10n.t("重命名", "Rename"), systemImage: "pencil")
        }

        Divider()

        Button(role: .destructive) {
            Task {
                do {
                    try await session.home.hideAgent(agent.id)
                    RokBotHaptics.confirm()
                    session.showToast(L10n.t("已隐藏，可在列表底部恢复", "Hidden — restore from Hidden Bots"))
                } catch {
                    RokBotHaptics.reject()
                    session.showToast(error.localizedDescription)
                }
            }
        } label: {
            Label(L10n.t("隐藏", "Hide"), systemImage: "eye.slash")
        }

        Menu {
            Button {
                RokBotHaptics.lightClick()
                UIPasteboard.general.string = agent.id
                session.showToast(L10n.t("已复制 Bot ID", "Bot ID copied"))
            } label: {
                Label(L10n.t("复制 Bot ID", "Copy ID"), systemImage: "doc.on.doc")
            }

            Button {
                Task {
                    do {
                        try await session.home.toggleNotifications(agent)
                        RokBotHaptics.confirm()
                        session.showToast(
                            agent.notifyOnUpdatesEnabled
                                ? L10n.t("已静音此 Bot 通知", "Notifications muted")
                                : L10n.t("已开启此 Bot 通知", "Notifications enabled")
                        )
                    } catch {
                        RokBotHaptics.reject()
                        session.showToast(error.localizedDescription)
                    }
                }
            } label: {
                Label(
                    agent.notifyOnUpdatesEnabled ? L10n.t("关闭通知", "Mute notifications") : L10n.t("开启通知", "Enable notifications"),
                    systemImage: agent.notifyOnUpdatesEnabled ? "bell.slash" : "bell"
                )
            }

            if !session.home.isMainBot(agent) {
                Divider()
                Button(role: .destructive) {
                    deleteCandidate = agent
                } label: {
                    Label(L10n.t("删除", "Delete"), systemImage: "trash")
                }
            }
        } label: {
            Label(L10n.t("更多", "More"), systemImage: "ellipsis.circle")
        }
    }
}
