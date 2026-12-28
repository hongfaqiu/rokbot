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


@MainActor
final class VideoThumbnailCache {
    static let shared = VideoThumbnailCache()
    private let cache = NSCache<NSString, UIImage>()
    private var ratios: [String: CGFloat] = [:]

    func memoryImage(for key: String) -> UIImage? {
        cache.object(forKey: key as NSString)
    }

    func aspectRatio(for key: String) -> CGFloat? {
        ratios[key]
    }

    func image(for key: String) -> UIImage? {
        if let mem = cache.object(forKey: key as NSString) {
            return mem
        }
        if let diskData = MediaDiskCache.shared.readPosterData(forKey: key),
           let diskImg = UIImage(data: diskData) {
            cache.setObject(diskImg, forKey: key as NSString)
            if diskImg.size.width > 0 && diskImg.size.height > 0 {
                ratios[key] = diskImg.size.width / diskImg.size.height
            }
            return diskImg
        }
        return nil
    }

    func loadImage(for key: String) async -> UIImage? {
        if let mem = cache.object(forKey: key as NSString) {
            return mem
        }
        let diskImg = await Task.detached(priority: .userInitiated) { () -> UIImage? in
            guard let diskData = MediaDiskCache.shared.readPosterData(forKey: key) else { return nil }
            return UIImage(data: diskData)
        }.value
        if let diskImg {
            cache.setObject(diskImg, forKey: key as NSString)
            if diskImg.size.width > 0 && diskImg.size.height > 0 {
                ratios[key] = diskImg.size.width / diskImg.size.height
            }
        }
        return diskImg
    }

    func setImage(_ image: UIImage, for key: String) {
        cache.setObject(image, forKey: key as NSString)
        if image.size.width > 0 && image.size.height > 0 {
            ratios[key] = image.size.width / image.size.height
        }
        DispatchQueue.global(qos: .utility).async {
            if let jpeg = image.jpegData(compressionQuality: 0.82) {
                MediaDiskCache.shared.writePosterData(jpeg, forKey: key)
            }
        }
    }
}

func generateVideoPosterThumbnail(asset: AVAsset) async -> UIImage? {
    let generator = AVAssetImageGenerator(asset: asset)
    generator.appliesPreferredTrackTransform = true
    generator.maximumSize = CGSize(width: 640, height: 640)
    generator.requestedTimeToleranceBefore = .positiveInfinity
    generator.requestedTimeToleranceAfter = .positiveInfinity

    for time in [CMTime(seconds: 0.1, preferredTimescale: 600), CMTime.zero] {
        if Task.isCancelled { return nil }
        if let result = try? await generator.image(at: time) {
            return UIImage(cgImage: result.image)
        }
    }
    return nil
}

func generateVideoPosterThumbnail(url: URL, headers: [String: String]) async -> UIImage? {
    let options: [String: Any] = headers.isEmpty ? [:] : ["AVURLAssetHTTPHeaderFieldsKey": headers]
    let asset = AVURLAsset(url: url, options: options)
    return await generateVideoPosterThumbnail(asset: asset)
}

struct VideoPlayButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.94 : 1.0)
            .opacity(configuration.isPressed ? 0.92 : 1.0)
            .environment(\.videoPlayPressed, configuration.isPressed)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

struct VideoPlayPressedKey: EnvironmentKey {
    static let defaultValue: Bool = false
}

extension EnvironmentValues {
    var videoPlayPressed: Bool {
        get { self[VideoPlayPressedKey.self] }
        set { self[VideoPlayPressedKey.self] = newValue }
    }
}

struct VideoAttachmentBubbleView: View {
    let att: AttachmentRef
    let agentId: String
    let isUser: Bool
    let http: RokBotHTTPClient
    let palette: RokBotPalette

    @Environment(\.rokBotListScrolling) private var isListScrolling
    @State private var thumbnail: UIImage?
    @State private var durationSeconds: Double? = nil
    @State private var showFullscreen = false
    @State private var streamSpec: (url: URL, headers: [String: String])? = nil

    private var cacheKey: String {
        "\(agentId)|\(att.path ?? att.id)|\(att.name)"
    }

    private var aspectRatio: CGFloat {
        if let w = att.width, let h = att.height, w > 0, h > 0 {
            return min(1.85, max(0.55, CGFloat(w) / CGFloat(h)))
        }
        if let img = thumbnail ?? VideoThumbnailCache.shared.memoryImage(for: cacheKey), img.size.width > 0, img.size.height > 0 {
            return min(1.85, max(0.55, img.size.width / img.size.height))
        }
        if let known = VideoThumbnailCache.shared.aspectRatio(for: cacheKey), known > 0 {
            return min(1.85, max(0.55, known))
        }
        return 16.0 / 9.0
    }

    var body: some View {
        let effectiveThumb = thumbnail ?? VideoThumbnailCache.shared.memoryImage(for: cacheKey)
        Button {
            RokBotHaptics.lightClick()
            showFullscreen = true
        } label: {
            VideoPosterCardBody(
                thumbnail: effectiveThumb,
                durationSeconds: durationSeconds ?? (att.durationMs.map { $0 / 1000.0 }),
                aspectRatio: aspectRatio,
                palette: palette
            )
        }
        .buttonStyle(VideoPlayButtonStyle())
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(palette.border, lineWidth: 1))
        .contextMenu {
            Button {
                RokBotHaptics.lightClick()
                showFullscreen = true
            } label: {
                Label(L10n.t("播放视频", "Play video"), systemImage: "play.fill")
            }
            Button {
                RokBotHaptics.lightClick()
                Task {
                    var resolvedSpec = streamSpec
                    if resolvedSpec == nil {
                        resolvedSpec = await resolveAttachmentStreamRequest(att: att, agentId: agentId, http: http, download: true)
                    }
                    if let spec = resolvedSpec {
                        var req = URLRequest(url: spec.url)
                        spec.headers.forEach { req.setValue($1, forHTTPHeaderField: $0) }
                        if let (data, _) = try? await URLSession.shared.data(for: req), !data.isEmpty {
                            let dest = FileManager.default.temporaryDirectory.appendingPathComponent("vid_\(MediaDiskCache.sha256Hex(cacheKey).prefix(12)).mp4")
                            try? data.write(to: dest)
                            let av = UIActivityViewController(activityItems: [dest], applicationActivities: nil)
                            if let scene = UIApplication.shared.connectedScenes.first(where: { $0.activationState == .foregroundActive }) as? UIWindowScene,
                               let root = scene.windows.first(where: { $0.isKeyWindow })?.rootViewController {
                                var top = root
                                while let p = top.presentedViewController { top = p }
                                top.present(av, animated: true)
                            }
                        }
                    }
                }
            } label: {
                Label(L10n.t("下载或分享", "Download / Share"), systemImage: "arrow.down.circle")
            }
        }
        .task(id: cacheKey) {
            let memThumb = VideoThumbnailCache.shared.memoryImage(for: cacheKey)
            let knownDuration = durationSeconds ?? att.durationMs.map { $0 / 1000.0 }
            if memThumb != nil && knownDuration != nil {
                return
            }
            if memThumb == nil {
                await ChatScrollActivityMonitor.shared.waitUntilScrollSettles(settleNs: 140_000_000)
                if Task.isCancelled { return }
                if let diskCached = await VideoThumbnailCache.shared.loadImage(for: cacheKey) {
                    thumbnail = diskCached
                }
            }
            if (thumbnail ?? memThumb) != nil && knownDuration != nil {
                return
            }
            await ChatScrollActivityMonitor.shared.waitUntilScrollSettles(settleNs: 140_000_000)
            if Task.isCancelled { return }
            let spec = await resolveAttachmentStreamRequest(att: att, agentId: agentId, http: http)
            streamSpec = spec
            if (thumbnail ?? memThumb) == nil || durationSeconds == nil {
                guard let asset = await makeCachedStreamingAVAsset(
                    att: att,
                    agentId: agentId,
                    http: http,
                    streamSpec: spec
                ) else { return }
                if (thumbnail ?? memThumb) == nil, let generated = await generateVideoPosterThumbnail(asset: asset) {
                    VideoThumbnailCache.shared.setImage(generated, for: cacheKey)
                    thumbnail = generated
                }
                if durationSeconds == nil,
                   let loaded = try? await asset.load(.duration),
                   loaded.seconds.isFinite, loaded.seconds > 0 {
                    durationSeconds = loaded.seconds
                }
            }
        }
        .fullScreenCover(isPresented: $showFullscreen) {
            FullscreenVideoPlayerView(
                att: att,
                agentId: agentId,
                http: http,
                initialSpec: streamSpec,
                onDismiss: { showFullscreen = false }
            )
            .presentationBackground(.clear)
        }
    }
}

struct VideoPosterCardBody: View {
    let thumbnail: UIImage?
    let durationSeconds: Double?
    let aspectRatio: CGFloat
    let palette: RokBotPalette

    @Environment(\.videoPlayPressed) private var isPressed

    var body: some View {
        ZStack {
            palette.bgSurface2
            if let thumbnail {
                Image(uiImage: thumbnail)
                    .resizable()
                    .scaledToFit()
            } else {
                Color.black.opacity(0.72)
            }

            // 56pt play circle with 0.45 -> 0.65 opacity on press
            Circle()
                .fill(Color.black.opacity(isPressed ? 0.65 : 0.45))
                .frame(width: 56, height: 56)
                .overlay(Circle().stroke(Color.white.opacity(0.35), lineWidth: 1))
                .overlay(
                    Image(systemName: "play.fill")
                        .font(.system(size: 21, weight: .semibold))
                        .foregroundStyle(.white)
                        .offset(x: 1.5)
                )
                .shadow(color: Color.black.opacity(0.28), radius: 8, y: 2)

            // Bottom-left VideoDurationPill
            VStack {
                Spacer()
                HStack {
                    if let sec = durationSeconds, sec > 0 {
                        VideoDurationPill(seconds: sec)
                    }
                    Spacer(minLength: 0)
                }
                .padding(8)
            }
        }
        .frame(maxWidth: 268, maxHeight: 320)
        .aspectRatio(aspectRatio, contentMode: .fit)
    }
}

struct VideoDurationPill: View {
    let seconds: Double
    var compact: Bool = false

    var body: some View {
        HStack(spacing: 4) {
            Image(systemName: "video.fill")
                .font(.system(size: compact ? 8.5 : 9.5, weight: .bold))
            Text(formatShortClock(seconds))
                .font(.system(size: compact ? 10 : 11, weight: .semibold, design: .monospaced))
                .monospacedDigit()
        }
        .foregroundStyle(.white)
        .padding(.horizontal, compact ? 6 : 8)
        .padding(.vertical, compact ? 2.5 : 4)
        .background(Color.black.opacity(0.65))
        .clipShape(Capsule())
    }
}

struct FullscreenVideoPlayerView: View {
    let att: AttachmentRef
    let agentId: String
    let http: RokBotHTTPClient
    let initialSpec: (url: URL, headers: [String: String])?
    let onDismiss: () -> Void

    @State private var player: AVPlayer?
    @State private var dismissDragY: CGFloat = 0
    @State private var isDragging = false
    @State private var videoZoom: CGFloat = 1.0
    @State private var resetZoomNonce: Int = 0
    @State private var localShareURL: URL?
    @State private var isPreparingShare = false
    @State private var isLocalFile = false
    @State private var isSaving = false
    @State private var statusMessage: String?

    @State private var showControls = true
    @State private var isPlaying = true
    @State private var isMuted = false
    @State private var playbackRate: Float = 1.0
    @State private var currentTime: Double = 0
    @State private var duration: Double = 0
    @State private var isScrubbing = false
    @State private var wasPlayingBeforeScrub = false
    @State private var pendingSeekTarget: Double? = nil
    @State private var seekToken: Int = 0
    @State private var lastLiveSeekNs: UInt64 = 0
    @State private var timeObserver: Any? = nil

    var body: some View {
        let backdropOpacity = 1.0 - 0.85 * min(1.0, abs(dismissDragY) / 280.0)
        let dismissScale = 1.0 - 0.14 * min(1.0, abs(dismissDragY) / 260.0)

        ZStack {
            Color.black.opacity(backdropOpacity).ignoresSafeArea()

            if let player {
                ZoomableVideoPlayerView(
                    player: player,
                    resetZoomNonce: resetZoomNonce,
                    onZoomScaleChanged: { nextZoom in
                        videoZoom = nextZoom
                    },
                    onSingleTap: {
                        withAnimation(.easeInOut(duration: 0.18)) {
                            showControls.toggle()
                        }
                    },
                    onDismissDragChanged: { ty in
                        isDragging = true
                        dismissDragY = ty
                    },
                    onDismissDragEnded: { ty, vy in
                        if abs(ty) > 130 || abs(vy) > 650 {
                            RokBotHaptics.lightClick()
                            withAnimation(.easeOut(duration: 0.16)) {
                                dismissDragY = ty >= 0 ? 540 : -540
                            }
                            DispatchQueue.main.asyncAfter(deadline: .now() + 0.14) {
                                onDismiss()
                            }
                        } else {
                            withAnimation(RokBotMotion.sheet) {
                                dismissDragY = 0
                                isDragging = false
                            }
                        }
                    }
                )
                .clipShape(RoundedRectangle(cornerRadius: isDragging && videoZoom <= 1.05 ? 18 : 0, style: .continuous))
                .scaleEffect(dismissScale)
                .offset(y: dismissDragY)
                .ignoresSafeArea()
            } else {
                ProgressView()
                    .tint(.white)
            }

            if showControls && !isDragging {
                VStack {
                    HStack {
                        Button {
                            RokBotHaptics.lightClick()
                            onDismiss()
                        } label: {
                            Image(systemName: "xmark")
                                .font(.system(size: 16, weight: .bold))
                                .foregroundStyle(.white)
                                .frame(width: 42, height: 42)
                                .background(Color.white.opacity(0.16))
                                .clipShape(Circle())
                        }
                        .buttonStyle(.plain)

                        Spacer()

                        if videoZoom > 1.05 {
                            Button {
                                RokBotHaptics.tick()
                                resetZoomNonce += 1
                            } label: {
                                Text("\(String(format: "%.1f", videoZoom))× · \(L10n.t("重置", "Reset"))")
                                    .font(.system(size: 12.5, weight: .semibold).monospacedDigit())
                                    .foregroundStyle(.white)
                                    .padding(.horizontal, 12)
                                    .frame(height: 34)
                                    .background(Color.black.opacity(0.55))
                                    .clipShape(Capsule())
                                    .overlay(Capsule().stroke(Color.white.opacity(0.24), lineWidth: 0.8))
                            }
                            .buttonStyle(.plain)
                            Spacer()
                        }

                        HStack(spacing: 10) {
                            if let localShareURL {
                                ShareLink(item: localShareURL) {
                                    Image(systemName: "square.and.arrow.up")
                                        .font(.system(size: 15, weight: .semibold))
                                        .foregroundStyle(.white)
                                        .frame(width: 42, height: 42)
                                        .background(Color.white.opacity(0.16))
                                        .clipShape(Circle())
                                }
                            } else {
                                Button {
                                    RokBotHaptics.lightClick()
                                    Task { await prepareAndShareVideo() }
                                } label: {
                                    Group {
                                        if isPreparingShare {
                                            ProgressView().scaleEffect(0.7).tint(.white)
                                        } else {
                                            Image(systemName: "square.and.arrow.up")
                                                .font(.system(size: 15, weight: .semibold))
                                                .foregroundStyle(.white)
                                        }
                                    }
                                    .frame(width: 42, height: 42)
                                    .background(Color.white.opacity(0.16))
                                    .clipShape(Circle())
                                }
                                .buttonStyle(.plain)
                                .disabled(isPreparingShare)
                            }

                            Button {
                                RokBotHaptics.lightClick()
                                Task { await saveVideoToPhotos() }
                            } label: {
                                Group {
                                    if isSaving {
                                        ProgressView().scaleEffect(0.7).tint(.white)
                                    } else {
                                        Image(systemName: "square.and.arrow.down")
                                            .font(.system(size: 15, weight: .semibold))
                                            .foregroundStyle(.white)
                                    }
                                }
                                .frame(width: 42, height: 42)
                                .background(Color.white.opacity(0.16))
                                .clipShape(Circle())
                            }
                            .buttonStyle(.plain)
                            .disabled(isSaving)
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 12)

                    if let statusMessage {
                        Text(statusMessage)
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 7)
                            .background(Color.black.opacity(0.72))
                            .clipShape(Capsule())
                            .padding(.top, 8)
                    }

                    Spacer()

                    if let player {
                        ViewerVideoControls(
                            isPlaying: isPlaying,
                            isMuted: isMuted,
                            playbackRate: playbackRate,
                            currentTime: $currentTime,
                            duration: duration,
                            isScrubbing: $isScrubbing,
                            onTogglePlay: {
                                RokBotHaptics.tick()
                                if isPlaying {
                                    player.pause()
                                    isPlaying = false
                                } else {
                                    if duration > 0 && currentTime >= duration - 0.15 {
                                        performSeek(to: 0, accurate: true, resumeIfNeeded: false)
                                    }
                                    player.playImmediately(atRate: playbackRate)
                                    isPlaying = true
                                }
                            },
                            onScrubStarted: {
                                wasPlayingBeforeScrub = isPlaying
                                if isPlaying {
                                    player.pause()
                                }
                            },
                            onScrubChanged: { sec in
                                let nowNs = DispatchTime.now().uptimeNanoseconds
                                if nowNs &- lastLiveSeekNs >= 100_000_000 {
                                    lastLiveSeekNs = nowNs
                                    performSeek(to: sec, accurate: false, resumeIfNeeded: false)
                                }
                            },
                            onSeekEnded: { sec in
                                performSeek(to: sec, accurate: true, resumeIfNeeded: true)
                            },
                            onToggleMute: {
                                RokBotHaptics.tick()
                                isMuted.toggle()
                                player.isMuted = isMuted
                            },
                            onCycleSpeed: {
                                RokBotHaptics.tick()
                                let next: Float = abs(playbackRate - 1.0) < 0.05 ? 1.5 : (abs(playbackRate - 1.5) < 0.05 ? 2.0 : 1.0)
                                playbackRate = next
                                if isPlaying {
                                    player.rate = next
                                }
                            }
                        )
                        .padding(.horizontal, 16)
                        .padding(.bottom, 18)
                    }
                }
            }
        }
        .task {
            let spec: (url: URL, headers: [String: String])?
            if let initialSpec {
                spec = initialSpec
            } else {
                spec = await resolveAttachmentStreamRequest(att: att, agentId: agentId, http: http)
            }
            guard let p = await makeCachedStreamingAVPlayer(
                att: att,
                agentId: agentId,
                http: http,
                streamSpec: spec
            ) else { return }
            player = p
            if let urlAsset = p.currentItem?.asset as? AVURLAsset, urlAsset.url.isFileURL {
                isLocalFile = true
                localShareURL = urlAsset.url
            }
            if let item = p.currentItem,
               let loaded = try? await item.asset.load(.duration),
               loaded.seconds.isFinite, loaded.seconds > 0 {
                duration = loaded.seconds
            }
            let obs = p.addPeriodicTimeObserver(forInterval: CMTime(seconds: 0.1, preferredTimescale: 600), queue: .main) { time in
                Task { @MainActor in
                    if !isScrubbing && pendingSeekTarget == nil {
                        currentTime = time.seconds.isFinite ? max(0, time.seconds) : 0
                    }
                    if let d = p.currentItem?.duration.seconds, d.isFinite, d > 0 {
                        duration = d
                        if !isScrubbing && pendingSeekTarget == nil && currentTime >= d - 0.08 && isPlaying {
                            p.pause()
                            isPlaying = false
                        }
                    }
                }
            }
            timeObserver = obs
            p.playImmediately(atRate: playbackRate)
            isPlaying = true

            // Only reuse already-completed local disk cache; never compete with playback by downloading eagerly.
            if localShareURL == nil {
                let hostKey = await http.currentHostCacheKey()
                let rawExt = (att.name as NSString).pathExtension.lowercased()
                let ext = ["mp4", "m4v", "mov", "webm", "mkv", "avi"].contains(rawExt) ? rawExt : "mp4"
                if let rawPath = att.path, !rawPath.isEmpty {
                    let videoCacheKey = MediaDiskCache.stableKey(hostKey: hostKey, agentId: agentId, path: rawPath, variant: "video")
                    if let completed = MediaDiskCache.shared.completedVideoFileURL(forKey: videoCacheKey, fileExtension: ext) {
                        localShareURL = completed
                        isLocalFile = true
                    }
                } else if let spec, spec.url.isFileURL {
                    localShareURL = spec.url
                    isLocalFile = true
                }
            }
        }
        .onDisappear {
            if let timeObserver, let player {
                player.removeTimeObserver(timeObserver)
            }
            timeObserver = nil
            player?.pause()
            player = nil
        }
    }

    private func performSeek(to sec: Double, accurate: Bool, resumeIfNeeded: Bool) {
        guard let player else { return }
        let clamped = min(max(0, sec), max(0, duration))
        currentTime = clamped
        pendingSeekTarget = clamped
        seekToken += 1
        let myToken = seekToken
        let tolSeconds: Double = accurate ? (isLocalFile ? 0.0 : 0.15) : 0.5
        let tol = tolSeconds == 0.0 ? CMTime.zero : CMTime(seconds: tolSeconds, preferredTimescale: 600)
        let targetTime = CMTime(seconds: clamped, preferredTimescale: 600)
        player.seek(to: targetTime, toleranceBefore: tol, toleranceAfter: tol) { _ in
            Task { @MainActor in
                guard seekToken == myToken else { return }
                pendingSeekTarget = nil
                if resumeIfNeeded && wasPlayingBeforeScrub {
                    player.playImmediately(atRate: playbackRate)
                    isPlaying = true
                }
            }
        }
        Task { @MainActor in
            try? await Task.sleep(nanoseconds: 2_500_000_000)
            guard seekToken == myToken, pendingSeekTarget != nil else { return }
            pendingSeekTarget = nil
            if resumeIfNeeded && wasPlayingBeforeScrub {
                player.playImmediately(atRate: playbackRate)
                isPlaying = true
            }
        }
    }

    private func prepareAndShareVideo() async {
        isPreparingShare = true
        defer { isPreparingShare = false }
        var fileURL = localShareURL
        if fileURL == nil {
            let resolvedSpec: (url: URL, headers: [String: String])?
            if let initialSpec {
                resolvedSpec = initialSpec
            } else {
                resolvedSpec = await resolveAttachmentStreamRequest(att: att, agentId: agentId, http: http, download: true)
            }
            if let spec = resolvedSpec {
                fileURL = await downloadVideoFile(spec: spec)
            }
        }
        guard let url = fileURL else {
            statusMessage = L10n.t("无法准备分享视频", "Unable to prepare video")
            return
        }
        localShareURL = url
        let av = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        if let scene = UIApplication.shared.connectedScenes.first(where: { $0.activationState == .foregroundActive }) as? UIWindowScene,
           let root = scene.windows.first(where: { $0.isKeyWindow })?.rootViewController {
            var top = root
            while let presented = top.presentedViewController { top = presented }
            top.present(av, animated: true)
        }
    }

    private func downloadVideoFile(spec: (url: URL, headers: [String: String])) async -> URL? {
        let safeName = att.name.replacingOccurrences(of: "/", with: "_")
        let dest = FileManager.default.temporaryDirectory.appendingPathComponent("vid_\(abs((att.path ?? safeName).hashValue))_\(safeName)")
        if FileManager.default.fileExists(atPath: dest.path) {
            return dest
        }
        var req = URLRequest(url: spec.url)
        spec.headers.forEach { req.setValue($1, forHTTPHeaderField: $0) }
        if let (data, resp) = try? await URLSession.shared.data(for: req),
           let httpResp = resp as? HTTPURLResponse,
           (200...299).contains(httpResp.statusCode) {
            try? data.write(to: dest)
            return dest
        }
        return nil
    }

    nonisolated private static func performSaveVideoToPhotos(fileURL: URL) async throws {
        try await PHPhotoLibrary.shared().performChanges {
            PHAssetChangeRequest.creationRequestForAssetFromVideo(atFileURL: fileURL)
        }
    }

    private func saveVideoToPhotos() async {
        isSaving = true
        defer { isSaving = false }
        var fileURL = localShareURL
        if fileURL == nil {
            let resolvedSpec: (url: URL, headers: [String: String])?
            if let initialSpec {
                resolvedSpec = initialSpec
            } else {
                resolvedSpec = await resolveAttachmentStreamRequest(att: att, agentId: agentId, http: http, download: true)
            }
            if let spec = resolvedSpec {
                fileURL = await downloadVideoFile(spec: spec)
            }
        }
        guard let url = fileURL else {
            statusMessage = L10n.t("无法下载视频", "Unable to download video")
            return
        }
        let auth = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
        guard auth == .authorized || auth == .limited else {
            statusMessage = L10n.t("请允许访问相册", "Photos permission required")
            return
        }
        do {
            try await Self.performSaveVideoToPhotos(fileURL: url)
            RokBotHaptics.confirm()
            statusMessage = L10n.t("已保存到相册", "Saved to Photos")
        } catch {
            RokBotHaptics.reject()
            statusMessage = L10n.t("保存失败", "Failed to save")
        }
    }
}

struct PlayerLayerView: UIViewRepresentable {
    let player: AVPlayer

    final class LayerHostView: UIView {
        override static var layerClass: AnyClass { AVPlayerLayer.self }
        var playerLayer: AVPlayerLayer { layer as! AVPlayerLayer }
    }

    func makeUIView(context: Context) -> LayerHostView {
        let v = LayerHostView()
        v.backgroundColor = .clear
        v.playerLayer.videoGravity = .resizeAspect
        v.playerLayer.player = player
        return v
    }

    func updateUIView(_ uiView: LayerHostView, context: Context) {
        if uiView.playerLayer.player !== player {
            uiView.playerLayer.player = player
        }
    }
}

struct ViewerVideoControls: View {
    let isPlaying: Bool
    let isMuted: Bool
    let playbackRate: Float
    @Binding var currentTime: Double
    let duration: Double
    @Binding var isScrubbing: Bool
    let onTogglePlay: () -> Void
    let onScrubStarted: () -> Void
    let onScrubChanged: (Double) -> Void
    let onSeekEnded: (Double) -> Void
    let onToggleMute: () -> Void
    let onCycleSpeed: () -> Void

    private var speedLabel: String {
        if abs(playbackRate - 1.5) < 0.05 { return "1.5×" }
        if abs(playbackRate - 2.0) < 0.05 { return "2×" }
        return "1×"
    }

    var body: some View {
        let safeDur = max(0.1, duration)
        let clampedTime = min(max(0, currentTime), safeDur)
        let fraction = CGFloat(clampedTime / safeDur)
        let remaining = max(0, duration - clampedTime)

        VStack(spacing: 10) {
            HStack(spacing: 10) {
                Text(formatShortClock(clampedTime))
                    .font(.system(size: 11.5, weight: .semibold, design: .monospaced))
                    .monospacedDigit()
                    .foregroundStyle(.white.opacity(0.9))
                    .frame(minWidth: 38, alignment: .leading)

                GeometryReader { geo in
                    let w = max(1, geo.size.width)
                    let thumbSize: CGFloat = isScrubbing ? 16 : 12
                    let knobX = min(max(thumbSize / 2, w * fraction), w - thumbSize / 2)

                    ZStack(alignment: .leading) {
                        Capsule()
                            .fill(Color.white.opacity(0.28))
                            .frame(height: 4)
                        Capsule()
                            .fill(Color.white)
                            .frame(width: max(0, w * fraction), height: 4)
                        Circle()
                            .fill(Color.white)
                            .frame(width: thumbSize, height: thumbSize)
                            .shadow(color: Color.black.opacity(0.35), radius: 3, y: 1)
                            .position(x: knobX, y: geo.size.height / 2)
                        if isScrubbing {
                            Text("\(formatShortClock(clampedTime)) / \(formatShortClock(duration))")
                                .font(.system(size: 11, weight: .bold, design: .monospaced))
                                .monospacedDigit()
                                .foregroundStyle(.white)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 3)
                                .background(Color.black.opacity(0.82), in: Capsule())
                                .position(x: min(max(44, knobX), max(44, w - 44)), y: -12)
                        }
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .contentShape(Rectangle())
                    .gesture(
                        DragGesture(minimumDistance: 0)
                            .onChanged { value in
                                if !isScrubbing {
                                    isScrubbing = true
                                    onScrubStarted()
                                }
                                let nextFrac = min(1.0, max(0.0, value.location.x / w))
                                let target = Double(nextFrac) * safeDur
                                currentTime = target
                                onScrubChanged(target)
                            }
                            .onEnded { value in
                                let nextFrac = min(1.0, max(0.0, value.location.x / w))
                                let target = Double(nextFrac) * safeDur
                                currentTime = target
                                isScrubbing = false
                                onSeekEnded(target)
                            }
                    )
                }
                .frame(height: 36)

                Text("-\(formatShortClock(remaining))")
                    .font(.system(size: 11.5, weight: .semibold, design: .monospaced))
                    .monospacedDigit()
                    .foregroundStyle(.white.opacity(0.78))
                    .frame(minWidth: 44, alignment: .trailing)
            }

            HStack(spacing: 16) {
                Button(action: onToggleMute) {
                    Image(systemName: isMuted ? "speaker.slash.fill" : "speaker.wave.2.fill")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(.white)
                        .frame(width: 36, height: 36)
                        .background(Color.white.opacity(0.14))
                        .clipShape(Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(isMuted ? L10n.t("取消静音", "Unmute") : L10n.t("静音", "Mute"))

                Spacer()

                Button(action: onTogglePlay) {
                    Image(systemName: isPlaying ? "pause.fill" : "play.fill")
                        .font(.system(size: 18, weight: .bold))
                        .foregroundStyle(.black)
                        .frame(width: 48, height: 48)
                        .background(Color.white)
                        .clipShape(Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(isPlaying ? L10n.t("暂停", "Pause") : L10n.t("播放", "Play"))

                Spacer()

                Button(action: onCycleSpeed) {
                    Text(speedLabel)
                        .font(.system(size: 12.5, weight: .bold, design: .monospaced))
                        .monospacedDigit()
                        .foregroundStyle(.white)
                        .padding(.horizontal, 11)
                        .frame(height: 36)
                        .background(Color.white.opacity(0.14))
                        .clipShape(Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(L10n.t("播放倍速 \(speedLabel)", "Playback speed \(speedLabel)"))
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .background(Color(rokHex: "#1C1C1E").opacity(0.88))
        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 20, style: .continuous)
                .stroke(Color.white.opacity(0.14), lineWidth: 0.8)
        )
    }
}

final class ChatAttachmentImageCache: @unchecked Sendable {
    static let shared = ChatAttachmentImageCache()
    private let cache: NSCache<NSString, UIImage> = {
        let c = NSCache<NSString, UIImage>()
        c.totalCostLimit = 64 * 1024 * 1024
        c.countLimit = 80
        return c
    }()
    private let bestCache: NSCache<NSString, UIImage> = {
        let c = NSCache<NSString, UIImage>()
        c.totalCostLimit = 48 * 1024 * 1024
        c.countLimit = 80
        return c
    }()
    private let fullCache: NSCache<NSString, UIImage> = {
        let c = NSCache<NSString, UIImage>()
        c.totalCostLimit = 96 * 1024 * 1024
        c.countLimit = 48
        return c
    }()
    private let dimsLock = NSLock()
    private var knownDimensions: [String: CGSize] = [:]

    private func recordDimensions(of image: UIImage, forKey key: String) {
        guard image.size.width > 0 && image.size.height > 0 else { return }
        dimsLock.lock()
        knownDimensions[key] = image.size
        dimsLock.unlock()
    }

    func dimensions(forKey key: String) -> CGSize? {
        dimsLock.lock()
        defer { dimsLock.unlock() }
        return knownDimensions[key]
    }

    static func canonicalKey(agentId: String, attachment: AttachmentRef) -> String {
        if let path = attachment.path, !path.isEmpty {
            return "\(agentId)|\(path)"
        }
        return "inline|\(attachment.name)|\(attachment.dataUrl?.count ?? 0)"
    }

    private static func pixelCost(_ image: UIImage) -> Int {
        let area = Int(image.size.width * image.size.height * image.scale * image.scale)
        return max(1, area * 4)
    }

    private static func pixelArea(_ image: UIImage) -> CGFloat {
        image.size.width * image.scale * image.size.height * image.scale
    }

    func memoryImage(forKey key: String) -> UIImage? {
        cache.object(forKey: key as NSString)
    }

    func memoryBestImage(agentId: String, attachment: AttachmentRef) -> UIImage? {
        let key = Self.canonicalKey(agentId: agentId, attachment: attachment)
        return fullCache.object(forKey: key as NSString) ?? bestCache.object(forKey: key as NSString)
    }

    func loadImage(forKey key: String, maxPixelSize: CGFloat = 960) async -> UIImage? {
        if let mem = cache.object(forKey: key as NSString) {
            return mem
        }
        let img = await Task.detached(priority: .userInitiated) { () -> UIImage? in
            guard let data = MediaDiskCache.shared.readImageData(forKey: key) else { return nil }
            return Self.decodeDownsampled(data: data, maxPixelSize: maxPixelSize)
        }.value
        if let img {
            cache.setObject(img, forKey: key as NSString, cost: Self.pixelCost(img))
            recordDimensions(of: img, forKey: key)
        }
        return img
    }

    func loadBestImage(agentId: String, attachment: AttachmentRef, maxPixelSize: CGFloat = 960) async -> UIImage? {
        let key = Self.canonicalKey(agentId: agentId, attachment: attachment)
        if let hit = fullCache.object(forKey: key as NSString) ?? bestCache.object(forKey: key as NSString) {
            return hit
        }
        let img = await Task.detached(priority: .userInitiated) { () -> UIImage? in
            guard let data = MediaDiskCache.shared.readImageData(forKey: "best|\(key)") else { return nil }
            return Self.decodeDownsampled(data: data, maxPixelSize: maxPixelSize)
        }.value
        if let img {
            bestCache.setObject(img, forKey: key as NSString, cost: Self.pixelCost(img))
            recordDimensions(of: img, forKey: key)
        }
        return img
    }

    func image(forKey key: String) -> UIImage? {
        if let mem = cache.object(forKey: key as NSString) {
            return mem
        }
        if let data = MediaDiskCache.shared.readImageData(forKey: key),
           let img = UIImage(data: data) {
            cache.setObject(img, forKey: key as NSString, cost: Self.pixelCost(img))
            return img
        }
        return nil
    }

    func store(_ image: UIImage, forKey key: String, rawData: Data? = nil) {
        cache.setObject(image, forKey: key as NSString, cost: Self.pixelCost(image))
        recordDimensions(of: image, forKey: key)
        DispatchQueue.global(qos: .utility).async {
            if let data = rawData ?? image.jpegData(compressionQuality: 0.85) {
                MediaDiskCache.shared.writeImageData(data, forKey: key)
            }
        }
    }

    func bestImage(agentId: String, attachment: AttachmentRef) -> UIImage? {
        let key = Self.canonicalKey(agentId: agentId, attachment: attachment)
        if let hit = fullCache.object(forKey: key as NSString) ?? bestCache.object(forKey: key as NSString) {
            return hit
        }
        if let data = MediaDiskCache.shared.readImageData(forKey: "best|\(key)"),
           let img = UIImage(data: data) {
            bestCache.setObject(img, forKey: key as NSString, cost: Self.pixelCost(img))
            return img
        }
        return nil
    }

    func fullImage(agentId: String, attachment: AttachmentRef) -> UIImage? {
        let key = Self.canonicalKey(agentId: agentId, attachment: attachment)
        if let hit = fullCache.object(forKey: key as NSString) {
            return hit
        }
        if let data = MediaDiskCache.shared.readImageData(forKey: "full|\(key)"),
           let img = UIImage(data: data) {
            fullCache.setObject(img, forKey: key as NSString, cost: Self.pixelCost(img))
            return img
        }
        return nil
    }

    func storeBest(_ image: UIImage, agentId: String, attachment: AttachmentRef, rawData: Data? = nil) {
        let key = Self.canonicalKey(agentId: agentId, attachment: attachment)
        if let existing = bestCache.object(forKey: key as NSString),
           Self.pixelArea(existing) > Self.pixelArea(image) {
            return
        }
        bestCache.setObject(image, forKey: key as NSString, cost: Self.pixelCost(image))
        recordDimensions(of: image, forKey: key)
        DispatchQueue.global(qos: .utility).async {
            if let data = rawData ?? image.jpegData(compressionQuality: 0.85) {
                MediaDiskCache.shared.writeImageData(data, forKey: "best|\(key)")
            }
        }
    }

    func storeFull(_ image: UIImage, agentId: String, attachment: AttachmentRef, rawData: Data? = nil) {
        let key = Self.canonicalKey(agentId: agentId, attachment: attachment)
        let cost = Self.pixelCost(image)
        fullCache.setObject(image, forKey: key as NSString, cost: cost)
        bestCache.setObject(image, forKey: key as NSString, cost: cost)
        recordDimensions(of: image, forKey: key)
        DispatchQueue.global(qos: .utility).async {
            if let data = rawData ?? image.jpegData(compressionQuality: 0.92) {
                MediaDiskCache.shared.writeImageData(data, forKey: "full|\(key)")
                MediaDiskCache.shared.writeImageData(data, forKey: "best|\(key)")
            }
        }
    }

    static func decodeDownsampled(data: Data, maxPixelSize: CGFloat = 960) -> UIImage? {
        let sourceOpts = [kCGImageSourceShouldCache: false] as CFDictionary
        guard let source = CGImageSourceCreateWithData(data as CFData, sourceOpts) else {
            return UIImage(data: data)
        }
        let thumbOpts: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixelSize,
        ]
        guard let cgImg = CGImageSourceCreateThumbnailAtIndex(source, 0, thumbOpts as CFDictionary) else {
            return UIImage(data: data)
        }
        return UIImage(cgImage: cgImg)
    }
}

struct RemoteAttachmentImage: View {
    let att: AttachmentRef
    let agentId: String
    let http: RokBotHTTPClient
    let palette: RokBotPalette
    var maxSize: CGFloat? = nil
    var fixedSize: CGSize? = nil
    private var p: RokBotPalette { palette }
    let onOpenImage: (UIImage) -> Void

    @Environment(\.rokBotListScrolling) private var isListScrolling
    @State private var image: UIImage?
    @State private var loadFailed = false
    @State private var retryNonce = 0

    private var targetSize: CGSize {
        if let fixedSize { return fixedSize }
        let isPad = UIDevice.current.userInterfaceIdiom == .pad
        let known = ChatAttachmentImageCache.shared.dimensions(forKey: cacheKey)
            ?? ChatAttachmentImageCache.shared.dimensions(forKey: ChatAttachmentImageCache.canonicalKey(agentId: agentId, attachment: att))
        let w = att.width ?? image.map { Int($0.size.width.rounded()) } ?? known.map { Int($0.width.rounded()) }
        let h = att.height ?? image.map { Int($0.size.height.rounded()) } ?? known.map { Int($0.height.rounded()) }
        var box = ImageSizing.boxSize(width: w, height: h, isPad: isPad)
        if let maxSize, max(box.width, box.height) > maxSize {
            let ratio = maxSize / max(box.width, box.height)
            box = CGSize(width: (box.width * ratio).rounded(), height: (box.height * ratio).rounded())
        }
        return box
    }

    private var cacheKey: String {
        if let path = att.path, !path.isEmpty {
            return "\(agentId)|\(path)|\(Int(maxSize ?? 960))"
        }
        return "inline|\(att.name)|\(att.dataUrl?.count ?? 0)"
    }

    var body: some View {
        let box = targetSize
        let cachedHit = image
            ?? ChatAttachmentImageCache.shared.memoryImage(forKey: cacheKey)
            ?? ChatAttachmentImageCache.shared.memoryBestImage(agentId: agentId, attachment: att)
        ZStack {
            if let displayImg = cachedHit {
                Button {
                    onOpenImage(displayImg)
                } label: {
                    Image(uiImage: displayImg)
                        .resizable()
                        .scaledToFill()
                        .frame(width: box.width, height: box.height)
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                }
                .buttonStyle(.plain)
            } else if loadFailed {
                Button {
                    RokBotHaptics.lightClick()
                    loadFailed = false
                    retryNonce += 1
                } label: {
                    VStack(spacing: 6) {
                        Image(systemName: "photo.badge.exclamationmark")
                            .font(.system(size: 22))
                            .foregroundStyle(p.textMuted)
                        Text(L10n.t("图片不可用 · 点按重试", "Media unavailable · Tap to retry"))
                            .font(.system(size: 11.5, weight: .medium))
                            .foregroundStyle(p.textSecondary)
                            .multilineTextAlignment(.center)
                    }
                    .padding(12)
                    .frame(width: box.width, height: box.height)
                    .background(p.bgSurface2)
                    .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(p.border, lineWidth: 1))
                }
                .buttonStyle(.plain)
            } else {
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .fill(p.bgSurface2)
                    .frame(width: box.width, height: box.height)
            }
        }
        .task(id: "\(att.path ?? att.name)|\(retryNonce)") {
            loadFailed = false
            let key = cacheKey
            if retryNonce == 0 {
                if (ChatAttachmentImageCache.shared.memoryImage(forKey: key)
                    ?? ChatAttachmentImageCache.shared.memoryBestImage(agentId: agentId, attachment: att)) != nil {
                    return
                }
                await ChatScrollActivityMonitor.shared.waitUntilScrollSettles(settleNs: 120_000_000)
                if Task.isCancelled { return }
                if let diskCached = await ChatAttachmentImageCache.shared.loadImage(forKey: key) {
                    image = diskCached
                    return
                }
                if let diskBest = await ChatAttachmentImageCache.shared.loadBestImage(agentId: agentId, attachment: att) {
                    image = diskBest
                    return
                }
            }
            if let urlStr = att.dataUrl {
                let decoded = await Task.detached(priority: .userInitiated) {
                    DataURLImageDecoder.decodeDownsampled(urlStr, maxPixelSize: 960)
                }.value
                if let img = decoded {
                    ChatAttachmentImageCache.shared.store(img, forKey: key)
                    ChatAttachmentImageCache.shared.storeBest(img, agentId: agentId, attachment: att)
                    image = img
                    return
                }
            }
            if let spec = await resolveAttachmentStreamRequest(att: att, agentId: agentId, http: http, maxWidth: 720) {
                let loaded = await ProgressiveImageLoader.load(
                    url: spec.url,
                    headers: spec.headers,
                    maxPixelSize: 960,
                    onProgressiveUpdate: nil
                )
                if let loaded {
                    ChatAttachmentImageCache.shared.store(loaded.image, forKey: key, rawData: loaded.rawData)
                    ChatAttachmentImageCache.shared.storeBest(loaded.image, agentId: agentId, attachment: att)
                    image = loaded.image
                    return
                }
            }
            if let path = att.path, let dataUrl = try? await http.readAttachmentImage(path: path, agentId: agentId) {
                let decoded = await Task.detached(priority: .userInitiated) {
                    DataURLImageDecoder.decodeDownsampled(dataUrl, maxPixelSize: 960)
                }.value
                if let img = decoded {
                    ChatAttachmentImageCache.shared.store(img, forKey: key)
                    ChatAttachmentImageCache.shared.storeBest(img, agentId: agentId, attachment: att)
                    image = img
                    return
                }
            }
            loadFailed = true
        }
    }
}

struct ContextInspectorSheet: View {
    let agentId: String
    var agentName: String = ""
    let session: AppSessionViewModel

    var body: some View {
        ContextInspectorView(
            agentId: agentId,
            agentName: agentName.isEmpty ? (session.home.agent(for: agentId)?.name ?? agentId) : agentName,
            session: session
        )
    }
}
