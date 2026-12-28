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

data class StreamRequestSpec(
    val url: String,
    val headers: Map<String, String> = emptyMap()
)

class HostHttpException(
    val statusCode: Int,
    override val message: String
) : IOException("HTTP $statusCode: $message") {
    val isPermanentClientError: Boolean
        get() = statusCode in setOf(400, 403, 404, 413)
    val isUnauthorized: Boolean
        get() = statusCode == 401
}

internal fun isHttpGatewayUrl(url: String?): Boolean {
    val clean = url?.trim()?.takeIf { it.isNotEmpty() } ?: return false
    return clean.startsWith("http://", ignoreCase = true) ||
        clean.startsWith("https://", ignoreCase = true)
}

internal fun buildUpdateMemoryItemPayload(
    category: String? = null,
    status: String? = null,
    title: String? = null,
    content: String? = null,
    pinned: Boolean? = null
): JsonObject = buildJsonObject {
    if (!category.isNullOrBlank()) put("category", category)
    if (!status.isNullOrBlank()) put("status", status)
    if (title != null) put("title", title)
    if (content != null) put("content", content)
    if (pinned != null) put("pinned", pinned)
}

internal fun buildUpdateAgentMemoryPolicyPayload(
    learnEnabled: Boolean? = null,
    sharedMemoryAccess: String? = null,
    externalProviderEnabled: Boolean? = null
): JsonObject = buildJsonObject {
    if (learnEnabled != null) put("learnEnabled", learnEnabled)
    if (!sharedMemoryAccess.isNullOrBlank()) put("sharedMemoryAccess", sharedMemoryAccess)
    if (externalProviderEnabled != null) put("externalProviderEnabled", externalProviderEnabled)
}

internal fun buildUpdateVaultSecretPayload(
    name: String? = null,
    value: String? = null,
    scope: String? = null,
    agentId: String? = null,
    envVarName: String? = null,
    clearEnvVarName: Boolean = false,
    description: String? = null
): JsonObject = buildJsonObject {
    if (name != null) put("name", name)
    if (!value.isNullOrEmpty()) put("value", value)
    if (scope != null) {
        put("scope", scope)
        if (scope == "global") put("agentId", JsonNull)
    }
    if (scope != "global" && agentId != null) put("agentId", agentId)
    if (clearEnvVarName || (envVarName != null && envVarName.isBlank())) {
        put("envVarName", JsonNull)
    } else if (envVarName != null) {
        put("envVarName", envVarName.trim())
    }
    if (description != null) put("description", description)
}

internal fun buildResolveApprovalRpc(
    agentId: String,
    entryId: String,
    approvalType: String,
    decision: String,
    requestId: String? = null,
    extraPayload: JsonObject? = null
): Pair<String, JsonObject> {
    val effectiveRequestId = requestId?.takeIf { it.isNotBlank() }
        ?: extraPayload?.get("requestId")?.str?.takeIf { it.isNotBlank() }
        ?: entryId
    val method = when (approvalType) {
        "credential-request" -> "resolveCredentialRequest"
        "local-tool-permission" -> "resolveLocalToolPermission"
        "connector-grant" -> "resolveConnectorGrant"
        "virtual-card-approval" -> "resolveVirtualCardApproval"
        "x-money-challenge" -> "resolveXMoneyChallenge"
        else -> "resolveAutoReviewApproval"
    }
    val mappedDecision = when (method) {
        "resolveAutoReviewApproval" -> when (decision) {
            "allow-once" -> "allow"
            else -> decision
        }
        "resolveLocalToolPermission",
        "resolveConnectorGrant",
        "resolveVirtualCardApproval" -> when (decision) {
            "allow" -> "allow-once"
            else -> decision
        }
        else -> decision
    }
    val legacyResolution = when (method) {
        "resolveAutoReviewApproval" -> when (decision) {
            "deny", "denied" -> "denied"
            "always" -> "always"
            else -> "approved"
        }
        "resolveLocalToolPermission" -> when (decision) {
            "allow", "allow-once" -> "allow-once"
            "deny", "denied" -> "deny"
            "always" -> "always"
            "never" -> "never"
            else -> "allow-once"
        }
        "resolveConnectorGrant" -> when (decision) {
            "deny", "denied", "skipped" -> "skipped"
            "always", "always_this_bot" -> "always_this_bot"
            "always_all_team_bots" -> "always_all_team_bots"
            else -> "allowed"
        }
        "resolveVirtualCardApproval" -> when (decision) {
            "deny", "denied" -> "denied"
            "failed" -> "failed"
            "expired" -> "expired"
            else -> "approved"
        }
        "resolveCredentialRequest" -> when (decision) {
            "deny", "denied" -> "denied"
            else -> "approved"
        }
        else -> if (decision == "deny" || decision == "denied") "denied" else "approved"
    }
    val payload = buildJsonObject {
        put("agentId", agentId)
        put("entryId", entryId)
        put("requestId", effectiveRequestId)
        put("decision", mappedDecision)
        put("resolution", legacyResolution)
        extraPayload?.forEach { (k, v) ->
            if (k != "agentId" && k != "entryId" && k != "requestId" && k != "decision" && k != "resolution") {
                put(k, v)
            }
        }
    }
    return method to payload
}

internal fun synthesizeModelSummaryFromLegacy(
    rawResp: JsonObject,
    json: Json = Json { ignoreUnknownKeys = true; isLenient = true; coerceInputValues = true }
): ModelSummaryResponse {
    val cfg = rawResp["config"] as? JsonObject ?: rawResp
    val providersArr = cfg["providers"] as? JsonArray ?: JsonArray(emptyList())
    val profilesArr = cfg["profiles"] as? JsonArray ?: JsonArray(emptyList())
    val providerById = mutableMapOf<String, JsonObject>()
    providersArr.forEach { elem ->
        val obj = elem as? JsonObject ?: return@forEach
        val pid = obj["id"]?.str?.takeIf { it.isNotBlank() } ?: return@forEach
        providerById[pid] = obj
    }
    val summaryProfiles = profilesArr.mapNotNull { elem ->
        val p = elem as? JsonObject ?: return@mapNotNull null
        val id = p["id"]?.str?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
        val providerId = p["providerId"]?.str.orEmpty()
        val model = p["model"]?.str.orEmpty()
        val name = p["name"]?.str?.takeIf { it.isNotBlank() } ?: model.ifBlank { id }
        val prov = providerById[providerId]
        val efforts = (p["efforts"] as? JsonArray)
            ?.mapNotNull { (it as? JsonPrimitive)?.content?.takeIf { s -> s.isNotBlank() } }
            ?: emptyList()
        ModelSummaryProfile(
            id = id,
            name = name,
            providerId = providerId,
            providerName = prov?.get("name")?.str?.takeIf { it.isNotBlank() } ?: providerId,
            model = model,
            authType = prov?.get("authType")?.str?.takeIf { it.isNotBlank() } ?: "api-key",
            accountLabel = prov?.get("accountLabel")?.str,
            oauthStatus = prov?.get("oauthStatus")?.str,
            oauthExpiresAtMs = prov?.get("oauthExpiresAtMs")?.longVal,
            efforts = efforts,
            contextWindowTokens = p["contextWindowTokens"]?.intVal,
            summaryThresholdTokens = p["summaryThresholdTokens"]?.intVal
        )
    }
    val defaultRoute = (cfg["defaultRoute"] as? JsonObject)?.let {
        runCatching { json.decodeFromJsonElement<RouteInfo>(it) }.getOrNull()
    }
    val botRoutes = mutableMapOf<String, RouteInfo>()
    (cfg["botRoutes"] as? JsonObject)?.forEach { (agentId, routeElem) ->
        val routeObj = routeElem as? JsonObject ?: return@forEach
        runCatching { json.decodeFromJsonElement<RouteInfo>(routeObj) }.getOrNull()?.let {
            botRoutes[agentId] = it
        }
    }
    val voiceCallRoute = ((cfg["scenarioRoutes"] as? JsonObject)?.get("voiceCall") as? JsonObject)?.let {
        runCatching { json.decodeFromJsonElement<RouteInfo>(it) }.getOrNull()
    }
    val botVoiceRoutes = mutableMapOf<String, RouteInfo>()
    (cfg["botVoiceRoutes"] as? JsonObject)?.forEach { (agentId, routeElem) ->
        val routeObj = routeElem as? JsonObject ?: return@forEach
        runCatching { json.decodeFromJsonElement<RouteInfo>(routeObj) }.getOrNull()?.let {
            botVoiceRoutes[agentId] = it
        }
    }
    val revision = (rawResp["reload"] as? JsonObject)?.get("revision")?.str ?: "0"
    val canConfigure = rawResp["canConfigureModel"]?.boolVal ?: false
    val okFlag = rawResp["ok"]?.boolVal ?: true
    return ModelSummaryResponse(
        ok = okFlag,
        revision = revision,
        defaultRoute = defaultRoute,
        botRoutes = botRoutes,
        voiceCallRoute = voiceCallRoute,
        botVoiceRoutes = botVoiceRoutes,
        profiles = summaryProfiles,
        canEditDefaultRoute = canConfigure
    )
}

internal fun coerceLegacyEffort(
    profileId: String,
    requestedEffort: String?,
    profiles: JsonArray
): String {
    val valid = profiles
        .firstOrNull { (it as? JsonObject)?.get("id")?.str == profileId }
        ?.let { (it as? JsonObject)?.get("efforts") as? JsonArray }
        ?.mapNotNull { (it as? JsonPrimitive)?.content?.takeIf { s -> s.isNotBlank() } }
        ?.toSet()
        .orEmpty()
    val candidate = requestedEffort?.trim().orEmpty()
    return if (candidate.isNotEmpty() && (candidate == "default" || valid.isEmpty() || candidate in valid)) {
        candidate
    } else {
        "default"
    }
}
