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

internal fun ChatRepository.getPersistedChatPositionImpl(agentId: String): PersistedChatPosition {
    return ChatReadStateStore.get(context, currentHostId, agentId)
}


internal fun ChatRepository.savePersistedChatPositionImpl(agentId: String, lastReadEntryId: String?, unreadCount: Int?, scrollItemIndex: Int?, scrollItemOffset: Int?) {
    if (agentId.isBlank()) return
    ChatReadStateStore.update(context, currentHostId, agentId) { prev ->
        prev.copy(
            lastReadEntryId = lastReadEntryId ?: prev.lastReadEntryId,
            unreadCount = unreadCount ?: prev.unreadCount,
            scrollItemIndex = scrollItemIndex ?: prev.scrollItemIndex,
            scrollItemOffset = scrollItemOffset ?: prev.scrollItemOffset
        )
    }
}


internal fun ChatRepository.cacheTranscriptTail(
        agentId: String,
        tail: List<TranscriptEntry>,
        threadCounts: Map<String, Int> = agentThreadCountsCache[agentId].orEmpty(),
        normalized: List<NormalizedChatItem>? = null,
        skipNormalize: Boolean = false
    ) {
    agentTranscriptCache[agentId] = tail
    if (normalized != null) {
        agentNormalizedCache[agentId] = normalized
    } else if (!skipNormalize) {
        agentNormalizedCache[agentId] = TranscriptNormalizer.normalizeTranscript(tail, threadCounts = threadCounts)
    }
}


internal fun ChatRepository.scheduleTailPersist(agentId: String, tail: List<TranscriptEntry>) {
    tailPersistJob?.cancel()
    tailPersistJob = scope.launch(Dispatchers.IO) {
        delay(500L)
        runCatching { persistTranscriptTail(agentId, tail) }
    }
}


internal fun ChatRepository.scheduleBackgroundTailPersist(agentId: String, tail: List<TranscriptEntry>) {
    backgroundTailPersistJobs.remove(agentId)?.cancel()
    val job = scope.launch(Dispatchers.IO) {
        delay(600L)
        runCatching { persistTranscriptTail(agentId, tail) }
    }
    backgroundTailPersistJobs[agentId] = job
}

/**
 * Read-only background tail prefetch for stale non-active bots.
 * Strictly uses getAgentTranscriptWindow (never openAgentWindowed) so server unread state is preserved.
 */


internal fun ChatRepository.prefetchAgentTailReadOnlyIfStale(agent: AgentSummary) {
    val agentId = agent.id
    if (agentId.isBlank() || agentId == activeAgentId || !Storage.isPaired(context)) return
    if (openChatInitialInFlightAgentId != null) return
    val existing = agentTranscriptCache[agentId].orEmpty()
    if (!isActiveChatTranscriptStale(agent, existing)) return
    val now = System.currentTimeMillis()
    val prevAt = tailPrefetchTimestamps[agentId] ?: 0L
    if (now - prevAt < 4_000L) return
    if (!tailPrefetchInFlight.add(agentId)) return
    tailPrefetchTimestamps[agentId] = now
    val expectedEpoch = sessionEpoch.get()
    scope.launch(Dispatchers.IO) {
        try {
            tailPrefetchSemaphore.withPermit {
                if (expectedEpoch != sessionEpoch.get() || activeAgentId == agentId || !Storage.isPaired(context)) {
                    return@withPermit
                }
                val window = if (isTranscriptMethodKnownUnsupported(currentHostId, "getAgentTranscriptWindow")) {
                    runCatching { api.getAgentTranscriptTail(agentId, limit = 30) }.getOrNull()
                } else {
                    runCatching { api.getAgentTranscriptWindow(agentId, limit = 30) }
                        .onFailure { err ->
                            if (isUnsupportedTranscriptRpc(err)) {
                                markTranscriptMethodUnsupported(currentHostId, "getAgentTranscriptWindow")
                            }
                        }
                        .getOrNull()
                        ?: if (isTranscriptMethodKnownUnsupported(currentHostId, "getAgentTranscriptWindow")) {
                            runCatching { api.getAgentTranscriptTail(agentId, limit = 30) }.getOrNull()
                        } else null
                } ?: return@withPermit
                if (window.entries.isEmpty() || expectedEpoch != sessionEpoch.get()) return@withPermit
                var merged = agentTranscriptCache[agentId].orEmpty()
                for (e in window.entries) {
                    merged = upsertCachedTranscriptEntry(merged, e, maxEntries = 80)
                }
                if (merged.isEmpty()) return@withPermit
                val counts = agentThreadCountsCache[agentId].orEmpty() + window.threadCounts
                agentThreadCountsCache[agentId] = counts
                val normalized = TranscriptNormalizer.normalizeTranscript(merged, threadCounts = counts)
                agentTranscriptCache[agentId] = merged
                agentNormalizedCache[agentId] = normalized
                if (activeAgentId == agentId) {
                    val currentEntries = _chatState.value.entries
                    if (isActiveChatTranscriptStale(agent, currentEntries)) {
                        scope.launch { refreshActiveChat(agentId) }
                    }
                } else {
                    runCatching { persistTranscriptTail(agentId, merged) }
                }
            }
        } finally {
            tailPrefetchInFlight.remove(agentId)
        }
    }
}


internal fun ChatRepository.scheduleOpenChatRetry(agentId: String, delayMs: Long = 750L) {
    openChatRetryJob?.cancel()
    val expectedEpoch = sessionEpoch.get()
    openChatRetryJob = scope.launch(Dispatchers.IO) {
        delay(delayMs)
        if (expectedEpoch != sessionEpoch.get() || activeAgentId != agentId || !Storage.isPaired(context)) return@launch
        if (!_chatState.value.hasLoadedServerWindow || _chatState.value.agentId != agentId) {
            refreshActiveChat(agentId, force = false)
        }
    }
}

/**
 * Touch-down prewarm helper called when user presses down on a Home bot row.
 * Hydrates in-memory transcript + normalized caches from Room on IO immediately and
 * prefetches tail entries + suggestions with a 15-second per-agent cooldown.
 */


internal fun ChatRepository.prewarmChatImpl(agentId: String) {
    if (agentId.isBlank() || !Storage.isPaired(context)) return
    val now = System.currentTimeMillis()
    val prevAt = prewarmTimestamps[agentId] ?: 0L
    if (now - prevAt < 15_000L) return
    prewarmTimestamps[agentId] = now
    val hostId = currentHostId
    scope.launch(Dispatchers.IO) {
        // Warm in-memory ChatReadStateStore off the Main thread
        ChatReadStateStore.get(context, hostId, agentId)
        val existingTail = agentTranscriptCache[agentId]
        if (existingTail.isNullOrEmpty()) {
            val cached = db.transcriptCacheDao().getTranscript(HostKeyHelper.scopedKey(hostId, agentId))?.let { entity ->
                runCatching { json.decodeFromString<List<TranscriptEntry>>(entity.entriesJson) }.getOrNull()
            }
            if (!cached.isNullOrEmpty() && agentTranscriptCache[agentId].isNullOrEmpty()) {
                cacheTranscriptTail(agentId, cached)
            }
        } else if (agentNormalizedCache[agentId] == null) {
            agentNormalizedCache[agentId] = TranscriptNormalizer.normalizeTranscript(
                existingTail,
                threadCounts = agentThreadCountsCache[agentId].orEmpty()
            )
        }
        launch {
            runCatching {
                val window = api.openAgentWindowed(agentId, limit = 80)
                val tail = window.entries.takeLast(80)
                if (tail.isNotEmpty()) {
                    if (window.threadCounts.isNotEmpty()) {
                        agentThreadCountsCache[agentId] = window.threadCounts
                    }
                    cacheTranscriptTail(agentId, tail, window.threadCounts)
                    persistTranscriptTail(agentId, tail)
                }
            }
        }
        launch {
            val agentIsRunning = _homeState.value.agents.find { it.id == agentId }?.isRunning == true
            if (!agentIsRunning) {
                prefetchSuggestionsIntoCache(agentId)
            }
        }
    }
}


internal fun ChatRepository.syncMarkReadToHost(agentId: String, force: Boolean = false) {
    if (agentId.isBlank() || !Storage.isPaired(context)) return
    val now = System.currentTimeMillis()
    val prev = lastMarkReadSentAt[agentId] ?: 0L
    if (!force && (now - prev) < 500L) return
    lastMarkReadSentAt[agentId] = now
    scope.launch {
        runCatching { api.markAgentRead(agentId) }
        runCatching { api.markAgentViewed(agentId) }
    }
}

/**
 * Synchronously primes chatState from in-memory transcript & pre-normalized caches before
 * navigation/Frame 0 so entering or returning to a chat never flashes a loading spinner
 * or runs normalization/disk I/O on the Main thread.
 */


internal fun ChatRepository.getCachedTranscriptEntriesImpl(agentId: String): List<TranscriptEntry> =
    agentTranscriptCache[agentId].orEmpty()


internal fun ChatRepository.getPeekPreviewBubblesFromMemoryImpl(agentId: String, maxMessages: Int): List<PeekPreviewBubble> =
    extractPeekPreviewBubbles(agentTranscriptCache[agentId].orEmpty(), maxMessages)


internal suspend fun ChatRepository.loadPeekPreviewBubblesImpl(agentId: String, maxMessages: Int): List<PeekPreviewBubble> {
    if (agentId.isBlank()) return emptyList()
    val memory = agentTranscriptCache[agentId]
    if (!memory.isNullOrEmpty()) {
        return extractPeekPreviewBubbles(memory, maxMessages)
    }
    val hostId = currentHostId
    return withContext(Dispatchers.IO) {
        val cached = db.transcriptCacheDao().getTranscript(HostKeyHelper.scopedKey(hostId, agentId))?.let { entity ->
            runCatching { json.decodeFromString<List<TranscriptEntry>>(entity.entriesJson) }.getOrNull()
        }.orEmpty()
        if (cached.isNotEmpty() && agentTranscriptCache[agentId].isNullOrEmpty()) {
            cacheTranscriptTail(agentId, cached)
        }
        extractPeekPreviewBubbles(cached, maxMessages)
    }
}


internal fun ChatRepository.getCachedAgentExchangeImpl(agentId: String, peerAgentId: String): List<AgentExchangeMessage> =
    agentExchangeCache["$agentId::$peerAgentId"].orEmpty()


internal fun ChatRepository.putCachedAgentExchangeImpl(agentId: String, peerAgentId: String, messages: List<AgentExchangeMessage>) {
    if (agentId.isBlank() || peerAgentId.isBlank()) return
    if (messages.isEmpty()) return
    agentExchangeCache["$agentId::$peerAgentId"] = messages
}


internal fun ChatRepository.getCachedBotDetailImpl(agentId: String): BotDetailCacheEntry? = botDetailCache[agentId]


internal fun ChatRepository.putCachedBotDetailImpl(agentId: String, entry: BotDetailCacheEntry) {
    if (agentId.isBlank()) return
    botDetailCache[agentId] = entry
}


internal fun ChatRepository.getCachedNotifFrequencyImpl(): String = cachedNotificationFrequency


internal fun ChatRepository.setCachedNotifFrequencyImpl(freq: String) {
    if (freq.isNotBlank()) cachedNotificationFrequency = freq
}


internal fun ChatRepository.syncNotificationSettingsFromHostImpl(resp: NotificationSettingsResponse) {
    setCachedNotifFrequency(resp.frequency)
    var changed = false
    resp.playSound?.let { remotePlay ->
        if (_homeState.value.playNotificationSound != remotePlay) {
            Storage.setStringPref(context, "play_notification_sound", if (remotePlay) "1" else "0")
            _homeState.update { it.copy(playNotificationSound = remotePlay) }
            changed = true
        }
    }
    val remoteSound = resp.sound?.trim()
    if (!remoteSound.isNullOrEmpty() && !remoteSound.equals("none", ignoreCase = true)) {
        val localSound = _homeState.value.selectedSoundResName
        if (localSound != NotificationService.SOUND_KEY_CUSTOM) {
            val normalized = NotificationService.normalizeSoundKey(remoteSound)
            if (normalized != NotificationService.SOUND_KEY_CUSTOM && normalized != localSound) {
                Storage.setStringPref(context, "notification_sound_key", normalized)
                _homeState.update { it.copy(selectedSoundResName = normalized) }
                changed = true
            }
        }
    }
    if (changed) {
        runCatching { NotificationService.createChannels(context) }
    }
}


internal fun ChatRepository.primeChatFromMemoryCacheImpl(agentId: String) {
    if (agentId.isBlank()) return
    val current = _chatState.value
    if (current.agentId == agentId && current.entries.isNotEmpty()) return
    val cached = agentTranscriptCache[agentId] ?: return
    val cachedThreadCounts = agentThreadCountsCache[agentId].orEmpty()
    val cachedNormalized = agentNormalizedCache[agentId]
        ?: TranscriptNormalizer.normalizeTranscript(cached, threadCounts = cachedThreadCounts).also {
            agentNormalizedCache[agentId] = it
        }
    val agent = _homeState.value.agents.find { it.id == agentId }
    val lastViewedAt = agent?.lastViewedAt ?: 0L
    val persistedPos = getPersistedChatPosition(agentId)
    val agentActuallyUnread = agent != null && (
        agent.hasUnread ||
            agent.unreadCount > 0 ||
            (lastViewedAt > 0L && (agent.lastMessageAt ?: 0L) > lastViewedAt && agent.lastMessageAuthorId != "user")
        )
    val isExplicitUnread = agentId in explicitlyUnreadAgents
    val latestUserTs = cached.lastOrNull { it.role == "user" || it.kind == "user-attachment" }?.effectiveTimestampMs ?: 0L
    val effectiveLastViewedAt = if (agentActuallyUnread) {
        if (isExplicitUnread) lastViewedAt else maxOf(lastViewedAt, latestUserTs)
    } else 0L
    val initialUnreadAnchor = if (agentActuallyUnread) {
        resolveUnreadAnchorFromLastRead(
            entries = cached,
            lastReadEntryId = persistedPos.lastReadEntryId,
            lastViewedAtMs = effectiveLastViewedAt,
            isExplicitUnread = isExplicitUnread
        )
    } else {
        null
    }
    inMemoryDismissedKeys.remove(agentId)
    val preservedSuggestions = lookupPreservedSuggestions(agentId, cached.lastOrNull()?.id.orEmpty())
    _chatState.value = ChatSessionState(
        agentId = agentId,
        entries = cached,
        normalizedItems = cachedNormalized,
        threadCounts = cachedThreadCounts,
        isLoadingInitial = false,
        hasLoadedServerWindow = false,
        initialLastViewedAt = effectiveLastViewedAt,
        windowReachesBoundary = TranscriptNormalizer.windowReachesBoundary(cached, null, effectiveLastViewedAt),
        unreadAnchorEntryId = initialUnreadAnchor,
        suggestions = preservedSuggestions,
        suggestionsDismissed = false
    )
}


internal suspend fun ChatRepository.openChatImpl(agentId: String) {
    activeAgentId = agentId
    val wasExplicitUnread = explicitlyUnreadAgents.remove(agentId)
    streamFlushPacer.reset()
    deferredOpenHomeReadSyncJob?.cancel()
    val agent = _homeState.value.agents.find { it.id == agentId }
    val lastViewedAt = agent?.lastViewedAt ?: 0L
    val eagerWatermark = maxOf(System.currentTimeMillis(), agent?.lastMessageAt ?: 0L)
    localReadWatermarks[agentId] = maxOf(eagerWatermark, localReadWatermarks[agentId] ?: 0L)

    withContext(Dispatchers.IO) {
        val persistedPos = getPersistedChatPosition(agentId)
        val agentActuallyUnread = agent != null && (
            agent.hasUnread ||
                agent.unreadCount > 0 ||
                (lastViewedAt > 0L && (agent.lastMessageAt ?: 0L) > lastViewedAt && agent.lastMessageAuthorId != "user")
            )
        val isExplicitUnreadOnOpen = wasExplicitUnread
        val effectiveLastViewedAt = if (agentActuallyUnread) lastViewedAt else 0L

        // Defer exiting HomeScreen read-clear & SharedPreferences writes until after the 320ms
        // NavHost slide-in transition finishes so HomeScreen never recomposes mid-animation.
        deferredOpenHomeReadSyncJob = scope.launch(Dispatchers.IO) {
            delay(360L)
            if (activeAgentId != agentId) return@launch
            markAllNotificationsRead()
            savePersistedChatPosition(
                agentId = agentId,
                unreadCount = 0,
                scrollItemIndex = if (agentActuallyUnread) persistedPos.scrollItemIndex else 0,
                scrollItemOffset = if (agentActuallyUnread) persistedPos.scrollItemOffset else 0
            )
            _homeState.update { st ->
                st.copy(
                    agents = st.agents.map {
                        if (it.id == agentId) {
                            it.copy(
                                hasUnread = false,
                                unreadCount = 0,
                                lastViewedAt = maxOf(it.lastViewedAt, eagerWatermark)
                            )
                        } else it
                    }
                )
            }
            scheduleHomeSnapshotSave()
            syncMarkReadToHost(agentId, force = true)
        }

        val cacheKey = HostKeyHelper.scopedKey(currentHostId, agentId)
        val cached = agentTranscriptCache[agentId]
            ?: db.transcriptCacheDao().getTranscript(cacheKey)?.let { entity ->
                runCatching { json.decodeFromString<List<TranscriptEntry>>(entity.entriesJson) }.getOrNull()
            }
            ?: emptyList()

        val withOutbox = mergeOutboxEntries(agentId, cached)
        synchronized(pendingEntriesLock) {
            pendingTranscriptMap.clear()
            withOutbox.forEach { pendingTranscriptMap[it.id] = it }
        }

        val cachedLatestUserTs = withOutbox.lastOrNull { it.role == "user" || it.kind == "user-attachment" }?.effectiveTimestampMs ?: 0L
        val initialEffectiveLastViewedAt = if (agentActuallyUnread) {
            if (isExplicitUnreadOnOpen) effectiveLastViewedAt else maxOf(effectiveLastViewedAt, cachedLatestUserTs)
        } else 0L
        val initialUnreadAnchor = if (agentActuallyUnread) {
            resolveUnreadAnchorFromLastRead(
                entries = withOutbox,
                lastReadEntryId = persistedPos.lastReadEntryId,
                lastViewedAtMs = initialEffectiveLastViewedAt,
                isExplicitUnread = isExplicitUnreadOnOpen
            )
        } else {
            null
        }

        val cachedThreadCounts = agentThreadCountsCache[agentId].orEmpty()
        val existingChat = _chatState.value
        val sameEntriesAlreadyShown = existingChat.agentId == agentId &&
            existingChat.entries == withOutbox &&
            existingChat.threadCounts == cachedThreadCounts
        if (!sameEntriesAlreadyShown) {
            val normalized = if (withOutbox == cached) {
                agentNormalizedCache[agentId]
                    ?: TranscriptNormalizer.normalizeTranscript(withOutbox, threadCounts = cachedThreadCounts).also {
                        agentNormalizedCache[agentId] = it
                    }
            } else {
                TranscriptNormalizer.normalizeTranscript(withOutbox, threadCounts = cachedThreadCounts)
            }
            inMemoryDismissedKeys.remove(agentId)
            val preservedSuggestions = lookupPreservedSuggestions(agentId, withOutbox.lastOrNull()?.id.orEmpty())
            val preserveLoading = existingChat.agentId == agentId && existingChat.isSuggestionsLoading
            _chatState.value = ChatSessionState(
                agentId = agentId,
                entries = withOutbox,
                normalizedItems = normalized,
                threadCounts = cachedThreadCounts,
                isLoadingInitial = withOutbox.isEmpty(),
                hasLoadedServerWindow = false,
                initialLastViewedAt = initialEffectiveLastViewedAt,
                windowReachesBoundary = TranscriptNormalizer.windowReachesBoundary(withOutbox, null, initialEffectiveLastViewedAt),
                unreadAnchorEntryId = initialUnreadAnchor,
                suggestions = preservedSuggestions,
                isSuggestionsLoading = preserveLoading,
                suggestionsDismissed = false
            )
            prewarmActiveChatRenderCaches(agentId, normalized)
        } else if (existingChat.isLoadingInitial || existingChat.unreadAnchorEntryId != initialUnreadAnchor) {
            _chatState.update {
                it.copy(
                    isLoadingInitial = false,
                    unreadAnchorEntryId = initialUnreadAnchor
                )
            }
        }

    openChatRetryJob?.cancel()
    openChatInitialInFlightAgentId = agentId
    // When memory cache already primed Frame 0 for an already-read & non-stale chat, yield briefly so slide-in frames stay unobstructed.
    val isCachedStale = agent != null && isActiveChatTranscriptStale(agent, withOutbox)
    if (sameEntriesAlreadyShown && withOutbox.isNotEmpty() && !agentActuallyUnread && !isCachedStale) {
        delay(120L)
        if (activeAgentId != agentId) {
            if (openChatInitialInFlightAgentId == agentId) openChatInitialInFlightAgentId = null
            return@withContext
        }
    }

    try {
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
                    android.util.Log.w("ChatRepository", "openAgentWindowed failed for $agentId: ${err.message}")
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
                        android.util.Log.w("ChatRepository", "$label failed for $agentId: ${err.message}")
                    }
                    .getOrNull()
                if (alt != null && (window == null || alt.entries.isNotEmpty())) {
                    window = alt
                    if (alt.entries.isNotEmpty()) break
                } else if (callErr != null && !callUnsupported) {
                    // Do not cascade across remaining RPCs on a pure transport/timeout failure.
                    lastPrimaryErr = callErr
                    break
                }
            }
        }
        if (window == null && lastPrimaryErr != null) {
            if (activeAgentId == agentId) {
                _chatState.update { it.copy(isLoadingInitial = false, hasLoadedServerWindow = false) }
                scheduleOpenChatRetry(agentId, 750L)
            }
            return@withContext
        }
        val resolvedWindow = window ?: TranscriptWindowResponse()
        var windowEntries = resolvedWindow.entries
        var nextBeforeSeq = resolvedWindow.nextBeforeSeq
        var threadCounts = resolvedWindow.threadCounts

        // Auto-backfill if the newest tail window only contains hidden tool/telemetry entries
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

        if (activeAgentId != agentId) return@withContext
        val merged = mergeOutboxEntries(agentId, windowEntries)
        synchronized(pendingEntriesLock) {
            pendingTranscriptMap.clear()
            merged.forEach { pendingTranscriptMap[it.id] = it }
        }
        val tail = windowEntries.takeLast(80)
        val normalizedMerged = TranscriptNormalizer.normalizeTranscript(merged, threadCounts = threadCounts)
        agentThreadCountsCache[agentId] = threadCounts
        val normalizedTail = if (merged == tail) normalizedMerged else null
        cacheTranscriptTail(agentId, tail, threadCounts, normalizedTail)
        val isExplicitUnreadNow = agentId in explicitlyUnreadAgents
        val mergedLatestUserTs = merged.lastOrNull { it.role == "user" || it.kind == "user-attachment" }?.effectiveTimestampMs ?: 0L
        val resolvedInitialLastViewedAt = if (agentActuallyUnread) {
            if (isExplicitUnreadNow) effectiveLastViewedAt else maxOf(effectiveLastViewedAt, mergedLatestUserTs)
        } else 0L
        val reachesBoundary = TranscriptNormalizer.windowReachesBoundary(merged, nextBeforeSeq, resolvedInitialLastViewedAt)
        val resolvedAnchor = if (agentActuallyUnread) {
            val existingExplicitAnchor = if (isExplicitUnreadNow) {
                _chatState.value.unreadAnchorEntryId?.takeIf { id -> merged.any { it.id == id } }
            } else null
            existingExplicitAnchor ?: resolveUnreadAnchorFromLastRead(
                entries = merged,
                lastReadEntryId = persistedPos.lastReadEntryId,
                lastViewedAtMs = resolvedInitialLastViewedAt,
                isExplicitUnread = isExplicitUnreadNow
            )
        } else {
            null
        }
        _chatState.update { cur ->
            val unchanged = cur.agentId == agentId &&
                cur.entries == merged &&
                cur.threadCounts == threadCounts &&
                cur.unreadAnchorEntryId == resolvedAnchor &&
                cur.initialLastViewedAt == resolvedInitialLastViewedAt
            if (unchanged) {
                cur.copy(
                    nextBeforeSeq = nextBeforeSeq,
                    windowReachesBoundary = reachesBoundary,
                    isLoadingInitial = false,
                    hasLoadedServerWindow = true
                )
            } else {
                cur.copy(
                    entries = merged,
                    normalizedItems = normalizedMerged,
                    nextBeforeSeq = nextBeforeSeq,
                    threadCounts = threadCounts,
                    initialLastViewedAt = resolvedInitialLastViewedAt,
                    windowReachesBoundary = reachesBoundary,
                    unreadAnchorEntryId = resolvedAnchor,
                    isLoadingInitial = false,
                    hasLoadedServerWindow = true
                )
            }
        }
        // Secondary metadata runs AFTER the chat window is already rendered so openAgentWindowed has zero contention.
        prewarmActiveChatRenderCaches(agentId, normalizedMerged)
        scope.launch(Dispatchers.IO) {
            refreshSuggestionSettingsIfStale()
        }
        scope.launch(Dispatchers.IO) {
            val agentIsRunning = agent?.isRunning == true || agent?.isComposingMessage == true
            if (!agentIsRunning) {
                prefetchSuggestionsIntoCache(agentId)
            }
        }
        scope.launch(Dispatchers.IO) {
            refreshPluginRuntime(agentId)
        }
        scope.launch(Dispatchers.IO) {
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
            if (activeAgentId == agentId) {
                loadSuggestions(agentId)
            }
        }
    } catch (e: Throwable) {
        android.util.Log.w("ChatRepository", "openChat failed for $agentId", e)
        _chatState.update { it.copy(isLoadingInitial = false, hasLoadedServerWindow = false) }
        scheduleOpenChatRetry(agentId, 750L)
    } finally {
        if (openChatInitialInFlightAgentId == agentId) {
            openChatInitialInFlightAgentId = null
        }
    }
    }
}


internal fun ChatRepository.resolveUnreadAnchorFromLastRead(
        entries: List<TranscriptEntry>,
        lastReadEntryId: String?,
        lastViewedAtMs: Long = 0L,
        isExplicitUnread: Boolean = false
    ): String? = ChatRepository.resolveUnreadAnchorFromLastRead(
    entries = entries,
    lastReadEntryId = lastReadEntryId,
    lastViewedAtMs = lastViewedAtMs,
    isExplicitUnread = isExplicitUnread
)


internal fun ChatRepository.closeChatImpl(closingAgentId: String?) {
    val currentActiveId = activeAgentId
    val isClosingActive = closingAgentId == null || currentActiveId == closingAgentId
    val closingId = closingAgentId ?: currentActiveId
    if (isClosingActive) {
        activeAgentId = null
        deferredOpenHomeReadSyncJob?.cancel()
        coalesceFlushJob?.cancel()
        prewarmRenderJob?.cancel()
        prewarmRenderJob = null
        streamFlushPacer.reset()
        api.cancelInlineCompletion()
    }
    if (!closingId.isNullOrBlank() && closingId !in explicitlyUnreadAgents) {
        val agentLastAt = _homeState.value.agents.find { it.id == closingId }?.lastMessageAt ?: 0L
        val tailTs = _chatState.value.entries.maxOfOrNull { it.effectiveTimestampMs } ?: 0L
        val closingWatermark = maxOf(System.currentTimeMillis(), agentLastAt, tailTs, localReadWatermarks[closingId] ?: 0L)
        localReadWatermarks[closingId] = closingWatermark
        val closingTail = agentTranscriptCache[closingId]
        val closingTailJob = tailPersistJob
        if (isClosingActive) {
            tailPersistJob = null
        }
        scope.launch(Dispatchers.IO) {
            closingTailJob?.cancel()
            savePersistedChatPosition(agentId = closingId, unreadCount = 0)
            if (!closingTail.isNullOrEmpty()) {
                runCatching { persistTranscriptTail(closingId, closingTail) }
            }
        }
        _homeState.update { st ->
            val target = st.agents.find { it.id == closingId }
            if (target != null && (target.hasUnread || target.unreadCount > 0 || target.lastViewedAt < closingWatermark)) {
                st.copy(
                    agents = st.agents.map { ag ->
                        if (ag.id == closingId) {
                            ag.copy(
                                hasUnread = false,
                                unreadCount = 0,
                                lastViewedAt = maxOf(ag.lastViewedAt, closingWatermark)
                            )
                        } else ag
                    }
                )
            } else {
                st
            }
        }
        scheduleHomeSnapshotSave()
        syncMarkReadToHost(closingId, force = true)
    }
}


internal suspend fun ChatRepository.loadOlderMessagesImpl() {
    val current = _chatState.value
    val beforeSeq = current.nextBeforeSeq ?: return
    if (current.isLoadingOlder || current.agentId.isBlank()) return

    _chatState.update { it.copy(isLoadingOlder = true) }
    try {
        withContext(Dispatchers.IO) {
            val res = runCatching { api.getAgentTranscriptWindow(current.agentId, beforeSeq = beforeSeq, limit = 80) }
                .getOrElse { api.getAgentTranscriptTail(current.agentId, beforeSeq = beforeSeq, limit = 80) }
            if (activeAgentId != current.agentId) return@withContext
            synchronized(pendingEntriesLock) {
                val combined = (res.entries + pendingTranscriptMap.values)
                    .distinctBy { it.id }
                    .sortedBy { it.seq }
                pendingTranscriptMap.clear()
                combined.forEach { pendingTranscriptMap[it.id] = it }
                val list = pendingTranscriptMap.values.toList()
                val nextCounts = _chatState.value.threadCounts + res.threadCounts
                val lastViewed = _chatState.value.initialLastViewedAt
                val reachesBoundary = TranscriptNormalizer.windowReachesBoundary(list, res.nextBeforeSeq, lastViewed)
                val rawNormalized = TranscriptNormalizer.normalizeTranscript(list, threadCounts = nextCounts)
                val normalized = TranscriptNormalizer.reuseUnchangedItems(current.normalizedItems, rawNormalized)
                val olderEntryIds = res.entries.mapTo(HashSet(res.entries.size * 2)) { it.id }
                val newlyLoadedItems = normalized.filter { it.entryId in olderEntryIds }
                _chatState.update {
                    it.copy(
                        entries = list,
                        normalizedItems = normalized,
                        nextBeforeSeq = res.nextBeforeSeq,
                        threadCounts = nextCounts,
                        windowReachesBoundary = reachesBoundary,
                        isLoadingOlder = false
                    )
                }
                if (newlyLoadedItems.isNotEmpty()) {
                    prewarmActiveChatRenderCaches(current.agentId, newlyLoadedItems, maxMessages = 60, maxImages = 12)
                }
            }
        }
        } catch (ce: CancellationException) {
            _chatState.update { it.copy(isLoadingOlder = false) }
            throw ce
        } catch (_: Throwable) {
            _chatState.update { it.copy(isLoadingOlder = false) }
        }
}


internal fun ChatRepository.prewarmActiveChatRenderCaches(
    agentId: String,
    items: List<NormalizedChatItem>,
    maxMessages: Int = 60,
    maxImages: Int = 12
) {
    if (agentId.isBlank() || items.isEmpty()) return
    prewarmRenderJob?.cancel()
    prewarmRenderJob = scope.launch(Dispatchers.Default) {
        val appearance = _homeState.value.appearance.lowercase()
        val isDark = when (appearance) {
            "dark" -> true
            "light" -> false
            else -> {
                val mode = context.resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK
                mode == android.content.res.Configuration.UI_MODE_NIGHT_YES
            }
        }
        val textColor = if (isDark) dev.rokbot.app.ui.theme.SandDarkColors.assistantBubbleText
        else dev.rokbot.app.ui.theme.SandLightColors.assistantBubbleText
        val bodyCodeSize = androidx.compose.ui.unit.TextUnit(17f * 0.93f, androidx.compose.ui.unit.TextUnitType.Sp)
        val mentionLookup = dev.rokbot.app.ui.chat.AgentMentionLookup.fromAgents(_homeState.value.agents)
        val activePluginRules = dev.rokbot.app.ui.chat.buildActivePluginDeepLinkRules(_homeState.value.pluginRuntime)
        val isZh = Localize.isChinese(context)

        var warmedMessages = 0
        for (i in items.indices.reversed()) {
            if (activeAgentId != agentId || !isActive) return@launch
            if (warmedMessages >= maxMessages) break
            val bubble = items[i] as? NormalizedChatItem.MessageBubble ?: continue
            val sanitized = if (bubble.isUser) bubble.content else TranscriptNormalizer.stripThinkingTags(bubble.content)
            val lift = dev.rokbot.app.ui.chat.applyLinkLift(sanitized, bubble.isStreaming)
            if (!bubble.isStreaming) {
                dev.rokbot.app.ui.chat.extractCanvasLinkRefs(bubble.content)
            }
            if (!bubble.isUser && lift.displayContent.isNotBlank()) {
                val blocks = dev.rokbot.app.ui.chat.RokBotMarkdownParser.parseBlocks(lift.displayContent)
                for (block in blocks) {
                    if (activeAgentId != agentId || !isActive) return@launch
                    when (block) {
                        is dev.rokbot.app.ui.chat.MarkdownBlock.Prose -> {
                            val elements = dev.rokbot.app.ui.chat.RokBotMarkdownParser.parseProseElements(block.markdown)
                            for (el in elements) {
                                val text = when (el) {
                                    is dev.rokbot.app.ui.chat.ProseElement.Heading -> el.text
                                    is dev.rokbot.app.ui.chat.ProseElement.BulletItem -> el.text
                                    is dev.rokbot.app.ui.chat.ProseElement.OrderedItem -> el.text
                                    is dev.rokbot.app.ui.chat.ProseElement.Paragraph -> el.text
                                }
                                if (text.isNotBlank() && text.length <= 4000) {
                                    val codeSize = if (el is dev.rokbot.app.ui.chat.ProseElement.Heading) {
                                        val hSize = if (el.level <= 3) 20f else if (el.level == 4) 17f else 15f
                                        androidx.compose.ui.unit.TextUnit(hSize * 0.93f, androidx.compose.ui.unit.TextUnitType.Sp)
                                    } else bodyCodeSize
                                    dev.rokbot.app.ui.chat.prewarmInlineMarkdownText(
                                        raw = text,
                                        textColor = textColor,
                                        linkColor = textColor,
                                        inlineCodeSize = codeSize,
                                        mentionLookup = mentionLookup,
                                        isDark = isDark,
                                        isUserBubble = false,
                                        includeFavicons = true,
                                        activePluginDeepLinks = activePluginRules,
                                        isZh = isZh
                                    )
                                }
                            }
                        }
                        is dev.rokbot.app.ui.chat.MarkdownBlock.CodeBlock -> {
                            dev.rokbot.app.ui.chat.CodeHighlighter.highlight(block.code, block.lang, isDark = isDark)
                        }
                        else -> Unit
                    }
                }
            } else if (bubble.isUser && lift.displayContent.isNotBlank() && lift.displayContent.length <= 4000) {
                val userTextColor = if (isDark) dev.rokbot.app.ui.theme.SandDarkColors.userBubbleText
                else dev.rokbot.app.ui.theme.SandLightColors.userBubbleText
                dev.rokbot.app.ui.chat.prewarmInlineMarkdownText(
                    raw = lift.displayContent,
                    textColor = userTextColor,
                    linkColor = userTextColor,
                    inlineCodeSize = bodyCodeSize,
                    mentionLookup = mentionLookup,
                    isDark = isDark,
                    isUserBubble = true,
                    includeFavicons = true,
                    activePluginDeepLinks = activePluginRules,
                    isZh = isZh
                )
            }
            warmedMessages++
            if (warmedMessages % 6 == 0) yield()
        }

        if (activeAgentId == agentId && isActive) {
            dev.rokbot.app.ui.chat.prewarmAttachmentImages(
                context = context,
                agentId = agentId,
                hostKey = api.currentHostStorageKey(),
                items = items,
                maxImages = maxImages
            )
        }
    }
}

internal fun ChatRepository.buildOutboxAttachments(item: OutboxItemEntity): List<AttachmentRef> {
    val committed = runCatching { json.decodeFromString<List<String>>(item.attachmentPathsJson) }.getOrDefault(emptyList())
    val names = runCatching { json.decodeFromString<List<String>>(item.attachmentNamesJson) }.getOrDefault(emptyList())
    val pending = runCatching { json.decodeFromString<List<PendingUploadItem>>(item.pendingUploadsJson) }.getOrDefault(emptyList())
    val out = mutableListOf<AttachmentRef>()
    committed.forEachIndexed { idx, path ->
        out.add(
            AttachmentRef(
                path = path,
                fileName = names.getOrNull(idx) ?: path.substringAfterLast('/')
            )
        )
    }
    pending.forEach { p ->
        if (p.committedPath == null) {
            out.add(
                AttachmentRef(
                    path = p.localUri,
                    url = p.localUri,
                    fileName = p.name,
                    mimeType = p.mimeType,
                    sizeBytes = p.size,
                    durationMs = p.durationMs,
                    width = p.width,
                    height = p.height
                )
            )
        }
    }
    return out
}


internal suspend fun ChatRepository.mergeOutboxEntries(agentId: String, hostEntries: List<TranscriptEntry>): List<TranscriptEntry> {
    val outbox = db.outboxDao().getOutboxForAgent(currentHostId, agentId)
    if (outbox.isEmpty()) return hostEntries
    val initialLocalStatus = computeOptimisticLocalStatus(_homeState.value.isOffline, eventStream.connectionState.value)
    val hostNonces = hostEntries.mapNotNull { it.clientNonce }.toSet()
    val extra = mutableListOf<TranscriptEntry>()
    for (item in outbox) {
        if (item.clientNonce in hostNonces) {
            db.outboxDao().deleteItem(item.id)
            continue
        }
        val atts = buildOutboxAttachments(item).takeIf { it.isNotEmpty() }
        extra.add(
            TranscriptEntry(
                kind = "message",
                id = "local-${item.id}",
                seq = Long.MAX_VALUE - 1000L + extra.size,
                timestampMs = item.createdAt,
                clientNonce = item.clientNonce,
                role = "user",
                content = item.prompt,
                attachments = atts,
                localStatus = when {
                    item.attempts == 0 && !item.permanentFailure -> initialLocalStatus
                    else -> "failed"
                },
                localError = item.lastError
            )
        )
    }
    return hostEntries + extra
}

