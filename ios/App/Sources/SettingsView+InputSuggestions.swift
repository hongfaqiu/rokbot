import AVFoundation
import Charts
import PhotosUI
import RokBotCore
import SwiftUI
import UIKit
import UniformTypeIdentifiers


// MARK: - Native Monochrome InputSuggestionsView (1:1 r7-android-input-suggestions.png)

struct InputSuggestionsView: View {
    let session: AppSessionViewModel

    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme

    @State private var settings: SuggestionSettings = SuggestionSettings()
    @State private var isSyncing = false
    @State private var isMutating = false
    @State private var offlineError: String? = nil
    @State private var mutationError: String? = nil

    @State private var newPhraseText = ""
    @State private var inlineEditingId: String? = nil
    @State private var editDraft = ""
    @State private var isReordering = false
    @State private var undoToast: (phrase: QuickPhrase, index: Int)? = nil
    @State private var undoDismissTask: Task<Void, Never>? = nil
    @State private var showClearHabitsConfirm = false

    private var cacheKey: String {
        let hostId = session.hostProfile?.hostId ?? "default"
        return "rokbot.suggestionSettings.cache.\(hostId)"
    }

    private var writesEnabled: Bool {
        offlineError == nil && !isMutating
    }

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        VStack(spacing: 0) {
            // Header: [ < Back | "Input Suggestions" | Refresh ]
            HStack(spacing: 12) {
                CircleIconButton(systemName: "chevron.left", accessibilityLabel: L10n.t("返回", "Back")) {
                    dismiss()
                }
                Text(L10n.t("对话与流式", "Chat & Streaming"))
                    .font(.system(size: RokBotType.headerTitleSize, weight: RokBotType.headerTitleWeight))
                    .foregroundStyle(p.textPrimary)
                Spacer()
                if isSyncing {
                    ProgressView()
                        .tint(p.textPrimary)
                        .frame(width: RokBotSize.circleButton, height: RokBotSize.circleButton)
                } else {
                    CircleIconButton(systemName: "arrow.clockwise", accessibilityLabel: L10n.t("刷新", "Refresh")) {
                        Task { await loadSettings() }
                    }
                }
            }
            .padding(.horizontal, RokBotPad.headerHorizontal)
            .padding(.vertical, RokBotPad.headerVertical)

            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    // Offline Retry Banner
                    if let offlineError {
                        HStack(spacing: 10) {
                            Image(systemName: "icloud.slash")
                                .font(.system(size: 18))
                                .foregroundStyle(p.danger)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(L10n.t("无法连接 Host（显示缓存）", "Host unreachable (cached)"))
                                    .font(.system(size: 13.5, weight: .semibold))
                                    .foregroundStyle(p.textPrimary)
                                Text(offlineError)
                                    .font(.system(size: 12))
                                    .foregroundStyle(p.textSecondary)
                                    .lineLimit(2)
                            }
                            Spacer()
                            Button {
                                Task { await loadSettings() }
                            } label: {
                                Text(L10n.t("重试", "Retry"))
                                    .font(.system(size: 12.5, weight: .semibold))
                                    .foregroundStyle(p.accentText)
                                    .padding(.horizontal, 14)
                                    .padding(.vertical, 7)
                                    .background(p.accent)
                                    .clipShape(Capsule())
                            }
                            .buttonStyle(.plain)
                            .disabled(isSyncing)
                        }
                        .padding(14)
                        .background(p.danger.opacity(scheme == .dark ? 0.16 : 0.08))
                        .clipShape(RoundedRectangle(cornerRadius: RokBotRadius.card, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: RokBotRadius.card, style: .continuous)
                                .stroke(p.danger.opacity(0.35), lineWidth: 1)
                        )
                    }

                    if let mutationError {
                        HStack(spacing: 8) {
                            Image(systemName: "exclamationmark.triangle.fill")
                                .foregroundStyle(p.danger)
                            Text(mutationError)
                                .font(.system(size: 13))
                                .foregroundStyle(p.textPrimary)
                            Spacer()
                            Button { self.mutationError = nil } label: {
                                Image(systemName: "xmark")
                                    .font(.system(size: 12, weight: .bold))
                                    .foregroundStyle(p.textSecondary)
                            }
                            .buttonStyle(.plain)
                        }
                        .padding(12)
                        .background(p.danger.opacity(scheme == .dark ? 0.16 : 0.08))
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }

                    // Section 0: Chat Replies (Streaming)
                    sectionTitle(L10n.t("对话回复", "Chat Replies"), palette: p)
                    RokBotCardGroup {
                        HStack(spacing: 12) {
                            Image(systemName: "text.word.spacing")
                                .font(.system(size: 16))
                                .foregroundStyle(p.textPrimary)
                                .frame(width: 22)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(L10n.t("流式回答", "Streaming replies"))
                                    .font(.system(size: RokBotType.navRowSize))
                                    .foregroundStyle(p.textPrimary)
                                Text(L10n.t("开启后边生成边显示，关闭则完成后一次性展示（默认关闭）", "Stream replies live as they generate (default off)"))
                                    .font(.system(size: 13))
                                    .foregroundStyle(p.textSecondary)
                            }
                            Spacer()
                            Toggle("", isOn: Binding(
                                get: { session.streamingReplies },
                                set: { enabled in session.setStreamingReplies(enabled) }
                            ))
                            .labelsHidden()
                            .toggleStyle(RokBotMonochromeToggleStyle())
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 12)
                    }

                    // Section 1: Switches (1:1 r7-android-input-suggestions.png)
                    sectionTitle(L10n.t("开关", "Switches"), palette: p)
                    RokBotCardGroup {
                        suggestionToggleRow(
                            title: L10n.t("输入建议", "Input Suggestions"),
                            subtitle: L10n.t("输入框聚焦时显示常用语与快捷建议，点击直接发送", "Show quick phrases and smart replies on focus; tap to send"),
                            isOn: Binding(
                                get: { settings.enabled },
                                set: { next in
                                    var optimistic = settings
                                    optimistic.enabled = next
                                    Task { await mutateSettings(optimistic: optimistic) { try await session.http.updateSuggestionSettings(enabled: next) } }
                                }
                            ),
                            enabled: writesEnabled,
                            dimmed: false,
                            palette: p
                        )
                        RokBotDivider()
                        suggestionToggleRow(
                            title: L10n.t("AI 生成建议", "AI-Generated Suggestions"),
                            subtitle: L10n.t("根据当前对话上下文由模型自动生成回复建议", "Generate contextual replies from conversation history"),
                            isOn: Binding(
                                get: { settings.aiEnabled },
                                set: { next in
                                    var optimistic = settings
                                    optimistic.aiEnabled = next
                                    Task { await mutateSettings(optimistic: optimistic) { try await session.http.updateSuggestionSettings(aiEnabled: next) } }
                                }
                            ),
                            enabled: writesEnabled && settings.enabled,
                            dimmed: !settings.enabled,
                            palette: p
                        )
                        RokBotDivider()
                        suggestionToggleRow(
                            title: L10n.t("输入补全", "Inline Completion"),
                            subtitle: L10n.t("输入时以灰色文字预测后续内容，点按补全即可采用", "Predict the rest of your message in gray while typing; tap to accept"),
                            isOn: Binding(
                                get: { settings.completionEnabled },
                                set: { next in
                                    var optimistic = settings
                                    optimistic.completionEnabled = next
                                    Task { await mutateSettings(optimistic: optimistic) { try await session.http.updateSuggestionSettings(completionEnabled: next) } }
                                }
                            ),
                            enabled: writesEnabled,
                            dimmed: false,
                            palette: p
                        )
                    }

                    // Section 2: Personalization (BOTH gated on master settings.enabled!)
                    sectionTitle(L10n.t("个性化", "Personalization"), palette: p)
                    RokBotCardGroup {
                        suggestionToggleRow(
                            title: L10n.t("根据习惯学习", "Learn From My Habits"),
                            subtitle: L10n.t("参考你常发的话和点选记录，让建议更像你会说的话；仅保存在你的 Host 上", "Use the messages you often send and the suggestions you pick; stored only on your Host"),
                            isOn: Binding(
                                get: { settings.learningEnabled },
                                set: { next in
                                    var optimistic = settings
                                    optimistic.learningEnabled = next
                                    Task { await mutateSettings(optimistic: optimistic) { try await session.http.updateSuggestionSettings(learningEnabled: next) } }
                                }
                            ),
                            enabled: writesEnabled && settings.enabled,
                            dimmed: !settings.enabled,
                            palette: p
                        )
                        RokBotDivider()
                        suggestionToggleRow(
                            title: L10n.t("本地补全", "Local Completion"),
                            subtitle: L10n.t("输入时匹配常用语和你常发的话，点按填入输入框", "While typing, match quick phrases and your frequent messages; tap to fill the input"),
                            isOn: Binding(
                                get: { settings.localCompletionEnabled },
                                set: { next in
                                    var optimistic = settings
                                    optimistic.localCompletionEnabled = next
                                    Task { await mutateSettings(optimistic: optimistic) { try await session.http.updateSuggestionSettings(localCompletionEnabled: next) } }
                                }
                            ),
                            enabled: writesEnabled && settings.enabled,
                            dimmed: !settings.enabled,
                            palette: p
                        )
                    }

                    // Clear Learned Habits pill button
                    Button {
                        RokBotHaptics.lightClick()
                        showClearHabitsConfirm = true
                    } label: {
                        Text(L10n.t("清空学习记录", "Clear Learned Habits"))
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(writesEnabled ? p.textPrimary : p.textMuted)
                            .padding(.horizontal, 18)
                            .frame(height: 42)
                            .background(p.bgCard)
                            .clipShape(Capsule())
                            .overlay(Capsule().stroke(p.border, lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                    .disabled(!writesEnabled)

                    // Section 3: Quick Phrases (1:1 r7-android-input-suggestions.png)
                    sectionTitle(L10n.t("自定义常用语", "Quick Phrases"), palette: p)
                    Text(L10n.t(
                        "常用语显示在 AI 建议之前，在所有设备间同步。空会话仅显示常用语。",
                        "Shown before AI suggestions and synced across devices. Empty chats only show quick phrases."
                    ))
                    .font(.system(size: 13))
                    .foregroundStyle(p.textSecondary)
                    .padding(.horizontal, 4)

                    // Add Quick Phrase input + Add pill button
                    HStack(spacing: 8) {
                        TextField(
                            L10n.t("输入常用语，例如：继续、总结一下", "Add a quick phrase, e.g. Continue"),
                            text: Binding(
                                get: { newPhraseText },
                                set: { newPhraseText = String($0.prefix(maxQuickPhraseLength)) }
                            )
                        )
                        .font(.system(size: 15))
                        .foregroundStyle(p.textPrimary)
                        .disabled(!writesEnabled)
                        .submitLabel(.done)
                        .onSubmit { Task { await addQuickPhrase() } }
                        .padding(.horizontal, 14)
                        .frame(height: 48)
                        .background(p.bgCard)
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 16, style: .continuous)
                                .stroke(p.border, lineWidth: 1)
                        )

                        let canAdd = writesEnabled && !newPhraseText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                        Button {
                            Task { await addQuickPhrase() }
                        } label: {
                            Text(L10n.t("添加", "Add"))
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundStyle(canAdd ? p.accentText : p.textMuted)
                                .padding(.horizontal, 18)
                                .frame(height: 48)
                                .background(canAdd ? p.accent : p.border)
                                .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)
                        .disabled(!canAdd)
                    }

                    // Quick Phrases Card List (Blue ⚡ bolt icon + inline edit + .onMove drag-to-reorder + swipe-to-delete with Undo)
                    HStack {
                        Text(L10n.t("长按或点击排序拖拽调整顺序，左滑可删除", "Drag to reorder or swipe left to delete"))
                            .font(.system(size: 12))
                            .foregroundStyle(p.textMuted)
                        Spacer()
                        if settings.quickPhrases.count > 1 {
                            Button {
                                RokBotHaptics.tick()
                                withAnimation(.easeInOut(duration: 0.18)) {
                                    isReordering.toggle()
                                }
                            } label: {
                                Text(isReordering ? L10n.t("完成排序", "Done") : L10n.t("拖拽排序", "Reorder"))
                                    .font(.system(size: 12.5, weight: .semibold))
                                    .foregroundStyle(p.textPrimary)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(.horizontal, 4)

                    if settings.quickPhrases.isEmpty {
                        RokBotCardGroup {
                            Text(L10n.t("暂未添加常用语", "No quick phrases yet"))
                                .font(.system(size: 13.5))
                                .foregroundStyle(p.textMuted)
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 22)
                        }
                    } else {
                        List {
                            ForEach(settings.quickPhrases) { phrase in
                                let isInlineEditing = inlineEditingId == phrase.id
                                HStack(spacing: 8) {
                                    Image(systemName: "bolt.fill")
                                        .font(.system(size: 14))
                                        .foregroundStyle(p.textPrimary)
                                        .frame(width: 20)

                                    if isInlineEditing {
                                        TextField(
                                            L10n.t("常用语内容", "Quick phrase"),
                                            text: Binding(
                                                get: { editDraft },
                                                set: { editDraft = String($0.prefix(maxQuickPhraseLength)) }
                                            )
                                        )
                                        .font(.system(size: 14.5))
                                        .foregroundStyle(p.textPrimary)
                                        .submitLabel(.done)
                                        .onSubmit {
                                            Task { await saveEditedPhrase(phrase) }
                                        }

                                        Button {
                                            Task { await saveEditedPhrase(phrase) }
                                        } label: {
                                            Image(systemName: "checkmark.circle.fill")
                                                .font(.system(size: 20))
                                                .foregroundStyle(p.success)
                                        }
                                        .buttonStyle(.plain)
                                        .disabled(isMutating || editDraft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)

                                        Button {
                                            RokBotHaptics.tick()
                                            inlineEditingId = nil
                                            editDraft = ""
                                        } label: {
                                            Image(systemName: "xmark.circle.fill")
                                                .font(.system(size: 20))
                                                .foregroundStyle(p.textMuted)
                                        }
                                        .buttonStyle(.plain)
                                    } else {
                                        Text(phrase.text)
                                            .font(.system(size: 14.5))
                                            .foregroundStyle(p.textPrimary)
                                            .lineLimit(2)
                                            .frame(maxWidth: .infinity, alignment: .leading)
                                            .contentShape(Rectangle())
                                            .onTapGesture {
                                                guard writesEnabled else { return }
                                                RokBotHaptics.lightClick()
                                                editDraft = phrase.text
                                                inlineEditingId = phrase.id
                                            }

                                        Button {
                                            RokBotHaptics.lightClick()
                                            editDraft = phrase.text
                                            inlineEditingId = phrase.id
                                        } label: {
                                            Image(systemName: "pencil")
                                                .font(.system(size: 14, weight: .medium))
                                                .foregroundStyle(p.textPrimary.opacity(writesEnabled ? 1.0 : 0.35))
                                                .frame(width: 34, height: 38)
                                        }
                                        .buttonStyle(.plain)
                                        .disabled(!writesEnabled)
                                        .accessibilityLabel(L10n.t("编辑", "Edit"))
                                    }
                                }
                                .listRowBackground(p.bgCard)
                                .listRowSeparatorTint(p.border)
                                .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                                    Button(role: .destructive) {
                                        Task { await deletePhraseWithUndo(phrase) }
                                    } label: {
                                        Label(L10n.t("删除", "Delete"), systemImage: "trash")
                                    }
                                    .disabled(!writesEnabled)
                                }
                            }
                            .onMove { source, destination in
                                Task { await movePhrases(from: source, to: destination) }
                            }
                        }
                        .listStyle(.plain)
                        .scrollContentBackground(.hidden)
                        .scrollDisabled(true)
                        .environment(\.editMode, .constant(isReordering ? .active : .inactive))
                        .frame(height: CGFloat(max(1, settings.quickPhrases.count)) * 56.0)
                        .background(p.bgCard)
                        .clipShape(RoundedRectangle(cornerRadius: RokBotRadius.card, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: RokBotRadius.card, style: .continuous)
                                .stroke(p.border, lineWidth: RokBotSize.border)
                        )
                    }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, undoToast != nil ? 84 : 32)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .overlay(alignment: .bottom) {
            if let undo = undoToast {
                HStack(spacing: 12) {
                    Text(L10n.t("已删除「\(undo.phrase.text)」", "Deleted \"\(undo.phrase.text)\""))
                        .font(.system(size: 13.5, weight: .medium))
                        .foregroundStyle(p.accentText)
                        .lineLimit(1)
                    Spacer()
                    Button {
                        Task { await restoreDeletedPhrase(undo) }
                    } label: {
                        Text(L10n.t("撤销", "Undo"))
                            .font(.system(size: 13.5, weight: .bold))
                            .foregroundStyle(p.textPrimary)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 5)
                            .background(p.bgCard)
                            .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 11)
                .background(p.accent)
                .clipShape(Capsule())
                .shadow(color: p.shadowAmbient, radius: 10, y: 4)
                .padding(.horizontal, 16)
                .padding(.bottom, 16)
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(.easeInOut(duration: 0.2), value: undoToast?.phrase.id)
        .background(p.bgPaper.ignoresSafeArea())
        .navigationBarBackButtonHidden(true)
        .enableInteractivePopGesture()
        .onAppear { loadCachedSettings() }
        .task { await loadSettings() }
        .alert(L10n.t("清空学习记录？", "Clear Learned Habits?"), isPresented: $showClearHabitsConfirm) {
            Button(L10n.t("清空", "Clear"), role: .destructive) {
                Task { await clearHabits() }
            }
            Button(L10n.t("取消", "Cancel"), role: .cancel) {}
        } message: {
            Text(L10n.t(
                "将删除 Host 上为每个 Bot 学到的常用说法和点选记录，常用语不受影响。",
                "Deletes the habits and pick history learned for every Bot on your Host. Quick phrases are kept."
            ))
        }
    }

    private func sectionTitle(_ title: String, palette p: RokBotPalette) -> some View {
        Text(title)
            .font(.system(size: RokBotType.sectionLabelSize, weight: RokBotType.sectionLabelWeight))
            .foregroundStyle(p.textSecondary)
            .padding(.leading, 6)
            .padding(.top, 2)
    }

    private func suggestionToggleRow(
        title: String,
        subtitle: String,
        isOn: Binding<Bool>,
        enabled: Bool,
        dimmed: Bool,
        palette p: RokBotPalette
    ) -> some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Text(title)
                    .font(.system(size: RokBotType.navRowSize))
                    .foregroundStyle(p.textPrimary)
                Text(subtitle)
                    .font(.system(size: 13))
                    .foregroundStyle(p.textSecondary)
            }
            .opacity(dimmed ? 0.45 : 1.0)
            Spacer()
            Toggle("", isOn: isOn)
                .labelsHidden()
                .toggleStyle(RokBotMonochromeToggleStyle())
                .disabled(!enabled)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
    }

    private func loadCachedSettings() {
        guard let data = UserDefaults.standard.data(forKey: cacheKey),
              let decoded = try? JSONDecoder().decode(SuggestionSettings.self, from: data) else {
            return
        }
        settings = decoded
    }

    private func persistCachedSettings(_ value: SuggestionSettings) {
        if let data = try? JSONEncoder().encode(value) {
            UserDefaults.standard.set(data, forKey: cacheKey)
        }
    }

    private func loadSettings() async {
        guard !isSyncing else { return }
        isSyncing = true
        defer { isSyncing = false }
        do {
            let fresh = try await session.http.fetchSuggestionSettings()
            settings = fresh
            persistCachedSettings(fresh)
            offlineError = nil
        } catch {
            offlineError = error.localizedDescription
        }
    }

    private func mutateSettings(
        optimistic: SuggestionSettings,
        call: () async throws -> SuggestionSettings
    ) async {
        let previous = settings
        settings = optimistic
        isMutating = true
        mutationError = nil
        defer { isMutating = false }
        do {
            let updated = try await call()
            settings = updated
            persistCachedSettings(updated)
            offlineError = nil
        } catch {
            settings = previous
            RokBotHaptics.reject()
            let msg = L10n.t("保存失败：\(error.localizedDescription)", "Save failed: \(error.localizedDescription)")
            mutationError = msg
            session.showToast(msg)
        }
    }

    private func normalizePhraseInput(_ raw: String) -> String {
        let collapsed = raw.components(separatedBy: .whitespacesAndNewlines).filter { !$0.isEmpty }.joined(separator: " ")
        return String(collapsed.prefix(maxQuickPhraseLength))
    }

    private func addQuickPhrase() async {
        let cleaned = normalizePhraseInput(newPhraseText)
        guard !cleaned.isEmpty, writesEnabled else { return }
        isMutating = true
        mutationError = nil
        defer { isMutating = false }
        do {
            let res = try await session.http.addQuickPhraseResponse(text: cleaned)
            RokBotHaptics.confirm()
            newPhraseText = ""
            settings.quickPhrases = res.quickPhrases
            settings.updatedAt = res.updatedAt
            persistCachedSettings(settings)
        } catch {
            RokBotHaptics.reject()
            let msg = L10n.t("添加失败：\(error.localizedDescription)", "Add failed: \(error.localizedDescription)")
            mutationError = msg
            session.showToast(msg)
        }
    }

    private func saveEditedPhrase(_ phrase: QuickPhrase) async {
        let cleaned = normalizePhraseInput(editDraft)
        guard !cleaned.isEmpty else { return }
        if cleaned == phrase.text {
            inlineEditingId = nil
            editDraft = ""
            return
        }
        isMutating = true
        mutationError = nil
        defer { isMutating = false }
        do {
            let res = try await session.http.updateQuickPhrase(id: phrase.id, text: cleaned)
            RokBotHaptics.confirm()
            inlineEditingId = nil
            editDraft = ""
            settings.quickPhrases = res.quickPhrases
            settings.updatedAt = res.updatedAt
            persistCachedSettings(settings)
        } catch {
            RokBotHaptics.reject()
            let msg = L10n.t("更新失败：\(error.localizedDescription)", "Update failed: \(error.localizedDescription)")
            mutationError = msg
            session.showToast(msg)
        }
    }

    private func movePhrases(from source: IndexSet, to destination: Int) async {
        guard writesEnabled else { return }
        let previous = settings
        var reordered = settings.quickPhrases
        reordered.move(fromOffsets: source, toOffset: destination)
        settings.quickPhrases = reordered
        isMutating = true
        mutationError = nil
        RokBotHaptics.tick()
        defer { isMutating = false }
        do {
            let res = try await session.http.reorderQuickPhrases(ids: reordered.map(\.id))
            if !res.quickPhrases.isEmpty {
                settings.quickPhrases = res.quickPhrases
            }
            settings.updatedAt = res.updatedAt
            persistCachedSettings(settings)
        } catch {
            settings = previous
            RokBotHaptics.reject()
            let msg = L10n.t("排序失败：\(error.localizedDescription)", "Reorder failed: \(error.localizedDescription)")
            mutationError = msg
            session.showToast(msg)
        }
    }

    private func deletePhraseWithUndo(_ phrase: QuickPhrase) async {
        guard writesEnabled,
              let idx = settings.quickPhrases.firstIndex(where: { $0.id == phrase.id }) else { return }
        let previous = settings
        settings.quickPhrases.remove(at: idx)
        if inlineEditingId == phrase.id {
            inlineEditingId = nil
            editDraft = ""
        }
        isMutating = true
        mutationError = nil
        defer { isMutating = false }
        do {
            let res = try await session.http.deleteQuickPhraseResponse(id: phrase.id)
            RokBotHaptics.confirm()
            if !res.quickPhrases.isEmpty || previous.quickPhrases.count <= 1 {
                settings.quickPhrases = res.quickPhrases
            }
            settings.updatedAt = res.updatedAt
            persistCachedSettings(settings)

            undoDismissTask?.cancel()
            undoToast = (phrase, idx)
            undoDismissTask = Task {
                try? await Task.sleep(for: .seconds(4))
                if !Task.isCancelled {
                    undoToast = nil
                }
            }
        } catch {
            settings = previous
            RokBotHaptics.reject()
            let msg = L10n.t("删除失败：\(error.localizedDescription)", "Delete failed: \(error.localizedDescription)")
            mutationError = msg
            session.showToast(msg)
        }
    }

    private func restoreDeletedPhrase(_ undo: (phrase: QuickPhrase, index: Int)) async {
        undoDismissTask?.cancel()
        undoToast = nil
        isMutating = true
        mutationError = nil
        defer { isMutating = false }
        do {
            let res = try await session.http.addQuickPhraseResponse(text: undo.phrase.text)
            var current = res.quickPhrases
            if let added = current.last, undo.index < current.count - 1 {
                current.removeLast()
                current.insert(added, at: max(0, min(undo.index, current.count)))
                let reordered = try await session.http.reorderQuickPhrases(ids: current.map(\.id))
                settings.quickPhrases = reordered.quickPhrases.isEmpty ? current : reordered.quickPhrases
                settings.updatedAt = reordered.updatedAt
            } else {
                settings.quickPhrases = current
                settings.updatedAt = res.updatedAt
            }
            persistCachedSettings(settings)
            RokBotHaptics.confirm()
        } catch {
            RokBotHaptics.reject()
            session.showToast(error.localizedDescription)
        }
    }

    private func clearHabits() async {
        isMutating = true
        mutationError = nil
        defer { isMutating = false }
        do {
            try await session.http.clearSuggestionHabits()
            RokBotHaptics.confirm()
            session.showToast(L10n.t("已清空学习记录", "Learned habits cleared"))
        } catch {
            RokBotHaptics.reject()
            let msg = L10n.t("清空失败：\(error.localizedDescription)", "Clear failed: \(error.localizedDescription)")
            mutationError = msg
            session.showToast(msg)
        }
    }
}

