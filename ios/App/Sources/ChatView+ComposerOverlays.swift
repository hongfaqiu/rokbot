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


// MARK: - Floating Composer Overlays

struct ChatFloatingOverlaysHostView: View {
    let controller: ChatScreenController
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        if !controller.vm.isMultiSelectMode {
            let p = RokBotPalette.forScheme(scheme)
            let ui = controller.ui
            let overlayTransition = AnyTransition.opacity.combined(with: .offset(y: 3))
            let ghost = controller.effectiveGhostCompletion
            let showGhostPill = !ghost.isEmpty && !ui.isEditingMessage

            VStack(spacing: 4) {
                if let trigger = controller.activeMentionTrigger {
                    ChatMentionPopupView(controller: controller, query: trigger.query, palette: p)
                        .transition(overlayTransition)
                } else if let slashQuery = controller.activeSlashQuery {
                    ChatSlashCommandPopupView(controller: controller, query: slashQuery, palette: p)
                        .transition(overlayTransition)
                }

                if showGhostPill {
                    ChatGhostAcceptPillView(controller: controller, ghost: ghost, palette: p)
                        .transition(overlayTransition)
                }

                if !ui.isEditingMessage {
                    ChatSuggestionsStripView(controller: controller, palette: p)
                        .transition(overlayTransition)
                }
            }
            .animation(.easeOut(duration: RokBotMotion.suggestionBarFade), value: controller.shouldShowSuggestionsStrip)
            .animation(.easeOut(duration: RokBotMotion.suggestionBarFade), value: showGhostPill)
            .animation(.easeOut(duration: RokBotMotion.suggestionBarFade), value: controller.activeMentionTrigger?.query)
            .animation(.easeOut(duration: RokBotMotion.suggestionBarFade), value: controller.activeSlashQuery)
            .padding(.bottom, ui.measuredBottomDockHeight + 4)
            .allowsHitTesting(controller.hasFloatingComposerOverlay)
            .zIndex(13)
        }
    }
}

struct ChatMentionPopupView: View {
    let controller: ChatScreenController
    let query: String
    let palette: RokBotPalette
    private var p: RokBotPalette { palette }

    var body: some View {
        let session = controller.session
        let isGroup = controller.agent?.isGroup == true
        let groupMembers: [AgentSummary] = {
            guard isGroup, let agent = controller.agent else { return [] }
            return session.home.groupMembers(for: agent)
        }()
        let memberIdSet = Set(groupMembers.map(\.id))
        let scopedCandidates: [AgentSummary] = isGroup
            ? groupMembers
            : session.home.agents.filter { !$0.isGroup && !$0.isHiddenFromSidebar }
        let filtered = scopedCandidates.filter {
            query.isEmpty || $0.name.localizedCaseInsensitiveContains(query) || $0.id.localizedCaseInsensitiveContains(query)
        }
        let showEveryone = isGroup && groupMembers.count >= 2 && (query.isEmpty || "everyone".localizedCaseInsensitiveContains(query) || "所有人".contains(query))

        if showEveryone || !filtered.isEmpty {
            VStack(spacing: 0) {
                if showEveryone {
                    Button {
                        controller.insertMention("@everyone")
                    } label: {
                        HStack(spacing: 10) {
                            Image(systemName: "person.3.fill")
                                .font(.system(size: 13))
                                .foregroundStyle(p.textSecondary)
                                .frame(width: 28, height: 28)
                                .background(p.bgSurface2)
                                .clipShape(Circle())
                            Text("everyone")
                                .font(.system(size: 15, weight: .medium))
                                .foregroundStyle(p.textPrimary)
                            Spacer()
                        }
                        .padding(.horizontal, 14)
                        .padding(.vertical, 10)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }

                ForEach(filtered.prefix(6)) { candidate in
                    Rectangle().fill(p.border.opacity(0.65)).frame(height: 0.6).padding(.leading, 52)
                    Button {
                        controller.insertMention("@\(candidate.name)")
                    } label: {
                        HStack(spacing: 10) {
                            AgentAvatarView(
                                agent: candidate,
                                size: 28,
                                globalStyle: session.globalAvatarStyle,
                                http: session.http
                            )
                            Text(candidate.name)
                                .font(.system(size: 15, weight: .medium))
                                .foregroundStyle(p.textPrimary)
                                .lineLimit(1)
                            if memberIdSet.contains(candidate.id) {
                                Text(L10n.t("成员", "Member"))
                                    .font(.system(size: 11, weight: .semibold))
                                    .foregroundStyle(p.blueAccent)
                                    .padding(.horizontal, 7)
                                    .padding(.vertical, 2)
                                    .background(p.blueAccent.opacity(0.12))
                                    .clipShape(Capsule())
                            }
                            if !candidate.title.isEmpty {
                                Text(candidate.title)
                                    .font(.system(size: 12))
                                    .foregroundStyle(p.textMuted)
                                    .lineLimit(1)
                            }
                            Spacer(minLength: 4)
                        }
                        .padding(.horizontal, 14)
                        .padding(.vertical, 9)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
            .background(p.bgCard)
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(p.border, lineWidth: RokBotSize.border))
            .shadow(color: p.shadowAmbient, radius: 10, y: 4)
            .padding(.horizontal, 12)
            .padding(.bottom, 6)
        }
    }
}

struct ChatSlashCommandPopupView: View {
    let controller: ChatScreenController
    let query: String
    let palette: RokBotPalette
    private var p: RokBotPalette { palette }

    var body: some View {
        let session = controller.session
        let vm = controller.vm
        let builtIn: [(id: String, command: String, title: String, desc: String)] = {
            var list: [(id: String, command: String, title: String, desc: String)] = []
            if controller.agent?.isGroup != true {
                list.append(("builtin-call", "/call", L10n.t("发起语音通话", "Start voice call"), L10n.t("与当前 Bot 开启实时语音通话", "Start a live voice call with this Bot")))
            }
            list.append(("builtin-compact", "/compact", L10n.t("压缩上下文", "Compact context"), L10n.t("将历史对话压缩为摘要以释放窗口空间", "Summarize older turns to free context space")))
            return list.filter {
                query.isEmpty
                    || $0.command.lowercased().contains(query)
                    || $0.title.lowercased().contains(query)
            }
        }()
        let cmds = (session.pluginRuntime?.slashCommands ?? []).filter {
            query.isEmpty
                || $0.command.lowercased().contains(query)
                || $0.title.localized.lowercased().contains(query)
        }
        if !builtIn.isEmpty || !cmds.isEmpty {
            VStack(spacing: 0) {
                ForEach(Array(builtIn.enumerated()), id: \.element.id) { idx, item in
                    if idx > 0 {
                        Rectangle().fill(p.border.opacity(0.65)).frame(height: 0.6).padding(.leading, 14)
                    }
                    Button {
                        RokBotHaptics.tick()
                        vm.composerText = ""
                        if item.command == "/call" {
                            session.startVoiceCall(agentId: controller.agentId)
                        } else if item.command == "/compact" {
                            Task {
                                do {
                                    let res = try await session.http.compactContext(agentId: controller.agentId, force: true)
                                    let msg = res["message"]?.text
                                    session.showToast(msg?.isEmpty == false ? msg! : L10n.t("已压缩上下文", "Context compacted"))
                                    await vm.loadInitialWindow()
                                } catch {
                                    session.showToast(L10n.t("压缩失败: \(error.localizedDescription)", "Compaction failed: \(error.localizedDescription)"))
                                }
                            }
                        }
                    } label: {
                        HStack(spacing: 10) {
                            Text(item.command)
                                .font(.system(size: 13.5, weight: .bold, design: .monospaced))
                                .foregroundStyle(p.textPrimary)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(item.title)
                                    .font(.system(size: 14, weight: .medium))
                                    .foregroundStyle(p.textPrimary)
                                Text(item.desc)
                                    .font(.system(size: 11.5))
                                    .foregroundStyle(p.textSecondary)
                                    .lineLimit(1)
                            }
                            Spacer()
                        }
                        .padding(.horizontal, 14)
                        .padding(.vertical, 9)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
                ForEach(Array(cmds.prefix(6).enumerated()), id: \.element.id) { idx, cmd in
                    if !builtIn.isEmpty || idx > 0 {
                        Rectangle().fill(p.border.opacity(0.65)).frame(height: 0.6).padding(.leading, 14)
                    }
                    Button {
                        RokBotHaptics.tick()
                        if let insert = cmd.insertText, !insert.isEmpty {
                            vm.composerText = insert
                            controller.ui.composerFocused = true
                        } else if let actionId = cmd.actionId {
                            vm.composerText = ""
                            Task {
                                if let res = try? await session.executePluginAction(
                                    pluginId: cmd.pluginId,
                                    actionId: actionId,
                                    agentId: controller.agentId
                                ), let insert = res.insertText {
                                    controller.insertPluginText(insert)
                                }
                            }
                        } else {
                            vm.composerText = "\(cmd.command) "
                            controller.ui.composerFocused = true
                        }
                    } label: {
                        HStack(spacing: 10) {
                            Text(cmd.command)
                                .font(.system(size: 13.5, weight: .bold, design: .monospaced))
                                .foregroundStyle(PluginVisualHelper.accentColor(session: session, fallback: p.blueAccent))
                            VStack(alignment: .leading, spacing: 1) {
                                Text(cmd.title.localized)
                                    .font(.system(size: 14, weight: .medium))
                                    .foregroundStyle(p.textPrimary)
                                Text(cmd.description.localized)
                                    .font(.system(size: 11.5))
                                    .foregroundStyle(p.textSecondary)
                                    .lineLimit(1)
                            }
                            Spacer()
                        }
                        .padding(.horizontal, 14)
                        .padding(.vertical, 9)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
            .background(p.bgCard)
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(p.border, lineWidth: RokBotSize.border))
            .shadow(color: p.shadowAmbient, radius: 10, y: 4)
            .padding(.horizontal, 12)
            .padding(.bottom, 6)
        }
    }
}

struct ChatGhostAcceptPillView: View {
    let controller: ChatScreenController
    let ghost: String
    let palette: RokBotPalette
    private var p: RokBotPalette { palette }
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        HStack(spacing: 6) {
            Button {
                RokBotHaptics.tick()
                controller.vm.acceptGhostCompletion()
            } label: {
                HStack(spacing: 6) {
                    Text(L10n.t("⇥ 补全", "⇥ Accept"))
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(p.blueAccent)
                    Text(ghost.trimmingCharacters(in: .whitespacesAndNewlines))
                        .font(.system(size: 12))
                        .foregroundStyle(p.textSecondary)
                        .lineLimit(1)
                }
                .padding(.horizontal, 11)
                .padding(.vertical, 5)
                .background(scheme == .dark ? Color(rokHex: "#1E293B") : Color(rokHex: "#EFF6FF"))
                .clipShape(Capsule())
                .overlay(Capsule().stroke(p.blueAccent.opacity(0.4), lineWidth: 1))
            }
            .buttonStyle(.plain)

            Button {
                RokBotHaptics.tick()
                controller.vm.dismissGhostCompletion()
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(p.textMuted)
                    .frame(width: 22, height: 22)
                    .background(p.bgCard)
                    .clipShape(Circle())
            }
            .buttonStyle(.plain)

            Spacer(minLength: 0)
        }
        .padding(.horizontal, 14)
    }
}

struct ChatSuggestionsStripView: View {
    let controller: ChatScreenController
    let palette: RokBotPalette
    private var p: RokBotPalette { palette }

    var body: some View {
        if controller.shouldShowSuggestionsStrip {
            let vm = controller.vm
            let ui = controller.ui
            let isTypingMode = !vm.composerText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            let chips = isTypingMode ? controller.localMatchChips : controller.emptyModeChips
            let showShimmer = !isTypingMode && ui.showSuggestionSkeletons && ui.suggestionSettings.aiEnabled && !controller.isAgentActiveRunning && !vm.entries.isEmpty

            HStack(spacing: 6) {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(chips) { chip in
                            ChatSuggestionPillView(controller: controller, chip: chip, palette: p)
                        }
                        if showShimmer {
                            ForEach([CGFloat(84), CGFloat(112), CGFloat(68)], id: \.self) { w in
                                Capsule()
                                    .fill(p.bgSurface2)
                                    .frame(width: w, height: 28)
                                    .opacity(0.65)
                            }
                        }
                    }
                    .padding(.leading, 14)
                    .padding(.trailing, 4)
                }

                Button {
                    RokBotHaptics.tick()
                    if isTypingMode {
                        ui.dismissedMatchDraft = vm.composerText
                    } else {
                        ui.suppressSuggestionsUntilRefocus = true
                        vm.dismissSuggestions()
                    }
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(p.textMuted)
                        .frame(width: 24, height: 24)
                }
                .buttonStyle(.plain)
                .padding(.trailing, 12)
            }
            .frame(height: 36)
        }
    }
}

struct ChatSuggestionPillView: View {
    let controller: ChatScreenController
    let chip: ComposerSuggestionChip
    let palette: RokBotPalette
    private var p: RokBotPalette { palette }

    var body: some View {
        let vm = controller.vm
        let ui = controller.ui
        let isPhrase = chip.kind == .phrase
        let isLocal = chip.kind == .localMatch
        let iconName: String? = switch chip.kind {
        case .phrase: "bolt"
        case .ai: "sparkles"
        case .frequent: "clock.arrow.circlepath"
        case .localMatch: nil
        }

        HStack(spacing: 5) {
            if let iconName {
                Image(systemName: iconName)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(p.textSecondary)
            }
            Text(chip.text)
                .font(.system(size: 12.5, weight: .medium))
                .foregroundStyle(p.textPrimary)
                .lineLimit(1)
        }
        .padding(.horizontal, 11)
        .frame(height: 29)
        .frame(maxWidth: 210)
        .background(p.bgCard)
        .clipShape(Capsule())
        .overlay(Capsule().stroke(p.border, lineWidth: RokBotSize.border))
        .contentShape(Capsule())
        .onTapGesture {
            RokBotHaptics.tick()
            if isLocal {
                vm.composerText = chip.text
            } else if isPhrase {
                ui.suppressSuggestionsUntilRefocus = true
                vm.composerText = chip.text
                controller.sendAndScrollToBottom()
            } else {
                ui.suppressSuggestionsUntilRefocus = true
                if let matched = vm.suggestions.first(where: { $0.text.trimmingCharacters(in: .whitespacesAndNewlines) == chip.text }) {
                    vm.tapSuggestion(matched)
                } else {
                    vm.composerText = chip.text
                }
                controller.sendAndScrollToBottom()
            }
        }
        .onLongPressGesture(minimumDuration: 0.4) {
            RokBotHaptics.lightClick()
            ui.suppressSuggestionsUntilRefocus = true
            vm.composerText = chip.text
            ui.composerFocused = true
        }
    }
}

