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


// MARK: - Subviews: Reasoning, Tool, Approval, Form, Attachments

struct AgentCommEventRow: View {
    let peerId: String
    let isIncoming: Bool
    let data: TranscriptRowPayload
    let onTap: () -> Void
    @Environment(\.colorScheme) private var scheme

    private var stackBots: [AgentSummary] {
        var result: [AgentSummary] = []
        var seen = Set<String>()
        let candidates: [AgentSummary?] = [
            data.knownBots.first(where: { $0.id == peerId }),
            data.authorAgent,
            data.agent
        ]
        for bot in candidates.compactMap({ $0 }) {
            guard seen.insert(bot.id).inserted else { continue }
            result.append(bot)
            if result.count >= 3 { break }
        }
        return result
    }

    var body: some View {
        let palette = RokBotPalette.forScheme(scheme)
        let knownBots = data.knownBots
        let globalStyle = data.globalStyle
        let http = data.http
        let peerBot = knownBots.first(where: { $0.id == peerId })
        let peerName = peerBot?.name ?? peerId
        let label = isIncoming
            ? L10n.t("消息来自 \(peerName)", "From \(peerName)")
            : L10n.t("已联系 \(peerName)", "Messaged \(peerName)")
        let avatars = stackBots

        HStack {
            Spacer(minLength: 0)
            Button(action: onTap) {
                HStack(spacing: 6) {
                    HStack(spacing: -5) {
                        if avatars.isEmpty {
                            RokBotLivingAvatar(
                                style: globalStyle,
                                seed: peerId,
                                name: peerName,
                                size: 18
                            )
                            .overlay(Circle().stroke(palette.bgPaper, lineWidth: 1.5))
                        } else {
                            ForEach(avatars) { bot in
                                AgentAvatarView(
                                    agent: bot,
                                    size: 18,
                                    showRunningDot: false,
                                    globalStyle: globalStyle,
                                    http: http,
                                    livingState: .idle
                                )
                                .overlay(Circle().stroke(palette.bgPaper, lineWidth: 1.5))
                            }
                        }
                    }

                    Text(label)
                        .font(.system(size: 13))
                        .foregroundStyle(palette.textSecondary)
                        .lineLimit(1)
                }
                .padding(.vertical, 3)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            Spacer(minLength: 0)
        }
        .padding(.bottom, 2)
    }
}

struct ReasoningCard: View {
    let entry: TranscriptEntry
    let palette: RokBotPalette
    private var p: RokBotPalette { palette }
    @Environment(\.botTint) private var botTint
    @State private var expanded = false
    @State private var pulseActive = false

    var body: some View {
        let accent = botTint.enabled ? botTint.strong : p.blueAccent
        let durLabel = formatReasoningDuration(ms: entry.durationMs)
        VStack(alignment: .leading, spacing: 6) {
            Button {
                RokBotHaptics.tick()
                withAnimation(.spring(response: 0.30, dampingFraction: 0.82)) {
                    expanded.toggle()
                }
            } label: {
                HStack(spacing: 7) {
                    Image(systemName: "brain.head.profile")
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(entry.isStreaming ? accent : p.textSecondary)
                        .opacity(entry.isStreaming ? (pulseActive ? 0.55 : 1.0) : 1.0)
                    Text(entry.isStreaming
                         ? L10n.t("思考中…", "Thinking…")
                         : L10n.t("已思考 \(durLabel)", "Thought for \(durLabel)"))
                        .font(.system(size: 13, weight: .semibold))
                        .monospacedDigit()
                    if entry.isStreaming {
                        Circle()
                            .fill(accent)
                            .frame(width: 6, height: 6)
                            .scaleEffect(pulseActive ? 1.35 : 0.8)
                            .opacity(pulseActive ? 0.45 : 1.0)
                    }
                    Image(systemName: "chevron.down")
                        .font(.system(size: 11, weight: .semibold))
                        .rotationEffect(.degrees(expanded ? 180 : 0))
                }
                .foregroundStyle(p.textSecondary)
                .padding(.horizontal, 12)
                .padding(.vertical, 7)
                .background(p.toolBubble)
                .clipShape(Capsule())
                .overlay(Capsule().stroke(p.border.opacity(0.6), lineWidth: 0.7))
            }
            .buttonStyle(.plain)
            .onAppear {
                if entry.isStreaming {
                    withAnimation(.easeInOut(duration: 0.9).repeatForever(autoreverses: true)) {
                        pulseActive = true
                    }
                }
            }
            .onChange(of: entry.isStreaming) { _, streaming in
                if streaming {
                    withAnimation(.easeInOut(duration: 0.9).repeatForever(autoreverses: true)) {
                        pulseActive = true
                    }
                } else {
                    withAnimation(.easeOut(duration: 0.2)) {
                        pulseActive = false
                    }
                }
            }

            if expanded, let text = entry.content, !text.isEmpty {
                MarkdownRenderer(
                    text: text,
                    textColor: p.textSecondary,
                    accentColor: accent,
                    surfaceColor: p.bgSurface2,
                    borderColor: p.border
                )
                .padding(12)
                .background(p.toolBubble)
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .stroke(p.border.opacity(0.6), lineWidth: 0.7)
                )
                .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct ToolGroupCard: View {
    let entries: [TranscriptEntry]
    let toolResultsByCallId: [String: TranscriptEntry]
    let agentId: String
    let http: RokBotHTTPClient
    let palette: RokBotPalette
    let onOpenImage: (AttachmentRef, UIImage) -> Void

    @State private var expanded = false

    private var hasRunning: Bool {
        entries.contains { e in
            let res = e.toolCallId.flatMap { toolResultsByCallId[$0] }
            return res == nil && (e.toolStatus ?? "running") == "running"
        }
    }

    private var hasError: Bool {
        entries.contains { e in
            (e.toolCallId.flatMap { toolResultsByCallId[$0] }?.toolIsError) == true
        }
    }

    private var headlineText: String {
        if hasRunning, let active = entries.last(where: { ($0.toolCallId.flatMap { toolResultsByCallId[$0] }) == nil })?.toolName {
            return L10n.t("正在调用 \(active) (\(entries.count))", "Running \(active) (\(entries.count))")
        }
        return L10n.t("已调用 \(entries.count) 个工具", "Used \(entries.count) tools")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button {
                RokBotHaptics.tick()
                withAnimation(.spring(response: 0.28, dampingFraction: 0.82)) {
                    expanded.toggle()
                }
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: "wrench.and.screwdriver")
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(palette.textSecondary)
                    Text(headlineText)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(palette.textPrimary)
                        .lineLimit(1)
                    if hasRunning {
                        ProgressView().scaleEffect(0.72)
                    } else {
                        Image(systemName: hasError ? "xmark.circle.fill" : "checkmark.circle.fill")
                            .font(.system(size: 12.5))
                            .foregroundStyle(hasError ? palette.danger : palette.success)
                    }
                    Image(systemName: "chevron.down")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(palette.textMuted)
                        .rotationEffect(.degrees(expanded ? 180 : 0))
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 7)
                .background(palette.toolBubble)
                .clipShape(Capsule())
                .overlay(Capsule().stroke(palette.border.opacity(0.6), lineWidth: 0.7))
            }
            .buttonStyle(.plain)

            if expanded {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(entries) { entry in
                        ToolCallCard(
                            entry: entry,
                            result: entry.toolCallId.flatMap { toolResultsByCallId[$0] },
                            agentId: agentId,
                            http: http,
                            palette: palette,
                            onOpenImage: onOpenImage
                        )
                    }
                }
                .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct ToolCallCard: View {
    let entry: TranscriptEntry
    let result: TranscriptEntry?
    let agentId: String
    let http: RokBotHTTPClient
    let palette: RokBotPalette
    private var p: RokBotPalette { palette }
    let onOpenImage: (AttachmentRef, UIImage) -> Void

    @State private var expanded = false
    @State private var copiedJson = false
    @State private var copiedCommand = false
    @State private var copiedOutput = false

    private var extractedCommand: String? {
        if let cmd = entry.toolInput?["command"]?.text ?? entry.toolInput?["cmd"]?.text,
           !cmd.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return cmd
        }
        return nil
    }

    private var extractedExitCode: Int? {
        guard let raw = result?.toolOutput?.trimmingCharacters(in: .whitespacesAndNewlines),
              !raw.isEmpty else { return nil }
        if raw.hasPrefix("{"),
           let data = raw.data(using: .utf8),
           let json = try? JSONValue.decode(data) {
            if let code = json["exitCode"]?.int ?? json["exit_code"]?.int {
                return code
            }
        }
        return nil
    }

    private var formattedInputJSON: String? {
        guard let inp = entry.toolInput,
              let data = try? inp.encoded(),
              let str = String(data: data, encoding: .utf8) else { return nil }
        return str
    }

    private var cuaScreenshotAttachment: AttachmentRef? {
        if let imgAtt = result?.attachments.first(where: { attachmentKindResolved($0) == "image" }) {
            return imgAtt
        }
        if let imgAtt = entry.attachments.first(where: { attachmentKindResolved($0) == "image" }) {
            return imgAtt
        }
        if let out = result?.toolOutput, out.contains("data:image/") {
            return AttachmentRef(kind: "image", name: "\(entry.toolName ?? "cua").png", dataUrl: out.trimmingCharacters(in: .whitespacesAndNewlines))
        }
        return nil
    }

    var body: some View {
        let isError = result?.toolIsError ?? false
        let status = result != nil ? (isError ? "error" : "done") : (entry.toolStatus ?? "running")
        let exitCode = extractedExitCode

        VStack(alignment: .leading, spacing: 8) {
            Button {
                RokBotHaptics.tick()
                withAnimation(.easeInOut(duration: RokBotMotion.durFast)) {
                    expanded.toggle()
                }
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: (entry.toolName ?? "").lowercased().contains("cua") ? "desktopcomputer" : "wrench.and.screwdriver")
                        .font(.system(size: 13))
                        .foregroundStyle(p.textSecondary)
                    Text(entry.toolName ?? "tool")
                        .font(.system(size: 13, weight: .semibold, design: .monospaced))
                        .foregroundStyle(p.textPrimary)
                    if let exitCode {
                        let zero = exitCode == 0
                        Text("exit \(exitCode)")
                            .font(.system(size: 10.5, weight: .bold, design: .monospaced))
                            .foregroundStyle(zero ? p.success : p.danger)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background((zero ? p.success : p.danger).opacity(0.14))
                            .clipShape(Capsule())
                    }
                    Spacer()
                    if status == "running" {
                        ProgressView().scaleEffect(0.75)
                    } else {
                        Image(systemName: isError ? "xmark.circle.fill" : "checkmark.circle.fill")
                            .font(.system(size: 13))
                            .foregroundStyle(isError ? p.danger : p.success)
                    }
                    Image(systemName: "chevron.down")
                        .font(.system(size: 10.5, weight: .semibold))
                        .foregroundStyle(p.textMuted)
                        .rotationEffect(.degrees(expanded ? 180 : 0))
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(p.toolBubble)
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            }
            .buttonStyle(.plain)

            if let cuaAtt = cuaScreenshotAttachment {
                RemoteAttachmentImage(att: cuaAtt, agentId: agentId, http: http, palette: p) { img in
                    onOpenImage(cuaAtt, img)
                }
            }

            if expanded {
                VStack(alignment: .leading, spacing: 6) {
                    if let cmd = extractedCommand {
                        VStack(alignment: .leading, spacing: 4) {
                            HStack {
                                Text(L10n.t("命令", "Command"))
                                    .font(.system(size: 10.5, weight: .semibold))
                                    .foregroundStyle(p.textMuted)
                                Spacer()
                                Button {
                                    RokBotHaptics.tick()
                                    UIPasteboard.general.string = cmd
                                    copiedCommand = true
                                    Task {
                                        try? await Task.sleep(nanoseconds: 1_400_000_000)
                                        await MainActor.run { copiedCommand = false }
                                    }
                                } label: {
                                    Label(copiedCommand ? L10n.t("已复制", "Copied") : L10n.t("复制命令", "Copy command"), systemImage: copiedCommand ? "checkmark" : "doc.on.doc")
                                        .font(.system(size: 10.5, weight: .semibold))
                                        .foregroundStyle(copiedCommand ? p.success : p.textSecondary)
                                }
                                .buttonStyle(.plain)
                            }
                            Text(cmd)
                                .font(.system(size: 12, design: .monospaced))
                                .foregroundStyle(p.textPrimary)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .padding(10)
                        .background(p.bgSurface2)
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }

                    if let jsonStr = formattedInputJSON {
                        ZStack(alignment: .topTrailing) {
                            Text(jsonStr)
                                .font(.system(size: 12, design: .monospaced))
                                .foregroundStyle(p.textSecondary)
                                .padding(10)
                                .padding(.trailing, 30)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(p.bgSurface2)
                                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))

                            Button {
                                RokBotHaptics.tick()
                                UIPasteboard.general.string = jsonStr
                                copiedJson = true
                                Task {
                                    try? await Task.sleep(nanoseconds: 1_400_000_000)
                                    await MainActor.run { copiedJson = false }
                                }
                            } label: {
                                Image(systemName: copiedJson ? "checkmark" : "doc.on.doc")
                                    .font(.system(size: 11.5, weight: .semibold))
                                    .foregroundStyle(copiedJson ? p.success : p.textSecondary)
                                    .frame(width: 28, height: 28)
                            }
                            .buttonStyle(.plain)
                            .padding(4)
                            .accessibilityLabel(L10n.t("复制 JSON", "Copy JSON"))
                        }
                    }
                    if let out = result?.toolOutput, !out.hasPrefix("data:image/") {
                        ZStack(alignment: .topTrailing) {
                            Text(out)
                                .font(.system(size: 12, design: .monospaced))
                                .foregroundStyle(isError ? p.danger : p.textPrimary)
                                .padding(10)
                                .padding(.trailing, 30)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(p.bgSurface2)
                                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))

                            Button {
                                RokBotHaptics.tick()
                                UIPasteboard.general.string = out
                                copiedOutput = true
                                Task {
                                    try? await Task.sleep(nanoseconds: 1_400_000_000)
                                    await MainActor.run { copiedOutput = false }
                                }
                            } label: {
                                Image(systemName: copiedOutput ? "checkmark" : "doc.on.doc")
                                    .font(.system(size: 11.5, weight: .semibold))
                                    .foregroundStyle(copiedOutput ? p.success : p.textSecondary)
                                    .frame(width: 28, height: 28)
                            }
                            .buttonStyle(.plain)
                            .padding(4)
                            .accessibilityLabel(L10n.t("复制输出", "Copy output"))
                        }
                    }
                }
            }
        }
    }
}

struct ApprovalCard: View {
    let approval: NormalisedApproval
    var pendingCount: Int = 1
    var isBusy: Bool = false
    var inlineError: String? = nil
    let palette: RokBotPalette
    private var p: RokBotPalette { palette }
    let onResolve: (String) async -> Bool
    var onResolveAll: ((String) async -> Void)? = nil
    var onSubmitSecret: ((String) async -> Bool)? = nil
    let onExpire: () -> Void
    let onOpenDetail: () -> Void

    @State private var remainingSec: Int = 0
    @State private var pendingAction: String? = nil
    @State private var copiedDetail = false
    @State private var secretInput: String = ""

    private var isCredentialRequest: Bool {
        approval.approvalType.lowercased() == "credential-request"
    }

    private var answerLocked: Bool {
        isBusy || pendingAction != nil
    }

    private var sourceSpec: (icon: String, label: String, isCaution: Bool) {
        let t = approval.approvalType.lowercased()
        let tool = (approval.toolName ?? "").lowercased()
        if t == "connector-grant" {
            return ("link.badge.plus", L10n.t("连接器授权", "Connector"), false)
        }
        if t == "x-money-challenge" || t == "virtual-card-approval" {
            return ("creditcard", L10n.t("支付确认", "Payment"), true)
        }
        if t == "credential-request" {
            return ("key.fill", L10n.t("凭据请求", "Credentials"), true)
        }
        if t == "publish-approval" {
            return ("paperplane.fill", L10n.t("发布确认", "Publish"), true)
        }
        if tool.contains("shell") || tool.contains("bash") || tool.contains("exec") || tool.contains("terminal") {
            return ("terminal", L10n.t("终端命令", "Terminal"), true)
        }
        if tool.contains("write") || tool.contains("edit") || tool.contains("delete") || tool.contains("file") {
            return ("doc.text", L10n.t("文件操作", "Files"), tool.contains("delete"))
        }
        return ("desktopcomputer", L10n.t("电脑", "Computer"), approval.reason != nil)
    }

    var body: some View {
        Group {
            if approval.status != .pending {
                CardSettledRow(
                    approval: approval,
                    sourceIcon: sourceSpec.icon,
                    palette: p,
                    onTap: onOpenDetail
                )
                .transition(.opacity.combined(with: .scale(scale: 0.96)))
            } else {
                activeApprovalView
                    .transition(.opacity)
            }
        }
        .animation(.easeOut(duration: 0.26), value: approval.status)
        .task(id: "\(approval.status.rawValue)|\(approval.expiresAtMs ?? 0)") {
            guard approval.status == .pending, let exp = approval.expiresAtMs else { return }
            while !Task.isCancelled {
                let left = Int(((exp - Date().timeIntervalSince1970 * 1000) / 1000).rounded(.down))
                remainingSec = max(0, left)
                if left <= 0 {
                    onExpire()
                    break
                }
                try? await Task.sleep(nanoseconds: 1_000_000_000)
            }
        }
    }

    private var activeApprovalView: some View {
        let src = sourceSpec
        let codeDetail = approval.detail ?? approval.command

        return VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: src.icon)
                    .font(.system(size: 13))
                    .foregroundStyle(p.textSecondary)
                    .frame(width: 24, height: 24)
                    .background(p.bgSurface2)
                    .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                Text(src.label)
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(p.textPrimary)
                Spacer()
                if remainingSec > 0 {
                    Text("\(remainingSec / 60):\(String(format: "%02d", remainingSec % 60))")
                        .font(.system(size: 12, design: .monospaced))
                        .monospacedDigit()
                        .foregroundStyle(remainingSec <= 15 ? p.danger : p.warning)
                }
            }

            Text(approval.title)
                .font(.system(size: 17, weight: .bold))
                .foregroundStyle(p.textPrimary)

            if let sub = approval.subtitle, !sub.isEmpty {
                Text(sub)
                    .font(.system(size: 14))
                    .foregroundStyle(p.textSecondary)
            }

            if src.isCaution || (approval.reason?.isEmpty == false) {
                HStack(alignment: .top, spacing: 6) {
                    Image(systemName: "exclamationmark.shield.fill")
                        .font(.system(size: 12.5))
                        .foregroundStyle(p.warning)
                        .padding(.top, 1)
                    Text(approval.reason?.isEmpty == false
                         ? approval.reason!
                         : L10n.t("此操作将修改系统或外部状态，请确认后继续。", "This action may modify system or external state. Review before allowing."))
                        .font(.system(size: 12.5))
                        .foregroundStyle(p.warning)
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 7)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(p.warning.opacity(0.10))
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            }

            if let detail = codeDetail, !detail.isEmpty {
                ZStack(alignment: .topTrailing) {
                    Text(detail)
                        .font(.system(size: 13, design: .monospaced))
                        .foregroundStyle(p.textPrimary)
                        .padding(10)
                        .padding(.trailing, 28)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(p.bgSurface2)
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))

                    Button {
                        RokBotHaptics.confirm()
                        UIPasteboard.general.string = detail
                        copiedDetail = true
                        Task {
                            try? await Task.sleep(nanoseconds: 1_400_000_000)
                            await MainActor.run { copiedDetail = false }
                        }
                    } label: {
                        Image(systemName: copiedDetail ? "checkmark" : "doc.on.doc")
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(copiedDetail ? p.success : p.textSecondary)
                            .frame(width: 28, height: 28)
                    }
                    .buttonStyle(.plain)
                    .padding(4)
                    .accessibilityLabel(L10n.t("复制详情", "Copy detail"))
                }
            }

            if isCredentialRequest {
                VStack(alignment: .leading, spacing: 8) {
                    SecureField(
                        L10n.t("输入凭据或密钥…", "Enter secret or credential…"),
                        text: $secretInput
                    )
                    .font(.system(size: 14.5))
                    .padding(.horizontal, 12)
                    .padding(.vertical, 10)
                    .background(p.bgSurface2)
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(p.border, lineWidth: 0.8))

                    HStack(spacing: 8) {
                        Spacer()
                        Button {
                            triggerDecision("deny")
                        } label: {
                            HStack(spacing: 6) {
                                if pendingAction == "deny" { ProgressView().scaleEffect(0.72) }
                                Text(L10n.t("拒绝", "Deny"))
                                    .font(.system(size: 14, weight: .semibold))
                            }
                            .foregroundStyle(p.textPrimary)
                            .padding(.horizontal, 16)
                            .frame(height: 36)
                            .background(p.bgSurface2)
                            .clipShape(Capsule())
                            .overlay(Capsule().stroke(p.border, lineWidth: 0.8))
                        }
                        .buttonStyle(RokBotTactileButtonStyle())
                        .disabled(answerLocked)

                        Button {
                            submitSecretValue()
                        } label: {
                            let trimmedSecret = secretInput.trimmingCharacters(in: .whitespacesAndNewlines)
                            HStack(spacing: 6) {
                                if pendingAction == "secret" {
                                    ProgressView().scaleEffect(0.72).tint(p.accentText)
                                }
                                Text(L10n.t("提交凭据", "Submit"))
                                    .font(.system(size: 14, weight: .bold))
                            }
                            .foregroundStyle(p.accentText)
                            .padding(.horizontal, 18)
                            .frame(height: 36)
                            .background(trimmedSecret.isEmpty ? p.textMuted.opacity(0.4) : p.accent)
                            .clipShape(Capsule())
                        }
                        .buttonStyle(RokBotTactileButtonStyle())
                        .disabled(answerLocked || secretInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }
            } else {
                HStack(spacing: 8) {
                    Spacer()

                    // Ghost Deny button
                    Button {
                        triggerDecision("deny")
                    } label: {
                        HStack(spacing: 6) {
                            if pendingAction == "deny" {
                                ProgressView().scaleEffect(0.72)
                            }
                            Text(L10n.t("拒绝", "Deny"))
                                .font(.system(size: 14, weight: .semibold))
                        }
                        .foregroundStyle(p.textPrimary)
                        .padding(.horizontal, 16)
                        .frame(height: 36)
                        .background(p.bgSurface2)
                        .clipShape(Capsule())
                        .overlay(Capsule().stroke(p.border, lineWidth: 0.8))
                    }
                    .buttonStyle(RokBotTactileButtonStyle())
                    .disabled(answerLocked)
                    .opacity(answerLocked && pendingAction != "deny" ? 0.45 : 1.0)

                    // Joined CardSplitAction pill (Allow once + ▾ Menu)
                    CardSplitAction(
                        primaryTitle: L10n.t("允许一次", "Allow once"),
                        isBusy: pendingAction == "allow-once" || pendingAction == "always" || pendingAction == "allow-all",
                        disabled: answerLocked,
                        dimmed: answerLocked && pendingAction == "deny",
                        pendingCount: pendingCount,
                        palette: p,
                        onPrimary: { triggerDecision("allow-once") },
                        onAlways: { triggerDecision("always") },
                        onAllowAll: {
                            guard !answerLocked else { return }
                            RokBotHaptics.confirm()
                            pendingAction = "allow-all"
                            Task {
                                await onResolveAll?("allow-once")
                                pendingAction = nil
                            }
                        }
                    )
                }
            }

            if let inlineError, !inlineError.isEmpty {
                HStack(spacing: 8) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .font(.system(size: 12))
                        .foregroundStyle(p.danger)
                    Text(inlineError)
                        .font(.system(size: 12))
                        .foregroundStyle(p.danger)
                        .lineLimit(2)
                    Spacer()
                    Button(L10n.t("重试", "Retry")) {
                        triggerDecision("allow-once")
                    }
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(p.blueAccent)
                    .buttonStyle(.plain)
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 7)
                .background(p.danger.opacity(0.10))
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            }
        }
        .padding(16)
        .background(p.bgCard)
        .clipShape(RoundedRectangle(cornerRadius: RokBotRadius.card, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: RokBotRadius.card, style: .continuous).stroke(p.border, lineWidth: 1))
    }

    private func triggerDecision(_ decision: String) {
        guard !answerLocked else { return }
        if decision == "deny" {
            RokBotHaptics.reject()
        } else {
            RokBotHaptics.confirm()
        }
        pendingAction = decision
        Task {
            let ok = await onResolve(decision)
            if !ok {
                RokBotHaptics.reject()
            }
            pendingAction = nil
        }
    }

    private func submitSecretValue() {
        let trimmed = secretInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !answerLocked, !trimmed.isEmpty else { return }
        RokBotHaptics.confirm()
        pendingAction = "secret"
        Task {
            let ok = await (onSubmitSecret?(trimmed) ?? false)
            if !ok { RokBotHaptics.reject() }
            pendingAction = nil
        }
    }
}

struct CardSplitAction: View {
    let primaryTitle: String
    let isBusy: Bool
    let disabled: Bool
    let dimmed: Bool
    let pendingCount: Int
    let palette: RokBotPalette
    let onPrimary: () -> Void
    let onAlways: () -> Void
    let onAllowAll: () -> Void

    var body: some View {
        HStack(spacing: 0) {
            Button(action: onPrimary) {
                HStack(spacing: 6) {
                    if isBusy {
                        ProgressView()
                            .scaleEffect(0.72)
                            .tint(palette.accentText)
                    }
                    Text(primaryTitle)
                        .font(.system(size: 14, weight: .bold))
                }
                .foregroundStyle(palette.accentText)
                .padding(.leading, 15)
                .padding(.trailing, 10)
                .frame(height: 36)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(disabled)

            Rectangle()
                .fill(palette.accentText.opacity(0.26))
                .frame(width: 1, height: 18)

            Menu {
                Button {
                    RokBotHaptics.tick()
                    onPrimary()
                } label: {
                    Text(L10n.t("允许一次", "Allow once"))
                    Text(L10n.t("仅批准本次请求", "Approve this request only"))
                }

                Button {
                    RokBotHaptics.tick()
                    onAlways()
                } label: {
                    Text(L10n.t("始终允许 (24小时)", "Allow always (24h)"))
                    Text(L10n.t("24小时内自动批准同类操作", "Auto-approve similar actions for 24h"))
                }

                if pendingCount > 1 {
                    Button {
                        RokBotHaptics.tick()
                        onAllowAll()
                    } label: {
                        Text(L10n.t("全部允许 (\(pendingCount))", "Allow all \(pendingCount)"))
                        Text(L10n.t("批准当前所有待处理请求", "Approve all pending requests"))
                    }
                }
            } label: {
                Image(systemName: "chevron.down")
                    .font(.system(size: 11.5, weight: .bold))
                    .foregroundStyle(palette.accentText)
                    .frame(width: 30, height: 36)
                    .contentShape(Rectangle())
            }
            .disabled(disabled)
        }
        .background(palette.accent)
        .clipShape(Capsule())
        .opacity(dimmed ? 0.45 : 1.0)
    }
}

struct CardSettledRow: View {
    let approval: NormalisedApproval
    let sourceIcon: String
    let palette: RokBotPalette
    let onTap: () -> Void

    private var statusInfo: (icon: String, label: String, color: Color) {
        switch approval.status {
        case .approved:
            return ("checkmark.circle.fill", L10n.t("已允许", "Allowed"), palette.success)
        case .alwaysAllowed:
            return ("checkmark.shield.fill", L10n.t("已始终允许", "Always allowed"), palette.success)
        case .denied:
            return ("xmark.circle.fill", L10n.t("已拒绝", "Denied"), palette.danger)
        case .expired:
            return ("clock.badge.xmark", L10n.t("已过期", "Expired"), palette.textMuted)
        case .pending:
            return ("clock", L10n.t("待处理", "Pending"), palette.warning)
        }
    }

    var body: some View {
        let info = statusInfo
        Button {
            RokBotHaptics.lightClick()
            onTap()
        } label: {
            HStack(spacing: 8) {
                Image(systemName: info.icon)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(info.color)

                Image(systemName: sourceIcon)
                    .font(.system(size: 11.5))
                    .foregroundStyle(palette.textSecondary)

                Text(approval.title)
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(palette.textPrimary)
                    .lineLimit(1)

                Text("· \(info.label)")
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(info.color)
                    .lineLimit(1)

                Spacer(minLength: 4)

                Image(systemName: "chevron.right")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(palette.textMuted)
            }
            .padding(.horizontal, 13)
            .padding(.vertical, 10)
            .background(palette.bgCard)
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(palette.border, lineWidth: 1))
        }
        .buttonStyle(RokBotRowPressStyle())
    }
}

struct ApprovalDetailSheet: View {
    let approval: NormalisedApproval
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme
    @State private var copied = false

    private var localizedStatusLabel: String {
        switch approval.status {
        case .approved: return L10n.t("已允许", "Allowed")
        case .alwaysAllowed: return L10n.t("已始终允许", "Always allowed")
        case .denied: return L10n.t("已拒绝", "Denied")
        case .expired: return L10n.t("已过期", "Expired")
        case .pending: return L10n.t("待处理", "Pending")
        }
    }

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    Text(approval.title)
                        .font(.system(size: 19, weight: .bold))
                        .foregroundStyle(p.textPrimary)

                    if let sub = approval.subtitle, !sub.isEmpty {
                        Text(sub)
                            .font(.system(size: 14.5))
                            .foregroundStyle(p.textSecondary)
                    }

                    HStack(spacing: 8) {
                        Text(L10n.t("类型", "Type"))
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(p.textMuted)
                        Text(approval.approvalType)
                            .font(.system(size: 12.5, design: .monospaced))
                            .foregroundStyle(p.textPrimary)
                        Spacer()
                        Text(localizedStatusLabel)
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(approval.status == .denied || approval.status == .expired ? p.danger : p.success)
                    }
                    .padding(12)
                    .background(p.bgSurface2)
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))

                    if let reason = approval.reason, !reason.isEmpty {
                        Text(reason)
                            .font(.system(size: 13.5))
                            .foregroundStyle(p.warning)
                            .padding(12)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(p.warning.opacity(0.10))
                            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }

                    if let detail = approval.detail ?? approval.command, !detail.isEmpty {
                        VStack(alignment: .leading, spacing: 6) {
                            HStack {
                                Text(L10n.t("命令 / 详情", "Command / Detail"))
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundStyle(p.textMuted)
                                Spacer()
                                Button {
                                    RokBotHaptics.confirm()
                                    UIPasteboard.general.string = detail
                                    copied = true
                                } label: {
                                    Label(copied ? L10n.t("已复制", "Copied") : L10n.t("复制", "Copy"),
                                          systemImage: copied ? "checkmark" : "doc.on.doc")
                                        .font(.system(size: 12, weight: .semibold))
                                }
                            }
                            Text(detail)
                                .font(.system(size: 13, design: .monospaced))
                                .foregroundStyle(p.textPrimary)
                                .textSelection(.enabled)
                                .padding(12)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(p.bgSurface2)
                                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                        }
                    }
                }
                .padding(18)
            }
            .background(p.bgPaper.ignoresSafeArea())
            .navigationTitle(L10n.t("权限详情", "Approval Details"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L10n.t("关闭", "Close")) { dismiss() }
                }
            }
        }
    }
}

struct ApprovalStackCard: View {
    let entries: [TranscriptEntry]
    let resolvingIds: Set<String>
    let errorsByEntryId: [String: String]
    let palette: RokBotPalette
    let onResolve: (TranscriptEntry, String) async -> Bool
    let onResolveAll: (String) async -> Void
    var onSubmitSecret: ((TranscriptEntry, String) async -> Bool)? = nil
    let onExpire: (String) -> Void
    let onOpenDetail: (NormalisedApproval) -> Void

    @State private var activeIndex: Int = 0

    private var allSettled: Bool {
        !entries.isEmpty && entries.allSatisfy { ($0.approval?.status ?? .pending) != .pending }
    }

    private var settledSummaryLabel: String {
        let allowed = entries.filter {
            $0.approval?.status == .approved || $0.approval?.status == .alwaysAllowed
        }.count
        let denied = entries.filter { $0.approval?.status == .denied }.count
        if denied == 0 {
            return L10n.t("已允许 \(allowed) 项请求", "Allowed \(allowed) requests")
        }
        if allowed == 0 {
            return L10n.t("已拒绝 \(denied) 项请求", "Denied \(denied) requests")
        }
        return L10n.t("已处理 \(entries.count) 项请求（\(allowed) 允许 · \(denied) 拒绝）", "Resolved \(entries.count) requests (\(allowed) allowed · \(denied) denied)")
    }

    var body: some View {
        let clamped = min(max(0, activeIndex), max(0, entries.count - 1))
        let current = entries[clamped]

        if allSettled {
            Button {
                if let apr = current.approval {
                    RokBotHaptics.lightClick()
                    onOpenDetail(apr)
                }
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: "checkmark.seal.fill")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(palette.success)
                    Text(settledSummaryLabel)
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(palette.textPrimary)
                        .lineLimit(1)
                    Spacer(minLength: 4)
                    Image(systemName: "chevron.right")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(palette.textMuted)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(palette.bgCard)
                .clipShape(Capsule())
                .overlay(Capsule().stroke(palette.border, lineWidth: 1))
            }
            .buttonStyle(RokBotRowPressStyle())
        } else {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Text(L10n.t("\(entries.count) 项待处理确认", "\(entries.count) pending approvals"))
                    .font(.system(size: 12.5, weight: .bold))
                    .foregroundStyle(palette.textSecondary)
                Spacer()
                if entries.count > 1 {
                    HStack(spacing: 6) {
                        Button {
                            RokBotHaptics.tick()
                            withAnimation(.spring(response: 0.25, dampingFraction: 0.82)) {
                                activeIndex = max(0, clamped - 1)
                            }
                        } label: {
                            Image(systemName: "chevron.left")
                                .font(.system(size: 11, weight: .bold))
                                .foregroundStyle(clamped > 0 ? palette.textPrimary : palette.textMuted.opacity(0.4))
                        }
                        .buttonStyle(.plain)
                        .disabled(clamped == 0)

                        Text("\(clamped + 1)/\(entries.count)")
                            .font(.system(size: 11.5, weight: .semibold, design: .monospaced))
                            .monospacedDigit()
                            .foregroundStyle(palette.textSecondary)

                        Button {
                            RokBotHaptics.tick()
                            withAnimation(.spring(response: 0.25, dampingFraction: 0.82)) {
                                activeIndex = min(entries.count - 1, clamped + 1)
                            }
                        } label: {
                            Image(systemName: "chevron.right")
                                .font(.system(size: 11, weight: .bold))
                                .foregroundStyle(clamped < entries.count - 1 ? palette.textPrimary : palette.textMuted.opacity(0.4))
                        }
                        .buttonStyle(.plain)
                        .disabled(clamped >= entries.count - 1)
                    }
                }
            }
            .padding(.horizontal, 4)

            if let apr = current.approval {
                ZStack(alignment: .bottom) {
                    if entries.count > 1 {
                        RoundedRectangle(cornerRadius: RokBotRadius.card, style: .continuous)
                            .fill(palette.bgSurface2)
                            .overlay(RoundedRectangle(cornerRadius: RokBotRadius.card, style: .continuous).stroke(palette.border.opacity(0.7), lineWidth: 0.8))
                            .frame(height: 24)
                            .padding(.horizontal, 10)
                            .offset(y: 6)
                    }

                    ApprovalCard(
                        approval: apr,
                        pendingCount: entries.count,
                        isBusy: resolvingIds.contains(current.id),
                        inlineError: errorsByEntryId[current.id],
                        palette: palette,
                        onResolve: { decision in await onResolve(current, decision) },
                        onResolveAll: onResolveAll,
                        onSubmitSecret: { secret in await (onSubmitSecret?(current, secret) ?? false) },
                        onExpire: { onExpire(current.id) },
                        onOpenDetail: { onOpenDetail(apr) }
                    )
                }
                .padding(.bottom, entries.count > 1 ? 6 : 0)
            }
        }
        }
    }
}

