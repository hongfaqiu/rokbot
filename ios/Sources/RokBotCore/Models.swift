import Foundation

// MARK: - Agent summary (API_CONTRACT §2.2)

public struct PendingAction: Sendable, Hashable, Codable {
    public enum Kind: String, Sendable, Codable { case question, approval }
    public var kind: Kind
    public var since: Double
    public var entryId: String?

    public init(kind: Kind, since: Double, entryId: String?) {
        self.kind = kind
        self.since = since
        self.entryId = entryId
    }
}

public struct AgentProgressStep: Sendable, Hashable, Codable, Identifiable {
    public var id: String
    public var title: String
    public var detail: String?
    public var status: String

    public init(id: String, title: String, detail: String? = nil, status: String = "pending") {
        self.id = id
        self.title = title
        self.detail = detail
        self.status = status
    }

    public init?(json: JSONValue, index: Int) {
        let label = json["title"]?.text ?? json["label"]?.text ?? json["name"]?.text ?? json["text"]?.text ?? json["summary"]?.text
        guard let label, !label.isEmpty else { return nil }
        self.id = json["id"]?.text ?? "step-\(index)"
        self.title = label
        self.detail = json["detail"]?.text ?? json["subtitle"]?.text ?? json["statusText"]?.text
        let rawStatus = json["status"]?.text?.lowercased()
        if let rawStatus, !rawStatus.isEmpty {
            self.status = rawStatus
        } else if json["done"]?.bool == true || json["completed"]?.bool == true {
            self.status = "done"
        } else {
            self.status = "pending"
        }
    }

    public var isDone: Bool {
        status == "done" || status == "completed" || status == "success"
    }

    public var isActive: Bool {
        status == "running" || status == "in_progress" || status == "in-progress" || status == "active"
    }

    public var isFailed: Bool {
        status == "failed" || status == "error" || status == "blocked"
    }
}

public struct AgentActiveProgressWorkerPreview: Sendable, Hashable, Codable, Identifiable {
    public var id: String
    public var title: String?
    public var activity: String?
    public var model: String?
    public var steps: Int?
    public var startedAtMs: Double?
    public var kind: String?

    public init(id: String, title: String? = nil, activity: String? = nil,
                model: String? = nil, steps: Int? = nil, startedAtMs: Double? = nil,
                kind: String? = nil) {
        self.id = id
        self.title = title
        self.activity = activity
        self.model = model
        self.steps = steps
        self.startedAtMs = startedAtMs
        self.kind = kind
    }

    public init?(json: JSONValue, index: Int) {
        guard !json.isNull, json.object != nil else { return nil }
        let id = json["id"]?.text ?? "worker-\(index)"
        self.init(
            id: id,
            title: json["title"]?.text,
            activity: json["activity"]?.text,
            model: json["model"]?.text,
            steps: json["steps"]?.int,
            startedAtMs: json["startedAtMs"]?.double,
            kind: json["kind"]?.text
        )
    }
}

public struct AgentActiveProgress: Sendable, Hashable, Codable {
    public var title: String?
    public var summary: String?
    public var currentStep: String?
    public var phase: String?
    public var kind: String?
    public var lane: String?
    public var workerModel: String?
    public var done: Int
    public var total: Int
    public var open: Int
    public var blocked: Int
    public var runningWorkers: Int
    public var runningJobs: Int
    public var pendingApprovals: Int
    public var planStatus: String?
    public var planTitle: String?
    public var goalStatus: String?
    public var goalObjective: String?
    public var goalRound: Int?
    public var goalMaxRounds: Int?
    public var touchedFilesCount: Int
    public var lastVerificationPassed: Bool?
    public var liveStepIndex: Int?
    public var liveStepToolName: String?
    public var liveStepDetail: String?
    public var liveStepStartedAtMs: Double?
    public var steps: [AgentProgressStep]
    public var workersPreview: [AgentActiveProgressWorkerPreview]

    public init(title: String? = nil, summary: String? = nil, currentStep: String? = nil,
                phase: String? = nil, kind: String? = nil, lane: String? = nil,
                workerModel: String? = nil, done: Int = 0, total: Int = 0, open: Int = 0,
                blocked: Int = 0, runningWorkers: Int = 0, runningJobs: Int = 0,
                pendingApprovals: Int = 0, planStatus: String? = nil, planTitle: String? = nil,
                goalStatus: String? = nil, goalObjective: String? = nil,
                goalRound: Int? = nil, goalMaxRounds: Int? = nil,
                touchedFilesCount: Int = 0, lastVerificationPassed: Bool? = nil,
                liveStepIndex: Int? = nil, liveStepToolName: String? = nil,
                liveStepDetail: String? = nil, liveStepStartedAtMs: Double? = nil,
                steps: [AgentProgressStep] = [],
                workersPreview: [AgentActiveProgressWorkerPreview] = []) {
        self.title = title
        self.summary = summary
        self.currentStep = currentStep
        self.phase = phase
        self.kind = kind
        self.lane = lane
        self.workerModel = workerModel
        self.done = done
        self.total = total
        self.open = open
        self.blocked = blocked
        self.runningWorkers = runningWorkers
        self.runningJobs = runningJobs
        self.pendingApprovals = pendingApprovals
        self.planStatus = planStatus
        self.planTitle = planTitle
        self.goalStatus = goalStatus
        self.goalObjective = goalObjective
        self.goalRound = goalRound
        self.goalMaxRounds = goalMaxRounds
        self.touchedFilesCount = touchedFilesCount
        self.lastVerificationPassed = lastVerificationPassed
        self.liveStepIndex = liveStepIndex
        self.liveStepToolName = liveStepToolName
        self.liveStepDetail = liveStepDetail
        self.liveStepStartedAtMs = liveStepStartedAtMs
        self.steps = steps
        self.workersPreview = workersPreview
    }

    public init?(json: JSONValue) {
        guard !json.isNull, json.object != nil else { return nil }
        let title = json["title"]?.text
        let summary = json["summary"]?.text ?? json["text"]?.text
        let currentStep = json["currentStep"]?.text ?? json["step"]?.text
        let phase = json["phase"]?.text
        let kind = json["kind"]?.text
        let lane = json["lane"]?.text
        let workerModel = json["workerModel"]?.text
        let done = json["done"]?.int ?? json["completedCount"]?.int ?? 0
        let total = json["total"]?.int ?? json["totalCount"]?.int ?? 0
        let open = json["open"]?.int ?? 0
        let blocked = json["blocked"]?.int ?? 0
        let runningWorkers = json["runningWorkers"]?.int ?? 0
        let runningJobs = json["runningJobs"]?.int ?? 0
        let pendingApprovals = json["pendingApprovals"]?.int ?? 0
        let planStatus = json["planStatus"]?.text
        let planTitle = json["planTitle"]?.text
        let goalStatus = json["goalStatus"]?.text
        let goalObjective = json["goalObjective"]?.text
        let goalRound = json["goalRound"]?.int
        let goalMaxRounds = json["goalMaxRounds"]?.int
        let touchedFilesCount = json["touchedFilesCount"]?.int ?? 0
        let lastVerificationPassed = json["lastVerificationPassed"]?.bool
        let liveStepObj = json["liveStep"]
        let liveStepIndex = liveStepObj?["stepIndex"]?.int
        let liveStepToolName = liveStepObj?["toolName"]?.text
        let liveStepDetail = liveStepObj?["detail"]?.text
        let liveStepStartedAtMs = liveStepObj?["startedAtMs"]?.double
        let rawSteps = json["steps"]?.array ?? json["tasks"]?.array ?? json["items"]?.array ?? []
        let steps = rawSteps.enumerated().compactMap { AgentProgressStep(json: $1, index: $0) }
        let rawWorkers = json["workersPreview"]?.array ?? []
        let workersPreview = rawWorkers.enumerated().compactMap { AgentActiveProgressWorkerPreview(json: $1, index: $0) }
        let hasRichSignal = runningWorkers > 0 || runningJobs > 0 || !workersPreview.isEmpty || pendingApprovals > 0 ||
            planStatus != nil || goalStatus != nil || liveStepIndex != nil
        if title == nil && summary == nil && currentStep == nil && total == 0 && steps.isEmpty && !hasRichSignal {
            return nil
        }
        self.init(
            title: title,
            summary: summary,
            currentStep: currentStep,
            phase: phase,
            kind: kind,
            lane: lane,
            workerModel: workerModel,
            done: done,
            total: total,
            open: open,
            blocked: blocked,
            runningWorkers: runningWorkers,
            runningJobs: runningJobs,
            pendingApprovals: pendingApprovals,
            planStatus: planStatus,
            planTitle: planTitle,
            goalStatus: goalStatus,
            goalObjective: goalObjective,
            goalRound: goalRound,
            goalMaxRounds: goalMaxRounds,
            touchedFilesCount: touchedFilesCount,
            lastVerificationPassed: lastVerificationPassed,
            liveStepIndex: liveStepIndex,
            liveStepToolName: liveStepToolName,
            liveStepDetail: liveStepDetail,
            liveStepStartedAtMs: liveStepStartedAtMs,
            steps: steps,
            workersPreview: workersPreview
        )
    }

    public var headline: String {
        currentStep ?? title ?? summary ?? L10n.t("正在处理…", "Working…")
    }

    public var cardTitle: String {
        title ?? summary ?? currentStep ?? L10n.t("任务实时进度", "Live Task Progress")
    }

    public var progressFraction: Double? {
        if total > 0 {
            return min(1.0, max(0.0, Double(done) / Double(total)))
        }
        if !steps.isEmpty {
            let completed = steps.filter(\.isDone).count
            return Double(completed) / Double(steps.count)
        }
        return nil
    }
}

public struct SessionProjectionPlan: Sendable, Hashable, Codable {
    public var status: String?
    public var title: String?

    public init(status: String? = nil, title: String? = nil) {
        self.status = status
        self.title = title
    }

    public init?(json: JSONValue) {
        guard !json.isNull, json.object != nil else { return nil }
        self.init(status: json["status"]?.text, title: json["title"]?.text)
    }
}

public struct SessionProjectionGoal: Sendable, Hashable, Codable {
    public var status: String?
    public var objective: String?
    public var roundsCompleted: Int?
    public var maxRounds: Int?

    public init(status: String? = nil, objective: String? = nil,
                roundsCompleted: Int? = nil, maxRounds: Int? = nil) {
        self.status = status
        self.objective = objective
        self.roundsCompleted = roundsCompleted
        self.maxRounds = maxRounds
    }

    public init?(json: JSONValue) {
        guard !json.isNull, json.object != nil else { return nil }
        self.init(
            status: json["status"]?.text,
            objective: json["objective"]?.text,
            roundsCompleted: json["roundsCompleted"]?.int,
            maxRounds: json["maxRounds"]?.int
        )
    }
}

public struct SessionProjectionSubagent: Sendable, Hashable, Codable, Identifiable {
    public var id: String
    public var prompt: String?
    public var status: String?
    public var model: String?
    public var currentActivity: String?
    public var stepsCompleted: Int?
    public var startedAtMs: Double?

    public init(id: String, prompt: String? = nil, status: String? = nil,
                model: String? = nil, currentActivity: String? = nil,
                stepsCompleted: Int? = nil, startedAtMs: Double? = nil) {
        self.id = id
        self.prompt = prompt
        self.status = status
        self.model = model
        self.currentActivity = currentActivity
        self.stepsCompleted = stepsCompleted
        self.startedAtMs = startedAtMs
    }

    public init?(json: JSONValue, index: Int) {
        guard !json.isNull, json.object != nil else { return nil }
        let id = json["id"]?.text ?? "sub-\(index)"
        self.init(
            id: id,
            prompt: json["prompt"]?.text,
            status: json["status"]?.text,
            model: json["model"]?.text,
            currentActivity: json["currentActivity"]?.text,
            stepsCompleted: json["stepsCompleted"]?.int,
            startedAtMs: json["startedAtMs"]?.double
        )
    }
}

public struct SessionProjectionBackgroundJob: Sendable, Hashable, Codable, Identifiable {
    public var jobId: String
    public var command: String?
    public var status: String?
    public var startedAtMs: Double?

    public var id: String { jobId }

    public init(jobId: String, command: String? = nil, status: String? = nil, startedAtMs: Double? = nil) {
        self.jobId = jobId
        self.command = command
        self.status = status
        self.startedAtMs = startedAtMs
    }

    public init?(json: JSONValue, index: Int) {
        guard !json.isNull, json.object != nil else { return nil }
        let id = json["jobId"]?.text ?? json["id"]?.text ?? "job-\(index)"
        self.init(
            jobId: id,
            command: json["command"]?.text,
            status: json["status"]?.text,
            startedAtMs: json["startedAtMs"]?.double
        )
    }
}

public struct SessionProjection: Sendable, Hashable, Codable {
    public var version: Int
    public var agentId: String
    public var generatedAtMs: Double?
    public var isRunning: Bool
    public var plan: SessionProjectionPlan?
    public var goal: SessionProjectionGoal?
    public var touchedFilesCount: Int
    public var lastVerificationPassed: Bool?
    public var activeSubagents: [SessionProjectionSubagent]
    public var backgroundJobs: [SessionProjectionBackgroundJob]
    public var pendingApprovalsCount: Int
    public var fileSnapshotsCount: Int

    public init(version: Int = 1, agentId: String, generatedAtMs: Double? = nil,
                isRunning: Bool = false, plan: SessionProjectionPlan? = nil,
                goal: SessionProjectionGoal? = nil, touchedFilesCount: Int = 0,
                lastVerificationPassed: Bool? = nil,
                activeSubagents: [SessionProjectionSubagent] = [],
                backgroundJobs: [SessionProjectionBackgroundJob] = [],
                pendingApprovalsCount: Int = 0, fileSnapshotsCount: Int = 0) {
        self.version = version
        self.agentId = agentId
        self.generatedAtMs = generatedAtMs
        self.isRunning = isRunning
        self.plan = plan
        self.goal = goal
        self.touchedFilesCount = touchedFilesCount
        self.lastVerificationPassed = lastVerificationPassed
        self.activeSubagents = activeSubagents
        self.backgroundJobs = backgroundJobs
        self.pendingApprovalsCount = pendingApprovalsCount
        self.fileSnapshotsCount = fileSnapshotsCount
    }

    public init?(json: JSONValue) {
        let root = json["projection"] ?? json
        guard !root.isNull, root.object != nil else { return nil }
        let agentId = root["agentId"]?.text ?? ""
        let ws = root["workingState"]
        let touched = ws?["touchedFiles"]?.array?.count ?? 0
        let verifs = ws?["verifications"]?.array ?? []
        let lastVerifPassed = verifs.last?["passed"]?.bool
        let subagents = (root["activeSubagents"]?.array ?? []).enumerated().compactMap {
            SessionProjectionSubagent(json: $1, index: $0)
        }
        let jobs = (root["backgroundJobs"]?.array ?? []).enumerated().compactMap {
            SessionProjectionBackgroundJob(json: $1, index: $0)
        }
        self.init(
            version: root["version"]?.int ?? 1,
            agentId: agentId,
            generatedAtMs: root["generatedAtMs"]?.double,
            isRunning: root["status"]?["isRunning"]?.bool ?? false,
            plan: root["plan"].flatMap(SessionProjectionPlan.init(json:)),
            goal: root["goal"].flatMap(SessionProjectionGoal.init(json:)),
            touchedFilesCount: touched,
            lastVerificationPassed: lastVerifPassed,
            activeSubagents: subagents,
            backgroundJobs: jobs,
            pendingApprovalsCount: root["pendingApprovalsCount"]?.int ?? 0,
            fileSnapshotsCount: root["fileSnapshotsCount"]?.int ?? 0
        )
    }
}

/// A Bot or group row. Decoded leniently from the raw JSON so that unknown or
/// missing fields never break the roster.
public struct AgentSummary: Sendable, Hashable, Identifiable, Codable {
    public var id: String
    public var name: String
    public var title: String
    public var description: String
    public var avatarUrl: String?
    public var avatarDataUrl: String?
    public var avatarVersion: String?
    public var avatarColor: String?
    public var avatarShape: String?
    public var avatarStyle: BotAvatarStyle
    public var explicitAvatarStyle: BotAvatarStyle?
    public var createdAtMs: Double
    public var updatedAtMs: Double
    public var isRunning: Bool
    public var isComposingMessage: Bool
    public var lastEntryText: String?
    public var lastEntryAttachmentCount: Int
    public var lastEntryAttachmentKind: String?
    public var lastMessagePreview: String?
    public var lastMessagePreviewSource: String?
    public var lastMessageAuthorId: String?
    public var hasUnread: Bool
    public var unreadCount: Int
    public var lastViewedAt: Double
    public var lastActivityAt: Double
    public var lastMessageAt: Double?
    public var pendingAction: PendingAction?
    public var awaitingUserResponse: Bool
    public var awaitingSummary: String?
    public var notifyOnUpdatesEnabled: Bool
    public var isHiddenFromSidebar: Bool
    public var origin: String?
    public var isMainAgentFlag: Bool
    public var isGroup: Bool
    public var memberIds: [String]
    public var progressText: String?
    public var activeProgress: AgentActiveProgress?
    public var ownerUserId: String?
    public var ownerUsername: String?
    public var ownerDisplayName: String?

    public var isMain: Bool {
        isMainAgentFlag || id == "main" || origin == "system"
    }

    public init(id: String, name: String, title: String = "", description: String = "",
                isRunning: Bool = false, hasUnread: Bool = false, unreadCount: Int = 0,
                lastMessageAt: Double? = nil, lastViewedAt: Double = 0, isGroup: Bool = false,
                memberIds: [String] = [], pendingAction: PendingAction? = nil) {
        self.id = id
        self.name = name
        self.title = title
        self.description = description
        self.avatarUrl = nil
        self.avatarDataUrl = nil
        self.avatarVersion = nil
        self.avatarColor = nil
        self.avatarShape = nil
        self.avatarStyle = .defaultStyle
        self.explicitAvatarStyle = nil
        self.createdAtMs = 0
        self.updatedAtMs = 0
        self.isRunning = isRunning
        self.isComposingMessage = false
        self.lastEntryText = nil
        self.lastEntryAttachmentCount = 0
        self.lastEntryAttachmentKind = nil
        self.lastMessagePreview = nil
        self.lastMessagePreviewSource = nil
        self.lastMessageAuthorId = nil
        self.hasUnread = hasUnread
        self.unreadCount = unreadCount
        self.lastViewedAt = lastViewedAt
        self.lastActivityAt = 0
        self.lastMessageAt = lastMessageAt
        self.pendingAction = pendingAction
        self.awaitingUserResponse = false
        self.awaitingSummary = nil
        self.notifyOnUpdatesEnabled = false
        self.isHiddenFromSidebar = false
        self.origin = nil
        self.isMainAgentFlag = (id == "main")
        self.isGroup = isGroup
        self.memberIds = memberIds
        self.progressText = nil
        self.activeProgress = nil
        self.ownerUserId = nil
        self.ownerUsername = nil
        self.ownerDisplayName = nil
    }

    public init?(json: JSONValue) {
        guard let id = json["id"]?.string, !id.isEmpty else { return nil }
        self.init(id: id, name: json["name"]?.string ?? id)
        title = json["title"]?.string ?? ""
        description = json["description"]?.string ?? ""
        avatarUrl = json["avatarUrl"]?.text
        avatarDataUrl = json["avatarDataUrl"]?.text
        if let rawVer = json["avatarVersion"]?.string?.trimmingCharacters(in: .whitespacesAndNewlines),
           !rawVer.isEmpty,
           rawVer.lowercased() != "null" {
            avatarVersion = rawVer
        } else {
            avatarVersion = nil
        }
        avatarColor = json["avatarColor"]?.string
        avatarShape = json["avatarShape"]?.string
        let rawStyle = json["avatarStyle"]?.string
        explicitAvatarStyle = rawStyle.flatMap(BotAvatarStyle.init(rawValue:))
        avatarStyle = BotAvatarStyle.from(id: rawStyle)
        createdAtMs = json["createdAtMs"]?.double ?? json["createdAt"]?.double ?? 0
        updatedAtMs = json["updatedAtMs"]?.double ?? json["updatedAt"]?.double ?? 0
        isRunning = json["isRunning"]?.bool ?? false
        isComposingMessage = json["isComposingMessage"]?.bool ?? false
        if let last = json["lastEntry"], !last.isNull {
            if last["kind"]?.string == "attachment" {
                lastEntryAttachmentCount = last["count"]?.int ?? 1
                lastEntryAttachmentKind = last["kinds"]?[0]?["kind"]?.string
            } else {
                lastEntryText = last["text"]?.string
            }
        }
        lastMessagePreview = json["lastMessagePreview"]?.string
        lastMessagePreviewSource = json["lastMessagePreviewSource"]?.string
        lastMessageAuthorId = json["lastMessageAuthorId"]?.string
        hasUnread = json["hasUnread"]?.bool ?? false
        unreadCount = json["unreadCount"]?.int ?? 0
        lastViewedAt = json["lastViewedAt"]?.double ?? 0
        lastActivityAt = json["lastActivityAt"]?.double ?? 0
        lastMessageAt = json["lastMessageAt"]?.double
        if let pa = json["pendingAction"], let kind = pa["kind"]?.string.flatMap(PendingAction.Kind.init(rawValue:)) {
            pendingAction = PendingAction(kind: kind, since: pa["since"]?.double ?? 0, entryId: pa["entryId"]?.string)
        }
        if let a = json["awaitingUserResponse"], !a.isNull, a.bool != false {
            awaitingUserResponse = true
            awaitingSummary = a["summary"]?.string ?? a["reason"]?.string ?? a["prompt"]?.string
        }
        notifyOnUpdatesEnabled = json["notifyOnUpdatesEnabled"]?.bool ?? json["notificationsEnabled"]?.bool ?? false
        isHiddenFromSidebar = json["isHiddenFromSidebar"]?.bool ?? false
        origin = json["origin"]?.string
        isMainAgentFlag = json["isMain"]?.bool ?? (id == "main" || origin == "system")
        isGroup = json["isGroup"]?.bool ?? false
        memberIds = json["memberIds"]?.array?.compactMap(\.string) ?? []
        if let p = json["activeProgress"] {
            activeProgress = AgentActiveProgress(json: p)
            progressText = p["summary"]?.string ?? p["title"]?.string ?? p["text"]?.string ?? p["currentStep"]?.string
        }
        ownerUserId = json["ownerUserId"]?.string
        ownerUsername = json["ownerUsername"]?.string
        ownerDisplayName = json["ownerDisplayName"]?.string
    }

    public var hasActiveBackgroundWork: Bool {
        guard let prog = activeProgress else { return false }
        if max(0, prog.runningWorkers) + max(0, prog.runningJobs) > 0 { return true }
        if !prog.workersPreview.isEmpty { return true }
        if prog.phase?.lowercased() == "working",
           prog.lane?.lowercased() == "worker" || prog.kind?.lowercased() == "workers" {
            return true
        }
        return false
    }

    /// Structured single-line rich preview separating media badge, leading TTS prosody tags,
    /// and normalized inline-markdown body text.
    public var parsedRichPreview: ParsedRichPreview {
        if lastEntryAttachmentCount > 0 {
            let kind = PreviewMediaKind.fromAttachmentKind(lastEntryAttachmentKind)
            let rawPrev = (lastMessagePreview ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let stripped = PreviewRichParser.stripLeadingMediaPrefix(rawPrev)
            let (tones, rest) = PreviewRichParser.extractLeadingToneTags(
                stripped.rest.normalizedRichPreviewMarkdown
            )
            return ParsedRichPreview(
                mediaKind: kind,
                mediaCount: lastEntryAttachmentCount > 1 ? lastEntryAttachmentCount : nil,
                toneTags: tones,
                body: rest
            )
        }
        let rawSource: String
        if let t = lastEntryText, !t.isEmpty {
            rawSource = t
        } else {
            rawSource = lastMessagePreview ?? ""
        }
        return PreviewRichParser.parse(rawSource)
    }

    /// Raw single-line rich-text preview preserving inline markdown (`**bold**`, `` `code` ``, etc.)
    /// with block markers & truncated trailing delimiters normalized cleanly.
    public var rawPreviewText: String {
        if let t = lastEntryText, !t.isEmpty {
            let clean = t.normalizedRichPreviewMarkdown
            return clean.isEmpty ? t.singleLine : clean
        }
        if lastEntryAttachmentCount > 0 {
            let label = AttachmentKindLabel.label(for: lastEntryAttachmentKind)
            return lastEntryAttachmentCount > 1 ? "\(label) ×\(lastEntryAttachmentCount)" : label
        }
        let raw = lastMessagePreview ?? ""
        let clean = raw.normalizedRichPreviewMarkdown
        return clean.isEmpty ? raw.singleLine : clean
    }

    /// Plain text for a Home row preview (UX_SPEC §3.3).
    public var previewText: String {
        if let t = lastEntryText, !t.isEmpty {
            let clean = t.strippedMarkdownPreview
            return clean.isEmpty ? t.singleLine : clean
        }
        if lastEntryAttachmentCount > 0 {
            let label = AttachmentKindLabel.label(for: lastEntryAttachmentKind)
            return lastEntryAttachmentCount > 1 ? "\(label) ×\(lastEntryAttachmentCount)" : label
        }
        let raw = lastMessagePreview ?? ""
        let clean = raw.strippedMarkdownPreview
        return clean.isEmpty ? raw.singleLine : clean
    }

    /// The timestamp used for ordering and the row time label.
    public var sortTimestamp: Double {
        lastMessageAt ?? (lastActivityAt > 0 ? lastActivityAt : updatedAtMs)
    }
}

public enum AttachmentKindLabel {
    public static func label(for kind: String?) -> String {
        switch kind {
        case "image": return L10n.t("[图片]", "[Image]")
        case "video": return L10n.t("[视频]", "[Video]")
        case "audio": return L10n.t("[语音]", "[Audio]")
        default: return L10n.t("[附件]", "[File]")
        }
    }
}

public func formatReasoningDuration(ms: Double?) -> String {
    let totalSeconds = max(1, Int(((ms ?? 1000.0) / 1000.0).rounded()))
    if totalSeconds < 60 {
        return "\(totalSeconds)s"
    }
    let minutes = totalSeconds / 60
    let seconds = totalSeconds % 60
    if seconds == 0 {
        return "\(minutes)m"
    }
    return "\(minutes)m \(seconds)s"
}

public func formatShortClock(_ seconds: Double) -> String {
    let total = max(0, Int(seconds.rounded(.down)))
    return String(format: "%d:%02d", total / 60, total % 60)
}

public enum PreviewMediaKind: String, Sendable, Hashable, Codable {
    case voice
    case voiceCall
    case image
    case video
    case file

    public static func fromAttachmentKind(_ raw: String?) -> PreviewMediaKind {
        switch (raw ?? "").lowercased() {
        case "audio", "voice", "voice-memo", "voice_memo": return .voice
        case "voice-call", "voice_call": return .voiceCall
        case "image", "photo": return .image
        case "video": return .video
        default: return .file
        }
    }

    public var label: String {
        switch self {
        case .voice: return L10n.t("语音", "Voice")
        case .voiceCall: return L10n.t("通话", "Call")
        case .image: return L10n.t("图片", "Photo")
        case .video: return L10n.t("视频", "Video")
        case .file: return L10n.t("文件", "File")
        }
    }

    public var systemImage: String {
        switch self {
        case .voice: return "waveform"
        case .voiceCall: return "phone.fill"
        case .image: return "photo"
        case .video: return "film"
        case .file: return "paperclip"
        }
    }
}

public struct ParsedRichPreview: Sendable, Hashable {
    public var mediaKind: PreviewMediaKind?
    public var mediaCount: Int?
    public var toneTags: [String]
    public var body: String

    public init(
        mediaKind: PreviewMediaKind? = nil,
        mediaCount: Int? = nil,
        toneTags: [String] = [],
        body: String = ""
    ) {
        self.mediaKind = mediaKind
        self.mediaCount = mediaCount
        self.toneTags = toneTags
        self.body = body
    }
}

public enum PreviewRichParser {
    private static let prosodyWords =
        "whisper|whispering|soft|softly|gentle|gently|happy|cheerful|excited|laugh|laughing|chuckle|chuckling|giggle|sigh|sighing|sad|angry|calm|serious|nervous|surprised|sarcastic|playful|tired|warm|warmly|pause|break|gasp|sob|yawn|hum|singing"

    private static let voiceCallPrefixRx = try? NSRegularExpression(
        pattern: #"^\[(?:voice\s*call(?:\s*receipt)?|语音通话)(?:\s*[:：]\s*([^\]]+))?\]\s*[:：]?\s*"#,
        options: [.caseInsensitive]
    )
    private static let voicePrefixRx = try? NSRegularExpression(
        pattern: #"^\[(?:voice\s*note|voice\s*memo|voice|audio|语音|语音条|语音消息)\](?:\s*[×x]\s*(\d+))?\s*[:：]?\s*"#,
        options: [.caseInsensitive]
    )
    private static let imagePrefixRx = try? NSRegularExpression(
        pattern: #"^\[(?:image|photo|图片)\](?:\s*[×x]\s*(\d+))?\s*[:：]?\s*"#,
        options: [.caseInsensitive]
    )
    private static let videoPrefixRx = try? NSRegularExpression(
        pattern: #"^\[(?:video|视频)\](?:\s*[×x]\s*(\d+))?\s*[:：]?\s*"#,
        options: [.caseInsensitive]
    )
    private static let filePrefixRx = try? NSRegularExpression(
        pattern: #"^\[(?:file|attachment|文件|附件)\](?:\s*[×x]\s*(\d+))?\s*[:：]?\s*"#,
        options: [.caseInsensitive]
    )
    private static let leadingToneRx = try? NSRegularExpression(
        pattern: #"^(?:\[([\u4e00-\u9fff]{1,6})\](?!\()|\[("# + prosodyWords + #")\](?!\()|\(("# + prosodyWords + #")\))\s*"#,
        options: [.caseInsensitive]
    )

    static func stripLeadingMediaPrefix(_ raw: String) -> (kind: PreviewMediaKind?, count: Int?, rest: String) {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return (nil, nil, "") }
        let ns = trimmed as NSString
        let full = NSRange(location: 0, length: ns.length)

        if let rx = voiceCallPrefixRx, let m = rx.firstMatch(in: trimmed, range: full) {
            let innerRange = m.range(at: 1)
            let inner = innerRange.location != NSNotFound ? ns.substring(with: innerRange).trimmingCharacters(in: .whitespaces) : ""
            let trailing = ns.substring(from: m.range.upperBound).trimmingCharacters(in: .whitespaces)
            let rest = (!inner.isEmpty && !trailing.isEmpty) ? "\(inner) \(trailing)" : (!inner.isEmpty ? inner : trailing)
            return (.voiceCall, nil, rest)
        }

        let specs: [(NSRegularExpression?, PreviewMediaKind)] = [
            (voicePrefixRx, .voice),
            (imagePrefixRx, .image),
            (videoPrefixRx, .video),
            (filePrefixRx, .file),
        ]
        for (rxOpt, kind) in specs {
            if let rx = rxOpt, let m = rx.firstMatch(in: trimmed, range: full) {
                let countRange = m.range(at: 1)
                let countVal = countRange.location != NSNotFound ? Int(ns.substring(with: countRange)) : nil
                let rest = ns.substring(from: m.range.upperBound).trimmingCharacters(in: .whitespaces)
                return (kind, (countVal ?? 0) > 1 ? countVal : nil, rest)
            }
        }
        return (nil, nil, trimmed)
    }

    static func extractLeadingToneTags(_ raw: String, max: Int = 2) -> (tags: [String], rest: String) {
        var tags: [String] = []
        var rest = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let rx = leadingToneRx else { return ([], rest) }
        while tags.count < max, !rest.isEmpty {
            let ns = rest as NSString
            guard let m = rx.firstMatch(in: rest, range: NSRange(location: 0, length: ns.length)) else { break }
            var found = ""
            for g in 1...3 {
                let r = m.range(at: g)
                if r.location != NSNotFound {
                    found = ns.substring(with: r).trimmingCharacters(in: .whitespaces)
                    if !found.isEmpty { break }
                }
            }
            if found.isEmpty { break }
            tags.append(found)
            rest = ns.substring(from: m.range.upperBound).trimmingCharacters(in: .whitespaces)
        }
        return (tags, rest)
    }

    public static func parse(_ raw: String) -> ParsedRichPreview {
        let stripped = stripLeadingMediaPrefix(raw)
        let normalizedPre = PreviewMarkdownRegexCache.apply(PreviewMarkdownRegexCache.preStripSpecs, to: stripped.rest)
        let (tones, bodyRaw) = extractLeadingToneTags(normalizedPre)
        return ParsedRichPreview(
            mediaKind: stripped.kind,
            mediaCount: stripped.count,
            toneTags: tones,
            body: bodyRaw.normalizedRichPreviewMarkdown
        )
    }
}

private enum PreviewMarkdownRegexCache {
    static let preStripSpecs: [(NSRegularExpression, String)] = {
        let patterns: [(String, String)] = [
            (#"(?is)<think>.*?(?:</think>|$)"#, " "),
            (#"(?i)<br\s*/?>"#, " "),
        ]
        return patterns.compactMap { p, t in
            guard let rx = try? NSRegularExpression(pattern: p) else { return nil }
            return (rx, t)
        }
    }()

    static let richSpecs: [(NSRegularExpression, String)] = {
        let patterns: [(String, String)] = [
            (#"(?is)<think>.*?(?:</think>|$)"#, " "),
            (#"(?i)<br\s*/?>"#, " "),
            (#"```[^\n]*\n?|```"#, " "),
            (#"!\[([^\]]*)\]\([^)]*\)"#, "$1"),
            (#"\[([^\]]+)\]\([^)]*\)"#, "$1"),
            (#"\[([^\]]+)\]\([^)\n]*$"#, "$1"),
            (#"(?m)^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)"#, ""),
            (#"\s+"#, " "),
        ]
        return patterns.compactMap { p, t in
            guard let rx = try? NSRegularExpression(pattern: p) else { return nil }
            return (rx, t)
        }
    }()

    static let strippedSpecs: [(NSRegularExpression, String)] = {
        let patterns: [(String, String)] = [
            (#"```[^\n]*\n?|```"#, " "),
            (#"`([^`]*)`"#, "$1"),
            (#"!\[([^\]]*)\]\([^)]*\)"#, "$1"),
            (#"\[([^\]]+)\]\([^)]*\)"#, "$1"),
            (#"(?:^|\s)[>#*-]+(?=\s)"#, " "),
            (#"(\*\*|__|\*|~~)"#, ""),
            (#"\s+"#, " "),
        ]
        return patterns.compactMap { p, t in
            guard let rx = try? NSRegularExpression(pattern: p) else { return nil }
            return (rx, t)
        }
    }()

    static func apply(_ specs: [(NSRegularExpression, String)], to input: String) -> String {
        var out = input
        for (rx, template) in specs {
            let range = NSRange(out.startIndex..., in: out)
            out = rx.stringByReplacingMatches(in: out, options: [], range: range, withTemplate: template)
        }
        return out.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

extension String {
    public var singleLine: String {
        split(whereSeparator: { $0.isNewline }).joined(separator: " ")
            .trimmingCharacters(in: .whitespaces)
    }

    public var normalizedRichPreviewMarkdown: String {
        if isEmpty { return "" }
        var text = PreviewMarkdownRegexCache.apply(PreviewMarkdownRegexCache.richSpecs, to: self)

        func balance(_ input: String, marker: String) -> String {
            var count = 0
            var searchStart = input.startIndex
            while let range = input.range(of: marker, range: searchStart..<input.endIndex) {
                count += 1
                searchStart = range.upperBound
            }
            guard count % 2 == 1 else { return input }
            if input.hasSuffix(marker) {
                return String(input.dropLast(marker.count)).trimmingCharacters(in: .whitespaces)
            }
            return input + marker
        }

        text = balance(text, marker: "`")
        text = balance(text, marker: "**")
        text = balance(text, marker: "__")
        text = balance(text, marker: "~~")
        return text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    public var strippedMarkdownPreview: String {
        if isEmpty { return "" }
        return PreviewMarkdownRegexCache.apply(PreviewMarkdownRegexCache.strippedSpecs, to: self)
    }
}

