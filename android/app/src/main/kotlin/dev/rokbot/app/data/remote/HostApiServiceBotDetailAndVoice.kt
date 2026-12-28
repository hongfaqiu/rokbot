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

internal suspend fun HostApiService.getForeverBoxStatusImpl(agentId: String): ForeverBoxStatus {
        return rpc("getForeverBoxStatus", buildJsonObject { put("id", agentId) })
    }

internal suspend fun HostApiService.ensureForeverBoxImpl(agentId: String): ForeverBoxStatus {
        return rpc("ensureForeverBox", buildJsonObject { put("id", agentId) }, timeoutSeconds = 65L)
    }

internal suspend fun HostApiService.getAgentAutomationsImpl(agentId: String): List<AutomationItem> {
        return rpc("getAgentAutomations", buildJsonObject { put("id", agentId) })
    }

internal suspend fun HostApiService.setAgentAutomationEnabledImpl(agentId: String, automationId: String, enabled: Boolean) {
        rpcUnit("setAgentAutomationEnabled", buildJsonObject {
            put("id", agentId)
            put("automationId", automationId)
            put("enabled", enabled)
        })
    }

internal suspend fun HostApiService.runAgentAutomationNowImpl(agentId: String, automationId: String) {
        rpcUnit("runAgentAutomationNow", buildJsonObject {
            put("id", agentId)
            put("automationId", automationId)
        })
    }

internal suspend fun HostApiService.createAgentAutomationImpl(
        agentId: String,
        name: String,
        cron: String = "",
        prompt: String,
        triggerType: String = "cron"
    ): AutomationItem {
        val cleanTrigger = triggerType.trim().lowercase().takeIf { it == "webhook" } ?: "cron"
        return rpc("createAgentAutomation", buildJsonObject {
            put("id", agentId)
            putJsonObject("automation") {
                put("name", name)
                put("triggerType", cleanTrigger)
                put("cron", if (cleanTrigger == "webhook") "" else cron)
                put("prompt", prompt)
                put("enabled", true)
            }
        })
    }

internal suspend fun HostApiService.updateAgentAutomationImpl(
        agentId: String,
        automationId: String,
        name: String? = null,
        cron: String? = null,
        prompt: String? = null,
        enabled: Boolean? = null,
        triggerType: String? = null
    ): AutomationItem {
        val cleanTrigger = triggerType?.trim()?.lowercase()?.takeIf { it == "cron" || it == "webhook" }
        return rpc("updateAgentAutomation", buildJsonObject {
            put("id", agentId)
            putJsonObject("automation") {
                put("id", automationId)
                if (name != null) put("name", name)
                if (cleanTrigger != null) put("triggerType", cleanTrigger)
                if (cron != null) put("cron", if (cleanTrigger == "webhook") "" else cron)
                if (prompt != null) put("prompt", prompt)
                if (enabled != null) put("enabled", enabled)
            }
        })
    }

internal suspend fun HostApiService.getAutomationWebhookCredentialImpl(
        agentId: String,
        automationId: String
    ): AutomationWebhookCredential {
        return rpc("getAutomationWebhookCredential", buildJsonObject {
            put("id", agentId)
            put("automationId", automationId)
        })
    }

internal suspend fun HostApiService.getAutomationRunsImpl(
        agentId: String,
        automationId: String,
        limit: Int = 10
    ): List<RoutineRunRecord> {
        val safeLimit = limit.coerceIn(1, 50)
        val raw = runCatching {
            getRaw("/local/agents/${encodeSegment(agentId)}/automations/${encodeSegment(automationId)}/runs?limit=$safeLimit")
        }.getOrElse { err ->
            if (err is HostHttpException && (err.statusCode == 404 || err.statusCode == 501)) {
                runCatching {
                    rpcRaw("getAgentAutomationRuns", buildJsonObject {
                        put("id", agentId)
                        put("automationId", automationId)
                        put("limit", safeLimit)
                    })
                }.getOrNull() ?: return emptyList()
            } else {
                throw err
            }
        }
        val elem = runCatching { json.parseToJsonElement(raw) }.getOrNull() ?: return emptyList()
        val arr = when (elem) {
            is JsonArray -> elem
            is JsonObject -> (elem["runs"] as? JsonArray)
                ?: (elem["items"] as? JsonArray)
                ?: (elem["history"] as? JsonArray)
                ?: JsonArray(emptyList())
            else -> JsonArray(emptyList())
        }
        return arr.mapNotNull { runCatching { json.decodeFromJsonElement<RoutineRunRecord>(it) }.getOrNull() }
            .take(safeLimit)
    }

internal suspend fun HostApiService.getAgentMemoryImpl(agentId: String): BotMemoryResponse {
        val raw = try {
            getRaw("/local/agents/${encodeSegment(agentId)}/memory")
        } catch (e: HostHttpException) {
            if (e.statusCode == 404 || e.statusCode == 405 || e.statusCode == 501) {
                try {
                    getRaw("/local/memory?agentId=${encodeSegment(agentId)}")
                } catch (e2: HostHttpException) {
                    if (e2.statusCode == 404 || e2.statusCode == 405 || e2.statusCode == 501) {
                        return fallbackMemoryFromContext(agentId)
                    }
                    throw e2
                }
            } else {
                throw e
            }
        }
        val elem = runCatching { json.parseToJsonElement(raw) }.getOrNull() ?: return BotMemoryResponse(agentId = agentId)
        val obj = (elem as? JsonObject) ?: return BotMemoryResponse(agentId = agentId, content = elem.str.orEmpty())
        val target = obj["memory"] as? JsonObject ?: obj
        val decoded = runCatching { json.decodeFromJsonElement<BotMemoryResponse>(target) }
            .getOrElse {
                BotMemoryResponse(
                    agentId = agentId,
                    content = target["content"]?.str ?: target["text"]?.str ?: target["profile"]?.str.orEmpty()
                )
            }
        return decoded.copy(content = decoded.content.ifBlank { decoded.profile })
    }

internal suspend fun HostApiService.fallbackMemoryFromContext(agentId: String): BotMemoryResponse {
        val ctx = runCatching {
            getRaw("/local/context/${encodeSegment(agentId)}?includeItems=true&category=system")
        }.getOrNull() ?: return BotMemoryResponse(agentId = agentId, readOnly = true, source = "context_fallback")
        val extracted = HostApiService.extractMemoryFromContextJson(ctx)
        return BotMemoryResponse(
            agentId = agentId,
            content = extracted,
            readOnly = true,
            source = "context_fallback"
        )
    }

internal suspend fun HostApiService.updateAgentMemoryImpl(agentId: String, content: String): BotMemoryResponse {
        val body = buildJsonObject {
            put("agentId", agentId)
            put("content", content)
        }
        val raw = try {
            requestRaw("PUT", "/local/agents/${encodeSegment(agentId)}/memory", body.toString(), 20L)
        } catch (e: HostHttpException) {
            if (e.statusCode == 404 || e.statusCode == 405 || e.statusCode == 501) {
                try {
                    requestRaw("PUT", "/local/memory", body.toString(), 20L)
                } catch (e2: HostHttpException) {
                    if (e2.statusCode == 404 || e2.statusCode == 405 || e2.statusCode == 501) {
                        throw HostHttpException(
                            e2.statusCode,
                            "当前连接的旧版 Host 暂不支持直接编辑 Bot 记忆，请升级 Host"
                        )
                    }
                    throw e2
                }
            } else {
                throw e
            }
        }
        val elem = runCatching { json.parseToJsonElement(raw) }.getOrNull()
        val target = (elem as? JsonObject)?.let { it["memory"] as? JsonObject ?: it }
        return target?.let { runCatching { json.decodeFromJsonElement<BotMemoryResponse>(it) }.getOrNull() }
            ?: BotMemoryResponse(agentId = agentId, content = content, updatedAtMs = System.currentTimeMillis())
    }

internal suspend fun HostApiService.getSharedUserMemoryImpl(): BotMemoryResponse {
        val raw = getRaw("/local/memory")
        val elem = runCatching { json.parseToJsonElement(raw) }.getOrNull() ?: return BotMemoryResponse()
        val obj = elem as? JsonObject ?: return BotMemoryResponse(content = elem.str.orEmpty())
        val target = obj["memory"] as? JsonObject ?: obj
        val decoded = runCatching { json.decodeFromJsonElement<BotMemoryResponse>(target) }
            .getOrElse { BotMemoryResponse(content = target["content"]?.str ?: target["profile"]?.str.orEmpty()) }
        return decoded.copy(content = decoded.content.ifBlank { decoded.profile })
    }

internal suspend fun HostApiService.updateSharedUserMemoryImpl(content: String): BotMemoryResponse {
        val body = buildJsonObject { put("content", content) }
        val raw = requestRaw("PUT", "/local/memory", body.toString(), 20L)
        val elem = runCatching { json.parseToJsonElement(raw) }.getOrNull()
        val target = (elem as? JsonObject)?.let { it["memory"] as? JsonObject ?: it }
        return target?.let { runCatching { json.decodeFromJsonElement<BotMemoryResponse>(it) }.getOrNull() }
            ?: BotMemoryResponse(content = content, updatedAtMs = System.currentTimeMillis())
    }

internal suspend fun HostApiService.createMemoryItemImpl(
        scope: String = "agent",
        agentId: String? = null,
        category: String = "fact",
        content: String,
        title: String? = null,
        pinned: Boolean = false
    ): BotMemoryEntry {
        val body = buildJsonObject {
            put("scope", scope)
            if (scope == "agent" && !agentId.isNullOrBlank()) put("agentId", agentId)
            put("category", category)
            put("content", content)
            if (!title.isNullOrBlank()) put("title", title)
            put("pinned", pinned)
        }
        val raw = requestRaw("POST", "/local/memory/items", body.toString(), 20L)
        val obj = runCatching { json.parseToJsonElement(raw) }.getOrNull() as? JsonObject
        val target = obj?.get("item") as? JsonObject ?: obj
        return target?.let { runCatching { json.decodeFromJsonElement<BotMemoryEntry>(it) }.getOrNull() }
            ?: throw HostHttpException(500, "Invalid memory item response")
    }

internal suspend fun HostApiService.updateMemoryItemImpl(
        id: String,
        category: String? = null,
        status: String? = null,
        title: String? = null,
        content: String? = null,
        pinned: Boolean? = null
    ): BotMemoryEntry {
        val body = buildUpdateMemoryItemPayload(category, status, title, content, pinned)
        val raw = requestRaw("PATCH", "/local/memory/items/${encodeSegment(id)}", body.toString(), 20L)
        val obj = runCatching { json.parseToJsonElement(raw) }.getOrNull() as? JsonObject
        val target = obj?.get("item") as? JsonObject ?: obj
        return target?.let { runCatching { json.decodeFromJsonElement<BotMemoryEntry>(it) }.getOrNull() }
            ?: throw HostHttpException(500, "Invalid memory item response")
    }

internal suspend fun HostApiService.deleteMemoryItemImpl(id: String) {
        requestRaw("DELETE", "/local/memory/items/${encodeSegment(id)}", null, 20L)
    }

internal suspend fun HostApiService.extractAgentMemoryImpl(agentId: String): MemoryExtractResponse {
        val raw = requestRaw("POST", "/local/agents/${encodeSegment(agentId)}/memory/extract", "{}", 45L)
        val obj = runCatching { json.parseToJsonElement(raw) }.getOrNull()
        return obj?.let { runCatching { json.decodeFromJsonElement<MemoryExtractResponse>(it) }.getOrNull() }
            ?: MemoryExtractResponse(ok = true)
    }

internal suspend fun HostApiService.setAgentMemoryLearnEnabledImpl(agentId: String, enabled: Boolean): Boolean {
        return updateAgentMemoryPolicy(agentId, learnEnabled = enabled).learnEnabled
    }

internal suspend fun HostApiService.updateAgentMemoryPolicyImpl(
        agentId: String,
        learnEnabled: Boolean? = null,
        sharedMemoryAccess: String? = null,
        externalProviderEnabled: Boolean? = null
    ): dev.rokbot.app.data.model.AgentMemoryPolicy {
        val body = buildUpdateAgentMemoryPolicyPayload(learnEnabled, sharedMemoryAccess, externalProviderEnabled)
        val raw = requestRaw("PATCH", "/local/agents/${encodeSegment(agentId)}/memory/settings", body.toString(), 20L)
        val obj = runCatching { json.parseToJsonElement(raw) }.getOrNull() as? JsonObject
        val polObj = obj?.get("policy") as? JsonObject
        if (polObj != null) {
            return runCatching { json.decodeFromJsonElement<dev.rokbot.app.data.model.AgentMemoryPolicy>(polObj) }
                .getOrElse {
                    dev.rokbot.app.data.model.AgentMemoryPolicy(
                        learnEnabled = obj["learnEnabled"]?.jsonPrimitive?.booleanOrNull ?: learnEnabled ?: false,
                        sharedMemoryAccess = sharedMemoryAccess ?: "read_write",
                        externalProviderEnabled = externalProviderEnabled ?: true
                    )
                }
        }
        return dev.rokbot.app.data.model.AgentMemoryPolicy(
            learnEnabled = obj?.get("learnEnabled")?.jsonPrimitive?.booleanOrNull ?: learnEnabled ?: false,
            sharedMemoryAccess = sharedMemoryAccess ?: "read_write",
            externalProviderEnabled = externalProviderEnabled ?: true
        )
    }

internal suspend fun HostApiService.runMemoryDreamImpl(agentId: String? = null): MemoryDreamResponse {
        val body = buildJsonObject {
            put("force", true)
            if (!agentId.isNullOrBlank()) put("agentId", agentId)
        }
        val raw = requestRaw("POST", "/local/memory/dream", body.toString(), 60L)
        val obj = runCatching { json.parseToJsonElement(raw) }.getOrNull()
        return obj?.let { runCatching { json.decodeFromJsonElement<MemoryDreamResponse>(it) }.getOrNull() }
            ?: MemoryDreamResponse(ok = true)
    }

internal suspend fun HostApiService.getAgentExchangeImpl(
        agentId: String,
        peerAgentId: String,
        limit: Int = 60,
        peerName: String = ""
    ): List<TranscriptEntry> {
        val boundedLimit = limit.coerceIn(1, 200)
        val raw = try {
            rpcRaw("getAgentExchange", buildJsonObject {
                put("id", agentId)
                put("agentId", agentId)
                put("peerAgentId", peerAgentId)
                put("limit", boundedLimit)
            })
        } catch (e: HostHttpException) {
            val msg = e.message.orEmpty()
            val isLegacyMissing = e.statusCode in setOf(400, 404, 405, 501) ||
                msg.contains("unknown gateway method", ignoreCase = true) ||
                msg.contains("unknown-method", ignoreCase = true)
            if (!isLegacyMissing) throw e
            return fetchAgentExchangeFromTranscripts(
                agentId = agentId,
                peerAgentId = peerAgentId,
                peerName = peerName,
                limit = boundedLimit
            )
        }
        if (raw.isBlank() || raw.trim() == "null") return emptyList()
        val elem = runCatching { json.parseToJsonElement(raw) }.getOrNull() ?: return emptyList()
        val arr = when (elem) {
            is JsonArray -> elem
            is JsonObject -> (elem["entries"] as? JsonArray)
                ?: (elem["exchange"] as? JsonArray)
                ?: (elem["items"] as? JsonArray)
                ?: (elem["messages"] as? JsonArray)
                ?: JsonArray(emptyList())
            else -> JsonArray(emptyList())
        }
        return arr.mapNotNull { runCatching { json.decodeFromJsonElement<TranscriptEntry>(it) }.getOrNull() }
    }

internal suspend fun HostApiService.fetchTranscriptEntriesForExchange(agentId: String, fetchLimit: Int): List<TranscriptEntry> {
        val tail = runCatching { getAgentTranscriptTail(agentId, limit = fetchLimit).entries }.getOrDefault(emptyList())
        if (tail.isNotEmpty()) return tail
        val window = runCatching { getAgentTranscriptWindow(agentId, limit = fetchLimit).entries }.getOrDefault(emptyList())
        if (window.isNotEmpty()) return window
        return runCatching { getAgentTranscript(agentId).entries }.getOrDefault(emptyList())
    }

internal suspend fun HostApiService.fetchAgentExchangeFromTranscripts(
        agentId: String,
        peerAgentId: String,
        peerName: String,
        limit: Int
    ): List<TranscriptEntry> {
        val fetchLimit = maxOf(limit * 4, 200)
        val selfEntries = fetchTranscriptEntriesForExchange(agentId, fetchLimit)
        val selfMatched = dev.rokbot.app.data.repo.TranscriptNormalizer.filterAgentExchangeEntries(
            entries = selfEntries,
            selfAgentId = agentId,
            peerAgentId = peerAgentId,
            peerName = peerName,
            fromPeerPerspective = false
        )
        if (selfMatched.isNotEmpty()) {
            return selfMatched.takeLast(limit)
        }
        if (peerAgentId.isNotBlank() && peerAgentId != agentId) {
            val peerEntries = fetchTranscriptEntriesForExchange(peerAgentId, maxOf(limit * 3, 150))
            val peerMatched = dev.rokbot.app.data.repo.TranscriptNormalizer.filterAgentExchangeEntries(
                entries = peerEntries,
                selfAgentId = agentId,
                peerAgentId = peerAgentId,
                peerName = peerName,
                fromPeerPerspective = true
            ).map { entry ->
                dev.rokbot.app.data.repo.TranscriptNormalizer.normalizeExchangeEntryFromPeerPerspective(
                    entry = entry,
                    selfAgentId = agentId,
                    peerAgentId = peerAgentId,
                    peerName = peerName
                )
            }
            if (peerMatched.isNotEmpty()) {
                return peerMatched.takeLast(limit)
            }
        }
        return emptyList()
    }

internal suspend fun HostApiService.deleteAgentAutomationImpl(agentId: String, automationId: String) {
        rpcUnit("deleteAgentAutomation", buildJsonObject {
            put("id", agentId)
            put("automationId", automationId)
        })
    }

internal suspend fun HostApiService.getAgentWorkflowsImpl(agentId: String): List<WorkflowItem> {
        return rpc("getAgentWorkflows", buildJsonObject { put("id", agentId) })
    }

internal suspend fun HostApiService.listAgentSkillsImpl(agentId: String): List<SkillItem> {
        val raw = runCatching { getRaw("/local/skills?agentId=${encodeSegment(agentId)}") }.getOrNull()
        if (raw != null) {
            val elem = json.parseToJsonElement(raw)
            val arr = when (elem) {
                is JsonArray -> elem
                is JsonObject -> elem["items"] as? JsonArray ?: elem["skills"] as? JsonArray ?: JsonArray(emptyList())
                else -> JsonArray(emptyList())
            }
            val parsed = arr.mapNotNull { runCatching { json.decodeFromJsonElement<SkillItem>(it) }.getOrNull() }
            if (parsed.isNotEmpty()) return parsed
        }
        val workflows = runCatching { getAgentWorkflows(agentId) }.getOrDefault(emptyList())
        return workflows.map {
            SkillItem(
                id = it.id,
                name = it.name,
                description = it.description,
                publishedByCurrentUser = it.publishedByCurrentUser
            )
        }
    }

internal suspend fun HostApiService.updateSkillContentImpl(agentId: String, skillId: String, name: String, content: String): Boolean {
        val patchOk = runCatching {
            requestRaw("PUT", "/local/skills/${encodeSegment(skillId)}", buildJsonObject {
                put("agentId", agentId)
                put("name", name)
                put("content", content)
            }.toString(), 20L)
        }.isSuccess
        if (patchOk) return true
        return runCatching {
            rpcUnit("createAgentWorkflow", buildJsonObject {
                put("id", agentId)
                put("name", name)
                put("content", content)
            })
        }.isSuccess
    }

internal suspend fun HostApiService.getSkillRevisionsImpl(skillId: String): List<SkillRevision> {
        val raw = runCatching { getRaw("/local/skills/${encodeSegment(skillId)}/revisions") }.getOrNull()
            ?: return emptyList()
        val elem = json.parseToJsonElement(raw)
        val arr = when (elem) {
            is JsonArray -> elem
            is JsonObject -> elem["revisions"] as? JsonArray ?: elem["items"] as? JsonArray ?: JsonArray(emptyList())
            else -> JsonArray(emptyList())
        }
        return arr.mapNotNull { runCatching { json.decodeFromJsonElement<SkillRevision>(it) }.getOrNull() }
    }

internal suspend fun HostApiService.restoreSkillRevisionImpl(skillId: String, revisionId: String): Boolean {
        return runCatching {
            postJsonRaw("/local/skills/${encodeSegment(skillId)}/restore", buildJsonObject {
                put("revisionId", revisionId)
            })
        }.isSuccess
    }

internal suspend fun HostApiService.getModelSummaryImpl(): ModelSummaryResponse {
        return try {
            getJson("/local/model/summary")
        } catch (e: HostHttpException) {
            if (e.statusCode == 404 || e.statusCode == 405 || e.statusCode == 501) {
                val rawResp = getModelConfigRaw() ?: return ModelSummaryResponse(ok = false)
                synthesizeModelSummaryFromLegacy(rawResp, json)
            } else {
                throw e
            }
        }
    }

internal suspend fun HostApiService.refreshModelOAuthImpl(
        profileId: String?,
        providerId: String? = null
    ): Boolean {
        val body = HostApiService.buildRefreshModelOAuthPayload(profileId = profileId, providerId = providerId)
        val raw = postJsonRaw("/local/model/oauth/refresh", body)
        if (raw.isBlank()) return true
        val parsedOk = runCatching {
            json.parseToJsonElement(raw).jsonObject["ok"]?.jsonPrimitive?.booleanOrNull
        }.getOrNull()
        return parsedOk != false
    }

internal suspend fun HostApiService.switchBotModelRouteImpl(
        agentId: String,
        profileId: String?,
        effort: String? = null
    ): SetBotModelRouteResponse {
        val body = buildJsonObject {
            if (profileId.isNullOrBlank()) {
                put("profileId", JsonNull)
            } else {
                put("profileId", profileId)
            }
            if (!effort.isNullOrBlank()) {
                put("effort", effort)
            }
        }
        return try {
            postJson("/local/agents/${encodeSegment(agentId)}/model", body)
        } catch (e: HostHttpException) {
            if (e.statusCode != 404 && e.statusCode != 405 && e.statusCode != 501) throw e
            val rawResp = getModelConfigRaw() ?: throw e
            val currentCfg = rawResp["config"] as? JsonObject ?: rawResp
            val providers = currentCfg["providers"] as? JsonArray ?: JsonArray(emptyList())
            val profiles = currentCfg["profiles"] as? JsonArray ?: JsonArray(emptyList())
            val existingBotRoutes = (currentCfg["botRoutes"] as? JsonObject)?.toMutableMap() ?: mutableMapOf()
            var nextRouteObj: JsonObject? = null
            var nextRouteModel: RouteInfo? = null
            if (profileId.isNullOrBlank()) {
                existingBotRoutes.remove(agentId)
            } else {
                val existing = existingBotRoutes[agentId] as? JsonObject
                val coercedEffort = coerceLegacyEffort(
                    profileId = profileId,
                    requestedEffort = effort ?: existing?.get("effort")?.str,
                    profiles = profiles
                )
                val fallbacks = existing?.get("fallbacks") as? JsonArray ?: JsonArray(emptyList())
                nextRouteObj = buildJsonObject {
                    put("profileId", profileId)
                    put("effort", coercedEffort)
                    put("fallbacks", fallbacks)
                }
                existingBotRoutes[agentId] = nextRouteObj
                nextRouteModel = runCatching { json.decodeFromJsonElement<RouteInfo>(nextRouteObj) }.getOrNull()
            }
            val isMemberScope = rawResp["scope"]?.str.equals("member", ignoreCase = true)
            val saveBody = if (isMemberScope) {
                buildJsonObject { put("botRoutes", JsonObject(existingBotRoutes)) }
            } else {
                buildJsonObject {
                    put("version", currentCfg["version"]?.intVal ?: 1)
                    put("providers", providers)
                    put("profiles", profiles)
                    currentCfg["defaultRoute"]?.let { put("defaultRoute", it) }
                    put("botRoutes", JsonObject(existingBotRoutes))
                    currentCfg["botVoiceRoutes"]?.let { put("botVoiceRoutes", it) }
                    currentCfg["scenarioRoutes"]?.let { put("scenarioRoutes", it) }
                    currentCfg["adaptiveRouting"]?.let { put("adaptiveRouting", it) }
                    if (rawResp["routingMigrated"]?.boolVal == true) {
                        put("migrateLegacyRouting", true)
                    }
                }
            }
            val saved = putJson<JsonElement>("/local/model", saveBody) as? JsonObject
            val rev = (saved?.get("reload") as? JsonObject)?.get("revision")?.str
                ?: (rawResp["reload"] as? JsonObject)?.get("revision")?.str
                ?: "0"
            SetBotModelRouteResponse(
                ok = true,
                agentId = agentId,
                applied = "next_turn",
                wasBusy = false,
                route = nextRouteModel,
                revision = rev
            )
        }
    }

internal suspend fun HostApiService.switchBotVoiceModelRouteImpl(
        agentId: String,
        profileId: String?,
        effort: String? = null
    ): SetBotVoiceModelRouteResponse {
        val body = buildJsonObject {
            if (profileId.isNullOrBlank()) {
                put("profileId", JsonNull)
            } else {
                put("profileId", profileId)
            }
            if (!effort.isNullOrBlank()) {
                put("effort", effort)
            }
        }
        return try {
            postJson("/local/agents/${encodeSegment(agentId)}/voice-model", body)
        } catch (e: HostHttpException) {
            if (e.statusCode != 404 && e.statusCode != 405 && e.statusCode != 501) throw e
            val rawResp = getModelConfigRaw() ?: throw e
            val currentCfg = rawResp["config"] as? JsonObject ?: rawResp
            val providers = currentCfg["providers"] as? JsonArray ?: JsonArray(emptyList())
            val profiles = currentCfg["profiles"] as? JsonArray ?: JsonArray(emptyList())
            val existingVoiceRoutes = (currentCfg["botVoiceRoutes"] as? JsonObject)?.toMutableMap() ?: mutableMapOf()
            var nextRouteObj: JsonObject? = null
            var nextRouteModel: RouteInfo? = null
            if (profileId.isNullOrBlank()) {
                existingVoiceRoutes.remove(agentId)
            } else {
                val existing = existingVoiceRoutes[agentId] as? JsonObject
                val coercedEffort = coerceLegacyEffort(
                    profileId = profileId,
                    requestedEffort = effort ?: existing?.get("effort")?.str,
                    profiles = profiles
                )
                nextRouteObj = buildJsonObject {
                    put("profileId", profileId)
                    put("effort", coercedEffort)
                }
                existingVoiceRoutes[agentId] = nextRouteObj
                nextRouteModel = runCatching { json.decodeFromJsonElement<RouteInfo>(nextRouteObj) }.getOrNull()
            }
            val saveBody = buildJsonObject {
                put("version", currentCfg["version"]?.intVal ?: 1)
                put("providers", providers)
                put("profiles", profiles)
                currentCfg["defaultRoute"]?.let { put("defaultRoute", it) }
                currentCfg["botRoutes"]?.let { put("botRoutes", it) }
                put("botVoiceRoutes", JsonObject(existingVoiceRoutes))
                currentCfg["scenarioRoutes"]?.let { put("scenarioRoutes", it) }
                currentCfg["adaptiveRouting"]?.let { put("adaptiveRouting", it) }
                if (rawResp["routingMigrated"]?.boolVal == true) {
                    put("migrateLegacyRouting", true)
                }
            }
            val saved = putJson<JsonElement>("/local/model", saveBody) as? JsonObject
            val rev = (saved?.get("reload") as? JsonObject)?.get("revision")?.str
                ?: (rawResp["reload"] as? JsonObject)?.get("revision")?.str
                ?: "0"
            SetBotVoiceModelRouteResponse(
                ok = true,
                agentId = agentId,
                route = nextRouteModel,
                revision = rev
            )
        }
    }

internal suspend fun HostApiService.switchDefaultModelRouteImpl(
        profileId: String?,
        effort: String? = null
    ): SetDefaultModelRouteResponse {
        val body = buildJsonObject {
            if (profileId.isNullOrBlank()) {
                put("profileId", JsonNull)
            } else {
                put("profileId", profileId)
            }
            if (!effort.isNullOrBlank()) {
                put("effort", effort)
            }
        }
        return try {
            postJson("/local/model/default-route", body)
        } catch (e: HostHttpException) {
            if (e.statusCode != 404 && e.statusCode != 405 && e.statusCode != 501) throw e
            val rawResp = getModelConfigRaw() ?: throw e
            val currentCfg = rawResp["config"] as? JsonObject ?: rawResp
            val providers = currentCfg["providers"] as? JsonArray ?: JsonArray(emptyList())
            val profiles = currentCfg["profiles"] as? JsonArray ?: JsonArray(emptyList())
            var nextDefaultObj: JsonObject? = null
            var nextDefaultModel: RouteInfo? = null
            if (!profileId.isNullOrBlank()) {
                val existing = currentCfg["defaultRoute"] as? JsonObject
                val coercedEffort = coerceLegacyEffort(
                    profileId = profileId,
                    requestedEffort = effort ?: existing?.get("effort")?.str,
                    profiles = profiles
                )
                val fallbacks = existing?.get("fallbacks") as? JsonArray ?: JsonArray(emptyList())
                nextDefaultObj = buildJsonObject {
                    put("profileId", profileId)
                    put("effort", coercedEffort)
                    put("fallbacks", fallbacks)
                }
                nextDefaultModel = runCatching { json.decodeFromJsonElement<RouteInfo>(nextDefaultObj) }.getOrNull()
            }
            val isMemberScope = rawResp["scope"]?.str.equals("member", ignoreCase = true)
            val saveBody = if (isMemberScope) {
                buildJsonObject {
                    put("userDefaultRoute", nextDefaultObj ?: JsonNull)
                }
            } else {
                buildJsonObject {
                    put("version", currentCfg["version"]?.intVal ?: 1)
                    put("providers", providers)
                    put("profiles", profiles)
                    put("defaultRoute", nextDefaultObj ?: JsonNull)
                    currentCfg["botRoutes"]?.let { put("botRoutes", it) }
                    currentCfg["botVoiceRoutes"]?.let { put("botVoiceRoutes", it) }
                    currentCfg["scenarioRoutes"]?.let { put("scenarioRoutes", it) }
                    currentCfg["adaptiveRouting"]?.let { put("adaptiveRouting", it) }
                    if (rawResp["routingMigrated"]?.boolVal == true) {
                        put("migrateLegacyRouting", true)
                    }
                }
            }
            val saved = putJson<JsonElement>("/local/model", saveBody) as? JsonObject
            val rev = (saved?.get("reload") as? JsonObject)?.get("revision")?.str
                ?: (rawResp["reload"] as? JsonObject)?.get("revision")?.str
                ?: "0"
            SetDefaultModelRouteResponse(
                ok = true,
                defaultRoute = nextDefaultModel,
                revision = rev
            )
        }
    }

internal suspend fun HostApiService.getModelConfigRawImpl(): JsonObject? {
        return runCatching { json.parseToJsonElement(getRaw("/local/model")).jsonObject }.getOrNull()
    }

internal suspend fun HostApiService.setBotModelRouteImpl(agentId: String, profileId: String?, effort: String = "default"): Boolean {
        return runCatching {
            switchBotModelRoute(agentId, profileId, effort)
        }.isSuccess
    }

internal suspend fun HostApiService.getContextInspectionImpl(agentId: String): ContextInspectionResponse {
        return getJson("/local/context/${encodeSegment(agentId)}?includeItems=0")
    }

internal suspend fun HostApiService.compactContextImpl(agentId: String): JsonObject {
        return postJson("/local/context/${encodeSegment(agentId)}/compact", buildJsonObject { put("force", true) })
    }

internal suspend fun HostApiService.getModelConfigImpl(): ModelGetResponse {
        return try {
            getJson("/local/model")
        } catch (e: HostHttpException) {
            if (e.statusCode == 404 || e.statusCode == 405 || e.statusCode == 501) {
                ModelGetResponse(ok = false)
            } else {
                throw e
            }
        }
    }

internal suspend fun HostApiService.getProfileImpl(): ProfileResponse {
        val raw = getRaw("/local/profile")
        val elem = json.parseToJsonElement(raw)
        val target = (elem as? JsonObject)?.get("profile") ?: elem
        return json.decodeFromJsonElement(target)
    }

internal suspend fun HostApiService.updateProfileImpl(
        displayName: String? = null,
        avatarDataUrl: String? = null,
        includeAvatarNull: Boolean = false
    ): ProfileResponse {
        val raw = requestRaw("PUT", "/local/profile", buildJsonObject {
            if (displayName != null) put("displayName", displayName)
            if (avatarDataUrl != null) {
                put("avatarDataUrl", avatarDataUrl)
            } else if (includeAvatarNull) {
                put("avatarDataUrl", JsonNull)
            }
        }.toString(), 30L)
        val elem = json.parseToJsonElement(raw)
        val target = (elem as? JsonObject)?.get("profile") ?: elem
        return json.decodeFromJsonElement(target)
    }

internal suspend fun HostApiService.deleteProfileAvatarImpl(): ProfileResponse {
        return try {
            val raw = requestRaw("DELETE", "/local/profile/avatar", null, 20L)
            val elem = json.parseToJsonElement(raw)
            val target = (elem as? JsonObject)?.get("profile") ?: elem
            json.decodeFromJsonElement(target)
        } catch (e: HostHttpException) {
            if (e.statusCode == 404 || e.statusCode == 405 || e.statusCode == 501) {
                updateProfile(displayName = null, avatarDataUrl = null, includeAvatarNull = true)
            } else {
                throw e
            }
        }
    }

internal suspend fun HostApiService.generateAvatarImpl(prompt: String, agentId: String? = null): AvatarGenerateResponse {
        val trimmed = prompt.trim()
        return postJson<AvatarGenerateResponse>(
            "/local/avatar/generate",
            buildJsonObject {
                put("subject", trimmed)
                put("prompt", trimmed)
                put("aspectRatio", "1:1")
                if (!agentId.isNullOrBlank()) put("agentId", agentId)
            },
            timeoutSeconds = 200L
        ).normalized()
    }

internal suspend fun HostApiService.transcribeAudioImpl(audioBytes: ByteArray, mimeType: String = "audio/wav", language: String? = null): AudioTranscriptionResponse {
        val b64 = Base64.encodeToString(audioBytes, Base64.NO_WRAP)
        return postJson(
            "/local/audio/transcriptions",
            buildJsonObject {
                put("audioBase64", b64)
                put("mimeType", mimeType)
                if (!language.isNullOrBlank()) put("language", language)
            },
            timeoutSeconds = 125L
        )
    }

internal suspend fun HostApiService.synthesizeSpeechImpl(text: String, voiceId: String? = null, agentId: String? = null): Pair<ByteArray, String> =
        withContext(Dispatchers.IO) {
            val base = resolveGatewayUrl()?.trimEnd('/') ?: throw HostHttpException(0, "Not paired")
            val token = tokenProvider?.invoke() ?: Storage.getToken(context) ?: throw HostHttpException(401, "Missing token")
            val payload = buildJsonObject {
                put("text", text)
                if (!voiceId.isNullOrBlank()) put("voiceId", voiceId)
                if (!agentId.isNullOrBlank()) put("agentId", agentId)
            }.toString()
            val req = Request.Builder()
                .url("$base/local/audio/speech")
                .header("Authorization", "Bearer $token")
                .post(payload.toRequestBody(jsonMediaType))
                .build()
            okHttpClient.newBuilder().readTimeout(60, TimeUnit.SECONDS).build().newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) {
                    val errStr = resp.body?.string().orEmpty()
                    throw HostHttpException(resp.code, parseErrorMessage(resp.code, errStr))
                }
                val contentType = resp.header("Content-Type") ?: "audio/mpeg"
                val raw = resp.body?.bytes() ?: ByteArray(0)
                if (contentType.contains("application/json", ignoreCase = true)) {
                    val parsed = json.decodeFromString<AudioSpeechJsonResponse>(String(raw, StandardCharsets.UTF_8))
                    Base64.decode(parsed.audio, Base64.DEFAULT) to parsed.mimeType
                } else {
                    raw to contentType
                }
            }
        }

internal suspend fun HostApiService.createVoiceSessionImpl(
        agentId: String,
        voiceId: String? = null,
        speed: Float? = null,
        incomingCallId: String? = null
    ): VoiceSessionResponse {
        val cleanVoiceId = voiceId?.trim()?.takeIf { it.isNotEmpty() }
        val nonDefaultSpeed = speed?.takeIf { it in 0.5f..2.0f }
        val cleanIncomingId = incomingCallId?.trim()?.takeIf { it.isNotEmpty() }
        return postJson("/local/voice/session", buildJsonObject {
            put("agentId", agentId)
            put("audioProcessing", "native-aec-v1")
            if (cleanIncomingId != null) put("incomingCallId", cleanIncomingId)
            if (cleanVoiceId != null || nonDefaultSpeed != null) {
                putJsonObject("voice") {
                    if (cleanVoiceId != null) put("id", cleanVoiceId)
                    if (nonDefaultSpeed != null) put("speed", nonDefaultSpeed)
                }
            }
        })
    }

internal suspend fun HostApiService.getActiveIncomingCallImpl(): IncomingVoiceCallEvent? {
        val raw = runCatching { requestRaw("GET", "/local/voice/incoming", null, 15L) }.getOrNull() ?: return null
        val root = runCatching { json.parseToJsonElement(raw).jsonObject }.getOrNull() ?: return null
        val obj = root["call"] as? JsonObject ?: return null
        val status = obj["status"]?.jsonPrimitive?.contentOrNull
        if (status != "ringing") return null
        val callId = obj["callId"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() } ?: return null
        val agentId = obj["agentId"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() } ?: return null
        val nowMs = System.currentTimeMillis()
        return IncomingVoiceCallEvent(
            callId = callId,
            agentId = agentId,
            agentName = obj["agentName"]?.jsonPrimitive?.contentOrNull,
            agentTitle = obj["agentTitle"]?.jsonPrimitive?.contentOrNull,
            avatarColor = obj["avatarColor"]?.jsonPrimitive?.contentOrNull,
            avatarShape = obj["avatarShape"]?.jsonPrimitive?.contentOrNull,
            avatarStyle = obj["avatarStyle"]?.jsonPrimitive?.contentOrNull,
            avatarUrl = obj["avatarUrl"]?.jsonPrimitive?.contentOrNull,
            reason = obj["reason"]?.jsonPrimitive?.contentOrNull,
            openingLine = obj["openingLine"]?.jsonPrimitive?.contentOrNull,
            urgent = obj["urgent"]?.jsonPrimitive?.booleanOrNull ?: false,
            createdAtMs = obj["createdAtMs"]?.jsonPrimitive?.longOrNull ?: nowMs,
            expiresAtMs = obj["expiresAtMs"]?.jsonPrimitive?.longOrNull ?: (nowMs + 45_000L)
        )
    }

internal suspend fun HostApiService.respondIncomingCallImpl(callId: String, action: String): Boolean = runCatching {
        requestRaw(
            "POST",
            "/local/voice/incoming/${java.net.URLEncoder.encode(callId, "UTF-8")}/respond",
            buildJsonObject { put("action", action) }.toString(),
            15L
        )
        true
    }.getOrDefault(false)

internal suspend fun HostApiService.getVoiceOptionsImpl(): VoiceOptionsResponse = getJson("/local/voice/options")

internal suspend fun HostApiService.setVoicePreferenceImpl(
        agentId: String,
        voiceId: String?,
        speed: Float?
    ): VoicePreferenceResponse {
        val cleanVoiceId = voiceId?.trim()?.takeIf { it.isNotEmpty() }
        val raw = requestRaw("PUT", "/local/voice/preference", buildJsonObject {
            put("agentId", agentId)
            putJsonObject("voice") {
                if (cleanVoiceId != null) put("id", cleanVoiceId) else put("id", "")
                if (speed != null) put("speed", speed)
            }
        }.toString(), 20L)
        return runCatching { json.decodeFromString<VoicePreferenceResponse>(raw) }
            .getOrDefault(VoicePreferenceResponse(ok = true, applied = false))
    }

internal suspend fun HostApiService.replayVoiceTurnImpl(
        agentId: String,
        speaker: String,
        text: String,
        voiceId: String? = null,
        speed: Float? = null,
        callId: String? = null
    ): VoiceReplayResponse {
        val cleanVoiceId = voiceId?.trim()?.takeIf { it.isNotEmpty() }
        return postJson("/local/voice/replay", buildJsonObject {
            put("agentId", agentId)
            put("speaker", speaker)
            put("text", text.trim())
            if (!callId.isNullOrBlank()) put("callId", callId)
            if (cleanVoiceId != null || speed != null) {
                putJsonObject("voice") {
                    if (cleanVoiceId != null) put("id", cleanVoiceId)
                    if (speed != null) put("speed", speed)
                }
            }
        }, timeoutSeconds = 60L)
    }

internal suspend fun HostApiService.retryVoiceMemoImpl(agentId: String, entryId: String): Boolean {
        val raw = requestRaw("POST", "/local/voice/memo/retry", buildJsonObject {
            put("agentId", agentId)
            put("entryId", entryId)
        }.toString(), 30L)
        return runCatching {
            val obj = json.parseToJsonElement(raw) as? JsonObject
            obj?.get("ok")?.jsonPrimitive?.booleanOrNull ?: true
        }.getOrDefault(true)
    }

internal suspend fun HostApiService.getVoiceCallImpl(
        agentId: String,
        callId: String? = null
    ): VoiceCallRecord? {
        val raw = postJsonRaw("/api/getVoiceCall", buildJsonObject {
            put("id", agentId)
            if (!callId.isNullOrBlank()) put("callId", callId)
        })
        return HostApiService.parseVoiceCallResponse(raw, callId)
    }

internal suspend fun HostApiService.recordVoiceCallImpl(
        agentId: String,
        callId: String? = null,
        startedAtMs: Long,
        endedAtMs: Long,
        durationMs: Long,
        turns: List<VoiceCallTurn> = emptyList(),
        summary: String? = null,
        ending: String? = null
    ): RecordVoiceCallResponse {
        return rpc("recordVoiceCall", buildJsonObject {
            put("id", agentId)
            put("agentId", agentId)
            if (!callId.isNullOrBlank()) put("callId", callId)
            put("startedAtMs", startedAtMs)
            put("endedAtMs", endedAtMs)
            put("durationMs", durationMs)
            if (!summary.isNullOrBlank()) put("summary", summary)
            if (!ending.isNullOrBlank()) put("ending", ending)
            if (turns.isNotEmpty()) {
                putJsonArray("turns") {
                    turns.forEach { t ->
                        addJsonObject {
                            if (t.id.isNotBlank()) put("id", t.id)
                            put("speaker", t.speaker)
                            put("text", t.text)
                            put("atMs", t.effectiveTimestampMs)
                            put("timestampMs", t.effectiveTimestampMs)
                        }
                    }
                }
            }
        })
    }

internal suspend fun HostApiService.submitVoiceCallFeedbackImpl(
        agentId: String,
        callId: String? = null,
        rating: String,
        comment: String? = null,
        durationMs: Long = 0L
    ): Boolean {
        return runCatching {
            postJsonRaw(
                "/local/voice/feedback",
                buildJsonObject {
                    put("agentId", agentId)
                    if (!callId.isNullOrBlank()) put("callId", callId)
                    put("rating", rating)
                    if (!comment.isNullOrBlank()) put("comment", comment.trim())
                    put("durationMs", durationMs)
                }
            )
            true
        }.getOrDefault(false)
    }
