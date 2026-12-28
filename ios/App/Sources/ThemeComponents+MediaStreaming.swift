import AVFoundation
import ImageIO
import RokBotCore
import SwiftUI
import UIKit
import UniformTypeIdentifiers

// MARK: - Shared Attachment Stream Helpers, Progressive Image Loader & Cached Range Video Loader

func resolveAttachmentStreamRequest(
    att: AttachmentRef,
    agentId: String,
    http: RokBotHTTPClient,
    download: Bool = false,
    maxWidth: Int? = nil
) async -> (url: URL, headers: [String: String])? {
    guard let path = att.path, !path.isEmpty else { return nil }
    let token = await http.currentToken()
    var headers: [String: String] = [:]
    if let token, !token.isEmpty {
        headers["Authorization"] = "Bearer \(token)"
    }
    if path.hasPrefix("http://") || path.hasPrefix("https://"), let direct = URL(string: path) {
        return (direct, headers)
    }
    let kind = TranscriptNormaliser.inferAttachmentKind(mime: att.mimeType, filename: att.name)
    if !download && kind == "audio",
       let ticketed = try? await http.issueAudioStreamTicket(path: path, agentId: agentId) {
        return (ticketed.url, [:])
    }
    let streamSupported = await http.supportsAttachmentStream(agentId: agentId, path: path)
    if !streamSupported {
        // For video playback, let StreamingMediaResourceLoader stream via readAttachmentChunk RPC
        // instead of blocking on a full download.
        if !download && kind == "video" {
            return nil
        }
        if let localFile = try? await http.downloadAttachmentToTempFile(
            agentId: agentId,
            path: path,
            filenameHint: att.name
        ) {
            return (localFile, [:])
        }
        return nil
    }
    guard let url = await http.attachmentStreamURL(
        agentId: agentId,
        path: path,
        download: download,
        maxWidth: maxWidth
    ) else { return nil }
    return (url, headers)
}

func makeStreamingAVPlayer(url: URL, headers: [String: String]) -> AVPlayer {
    let options: [String: Any] = headers.isEmpty ? [:] : ["AVURLAssetHTTPHeaderFieldsKey": headers]
    let asset = AVURLAsset(url: url, options: options)
    return AVPlayer(playerItem: AVPlayerItem(asset: asset))
}

enum ProgressiveImageLoader {
    nonisolated static func load(
        url: URL,
        headers: [String: String],
        maxPixelSize: CGFloat,
        onProgressiveUpdate: (@MainActor (UIImage) -> Void)? = nil
    ) async -> (image: UIImage, rawData: Data)? {
        var req = URLRequest(url: url, timeoutInterval: 25)
        headers.forEach { req.setValue($1, forHTTPHeaderField: $0) }
        guard let (data, response) = try? await URLSession.shared.data(for: req) else {
            return nil
        }
        if let httpResp = response as? HTTPURLResponse, !(200...299).contains(httpResp.statusCode) {
            return nil
        }
        guard !data.isEmpty, !Task.isCancelled else { return nil }
        let image = await Task.detached(priority: .utility) { () -> UIImage? in
            let sourceOpts: [CFString: Any] = [kCGImageSourceShouldCache: false]
            let thumbOpts: [CFString: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceShouldCacheImmediately: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: maxPixelSize,
            ]
            if let source = CGImageSourceCreateWithData(data as CFData, sourceOpts as CFDictionary),
               let cg = CGImageSourceCreateThumbnailAtIndex(source, 0, thumbOpts as CFDictionary) {
                return UIImage(cgImage: cg)
            }
            return UIImage(data: data)
        }.value
        guard let image, !Task.isCancelled else { return nil }
        return (image, data)
    }
}

private nonisolated(unsafe) var associatedResourceLoaderKey: UInt8 = 0

final class StreamingMediaResourceLoader: NSObject, AVAssetResourceLoaderDelegate, @unchecked Sendable {
    let queue = DispatchQueue(label: "dev.rokbot.media.loader")

    private let cacheKey: String
    private let fileExtension: String
    private let httpURL: URL?
    private let httpHeaders: [String: String]
    private let agentId: String
    private let rawPath: String
    private let http: RokBotHTTPClient
    private let taskLock = NSLock()
    private var activeTasks: [ObjectIdentifier: Task<Void, Never>] = [:]
    private var resolvedChunkPath: String?
    private var forceChunkFallback = false

    init(
        cacheKey: String,
        fileExtension: String,
        httpURL: URL?,
        httpHeaders: [String: String],
        agentId: String,
        rawPath: String,
        http: RokBotHTTPClient
    ) {
        self.cacheKey = cacheKey
        self.fileExtension = fileExtension
        self.httpURL = httpURL
        self.httpHeaders = httpHeaders
        self.agentId = agentId
        self.rawPath = rawPath
        self.http = http
    }

    private func storeTask(_ task: Task<Void, Never>, for reqId: ObjectIdentifier) {
        taskLock.withLock { activeTasks[reqId] = task }
    }

    private func removeTask(for reqId: ObjectIdentifier) -> Task<Void, Never>? {
        taskLock.withLock { activeTasks.removeValue(forKey: reqId) }
    }

    private func setResolvedChunkPath(_ path: String) {
        taskLock.withLock { resolvedChunkPath = path }
    }

    private func getResolvedChunkPath() -> String {
        taskLock.withLock { resolvedChunkPath ?? rawPath }
    }

    private func getResolvedChunkPathOrNil() -> String? {
        taskLock.withLock { resolvedChunkPath }
    }

    private func shouldUseChunkFallback() -> Bool {
        taskLock.withLock { forceChunkFallback }
    }

    private func markChunkFallback() {
        taskLock.withLock { forceChunkFallback = true }
    }

    func resourceLoader(
        _ resourceLoader: AVAssetResourceLoader,
        shouldWaitForLoadingOfRequestedResource loadingRequest: AVAssetResourceLoadingRequest
    ) -> Bool {
        let reqId = ObjectIdentifier(loadingRequest)
        let task = Task.detached(priority: .userInitiated) { [weak self] in
            guard let self else {
                loadingRequest.finishLoading(with: URLError(.cancelled))
                return
            }
            defer {
                _ = self.removeTask(for: reqId)
            }
            await self.handle(loadingRequest: loadingRequest)
        }
        storeTask(task, for: reqId)
        return true
    }

    func resourceLoader(
        _ resourceLoader: AVAssetResourceLoader,
        didCancel loadingRequest: AVAssetResourceLoadingRequest
    ) {
        let reqId = ObjectIdentifier(loadingRequest)
        removeTask(for: reqId)?.cancel()
    }

    private func handle(loadingRequest: AVAssetResourceLoadingRequest) async {
        do {
            let meta = try await ensureMetadata()
            if Task.isCancelled || loadingRequest.isCancelled { return }
            if let info = loadingRequest.contentInformationRequest {
                let uti = UTType(mimeType: meta.contentType)?.identifier
                    ?? UTType(filenameExtension: fileExtension)?.identifier
                    ?? UTType.movie.identifier
                info.contentType = uti
                info.contentLength = meta.totalSize
                info.isByteRangeAccessSupported = true
            }
            guard let dataReq = loadingRequest.dataRequest else {
                loadingRequest.finishLoading()
                return
            }
            let reqStart = dataReq.requestsAllDataToEndOfResource
                ? dataReq.currentOffset
                : dataReq.requestedOffset
            let reqEnd: Int64
            if dataReq.requestsAllDataToEndOfResource {
                reqEnd = meta.totalSize - 1
            } else {
                reqEnd = min(meta.totalSize - 1, reqStart + Int64(dataReq.requestedLength) - 1)
            }
            if reqStart > reqEnd {
                loadingRequest.finishLoading()
                return
            }
            var cursor = max(reqStart, dataReq.currentOffset)
            let chunkSize: Int64 = 256 * 1024
            while cursor <= reqEnd {
                if Task.isCancelled || loadingRequest.isCancelled { return }
                let want = Int(min(chunkSize, reqEnd - cursor + 1))
                if let cached = MediaDiskCache.shared.readVideoRange(
                    forKey: cacheKey,
                    offset: cursor,
                    length: want,
                    fileExtension: fileExtension
                ) {
                    dataReq.respond(with: cached)
                    cursor += Int64(cached.count)
                    continue
                }
                let fetched = try await fetchRange(offset: cursor, length: want, meta: meta)
                if Task.isCancelled || loadingRequest.isCancelled { return }
                if fetched.isEmpty { break }
                MediaDiskCache.shared.writeVideoRange(
                    fetched,
                    forKey: cacheKey,
                    offset: cursor,
                    totalSize: meta.totalSize,
                    contentType: meta.contentType,
                    fileExtension: fileExtension
                )
                dataReq.respond(with: fetched)
                cursor += Int64(fetched.count)
            }
            if !loadingRequest.isCancelled {
                loadingRequest.finishLoading()
            }
        } catch {
            if !loadingRequest.isCancelled {
                loadingRequest.finishLoading(with: error)
            }
        }
    }

    private func ensureMetadata() async throws -> VideoCacheMeta {
        if let existing = MediaDiskCache.shared.videoMeta(forKey: cacheKey), existing.totalSize > 0 {
            return existing
        }
        if let url = httpURL, !shouldUseChunkFallback() {
            do {
                var req = URLRequest(url: url, timeoutInterval: 15)
                httpHeaders.forEach { req.setValue($1, forHTTPHeaderField: $0) }
                req.setValue("bytes=0-65535", forHTTPHeaderField: "Range")
                let (data, resp) = try await URLSession.shared.data(for: req)
                if let httpResp = resp as? HTTPURLResponse {
                    if httpResp.statusCode == 404 || httpResp.statusCode == 405 || httpResp.statusCode == 501 {
                        markChunkFallback()
                    } else if (200...299).contains(httpResp.statusCode) {
                        let mime = (httpResp.value(forHTTPHeaderField: "Content-Type") ?? "video/mp4")
                            .split(separator: ";").first.map(String.init) ?? "video/mp4"
                        var totalSize: Int64 = Int64(data.count)
                        if let cr = httpResp.value(forHTTPHeaderField: "Content-Range"),
                           let slash = cr.lastIndex(of: "/"),
                           let parsed = Int64(cr[cr.index(after: slash)...].trimmingCharacters(in: .whitespaces)) {
                            totalSize = parsed
                        } else if httpResp.statusCode == 200 {
                            totalSize = Int64(data.count)
                        } else if httpResp.expectedContentLength > 0 {
                            totalSize = httpResp.expectedContentLength
                        }
                        if !data.isEmpty && totalSize > 0 {
                            MediaDiskCache.shared.writeVideoRange(
                                data,
                                forKey: cacheKey,
                                offset: 0,
                                totalSize: totalSize,
                                contentType: mime,
                                fileExtension: fileExtension
                            )
                        }
                        return VideoCacheMeta(
                            totalSize: totalSize,
                            contentType: mime,
                            ranges: data.isEmpty ? [] : [[0, min(totalSize - 1, Int64(data.count - 1))]],
                            complete: Int64(data.count) >= totalSize && totalSize > 0,
                            savedAtMs: Int64(Date().timeIntervalSince1970 * 1000)
                        )
                    } else {
                        markChunkFallback()
                    }
                } else {
                    markChunkFallback()
                }
            } catch {
                if Task.isCancelled { throw error }
                markChunkFallback()
            }
        }
        // Legacy Host chunk RPC probe
        let candidates = buildChunkCandidates(rawPath)
        var lastError: Error = URLError(.fileDoesNotExist)
        for candidate in candidates {
            do {
                let res = try await http.readAttachmentChunk(
                    agentId: agentId,
                    path: candidate,
                    offset: 0,
                    length: 65536
                )
                setResolvedChunkPath(candidate)
                let total = Int64(max(res.totalSize, res.data.count))
                let mime = res.mime.isEmpty || res.mime == "application/octet-stream"
                    ? inferVideoMime(fileExtension)
                    : res.mime
                if !res.data.isEmpty && total > 0 {
                    MediaDiskCache.shared.writeVideoRange(
                        res.data,
                        forKey: cacheKey,
                        offset: 0,
                        totalSize: total,
                        contentType: mime,
                        fileExtension: fileExtension
                    )
                }
                return VideoCacheMeta(
                    totalSize: total,
                    contentType: mime,
                    ranges: res.data.isEmpty ? [] : [[0, min(total - 1, Int64(res.data.count - 1))]],
                    complete: Int64(res.data.count) >= total && total > 0,
                    savedAtMs: Int64(Date().timeIntervalSince1970 * 1000)
                )
            } catch {
                lastError = error
            }
        }
        throw lastError
    }

    private func fetchRange(offset: Int64, length: Int, meta: VideoCacheMeta) async throws -> Data {
        let end = min(meta.totalSize - 1, offset + Int64(length) - 1)
        if let url = httpURL, !shouldUseChunkFallback() {
            var req = URLRequest(url: url, timeoutInterval: 25)
            httpHeaders.forEach { req.setValue($1, forHTTPHeaderField: $0) }
            req.setValue("bytes=\(offset)-\(end)", forHTTPHeaderField: "Range")
            let (data, resp) = try await URLSession.shared.data(for: req)
            if let httpResp = resp as? HTTPURLResponse {
                if httpResp.statusCode == 404 || httpResp.statusCode == 405 || httpResp.statusCode == 501 {
                    markChunkFallback()
                } else if httpResp.statusCode == 200 {
                    if !data.isEmpty {
                        MediaDiskCache.shared.writeVideoRange(
                            data,
                            forKey: cacheKey,
                            offset: 0,
                            totalSize: Int64(data.count),
                            contentType: meta.contentType,
                            fileExtension: fileExtension
                        )
                    }
                    let startIdx = Int(offset)
                    guard startIdx >= 0, startIdx < data.count else { return Data() }
                    let endExclusive = min(data.count, Int(end) + 1)
                    guard endExclusive > startIdx else { return Data() }
                    return Data(data[startIdx..<endExclusive])
                } else if (201...299).contains(httpResp.statusCode) {
                    return data
                } else {
                    throw URLError(.badServerResponse)
                }
            } else {
                throw URLError(.badServerResponse)
            }
        }
        if let resolved = getResolvedChunkPathOrNil() {
            let res = try await http.readAttachmentChunk(
                agentId: agentId,
                path: resolved,
                offset: Int(offset),
                length: Int(end - offset + 1)
            )
            return res.data
        }
        let candidates = buildChunkCandidates(rawPath)
        var lastError: Error = URLError(.fileDoesNotExist)
        for candidate in candidates {
            do {
                let res = try await http.readAttachmentChunk(
                    agentId: agentId,
                    path: candidate,
                    offset: Int(offset),
                    length: Int(end - offset + 1)
                )
                setResolvedChunkPath(candidate)
                return res.data
            } catch {
                lastError = error
            }
        }
        throw lastError
    }

    private func buildChunkCandidates(_ raw: String) -> [String] {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return [] }
        let stripped: String
        if trimmed.lowercased().hasPrefix("file://") {
            stripped = String(trimmed.dropFirst("file://".count))
        } else {
            stripped = trimmed
        }
        var out: [String] = []
        for c in [trimmed, stripped, "file://\(stripped)"] where !c.isEmpty && !out.contains(c) {
            out.append(c)
        }
        return out
    }

    private func inferVideoMime(_ ext: String) -> String {
        switch ext.lowercased() {
        case "mov": return "video/quicktime"
        case "webm": return "video/webm"
        case "mkv": return "video/x-matroska"
        case "avi": return "video/x-msvideo"
        default: return "video/mp4"
        }
    }
}

func makeCachedStreamingAVAsset(
    att: AttachmentRef,
    agentId: String,
    http: RokBotHTTPClient,
    streamSpec: (url: URL, headers: [String: String])?
) async -> AVURLAsset? {
    if let spec = streamSpec, spec.url.isFileURL {
        return AVURLAsset(url: spec.url)
    }
    guard let rawPath = att.path, !rawPath.isEmpty else {
        if let spec = streamSpec {
            let options: [String: Any] = spec.headers.isEmpty ? [:] : ["AVURLAssetHTTPHeaderFieldsKey": spec.headers]
            return AVURLAsset(url: spec.url, options: options)
        }
        return nil
    }
    let hostKey = await http.currentHostCacheKey()
    let cacheKey = MediaDiskCache.stableKey(hostKey: hostKey, agentId: agentId, path: rawPath, variant: "video")
    let rawExt = (att.name as NSString).pathExtension.lowercased()
    let ext = ["mp4", "m4v", "mov", "webm", "mkv", "avi"].contains(rawExt) ? rawExt : "mp4"
    if let completedURL = MediaDiskCache.shared.completedVideoFileURL(forKey: cacheKey, fileExtension: ext) {
        return AVURLAsset(url: completedURL)
    }
    guard let customURL = URL(string: "rokbot-stream://media/\(cacheKey).\(ext)") else {
        if let spec = streamSpec {
            let options: [String: Any] = spec.headers.isEmpty ? [:] : ["AVURLAssetHTTPHeaderFieldsKey": spec.headers]
            return AVURLAsset(url: spec.url, options: options)
        }
        return nil
    }
    let asset = AVURLAsset(url: customURL)
    let loader = StreamingMediaResourceLoader(
        cacheKey: cacheKey,
        fileExtension: ext,
        httpURL: streamSpec?.url,
        httpHeaders: streamSpec?.headers ?? [:],
        agentId: agentId,
        rawPath: rawPath,
        http: http
    )
    asset.resourceLoader.setDelegate(loader, queue: loader.queue)
    objc_setAssociatedObject(asset, &associatedResourceLoaderKey, loader, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
    return asset
}

func makeCachedStreamingAVPlayer(
    att: AttachmentRef,
    agentId: String,
    http: RokBotHTTPClient,
    streamSpec: (url: URL, headers: [String: String])?
) async -> AVPlayer? {
    guard let asset = await makeCachedStreamingAVAsset(
        att: att,
        agentId: agentId,
        http: http,
        streamSpec: streamSpec
    ) else { return nil }
    let player = AVPlayer(playerItem: AVPlayerItem(asset: asset))
    player.automaticallyWaitsToMinimizeStalling = true
    return player
}
