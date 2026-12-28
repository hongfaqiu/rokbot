import Foundation

// MARK: - HTTP Transport & Client (API_CONTRACT §§1-3)

public protocol HTTPTransport: Sendable {
    func data(for request: URLRequest) async throws -> (Data, HTTPURLResponse)
    func resetConnections()
}

public extension HTTPTransport {
    func resetConnections() {}
}

public final class URLSessionTransport: HTTPTransport, @unchecked Sendable {
    private let lock = NSLock()
    private let ownsSession: Bool
    private var session: URLSession

    private static func makeDefaultSession() -> URLSession {
        let cfg = URLSessionConfiguration.default
        cfg.httpMaximumConnectionsPerHost = 12
        cfg.timeoutIntervalForRequest = 10
        cfg.timeoutIntervalForResource = 60
        cfg.requestCachePolicy = .reloadIgnoringLocalCacheData
        cfg.waitsForConnectivity = false
        return URLSession(configuration: cfg)
    }

    public init(session: URLSession? = nil) {
        if let session {
            self.session = session
            self.ownsSession = false
        } else {
            self.session = Self.makeDefaultSession()
            self.ownsSession = true
        }
    }

    private func currentSession() -> URLSession {
        lock.lock()
        defer { lock.unlock() }
        return session
    }

    public func resetConnections() {
        guard ownsSession else { return }
        let old: URLSession
        lock.lock()
        old = session
        session = Self.makeDefaultSession()
        lock.unlock()
        old.invalidateAndCancel()
    }

    public func data(for request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let (data, response) = try await currentSession().data(for: request)
        guard let http = response as? HTTPURLResponse else {
            throw RokBotError.invalidResponse("Non-HTTP response")
        }
        return (data, http)
    }
}

public struct HealthStatus: Sendable, Equatable {
    public var ok: Bool
    public var initialized: Bool
    public var route: String? // "direct" | "relay"
}

public struct ConnectStatus: Sendable, Equatable {
    public var deviceId: String
    public var deviceName: String
    public var platform: String
    public var connected: Bool
    public var needsModel: Bool
    public var brand: String
    public var lastSeenAt: Double
    public var tailcat: TailcatClientSummary?

    public init(
        deviceId: String,
        deviceName: String,
        platform: String,
        connected: Bool,
        needsModel: Bool,
        brand: String,
        lastSeenAt: Double,
        tailcat: TailcatClientSummary? = nil
    ) {
        self.deviceId = deviceId
        self.deviceName = deviceName
        self.platform = platform
        self.connected = connected
        self.needsModel = needsModel
        self.brand = brand
        self.lastSeenAt = lastSeenAt
        self.tailcat = tailcat
    }
}

public struct TranscriptPage: Sendable {
    public var entries: [TranscriptEntry]
    public var nextBeforeSeq: Double?
    public var threadCounts: [String: Int]
    public var windowReachesBoundary: Bool

    public init(
        entries: [TranscriptEntry],
        nextBeforeSeq: Double? = nil,
        threadCounts: [String: Int] = [:],
        windowReachesBoundary: Bool? = nil
    ) {
        self.entries = entries
        self.nextBeforeSeq = nextBeforeSeq
        self.threadCounts = threadCounts
        self.windowReachesBoundary = windowReachesBoundary ?? (nextBeforeSeq == nil)
    }
}

public actor RokBotHTTPClient {
    public static let defaultChunkSize = 512 * 1024 // 512 KiB (API_CONTRACT §2.3)
    public static let maxStandardUploadBytes = 25 * 1024 * 1024
    public static let maxVideoUploadBytes = 200 * 1024 * 1024
    public static let videoExtensions: Set<String> = ["mp4", "mov", "webm", "mkv", "avi", "m4v", "mpeg", "mpg", "ogv"]

    let transport: any HTTPTransport
    var baseURL: URL?
    var directBaseURL: URL?
    var tailcatBaseURL: URL?
    var token: String?
    var adminPassword: String?
    var attachmentStreamSupportByOrigin: [String: Bool] = [:]
    public private(set) var lastRouteHeader: String?
    var onUnauthorized: (@Sendable () async -> Void)?
    var onTailcatFallback: (@Sendable () async -> Void)?

    public init(baseURL: URL? = nil, token: String? = nil, transport: any HTTPTransport = URLSessionTransport()) {
        self.baseURL = baseURL
        self.directBaseURL = baseURL
        self.token = token
        self.transport = transport
    }

    public func configure(baseURL: URL?, token: String?) {
        self.directBaseURL = baseURL
        self.tailcatBaseURL = nil
        self.baseURL = baseURL
        self.token = token
    }

    public func configureDualPath(directBaseURL: URL?, tailcatBaseURL: URL?, token: String?) {
        self.directBaseURL = directBaseURL
        self.tailcatBaseURL = tailcatBaseURL
        self.baseURL = tailcatBaseURL ?? directBaseURL
        self.token = token
    }

    public func setTailcatBaseURL(_ url: URL?) {
        self.tailcatBaseURL = url
        self.baseURL = url ?? directBaseURL
    }

    public func setTailcatFailureHandler(_ handler: (@Sendable () async -> Void)?) {
        self.onTailcatFallback = handler
    }

    public func setAdminPassword(_ password: String?) {
        self.adminPassword = password
    }

    public func setUnauthorizedHandler(_ handler: @escaping @Sendable () async -> Void) {
        self.onUnauthorized = handler
    }

    public func currentBaseURL() -> URL? { baseURL }
    public func currentDirectBaseURL() -> URL? { directBaseURL }
    public func isUsingTailcat() -> Bool { tailcatBaseURL != nil && baseURL == tailcatBaseURL }
    public func currentToken() -> String? { token }

    public func probeHealth(baseURL: URL, timeout: TimeInterval = 4) async -> Bool {
        guard let req = try? buildRequest(base: baseURL, method: "GET", path: "/healthz", requiresAuth: false, timeout: timeout) else {
            return false
        }
        if let (_, resp) = try? await transport.data(for: req) {
            if (200...299).contains(resp.statusCode) { return true }
            if resp.statusCode == 404,
               let fallbackReq = try? buildRequest(base: baseURL, method: "GET", path: "/health", requiresAuth: false, timeout: timeout),
               let (_, fbResp) = try? await transport.data(for: fallbackReq) {
                return (200...299).contains(fbResp.statusCode)
            }
        }
        return false
    }

    /// Port-independent host cache key so Tailcat dynamic loopback ports never invalidate cached media.
    public func currentHostCacheKey() -> String {
        guard let base = baseURL else { return "default" }
        let host = (base.host ?? "").lowercased()
        if host == "127.0.0.1" || host == "localhost" || host == "::1" {
            // Stable across ephemeral local Tailcat loopback port changes.
            return "tailcat-local"
        }
        return "\(base.scheme ?? "https")://\(host)\(base.port.map { ":\($0)" } ?? "")"
    }

    nonisolated public func resetConnectionsSync() {
        transport.resetConnections()
    }

    public func resetConnectionsForForegroundResume() {
        transport.resetConnections()
    }

    /// Low-level request helper for network diagnostics. Never triggers unauthorized auto-signout hooks.
    public func diagnosticRawRequest(
        method: String,
        path: String,
        body: Data? = nil,
        contentType: String? = nil,
        timeout: TimeInterval = 5,
        requiresAuth: Bool = true
    ) async throws -> (Data, HTTPURLResponse) {
        var req = try buildRequest(
            method: method,
            path: path,
            body: body,
            requiresAuth: requiresAuth && (token?.isEmpty == false),
            timeout: timeout
        )
        if let contentType {
            req.setValue(contentType, forHTTPHeaderField: "Content-Type")
        }
        return try await transport.data(for: req)
    }

    // MARK: - Connection & Pairing (§1)

    public func checkHealth(hostURL: URL) async throws -> HealthStatus {
        let req = try buildRequest(base: hostURL, method: "GET", path: "/health", requiresAuth: false)
        let (data, http) = try await execute(req, suppressUnauthorizedHook: true)
        let json = try JSONValue.decode(data)
        let route = http.value(forHTTPHeaderField: "X-RokBot-Route")?.lowercased()
        if let route { lastRouteHeader = route }
        return HealthStatus(
            ok: json["ok"]?.bool ?? false,
            initialized: json["initialized"]?.bool ?? true,
            route: route
        )
    }

    public func login(hostURL: URL, request: PairRequest) async throws -> PairResponse {
        let body = try JSONEncoder().encode(request)
        let req = try buildRequest(base: hostURL, method: "POST", path: "/connect/login", body: body, requiresAuth: false)
        let data: Data
        do {
            (data, _) = try await execute(req, suppressUnauthorizedHook: true)
        } catch let err as RokBotError where err.statusCode == 404 {
            let fallbackReq = try buildRequest(base: hostURL, method: "POST", path: "/connect/pair", body: body, requiresAuth: false)
            (data, _) = try await execute(fallbackReq, suppressUnauthorizedHook: true)
        }
        return try JSONDecoder().decode(PairResponse.self, from: data)
    }

    public func pair(hostURL: URL, request: PairRequest) async throws -> PairResponse {
        try await login(hostURL: hostURL, request: request)
    }

    public func getConnectStatus() async throws -> ConnectStatus {
        let json = try await getJSON("/connect/status", timeout: 8, retryOnceOnTransportReset: true)
        var tailcatSummary: TailcatClientSummary?
        if let tc = json["tailcat"], case .object = tc {
            tailcatSummary = TailcatClientSummary(
                enabled: tc["enabled"]?.bool ?? false,
                link: tc["link"]?.text,
                state: tc["state"]?.text,
                external: tc["external"]?.bool
            )
        }
        return ConnectStatus(
            deviceId: json["deviceId"]?.string ?? "",
            deviceName: json["deviceName"]?.string ?? "",
            platform: json["platform"]?.string ?? "ios",
            connected: json["connected"]?.bool ?? true,
            needsModel: json["needsModel"]?.bool ?? false,
            brand: json["brand"]?.string ?? "RokBot",
            lastSeenAt: json["lastSeenAt"]?.double ?? 0,
            tailcat: tailcatSummary
        )
    }

    // MARK: - Gateway RPC: POST /api/<method> (§2)

    @discardableResult
    public func rpc(
        _ method: String,
        args: JSONValue = .object([:]),
        timeout: TimeInterval = 30,
        retryOnceOnTransportReset: Bool = false
    ) async throws -> JSONValue {
        let data = try args.encoded()
        let req = try buildRequest(method: "POST", path: "/api/\(method)", body: data, timeout: timeout)
        let (respData, _) = try await execute(req, retryOnceOnTransportReset: retryOnceOnTransportReset)
        return try JSONValue.decode(respData)
    }

    // MARK: - Helpers

    public func getJSON(
        _ path: String,
        includeAdmin: Bool = false,
        timeout: TimeInterval = 30,
        retryOnceOnTransportReset: Bool = false
    ) async throws -> JSONValue {
        let req = try buildRequest(method: "GET", path: path, includeAdmin: includeAdmin, timeout: timeout)
        let (data, _) = try await execute(req, retryOnceOnTransportReset: retryOnceOnTransportReset)
        return try JSONValue.decode(data)
    }

    public func sendJSON(_ method: String, path: String, body: JSONValue?, includeAdmin: Bool = false, timeout: TimeInterval = 30) async throws -> JSONValue {
        let data = try body.map { try $0.encoded() }
        let req = try buildRequest(method: method, path: path, body: data, includeAdmin: includeAdmin, timeout: timeout)
        let (resp, _) = try await execute(req)
        return try JSONValue.decode(resp)
    }

    func bodyEncoded(_ value: JSONValue) throws -> Data { try value.encoded() }

    func urlEscaped(_ s: String) -> String {
        s.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? s
    }

    func urlQueryValueEscaped(_ s: String) -> String {
        var allowed = CharacterSet.urlQueryAllowed
        allowed.remove(charactersIn: "&=+#?/%")
        return s.addingPercentEncoding(withAllowedCharacters: allowed) ?? s
    }

    func buildRequest(
        base: URL? = nil,
        method: String,
        path: String,
        body: Data? = nil,
        requiresAuth: Bool = true,
        includeAdmin: Bool = false,
        timeout: TimeInterval = 30
    ) throws -> URLRequest {
        guard let effectiveBase = base ?? baseURL else {
            throw RokBotError.invalidURL("Host URL not configured")
        }
        guard let url = URL(string: path, relativeTo: effectiveBase)?.absoluteURL else {
            throw RokBotError.invalidURL(path)
        }
        var req = URLRequest(url: url, timeoutInterval: timeout)
        req.httpMethod = method
        req.setValue("1", forHTTPHeaderField: "x-sand-slim-avatars")
        req.setValue("rokbot-ios/0.1", forHTTPHeaderField: "x-rokbot-client")
        if requiresAuth {
            guard let token, !token.isEmpty else {
                throw RokBotError.unauthorized("Missing bearer token")
            }
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        if includeAdmin, let adminPassword, !adminPassword.isEmpty {
            req.setValue(adminPassword, forHTTPHeaderField: "x-rokbot-admin-password")
        }
        if let body {
            req.httpBody = body
            req.setValue("application/json; charset=utf-8", forHTTPHeaderField: "Content-Type")
        }
        return req
    }

    func rewrittenRequest(_ request: URLRequest, from oldBase: URL, to newBase: URL) -> URLRequest? {
        guard let url = request.url else { return nil }
        let oldPrefix = oldBase.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let full = url.absoluteString
        guard full.hasPrefix(oldPrefix) else { return nil }
        let suffix = String(full.dropFirst(oldPrefix.count))
        let newPrefix = newBase.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard let nextURL = URL(string: newPrefix + suffix) else { return nil }
        var copy = request
        copy.url = nextURL
        return copy
    }

    func execute(
        _ request: URLRequest,
        suppressUnauthorizedHook: Bool = false,
        retryOnceOnTransportReset: Bool = false
    ) async throws -> (Data, HTTPURLResponse) {
        let activeTailcat = tailcatBaseURL
        let fallbackDirect = directBaseURL
        let data: Data
        let http: HTTPURLResponse
        do {
            (data, http) = try await transport.data(for: request)
        } catch is CancellationError {
            throw RokBotError.cancelled
        } catch {
            if let tc = activeTailcat,
               let direct = fallbackDirect,
               direct != tc,
               let fallbackReq = rewrittenRequest(request, from: tc, to: direct) {
                self.tailcatBaseURL = nil
                self.baseURL = direct
                let handler = self.onTailcatFallback
                Task { await handler?() }
                let method = (request.httpMethod ?? "GET").uppercased()
                let isIdempotent = method == "GET" || method == "HEAD"
                let isConnectRefused = (error as? URLError)?.code == .cannotConnectToHost
                if isIdempotent || isConnectRefused {
                    do {
                        let (fbData, fbHttp) = try await transport.data(for: fallbackReq)
                        return try handleHTTPResponse(data: fbData, http: fbHttp, suppressUnauthorizedHook: suppressUnauthorizedHook)
                    } catch is CancellationError {
                        throw RokBotError.cancelled
                    } catch let fbErr {
                        throw RokBotError.network(fbErr.localizedDescription)
                    }
                }
            }
            if retryOnceOnTransportReset {
                transport.resetConnections()
                do {
                    let (retryData, retryHttp) = try await transport.data(for: request)
                    return try handleHTTPResponse(data: retryData, http: retryHttp, suppressUnauthorizedHook: suppressUnauthorizedHook)
                } catch is CancellationError {
                    throw RokBotError.cancelled
                } catch let retryErr {
                    throw RokBotError.network(retryErr.localizedDescription)
                }
            }
            throw RokBotError.network(error.localizedDescription)
        }

        return try handleHTTPResponse(data: data, http: http, suppressUnauthorizedHook: suppressUnauthorizedHook)
    }

    func handleHTTPResponse(
        data: Data,
        http: HTTPURLResponse,
        suppressUnauthorizedHook: Bool
    ) throws -> (Data, HTTPURLResponse) {
        if let route = http.value(forHTTPHeaderField: "X-RokBot-Route")?.lowercased() {
            lastRouteHeader = route
        }

        guard (200...299).contains(http.statusCode) else {
            let err = RokBotError.fromResponse(status: http.statusCode, data: data)
            if err.isUnauthorized && !suppressUnauthorizedHook {
                Task { await onUnauthorized?() }
            }
            throw err
        }
        return (data, http)
    }
}
