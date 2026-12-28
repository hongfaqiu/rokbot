import Foundation

extension RokBotHTTPClient {
    // MARK: - Webhooks (Round 16)

    public func listWebhooks(agentId: String? = nil) async throws -> [WebhookRecord] {
        let path: String
        if let agentId, !agentId.isEmpty {
            path = "/local/webhooks?agentId=\(urlEscaped(agentId))"
        } else {
            path = "/local/webhooks"
        }
        let json = try await getJSON(path)
        return (json["webhooks"]?.array ?? []).compactMap(WebhookRecord.init(json:))
    }

    public func createWebhook(
        name: String,
        agentId: String?,
        direction: String,
        targetUrl: String?,
        events: [String],
        enabled: Bool = true
    ) async throws -> WebhookCreateResult {
        var body: [String: JSONValue] = [
            "name": .string(name),
            "direction": .string(direction),
            "events": .array(events.map(JSONValue.string)),
            "enabled": .bool(enabled),
        ]
        if let agentId, !agentId.isEmpty {
            body["agentId"] = .string(agentId)
        }
        if let targetUrl, !targetUrl.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            body["targetUrl"] = .string(targetUrl.trimmingCharacters(in: .whitespacesAndNewlines))
        }
        let json = try await sendJSON("POST", path: "/local/webhooks", body: .object(body))
        guard let result = WebhookCreateResult(json: json) else {
            throw RokBotError.invalidResponse("Malformed webhook response")
        }
        return result
    }

    public func updateWebhook(id: String, patch: [String: JSONValue]) async throws -> WebhookRecord? {
        let json = try await sendJSON("PATCH", path: "/local/webhooks/\(urlEscaped(id))", body: .object(patch))
        return json["webhook"].flatMap(WebhookRecord.init(json:))
    }

    public func deleteWebhook(id: String) async throws {
        _ = try await sendJSON("DELETE", path: "/local/webhooks/\(urlEscaped(id))", body: nil)
    }

    public func testWebhook(id: String) async throws -> WebhookDeliveryLog? {
        let json = try await sendJSON("POST", path: "/local/webhooks/\(urlEscaped(id))/test", body: .object([:]))
        return json["delivery"].flatMap(WebhookDeliveryLog.init(json:))
    }

    public func getWebhookLogs(id: String) async throws -> [WebhookDeliveryLog] {
        let json = try await getJSON("/local/webhooks/\(urlEscaped(id))/logs")
        return (json["logs"]?.array ?? []).compactMap(WebhookDeliveryLog.init(json:))
    }

    public func getConnectors() async throws -> JSONValue { try await getJSON("/local/connectors") }

    public func getConnectorsCatalog() async throws -> JSONValue {
        try await getJSON("/local/connectors/catalog")
    }

    public func installConnector(_ payload: [String: JSONValue]) async throws -> JSONValue {
        try await sendJSON("POST", path: "/local/connectors", body: .object(payload))
    }

    public func updateConnector(id: String, patch: [String: JSONValue]) async throws -> JSONValue {
        try await sendJSON("PATCH", path: "/local/connectors/\(urlEscaped(id))", body: .object(patch))
    }

    public func deleteConnector(id: String) async throws {
        _ = try await sendJSON("DELETE", path: "/local/connectors/\(urlEscaped(id))", body: nil)
    }

    public func testConnector(id: String) async throws -> ConnectorHealthResult {
        let json = try await sendJSON("POST", path: "/local/connectors/\(urlEscaped(id))/test", body: .object([:]))
        return ConnectorHealthResult(json: json, fallbackId: id)
    }

    public func toggleConnectorTool(connectorId: String, toolName: String, disabled: Bool) async throws {
        _ = try await sendJSON("POST", path: "/local/connectors/\(urlEscaped(connectorId))/tools/toggle", body: .object([
            "toolName": .string(toolName),
            "disabled": .bool(disabled),
        ]))
    }

    public func connectConnectorAccount(connectorId: String, label: String?, token: String?) async throws -> JSONValue {
        var body: [String: JSONValue] = [:]
        if let label, !label.isEmpty { body["label"] = .string(label) }
        if let token, !token.isEmpty { body["token"] = .string(token) }
        return try await sendJSON("POST", path: "/local/connectors/\(urlEscaped(connectorId))/accounts", body: .object(body))
    }

    public func authorizeConnector(
        id: String,
        returnTo: String = "client",
        accountKey: String? = nil,
        redirectUri: String? = nil
    ) async throws -> ConnectorOAuthStartResponse {
        var body: [String: JSONValue] = [
            "returnTo": .string(returnTo),
        ]
        if let accountKey, !accountKey.isEmpty {
            body["accountKey"] = .string(accountKey)
        }
        if let redirectUri, !redirectUri.isEmpty {
            body["redirectUri"] = .string(redirectUri)
        }
        let json = try await sendJSON("POST", path: "/local/connectors/\(urlEscaped(id))/authorize", body: .object(body))
        return ConnectorOAuthStartResponse(json: json)
    }

    public func completeConnectorOAuth(state: String, code: String) async throws {
        _ = try await rpc("completeMcpOAuth", args: .object([
            "stateId": .string(state),
            "authorizationCode": .string(code),
        ]))
    }

    public func removeConnectorAccount(connectorId: String, accountId: String) async throws {
        _ = try await sendJSON("DELETE", path: "/local/connectors/\(urlEscaped(connectorId))/accounts/\(urlEscaped(accountId))", body: nil)
    }

    public func importRokBotApp(json: JSONValue) async throws -> JSONValue {
        try await sendJSON("POST", path: "/local/connectors/import", body: json)
    }

    public func getBotToolPermissions(agentId: String) async throws -> BotToolPermissions {
        let json = try await getJSON("/local/agents/\(urlEscaped(agentId))/tool-permissions")
        return BotToolPermissions(json: json, fallbackAgentId: agentId)
    }

    public func putBotToolPermissions(agentId: String, permissions: BotToolPermissions) async throws -> BotToolPermissions {
        let json = try await sendJSON("PUT", path: "/local/agents/\(urlEscaped(agentId))/tool-permissions", body: permissions.toJSON())
        return BotToolPermissions(json: json, fallbackAgentId: agentId)
    }

    public func triggerCuaAction(computerId: String, action: [String: JSONValue]) async throws -> JSONValue {
        try await sendJSON("POST", path: "/local/computers/\(urlEscaped(computerId))/cua", body: .object(action))
    }

    public func setComputerControlEnabled(_ enabled: Bool) async throws -> JSONValue {
        try await sendJSON("PATCH", path: "/local/computers/cua/settings", body: .object(["enabled": .bool(enabled)]))
    }

    public func updateComputer(computerId: String, cuaEnabled: Bool? = nil, label: String? = nil) async throws -> JSONValue {
        var body: [String: JSONValue] = [:]
        if let cuaEnabled { body["cuaEnabled"] = .bool(cuaEnabled) }
        if let label { body["label"] = .string(label) }
        return try await sendJSON("PATCH", path: "/local/computers/\(urlEscaped(computerId))", body: .object(body))
    }

    public func emergencyStopComputer(computerId: String, reason: String = "ios") async throws -> JSONValue {
        try await sendJSON("POST", path: "/local/computers/\(urlEscaped(computerId))/cua/stop", body: .object(["reason": .string(reason)]))
    }

    public func resetComputerEmergencyStop(computerId: String) async throws -> JSONValue {
        try await sendJSON("POST", path: "/local/computers/\(urlEscaped(computerId))/cua/reset-stop", body: .object([:]))
    }

    public func getAgentSkills(agentId: String) async throws -> [JSONValue] {
        let json = try await getJSON("/local/agents/\(urlEscaped(agentId))/skills")
        return json["skills"]?.array ?? json.array ?? []
    }

    public func saveAgentSkill(agentId: String, skillId: String?, name: String, content: String) async throws -> JSONValue {
        var body: [String: JSONValue] = ["name": .string(name), "content": .string(content)]
        if let skillId { body["skillId"] = .string(skillId) }
        return try await sendJSON("POST", path: "/local/agents/\(urlEscaped(agentId))/skills", body: .object(body))
    }

    /// Deletes a skill. Tries the agent-scoped route first, then the flat `/local/skills/{id}` route.
    public func deleteAgentSkill(agentId: String, skillId: String) async throws {
        do {
            _ = try await sendJSON("DELETE", path: "/local/agents/\(urlEscaped(agentId))/skills/\(urlEscaped(skillId))", body: nil)
        } catch {
            _ = try await sendJSON("DELETE", path: "/local/skills/\(urlEscaped(skillId))", body: nil)
        }
    }

    public func getSkillRevisions(agentId: String, skillId: String) async throws -> [JSONValue] {
        let json = try await getJSON("/local/agents/\(urlEscaped(agentId))/skills/\(urlEscaped(skillId))/revisions")
        return json["revisions"]?.array ?? json.array ?? []
    }

    public func restoreSkillRevision(agentId: String, skillId: String, revisionId: String) async throws -> JSONValue {
        try await sendJSON("POST", path: "/local/agents/\(urlEscaped(agentId))/skills/\(urlEscaped(skillId))/restore", body: .object([
            "revisionId": .string(revisionId),
        ]))
    }

    public func getProfile() async throws -> JSONValue { try await getJSON("/local/profile") }
    public func fetchProfile() async throws -> ProfileResponse { ProfileResponse(json: try await getProfile()) }
    public func putProfile(displayName: String?, avatarDataUrl: String?) async throws -> JSONValue {
        var body: [String: JSONValue] = ["avatarDataUrl": avatarDataUrl.map(JSONValue.string) ?? .null]
        if let displayName { body["displayName"] = .string(displayName) }
        return try await sendJSON("PUT", path: "/local/profile", body: .object(body))
    }

    public func updateProfile(
        displayName: String? = nil,
        avatarDataUrl: String? = nil,
        includeAvatarNull: Bool = false
    ) async throws -> ProfileResponse {
        var body: [String: JSONValue] = [:]
        if let displayName { body["displayName"] = .string(displayName) }
        if let avatarDataUrl {
            body["avatarDataUrl"] = .string(avatarDataUrl)
        } else if includeAvatarNull {
            body["avatarDataUrl"] = .null
        }
        let json = try await sendJSON("PUT", path: "/local/profile", body: .object(body))
        return ProfileResponse(json: json)
    }

    public func deleteProfileAvatar() async throws -> ProfileResponse {
        do {
            let json = try await sendJSON("DELETE", path: "/local/profile/avatar", body: nil, timeout: 20)
            return ProfileResponse(json: json)
        } catch let err as RokBotError where err.statusCode == 404 || err.statusCode == 405 || err.statusCode == 501 {
            return try await updateProfile(displayName: nil, avatarDataUrl: nil, includeAvatarNull: true)
        }
    }

    public func changePassword(
        currentPassword: String,
        newPassword: String,
        revokeOtherDevices: Bool = false
    ) async throws -> ChangePasswordResponse {
        var body: [String: JSONValue] = [
            "currentPassword": .string(currentPassword),
            "newPassword": .string(newPassword),
        ]
        if revokeOtherDevices { body["revokeOtherDevices"] = .bool(true) }
        let json = try await sendJSON("POST", path: "/local/account/password", body: .object(body))
        return ChangePasswordResponse(json: json)
    }

    public func listMyDevices() async throws -> [DeviceInfo] {
        let json = try await getJSON("/local/devices")
        let arr = json.array ?? json["devices"]?.array ?? json["items"]?.array ?? []
        return arr.compactMap(DeviceInfo.init(json:))
    }

    public func revokeMyDevice(deviceId: String) async throws {
        _ = try await sendJSON("POST", path: "/local/devices/\(urlEscaped(deviceId))/revoke", body: .object([:]))
    }

    public func getUsage(period: String = "today", timeZone: String = TimeZone.current.identifier) async throws -> JSONValue {
        try await getJSON("/local/usage?timeZone=\(urlEscaped(timeZone))&period=\(urlEscaped(period))")
    }

    public func getUsageReport(
        range: String = "today",
        timeZone: String = TimeZone.current.identifier,
        scope: String = "self",
        agentId: String? = nil
    ) async throws -> JSONValue {
        var filters: [String: String] = [:]
        if let agentId, !agentId.isEmpty { filters["agent"] = agentId }
        return try await getUsageReportV2(
            range: range,
            from: nil,
            to: nil,
            timeZone: timeZone,
            scope: scope,
            filters: filters,
            offset: 0,
            limit: UsageReportV2.pageSize
        )
    }

    public func getUsageReportV2(
        range: String = "today",
        from: String? = nil,
        to: String? = nil,
        timeZone: String = TimeZone.current.identifier,
        scope: String = "self",
        filters: [String: String] = [:],
        offset: Int = 0,
        limit: Int = UsageReportV2.pageSize
    ) async throws -> JSONValue {
        let safeRange = range.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "today" : range.trimmingCharacters(in: .whitespacesAndNewlines)
        var path = "/local/usage/report?timeZone=\(urlQueryValueEscaped(timeZone))&range=\(urlQueryValueEscaped(safeRange))"
        if safeRange == "custom", let from, !from.isEmpty, let to, !to.isEmpty {
            path += "&from=\(urlQueryValueEscaped(from))&to=\(urlQueryValueEscaped(to))"
        }
        if !scope.isEmpty {
            path += "&scope=\(urlQueryValueEscaped(scope))"
        }
        for key in UsageReportV2.filterKeys {
            if let v = filters[key], !v.isEmpty {
                path += "&\(key)=\(urlQueryValueEscaped(v))"
            }
        }
        path += "&offset=\(max(0, offset))&limit=\(max(1, limit))"
        return try await getJSON(path)
    }

    public func getUsageReportCSV(
        range: String = "today",
        timeZone: String = TimeZone.current.identifier,
        scope: String = "self",
        agentId: String? = nil
    ) async throws -> String {
        var filters: [String: String] = [:]
        if let agentId, !agentId.isEmpty { filters["agent"] = agentId }
        return try await getUsageReportCSVV2(
            range: range,
            from: nil,
            to: nil,
            timeZone: timeZone,
            scope: scope,
            filters: filters
        )
    }

    public func getUsageReportCSVV2(
        range: String = "today",
        from: String? = nil,
        to: String? = nil,
        timeZone: String = TimeZone.current.identifier,
        scope: String = "self",
        filters: [String: String] = [:]
    ) async throws -> String {
        let safeRange = range.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "today" : range.trimmingCharacters(in: .whitespacesAndNewlines)
        var path = "/local/usage/report?timeZone=\(urlQueryValueEscaped(timeZone))&range=\(urlQueryValueEscaped(safeRange))"
        if safeRange == "custom", let from, !from.isEmpty, let to, !to.isEmpty {
            path += "&from=\(urlQueryValueEscaped(from))&to=\(urlQueryValueEscaped(to))"
        }
        if !scope.isEmpty {
            path += "&scope=\(urlQueryValueEscaped(scope))"
        }
        for key in UsageReportV2.filterKeys {
            if let v = filters[key], !v.isEmpty {
                path += "&\(key)=\(urlQueryValueEscaped(v))"
            }
        }
        path += "&export=csv"
        var req = try buildRequest(method: "GET", path: path, body: nil, timeout: 45)
        req.setValue("text/csv, application/json;q=0.9", forHTTPHeaderField: "Accept")
        let (data, _) = try await execute(req)
        if let parsed = try? JSONValue.decode(data), let wrapped = parsed["csv"]?.text {
            return wrapped
        }
        return String(data: data, encoding: .utf8) ?? ""
    }

    public func listSignedInDevices() async throws -> JSONValue {
        do {
            return try await getJSON("/local/devices")
        } catch let err as RokBotError where err.statusCode == 404 {
            return try await sendJSON("POST", path: "/api/listDevices", body: .object([:]))
        }
    }

    public func revokeSignedInDevice(deviceId: String) async throws {
        do {
            _ = try await sendJSON("POST", path: "/local/devices/\(urlEscaped(deviceId))/revoke", body: .object([:]))
        } catch let err as RokBotError where err.statusCode == 404 {
            _ = try await sendJSON("POST", path: "/api/revokeDevice", body: .object(["deviceId": .string(deviceId)]))
        }
    }

    public func getComputers() async throws -> JSONValue { try await getJSON("/local/computers") }

    public func getDeviceInfo() async throws -> JSONValue { try await getJSON("/local/device") }
    public func revokeThisDevice() async throws {
        _ = try await sendJSON("POST", path: "/local/device/revoke", body: .object([:]))
    }

    public func registerPushDevice(deviceToken: String, topic: String, sandbox: Bool) async throws -> JSONValue {
        let body: JSONValue = .object([
            "pushCapable": .bool(true),
            "locale": .string(L10n.effectiveLocaleCode),
            "push": .object([
                "provider": .string("apns"),
                "deviceToken": .string(deviceToken),
                "topic": .string(topic),
                "sandbox": .bool(sandbox),
            ]),
        ])
        return try await sendJSON("PUT", path: "/local/device", body: body)
    }

    public func getNotificationSettings() async throws -> JSONValue { try await getJSON("/local/notification-settings") }
    public func fetchNotificationSettings() async throws -> NotificationSettings {
        NotificationSettings(json: try await getNotificationSettings())
    }
    public func putNotificationSettings(frequency: String) async throws -> JSONValue {
        try await sendJSON("PUT", path: "/local/notification-settings", body: .object(["frequency": .string(frequency)]))
    }
    public func updateNotificationSettings(
        frequency: String? = nil,
        sound: String? = nil,
        playSound: Bool? = nil
    ) async throws -> NotificationSettings {
        var obj: [String: JSONValue] = [:]
        if let frequency, !frequency.isEmpty { obj["frequency"] = .string(frequency) }
        if let sound, !sound.isEmpty { obj["sound"] = .string(sound) }
        if let playSound { obj["playSound"] = .bool(playSound) }
        let json = try await sendJSON("PUT", path: "/local/notification-settings", body: .object(obj))
        return NotificationSettings(json: json)
    }

    public func getNotifications() async throws -> [HostNotification] {
        let json = try await getJSON("/notifications")
        return (json.array ?? []).compactMap(HostNotification.init(json:))
    }

    public func markNotificationRead(id: String) async throws {
        _ = try await sendJSON("POST", path: "/notifications/\(urlEscaped(id))/read", body: .object([:]))
    }

    public func markAllNotificationsRead() async throws {
        _ = try await sendJSON("POST", path: "/notifications/read-all", body: .object([:]))
    }

    public func clearNotifications() async throws {
        _ = try await sendJSON("DELETE", path: "/notifications", body: nil)
    }

    public func sendTestPush(agentId: String? = nil) async throws -> JSONValue {
        var body: [String: JSONValue] = ["bypassForeground": .bool(true)]
        if let agentId { body["agentId"] = .string(agentId) }
        return try await sendJSON("POST", path: "/local/device/push/test", body: .object(body))
    }

    public func transcribeAudio(wavBase64: String, mimeType: String = "audio/wav", language: String? = nil) async throws -> String {
        var body: [String: JSONValue] = ["audioBase64": .string(wavBase64), "mimeType": .string(mimeType)]
        if let language { body["language"] = .string(language) }
        let json = try await sendJSON("POST", path: "/local/audio/transcriptions", body: .object(body), timeout: 125)
        return json["text"]?.string ?? ""
    }

    public func synthesizeSpeech(text: String, agentId: String? = nil, voiceId: String? = nil) async throws -> (Data, String) {
        var body: [String: JSONValue] = ["text": .string(text)]
        if let agentId { body["agentId"] = .string(agentId) }
        if let voiceId { body["voiceId"] = .string(voiceId) }
        let req = try buildRequest(method: "POST", path: "/local/audio/speech", body: bodyEncoded(.object(body)), timeout: 45)
        let (data, http) = try await execute(req)
        let ct = http.value(forHTTPHeaderField: "Content-Type") ?? "audio/mpeg"
        return (data, ct)
    }

    public func createVoiceSession(
        agentId: String,
        voiceId: String? = nil,
        speed: Double? = nil,
        incomingCallId: String? = nil
    ) async throws -> JSONValue {
        var body: [String: JSONValue] = [
            "agentId": .string(agentId),
            "audioProcessing": .string("native-aec-v1"),
        ]
        let cleanVoiceId = voiceId?.trimmingCharacters(in: .whitespacesAndNewlines)
        let validVoiceId = (cleanVoiceId?.isEmpty == false) ? cleanVoiceId : nil
        let validSpeed = speed.flatMap { (0.5...2.0).contains($0) ? $0 : nil }
        if validVoiceId != nil || validSpeed != nil {
            var voiceObj: [String: JSONValue] = [:]
            if let validVoiceId { voiceObj["id"] = .string(validVoiceId) }
            if let validSpeed { voiceObj["speed"] = .number(validSpeed) }
            body["voice"] = .object(voiceObj)
        }
        if let incomingCallId, !incomingCallId.isEmpty {
            body["incomingCallId"] = .string(incomingCallId)
        }
        return try await sendJSON("POST", path: "/local/voice/session", body: .object(body))
    }

    public func getActiveIncomingCall() async throws -> IncomingVoiceCall? {
        let json = try await getJSON("/local/voice/incoming")
        guard let callObj = json["call"], callObj.object != nil else { return nil }
        return IncomingVoiceCall(json: callObj)
    }

    @discardableResult
    public func respondIncomingCall(callId: String, action: String) async throws -> JSONValue {
        try await sendJSON(
            "POST",
            path: "/local/voice/incoming/\(urlEscaped(callId))/respond",
            body: .object(["action": .string(action)]),
            timeout: 15
        )
    }

    @discardableResult
    public func triggerProactiveCall(
        agentId: String,
        reason: String? = nil,
        openingLine: String? = nil,
        urgent: Bool = false,
        test: Bool = false
    ) async throws -> JSONValue {
        var body: [String: JSONValue] = ["test": .bool(test), "urgent": .bool(urgent)]
        if let reason, !reason.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            body["reason"] = .string(reason.trimmingCharacters(in: .whitespacesAndNewlines))
        }
        if let openingLine, !openingLine.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            body["openingLine"] = .string(openingLine.trimmingCharacters(in: .whitespacesAndNewlines))
        }
        return try await sendJSON(
            "POST",
            path: "/local/agents/\(urlEscaped(agentId))/proactive-call",
            body: .object(body),
            timeout: 20
        )
    }

    public func getVoiceOptions() async throws -> JSONValue { try await getJSON("/local/voice/options") }

    public func fetchVoiceOptions() async throws -> VoiceOptionsResponse {
        VoiceOptionsResponse(json: try await getVoiceOptions())
    }

    @discardableResult
    public func setVoicePreference(
        agentId: String,
        voiceId: String?,
        speed: Double?
    ) async throws -> VoicePreferenceResponse {
        let cleanId = voiceId?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        var voice: [String: JSONValue] = ["id": .string(cleanId)]
        if let speed { voice["speed"] = .number(speed) }
        let json = try await sendJSON(
            "PUT",
            path: "/local/voice/preference",
            body: .object(["agentId": .string(agentId), "voice": .object(voice)]),
            timeout: 20
        )
        return VoicePreferenceResponse(json: json)
    }

    public func putVoicePreference(agentId: String, voiceId: String?, speed: Double?) async throws {
        _ = try await setVoicePreference(agentId: agentId, voiceId: voiceId, speed: speed)
    }

    public func replayVoiceTurn(
        agentId: String,
        speaker: String,
        text: String,
        voiceId: String? = nil,
        speed: Double? = nil,
        callId: String? = nil
    ) async throws -> VoiceReplayResponse {
        var body: [String: JSONValue] = [
            "agentId": .string(agentId),
            "speaker": .string(speaker),
            "text": .string(text.trimmingCharacters(in: .whitespacesAndNewlines)),
        ]
        if let callId, !callId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            body["callId"] = .string(callId)
        }
        let cleanVoiceId = voiceId?.trimmingCharacters(in: .whitespacesAndNewlines)
        let validVoiceId = (cleanVoiceId?.isEmpty == false) ? cleanVoiceId : nil
        if validVoiceId != nil || speed != nil {
            var voiceObj: [String: JSONValue] = [:]
            if let validVoiceId { voiceObj["id"] = .string(validVoiceId) }
            if let speed { voiceObj["speed"] = .number(speed) }
            body["voice"] = .object(voiceObj)
        }
        let json = try await sendJSON("POST", path: "/local/voice/replay", body: .object(body), timeout: 60)
        return VoiceReplayResponse(json: json)
    }

    public func retryVoiceMemo(agentId: String, entryId: String) async throws {
        _ = try await sendJSON(
            "POST",
            path: "/local/voice/memo/retry",
            body: .object([
                "agentId": .string(agentId),
                "entryId": .string(entryId),
            ]),
            timeout: 30
        )
    }

    public func recordVoiceCall(
        agentId: String,
        callId: String? = nil,
        startedAtMs: Double,
        endedAtMs: Double,
        durationMs: Double,
        turns: [VoiceCallTurn] = [],
        summary: String? = nil,
        ending: String? = nil
    ) async throws -> RecordVoiceCallResponse {
        var args: [String: JSONValue] = [
            "id": .string(agentId),
            "agentId": .string(agentId),
            "startedAtMs": .number(startedAtMs),
            "endedAtMs": .number(endedAtMs),
            "durationMs": .number(durationMs),
        ]
        if let callId, !callId.isEmpty { args["callId"] = .string(callId) }
        if let summary, !summary.isEmpty { args["summary"] = .string(summary) }
        if let ending, !ending.isEmpty { args["ending"] = .string(ending) }
        if !turns.isEmpty {
            args["turns"] = .array(turns.map { t in
                var obj: [String: JSONValue] = [
                    "speaker": .string(t.speaker),
                    "text": .string(t.text),
                    "atMs": .number(t.effectiveTimestampMs),
                    "timestampMs": .number(t.effectiveTimestampMs),
                ]
                if !t.id.isEmpty { obj["id"] = .string(t.id) }
                return .object(obj)
            })
        }
        let json = try await rpc("recordVoiceCall", args: .object(args))
        return RecordVoiceCallResponse(json: json)
    }

    public func transferVoiceCall(
        callId: String,
        fromAgentId: String,
        toAgentId: String,
        reason: String? = nil,
        turns: [VoiceCallTurn] = []
    ) async throws -> JSONValue {
        var body: [String: JSONValue] = [
            "callId": .string(callId),
            "fromAgentId": .string(fromAgentId),
            "toAgentId": .string(toAgentId),
        ]
        if let reason, !reason.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            body["reason"] = .string(reason.trimmingCharacters(in: .whitespacesAndNewlines))
        }
        if !turns.isEmpty {
            body["turns"] = .array(turns.map { t in
                var obj: [String: JSONValue] = [
                    "speaker": .string(t.speaker),
                    "text": .string(t.text),
                    "atMs": .number(t.effectiveTimestampMs),
                ]
                if !t.id.isEmpty { obj["id"] = .string(t.id) }
                return .object(obj)
            })
        }
        return try await sendJSON("POST", path: "/local/voice/transfer", body: .object(body), timeout: 25)
    }

    public func submitVoiceCallFeedback(
        agentId: String,
        callId: String? = nil,
        rating: String,
        comment: String? = nil
    ) async throws {
        var body: [String: JSONValue] = [
            "agentId": .string(agentId),
            "rating": .string(rating),
        ]
        if let callId, !callId.isEmpty {
            body["callId"] = .string(callId)
        }
        let trimmedComment = comment?.trimmingCharacters(in: .whitespacesAndNewlines)
        if let trimmedComment, !trimmedComment.isEmpty {
            body["comment"] = .string(trimmedComment)
        }
        _ = try await sendJSON("POST", path: "/local/voice/feedback", body: .object(body), timeout: 15)
    }

    public func generateAvatarResponse(prompt: String, agentId: String? = nil) async throws -> AvatarGenerateResponse {
        let trimmed = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        var body: [String: JSONValue] = [
            "subject": .string(trimmed),
            "prompt": .string(trimmed),
            "aspectRatio": .string("1:1"),
        ]
        if let agentId, !agentId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            body["agentId"] = .string(agentId)
        }
        let json = try await sendJSON("POST", path: "/local/avatar/generate", body: .object(body), timeout: 200)
        return AvatarGenerateResponse(json: json).normalized()
    }

    public func generateAvatar(prompt: String, agentId: String?) async throws -> String? {
        let resp = try await generateAvatarResponse(prompt: prompt, agentId: agentId)
        if let img = resp.resolvedImageBase64, !img.isEmpty {
            return img
        }
        if let errMsg = resp.errorMessage, !errMsg.isEmpty {
            throw RokBotError.httpStatus(resp.parsedError?.providerStatusCode ?? 500, errMsg)
        }
        return nil
    }

    public func fetchAuthenticatedBytes(pathOrUrl: String) async throws -> Data {
        let req = try buildRequest(method: "GET", path: pathOrUrl, body: nil, timeout: 12)
        // Do NOT reset the shared URLSession on individual avatar/media failures (prevents cancelling concurrent RPCs).
        let (data, _) = try await execute(req, retryOnceOnTransportReset: false)
        return data
    }

    public func getVoiceCall(agentId: String, callId: String) async throws -> VoiceCallRecord? {
        let json = try await rpc(
            "getVoiceCall",
            args: .object([
                "id": .string(agentId),
                "callId": .string(callId),
            ]),
            timeout: 15
        )
        return Self.parseGetVoiceCallResponse(json, callId: callId)
    }

    public static func parseGetVoiceCallResponse(_ json: JSONValue, callId: String) -> VoiceCallRecord? {
        if json.isNull { return nil }
        // Legacy Host returns direct SandVoiceCallRecord { callId, startedAtMs, endedAtMs, durationMs, ending, turns: [...] }
        if json["turns"]?.array != nil || json["callId"]?.text != nil {
            return VoiceCallRecord(json: json, fallbackId: callId)
        }
        // host-native returns { active, lastCall: { id, callId?, turns: [...] } | null }
        if let lastCall = json["lastCall"], lastCall.object != nil {
            let lastId = lastCall["callId"]?.text ?? lastCall["id"]?.text ?? ""
            if callId.isEmpty || lastId == callId {
                return VoiceCallRecord(json: lastCall, fallbackId: callId)
            }
        }
        if let callObj = json["call"], callObj.object != nil {
            return VoiceCallRecord(json: callObj, fallbackId: callId)
        }
        return nil
    }

    public func resolveAbsoluteURL(pathOrUrl: String) -> URL? {
        if let abs = URL(string: pathOrUrl), abs.scheme != nil {
            return abs
        }
        guard let baseURL else { return nil }
        return URL(string: pathOrUrl, relativeTo: baseURL)?.absoluteURL
    }

    // MARK: - Memory v2 (/local/memory*)

    public func getUserMemory() async throws -> BotMemoryDocument {
        let json = try await getJSON("/local/memory")
        return BotMemoryDocument(json: json)
    }

    public func putUserMemory(content: String) async throws -> BotMemoryDocument {
        let json = try await sendJSON("PUT", path: "/local/memory", body: .object(["content": .string(content)]))
        return BotMemoryDocument(json: json)
    }

    public func createMemoryItem(
        scope: String = "agent",
        agentId: String? = nil,
        category: String = "fact",
        content: String,
        pinned: Bool = false
    ) async throws -> BotMemoryItem {
        var body: [String: JSONValue] = [
            "scope": .string(scope),
            "category": .string(category),
            "content": .string(content),
            "pinned": .bool(pinned),
        ]
        if scope == "agent", let agentId, !agentId.isEmpty {
            body["agentId"] = .string(agentId)
        }
        let resp = try await sendJSON("POST", path: "/local/memory/items", body: .object(body))
        guard let item = BotMemoryItem(json: resp["item"] ?? resp) else {
            throw RokBotError.invalidResponse("Invalid memory item response")
        }
        return item
    }

    public func updateMemoryItem(
        id: String,
        category: String? = nil,
        status: String? = nil,
        content: String? = nil,
        pinned: Bool? = nil
    ) async throws -> BotMemoryItem {
        var body: [String: JSONValue] = [:]
        if let category { body["category"] = .string(category) }
        if let status { body["status"] = .string(status) }
        if let content { body["content"] = .string(content) }
        if let pinned { body["pinned"] = .bool(pinned) }
        let resp = try await sendJSON("PATCH", path: "/local/memory/items/\(urlEscaped(id))", body: .object(body))
        guard let item = BotMemoryItem(json: resp["item"] ?? resp) else {
            throw RokBotError.invalidResponse("Invalid memory item response")
        }
        return item
    }

    public func deleteMemoryItem(id: String) async throws {
        _ = try await sendJSON("DELETE", path: "/local/memory/items/\(urlEscaped(id))", body: nil)
    }

    public func extractAgentMemoryNow(agentId: String) async throws -> MemoryExtractResult {
        let resp = try await sendJSON("POST", path: "/local/agents/\(urlEscaped(agentId))/memory/extract", body: .object([:]))
        return MemoryExtractResult(json: resp)
    }

    public func setAgentMemoryLearnEnabled(agentId: String, learnEnabled: Bool) async throws -> Bool {
        let policy = try await updateAgentMemoryPolicy(agentId: agentId, learnEnabled: learnEnabled)
        return policy.learnEnabled
    }

    public func updateAgentMemoryPolicy(
        agentId: String,
        learnEnabled: Bool? = nil,
        sharedMemoryAccess: String? = nil,
        externalProviderEnabled: Bool? = nil
    ) async throws -> AgentMemoryPolicy {
        var obj: [String: JSONValue] = [:]
        if let learnEnabled { obj["learnEnabled"] = .bool(learnEnabled) }
        if let sharedMemoryAccess { obj["sharedMemoryAccess"] = .string(sharedMemoryAccess) }
        if let externalProviderEnabled { obj["externalProviderEnabled"] = .bool(externalProviderEnabled) }
        let resp = try await sendJSON(
            "PATCH",
            path: "/local/agents/\(urlEscaped(agentId))/memory/settings",
            body: .object(obj)
        )
        if let polJson = resp["policy"] {
            return AgentMemoryPolicy(json: polJson)
        }
        return AgentMemoryPolicy(
            learnEnabled: resp["learnEnabled"]?.bool ?? learnEnabled ?? false,
            sharedMemoryAccess: sharedMemoryAccess ?? "read_write",
            externalProviderEnabled: externalProviderEnabled ?? true
        )
    }

    public func runMemoryDream(agentId: String? = nil) async throws -> MemoryDreamResult {
        var body: [String: JSONValue] = ["force": .bool(true)]
        if let agentId, !agentId.isEmpty {
            body["agentId"] = .string(agentId)
        }
        let resp = try await sendJSON("POST", path: "/local/memory/dream", body: .object(body))
        return MemoryDreamResult(json: resp)
    }

    // MARK: - Vault Secrets (/local/secrets)

    public func listVaultSecrets(scope: VaultSecretScope? = nil, agentId: String? = nil) async throws -> [VaultSecretItem] {
        var params: [String] = []
        if let scope {
            params.append("scope=\(urlQueryValueEscaped(scope.rawValue))")
        }
        if let agentId {
            let trimmed = agentId.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty {
                params.append("agentId=\(urlQueryValueEscaped(trimmed))")
            }
        }
        let q = params.isEmpty ? "" : "?\(params.joined(separator: "&"))"
        let resp = try await getJSON("/local/secrets\(q)")
        return (resp["secrets"]?.array ?? []).compactMap(VaultSecretItem.init(json:))
    }

    public func createVaultSecret(
        name: String,
        value: String,
        scope: VaultSecretScope = .global,
        agentId: String? = nil,
        envVarName: String? = nil,
        description: String = ""
    ) async throws -> VaultSecretItem {
        var body: [String: JSONValue] = [
            "name": .string(name.trimmingCharacters(in: .whitespacesAndNewlines)),
            "value": .string(value),
            "scope": .string(scope.rawValue),
        ]
        if scope == .agent, let agentId {
            let trimmed = agentId.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty {
                body["agentId"] = .string(trimmed)
            }
        }
        if let envVarName {
            let trimmed = envVarName.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty {
                body["envVarName"] = .string(trimmed)
            }
        }
        let trimmedDesc = description.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmedDesc.isEmpty {
            body["description"] = .string(trimmedDesc)
        }
        let resp = try await sendJSON("POST", path: "/local/secrets", body: .object(body))
        guard let item = VaultSecretItem(json: resp["secret"] ?? resp) else {
            throw RokBotError.invalidResponse("Invalid vault secret response")
        }
        return item
    }

    public func updateVaultSecret(
        id: String,
        name: String? = nil,
        value: String? = nil,
        scope: VaultSecretScope? = nil,
        agentId: String? = nil,
        clearAgentId: Bool = false,
        envVarName: String? = nil,
        clearEnvVarName: Bool = false,
        description: String? = nil
    ) async throws -> VaultSecretItem {
        var body: [String: JSONValue] = [:]
        if let name {
            body["name"] = .string(name.trimmingCharacters(in: .whitespacesAndNewlines))
        }
        if let value, !value.isEmpty {
            body["value"] = .string(value)
        }
        if let scope {
            body["scope"] = .string(scope.rawValue)
            if scope == .global {
                body["agentId"] = .null
            }
        }
        if clearAgentId {
            body["agentId"] = .null
        } else if let agentId {
            let trimmed = agentId.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty {
                body["agentId"] = .string(trimmed)
            }
        }
        if clearEnvVarName {
            body["envVarName"] = .null
        } else if let envVarName {
            let trimmed = envVarName.trimmingCharacters(in: .whitespacesAndNewlines)
            body["envVarName"] = trimmed.isEmpty ? .null : .string(trimmed)
        }
        if let description {
            body["description"] = .string(description)
        }
        let resp = try await sendJSON("PATCH", path: "/local/secrets/\(urlEscaped(id))", body: .object(body))
        guard let item = VaultSecretItem(json: resp["secret"] ?? resp) else {
            throw RokBotError.invalidResponse("Invalid vault secret response")
        }
        return item
    }

    public func revealVaultSecret(id: String) async throws -> VaultSecretRevealResult {
        let resp = try await sendJSON("POST", path: "/local/secrets/\(urlEscaped(id))/reveal", body: .object([:]))
        let secret = resp["secret"].flatMap(VaultSecretItem.init(json:))
        return VaultSecretRevealResult(secret: secret, value: resp["value"]?.string ?? "")
    }

    public func deleteVaultSecret(id: String) async throws {
        _ = try await sendJSON("DELETE", path: "/local/secrets/\(urlEscaped(id))", body: nil)
    }
}
