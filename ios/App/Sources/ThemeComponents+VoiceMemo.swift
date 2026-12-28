import AVFoundation
import RokBotCore
import SwiftUI
import UIKit

// MARK: - Option A Voice Memo Pellet & Audio Now Playing & FileKindIcon

enum VoiceMemoTranscriptState: Equatable {
    case loading
    case ready(String)
    case failed(String)
    case gone
}

@MainActor
@Observable
final class VoiceMemoPlaybackCoordinator {
    static let shared = VoiceMemoPlaybackCoordinator()

    private(set) var activeMemoId: String?
    var autoAdvanceEnabled: Bool = false

    private struct Registration {
        let id: String
        var pause: () -> Void
        var play: () -> Void
    }

    private var entries: [Registration] = []

    func register(id: String, pause: @escaping () -> Void, play: @escaping () -> Void) {
        if let idx = entries.firstIndex(where: { $0.id == id }) {
            entries[idx].pause = pause
            entries[idx].play = play
        } else {
            entries.append(Registration(id: id, pause: pause, play: play))
        }
    }

    func unregister(id: String) {
        entries.removeAll { $0.id == id }
        if activeMemoId == id {
            activeMemoId = nil
        }
    }

    func activate(id: String) {
        if let current = activeMemoId, current != id,
           let match = entries.first(where: { $0.id == current }) {
            match.pause()
        }
        activeMemoId = id
    }

    func deactivate(id: String) {
        if activeMemoId == id {
            activeMemoId = nil
        }
    }

    func claimAutoPlayIfIdle(id: String) -> Bool {
        guard autoAdvanceEnabled, activeMemoId == nil else {
            return false
        }
        activeMemoId = id
        return true
    }

    func handleEnded(id: String) {
        let wasActive = activeMemoId == id
        if wasActive {
            activeMemoId = nil
        }
        guard wasActive,
              autoAdvanceEnabled,
              let idx = entries.firstIndex(where: { $0.id == id }),
              idx + 1 < entries.count else {
            return
        }
        let next = entries[idx + 1]
        next.play()
    }
}

@MainActor
@Observable
final class VoiceMemoLivePlaybackState {
    var currentTime: Double = 0
    var duration: Double = 0
    var isPlaying: Bool = false
    var seekHandler: ((Double) -> Void)?
    var togglePlayHandler: (() -> Void)?

    var progress: Double {
        guard duration > 0 else { return 0 }
        return min(1.0, max(0.0, currentTime / duration))
    }
}

struct KaraokeFlowLayout: Layout {
    var horizontalSpacing: CGFloat = 4
    var verticalSpacing: CGFloat = 6

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let maxWidth = proposal.width ?? .infinity
        var x: CGFloat = 0
        var y: CGFloat = 0
        var rowHeight: CGFloat = 0

        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if x > 0 && x + size.width > maxWidth {
                x = 0
                y += rowHeight + verticalSpacing
                rowHeight = 0
            }
            x += size.width + horizontalSpacing
            rowHeight = max(rowHeight, size.height)
        }
        return CGSize(width: maxWidth.isFinite ? maxWidth : x, height: y + rowHeight)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX
        var y = bounds.minY
        var rowHeight: CGFloat = 0

        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if x > bounds.minX && x + size.width > bounds.maxX {
                x = bounds.minX
                y += rowHeight + verticalSpacing
                rowHeight = 0
            }
            subview.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
            x += size.width + horizontalSpacing
            rowHeight = max(rowHeight, size.height)
        }
    }
}

struct VoiceMemoTranscriptSheet: View {
    let att: AttachmentRef?
    let agentId: String
    let http: RokBotHTTPClient
    var initialTranscript: String? = nil
    var durationSeconds: Double? = nil
    var playback: VoiceMemoLivePlaybackState? = nil
    var onTranscriptResolved: ((String) -> Void)? = nil

    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme

    @State private var state: VoiceMemoTranscriptState = .loading
    @State private var copied = false
    @State private var loadAttempt = 0

    private var resolvedMimeType: String {
        if let mime = att?.mimeType?.trimmingCharacters(in: .whitespacesAndNewlines), !mime.isEmpty {
            return mime
        }
        let ext = URL(fileURLWithPath: att?.name ?? "memo.wav").pathExtension.lowercased()
        switch ext {
        case "mp3": return "audio/mpeg"
        case "m4a": return "audio/mp4"
        case "ogg": return "audio/ogg"
        case "aac": return "audio/aac"
        default: return "audio/wav"
        }
    }

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        NavigationStack {
            Group {
                switch state {
                case .loading:
                    VStack(spacing: 14) {
                        ProgressView()
                            .controlSize(.regular)
                        Text(L10n.t("正在转写语音…", "Transcribing voice memo…"))
                            .font(.system(size: 14, weight: .medium))
                            .foregroundStyle(p.textSecondary)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)

                case .ready(let text):
                    let segments = KaraokeTranscriptSegmenter.segment(text)
                    let activeIndex = KaraokeTranscriptSegmenter.activeSegmentIndex(
                        in: segments,
                        progress: playback?.progress ?? 0
                    )
                    VStack(spacing: 0) {
                        if let playback {
                            HStack(spacing: 12) {
                                Button {
                                    RokBotHaptics.tick()
                                    playback.togglePlayHandler?()
                                } label: {
                                    Image(systemName: playback.isPlaying ? "pause.circle.fill" : "play.circle.fill")
                                        .font(.system(size: 28))
                                        .foregroundStyle(p.accent)
                                }
                                .buttonStyle(.plain)
                                .accessibilityLabel(playback.isPlaying ? L10n.t("暂停", "Pause") : L10n.t("播放", "Play"))

                                VStack(alignment: .leading, spacing: 4) {
                                    ProgressView(value: playback.progress)
                                        .tint(p.accent)
                                    HStack {
                                        Text(Self.formatClock(playback.currentTime))
                                        Spacer()
                                        Text(Self.formatClock(max(playback.duration, durationSeconds ?? 0)))
                                    }
                                    .font(.system(size: 11, design: .monospaced))
                                    .foregroundStyle(p.textMuted)
                                }
                            }
                            .padding(.horizontal, 18)
                            .padding(.vertical, 10)
                            .background(p.bgSurface2.opacity(0.65))

                            Divider()
                                .overlay(p.borderSubtle)
                        }

                        ScrollView {
                            if !segments.isEmpty {
                                KaraokeFlowLayout(horizontalSpacing: 3, verticalSpacing: 6) {
                                    ForEach(segments) { seg in
                                        let isActive = activeIndex == seg.id
                                        let isSpoken = activeIndex.map { seg.id < $0 } ?? false
                                        Button {
                                            RokBotHaptics.tick()
                                            playback?.seekHandler?(seg.startRatio)
                                        } label: {
                                            Text(seg.text)
                                                .font(.system(size: 17, weight: isActive ? .semibold : .regular))
                                                .foregroundStyle(
                                                    isActive
                                                        ? p.accentText
                                                        : (isSpoken ? p.textPrimary : (playback != nil ? p.textSecondary : p.textPrimary))
                                                )
                                                .padding(.horizontal, isActive ? 5 : 1)
                                                .padding(.vertical, 2)
                                                .background(
                                                    RoundedRectangle(cornerRadius: 6, style: .continuous)
                                                        .fill(isActive ? p.accent : Color.clear)
                                                )
                                        }
                                        .buttonStyle(.plain)
                                        .disabled(playback?.seekHandler == nil)
                                    }
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(18)
                            } else {
                                MarkdownRenderer(
                                    text: text,
                                    textColor: p.textPrimary,
                                    accentColor: p.accent,
                                    surfaceColor: p.bgCard,
                                    borderColor: p.border
                                )
                                .textSelection(.enabled)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(18)
                            }
                        }
                        Divider()
                            .overlay(p.borderSubtle)
                        HStack {
                            Spacer()
                            Button {
                                RokBotHaptics.confirm()
                                UIPasteboard.general.string = text
                                withAnimation(RokBotMotion.tactile) {
                                    copied = true
                                }
                                Task {
                                    try? await Task.sleep(nanoseconds: 1_500_000_000)
                                    await MainActor.run {
                                        withAnimation(RokBotMotion.tactile) {
                                            copied = false
                                        }
                                    }
                                }
                            } label: {
                                Label(
                                    copied ? L10n.t("已复制", "Copied") : L10n.t("复制", "Copy"),
                                    systemImage: copied ? "checkmark" : "doc.on.doc"
                                )
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundStyle(p.accentText)
                                .padding(.horizontal, 18)
                                .frame(height: 40)
                                .background(p.accent)
                                .clipShape(Capsule())
                            }
                            .buttonStyle(RokBotTactileButtonStyle())
                            Spacer()
                        }
                        .padding(.vertical, 12)
                        .background(p.bgPaper)
                    }

                case .failed(let message):
                    VStack(spacing: 14) {
                        Image(systemName: "exclamationmark.triangle")
                            .font(.system(size: 32, weight: .light))
                            .foregroundStyle(p.danger)
                        Text(L10n.t("转写失败", "Transcription failed"))
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundStyle(p.textPrimary)
                        Text(message)
                            .font(.system(size: 13))
                            .foregroundStyle(p.textSecondary)
                            .multilineTextAlignment(.center)
                            .padding(.horizontal, 28)
                        Button {
                            RokBotHaptics.lightClick()
                            loadAttempt += 1
                        } label: {
                            Label(L10n.t("重试", "Retry"), systemImage: "arrow.clockwise")
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundStyle(p.accentText)
                                .padding(.horizontal, 20)
                                .frame(height: 40)
                                .background(p.accent)
                                .clipShape(Capsule())
                        }
                        .buttonStyle(RokBotTactileButtonStyle())
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)

                case .gone:
                    VStack(spacing: 12) {
                        Image(systemName: "waveform.slash")
                            .font(.system(size: 34, weight: .light))
                            .foregroundStyle(p.textMuted)
                        Text(L10n.t("语音文件已不可用", "Voice memo unavailable"))
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundStyle(p.textPrimary)
                        Text(L10n.t("该语音文件已过期或已被清理，无法读取文字记录。", "This voice memo has expired or was removed and cannot be transcribed."))
                            .font(.system(size: 13))
                            .foregroundStyle(p.textSecondary)
                            .multilineTextAlignment(.center)
                            .padding(.horizontal, 32)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .background(p.bgPaper.ignoresSafeArea())
            .navigationTitle(transcriptNavigationTitle)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L10n.t("关闭", "Close")) { dismiss() }
                }
            }
            .task(id: loadAttempt) {
                await loadTranscript()
            }
        }
    }

    private static func formatClock(_ seconds: Double) -> String {
        let total = max(0, Int(seconds.rounded()))
        return String(format: "%d:%02d", total / 60, total % 60)
    }

    private var transcriptNavigationTitle: String {
        if let dur = durationSeconds, dur > 0 {
            let total = Int(dur.rounded())
            let m = total / 60
            let s = total % 60
            let clock = String(format: "%d:%02d", m, s)
            return L10n.t("语音转文字 · \(clock)", "Voice Transcript · \(clock)")
        }
        return L10n.t("语音转文字", "Voice Transcript")
    }

    private func loadTranscript() async {
        if let preset = initialTranscript?.trimmingCharacters(in: .whitespacesAndNewlines), !preset.isEmpty {
            state = .ready(preset)
            return
        }
        guard let att else {
            state = .gone
            return
        }
        state = .loading

        do {
            let audioData: Data
            if let dataUrl = att.dataUrl?.trimmingCharacters(in: .whitespacesAndNewlines),
               !dataUrl.isEmpty,
               let comma = dataUrl.firstIndex(of: ","),
               let decoded = Data(base64Encoded: String(dataUrl[dataUrl.index(after: comma)...])) {
                audioData = decoded
            } else {
                guard let spec = await resolveAttachmentStreamRequest(att: att, agentId: agentId, http: http) else {
                    state = .gone
                    return
                }
                var req = URLRequest(url: spec.url)
                spec.headers.forEach { req.setValue($1, forHTTPHeaderField: $0) }
                let (data, response) = try await URLSession.shared.data(for: req)
                if let httpResp = response as? HTTPURLResponse {
                    if httpResp.statusCode == 404 || httpResp.statusCode == 410 {
                        state = .gone
                        return
                    }
                    if !(200..<300).contains(httpResp.statusCode) {
                        state = .failed(RokBotError.defaultMessage(for: httpResp.statusCode))
                        return
                    }
                }
                guard !data.isEmpty else {
                    state = .gone
                    return
                }
                audioData = data
            }

            let transcript = try await http.transcribeAudio(
                wavBase64: audioData.base64EncodedString(),
                mimeType: resolvedMimeType
            )
            let clean = transcript.trimmingCharacters(in: .whitespacesAndNewlines)
            if clean.isEmpty {
                state = .failed(L10n.t("未识别到语音内容", "No speech recognized"))
            } else {
                onTranscriptResolved?(clean)
                state = .ready(clean)
            }
        } catch let err as RokBotError {
            if err.statusCode == 404 || err.statusCode == 410 {
                state = .gone
            } else {
                state = .failed(err.localizedDescription)
            }
        } catch {
            state = .failed(error.localizedDescription)
        }
    }
}

@MainActor
enum VoiceMemoTranscriptCache {
    private static var entries: [String: String] = [:]

    static func get(_ key: String) -> String? {
        entries[key]
    }

    static func set(_ key: String, value: String) {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        if entries.count > 256 {
            entries.removeAll(keepingCapacity: true)
        }
        entries[key] = trimmed
    }
}

enum InlineVoiceMemoTranscriptState: Equatable {
    case idle
    case loading
    case ready(String)
    case gone
    case failed(String)
}

/// Option A borderless 26pt `VoiceMemoPellet` matching Android `AudioWaveformBubble`:
/// - `38pt` ghost play button (`textPrimary`)
/// - Single `Canvas` dual-tone waveform (tap toggles inline transcript card, horizontal drag scrubs)
/// - Vertical speed (`1×/1.5×/2×`) + countdown stack (monochrome)
/// - Inline expandable 16pt `bgSurface2.opacity(0.72)` transcript card (4 states: loading / ready+karaoke+copy / gone / failed+retry)
struct VoiceMemoPellet: View {
    let att: AttachmentRef?
    let agentId: String
    var entryId: String? = nil
    let isUser: Bool
    let http: RokBotHTTPClient
    let palette: RokBotPalette
    var fallbackTranscript: String? = nil
    var onLongPress: (() -> Void)? = nil

    @State private var player: AVPlayer?
    @State private var isPlaying = false
    @State private var isLoading = false
    @State private var waitingForSynthesis = false
    @State private var sawSynthesizing = false
    @State private var suppressedAutoPlay = false
    @State private var pendingSeekAfterSynthesis: Double? = nil
    @State private var synthPulse = false
    @State private var autoExpandedForFailure = false
    @State private var loadError: String? = nil
    @State private var currentTime: Double = 0
    @State private var duration: Double = 0
    @State private var speed: Float = 1.0
    @State private var timeObserver: Any?
    @State private var isScrubbing = false
    @State private var scrubFraction: Double = 0
    @State private var inlineTranscriptOpen = false
    @State private var transcriptState: InlineVoiceMemoTranscriptState = .idle
    @State private var transcriptReloadNonce: Int = 0
    @State private var copiedTranscript = false
    @State private var cachedTranscript: String? = nil
    @State private var tempSynthURL: URL? = nil
    @State private var livePlayback = VoiceMemoLivePlaybackState()
    @State private var fallbackInstanceId = UUID().uuidString
    private var coordinator: VoiceMemoPlaybackCoordinator { VoiceMemoPlaybackCoordinator.shared }

    private var memoId: String {
        if let eid = entryId?.trimmingCharacters(in: .whitespacesAndNewlines), !eid.isEmpty {
            return eid
        }
        return att?.id ?? att?.path ?? att?.dataUrl ?? fallbackInstanceId
    }

    private var hasAudioFile: Bool {
        if let p = att?.path?.trimmingCharacters(in: .whitespacesAndNewlines), !p.isEmpty {
            return true
        }
        if let d = att?.dataUrl?.trimmingCharacters(in: .whitespacesAndNewlines), !d.isEmpty {
            return true
        }
        return false
    }

    private var isSynthesizing: Bool {
        !hasAudioFile && att?.audioStatus?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "synthesizing"
    }

    private var isSynthesisFailed: Bool {
        !hasAudioFile && att?.audioStatus?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "failed"
    }

    private var transcriptCacheKey: String {
        "\(agentId):\(att?.path ?? att?.name ?? memoId)"
    }

    private var resolvedMimeType: String {
        if let mime = att?.mimeType?.trimmingCharacters(in: .whitespacesAndNewlines), !mime.isEmpty {
            return mime
        }
        return "audio/mp4"
    }

    private var resolvedPresetTranscript: String? {
        if let cached = cachedTranscript?.trimmingCharacters(in: .whitespacesAndNewlines), !cached.isEmpty {
            return cached
        }
        if let mem = VoiceMemoTranscriptCache.get(transcriptCacheKey) {
            return mem
        }
        if let t = att?.transcript?.trimmingCharacters(in: .whitespacesAndNewlines), !t.isEmpty {
            return t
        }
        if let f = fallbackTranscript?.trimmingCharacters(in: .whitespacesAndNewlines), !f.isEmpty {
            return f
        }
        return nil
    }

    private func waveformAmplitude(index: Int, total: Int) -> CGFloat {
        if let peaks = att?.peaks, !peaks.isEmpty {
            let pos = total > 1
                ? Double(index) / Double(total - 1) * Double(peaks.count - 1)
                : 0.0
            let sample = peaks[min(peaks.count - 1, max(0, Int(pos.rounded())))]
            return CGFloat(min(1.0, max(0.14, sample)))
        }
        let seedKey: String = {
            if let eid = entryId?.trimmingCharacters(in: .whitespacesAndNewlines), !eid.isEmpty {
                return eid
            }
            return att?.name ?? fallbackTranscript ?? "voice-memo"
        }()
        let seed = seedKey.unicodeScalars.reduce(0) { ($0 &* 31) &+ Int($1.value) }
        let phase = Double(index) * 0.58 + Double(abs(seed % 97)) * 0.13
        let harmonic = (sin(phase) * 0.5 + 0.5) * 0.55 + (cos(phase * 1.7 + 0.8) * 0.5 + 0.5) * 0.45
        return CGFloat(min(1.0, max(0.14, harmonic)))
    }

    private var speedLabel: String {
        if abs(speed - 1.5) < 0.05 { return "1.5×" }
        if abs(speed - 2.0) < 0.05 { return "2×" }
        return "1×"
    }

    private var liveProgress: Double {
        guard duration > 0.0 else { return 0.0 }
        let ratio: Double = currentTime / duration
        return min(Double(1.0), max(Double(0.0), ratio))
    }

    private var displayProgress: Double {
        isScrubbing ? scrubFraction : liveProgress
    }

    private var remainingDuration: Double {
        let elapsed: Double = (isScrubbing && duration > 0.0) ? (scrubFraction * duration) : currentTime
        return max(Double(0.0), duration - elapsed)
    }

    private var isSpeedActive: Bool {
        abs(Double(speed) - 1.0) > 0.05
    }

    private func autoExpandTranscriptIfFailed() {
        if isSynthesisFailed, let txt = resolvedPresetTranscript, !txt.isEmpty {
            if !autoExpandedForFailure {
                autoExpandedForFailure = true
                transcriptState = .ready(txt)
                inlineTranscriptOpen = true
            }
        } else if !isSynthesisFailed {
            autoExpandedForFailure = false
        }
    }

    private func handleVoiceMemoAppear() {
        coordinator.register(
            id: memoId,
            pause: {
                waitingForSynthesis = false
                player?.pause()
                isPlaying = false
            },
            play: {
                Task {
                    if !isPlaying {
                        await togglePlayback()
                    }
                }
            }
        )
        if isSynthesizing {
            sawSynthesizing = true
        }
        if isSynthesisFailed {
            let detail = att?.audioError?.trimmingCharacters(in: .whitespacesAndNewlines)
            loadError = (detail?.isEmpty == false) ? detail : L10n.t("语音合成失败", "Voice synthesis failed")
        }
        autoExpandTranscriptIfFailed()
        livePlayback.duration = duration
        livePlayback.seekHandler = { fraction in
            Task { await seek(fraction: fraction) }
        }
        livePlayback.togglePlayHandler = {
            Task { await togglePlayback() }
        }
    }

    private func preloadVoiceMemoDuration() async {
        if hasAudioFile && player == nil {
            if let ms = att?.durationMs, ms > 0 {
                duration = ms / 1000.0
                return
            }
            await ChatScrollActivityMonitor.shared.waitUntilScrollSettles(settleNs: 140_000_000)
            guard !Task.isCancelled else { return }
            await preloadDurationIfNeeded()
            return
        }
        if duration <= 0, let ms = att?.durationMs, ms > 0 {
            duration = ms / 1000.0
        } else if duration <= 0, let txt = resolvedPresetTranscript, !txt.isEmpty {
            duration = TranscriptEntry.estimateSpokenDurationMs(txt) / 1000.0
        }
        if duration <= 0 {
            await ChatScrollActivityMonitor.shared.waitUntilScrollSettles(settleNs: 140_000_000)
            guard !Task.isCancelled else { return }
            await preloadDurationIfNeeded()
        }
    }

    var body: some View {
        voiceMemoContent(
            displayProgress: displayProgress,
            remaining: remainingDuration,
            speedActive: isSpeedActive
        )
        .task(id: "\(inlineTranscriptOpen)|\(transcriptReloadNonce)") {
            guard inlineTranscriptOpen else { return }
            await loadInlineTranscriptIfNeeded()
        }
        .onAppear(perform: handleVoiceMemoAppear)
        .onChange(of: currentTime) { _, newTime in
            livePlayback.currentTime = newTime
        }
        .onChange(of: duration) { _, newDur in
            livePlayback.duration = newDur
        }
        .onChange(of: isPlaying) { _, playing in
            livePlayback.isPlaying = playing
        }
        .onChange(of: hasAudioFile) { _, ready in
            guard ready else { return }
            if player == nil, let ms = att?.durationMs, ms > 0 {
                duration = ms / 1000.0
            }
            let wasSynthesizing = sawSynthesizing
            sawSynthesizing = false
            let wasSuppressed = suppressedAutoPlay
            suppressedAutoPlay = false
            let wasWaiting = waitingForSynthesis
            let claimedAutoPlay =
                !wasWaiting &&
                !isUser &&
                wasSynthesizing &&
                !wasSuppressed &&
                coordinator.claimAutoPlayIfIdle(id: memoId)
            guard wasWaiting || claimedAutoPlay else { return }
            let queuedSeek = pendingSeekAfterSynthesis
            pendingSeekAfterSynthesis = nil
            waitingForSynthesis = false
            Task {
                if wasWaiting {
                    coordinator.activate(id: memoId)
                }
                guard let p = await ensurePlayerLoaded() else {
                    coordinator.deactivate(id: memoId)
                    return
                }
                if let frac = queuedSeek {
                    let effDur = duration > 0 ? duration : (p.currentItem?.duration.seconds ?? 0)
                    if effDur.isFinite, effDur > 0 {
                        let targetSec = max(0, min(effDur, frac * effDur))
                        await p.seek(to: CMTime(seconds: targetSec, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero)
                        currentTime = targetSec
                    }
                }
                p.playImmediately(atRate: speed)
                isPlaying = true
            }
        }
        .onChange(of: att?.audioStatus) { _, _ in
            if isSynthesisFailed {
                sawSynthesizing = false
                suppressedAutoPlay = false
                waitingForSynthesis = false
                coordinator.deactivate(id: memoId)
                let detail = att?.audioError?.trimmingCharacters(in: .whitespacesAndNewlines)
                loadError = (detail?.isEmpty == false) ? detail : L10n.t("语音合成失败", "Voice synthesis failed")
            } else if isSynthesizing {
                sawSynthesizing = true
                loadError = nil
            }
            autoExpandTranscriptIfFailed()
        }
        .task(id: isSynthesizing) {
            if isSynthesizing {
                sawSynthesizing = true
                withAnimation(.easeInOut(duration: 0.9).repeatForever(autoreverses: true)) {
                    synthPulse = true
                }
            } else {
                withAnimation(.easeOut(duration: 0.15)) {
                    synthPulse = false
                }
            }
        }
        .task(id: att?.path ?? att?.id ?? fallbackTranscript ?? "") {
            await preloadVoiceMemoDuration()
        }
        .onDisappear {
            coordinator.unregister(id: memoId)
            cleanupPlayer()
        }
    }

    private func voiceMemoContent(displayProgress: Double, remaining: Double, speedActive: Bool) -> some View {
        VStack(alignment: isUser ? .trailing : .leading, spacing: 4) {
            HStack(spacing: 8) {
                playToggleButton
                waveformScrubberView(displayProgress: displayProgress)
                speedAndDurationStack(remaining: remaining, speedActive: speedActive)
            }
            .padding(.leading, 9)
            .padding(.trailing, 13)
            .padding(.vertical, 9)
            .frame(maxWidth: 304)
            .background(palette.bgCard)
            .clipShape(RoundedRectangle(cornerRadius: 26, style: .continuous))
            .contentShape(Rectangle())

            if inlineTranscriptOpen {
                inlineTranscriptCard(displayProgress: displayProgress)
                    .frame(maxWidth: 304, alignment: .leading)
                    .transition(.opacity.combined(with: .scale(scale: 0.98, anchor: .top)))
            }

            if isPlaying || coordinator.activeMemoId == memoId {
                autoAdvanceToggleRow
            }

            if let loadError, !loadError.isEmpty {
                loadErrorButton()
            }
        }
    }

    private var playToggleButton: some View {
        Button {
            RokBotHaptics.tick()
            Task { await togglePlayback() }
        } label: {
            ZStack {
                Color.clear
                    .frame(width: 38, height: 38)
                    .contentShape(Circle())
                if isLoading || waitingForSynthesis {
                    ProgressView()
                        .scaleEffect(0.72)
                        .tint(palette.textPrimary)
                } else {
                    Image(systemName: isPlaying ? "pause.fill" : "play.fill")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(palette.textPrimary)
                        .offset(x: isPlaying ? 0 : 1)
                }
            }
        }
        .buttonStyle(RokBotTactileButtonStyle(pressedScale: 0.90))
        .accessibilityLabel(isPlaying ? L10n.t("暂停语音", "Pause audio") : L10n.t("播放语音", "Play audio"))
    }

    private func waveformScrubberView(displayProgress: Double) -> some View {
        Canvas { ctx, size in
            let barW: CGFloat = 2.0
            let gap: CGFloat = 2.0
            let step = barW + gap
            let barCount = max(12, min(72, Int((size.width + gap) / step)))
            let totalW = CGFloat(barCount) * barW + CGFloat(max(0, barCount - 1)) * gap
            let startX = max(0, (size.width - totalW) * 0.5)
            let maxBarH = size.height
            let minBarH: CGFloat = 3.0
            let activeColor = palette.textPrimary
            let idleColor = palette.textPrimary.opacity(0.35)

            for idx in 0..<barCount {
                let amp = waveformAmplitude(index: idx, total: barCount)
                let h = max(minBarH, amp * maxBarH)
                let x = startX + CGFloat(idx) * step
                let y = (size.height - h) * 0.5
                let rect = CGRect(x: x, y: y, width: barW, height: h)
                let path = Path(roundedRect: rect, cornerRadius: barW * 0.5)
                let frac = Double(idx + 1) / Double(barCount)
                let lit = frac <= displayProgress + 0.001
                ctx.fill(path, with: .color(lit ? activeColor : idleColor))
            }
        }
        .frame(minWidth: 120, maxWidth: .infinity)
        .frame(height: isScrubbing ? 24 : 20)
        .frame(height: 38)
        .opacity(isSynthesizing ? (synthPulse ? 0.42 : 0.92) : 1.0)
        .contentShape(Rectangle())
        .overlay {
            HorizontalScrubOverlay(
                coordinator: nil,
                onScrubFraction: { frac in
                    if !isScrubbing {
                        isScrubbing = true
                        RokBotHaptics.tick()
                    }
                    scrubFraction = frac
                },
                onScrubEnded: { frac in
                    if isScrubbing {
                        isScrubbing = false
                        Task { await seek(fraction: frac) }
                    } else {
                        RokBotHaptics.tick()
                        withAnimation(.easeInOut(duration: 0.20)) {
                            inlineTranscriptOpen.toggle()
                        }
                    }
                }
            )
        }
        .accessibilityHint(L10n.t("点按展开语音文字，左右滑动定位进度", "Tap to expand transcript, drag to scrub"))
    }

    private func speedAndDurationStack(remaining: Double, speedActive: Bool) -> some View {
        VStack(alignment: .center, spacing: 1) {
            Button {
                RokBotHaptics.tick()
                let next: Float = abs(speed - 1.0) < 0.05 ? 1.5 : (abs(speed - 1.5) < 0.05 ? 2.0 : 1.0)
                withAnimation(.easeInOut(duration: 0.16)) {
                    speed = next
                }
                if isPlaying, let player {
                    player.rate = next
                }
            } label: {
                Text(speedLabel)
                    .font(.system(size: 11, weight: .semibold, design: .monospaced))
                    .monospacedDigit()
                    .foregroundStyle(palette.textPrimary)
                    .frame(minWidth: 38)
                    .padding(.vertical, 3)
                    .background(palette.textPrimary.opacity(speedActive ? 0.14 : 0.07))
                    .clipShape(Capsule())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(L10n.t("播放倍速 \(speedLabel)", "Playback speed \(speedLabel)"))

            if isSynthesizing {
                Text(L10n.t("合成中…", "Generating…"))
                    .font(.system(size: 10.5, weight: .regular))
                    .lineLimit(1)
                    .foregroundStyle(palette.textSecondary)
            } else {
                Text(!isSynthesisFailed && duration > 0 ? formatShortClock(remaining) : "--:--")
                    .font(.system(size: 11.5, weight: .regular))
                    .monospacedDigit()
                    .foregroundStyle(palette.textSecondary)
            }
        }
    }

    private var autoAdvanceToggleRow: some View {
        HStack(spacing: 6) {
            Button {
                RokBotHaptics.tick()
                withAnimation(.spring(response: 0.24, dampingFraction: 0.82)) {
                    coordinator.autoAdvanceEnabled.toggle()
                }
            } label: {
                HStack(spacing: 4) {
                    Image(systemName: coordinator.autoAdvanceEnabled ? "infinity.circle.fill" : "infinity.circle")
                        .font(.system(size: 11.5, weight: .semibold))
                    Text(L10n.t("自动连播下一条", "Auto-play next"))
                        .font(.system(size: 11, weight: .medium))
                }
                .foregroundStyle(coordinator.autoAdvanceEnabled ? palette.bgCard : palette.textSecondary)
                .padding(.horizontal, 10)
                .padding(.vertical, 4)
                .background(coordinator.autoAdvanceEnabled ? palette.textPrimary : palette.bgSurface2)
                .clipShape(Capsule())
            }
            .buttonStyle(.plain)
        }
    }

    private func loadErrorButton() -> some View {
        Button {
            RokBotHaptics.lightClick()
            self.loadError = nil
            Task {
                if isSynthesisFailed, let eid = entryId?.trimmingCharacters(in: .whitespacesAndNewlines), !eid.isEmpty {
                    await retrySynthesisAndPlay(entryId: eid)
                } else {
                    await togglePlayback()
                }
            }
        } label: {
            HStack(spacing: 5) {
                Image(systemName: "exclamationmark.triangle.fill")
                    .font(.system(size: 11))
                Text(
                    isSynthesisFailed
                        ? L10n.t("语音合成失败 · 点按重试", "Synthesis failed · Tap to retry")
                        : L10n.t("语音播放失败 · 点按重试", "Playback failed · Tap to retry")
                )
                    .font(.system(size: 11.5, weight: .medium))
            }
            .foregroundStyle(palette.danger)
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .background(palette.danger.opacity(0.10))
            .clipShape(Capsule())
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder
    private func inlineTranscriptCard(displayProgress: Double) -> some View {
        Group {
            switch transcriptState {
            case .idle, .loading:
                HStack(spacing: 8) {
                    ProgressView()
                        .scaleEffect(0.68)
                        .tint(palette.textMuted)
                    Text(L10n.t("正在转文字…", "Transcribing…"))
                        .font(.system(size: 12.5))
                        .foregroundStyle(palette.textMuted)
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 10)

            case .ready(let text):
                HStack(alignment: .top, spacing: 4) {
                    Text(karaokeAttributedTranscript(text: text, displayProgress: displayProgress))
                        .font(.system(size: 13.5))
                        .lineSpacing(4)
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)

                    Button {
                        UIPasteboard.general.string = text
                        RokBotHaptics.confirm()
                        withAnimation(.easeInOut(duration: 0.16)) {
                            copiedTranscript = true
                        }
                        Task {
                            try? await Task.sleep(for: .seconds(1.5))
                            copiedTranscript = false
                        }
                    } label: {
                        Image(systemName: copiedTranscript ? "checkmark" : "doc.on.doc")
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(copiedTranscript ? palette.textPrimary : palette.textSecondary)
                            .frame(width: 28, height: 28)
                            .contentShape(Circle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(L10n.t("复制文字", "Copy transcript"))
                }
                .padding(.leading, 12)
                .padding(.trailing, 6)
                .padding(.vertical, 8)

            case .gone:
                Text(L10n.t("语音文件已不可用", "Audio file unavailable"))
                    .font(.system(size: 12.5))
                    .foregroundStyle(palette.textMuted)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 9)

            case .failed(let message):
                HStack(spacing: 6) {
                    Text(message)
                        .font(.system(size: 12.5))
                        .foregroundStyle(palette.textMuted)
                        .lineLimit(2)
                        .frame(maxWidth: .infinity, alignment: .leading)

                    Button {
                        RokBotHaptics.tick()
                        transcriptReloadNonce += 1
                    } label: {
                        Image(systemName: "arrow.clockwise")
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(palette.textSecondary)
                            .frame(width: 28, height: 28)
                            .contentShape(Circle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(L10n.t("重试转文字", "Retry transcription"))
                }
                .padding(.leading, 12)
                .padding(.trailing, 6)
                .padding(.vertical, 7)
            }
        }
        .background(palette.bgSurface2.opacity(0.72))
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    private func karaokeAttributedTranscript(text: String, displayProgress: Double) -> AttributedString {
        guard isPlaying || isScrubbing || displayProgress > 0.001 else {
            var plain = AttributedString(text)
            plain.foregroundColor = palette.textPrimary
            return plain
        }
        let segments = KaraokeTranscriptSegmenter.segment(text)
        guard !segments.isEmpty else {
            var plain = AttributedString(text)
            plain.foregroundColor = palette.textPrimary
            return plain
        }
        var out = AttributedString()
        for (idx, seg) in segments.enumerated() {
            if idx > 0 { out.append(AttributedString(" ")) }
            var piece = AttributedString(seg.text)
            let spoken = displayProgress >= seg.startRatio
            piece.foregroundColor = spoken ? palette.textPrimary : palette.textSecondary
            piece.font = .system(size: 13.5, weight: spoken ? .medium : .regular)
            out.append(piece)
        }
        return out
    }

    private func loadInlineTranscriptIfNeeded() async {
        if let preset = resolvedPresetTranscript {
            transcriptState = .ready(preset)
            return
        }
        if case .ready = transcriptState, transcriptReloadNonce == 0 {
            return
        }
        guard let att else {
            transcriptState = .gone
            return
        }
        transcriptState = .loading
        do {
            let audioData: Data
            if let dataUrl = att.dataUrl?.trimmingCharacters(in: .whitespacesAndNewlines),
               !dataUrl.isEmpty,
               let comma = dataUrl.firstIndex(of: ","),
               let decoded = Data(base64Encoded: String(dataUrl[dataUrl.index(after: comma)...])) {
                audioData = decoded
            } else {
                guard let spec = await resolveAttachmentStreamRequest(att: att, agentId: agentId, http: http) else {
                    transcriptState = .gone
                    return
                }
                var req = URLRequest(url: spec.url)
                spec.headers.forEach { req.setValue($1, forHTTPHeaderField: $0) }
                let (data, response) = try await URLSession.shared.data(for: req)
                if let httpResp = response as? HTTPURLResponse {
                    if httpResp.statusCode == 404 || httpResp.statusCode == 410 {
                        transcriptState = .gone
                        return
                    }
                    if !(200..<300).contains(httpResp.statusCode) {
                        transcriptState = .failed(RokBotError.defaultMessage(for: httpResp.statusCode))
                        return
                    }
                }
                guard !data.isEmpty else {
                    transcriptState = .gone
                    return
                }
                audioData = data
            }

            let rawText = try await http.transcribeAudio(
                wavBase64: audioData.base64EncodedString(),
                mimeType: resolvedMimeType
            )
            let clean = rawText.trimmingCharacters(in: .whitespacesAndNewlines)
            if clean.isEmpty {
                transcriptState = .failed(L10n.t("未识别到语音内容", "No speech recognized"))
            } else {
                cachedTranscript = clean
                VoiceMemoTranscriptCache.set(transcriptCacheKey, value: clean)
                transcriptState = .ready(clean)
            }
        } catch let err as RokBotError {
            if err.statusCode == 404 || err.statusCode == 410 {
                transcriptState = .gone
            } else {
                transcriptState = .failed(err.localizedDescription)
            }
        } catch {
            transcriptState = .failed(error.localizedDescription)
        }
    }

    private func preloadDurationIfNeeded() async {
        guard let att, let spec = await resolveAttachmentStreamRequest(att: att, agentId: agentId, http: http) else { return }
        let options: [String: Any] = spec.headers.isEmpty ? [:] : ["AVURLAssetHTTPHeaderFieldsKey": spec.headers]
        let asset = AVURLAsset(url: spec.url, options: options)
        if let loaded = try? await asset.load(.duration), loaded.seconds.isFinite, loaded.seconds > 0 {
            duration = loaded.seconds
        }
    }

    private func ensurePlayerLoaded() async -> AVPlayer? {
        if let player { return player }
        if isSynthesizing {
            waitingForSynthesis = true
            return nil
        }
        isLoading = true
        loadError = nil
        defer { isLoading = false }

        let streamPlayer: AVPlayer
        if let att, let spec = await resolveAttachmentStreamRequest(att: att, agentId: agentId, http: http) {
            streamPlayer = makeStreamingAVPlayer(url: spec.url, headers: spec.headers)
        } else if let text = resolvedPresetTranscript, !text.isEmpty {
            do {
                let (data, _) = try await http.synthesizeSpeech(text: text, agentId: agentId)
                let url = FileManager.default.temporaryDirectory.appendingPathComponent("rokbot-vm-\(UUID().uuidString).mp3")
                try data.write(to: url)
                tempSynthURL = url
                streamPlayer = AVPlayer(url: url)
            } catch {
                loadError = error.localizedDescription
                return nil
            }
        } else {
            loadError = L10n.t("语音资源不可用", "Audio unavailable")
            return nil
        }

        if let item = streamPlayer.currentItem,
           let loaded = try? await item.asset.load(.duration),
           loaded.seconds.isFinite, loaded.seconds > 0 {
            duration = loaded.seconds
        }

        let obs = streamPlayer.addPeriodicTimeObserver(forInterval: CMTime(seconds: 0.08, preferredTimescale: 600), queue: .main) { time in
            Task { @MainActor in
                if !isScrubbing {
                    currentTime = time.seconds.isFinite ? max(0, time.seconds) : 0
                }
                if let itemDur = streamPlayer.currentItem?.duration.seconds, itemDur.isFinite, itemDur > 0 {
                    duration = itemDur
                    if isPlaying, currentTime >= itemDur - 0.06 {
                        isPlaying = false
                        streamPlayer.seek(to: .zero)
                        streamPlayer.pause()
                        currentTime = 0
                        coordinator.handleEnded(id: memoId)
                    }
                }
            }
        }
        timeObserver = obs
        player = streamPlayer
        return streamPlayer
    }

    private func retrySynthesisAndPlay(entryId: String) async {
        loadError = nil
        suppressedAutoPlay = false
        waitingForSynthesis = true
        coordinator.activate(id: memoId)
        do {
            try await http.retryVoiceMemo(agentId: agentId, entryId: entryId)
        } catch {
            waitingForSynthesis = false
            coordinator.deactivate(id: memoId)
            loadError = error.localizedDescription
        }
    }

    private func togglePlayback() async {
        if isSynthesizing {
            if waitingForSynthesis {
                suppressedAutoPlay = true
                waitingForSynthesis = false
                coordinator.deactivate(id: memoId)
            } else {
                loadError = nil
                suppressedAutoPlay = false
                waitingForSynthesis = true
                coordinator.activate(id: memoId)
            }
            return
        }
        if isSynthesisFailed, let eid = entryId?.trimmingCharacters(in: .whitespacesAndNewlines), !eid.isEmpty {
            await retrySynthesisAndPlay(entryId: eid)
            return
        }
        if let player {
            if isPlaying {
                player.pause()
                isPlaying = false
                coordinator.deactivate(id: memoId)
            } else {
                coordinator.activate(id: memoId)
                loadError = nil
                player.playImmediately(atRate: speed)
                isPlaying = true
            }
            return
        }
        coordinator.activate(id: memoId)
        guard let p = await ensurePlayerLoaded() else {
            coordinator.deactivate(id: memoId)
            return
        }
        p.playImmediately(atRate: speed)
        isPlaying = true
    }

    private func seek(fraction: Double) async {
        if isSynthesizing {
            pendingSeekAfterSynthesis = fraction
            suppressedAutoPlay = false
            waitingForSynthesis = true
            coordinator.activate(id: memoId)
            return
        }
        if isSynthesisFailed, let eid = entryId?.trimmingCharacters(in: .whitespacesAndNewlines), !eid.isEmpty {
            pendingSeekAfterSynthesis = fraction
            await retrySynthesisAndPlay(entryId: eid)
            return
        }
        guard let p = await ensurePlayerLoaded() else { return }
        let effectiveDuration: Double
        if duration > 0 {
            effectiveDuration = duration
        } else if let itemDur = p.currentItem?.duration.seconds, itemDur.isFinite, itemDur > 0 {
            duration = itemDur
            effectiveDuration = itemDur
        } else {
            return
        }
        let targetSeconds = max(0, min(effectiveDuration, fraction * effectiveDuration))
        let target = CMTime(seconds: targetSeconds, preferredTimescale: 600)
        await p.seek(to: target, toleranceBefore: .zero, toleranceAfter: .zero)
        currentTime = targetSeconds
    }

    private func cleanupPlayer() {
        if let obs = timeObserver, let player {
            player.removeTimeObserver(obs)
        }
        timeObserver = nil
        player?.pause()
        player = nil
        isPlaying = false
        if let tempSynthURL {
            try? FileManager.default.removeItem(at: tempSynthURL)
            self.tempSynthURL = nil
        }
    }
}
