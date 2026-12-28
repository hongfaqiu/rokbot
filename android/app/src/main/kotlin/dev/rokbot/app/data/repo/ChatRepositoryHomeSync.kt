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

internal fun ChatRepository.loadInitialPreferences(): HomeUiState {
    val appearance = Storage.getThemePreference(context) ?: "auto"
    val language = Localize.getPreferredLanguage(context) ?: "auto"
    val sound = Storage.getStringPref(context, "notification_sound_key", "ping_1_open_blip")
    val playSound = Storage.getStringPref(context, "play_notification_sound", "1") != "0"
    val haptics = Storage.getStringPref(context, "haptics_enabled", "1") != "0"
    val botColorInChat = Storage.getStringPref(context, "bot_color_in_chat", "0") == "1"
    val streamingReplies = Storage.getStringPref(context, "streaming_replies", "0") == "1"
    val avatarStyle = RokBotAvatarManager.getStyle(context) ?: BotAvatarStyle.defaultStyle.id
    val listArrangement = normalizeListArrangement(Storage.getStringPref(context, "listArrangement", "official"))
    val isPaired = Storage.isPaired(context)
    val initialHostId = HostKeyHelper.hostId(
        Storage.getGatewayUrl(context),
        Storage.getDeviceId(context),
        Storage.getAccountUserId(context) ?: Storage.getAccountUsername(context)
    )
    currentHostId = initialHostId
    val initialCollapsed = loadCollapsedMirror(initialHostId)
    val cachedSuggestions = loadSuggestionSettingsCache(initialHostId)
    val savedAccounts = runCatching { SavedAccountStore.load(context) }.getOrDefault(emptyList())
    val onboardingDone = runCatching {
        Storage.getStringPref(context, "onboarding_completed_v1", "0") == "1"
    }.getOrDefault(false)
    // Synchronous cold-start roster cache so Home paints immediately without spinner flicker
    val coldRoster = if (isPaired) ColdStartRosterCache.readSync(context, initialHostId) else null
    val coldAgents = coldRoster?.agents.orEmpty().map { ag ->
        val persisted = ChatReadStateStore.get(context, initialHostId, ag.id)
        val serverKnowsRead = ag.lastViewedAt >= (ag.lastMessageAt ?: 0L)
        val suppressLocalUnread = ag.isRunning ||
            ag.isComposingMessage ||
            ag.lastMessageAuthorId == "user" ||
            ag.lastMessagePreviewSource == "user"
        if (!serverKnowsRead && !suppressLocalUnread && persisted.unreadCount > 0 && ag.unreadCount == 0 && !ag.hasUnread) {
            ag.copy(hasUnread = true, unreadCount = persisted.unreadCount)
        } else {
            ag
        }
    }
    val coldIsStale = coldRoster != null && (System.currentTimeMillis() - coldRoster.savedAt) > 7L * 24L * 3600L * 1000L
    return HomeUiState(
        isPaired = isPaired,
        isOffline = coldIsStale,
        isStaleSnapshot = coldIsStale,
        agents = coldAgents,
        hostSettings = reconcileHostSettingsNotifications(
            coldRoster?.hostSettings ?: HostSettings(),
            localNotificationOverride(initialHostId)
        ),
        profile = if (coldRoster != null) {
            ProfileResponse(
                displayName = coldRoster.profileName.orEmpty(),
                avatarDataUrl = coldRoster.profileAvatarUrl
            )
        } else {
            ProfileResponse()
        },
        appearance = appearance,
        language = language,
        selectedSoundResName = sound,
        playNotificationSound = playSound,
        hapticsEnabled = haptics,
        botColorInChat = botColorInChat,
        streamingReplies = streamingReplies,
        avatarStyle = avatarStyle,
        listArrangement = listArrangement,
        sectionCollapsed = initialCollapsed,
        suggestionSettings = cachedSuggestions,
        savedAccounts = savedAccounts,
        onboardingCompleted = onboardingDone
    )
}


internal fun ChatRepository.refreshPreferencesFromStorageImpl() {
    val appearance = Storage.getThemePreference(context) ?: "auto"
    val language = Localize.getPreferredLanguage(context) ?: "auto"
    val sound = Storage.getStringPref(context, "notification_sound_key", "ping_1_open_blip")
    val playSound = Storage.getStringPref(context, "play_notification_sound", "1") != "0"
    val haptics = Storage.getStringPref(context, "haptics_enabled", "1") != "0"
    val botColorInChat = Storage.getStringPref(context, "bot_color_in_chat", "0") == "1"
    val streamingReplies = Storage.getStringPref(context, "streaming_replies", "0") == "1"
    val avatarStyle = RokBotAvatarManager.getStyle(context) ?: BotAvatarStyle.defaultStyle.id
    val listArrangement = normalizeListArrangement(Storage.getStringPref(context, "listArrangement", "official"))
    _homeState.update {
        it.copy(
            appearance = appearance,
            language = language,
            selectedSoundResName = sound,
            playNotificationSound = playSound,
            hapticsEnabled = haptics,
            botColorInChat = botColorInChat,
            streamingReplies = streamingReplies,
            avatarStyle = avatarStyle,
            listArrangement = listArrangement
        )
    }
}


internal fun ChatRepository.setUnreadFilterImpl(filter: String) {
    val normalized = when (filter.lowercase()) {
        "unread", "attention" -> filter.lowercase()
        else -> "all"
    }
    _homeState.update { it.copy(unreadFilter = normalized) }
}


internal fun ChatRepository.setBotColorInChatImpl(enabled: Boolean) {
    Storage.setStringPref(context, "bot_color_in_chat", if (enabled) "1" else "0")
    _homeState.update { it.copy(botColorInChat = enabled) }
}


internal fun ChatRepository.setStreamingRepliesImpl(enabled: Boolean) {
    Storage.setStringPref(context, "streaming_replies", if (enabled) "1" else "0")
    _homeState.update {
        it.copy(
            streamingReplies = enabled,
            hostSettings = it.hostSettings.copy(streamingReplies = enabled)
        )
    }
    scope.launch {
        runCatching {
            val updated = api.setHostSettings(buildJsonObject { put("streamingReplies", enabled) })
            _homeState.update {
                it.copy(
                    hostSettings = reconcileHostSettingsNotifications(updated, localNotificationOverride(currentHostId)),
                    streamingReplies = updated.streamingReplies
                )
            }
        }
    }
}


internal fun ChatRepository.setPlayNotificationSoundImpl(enabled: Boolean) {
    Storage.setStringPref(context, "play_notification_sound", if (enabled) "1" else "0")
    _homeState.update { it.copy(playNotificationSound = enabled) }
}


internal fun ChatRepository.normalizeListArrangement(raw: String?): String =
    if (raw?.trim().equals("lastMessage", ignoreCase = true)) "lastMessage" else "official"


internal fun ChatRepository.setListArrangementImpl(mode: String) {
    val normalized = normalizeListArrangement(mode)
    Storage.setStringPref(context, "listArrangement", normalized)
    _homeState.update { it.copy(listArrangement = normalized) }
}


internal fun ChatRepository.toggleListArrangementImpl(): String {
    val current = _homeState.value.listArrangement
    val next = if (current == "official") "lastMessage" else "official"
    setListArrangement(next)
    return next
}


internal fun ChatRepository.refreshHostIdImpl(): String {
    val userKey = Storage.getAccountUserId(context)?.takeIf { it.isNotBlank() }
        ?: Storage.getAccountUsername(context)?.takeIf { it.isNotBlank() }
    val id = HostKeyHelper.hostId(Storage.getGatewayUrl(context), Storage.getDeviceId(context), userKey)
    currentHostId = id
    return id
}


internal fun ChatRepository.onPairingStateChangedImpl() {
    val epoch = sessionEpoch.incrementAndGet()
    val paired = Storage.isPaired(context)
    api.invalidateGatewayCache()
    if (!paired) {
        api.clearLiveGatewayUrl()
        lastKnownGatewayUrl = null
    }
    val accounts = runCatching { SavedAccountStore.load(context) }.getOrDefault(emptyList())
    _homeState.update { it.copy(isPaired = paired, savedAccounts = accounts) }
    if (paired) {
        refreshHostId()
        _pendingCallCrashRecovery.value = VoiceCallCrashJournal.readPending(context, currentHostId)
        eventStream.resetSession()
        WidgetDeckRefreshScheduler.ensurePeriodicScheduled(context)
        scope.launch {
            loadSnapshotThenRefresh(epoch)
            scheduleOutboxRetrySweep()
        }
    } else {
        ColdStartRosterCache.clear(context, currentHostId)
        VoiceCallCrashJournal.clear(context)
        _pendingCallCrashRecovery.value = null
        WidgetDeckRefreshScheduler.cancelAll(context)
        WidgetDeckStore.resetRotation(context)
        WidgetDeckStore.save(context, WidgetDeckSnapshot.unpaired())
        RokBotStatusWidgetProvider.requestRefresh(context)
        RokBotSmartWidgetUpdater.requestRefresh(context)
        PluginThemeTokenBridge.clear()
        agentTranscriptCache.clear()
        agentNormalizedCache.clear()
        agentExchangeCache.clear()
        botDetailCache.clear()
        cachedNotificationFrequency = "every-reply"
        deferredOpenHomeReadSyncJob?.cancel()
        localReadWatermarks.clear()
        explicitlyUnreadAgents.clear()
        synchronized(pendingEntriesLock) { pendingTranscriptMap.clear() }
        _chatState.value = ChatSessionState()
        _draftsByAgent.value = emptyMap()
        eventStream.resetSession()
        _homeState.update {
            it.copy(
                agents = emptyList(),
                hostSettings = HostSettings(),
                sectionCollapsed = emptyMap(),
                unreadFilter = "all",
                diskPressure = null,
                mainAgentId = null,
                profile = ProfileResponse(),
                isOffline = false,
                needsModel = false,
                notifications = emptyList(),
                unreadNotificationCount = 0,
                pluginRuntime = null,
                modelSummary = null,
                activityInbox = emptyList(),
                unreadActivityCount = 0,
                voiceCallNudges = emptyMap()
            )
        }
    }
}


internal fun ChatRepository.completeOnboardingImpl() {
    Storage.setStringPref(context, "onboarding_completed_v1", "1")
    _homeState.update { it.copy(onboardingCompleted = true) }
}


internal fun ChatRepository.refreshSavedAccountsImpl() {
    val accounts = runCatching { SavedAccountStore.load(context) }.getOrDefault(emptyList())
    _homeState.update { it.copy(savedAccounts = accounts) }
}


internal suspend fun ChatRepository.refreshPluginRuntimeImpl(agentId: String): PluginRuntimeResponse? {
    if (!Storage.isPaired(context)) return null
    val runtime = runCatching { api.getPluginRuntime(agentId) }.getOrNull() ?: return null
    PluginThemeTokenBridge.update(runtime.themeTokens)
    _homeState.update { it.copy(pluginRuntime = runtime) }
    return runtime
}


internal suspend fun ChatRepository.switchSavedAccountImpl(accountId: String): Result<Unit> = withContext(Dispatchers.IO) {
    runCatching {
        val historyEntries = runCatching { ConnectionHistory.load(context) }.getOrDefault(emptyList())
        val directEntry = historyEntries.firstOrNull { it.id == accountId }
        val resolvedEntryId = if (directEntry != null) {
            directEntry.id
        } else {
            val rec = SavedAccountStore.load(context).firstOrNull { it.id == accountId }
            val normHost = rec?.let { SavedAccountStore.normalizeHostUrl(it.hostUrl) }.orEmpty()
            val normUser = rec?.username.orEmpty().trim()
            historyEntries.firstOrNull { entry ->
                (rec != null && rec.deviceId.isNotBlank() && entry.deviceId == rec.deviceId) ||
                    (rec != null &&
                        SavedAccountStore.normalizeHostUrl(entry.address.orEmpty()) == normHost &&
                        normUser.isNotBlank() &&
                        entry.accountMetaLine(context).contains("@$normUser", ignoreCase = true))
            }?.id ?: accountId
        }

        ConnectionHistory.switchTo(context, resolvedEntryId)
        val epoch = sessionEpoch.incrementAndGet()
        api.invalidateGatewayCache()
        val newHostId = refreshHostId()
        PluginThemeTokenBridge.clear()
        agentTranscriptCache.clear()
        agentNormalizedCache.clear()
        agentExchangeCache.clear()
        botDetailCache.clear()
        cachedNotificationFrequency = "every-reply"
        deferredOpenHomeReadSyncJob?.cancel()
        localReadWatermarks.clear()
        explicitlyUnreadAgents.clear()
        synchronized(pendingEntriesLock) { pendingTranscriptMap.clear() }
        activeAgentId = null
        _chatState.value = ChatSessionState()
        _draftsByAgent.value = emptyMap()
        val freshCollapsed = loadCollapsedMirror(newHostId)
        val freshSuggestions = loadSuggestionSettingsCache(newHostId)
        val updatedAccounts = SavedAccountStore.upsertCurrent(context)
        _homeState.update {
            it.copy(
                isPaired = true,
                isLoading = true,
                agents = emptyList(),
                hostSettings = HostSettings(),
                sectionCollapsed = freshCollapsed,
                unreadFilter = "all",
                diskPressure = null,
                mainAgentId = null,
                profile = ProfileResponse(),
                notifications = emptyList(),
                unreadNotificationCount = 0,
                pluginRuntime = null,
                suggestionSettings = freshSuggestions,
                savedAccounts = updatedAccounts,
                modelSummary = null,
                activityInbox = emptyList(),
                unreadActivityCount = 0,
                voiceCallNudges = emptyMap()
            )
        }
        eventStream.resetSession()
        observeHostLocalTables(newHostId)
        loadSnapshotThenRefresh(epoch)
        scheduleOutboxRetrySweep()
        Unit
    }
}


internal suspend fun ChatRepository.removeSavedAccountImpl(accountId: String): Boolean = withContext(Dispatchers.IO) {
    val accounts = SavedAccountStore.load(context)
    val target = accounts.firstOrNull { it.id == accountId }
    val isActive = target != null && SavedAccountStore.isCurrent(context, target)
    if (isActive) {
        unpairCurrentHost()
        return@withContext true
    }
    runCatching { UiChrome.deleteSavedConnection(context, accountId) }
    runCatching { db.clearHostCache(accountId) }
    if (target != null && target.deviceId.isNotBlank()) {
        val computedId = HostKeyHelper.hostId(
            target.hostUrl,
            target.deviceId,
            target.username.ifBlank { null }
        )
        runCatching { db.clearHostCache(computedId) }
        runCatching { ColdStartRosterCache.clear(context, computedId) }
    }
    val remaining = SavedAccountStore.remove(context, accountId)
    _homeState.update { it.copy(savedAccounts = remaining) }
    true
}


internal fun ChatRepository.setAppearanceImpl(mode: String) {
    val normalized = when (mode.lowercase()) {
        "light", "dark", "auto" -> mode.lowercase()
        else -> "auto"
    }
    Storage.setThemePreference(context, normalized)
    UiChrome.setObservedAppearance(context, normalized)
    _homeState.update { it.copy(appearance = normalized) }
}


internal fun ChatRepository.setLanguageImpl(lang: String) {
    val raw = lang.trim()
    val normalized = if (
        raw.isEmpty() ||
        raw.equals(Localize.LANG_AUTO, ignoreCase = true) ||
        raw.equals("system", ignoreCase = true)
    ) {
        Localize.LANG_AUTO
    } else {
        Localize.normalizeLocaleCode(raw)
    }
    Localize.setPreferredLanguage(context, normalized)
    if (normalized == Localize.LANG_AUTO) {
        Localize.clearObservedLanguage()
    }
    _homeState.update { it.copy(language = normalized) }
    if (Storage.isPaired(context)) {
        val effective = Localize.getEffectiveLocaleCode(context)
        lastSyncedHostLocaleKey = "$currentHostId:$effective"
        PushManager.getInstance(context).syncDeviceAsync(AppContextHolder.isForeground(), false)
        scope.launch {
            runCatching {
                api.setHostSettings(buildJsonObject { put("osLocale", effective) })
            }
        }
    }
}


internal fun ChatRepository.setAvatarStyleImpl(styleId: String) {
    val resolved = BotAvatarStyle.fromId(styleId)
    RokBotAvatarManager.setStyle(context, resolved.id)
    _homeState.update { it.copy(avatarStyle = resolved.id) }
}


internal suspend fun ChatRepository.updateAgentAppearanceImpl(agentId: String, avatarStyle: String?, avatarShape: String?, avatarColor: String?, clearCustomAvatar: Boolean, skipNetwork: Boolean) {
    updateAgentAppearanceLocal(
        agentId = agentId,
        avatarStyle = avatarStyle,
        avatarShape = avatarShape,
        avatarColor = avatarColor,
        clearCustomAvatar = clearCustomAvatar
    )
    if (!skipNetwork) {
        api.patchAgentAppearance(
            id = agentId,
            avatarStyle = avatarStyle,
            avatarShape = avatarShape,
            avatarColor = avatarColor
        )
        if (clearCustomAvatar) {
            runCatching { api.setAgentAvatarBytes(agentId, "") }
        }
    }
    scheduleHomeSnapshotSave()
}


internal fun ChatRepository.updateAgentAppearanceLocalImpl(agentId: String, avatarStyle: String?, avatarShape: String?, avatarColor: String?, clearCustomAvatar: Boolean) {
    _homeState.update { st ->
        st.copy(
            agents = st.agents.map { a ->
                if (a.id == agentId) {
                    a.copy(
                        avatarStyle = avatarStyle ?: a.avatarStyle,
                        avatarShape = avatarShape ?: a.avatarShape,
                        avatarColor = avatarColor ?: a.avatarColor,
                        avatarUrl = if (clearCustomAvatar) null else a.avatarUrl,
                        avatarDataUrl = if (clearCustomAvatar) null else a.avatarDataUrl,
                        avatarVersion = if (clearCustomAvatar) null else a.avatarVersion
                    )
                } else a
            }
        )
    }
}


internal suspend fun ChatRepository.clearAgentCustomAvatarImpl(agentId: String) {
    _homeState.update { st ->
        st.copy(
            agents = st.agents.map { a ->
                if (a.id == agentId) a.copy(avatarUrl = null, avatarDataUrl = null, avatarVersion = null) else a
            }
        )
    }
    api.setAgentAvatarBytes(agentId, "")
    scheduleHomeSnapshotSave()
}


internal suspend fun ChatRepository.updateProfileImpl(displayName: String?, avatarDataUrl: String?, includeAvatarNull: Boolean): ProfileResponse {
    val updated = api.updateProfile(
        displayName = displayName,
        avatarDataUrl = avatarDataUrl,
        includeAvatarNull = includeAvatarNull
    )
    _homeState.update { it.copy(profile = updated) }
    val updatedAccounts = runCatching {
        SavedAccountStore.updateAvatarForCurrent(
            context,
            avatarDataUrl = updated.avatarDataUrl,
            clear = includeAvatarNull && updated.avatarDataUrl.isNullOrBlank()
        )
    }.getOrNull()
    if (updatedAccounts != null) {
        _homeState.update { it.copy(savedAccounts = updatedAccounts) }
    }
    scheduleHomeSnapshotSave()
    runCatching { HostProfile.refresh(context, true) }
    return updated
}


internal suspend fun ChatRepository.deleteProfileAvatarImpl(): ProfileResponse {
    val updated = api.deleteProfileAvatar()
    val cleared = updated.copy(avatarDataUrl = null)
    _homeState.update { st ->
        val nextAccounts = runCatching {
            SavedAccountStore.updateAvatarForCurrent(context, avatarDataUrl = null, clear = true)
        }.getOrDefault(st.savedAccounts)
        st.copy(profile = cleared, savedAccounts = nextAccounts)
    }
    scheduleHomeSnapshotSave()
    runCatching { HostProfile.refresh(context, true) }
    return cleared
}


internal suspend fun ChatRepository.pairWithHostImpl(rawHost: String, username: String, password: String, useTailcat: Boolean, addConnection: Boolean, explicitTailcatLink: String?): Result<Boolean> = withContext(Dispatchers.IO) {
    runCatching {
        val cleanHost = rawHost.trim()
        val cleanExplicitTc = explicitTailcatLink?.trim()?.takeIf { it.isNotEmpty() }
        val tc = useTailcat || TailcatManager.looksLikeTailcatInput(cleanHost) || cleanExplicitTc != null
        if (Storage.isPaired(context)) {
            ConnectionHistory.recordCurrent(context)
        }
        val pairCid = ConnectionHistory.chooseClientDeviceIdForPairing(
            context,
            cleanHost,
            tc,
            username.trim(),
            addConnection
        )
        val res = HostApiClient.login(
            context,
            cleanHost,
            username.trim(),
            password,
            tc,
            pairCid,
            cleanExplicitTc
        )
        val discoveredTc = res.discoveredTailcatLink.trim()
        val httpFallback = res.reportedGatewayUrl.trim().takeIf {
            it.startsWith("http://", ignoreCase = true) || it.startsWith("https://", ignoreCase = true)
        } ?: res.gatewayUrl.trim().takeIf {
            it.startsWith("http://", ignoreCase = true) || it.startsWith("https://", ignoreCase = true)
        }.orEmpty()
        if (res.tailcat || discoveredTc.isNotEmpty()) {
            if (tc && !res.tailcat && discoveredTc.isNotEmpty() && httpFallback.isNotEmpty()) {
                TailcatManager.get().markFallbackActive(5_000L)
            }
            Storage.saveDualPathCredentials(
                context,
                res.token,
                httpFallback,
                if (discoveredTc.isNotEmpty()) discoveredTc else res.canonicalAddress,
                res.deviceId,
                res.networkIdentity,
                tc
            )
        } else {
            Storage.saveCredentials(
                context,
                res.token,
                res.gatewayUrl,
                res.deviceId,
                res.reportedGatewayUrl
            )
        }
        Storage.setAccountMeta(
            context,
            res.userId,
            res.username,
            res.userDisplayName,
            res.userRole,
            res.clientDeviceId
        )
        ConnectionHistory.recordCurrent(context)
        SavedAccountStore.upsertCurrent(
            context = context,
            hostUrl = httpFallback.ifEmpty { if (res.tailcat) res.canonicalAddress else res.gatewayUrl },
            username = res.username,
            displayName = res.userDisplayName,
            role = res.userRole,
            deviceId = res.deviceId,
            clientDeviceId = res.clientDeviceId
        )
        if (tc && !res.tailcat && discoveredTc.isNotEmpty()) {
            upgradeTailcatAsync(discoveredTc, res.token)
        }
        NotificationService.sync(context, true)
        PushManager.getInstance(context).syncDeviceAsync(AppContextHolder.isForeground(), true)
        HostProfile.clear()
        HostProfile.refresh(context, true)
        AppUpdater.onPairingChanged(context)
        val needsModel = runCatching { api.getLocalStatus().needsModel }.getOrDefault(false)
        withContext(Dispatchers.Main) {
            AppContextHolder.onPairingChanged()
            onPairingStateChanged()
        }
        needsModel
    }
}


internal suspend fun ChatRepository.unpairCurrentHostImpl() = withContext(Dispatchers.IO) {
    val currentAccounts = runCatching { SavedAccountStore.load(context) }.getOrDefault(emptyList())
    val activeRec = currentAccounts.firstOrNull { SavedAccountStore.isCurrent(context, it) }
    ConnectionHistory.forgetCurrent(context)
    val prevHostId = currentHostId
    if (activeRec != null) {
        SavedAccountStore.remove(context, activeRec.id)
        runCatching { db.clearHostCache(activeRec.id) }
    }
    if (prevHostId.isNotBlank()) {
        runCatching { db.clearHostCache(prevHostId) }
        runCatching { ColdStartRosterCache.clear(context, prevHostId) }
    }
    TailcatManager.get().clear()
    Storage.clearCredentials(context)
    PluginThemeTokenBridge.clear()
    _homeState.update {
        it.copy(
            modelSummary = null,
            activityInbox = emptyList(),
            unreadActivityCount = 0,
            voiceCallNudges = emptyMap()
        )
    }
    PushManager.getInstance(context).onForegroundChanged(false)
    NotificationService.sync(context)
    withContext(Dispatchers.Main) {
        AppContextHolder.onPairingChanged()
        onPairingStateChanged()
    }
}


internal fun ChatRepository.setSelectedSoundImpl(resName: String) {
    Storage.setStringPref(context, "notification_sound_key", resName)
    _homeState.update { it.copy(selectedSoundResName = resName) }
}


internal fun ChatRepository.setHapticsEnabledImpl(enabled: Boolean) {
    Storage.setStringPref(context, "haptics_enabled", if (enabled) "1" else "0")
    _homeState.update { it.copy(hapticsEnabled = enabled) }
}


internal suspend fun ChatRepository.loadSnapshotThenRefreshImpl(expectedEpoch: Long) {
    val paired = Storage.isPaired(context)
    _homeState.update { it.copy(isPaired = paired) }
    if (!paired || expectedEpoch != sessionEpoch.get()) return

    val hostId = refreshHostId()
    observeHostLocalTables(hostId)

    // Synchronous-feel cold start from Room snapshot
    val snap = db.homeSnapshotDao().getSnapshot(hostId)
    if (snap != null && expectedEpoch == sessionEpoch.get()) {
        val agents = runCatching { json.decodeFromString<List<AgentSummary>>(snap.agentsJson) }.getOrDefault(emptyList())
        val settings = reconcileHostSettingsNotifications(
            runCatching { json.decodeFromString<HostSettings>(snap.hostSettingsJson) }.getOrDefault(HostSettings()),
            localNotificationOverride(hostId)
        )
        val isStale = (System.currentTimeMillis() - snap.savedAt) > 7L * 24L * 3600L * 1000L
        val localMainRaw = localMainAgentRaw(hostId)
        val snapMainId = when {
            localMainRaw == ChatRepository.LOCAL_MAIN_CLEARED -> null
            !localMainRaw.isNullOrBlank() -> localMainRaw
            else -> settings.mainAgentId?.takeIf { it.isNotBlank() } ?: agents.firstOrNull { it.isMain }?.id
        }
        val syncedSnapAgents = if (!localMainRaw.isNullOrBlank()) {
            agents.map { ag -> ag.copy(isMain = snapMainId != null && ag.id == snapMainId) }
        } else {
            agents
        }
        _homeState.update {
            it.copy(
                agents = syncedSnapAgents,
                hostSettings = settings,
                profile = ProfileResponse(
                    displayName = snap.profileName.orEmpty(),
                    avatarDataUrl = snap.profileAvatarUrl
                ),
                mainAgentId = snapMainId,
                isStaleSnapshot = isStale,
                isOffline = isStale
            )
        }
    }

    refreshHomeFromHost(expectedEpoch)
}


internal fun ChatRepository.observeHostLocalTables(hostId: String) {
    if (observedHostId == hostId && localObserversJob?.isActive == true) return
    observedHostId = hostId
    localObserversJob?.cancel()
    val mirror = loadCollapsedMirror(hostId)
    _homeState.update { it.copy(sectionCollapsed = mirror) }
    localObserversJob = scope.launch {
        launch {
            db.draftDao().observeDrafts(hostId).collect { list ->
                _draftsByAgent.value = list.associateBy { d -> d.agentId }
            }
        }
        launch {
            db.outboxDao().observeOutbox(hostId).collect { list ->
                val counts = list.groupingBy { it.agentId }.eachCount()
                val textCount = list.count { classifyOutboxLane(it) == OutboxLane.TEXT }
                val uploadCount = list.count { classifyOutboxLane(it) == OutboxLane.UPLOAD }
                _outboxLanesState.update {
                    it.copy(textQueuedCount = textCount, uploadQueuedCount = uploadCount)
                }
                _homeState.update { it.copy(outboxCountByAgent = counts) }
            }
        }
        launch {
            db.sectionCollapseDao().observeSections(hostId).collect { list ->
                val fromDb = list.associate { s -> s.sectionKey to s.collapsed }
                if (fromDb.isNotEmpty()) {
                    _homeState.update { st ->
                        val merged = mergeSectionCollapsed(st.sectionCollapsed, fromDb)
                        saveCollapsedMirror(hostId, merged)
                        st.copy(sectionCollapsed = merged)
                    }
                }
            }
        }
    }
}


internal suspend fun ChatRepository.refreshHomeFromHostImpl(expectedEpoch: Long) {
    if (!Storage.isPaired(context) || expectedEpoch != sessionEpoch.get()) return
    _homeState.update { it.copy(isLoading = true) }
    try {
        coroutineScope {
            // Phase 1 (critical): fetch roster & core status first so chat entry and Home are uncontested.
            val agentsDeferred = async { api.listAgents() }
            val settingsDeferred = async { runCatching { api.getHostSettings() }.getOrNull() }
            val statusDeferred = async { runCatching { api.getConnectStatus() }.getOrNull() }
            val healthDeferred = async { runCatching { api.getHealthWithRoute() }.getOrNull() }

            val agents = agentsDeferred.await()
            val settings = settingsDeferred.await() ?: _homeState.value.hostSettings
            val status = statusDeferred.await()
            val route = healthDeferred.await()?.second

            if (expectedEpoch != sessionEpoch.get()) return@coroutineScope

            val effectiveLocale = Localize.getEffectiveLocaleCode(context)
            val localeSyncKey = "$currentHostId:$effectiveLocale"
            if (settings.osLocale != effectiveLocale && lastSyncedHostLocaleKey != localeSyncKey) {
                lastSyncedHostLocaleKey = localeSyncKey
                scope.launch {
                    runCatching {
                        api.setHostSettings(buildJsonObject { put("osLocale", effectiveLocale) })
                    }
                }
            }

            val localMainRaw = localMainAgentRaw(currentHostId)
            val settingsMainId = settings.mainAgentId?.takeIf { it.isNotBlank() }
            val phase1MainId = when {
                settingsMainId != null -> settingsMainId
                localMainRaw == ChatRepository.LOCAL_MAIN_CLEARED -> null
                !localMainRaw.isNullOrBlank() -> localMainRaw
                else -> agents.firstOrNull { it.isMain }?.id ?: _homeState.value.mainAgentId
            }
            val cleanedAgents = agents.map {
                val base = if (settingsMainId == null && !localMainRaw.isNullOrBlank()) {
                    it.copy(isMain = phase1MainId != null && it.id == phase1MainId)
                } else if (settingsMainId != null) {
                    it.copy(isMain = it.id == settingsMainId)
                } else {
                    it
                }
                val s = sanitizeAgentReadState(
                    ag = base,
                    activeId = activeAgentId,
                    explicitUnread = explicitlyUnreadAgents,
                    watermarks = localReadWatermarks
                )
                if (!s.hasUnread && s.unreadCount == 0 && s.id !in explicitlyUnreadAgents) {
                    ChatReadStateStore.update(context, currentHostId, s.id) { pos ->
                        if (pos.unreadCount != 0) pos.copy(unreadCount = 0) else pos
                    }
                }
                s
            }

            if (status != null) {
                syncTailcatFromConnectStatus(status)
            }
            val resolvedRouteLabel = runCatching {
                val desc = TailcatManager.get().getRouteDescriptor(context)
                if (desc != "direct") desc else (route ?: _homeState.value.routeLabel)
            }.getOrElse { route ?: _homeState.value.routeLabel }
            _homeState.update {
                it.copy(
                    isLoading = false,
                    isOffline = false,
                    isStaleSnapshot = false,
                    needsModel = status?.needsModel ?: it.needsModel,
                    agents = cleanedAgents,
                    hostSettings = reconcileHostSettingsNotifications(settings, localNotificationOverride(currentHostId)),
                    streamingReplies = settings.streamingReplies,
                    routeLabel = resolvedRouteLabel,
                    mainAgentId = phase1MainId
                )
            }
            scheduleHomeSnapshotSave()

            val curActiveId = activeAgentId
            if (!curActiveId.isNullOrBlank()) {
                val activeAg = cleanedAgents.find { it.id == curActiveId }
                if (activeAg != null && isActiveChatTranscriptStale(activeAg, _chatState.value.entries)) {
                    scope.launch { refreshActiveChat(curActiveId) }
                }
            } else {
                // Proactively warm up to 2 unread stale chats read-only so tapping opens instantly.
                val staleUnread = cleanedAgents
                    .filter { (it.hasUnread || it.unreadCount > 0) && isActiveChatTranscriptStale(it, agentTranscriptCache[it.id].orEmpty()) }
                    .sortedByDescending { it.lastMessageAt ?: it.lastActivityAt }
                    .take(2)
                staleUnread.forEach { ag ->
                    prefetchAgentTailReadOnlyIfStale(ag)
                }
            }

            // Phase 2 (deferred): non-critical metadata fetched after a short yield so openChat runs uncontested.
            deferredHomePhase2Job?.cancel()
            deferredHomePhase2Job = scope.launch(Dispatchers.IO) {
                delay(200L)
                if (expectedEpoch != sessionEpoch.get()) return@launch
                coroutineScope {
                    val localStatusDeferred = async { runCatching { api.getLocalStatus() }.getOrNull() }
                    val profileDeferred = async { runCatching { api.getProfile() }.getOrNull() }
                    val notifsDeferred = async { runCatching { api.getNotifications() }.getOrNull() }
                    val pluginRuntimeDeferred = async {
                        runCatching { api.getPluginRuntime(activeAgentId ?: "main") }.getOrNull()
                    }
                    val mainAgentDeferred = async { runCatching { api.getMainAgentId() }.getOrNull() }
                    val traysDeferred = async { runCatching { api.listTrays() }.getOrNull() }
                    val modelSummaryDeferred = async { runCatching { api.getModelSummary() }.getOrNull() }
                    val activityInboxDeferred = async { runCatching { api.getActivityInbox(limit = 50) }.getOrNull() }

                    val localStatus = localStatusDeferred.await()
                    val fetchedProfile = profileDeferred.await()
                    val statusUser = localStatus?.user
                    val baseProfile = fetchedProfile ?: _homeState.value.profile
                    val mergedDisplayName = baseProfile.displayName.takeIf { it.isNotBlank() }
                        ?: statusUser?.displayName?.takeIf { it.isNotBlank() }
                        ?: Storage.getAccountDisplayName(context).orEmpty()
                    val mergedUsername = baseProfile.username?.takeIf { it.isNotBlank() }
                        ?: statusUser?.username?.takeIf { it.isNotBlank() }
                        ?: Storage.getAccountUsername(context).orEmpty()
                    val mergedRole = baseProfile.role?.takeIf { it.isNotBlank() }
                        ?: localStatus?.role?.takeIf { it.isNotBlank() }
                        ?: statusUser?.role?.takeIf { it.isNotBlank() }
                        ?: Storage.getAccountRole(context).orEmpty()
                    val profile = baseProfile.copy(
                        id = baseProfile.id ?: statusUser?.id,
                        displayName = mergedDisplayName,
                        username = mergedUsername.takeIf { it.isNotBlank() },
                        role = mergedRole.takeIf { it.isNotBlank() },
                        avatarDataUrl = fetchedProfile?.avatarDataUrl ?: baseProfile.avatarDataUrl
                    )
                    val notifs = notifsDeferred.await() ?: _homeState.value.notifications
                    val pluginRuntime = pluginRuntimeDeferred.await() ?: _homeState.value.pluginRuntime
                    val serverMainId = mainAgentDeferred.await()
                        ?: _homeState.value.hostSettings.mainAgentId?.takeIf { it.isNotBlank() }
                    val fetchedMainId = when {
                        serverMainId != null -> serverMainId
                        localMainRaw == ChatRepository.LOCAL_MAIN_CLEARED -> null
                        !localMainRaw.isNullOrBlank() -> localMainRaw
                        else -> _homeState.value.agents.firstOrNull { it.isMain }?.id
                    }
                    val trays = traysDeferred.await() ?: _homeState.value.trays
                    val modelSummary = modelSummaryDeferred.await() ?: _homeState.value.modelSummary
                    val activityRes = activityInboxDeferred.await()

                    if (expectedEpoch != sessionEpoch.get()) return@coroutineScope

                    pluginRuntime?.let { PluginThemeTokenBridge.update(it.themeTokens) }
                    runCatching {
                        val uid = profile.id?.takeIf { it.isNotBlank() } ?: Storage.getAccountUserId(context).orEmpty()
                        val cid = Storage.getActiveClientDeviceId(context).orEmpty()
                        Storage.setAccountMeta(
                            context,
                            uid,
                            mergedUsername,
                            mergedDisplayName,
                            mergedRole,
                            cid
                        )
                        SavedAccountStore.upsertCurrent(
                            context = context,
                            username = mergedUsername,
                            displayName = mergedDisplayName,
                            role = mergedRole,
                            avatarDataUrl = profile.avatarDataUrl
                        )
                        if (!profile.avatarDataUrl.isNullOrBlank()) {
                            SavedAccountStore.updateAvatarForCurrent(context, profile.avatarDataUrl, clear = false)
                        }
                        ConnectionHistory.recordCurrent(context)
                    }
                    val savedAccounts = runCatching { SavedAccountStore.load(context) }.getOrDefault(_homeState.value.savedAccounts)

                    _homeState.update { st ->
                        val updatedAgents = if (serverMainId != null || (!localMainRaw.isNullOrBlank() && serverMainId == null)) {
                            st.agents.map { it.copy(isMain = fetchedMainId != null && it.id == fetchedMainId) }
                        } else {
                            st.agents
                        }
                        st.copy(
                            needsModel = status?.needsModel ?: localStatus?.needsModel ?: st.needsModel,
                            agents = updatedAgents,
                            profile = profile,
                            notifications = notifs,
                            pluginRuntime = pluginRuntime,
                            savedAccounts = savedAccounts,
                            mainAgentId = fetchedMainId,
                            trays = trays,
                            modelSummary = modelSummary,
                            activityInbox = activityRes?.items ?: st.activityInbox,
                            unreadActivityCount = activityRes?.unreadCount ?: st.unreadActivityCount
                        )
                    }
                    scheduleHomeSnapshotSave()
                    scope.launch(Dispatchers.IO) {
                        refreshSuggestionSettingsIfStale()
                    }
                }
            }
        }
    } catch (e: CancellationException) {
        throw e
    } catch (e: HostHttpException) {
        if (e.isUnauthorized) {
            _authExpiredEvents.tryEmit(Unit)
            _homeState.update { it.copy(isLoading = false, isOffline = true) }
        } else {
            val inResumeGrace = !_homeState.value.isManualReconnecting &&
                _homeState.value.reconnectErrorMessage.isNullOrBlank() &&
                (System.currentTimeMillis() - lastForegroundResumeAtMs) in 0L until FOREGROUND_OFFLINE_GRACE_MS
            if (inResumeGrace && AppContextHolder.isForeground()) {
                _homeState.update { it.copy(isLoading = false) }
                scheduleForegroundRetryRefresh()
            } else {
                _homeState.update { it.copy(isLoading = false, isOffline = true) }
            }
        }
    } catch (_: Throwable) {
        val inResumeGrace = !_homeState.value.isManualReconnecting &&
            _homeState.value.reconnectErrorMessage.isNullOrBlank() &&
            (System.currentTimeMillis() - lastForegroundResumeAtMs) in 0L until FOREGROUND_OFFLINE_GRACE_MS
        if (inResumeGrace && AppContextHolder.isForeground()) {
            _homeState.update { it.copy(isLoading = false) }
            scheduleForegroundRetryRefresh()
        } else {
            _homeState.update { it.copy(isLoading = false, isOffline = true) }
        }
    }
}


internal fun ChatRepository.scheduleForegroundRetryRefresh(attempt: Int = 0) {
    if (foregroundRetryRefreshJob?.isActive == true) return
    val delays = longArrayOf(700L, 1_500L, 3_000L, 5_000L)
    if (attempt !in delays.indices) return
    val delayMs = delays[attempt]
    foregroundRetryRefreshJob = scope.launch(Dispatchers.IO) {
        delay(delayMs)
        if (AppContextHolder.isForeground() && Storage.isPaired(context)) {
            if (attempt >= 1 && _homeState.value.isOffline) {
                val freshGw = api.prepareTransportForForegroundResume(longBackground = false, forceProbe = true)
                if (!freshGw.isNullOrBlank()) {
                    lastKnownGatewayUrl = freshGw
                }
                if (eventStream.connectionState.value != StreamConnectionState.CONNECTED) {
                    eventStream.triggerReconnect(forceRefresh = true)
                    lastEventStreamWakeAtMs = System.currentTimeMillis()
                }
            }
            coroutineScope {
                launch { runCatching { refreshHomeFromHost() } }
                val curActiveId = activeAgentId
                if (!curActiveId.isNullOrBlank()) {
                    launch { runCatching { refreshActiveChat(curActiveId, force = true) } }
                }
            }
            if (_homeState.value.isOffline && attempt + 1 < delays.size) {
                scheduleForegroundRetryRefresh(attempt = attempt + 1)
            }
        }
    }
}


internal suspend fun ChatRepository.performForegroundResumeRefreshImpl() {
    val longBg = lastResumeWasLongBackground
    lastResumeWasLongBackground = false
    val staleSocket = lastResumeWasStaleSocket
    lastResumeWasStaleSocket = false
    val streamState = eventStream.connectionState.value
    val streamStale = eventStream.isEventsStreamStale(20_000L)
    val needTransportCheck = longBg || staleSocket || _homeState.value.isOffline ||
        streamState != StreamConnectionState.CONNECTED || streamStale
    if (needTransportCheck) {
        val freshGateway = api.prepareTransportForForegroundResume(
            longBackground = longBg,
            forceProbe = longBg || staleSocket || _homeState.value.isOffline
        )
        val gatewayChanged = !freshGateway.isNullOrBlank() && freshGateway != lastKnownGatewayUrl
        if (!freshGateway.isNullOrBlank()) {
            lastKnownGatewayUrl = freshGateway
        }
        val curState = eventStream.connectionState.value
        val shouldReconnectStream = gatewayChanged ||
            (curState == StreamConnectionState.CONNECTED && (longBg || staleSocket || eventStream.isEventsStreamStale(20_000L))) ||
            (curState != StreamConnectionState.CONNECTED && eventStream.isConnectAttemptStale(2_500L))
        if (shouldReconnectStream) {
            eventStream.triggerReconnect(forceRefresh = false)
            lastEventStreamWakeAtMs = System.currentTimeMillis()
        }
    }
    coroutineScope {
        launch { runCatching { refreshHomeFromHost() } }
        val curActiveId = activeAgentId
        if (!curActiveId.isNullOrBlank()) {
            launch { runCatching { refreshActiveChat(curActiveId, force = longBg || staleSocket) } }
        }
    }
    scheduleOutboxRetrySweep(100L, ignoreBackoff = true)
}


internal fun ChatRepository.syncTailcatFromConnectStatusImpl(status: dev.rokbot.app.data.model.ConnectStatusResponse) {
    val tc = status.tailcat ?: return
    val rawLink = tc.link?.trim().orEmpty()
    val storedLink = Storage.getTailcatLink(context).trim()
    val directFallback = Storage.getDirectFallbackUrl(context)
    if (tc.enabled && rawLink.isNotEmpty()) {
        val normalized = runCatching { TailcatManager.normalizeLink(context, rawLink) }.getOrNull() ?: return
        val linkChanged = normalized != storedLink || !Storage.isTailcatEnabled(context)
        val tm = TailcatManager.get()
        if (linkChanged) {
            if (directFallback.isNotBlank()) {
                tm.markFallbackActive(5_000L)
            }
            Storage.setTailcatLink(context, normalized, true)
            runCatching { ConnectionHistory.recordCurrent(context) }
        }
        val token = Storage.getToken(context).orEmpty()
        if (Storage.isPreferTailcat(context) && dev.grokbot.local.TailcatBridge.isAvailable()) {
            if (linkChanged || tm.shouldAttemptBackgroundRecovery(context)) {
                upgradeTailcatAsync(normalized, token)
            }
        }
    } else if (!tc.enabled && rawLink.isEmpty() && directFallback.isNotBlank() && Storage.isTailcatEnabled(context)) {
        TailcatManager.get().clear()
        Storage.clearTailcatLink(context)
        api.invalidateGatewayCache()
        eventStream.triggerReconnect(forceRefresh = true)
        _homeState.update { it.copy(routeLabel = "direct") }
    }
}


internal fun ChatRepository.upgradeTailcatAsync(link: String, token: String) {
    TailcatManager.get().warmUpAndVerify(context, link, token) {
        api.invalidateGatewayCache()
        val routeDesc = runCatching { TailcatManager.get().getRouteDescriptor(context) }.getOrDefault("tailcat-connecting")
        _homeState.update { it.copy(routeLabel = routeDesc) }
        eventStream.triggerReconnect(forceRefresh = true)
    }
}


internal fun ChatRepository.onAppForegroundImpl() {
    val now = System.currentTimeMillis()
    lastResumeWasLongBackground = isLongBackgroundResume(backgroundedAtMs, now)
    lastResumeWasStaleSocket = isStaleSocketResume(backgroundedAtMs, now)
    backgroundedAtMs = 0L
    lastForegroundResumeAtMs = now
    offlineGraceCheckJob?.cancel()
    foregroundRetryRefreshJob?.cancel()
    api.cancelInFlightInteractiveCalls()
    TailcatManager.get().resetRecoveryBackoff()
    if (Storage.isPaired(context) && TailcatManager.get().shouldAttemptBackgroundRecovery(context)) {
        val link = Storage.getTailcatLink(context)
        val token = Storage.getToken(context).orEmpty()
        if (!link.isNullOrBlank()) {
            upgradeTailcatAsync(link, token)
        }
    }
    scope.launch(Dispatchers.IO) { api.onAppForeground() }
    eventStream.setForeground(true)
    lastEventStreamWakeAtMs = now
}


internal fun ChatRepository.onAppBackgroundImpl() {
    backgroundedAtMs = System.currentTimeMillis()
    offlineGraceCheckJob?.cancel()
    foregroundRetryRefreshJob?.cancel()
    eventStream.setForeground(false)
}


internal fun ChatRepository.markForegroundActivityResumedImpl() {
    val now = System.currentTimeMillis()
    if (isStaleSocketResume(backgroundedAtMs, now)) {
        lastResumeWasStaleSocket = true
    }
    if (isLongBackgroundResume(backgroundedAtMs, now)) {
        lastResumeWasLongBackground = true
        backgroundedAtMs = 0L
    } else if (lastResumeWasStaleSocket && backgroundedAtMs > 0L) {
        backgroundedAtMs = 0L
    }
    val shouldRefreshGrace = lastForegroundResumeAtMs == 0L ||
        (now - lastForegroundResumeAtMs) > 1500L ||
        _homeState.value.isOffline
    if (shouldRefreshGrace) {
        lastForegroundResumeAtMs = now
        offlineGraceCheckJob?.cancel()
        scope.launch(Dispatchers.IO) { api.onAppForeground() }
    }
    val st = eventStream.connectionState.value
    val recentlyWoke = (now - lastEventStreamWakeAtMs) in 0L until 1_500L
    if (st != StreamConnectionState.CONNECTED && (st != StreamConnectionState.CONNECTING || !recentlyWoke)) {
        eventStream.setForeground(true)
        eventStream.triggerReconnect(forceRefresh = true)
        lastEventStreamWakeAtMs = now
    }
}


internal fun ChatRepository.onTransportChangedImpl(recovered: Boolean) {
    api.invalidateGatewayCache()
    scope.launch(Dispatchers.IO) {
        runCatching { api.okHttpClient.connectionPool.evictAll() }
        runCatching { RokBotApp.evictImageConnections() }
        val nextGateway = api.resolveGatewayUrl(forceRefresh = true)
        val gatewayChanged = !nextGateway.isNullOrBlank() && nextGateway != lastKnownGatewayUrl
        if (!nextGateway.isNullOrBlank()) {
            lastKnownGatewayUrl = nextGateway
        }
        if (!recovered || gatewayChanged) {
            api.cancelInFlightInteractiveCalls()
        }
        if (!recovered || gatewayChanged || eventStream.connectionState.value != StreamConnectionState.CONNECTED || eventStream.isEventsStreamStale(15_000L)) {
            eventStream.triggerReconnect(forceRefresh = false)
            lastEventStreamWakeAtMs = System.currentTimeMillis()
        }
        if (recovered && AppContextHolder.isForeground() && Storage.isPaired(context)) {
            scheduleOutboxRetrySweep(100L, ignoreBackoff = true)
            val curActiveId = activeAgentId
            lastForegroundResumeAtMs = System.currentTimeMillis()
            coroutineScope {
                launch { runCatching { refreshHomeFromHost() } }
                if (!curActiveId.isNullOrBlank()) {
                    launch { runCatching { refreshActiveChat(curActiveId, force = true) } }
                }
            }
        }
    }
}


internal fun ChatRepository.scheduleHomeSnapshotSave() {
    snapshotSaveJob?.cancel()
    snapshotSaveJob = scope.launch {
        delay(400)
        val st = _homeState.value
        val hostId = currentHostId
        val now = System.currentTimeMillis()
        ColdStartRosterCache.writeSync(
            context,
            ColdStartRosterSnapshot(
                hostId = hostId,
                agents = st.agents,
                hostSettings = st.hostSettings,
                profileName = st.profile.displayName,
                profileAvatarUrl = st.profile.avatarDataUrl,
                savedAt = now
            )
        )
        val localDeck = WidgetDeckLocalBuilder.build(
            agents = st.agents,
            pinnedIds = st.hostSettings.pinnedAgentIds,
            isPaired = st.isPaired,
            nowMs = now,
            userTaskHints = lastUserTaskHints
        )
        val existingDeck = WidgetDeckStore.load(context)
        val skipLocalOverwrite =
            (localDeck.items.isEmpty() && existingDeck != null && existingDeck.items.isNotEmpty()) ||
                (existingDeck != null && existingDeck.items.size > 1 && localDeck.items.size <= 1)
        if (!skipLocalOverwrite) {
            WidgetDeckStore.applyAndSaveFreshDeck(
                context = context,
                fresh = localDeck,
                nowMs = now,
                allowAdvanceRotation = false
            )
        }
        RokBotStatusWidgetProvider.requestRefresh(context)
        RokBotSmartWidgetUpdater.requestRefresh(context)
        if (st.isPaired) {
            launch {
                val detectedCtx = WidgetDeckContextDetector.detectContext(context, now)
                val remoteDeck = api.getWidgetDeck(context = detectedCtx)
                if (remoteDeck != null && remoteDeck.items.isNotEmpty()) {
                    WidgetDeckStore.applyAndSaveFreshDeck(
                        context = context,
                        fresh = remoteDeck.copy(isPaired = true),
                        nowMs = now,
                        allowAdvanceRotation = false
                    )
                    RokBotSmartWidgetUpdater.requestRefresh(context)
                }
            }
        }
        val entity = HomeSnapshotEntity(
            hostId = hostId,
            agentsJson = json.encodeToString(st.agents),
            hostSettingsJson = json.encodeToString(st.hostSettings),
            profileName = st.profile.displayName,
            profileAvatarUrl = st.profile.avatarDataUrl,
            savedAt = now
        )
        db.homeSnapshotDao().upsertSnapshot(entity)
    }
}


internal fun ChatRepository.refreshWidgetDeckNowImpl(reason: String) {
    widgetAudioRefreshJob?.cancel()
    widgetAudioRefreshJob = scope.launch {
        delay(400L)
        if (!Storage.isPaired(context)) return@launch
        val now = System.currentTimeMillis()
        val detectedCtx = WidgetDeckContextDetector.detectContext(context, now)
        val remoteDeck = api.getWidgetDeck(context = detectedCtx)
        if (remoteDeck != null && remoteDeck.items.isNotEmpty()) {
            WidgetDeckStore.applyAndSaveFreshDeck(
                context = context,
                fresh = remoteDeck.copy(isPaired = true),
                nowMs = now,
                allowAdvanceRotation = false
            )
            RokBotSmartWidgetUpdater.requestRefresh(context)
        }
    }
}


internal suspend fun ChatRepository.refreshTraysImpl() {
    val next = runCatching { api.listTrays() }.getOrNull() ?: return
    _homeState.update { it.copy(trays = next) }
}


internal suspend fun ChatRepository.refreshModelSummaryImpl(): ModelSummaryResponse? {
    val next = runCatching { api.getModelSummary() }.getOrNull() ?: return null
    _homeState.update { it.copy(modelSummary = next) }
    return next
}


internal suspend fun ChatRepository.refreshActivityInboxImpl(): ActivityInboxResponse? {
    val res = runCatching { api.getActivityInbox(limit = 50) }.getOrNull() ?: return null
    _homeState.update {
        it.copy(
            activityInbox = res.items,
            unreadActivityCount = res.unreadCount
        )
    }
    return res
}


internal suspend fun ChatRepository.markAllActivityInboxReadImpl(): Result<Unit> = runCatching {
    api.markAllActivityInboxRead()
    val now = System.currentTimeMillis()
    _homeState.update { st ->
        st.copy(
            activityInbox = st.activityInbox.map { item ->
                if (item.status == "unread") item.copy(status = "read", readAtMs = item.readAtMs ?: now, updatedAtMs = now)
                else item
            },
            unreadActivityCount = 0
        )
    }
}


internal suspend fun ChatRepository.setActivityInboxStateImpl(itemId: String, state: String, resolution: String?): Result<Unit> = runCatching {
    api.setActivityInboxState(itemId, state, resolution)
    val now = System.currentTimeMillis()
    _homeState.update { st ->
        val updated = st.activityInbox.map { item ->
            if (item.id == itemId) {
                item.copy(
                    status = state,
                    readAtMs = if (state == "read" || state == "resolved") (item.readAtMs ?: now) else item.readAtMs,
                    resolvedAtMs = if (state == "resolved") now else if (state == "unread") null else item.resolvedAtMs,
                    updatedAtMs = now
                )
            } else {
                item
            }
        }
        st.copy(
            activityInbox = updated,
            unreadActivityCount = updated.count { it.status == "unread" }
        )
    }
}


internal suspend fun ChatRepository.rerunAutomationFromCardImpl(automationId: String): Result<Unit> = runCatching {
    api.rerunAutomationFromCard(automationId)
}


internal fun ChatRepository.dismissVoiceCallNudgeImpl(agentId: String) {
    if (agentId.isBlank()) return
    _homeState.update { st ->
        if (!st.voiceCallNudges.containsKey(agentId)) st
        else st.copy(voiceCallNudges = st.voiceCallNudges - agentId)
    }
}


internal suspend fun ChatRepository.switchBotModelRouteImpl(agentId: String, profileId: String?, effort: String?): Result<SetBotModelRouteResponse> = runCatching {
    val res = api.switchBotModelRoute(agentId, profileId, effort)
    _homeState.update { st ->
        val current = st.modelSummary ?: return@update st
        val nextBotRoutes = current.botRoutes.toMutableMap()
        val updatedRoute = res.route
        if (updatedRoute == null || profileId.isNullOrBlank()) {
            nextBotRoutes.remove(agentId)
        } else {
            nextBotRoutes[agentId] = updatedRoute
        }
        st.copy(
            modelSummary = current.copy(
                revision = res.revision.ifBlank { current.revision },
                botRoutes = nextBotRoutes
            )
        )
    }
    res
}


internal suspend fun ChatRepository.switchBotVoiceModelRouteImpl(agentId: String, profileId: String?, effort: String?): Result<SetBotVoiceModelRouteResponse> = runCatching {
    val res = api.switchBotVoiceModelRoute(agentId, profileId, effort)
    _homeState.update { st ->
        val current = st.modelSummary ?: return@update st
        val nextBotVoiceRoutes = current.botVoiceRoutes.toMutableMap()
        val updatedRoute = res.route
        if (updatedRoute == null || profileId.isNullOrBlank()) {
            nextBotVoiceRoutes.remove(agentId)
        } else {
            nextBotVoiceRoutes[agentId] = updatedRoute
        }
        st.copy(
            modelSummary = current.copy(
                revision = res.revision.ifBlank { current.revision },
                botVoiceRoutes = nextBotVoiceRoutes
            )
        )
    }
    res
}


internal suspend fun ChatRepository.switchDefaultModelRouteImpl(profileId: String?, effort: String?): Result<SetDefaultModelRouteResponse> = runCatching {
    val res = api.switchDefaultModelRoute(profileId, effort)
    _homeState.update { st ->
        val current = st.modelSummary ?: return@update st
        st.copy(
            modelSummary = current.copy(
                revision = res.revision.ifBlank { current.revision },
                defaultRoute = res.defaultRoute ?: current.defaultRoute
            )
        )
    }
    res
}


internal suspend fun ChatRepository.dismissTrayImpl(trayId: String) {
    api.dismissTray(trayId)
    _homeState.update { st -> st.copy(trays = st.trays.filterNot { it.id == trayId }) }
}


internal suspend fun ChatRepository.clearTraysImpl() {
    api.clearTrays()
    _homeState.update { it.copy(trays = emptyList()) }
}


internal fun ChatRepository.localMainAgentKey(hostId: String): String =
    "local_main_agent_${hostId.ifBlank { "default" }}"


internal fun ChatRepository.localMainAgentRaw(hostId: String = currentHostId): String? =
    runCatching { Storage.getStringPref(context, localMainAgentKey(hostId), "") }
        .getOrDefault("")
        .trim()
        .takeIf { it.isNotEmpty() }


internal fun ChatRepository.saveLocalMainAgentOverride(raw: String?, hostId: String = currentHostId) {
    runCatching { Storage.setStringPref(context, localMainAgentKey(hostId), raw.orEmpty()) }
}


internal suspend fun ChatRepository.setMainAgentImpl(agentId: String?) {
    val normalized = agentId?.trim()?.takeIf { it.isNotBlank() }
    val resolved = try {
        val fromHost = api.setMainAgentId(normalized)
        saveLocalMainAgentOverride(null)
        fromHost
    } catch (e: HostHttpException) {
        if (e.statusCode in setOf(400, 404, 405, 422, 501)) {
            saveLocalMainAgentOverride(normalized ?: ChatRepository.LOCAL_MAIN_CLEARED)
            normalized
        } else {
            throw e
        }
    }
    _homeState.update { st ->
        st.copy(
            mainAgentId = resolved,
            agents = st.agents.map { ag -> ag.copy(isMain = resolved != null && ag.id == resolved) }
        )
    }
    scheduleHomeSnapshotSave()
}

