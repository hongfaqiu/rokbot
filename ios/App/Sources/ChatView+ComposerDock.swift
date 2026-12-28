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


// MARK: - Bottom Composer Dock & Split Subviews

struct ChatBottomDockHostView: View {
    let controller: ChatScreenController
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        let vm = controller.vm
        let ui = controller.ui
        let session = controller.session
        VStack(spacing: 0) {
            if !vm.isMultiSelectMode && (vm.isLoadingTTS || vm.audioHelper.isPlayingTTS || vm.audioHelper.isTTSPaused) {
                ReadAloudMiniBar(
                    isLoading: vm.isLoadingTTS,
                    isPlaying: vm.audioHelper.isPlayingTTS,
                    label: vm.audioHelper.ttsLabel,
                    palette: p,
                    onTogglePause: {
                        RokBotHaptics.tick()
                        vm.pauseOrResumeReadAloud()
                    },
                    onStop: {
                        RokBotHaptics.lightClick()
                        vm.stopReadAloud()
                    }
                )
                .transition(.opacity.combined(with: .offset(y: 3)))
            }

            if !vm.isMultiSelectMode && (session.shouldShowOfflineUI || session.isManualReconnecting || session.lastReconnectError != nil) {
                OfflineConnectionBanner(
                    state: session.connectionState,
                    isManualReconnecting: session.isManualReconnecting,
                    lastError: session.lastReconnectError,
                    palette: p,
                    onRetry: {
                        RokBotHaptics.lightClick()
                        session.reconnectNow()
                    },
                    onOpenDiagnostics: {
                        RokBotHaptics.lightClick()
                        session.settingsDeepLinkAnchor = "diagnostics"
                        session.isSettingsPresented = true
                    }
                )
                .transition(.opacity.combined(with: .offset(y: 3)))
            }

            if !vm.isMultiSelectMode && vm.failedOutboxCount > 0 {
                FailedSendsBanner(
                    count: vm.failedOutboxCount,
                    firstError: vm.failedOutboxItems.first?.lastError,
                    onJump: {
                        if let firstFailed = vm.visibleEntries.first(where: { $0.localSendStatus == .failed }) {
                            ui.jumpTargetId = firstFailed.id
                        }
                    },
                    onRetryAll: {
                        RokBotHaptics.tick()
                        Task { await vm.retryAllFailedEntries() }
                    },
                    onDiscardAll: {
                        RokBotHaptics.tick()
                        Task {
                            let failed = vm.entries.filter { $0.localSendStatus == .failed }
                            for f in failed { await vm.discardFailedEntry(f) }
                        }
                    }
                )
            }

            if !vm.isMultiSelectMode {
                ChatComposerBarView(controller: controller, palette: p)
                    .padding(.bottom, ui.composerFocused ? 2 : max(0, ui.bottomSafeInset > 14 ? 0 : 4))
                    .background(
                        LinearGradient(
                            gradient: Gradient(stops: [
                                .init(color: p.bgPaper.opacity(0.0), location: 0.0),
                                .init(color: p.bgPaper.opacity(scheme == .dark ? 0.58 : 0.62), location: 0.18),
                                .init(color: p.bgPaper.opacity(scheme == .dark ? 0.88 : 0.90), location: 0.46),
                                .init(color: p.bgPaper.opacity(scheme == .dark ? 0.97 : 0.98), location: 0.74),
                                .init(color: p.bgPaper, location: 1.0)
                            ]),
                            startPoint: .top,
                            endPoint: .bottom
                        )
                        .ignoresSafeArea(edges: .bottom)
                        .allowsHitTesting(false)
                    )
            } else {
                ChatMultiSelectPillView(controller: controller, palette: p, scheme: scheme)
                    .padding(.bottom, 10)
                    .transition(.opacity.combined(with: .offset(y: 6)))
            }
        }
        .background(
            GeometryReader { dockGeo in
                Color.clear.preference(key: BottomDockHeightKey.self, value: dockGeo.size.height)
            }
        )
        .onPreferenceChange(BottomDockHeightKey.self) { nextH in
            let clamped = max(56, nextH)
            if abs(clamped - ui.measuredBottomDockHeight) > 1 {
                ui.measuredBottomDockHeight = clamped
            }
        }
        .zIndex(12)
    }
}

struct ChatMultiSelectPillView: View {
    let controller: ChatScreenController
    let palette: RokBotPalette
    private var p: RokBotPalette { palette }
    let scheme: ColorScheme

    var body: some View {
        let vm = controller.vm
        let hasSel = !vm.selectedIds.isEmpty
        HStack(spacing: 6) {
            Button {
                RokBotHaptics.lightClick()
                let copied = vm.copySelectedMessagesText()
                if !copied.isEmpty {
                    UIPasteboard.general.string = copied
                    controller.session.showToast(L10n.t("已复制 \(vm.selectedIds.count) 条消息", "Copied \(vm.selectedIds.count) messages"))
                }
                vm.exitMultiSelect()
            } label: {
                Label(L10n.t("复制", "Copy"), systemImage: "doc.on.doc")
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(hasSel ? p.textPrimary : p.textMuted)
                    .padding(.horizontal, 14)
                    .frame(height: 38)
            }
            .buttonStyle(.plain)
            .disabled(!hasSel)

            Rectangle().fill(p.border).frame(width: 0.7, height: 20)

            Button {
                RokBotHaptics.lightClick()
                controller.presentations.showMultiSelectForwardSheet = true
            } label: {
                Label(L10n.t("转发", "Forward"), systemImage: "arrowshape.turn.up.right")
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(hasSel ? p.textPrimary : p.textMuted)
                    .padding(.horizontal, 14)
                    .frame(height: 38)
            }
            .buttonStyle(.plain)
            .disabled(!hasSel)

            Rectangle().fill(p.border).frame(width: 0.7, height: 20)

            Button {
                RokBotHaptics.tick()
                controller.presentations.showDeleteConfirm = true
            } label: {
                Label(L10n.t("删除", "Delete"), systemImage: "trash")
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(hasSel ? p.danger : p.textMuted)
                    .padding(.horizontal, 14)
                    .frame(height: 38)
            }
            .buttonStyle(.plain)
            .disabled(!hasSel)
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 5)
        .background(scheme == .dark ? Color(rokHex: "#1F1F1F").opacity(0.94) : Color.white.opacity(0.95), in: Capsule())
        .overlay(Capsule().stroke(p.glassStroke, lineWidth: 0.75))
        .shadow(color: Color.black.opacity(scheme == .dark ? 0.20 : 0.10), radius: 14, y: 4)
    }
}

struct ChatComposerBarView: View {
    let controller: ChatScreenController
    let palette: RokBotPalette
    private var p: RokBotPalette { palette }
    @Environment(\.botTint) private var botTint

    var body: some View {
        let ui = controller.ui
        let vm = controller.vm
        let accent = botTint.enabled ? botTint.strong : p.blueAccent
        let isDictationActive = vm.audioHelper.isRecording || vm.isTranscribingDictation

        VStack(spacing: 6) {
            ChatComposerBannersView(controller: controller, accent: accent, palette: p)

            if !ui.isEditingMessage {
                PluginSlotRenderer(
                    slot: PluginSlotLocation.chatComposerActions,
                    agentId: controller.agentId,
                    session: controller.session,
                    compact: true,
                    onInsertText: { controller.insertPluginText($0) }
                )
            }

            ZStack(alignment: .bottom) {
                ChatComposerInputPillView(controller: controller, accent: accent, isDictationActive: isDictationActive, palette: p)

                if isDictationActive {
                    DictationBarHost(
                        vm: vm,
                        isHoldMode: ui.isHoldDictating,
                        isLockedMode: ui.isDictationLocked || !ui.isHoldDictating,
                        dragTranslation: ui.dictationDragTranslation,
                        accentColor: accent,
                        onAccentColor: botTint.enabled ? botTint.onSolid : p.accentText,
                        palette: p,
                        onCancel: {
                            RokBotHaptics.tick()
                            ui.isHoldDictating = false
                            ui.isDictationLocked = false
                            ui.dictationDragTranslation = .zero
                            vm.cancelDictation()
                        },
                        onSend: {
                            RokBotHaptics.confirm()
                            ui.isHoldDictating = false
                            ui.isDictationLocked = false
                            ui.dictationDragTranslation = .zero
                            Task {
                                await vm.stopDictationAndTranscribe(autoSend: true)
                                ui.forceScrollTrigger += 1
                            }
                        }
                    )
                    .padding(.horizontal, 12)
                    .padding(.bottom, 8)
                    .allowsHitTesting(!ui.isHoldDictating)
                    .transition(.opacity.animation(.easeOut(duration: 0.16)))
                }
            }
        }
    }
}

struct ChatComposerBannersView: View {
    let controller: ChatScreenController
    let accent: Color
    let palette: RokBotPalette
    private var p: RokBotPalette { palette }

    var body: some View {
        let ui = controller.ui
        let vm = controller.vm
        VStack(spacing: 6) {
            if ui.isEditingMessage {
                let editingContent = ui.editingEntryContent ?? ""
                HStack(spacing: 8) {
                    RoundedRectangle(cornerRadius: 2)
                        .fill(accent)
                        .frame(width: 3, height: 28)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(L10n.t("正在编辑消息", "Editing message"))
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(accent)
                        Text(TranscriptNormaliser.stripMarkdownForPreview(editingContent))
                            .font(.system(size: 12.5))
                            .foregroundStyle(p.textSecondary)
                            .lineLimit(1)
                    }
                    Spacer()
                    Button {
                        ui.editingEntry = nil
                        vm.composerText = ""
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .foregroundStyle(p.textMuted)
                    }
                    .buttonStyle(.plain)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .background(p.bgSurface2)
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                .padding(.horizontal, 12)
            }

            if let q = vm.quote, !ui.isEditingMessage {
                HStack(spacing: 8) {
                    RoundedRectangle(cornerRadius: 2)
                        .fill(accent)
                        .frame(width: 3, height: 24)
                    Text(q.excerpt)
                        .font(.system(size: 13))
                        .foregroundStyle(p.textSecondary)
                        .lineLimit(1)
                    Spacer()
                    Button {
                        vm.clearQuote()
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .foregroundStyle(p.textMuted)
                    }
                    .buttonStyle(RokBotTactileButtonStyle())
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .background(p.bgSurface2)
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                .padding(.horizontal, 12)
            }

            if !vm.attachments.isEmpty && !ui.isEditingMessage {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 10) {
                        ForEach(vm.attachments) { att in
                            ZStack(alignment: .topTrailing) {
                                QueuedComposerAttachmentThumb(
                                    att: att,
                                    palette: p,
                                    onTapPreview: {
                                        RokBotHaptics.lightClick()
                                        controller.presentations.previewQueuedAttachment = att
                                    },
                                    onRetry: {
                                        RokBotHaptics.lightClick()
                                        vm.retryAttachment(id: att.id)
                                    }
                                )

                                Button {
                                    vm.removeAttachment(id: att.id)
                                } label: {
                                    Image(systemName: "xmark.circle.fill")
                                        .font(.system(size: 16))
                                        .foregroundStyle(p.textPrimary)
                                        .background(p.bgCard.clipShape(Circle()))
                                }
                                .buttonStyle(RokBotTactileButtonStyle())
                                .offset(x: 4, y: -4)
                            }
                        }
                    }
                    .padding(.horizontal, 14)
                    .padding(.top, 4)
                }
            }
        }
    }
}

struct ChatComposerInputPillView: View {
    let controller: ChatScreenController
    let accent: Color
    let isDictationActive: Bool
    let palette: RokBotPalette
    private var p: RokBotPalette { palette }

    var body: some View {
        let ui = controller.ui
        let presentations = controller.presentations
        let agent = controller.agent

        HStack(alignment: .bottom, spacing: 8) {
            if !ui.isEditingMessage {
                Menu {
                    Button {
                        RokBotHaptics.lightClick()
                        presentations.showPhotosPicker = true
                    } label: {
                        Label(L10n.t("照片或视频", "Photo or video"), systemImage: "photo.on.rectangle")
                    }

                    Button {
                        RokBotHaptics.lightClick()
                        if UIImagePickerController.isSourceTypeAvailable(.camera) {
                            presentations.showCameraPicker = true
                        } else {
                            controller.session.showToast(L10n.t("当前设备不支持相机", "Camera unavailable on this device"))
                        }
                    } label: {
                        Label(L10n.t("拍照", "Take photo"), systemImage: "camera")
                    }

                    Button {
                        RokBotHaptics.lightClick()
                        presentations.showFileImporter = true
                    } label: {
                        Label(L10n.t("选择文件", "Choose file"), systemImage: "doc")
                    }

                    if ui.pasteboardHasImages {
                        Button {
                            controller.pasteImageFromClipboard()
                        } label: {
                            Label(L10n.t("粘贴图片", "Paste image"), systemImage: "doc.on.clipboard")
                        }
                    }
                } label: {
                    Image(systemName: "plus")
                        .font(.system(size: 20, weight: .medium))
                        .foregroundStyle(p.textPrimary)
                        .frame(width: 38, height: 38)
                        .background(p.bgSurface2)
                        .clipShape(Circle())
                }
                .buttonStyle(RokBotTactileButtonStyle())
                .accessibilityLabel(L10n.t("添加附件", "Add attachment"))
            }

            ChatComposerEditorView(controller: controller, accent: accent, agent: agent, palette: p)

            ChatComposerTrailingButtonView(controller: controller, palette: p)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .frame(minHeight: 50)
        .background(p.bgCard)
        .clipShape(RoundedRectangle(cornerRadius: 25, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 25, style: .continuous).stroke(p.glassStroke, lineWidth: 0.75))
        .shadow(color: p.shadowAmbient, radius: 6, y: 2)
        .padding(.horizontal, 12)
        .padding(.bottom, 8)
        .opacity(isDictationActive ? 0 : 1)
        .allowsHitTesting(!isDictationActive || ui.isHoldDictating)
        .contextMenu {
            if ui.pasteboardHasImages {
                Button {
                    controller.pasteImageFromClipboard()
                } label: {
                    Label(L10n.t("粘贴图片", "Paste image"), systemImage: "doc.on.clipboard")
                }
            }
        }
    }
}

struct ChatComposerEditorView: View {
    let controller: ChatScreenController
    let accent: Color
    let agent: AgentSummary?
    let palette: RokBotPalette
    private var p: RokBotPalette { palette }

    var body: some View {
        let ui = controller.ui
        let vm = controller.vm
        let ghost = controller.effectiveGhostCompletion
        let placeholderText: String = {
            if ui.isEditingMessage {
                return L10n.t("编辑消息…", "Edit message…")
            } else if agent?.isGroup == true {
                return L10n.t("向 \(agent?.name ?? "群组") 发消息 · @ 提及成员", "Message \(agent?.name ?? "Group") · @ to mention")
            } else {
                return L10n.t("向 \(agent?.name ?? "Bot") 提问", "Ask \(agent?.name ?? "Bot")")
            }
        }()
        let showExpandToggle = ui.isComposerExpanded || ui.composerMeasuredHeight >= 76 || vm.composerText.filter({ $0 == "\n" }).count >= 3

        ZStack(alignment: .topTrailing) {
            ZStack(alignment: .leading) {
                if vm.composerText.isEmpty && !ui.composerHasMarkedText {
                    Text(placeholderText)
                        .font(.system(size: 17))
                        .foregroundStyle(p.textMuted.opacity(0.75))
                        .padding(.vertical, 8)
                        .padding(.leading, 1)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .allowsHitTesting(false)
                }

                MentionAwareComposerTextView(
                    text: Binding(get: { vm.composerText }, set: { vm.composerText = $0 }),
                    caretUTF16Offset: Binding(get: { ui.composerCaretOffset }, set: { ui.composerCaretOffset = $0 }),
                    hasMarkedText: Binding(get: { ui.composerHasMarkedText }, set: { ui.composerHasMarkedText = $0 }),
                    isFocused: Binding(get: { ui.composerFocused }, set: { ui.composerFocused = $0 }),
                    measuredHeight: Binding(get: { ui.composerMeasuredHeight }, set: { ui.composerMeasuredHeight = $0 }),
                    maxVisibleLines: ui.isComposerExpanded ? 10 : 4,
                    accentColor: UIColor(accent),
                    textColor: UIColor(p.textPrimary),
                    onTabAcceptGhost: {
                        guard !controller.effectiveGhostCompletion.isEmpty else { return false }
                        vm.acceptGhostCompletion()
                        return true
                    }
                )
                .frame(height: max(36, ui.composerMeasuredHeight))
                .padding(.trailing, showExpandToggle ? 26 : 0)
                .background(
                    GeometryReader { geo in
                        Color.clear
                            .onAppear { ui.composerTextFieldWidth = geo.size.width }
                            .onChange(of: geo.size.width) { _, w in ui.composerTextFieldWidth = w }
                    }
                )
                .simultaneousGesture(
                    TapGesture().onEnded {
                        if ui.composerFocused {
                            ui.suppressSuggestionsUntilRefocus = false
                            let isDraftEmpty = vm.composerText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                            if isDraftEmpty, !controller.isAgentActiveRunning, !vm.isSuggestionsDismissed, ui.suggestionSettings.enabled {
                                let needsAI = ui.suggestionSettings.aiEnabled && !vm.entries.isEmpty && !vm.hasDisplayableAISuggestions
                                if vm.suggestions.isEmpty || needsAI {
                                    Task { await vm.loadSuggestionsIfNeeded(force: false) }
                                }
                            }
                        }
                    }
                )
                .gesture(
                    DragGesture(minimumDistance: 20).onEnded { val in
                        if val.translation.width > 36, !controller.effectiveGhostCompletion.isEmpty {
                            RokBotHaptics.tick()
                            vm.acceptGhostCompletion()
                        }
                    }
                )

                if !ghost.isEmpty && controller.isComposerTextSingleLine && !ui.isEditingMessage {
                    HStack(spacing: 0) {
                        Text(vm.composerText)
                            .font(.system(size: RokBotType.inputSize))
                            .foregroundStyle(.clear)
                            .lineLimit(1)
                            .allowsHitTesting(false)
                        Text(ghost)
                            .font(.system(size: RokBotType.inputSize))
                            .foregroundStyle(p.textMuted.opacity(0.6))
                            .lineLimit(1)
                            .truncationMode(.tail)
                            .contentShape(Rectangle())
                            .onTapGesture {
                                RokBotHaptics.lightClick()
                                vm.acceptGhostCompletion()
                            }
                        Spacer(minLength: 0)
                            .allowsHitTesting(false)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .clipped()
                    .padding(.vertical, 8)
                    .padding(.trailing, showExpandToggle ? 26 : 0)
                }
            }

            if showExpandToggle {
                Button {
                    RokBotHaptics.tick()
                    withAnimation(.spring(response: 0.24, dampingFraction: 0.85)) {
                        ui.isComposerExpanded.toggle()
                    }
                } label: {
                    Image(systemName: ui.isComposerExpanded ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right")
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(p.textMuted)
                        .frame(width: 24, height: 24)
                        .background(p.bgSurface2.opacity(0.85))
                        .clipShape(Circle())
                }
                .buttonStyle(.plain)
                .padding(.top, 4)
                .accessibilityLabel(ui.isComposerExpanded ? L10n.t("收起输入框", "Collapse editor") : L10n.t("展开输入框", "Expand editor"))
            }
        }
    }
}

struct ChatComposerTrailingButtonView: View {
    let controller: ChatScreenController
    let palette: RokBotPalette
    private var p: RokBotPalette { palette }
    @Environment(\.botTint) private var botTint

    var body: some View {
        let ui = controller.ui
        let vm = controller.vm
        let session = controller.session
        let sendBg = botTint.enabled ? botTint.strong : p.accent
        let sendInk = botTint.enabled ? botTint.onSolid : p.accentText
        let trimmed = vm.composerText.trimmingCharacters(in: .whitespacesAndNewlines)
        let hasContent = !trimmed.isEmpty || !vm.attachments.isEmpty

        let mode: TrailingComposerMode = {
            if ui.isEditingMessage { return .edit(canSave: !trimmed.isEmpty) }
            if hasContent && vm.isRunning { return .sendAndStop(canSend: vm.canSend) }
            if hasContent { return .send(canSend: vm.canSend) }
            if vm.isRunning { return .stop }
            return .dictation
        }()

        HStack(spacing: 6) {
            if ui.isEditingMessage {
                Button {
                    RokBotHaptics.confirm()
                    guard let entryId = ui.editingEntryId else { return }
                    let updatedText = trimmed
                    ui.editingEntry = nil
                    vm.composerText = ""
                    Task { _ = await vm.editMessage(entryId: entryId, content: updatedText, rerun: true) }
                } label: {
                    Image(systemName: "checkmark")
                        .font(.system(size: 16, weight: .bold))
                        .foregroundStyle(sendInk)
                        .frame(width: 36, height: 36)
                        .background(trimmed.isEmpty ? p.textMuted.opacity(0.4) : sendBg)
                        .clipShape(Circle())
                }
                .buttonStyle(RokBotTactileButtonStyle())
                .disabled(trimmed.isEmpty)
                .accessibilityLabel(L10n.t("保存编辑", "Save edit"))
                .transition(.scale(scale: 0.78).combined(with: .opacity))
            } else if hasContent {
                if vm.isRunning {
                    Button {
                        RokBotHaptics.heavyClick()
                        Task { await vm.stopRun() }
                    } label: {
                        Image(systemName: "stop.fill")
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(p.textPrimary)
                            .frame(width: 36, height: 36)
                            .background(p.bgSurface2)
                            .clipShape(Circle())
                    }
                    .buttonStyle(RokBotTactileButtonStyle())
                    .accessibilityLabel(L10n.t("停止", "Stop"))
                    .transition(.scale(scale: 0.78).combined(with: .opacity))
                }

                Button {
                    RokBotHaptics.lightClick()
                    vm.dismissGhostCompletion(rememberDraft: false)
                    let text = trimmed
                    if session.isVoiceCallPresented && session.voiceCallAgentId == controller.agentId && vm.voiceCall.isReadyForTurns && vm.attachments.isEmpty && vm.quote == nil && !text.isEmpty {
                        vm.voiceCall.sendVoiceTextTurn(text)
                        vm.composerText = ""
                    } else {
                        controller.sendAndScrollToBottom()
                    }
                } label: {
                    Image(systemName: "arrow.up")
                        .font(.system(size: 16, weight: .bold))
                        .foregroundStyle(sendInk)
                        .frame(width: 36, height: 36)
                        .background(vm.canSend ? sendBg : p.textMuted.opacity(0.4))
                        .clipShape(Circle())
                }
                .buttonStyle(RokBotTactileButtonStyle())
                .disabled(!vm.canSend)
                .accessibilityLabel(vm.isRunning ? L10n.t("排队发送", "Queue message") : L10n.t("发送", "Send"))
                .transition(.scale(scale: 0.78).combined(with: .opacity))
            } else if vm.isRunning {
                Button {
                    RokBotHaptics.heavyClick()
                    Task { await vm.stopRun() }
                } label: {
                    Image(systemName: "stop.fill")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(sendInk)
                        .frame(width: 36, height: 36)
                        .background(sendBg)
                        .clipShape(Circle())
                }
                .buttonStyle(RokBotTactileButtonStyle())
                .accessibilityLabel(L10n.t("停止", "Stop"))
                .transition(.scale(scale: 0.78).combined(with: .opacity))
            } else {
                Button {
                    ui.isHoldDictating = false
                    ui.isDictationLocked = true
                    ui.dictationDragTranslation = .zero
                    controller.startDictationWithPermissionCheck()
                } label: {
                    Image(systemName: "mic")
                        .font(.system(size: 16, weight: .medium))
                        .foregroundStyle(p.textPrimary)
                        .frame(width: 36, height: 36)
                        .background(p.bgSurface2)
                        .clipShape(Circle())
                }
                .buttonStyle(RokBotTactileButtonStyle())
                .simultaneousGesture(
                    LongPressGesture(minimumDuration: 0.20)
                        .sequenced(before: DragGesture(minimumDistance: 0, coordinateSpace: .global))
                        .onChanged { value in
                            switch value {
                            case .second(true, let drag):
                                if !ui.isHoldDictating && !ui.isDictationLocked {
                                    ui.isHoldDictating = true
                                    ui.isDictationLocked = false
                                    ui.dictationDragTranslation = .zero
                                    ui.dictationCancelHapticFired = false
                                    ui.dictationLockHapticFired = false
                                    controller.startDictationWithPermissionCheck()
                                }
                                if let drag, ui.isHoldDictating {
                                    ui.dictationDragTranslation = drag.translation
                                    if drag.translation.width <= -50 {
                                        if !ui.dictationCancelHapticFired {
                                            ui.dictationCancelHapticFired = true
                                            RokBotHaptics.reject()
                                        }
                                    } else if drag.translation.width > -40 {
                                        ui.dictationCancelHapticFired = false
                                    }

                                    if drag.translation.height <= -50 && drag.translation.width > -45 && !ui.isDictationLocked {
                                        ui.isDictationLocked = true
                                        ui.isHoldDictating = false
                                        ui.dictationDragTranslation = .zero
                                        if !ui.dictationLockHapticFired {
                                            ui.dictationLockHapticFired = true
                                            RokBotHaptics.confirm()
                                        }
                                    }
                                }
                            default:
                                break
                            }
                        }
                        .onEnded { value in
                            if ui.isDictationLocked {
                                ui.isHoldDictating = false
                                ui.dictationDragTranslation = .zero
                                return
                            }
                            guard ui.isHoldDictating else { return }
                            let translation: CGSize
                            if case .second(true, let drag?) = value {
                                translation = drag.translation
                            } else {
                                translation = ui.dictationDragTranslation
                            }
                            ui.isHoldDictating = false
                            ui.dictationDragTranslation = .zero
                            if translation.width <= -50 {
                                RokBotHaptics.reject()
                                vm.cancelDictation()
                            } else {
                                RokBotHaptics.lightClick()
                                Task { await vm.stopDictationAndTranscribe(autoSend: false) }
                            }
                        }
                )
                .accessibilityLabel(L10n.t("语音输入", "Voice dictation"))
                .transition(.scale(scale: 0.78).combined(with: .opacity))
            }
        }
        .animation(.spring(response: 0.26, dampingFraction: 0.82), value: mode)
    }
}

// MARK: - Inline Docked ChatFindBar (1:1 Android ChatFindBar)

struct ChatFindBar: View {
    @Binding var query: String
    let currentIndex: Int
    let totalMatches: Int
    let isSearchingOlder: Bool
    let onStepPrevious: () -> Void
    let onStepNext: () -> Void
    let onClose: () -> Void

    @Environment(\.colorScheme) private var scheme
    @Environment(\.botTint) private var botTint
    @FocusState private var isFocused: Bool

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        let accent = botTint.enabled ? botTint.strong : p.blueAccent
        let canStep = totalMatches > 0

        HStack(spacing: 6) {
            HStack(spacing: 6) {
                Image(systemName: "magnifyingglass")
                    .font(.system(size: 14))
                    .foregroundStyle(p.textMuted)
                TextField(L10n.t("查找聊天记录…", "Find in chat…"), text: $query)
                    .font(.system(size: 14))
                    .foregroundStyle(p.textPrimary)
                    .focused($isFocused)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .submitLabel(.search)
                    .onSubmit {
                        if canStep { onStepPrevious() }
                    }

                if isSearchingOlder {
                    ProgressView().scaleEffect(0.65).tint(p.textMuted)
                }

                if !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    let ordinal = totalMatches > 0 ? currentIndex + 1 : 0
                    Text("\(ordinal)/\(totalMatches)")
                        .font(.system(size: 12, weight: .medium).monospacedDigit())
                        .foregroundStyle(totalMatches == 0 && !isSearchingOlder ? p.danger : p.textMuted)

                    Button {
                        query = ""
                    } label: {
                        Image(systemName: "xmark")
                            .font(.system(size: 9, weight: .bold))
                            .foregroundStyle(p.textSecondary)
                            .frame(width: 18, height: 18)
                            .background(p.bgSurface2)
                            .clipShape(Circle())
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 10)
            .frame(height: 36)
            .background(p.bgCard)
            .clipShape(Capsule())
            .overlay(Capsule().stroke(p.border, lineWidth: RokBotSize.border))

            Button {
                RokBotHaptics.tick()
                onStepPrevious()
            } label: {
                Image(systemName: "chevron.up")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(canStep ? p.textPrimary : p.textMuted.opacity(0.4))
                    .frame(width: 32, height: 32)
                    .background(p.bgCard)
                    .clipShape(Circle())
                    .overlay(Circle().stroke(p.border, lineWidth: RokBotSize.border))
            }
            .buttonStyle(.plain)
            .disabled(!canStep)
            .accessibilityLabel(L10n.t("上一条匹配", "Previous match"))

            Button {
                RokBotHaptics.tick()
                onStepNext()
            } label: {
                Image(systemName: "chevron.down")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(canStep ? p.textPrimary : p.textMuted.opacity(0.4))
                    .frame(width: 32, height: 32)
                    .background(p.bgCard)
                    .clipShape(Circle())
                    .overlay(Circle().stroke(p.border, lineWidth: RokBotSize.border))
            }
            .buttonStyle(.plain)
            .disabled(!canStep)
            .accessibilityLabel(L10n.t("下一条匹配", "Next match"))

            Button {
                RokBotHaptics.tick()
                isFocused = false
                onClose()
            } label: {
                Text(L10n.t("完成", "Done"))
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(accent)
                    .padding(.horizontal, 4)
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 7)
        .background(p.bgHeader)
        .overlay(alignment: .bottom) {
            Rectangle().fill(p.border).frame(height: RokBotSize.divider)
        }
        .onAppear {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.08) {
                isFocused = true
            }
        }
    }
}

