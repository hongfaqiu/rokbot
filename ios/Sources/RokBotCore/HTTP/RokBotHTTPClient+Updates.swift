import Foundation

extension RokBotHTTPClient {
    // MARK: - Updates & Configurable Host Update Backend (R33)

    public static let defaultCloudflareUpdatesBase = "https://updates.rokbot.cosfoc.com"

    public func getUpdatesManifest(platform: String = "ios", refresh: Bool = false) async throws -> AppUpdateManifest? {
        let slug = platform.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let query = refresh ? "?refresh=1" : ""
        var hostExplicitlyDisabled = false

        // 1. Prefer paired Host configured update backend.
        if baseURL != nil, let token, !token.isEmpty {
            do {
                let json = try await getJSON("/local/updates/\(urlEscaped(slug)).json\(query)")
                if json["disabled"]?.bool == true {
                    hostExplicitlyDisabled = true
                    return nil
                }
                if let parsed = AppUpdateManifest(json: json, defaultPlatform: slug) {
                    return parsed
                }
            } catch {
                // Fall back to CF domain when Host is older (404) or unreachable.
            }
        }

        if hostExplicitlyDisabled {
            return nil
        }

        // 2. Fallback to Cloudflare R2 update feed.
        guard let cfURL = URL(string: "\(Self.defaultCloudflareUpdatesBase)/\(urlEscaped(slug)).json\(refresh ? "?t=\(Int(Date().timeIntervalSince1970))" : "")") else {
            return nil
        }
        var req = URLRequest(url: cfURL, timeoutInterval: 15)
        req.httpMethod = "GET"
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        let (data, http) = try await transport.data(for: req)
        guard (200...299).contains(http.statusCode),
              let json = try? JSONValue.decode(data) else {
            return nil
        }
        return AppUpdateManifest(json: json, defaultPlatform: slug)
    }

    public func getUpdatesConfig() async throws -> HostUpdatesConfigResponse {
        let json = try await getJSON("/local/updates/config")
        return HostUpdatesConfigResponse(json: json)
    }

    public func updateUpdatesConfig(_ patch: [String: JSONValue]) async throws -> HostUpdatesConfigResponse {
        let json = try await sendJSON("PUT", path: "/local/updates/config", body: .object(patch), timeout: 15)
        return HostUpdatesConfigResponse(json: json)
    }

    public func syncUpdates(notify: Bool = false, platforms: [String]? = nil) async throws -> JSONValue {
        var body: [String: JSONValue] = ["notify": .bool(notify)]
        if let platforms {
            body["platforms"] = .array(platforms.map(JSONValue.string))
        }
        return try await sendJSON("POST", path: "/local/updates/sync", body: .object(body), timeout: 30)
    }

    public func notifyUpdates(platform: String = "all", force: Bool = true, locale: String? = nil) async throws -> JSONValue {
        var payload: [String: JSONValue] = ["platform": .string(platform), "force": .bool(force)]
        if let locale, !locale.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            payload["locale"] = .string(locale.trimmingCharacters(in: .whitespacesAndNewlines))
        }
        return try await sendJSON(
            "POST",
            path: "/local/updates/notify",
            body: .object(payload),
            timeout: 20
        )
    }

    public func getUpdatesOverview(refresh: Bool = false) async throws -> AdminUpdatesOverviewModel {
        let qs = refresh ? "?refresh=1" : ""
        let json = try await getJSON("/local/updates/overview\(qs)")
        return AdminUpdatesOverviewModel(json: json)
    }

    public func applyHostUpdate() async throws -> JSONValue {
        return try await sendJSON("POST", path: "/local/updates/apply-host", body: .object([:]), timeout: 180)
    }

    public func applyWebUpdate() async throws -> JSONValue {
        return try await sendJSON("POST", path: "/local/updates/apply-web", body: .object([:]), timeout: 120)
    }

    public func applyComputerUpdate(computerId: String, targetVersion: String? = nil) async throws -> JSONValue {
        var body: [String: JSONValue] = ["autoRestart": .bool(true)]
        if let targetVersion, !targetVersion.isEmpty {
            body["targetVersion"] = .string(targetVersion)
        }
        return try await sendJSON(
            "POST",
            path: "/local/updates/computers/\(urlEscaped(computerId))/apply",
            body: .object(body),
            timeout: 30
        )
    }
}

public struct RemoteComponentUpdateInfo: Sendable, Equatable {
    public var currentVersion: String
    public var latestVersion: String?
    public var updateAvailable: Bool
    public var releaseNotes: String?
    public var releaseNotesZh: String?
    public var releaseNotesEn: String?
    public var releaseNotesByLocale: [String: String]?

    public init(json: JSONValue) {
        self.currentVersion = json["currentVersion"]?.text ?? "-"
        self.latestVersion = json["latestVersion"]?.text
        self.updateAvailable = json["updateAvailable"]?.bool ?? false
        self.releaseNotes = json["releaseNotes"]?.text
        self.releaseNotesZh = json["releaseNotesZh"]?.text
        self.releaseNotesEn = json["releaseNotesEn"]?.text
        self.releaseNotesByLocale = AppUpdateManifest.parseNotesByLocale(json["releaseNotesByLocale"])
    }

    public func localizedReleaseNotes(localeCode: String = L10n.effectiveLocaleCode) -> String? {
        AppUpdateManifest.resolveLocalizedReleaseNotes(
            localeCode: localeCode,
            releaseNotes: releaseNotes,
            releaseNotesZh: releaseNotesZh,
            releaseNotesEn: releaseNotesEn,
            releaseNotesByLocale: releaseNotesByLocale
        )
    }
}

public struct RemoteComputerUpdateTargetModel: Sendable, Equatable, Identifiable {
    public var id: String
    public var label: String
    public var platform: String
    public var online: Bool
    public var appVersion: String?
    public var latestVersion: String?
    public var updateAvailable: Bool
    public var updateState: String
    public var updateProgress: Int
    public var updateError: String?

    public init?(json: JSONValue) {
        guard let id = json["id"]?.text, !id.isEmpty else { return nil }
        self.id = id
        self.label = json["label"]?.text ?? json["hostname"]?.text ?? id
        self.platform = json["normalizedPlatform"]?.text ?? json["platform"]?.text ?? ""
        self.online = json["online"]?.bool ?? false
        self.appVersion = json["appVersion"]?.text
        self.latestVersion = json["latestVersion"]?.text
        self.updateAvailable = json["updateAvailable"]?.bool ?? false
        self.updateState = json["updateState"]?.text ?? "idle"
        self.updateProgress = json["updateProgress"]?.int ?? 0
        self.updateError = json["updateError"]?.text
    }
}

public struct AdminUpdatesOverviewModel: Sendable, Equatable {
    public var canEdit: Bool
    public var host: RemoteComponentUpdateInfo
    public var web: RemoteComponentUpdateInfo
    public var computers: [RemoteComputerUpdateTargetModel]

    public init(json: JSONValue) {
        self.canEdit = json["canEdit"]?.bool ?? false
        self.host = RemoteComponentUpdateInfo(json: json["host"] ?? .object([:]))
        self.web = RemoteComponentUpdateInfo(json: json["web"] ?? .object([:]))
        self.computers = (json["computers"]?.array ?? []).compactMap(RemoteComputerUpdateTargetModel.init(json:))
    }
}

public struct AppUpdateDelta: Sendable, Equatable, Identifiable {
    public var id: String { sha256.isEmpty ? url : sha256 }
    public var format: String
    public var fromVersionName: String?
    public var fromVersionCode: Int?
    public var fromSha256: String
    public var sha256: String
    public var size: Int64
    public var url: String

    public init?(json: JSONValue) {
        guard let url = json["url"]?.text, !url.isEmpty else { return nil }
        self.format = json["format"]?.text ?? "RBDELTA1"
        self.fromVersionName = json["fromVersionName"]?.text ?? json["fromVersion"]?.text
        self.fromVersionCode = json["fromVersionCode"]?.double.map(Int.init)
        self.fromSha256 = json["fromApkSha256"]?.text ?? json["fromSha256"]?.text ?? json["baseSha256"]?.text ?? ""
        self.sha256 = json["sha256"]?.text ?? ""
        self.size = Int64(json["size"]?.double ?? 0)
        self.url = url
    }
}

public struct AppUpdateManifest: Sendable, Equatable {
    public var platform: String
    public var versionName: String
    public var versionCode: Int?
    public var bundleId: String?
    public var teamId: String?
    public var provisioned: Bool
    public var notarized: Bool
    public var sha256: String?
    public var size: Int64
    public var downloadUrl: String?
    public var otaManifestUrl: String?
    public var itmsServicesUrl: String?
    public var releaseNotes: String?
    public var releaseNotesZh: String?
    public var releaseNotesEn: String?
    public var releaseNotesByLocale: [String: String]?
    public var publishedAt: String?
    public var deltas: [AppUpdateDelta]

    public init(
        platform: String,
        versionName: String,
        versionCode: Int? = nil,
        bundleId: String? = nil,
        teamId: String? = nil,
        provisioned: Bool = false,
        notarized: Bool = false,
        sha256: String? = nil,
        size: Int64 = 0,
        downloadUrl: String? = nil,
        otaManifestUrl: String? = nil,
        itmsServicesUrl: String? = nil,
        releaseNotes: String? = nil,
        releaseNotesZh: String? = nil,
        releaseNotesEn: String? = nil,
        releaseNotesByLocale: [String: String]? = nil,
        publishedAt: String? = nil,
        deltas: [AppUpdateDelta] = []
    ) {
        self.platform = platform
        self.versionName = versionName
        self.versionCode = versionCode
        self.bundleId = bundleId
        self.teamId = teamId
        self.provisioned = provisioned
        self.notarized = notarized
        self.sha256 = sha256
        self.size = size
        self.downloadUrl = downloadUrl
        self.otaManifestUrl = otaManifestUrl
        self.itmsServicesUrl = itmsServicesUrl
        self.releaseNotes = releaseNotes
        self.releaseNotesZh = releaseNotesZh
        self.releaseNotesEn = releaseNotesEn
        self.releaseNotesByLocale = releaseNotesByLocale
        self.publishedAt = publishedAt
        self.deltas = deltas
    }

    public init?(json: JSONValue, defaultPlatform: String = "ios") {
        let ver = json["versionName"]?.text ?? json["version"]?.text ?? ""
        let trimmed = ver.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        self.platform = json["platform"]?.text ?? defaultPlatform
        self.versionName = trimmed
        self.versionCode = json["versionCode"]?.double.map(Int.init)
        self.bundleId = json["bundleId"]?.text ?? json["packageName"]?.text
        self.teamId = json["teamId"]?.text
        self.provisioned = json["provisioned"]?.bool ?? false
        self.notarized = json["notarized"]?.bool ?? false
        self.sha256 = json["sha256"]?.text ?? json["apkSha256"]?.text
        self.size = Int64(json["size"]?.double ?? json["apkSize"]?.double ?? 0)
        self.downloadUrl = json["downloadUrl"]?.text ?? json["ipaUrl"]?.text ?? json["dmgUrl"]?.text ?? json["apkUrl"]?.text ?? json["url"]?.text
        self.otaManifestUrl = json["otaManifestUrl"]?.text
        self.itmsServicesUrl = json["itmsServicesUrl"]?.text
        self.releaseNotes = json["releaseNotes"]?.text ?? json["notes"]?.text
        self.releaseNotesZh = json["releaseNotesZh"]?.text
        self.releaseNotesEn = json["releaseNotesEn"]?.text
        self.releaseNotesByLocale = Self.parseNotesByLocale(json["releaseNotesByLocale"])
        self.publishedAt = json["publishedAt"]?.text ?? json["pubDate"]?.text
        self.deltas = (json["deltas"]?.array ?? []).compactMap(AppUpdateDelta.init(json:))
    }

    public func localizedReleaseNotes(localeCode: String = L10n.effectiveLocaleCode) -> String? {
        Self.resolveLocalizedReleaseNotes(
            localeCode: localeCode,
            releaseNotes: releaseNotes,
            releaseNotesZh: releaseNotesZh,
            releaseNotesEn: releaseNotesEn,
            releaseNotesByLocale: releaseNotesByLocale
        )
    }

    static func parseNotesByLocale(_ value: JSONValue?) -> [String: String]? {
        guard let obj = value?.object else { return nil }
        var out: [String: String] = [:]
        for (k, v) in obj {
            let key = k.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !key.isEmpty, key.count <= 32,
                  let text = v.text?.trimmingCharacters(in: .whitespacesAndNewlines),
                  !text.isEmpty else { continue }
            out[key] = text
        }
        return out.isEmpty ? nil : out
    }

    public static func resolveLocalizedReleaseNotes(
        localeCode: String,
        releaseNotes: String?,
        releaseNotesZh: String?,
        releaseNotesEn: String?,
        releaseNotesByLocale: [String: String]?
    ) -> String? {
        let norm = AppLanguage.fromCode(localeCode)
        let normCode = (norm == .system ? "en" : norm.rawValue).lowercased()
        let primary = String(normCode.split(separator: "-", maxSplits: 1).first ?? "")
        let isZh = primary == "zh"

        var mapZh: String?
        var mapEn: String?
        if let map = releaseNotesByLocale, !map.isEmpty {
            var exactHit: String?
            var primaryHit: String?
            for (k, v) in map {
                let val = v.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !val.isEmpty else { continue }
                let nk = k.trimmingCharacters(in: .whitespacesAndNewlines)
                    .replacingOccurrences(of: "_", with: "-")
                    .lowercased()
                if nk == normCode { exactHit = val }
                if nk == primary { primaryHit = val }
                if nk == "zh-cn" || (nk == "zh" && mapZh == nil) { mapZh = val }
                if nk == "en" && mapEn == nil { mapEn = val }
            }
            if let exactHit { return exactHit }
            if let primaryHit { return primaryHit }
        }

        func cleanNonEmpty(_ value: String?) -> String? {
            guard let t = value?.trimmingCharacters(in: .whitespacesAndNewlines), !t.isEmpty else {
                return nil
            }
            return t
        }
        let zh = cleanNonEmpty(releaseNotesZh) ?? mapZh
        let en = cleanNonEmpty(releaseNotesEn) ?? mapEn
        let base = cleanNonEmpty(releaseNotes)

        if isZh {
            return zh ?? base ?? en
        }
        return en ?? base ?? zh
    }

    /// Normalizes minor Markdown quirks found in release notes (for example accidental
    /// horizontal whitespace before a closing `**`, such as `- **标题 (#459) **: 说明`)
    /// while leaving fenced code blocks, inline backticks, and escaped characters intact.
    public static func normalizeReleaseNotesMarkdown(_ raw: String) -> String {
        let cleaned = raw
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleaned.isEmpty else { return "" }

        let lines = cleaned.components(separatedBy: "\n")
        var out: [String] = []
        out.reserveCapacity(lines.count)
        var fenceChar: Character?
        var fenceLen = 0

        for line in lines {
            let trimmedStart = line.drop(while: { $0 == " " || $0 == "\t" })
            if fenceChar == nil {
                if let first = trimmedStart.first, first == "`" || first == "~" {
                    let len = trimmedStart.prefix(while: { $0 == first }).count
                    if len >= 3 {
                        fenceChar = first
                        fenceLen = len
                        out.append(line)
                        continue
                    }
                }
            } else if let ch = fenceChar {
                let prefix = String(repeating: String(ch), count: fenceLen)
                if trimmedStart.hasPrefix(prefix),
                   trimmedStart.allSatisfy({ $0 == ch || $0 == " " || $0 == "\t" }) {
                    fenceChar = nil
                    fenceLen = 0
                }
                out.append(line)
                continue
            }
            out.append(normalizeReleaseNotesLine(line))
        }
        return out.joined(separator: "\n")
    }

    private static func normalizeReleaseNotesLine(_ line: String) -> String {
        guard line.contains("**") else { return line }
        let chars = Array(line)
        let n = chars.count
        var out = ""
        out.reserveCapacity(n)
        var i = 0

        while i < n {
            let ch = chars[i]
            if ch == "\\", i + 1 < n {
                out.append(ch)
                out.append(chars[i + 1])
                i += 2
                continue
            }
            if ch == "`" {
                var endRun = i
                while endRun < n && chars[endRun] == "`" { endRun += 1 }
                let tickLen = endRun - i
                var j = endRun
                var matchStart = -1
                while j < n {
                    if chars[j] == "`" {
                        var k = j
                        while k < n && chars[k] == "`" { k += 1 }
                        if k - j == tickLen {
                            matchStart = j
                            break
                        }
                        j = k
                    } else {
                        j += 1
                    }
                }
                if matchStart >= 0 {
                    out.append(contentsOf: chars[i..<(matchStart + tickLen)])
                    i = matchStart + tickLen
                } else {
                    out.append(contentsOf: chars[i..<endRun])
                    i = endRun
                }
                continue
            }
            if ch == "*", i + 1 < n, chars[i + 1] == "*",
               (i + 2 >= n || chars[i + 2] != "*"),
               i + 2 < n, !chars[i + 2].isWhitespace {
                var j = i + 2
                var closeIdx = -1
                while j < n {
                    let c = chars[j]
                    if c == "\\", j + 1 < n {
                        j += 2
                        continue
                    }
                    if c == "`" {
                        var endRun = j
                        while endRun < n && chars[endRun] == "`" { endRun += 1 }
                        let tickLen = endRun - j
                        var p = endRun
                        var matched = false
                        while p < n {
                            if chars[p] == "`" {
                                var q = p
                                while q < n && chars[q] == "`" { q += 1 }
                                if q - p == tickLen {
                                    j = q
                                    matched = true
                                    break
                                }
                                p = q
                            } else {
                                p += 1
                            }
                        }
                        if !matched { j = endRun }
                        continue
                    }
                    if c == "*", j + 1 < n, chars[j + 1] == "*",
                       (j + 2 >= n || chars[j + 2] != "*") {
                        closeIdx = j
                        break
                    }
                    j += 1
                }
                if closeIdx > i + 2 {
                    var endTrim = closeIdx
                    while endTrim > i + 2 && (chars[endTrim - 1] == " " || chars[endTrim - 1] == "\t") {
                        endTrim -= 1
                    }
                    if endTrim > i + 2 {
                        out.append("**")
                        out.append(contentsOf: chars[(i + 2)..<endTrim])
                        out.append("**")
                    } else {
                        out.append(contentsOf: chars[i..<(closeIdx + 2)])
                    }
                    i = closeIdx + 2
                    continue
                }
                out.append("**")
                i += 2
                continue
            }
            out.append(ch)
            i += 1
        }
        return out
    }

    public static func compareSemver(_ a: String, _ b: String) -> Int {
        func parts(_ v: String) -> [Int] {
            let clean = v.trimmingCharacters(in: .whitespacesAndNewlines)
                .replacingOccurrences(of: "^v", with: "", options: [.regularExpression, .caseInsensitive])
                .split(separator: "-", maxSplits: 1).first.map(String.init) ?? v
            let nums = clean.split(separator: ".").map { Int($0) ?? 0 }
            return [nums.count > 0 ? nums[0] : 0, nums.count > 1 ? nums[1] : 0, nums.count > 2 ? nums[2] : 0]
        }
        let pa = parts(a), pb = parts(b)
        for i in 0..<3 {
            if pa[i] != pb[i] { return pa[i] > pb[i] ? 1 : -1 }
        }
        return 0
    }

    public func isNewerThan(currentVersion: String, currentBuild: Int) -> Bool {
        if let code = versionCode, code > 0, currentBuild > 0 {
            if code != currentBuild { return code > currentBuild }
        }
        return Self.compareSemver(versionName, currentVersion) > 0
    }
}

public struct HostUpdatesConfigModel: Sendable, Equatable {
    public var enabled: Bool
    public var upstreamBaseUrl: String
    public var track: String
    public var autoCheckEnabled: Bool
    public var autoCheckIntervalMinutes: Int
    public var autoPushEnabled: Bool
    public var allowProxyDownload: Bool

    public init(json: JSONValue) {
        self.enabled = json["enabled"]?.bool ?? true
        self.upstreamBaseUrl = json["upstreamBaseUrl"]?.text ?? RokBotHTTPClient.defaultCloudflareUpdatesBase
        self.track = json["track"]?.text == "beta" ? "beta" : "stable"
        self.autoCheckEnabled = json["autoCheckEnabled"]?.bool ?? true
        self.autoCheckIntervalMinutes = max(5, min(1440, Int(json["autoCheckIntervalMinutes"]?.double ?? 30)))
        self.autoPushEnabled = json["autoPushEnabled"]?.bool ?? true
        self.allowProxyDownload = json["allowProxyDownload"]?.bool ?? true
    }
}

public struct HostUpdatesPlatformStatusModel: Sendable, Equatable, Identifiable {
    public var id: String { platform }
    public var platform: String
    public var versionName: String?
    public var versionCode: Int?
    public var deltaCount: Int
    public var downloadUrl: String?
    public var lastError: String?

    public init(platform: String, json: JSONValue) {
        self.platform = platform
        self.versionName = json["versionName"]?.text
        self.versionCode = json["versionCode"]?.double.map(Int.init)
        self.deltaCount = Int(json["deltaCount"]?.double ?? 0)
        self.downloadUrl = json["downloadUrl"]?.text
        self.lastError = json["lastError"]?.text
    }
}

public struct HostUpdatesConfigResponse: Sendable, Equatable {
    public var canEdit: Bool
    public var config: HostUpdatesConfigModel
    public var platforms: [String: HostUpdatesPlatformStatusModel]

    public init(json: JSONValue) {
        self.canEdit = json["canEdit"]?.bool ?? false
        self.config = HostUpdatesConfigModel(json: json["config"] ?? .object([:]))
        var map: [String: HostUpdatesPlatformStatusModel] = [:]
        if let plats = json["status"]?["platforms"]?.object {
            for (k, v) in plats {
                map[k] = HostUpdatesPlatformStatusModel(platform: k, json: v)
            }
        }
        self.platforms = map
    }
}
