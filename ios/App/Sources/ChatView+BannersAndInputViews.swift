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


// MARK: - Sticky Failed-Sends Banner above Composer

struct FailedSendsBanner: View {
    let count: Int
    let firstError: String?
    let onJump: () -> Void
    let onRetryAll: () -> Void
    let onDiscardAll: () -> Void

    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        HStack(spacing: 8) {
            Button(action: onJump) {
                HStack(spacing: 6) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .font(.system(size: 13))
                    VStack(alignment: .leading, spacing: 1) {
                        Text(L10n.t("\(count) 条消息发送失败", "\(count) failed to send"))
                            .font(.system(size: 12.5, weight: .semibold))
                        if let firstError, !firstError.isEmpty {
                            Text(firstError)
                                .font(.system(size: 11))
                                .lineLimit(1)
                                .opacity(0.85)
                        }
                    }
                }
                .foregroundStyle(p.danger)
            }
            .buttonStyle(.plain)

            Spacer(minLength: 4)

            Button(L10n.t("全部重试", "Retry all"), action: onRetryAll)
                .font(.system(size: 12, weight: .bold))
                .foregroundStyle(p.blueAccent)
                .buttonStyle(.plain)

            Button(L10n.t("丢弃", "Discard"), action: onDiscardAll)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(p.danger)
                .buttonStyle(.plain)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(p.danger.opacity(0.10))
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(p.danger.opacity(0.3), lineWidth: 1))
        .padding(.horizontal, 12)
        .padding(.bottom, 6)
    }
}

struct OfflineConnectionBanner: View {
    let state: SSEConnectionState
    var isManualReconnecting: Bool = false
    var lastError: String? = nil
    let palette: RokBotPalette
    let onRetry: () -> Void
    var onOpenDiagnostics: (() -> Void)? = nil

    var body: some View {
        let isReconnecting = isManualReconnecting || (state == .connecting)
        let errText = isManualReconnecting ? nil : lastError
        let hasErr = (errText?.isEmpty == false)
        let tint = hasErr ? palette.danger : palette.warning
        HStack(spacing: 8) {
            if isReconnecting {
                ProgressView()
                    .scaleEffect(0.72)
                    .tint(palette.warning)
            } else {
                Image(systemName: hasErr ? "exclamationmark.triangle.fill" : "wifi.slash")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(tint)
            }
            VStack(alignment: .leading, spacing: 1.5) {
                Text(isReconnecting
                     ? L10n.t("正在重新连接…", "Reconnecting…")
                     : (hasErr
                        ? L10n.t("仍未连接到 Host", "Still not connected")
                        : L10n.t("连接已断开，消息将在恢复后同步", "Offline · Reconnect to sync")))
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(palette.textPrimary)
                    .lineLimit(1)
                if let errText, !errText.isEmpty {
                    Text(errText)
                        .font(.system(size: 11))
                        .foregroundStyle(palette.danger)
                        .lineLimit(2)
                }
            }
            Spacer(minLength: 4)
            if let onOpenDiagnostics {
                Button(L10n.t("诊断", "Diag"), action: onOpenDiagnostics)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(palette.blueAccent)
                    .buttonStyle(.plain)
            }
            Button(isManualReconnecting ? L10n.t("重连中…", "Retrying…") : L10n.t("重试", "Retry"), action: onRetry)
                .disabled(isManualReconnecting)
                .font(.system(size: 12, weight: .bold))
                .foregroundStyle(isManualReconnecting ? tint.opacity(0.6) : palette.blueAccent)
                .buttonStyle(.plain)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(tint.opacity(0.10))
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(tint.opacity(0.3), lineWidth: 1))
        .padding(.horizontal, 12)
        .padding(.bottom, 6)
    }
}

struct ReadAloudMiniBar: View {
    let isLoading: Bool
    let isPlaying: Bool
    let label: String?
    let palette: RokBotPalette
    let onTogglePause: () -> Void
    let onStop: () -> Void

    var body: some View {
        HStack(spacing: 10) {
            if isLoading {
                ProgressView()
                    .scaleEffect(0.75)
                    .tint(palette.blueAccent)
            } else {
                Image(systemName: isPlaying ? "speaker.wave.2.fill" : "speaker.wave.2")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(palette.blueAccent)
            }

            VStack(alignment: .leading, spacing: 1) {
                Text(isLoading
                     ? L10n.t("正在合成语音…", "Synthesizing audio…")
                     : (isPlaying ? L10n.t("正在朗读", "Reading aloud") : L10n.t("已暂停朗读", "Paused")))
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(palette.blueAccent)
                if let label, !label.isEmpty {
                    Text(label)
                        .font(.system(size: 12))
                        .foregroundStyle(palette.textSecondary)
                        .lineLimit(1)
                }
            }

            Spacer(minLength: 4)

            if !isLoading {
                Button(action: onTogglePause) {
                    Image(systemName: isPlaying ? "pause.fill" : "play.fill")
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(palette.textPrimary)
                        .frame(width: 30, height: 30)
                        .background(palette.bgSurface2)
                        .clipShape(Circle())
                }
                .buttonStyle(RokBotTactileButtonStyle())
                .accessibilityLabel(isPlaying ? L10n.t("暂停", "Pause") : L10n.t("继续", "Resume"))
            }

            Button(action: onStop) {
                Image(systemName: "xmark")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(palette.textSecondary)
                    .frame(width: 30, height: 30)
                    .background(palette.bgSurface2)
                    .clipShape(Circle())
            }
            .buttonStyle(RokBotTactileButtonStyle())
            .accessibilityLabel(L10n.t("停止朗读", "Stop reading aloud"))
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 7)
        .background(palette.bgCard)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(palette.border, lineWidth: 1))
        .shadow(color: palette.shadowAmbient, radius: 4, y: 2)
        .padding(.horizontal, 12)
        .padding(.bottom, 6)
    }
}

struct DictationPillBar: View {
    let level: Float
    let durationSec: TimeInterval
    let isPaused: Bool
    let isTranscribing: Bool
    let isHoldMode: Bool
    let isLockedMode: Bool
    let dragTranslation: CGSize
    let accentColor: Color
    let onAccentColor: Color
    let palette: RokBotPalette
    let onTogglePause: () -> Void
    let onCancel: () -> Void
    let onSend: () -> Void

    @State private var history: [Float] = Array(repeating: 0.14, count: 24)
    @State private var dotPulse = false

    private var isCancellingGesture: Bool {
        isHoldMode && dragTranslation.width <= -50
    }

    private var isLockHoverGesture: Bool {
        isHoldMode && dragTranslation.height <= -32 && dragTranslation.width > -45
    }

    var body: some View {
        HStack(spacing: 10) {
            if !isTranscribing {
                Button(action: onCancel) {
                    Image(systemName: isLockedMode ? "trash" : "xmark")
                        .font(.system(size: 13.5, weight: .bold))
                        .foregroundStyle(isCancellingGesture ? .white : (isLockedMode ? palette.danger : palette.textSecondary))
                        .frame(width: 34, height: 34)
                        .background(isCancellingGesture ? palette.danger : (isLockedMode ? palette.danger.opacity(0.12) : palette.bgSurface2))
                        .clipShape(Circle())
                }
                .buttonStyle(RokBotTactileButtonStyle())
                .accessibilityLabel(L10n.t("删除录音", "Delete recording"))
            } else {
                ProgressView()
                    .scaleEffect(0.78)
                    .frame(width: 34, height: 34)
            }

            VStack(alignment: .leading, spacing: 2) {
                if isTranscribing {
                    Text(L10n.t("正在识别语音…", "Transcribing…"))
                        .font(.system(size: 13.5, weight: .medium))
                        .foregroundStyle(palette.textSecondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                } else {
                    HStack(spacing: 7) {
                        Circle()
                            .fill(isPaused ? palette.textMuted : palette.danger)
                            .frame(width: 8, height: 8)
                            .scaleEffect(isPaused ? 1.0 : (dotPulse ? 1.18 : 0.78))
                            .opacity(isPaused ? 0.6 : (dotPulse ? 1.0 : 0.45))

                        HStack(spacing: 2.5) {
                            ForEach(Array(history.enumerated()), id: \.offset) { _, val in
                                Capsule(style: .continuous)
                                    .fill(isCancellingGesture ? palette.danger : (isPaused ? palette.textMuted : accentColor))
                                    .frame(width: 2.5, height: max(4, CGFloat(isPaused ? 0.14 : val) * 20))
                            }
                        }
                    }
                    .frame(height: 22)
                    .frame(maxWidth: .infinity, alignment: .leading)

                    if isHoldMode && !isLockedMode {
                        Text(
                            isCancellingGesture
                            ? L10n.t("松开取消", "Release to cancel")
                            : (isLockHoverGesture
                               ? L10n.t("继续上滑锁定免提", "Slide up to lock hands-free")
                               : L10n.t("← 左滑取消 · ↑ 上滑锁定", "← Slide to cancel · ↑ Slide up to lock"))
                        )
                        .font(.system(size: 10.5, weight: .medium))
                        .foregroundStyle(isCancellingGesture ? palette.danger : (isLockHoverGesture ? accentColor : palette.textMuted))
                    }
                }
            }

            Text(formatShortClock(durationSec))
                .font(.system(size: 12, weight: .semibold, design: .monospaced))
                .monospacedDigit()
                .foregroundStyle(isCancellingGesture ? palette.danger : palette.textSecondary)

            if !isTranscribing && isLockedMode {
                Button(action: onTogglePause) {
                    Image(systemName: isPaused ? "play.fill" : "pause.fill")
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(palette.textPrimary)
                        .frame(width: 34, height: 34)
                        .background(palette.bgSurface2)
                        .clipShape(Circle())
                }
                .buttonStyle(RokBotTactileButtonStyle())
                .accessibilityLabel(isPaused ? L10n.t("继续录音", "Resume recording") : L10n.t("暂停录音", "Pause recording"))

                Button(action: onSend) {
                    Image(systemName: "arrow.up")
                        .font(.system(size: 15, weight: .bold))
                        .foregroundStyle(onAccentColor)
                        .frame(width: 36, height: 36)
                        .background(accentColor)
                        .clipShape(Circle())
                }
                .buttonStyle(RokBotTactileButtonStyle())
                .accessibilityLabel(L10n.t("发送语音", "Send recording"))
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .frame(minHeight: 50)
        .background(
            ZStack {
                palette.bgCard
                if isCancellingGesture {
                    LinearGradient(
                        colors: [palette.danger.opacity(0.24), palette.danger.opacity(0.08)],
                        startPoint: .leading,
                        endPoint: .trailing
                    )
                }
            }
        )
        .clipShape(RoundedRectangle(cornerRadius: 25, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 25, style: .continuous)
                .stroke(isCancellingGesture ? palette.danger.opacity(0.75) : palette.glassStroke, lineWidth: isCancellingGesture ? 1.2 : 0.9)
        )
        .shadow(color: palette.shadowAmbient, radius: 6, y: 2)
        .onAppear {
            withAnimation(.easeInOut(duration: 0.72).repeatForever(autoreverses: true)) {
                dotPulse = true
            }
        }
        .onChange(of: level) { _, newLevel in
            guard !isPaused else { return }
            var next = history
            if !next.isEmpty { next.removeFirst() }
            next.append(max(0.12, newLevel))
            history = next
        }
    }
}

struct MentionAwareComposerTextView: UIViewRepresentable {
    @Binding var text: String
    @Binding var caretUTF16Offset: Int
    @Binding var hasMarkedText: Bool
    @Binding var isFocused: Bool
    @Binding var measuredHeight: CGFloat
    let maxVisibleLines: Int
    let accentColor: UIColor
    let textColor: UIColor
    let onTabAcceptGhost: () -> Bool

    func makeCoordinator() -> Coordinator {
        Coordinator(self)
    }

    func makeUIView(context: Context) -> ComposerUITextView {
        let tv = ComposerUITextView()
        tv.delegate = context.coordinator
        tv.onTabAcceptGhost = onTabAcceptGhost
        tv.backgroundColor = .clear
        tv.textContainerInset = UIEdgeInsets(top: 8, left: 0, bottom: 8, right: 0)
        tv.textContainer.lineFragmentPadding = 0
        tv.font = .systemFont(ofSize: RokBotType.inputSize)
        tv.textColor = textColor
        tv.tintColor = accentColor
        tv.isScrollEnabled = false
        tv.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        tv.setContentHuggingPriority(.defaultLow, for: .horizontal)
        applyHighlightedText(tv, text: text)
        return tv
    }

    func updateUIView(_ uiView: ComposerUITextView, context: Context) {
        context.coordinator.parent = self
        uiView.onTabAcceptGhost = onTabAcceptGhost
        uiView.tintColor = accentColor

        if uiView.markedTextRange == nil && hasMarkedText {
            DispatchQueue.main.async {
                if uiView.markedTextRange == nil && hasMarkedText {
                    hasMarkedText = false
                }
            }
        }
        if uiView.markedTextRange == nil && (uiView.text != text || context.coordinator.lastMaxVisibleLines != maxVisibleLines) {
            let desiredLoc = max(0, min(caretUTF16Offset, text.utf16.count))
            if uiView.text != text {
                applyHighlightedText(uiView, text: text)
                let clamped = NSRange(location: desiredLoc, length: 0)
                if uiView.selectedRange.location != clamped.location {
                    uiView.selectedRange = clamped
                }
            }
            context.coordinator.lastMaxVisibleLines = maxVisibleLines
        }

        if isFocused && !uiView.isFirstResponder {
            DispatchQueue.main.async {
                uiView.becomeFirstResponder()
            }
        } else if !isFocused && uiView.isFirstResponder {
            DispatchQueue.main.async {
                uiView.resignFirstResponder()
            }
        }

        let currentWidth = uiView.bounds.width
        let needsMeasure = context.coordinator.lastMeasuredText != text
            || abs(context.coordinator.lastMeasuredWidth - currentWidth) > 0.5
            || context.coordinator.lastMaxVisibleLines != maxVisibleLines
        if needsMeasure {
            context.coordinator.lastMeasuredText = text
            context.coordinator.lastMeasuredWidth = currentWidth
            DispatchQueue.main.async {
                recomputeHeight(uiView)
            }
        }
    }

    private static let mentionRegex = try? NSRegularExpression(pattern: "(?:^|(?<=[^A-Za-z0-9_]))@[\\p{L}\\p{N}._\\-]+")
    private static let slashRegex = try? NSRegularExpression(pattern: "(?:^|(?<=\\s))/[A-Za-z0-9_\\-:]+")

    private func recomputeHeight(_ uiView: UITextView) {
        let width = max(120, uiView.bounds.width > 10 ? uiView.bounds.width : 240)
        let fitting = uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height
        let lineHeight = UIFont.systemFont(ofSize: RokBotType.inputSize).lineHeight
        let insets = uiView.textContainerInset.top + uiView.textContainerInset.bottom
        let maxHeight = lineHeight * CGFloat(max(1, maxVisibleLines)) + insets
        let target = max(36, min(fitting, maxHeight))
        uiView.isScrollEnabled = fitting > maxHeight + 1
        if abs(measuredHeight - target) > 0.5 {
            measuredHeight = target
        }
    }

    private func applyHighlightedText(_ uiView: UITextView, text: String) {
        let font = UIFont.systemFont(ofSize: RokBotType.inputSize)
        if !text.contains("@") && !text.contains("/") {
            let prevRange = uiView.selectedRange
            uiView.font = font
            uiView.textColor = textColor
            if uiView.text != text {
                uiView.text = text
            }
            let len = (text as NSString).length
            let safeLoc = min(prevRange.location, len)
            let safeLen = min(prevRange.length, max(0, len - safeLoc))
            uiView.selectedRange = NSRange(location: safeLoc, length: safeLen)
            return
        }
        let boldFont = UIFont.systemFont(ofSize: RokBotType.inputSize, weight: .semibold)
        let attr = NSMutableAttributedString(
            string: text,
            attributes: [.font: font, .foregroundColor: textColor]
        )
        let ns = text as NSString
        let fullRange = NSRange(location: 0, length: ns.length)

        // Highlight @mention with email-safe boundary
        if let mentionRegex = Self.mentionRegex {
            for match in mentionRegex.matches(in: text, range: fullRange) {
                attr.addAttributes([.foregroundColor: accentColor, .font: boldFont], range: match.range)
            }
        }
        // Highlight /skill at line start or after whitespace
        if let slashRegex = Self.slashRegex {
            for match in slashRegex.matches(in: text, range: fullRange) {
                attr.addAttributes([.foregroundColor: accentColor, .font: boldFont], range: match.range)
            }
        }

        let prevRange = uiView.selectedRange
        uiView.attributedText = attr
        let safeLoc = min(prevRange.location, ns.length)
        let safeLen = min(prevRange.length, max(0, ns.length - safeLoc))
        uiView.selectedRange = NSRange(location: safeLoc, length: safeLen)
    }

    final class ComposerUITextView: UITextView {
        var onTabAcceptGhost: (() -> Bool)?

        override var keyCommands: [UIKeyCommand]? {
            [
                UIKeyCommand(input: "\t", modifierFlags: [], action: #selector(handleTabKey))
            ]
        }

        @objc private func handleTabKey() {
            _ = onTabAcceptGhost?()
        }
    }

    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: MentionAwareComposerTextView
        var lastMaxVisibleLines: Int = 4
        var lastMeasuredText: String = "\u{0}"
        var lastMeasuredWidth: CGFloat = -1

        init(_ parent: MentionAwareComposerTextView) {
            self.parent = parent
            self.lastMaxVisibleLines = parent.maxVisibleLines
        }

        func textViewDidBeginEditing(_ textView: UITextView) {
            if !parent.isFocused {
                parent.isFocused = true
            }
        }

        func textViewDidEndEditing(_ textView: UITextView) {
            if parent.hasMarkedText {
                parent.hasMarkedText = false
            }
            if parent.isFocused {
                parent.isFocused = false
            }
        }

        func textViewDidChange(_ textView: UITextView) {
            let composing = textView.markedTextRange != nil
            if parent.hasMarkedText != composing {
                parent.hasMarkedText = composing
            }
            guard !composing else {
                parent.caretUTF16Offset = textView.selectedRange.location
                parent.recomputeHeight(textView)
                return
            }
            let current = textView.text ?? ""
            if parent.text != current {
                parent.text = current
            }
            parent.caretUTF16Offset = textView.selectedRange.location
            parent.applyHighlightedText(textView, text: current)
            parent.recomputeHeight(textView)
        }

        func textViewDidChangeSelection(_ textView: UITextView) {
            let composing = textView.markedTextRange != nil
            if parent.hasMarkedText != composing {
                DispatchQueue.main.async {
                    self.parent.hasMarkedText = composing
                }
            }
            let loc = textView.selectedRange.location
            if parent.caretUTF16Offset != loc {
                DispatchQueue.main.async {
                    self.parent.caretUTF16Offset = loc
                }
            }
        }
    }
}

struct FullScreenMessageReaderSheet: View {
    let entry: TranscriptEntry
    let knownBots: [AgentSummary]
    let onTapBot: (AgentSummary) -> Void
    let onOpenDeepLink: (URL) -> Void
    let onReadAloud: () -> Void

    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme
    @State private var copied = false

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        NavigationStack {
            ScrollView {
                MarkdownRenderer(
                    text: entry.content ?? "",
                    textColor: p.textPrimary,
                    accentColor: p.blueAccent,
                    surfaceColor: p.bgSurface2,
                    borderColor: p.border,
                    knownBots: knownBots,
                    onTapBotMention: onTapBot,
                    onOpenDeepLink: onOpenDeepLink
                )
                .padding(18)
            }
            .background(p.bgPaper.ignoresSafeArea())
            .navigationTitle(L10n.t("全屏阅读", "Message Reader"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L10n.t("关闭", "Close")) { dismiss() }
                }
                ToolbarItemGroup(placement: .topBarTrailing) {
                    if entry.role != "user" {
                        Button {
                            RokBotHaptics.lightClick()
                            onReadAloud()
                        } label: {
                            Image(systemName: "speaker.wave.2")
                        }
                    }
                    Button {
                        RokBotHaptics.confirm()
                        UIPasteboard.general.string = entry.content ?? ""
                        copied = true
                    } label: {
                        Image(systemName: copied ? "checkmark" : "doc.on.doc")
                    }
                }
            }
        }
    }
}

struct MultiSelectForwardTargetSheet: View {
    let agents: [AgentSummary]
    let globalStyle: BotAvatarStyle
    let http: RokBotHTTPClient
    let memberAvatars: (AgentSummary) -> [AgentSummary]
    let onPick: (AgentSummary) -> Void

    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                ForEach(agents) { target in
                    Button {
                        RokBotHaptics.lightClick()
                        onPick(target)
                    } label: {
                        HStack(spacing: 12) {
                            AgentAvatarView(
                                agent: target,
                                members: memberAvatars(target),
                                size: 40,
                                globalStyle: globalStyle,
                                http: http
                            )
                            VStack(alignment: .leading, spacing: 2) {
                                Text(target.name)
                                    .font(.system(size: 16, weight: .semibold))
                                    .foregroundStyle(.primary)
                                if !target.title.isEmpty {
                                    Text(target.title)
                                        .font(.system(size: 13))
                                        .foregroundStyle(.secondary)
                                        .lineLimit(1)
                                }
                            }
                        }
                        .padding(.vertical, 4)
                    }
                }
            }
            .navigationTitle(L10n.t("转发给…", "Forward to…"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L10n.t("取消", "Cancel")) { dismiss() }
                }
            }
        }
    }
}

