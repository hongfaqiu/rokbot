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


struct LightboxImageItem: Identifiable, Equatable {
    let id: String
    let entryId: String
    let attachment: AttachmentRef
    let displayName: String
    var initialImage: UIImage?

    static func cleanDisplayName(from raw: String) -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return "Image" }
        let url = URL(fileURLWithPath: trimmed)
        let ext = url.pathExtension.lowercased()
        if ["png", "jpg", "jpeg", "webp", "gif", "heic", "heif"].contains(ext) {
            let base = url.deletingPathExtension().lastPathComponent
            if !base.isEmpty { return base }
        }
        return trimmed
    }

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.id == rhs.id && lhs.entryId == rhs.entryId && lhs.displayName == rhs.displayName
    }
}

struct LightboxSessionState: Identifiable {
    let id = UUID()
    let items: [LightboxImageItem]
    let initialIndex: Int
}

struct ZoomableLightboxView: View {
    let items: [LightboxImageItem]
    let initialIndex: Int
    let sourceAgentId: String
    let agents: [AgentSummary]
    let globalStyle: BotAvatarStyle
    let http: RokBotHTTPClient
    let memberAvatars: (AgentSummary) -> [AgentSummary]
    let onSaveStatus: (Bool) -> Void
    let onSaveMessage: ((String) -> Void)?
    let onForwardImage: (AgentSummary, LightboxImageItem, UIImage) -> Void
    let onSendReply: (LightboxImageItem, String) -> Void
    var onStartVoiceCall: (() -> Void)? = nil
    let onDismiss: () -> Void

    @State private var currentIndex: Int
    @State private var loadedImages: [String: UIImage] = [:]
    @State private var fullResLoadedIds: Set<String> = []
    @State private var showChrome = true
    @State private var showMoreMenu = false
    @State private var isSelectingMultiple = false
    @State private var selectedItemIds: Set<String> = []
    @State private var isBatchSaving = false
    @State private var batchProgressText: String? = nil
    @State private var showForwardSheet = false
    @State private var showCaptionEditor = false
    @State private var captionDraft = ""
    @State private var editedCaptions: [String: String] = [:]
    @State private var replyText = ""
    @State private var isPageZoomed = false
    @State private var dismissDragY: CGFloat = 0
    @State private var isDraggingToDismiss = false
    @FocusState private var replyFocused: Bool

    init(
        items: [LightboxImageItem],
        initialIndex: Int,
        sourceAgentId: String,
        agents: [AgentSummary],
        globalStyle: BotAvatarStyle,
        http: RokBotHTTPClient,
        memberAvatars: @escaping (AgentSummary) -> [AgentSummary],
        onSaveStatus: @escaping (Bool) -> Void,
        onSaveMessage: ((String) -> Void)? = nil,
        onForwardImage: @escaping (AgentSummary, LightboxImageItem, UIImage) -> Void,
        onSendReply: @escaping (LightboxImageItem, String) -> Void,
        onStartVoiceCall: (() -> Void)? = nil,
        onDismiss: @escaping () -> Void
    ) {
        self.items = items
        self.initialIndex = initialIndex
        self.sourceAgentId = sourceAgentId
        self.agents = agents
        self.globalStyle = globalStyle
        self.http = http
        self.memberAvatars = memberAvatars
        self.onSaveStatus = onSaveStatus
        self.onSaveMessage = onSaveMessage
        self.onForwardImage = onForwardImage
        self.onSendReply = onSendReply
        self.onStartVoiceCall = onStartVoiceCall
        self.onDismiss = onDismiss
        let clamped = min(max(0, initialIndex), max(0, items.count - 1))
        _currentIndex = State(initialValue: clamped)
        var initialMap: [String: UIImage] = [:]
        var initialFullIds: Set<String> = []
        for item in items {
            if let full = ChatAttachmentImageCache.shared.fullImage(agentId: sourceAgentId, attachment: item.attachment) {
                initialMap[item.id] = full
                initialFullIds.insert(item.id)
            } else if let img = item.initialImage ?? ChatAttachmentImageCache.shared.bestImage(agentId: sourceAgentId, attachment: item.attachment) {
                initialMap[item.id] = img
            }
        }
        _loadedImages = State(initialValue: initialMap)
        _fullResLoadedIds = State(initialValue: initialFullIds)
    }

    private var activeItem: LightboxImageItem? {
        guard !items.isEmpty else { return nil }
        let idx = min(max(0, currentIndex), items.count - 1)
        return items[idx]
    }

    private var activeImage: UIImage? {
        guard let activeItem else { return nil }
        return loadedImages[activeItem.id] ?? activeItem.initialImage
    }

    private func resolvedDisplayName(for item: LightboxImageItem) -> String {
        if let edited = editedCaptions[item.id]?.trimmingCharacters(in: .whitespacesAndNewlines), !edited.isEmpty {
            return edited
        }
        return item.displayName
    }

    var body: some View {
        let backdropOpacity = 1.0 - 0.85 * min(1.0, abs(dismissDragY) / 280.0)
        ZStack {
            Color.black.opacity(backdropOpacity).ignoresSafeArea()

            if !items.isEmpty {
                TabView(selection: $currentIndex) {
                    ForEach(Array(items.enumerated()), id: \.element.id) { idx, item in
                        LightboxZoomablePage(
                            item: item,
                            image: loadedImages[item.id] ?? item.initialImage,
                            isFullResLoaded: fullResLoadedIds.contains(item.id),
                            agentId: sourceAgentId,
                            http: http,
                            dismissDragY: idx == currentIndex ? dismissDragY : 0,
                            onLoaded: { img, isFull in
                                loadedImages[item.id] = img
                                if isFull {
                                    fullResLoadedIds.insert(item.id)
                                }
                            },
                            onZoomChanged: { zoomed in
                                if idx == currentIndex {
                                    isPageZoomed = zoomed
                                }
                            },
                            onSingleTap: {
                                if showMoreMenu {
                                    withAnimation(.easeOut(duration: 0.14)) {
                                        showMoreMenu = false
                                    }
                                } else {
                                    withAnimation(.easeInOut(duration: 0.18)) {
                                        showChrome.toggle()
                                    }
                                }
                            },
                            onDismissDragChanged: { translationY in
                                guard idx == currentIndex else { return }
                                if !isDraggingToDismiss {
                                    isDraggingToDismiss = true
                                }
                                dismissDragY = translationY
                            },
                            onDismissDragEnded: { translationY, predictedY in
                                guard idx == currentIndex else { return }
                                if abs(translationY) > 130 || abs(predictedY) > 260 {
                                    RokBotHaptics.lightClick()
                                    let exitY: CGFloat = translationY >= 0 ? 540 : -540
                                    withAnimation(.easeOut(duration: 0.18)) {
                                        dismissDragY = exitY
                                    }
                                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.14) {
                                        onDismiss()
                                    }
                                } else {
                                    withAnimation(RokBotMotion.sheet) {
                                        dismissDragY = 0
                                        isDraggingToDismiss = false
                                    }
                                }
                            }
                        )
                        .tag(idx)
                    }
                }
                .tabViewStyle(.page(indexDisplayMode: .never))
                .scrollDisabled(isPageZoomed || isDraggingToDismiss)
                .onChange(of: currentIndex) { _, _ in
                    isPageZoomed = false
                    showMoreMenu = false
                    dismissDragY = 0
                    isDraggingToDismiss = false
                }
            }

            if showMoreMenu {
                Color.black.opacity(0.001)
                    .ignoresSafeArea()
                    .onTapGesture {
                        withAnimation(.easeOut(duration: 0.14)) {
                            showMoreMenu = false
                        }
                    }
                    .zIndex(8)
            }

            if showChrome && !isDraggingToDismiss {
                VStack(spacing: 0) {
                    // Top bar: [X] --- [Pencil] --- [...]
                    ZStack(alignment: .topTrailing) {
                        HStack {
                            HStack(spacing: 8) {
                                Button(action: onDismiss) {
                                    Image(systemName: "xmark")
                                        .font(.system(size: 16, weight: .semibold))
                                        .foregroundStyle(.white)
                                        .frame(width: 42, height: 42)
                                        .background(Color.white.opacity(0.16))
                                        .clipShape(Circle())
                                }
                                .buttonStyle(.plain)
                                .accessibilityLabel(L10n.t("关闭", "Close"))

                                if let counterLabel = ChatViewModel.lightboxCounterLabel(
                                    currentIndex: currentIndex,
                                    totalCount: items.count
                                ) {
                                    Text(counterLabel)
                                        .font(.system(size: 12.5, weight: .semibold, design: .monospaced))
                                        .monospacedDigit()
                                        .foregroundStyle(.white)
                                        .padding(.horizontal, 10)
                                        .padding(.vertical, 6)
                                        .background(.ultraThinMaterial, in: Capsule())
                                        .accessibilityLabel(counterLabel)
                                }
                            }

                            Spacer()

                            Button {
                                RokBotHaptics.tick()
                                if let activeItem {
                                    captionDraft = resolvedDisplayName(for: activeItem)
                                    showCaptionEditor = true
                                } else {
                                    replyFocused = true
                                }
                            } label: {
                                Image(systemName: "pencil")
                                    .font(.system(size: 16, weight: .medium))
                                    .foregroundStyle(.white)
                                    .frame(width: 42, height: 42)
                                    .background(Color.white.opacity(0.16))
                                    .clipShape(Circle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(L10n.t("编辑说明", "Edit caption"))

                            Spacer()

                            if items.count > 1 {
                                Button {
                                    RokBotHaptics.tick()
                                    if isSelectingMultiple {
                                        isSelectingMultiple = false
                                        selectedItemIds.removeAll()
                                    } else {
                                        isSelectingMultiple = true
                                        if let activeItem {
                                            selectedItemIds = [activeItem.id]
                                        }
                                    }
                                } label: {
                                    Text(isSelectingMultiple ? L10n.t("完成", "Done") : L10n.t("多选", "Select"))
                                        .font(.system(size: 13, weight: .semibold))
                                        .foregroundStyle(isSelectingMultiple ? Color.black : Color.white)
                                        .padding(.horizontal, 12)
                                        .frame(height: 36)
                                        .background(isSelectingMultiple ? Color.white : Color.white.opacity(0.16))
                                        .clipShape(Capsule())
                                }
                                .buttonStyle(.plain)
                                .accessibilityLabel(isSelectingMultiple ? L10n.t("完成", "Done") : L10n.t("多选", "Select"))
                            }

                            Button {
                                RokBotHaptics.tick()
                                withAnimation(.spring(response: 0.22, dampingFraction: 0.86)) {
                                    showMoreMenu.toggle()
                                }
                            } label: {
                                Image(systemName: "ellipsis")
                                    .font(.system(size: 17, weight: .semibold))
                                    .foregroundStyle(.white)
                                    .frame(width: 42, height: 42)
                                    .background(Color.white.opacity(0.16))
                                    .clipShape(Circle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(L10n.t("更多", "More"))
                        }
                        .padding(.horizontal, 16)
                        .padding(.top, 10)

                        if showMoreMenu {
                            moreDropdownMenu
                                .padding(.top, 60)
                                .padding(.trailing, 16)
                                .transition(.scale(scale: 0.92, anchor: .topTrailing).combined(with: .opacity))
                        }
                    }

                    Spacer()

                    // Bottom stack: image title + optional 48pt thumbnail strip (>1 item only) + dark composer pill
                    if let activeItem {
                        let shownName = resolvedDisplayName(for: activeItem)
                        VStack(spacing: 12) {
                            Text(shownName)
                                .font(.system(size: 14.5, weight: .medium))
                                .foregroundStyle(.white.opacity(0.92))
                                .lineLimit(1)
                                .padding(.horizontal, 24)

                            if isBatchSaving && !isSelectingMultiple, let progress = batchProgressText {
                                HStack(spacing: 8) {
                                    ProgressView()
                                        .scaleEffect(0.75)
                                        .tint(.white)
                                    Text(L10n.t("正在保存 \(progress)…", "Saving \(progress)…"))
                                        .font(.system(size: 12.5, weight: .medium))
                                        .monospacedDigit()
                                        .foregroundStyle(.white)
                                }
                                .padding(.horizontal, 14)
                                .padding(.vertical, 7)
                                .background(.ultraThinMaterial, in: Capsule())
                            }

                            if items.count > 1 && isSelectingMultiple {
                                let allSelected = selectedItemIds.count >= items.count
                                HStack(spacing: 10) {
                                    Button {
                                        RokBotHaptics.tick()
                                        if allSelected {
                                            selectedItemIds.removeAll()
                                        } else {
                                            selectedItemIds = Set(items.map(\.id))
                                        }
                                    } label: {
                                        Text(allSelected ? L10n.t("取消全选", "Clear") : L10n.t("全选", "Select all"))
                                            .font(.system(size: 12.5, weight: .medium))
                                            .foregroundStyle(.white)
                                    }
                                    .buttonStyle(.plain)

                                    Text(L10n.t("已选 \(selectedItemIds.count)/\(items.count)", "\(selectedItemIds.count)/\(items.count)"))
                                        .font(.system(size: 12.5, weight: .medium))
                                        .monospacedDigit()
                                        .foregroundStyle(.white.opacity(0.78))

                                    Button {
                                        RokBotHaptics.confirm()
                                        let targets = items.filter { selectedItemIds.contains($0.id) }
                                        saveMultipleItemsToPhotoLibrary(targets)
                                    } label: {
                                        Text(isBatchSaving
                                            ? L10n.t("保存中…", "Saving…")
                                            : L10n.t("保存 (\(selectedItemIds.count))", "Save (\(selectedItemIds.count))"))
                                            .font(.system(size: 12.5, weight: .semibold))
                                            .foregroundStyle(.black)
                                            .padding(.horizontal, 12)
                                            .padding(.vertical, 6)
                                            .background(selectedItemIds.isEmpty || isBatchSaving ? Color.white.opacity(0.35) : Color.white)
                                            .clipShape(Capsule())
                                    }
                                    .buttonStyle(.plain)
                                    .disabled(selectedItemIds.isEmpty || isBatchSaving)
                                }
                                .padding(.horizontal, 12)
                                .padding(.vertical, 7)
                                .background(.ultraThinMaterial, in: Capsule())
                            }

                            if items.count > 1 {
                                ScrollViewReader { thumbProxy in
                                    ScrollView(.horizontal, showsIndicators: false) {
                                        HStack(spacing: 8) {
                                            ForEach(Array(items.enumerated()), id: \.element.id) { idx, thumbItem in
                                                let isSelected = idx == currentIndex
                                                let isBatchChecked = isSelectingMultiple && selectedItemIds.contains(thumbItem.id)
                                                Button {
                                                    RokBotHaptics.tick()
                                                    if isSelectingMultiple {
                                                        if selectedItemIds.contains(thumbItem.id) {
                                                            selectedItemIds.remove(thumbItem.id)
                                                        } else {
                                                            selectedItemIds.insert(thumbItem.id)
                                                        }
                                                    }
                                                    withAnimation(.spring(response: 0.25, dampingFraction: 0.86)) {
                                                        currentIndex = idx
                                                    }
                                                } label: {
                                                    ZStack(alignment: .topTrailing) {
                                                        LightboxThumbnailCell(
                                                            item: thumbItem,
                                                            image: loadedImages[thumbItem.id] ?? thumbItem.initialImage,
                                                            isSelected: isSelected || isBatchChecked,
                                                            agentId: sourceAgentId,
                                                            http: http
                                                        ) { img, isFull in
                                                            loadedImages[thumbItem.id] = img
                                                            if isFull {
                                                                fullResLoadedIds.insert(thumbItem.id)
                                                            }
                                                        }
                                                        if isSelectingMultiple {
                                                            Image(systemName: isBatchChecked ? "checkmark.circle.fill" : "circle")
                                                                .font(.system(size: 16, weight: .semibold))
                                                                .foregroundStyle(Color.white)
                                                                .background(
                                                                    Circle().fill(isBatchChecked ? Color(white: 0.16) : Color.black.opacity(0.45))
                                                                )
                                                                .padding(2)
                                                        }
                                                    }
                                                }
                                                .buttonStyle(.plain)
                                                .id(idx)
                                            }
                                        }
                                        .padding(.horizontal, 20)
                                        .frame(minWidth: UIScreen.main.bounds.width)
                                    }
                                    .onAppear {
                                        thumbProxy.scrollTo(currentIndex, anchor: .center)
                                    }
                                    .onChange(of: currentIndex) { _, next in
                                        withAnimation(.easeOut(duration: 0.2)) {
                                            thumbProxy.scrollTo(next, anchor: .center)
                                        }
                                    }
                                }
                            }

                            // Bottom dark composer pill: "Message about \"<name>\"" + [Send ↑]
                            let trimmedReply = replyText.trimmingCharacters(in: .whitespacesAndNewlines)
                            HStack(spacing: 8) {
                                ZStack(alignment: .leading) {
                                    if replyText.isEmpty {
                                        Text(L10n.t(
                                            "关于「\(shownName)」发消息",
                                            "Message about \"\(shownName)\""
                                        ))
                                        .font(.system(size: 15))
                                        .foregroundStyle(Color.white.opacity(0.45))
                                        .lineLimit(1)
                                        .allowsHitTesting(false)
                                    }
                                    TextField("", text: $replyText)
                                        .font(.system(size: 15))
                                        .foregroundStyle(.white)
                                        .tint(.white)
                                        .focused($replyFocused)
                                        .submitLabel(.send)
                                        .onSubmit {
                                            submitReply(for: activeItem)
                                        }
                                }
                                .padding(.leading, 16)

                                if trimmedReply.isEmpty, let onStartVoiceCall {
                                    Button {
                                        RokBotHaptics.lightClick()
                                        onStartVoiceCall()
                                    } label: {
                                        Image(systemName: "phone.fill")
                                            .font(.system(size: 14, weight: .semibold))
                                            .foregroundStyle(Color.black)
                                            .frame(width: 34, height: 34)
                                            .background(Color.white)
                                            .clipShape(Circle())
                                    }
                                    .buttonStyle(.plain)
                                    .padding(.trailing, 5)
                                    .accessibilityLabel(L10n.t("语音通话", "Voice call"))
                                } else {
                                    Button {
                                        submitReply(for: activeItem)
                                    } label: {
                                        Image(systemName: "arrow.up")
                                            .font(.system(size: 15, weight: .bold))
                                            .foregroundStyle(trimmedReply.isEmpty ? Color.white.opacity(0.45) : Color.black)
                                            .frame(width: 34, height: 34)
                                            .background(trimmedReply.isEmpty ? Color.white.opacity(0.16) : Color.white)
                                            .clipShape(Circle())
                                    }
                                    .buttonStyle(.plain)
                                    .disabled(trimmedReply.isEmpty)
                                    .padding(.trailing, 5)
                                    .accessibilityLabel(L10n.t("发送", "Send"))
                                }
                            }
                            .frame(height: 44)
                            .background(Color(rokHex: "#1C1C1E"))
                            .clipShape(Capsule())
                            .overlay(
                                Capsule()
                                    .stroke(Color.white.opacity(0.14), lineWidth: 1)
                            )
                            .padding(.horizontal, 16)
                            .padding(.bottom, 12)
                        }
                        .padding(.top, 12)
                        .background(
                            LinearGradient(
                                colors: [Color.black.opacity(0), Color.black.opacity(0.82), Color.black],
                                startPoint: .top,
                                endPoint: .bottom
                            )
                            .allowsHitTesting(false)
                        )
                    }
                }
                .zIndex(10)
            }
        }
        .animation(.easeOut(duration: 0.14), value: isDraggingToDismiss)
        .task(id: items.map(\.id)) {
            await preloadGalleryItemsPrioritized()
        }
        .sheet(isPresented: $showForwardSheet) {
            forwardTargetSheet
        }
        .alert(L10n.t("编辑说明", "Edit caption"), isPresented: $showCaptionEditor) {
            TextField(L10n.t("图片说明…", "Caption…"), text: $captionDraft)
            Button(L10n.t("取消", "Cancel"), role: .cancel) {}
            Button(L10n.t("保存", "Save")) {
                if let activeItem {
                    editedCaptions[activeItem.id] = captionDraft.trimmingCharacters(in: .whitespacesAndNewlines)
                }
            }
        }
    }

    private var moreDropdownMenu: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                RokBotHaptics.confirm()
                showMoreMenu = false
                if let currentImg = activeImage {
                    UIPasteboard.general.image = currentImg
                }
            } label: {
                HStack(spacing: 12) {
                    Image(systemName: "doc.on.doc")
                        .font(.system(size: 15, weight: .medium))
                        .frame(width: 20)
                    Text(L10n.t("复制图片", "Copy Image"))
                        .font(.system(size: 16, weight: .regular))
                    Spacer()
                }
                .foregroundStyle(Color(rokHex: "#141414"))
                .padding(.horizontal, 16)
                .frame(height: 48)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            Divider().opacity(0.35)

            Button {
                RokBotHaptics.lightClick()
                showMoreMenu = false
                if activeImage != nil {
                    showForwardSheet = true
                }
            } label: {
                HStack(spacing: 12) {
                    Image(systemName: "arrowshape.turn.up.right")
                        .font(.system(size: 15, weight: .medium))
                        .frame(width: 20)
                    Text(L10n.t("转发", "Forward"))
                        .font(.system(size: 16, weight: .regular))
                    Spacer()
                }
                .foregroundStyle(Color(rokHex: "#141414"))
                .padding(.horizontal, 16)
                .frame(height: 48)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            Divider().opacity(0.35)

            if let currentImg = activeImage, let activeItem {
                ShareLink(
                    item: Image(uiImage: currentImg),
                    preview: SharePreview(activeItem.displayName, image: Image(uiImage: currentImg))
                ) {
                    HStack(spacing: 12) {
                        Image(systemName: "square.and.arrow.up")
                            .font(.system(size: 15, weight: .medium))
                            .frame(width: 20)
                        Text(L10n.t("分享", "Share"))
                            .font(.system(size: 16, weight: .regular))
                        Spacer()
                    }
                    .foregroundStyle(Color(rokHex: "#141414"))
                    .padding(.horizontal, 16)
                    .frame(height: 48)
                    .contentShape(Rectangle())
                }
                .simultaneousGesture(TapGesture().onEnded {
                    showMoreMenu = false
                })

                Divider().opacity(0.35)
            }

            Button {
                RokBotHaptics.lightClick()
                showMoreMenu = false
                if let currentImg = activeImage {
                    saveImageToPhotoLibrary(currentImg)
                }
            } label: {
                HStack(spacing: 12) {
                    Image(systemName: "square.and.arrow.down")
                        .font(.system(size: 15, weight: .medium))
                        .frame(width: 20)
                    Text(L10n.t("保存", "Save"))
                        .font(.system(size: 16, weight: .regular))
                    Spacer()
                }
                .foregroundStyle(Color(rokHex: "#141414"))
                .padding(.horizontal, 16)
                .frame(height: 48)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            if items.count > 1 {
                Divider().opacity(0.35)

                Button {
                    RokBotHaptics.lightClick()
                    showMoreMenu = false
                    saveMultipleItemsToPhotoLibrary(items)
                } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "arrow.down.to.line.compact")
                            .font(.system(size: 15, weight: .medium))
                            .frame(width: 20)
                        Text(L10n.t("保存全部 (\(items.count))", "Save All (\(items.count))"))
                            .font(.system(size: 16, weight: .regular))
                        Spacer()
                    }
                    .foregroundStyle(Color(rokHex: "#141414"))
                    .padding(.horizontal, 16)
                    .frame(height: 48)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)

                Divider().opacity(0.35)

                Button {
                    RokBotHaptics.tick()
                    showMoreMenu = false
                    isSelectingMultiple = true
                    if let activeItem {
                        selectedItemIds = [activeItem.id]
                    }
                } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "checkmark.circle")
                            .font(.system(size: 15, weight: .medium))
                            .frame(width: 20)
                        Text(L10n.t("多选保存", "Select to Save"))
                            .font(.system(size: 16, weight: .regular))
                        Spacer()
                    }
                    .foregroundStyle(Color(rokHex: "#141414"))
                    .padding(.horizontal, 16)
                    .frame(height: 48)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .frame(width: 196)
        .background(Color.white)
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .shadow(color: Color.black.opacity(0.32), radius: 18, y: 8)
    }

    private var forwardTargetSheet: some View {
        NavigationStack {
            List {
                ForEach(agents) { target in
                    Button {
                        showForwardSheet = false
                        if let activeItem, let img = activeImage {
                            onForwardImage(target, activeItem, img)
                        }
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
            .navigationTitle(L10n.t("转发图片给…", "Forward image to…"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L10n.t("取消", "Cancel")) {
                        showForwardSheet = false
                    }
                }
            }
        }
        .presentationDetents([.medium, .large])
    }

    private func submitReply(for item: LightboxImageItem) {
        let trimmed = replyText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        RokBotHaptics.confirm()
        replyText = ""
        replyFocused = false
        onSendReply(item, trimmed)
    }

    private func saveImageToPhotoLibrary(_ img: UIImage) {
        PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
            guard status == .authorized || status == .limited else {
                DispatchQueue.main.async { onSaveStatus(false) }
                return
            }
            PHPhotoLibrary.shared().performChanges({
                PHAssetChangeRequest.creationRequestForAsset(from: img)
            }) { success, _ in
                DispatchQueue.main.async { onSaveStatus(success) }
            }
        }
    }

    private func preloadGalleryItemsPrioritized() async {
        guard !items.isEmpty else { return }
        let start = min(max(0, currentIndex), items.count - 1)
        var ordered: [LightboxImageItem] = []
        var seen: Set<String> = []
        func push(_ idx: Int) {
            guard idx >= 0, idx < items.count else { return }
            let item = items[idx]
            if seen.insert(item.id).inserted {
                ordered.append(item)
            }
        }
        push(start)
        for delta in 1...items.count {
            push(start - delta)
            push(start + delta)
        }
        let pending = ordered.filter { !fullResLoadedIds.contains($0.id) }
        guard !pending.isEmpty else { return }
        let agentIdCopy = sourceAgentId
        let httpClient = http
        let maxConcurrent = 3
        await withTaskGroup(of: (String, UIImage, Bool)?.self) { group in
            var nextIdx = 0
            func enqueueNext() {
                while nextIdx < pending.count {
                    let target = pending[nextIdx]
                    nextIdx += 1
                    group.addTask {
                        if let cachedFull = ChatAttachmentImageCache.shared.fullImage(agentId: agentIdCopy, attachment: target.attachment) {
                            return (target.id, cachedFull, true)
                        }
                        if let decoded = await loadLightboxAttachmentImage(att: target.attachment, agentId: agentIdCopy, http: httpClient) {
                            let isFull = ChatAttachmentImageCache.shared.fullImage(agentId: agentIdCopy, attachment: target.attachment) != nil
                            return (target.id, decoded, isFull)
                        }
                        return nil
                    }
                    return
                }
            }
            for _ in 0..<min(maxConcurrent, pending.count) {
                enqueueNext()
            }
            for await result in group {
                if let (id, img, isFull) = result {
                    await MainActor.run {
                        if isFull || loadedImages[id] == nil {
                            loadedImages[id] = img
                        }
                        if isFull {
                            fullResLoadedIds.insert(id)
                        }
                    }
                }
                if !Task.isCancelled {
                    enqueueNext()
                }
            }
        }
    }

    private func saveMultipleItemsToPhotoLibrary(_ targets: [LightboxImageItem]) {
        guard !targets.isEmpty, !isBatchSaving else { return }
        isBatchSaving = true
        batchProgressText = "1/\(targets.count)"
        Task {
            defer {
                DispatchQueue.main.async {
                    self.isBatchSaving = false
                    self.batchProgressText = nil
                    if self.isSelectingMultiple {
                        self.isSelectingMultiple = false
                        self.selectedItemIds.removeAll()
                    }
                }
            }
            let status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
            guard status == .authorized || status == .limited else {
                await MainActor.run { onSaveStatus(false) }
                return
            }
            var imagesToSave: [UIImage] = []
            for (pos, item) in targets.enumerated() {
                await MainActor.run {
                    batchProgressText = "\(pos + 1)/\(targets.count)"
                }
                if let full = ChatAttachmentImageCache.shared.fullImage(agentId: sourceAgentId, attachment: item.attachment) {
                    imagesToSave.append(full)
                    await MainActor.run {
                        loadedImages[item.id] = full
                        fullResLoadedIds.insert(item.id)
                    }
                } else if let decoded = await loadLightboxAttachmentImage(att: item.attachment, agentId: sourceAgentId, http: http) {
                    let isFull = ChatAttachmentImageCache.shared.fullImage(agentId: sourceAgentId, attachment: item.attachment) != nil
                    imagesToSave.append(decoded)
                    await MainActor.run {
                        loadedImages[item.id] = decoded
                        if isFull {
                            fullResLoadedIds.insert(item.id)
                        }
                    }
                } else if let fallback = loadedImages[item.id] ?? item.initialImage ?? ChatAttachmentImageCache.shared.bestImage(agentId: sourceAgentId, attachment: item.attachment) {
                    imagesToSave.append(fallback)
                }
            }
            guard !imagesToSave.isEmpty else {
                await MainActor.run { onSaveStatus(false) }
                return
            }
            let ok = await withCheckedContinuation { (cont: CheckedContinuation<Bool, Never>) in
                PHPhotoLibrary.shared().performChanges({
                    for img in imagesToSave {
                        PHAssetChangeRequest.creationRequestForAsset(from: img)
                    }
                }) { success, _ in
                    cont.resume(returning: success)
                }
            }
            await MainActor.run {
                if ok, let onSaveMessage {
                    onSaveMessage(
                        L10n.t(
                            "已保存 \(imagesToSave.count)/\(targets.count) 张到相册",
                            "Saved \(imagesToSave.count)/\(targets.count) to Photos"
                        )
                    )
                } else {
                    onSaveStatus(ok)
                }
            }
        }
    }
}

struct LightboxZoomablePage: View {
    let item: LightboxImageItem
    let image: UIImage?
    let isFullResLoaded: Bool
    let agentId: String
    let http: RokBotHTTPClient
    let dismissDragY: CGFloat
    let onLoaded: (UIImage, Bool) -> Void
    let onZoomChanged: (Bool) -> Void
    let onSingleTap: () -> Void
    let onDismissDragChanged: (CGFloat) -> Void
    let onDismissDragEnded: (CGFloat, CGFloat) -> Void

    @State private var scale: CGFloat = 1.0
    @State private var steadyScale: CGFloat = 1.0
    @State private var offset: CGSize = .zero
    @State private var steadyOffset: CGSize = .zero
    @State private var dragAxis: LightboxDragAxis? = nil

    private enum LightboxDragAxis {
        case vertical
        case horizontal
    }

    private func fittedDisplaySize(for image: UIImage, in pageSize: CGSize) -> CGSize {
        guard image.size.width > 0, image.size.height > 0, pageSize.width > 0, pageSize.height > 0 else {
            return pageSize
        }
        let s = min(pageSize.width / image.size.width, pageSize.height / image.size.height)
        return CGSize(width: image.size.width * s, height: image.size.height * s)
    }

    var body: some View {
        GeometryReader { pageGeo in
            let pageSize = pageGeo.size
            ZStack {
                if let image {
                    let dismissFraction = min(1.0, abs(dismissDragY) / 260.0)
                    let dismissScale = 1.0 - 0.16 * dismissFraction
                    LightboxZoomableScrollView(
                        image: image,
                        onZoomChanged: { zoomed in
                            onZoomChanged(zoomed)
                        },
                        onSingleTap: onSingleTap,
                        onDismissDragChanged: onDismissDragChanged,
                        onDismissDragEnded: onDismissDragEnded
                    )
                    .scaleEffect(dismissScale)
                    .offset(y: dismissDragY)
                } else {
                    ProgressView()
                        .tint(.white)
                }
            }
            .frame(width: pageSize.width, height: pageSize.height)
        }
        .task(id: item.id) {
            if isFullResLoaded && image != nil { return }
            if let decoded = await loadLightboxAttachmentImage(att: item.attachment, agentId: agentId, http: http) {
                let isFull = ChatAttachmentImageCache.shared.fullImage(agentId: agentId, attachment: item.attachment) != nil
                onLoaded(decoded, isFull)
            }
        }
    }
}

struct LightboxThumbnailCell: View {
    let item: LightboxImageItem
    let image: UIImage?
    let isSelected: Bool
    let agentId: String
    let http: RokBotHTTPClient
    let onLoaded: (UIImage, Bool) -> Void

    var body: some View {
        ZStack {
            if let image {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFill()
                    .frame(width: 48, height: 48)
                    .clipped()
            } else {
                Color.white.opacity(0.14)
                    .overlay(ProgressView().scaleEffect(0.6).tint(.white))
            }
        }
        .frame(width: 48, height: 48)
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .stroke(isSelected ? Color.white : Color.white.opacity(0.22), lineWidth: isSelected ? 2 : 1)
        )
        .task(id: item.id) {
            if image != nil { return }
            if let decoded = await loadLightboxAttachmentImage(att: item.attachment, agentId: agentId, http: http) {
                let isFull = ChatAttachmentImageCache.shared.fullImage(agentId: agentId, attachment: item.attachment) != nil
                onLoaded(decoded, isFull)
            }
        }
    }
}

func loadLightboxAttachmentImage(
    att: AttachmentRef,
    agentId: String,
    http: RokBotHTTPClient
) async -> UIImage? {
    if let cachedFull = ChatAttachmentImageCache.shared.fullImage(agentId: agentId, attachment: att) {
        return cachedFull
    }
    if let urlStr = att.dataUrl, let img = DataURLImageDecoder.decode(urlStr) {
        ChatAttachmentImageCache.shared.storeFull(img, agentId: agentId, attachment: att)
        return img
    }
    let hostKey = await http.currentHostCacheKey()
    if let path = att.path, !path.isEmpty {
        let fullDiskKey = MediaDiskCache.stableKey(hostKey: hostKey, agentId: agentId, path: path, variant: "full")
        if let diskData = MediaDiskCache.shared.readImageData(forKey: fullDiskKey),
           let diskImg = UIImage(data: diskData) {
            ChatAttachmentImageCache.shared.storeFull(diskImg, agentId: agentId, attachment: att)
            return diskImg
        }
    }
    if let spec = await resolveAttachmentStreamRequest(att: att, agentId: agentId, http: http) {
        if let loaded = await ProgressiveImageLoader.load(url: spec.url, headers: spec.headers, maxPixelSize: 4096) {
            let img = UIImage(data: loaded.rawData) ?? loaded.image
            ChatAttachmentImageCache.shared.storeFull(img, agentId: agentId, attachment: att, rawData: loaded.rawData)
            if let path = att.path, !path.isEmpty {
                let fullDiskKey = MediaDiskCache.stableKey(hostKey: hostKey, agentId: agentId, path: path, variant: "full")
                MediaDiskCache.shared.writeImageData(loaded.rawData, forKey: fullDiskKey)
            }
            return img
        }
    }
    if let path = att.path, !path.isEmpty {
        var candidates: [String] = [path]
        if path.lowercased().hasPrefix("file://"),
           let fileUrl = URL(string: path),
           !fileUrl.path.isEmpty,
           fileUrl.path != path {
            candidates.append(fileUrl.path)
        }
        for candidate in candidates {
            if let dataUrl = try? await http.readAttachmentImage(path: candidate, agentId: agentId),
               let img = DataURLImageDecoder.decode(dataUrl) {
                ChatAttachmentImageCache.shared.storeFull(img, agentId: agentId, attachment: att)
                let fullDiskKey = MediaDiskCache.stableKey(hostKey: hostKey, agentId: agentId, path: path, variant: "full")
                if let jpeg = img.jpegData(compressionQuality: 0.92) {
                    MediaDiskCache.shared.writeImageData(jpeg, forKey: fullDiskKey)
                }
                return img
            }
        }
    }
    return ChatAttachmentImageCache.shared.bestImage(agentId: agentId, attachment: att)
}

struct AttachmentBubbleList: View {
    let attachments: [AttachmentRef]
    let agentId: String
    var entryId: String? = nil
    let isUser: Bool
    var isVoiceMemoMessage: Bool = false
    let http: RokBotHTTPClient
    let palette: RokBotPalette
    private var p: RokBotPalette { palette }
    var fallbackTranscript: String? = nil
    var onLongPress: (() -> Void)? = nil
    var gestureCoordinator: ChatGestureCoordinator? = nil
    var onMediaDragActive: ((Bool) -> Void)? = nil
    let onOpenImage: (AttachmentRef, UIImage) -> Void

    var body: some View {
        let imageAtts = attachments.filter { attachmentKindResolved($0) == "image" }
        let nonImageAtts = attachments.filter { attachmentKindResolved($0) != "image" }

        VStack(alignment: isUser ? .trailing : .leading, spacing: 6) {
            ForEach(nonImageAtts) { att in
                let kind = attachmentKindResolved(att)
                if kind == "video" {
                    VideoAttachmentBubbleView(att: att, agentId: agentId, isUser: isUser, http: http, palette: p)
                } else if kind == "audio" && isVoiceMemoMessage {
                    VoiceMemoPellet(
                        att: att,
                        agentId: agentId,
                        entryId: entryId,
                        isUser: isUser,
                        http: http,
                        palette: p,
                        fallbackTranscript: fallbackTranscript,
                        onLongPress: onLongPress
                    )
                } else {
                    FileAttachmentCard(
                        att: att,
                        agentId: agentId,
                        isUser: isUser,
                        http: http,
                        palette: p,
                        fallbackTranscript: fallbackTranscript
                    )
                }
            }

            if imageAtts.count == 1, let single = imageAtts.first {
                RemoteAttachmentImage(att: single, agentId: agentId, http: http, palette: p) { img in
                    onOpenImage(single, img)
                }
            } else if imageAtts.count == 2 {
                ImagePairPile(
                    attachments: imageAtts,
                    agentId: agentId,
                    isUser: isUser,
                    http: http,
                    palette: p,
                    onOpenImage: onOpenImage
                )
            } else if imageAtts.count >= 3 {
                ImageFanPile(
                    attachments: imageAtts,
                    agentId: agentId,
                    isUser: isUser,
                    http: http,
                    palette: p,
                    gestureCoordinator: gestureCoordinator,
                    onMediaDragActive: onMediaDragActive,
                    onOpenImage: onOpenImage
                )
            }
        }
    }
}

struct ImagePairPile: View {
    let attachments: [AttachmentRef]
    let agentId: String
    let isUser: Bool
    let http: RokBotHTTPClient
    let palette: RokBotPalette
    let onOpenImage: (AttachmentRef, UIImage) -> Void

    var body: some View {
        HStack(spacing: 6) {
            ForEach(Array(attachments.prefix(2))) { att in
                RemoteAttachmentImage(
                    att: att,
                    agentId: agentId,
                    http: http,
                    palette: palette,
                    maxSize: 132
                ) { img in
                    onOpenImage(att, img)
                }
                .overlay(
                    RoundedRectangle(cornerRadius: 16, style: .continuous)
                        .stroke(palette.borderSubtle, lineWidth: 0.75)
                )
            }
        }
    }
}

struct ImageFanPile: View {
    let attachments: [AttachmentRef]
    let agentId: String
    let isUser: Bool
    let http: RokBotHTTPClient
    let palette: RokBotPalette
    var gestureCoordinator: ChatGestureCoordinator? = nil
    var onMediaDragActive: ((Bool) -> Void)? = nil
    let onOpenImage: (AttachmentRef, UIImage) -> Void

    private enum FanDragAxis {
        case horizontal
        case vertical
    }

    @State private var frontIndex: Int = 0
    @State private var dragX: CGFloat = 0
    @State private var fanAxisLock: FanDragAxis? = nil
    @State private var showStackGrid = false

    var body: some View {
        let count = attachments.count
        let visibleDepth = min(3, count)
        let lean: CGFloat = isUser ? -1.0 : 1.0

        ZStack(alignment: .topTrailing) {
            ZStack {
                ForEach((0..<visibleDepth).reversed(), id: \.self) { slot in
                    let idx = (frontIndex + slot) % count
                    let att = attachments[idx]
                    let isTop = (slot == 0)
                    let angle: Double = isTop ? Double(dragX / 24.0) : (Double(lean) * Double(slot) * 5.0)
                    let shiftX: CGFloat = isTop ? dragX : (lean * CGFloat(slot) * 16.0)
                    let shiftY: CGFloat = CGFloat(slot) * 10.0

                    RemoteAttachmentImage(
                        att: att,
                        agentId: agentId,
                        http: http,
                        palette: palette,
                        fixedSize: CGSize(width: 200, height: 280)
                    ) { img in
                        if isTop {
                            onOpenImage(att, img)
                        } else {
                            RokBotHaptics.tick()
                            withAnimation(.spring(response: 0.30, dampingFraction: 0.78)) {
                                frontIndex = idx
                            }
                        }
                    }
                    .overlay(
                        RoundedRectangle(cornerRadius: 16, style: .continuous)
                            .stroke(palette.bgPaper, lineWidth: 2)
                    )
                    .shadow(color: Color.black.opacity(0.16), radius: 10, y: 4)
                    .scaleEffect(1.0 - CGFloat(slot) * 0.035)
                    .rotationEffect(.degrees(angle))
                    .offset(x: shiftX, y: shiftY)
                    .zIndex(Double(visibleDepth - slot))
                }
            }
            .frame(width: 200, height: 280)
            .overlay {
                HorizontalMediaSwipeOverlay(
                    coordinator: gestureCoordinator,
                    onDragChanged: { tx in
                        onMediaDragActive?(true)
                        dragX = tx * 0.85
                    },
                    onDragEnded: { tx, vx in
                        onMediaDragActive?(false)
                        if abs(tx) > 42 || abs(vx) > 260 {
                            RokBotHaptics.tick()
                            let step = tx < 0 ? 1 : (count - 1)
                            withAnimation(.spring(response: 0.30, dampingFraction: 0.78)) {
                                frontIndex = (frontIndex + step) % count
                                dragX = 0
                            }
                        } else {
                            withAnimation(.spring(response: 0.28, dampingFraction: 0.78)) {
                                dragX = 0
                            }
                        }
                    },
                    onTapAt: { _ in
                        let idx = frontIndex % count
                        let att = attachments[idx]
                        if let cached = ChatAttachmentImageCache.shared.bestImage(agentId: agentId, attachment: att) {
                            onOpenImage(att, cached)
                        } else {
                            showStackGrid = true
                        }
                    }
                )
            }

            Button {
                RokBotHaptics.lightClick()
                showStackGrid = true
            } label: {
                Text("\((frontIndex % count) + 1) / \(count)")
                    .font(.system(size: 11.5, weight: .bold, design: .monospaced))
                    .monospacedDigit()
                    .foregroundStyle(.white)
                    .padding(.horizontal, 9)
                    .padding(.vertical, 4)
                    .background(Color.black.opacity(0.68))
                    .clipShape(Capsule())
            }
            .buttonStyle(.plain)
            .padding(10)
            .zIndex(10)
            .accessibilityLabel(L10n.t("查看全部 \(count) 张图片", "View all \(count) images"))
        }
        .padding(.horizontal, 20)
        .padding(.top, 8)
        .padding(.bottom, 24)
        .sheet(isPresented: $showStackGrid) {
            ImageStackGridScreen(
                attachments: attachments,
                agentId: agentId,
                http: http,
                palette: palette,
                onSelectImage: { att, img in
                    showStackGrid = false
                    onOpenImage(att, img)
                }
            )
            .presentationDetents([.medium, .large])
            .presentationCornerRadius(RokBotRadius.sheet)
        }
    }
}

struct ImageStackGridScreen: View {
    let attachments: [AttachmentRef]
    let agentId: String
    let http: RokBotHTTPClient
    let palette: RokBotPalette
    let onSelectImage: (AttachmentRef, UIImage) -> Void

    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 110), spacing: 8)], spacing: 8) {
                    ForEach(attachments) { att in
                        RemoteAttachmentImage(
                            att: att,
                            agentId: agentId,
                            http: http,
                            palette: palette,
                            fixedSize: CGSize(width: 120, height: 120)
                        ) { img in
                            onSelectImage(att, img)
                        }
                    }
                }
                .padding(14)
            }
            .background(palette.bgPaper.ignoresSafeArea())
            .navigationTitle(L10n.t("共 \(attachments.count) 张图片", "\(attachments.count) Images"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L10n.t("关闭", "Close")) { dismiss() }
                }
            }
        }
    }
}

