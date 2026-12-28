import Foundation

// MARK: - Host settings (§2.3)

public struct SidebarSection: Sendable, Hashable, Codable, Identifiable {
    public var id: String
    public var name: String
    public var title: String
    public var agentIds: [String]
    public var collapsed: Bool

    public init(id: String, name: String, agentIds: [String], title: String = "", collapsed: Bool = false) {
        self.id = id
        self.name = name
        self.title = title
        self.agentIds = agentIds
        self.collapsed = collapsed
    }

    public var displayTitle: String {
        let raw = title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? name : title
        return Self.normalizeTitle(raw)
    }

    /// Normalizes a section title to single-line trimmed text capped at 32 characters (zero folder-icon metadata).
    public static func normalizeTitle(_ raw: String) -> String {
        var cleanedScalars = String.UnicodeScalarView()
        for scalar in raw.unicodeScalars {
            let v = scalar.value
            if (v <= 0x1F) || (v >= 0x7F && v <= 0x9F) {
                cleanedScalars.append(UnicodeScalar(0x20)!)
            } else {
                cleanedScalars.append(scalar)
            }
        }
        let collapsed = String(cleanedScalars)
            .split(whereSeparator: { $0.isWhitespace })
            .joined(separator: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        if collapsed.count > 32 {
            return String(collapsed.prefix(32)).trimmingCharacters(in: .whitespaces)
        }
        return collapsed
    }

    enum CodingKeys: String, CodingKey {
        case id, name, title, agentIds, collapsed
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decodeIfPresent(String.self, forKey: .id) ?? ""
        name = try c.decodeIfPresent(String.self, forKey: .name) ?? ""
        title = try c.decodeIfPresent(String.self, forKey: .title) ?? ""
        agentIds = try c.decodeIfPresent([String].self, forKey: .agentIds) ?? []
        collapsed = try c.decodeIfPresent(Bool.self, forKey: .collapsed) ?? false
    }
}

public struct HostSettings: Sendable, Hashable {
    public var raw: JSONValue

    public init(raw: JSONValue = .object([:])) { self.raw = raw }

    public var pinnedAgentIds: [String] { raw["pinnedAgentIds"]?.array?.compactMap(\.string) ?? [] }
    public var notificationsEnabled: Bool { raw.value(at: "notifications.isEnabled")?.bool ?? false }
    /// True only when the Host explicitly reports notifications off (a missing key is not "muted").
    public var notificationsMuted: Bool { raw.value(at: "notifications.isEnabled")?.bool == false }
    public var autoReviewEnabled: Bool { raw.value(at: "autoReviewInstructions.isEnabled")?.bool ?? false }
    public var localToolPermission: String { raw["localToolPermission"]?.string ?? "ask" }
    public var localToolPermissionByMachineId: [String: String] {
        guard let obj = raw["localToolPermissionByMachineId"]?.object else { return [:] }
        var out: [String: String] = [:]
        for (k, v) in obj {
            if let s = v.string { out[k] = s }
        }
        return out
    }
    public var highRiskCommandApprovalEnabled: Bool { raw["highRiskCommandApprovalEnabled"]?.bool ?? true }
    public var userTimeZone: String? { raw["userTimeZone"]?.string }
    public var userTimeZoneOverride: Bool { raw["userTimeZoneOverride"]?.bool ?? false }
    public var defaultBotAvatarStyle: BotAvatarStyle { BotAvatarStyle.from(id: raw["defaultBotAvatarStyle"]?.string) }
    public var collapsedSectionIds: [String] { raw["collapsedSectionIds"]?.array?.compactMap(\.string) ?? [] }
    public var hapticFeedbackEnabled: Bool { raw["hapticFeedbackEnabled"]?.bool ?? true }
    public var botColorInChatEnabled: Bool { raw["botColorInChatEnabled"]?.bool ?? false }
    public var streamingReplies: Bool { raw["streamingReplies"]?.bool ?? false }
    public var notificationSound: String { raw["notificationSound"]?.text ?? "ping-1-open-blip" }
    public var playNotificationSound: Bool { raw["playNotificationSound"]?.bool ?? true }
    public var mainAgentId: String? { raw["mainAgentId"]?.text }
    public var sidebarSections: [SidebarSection] {
        raw["sidebarSections"]?.array?.compactMap { s in
            guard let id = s["id"]?.string else { return nil }
            let rawName = s["name"]?.string ?? ""
            let rawTitle = s["title"]?.string ?? ""
            let effectiveName = rawName.isEmpty ? (rawTitle.isEmpty ? id : rawTitle) : rawName
            return SidebarSection(
                id: id,
                name: effectiveName,
                agentIds: s["agentIds"]?.array?.compactMap(\.string) ?? [],
                title: rawTitle,
                collapsed: s["collapsed"]?.bool ?? false
            )
        } ?? []
    }
}

// MARK: - Sign In / Connect (§1.2)

public struct PairRequest: Sendable, Codable, Equatable {
    public var deviceName: String
    public var platform: String = "ios"
    public var clientKind: String = "ios"
    public var clientDeviceId: String
    public var bundleId: String = "dev.rokbot.app"
    public var appVersion: String = "0.1.0"
    public var username: String
    public var password: String

    public init(deviceName: String, clientDeviceId: String, username: String, password: String) {
        self.deviceName = String(deviceName.prefix(80))
        self.clientDeviceId = clientDeviceId
        self.username = username.trimmingCharacters(in: .whitespacesAndNewlines)
        self.password = password
    }
}

public struct PairUser: Sendable, Codable, Hashable {
    public var id: String?
    public var username: String?
    public var displayName: String?
    public var role: String?
}

public struct TailcatClientSummary: Sendable, Codable, Equatable, Hashable {
    public var enabled: Bool
    public var link: String?
    public var state: String?
    public var external: Bool?

    public init(enabled: Bool = false, link: String? = nil, state: String? = nil, external: Bool? = nil) {
        self.enabled = enabled
        self.link = link
        self.state = state
        self.external = external
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.enabled = (try c.decodeIfPresent(Bool.self, forKey: .enabled)) ?? false
        self.link = try c.decodeIfPresent(String.self, forKey: .link)
        self.state = try c.decodeIfPresent(String.self, forKey: .state)
        self.external = try c.decodeIfPresent(Bool.self, forKey: .external)
    }
}

public struct PairResponse: Sendable, Codable, Hashable {
    public var deviceId: String
    public var token: String
    public var gatewayUrl: String
    public var notificationUrl: String?
    public var user: PairUser?
    public var tailcatLink: String?
    public var tailcat: TailcatClientSummary?

    public init(
        deviceId: String,
        token: String,
        gatewayUrl: String = "",
        notificationUrl: String? = nil,
        user: PairUser? = nil,
        tailcatLink: String? = nil,
        tailcat: TailcatClientSummary? = nil
    ) {
        self.deviceId = deviceId
        self.token = token
        self.gatewayUrl = gatewayUrl
        self.notificationUrl = notificationUrl
        self.user = user
        self.tailcatLink = tailcatLink
        self.tailcat = tailcat
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        self.deviceId = try container.decode(String.self, forKey: .deviceId)
        self.token = try container.decode(String.self, forKey: .token)
        self.gatewayUrl = (try container.decodeIfPresent(String.self, forKey: .gatewayUrl)) ?? ""
        self.notificationUrl = try container.decodeIfPresent(String.self, forKey: .notificationUrl)
        self.user = try container.decodeIfPresent(PairUser.self, forKey: .user)
        self.tailcatLink = try container.decodeIfPresent(String.self, forKey: .tailcatLink)
        self.tailcat = try container.decodeIfPresent(TailcatClientSummary.self, forKey: .tailcat)
    }
}

/// What the app persists (non-secret part) about a paired Host.
public struct HostProfile: Sendable, Codable, Hashable {
    public var gatewayUrl: String
    public var deviceId: String
    public var user: PairUser?
    public var pairedAt: Double
    public var tailcatLink: String?
    public var preferTailcat: Bool

    public init(
        gatewayUrl: String,
        deviceId: String,
        user: PairUser?,
        pairedAt: Double = Date().timeIntervalSince1970 * 1000,
        tailcatLink: String? = nil,
        preferTailcat: Bool = true
    ) {
        self.gatewayUrl = gatewayUrl
        self.deviceId = deviceId
        self.user = user
        self.pairedAt = pairedAt
        self.tailcatLink = tailcatLink
        self.preferTailcat = preferTailcat
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.gatewayUrl = try c.decode(String.self, forKey: .gatewayUrl)
        self.deviceId = try c.decode(String.self, forKey: .deviceId)
        self.user = try c.decodeIfPresent(PairUser.self, forKey: .user)
        self.pairedAt = (try c.decodeIfPresent(Double.self, forKey: .pairedAt)) ?? (Date().timeIntervalSince1970 * 1000)
        self.tailcatLink = try c.decodeIfPresent(String.self, forKey: .tailcatLink)
        self.preferTailcat = (try c.decodeIfPresent(Bool.self, forKey: .preferTailcat)) ?? true
    }

    /// `sha256(gatewayUrl + deviceId + ":" + userKey)[:16]` when user identity is present so
    /// multiple accounts on the same Host never share persisted cache keys.
    public var hostId: String {
        let userKey = user?.id ?? user?.username ?? ""
        let raw = userKey.isEmpty ? (gatewayUrl + deviceId) : (gatewayUrl + deviceId + ":" + userKey)
        return Hashing.sha256Hex(raw).prefix(16).description
    }
}

// MARK: - Misc shapes

public struct DeletableMessage: Sendable, Hashable, Identifiable {
    public var id: String
    public var kind: String
    public var role: String
    public var text: String
    public var timestampMs: Double
    public var senderName: String?

    public init?(json: JSONValue) {
        guard let id = json["id"]?.string else { return nil }
        self.id = id
        kind = json["kind"]?.string ?? "message"
        role = json["role"]?.string ?? "assistant"
        text = json["text"]?.string ?? "[消息]"
        timestampMs = json["timestampMs"]?.double ?? 0
        senderName = json["senderName"]?.string
    }
}

public struct ForeverBoxStatus: Sendable, Hashable {
    public var state: String
    public var vncUrl: String?

    public init(json: JSONValue) {
        state = json["state"]?.string ?? "stopped"
        vncUrl = json["vncUrl"]?.text
    }

    public init(state: String, vncUrl: String?) {
        self.state = state
        self.vncUrl = vncUrl
    }
}

public struct SearchCoverage: Sendable, Hashable, Codable {
    public var kind: String
    public var continuation: String?
    public var scannedUntilMs: Double?

    public init(kind: String = "complete", continuation: String? = nil, scannedUntilMs: Double? = nil) {
        self.kind = kind
        self.continuation = continuation
        self.scannedUntilMs = scannedUntilMs
    }

    public init?(json: JSONValue) {
        guard !json.isNull, json.object != nil else { return nil }
        self.kind = json["kind"]?.string ?? "complete"
        self.continuation = json["continuation"]?.text
        self.scannedUntilMs = json["scannedUntilMs"]?.double
    }
}

public struct MatchedBotSummary: Sendable, Hashable, Codable, Identifiable {
    public var id: String { agentId }
    public var agentId: String
    public var name: String
    public var title: String
    public var description: String
    public var avatarUrl: String?
    public var avatarShape: String?
    public var avatarColor: String?
    public var avatarStyle: String?
    public var isGroup: Bool
    public var updatedAtMs: Double

    public init(
        agentId: String,
        name: String = "",
        title: String = "",
        description: String = "",
        avatarUrl: String? = nil,
        avatarShape: String? = nil,
        avatarColor: String? = nil,
        avatarStyle: String? = nil,
        isGroup: Bool = false,
        updatedAtMs: Double = 0
    ) {
        self.agentId = agentId
        self.name = name
        self.title = title
        self.description = description
        self.avatarUrl = avatarUrl
        self.avatarShape = avatarShape
        self.avatarColor = avatarColor
        self.avatarStyle = avatarStyle
        self.isGroup = isGroup
        self.updatedAtMs = updatedAtMs
    }

    public init?(json: JSONValue) {
        guard let aid = json["agentId"]?.text ?? json["id"]?.text, !aid.isEmpty else { return nil }
        self.init(
            agentId: aid,
            name: json["name"]?.string ?? aid,
            title: json["title"]?.string ?? "",
            description: json["description"]?.string ?? "",
            avatarUrl: json["avatarUrl"]?.text,
            avatarShape: json["avatarShape"]?.text,
            avatarColor: json["avatarColor"]?.text,
            avatarStyle: json["avatarStyle"]?.text,
            isGroup: json["isGroup"]?.bool ?? false,
            updatedAtMs: json["updatedAtMs"]?.double ?? 0
        )
    }

    enum CodingKeys: String, CodingKey {
        case agentId, id, name, title, description, avatarUrl, avatarShape, avatarColor, avatarStyle, isGroup, updatedAtMs
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        agentId = try c.decodeIfPresent(String.self, forKey: .agentId) ?? (try c.decodeIfPresent(String.self, forKey: .id)) ?? ""
        name = try c.decodeIfPresent(String.self, forKey: .name) ?? ""
        title = try c.decodeIfPresent(String.self, forKey: .title) ?? ""
        description = try c.decodeIfPresent(String.self, forKey: .description) ?? ""
        avatarUrl = try c.decodeIfPresent(String.self, forKey: .avatarUrl)
        avatarShape = try c.decodeIfPresent(String.self, forKey: .avatarShape)
        avatarColor = try c.decodeIfPresent(String.self, forKey: .avatarColor)
        avatarStyle = try c.decodeIfPresent(String.self, forKey: .avatarStyle)
        isGroup = try c.decodeIfPresent(Bool.self, forKey: .isGroup) ?? false
        updatedAtMs = try c.decodeIfPresent(Double.self, forKey: .updatedAtMs) ?? 0
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(agentId, forKey: .agentId)
        try c.encode(name, forKey: .name)
        try c.encode(title, forKey: .title)
        try c.encode(description, forKey: .description)
        try c.encodeIfPresent(avatarUrl, forKey: .avatarUrl)
        try c.encodeIfPresent(avatarShape, forKey: .avatarShape)
        try c.encodeIfPresent(avatarColor, forKey: .avatarColor)
        try c.encodeIfPresent(avatarStyle, forKey: .avatarStyle)
        try c.encode(isGroup, forKey: .isGroup)
        try c.encode(updatedAtMs, forKey: .updatedAtMs)
    }
}

public struct SearchHit: Sendable, Hashable, Identifiable, Codable {
    public var agentId: String
    public var entryId: String?
    public var snippet: String
    public var timestampMs: Double
    public var timestamp: Double
    public var role: String?
    public var seq: Double?
    public var agentName: String?
    public var kind: String?
    public var matchStart: Int?
    public var matchEnd: Int?

    public var effectiveTimestampMs: Double {
        timestampMs > 0 ? timestampMs : timestamp
    }

    public var id: String {
        agentId + ":" + (entryId ?? seq.map { String(Int($0)) } ?? String(snippet.hashValue))
    }

    public init(
        agentId: String,
        entryId: String? = nil,
        snippet: String = "",
        timestampMs: Double = 0,
        timestamp: Double = 0,
        role: String? = nil,
        seq: Double? = nil,
        agentName: String? = nil,
        kind: String? = nil,
        matchStart: Int? = nil,
        matchEnd: Int? = nil
    ) {
        self.agentId = agentId
        self.entryId = entryId
        self.snippet = snippet
        self.timestampMs = timestampMs > 0 ? timestampMs : timestamp
        self.timestamp = timestamp > 0 ? timestamp : timestampMs
        self.role = role
        self.seq = seq
        self.agentName = agentName
        self.kind = kind
        self.matchStart = matchStart
        self.matchEnd = matchEnd
    }

    public init?(json: JSONValue, fallbackAgentId: String? = nil) {
        let aid = json["agentId"]?.text ?? fallbackAgentId ?? ""
        if aid.isEmpty && json["entryId"]?.text == nil && json["snippet"]?.string == nil { return nil }
        let tsMs = json["timestampMs"]?.double ?? 0
        let ts = json["timestamp"]?.double ?? 0
        self.init(
            agentId: aid,
            entryId: json["entryId"]?.text,
            snippet: json["snippet"]?.string ?? "",
            timestampMs: tsMs,
            timestamp: ts,
            role: json["role"]?.text,
            seq: json["seq"]?.double,
            agentName: json["agentName"]?.text,
            kind: json["kind"]?.text,
            matchStart: json["matchStart"]?.int,
            matchEnd: json["matchEnd"]?.int
        )
    }

    enum CodingKeys: String, CodingKey {
        case agentId, entryId, snippet, timestampMs, timestamp, role, seq, agentName, kind, matchStart, matchEnd
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let tsMs = try c.decodeIfPresent(Double.self, forKey: .timestampMs) ?? 0
        let ts = try c.decodeIfPresent(Double.self, forKey: .timestamp) ?? 0
        self.init(
            agentId: try c.decodeIfPresent(String.self, forKey: .agentId) ?? "",
            entryId: try c.decodeIfPresent(String.self, forKey: .entryId),
            snippet: try c.decodeIfPresent(String.self, forKey: .snippet) ?? "",
            timestampMs: tsMs,
            timestamp: ts,
            role: try c.decodeIfPresent(String.self, forKey: .role),
            seq: try c.decodeIfPresent(Double.self, forKey: .seq),
            agentName: try c.decodeIfPresent(String.self, forKey: .agentName),
            kind: try c.decodeIfPresent(String.self, forKey: .kind),
            matchStart: try c.decodeIfPresent(Int.self, forKey: .matchStart),
            matchEnd: try c.decodeIfPresent(Int.self, forKey: .matchEnd)
        )
    }
}

public typealias SearchAgentHit = SearchHit

public struct SearchAgentsResponse: Sendable, Hashable, Codable {
    public var items: [SearchAgentHit]
    public var matches: [SearchAgentHit]
    public var bots: [MatchedBotSummary]
    public var coverage: SearchCoverage?
    public var continuation: String?
    public var nextCursor: String?

    public var resolvedMatches: [SearchAgentHit] {
        matches.isEmpty ? items : matches
    }

    public var effectiveContinuation: String? {
        coverage?.continuation ?? continuation ?? nextCursor
    }

    public init(
        items: [SearchAgentHit] = [],
        matches: [SearchAgentHit] = [],
        bots: [MatchedBotSummary] = [],
        coverage: SearchCoverage? = nil,
        continuation: String? = nil,
        nextCursor: String? = nil
    ) {
        self.items = items
        self.matches = matches
        self.bots = bots
        self.coverage = coverage
        self.continuation = continuation
        self.nextCursor = nextCursor
    }

    public func normalized() -> SearchAgentsResponse {
        let merged = matches.isEmpty ? items : matches
        return SearchAgentsResponse(
            items: merged,
            matches: merged,
            bots: bots,
            coverage: coverage,
            continuation: continuation,
            nextCursor: nextCursor
        )
    }

    public init(json: JSONValue) {
        let parsedItems = (json["items"]?.array ?? []).compactMap { SearchAgentHit(json: $0) }
        let parsedMatches = (json["matches"]?.array ?? []).compactMap { SearchAgentHit(json: $0) }
        let parsedBots = (json["bots"]?.array ?? []).compactMap { MatchedBotSummary(json: $0) }
        let merged = parsedMatches.isEmpty ? parsedItems : parsedMatches
        self.init(
            items: merged,
            matches: merged,
            bots: parsedBots,
            coverage: json["coverage"].flatMap(SearchCoverage.init(json:)),
            continuation: json["continuation"]?.text,
            nextCursor: json["nextCursor"]?.text
        )
    }

    enum CodingKeys: String, CodingKey {
        case items, matches, bots, coverage, continuation, nextCursor
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let i = try c.decodeIfPresent([SearchAgentHit].self, forKey: .items) ?? []
        let m = try c.decodeIfPresent([SearchAgentHit].self, forKey: .matches) ?? []
        let b = try c.decodeIfPresent([MatchedBotSummary].self, forKey: .bots) ?? []
        let cov = try c.decodeIfPresent(SearchCoverage.self, forKey: .coverage)
        let cont = try c.decodeIfPresent(String.self, forKey: .continuation)
        let cursor = try c.decodeIfPresent(String.self, forKey: .nextCursor)
        let merged = m.isEmpty ? i : m
        self.init(items: merged, matches: merged, bots: b, coverage: cov, continuation: cont, nextCursor: cursor)
    }
}

public struct SearchMediaHit: Sendable, Hashable, Codable, Identifiable {
    public var agentId: String
    public var entryId: String
    public var path: String
    public var fileName: String
    public var mimeType: String
    public var kind: String
    public var timestampMs: Double
    public var timestamp: Double
    public var agentName: String?

    public var effectiveTimestampMs: Double {
        timestampMs > 0 ? timestampMs : timestamp
    }

    public var id: String {
        "\(agentId):\(entryId):\(path.isEmpty ? fileName : path)"
    }

    public init(
        agentId: String = "",
        entryId: String = "",
        path: String = "",
        fileName: String = "",
        mimeType: String = "",
        kind: String = "",
        timestampMs: Double = 0,
        timestamp: Double = 0,
        agentName: String? = nil
    ) {
        self.agentId = agentId
        self.entryId = entryId
        self.path = path
        self.fileName = fileName
        self.mimeType = mimeType
        self.kind = kind
        self.timestampMs = timestampMs > 0 ? timestampMs : timestamp
        self.timestamp = timestamp > 0 ? timestamp : timestampMs
        self.agentName = agentName
    }

    public init?(json: JSONValue) {
        guard json.object != nil else { return nil }
        let tsMs = json["timestampMs"]?.double ?? 0
        let ts = json["timestamp"]?.double ?? 0
        self.init(
            agentId: json["agentId"]?.string ?? "",
            entryId: json["entryId"]?.string ?? "",
            path: json["path"]?.string ?? "",
            fileName: json["fileName"]?.string ?? json["file_name"]?.string ?? "",
            mimeType: json["mimeType"]?.string ?? json["mime_type"]?.string ?? "",
            kind: json["kind"]?.string ?? "",
            timestampMs: tsMs,
            timestamp: ts,
            agentName: json["agentName"]?.text
        )
    }

    enum CodingKeys: String, CodingKey {
        case agentId, entryId, path, fileName, mimeType, kind, timestampMs, timestamp, agentName
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let tsMs = try c.decodeIfPresent(Double.self, forKey: .timestampMs) ?? 0
        let ts = try c.decodeIfPresent(Double.self, forKey: .timestamp) ?? 0
        self.init(
            agentId: try c.decodeIfPresent(String.self, forKey: .agentId) ?? "",
            entryId: try c.decodeIfPresent(String.self, forKey: .entryId) ?? "",
            path: try c.decodeIfPresent(String.self, forKey: .path) ?? "",
            fileName: try c.decodeIfPresent(String.self, forKey: .fileName) ?? "",
            mimeType: try c.decodeIfPresent(String.self, forKey: .mimeType) ?? "",
            kind: try c.decodeIfPresent(String.self, forKey: .kind) ?? "",
            timestampMs: tsMs,
            timestamp: ts,
            agentName: try c.decodeIfPresent(String.self, forKey: .agentName)
        )
    }
}

public struct SearchMediaResponse: Sendable, Hashable, Codable {
    public var items: [SearchMediaHit]
    public var matches: [SearchMediaHit]
    public var nextCursor: String?
    public var continuation: String?
    public var coverage: SearchCoverage?

    public var resolvedMatches: [SearchMediaHit] {
        matches.isEmpty ? items : matches
    }

    public var effectiveContinuation: String? {
        coverage?.continuation ?? continuation ?? nextCursor
    }

    public init(
        items: [SearchMediaHit] = [],
        matches: [SearchMediaHit] = [],
        nextCursor: String? = nil,
        continuation: String? = nil,
        coverage: SearchCoverage? = nil
    ) {
        self.items = items
        self.matches = matches
        self.nextCursor = nextCursor
        self.continuation = continuation
        self.coverage = coverage
    }

    public func normalized() -> SearchMediaResponse {
        let merged = matches.isEmpty ? items : matches
        return SearchMediaResponse(items: merged, matches: merged, nextCursor: nextCursor, continuation: continuation, coverage: coverage)
    }

    public init(json: JSONValue) {
        let i = (json["items"]?.array ?? []).compactMap(SearchMediaHit.init(json:))
        let m = (json["matches"]?.array ?? []).compactMap(SearchMediaHit.init(json:))
        let merged = m.isEmpty ? i : m
        self.init(
            items: merged,
            matches: merged,
            nextCursor: json["nextCursor"]?.text,
            continuation: json["continuation"]?.text,
            coverage: json["coverage"].flatMap(SearchCoverage.init(json:))
        )
    }

    enum CodingKeys: String, CodingKey {
        case items, matches, nextCursor, continuation, coverage
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let i = try c.decodeIfPresent([SearchMediaHit].self, forKey: .items) ?? []
        let m = try c.decodeIfPresent([SearchMediaHit].self, forKey: .matches) ?? []
        let merged = m.isEmpty ? i : m
        self.init(
            items: merged,
            matches: merged,
            nextCursor: try c.decodeIfPresent(String.self, forKey: .nextCursor),
            continuation: try c.decodeIfPresent(String.self, forKey: .continuation),
            coverage: try c.decodeIfPresent(SearchCoverage.self, forKey: .coverage)
        )
    }
}

public struct SearchConversationHit: Sendable, Hashable, Codable, Identifiable {
    public var id: String { entryId.isEmpty ? "\(seq ?? 0):\(snippet.hashValue)" : entryId }
    public var entryId: String
    public var snippet: String
    public var timestampMs: Double
    public var timestamp: Double
    public var role: String?
    public var seq: Double?
    public var agentName: String?
    public var matchStart: Int?
    public var matchEnd: Int?

    public var effectiveTimestampMs: Double {
        timestampMs > 0 ? timestampMs : timestamp
    }

    public init(
        entryId: String = "",
        snippet: String = "",
        timestampMs: Double = 0,
        timestamp: Double = 0,
        role: String? = nil,
        seq: Double? = nil,
        agentName: String? = nil,
        matchStart: Int? = nil,
        matchEnd: Int? = nil
    ) {
        self.entryId = entryId
        self.snippet = snippet
        self.timestampMs = timestampMs > 0 ? timestampMs : timestamp
        self.timestamp = timestamp > 0 ? timestamp : timestampMs
        self.role = role
        self.seq = seq
        self.agentName = agentName
        self.matchStart = matchStart
        self.matchEnd = matchEnd
    }

    public init?(json: JSONValue) {
        guard json.object != nil else { return nil }
        let tsMs = json["timestampMs"]?.double ?? 0
        let ts = json["timestamp"]?.double ?? 0
        self.init(
            entryId: json["entryId"]?.string ?? "",
            snippet: json["snippet"]?.string ?? "",
            timestampMs: tsMs,
            timestamp: ts,
            role: json["role"]?.text,
            seq: json["seq"]?.double,
            agentName: json["agentName"]?.text,
            matchStart: json["matchStart"]?.int,
            matchEnd: json["matchEnd"]?.int
        )
    }

    enum CodingKeys: String, CodingKey {
        case entryId, snippet, timestampMs, timestamp, role, seq, agentName, matchStart, matchEnd
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let tsMs = try c.decodeIfPresent(Double.self, forKey: .timestampMs) ?? 0
        let ts = try c.decodeIfPresent(Double.self, forKey: .timestamp) ?? 0
        self.init(
            entryId: try c.decodeIfPresent(String.self, forKey: .entryId) ?? "",
            snippet: try c.decodeIfPresent(String.self, forKey: .snippet) ?? "",
            timestampMs: tsMs,
            timestamp: ts,
            role: try c.decodeIfPresent(String.self, forKey: .role),
            seq: try c.decodeIfPresent(Double.self, forKey: .seq),
            agentName: try c.decodeIfPresent(String.self, forKey: .agentName),
            matchStart: try c.decodeIfPresent(Int.self, forKey: .matchStart),
            matchEnd: try c.decodeIfPresent(Int.self, forKey: .matchEnd)
        )
    }
}

public struct SearchConversationResponse: Sendable, Hashable, Codable {
    public var items: [SearchConversationHit]
    public var matches: [SearchConversationHit]
    public var isComplete: Bool
    public var nextBeforeSeq: Double?
    public var continuation: String?
    public var coverage: SearchCoverage?

    public var resolvedMatches: [SearchConversationHit] {
        matches.isEmpty ? items : matches
    }

    public var effectiveContinuation: String? {
        coverage?.continuation ?? continuation
    }

    public init(
        items: [SearchConversationHit] = [],
        matches: [SearchConversationHit] = [],
        isComplete: Bool = true,
        nextBeforeSeq: Double? = nil,
        continuation: String? = nil,
        coverage: SearchCoverage? = nil
    ) {
        self.items = items
        self.matches = matches
        self.isComplete = isComplete
        self.nextBeforeSeq = nextBeforeSeq
        self.continuation = continuation
        self.coverage = coverage
    }

    public func normalized() -> SearchConversationResponse {
        let merged = matches.isEmpty ? items : matches
        return SearchConversationResponse(
            items: merged,
            matches: merged,
            isComplete: isComplete,
            nextBeforeSeq: nextBeforeSeq,
            continuation: continuation,
            coverage: coverage
        )
    }

    public init(json: JSONValue) {
        let i = (json["items"]?.array ?? []).compactMap(SearchConversationHit.init(json:))
        let m = (json["matches"]?.array ?? []).compactMap(SearchConversationHit.init(json:))
        let merged = m.isEmpty ? i : m
        self.init(
            items: merged,
            matches: merged,
            isComplete: json["isComplete"]?.bool ?? true,
            nextBeforeSeq: json["nextBeforeSeq"]?.double,
            continuation: json["continuation"]?.text,
            coverage: json["coverage"].flatMap(SearchCoverage.init(json:))
        )
    }

    enum CodingKeys: String, CodingKey {
        case items, matches, isComplete, nextBeforeSeq, continuation, coverage
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let i = try c.decodeIfPresent([SearchConversationHit].self, forKey: .items) ?? []
        let m = try c.decodeIfPresent([SearchConversationHit].self, forKey: .matches) ?? []
        let merged = m.isEmpty ? i : m
        self.init(
            items: merged,
            matches: merged,
            isComplete: try c.decodeIfPresent(Bool.self, forKey: .isComplete) ?? true,
            nextBeforeSeq: try c.decodeIfPresent(Double.self, forKey: .nextBeforeSeq),
            continuation: try c.decodeIfPresent(String.self, forKey: .continuation),
            coverage: try c.decodeIfPresent(SearchCoverage.self, forKey: .coverage)
        )
    }
}

public struct HostNotification: Sendable, Hashable, Identifiable {
    public var id: String
    public var type: String
    public var agentId: String?
    public var title: String
    public var body: String
    public var createdAt: String?
    public var deepLink: String?
    public var read: Bool?

    public var createdAtMs: Double? {
        guard let raw = createdAt?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else { return nil }
        if let numeric = Double(raw) {
            return numeric > 1_000_000_000_000 ? numeric : numeric * 1000
        }
        return FlexibleTimestamp.parseEpochMsShared(from: raw)
    }

    public init(
        id: String,
        type: String = "reply",
        agentId: String? = nil,
        title: String = "",
        body: String = "",
        createdAt: String? = nil,
        deepLink: String? = nil,
        read: Bool? = nil
    ) {
        self.id = id
        self.type = type
        self.agentId = agentId
        self.title = title
        self.body = body
        self.createdAt = createdAt
        self.deepLink = deepLink
        self.read = read
    }

    public init?(json: JSONValue) {
        guard let id = json["id"]?.string else { return nil }
        self.id = id
        type = json["type"]?.string ?? "reply"
        agentId = json["agentId"]?.string
        title = json["title"]?.string ?? ""
        body = json["body"]?.string ?? ""
        createdAt = json["createdAt"]?.string ?? json["createdAtIso"]?.string
        deepLink = json["deepLink"]?.text
        read = json["read"]?.bool
    }
}

public struct WeatherForecastItem: Sendable, Hashable, Identifiable {
    public var id: String { "\(day)-\(condition)-\(high ?? "")-\(low ?? "")" }
    public var day: String
    public var condition: String
    public var high: String?
    public var low: String?

    public init(day: String, condition: String, high: String? = nil, low: String? = nil) {
        self.day = day
        self.condition = condition
        self.high = high
        self.low = low
    }
}

public struct WeatherCardData: Sendable, Equatable {
    public var location: String
    public var condition: String
    public var currentTemp: String
    public var highTemp: String?
    public var lowTemp: String?
    public var unit: String
    public var humidity: String?
    public var wind: String?
    public var forecast: [WeatherForecastItem]

    public init(
        location: String,
        condition: String,
        currentTemp: String,
        highTemp: String? = nil,
        lowTemp: String? = nil,
        unit: String = "°C",
        humidity: String? = nil,
        wind: String? = nil,
        forecast: [WeatherForecastItem] = []
    ) {
        self.location = location
        self.condition = condition
        self.currentTemp = currentTemp
        self.highTemp = highTemp
        self.lowTemp = lowTemp
        self.unit = unit
        self.humidity = humidity
        self.wind = wind
        self.forecast = forecast
    }

    private static func formatNumOrText(_ v: JSONValue?) -> String? {
        guard let v else { return nil }
        if let s = v.string?.trimmingCharacters(in: .whitespacesAndNewlines), !s.isEmpty { return s }
        if let n = v.double {
            return abs(n.rounded() - n) < 0.05 ? "\(Int(n.rounded()))" : String(format: "%.1f", n)
        }
        return nil
    }

    public static func fromJSON(_ json: JSONValue) -> WeatherCardData? {
        let candidate = json["weather"] ?? json["data"] ?? json
        guard let obj = candidate.object else { return nil }
        let cardType = (obj["card"]?.text ?? obj["type"]?.text ?? "").lowercased()
        let hasWeatherMarker = cardType == "weather"
            || json["weather"] != nil
            || (obj["location"] != nil && (obj["temperature"] != nil || obj["current"] != nil || obj["temp"] != nil || obj["condition"] != nil))
        guard hasWeatherMarker else { return nil }

        let tempNode = obj["temperature"]?.object != nil ? obj["temperature"]! : candidate
        let rawUnit = (tempNode["unit"]?.text ?? obj["unit"]?.text ?? "C").trimmingCharacters(in: .whitespacesAndNewlines)
        let normalizedUnit: String = {
            let u = rawUnit.uppercased()
            if u == "C" || u == "°C" || u == "CELSIUS" { return "°C" }
            if u == "F" || u == "°F" || u == "FAHRENHEIT" { return "°F" }
            return rawUnit.isEmpty ? "°C" : rawUnit
        }()

        let current = formatNumOrText(tempNode["current"])
            ?? formatNumOrText(obj["currentTemp"])
            ?? formatNumOrText(obj["temp"])
            ?? formatNumOrText(obj["temperature"])
            ?? ""
        let high = formatNumOrText(tempNode["high"]) ?? formatNumOrText(obj["highTemp"]) ?? formatNumOrText(obj["high"])
        let low = formatNumOrText(tempNode["low"]) ?? formatNumOrText(obj["lowTemp"]) ?? formatNumOrText(obj["low"])
        let location = obj["location"]?.text ?? obj["city"]?.text ?? ""
        let condition = obj["condition"]?.text ?? obj["summary"]?.text ?? ""
        guard !location.isEmpty || !current.isEmpty else { return nil }

        let humidity = formatNumOrText(obj["humidity"]).map { $0.contains("%") ? $0 : "\($0)%" }
        let wind = obj["wind"]?.text ?? obj["windSpeed"]?.text
        let forecast: [WeatherForecastItem] = (obj["forecast"]?.array ?? []).compactMap { item in
            let day = item["day"]?.text ?? item["date"]?.text ?? ""
            guard !day.isEmpty else { return nil }
            let cond = item["condition"]?.text ?? ""
            let fHigh = formatNumOrText(item["high"]) ?? formatNumOrText(item["temperature"]?["high"])
            let fLow = formatNumOrText(item["low"]) ?? formatNumOrText(item["temperature"]?["low"])
            return WeatherForecastItem(day: day, condition: cond, high: fHigh, low: fLow)
        }
        return WeatherCardData(
            location: location,
            condition: condition,
            currentTemp: current,
            highTemp: high,
            lowTemp: low,
            unit: normalizedUnit,
            humidity: humidity,
            wind: wind,
            forecast: forecast
        )
    }

    public static func extract(from text: String, raw: JSONValue) -> WeatherCardData? {
        if let direct = fromJSON(raw) { return direct }
        if let msg = raw["message"], let nested = fromJSON(msg) { return nested }
        if let card = raw["card"], let nested = fromJSON(card) { return nested }
        if let trimmed = Optional(text.trimmingCharacters(in: .whitespacesAndNewlines)),
           trimmed.hasPrefix("{"), trimmed.hasSuffix("}"),
           let data = trimmed.data(using: .utf8),
           let parsed = RichCardAliasHelper.decodeJSONValue(data),
           let decoded = fromJSON(parsed) {
            return decoded
        }
        return nil
    }
}

