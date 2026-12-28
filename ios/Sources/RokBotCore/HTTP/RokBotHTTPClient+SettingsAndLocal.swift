import Foundation

extension RokBotHTTPClient {
    // MARK: - Host Settings, Computer, Automations (§2.3)

    public func getHostSettings() async throws -> HostSettings {
        HostSettings(raw: try await rpc("getHostSettings", timeout: 8, retryOnceOnTransportReset: true))
    }

    public func setHostSettings(_ partial: [String: JSONValue]) async throws -> HostSettings {
        HostSettings(raw: try await rpc("setHostSettings", args: .object(partial)))
    }

    public func getMainAgentId() async throws -> String? {
        let json = try await getJSON("/local/main-agent")
        let raw = json["mainAgentId"]?.text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return raw.isEmpty ? nil : raw
    }

    public func setMainAgentId(_ agentId: String?) async throws -> String? {
        let trimmed = agentId?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let normalized = trimmed.isEmpty ? nil : trimmed
        do {
            let body: JSONValue = .object(["agentId": normalized.map(JSONValue.string) ?? .null])
            let json = try await sendJSON("PUT", path: "/local/main-agent", body: body, timeout: 20)
            let resolved = json["mainAgentId"]?.text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            return resolved.isEmpty ? normalized : resolved
        } catch RokBotError.httpStatus(let code, _) where code == 404 || code == 405 || code == 501 {
            let updated = try await setHostSettings([
                "mainAgentId": normalized.map(JSONValue.string) ?? .null,
            ])
            let resolved = updated.mainAgentId?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            return resolved.isEmpty ? normalized : resolved
        }
    }

    public func getHostStatus() async throws -> JSONValue {
        try await rpc("getHostStatus")
    }

    public func setWindowFocused(_ focused: Bool) async throws {
        _ = try await rpc("setWindowFocused", args: .object(["focused": .bool(focused)]))
    }

    public func getForeverBoxStatus(id: String) async throws -> ForeverBoxStatus {
        ForeverBoxStatus(json: try await rpc("getForeverBoxStatus", args: .object(["id": .string(id)])))
    }

    public func ensureForeverBox(id: String) async throws -> ForeverBoxStatus {
        ForeverBoxStatus(json: try await rpc("ensureForeverBox", args: .object(["id": .string(id)]), timeout: 65))
    }

    public func handBackForeverBox(id: String) async throws {
        _ = try await rpc("handBackForeverBox", args: .object(["id": .string(id)]))
    }

    public func recoverForeverBox(id: String) async throws -> ForeverBoxStatus {
        try? await handBackForeverBox(id: id)
        return try await ensureForeverBox(id: id)
    }

    public func getAgentAutomations(id: String) async throws -> [JSONValue] {
        (try await rpc("getAgentAutomations", args: .object(["id": .string(id)]))).array ?? []
    }

    public func runAgentAutomationNow(id: String, automationId: String) async throws {
        _ = try await rpc("runAgentAutomationNow", args: .object(["id": .string(id), "automationId": .string(automationId)]))
    }

    public func setAgentAutomationEnabled(id: String, automationId: String, enabled: Bool) async throws {
        _ = try await rpc("setAgentAutomationEnabled", args: .object([
            "id": .string(id), "automationId": .string(automationId), "enabled": .bool(enabled)
        ]))
    }

    public func createAgentAutomation(
        id: String,
        name: String,
        prompt: String,
        cron: String,
        triggerType: String = "cron",
        enabled: Bool = true,
        timeZone: String? = nil
    ) async throws -> JSONValue {
        var automation: [String: JSONValue] = [
            "name": .string(name),
            "triggerType": .string(triggerType),
            "cron": .string(triggerType == "cron" ? cron : ""),
            "prompt": .string(prompt),
            "enabled": .bool(enabled),
        ]
        if let timeZone, !timeZone.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            automation["timeZone"] = .string(timeZone)
        }
        return try await rpc("createAgentAutomation", args: .object([
            "id": .string(id),
            "automation": .object(automation),
        ]))
    }

    public func updateAgentAutomation(
        id: String,
        automationId: String,
        name: String,
        prompt: String,
        cron: String,
        enabled: Bool,
        triggerType: String = "cron",
        timeZone: String? = nil
    ) async throws {
        var automation: [String: JSONValue] = [
            "id": .string(automationId),
            "name": .string(name),
            "triggerType": .string(triggerType),
            "cron": .string(triggerType == "cron" ? cron : ""),
            "prompt": .string(prompt),
            "enabled": .bool(enabled),
        ]
        if let timeZone, !timeZone.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            automation["timeZone"] = .string(timeZone)
        }
        _ = try await rpc("updateAgentAutomation", args: .object([
            "id": .string(id),
            "automation": .object(automation),
        ]))
    }

    public func getAutomationWebhookCredential(id: String, automationId: String) async throws -> JSONValue {
        try await rpc("getAutomationWebhookCredential", args: .object([
            "id": .string(id),
            "automationId": .string(automationId),
        ]))
    }

    public func getAutomationRuns(id: String, automationId: String, limit: Int = 10) async throws -> [RoutineRunRecord] {
        let clampedLimit = max(1, min(limit, 50))
        do {
            let res = try await rpc("getAgentAutomationRuns", args: .object([
                "id": .string(id),
                "automationId": .string(automationId),
                "limit": .number(Double(clampedLimit)),
            ]))
            let arr = res["runs"]?.array ?? res["items"]?.array ?? res.array ?? []
            return Array(arr.compactMap(RoutineRunRecord.init(json:)).prefix(clampedLimit))
        } catch let err as RokBotError where err.statusCode == 404 || err.statusCode == 405 || err.statusCode == 501 {
            do {
                let res = try await getJSON("/local/automations/\(urlEscaped(automationId))/runs?agentId=\(urlEscaped(id))&limit=\(clampedLimit)")
                let arr = res["runs"]?.array ?? res["items"]?.array ?? res.array ?? []
                return Array(arr.compactMap(RoutineRunRecord.init(json:)).prefix(clampedLimit))
            } catch let inner as RokBotError where inner.statusCode == 404 || inner.statusCode == 405 || inner.statusCode == 501 {
                return []
            }
        }
    }

    public func getBotMemory(agentId: String) async throws -> BotMemoryDocument {
        do {
            let json = try await getJSON("/local/agents/\(urlEscaped(agentId))/memory")
            return BotMemoryDocument(json: json)
        } catch let err as RokBotError where err.statusCode == 404 || err.statusCode == 405 || err.statusCode == 501 {
            do {
                let json = try await getJSON("/local/memory/\(urlEscaped(agentId))")
                return BotMemoryDocument(json: json)
            } catch let inner as RokBotError where inner.statusCode == 404 || inner.statusCode == 405 || inner.statusCode == 501 {
                if let ctxJson = try? await getJSON("/local/context/\(urlEscaped(agentId))?includeItems=true&category=system") {
                    let items = ctxJson["items"]?.array ?? ctxJson["context"]?["items"]?.array ?? []
                    let sysText = items
                        .filter { ($0["category"]?.string ?? "system").lowercased() == "system" }
                        .compactMap { $0["content"]?.string ?? $0["text"]?.string }
                        .joined(separator: "\n\n")
                    let extracted = Self.extractMemoryFromSystemPrompt(sysText)
                    return BotMemoryDocument(content: extracted, items: [], updatedAtMs: nil, readOnly: true)
                }
                return BotMemoryDocument(content: "", items: [], updatedAtMs: nil, readOnly: true)
            }
        }
    }

    public static func extractMemoryFromSystemPrompt(_ systemText: String) -> String {
        guard !systemText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return "" }
        let nsText = systemText as NSString
        var found: [String] = []
        if let xmlRegex = try? NSRegularExpression(
            pattern: "<(memory|agent_memory|bot_memory|user_memory|long_term_memory)>([\\s\\S]*?)</\\1>",
            options: [.caseInsensitive]
        ) {
            let matches = xmlRegex.matches(in: systemText, range: NSRange(location: 0, length: nsText.length))
            for m in matches where m.numberOfRanges > 2 {
                let inner = nsText.substring(with: m.range(at: 2)).trimmingCharacters(in: .whitespacesAndNewlines)
                if !inner.isEmpty && !found.contains(inner) { found.append(inner) }
            }
            if !found.isEmpty { return found.joined(separator: "\n\n") }
        }
        if let hRegex = try? NSRegularExpression(
            pattern: "^(#{1,3})\\s*(?:Memory|Long[- ]term Memory|Agent Memory|Bot Memory|User Memory|记忆|长期记忆|持久记忆)\\b[^\\n]*$",
            options: [.caseInsensitive, .anchorsMatchLines]
        ) {
            let matches = hRegex.matches(in: systemText, range: NSRange(location: 0, length: nsText.length))
            for m in matches where m.numberOfRanges > 1 {
                let level = nsText.substring(with: m.range(at: 1)).count
                let start = m.range.location
                let after = start + m.range.length
                let restRange = NSRange(location: after, length: nsText.length - after)
                let end: Int
                if let nextRe = try? NSRegularExpression(pattern: "^#{1,\(level)}\\s+", options: [.anchorsMatchLines]),
                   let nextMatch = nextRe.firstMatch(in: systemText, range: restRange) {
                    end = nextMatch.range.location
                } else {
                    end = nsText.length
                }
                let chunk = nsText.substring(with: NSRange(location: start, length: end - start)).trimmingCharacters(in: .whitespacesAndNewlines)
                if !chunk.isEmpty && !found.contains(chunk) { found.append(chunk) }
            }
        }
        return found.joined(separator: "\n\n")
    }

    public func putBotMemory(agentId: String, content: String) async throws -> BotMemoryDocument {
        let body: JSONValue = .object([
            "agentId": .string(agentId),
            "content": .string(content),
        ])
        do {
            let json = try await sendJSON("PUT", path: "/local/agents/\(urlEscaped(agentId))/memory", body: body)
            var doc = BotMemoryDocument(json: json)
            if doc.content.isEmpty && !content.isEmpty {
                doc.content = content
            }
            return doc
        } catch let err as RokBotError where err.statusCode == 404 || err.statusCode == 405 || err.statusCode == 501 {
            let json = try await sendJSON("PUT", path: "/local/memory/\(urlEscaped(agentId))", body: body)
            var doc = BotMemoryDocument(json: json)
            if doc.content.isEmpty && !content.isEmpty {
                doc.content = content
            }
            return doc
        }
    }

    public func getAgentExchange(id: String, peerAgentId: String, limit: Int = 60) async throws -> [JSONValue] {
        do {
            let res = try await rpc("getAgentExchange", args: .object([
                "id": .string(id),
                "peerAgentId": .string(peerAgentId),
                "limit": .number(Double(limit)),
            ]))
            return res["entries"]?.array ?? res["items"]?.array ?? res["messages"]?.array ?? res.array ?? []
        } catch let err as RokBotError {
            let status = err.statusCode
            let isLegacyMissing = status == 400 || status == 404 || status == 405 || status == 501
                || err.localizedDescription.localizedCaseInsensitiveContains("unknown gateway method")
                || err.localizedDescription.localizedCaseInsensitiveContains("unknown-method")
            guard isLegacyMissing else { throw err }
            let fetchLimit = max(limit * 4, 200)
            let rawEntries: [JSONValue]
            if let tail = try? await rpc("getAgentTranscriptTail", args: .object([
                "id": .string(id),
                "limit": .number(Double(fetchLimit)),
            ])), let arr = tail["entries"]?.array, !arr.isEmpty {
                rawEntries = arr
            } else if let full = try? await rpc("getAgentTranscript", args: .object([
                "id": .string(id),
            ])) {
                rawEntries = full["entries"]?.array ?? full.array ?? []
            } else {
                rawEntries = []
            }
            func refId(_ value: JSONValue?) -> String? {
                if let s = value?.string?.trimmingCharacters(in: .whitespacesAndNewlines), !s.isEmpty {
                    return s
                }
                if let objId = value?["id"]?.string?.trimmingCharacters(in: .whitespacesAndNewlines), !objId.isEmpty {
                    return objId
                }
                return nil
            }
            let filtered = rawEntries.filter { entry in
                let kind = entry["kind"]?.string ?? ""
                guard kind == "message" || kind == "agent-message" || kind == "send-message" else { return false }
                let fromId = refId(entry["fromAgent"]) ?? refId(entry["message"]?["fromAgent"])
                let toId = refId(entry["toAgent"]) ?? refId(entry["message"]?["toAgent"])
                return fromId == peerAgentId || toId == peerAgentId
            }
            return Array(filtered.suffix(limit))
        }
    }

    public func deleteAgentAutomation(id: String, automationId: String) async throws {
        _ = try await rpc("deleteAgentAutomation", args: .object([
            "id": .string(id),
            "automationId": .string(automationId),
        ]))
    }

    // MARK: - Canvases

    public func listCanvases(agentId: String) async throws -> [CanvasItem] {
        let json = try await getJSON("/local/canvases?agentId=\(urlEscaped(agentId))")
        return (json["canvases"]?.array ?? []).compactMap(CanvasItem.init(json:))
    }

    public func getCanvas(id: String) async throws -> CanvasItem? {
        let json = try await getJSON("/local/canvases/\(urlEscaped(id))")
        if let inner = json["canvas"] {
            return CanvasItem(json: inner)
        }
        return CanvasItem(json: json)
    }

    public func setCanvasVisibility(id: String, visibility: String) async throws -> CanvasItem {
        let json = try await sendJSON(
            "POST",
            path: "/local/canvases/\(urlEscaped(id))/visibility",
            body: .object(["visibility": .string(visibility)])
        )
        if let inner = json["canvas"], let item = CanvasItem(json: inner) {
            return item
        }
        if let item = CanvasItem(json: json) {
            return item
        }
        throw RokBotError.invalidResponse("Missing canvas in setCanvasVisibility response")
    }

    public func fetchCanvasFrameHTML(canvasId: String, theme: String = "light") async throws -> String? {
        guard let base = await currentBaseURL() else { return nil }
        guard var comps = URLComponents(url: base.appendingPathComponent("canvas/app/\(canvasId)/frame"), resolvingAgainstBaseURL: false) else { return nil }
        comps.queryItems = [URLQueryItem(name: "theme", value: theme)]
        guard let url = comps.url else { return nil }
        var req = URLRequest(url: url)
        if let token = await currentToken(), !token.isEmpty {
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        let (data, resp) = try await URLSession.shared.data(for: req)
        if let http = resp as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
            return nil
        }
        return String(data: data, encoding: .utf8)
    }

    public func fetchPublicCanvasHTML(token: String, theme: String = "light") async throws -> String? {
        guard let base = await currentBaseURL() else { return nil }
        guard var comps = URLComponents(url: base.appendingPathComponent("canvas/\(token)"), resolvingAgainstBaseURL: false) else { return nil }
        comps.queryItems = [URLQueryItem(name: "theme", value: theme)]
        guard let url = comps.url else { return nil }
        let (data, resp) = try await URLSession.shared.data(for: URLRequest(url: url))
        if let http = resp as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
            return nil
        }
        return String(data: data, encoding: .utf8)
    }

    // MARK: - `/local/*` Routes (§3)

    public func getLocalStatus() async throws -> JSONValue { try await getJSON("/local/status") }

    public func fetchWidgetDeck(
        timeZone: String = TimeZone.current.identifier,
        context: String = "default",
        limit: Int = 6
    ) async throws -> WidgetDeckSnapshot? {
        let qTz = urlEscaped(timeZone)
        let qCtx = urlEscaped(context)
        let clampedLimit = max(1, min(12, limit))
        let json = try await getJSON("/local/widget/deck?tz=\(qTz)&ctx=\(qCtx)&limit=\(clampedLimit)")
        return WidgetDeckSnapshot(json: json)
    }

    public func getModelSummary() async throws -> ModelSummaryResponse {
        do {
            let json = try await getJSON("/local/model/summary")
            return ModelSummaryResponse(json: json)
        } catch let err as RokBotError where err.statusCode == 404 || err.statusCode == 405 || err.statusCode == 501 {
            do {
                let raw = try await getJSON("/local/model")
                return Self.synthesizeModelSummary(fromLegacy: raw)
            } catch let inner as RokBotError where inner.statusCode == 404 || inner.statusCode == 405 || inner.statusCode == 501 {
                return ModelSummaryResponse(ok: false, canEditDefaultRoute: false)
            }
        }
    }

    private static func synthesizeModelSummary(fromLegacy raw: JSONValue) -> ModelSummaryResponse {
        let cfg = raw["config"] ?? raw
        let providersArr = cfg["providers"]?.array ?? []
        let profilesArr = cfg["profiles"]?.array ?? []
        var providerById: [String: JSONValue] = [:]
        for p in providersArr {
            if let pid = p["id"]?.string, !pid.isEmpty {
                providerById[pid] = p
            }
        }
        var summaryProfiles: [ModelSummaryProfile] = []
        for p in profilesArr {
            guard let id = p["id"]?.string, !id.isEmpty else { continue }
            let providerId = p["providerId"]?.string ?? ""
            let model = p["model"]?.string ?? ""
            let name = p["name"]?.string.flatMap { $0.isEmpty ? nil : $0 } ?? (model.isEmpty ? id : model)
            let prov = providerById[providerId]
            let provNameRaw: String = prov?["name"]?.string ?? ""
            let provName: String = provNameRaw.isEmpty ? providerId : provNameRaw
            let authType: String = prov?["authType"]?.string ?? "api-key"
            let accountLabel: String? = prov?["accountLabel"]?.string
            let oauthStatus: String? = prov?["oauthStatus"]?.string
            let oauthExpiresAtMs: Double? = prov?["oauthExpiresAtMs"]?.double
            let efforts: [String] = p["efforts"]?.array?.compactMap { $0.string } ?? []
            let profileItem = ModelSummaryProfile(
                id: id,
                name: name,
                providerId: providerId,
                providerName: provName,
                model: model,
                authType: authType,
                efforts: efforts,
                accountLabel: accountLabel,
                oauthStatus: oauthStatus,
                oauthExpiresAtMs: oauthExpiresAtMs
            )
            summaryProfiles.append(profileItem)
        }
        let defaultRoute = cfg["defaultRoute"].flatMap { $0 == .null ? nil : ModelRoute(json: $0) }
        var botRoutes: [String: ModelRoute] = [:]
        if let br = cfg["botRoutes"]?.object {
            for (aid, rv) in br {
                if rv != .null {
                    botRoutes[aid] = ModelRoute(json: rv)
                }
            }
        }
        let voiceCallRoute = cfg["scenarioRoutes"]?["voiceCall"].flatMap { $0 == .null ? nil : ModelRoute(json: $0) }
        var botVoiceRoutes: [String: ModelRoute] = [:]
        if let bvr = cfg["botVoiceRoutes"]?.object {
            for (aid, rv) in bvr {
                if rv != .null {
                    botVoiceRoutes[aid] = ModelRoute(json: rv)
                }
            }
        }
        let rev = raw["reload"]?["revision"]?.string ?? "0"
        let canEdit = raw["canConfigureModel"]?.bool ?? false
        return ModelSummaryResponse(
            ok: raw["ok"]?.bool ?? true,
            revision: rev,
            defaultRoute: defaultRoute,
            botRoutes: botRoutes,
            voiceCallRoute: voiceCallRoute,
            botVoiceRoutes: botVoiceRoutes,
            profiles: summaryProfiles,
            canEditDefaultRoute: canEdit
        )
    }

    private static func coerceLegacyEffort(profileId: String, requested: String?, profiles: [JSONValue]) -> String {
        let valid = Set(
            profiles
                .first { $0["id"]?.string == profileId }?["efforts"]?.array?
                .compactMap { $0.string } ?? []
        )
        let trimmed = requested?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if !trimmed.isEmpty && (trimmed == "default" || valid.isEmpty || valid.contains(trimmed)) {
            return trimmed
        }
        return "default"
    }

    public func setBotModelRoute(
        agentId: String,
        profileId: String?,
        effort: String? = nil
    ) async throws -> SetBotModelRouteResult {
        var body: [String: JSONValue] = [:]
        if let profileId, !profileId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            body["profileId"] = .string(profileId)
        } else {
            body["profileId"] = .null
        }
        if let effort, !effort.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            body["effort"] = .string(effort)
        }
        do {
            let json = try await sendJSON(
                "POST",
                path: "/local/agents/\(urlEscaped(agentId))/model",
                body: .object(body)
            )
            return SetBotModelRouteResult(json: json, fallbackAgentId: agentId)
        } catch let err as RokBotError where err.statusCode == 404 || err.statusCode == 405 || err.statusCode == 501 {
            let raw = try await getJSON("/local/model")
            var cfg = raw["config"]?.object ?? raw.object ?? [:]
            let profiles = cfg["profiles"]?.array ?? []
            var botRoutes = cfg["botRoutes"]?.object ?? [:]
            var nextRoute: ModelRoute? = nil
            if let pid = profileId?.trimmingCharacters(in: .whitespacesAndNewlines), !pid.isEmpty {
                let existing = botRoutes[agentId]?.object
                let eff = Self.coerceLegacyEffort(profileId: pid, requested: effort ?? existing?["effort"]?.string, profiles: profiles)
                let fallbacks = existing?["fallbacks"] ?? .array([])
                let routeVal: JSONValue = .object(["profileId": .string(pid), "effort": .string(eff), "fallbacks": fallbacks])
                botRoutes[agentId] = routeVal
                nextRoute = ModelRoute(json: routeVal)
            } else {
                botRoutes.removeValue(forKey: agentId)
            }
            let isMember = raw["scope"]?.string?.lowercased() == "member"
            let payload: JSONValue
            if isMember {
                payload = .object(["botRoutes": .object(botRoutes)])
            } else {
                cfg["botRoutes"] = .object(botRoutes)
                if raw["routingMigrated"]?.bool == true {
                    cfg["migrateLegacyRouting"] = .bool(true)
                }
                payload = .object(cfg)
            }
            let saved = try await sendJSON("PUT", path: "/local/model", body: payload, includeAdmin: !isMember)
            let rev = saved["reload"]?["revision"]?.string ?? raw["reload"]?["revision"]?.string ?? "0"
            return SetBotModelRouteResult(
                ok: true,
                agentId: agentId,
                applied: "next_turn",
                wasBusy: false,
                route: nextRoute,
                revision: rev
            )
        }
    }

    public func setBotVoiceModelRoute(
        agentId: String,
        profileId: String?,
        effort: String? = nil
    ) async throws -> SetBotVoiceModelRouteResult {
        var body: [String: JSONValue] = [:]
        if let profileId, !profileId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            body["profileId"] = .string(profileId)
        } else {
            body["profileId"] = .null
        }
        if let effort, !effort.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            body["effort"] = .string(effort)
        }
        do {
            let json = try await sendJSON(
                "POST",
                path: "/local/agents/\(urlEscaped(agentId))/voice-model",
                body: .object(body)
            )
            return SetBotVoiceModelRouteResult(json: json, fallbackAgentId: agentId)
        } catch let err as RokBotError where err.statusCode == 404 || err.statusCode == 405 || err.statusCode == 501 {
            let raw = try await getJSON("/local/model")
            var cfg = raw["config"]?.object ?? raw.object ?? [:]
            let profiles = cfg["profiles"]?.array ?? []
            var botVoiceRoutes = cfg["botVoiceRoutes"]?.object ?? [:]
            var nextRoute: ModelRoute? = nil
            if let pid = profileId?.trimmingCharacters(in: .whitespacesAndNewlines), !pid.isEmpty {
                let existing = botVoiceRoutes[agentId]?.object
                let eff = Self.coerceLegacyEffort(profileId: pid, requested: effort ?? existing?["effort"]?.string, profiles: profiles)
                let routeVal: JSONValue = .object(["profileId": .string(pid), "effort": .string(eff)])
                botVoiceRoutes[agentId] = routeVal
                nextRoute = ModelRoute(json: routeVal)
            } else {
                botVoiceRoutes.removeValue(forKey: agentId)
            }
            cfg["botVoiceRoutes"] = .object(botVoiceRoutes)
            if raw["routingMigrated"]?.bool == true {
                cfg["migrateLegacyRouting"] = .bool(true)
            }
            let saved = try await sendJSON("PUT", path: "/local/model", body: .object(cfg), includeAdmin: true)
            let rev = saved["reload"]?["revision"]?.string ?? raw["reload"]?["revision"]?.string ?? "0"
            return SetBotVoiceModelRouteResult(
                ok: true,
                agentId: agentId,
                route: nextRoute,
                revision: rev
            )
        }
    }

    public func setDefaultModelRoute(
        profileId: String?,
        effort: String? = nil
    ) async throws -> SetDefaultModelRouteResult {
        var body: [String: JSONValue] = [:]
        if let profileId, !profileId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            body["profileId"] = .string(profileId)
        } else {
            body["profileId"] = .null
        }
        if let effort, !effort.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            body["effort"] = .string(effort)
        }
        do {
            let json = try await sendJSON(
                "POST",
                path: "/local/model/default-route",
                body: .object(body),
                includeAdmin: true
            )
            return SetDefaultModelRouteResult(json: json)
        } catch let err as RokBotError where err.statusCode == 404 || err.statusCode == 405 || err.statusCode == 501 {
            let raw = try await getJSON("/local/model")
            var cfg = raw["config"]?.object ?? raw.object ?? [:]
            let profiles = cfg["profiles"]?.array ?? []
            var nextDefault: ModelRoute? = nil
            let nextDefaultVal: JSONValue
            if let pid = profileId?.trimmingCharacters(in: .whitespacesAndNewlines), !pid.isEmpty {
                let existing = cfg["defaultRoute"]?.object
                let eff = Self.coerceLegacyEffort(profileId: pid, requested: effort ?? existing?["effort"]?.string, profiles: profiles)
                let fallbacks = existing?["fallbacks"] ?? .array([])
                nextDefaultVal = .object(["profileId": .string(pid), "effort": .string(eff), "fallbacks": fallbacks])
                nextDefault = ModelRoute(json: nextDefaultVal)
            } else {
                nextDefaultVal = .null
            }
            let isMember = raw["scope"]?.string?.lowercased() == "member"
            let payload: JSONValue
            if isMember {
                payload = .object(["userDefaultRoute": nextDefaultVal])
            } else {
                cfg["defaultRoute"] = nextDefaultVal
                if raw["routingMigrated"]?.bool == true {
                    cfg["migrateLegacyRouting"] = .bool(true)
                }
                payload = .object(cfg)
            }
            let saved = try await sendJSON("PUT", path: "/local/model", body: payload, includeAdmin: !isMember)
            let rev = saved["reload"]?["revision"]?.string ?? raw["reload"]?["revision"]?.string ?? "0"
            return SetDefaultModelRouteResult(ok: true, defaultRoute: nextDefault, revision: rev)
        }
    }

    public func forceModelReload() async throws -> JSONValue {
        try await sendJSON("POST", path: "/local/model/reload/force", body: .object([:]), includeAdmin: true)
    }

    @discardableResult
    public func refreshModelOAuth(profileId: String? = nil, providerId: String? = nil) async throws -> JSONValue {
        var body: [String: JSONValue] = [:]
        if let profileId {
            let trimmed = profileId.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty {
                body["profileId"] = .string(trimmed)
            }
        }
        if let providerId {
            let trimmed = providerId.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty {
                body["providerId"] = .string(trimmed)
            }
        }
        return try await sendJSON("POST", path: "/local/model/oauth/refresh", body: .object(body), includeAdmin: true)
    }

    // MARK: - Cross-Device Per-Bot Draft Sync (Round 4 Track D4)

    public struct RemoteAgentDraft: Sendable, Equatable {
        public var agentId: String
        public var text: String
        public var replyTo: String?
        public var updatedAtMs: Double

        public init(agentId: String, text: String, replyTo: String? = nil, updatedAtMs: Double = 0) {
            self.agentId = agentId
            self.text = text
            self.replyTo = replyTo
            self.updatedAtMs = updatedAtMs
        }

        public init?(json: JSONValue, fallbackAgentId: String = "") {
            let draftObj = json["draft"]?.object != nil ? json["draft"]! : json
            guard let text = draftObj["text"]?.string else { return nil }
            self.init(
                agentId: draftObj["agentId"]?.text ?? fallbackAgentId,
                text: text,
                replyTo: draftObj["replyTo"]?.text,
                updatedAtMs: draftObj["updatedAtMs"]?.double ?? 0
            )
        }
    }

    public func getAgentDraft(agentId: String) async throws -> RemoteAgentDraft? {
        let json = try await getJSON("/local/agents/\(urlEscaped(agentId))/draft")
        return RemoteAgentDraft(json: json, fallbackAgentId: agentId)
    }

    @discardableResult
    public func saveAgentDraft(agentId: String, text: String, replyTo: String? = nil) async throws -> RemoteAgentDraft? {
        var body: [String: JSONValue] = ["text": .string(text)]
        if let replyTo, !replyTo.isEmpty {
            body["replyTo"] = .string(replyTo)
        } else {
            body["replyTo"] = .null
        }
        let json = try await sendJSON(
            "PUT",
            path: "/local/agents/\(urlEscaped(agentId))/draft",
            body: .object(body)
        )
        return RemoteAgentDraft(json: json, fallbackAgentId: agentId)
    }

    public func clearAgentDraft(agentId: String) async throws {
        _ = try await sendJSON(
            "DELETE",
            path: "/local/agents/\(urlEscaped(agentId))/draft",
            body: nil
        )
    }
}
