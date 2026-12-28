import Foundation

extension RokBotHTTPClient {
    // MARK: - Roster & Agents

    public func listAgents() async throws -> [AgentSummary] {
        let json = try await rpc("listAgents", timeout: 8, retryOnceOnTransportReset: true)
        if let arr = json.array {
            return arr.compactMap(AgentSummary.init(json:))
        }
        if let arr = json["agents"]?.array {
            return arr.compactMap(AgentSummary.init(json:))
        }
        return []
    }

    public func getAgent(id: String) async throws -> AgentSummary? {
        let json = try await rpc("getAgent", args: .object(["id": .string(id)]))
        return AgentSummary(json: json)
    }

    public func getSessionProjection(agentId: String) async -> SessionProjection? {
        do {
            let json = try await rpc("getSessionProjection", args: .object(["agentId": .string(agentId)]), timeout: 10)
            return SessionProjection(json: json)
        } catch {
            return nil
        }
    }

    @discardableResult
    public func resolvePlanMode(agentId: String, decision: String, feedback: String = "") async -> Bool {
        var args: [String: JSONValue] = [
            "agentId": .string(agentId),
            "decision": .string(decision),
        ]
        if !feedback.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            args["feedback"] = .string(feedback)
        }
        do {
            _ = try await rpc("resolvePlanMode", args: .object(args), timeout: 12)
            return true
        } catch {
            return false
        }
    }

    @discardableResult
    public func controlAgentGoal(agentId: String, action: String) async -> Bool {
        do {
            _ = try await rpc("controlAgentGoal", args: .object([
                "agentId": .string(agentId),
                "action": .string(action),
            ]), timeout: 12)
            return true
        } catch {
            return false
        }
    }

    public func createAgent(name: String, title: String? = nil, description: String? = nil,
                            instructions: String? = nil,
                            avatarShape: String? = nil, avatarColor: String? = nil,
                            avatarStyle: String? = nil) async throws -> AgentSummary {
        var payload: [String: JSONValue] = [
            "name": .string(name),
            "title": .string(title?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""),
            "description": .string(description?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""),
        ]
        if let avatarShape, !avatarShape.isEmpty { payload["avatarShape"] = .string(avatarShape) }
        if let avatarColor, !avatarColor.isEmpty { payload["avatarColor"] = .string(avatarColor) }
        if let avatarStyle, !avatarStyle.isEmpty { payload["avatarStyle"] = .string(avatarStyle) }
        if let instructions, !instructions.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            payload["instructions"] = .string(instructions)
        }
        let json = try await rpc("createAgent", args: .object(payload))
        guard let agent = AgentSummary(json: json["agent"] ?? json) else {
            throw RokBotError.invalidResponse("Missing agent in createAgent response")
        }
        return agent
    }

    public func listBotTemplates() async throws -> [BotPersonaTemplate] {
        let json = try await getJSON("/local/templates")
        let arr = json["templates"]?.array ?? json.array ?? []
        return arr.compactMap(BotPersonaTemplate.init(json:))
    }

    public func createAgentFromTemplate(
        templateId: String,
        name: String? = nil,
        title: String? = nil,
        instructions: String? = nil,
        avatarShape: String? = nil,
        avatarColor: String? = nil,
        avatarStyle: String? = nil
    ) async throws -> AgentSummary {
        var payload: [String: JSONValue] = ["templateId": .string(templateId)]
        if let name, !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            payload["name"] = .string(name)
        }
        if let title, !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            payload["title"] = .string(title)
        }
        if let instructions, !instructions.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            payload["instructions"] = .string(instructions)
        }
        if let avatarShape, !avatarShape.isEmpty { payload["avatarShape"] = .string(avatarShape) }
        if let avatarColor, !avatarColor.isEmpty { payload["avatarColor"] = .string(avatarColor) }
        if let avatarStyle, !avatarStyle.isEmpty { payload["avatarStyle"] = .string(avatarStyle) }
        let json = try await rpc("createAgentFromTemplate", args: .object(payload))
        guard let agent = AgentSummary(json: json["agent"] ?? json) else {
            throw RokBotError.invalidResponse("Missing agent in createAgentFromTemplate response")
        }
        return agent
    }

    public func markAllAgentsRead() async throws {
        _ = try await sendJSON("POST", path: "/local/agents/read-all", body: .object([:]))
    }

    public func createGroup(name: String?, memberAgentIds: [String]) async throws -> AgentSummary {
        var payload: [String: JSONValue] = ["memberAgentIds": .array(memberAgentIds.map(JSONValue.string))]
        if let name, !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            payload["name"] = .string(name)
        }
        let json = try await rpc("createGroup", args: .object(payload))
        guard let agent = AgentSummary(json: json["agent"] ?? json) else {
            throw RokBotError.invalidResponse("Missing agent in createGroup response")
        }
        return agent
    }

    public func setGroupMembers(id: String, memberAgentIds: [String]) async throws -> AgentSummary? {
        let json = try await rpc("setGroupMembers", args: .object([
            "id": .string(id),
            "memberAgentIds": .array(memberAgentIds.map(JSONValue.string)),
        ]))
        return AgentSummary(json: json["agent"] ?? json)
    }

    public func updateAgent(
        id: String,
        name: String?,
        title: String?,
        description: String?,
        avatarStyle: BotAvatarStyle? = nil,
        avatarShape: String? = nil,
        avatarColor: String? = nil
    ) async throws -> AgentSummary? {
        var profile: [String: JSONValue] = [:]
        if let name { profile["name"] = .string(name) }
        if let title { profile["title"] = .string(title) }
        if let description { profile["description"] = .string(description) }
        if let avatarStyle { profile["avatarStyle"] = .string(avatarStyle.rawValue) }
        if let avatarShape { profile["avatarShape"] = .string(avatarShape) }
        if let avatarColor { profile["avatarColor"] = .string(avatarColor) }
        var args: [String: JSONValue] = ["id": .string(id), "profile": .object(profile)]
        if let avatarStyle { args["avatarStyle"] = .string(avatarStyle.rawValue) }
        let json = try await rpc("updateAgent", args: .object(args))
        return AgentSummary(json: json["agent"] ?? json)
    }

    public func patchAgentAppearance(
        id: String,
        avatarStyle: BotAvatarStyle? = nil,
        avatarShape: String? = nil,
        avatarColor: String? = nil
    ) async throws -> AgentSummary? {
        var patch: [String: JSONValue] = [:]
        if let avatarStyle { patch["avatarStyle"] = .string(avatarStyle.rawValue) }
        if let avatarShape { patch["avatarShape"] = .string(avatarShape) }
        if let avatarColor { patch["avatarColor"] = .string(avatarColor) }
        do {
            let json = try await sendJSON("PATCH", path: "/local/agents/\(urlEscaped(id))", body: .object(patch), timeout: 15)
            return AgentSummary(json: json["agent"] ?? json)
        } catch {
            return try await updateAgent(
                id: id,
                name: nil,
                title: nil,
                description: nil,
                avatarStyle: avatarStyle,
                avatarShape: avatarShape,
                avatarColor: avatarColor
            )
        }
    }

    public func patchAgentAvatarStyle(id: String, style: BotAvatarStyle) async throws -> AgentSummary? {
        try await patchAgentAppearance(id: id, avatarStyle: style)
    }

    public func duplicateAgent(id: String) async throws -> AgentSummary? {
        let json = try await rpc("duplicateAgent", args: .object(["id": .string(id)]))
        return AgentSummary(json: json["agent"] ?? json)
    }

    public func deleteAgents(ids: [String]) async throws {
        let res = try await rpc("deleteAgents", args: .object(["ids": .array(ids.map(JSONValue.string))]), timeout: 60)
        let refused = res["refusedAgentIds"]?.array?.compactMap(\.text) ?? []
        let failed = res["failedAgentIds"]?.array?.compactMap(\.text) ?? []
        if ids.contains(where: { refused.contains($0) || failed.contains($0) }) {
            throw RokBotError.invalidResponse("Host refused or failed to delete bot")
        }
    }

    public func setAgentAvatarBytes(id: String, pngBase64: String) async throws -> AgentSummary? {
        let json = try await rpc("setAgentAvatarBytes", args: .object(["id": .string(id), "pngBase64": .string(pngBase64)]))
        return AgentSummary(json: json["agent"] ?? json)
    }

    public func markAgentRead(id: String) async throws {
        _ = try await rpc("markAgentRead", args: .object(["id": .string(id)]))
    }

    public func markAgentViewed(id: String) async throws {
        _ = try await rpc("markAgentViewed", args: .object(["id": .string(id)]))
    }

    public func setAgentUnread(id: String, unread: Bool) async throws {
        _ = try await rpc("setAgentUnread", args: .object([
            "id": .string(id),
            "isUnread": .bool(unread),
            "unread": .bool(unread),
        ]))
    }

    public func setAgentHiddenFromSidebar(id: String, hidden: Bool) async throws {
        _ = try await rpc("setAgentHiddenFromSidebar", args: .object([
            "id": .string(id),
            "isHidden": .bool(hidden),
            "hidden": .bool(hidden),
        ]))
    }

    public func setAgentNotifyOnUpdates(id: String, enabled: Bool) async throws {
        _ = try await rpc("setAgentNotifyOnUpdates", args: .object([
            "id": .string(id),
            "isEnabled": .bool(enabled),
            "enabled": .bool(enabled),
        ]))
    }

    public func searchAgentsResponse(
        query: String,
        limit: Int = 30,
        continuation: String? = nil
    ) async throws -> SearchAgentsResponse {
        var args: [String: JSONValue] = [
            "query": .string(query),
            "limit": .number(Double(limit)),
        ]
        if let continuation, !continuation.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            args["continuation"] = .string(continuation)
            args["cursor"] = .string(continuation)
        }
        let json = try await rpc("searchAgents", args: .object(args))
        return SearchAgentsResponse(json: json).normalized()
    }

    public func searchAgents(query: String, limit: Int = 30) async throws -> [SearchHit] {
        try await searchAgentsResponse(query: query, limit: limit).resolvedMatches
    }

    public func searchMessages(
        query: String,
        agentId: String? = nil,
        limit: Int = 30,
        continuation: String? = nil,
        includeBots: Bool = true
    ) async throws -> SearchAgentsResponse {
        var args: [String: JSONValue] = [
            "query": .string(query),
            "limit": .number(Double(limit)),
            "includeBots": .bool(includeBots),
        ]
        if let agentId, !agentId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            args["agentId"] = .string(agentId)
        }
        if let continuation, !continuation.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            args["continuation"] = .string(continuation)
            args["cursor"] = .string(continuation)
        }
        do {
            let json = try await rpc("searchMessages", args: .object(args))
            return SearchAgentsResponse(json: json).normalized()
        } catch let err as RokBotError where err.statusCode == 404 || err.statusCode == 405 || err.statusCode == 501
            || err.localizedDescription.localizedCaseInsensitiveContains("unknown gateway method")
            || err.localizedDescription.localizedCaseInsensitiveContains("unknown-method") {
            let json = try await rpc("searchAgents", args: .object(args))
            return SearchAgentsResponse(json: json).normalized()
        }
    }

    public func searchMedia(
        query: String? = nil,
        agentId: String? = nil,
        limit: Int = 40,
        continuation: String? = nil
    ) async throws -> SearchMediaResponse {
        var args: [String: JSONValue] = ["limit": .number(Double(limit))]
        if let query, !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            args["query"] = .string(query)
        }
        if let agentId, !agentId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            args["agentId"] = .string(agentId)
        }
        if let continuation, !continuation.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            args["continuation"] = .string(continuation)
            args["cursor"] = .string(continuation)
        }
        do {
            let json = try await rpc("searchMedia", args: .object(args))
            return SearchMediaResponse(json: json).normalized()
        } catch let err as RokBotError where err.statusCode == 404 || err.statusCode == 405 || err.statusCode == 501
            || err.localizedDescription.localizedCaseInsensitiveContains("unknown gateway method")
            || err.localizedDescription.localizedCaseInsensitiveContains("unknown-method") {
            return SearchMediaResponse(json: .object([:]))
        }
    }

    public func searchConversation(
        agentId: String,
        query: String,
        limit: Int,
        beforeSeq: Double? = nil
    ) async throws -> SearchConversationResponse {
        var args: [String: JSONValue] = [
            "agentId": .string(agentId),
            "query": .string(query),
            "limit": .number(Double(limit)),
        ]
        if let beforeSeq {
            args["beforeSeq"] = .number(beforeSeq)
        }
        let json = try await rpc("searchConversation", args: .object(args))
        return SearchConversationResponse(json: json).normalized()
    }

    public func searchConversation(agentId: String, query: String) async throws -> [SearchHit] {
        let resp = try await searchConversation(agentId: agentId, query: query, limit: 50, beforeSeq: nil)
        return resp.resolvedMatches.map { hit in
            SearchHit(
                agentId: agentId,
                entryId: hit.entryId.isEmpty ? nil : hit.entryId,
                snippet: hit.snippet,
                timestampMs: hit.effectiveTimestampMs,
                timestamp: hit.effectiveTimestampMs,
                role: hit.role,
                seq: hit.seq,
                agentName: hit.agentName,
                matchStart: hit.matchStart,
                matchEnd: hit.matchEnd
            )
        }
    }

    // MARK: - Transcript

    public func openAgentWindowed(id: String, beforeSeq: Double? = nil, limit: Int? = nil) async throws -> TranscriptPage {
        try await fetchWindowed(method: "openAgentWindowed", id: id, beforeSeq: beforeSeq, limit: limit)
    }

    public func getAgentTranscriptWindow(id: String, beforeSeq: Double? = nil, limit: Int? = nil) async throws -> TranscriptPage {
        try await fetchWindowed(method: "getAgentTranscriptWindow", id: id, beforeSeq: beforeSeq, limit: limit)
    }

    public func getAgentTranscriptTail(id: String, beforeSeq: Double? = nil, limit: Int? = nil) async throws -> TranscriptPage {
        try await fetchWindowed(method: "getAgentTranscriptTail", id: id, beforeSeq: beforeSeq, limit: limit)
    }

    private func fetchWindowed(method: String, id: String, beforeSeq: Double?, limit: Int?) async throws -> TranscriptPage {
        var args: [String: JSONValue] = ["id": .string(id)]
        if let beforeSeq { args["beforeSeq"] = .number(beforeSeq) }
        if let limit { args["limit"] = .number(Double(limit)) }
        let json: JSONValue
        do {
            json = try await rpc(method, args: .object(args), timeout: 10)
        } catch let err as RokBotError {
            if case .network = err {
                transport.resetConnections()
                try? await Task.sleep(nanoseconds: 150_000_000)
                json = try await rpc(method, args: .object(args), timeout: 15)
            } else {
                throw err
            }
        }
        let entries = (json["entries"]?.array ?? []).compactMap { TranscriptNormaliser.normalise($0) }
        var counts: [String: Int] = [:]
        if let rawCounts = json["threadCounts"]?.object {
            for (k, v) in rawCounts {
                if let n = v.int { counts[k] = n }
            }
        }
        let nextBeforeSeq = json["nextBeforeSeq"]?.double
        let reachesBoundary = json["windowReachesBoundary"]?.bool
            ?? json["reachesBoundary"]?.bool
            ?? (nextBeforeSeq == nil)
        return TranscriptPage(
            entries: entries,
            nextBeforeSeq: nextBeforeSeq,
            threadCounts: counts,
            windowReachesBoundary: reachesBoundary
        )
    }

    // MARK: - Send Pipeline (Idempotent on clientNonce, API_CONTRACT §2.3)

    public func sendPrompt(
        agentId: String,
        clientNonce: String,
        prompt: String,
        attachmentPaths: [String] = [],
        attachmentNames: [String] = [],
        replyTo: String? = nil
    ) async throws -> Bool {
        var args: [String: JSONValue] = [
            "agentId": .string(agentId),
            "clientNonce": .string(clientNonce),
            "prompt": .string(prompt),
        ]
        if !attachmentPaths.isEmpty {
            args["attachmentPaths"] = .array(attachmentPaths.map(JSONValue.string))
        }
        if !attachmentNames.isEmpty {
            args["attachmentNames"] = .array(attachmentNames.map(JSONValue.string))
        }
        if let replyTo, !replyTo.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            args["replyTo"] = .string(replyTo)
        }

        do {
            let res = try await rpc("sendPrompt", args: .object(args))
            return res["accepted"]?.bool ?? true
        } catch let err as RokBotError where !err.isPermanentSendFailure && !err.isUnauthorized {
            // Network/timeout ambiguity: check promptAcceptanceStatus before caller schedules a retry.
            if let alreadyAccepted = try? await promptAcceptanceStatus(agentId: agentId, clientNonce: clientNonce),
               alreadyAccepted {
                return true
            }
            throw err
        }
    }

    public func promptAcceptanceStatus(agentId: String?, clientNonce: String) async throws -> Bool {
        var args: [String: JSONValue] = ["clientNonce": .string(clientNonce)]
        if let agentId { args["agentId"] = .string(agentId) }
        do {
            let res = try await rpc("promptAcceptanceStatus", args: .object(args))
            return res["accepted"]?.bool ?? true
        } catch let err as RokBotError where err.statusCode == 404 {
            return false
        }
    }

    public func interruptAgentRun(id: String) async throws {
        _ = try await rpc("interruptAgentRun", args: .object(["id": .string(id)]))
    }

    public func cancelActiveTool(agentId: String) async throws {
        _ = try await rpc("cancelActiveTool", args: .object(["agentId": .string(agentId)]))
    }

    public func startFreshConversation(id: String) async throws {
        _ = try await rpc("startFreshConversation", args: .object(["id": .string(id)]))
    }

    public func editMessage(
        agentId: String,
        entryId: String,
        content: String,
        rerun: Bool = true
    ) async throws -> EditMessageResponse {
        let payload: JSONValue = .object([
            "agentId": .string(agentId),
            "entryId": .string(entryId),
            "content": .string(content),
            "rerun": .bool(rerun),
        ])
        do {
            let json = try await rpc("editMessage", args: payload)
            return EditMessageResponse(json: json)
        } catch let err as RokBotError where err.statusCode == 404 || err.statusCode == 501 {
            let json = try await sendJSON("POST", path: "/local/messages/edit", body: payload)
            return EditMessageResponse(json: json)
        }
    }

    public func regenerateMessage(
        agentId: String,
        entryId: String? = nil
    ) async throws -> RegenerateMessageResponse {
        var obj: [String: JSONValue] = ["agentId": .string(agentId)]
        if let entryId, !entryId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            obj["entryId"] = .string(entryId)
        }
        let payload: JSONValue = .object(obj)
        do {
            let json = try await rpc("regenerateMessage", args: payload)
            return RegenerateMessageResponse(json: json)
        } catch let err as RokBotError where err.statusCode == 404 || err.statusCode == 501 {
            let json = try await sendJSON("POST", path: "/local/messages/regenerate", body: payload)
            return RegenerateMessageResponse(json: json)
        }
    }

    public func branchConversation(
        agentId: String,
        toEntryId: String,
        name: String? = nil
    ) async throws -> BranchConversationResponse {
        var obj: [String: JSONValue] = [
            "id": .string(agentId),
            "agentId": .string(agentId),
            "toEntryId": .string(toEntryId),
        ]
        if let name, !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            obj["name"] = .string(name)
        }
        let payload: JSONValue = .object(obj)
        do {
            let json = try await rpc("branchConversation", args: payload)
            return BranchConversationResponse(json: json)
        } catch let err as RokBotError where err.statusCode == 404 || err.statusCode == 501 {
            let json = try await sendJSON("POST", path: "/local/conversations/branch", body: payload)
            return BranchConversationResponse(json: json)
        }
    }

    public func rollBackConversation(agentId: String, toEntryId: String) async throws {
        _ = try await rpc("rollBackConversation", args: .object([
            "id": .string(agentId),
            "toEntryId": .string(toEntryId),
        ]))
    }

    public func getLinkPreview(url: String, cacheOnly: Bool = false) async throws -> LinkPreviewResponse {
        var obj: [String: JSONValue] = ["url": .string(url)]
        if cacheOnly { obj["cacheOnly"] = .bool(true) }
        let json = try await sendJSON("POST", path: "/local/link-preview", body: .object(obj), timeout: 15)
        return LinkPreviewResponse(json: json)
    }

    public func voteFeedback(agentId: String, entryId: String, vote: String) async throws {
        _ = try await rpc("voteFeedback", args: .object([
            "agentId": .string(agentId),
            "entryId": .string(entryId),
            "vote": .string(vote),
        ]))
    }

    /// Toggles `emoji` for the current user on a transcript entry (API_CONTRACT `reactToMessage`).
    /// `reaction` is the contract key; `emoji` is sent alongside for hosts that read either.
    public func reactToMessage(agentId: String, entryId: String, emoji: String) async throws {
        _ = try await rpc("reactToMessage", args: .object([
            "agentId": .string(agentId),
            "entryId": .string(entryId),
            "reaction": .string(emoji),
            "emoji": .string(emoji),
        ]))
    }

    // MARK: - Approvals & Forms (§2.3)

    /// Builds the wire RPC method and dual-compatible payload (both legacy Host `requestId`/`resolution`
    /// and native Host `decision`) for any approval card type.
    public static func buildResolveApprovalRPC(
        agentId: String,
        entryId: String,
        approvalType: String,
        decision: String,
        requestId: String? = nil
    ) -> (method: String, args: JSONValue) {
        let trimmedReq = requestId?.trimmingCharacters(in: .whitespacesAndNewlines)
        let effectiveRequestId = (trimmedReq?.isEmpty == false ? trimmedReq! : entryId)

        let method: String
        let mappedDecision: String
        let legacyResolution: String

        switch approvalType {
        case "local-tool-permission":
            method = "resolveLocalToolPermission"
            mappedDecision = decision == "allow" ? "allow-once" : decision
            switch decision {
            case "allow", "allow-once": legacyResolution = "allow-once"
            case "deny", "denied": legacyResolution = "deny"
            case "always": legacyResolution = "always"
            case "never": legacyResolution = "never"
            default: legacyResolution = "allow-once"
            }
        case "connector-grant":
            method = "resolveConnectorGrant"
            mappedDecision = decision == "allow" ? "allow-once" : decision
            switch decision {
            case "deny", "denied", "skipped": legacyResolution = "skipped"
            case "always", "always_this_bot": legacyResolution = "always_this_bot"
            case "always_all_team_bots": legacyResolution = "always_all_team_bots"
            default: legacyResolution = "allowed"
            }
        case "virtual-card-approval":
            method = "resolveVirtualCardApproval"
            mappedDecision = decision == "allow" ? "allow-once" : decision
            switch decision {
            case "deny", "denied": legacyResolution = "denied"
            case "failed": legacyResolution = "failed"
            case "expired": legacyResolution = "expired"
            default: legacyResolution = "approved"
            }
        case "credential-request":
            method = "resolveCredentialRequest"
            mappedDecision = decision
            legacyResolution = (decision == "deny" || decision == "denied") ? "denied" : "approved"
        default:
            method = "resolveAutoReviewApproval"
            mappedDecision = decision == "allow-once" ? "allow" : decision
            switch decision {
            case "deny", "denied": legacyResolution = "denied"
            case "always": legacyResolution = "always"
            default: legacyResolution = "approved"
            }
        }

        let args: JSONValue = .object([
            "agentId": .string(agentId),
            "entryId": .string(entryId),
            "requestId": .string(effectiveRequestId),
            "decision": .string(mappedDecision),
            "resolution": .string(legacyResolution),
        ])
        return (method, args)
    }

    /// Dispatches on `approvalType` to the exact wire RPC method.
    public func resolveApproval(
        agentId: String,
        entryId: String,
        approvalType: String,
        decision: String,
        requestId: String? = nil
    ) async throws {
        let built = Self.buildResolveApprovalRPC(
            agentId: agentId,
            entryId: entryId,
            approvalType: approvalType,
            decision: decision,
            requestId: requestId
        )
        _ = try await rpc(built.method, args: built.args)
    }

    public func respondToWidget(agentId: String, entryId: String, value: JSONValue) async throws {
        _ = try await rpc("respondToWidget", args: .object([
            "agentId": .string(agentId),
            "entryId": .string(entryId),
            "value": value,
        ]))
    }

    public func dismissWidget(agentId: String, entryId: String) async throws {
        _ = try await rpc("dismissWidget", args: .object([
            "agentId": .string(agentId),
            "entryId": .string(entryId),
        ]))
    }

    public func submitUserForm(agentId: String, entryId: String, values: [String: JSONValue]) async throws {
        _ = try await rpc("submitUserForm", args: .object([
            "agentId": .string(agentId),
            "entryId": .string(entryId),
            "values": .object(values),
        ]))
    }

    public func dismissUserForm(agentId: String, entryId: String) async throws {
        _ = try await rpc("dismissUserForm", args: .object([
            "agentId": .string(agentId),
            "entryId": .string(entryId),
        ]))
    }

    public func submitSecret(agentId: String, entryId: String, value: String) async throws {
        _ = try await rpc("submitSecret", args: .object([
            "agentId": .string(agentId),
            "entryId": .string(entryId),
            "value": .string(value),
        ]))
    }

    // MARK: - Chunked Attachment Upload & Readback (§2.3)

    public static func sanitizeFilename(_ raw: String) -> String {
        let cleaned = raw
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "\\", with: "_")
            .filter { !$0.isASCII || ($0.asciiValue ?? 32) >= 32 }
        let safe = (cleaned == "." || cleaned == ".." || cleaned.isEmpty) ? "attachment" : cleaned
        return String(safe.prefix(220))
    }

    public static func validateUploadSize(filename: String, byteCount: Int) throws {
        if byteCount < 0 {
            throw RokBotError.invalidResponse("Invalid attachment size")
        }
    }

    public func uploadAttachmentChunked(
        agentId: String,
        uploadId: String = UUID().uuidString,
        filename: String,
        data: Data,
        startOffset: Int = 0,
        chunkSize: Int = RokBotHTTPClient.defaultChunkSize,
        onProgress: (@Sendable (Double) async -> Void)? = nil
    ) async throws -> String {
        let safeName = Self.sanitizeFilename(filename)
        try Self.validateUploadSize(filename: safeName, byteCount: data.count)

        let totalSize = data.count
        if totalSize == 0 {
            let res = try await rpc("uploadAttachment", args: .object([
                "agentId": .string(agentId),
                "filename": .string(safeName),
                "bytesBase64": .string(""),
            ]))
            await onProgress?(1.0)
            return res["path"]?.text ?? ""
        }

        var offset = max(0, min(startOffset, totalSize))
        while offset < totalSize {
            let end = min(totalSize, offset + max(1024, chunkSize))
            let slice = data.subdata(in: offset..<end)
            let b64 = slice.base64EncodedString()
            let res = try await rpc("uploadAttachmentChunk", args: .object([
                "agentId": .string(agentId),
                "uploadId": .string(uploadId),
                "filename": .string(safeName),
                "offset": .number(Double(offset)),
                "totalSize": .number(Double(totalSize)),
                "bytesBase64": .string(b64),
            ]), timeout: 60)

            offset = end
            await onProgress?(Double(offset) / Double(totalSize))
            if let committed = res["committedPath"]?.text {
                return committed
            }
        }
        throw RokBotError.invalidResponse("Upload completed without committedPath")
    }

    public func readAttachmentImage(path: String, agentId: String? = nil) async throws -> String? {
        var args: [String: JSONValue] = ["path": .string(path)]
        if let cleanAgent = agentId?.trimmingCharacters(in: .whitespacesAndNewlines), !cleanAgent.isEmpty {
            args["agentId"] = .string(cleanAgent)
        }
        let res = try await rpc("readAttachmentImage", args: .object(args))
        return res["dataUrl"]?.text
    }

    public func attachmentStreamURL(
        agentId: String,
        path: String,
        download: Bool = false,
        maxWidth: Int? = nil
    ) -> URL? {
        guard let base = baseURL else { return nil }
        var comps = URLComponents(url: base.appendingPathComponent("local/attachments/stream"), resolvingAgainstBaseURL: false)
        var items = [
            URLQueryItem(name: "agentId", value: agentId),
            URLQueryItem(name: "path", value: path),
        ]
        if download {
            items.append(URLQueryItem(name: "download", value: "1"))
        } else if let maxWidth, maxWidth >= 128 {
            items.append(URLQueryItem(name: "w", value: String(maxWidth)))
        }
        comps?.queryItems = items
        return comps?.url
    }

    public func supportsAttachmentStream(agentId: String, path: String) async -> Bool {
        guard let base = baseURL else { return false }
        let originKey = base.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        if let cached = attachmentStreamSupportByOrigin[originKey] {
            return cached
        }
        var comps = URLComponents(url: base.appendingPathComponent("local/attachments/stream"), resolvingAgainstBaseURL: false)
        comps?.queryItems = [
            URLQueryItem(name: "agentId", value: agentId),
            URLQueryItem(name: "path", value: path),
        ]
        guard let url = comps?.url else { return false }
        var req = URLRequest(url: url)
        req.httpMethod = "GET"
        req.timeoutInterval = 12
        req.setValue("bytes=0-0", forHTTPHeaderField: "Range")
        if let token, !token.isEmpty {
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        do {
            let (_, httpResp) = try await transport.data(for: req)
            if httpResp.statusCode == 404 || httpResp.statusCode == 405 || httpResp.statusCode == 501 {
                attachmentStreamSupportByOrigin[originKey] = false
                return false
            }
            if (200...299).contains(httpResp.statusCode) {
                attachmentStreamSupportByOrigin[originKey] = true
                return true
            }
        } catch {
            // Do not permanently cache transient network failures.
        }
        return false
    }

    public func readAttachmentChunk(
        agentId: String,
        path: String,
        offset: Int,
        length: Int = defaultChunkSize
    ) async throws -> (data: Data, totalSize: Int, mime: String) {
        let res = try await rpc("readAttachmentChunk", args: .object([
            "agentId": .string(agentId),
            "path": .string(path),
            "offset": .number(Double(offset)),
            "length": .number(Double(length)),
        ]), timeout: 45)
        let b64 = res["bytesBase64"]?.text ?? ""
        guard let decoded = Data(base64Encoded: b64) else {
            throw RokBotError.invalidResponse("Invalid base64 chunk")
        }
        let total = res["totalSize"]?.double.map { Int($0) } ?? decoded.count
        let mime = res["mime"]?.text ?? "application/octet-stream"
        return (decoded, total, mime)
    }

    public func downloadAttachmentToTempFile(
        agentId: String,
        path: String,
        filenameHint: String
    ) async throws -> URL {
        let trimmed = path.trimmingCharacters(in: .whitespacesAndNewlines)
        let stripped: String
        if trimmed.lowercased().hasPrefix("file://") {
            stripped = String(trimmed.dropFirst("file://".count))
        } else {
            stripped = trimmed
        }
        var candidates: [String] = []
        for c in [trimmed, stripped, "file://\(stripped)"] where !c.isEmpty && !candidates.contains(c) {
            candidates.append(c)
        }
        let rawName = filenameHint.isEmpty ? (stripped as NSString).lastPathComponent : filenameHint
        let safeName = rawName.replacingOccurrences(of: "[^A-Za-z0-9._-]", with: "_", options: .regularExpression)
        let finalName = safeName.isEmpty ? "media.mp4" : safeName
        var stableHash: UInt64 = 14695981039346656037
        for byte in "\(agentId)|\(trimmed)".utf8 {
            stableHash ^= UInt64(byte)
            stableHash &*= 1099511628211
        }
        let dest = FileManager.default.temporaryDirectory
            .appendingPathComponent("rokbot_att_\(String(stableHash, radix: 16))_\(finalName)")
        if let attrs = try? FileManager.default.attributesOfItem(atPath: dest.path),
           let size = attrs[.size] as? NSNumber,
           size.int64Value > 0 {
            return dest
        }

        let part = dest.appendingPathExtension("part")
        var lastError: Error = RokBotError.invalidResponse("Empty attachment")
        for candidate in candidates {
            try? FileManager.default.removeItem(at: part)
            FileManager.default.createFile(atPath: part.path, contents: nil)
            do {
                let handle = try FileHandle(forWritingTo: part)
                defer { try? handle.close() }
                var offset = 0
                while true {
                    let chunk = try await readAttachmentChunk(agentId: agentId, path: candidate, offset: offset)
                    if chunk.data.isEmpty { break }
                    try handle.write(contentsOf: chunk.data)
                    offset += chunk.data.count
                    if offset >= chunk.totalSize { break }
                }
                if offset > 0 {
                    try? FileManager.default.removeItem(at: dest)
                    try FileManager.default.moveItem(at: part, to: dest)
                    return dest
                }
            } catch {
                lastError = error
            }
            try? FileManager.default.removeItem(at: part)
        }
        throw lastError
    }

    public func issueAudioStreamTicket(path: String, agentId: String) async throws -> (url: URL, expiresAtMs: Double?)? {
        let json = try await sendJSON("POST", path: "/local/audio/ticket", body: .object([
            "agentId": .string(agentId),
            "path": .string(path),
        ]), timeout: 15)
        guard let streamPath = json["streamUrl"]?.text, !streamPath.isEmpty,
              let base = await currentBaseURL(),
              let resolved = URL(string: streamPath, relativeTo: base)?.absoluteURL else {
            return nil
        }
        return (resolved, json["exp"]?.double)
    }
}
