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

class HostApiService(
    internal val context: Context,
    val okHttpClient: OkHttpClient,
    internal val gatewayUrlProvider: (() -> String?)? = null,
    internal val tokenProvider: (() -> String?)? = null
) {
    internal val json = HostEventDecoder.json
    internal val jsonMediaType = "application/json; charset=utf-8".toMediaType()
    internal val completionCallLock = Any()
    @Volatile
    internal var activeCompletionCall: Call? = null
    internal val gatewayLock = Mutex()
    internal val recoveryMutex = Mutex()
    internal val activeInteractiveCalls = ConcurrentHashMap.newKeySet<Call>()
    internal val fastTranscriptClient: OkHttpClient = okHttpClient.newBuilder()
        .connectTimeout(5, TimeUnit.SECONDS)
        .readTimeout(8, TimeUnit.SECONDS)
        .build()
    internal val fastRetryClient: OkHttpClient = okHttpClient.newBuilder()
        .connectTimeout(6, TimeUnit.SECONDS)
        .readTimeout(12, TimeUnit.SECONDS)
        .build()
    @Volatile
    internal var cachedResolvedGateway: String? = null
    @Volatile
    internal var cachedResolvedAtMs: Long = 0L
    internal val _liveGatewayUrl = MutableStateFlow<String?>(null)
    val liveGatewayUrl: StateFlow<String?> = _liveGatewayUrl.asStateFlow()
    @Volatile
    internal var lastForegroundEvictAtMs: Long = 0L
    @Volatile
    internal var lastRecoveryAtMs: Long = 0L

    suspend fun resolveGatewayUrl(forceRefresh: Boolean = false): String? = withContext(Dispatchers.IO) {
        gatewayUrlProvider?.let {
            val provided = it()?.trimEnd('/')?.takeIf { u -> u.isNotBlank() }
            if (isHttpGatewayUrl(provided)) {
                _liveGatewayUrl.value = provided
            }
            return@withContext provided
        }
        if (!Storage.isPaired(context)) {
            _liveGatewayUrl.value = null
            return@withContext null
        }
        val now = System.currentTimeMillis()
        if (!forceRefresh && cachedResolvedGateway != null && now - cachedResolvedAtMs < 15_000L) {
            return@withContext cachedResolvedGateway
        }
        gatewayLock.withLock {
            val freshNow = System.currentTimeMillis()
            if (!forceRefresh && cachedResolvedGateway != null && freshNow - cachedResolvedAtMs < 15_000L) {
                return@withLock cachedResolvedGateway
            }
            val resolved = runCatching { dev.rokbot.nativeapp.GatewayEndpointRouter.resolveGatewayBaseUrl(context) }.getOrNull()
                ?.trimEnd('/')
                ?.takeIf { isHttpGatewayUrl(it) }
                ?: Storage.getDirectFallbackUrl(context).trimEnd('/').takeIf { isHttpGatewayUrl(it) }
                ?: Storage.getGatewayUrl(context)?.trimEnd('/')?.takeIf { isHttpGatewayUrl(it) }
            if (resolved != null) {
                cachedResolvedGateway = resolved
                cachedResolvedAtMs = System.currentTimeMillis()
                _liveGatewayUrl.value = resolved
            } else {
                cachedResolvedGateway = null
                cachedResolvedAtMs = 0L
            }
            resolved
        }
    }

    fun invalidateGatewayCache() {
        cachedResolvedGateway = null
        cachedResolvedAtMs = 0L
    }

    fun clearLiveGatewayUrl() {
        invalidateGatewayCache()
        _liveGatewayUrl.value = null
    }

    fun cancelInFlightInteractiveCalls() {
        val snapshot = activeInteractiveCalls.toList()
        activeInteractiveCalls.clear()
        for (call in snapshot) {
            runCatching { call.cancel() }
        }
    }

    fun onAppForeground() {
        val now = System.currentTimeMillis()
        if (now - lastForegroundEvictAtMs in 0L until 1_000L) {
            return
        }
        lastForegroundEvictAtMs = now
        invalidateGatewayCache()
        runCatching { okHttpClient.connectionPool.evictAll() }
        runCatching { RokBotApp.evictImageConnections() }
    }

    suspend fun prepareTransportForForegroundResume(
        longBackground: Boolean,
        forceProbe: Boolean = longBackground
    ): String? = withContext(Dispatchers.IO) {
        recoveryMutex.withLock {
            invalidateGatewayCache()
            if (longBackground) {
                cancelInFlightInteractiveCalls()
            }
            runCatching { okHttpClient.connectionPool.evictAll() }
            runCatching { RokBotApp.evictImageConnections() }
            if (gatewayUrlProvider == null && Storage.isTailcatEnabled(context) && Storage.isPreferTailcat(context) && (longBackground || forceProbe)) {
                runCatching {
                    val tm = dev.rokbot.nativeapp.TailcatManager.get()
                    tm.resetRecoveryBackoff()
                    if (!tm.isFallbackActive()) {
                        val res = tm.ensureReadyForForeground(context, longBackground)
                        if (!res.reachable && Storage.getDirectFallbackUrl(context).isNotBlank()) {
                            tm.markFallbackActive(20_000L)
                        }
                    }
                }
            }
            val resolved = resolveGatewayUrl(forceRefresh = true)?.trimEnd('/')
            lastRecoveryAtMs = System.currentTimeMillis()
            resolved
        }
    }

    internal suspend fun recoverTransportAndRefreshGateway(failedBase: String? = null): String? = recoveryMutex.withLock {
        val now = System.currentTimeMillis()
        if (failedBase == null && now - lastRecoveryAtMs in 0L until 1_500L && !cachedResolvedGateway.isNullOrBlank()) {
            return@withLock cachedResolvedGateway?.trimEnd('/')
        }
        invalidateGatewayCache()
        runCatching { okHttpClient.connectionPool.evictAll() }
        val resolved = if (gatewayUrlProvider == null) {
            runCatching {
                dev.rokbot.nativeapp.GatewayEndpointRouter.recoverAfterTransportFailure(context, failedBase)
            }.getOrNull()?.trimEnd('/')?.takeIf { isHttpGatewayUrl(it) }
                ?: resolveGatewayUrl(forceRefresh = true)?.trimEnd('/')
        } else {
            resolveGatewayUrl(forceRefresh = true)?.trimEnd('/')
        }
        if (resolved != null) {
            cachedResolvedGateway = resolved
            cachedResolvedAtMs = System.currentTimeMillis()
            _liveGatewayUrl.value = resolved
        }
        lastRecoveryAtMs = System.currentTimeMillis()
        resolved
    }

    fun currentGatewayUrl(): String? =
        gatewayUrlProvider?.invoke()?.trimEnd('/')?.takeIf { it.isNotBlank() }
            ?: cachedResolvedGateway
            ?: Storage.getGatewayUrl(context)?.trimEnd('/')?.takeIf { it.isNotBlank() }


    data class ComputerScreenshotResult(
        val ok: Boolean,
        val screenshotBase64: String? = null,
        val mimeType: String? = null,
        val width: Int? = null,
        val height: Int? = null,
        val error: String? = null
    )

    suspend fun getHealthWithRoute(gatewayUrl: String? = null): Pair<HealthResponse, String?> = getHealthWithRouteImpl(gatewayUrl = gatewayUrl)

    suspend fun getConnectStatus(): ConnectStatusResponse = getConnectStatusImpl()

    suspend fun getLocalStatus(): LocalStatusResponse = getLocalStatusImpl()

    suspend fun getWidgetDeck(timeZone: String = java.util.TimeZone.getDefault().id, context: String = "default", limit: Int = 6): dev.rokbot.app.widget.WidgetDeckSnapshot? = getWidgetDeckImpl(timeZone = timeZone, context = context, limit = limit)

    suspend fun getHostStatus(): HostStatusResponse = getHostStatusImpl()

    suspend fun getHostSettings(): HostSettings = getHostSettingsImpl()

    suspend fun setHostSettings(patch: JsonObject): HostSettings = setHostSettingsImpl(patch = patch)

    suspend fun listAgents(): List<AgentSummary> = listAgentsImpl()

    suspend fun getAgent(id: String): AgentSummary = getAgentImpl(id = id)

    suspend fun getSessionProjection(agentId: String): SessionProjection? = getSessionProjectionImpl(agentId = agentId)

    suspend fun resolvePlanMode(agentId: String, decision: String, feedback: String = ""): Boolean = resolvePlanModeImpl(agentId = agentId, decision = decision, feedback = feedback)

    suspend fun controlAgentGoal(agentId: String, action: String): Boolean = controlAgentGoalImpl(agentId = agentId, action = action)

    suspend fun createAgent(name: String, title: String? = null, description: String? = null, avatarShape: String? = null, avatarColor: String? = null, avatarStyle: String? = null, instructions: String? = null): CreateAgentResponse = createAgentImpl(name = name, title = title, description = description, avatarShape = avatarShape, avatarColor = avatarColor, avatarStyle = avatarStyle, instructions = instructions)

    suspend fun createAgentFromTemplate(templateId: String, name: String? = null, title: String? = null, description: String? = null, instructions: String? = null, avatarShape: String? = null, avatarColor: String? = null, avatarStyle: String? = null): CreateAgentResponse = createAgentFromTemplateImpl(templateId = templateId, name = name, title = title, description = description, instructions = instructions, avatarShape = avatarShape, avatarColor = avatarColor, avatarStyle = avatarStyle)

    suspend fun createGroup(name: String?, memberAgentIds: List<String>, description: String? = null): CreateAgentResponse = createGroupImpl(name = name, memberAgentIds = memberAgentIds, description = description)

    suspend fun duplicateAgent(id: String): AgentSummary = duplicateAgentImpl(id = id)

    suspend fun updateAgent(id: String, name: String? = null, title: String? = null, description: String? = null, avatarStyle: String? = null, avatarShape: String? = null, avatarColor: String? = null): AgentSummary = updateAgentImpl(id = id, name = name, title = title, description = description, avatarStyle = avatarStyle, avatarShape = avatarShape, avatarColor = avatarColor)

    suspend fun patchAgentAppearance(id: String, avatarStyle: String? = null, avatarShape: String? = null, avatarColor: String? = null): AgentSummary? = patchAgentAppearanceImpl(id = id, avatarStyle = avatarStyle, avatarShape = avatarShape, avatarColor = avatarColor)

    suspend fun setAgentAvatarBytes(id: String, pngBase64: String): AgentSummary = setAgentAvatarBytesImpl(id = id, pngBase64 = pngBase64)

    suspend fun deleteAgents(ids: List<String>): DeleteAgentsResponse = deleteAgentsImpl(ids = ids)

    suspend fun setGroupMembers(id: String, memberAgentIds: List<String>): AgentWrapperResponse = setGroupMembersImpl(id = id, memberAgentIds = memberAgentIds)

    suspend fun markAgentRead(id: String) = markAgentReadImpl(id = id)

    suspend fun setAgentUnread(id: String, unread: Boolean) = setAgentUnreadImpl(id = id, unread = unread)

    suspend fun setAgentHiddenFromSidebar(id: String, hidden: Boolean) = setAgentHiddenFromSidebarImpl(id = id, hidden = hidden)

    suspend fun setAgentNotifyOnUpdates(id: String, enabled: Boolean) = setAgentNotifyOnUpdatesImpl(id = id, enabled = enabled)

    suspend fun markAgentViewed(id: String) = markAgentViewedImpl(id = id)

    suspend fun markAllAgentsRead() = markAllAgentsReadImpl()

    suspend fun searchAgents(query: String, limit: Int = 30, continuation: String? = null): SearchAgentsResponse = searchAgentsImpl(query = query, limit = limit, continuation = continuation)

    suspend fun searchMessages(query: String, agentId: String? = null, limit: Int = 30, continuation: String? = null, includeBots: Boolean = true): SearchAgentsResponse = searchMessagesImpl(query = query, agentId = agentId, limit = limit, continuation = continuation, includeBots = includeBots)

    suspend fun searchMedia(query: String? = null, agentId: String? = null, limit: Int = 40, continuation: String? = null): SearchMediaResponse = searchMediaImpl(query = query, agentId = agentId, limit = limit, continuation = continuation)

    suspend fun searchConversation(agentId: String, query: String, limit: Int = 50, beforeSeq: Long? = null): SearchConversationResponse = searchConversationImpl(agentId = agentId, query = query, limit = limit, beforeSeq = beforeSeq)

    suspend fun openAgentWindowed(id: String, beforeSeq: Long? = null, limit: Int = 80): TranscriptWindowResponse = openAgentWindowedImpl(id = id, beforeSeq = beforeSeq, limit = limit)

    suspend fun getAgentTranscriptWindow(id: String, beforeSeq: Long? = null, limit: Int = 80): TranscriptWindowResponse = getAgentTranscriptWindowImpl(id = id, beforeSeq = beforeSeq, limit = limit)

    suspend fun getAgentTranscriptTail(id: String, beforeSeq: Long? = null, limit: Int = 80): TranscriptWindowResponse = getAgentTranscriptTailImpl(id = id, beforeSeq = beforeSeq, limit = limit)

    suspend fun getAgentTranscript(id: String): TranscriptWindowResponse = getAgentTranscriptImpl(id = id)

    suspend fun sendPrompt(agentId: String, clientNonce: String, prompt: String, attachmentPaths: List<String> = emptyList(), attachmentNames: List<String> = emptyList(), replyTo: String? = null): SendPromptResponse = sendPromptImpl(agentId = agentId, clientNonce = clientNonce, prompt = prompt, attachmentPaths = attachmentPaths, attachmentNames = attachmentNames, replyTo = replyTo)

    suspend fun promptAcceptanceStatus(agentId: String?, clientNonce: String): SendPromptResponse? = promptAcceptanceStatusImpl(agentId = agentId, clientNonce = clientNonce)

    suspend fun interruptAgentRun(id: String) = interruptAgentRunImpl(id = id)

    suspend fun startFreshConversation(id: String) = startFreshConversationImpl(id = id)

    suspend fun editMessage(agentId: String, entryId: String, content: String, rerun: Boolean = true): EditMessageResponse = editMessageImpl(agentId = agentId, entryId = entryId, content = content, rerun = rerun)

    suspend fun regenerateMessage(agentId: String, entryId: String? = null): RegenerateMessageResponse = regenerateMessageImpl(agentId = agentId, entryId = entryId)

    suspend fun branchConversation(agentId: String, toEntryId: String, name: String? = null): BranchConversationResponse = branchConversationImpl(agentId = agentId, toEntryId = toEntryId, name = name)

    suspend fun rollBackConversation(agentId: String, toEntryId: String) = rollBackConversationImpl(agentId = agentId, toEntryId = toEntryId)

    suspend fun getLinkPreview(url: String, cacheOnly: Boolean = false): LinkPreviewResponse = getLinkPreviewImpl(url = url, cacheOnly = cacheOnly)

    internal suspend fun fetchLinkPreviewDirect(rawUrl: String): LinkPreviewResponse = fetchLinkPreviewDirectImpl(rawUrl = rawUrl)

    suspend fun reactToMessage(agentId: String, entryId: String, emoji: String, action: String = "toggle"): ReactToMessageResponse = reactToMessageImpl(agentId = agentId, entryId = entryId, emoji = emoji, action = action)

    suspend fun voteFeedback(agentId: String, entryId: String, vote: String?) = voteFeedbackImpl(agentId = agentId, entryId = entryId, vote = vote)

    suspend fun resolveApproval(agentId: String, entryId: String, approvalType: String, decision: String, extraPayload: JsonObject? = null, requestId: String? = null) = resolveApprovalImpl(agentId = agentId, entryId = entryId, approvalType = approvalType, decision = decision, extraPayload = extraPayload, requestId = requestId)

    suspend fun respondToWidget(agentId: String, entryId: String, value: JsonElement) = respondToWidgetImpl(agentId = agentId, entryId = entryId, value = value)

    suspend fun dismissWidget(agentId: String, entryId: String) = dismissWidgetImpl(agentId = agentId, entryId = entryId)

    suspend fun submitUserForm(agentId: String, entryId: String, values: JsonObject) = submitUserFormImpl(agentId = agentId, entryId = entryId, values = values)

    suspend fun dismissUserForm(agentId: String, entryId: String) = dismissUserFormImpl(agentId = agentId, entryId = entryId)

    suspend fun submitSecret(agentId: String, entryId: String, value: String) = submitSecretImpl(agentId = agentId, entryId = entryId, value = value)

    suspend fun uploadAttachmentChunked(agentId: String, filename: String, totalSize: Long, streamProvider: () -> InputStream, uploadId: String = UUID.randomUUID().toString(), onProgress: (Float) -> Unit): String = uploadAttachmentChunkedImpl(agentId = agentId, filename = filename, totalSize = totalSize, streamProvider = streamProvider, uploadId = uploadId, onProgress = onProgress)

    suspend fun readAttachmentImage(path: String): String = readAttachmentImageImpl(path = path)

    suspend fun readConnectAttachment(fileUrl: String): String = readConnectAttachmentImpl(fileUrl = fileUrl)

    suspend fun readAttachmentText(agentId: String, path: String, maxBytes: Int = 65536): ReadAttachmentTextResponse = readAttachmentTextImpl(agentId = agentId, path = path, maxBytes = maxBytes)

    fun currentHostStorageKey(): String = currentHostStorageKeyImpl()

    suspend fun readAttachmentChunk(agentId: String, path: String, offset: Long, length: Int = 512 * 1024): ReadAttachmentChunkResponse = readAttachmentChunkImpl(agentId = agentId, path = path, offset = offset, length = length)

    fun attachmentStreamUrl(gatewayUrl: String, agentId: String, path: String, download: Boolean = false, maxWidth: Int? = null): String = attachmentStreamUrlImpl(gatewayUrl = gatewayUrl, agentId = agentId, path = path, download = download, maxWidth = maxWidth)

    fun markAttachmentStreamUnsupported(baseUrl: String?) = markAttachmentStreamUnsupportedImpl(baseUrl = baseUrl)

    suspend fun attachmentStreamSpec(agentId: String, path: String, download: Boolean = false, maxWidth: Int? = null): StreamRequestSpec? = attachmentStreamSpecImpl(agentId = agentId, path = path, download = download, maxWidth = maxWidth)

    suspend fun downloadAttachmentChunksToFile(agentId: String, path: String, destFile: File, onProgress: ((downloadedBytes: Long, totalBytes: Long) -> Unit)? = null): String? = downloadAttachmentChunksToFileImpl(agentId = agentId, path = path, destFile = destFile, onProgress = onProgress)

    suspend fun downloadStreamToFile(spec: StreamRequestSpec, destFile: File): Boolean = downloadStreamToFileImpl(spec = spec, destFile = destFile)

    suspend fun readAttachmentBytes(agentId: String, path: String): Pair<ByteArray, String> = readAttachmentBytesImpl(agentId = agentId, path = path)

    suspend fun listDeletableMessages(agentId: String, limit: Int = 200): List<DeletableMessage> = listDeletableMessagesImpl(agentId = agentId, limit = limit)

    suspend fun deleteMessages(agentId: String, ids: List<String>): DeleteMessagesResponse = deleteMessagesImpl(agentId = agentId, ids = ids)

    suspend fun fetchSuggestions(agentId: String, lastEntryId: String? = null, locale: String? = null, prefetch: Boolean = false, quotes: List<Pair<String, String>> = emptyList()): SuggestionsResponse = fetchSuggestionsImpl(agentId = agentId, lastEntryId = lastEntryId, locale = locale, prefetch = prefetch, quotes = quotes)

    suspend fun getSuggestionSettings(): SuggestionSettings = getSuggestionSettingsImpl()

    suspend fun updateSuggestionSettings(enabled: Boolean? = null, aiEnabled: Boolean? = null, completionEnabled: Boolean? = null, learningEnabled: Boolean? = null, localCompletionEnabled: Boolean? = null): SuggestionSettings = updateSuggestionSettingsImpl(enabled = enabled, aiEnabled = aiEnabled, completionEnabled = completionEnabled, learningEnabled = learningEnabled, localCompletionEnabled = localCompletionEnabled)

    suspend fun addQuickPhrase(text: String): QuickPhrasesResponse = addQuickPhraseImpl(text = text)

    suspend fun updateQuickPhrase(id: String, text: String): QuickPhrasesResponse = updateQuickPhraseImpl(id = id, text = text)

    suspend fun deleteQuickPhrase(id: String): QuickPhrasesResponse = deleteQuickPhraseImpl(id = id)

    suspend fun reorderQuickPhrases(ids: List<String>): QuickPhrasesResponse = reorderQuickPhrasesImpl(ids = ids)

    suspend fun clearSuggestionHabits() = clearSuggestionHabitsImpl()

    suspend fun postSuggestionFeedback(agentId: String, action: String, text: String, shown: List<String>) = postSuggestionFeedbackImpl(agentId = agentId, action = action, text = text, shown = shown)

    suspend fun fetchInlineCompletion(agentId: String, text: String, locale: String? = null): InlineCompletionResponse = fetchInlineCompletionImpl(agentId = agentId, text = text, locale = locale)

    fun cancelInlineCompletion() = cancelInlineCompletionImpl()

    suspend fun getNotifications(): List<NotificationItem> = getNotificationsImpl()

    suspend fun deleteNotifications(): Int = deleteNotificationsImpl()

    suspend fun markNotificationsReadAll() = markNotificationsReadAllImpl()

    suspend fun sendTestPush(agentId: String? = null) = sendTestPushImpl(agentId = agentId)

    suspend fun getNotificationSettings(): NotificationSettingsResponse = getNotificationSettingsImpl()

    suspend fun updateNotificationSettings(frequency: String? = null, sound: String? = null, playSound: Boolean? = null): NotificationSettingsResponse = updateNotificationSettingsImpl(frequency = frequency, sound = sound, playSound = playSound)

    suspend fun revokeDevice() = revokeDeviceImpl()

    suspend fun listMyDevices(): List<DeviceInfo> = listMyDevicesImpl()

    suspend fun revokeMyDevice(deviceId: String) = revokeMyDeviceImpl(deviceId = deviceId)

    suspend fun changePassword(currentPassword: String, newPassword: String, revokeOtherDevices: Boolean = false): ChangePasswordResponse = changePasswordImpl(currentPassword = currentPassword, newPassword = newPassword, revokeOtherDevices = revokeOtherDevices)

    suspend fun listLibraryPins(agentId: String): List<LibraryPin> = listLibraryPinsImpl(agentId = agentId)

    suspend fun setLibraryPin(agentId: String, targetKind: String, targetId: String, pinned: Boolean, title: String? = null, subtitle: String? = null): LibraryPinsResponse = setLibraryPinImpl(agentId = agentId, targetKind = targetKind, targetId = targetId, pinned = pinned, title = title, subtitle = subtitle)

    suspend fun deleteLibraryPin(pinId: String) = deleteLibraryPinImpl(pinId = pinId)

    suspend fun listLibraryDocs(agentId: String): List<LibraryDoc> = listLibraryDocsImpl(agentId = agentId)

    suspend fun getLibraryDoc(docId: String): LibraryDoc? = getLibraryDocImpl(docId = docId)

    suspend fun createLibraryDoc(agentId: String, title: String, content: String, format: String = "markdown"): LibraryDoc? = createLibraryDocImpl(agentId = agentId, title = title, content = content, format = format)

    suspend fun updateLibraryDoc(docId: String, title: String? = null, content: String? = null): LibraryDoc? = updateLibraryDocImpl(docId = docId, title = title, content = content)

    suspend fun deleteLibraryDoc(docId: String) = deleteLibraryDocImpl(docId = docId)

    suspend fun listLibraryFiles(agentId: String): LocalFilesResponse = listLibraryFilesImpl(agentId = agentId)

    suspend fun uploadLibraryFile(agentId: String, name: String, contentType: String, bytes: ByteArray): LocalFileItem = uploadLibraryFileImpl(agentId = agentId, name = name, contentType = contentType, bytes = bytes)

    suspend fun deleteLibraryFile(agentId: String, name: String) = deleteLibraryFileImpl(agentId = agentId, name = name)

    fun libraryFileContentUrl(gatewayUrl: String, agentId: String, name: String): String = libraryFileContentUrlImpl(gatewayUrl = gatewayUrl, agentId = agentId, name = name)

    suspend fun getComputers(): ComputersListResponse = getComputersImpl()

    suspend fun getUsageReportJson(pathAndQuery: String): JsonObject = getUsageReportJsonImpl(pathAndQuery = pathAndQuery)

    suspend fun getUsageReportText(pathAndQuery: String): String = getUsageReportTextImpl(pathAndQuery = pathAndQuery)

    suspend fun startConnectorOAuth(connectorId: String, accountKey: String? = null): JsonObject = startConnectorOAuthImpl(connectorId = connectorId, accountKey = accountKey)

    suspend fun getForeverBoxStatus(agentId: String): ForeverBoxStatus = getForeverBoxStatusImpl(agentId = agentId)

    suspend fun ensureForeverBox(agentId: String): ForeverBoxStatus = ensureForeverBoxImpl(agentId = agentId)

    suspend fun getAgentAutomations(agentId: String): List<AutomationItem> = getAgentAutomationsImpl(agentId = agentId)

    suspend fun setAgentAutomationEnabled(agentId: String, automationId: String, enabled: Boolean) = setAgentAutomationEnabledImpl(agentId = agentId, automationId = automationId, enabled = enabled)

    suspend fun runAgentAutomationNow(agentId: String, automationId: String) = runAgentAutomationNowImpl(agentId = agentId, automationId = automationId)

    suspend fun createAgentAutomation(agentId: String, name: String, cron: String = "", prompt: String, triggerType: String = "cron"): AutomationItem = createAgentAutomationImpl(agentId = agentId, name = name, cron = cron, prompt = prompt, triggerType = triggerType)

    suspend fun updateAgentAutomation(agentId: String, automationId: String, name: String? = null, cron: String? = null, prompt: String? = null, enabled: Boolean? = null, triggerType: String? = null): AutomationItem = updateAgentAutomationImpl(agentId = agentId, automationId = automationId, name = name, cron = cron, prompt = prompt, enabled = enabled, triggerType = triggerType)

    suspend fun getAutomationWebhookCredential(agentId: String, automationId: String): AutomationWebhookCredential = getAutomationWebhookCredentialImpl(agentId = agentId, automationId = automationId)

    suspend fun getAutomationRuns(agentId: String, automationId: String, limit: Int = 10): List<RoutineRunRecord> = getAutomationRunsImpl(agentId = agentId, automationId = automationId, limit = limit)

    suspend fun getAgentMemory(agentId: String): BotMemoryResponse = getAgentMemoryImpl(agentId = agentId)

    suspend fun updateAgentMemory(agentId: String, content: String): BotMemoryResponse = updateAgentMemoryImpl(agentId = agentId, content = content)

    suspend fun getSharedUserMemory(): BotMemoryResponse = getSharedUserMemoryImpl()

    suspend fun updateSharedUserMemory(content: String): BotMemoryResponse = updateSharedUserMemoryImpl(content = content)

    suspend fun createMemoryItem(scope: String = "agent", agentId: String? = null, category: String = "fact", content: String, title: String? = null, pinned: Boolean = false): BotMemoryEntry = createMemoryItemImpl(scope = scope, agentId = agentId, category = category, content = content, title = title, pinned = pinned)

    suspend fun updateMemoryItem(id: String, category: String? = null, status: String? = null, title: String? = null, content: String? = null, pinned: Boolean? = null): BotMemoryEntry = updateMemoryItemImpl(id = id, category = category, status = status, title = title, content = content, pinned = pinned)

    suspend fun deleteMemoryItem(id: String) = deleteMemoryItemImpl(id = id)

    suspend fun extractAgentMemory(agentId: String): MemoryExtractResponse = extractAgentMemoryImpl(agentId = agentId)

    suspend fun setAgentMemoryLearnEnabled(agentId: String, enabled: Boolean): Boolean = setAgentMemoryLearnEnabledImpl(agentId = agentId, enabled = enabled)

    suspend fun updateAgentMemoryPolicy(agentId: String, learnEnabled: Boolean? = null, sharedMemoryAccess: String? = null, externalProviderEnabled: Boolean? = null): dev.rokbot.app.data.model.AgentMemoryPolicy = updateAgentMemoryPolicyImpl(agentId = agentId, learnEnabled = learnEnabled, sharedMemoryAccess = sharedMemoryAccess, externalProviderEnabled = externalProviderEnabled)

    suspend fun runMemoryDream(agentId: String? = null): MemoryDreamResponse = runMemoryDreamImpl(agentId = agentId)

    suspend fun getAgentExchange(agentId: String, peerAgentId: String, limit: Int = 60, peerName: String = ""): List<TranscriptEntry> = getAgentExchangeImpl(agentId = agentId, peerAgentId = peerAgentId, limit = limit, peerName = peerName)

    suspend fun deleteAgentAutomation(agentId: String, automationId: String) = deleteAgentAutomationImpl(agentId = agentId, automationId = automationId)

    suspend fun getAgentWorkflows(agentId: String): List<WorkflowItem> = getAgentWorkflowsImpl(agentId = agentId)

    suspend fun listAgentSkills(agentId: String): List<SkillItem> = listAgentSkillsImpl(agentId = agentId)

    suspend fun updateSkillContent(agentId: String, skillId: String, name: String, content: String): Boolean = updateSkillContentImpl(agentId = agentId, skillId = skillId, name = name, content = content)

    suspend fun getSkillRevisions(skillId: String): List<SkillRevision> = getSkillRevisionsImpl(skillId = skillId)

    suspend fun restoreSkillRevision(skillId: String, revisionId: String): Boolean = restoreSkillRevisionImpl(skillId = skillId, revisionId = revisionId)

    suspend fun getModelSummary(): ModelSummaryResponse = getModelSummaryImpl()

    suspend fun refreshModelOAuth(profileId: String?, providerId: String? = null): Boolean = refreshModelOAuthImpl(profileId = profileId, providerId = providerId)

    suspend fun switchBotModelRoute(agentId: String, profileId: String?, effort: String? = null): SetBotModelRouteResponse = switchBotModelRouteImpl(agentId = agentId, profileId = profileId, effort = effort)

    suspend fun switchBotVoiceModelRoute(agentId: String, profileId: String?, effort: String? = null): SetBotVoiceModelRouteResponse = switchBotVoiceModelRouteImpl(agentId = agentId, profileId = profileId, effort = effort)

    suspend fun switchDefaultModelRoute(profileId: String?, effort: String? = null): SetDefaultModelRouteResponse = switchDefaultModelRouteImpl(profileId = profileId, effort = effort)

    suspend fun getModelConfigRaw(): JsonObject? = getModelConfigRawImpl()

    suspend fun setBotModelRoute(agentId: String, profileId: String?, effort: String = "default"): Boolean = setBotModelRouteImpl(agentId = agentId, profileId = profileId, effort = effort)

    suspend fun getContextInspection(agentId: String): ContextInspectionResponse = getContextInspectionImpl(agentId = agentId)

    suspend fun compactContext(agentId: String): JsonObject = compactContextImpl(agentId = agentId)

    suspend fun getModelConfig(): ModelGetResponse = getModelConfigImpl()

    suspend fun getProfile(): ProfileResponse = getProfileImpl()

    suspend fun updateProfile(displayName: String? = null, avatarDataUrl: String? = null, includeAvatarNull: Boolean = false): ProfileResponse = updateProfileImpl(displayName = displayName, avatarDataUrl = avatarDataUrl, includeAvatarNull = includeAvatarNull)

    suspend fun deleteProfileAvatar(): ProfileResponse = deleteProfileAvatarImpl()

    suspend fun generateAvatar(prompt: String, agentId: String? = null): AvatarGenerateResponse = generateAvatarImpl(prompt = prompt, agentId = agentId)

    suspend fun transcribeAudio(audioBytes: ByteArray, mimeType: String = "audio/wav", language: String? = null): AudioTranscriptionResponse = transcribeAudioImpl(audioBytes = audioBytes, mimeType = mimeType, language = language)

    suspend fun synthesizeSpeech(text: String, voiceId: String? = null, agentId: String? = null): Pair<ByteArray, String> = synthesizeSpeechImpl(text = text, voiceId = voiceId, agentId = agentId)

    suspend fun createVoiceSession(agentId: String, voiceId: String? = null, speed: Float? = null, incomingCallId: String? = null): VoiceSessionResponse = createVoiceSessionImpl(agentId = agentId, voiceId = voiceId, speed = speed, incomingCallId = incomingCallId)

    suspend fun getActiveIncomingCall(): IncomingVoiceCallEvent? = getActiveIncomingCallImpl()

    suspend fun respondIncomingCall(callId: String, action: String): Boolean = respondIncomingCallImpl(callId = callId, action = action)

    suspend fun getVoiceOptions(): VoiceOptionsResponse = getVoiceOptionsImpl()

    suspend fun setVoicePreference(agentId: String, voiceId: String?, speed: Float?): VoicePreferenceResponse = setVoicePreferenceImpl(agentId = agentId, voiceId = voiceId, speed = speed)

    suspend fun replayVoiceTurn(agentId: String, speaker: String, text: String, voiceId: String? = null, speed: Float? = null, callId: String? = null): VoiceReplayResponse = replayVoiceTurnImpl(agentId = agentId, speaker = speaker, text = text, voiceId = voiceId, speed = speed, callId = callId)

    suspend fun retryVoiceMemo(agentId: String, entryId: String): Boolean = retryVoiceMemoImpl(agentId = agentId, entryId = entryId)

    suspend fun getVoiceCall(agentId: String, callId: String? = null): VoiceCallRecord? = getVoiceCallImpl(agentId = agentId, callId = callId)

    suspend fun recordVoiceCall(agentId: String, callId: String? = null, startedAtMs: Long, endedAtMs: Long, durationMs: Long, turns: List<VoiceCallTurn> = emptyList(), summary: String? = null, ending: String? = null): RecordVoiceCallResponse = recordVoiceCallImpl(agentId = agentId, callId = callId, startedAtMs = startedAtMs, endedAtMs = endedAtMs, durationMs = durationMs, turns = turns, summary = summary, ending = ending)

    suspend fun submitVoiceCallFeedback(agentId: String, callId: String? = null, rating: String, comment: String? = null, durationMs: Long = 0L): Boolean = submitVoiceCallFeedbackImpl(agentId = agentId, callId = callId, rating = rating, comment = comment, durationMs = durationMs)

    suspend fun probeHealth(baseUrl: String): Result<HealthResponse> = probeHealthImpl(baseUrl = baseUrl)

    suspend fun listConnectors(): List<ConnectorInfo> = listConnectorsImpl()

    suspend fun listAvailableMcpServers(): List<ConnectorInfo> = listAvailableMcpServersImpl()

    suspend fun installCustomMcpConnector(name: String, url: String, transport: String = "http", description: String = "", headersJson: String = ""): Result<ConnectorInfo> = installCustomMcpConnectorImpl(name = name, url = url, transport = transport, description = description, headersJson = headersJson)

    suspend fun toggleConnectorEnabled(connectorId: String, enabled: Boolean): Boolean = toggleConnectorEnabledImpl(connectorId = connectorId, enabled = enabled)

    suspend fun removeConnector(connectorId: String): Boolean = removeConnectorImpl(connectorId = connectorId)

    suspend fun testConnectorConnection(connectorId: String, url: String? = null): Result<String> = testConnectorConnectionImpl(connectorId = connectorId, url = url)

    suspend fun listConnectorAccounts(connectorId: String): List<ConnectorAccount> = listConnectorAccountsImpl(connectorId = connectorId)

    suspend fun addConnectorAccount(connectorId: String, label: String, email: String? = null, apiKey: String? = null, setDefault: Boolean = false): ConnectorAccount? = addConnectorAccountImpl(connectorId = connectorId, label = label, email = email, apiKey = apiKey, setDefault = setDefault)

    suspend fun updateConnectorAccount(connectorId: String, accountId: String, label: String? = null, makeDefault: Boolean = false): ConnectorAccount? = updateConnectorAccountImpl(connectorId = connectorId, accountId = accountId, label = label, makeDefault = makeDefault)

    suspend fun removeConnectorAccount(connectorId: String, accountId: String) = removeConnectorAccountImpl(connectorId = connectorId, accountId = accountId)

    suspend fun listConnectorTools(connectorId: String): List<ConnectorToolItem> = listConnectorToolsImpl(connectorId = connectorId)

    suspend fun getBotToolPermissions(agentId: String): BotToolPermissions = getBotToolPermissionsImpl(agentId = agentId)

    suspend fun putBotToolPermissions(agentId: String, permissions: BotToolPermissions): BotToolPermissions = putBotToolPermissionsImpl(agentId = agentId, permissions = permissions)

    suspend fun setBotConnectorToolPermission(agentId: String, connectorId: String, toolName: String, permission: String): Boolean = setBotConnectorToolPermissionImpl(agentId = agentId, connectorId = connectorId, toolName = toolName, permission = permission)

    suspend fun getCuaDriverStatus(): CuaDriverStatus = getCuaDriverStatusImpl()

    suspend fun toggleCuaDriver(enabled: Boolean): Boolean = toggleCuaDriverImpl(enabled = enabled)

    suspend fun updateComputerCuaEnabled(computerId: String, enabled: Boolean): Boolean = updateComputerCuaEnabledImpl(computerId = computerId, enabled = enabled)

    suspend fun emergencyStopComputer(computerId: String, reason: String = "android"): Boolean = emergencyStopComputerImpl(computerId = computerId, reason = reason)

    suspend fun captureComputerScreenshot(computerId: String): ComputerScreenshotResult = captureComputerScreenshotImpl(computerId = computerId)

    suspend fun testComputerObserve(computerId: String): Boolean = testComputerObserveImpl(computerId = computerId)

    suspend fun getPluginRuntime(agentId: String = "main"): PluginRuntimeResponse = getPluginRuntimeImpl(agentId = agentId)

    suspend fun listPluginMarketplace(query: String = "", category: String = "all"): PluginMarketplaceResponse = listPluginMarketplaceImpl(query = query, category = category)

    suspend fun installMarketplacePlugin(pluginId: String): PluginMutationResponse = installMarketplacePluginImpl(pluginId = pluginId)

    suspend fun uninstallMarketplacePlugin(pluginId: String): PluginMutationResponse = uninstallMarketplacePluginImpl(pluginId = pluginId)

    suspend fun toggleMarketplacePlugin(pluginId: String, enabled: Boolean, machineId: String? = null): PluginMutationResponse = toggleMarketplacePluginImpl(pluginId = pluginId, enabled = enabled, machineId = machineId)

    suspend fun updatePluginConfig(pluginId: String, config: JsonObject): PluginMutationResponse = updatePluginConfigImpl(pluginId = pluginId, config = config)

    suspend fun createCustomPlugin(manifest: JsonObject, enabled: Boolean = true): PluginMutationResponse = createCustomPluginImpl(manifest = manifest, enabled = enabled)

    suspend fun issuePluginUiTicket(pluginId: String): Pair<String, String>? = issuePluginUiTicketImpl(pluginId = pluginId)

    suspend fun executePluginAction(pluginId: String, actionId: String? = null, slotId: String? = null, agentId: String? = null, payload: JsonObject? = null): PluginActionResult = executePluginActionImpl(pluginId = pluginId, actionId = actionId, slotId = slotId, agentId = agentId, payload = payload)

    suspend fun listAgyMachines(): List<AgyMachineInfo> = listAgyMachinesImpl()

    suspend fun getAgyLanPorts(machineId: String? = null): List<AgyLanPortItem> = getAgyLanPortsImpl(machineId = machineId)

    suspend fun toggleAgyCaffeinate(enabled: Boolean, machineId: String? = null): Boolean = toggleAgyCaffeinateImpl(enabled = enabled, machineId = machineId)

    suspend fun listWorkbenchProxyMachines(): List<WorkbenchProxyMachineInfo> = listWorkbenchProxyMachinesImpl()

    suspend fun listWorkbenchMachines(): List<WorkbenchMachineInfo> = listWorkbenchMachinesImpl()

    suspend fun getWorkbenchSnapshot(machineId: String? = null): WorkbenchSnapshot = getWorkbenchSnapshotImpl(machineId = machineId)

    suspend fun detectWorkbenchEngines(machineId: String? = null, force: Boolean = true): List<WorkbenchEngineInfo> = detectWorkbenchEnginesImpl(machineId = machineId, force = force)

    suspend fun browseWorkbenchDirectory(path: String? = null, machineId: String? = null): WorkbenchBrowseResult = browseWorkbenchDirectoryImpl(path = path, machineId = machineId)

    suspend fun addWorkbenchProject(dirPath: String, machineId: String? = null): WorkbenchProject? = addWorkbenchProjectImpl(dirPath = dirPath, machineId = machineId)

    suspend fun removeWorkbenchProject(projectId: String, machineId: String? = null) = removeWorkbenchProjectImpl(projectId = projectId, machineId = machineId)

    suspend fun createWorkbenchThread(projectId: String, title: String? = null, engine: String = "codex", model: String? = null, effort: String? = null, permissionMode: String = "acceptEdits", useWorktree: Boolean = false, machineId: String? = null): WorkbenchThread? = createWorkbenchThreadImpl(projectId = projectId, title = title, engine = engine, model = model, effort = effort, permissionMode = permissionMode, useWorktree = useWorktree, machineId = machineId)

    suspend fun deleteWorkbenchThread(threadId: String, machineId: String? = null) = deleteWorkbenchThreadImpl(threadId = threadId, machineId = machineId)

    suspend fun sendWorkbenchTurn(threadId: String, prompt: String, engine: String, model: String? = null, effort: String? = null, permissionMode: String, machineId: String? = null) = sendWorkbenchTurnImpl(threadId = threadId, prompt = prompt, engine = engine, model = model, effort = effort, permissionMode = permissionMode, machineId = machineId)

    suspend fun interruptWorkbenchThread(threadId: String, machineId: String? = null) = interruptWorkbenchThreadImpl(threadId = threadId, machineId = machineId)

    suspend fun resolveWorkbenchApproval(approvalId: String, decision: String, machineId: String? = null): Boolean = resolveWorkbenchApprovalImpl(approvalId = approvalId, decision = decision, machineId = machineId)

    suspend fun getWorkbenchDiff(threadId: String, machineId: String? = null): List<WorkbenchDiffFile> = getWorkbenchDiffImpl(threadId = threadId, machineId = machineId)

    suspend fun discardWorkbenchFile(threadId: String, filePath: String, machineId: String? = null): List<WorkbenchDiffFile> = discardWorkbenchFileImpl(threadId = threadId, filePath = filePath, machineId = machineId)

    suspend fun commitWorkbench(threadId: String, message: String, machineId: String? = null): String = commitWorkbenchImpl(threadId = threadId, message = message, machineId = machineId)

    suspend fun runWorkbenchCommand(threadId: String, command: String, machineId: String? = null): WorkbenchItem? = runWorkbenchCommandImpl(threadId = threadId, command = command, machineId = machineId)

    fun streamWorkbenchEvents(machineId: String? = null): kotlinx.coroutines.flow.Flow<WorkbenchEvent> = streamWorkbenchEventsImpl(machineId = machineId)

    suspend fun listPluginRegistries(): List<PluginRegistryItem> = listPluginRegistriesImpl()

    suspend fun addPluginRegistry(url: String, name: String): List<PluginRegistryItem> = addPluginRegistryImpl(url = url, name = name)

    suspend fun removePluginRegistry(url: String): List<PluginRegistryItem> = removePluginRegistryImpl(url = url)

    suspend fun getUpdatesOverview(refresh: Boolean = false): AdminUpdatesOverviewResponse = getUpdatesOverviewImpl(refresh = refresh)

    suspend fun applyHostUpdate(): RemoteUpdateActionResponse = applyHostUpdateImpl()

    suspend fun applyWebUpdate(): RemoteUpdateActionResponse = applyWebUpdateImpl()

    suspend fun applyComputerUpdate(computerId: String, targetVersion: String? = null): RemoteUpdateActionResponse = applyComputerUpdateImpl(computerId = computerId, targetVersion = targetVersion)

    suspend fun getModelPresets(): List<FreeModelPreset> = getModelPresetsImpl()

    suspend fun quickConnectModelPreset(presetId: String, apiKey: String? = null, model: String? = null, baseUrl: String? = null, setAsDefault: Boolean = true): QuickConnectResponse = quickConnectModelPresetImpl(presetId = presetId, apiKey = apiKey, model = model, baseUrl = baseUrl, setAsDefault = setAsDefault)

    suspend fun setDefaultModelRoute(profileId: String, effort: String = "default"): Boolean = setDefaultModelRouteImpl(profileId = profileId, effort = effort)

    suspend fun testModelProfile(profileId: String): ModelTestResponse = testModelProfileImpl(profileId = profileId)

    suspend fun setScenarioModelRoute(scenarioKey: String, profileId: String?, effort: String = "default"): Boolean = setScenarioModelRouteImpl(scenarioKey = scenarioKey, profileId = profileId, effort = effort)

    suspend fun fetchModelCatalogModels(providerId: String): List<CatalogModelEntry> = fetchModelCatalogModelsImpl(providerId = providerId)

    suspend fun enableCustomModelProfile(providerId: String, modelId: String, displayName: String? = null, contextWindowTokens: Int = 128000): String? = enableCustomModelProfileImpl(providerId = providerId, modelId = modelId, displayName = displayName, contextWindowTokens = contextWindowTokens)

    suspend fun listWebhooks(agentId: String? = null): List<WebhookRecord> = listWebhooksImpl(agentId = agentId)

    suspend fun createWebhook(name: String, agentId: String? = null, direction: String = "both", targetUrl: String = "", events: List<String> = emptyList(), enabled: Boolean = true): WebhookCreateResponse = createWebhookImpl(name = name, agentId = agentId, direction = direction, targetUrl = targetUrl, events = events, enabled = enabled)

    suspend fun updateWebhook(id: String, name: String? = null, direction: String? = null, targetUrl: String? = null, events: List<String>? = null, enabled: Boolean? = null): WebhookUpdateResponse = updateWebhookImpl(id = id, name = name, direction = direction, targetUrl = targetUrl, events = events, enabled = enabled)

    suspend fun deleteWebhook(id: String) = deleteWebhookImpl(id = id)

    suspend fun testWebhook(id: String): WebhookTestResponse = testWebhookImpl(id = id)

    suspend fun getWebhookLogs(id: String): List<WebhookDeliveryLog> = getWebhookLogsImpl(id = id)

    suspend fun getAgentDraft(agentId: String): AgentDraftResponse = getAgentDraftImpl(agentId = agentId)

    suspend fun saveAgentDraft(agentId: String, text: String, replyTo: String? = null): AgentDraftResponse = saveAgentDraftImpl(agentId = agentId, text = text, replyTo = replyTo)

    suspend fun clearAgentDraft(agentId: String): Boolean = clearAgentDraftImpl(agentId = agentId)

    suspend fun transferVoiceCall(callId: String, fromAgentId: String, toAgentId: String, reason: String? = null, turns: List<VoiceCallTurn>? = null): VoiceTransferResponse = transferVoiceCallImpl(callId = callId, fromAgentId = fromAgentId, toAgentId = toAgentId, reason = reason, turns = turns)

    suspend fun getAutomationRunsPage(automationId: String, cursor: String? = null, limit: Int = 20): AutomationRunsPage = getAutomationRunsPageImpl(automationId = automationId, cursor = cursor, limit = limit)

    suspend fun rerunAutomation(automationId: String) = rerunAutomationImpl(automationId = automationId)

    suspend fun rerunAutomationFromCard(automationId: String) = rerunAutomationFromCardImpl(automationId = automationId)

    suspend fun getActivityInbox(status: String? = null, agentId: String? = null, limit: Int = 50): ActivityInboxResponse = getActivityInboxImpl(status = status, agentId = agentId, limit = limit)

    suspend fun markAllActivityInboxRead() = markAllActivityInboxReadImpl()

    suspend fun setActivityInboxState(itemId: String, state: String, resolution: String? = null) = setActivityInboxStateImpl(itemId = itemId, state = state, resolution = resolution)

    suspend fun createLocalAutomation(agentId: String, name: String, triggerType: String, cron: String = "", timeZone: String? = null, prompt: String, triggerDescription: String? = null, eventTrigger: JsonObject? = null, enabled: Boolean = true): AutomationItem = createLocalAutomationImpl(agentId = agentId, name = name, triggerType = triggerType, cron = cron, timeZone = timeZone, prompt = prompt, triggerDescription = triggerDescription, eventTrigger = eventTrigger, enabled = enabled)

    suspend fun updateLocalAutomation(automationId: String, name: String? = null, triggerType: String? = null, cron: String? = null, timeZone: String? = null, prompt: String? = null, triggerDescription: String? = null, eventTrigger: JsonObject? = null, enabled: Boolean? = null): AutomationItem = updateLocalAutomationImpl(automationId = automationId, name = name, triggerType = triggerType, cron = cron, timeZone = timeZone, prompt = prompt, triggerDescription = triggerDescription, eventTrigger = eventTrigger, enabled = enabled)

    suspend fun getUnifiedLibrary(agentId: String? = null, kind: String = "all", query: String = "", sort: String = "recent", limit: Int = 50, cursor: String? = null): UnifiedLibraryResponse = getUnifiedLibraryImpl(agentId = agentId, kind = kind, query = query, sort = sort, limit = limit, cursor = cursor)

    suspend fun listLibraryLinks(agentId: String? = null): List<LibraryLinkItem> = listLibraryLinksImpl(agentId = agentId)

    suspend fun createLibraryLink(agentId: String, url: String, title: String = "", description: String = ""): LibraryLinkItem = createLibraryLinkImpl(agentId = agentId, url = url, title = title, description = description)

    suspend fun deleteLibraryLink(id: String) = deleteLibraryLinkImpl(id = id)

    suspend fun listLibraryPages(agentId: String? = null): List<LibraryPageItem> = listLibraryPagesImpl(agentId = agentId)

    suspend fun createLibraryPage(agentId: String, title: String, content: String, isPublic: Boolean = false): LibraryPageItem = createLibraryPageImpl(agentId = agentId, title = title, content = content, isPublic = isPublic)

    suspend fun updateLibraryPage(pageId: String, title: String, content: String) = updateLibraryPageImpl(pageId = pageId, title = title, content = content)

    suspend fun deleteLibraryPage(pageId: String) = deleteLibraryPageImpl(pageId = pageId)

    suspend fun listCanvases(agentId: String? = null): List<CanvasItem> = listCanvasesImpl(agentId = agentId)

    suspend fun getCanvas(canvasId: String): CanvasItem? = getCanvasImpl(canvasId = canvasId)

    suspend fun setCanvasVisibility(canvasId: String, visibility: String): CanvasItem? = setCanvasVisibilityImpl(canvasId = canvasId, visibility = visibility)

    suspend fun getSkillDiff(skillId: String, fromVersion: Int? = null, toVersion: Int? = null): SkillDiffResponse = getSkillDiffImpl(skillId = skillId, fromVersion = fromVersion, toVersion = toVersion)

    suspend fun updateSkillWithVersion(skillId: String, name: String, description: String?, content: String, expectedVersion: Int?): JsonObject = updateSkillWithVersionImpl(skillId = skillId, name = name, description = description, content = content, expectedVersion = expectedVersion)

    suspend fun listSkillReviews(agentId: String? = null, status: String? = null): List<SkillReviewItem> = listSkillReviewsImpl(agentId = agentId, status = status)

    suspend fun approveSkillReview(reviewId: String): SkillReviewItem? = approveSkillReviewImpl(reviewId = reviewId)

    suspend fun rejectSkillReview(reviewId: String): SkillReviewItem? = rejectSkillReviewImpl(reviewId = reviewId)

    suspend fun listBotTemplates(): List<BotTemplateItem> = listBotTemplatesImpl()

    suspend fun exportBotTemplate(agentId: String, name: String? = null, description: String? = null, isPublic: Boolean = true): BotTemplateExportResponse = exportBotTemplateImpl(agentId = agentId, name = name, description = description, isPublic = isPublic)

    suspend fun importBotTemplate(templateId: String? = null, shareId: String? = null, templateJson: JsonObject? = null, name: String? = null): AgentSummary? = importBotTemplateImpl(templateId = templateId, shareId = shareId, templateJson = templateJson, name = name)

    suspend fun deleteBotTemplate(templateId: String) = deleteBotTemplateImpl(templateId = templateId)

    suspend fun getMainAgentId(): String? = getMainAgentIdImpl()

    suspend fun setMainAgentId(agentId: String?): String? = setMainAgentIdImpl(agentId = agentId)

    suspend fun listTrays(): List<TrayItem> = listTraysImpl()

    suspend fun dismissTray(trayId: String) = dismissTrayImpl(trayId = trayId)

    suspend fun clearTrays() = clearTraysImpl()

    suspend fun listThreads(agentId: String? = null): List<ThreadSummaryItem> = listThreadsImpl(agentId = agentId)

    suspend fun markTasksSeen(agentId: String? = null) = markTasksSeenImpl(agentId = agentId)

    suspend fun listVaultSecrets(scope: String? = null, agentId: String? = null): List<VaultSecretItem> = listVaultSecretsImpl(scope = scope, agentId = agentId)

    suspend fun createVaultSecret(name: String, value: String, scope: String = "global", agentId: String? = null, envVarName: String? = null, description: String = ""): VaultSecretItem = createVaultSecretImpl(name = name, value = value, scope = scope, agentId = agentId, envVarName = envVarName, description = description)

    suspend fun updateVaultSecret(secretId: String, name: String? = null, value: String? = null, scope: String? = null, agentId: String? = null, envVarName: String? = null, clearEnvVarName: Boolean = false, description: String? = null): VaultSecretItem = updateVaultSecretImpl(secretId = secretId, name = name, value = value, scope = scope, agentId = agentId, envVarName = envVarName, clearEnvVarName = clearEnvVarName, description = description)

    suspend fun deleteVaultSecret(secretId: String) = deleteVaultSecretImpl(secretId = secretId)

    suspend fun revealVaultSecret(secretId: String): String = revealVaultSecretImpl(secretId = secretId)

    // ---- Core HTTP helpers ----

    internal suspend inline fun <reified T> rpc(
        method: String,
        args: JsonObject,
        timeoutSeconds: Long = 30L,
        fastInteractive: Boolean = false
    ): T {
        val raw = rpcRaw(method, args, timeoutSeconds, fastInteractive)
        return json.decodeFromString(raw)
    }

    internal suspend fun rpcUnit(method: String, args: JsonObject) {
        rpcRaw(method, args)
    }

    internal suspend fun rpcRaw(
        method: String,
        args: JsonObject,
        timeoutSeconds: Long = 30L,
        fastInteractive: Boolean = false
    ): String =
        requestRaw("POST", "/api/$method", args.toString(), timeoutSeconds, fastInteractive)

    internal suspend inline fun <reified T> getJson(path: String, fastInteractive: Boolean = false): T {
        val raw = getRaw(path, fastInteractive)
        return json.decodeFromString(raw)
    }

    internal suspend fun getRaw(path: String, fastInteractive: Boolean = false): String =
        requestRaw("GET", path, null, 30L, fastInteractive)

    internal suspend inline fun <reified T> postJson(path: String, body: JsonObject, timeoutSeconds: Long = 30L): T {
        val raw = postJsonRaw(path, body, timeoutSeconds)
        return json.decodeFromString(raw)
    }

    internal suspend fun postJsonRaw(path: String, body: JsonObject, timeoutSeconds: Long = 30L): String =
        requestRaw("POST", path, body.toString(), timeoutSeconds)

    internal suspend fun patchJsonRaw(path: String, body: JsonObject, timeoutSeconds: Long = 30L): String =
        requestRaw("PATCH", path, body.toString(), timeoutSeconds)

    internal suspend inline fun <reified T> putJson(path: String, body: JsonObject): T {
        val raw = requestRaw("PUT", path, body.toString(), 30L)
        return json.decodeFromString(raw)
    }

    internal suspend fun requestRaw(
        method: String,
        path: String,
        jsonBody: String?,
        timeoutSeconds: Long,
        fastInteractive: Boolean = false
    ): String =
        withContext(Dispatchers.IO) {
            val token = tokenProvider?.invoke() ?: Storage.getToken(context) ?: throw HostHttpException(401, "Missing token")
            var base = resolveGatewayUrl(forceRefresh = false)?.trimEnd('/') ?: throw HostHttpException(0, "Not paired")
            for (attempt in 0..1) {
                val client = when {
                    fastInteractive && attempt == 0 -> fastTranscriptClient
                    fastInteractive -> fastRetryClient
                    timeoutSeconds == 30L -> okHttpClient
                    else -> okHttpClient.newBuilder().readTimeout(timeoutSeconds, TimeUnit.SECONDS).build()
                }
                val reqBuilder = Request.Builder()
                    .url("$base$path")
                    .header("Authorization", "Bearer $token")
                    .header("x-sand-slim-avatars", "1")
                    .header("x-rokbot-client", "rokbot-android-native/${BuildConfig.VERSION_NAME}")
                when (method) {
                    "GET" -> reqBuilder.get()
                    "POST" -> reqBuilder.post((jsonBody ?: "{}").toRequestBody(jsonMediaType))
                    "PUT" -> reqBuilder.put((jsonBody ?: "{}").toRequestBody(jsonMediaType))
                    "DELETE" -> reqBuilder.delete(jsonBody?.toRequestBody(jsonMediaType))
                    else -> reqBuilder.method(method, jsonBody?.toRequestBody(jsonMediaType))
                }
                val call = client.newCall(reqBuilder.build())
                if (fastInteractive) {
                    activeInteractiveCalls.add(call)
                }
                try {
                    return@withContext call.execute().use { resp ->
                        val bodyStr = resp.body?.string().orEmpty()
                        if (!resp.isSuccessful) {
                            if (resp.code == 401) {
                                invalidateGatewayCache()
                            }
                            throw HostHttpException(resp.code, parseErrorMessage(resp.code, bodyStr))
                        }
                        bodyStr
                    }
                } catch (e: IOException) {
                    if (e is HostHttpException) throw e
                    if (call.isCanceled()) throw e
                    if (attempt == 0 && (isSafeToRetryOnTransportFailure(method, path, e) || isLoopbackFailureWithDirectFallback(base, e))) {
                        base = recoverTransportAndRefreshGateway(base) ?: throw e
                        continue
                    }
                    if (isLoopbackFailureWithDirectFallback(base, e)) {
                        runCatching { dev.rokbot.nativeapp.TailcatManager.get().markFallbackActive(20_000L) }
                        invalidateGatewayCache()
                    }
                    runCatching { dev.rokbot.nativeapp.TailcatManager.get().onRequestFailure(context) }
                    throw e
                } finally {
                    if (fastInteractive) {
                        activeInteractiveCalls.remove(call)
                    }
                }
            }
            throw HostHttpException(0, "Request failed")
        }

    internal fun isLoopbackFailureWithDirectFallback(base: String, err: IOException): Boolean {
        if (gatewayUrlProvider != null || err is HostHttpException) return false
        val direct = Storage.getDirectFallbackUrl(context)
        if (direct.isBlank()) return false
        val host = runCatching { URI.create(base).host }.getOrNull().orEmpty()
        return dev.rokbot.nativeapp.GatewayEndpointRouter.isLoopbackHost(host)
    }

    fun parseErrorMessage(code: Int, rawBody: String): String {
        if (rawBody.isNotBlank()) {
            runCatching {
                val obj = json.parseToJsonElement(rawBody).jsonObject
                val errElem = obj["error"]
                when (errElem) {
                    is JsonPrimitive -> return errElem.content
                    is JsonObject -> errElem["error"]?.str?.let { return it }
                    else -> Unit
                }
                obj["message"]?.str?.let { return it }
            }
        }
        return when (code) {
            401 -> "Unauthorized (401)"
            403 -> "Permission denied (403)"
            404 -> "Not found (404)"
            413 -> "Payload too large (413)"
            429 -> "Rate limited (429)"
            else -> "Request failed ($code)"
        }
    }

    internal fun sanitizeUploadFilename(raw: String): String {
        val cleaned = raw.replace(Regex("[/\\\\\\u0000-\\u001F]"), "_").trim()
        val safe = if (cleaned.isEmpty() || cleaned == "." || cleaned == "..") "attachment.bin" else cleaned
        return safe.take(220)
    }

    internal fun encodeSegment(value: String): String =
        URLEncoder.encode(value, StandardCharsets.UTF_8.name()).replace("+", "%20")

    companion object {
        internal fun isSafeToRetryOnTransportFailure(method: String, path: String, err: Throwable): Boolean {
            if (err is HostHttpException) return false
            if (err !is IOException) return false
            if (method.equals("GET", ignoreCase = true) || method.equals("HEAD", ignoreCase = true)) return true
            if (err is java.net.ConnectException) return true
            val normalizedPath = path.substringBefore('?')
            return normalizedPath.startsWith("/api/list") ||
                normalizedPath.startsWith("/api/get") ||
                normalizedPath == "/api/openAgentWindowed" ||
                normalizedPath.startsWith("/api/search")
        }

        fun buildRefreshModelOAuthPayload(
            profileId: String? = null,
            providerId: String? = null
        ): JsonObject = buildJsonObject {
            profileId?.trim()?.takeIf { it.isNotEmpty() }?.let { put("profileId", it) }
            providerId?.trim()?.takeIf { it.isNotEmpty() }?.let { put("providerId", it) }
        }

        internal val MEMORY_XML_BLOCK_REGEX = Regex(
            "<(memory|agent_memory|bot_memory|user_memory|long_term_memory)>([\\s\\S]*?)</\\1>",
            RegexOption.IGNORE_CASE
        )

        internal val MEMORY_HEADING_REGEX = Regex(
            "^(#{1,3})\\s*(?:(?:Memory|Long[- ]term Memory|Persistent Memory|Agent Memory|Bot Memory|User Memory)\\b|记忆|长期记忆|持久记忆)[^\\n]*$",
            setOf(RegexOption.IGNORE_CASE, RegexOption.MULTILINE)
        )

        fun extractMemoryFromSystemPrompt(systemText: String): String {
            if (systemText.isBlank()) return ""
            val sections = LinkedHashSet<String>()
            for (m in MEMORY_XML_BLOCK_REGEX.findAll(systemText)) {
                val inner = m.groupValues[2].trim()
                if (inner.isNotBlank()) sections.add(inner)
            }
            if (sections.isNotEmpty()) {
                return sections.joinToString("\n\n")
            }
            for (m in MEMORY_HEADING_REGEX.findAll(systemText)) {
                val level = m.groupValues[1].length
                val start = m.range.first
                val afterHeading = (m.range.last + 1).coerceAtMost(systemText.length)
                val rest = systemText.substring(afterHeading)
                val nextHeading = Regex("^#{1,$level}\\s+", RegexOption.MULTILINE).find(rest)
                val end = if (nextHeading != null) afterHeading + nextHeading.range.first else systemText.length
                val chunk = systemText.substring(start, end).trim()
                if (chunk.isNotBlank()) sections.add(chunk)
            }
            return sections.joinToString("\n\n")
        }

        fun extractMemoryFromContextJson(rawJson: String): String {
            val root = runCatching {
                HostEventDecoder.json.parseToJsonElement(rawJson) as? JsonObject
            }.getOrNull() ?: return ""
            val items = (root["items"] as? JsonArray)
                ?: (root["context"] as? JsonObject)?.get("items") as? JsonArray
                ?: return ""
            val systemTexts = mutableListOf<String>()
            for (el in items) {
                val obj = el as? JsonObject ?: continue
                val cat = obj["category"]?.str.orEmpty()
                if (cat.isNotBlank() && !cat.equals("system", ignoreCase = true)) continue
                val content = obj["content"]?.str ?: obj["text"]?.str.orEmpty()
                if (content.isNotBlank()) systemTexts.add(content)
            }
            return extractMemoryFromSystemPrompt(systemTexts.joinToString("\n\n"))
        }

        fun decodeBotToolPermissionsResponse(
            raw: String,
            fallbackAgentId: String = ""
        ): BotToolPermissions? {
            if (raw.isBlank()) return null
            return runCatching {
                val parsed = HostEventDecoder.json.decodeFromString<BotToolPermissionsResponse>(raw)
                if (!parsed.ok) return null
                parsed.resolve(fallbackAgentId)
            }.getOrNull()
        }

        internal fun parseVoiceCallResponse(
            raw: String,
            requestedCallId: String? = null
        ): VoiceCallRecord? {
            val trimmed = raw.trim()
            if (trimmed.isEmpty() || trimmed == "null") return null
            val elem = runCatching { HostEventDecoder.json.parseToJsonElement(trimmed) }.getOrNull()
                ?: return null
            val obj = elem as? JsonObject ?: return null

            fun decodeRecord(target: JsonObject): VoiceCallRecord? {
                val direct = runCatching {
                    HostEventDecoder.json.decodeFromJsonElement<VoiceCallRecord>(target)
                }.getOrNull()
                val rawTurns = (target["turns"] as? JsonArray)?.mapIndexedNotNull { idx, te ->
                    val tObj = te as? JsonObject ?: return@mapIndexedNotNull null
                    val text = tObj["text"]?.str ?: tObj["content"]?.str ?: return@mapIndexedNotNull null
                    val atMs = tObj["atMs"]?.longVal ?: 0L
                    VoiceCallTurn(
                        id = tObj["id"]?.str ?: "${requestedCallId ?: "vc"}-t$idx",
                        speaker = tObj["speaker"]?.str ?: tObj["role"]?.str ?: "assistant",
                        text = text,
                        atMs = atMs,
                        timestampMs = tObj["timestampMs"]?.longVal ?: atMs,
                        hasCachedAudio = tObj["hasCachedAudio"]?.boolVal == true
                    )
                }.orEmpty()
                val callId = direct?.callId?.takeIf { it.isNotBlank() }
                    ?: direct?.id?.takeIf { it.isNotBlank() }
                    ?: target["callId"]?.str?.takeIf { it.isNotBlank() }
                    ?: target["id"]?.str?.takeIf { it.isNotBlank() }
                    ?: requestedCallId.orEmpty()
                val turns = if (direct != null && direct.turns.isNotEmpty()) direct.turns else rawTurns
                val startedAt = direct?.startedAtMs?.takeIf { it > 0L } ?: target["startedAtMs"]?.longVal ?: 0L
                val endedAt = direct?.endedAtMs?.takeIf { it > 0L } ?: target["endedAtMs"]?.longVal ?: 0L
                val durationMs = direct?.durationMs?.takeIf { it > 0L } ?: target["durationMs"]?.longVal
                    ?: if (startedAt > 0L && endedAt > startedAt) endedAt - startedAt else 0L
                return VoiceCallRecord(
                    callId = callId,
                    id = direct?.id?.takeIf { it.isNotBlank() } ?: target["id"]?.str.orEmpty(),
                    durationMs = durationMs,
                    startedAtMs = startedAt,
                    endedAtMs = endedAt,
                    ending = direct?.ending ?: target["ending"]?.str,
                    description = direct?.description ?: target["description"]?.str,
                    summary = direct?.summary ?: target["summary"]?.str,
                    turnCount = direct?.turnCount ?: target["turnCount"]?.longVal?.toInt(),
                    turns = turns
                )
            }

            // Native Host wrapper: { active, callId?, startedAt?, lastCall }
            if (obj.containsKey("lastCall") || (obj.containsKey("active") && !obj.containsKey("turns") && !obj.containsKey("callId"))) {
                val last = obj["lastCall"] as? JsonObject ?: return null
                val lastId = last["callId"]?.str?.takeIf { it.isNotBlank() }
                    ?: last["id"]?.str?.takeIf { it.isNotBlank() }
                if (!requestedCallId.isNullOrBlank() && !lastId.isNullOrBlank() && lastId != requestedCallId) {
                    return null
                }
                return decodeRecord(last)
            }

            // Optional { call: { ... } } wrapper
            val nestedCall = obj["call"] as? JsonObject
            if (nestedCall != null && obj["turns"] !is JsonArray) {
                return decodeRecord(nestedCall)
            }

            // Legacy Host direct object: { callId, startedAtMs, endedAtMs, durationMs, ending, turns }
            return decodeRecord(obj)
        }
    }
}
