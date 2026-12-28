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

internal const val FOREGROUND_OFFLINE_GRACE_MS = 8_000L
internal const val LONG_BACKGROUND_THRESHOLD_MS = 30_000L
internal const val SOCKET_STALE_BACKGROUND_THRESHOLD_MS = 5_000L

internal fun isLongBackgroundResume(backgroundedAtMs: Long, nowMs: Long): Boolean =
    backgroundedAtMs > 0L && (nowMs - backgroundedAtMs) >= LONG_BACKGROUND_THRESHOLD_MS

internal fun isStaleSocketResume(backgroundedAtMs: Long, nowMs: Long): Boolean =
    backgroundedAtMs > 0L && (nowMs - backgroundedAtMs) >= SOCKET_STALE_BACKGROUND_THRESHOLD_MS

internal fun computeOptimisticLocalStatus(
    isOffline: Boolean,
    streamState: StreamConnectionState
): String = if (isOffline || streamState == StreamConnectionState.DISCONNECTED) "queued" else "sending"

internal fun computeEffectiveOfflineState(
    streamState: StreamConnectionState,
    nowMs: Long,
    lastForegroundResumeAtMs: Long,
    graceMs: Long = FOREGROUND_OFFLINE_GRACE_MS
): Boolean {
    return when (streamState) {
        StreamConnectionState.CONNECTED,
        StreamConnectionState.CONNECTING,
        StreamConnectionState.PAUSED_BACKGROUND -> false
        StreamConnectionState.RECONNECTING,
        StreamConnectionState.DISCONNECTED -> {
            val elapsedSinceResume = nowMs - lastForegroundResumeAtMs
            !(lastForegroundResumeAtMs > 0L && elapsedSinceResume in 0L until graceMs)
        }
    }
}

internal fun classifyOutboxItemLane(item: OutboxItemEntity): OutboxLane {
    val pending = runCatching {
        HostEventDecoder.json.decodeFromString<List<PendingUploadItem>>(item.pendingUploadsJson)
    }.getOrDefault(emptyList())
    return if (pending.any { it.committedPath.isNullOrBlank() && it.localUri.isNotBlank() }) {
        OutboxLane.UPLOAD
    } else {
        OutboxLane.TEXT
    }
}

enum class OutboxLane {
    TEXT,
    UPLOAD
}

@Immutable
internal data class PeekPreviewBubble(
    val id: String,
    val isUser: Boolean,
    val text: String
)

internal fun extractPeekPreviewBubbles(
    entries: List<TranscriptEntry>,
    maxMessages: Int = 4
): List<PeekPreviewBubble> {
    if (entries.isEmpty() || maxMessages <= 0) return emptyList()
    val bubbles = ArrayList<PeekPreviewBubble>(entries.size)
    entries.forEachIndexed { idx, entry ->
        if (entry.branched == true) return@forEachIndexed
        val kind = entry.kind.lowercase()
        if (kind != "message" && kind != "send-message" && kind != "agent-message") return@forEachIndexed
        val ch = (entry.channel ?: entry.message?.get("channel")?.str).orEmpty().lowercase()
        if (ch == "voice" || ch.startsWith("voice:")) return@forEachIndexed
        val role = (entry.role ?: entry.message?.get("role")?.str).orEmpty().lowercase()
        if (role == "system") return@forEachIndexed
        val isUser = role == "user"
        val rawText = entry.content
            ?: entry.text
            ?: entry.message?.get("text")?.str
            ?: entry.message?.get("content")?.str
            ?: ""
        val clean = TranscriptNormalizer.stripMarkdownForPreview(rawText).trim()
        if (clean.isEmpty()) return@forEachIndexed
        bubbles.add(
            PeekPreviewBubble(
                id = entry.id.ifBlank { "peek-$idx" },
                isUser = isUser,
                text = clean
            )
        )
    }
    return bubbles.takeLast(maxMessages)
}

data class OutboxLanesState(
    val textQueuedCount: Int = 0,
    val uploadQueuedCount: Int = 0,
    val textLaneBusy: Boolean = false,
    val uploadLaneBusy: Boolean = false
)

@Immutable
data class ReconnectFeedback(
    val connected: Boolean,
    val detail: String? = null
)

internal fun humanizeReconnectFailure(
    err: Throwable?,
    tailcatEnabled: Boolean,
    tailcatReachable: Boolean?,
    isZh: Boolean
): String {
    if (err is HostHttpException) {
        if (err.isUnauthorized) {
            return if (isZh) "登录凭证已失效，请重新登录" else "Session expired, please sign in again"
        }
        return if (isZh) "服务器返回 HTTP ${err.statusCode}" else "Host returned HTTP ${err.statusCode}"
    }
    if (tailcatEnabled && tailcatReachable == false) {
        return if (isZh) {
            "Tailcat 隧道连接超时（请检查中继或切换公网地址）"
        } else {
            "Tailcat tunnel timed out (check relay or switch to direct URL)"
        }
    }
    return when (err) {
        is UnknownHostException -> if (isZh) "域名解析失败" else "DNS lookup failed"
        is SocketTimeoutException -> if (isZh) "连接超时" else "Connection timed out"
        is ConnectException -> if (isZh) "服务器拒绝连接" else "Connection refused"
        is SSLException -> if (isZh) "TLS/证书校验失败" else "TLS handshake failed"
        else -> {
            val raw = err?.message?.trim().orEmpty()
            if (raw.isNotEmpty()) {
                val lower = raw.lowercase()
                when {
                    lower.contains("timeout") || lower.contains("timed out") ->
                        if (isZh) "连接超时" else "Connection timed out"
                    lower.contains("unable to resolve host") || lower.contains("unknownhost") ->
                        if (isZh) "域名解析失败" else "DNS lookup failed"
                    lower.contains("failed to connect") || lower.contains("connection refused") ->
                        if (isZh) "无法建立连接" else "Connection refused"
                    else -> raw.take(120)
                }
            } else {
                if (isZh) "无法连接到服务器" else "Unable to reach Host"
            }
        }
    }
}

@Immutable
data class HomeUiState(
    val isPaired: Boolean = false,
    val isLoading: Boolean = false,
    val isOffline: Boolean = false,
    val isStaleSnapshot: Boolean = false,
    val isManualReconnecting: Boolean = false,
    val reconnectErrorMessage: String? = null,
    val needsModel: Boolean = false,
    val agents: List<AgentSummary> = emptyList(),
    val hostSettings: HostSettings = HostSettings(),
    val profile: ProfileResponse = ProfileResponse(),
    val outboxCountByAgent: Map<String, Int> = emptyMap(),
    val sectionCollapsed: Map<String, Boolean> = emptyMap(),
    val notifications: List<NotificationItem> = emptyList(),
    val unreadNotificationCount: Int = 0,
    val diskPressure: BoxDiskPressure? = null,
    val connectionState: StreamConnectionState = StreamConnectionState.DISCONNECTED,
    val routeLabel: String? = null,
    val appearance: String = "auto",
    val language: String = "auto",
    val selectedSoundResName: String = "ping_1_open_blip",
    val playNotificationSound: Boolean = true,
    val hapticsEnabled: Boolean = true,
    val botColorInChat: Boolean = false,
    val streamingReplies: Boolean = false,
    val avatarStyle: String = BotAvatarStyle.defaultStyle.id,
    val listArrangement: String = "official",
    val unreadFilter: String = "all", // "all" | "unread" | "attention"
    val suggestionSettings: SuggestionSettings = SuggestionSettings(),
    val savedAccounts: List<SavedAccountRecord> = emptyList(),
    val pluginRuntime: PluginRuntimeResponse? = null,
    val onboardingCompleted: Boolean = true,
    val mainAgentId: String? = null,
    val trays: List<TrayItem> = emptyList(),
    val modelSummary: ModelSummaryResponse? = null,
    val activityInbox: List<ActivityInboxItem> = emptyList(),
    val unreadActivityCount: Int = 0,
    val voiceCallNudges: Map<String, VoiceCallNudgeEvent> = emptyMap()
)

@Immutable
data class ChatSessionState(
    val agentId: String = "",
    val entries: List<TranscriptEntry> = emptyList(),
    val normalizedItems: List<NormalizedChatItem> = emptyList(),
    val nextBeforeSeq: Long? = null,
    val threadCounts: Map<String, Int> = emptyMap(),
    val isLoadingInitial: Boolean = false,
    val hasLoadedServerWindow: Boolean = false,
    val isLoadingOlder: Boolean = false,
    val initialLastViewedAt: Long = 0L,
    val windowReachesBoundary: Boolean = false,
    val unreadAnchorEntryId: String? = null,
    val suggestions: SuggestionsResponse? = null,
    val isSuggestionsLoading: Boolean = false,
    val suggestionsDismissed: Boolean = false,
    val inlineCompletion: String = "",
    val isTranscribing: Boolean = false
)


internal fun reconcileHostSettingsNotifications(
    settings: HostSettings,
    localOverride: Boolean?
): HostSettings = if (localOverride != null && settings.notifications.isEnabled != localOverride) {
    settings.copy(notifications = NotificationsSettings(isEnabled = localOverride))
} else {
    settings
}

internal fun mergeRefreshedTranscriptWindow(
    existingEntries: List<TranscriptEntry>,
    freshWindowEntries: List<TranscriptEntry>,
    existingNextBeforeSeq: Long?,
    freshNextBeforeSeq: Long?
): Pair<List<TranscriptEntry>, Long?> {
    val existingServer = existingEntries.filterNot { it.id.startsWith("local-") }
    if (freshWindowEntries.isEmpty() || existingServer.isEmpty()) {
        return freshWindowEntries to freshNextBeforeSeq
    }
    val freshIds = freshWindowEntries.map { it.id }.toHashSet()
    val freshFirstSeq = freshWindowEntries.first().seq
    val existingLastSeq = existingServer.last().seq
    val overlaps = existingServer.any { it.id in freshIds } ||
        (freshFirstSeq > 0L && existingLastSeq >= freshFirstSeq)
    if (!overlaps) {
        return freshWindowEntries to freshNextBeforeSeq
    }
    val olderPrefix = existingServer.filter {
        it.id !in freshIds && (freshFirstSeq <= 0L || it.seq < freshFirstSeq)
    }
    return if (olderPrefix.isNotEmpty()) {
        (olderPrefix + freshWindowEntries) to existingNextBeforeSeq
    } else {
        freshWindowEntries to freshNextBeforeSeq
    }
}

internal fun upsertCachedTranscriptEntry(
    existing: List<TranscriptEntry>,
    entry: TranscriptEntry,
    maxEntries: Int = 80
): List<TranscriptEntry> {
    if (entry.id.startsWith("local-")) return existing
    val cleaned = existing.filterNot { it.id.startsWith("local-") }.toMutableList()
    val idx = cleaned.indexOfFirst { it.id == entry.id }
    if (idx >= 0) {
        cleaned[idx] = entry
    } else {
        cleaned.add(entry)
    }
    cleaned.sortWith(compareBy<TranscriptEntry> { if (it.seq > 0L) it.seq else Long.MAX_VALUE }.thenBy { it.effectiveTimestampMs })
    return if (cleaned.size > maxEntries) cleaned.takeLast(maxEntries) else cleaned
}

internal fun removeCachedTranscriptEntries(
    existing: List<TranscriptEntry>,
    ids: Collection<String>
): List<TranscriptEntry> {
    if (ids.isEmpty()) return existing
    val dropSet = ids.toHashSet()
    return existing.filterNot { it.id in dropSet }
}

internal fun shouldFallbackTranscriptRpc(
    err: Throwable?,
    window: TranscriptWindowResponse?,
    expectsHistory: Boolean,
    isUnsupported: Boolean
): Boolean {
    if (isUnsupported) return true
    if (window != null && window.entries.isEmpty() && expectsHistory) return true
    if (err != null) return false
    return false
}

internal fun isActiveChatTranscriptStale(
    agent: AgentSummary,
    currentEntries: List<TranscriptEntry>
): Boolean {
    val serverEntries = currentEntries.filterNot { it.id.startsWith("local-") }
    val loadedIds = serverEntries.map { it.id }.toHashSet()
    val newestId = agent.newestEntryId?.takeIf { it.isNotBlank() }
    if (newestId != null && newestId !in loadedIds) return true
    val lastMsgId = agent.lastMessageId?.takeIf { it.isNotBlank() }
    if (lastMsgId != null && lastMsgId !in loadedIds) return true
    val lastMsgAt = agent.lastMessageAt ?: 0L
    if (lastMsgAt > 0L) {
        val newestLoadedTs = serverEntries.maxOfOrNull { it.effectiveTimestampMs } ?: 0L
        if (serverEntries.isEmpty() || lastMsgAt > newestLoadedTs + 1000L) {
            return true
        }
    }
    return false
}

internal class StreamFlushPacer(
    private val minIntervalMs: Long = 50L,
    private val maxIntervalMs: Long = 500L,
    private val maxDutyCycle: Double = 0.5,
    private val relaxWeight: Double = 0.25
) {
    var currentIntervalMs: Long = minIntervalMs
        private set

    fun recordFlushDuration(flushDurationMs: Long): Long {
        val safeDur = flushDurationMs.coerceAtLeast(0L)
        val targetFromDuty = (safeDur.toDouble() / maxDutyCycle).toLong().coerceIn(minIntervalMs, maxIntervalMs)
        val blended = if (targetFromDuty >= currentIntervalMs) {
            targetFromDuty
        } else {
            (currentIntervalMs + (targetFromDuty - currentIntervalMs) * relaxWeight).toLong()
        }
        currentIntervalMs = blended.coerceIn(minIntervalMs, maxIntervalMs)
        return currentIntervalMs
    }

    fun reset() {
        currentIntervalMs = minIntervalMs
    }
}

internal fun mergeSectionCollapsed(
    current: Map<String, Boolean>,
    fromDb: Map<String, Boolean>
): Map<String, Boolean> = current + fromDb

internal fun lookupSectionCollapsed(
    collapsed: Map<String, Boolean>,
    key: String
): Boolean = collapsed[key.lowercase()] == true || collapsed[key] == true

internal fun parseNotificationTimestampMs(createdAt: String): Long? {
    val clean = createdAt.trim()
    if (clean.isEmpty()) return null
    clean.toLongOrNull()?.let { raw ->
        return if (raw in 1L..9_999_999_999L) raw * 1000L else raw
    }
    return runCatching { Instant.parse(clean).toEpochMilli() }.getOrNull()
}

internal fun shouldCountUnreadNotification(
    notif: NotificationItem,
    existingIds: Set<String>,
    lastReadAtMs: Long
): Boolean {
    if (notif.id.isNotBlank() && notif.id in existingIds) return false
    if (lastReadAtMs > 0L) {
        val tsMs = parseNotificationTimestampMs(notif.createdAt)
        if (tsMs != null && tsMs <= lastReadAtMs) return false
    }
    return true
}

internal fun sanitizeAgentReadState(
    ag: AgentSummary,
    activeId: String?,
    explicitUnread: Set<String>,
    watermarks: Map<String, Long>,
    nowMs: Long = System.currentTimeMillis()
): AgentSummary {
    if (ag.id in explicitUnread) return ag
    if (ag.id == activeId) {
        return ag.copy(
            hasUnread = false,
            unreadCount = 0,
            lastViewedAt = maxOf(ag.lastViewedAt, ag.lastMessageAt ?: 0L, nowMs)
        )
    }
    val wm = watermarks[ag.id]
    val msgAt = ag.lastMessageAt ?: 0L
    if (wm != null && msgAt <= wm) {
        return ag.copy(
            hasUnread = false,
            unreadCount = 0,
            lastViewedAt = maxOf(ag.lastViewedAt, wm)
        )
    }
    return ag
}

internal val UNREAD_OFF_CHAT_CHANNEL_PREFIXES = listOf("voice:", "meeting:", "meeting-request:")

internal fun isUnreadOffChatChannel(channel: String?): Boolean {
    if (channel.isNullOrBlank()) return false
    return channel == "voice" || UNREAD_OFF_CHAT_CHANNEL_PREFIXES.any { channel.startsWith(it) }
}

internal fun isUnreadTriggeringTranscriptEntry(entry: TranscriptEntry): Boolean {
    if (entry.id.startsWith("local-")) return false
    if (entry.branched == true) return false
    if (entry.kind == "user-attachment") return false
    return when (entry.kind) {
        "message" -> {
            if (entry.role == "user" || entry.role == "system") return false
            if (entry.toAgent != null) return false
            if (entry.fromAgent != null && entry.fromAgent !is JsonNull) return false
            !isUnreadOffChatChannel(entry.channel)
        }
        "send-message" -> {
            val msgType = runCatching { entry.message?.get("type")?.jsonPrimitive?.contentOrNull }.getOrNull()
            val msgChannel = runCatching { entry.message?.get("channel")?.jsonPrimitive?.contentOrNull }.getOrNull()
                ?: entry.channel
            if (msgType != "voice-call-receipt" && isUnreadOffChatChannel(msgChannel)) return false
            true
        }
        "agent-message", "voice-call-receipt", "approval", "form", "render-card" -> true
        else -> false
    }
}

internal fun shouldMarkBackgroundTranscriptEntryUnread(
    entry: TranscriptEntry,
    existingTailIds: Set<String>,
    agent: AgentSummary?,
    readWatermarkMs: Long
): Boolean {
    if (!isUnreadTriggeringTranscriptEntry(entry)) return false
    if (agent?.isRunning == true || agent?.isComposingMessage == true) return false
    if (entry.id.isNotBlank() && entry.id in existingTailIds) return false
    if (agent != null && entry.id.isNotBlank() && entry.id == agent.lastMessageId) return false
    val effectiveWatermark = maxOf(readWatermarkMs, agent?.lastViewedAt ?: 0L)
    if (effectiveWatermark > 0L && entry.effectiveTimestampMs > 0L && entry.effectiveTimestampMs <= effectiveWatermark) {
        return false
    }
    return true
}
