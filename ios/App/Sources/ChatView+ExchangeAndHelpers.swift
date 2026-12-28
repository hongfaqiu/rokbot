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


// MARK: - Agent Exchange Sheet (Inter-Bot Attribution Drill-Down)

struct AgentExchangeSheet: View {
    let agentId: String
    let peerAgentId: String
    @Bindable var session: AppSessionViewModel
    let onOpenPeerChat: (String) -> Void

    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme

    @State private var entries: [TranscriptEntry] = []
    @State private var isLoading = true
    @State private var showDelayedSpinner = false
    @State private var errorMessage: String? = nil

    private var peerAgent: AgentSummary? { session.home.agent(for: peerAgentId) }
    private var currentAgent: AgentSummary? { session.home.agent(for: agentId) }

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        NavigationStack {
            VStack(spacing: 0) {
                Group {
                    if isLoading && entries.isEmpty {
                        if showDelayedSpinner {
                            ProgressView()
                                .frame(maxWidth: .infinity, maxHeight: .infinity)
                        } else {
                            Color.clear
                                .frame(maxWidth: .infinity, maxHeight: .infinity)
                        }
                    } else if let errorMessage, entries.isEmpty {
                        VStack(spacing: 12) {
                            Text(errorMessage)
                                .font(.system(size: 13.5))
                                .foregroundStyle(p.danger)
                                .multilineTextAlignment(.center)
                            Button(L10n.t("重试", "Try again")) {
                                Task { await loadExchange() }
                            }
                            .buttonStyle(.bordered)
                        }
                        .padding(24)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                    } else if entries.isEmpty {
                        ContentUnavailableView(
                            L10n.t("暂无协作消息", "No exchange messages"),
                            systemImage: "bubble.left.and.bubble.right"
                        )
                    } else {
                        ScrollView {
                            LazyVStack(alignment: .leading, spacing: 10) {
                                ForEach(entries) { item in
                                    let isFromPeer = item.fromAgent == peerAgentId || item.author?.id == peerAgentId
                                    let senderName = isFromPeer ? (peerAgent?.name ?? peerAgentId) : (currentAgent?.name ?? agentId)
                                    VStack(alignment: isFromPeer ? .leading : .trailing, spacing: 3) {
                                        Text(senderName)
                                            .font(.system(size: 11.5, weight: .semibold))
                                            .foregroundStyle(p.textSecondary)
                                        Text(item.content ?? "")
                                            .font(.system(size: 15))
                                            .foregroundStyle(p.textPrimary)
                                            .padding(.horizontal, 12)
                                            .padding(.vertical, 8)
                                            .background(isFromPeer ? p.assistantBubble : p.bgSurface2)
                                            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                                    }
                                    .frame(maxWidth: .infinity, alignment: isFromPeer ? .leading : .trailing)
                                }
                            }
                            .padding(16)
                        }
                    }
                }

                Divider().overlay(p.borderSubtle)
                HStack(spacing: 6) {
                    Image(systemName: "lock.fill")
                        .font(.system(size: 11))
                        .foregroundStyle(p.textMuted)
                    Text(L10n.t("只读协作记录 · 点击右上角打开完整对话", "Read-only exchange log · Tap Open Chat for full thread"))
                        .font(.system(size: 12))
                        .foregroundStyle(p.textMuted)
                        .lineLimit(1)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
                .frame(maxWidth: .infinity)
                .background(p.bgSurface2.opacity(0.55))
            }
            .background(p.bgPaper.ignoresSafeArea())
            .navigationTitle(peerAgent?.name ?? peerAgentId)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L10n.t("关闭", "Close")) { dismiss() }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button(L10n.t("打开对话", "Open Chat")) {
                        onOpenPeerChat(peerAgentId)
                    }
                }
            }
            .task { await loadExchange() }
        }
        .presentationDetents([.medium, .large])
        .presentationCornerRadius(RokBotRadius.sheet)
    }

    private func loadExchange() async {
        isLoading = true
        showDelayedSpinner = false
        errorMessage = nil
        let delayTask = Task {
            try? await Task.sleep(nanoseconds: 300_000_000)
            guard !Task.isCancelled else { return }
            showDelayedSpinner = true
        }
        defer {
            delayTask.cancel()
            isLoading = false
        }
        do {
            let raw = try await session.http.getAgentExchange(id: agentId, peerAgentId: peerAgentId, limit: 60)
            entries = raw.compactMap { TranscriptNormaliser.normalise($0) }
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}

struct BoxHandoffCard: View {
    let reason: String
    var previewDataUrl: String? = nil
    let palette: RokBotPalette
    private var p: RokBotPalette { palette }
    let onTap: () -> Void

    @State private var previewImage: UIImage? = nil

    var body: some View {
        let displayImg = previewImage ?? previewDataUrl.flatMap { LinkHeroDataURLCache.cached($0) }
        VStack(alignment: .leading, spacing: 10) {
            if let displayImg {
                Image(uiImage: displayImg)
                    .resizable()
                    .scaledToFill()
                    .frame(maxWidth: .infinity)
                    .frame(height: 140)
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                            .stroke(p.borderSubtle, lineWidth: 0.75)
                    )
            } else if previewDataUrl != nil {
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .fill(p.bgSurface2)
                    .frame(maxWidth: .infinity)
                    .frame(height: 140)
            }

            HStack(spacing: 12) {
                Image(systemName: "desktopcomputer")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(p.warning)
                Text(reason)
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(p.textPrimary)
                Spacer()
                Button(L10n.t("接管电脑", "Take over")) {
                    RokBotHaptics.lightClick()
                    onTap()
                }
                .font(.system(size: 13, weight: .bold))
                .foregroundStyle(p.accentText)
                .padding(.horizontal, 12)
                .frame(height: 32)
                .background(p.accent)
                .clipShape(Capsule())
            }
        }
        .padding(14)
        .background(p.bgCard)
        .clipShape(RoundedRectangle(cornerRadius: RokBotRadius.card, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: RokBotRadius.card, style: .continuous).stroke(p.border, lineWidth: 1))
        .task(id: previewDataUrl) {
            guard let url = previewDataUrl, !url.isEmpty else { return }
            if LinkHeroDataURLCache.cached(url) != nil { return }
            await ChatScrollActivityMonitor.shared.waitUntilScrollSettles(settleNs: 120_000_000)
            guard !Task.isCancelled else { return }
            if let img = await LinkHeroDataURLCache.decodeDownsampledAsync(url, maxPixelSize: 720) {
                previewImage = img
            }
        }
    }
}

struct RoutineSuggestionCard: View {
    let suggestion: NormalisedRoutineSuggestion
    let palette: RokBotPalette
    let onAccept: () async -> Bool
    let onDismiss: () async -> Bool

    @Environment(\.botTint) private var botTint
    @State private var isBusy = false

    private var accentColor: Color {
        botTint.enabled ? botTint.strong : palette.accent
    }

    private var onAccentColor: Color {
        botTint.enabled ? botTint.onSolid : palette.accentText
    }

    var body: some View {
        if suggestion.accepted || suggestion.dismissed {
            HStack(spacing: 8) {
                Image(systemName: suggestion.accepted ? "checkmark.circle.fill" : "minus.circle.fill")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(suggestion.accepted ? palette.success : palette.textMuted)
                Text(suggestion.name)
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(palette.textPrimary)
                    .lineLimit(1)
                Text("· \(suggestion.accepted ? L10n.t("已启用定时任务", "Routine enabled") : L10n.t("已忽略", "Dismissed"))")
                    .font(.system(size: 12.5))
                    .foregroundStyle(palette.textSecondary)
                Spacer(minLength: 4)
            }
            .padding(.horizontal, 13)
            .padding(.vertical, 10)
            .background(palette.bgCard)
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(palette.border, lineWidth: 1))
        } else {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 8) {
                    Image(systemName: "clock.arrow.circlepath")
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(accentColor)
                        .frame(width: 26, height: 26)
                        .background(accentColor.opacity(0.12))
                        .clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
                    VStack(alignment: .leading, spacing: 1) {
                        Text(L10n.t("建议定时任务", "Suggested Routine"))
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(palette.textMuted)
                        Text(suggestion.name)
                            .font(.system(size: 15, weight: .bold))
                            .foregroundStyle(palette.textPrimary)
                            .lineLimit(2)
                    }
                    Spacer()
                }

                HStack(spacing: 6) {
                    Image(systemName: "calendar.badge.clock")
                        .font(.system(size: 11.5))
                        .foregroundStyle(palette.textSecondary)
                    Text(suggestion.cron)
                        .font(.system(size: 12, design: .monospaced))
                        .foregroundStyle(palette.textSecondary)
                }
                .padding(.horizontal, 9)
                .padding(.vertical, 5)
                .background(palette.bgSurface2)
                .clipShape(Capsule())

                if !suggestion.prompt.isEmpty {
                    Text(suggestion.prompt)
                        .font(.system(size: 13.5))
                        .foregroundStyle(palette.textSecondary)
                        .lineLimit(4)
                }

                HStack(spacing: 8) {
                    Spacer()
                    Button {
                        guard !isBusy else { return }
                        RokBotHaptics.tick()
                        isBusy = true
                        Task {
                            _ = await onDismiss()
                            isBusy = false
                        }
                    } label: {
                        Text(L10n.t("忽略", "Dismiss"))
                            .font(.system(size: 13.5, weight: .semibold))
                            .foregroundStyle(palette.textSecondary)
                            .padding(.horizontal, 14)
                            .frame(height: 36)
                            .background(palette.bgSurface2)
                            .clipShape(Capsule())
                    }
                    .buttonStyle(RokBotTactileButtonStyle())
                    .disabled(isBusy)

                    Button {
                        guard !isBusy else { return }
                        RokBotHaptics.confirm()
                        isBusy = true
                        Task {
                            _ = await onAccept()
                            isBusy = false
                        }
                    } label: {
                        HStack(spacing: 6) {
                            if isBusy { ProgressView().scaleEffect(0.72).tint(onAccentColor) }
                            Text(L10n.t("创建任务", "Create routine"))
                                .font(.system(size: 13.5, weight: .bold))
                        }
                        .foregroundStyle(onAccentColor)
                        .padding(.horizontal, 16)
                        .frame(height: 36)
                        .background(accentColor)
                        .clipShape(Capsule())
                    }
                    .buttonStyle(RokBotTactileButtonStyle())
                    .disabled(isBusy)
                }
            }
            .padding(14)
            .background(palette.bgCard)
            .clipShape(RoundedRectangle(cornerRadius: RokBotRadius.card, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: RokBotRadius.card, style: .continuous).stroke(palette.border, lineWidth: 1))
        }
    }
}

struct StepDots: View {
    let count: Int
    let currentIndex: Int
    let accentColor: Color
    let palette: RokBotPalette

    var body: some View {
        HStack(spacing: 5) {
            ForEach(0..<count, id: \.self) { idx in
                let isCurrent = idx == currentIndex
                let isCompleted = idx < currentIndex
                Capsule(style: .continuous)
                    .fill(isCurrent ? accentColor : (isCompleted ? accentColor.opacity(0.45) : palette.textMuted.opacity(0.28)))
                    .frame(width: isCurrent ? 16 : 6, height: 5)
            }
            Spacer(minLength: 0)
        }
    }
}

struct PrivacyNote: View {
    let palette: RokBotPalette

    var body: some View {
        HStack(spacing: 5) {
            Image(systemName: "lock.fill")
                .font(.system(size: 10))
                .foregroundStyle(palette.textMuted)
            Text(L10n.t("你的回答仅用于当前对话上下文", "Your reply is only shared in this conversation"))
                .font(.system(size: 11.5))
                .foregroundStyle(palette.textMuted)
        }
        .padding(.top, 2)
    }
}

@MainActor
enum LinkRemoteAssetCache {
    static let shared: NSCache<NSString, UIImage> = {
        let c = NSCache<NSString, UIImage>()
        c.countLimit = 80
        c.totalCostLimit = 24 * 1024 * 1024
        return c
    }()
}

struct LinkRemoteAssetImage<Content: View>: View {
    let raw: String
    @ViewBuilder let content: (UIImage?) -> Content

    @State private var image: UIImage? = nil
    @State private var settled = false

    var body: some View {
        let display = image ?? LinkHeroDataURLCache.cached(raw) ?? LinkRemoteAssetCache.shared.object(forKey: raw as NSString)
        content(display)
            .task(id: raw) {
                if raw.hasPrefix("data:") {
                    if LinkHeroDataURLCache.cached(raw) != nil {
                        settled = true
                        return
                    }
                    await ChatScrollActivityMonitor.shared.waitUntilScrollSettles(settleNs: 120_000_000)
                    guard !Task.isCancelled else { return }
                    if let decoded = await LinkHeroDataURLCache.decodeDownsampledAsync(raw, maxPixelSize: 720) {
                        image = decoded
                    }
                    settled = true
                    return
                }
                if LinkRemoteAssetCache.shared.object(forKey: raw as NSString) != nil {
                    settled = true
                    return
                }
                await ChatScrollActivityMonitor.shared.waitUntilScrollSettles(settleNs: 120_000_000)
                guard !Task.isCancelled else { return }
                guard let url = URL(string: raw),
                      let scheme = url.scheme?.lowercased(),
                      scheme == "https" || scheme == "http" else {
                    settled = true
                    return
                }
                var req = URLRequest(url: url)
                req.timeoutInterval = 8
                if let (data, resp) = try? await URLSession.shared.data(for: req),
                   let http = resp as? HTTPURLResponse,
                   (200...299).contains(http.statusCode),
                   !Task.isCancelled {
                    let loaded = await Task.detached(priority: .utility) { () -> UIImage? in
                        let sourceOpts: [CFString: Any] = [kCGImageSourceShouldCache: false]
                        let thumbOpts: [CFString: Any] = [
                            kCGImageSourceCreateThumbnailFromImageAlways: true,
                            kCGImageSourceShouldCacheImmediately: true,
                            kCGImageSourceCreateThumbnailWithTransform: true,
                            kCGImageSourceThumbnailMaxPixelSize: 720,
                        ]
                        if let src = CGImageSourceCreateWithData(data as CFData, sourceOpts as CFDictionary),
                           let cg = CGImageSourceCreateThumbnailAtIndex(src, 0, thumbOpts as CFDictionary) {
                            return UIImage(cgImage: cg)
                        }
                        return UIImage(data: data)
                    }.value
                    if let loaded {
                        let cost = max(1, Int(loaded.size.width * loaded.size.height * loaded.scale * loaded.scale * 4))
                        LinkRemoteAssetCache.shared.setObject(loaded, forKey: raw as NSString, cost: cost)
                        image = loaded
                    }
                }
                settled = true
            }
    }
}

struct LinkFaviconTile: View {
    let raw: String?
    let size: CGFloat
    let cornerRadius: CGFloat
    let palette: RokBotPalette
    var fallbackPageUrl: String? = nil

    @State private var fallbackIcon: UIImage? = nil

    var body: some View {
        let store = InlineLinkFaviconStore.shared
        let cachedFallback = fallbackIcon ?? fallbackPageUrl.flatMap { store.cachedIcon(for: $0) }
        Group {
            if let raw, !raw.isEmpty {
                LinkRemoteAssetImage(raw: raw) { img in
                    if let img {
                        Image(uiImage: img)
                            .resizable()
                            .scaledToFill()
                            .frame(width: size, height: size)
                            .clipShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
                    } else if let cachedFallback {
                        Image(uiImage: cachedFallback)
                            .resizable()
                            .scaledToFill()
                            .frame(width: size, height: size)
                            .clipShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
                    } else {
                        fallbackGlyph
                    }
                }
            } else if let cachedFallback {
                Image(uiImage: cachedFallback)
                    .resizable()
                    .scaledToFill()
                    .frame(width: size, height: size)
                    .clipShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
            } else {
                fallbackGlyph
            }
        }
        .task(id: "\(raw ?? "")|\(fallbackPageUrl ?? "")") {
            guard let pageStr = fallbackPageUrl,
                  let pageUrl = URL(string: pageStr) else { return }
            if let cached = store.cachedIcon(for: pageUrl) {
                fallbackIcon = cached
                return
            }
            if await store.prefetchAndNotify(urls: [pageUrl]) {
                fallbackIcon = store.cachedIcon(for: pageUrl)
            }
        }
    }

    private var fallbackGlyph: some View {
        Image(systemName: "link")
            .font(.system(size: max(11, size * 0.42)))
            .foregroundStyle(palette.textSecondary)
            .frame(width: size, height: size)
            .background(palette.bgSurface2)
            .clipShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
    }
}

struct InteractiveFormOptionPressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .opacity(configuration.isPressed ? 0.70 : 1.0)
            .scaleEffect(configuration.isPressed ? 0.985 : 1.0)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

struct AgentCommChip: View {
    let entry: TranscriptEntry
    let knownBots: [AgentSummary]
    let globalStyle: BotAvatarStyle
    let http: RokBotHTTPClient
    let palette: RokBotPalette
    let onOpenExchange: (String) -> Void

    private var p: RokBotPalette { palette }
    @State private var expanded = false
    @State private var pulse = false

    private var peerId: String? {
        if let sid = entry.subagentId, !sid.isEmpty { return sid }
        if let from = entry.fromAgent, !from.isEmpty { return from }
        if let to = entry.toAgent, !to.isEmpty { return to }
        return nil
    }

    private var peerBot: AgentSummary? {
        guard let peerId else { return nil }
        return knownBots.first(where: { $0.id == peerId || $0.name == entry.subagentName })
    }

    private var isRunning: Bool {
        let s = (entry.subagentStatus ?? "running").lowercased()
        return s == "running" || s == "pending" || s == "active"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button {
                RokBotHaptics.tick()
                if let peerId, !peerId.isEmpty {
                    onOpenExchange(peerId)
                } else {
                    withAnimation(.spring(response: 0.28, dampingFraction: 0.82)) {
                        expanded.toggle()
                    }
                }
            } label: {
                HStack(spacing: 8) {
                    ZStack(alignment: .bottomTrailing) {
                        if let peerBot {
                            AgentAvatarView(
                                agent: peerBot,
                                size: 20,
                                globalStyle: globalStyle,
                                http: http
                            )
                        } else {
                            Image(systemName: "person.2.wave.2.fill")
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(p.blueAccent)
                        }
                        if isRunning {
                            Circle()
                                .fill(p.blueAccent)
                                .frame(width: 7, height: 7)
                                .scaleEffect(pulse ? 1.35 : 0.85)
                                .opacity(pulse ? 0.5 : 1.0)
                                .overlay(Circle().stroke(p.toolBubble, lineWidth: 1))
                        }
                    }

                    Text(entry.subagentName ?? peerBot?.name ?? L10n.t("协作代理", "Subagent"))
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(p.textPrimary)
                        .lineLimit(1)

                    Text(isRunning ? L10n.t("协作中", "Active") : (entry.subagentStatus ?? L10n.t("已完成", "Done")))
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(isRunning ? p.blueAccent : p.textSecondary)

                    Image(systemName: peerId != nil ? "chevron.right" : "chevron.down")
                        .font(.system(size: 10.5, weight: .semibold))
                        .foregroundStyle(p.textMuted)
                        .rotationEffect(.degrees(peerId == nil && expanded ? 180 : 0))
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 7)
                .background(p.toolBubble)
                .clipShape(Capsule())
                .overlay(Capsule().stroke(p.border.opacity(0.65), lineWidth: 0.75))
            }
            .buttonStyle(RokBotRowPressStyle())
            .onAppear {
                if isRunning {
                    withAnimation(.easeInOut(duration: 0.9).repeatForever(autoreverses: true)) {
                        pulse = true
                    }
                }
            }

            if expanded, let s = entry.subagentSummary, !s.isEmpty {
                Text(s)
                    .font(.system(size: 13))
                    .foregroundStyle(p.textSecondary)
                    .padding(10)
                    .background(p.toolBubble)
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct PickedMediaTransferable: Transferable {
    let data: Data
    let filenameExtension: String
    let mimeType: String

    static var transferRepresentation: some TransferRepresentation {
        DataRepresentation(importedContentType: .movie) { data in
            PickedMediaTransferable(data: data, filenameExtension: "mp4", mimeType: "video/mp4")
        }
        DataRepresentation(importedContentType: .mpeg4Movie) { data in
            PickedMediaTransferable(data: data, filenameExtension: "mp4", mimeType: "video/mp4")
        }
        DataRepresentation(importedContentType: .quickTimeMovie) { data in
            PickedMediaTransferable(data: data, filenameExtension: "mov", mimeType: "video/quicktime")
        }
        DataRepresentation(importedContentType: .png) { data in
            PickedMediaTransferable(data: data, filenameExtension: "png", mimeType: "image/png")
        }
        DataRepresentation(importedContentType: .gif) { data in
            PickedMediaTransferable(data: data, filenameExtension: "gif", mimeType: "image/gif")
        }
        DataRepresentation(importedContentType: .image) { data in
            PickedMediaTransferable(data: data, filenameExtension: "jpg", mimeType: "image/jpeg")
        }
    }
}

func mimeTypeForFilename(_ name: String) -> String {
    let ext = URL(fileURLWithPath: name).pathExtension.lowercased()
    if !ext.isEmpty, let ut = UTType(filenameExtension: ext), let mime = ut.preferredMIMEType {
        return mime
    }
    switch ext {
    case "mp4", "m4v": return "video/mp4"
    case "mov": return "video/quicktime"
    case "webm": return "video/webm"
    case "mp3": return "audio/mpeg"
    case "m4a": return "audio/mp4"
    case "wav": return "audio/wav"
    case "ogg": return "audio/ogg"
    case "aac": return "audio/aac"
    case "png": return "image/png"
    case "jpg", "jpeg": return "image/jpeg"
    case "webp": return "image/webp"
    case "gif": return "image/gif"
    case "pdf": return "application/pdf"
    case "md", "markdown": return "text/markdown"
    case "txt", "log": return "text/plain"
    case "json": return "application/json"
    case "zip": return "application/zip"
    default: return "application/octet-stream"
    }
}

func attachmentKindResolved(_ att: AttachmentRef) -> String {
    if att.kind == "image" || att.kind == "video" || att.kind == "audio" {
        return att.kind
    }
    let mime = (att.mimeType ?? "").lowercased()
    if mime.hasPrefix("image/") { return "image" }
    if mime.hasPrefix("video/") { return "video" }
    if mime.hasPrefix("audio/") { return "audio" }
    let lower = att.name.lowercased()
    if lower.hasSuffix(".png") || lower.hasSuffix(".jpg") || lower.hasSuffix(".jpeg") || lower.hasSuffix(".webp") || lower.hasSuffix(".gif") {
        return "image"
    }
    if lower.hasSuffix(".mp4") || lower.hasSuffix(".mov") || lower.hasSuffix(".webm") || lower.hasSuffix(".m4v") || lower.hasSuffix(".mkv") {
        return "video"
    }
    if lower.hasSuffix(".mp3") || lower.hasSuffix(".m4a") || lower.hasSuffix(".wav") || lower.hasSuffix(".ogg") || lower.hasSuffix(".aac") {
        return "audio"
    }
    return "file"
}

struct QueuedComposerAttachmentThumb: View {
    let att: ComposerAttachment
    let palette: RokBotPalette
    var onTapPreview: (() -> Void)? = nil
    var onRetry: (() -> Void)? = nil

    @State private var thumb: UIImage?
    @State private var videoDurationSec: Double? = nil

    private var isImage: Bool {
        att.mimeType.lowercased().hasPrefix("image/")
    }

    private var isVideo: Bool {
        att.mimeType.lowercased().hasPrefix("video/")
    }

    var body: some View {
        Button {
            if att.error != nil {
                onRetry?()
            } else {
                onTapPreview?()
            }
        } label: {
            ZStack {
                if let thumb {
                    Image(uiImage: thumb)
                        .resizable()
                        .scaledToFill()
                        .frame(width: 88, height: 88)
                        .clipped()
                    if isVideo {
                        Circle()
                            .fill(Color.black.opacity(0.52))
                            .frame(width: 30, height: 30)
                            .overlay(
                                Image(systemName: "play.fill")
                                    .font(.system(size: 12, weight: .bold))
                                    .foregroundStyle(.white)
                                    .offset(x: 1)
                            )
                    }
                    if isVideo, let videoDurationSec, videoDurationSec > 0 {
                        VStack {
                            Spacer()
                            HStack {
                                Spacer(minLength: 0)
                                VideoDurationPill(seconds: videoDurationSec, compact: true)
                            }
                            .padding(5)
                        }
                    }
                } else if isImage || isVideo {
                    VStack(spacing: 6) {
                        Image(systemName: isVideo ? "video.fill" : "photo")
                            .font(.system(size: 24))
                            .foregroundStyle(palette.textPrimary)
                        Text(att.name)
                            .font(.system(size: 10.5))
                            .lineLimit(1)
                            .truncationMode(.middle)
                            .foregroundStyle(palette.textSecondary)
                    }
                    .padding(8)
                } else {
                    VStack(spacing: 6) {
                        FileKindIcon(filename: att.name, mimeType: att.mimeType, size: 42)
                        Text(att.name)
                            .font(.system(size: 10.5, weight: .medium))
                            .lineLimit(1)
                            .truncationMode(.middle)
                            .foregroundStyle(palette.textSecondary)
                    }
                    .padding(.horizontal, 6)
                    .padding(.vertical, 6)
                }
            }
            .frame(width: 88, height: 88)
            .background(palette.bgSurface2)
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .stroke(palette.borderSubtle, lineWidth: 1)
            )
            .overlay(
                Group {
                    if att.error != nil {
                        ZStack {
                            Color.black.opacity(0.62)
                                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                            VStack(spacing: 3) {
                                Image(systemName: "arrow.clockwise.circle.fill")
                                    .font(.system(size: 20, weight: .semibold))
                                    .foregroundStyle(palette.danger)
                                Text(L10n.t("重试", "Retry"))
                                    .font(.system(size: 10, weight: .bold))
                                    .foregroundStyle(.white)
                            }
                        }
                    } else if !att.isUploaded {
                        ZStack {
                            Color.black.opacity(0.32)
                                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                            ProgressView(value: att.progress)
                                .progressViewStyle(.circular)
                                .tint(.white)
                        }
                    }
                }
            )
        }
        .buttonStyle(.plain)
        .accessibilityLabel(att.error != nil ? L10n.t("重试上传", "Retry upload") : L10n.t("预览 \(att.name)", "Preview \(att.name)"))
        .task(id: att.localPath) {
            guard !att.localPath.isEmpty else { return }
            if isImage {
                if let img = UIImage(contentsOfFile: att.localPath) {
                    thumb = img
                }
            } else if isVideo {
                let url = URL(fileURLWithPath: att.localPath)
                let key = "queued|\(att.localPath)"
                if let cached = VideoThumbnailCache.shared.image(for: key) {
                    thumb = cached
                } else if let poster = await generateVideoPosterThumbnail(url: url, headers: [:]) {
                    VideoThumbnailCache.shared.setImage(poster, for: key)
                    thumb = poster
                }
                let asset = AVURLAsset(url: url)
                if let loaded = try? await asset.load(.duration), loaded.seconds.isFinite, loaded.seconds > 0 {
                    videoDurationSec = loaded.seconds
                }
            }
        }
    }
}

struct QueuedAttachmentPreviewSheet: View {
    let att: ComposerAttachment
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let url = URL(fileURLWithPath: att.localPath)
        let mime = att.mimeType.lowercased()
        if mime.hasPrefix("image/") {
            NavigationStack {
                ZStack {
                    Color.black.ignoresSafeArea()
                    if let img = UIImage(contentsOfFile: att.localPath) {
                        Image(uiImage: img)
                            .resizable()
                            .scaledToFit()
                            .padding(12)
                    } else {
                        ProgressView().tint(.white)
                    }
                }
                .navigationTitle(att.name)
                .navigationBarTitleDisplayMode(.inline)
                .toolbarColorScheme(.dark, for: .navigationBar)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(L10n.t("关闭", "Close")) { dismiss() }
                    }
                }
            }
        } else if mime.hasPrefix("video/") {
            FullscreenVideoPlayerView(
                att: AttachmentRef(kind: "video", path: att.localPath, name: att.name, mimeType: att.mimeType),
                agentId: "",
                http: RokBotHTTPClient(),
                initialSpec: (url: url, headers: [:]),
                onDismiss: { dismiss() }
            )
        } else {
            FilePreviewSheet(
                filename: att.name,
                mimeType: att.mimeType,
                sizeBytes: nil,
                fileURL: url
            )
        }
    }
}

