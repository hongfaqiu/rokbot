import Foundation

// MARK: - Phase D Models (Bot Memory, Routine Run History, OAuth, Library Routing, Serialized Toggles)

public struct BotMemoryItem: Sendable, Identifiable, Equatable {
    public var id: String
    public var kind: String
    public var category: String
    public var status: String
    public var content: String
    public var confidence: Double
    public var pinned: Bool
    public var source: String
    public var evidenceCount: Int
    public var updatedAtMs: Double?

    public init(
        id: String = UUID().uuidString,
        kind: String = "note",
        category: String? = nil,
        status: String = "active",
        content: String,
        confidence: Double = 1.0,
        pinned: Bool = false,
        source: String = "manual",
        evidenceCount: Int = 1,
        updatedAtMs: Double? = nil
    ) {
        self.id = id
        self.kind = kind
        self.category = category ?? kind
        self.status = status
        self.content = content
        self.confidence = confidence
        self.pinned = pinned
        self.source = source
        self.evidenceCount = max(1, evidenceCount)
        self.updatedAtMs = updatedAtMs
    }

    public init?(json: JSONValue) {
        if let str = json.string {
            let trimmed = str.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { return nil }
            self.init(id: trimmed, kind: "fact", category: "fact", content: trimmed, updatedAtMs: nil)
            return
        }
        guard let content = json["content"]?.string ?? json["text"]?.string ?? json["fact"]?.string else {
            return nil
        }
        let cat = json["category"]?.text ?? json["kind"]?.text ?? "fact"
        self.init(
            id: json["id"]?.text ?? UUID().uuidString,
            kind: json["kind"]?.text ?? cat,
            category: cat,
            status: json["status"]?.text ?? "active",
            content: content,
            confidence: json["confidence"]?.double ?? 1.0,
            pinned: json["pinned"]?.bool ?? false,
            source: json["source"]?.text ?? "manual",
            evidenceCount: json["evidenceCount"]?.int ?? 1,
            updatedAtMs: json["updatedAtMs"]?.double ?? json["updatedAt"]?.double
        )
    }

    public var jsonObject: JSONValue {
        var obj: [String: JSONValue] = [
            "id": .string(id),
            "kind": .string(kind),
            "category": .string(category),
            "status": .string(status),
            "content": .string(content),
            "confidence": .number(confidence),
            "pinned": .bool(pinned),
            "source": .string(source),
            "evidenceCount": .number(Double(evidenceCount)),
        ]
        if let updatedAtMs { obj["updatedAtMs"] = .number(updatedAtMs) }
        return .object(obj)
    }
}

public struct AgentMemoryPolicy: Sendable, Equatable {
    public var learnEnabled: Bool
    public var sharedMemoryAccess: String
    public var externalProviderEnabled: Bool

    public init(
        learnEnabled: Bool = false,
        sharedMemoryAccess: String = "read_write",
        externalProviderEnabled: Bool = true
    ) {
        self.learnEnabled = learnEnabled
        self.sharedMemoryAccess = sharedMemoryAccess
        self.externalProviderEnabled = externalProviderEnabled
    }

    public init(json: JSONValue) {
        self.learnEnabled = json["learnEnabled"]?.bool ?? false
        let rawAccess = json["sharedMemoryAccess"]?.text ?? "read_write"
        if rawAccess == "read_only" || rawAccess == "disabled" {
            self.sharedMemoryAccess = rawAccess
        } else {
            self.sharedMemoryAccess = "read_write"
        }
        self.externalProviderEnabled = json["externalProviderEnabled"]?.bool ?? true
    }
}

public struct BotMemoryDocument: Sendable, Equatable {
    public var content: String
    public var items: [BotMemoryItem]
    public var activeCount: Int
    public var archivedCount: Int
    public var budgetChars: Int?
    public var usedChars: Int?
    public var usagePct: Int?
    public var learnEnabled: Bool
    public var policy: AgentMemoryPolicy?
    public var lastExtractedAtMs: Double?
    public var lastDreamAtMs: Double?
    public var externalProviderKind: String?
    public var externalProviderLabel: String?
    public var updatedAtMs: Double?
    public var readOnly: Bool

    public init(
        content: String = "",
        items: [BotMemoryItem] = [],
        activeCount: Int? = nil,
        archivedCount: Int? = nil,
        budgetChars: Int? = nil,
        usedChars: Int? = nil,
        usagePct: Int? = nil,
        learnEnabled: Bool = false,
        policy: AgentMemoryPolicy? = nil,
        lastExtractedAtMs: Double? = nil,
        lastDreamAtMs: Double? = nil,
        externalProviderKind: String? = nil,
        externalProviderLabel: String? = nil,
        updatedAtMs: Double? = nil,
        readOnly: Bool = false
    ) {
        self.content = content
        self.items = items
        self.activeCount = activeCount ?? items.filter { $0.status == "active" }.count
        self.archivedCount = archivedCount ?? items.filter { $0.status == "archived" || $0.status == "superseded" }.count
        self.budgetChars = budgetChars
        self.usedChars = usedChars
        self.usagePct = usagePct
        self.learnEnabled = learnEnabled
        self.policy = policy
        self.lastExtractedAtMs = lastExtractedAtMs
        self.lastDreamAtMs = lastDreamAtMs
        self.externalProviderKind = externalProviderKind
        self.externalProviderLabel = externalProviderLabel
        self.updatedAtMs = updatedAtMs
        self.readOnly = readOnly
    }

    public init(json: JSONValue) {
        let items = (json["items"]?.array ?? json["memories"]?.array ?? json["entries"]?.array ?? [])
            .compactMap(BotMemoryItem.init(json:))
        let directContent = json["content"]?.string ?? json["markdown"]?.string ?? json["text"]?.string
        let resolvedContent = directContent ?? ""
        self.content = resolvedContent
        self.items = items
        self.activeCount = json["activeCount"]?.int ?? items.filter { $0.status == "active" }.count
        self.archivedCount = json["archivedCount"]?.int ?? items.filter { $0.status == "archived" || $0.status == "superseded" }.count
        self.budgetChars = json["budgetChars"]?.int
        self.usedChars = json["usedChars"]?.int
        self.usagePct = json["usagePct"]?.int
        let parsedPolicy = json["policy"].map(AgentMemoryPolicy.init(json:))
        self.policy = parsedPolicy
        self.learnEnabled = json["learnEnabled"]?.bool ?? parsedPolicy?.learnEnabled ?? json["settings"]?["enabled"]?.bool ?? false
        self.lastExtractedAtMs = json["lastExtractedAtMs"]?.double
        self.lastDreamAtMs = json["lastDreamAtMs"]?.double
        self.externalProviderKind = json["externalProviderKind"]?.text ?? json["settings"]?["externalProviderKind"]?.text
        self.externalProviderLabel = json["externalProviderLabel"]?.text ?? json["settings"]?["externalProviderLabel"]?.text
        self.updatedAtMs = json["updatedAtMs"]?.double ?? json["updatedAt"]?.double
        self.readOnly = json["readOnly"]?.bool ?? false
    }
}

public struct MemoryExtractResult: Sendable, Equatable {
    public var ok: Bool
    public var added: Int
    public var superseded: Int
    public var reinforced: Int
    public var archived: Int
    public var skippedReason: String?

    public init(json: JSONValue) {
        self.ok = json["ok"]?.bool ?? true
        self.added = json["added"]?.int ?? 0
        self.superseded = json["superseded"]?.int ?? 0
        self.reinforced = json["reinforced"]?.int ?? 0
        self.archived = json["archived"]?.int ?? 0
        self.skippedReason = json["skippedReason"]?.text
    }
}

public struct MemoryDreamResult: Sendable, Equatable {
    public var ok: Bool
    public var scannedAgents: Int
    public var merged: Int
    public var superseded: Int
    public var archived: Int
    public var skippedReason: String?

    public init(json: JSONValue) {
        self.ok = json["ok"]?.bool ?? true
        self.scannedAgents = json["scannedAgents"]?.int ?? 0
        self.merged = json["merged"]?.int ?? 0
        self.superseded = json["superseded"]?.int ?? 0
        self.archived = json["archived"]?.int ?? 0
        self.skippedReason = json["skippedReason"]?.text
    }
}

public struct RoutineRunRecord: Sendable, Identifiable, Equatable {
    public var id: String
    public var status: String
    public var startedAtMs: Double?
    public var finishedAtMs: Double?
    public var durationMs: Int?
    public var output: String
    public var error: String?
    public var triggerType: String?

    public init(
        id: String,
        status: String,
        startedAtMs: Double? = nil,
        finishedAtMs: Double? = nil,
        durationMs: Int? = nil,
        output: String = "",
        error: String? = nil,
        triggerType: String? = nil
    ) {
        self.id = id
        self.status = status
        self.startedAtMs = startedAtMs
        self.finishedAtMs = finishedAtMs
        self.durationMs = durationMs
        self.output = output
        self.error = error
        self.triggerType = triggerType
    }

    public init?(json: JSONValue) {
        let rawId = json["id"]?.text ?? json["runId"]?.text ?? json["executionId"]?.text
        let started = json["startedAtMs"]?.double ?? json["startedAt"]?.double ?? json["createdAtMs"]?.double
        let finished = json["finishedAtMs"]?.double ?? json["finishedAt"]?.double ?? json["completedAtMs"]?.double
        let id = rawId ?? (started.map { "run-\(Int($0))" } ?? UUID().uuidString)
        let status = (json["status"]?.text ?? json["outcome"]?.text ?? (json["ok"]?.bool == false ? "failed" : "completed")).lowercased()
        let explicitDur = json["durationMs"]?.int ?? json["duration"]?.int
        let derivedDur: Int? = {
            if let explicitDur { return max(0, explicitDur) }
            if let started, let finished, finished >= started { return Int(finished - started) }
            return nil
        }()
        let output = json["output"]?.string
            ?? json["summary"]?.string
            ?? json["result"]?.string
            ?? json["message"]?.string
            ?? ""
        self.init(
            id: id,
            status: status,
            startedAtMs: started,
            finishedAtMs: finished,
            durationMs: derivedDur,
            output: output,
            error: json["error"]?.text,
            triggerType: json["triggerType"]?.text
        )
    }

    public var isSuccess: Bool {
        ["ok", "success", "succeeded", "completed", "done"].contains(status.lowercased())
    }

    public var isFailure: Bool {
        ["error", "failed", "failure", "timeout", "cancelled", "rejected"].contains(status.lowercased())
    }

    public var isRunning: Bool {
        ["running", "pending", "queued", "started"].contains(status.lowercased())
    }

    public var formattedDuration: String {
        guard let durationMs else { return "—" }
        if durationMs < 1_000 { return "\(durationMs) ms" }
        let secs = Double(durationMs) / 1_000.0
        if secs < 60 { return String(format: "%.1fs", secs) }
        let mins = Int(secs) / 60
        let rem = Int(secs) % 60
        return "\(mins)m \(rem)s"
    }
}

public struct ConnectorOAuthStartResponse: Sendable, Equatable {
    public var authorizationUrl: String?
    public var stateId: String?
    public var redirectUri: String?
    public var requiresManualConfig: Bool
    public var message: String?

    public init(
        authorizationUrl: String? = nil,
        stateId: String? = nil,
        redirectUri: String? = nil,
        requiresManualConfig: Bool = false,
        message: String? = nil
    ) {
        self.authorizationUrl = authorizationUrl
        self.stateId = stateId
        self.redirectUri = redirectUri
        self.requiresManualConfig = requiresManualConfig
        self.message = message
    }

    public init(json: JSONValue) {
        let url = json["authorizationUrl"]?.text ?? json["authUrl"]?.text ?? json["url"]?.text
        let state = json["stateId"]?.text ?? json["state"]?.text
        let redirect = json["redirectUri"]?.text
        let manual = json["requiresManualConfig"]?.bool ?? (url == nil || url?.isEmpty == true)
        let msg = json["message"]?.text ?? json["error"]?.text
        self.init(
            authorizationUrl: url,
            stateId: state,
            redirectUri: redirect,
            requiresManualConfig: manual,
            message: msg
        )
    }
}

public struct OAuthCallbackResult: Sendable, Equatable {
    public var code: String?
    public var state: String?
    public var status: String?
    public var error: String?
    public var errorDescription: String?
    public var isSuccess: Bool
    public var isCancelled: Bool

    public init(
        code: String? = nil,
        state: String? = nil,
        status: String? = nil,
        error: String? = nil,
        errorDescription: String? = nil,
        isSuccess: Bool = false,
        isCancelled: Bool = false
    ) {
        self.code = code
        self.state = state
        self.status = status
        self.error = error
        self.errorDescription = errorDescription
        self.isSuccess = isSuccess
        self.isCancelled = isCancelled
    }
}

public enum RokBotOAuthCallbackParser {
    public static let callbackScheme = "rokbot"

    public static func parse(_ url: URL) -> OAuthCallbackResult {
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
            return OAuthCallbackResult(error: "invalid_url", isSuccess: false)
        }
        let items = components.queryItems ?? []
        func val(_ name: String) -> String? {
            items.first(where: { $0.name.lowercased() == name.lowercased() })?.value?
                .trimmingCharacters(in: .whitespacesAndNewlines)
                .nilIfEmpty
        }

        let code = val("code") ?? val("authorizationCode")
        let state = val("state") ?? val("stateId")
        let status = val("status")?.lowercased() ?? val("authorization")?.lowercased()
        let error = val("error")
        let errorDesc = val("error_description") ?? val("errorDescription") ?? val("message")
        let cancelled = error?.lowercased() == "access_denied" || error?.lowercased() == "cancelled"

        if let error, !error.isEmpty {
            return OAuthCallbackResult(
                code: code,
                state: state,
                status: status ?? "error",
                error: error,
                errorDescription: errorDesc,
                isSuccess: false,
                isCancelled: cancelled
            )
        }
        if status == "error" || status == "failed" {
            return OAuthCallbackResult(
                code: code,
                state: state,
                status: status,
                error: "oauth_failed",
                errorDescription: errorDesc,
                isSuccess: false,
                isCancelled: false
            )
        }
        let ok = (code != nil && !(code?.isEmpty ?? true)) || status == "success" || status == "ok"
        return OAuthCallbackResult(
            code: code,
            state: state,
            status: status ?? (ok ? "success" : nil),
            error: ok ? nil : "missing_code",
            errorDescription: errorDesc,
            isSuccess: ok,
            isCancelled: false
        )
    }
}

private extension String {
    var nilIfEmpty: String? { isEmpty ? nil : self }
}

public enum LibraryPreviewKind: String, Sendable, Equatable {
    case image
    case video
    case audio
    case document
}

public enum LibraryFileRouter {
    private static let imageExtensions: Set<String> = [
        "png", "jpg", "jpeg", "webp", "gif", "heic", "heif", "bmp", "tiff", "tif", "svg",
    ]
    private static let videoExtensions: Set<String> = [
        "mp4", "mov", "m4v", "webm", "avi", "mkv", "3gp",
    ]
    private static let audioExtensions: Set<String> = [
        "mp3", "m4a", "wav", "ogg", "aac", "flac", "opus", "caf",
    ]

    public static func previewKind(fileName: String, contentType: String? = nil) -> LibraryPreviewKind {
        let mime = (contentType ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if mime.hasPrefix("image/") { return .image }
        if mime.hasPrefix("video/") { return .video }
        if mime.hasPrefix("audio/") { return .audio }

        let ext = ((fileName as NSString).pathExtension).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if imageExtensions.contains(ext) { return .image }
        if videoExtensions.contains(ext) { return .video }
        if audioExtensions.contains(ext) { return .audio }
        return .document
    }

    public static func mimeType(for fileName: String, fallback: String = "application/octet-stream") -> String {
        let ext = ((fileName as NSString).pathExtension).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        switch ext {
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "webp": return "image/webp"
        case "gif": return "image/gif"
        case "heic": return "image/heic"
        case "heif": return "image/heif"
        case "svg": return "image/svg+xml"
        case "mp4": return "video/mp4"
        case "mov": return "video/quicktime"
        case "m4v": return "video/x-m4v"
        case "mp3": return "audio/mpeg"
        case "m4a": return "audio/mp4"
        case "wav": return "audio/wav"
        case "ogg": return "audio/ogg"
        case "aac": return "audio/aac"
        case "flac": return "audio/flac"
        case "pdf": return "application/pdf"
        case "txt", "log": return "text/plain"
        case "md", "markdown": return "text/markdown"
        case "json": return "application/json"
        case "csv": return "text/csv"
        case "html", "htm": return "text/html"
        case "docx": return "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        case "xlsx": return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        case "pptx": return "application/vnd.openxmlformats-officedocument.presentationml.presentation"
        default: return fallback
        }
    }
}

/// Serializes toggle writes per routine ID so rapid double-taps execute strictly in FIFO order
/// without interleaved network races.
@MainActor
public final class RoutineToggleQueue {
    private var tails: [String: Task<Void, Never>] = [:]
    public private(set) var inFlightCounts: [String: Int] = [:]

    public init() {}

    public func isInFlight(_ id: String) -> Bool {
        (inFlightCounts[id] ?? 0) > 0
    }

    @discardableResult
    public func enqueue(
        id: String,
        operation: @escaping @MainActor @Sendable () async -> Void
    ) -> Task<Void, Never> {
        let previous = tails[id]
        inFlightCounts[id, default: 0] += 1
        let task = Task { @MainActor [weak self] in
            await previous?.value
            await operation()
            if let self {
                let remaining = max(0, (self.inFlightCounts[id] ?? 1) - 1)
                if remaining == 0 {
                    self.inFlightCounts.removeValue(forKey: id)
                } else {
                    self.inFlightCounts[id] = remaining
                }
            }
        }
        tails[id] = task
        return task
    }
}

public struct CanvasItem: Sendable, Hashable, Identifiable, Codable {
    public var id: String
    public var agentId: String
    public var title: String
    public var html: String
    public var visibility: String
    public var appUrl: String?
    public var publicUrl: String?
    public var updatedAtMs: Double

    public init(
        id: String,
        agentId: String = "",
        title: String = "Canvas",
        html: String = "",
        visibility: String = "private",
        appUrl: String? = nil,
        publicUrl: String? = nil,
        updatedAtMs: Double = 0
    ) {
        self.id = id
        self.agentId = agentId
        self.title = title
        self.html = html
        self.visibility = visibility
        self.appUrl = appUrl
        self.publicUrl = publicUrl
        self.updatedAtMs = updatedAtMs
    }

    public init?(json: JSONValue) {
        guard let id = json["id"]?.text, !id.isEmpty else { return nil }
        self.init(
            id: id,
            agentId: json["agentId"]?.text ?? json["agent_id"]?.text ?? "",
            title: json["title"]?.text ?? "Canvas",
            html: json["html"]?.string ?? "",
            visibility: json["visibility"]?.text ?? "private",
            appUrl: json["appUrl"]?.text,
            publicUrl: json["publicUrl"]?.text,
            updatedAtMs: json["updatedAtMs"]?.double ?? json["updated_at_ms"]?.double ?? 0
        )
    }
}

// MARK: - Model Routing & Summary (R1/R2 Parity)

public struct ModelRouteFallback: Sendable, Hashable, Codable {
    public var profileId: String
    public var effort: String?

    public init(profileId: String, effort: String? = nil) {
        self.profileId = profileId
        self.effort = effort
    }

    public init?(json: JSONValue) {
        guard let profileId = json["profileId"]?.text, !profileId.isEmpty else { return nil }
        self.init(profileId: profileId, effort: json["effort"]?.text)
    }
}

public struct ModelRoute: Sendable, Hashable, Codable {
    public var profileId: String
    public var effort: String
    public var fallbacks: [ModelRouteFallback]

    public init(
        profileId: String,
        effort: String = "default",
        fallbacks: [ModelRouteFallback] = []
    ) {
        self.profileId = profileId
        self.effort = effort.isEmpty ? "default" : effort
        self.fallbacks = fallbacks
    }

    public init?(json: JSONValue) {
        guard let profileId = json["profileId"]?.text, !profileId.isEmpty else { return nil }
        let effort = json["effort"]?.text ?? "default"
        let fallbacks = (json["fallbacks"]?.array ?? []).compactMap(ModelRouteFallback.init(json:))
        self.init(profileId: profileId, effort: effort, fallbacks: fallbacks)
    }
}

public struct ModelSummaryProfile: Sendable, Hashable, Identifiable, Codable {
    public var id: String
    public var name: String
    public var providerId: String
    public var providerName: String
    public var model: String
    public var authType: String
    public var efforts: [String]
    public var contextWindowTokens: Int?
    public var summaryThresholdTokens: Int?
    public var accountLabel: String?
    public var oauthStatus: String?
    public var oauthExpiresAtMs: Double?

    public init(
        id: String,
        name: String,
        providerId: String,
        providerName: String,
        model: String,
        authType: String = "none",
        efforts: [String] = [],
        contextWindowTokens: Int? = nil,
        summaryThresholdTokens: Int? = nil,
        accountLabel: String? = nil,
        oauthStatus: String? = nil,
        oauthExpiresAtMs: Double? = nil
    ) {
        self.id = id
        self.name = name
        self.providerId = providerId
        self.providerName = providerName
        self.model = model
        self.authType = authType
        self.efforts = efforts
        self.contextWindowTokens = contextWindowTokens
        self.summaryThresholdTokens = summaryThresholdTokens
        self.accountLabel = accountLabel
        self.oauthStatus = oauthStatus
        self.oauthExpiresAtMs = oauthExpiresAtMs
    }

    public init?(json: JSONValue) {
        guard let id = json["id"]?.text, !id.isEmpty else { return nil }
        let providerId = json["providerId"]?.text ?? "custom"
        let providerName = json["providerName"]?.text ?? providerId
        let model = json["model"]?.text ?? id
        let name = json["name"]?.text ?? model
        let authType = json["authType"]?.text ?? "none"
        let efforts = (json["efforts"]?.array ?? []).compactMap(\.text)
        self.init(
            id: id,
            name: name,
            providerId: providerId,
            providerName: providerName,
            model: model,
            authType: authType,
            efforts: efforts,
            contextWindowTokens: json["contextWindowTokens"]?.int,
            summaryThresholdTokens: json["summaryThresholdTokens"]?.int,
            accountLabel: json["accountLabel"]?.text,
            oauthStatus: json["oauthStatus"]?.text,
            oauthExpiresAtMs: json["oauthExpiresAtMs"]?.double
        )
    }

    public var isOAuth: Bool {
        authType.lowercased() == "oauth"
    }

    public var isOAuthExpiredOrError: Bool {
        guard isOAuth else { return false }
        let st = oauthStatus?.lowercased()
        if st == "expired" || st == "error" {
            return true
        }
        if let exp = oauthExpiresAtMs, exp > 0, exp <= Date().timeIntervalSince1970 * 1000 {
            return true
        }
        return false
    }

    public var authBadgeLabel: String {
        switch authType.lowercased() {
        case "oauth": return "OAuth"
        case "api-key": return "API"
        case "none": return "Local"
        default: return authType
        }
    }

    public var oauthDisplayBadge: String {
        if isOAuth, let label = accountLabel?.trimmingCharacters(in: .whitespacesAndNewlines), !label.isEmpty {
            return "OAuth · \(label)"
        }
        return authBadgeLabel
    }

    public var supportedEfforts: [String] {
        var result = ["default"]
        for item in efforts where !item.isEmpty && !result.contains(item) {
            result.append(item)
        }
        return result
    }

    public static func effortLabel(_ effort: String) -> String {
        switch effort.lowercased() {
        case "default", "": return L10n.t("默认", "Default")
        case "auto": return L10n.t("自动", "Auto")
        case "none": return L10n.t("关闭", "Off")
        case "minimal": return L10n.t("极简", "Minimal")
        case "low": return L10n.t("低", "Low")
        case "medium": return L10n.t("中", "Med")
        case "high": return L10n.t("高", "High")
        case "xhigh": return "xHigh"
        case "max": return "Max"
        case "ultra": return L10n.t("超高", "Ultra")
        case "persistent": return L10n.t("持久", "Persistent")
        default: return effort.capitalized
        }
    }
}

public struct ModelProfileGroup: Sendable, Hashable, Identifiable {
    public var id: String { providerId }
    public var providerId: String
    public var providerName: String
    public var profiles: [ModelSummaryProfile]

    public init(providerId: String, providerName: String, profiles: [ModelSummaryProfile]) {
        self.providerId = providerId
        self.providerName = providerName
        self.profiles = profiles
    }
}

public struct ModelSummaryResponse: Sendable, Hashable, Codable {
    public var ok: Bool
    public var revision: String
    public var defaultRoute: ModelRoute?
    public var botRoutes: [String: ModelRoute]
    public var voiceCallRoute: ModelRoute?
    public var botVoiceRoutes: [String: ModelRoute]
    public var profiles: [ModelSummaryProfile]
    public var canEditDefaultRoute: Bool

    public init(
        ok: Bool = true,
        revision: String = "",
        defaultRoute: ModelRoute? = nil,
        botRoutes: [String: ModelRoute] = [:],
        voiceCallRoute: ModelRoute? = nil,
        botVoiceRoutes: [String: ModelRoute] = [:],
        profiles: [ModelSummaryProfile] = [],
        canEditDefaultRoute: Bool = false
    ) {
        self.ok = ok
        self.revision = revision
        self.defaultRoute = defaultRoute
        self.botRoutes = botRoutes
        self.voiceCallRoute = voiceCallRoute
        self.botVoiceRoutes = botVoiceRoutes
        self.profiles = profiles
        self.canEditDefaultRoute = canEditDefaultRoute
    }

    public init(json: JSONValue) {
        let hasProtocolFields = json["ok"] != nil
            || json["profiles"] != nil
            || json["canEditDefaultRoute"] != nil
            || json["defaultRoute"] != nil
        let ok = json["ok"]?.bool ?? hasProtocolFields
        let revision = json["revision"]?.text ?? ""
        let defaultRoute = json["defaultRoute"].flatMap(ModelRoute.init(json:))
        var botRoutes: [String: ModelRoute] = [:]
        if let rawRoutes = json["botRoutes"]?.object {
            for (agentId, val) in rawRoutes {
                if let route = ModelRoute(json: val) {
                    botRoutes[agentId] = route
                }
            }
        }
        let voiceCallRoute = json["voiceCallRoute"].flatMap { $0 == .null ? nil : ModelRoute(json: $0) }
        var botVoiceRoutes: [String: ModelRoute] = [:]
        if let rawVoiceRoutes = json["botVoiceRoutes"]?.object {
            for (agentId, val) in rawVoiceRoutes {
                if let route = ModelRoute(json: val) {
                    botVoiceRoutes[agentId] = route
                }
            }
        }
        let profiles = (json["profiles"]?.array ?? []).compactMap(ModelSummaryProfile.init(json:))
        let canEdit = json["canEditDefaultRoute"]?.bool ?? false
        self.init(
            ok: ok,
            revision: revision,
            defaultRoute: defaultRoute,
            botRoutes: botRoutes,
            voiceCallRoute: voiceCallRoute,
            botVoiceRoutes: botVoiceRoutes,
            profiles: profiles,
            canEditDefaultRoute: canEdit
        )
    }

    public func effectiveRoute(forAgent agentId: String) -> (route: ModelRoute?, isCustom: Bool) {
        if let custom = botRoutes[agentId] {
            return (custom, true)
        }
        return (defaultRoute, false)
    }

    public func profile(for profileId: String?) -> ModelSummaryProfile? {
        guard let profileId, !profileId.isEmpty else { return nil }
        return profiles.first(where: { $0.id == profileId })
    }

    public func groupedProfiles(matching query: String = "") -> [ModelProfileGroup] {
        let needle = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let filtered = needle.isEmpty ? profiles : profiles.filter { profile in
            profile.name.lowercased().contains(needle)
                || profile.model.lowercased().contains(needle)
                || profile.providerName.lowercased().contains(needle)
                || profile.providerId.lowercased().contains(needle)
                || profile.authBadgeLabel.lowercased().contains(needle)
        }
        var order: [String] = []
        var grouped: [String: (name: String, items: [ModelSummaryProfile])] = [:]
        for profile in filtered {
            if grouped[profile.providerId] == nil {
                order.append(profile.providerId)
                grouped[profile.providerId] = (profile.providerName, [profile])
            } else {
                grouped[profile.providerId]?.items.append(profile)
            }
        }
        return order.compactMap { pid in
            guard let entry = grouped[pid] else { return nil }
            return ModelProfileGroup(providerId: pid, providerName: entry.name, profiles: entry.items)
        }
    }
}

public struct SetBotModelRouteResult: Sendable, Hashable, Codable {
    public var ok: Bool
    public var agentId: String
    public var applied: String
    public var wasBusy: Bool
    public var route: ModelRoute?
    public var revision: String

    public init(
        ok: Bool = true,
        agentId: String,
        applied: String = "immediate",
        wasBusy: Bool = false,
        route: ModelRoute? = nil,
        revision: String = ""
    ) {
        self.ok = ok
        self.agentId = agentId
        self.applied = applied
        self.wasBusy = wasBusy
        self.route = route
        self.revision = revision
    }

    public var isNextTurn: Bool {
        applied == "next_turn" || wasBusy
    }

    public init(json: JSONValue, fallbackAgentId: String = "") {
        self.init(
            ok: json["ok"]?.bool ?? true,
            agentId: json["agentId"]?.text ?? fallbackAgentId,
            applied: json["applied"]?.text ?? ((json["wasBusy"]?.bool ?? false) ? "next_turn" : "immediate"),
            wasBusy: json["wasBusy"]?.bool ?? false,
            route: json["route"].flatMap(ModelRoute.init(json:)),
            revision: json["revision"]?.text ?? ""
        )
    }
}

public struct SetBotVoiceModelRouteResult: Sendable, Hashable, Codable {
    public var ok: Bool
    public var agentId: String
    public var route: ModelRoute?
    public var revision: String

    public init(
        ok: Bool = true,
        agentId: String,
        route: ModelRoute? = nil,
        revision: String = ""
    ) {
        self.ok = ok
        self.agentId = agentId
        self.route = route
        self.revision = revision
    }

    public init(json: JSONValue, fallbackAgentId: String = "") {
        self.init(
            ok: json["ok"]?.bool ?? true,
            agentId: json["agentId"]?.text ?? fallbackAgentId,
            route: json["route"].flatMap { $0 == .null ? nil : ModelRoute(json: $0) },
            revision: json["revision"]?.text ?? ""
        )
    }
}

public struct SetDefaultModelRouteResult: Sendable, Hashable, Codable {
    public var ok: Bool
    public var defaultRoute: ModelRoute?
    public var revision: String

    public init(ok: Bool = true, defaultRoute: ModelRoute? = nil, revision: String = "") {
        self.ok = ok
        self.defaultRoute = defaultRoute
        self.revision = revision
    }

    public init(json: JSONValue) {
        self.init(
            ok: json["ok"]?.bool ?? true,
            defaultRoute: json["defaultRoute"].flatMap(ModelRoute.init(json:)),
            revision: json["revision"]?.text ?? ""
        )
    }
}

// MARK: - Activity Inbox & Voice Call Nudge (Track D2 / D3)

public struct ActivityInboxItem: Sendable, Hashable, Identifiable, Codable {
    public var id: String
    public var userId: String
    public var agentId: String?
    public var kind: String
    public var title: String
    public var body: String
    public var status: String
    public var payload: [String: JSONValue]
    public var readAtMs: Double?
    public var resolvedAtMs: Double?
    public var createdAtMs: Double
    public var updatedAtMs: Double

    public init(
        id: String,
        userId: String = "",
        agentId: String? = nil,
        kind: String = "activity",
        title: String,
        body: String = "",
        status: String = "unread",
        payload: [String: JSONValue] = [:],
        readAtMs: Double? = nil,
        resolvedAtMs: Double? = nil,
        createdAtMs: Double = 0,
        updatedAtMs: Double = 0
    ) {
        self.id = id
        self.userId = userId
        self.agentId = agentId
        self.kind = kind
        self.title = title
        self.body = body
        self.status = status
        self.payload = payload
        self.readAtMs = readAtMs
        self.resolvedAtMs = resolvedAtMs
        self.createdAtMs = createdAtMs
        self.updatedAtMs = updatedAtMs
    }

    public init?(json: JSONValue) {
        guard let id = json["id"]?.text, !id.isEmpty else { return nil }
        let title = json["title"]?.text ?? json["kind"]?.text ?? "Activity"
        let payloadObj = json["payload"]?.object ?? [:]
        self.init(
            id: id,
            userId: json["userId"]?.text ?? json["user_id"]?.text ?? "",
            agentId: json["agentId"]?.text ?? json["agent_id"]?.text,
            kind: json["kind"]?.text ?? "activity",
            title: title,
            body: json["body"]?.string ?? "",
            status: json["status"]?.text ?? "unread",
            payload: payloadObj,
            readAtMs: json["readAtMs"]?.double ?? json["read_at_ms"]?.double,
            resolvedAtMs: json["resolvedAtMs"]?.double ?? json["resolved_at_ms"]?.double,
            createdAtMs: json["createdAtMs"]?.double ?? json["created_at_ms"]?.double ?? 0,
            updatedAtMs: json["updatedAtMs"]?.double ?? json["updated_at_ms"]?.double ?? 0
        )
    }

    public var isUnread: Bool {
        status.lowercased() == "unread"
    }

    public var isResolved: Bool {
        status.lowercased() == "resolved"
    }

    public var automationId: String? {
        payload["automationId"]?.text ?? payload["routineId"]?.text
    }

    public var resolution: String? {
        payload["resolution"]?.text
    }

    public var canRerun: Bool {
        guard let aid = automationId, !aid.isEmpty else { return false }
        return true
    }
}

public struct VoiceCallNudge: Sendable, Hashable, Identifiable, Codable {
    public var id: String
    public var agentId: String
    public var callId: String?
    public var reason: String?
    public var label: String?
    public var createdAtMs: Double

    public init(
        id: String = UUID().uuidString,
        agentId: String,
        callId: String? = nil,
        reason: String? = nil,
        label: String? = nil,
        createdAtMs: Double = Date().timeIntervalSince1970 * 1000
    ) {
        self.id = id
        self.agentId = agentId
        self.callId = callId
        self.reason = reason
        self.label = label
        self.createdAtMs = createdAtMs
    }

    public init?(json: JSONValue) {
        guard let agentId = json["agentId"]?.text, !agentId.isEmpty else { return nil }
        let callId = json["callId"]?.text
        let reason = json["reason"]?.text
        let label = json["label"]?.text
        let id = callId ?? "\(agentId)-\(reason ?? "nudge")"
        self.init(
            id: id,
            agentId: agentId,
            callId: callId,
            reason: reason,
            label: label
        )
    }
}

public struct IncomingVoiceCall: Sendable, Hashable, Identifiable, Codable {
    public var id: String { callId }
    public var callId: String
    public var agentId: String
    public var agentName: String?
    public var agentTitle: String?
    public var avatarColor: String?
    public var avatarShape: String?
    public var avatarStyle: String?
    public var avatarUrl: String?
    public var reason: String?
    public var openingLine: String?
    public var urgent: Bool
    public var createdAtMs: Double
    public var expiresAtMs: Double

    public init(
        callId: String,
        agentId: String,
        agentName: String? = nil,
        agentTitle: String? = nil,
        avatarColor: String? = nil,
        avatarShape: String? = nil,
        avatarStyle: String? = nil,
        avatarUrl: String? = nil,
        reason: String? = nil,
        openingLine: String? = nil,
        urgent: Bool = false,
        createdAtMs: Double = Date().timeIntervalSince1970 * 1000,
        expiresAtMs: Double = (Date().timeIntervalSince1970 + 45) * 1000
    ) {
        self.callId = callId
        self.agentId = agentId
        self.agentName = agentName
        self.agentTitle = agentTitle
        self.avatarColor = avatarColor
        self.avatarShape = avatarShape
        self.avatarStyle = avatarStyle
        self.avatarUrl = avatarUrl
        self.reason = reason
        self.openingLine = openingLine
        self.urgent = urgent
        self.createdAtMs = createdAtMs
        self.expiresAtMs = expiresAtMs
    }

    public init?(json: JSONValue) {
        guard let callId = json["callId"]?.text, !callId.isEmpty,
              let agentId = json["agentId"]?.text, !agentId.isEmpty else { return nil }
        let nowMs = Date().timeIntervalSince1970 * 1000
        self.init(
            callId: callId,
            agentId: agentId,
            agentName: json["agentName"]?.text,
            agentTitle: json["agentTitle"]?.text,
            avatarColor: json["avatarColor"]?.text,
            avatarShape: json["avatarShape"]?.text,
            avatarStyle: json["avatarStyle"]?.text,
            avatarUrl: json["avatarUrl"]?.text,
            reason: json["reason"]?.text,
            openingLine: json["openingLine"]?.text,
            urgent: json["urgent"]?.bool ?? false,
            createdAtMs: json["createdAtMs"]?.double ?? nowMs,
            expiresAtMs: json["expiresAtMs"]?.double ?? (nowMs + 45_000)
        )
    }
}
// MARK: - Encrypted Vault Secrets (/local/secrets*)

public enum VaultSecretScope: String, Sendable, Hashable, Codable, CaseIterable {
    case global
    case agent
}

public struct VaultSecretItem: Sendable, Hashable, Codable, Identifiable {
    public var id: String
    public var name: String
    public var scope: VaultSecretScope
    public var agentId: String?
    public var envVarName: String?
    public var description: String
    public var hasValue: Bool
    public var maskedPreview: String?
    public var createdAtMs: Double
    public var updatedAtMs: Double

    public init(
        id: String,
        name: String,
        scope: VaultSecretScope = .global,
        agentId: String? = nil,
        envVarName: String? = nil,
        description: String = "",
        hasValue: Bool = true,
        maskedPreview: String? = nil,
        createdAtMs: Double = 0,
        updatedAtMs: Double = 0
    ) {
        self.id = id
        self.name = name
        self.scope = scope
        self.agentId = agentId
        self.envVarName = envVarName
        self.description = description
        self.hasValue = hasValue
        self.maskedPreview = maskedPreview
        self.createdAtMs = createdAtMs
        self.updatedAtMs = updatedAtMs
    }

    public init?(json: JSONValue) {
        guard let id = json["id"]?.text, !id.isEmpty,
              let name = json["name"]?.text, !name.isEmpty else { return nil }
        let scope: VaultSecretScope = json["scope"]?.text == "agent" ? .agent : .global
        self.init(
            id: id,
            name: name,
            scope: scope,
            agentId: json["agentId"]?.text,
            envVarName: json["envVarName"]?.text,
            description: json["description"]?.string ?? "",
            hasValue: json["hasValue"]?.bool ?? true,
            maskedPreview: json["maskedPreview"]?.text,
            createdAtMs: json["createdAtMs"]?.double ?? 0,
            updatedAtMs: json["updatedAtMs"]?.double ?? 0
        )
    }
}

public struct VaultSecretRevealResult: Sendable, Hashable {
    public var secret: VaultSecretItem?
    public var value: String

    public init(secret: VaultSecretItem? = nil, value: String) {
        self.secret = secret
        self.value = value
    }
}
