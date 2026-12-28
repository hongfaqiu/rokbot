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

internal fun ChatRepository.suggestionSettingsCacheKey(hostId: String): String = "suggestion_settings_cache_$hostId"


internal fun ChatRepository.loadSuggestionSettingsCache(hostId: String): SuggestionSettings {
    val raw = runCatching { Storage.getStringPref(context, suggestionSettingsCacheKey(hostId), "") }.getOrDefault("")
    if (raw.isBlank()) return SuggestionSettings()
    return runCatching { json.decodeFromString<SuggestionSettings>(raw) }.getOrDefault(SuggestionSettings())
}


internal fun ChatRepository.saveSuggestionSettingsCache(hostId: String, settings: SuggestionSettings) {
    runCatching { Storage.setStringPref(context, suggestionSettingsCacheKey(hostId), json.encodeToString(settings)) }
}


internal fun ChatRepository.updateSuggestionSettingsLocalImpl(settings: SuggestionSettings) {
    saveSuggestionSettingsCache(currentHostId, settings)
    _homeState.update { it.copy(suggestionSettings = settings) }
}


internal suspend fun ChatRepository.refreshSuggestionSettingsImpl(): Result<SuggestionSettings> = runCatching {
    val fresh = api.getSuggestionSettings()
    suggestionSettingsSyncedAtMs = System.currentTimeMillis()
    updateSuggestionSettingsLocal(fresh)
    fresh
}


internal suspend fun ChatRepository.refreshSuggestionSettingsIfStaleImpl(force: Boolean) {
    val now = System.currentTimeMillis()
    if (!force && suggestionSettingsSyncedAtMs > 0L && now - suggestionSettingsSyncedAtMs < 15_000L) return
    if (!Storage.isPaired(context)) return
    runCatching { refreshSuggestionSettings() }
}


internal fun ChatRepository.syncSuggestionSettingsFromResponse(res: SuggestionsResponse) {
    val current = _homeState.value.suggestionSettings
    val preservePhrases = res.quickPhrases.isEmpty() && (res.source == "busy" || res.source == "model-error")
    val next = current.copy(
        enabled = res.enabled,
        aiEnabled = res.aiEnabled,
        learningEnabled = res.learningEnabled,
        localCompletionEnabled = res.localCompletionEnabled,
        quickPhrases = if (preservePhrases) current.quickPhrases else res.quickPhrases
    )
    if (next != current) {
        updateSuggestionSettingsLocal(next)
    }
    suggestionSettingsSyncedAtMs = System.currentTimeMillis()
}


internal fun ChatRepository.isCacheableSuggestionsResponse(res: SuggestionsResponse): Boolean {
    if (res.source == "phrases-only") return true
    if (res.source == "model") {
        return res.aiSuggestions.isNotEmpty() ||
            res.frequentSuggestions.isNotEmpty() ||
            res.items.any { it.type != "phrase" && it.type != "quick_phrase" } ||
            res.suggestions.isNotEmpty()
    }
    return false
}


internal fun ChatRepository.lookupPreservedSuggestions(agentId: String, lastEntryId: String): SuggestionsResponse? {
    val existingChat = _chatState.value
    if (existingChat.agentId == agentId && existingChat.suggestions != null) {
        return existingChat.suggestions
    }
    val latest = suggestionsByAgentLatest[agentId] ?: return null
    val ageOk = System.currentTimeMillis() - latest.atMs < 24 * 60 * 60_000L
    if (!ageOk) return null
    if (lastEntryId.isNotEmpty() && latest.lastEntryId.isNotEmpty() && latest.lastEntryId != lastEntryId) {
        return null
    }
    return latest.response
}


internal suspend fun ChatRepository.prefetchSuggestionsIntoCache(agentId: String) {
    if (agentId.isBlank() || !Storage.isPaired(context)) return
    loadSuggestions(agentId, quotes = emptyList(), force = false, isPrefetch = true)
}

/** Invalidates suggestion caches and refreshes both settings and active chat suggestions. */


internal fun ChatRepository.invalidateSuggestionsAndRefreshImpl() {
    val agent = activeAgentId
    synchronized(suggestionsLock) {
        suggestionsCache.clear()
        lastSuggestionsKey = null
        lastSuggestionsAtMs = 0L
    }
    suggestionsByAgentLatest.clear()
    suggestionSettingsSyncedAtMs = 0L
    if (!agent.isNullOrBlank()) {
        clearSuggestionsDismissed(agent)
        _chatState.update { it.copy(suggestions = null, inlineCompletion = "") }
    }
    scope.launch {
        runCatching { refreshSuggestionSettings() }
        if (!agent.isNullOrBlank() && activeAgentId == agent) {
            loadSuggestions(agent, force = true, isPrefetch = false)
        }
    }
}


internal fun ChatRepository.voicePrefsKey(hostId: String): String = "voice_prefs_lru_$hostId"


internal fun ChatRepository.loadVoicePrefsMap(hostId: String): LinkedHashMap<String, VoicePreference> {
    val raw = runCatching { Storage.getStringPref(context, voicePrefsKey(hostId), "") }.getOrDefault("")
    if (raw.isBlank()) return LinkedHashMap()
    return runCatching {
        val decoded = json.decodeFromString<Map<String, VoicePreference>>(raw)
        LinkedHashMap(decoded)
    }.getOrDefault(LinkedHashMap())
}


internal fun ChatRepository.getBotVoicePreferenceImpl(agentId: String): VoicePreference? {
    return loadVoicePrefsMap(currentHostId)[agentId]
}


internal fun ChatRepository.saveBotVoicePreferenceImpl(agentId: String, voiceId: String?, speed: Float?) {
    val hostId = currentHostId
    val map = loadVoicePrefsMap(hostId)
    val cleanId = voiceId?.trim()?.takeIf { it.isNotEmpty() }
    val cleanSpeed = speed?.takeIf { it in 0.5f..2.0f }
    map.remove(agentId)
    if (cleanId != null || cleanSpeed != null) {
        map[agentId] = VoicePreference(id = cleanId, speed = cleanSpeed)
        while (map.size > 100) {
            val oldestKey = map.entries.firstOrNull()?.key ?: break
            map.remove(oldestKey)
        }
    }
    runCatching { Storage.setStringPref(context, voicePrefsKey(hostId), json.encodeToString<Map<String, VoicePreference>>(map)) }
}


internal suspend fun ChatRepository.createVoiceSessionWithPreferenceImpl(agentId: String, incomingCallId: String?): VoiceSessionResponse {
    val pref = getBotVoicePreference(agentId)
    return api.createVoiceSession(
        agentId = agentId,
        voiceId = pref?.resolvedId,
        speed = pref?.speed,
        incomingCallId = incomingCallId
    )
}


internal fun ChatRepository.dismissIncomingCallImpl(callId: String?) {
    val cur = _activeIncomingCall.value
    if (cur != null && (callId == null || cur.callId == callId)) {
        _activeIncomingCall.value = null
    }
    dev.rokbot.nativeapp.NotificationService.cancelIncomingCallNotification(context)
}


internal fun ChatRepository.presentIncomingCallFromIntentImpl(event: IncomingVoiceCallEvent) {
    val now = System.currentTimeMillis()
    if (event.expiresAtMs > 0L && event.expiresAtMs <= now) {
        dev.rokbot.nativeapp.NotificationService.cancelIncomingCallNotification(context)
        return
    }
    dev.rokbot.nativeapp.NotificationService.cancelIncomingCallNotification(context)
    _activeIncomingCall.value = event
    scope.launch(Dispatchers.IO) {
        refreshActiveIncomingCall()
    }
}


internal fun ChatRepository.acceptIncomingCallByIdImpl(callId: String) {
    dismissIncomingCall(callId)
    scope.launch(Dispatchers.IO) {
        runCatching { api.respondIncomingCall(callId, "accept") }
    }
}


internal fun ChatRepository.acceptIncomingCallImpl(call: IncomingVoiceCallEvent) {
    acceptIncomingCallById(call.callId)
}


internal fun ChatRepository.declineIncomingCallImpl(call: IncomingVoiceCallEvent) {
    dismissIncomingCall(call.callId)
    scope.launch(Dispatchers.IO) {
        runCatching { api.respondIncomingCall(call.callId, "decline") }
    }
}


internal suspend fun ChatRepository.refreshActiveIncomingCallImpl() {
    if (!homeState.value.isPaired) return
    val call = runCatching { api.getActiveIncomingCall() }.getOrNull()
    if (call != null) {
        _activeIncomingCall.value = call
    }
}


internal fun ChatRepository.showDebugIncomingCallImpl(agentId: String?, agentName: String?, reason: String?, urgent: Boolean) {
    val matched = agentId?.let { id -> homeState.value.agents.firstOrNull { it.id == id } }
        ?: homeState.value.agents.firstOrNull { !it.isGroup }
    val resolvedId = agentId?.takeIf { it.isNotBlank() } ?: matched?.id ?: "nova"
    val resolvedName = agentName?.takeIf { it.isNotBlank() } ?: matched?.name ?: "Nova"
    val zh = dev.rokbot.nativeapp.Localize.isChinese(context)
    _activeIncomingCall.value = IncomingVoiceCallEvent(
        callId = "debug-${UUID.randomUUID().toString().take(8)}",
        agentId = resolvedId,
        agentName = resolvedName,
        agentTitle = matched?.title?.takeIf { it.isNotBlank() } ?: if (zh) "AI 专属助理" else "AI Assistant",
        avatarColor = matched?.avatarColor?.takeIf { it.isNotBlank() } ?: "#3B82F6",
        avatarShape = matched?.avatarShape?.takeIf { it.isNotBlank() } ?: "orb",
        avatarStyle = matched?.avatarStyle,
        avatarUrl = matched?.avatarUrl,
        reason = reason?.takeIf { it.isNotBlank() }
            ?: if (zh) "部署已完成，有个上线细节想和你快速确认一下" else "Deployment is complete — quick detail to confirm with you",
        urgent = urgent
    )
}


internal fun ChatRepository.recordAndInsertOptimisticVoiceCallReceiptImpl(agentId: String, callId: String, startedAtMs: Long, endedAtMs: Long, durationMs: Long, turns: List<VoiceCallTurn>, summary: String?, ending: String?) {
    val cleanCallId = callId.ifBlank { UUID.randomUUID().toString() }
    val resolvedSummary = summary?.takeIf { it.isNotBlank() }
    val record = VoiceCallRecord(
        callId = cleanCallId,
        durationMs = durationMs.coerceAtLeast(0L),
        startedAtMs = startedAtMs,
        endedAtMs = endedAtMs,
        ending = ending,
        summary = resolvedSummary,
        turns = turns
    )
    val nextSeq = synchronized(pendingEntriesLock) {
        (pendingTranscriptMap.values.maxOfOrNull { it.seq } ?: 0L) + 1L
    }
    val optimistic = TranscriptEntry(
        kind = "voice-call",
        id = "local-vcall-$cleanCallId",
        seq = nextSeq,
        timestampMs = endedAtMs,
        clientNonce = cleanCallId,
        call = record,
        summary = resolvedSummary,
        durationMs = durationMs.coerceAtLeast(0L)
    )
    if (activeAgentId == agentId) {
        upsertLocalEntry(optimistic)
    } else {
        val existing = agentTranscriptCache[agentId].orEmpty().filterNot {
            it.id == optimistic.id || (it.call?.callId == cleanCallId)
        }
        agentTranscriptCache[agentId] = (existing + optimistic).takeLast(80)
    }
    VoiceCallCrashJournal.clear(context)
    if (_pendingCallCrashRecovery.value?.callId == cleanCallId) {
        _pendingCallCrashRecovery.value = null
    }
    scope.launch {
        withContext(NonCancellable) {
            runCatching {
                val res = api.recordVoiceCall(
                    agentId = agentId,
                    callId = cleanCallId,
                    startedAtMs = startedAtMs,
                    endedAtMs = endedAtMs,
                    durationMs = durationMs.coerceAtLeast(0L),
                    turns = turns,
                    summary = resolvedSummary,
                    ending = ending
                )
                val serverEntryId = res.entryId?.takeIf { it.isNotBlank() }
                if (serverEntryId != null && activeAgentId == agentId) {
                    synchronized(pendingEntriesLock) {
                        val local = pendingTranscriptMap.remove(optimistic.id)
                        if (local != null && !pendingTranscriptMap.containsKey(serverEntryId)) {
                            pendingTranscriptMap[serverEntryId] = local.copy(id = serverEntryId)
                        }
                    }
                    flushTranscriptState(agentId)
                }
            }
        }
    }
}


internal fun ChatRepository.checkpointActiveVoiceCallImpl(agentId: String, agentName: String, callId: String, startedAtMs: Long, turns: List<VoiceCallTurn>) {
    if (agentId.isBlank() || callId.isBlank()) return
    VoiceCallCrashJournal.checkpoint(
        context,
        VoiceCallCrashJournalEntry(
            hostId = currentHostId,
            agentId = agentId,
            agentName = agentName,
            callId = callId,
            startedAtMs = startedAtMs,
            lastCheckpointAtMs = System.currentTimeMillis(),
            turns = turns
        )
    )
}


internal fun ChatRepository.clearActiveVoiceCallJournalImpl() {
    VoiceCallCrashJournal.clear(context)
    _pendingCallCrashRecovery.value = null
}


internal fun ChatRepository.recoverInterruptedVoiceCallImpl(): VoiceCallCrashJournalEntry? {
    val pending = _pendingCallCrashRecovery.value ?: VoiceCallCrashJournal.readPending(context, currentHostId)
        ?: return null
    val durationMs = (pending.lastCheckpointAtMs - pending.startedAtMs).coerceAtLeast(0L)
    recordAndInsertOptimisticVoiceCallReceipt(
        agentId = pending.agentId,
        callId = pending.callId,
        startedAtMs = pending.startedAtMs,
        endedAtMs = pending.lastCheckpointAtMs.coerceAtLeast(pending.startedAtMs),
        durationMs = durationMs,
        turns = pending.turns,
        ending = "recovered-after-crash"
    )
    _pendingCallCrashRecovery.value = null
    return pending
}


internal fun ChatRepository.dismissInterruptedVoiceCallImpl() {
    VoiceCallCrashJournal.clear(context)
    _pendingCallCrashRecovery.value = null
}


internal suspend fun ChatRepository.loadSuggestionsImpl(agentId: String, quotes: List<Pair<String, String>>, force: Boolean, isPrefetch: Boolean) {
    if (agentId.isBlank() || !Storage.isPaired(context)) return
    val lastId = if (_chatState.value.agentId == agentId) {
        _chatState.value.entries.lastOrNull()?.id.orEmpty()
    } else {
        agentTranscriptCache[agentId]?.lastOrNull()?.id.orEmpty()
    }
    val quoteSig = quotes.joinToString(",") { "${it.first}:${it.second}" }
    val stateKey = "$lastId|$quoteSig"
    if (force) {
        clearSuggestionsDismissed(agentId)
    } else if (isSuggestionsDismissed(agentId, stateKey)) {
        return
    }
    val locale = Localize.getEffectiveLocaleCode(context)
    val cacheKey = "$agentId|$stateKey|$locale"
    val now = System.currentTimeMillis()
    val cachedHit = synchronized(suggestionsLock) {
        suggestionsCache[cacheKey]?.takeIf { now - it.atMs < 24 * 60 * 60_000L }
    }
    if (cachedHit != null && !force && isCacheableSuggestionsResponse(cachedHit.response)) {
        if (activeAgentId == agentId) {
            _chatState.update {
                if (it.agentId == agentId) it.copy(suggestions = cachedHit.response, isSuggestionsLoading = false) else it
            }
        }
        return
    }
    val currentSug = if (_chatState.value.agentId == agentId) _chatState.value.suggestions else null
    val shouldAllowRetry = currentSug == null ||
        currentSug.source in setOf("busy", "model-error", "model-unavailable")
    synchronized(suggestionsLock) {
        if (inFlightSuggestionsKey == cacheKey) {
            if (!isPrefetch && activeAgentId == agentId) {
                _chatState.update { if (it.agentId == agentId) it.copy(isSuggestionsLoading = true) else it }
            }
            return
        }
        if (!force && !shouldAllowRetry && lastSuggestionsKey == cacheKey && now - lastSuggestionsAtMs < 2000L && currentSug != null) {
            return
        }
        inFlightSuggestionsKey = cacheKey
    }
    val reqSeq = suggestionsSeq.incrementAndGet()
    if (!isPrefetch && activeAgentId == agentId) {
        _chatState.update { if (it.agentId == agentId) it.copy(isSuggestionsLoading = true) else it }
    }
    try {
        // Use prefetch=false so legacy Hosts return HTTP 200 with full payload into client cache instead of 202.
        val res = api.fetchSuggestions(
            agentId = agentId,
            lastEntryId = lastId.ifBlank { null },
            locale = locale,
            prefetch = false,
            quotes = quotes
        )
        // Drop foreign answers echoed for another Bot.
        if (!res.agentId.isNullOrBlank() && res.agentId != agentId) return
        syncSuggestionSettingsFromResponse(res)
        if (isCacheableSuggestionsResponse(res)) {
            val entry = ChatRepository.CachedSuggestions(
                key = cacheKey,
                agentId = agentId,
                lastEntryId = lastId,
                response = res,
                atMs = System.currentTimeMillis()
            )
            synchronized(suggestionsLock) {
                suggestionsCache[cacheKey] = entry
                lastSuggestionsKey = cacheKey
                lastSuggestionsAtMs = entry.atMs
            }
            if (quotes.isEmpty()) {
                suggestionsByAgentLatest[agentId] = entry
            }
        } else {
            synchronized(suggestionsLock) {
                lastSuggestionsKey = cacheKey
                lastSuggestionsAtMs = System.currentTimeMillis()
            }
        }
        if (activeAgentId == agentId && suggestionsSeq.get() == reqSeq) {
            val resolved = if (res.source == "busy" && res.quickPhrases.isEmpty()) {
                res.copy(quickPhrases = _homeState.value.suggestionSettings.quickPhrases)
            } else {
                res
            }
            _chatState.update {
                if (it.agentId == agentId) it.copy(suggestions = resolved, isSuggestionsLoading = false) else it
            }
        }
    } catch (_: Throwable) {
        if (activeAgentId == agentId && suggestionsSeq.get() == reqSeq) {
            _chatState.update {
                if (it.agentId == agentId) it.copy(isSuggestionsLoading = false) else it
            }
        }
    } finally {
        synchronized(suggestionsLock) {
            if (inFlightSuggestionsKey == cacheKey) inFlightSuggestionsKey = null
        }
    }
}


internal suspend fun ChatRepository.markEntryUnreadImpl(agentId: String, entryId: String): Result<Unit> = runCatching {
    explicitlyUnreadAgents.add(agentId)
    localReadWatermarks.remove(agentId)
    api.setAgentUnread(agentId, true)
    val entries = _chatState.value.entries
    val idx = entries.indexOfFirst { it.id == entryId }
    val prevId = if (idx > 0) entries[idx - 1].id else null
    savePersistedChatPosition(agentId, lastReadEntryId = prevId, unreadCount = 1)
    _chatState.update { st ->
        if (st.agentId == agentId) st.copy(unreadAnchorEntryId = entryId) else st
    }
    _homeState.update { st ->
        st.copy(
            agents = st.agents.map { ag ->
                if (ag.id == agentId) ag.copy(hasUnread = true, unreadCount = maxOf(1, ag.unreadCount)) else ag
            }
        )
    }
}


internal fun ChatRepository.reconnectNowImpl() {
    if (_homeState.value.isManualReconnecting) return
    offlineGraceCheckJob?.cancel()
    foregroundRetryRefreshJob?.cancel()
    manualReconnectJob?.cancel()
    _homeState.update {
        it.copy(
            isLoading = it.agents.isEmpty(),
            isOffline = true,
            isManualReconnecting = true,
            reconnectErrorMessage = null
        )
    }
    manualReconnectJob = scope.launch(Dispatchers.IO) {
        api.invalidateGatewayCache()
        runCatching { api.okHttpClient.connectionPool.evictAll() }
        val tailcatEnabled = Storage.isTailcatEnabled(context)
        val tcProbe = if (tailcatEnabled) {
            runCatching { TailcatManager.get().probeAndRecover(context, 4000, false) }.getOrNull()
        } else {
            null
        }
        eventStream.triggerReconnect(forceRefresh = true)
        val healthResult = runCatching { api.getHealthWithRoute() }
        if (healthResult.isFailure) {
            val isZh = runCatching { Localize.isChinese(context) }.getOrDefault(false)
            val reason = humanizeReconnectFailure(
                err = healthResult.exceptionOrNull(),
                tailcatEnabled = tailcatEnabled,
                tailcatReachable = tcProbe?.reachable,
                isZh = isZh
            )
            _homeState.update {
                it.copy(
                    isLoading = false,
                    isOffline = true,
                    isManualReconnecting = false,
                    reconnectErrorMessage = reason
                )
            }
            _reconnectFeedbackEvents.tryEmit(ReconnectFeedback(connected = false, detail = reason))
            return@launch
        }
        val routeHdr = healthResult.getOrNull()?.second?.takeIf { it.isNotBlank() }
        _homeState.update {
            it.copy(
                isLoading = false,
                isOffline = false,
                isStaleSnapshot = false,
                isManualReconnecting = false,
                reconnectErrorMessage = null,
                routeLabel = routeHdr ?: it.routeLabel
            )
        }
        launch { runCatching { refreshHomeFromHost() } }
        launch { runCatching { refreshActiveChat(force = true) } }
        scheduleOutboxRetrySweep(100L, ignoreBackoff = true)
        _reconnectFeedbackEvents.tryEmit(ReconnectFeedback(connected = true, detail = null))
    }
}

/**
 * Silently refreshes the active chat's tail window (on foreground resume, SSE reconnect,
 * or stale roster signal), merging newly arrived messages while preserving any older
 * paged history when overlapping. Never wipes displayed entries on network failure.
 */


internal suspend fun ChatRepository.refreshActiveChatImpl(targetAgentId: String?, force: Boolean) {
    val agentId = targetAgentId?.takeIf { it.isNotBlank() } ?: activeAgentId ?: return
    if (activeAgentId != agentId || !Storage.isPaired(context)) return
    if (force) {
        openChatRetryJob?.cancel()
        activeChatRefreshJob?.cancel()
        api.cancelInFlightInteractiveCalls()
    }
    val job = scope.launch(Dispatchers.IO) {
        activeChatRefreshMutex.withLock {
            if (activeAgentId != agentId || !Storage.isPaired(context)) return@withLock
            val now = System.currentTimeMillis()
            if (!force && lastActiveChatRefreshAgentId == agentId && (now - lastActiveChatRefreshAtMs) < 400L) {
                return@withLock
            }
            val agent = _homeState.value.agents.find { it.id == agentId }
            val expectsHistory = agent != null && (
                !agent.lastMessagePreview.isNullOrBlank() ||
                    !agent.lastMessageId.isNullOrBlank() ||
                    !agent.newestEntryId.isNullOrBlank() ||
                    agent.lastEntry != null
                )
            var lastPrimaryErr: Throwable? = null
            var primaryUnsupported = isTranscriptMethodKnownUnsupported(currentHostId, "openAgentWindowed")
            var window = if (primaryUnsupported) {
                null
            } else {
                runCatching { api.openAgentWindowed(agentId, limit = 80) }
                    .onFailure { err ->
                        lastPrimaryErr = err
                        if (isUnsupportedTranscriptRpc(err)) {
                            primaryUnsupported = true
                            markTranscriptMethodUnsupported(currentHostId, "openAgentWindowed")
                        }
                        android.util.Log.w("ChatRepository", "refreshActiveChat openAgentWindowed failed for $agentId: ${err.message}")
                    }
                    .getOrNull()
            }
            if (shouldFallbackTranscriptRpc(lastPrimaryErr, window, expectsHistory, primaryUnsupported)) {
                val fallbackCalls = listOf<Pair<String, suspend () -> TranscriptWindowResponse>>(
                    "getAgentTranscriptWindow" to { api.getAgentTranscriptWindow(agentId, limit = 80) },
                    "getAgentTranscriptTail" to { api.getAgentTranscriptTail(agentId, limit = 80) },
                    "getAgentTranscript" to { api.getAgentTranscript(agentId) }
                )
                for ((label, call) in fallbackCalls) {
                    if (label != "getAgentTranscript" && isTranscriptMethodKnownUnsupported(currentHostId, label)) {
                        continue
                    }
                    var callErr: Throwable? = null
                    var callUnsupported = false
                    val alt = runCatching { call() }
                        .onFailure { err ->
                            callErr = err
                            if (label != "getAgentTranscript" && isUnsupportedTranscriptRpc(err)) {
                                callUnsupported = true
                                markTranscriptMethodUnsupported(currentHostId, label)
                            }
                            android.util.Log.w("ChatRepository", "refreshActiveChat $label failed for $agentId: ${err.message}")
                        }
                        .getOrNull()
                    if (alt != null && (window == null || alt.entries.isNotEmpty())) {
                        window = alt
                        if (alt.entries.isNotEmpty()) break
                    } else if (callErr != null && !callUnsupported) {
                        break
                    }
                }
            }
            val resolvedWindow = window ?: return@withLock
            var windowEntries = resolvedWindow.entries
            var nextBeforeSeq = resolvedWindow.nextBeforeSeq
            var threadCounts = resolvedWindow.threadCounts

            var backfillAttempts = 0
            while (nextBeforeSeq != null && backfillAttempts < 3) {
                val visibleCount = TranscriptNormalizer.normalizeTranscript(windowEntries, threadCounts = threadCounts)
                    .count { it !is NormalizedChatItem.ToolGroup || TranscriptNormalizer.extractCuaScreenshots(it).isNotEmpty() }
                if (visibleCount > 0) break
                val older = if (isTranscriptMethodKnownUnsupported(currentHostId, "getAgentTranscriptWindow")) {
                    runCatching { api.getAgentTranscriptTail(agentId, beforeSeq = nextBeforeSeq, limit = 80) }.getOrNull()
                } else {
                    runCatching { api.getAgentTranscriptWindow(agentId, beforeSeq = nextBeforeSeq, limit = 80) }
                        .onFailure { err ->
                            if (isUnsupportedTranscriptRpc(err)) {
                                markTranscriptMethodUnsupported(currentHostId, "getAgentTranscriptWindow")
                            }
                        }
                        .getOrElse { runCatching { api.getAgentTranscriptTail(agentId, beforeSeq = nextBeforeSeq, limit = 80) }.getOrNull() }
                } ?: break
                if (older.entries.isEmpty()) break
                val seenIds = windowEntries.map { it.id }.toHashSet()
                windowEntries = older.entries.filter { it.id !in seenIds } + windowEntries
                nextBeforeSeq = older.nextBeforeSeq
                if (older.threadCounts.isNotEmpty()) {
                    threadCounts = threadCounts + older.threadCounts
                }
                backfillAttempts++
            }

            if (activeAgentId != agentId) return@withLock
            val currentState = _chatState.value
            val (mergedServer, mergedNextBeforeSeq) = mergeRefreshedTranscriptWindow(
                existingEntries = if (currentState.agentId == agentId) currentState.entries else emptyList(),
                freshWindowEntries = windowEntries,
                existingNextBeforeSeq = if (currentState.agentId == agentId) currentState.nextBeforeSeq else null,
                freshNextBeforeSeq = nextBeforeSeq
            )
            val mergedThreadCounts = if (currentState.agentId == agentId && currentState.threadCounts.isNotEmpty()) {
                currentState.threadCounts + threadCounts
            } else {
                threadCounts
            }
            val merged = mergeOutboxEntries(agentId, mergedServer)
            synchronized(pendingEntriesLock) {
                pendingTranscriptMap.clear()
                merged.forEach { pendingTranscriptMap[it.id] = it }
            }
            val tail = windowEntries.takeLast(80)
            val existingIds = if (currentState.agentId == agentId) currentState.entries.map { it.id }.toHashSet() else emptySet()
            val hadNewEntries = merged.any { it.id !in existingIds }
            val normalizedMerged = TranscriptNormalizer.normalizeTranscript(merged, threadCounts = mergedThreadCounts)
            agentThreadCountsCache[agentId] = mergedThreadCounts
            cacheTranscriptTail(agentId, tail, mergedThreadCounts, if (merged == tail) normalizedMerged else null)

            _chatState.update { cur ->
                if (cur.agentId != agentId) return@update cur
                val unchanged = cur.entries == merged &&
                    cur.threadCounts == mergedThreadCounts &&
                    cur.nextBeforeSeq == mergedNextBeforeSeq &&
                    cur.hasLoadedServerWindow
                if (unchanged) {
                    cur
                } else {
                    cur.copy(
                        entries = merged,
                        normalizedItems = normalizedMerged,
                        nextBeforeSeq = mergedNextBeforeSeq,
                        threadCounts = mergedThreadCounts,
                        isLoadingInitial = false,
                        hasLoadedServerWindow = true
                    )
                }
            }
            persistTranscriptTail(agentId, tail)

            val latestServerEntryId = windowEntries.lastOrNull()?.id
            val latestEntryTs = windowEntries.maxOfOrNull { it.effectiveTimestampMs } ?: 0L
            val settledWatermark = maxOf(System.currentTimeMillis(), latestEntryTs, localReadWatermarks[agentId] ?: 0L)
            if (agentId !in explicitlyUnreadAgents) {
                localReadWatermarks[agentId] = settledWatermark
                savePersistedChatPosition(
                    agentId = agentId,
                    lastReadEntryId = latestServerEntryId,
                    unreadCount = 0
                )
                runCatching { api.markAgentViewed(agentId) }
                runCatching { api.markAgentRead(agentId) }
                _homeState.update { st ->
                    st.copy(
                        agents = st.agents.map {
                            if (it.id == agentId) {
                                it.copy(
                                    hasUnread = false,
                                    unreadCount = 0,
                                    lastViewedAt = maxOf(it.lastViewedAt, settledWatermark)
                                )
                            } else it
                        }
                    )
                }
                scheduleHomeSnapshotSave()
            }
            lastActiveChatRefreshAgentId = agentId
            lastActiveChatRefreshAtMs = System.currentTimeMillis()
            if (hadNewEntries && agent?.isRunning != true) {
                inMemoryDismissedKeys.remove(agentId)
                loadSuggestions(agentId, isPrefetch = true)
            }
        }
    }
    activeChatRefreshJob = job
    job.join()
}


internal fun ChatRepository.dismissSuggestionsImpl(agentId: String, stateKey: String?) {
    val resolvedKey = stateKey ?: "${if (_chatState.value.agentId == agentId) _chatState.value.entries.lastOrNull()?.id.orEmpty() else ""}|"
    inMemoryDismissedKeys[agentId] = resolvedKey
    _chatState.update {
        if (it.agentId == agentId) it.copy(suggestionsDismissed = true) else it
    }
}


internal fun ChatRepository.isSuggestionsDismissed(agentId: String, stateKey: String? = null): Boolean {
    val dismissedKey = inMemoryDismissedKeys[agentId] ?: return false
    val currentKey = stateKey ?: "${if (_chatState.value.agentId == agentId) _chatState.value.entries.lastOrNull()?.id.orEmpty() else ""}|"
    return dismissedKey == currentKey
}


internal fun ChatRepository.clearSuggestionsDismissedImpl(agentId: String) {
    inMemoryDismissedKeys.remove(agentId)
    Storage.setLongPref(context, "suggestions_dismissed_${currentHostId}_$agentId", 0L)
    _chatState.update {
        if (it.agentId == agentId) it.copy(suggestionsDismissed = false) else it
    }
}


internal suspend fun ChatRepository.uploadUriAttachmentImpl(agentId: String, uri: Uri, onProgress: (Float) -> Unit): Triple<String, String, Long> = withContext(Dispatchers.IO) {
    val cr = context.contentResolver
    var displayName = "attachment.bin"
    var size = 0L
    cr.query(uri, null, null, null, null)?.use { c ->
        if (c.moveToFirst()) {
            val nameIdx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
            val sizeIdx = c.getColumnIndex(OpenableColumns.SIZE)
            if (nameIdx >= 0) displayName = c.getString(nameIdx) ?: displayName
            if (sizeIdx >= 0) size = c.getLong(sizeIdx)
        }
    }
    if (size <= 0L) {
        cr.openAssetFileDescriptor(uri, "r")?.use { afd ->
            if (afd.length > 0) size = afd.length
        }
    }
    val committed = api.uploadAttachmentChunked(
        agentId = agentId,
        filename = displayName,
        totalSize = size,
        streamProvider = { cr.openInputStream(uri) ?: InputStream.nullInputStream() },
        onProgress = onProgress
    )
    Triple(committed, displayName, size)
}

