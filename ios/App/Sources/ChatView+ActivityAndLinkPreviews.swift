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


// MARK: - In-Transcript Bottom-Left Living Bot Activity Row (28pt mark + 25+ semantic shimmer labels + elapsed timer)

struct ActiveThinkingStatusRow: View {
    let agent: AgentSummary?
    let agentId: String
    let members: [AgentSummary]
    let globalStyle: BotAvatarStyle
    let http: RokBotHTTPClient
    let livingState: ActivityLivingState
    var isRunning: Bool = true
    let toolName: String?
    var activeProgress: AgentActiveProgress? = nil
    let startedAt: Date
    let isOccluded: Bool
    let palette: RokBotPalette
    var onTap: (() -> Void)? = nil

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var pokeScale: CGFloat = 1.0
    @State private var pokeBounceNonce: Int = 0
    @State private var markArrived: Bool = false

    private static let genericWorkingLabelsZh = [
        "正在一点点推进…",
        "正在整理思路…",
        "正在处理你的请求…",
        "马上就好…",
    ]
    private static let genericWorkingLabelsEn = [
        "Chipping away…",
        "Working on it…",
        "Putting pieces together…",
        "Almost there…",
    ]
    private static let thinkingLabelsZh = [
        "正在深度思考…",
        "正在推演方案…",
        "正在权衡细节…",
    ]
    private static let thinkingLabelsEn = [
        "Thinking deeply…",
        "Reasoning through options…",
        "Weighing details…",
    ]

    private func semanticLabel(elapsedSeconds: Int) -> String {
        switch livingState {
        case .turnFailed:
            return L10n.t("这一轮遇到了一点问题", "Turn ran into an issue")
        case .needsYou:
            return L10n.t("等待你的确认…", "Needs your input…")
        case .typing:
            return L10n.t("正在输入回复…", "Typing reply…")
        default:
            break
        }
        if !isRunning, let prog = activeProgress,
           max(prog.runningWorkers + prog.runningJobs, prog.workersPreview.count) > 0 {
            if let raw = prog.workersPreview.first?.activity.flatMap({ $0.isEmpty ? nil : $0 })
                ?? prog.currentStep.flatMap({ $0.isEmpty ? nil : $0 }),
               !raw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                let clean = raw.trimmingCharacters(in: .whitespacesAndNewlines)
                    .trimmingCharacters(in: CharacterSet(charactersIn: "…."))
                if !clean.isEmpty {
                    if L10n.isChinese && !clean.hasPrefix("正在") && !clean.hasPrefix("在") {
                        return "正在\(clean)…"
                    }
                    return "\(clean)…"
                }
            }
            return L10n.t("正在处理中…", "Working on it…")
        }
        if let raw = toolName?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(), !raw.isEmpty {
            // 25+ semantic tool shimmer labels
            if raw.contains("web_search") || raw.contains("search_web") || raw == "search" {
                return L10n.t("正在检索网页…", "Searching the web…")
            }
            if raw.contains("fetch") || raw.contains("read_url") || raw.contains("webpage") || raw.contains("crawl") {
                return L10n.t("正在阅读网页…", "Reading webpage…")
            }
            if raw.contains("browser") || raw.contains("navigate") || raw.contains("playwright") {
                return L10n.t("正在操作浏览器…", "Using browser…")
            }
            if raw.contains("read_file") || raw.contains("view_file") || raw.contains("cat") {
                return L10n.t("正在读取文件…", "Reading file…")
            }
            if raw.contains("write_file") || raw.contains("create_file") {
                return L10n.t("正在写入文件…", "Writing file…")
            }
            if raw.contains("edit_file") || raw.contains("replace") || raw.contains("patch") {
                return L10n.t("正在修改文件…", "Editing file…")
            }
            if raw.contains("list_dir") || raw.contains("find_by") || raw.contains("glob") || raw.contains("ls") {
                return L10n.t("正在浏览目录…", "Listing files…")
            }
            if raw.contains("grep") || raw.contains("ripgrep") || raw.contains("search_code") {
                return L10n.t("正在搜索代码…", "Searching code…")
            }
            if raw.contains("organize") || raw.contains("move_file") || raw.contains("rename") {
                return L10n.t("正在整理文件…", "Organizing files…")
            }
            if raw.contains("shell") || raw.contains("bash") || raw.contains("exec") || raw.contains("run_command") || raw.contains("terminal") {
                return L10n.t("正在运行命令…", "Running command…")
            }
            if raw.contains("python") || raw.contains("node") || raw.contains("code_eval") || raw.contains("sandbox") {
                return L10n.t("正在执行代码…", "Executing code…")
            }
            if raw.contains("computer_observe") || raw.contains("cua_screenshot") || raw.contains("screenshot") {
                return L10n.t("正在查看屏幕…", "Capturing screen…")
            }
            if raw.contains("computer_zoom") || raw.contains("cua_zoom") {
                return L10n.t("正在放大查看细节…", "Zooming screen region…")
            }
            if raw.contains("cua_ui_tree") || raw.contains("accessibility") {
                return L10n.t("正在读取界面结构…", "Inspecting UI tree…")
            }
            if raw.contains("computer_act") || raw.contains("computer_window") || raw.contains("computer_displays") || raw.contains("computer_permissions") || raw.contains("cua_click") || raw.contains("cua_type") || raw.contains("cua_hotkey") || raw.contains("cua_scroll") || raw.contains("cua_") {
                return L10n.t("正在操控桌面…", "Controlling desktop…")
            }
            if raw.contains("image") || raw.contains("dall") || raw.contains("avatar") {
                return L10n.t("正在生成图片…", "Generating image…")
            }
            if raw.contains("video") {
                return L10n.t("正在生成视频…", "Generating video…")
            }
            if raw.contains("speech") || raw.contains("tts") || raw.contains("audio") || raw.contains("transcribe") {
                return L10n.t("正在处理语音…", "Processing audio…")
            }
            if raw.contains("message_agent") || raw.contains("delegate") || raw.contains("spawn") || raw.contains("subagent") {
                return L10n.t("正在联系其他 Bot…", "Coordinating with Bot…")
            }
            if raw.contains("memory") || raw.contains("recall") {
                return L10n.t("正在检索记忆…", "Recalling memory…")
            }
            if raw.contains("sql") || raw.contains("db") || raw.contains("query") {
                return L10n.t("正在查询数据…", "Querying database…")
            }
            if raw.contains("git") {
                return L10n.t("正在检查 Git 状态…", "Inspecting Git…")
            }
            if raw.contains("canvas") {
                return L10n.t("正在生成画布…", "Building canvas…")
            }
            if raw.contains("calendar") || raw.contains("schedule") || raw.contains("automation") || raw.contains("routine") {
                return L10n.t("正在安排日程任务…", "Scheduling task…")
            }
            if raw.contains("mail") || raw.contains("email") || raw.contains("gmail") {
                return L10n.t("正在处理邮件…", "Handling email…")
            }
            if raw.contains("emit_widget") || raw.contains("emit_user_form") {
                return L10n.t("正在准备确认卡片…", "Preparing prompt card…")
            }
            if raw.contains("mcp") || raw.contains("connector") {
                return L10n.t("正在调用连接器…", "Calling connector…")
            }
            // Fall back to curated semantic status copy rather than exposing raw tool identifiers
        }

        switch livingState {
        case .spawning:
            return L10n.t("正在启动…", "Starting up…")
        case .thinking:
            let pool = L10n.isChinese ? Self.thinkingLabelsZh : Self.thinkingLabelsEn
            return pool[(elapsedSeconds / 4) % pool.count]
        case .typing:
            return L10n.t("正在输入…", "Typing…")
        case .needsYou:
            return L10n.t("等待你的确认…", "Waiting for you…")
        case .turnFailed:
            return L10n.t("运行遇到问题", "Run failed")
        case .working:
            if let prog = activeProgress,
               let raw = prog.workersPreview.first?.activity.flatMap({ $0.isEmpty ? nil : $0 })
                   ?? prog.currentStep.flatMap({ $0.isEmpty ? nil : $0 }),
               !raw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                let clean = raw.trimmingCharacters(in: .whitespacesAndNewlines)
                    .trimmingCharacters(in: CharacterSet(charactersIn: "…."))
                if !clean.isEmpty {
                    if L10n.isChinese && !clean.hasPrefix("正在") && !clean.hasPrefix("在") {
                        return "正在\(clean)"
                    }
                    return clean
                }
            }
            let pool = L10n.isChinese ? Self.genericWorkingLabelsZh : Self.genericWorkingLabelsEn
            return pool[(elapsedSeconds / 5) % pool.count]
        }
    }

    private var stateBadgeDotColor: Color? {
        switch livingState {
        case .needsYou: return palette.warning
        case .turnFailed: return palette.danger
        default: return nil
        }
    }

    private var mappedBotLivingState: BotLivingState {
        switch livingState {
        case .spawning: return .spawning
        case .thinking: return .thinking
        case .typing: return .streaming
        case .needsYou: return .waiting
        case .turnFailed: return .idle
        case .working:
            if let raw = toolName?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(),
               raw.contains("search") || raw.contains("grep") || raw.contains("fetch") || raw.contains("web") {
                return .searching
            }
            return .thinking
        }
    }

    var body: some View {
        Button {
            RokBotHaptics.tick()
            pokeBounceNonce += 1
            withAnimation(.spring(response: 0.24, dampingFraction: 0.45)) {
                pokeScale = 1.18
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.16) {
                withAnimation(.spring(response: 0.30, dampingFraction: 0.62)) {
                    pokeScale = 1.0
                }
            }
            onTap?()
        } label: {
            HStack(spacing: 12) {
                ZStack(alignment: .bottomTrailing) {
                    if let agent, (agent.avatarDataUrl?.isEmpty == false || agent.avatarUrl?.isEmpty == false || (agent.avatarVersion.map { let v = $0.trimmingCharacters(in: .whitespacesAndNewlines); return !v.isEmpty && v != "0" && v.lowercased() != "null" } ?? false) || agent.isGroup) {
                        AgentAvatarView(
                            agent: agent,
                            members: members,
                            size: 28,
                            showRunningDot: false,
                            globalStyle: globalStyle,
                            http: http,
                            livingState: mappedBotLivingState,
                            pokeCount: pokeBounceNonce
                        )
                    } else {
                        RokBotLivingAvatar(
                            style: agent?.explicitAvatarStyle ?? globalStyle,
                            seed: agent?.id ?? agentId,
                            name: agent?.name ?? agentId,
                            shape: agent?.avatarShape ?? "blob",
                            accentHex: agent?.avatarColor,
                            size: 28,
                            isActive: !isOccluded && livingState != .turnFailed,
                            livingState: mappedBotLivingState,
                            pokeCount: pokeBounceNonce
                        )
                    }
                    if let dotColor = stateBadgeDotColor {
                        Circle()
                            .fill(dotColor)
                            .frame(width: 8, height: 8)
                            .overlay(Circle().stroke(palette.bgPaper, lineWidth: 1.5))
                    }
                }
                .scaleEffect(markArrived ? pokeScale : 0.68)
                .opacity(markArrived ? 1.0 : 0.0)
                .onAppear {
                    withAnimation(.spring(response: 0.34, dampingFraction: 0.72)) {
                        markArrived = true
                    }
                }

                TimelineView(.periodic(from: startedAt, by: 1.0)) { timeline in
                    let elapsed = max(0, Int(timeline.date.timeIntervalSince(startedAt)))
                    let label = semanticLabel(elapsedSeconds: elapsed)

                    HStack(spacing: 6) {
                        if reduceMotion || isOccluded {
                            Text(label)
                                .font(.system(size: 14, weight: .medium))
                                .foregroundStyle(palette.textSecondary)
                                .lineLimit(1)
                        } else {
                            GPUShimmerLabel(
                                text: label,
                                font: .system(size: 14, weight: .medium),
                                baseColor: palette.textSecondary.opacity(0.62),
                                highlightColor: palette.textPrimary.opacity(0.95)
                            )
                        }
                        if let elapsedLabel = ActiveThinkingFormatter.formatElapsed(elapsed) {
                            Text("· \(elapsedLabel)")
                                .font(.system(size: 12.5, weight: .regular, design: .monospaced))
                                .monospacedDigit()
                                .foregroundStyle(palette.textMuted)
                        }
                    }
                }

                Spacer(minLength: 24)
            }
            .padding(.vertical, 4)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

// MARK: - Link Preview LRU Cache & CardView (`Rich` / `Compact` / `LoadPrompt`)

@MainActor
final class LinkPreviewMemoryCache {
    static let shared = LinkPreviewMemoryCache()
    private struct CacheEntry {
        let data: LinkPreviewData?
        let savedAt: Date
        let failed: Bool
    }
    private var entries: [String: CacheEntry] = [:]
    private var order: [String] = []
    private let maxEntries = 64
    private let ttl: TimeInterval = 24 * 60 * 60

    func get(_ url: String) -> (found: Bool, failed: Bool, data: LinkPreviewData?) {
        guard let entry = entries[url] else { return (false, false, nil) }
        if Date().timeIntervalSince(entry.savedAt) > ttl {
            entries.removeValue(forKey: url)
            order.removeAll { $0 == url }
            return (false, false, nil)
        }
        return (true, entry.failed, entry.data)
    }

    func putSuccess(_ url: String, data: LinkPreviewData) {
        insert(url, entry: CacheEntry(data: data, savedAt: Date(), failed: false))
    }

    func putFailure(_ url: String) {
        insert(url, entry: CacheEntry(data: nil, savedAt: Date(), failed: true))
    }

    func invalidate(_ url: String) {
        entries.removeValue(forKey: url)
        order.removeAll { $0 == url }
    }

    private func insert(_ url: String, entry: CacheEntry) {
        entries[url] = entry
        order.removeAll { $0 == url }
        order.append(url)
        while order.count > maxEntries {
            let oldest = order.removeFirst()
            entries.removeValue(forKey: oldest)
        }
    }
}

struct GPUShimmerLabel: View {
    let text: String
    let font: Font
    let baseColor: Color
    let highlightColor: Color

    @State private var shimmerPhase: CGFloat = -1.0

    var body: some View {
        Text(text)
            .font(font)
            .foregroundStyle(baseColor)
            .lineLimit(1)
            .overlay(
                Text(text)
                    .font(font)
                    .foregroundStyle(highlightColor)
                    .lineLimit(1)
                    .mask(
                        LinearGradient(
                            stops: [
                                .init(color: .clear, location: 0.0),
                                .init(color: .white, location: 0.5),
                                .init(color: .clear, location: 1.0),
                            ],
                            startPoint: .leading,
                            endPoint: .trailing
                        )
                        .scaleEffect(x: 0.55, y: 1.0)
                        .offset(x: shimmerPhase * 220)
                    )
            )
            .clipped()
            .onAppear {
                shimmerPhase = -1.0
                withAnimation(.linear(duration: 1.25).repeatForever(autoreverses: false)) {
                    shimmerPhase = 1.0
                }
            }
    }
}

enum LinkPreviewExtractor {
    private static let fencedRegex = try? NSRegularExpression(pattern: #"(?s)(```.*?```|~~~.*?~~~)"#)
    private static let loneLinkRegex = try? NSRegularExpression(pattern: #"^\[[^\]\n]+\]\((https?://[^\s<>()]+)\)[.,;:!?。，！？]?$"#, options: [.caseInsensitive])
    private static let bareRegex = try? NSRegularExpression(pattern: #"^(https?://[^\s<>"'`]+)[.,;:!?。，！？]?$"#, options: [.caseInsensitive])
    private static let angleRegex = try? NSRegularExpression(pattern: #"^<(https?://[^\s<>]+)>[.,;:!?。，！？]?$"#, options: [.caseInsensitive])
    private static let selfLinkRegex = try? NSRegularExpression(pattern: #"^\[(https?://[^\s\]<>]+)\]\((https?://[^\s<>()]+)\)[.,;:!?。，！？]?$"#, options: [.caseInsensitive])

    private final class UrlListBox: NSObject {
        let urls: [String]
        init(_ urls: [String]) { self.urls = urls }
    }

    nonisolated(unsafe) private static let extractionCache: NSCache<NSString, UrlListBox> = {
        let c = NSCache<NSString, UrlListBox>()
        c.countLimit = 256
        return c
    }()

    static func extractUrls(from raw: String, maxCount: Int = 3) -> [String] {
        guard raw.contains("http://") || raw.contains("https://") else { return [] }
        let cacheKey = "\(maxCount)|\(raw)" as NSString
        if raw.count <= 4096, let hit = extractionCache.object(forKey: cacheKey) {
            return hit.urls
        }
        var stripped = raw
        if let fenced = Self.fencedRegex {
            stripped = fenced.stringByReplacingMatches(in: stripped, range: NSRange(stripped.startIndex..., in: stripped), withTemplate: " ")
        }
        func isAllowed(_ candidate: String) -> Bool {
            guard candidate.count >= 10,
                  let url = URL(string: candidate),
                  let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https",
                  let host = url.host?.lowercased(), !host.isEmpty else { return false }
            if host == "localhost" || host == "127.0.0.1" || host == "::1" || host.hasPrefix("10.") || host.hasPrefix("192.168.") || host.hasPrefix("169.254.") {
                return false
            }
            let lowerPath = url.path.lowercased()
            if lowerPath.contains("/canvas/") || lowerPath.contains("/canvases/") { return false }
            let mediaExts = [".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".mp4", ".mov", ".webm", ".mp3", ".wav"]
            if mediaExts.contains(where: { lowerPath.hasSuffix($0) }) { return false }
            return true
        }
        var out: [String] = []
        var seen = Set<String>()
        let trimChars = CharacterSet(charactersIn: ".,;:!?)]}。，！？")
        let whole = stripped.trimmingCharacters(in: .whitespacesAndNewlines)
        if let loneRe = Self.loneLinkRegex,
           let match = loneRe.firstMatch(in: whole, range: NSRange(whole.startIndex..., in: whole)),
           let r = Range(match.range(at: 1), in: whole) {
            let cleaned = String(whole[r]).trimmingCharacters(in: trimChars)
            let result = isAllowed(cleaned) ? [cleaned] : []
            if raw.count <= 4096 { extractionCache.setObject(UrlListBox(result), forKey: cacheKey) }
            return result
        }
        let bareRe = Self.bareRegex
        let angleRe = Self.angleRegex
        let selfRe = Self.selfLinkRegex
        for rawLine in stripped.components(separatedBy: .newlines) {
            let line = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !line.isEmpty else { continue }
            let ns = line as NSString
            let range = NSRange(location: 0, length: ns.length)
            var candidate: String?
            if let m = bareRe?.firstMatch(in: line, range: range) {
                candidate = ns.substring(with: m.range(at: 1))
            } else if let m = angleRe?.firstMatch(in: line, range: range) {
                candidate = ns.substring(with: m.range(at: 1))
            } else if let m = selfRe?.firstMatch(in: line, range: range),
                      ns.substring(with: m.range(at: 1)) == ns.substring(with: m.range(at: 2)) {
                candidate = ns.substring(with: m.range(at: 2))
            }
            if let cleaned = candidate?.trimmingCharacters(in: trimChars), isAllowed(cleaned), seen.insert(cleaned).inserted {
                out.append(cleaned)
                if out.count >= maxCount { break }
            }
        }
        if raw.count <= 4096 {
            extractionCache.setObject(UrlListBox(out), forKey: cacheKey)
        }
        return out
    }
}

enum LinkHeroDataURLCache {
    @MainActor private static let cache: NSCache<NSString, UIImage> = {
        let c = NSCache<NSString, UIImage>()
        c.countLimit = 64
        c.totalCostLimit = 24 * 1024 * 1024
        return c
    }()

    @MainActor static func cached(_ raw: String) -> UIImage? {
        cache.object(forKey: "\(raw.count):\(MarkdownBlockParser.fastHash64(raw))" as NSString)
    }

    @MainActor static func store(_ img: UIImage, for raw: String) {
        let cost = max(1, Int(img.size.width * img.size.height * img.scale * img.scale * 4))
        cache.setObject(img, forKey: "\(raw.count):\(MarkdownBlockParser.fastHash64(raw))" as NSString, cost: cost)
    }

    static func decodeDownsampledAsync(_ raw: String, maxPixelSize: CGFloat = 720) async -> UIImage? {
        if let hit = await MainActor.run(body: { cached(raw) }) {
            return hit
        }
        let decoded = await Task.detached(priority: .utility) {
            DataURLImageDecoder.decodeDownsampled(raw, maxPixelSize: maxPixelSize)
        }.value
        if let decoded {
            await MainActor.run {
                store(decoded, for: raw)
            }
        }
        return decoded
    }

    @MainActor static func decode(_ raw: String) -> UIImage? {
        if let hit = cached(raw) {
            return hit
        }
        guard let img = DataURLImageDecoder.decodeDownsampled(raw, maxPixelSize: 720) else { return nil }
        store(img, for: raw)
        return img
    }
}

struct LinkPreviewCardView: View {
    let url: String
    let vm: ChatViewModel
    let onCopyUrl: () -> Void
    var fallbackToCompactUrl: Bool = false

    @Environment(\.colorScheme) private var scheme
    @Environment(\.openURL) private var openURL

    private enum LoadState { case idle, loading, loaded(LinkPreviewData), failed }
    @State private var loadState: LoadState

    init(
        url: String,
        vm: ChatViewModel,
        onCopyUrl: @escaping () -> Void,
        fallbackToCompactUrl: Bool = false
    ) {
        self.url = url
        self.vm = vm
        self.onCopyUrl = onCopyUrl
        self.fallbackToCompactUrl = fallbackToCompactUrl
        let cached = LinkPreviewMemoryCache.shared.get(url)
        if cached.found {
            if !cached.failed, let data = cached.data {
                _loadState = State(initialValue: .loaded(data))
            } else {
                _loadState = State(initialValue: .failed)
            }
        } else {
            _loadState = State(initialValue: .idle)
        }
    }

    private var hostname: String {
        if let host = URL(string: url)?.host {
            return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
        }
        return url
    }

    var body: some View {
        let p = RokBotPalette.forScheme(scheme)
        Group {
            switch loadState {
            case .loaded(let data):
                let targetUrl = !data.canonicalUrl.isEmpty ? data.canonicalUrl : (!data.url.isEmpty ? data.url : url)
                if let imgUrl = data.imageDataUrl, !imgUrl.isEmpty {
                    richOrCompactFace(data: data, heroRef: imgUrl, targetUrl: targetUrl, palette: p)
                } else {
                    compactFace(data: data, targetUrl: targetUrl, palette: p)
                }
            case .loading:
                loadPromptFace(loading: true, palette: p)
            case .failed:
                if fallbackToCompactUrl {
                    loadPromptFace(loading: false, palette: p)
                }
            case .idle:
                EmptyView()
            }
        }
        .task(id: url) {
            let cached = LinkPreviewMemoryCache.shared.get(url)
            if cached.found {
                if !cached.failed, let data = cached.data {
                    loadState = .loaded(data)
                } else {
                    loadState = .failed
                }
                return
            }
            await ChatScrollActivityMonitor.shared.waitUntilScrollSettles(settleNs: 150_000_000)
            guard !Task.isCancelled else { return }
            await fetch(force: false)
        }
    }

    @ViewBuilder
    private func richOrCompactFace(data: LinkPreviewData, heroRef: String, targetUrl: String, palette p: RokBotPalette) -> some View {
        if let hero = LinkHeroDataURLCache.cached(heroRef) {
            richFace(data: data, hero: hero, targetUrl: targetUrl, palette: p)
        } else if heroRef.hasPrefix("data:") || heroRef.hasPrefix("https://") || heroRef.hasPrefix("http://") {
            LinkRemoteAssetImage(raw: heroRef) { img in
                if let img {
                    richFace(data: data, hero: img, targetUrl: targetUrl, palette: p)
                } else {
                    compactFace(data: data, targetUrl: targetUrl, palette: p)
                }
            }
        } else {
            compactFace(data: data, targetUrl: targetUrl, palette: p)
        }
    }

    private func fetch(force: Bool) async {
        if force { LinkPreviewMemoryCache.shared.invalidate(url) }
        loadState = .loading
        if let data = await vm.fetchLinkPreview(url: url, cacheOnly: false),
           !data.title.isEmpty || !data.description.isEmpty || !(data.imageDataUrl?.isEmpty ?? true) {
            LinkPreviewMemoryCache.shared.putSuccess(url, data: data)
            InlineLinkFaviconStore.shared.seed(urlString: data.canonicalUrl.isEmpty ? url : data.canonicalUrl, rawFavicon: data.faviconDataUrl)
            loadState = .loaded(data)
        } else {
            LinkPreviewMemoryCache.shared.putFailure(url)
            loadState = .failed
        }
    }

    private func openTarget(_ raw: String) {
        if let parsed = URL(string: raw) {
            openURL(parsed)
        }
    }

    private func richFace(data: LinkPreviewData, hero: UIImage, targetUrl: String, palette p: RokBotPalette) -> some View {
        let site = !data.siteName.isEmpty ? data.siteName : (!data.hostname.isEmpty ? data.hostname : hostname)
        return Button {
            openTarget(targetUrl)
        } label: {
            VStack(alignment: .leading, spacing: 0) {
                Image(uiImage: hero)
                    .resizable()
                    .scaledToFill()
                    .frame(maxWidth: .infinity)
                    .frame(height: 132)
                    .clipped()
                    .background(p.bgSurface2)

                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 6) {
                        LinkFaviconTile(raw: data.faviconDataUrl, size: 15, cornerRadius: 4, palette: p, fallbackPageUrl: targetUrl)
                        Text(site)
                            .font(.system(size: 11.5))
                            .foregroundStyle(p.textMuted)
                            .lineLimit(1)
                        Spacer()
                    }
                    if !data.title.isEmpty {
                        Text(data.title)
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(p.textPrimary)
                            .lineLimit(2)
                    }
                    if !data.description.isEmpty {
                        Text(data.description)
                            .font(.system(size: 12.5))
                            .foregroundStyle(p.textSecondary)
                            .lineLimit(2)
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
            }
            .background(p.bgCard)
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(p.border, lineWidth: RokBotSize.border))
        }
        .buttonStyle(LinkCardPressStyle())
    }

    private func compactFace(data: LinkPreviewData, targetUrl: String, palette p: RokBotPalette) -> some View {
        let site = !data.siteName.isEmpty ? data.siteName : (!data.hostname.isEmpty ? data.hostname : hostname)
        return Button {
            openTarget(targetUrl)
        } label: {
            HStack(spacing: 11) {
                LinkFaviconTile(raw: data.faviconDataUrl, size: 44, cornerRadius: 10, palette: p, fallbackPageUrl: targetUrl)
                VStack(alignment: .leading, spacing: 2) {
                    Text(data.title.isEmpty ? site : data.title)
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(p.textPrimary)
                        .lineLimit(2)
                    if !data.description.isEmpty {
                        Text(data.description)
                            .font(.system(size: 12))
                            .foregroundStyle(p.textSecondary)
                            .lineLimit(2)
                    }
                    Text(site)
                        .font(.system(size: 11.5))
                        .foregroundStyle(p.textMuted)
                        .lineLimit(1)
                }
                Spacer(minLength: 4)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .background(p.bgCard)
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(p.border, lineWidth: RokBotSize.border))
        }
        .buttonStyle(LinkCardPressStyle())
    }

    private func loadPromptFace(loading: Bool, palette p: RokBotPalette) -> some View {
        Button {
            if case .failed = loadState {
                Task { await fetch(force: true) }
            } else {
                openTarget(url)
            }
        } label: {
            HStack(spacing: 8) {
                if loading {
                    ProgressView().scaleEffect(0.68).tint(p.textMuted)
                } else {
                    Image(systemName: "link")
                        .font(.system(size: 13))
                        .foregroundStyle(p.textSecondary)
                }
                Text(hostname)
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(p.textPrimary)
                    .lineLimit(1)
                Spacer(minLength: 4)
                Text(loading ? L10n.t("加载预览…", "Loading…") : L10n.t("打开链接", "Open"))
                    .font(.system(size: 11.5))
                    .foregroundStyle(p.textMuted)
            }
            .padding(.horizontal, 11)
            .padding(.vertical, 8)
            .background(p.bgCard)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(p.border, lineWidth: RokBotSize.border))
        }
        .buttonStyle(LinkCardPressStyle())
    }
}

struct LinkCardPressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .opacity(configuration.isPressed ? 0.70 : 1.0)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

