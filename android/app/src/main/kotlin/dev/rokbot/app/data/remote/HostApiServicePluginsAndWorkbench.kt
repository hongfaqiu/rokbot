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

internal suspend fun HostApiService.probeHealthImpl(baseUrl: String): Result<HealthResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val clean = baseUrl.trim().trimEnd('/')
            val req = Request.Builder().url("$clean/health").get().build()
            okHttpClient.newBuilder()
                .connectTimeout(4, TimeUnit.SECONDS)
                .readTimeout(4, TimeUnit.SECONDS)
                .build()
                .newCall(req)
                .execute()
                .use { resp ->
                    val bodyStr = resp.body?.string().orEmpty()
                    if (!resp.isSuccessful) throw HostHttpException(resp.code, parseErrorMessage(resp.code, bodyStr))
                    json.decodeFromString<HealthResponse>(bodyStr)
                }
        }
    }

internal suspend fun HostApiService.listConnectorsImpl(): List<ConnectorInfo> = withContext(Dispatchers.IO) {
        val raw = runCatching { getRaw("/local/connectors") }.getOrNull()
        if (raw != null) {
            val elem = json.parseToJsonElement(raw)
            val arr = when (elem) {
                is JsonArray -> elem
                is JsonObject -> elem["connectors"] as? JsonArray
                    ?: elem["servers"] as? JsonArray
                    ?: elem["items"] as? JsonArray
                    ?: JsonArray(emptyList())
                else -> JsonArray(emptyList())
            }
            return@withContext arr.mapNotNull { runCatching { json.decodeFromJsonElement<ConnectorInfo>(it) }.getOrNull() }
        }
        emptyList()
    }

internal suspend fun HostApiService.listAvailableMcpServersImpl(): List<ConnectorInfo> = withContext(Dispatchers.IO) {
        val raw = runCatching {
            postJsonRaw("/local/mobile-rpc/GetAvailableMcpServers", JsonObject(emptyMap()))
        }.getOrNull() ?: runCatching { rpcRaw("getMcpCatalog", JsonObject(emptyMap())) }.getOrNull()
        if (raw != null) {
            val elem = json.parseToJsonElement(raw)
            val arr = (elem as? JsonObject)?.let {
                it["servers"] as? JsonArray ?: it["connectors"] as? JsonArray ?: it["items"] as? JsonArray
            } ?: (elem as? JsonArray) ?: JsonArray(emptyList())
            return@withContext arr.mapNotNull { runCatching { json.decodeFromJsonElement<ConnectorInfo>(it) }.getOrNull() }
        }
        emptyList()
    }

internal suspend fun HostApiService.installCustomMcpConnectorImpl(
        name: String,
        url: String,
        transport: String = "http",
        description: String = "",
        headersJson: String = ""
    ): Result<ConnectorInfo> = runCatching {
        val body = buildJsonObject {
            put("name", name)
            put("url", url)
            put("transport", transport)
            put("kind", transport)
            if (description.isNotBlank()) put("description", description)
            if (headersJson.isNotBlank()) put("headers", headersJson)
        }
        val raw = runCatching { postJsonRaw("/local/connectors", body) }
            .getOrElse { rpcRaw("installMcpEntry", body) }
        val elem = json.parseToJsonElement(raw)
        val obj = (elem as? JsonObject)?.get("connector") ?: elem
        runCatching { json.decodeFromJsonElement<ConnectorInfo>(obj) }
            .getOrDefault(ConnectorInfo(id = name.lowercase(), name = name, url = url, transport = transport, connected = true, installed = true))
    }

internal suspend fun HostApiService.toggleConnectorEnabledImpl(connectorId: String, enabled: Boolean): Boolean {
        val body = buildJsonObject {
            put("id", connectorId)
            put("connectorId", connectorId)
            put("enabled", enabled)
        }
        return runCatching { postJsonRaw("/local/connectors/${encodeSegment(connectorId)}/toggle", body) }.isSuccess ||
            runCatching { postJsonRaw("/local/mobile-rpc/ToggleMcpServer", body) }.isSuccess
    }

internal suspend fun HostApiService.removeConnectorImpl(connectorId: String): Boolean {
        return runCatching { requestRaw("DELETE", "/local/connectors/${encodeSegment(connectorId)}", null, 20L) }.isSuccess ||
            runCatching { rpcUnit("removeMcpServer", buildJsonObject { put("id", connectorId) }) }.isSuccess
    }

internal suspend fun HostApiService.testConnectorConnectionImpl(connectorId: String, url: String? = null): Result<String> = runCatching {
        val body = buildJsonObject {
            put("id", connectorId)
            put("serverId", connectorId)
            if (!url.isNullOrBlank()) put("url", url)
        }
        val raw = runCatching { postJsonRaw("/local/connectors/${encodeSegment(connectorId)}/test", body) }
            .getOrElse { postJsonRaw("/local/mobile-rpc/CheckHttpMcpStatus", body) }
        val obj = runCatching { json.parseToJsonElement(raw).jsonObject }.getOrNull()
        obj?.get("message")?.str ?: obj?.get("status")?.str ?: "OK"
    }

internal suspend fun HostApiService.listConnectorAccountsImpl(connectorId: String): List<ConnectorAccount> {
        val res: ConnectorAccountsResponse = getJson("/local/connectors/${encodeSegment(connectorId)}/accounts")
        return res.accounts
    }

internal suspend fun HostApiService.addConnectorAccountImpl(
        connectorId: String,
        label: String,
        email: String? = null,
        apiKey: String? = null,
        setDefault: Boolean = false
    ): ConnectorAccount? {
        val res: ConnectorAccountResponse = postJson(
            "/local/connectors/${encodeSegment(connectorId)}/accounts",
            buildJsonObject {
                if (label.isNotBlank()) put("label", label)
                if (!email.isNullOrBlank()) put("email", email)
                if (!apiKey.isNullOrBlank()) put("apiKey", apiKey) else put("demo", true)
                if (setDefault) put("setDefault", true)
            }
        )
        return res.account
    }

internal suspend fun HostApiService.updateConnectorAccountImpl(
        connectorId: String,
        accountId: String,
        label: String? = null,
        makeDefault: Boolean = false
    ): ConnectorAccount? {
        val raw = requestRaw(
            "PATCH",
            "/local/connectors/${encodeSegment(connectorId)}/accounts/${encodeSegment(accountId)}",
            buildJsonObject {
                if (!label.isNullOrBlank()) put("label", label)
                if (makeDefault) put("isDefault", true)
            }.toString(),
            20L
        )
        return runCatching { json.decodeFromString<ConnectorAccountResponse>(raw).account }.getOrNull()
    }

internal suspend fun HostApiService.removeConnectorAccountImpl(connectorId: String, accountId: String) {
        requestRaw(
            "DELETE",
            "/local/connectors/${encodeSegment(connectorId)}/accounts/${encodeSegment(accountId)}",
            null,
            20L
        )
    }

internal suspend fun HostApiService.listConnectorToolsImpl(connectorId: String): List<ConnectorToolItem> {
        val raw = runCatching {
            getRaw("/local/connectors/${encodeSegment(connectorId)}/tools")
        }.getOrNull() ?: runCatching {
            rpcRaw("listMcpServerTools", buildJsonObject { put("serverId", connectorId) })
        }.getOrNull() ?: return emptyList()
        val elem = runCatching { json.parseToJsonElement(raw) }.getOrNull() ?: return emptyList()
        val arr = (elem as? JsonObject)?.let { it["tools"] as? JsonArray ?: it["items"] as? JsonArray }
            ?: (elem as? JsonArray) ?: JsonArray(emptyList())
        return arr.mapNotNull { runCatching { json.decodeFromJsonElement<ConnectorToolItem>(it) }.getOrNull() }
    }

internal suspend fun HostApiService.getBotToolPermissionsImpl(agentId: String): BotToolPermissions {
        val raw = requestRaw(
            "GET",
            "/local/agents/${encodeSegment(agentId)}/tool-permissions",
            null,
            20L
        )
        return HostApiService.decodeBotToolPermissionsResponse(raw, agentId)
            ?: BotToolPermissions(agentId = agentId)
    }

internal suspend fun HostApiService.putBotToolPermissionsImpl(
        agentId: String,
        permissions: BotToolPermissions
    ): BotToolPermissions {
        val body = buildJsonObject {
            put("agentId", agentId)
            put("defaultLevel", permissions.defaultLevel)
            putJsonObject("tools") {
                permissions.tools.forEach { (k, v) -> put(k, v) }
            }
            putJsonObject("connectors") {
                permissions.connectors.forEach { (k, v) -> put(k, v) }
            }
        }
        val raw = requestRaw(
            "PUT",
            "/local/agents/${encodeSegment(agentId)}/tool-permissions",
            body.toString(),
            20L
        )
        return HostApiService.decodeBotToolPermissionsResponse(raw, agentId)
            ?: permissions.copy(agentId = agentId)
    }

internal suspend fun HostApiService.setBotConnectorToolPermissionImpl(
        agentId: String,
        connectorId: String,
        toolName: String,
        permission: String
    ): Boolean {
        val body = buildJsonObject {
            put("agentId", agentId)
            put("serverId", connectorId)
            put("connectorId", connectorId)
            put("toolName", toolName)
            put("permission", permission)
        }
        val primary = runCatching {
            val raw = requestRaw(
                "PUT",
                "/local/agents/${encodeSegment(agentId)}/tool-permissions",
                body.toString(),
                20L
            )
            val parsed = HostApiService.decodeBotToolPermissionsResponse(raw, agentId)
            parsed != null || raw.isBlank()
        }.getOrDefault(false)
        if (primary) return true
        return runCatching { postJsonRaw("/local/mobile-rpc/SetRokBotMcpToolPermissions", body) }.isSuccess ||
            runCatching {
                rpcUnit("toggleMcpToolDisabled", buildJsonObject {
                    put("serverId", connectorId)
                    put("toolName", toolName)
                    put("disabled", permission == "deny")
                })
            }.isSuccess
    }

internal suspend fun HostApiService.getCuaDriverStatusImpl(): CuaDriverStatus {
        val compRaw = runCatching { getRaw("/local/computers") }.getOrNull()
        val compObj = compRaw?.let { runCatching { json.parseToJsonElement(it).jsonObject }.getOrNull() }
        if (compObj != null && (compObj.containsKey("computerControlEnabled") || compObj.containsKey("cuaPluginEnabled"))) {
            val enabled = compObj["computerControlEnabled"]?.boolVal ?: compObj["cuaPluginEnabled"]?.boolVal ?: true
            val list = compObj["computers"] as? JsonArray
            val first = list?.firstOrNull { (it as? JsonObject)?.get("connected")?.boolVal == true } as? JsonObject
                ?: list?.firstOrNull() as? JsonObject
            val mName = first?.get("label")?.str ?: first?.get("hostname")?.str ?: "Desktop"
            val anyConnected = list?.any { (it as? JsonObject)?.get("connected")?.boolVal == true } ?: false
            return CuaDriverStatus(
                available = true,
                installed = true,
                enabled = enabled,
                connected = anyConnected,
                version = "2.0.0",
                machineName = mName,
                capabilities = listOf("cua", "cua-v2", "screen", "input", "accessibility"),
                permissionMode = "ask"
            )
        }
        val raw = runCatching { getRaw("/local/plugins") }.getOrNull() ?: return CuaDriverStatus()
        val elem = runCatching { json.parseToJsonElement(raw).jsonObject }.getOrNull() ?: return CuaDriverStatus()
        val machines = elem["machines"] as? JsonArray ?: return CuaDriverStatus()
        for (m in machines) {
            val mObj = m as? JsonObject ?: continue
            val mName = mObj["hostname"]?.str ?: mObj["machineId"]?.str ?: "Desktop"
            val mConnected = mObj["connected"]?.boolVal ?: false
            val plugins = mObj["plugins"] as? JsonArray ?: continue
            for (p in plugins) {
                val pObj = p as? JsonObject ?: continue
                val id = pObj["id"]?.str.orEmpty()
                if (id == "cua" || id == "cua-driver") {
                    return CuaDriverStatus(
                        available = true,
                        installed = true,
                        enabled = pObj["enabled"]?.boolVal ?: false,
                        connected = mConnected || (pObj["running"]?.boolVal ?: false),
                        version = pObj["version"]?.str.orEmpty(),
                        machineName = mName,
                        capabilities = listOf("screen", "mouse", "keyboard", "windows"),
                        permissionMode = "ask"
                    )
                }
            }
        }
        return CuaDriverStatus(available = true, installed = false, enabled = false, connected = false)
    }

internal suspend fun HostApiService.toggleCuaDriverImpl(enabled: Boolean): Boolean {
        return runCatching {
            patchJsonRaw("/local/computers/cua/settings", buildJsonObject {
                put("enabled", enabled)
            })
        }.isSuccess || runCatching {
            postJsonRaw("/local/plugins/marketplace/toggle", buildJsonObject {
                put("pluginId", "cua-driver")
                put("enabled", enabled)
            })
        }.isSuccess || runCatching {
            postJsonRaw("/local/plugins/marketplace/install", buildJsonObject {
                put("pluginId", "cua-driver")
            })
        }.isSuccess
    }

internal suspend fun HostApiService.updateComputerCuaEnabledImpl(computerId: String, enabled: Boolean): Boolean {
        return runCatching {
            patchJsonRaw("/local/computers/${encodeSegment(computerId)}", buildJsonObject {
                put("cuaEnabled", enabled)
            })
        }.isSuccess
    }

internal suspend fun HostApiService.emergencyStopComputerImpl(computerId: String, reason: String = "android"): Boolean {
        return runCatching {
            postJsonRaw("/local/computers/${encodeSegment(computerId)}/cua/stop", buildJsonObject {
                put("reason", reason)
            })
        }.isSuccess
    }

internal suspend fun HostApiService.captureComputerScreenshotImpl(computerId: String): HostApiService.ComputerScreenshotResult {
        return runCatching {
            val raw = postJsonRaw("/local/computers/${encodeSegment(computerId)}/cua", buildJsonObject {
                put("action", "computer_observe")
                put("format", "jpeg")
                put("quality", 80)
            })
            val obj = json.parseToJsonElement(raw).jsonObject
            val nested = obj["data"] as? JsonObject
            val ok = obj["ok"]?.jsonPrimitive?.booleanOrNull ?: true
            val error = obj["error"]?.jsonPrimitive?.contentOrNull
            val rawDataUrl = obj["dataUrl"]?.jsonPrimitive?.contentOrNull
                ?: nested?.get("dataUrl")?.jsonPrimitive?.contentOrNull
            val b64 = obj["screenshotBase64"]?.jsonPrimitive?.contentOrNull
                ?: nested?.get("screenshotBase64")?.jsonPrimitive?.contentOrNull
                ?: rawDataUrl?.substringAfter(',', missingDelimiterValue = "")?.takeIf { it.isNotBlank() }
            val mime = obj["mimeType"]?.jsonPrimitive?.contentOrNull
                ?: nested?.get("mimeType")?.jsonPrimitive?.contentOrNull
                ?: "image/jpeg"
            val w = obj["width"]?.jsonPrimitive?.intOrNull ?: nested?.get("width")?.jsonPrimitive?.intOrNull
            val h = obj["height"]?.jsonPrimitive?.intOrNull ?: nested?.get("height")?.jsonPrimitive?.intOrNull
            HostApiService.ComputerScreenshotResult(
                ok = ok,
                screenshotBase64 = b64,
                mimeType = mime,
                width = w,
                height = h,
                error = error
            )
        }.getOrElse { err ->
            HostApiService.ComputerScreenshotResult(ok = false, error = err.message)
        }
    }

internal suspend fun HostApiService.testComputerObserveImpl(computerId: String): Boolean =
        captureComputerScreenshot(computerId).ok

internal suspend fun HostApiService.getPluginRuntimeImpl(agentId: String = "main"): PluginRuntimeResponse {
        val cleanAgent = agentId.trim().ifBlank { "main" }
        return getJson("/local/plugins/runtime?agentId=${encodeSegment(cleanAgent)}")
    }

internal suspend fun HostApiService.listPluginMarketplaceImpl(
        query: String = "",
        category: String = "all"
    ): PluginMarketplaceResponse {
        val q = encodeSegment(query.trim())
        val cat = encodeSegment(category.trim().ifBlank { "all" })
        val resp: PluginMarketplaceResponse = getJson("/local/plugins/marketplace?q=$q&category=$cat")
        val hiddenIds = setOf(
            "hello-world",
            "workspace-notes",
            "quick-translate",
            "ui-aurora-theme",
            "prompt-studio",
            "workspace-metrics"
        )
        // Legacy hosts omit `enabled` on marketplace entries and may have stale marketplace caches;
        // merge per-machine state and metadata from /local/plugins.
        val machineStateByPlugin = mutableMapOf<String, Pair<Boolean, String?>>()
        val machineMetaByPlugin = mutableMapOf<String, MarketplacePluginItem>()
        val pluginsRaw = runCatching { getRaw("/local/plugins") }.getOrNull()
        if (!pluginsRaw.isNullOrBlank()) {
            runCatching {
                val root = json.parseToJsonElement(pluginsRaw).jsonObject
                val machines = root["machines"]?.jsonArray.orEmpty()
                for (mEl in machines) {
                    val mObj = mEl as? JsonObject ?: continue
                    val mid = mObj["machineId"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
                    val list = mObj["plugins"]?.jsonArray.orEmpty()
                    for (pEl in list) {
                        val pObj = pEl as? JsonObject ?: continue
                        val pid = pObj["id"]?.jsonPrimitive?.contentOrNull ?: continue
                        if (pid in hiddenIds || pid.startsWith("mcp-") || pid == "cua-driver") continue
                        val pEnabled = pObj["enabled"]?.jsonPrimitive?.booleanOrNull ?: continue
                        val prev = machineStateByPlugin[pid]
                        if (prev == null || (!prev.first && pEnabled)) {
                            machineStateByPlugin[pid] = pEnabled to mid
                        }
                        if (pid !in machineMetaByPlugin) {
                            fun i18nOf(el: JsonElement?, fallback: String): PluginI18nText {
                                return when (el) {
                                    is JsonObject -> PluginI18nText(
                                        zh = el["zh"]?.jsonPrimitive?.contentOrNull ?: el["en"]?.jsonPrimitive?.contentOrNull ?: fallback,
                                        en = el["en"]?.jsonPrimitive?.contentOrNull ?: el["zh"]?.jsonPrimitive?.contentOrNull ?: fallback
                                    )
                                    is JsonPrimitive -> {
                                        val s = el.contentOrNull ?: fallback
                                        PluginI18nText(zh = s, en = s)
                                    }
                                    else -> PluginI18nText(zh = fallback, en = fallback)
                                }
                            }
                            machineMetaByPlugin[pid] = MarketplacePluginItem(
                                id = pid,
                                name = i18nOf(pObj["name"], pid),
                                description = i18nOf(pObj["description"], ""),
                                version = pObj["version"]?.jsonPrimitive?.contentOrNull?.ifBlank { "1.0.0" } ?: "1.0.0",
                                author = pObj["author"]?.jsonPrimitive?.contentOrNull ?: "Community",
                                icon = pObj["icon"]?.jsonPrimitive?.contentOrNull ?: "puzzle",
                                category = pObj["category"]?.jsonPrimitive?.contentOrNull ?: "development",
                                builtin = pObj["builtin"]?.jsonPrimitive?.booleanOrNull ?: false,
                                installed = true,
                                enabled = pEnabled,
                                machineId = mid,
                                hasUi = pObj["ui"] is JsonObject || (pObj["hasUi"]?.jsonPrimitive?.booleanOrNull == true)
                            )
                        }
                    }
                }
            }
        }
        val cleaned = resp.items
            .filterNot { it.id in hiddenIds }
            .map { item ->
                val state = machineStateByPlugin[item.id]
                val effectiveInstalled = item.installed || state != null
                val effectiveEnabled = state?.first ?: item.enabled
                val renamed = if (item.id == "coding-agents") {
                    item.copy(
                        name = PluginI18nText(zh = "编码工作台", en = "Coding Workbench"),
                        description = PluginI18nText(
                            zh = "在本机并行驱动 Codex、Claude Code、Antigravity 编码会话：Git Worktree 隔离、实时流式输出、命令/文件改动审批、行级 Diff 与内置终端，可在手机端接力。",
                            en = "Run local Codex, Claude Code, and Antigravity coding sessions in parallel with Git Worktree isolation, live streaming, command/file approvals, inline diff review, built-in terminal, and mobile handoff."
                        )
                    )
                } else item
                renamed.copy(
                    installed = effectiveInstalled,
                    enabled = effectiveEnabled,
                    machineId = state?.second ?: item.machineId
                )
            }
            .toMutableList()
        val existingIds = cleaned.mapTo(mutableSetOf()) { it.id }
        for ((pid, synthetic) in machineMetaByPlugin) {
            if (pid !in existingIds) {
                val state = machineStateByPlugin[pid]
                cleaned.add(
                    synthetic.copy(
                        enabled = state?.first ?: synthetic.enabled,
                        machineId = state?.second ?: synthetic.machineId
                    )
                )
            }
        }
        return resp.copy(items = cleaned)
    }

internal suspend fun HostApiService.installMarketplacePluginImpl(pluginId: String): PluginMutationResponse {
        return postJson("/local/plugins/marketplace/install", buildJsonObject {
            put("pluginId", pluginId)
        })
    }

internal suspend fun HostApiService.uninstallMarketplacePluginImpl(pluginId: String): PluginMutationResponse {
        return postJson("/local/plugins/marketplace/uninstall", buildJsonObject {
            put("pluginId", pluginId)
        })
    }

internal suspend fun HostApiService.toggleMarketplacePluginImpl(
        pluginId: String,
        enabled: Boolean,
        machineId: String? = null
    ): PluginMutationResponse {
        return postJson("/local/plugins/marketplace/toggle", buildJsonObject {
            put("pluginId", pluginId)
            put("enabled", enabled)
            if (!machineId.isNullOrBlank()) put("machineId", machineId)
        })
    }

internal suspend fun HostApiService.updatePluginConfigImpl(pluginId: String, config: JsonObject): PluginMutationResponse {
        val raw = requestRaw(
            "PATCH",
            "/local/plugins/${encodeSegment(pluginId)}/config",
            buildJsonObject { put("config", config) }.toString(),
            20L
        )
        return json.decodeFromString(raw)
    }

internal suspend fun HostApiService.createCustomPluginImpl(manifest: JsonObject, enabled: Boolean = true): PluginMutationResponse {
        return postJson("/local/plugins/custom", buildJsonObject {
            put("manifest", manifest)
            put("enabled", enabled)
        })
    }

internal suspend fun HostApiService.issuePluginUiTicketImpl(pluginId: String): Pair<String, String>? {
        val raw = runCatching {
            postJsonRaw("/local/plugins/ui-ticket", buildJsonObject {
                put("pluginId", pluginId)
            })
        }.getOrNull() ?: return null
        return runCatching {
            val obj = json.parseToJsonElement(raw).jsonObject
            val ticket = obj["ticket"]?.jsonPrimitive?.contentOrNull.orEmpty()
            val url = obj["uiUrl"]?.jsonPrimitive?.contentOrNull
                ?: obj["url"]?.jsonPrimitive?.contentOrNull
                ?: ""
            if (ticket.isBlank() && url.isBlank()) null else ticket to url
        }.getOrNull()
    }

internal suspend fun HostApiService.executePluginActionImpl(
        pluginId: String,
        actionId: String? = null,
        slotId: String? = null,
        agentId: String? = null,
        payload: JsonObject? = null
    ): PluginActionResult {
        return postJson("/local/plugins/${encodeSegment(pluginId)}/action", buildJsonObject {
            if (!actionId.isNullOrBlank()) put("actionId", actionId)
            if (!slotId.isNullOrBlank()) put("slotId", slotId)
            if (!agentId.isNullOrBlank()) put("agentId", agentId)
            if (payload != null) put("payload", payload)
        })
    }

internal suspend fun HostApiService.listAgyMachinesImpl(): List<AgyMachineInfo> {
        return runCatching {
            val raw = getRaw("/local/plugins/agy-remote/machines")
            val obj = json.parseToJsonElement(raw).jsonObject
            val arr = obj["machines"] as? JsonArray ?: return@runCatching emptyList()
            arr.mapNotNull { runCatching { json.decodeFromJsonElement<AgyMachineInfo>(it) }.getOrNull() }
        }.getOrDefault(emptyList())
    }

internal suspend fun HostApiService.getAgyLanPortsImpl(machineId: String? = null): List<AgyLanPortItem> {
        return runCatching {
            val payload = if (!machineId.isNullOrBlank()) {
                buildJsonObject { put("machineId", machineId) }
            } else null
            val res = executePluginAction(
                pluginId = "agy-remote",
                actionId = "lan.ports",
                payload = payload
            )
            val arr = (res.data as? JsonObject)?.get("ports") as? JsonArray ?: return@runCatching emptyList()
            arr.mapNotNull { runCatching { json.decodeFromJsonElement<AgyLanPortItem>(it) }.getOrNull() }
        }.getOrDefault(emptyList())
    }

internal suspend fun HostApiService.toggleAgyCaffeinateImpl(enabled: Boolean, machineId: String? = null): Boolean {
        val payload = buildJsonObject {
            put("enabled", enabled)
            if (!machineId.isNullOrBlank()) put("machineId", machineId)
        }
        val res = executePluginAction(
            pluginId = "agy-remote",
            actionId = "caffeinate",
            payload = payload
        )
        return (res.data as? JsonObject)?.get("enabled")?.jsonPrimitive?.booleanOrNull ?: enabled
    }

internal suspend fun HostApiService.listWorkbenchProxyMachinesImpl(): List<WorkbenchProxyMachineInfo> {
        return runCatching {
            val raw = getRaw("/local/plugins/coding-workbench/proxy-machines")
            val obj = json.parseToJsonElement(raw).jsonObject
            val arr = obj["machines"] as? JsonArray ?: return emptyList()
            arr.mapNotNull { runCatching { json.decodeFromJsonElement<WorkbenchProxyMachineInfo>(it) }.getOrNull() }
        }.getOrDefault(emptyList())
    }

internal suspend fun HostApiService.listWorkbenchMachinesImpl(): List<WorkbenchMachineInfo> {
        val raw = getRaw("/local/plugins/coding-workbench/machines")
        val obj = json.parseToJsonElement(raw).jsonObject
        val arr = obj["machines"] as? JsonArray ?: return emptyList()
        return arr.mapNotNull { runCatching { json.decodeFromJsonElement<WorkbenchMachineInfo>(it) }.getOrNull() }
    }

internal suspend fun HostApiService.getWorkbenchSnapshotImpl(machineId: String? = null): WorkbenchSnapshot {
        val qs = if (!machineId.isNullOrBlank()) "?machineId=${encodeSegment(machineId)}" else ""
        val raw = getRaw("/local/plugins/coding-workbench/snapshot$qs")
        return json.decodeFromString(raw)
    }

internal suspend fun HostApiService.detectWorkbenchEnginesImpl(machineId: String? = null, force: Boolean = true): List<WorkbenchEngineInfo> {
        val raw = postJsonRaw("/local/plugins/coding-workbench/detect-engines", buildJsonObject {
            put("force", force)
            if (!machineId.isNullOrBlank()) put("machineId", machineId)
        })
        val arr = json.parseToJsonElement(raw).jsonObject["engines"] as? JsonArray ?: return emptyList()
        return arr.mapNotNull { runCatching { json.decodeFromJsonElement<WorkbenchEngineInfo>(it) }.getOrNull() }
    }

internal suspend fun HostApiService.browseWorkbenchDirectoryImpl(path: String? = null, machineId: String? = null): WorkbenchBrowseResult {
        val parts = mutableListOf<String>()
        if (!machineId.isNullOrBlank()) parts.add("machineId=${encodeSegment(machineId)}")
        if (!path.isNullOrBlank()) parts.add("path=${encodeSegment(path)}")
        val qs = if (parts.isEmpty()) "" else "?${parts.joinToString("&")}"
        val raw = getRaw("/local/plugins/coding-workbench/browse$qs")
        return json.decodeFromString(raw)
    }

internal suspend fun HostApiService.addWorkbenchProjectImpl(dirPath: String, machineId: String? = null): WorkbenchProject? {
        val raw = postJsonRaw("/local/plugins/coding-workbench/projects", buildJsonObject {
            put("dirPath", dirPath)
            if (!machineId.isNullOrBlank()) put("machineId", machineId)
        })
        val proj = json.parseToJsonElement(raw).jsonObject["project"] ?: return null
        return runCatching { json.decodeFromJsonElement<WorkbenchProject>(proj) }.getOrNull()
    }

internal suspend fun HostApiService.removeWorkbenchProjectImpl(projectId: String, machineId: String? = null) {
        val qs = if (!machineId.isNullOrBlank()) "?machineId=${encodeSegment(machineId)}" else ""
        requestRaw("DELETE", "/local/plugins/coding-workbench/projects/${encodeSegment(projectId)}$qs", null, 20L)
    }

internal suspend fun HostApiService.createWorkbenchThreadImpl(
        projectId: String,
        title: String? = null,
        engine: String = "codex",
        model: String? = null,
        effort: String? = null,
        permissionMode: String = "acceptEdits",
        useWorktree: Boolean = false,
        machineId: String? = null
    ): WorkbenchThread? {
        val raw = postJsonRaw("/local/plugins/coding-workbench/threads", buildJsonObject {
            put("projectId", projectId)
            put("engine", engine)
            put("permissionMode", permissionMode)
            put("useWorktree", useWorktree)
            if (!title.isNullOrBlank()) put("title", title)
            if (!model.isNullOrBlank()) put("model", model)
            if (!effort.isNullOrBlank()) put("effort", effort)
            if (!machineId.isNullOrBlank()) put("machineId", machineId)
        })
        val thread = json.parseToJsonElement(raw).jsonObject["thread"] ?: return null
        return runCatching { json.decodeFromJsonElement<WorkbenchThread>(thread) }.getOrNull()
    }

internal suspend fun HostApiService.deleteWorkbenchThreadImpl(threadId: String, machineId: String? = null) {
        val qs = if (!machineId.isNullOrBlank()) "?machineId=${encodeSegment(machineId)}" else ""
        requestRaw("DELETE", "/local/plugins/coding-workbench/threads/${encodeSegment(threadId)}$qs", null, 20L)
    }

internal suspend fun HostApiService.sendWorkbenchTurnImpl(
        threadId: String,
        prompt: String,
        engine: String,
        model: String? = null,
        effort: String? = null,
        permissionMode: String,
        machineId: String? = null
    ) {
        postJsonRaw("/local/plugins/coding-workbench/threads/${encodeSegment(threadId)}/turn", buildJsonObject {
            put("prompt", prompt)
            put("engine", engine)
            put("permissionMode", permissionMode)
            if (!model.isNullOrBlank()) put("model", model)
            if (!effort.isNullOrBlank()) put("effort", effort)
            if (!machineId.isNullOrBlank()) put("machineId", machineId)
        })
    }

internal suspend fun HostApiService.interruptWorkbenchThreadImpl(threadId: String, machineId: String? = null) {
        postJsonRaw("/local/plugins/coding-workbench/threads/${encodeSegment(threadId)}/interrupt", buildJsonObject {
            if (!machineId.isNullOrBlank()) put("machineId", machineId)
        })
    }

internal suspend fun HostApiService.resolveWorkbenchApprovalImpl(
        approvalId: String,
        decision: String,
        machineId: String? = null
    ): Boolean {
        val raw = postJsonRaw("/local/plugins/coding-workbench/approvals/${encodeSegment(approvalId)}", buildJsonObject {
            put("decision", decision)
            if (!machineId.isNullOrBlank()) put("machineId", machineId)
        })
        return json.parseToJsonElement(raw).jsonObject["resolved"]?.jsonPrimitive?.booleanOrNull ?: false
    }

internal suspend fun HostApiService.getWorkbenchDiffImpl(threadId: String, machineId: String? = null): List<WorkbenchDiffFile> {
        val qs = if (!machineId.isNullOrBlank()) "?machineId=${encodeSegment(machineId)}" else ""
        val raw = getRaw("/local/plugins/coding-workbench/threads/${encodeSegment(threadId)}/diff$qs")
        val arr = json.parseToJsonElement(raw).jsonObject["diffs"] as? JsonArray ?: return emptyList()
        return arr.mapNotNull { runCatching { json.decodeFromJsonElement<WorkbenchDiffFile>(it) }.getOrNull() }
    }

internal suspend fun HostApiService.discardWorkbenchFileImpl(
        threadId: String,
        filePath: String,
        machineId: String? = null
    ): List<WorkbenchDiffFile> {
        val raw = postJsonRaw("/local/plugins/coding-workbench/threads/${encodeSegment(threadId)}/discard", buildJsonObject {
            put("filePath", filePath)
            if (!machineId.isNullOrBlank()) put("machineId", machineId)
        })
        val arr = json.parseToJsonElement(raw).jsonObject["diffs"] as? JsonArray ?: return emptyList()
        return arr.mapNotNull { runCatching { json.decodeFromJsonElement<WorkbenchDiffFile>(it) }.getOrNull() }
    }

internal suspend fun HostApiService.commitWorkbenchImpl(threadId: String, message: String, machineId: String? = null): String {
        val raw = postJsonRaw("/local/plugins/coding-workbench/threads/${encodeSegment(threadId)}/commit", buildJsonObject {
            put("message", message)
            if (!machineId.isNullOrBlank()) put("machineId", machineId)
        })
        return json.parseToJsonElement(raw).jsonObject["commit"]?.jsonPrimitive?.contentOrNull.orEmpty()
    }

internal suspend fun HostApiService.runWorkbenchCommandImpl(
        threadId: String,
        command: String,
        machineId: String? = null
    ): WorkbenchItem? {
        val raw = postJsonRaw("/local/plugins/coding-workbench/threads/${encodeSegment(threadId)}/command", buildJsonObject {
            put("command", command)
            if (!machineId.isNullOrBlank()) put("machineId", machineId)
        })
        val itemEl = json.parseToJsonElement(raw).jsonObject["item"] ?: return null
        return runCatching { json.decodeFromJsonElement<WorkbenchItem>(itemEl) }.getOrNull()
    }

internal fun HostApiService.streamWorkbenchEventsImpl(machineId: String? = null): kotlinx.coroutines.flow.Flow<WorkbenchEvent> =
        kotlinx.coroutines.flow.callbackFlow {
            val base = resolveGatewayUrl(forceRefresh = false)?.trimEnd('/')
            val token = tokenProvider?.invoke() ?: Storage.getToken(context)
            if (base.isNullOrBlank() || token.isNullOrBlank()) {
                close()
                return@callbackFlow
            }
            val qs = if (!machineId.isNullOrBlank()) "?machineId=${encodeSegment(machineId)}" else ""
            val sseClient = okHttpClient.newBuilder().readTimeout(0, TimeUnit.SECONDS).build()
            val req = Request.Builder()
                .url("$base/local/plugins/coding-workbench/events$qs")
                .header("Authorization", "Bearer $token")
                .header("Accept", "text/event-stream")
                .get()
                .build()
            val call = sseClient.newCall(req)
            val thread = Thread {
                try {
                    call.execute().use { resp ->
                        if (!resp.isSuccessful) {
                            close()
                            return@use
                        }
                        val source = resp.body?.source() ?: run {
                            close()
                            return@use
                        }
                        val parser = SseLineParser()
                        while (!call.isCanceled()) {
                            val line = source.readUtf8Line() ?: break
                            val out = parser.feedLine(line)
                            if (out is SseParserOutput.Frame) {
                                val f = out.frame
                                if (f.event == null || f.event == "workbench") {
                                    runCatching {
                                        val obj = json.parseToJsonElement(f.data).jsonObject
                                        val evEl = obj["event"] ?: return@runCatching
                                        val ev = json.decodeFromJsonElement<WorkbenchEvent>(evEl)
                                        trySend(ev)
                                    }
                                }
                            }
                        }
                    }
                } catch (_: Throwable) {
                    // closed or cancelled
                } finally {
                    close()
                }
            }
            thread.isDaemon = true
            thread.start()
            awaitClose {
                call.cancel()
            }
        }

internal suspend fun HostApiService.listPluginRegistriesImpl(): List<PluginRegistryItem> {
        val raw = getRaw("/local/plugins/marketplace/registries")
        val obj = json.parseToJsonElement(raw).jsonObject
        val arr = obj["registries"] as? JsonArray ?: JsonArray(emptyList())
        return arr.mapNotNull { runCatching { json.decodeFromJsonElement<PluginRegistryItem>(it) }.getOrNull() }
    }

internal suspend fun HostApiService.addPluginRegistryImpl(url: String, name: String): List<PluginRegistryItem> {
        val raw = postJsonRaw("/local/plugins/marketplace/registries", buildJsonObject {
            put("url", url.trim())
            put("name", name.trim().ifBlank { "Custom" })
        })
        val obj = json.parseToJsonElement(raw).jsonObject
        val arr = obj["registries"] as? JsonArray ?: JsonArray(emptyList())
        return arr.mapNotNull { runCatching { json.decodeFromJsonElement<PluginRegistryItem>(it) }.getOrNull() }
    }

internal suspend fun HostApiService.removePluginRegistryImpl(url: String): List<PluginRegistryItem> {
        val raw = postJsonRaw("/local/plugins/marketplace/registries/remove", buildJsonObject {
            put("url", url)
        })
        val obj = json.parseToJsonElement(raw).jsonObject
        val arr = obj["registries"] as? JsonArray ?: JsonArray(emptyList())
        return arr.mapNotNull { runCatching { json.decodeFromJsonElement<PluginRegistryItem>(it) }.getOrNull() }
    }

internal suspend fun HostApiService.getUpdatesOverviewImpl(refresh: Boolean = false): AdminUpdatesOverviewResponse {
        val path = if (refresh) "/local/updates/overview?refresh=1" else "/local/updates/overview"
        val raw = getRaw(path)
        return json.decodeFromString(raw)
    }

internal suspend fun HostApiService.applyHostUpdateImpl(): RemoteUpdateActionResponse {
        return postJson("/local/updates/apply-host", buildJsonObject { })
    }

internal suspend fun HostApiService.applyWebUpdateImpl(): RemoteUpdateActionResponse {
        return postJson("/local/updates/apply-web", buildJsonObject { })
    }

internal suspend fun HostApiService.applyComputerUpdateImpl(
        computerId: String,
        targetVersion: String? = null
    ): RemoteUpdateActionResponse {
        return postJson(
            "/local/updates/computers/${encodeSegment(computerId)}/apply",
            buildJsonObject {
                if (!targetVersion.isNullOrBlank()) put("targetVersion", targetVersion)
                put("autoRestart", true)
            }
        )
    }
