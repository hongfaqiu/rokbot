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

internal suspend fun HostApiService.getHealthWithRouteImpl(gatewayUrl: String? = null): Pair<HealthResponse, String?> = withContext(Dispatchers.IO) {
        var resolvedBase = (gatewayUrl ?: resolveGatewayUrl())?.trimEnd('/') ?: throw HostHttpException(0, "Not paired")
        for (attempt in 0..1) {
            val client = if (attempt == 0) fastTranscriptClient else fastRetryClient
            val req = Request.Builder().url("$resolvedBase/health").get().build()
            val call = client.newCall(req)
            activeInteractiveCalls.add(call)
            try {
                return@withContext call.execute().use { resp ->
                    val route = resp.header("X-RokBot-Route")
                    val bodyStr = resp.body?.string().orEmpty()
                    if (!resp.isSuccessful) throw HostHttpException(resp.code, parseErrorMessage(resp.code, bodyStr))
                    json.decodeFromString<HealthResponse>(bodyStr) to route
                }
            } catch (e: IOException) {
                if (call.isCanceled()) throw e
                if (e is HostHttpException || gatewayUrl != null || attempt > 0) {
                    if (e !is HostHttpException && gatewayUrl == null) {
                        runCatching { dev.rokbot.nativeapp.TailcatManager.get().onRequestFailure(context) }
                    }
                    throw e
                }
                resolvedBase = recoverTransportAndRefreshGateway(resolvedBase) ?: throw e
            } finally {
                activeInteractiveCalls.remove(call)
            }
        }
        throw HostHttpException(0, "Health check failed")
    }

internal suspend fun HostApiService.getConnectStatusImpl(): ConnectStatusResponse = getJson("/connect/status", fastInteractive = true)

internal suspend fun HostApiService.getLocalStatusImpl(): LocalStatusResponse = getJson("/local/status")

internal suspend fun HostApiService.getWidgetDeckImpl(
        timeZone: String = java.util.TimeZone.getDefault().id,
        context: String = "default",
        limit: Int = 6
    ): dev.rokbot.app.widget.WidgetDeckSnapshot? = runCatching {
        val qTz = encodeSegment(timeZone)
        val qCtx = encodeSegment(context)
        val clamped = limit.coerceIn(1, 12)
        getJson<dev.rokbot.app.widget.WidgetDeckSnapshot>("/local/widget/deck?tz=$qTz&ctx=$qCtx&limit=$clamped")
    }.getOrNull()

internal suspend fun HostApiService.getHostStatusImpl(): HostStatusResponse = rpc("getHostStatus", JsonObject(emptyMap()))

internal suspend fun HostApiService.getHostSettingsImpl(): HostSettings = rpc("getHostSettings", JsonObject(emptyMap()), fastInteractive = true)

internal suspend fun HostApiService.setHostSettingsImpl(patch: JsonObject): HostSettings {
        val raw = rpcRaw("setHostSettings", patch)
        val obj = runCatching { json.parseToJsonElement(raw) as? JsonObject }.getOrNull()
        val hasKnownSettingsKey = obj != null && obj.keys.any {
            it == "notifications" ||
                it == "autoReviewInstructions" ||
                it == "localToolPermission" ||
                it == "localToolPermissionByMachineId" ||
                it == "highRiskCommandApprovalEnabled" ||
                it == "pinnedAgentIds" ||
                it == "sidebarSections" ||
                it == "userTimeZone" ||
                it == "mainAgentId"
        }
        return if (hasKnownSettingsKey) {
            json.decodeFromJsonElement<HostSettings>(obj!!)
        } else {
            getHostSettings()
        }
    }

internal suspend fun HostApiService.listAgentsImpl(): List<AgentSummary> = withContext(Dispatchers.IO) {
        val raw = rpcRaw("listAgents", JsonObject(emptyMap()), fastInteractive = true)
        val elem = json.parseToJsonElement(raw)
        val arr = when {
            elem is JsonArray -> elem
            elem is JsonObject && elem["agents"] is JsonArray -> elem["agents"]!!.jsonArray
            elem is JsonObject && elem["items"] is JsonArray -> elem["items"]!!.jsonArray
            else -> null
        }
        if (arr != null) {
            arr.mapNotNull { item -> HostEventDecoder.decodeAgentSummaryLenient(item) }
        } else {
            val wrapped = runCatching { json.decodeFromJsonElement<AgentsEnvelope>(elem).agents }.getOrNull()
            wrapped ?: emptyList()
        }
    }

internal suspend fun HostApiService.getAgentImpl(id: String): AgentSummary = withContext(Dispatchers.IO) {
        val raw = rpcRaw("getAgent", buildJsonObject { put("id", id) })
        val elem = json.parseToJsonElement(raw)
        HostEventDecoder.decodeAgentSummaryLenient(elem)
            ?: throw HostHttpException(502, "Invalid agent response for $id")
    }

internal suspend fun HostApiService.getSessionProjectionImpl(agentId: String): SessionProjection? = withContext(Dispatchers.IO) {
        runCatching {
            val raw = rpcRaw("getSessionProjection", buildJsonObject { put("agentId", agentId) })
            val elem = json.parseToJsonElement(raw)
            val env = runCatching { json.decodeFromJsonElement<SessionProjectionEnvelope>(elem) }.getOrNull()
            if (env?.projection != null) return@runCatching env.projection
            val obj = elem as? JsonObject ?: return@runCatching null
            val projElem = obj["projection"] ?: obj
            runCatching { json.decodeFromJsonElement<SessionProjection>(projElem) }.getOrNull()
        }.getOrNull()
    }

internal suspend fun HostApiService.resolvePlanModeImpl(agentId: String, decision: String, feedback: String = ""): Boolean =
        withContext(Dispatchers.IO) {
            runCatching {
                rpcRaw(
                    "resolvePlanMode",
                    buildJsonObject {
                        put("agentId", agentId)
                        put("decision", decision)
                        if (feedback.isNotBlank()) put("feedback", feedback)
                    }
                )
                true
            }.getOrDefault(false)
        }

internal suspend fun HostApiService.controlAgentGoalImpl(agentId: String, action: String): Boolean =
        withContext(Dispatchers.IO) {
            runCatching {
                rpcRaw(
                    "controlAgentGoal",
                    buildJsonObject {
                        put("agentId", agentId)
                        put("action", action)
                    }
                )
                true
            }.getOrDefault(false)
        }

internal suspend fun HostApiService.createAgentImpl(
        name: String,
        title: String? = null,
        description: String? = null,
        avatarShape: String? = null,
        avatarColor: String? = null,
        avatarStyle: String? = null,
        instructions: String? = null
    ): CreateAgentResponse = rpc(
        "createAgent",
        buildJsonObject {
            put("name", name)
            put("title", title?.trim().orEmpty())
            put("description", description?.trim().orEmpty())
            if (!avatarShape.isNullOrBlank()) put("avatarShape", avatarShape)
            if (!avatarColor.isNullOrBlank()) put("avatarColor", avatarColor)
            if (!avatarStyle.isNullOrBlank()) put("avatarStyle", avatarStyle)
            if (!instructions.isNullOrBlank()) put("instructions", instructions)
        }
    )

internal suspend fun HostApiService.createAgentFromTemplateImpl(
        templateId: String,
        name: String? = null,
        title: String? = null,
        description: String? = null,
        instructions: String? = null,
        avatarShape: String? = null,
        avatarColor: String? = null,
        avatarStyle: String? = null
    ): CreateAgentResponse = rpc(
        "createAgentFromTemplate",
        buildJsonObject {
            put("templateId", templateId)
            if (!name.isNullOrBlank()) put("name", name)
            if (!title.isNullOrBlank()) put("title", title)
            if (!description.isNullOrBlank()) put("description", description)
            if (!instructions.isNullOrBlank()) put("instructions", instructions)
            if (!avatarShape.isNullOrBlank()) put("avatarShape", avatarShape)
            if (!avatarColor.isNullOrBlank()) put("avatarColor", avatarColor)
            if (!avatarStyle.isNullOrBlank()) put("avatarStyle", avatarStyle)
        }
    )

internal suspend fun HostApiService.createGroupImpl(
        name: String?,
        memberAgentIds: List<String>,
        description: String? = null
    ): CreateAgentResponse = rpc(
        "createGroup",
        buildJsonObject {
            if (!name.isNullOrBlank()) put("name", name)
            if (!description.isNullOrBlank()) put("description", description)
            putJsonArray("memberAgentIds") { memberAgentIds.forEach { add(it) } }
        }
    )

internal suspend fun HostApiService.duplicateAgentImpl(id: String): AgentSummary {
        val raw = rpcRaw("duplicateAgent", buildJsonObject { put("id", id) })
        val obj = json.parseToJsonElement(raw).jsonObject
        val agentElem = obj["agent"] ?: obj
        return json.decodeFromJsonElement(agentElem)
    }

internal suspend fun HostApiService.updateAgentImpl(
        id: String,
        name: String? = null,
        title: String? = null,
        description: String? = null,
        avatarStyle: String? = null,
        avatarShape: String? = null,
        avatarColor: String? = null
    ): AgentSummary {
        return rpc(
            "updateAgent",
            buildJsonObject {
                put("id", id)
                putJsonObject("profile") {
                    if (name != null) put("name", name)
                    if (title != null) put("title", title)
                    if (description != null) put("description", description)
                    if (avatarStyle != null) put("avatarStyle", avatarStyle)
                    if (avatarShape != null) put("avatarShape", avatarShape)
                    if (avatarColor != null) put("avatarColor", avatarColor)
                }
            }
        )
    }

internal suspend fun HostApiService.patchAgentAppearanceImpl(
        id: String,
        avatarStyle: String? = null,
        avatarShape: String? = null,
        avatarColor: String? = null
    ): AgentSummary? {
        val patchBody = buildJsonObject {
            if (avatarStyle != null) put("avatarStyle", avatarStyle)
            if (avatarShape != null) put("avatarShape", avatarShape)
            if (avatarColor != null) put("avatarColor", avatarColor)
        }
        return runCatching {
            val raw = requestRaw("PATCH", "/local/agents/${encodeSegment(id)}", patchBody.toString(), 15L)
            val elem = json.parseToJsonElement(raw)
            val target = (elem as? JsonObject)?.get("agent") ?: elem
            json.decodeFromJsonElement<AgentSummary>(target)
        }.getOrElse {
            runCatching {
                updateAgent(
                    id = id,
                    avatarStyle = avatarStyle,
                    avatarShape = avatarShape,
                    avatarColor = avatarColor
                )
            }.getOrNull()
        }
    }

internal suspend fun HostApiService.setAgentAvatarBytesImpl(id: String, pngBase64: String): AgentSummary {
        return rpc("setAgentAvatarBytes", buildJsonObject {
            put("id", id)
            put("pngBase64", pngBase64)
        })
    }

internal suspend fun HostApiService.deleteAgentsImpl(ids: List<String>): DeleteAgentsResponse {
        val raw = rpcRaw(
            "deleteAgents",
            buildJsonObject {
                putJsonArray("ids") { ids.forEach { add(it) } }
            },
            timeoutSeconds = 60L
        )
        val trimmed = raw.trim()
        if (trimmed.isEmpty() || trimmed == "null") return DeleteAgentsResponse()
        return runCatching { json.decodeFromString<DeleteAgentsResponse>(trimmed) }
            .getOrDefault(DeleteAgentsResponse())
    }

internal suspend fun HostApiService.setGroupMembersImpl(id: String, memberAgentIds: List<String>): AgentWrapperResponse {
        return rpc("setGroupMembers", buildJsonObject {
            put("id", id)
            putJsonArray("memberAgentIds") { memberAgentIds.forEach { add(it) } }
        })
    }

internal suspend fun HostApiService.markAgentReadImpl(id: String) {
        rpcUnit("markAgentRead", buildJsonObject { put("id", id) })
    }

internal suspend fun HostApiService.setAgentUnreadImpl(id: String, unread: Boolean) {
        rpcUnit("setAgentUnread", buildJsonObject {
            put("id", id)
            put("isUnread", unread)
            put("unread", unread)
        })
    }

internal suspend fun HostApiService.setAgentHiddenFromSidebarImpl(id: String, hidden: Boolean) {
        rpcUnit("setAgentHiddenFromSidebar", buildJsonObject {
            put("id", id)
            put("isHidden", hidden)
            put("hidden", hidden)
        })
    }

internal suspend fun HostApiService.setAgentNotifyOnUpdatesImpl(id: String, enabled: Boolean) {
        rpcUnit("setAgentNotifyOnUpdates", buildJsonObject {
            put("id", id)
            put("isEnabled", enabled)
            put("enabled", enabled)
        })
    }

internal suspend fun HostApiService.markAgentViewedImpl(id: String) {
        rpcUnit("markAgentViewed", buildJsonObject { put("id", id) })
    }

internal suspend fun HostApiService.markAllAgentsReadImpl() {
        try {
            postJsonRaw("/local/agents/read-all", JsonObject(emptyMap()))
        } catch (e: HostHttpException) {
            if (e.statusCode == 404 || e.statusCode == 501) {
                rpcUnit("markAllAgentsRead", JsonObject(emptyMap()))
            } else {
                throw e
            }
        }
    }

internal suspend fun HostApiService.searchAgentsImpl(
        query: String,
        limit: Int = 30,
        continuation: String? = null
    ): SearchAgentsResponse {
        return rpc<SearchAgentsResponse>("searchAgents", buildJsonObject {
            put("query", query)
            put("limit", limit)
            if (!continuation.isNullOrBlank()) {
                put("continuation", continuation)
                put("cursor", continuation)
            }
        }).normalized()
    }

internal suspend fun HostApiService.searchMessagesImpl(
        query: String,
        agentId: String? = null,
        limit: Int = 30,
        continuation: String? = null,
        includeBots: Boolean = true
    ): SearchAgentsResponse {
        val payload = buildJsonObject {
            put("query", query)
            put("limit", limit)
            put("includeBots", includeBots)
            if (!agentId.isNullOrBlank()) put("agentId", agentId)
            if (!continuation.isNullOrBlank()) {
                put("continuation", continuation)
                put("cursor", continuation)
            }
        }
        return try {
            rpc<SearchAgentsResponse>("searchMessages", payload).normalized()
        } catch (e: HostHttpException) {
            val msg = e.message.orEmpty()
            val isMissingMethod = e.statusCode in setOf(404, 405, 501) ||
                msg.contains("unknown gateway method", ignoreCase = true) ||
                msg.contains("unknown-method", ignoreCase = true)
            if (isMissingMethod) {
                rpc<SearchAgentsResponse>("searchAgents", payload).normalized()
            } else {
                throw e
            }
        }
    }

internal suspend fun HostApiService.searchMediaImpl(
        query: String? = null,
        agentId: String? = null,
        limit: Int = 40,
        continuation: String? = null
    ): SearchMediaResponse {
        return try {
            rpc<SearchMediaResponse>("searchMedia", buildJsonObject {
                if (!query.isNullOrBlank()) put("query", query)
                if (!agentId.isNullOrBlank()) put("agentId", agentId)
                put("limit", limit)
                if (!continuation.isNullOrBlank()) {
                    put("continuation", continuation)
                    put("cursor", continuation)
                }
            }).normalized()
        } catch (e: HostHttpException) {
            val msg = e.message.orEmpty()
            val isMissingMethod = e.statusCode in setOf(404, 405, 501) ||
                msg.contains("unknown gateway method", ignoreCase = true) ||
                msg.contains("unknown-method", ignoreCase = true)
            if (isMissingMethod) {
                SearchMediaResponse()
            } else {
                throw e
            }
        }
    }

internal suspend fun HostApiService.searchConversationImpl(
        agentId: String,
        query: String,
        limit: Int = 50,
        beforeSeq: Long? = null
    ): SearchConversationResponse {
        return rpc<SearchConversationResponse>("searchConversation", buildJsonObject {
            put("agentId", agentId)
            put("query", query)
            put("limit", limit)
            if (beforeSeq != null) put("beforeSeq", beforeSeq)
        }).normalized()
    }

internal suspend fun HostApiService.openAgentWindowedImpl(id: String, beforeSeq: Long? = null, limit: Int = 80): TranscriptWindowResponse {
        val raw = rpcRaw("openAgentWindowed", buildJsonObject {
            put("id", id)
            if (beforeSeq != null) put("beforeSeq", beforeSeq)
            put("limit", limit)
        }, timeoutSeconds = 10L, fastInteractive = true)
        return HostEventDecoder.decodeTranscriptWindowLenient(raw)
    }

internal suspend fun HostApiService.getAgentTranscriptWindowImpl(id: String, beforeSeq: Long? = null, limit: Int = 80): TranscriptWindowResponse {
        val raw = rpcRaw("getAgentTranscriptWindow", buildJsonObject {
            put("id", id)
            if (beforeSeq != null) put("beforeSeq", beforeSeq)
            put("limit", limit)
        }, timeoutSeconds = 10L, fastInteractive = true)
        return HostEventDecoder.decodeTranscriptWindowLenient(raw)
    }

internal suspend fun HostApiService.getAgentTranscriptTailImpl(id: String, beforeSeq: Long? = null, limit: Int = 80): TranscriptWindowResponse {
        val raw = rpcRaw("getAgentTranscriptTail", buildJsonObject {
            put("id", id)
            if (beforeSeq != null) put("beforeSeq", beforeSeq)
            put("limit", limit)
        }, timeoutSeconds = 10L, fastInteractive = true)
        return HostEventDecoder.decodeTranscriptWindowLenient(raw)
    }

internal suspend fun HostApiService.getAgentTranscriptImpl(id: String): TranscriptWindowResponse {
        val raw = rpcRaw("getAgentTranscript", buildJsonObject {
            put("id", id)
        })
        return HostEventDecoder.decodeTranscriptWindowLenient(raw)
    }

internal suspend fun HostApiService.sendPromptImpl(
        agentId: String,
        clientNonce: String,
        prompt: String,
        attachmentPaths: List<String> = emptyList(),
        attachmentNames: List<String> = emptyList(),
        replyTo: String? = null
    ): SendPromptResponse {
        return rpc("sendPrompt", buildJsonObject {
            put("agentId", agentId)
            put("clientNonce", clientNonce)
            put("prompt", prompt)
            if (attachmentPaths.isNotEmpty()) {
                putJsonArray("attachmentPaths") { attachmentPaths.forEach { add(it) } }
            }
            if (attachmentNames.isNotEmpty()) {
                putJsonArray("attachmentNames") { attachmentNames.forEach { add(it) } }
            }
            if (!replyTo.isNullOrBlank()) {
                put("replyTo", replyTo)
            }
            put("directAddressedAcceptance", true)
        })
    }

internal suspend fun HostApiService.promptAcceptanceStatusImpl(agentId: String?, clientNonce: String): SendPromptResponse? {
        return try {
            rpc("promptAcceptanceStatus", buildJsonObject {
                if (!agentId.isNullOrBlank()) put("agentId", agentId)
                put("clientNonce", clientNonce)
            })
        } catch (e: HostHttpException) {
            if (e.statusCode == 404) null else throw e
        }
    }

internal suspend fun HostApiService.interruptAgentRunImpl(id: String) {
        rpcUnit("interruptAgentRun", buildJsonObject { put("id", id) })
    }

internal suspend fun HostApiService.startFreshConversationImpl(id: String) {
        rpcUnit("startFreshConversation", buildJsonObject { put("id", id) })
    }

internal suspend fun HostApiService.editMessageImpl(
        agentId: String,
        entryId: String,
        content: String,
        rerun: Boolean = true
    ): EditMessageResponse {
        val payload = buildJsonObject {
            put("agentId", agentId)
            put("entryId", entryId)
            put("content", content)
            put("rerun", rerun)
        }
        return try {
            rpc("editMessage", payload)
        } catch (e: HostHttpException) {
            if (e.statusCode == 404 || e.statusCode == 501) {
                postJson("/local/messages/edit", payload)
            } else {
                throw e
            }
        }
    }

internal suspend fun HostApiService.regenerateMessageImpl(
        agentId: String,
        entryId: String? = null
    ): RegenerateMessageResponse {
        val payload = buildJsonObject {
            put("agentId", agentId)
            if (!entryId.isNullOrBlank()) put("entryId", entryId)
        }
        return try {
            rpc("regenerateMessage", payload)
        } catch (e: HostHttpException) {
            if (e.statusCode == 404 || e.statusCode == 501) {
                postJson("/local/messages/regenerate", payload)
            } else {
                throw e
            }
        }
    }

internal suspend fun HostApiService.branchConversationImpl(
        agentId: String,
        toEntryId: String,
        name: String? = null
    ): BranchConversationResponse {
        val payload = buildJsonObject {
            put("id", agentId)
            put("agentId", agentId)
            put("toEntryId", toEntryId)
            if (!name.isNullOrBlank()) put("name", name)
        }
        return try {
            rpc("branchConversation", payload)
        } catch (e: HostHttpException) {
            if (e.statusCode == 404 || e.statusCode == 501) {
                postJson("/local/conversations/branch", payload)
            } else {
                throw e
            }
        }
    }

internal suspend fun HostApiService.rollBackConversationImpl(agentId: String, toEntryId: String) {
        rpcUnit("rollBackConversation", buildJsonObject {
            put("id", agentId)
            put("toEntryId", toEntryId)
        })
    }

internal suspend fun HostApiService.getLinkPreviewImpl(url: String, cacheOnly: Boolean = false): LinkPreviewResponse {
        val hostRes = runCatching {
            postJson<LinkPreviewResponse>(
                "/local/link-preview",
                buildJsonObject {
                    put("url", url)
                    if (cacheOnly) put("cacheOnly", true)
                },
                timeoutSeconds = 8L
            )
        }.getOrNull()
        val hostPreview = hostRes?.preview?.takeIf {
            it.title.isNotBlank() || it.description.isNotBlank() || !it.imageDataUrl.isNullOrBlank()
        }
        if (hostPreview != null) {
            return hostRes
        }
        if (cacheOnly) {
            return hostRes ?: LinkPreviewResponse(ok = true, cached = false, preview = null)
        }
        // Fallback: fetch OG metadata directly on client (essential for old Host without /local/link-preview)
        return fetchLinkPreviewDirect(url)
    }

internal suspend fun HostApiService.fetchLinkPreviewDirectImpl(rawUrl: String): LinkPreviewResponse = withContext(Dispatchers.IO) {
        val preview = runCatching {
            val browserUa = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Mobile Safari/537.36 RokBot-LinkPreview/1.0"
            val directClient = okHttpClient.newBuilder()
                .followRedirects(false)
                .connectTimeout(6, TimeUnit.SECONDS)
                .readTimeout(8, TimeUnit.SECONDS)
                .build()

            fun isPublicTarget(uri: URI): Boolean {
                val scheme = uri.scheme?.lowercase() ?: return false
                if (scheme != "http" && scheme != "https") return false
                if (!uri.userInfo.isNullOrEmpty()) return false
                val host = uri.host?.lowercase()?.trimEnd('.')?.removePrefix("[")?.removeSuffix("]") ?: return false
                if (host.isBlank() || host == "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return false
                val isLiteralIp = Regex("""^\d{1,3}(\.\d{1,3}){3}$""").matches(host) || host.contains(':')
                val addrs = runCatching { InetAddress.getAllByName(host) }.getOrNull() ?: return false
                if (addrs.isEmpty()) return false
                for (addr in addrs) {
                    if (addr.isAnyLocalAddress || addr.isLoopbackAddress || addr.isLinkLocalAddress || addr.isMulticastAddress || addr.isSiteLocalAddress) {
                        return false
                    }
                    if (addr is Inet4Address) {
                        val b = addr.address
                        val a0 = b[0].toInt() and 0xff
                        val a1 = b[1].toInt() and 0xff
                        // Block CGNAT 100.64/10 and reserved >=224
                        if (a0 == 0 || a0 == 10 || a0 == 127 || (a0 == 100 && a1 in 64..127) || a0 >= 224) return false
                        // Allow Clash/Surge Fake-IP 198.18.0.0/15 for hostnames only
                        if (a0 == 198 && (a1 == 18 || a1 == 19) && isLiteralIp) return false
                    } else if (addr is Inet6Address) {
                        val b = addr.address
                        val b0 = b[0].toInt() and 0xff
                        if ((b0 and 0xfe) == 0xfc) return false // ULA fc00::/7
                    }
                }
                return true
            }

            fun readLimited(body: okhttp3.ResponseBody, maxBytes: Int): ByteArray? {
                val contentLen = body.contentLength()
                if (contentLen > maxBytes) return null
                val out = java.io.ByteArrayOutputStream()
                val buf = ByteArray(8192)
                var total = 0
                body.byteStream().use { input ->
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        total += n
                        if (total > maxBytes) return null
                        out.write(buf, 0, n)
                    }
                }
                return out.toByteArray()
            }

            fun fetchWithRedirects(startUrl: String, accept: String, maxBytes: Int, referer: String? = null): Triple<URI, String, ByteArray>? {
                var current = runCatching { URI(startUrl) }.getOrNull() ?: return null
                for (hop in 0..5) {
                    if (!isPublicTarget(current)) return null
                    val reqB = Request.Builder()
                        .url(current.toString())
                        .header("User-Agent", browserUa)
                        .header("Accept", accept)
                        .header("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8")
                        .get()
                    if (!referer.isNullOrBlank()) reqB.header("Referer", referer)
                    directClient.newCall(reqB.build()).execute().use { resp ->
                        if (resp.code in setOf(301, 302, 303, 307, 308)) {
                            val loc = resp.header("Location") ?: return null
                            current = runCatching { current.resolve(loc) }.getOrNull() ?: return null
                            return@use
                        }
                        if (!resp.isSuccessful) return null
                        val body = resp.body ?: return null
                        val ct = resp.header("Content-Type").orEmpty()
                        val bytes = readLimited(body, maxBytes) ?: return null
                        return Triple(current, ct, bytes)
                    }
                }
                return null
            }

            val htmlHit = fetchWithRedirects(
                rawUrl.trim(),
                "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
                512 * 1024
            ) ?: return@runCatching null
            val (finalUri, contentType, bytes) = htmlHit
            val mime = contentType.substringBefore(';').trim().lowercase()
            if (mime.isNotEmpty() && !mime.contains("html") && !mime.contains("xhtml")) return@runCatching null

            val headerCharset = Regex("""charset\s*=\s*["']?([a-zA-Z0-9_-]+)""", RegexOption.IGNORE_CASE)
                .find(contentType)?.groupValues?.getOrNull(1)?.lowercase()
            val latinSniff = String(bytes, 0, minOf(bytes.size, 2048), Charsets.ISO_8859_1)
            val metaCharset = Regex("""<meta[^>]+charset\s*=\s*["']?([a-zA-Z0-9_-]+)""", RegexOption.IGNORE_CASE)
                .find(latinSniff)?.groupValues?.getOrNull(1)?.lowercase()
            val charsetName = when (headerCharset ?: metaCharset ?: "utf-8") {
                "gbk", "gb2312", "gb18030" -> "GB18030"
                else -> headerCharset ?: metaCharset ?: "UTF-8"
            }
            val html = String(bytes, runCatching { Charset.forName(charsetName) }.getOrDefault(Charsets.UTF_8))

            fun decodeEntities(s: String): String = s
                .replace("&amp;", "&")
                .replace("&lt;", "<")
                .replace("&gt;", ">")
                .replace("&quot;", "\"")
                .replace("&#39;", "'")
                .replace("&apos;", "'")
                .replace("&nbsp;", " ")
                .replace(Regex("""&#x([0-9a-fA-F]+);""")) { m ->
                    m.groupValues[1].toIntOrNull(16)?.let { runCatching { String(Character.toChars(it)) }.getOrNull() } ?: m.value
                }
                .replace(Regex("""&#(\d+);""")) { m ->
                    m.groupValues[1].toIntOrNull()?.let { runCatching { String(Character.toChars(it)) }.getOrNull() } ?: m.value
                }

            fun attrOf(tag: String, name: String): String? =
                Regex("""\b$name\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))""", RegexOption.IGNORE_CASE)
                    .find(tag)?.let { m -> m.groupValues[1].ifEmpty { m.groupValues[2].ifEmpty { m.groupValues[3] } } }

            val metaMap = LinkedHashMap<String, String>()
            for (m in Regex("""<meta\b[^>]*>""", RegexOption.IGNORE_CASE).findAll(html)) {
                val tag = m.value
                val key = (attrOf(tag, "property") ?: attrOf(tag, "name"))?.trim()?.lowercase() ?: continue
                val content = attrOf(tag, "content")?.let { decodeEntities(it).trim() } ?: continue
                if (content.isNotEmpty() && key !in metaMap) metaMap[key] = content
            }
            var canonicalRaw: String? = null
            for (m in Regex("""<link\b[^>]*>""", RegexOption.IGNORE_CASE).findAll(html)) {
                val tag = m.value
                val relTokens = attrOf(tag, "rel")?.lowercase()?.split(Regex("""\s+""")).orEmpty()
                val href = attrOf(tag, "href")?.let { decodeEntities(it).trim() }?.takeIf { it.isNotEmpty() } ?: continue
                if ("canonical" in relTokens && canonicalRaw == null) canonicalRaw = href
            }
            val titleTag = Regex("""<title\b[^>]*>([\s\S]*?)</title>""", RegexOption.IGNORE_CASE)
                .find(html)?.groupValues?.getOrNull(1)?.let { decodeEntities(it) }.orEmpty()
            val title = (metaMap["og:title"] ?: metaMap["twitter:title"] ?: titleTag)
                .replace(Regex("""\s+"""), " ").trim().take(512)
            val gateTitles = setOf("验证", "安全验证", "环境异常", "人机验证", "行为验证", "请完成验证", "just a moment...", "attention required!", "verify you are human")
            val lowerPath = finalUri.path.orEmpty().lowercase()
            if (title.isBlank() || title.lowercase() in gateTitles || lowerPath.contains("captcha") || lowerPath.contains("wappoc_appmsg")) {
                return@runCatching null
            }
            val desc = (metaMap["og:description"] ?: metaMap["description"] ?: metaMap["twitter:description"].orEmpty())
                .replace(Regex("""\s+"""), " ").trim().take(2048)
            val siteName = (metaMap["og:site_name"] ?: metaMap["application-name"] ?: finalUri.host.orEmpty())
                .replace(Regex("""\s+"""), " ").trim().take(256)
            fun resolveRel(raw: String?): String? = raw?.let {
                runCatching { finalUri.resolve(it).toString() }.getOrNull()?.takeIf { u ->
                    u.startsWith("http://", true) || u.startsWith("https://", true)
                }
            }
            val canonicalUrl = resolveRel(canonicalRaw) ?: finalUri.toString()
            val imageUrl = resolveRel(metaMap["og:image:secure_url"] ?: metaMap["og:image"] ?: metaMap["og:image:url"] ?: metaMap["twitter:image"] ?: metaMap["twitter:image:src"])
            val faviconCandidates = buildList {
                addAll(dev.rokbot.app.ui.chat.FaviconDecoder.extractHeadIconCandidates(html, finalUri.toString()))
                add("${finalUri.scheme}://${finalUri.authority}/favicon.ico")
            }.distinct()

            fun fetchDataUrl(assetUrl: String?, maxBytes: Int): String? {
                if (assetUrl.isNullOrBlank()) return null
                val hit = fetchWithRedirects(
                    assetUrl,
                    "image/png,image/jpeg,image/webp,image/gif,image/avif,image/x-icon,image/*;q=0.8",
                    maxBytes,
                    referer = finalUri.toString()
                ) ?: return null
                val imgMime = hit.second.substringBefore(';').trim().lowercase()
                if (imgMime.isEmpty() || imgMime == "image/svg+xml" || !imgMime.startsWith("image/")) return null
                val normMime = if (imgMime == "image/jpg") "image/jpeg" else imgMime
                return "data:$normMime;base64,${Base64.encodeToString(hit.third, Base64.NO_WRAP)}"
            }

            val imgData = fetchDataUrl(imageUrl, 1536 * 1024)
            val favData = faviconCandidates.take(4).firstNotNullOfOrNull { fetchDataUrl(it, 128 * 1024) }
            LinkPreviewData(
                url = rawUrl.trim(),
                canonicalUrl = canonicalUrl,
                title = title,
                description = desc,
                siteName = siteName,
                hostname = finalUri.host.orEmpty(),
                imageDataUrl = imgData,
                faviconDataUrl = favData,
                fetchedAt = System.currentTimeMillis()
            )
        }.getOrNull()
        LinkPreviewResponse(ok = true, cached = false, preview = preview)
    }

    /**
     * Toggles (or explicitly adds/removes) the current user's [emoji] reaction on a transcript entry.
     * Host persists `reactions` on the entry and broadcasts SSE `transcript` `updated`.
     */

internal suspend fun HostApiService.reactToMessageImpl(
        agentId: String,
        entryId: String,
        emoji: String,
        action: String = "toggle"
    ): ReactToMessageResponse {
        val raw = rpcRaw("reactToMessage", buildJsonObject {
            put("agentId", agentId)
            put("entryId", entryId)
            put("emoji", emoji)
            put("action", action)
        })
        if (raw.isBlank() || raw.trim() == "null") {
            throw HostHttpException(501, "reactToMessage not supported by this Host")
        }
        return json.decodeFromString(raw)
    }

internal suspend fun HostApiService.voteFeedbackImpl(agentId: String, entryId: String, vote: String?) {
        rpcUnit("voteFeedback", buildJsonObject {
            put("agentId", agentId)
            put("entryId", entryId)
            if (vote.isNullOrBlank() || vote == "null") put("vote", JsonNull) else put("vote", vote)
        })
    }

internal suspend fun HostApiService.resolveApprovalImpl(
        agentId: String,
        entryId: String,
        approvalType: String,
        decision: String,
        extraPayload: JsonObject? = null,
        requestId: String? = null
    ) {
        if (approvalType == "credential-request") {
            val secretVal = extraPayload?.get("value")?.str
            if (!secretVal.isNullOrBlank()) {
                submitSecret(agentId, entryId, secretVal)
                return
            }
        }
        val (method, payload) = buildResolveApprovalRpc(
            agentId = agentId,
            entryId = entryId,
            approvalType = approvalType,
            decision = decision,
            requestId = requestId,
            extraPayload = extraPayload
        )
        rpcUnit(method, payload)
    }

internal suspend fun HostApiService.respondToWidgetImpl(agentId: String, entryId: String, value: JsonElement) {
        rpcUnit("respondToWidget", buildJsonObject {
            put("agentId", agentId)
            put("entryId", entryId)
            put("value", value)
        })
    }

internal suspend fun HostApiService.dismissWidgetImpl(agentId: String, entryId: String) {
        rpcUnit("dismissWidget", buildJsonObject {
            put("agentId", agentId)
            put("entryId", entryId)
        })
    }

internal suspend fun HostApiService.submitUserFormImpl(agentId: String, entryId: String, values: JsonObject) {
        rpcUnit("submitUserForm", buildJsonObject {
            put("agentId", agentId)
            put("entryId", entryId)
            put("values", values)
        })
    }

internal suspend fun HostApiService.dismissUserFormImpl(agentId: String, entryId: String) {
        rpcUnit("dismissUserForm", buildJsonObject {
            put("agentId", agentId)
            put("entryId", entryId)
        })
    }

internal suspend fun HostApiService.submitSecretImpl(agentId: String, entryId: String, value: String) {
        rpcUnit("submitSecret", buildJsonObject {
            put("agentId", agentId)
            put("entryId", entryId)
            put("value", value)
        })
    }
