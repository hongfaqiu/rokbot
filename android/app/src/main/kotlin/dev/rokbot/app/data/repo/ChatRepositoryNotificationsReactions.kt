package dev.rokbot.app.data.repo

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import androidx.compose.runtime.Immutable
import dev.rokbot.app.RokBotApp
import dev.rokbot.app.RokBotStatusWidgetProvider
import dev.rokbot.app.widget.RokBotSmartWidgetUpdater
import dev.rokbot.app.widget.WidgetDeckContextDetector
import dev.rokbot.app.widget.WidgetDeckLocalBuilder
import dev.rokbot.app.widget.WidgetDeckRefreshScheduler
import dev.rokbot.app.widget.WidgetDeckSnapshot
import dev.rokbot.app.widget.WidgetDeckStore
import dev.rokbot.app.data.local.*
import dev.rokbot.app.data.model.*
import dev.rokbot.app.data.remote.*
import dev.rokbot.app.ui.theme.PluginThemeTokenBridge
import dev.rokbot.design.tokens.BotAvatarStyle
import dev.rokbot.nativeapp.AppContextHolder
import dev.rokbot.nativeapp.AppUpdater
import dev.rokbot.nativeapp.ConnectionHistory
import dev.rokbot.nativeapp.HostApiClient
import dev.rokbot.nativeapp.HostProfile
import dev.rokbot.nativeapp.Localize
import dev.rokbot.nativeapp.NotificationService
import dev.rokbot.nativeapp.PushManager
import dev.rokbot.nativeapp.RokBotAvatarManager
import dev.rokbot.nativeapp.Storage
import dev.rokbot.nativeapp.TailcatManager
import dev.rokbot.nativeapp.UiChrome
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.*
import java.io.InputStream
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.time.Instant
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicLong
import javax.net.ssl.SSLException
import kotlin.math.min

internal fun ChatRepository.localNotifOverrideKey(hostId: String): String =
    "local_notif_enabled_override_${hostId.ifBlank { "default" }}"


internal fun ChatRepository.localNotificationOverride(hostId: String = currentHostId): Boolean? {
    return when (runCatching { Storage.getStringPref(context, localNotifOverrideKey(hostId), "") }.getOrDefault("")) {
        "1" -> true
        "0" -> false
        else -> null
    }
}


internal fun ChatRepository.saveLocalNotificationOverride(enabled: Boolean?, hostId: String = currentHostId) {
    val encoded = when (enabled) {
        true -> "1"
        false -> "0"
        null -> ""
    }
    runCatching { Storage.setStringPref(context, localNotifOverrideKey(hostId), encoded) }
}


internal fun ChatRepository.syncLocalNotificationPreferenceImpl(enabled: Boolean) {
    saveLocalNotificationOverride(enabled)
    runCatching { Storage.setBackgroundNotificationsEnabled(context, enabled) }
    _homeState.update {
        it.copy(hostSettings = it.hostSettings.copy(notifications = NotificationsSettings(isEnabled = enabled)))
    }
    scheduleHomeSnapshotSave()
}


internal suspend fun ChatRepository.setGlobalNotificationsEnabledImpl(enabled: Boolean): HostSettings {
    val before = _homeState.value.hostSettings
    val beforeOverride = localNotificationOverride()
    val beforeBg = runCatching { Storage.isBackgroundNotificationsEnabled(context) }.getOrDefault(true)
    saveLocalNotificationOverride(enabled)
    runCatching { Storage.setBackgroundNotificationsEnabled(context, enabled) }
    val optimistic = before.copy(notifications = NotificationsSettings(isEnabled = enabled))
    _homeState.update { it.copy(hostSettings = optimistic) }
    scheduleHomeSnapshotSave()
    runCatching { NotificationService.sync(context, enabled) }
    return try {
        val updated = api.setHostSettings(buildJsonObject {
            putJsonObject("notifications") { put("isEnabled", enabled) }
        })
        val reconciled = if (updated.notifications.isEnabled == enabled) {
            // Host persisted the change natively; clear the local compatibility override.
            saveLocalNotificationOverride(null)
            updated
        } else {
            // Some legacy/member Hosts echo a stale desktop-notification flag; keep user intent locally.
            updated.copy(notifications = NotificationsSettings(isEnabled = enabled))
        }
        _homeState.update { it.copy(hostSettings = reconciled) }
        scheduleHomeSnapshotSave()
        reconciled
    } catch (e: HostHttpException) {
        if (e.statusCode in setOf(400, 403, 404, 405, 501)) {
            // Legacy Host rejects or forbids host-level notifications patch: keep local Android notification state cleanly.
            optimistic
        } else {
            saveLocalNotificationOverride(beforeOverride)
            runCatching { Storage.setBackgroundNotificationsEnabled(context, beforeBg) }
            _homeState.update { it.copy(hostSettings = before) }
            scheduleHomeSnapshotSave()
            runCatching { NotificationService.sync(context, true) }
            throw e
        }
    } catch (e: Throwable) {
        saveLocalNotificationOverride(beforeOverride)
        runCatching { Storage.setBackgroundNotificationsEnabled(context, beforeBg) }
        _homeState.update { it.copy(hostSettings = before) }
        scheduleHomeSnapshotSave()
        runCatching { NotificationService.sync(context, true) }
        throw e
    }
}


internal suspend fun ChatRepository.refreshNotificationsImpl() {
    val list = api.getNotifications()
    _homeState.update { it.copy(notifications = list) }
}


internal suspend fun ChatRepository.markNotificationsReadAllImpl() {
    markAllNotificationsRead()
    runCatching { api.markNotificationsReadAll() }
}


internal suspend fun ChatRepository.clearNotificationsImpl(): Int {
    val before = _homeState.value
    markAllNotificationsRead()
    _homeState.update { it.copy(notifications = emptyList(), unreadNotificationCount = 0) }
    return try {
        api.deleteNotifications()
    } catch (e: Throwable) {
        _homeState.update { it.copy(notifications = before.notifications, unreadNotificationCount = before.unreadNotificationCount) }
        throw e
    }
}


internal suspend fun ChatRepository.sendTestNotificationImpl(agentId: String?) {
    api.sendTestPush(agentId)
}


internal fun ChatRepository.currentUserIdImpl(): String =
    Storage.getAccountUserId(context)?.takeIf { it.isNotBlank() } ?: "me"

/**
 * Optimistically toggles the current user's [emoji] reaction on [entryId], syncs through
 * `reactToMessage`, and rolls back on failure. A later SSE `transcript` `updated` frame carrying
 * the persisted entry reconciles the final state.
 */


internal suspend fun ChatRepository.toggleReactionImpl(agentId: String, entryId: String, emoji: String): Result<Map<String, List<String>>> {
    val uid = currentUserId()
    val previous: Map<String, List<String>>?
    synchronized(pendingEntriesLock) {
        val existing = pendingTranscriptMap[entryId]
        previous = existing?.reactions
        if (existing != null) {
            pendingTranscriptMap[entryId] = existing.copy(
                reactions = TranscriptNormalizer.toggleReaction(existing.reactions, emoji, uid)
            )
        }
    }
    if (activeAgentId == agentId) flushTranscriptState(agentId)
    return try {
        val res = api.reactToMessage(agentId, entryId, emoji, "toggle")
        synchronized(pendingEntriesLock) {
            val existing = pendingTranscriptMap[entryId]
            if (existing != null) pendingTranscriptMap[entryId] = existing.copy(reactions = res.reactions)
        }
        if (activeAgentId == agentId) flushTranscriptState(agentId)
        Result.success(res.reactions)
    } catch (e: Throwable) {
        synchronized(pendingEntriesLock) {
            val existing = pendingTranscriptMap[entryId]
            if (existing != null) pendingTranscriptMap[entryId] = existing.copy(reactions = previous)
        }
        if (activeAgentId == agentId) flushTranscriptState(agentId)
        Result.failure(e)
    }
}


internal suspend fun ChatRepository.voteFeedbackImpl(agentId: String, entryId: String, vote: String?): Result<Unit> {
    val previous: String?
    synchronized(pendingEntriesLock) {
        val existing = pendingTranscriptMap[entryId]
        previous = existing?.feedback
        if (existing != null) {
            val next = if (existing.feedback == vote) null else vote
            pendingTranscriptMap[entryId] = existing.copy(feedback = next)
        }
    }
    if (activeAgentId == agentId) flushTranscriptState(agentId)
    return runCatching { api.voteFeedback(agentId, entryId, vote) }.onFailure {
        synchronized(pendingEntriesLock) {
            val existing = pendingTranscriptMap[entryId]
            if (existing != null) pendingTranscriptMap[entryId] = existing.copy(feedback = previous)
        }
        if (activeAgentId == agentId) flushTranscriptState(agentId)
    }
}

/**
 * Optimistically settles a `widget` or `user-form` card locally so both the chat footer
 * ("等待你的确认") and the Home roster pending badge clear immediately even when the Host
 * doesn't echo an SSE update frame right away.
 */


internal fun ChatRepository.markFormSettledLocallyImpl(agentId: String, entryId: String, isUserForm: Boolean, dismissed: Boolean, respondedValue: JsonElement?, formResolution: JsonElement?) {
    val settledFormRes = formResolution ?: if (isUserForm && dismissed) {
        buildJsonObject { put("status", "dismissed") }
    } else {
        null
    }
    fun transform(existing: TranscriptEntry): TranscriptEntry = existing.copy(
        widgetDismissed = if (dismissed) true else existing.widgetDismissed,
        respondedValue = respondedValue ?: existing.respondedValue,
        formResolution = settledFormRes ?: existing.formResolution,
        resolved = true
    )

    val updatedEntries: List<TranscriptEntry>
    synchronized(pendingEntriesLock) {
        if (activeAgentId == agentId) {
            val existing = pendingTranscriptMap[entryId]
            if (existing != null) {
                pendingTranscriptMap[entryId] = transform(existing)
            }
            updatedEntries = pendingTranscriptMap.values.sortedBy { it.seq }
        } else {
            val cached = agentTranscriptCache[agentId].orEmpty()
            updatedEntries = cached.map { if (it.id == entryId) transform(it) else it }
        }
    }
    if (updatedEntries.isNotEmpty()) {
        cacheTranscriptTail(agentId, updatedEntries.filterNot { it.id.startsWith("local-") }.takeLast(80))
        if (activeAgentId == agentId) {
            flushTranscriptState(agentId)
        }
        val tail = updatedEntries.filterNot { it.id.startsWith("local-") }.takeLast(80)
        scope.launch { runCatching { persistTranscriptTail(agentId, tail) } }
    }
    val nextPending = TranscriptNormalizer.computePendingAction(updatedEntries)
    _homeState.update { st ->
        st.copy(
            agents = st.agents.map { ag ->
                if (ag.id == agentId) {
                    ag.copy(
                        pendingAction = nextPending,
                        awaitingUserResponse = if (nextPending == null) null else ag.awaitingUserResponse
                    )
                } else ag
            }
        )
    }
    scheduleHomeSnapshotSave()
}

/**
 * Optimistically resolves an approval card locally so the footer status ("等待你的确认")
 * and Home roster pending indicator clear immediately after a successful approval RPC.
 */


internal fun ChatRepository.markApprovalResolvedLocallyImpl(agentId: String, entryId: String, approvalType: String, decision: String) {
    val nextStatus = when (decision.lowercase()) {
        "deny", "denied", "reject", "rejected", "cancel", "cancelled" -> "denied"
        else -> "approved"
    }
    val nestedKey = when (approvalType) {
        "local-tool-permission", "connector-grant" -> "ask"
        "x-money-challenge" -> "challenge"
        "credential-request" -> "credentialRequest"
        else -> "approval"
    }
    fun transform(existing: TranscriptEntry): TranscriptEntry {
        val prevMsg = existing.message ?: JsonObject(emptyMap())
        val prevNested = prevMsg[nestedKey] as? JsonObject ?: JsonObject(emptyMap())
        val updatedNested = buildJsonObject {
            prevNested.forEach { (k, v) -> put(k, v) }
            put("status", nextStatus)
            put("decision", decision)
        }
        val updatedMsg = buildJsonObject {
            prevMsg.forEach { (k, v) -> put(k, v) }
            put(nestedKey, updatedNested)
        }
        return existing.copy(
            message = updatedMsg,
            status = nextStatus,
            resolved = true,
            credentialResolution = if (approvalType == "credential-request") {
                buildJsonObject {
                    put("status", nextStatus)
                    put("decision", decision)
                }
            } else {
                existing.credentialResolution
            }
        )
    }

    val updatedEntries: List<TranscriptEntry>
    synchronized(pendingEntriesLock) {
        if (activeAgentId == agentId) {
            val existing = pendingTranscriptMap[entryId]
            if (existing != null) {
                pendingTranscriptMap[entryId] = transform(existing)
            }
            updatedEntries = pendingTranscriptMap.values.sortedBy { it.seq }
        } else {
            val cached = agentTranscriptCache[agentId].orEmpty()
            updatedEntries = cached.map { if (it.id == entryId) transform(it) else it }
        }
    }
    if (updatedEntries.isNotEmpty()) {
        cacheTranscriptTail(agentId, updatedEntries.filterNot { it.id.startsWith("local-") }.takeLast(80))
        if (activeAgentId == agentId) {
            flushTranscriptState(agentId)
        }
        val tail = updatedEntries.filterNot { it.id.startsWith("local-") }.takeLast(80)
        scope.launch { runCatching { persistTranscriptTail(agentId, tail) } }
    }
    val nextPending = TranscriptNormalizer.computePendingAction(updatedEntries)
    _homeState.update { st ->
        st.copy(
            agents = st.agents.map { ag ->
                if (ag.id == agentId) {
                    ag.copy(
                        pendingAction = nextPending,
                        awaitingUserResponse = if (nextPending == null) null else ag.awaitingUserResponse
                    )
                } else ag
            }
        )
    }
    scheduleHomeSnapshotSave()
}


internal suspend fun ChatRepository.updateHostSettingsPatchImpl(patch: JsonObject): HostSettings {
    val updated = reconcileHostSettingsNotifications(api.setHostSettings(patch), localNotificationOverride(currentHostId))
    _homeState.update { it.copy(hostSettings = updated) }
    scheduleHomeSnapshotSave()
    return updated
}


internal fun ChatRepository.lastNotificationReadAtKey(hostId: String): String = "last_notification_read_at_$hostId"


internal fun ChatRepository.getLastNotificationReadAt(hostId: String): Long {
    return runCatching { Storage.getLongPref(context, lastNotificationReadAtKey(hostId), 0L) }.getOrDefault(0L)
}


internal fun ChatRepository.markAllNotificationsReadImpl() {
    val now = System.currentTimeMillis()
    runCatching { Storage.setLongPref(context, lastNotificationReadAtKey(currentHostId), now) }
    _homeState.update { it.copy(unreadNotificationCount = 0) }
}

