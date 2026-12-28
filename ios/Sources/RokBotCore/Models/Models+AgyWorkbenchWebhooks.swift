import Foundation

// MARK: - AGY Remote & Coding Workbench DTOs

public struct AgyCaffeinateStatus: Sendable, Hashable {
    public var enabled: Bool
    public var pid: Int?
    public var since: Double?

    public init(enabled: Bool = false, pid: Int? = nil, since: Double? = nil) {
        self.enabled = enabled
        self.pid = pid
        self.since = since
    }

    public init(json: JSONValue?) {
        self.enabled = json?["enabled"]?.bool ?? false
        self.pid = json?["pid"]?.int
        self.since = json?["since"]?.double
    }
}

public struct AgyMachineInfo: Sendable, Hashable, Identifiable {
    public var id: String { machineId }
    public var machineId: String
    public var label: String
    public var platform: String
    public var hubOnline: Bool
    public var hubPort: Int?
    public var caffeinate: AgyCaffeinateStatus

    public init(
        machineId: String,
        label: String,
        platform: String = "",
        hubOnline: Bool = false,
        hubPort: Int? = nil,
        caffeinate: AgyCaffeinateStatus = AgyCaffeinateStatus()
    ) {
        self.machineId = machineId
        self.label = label
        self.platform = platform
        self.hubOnline = hubOnline
        self.hubPort = hubPort
        self.caffeinate = caffeinate
    }

    public init?(json: JSONValue) {
        guard let mid = json["machineId"]?.text, !mid.isEmpty else { return nil }
        self.machineId = mid
        self.label = json["label"]?.text ?? mid
        self.platform = json["platform"]?.text ?? ""
        self.hubOnline = json["hubOnline"]?.bool ?? false
        self.hubPort = json["hubPort"]?.int
        self.caffeinate = AgyCaffeinateStatus(json: json["caffeinate"])
    }
}

public struct AgyLanPortItem: Sendable, Hashable, Identifiable {
    public var id: Int { port }
    public var port: Int
    public var title: String?
    public var process: String?
    public var url: String?

    public init(port: Int, title: String? = nil, process: String? = nil, url: String? = nil) {
        self.port = port
        self.title = title
        self.process = process
        self.url = url
    }

    public init?(json: JSONValue) {
        guard let p = json["port"]?.int, p > 0 else { return nil }
        self.port = p
        self.title = json["title"]?.text ?? json["label"]?.text
        self.process = json["process"]?.text ?? json["command"]?.text
        self.url = json["url"]?.text
    }
}

public struct WorkbenchLaunchParams: Sendable, Hashable {
    public var tabId: String?
    public var machineId: String?
    public var conversationId: String?
    public var projectId: String?
    public var subPath: String?
    public var prompt: String?

    public init(
        tabId: String? = nil,
        machineId: String? = nil,
        conversationId: String? = nil,
        projectId: String? = nil,
        subPath: String? = nil,
        prompt: String? = nil
    ) {
        self.tabId = tabId
        self.machineId = machineId
        self.conversationId = conversationId
        self.projectId = projectId
        self.subPath = subPath
        self.prompt = prompt
    }
}

public struct WorkbenchProxyMachineInfo: Sendable, Hashable, Identifiable {
    public var id: String { machineId }
    public var machineId: String
    public var label: String
    public var platform: String
    public var hubOnline: Bool
    public var runningCount: Int
    public var waitingCount: Int
    public var transport: String

    public init(
        machineId: String,
        label: String,
        platform: String = "",
        hubOnline: Bool = true,
        runningCount: Int = 0,
        waitingCount: Int = 0,
        transport: String = "tunnel"
    ) {
        self.machineId = machineId
        self.label = label
        self.platform = platform
        self.hubOnline = hubOnline
        self.runningCount = runningCount
        self.waitingCount = waitingCount
        self.transport = transport
    }

    public init?(json: JSONValue) {
        guard let mid = json["machineId"]?.text, !mid.isEmpty else { return nil }
        self.machineId = mid
        self.label = json["label"]?.text ?? mid
        self.platform = json["platform"]?.text ?? ""
        self.hubOnline = json["hubOnline"]?.bool ?? true
        self.runningCount = json["runningCount"]?.int ?? 0
        self.waitingCount = json["waitingCount"]?.int ?? 0
        self.transport = json["transport"]?.text ?? "tunnel"
    }
}

public struct WorkbenchMachineInfo: Sendable, Hashable, Identifiable {
    public var id: String { machineId }
    public var machineId: String
    public var label: String
    public var platform: String
    public var source: String
    public var online: Bool

    public init(machineId: String, label: String, platform: String = "", source: String = "host", online: Bool = true) {
        self.machineId = machineId
        self.label = label
        self.platform = platform
        self.source = source
        self.online = online
    }

    public init?(json: JSONValue) {
        guard let mid = json["machineId"]?.text, !mid.isEmpty else { return nil }
        self.machineId = mid
        self.label = json["label"]?.text ?? mid
        self.platform = json["platform"]?.text ?? ""
        self.source = json["source"]?.text ?? "host"
        self.online = json["online"]?.bool ?? true
    }
}

public struct WorkbenchModelOption: Sendable, Hashable, Identifiable {
    public var id: String
    public var name: String
    public var isDefault: Bool

    public init(id: String, name: String, isDefault: Bool = false) {
        self.id = id
        self.name = name
        self.isDefault = isDefault
    }

    public init?(json: JSONValue) {
        guard let id = json["id"]?.text, !id.isEmpty else { return nil }
        self.id = id
        self.name = json["name"]?.text ?? id
        self.isDefault = json["isDefault"]?.bool ?? false
    }
}

public struct WorkbenchEngineInfo: Sendable, Hashable, Identifiable {
    public var id: String
    public var name: String
    public var available: Bool
    public var executable: String?
    public var defaultModel: String?
    public var defaultEffort: String?
    public var models: [WorkbenchModelOption]

    public init(
        id: String,
        name: String,
        available: Bool,
        executable: String? = nil,
        defaultModel: String? = nil,
        defaultEffort: String? = nil,
        models: [WorkbenchModelOption] = []
    ) {
        self.id = id
        self.name = name
        self.available = available
        self.executable = executable
        self.defaultModel = defaultModel
        self.defaultEffort = defaultEffort
        self.models = models
    }

    public init?(json: JSONValue) {
        guard let id = json["id"]?.text, !id.isEmpty else { return nil }
        self.id = id
        self.name = json["name"]?.text ?? id
        self.available = json["available"]?.bool ?? false
        self.executable = json["executable"]?.text
        self.defaultModel = json["defaultModel"]?.text
        self.defaultEffort = json["defaultEffort"]?.text
        self.models = (json["models"]?.array ?? []).compactMap(WorkbenchModelOption.init(json:))
    }
}

public struct WorkbenchProject: Sendable, Hashable, Identifiable {
    public var id: String
    public var name: String
    public var path: String
    public var isGitRepo: Bool
    public var branch: String?
    public var addedAt: Double

    public init(id: String, name: String, path: String, isGitRepo: Bool, branch: String? = nil, addedAt: Double = 0) {
        self.id = id
        self.name = name
        self.path = path
        self.isGitRepo = isGitRepo
        self.branch = branch
        self.addedAt = addedAt
    }

    public init?(json: JSONValue) {
        guard let id = json["id"]?.text, !id.isEmpty,
              let path = json["path"]?.text else { return nil }
        self.id = id
        self.name = json["name"]?.text ?? path
        self.path = path
        self.isGitRepo = json["isGitRepo"]?.bool ?? false
        self.branch = json["branch"]?.text
        self.addedAt = json["addedAt"]?.double ?? 0
    }
}

public struct WorkbenchItem: Sendable, Hashable, Identifiable {
    public var id: String
    public var kind: String
    public var text: String
    public var title: String?
    public var status: String?
    public var command: String?
    public var exitCode: Int?
    public var approvalId: String?
    public var approvalDecision: String?
    public var createdAt: Double

    public init(
        id: String,
        kind: String,
        text: String,
        title: String? = nil,
        status: String? = nil,
        command: String? = nil,
        exitCode: Int? = nil,
        approvalId: String? = nil,
        approvalDecision: String? = nil,
        createdAt: Double = 0
    ) {
        self.id = id
        self.kind = kind
        self.text = text
        self.title = title
        self.status = status
        self.command = command
        self.exitCode = exitCode
        self.approvalId = approvalId
        self.approvalDecision = approvalDecision
        self.createdAt = createdAt
    }

    public init?(json: JSONValue) {
        guard let id = json["id"]?.text, !id.isEmpty else { return nil }
        self.id = id
        self.kind = json["kind"]?.text ?? "system"
        self.text = json["text"]?.text ?? ""
        self.title = json["title"]?.text
        self.status = json["status"]?.text
        self.command = json["command"]?.text
        self.exitCode = json["exitCode"]?.int
        self.approvalId = json["approvalId"]?.text
        self.approvalDecision = json["approvalDecision"]?.text
        self.createdAt = json["createdAt"]?.double ?? 0
    }
}

public struct WorkbenchApprovalRequest: Sendable, Hashable, Identifiable {
    public var id: String
    public var threadId: String
    public var kind: String
    public var title: String
    public var detail: String
    public var command: String?
    public var filePath: String?
    public var cwd: String?
    public var createdAt: Double

    public init?(json: JSONValue) {
        guard let id = json["id"]?.text, !id.isEmpty,
              let threadId = json["threadId"]?.text else { return nil }
        self.id = id
        self.threadId = threadId
        self.kind = json["kind"]?.text ?? "command"
        self.title = json["title"]?.text ?? ""
        self.detail = json["detail"]?.text ?? ""
        self.command = json["command"]?.text
        self.filePath = json["filePath"]?.text
        self.cwd = json["cwd"]?.text
        self.createdAt = json["createdAt"]?.double ?? 0
    }
}

public struct WorkbenchThread: Sendable, Hashable, Identifiable {
    public var id: String
    public var projectId: String
    public var title: String
    public var cwd: String
    public var worktreePath: String?
    public var branch: String?
    public var engine: String
    public var model: String?
    public var effort: String?
    public var permissionMode: String
    public var externalSessionId: String?
    public var status: String
    public var items: [WorkbenchItem]
    public var pendingApprovals: [WorkbenchApprovalRequest]
    public var createdAt: Double
    public var updatedAt: Double

    public init?(json: JSONValue) {
        guard let id = json["id"]?.text, !id.isEmpty,
              let projectId = json["projectId"]?.text else { return nil }
        self.id = id
        self.projectId = projectId
        self.title = json["title"]?.text ?? id
        self.cwd = json["cwd"]?.text ?? ""
        self.worktreePath = json["worktreePath"]?.text
        self.branch = json["branch"]?.text
        self.engine = json["engine"]?.text ?? "codex"
        self.model = json["model"]?.text
        self.effort = json["effort"]?.text
        self.permissionMode = json["permissionMode"]?.text ?? "acceptEdits"
        self.externalSessionId = json["externalSessionId"]?.text
        self.status = json["status"]?.text ?? "idle"
        self.items = (json["items"]?.array ?? []).compactMap(WorkbenchItem.init(json:))
        self.pendingApprovals = (json["pendingApprovals"]?.array ?? []).compactMap(WorkbenchApprovalRequest.init(json:))
        self.createdAt = json["createdAt"]?.double ?? 0
        self.updatedAt = json["updatedAt"]?.double ?? 0
    }

    public mutating func applyPatch(json: JSONValue) {
        if let v = json["title"]?.text { title = v }
        if let v = json["status"]?.text { status = v }
        if let v = json["engine"]?.text { engine = v }
        if let v = json["model"]?.text { model = v.isEmpty ? nil : v }
        if let v = json["effort"]?.text { effort = v.isEmpty ? nil : v }
        if let v = json["permissionMode"]?.text { permissionMode = v }
        if let v = json["externalSessionId"]?.text { externalSessionId = v }
        if let arr = json["pendingApprovals"]?.array {
            pendingApprovals = arr.compactMap(WorkbenchApprovalRequest.init(json:))
        }
        if let v = json["updatedAt"]?.double { updatedAt = v }
    }
}

public struct WorkbenchDiffFile: Sendable, Hashable, Identifiable {
    public var id: String { path }
    public var path: String
    public var status: String
    public var additions: Int
    public var deletions: Int
    public var patch: String

    public init(path: String, status: String, additions: Int, deletions: Int, patch: String) {
        self.path = path
        self.status = status
        self.additions = additions
        self.deletions = deletions
        self.patch = patch
    }

    public init?(json: JSONValue) {
        guard let path = json["path"]?.text, !path.isEmpty else { return nil }
        self.path = path
        self.status = json["status"]?.text ?? "M"
        self.additions = json["additions"]?.int ?? 0
        self.deletions = json["deletions"]?.int ?? 0
        self.patch = json["patch"]?.text ?? ""
    }
}

public struct WorkbenchSnapshot: Sendable {
    public var machineId: String?
    public var engines: [WorkbenchEngineInfo]
    public var projects: [WorkbenchProject]
    public var threads: [WorkbenchThread]

    public init(
        machineId: String? = nil,
        engines: [WorkbenchEngineInfo] = [],
        projects: [WorkbenchProject] = [],
        threads: [WorkbenchThread] = []
    ) {
        self.machineId = machineId
        self.engines = engines
        self.projects = projects
        self.threads = threads
    }

    public init(json: JSONValue) {
        self.machineId = json["machineId"]?.text
        self.engines = (json["engines"]?.array ?? []).compactMap(WorkbenchEngineInfo.init(json:))
        self.projects = (json["projects"]?.array ?? []).compactMap(WorkbenchProject.init(json:))
        self.threads = (json["threads"]?.array ?? []).compactMap(WorkbenchThread.init(json:))
    }
}

public struct WorkbenchEvent: Sendable {
    public var type: String
    public var threadId: String
    public var threadPatch: JSONValue?
    public var item: WorkbenchItem?
    public var itemId: String?
    public var delta: String?
    public var approval: WorkbenchApprovalRequest?
    public var approvalId: String?
    public var decision: String?
    public var status: String?
    public var error: String?

    public init?(json: JSONValue) {
        guard let type = json["type"]?.text,
              let threadId = json["threadId"]?.text, !threadId.isEmpty else { return nil }
        self.type = type
        self.threadId = threadId
        self.threadPatch = json["thread"]
        self.item = json["item"].flatMap(WorkbenchItem.init(json:))
        self.itemId = json["itemId"]?.text
        self.delta = json["delta"]?.text
        self.approval = json["approval"].flatMap(WorkbenchApprovalRequest.init(json:))
        self.approvalId = json["approvalId"]?.text
        self.decision = json["decision"]?.text
        self.status = json["status"]?.text
        self.error = json["error"]?.text
    }
}

public struct WorkbenchBrowseEntry: Sendable, Hashable, Identifiable {
    public var id: String { path }
    public var name: String
    public var path: String
    public var isGitRepo: Bool

    public init?(json: JSONValue) {
        guard let name = json["name"]?.text,
              let path = json["path"]?.text else { return nil }
        self.name = name
        self.path = path
        self.isGitRepo = json["isGitRepo"]?.bool ?? false
    }
}

public struct WorkbenchBrowseResult: Sendable {
    public var path: String
    public var parent: String
    public var entries: [WorkbenchBrowseEntry]

    public init(json: JSONValue) {
        self.path = json["path"]?.text ?? ""
        self.parent = json["parent"]?.text ?? ""
        self.entries = (json["entries"]?.array ?? []).compactMap(WorkbenchBrowseEntry.init(json:))
    }
}

// MARK: - Free Model Presets DTOs (Round 16)

public struct FreeModelPreset: Sendable, Identifiable, Hashable {
    public var id: String
    public var name: String
    public var apiFormat: String
    public var baseUrl: String
    public var requiresKey: Bool
    public var models: [String]
    public var badge: String
    public var description: String
    public var descriptionZh: String
    public var docsUrl: String

    public init(
        id: String,
        name: String,
        apiFormat: String = "openai",
        baseUrl: String,
        requiresKey: Bool,
        models: [String],
        badge: String,
        description: String,
        descriptionZh: String,
        docsUrl: String = ""
    ) {
        self.id = id
        self.name = name
        self.apiFormat = apiFormat
        self.baseUrl = baseUrl
        self.requiresKey = requiresKey
        self.models = models
        self.badge = badge
        self.description = description
        self.descriptionZh = descriptionZh
        self.docsUrl = docsUrl
    }

    public init?(json: JSONValue) {
        guard let id = json["id"]?.text, !id.isEmpty,
              let name = json["name"]?.text else { return nil }
        self.init(
            id: id,
            name: name,
            apiFormat: json["apiFormat"]?.text ?? "openai",
            baseUrl: json["baseUrl"]?.text ?? "",
            requiresKey: json["requiresKey"]?.bool ?? true,
            models: (json["models"]?.array ?? []).compactMap(\.text),
            badge: json["badge"]?.text ?? "",
            description: json["description"]?.text ?? "",
            descriptionZh: json["descriptionZh"]?.text ?? json["description"]?.text ?? "",
            docsUrl: json["docsUrl"]?.text ?? ""
        )
    }

    public var localizedDescription: String {
        L10n.isChinese ? (descriptionZh.isEmpty ? description : descriptionZh) : (description.isEmpty ? descriptionZh : description)
    }
}

public struct QuickConnectResponse: Sendable {
    public var ok: Bool
    public var presetId: String
    public var providerId: String
    public var profileId: String
    public var profileIds: [String]
    public var defaultRouteChanged: Bool
    public var configured: Bool
    public var config: JSONValue?

    public init(json: JSONValue) {
        self.ok = json["ok"]?.bool ?? true
        self.presetId = json["presetId"]?.text ?? ""
        self.providerId = json["providerId"]?.text ?? ""
        self.profileId = json["profileId"]?.text ?? ""
        self.profileIds = (json["profileIds"]?.array ?? []).compactMap(\.text)
        self.defaultRouteChanged = json["defaultRouteChanged"]?.bool ?? false
        self.configured = json["configured"]?.bool ?? true
        self.config = json["config"]
    }
}

// MARK: - Webhook Manager DTOs (Round 16)

public struct WebhookRecord: Sendable, Identifiable, Hashable {
    public var id: String
    public var agentId: String?
    public var automationId: String?
    public var name: String
    public var direction: String // "inbound" | "outbound" | "both"
    public var targetUrl: String
    public var events: [String]
    public var enabled: Bool
    public var inboundUrl: String
    public var lastDeliveryAtMs: Double?
    public var lastStatus: Int?
    public var createdAtMs: Double

    public init?(json: JSONValue) {
        guard let id = json["id"]?.text, !id.isEmpty else { return nil }
        self.id = id
        self.agentId = json["agentId"]?.text
        self.automationId = json["automationId"]?.text
        self.name = json["name"]?.text ?? id
        self.direction = json["direction"]?.text ?? "both"
        self.targetUrl = json["targetUrl"]?.string ?? ""
        self.events = (json["events"]?.array ?? []).compactMap(\.text)
        self.enabled = json["enabled"]?.bool ?? true
        self.inboundUrl = json["inboundUrl"]?.text ?? "/webhooks/trigger/\(id)"
        self.lastDeliveryAtMs = json["lastDeliveryAtMs"]?.double
        self.lastStatus = json["lastStatus"]?.int
        self.createdAtMs = json["createdAtMs"]?.double ?? 0
    }
}

public struct WebhookDeliveryLog: Sendable, Identifiable, Hashable {
    public var id: String
    public var webhookId: String
    public var statusCode: Int
    public var ok: Bool
    public var sourceIp: String?
    public var signatureValid: Bool?
    public var latencyMs: Int?
    public var error: String?
    public var payloadJson: String?
    public var receivedAtMs: Double

    public init?(json: JSONValue) {
        guard let id = json["id"]?.text, !id.isEmpty else { return nil }
        self.id = id
        self.webhookId = json["webhookId"]?.text ?? ""
        self.statusCode = json["statusCode"]?.int ?? 0
        self.ok = json["ok"]?.bool ?? false
        self.sourceIp = json["sourceIp"]?.text
        self.signatureValid = json["signatureValid"]?.bool
        self.latencyMs = json["latencyMs"]?.int
        self.error = json["error"]?.text
        self.payloadJson = json["payloadJson"]?.string
        self.receivedAtMs = json["receivedAtMs"]?.double ?? 0
    }
}

public struct WebhookCreateResult: Sendable {
    public var webhook: WebhookRecord
    public var secret: String?

    public init?(json: JSONValue) {
        guard let whJson = json["webhook"], let wh = WebhookRecord(json: whJson) else { return nil }
        self.webhook = wh
        self.secret = json["secret"]?.text
    }
}

