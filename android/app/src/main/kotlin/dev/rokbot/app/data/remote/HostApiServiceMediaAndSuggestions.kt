package dev.rokbot.app.data.remote

import android.content.Context
import android.util.Base64
import dev.rokbot.app.BuildConfig
import dev.rokbot.app.RokBotApp
import dev.rokbot.app.data.model.*
import dev.rokbot.nativeapp.HostApiClient
import dev.rokbot.nativeapp.Storage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.*
import okhttp3.Call
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.URI
import java.net.URLEncoder
import java.nio.charset.Charset
import java.nio.charset.StandardCharsets
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

internal suspend fun HostApiService.uploadAttachmentChunkedImpl(
        agentId: String,
        filename: String,
        totalSize: Long,
        streamProvider: () -> InputStream,
        uploadId: String = UUID.randomUUID().toString(),
        onProgress: (Float) -> Unit
    ): String = withContext(Dispatchers.IO) {
        val sanitizedName = sanitizeUploadFilename(filename)
        val chunkSize = 512 * 1024
        val buf = ByteArray(chunkSize)
        var offset = 0L
        var committedPath: String? = null
        streamProvider().use { input ->
            while (true) {
                var readTotal = 0
                while (readTotal < chunkSize) {
                    val r = input.read(buf, readTotal, chunkSize - readTotal)
                    if (r < 0) break
                    readTotal += r
                }
                if (readTotal <= 0 && offset > 0L) break
                val slice = if (readTotal == buf.size) buf else buf.copyOf(readTotal)
                val b64 = Base64.encodeToString(slice, Base64.NO_WRAP)
                val resp = rpc<UploadChunkResponse>(
                    "uploadAttachmentChunk",
                    buildJsonObject {
                        put("agentId", agentId)
                        put("uploadId", uploadId)
                        put("filename", sanitizedName)
                        put("offset", offset)
                        put("totalSize", totalSize)
                        put("bytesBase64", b64)
                    }
                )
                offset += readTotal
                if (totalSize > 0L) {
                    onProgress((offset.toFloat() / totalSize.toFloat()).coerceIn(0f, 1f))
                }
                if (!resp.committedPath.isNullOrBlank()) {
                    committedPath = resp.committedPath
                    break
                }
                if (readTotal == 0) break
            }
        }
        committedPath ?: throw HostHttpException(500, "Upload completed without committedPath")
    }

internal suspend fun HostApiService.readAttachmentImageImpl(path: String): String {
        val resp: ReadAttachmentImageResponse = rpc(
            "readAttachmentImage",
            buildJsonObject { put("path", path) }
        )
        return resp.dataUrl
    }

internal suspend fun HostApiService.readConnectAttachmentImpl(fileUrl: String): String {
        val raw = requestRaw(
            method = "POST",
            path = "/connect/attachment",
            jsonBody = buildJsonObject { put("url", fileUrl) }.toString(),
            timeoutSeconds = 45L
        )
        val obj = json.parseToJsonElement(raw).jsonObject
        return obj["dataUrl"]?.jsonPrimitive?.contentOrNull.orEmpty()
    }

internal suspend fun HostApiService.readAttachmentTextImpl(agentId: String, path: String, maxBytes: Int = 65536): ReadAttachmentTextResponse {
        return rpc("readAttachmentText", buildJsonObject {
            put("agentId", agentId)
            put("path", path)
            put("maxBytes", maxBytes)
        })
    }

internal fun HostApiService.currentHostStorageKeyImpl(): String {
        val raw = Storage.getGatewayUrl(context)?.trim()?.trimEnd('/').orEmpty()
        return raw.ifEmpty {
            gatewayUrlProvider?.invoke()?.trim()?.trimEnd('/').orEmpty().ifEmpty { "default" }
        }
    }

internal suspend fun HostApiService.readAttachmentChunkImpl(
        agentId: String,
        path: String,
        offset: Long,
        length: Int = 512 * 1024
    ): ReadAttachmentChunkResponse {
        return rpc(
            "readAttachmentChunk",
            buildJsonObject {
                put("agentId", agentId)
                put("path", path)
                put("offset", offset)
                put("length", length)
            }
        )
    }

internal fun HostApiService.attachmentStreamUrlImpl(
        gatewayUrl: String,
        agentId: String,
        path: String,
        download: Boolean = false,
        maxWidth: Int? = null
    ): String {
        val base = gatewayUrl.trimEnd('/')
        val qAgent = URLEncoder.encode(agentId, "UTF-8")
        val qPath = URLEncoder.encode(path, "UTF-8")
        val suffix = buildString {
            if (download) append("&download=1")
            if (!download && maxWidth != null && maxWidth >= 128) append("&w=$maxWidth")
        }
        return "$base/local/attachments/stream?agentId=$qAgent&path=$qPath$suffix"
    }

    private val attachmentStreamSupportByBase = ConcurrentHashMap<String, Boolean>()

internal fun HostApiService.markAttachmentStreamUnsupportedImpl(baseUrl: String?) {
        val clean = baseUrl?.trimEnd('/')?.takeIf { it.isNotBlank() } ?: return
        attachmentStreamSupportByBase[clean] = false
    }

internal suspend fun HostApiService.isAttachmentStreamSupported(
        base: String,
        token: String,
        agentId: String,
        path: String
    ): Boolean = withContext(Dispatchers.IO) {
        val cleanBase = base.trimEnd('/')
        attachmentStreamSupportByBase[cleanBase]?.let { return@withContext it }
        runCatching {
            val req = Request.Builder()
                .url(attachmentStreamUrl(cleanBase, agentId, path))
                .header("Authorization", "Bearer $token")
                .header("Range", "bytes=0-0")
                .get()
                .build()
            okHttpClient.newCall(req).execute().use { resp ->
                when (resp.code) {
                    404, 405, 501 -> {
                        attachmentStreamSupportByBase[cleanBase] = false
                        false
                    }
                    in 200..299 -> {
                        attachmentStreamSupportByBase[cleanBase] = true
                        true
                    }
                    else -> false
                }
            }
        }.getOrDefault(false)
    }

internal suspend fun HostApiService.attachmentStreamSpecImpl(
        agentId: String,
        path: String,
        download: Boolean = false,
        maxWidth: Int? = null
    ): StreamRequestSpec? = withContext(Dispatchers.IO) {
        val trimmed = path.trim()
        if (trimmed.isEmpty()) return@withContext null
        val token = tokenProvider?.invoke() ?: Storage.getToken(context)
        val base = resolveGatewayUrl()?.trimEnd('/')
        if (trimmed.startsWith("http://", ignoreCase = true) || trimmed.startsWith("https://", ignoreCase = true)) {
            val headers = if (!token.isNullOrBlank() && base != null && trimmed.startsWith(base, ignoreCase = true)) {
                mapOf("Authorization" to "Bearer $token")
            } else {
                emptyMap()
            }
            return@withContext StreamRequestSpec(trimmed, headers)
        }
        if (base.isNullOrBlank() || token.isNullOrBlank()) return@withContext null
        if (!isAttachmentStreamSupported(base, token, agentId, trimmed)) {
            return@withContext null
        }
        StreamRequestSpec(
            url = attachmentStreamUrl(base, agentId, trimmed, download, maxWidth),
            headers = mapOf("Authorization" to "Bearer $token")
        )
    }

    /**
     * Streams an attachment via Legacy Host `readAttachmentChunk` RPC directly into `destFile`
     * without buffering the entire file in RAM. Tries raw, stripped, and `file://` path variants.
     */

internal suspend fun HostApiService.downloadAttachmentChunksToFileImpl(
        agentId: String,
        path: String,
        destFile: File,
        onProgress: ((downloadedBytes: Long, totalBytes: Long) -> Unit)? = null
    ): String? = withContext(Dispatchers.IO) {
        val trimmed = path.trim()
        if (trimmed.isEmpty()) return@withContext null
        val stripped = if (trimmed.startsWith("file://", ignoreCase = true)) {
            trimmed.removePrefix("file://").removePrefix("FILE://")
        } else {
            trimmed
        }
        val candidates = listOf(trimmed, stripped, "file://$stripped").distinct().filter { it.isNotBlank() }
        destFile.parentFile?.mkdirs()
        val tmp = File(destFile.parentFile, "${destFile.name}.part")
        for (candidate in candidates) {
            val ok = runCatching<String?> {
                var offset = 0L
                var expectedTotal = -1L
                var mime = "application/octet-stream"
                FileOutputStream(tmp).use { output ->
                    while (true) {
                        val res: ReadAttachmentChunkResponse = rpc(
                            "readAttachmentChunk",
                            buildJsonObject {
                                put("agentId", agentId)
                                put("path", candidate)
                                put("offset", offset)
                                put("length", 512 * 1024)
                            }
                        )
                        mime = res.mime
                        if (res.totalSize >= 0L) expectedTotal = res.totalSize
                        val decoded = Base64.decode(res.bytesBase64, Base64.DEFAULT)
                        if (decoded.isEmpty()) break
                        output.write(decoded)
                        offset += decoded.size
                        onProgress?.invoke(offset, res.totalSize)
                        if (offset >= res.totalSize) break
                    }
                    output.flush()
                }
                if (tmp.length() <= 0L && expectedTotal != 0L) {
                    tmp.delete()
                    return@runCatching null
                }
                if (destFile.exists()) destFile.delete()
                val moved = tmp.renameTo(destFile) || run {
                    tmp.copyTo(destFile, overwrite = true)
                    tmp.delete()
                    true
                }
                if (moved) mime else null
            }.getOrNull()
            if (ok != null) return@withContext ok
            runCatching { tmp.delete() }
        }
        null
    }

internal suspend fun HostApiService.downloadStreamToFileImpl(spec: StreamRequestSpec, destFile: File): Boolean = withContext(Dispatchers.IO) {
        runCatching {
            val reqBuilder = Request.Builder().url(spec.url).get()
            spec.headers.forEach { (k, v) -> reqBuilder.header(k, v) }
            okHttpClient.newCall(reqBuilder.build()).execute().use { resp ->
                if (!resp.isSuccessful) return@runCatching false
                val body = resp.body ?: return@runCatching false
                destFile.parentFile?.mkdirs()
                val tmp = File(destFile.parentFile, "${destFile.name}.part")
                body.byteStream().use { input ->
                    FileOutputStream(tmp).use { output ->
                        input.copyTo(output, bufferSize = 32 * 1024)
                    }
                }
                if (destFile.exists()) destFile.delete()
                tmp.renameTo(destFile) || run {
                    tmp.copyTo(destFile, overwrite = true)
                    tmp.delete()
                    true
                }
            }
        }.getOrDefault(false)
    }

internal suspend fun HostApiService.readAttachmentBytesImpl(agentId: String, path: String): Pair<ByteArray, String> = withContext(Dispatchers.IO) {
        val trimmed = path.trim()
        val stripped = if (trimmed.startsWith("file://", ignoreCase = true)) {
            trimmed.removePrefix("file://").removePrefix("FILE://")
        } else {
            trimmed
        }
        val candidates = listOf(trimmed, stripped, "file://$stripped").distinct().filter { it.isNotBlank() }
        var lastError: Throwable? = null
        for (candidate in candidates) {
            try {
                var offset = 0L
                val chunks = mutableListOf<ByteArray>()
                var mime = "application/octet-stream"
                while (true) {
                    val res: ReadAttachmentChunkResponse = rpc(
                        "readAttachmentChunk",
                        buildJsonObject {
                            put("agentId", agentId)
                            put("path", candidate)
                            put("offset", offset)
                            put("length", 512 * 1024)
                        }
                    )
                    mime = res.mime
                    val decoded = Base64.decode(res.bytesBase64, Base64.DEFAULT)
                    if (decoded.isEmpty()) break
                    chunks.add(decoded)
                    offset += decoded.size
                    if (offset >= res.totalSize) break
                }
                val out = ByteArray(chunks.sumOf { it.size })
                var pos = 0
                for (c in chunks) {
                    System.arraycopy(c, 0, out, pos, c.size)
                    pos += c.size
                }
                return@withContext out to mime
            } catch (e: Throwable) {
                lastError = e
            }
        }
        throw lastError ?: IllegalStateException("Unable to read attachment: $path")
    }

internal suspend fun HostApiService.listDeletableMessagesImpl(agentId: String, limit: Int = 200): List<DeletableMessage> {
        val res = postJson<DeleteMessagesListResponse>(
            "/local/messages/list",
            buildJsonObject {
                put("agentId", agentId)
                put("limit", limit.coerceIn(1, 500))
            }
        )
        return res.messages
    }

internal suspend fun HostApiService.deleteMessagesImpl(agentId: String, ids: List<String>): DeleteMessagesResponse {
        return postJson(
            "/local/messages/delete",
            buildJsonObject {
                put("agentId", agentId)
                putJsonArray("ids") { ids.forEach { add(it) } }
            }
        )
    }

internal suspend fun HostApiService.fetchSuggestionsImpl(
        agentId: String,
        lastEntryId: String? = null,
        locale: String? = null,
        prefetch: Boolean = false,
        quotes: List<Pair<String, String>> = emptyList()
    ): SuggestionsResponse {
        return postJson(
            "/local/suggestions",
            buildJsonObject {
                put("agentId", agentId)
                if (!lastEntryId.isNullOrBlank()) put("lastEntryId", lastEntryId)
                if (!locale.isNullOrBlank()) put("locale", locale)
                if (prefetch) put("prefetch", true)
                if (quotes.isNotEmpty()) {
                    putJsonArray("quotes") {
                        quotes.forEach { (id, text) ->
                            addJsonObject {
                                put("id", id)
                                put("text", text)
                            }
                        }
                    }
                }
            }
        )
    }

internal suspend fun HostApiService.getSuggestionSettingsImpl(): SuggestionSettings = getJson("/local/suggestions/settings")

internal suspend fun HostApiService.updateSuggestionSettingsImpl(
        enabled: Boolean? = null,
        aiEnabled: Boolean? = null,
        completionEnabled: Boolean? = null,
        learningEnabled: Boolean? = null,
        localCompletionEnabled: Boolean? = null
    ): SuggestionSettings {
        return putJson("/local/suggestions/settings", buildJsonObject {
            if (enabled != null) put("enabled", enabled)
            if (aiEnabled != null) put("aiEnabled", aiEnabled)
            if (completionEnabled != null) put("completionEnabled", completionEnabled)
            if (learningEnabled != null) put("learningEnabled", learningEnabled)
            if (localCompletionEnabled != null) put("localCompletionEnabled", localCompletionEnabled)
        })
    }

internal suspend fun HostApiService.addQuickPhraseImpl(text: String): QuickPhrasesResponse {
        return postJson("/local/suggestions/phrases", buildJsonObject { put("text", text) })
    }

internal suspend fun HostApiService.updateQuickPhraseImpl(id: String, text: String): QuickPhrasesResponse {
        return putJson("/local/suggestions/phrases/${encodeSegment(id)}", buildJsonObject { put("text", text) })
    }

internal suspend fun HostApiService.deleteQuickPhraseImpl(id: String): QuickPhrasesResponse {
        val raw = requestRaw("DELETE", "/local/suggestions/phrases/${encodeSegment(id)}", null, 20L)
        return runCatching { json.decodeFromString<QuickPhrasesResponse>(raw) }.getOrDefault(QuickPhrasesResponse())
    }

internal suspend fun HostApiService.reorderQuickPhrasesImpl(ids: List<String>): QuickPhrasesResponse {
        return putJson("/local/suggestions/phrases/reorder", buildJsonObject {
            putJsonArray("ids") { ids.forEach { add(it) } }
        })
    }

internal suspend fun HostApiService.clearSuggestionHabitsImpl() {
        requestRaw("DELETE", "/local/suggestions/habits", null, 20L)
    }

internal suspend fun HostApiService.postSuggestionFeedbackImpl(agentId: String, action: String, text: String, shown: List<String>) {
        runCatching {
            postJsonRaw(
                "/local/suggestions/feedback",
                buildJsonObject {
                    put("agentId", agentId)
                    put("action", action)
                    put("text", text)
                    putJsonArray("shown") { shown.forEach { add(it) } }
                }
            )
        }
    }

internal suspend fun HostApiService.fetchInlineCompletionImpl(agentId: String, text: String, locale: String? = null): InlineCompletionResponse =
        withContext(Dispatchers.IO) {
            val base = resolveGatewayUrl()?.trimEnd('/') ?: throw HostHttpException(0, "Not paired")
            val token = tokenProvider?.invoke() ?: Storage.getToken(context) ?: throw HostHttpException(401, "Missing token")
            val payload = buildJsonObject {
                put("agentId", agentId)
                put("text", text)
                if (!locale.isNullOrBlank()) put("locale", locale)
            }.toString()
            val req = Request.Builder()
                .url("$base/local/suggestions/complete")
                .header("Authorization", "Bearer $token")
                .post(payload.toRequestBody(jsonMediaType))
                .build()
            val call = okHttpClient.newCall(req)
            synchronized(completionCallLock) {
                activeCompletionCall?.cancel()
                activeCompletionCall = call
            }
            try {
                call.execute().use { resp ->
                    val bodyStr = resp.body?.string().orEmpty()
                    if (!resp.isSuccessful) throw HostHttpException(resp.code, parseErrorMessage(resp.code, bodyStr))
                    json.decodeFromString<InlineCompletionResponse>(bodyStr)
                }
            } finally {
                synchronized(completionCallLock) {
                    if (activeCompletionCall === call) activeCompletionCall = null
                }
            }
        }

internal fun HostApiService.cancelInlineCompletionImpl() {
        synchronized(completionCallLock) {
            activeCompletionCall?.cancel()
            activeCompletionCall = null
        }
    }

internal suspend fun HostApiService.getNotificationsImpl(): List<NotificationItem> = getJson("/notifications")

    /** DELETE /notifications — clears the whole notification history for the current user. */

internal suspend fun HostApiService.deleteNotificationsImpl(): Int {
        val raw = requestRaw("DELETE", "/notifications", null, 20L)
        return runCatching { json.parseToJsonElement(raw).jsonObject["cleared"]?.intVal }.getOrNull() ?: 0
    }

    /** POST /notifications/read-all — acknowledges every notification as read. */

internal suspend fun HostApiService.markNotificationsReadAllImpl() {
        postJsonRaw("/notifications/read-all", JsonObject(emptyMap()))
    }

    /** POST /local/device/push/test — asks the Host to deliver a test notification to this device. */

internal suspend fun HostApiService.sendTestPushImpl(agentId: String? = null) {
        postJsonRaw("/local/device/push/test", buildJsonObject {
            if (!agentId.isNullOrBlank()) put("agentId", agentId)
            put("bypassForeground", true)
        })
    }

internal suspend fun HostApiService.getNotificationSettingsImpl(): NotificationSettingsResponse = getJson("/local/notification-settings")

internal suspend fun HostApiService.updateNotificationSettingsImpl(
        frequency: String? = null,
        sound: String? = null,
        playSound: Boolean? = null
    ): NotificationSettingsResponse {
        return putJson("/local/notification-settings", buildJsonObject {
            if (!frequency.isNullOrBlank()) put("frequency", frequency)
            if (!sound.isNullOrBlank()) put("sound", sound)
            if (playSound != null) put("playSound", playSound)
        })
    }

internal suspend fun HostApiService.revokeDeviceImpl() {
        postJsonRaw("/local/device/revoke", JsonObject(emptyMap()))
    }

internal suspend fun HostApiService.listMyDevicesImpl(): List<DeviceInfo> {
        val raw = getRaw("/local/devices")
        val elem = json.parseToJsonElement(raw)
        return when (elem) {
            is JsonArray -> json.decodeFromJsonElement<List<DeviceInfo>>(elem)
            is JsonObject -> {
                val arr = elem["devices"] as? JsonArray ?: elem["items"] as? JsonArray ?: JsonArray(emptyList())
                arr.mapNotNull { runCatching { json.decodeFromJsonElement<DeviceInfo>(it) }.getOrNull() }
            }
            else -> emptyList()
        }
    }

internal suspend fun HostApiService.revokeMyDeviceImpl(deviceId: String) {
        postJsonRaw("/local/devices/${encodeSegment(deviceId)}/revoke", JsonObject(emptyMap()))
    }

internal suspend fun HostApiService.changePasswordImpl(
        currentPassword: String,
        newPassword: String,
        revokeOtherDevices: Boolean = false
    ): ChangePasswordResponse {
        return postJson("/local/account/password", buildJsonObject {
            put("currentPassword", currentPassword)
            put("newPassword", newPassword)
            if (revokeOtherDevices) put("revokeOtherDevices", true)
        })
    }

internal suspend fun HostApiService.listLibraryPinsImpl(agentId: String): List<LibraryPin> {
        val raw = getRaw("/local/library/pins?agentId=${encodeSegment(agentId)}")
        val elem = json.parseToJsonElement(raw)
        val arr = when (elem) {
            is JsonArray -> elem
            is JsonObject -> elem["pins"] as? JsonArray ?: elem["items"] as? JsonArray ?: JsonArray(emptyList())
            else -> JsonArray(emptyList())
        }
        return arr.mapNotNull { runCatching { json.decodeFromJsonElement<LibraryPin>(it) }.getOrNull() }
    }

internal suspend fun HostApiService.setLibraryPinImpl(
        agentId: String,
        targetKind: String,
        targetId: String,
        pinned: Boolean,
        title: String? = null,
        subtitle: String? = null
    ): LibraryPinsResponse {
        return putJson("/local/library/pins", buildJsonObject {
            put("agentId", agentId)
            put("targetKind", targetKind)
            put("targetId", targetId)
            put("pinned", pinned)
            if (!title.isNullOrBlank()) put("title", title)
            if (!subtitle.isNullOrBlank()) put("subtitle", subtitle)
        })
    }

internal suspend fun HostApiService.deleteLibraryPinImpl(pinId: String) {
        requestRaw("DELETE", "/local/library/pins/${encodeSegment(pinId)}", null, 20L)
    }

internal suspend fun HostApiService.listLibraryDocsImpl(agentId: String): List<LibraryDoc> {
        val raw = getRaw("/local/docs?agentId=${encodeSegment(agentId)}")
        val elem = json.parseToJsonElement(raw)
        val arr = when (elem) {
            is JsonArray -> elem
            is JsonObject -> elem["docs"] as? JsonArray ?: elem["items"] as? JsonArray ?: JsonArray(emptyList())
            else -> JsonArray(emptyList())
        }
        return arr.mapNotNull { runCatching { json.decodeFromJsonElement<LibraryDoc>(it) }.getOrNull() }
    }

internal suspend fun HostApiService.getLibraryDocImpl(docId: String): LibraryDoc? {
        val raw = getRaw("/local/docs/${encodeSegment(docId)}")
        val elem = json.parseToJsonElement(raw)
        val target = (elem as? JsonObject)?.get("doc") ?: elem
        return runCatching { json.decodeFromJsonElement<LibraryDoc>(target) }.getOrNull()
    }

internal suspend fun HostApiService.createLibraryDocImpl(
        agentId: String,
        title: String,
        content: String,
        format: String = "markdown"
    ): LibraryDoc? {
        val res = postJson<LibraryDocResponse>("/local/docs", buildJsonObject {
            put("agentId", agentId)
            put("title", title)
            put("content", content)
            put("format", format)
        })
        return res.doc
    }

internal suspend fun HostApiService.updateLibraryDocImpl(
        docId: String,
        title: String? = null,
        content: String? = null
    ): LibraryDoc? {
        val res = putJson<LibraryDocResponse>("/local/docs/${encodeSegment(docId)}", buildJsonObject {
            if (title != null) put("title", title)
            if (content != null) put("content", content)
        })
        return res.doc
    }

internal suspend fun HostApiService.deleteLibraryDocImpl(docId: String) {
        requestRaw("DELETE", "/local/docs/${encodeSegment(docId)}", null, 20L)
    }

internal suspend fun HostApiService.listLibraryFilesImpl(agentId: String): LocalFilesResponse {
        return getJson("/local/files?agentId=${encodeSegment(agentId)}")
    }

internal suspend fun HostApiService.uploadLibraryFileImpl(
        agentId: String,
        name: String,
        contentType: String,
        bytes: ByteArray
    ): LocalFileItem {
        val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
        val raw = postJsonRaw(
            "/local/files",
            buildJsonObject {
                put("agentId", agentId)
                put("name", name)
                put("contentType", contentType.ifBlank { "application/octet-stream" })
                put("bytesBase64", b64)
            },
            timeoutSeconds = 60L
        )
        val elem = runCatching { json.parseToJsonElement(raw) }.getOrNull()
        val obj = (elem as? JsonObject)?.let { it["file"] as? JsonObject ?: it }
        return obj?.let { runCatching { json.decodeFromJsonElement<LocalFileItem>(it) }.getOrNull() }
            ?: LocalFileItem(name = name, sizeBytes = bytes.size.toLong(), contentType = contentType)
    }

internal suspend fun HostApiService.deleteLibraryFileImpl(agentId: String, name: String) {
        requestRaw(
            "DELETE",
            "/local/files",
            buildJsonObject {
                put("agentId", agentId)
                put("name", name)
            }.toString(),
            20L
        )
    }

internal fun HostApiService.libraryFileContentUrlImpl(gatewayUrl: String, agentId: String, name: String): String {
        val base = gatewayUrl.trimEnd('/')
        return "$base/local/files/content?agentId=${encodeSegment(agentId)}&name=${encodeSegment(name)}"
    }

internal suspend fun HostApiService.getComputersImpl(): ComputersListResponse = getJson("/local/computers")

internal suspend fun HostApiService.getUsageReportJsonImpl(pathAndQuery: String): JsonObject {
        val raw = getRaw(pathAndQuery)
        return json.parseToJsonElement(raw).jsonObject
    }

internal suspend fun HostApiService.getUsageReportTextImpl(pathAndQuery: String): String = getRaw(pathAndQuery)

internal suspend fun HostApiService.startConnectorOAuthImpl(connectorId: String, accountKey: String? = null): JsonObject {
        return postJson(
            "/local/connectors/${encodeSegment(connectorId)}/authorize",
            buildJsonObject {
                put("returnTo", "client")
                if (!accountKey.isNullOrBlank()) put("accountKey", accountKey)
            }
        )
    }
