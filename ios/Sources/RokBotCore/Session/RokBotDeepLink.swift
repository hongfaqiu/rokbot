import Foundation

// MARK: - Deep Link Router (API_CONTRACT §11)

public struct RokBotConnectUriParams: Sendable, Equatable {
    public var url: String?
    public var tailcat: String?
    public var username: String?
    public var password: String?
    public var token: String?
    public var auto: Bool
    public var tab: String?
    public var theme: AppAppearance?
    public var agentId: String?

    public init(
        url: String? = nil,
        tailcat: String? = nil,
        username: String? = nil,
        password: String? = nil,
        token: String? = nil,
        auto: Bool = false,
        tab: String? = nil,
        theme: AppAppearance? = nil,
        agentId: String? = nil
    ) {
        self.url = url
        self.tailcat = tailcat
        self.username = username
        self.password = password
        self.token = token
        self.auto = auto
        self.tab = tab
        self.theme = theme
        self.agentId = agentId
    }
}

public enum RokBotConnectQRParser {
    public static func parse(_ raw: String) -> RokBotConnectUriParams? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }

        // 1. rokbot://connect?... or rokbot-local://connect?...
        if let url = URL(string: trimmed), let params = RokBotDeepLink.parseConnectUri(url) {
            return params
        }

        let lower = trimmed.lowercased()

        // 2. Raw Tailcat link or node token
        if lower.hasPrefix("tailcat://connect/") || isRawTailcatToken(trimmed) {
            return RokBotConnectUriParams(url: nil, tailcat: trimmed)
        }

        // 3. Raw HTTP/HTTPS URL -> normalize to origin (strip /admin, /web, query, fragment)
        if lower.hasPrefix("http://") || lower.hasPrefix("https://"),
           let normalized = normalizeHttpOrigin(trimmed) {
            return RokBotConnectUriParams(url: normalized)
        }

        // 4. JSON payload { url|host|hostUrl, tailcat|tailcatLink, username|user, password, auto }
        if trimmed.hasPrefix("{"), trimmed.hasSuffix("}"),
           let data = trimmed.data(using: .utf8),
           let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] {
            func str(_ keys: [String]) -> String? {
                for key in keys {
                    if let val = obj[key] as? String {
                        let s = val.trimmingCharacters(in: .whitespacesAndNewlines)
                        if !s.isEmpty { return s }
                    }
                }
                return nil
            }
            let rawUrl = str(["url", "host", "hostUrl"])
            var normalizedUrl: String? = nil
            var tailcat = str(["tailcat", "tailcatLink"])
            if let rawUrl {
                let rl = rawUrl.lowercased()
                if rl.hasPrefix("http://") || rl.hasPrefix("https://") {
                    normalizedUrl = normalizeHttpOrigin(rawUrl)
                } else if rl.hasPrefix("tailcat://connect/") || isRawTailcatToken(rawUrl) {
                    if tailcat == nil { tailcat = rawUrl }
                }
            }
            guard normalizedUrl != nil || tailcat != nil else { return nil }
            let username = str(["username", "user"])
            let password = (obj["password"] as? String).flatMap { $0.isEmpty ? nil : $0 }
            let auto: Bool
            if let b = obj["auto"] as? Bool {
                auto = b
            } else if let n = obj["auto"] as? NSNumber {
                auto = n.intValue != 0
            } else if let s = obj["auto"] as? String {
                let sl = s.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
                auto = sl == "1" || sl == "true" || sl == "yes"
            } else {
                auto = false
            }
            let theme: AppAppearance?
            switch str(["theme"])?.lowercased() {
            case "light": theme = .light
            case "dark": theme = .dark
            default: theme = nil
            }
            return RokBotConnectUriParams(
                url: normalizedUrl,
                tailcat: tailcat,
                username: username,
                password: password,
                auto: auto,
                theme: theme
            )
        }

        return nil
    }

    private static func isRawTailcatToken(_ value: String) -> Bool {
        guard value.hasPrefix("tc"), value.count >= 32 else { return false }
        return value.unicodeScalars.allSatisfy { scalar in
            CharacterSet.alphanumerics.contains(scalar) || scalar == "_" || scalar == "-"
        }
    }

    private static func normalizeHttpOrigin(_ raw: String) -> String? {
        guard var components = URLComponents(string: raw),
              let scheme = components.scheme?.lowercased(),
              scheme == "http" || scheme == "https",
              components.host != nil else {
            return nil
        }
        let path = components.path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let lowerPath = path.lowercased()
        if path.isEmpty || lowerPath == "admin" || lowerPath.hasPrefix("admin/") || lowerPath == "web" || lowerPath.hasPrefix("web/") {
            components.path = ""
        } else {
            components.path = "/" + path.replacingOccurrences(of: "/+$", with: "", options: .regularExpression)
        }
        components.query = nil
        components.fragment = nil
        return components.string?.replacingOccurrences(of: "/+$", with: "", options: .regularExpression)
    }
}

public struct PluginPanelLaunchTarget: Identifiable, Sendable, Equatable {
    public let id: String
    public let pluginId: String
    public let conversationId: String?
    public let machineId: String?
    public let tabId: String?

    public init(
        pluginId: String,
        conversationId: String? = nil,
        machineId: String? = nil,
        tabId: String? = nil
    ) {
        self.id = "\(pluginId)-\(conversationId ?? "")-\(machineId ?? "")-\(tabId ?? "")"
        self.pluginId = pluginId
        self.conversationId = conversationId
        self.machineId = machineId
        self.tabId = tabId
    }
}

public enum RokBotDeepLink: Sendable, Equatable {
    case connect(RokBotConnectUriParams)
    case agent(id: String)
    case agentVoice(id: String)
    case incomingCall(agentId: String, callId: String, autoAccept: Bool)
    case plugin(pluginId: String, conversationId: String?, machineId: String?, tabId: String?)
    case settings(anchor: String, agentId: String?)
    case connectors
    case avatarStyle(agentId: String?)
    case home

    public static func parseConnectUri(_ url: URL) -> RokBotConnectUriParams? {
        guard let scheme = url.scheme?.lowercased(),
              scheme == "rokbot-local" || scheme == "rokbot" else {
            return nil
        }
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
            return nil
        }
        let host = components.host?.lowercased() ?? ""
        let trimmedPath = components.path.trimmingCharacters(in: CharacterSet(charactersIn: "/")).lowercased()
        let isConnectRoute = (host == "connect" && trimmedPath.isEmpty) || (host.isEmpty && trimmedPath == "connect")
        guard isConnectRoute else { return nil }

        let items = components.queryItems ?? []
        func queryValue(_ name: String) -> String? {
            items.first(where: { $0.name.lowercased() == name })?.value?.trimmingCharacters(in: .whitespacesAndNewlines)
        }

        let rawTarget = queryValue("url")
        if let rawTarget, !rawTarget.isEmpty {
            let lowerTarget = rawTarget.lowercased()
            let isTailcatTarget = lowerTarget.hasPrefix("tailcat://connect/")
                || (rawTarget.hasPrefix("tc") && rawTarget.count > 30)
            if !isTailcatTarget {
                guard let targetURL = URL(string: rawTarget),
                      let targetScheme = targetURL.scheme?.lowercased(),
                      (targetScheme == "http" || targetScheme == "https"),
                      targetURL.host != nil else {
                    return nil
                }
            }
        }

        let tailcat = queryValue("tailcat").flatMap { $0.isEmpty ? nil : $0 }
        let username = queryValue("username").flatMap { $0.isEmpty ? nil : $0 }
        let password = queryValue("password").flatMap { $0.isEmpty ? nil : $0 }
        let token = queryValue("token").flatMap { $0.isEmpty ? nil : $0 }

        var auto = false
        if let autoItem = items.first(where: { $0.name.lowercased() == "auto" }) {
            let val = (autoItem.value ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            if val.isEmpty || val == "1" || val == "true" || val == "yes" {
                auto = true
            }
        }

        let tab = queryValue("tab").flatMap { $0.isEmpty ? nil : $0.lowercased() }
        let agentId = queryValue("agentid").flatMap { $0.isEmpty ? nil : $0 }

        let theme: AppAppearance?
        switch queryValue("theme")?.lowercased() {
        case "light": theme = .light
        case "dark": theme = .dark
        default: theme = nil
        }

        // Allow tab/theme-only or tailcat-only deep links when url= is omitted,
        // while still rejecting bare links with no url, tailcat, tab, or theme.
        let normalizedUrl = (rawTarget?.isEmpty == false) ? rawTarget : nil
        if normalizedUrl == nil && tailcat == nil && tab == nil && theme == nil {
            return nil
        }

        return RokBotConnectUriParams(
            url: normalizedUrl,
            tailcat: tailcat,
            username: username,
            password: password,
            token: token,
            auto: auto,
            tab: tab,
            theme: theme,
            agentId: agentId
        )
    }

    public static func parse(_ url: URL) -> RokBotDeepLink? {
        if let connect = parseConnectUri(url) {
            return .connect(connect)
        }
        // Support relative plugin UI routes (e.g. /plugins/agy-remote/c/<id>, /plugin-ui/<id>, /local/plugins/<id>/ui)
        if url.scheme == nil {
            let path = url.path
            let rawSegs = path.split(separator: "/").map(String.init)
            var pluginId: String? = nil
            var subSegs: [String] = []
            if rawSegs.count >= 2 && (rawSegs[0] == "plugins" || rawSegs[0] == "plugin-ui") {
                pluginId = rawSegs[1]
                subSegs = Array(rawSegs.dropFirst(2))
            } else if rawSegs.count >= 4 && rawSegs[0] == "local" && rawSegs[1] == "plugins" && rawSegs[3] == "ui" {
                pluginId = rawSegs[2]
                subSegs = Array(rawSegs.dropFirst(4))
            }
            if let pid = pluginId?.trimmingCharacters(in: .whitespacesAndNewlines), !pid.isEmpty {
                let q = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems
                var convId = q?.first(where: { $0.name == "c" || $0.name == "conversationId" })?.value
                if convId == nil, let cIdx = subSegs.firstIndex(of: "c"), cIdx + 1 < subSegs.count {
                    convId = subSegs[cIdx + 1]
                }
                let machineId = q?.first(where: { $0.name == "machine" })?.value
                let tabId = q?.first(where: { $0.name == "tab" })?.value
                return .plugin(pluginId: pid, conversationId: convId, machineId: machineId, tabId: tabId)
            }
            return nil
        }
        guard let scheme = url.scheme?.lowercased(),
              scheme == "rokbot-local" || scheme == "rokbot" else {
            return nil
        }
        let host = url.host?.lowercased() ?? ""
        let comps = url.pathComponents.filter { $0 != "/" }
        let q = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems

        if host == "home" || (host.isEmpty && comps.first?.lowercased() == "home") {
            return .home
        }
        if host == "updates" || host == "update" {
            return .settings(anchor: "updates", agentId: nil)
        }
        if host == "connectors" || (host.isEmpty && comps.first?.lowercased() == "connectors") {
            return .connectors
        }
        if host == "avatar" || host == "avatar-style" {
            let aid = q?.first(where: { $0.name == "agentId" })?.value ?? comps.first
            return .avatarStyle(agentId: aid)
        }
        if host == "plugins" {
            let pluginId = comps.first?.trimmingCharacters(in: .whitespacesAndNewlines)
            if let pluginId, !pluginId.isEmpty {
                let convId = q?.first(where: { $0.name == "c" || $0.name == "conversationId" })?.value
                let machineId = q?.first(where: { $0.name == "machine" })?.value
                let tabId = q?.first(where: { $0.name == "tab" })?.value
                return .plugin(pluginId: pluginId, conversationId: convId, machineId: machineId, tabId: tabId)
            }
            return .settings(anchor: "plugins", agentId: nil)
        }
        if host == "agent", let id = comps.first, !id.isEmpty {
            let voiceVal = q?.first(where: { $0.name.lowercased() == "voice" })?.value?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            let incomingCallId = q?.first(where: { $0.name.lowercased() == "incomingcallid" })?.value?.trimmingCharacters(in: .whitespacesAndNewlines)
            let callAction = q?.first(where: { $0.name.lowercased() == "callaction" })?.value?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            if let incomingCallId, !incomingCallId.isEmpty {
                let autoAccept = callAction == "accept" || voiceVal == "1" || voiceVal == "true" || voiceVal == "yes"
                return .incomingCall(agentId: id, callId: incomingCallId, autoAccept: autoAccept)
            }
            if voiceVal == "1" || voiceVal == "true" || voiceVal == "yes" {
                return .agentVoice(id: id)
            }
            return .agent(id: id)
        }
        if host == "settings" || comps.contains(where: { $0.lowercased() == "settings" }) {
            let settingsIdx = comps.firstIndex(where: { $0.lowercased() == "settings" })
            let afterSettings: String? = settingsIdx.flatMap { idx in
                let nextIdx = comps.index(after: idx)
                return nextIdx < comps.endIndex ? comps[nextIdx] : nil
            }
            let rawAnchor: String
            if host == "settings" {
                rawAnchor = comps.first ?? (q?.first(where: { $0.name == "id" })?.value ?? "")
            } else {
                rawAnchor = afterSettings ?? (q?.first(where: { $0.name == "id" })?.value ?? "")
            }
            let anchor = Self.canonicalSettingsAnchor(rawAnchor)
            let aid = q?.first(where: { $0.name == "agentId" })?.value
            return .settings(anchor: anchor, agentId: aid)
        }
        return nil
    }

    public static func canonicalSettingsAnchor(_ raw: String) -> String {
        switch raw.lowercased() {
        case "usage", "usage-and-billing", "usage-breakdown", "personal-usage", "plan", "billing":
            return "usage"
        case "model", "models":
            return "model"
        case "input-suggestions", "suggestions":
            return "input-suggestions"
        case "proactive-interaction", "proactive":
            return "proactive-interaction"
        case "migrate", "import-memory":
            return "migrate"
        case "updates", "update-status", "update-channel", "automatic-updates":
            return "updates"
        case "about":
            return "about"
        case "avatar-style":
            return "avatar-style"
        case "widget", "widgets", "widget-style":
            return "widget-style"
        case "computer", "computers", "remote-desktop", "bot-computer", "local-execution", "egress", "cua", "cua-driver", "desktop-control":
            return "computers"
        case "plugins", "coding-agents":
            return "plugins"
        case "coding-workbench":
            return "coding-workbench"
        case "notifications", "push":
            return "notifications"
        case "vault", "secrets", "vault-secrets":
            return "vault"
        case "memory", "shared-memory":
            return "memory"
        case "context":
            return "context"
        case "connection", "pairing":
            return "connection"
        case "diagnostics", "diagnostic":
            return "diagnostics"
        case "account", "profile":
            return "account"
        default:
            return raw.lowercased()
        }
    }
}
