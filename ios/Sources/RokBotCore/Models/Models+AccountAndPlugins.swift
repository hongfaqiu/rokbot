import Foundation

// MARK: - Account, Devices, Messages, Link Previews, Suggestions & Notifications DTOs (Round 7)

public struct ProfileResponse: Sendable, Hashable, Codable {
    public var displayName: String
    public var avatarDataUrl: String?
    public var updatedAtMs: Double
    public var id: String?
    public var username: String?
    public var role: String?
    public var hostName: String?
    public var updatedAt: String?

    public init(
        displayName: String = "",
        avatarDataUrl: String? = nil,
        updatedAtMs: Double = 0,
        id: String? = nil,
        username: String? = nil,
        role: String? = nil,
        hostName: String? = nil,
        updatedAt: String? = nil
    ) {
        self.displayName = displayName
        self.avatarDataUrl = avatarDataUrl
        self.updatedAtMs = updatedAtMs
        self.id = id
        self.username = username
        self.role = role
        self.hostName = hostName
        self.updatedAt = updatedAt
    }

    public init(json: JSONValue) {
        let target = json["profile"] ?? json
        self.init(
            displayName: target["displayName"]?.string ?? "",
            avatarDataUrl: target["avatarDataUrl"]?.text,
            updatedAtMs: target["updatedAtMs"]?.double ?? 0,
            id: target["id"]?.text,
            username: target["username"]?.text,
            role: target["role"]?.text,
            hostName: target["hostName"]?.text,
            updatedAt: target["updatedAt"]?.text
        )
    }
}

public struct ChangePasswordResponse: Sendable, Hashable, Codable {
    public var ok: Bool
    public var revokedDevicesCount: Int

    public init(ok: Bool = true, revokedDevicesCount: Int = 0) {
        self.ok = ok
        self.revokedDevicesCount = revokedDevicesCount
    }

    public init(json: JSONValue) {
        self.init(
            ok: json["ok"]?.bool ?? true,
            revokedDevicesCount: json["revokedDevicesCount"]?.int ?? 0
        )
    }
}

public struct DeviceInfo: Sendable, Hashable, Codable, Identifiable {
    public var id: String
    public var name: String
    public var platform: String
    public var lastSeenAt: Double
    public var lastSeenAtMs: Double
    public var createdAt: Double
    public var createdAtMs: Double
    public var isCurrent: Bool

    public var effectiveLastSeenMs: Double {
        lastSeenAtMs > 0 ? lastSeenAtMs : lastSeenAt
    }

    public init(
        id: String = "",
        name: String = "",
        platform: String = "",
        lastSeenAt: Double = 0,
        lastSeenAtMs: Double = 0,
        createdAt: Double = 0,
        createdAtMs: Double = 0,
        isCurrent: Bool = false
    ) {
        self.id = id
        self.name = name
        self.platform = platform
        self.lastSeenAt = lastSeenAt
        self.lastSeenAtMs = lastSeenAtMs
        self.createdAt = createdAt
        self.createdAtMs = createdAtMs
        self.isCurrent = isCurrent
    }

    public init?(json: JSONValue) {
        guard let id = json["id"]?.text, !id.isEmpty else { return nil }
        self.init(
            id: id,
            name: json["name"]?.text ?? json["deviceName"]?.text ?? id,
            platform: json["platform"]?.text ?? "",
            lastSeenAt: json["lastSeenAt"]?.double ?? 0,
            lastSeenAtMs: json["lastSeenAtMs"]?.double ?? 0,
            createdAt: json["createdAt"]?.double ?? 0,
            createdAtMs: json["createdAtMs"]?.double ?? 0,
            isCurrent: json["isCurrent"]?.bool ?? false
        )
    }
}

public struct EditMessageResponse: Sendable, Hashable {
    public var ok: Bool
    public var agentId: String
    public var entry: TranscriptEntry?
    public var rerun: Bool
    public var branchedIds: [String]

    public init(ok: Bool = true, agentId: String = "", entry: TranscriptEntry? = nil, rerun: Bool = true, branchedIds: [String] = []) {
        self.ok = ok
        self.agentId = agentId
        self.entry = entry
        self.rerun = rerun
        self.branchedIds = branchedIds
    }

    public init(json: JSONValue) {
        self.init(
            ok: json["ok"]?.bool ?? true,
            agentId: json["agentId"]?.string ?? "",
            entry: json["entry"].flatMap { TranscriptNormaliser.normalise($0) },
            rerun: json["rerun"]?.bool ?? true,
            branchedIds: json["branchedIds"]?.array?.compactMap(\.string) ?? []
        )
    }
}

public struct RegenerateMessageResponse: Sendable, Hashable, Codable {
    public var ok: Bool
    public var accepted: Bool
    public var agentId: String
    public var branchedIds: [String]

    public init(ok: Bool = true, accepted: Bool = true, agentId: String = "", branchedIds: [String] = []) {
        self.ok = ok
        self.accepted = accepted
        self.agentId = agentId
        self.branchedIds = branchedIds
    }

    public init(json: JSONValue) {
        self.init(
            ok: json["ok"]?.bool ?? true,
            accepted: json["accepted"]?.bool ?? true,
            agentId: json["agentId"]?.string ?? "",
            branchedIds: json["branchedIds"]?.array?.compactMap(\.string) ?? []
        )
    }
}

public struct BranchConversationResponse: Sendable, Hashable {
    public var ok: Bool
    public var agent: AgentSummary?
    public var transcript: [TranscriptEntry]

    public init(ok: Bool = true, agent: AgentSummary? = nil, transcript: [TranscriptEntry] = []) {
        self.ok = ok
        self.agent = agent
        self.transcript = transcript
    }

    public init(json: JSONValue) {
        self.init(
            ok: json["ok"]?.bool ?? true,
            agent: json["agent"].flatMap(AgentSummary.init(json:)),
            transcript: (json["transcript"]?.array ?? []).compactMap { TranscriptNormaliser.normalise($0) }
        )
    }
}

public struct LinkPreviewData: Sendable, Hashable, Codable {
    public var url: String
    public var canonicalUrl: String
    public var title: String
    public var description: String
    public var siteName: String
    public var hostname: String
    public var imageDataUrl: String?
    public var faviconDataUrl: String?
    public var fetchedAt: Double

    public init(
        url: String = "",
        canonicalUrl: String = "",
        title: String = "",
        description: String = "",
        siteName: String = "",
        hostname: String = "",
        imageDataUrl: String? = nil,
        faviconDataUrl: String? = nil,
        fetchedAt: Double = 0
    ) {
        self.url = url
        self.canonicalUrl = canonicalUrl
        self.title = title
        self.description = description
        self.siteName = siteName
        self.hostname = hostname
        self.imageDataUrl = imageDataUrl
        self.faviconDataUrl = faviconDataUrl
        self.fetchedAt = fetchedAt
    }

    public init?(json: JSONValue) {
        guard json.object != nil else { return nil }
        self.init(
            url: json["url"]?.string ?? "",
            canonicalUrl: json["canonicalUrl"]?.string ?? "",
            title: json["title"]?.string ?? "",
            description: json["description"]?.string ?? "",
            siteName: json["siteName"]?.string ?? "",
            hostname: json["hostname"]?.string ?? "",
            imageDataUrl: json["imageDataUrl"]?.text ?? json["imageUrl"]?.text ?? json["image"]?.text ?? json["ogImage"]?.text,
            faviconDataUrl: json["faviconDataUrl"]?.text ?? json["faviconUrl"]?.text ?? json["favicon"]?.text ?? json["icon"]?.text,
            fetchedAt: json["fetchedAt"]?.double ?? 0
        )
    }
}

public struct LinkPreviewResponse: Sendable, Hashable, Codable {
    public var ok: Bool
    public var cached: Bool
    public var preview: LinkPreviewData?

    public init(ok: Bool = true, cached: Bool = false, preview: LinkPreviewData? = nil) {
        self.ok = ok
        self.cached = cached
        self.preview = preview
    }

    public init(json: JSONValue) {
        self.init(
            ok: json["ok"]?.bool ?? true,
            cached: json["cached"]?.bool ?? false,
            preview: json["preview"].flatMap(LinkPreviewData.init(json:))
        )
    }
}

public struct QuickPhrase: Sendable, Hashable, Codable, Identifiable {
    public var id: String
    public var text: String

    public init(id: String, text: String) {
        self.id = id
        self.text = text
    }

    public init?(json: JSONValue) {
        guard let id = json["id"]?.text, !id.isEmpty else { return nil }
        self.init(id: id, text: json["text"]?.string ?? "")
    }
}

/// Accepts BOTH ISO-8601 strings (e.g. `"2026-12-13T09:20:24.071Z"`) AND numeric epoch values (`1734076000000`)
/// during JSON decoding without ever failing.
public struct FlexibleTimestamp: Sendable, Hashable, Codable {
    public var rawString: String
    public var epochMs: Double?

    public init(rawString: String, epochMs: Double? = nil) {
        self.rawString = rawString
        if let epochMs {
            self.epochMs = epochMs
        } else {
            self.epochMs = Self.parseEpochMs(from: rawString)
        }
    }

    public init(epochMs: Double) {
        if epochMs.rounded() == epochMs {
            self.rawString = String(Int64(epochMs))
        } else {
            self.rawString = String(epochMs)
        }
        self.epochMs = epochMs
    }

    public init?(json: JSONValue?) {
        guard let json, !json.isNull else { return nil }
        if let str = json.string, !str.isEmpty {
            self.init(rawString: str)
        } else if let num = json.double {
            self.init(epochMs: num)
        } else {
            return nil
        }
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if let str = try? c.decode(String.self) {
            self.init(rawString: str)
        } else if let intVal = try? c.decode(Int64.self) {
            self.init(rawString: String(intVal), epochMs: Double(intVal))
        } else if let dblVal = try? c.decode(Double.self) {
            self.init(epochMs: dblVal)
        } else {
            throw DecodingError.typeMismatch(
                FlexibleTimestamp.self,
                DecodingError.Context(codingPath: decoder.codingPath, debugDescription: "Expected String or numeric epoch timestamp")
            )
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        try c.encode(rawString)
    }

    private nonisolated(unsafe) static let isoFracFormatter: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()
    private nonisolated(unsafe) static let isoPlainFormatter: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime]
        return f
    }()
    private static let isoLock = NSLock()

    static func parseEpochMsShared(from raw: String) -> Double? {
        isoLock.lock()
        defer { isoLock.unlock() }
        if let date = isoFracFormatter.date(from: raw) {
            return date.timeIntervalSince1970 * 1000.0
        }
        if let date = isoPlainFormatter.date(from: raw) {
            return date.timeIntervalSince1970 * 1000.0
        }
        return nil
    }

    private static func parseEpochMs(from raw: String) -> Double? {
        if let numeric = Double(raw) { return numeric }
        return parseEpochMsShared(from: raw)
    }
}

public struct SuggestionSettings: Sendable, Hashable, Codable {
    public var enabled: Bool
    public var aiEnabled: Bool
    public var completionEnabled: Bool
    public var learningEnabled: Bool
    public var localCompletionEnabled: Bool
    public var quickPhrases: [QuickPhrase]
    public var updatedAt: FlexibleTimestamp?

    public init(
        enabled: Bool = true,
        aiEnabled: Bool = true,
        completionEnabled: Bool = true,
        learningEnabled: Bool = true,
        localCompletionEnabled: Bool = true,
        quickPhrases: [QuickPhrase] = [],
        updatedAt: FlexibleTimestamp? = nil
    ) {
        self.enabled = enabled
        self.aiEnabled = aiEnabled
        self.completionEnabled = completionEnabled
        self.learningEnabled = learningEnabled
        self.localCompletionEnabled = localCompletionEnabled
        self.quickPhrases = quickPhrases
        self.updatedAt = updatedAt
    }

    public init(json: JSONValue) {
        self.init(
            enabled: json["enabled"]?.bool ?? true,
            aiEnabled: json["aiEnabled"]?.bool ?? true,
            completionEnabled: json["completionEnabled"]?.bool ?? true,
            learningEnabled: json["learningEnabled"]?.bool ?? true,
            localCompletionEnabled: json["localCompletionEnabled"]?.bool ?? true,
            quickPhrases: (json["quickPhrases"]?.array ?? []).compactMap(QuickPhrase.init(json:)),
            updatedAt: FlexibleTimestamp(json: json["updatedAt"])
        )
    }

    enum CodingKeys: String, CodingKey {
        case enabled, aiEnabled, completionEnabled, learningEnabled, localCompletionEnabled, quickPhrases, updatedAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(
            enabled: try c.decodeIfPresent(Bool.self, forKey: .enabled) ?? true,
            aiEnabled: try c.decodeIfPresent(Bool.self, forKey: .aiEnabled) ?? true,
            completionEnabled: try c.decodeIfPresent(Bool.self, forKey: .completionEnabled) ?? true,
            learningEnabled: try c.decodeIfPresent(Bool.self, forKey: .learningEnabled) ?? true,
            localCompletionEnabled: try c.decodeIfPresent(Bool.self, forKey: .localCompletionEnabled) ?? true,
            quickPhrases: try c.decodeIfPresent([QuickPhrase].self, forKey: .quickPhrases) ?? [],
            updatedAt: try c.decodeIfPresent(FlexibleTimestamp.self, forKey: .updatedAt)
        )
    }
}

public struct QuickPhrasesResponse: Sendable, Hashable, Codable {
    public var ok: Bool
    public var quickPhrases: [QuickPhrase]
    public var updatedAt: FlexibleTimestamp?

    public init(ok: Bool = true, quickPhrases: [QuickPhrase] = [], updatedAt: FlexibleTimestamp? = nil) {
        self.ok = ok
        self.quickPhrases = quickPhrases
        self.updatedAt = updatedAt
    }

    public init(json: JSONValue) {
        self.init(
            ok: json["ok"]?.bool ?? true,
            quickPhrases: (json["quickPhrases"]?.array ?? []).compactMap(QuickPhrase.init(json:)),
            updatedAt: FlexibleTimestamp(json: json["updatedAt"])
        )
    }

    enum CodingKeys: String, CodingKey {
        case ok, quickPhrases, updatedAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(
            ok: try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true,
            quickPhrases: try c.decodeIfPresent([QuickPhrase].self, forKey: .quickPhrases) ?? [],
            updatedAt: try c.decodeIfPresent(FlexibleTimestamp.self, forKey: .updatedAt)
        )
    }
}

public enum NotificationSoundCatalog {
    public static let defaultSoundId = "ping-1-open-blip"
    public static let builtinIds: [String] = [
        "ping-1-open-blip",
        "ping-2-tick",
        "ping-3-double-tick",
        "ping-4-chime-a",
        "ping-5-chime-b",
    ]

    public static func normalize(_ raw: String?) -> String {
        guard let raw else { return defaultSoundId }
        let norm = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()
            .replacingOccurrences(of: "_", with: "-")
        switch norm {
        case "ping-1-open-blip", "1-open-blip": return "ping-1-open-blip"
        case "ping-2-tick", "2-tick": return "ping-2-tick"
        case "ping-3-double-tick", "3-double-tick": return "ping-3-double-tick"
        case "ping-4-chime-a", "4-chime-a": return "ping-4-chime-a"
        case "ping-5-chime-b", "5-chime-b": return "ping-5-chime-b"
        case "custom": return "custom"
        default: return defaultSoundId
        }
    }
}

public struct NotificationSettings: Sendable, Hashable, Codable {
    public var frequency: String
    public var sound: String
    public var playSound: Bool
    public var hasSoundField: Bool
    public var hasPlaySoundField: Bool

    public init(
        frequency: String = "every-reply",
        sound: String = NotificationSoundCatalog.defaultSoundId,
        playSound: Bool = true,
        hasSoundField: Bool = false,
        hasPlaySoundField: Bool = false
    ) {
        self.frequency = frequency
        self.sound = NotificationSoundCatalog.normalize(sound)
        self.playSound = playSound
        self.hasSoundField = hasSoundField
        self.hasPlaySoundField = hasPlaySoundField
    }

    public init(json: JSONValue) {
        let rawSound = json["sound"]?.text
        let rawPlaySound = json["playSound"]?.bool
        self.init(
            frequency: json["frequency"]?.text ?? "every-reply",
            sound: rawSound ?? NotificationSoundCatalog.defaultSoundId,
            playSound: rawPlaySound ?? true,
            hasSoundField: rawSound != nil,
            hasPlaySoundField: rawPlaySound != nil
        )
    }

    enum CodingKeys: String, CodingKey {
        case frequency, sound, playSound
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let rawSound = try c.decodeIfPresent(String.self, forKey: .sound)
        let rawPlaySound = try c.decodeIfPresent(Bool.self, forKey: .playSound)
        self.init(
            frequency: try c.decodeIfPresent(String.self, forKey: .frequency) ?? "every-reply",
            sound: rawSound ?? NotificationSoundCatalog.defaultSoundId,
            playSound: rawPlaySound ?? true,
            hasSoundField: rawSound != nil,
            hasPlaySoundField: rawPlaySound != nil
        )
    }
}

// MARK: - Multi-Account DTO (Round 16)

public struct SavedAccount: Sendable, Codable, Identifiable, Equatable {
    public var id: String
    public var hostUrl: String
    public var username: String
    public var displayName: String
    public var customLabel: String
    public var role: String
    public var deviceId: String
    public var avatarDataUrl: String?
    public var updatedAtMs: Double
    public var tailcatLink: String?
    public var preferTailcat: Bool

    public init(
        id: String? = nil,
        hostUrl: String,
        username: String,
        displayName: String = "",
        customLabel: String = "",
        role: String = "",
        deviceId: String = "",
        avatarDataUrl: String? = nil,
        updatedAtMs: Double = Date().timeIntervalSince1970 * 1000,
        tailcatLink: String? = nil,
        preferTailcat: Bool = true
    ) {
        self.id = id ?? Self.makeId(hostUrl: hostUrl, username: username)
        self.hostUrl = hostUrl
        self.username = username
        self.displayName = displayName
        self.customLabel = customLabel
        self.role = role
        self.deviceId = deviceId
        self.avatarDataUrl = avatarDataUrl
        self.updatedAtMs = updatedAtMs
        self.tailcatLink = tailcatLink
        self.preferTailcat = preferTailcat
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let hostUrl = try c.decode(String.self, forKey: .hostUrl)
        let username = try c.decode(String.self, forKey: .username)
        self.id = (try c.decodeIfPresent(String.self, forKey: .id)) ?? Self.makeId(hostUrl: hostUrl, username: username)
        self.hostUrl = hostUrl
        self.username = username
        self.displayName = (try c.decodeIfPresent(String.self, forKey: .displayName)) ?? ""
        self.customLabel = (try c.decodeIfPresent(String.self, forKey: .customLabel)) ?? ""
        self.role = (try c.decodeIfPresent(String.self, forKey: .role)) ?? ""
        self.deviceId = (try c.decodeIfPresent(String.self, forKey: .deviceId)) ?? ""
        self.avatarDataUrl = try c.decodeIfPresent(String.self, forKey: .avatarDataUrl)
        self.updatedAtMs = (try c.decodeIfPresent(Double.self, forKey: .updatedAtMs)) ?? 0
        self.tailcatLink = try c.decodeIfPresent(String.self, forKey: .tailcatLink)
        self.preferTailcat = (try c.decodeIfPresent(Bool.self, forKey: .preferTailcat)) ?? true
    }

    public static func makeId(hostUrl: String, username: String) -> String {
        let cleanHost = hostUrl
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let cleanUser = username.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return "\(cleanUser)@\(cleanHost)"
    }

    public var effectiveTitle: String {
        let lbl = customLabel.trimmingCharacters(in: .whitespacesAndNewlines)
        if !lbl.isEmpty { return lbl }
        let disp = displayName.trimmingCharacters(in: .whitespacesAndNewlines)
        if !disp.isEmpty { return disp }
        if !username.isEmpty { return username }
        return URL(string: hostUrl)?.host ?? hostUrl
    }

    public var metaLine: String {
        var parts: [String] = []
        if !username.isEmpty { parts.append("@\(username)") }
        parts.append(hostUrl)
        return parts.joined(separator: " · ")
    }
}

// MARK: - Unified Plugin Platform & Declarative UI Slot DTOs (Round 16)

public struct PluginI18nText: Sendable, Hashable, Codable {
    public var zh: String
    public var en: String

    public init(zh: String, en: String) {
        self.zh = zh
        self.en = en
    }

    public init?(json: JSONValue?) {
        guard let json, !json.isNull else { return nil }
        if let str = json.string {
            self.init(zh: str, en: str)
            return
        }
        let zh = json["zh"]?.text ?? json["en"]?.text ?? ""
        let en = json["en"]?.text ?? json["zh"]?.text ?? ""
        guard !zh.isEmpty || !en.isEmpty else { return nil }
        self.init(zh: zh, en: en)
    }

    public var localized: String {
        L10n.isChinese ? (zh.isEmpty ? en : zh) : (en.isEmpty ? zh : en)
    }
}

public enum PluginSlotLocation {
    public static let homeBanner = "home.banner"
    public static let chatBanner = "chat.banner"
    public static let chatHeaderActions = "chat.header.actions"
    public static let chatComposerActions = "chat.composer.actions"
    public static let botDetailSections = "botDetail.sections"
    public static let settingsPanel = "settings.panel"
    public static let messageCard = "message.card"
}

public struct PluginStatItem: Sendable, Hashable {
    public var label: PluginI18nText
    public var value: String
    public var delta: String?
    public var tone: String

    public init(label: PluginI18nText, value: String, delta: String? = nil, tone: String = "default") {
        self.label = label
        self.value = value
        self.delta = delta
        self.tone = tone
    }

    public init?(json: JSONValue) {
        guard let label = PluginI18nText(json: json["label"]) else { return nil }
        let val: String = {
            if let s = json["value"]?.string { return s }
            if let i = json["value"]?.int { return "\(i)" }
            if let d = json["value"]?.double { return String(format: "%.1f", d) }
            return "0"
        }()
        self.init(
            label: label,
            value: val,
            delta: json["delta"]?.text,
            tone: json["tone"]?.text ?? "default"
        )
    }
}

public struct PluginKVItem: Sendable, Hashable {
    public var key: PluginI18nText
    public var value: String

    public init(key: PluginI18nText, value: String) {
        self.key = key
        self.value = value
    }

    public init?(json: JSONValue) {
        guard let key = PluginI18nText(json: json["key"]) else { return nil }
        self.init(key: key, value: json["value"]?.string ?? "")
    }
}

public struct PluginTabItem: Sendable, Hashable, Identifiable {
    public var id: String
    public var label: PluginI18nText
    public var body: PluginWidgetPayload

    public init(id: String, label: PluginI18nText, body: PluginWidgetPayload) {
        self.id = id
        self.label = label
        self.body = body
    }
}

public struct PluginFormField: Sendable, Hashable, Identifiable {
    public var id: String { key }
    public var key: String
    public var label: PluginI18nText
    public var type: String // "string" | "boolean" | "select" | "number"
    public var placeholder: String?
    public var options: [String]
    public var defaultValue: JSONValue?
    public var required: Bool

    public init(
        key: String,
        label: PluginI18nText,
        type: String = "string",
        placeholder: String? = nil,
        options: [String] = [],
        defaultValue: JSONValue? = nil,
        required: Bool = false
    ) {
        self.key = key
        self.label = label
        self.type = type
        self.placeholder = placeholder
        self.options = options
        self.defaultValue = defaultValue
        self.required = required
    }

    public init?(json: JSONValue) {
        guard let key = json["key"]?.text, !key.isEmpty else { return nil }
        let label = PluginI18nText(json: json["label"]) ?? PluginI18nText(zh: key, en: key)
        let options = (json["options"]?.array ?? []).compactMap(\.text)
        self.init(
            key: key,
            label: label,
            type: json["type"]?.text ?? "string",
            placeholder: json["placeholder"]?.text,
            options: options,
            defaultValue: json["defaultValue"],
            required: json["required"]?.bool ?? false
        )
    }
}

public struct PluginButtonItem: Sendable, Hashable, Identifiable {
    public var id: String
    public var label: PluginI18nText
    public var actionId: String
    public var payload: [String: JSONValue]
    public var style: String // "primary" | "secondary" | "danger"
    public var insertText: String?

    public init(
        id: String,
        label: PluginI18nText,
        actionId: String,
        payload: [String: JSONValue] = [:],
        style: String = "secondary",
        insertText: String? = nil
    ) {
        self.id = id
        self.label = label
        self.actionId = actionId
        self.payload = payload
        self.style = style
        self.insertText = insertText
    }

    public init?(json: JSONValue) {
        guard let id = json["id"]?.text, !id.isEmpty,
              let label = PluginI18nText(json: json["label"]),
              let actionId = json["actionId"]?.text else { return nil }
        self.init(
            id: id,
            label: label,
            actionId: actionId,
            payload: json["payload"]?.object ?? [:],
            style: json["style"]?.text ?? "secondary",
            insertText: json["insertText"]?.string
        )
    }
}

public indirect enum PluginWidgetPayload: Sendable, Hashable {
    case statGrid(title: PluginI18nText?, items: [PluginStatItem])
    case kvList(title: PluginI18nText?, items: [PluginKVItem])
    case progress(label: PluginI18nText, value: Double, max: Double, unit: String?, hint: PluginI18nText?)
    case tabs(activeTabId: String?, tabs: [PluginTabItem])
    case markdown(title: PluginI18nText?, content: String)
    case form(title: PluginI18nText?, actionId: String, submitLabel: PluginI18nText?, fields: [PluginFormField])
    case buttonRow(title: PluginI18nText?, buttons: [PluginButtonItem])

    public init?(json: JSONValue?) {
        guard let json, let type = json["type"]?.text else { return nil }
        switch type {
        case "stat_grid":
            let items = (json["items"]?.array ?? []).compactMap(PluginStatItem.init(json:))
            self = .statGrid(title: PluginI18nText(json: json["title"]), items: items)
        case "kv_list":
            let items = (json["items"]?.array ?? []).compactMap(PluginKVItem.init(json:))
            self = .kvList(title: PluginI18nText(json: json["title"]), items: items)
        case "progress":
            let label = PluginI18nText(json: json["label"]) ?? PluginI18nText(zh: "进度", en: "Progress")
            let val = json["value"]?.double ?? 0
            let maxVal = max(0.0001, json["max"]?.double ?? 100)
            self = .progress(
                label: label,
                value: val,
                max: maxVal,
                unit: json["unit"]?.text,
                hint: PluginI18nText(json: json["hint"])
            )
        case "tabs":
            let tabs: [PluginTabItem] = (json["tabs"]?.array ?? []).compactMap { tab in
                guard let id = tab["id"]?.text,
                      let label = PluginI18nText(json: tab["label"]),
                      let body = PluginWidgetPayload(json: tab["body"]) else { return nil }
                return PluginTabItem(id: id, label: label, body: body)
            }
            self = .tabs(activeTabId: json["activeTabId"]?.text, tabs: tabs)
        case "markdown":
            self = .markdown(
                title: PluginI18nText(json: json["title"]),
                content: json["content"]?.string ?? ""
            )
        case "form":
            let actionId = json["actionId"]?.text ?? "submit"
            let fields = (json["fields"]?.array ?? []).compactMap(PluginFormField.init(json:))
            self = .form(
                title: PluginI18nText(json: json["title"]),
                actionId: actionId,
                submitLabel: PluginI18nText(json: json["submitLabel"]),
                fields: fields
            )
        case "button_row":
            let buttons = (json["buttons"]?.array ?? []).compactMap(PluginButtonItem.init(json:))
            self = .buttonRow(title: PluginI18nText(json: json["title"]), buttons: buttons)
        default:
            return nil
        }
    }
}

public struct PluginRuntimeSlotItem: Sendable, Hashable, Identifiable {
    public var id: String { "\(pluginId):\(slotDefId)" }
    public var pluginId: String
    public var pluginName: PluginI18nText
    public var slotDefId: String
    public var slot: String
    public var title: PluginI18nText
    public var kind: String // "widget" | "button" | "badge"
    public var icon: String?
    public var badgeText: PluginI18nText?
    public var widget: PluginWidgetPayload?
    public var actionId: String?

    public init(
        pluginId: String,
        pluginName: PluginI18nText,
        slotDefId: String,
        slot: String,
        title: PluginI18nText,
        kind: String,
        icon: String? = nil,
        badgeText: PluginI18nText? = nil,
        widget: PluginWidgetPayload? = nil,
        actionId: String? = nil
    ) {
        self.pluginId = pluginId
        self.pluginName = pluginName
        self.slotDefId = slotDefId
        self.slot = slot
        self.title = title
        self.kind = kind
        self.icon = icon
        self.badgeText = badgeText
        self.widget = widget
        self.actionId = actionId
    }

    public init?(json: JSONValue) {
        guard let pluginId = json["pluginId"]?.text,
              let slotDefId = json["slotDefId"]?.text,
              let slot = json["slot"]?.text else { return nil }
        let pluginName = PluginI18nText(json: json["pluginName"]) ?? PluginI18nText(zh: pluginId, en: pluginId)
        let title = PluginI18nText(json: json["title"]) ?? pluginName
        self.init(
            pluginId: pluginId,
            pluginName: pluginName,
            slotDefId: slotDefId,
            slot: slot,
            title: title,
            kind: json["kind"]?.text ?? "widget",
            icon: json["icon"]?.text,
            badgeText: PluginI18nText(json: json["badgeText"]),
            widget: PluginWidgetPayload(json: json["widget"]),
            actionId: json["actionId"]?.text
        )
    }
}

public struct PluginSlashCommand: Sendable, Hashable, Identifiable {
    public var id: String { "\(pluginId):\(command)" }
    public var pluginId: String
    public var pluginName: PluginI18nText
    public var command: String
    public var title: PluginI18nText
    public var description: PluginI18nText
    public var actionId: String?
    public var insertText: String?

    public init?(json: JSONValue) {
        guard let pluginId = json["pluginId"]?.text,
              let command = json["command"]?.text else { return nil }
        let pluginName = PluginI18nText(json: json["pluginName"]) ?? PluginI18nText(zh: pluginId, en: pluginId)
        let title = PluginI18nText(json: json["title"]) ?? PluginI18nText(zh: command, en: command)
        let description = PluginI18nText(json: json["description"]) ?? title
        self.pluginId = pluginId
        self.pluginName = pluginName
        self.command = command
        self.title = title
        self.description = description
        self.actionId = json["actionId"]?.text
        self.insertText = json["insertText"]?.string
    }
}

public struct PluginConfigField: Sendable, Hashable, Identifiable {
    public var id: String { key }
    public var key: String
    public var label: PluginI18nText
    public var type: String // "string" | "boolean" | "select"
    public var options: [String]
    public var defaultValue: JSONValue?

    public init?(json: JSONValue) {
        guard let key = json["key"]?.text, !key.isEmpty else { return nil }
        self.key = key
        self.label = PluginI18nText(json: json["label"]) ?? PluginI18nText(zh: key, en: key)
        self.type = json["type"]?.text ?? "string"
        self.options = (json["options"]?.array ?? []).compactMap(\.text)
        self.defaultValue = json["defaultValue"]
    }
}

public struct PluginActionResult: Sendable {
    public var ok: Bool
    public var toast: PluginI18nText?
    public var insertText: String?
    public var openPanelUrl: String?
    public var widget: PluginWidgetPayload?
    public var data: JSONValue?

    public init(json: JSONValue) {
        self.ok = json["ok"]?.bool ?? true
        self.toast = PluginI18nText(json: json["toast"])
        self.insertText = json["insertText"]?.string
        self.openPanelUrl = json["openPanelUrl"]?.text
        self.widget = PluginWidgetPayload(json: json["widget"])
        self.data = json["data"]
    }
}

public struct MarketplacePlugin: Sendable, Identifiable, Hashable {
    public var id: String
    public var name: PluginI18nText
    public var description: PluginI18nText
    public var version: String
    public var author: String
    public var icon: String
    public var category: String
    public var builtin: Bool
    public var installed: Bool
    public var enabled: Bool
    public var machineId: String?
    public var permissions: [String]
    public var config: [String: JSONValue]
    public var configSchema: [PluginConfigField]
    public var hasUi: Bool
    public var toolsCount: Int
    public var slashCommandsCount: Int
    public var slotsCount: Int

    public init?(json: JSONValue) {
        guard let id = json["id"]?.text, !id.isEmpty else { return nil }
        self.id = id
        self.name = PluginI18nText(json: json["name"]) ?? PluginI18nText(zh: id, en: id)
        self.description = PluginI18nText(json: json["description"]) ?? PluginI18nText(zh: "", en: "")
        self.version = json["version"]?.text ?? "1.0.0"
        self.author = json["author"]?.text ?? "RokBot"
        self.icon = json["icon"]?.text ?? "puzzle"
        self.category = json["category"]?.text ?? "productivity"
        self.builtin = json["builtin"]?.bool ?? false
        self.installed = json["installed"]?.bool ?? false
        self.enabled = json["enabled"]?.bool ?? self.installed
        self.machineId = json["machineId"]?.text
        self.permissions = (json["permissions"]?.array ?? []).compactMap(\.text)
        self.config = json["config"]?.object ?? [:]
        self.configSchema = (json["configSchema"]?.array ?? []).compactMap(PluginConfigField.init(json:))
        self.hasUi = json["hasUi"]?.bool ?? false
        self.toolsCount = (json["tools"]?.array ?? []).count
        self.slashCommandsCount = (json["slashCommands"]?.array ?? []).count
        self.slotsCount = (json["slots"]?.array ?? []).count
    }
}

public struct InstalledPluginInfo: Sendable, Identifiable, Hashable {
    public var id: String
    public var name: PluginI18nText
    public var description: PluginI18nText
    public var icon: String
    public var category: String
    public var version: String
    public var author: String
    public var removable: Bool
    public var enabled: Bool
    public var hasUi: Bool
    public var source: String
    public var permissions: [String]
    public var config: [String: JSONValue]
    public var configSchema: [PluginConfigField]

    public init?(json: JSONValue) {
        guard let id = json["id"]?.text, !id.isEmpty else { return nil }
        self.id = id
        let fallbackName = json["name"]?.text ?? id
        let fallbackDesc = json["description"]?.text ?? ""
        self.name = PluginI18nText(json: json["nameI18n"]) ?? PluginI18nText(zh: fallbackName, en: fallbackName)
        self.description = PluginI18nText(json: json["descriptionI18n"]) ?? PluginI18nText(zh: fallbackDesc, en: fallbackDesc)
        self.icon = json["icon"]?.text ?? "puzzle"
        self.category = json["category"]?.text ?? "productivity"
        self.version = json["version"]?.text ?? "1.0.0"
        self.author = json["author"]?.text ?? "RokBot"
        self.removable = json["removable"]?.bool ?? true
        self.enabled = json["enabled"]?.bool ?? false
        self.hasUi = json["hasUi"]?.bool ?? false
        self.source = json["source"]?.text ?? "marketplace"
        self.permissions = (json["permissions"]?.array ?? []).compactMap(\.text)
        self.config = json["config"]?.object ?? [:]
        self.configSchema = (json["manifest"]?["configSchema"]?.array ?? []).compactMap(PluginConfigField.init(json:))
    }
}

public struct PluginRuntimeWorkbenchTab: Sendable, Hashable, Identifiable {
    public var id: String
    public var pluginId: String
    public var pluginName: PluginI18nText
    public var title: PluginI18nText
    public var icon: String?
    public var renderMode: String
    public var componentId: String?
    public var entryUrl: String?
    public var uiPath: String?
    public var keepAlive: Bool
    public var order: Int

    public init(
        id: String,
        pluginId: String,
        pluginName: PluginI18nText = PluginI18nText(zh: "", en: ""),
        title: PluginI18nText,
        icon: String? = nil,
        renderMode: String = "iframe",
        componentId: String? = nil,
        entryUrl: String? = nil,
        uiPath: String? = nil,
        keepAlive: Bool = true,
        order: Int = 100
    ) {
        self.id = id
        self.pluginId = pluginId
        self.pluginName = pluginName
        self.title = title
        self.icon = icon
        self.renderMode = renderMode
        self.componentId = componentId
        self.entryUrl = entryUrl
        self.uiPath = uiPath
        self.keepAlive = keepAlive
        self.order = order
    }

    public init?(json: JSONValue) {
        guard let id = json["id"]?.text, !id.isEmpty,
              let pluginId = json["pluginId"]?.text, !pluginId.isEmpty else { return nil }
        let title = PluginI18nText(json: json["title"]) ?? PluginI18nText(zh: id, en: id)
        let pluginName = PluginI18nText(json: json["pluginName"]) ?? title
        let path = json["uiPath"]?.text ?? json["entryUrl"]?.text
        self.init(
            id: id,
            pluginId: pluginId,
            pluginName: pluginName,
            title: title,
            icon: json["icon"]?.text,
            renderMode: json["renderMode"]?.text ?? "iframe",
            componentId: json["componentId"]?.text,
            entryUrl: json["entryUrl"]?.text ?? path,
            uiPath: path,
            keepAlive: json["keepAlive"]?.bool ?? true,
            order: json["order"]?.int ?? 100
        )
    }

    public var resolvedBasePath: String {
        if let uiPath, !uiPath.isEmpty { return uiPath }
        if let entryUrl, !entryUrl.isEmpty { return entryUrl }
        return "/plugins/\(pluginId)/"
    }
}

public struct PluginRuntimeDeepLink: Sendable, Hashable {
    public var pluginId: String
    public var pluginName: PluginI18nText
    public var pathPrefix: String
    public var openMode: String
    public var workbenchTabId: String?
    public var title: PluginI18nText?
    public var icon: String?

    public init(
        pluginId: String,
        pluginName: PluginI18nText = PluginI18nText(zh: "", en: ""),
        pathPrefix: String,
        openMode: String = "panel",
        workbenchTabId: String? = nil,
        title: PluginI18nText? = nil,
        icon: String? = nil
    ) {
        self.pluginId = pluginId
        self.pluginName = pluginName
        self.pathPrefix = pathPrefix
        self.openMode = openMode
        self.workbenchTabId = workbenchTabId
        self.title = title
        self.icon = icon
    }

    public init?(json: JSONValue) {
        guard let pluginId = json["pluginId"]?.text, !pluginId.isEmpty,
              let pathPrefix = json["pathPrefix"]?.text, !pathPrefix.isEmpty else { return nil }
        self.init(
            pluginId: pluginId,
            pluginName: PluginI18nText(json: json["pluginName"]) ?? PluginI18nText(zh: pluginId, en: pluginId),
            pathPrefix: pathPrefix,
            openMode: json["openMode"]?.text ?? "panel",
            workbenchTabId: json["workbenchTabId"]?.text,
            title: PluginI18nText(json: json["title"]),
            icon: json["icon"]?.text
        )
    }
}

public struct PluginRuntimePayload: Sendable {
    public var themeTokens: [String: String]
    public var slots: [String: [PluginRuntimeSlotItem]]
    public var workbenchTabs: [PluginRuntimeWorkbenchTab]
    public var hasExplicitWorkbenchTabs: Bool
    public var deepLinks: [PluginRuntimeDeepLink]
    public var slashCommands: [PluginSlashCommand]
    public var plugins: [InstalledPluginInfo]

    public init(
        themeTokens: [String: String] = [:],
        slots: [String: [PluginRuntimeSlotItem]] = [:],
        workbenchTabs: [PluginRuntimeWorkbenchTab] = [],
        hasExplicitWorkbenchTabs: Bool = false,
        deepLinks: [PluginRuntimeDeepLink] = [],
        slashCommands: [PluginSlashCommand] = [],
        plugins: [InstalledPluginInfo] = []
    ) {
        self.themeTokens = themeTokens
        self.slots = slots
        self.workbenchTabs = workbenchTabs
        self.hasExplicitWorkbenchTabs = hasExplicitWorkbenchTabs
        self.deepLinks = deepLinks
        self.slashCommands = slashCommands
        self.plugins = plugins
    }

    public init(json: JSONValue) {
        var tokens: [String: String] = [:]
        for (k, v) in (json["themeTokens"]?.object ?? [:]) {
            if let str = v.text { tokens[k] = str }
        }
        var parsedSlots: [String: [PluginRuntimeSlotItem]] = [:]
        for (slotName, arrVal) in (json["slots"]?.object ?? [:]) {
            parsedSlots[slotName] = (arrVal.array ?? []).compactMap(PluginRuntimeSlotItem.init(json:))
        }
        let hasTabsKey = json["workbenchTabs"]?.array != nil
        let tabs = (json["workbenchTabs"]?.array ?? []).compactMap(PluginRuntimeWorkbenchTab.init(json:))
        let links = (json["deepLinks"]?.array ?? []).compactMap(PluginRuntimeDeepLink.init(json:))
        let cmds = (json["slashCommands"]?.array ?? []).compactMap(PluginSlashCommand.init(json:))
        let plugins = (json["plugins"]?.array ?? []).compactMap(InstalledPluginInfo.init(json:))
        self.init(
            themeTokens: tokens,
            slots: parsedSlots,
            workbenchTabs: tabs,
            hasExplicitWorkbenchTabs: hasTabsKey,
            deepLinks: links,
            slashCommands: cmds,
            plugins: plugins
        )
    }

    private static func canonicalPluginId(_ pluginId: String) -> String {
        pluginId == "coding-agents" ? "coding-workbench" : pluginId
    }

    public var normalizedWorkbenchTabs: [PluginRuntimeWorkbenchTab] {
        var disabledSet = Set<String>()
        var enabledSet = Set<String>()
        for p in plugins {
            let cid = Self.canonicalPluginId(p.id)
            if p.enabled {
                enabledSet.insert(p.id)
                enabledSet.insert(cid)
            } else {
                disabledSet.insert(p.id)
                disabledSet.insert(cid)
            }
        }

        let rawTabs: [PluginRuntimeWorkbenchTab]
        if hasExplicitWorkbenchTabs || !workbenchTabs.isEmpty {
            rawTabs = workbenchTabs.filter { tab in
                let cid = Self.canonicalPluginId(tab.pluginId)
                return !disabledSet.contains(tab.pluginId) && !disabledSet.contains(cid)
            }
        } else {
            var synth: [PluginRuntimeWorkbenchTab] = []
            if enabledSet.contains("agy-remote") {
                synth.append(
                    PluginRuntimeWorkbenchTab(
                        id: "agy-remote",
                        pluginId: "agy-remote",
                        pluginName: PluginI18nText(zh: "Antigravity 远程", en: "Antigravity Remote"),
                        title: PluginI18nText(zh: "Antigravity 远程", en: "Antigravity Remote"),
                        icon: "monitor",
                        renderMode: "iframe",
                        entryUrl: "/plugins/agy-remote/",
                        uiPath: "/plugins/agy-remote/",
                        keepAlive: true,
                        order: 10
                    )
                )
                synth.append(
                    PluginRuntimeWorkbenchTab(
                        id: "agy-lan-ports",
                        pluginId: "agy-remote",
                        pluginName: PluginI18nText(zh: "本地端口预览", en: "Local Port Preview"),
                        title: PluginI18nText(zh: "本地端口预览", en: "Local Port Preview"),
                        icon: "globe",
                        renderMode: "ports-grid",
                        keepAlive: true,
                        order: 30
                    )
                )
            }
            if enabledSet.contains("coding-workbench") {
                synth.append(
                    PluginRuntimeWorkbenchTab(
                        id: "coding-workbench",
                        pluginId: "coding-workbench",
                        pluginName: PluginI18nText(zh: "编码工作台", en: "Coding Workbench"),
                        title: PluginI18nText(zh: "编码工作台", en: "Coding Workbench"),
                        icon: "terminal",
                        renderMode: "native-component",
                        componentId: "coding-workbench",
                        keepAlive: true,
                        order: 20
                    )
                )
            }
            rawTabs = synth
        }

        return rawTabs.sorted { lhs, rhs in
            if lhs.order != rhs.order { return lhs.order < rhs.order }
            return lhs.id < rhs.id
        }
    }

    public var resolvedAccentHex: String? {
        if let hex = themeTokens["accentHex"], !hex.isEmpty { return hex }
        if let hex = themeTokens["--rok-blue-accent"], !hex.isEmpty { return hex }
        return nil
    }
}

