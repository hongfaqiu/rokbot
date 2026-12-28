import AVFoundation
import AVKit
import ImageIO
import ObjectiveC
import Photos
import PhotosUI
import QuickLook
import RokBotCore
import SwiftUI
import UIKit
import UniformTypeIdentifiers

// MARK: - Unified Monochrome RokBot Capsule Toggle Style (Zero Teal, Haptics-Gated)

struct RokBotMonochromeToggleStyle: ToggleStyle {
    func makeBody(configuration: Configuration) -> some View {
        RokBotSwitchControl(configuration: configuration)
    }
}

private struct RokBotSwitchControl: View {
    let configuration: ToggleStyleConfiguration

    @Environment(\.colorScheme) private var scheme
    @Environment(\.isEnabled) private var isEnabled
    @Environment(\.botTint) private var botTint

    @State private var dragFraction: CGFloat? = nil
    @State private var isPressing: Bool = false
    @State private var lastSideWasOn: Bool? = nil
    @State private var scrollCancelled: Bool = false

    private let trackWidth: CGFloat = 50
    private let trackHeight: CGFloat = 28
    private let thumbRestWidth: CGFloat = 22
    private let thumbStretchedWidth: CGFloat = 26
    private let thumbPadding: CGFloat = 3

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        let fraction = dragFraction ?? (configuration.isOn ? 1.0 : 0.0)
        let isVisualOn = fraction >= 0.5

        let trackOn = botTint.enabled
            ? botTint.strong
            : (scheme == .dark ? Color(rokHex: "#F5F5F7") : Color(rokHex: "#141414"))
        let thumbOn = botTint.enabled
            ? botTint.onSolid
            : (scheme == .dark ? Color(rokHex: "#141414") : Color(rokHex: "#FFFFFF"))
        let trackColor = isVisualOn ? trackOn : p.switchTrackOff
        let thumbColor = isVisualOn ? thumbOn : p.switchThumbOff

        let thumbWidth = (isPressing || dragFraction != nil) ? thumbStretchedWidth : thumbRestWidth
        let travel = trackWidth - (thumbPadding * 2) - thumbWidth
        let thumbX = thumbPadding + fraction * travel

        HStack {
            configuration.label
            ZStack(alignment: .leading) {
                Capsule(style: .continuous)
                    .fill(trackColor)
                    .frame(width: trackWidth, height: trackHeight)
                    .overlay(
                        Capsule(style: .continuous)
                            .stroke(isVisualOn ? Color.clear : p.border, lineWidth: 1)
                    )
                    .animation(.easeInOut(duration: 0.14), value: isVisualOn)

                Capsule(style: .continuous)
                    .fill(thumbColor)
                    .frame(width: thumbWidth, height: thumbRestWidth)
                    .shadow(color: Color.black.opacity(scheme == .dark ? 0.35 : 0.14), radius: 2, y: 1)
                    .offset(x: thumbX)
                    .animation(.spring(response: 0.18, dampingFraction: 0.72), value: thumbWidth)
            }
            .frame(width: trackWidth, height: trackHeight)
            .opacity(isEnabled ? 1.0 : 0.5)
            .contentShape(Rectangle().size(width: 56, height: 38))
            .allowsHitTesting(isEnabled)
            .gesture(
                DragGesture(minimumDistance: 0, coordinateSpace: .local)
                    .onChanged { val in
                        guard isEnabled else { return }
                        if scrollCancelled { return }
                        if !isPressing {
                            isPressing = true
                            lastSideWasOn = configuration.isOn
                        }
                        if dragFraction == nil && abs(val.translation.height) > 8 && abs(val.translation.height) > abs(val.translation.width) {
                            scrollCancelled = true
                            isPressing = false
                            lastSideWasOn = nil
                            return
                        }
                        if abs(val.translation.width) >= 3 || dragFraction != nil {
                            let next = RokBotSwitchMath.dragFraction(
                                isInitiallyOn: configuration.isOn,
                                translationX: val.translation.width,
                                restTravel: trackWidth - (thumbPadding * 2) - thumbRestWidth
                            )
                            dragFraction = next
                            if let crossed = RokBotSwitchMath.crossedMidpoint(
                                previousIsOn: lastSideWasOn ?? configuration.isOn,
                                fraction: next
                            ) {
                                lastSideWasOn = crossed
                                RokBotHaptics.detent()
                            }
                        }
                    }
                    .onEnded { val in
                        defer {
                            scrollCancelled = false
                            lastSideWasOn = nil
                        }
                        guard isEnabled, !scrollCancelled else {
                            isPressing = false
                            dragFraction = nil
                            return
                        }
                        let restTravel = trackWidth - (thumbPadding * 2) - thumbRestWidth
                        let wasDrag = dragFraction != nil && abs(val.translation.width) >= 4
                        let targetOn = RokBotSwitchMath.resolvedTargetState(
                            isInitiallyOn: configuration.isOn,
                            dragFraction: dragFraction,
                            translationX: val.translation.width,
                            predictedEndTranslationX: val.predictedEndTranslation.width,
                            restTravel: restTravel
                        )
                        if !wasDrag {
                            RokBotHaptics.switchToggle()
                        } else if let prev = lastSideWasOn, prev != targetOn {
                            RokBotHaptics.detent()
                        }
                        withAnimation(.spring(response: 0.24, dampingFraction: 0.78)) {
                            isPressing = false
                            dragFraction = nil
                            configuration.isOn = targetOn
                        }
                    }
            )
            .accessibilityElement(children: .ignore)
            .accessibilityAddTraits(.isButton)
            .accessibilityValue(configuration.isOn ? L10n.t("已开启", "On") : L10n.t("已关闭", "Off"))
            .accessibilityAction {
                guard isEnabled else { return }
                RokBotHaptics.switchToggle()
                withAnimation(.spring(response: 0.24, dampingFraction: 0.78)) {
                    configuration.isOn.toggle()
                }
            }
        }
    }
}

struct RokBotToggleStyle: ToggleStyle {
    func makeBody(configuration: Configuration) -> some View {
        RokBotMonochromeToggleStyle().makeBody(configuration: configuration)
    }
}

// MARK: - BotHueTokens SwiftUI Environment Scopes

private struct BotTintEnvironmentKey: EnvironmentKey {
    static let defaultValue: BotTint = .disabled
}

private struct AuthorTintEnvironmentKey: EnvironmentKey {
    static let defaultValue: BotTint? = nil
}

extension EnvironmentValues {
    var botTint: BotTint {
        get { self[BotTintEnvironmentKey.self] }
        set { self[BotTintEnvironmentKey.self] = newValue }
    }

    var authorTint: BotTint? {
        get { self[AuthorTintEnvironmentKey.self] }
        set { self[AuthorTintEnvironmentKey.self] = newValue }
    }
}

private struct BotTintScopeModifier: ViewModifier {
    let agent: AgentSummary?
    let enabled: Bool
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        let isDark = scheme == .dark
        let effectiveEnabled = enabled && agent != nil && agent?.isGroup != true
        let pair = BotHueTokens.forAgent(agent, isDark: isDark)
        let tint = BotTint(
            hueId: pair.id,
            strong: pair.strong,
            onSolid: pair.onSolid,
            pale: pair.pale,
            enabled: effectiveEnabled
        )
        return content.environment(\.botTint, tint)
    }
}

private struct AuthorTintScopeModifier: ViewModifier {
    let speaker: AgentSummary?
    let enabled: Bool
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        let tint: BotTint?
        if enabled, let speaker {
            let pair = BotHueTokens.forAgent(speaker, isDark: scheme == .dark)
            tint = BotTint(
                hueId: pair.id,
                strong: pair.strong,
                onSolid: pair.onSolid,
                pale: pair.pale,
                enabled: true
            )
        } else {
            tint = nil
        }
        return content.environment(\.authorTint, tint)
    }
}

extension View {
    /// Applies 10-hue `BotHueTokens` for 1:1 chat screens (automatically disabled on Group chats).
    func botTintScope(agent: AgentSummary?, enabled: Bool) -> some View {
        modifier(BotTintScopeModifier(agent: agent, enabled: enabled))
    }

    /// Applies per-speaker `AuthorTint` inside Group chats.
    func authorTintScope(speaker: AgentSummary?, enabled: Bool = true) -> some View {
        modifier(AuthorTintScopeModifier(speaker: speaker, enabled: enabled))
    }
}

// MARK: - Palette Access

extension View {
    func rokPalette(_ scheme: ColorScheme) -> RokBotPalette {
        RokBotPalette.forScheme(scheme)
    }
}

// MARK: - Shared Tactile Motion Primitives & Button Styles

extension RokBotMotion {
    static let tactile = Animation.spring(response: 0.24, dampingFraction: 0.76)
    static let sheet = Animation.spring(response: 0.34, dampingFraction: 0.84)
    static let swipe = Animation.spring(response: 0.32, dampingFraction: 0.80)
}

/// Smooth hyperbolic rubber-band resistance past `limit` (preserves sign, zero hard clamping).
func rokBotRubberBand(_ delta: CGFloat, limit: CGFloat) -> CGFloat {
    guard limit > 0 else { return 0 }
    let absDelta = abs(delta)
    if absDelta <= limit { return delta }
    let excess = absDelta - limit
    let maxOvershoot = limit * 0.45
    let damped = limit + (maxOvershoot * excess) / (excess + maxOvershoot / 0.55)
    return delta >= 0 ? damped : -damped
}

struct RokBotTactileButtonStyle: ButtonStyle {
    var pressedScale: CGFloat = 0.95

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? pressedScale : 1.0)
            .animation(RokBotMotion.tactile, value: configuration.isPressed)
    }
}

struct RokBotRowPressStyle: ButtonStyle {
    var pressedScale: CGFloat = 0.985

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? pressedScale : 1.0)
            .animation(RokBotMotion.tactile, value: configuration.isPressed)
    }
}

// MARK: - Circle Icon Button (UX_SPEC §1.3 & §10)

struct CircleIconButton: View {
    let systemName: String
    let accessibilityLabel: String
    var tint: Color? = nil
    let action: () -> Void
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        Button {
            RokBotHaptics.lightClick()
            action()
        } label: {
            Image(systemName: systemName)
                .font(.system(size: 17, weight: .medium))
                .foregroundStyle(tint ?? p.textPrimary)
                .frame(width: RokBotSize.circleButton, height: RokBotSize.circleButton)
                .background(.ultraThinMaterial, in: Circle())
                .overlay(Circle().stroke(p.glassStroke, lineWidth: 0.75))
                .shadow(color: Color.black.opacity(scheme == .dark ? 0.06 : 0.04), radius: 6, y: 2)
                .contentShape(Rectangle().size(width: RokBotSize.minTouchTarget, height: RokBotSize.minTouchTarget))
        }
        .buttonStyle(RokBotTactileButtonStyle())
        .frame(minWidth: RokBotSize.minTouchTarget, minHeight: RokBotSize.minTouchTarget)
        .accessibilityLabel(accessibilityLabel)
    }
}

// MARK: - Card Group Container

struct RokBotCardGroup<Content: View>: View {
    @ViewBuilder let content: () -> Content
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        VStack(spacing: 0) {
            content()
        }
        .background(p.bgCard)
        .clipShape(RoundedRectangle(cornerRadius: RokBotRadius.card, style: .continuous))
    }
}

struct RokBotDivider: View {
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        Rectangle()
            .fill(p.border)
            .frame(height: RokBotSize.divider)
            .padding(.leading, RokBotPad.dividerInset)
    }
}

struct ChevronGlyph: View {
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        Image(systemName: "chevron.right")
            .font(.system(size: 16, weight: .semibold))
            .foregroundStyle(p.textMuted)
            .frame(width: RokBotSize.chevronBox, height: RokBotSize.chevronBox)
    }
}

// MARK: - Agent & Group Avatar (Reactive Living Brand)

final class AvatarImageCache: @unchecked Sendable {
    static let shared = AvatarImageCache()
    private let cache: NSCache<NSString, UIImage> = {
        let c = NSCache<NSString, UIImage>()
        c.countLimit = 128
        c.totalCostLimit = 24 * 1024 * 1024
        return c
    }()
    private let lock = NSLock()
    private var trackedKeys: Set<String> = []

    func image(for key: String) -> UIImage? {
        cache.object(forKey: key as NSString)
    }

    func store(_ img: UIImage, for key: String, cost: Int? = nil) {
        let byteCost = cost ?? max(1, Int(img.size.width * img.size.height * img.scale * img.scale * 4))
        cache.setObject(img, forKey: key as NSString, cost: byteCost)
        lock.lock()
        trackedKeys.insert(key)
        lock.unlock()
    }

    func clear(for agentId: String) {
        lock.lock()
        let keys = trackedKeys.filter { $0.contains(agentId) }
        trackedKeys.subtract(keys)
        lock.unlock()
        for k in keys { cache.removeObject(forKey: k as NSString) }
    }
}

struct AgentAvatarView: View {
    let agent: AgentSummary
    var members: [AgentSummary] = []
    var size: CGFloat = RokBotSize.listAvatar
    var showRunningDot: Bool = false
    var dimmed: Bool = false
    var styleOverride: BotAvatarStyle? = nil
    var globalStyle: BotAvatarStyle = .orb
    var http: RokBotHTTPClient? = nil
    var livingState: BotLivingState? = nil
    var pokeCount: Int = 0

    @State private var loadedImage: UIImage?
    @State private var loadedImageKey: String?
    @State private var reloadEpoch: Int = 0
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase

    private var effectiveStyle: BotAvatarStyle {
        styleOverride ?? agent.explicitAvatarStyle ?? globalStyle
    }

    private var normalizedAvatarVersion: String? {
        guard let raw = agent.avatarVersion?.trimmingCharacters(in: .whitespacesAndNewlines),
              !raw.isEmpty,
              raw != "0",
              raw.lowercased() != "null" else { return nil }
        return raw
    }

    private var resolvedRemoteAvatarPath: String? {
        if let rawUrl = agent.avatarUrl?.trimmingCharacters(in: .whitespacesAndNewlines), !rawUrl.isEmpty {
            if let version = normalizedAvatarVersion, !rawUrl.contains("v=") {
                let sep = rawUrl.contains("?") ? "&" : "?"
                let encodedVer = version.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? version
                return "\(rawUrl)\(sep)v=\(encodedVer)"
            }
            return rawUrl
        }
        if let version = normalizedAvatarVersion, !agent.id.isEmpty {
            let encodedId = agent.id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? agent.id
            let encodedVer = version.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? version
            return "/avatars/\(encodedId)?v=\(encodedVer)"
        }
        return nil
    }

    private var cachedDataUrlImage: UIImage? {
        guard let dataUrl = agent.avatarDataUrl?.trimmingCharacters(in: .whitespacesAndNewlines),
              !dataUrl.isEmpty else { return nil }
        return DataURLImageDecoder.cached(dataUrl)
    }

    private var remoteCacheKey: String? {
        guard let fetchPath = resolvedRemoteAvatarPath else { return nil }
        return "\(agent.id)|\(fetchPath)#\(normalizedAvatarVersion ?? "")|\(Int(size))"
    }

    private var cachedRemoteImage: UIImage? {
        guard let key = remoteCacheKey else { return nil }
        return AvatarImageCache.shared.image(for: key)
    }

    private var hasCustomAvatarSource: Bool {
        let hasDataUrl = (agent.avatarDataUrl?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false)
        return hasDataUrl || resolvedRemoteAvatarPath != nil
    }

    private var avatarTaskId: String {
        "\(agent.id)-\(normalizedAvatarVersion ?? "")-\(agent.avatarUrl ?? "")-\(agent.avatarDataUrl?.count ?? 0)-\(Int(size))-\(dimmed ? 1 : 0)-\(reloadEpoch)"
    }

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        let matchedLoadedImage = (loadedImageKey == remoteCacheKey) ? loadedImage : nil
        let customImage = hasCustomAvatarSource ? (cachedDataUrlImage ?? cachedRemoteImage ?? matchedLoadedImage) : nil

        avatarContent(p: p, customImage: customImage)
        .onChange(of: dimmed) { oldValue, newValue in
            if oldValue && !newValue && hasCustomAvatarSource && customImage == nil {
                reloadEpoch &+= 1
            }
        }
        .onChange(of: scenePhase) { _, newValue in
            if newValue == .active && hasCustomAvatarSource && customImage == nil {
                reloadEpoch &+= 1
            }
        }
        .task(id: avatarTaskId) {
            if let rawDataUrl = agent.avatarDataUrl?.trimmingCharacters(in: .whitespacesAndNewlines), !rawDataUrl.isEmpty {
                if let hit = DataURLImageDecoder.cached(rawDataUrl) {
                    loadedImage = hit
                    loadedImageKey = nil
                    return
                }
                let maxPx = max(64, size * 3)
                let decoded = await Task.detached(priority: .userInitiated) {
                    DataURLImageDecoder.decodeDownsampled(rawDataUrl, maxPixelSize: maxPx)
                }.value
                if let decoded {
                    DataURLImageDecoder.store(decoded, for: rawDataUrl)
                }
                loadedImage = decoded
                loadedImageKey = nil
                return
            }
            guard let fetchPath = resolvedRemoteAvatarPath, let key = remoteCacheKey, let http else {
                loadedImage = nil
                loadedImageKey = nil
                return
            }
            if let cached = AvatarImageCache.shared.image(for: key) {
                loadedImage = cached
                loadedImageKey = key
                return
            }
            let diskKey = "avatar:\(key)"
            let maxPx = max(64, size * 3)
            if let (diskImg, byteCount) = await Task.detached(priority: .userInitiated, operation: { () -> (UIImage, Int)? in
                guard let diskData = MediaDiskCache.shared.readImageData(forKey: diskKey),
                      let img = DataURLImageDecoder.decodeImageDataDownsampled(diskData, maxPixelSize: maxPx) else {
                    return nil
                }
                return (img, max(1, diskData.count))
            }).value {
                AvatarImageCache.shared.store(diskImg, for: key, cost: byteCount)
                loadedImage = diskImg
                loadedImageKey = key
                return
            }
            if let data = try? await http.fetchAuthenticatedBytes(pathOrUrl: fetchPath) {
                let img = await Task.detached(priority: .userInitiated) { () -> UIImage? in
                    MediaDiskCache.shared.writeImageData(data, forKey: diskKey)
                    return DataURLImageDecoder.decodeImageDataDownsampled(data, maxPixelSize: maxPx)
                }.value
                if let img {
                    AvatarImageCache.shared.store(img, for: key, cost: max(1, data.count))
                    loadedImage = img
                    loadedImageKey = key
                } else if loadedImageKey != key {
                    loadedImage = nil
                    loadedImageKey = nil
                }
            } else if loadedImageKey != key {
                loadedImage = nil
                loadedImageKey = nil
            }
        }
    }

    @ViewBuilder
    private func avatarContent(p: RokBotPalette, customImage: UIImage?) -> some View {
        ZStack(alignment: .bottomTrailing) {
            Group {
                // CRITICAL: Always honor custom avatarDataUrl / avatarUrl / synthesized /avatars/:id FIRST, clipped to clean circle!
                if let img = customImage {
                    Image(uiImage: img)
                        .resizable()
                        .scaledToFill()
                        .frame(width: size, height: size)
                        .clipShape(Circle())
                } else if agent.isGroup && !members.isEmpty {
                    GroupLivingMosaicView(
                        members: members,
                        globalStyle: globalStyle,
                        size: size,
                        http: http
                    )
                } else {
                    RokBotLivingAvatar(
                        style: effectiveStyle,
                        seed: agent.id,
                        name: agent.name,
                        shape: agent.avatarShape ?? "blob",
                        accentHex: agent.avatarColor,
                        size: size,
                        isActive: showRunningDot || agent.isRunning || agent.isComposingMessage,
                        livingState: livingState,
                        pokeCount: pokeCount
                    )
                }
            }
            .opacity(dimmed ? 0.6 : 1.0)

            if showRunningDot {
                Circle()
                    .fill(p.success)
                    .frame(width: RokBotSize.statusDot, height: RokBotSize.statusDot)
                    .overlay(Circle().stroke(p.bgPaper, lineWidth: RokBotSize.statusDotRing))
                    .offset(x: 1, y: 1)
            }
        }
    }
}

struct UserProfileAvatarView: View {
    let name: String
    let dataUrl: String?
    var size: CGFloat = RokBotSize.circleButton

    @State private var decodedImage: UIImage?

    var body: some View {
        let displayImg = dataUrl.flatMap { DataURLImageDecoder.cached($0) } ?? decodedImage
        Group {
            if let img = displayImg {
                Image(uiImage: img)
                    .resizable()
                    .scaledToFill()
            } else {
                ZStack {
                    LinearGradient(
                        colors: [Color(rokHex: "#4F46E5"), Color(rokHex: "#2563EB")],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                    Text(Hashing.avatarInitials(for: name))
                        .font(.system(size: size * 0.42, weight: .bold, design: .rounded))
                        .foregroundStyle(.white)
                }
            }
        }
        .frame(width: size, height: size)
        .clipShape(Circle())
        .task(id: dataUrl) {
            guard let dataUrl, !dataUrl.isEmpty else {
                decodedImage = nil
                return
            }
            if let hit = DataURLImageDecoder.cached(dataUrl) {
                decodedImage = hit
                return
            }
            let maxPx = max(64, size * 3)
            let img = await Task.detached(priority: .userInitiated) {
                DataURLImageDecoder.decodeDownsampled(dataUrl, maxPixelSize: maxPx)
            }.value
            if let img {
                DataURLImageDecoder.store(img, for: dataUrl)
            }
            decodedImage = img
        }
    }
}

enum DataURLImageDecoder {
    // NSCache is documented thread-safe for concurrent get/set across background decode tasks.
    nonisolated(unsafe) private static let cache: NSCache<NSString, UIImage> = {
        let c = NSCache<NSString, UIImage>()
        c.totalCostLimit = 32 * 1024 * 1024
        c.countLimit = 64
        return c
    }()

    private static func cacheKey(for dataUrl: String) -> NSString {
        NSString(string: "\(dataUrl.count):\(dataUrl.prefix(64)):\(dataUrl.suffix(32))")
    }

    static func cached(_ dataUrl: String) -> UIImage? {
        cache.object(forKey: cacheKey(for: dataUrl))
    }

    static func store(_ img: UIImage, for dataUrl: String) {
        let key = cacheKey(for: dataUrl)
        let cost = max(1, Int(img.size.width * img.size.height * img.scale * img.scale * 4))
        cache.setObject(img, forKey: key, cost: cost)
    }

    static func decode(_ dataUrl: String) -> UIImage? {
        let key = cacheKey(for: dataUrl)
        if let hit = cache.object(forKey: key) { return hit }
        guard let comma = dataUrl.firstIndex(of: ",") else { return nil }
        let b64 = String(dataUrl[dataUrl.index(after: comma)...])
        guard let data = Data(base64Encoded: b64, options: .ignoreUnknownCharacters), let img = UIImage(data: data) else { return nil }
        cache.setObject(img, forKey: key, cost: max(1, data.count))
        return img
    }

    static func decodeImageDataDownsampled(_ data: Data, maxPixelSize: CGFloat = 960) -> UIImage? {
        let srcOpts = [kCGImageSourceShouldCache: false] as CFDictionary
        guard let source = CGImageSourceCreateWithData(data as CFData, srcOpts) else {
            return UIImage(data: data)
        }
        let thumbOpts: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixelSize,
        ]
        if let cg = CGImageSourceCreateThumbnailAtIndex(source, 0, thumbOpts as CFDictionary) {
            return UIImage(cgImage: cg)
        }
        return UIImage(data: data)
    }

    static func decodeDownsampled(_ dataUrl: String, maxPixelSize: CGFloat = 960) -> UIImage? {
        guard let comma = dataUrl.firstIndex(of: ",") else { return nil }
        let b64 = String(dataUrl[dataUrl.index(after: comma)...])
        guard let data = Data(base64Encoded: b64, options: .ignoreUnknownCharacters) else { return nil }
        return decodeImageDataDownsampled(data, maxPixelSize: maxPixelSize)
    }
}

// MARK: - Formatting Helpers (UX_SPEC §3.3, §4.2, §10)

@MainActor
enum RokBotDateFormatter {
    private static var cachedFormatters: [String: DateFormatter] = [:]

    private static func formatter(format: String, timeZone: TimeZone) -> DateFormatter {
        let key = "\(format)|\(timeZone.identifier)"
        if let hit = cachedFormatters[key] { return hit }
        let f = DateFormatter()
        f.timeZone = timeZone
        f.dateFormat = format
        cachedFormatters[key] = f
        return f
    }

    static func listTime(_ ms: Double, timeZone: TimeZone = .current) -> String {
        guard ms > 0 else { return "" }
        let date = Date(timeIntervalSince1970: ms / 1000)
        var cal = Calendar.current
        cal.timeZone = timeZone

        if cal.isDateInToday(date) {
            return formatter(format: "HH:mm", timeZone: timeZone).string(from: date)
        }
        if cal.isDateInYesterday(date) {
            return L10n.t("昨天", "Yesterday")
        }
        let now = Date()
        if let days = cal.dateComponents([.day], from: date, to: now).day, days >= 0 && days < 7 {
            return formatter(format: "EEEE", timeZone: timeZone).string(from: date)
        }
        let fmt = cal.component(.year, from: date) == cal.component(.year, from: now) ? "M/d" : "yyyy/M/d"
        return formatter(format: fmt, timeZone: timeZone).string(from: date)
    }

    static func chatSeparator(_ ms: Double, timeZone: TimeZone = .current) -> String {
        let date = Date(timeIntervalSince1970: ms / 1000)
        var cal = Calendar.current
        cal.timeZone = timeZone
        let timeStr = formatter(format: "HH:mm", timeZone: timeZone).string(from: date)

        if cal.isDateInToday(date) {
            return "\(L10n.t("今天", "Today")) \(timeStr)"
        }
        if cal.isDateInYesterday(date) {
            return "\(L10n.t("昨天", "Yesterday")) \(timeStr)"
        }
        return formatter(format: "M/d HH:mm", timeZone: timeZone).string(from: date)
    }

    static func exactHourMinute(_ ms: Double, timeZone: TimeZone = .current) -> String {
        formatter(format: "HH:mm", timeZone: timeZone).string(from: Date(timeIntervalSince1970: ms / 1000))
    }
}

// MARK: - RokBotSwitch (Monochrome Toggle Wrapper)

struct RokBotSwitch: View {
    let label: String
    var subtitle: String? = nil
    @Binding var isOn: Bool

    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        Toggle(isOn: $isOn) {
            VStack(alignment: .leading, spacing: 2) {
                Text(label)
                    .font(.system(size: 14.5, weight: .medium))
                    .foregroundStyle(p.textPrimary)
                if let subtitle, !subtitle.isEmpty {
                    Text(subtitle)
                        .font(.system(size: 12))
                        .foregroundStyle(p.textSecondary)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .toggleStyle(RokBotMonochromeToggleStyle())
    }
}

// MARK: - RokBotSegmentedTabs (Matched-Geometry Spring Pill Indicator)

struct RokBotSegmentedTabOption<Value: Hashable>: Identifiable {
    let value: Value
    let label: String
    var id: Value { value }

    init(value: Value, label: String) {
        self.value = value
        self.label = label
    }
}

struct RokBotSegmentedTabs<Value: Hashable>: View {
    let options: [RokBotSegmentedTabOption<Value>]
    @Binding var selection: Value
    var accentColor: Color? = nil
    var isCompact: Bool = false

    @Namespace private var pillNamespace
    @Environment(\.colorScheme) private var scheme
    @Environment(\.botTint) private var botTint

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        let activeFill = accentColor ?? (botTint.enabled ? botTint.strong : p.bgCard)
        let activeInk: Color = (accentColor != nil || botTint.enabled)
            ? (botTint.enabled && accentColor == nil ? botTint.onSolid : .white)
            : p.textPrimary

        HStack(spacing: 3) {
            ForEach(options) { option in
                let selected = selection == option.value
                Button {
                    guard selection != option.value else { return }
                    RokBotHaptics.tick()
                    withAnimation(.spring(response: 0.34, dampingFraction: 0.82)) {
                        selection = option.value
                    }
                } label: {
                    Text(option.label)
                        .font(.system(size: isCompact ? 12 : 13.5, weight: selected ? .semibold : .medium))
                        .foregroundStyle(selected ? activeInk : p.textSecondary)
                        .lineLimit(1)
                        .frame(maxWidth: .infinity)
                        .padding(.horizontal, isCompact ? 10 : 12)
                        .frame(height: isCompact ? 30 : 34)
                        .background {
                            if selected {
                                Capsule(style: .continuous)
                                    .fill(activeFill)
                                    .matchedGeometryEffect(id: "rokbot-segmented-pill", in: pillNamespace)
                                    .shadow(color: p.shadowAmbient, radius: 3, y: 1)
                            }
                        }
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(3)
        .background(p.bgSurface2)
        .clipShape(Capsule(style: .continuous))
        .overlay(
            Capsule(style: .continuous)
                .stroke(p.border.opacity(0.75), lineWidth: 0.8)
        )
    }
}

// MARK: - Custom Monochrome Dropdown Select (Replaces native iOS blue Picker)

struct RokBotDropdownOption<Value: Hashable>: Identifiable {
    let value: Value
    let label: String
    var subtitle: String? = nil
    var icon: String? = nil
    var id: Value { value }
}

struct RokBotDropdownSelect<Value: Hashable>: View {
    let title: String
    @Binding var selection: Value
    let options: [RokBotDropdownOption<Value>]
    var compact: Bool = false

    @Environment(\.colorScheme) private var scheme
    @State private var showSheet = false

    private var selectedLabel: String {
        options.first(where: { $0.value == selection })?.label ?? ""
    }

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        Button {
            RokBotHaptics.tick()
            showSheet = true
        } label: {
            HStack(spacing: compact ? 4 : 6) {
                if !compact {
                    Text(title)
                        .font(.system(size: 15, weight: .regular))
                        .foregroundStyle(p.textPrimary)
                        .lineLimit(1)
                    Spacer(minLength: 8)
                }
                Text(selectedLabel)
                    .font(.system(size: compact ? 13 : 14, weight: .medium))
                    .foregroundStyle(p.textSecondary)
                    .lineLimit(1)
                Image(systemName: "chevron.up.chevron.down")
                    .font(.system(size: compact ? 10 : 11, weight: .semibold))
                    .foregroundStyle(p.textMuted)
            }
            .padding(.horizontal, compact ? 10 : 0)
            .padding(.vertical, compact ? 6 : 0)
            .background(compact ? p.bgSurface2 : Color.clear)
            .clipShape(Capsule())
            .overlay(
                Capsule().stroke(compact ? p.border : Color.clear, lineWidth: compact ? 0.75 : 0)
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .sheet(isPresented: $showSheet) {
            NavigationStack {
                ScrollView {
                    VStack(spacing: 0) {
                        ForEach(Array(options.enumerated()), id: \.element.id) { idx, opt in
                            let isSelected = opt.value == selection
                            Button {
                                RokBotHaptics.tick()
                                selection = opt.value
                                showSheet = false
                            } label: {
                                HStack(spacing: 12) {
                                    if let icon = opt.icon {
                                        Image(systemName: icon)
                                            .font(.system(size: 16, weight: .medium))
                                            .foregroundStyle(isSelected ? p.textPrimary : p.textSecondary)
                                            .frame(width: 24)
                                    }
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(opt.label)
                                            .font(.system(size: 15.5, weight: isSelected ? .semibold : .regular))
                                            .foregroundStyle(p.textPrimary)
                                        if let subtitle = opt.subtitle, !subtitle.isEmpty {
                                            Text(subtitle)
                                                .font(.system(size: 12.5))
                                                .foregroundStyle(p.textSecondary)
                                        }
                                    }
                                    Spacer(minLength: 8)
                                    if isSelected {
                                        Image(systemName: "checkmark")
                                            .font(.system(size: 14, weight: .bold))
                                            .foregroundStyle(p.textPrimary)
                                    }
                                }
                                .padding(.horizontal, 18)
                                .padding(.vertical, 14)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            if idx < options.count - 1 {
                                RokBotDivider()
                            }
                        }
                    }
                    .background(p.bgCard)
                    .clipShape(RoundedRectangle(cornerRadius: RokBotRadius.card, style: .continuous))
                    .padding(16)
                }
                .background(p.bgPaper.ignoresSafeArea())
                .navigationTitle(title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(L10n.t("关闭", "Close")) { showSheet = false }
                            .foregroundStyle(p.textPrimary)
                    }
                }
            }
            .tint(p.textPrimary)
            .presentationDetents(options.count <= 5 ? [.height(CGFloat(120 + options.count * 56)), .medium] : [.medium, .large])
            .presentationCornerRadius(RokBotRadius.sheet)
        }
    }
}
