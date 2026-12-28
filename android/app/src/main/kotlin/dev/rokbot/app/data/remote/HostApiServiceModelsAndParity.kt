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

internal suspend fun HostApiService.getModelPresetsImpl(): List<FreeModelPreset> {
        return getJson<FreeModelPresetsResponse>("/local/models/presets").presets
    }

internal suspend fun HostApiService.quickConnectModelPresetImpl(
        presetId: String,
        apiKey: String? = null,
        model: String? = null,
        baseUrl: String? = null,
        setAsDefault: Boolean = true
    ): QuickConnectResponse {
        return postJson("/local/models/quick-connect", buildJsonObject {
            put("presetId", presetId)
            if (!apiKey.isNullOrBlank()) put("apiKey", apiKey.trim())
            if (!model.isNullOrBlank()) put("model", model.trim())
            if (!baseUrl.isNullOrBlank()) put("baseUrl", baseUrl.trim())
            put("setAsDefault", setAsDefault)
        })
    }

internal suspend fun HostApiService.setDefaultModelRouteImpl(profileId: String, effort: String = "default"): Boolean {
        try {
            switchDefaultModelRoute(profileId, effort)
            return true
        } catch (e: HostHttpException) {
            if (e.statusCode != 404 && e.statusCode != 501) return false
        } catch (_: Throwable) {
            return false
        }
        val rawResp = getModelConfigRaw() ?: return false
        val currentCfg = rawResp["config"] as? JsonObject ?: rawResp
        val providers = currentCfg["providers"] as? JsonArray ?: return false
        val profiles = currentCfg["profiles"] as? JsonArray ?: return false
        val nextCfg = buildJsonObject {
            put("version", currentCfg["version"]?.intVal ?: 1)
            put("providers", providers)
            put("profiles", profiles)
            putJsonObject("defaultRoute") {
                put("profileId", profileId)
                put("effort", effort)
            }
            currentCfg["botRoutes"]?.let { put("botRoutes", it) }
            currentCfg["botVoiceRoutes"]?.let { put("botVoiceRoutes", it) }
            currentCfg["scenarioRoutes"]?.let { put("scenarioRoutes", it) }
        }
        return runCatching {
            putJson<JsonElement>("/local/model", nextCfg)
        }.isSuccess
    }

internal suspend fun HostApiService.testModelProfileImpl(profileId: String): ModelTestResponse {
        return postJson("/local/model/test", buildJsonObject {
            put("profileId", profileId)
        })
    }

internal suspend fun HostApiService.setScenarioModelRouteImpl(
        scenarioKey: String,
        profileId: String?,
        effort: String = "default"
    ): Boolean {
        val rawResp = getModelConfigRaw() ?: return false
        val currentCfg = rawResp["config"] as? JsonObject ?: rawResp
        val providers = currentCfg["providers"] as? JsonArray ?: return false
        val profiles = currentCfg["profiles"] as? JsonArray ?: return false
        val prevScenarios = currentCfg["scenarioRoutes"] as? JsonObject
        val nextCfg = buildJsonObject {
            put("version", currentCfg["version"]?.intVal ?: 1)
            put("providers", providers)
            put("profiles", profiles)
            currentCfg["defaultRoute"]?.let { put("defaultRoute", it) }
            currentCfg["botRoutes"]?.let { put("botRoutes", it) }
            currentCfg["botVoiceRoutes"]?.let { put("botVoiceRoutes", it) }
            putJsonObject("scenarioRoutes") {
                prevScenarios?.forEach { (k, v) ->
                    if (k != scenarioKey) put(k, v)
                }
                if (!profileId.isNullOrBlank()) {
                    putJsonObject(scenarioKey) {
                        put("profileId", profileId)
                        put("effort", effort)
                    }
                }
            }
        }
        return runCatching {
            putJson<JsonElement>("/local/model", nextCfg)
        }.isSuccess
    }

internal suspend fun HostApiService.fetchModelCatalogModelsImpl(providerId: String): List<CatalogModelEntry> {
        if (providerId.isBlank()) return emptyList()
        return runCatching {
            val resp = postJson<JsonObject>(
                "/local/model/catalog",
                buildJsonObject { put("providerId", providerId) }
            )
            val arr = resp["models"] as? JsonArray ?: return@runCatching emptyList()
            val out = mutableListOf<CatalogModelEntry>()
            val seen = mutableSetOf<String>()
            arr.forEach { el ->
                when (el) {
                    is JsonPrimitive -> {
                        val id = el.content.trim()
                        if (id.isNotEmpty() && seen.add(id)) {
                            out.add(CatalogModelEntry(id = id, displayName = id))
                        }
                    }
                    is JsonObject -> {
                        val id = ((el["id"] as? JsonPrimitive)?.contentOrNull ?: (el["model"] as? JsonPrimitive)?.contentOrNull).orEmpty().trim()
                        val modality = (el["modality"] as? JsonPrimitive)?.contentOrNull ?: "chat"
                        val hidden = (el["hidden"] as? JsonPrimitive)?.booleanOrNull == true
                        if (id.isEmpty() || modality != "chat" || hidden || !seen.add(id)) return@forEach
                        val name = ((el["displayName"] as? JsonPrimitive)?.contentOrNull ?: (el["name"] as? JsonPrimitive)?.contentOrNull).orEmpty().ifBlank { id }
                        val ctx = el["contextWindowTokens"]?.intVal ?: 128000
                        out.add(
                            CatalogModelEntry(
                                id = id,
                                displayName = name,
                                contextWindowTokens = ctx.coerceAtLeast(1000),
                                modality = modality,
                                hidden = false
                            )
                        )
                    }
                    else -> Unit
                }
            }
            out
        }.getOrDefault(emptyList())
    }

internal suspend fun HostApiService.enableCustomModelProfileImpl(
        providerId: String,
        modelId: String,
        displayName: String? = null,
        contextWindowTokens: Int = 128000
    ): String? {
        val cleanModel = modelId.trim()
        if (cleanModel.isEmpty() || providerId.isBlank()) return null
        val rawResp = getModelConfigRaw() ?: return null
        val currentCfg = rawResp["config"] as? JsonObject ?: rawResp
        val providers = currentCfg["providers"] as? JsonArray ?: return null
        val profiles = currentCfg["profiles"] as? JsonArray ?: return null

        val existingIds = mutableSetOf<String>()
        for (el in profiles) {
            val obj = el as? JsonObject ?: continue
            val pid = (obj["id"] as? JsonPrimitive)?.contentOrNull.orEmpty()
            if (pid.isNotEmpty()) existingIds.add(pid)
            if ((obj["providerId"] as? JsonPrimitive)?.contentOrNull == providerId &&
                (obj["model"] as? JsonPrimitive)?.contentOrNull == cleanModel
            ) {
                return pid.ifBlank { null }
            }
        }

        val slug = cleanModel.lowercase()
            .replace(Regex("[^a-z0-9]+"), "-")
            .trim('-')
            .take(40)
            .ifBlank { "model" }
        var newId = "prof-$slug"
        var suffix = 2
        while (newId in existingIds) {
            newId = "prof-$slug-${suffix++}"
        }

        val nextProfiles = buildJsonArray {
            profiles.forEach { add(it) }
            add(buildJsonObject {
                put("id", newId)
                put("name", displayName?.trim()?.takeIf { it.isNotEmpty() } ?: cleanModel)
                put("providerId", providerId)
                put("model", cleanModel)
                put("contextWindowTokens", contextWindowTokens.coerceAtLeast(1000))
                putJsonArray("efforts") {
                    add("default")
                    add("low")
                    add("medium")
                    add("high")
                }
            })
        }

        val nextCfg = buildJsonObject {
            put("version", currentCfg["version"]?.intVal ?: 1)
            put("providers", providers)
            put("profiles", nextProfiles)
            currentCfg["defaultRoute"]?.let { put("defaultRoute", it) }
            currentCfg["botRoutes"]?.let { put("botRoutes", it) }
            currentCfg["botVoiceRoutes"]?.let { put("botVoiceRoutes", it) }
            currentCfg["scenarioRoutes"]?.let { put("scenarioRoutes", it) }
        }
        return if (runCatching { putJson<JsonElement>("/local/model", nextCfg) }.isSuccess) {
            newId
        } else {
            null
        }
    }

internal suspend fun HostApiService.listWebhooksImpl(agentId: String? = null): List<WebhookRecord> {
        val suffix = agentId?.trim()?.takeIf { it.isNotBlank() }?.let { "?agentId=${encodeSegment(it)}" }.orEmpty()
        return getJson<WebhooksListResponse>("/local/webhooks$suffix").webhooks
    }

internal suspend fun HostApiService.createWebhookImpl(
        name: String,
        agentId: String? = null,
        direction: String = "both",
        targetUrl: String = "",
        events: List<String> = emptyList(),
        enabled: Boolean = true
    ): WebhookCreateResponse {
        return postJson("/local/webhooks", buildJsonObject {
            put("name", name.trim())
            if (!agentId.isNullOrBlank()) put("agentId", agentId.trim())
            put("direction", direction)
            if (targetUrl.isNotBlank()) put("targetUrl", targetUrl.trim())
            if (events.isNotEmpty()) {
                putJsonArray("events") { events.forEach { add(it) } }
            }
            put("enabled", enabled)
        })
    }

internal suspend fun HostApiService.updateWebhookImpl(
        id: String,
        name: String? = null,
        direction: String? = null,
        targetUrl: String? = null,
        events: List<String>? = null,
        enabled: Boolean? = null
    ): WebhookUpdateResponse {
        val raw = requestRaw(
            "PATCH",
            "/local/webhooks/${encodeSegment(id)}",
            buildJsonObject {
                if (name != null) put("name", name.trim())
                if (direction != null) put("direction", direction)
                if (targetUrl != null) put("targetUrl", targetUrl.trim())
                if (events != null) putJsonArray("events") { events.forEach { add(it) } }
                if (enabled != null) put("enabled", enabled)
            }.toString(),
            20L
        )
        return json.decodeFromString(raw)
    }

internal suspend fun HostApiService.deleteWebhookImpl(id: String) {
        requestRaw("DELETE", "/local/webhooks/${encodeSegment(id)}", null, 20L)
    }

internal suspend fun HostApiService.testWebhookImpl(id: String): WebhookTestResponse {
        return postJson("/local/webhooks/${encodeSegment(id)}/test", JsonObject(emptyMap()))
    }

internal suspend fun HostApiService.getWebhookLogsImpl(id: String): List<WebhookDeliveryLog> {
        return getJson<WebhookLogsResponse>("/local/webhooks/${encodeSegment(id)}/logs").logs
    }

internal suspend fun HostApiService.getAgentDraftImpl(agentId: String): AgentDraftResponse {
        val raw = requestRaw("GET", "/local/agents/${encodeSegment(agentId)}/draft", null, 15L)
        if (raw.isBlank()) return AgentDraftResponse(ok = true, agentId = agentId)
        return json.decodeFromString<AgentDraftResponse>(raw)
    }

internal suspend fun HostApiService.saveAgentDraftImpl(
        agentId: String,
        text: String,
        replyTo: String? = null
    ): AgentDraftResponse {
        val body = buildJsonObject {
            put("text", text)
            if (!replyTo.isNullOrBlank()) {
                put("replyTo", replyTo)
            } else {
                put("replyTo", JsonNull)
            }
        }
        val raw = requestRaw("PUT", "/local/agents/${encodeSegment(agentId)}/draft", body.toString(), 15L)
        if (raw.isBlank()) return AgentDraftResponse(ok = true, agentId = agentId, text = text, replyTo = replyTo)
        return json.decodeFromString<AgentDraftResponse>(raw)
    }

internal suspend fun HostApiService.clearAgentDraftImpl(agentId: String): Boolean {
        return runCatching {
            requestRaw("DELETE", "/local/agents/${encodeSegment(agentId)}/draft", null, 15L)
        }.isSuccess
    }

internal suspend fun HostApiService.transferVoiceCallImpl(
        callId: String,
        fromAgentId: String,
        toAgentId: String,
        reason: String? = null,
        turns: List<VoiceCallTurn>? = null
    ): VoiceTransferResponse {
        return postJson(
            "/local/voice/transfer",
            buildJsonObject {
                put("callId", callId)
                put("fromAgentId", fromAgentId)
                put("toAgentId", toAgentId)
                if (!reason.isNullOrBlank()) put("reason", reason)
                if (!turns.isNullOrEmpty()) {
                    putJsonArray("turns") {
                        turns.forEach { t ->
                            addJsonObject {
                                put("id", t.id)
                                put("speaker", t.speaker)
                                put("text", t.text)
                                put("timestampMs", t.effectiveTimestampMs)
                            }
                        }
                    }
                }
            }
        )
    }

internal suspend fun HostApiService.getAutomationRunsPageImpl(
        automationId: String,
        cursor: String? = null,
        limit: Int = 20
    ): AutomationRunsPage {
        val safeLimit = limit.coerceIn(1, 100)
        val q = buildString {
            append("?limit=$safeLimit")
            if (!cursor.isNullOrBlank()) append("&cursor=${encodeSegment(cursor)}")
        }
        return getJson("/local/automations/${encodeSegment(automationId)}/runs$q")
    }

internal suspend fun HostApiService.rerunAutomationImpl(automationId: String) {
        postJsonRaw("/local/automations/${encodeSegment(automationId)}/rerun", JsonObject(emptyMap()))
    }

internal suspend fun HostApiService.rerunAutomationFromCardImpl(automationId: String) {
        try {
            postJsonRaw("/local/automations/${encodeSegment(automationId)}/rerun", JsonObject(emptyMap()))
        } catch (e: HostHttpException) {
            if (e.statusCode == 404 || e.statusCode == 501) {
                rpcUnit("AutomationsService/RerunFromCard", buildJsonObject {
                    put("automationId", automationId)
                })
            } else {
                throw e
            }
        }
    }

internal suspend fun HostApiService.getActivityInboxImpl(
        status: String? = null,
        agentId: String? = null,
        limit: Int = 50
    ): ActivityInboxResponse {
        val safeLimit = limit.coerceIn(1, 200)
        val params = buildList {
            add("limit=$safeLimit")
            if (!status.isNullOrBlank()) add("status=${encodeSegment(status.trim())}")
            if (!agentId.isNullOrBlank()) add("agentId=${encodeSegment(agentId.trim())}")
        }.joinToString("&")
        return try {
            getJson("/local/activity-inbox?$params")
        } catch (e: HostHttpException) {
            if (e.statusCode == 404 || e.statusCode == 501) {
                rpc("listActivityInbox", buildJsonObject {
                    put("limit", safeLimit)
                    if (!status.isNullOrBlank()) put("status", status.trim())
                    if (!agentId.isNullOrBlank()) put("agentId", agentId.trim())
                })
            } else {
                throw e
            }
        }
    }

internal suspend fun HostApiService.markAllActivityInboxReadImpl() {
        try {
            postJsonRaw("/local/activity-inbox/read-all", JsonObject(emptyMap()))
        } catch (e: HostHttpException) {
            if (e.statusCode == 404 || e.statusCode == 501) {
                rpcUnit("markActivityRead", JsonObject(emptyMap()))
            } else {
                throw e
            }
        }
    }

internal suspend fun HostApiService.setActivityInboxStateImpl(
        itemId: String,
        state: String,
        resolution: String? = null
    ) {
        val body = buildJsonObject {
            put("state", state)
            if (!resolution.isNullOrBlank()) put("resolution", resolution)
        }
        try {
            postJsonRaw("/local/activity-inbox/${encodeSegment(itemId)}/state", body)
        } catch (e: HostHttpException) {
            if (e.statusCode == 404 || e.statusCode == 501) {
                when (state) {
                    "resolved" -> rpcUnit("resolveActivityItem", buildJsonObject {
                        put("id", itemId)
                        if (!resolution.isNullOrBlank()) put("resolution", resolution)
                    })
                    "read" -> rpcUnit("markActivityRead", buildJsonObject {
                        put("id", itemId)
                    })
                    else -> throw e
                }
            } else {
                throw e
            }
        }
    }

internal suspend fun HostApiService.createLocalAutomationImpl(
        agentId: String,
        name: String,
        triggerType: String,
        cron: String = "",
        timeZone: String? = null,
        prompt: String,
        triggerDescription: String? = null,
        eventTrigger: JsonObject? = null,
        enabled: Boolean = true
    ): AutomationItem {
        val raw = postJsonRaw(
            "/local/automations",
            buildJsonObject {
                put("agentId", agentId)
                put("name", name)
                put("triggerType", triggerType)
                if (triggerType == "cron") put("cron", cron)
                if (!timeZone.isNullOrBlank()) put("timeZone", timeZone)
                if (!triggerDescription.isNullOrBlank()) put("triggerDescription", triggerDescription)
                if (eventTrigger != null) put("eventTrigger", eventTrigger)
                put("prompt", prompt)
                put("enabled", enabled)
            }
        )
        val obj = json.parseToJsonElement(raw).jsonObject
        val autoElem = obj["automation"] ?: obj
        return json.decodeFromJsonElement(autoElem)
    }

internal suspend fun HostApiService.updateLocalAutomationImpl(
        automationId: String,
        name: String? = null,
        triggerType: String? = null,
        cron: String? = null,
        timeZone: String? = null,
        prompt: String? = null,
        triggerDescription: String? = null,
        eventTrigger: JsonObject? = null,
        enabled: Boolean? = null
    ): AutomationItem {
        val raw = requestRaw(
            "PATCH",
            "/local/automations/${encodeSegment(automationId)}",
            buildJsonObject {
                if (name != null) put("name", name)
                if (triggerType != null) put("triggerType", triggerType)
                if (cron != null) put("cron", cron)
                if (timeZone != null) put("timeZone", timeZone)
                if (triggerDescription != null) put("triggerDescription", triggerDescription)
                if (eventTrigger != null) put("eventTrigger", eventTrigger)
                if (prompt != null) put("prompt", prompt)
                if (enabled != null) put("enabled", enabled)
            }.toString(),
            30L
        )
        val obj = json.parseToJsonElement(raw).jsonObject
        val autoElem = obj["automation"] ?: obj
        return json.decodeFromJsonElement(autoElem)
    }

internal suspend fun HostApiService.getUnifiedLibraryImpl(
        agentId: String? = null,
        kind: String = "all",
        query: String = "",
        sort: String = "recent",
        limit: Int = 50,
        cursor: String? = null
    ): UnifiedLibraryResponse {
        val params = buildList {
            if (!agentId.isNullOrBlank()) add("agentId=${encodeSegment(agentId)}")
            add("kind=${encodeSegment(kind)}")
            if (query.isNotBlank()) add("q=${encodeSegment(query)}")
            add("sort=${encodeSegment(sort)}")
            add("limit=${limit.coerceIn(1, 200)}")
            if (!cursor.isNullOrBlank()) add("cursor=${encodeSegment(cursor)}")
        }
        return getJson("/local/library?${params.joinToString("&")}")
    }

internal suspend fun HostApiService.listLibraryLinksImpl(agentId: String? = null): List<LibraryLinkItem> {
        val q = if (!agentId.isNullOrBlank()) "?agentId=${encodeSegment(agentId)}" else ""
        return getJson<LibraryLinksResponse>("/local/library/links$q").links
    }

internal suspend fun HostApiService.createLibraryLinkImpl(
        agentId: String,
        url: String,
        title: String = "",
        description: String = ""
    ): LibraryLinkItem {
        val raw = postJsonRaw(
            "/local/library/links",
            buildJsonObject {
                put("agentId", agentId)
                put("url", url)
                if (title.isNotBlank()) put("title", title)
                if (description.isNotBlank()) put("description", description)
            }
        )
        val obj = json.parseToJsonElement(raw).jsonObject
        val elem = obj["link"] ?: obj
        return json.decodeFromJsonElement(elem)
    }

internal suspend fun HostApiService.deleteLibraryLinkImpl(id: String) {
        requestRaw("DELETE", "/local/library/links/${encodeSegment(id)}", null, 20L)
    }

internal suspend fun HostApiService.listLibraryPagesImpl(agentId: String? = null): List<LibraryPageItem> {
        val q = if (!agentId.isNullOrBlank()) "?agentId=${encodeSegment(agentId)}" else ""
        return getJson<LibraryPagesResponse>("/local/library/pages$q").pages
    }

internal suspend fun HostApiService.createLibraryPageImpl(
        agentId: String,
        title: String,
        content: String,
        isPublic: Boolean = false
    ): LibraryPageItem {
        val raw = postJsonRaw(
            "/local/library/pages",
            buildJsonObject {
                put("agentId", agentId)
                put("title", title)
                put("content", content)
                put("public", isPublic)
            }
        )
        val obj = json.parseToJsonElement(raw).jsonObject
        val elem = obj["page"] ?: obj
        return json.decodeFromJsonElement(elem)
    }

internal suspend fun HostApiService.updateLibraryPageImpl(pageId: String, title: String, content: String) {
        requestRaw(
            "PATCH",
            "/local/library/pages/${encodeSegment(pageId)}",
            buildJsonObject {
                put("title", title)
                put("content", content)
            }.toString(),
            20L
        )
    }

internal suspend fun HostApiService.deleteLibraryPageImpl(pageId: String) {
        requestRaw("DELETE", "/local/library/pages/${encodeSegment(pageId)}", null, 20L)
    }

internal suspend fun HostApiService.listCanvasesImpl(agentId: String? = null): List<CanvasItem> {
        val q = if (!agentId.isNullOrBlank()) "?agentId=${encodeSegment(agentId)}" else ""
        return getJson<CanvasesListResponse>("/local/canvases$q").canvases
    }

internal suspend fun HostApiService.getCanvasImpl(canvasId: String): CanvasItem? {
        return getJson<CanvasEnvelope>("/local/canvases/${encodeSegment(canvasId)}").canvas
    }

internal suspend fun HostApiService.setCanvasVisibilityImpl(canvasId: String, visibility: String): CanvasItem? {
        val raw = postJsonRaw(
            "/local/canvases/${encodeSegment(canvasId)}/visibility",
            buildJsonObject { put("visibility", visibility) }
        )
        return runCatching { json.decodeFromString<CanvasEnvelope>(raw).canvas }.getOrNull()
    }

internal suspend fun HostApiService.getSkillDiffImpl(
        skillId: String,
        fromVersion: Int? = null,
        toVersion: Int? = null
    ): SkillDiffResponse {
        val params = buildList {
            if (fromVersion != null) add("fromVersion=$fromVersion")
            if (toVersion != null) add("toVersion=$toVersion")
        }
        val q = if (params.isEmpty()) "" else "?${params.joinToString("&")}"
        return getJson("/local/skills/${encodeSegment(skillId)}/diff$q")
    }

internal suspend fun HostApiService.updateSkillWithVersionImpl(
        skillId: String,
        name: String,
        description: String?,
        content: String,
        expectedVersion: Int?
    ): JsonObject {
        val raw = requestRaw(
            "PUT",
            "/local/skills/${encodeSegment(skillId)}",
            buildJsonObject {
                put("name", name)
                if (description != null) put("description", description)
                put("content", content)
                if (expectedVersion != null) put("expectedVersion", expectedVersion)
            }.toString(),
            30L
        )
        return json.parseToJsonElement(raw).jsonObject
    }

internal suspend fun HostApiService.listSkillReviewsImpl(agentId: String? = null, status: String? = null): List<SkillReviewItem> {
        val params = buildList {
            if (!agentId.isNullOrBlank()) add("agentId=${encodeSegment(agentId)}")
            if (!status.isNullOrBlank()) add("status=${encodeSegment(status)}")
        }
        val q = if (params.isEmpty()) "" else "?${params.joinToString("&")}"
        return getJson<SkillReviewsResponse>("/local/skills/reviews$q").reviews
    }

internal suspend fun HostApiService.approveSkillReviewImpl(reviewId: String): SkillReviewItem? {
        val raw = postJsonRaw("/local/skills/reviews/${encodeSegment(reviewId)}/approve", JsonObject(emptyMap()))
        val obj = runCatching { json.parseToJsonElement(raw).jsonObject }.getOrNull()
        return obj?.get("review")?.let { runCatching { json.decodeFromJsonElement<SkillReviewItem>(it) }.getOrNull() }
    }

internal suspend fun HostApiService.rejectSkillReviewImpl(reviewId: String): SkillReviewItem? {
        val raw = postJsonRaw("/local/skills/reviews/${encodeSegment(reviewId)}/reject", JsonObject(emptyMap()))
        val obj = runCatching { json.parseToJsonElement(raw).jsonObject }.getOrNull()
        return obj?.get("review")?.let { runCatching { json.decodeFromJsonElement<SkillReviewItem>(it) }.getOrNull() }
    }

internal suspend fun HostApiService.listBotTemplatesImpl(): List<BotTemplateItem> {
        return getJson<BotTemplatesResponse>("/local/templates").templates
    }

internal suspend fun HostApiService.exportBotTemplateImpl(
        agentId: String,
        name: String? = null,
        description: String? = null,
        isPublic: Boolean = true
    ): BotTemplateExportResponse {
        return postJson(
            "/local/templates/export",
            buildJsonObject {
                put("agentId", agentId)
                if (!name.isNullOrBlank()) put("name", name)
                if (!description.isNullOrBlank()) put("description", description)
                put("public", isPublic)
            }
        )
    }

internal suspend fun HostApiService.importBotTemplateImpl(
        templateId: String? = null,
        shareId: String? = null,
        templateJson: JsonObject? = null,
        name: String? = null
    ): AgentSummary? {
        val raw = postJsonRaw(
            "/local/templates/import",
            buildJsonObject {
                if (!templateId.isNullOrBlank()) put("templateId", templateId)
                if (!shareId.isNullOrBlank()) put("shareId", shareId)
                if (templateJson != null) put("template", templateJson)
                if (!name.isNullOrBlank()) put("name", name)
            }
        )
        val obj = runCatching { json.parseToJsonElement(raw).jsonObject }.getOrNull()
        return obj?.get("agent")?.let { runCatching { json.decodeFromJsonElement<AgentSummary>(it) }.getOrNull() }
    }

internal suspend fun HostApiService.deleteBotTemplateImpl(templateId: String) {
        requestRaw("DELETE", "/local/templates/${encodeSegment(templateId)}", null, 20L)
    }

internal suspend fun HostApiService.getMainAgentIdImpl(): String? {
        val raw = getRaw("/local/main-agent")
        val obj = runCatching { json.parseToJsonElement(raw).jsonObject }.getOrNull() ?: return null
        return obj["mainAgentId"]?.str?.takeIf { it.isNotBlank() }
    }

internal suspend fun HostApiService.setMainAgentIdImpl(agentId: String?): String? {
        val normalized = agentId?.trim()?.takeIf { it.isNotBlank() }
        return try {
            val raw = requestRaw(
                "PUT",
                "/local/main-agent",
                buildJsonObject {
                    if (normalized == null) put("agentId", JsonNull) else put("agentId", normalized)
                }.toString(),
                20L
            )
            val obj = runCatching { json.parseToJsonElement(raw).jsonObject }.getOrNull() ?: return normalized
            obj["mainAgentId"]?.str?.takeIf { it.isNotBlank() }
        } catch (e: HostHttpException) {
            if (e.statusCode in setOf(404, 405, 501)) {
                val updated = setHostSettings(
                    buildJsonObject {
                        if (normalized == null) put("mainAgentId", JsonNull) else put("mainAgentId", normalized)
                    }
                )
                updated.mainAgentId?.takeIf { it.isNotBlank() } ?: normalized
            } else {
                throw e
            }
        }
    }

internal suspend fun HostApiService.listTraysImpl(): List<TrayItem> {
        return getJson<TraysResponse>("/local/trays").trays
    }

internal suspend fun HostApiService.dismissTrayImpl(trayId: String) {
        postJsonRaw("/local/trays/${encodeSegment(trayId)}/dismiss", JsonObject(emptyMap()))
    }

internal suspend fun HostApiService.clearTraysImpl() {
        requestRaw("DELETE", "/local/trays", null, 20L)
    }

internal suspend fun HostApiService.listThreadsImpl(agentId: String? = null): List<ThreadSummaryItem> {
        val q = if (!agentId.isNullOrBlank()) "?agentId=${encodeSegment(agentId)}" else ""
        return getJson<ThreadsResponse>("/local/threads$q").threads
    }

internal suspend fun HostApiService.markTasksSeenImpl(agentId: String? = null) {
        postJsonRaw(
            "/local/tasks/seen",
            buildJsonObject {
                if (!agentId.isNullOrBlank()) put("agentId", agentId)
            }
        )
    }

internal suspend fun HostApiService.listVaultSecretsImpl(scope: String? = null, agentId: String? = null): List<VaultSecretItem> {
        val params = buildList {
            if (!scope.isNullOrBlank()) add("scope=${encodeSegment(scope)}")
            if (!agentId.isNullOrBlank()) add("agentId=${encodeSegment(agentId)}")
        }
        val q = if (params.isEmpty()) "" else "?${params.joinToString("&")}"
        return getJson<VaultSecretsResponse>("/local/secrets$q").secrets
    }

internal suspend fun HostApiService.createVaultSecretImpl(
        name: String,
        value: String,
        scope: String = "global",
        agentId: String? = null,
        envVarName: String? = null,
        description: String = ""
    ): VaultSecretItem {
        val raw = postJsonRaw(
            "/local/secrets",
            buildJsonObject {
                put("name", name)
                put("value", value)
                put("scope", scope)
                if (scope == "agent" && !agentId.isNullOrBlank()) put("agentId", agentId)
                if (!envVarName.isNullOrBlank()) put("envVarName", envVarName)
                if (description.isNotBlank()) put("description", description)
            }
        )
        val obj = json.parseToJsonElement(raw).jsonObject
        return json.decodeFromJsonElement(obj["secret"] ?: obj)
    }

internal suspend fun HostApiService.updateVaultSecretImpl(
        secretId: String,
        name: String? = null,
        value: String? = null,
        scope: String? = null,
        agentId: String? = null,
        envVarName: String? = null,
        clearEnvVarName: Boolean = false,
        description: String? = null
    ): VaultSecretItem {
        val raw = requestRaw(
            "PATCH",
            "/local/secrets/${encodeSegment(secretId)}",
            buildUpdateVaultSecretPayload(
                name = name,
                value = value,
                scope = scope,
                agentId = agentId,
                envVarName = envVarName,
                clearEnvVarName = clearEnvVarName,
                description = description
            ).toString(),
            20L
        )
        val obj = json.parseToJsonElement(raw).jsonObject
        return json.decodeFromJsonElement(obj["secret"] ?: obj)
    }

internal suspend fun HostApiService.deleteVaultSecretImpl(secretId: String) {
        requestRaw("DELETE", "/local/secrets/${encodeSegment(secretId)}", null, 20L)
    }

internal suspend fun HostApiService.revealVaultSecretImpl(secretId: String): String {
        return postJson<VaultSecretRevealResponse>("/local/secrets/${encodeSegment(secretId)}/reveal", JsonObject(emptyMap())).value
    }
