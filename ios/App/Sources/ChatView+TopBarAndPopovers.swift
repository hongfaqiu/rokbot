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


// MARK: - Top Bar, Jump Pills, Progress Popovers & Message Overlay Hosts

struct ChatMultiSelectHeaderView: View {
    let controller: ChatScreenController
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        let vm = controller.vm
        HStack(spacing: 12) {
            CircleIconButton(systemName: "xmark", accessibilityLabel: L10n.t("取消多选", "Cancel selection")) {
                vm.exitMultiSelect()
            }
            Text(L10n.t("已选 \(vm.selectedIds.count) 条", "\(vm.selectedIds.count) selected"))
                .font(.system(size: 17, weight: .bold))
                .foregroundStyle(p.textPrimary)
            Spacer()
            Button(L10n.t("全选", "Select all")) {
                vm.selectAllDeletable()
            }
            .font(.system(size: 15, weight: .medium))
            .foregroundStyle(p.blueAccent)

            CircleIconButton(systemName: "trash", accessibilityLabel: L10n.t("删除", "Delete"), tint: p.danger) {
                controller.presentations.showDeleteConfirm = true
            }
            .disabled(vm.selectedIds.isEmpty)
        }
        .padding(.horizontal, RokBotPad.headerHorizontal)
        .padding(.vertical, RokBotPad.headerVertical)
    }
}

struct ChatJumpToUnreadHostView: View {
    let controller: ChatScreenController
    let palette: RokBotPalette

    var body: some View {
        let ui = controller.ui
        let vm = controller.vm
        ChatJumpToUnreadPill(
            scrollHUD: ui.scrollHUD,
            isPinnedToBottom: ui.isPinnedToBottom,
            anchorVisible: controller.canShowJumpToUnreadAnchor && vm.firstNewEntryId != nil,
            palette: palette
        ) {
            if let targetId = vm.firstNewEntryId {
                ui.seenUnreadAnchorKey = "\(controller.agentId)::\(targetId)"
                ui.isPinnedToBottom = false
                vm.isReaderPinnedToBottom = false
                ui.jumpTargetId = "unread-divider"
                ui.autoJumpedUnreadId = targetId
            }
        }
    }
}

struct ChatTopBarHostView: View {
    let controller: ChatScreenController
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        let ui = controller.ui
        let vm = controller.vm
        let session = controller.session
        if !vm.isMultiSelectMode {
            VStack(spacing: 0) {
                ChatHeaderBarView(controller: controller, palette: p, scheme: scheme)
                    .padding(.bottom, 12)
                    .background(
                        LinearGradient(
                            gradient: Gradient(stops: [
                                .init(color: p.bgPaper.opacity(0.98), location: 0.0),
                                .init(color: p.bgPaper.opacity(0.92), location: 0.56),
                                .init(color: p.bgPaper.opacity(0.56), location: 0.80),
                                .init(color: p.bgPaper.opacity(0.0), location: 1.0)
                            ]),
                            startPoint: .top,
                            endPoint: .bottom
                        )
                        .ignoresSafeArea(edges: .top)
                        .allowsHitTesting(false)
                    )

                if let nudge = session.activeVoiceCallNudge,
                   !(session.voiceCall.isCallActive && (session.voiceCallAgentId == nudge.agentId || session.voiceCall.activeAgentId == nudge.agentId || (nudge.callId != nil && session.voiceCall.activeCallId == nudge.callId))) {
                    ChatVoiceCallNudgeBannerView(nudge: nudge, session: session, palette: p)
                        .padding(.horizontal, 14)
                        .padding(.top, 4)
                        .transition(.move(edge: .top).combined(with: .opacity))
                }

                if ui.showFindBar {
                    ChatFindBar(
                        query: Binding(get: { ui.findQuery }, set: { ui.findQuery = $0 }),
                        currentIndex: ui.findMatchIndex,
                        totalMatches: controller.findMatches.count,
                        isSearchingOlder: ui.isFindingRemote,
                        onStepPrevious: { controller.stepFind(delta: 1) },
                        onStepNext: { controller.stepFind(delta: -1) },
                        onClose: {
                            ui.showFindBar = false
                            ui.findQuery = ""
                            ui.findMatchIndex = 0
                        }
                    )
                }

                ChatJumpToUnreadHostView(controller: controller, palette: p)
            }
            .zIndex(15)
        }
    }
}

struct ChatHeaderBarView: View {
    let controller: ChatScreenController
    let palette: RokBotPalette
    private var p: RokBotPalette { palette }
    let scheme: ColorScheme

    var body: some View {
        let controlH: CGFloat = 46
        let agent = controller.agent
        let session = controller.session
        let otherUnread = controller.otherUnreadCount
        HStack(spacing: 8) {
            Button {
                RokBotHaptics.lightClick()
                controller.onBack()
            } label: {
                HStack(spacing: 5) {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 22, weight: .semibold))
                        .foregroundStyle(p.textPrimary)
                    if otherUnread > 0 {
                        Text("\(otherUnread)")
                            .font(.system(size: 12.5, weight: .bold).monospacedDigit())
                            .foregroundStyle(p.accentText)
                            .padding(.horizontal, 6)
                            .frame(minWidth: 24, minHeight: 24)
                            .background(p.accent)
                            .clipShape(Capsule())
                    }
                }
                .padding(.horizontal, otherUnread > 0 ? 11 : 0)
                .frame(minWidth: controlH, minHeight: controlH)
                .rokBotGlassPill(in: Capsule(), palette: p, scheme: scheme)
            }
            .buttonStyle(RokBotTactileButtonStyle())
            .accessibilityLabel(L10n.t("返回", "Back"))

            Spacer(minLength: 4)

            HStack(spacing: 8) {
                Button {
                    controller.onOpenDetail(controller.agentId)
                } label: {
                    HStack(spacing: 8) {
                        if let agent {
                            AgentAvatarView(
                                agent: agent,
                                members: session.home.memberAvatars(for: agent),
                                size: 32,
                                showRunningDot: controller.isAgentActiveRunning,
                                globalStyle: session.globalAvatarStyle,
                                http: session.http,
                                livingState: controller.headerBotLivingState
                            )
                        }
                        VStack(alignment: .leading, spacing: 0) {
                            Text(agent?.name ?? controller.agentId)
                                .font(.system(size: 17, weight: .semibold))
                                .foregroundStyle(p.textPrimary)
                                .lineLimit(1)
                            if let agent, agent.isGroup {
                                let count = max(agent.memberIds.count, session.home.groupMembers(for: agent).count)
                                Text(L10n.t("\(count) 位成员", "\(count) members"))
                                    .font(.system(size: 11))
                                    .foregroundStyle(p.textSecondary)
                                    .lineLimit(1)
                            }
                        }
                    }
                    .padding(.leading, 7)
                    .padding(.trailing, 16)
                    .frame(height: controlH)
                    .rokBotGlassPill(in: Capsule(), palette: p, scheme: scheme)
                }
                .buttonStyle(RokBotTactileButtonStyle())

                if controller.shouldShowTaskCapsule {
                    ChatTaskProgressCapsuleButton(controller: controller, palette: p, scheme: scheme)
                        .transition(.scale(scale: 0.92).combined(with: .opacity))
                }
            }

            Spacer(minLength: 4)

            PluginSlotRenderer(
                slot: PluginSlotLocation.chatHeaderActions,
                agentId: controller.agentId,
                session: session,
                compact: true,
                onInsertText: { controller.insertPluginText($0) }
            )

            if session.isVoiceCallPresented && !session.isVoiceCallExpanded {
                ChatHeaderCallTimerPill(session: session)
            } else if agent?.isGroup != true {
                let isCallingThisBot = session.isVoiceCallPresented && session.voiceCallAgentId == controller.agentId
                Button {
                    RokBotHaptics.lightClick()
                    session.startVoiceCall(agentId: controller.agentId)
                } label: {
                    Image(systemName: "phone.fill")
                        .font(.system(size: 21, weight: .medium))
                        .foregroundStyle(isCallingThisBot ? .white : p.textPrimary)
                        .frame(width: controlH, height: controlH)
                        .background {
                            if isCallingThisBot {
                                Circle().fill(Color(rokHex: "#15803D"))
                            }
                        }
                        .rokBotGlassPill(in: Circle(), palette: p, scheme: scheme)
                }
                .buttonStyle(RokBotTactileButtonStyle())
                .frame(minWidth: controlH, minHeight: controlH)
                .accessibilityLabel(L10n.t("语音通话", "Voice call"))
            }
        }
        .padding(.horizontal, RokBotPad.headerHorizontal)
        .padding(.vertical, 8)
    }
}

struct ChatTaskProgressCapsuleButton: View {
    let controller: ChatScreenController
    let palette: RokBotPalette
    private var p: RokBotPalette { palette }
    let scheme: ColorScheme

    var body: some View {
        let presentations = controller.presentations
        Button {
            RokBotHaptics.tick()
            withAnimation(.spring(response: 0.28, dampingFraction: 0.8)) {
                presentations.showActivityProgressPopover = false
                presentations.showTaskProgressCard.toggle()
            }
        } label: {
            HStack(spacing: 6) {
                if controller.isAgentActiveRunning || controller.hasActiveBackgroundWorkers {
                    ProgressView()
                        .scaleEffect(0.72)
                        .tint(p.textPrimary)
                        .frame(width: 14, height: 14)
                } else {
                    Image(systemName: "checkmark.circle.fill")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(p.success)
                }
                VStack(alignment: .leading, spacing: 0) {
                    Text(controller.resolvedTaskHeadline)
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(p.textPrimary)
                        .lineLimit(1)
                    Text(controller.resolvedTaskSubtitle)
                        .font(.system(size: 10, weight: .medium))
                        .foregroundStyle(p.textSecondary)
                        .lineLimit(1)
                }
                Image(systemName: "chevron.down")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(p.textMuted)
                    .rotationEffect(.degrees(presentations.showTaskProgressCard ? 180 : 0))
            }
            .padding(.horizontal, 10)
            .frame(height: 46)
            .frame(maxWidth: 148)
            .rokBotGlassPill(in: Capsule(), palette: p, scheme: scheme)
        }
        .buttonStyle(RokBotTactileButtonStyle())
        .accessibilityLabel(L10n.t("任务进度", "Task progress"))
    }
}

struct ChatVoiceCallNudgeBannerView: View {
    let nudge: VoiceCallNudge
    let session: AppSessionViewModel
    let palette: RokBotPalette
    private var p: RokBotPalette { palette }

    var body: some View {
        let targetName = session.home.agent(for: nudge.agentId)?.name ?? nudge.agentId
        let bannerText = (nudge.label?.isEmpty == false)
            ? nudge.label!
            : L10n.t("加入与 \(targetName) 的语音通话", "Join Voice Call with \(targetName)")

        HStack(spacing: 10) {
            Image(systemName: "phone.wave.2.fill")
                .font(.system(size: 13.5, weight: .semibold))
                .foregroundStyle(.white)
                .frame(width: 28, height: 28)
                .background(p.blueAccent)
                .clipShape(Circle())

            VStack(alignment: .leading, spacing: 1) {
                Text(bannerText)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(p.textPrimary)
                    .lineLimit(1)
                if let reason = nudge.reason, !reason.isEmpty {
                    Text(reason)
                        .font(.system(size: 11))
                        .foregroundStyle(p.textSecondary)
                        .lineLimit(1)
                }
            }

            Spacer(minLength: 4)

            Button {
                RokBotHaptics.confirm()
                withAnimation(.spring(response: 0.32, dampingFraction: 0.82)) {
                    session.joinVoiceCallFromNudge(nudge)
                }
            } label: {
                Text(L10n.t("加入语音通话", "Join Voice Call"))
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 11)
                    .padding(.vertical, 6)
                    .background(p.blueAccent)
                    .clipShape(Capsule())
            }
            .buttonStyle(.plain)

            Button {
                RokBotHaptics.tick()
                withAnimation(.spring(response: 0.28, dampingFraction: 0.84)) {
                    session.dismissVoiceCallNudge()
                }
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(p.textMuted)
                    .frame(width: 24, height: 24)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(L10n.t("忽略提示", "Dismiss"))
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(p.isDark ? Color(rokHex: "#1F1F1F").opacity(0.94) : Color.white.opacity(0.95), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .stroke(p.blueAccent.opacity(0.32), lineWidth: 1)
        )
        .shadow(color: Color.black.opacity(0.10), radius: 8, y: 3)
        .animation(.spring(response: 0.34, dampingFraction: 0.82), value: session.activeVoiceCallNudge?.id)
    }
}

struct ChatJumpToBottomHostView: View {
    let controller: ChatScreenController
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        let vm = controller.vm
        let ui = controller.ui
        ChatJumpToBottomPill(
            scrollHUD: ui.scrollHUD,
            unreadBelowCount: vm.unreadBelowCount,
            isMultiSelectMode: vm.isMultiSelectMode,
            measuredBottomDockHeight: ui.measuredBottomDockHeight,
            hasFloatingComposerOverlay: controller.hasFloatingComposerOverlay,
            palette: p,
            scheme: scheme,
            onJumpUnread: {
                if let firstId = vm.firstArrivalEntryId,
                   vm.visibleEntries.contains(where: { $0.id == firstId }) {
                    ui.jumpTargetId = firstId
                    vm.resetUnreadBelow()
                } else {
                    vm.resetUnreadBelow()
                    ui.forceScrollTrigger += 1
                }
            },
            onJumpBottom: {
                ui.forceScrollTrigger += 1
            }
        )
        .zIndex(14)
    }
}

struct ChatProgressPopoversHostView: View {
    let controller: ChatScreenController
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        let presentations = controller.presentations
        Group {
            if presentations.showTaskProgressCard && controller.shouldShowTaskCapsule {
                Color.black.opacity(0.001)
                    .ignoresSafeArea()
                    .onTapGesture {
                        withAnimation(.spring(response: 0.25, dampingFraction: 0.85)) {
                            presentations.showTaskProgressCard = false
                        }
                    }
                    .overlay(alignment: .topTrailing) {
                        ChatTaskProgressCardView(controller: controller, palette: p, showControlActions: true)
                            .padding(.top, 60)
                            .padding(.trailing, 14)
                    }
                    .transition(.opacity.combined(with: .move(edge: .top)))
                    .zIndex(20)
            }

            if presentations.showActivityProgressPopover && controller.ui.showInTranscriptActivity {
                Color.black.opacity(0.001)
                    .ignoresSafeArea()
                    .onTapGesture {
                        withAnimation(.spring(response: 0.25, dampingFraction: 0.85)) {
                            presentations.showActivityProgressPopover = false
                        }
                    }
                    .overlay(alignment: .bottomLeading) {
                        ChatActivityProgressPopoverView(controller: controller, palette: p)
                            .padding(.leading, 14)
                            .padding(.bottom, controller.ui.measuredBottomDockHeight + 14)
                            .task(id: "\(controller.agentId)-\(presentations.showActivityProgressPopover)") {
                                while !Task.isCancelled && presentations.showActivityProgressPopover {
                                    if let proj = await controller.session.http.getSessionProjection(agentId: controller.agentId) {
                                        presentations.sessionProjection = proj
                                        if !controller.isAgentActiveRunning && !controller.hasActiveBackgroundWorkers && !proj.isRunning {
                                            break
                                        }
                                    } else if !controller.isAgentActiveRunning && !controller.hasActiveBackgroundWorkers {
                                        break
                                    }
                                    try? await Task.sleep(nanoseconds: 3_000_000_000)
                                }
                            }
                    }
                    .transition(.opacity.combined(with: .move(edge: .bottom)))
                    .zIndex(20)
            }
        }
    }
}

struct ChatActivityProgressPopoverView: View {
    let controller: ChatScreenController
    let palette: RokBotPalette
    private var p: RokBotPalette { palette }

    var body: some View {
        let ap = controller.resolvedActiveProgress
        let proj = controller.presentations.sessionProjection
        let nowMs = Date().timeIntervalSince1970 * 1000
        let subagents: [SessionProjectionSubagent] = {
            if let fromProj = proj?.activeSubagents, !fromProj.isEmpty {
                return Array(fromProj.prefix(8))
            }
            return (ap?.workersPreview ?? [])
                .filter { $0.kind != "job" }
                .map { w in
                    SessionProjectionSubagent(
                        id: w.id,
                        prompt: w.title,
                        status: "running",
                        model: w.model,
                        currentActivity: w.activity,
                        stepsCompleted: w.steps,
                        startedAtMs: w.startedAtMs
                    )
                }
        }()
        let jobs: [SessionProjectionBackgroundJob] = {
            if let fromProj = proj?.backgroundJobs, !fromProj.isEmpty {
                return fromProj.filter { $0.status == "running" }
            }
            return (ap?.workersPreview ?? [])
                .filter { $0.kind == "job" }
                .map { w in
                    SessionProjectionBackgroundJob(
                        jobId: w.id,
                        command: w.title,
                        status: "running",
                        startedAtMs: w.startedAtMs
                    )
                }
        }()
        let planStatus = proj?.plan?.status ?? ap?.planStatus
        let planTitle = (proj?.plan?.title).flatMap { $0.isEmpty ? nil : $0 } ?? ap?.planTitle
        let goalStatus = proj?.goal?.status ?? ap?.goalStatus
        let goalObjective = (proj?.goal?.objective).flatMap { $0.isEmpty ? nil : $0 } ?? ap?.goalObjective
        let goalRound = proj?.goal?.roundsCompleted ?? ap?.goalRound ?? 0
        let goalMaxRounds = proj?.goal?.maxRounds ?? ap?.goalMaxRounds
        let touchedFilesCount = proj?.touchedFilesCount ?? ap?.touchedFilesCount ?? 0
        let lastVerificationPassed = proj?.lastVerificationPassed ?? ap?.lastVerificationPassed

        let hasMainStep = controller.isAgentActiveRunning && (controller.ui.activityDisplayTool != nil || ap?.liveStepIndex != nil)
        let hasPlan = (planStatus?.isEmpty == false) && planStatus != "inactive"
        let hasGoal = goalStatus == "active" || goalStatus == "paused" || goalStatus == "blocked"
        let hasAnySection = hasMainStep || !subagents.isEmpty || !jobs.isEmpty || hasPlan || hasGoal

        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                ProgressView()
                    .scaleEffect(0.68)
                    .tint(p.accent)
                    .frame(width: 14, height: 14)
                Text(L10n.t("任务进展", "Task Progress"))
                    .font(.system(size: 12.5, weight: .bold))
                    .foregroundStyle(p.textPrimary)
                    .lineLimit(1)
                Spacer(minLength: 0)
            }

            if hasMainStep {
                let stepIdx = max(1, ap?.liveStepIndex ?? 1)
                let stepTitle: String = {
                    if let step = ap?.currentStep, !step.isEmpty { return step }
                    if let tool = controller.ui.activityDisplayTool ?? ap?.liveStepToolName, !tool.isEmpty { return tool }
                    return L10n.t("执行中", "Running")
                }()
                VStack(alignment: .leading, spacing: 3) {
                    HStack {
                        Text(L10n.t("主线程 · 第 \(stepIdx) 步", "Main · Step \(stepIdx)"))
                            .font(.system(size: 10.5))
                            .foregroundStyle(p.textMuted)
                        Spacer(minLength: 4)
                        if let started = ap?.liveStepStartedAtMs, started > 0, nowMs >= started {
                            Text("\(Int((nowMs - started) / 1000))s")
                                .font(.system(size: 10.5, design: .monospaced))
                                .monospacedDigit()
                                .foregroundStyle(p.textMuted)
                        }
                    }
                    Text(stepTitle)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(p.textPrimary)
                        .lineLimit(1)
                    if let detail = ap?.liveStepDetail, !detail.isEmpty {
                        Text(detail)
                            .font(.system(size: 10.5, design: .monospaced))
                            .foregroundStyle(p.textMuted)
                            .lineLimit(1)
                    }
                }
                .padding(10)
                .background(p.bgCard.opacity(0.65))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(p.borderSubtle, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            }

            if !subagents.isEmpty || !jobs.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Text(L10n.t("后台任务", "Background Tasks"))
                        .font(.system(size: 10.5, weight: .semibold))
                        .foregroundStyle(p.textMuted)
                    ForEach(subagents) { sub in
                        let isSubRunning = (sub.status?.isEmpty ?? true) || sub.status == "running"
                        let dotColor: Color = isSubRunning ? p.accent : (sub.status == "done" ? p.success : p.textMuted)
                        let elapsedSec: Int? = sub.startedAtMs.flatMap { $0 > 0 && nowMs >= $0 ? Int((nowMs - $0) / 1000) : nil }
                        VStack(alignment: .leading, spacing: 2) {
                            HStack(spacing: 6) {
                                Circle().fill(dotColor).frame(width: 6, height: 6)
                                Text(sub.prompt.flatMap { $0.isEmpty ? nil : String($0.prefix(60)) } ?? L10n.t("后台任务", "Background task"))
                                    .font(.system(size: 12, weight: .medium))
                                    .foregroundStyle(p.textPrimary)
                                    .lineLimit(1)
                            }
                            if let act = sub.currentActivity, !act.isEmpty {
                                Text(act)
                                    .font(.system(size: 11))
                                    .foregroundStyle(p.textSecondary)
                                    .lineLimit(1)
                                    .padding(.leading, 12)
                            }
                            let meta: [String] = {
                                var items: [String] = []
                                if let model = sub.model, !model.isEmpty { items.append(model) }
                                if let steps = sub.stepsCompleted, steps > 0 {
                                    items.append(L10n.t("\(steps) 步", "\(steps) steps"))
                                }
                                if isSubRunning, let elapsedSec { items.append("\(elapsedSec)s") }
                                return items
                            }()
                            if !meta.isEmpty {
                                Text(meta.joined(separator: " · "))
                                    .font(.system(size: 10))
                                    .foregroundStyle(p.textMuted)
                                    .lineLimit(1)
                                    .padding(.leading, 12)
                            }
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 7)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(p.bgCard.opacity(0.65))
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }
                    ForEach(jobs) { job in
                        HStack(spacing: 6) {
                            Circle().fill(p.accent).frame(width: 6, height: 6)
                            Text(job.command ?? "")
                                .font(.system(size: 10.5, design: .monospaced))
                                .foregroundStyle(p.textPrimary)
                                .lineLimit(1)
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 7)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(p.bgCard.opacity(0.65))
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }
                }
            }

            if hasPlan || hasGoal {
                ChatActivityPlanGoalView(
                    controller: controller,
                    hasPlan: hasPlan,
                    planStatus: planStatus,
                    planTitle: planTitle,
                    hasGoal: hasGoal,
                    goalStatus: goalStatus,
                    goalObjective: goalObjective,
                    goalRound: goalRound,
                    goalMaxRounds: goalMaxRounds,
                    palette: p
                )
            }

            if !hasAnySection {
                Text(ap?.currentStep ?? ap?.title ?? L10n.t("正在处理中…", "Working on it…"))
                    .font(.system(size: 12))
                    .foregroundStyle(p.textSecondary)
            }

            if touchedFilesCount > 0 || lastVerificationPassed != nil {
                Divider()
                HStack(spacing: 10) {
                    if touchedFilesCount > 0 {
                        Text(L10n.t("\(touchedFilesCount) 个改动文件", "\(touchedFilesCount) file(s)"))
                            .font(.system(size: 10.5))
                            .foregroundStyle(p.textMuted)
                    }
                    if let passed = lastVerificationPassed {
                        Text(passed ? L10n.t("✓ 验证通过", "✓ Verified") : L10n.t("✕ 验证失败", "✕ Check failed"))
                            .font(.system(size: 10.5, weight: .medium))
                            .foregroundStyle(passed ? p.success : p.danger)
                    }
                }
            }
        }
        .padding(14)
        .frame(width: 304)
        .background(p.bgCard)
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(p.border, lineWidth: 1))
        .shadow(color: p.shadowAmbient.opacity(1.6), radius: 14, y: 6)
    }
}

struct ChatActivityPlanGoalView: View {
    let controller: ChatScreenController
    let hasPlan: Bool
    let planStatus: String?
    let planTitle: String?
    let hasGoal: Bool
    let goalStatus: String?
    let goalObjective: String?
    let goalRound: Int
    let goalMaxRounds: Int?
    let palette: RokBotPalette
    private var p: RokBotPalette { palette }

    var body: some View {
        let presentations = controller.presentations
        VStack(alignment: .leading, spacing: 8) {
            if hasPlan {
                HStack(spacing: 8) {
                    Text(planTitle ?? L10n.t("执行计划", "Plan"))
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(p.textPrimary)
                        .lineLimit(1)
                    Spacer(minLength: 4)
                    if planStatus == "awaiting_approval" {
                        Button {
                            Task {
                                presentations.activityActionBusy = "plan-approve"
                                _ = await controller.session.http.resolvePlanMode(agentId: controller.agentId, decision: "approve")
                                if let proj = await controller.session.http.getSessionProjection(agentId: controller.agentId) {
                                    presentations.sessionProjection = proj
                                }
                                presentations.activityActionBusy = nil
                            }
                        } label: {
                            Text(L10n.t("批准", "Approve"))
                                .font(.system(size: 10, weight: .medium))
                                .foregroundStyle(.white)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 3)
                                .background(p.accent)
                                .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                        }
                        .buttonStyle(.plain)
                        .disabled(presentations.activityActionBusy == "plan-approve")

                        Button {
                            Task {
                                presentations.activityActionBusy = "plan-reject"
                                _ = await controller.session.http.resolvePlanMode(agentId: controller.agentId, decision: "reject")
                                if let proj = await controller.session.http.getSessionProjection(agentId: controller.agentId) {
                                    presentations.sessionProjection = proj
                                }
                                presentations.activityActionBusy = nil
                            }
                        } label: {
                            Text(L10n.t("驳回", "Reject"))
                                .font(.system(size: 10, weight: .medium))
                                .foregroundStyle(p.textSecondary)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 3)
                                .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).stroke(p.borderSubtle, lineWidth: 1))
                        }
                        .buttonStyle(.plain)
                        .disabled(presentations.activityActionBusy == "plan-reject")
                    }
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 8)
                .background(p.bgCard.opacity(0.65))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(p.borderSubtle, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            }

            if hasGoal {
                let isGoalActive = goalStatus == "active"
                let action = isGoalActive ? "pause" : "resume"
                HStack(spacing: 8) {
                    Text(goalObjective ?? L10n.t("长期目标", "Goal"))
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(p.textPrimary)
                        .lineLimit(1)
                    Spacer(minLength: 4)
                    Button {
                        Task {
                            presentations.activityActionBusy = "goal-\(action)"
                            _ = await controller.session.http.controlAgentGoal(agentId: controller.agentId, action: action)
                            if let proj = await controller.session.http.getSessionProjection(agentId: controller.agentId) {
                                presentations.sessionProjection = proj
                            }
                            presentations.activityActionBusy = nil
                        }
                    } label: {
                        Text(isGoalActive ? L10n.t("暂停", "Pause") : L10n.t("恢复", "Resume"))
                            .font(.system(size: 10, weight: .medium))
                            .foregroundStyle(isGoalActive ? p.textPrimary : p.accent)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(isGoalActive ? Color.clear : p.accent.opacity(0.14))
                            .overlay(
                                RoundedRectangle(cornerRadius: 6, style: .continuous)
                                    .stroke(isGoalActive ? p.borderSubtle : Color.clear, lineWidth: 1)
                            )
                            .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                    }
                    .buttonStyle(.plain)
                    .disabled(presentations.activityActionBusy == "goal-\(action)")
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 8)
                .background(p.bgCard.opacity(0.65))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(p.borderSubtle, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            }
        }
    }
}

struct ChatTaskProgressCardView: View {
    let controller: ChatScreenController
    let palette: RokBotPalette
    private var p: RokBotPalette { palette }
    let showControlActions: Bool
    @Environment(\.botTint) private var botTint

    var body: some View {
        let progress = controller.resolvedActiveProgress
        let hasBg = controller.hasActiveBackgroundWorkers
        let isRunning = controller.isAgentActiveRunning
        let isEffectivelyActive = isRunning || hasBg
        let hasOpenRatio = (progress?.total ?? 0) > 0 && (!hasBg || (progress?.done ?? 0) < (progress?.total ?? 0))
        let fraction: Double? = (hasBg && !hasOpenRatio) ? nil : progress?.progressFraction
        let steps = progress?.steps ?? []
        let previewWorkers = progress?.workersPreview ?? []

        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                if isEffectivelyActive {
                    ProgressView()
                        .scaleEffect(0.75)
                        .tint(p.textPrimary)
                } else {
                    Image(systemName: "checkmark.circle.fill")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(p.success)
                }
                Text(showControlActions ? (progress?.cardTitle ?? controller.resolvedTaskHeadline) : controller.resolvedTaskHeadline)
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(p.textPrimary)
                    .lineLimit(2)
                Spacer(minLength: 4)
                Button {
                    withAnimation(.spring(response: 0.25, dampingFraction: 0.85)) {
                        if showControlActions {
                            controller.presentations.showTaskProgressCard = false
                        } else {
                            controller.presentations.showActivityProgressPopover = false
                        }
                    }
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(p.textSecondary)
                        .frame(width: 26, height: 26)
                        .background(p.bgSurface2)
                        .clipShape(Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(L10n.t("关闭", "Close"))
            }

            if let fraction {
                GeometryReader { geo in
                    ZStack(alignment: .leading) {
                        Capsule().fill(p.bgSurface2)
                        Capsule()
                            .fill(botTint.enabled ? botTint.strong : p.accent)
                            .frame(width: max(6, geo.size.width * fraction))
                    }
                }
                .frame(height: 3)
            } else {
                Capsule()
                    .fill(p.borderSubtle)
                    .frame(height: 1)
            }

            if !steps.isEmpty {
                VStack(spacing: 6) {
                    ForEach(steps.prefix(6)) { step in
                        HStack(alignment: .top, spacing: 8) {
                            Group {
                                if step.isDone {
                                    Image(systemName: "checkmark.circle.fill")
                                        .foregroundStyle(p.textPrimary)
                                } else if step.isActive {
                                    ProgressView()
                                        .scaleEffect(0.62)
                                        .tint(p.blueAccent)
                                } else if step.isFailed {
                                    Image(systemName: "xmark.circle.fill")
                                        .foregroundStyle(p.danger)
                                } else {
                                    Image(systemName: "circle.dashed")
                                        .foregroundStyle(p.textMuted)
                                }
                            }
                            .font(.system(size: 14))
                            .frame(width: 18, height: 18)

                            VStack(alignment: .leading, spacing: 2) {
                                Text(step.title)
                                    .font(.system(size: 13, weight: .medium))
                                    .foregroundStyle(p.textPrimary)
                                    .lineLimit(2)
                                if let detail = step.detail, !detail.isEmpty {
                                    Text(detail)
                                        .font(.system(size: 11))
                                        .foregroundStyle(p.textSecondary)
                                        .lineLimit(1)
                                }
                            }
                            Spacer(minLength: 0)
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 7)
                        .background(p.bgSurface2)
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }
                }
            } else if !previewWorkers.isEmpty {
                VStack(spacing: 6) {
                    ForEach(previewWorkers.prefix(3)) { worker in
                        let wTitle = worker.activity.flatMap({ $0.isEmpty ? nil : $0 })
                            ?? worker.title.flatMap({ $0.isEmpty ? nil : $0 })
                            ?? L10n.t("后台执行中", "Running in background")
                        HStack(alignment: .top, spacing: 8) {
                            Circle()
                                .fill(p.textPrimary)
                                .frame(width: 6, height: 6)
                                .padding(.top, 5)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(wTitle)
                                    .font(.system(size: 12.5, weight: .medium))
                                    .foregroundStyle(p.textPrimary)
                                    .lineLimit(2)
                                if let wSteps = worker.steps, wSteps > 0 {
                                    Text(L10n.t("第 \(wSteps) 步", "Step \(wSteps)"))
                                        .font(.system(size: 11))
                                        .foregroundStyle(p.textSecondary)
                                }
                            }
                            Spacer(minLength: 0)
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 7)
                        .background(p.bgSurface2)
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }
                }
            } else {
                HStack(spacing: 8) {
                    MiniProgressOrb(size: 16)
                    Text(progress?.summary ?? controller.vm.taskProgressText ?? L10n.t("正在处理当前请求并推进子步骤…", "Executing active run steps…"))
                        .font(.system(size: 12.5))
                        .foregroundStyle(p.textSecondary)
                        .lineLimit(3)
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 8)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(p.bgSurface2)
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            }

            HStack(spacing: 10) {
                if showControlActions, let agent = controller.agent {
                    Button {
                        RokBotHaptics.tick()
                        Task { try? await controller.session.home.toggleNotifications(agent) }
                    } label: {
                        Image(systemName: agent.notifyOnUpdatesEnabled ? "bell.fill" : "bell")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(agent.notifyOnUpdatesEnabled ? p.accentText : p.textPrimary)
                            .frame(width: 30, height: 30)
                            .background(agent.notifyOnUpdatesEnabled ? p.accent : p.bgSurface2)
                            .clipShape(Circle())
                    }
                    .buttonStyle(.plain)
                }

                if showControlActions, isRunning, controller.resolvedActiveProgress?.liveStepIndex != nil {
                    Button {
                        RokBotHaptics.tick()
                        Task { await controller.vm.skipActiveStep() }
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: "forward.end.fill").font(.system(size: 10))
                            Text(L10n.t("跳过此步", "Skip")).font(.system(size: 12, weight: .semibold))
                        }
                        .foregroundStyle(p.textPrimary)
                        .padding(.horizontal, 10)
                        .frame(height: 30)
                        .background(p.bgSurface2)
                        .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                }

                if showControlActions, isRunning {
                    Button {
                        RokBotHaptics.heavyClick()
                        controller.presentations.showTaskProgressCard = false
                        Task { await controller.vm.stopRun() }
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: "stop.fill").font(.system(size: 10))
                            Text(L10n.t("停止", "Stop")).font(.system(size: 12, weight: .semibold))
                        }
                        .foregroundStyle(p.danger)
                        .padding(.horizontal, 10)
                        .frame(height: 30)
                        .background(p.danger.opacity(0.12))
                        .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                }

                Spacer()

                if let fraction {
                    Text("\(Int(round(fraction * 100)))%")
                        .font(.system(size: 12, weight: .semibold, design: .monospaced))
                        .foregroundStyle(p.textSecondary)
                } else if isEffectivelyActive {
                    Text(L10n.t("进行中", "Running"))
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(p.textSecondary)
                }
            }
        }
        .padding(14)
        .frame(width: 296)
        .background(p.bgCard)
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(p.border, lineWidth: 1))
        .shadow(color: p.shadowAmbient.opacity(1.6), radius: 14, y: 6)
    }
}

struct ChatMessageOverlayHostView: View {
    let controller: ChatScreenController

    var body: some View {
        let ui = controller.ui
        let vm = controller.vm
        let presentations = controller.presentations
        let session = controller.session
        if let id = ui.overlayEntryId, let entry = vm.entry(withId: id) {
            let text = entry.content?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let deletable = TranscriptNormaliser.isDeletable(entry)
            let isUser = entry.role == "user" || entry.kind == "user-attachment"
            let failed = entry.localSendStatus == .failed
            let pending = entry.localSendStatus == .sending
            let speakerAgent = entry.author.flatMap { session.home.agent(for: $0.id) }
                ?? entry.senderName.flatMap { name in session.home.agents.first { $0.name == name } }
            let isGroup = controller.agent?.isGroup ?? false
            let quotedEntry = entry.replyTo.flatMap { vm.entry(withId: $0) }
            let knownBots = session.home.agents.filter { !$0.isHiddenFromSidebar }

            MessageActionOverlay(
                entry: entry,
                myReactorId: vm.myReactorId,
                actions: MessageOverlayActions(
                    canReply: deletable && !failed && !pending,
                    canMarkUnread: entry.localSendStatus == nil,
                    canBranchThread: entry.localSendStatus == nil && deletable && controller.agent?.isGroup != true,
                    canCopy: !text.isEmpty,
                    canSelectText: !text.isEmpty,
                    canOpenFullScreen: !text.isEmpty,
                    canReadAloud: !isUser && !text.isEmpty,
                    canEdit: isUser && !text.isEmpty && entry.localSendStatus == nil,
                    canRegenerate: !isUser && entry.localSendStatus == nil && deletable,
                    canResend: failed,
                    canCancelSend: failed || pending,
                    canSelect: deletable && !failed && !pending,
                    canDelete: deletable && !failed && !pending,
                    canReact: entry.localSendStatus == nil,
                    onReact: { emoji in Task { await vm.toggleReaction(entryId: entry.id, emoji: emoji) } },
                    onReply: {
                        vm.quoteEntry(entry)
                        ui.composerFocused = true
                    },
                    onMarkUnread: {
                        Task { await vm.markAsUnread(from: entry) }
                    },
                    onBranchThread: {
                        Task {
                            if let branched = await vm.branchConversation(toEntryId: entry.id) {
                                session.openAgent(branched.id)
                            }
                        }
                    },
                    onCopy: {
                        UIPasteboard.general.string = entry.content ?? ""
                        session.showToast(L10n.t("已复制", "Copied"))
                    },
                    onSelectText: {
                        presentations.selectTextContent = entry.content ?? ""
                    },
                    onOpenFullScreen: {
                        presentations.fullScreenReaderEntry = entry
                    },
                    onReadAloud: { Task { await vm.readAloud(entry.content ?? "") } },
                    onEdit: {
                        ui.editingEntry = entry
                        vm.composerText = entry.content ?? ""
                        ui.composerFocused = true
                    },
                    onRegenerate: {
                        Task { _ = await vm.regenerateMessage(entryId: entry.id) }
                    },
                    onResend: { Task { await vm.retryFailedEntry(entry) } },
                    onCancelSend: { Task { await vm.cancelFailedEntry(entry) } },
                    onSelect: { vm.enterMultiSelect(initialId: entry.id) },
                    onDelete: {
                        presentations.singleDeleteCandidate = entry
                    }
                ),
                sourceFrame: ui.rowFrameRegistry.frames[entry.id],
                holdDragLocation: ui.holdOverlayDragPoint,
                holdEndedNonce: ui.holdOverlayEndedNonce,
                onDismiss: {
                    ui.holdOverlayDragPoint = nil
                    ui.overlayEntryId = nil
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
                        if ui.overlayEntryId == nil {
                            ui.liftedHiddenEntryId = nil
                        }
                    }
                }
            ) {
                TranscriptRowView(
                    data: TranscriptRowPayload(
                        entry: entry,
                        agent: controller.agent,
                        authorAgent: speakerAgent,
                        quotedEntry: quotedEntry,
                        knownBots: knownBots,
                        knownBotsHash: ChatScreenController.computeKnownBotsHash(knownBots),
                        globalStyle: session.globalAvatarStyle,
                        isGroup: isGroup,
                        isFirstInRun: true,
                        isLastInRun: true,
                        showGroupAuthor: isGroup && entry.role != "user",
                        toolResult: entry.toolCallId.flatMap { vm.toolResultsByCallId[$0] },
                        pendingApprovalsCount: 0,
                        isResolvingApproval: false,
                        approvalError: nil,
                        isMultiSelect: false,
                        isSelected: false,
                        timestampPeekOffset: 0,
                        findQuery: "",
                        isActiveFindEntry: false,
                        activeFindOccurrence: 0,
                        animateEntrance: false,
                        vm: vm,
                        http: session.http,
                        myReactorId: vm.myReactorId,
                        isHighlighted: false,
                        actions: .noop
                    )
                )
                .allowsHitTesting(false)
            }
            .transition(.opacity)
            .zIndex(50)
        }
    }
}

