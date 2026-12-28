import Foundation

extension RokBotHTTPClient {
    // MARK: - Activity Inbox & RerunFromCard (Track D3)

    public func getActivityInbox(
        status: String? = nil,
        agentId: String? = nil,
        limit: Int = 50
    ) async throws -> [ActivityInboxItem] {
        var queryItems: [String] = ["limit=\(max(1, min(200, limit)))"]
        if let status, !status.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            queryItems.append("status=\(urlEscaped(status))")
        }
        if let agentId, !agentId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            queryItems.append("agentId=\(urlEscaped(agentId))")
        }
        let path = "/local/activity-inbox?\(queryItems.joined(separator: "&"))"
        let json = try await getJSON(path)
        let rawItems = json["items"]?.array ?? json.array ?? []
        return rawItems.compactMap(ActivityInboxItem.init(json:))
    }

    public func markAllActivityInboxRead() async throws {
        _ = try await sendJSON("POST", path: "/local/activity-inbox/read-all", body: .object([:]))
    }

    @discardableResult
    public func setActivityInboxState(
        id: String,
        state: String,
        resolution: String? = nil
    ) async throws -> ActivityInboxItem? {
        var body: [String: JSONValue] = ["state": .string(state)]
        if let resolution, !resolution.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            body["resolution"] = .string(resolution)
        }
        let json = try await sendJSON(
            "POST",
            path: "/local/activity-inbox/\(urlEscaped(id))/state",
            body: .object(body)
        )
        if let itemJson = json["item"] {
            return ActivityInboxItem(json: itemJson)
        }
        return ActivityInboxItem(json: json)
    }

    @discardableResult
    public func rerunAutomationFromCard(
        automationId: String,
        agentId: String? = nil
    ) async throws -> JSONValue {
        var body: [String: JSONValue] = [:]
        if let agentId, !agentId.isEmpty {
            body["agentId"] = .string(agentId)
        }
        return try await sendJSON(
            "POST",
            path: "/local/automations/\(urlEscaped(automationId))/rerun",
            body: .object(body)
        )
    }

    public func getModelConfig() async throws -> JSONValue {
        do {
            return try await getJSON("/local/model", includeAdmin: true)
        } catch let err as RokBotError where err.statusCode == 404 || err.statusCode == 405 || err.statusCode == 501 {
            return .object(["ok": .bool(false), "configured": .bool(false), "canConfigureModel": .bool(false)])
        }
    }
    public func putModelConfig(_ config: JSONValue) async throws -> JSONValue { try await sendJSON("PUT", path: "/local/model", body: config, includeAdmin: true) }
    public func fetchModelCatalog(providerId: String? = nil) async throws -> JSONValue {
        var body: [String: JSONValue] = [:]
        if let providerId { body["providerId"] = .string(providerId) }
        return try await sendJSON("POST", path: "/local/model/catalog", body: .object(body), includeAdmin: true)
    }
    public func testModelConfig(profileId: String?) async throws -> JSONValue {
        var body: [String: JSONValue] = [:]
        if let profileId { body["profileId"] = .string(profileId) }
        return try await sendJSON("POST", path: "/local/model/test", body: .object(body), includeAdmin: true)
    }

    public func getFreeModelPresets() async throws -> [FreeModelPreset] {
        let json = try await getJSON("/local/models/presets")
        return (json["presets"]?.array ?? []).compactMap(FreeModelPreset.init(json:))
    }

    public func quickConnectModelPreset(
        presetId: String,
        apiKey: String?,
        baseUrl: String?,
        model: String?,
        setAsDefault: Bool
    ) async throws -> QuickConnectResponse {
        var body: [String: JSONValue] = [
            "presetId": .string(presetId),
            "setAsDefault": .bool(setAsDefault),
        ]
        if let apiKey, !apiKey.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            body["apiKey"] = .string(apiKey.trimmingCharacters(in: .whitespacesAndNewlines))
        }
        if let baseUrl, !baseUrl.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            body["baseUrl"] = .string(baseUrl.trimmingCharacters(in: .whitespacesAndNewlines))
        }
        if let model, !model.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            body["model"] = .string(model.trimmingCharacters(in: .whitespacesAndNewlines))
        }
        let json = try await sendJSON("POST", path: "/local/models/quick-connect", body: .object(body), includeAdmin: true)
        return QuickConnectResponse(json: json)
    }

    public func getContextInspection(
        agentId: String,
        includeItems: Bool = false,
        workerId: String? = nil
    ) async throws -> JSONValue {
        let q = includeItems ? "1" : "0"
        var path = "/local/context/\(urlEscaped(agentId))?includeItems=\(q)&category=all"
        if let workerId, !workerId.isEmpty {
            path += "&workerId=\(urlEscaped(workerId))"
        }
        return try await getJSON(path)
    }

    public func compactContext(
        agentId: String,
        force: Bool = true,
        scope: String? = nil,
        resetIdleWorkers: Bool? = nil
    ) async throws -> JSONValue {
        var body: [String: JSONValue] = ["force": .bool(force)]
        if let scope, !scope.isEmpty {
            body["scope"] = .string(scope)
        }
        if let resetIdleWorkers {
            body["resetIdleWorkers"] = .bool(resetIdleWorkers)
        }
        return try await sendJSON(
            "POST",
            path: "/local/context/\(urlEscaped(agentId))/compact",
            body: .object(body),
            timeout: 300
        )
    }

    public func slimContext(agentId: String, keepRecentMessages: Int? = nil) async throws -> JSONValue {
        var payload: [String: JSONValue] = [:]
        if let keepRecentMessages {
            payload["keepRecentMessages"] = .number(Double(keepRecentMessages))
        }
        return try await sendJSON(
            "POST",
            path: "/local/context/\(urlEscaped(agentId))/slim",
            body: .object(payload),
            timeout: 300
        )
    }

    public func compactWorkerContext(agentId: String, subagentId: String? = nil) async throws -> JSONValue {
        let path: String
        if let subagentId, !subagentId.isEmpty {
            path = "/local/context/\(urlEscaped(agentId))/workers/\(urlEscaped(subagentId))/compact"
        } else {
            path = "/local/context/\(urlEscaped(agentId))/workers/compact"
        }
        return try await sendJSON(
            "POST",
            path: path,
            body: .object([:]),
            timeout: 180
        )
    }

    public func resetWorkerContext(agentId: String, subagentId: String? = nil) async throws -> JSONValue {
        let path: String
        if let subagentId, !subagentId.isEmpty {
            path = "/local/context/\(urlEscaped(agentId))/workers/\(urlEscaped(subagentId))/reset"
        } else {
            path = "/local/context/\(urlEscaped(agentId))/workers/reset"
        }
        return try await sendJSON(
            "POST",
            path: path,
            body: .object([:]),
            timeout: 60
        )
    }

    public func getProactiveSettings() async throws -> ProactiveSettingsBundle {
        let json = try await getJSON("/local/proactive/settings", retryOnceOnTransportReset: true)
        return ProactiveModelsParser.parseSettings(json)
    }

    public func updateProactiveSettings(_ settings: JSONValue) async throws -> ProactiveSettingsBundle {
        let json = try await sendJSON("PUT", path: "/local/proactive/settings", body: settings, timeout: 20)
        return ProactiveModelsParser.parseSettings(json)
    }

    public func getProactiveHistory(agentId: String? = nil, limit: Int = 25) async throws -> [ProactiveLogItem] {
        var path = "/local/proactive/history?limit=\(max(1, limit))"
        if let agentId, !agentId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            path += "&agentId=\(urlQueryValueEscaped(agentId.trimmingCharacters(in: .whitespacesAndNewlines)))"
        }
        let json = try await getJSON(path, retryOnceOnTransportReset: true)
        return ProactiveModelsParser.parseHistory(json)
    }

    public func triggerProactiveCheckIn(agentId: String, promptHint: String? = nil) async throws -> ProactiveTriggerResult {
        var body: [String: JSONValue] = [:]
        if let hint = promptHint?.trimmingCharacters(in: .whitespacesAndNewlines), !hint.isEmpty {
            body["promptHint"] = .string(hint)
        }
        let json = try await sendJSON(
            "POST",
            path: "/local/proactive/\(urlEscaped(agentId))/trigger",
            body: .object(body),
            timeout: 90
        )
        return ProactiveTriggerResult(
            decision: json["decision"]?.text ?? "silent",
            preview: json["preview"]?.text ?? ""
        )
    }

    public func getTasksOverview() async throws -> JSONValue {
        try await getJSON("/local/tasks/overview")
    }

    public func getAgentTaskProgress(agentId: String) async throws -> JSONValue {
        try await getJSON("/local/tasks/\(urlEscaped(agentId))")
    }

    public func nudgeAgentTask(agentId: String, message: String? = nil) async throws -> JSONValue {
        var body: [String: JSONValue] = [:]
        if let message = message?.trimmingCharacters(in: .whitespacesAndNewlines), !message.isEmpty {
            body["message"] = .string(message)
        }
        return try await sendJSON("POST", path: "/local/tasks/\(urlEscaped(agentId))/nudge", body: .object(body), timeout: 30)
    }

    public func fetchSuggestions(
        agentId: String,
        lastEntryId: String? = nil,
        locale: String? = nil,
        prefetch: Bool = false,
        quotes: [(String, String)] = []
    ) async throws -> JSONValue {
        var body: [String: JSONValue] = ["agentId": .string(agentId)]
        if prefetch { body["prefetch"] = .bool(true) }
        if let lastEntryId, !lastEntryId.isEmpty { body["lastEntryId"] = .string(lastEntryId) }
        if let locale, !locale.isEmpty { body["locale"] = .string(locale) }
        if !quotes.isEmpty {
            body["quotes"] = .array(quotes.map { id, text in
                .object(["id": .string(id), "text": .string(text)])
            })
        }
        return try await sendJSON("POST", path: "/local/suggestions", body: .object(body))
    }

    public func fetchCompletion(agentId: String, text: String) async throws -> String? {
        let res = try await sendJSON("POST", path: "/local/suggestions/complete", body: .object([
            "agentId": .string(agentId),
            "text": .string(text),
        ]))
        return res["completion"]?.text
    }

    public func postSuggestionFeedback(agentId: String, action: String, text: String, shown: [String]) async throws {
        _ = try await sendJSON("POST", path: "/local/suggestions/feedback", body: .object([
            "agentId": .string(agentId),
            "action": .string(action),
            "text": .string(text),
            "shown": .array(shown.map(JSONValue.string)),
        ]))
    }

    public func getSuggestionSettings() async throws -> JSONValue { try await getJSON("/local/suggestions/settings") }
    public func fetchSuggestionSettings() async throws -> SuggestionSettings {
        SuggestionSettings(json: try await getSuggestionSettings())
    }
    public func putSuggestionSettings(_ body: JSONValue) async throws -> JSONValue { try await sendJSON("PUT", path: "/local/suggestions/settings", body: body) }
    public func updateSuggestionSettings(
        enabled: Bool? = nil,
        aiEnabled: Bool? = nil,
        completionEnabled: Bool? = nil,
        learningEnabled: Bool? = nil,
        localCompletionEnabled: Bool? = nil
    ) async throws -> SuggestionSettings {
        var obj: [String: JSONValue] = [:]
        if let enabled { obj["enabled"] = .bool(enabled) }
        if let aiEnabled { obj["aiEnabled"] = .bool(aiEnabled) }
        if let completionEnabled { obj["completionEnabled"] = .bool(completionEnabled) }
        if let learningEnabled { obj["learningEnabled"] = .bool(learningEnabled) }
        if let localCompletionEnabled { obj["localCompletionEnabled"] = .bool(localCompletionEnabled) }
        let json = try await putSuggestionSettings(.object(obj))
        return SuggestionSettings(json: json)
    }
    public func addQuickPhrase(text: String) async throws -> JSONValue { try await sendJSON("POST", path: "/local/suggestions/phrases", body: .object(["text": .string(text)])) }
    public func addQuickPhraseResponse(text: String) async throws -> QuickPhrasesResponse {
        QuickPhrasesResponse(json: try await addQuickPhrase(text: text))
    }
    public func updateQuickPhrase(id: String, text: String) async throws -> QuickPhrasesResponse {
        let json = try await sendJSON("PUT", path: "/local/suggestions/phrases/\(urlEscaped(id))", body: .object(["text": .string(text)]))
        return QuickPhrasesResponse(json: json)
    }
    public func deleteQuickPhrase(id: String) async throws -> JSONValue { try await sendJSON("DELETE", path: "/local/suggestions/phrases/\(urlEscaped(id))", body: nil) }
    public func deleteQuickPhraseResponse(id: String) async throws -> QuickPhrasesResponse {
        QuickPhrasesResponse(json: try await deleteQuickPhrase(id: id))
    }
    public func reorderQuickPhrases(ids: [String]) async throws -> QuickPhrasesResponse {
        let json = try await sendJSON("PUT", path: "/local/suggestions/phrases/reorder", body: .object([
            "ids": .array(ids.map(JSONValue.string))
        ]))
        return QuickPhrasesResponse(json: json)
    }
    public func clearSuggestionHabits() async throws {
        _ = try await sendJSON("DELETE", path: "/local/suggestions/habits", body: nil)
    }

    public func listDeletableMessages(agentId: String, limit: Int = 200) async throws -> [DeletableMessage] {
        let json = try await sendJSON("POST", path: "/local/messages/list", body: .object([
            "agentId": .string(agentId),
            "limit": .number(Double(limit)),
        ]))
        return (json["messages"]?.array ?? []).compactMap(DeletableMessage.init(json:))
    }

    public func deleteMessages(agentId: String, ids: [String]) async throws -> [String] {
        let json = try await sendJSON("POST", path: "/local/messages/delete", body: .object([
            "agentId": .string(agentId),
            "ids": .array(ids.map(JSONValue.string)),
        ]))
        return json["deletedIds"]?.array?.compactMap(\.string) ?? ids
    }

    public func listLibraryFiles(agentId: String) async throws -> [JSONValue] {
        (try await getJSON("/local/files?agentId=\(urlEscaped(agentId))"))["files"]?.array ?? []
    }

    public func uploadLibraryFile(agentId: String, fileName: String, contentType: String?, data: Data) async throws -> JSONValue {
        let resolvedMime = (contentType?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false)
            ? contentType!
            : LibraryFileRouter.mimeType(for: fileName)
        let body: [String: JSONValue] = [
            "agentId": .string(agentId),
            "fileName": .string(fileName),
            "contentType": .string(resolvedMime),
            "base64": .string(data.base64EncodedString()),
        ]
        return try await sendJSON("POST", path: "/local/files", body: .object(body))
    }

    public func fetchLibraryFileContent(agentId: String, name: String) async throws -> (data: Data, contentType: String?) {
        let path = "/local/files/content?agentId=\(urlEscaped(agentId))&name=\(urlEscaped(name))"
        let req = try buildRequest(method: "GET", path: path, body: nil, timeout: 60)
        let (data, resp) = try await execute(req)
        return (data, resp.value(forHTTPHeaderField: "Content-Type"))
    }

    public func deleteLibraryFile(agentId: String, name: String) async throws {
        _ = try await sendJSON("DELETE", path: "/local/files", body: .object(["agentId": .string(agentId), "name": .string(name)]))
    }

    public func getPlugins() async throws -> JSONValue { try await getJSON("/local/plugins") }
    public func searchMarketplace(query: String = "") async throws -> JSONValue {
        try await getJSON("/local/plugins/marketplace?q=\(urlEscaped(query))")
    }
    public func togglePlugin(machineId: String?, pluginId: String, enabled: Bool) async throws {
        var body: [String: JSONValue] = ["pluginId": .string(pluginId), "enabled": .bool(enabled)]
        if let machineId { body["machineId"] = .string(machineId) }
        _ = try await sendJSON("POST", path: "/local/plugins/marketplace/toggle", body: .object(body))
    }
    public func installPlugin(machineId: String?, pluginId: String) async throws {
        var body: [String: JSONValue] = ["pluginId": .string(pluginId)]
        if let machineId { body["machineId"] = .string(machineId) }
        _ = try await sendJSON("POST", path: "/local/plugins/marketplace/install", body: .object(body))
    }
    public func uninstallPlugin(machineId: String?, pluginId: String) async throws {
        var body: [String: JSONValue] = ["pluginId": .string(pluginId)]
        if let machineId { body["machineId"] = .string(machineId) }
        _ = try await sendJSON("POST", path: "/local/plugins/marketplace/uninstall", body: .object(body))
    }

    public func getPluginRuntime(agentId: String = "main") async throws -> PluginRuntimePayload {
        let json = try await getJSON("/local/plugins/runtime?agentId=\(urlEscaped(agentId))")
        return PluginRuntimePayload(json: json)
    }

    public func getPluginMarketplace(query: String = "", category: String = "all") async throws -> [MarketplacePlugin] {
        let json = try await getJSON("/local/plugins/marketplace?q=\(urlEscaped(query))&category=\(urlEscaped(category))")
        let hiddenIds: Set<String> = [
            "hello-world",
            "workspace-notes",
            "quick-translate",
            "ui-aurora-theme",
            "prompt-studio",
            "workspace-metrics",
        ]
        // Legacy hosts omit `enabled` on marketplace items and may have stale marketplace caches;
        // merge live per-machine state and metadata from /local/plugins.
        var machineState: [String: (enabled: Bool, machineId: String?)] = [:]
        var machinePlugins: [String: MarketplacePlugin] = [:]
        if let pluginsJSON = try? await getJSON("/local/plugins") {
            for machine in pluginsJSON["machines"]?.array ?? [] {
                let mid = machine["machineId"]?.text
                for item in machine["plugins"]?.array ?? [] {
                    guard let pid = item["id"]?.text,
                          let enabled = item["enabled"]?.bool else { continue }
                    if hiddenIds.contains(pid) || pid.hasPrefix("mcp-") || pid == "cua-driver" { continue }
                    if let existing = machineState[pid] {
                        if !existing.enabled && enabled {
                            machineState[pid] = (enabled, mid)
                        }
                    } else {
                        machineState[pid] = (enabled, mid)
                    }
                    if machinePlugins[pid] == nil {
                        var syntheticObj = item.object ?? [:]
                        syntheticObj["installed"] = .bool(true)
                        syntheticObj["enabled"] = .bool(enabled)
                        if let mid { syntheticObj["machineId"] = .string(mid) }
                        if item["ui"]?.object != nil { syntheticObj["hasUi"] = .bool(true) }
                        if let built = MarketplacePlugin(json: .object(syntheticObj)) {
                            machinePlugins[pid] = built
                        }
                    }
                }
            }
        }
        var results = (json["items"]?.array ?? [])
            .compactMap(MarketplacePlugin.init(json:))
            .filter { !hiddenIds.contains($0.id) }
            .map { plugin in
                var p = plugin
                if let state = machineState[p.id] {
                    p.installed = true
                    p.enabled = state.enabled
                    p.machineId = state.machineId
                }
                if p.id == "coding-agents" {
                    p.name = PluginI18nText(zh: "编码工作台", en: "Coding Workbench")
                    p.description = PluginI18nText(
                        zh: "在本机并行驱动 Codex、Claude Code、Antigravity 编码会话：Git Worktree 隔离、实时流式输出、命令/文件改动审批、行级 Diff 与内置终端，可在手机端接力。",
                        en: "Run local Codex, Claude Code, and Antigravity coding sessions in parallel with Git Worktree isolation, live streaming, command/file approvals, inline diff review, built-in terminal, and mobile handoff."
                    )
                }
                return p
            }
        let existingIds = Set(results.map(\.id))
        for (pid, var synthetic) in machinePlugins where !existingIds.contains(pid) {
            if let state = machineState[pid] {
                synthetic.enabled = state.enabled
                synthetic.machineId = state.machineId
            }
            if pid == "coding-agents" {
                synthetic.name = PluginI18nText(zh: "编码工作台", en: "Coding Workbench")
                synthetic.description = PluginI18nText(
                    zh: "在本机并行驱动 Codex、Claude Code、Antigravity 编码会话：Git Worktree 隔离、实时流式输出、命令/文件改动审批、行级 Diff 与内置终端，可在手机端接力。",
                    en: "Run local Codex, Claude Code, and Antigravity coding sessions in parallel with Git Worktree isolation, live streaming, command/file approvals, inline diff review, built-in terminal, and mobile handoff."
                )
            }
            results.append(synthetic)
        }
        return results
    }

    public func createCustomPlugin(
        manifest: JSONValue,
        config: [String: JSONValue]? = nil,
        enabled: Bool = true
    ) async throws -> InstalledPluginInfo? {
        var body: [String: JSONValue] = [
            "manifest": manifest,
            "enabled": .bool(enabled),
        ]
        if let config { body["config"] = .object(config) }
        let json = try await sendJSON("POST", path: "/local/plugins/custom", body: .object(body))
        return json["plugin"].flatMap(InstalledPluginInfo.init(json:))
    }

    public func updatePluginConfig(pluginId: String, config: [String: JSONValue]) async throws -> JSONValue {
        try await sendJSON(
            "PATCH",
            path: "/local/plugins/\(urlEscaped(pluginId))/config",
            body: .object(["config": .object(config)])
        )
    }

    public func executePluginAction(
        pluginId: String,
        actionId: String? = nil,
        slotId: String? = nil,
        agentId: String? = nil,
        payload: [String: JSONValue]? = nil
    ) async throws -> PluginActionResult {
        var body: [String: JSONValue] = [:]
        if let actionId { body["actionId"] = .string(actionId) }
        if let slotId { body["slotId"] = .string(slotId) }
        if let agentId { body["agentId"] = .string(agentId) }
        if let payload { body["payload"] = .object(payload) }
        let json = try await sendJSON("POST", path: "/local/plugins/\(urlEscaped(pluginId))/action", body: .object(body))
        return PluginActionResult(json: json)
    }

    public func issuePluginUiTicket(pluginId: String) async throws -> (ticket: String, url: String) {
        let json = try await sendJSON("POST", path: "/local/plugins/ui-ticket", body: .object(["pluginId": .string(pluginId)]))
        return (json["ticket"]?.text ?? "", json["url"]?.text ?? "/plugin-ui/\(urlEscaped(pluginId))/")
    }

    // MARK: - AGY Remote & Coding Workbench

    public func listAgyMachines() async throws -> [AgyMachineInfo] {
        let json = try await getJSON("/local/plugins/agy-remote/machines")
        return (json["machines"]?.array ?? []).compactMap(AgyMachineInfo.init(json:))
    }

    public func getAgyLanPorts(machineId: String? = nil) async throws -> [AgyLanPortItem] {
        var payload: [String: JSONValue] = [:]
        if let machineId, !machineId.isEmpty { payload["machineId"] = .string(machineId) }
        let res = try await executePluginAction(
            pluginId: "agy-remote",
            actionId: "lan.ports",
            payload: payload.isEmpty ? nil : payload
        )
        return (res.data?["ports"]?.array ?? []).compactMap(AgyLanPortItem.init(json:))
    }

    public func toggleAgyCaffeinate(enabled: Bool, machineId: String? = nil) async throws -> Bool {
        var payload: [String: JSONValue] = ["enabled": .bool(enabled)]
        if let machineId, !machineId.isEmpty { payload["machineId"] = .string(machineId) }
        let res = try await executePluginAction(
            pluginId: "agy-remote",
            actionId: "caffeinate",
            payload: payload
        )
        return res.data?["enabled"]?.bool ?? enabled
    }

    public func listWorkbenchProxyMachines() async throws -> [WorkbenchProxyMachineInfo] {
        let json = try await getJSON("/local/plugins/coding-workbench/proxy-machines")
        return (json["machines"]?.array ?? []).compactMap(WorkbenchProxyMachineInfo.init(json:))
    }

    public func listWorkbenchMachines() async throws -> [WorkbenchMachineInfo] {
        let json = try await getJSON("/local/plugins/coding-workbench/machines")
        return (json["machines"]?.array ?? []).compactMap(WorkbenchMachineInfo.init(json:))
    }

    public func getWorkbenchSnapshot(machineId: String? = nil) async throws -> WorkbenchSnapshot {
        let qs = (machineId?.isEmpty == false) ? "?machineId=\(urlEscaped(machineId!))" : ""
        let json = try await getJSON("/local/plugins/coding-workbench/snapshot\(qs)")
        return WorkbenchSnapshot(json: json)
    }

    public func detectWorkbenchEngines(machineId: String? = nil, force: Bool = true) async throws -> [WorkbenchEngineInfo] {
        var body: [String: JSONValue] = ["force": .bool(force)]
        if let machineId, !machineId.isEmpty { body["machineId"] = .string(machineId) }
        let json = try await sendJSON("POST", path: "/local/plugins/coding-workbench/detect-engines", body: .object(body))
        return (json["engines"]?.array ?? []).compactMap(WorkbenchEngineInfo.init(json:))
    }

    public func browseWorkbenchDirectory(path: String? = nil, machineId: String? = nil) async throws -> WorkbenchBrowseResult {
        var queryItems: [String] = []
        if let machineId, !machineId.isEmpty { queryItems.append("machineId=\(urlEscaped(machineId))") }
        if let path, !path.isEmpty { queryItems.append("path=\(urlEscaped(path))") }
        let qs = queryItems.isEmpty ? "" : "?\(queryItems.joined(separator: "&"))"
        let json = try await getJSON("/local/plugins/coding-workbench/browse\(qs)")
        return WorkbenchBrowseResult(json: json)
    }

    public func addWorkbenchProject(dirPath: String, machineId: String? = nil) async throws -> WorkbenchProject? {
        var body: [String: JSONValue] = ["dirPath": .string(dirPath)]
        if let machineId, !machineId.isEmpty { body["machineId"] = .string(machineId) }
        let json = try await sendJSON("POST", path: "/local/plugins/coding-workbench/projects", body: .object(body))
        return json["project"].flatMap(WorkbenchProject.init(json:))
    }

    public func removeWorkbenchProject(projectId: String, machineId: String? = nil) async throws {
        let qs = (machineId?.isEmpty == false) ? "?machineId=\(urlEscaped(machineId!))" : ""
        _ = try await sendJSON("DELETE", path: "/local/plugins/coding-workbench/projects/\(urlEscaped(projectId))\(qs)", body: nil)
    }

    public func createWorkbenchThread(
        projectId: String,
        title: String? = nil,
        engine: String = "codex",
        model: String? = nil,
        effort: String? = nil,
        permissionMode: String = "acceptEdits",
        useWorktree: Bool = false,
        machineId: String? = nil
    ) async throws -> WorkbenchThread? {
        var body: [String: JSONValue] = [
            "projectId": .string(projectId),
            "engine": .string(engine),
            "permissionMode": .string(permissionMode),
            "useWorktree": .bool(useWorktree),
        ]
        if let title, !title.isEmpty { body["title"] = .string(title) }
        if let model, !model.isEmpty { body["model"] = .string(model) }
        if let effort, !effort.isEmpty { body["effort"] = .string(effort) }
        if let machineId, !machineId.isEmpty { body["machineId"] = .string(machineId) }
        let json = try await sendJSON("POST", path: "/local/plugins/coding-workbench/threads", body: .object(body))
        return json["thread"].flatMap(WorkbenchThread.init(json:))
    }

    public func deleteWorkbenchThread(threadId: String, machineId: String? = nil) async throws {
        let qs = (machineId?.isEmpty == false) ? "?machineId=\(urlEscaped(machineId!))" : ""
        _ = try await sendJSON("DELETE", path: "/local/plugins/coding-workbench/threads/\(urlEscaped(threadId))\(qs)", body: nil)
    }

    public func sendWorkbenchTurn(
        threadId: String,
        prompt: String,
        engine: String,
        model: String? = nil,
        effort: String? = nil,
        permissionMode: String,
        machineId: String? = nil
    ) async throws {
        var body: [String: JSONValue] = [
            "prompt": .string(prompt),
            "engine": .string(engine),
            "permissionMode": .string(permissionMode),
        ]
        if let model, !model.isEmpty { body["model"] = .string(model) }
        if let effort, !effort.isEmpty { body["effort"] = .string(effort) }
        if let machineId, !machineId.isEmpty { body["machineId"] = .string(machineId) }
        _ = try await sendJSON(
            "POST",
            path: "/local/plugins/coding-workbench/threads/\(urlEscaped(threadId))/turn",
            body: .object(body)
        )
    }

    public func interruptWorkbenchThread(threadId: String, machineId: String? = nil) async throws {
        var body: [String: JSONValue] = [:]
        if let machineId, !machineId.isEmpty { body["machineId"] = .string(machineId) }
        _ = try await sendJSON(
            "POST",
            path: "/local/plugins/coding-workbench/threads/\(urlEscaped(threadId))/interrupt",
            body: .object(body)
        )
    }

    public func resolveWorkbenchApproval(
        approvalId: String,
        decision: String,
        machineId: String? = nil
    ) async throws -> Bool {
        var body: [String: JSONValue] = ["decision": .string(decision)]
        if let machineId, !machineId.isEmpty { body["machineId"] = .string(machineId) }
        let json = try await sendJSON(
            "POST",
            path: "/local/plugins/coding-workbench/approvals/\(urlEscaped(approvalId))",
            body: .object(body)
        )
        return json["resolved"]?.bool ?? false
    }

    public func getWorkbenchDiff(threadId: String, machineId: String? = nil) async throws -> [WorkbenchDiffFile] {
        let qs = (machineId?.isEmpty == false) ? "?machineId=\(urlEscaped(machineId!))" : ""
        let json = try await getJSON("/local/plugins/coding-workbench/threads/\(urlEscaped(threadId))/diff\(qs)")
        return (json["diffs"]?.array ?? []).compactMap(WorkbenchDiffFile.init(json:))
    }

    public func discardWorkbenchFile(threadId: String, filePath: String, machineId: String? = nil) async throws -> [WorkbenchDiffFile] {
        var body: [String: JSONValue] = ["filePath": .string(filePath)]
        if let machineId, !machineId.isEmpty { body["machineId"] = .string(machineId) }
        let json = try await sendJSON(
            "POST",
            path: "/local/plugins/coding-workbench/threads/\(urlEscaped(threadId))/discard",
            body: .object(body)
        )
        return (json["diffs"]?.array ?? []).compactMap(WorkbenchDiffFile.init(json:))
    }

    public func commitWorkbench(threadId: String, message: String, machineId: String? = nil) async throws -> String {
        var body: [String: JSONValue] = ["message": .string(message)]
        if let machineId, !machineId.isEmpty { body["machineId"] = .string(machineId) }
        let json = try await sendJSON(
            "POST",
            path: "/local/plugins/coding-workbench/threads/\(urlEscaped(threadId))/commit",
            body: .object(body)
        )
        return json["commit"]?.text ?? ""
    }

    public func runWorkbenchCommand(threadId: String, command: String, machineId: String? = nil) async throws -> WorkbenchItem? {
        var body: [String: JSONValue] = ["command": .string(command)]
        if let machineId, !machineId.isEmpty { body["machineId"] = .string(machineId) }
        let json = try await sendJSON(
            "POST",
            path: "/local/plugins/coding-workbench/threads/\(urlEscaped(threadId))/command",
            body: .object(body)
        )
        return json["item"].flatMap(WorkbenchItem.init(json:))
    }

    public func streamWorkbenchEvents(machineId: String? = nil) -> AsyncStream<WorkbenchEvent> {
        let base = self.baseURL
        let tok = self.token
        let qs = (machineId?.isEmpty == false) ? "?machineId=\(urlEscaped(machineId!))" : ""
        let pathWithQuery = "/local/plugins/coding-workbench/events\(qs)"
        return AsyncStream { continuation in
            let task = Task {
                guard let base else {
                    continuation.finish()
                    return
                }
                guard let url = URL(string: "\(base.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/")))\(pathWithQuery)") else {
                    continuation.finish()
                    return
                }
                var req = URLRequest(url: url)
                req.setValue("text/event-stream", forHTTPHeaderField: "Accept")
                if let tok, !tok.isEmpty {
                    req.setValue("Bearer \(tok)", forHTTPHeaderField: "Authorization")
                }
                req.timeoutInterval = 3600
                do {
                    let (bytes, response) = try await URLSession.shared.bytes(for: req)
                    guard let httpRes = response as? HTTPURLResponse, (200..<300).contains(httpRes.statusCode) else {
                        continuation.finish()
                        return
                    }
                    var parser = SSELineParser()
                    for try await line in bytes.lines {
                        if Task.isCancelled { break }
                        if let frame = parser.feed(line: line) {
                            if (frame.event == nil || frame.event == "workbench"),
                               let data = frame.data.data(using: .utf8),
                               let json = try? JSONValue.decode(data),
                               let evJson = json["event"],
                               let ev = WorkbenchEvent(json: evJson) {
                                continuation.yield(ev)
                            }
                        }
                    }
                } catch {
                    // stream ended or cancelled
                }
                continuation.finish()
            }
            continuation.onTermination = { _ in
                task.cancel()
            }
        }
    }
}
