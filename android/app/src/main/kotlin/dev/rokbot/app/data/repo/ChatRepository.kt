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

class ChatRepository(
    internal val context: Context,
    val api: HostApiService,
    val eventStream: HostEventStream,
    internal val db: LocalCacheDb
) {
    internal val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    internal val json = HostEventDecoder.json

    internal val _homeState = MutableStateFlow(loadInitialPreferences())
    val homeState: StateFlow<HomeUiState> = _homeState.asStateFlow()

    internal val _draftsByAgent = MutableStateFlow<Map<String, DraftEntity>>(emptyMap())
    val draftsByAgent: StateFlow<Map<String, DraftEntity>> = _draftsByAgent.asStateFlow()

    internal val _chatState = MutableStateFlow(ChatSessionState())
    val chatState: StateFlow<ChatSessionState> = _chatState.asStateFlow()

    internal val _outboxLanesState = MutableStateFlow(OutboxLanesState())
    val outboxLanesState: StateFlow<OutboxLanesState> = _outboxLanesState.asStateFlow()

    internal val _pendingCallCrashRecovery = MutableStateFlow<VoiceCallCrashJournalEntry?>(null)
    val pendingCallCrashRecovery: StateFlow<VoiceCallCrashJournalEntry?> = _pendingCallCrashRecovery.asStateFlow()

    internal val _activeIncomingCall = MutableStateFlow<IncomingVoiceCallEvent?>(null)
    val activeIncomingCall: StateFlow<IncomingVoiceCallEvent?> = _activeIncomingCall.asStateFlow()

    internal val _dismissedUpdateBannerCode = MutableStateFlow(-1L)
    val dismissedUpdateBannerCode: StateFlow<Long> = _dismissedUpdateBannerCode.asStateFlow()

    fun dismissUpdateBanner(versionCode: Long) {
        _dismissedUpdateBannerCode.value = versionCode
    }

    internal val _authExpiredEvents = MutableSharedFlow<Unit>(extraBufferCapacity = 4)
    val authExpiredEvents: SharedFlow<Unit> = _authExpiredEvents.asSharedFlow()

    internal val _deletedAgentEvents = MutableSharedFlow<String>(extraBufferCapacity = 8)
    val deletedAgentEvents: SharedFlow<String> = _deletedAgentEvents.asSharedFlow()

    data class OAuthCallbackEvent(
        val status: String = "",
        val connectorId: String? = null,
        val error: String? = null
    )

    internal val _oauthCallbackEvents = MutableSharedFlow<OAuthCallbackEvent>(extraBufferCapacity = 4)
    val oauthCallbackEvents: SharedFlow<OAuthCallbackEvent> = _oauthCallbackEvents.asSharedFlow()

    fun emitOAuthCallback(event: OAuthCallbackEvent) {
        _oauthCallbackEvents.tryEmit(event)
    }

    // Adaptive stream coalescing pacer (50ms..500ms, maxDutyCycle=0.5, relaxWeight=0.25)
    internal val pendingEntriesLock = Any()
    internal val pendingTranscriptMap = LinkedHashMap<String, TranscriptEntry>()
    internal var coalesceFlushJob: Job? = null
    internal var tailPersistJob: Job? = null
    internal var prewarmRenderJob: Job? = null
    internal val streamFlushPacer = StreamFlushPacer()
    internal var snapshotSaveJob: Job? = null
    internal var textLaneRetryJob: Job? = null
    internal var uploadLaneRetryJob: Job? = null
    internal val agentTranscriptCache = ConcurrentHashMap<String, List<TranscriptEntry>>()
    internal val agentNormalizedCache = ConcurrentHashMap<String, List<NormalizedChatItem>>()
    internal val agentThreadCountsCache = ConcurrentHashMap<String, Map<String, Int>>()
    internal val agentExchangeCache = ConcurrentHashMap<String, List<AgentExchangeMessage>>()
    internal val botDetailCache = ConcurrentHashMap<String, BotDetailCacheEntry>()
    @Volatile internal var cachedNotificationFrequency: String = "every-reply"
    internal val prewarmTimestamps = ConcurrentHashMap<String, Long>()
    internal val tailPrefetchTimestamps = ConcurrentHashMap<String, Long>()
    internal val tailPrefetchInFlight = ConcurrentHashMap.newKeySet<String>()
    internal val tailPrefetchSemaphore = Semaphore(2)
    internal val backgroundTailPersistJobs = ConcurrentHashMap<String, Job>()
    internal var openChatRetryJob: Job? = null
    internal var activeChatRefreshJob: Job? = null
    internal var deferredHomePhase2Job: Job? = null
    @Volatile internal var openChatInitialInFlightAgentId: String? = null
    internal val explicitlyUnreadAgents = ConcurrentHashMap.newKeySet<String>()
    internal val localReadWatermarks = ConcurrentHashMap<String, Long>()
    internal val lastMarkReadSentAt = ConcurrentHashMap<String, Long>()
    internal val lastUserTaskHints = ConcurrentHashMap<String, String>()
    internal val pendingDraftSyncJobs = ConcurrentHashMap<String, Job>()
    internal val unsupportedTranscriptMethodsByHost = ConcurrentHashMap<String, MutableSet<String>>()

    internal fun isUnsupportedTranscriptRpc(err: Throwable): Boolean {
        if (err is HostHttpException && err.statusCode in setOf(400, 404, 405, 501)) return true
        val msg = err.message.orEmpty()
        return msg.contains("unknown gateway method", ignoreCase = true) ||
            msg.contains("unknown-method", ignoreCase = true)
    }

    internal fun isTranscriptMethodKnownUnsupported(hostKey: String, method: String): Boolean {
        return unsupportedTranscriptMethodsByHost[hostKey]?.contains(method) == true
    }

    internal fun markTranscriptMethodUnsupported(hostKey: String, method: String) {
        unsupportedTranscriptMethodsByHost
            .computeIfAbsent(hostKey) { java.util.Collections.newSetFromMap(ConcurrentHashMap()) }
            .add(method)
    }

    @Volatile
    internal var deferredOpenHomeReadSyncJob: Job? = null
    internal val activeChatRefreshMutex = Mutex()
    @Volatile
    internal var lastActiveChatRefreshAtMs: Long = 0L
    @Volatile
    internal var lastActiveChatRefreshAgentId: String? = null
    @Volatile
    internal var lastForegroundResumeAtMs: Long = 0L
    @Volatile
    internal var backgroundedAtMs: Long = 0L
    @Volatile
    internal var lastResumeWasLongBackground: Boolean = false
    @Volatile
    internal var lastResumeWasStaleSocket: Boolean = false
    @Volatile
    internal var lastEventStreamWakeAtMs: Long = 0L
    @Volatile
    internal var lastKnownGatewayUrl: String? = null
    internal var offlineGraceCheckJob: Job? = null
    internal var foregroundRetryRefreshJob: Job? = null
    internal var manualReconnectJob: Job? = null
    internal val _reconnectFeedbackEvents = MutableSharedFlow<ReconnectFeedback>(extraBufferCapacity = 4)
    val reconnectFeedbackEvents: SharedFlow<ReconnectFeedback> = _reconnectFeedbackEvents.asSharedFlow()
    internal var widgetAudioRefreshJob: Job? = null

    @Volatile
    internal var activeAgentId: String? = null
    @Volatile
    internal var currentHostId: String = "default"
    internal val sessionEpoch = AtomicLong(0L)
    @Volatile
    internal var lastSyncedHostLocaleKey: String? = null
    internal data class CachedSuggestions(
        val key: String,
        val agentId: String,
        val lastEntryId: String,
        val response: SuggestionsResponse,
        val atMs: Long
    )

    internal val suggestionsLock = Any()
    internal val suggestionsCache = object : LinkedHashMap<String, CachedSuggestions>(40, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, CachedSuggestions>?): Boolean = size > 40
    }
    internal val suggestionsByAgentLatest = ConcurrentHashMap<String, CachedSuggestions>()
    internal val suggestionsSeq = AtomicLong(0L)
    internal val inMemoryDismissedKeys = ConcurrentHashMap<String, String>()
    @Volatile
    internal var suggestionSettingsSyncedAtMs: Long = 0L
    internal var inFlightSuggestionsKey: String? = null
    internal var lastSuggestionsKey: String? = null
    internal var lastSuggestionsAtMs: Long = 0L

    init {
        observeEventStream()
        observeConnectionState()
        observeNotifications()
        if (_homeState.value.isPaired) {
            _pendingCallCrashRecovery.value = VoiceCallCrashJournal.readPending(context, currentHostId)
        }
    }


    internal var localObserversJob: Job? = null
    internal var observedHostId: String? = null

    fun refreshPreferencesFromStorage() = refreshPreferencesFromStorageImpl()
    fun setUnreadFilter(filter: String) = setUnreadFilterImpl(filter)
    fun setBotColorInChat(enabled: Boolean) = setBotColorInChatImpl(enabled)
    fun setStreamingReplies(enabled: Boolean) = setStreamingRepliesImpl(enabled)
    fun setPlayNotificationSound(enabled: Boolean) = setPlayNotificationSoundImpl(enabled)
    fun setListArrangement(mode: String) = setListArrangementImpl(mode)
    fun toggleListArrangement() : String = toggleListArrangementImpl()
    fun refreshHostId() : String = refreshHostIdImpl()
    fun onPairingStateChanged() = onPairingStateChangedImpl()
    fun completeOnboarding() = completeOnboardingImpl()
    fun refreshSavedAccounts() = refreshSavedAccountsImpl()
    suspend fun refreshPluginRuntime(agentId: String = activeAgentId ?: "main") : PluginRuntimeResponse? = refreshPluginRuntimeImpl(agentId)
    suspend fun switchSavedAccount(accountId: String) : Result<Unit> = switchSavedAccountImpl(accountId)
    suspend fun removeSavedAccount(accountId: String) : Boolean = removeSavedAccountImpl(accountId)
    fun setAppearance(mode: String) = setAppearanceImpl(mode)
    fun setLanguage(lang: String) = setLanguageImpl(lang)
    fun setAvatarStyle(styleId: String) = setAvatarStyleImpl(styleId)
    suspend fun updateAgentAppearance( agentId: String, avatarStyle: String? = null, avatarShape: String? = null, avatarColor: String? = null, clearCustomAvatar: Boolean = false, skipNetwork: Boolean = false ) = updateAgentAppearanceImpl(agentId, avatarStyle, avatarShape, avatarColor, clearCustomAvatar, skipNetwork)
    fun updateAgentAppearanceLocal( agentId: String, avatarStyle: String? = null, avatarShape: String? = null, avatarColor: String? = null, clearCustomAvatar: Boolean = false ) = updateAgentAppearanceLocalImpl(agentId, avatarStyle, avatarShape, avatarColor, clearCustomAvatar)
    suspend fun clearAgentCustomAvatar(agentId: String) = clearAgentCustomAvatarImpl(agentId)
    suspend fun updateProfile( displayName: String? = null, avatarDataUrl: String? = null, includeAvatarNull: Boolean = false ) : ProfileResponse = updateProfileImpl(displayName, avatarDataUrl, includeAvatarNull)
    suspend fun deleteProfileAvatar() : ProfileResponse = deleteProfileAvatarImpl()
    suspend fun pairWithHost( rawHost: String, username: String = "", password: String = "", useTailcat: Boolean = false, addConnection: Boolean = false, explicitTailcatLink: String? = null ) : Result<Boolean> = pairWithHostImpl(rawHost, username, password, useTailcat, addConnection, explicitTailcatLink)
    suspend fun unpairCurrentHost() = unpairCurrentHostImpl()
    fun setSelectedSound(resName: String) = setSelectedSoundImpl(resName)
    fun setHapticsEnabled(enabled: Boolean) = setHapticsEnabledImpl(enabled)
    suspend fun loadSnapshotThenRefresh(expectedEpoch: Long = sessionEpoch.get()) = loadSnapshotThenRefreshImpl(expectedEpoch)
    suspend fun refreshHomeFromHost(expectedEpoch: Long = sessionEpoch.get()) = refreshHomeFromHostImpl(expectedEpoch)
    suspend fun performForegroundResumeRefresh() = performForegroundResumeRefreshImpl()
    internal fun syncTailcatFromConnectStatus(status: dev.rokbot.app.data.model.ConnectStatusResponse) = syncTailcatFromConnectStatusImpl(status)
    fun onAppForeground() = onAppForegroundImpl()
    fun onAppBackground() = onAppBackgroundImpl()
    fun markForegroundActivityResumed() = markForegroundActivityResumedImpl()
    fun onTransportChanged(recovered: Boolean) = onTransportChangedImpl(recovered)
    fun refreshWidgetDeckNow(reason: String = "audio_route") = refreshWidgetDeckNowImpl(reason)
    suspend fun refreshTrays() = refreshTraysImpl()
    suspend fun refreshModelSummary() : ModelSummaryResponse? = refreshModelSummaryImpl()
    suspend fun refreshActivityInbox() : ActivityInboxResponse? = refreshActivityInboxImpl()
    suspend fun markAllActivityInboxRead() : Result<Unit> = markAllActivityInboxReadImpl()
    suspend fun setActivityInboxState( itemId: String, state: String, resolution: String? = null ) : Result<Unit> = setActivityInboxStateImpl(itemId, state, resolution)
    suspend fun rerunAutomationFromCard(automationId: String) : Result<Unit> = rerunAutomationFromCardImpl(automationId)
    fun dismissVoiceCallNudge(agentId: String) = dismissVoiceCallNudgeImpl(agentId)
    suspend fun switchBotModelRoute( agentId: String, profileId: String?, effort: String? = null ) : Result<SetBotModelRouteResponse> = switchBotModelRouteImpl(agentId, profileId, effort)
    suspend fun switchBotVoiceModelRoute( agentId: String, profileId: String?, effort: String? = null ) : Result<SetBotVoiceModelRouteResponse> = switchBotVoiceModelRouteImpl(agentId, profileId, effort)
    suspend fun switchDefaultModelRoute( profileId: String?, effort: String? = null ) : Result<SetDefaultModelRouteResponse> = switchDefaultModelRouteImpl(profileId, effort)
    suspend fun dismissTray(trayId: String) = dismissTrayImpl(trayId)
    suspend fun clearTrays() = clearTraysImpl()
    suspend fun setMainAgent(agentId: String?) = setMainAgentImpl(agentId)
    fun isSectionCollapsed(key: HomeGroupKey, count: Int) : Boolean = isSectionCollapsedImpl(key, count)
    fun toggleSectionCollapsed(key: HomeGroupKey, currentCollapsed: Boolean) = toggleSectionCollapsedImpl(key, currentCollapsed)
    fun isCustomSectionCollapsed(sectionKey: String, defaultCollapsed: Boolean = false) : Boolean = isCustomSectionCollapsedImpl(sectionKey, defaultCollapsed)
    fun toggleCustomSectionCollapsed(sectionKey: String, currentCollapsed: Boolean) = toggleCustomSectionCollapsedImpl(sectionKey, currentCollapsed)
    suspend fun saveSidebarSections(sections: List<SidebarSection>) : HostSettings = saveSidebarSectionsImpl(sections)
    suspend fun createSidebarSection(name: String, agentIds: List<String>) : SidebarSection = createSidebarSectionImpl(name, agentIds)
    suspend fun renameSidebarSection(sectionId: String, newName: String) = renameSidebarSectionImpl(sectionId, newName)
    suspend fun updateSidebarSectionAgents(sectionId: String, agentIds: List<String>) = updateSidebarSectionAgentsImpl(sectionId, agentIds)
    suspend fun deleteSidebarSection(sectionId: String) = deleteSidebarSectionImpl(sectionId)
    suspend fun moveAgentToSection(agentId: String, targetSectionId: String?) = moveAgentToSectionImpl(agentId, targetSectionId)
    fun updateAgentAvatarLocal(agentId: String, updated: AgentSummary?) = updateAgentAvatarLocalImpl(agentId, updated)
    suspend fun togglePinAgent(agentId: String) = togglePinAgentImpl(agentId)
    suspend fun setAgentUnread(agentId: String, unread: Boolean) = setAgentUnreadImpl(agentId, unread)
    suspend fun setAgentNotify(agentId: String, enabled: Boolean) = setAgentNotifyImpl(agentId, enabled)
    suspend fun hideAgent(agentId: String) = hideAgentImpl(agentId)
    suspend fun unhideAgent(agentId: String) = unhideAgentImpl(agentId)
    suspend fun deleteAgent(agentId: String) = deleteAgentImpl(agentId)
    suspend fun createBot( name: String, title: String?, description: String?, avatarShape: String? = null, avatarColor: String? = null, avatarStyle: String? = null, instructions: String? = null, templateId: String? = null ) : AgentSummary = createBotImpl(name, title, description, avatarShape, avatarColor, avatarStyle, instructions, templateId)
    suspend fun markAllAgentsRead() = markAllAgentsReadImpl()
    suspend fun createGroup(name: String?, memberAgentIds: List<String>) : AgentSummary = createGroupImpl(name, memberAgentIds)
    fun syncLocalNotificationPreference(enabled: Boolean) = syncLocalNotificationPreferenceImpl(enabled)
    suspend fun setGlobalNotificationsEnabled(enabled: Boolean) : HostSettings = setGlobalNotificationsEnabledImpl(enabled)
    suspend fun refreshNotifications() = refreshNotificationsImpl()
    suspend fun markNotificationsReadAll() = markNotificationsReadAllImpl()
    suspend fun clearNotifications() : Int = clearNotificationsImpl()
    suspend fun sendTestNotification(agentId: String? = null) = sendTestNotificationImpl(agentId)
    fun currentUserId() : String = currentUserIdImpl()
    suspend fun toggleReaction(agentId: String, entryId: String, emoji: String) : Result<Map<String, List<String>>> = toggleReactionImpl(agentId, entryId, emoji)
    suspend fun voteFeedback(agentId: String, entryId: String, vote: String?) : Result<Unit> = voteFeedbackImpl(agentId, entryId, vote)
    fun markFormSettledLocally( agentId: String, entryId: String, isUserForm: Boolean, dismissed: Boolean, respondedValue: JsonElement? = null, formResolution: JsonElement? = null ) = markFormSettledLocallyImpl(agentId, entryId, isUserForm, dismissed, respondedValue, formResolution)
    fun markApprovalResolvedLocally( agentId: String, entryId: String, approvalType: String, decision: String ) = markApprovalResolvedLocallyImpl(agentId, entryId, approvalType, decision)
    suspend fun updateHostSettingsPatch(patch: JsonObject) : HostSettings = updateHostSettingsPatchImpl(patch)
    fun markAllNotificationsRead() = markAllNotificationsReadImpl()
    fun getPersistedChatPosition(agentId: String) : PersistedChatPosition = getPersistedChatPositionImpl(agentId)
    fun savePersistedChatPosition( agentId: String, lastReadEntryId: String? = null, unreadCount: Int? = null, scrollItemIndex: Int? = null, scrollItemOffset: Int? = null ) = savePersistedChatPositionImpl(agentId, lastReadEntryId, unreadCount, scrollItemIndex, scrollItemOffset)
    fun prewarmChat(agentId: String) = prewarmChatImpl(agentId)
    fun getCachedTranscriptEntries(agentId: String) : List<TranscriptEntry> = getCachedTranscriptEntriesImpl(agentId)
    internal fun getPeekPreviewBubblesFromMemory(agentId: String, maxMessages: Int = 4) : List<PeekPreviewBubble> = getPeekPreviewBubblesFromMemoryImpl(agentId, maxMessages)
    internal suspend fun loadPeekPreviewBubbles(agentId: String, maxMessages: Int = 4) : List<PeekPreviewBubble> = loadPeekPreviewBubblesImpl(agentId, maxMessages)
    fun getCachedAgentExchange(agentId: String, peerAgentId: String) : List<AgentExchangeMessage> = getCachedAgentExchangeImpl(agentId, peerAgentId)
    fun putCachedAgentExchange(agentId: String, peerAgentId: String, messages: List<AgentExchangeMessage>) = putCachedAgentExchangeImpl(agentId, peerAgentId, messages)
    fun getCachedBotDetail(agentId: String) : BotDetailCacheEntry? = getCachedBotDetailImpl(agentId)
    fun putCachedBotDetail(agentId: String, entry: BotDetailCacheEntry) = putCachedBotDetailImpl(agentId, entry)
    fun getCachedNotifFrequency() : String = getCachedNotifFrequencyImpl()
    fun setCachedNotifFrequency(freq: String) = setCachedNotifFrequencyImpl(freq)
    fun syncNotificationSettingsFromHost(resp: NotificationSettingsResponse) = syncNotificationSettingsFromHostImpl(resp)
    fun primeChatFromMemoryCache(agentId: String) = primeChatFromMemoryCacheImpl(agentId)
    suspend fun openChat(agentId: String) = openChatImpl(agentId)
    fun closeChat(closingAgentId: String? = null) = closeChatImpl(closingAgentId)
    suspend fun loadOlderMessages() = loadOlderMessagesImpl()
    suspend fun loadDraft(agentId: String) : DraftEntity? = loadDraftImpl(agentId)
    suspend fun saveDraft( agentId: String, text: String, quoteEntryId: String?, quoteExcerpt: String?, attachments: List<DraftAttachment> ) = saveDraftImpl(agentId, text, quoteEntryId, quoteExcerpt, attachments)
    fun saveDraftAsync( agentId: String, text: String, quoteEntryId: String?, quoteExcerpt: String?, attachments: List<DraftAttachment> ) = saveDraftAsyncImpl(agentId, text, quoteEntryId, quoteExcerpt, attachments)
    suspend fun clearDraft(agentId: String) = clearDraftImpl(agentId)
    internal fun classifyOutboxLane(item: OutboxItemEntity) : OutboxLane = classifyOutboxLaneImpl(item)
    suspend fun sendMessage( agentId: String, promptText: String, attachments: List<DraftAttachment>, replyTo: String? = null, onOptimisticInserted: (() -> Unit)? = null ) = sendMessageImpl(agentId, promptText, attachments, replyTo, onOptimisticInserted)
    suspend fun retryFailedMessage(entryId: String) = retryFailedMessageImpl(entryId)
    suspend fun discardFailedMessage(entryId: String) = discardFailedMessageImpl(entryId)
    suspend fun cancelOutboxItem(entryId: String) : OutboxItemEntity? = cancelOutboxItemImpl(entryId)
    suspend fun deleteMessages(agentId: String, ids: List<String>) : Result<DeleteMessagesResponse> = deleteMessagesImpl(agentId, ids)
    fun updateSuggestionSettingsLocal(settings: SuggestionSettings) = updateSuggestionSettingsLocalImpl(settings)
    suspend fun refreshSuggestionSettings() : Result<SuggestionSettings> = refreshSuggestionSettingsImpl()
    suspend fun refreshSuggestionSettingsIfStale(force: Boolean = false) = refreshSuggestionSettingsIfStaleImpl(force)
    fun invalidateSuggestionsAndRefresh() = invalidateSuggestionsAndRefreshImpl()
    fun getBotVoicePreference(agentId: String) : VoicePreference? = getBotVoicePreferenceImpl(agentId)
    fun saveBotVoicePreference(agentId: String, voiceId: String?, speed: Float?) = saveBotVoicePreferenceImpl(agentId, voiceId, speed)
    suspend fun createVoiceSessionWithPreference( agentId: String, incomingCallId: String? = null ) : VoiceSessionResponse = createVoiceSessionWithPreferenceImpl(agentId, incomingCallId)
    fun dismissIncomingCall(callId: String? = null) = dismissIncomingCallImpl(callId)
    fun presentIncomingCallFromIntent(event: IncomingVoiceCallEvent) = presentIncomingCallFromIntentImpl(event)
    fun acceptIncomingCallById(callId: String) = acceptIncomingCallByIdImpl(callId)
    fun acceptIncomingCall(call: IncomingVoiceCallEvent) = acceptIncomingCallImpl(call)
    fun declineIncomingCall(call: IncomingVoiceCallEvent) = declineIncomingCallImpl(call)
    suspend fun refreshActiveIncomingCall() = refreshActiveIncomingCallImpl()
    fun showDebugIncomingCall( agentId: String? = null, agentName: String? = null, reason: String? = null, urgent: Boolean = false ) = showDebugIncomingCallImpl(agentId, agentName, reason, urgent)
    fun recordAndInsertOptimisticVoiceCallReceipt( agentId: String, callId: String, startedAtMs: Long, endedAtMs: Long, durationMs: Long, turns: List<VoiceCallTurn>, summary: String? = null, ending: String? = "user-ended" ) = recordAndInsertOptimisticVoiceCallReceiptImpl(agentId, callId, startedAtMs, endedAtMs, durationMs, turns, summary, ending)
    fun checkpointActiveVoiceCall( agentId: String, agentName: String, callId: String, startedAtMs: Long, turns: List<VoiceCallTurn> ) = checkpointActiveVoiceCallImpl(agentId, agentName, callId, startedAtMs, turns)
    fun clearActiveVoiceCallJournal() = clearActiveVoiceCallJournalImpl()
    fun recoverInterruptedVoiceCall() : VoiceCallCrashJournalEntry? = recoverInterruptedVoiceCallImpl()
    fun dismissInterruptedVoiceCall() = dismissInterruptedVoiceCallImpl()
    suspend fun loadSuggestions( agentId: String, quotes: List<Pair<String, String>> = emptyList(), force: Boolean = false, isPrefetch: Boolean = false ) = loadSuggestionsImpl(agentId, quotes, force, isPrefetch)
    suspend fun markEntryUnread(agentId: String, entryId: String) : Result<Unit> = markEntryUnreadImpl(agentId, entryId)
    fun reconnectNow() = reconnectNowImpl()
    suspend fun refreshActiveChat(targetAgentId: String? = null, force: Boolean = false) = refreshActiveChatImpl(targetAgentId, force)
    fun dismissSuggestions(agentId: String, stateKey: String? = null) = dismissSuggestionsImpl(agentId, stateKey)
    fun clearSuggestionsDismissed(agentId: String) = clearSuggestionsDismissedImpl(agentId)
    suspend fun uploadUriAttachment( agentId: String, uri: Uri, onProgress: (Float) -> Unit ) : Triple<String, String, Long> = uploadUriAttachmentImpl(agentId, uri, onProgress)

    companion object {
        internal const val LOCAL_MAIN_CLEARED = "__cleared__"

        internal fun resolveUnreadAnchorFromLastRead(
            entries: List<TranscriptEntry>,
            lastReadEntryId: String?,
            lastViewedAtMs: Long = 0L,
            isExplicitUnread: Boolean = false
        ): String? {
            if (entries.isEmpty()) return null
            if (isExplicitUnread) {
                if (lastReadEntryId.isNullOrBlank()) return null
                val idx = entries.indexOfFirst { it.id == lastReadEntryId }
                if (idx < 0 || idx >= entries.lastIndex) return null
                return entries.subList(idx + 1, entries.size)
                    .firstOrNull { entry ->
                        !entry.id.startsWith("local-") &&
                            entry.role != "user" &&
                            entry.kind != "user-attachment" &&
                            (lastViewedAtMs <= 0L || entry.effectiveTimestampMs <= 0L || entry.effectiveTimestampMs > lastViewedAtMs)
                    }
                    ?.id
            }
            val latestUserIdx = entries.indexOfLast { it.role == "user" || it.kind == "user-attachment" }
            val latestUserTs = if (latestUserIdx >= 0) entries[latestUserIdx].effectiveTimestampMs else 0L
            val lastReadIdx = if (!lastReadEntryId.isNullOrBlank()) entries.indexOfFirst { it.id == lastReadEntryId } else -1
            if (lastReadIdx < 0 && lastViewedAtMs <= 0L) return null
            val startIdx = if (lastReadIdx >= 0) {
                maxOf(lastReadIdx, latestUserIdx) + 1
            } else {
                (latestUserIdx + 1).coerceAtLeast(0)
            }
            if (startIdx >= entries.size) return null
            val cutoffTs = maxOf(lastViewedAtMs, latestUserTs)
            for (i in startIdx until entries.size) {
                val entry = entries[i]
                if (!entry.id.startsWith("local-") &&
                    entry.role != "user" &&
                    entry.kind != "user-attachment" &&
                    (cutoffTs <= 0L || entry.effectiveTimestampMs <= 0L || entry.effectiveTimestampMs > cutoffTs)
                ) {
                    return entry.id
                }
            }
            return null
        }

        internal fun shouldDeliverFallbackNotification(
            type: String,
            agentId: String,
            isForeground: Boolean,
            viewingAgentId: String?
        ): Boolean {
            if (type.equals("test", ignoreCase = true)) return true
            if (!isForeground) return true
            val cur = viewingAgentId?.trim().orEmpty()
            return cur.isEmpty() || cur != agentId
        }
    }
}
