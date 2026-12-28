import AVFoundation
import AVKit
import ObjectiveC
import Photos
import QuickLook
import RokBotCore
import SwiftUI
import UIKit
import UniformTypeIdentifiers

// MARK: - Interactive Pop Gesture Enabler (Restores Swipe-Back with Hidden Back Button)

/// Re-enables UIKit's `interactivePopGestureRecognizer` when `.navigationBarBackButtonHidden(true)`
/// is active, while safely blocking edge-pop on the root view controller so the stack never freezes.
struct InteractivePopGestureEnabler: UIViewControllerRepresentable {
    var isEnabled: Bool = true

    func makeCoordinator() -> Coordinator {
        Coordinator(isEnabled: isEnabled)
    }

    func makeUIViewController(context: Context) -> PopEnablerController {
        let vc = PopEnablerController()
        vc.coordinator = context.coordinator
        return vc
    }

    func updateUIViewController(_ uiViewController: PopEnablerController, context: Context) {
        context.coordinator.isEnabled = isEnabled
        uiViewController.ensurePopGestureEnabled()
    }

    static func dismantleUIViewController(_ uiViewController: PopEnablerController, coordinator: Coordinator) {
        if let nav = coordinator.navigationController,
           let pop = nav.interactivePopGestureRecognizer,
           pop.delegate === coordinator {
            pop.delegate = nil
            pop.isEnabled = nav.viewControllers.count > 1
        }
        coordinator.navigationController = nil
    }

    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        var isEnabled: Bool
        weak var navigationController: UINavigationController?

        init(isEnabled: Bool) {
            self.isEnabled = isEnabled
        }

        private static func isHorizontallyScrollable(_ scrollView: UIScrollView) -> Bool {
            scrollView.isScrollEnabled && scrollView.contentSize.width > scrollView.bounds.width + 1
        }

        private static func enclosingHorizontalScrollView(from view: UIView, stopAt rootView: UIView) -> UIScrollView? {
            var current: UIView? = view
            while let node = current {
                if let sv = node as? UIScrollView, isHorizontallyScrollable(sv) {
                    return sv
                }
                if node === rootView { break }
                current = node.superview
            }
            return nil
        }

        private static func isInsideHorizontalMediaHost(from view: UIView, stopAt rootView: UIView) -> Bool {
            var current: UIView? = view
            while let node = current {
                if node is HorizontalMediaSwipeHostView { return true }
                if node === rootView { break }
                current = node.superview
            }
            return false
        }

        func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
            guard isEnabled, let nav = navigationController else { return false }
            guard nav.viewControllers.count > 1 && nav.presentedViewController == nil else { return false }
            if let view = gestureRecognizer.view {
                let touchPoint = gestureRecognizer.location(in: view)
                if let hitView = view.hitTest(touchPoint, with: nil) {
                    if Self.isInsideHorizontalMediaHost(from: hitView, stopAt: view) {
                        return false
                    }
                    if let horizontalScroll = Self.enclosingHorizontalScrollView(from: hitView, stopAt: view),
                       horizontalScroll.contentOffset.x > -horizontalScroll.adjustedContentInset.left + 0.5 {
                        return false
                    }
                }
            }
            return true
        }

        func gestureRecognizer(
            _ gestureRecognizer: UIGestureRecognizer,
            shouldBeRequiredToFailBy otherGestureRecognizer: UIGestureRecognizer
        ) -> Bool {
            guard isEnabled,
                  let nav = navigationController,
                  nav.viewControllers.count > 1,
                  nav.presentedViewController == nil,
                  let scrollView = otherGestureRecognizer.view as? UIScrollView,
                  Self.isHorizontallyScrollable(scrollView) else {
                return false
            }
            return scrollView.contentOffset.x <= -scrollView.adjustedContentInset.left + 0.5
        }

        func gestureRecognizer(
            _ gestureRecognizer: UIGestureRecognizer,
            shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer
        ) -> Bool {
            false
        }
    }

    final class PopEnablerController: UIViewController {
        weak var coordinator: Coordinator?

        override func didMove(toParent parent: UIViewController?) {
            super.didMove(toParent: parent)
            ensurePopGestureEnabled()
        }

        override func viewWillAppear(_ animated: Bool) {
            super.viewWillAppear(animated)
            ensurePopGestureEnabled()
        }

        override func viewDidAppear(_ animated: Bool) {
            super.viewDidAppear(animated)
            ensurePopGestureEnabled()
        }

        func ensurePopGestureEnabled() {
            guard let nav = navigationController,
                  let pop = nav.interactivePopGestureRecognizer else { return }
            coordinator?.navigationController = nav
            pop.isEnabled = coordinator?.isEnabled ?? true
            pop.delegate = coordinator
        }
    }
}

extension View {
    func enableInteractivePopGesture(enabled: Bool = true) -> some View {
        background(InteractivePopGestureEnabler(isEnabled: enabled))
    }
}

// MARK: - Library File Preview Modal (MediaLightbox + FilePreviewSheet / QLPreviewController)

struct LibraryPreviewItem: Identifiable, Equatable {
    let id: String
    let agentId: String
    let name: String
    let contentType: String?
    let sizeBytes: Int?

    init(agentId: String, file: JSONValue) {
        let name = file["name"]?.text ?? "file"
        self.id = "\(agentId)::\(name)"
        self.agentId = agentId
        self.name = name
        self.contentType = file["contentType"]?.text
        self.sizeBytes = file["sizeBytes"]?.int
    }

    var previewKind: LibraryPreviewKind {
        LibraryFileRouter.previewKind(fileName: name, contentType: contentType)
    }
}

struct LibraryFilePreviewModal: View {
    let item: LibraryPreviewItem
    let http: RokBotHTTPClient
    let onDismiss: () -> Void

    @Environment(\.colorScheme) private var scheme
    @State private var isLoading = true
    @State private var errorMessage: String? = nil
    @State private var localURL: URL? = nil
    @State private var loadedImage: UIImage? = nil

    // Image Lightbox gesture states
    @State private var imageZoom: CGFloat = 1.0
    @State private var pinchBaseZoom: CGFloat? = nil
    @State private var imageOffset: CGSize = .zero
    @State private var lastImageOffset: CGSize = .zero
    @State private var dismissDragY: CGFloat = 0
    @State private var savedToPhotos: Bool = false

    // Video / Audio player
    @State private var avPlayer: AVPlayer? = nil
    @State private var videoZoom: CGFloat = 1.0
    @State private var videoPinchBase: CGFloat? = nil
    @State private var videoOffset: CGSize = .zero
    @State private var lastVideoOffset: CGSize = .zero
    @State private var isPlayingAudio: Bool = false
    @State private var audioDuration: Double = 0
    @State private var audioCurrentTime: Double = 0
    @State private var audioObserver: Any? = nil

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        Group {
            switch item.previewKind {
            case .image:
                imageLightboxBody(palette: p)
            case .video:
                videoLightboxBody(palette: p)
            case .audio:
                audioPreviewSheetBody(palette: p)
            case .document:
                documentPreviewSheetBody(palette: p)
            }
        }
        .task(id: item.id) {
            await loadFile()
        }
        .onDisappear {
            cleanupPlayer()
        }
    }

    @ViewBuilder
    private func imageLightboxBody(palette p: RokBotPalette) -> some View {
        let backdropOpacity = 1.0 - 0.8 * min(1.0, abs(dismissDragY) / 280.0)
        ZStack {
            Color.black.opacity(backdropOpacity).ignoresSafeArea()

            if isLoading {
                ProgressView()
                    .tint(.white)
                    .scaleEffect(1.2)
            } else if let errorMessage {
                errorRetryView(errorMessage, darkBackdrop: true, palette: p)
            } else if let img = loadedImage {
                GeometryReader { geo in
                    Image(uiImage: img)
                        .resizable()
                        .scaledToFit()
                        .scaleEffect(imageZoom)
                        .offset(x: imageOffset.width, y: imageOffset.height + dismissDragY)
                        .frame(width: geo.size.width, height: geo.size.height)
                        .contentShape(Rectangle())
                        .gesture(
                            SpatialTapGesture(count: 2)
                                .onEnded { _ in
                                    RokBotHaptics.tick()
                                    withAnimation(.spring(response: 0.28, dampingFraction: 0.8)) {
                                        if imageZoom < 1.5 {
                                            imageZoom = 2.0
                                        } else {
                                            imageZoom = 1.0
                                            imageOffset = .zero
                                            lastImageOffset = .zero
                                        }
                                    }
                                }
                        )
                        .simultaneousGesture(
                            MagnifyGesture()
                                .onChanged { value in
                                    if pinchBaseZoom == nil { pinchBaseZoom = imageZoom }
                                    let base = pinchBaseZoom ?? imageZoom
                                    imageZoom = min(max(base * value.magnification, 0.8), 5.0)
                                }
                                .onEnded { _ in
                                    pinchBaseZoom = nil
                                    withAnimation(.spring(response: 0.26, dampingFraction: 0.8)) {
                                        imageZoom = min(max(imageZoom, 1.0), 5.0)
                                        if imageZoom <= 1.02 {
                                            imageZoom = 1.0
                                            imageOffset = .zero
                                            lastImageOffset = .zero
                                        }
                                    }
                                }
                        )
                        .simultaneousGesture(
                            DragGesture()
                                .onChanged { value in
                                    if imageZoom > 1.05 {
                                        imageOffset = CGSize(
                                            width: lastImageOffset.width + value.translation.width,
                                            height: lastImageOffset.height + value.translation.height
                                        )
                                    } else {
                                        dismissDragY = value.translation.height
                                    }
                                }
                                .onEnded { value in
                                    if imageZoom > 1.05 {
                                        lastImageOffset = imageOffset
                                    } else if abs(value.translation.height) > 120 || abs(value.predictedEndTranslation.height) > 250 {
                                        RokBotHaptics.lightClick()
                                        onDismiss()
                                    } else {
                                        withAnimation(.spring(response: 0.28, dampingFraction: 0.8)) {
                                            dismissDragY = 0
                                        }
                                    }
                                }
                        )
                }
            }

            // Top chrome
            VStack {
                HStack(spacing: 10) {
                    Button {
                        RokBotHaptics.lightClick()
                        onDismiss()
                    } label: {
                        Image(systemName: "xmark")
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundStyle(.white)
                            .frame(width: 38, height: 38)
                            .background(Color.black.opacity(0.55))
                            .clipShape(Circle())
                    }
                    .buttonStyle(.plain)

                    Spacer()

                    Text(item.name)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(.white)
                        .lineLimit(1)
                        .truncationMode(.middle)

                    Spacer()

                    HStack(spacing: 8) {
                        if let img = loadedImage {
                            Button {
                                saveImageToPhotos(img)
                            } label: {
                                Image(systemName: savedToPhotos ? "checkmark" : "square.and.arrow.down")
                                    .font(.system(size: 15, weight: .semibold))
                                    .foregroundStyle(savedToPhotos ? Color.green : .white)
                                    .frame(width: 38, height: 38)
                                    .background(Color.black.opacity(0.55))
                                    .clipShape(Circle())
                            }
                            .buttonStyle(.plain)
                        }
                        if let localURL {
                            ShareLink(item: localURL) {
                                Image(systemName: "square.and.arrow.up")
                                    .font(.system(size: 15, weight: .semibold))
                                    .foregroundStyle(.white)
                                    .frame(width: 38, height: 38)
                                    .background(Color.black.opacity(0.55))
                                    .clipShape(Circle())
                            }
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 12)
                Spacer()
            }
        }
    }

    @ViewBuilder
    private func videoLightboxBody(palette p: RokBotPalette) -> some View {
        ZStack {
            Color.black.ignoresSafeArea()
            if isLoading {
                ProgressView().tint(.white).scaleEffect(1.2)
            } else if let errorMessage {
                errorRetryView(errorMessage, darkBackdrop: true, palette: p)
            } else if let avPlayer {
                VideoPlayer(player: avPlayer)
                    .scaleEffect(videoZoom)
                    .offset(videoOffset)
                    .ignoresSafeArea()
                    .onAppear { avPlayer.play() }
                    .gesture(
                        SpatialTapGesture(count: 2)
                            .onEnded { _ in
                                RokBotHaptics.tick()
                                withAnimation(.spring(response: 0.28, dampingFraction: 0.8)) {
                                    if videoZoom < 1.5 {
                                        videoZoom = 2.0
                                    } else {
                                        videoZoom = 1.0
                                        videoOffset = .zero
                                        lastVideoOffset = .zero
                                    }
                                }
                            }
                    )
                    .simultaneousGesture(
                        MagnifyGesture()
                            .onChanged { value in
                                if videoPinchBase == nil { videoPinchBase = videoZoom }
                                let base = videoPinchBase ?? videoZoom
                                videoZoom = min(max(base * value.magnification, 0.8), 5.0)
                            }
                            .onEnded { _ in
                                videoPinchBase = nil
                                withAnimation(.spring(response: 0.26, dampingFraction: 0.8)) {
                                    videoZoom = min(max(videoZoom, 1.0), 5.0)
                                    if videoZoom <= 1.02 {
                                        videoZoom = 1.0
                                        videoOffset = .zero
                                        lastVideoOffset = .zero
                                    }
                                }
                            }
                    )
                    .simultaneousGesture(
                        DragGesture()
                            .onChanged { value in
                                guard videoZoom > 1.05 else { return }
                                videoOffset = CGSize(
                                    width: lastVideoOffset.width + value.translation.width,
                                    height: lastVideoOffset.height + value.translation.height
                                )
                            }
                            .onEnded { _ in
                                guard videoZoom > 1.05 else { return }
                                lastVideoOffset = videoOffset
                            }
                    )
            }

            VStack {
                HStack {
                    Button {
                        RokBotHaptics.lightClick()
                        onDismiss()
                    } label: {
                        Image(systemName: "xmark")
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundStyle(.white)
                            .frame(width: 38, height: 38)
                            .background(Color.black.opacity(0.55))
                            .clipShape(Circle())
                    }
                    .buttonStyle(.plain)
                    Spacer()
                    Text(item.name)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(.white)
                        .lineLimit(1)
                    Spacer()
                    if let localURL {
                        ShareLink(item: localURL) {
                            Image(systemName: "square.and.arrow.up")
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(.white)
                                .frame(width: 38, height: 38)
                                .background(Color.black.opacity(0.55))
                                .clipShape(Circle())
                        }
                    } else {
                        Color.clear.frame(width: 38, height: 38)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 12)
                Spacer()
            }
        }
    }

    @ViewBuilder
    private func audioPreviewSheetBody(palette p: RokBotPalette) -> some View {
        NavigationStack {
            VStack(spacing: 22) {
                Spacer(minLength: 8)
                ZStack {
                    RoundedRectangle(cornerRadius: 24, style: .continuous)
                        .fill(p.bgSurface2)
                        .frame(width: 156, height: 156)
                    Image(systemName: isPlayingAudio ? "waveform" : "music.note")
                        .font(.system(size: 46, weight: .semibold))
                        .foregroundStyle(p.blueAccent)
                }

                VStack(spacing: 4) {
                    Text(item.name)
                        .font(.system(size: 17, weight: .bold))
                        .foregroundStyle(p.textPrimary)
                        .lineLimit(2)
                        .multilineTextAlignment(.center)
                    if let sz = item.sizeBytes, sz > 0 {
                        Text(ByteCountFormatter.string(fromByteCount: Int64(sz), countStyle: .file))
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(p.textSecondary)
                    }
                }
                .padding(.horizontal, 20)

                if isLoading {
                    ProgressView()
                } else if let errorMessage {
                    errorRetryView(errorMessage, darkBackdrop: false, palette: p)
                } else {
                    VStack(spacing: 12) {
                        if audioDuration > 0 {
                            Slider(
                                value: Binding(
                                    get: { audioCurrentTime },
                                    set: { next in
                                        audioCurrentTime = next
                                        avPlayer?.seek(to: CMTime(seconds: next, preferredTimescale: 600))
                                    }
                                ),
                                in: 0...max(0.1, audioDuration)
                            )
                            .tint(p.accent)
                            .padding(.horizontal, 24)
                        }

                        HStack(spacing: 24) {
                            Button {
                                RokBotHaptics.tick()
                                let next = max(0, audioCurrentTime - 15)
                                audioCurrentTime = next
                                avPlayer?.seek(to: CMTime(seconds: next, preferredTimescale: 600))
                            } label: {
                                Image(systemName: "gobackward.15")
                                    .font(.system(size: 22))
                                    .foregroundStyle(p.textPrimary)
                            }
                            .buttonStyle(.plain)

                            Button {
                                RokBotHaptics.lightClick()
                                toggleAudio()
                            } label: {
                                Image(systemName: isPlayingAudio ? "pause.circle.fill" : "play.circle.fill")
                                    .font(.system(size: 56))
                                    .foregroundStyle(p.accent)
                            }
                            .buttonStyle(.plain)

                            Button {
                                RokBotHaptics.tick()
                                let maxT = audioDuration > 0 ? audioDuration : audioCurrentTime + 15
                                let next = min(maxT, audioCurrentTime + 15)
                                audioCurrentTime = next
                                avPlayer?.seek(to: CMTime(seconds: next, preferredTimescale: 600))
                            } label: {
                                Image(systemName: "goforward.15")
                                    .font(.system(size: 22))
                                    .foregroundStyle(p.textPrimary)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                Spacer(minLength: 16)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(p.bgPaper.ignoresSafeArea())
            .navigationTitle(L10n.t("音频预览", "Audio Preview"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L10n.t("关闭", "Close")) { onDismiss() }
                }
                if let localURL {
                    ToolbarItem(placement: .topBarTrailing) {
                        ShareLink(item: localURL) {
                            Image(systemName: "square.and.arrow.up")
                        }
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func documentPreviewSheetBody(palette p: RokBotPalette) -> some View {
        if !isLoading, errorMessage == nil, let localURL {
            FilePreviewSheet(
                filename: item.name,
                mimeType: item.contentType,
                sizeBytes: item.sizeBytes,
                fileURL: localURL
            )
        } else {
            NavigationStack {
                Group {
                    if isLoading {
                        VStack(spacing: 12) {
                            ProgressView()
                            Text(L10n.t("正在加载文件…", "Loading file…"))
                                .font(.subheadline)
                                .foregroundStyle(p.textSecondary)
                        }
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                    } else if let errorMessage {
                        errorRetryView(errorMessage, darkBackdrop: false, palette: p)
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                    }
                }
                .background(p.bgPaper.ignoresSafeArea())
                .navigationTitle(item.name)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(L10n.t("关闭", "Close")) { onDismiss() }
                    }
                }
            }
        }
    }

    private func errorRetryView(_ msg: String, darkBackdrop: Bool, palette p: RokBotPalette) -> some View {
        VStack(spacing: 12) {
            Image(systemName: "exclamationmark.triangle")
                .font(.system(size: 30))
                .foregroundStyle(darkBackdrop ? .white : p.warning)
            Text(msg)
                .font(.subheadline)
                .foregroundStyle(darkBackdrop ? .white.opacity(0.85) : p.textSecondary)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 24)
            Button(L10n.t("重试", "Retry")) {
                Task { await loadFile() }
            }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(p.accentText)
            .padding(.horizontal, 18)
            .padding(.vertical, 8)
            .background(p.accent)
            .clipShape(Capsule())
        }
    }

    private func loadFile() async {
        isLoading = true
        errorMessage = nil
        cleanupPlayer()

        let safeName = item.name.replacingOccurrences(of: "/", with: "_")
        let dest = FileManager.default.temporaryDirectory
            .appendingPathComponent("rokbot_lib_\(abs(item.id.hashValue))_\(safeName)")

        do {
            let data: Data
            if FileManager.default.fileExists(atPath: dest.path),
               let cached = try? Data(contentsOf: dest),
               !cached.isEmpty {
                data = cached
            } else {
                let fetched = try await http.fetchLibraryFileContent(agentId: item.agentId, name: item.name)
                try fetched.data.write(to: dest)
                data = fetched.data
            }

            localURL = dest
            switch item.previewKind {
            case .image:
                if let img = UIImage(data: data) {
                    loadedImage = img
                } else {
                    errorMessage = L10n.t("无法解析此图片", "Could not decode image")
                }
            case .video, .audio:
                let player = AVPlayer(url: dest)
                avPlayer = player
                if item.previewKind == .audio {
                    let obs = player.addPeriodicTimeObserver(
                        forInterval: CMTime(seconds: 0.2, preferredTimescale: 600),
                        queue: .main
                    ) { time in
                        MainActor.assumeIsolated {
                            audioCurrentTime = time.seconds.isFinite ? max(0, time.seconds) : 0
                            if let d = player.currentItem?.duration.seconds, d.isFinite, d > 0 {
                                audioDuration = d
                                if audioCurrentTime >= d - 0.05 {
                                    isPlayingAudio = false
                                    player.seek(to: .zero)
                                    player.pause()
                                    audioCurrentTime = 0
                                }
                            }
                        }
                    }
                    audioObserver = obs
                }
            case .document:
                break
            }
        } catch {
            errorMessage = error.localizedDescription
        }
        isLoading = false
    }

    private func toggleAudio() {
        guard let avPlayer else { return }
        if isPlayingAudio {
            avPlayer.pause()
            isPlayingAudio = false
        } else {
            avPlayer.play()
            isPlayingAudio = true
        }
    }

    private func cleanupPlayer() {
        if let obs = audioObserver, let avPlayer {
            avPlayer.removeTimeObserver(obs)
        }
        audioObserver = nil
        avPlayer?.pause()
        avPlayer = nil
        isPlayingAudio = false
    }

    private func saveImageToPhotos(_ image: UIImage) {
        PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
            guard status == .authorized || status == .limited else { return }
            PHPhotoLibrary.shared().performChanges({
                PHAssetChangeRequest.creationRequestForAsset(from: image)
            }) { success, _ in
                Task { @MainActor in
                    if success {
                        RokBotHaptics.confirm()
                        savedToPhotos = true
                    } else {
                        RokBotHaptics.reject()
                    }
                }
            }
        }
    }
}

// MARK: - Shared Scroll Phase Tracker & Scroll-Safe Long-Press (Native Scroll Priority)

struct TrackScrollPhaseModifier: ViewModifier {
    @Binding var isScrolling: Bool

    func body(content: Content) -> some View {
        if #available(iOS 18.0, *) {
            content.onScrollPhaseChange { _, phase in
                let next = phase != .idle
                if isScrolling != next {
                    isScrolling = next
                }
            }
        } else {
            content
        }
    }
}

/// UIKit-backed tap + long-press overlay that strictly yields to any ancestor UIScrollView pan gesture.
/// Vertical dragging NEVER triggers long-press; holding still for `minimumPressDuration` triggers cleanly.
struct ScrollSafeRowGestureOverlay: UIViewRepresentable {
    var minimumPressDuration: TimeInterval = 0.48
    var allowableMovement: CGFloat = 8
    var isDisabled: Bool = false
    let onTap: () -> Void
    let onLongPress: () -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(onTap: onTap, onLongPress: onLongPress)
    }

    func makeUIView(context: Context) -> PassthroughGestureView {
        let view = PassthroughGestureView()
        view.backgroundColor = .clear
        view.isUserInteractionEnabled = true

        let tap = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.handleTap(_:)))
        tap.cancelsTouchesInView = false
        tap.delegate = context.coordinator

        let lp = UILongPressGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.handleLongPress(_:)))
        lp.minimumPressDuration = minimumPressDuration
        lp.allowableMovement = allowableMovement
        lp.cancelsTouchesInView = true
        lp.delegate = context.coordinator

        tap.require(toFail: lp)
        view.addGestureRecognizer(lp)
        view.addGestureRecognizer(tap)
        view.longPressRecognizer = lp
        view.tapRecognizer = tap
        return view
    }

    func updateUIView(_ uiView: PassthroughGestureView, context: Context) {
        context.coordinator.onTap = onTap
        context.coordinator.onLongPress = onLongPress
        uiView.isUserInteractionEnabled = !isDisabled
        uiView.longPressRecognizer?.minimumPressDuration = minimumPressDuration
        uiView.longPressRecognizer?.allowableMovement = allowableMovement
    }

    final class PassthroughGestureView: UIView {
        weak var longPressRecognizer: UILongPressGestureRecognizer?
        weak var tapRecognizer: UITapGestureRecognizer?
        private var didBindScrollView = false

        override func didMoveToWindow() {
            super.didMoveToWindow()
            bindAncestorScrollViewIfNeeded()
        }

        override func didMoveToSuperview() {
            super.didMoveToSuperview()
            bindAncestorScrollViewIfNeeded()
        }

        private func bindAncestorScrollViewIfNeeded() {
            guard window != nil else { return }
            var cursor = superview
            while let current = cursor {
                if let sv = current as? UIScrollView {
                    ancestorScrollView = sv
                    didBindScrollView = true
                    return
                }
                cursor = current.superview
            }
        }
        weak var ancestorScrollView: UIScrollView?
    }

    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        var onTap: () -> Void
        var onLongPress: () -> Void

        init(onTap: @escaping () -> Void, onLongPress: @escaping () -> Void) {
            self.onTap = onTap
            self.onLongPress = onLongPress
        }

        @objc func handleTap(_ recognizer: UITapGestureRecognizer) {
            if recognizer.state == .ended {
                onTap()
            }
        }

        @objc func handleLongPress(_ recognizer: UILongPressGestureRecognizer) {
            if recognizer.state == .began {
                onLongPress()
            }
        }

        func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
            if gestureRecognizer is UILongPressGestureRecognizer,
               let host = gestureRecognizer.view as? PassthroughGestureView,
               let sv = host.ancestorScrollView,
               sv.isDragging || sv.isDecelerating {
                return false
            }
            return true
        }

        func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer) -> Bool {
            // Allow scroll view pan to win cleanly while observing touches without deadlocking on touchesEnded.
            return otherGestureRecognizer.view is UIScrollView
        }
    }
}

// MARK: - Android-Aligned Flat Glass Surface & Zero-Lag Scroll Row Helpers

struct RokBotFlatRowPressStyle: ButtonStyle {
    let palette: RokBotPalette

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .overlay(
                configuration.isPressed
                    ? palette.bgSurface2.opacity(0.55)
                    : Color.clear
            )
    }
}

/// UIKit horizontal-only swipe overlay that NEVER starts on vertical drags,
/// letting UIScrollView scroll at full 120Hz with zero SwiftUI @State mutations.
struct HomeRowHorizontalSwipeOverlay: UIViewRepresentable {
    var isEnabled: Bool
    var onChanged: (CGFloat) -> Void
    var onEnded: (CGFloat, CGFloat) -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(parent: self)
    }

    func makeUIView(context: Context) -> AnchorView {
        let view = AnchorView()
        view.backgroundColor = .clear
        view.isUserInteractionEnabled = false
        view.coordinator = context.coordinator
        return view
    }

    func updateUIView(_ uiView: AnchorView, context: Context) {
        context.coordinator.parent = self
        context.coordinator.isEnabled = isEnabled
        uiView.attachIfNeeded()
    }

    static func dismantleUIView(_ uiView: AnchorView, coordinator: Coordinator) {
        coordinator.detach()
    }

    final class AnchorView: UIView {
        weak var coordinator: Coordinator?

        override func didMoveToWindow() {
            super.didMoveToWindow()
            if window == nil {
                coordinator?.detach()
            } else {
                attachIfNeeded()
            }
        }

        override func didMoveToSuperview() {
            super.didMoveToSuperview()
            if superview == nil {
                coordinator?.detach()
            } else {
                attachIfNeeded()
            }
        }

        func attachIfNeeded() {
            guard window != nil, let host = superview else { return }
            coordinator?.attach(to: host)
        }
    }

    @MainActor
    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        var parent: HomeRowHorizontalSwipeOverlay
        var isEnabled: Bool = true
        private weak var attachedHost: UIView?
        private var panGesture: UIPanGestureRecognizer?

        init(parent: HomeRowHorizontalSwipeOverlay) {
            self.parent = parent
        }

        func attach(to host: UIView) {
            if attachedHost === host { return }
            detach()
            let pan = UIPanGestureRecognizer(target: self, action: #selector(handlePan(_:)))
            pan.cancelsTouchesInView = false
            pan.delaysTouchesBegan = false
            pan.delaysTouchesEnded = false
            pan.delegate = self
            host.addGestureRecognizer(pan)
            attachedHost = host
            panGesture = pan
        }

        func detach() {
            if let old = attachedHost, let pan = panGesture {
                old.removeGestureRecognizer(pan)
            }
            attachedHost = nil
            panGesture = nil
        }

        func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
            guard isEnabled, let pan = gestureRecognizer as? UIPanGestureRecognizer else { return false }
            let v = pan.velocity(in: pan.view)
            let dx = abs(v.x)
            let dy = abs(v.y)
            return dx > dy * 1.15 && dx > 40
        }

        func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer) -> Bool {
            if otherGestureRecognizer.view is UIScrollView {
                return false
            }
            return true
        }

        func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldBeRequiredToFailBy otherGestureRecognizer: UIGestureRecognizer) -> Bool {
            return false
        }

        @objc private func handlePan(_ pan: UIPanGestureRecognizer) {
            guard let view = pan.view else { return }
            let tx = pan.translation(in: view).x
            switch pan.state {
            case .began, .changed:
                parent.onChanged(tx)
            case .ended, .cancelled, .failed:
                let vx = pan.velocity(in: view).x
                parent.onEnded(tx, vx)
            default:
                break
            }
        }
    }
}

extension View {
    func rokBotGlassPill<S: InsettableShape>(in shape: S, palette p: RokBotPalette, scheme: ColorScheme) -> some View {
        self
            .background(
                shape.fill(
                    scheme == .dark
                        ? Color(rokHex: "#1F1F1F").opacity(0.94)
                        : Color.white.opacity(0.95)
                )
            )
            .overlay(shape.stroke(p.border.opacity(scheme == .dark ? 0.85 : 0.90), lineWidth: 1))
            .shadow(color: p.shadowAmbient, radius: 6, y: 2)
    }
}
