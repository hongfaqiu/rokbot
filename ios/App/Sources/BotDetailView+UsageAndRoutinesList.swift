import PhotosUI
import RokBotCore
import SwiftUI
import UIKit
import UniformTypeIdentifiers


// MARK: - Usage, Task Progress & Proactive Detail Sheets

struct BotUsageSheet: View {
    let session: AppSessionViewModel
    var agentId: String? = nil
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        UsageReportView(
            session: session,
            initialAgentId: agentId,
            onDismiss: { dismiss() }
        )
    }
}

struct BotTaskProgressSheet: View {
    let agent: AgentSummary
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if let prog = agent.activeProgress {
                        RokBotCardGroup {
                            VStack(alignment: .leading, spacing: 8) {
                                HStack {
                                    Text(prog.cardTitle)
                                        .font(.system(size: 17, weight: .semibold))
                                        .foregroundStyle(p.textPrimary)
                                    Spacer()
                                    if let phase = prog.phase, !phase.isEmpty {
                                        Text(phase.uppercased())
                                            .font(.system(size: 11, weight: .bold))
                                            .foregroundStyle(p.textPrimary)
                                            .padding(.horizontal, 8)
                                            .padding(.vertical, 3)
                                            .background(p.bgSurface2)
                                            .clipShape(Capsule())
                                    } else if prog.total > 0 {
                                        Text("\(prog.done)/\(prog.total)")
                                            .font(.system(size: 11, weight: .bold, design: .monospaced))
                                            .foregroundStyle(p.textPrimary)
                                            .padding(.horizontal, 8)
                                            .padding(.vertical, 3)
                                            .background(p.bgSurface2)
                                            .clipShape(Capsule())
                                    }
                                }
                                if let summary = prog.summary, !summary.isEmpty {
                                    Text(summary)
                                        .font(.system(size: 14))
                                        .foregroundStyle(p.textSecondary)
                                }
                                if prog.lane != nil || prog.workerModel != nil || prog.touchedFilesCount > 0 || prog.lastVerificationPassed != nil {
                                    HStack(spacing: 8) {
                                        if let lane = prog.lane {
                                            Text(lane == "worker" ? L10n.t("后台子线程 · 主聊可用", "Background · Chat ready") : (lane == "hybrid" ? L10n.t("主聊 + 后台", "Main + Bg") : L10n.t("主聊", "Main")))
                                                .font(.system(size: 11, weight: .medium))
                                                .foregroundStyle(p.accent)
                                        }
                                        if let model = prog.workerModel, !model.isEmpty {
                                            Text(model)
                                                .font(.system(size: 11, design: .monospaced))
                                                .foregroundStyle(p.textSecondary)
                                        }
                                        if prog.touchedFilesCount > 0 {
                                            Text(L10n.t("\(prog.touchedFilesCount) 个文件", "\(prog.touchedFilesCount) files"))
                                                .font(.system(size: 11))
                                                .foregroundStyle(p.textSecondary)
                                        }
                                        if let passed = prog.lastVerificationPassed {
                                            Text(passed ? L10n.t("验证通过", "Verified") : L10n.t("验证失败", "Check failed"))
                                                .font(.system(size: 11, weight: .medium))
                                                .foregroundStyle(passed ? p.success : p.danger)
                                        }
                                    }
                                }
                            }
                            .padding(16)
                        }

                        if !prog.steps.isEmpty {
                            RokBotCardGroup {
                                ForEach(Array(prog.steps.enumerated()), id: \.element.id) { idx, step in
                                    if idx > 0 { RokBotDivider() }
                                    HStack(spacing: 12) {
                                        Image(systemName: stepIcon(step.status))
                                            .foregroundStyle(stepColor(step.status, palette: p))
                                        Text(step.title)
                                            .font(.system(size: 15))
                                            .foregroundStyle(p.textPrimary)
                                        Spacer()
                                    }
                                    .padding(.horizontal, 16)
                                    .padding(.vertical, 12)
                                }
                            }
                        }
                    } else {
                        ContentUnavailableView(
                            L10n.t("暂无进行中的任务", "No active tasks"),
                            systemImage: "checklist",
                            description: Text(L10n.t("当 Bot 执行多步任务或后台工作时，进度将显示在这里。", "Progress will appear here while this Bot runs multi-step or background tasks."))
                        )
                        .padding(.top, 40)
                    }
                }
                .padding(16)
            }
            .background(p.bgSidebar.ignoresSafeArea())
            .navigationTitle(L10n.t("任务进度", "Task Progress"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(L10n.t("关闭", "Close")) { dismiss() } }
            }
        }
    }

    private func stepIcon(_ status: String) -> String {
        switch status.lowercased() {
        case "done", "completed": return "checkmark.circle.fill"
        case "in_progress", "running": return "arrow.triangle.2.circlepath.circle.fill"
        case "failed", "error": return "xmark.circle.fill"
        default: return "circle"
        }
    }

    private func stepColor(_ status: String, palette p: RokBotPalette) -> Color {
        switch status.lowercased() {
        case "done", "completed": return p.success
        case "in_progress", "running": return p.textPrimary
        case "failed", "error": return p.danger
        default: return p.textMuted
        }
    }
}

struct BotProactiveSettingsSheet: View {
    let agentId: String
    let session: AppSessionViewModel
    @Environment(\.dismiss) private var dismiss
    @State private var enabled = false
    @State private var isSaving = false
    @State private var errorMessage: String?

    var body: some View {
        NavigationStack {
            Form {
                if let errorMessage {
                    Text(errorMessage).foregroundStyle(.red).font(.caption)
                }
                Toggle(L10n.t("启用主动互动", "Enable proactive interaction"), isOn: Binding(
                    get: { enabled },
                    set: { next in
                        let prev = enabled
                        enabled = next
                        isSaving = true
                        errorMessage = nil
                        Task {
                            do {
                                _ = try await session.http.sendJSON(
                                    "PUT",
                                    path: "/local/proactive/settings",
                                    body: .object(["enabled": .bool(next), "agentId": .string(agentId)])
                                )
                                RokBotHaptics.confirm()
                            } catch {
                                enabled = prev
                                RokBotHaptics.reject()
                                errorMessage = error.localizedDescription
                            }
                            isSaving = false
                        }
                    }
                ))
                .toggleStyle(RokBotMonochromeToggleStyle())
                .disabled(isSaving)
            }
            .navigationTitle(L10n.t("主动互动", "Proactive Interaction"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(L10n.t("关闭", "Close")) { dismiss() } }
            }
            .task {
                if let res = try? await session.http.getJSON("/local/proactive/settings") {
                    enabled = res["enabled"]?.bool ?? false
                }
            }
        }
    }
}

// MARK: - Instructions, Routines (with Cron Presets), Skills, Library, Model, Members Sheets

struct EditInstructionsSheet: View {
    let agent: AgentSummary
    let onSave: (String) async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var text: String

    init(agent: AgentSummary, onSave: @escaping (String) async -> Void) {
        self.agent = agent
        self.onSave = onSave
        _text = State(initialValue: agent.description)
    }

    var body: some View {
        NavigationStack {
            TextEditor(text: $text)
                .padding(12)
                .navigationTitle(L10n.t("指令", "Instructions"))
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button(L10n.t("取消", "Cancel")) { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) {
                        Button(L10n.t("保存", "Save")) {
                            Task { await onSave(text); dismiss() }
                        }
                    }
                }
        }
    }
}

func routineTriggerType(for item: JSONValue) -> String {
    let raw = (item["triggerType"]?.text ?? item["schedule"]?["kind"]?.text ?? "").lowercased()
    if raw == "webhook" || raw == "event" || raw == "manual" || raw == "cron" { return raw }
    let cron = item["cron"]?.text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    if raw.isEmpty && cron.isEmpty && (item["webhook"] != nil && item["webhook"]?.isNull == false) {
        return "webhook"
    }
    return "cron"
}

struct RoutinesSheet: View {
    @Bindable var vm: BotDetailViewModel
    let session: AppSessionViewModel
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme
    @State private var showEditor = false
    @State private var editingItem: JSONValue?
    @State private var navPath: [String] = []

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        NavigationStack(path: $navPath) {
            List {
                if vm.automations.isEmpty {
                    ContentUnavailableView(L10n.t("暂无例行任务", "No routines"), systemImage: "clock")
                } else {
                    ForEach(Array(vm.automations.enumerated()), id: \.offset) { _, item in
                        let id = item["id"]?.text ?? ""
                        let name = item["name"]?.text ?? "Routine"
                        let cron = item["cron"]?.text ?? ""
                        let triggerType = routineTriggerType(for: item)
                        let enabled = item["enabled"]?.bool ?? true
                        HStack(spacing: 12) {
                            NavigationLink(value: id) {
                                VStack(alignment: .leading, spacing: 4) {
                                    HStack(spacing: 6) {
                                        Text(name)
                                            .font(.headline)
                                            .foregroundStyle(p.textPrimary)
                                        Text(enabled ? L10n.t("启用", "Active") : L10n.t("已暂停", "Paused"))
                                            .font(.system(size: 10.5, weight: .semibold))
                                            .foregroundStyle(enabled ? p.success : p.textMuted)
                                            .padding(.horizontal, 7)
                                            .padding(.vertical, 2)
                                            .background((enabled ? p.success : p.textMuted).opacity(0.14))
                                            .clipShape(Capsule())
                                    }
                                    HStack(spacing: 5) {
                                        Image(systemName: routineTriggerIconName(for: triggerType))
                                            .font(.system(size: 11.5))
                                            .foregroundStyle(p.textSecondary)
                                        Text(
                                            RoutineScheduleFormatter.describeTrigger(
                                                triggerType: triggerType,
                                                cron: cron,
                                                triggerDescription: item["triggerDescription"]?.text,
                                                isChinese: L10n.isChinese
                                            )
                                        )
                                        .font(.caption)
                                        .foregroundStyle(p.textSecondary)
                                        if triggerType == "cron",
                                           enabled,
                                           let nextMs = routineNextRunAtMs(for: item),
                                           let nextText = RoutineScheduleFormatter.formatNextRun(
                                               nextRunAtMs: nextMs,
                                               isChinese: L10n.isChinese,
                                               timeZoneId: routineTimeZoneId(for: item)
                                           ) {
                                            Text("· \(L10n.t("下次", "Next")) \(nextText)")
                                                .font(.caption)
                                                .foregroundStyle(p.textMuted)
                                        }
                                    }
                                }
                            }

                            if vm.isTogglingAutomation(id) {
                                ProgressView().scaleEffect(0.75)
                            }
                            Toggle("", isOn: Binding(get: { enabled }, set: { val in
                                Task { await vm.toggleAutomation(id: id, enabled: val) }
                            }))
                            .labelsHidden()
                            .toggleStyle(RokBotMonochromeToggleStyle())
                        }
                        .swipeActions {
                            Button(L10n.t("删除", "Delete"), role: .destructive) {
                                Task { await vm.deleteAutomation(id: id) }
                            }
                        }
                    }
                }
            }
            .navigationTitle(L10n.t("例行任务", "Routines"))
            .navigationBarTitleDisplayMode(.inline)
            .navigationDestination(for: String.self) { routineId in
                RoutineDetailView(vm: vm, session: session, routineId: routineId)
                    .enableInteractivePopGesture()
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(L10n.t("关闭", "Close")) { dismiss() } }
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        editingItem = nil
                        showEditor = true
                    } label: {
                        Image(systemName: "plus")
                    }
                }
            }
            .sheet(isPresented: $showEditor) {
                RoutineEditorSheet(vm: vm, existing: editingItem) { created in
                    if let newId = created["id"]?.text, !newId.isEmpty {
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
                            navPath.append(newId)
                        }
                    }
                }
            }
        }
    }
}

struct RoutineDetailView: View {
    @Bindable var vm: BotDetailViewModel
    let session: AppSessionViewModel
    let routineId: String

    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme

    @State private var credential: JSONValue? = nil
    @State private var isLoadingCred: Bool = false
    @State private var credError: String? = nil
    @State private var revealSecret: Bool = false
    @State private var revealHeader: Bool = false
    @State private var showEditor: Bool = false
    @State private var showDeleteConfirm: Bool = false
    @State private var copiedField: String? = nil
    @State private var expandedRunIds: Set<String> = []
    @State private var isTestingWebhook: Bool = false
    @State private var webhookTestResult: (ok: Bool, statusCode: Int?, latencyMs: Int?, message: String)? = nil
    @State private var showDeliveryLogs: Bool = false
    @State private var deliveryLogs: [WebhookDeliveryLog] = []
    @State private var isLoadingLogs: Bool = false
    @State private var expandedLogIds: Set<String> = []

    private var webhookId: String {
        credential?["webhookId"]?.text ?? credential?["id"]?.text ?? ""
    }

    private var item: JSONValue? {
        vm.automations.first(where: { $0["id"]?.text == routineId })
    }

    private var name: String { item?["name"]?.text ?? "Routine" }
    private var prompt: String { item?["prompt"]?.text ?? "" }
    private var cron: String { item?["cron"]?.text ?? "" }
    private var enabled: Bool { item?["enabled"]?.bool ?? true }
    private var triggerType: String { item.map(routineTriggerType(for:)) ?? "cron" }
    private var triggerDescription: String? { item?["triggerDescription"]?.text }
    private var timeZoneId: String? { item.flatMap(routineTimeZoneId(for:)) }
    private var nextRunAtMs: Int64? { item.flatMap(routineNextRunAtMs(for:)) }

    private var postURL: String {
        credential?["resolvedUrl"]?.text
            ?? credential?["url"]?.text
            ?? credential?["webhookUrl"]?.text
            ?? ""
    }

    private var secretKey: String {
        credential?["secret"]?.text ?? credential?["key"]?.text ?? ""
    }

    private var bearerHeader: String {
        if let h = credential?["header"]?.text, !h.isEmpty { return h }
        return secretKey.isEmpty ? "" : "Authorization: Bearer \(secretKey)"
    }

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        let isRunningTest = vm.runningAutomationIds.contains(routineId)
        let isToggling = vm.isTogglingAutomation(routineId)
        let runs = vm.routineRuns[routineId] ?? []
        let isLoadingRuns = vm.loadingRoutineRunsIds.contains(routineId)
        let banner = vm.routineStatusBanners[routineId]

        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if let banner {
                    HStack(spacing: 10) {
                        Image(systemName: banner.isSuccess ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
                            .font(.system(size: 16))
                            .foregroundStyle(banner.isSuccess ? p.success : p.danger)
                        Text(banner.message)
                            .font(.system(size: 13.5, weight: .medium))
                            .foregroundStyle(p.textPrimary)
                        Spacer()
                        Button {
                            vm.clearRoutineStatusBanner(id: routineId)
                        } label: {
                            Image(systemName: "xmark")
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(p.textSecondary)
                        }
                        .buttonStyle(.plain)
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .background((banner.isSuccess ? p.success : p.danger).opacity(scheme == .dark ? 0.16 : 0.10))
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                            .stroke((banner.isSuccess ? p.success : p.danger).opacity(0.35), lineWidth: 1)
                    )
                    .transition(.move(edge: .top).combined(with: .opacity))
                }

                // Status card
                RokBotCardGroup {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(name)
                                .font(.system(size: 18, weight: .bold))
                                .foregroundStyle(p.textPrimary)
                            Text(enabled ? L10n.t("例行任务已启用", "Routine active") : L10n.t("例行任务已暂停", "Routine paused"))
                                .font(.system(size: 13))
                                .foregroundStyle(enabled ? p.success : p.textMuted)
                        }
                        Spacer()
                        if isToggling {
                            ProgressView()
                                .scaleEffect(0.75)
                                .padding(.trailing, 4)
                        }
                        Toggle("", isOn: Binding(
                            get: { enabled },
                            set: { val in Task { await vm.toggleAutomation(id: routineId, enabled: val) } }
                        ))
                        .labelsHidden()
                        .toggleStyle(RokBotMonochromeToggleStyle())
                    }
                    .padding(14)
                }

                // 指令
                sectionTitle(L10n.t("指令", "Instructions"), palette: p)
                RokBotCardGroup {
                    Text(prompt.isEmpty ? L10n.t("无指令内容", "No prompt configured") : prompt)
                        .font(.system(size: 15))
                        .foregroundStyle(prompt.isEmpty ? p.textMuted : p.textPrimary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(14)
                }

                // 何时运行
                sectionTitle(L10n.t("何时运行", "When it runs"), palette: p)
                RokBotCardGroup {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 10) {
                            Image(systemName: routineTriggerIconName(for: triggerType))
                                .font(.system(size: 16))
                                .foregroundStyle(p.textPrimary)
                            Text(
                                RoutineScheduleFormatter.describeTrigger(
                                    triggerType: triggerType,
                                    cron: cron,
                                    triggerDescription: triggerDescription,
                                    isChinese: L10n.isChinese
                                )
                            )
                            .font(.system(size: 15, weight: .medium))
                            .foregroundStyle(p.textPrimary)
                            Spacer()
                        }
                        if triggerType == "cron" {
                            if enabled,
                               let nextRunAtMs,
                               let nextFull = RoutineScheduleFormatter.formatNextRunFull(
                                   nextRunAtMs: nextRunAtMs,
                                   isChinese: L10n.isChinese,
                                   timeZoneId: timeZoneId
                               ) {
                                Text(L10n.t("下次运行：\(nextFull)", "Next run: \(nextFull)"))
                                    .font(.system(size: 13))
                                    .foregroundStyle(p.textSecondary)
                            }
                            Text(
                                L10n.t(
                                    "时区：\(timeZoneId ?? "本地") · Cron: \(cron)",
                                    "Time zone: \(timeZoneId ?? "Local") · Cron: \(cron)"
                                )
                            )
                            .font(.system(size: 11.5))
                            .foregroundStyle(p.textMuted)
                        }
                    }
                    .padding(14)
                }

                // Conditional Webhook Section ONLY when triggerType == "webhook"
                if triggerType == "webhook" {
                    sectionTitle("Webhook", palette: p)
                    RokBotCardGroup {
                        if isLoadingCred && credential == nil {
                            HStack {
                                Spacer()
                                ProgressView().padding(18)
                                Spacer()
                            }
                        } else if let credError, credential == nil {
                            VStack(alignment: .leading, spacing: 8) {
                                Text(credError)
                                    .font(.system(size: 13))
                                    .foregroundStyle(p.danger)
                                Button(L10n.t("重试获取凭据", "Retry")) {
                                    Task { await loadCredential() }
                                }
                                .font(.system(size: 13, weight: .semibold))
                            }
                            .padding(14)
                        } else {
                            VStack(spacing: 0) {
                                // POST 到
                                credentialRow(
                                    label: L10n.t("POST 到", "POST to"),
                                    value: postURL.isEmpty ? "—" : postURL,
                                    isMasked: false,
                                    revealed: true,
                                    canToggleReveal: false,
                                    copyKey: "url",
                                    rawToCopy: postURL,
                                    palette: p
                                )
                                RokBotDivider()

                                // 密钥
                                credentialRow(
                                    label: L10n.t("密钥", "Secret"),
                                    value: secretKey.isEmpty ? "—" : secretKey,
                                    isMasked: true,
                                    revealed: revealSecret,
                                    canToggleReveal: !secretKey.isEmpty,
                                    onToggleReveal: { revealSecret.toggle() },
                                    copyKey: "secret",
                                    rawToCopy: secretKey,
                                    palette: p
                                )
                                RokBotDivider()

                                // 标头
                                credentialRow(
                                    label: L10n.t("标头", "Header"),
                                    value: bearerHeader.isEmpty ? "—" : bearerHeader,
                                    isMasked: true,
                                    revealed: revealHeader,
                                    canToggleReveal: !bearerHeader.isEmpty,
                                    onToggleReveal: { revealHeader.toggle() },
                                    copyKey: "header",
                                    rawToCopy: bearerHeader,
                                    palette: p
                                )
                            }
                        }
                    }

                    Text(L10n.t(
                        "向以上地址发送 HTTP POST 请求并携带 Authorization: Bearer <密钥> 标头即可触发该例行任务。支持 JSON 请求体作为上下文；若任务处于暂停状态，Webhook 将返回 409。",
                        "Send an HTTP POST to the URL above with the Authorization: Bearer <secret> header to trigger this routine. JSON payloads are passed as context; paused routines reject with HTTP 409."
                    ))
                    .font(.system(size: 12.5))
                    .foregroundStyle(p.textSecondary)
                    .padding(.horizontal, 4)

                    if !webhookId.isEmpty {
                        VStack(alignment: .leading, spacing: 10) {
                            HStack(spacing: 10) {
                                Button {
                                    RokBotHaptics.tick()
                                    Task { await runWebhookTest() }
                                } label: {
                                    HStack(spacing: 6) {
                                        if isTestingWebhook {
                                            ProgressView().scaleEffect(0.75)
                                        } else {
                                            Image(systemName: "antenna.radiowaves.left.and.right")
                                                .font(.system(size: 13, weight: .semibold))
                                        }
                                        Text(isTestingWebhook ? L10n.t("正在测试…", "Testing…") : L10n.t("测试 Webhook", "Test Webhook"))
                                            .font(.system(size: 13.5, weight: .semibold))
                                    }
                                    .foregroundStyle(p.textPrimary)
                                    .padding(.horizontal, 14)
                                    .frame(height: 36)
                                    .background(p.bgSurface2)
                                    .clipShape(Capsule())
                                }
                                .buttonStyle(.plain)
                                .disabled(isTestingWebhook)

                                Button {
                                    RokBotHaptics.tick()
                                    withAnimation(.spring(response: 0.28, dampingFraction: 0.84)) {
                                        showDeliveryLogs.toggle()
                                    }
                                    if showDeliveryLogs {
                                        Task { await loadWebhookDeliveryLogs() }
                                    }
                                } label: {
                                    HStack(spacing: 5) {
                                        Image(systemName: "list.bullet.rectangle")
                                            .font(.system(size: 12.5, weight: .semibold))
                                        Text(L10n.t("投递日志", "Delivery Logs"))
                                            .font(.system(size: 13.5, weight: .semibold))
                                        Image(systemName: "chevron.down")
                                            .font(.system(size: 10.5, weight: .semibold))
                                            .rotationEffect(.degrees(showDeliveryLogs ? 180 : 0))
                                    }
                                    .foregroundStyle(p.textPrimary)
                                    .padding(.horizontal, 14)
                                    .frame(height: 36)
                                    .background(p.bgSurface2)
                                    .clipShape(Capsule())
                                    .overlay(Capsule().stroke(p.borderSubtle, lineWidth: 0.75))
                                }
                                .buttonStyle(.plain)

                                Spacer()
                            }

                            if let res = webhookTestResult {
                                HStack(spacing: 8) {
                                    Image(systemName: res.ok ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
                                        .font(.system(size: 14))
                                        .foregroundStyle(res.ok ? p.success : p.danger)
                                    if let code = res.statusCode {
                                        Text("HTTP \(code)")
                                            .font(.system(size: 11.5, weight: .bold, design: .monospaced))
                                            .foregroundStyle(res.ok ? p.success : p.danger)
                                    }
                                    if let ms = res.latencyMs {
                                        Text("\(ms) ms")
                                            .font(.system(size: 11.5, design: .monospaced))
                                            .foregroundStyle(p.textMuted)
                                    }
                                    Text(res.message)
                                        .font(.system(size: 12.5))
                                        .foregroundStyle(p.textPrimary)
                                        .lineLimit(2)
                                    Spacer()
                                }
                                .padding(.horizontal, 12)
                                .padding(.vertical, 9)
                                .background((res.ok ? p.success : p.danger).opacity(0.10))
                                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                            }

                            if showDeliveryLogs {
                                RokBotCardGroup {
                                    VStack(spacing: 0) {
                                        HStack {
                                            Text(L10n.t("最近投递记录", "Recent Deliveries"))
                                                .font(.system(size: 12.5, weight: .semibold))
                                                .foregroundStyle(p.textSecondary)
                                            Spacer()
                                            if isLoadingLogs {
                                                ProgressView().scaleEffect(0.75)
                                            } else {
                                                Button {
                                                    RokBotHaptics.tick()
                                                    Task { await loadWebhookDeliveryLogs() }
                                                } label: {
                                                    Label(L10n.t("刷新", "Refresh"), systemImage: "arrow.clockwise")
                                                        .font(.system(size: 12, weight: .semibold))
                                                        .foregroundStyle(p.textPrimary)
                                                }
                                                .buttonStyle(.plain)
                                            }
                                        }
                                        .padding(.horizontal, 14)
                                        .padding(.vertical, 10)

                                        RokBotDivider()

                                        if deliveryLogs.isEmpty {
                                            Text(isLoadingLogs
                                                 ? L10n.t("正在加载日志…", "Loading delivery logs…")
                                                 : L10n.t("暂无投递日志", "No webhook deliveries yet"))
                                                .font(.system(size: 13))
                                                .foregroundStyle(p.textSecondary)
                                                .frame(maxWidth: .infinity, alignment: .leading)
                                                .padding(14)
                                        } else {
                                            ForEach(Array(deliveryLogs.prefix(15).enumerated()), id: \.element.id) { idx, log in
                                                if idx > 0 { RokBotDivider() }
                                                webhookLogRow(log, palette: p)
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                // Action Bar: 暂停/恢复 · 测试 · 编辑 · 删除
                HStack(spacing: 10) {
                    actionButton(
                        icon: enabled ? "pause.fill" : "play.fill",
                        title: enabled ? L10n.t("暂停", "Pause") : L10n.t("恢复", "Resume"),
                        tint: p.textPrimary,
                        bg: p.bgCard,
                        palette: p
                    ) {
                        Task { await vm.toggleAutomation(id: routineId, enabled: !enabled) }
                    }

                    actionButton(
                        icon: "bolt.fill",
                        title: isRunningTest ? L10n.t("运行中", "Running") : L10n.t("测试", "Test"),
                        tint: p.textPrimary,
                        bg: p.bgCard,
                        isBusy: isRunningTest,
                        palette: p
                    ) {
                        Task { await vm.runAutomationNow(id: routineId) }
                    }

                    actionButton(
                        icon: "pencil",
                        title: L10n.t("编辑", "Edit"),
                        tint: p.textPrimary,
                        bg: p.bgCard,
                        palette: p
                    ) {
                        showEditor = true
                    }

                    actionButton(
                        icon: "trash",
                        title: L10n.t("删除", "Delete"),
                        tint: p.danger,
                        bg: p.danger.opacity(0.10),
                        palette: p
                    ) {
                        showDeleteConfirm = true
                    }
                }
                .padding(.top, 4)

                // Recent Runs History (limit 10, expandable rows)
                HStack {
                    sectionTitle(L10n.t("最近运行", "Recent Runs"), palette: p)
                    Spacer()
                    if isLoadingRuns {
                        ProgressView().scaleEffect(0.75)
                    } else {
                        Button {
                            RokBotHaptics.tick()
                            Task { await vm.loadAutomationRuns(id: routineId, limit: 10) }
                        } label: {
                            Image(systemName: "arrow.clockwise")
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(p.textSecondary)
                        }
                        .buttonStyle(.plain)
                    }
                }

                RokBotCardGroup {
                    if runs.isEmpty {
                        HStack(spacing: 10) {
                            Image(systemName: "clock.arrow.circlepath")
                                .font(.system(size: 16))
                                .foregroundStyle(p.textMuted)
                            Text(isLoadingRuns
                                 ? L10n.t("正在加载运行记录…", "Loading run history…")
                                 : L10n.t("暂无运行记录", "No recent runs yet"))
                                .font(.system(size: 13.5))
                                .foregroundStyle(p.textSecondary)
                            Spacer()
                        }
                        .padding(14)
                    } else {
                        ForEach(Array(runs.prefix(10).enumerated()), id: \.element.id) { idx, run in
                            if idx > 0 { RokBotDivider() }
                            routineRunRow(run, palette: p)
                        }
                    }
                }
            }
            .padding(16)
        }
        .animation(.easeInOut(duration: 0.2), value: banner?.message)
        .background(p.bgSidebar.ignoresSafeArea())
        .navigationTitle(name)
        .navigationBarTitleDisplayMode(.inline)
        .task(id: "\(routineId)|\(triggerType)") {
            await vm.loadAutomationRuns(id: routineId, limit: 10)
            if triggerType == "webhook" {
                await loadCredential()
            }
        }
        .sheet(isPresented: $showEditor) {
            RoutineEditorSheet(vm: vm, existing: item)
        }
        .confirmationDialog(
            L10n.t("删除例行任务？", "Delete Routine?"),
            isPresented: $showDeleteConfirm,
            titleVisibility: .visible
        ) {
            Button(L10n.t("删除", "Delete"), role: .destructive) {
                Task {
                    await vm.deleteAutomation(id: routineId)
                    dismiss()
                }
            }
            Button(L10n.t("取消", "Cancel"), role: .cancel) {}
        }
    }

    private func sectionTitle(_ title: String, palette p: RokBotPalette) -> some View {
        Text(title)
            .font(.system(size: RokBotType.sectionLabelSize, weight: RokBotType.sectionLabelWeight))
            .foregroundStyle(p.textSecondary)
            .padding(.leading, 4)
    }

    private func credentialRow(
        label: String,
        value: String,
        isMasked: Bool,
        revealed: Bool,
        canToggleReveal: Bool,
        onToggleReveal: (() -> Void)? = nil,
        copyKey: String,
        rawToCopy: String,
        palette p: RokBotPalette
    ) -> some View {
        let displayText: String = {
            if !isMasked || revealed || value == "—" { return value }
            if copyKey == "header" { return "Authorization: Bearer ••••••••••••••••" }
            return "••••••••••••••••••••••••"
        }()

        return HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 4) {
                Text(label)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(p.textSecondary)
                Text(displayText)
                    .font(.system(size: 13, design: .monospaced))
                    .foregroundStyle(p.textPrimary)
                    .lineLimit(2)
                    .textSelection(.enabled)
            }
            Spacer(minLength: 8)
            if canToggleReveal, let onToggleReveal {
                Button {
                    RokBotHaptics.tick()
                    onToggleReveal()
                } label: {
                    Image(systemName: revealed ? "eye.slash" : "eye")
                        .font(.system(size: 14))
                        .foregroundStyle(p.textSecondary)
                        .frame(width: 32, height: 32)
                        .background(p.bgSurface2)
                        .clipShape(Circle())
                }
                .buttonStyle(.plain)
            }
            if !rawToCopy.isEmpty {
                let isCopied = copiedField == copyKey
                Button {
                    RokBotHaptics.confirm()
                    UIPasteboard.general.string = rawToCopy
                    withAnimation(.spring(response: 0.26, dampingFraction: 0.8)) {
                        copiedField = copyKey
                    }
                    DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
                        if copiedField == copyKey {
                            withAnimation(.easeOut(duration: 0.2)) {
                                copiedField = nil
                            }
                        }
                    }
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: isCopied ? "checkmark" : "doc.on.doc")
                            .font(.system(size: 12.5, weight: .semibold))
                        if isCopied {
                            Text(L10n.t("已复制 ✓", "Copied ✓"))
                                .font(.system(size: 11.5, weight: .semibold))
                        }
                    }
                    .foregroundStyle(isCopied ? .white : p.textPrimary)
                    .padding(.horizontal, isCopied ? 10 : 0)
                    .frame(minWidth: 32, minHeight: 32)
                    .background(isCopied ? p.success : p.bgSurface2)
                    .clipShape(Capsule())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
    }

    private func actionButton(
        icon: String,
        title: String,
        tint: Color,
        bg: Color,
        isBusy: Bool = false,
        palette p: RokBotPalette,
        action: @escaping () -> Void
    ) -> some View {
        Button {
            RokBotHaptics.lightClick()
            action()
        } label: {
            VStack(spacing: 4) {
                if isBusy {
                    ProgressView()
                        .scaleEffect(0.75)
                        .tint(tint)
                } else {
                    Image(systemName: icon)
                        .font(.system(size: 15, weight: .semibold))
                }
                Text(title)
                    .font(.system(size: 12, weight: .semibold))
            }
            .foregroundStyle(tint)
            .frame(maxWidth: .infinity)
            .frame(height: 54)
            .background(bg)
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(p.border, lineWidth: 1))
        }
        .buttonStyle(RokBotTactileButtonStyle())
        .disabled(isBusy)
    }

    @ViewBuilder
    private func routineRunRow(_ run: RoutineRunRecord, palette p: RokBotPalette) -> some View {
        let isExpanded = expandedRunIds.contains(run.id)
        let statusColor: Color = run.isSuccess ? p.success : (run.isFailure ? p.danger : p.warning)
        let statusText: String = {
            if run.isSuccess { return L10n.t("成功", "Success") }
            if run.isFailure { return L10n.t("失败", "Failed") }
            if run.isRunning { return L10n.t("运行中", "Running") }
            return run.status.capitalized
        }()

        VStack(alignment: .leading, spacing: 0) {
            Button {
                RokBotHaptics.tick()
                withAnimation(.easeInOut(duration: 0.18)) {
                    if isExpanded {
                        expandedRunIds.remove(run.id)
                    } else {
                        expandedRunIds.insert(run.id)
                    }
                }
            } label: {
                HStack(spacing: 10) {
                    Circle()
                        .fill(statusColor)
                        .frame(width: 8, height: 8)
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 6) {
                            Text(statusText)
                                .font(.system(size: 13.5, weight: .semibold))
                                .foregroundStyle(statusColor)
                            if let trigger = run.triggerType, !trigger.isEmpty {
                                Text(trigger.uppercased())
                                    .font(.system(size: 10, weight: .bold, design: .monospaced))
                                    .foregroundStyle(p.textMuted)
                                    .padding(.horizontal, 5)
                                    .padding(.vertical, 1)
                                    .background(p.bgSurface2)
                                    .clipShape(Capsule())
                            }
                        }
                        if let ts = run.startedAtMs {
                            Text(RokBotDateFormatter.chatSeparator(ts))
                                .font(.system(size: 11.5))
                                .foregroundStyle(p.textSecondary)
                        }
                    }
                    Spacer()
                    Text(run.formattedDuration)
                        .font(.system(size: 12, design: .monospaced))
                        .foregroundStyle(p.textSecondary)
                    Image(systemName: isExpanded ? "chevron.up" : "chevron.down")
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(p.textMuted)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 11)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            if isExpanded {
                VStack(alignment: .leading, spacing: 6) {
                    if let err = run.error, !err.isEmpty {
                        Text(err)
                            .font(.system(size: 12.5, design: .monospaced))
                            .foregroundStyle(p.danger)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    Text(run.output.isEmpty ? L10n.t("无输出内容", "No output") : run.output)
                        .font(.system(size: 12.5, design: .monospaced))
                        .foregroundStyle(run.output.isEmpty ? p.textMuted : p.textPrimary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .textSelection(.enabled)
                }
                .padding(.horizontal, 14)
                .padding(.bottom, 12)
                .padding(.top, 2)
                .background(p.bgSurface2.opacity(0.45))
            }
        }
    }

    private func loadCredential() async {
        isLoadingCred = true
        credError = nil
        defer { isLoadingCred = false }
        do {
            credential = try await vm.fetchAutomationWebhookCredential(automationId: routineId)
            if !webhookId.isEmpty {
                await loadWebhookDeliveryLogs()
            }
        } catch {
            credError = error.localizedDescription
        }
    }

    private func runWebhookTest() async {
        guard !webhookId.isEmpty, !isTestingWebhook else { return }
        isTestingWebhook = true
        defer { isTestingWebhook = false }
        do {
            let delivery = try await session.http.testWebhook(id: webhookId)
            let code = delivery?.statusCode ?? 200
            let isOk = (200...299).contains(code) && (delivery?.error?.isEmpty ?? true)
            webhookTestResult = (
                ok: isOk,
                statusCode: code,
                latencyMs: delivery?.latencyMs,
                message: delivery?.error ?? (isOk ? L10n.t("Webhook 测试成功", "Webhook delivered") : L10n.t("投递失败", "Delivery failed"))
            )
            if isOk { RokBotHaptics.confirm() } else { RokBotHaptics.reject() }
            await loadWebhookDeliveryLogs()
        } catch let err as RokBotError {
            RokBotHaptics.reject()
            webhookTestResult = (ok: false, statusCode: err.statusCode, latencyMs: nil, message: err.localizedDescription)
            await loadWebhookDeliveryLogs()
        } catch {
            RokBotHaptics.reject()
            webhookTestResult = (ok: false, statusCode: nil, latencyMs: nil, message: error.localizedDescription)
        }
    }

    private func loadWebhookDeliveryLogs() async {
        guard !webhookId.isEmpty else { return }
        isLoadingLogs = true
        defer { isLoadingLogs = false }
        if let fetched = try? await session.http.getWebhookLogs(id: webhookId) {
            deliveryLogs = fetched
        }
    }

    @ViewBuilder
    private func webhookLogRow(_ log: WebhookDeliveryLog, palette p: RokBotPalette) -> some View {
        let isExp = expandedLogIds.contains(log.id)
        let isOk = log.ok || (200...299).contains(log.statusCode)
        let statusTint = isOk ? p.success : p.danger
        let timeLabel = log.receivedAtMs > 0
            ? Date(timeIntervalSince1970: log.receivedAtMs / 1000).formatted(date: .omitted, time: .shortened)
            : ""

        VStack(alignment: .leading, spacing: 0) {
            Button {
                RokBotHaptics.tick()
                if isExp {
                    expandedLogIds.remove(log.id)
                } else {
                    expandedLogIds.insert(log.id)
                }
            } label: {
                HStack(spacing: 8) {
                    Text("HTTP \(log.statusCode)")
                        .font(.system(size: 11, weight: .bold, design: .monospaced))
                        .foregroundStyle(statusTint)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(statusTint.opacity(0.12))
                        .clipShape(Capsule())
                    if let ms = log.latencyMs, ms > 0 {
                        Text("\(ms) ms")
                            .font(.system(size: 11, design: .monospaced))
                            .foregroundStyle(p.textMuted)
                    }
                    Text(log.error ?? (isOk ? "OK" : L10n.t("失败", "Error")))
                        .font(.system(size: 12.5))
                        .foregroundStyle(p.textPrimary)
                        .lineLimit(1)
                    Spacer()
                    if !timeLabel.isEmpty {
                        Text(timeLabel)
                            .font(.system(size: 11))
                            .foregroundStyle(p.textMuted)
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            if isExp, let preview = log.payloadJson, !preview.isEmpty {
                Text(preview)
                    .font(.system(size: 11.5, design: .monospaced))
                    .foregroundStyle(p.textSecondary)
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(10)
                    .background(p.bgSurface2.opacity(0.6))
            }
        }
    }
}

