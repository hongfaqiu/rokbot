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

internal fun ChatRepository.observeConnectionState() {
    scope.launch {
        var hadConnectedOnce = false
        var previousState = eventStream.connectionState.value
        eventStream.connectionState.collect { st ->
            val wasOffline = _homeState.value.isOffline
            val now = System.currentTimeMillis()
            val offlineNow = computeEffectiveOfflineState(
                streamState = st,
                nowMs = now,
                lastForegroundResumeAtMs = lastForegroundResumeAtMs
            )
            _homeState.update {
                val keepOffline = it.isManualReconnecting || !it.reconnectErrorMessage.isNullOrBlank()
                if (st == StreamConnectionState.CONNECTED) {
                    it.copy(
                        connectionState = st,
                        isOffline = false,
                        isManualReconnecting = false,
                        reconnectErrorMessage = null
                    )
                } else {
                    it.copy(
                        connectionState = st,
                        isOffline = offlineNow || keepOffline
                    )
                }
            }
            if (st == StreamConnectionState.CONNECTED) {
                offlineGraceCheckJob?.cancel()
                foregroundRetryRefreshJob?.cancel()
                if (hadConnectedOnce && previousState != StreamConnectionState.CONNECTED) {
                    scope.launch {
                        launch { runCatching { refreshHomeFromHost() } }
                        launch { runCatching { refreshActiveChat() } }
                    }
                    scheduleOutboxRetrySweep(100L, ignoreBackoff = true)
                } else if (wasOffline) {
                    scheduleOutboxRetrySweep(100L, ignoreBackoff = true)
                }
                hadConnectedOnce = true
            } else if ((st == StreamConnectionState.RECONNECTING || st == StreamConnectionState.DISCONNECTED) && !offlineNow) {
                offlineGraceCheckJob?.cancel()
                val remaining = (FOREGROUND_OFFLINE_GRACE_MS - (now - lastForegroundResumeAtMs)).coerceAtLeast(150L)
                offlineGraceCheckJob = scope.launch {
                    delay(remaining)
                    val curState = eventStream.connectionState.value
                    if ((curState == StreamConnectionState.RECONNECTING || curState == StreamConnectionState.DISCONNECTED) &&
                        AppContextHolder.isForeground()
                    ) {
                        _homeState.update { it.copy(isOffline = true) }
                    }
                }
            } else if (st == StreamConnectionState.PAUSED_BACKGROUND) {
                offlineGraceCheckJob?.cancel()
            }
            previousState = st
        }
    }
    scope.launch {
        eventStream.diskPressure.collect { dp ->
            _homeState.update { it.copy(diskPressure = dp) }
        }
    }
}


internal fun ChatRepository.observeNotifications() {
    scope.launch {
        eventStream.notifications.collect { notif ->
            if (notif.type.equals("update", ignoreCase = true)) {
                val pushObj = org.json.JSONObject().apply {
                    put("id", notif.id)
                    put("type", "update")
                    put("title", notif.title)
                    put("body", notif.body)
                    put("deepLink", notif.deepLink ?: "rokbot://settings/updates")
                }
                runCatching { AppUpdater.onUpdatePushReceived(context, pushObj) }
            }
            val lastReadAtMs = getLastNotificationReadAt(currentHostId)
            _homeState.update { st ->
                val existingIds = st.notifications.mapNotNull { it.id.takeIf(String::isNotBlank) }.toSet()
                val shouldCount = shouldCountUnreadNotification(notif, existingIds, lastReadAtMs)
                val deduped = if (notif.id.isNotBlank()) {
                    listOf(notif) + st.notifications.filterNot { it.id == notif.id }
                } else {
                    listOf(notif) + st.notifications
                }
                st.copy(
                    notifications = deduped.take(100),
                    unreadNotificationCount = if (shouldCount) st.unreadNotificationCount + 1 else st.unreadNotificationCount
                )
            }
            if (ChatRepository.shouldDeliverFallbackNotification(
                    type = notif.type,
                    agentId = notif.agentId,
                    isForeground = AppContextHolder.isForeground(),
                    viewingAgentId = AppContextHolder.getViewingAgentId()
                )
            ) {
                val devId = Storage.getDeviceId(context).orEmpty().ifBlank { "default" }
                val payload = org.json.JSONObject().apply {
                    put("id", notif.id.ifBlank { "sse-${System.currentTimeMillis()}" })
                    put("type", notif.type)
                    put("agentId", notif.agentId)
                    put("title", notif.title)
                    put("body", notif.body)
                    put("deepLink", notif.deepLink ?: "rokbot-local://agent/${notif.agentId}")
                }
                runCatching { NotificationService.deliverIncoming(context, devId, payload, notif.id, false) }
            }
        }
    }
}


internal fun ChatRepository.observeEventStream() {
    scope.launch {
        eventStream.events.collect { ev ->
            when (ev) {
                is HostEvent.AppUpdateAvailable -> {
                    val plat = ev.platform.orEmpty()
                    if (plat.isBlank() || plat.equals("android", ignoreCase = true) || plat.equals("all", ignoreCase = true)) {
                        val pushObj = org.json.JSONObject().apply {
                            put("type", "update")
                            put("platform", plat.ifBlank { "android" })
                            ev.versionName?.let { put("versionName", it) }
                            ev.versionCode?.let { put("versionCode", it) }
                            ev.downloadUrl?.let { put("downloadUrl", it) }
                            ev.releaseNotes?.let { put("releaseNotes", it) }
                            ev.releaseNotesZh?.let { put("releaseNotesZh", it) }
                            ev.releaseNotesEn?.let { put("releaseNotesEn", it) }
                            put("deepLink", "rokbot://settings/updates")
                        }
                        runCatching { AppUpdater.onUpdatePushReceived(context, pushObj) }
                    }
                }
                is HostEvent.AgentsReplaced -> {
                    val cleaned = ev.agents.map {
                        val sanitized = sanitizeAgentReadState(
                            ag = it,
                            activeId = activeAgentId,
                            explicitUnread = explicitlyUnreadAgents,
                            watermarks = localReadWatermarks
                        )
                        if (!sanitized.hasUnread && sanitized.unreadCount == 0 && sanitized.id !in explicitlyUnreadAgents) {
                            ChatReadStateStore.update(context, currentHostId, sanitized.id) { pos ->
                                if (pos.unreadCount != 0) pos.copy(unreadCount = 0) else pos
                            }
                        }
                        sanitized
                    }
                    _homeState.update { it.copy(agents = cleaned, isOffline = false, isStaleSnapshot = false) }
                    scheduleHomeSnapshotSave()
                    runCatching { dev.rokbot.app.live.LiveActivityManager.onAgentsSnapshot(context, cleaned) }
                    val curActiveId = activeAgentId
                    if (!curActiveId.isNullOrBlank()) {
                        val activeAg = cleaned.find { it.id == curActiveId }
                        if (activeAg != null && isActiveChatTranscriptStale(activeAg, _chatState.value.entries)) {
                            scope.launch { refreshActiveChat(curActiveId) }
                        }
                    }
                }
                is HostEvent.AgentUpserted -> {
                    val wasRunning = _homeState.value.agents.find { it.id == ev.agent.id }?.isRunning == true
                    val currentActiveId = activeAgentId
                    if (ev.agent.id == currentActiveId && ev.agent.id !in explicitlyUnreadAgents) {
                        val wm = maxOf(System.currentTimeMillis(), ev.agent.lastMessageAt ?: 0L, localReadWatermarks[ev.agent.id] ?: 0L)
                        localReadWatermarks[ev.agent.id] = wm
                        if (ev.agent.hasUnread || ev.agent.unreadCount > 0 || (ev.agent.lastMessageAt ?: 0L) > ev.agent.lastViewedAt) {
                            syncMarkReadToHost(ev.agent.id)
                        }
                    }
                    val sanitized = sanitizeAgentReadState(
                        ag = ev.agent,
                        activeId = currentActiveId,
                        explicitUnread = explicitlyUnreadAgents,
                        watermarks = localReadWatermarks
                    )
                    if (!sanitized.hasUnread && sanitized.unreadCount == 0 && sanitized.id !in explicitlyUnreadAgents) {
                        ChatReadStateStore.update(context, currentHostId, sanitized.id) { pos ->
                            if (pos.unreadCount != 0) pos.copy(unreadCount = 0) else pos
                        }
                    }
                    _homeState.update { st ->
                        val idx = st.agents.indexOfFirst { it.id == sanitized.id }
                        val updated = if (idx >= 0) {
                            st.agents.toMutableList().apply { set(idx, sanitized) }
                        } else {
                            listOf(sanitized) + st.agents
                        }
                        st.copy(agents = updated, isOffline = false)
                    }
                    if (wasRunning && !sanitized.isRunning && currentActiveId == sanitized.id) {
                        clearSuggestionsDismissed(sanitized.id)
                    }
                    if (currentActiveId == sanitized.id && isActiveChatTranscriptStale(sanitized, _chatState.value.entries)) {
                        scope.launch { refreshActiveChat(sanitized.id) }
                    } else if (
                        currentActiveId != sanitized.id &&
                        (sanitized.hasUnread || sanitized.unreadCount > 0 || (sanitized.lastMessageAt ?: 0L) > 0L) &&
                        isActiveChatTranscriptStale(sanitized, agentTranscriptCache[sanitized.id].orEmpty())
                    ) {
                        prefetchAgentTailReadOnlyIfStale(sanitized)
                    }
                    scheduleHomeSnapshotSave()
                    runCatching { dev.rokbot.app.live.LiveActivityManager.onAgentUpserted(context, sanitized) }
                }
                is HostEvent.AgentDeleted -> {
                    explicitlyUnreadAgents.remove(ev.id)
                    localReadWatermarks.remove(ev.id)
                    purgeAgentLocalState(ev.id)
                    runCatching { dev.rokbot.app.live.LiveActivityManager.onAgentDeleted(context, ev.id) }
                    _deletedAgentEvents.tryEmit(ev.id)
                }
                is HostEvent.TranscriptAppended -> {
                    if (ev.entry.role == "user" && !ev.entry.content.isNullOrBlank()) {
                        val userText = ev.entry.content
                        dev.rokbot.app.live.TaskDescriptionFormatter.summarizeUserPromptForTask(userText, 44)?.let { hint ->
                            lastUserTaskHints[ev.agentId] = hint
                        }
                        runCatching { dev.rokbot.app.live.LiveActivityManager.onUserTaskHint(ev.agentId, userText) }
                    }
                    if (activeAgentId == ev.agentId) {
                        applyEntryToActiveTranscript(ev.entry, coalesce = false)
                        if (!ev.entry.id.startsWith("local-") && ev.entry.role != "user") {
                            inMemoryDismissedKeys.remove(ev.agentId)
                            _chatState.update {
                                if (it.agentId == ev.agentId && it.suggestionsDismissed) {
                                    it.copy(suggestionsDismissed = false)
                                } else it
                            }
                        }
                        if (!ev.entry.id.startsWith("local-") && ev.agentId !in explicitlyUnreadAgents) {
                            val isUnreadTrigger = isUnreadTriggeringTranscriptEntry(ev.entry)
                            val wm = maxOf(System.currentTimeMillis(), ev.entry.effectiveTimestampMs, localReadWatermarks[ev.agentId] ?: 0L)
                            localReadWatermarks[ev.agentId] = wm
                            val existingAgent = _homeState.value.agents.find { it.id == ev.agentId }
                            val hadUnread = existingAgent?.hasUnread == true || (existingAgent?.unreadCount ?: 0) > 0
                            if (hadUnread) {
                                savePersistedChatPosition(ev.agentId, lastReadEntryId = ev.entry.id, unreadCount = 0)
                                _homeState.update { st ->
                                    st.copy(
                                        agents = st.agents.map { ag ->
                                            if (ag.id == ev.agentId && (ag.hasUnread || ag.unreadCount > 0)) {
                                                ag.copy(hasUnread = false, unreadCount = 0, lastViewedAt = maxOf(ag.lastViewedAt, wm))
                                            } else ag
                                        }
                                    )
                                }
                            }
                            if (hadUnread || isUnreadTrigger) {
                                syncMarkReadToHost(ev.agentId)
                            }
                        }
                    } else if (!ev.entry.id.startsWith("local-")) {
                        val existingTail = agentTranscriptCache[ev.agentId].orEmpty()
                        val existingTailIds = existingTail.mapTo(HashSet(existingTail.size)) { it.id }
                        val updatedTail = upsertCachedTranscriptEntry(
                            existing = existingTail,
                            entry = ev.entry,
                            maxEntries = 80
                        )
                        agentTranscriptCache[ev.agentId] = updatedTail
                        agentNormalizedCache.remove(ev.agentId)
                        scheduleBackgroundTailPersist(ev.agentId, updatedTail)
                        val currentAgent = _homeState.value.agents.find { it.id == ev.agentId }
                        val watermark = localReadWatermarks[ev.agentId] ?: 0L
                        if (shouldMarkBackgroundTranscriptEntryUnread(ev.entry, existingTailIds, currentAgent, watermark)) {
                            val updatedPos = ChatReadStateStore.update(context, currentHostId, ev.agentId) { pos ->
                                pos.copy(unreadCount = pos.unreadCount + 1)
                            }
                            _homeState.update { st ->
                                st.copy(
                                    agents = st.agents.map { ag ->
                                        if (ag.id == ev.agentId) {
                                            ag.copy(
                                                hasUnread = true,
                                                unreadCount = maxOf(ag.unreadCount, updatedPos.unreadCount),
                                                lastMessageAt = maxOf(ag.lastMessageAt ?: 0L, ev.entry.effectiveTimestampMs).takeIf { it > 0L } ?: ag.lastMessageAt,
                                                lastMessageId = ev.entry.id.ifBlank { ag.lastMessageId }
                                            )
                                        } else ag
                                    }
                                )
                            }
                        }
                    }
                }
                is HostEvent.TranscriptUpdated -> {
                    if (activeAgentId == ev.agentId) {
                        applyEntryToActiveTranscript(ev.entry, coalesce = true)
                    } else if (!ev.entry.id.startsWith("local-")) {
                        val updatedTail = upsertCachedTranscriptEntry(
                            existing = agentTranscriptCache[ev.agentId].orEmpty(),
                            entry = ev.entry,
                            maxEntries = 80
                        )
                        agentTranscriptCache[ev.agentId] = updatedTail
                        agentNormalizedCache.remove(ev.agentId)
                        scheduleBackgroundTailPersist(ev.agentId, updatedTail)
                    }
                }
                is HostEvent.ReasoningDelta -> {
                    // Reasoning deltas are kept hidden from chat UI.
                }
                is HostEvent.TranscriptSnapshot -> {
                    agentTranscriptCache[ev.agentId] = ev.entries.takeLast(80)
                    scope.launch { persistTranscriptTail(ev.agentId, ev.entries.takeLast(80)) }
                    if (activeAgentId == ev.agentId) {
                        val merged = mergeOutboxEntries(ev.agentId, ev.entries)
                        synchronized(pendingEntriesLock) {
                            pendingTranscriptMap.clear()
                            merged.forEach { pendingTranscriptMap[it.id] = it }
                        }
                        _chatState.update {
                            it.copy(
                                entries = merged,
                                normalizedItems = TranscriptNormalizer.normalizeTranscript(merged)
                            )
                        }
                    }
                }
                is HostEvent.TranscriptRemoved -> {
                    if (activeAgentId == ev.agentId) {
                        removeEntriesLocally(ev.entryIds)
                    } else {
                        val existing = agentTranscriptCache[ev.agentId]
                        if (!existing.isNullOrEmpty()) {
                            val next = removeCachedTranscriptEntries(existing, ev.entryIds)
                            agentTranscriptCache[ev.agentId] = next
                            agentNormalizedCache.remove(ev.agentId)
                            scheduleBackgroundTailPersist(ev.agentId, next)
                        }
                    }
                }
                is HostEvent.HostSettingsChanged -> {
                    if (ev.fullSettings != null) {
                        val reconciled = reconcileHostSettingsNotifications(ev.fullSettings, localNotificationOverride(currentHostId))
                        Storage.setStringPref(context, "streaming_replies", if (reconciled.streamingReplies) "1" else "0")
                        _homeState.update { it.copy(hostSettings = reconciled, streamingReplies = reconciled.streamingReplies) }
                        scheduleHomeSnapshotSave()
                    } else {
                        scope.launch {
                            runCatching { api.getHostSettings() }.getOrNull()?.let { s ->
                                val reconciled = reconcileHostSettingsNotifications(s, localNotificationOverride(currentHostId))
                                Storage.setStringPref(context, "streaming_replies", if (reconciled.streamingReplies) "1" else "0")
                                _homeState.update { it.copy(hostSettings = reconciled, streamingReplies = reconciled.streamingReplies) }
                                scheduleHomeSnapshotSave()
                            }
                        }
                    }
                }
                is HostEvent.TaskProgressUpdated -> {
                    _homeState.update { st ->
                        st.copy(
                            agents = st.agents.map {
                                if (it.id == ev.agentId) it.copy(activeProgress = ev.progress) else it
                            }
                        )
                    }
                    runCatching { dev.rokbot.app.live.LiveActivityManager.onTaskProgress(context, ev.agentId, ev.progress) }
                    scheduleHomeSnapshotSave()
                }
                is HostEvent.ModelConfigChanged -> {
                    scope.launch { refreshModelSummary() }
                }
                is HostEvent.ActivityInboxChanged -> {
                    scope.launch { refreshActivityInbox() }
                }
                is HostEvent.VoiceCallNudge -> {
                    _homeState.update { st ->
                        st.copy(
                            voiceCallNudges = st.voiceCallNudges + (
                                ev.agentId to VoiceCallNudgeEvent(
                                    agentId = ev.agentId,
                                    callId = ev.callId,
                                    reason = ev.reason,
                                    label = ev.label
                                )
                            )
                        )
                    }
                }
                is HostEvent.IncomingVoiceCall -> {
                    when (ev.action) {
                        "ringing" -> {
                            _activeIncomingCall.value = IncomingVoiceCallEvent(
                                callId = ev.callId,
                                agentId = ev.agentId,
                                agentName = ev.agentName,
                                agentTitle = ev.agentTitle,
                                avatarColor = ev.avatarColor,
                                avatarShape = ev.avatarShape,
                                avatarStyle = ev.avatarStyle,
                                avatarUrl = ev.avatarUrl,
                                reason = ev.reason,
                                openingLine = ev.openingLine,
                                urgent = ev.urgent,
                                createdAtMs = ev.createdAtMs,
                                expiresAtMs = ev.expiresAtMs
                            )
                        }
                        "accepted", "declined", "missed", "cancelled" -> {
                            dismissIncomingCall(ev.callId)
                        }
                    }
                }
                is HostEvent.InvalidateChannel -> {
                    when (ev.channel) {
                        "tray" -> scope.launch { refreshTrays() }
                        "main-agent" -> scope.launch {
                            val nextMain = runCatching { api.getMainAgentId() }.getOrNull()
                            _homeState.update { it.copy(mainAgentId = nextMain) }
                        }
                    }
                }
                else -> Unit
            }
        }
    }
}


internal fun ChatRepository.applyEntryToActiveTranscript(entry: TranscriptEntry, coalesce: Boolean) {
    synchronized(pendingEntriesLock) {
        // Reconcile optimistic voice-call receipt by callId
        val incomingCallId = entry.call?.callId?.takeIf { it.isNotBlank() }
        if (incomingCallId != null) {
            val localCallKeys = pendingTranscriptMap.entries
                .filter { it.key.startsWith("local-vcall-") && (it.value.call?.callId == incomingCallId || it.value.clientNonce == incomingCallId) }
                .map { it.key }
            localCallKeys.forEach { pendingTranscriptMap.remove(it) }
        }
        // Reconcile optimistic send by clientNonce
        val nonce = entry.clientNonce
        if (!nonce.isNullOrBlank()) {
            val localKeys = pendingTranscriptMap.entries
                .filter { it.key.startsWith("local-") && it.value.clientNonce == nonce }
                .map { it.key }
            localKeys.forEach { pendingTranscriptMap.remove(it) }
            scope.launch {
                val outbox = db.outboxDao().getOutboxForAgent(currentHostId, activeAgentId.orEmpty())
                outbox.filter { it.clientNonce == nonce }.forEach { db.outboxDao().deleteItem(it.id) }
            }
        }
        pendingTranscriptMap[entry.id] = entry
    }
    val agentId = activeAgentId ?: return
    if (coalesce) {
        scheduleCoalesceFlush(agentId)
    } else {
        flushTranscriptState(agentId)
    }
}


internal fun ChatRepository.scheduleCoalesceFlush(agentId: String) {
    if (coalesceFlushJob?.isActive == true) return
    val intervalMs = streamFlushPacer.currentIntervalMs
    coalesceFlushJob = scope.launch {
        delay(intervalMs)
        flushTranscriptState(agentId)
    }
}


internal fun ChatRepository.flushTranscriptState(agentId: String) {
    if (activeAgentId != agentId) return
    val startNs = System.nanoTime()
    val list: List<TranscriptEntry>
    synchronized(pendingEntriesLock) {
        list = pendingTranscriptMap.values.sortedBy { it.seq }
    }
    val currentSession = _chatState.value
    val counts = currentSession.threadCounts
    val rawNormalized = TranscriptNormalizer.normalizeTranscript(list, threadCounts = counts)
    val previousNormalized = if (currentSession.agentId == agentId) currentSession.normalizedItems else emptyList()
    val normalized = TranscriptNormalizer.reuseUnchangedItems(previousNormalized, rawNormalized)
    val tail = list.filterNot { it.id.startsWith("local-") }.takeLast(80)
    val hasStreamingTail = tail.any { it.isStreaming == true || it.streaming == true }
    val reusableNormalized = if (tail.size == list.size) normalized else null
    cacheTranscriptTail(
        agentId = agentId,
        tail = tail,
        threadCounts = counts,
        normalized = reusableNormalized,
        skipNormalize = hasStreamingTail && reusableNormalized == null
    )
    if (hasStreamingTail) {
        scheduleTailPersist(agentId, tail)
    }
    _chatState.update {
        it.copy(
            entries = list,
            normalizedItems = normalized
        )
    }
    val elapsedMs = (System.nanoTime() - startNs) / 1_000_000L
    streamFlushPacer.recordFlushDuration(elapsedMs)
}


internal fun ChatRepository.upsertLocalEntry(entry: TranscriptEntry) {
    synchronized(pendingEntriesLock) {
        pendingTranscriptMap[entry.id] = entry
    }
    activeAgentId?.let { flushTranscriptState(it) }
}


internal fun ChatRepository.removeEntriesLocally(ids: List<String>) {
    val set = ids.toSet()
    synchronized(pendingEntriesLock) {
        set.forEach { pendingTranscriptMap.remove(it) }
    }
    activeAgentId?.let { flushTranscriptState(it) }
}


internal suspend fun ChatRepository.persistTranscriptTail(agentId: String, tail: List<TranscriptEntry>) {
    val hostId = currentHostId
    db.transcriptCacheDao().upsertTranscript(
        CachedTranscriptEntity(
            cacheKey = HostKeyHelper.scopedKey(hostId, agentId),
            hostId = hostId,
            agentId = agentId,
            entriesJson = json.encodeToString(tail),
            updatedAt = System.currentTimeMillis()
        )
    )
    db.transcriptCacheDao().pruneLru(hostId)
}


internal suspend fun ChatRepository.purgeAgentLocalState(agentId: String) {
    _homeState.update { st ->
        st.copy(agents = st.agents.filterNot { it.id == agentId })
    }
    agentTranscriptCache.remove(agentId)
    agentNormalizedCache.remove(agentId)
    ChatReadStateStore.remove(context, currentHostId, agentId)
    val key = HostKeyHelper.scopedKey(currentHostId, agentId)
    db.draftDao().deleteDraft(key)
    db.transcriptCacheDao().deleteTranscript(key)
    db.outboxDao().deleteForAgent(currentHostId, agentId)
    scheduleHomeSnapshotSave()
}

