import AVFoundation
import QuickLook
import RokBotCore
import SwiftUI
import UIKit
import UniformTypeIdentifiers

// MARK: - 17 Colored Folded-Page FileKindIcon, FileAttachmentCard & AudioNowPlaying

struct FileKindIcon: View {
    let filename: String
    var mimeType: String? = nil
    var size: CGFloat = 36

    private struct KindSpec {
        let color: Color
        let badge: String
        let symbol: String?
    }

    private static func spec(for filename: String, mimeType: String?) -> KindSpec {
        let ext = (filename as NSString).pathExtension.lowercased()
        let mime = (mimeType ?? "").lowercased()
        switch ext {
        case "pdf":
            return KindSpec(color: Color(rokHex: "#DC2626"), badge: "PDF", symbol: nil)
        case "doc", "docx", "rtf", "pages":
            return KindSpec(color: Color(rokHex: "#2563EB"), badge: ext.uppercased(), symbol: nil)
        case "xls", "xlsx", "csv", "numbers":
            return KindSpec(color: Color(rokHex: "#16A34A"), badge: ext.uppercased(), symbol: nil)
        case "ppt", "pptx", "key":
            return KindSpec(color: Color(rokHex: "#EA580C"), badge: ext.uppercased(), symbol: nil)
        case "txt", "log":
            return KindSpec(color: Color(rokHex: "#64748B"), badge: ext.uppercased(), symbol: nil)
        case "md", "markdown":
            return KindSpec(color: Color(rokHex: "#4F46E5"), badge: "MD", symbol: nil)
        case "json", "yaml", "yml", "xml", "toml":
            return KindSpec(color: Color(rokHex: "#D97706"), badge: ext.uppercased(), symbol: nil)
        case "swift", "ts", "tsx", "js", "jsx", "py", "go", "rs", "java", "kt", "c", "cpp", "h", "rb":
            return KindSpec(color: Color(rokHex: "#0D9488"), badge: ext.uppercased(), symbol: nil)
        case "html", "htm", "css", "scss":
            return KindSpec(color: Color(rokHex: "#0891B2"), badge: ext.uppercased(), symbol: nil)
        case "zip", "tar", "gz", "tgz", "7z", "rar":
            return KindSpec(color: Color(rokHex: "#7C3AED"), badge: ext.uppercased(), symbol: nil)
        case "mp3", "m4a", "wav", "ogg", "aac", "flac":
            return KindSpec(color: Color(rokHex: "#DB2777"), badge: ext.uppercased(), symbol: "waveform")
        case "mp4", "mov", "webm", "mkv", "m4v":
            return KindSpec(color: Color(rokHex: "#6D28D9"), badge: ext.uppercased(), symbol: "play.fill")
        case "png", "jpg", "jpeg", "webp", "gif", "heic", "svg":
            return KindSpec(color: Color(rokHex: "#059669"), badge: ext.uppercased(), symbol: "photo")
        case "sql", "db", "sqlite":
            return KindSpec(color: Color(rokHex: "#0284C7"), badge: ext.uppercased(), symbol: nil)
        case "sh", "zsh", "bash":
            return KindSpec(color: Color(rokHex: "#047857"), badge: ext.uppercased(), symbol: nil)
        case "env", "ini", "conf", "cfg", "plist":
            return KindSpec(color: Color(rokHex: "#52525B"), badge: ext.uppercased(), symbol: nil)
        default:
            if mime.hasPrefix("audio/") {
                return KindSpec(color: Color(rokHex: "#DB2777"), badge: "AUD", symbol: "waveform")
            }
            let fallback = ext.isEmpty ? "FILE" : String(ext.prefix(4)).uppercased()
            return KindSpec(color: Color(rokHex: "#71717A"), badge: fallback, symbol: nil)
        }
    }

    var body: some View {
        let info = Self.spec(for: filename, mimeType: mimeType)
        let width = size * (30.0 / 36.0)
        let height = size
        let scale = size / 36.0
        ZStack(alignment: .topTrailing) {
            FoldedPageShape()
                .fill(info.color)
                .frame(width: width, height: height)

            FoldedCornerShape()
                .fill(Color.white.opacity(0.32))
                .frame(width: 9 * scale, height: 9 * scale)

            VStack(spacing: 2 * scale) {
                Spacer(minLength: 8 * scale)
                if let symbol = info.symbol {
                    Image(systemName: symbol)
                        .font(.system(size: 10 * scale, weight: .bold))
                        .foregroundStyle(.white.opacity(0.95))
                }
                Text(String(info.badge.prefix(4)))
                    .font(.system(size: 7.5 * scale, weight: .heavy, design: .rounded))
                    .foregroundStyle(.white)
                    .lineLimit(1)
                    .minimumScaleFactor(0.75)
                    .padding(.bottom, 4 * scale)
            }
            .frame(width: width, height: height)
        }
    }
}

struct FoldedPageShape: Shape {
    func path(in rect: CGRect) -> Path {
        let fold: CGFloat = 9
        let r: CGFloat = 5
        var path = Path()
        path.move(to: CGPoint(x: r, y: 0))
        path.addLine(to: CGPoint(x: rect.width - fold, y: 0))
        path.addLine(to: CGPoint(x: rect.width, y: fold))
        path.addLine(to: CGPoint(x: rect.width, y: rect.height - r))
        path.addQuadCurve(to: CGPoint(x: rect.width - r, y: rect.height), control: CGPoint(x: rect.width, y: rect.height))
        path.addLine(to: CGPoint(x: r, y: rect.height))
        path.addQuadCurve(to: CGPoint(x: 0, y: rect.height - r), control: CGPoint(x: 0, y: rect.height))
        path.addLine(to: CGPoint(x: 0, y: r))
        path.addQuadCurve(to: CGPoint(x: r, y: 0), control: CGPoint(x: 0, y: 0))
        path.closeSubpath()
        return path
    }
}

struct FoldedCornerShape: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: 0, y: 0))
        path.addLine(to: CGPoint(x: rect.width, y: rect.height))
        path.addLine(to: CGPoint(x: 0, y: rect.height))
        path.closeSubpath()
        return path
    }
}

struct FileAttachmentCard: View {
    let att: AttachmentRef
    let agentId: String
    let isUser: Bool
    let http: RokBotHTTPClient
    let palette: RokBotPalette
    var fallbackTranscript: String? = nil

    @State private var loading = false
    @State private var previewURL: URL?
    @State private var shareURL: URL?
    @State private var showAudioNowPlaying = false

    private var isAudioAttachment: Bool {
        let mime = (att.mimeType ?? "").lowercased()
        if mime.hasPrefix("audio/") { return true }
        let ext = (att.name as NSString).pathExtension.lowercased()
        return ["mp3", "m4a", "wav", "ogg", "aac", "flac"].contains(ext)
    }

    private var strippedBaseName: String {
        let ns = att.name as NSString
        let ext = ns.pathExtension
        if !ext.isEmpty {
            let base = ns.deletingPathExtension
            if !base.isEmpty { return base }
        }
        return att.name
    }

    private var fileSubtitle: String {
        let ext = (att.name as NSString).pathExtension.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        var parts: [String] = []
        if !ext.isEmpty {
            parts.append(ext)
        }
        if let sz = att.sizeBytes, sz > 0 {
            parts.append(ByteCountFormatter.string(fromByteCount: Int64(sz), countStyle: .file))
        }
        return parts.joined(separator: " · ")
    }

    var body: some View {
        Button {
            RokBotHaptics.lightClick()
            if isAudioAttachment {
                showAudioNowPlaying = true
            } else {
                Task { await openPreview() }
            }
        } label: {
            HStack(spacing: 12) {
                FileKindIcon(filename: att.name, mimeType: att.mimeType, size: 44)

                VStack(alignment: .leading, spacing: 3) {
                    Text(strippedBaseName)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(palette.textPrimary)
                        .lineLimit(1)
                        .truncationMode(.middle)
                    if !fileSubtitle.isEmpty {
                        Text(fileSubtitle)
                            .font(.system(size: 12, weight: .regular))
                            .monospacedDigit()
                            .foregroundStyle(palette.textSecondary)
                            .lineLimit(1)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)

                if loading {
                    ProgressView()
                        .scaleEffect(0.75)
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .frame(maxWidth: 276, alignment: .leading)
            .background(palette.bgCard)
            .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 24, style: .continuous)
                    .stroke(palette.textPrimary.opacity(0.12), lineWidth: 0.5)
            )
        }
        .buttonStyle(RokBotRowPressStyle())
        .contextMenu {
            Button {
                RokBotHaptics.lightClick()
                Task { await openShare() }
            } label: {
                Label(L10n.t("下载并分享", "Download & Share"), systemImage: "arrow.down.circle")
            }
            if !isAudioAttachment {
                Button {
                    RokBotHaptics.lightClick()
                    Task { await openPreview() }
                } label: {
                    Label(L10n.t("预览", "Preview"), systemImage: "eye")
                }
            }
        }
        .sheet(isPresented: $showAudioNowPlaying) {
            AudioNowPlayingSheet(
                att: att,
                agentId: agentId,
                http: http,
                fallbackTranscript: fallbackTranscript
            )
            .presentationDetents([.medium, .large])
            .presentationCornerRadius(RokBotRadius.sheet)
        }
        .sheet(isPresented: Binding(get: { previewURL != nil }, set: { if !$0 { previewURL = nil } })) {
            if let previewURL {
                FilePreviewSheet(
                    filename: att.name,
                    mimeType: att.mimeType,
                    sizeBytes: att.sizeBytes,
                    fileURL: previewURL
                )
            }
        }
        .sheet(isPresented: Binding(get: { shareURL != nil }, set: { if !$0 { shareURL = nil } })) {
            if let shareURL {
                FileAttachmentShareSheet(url: shareURL)
            }
        }
    }

    private func resolveLocalFileURL() async -> URL? {
        let safeName = att.name.replacingOccurrences(of: "/", with: "_")
        let rawKey = "file:\(agentId):\(att.path ?? safeName)"
        let stableKey = MediaDiskCache.sha256Hex(rawKey)
        let dest = FileManager.default.temporaryDirectory.appendingPathComponent("ql_\(stableKey.prefix(16))_\(safeName)")
        if FileManager.default.fileExists(atPath: dest.path) {
            return dest
        }
        if let spec = await resolveAttachmentStreamRequest(att: att, agentId: agentId, http: http, download: true) {
            var req = URLRequest(url: spec.url)
            spec.headers.forEach { req.setValue($1, forHTTPHeaderField: $0) }
            if let (data, resp) = try? await URLSession.shared.data(for: req),
               let httpResp = resp as? HTTPURLResponse,
               (200...299).contains(httpResp.statusCode),
               !data.isEmpty {
                try? data.write(to: dest)
                return dest
            }
        }
        // Fallback for legacy Hosts where /local/attachments/stream returns 404 or ENOENT
        if let rawPath = att.path, !rawPath.isEmpty {
            if let tempURL = try? await http.downloadAttachmentToTempFile(agentId: agentId, path: rawPath, filenameHint: safeName) {
                return tempURL
            }
            if rawPath.hasPrefix("http://") || rawPath.hasPrefix("https://") || rawPath.hasPrefix("/local/") {
                if let bytes = try? await http.fetchAuthenticatedBytes(pathOrUrl: rawPath), !bytes.isEmpty {
                    try? bytes.write(to: dest)
                    return dest
                }
            }
        }
        return nil
    }

    private func openPreview() async {
        guard !loading else { return }
        loading = true
        defer { loading = false }
        previewURL = await resolveLocalFileURL()
    }

    private func openShare() async {
        guard !loading else { return }
        loading = true
        defer { loading = false }
        shareURL = await resolveLocalFileURL()
    }
}

struct FileAttachmentShareSheet: UIViewControllerRepresentable {
    let url: URL

    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: [url], applicationActivities: nil)
    }

    func updateUIViewController(_ uiViewController: UIActivityViewController, context: Context) {}
}

struct AudioNowPlayingSheet: View {
    let att: AttachmentRef
    let agentId: String
    let http: RokBotHTTPClient
    var fallbackTranscript: String? = nil

    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme

    @State private var player: AVPlayer?
    @State private var isPlaying = false
    @State private var isLoading = false
    @State private var currentTime: Double = 0
    @State private var duration: Double = 0
    @State private var speed: Float = 1.0
    @State private var volume: Float = 1.0
    @State private var timeObserver: Any?
    @State private var isScrubbing = false
    @State private var scrubTime: Double = 0
    @State private var showTranscriptSheet = false
    @State private var inlineKaraokeOpen = false
    @State private var cachedTranscript: String? = nil

    private var displayTitle: String {
        let ns = att.name as NSString
        let base = ns.deletingPathExtension
        return base.isEmpty ? att.name : base
    }

    private var speedLabel: String {
        if abs(speed - 1.5) < 0.05 { return "1.5×" }
        if abs(speed - 2.0) < 0.05 { return "2×" }
        return "1×"
    }

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        let activeTime = isScrubbing ? scrubTime : currentTime

        NavigationStack {
            VStack(spacing: 22) {
                Spacer(minLength: 4)

                // Artwork card with 0.86 ↔ 1.0 spring scale
                ZStack {
                    RoundedRectangle(cornerRadius: 24, style: .continuous)
                        .fill(
                            LinearGradient(
                                colors: [Color(rokHex: "#DB2777").opacity(0.22), p.bgSurface2],
                                startPoint: .topLeading,
                                endPoint: .bottomTrailing
                            )
                        )
                        .frame(width: 176, height: 176)
                        .overlay(
                            RoundedRectangle(cornerRadius: 24, style: .continuous)
                                .stroke(p.border, lineWidth: 1)
                        )
                        .shadow(color: Color.black.opacity(isPlaying ? 0.16 : 0.06), radius: isPlaying ? 18 : 6, y: isPlaying ? 8 : 2)

                    VStack(spacing: 10) {
                        FileKindIcon(filename: att.name, mimeType: att.mimeType)
                            .scaleEffect(1.6)
                        Text((att.name as NSString).pathExtension.uppercased())
                            .font(.system(size: 11, weight: .bold, design: .monospaced))
                            .foregroundStyle(p.textSecondary)
                            .padding(.top, 8)
                    }
                }
                .scaleEffect(isPlaying ? 1.0 : 0.86)
                .animation(.spring(response: 0.42, dampingFraction: 0.68), value: isPlaying)

                VStack(spacing: 4) {
                    Text(displayTitle)
                        .font(.system(size: 17, weight: .bold))
                        .foregroundStyle(p.textPrimary)
                        .lineLimit(1)
                        .truncationMode(.middle)
                    if let sz = att.sizeBytes, sz > 0 {
                        Text(ByteCountFormatter.string(fromByteCount: Int64(sz), countStyle: .file))
                            .font(.system(size: 12, design: .monospaced))
                            .foregroundStyle(p.textSecondary)
                    }
                }
                .padding(.horizontal, 24)

                // Scrub slider
                VStack(spacing: 4) {
                    Slider(
                        value: Binding(
                            get: { duration > 0 ? min(duration, activeTime) : 0 },
                            set: { val in
                                isScrubbing = true
                                scrubTime = val
                            }
                        ),
                        in: 0...max(1, duration),
                        onEditingChanged: { editing in
                            if !editing {
                                isScrubbing = false
                                Task { await seek(seconds: scrubTime) }
                            }
                        }
                    )
                    .tint(p.accent)

                    HStack {
                        Text(formatShortClock(activeTime))
                        Spacer()
                        Text("-\(formatShortClock(max(0, duration - activeTime)))")
                    }
                    .font(.system(size: 11.5, design: .monospaced))
                    .monospacedDigit()
                    .foregroundStyle(p.textSecondary)
                }
                .padding(.horizontal, 24)

                // Transport: -15s, Play/Pause, +15s
                HStack(spacing: 34) {
                    Button {
                        RokBotHaptics.tick()
                        Task { await skip(by: -15) }
                    } label: {
                        Image(systemName: "gobackward.15")
                            .font(.system(size: 24, weight: .medium))
                            .foregroundStyle(p.textPrimary)
                            .frame(width: 48, height: 48)
                    }
                    .buttonStyle(RokBotTactileButtonStyle())
                    .accessibilityLabel(L10n.t("后退 15 秒", "Skip back 15 seconds"))

                    Button {
                        RokBotHaptics.lightClick()
                        Task { await togglePlayback() }
                    } label: {
                        ZStack {
                            Circle()
                                .fill(p.accent)
                                .frame(width: 62, height: 62)
                            if isLoading {
                                ProgressView().tint(p.accentText)
                            } else {
                                Image(systemName: isPlaying ? "pause.fill" : "play.fill")
                                    .font(.system(size: 24, weight: .bold))
                                    .foregroundStyle(p.accentText)
                                    .offset(x: isPlaying ? 0 : 2)
                            }
                        }
                    }
                    .buttonStyle(RokBotTactileButtonStyle())
                    .accessibilityLabel(isPlaying ? L10n.t("暂停", "Pause") : L10n.t("播放", "Play"))

                    Button {
                        RokBotHaptics.tick()
                        Task { await skip(by: 15) }
                    } label: {
                        Image(systemName: "goforward.15")
                            .font(.system(size: 24, weight: .medium))
                            .foregroundStyle(p.textPrimary)
                            .frame(width: 48, height: 48)
                    }
                    .buttonStyle(RokBotTactileButtonStyle())
                    .accessibilityLabel(L10n.t("前进 15 秒", "Skip forward 15 seconds"))
                }

                // Volume slider
                HStack(spacing: 10) {
                    Image(systemName: "speaker.fill")
                        .font(.system(size: 12))
                        .foregroundStyle(p.textMuted)
                    Slider(
                        value: Binding(
                            get: { Double(volume) },
                            set: { newVal in
                                volume = Float(newVal)
                                player?.volume = volume
                            }
                        ),
                        in: 0...1
                    )
                    .tint(p.textSecondary)
                    Image(systemName: "speaker.wave.3.fill")
                        .font(.system(size: 12))
                        .foregroundStyle(p.textMuted)
                }
                .padding(.horizontal, 28)

                // Speed + View Transcript
                HStack(spacing: 12) {
                    Button {
                        RokBotHaptics.tick()
                        let next: Float = abs(speed - 1.0) < 0.05 ? 1.5 : (abs(speed - 1.5) < 0.05 ? 2.0 : 1.0)
                        speed = next
                        if isPlaying { player?.rate = next }
                    } label: {
                        Text(speedLabel)
                            .font(.system(size: 13, weight: .semibold, design: .monospaced))
                            .monospacedDigit()
                            .foregroundStyle(p.textPrimary)
                            .padding(.horizontal, 14)
                            .frame(height: 36)
                            .background(p.bgSurface2)
                            .clipShape(Capsule())
                    }
                    .buttonStyle(RokBotTactileButtonStyle())

                    Button {
                        RokBotHaptics.lightClick()
                        showTranscriptSheet = true
                    } label: {
                        Label(L10n.t("查看文字记录", "View Transcript"), systemImage: "text.quote")
                            .font(.system(size: 13.5, weight: .semibold))
                            .foregroundStyle(p.textPrimary)
                            .padding(.horizontal, 16)
                            .frame(height: 36)
                            .background(p.bgSurface2)
                            .clipShape(Capsule())
                    }
                    .buttonStyle(RokBotTactileButtonStyle())
                }

                Spacer(minLength: 4)
            }
            .background(p.bgPaper.ignoresSafeArea())
            .navigationTitle(L10n.t("音频播放", "Now Playing"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L10n.t("关闭", "Close")) { dismiss() }
                }
            }
            .sheet(isPresented: $showTranscriptSheet) {
                VoiceMemoTranscriptSheet(
                    att: att,
                    agentId: agentId,
                    http: http,
                    initialTranscript: cachedTranscript ?? att.transcript ?? fallbackTranscript,
                    onTranscriptResolved: { cachedTranscript = $0 }
                )
                .presentationDetents([.medium, .large])
                .presentationCornerRadius(RokBotRadius.sheet)
            }
            .task {
                if let ms = att.durationMs, ms > 0 {
                    duration = ms / 1000.0
                }
                await togglePlayback()
            }
            .onDisappear {
                if let obs = timeObserver, let player {
                    player.removeTimeObserver(obs)
                }
                timeObserver = nil
                player?.pause()
                player = nil
            }
        }
    }

    private func ensurePlayer() async -> AVPlayer? {
        if let player { return player }
        isLoading = true
        defer { isLoading = false }
        guard let spec = await resolveAttachmentStreamRequest(att: att, agentId: agentId, http: http) else { return nil }
        let p = makeStreamingAVPlayer(url: spec.url, headers: spec.headers)
        p.volume = volume
        if let item = p.currentItem,
           let loaded = try? await item.asset.load(.duration),
           loaded.seconds.isFinite, loaded.seconds > 0 {
            duration = loaded.seconds
        }
        let obs = p.addPeriodicTimeObserver(forInterval: CMTime(seconds: 0.1, preferredTimescale: 600), queue: .main) { time in
            Task { @MainActor in
                if !isScrubbing {
                    currentTime = time.seconds.isFinite ? max(0, time.seconds) : 0
                }
                if let itemDur = p.currentItem?.duration.seconds, itemDur.isFinite, itemDur > 0 {
                    duration = itemDur
                    if currentTime >= itemDur - 0.06 {
                        isPlaying = false
                        p.seek(to: .zero)
                        p.pause()
                        currentTime = 0
                    }
                }
            }
        }
        timeObserver = obs
        player = p
        return p
    }

    private func togglePlayback() async {
        if let player {
            if isPlaying {
                player.pause()
                isPlaying = false
            } else {
                player.volume = volume
                player.playImmediately(atRate: speed)
                isPlaying = true
            }
            return
        }
        guard let p = await ensurePlayer() else { return }
        p.playImmediately(atRate: speed)
        isPlaying = true
    }

    private func skip(by delta: Double) async {
        await seek(seconds: currentTime + delta)
    }

    private func seek(seconds: Double) async {
        guard let p = await ensurePlayer() else { return }
        let maxDur = duration > 0 ? duration : (p.currentItem?.duration.seconds ?? 0)
        let clamped = max(0, min(maxDur > 0 ? maxDur : seconds, seconds))
        await p.seek(to: CMTime(seconds: clamped, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero)
        currentTime = clamped
    }
}

struct QuickLookPreviewSheet: UIViewControllerRepresentable {
    let url: URL

    func makeCoordinator() -> Coordinator { Coordinator(url: url) }

    func makeUIViewController(context: Context) -> UINavigationController {
        let ql = QLPreviewController()
        ql.dataSource = context.coordinator
        return UINavigationController(rootViewController: ql)
    }

    func updateUIViewController(_ uiViewController: UINavigationController, context: Context) {}

    final class Coordinator: NSObject, QLPreviewControllerDataSource {
        let url: URL
        init(url: URL) { self.url = url }
        func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }
        func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> any QLPreviewItem {
            url as NSURL
        }
    }
}
