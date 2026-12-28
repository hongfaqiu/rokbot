import Foundation

// MARK: - Connectors, OAuth & Desktop CUA Models

public enum ConnectorCategory: String, CaseIterable, Identifiable, Sendable, Codable {
    case office
    case comm
    case dev
    case data
    case sales
    case finance
    case design
    case local
    case custom

    public var id: String { rawValue }

    /// Seven primary filter categories shown as chips in ConnectorsView.
    public static let filterTabs: [ConnectorCategory] = [
        .office, .comm, .dev, .data, .sales, .finance, .design
    ]

    public var title: String {
        switch self {
        case .office: return L10n.t("办公效率", "Office")
        case .comm: return L10n.t("沟通协作", "Comm")
        case .dev: return L10n.t("研发工具", "Dev")
        case .data: return L10n.t("数据与库", "Data")
        case .sales: return L10n.t("销售 CRM", "Sales")
        case .finance: return L10n.t("财务支付", "Finance")
        case .design: return L10n.t("设计与创意", "Design")
        case .local: return L10n.t("本地 MCP", "Local MCP")
        case .custom: return L10n.t("自定义", "Custom")
        }
    }

    public var systemImage: String {
        switch self {
        case .office: return "doc.text"
        case .comm: return "bubble.left.and.bubble.right"
        case .dev: return "chevron.left.forwardslash.chevron.right"
        case .data: return "cylinder.split.1x2"
        case .sales: return "briefcase"
        case .finance: return "creditcard"
        case .design: return "paintbrush"
        case .local: return "terminal"
        case .custom: return "puzzlepiece.extension"
        }
    }

    public static func from(_ raw: String?) -> ConnectorCategory {
        guard let raw else { return .custom }
        return ConnectorCategory(rawValue: raw.lowercased()) ?? .custom
    }
}

public struct ConnectorCatalogItem: Sendable, Hashable, Identifiable, Codable {
    public var id: String
    public var slug: String?
    public var name: String
    public var description: String
    public var category: ConnectorCategory
    public var transport: String
    public var authType: String
    public var iconName: String?
    public var endpointUrl: String?
    public var command: String?
    public var args: [String]
    public var scopes: [String]
    public var featured: Bool
    public var official: Bool
    public var tags: [String]

    public init(
        id: String,
        slug: String? = nil,
        name: String,
        description: String = "",
        category: ConnectorCategory,
        transport: String = "http",
        authType: String = "none",
        iconName: String? = nil,
        endpointUrl: String? = nil,
        command: String? = nil,
        args: [String] = [],
        scopes: [String] = [],
        featured: Bool = false,
        official: Bool = false,
        tags: [String] = []
    ) {
        self.id = id
        self.slug = slug
        self.name = name
        self.description = description
        self.category = category
        self.transport = transport
        self.authType = authType
        self.iconName = iconName
        self.endpointUrl = endpointUrl
        self.command = command
        self.args = args
        self.scopes = scopes
        self.featured = featured
        self.official = official
        self.tags = tags
    }

    public init?(json: JSONValue) {
        guard let id = json["id"]?.string, !id.isEmpty else { return nil }
        self.init(
            id: id,
            slug: json["slug"]?.text,
            name: json["name"]?.text ?? id,
            description: json["description"]?.text ?? "",
            category: ConnectorCategory.from(json["category"]?.string),
            transport: json["transport"]?.text ?? "http",
            authType: json["authType"]?.text ?? "none",
            iconName: json["iconName"]?.text,
            endpointUrl: json["endpointUrl"]?.text,
            command: json["command"]?.text,
            args: json["args"]?.array?.compactMap(\.string) ?? [],
            scopes: json["scopes"]?.array?.compactMap(\.string) ?? [],
            featured: json["featured"]?.bool ?? false,
            official: json["official"]?.bool ?? false,
            tags: json["tags"]?.array?.compactMap(\.string) ?? []
        )
    }
}

public struct ConnectorAccount: Sendable, Hashable, Identifiable, Codable {
    public var id: String
    public var connectorId: String
    public var label: String?
    public var email: String?
    public var subject: String?
    public var status: String
    public var scopes: [String]
    public var isDefault: Bool

    public init(
        id: String,
        connectorId: String,
        label: String? = nil,
        email: String? = nil,
        subject: String? = nil,
        status: String = "active",
        scopes: [String] = [],
        isDefault: Bool = false
    ) {
        self.id = id
        self.connectorId = connectorId
        self.label = label
        self.email = email
        self.subject = subject
        self.status = status
        self.scopes = scopes
        self.isDefault = isDefault
    }

    public init?(json: JSONValue, fallbackConnectorId: String = "") {
        guard let id = json["id"]?.text, !id.isEmpty else { return nil }
        self.init(
            id: id,
            connectorId: json["connectorId"]?.text ?? fallbackConnectorId,
            label: json["label"]?.text,
            email: json["email"]?.text,
            subject: json["subject"]?.text,
            status: json["status"]?.text ?? "active",
            scopes: json["scopes"]?.array?.compactMap(\.string) ?? [],
            isDefault: json["isDefault"]?.bool ?? false
        )
    }

    public var displayLabel: String {
        if let label, !label.isEmpty { return label }
        if let email, !email.isEmpty { return email }
        if let subject, !subject.isEmpty { return subject }
        return id
    }
}

public struct ConnectorToolDef: Sendable, Hashable, Identifiable, Codable {
    public var id: String { name }
    public var name: String
    public var connectorId: String?
    public var title: String?
    public var description: String
    public var readOnlyHint: Bool?
    public var destructiveHint: Bool?
    public var enabled: Bool

    public init(
        name: String,
        connectorId: String? = nil,
        title: String? = nil,
        description: String = "",
        readOnlyHint: Bool? = nil,
        destructiveHint: Bool? = nil,
        enabled: Bool = true
    ) {
        self.name = name
        self.connectorId = connectorId
        self.title = title
        self.description = description
        self.readOnlyHint = readOnlyHint
        self.destructiveHint = destructiveHint
        self.enabled = enabled
    }

    public init?(json: JSONValue, connectorId: String? = nil) {
        if let str = json.string, !str.isEmpty {
            self.init(name: str, connectorId: connectorId)
            return
        }
        guard let name = json["name"]?.text, !name.isEmpty else { return nil }
        self.init(
            name: name,
            connectorId: json["connectorId"]?.text ?? connectorId,
            title: json["title"]?.text,
            description: json["description"]?.text ?? "",
            readOnlyHint: json["readOnlyHint"]?.bool,
            destructiveHint: json["destructiveHint"]?.bool,
            enabled: json["enabled"]?.bool ?? true
        )
    }
}

public struct InstalledConnector: Sendable, Hashable, Identifiable, Codable {
    public var id: String
    public var catalogId: String?
    public var name: String
    public var kind: String
    public var category: ConnectorCategory
    public var enabled: Bool
    public var url: String?
    public var command: String?
    public var args: [String]
    public var customInstructions: String?
    public var disabledTools: [String]
    public var accounts: [ConnectorAccount]
    public var activeAccountId: String?
    public var status: String
    public var lastCheckedAtMs: Double?
    public var error: String?
    public var tools: [ConnectorToolDef]

    public init(
        id: String,
        catalogId: String? = nil,
        name: String,
        kind: String = "mcp-http",
        category: ConnectorCategory = .custom,
        enabled: Bool = true,
        url: String? = nil,
        command: String? = nil,
        args: [String] = [],
        customInstructions: String? = nil,
        disabledTools: [String] = [],
        accounts: [ConnectorAccount] = [],
        activeAccountId: String? = nil,
        status: String = "unknown",
        lastCheckedAtMs: Double? = nil,
        error: String? = nil,
        tools: [ConnectorToolDef] = []
    ) {
        self.id = id
        self.catalogId = catalogId
        self.name = name
        self.kind = kind
        self.category = category
        self.enabled = enabled
        self.url = url
        self.command = command
        self.args = args
        self.customInstructions = customInstructions
        self.disabledTools = disabledTools
        self.accounts = accounts
        self.activeAccountId = activeAccountId
        self.status = status
        self.lastCheckedAtMs = lastCheckedAtMs
        self.error = error
        self.tools = tools
    }

    public init?(json: JSONValue) {
        guard let id = json["id"]?.text, !id.isEmpty else { return nil }
        let accountsArr = (json["accounts"]?.array ?? []).compactMap {
            ConnectorAccount(json: $0, fallbackConnectorId: id)
        }
        let toolsArr = (json["tools"]?.array ?? []).compactMap {
            ConnectorToolDef(json: $0, connectorId: id)
        }
        let enabled = json["enabled"]?.bool ?? true
        let fallbackStatus = enabled ? "connected" : "disconnected"
        self.init(
            id: id,
            catalogId: json["catalogId"]?.text ?? json["catalog_id"]?.text,
            name: json["name"]?.text ?? id,
            kind: json["kind"]?.text ?? "mcp-http",
            category: ConnectorCategory.from(json["category"]?.string),
            enabled: enabled,
            url: json["url"]?.text,
            command: json["command"]?.text,
            args: json["args"]?.array?.compactMap(\.string) ?? [],
            customInstructions: json["customInstructions"]?.text,
            disabledTools: json["disabledTools"]?.array?.compactMap(\.string) ?? [],
            accounts: accountsArr,
            activeAccountId: json["activeAccountId"]?.text,
            status: json["status"]?.text ?? fallbackStatus,
            lastCheckedAtMs: json["lastCheckedAtMs"]?.double ?? json["last_checked_at_ms"]?.double,
            error: json["error"]?.text ?? json["last_error"]?.text,
            tools: toolsArr
        )
    }
}

public enum ToolPermissionLevel: String, CaseIterable, Identifiable, Sendable, Codable {
    case allow
    case ask
    case deny

    public var id: String { rawValue }

    public var label: String {
        switch self {
        case .allow: return L10n.t("始终允许", "Allow")
        case .ask: return L10n.t("每次询问", "Ask")
        case .deny: return L10n.t("拒绝", "Deny")
        }
    }

    public static func from(_ raw: String?) -> ToolPermissionLevel {
        guard let raw else { return .ask }
        return ToolPermissionLevel(rawValue: raw.lowercased()) ?? .ask
    }
}

public struct BotToolPermissions: Sendable, Hashable, Codable {
    public var agentId: String
    public var defaultLevel: ToolPermissionLevel
    public var tools: [String: ToolPermissionLevel]
    public var connectors: [String: ToolPermissionLevel]
    public var updatedAtMs: Double?

    public init(
        agentId: String,
        defaultLevel: ToolPermissionLevel = .ask,
        tools: [String: ToolPermissionLevel] = [:],
        connectors: [String: ToolPermissionLevel] = [:],
        updatedAtMs: Double? = nil
    ) {
        self.agentId = agentId
        self.defaultLevel = defaultLevel
        self.tools = tools
        self.connectors = connectors
        self.updatedAtMs = updatedAtMs
    }

    public init(json: JSONValue, fallbackAgentId: String) {
        var toolMap: [String: ToolPermissionLevel] = [:]
        if let obj = json["tools"]?.object {
            for (k, v) in obj {
                toolMap[k] = ToolPermissionLevel.from(v.string)
            }
        }
        var connMap: [String: ToolPermissionLevel] = [:]
        if let obj = json["connectors"]?.object {
            for (k, v) in obj {
                connMap[k] = ToolPermissionLevel.from(v.string)
            }
        }
        self.init(
            agentId: json["agentId"]?.text ?? fallbackAgentId,
            defaultLevel: ToolPermissionLevel.from(json["defaultLevel"]?.string),
            tools: toolMap,
            connectors: connMap,
            updatedAtMs: json["updatedAtMs"]?.double
        )
    }

    public func toJSON() -> JSONValue {
        .object([
            "agentId": .string(agentId),
            "defaultLevel": .string(defaultLevel.rawValue),
            "tools": .object(tools.mapValues { .string($0.rawValue) }),
            "connectors": .object(connectors.mapValues { .string($0.rawValue) }),
        ])
    }
}

public struct ConnectorHealthResult: Sendable, Hashable, Codable {
    public var connectorId: String
    public var ok: Bool
    public var status: String
    public var latencyMs: Double?
    public var toolCount: Int?
    public var oauthValid: Bool?
    public var checkedAtMs: Double
    public var message: String?
    public var error: String?

    public init(
        connectorId: String,
        ok: Bool,
        status: String,
        latencyMs: Double? = nil,
        toolCount: Int? = nil,
        oauthValid: Bool? = nil,
        checkedAtMs: Double = Date().timeIntervalSince1970 * 1000,
        message: String? = nil,
        error: String? = nil
    ) {
        self.connectorId = connectorId
        self.ok = ok
        self.status = status
        self.latencyMs = latencyMs
        self.toolCount = toolCount
        self.oauthValid = oauthValid
        self.checkedAtMs = checkedAtMs
        self.message = message
        self.error = error
    }

    public init(json: JSONValue, fallbackId: String = "") {
        let okVal = json["ok"]?.bool ?? false
        self.init(
            connectorId: json["connectorId"]?.text ?? fallbackId,
            ok: okVal,
            status: json["status"]?.text ?? (okVal ? "healthy" : "error"),
            latencyMs: json["latencyMs"]?.double,
            toolCount: json["toolCount"]?.int,
            oauthValid: json["oauthValid"]?.bool,
            checkedAtMs: json["checkedAtMs"]?.double ?? Date().timeIntervalSince1970 * 1000,
            message: json["message"]?.text,
            error: json["error"]?.text
        )
    }
}

public struct CuaPermissionStatus: Sendable, Hashable, Codable {
    public var accessibility: String
    public var screenRecording: String
    public var automation: String?
    public var platform: String?
    public var canPrompt: Bool

    public init(
        accessibility: String = "not-determined",
        screenRecording: String = "not-determined",
        automation: String? = nil,
        platform: String? = nil,
        canPrompt: Bool = true
    ) {
        self.accessibility = accessibility
        self.screenRecording = screenRecording
        self.automation = automation
        self.platform = platform
        self.canPrompt = canPrompt
    }

    public init(json: JSONValue) {
        self.init(
            accessibility: json["accessibility"]?.text ?? "not-determined",
            screenRecording: json["screenRecording"]?.text ?? "not-determined",
            automation: json["automation"]?.text,
            platform: json["platform"]?.text,
            canPrompt: json["canPrompt"]?.bool ?? true
        )
    }
}

public struct CuaDriverStatus: Sendable, Hashable, Codable {
    public var available: Bool
    public var running: Bool
    public var version: String?
    public var platform: String
    public var machineId: String?
    public var capabilities: [String]
    public var error: String?

    public init(
        available: Bool = true,
        running: Bool = true,
        version: String? = nil,
        platform: String = "darwin",
        machineId: String? = nil,
        capabilities: [String] = ["cua", "screen", "input", "accessibility"],
        error: String? = nil
    ) {
        self.available = available
        self.running = running
        self.version = version
        self.platform = platform
        self.machineId = machineId
        self.capabilities = capabilities
        self.error = error
    }

    public init(json: JSONValue) {
        self.init(
            available: json["available"]?.bool ?? false,
            running: json["running"]?.bool ?? (json["enabled"]?.bool ?? false),
            version: json["version"]?.text,
            platform: json["platform"]?.text ?? "darwin",
            machineId: json["machineId"]?.text,
            capabilities: json["capabilities"]?.array?.compactMap(\.string) ?? [],
            error: json["error"]?.text
        )
    }
}

public struct RegisteredDesktopComputer: Sendable, Hashable, Identifiable, Codable {
    public var id: String
    public var label: String
    public var hostname: String?
    public var platform: String
    public var connected: Bool
    public var cuaReady: Bool
    public var capabilities: [String]
    public var permissions: CuaPermissionStatus?
    public var localToolPermission: String?

    public init(
        id: String,
        label: String,
        hostname: String? = nil,
        platform: String = "darwin",
        connected: Bool = false,
        cuaReady: Bool = false,
        capabilities: [String] = [],
        permissions: CuaPermissionStatus? = nil,
        localToolPermission: String? = nil
    ) {
        self.id = id
        self.label = label
        self.hostname = hostname
        self.platform = platform
        self.connected = connected
        self.cuaReady = cuaReady
        self.capabilities = capabilities
        self.permissions = permissions
        self.localToolPermission = localToolPermission
    }

    public init?(json: JSONValue) {
        guard let id = json["id"]?.text, !id.isEmpty else { return nil }
        let perms = json["permissions"].map { CuaPermissionStatus(json: $0) }
        let caps = json["capabilities"]?.array?.compactMap(\.string) ?? []
        let ready = json["cuaReady"]?.bool ?? json["cuaEnabled"]?.bool ?? caps.contains("cua")
        self.init(
            id: id,
            label: json["label"]?.text ?? json["hostname"]?.text ?? id,
            hostname: json["hostname"]?.text,
            platform: json["platform"]?.text ?? "darwin",
            connected: json["connected"]?.bool ?? false,
            cuaReady: ready,
            capabilities: caps,
            permissions: perms,
            localToolPermission: json["localToolPermission"]?.text
        )
    }
}

// MARK: - Avatar Generation DTOs (Round 7)

public struct AvatarGenerateSuccess: Sendable, Hashable, Codable {
    public var imageData: String?
    public var mimeType: String?

    public init(imageData: String? = nil, mimeType: String? = nil) {
        self.imageData = imageData
        self.mimeType = mimeType
    }

    public init?(json: JSONValue) {
        guard json.object != nil else { return nil }
        self.init(imageData: json["imageData"]?.text, mimeType: json["mimeType"]?.text)
    }
}

public struct AvatarGenerateError: Sendable, Hashable, Codable {
    public var error: String?
    public var modelRestricted: Bool
    public var contentSafetyBlocked: Bool
    public var providerStatusCode: Int?
    public var code: String?

    public init(
        error: String? = nil,
        modelRestricted: Bool = false,
        contentSafetyBlocked: Bool = false,
        providerStatusCode: Int? = nil,
        code: String? = nil
    ) {
        self.error = error
        self.modelRestricted = modelRestricted
        self.contentSafetyBlocked = contentSafetyBlocked
        self.providerStatusCode = providerStatusCode
        self.code = code
    }
}

public struct AvatarGenerateResponse: Sendable, Hashable, Codable {
    public var imageBase64: String?
    public var dataUrl: String?
    public var success: AvatarGenerateSuccess?
    public var error: JSONValue?

    public init(
        imageBase64: String? = nil,
        dataUrl: String? = nil,
        success: AvatarGenerateSuccess? = nil,
        error: JSONValue? = nil
    ) {
        self.imageBase64 = imageBase64
        self.dataUrl = dataUrl
        self.success = success
        self.error = error
    }

    public var parsedError: AvatarGenerateError? {
        guard let err = error, !err.isNull else { return nil }
        if let str = err.text, !str.isEmpty {
            return AvatarGenerateError(error: str)
        }
        if err.object != nil {
            return AvatarGenerateError(
                error: err["error"]?.text ?? err["message"]?.text,
                modelRestricted: err["modelRestricted"]?.bool ?? false,
                contentSafetyBlocked: err["contentSafetyBlocked"]?.bool ?? false,
                providerStatusCode: err["providerStatusCode"]?.int,
                code: err["code"]?.text
            )
        }
        return nil
    }

    public var resolvedImageBase64: String? {
        if let img = success?.imageData, !img.isEmpty { return img }
        if let b64 = imageBase64, !b64.isEmpty { return b64 }
        if let du = dataUrl, let range = du.range(of: "base64,") {
            let tail = String(du[range.upperBound...])
            if !tail.isEmpty { return tail }
        }
        return nil
    }

    public var resolvedMimeType: String {
        if let mime = success?.mimeType, !mime.isEmpty { return mime }
        if let du = dataUrl, du.hasPrefix("data:"),
           let semi = du.firstIndex(of: ";") {
            let start = du.index(du.startIndex, offsetBy: 5)
            if start < semi {
                let mime = String(du[start..<semi])
                if !mime.isEmpty { return mime }
            }
        }
        return "image/png"
    }

    public var errorMessage: String? { parsedError?.error }
    public var isModelRestricted: Bool { parsedError?.modelRestricted ?? false }
    public var isContentSafetyBlocked: Bool { parsedError?.contentSafetyBlocked ?? false }

    public func normalized() -> AvatarGenerateResponse {
        let b64 = resolvedImageBase64
        if (imageBase64 == nil || imageBase64?.isEmpty == true), let b64, !b64.isEmpty {
            return AvatarGenerateResponse(imageBase64: b64, dataUrl: dataUrl, success: success, error: error)
        }
        return self
    }

    public init(json: JSONValue) {
        self.init(
            imageBase64: json["imageBase64"]?.text,
            dataUrl: json["dataUrl"]?.text,
            success: json["success"].flatMap(AvatarGenerateSuccess.init(json:)),
            error: json["error"]
        )
    }

    enum CodingKeys: String, CodingKey {
        case imageBase64, dataUrl, success, error
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(
            imageBase64: try c.decodeIfPresent(String.self, forKey: .imageBase64),
            dataUrl: try c.decodeIfPresent(String.self, forKey: .dataUrl),
            success: try c.decodeIfPresent(AvatarGenerateSuccess.self, forKey: .success),
            error: try c.decodeIfPresent(JSONValue.self, forKey: .error)
        )
    }
}

// MARK: - Voice Call Options, Preferences, Replay & Receipts (Round 7)

public struct VoiceSessionResponse: Sendable, Hashable, Codable {
    public var clientSecret: String
    public var websocketUrl: String
    public var model: String
    public var expiresAtUnixSeconds: Double

    public init(clientSecret: String = "", websocketUrl: String = "", model: String = "", expiresAtUnixSeconds: Double = 0) {
        self.clientSecret = clientSecret
        self.websocketUrl = websocketUrl
        self.model = model
        self.expiresAtUnixSeconds = expiresAtUnixSeconds
    }

    public init(json: JSONValue) {
        self.init(
            clientSecret: json["clientSecret"]?.string ?? "",
            websocketUrl: json["websocketUrl"]?.string ?? "",
            model: json["model"]?.string ?? "",
            expiresAtUnixSeconds: json["expiresAtUnixSeconds"]?.double ?? 0
        )
    }
}

public struct SpeedRange: Sendable, Hashable, Codable {
    public var min: Double
    public var max: Double
    public var `default`: Double

    public init(min: Double = 0.5, max: Double = 2.0, default defaultVal: Double = 1.0) {
        self.min = min
        self.max = max
        self.default = defaultVal
    }

    public init(json: JSONValue) {
        self.init(
            min: json["min"]?.double ?? 0.5,
            max: json["max"]?.double ?? 2.0,
            default: json["default"]?.double ?? 1.0
        )
    }

    enum CodingKeys: String, CodingKey {
        case min, max, `default`
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(
            min: try c.decodeIfPresent(Double.self, forKey: .min) ?? 0.5,
            max: try c.decodeIfPresent(Double.self, forKey: .max) ?? 2.0,
            default: try c.decodeIfPresent(Double.self, forKey: .default) ?? 1.0
        )
    }
}

public struct VoiceOption: Sendable, Hashable, Codable, Identifiable {
    public var id: String
    public var name: String
    public var language: String?
    public var previewText: String?

    public init(id: String, name: String, language: String? = nil, previewText: String? = nil) {
        self.id = id
        self.name = name
        self.language = language
        self.previewText = previewText
    }

    public init?(json: JSONValue) {
        guard let id = json["id"]?.text, !id.isEmpty else { return nil }
        self.init(
            id: id,
            name: json["name"]?.text ?? id,
            language: json["language"]?.text,
            previewText: json["previewText"]?.text
        )
    }
}

public struct VoiceOptionsResponse: Sendable, Hashable, Codable {
    public var enabled: Bool
    public var automatic: Bool
    public var voices: [VoiceOption]
    public var speed: SpeedRange
    public var speeds: [Double]

    public init(
        enabled: Bool = true,
        automatic: Bool = true,
        voices: [VoiceOption] = [],
        speed: SpeedRange = SpeedRange(),
        speeds: [Double] = [0.75, 1.0, 1.25, 1.5]
    ) {
        self.enabled = enabled
        self.automatic = automatic
        self.voices = voices
        self.speed = speed
        self.speeds = speeds
    }

    public init(json: JSONValue) {
        let speedObj = json["speed"].map(SpeedRange.init(json:)) ?? SpeedRange()
        let parsedSpeeds = json["speeds"]?.array?.compactMap(\.double) ?? [0.75, 1.0, 1.25, 1.5]
        let parsedVoices = (json["voices"]?.array ?? []).compactMap(VoiceOption.init(json:))
        self.init(
            enabled: json["enabled"]?.bool ?? true,
            automatic: json["automatic"]?.bool ?? true,
            voices: parsedVoices,
            speed: speedObj,
            speeds: parsedSpeeds
        )
    }

    enum CodingKeys: String, CodingKey {
        case enabled, automatic, voices, speed, speeds
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(
            enabled: try c.decodeIfPresent(Bool.self, forKey: .enabled) ?? true,
            automatic: try c.decodeIfPresent(Bool.self, forKey: .automatic) ?? true,
            voices: try c.decodeIfPresent([VoiceOption].self, forKey: .voices) ?? [],
            speed: try c.decodeIfPresent(SpeedRange.self, forKey: .speed) ?? SpeedRange(),
            speeds: try c.decodeIfPresent([Double].self, forKey: .speeds) ?? [0.75, 1.0, 1.25, 1.5]
        )
    }
}

public struct VoicePreference: Sendable, Hashable, Codable {
    public var id: String?
    public var voiceId: String?
    public var speed: Double?

    public var resolvedId: String? {
        if let id = id?.trimmingCharacters(in: .whitespacesAndNewlines), !id.isEmpty { return id }
        if let voiceId = voiceId?.trimmingCharacters(in: .whitespacesAndNewlines), !voiceId.isEmpty { return voiceId }
        return nil
    }

    public init(id: String? = nil, voiceId: String? = nil, speed: Double? = nil) {
        self.id = id
        self.voiceId = voiceId
        self.speed = speed
    }

    public init(json: JSONValue) {
        self.init(
            id: json["id"]?.text,
            voiceId: json["voiceId"]?.text,
            speed: json["speed"]?.double
        )
    }
}

public struct VoicePreferenceResponse: Sendable, Hashable, Codable {
    public var ok: Bool
    public var applied: Bool
    public var voice: VoicePreference?

    public init(ok: Bool = true, applied: Bool = false, voice: VoicePreference? = nil) {
        self.ok = ok
        self.applied = applied
        self.voice = voice
    }

    public init(json: JSONValue) {
        self.init(
            ok: json["ok"]?.bool ?? true,
            applied: json["applied"]?.bool ?? false,
            voice: json["voice"].flatMap { $0.object != nil ? VoicePreference(json: $0) : nil }
        )
    }

    enum CodingKeys: String, CodingKey {
        case ok, applied, voice
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(
            ok: try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true,
            applied: try c.decodeIfPresent(Bool.self, forKey: .applied) ?? false,
            voice: try c.decodeIfPresent(VoicePreference.self, forKey: .voice)
        )
    }
}

public struct VoiceReplayResponse: Sendable, Hashable, Codable {
    public var ok: Bool
    public var audioBase64: String?
    public var audio: String?
    public var mimeType: String
    public var cache: String?
    public var source: String?
    public var durationMs: Double?

    public var resolvedAudioBase64: String? {
        if let a = audioBase64?.trimmingCharacters(in: .whitespacesAndNewlines), !a.isEmpty { return a }
        if let a = audio?.trimmingCharacters(in: .whitespacesAndNewlines), !a.isEmpty { return a }
        return nil
    }

    public init(
        ok: Bool = true,
        audioBase64: String? = nil,
        audio: String? = nil,
        mimeType: String = "audio/wav",
        cache: String? = nil,
        source: String? = nil,
        durationMs: Double? = nil
    ) {
        self.ok = ok
        self.audioBase64 = audioBase64
        self.audio = audio
        self.mimeType = mimeType
        self.cache = cache
        self.source = source
        self.durationMs = durationMs
    }

    public init(json: JSONValue) {
        self.init(
            ok: json["ok"]?.bool ?? true,
            audioBase64: json["audioBase64"]?.text,
            audio: json["audio"]?.text,
            mimeType: json["mimeType"]?.text ?? "audio/wav",
            cache: json["cache"]?.text,
            source: json["source"]?.text,
            durationMs: json["durationMs"]?.double
        )
    }

    enum CodingKeys: String, CodingKey {
        case ok, audioBase64, audio, mimeType, cache, source, durationMs
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(
            ok: try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true,
            audioBase64: try c.decodeIfPresent(String.self, forKey: .audioBase64),
            audio: try c.decodeIfPresent(String.self, forKey: .audio),
            mimeType: try c.decodeIfPresent(String.self, forKey: .mimeType) ?? "audio/wav",
            cache: try c.decodeIfPresent(String.self, forKey: .cache),
            source: try c.decodeIfPresent(String.self, forKey: .source),
            durationMs: try c.decodeIfPresent(Double.self, forKey: .durationMs)
        )
    }
}

public struct VoiceCallTurn: Sendable, Hashable, Codable, Identifiable {
    public var id: String
    public var speaker: String
    public var text: String
    public var atMs: Double
    public var timestampMs: Double
    public var hasCachedAudio: Bool

    public var effectiveTimestampMs: Double {
        atMs > 0 ? atMs : timestampMs
    }

    public init(
        id: String = "",
        speaker: String = "assistant",
        text: String = "",
        atMs: Double = 0,
        timestampMs: Double = 0,
        hasCachedAudio: Bool = false
    ) {
        self.id = id
        self.speaker = speaker
        self.text = text
        self.atMs = atMs > 0 ? atMs : timestampMs
        self.timestampMs = timestampMs > 0 ? timestampMs : atMs
        self.hasCachedAudio = hasCachedAudio
    }

    public init?(json: JSONValue, fallbackId: String = "") {
        guard json.object != nil else { return nil }
        guard let text = json["text"]?.string ?? json["content"]?.string else { return nil }
        let at = json["atMs"]?.double ?? 0
        let ts = json["timestampMs"]?.double ?? at
        self.init(
            id: json["id"]?.text ?? fallbackId,
            speaker: json["speaker"]?.text ?? json["role"]?.text ?? "assistant",
            text: text,
            atMs: at,
            timestampMs: ts,
            hasCachedAudio: json["hasCachedAudio"]?.bool ?? false
        )
    }

    enum CodingKeys: String, CodingKey {
        case id, speaker, text, atMs, timestampMs, hasCachedAudio
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let at = try c.decodeIfPresent(Double.self, forKey: .atMs) ?? 0
        let ts = try c.decodeIfPresent(Double.self, forKey: .timestampMs) ?? at
        self.init(
            id: try c.decodeIfPresent(String.self, forKey: .id) ?? "",
            speaker: try c.decodeIfPresent(String.self, forKey: .speaker) ?? "assistant",
            text: try c.decodeIfPresent(String.self, forKey: .text) ?? "",
            atMs: at,
            timestampMs: ts,
            hasCachedAudio: try c.decodeIfPresent(Bool.self, forKey: .hasCachedAudio) ?? false
        )
    }
}

public struct VoiceCallRecord: Sendable, Hashable, Codable {
    public var callId: String
    public var durationMs: Double
    public var startedAtMs: Double
    public var endedAtMs: Double
    public var ending: String?
    public var description: String?
    public var summary: String?
    public var turns: [VoiceCallTurn]
    public var turnCount: Int?

    public init(
        callId: String = "",
        durationMs: Double = 0,
        startedAtMs: Double = 0,
        endedAtMs: Double = 0,
        ending: String? = nil,
        description: String? = nil,
        summary: String? = nil,
        turns: [VoiceCallTurn] = [],
        turnCount: Int? = nil
    ) {
        self.callId = callId
        self.durationMs = durationMs
        self.startedAtMs = startedAtMs
        self.endedAtMs = endedAtMs
        self.ending = ending
        self.description = description
        self.summary = summary
        self.turns = turns
        self.turnCount = turnCount
    }

    public init?(json: JSONValue, fallbackId: String = "") {
        guard json.object != nil else { return nil }
        let turnsArr = (json["turns"]?.array ?? []).enumerated().compactMap { idx, item in
            VoiceCallTurn(json: item, fallbackId: "\(fallbackId)-t\(idx)")
        }
        self.init(
            callId: json["callId"]?.text ?? json["id"]?.text ?? fallbackId,
            durationMs: json["durationMs"]?.double ?? 0,
            startedAtMs: json["startedAtMs"]?.double ?? 0,
            endedAtMs: json["endedAtMs"]?.double ?? 0,
            ending: json["ending"]?.text,
            description: json["description"]?.text,
            summary: json["summary"]?.text,
            turns: turnsArr,
            turnCount: json["turnCount"]?.int
        )
    }

    enum CodingKeys: String, CodingKey {
        case callId, durationMs, startedAtMs, endedAtMs, ending, description, summary, turns, turnCount
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(
            callId: try c.decodeIfPresent(String.self, forKey: .callId) ?? "",
            durationMs: try c.decodeIfPresent(Double.self, forKey: .durationMs) ?? 0,
            startedAtMs: try c.decodeIfPresent(Double.self, forKey: .startedAtMs) ?? 0,
            endedAtMs: try c.decodeIfPresent(Double.self, forKey: .endedAtMs) ?? 0,
            ending: try c.decodeIfPresent(String.self, forKey: .ending),
            description: try c.decodeIfPresent(String.self, forKey: .description),
            summary: try c.decodeIfPresent(String.self, forKey: .summary),
            turns: try c.decodeIfPresent([VoiceCallTurn].self, forKey: .turns) ?? [],
            turnCount: try c.decodeIfPresent(Int.self, forKey: .turnCount)
        )
    }
}

public struct VoiceCallReceipt: Sendable, Hashable, Codable, Identifiable {
    public var id: String { entryId.isEmpty ? callId : entryId }
    public var entryId: String
    public var callId: String
    public var durationMs: Double
    public var startedAtMs: Double
    public var endedAtMs: Double
    public var ending: String?
    public var summary: String?
    public var turns: [VoiceCallTurn]
    public var turnCount: Int?

    public init(
        entryId: String,
        callId: String,
        durationMs: Double,
        startedAtMs: Double,
        endedAtMs: Double,
        ending: String? = nil,
        summary: String? = nil,
        turns: [VoiceCallTurn] = [],
        turnCount: Int? = nil
    ) {
        self.entryId = entryId
        self.callId = callId
        self.durationMs = durationMs
        self.startedAtMs = startedAtMs
        self.endedAtMs = endedAtMs
        self.ending = ending
        self.summary = summary
        self.turns = turns
        self.turnCount = turnCount
    }
}

public struct RecordVoiceCallResponse: Sendable, Hashable, Codable {
    public var ok: Bool
    public var callId: String?
    public var entryId: String?

    public init(ok: Bool = true, callId: String? = nil, entryId: String? = nil) {
        self.ok = ok
        self.callId = callId
        self.entryId = entryId
    }

    public init(json: JSONValue) {
        self.init(
            ok: json["ok"]?.bool ?? true,
            callId: json["callId"]?.text,
            entryId: json["entryId"]?.text
        )
    }
}

