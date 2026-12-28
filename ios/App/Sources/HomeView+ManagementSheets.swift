import RokBotCore
import SwiftUI
import UIKit

// MARK: - Hidden Bots, Failed Sends & Notification History Sheets

struct HiddenBotsSheet: View {
    let hiddenAgents: [AgentSummary]
    let session: AppSessionViewModel
    let onOpenAgent: (String) -> Void
    let onUnhide: (AgentSummary) -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        NavigationStack {
            Group {
                if hiddenAgents.isEmpty {
                    ContentUnavailableView(
                        L10n.t("没有已隐藏的 Bot", "No hidden Bots"),
                        systemImage: "eye"
                    )
                } else {
                    List {
                        ForEach(hiddenAgents) { agent in
                            HStack(spacing: 12) {
                                Button {
                                    onOpenAgent(agent.id)
                                } label: {
                                    HStack(spacing: 12) {
                                        AgentAvatarView(
                                            agent: agent,
                                            members: session.home.memberAvatars(for: agent),
                                            size: 38,
                                            globalStyle: session.globalAvatarStyle,
                                            http: session.http
                                        )
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(agent.name)
                                                .font(.system(size: 15, weight: .semibold))
                                                .foregroundStyle(p.textPrimary)
                                                .lineLimit(1)
                                            if !agent.title.isEmpty {
                                                Text(agent.title)
                                                    .font(.system(size: 12))
                                                    .foregroundStyle(p.textSecondary)
                                                    .lineLimit(1)
                                            }
                                        }
                                    }
                                }
                                .buttonStyle(.plain)

                                Spacer()

                                Button(L10n.t("恢复显示", "Unhide")) {
                                    RokBotHaptics.tick()
                                    onUnhide(agent)
                                }
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(p.blueAccent)
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
            }
            .navigationTitle(L10n.t("已隐藏的 Bot", "Hidden Bots"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L10n.t("关闭", "Close")) { dismiss() }
                }
            }
        }
    }
}

struct FailedSendsSheet: View {
    let session: AppSessionViewModel
    let onOpenAgent: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme

    @State private var items: [OutboxItem] = []
    @State private var isLoading = true

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        NavigationStack {
            Group {
                if isLoading {
                    ProgressView()
                } else if items.isEmpty {
                    ContentUnavailableView(
                        L10n.t("暂无发送失败的消息", "No failed messages"),
                        systemImage: "checkmark.circle"
                    )
                } else {
                    List {
                        ForEach(items) { outbox in
                            let agent = session.home.agent(for: outbox.agentId)
                            HStack(spacing: 10) {
                                Button {
                                    onOpenAgent(outbox.agentId)
                                } label: {
                                    HStack(spacing: 10) {
                                        if let agent {
                                            AgentAvatarView(
                                                agent: agent,
                                                members: session.home.memberAvatars(for: agent),
                                                size: 36,
                                                globalStyle: session.globalAvatarStyle,
                                                http: session.http
                                            )
                                        }
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(agent?.name ?? outbox.agentId)
                                                .font(.system(size: 14.5, weight: .semibold))
                                                .foregroundStyle(p.textPrimary)
                                            Text(outbox.prompt.isEmpty ? L10n.t("[附件消息]", "[Attachment]") : outbox.prompt)
                                                .font(.system(size: 13))
                                                .foregroundStyle(p.textSecondary)
                                                .lineLimit(1)
                                            if let err = outbox.lastError, !err.isEmpty {
                                                Text(err)
                                                    .font(.system(size: 11.5))
                                                    .foregroundStyle(p.danger)
                                                    .lineLimit(1)
                                            }
                                        }
                                    }
                                }
                                .buttonStyle(.plain)

                                Spacer()

                                Button {
                                    RokBotHaptics.tick()
                                    Task {
                                        await session.retryOutboxItem(id: outbox.id)
                                        await reload()
                                    }
                                } label: {
                                    Image(systemName: "arrow.clockwise")
                                        .foregroundStyle(p.blueAccent)
                                }
                                .buttonStyle(.plain)

                                Button {
                                    RokBotHaptics.tick()
                                    Task {
                                        await session.discardOutboxItem(id: outbox.id)
                                        await reload()
                                    }
                                } label: {
                                    Image(systemName: "trash")
                                        .foregroundStyle(p.danger)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
            }
            .navigationTitle(L10n.t("未发送成功的消息", "Failed Sends"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L10n.t("关闭", "Close")) { dismiss() }
                }
            }
            .task {
                await reload()
            }
        }
    }

    private func reload() async {
        isLoading = true
        defer { isLoading = false }
        guard let hostId = session.hostProfile?.hostId, !hostId.isEmpty else {
            items = []
            return
        }
        items = await session.store.loadOutbox(hostId: hostId)
    }
}

enum NotificationsInboxTab: String, CaseIterable {
    case notifications
    case activity
}

struct NotificationsCenterSheet: View {
    let session: AppSessionViewModel
    let onOpenAgent: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme
    @State private var selectedTab: NotificationsInboxTab = .notifications
    @State private var showClearConfirm = false
    @State private var isSendingTest = false
    @State private var busyItemId: String?

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        NavigationStack {
            List {
                Section {
                    RokBotSegmentedTabs(
                        options: [
                            RokBotSegmentedTabOption(
                                value: NotificationsInboxTab.notifications,
                                label: session.unreadNotificationCount > 0
                                    ? L10n.t("通知 (\(session.unreadNotificationCount))", "Notifications (\(session.unreadNotificationCount))")
                                    : L10n.t("通知", "Notifications")
                            ),
                            RokBotSegmentedTabOption(
                                value: NotificationsInboxTab.activity,
                                label: session.unreadActivityInboxCount > 0
                                    ? L10n.t("动态 (\(session.unreadActivityInboxCount))", "Activity (\(session.unreadActivityInboxCount))")
                                    : L10n.t("动态", "Activity")
                            ),
                        ],
                        selection: $selectedTab,
                        accentColor: p.textPrimary,
                        isCompact: true
                    )
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
                }

                if selectedTab == .notifications {
                    Section {
                        HStack(spacing: 12) {
                            Image(systemName: session.notificationsEnabled ? "bell.fill" : "bell.slash")
                                .font(.system(size: 16, weight: .semibold))
                                .foregroundStyle(session.notificationsEnabled ? p.blueAccent : p.textMuted)
                                .frame(width: 28)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(L10n.t("通知", "Notifications"))
                                    .font(.system(size: 16, weight: .semibold))
                                    .foregroundStyle(p.textPrimary)
                                Text(session.notificationsEnabled
                                     ? L10n.t("Bot 的回复与任务进展会提醒你", "You'll be alerted to replies and task updates")
                                     : L10n.t("已静音，不再推送新通知", "Muted — no new alerts"))
                                    .font(.system(size: 12))
                                    .foregroundStyle(p.textSecondary)
                            }
                            Spacer()
                            Toggle("", isOn: Binding(
                                get: { session.notificationsEnabled },
                                set: { val in Task { await session.setNotificationsEnabled(val) } }
                            ))
                            .labelsHidden()
                            .toggleStyle(RokBotToggleStyle())
                        }
                        .padding(.vertical, 4)

                        HStack(spacing: 10) {
                            actionPill(
                                icon: "paperplane",
                                title: L10n.t("发送测试通知", "Send test"),
                                busy: isSendingTest,
                                palette: p
                            ) {
                                isSendingTest = true
                                Task {
                                    await session.sendTestNotification()
                                    isSendingTest = false
                                }
                            }
                            actionPill(
                                icon: "checkmark.circle",
                                title: L10n.t("全部已读", "Mark all read"),
                                disabled: session.unreadNotificationCount == 0,
                                palette: p
                            ) {
                                session.markAllNotificationsRead()
                            }
                            actionPill(
                                icon: "trash",
                                title: L10n.t("清空", "Clear"),
                                destructive: true,
                                disabled: session.notifications.isEmpty,
                                palette: p
                            ) {
                                showClearConfirm = true
                            }
                        }
                        .listRowSeparator(.hidden)
                    }

                    Section {
                        if session.notifications.isEmpty {
                            ContentUnavailableView(
                                L10n.t("暂无通知", "No notifications"),
                                systemImage: "bell.slash"
                            )
                            .listRowBackground(Color.clear)
                        } else {
                            ForEach(session.notifications) { item in
                                let unread = session.isNotificationUnread(item.id)
                                Button {
                                    RokBotHaptics.lightClick()
                                    session.markNotificationRead(item.id)
                                    if let aid = item.agentId, !aid.isEmpty {
                                        onOpenAgent(aid)
                                    }
                                } label: {
                                    HStack(alignment: .top, spacing: 10) {
                                        Circle()
                                            .fill(unread ? p.blueAccent : Color.clear)
                                            .frame(width: 8, height: 8)
                                            .padding(.top, 6)
                                        VStack(alignment: .leading, spacing: 4) {
                                            Text(item.title)
                                                .font(.system(size: 15, weight: unread ? .bold : .semibold))
                                                .foregroundStyle(p.textPrimary)
                                            if !item.body.isEmpty {
                                                let cleanBody = item.body.strippedMarkdownPreview
                                                Text(cleanBody.isEmpty ? item.body : cleanBody)
                                                    .font(.system(size: 13))
                                                    .foregroundStyle(p.textSecondary)
                                                    .lineLimit(3)
                                                    .multilineTextAlignment(.leading)
                                            }
                                        }
                                        Spacer(minLength: 0)
                                        if item.agentId != nil {
                                            ChevronGlyph()
                                        }
                                    }
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                } else {
                    Section {
                        HStack(spacing: 10) {
                            actionPill(
                                icon: "arrow.clockwise",
                                title: L10n.t("刷新", "Refresh"),
                                palette: p
                            ) {
                                Task { await session.loadActivityInbox() }
                            }
                            actionPill(
                                icon: "checkmark.circle",
                                title: L10n.t("全部已读", "Mark all read"),
                                disabled: session.unreadActivityInboxCount == 0,
                                palette: p
                            ) {
                                Task { await session.markAllActivityInboxRead() }
                            }
                        }
                        .listRowSeparator(.hidden)
                    }

                    Section {
                        if session.activityInbox.isEmpty {
                            ContentUnavailableView(
                                L10n.t("暂无活动动态", "No activity items"),
                                systemImage: "tray"
                            )
                            .listRowBackground(Color.clear)
                        } else {
                            ForEach(session.activityInbox) { item in
                                VStack(alignment: .leading, spacing: 8) {
                                    HStack(alignment: .top, spacing: 8) {
                                        Circle()
                                            .fill(item.isUnread ? p.blueAccent : (item.isResolved ? p.success : Color.clear))
                                            .frame(width: 8, height: 8)
                                            .padding(.top, 6)
                                        VStack(alignment: .leading, spacing: 3) {
                                            HStack(spacing: 6) {
                                                Text(item.title)
                                                    .font(.system(size: 15, weight: item.isUnread ? .bold : .semibold))
                                                    .foregroundStyle(p.textPrimary)
                                                Spacer()
                                                Text(item.status.capitalized)
                                                    .font(.system(size: 10.5, weight: .semibold))
                                                    .foregroundStyle(item.isResolved ? p.success : (item.isUnread ? p.blueAccent : p.textMuted))
                                                    .padding(.horizontal, 7)
                                                    .padding(.vertical, 2)
                                                    .background((item.isResolved ? p.success : (item.isUnread ? p.blueAccent : p.textMuted)).opacity(0.12))
                                                    .clipShape(Capsule())
                                            }
                                            if !item.body.isEmpty {
                                                let cleanBody = item.body.strippedMarkdownPreview
                                                Text(cleanBody.isEmpty ? item.body : cleanBody)
                                                    .font(.system(size: 13))
                                                    .foregroundStyle(p.textSecondary)
                                                    .lineLimit(3)
                                            }
                                        }
                                    }

                                    HStack(spacing: 8) {
                                        if !item.isResolved {
                                            Button {
                                                RokBotHaptics.confirm()
                                                busyItemId = item.id
                                                Task {
                                                    await session.setActivityInboxState(id: item.id, state: "resolved")
                                                    busyItemId = nil
                                                }
                                            } label: {
                                                Label(L10n.t("解决", "Resolve"), systemImage: "checkmark.circle")
                                                    .font(.system(size: 12, weight: .semibold))
                                            }
                                            .buttonStyle(.bordered)
                                            .controlSize(.small)
                                            .disabled(busyItemId == item.id)
                                        }

                                        if item.canRerun, let autoId = item.automationId {
                                            Button {
                                                RokBotHaptics.tick()
                                                busyItemId = item.id
                                                Task {
                                                    await session.rerunAutomationFromCard(automationId: autoId, agentId: item.agentId)
                                                    busyItemId = nil
                                                }
                                            } label: {
                                                Label(L10n.t("重新运行", "Rerun"), systemImage: "arrow.clockwise")
                                                    .font(.system(size: 12, weight: .semibold))
                                            }
                                            .buttonStyle(.bordered)
                                            .controlSize(.small)
                                            .disabled(busyItemId == item.id)
                                        }

                                        if let aid = item.agentId, !aid.isEmpty {
                                            Button {
                                                RokBotHaptics.lightClick()
                                                onOpenAgent(aid)
                                            } label: {
                                                Label(L10n.t("打开助手", "Open Bot"), systemImage: "arrow.up.right.square")
                                                    .font(.system(size: 12, weight: .semibold))
                                            }
                                            .buttonStyle(.borderedProminent)
                                            .controlSize(.small)
                                        }
                                    }
                                    .padding(.leading, 16)
                                }
                                .padding(.vertical, 4)
                            }
                        }
                    }
                }
            }
            .navigationTitle(L10n.t("通知与动态", "Inbox"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L10n.t("关闭", "Close")) { dismiss() }
                }
            }
            .task {
                await session.loadActivityInbox()
            }
            .confirmationDialog(
                L10n.t("清空所有通知？", "Clear all notifications?"),
                isPresented: $showClearConfirm,
                titleVisibility: .visible
            ) {
                Button(L10n.t("清空", "Clear"), role: .destructive) {
                    Task { await session.clearAllNotifications() }
                }
                Button(L10n.t("取消", "Cancel"), role: .cancel) {}
            }
        }
    }

    private func actionPill(icon: String, title: String, busy: Bool = false, destructive: Bool = false,
                            disabled: Bool = false, palette p: RokBotPalette,
                            action: @escaping () -> Void) -> some View {
        Button {
            RokBotHaptics.lightClick()
            action()
        } label: {
            HStack(spacing: 5) {
                if busy {
                    ProgressView().scaleEffect(0.7)
                } else {
                    Image(systemName: icon).font(.system(size: 12, weight: .semibold))
                }
                Text(title).font(.system(size: 12, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.8)
            }
            .foregroundStyle(destructive ? p.danger : p.textPrimary)
            .frame(maxWidth: .infinity)
            .frame(height: 34)
            .background(Capsule().fill(p.bgSurface2))
            .overlay(Capsule().stroke(p.border, lineWidth: 1))
            .opacity(disabled ? 0.45 : 1)
        }
        .buttonStyle(.plain)
        .disabled(disabled || busy)
    }
}
