import ImageIO
import Photos
import PhotosUI
import RokBotCore
import SwiftUI
import UIKit

// MARK: - Interactive AdjustPhotoSheet (Circular Crop + Pan/Pinch/Slider 1.0x-5.0x -> 256x256 PNG)

struct AdjustPhotoSheet: View {
    var title: String = L10n.t("调整头像", "Adjust Photo")
    var initialImage: UIImage? = nil
    var onConfirm: (_ pngBase64: String, _ croppedImage: UIImage) -> Void
    var onCancel: (() -> Void)? = nil

    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme

    @State private var sourceImage: UIImage?
    @State private var pickerItem: PhotosPickerItem?
    @State private var zoom: CGFloat = 1.0
    @State private var pinchStartZoom: CGFloat? = nil
    @State private var pinchStartOffset: CGSize = .zero
    @State private var offset: CGSize = .zero
    @State private var lastOffset: CGSize = .zero
    @State private var isDraggingOrPinching: Bool = false
    @State private var isExporting: Bool = false
    @State private var errorMessage: String?

    private let viewportSize: CGFloat = 272
    private let containerPadding: CGFloat = 36

    init(
        title: String = L10n.t("调整头像", "Adjust Photo"),
        initialImage: UIImage? = nil,
        onConfirm: @escaping (_ pngBase64: String, _ croppedImage: UIImage) -> Void,
        onCancel: (() -> Void)? = nil
    ) {
        self.title = title
        self.initialImage = initialImage
        self.onConfirm = onConfirm
        self.onCancel = onCancel
        _sourceImage = State(initialValue: initialImage)
    }

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        NavigationStack {
            VStack(spacing: 20) {
                Spacer(minLength: 8)

                if let image = sourceImage {
                    cropViewport(image: image, palette: p)
                    zoomControls(image: image, palette: p)
                } else {
                    emptyPickerPlaceholder(palette: p)
                }

                if let errorMessage {
                    Text(errorMessage)
                        .font(.footnote)
                        .foregroundStyle(p.danger)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 24)
                }

                Spacer(minLength: 8)

                actionBar(palette: p)
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 20)
            .background(p.bgPaper.ignoresSafeArea())
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L10n.t("取消", "Cancel")) {
                        onCancel?()
                        dismiss()
                    }
                }
                if sourceImage != nil {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button(L10n.t("重置", "Reset")) {
                            let prev = zoom
                            if AvatarCropMath.didSnapToBaseZoom(previousZoom: prev, newZoom: 1.0) {
                                RokBotHaptics.detent()
                            } else {
                                RokBotHaptics.tick()
                            }
                            withAnimation(.spring(response: 0.28, dampingFraction: 0.8)) {
                                zoom = 1.0
                                offset = .zero
                                lastOffset = .zero
                                pinchStartZoom = nil
                            }
                        }
                    }
                }
            }
            .onChange(of: pickerItem) { _, newItem in
                guard let newItem else { return }
                Task { await loadPickedPhoto(newItem) }
            }
        }
    }

    private func cropViewport(image: UIImage, palette p: RokBotPalette) -> some View {
        let normalized = image.normalizedUpOrientation()
        let imgW = max(1, Int(normalized.size.width * normalized.scale))
        let imgH = max(1, Int(normalized.size.height * normalized.scale))
        let minEdge = CGFloat(min(imgW, imgH))
        let baseScale = viewportSize / minEdge
        let displayW = CGFloat(imgW) * baseScale
        let displayH = CGFloat(imgH) * baseScale
        let containerSize = viewportSize + containerPadding

        return ZStack {
            Color.black.opacity(0.9)

            Image(uiImage: normalized)
                .resizable()
                .frame(width: displayW, height: displayH)
                .scaleEffect(zoom)
                .offset(offset)

            // Dimmed outer mask with crisp circular cutout
            Canvas { ctx, size in
                let rect = CGRect(origin: .zero, size: size)
                var maskPath = Path(rect)
                let circleRect = CGRect(
                    x: (size.width - viewportSize) / 2,
                    y: (size.height - viewportSize) / 2,
                    width: viewportSize,
                    height: viewportSize
                )
                maskPath.addEllipse(in: circleRect)
                ctx.fill(maskPath, with: .color(Color.black.opacity(0.55)), style: FillStyle(eoFill: true))
                ctx.stroke(Path(ellipseIn: circleRect), with: .color(Color.white.opacity(0.9)), lineWidth: 2)
            }
            .allowsHitTesting(false)

            // Floating % zoom readout pill
            VStack {
                HStack {
                    Spacer()
                    Text(AvatarCropMath.zoomPercentageText(zoom))
                        .font(.system(size: 12, weight: .semibold, design: .monospaced))
                        .monospacedDigit()
                        .foregroundStyle(.white)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 4)
                        .background(Color.black.opacity(0.62))
                        .clipShape(Capsule())
                        .overlay(Capsule().stroke(Color.white.opacity(0.18), lineWidth: 1))
                }
                .padding(10)
                Spacer()
            }
            .allowsHitTesting(false)
        }
        .frame(width: containerSize, height: containerSize)
        .clipShape(RoundedRectangle(cornerRadius: RokBotRadius.card, style: .continuous))
        .contentShape(Rectangle())
        .gesture(
            SpatialTapGesture(count: 2)
                .onEnded { value in
                    let prevZoom = zoom
                    let targetZoom = AvatarCropMath.nextDoubleTapZoom(currentZoom: prevZoom)
                    let focalX = value.location.x - containerSize / 2.0
                    let focalY = value.location.y - containerSize / 2.0
                    let next = targetZoom <= AvatarCropMath.minZoom
                        ? (zoom: AvatarCropMath.minZoom, offsetX: CGFloat(0), offsetY: CGFloat(0))
                        : AvatarCropMath.focalZoomPose(
                            imageWidth: imgW,
                            imageHeight: imgH,
                            currentZoom: prevZoom,
                            currentOffsetX: offset.width,
                            currentOffsetY: offset.height,
                            targetZoom: targetZoom,
                            focalX: focalX,
                            focalY: focalY,
                            viewportSize: viewportSize,
                            allowRubberBand: false
                        )
                    if AvatarCropMath.didSnapToBaseZoom(previousZoom: prevZoom, newZoom: next.zoom) {
                        RokBotHaptics.detent()
                    } else {
                        RokBotHaptics.tick()
                    }
                    withAnimation(.spring(response: 0.30, dampingFraction: 0.78)) {
                        zoom = next.zoom
                        offset = CGSize(width: next.offsetX, height: next.offsetY)
                        lastOffset = offset
                    }
                }
        )
        .simultaneousGesture(
            DragGesture(coordinateSpace: .local)
                .onChanged { value in
                    isDraggingOrPinching = true
                    let candidateX = lastOffset.width + value.translation.width
                    let candidateY = lastOffset.height + value.translation.height
                    let rubber = AvatarCropMath.rubberBandPose(
                        imageWidth: imgW,
                        imageHeight: imgH,
                        zoom: zoom,
                        offsetX: candidateX,
                        offsetY: candidateY,
                        viewportSize: viewportSize
                    )
                    offset = CGSize(width: rubber.offsetX, height: rubber.offsetY)
                }
                .onEnded { _ in
                    isDraggingOrPinching = false
                    let clamped = AvatarCropMath.clampPose(
                        imageWidth: imgW,
                        imageHeight: imgH,
                        zoom: zoom,
                        offsetX: offset.width,
                        offsetY: offset.height,
                        viewportSize: viewportSize
                    )
                    withAnimation(.spring(response: 0.32, dampingFraction: 0.78)) {
                        zoom = clamped.zoom
                        offset = CGSize(width: clamped.offsetX, height: clamped.offsetY)
                    }
                    lastOffset = CGSize(width: clamped.offsetX, height: clamped.offsetY)
                }
        )
        .simultaneousGesture(
            MagnifyGesture()
                .onChanged { value in
                    isDraggingOrPinching = true
                    if pinchStartZoom == nil {
                        pinchStartZoom = zoom
                        pinchStartOffset = offset
                    }
                    let startZ = pinchStartZoom ?? zoom
                    let focalX = value.startLocation.x - containerSize / 2.0
                    let focalY = value.startLocation.y - containerSize / 2.0
                    let pose = AvatarCropMath.focalZoomPose(
                        imageWidth: imgW,
                        imageHeight: imgH,
                        currentZoom: startZ,
                        currentOffsetX: pinchStartOffset.width,
                        currentOffsetY: pinchStartOffset.height,
                        targetZoom: startZ * value.magnification,
                        focalX: focalX,
                        focalY: focalY,
                        viewportSize: viewportSize,
                        allowRubberBand: true
                    )
                    zoom = pose.zoom
                    offset = CGSize(width: pose.offsetX, height: pose.offsetY)
                }
                .onEnded { _ in
                    isDraggingOrPinching = false
                    let startZ = pinchStartZoom ?? zoom
                    pinchStartZoom = nil
                    let clamped = AvatarCropMath.clampPose(
                        imageWidth: imgW,
                        imageHeight: imgH,
                        zoom: zoom,
                        offsetX: offset.width,
                        offsetY: offset.height,
                        viewportSize: viewportSize
                    )
                    if AvatarCropMath.didSnapToBaseZoom(previousZoom: startZ, newZoom: clamped.zoom) {
                        RokBotHaptics.detent()
                    }
                    withAnimation(.spring(response: 0.32, dampingFraction: 0.78)) {
                        zoom = clamped.zoom
                        offset = CGSize(width: clamped.offsetX, height: clamped.offsetY)
                    }
                    lastOffset = CGSize(width: clamped.offsetX, height: clamped.offsetY)
                }
        )
    }

    private func zoomControls(image: UIImage, palette p: RokBotPalette) -> some View {
        let normalized = image.normalizedUpOrientation()
        let imgW = max(1, Int(normalized.size.width * normalized.scale))
        let imgH = max(1, Int(normalized.size.height * normalized.scale))

        return VStack(spacing: 8) {
            HStack(spacing: 12) {
                Button {
                    applyZoom(zoom - 0.25, imgW: imgW, imgH: imgH)
                } label: {
                    Image(systemName: "minus.magnifyingglass")
                        .foregroundStyle(p.textSecondary)
                }
                .buttonStyle(.plain)

                Slider(
                    value: Binding(
                        get: { Double(zoom) },
                        set: { applyZoom(CGFloat($0), imgW: imgW, imgH: imgH) }
                    ),
                    in: Double(AvatarCropMath.minZoom)...Double(AvatarCropMath.maxZoom)
                )
                .tint(p.accent)

                Button {
                    applyZoom(zoom + 0.25, imgW: imgW, imgH: imgH)
                } label: {
                    Image(systemName: "plus.magnifyingglass")
                        .foregroundStyle(p.textSecondary)
                }
                .buttonStyle(.plain)
            }
            Text("\(AvatarCropMath.zoomPercentageText(zoom)) · \(String(format: "%.1fx", zoom))")
                .font(.caption.monospacedDigit())
                .foregroundStyle(p.textMuted)
        }
        .padding(.horizontal, 8)
    }

    private func emptyPickerPlaceholder(palette p: RokBotPalette) -> some View {
        let size = viewportSize
        return PhotosPicker(selection: $pickerItem, matching: .images) {
            VStack(spacing: 12) {
                Image(systemName: "photo.on.rectangle.angled")
                    .font(.system(size: 38, weight: .light))
                    .foregroundStyle(p.textSecondary)
                Text(L10n.t("从相册选择照片", "Choose a Photo"))
                    .font(.headline)
                    .foregroundStyle(p.textPrimary)
                Text(L10n.t("支持拖动与双指缩放（1.0x–5.0x）", "Pan and pinch to zoom (1.0x–5.0x)"))
                    .font(.caption)
                    .foregroundStyle(p.textMuted)
            }
            .frame(width: size, height: size)
            .background(p.bgSurface2)
            .clipShape(Circle())
            .overlay(Circle().stroke(p.border, style: StrokeStyle(lineWidth: 1.5, dash: [6, 4])))
        }
        .buttonStyle(.plain)
    }

    private func actionBar(palette p: RokBotPalette) -> some View {
        let hasSourceImage = sourceImage != nil
        let pickerLabelText = hasSourceImage ? L10n.t("换一张", "Change") : L10n.t("选择图片", "Choose Photo")
        return HStack(spacing: 12) {
            PhotosPicker(selection: $pickerItem, matching: .images) {
                Text(pickerLabelText)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(p.textPrimary)
                    .frame(maxWidth: .infinity)
                    .frame(height: 46)
                    .background(p.bgSurface2)
                    .clipShape(Capsule())
            }
            .buttonStyle(.plain)

            Button {
                exportAndConfirm()
            } label: {
                Group {
                    if isExporting {
                        ProgressView().tint(p.accentText)
                    } else {
                        Text(L10n.t("完成", "Use Photo"))
                            .font(.subheadline.weight(.bold))
                            .foregroundStyle(hasSourceImage ? p.accentText : p.textMuted)
                    }
                }
                .frame(maxWidth: .infinity)
                .frame(height: 46)
                .background(hasSourceImage ? p.accent : p.bgSurface2)
                .clipShape(Capsule())
            }
            .buttonStyle(.plain)
            .disabled(!hasSourceImage || isExporting)
        }
    }

    private func applyZoom(_ raw: CGFloat, imgW: Int, imgH: Int) {
        let prevZoom = zoom
        let clamped = AvatarCropMath.clampPose(
            imageWidth: imgW,
            imageHeight: imgH,
            zoom: raw,
            offsetX: offset.width,
            offsetY: offset.height,
            viewportSize: viewportSize
        )
        if AvatarCropMath.didSnapToBaseZoom(previousZoom: prevZoom, newZoom: clamped.zoom) {
            RokBotHaptics.detent()
        }
        zoom = clamped.zoom
        offset = CGSize(width: clamped.offsetX, height: clamped.offsetY)
        lastOffset = offset
    }

    private func loadPickedPhoto(_ item: PhotosPickerItem) async {
        errorMessage = nil
        guard let data = try? await item.loadTransferable(type: Data.self) else {
            errorMessage = L10n.t("无法打开此图片，请重新选择", "Couldn't open this photo. Choose another.")
            return
        }
        if data.count > AvatarCropMath.maxSourceBytes {
            errorMessage = L10n.t("请选择小于 25 MB 的图片", "Choose a photo under 25 MB.")
            return
        }
        guard let decoded = UIImage(data: data) else {
            errorMessage = L10n.t("无法解析此图片，请重新选择", "Couldn't open this photo. Choose another.")
            return
        }
        sourceImage = decoded.normalizedUpOrientation()
        zoom = 1.0
        offset = .zero
        lastOffset = .zero
    }

    private func exportAndConfirm() {
        guard let image = sourceImage else { return }
        isExporting = true
        errorMessage = nil
        let currentZoom = zoom
        let currentOffset = offset
        let vp = viewportSize

        Task {
            let result = Self.renderSquareAvatarPNG(
                source: image,
                zoom: currentZoom,
                offset: currentOffset,
                viewportSize: vp,
                outputSize: AvatarCropMath.outputSizePx
            )
            isExporting = false
            switch result {
            case .success(let (b64, preview)):
                RokBotHaptics.confirm()
                onConfirm(b64, preview)
                dismiss()
            case .failure(let err):
                RokBotHaptics.reject()
                errorMessage = err.localizedDescription
            }
        }
    }

    static func renderSquareAvatarPNG(
        source: UIImage,
        zoom: CGFloat,
        offset: CGSize,
        viewportSize: CGFloat,
        outputSize: Int = AvatarCropMath.outputSizePx
    ) -> Result<(String, UIImage), Error> {
        let oriented = source.normalizedUpOrientation()
        guard let cgImage = oriented.cgImage else {
            return .failure(RokBotError.validation(L10n.t("图片处理失败", "Failed to process image")))
        }
        let bounds = AvatarCropMath.computeSourceCropBounds(
            imageWidth: cgImage.width,
            imageHeight: cgImage.height,
            zoom: zoom,
            offsetX: offset.width,
            offsetY: offset.height,
            viewportSize: viewportSize
        )
        guard let cropped = cgImage.cropping(to: bounds.cgRect) else {
            return .failure(RokBotError.validation(L10n.t("图片裁剪失败", "Failed to crop image")))
        }
        let targetSize = CGSize(width: outputSize, height: outputSize)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1.0
        format.opaque = false
        let renderer = UIGraphicsImageRenderer(size: targetSize, format: format)
        let finalImg = renderer.image { _ in
            UIImage(cgImage: cropped).draw(in: CGRect(origin: .zero, size: targetSize))
        }
        guard let pngData = finalImg.pngData() else {
            return .failure(RokBotError.validation(L10n.t("PNG 编码失败", "Failed to encode PNG")))
        }
        if pngData.count > AvatarCropMath.maxUploadBytes {
            return .failure(RokBotError.fileTooLarge(L10n.t("裁剪后的图片超过 5 MB 限制", "Cropped image exceeds the 5 MB upload limit.")))
        }
        return .success((pngData.base64EncodedString(), finalImg))
    }
}

private extension UIImage {
    func normalizedUpOrientation() -> UIImage {
        if imageOrientation == .up { return self }
        let format = UIGraphicsImageRendererFormat()
        format.scale = scale
        let renderer = UIGraphicsImageRenderer(size: size, format: format)
        return renderer.image { _ in
            draw(in: CGRect(origin: .zero, size: size))
        }
    }
}
