import RokBotCore
import SwiftUI
import UIKit

// MARK: - Failures & Hidden Controls

struct FailuresButton: View {
    let count: Int
    let action: () -> Void
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        Button(action: action) {
            HStack(spacing: 4) {
                Image(systemName: "exclamationmark.triangle.fill")
                    .font(.system(size: 12, weight: .semibold))
                Text("\(count)")
                    .font(.system(size: 12, weight: .bold).monospacedDigit())
            }
            .foregroundStyle(p.danger)
            .padding(.horizontal, 10)
            .frame(height: 32)
            .background(p.danger.opacity(0.12))
            .clipShape(Capsule())
            .overlay(Capsule().stroke(p.danger.opacity(0.35), lineWidth: 1))
        }
        .buttonStyle(RokBotTactileButtonStyle())
        .accessibilityLabel(L10n.t("\(count) 条消息发送失败", "\(count) failed sends"))
    }
}

struct HiddenBotsSection: View {
    let count: Int
    let onTap: () -> Void
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        Button(action: onTap) {
            HStack(spacing: 10) {
                Image(systemName: "eye.slash")
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(p.textMuted)
                Text(L10n.t("已隐藏的 Bot · \(count)", "Hidden Bots · \(count)"))
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(p.textSecondary)
                Spacer()
                ChevronGlyph()
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 14)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

// MARK: - Standalone PinnedStrip + Live Context Menu Chat Preview

struct PinnedCenteredGridLayout: Layout {
    let columns: Int
    let cellWidth: CGFloat
    let rowSpacing: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        guard !subviews.isEmpty else { return .zero }
        let rowCount = (subviews.count + columns - 1) / columns
        let rowHeight: CGFloat = 136
        let totalHeight = CGFloat(rowCount) * rowHeight + CGFloat(max(0, rowCount - 1)) * rowSpacing
        let width = proposal.width ?? (CGFloat(min(subviews.count, columns)) * cellWidth)
        return CGSize(width: width, height: totalHeight)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        guard !subviews.isEmpty else { return }
        let rowHeight: CGFloat = 136
        var idx = 0
        var row = 0
        while idx < subviews.count {
            let end = min(idx + columns, subviews.count)
            let countInRow = end - idx
            let rowWidth = CGFloat(countInRow) * cellWidth
            let startX = bounds.minX + (bounds.width - rowWidth) / 2.0
            let y = bounds.minY + CGFloat(row) * (rowHeight + rowSpacing)
            for col in 0..<countInRow {
                let x = startX + CGFloat(col) * cellWidth
                subviews[idx + col].place(
                    at: CGPoint(x: x, y: y),
                    anchor: .topLeading,
                    proposal: ProposedViewSize(width: cellWidth, height: rowHeight)
                )
            }
            idx = end
            row += 1
        }
    }
}

struct PinnedStrip<MenuContent: View>: View {
    let agents: [AgentSummary]
    let pinnedIds: [String]
    let containerWidth: CGFloat
    let home: HomeViewModel
    let session: AppSessionViewModel
    let isOffline: Bool
    let onOpenAgent: (String) -> Void
    @ViewBuilder let menuContent: (AgentSummary) -> MenuContent

    var body: some View {
        let cellWidth = max(100, (containerWidth - 24) / 3.0)
        PinnedCenteredGridLayout(columns: 3, cellWidth: cellWidth, rowSpacing: 8) {
            ForEach(agents) { agent in
                PinnedTile(
                    agent: agent,
                    members: home.memberAvatars(for: agent),
                    isOffline: isOffline,
                    cellWidth: cellWidth,
                    session: session,
                    onTap: { onOpenAgent(agent.id) },
                    menuContent: { menuContent(agent) }
                )
            }
        }
        .frame(maxWidth: .infinity, alignment: .center)
        .padding(.horizontal, 12)
        .padding(.vertical, 12)
    }
}

struct PinnedTile<MenuContent: View>: View {
    let agent: AgentSummary
    let members: [AgentSummary]
    let isOffline: Bool
    let cellWidth: CGFloat
    let session: AppSessionViewModel
    let onTap: () -> Void
    @ViewBuilder let menuContent: () -> MenuContent

    @Environment(\.colorScheme) private var scheme

    private var showUnreadDot: Bool {
        HomeArrangement.shouldShowUnreadDot(agent)
    }

    private var isTyping: Bool {
        agent.isRunning || agent.isComposingMessage || agent.hasActiveBackgroundWork
    }

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        Button {
            RokBotHaptics.lightClick()
            onTap()
        } label: {
            VStack(spacing: 6) {
                ZStack(alignment: .bottomTrailing) {
                    AgentAvatarView(
                        agent: agent,
                        members: members,
                        size: 100,
                        showRunningDot: false,
                        dimmed: isOffline,
                        globalStyle: session.globalAvatarStyle,
                        http: session.http
                    )

                    if session.home.isMainBot(agent) {
                        NotchedMainStarBadge(bgColor: p.bgPaper)
                            .offset(x: -3, y: -3)
                    }
                }
                .frame(width: 100, height: 100)

                HStack(spacing: 5) {
                    Text(agent.name)
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(p.textPrimary)
                        .lineLimit(1)
                        .truncationMode(.tail)

                    if showUnreadDot {
                        Circle()
                            .fill(p.blueAccent)
                            .frame(width: 10.5, height: 10.5)
                    }
                }
                .padding(.horizontal, 4)
            }
            .frame(width: cellWidth, height: 142)
            .contentShape(Rectangle())
        }
        .buttonStyle(RokBotFlatRowPressStyle(palette: p))
        .contentShape(.contextMenuPreview, RoundedRectangle(cornerRadius: 16, style: .continuous))
        .contextMenu {
            menuContent()
        } preview: {
            AgentChatPreview(agent: agent, session: session)
        }
    }
}

struct NotchedMainStarBadge: View {
    let bgColor: Color

    var body: some View {
        ZStack {
            Circle()
                .fill(bgColor)
                .frame(width: 22, height: 22)
            Circle()
                .fill(Color(rokHex: "#FF9800"))
                .frame(width: 18, height: 18)
            Image(systemName: "star.fill")
                .font(.system(size: 10, weight: .bold))
                .foregroundStyle(.white)
        }
        .accessibilityLabel(L10n.t("主助手", "Main Bot"))
    }
}

struct AgentChatPreview: View {
    let agent: AgentSummary
    let session: AppSessionViewModel

    @Environment(\.colorScheme) private var scheme
    @State private var tailEntries: [TranscriptEntry] = []

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        VStack(alignment: .leading, spacing: 0) {
            // Header
            HStack(spacing: 10) {
                AgentAvatarView(
                    agent: agent,
                    members: session.home.memberAvatars(for: agent),
                    size: 30,
                    globalStyle: session.globalAvatarStyle,
                    http: session.http
                )
                VStack(alignment: .leading, spacing: 1) {
                    Text(agent.name)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(p.textPrimary)
                        .lineLimit(1)
                    Text((agent.isRunning || agent.hasActiveBackgroundWork)
                         ? L10n.t("正在处理…", "Working…")
                         : (agent.isGroup ? L10n.t("群聊 · \(agent.memberIds.count) 位成员", "Group · \(agent.memberIds.count) members") : (agent.title.isEmpty ? "RokBot" : agent.title)))
                        .font(.system(size: 11.5))
                        .foregroundStyle(p.textSecondary)
                        .lineLimit(1)
                }
                Spacer()
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .background(p.bgHeader)

            Rectangle().fill(p.border).frame(height: 0.6)

            // Cached tail preview
            VStack(alignment: .leading, spacing: 8) {
                if tailEntries.isEmpty {
                    let preview = TranscriptNormaliser.stripMarkdownForPreview(agent.previewText)
                    if preview.isEmpty {
                        Text(L10n.t("暂无最近消息", "No recent messages"))
                            .font(.system(size: 13.5))
                            .foregroundStyle(p.textMuted)
                            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .center)
                    } else {
                        HStack {
                            Text(preview)
                                .font(.system(size: 14))
                                .foregroundStyle(p.textPrimary)
                                .lineLimit(5)
                                .padding(.horizontal, 12)
                                .padding(.vertical, 9)
                                .background(p.assistantBubble)
                                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                            Spacer(minLength: 24)
                        }
                        Spacer(minLength: 0)
                    }
                } else {
                    ForEach(tailEntries) { entry in
                        let isUser = (entry.role ?? "").lowercased() == "user"
                        let snippet = TranscriptNormaliser.stripMarkdownForPreview(entry.content ?? "")
                        if !snippet.isEmpty {
                            HStack {
                                if isUser { Spacer(minLength: 36) }
                                Text(snippet)
                                    .font(.system(size: 13.5))
                                    .foregroundStyle(isUser ? p.userBubbleText : p.assistantBubbleText)
                                    .lineLimit(3)
                                    .padding(.horizontal, 11)
                                    .padding(.vertical, 7)
                                    .background(isUser ? p.userBubble : p.assistantBubble)
                                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                                if !isUser { Spacer(minLength: 36) }
                            }
                        }
                    }
                    Spacer(minLength: 0)
                }
            }
            .padding(12)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(p.bgPaper)
        }
        .frame(width: 316, height: 220)
        .task(id: agent.id) {
            guard let hostId = session.hostProfile?.hostId, !hostId.isEmpty else { return }
            let cached = await session.store.loadTail(hostId: hostId, agentId: agent.id)
            let visible = cached.filter { entry in
                let role = (entry.role ?? "").lowercased()
                let isChatRole = (entry.kind == "message" || entry.kind == "send-message") && (role == "user" || role == "assistant")
                let text = (entry.content ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                return isChatRole && !text.isEmpty
            }
            tailEntries = Array(visible.suffix(4))
        }
    }
}

// MARK: - Home Row (1:1 Spring-Damped AgentSwipeRow + Markdown-stripped previews)

struct AgentSwipeRow<Content: View, MenuContent: View, PreviewContent: View>: View {
    let agent: AgentSummary
    let isPinned: Bool
    var containerWidth: CGFloat = 390
    @Binding var openSwipeAgentId: String?
    let onOpen: () -> Void
    let onTogglePin: () -> Void
    let onToggleRead: () -> Void
    let onHide: () -> Void
    @ViewBuilder let content: () -> Content
    @ViewBuilder let contextMenuContent: () -> MenuContent
    @ViewBuilder let previewContent: () -> PreviewContent

    @Environment(\.colorScheme) private var scheme
    @State private var offsetX: CGFloat = 0
    @State private var dragStartOffset: CGFloat? = nil
    @State private var axisLock: AxisLock? = nil
    private var rowWidth: CGFloat { max(280, containerWidth) }
    @State private var fullSwipeArmed = false
    @State private var trailingFullSwipeArmed = false
    @State private var trailingDetentFired = false
    @State private var isHiding = false
    @State private var isHeightCollapsed = false

    private enum AxisLock {
        case horizontal
        case vertical
    }

    private let trailingLaneWidth: CGFloat = 78
    private var trailingOpenWidth: CGFloat { trailingLaneWidth * 2 } // 156pt
    private let trailingDetent: CGFloat = -78
    private var trailingFullSwipeThreshold: CGFloat { max(210, rowWidth * 0.56) }
    private let leadingOpenWidth: CGFloat = 78
    private var leadingFullSwipeThreshold: CGFloat { max(180, rowWidth * 0.60) }
    private let fullSwipeHysteresis: CGFloat = 24

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        let trailingProgress = min(1.0, max(0.0, -offsetX / trailingOpenWidth))
        let leadingProgress = min(1.0, max(0.0, offsetX / leadingOpenWidth))
        let trailingIconScale = RokBotSwipeCurve.iconScale(progress: trailingProgress, armed: trailingFullSwipeArmed)
        let leadingIconScale = RokBotSwipeCurve.iconScale(progress: leadingProgress, armed: fullSwipeArmed)

        ZStack {
            // Leading (swipe-RIGHT): Read / Unread (#0A84FF, full-swipe at 60%)
            if offsetX > 2 && !isHiding {
                HStack(spacing: 0) {
                    Button {
                        RokBotHaptics.confirm()
                        withAnimation(RokBotMotion.swipe) {
                            offsetX = 0
                            if openSwipeAgentId == agent.id { openSwipeAgentId = nil }
                        }
                        onToggleRead()
                    } label: {
                        let rowUnread = HomeArrangement.groupFor(agent) == .unread || agent.hasUnread || agent.unreadCount > 0
                        VStack(spacing: 4) {
                            Image(systemName: rowUnread ? "envelope.open.fill" : "envelope.badge.fill")
                                .font(.system(size: 16, weight: .semibold))
                                .scaleEffect(leadingIconScale)
                            Text(rowUnread ? L10n.t("已读", "Read") : L10n.t("未读", "Unread"))
                                .font(.system(size: 11.5, weight: .semibold))
                                .lineLimit(1)
                        }
                        .foregroundStyle(.white)
                        .frame(width: max(leadingOpenWidth, offsetX), height: 80)
                        .background(Color(rokHex: "#0A84FF"))
                        .opacity(min(1.0, 0.45 + 0.55 * leadingProgress))
                    }
                    .buttonStyle(.plain)
                    Spacer(minLength: 0)
                }
            }

            // Trailing (swipe-LEFT): Pin (gray) + Hide (#E5484D) at 78pt full-height lanes (156pt), 160ms arm expansion
            if offsetX < -2 {
                HStack(spacing: 0) {
                    Spacer(minLength: 0)
                    if !isHiding {
                        Button {
                            RokBotHaptics.confirm()
                            withAnimation(RokBotMotion.swipe) {
                                offsetX = 0
                                if openSwipeAgentId == agent.id { openSwipeAgentId = nil }
                            }
                            onTogglePin()
                        } label: {
                            VStack(spacing: 4) {
                                Image(systemName: isPinned ? "pin.slash.fill" : "pin.fill")
                                    .font(.system(size: 16, weight: .semibold))
                                    .scaleEffect(RokBotSwipeCurve.iconScale(progress: trailingProgress))
                                Text(isPinned ? L10n.t("取消置顶", "Unpin") : L10n.t("置顶", "Pin"))
                                    .font(.system(size: 11.5, weight: .semibold))
                                    .lineLimit(1)
                            }
                            .foregroundStyle(.white)
                            .frame(width: trailingFullSwipeArmed ? 0 : trailingLaneWidth, height: 80)
                            .clipped()
                            .background(Color(rokHex: "#8E8E93"))
                            .opacity(trailingFullSwipeArmed ? 0 : trailingProgress)
                        }
                        .buttonStyle(.plain)
                    }

                    Button {
                        performHide()
                    } label: {
                        VStack(spacing: 4) {
                            Image(systemName: "eye.slash.fill")
                                .font(.system(size: 16, weight: .semibold))
                                .scaleEffect(trailingIconScale)
                            Text(L10n.t("隐藏", "Hide"))
                                .font(.system(size: 11.5, weight: .semibold))
                                .lineLimit(1)
                        }
                        .foregroundStyle(.white)
                        .frame(
                            width: (trailingFullSwipeArmed || isHiding)
                                ? max(trailingLaneWidth, -offsetX)
                                : max(trailingLaneWidth, -offsetX - trailingLaneWidth),
                            height: 80
                        )
                        .background(Color(rokHex: "#E5484D"))
                        .opacity(min(1.0, trailingProgress * 1.06))
                    }
                    .buttonStyle(.plain)
                }
                .animation(.easeOut(duration: 0.16), value: trailingFullSwipeArmed)
            }

            // Foreground row: native .contextMenu for instant tactile lift & live preview popup + scroll-safe swipe
            Button {
                if let openId = openSwipeAgentId {
                    withAnimation(RokBotMotion.swipe) {
                        openSwipeAgentId = nil
                        if openId == agent.id { offsetX = 0 }
                    }
                } else {
                    RokBotHaptics.lightClick()
                    onOpen()
                }
            } label: {
                content()
                    .background(p.bgPaper)
                    .contentShape(Rectangle())
            }
            .buttonStyle(RokBotFlatRowPressStyle(palette: p))
            .contentShape(.contextMenuPreview, RoundedRectangle(cornerRadius: 16, style: .continuous))
            .contextMenu {
                contextMenuContent()
            } preview: {
                previewContent()
            }
            .offset(x: offsetX)
        }
        .frame(height: isHeightCollapsed ? 0 : nil, alignment: .top)
        .opacity(isHeightCollapsed ? 0 : 1)
        .clipped()
        .allowsHitTesting(!isHiding)
        .onAppear {
            if !agent.isHiddenFromSidebar {
                isHiding = false
                isHeightCollapsed = false
                offsetX = 0
                trailingFullSwipeArmed = false
            }
        }
        .onChange(of: agent.isHiddenFromSidebar) { _, hidden in
            if !hidden {
                isHiding = false
                isHeightCollapsed = false
                offsetX = 0
                trailingFullSwipeArmed = false
            }
        }
        .background(
            HomeRowHorizontalSwipeOverlay(
                isEnabled: !isHiding,
                onChanged: { tx in
                    if dragStartOffset == nil {
                        dragStartOffset = offsetX
                        if openSwipeAgentId != nil && openSwipeAgentId != agent.id {
                            withAnimation(RokBotMotion.swipe) {
                                openSwipeAgentId = nil
                            }
                        }
                    }
                    let base = dragStartOffset ?? 0
                    let raw = base + tx
                    let next: CGFloat
                    if raw < 0 {
                        next = rokBotRubberBand(raw, limit: trailingFullSwipeThreshold + 24)
                        if next <= trailingDetent && !trailingDetentFired {
                            trailingDetentFired = true
                            RokBotHaptics.detent()
                        } else if next > trailingDetent {
                            trailingDetentFired = false
                        }
                        if !trailingFullSwipeArmed && -next >= trailingFullSwipeThreshold {
                            withAnimation(.easeOut(duration: 0.16)) {
                                trailingFullSwipeArmed = true
                            }
                            RokBotHaptics.detent()
                        } else if trailingFullSwipeArmed && -next < trailingFullSwipeThreshold - fullSwipeHysteresis {
                            withAnimation(.easeOut(duration: 0.16)) {
                                trailingFullSwipeArmed = false
                            }
                            RokBotHaptics.tick()
                        }
                        fullSwipeArmed = false
                    } else {
                        next = rokBotRubberBand(raw, limit: leadingFullSwipeThreshold + 28)
                        if !fullSwipeArmed && next >= leadingFullSwipeThreshold {
                            fullSwipeArmed = true
                            RokBotHaptics.detent()
                        } else if fullSwipeArmed && next < leadingFullSwipeThreshold - fullSwipeHysteresis {
                            fullSwipeArmed = false
                            RokBotHaptics.tick()
                        }
                        trailingDetentFired = false
                        if trailingFullSwipeArmed {
                            withAnimation(.easeOut(duration: 0.16)) {
                                trailingFullSwipeArmed = false
                            }
                        }
                    }
                    offsetX = next
                },
                onEnded: { _, vx in
                    let armed = fullSwipeArmed
                    let trailingArmed = trailingFullSwipeArmed
                    dragStartOffset = nil
                    fullSwipeArmed = false
                    trailingDetentFired = false
                    guard !isHiding else { return }

                    if armed || (offsetX >= leadingFullSwipeThreshold) || (offsetX > 36 && vx >= 520) {
                        RokBotHaptics.confirm()
                        onToggleRead()
                        withAnimation(RokBotMotion.swipe) {
                            offsetX = 0
                            if openSwipeAgentId == agent.id { openSwipeAgentId = nil }
                        }
                    } else if trailingArmed || (-offsetX >= trailingFullSwipeThreshold) {
                        performHide()
                    } else if offsetX >= leadingOpenWidth * 0.55 {
                        withAnimation(RokBotMotion.swipe) {
                            offsetX = leadingOpenWidth
                            openSwipeAgentId = agent.id
                        }
                    } else if offsetX <= trailingDetent || (offsetX < -24 && vx <= -420) {
                        withAnimation(RokBotMotion.swipe) {
                            trailingFullSwipeArmed = false
                            offsetX = -trailingOpenWidth
                            openSwipeAgentId = agent.id
                        }
                    } else {
                        withAnimation(RokBotMotion.swipe) {
                            trailingFullSwipeArmed = false
                            offsetX = 0
                            if openSwipeAgentId == agent.id { openSwipeAgentId = nil }
                        }
                    }
                }
            )
        )
        .onChange(of: openSwipeAgentId) { _, newId in
            if newId != agent.id && offsetX != 0 && !isHiding {
                withAnimation(RokBotMotion.swipe) {
                    trailingFullSwipeArmed = false
                    offsetX = 0
                }
            }
        }
    }

    private func performHide() {
        guard !isHiding else { return }
        RokBotHaptics.detent()
        if openSwipeAgentId == agent.id { openSwipeAgentId = nil }
        trailingFullSwipeArmed = true
        withAnimation(.easeInOut(duration: 0.22)) {
            isHiding = true
            offsetX = -max(rowWidth + 40, 440)
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.04) {
            withAnimation(.easeInOut(duration: 0.24)) {
                isHeightCollapsed = true
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.28) {
            onHide()
        }
    }
}

struct TypingDots: View {
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        TimelineView(.animation(minimumInterval: 1.0 / 30.0, paused: reduceMotion || scenePhase != .active)) { timeline in
            let t = timeline.date.timeIntervalSinceReferenceDate
            HStack(spacing: 3) {
                ForEach(0..<3, id: \.self) { idx in
                    let wave: Double = reduceMotion
                        ? (idx == 1 ? 0.7 : 0.45)
                        : (0.5 + 0.5 * sin(t * 5.0 - Double(idx) * 0.9))
                    Circle()
                        .fill(p.blueAccent)
                        .frame(width: 4.5, height: 4.5)
                        .opacity(0.35 + 0.65 * wave)
                        .scaleEffect(0.82 + 0.30 * wave)
                }
            }
        }
    }
}

struct HomeHiddenCallButtonHost: View {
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

struct RunningAvatarPulseWrapper<Content: View>: View {
    let isRunning: Bool
    @ViewBuilder let content: () -> Content
    @State private var pulseActive = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        content()
            .opacity(isRunning && pulseActive && !reduceMotion ? 0.85 : 1.0)
            .onAppear {
                guard isRunning, !reduceMotion else { return }
                withAnimation(.easeInOut(duration: 1.0).repeatForever(autoreverses: true)) {
                    pulseActive = true
                }
            }
            .onChange(of: isRunning) { _, running in
                if running && !reduceMotion {
                    withAnimation(.easeInOut(duration: 1.0).repeatForever(autoreverses: true)) {
                        pulseActive = true
                    }
                } else {
                    withAnimation(.easeOut(duration: 0.15)) {
                        pulseActive = false
                    }
                }
            }
    }
}

struct ActivityLabel: View {
    let text: String
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var shimmerPhase: CGFloat = -1.0

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        if reduceMotion {
            Text(text)
                .font(.system(size: RokBotType.listPreviewSize, weight: .medium))
                .foregroundStyle(p.textSecondary)
                .lineLimit(1)
        } else {
            Text(text)
                .font(.system(size: RokBotType.listPreviewSize, weight: .medium))
                .foregroundStyle(p.textSecondary.opacity(0.75))
                .lineLimit(1)
                .overlay(
                    Text(text)
                        .font(.system(size: RokBotType.listPreviewSize, weight: .medium))
                        .foregroundStyle(p.textPrimary.opacity(0.95))
                        .lineLimit(1)
                        .mask(
                            LinearGradient(
                                stops: [
                                    .init(color: .clear, location: 0.0),
                                    .init(color: .white, location: 0.5),
                                    .init(color: .clear, location: 1.0),
                                ],
                                startPoint: .leading,
                                endPoint: .trailing
                            )
                            .scaleEffect(x: 0.55, y: 1.0)
                            .offset(x: shimmerPhase * 220)
                        )
                )
                .clipped()
                .onAppear {
                    shimmerPhase = -1.0
                    withAnimation(.linear(duration: 1.25).repeatForever(autoreverses: false)) {
                        shimmerPhase = 1.0
                    }
                }
        }
    }
}

@MainActor
enum HomeRowPreviewCache {
    struct Entry {
        let attributed: AttributedString
        let timestamp: String
    }

    private final class Box: NSObject {
        let value: Entry
        init(_ value: Entry) { self.value = value }
    }

    private static let cache: NSCache<NSString, Box> = {
        let c = NSCache<NSString, Box>()
        c.countLimit = 256
        return c
    }()

    static func timestamp(agentId: String, sortTimestamp: Double, timeZone: TimeZone) -> String {
        let bucket = Int(sortTimestamp / 60_000)
        let key = "ts|\(agentId)|\(bucket)|\(timeZone.identifier)" as NSString
        if let hit = cache.object(forKey: key) {
            return hit.value.timestamp
        }
        let formatted = RokBotDateFormatter.listTime(sortTimestamp, timeZone: timeZone)
        cache.setObject(Box(Entry(attributed: AttributedString(), timestamp: formatted)), forKey: key)
        return formatted
    }

    static func preview(
        agentId: String,
        rawPreview: String,
        groupKey: HomeGroupKey,
        isDark: Bool,
        palette p: RokBotPalette,
        weight: Font.Weight
    ) -> AttributedString {
        let isRunning = groupKey == .running
        let isPending = groupKey == .pending
        let key = "pv|\(agentId)|\(isRunning ? 1 : 0)|\(isPending ? 1 : 0)|\(isDark ? 1 : 0)|\(rawPreview)" as NSString
        if let hit = cache.object(forKey: key) {
            return hit.value.attributed
        }
        let baseFont = Font.system(size: RokBotType.listPreviewSize, weight: weight)
        let baseColor = isPending ? p.warning : p.textSecondary
        let clean = rawPreview.normalizedRichPreviewMarkdown
        let out: AttributedString
        if clean.isEmpty {
            var plain = AttributedString(rawPreview)
            plain.font = baseFont
            plain.foregroundColor = baseColor
            out = plain
        } else if var attr = try? AttributedString(
            markdown: clean,
            options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        ) {
            attr.font = baseFont
            attr.foregroundColor = baseColor
            for run in attr.runs {
                if let intent = run.inlinePresentationIntent {
                    if intent.contains(.stronglyEmphasized) {
                        attr[run.range].font = Font.system(size: RokBotType.listPreviewSize, weight: .semibold)
                        attr[run.range].foregroundColor = p.textPrimary
                    } else if intent.contains(.emphasized) {
                        attr[run.range].font = Font.system(size: RokBotType.listPreviewSize, weight: weight).italic()
                    } else if intent.contains(.code) {
                        attr[run.range].font = .system(size: RokBotType.listPreviewSize - 1, design: .monospaced)
                        attr[run.range].backgroundColor = p.bgSurface2
                        attr[run.range].foregroundColor = p.textPrimary
                    }
                }
            }
            out = attr
        } else {
            var fallback = AttributedString(clean)
            fallback.font = baseFont
            fallback.foregroundColor = baseColor
            out = fallback
        }
        cache.setObject(Box(Entry(attributed: out, timestamp: "")), forKey: key)
        return out
    }
}

struct AgentListRow: View, Equatable {
    let agent: AgentSummary
    let groupKey: HomeGroupKey
    let members: [AgentSummary]
    let draft: AgentDraft?
    let isPinned: Bool
    var isMain: Bool = false
    let isOffline: Bool
    let globalStyle: BotAvatarStyle
    let timeZone: TimeZone
    let http: RokBotHTTPClient

    @Environment(\.colorScheme) private var scheme

    nonisolated static func == (lhs: AgentListRow, rhs: AgentListRow) -> Bool {
        lhs.agent == rhs.agent
            && lhs.groupKey == rhs.groupKey
            && lhs.members == rhs.members
            && lhs.draft == rhs.draft
            && lhs.isPinned == rhs.isPinned
            && lhs.isMain == rhs.isMain
            && lhs.isOffline == rhs.isOffline
            && lhs.globalStyle == rhs.globalStyle
            && lhs.timeZone == rhs.timeZone
    }

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        let previewText = rowPreview
        HStack(spacing: 14) {
            ZStack(alignment: .bottomTrailing) {
                RunningAvatarPulseWrapper(isRunning: groupKey == .running) {
                    AgentAvatarView(
                        agent: agent,
                        members: members,
                        size: 52,
                        showRunningDot: false,
                        dimmed: isOffline,
                        globalStyle: globalStyle,
                        http: http
                    )
                }
                if isMain {
                    NotchedMainStarBadge(bgColor: p.bgPaper)
                        .offset(x: 3, y: 3)
                }
            }

            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    Text(agent.name)
                        .font(.system(size: 17.5, weight: RokBotType.listTitleWeight))
                        .foregroundStyle(p.textPrimary)
                        .lineLimit(1)
                    if isPinned {
                        Image(systemName: "pin.fill")
                            .font(.system(size: 11.5))
                            .foregroundStyle(p.textMuted)
                    }
                    Spacer()
                    Text(HomeRowPreviewCache.timestamp(agentId: agent.id, sortTimestamp: agent.sortTimestamp, timeZone: timeZone))
                        .font(.system(size: 13.5))
                        .foregroundStyle(p.textMuted)
                }

                HStack(spacing: 8) {
                    if let draft, !draft.isEmpty {
                        HStack(spacing: 4) {
                            Text(L10n.t("[草稿]", "[Draft]"))
                                .foregroundStyle(p.danger)
                            Text(HomeRowPreviewCache.preview(
                                agentId: agent.id,
                                rawPreview: draft.text,
                                groupKey: groupKey,
                                isDark: p.isDark,
                                palette: p,
                                weight: .regular
                            ))
                        }
                        .font(.system(size: 15.5))
                        .lineLimit(1)
                    } else if groupKey == .running {
                        ActivityLabel(text: previewText)
                    } else {
                        let parsed = rowParsedPreview
                        HStack(spacing: 4) {
                            if let authorPrefix = groupAuthorPrefix {
                                Text(authorPrefix)
                                    .font(.system(size: RokBotType.listPreviewSize, weight: groupKey == .pending ? .medium : .regular))
                                    .foregroundStyle(groupKey == .pending ? p.warning : p.textSecondary)
                                    .lineLimit(1)
                            }
                            if let mediaKind = parsed.mediaKind {
                                HStack(spacing: 3) {
                                    Image(systemName: mediaKind.systemImage)
                                        .font(.system(size: 10.5, weight: .semibold))
                                    Text(
                                        (parsed.mediaCount ?? 0) > 1
                                            ? "\(mediaKind.label) ×\(parsed.mediaCount!)"
                                            : mediaKind.label
                                    )
                                    .font(.system(size: 11, weight: .medium))
                                }
                                .foregroundStyle(p.textPrimary)
                                .padding(.horizontal, 5)
                                .frame(height: 18)
                                .background(
                                    RoundedRectangle(cornerRadius: 5, style: .continuous)
                                        .fill(p.bgSurface2)
                                )
                            }
                            ForEach(Array(parsed.toneTags.enumerated()), id: \.offset) { _, tone in
                                Text(tone)
                                    .font(.system(size: 11).italic())
                                    .foregroundStyle(p.textSecondary)
                                    .padding(.horizontal, 4.5)
                                    .frame(height: 17)
                                    .background(
                                        RoundedRectangle(cornerRadius: 4, style: .continuous)
                                            .fill(p.bgSurface2.opacity(0.75))
                                    )
                            }
                            if !parsed.body.isEmpty {
                                Text(HomeRowPreviewCache.preview(
                                    agentId: agent.id,
                                    rawPreview: parsed.body,
                                    groupKey: groupKey,
                                    isDark: p.isDark,
                                    palette: p,
                                    weight: groupKey == .pending ? .medium : .regular
                                ))
                                .font(.system(size: 15.5))
                                .lineLimit(1)
                            }
                        }
                    }

                    Spacer()

                    if HomeArrangement.shouldShowUnreadDot(agent, groupKey: groupKey) {
                        Circle()
                            .fill(p.blueAccent)
                            .frame(width: 10.5, height: 10.5)
                    }
                }
            }
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 10)
        .frame(minHeight: 82)
    }

    private var groupAuthorPrefix: String? {
        guard agent.isGroup,
              let authorId = agent.lastMessageAuthorId,
              let author = members.first(where: { $0.id == authorId }) else {
            return nil
        }
        return "\(author.name):"
    }

    private var rowParsedPreview: ParsedRichPreview {
        switch groupKey {
        case .pending:
            let baseRaw = agent.awaitingSummary ?? (agent.pendingAction?.kind == .approval
                ? L10n.t("等待你的确认", "Waiting for your approval")
                : L10n.t("等待你的回复", "Waiting for your reply"))
            let parsed = PreviewRichParser.parse(baseRaw)
            if parsed.body.isEmpty && parsed.mediaKind == nil {
                return ParsedRichPreview(body: TranscriptNormaliser.stripMarkdownForPreview(baseRaw))
            }
            return parsed
        case .running:
            let formatted = TaskDescriptionFormatter.formatProgressHeadlineAndDetail(
                progress: agent.activeProgress,
                fallbackUserTask: nil,
                isRunning: agent.isRunning || agent.isComposingMessage,
                isChinese: L10n.isChinese
            )
            let body: String
            if !formatted.headline.isEmpty {
                body = TranscriptNormaliser.stripMarkdownForPreview(formatted.headline)
            } else if let prog = agent.progressText, let clean = TaskDescriptionFormatter.cleanNaturalTaskText(prog, isChinese: L10n.isChinese) {
                body = clean
            } else {
                let raw = TranscriptNormaliser.stripMarkdownForPreview(agent.previewText)
                body = raw.isEmpty ? L10n.t("正在处理你的请求", "Working on your request") : "\(raw)…"
            }
            return ParsedRichPreview(body: body)
        case .unread, .read:
            let parsed = agent.parsedRichPreview
            if parsed.mediaKind != nil || !parsed.toneTags.isEmpty || !parsed.body.isEmpty {
                return parsed
            }
            if agent.isGroup {
                return ParsedRichPreview(body: L10n.t("群聊", "Group Chat"))
            } else if !agent.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                return ParsedRichPreview(body: agent.title)
            } else if !agent.description.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                return ParsedRichPreview(body: TranscriptNormaliser.stripMarkdownForPreview(agent.description))
            } else {
                return ParsedRichPreview(body: L10n.t("开始对话", "Start a conversation"))
            }
        }
    }

    private var rowPreview: String {
        let formatted: String
        switch groupKey {
        case .pending:
            let baseRaw = agent.awaitingSummary ?? (agent.pendingAction?.kind == .approval
                ? L10n.t("等待你的确认", "Waiting for your approval")
                : L10n.t("等待你的回复", "Waiting for your reply"))
            formatted = TranscriptNormaliser.stripMarkdownForPreview(baseRaw)
        case .running:
            let taskFormatted = TaskDescriptionFormatter.formatProgressHeadlineAndDetail(
                progress: agent.activeProgress,
                fallbackUserTask: nil,
                isRunning: agent.isRunning || agent.isComposingMessage,
                isChinese: L10n.isChinese
            )
            if !taskFormatted.headline.isEmpty {
                formatted = TranscriptNormaliser.stripMarkdownForPreview(taskFormatted.headline)
            } else if let prog = agent.progressText, let clean = TaskDescriptionFormatter.cleanNaturalTaskText(prog, isChinese: L10n.isChinese) {
                formatted = clean
            } else {
                let raw = TranscriptNormaliser.stripMarkdownForPreview(agent.previewText)
                formatted = raw.isEmpty ? L10n.t("正在处理你的请求", "Working on your request") : "\(raw)…"
            }
        case .unread, .read:
            let rich = agent.rawPreviewText
            if !rich.isEmpty {
                formatted = rich
            } else if agent.isGroup {
                formatted = L10n.t("群聊", "Group Chat")
            } else if !agent.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                formatted = agent.title
            } else if !agent.description.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                formatted = TranscriptNormaliser.stripMarkdownForPreview(agent.description)
            } else {
                formatted = L10n.t("开始对话", "Start a conversation")
            }
        }

        if agent.isGroup, let authorId = agent.lastMessageAuthorId,
           let author = members.first(where: { $0.id == authorId }),
           !formatted.isEmpty {
            return "\(author.name): \(formatted)"
        }
        return formatted
    }
}
