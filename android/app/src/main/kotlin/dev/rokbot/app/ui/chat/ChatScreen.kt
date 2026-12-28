package dev.rokbot.app.ui.chat

import android.content.Context
import android.graphics.BitmapFactory
import android.media.ExifInterface
import android.media.MediaMetadataRetriever
import android.media.MediaPlayer
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import android.webkit.MimeTypeMap
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.keyframes
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.layout.LazyLayoutCacheWindow
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.rounded.Reply
import androidx.compose.material.icons.automirrored.rounded.VolumeUp
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.SubcomposeLayout
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.zIndex
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.LocalViewConfiguration
import androidx.compose.ui.text.PlatformTextStyle
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import dev.rokbot.app.BuildConfig
import dev.rokbot.app.NativeActivityLauncher
import dev.rokbot.app.data.local.DraftAttachment
import dev.rokbot.app.data.model.ActiveProgress
import dev.rokbot.app.data.model.AgentSummary
import dev.rokbot.app.data.model.AttachmentRef
import dev.rokbot.app.data.model.SearchConversationHit
import dev.rokbot.app.data.model.SessionProjection
import dev.rokbot.app.data.model.SessionProjectionBackgroundJob
import dev.rokbot.app.data.model.SessionProjectionSubagent
import dev.rokbot.app.data.model.TranscriptEntry
import dev.rokbot.app.data.model.VoiceCallNudgeEvent
import dev.rokbot.app.data.remote.HostEventDecoder
import dev.rokbot.app.data.repo.ChatRepository
import dev.rokbot.app.data.repo.NormalizedChatItem
import dev.rokbot.app.data.repo.TranscriptNormalizer
import dev.rokbot.app.ui.components.*
import dev.rokbot.app.ui.plugins.PluginActionResultSheet
import dev.rokbot.app.ui.plugins.PluginSlotHost
import dev.rokbot.app.ui.theme.AvatarHelpers
import dev.rokbot.app.ui.theme.LocalIsChinese
import dev.rokbot.app.ui.theme.LocalReducedMotion
import dev.rokbot.app.ui.theme.RokBotPalette
import dev.rokbot.app.ui.theme.RokBotSandTokens
import dev.rokbot.app.ui.theme.TimeFormatter
import dev.rokbot.app.ui.theme.tr
import dev.rokbot.design.tokens.RokBotMotion
import dev.rokbot.design.tokens.RokBotRadius
import dev.rokbot.design.tokens.RokBotSize
import dev.rokbot.design.tokens.glassStroke
import dev.rokbot.design.tokens.glassSurface
import dev.rokbot.nativeapp.AppContextHolder
import dev.rokbot.nativeapp.HostApiClient
import dev.rokbot.nativeapp.Localize
import dev.rokbot.nativeapp.Storage
import dev.rokbot.nativeapp.TaskProgressModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.UUID
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.roundToInt
import kotlin.math.sin

internal const val STALE_OPEN_TASK_MS = 24L * 60L * 60L * 1000L
internal const val STALE_IN_PROGRESS_TASK_MS = 6L * 60L * 60L * 1000L
internal const val RECENT_SENT_TTL_MS = 10L * 60L * 1000L
internal const val MESSAGE_GROUP_WINDOW_MS = 5L * 60L * 1000L
internal const val MESSAGE_ACTIONS_LONG_PRESS_MS = 460L
internal const val MESSAGE_PRESS_HIGHLIGHT_DELAY_MS = 180L
internal const val LIVING_ACTIVITY_OPTIMISTIC_GRACE_MS = 220L


@Composable
fun ChatScreen(
    agentId: String,
    repository: ChatRepository,
    gatewayUrl: String?,
    onBack: () -> Unit,
    onOpenBotDetail: (String) -> Unit,
    onOpenBotChat: (String) -> Unit = onOpenBotDetail,
    onOpenSkillDetail: (agentId: String, skillId: String) -> Unit = { _, _ -> },
    onOpenAgentExchange: ((agentId: String, peerAgentId: String, peerName: String) -> Unit)? = null,
    initialJumpEntryId: String? = null,
    initialJumpToken: String? = null,
    onConsumeJump: (String) -> Unit = {},
    initialOpenSearch: Boolean = false,
    onOpenDiagnostics: () -> Unit = {}
) {
    val homeState by repository.homeState.collectAsState()
    val chatState by repository.chatState.collectAsState()
    val colors = RokBotPalette
    val isZh = LocalIsChinese.current
    val isBackSwipePreview = LocalIsBackSwipePreview.current
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val scope = rememberCoroutineScope()
    val density = LocalDensity.current
    val focusRequester = remember { FocusRequester() }
    val focusManager = LocalFocusManager.current
    val keyboardController = LocalSoftwareKeyboardController.current
    val hostView = LocalView.current
    val dismissKeyboardAndBack: () -> Unit = {
        runCatching { focusManager.clearFocus(force = true) }
        keyboardController?.hide()
        onBack()
    }

    LaunchedEffect(repository, isBackSwipePreview) {
        if (isBackSwipePreview) return@LaunchedEffect
        repository.reconnectFeedbackEvents.collect { fb ->
            if (!fb.connected) {
                RokBotHaptics.reject(hostView)
                val detail = fb.detail?.takeIf { it.isNotBlank() }
                val msg = if (detail != null) {
                    trZh(isZh, "未连接到服务器：$detail", "Could not connect: $detail")
                } else {
                    trZh(isZh, "仍未连接到服务器", "Still unable to connect to server")
                }
                Toast.makeText(context, msg, Toast.LENGTH_LONG).show()
            } else {
                RokBotHaptics.confirm(hostView)
                Toast.makeText(context, trZh(isZh, "已重新连接到服务器", "Reconnected to server"), Toast.LENGTH_SHORT).show()
            }
        }
    }

    remember(agentId, isBackSwipePreview) {
        if (!isBackSwipePreview) {
            repository.primeChatFromMemoryCache(agentId)
        }
        Unit
    }

    fun focusComposerIme() {
        runCatching { focusRequester.requestFocus() }
        keyboardController?.show()
    }

    val agent = remember(homeState.agents, agentId) {
        homeState.agents.find { it.id == agentId } ?: AgentSummary(id = agentId, name = agentId)
    }
    val otherUnreadCount = remember(homeState.agents, agentId) {
        TranscriptNormalizer.countOtherUnreadAgents(homeState.agents, agentId)
    }
    val timeZone = homeState.hostSettings.userTimeZone.takeIf { homeState.hostSettings.userTimeZoneOverride }
    val isRunning = agent.isRunning || agent.isComposingMessage
    var taskCapsuleEnabled by remember(context) {
        mutableStateOf(runCatching { Storage.isTaskCapsuleEnabled(context) }.getOrDefault(false))
    }
    DisposableEffect(context, lifecycleOwner) {
        val mainHandler = android.os.Handler(android.os.Looper.getMainLooper())
        val refreshPref = Runnable {
            val latest = runCatching { Storage.isTaskCapsuleEnabled(context) }.getOrDefault(false)
            if (android.os.Looper.myLooper() == android.os.Looper.getMainLooper()) {
                taskCapsuleEnabled = latest
            } else {
                mainHandler.post { taskCapsuleEnabled = latest }
            }
        }
        Storage.addTaskCapsuleListener(refreshPref)
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                refreshPref.run()
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        refreshPref.run()
        onDispose {
            Storage.removeTaskCapsuleListener(refreshPref)
            lifecycleOwner.lifecycle.removeObserver(observer)
        }
    }

    // Composer, Edit Mode & Draft state
    var textValue by remember(agentId) { mutableStateOf(TextFieldValue("")) }
    var quoteState by remember(agentId) { mutableStateOf<QuoteState?>(null) }
    var editingState by remember(agentId) { mutableStateOf<EditingMessageState?>(null) }
    val composerAttachments = remember(agentId) { mutableStateListOf<ComposerAttachmentItem>() }
    val uploadJobs = remember(agentId) { mutableMapOf<String, Job>() }

    // Inline completion state + 64-entry LRU cache + prefix-slicing state
    var inlineCompletion by remember(agentId) { mutableStateOf("") }
    var activeCompletionFull by remember(agentId) { mutableStateOf<String?>(null) }
    var acceptedCompletionFull by remember(agentId) { mutableStateOf<String?>(null) }
    var dismissedCompletionDraft by remember(agentId) { mutableStateOf<String?>(null) }
    val completionLru = remember(agentId) {
        object : LinkedHashMap<String, String>(64, 0.75f, true) {
            override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, String>?): Boolean = size > 64
        }
    }
    var completionJob by remember { mutableStateOf<Job?>(null) }
    var draftSaveJob by remember { mutableStateOf<Job?>(null) }

    // Recent sent texts (10-minute dedupe window for Smart Replies & Inline Completion)
    val recentSentMap = remember(agentId) { mutableStateMapOf<String, Long>() }
    val recentSentTexts = remember(recentSentMap.size, chatState.entries.size) {
        val now = System.currentTimeMillis()
        recentSentMap.entries.removeAll { now - it.value > RECENT_SENT_TTL_MS }
        recentSentMap.keys.toSet()
    }

    // UI overlays & dialogs
    var showStartFreshConfirm by remember { mutableStateOf(false) }
    var showFindBar by remember(agentId, initialOpenSearch) { mutableStateOf(initialOpenSearch) }
    var findQuery by remember(agentId) { mutableStateOf("") }
    var findRemoteHits by remember(agentId) { mutableStateOf<List<SearchConversationHit>>(emptyList()) }
    var findIsSearchingOlder by remember(agentId) { mutableStateOf(false) }
    var findCurrentIdx by remember(agentId) { mutableIntStateOf(0) }
    var findJob by remember { mutableStateOf<Job?>(null) }

    var longPressTarget by remember { mutableStateOf<LongPressTarget?>(null) }
    val liftBridge = remember { LiftGestureBridge() }
    val composerFloatingOverlayState = remember(agentId) { ComposerFloatingOverlayState() }
    var highlightEntryId by remember { mutableStateOf<String?>(null) }
    var openChatFinished by remember(agentId) { mutableStateOf(false) }
    var ttsState by remember { mutableStateOf<String?>(null) }
    var ttsProgress by remember { mutableFloatStateOf(0f) }
    var ttsJob by remember { mutableStateOf<Job?>(null) }
    var ttsPlayer by remember { mutableStateOf<MediaPlayer?>(null) }
    val currentUserId = remember(homeState.isPaired) { repository.currentUserId() }

    // Multi-select & single-message delete sheet (decoupled so single delete NEVER forces multi-select!)
    var isMultiSelect by remember { mutableStateOf(false) }
    val selectedIds = remember { mutableStateListOf<String>() }
    var pendingDeleteIds by remember { mutableStateOf<List<String>>(emptyList()) }
    var pendingDeletePreview by remember { mutableStateOf<String?>(null) }
    var pendingDeleteWasMultiSelect by remember { mutableStateOf(false) }
    var deleteInFlight by remember { mutableStateOf(false) }
    var deleteError by remember { mutableStateOf<String?>(null) }

    // Substring selection dialog & long-message full screen viewer & Voice Call transcript sheet & group member sheet
    var selectTextContent by remember { mutableStateOf<String?>(null) }
    var fullScreenMessageContent by remember { mutableStateOf<String?>(null) }
    var activeVoiceReceipt by remember { mutableStateOf<NormalizedChatItem.VoiceCallReceipt?>(null) }
    var activeVoiceMemoTarget by remember { mutableStateOf<VoiceMemoTranscriptTarget?>(null) }
    var activeGroupMemberTarget by remember { mutableStateOf<Pair<AgentSummary?, String>?>(null) }
    var activeAgentExchangeTarget by remember { mutableStateOf<Triple<String, AgentSummary?, String>?>(null) }

    var lightboxTarget by remember { mutableStateOf<Pair<List<MediaLightboxItem>, Int>?>(null) }
    var forwardingImageItem by remember { mutableStateOf<MediaLightboxItem?>(null) }
    var forwardingTextPrompt by remember { mutableStateOf<String?>(null) }
    val voiceCallController = LocalVoiceCallController.current
    var localShowVoiceCall by remember { mutableStateOf(false) }
    var voiceTurnSender by remember(agentId) { mutableStateOf<((String) -> Boolean)?>(null) }
    val isVoiceCallActiveHere = voiceCallController?.isCallActiveFor(agentId) == true || localShowVoiceCall
    val isVoiceSheetOpenHere = (voiceCallController?.isCallActiveFor(agentId) == true && voiceCallController.isSheetVisible) || localShowVoiceCall
    val openVoiceCall: () -> Unit = {
        if (voiceCallController != null) {
            voiceCallController.startOrExpandCall(agent, homeState.agents, gatewayUrl)
        } else {
            localShowVoiceCall = true
        }
    }
    var showTaskProgressPopover by remember(agentId) { mutableStateOf(false) }
    var showActivityPopover by remember(agentId) { mutableStateOf(false) }
    var sessionProjection by remember(agentId) { mutableStateOf<SessionProjection?>(null) }
    var activityActionBusy by remember(agentId) { mutableStateOf<String?>(null) }
    var taskProgressSnapshot by remember(agentId) { mutableStateOf<TaskProgressModel.AgentProgressSnapshot?>(null) }
    var loadingTaskProgress by remember { mutableStateOf(false) }
    var activePluginSlashSheet by remember { mutableStateOf<Triple<String, String, kotlinx.serialization.json.JsonObject>?>(null) }

    // Latest draft snapshot helper (used in non-cancellable DisposableEffect & ON_STOP flushes)
    fun currentDraftAttachments(): List<DraftAttachment> = composerAttachments.map {
        DraftAttachment(
            localUri = it.localUri,
            name = it.name,
            size = it.size,
            mimeType = it.mimeType,
            committedPath = it.committedPath,
            uploadId = it.id,
            durationMs = it.durationMs,
            width = it.width,
            height = it.height
        )
    }

    fun flushDraftNowAsync() {
        draftSaveJob?.cancel()
        repository.saveDraftAsync(
            agentId = agentId,
            text = textValue.text,
            quoteEntryId = quoteState?.entryId,
            quoteExcerpt = quoteState?.excerpt,
            attachments = currentDraftAttachments()
        )
    }

    fun triggerDraftSave() {
        draftSaveJob?.cancel()
        draftSaveJob = scope.launch {
            delay(300L)
            repository.saveDraft(
                agentId = agentId,
                text = textValue.text,
                quoteEntryId = quoteState?.entryId,
                quoteExcerpt = quoteState?.excerpt,
                attachments = currentDraftAttachments()
            )
        }
    }

    fun insertTextIntoComposer(snippet: String) {
        val cur = textValue.text
        val next = if (cur.isBlank()) snippet else "$cur\n$snippet"
        textValue = TextFieldValue(next, TextRange(next.length))
        triggerDraftSave()
        focusComposerIme()
    }

    LaunchedEffect(taskCapsuleEnabled) {
        if (!taskCapsuleEnabled) {
            showTaskProgressPopover = false
        }
    }

    // Load top task progress snapshot when capsule is enabled and active or popover opens
    LaunchedEffect(taskCapsuleEnabled, showTaskProgressPopover, agentId, isRunning, agent.activeProgress) {
        if (!taskCapsuleEnabled || (agent.activeProgress == null && !isRunning && !showTaskProgressPopover)) {
            taskProgressSnapshot = null
            loadingTaskProgress = false
            return@LaunchedEffect
        }
        if (showTaskProgressPopover && taskProgressSnapshot == null) loadingTaskProgress = true
        val snap = withContext(Dispatchers.IO) {
            runCatching {
                val json = HostApiClient.getAgentTaskProgress(context, agentId)
                TaskProgressModel.parseSnapshot(json)
            }.getOrNull()
        }
        if (snap != null) taskProgressSnapshot = snap
        loadingTaskProgress = false
    }

    // Desktop-parity SessionProjection polling for both top capsule popover and bottom-left activity popover (3s interval, ZERO loading flicker)
    val shouldPollProjection = showActivityPopover || (taskCapsuleEnabled && showTaskProgressPopover)
    LaunchedEffect(shouldPollProjection, agentId, isRunning, agent.activeProgress != null) {
        if (!shouldPollProjection) return@LaunchedEffect
        while (isActive) {
            val proj = repository.api.getSessionProjection(agentId)
            if (proj != null) sessionProjection = proj
            val bgCount = countActiveBackgroundWorkers(agent.activeProgress)
            if (!isRunning && bgCount == 0 && proj?.status?.isRunning != true) break
            delay(3000L)
        }
    }

    // Unified dual-direction swipe controller + explicit non-snapshot scroll pinning ref
    val swipeController = remember { TranscriptSwipeController() }
    val rowPointerActiveRef = remember { AtomicBoolean(false) }
    var optimisticPendingSinceMs by remember(agentId) { mutableLongStateOf(0L) }
    var optimisticAwaitingReply by remember(agentId) { mutableStateOf(false) }
    var optimisticBaselineCount by remember(agentId) { mutableIntStateOf(0) }
    val effectiveIsRunning = isRunning || optimisticAwaitingReply
    val peekThresholdPx = with(density) { 68.dp.toPx() }
    val maxPeekPx = with(density) { 88.dp.toPx() }
    val edgeExclusionPx = with(density) { PaneEdgeSwipe.toPx() }
    var stagedPreviewRef by remember { mutableStateOf<AttachmentRef?>(null) }
    var markupTargetItem by remember { mutableStateOf<ComposerAttachmentItem?>(null) }
    val expectsUnreadAnchorOnEntry = remember(agentId) {
        computeExpectsUnreadAnchorOnEntry(
            agent = agent,
            chatState = chatState,
            agentId = agentId,
            initialJumpEntryId = initialJumpEntryId
        )
    }
    val chatCacheWindow = remember { LazyLayoutCacheWindow(ahead = 650.dp, behind = 400.dp) }
    val listState = rememberLazyListState(cacheWindow = chatCacheWindow)
    val scrollModeState = remember(agentId) {
        mutableStateOf(if (expectsUnreadAnchorOnEntry) ChatScrollMode.FREE else ChatScrollMode.PINNED_BOTTOM)
    }
    var initialScrollSettled by remember(agentId) { mutableStateOf(!expectsUnreadAnchorOnEntry) }
    var hasShownNonEmptyTranscript by remember(agentId) { mutableStateOf(false) }
    var userScrolledBeforeSettle by remember(agentId) { mutableStateOf(false) }
    var hasSeenUnreadDivider by remember(agentId, chatState.unreadAnchorEntryId, chatState.initialLastViewedAt) {
        mutableStateOf(false)
    }
    val unviewedArrivalIds = remember(agentId) { mutableStateListOf<String>() }
    val knownEntryIds = remember(agentId) { mutableSetOf<String>() }
    val knownClientNonces = remember(agentId) { mutableSetOf<String>() }
    var lastKnownTailVisibleId by remember(agentId) { mutableStateOf<String?>(null) }
    var seededKnownEntries by remember(agentId) { mutableStateOf(false) }
    var restoredScrollPosition by remember(agentId) { mutableStateOf(false) }

    // Open chat immediately on Frame 0 without awaiting Room draft I/O
    LaunchedEffect(agentId, isBackSwipePreview) {
        if (isBackSwipePreview) return@LaunchedEffect
        AppContextHolder.setViewingAgentId(agentId)
        try {
            repository.openChat(agentId)
        } finally {
            openChatFinished = true
        }
    }

    // Restore draft in parallel (preserving mimeType!)
    LaunchedEffect(agentId, isBackSwipePreview) {
        if (isBackSwipePreview) return@LaunchedEffect
        val (draft, decodedAttachments) = withContext(Dispatchers.IO) {
            val loaded = repository.loadDraft(agentId)
            val atts = if (loaded != null) {
                runCatching { HostEventDecoder.json.decodeFromString<List<DraftAttachment>>(loaded.attachmentsJson) }
                    .getOrDefault(emptyList())
            } else {
                emptyList()
            }
            loaded to atts
        }
        if (draft != null) {
            textValue = TextFieldValue(draft.text, TextRange(draft.text.length))
            if (!draft.quoteEntryId.isNullOrBlank() && !draft.quoteExcerpt.isNullOrBlank()) {
                quoteState = QuoteState(draft.quoteEntryId, draft.quoteExcerpt)
            }
            decodedAttachments.forEach { da ->
                composerAttachments.add(
                    ComposerAttachmentItem(
                        id = da.uploadId.ifBlank { UUID.randomUUID().toString() },
                        localUri = da.localUri,
                        name = da.name,
                        size = da.size,
                        mimeType = da.mimeType,
                        progress = if (da.committedPath != null) 1f else 0f,
                        committedPath = da.committedPath,
                        durationMs = da.durationMs,
                        width = da.width,
                        height = da.height
                    )
                )
            }
        }
    }

    // Zero-loss draft flush on Lifecycle.Event.ON_STOP + auto-sync new messages on foreground ON_RESUME
    var wasBackgrounded by remember(agentId) { mutableStateOf(false) }
    DisposableEffect(lifecycleOwner, agentId, isBackSwipePreview) {
        if (isBackSwipePreview) return@DisposableEffect onDispose {}
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_STOP -> {
                    wasBackgrounded = true
                    flushDraftNowAsync()
                    val firstIdx = listState.firstVisibleItemIndex
                    val firstOffset = listState.firstVisibleItemScrollOffset
                    val lastRead = chatState.normalizedItems.lastOrNull()?.entryId
                    repository.savePersistedChatPosition(
                        agentId = agentId,
                        lastReadEntryId = lastRead,
                        scrollItemIndex = firstIdx,
                        scrollItemOffset = firstOffset
                    )
                }
                Lifecycle.Event.ON_RESUME -> {
                    AppContextHolder.setViewingAgentId(agentId)
                    if (wasBackgrounded) {
                        wasBackgrounded = false
                        scope.launch { repository.refreshActiveChat(agentId) }
                    }
                }
                else -> Unit
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
        }
    }

    // Zero-loss draft flush on screen dispose via repository's long-lived application scope!
    DisposableEffect(agentId, isBackSwipePreview) {
        if (isBackSwipePreview) return@DisposableEffect onDispose {}
        onDispose {
            runCatching { focusManager.clearFocus(force = true) }
            keyboardController?.hide()
            val firstIdx = listState.firstVisibleItemIndex
            val firstOffset = listState.firstVisibleItemScrollOffset
            val lastRead = chatState.normalizedItems.lastOrNull()?.entryId
            repository.savePersistedChatPosition(
                agentId = agentId,
                lastReadEntryId = lastRead,
                scrollItemIndex = firstIdx,
                scrollItemOffset = firstOffset
            )
            uploadJobs.values.forEach { it.cancel() }
            uploadJobs.clear()
            ttsPlayer?.release()
            AppContextHolder.setViewingAgentId(null)
            repository.closeChat(agentId)
            AudioBubbleCoordinator.clearPlaylist(agentId)
            flushDraftNowAsync()
        }
    }

    // Close if agent deleted remotely
    LaunchedEffect(isBackSwipePreview) {
        if (isBackSwipePreview) return@LaunchedEffect
        repository.deletedAgentEvents.collect { deletedId ->
            if (deletedId == agentId) onBack()
        }
    }

    // Smart Replies: immediate prefetch on idle chat open, 1200ms post-turn settle after Bot finishes, quote-aware + busy retry
    val lastEntryId = chatState.entries.lastOrNull()?.id.orEmpty()
    val hasStreamingEntryEarly = remember(chatState.normalizedItems) {
        chatState.normalizedItems.any { item ->
            (item as? NormalizedChatItem.MessageBubble)?.isStreaming == true ||
                (item as? NormalizedChatItem.ReasoningCard)?.isStreaming == true
        }
    }
    val suggestionsBusy = effectiveIsRunning || hasStreamingEntryEarly
    var wasRunningForSuggestions by remember(agentId) { mutableStateOf(suggestionsBusy) }
    var focusSuggestionJob by remember(agentId) { mutableStateOf<Job?>(null) }
    LaunchedEffect(agentId, lastEntryId, quoteState?.entryId, suggestionsBusy, isBackSwipePreview) {
        if (isBackSwipePreview) return@LaunchedEffect
        if (suggestionsBusy) {
            wasRunningForSuggestions = true
            return@LaunchedEffect
        }
        val settleDelayMs = if (wasRunningForSuggestions) 1200L else 120L
        wasRunningForSuggestions = false
        delay(settleDelayMs)
        val quotes = quoteState?.let { listOf(it.entryId to it.excerpt) } ?: emptyList()
        repository.loadSuggestions(agentId, quotes = quotes, isPrefetch = true)
        var busyRetries = 0
        while (repository.chatState.value.suggestions?.source == "busy" && busyRetries < 10) {
            busyRetries++
            delay(2500L)
            if (effectiveIsRunning || hasStreamingEntryEarly) break
            repository.loadSuggestions(agentId, quotes = quotes, isPrefetch = true)
        }
    }

    // Inline Find Bar matches (instant local scan + 250ms debounced cancellable remote search)
    val findMatches = remember(findQuery, chatState.normalizedItems, findRemoteHits) {
        buildChatFindMatches(findQuery, chatState.normalizedItems, findRemoteHits)
    }
    LaunchedEffect(findMatches.size) {
        if (findCurrentIdx >= findMatches.size) {
            findCurrentIdx = 0
        }
    }
    val activeFindMatch = findMatches.getOrNull(findCurrentIdx)
    val findHighlights = remember(showFindBar, findQuery, activeFindMatch) {
        if (!showFindBar || findQuery.isBlank()) {
            ChatFindHighlights()
        } else {
            ChatFindHighlights(
                query = findQuery,
                activeEntryId = activeFindMatch?.entryId,
                activeOccurrenceIndex = activeFindMatch?.occurrenceInEntry ?: 0
            )
        }
    }

    // Entry lookup map for structured `replyTo` previews
    val entryById = remember(chatState.normalizedItems) {
        chatState.normalizedItems.associateBy { it.entryId }
    }

    // Build a fresh conversation-wide image gallery hydrated from in-memory and disk caches
    fun buildConversationGallery(): List<MediaLightboxItem> = buildList {
        chatState.normalizedItems.forEach { item ->
            when (item) {
                is NormalizedChatItem.MessageBubble -> item.attachments
                    .filter { isImageAttachment(it) }
                    .forEachIndexed { imgIdx, ref ->
                        val peeked = peekResolvedAttachmentImageSource(ref, agentId, context)
                        add(
                            MediaLightboxItem(
                                source = peeked?.first.orEmpty(),
                                name = ref.resolvedName,
                                mimeType = ref.resolvedMime ?: "image/png",
                                headers = peeked?.second ?: emptyMap(),
                                attachmentKey = makeAttachmentLightboxKey(item.entryId, ref, imgIdx),
                                rawPath = ref.resolvedPath,
                                lazyResolver = {
                                    resolveAttachmentImageSource(ref, agentId, repository, context = context)
                                        ?: resolveAttachmentImageSource(ref, agentId, repository, forceRpcFallback = true, context = context)
                                },
                                fallbackResolver = {
                                    markImageStreamUnsupported(repository)
                                    evictResolvedAttachmentImageSource(agentId, ref)
                                    resolveAttachmentImageSource(ref, agentId, repository, forceRpcFallback = true, context = context)
                                }
                            )
                        )
                    }
                is NormalizedChatItem.UserAttachmentTile -> {
                    val refs = if (item.attachments.isNotEmpty()) {
                        item.attachments
                    } else {
                        listOf(
                            AttachmentRef(
                                path = item.filePath,
                                fileName = item.fileName,
                                mimeType = item.mimeType
                            )
                        )
                    }
                    refs.filter { isImageAttachment(it) }
                        .forEachIndexed { imgIdx, ref ->
                            val peeked = peekResolvedAttachmentImageSource(ref, agentId, context)
                            add(
                                MediaLightboxItem(
                                    source = peeked?.first.orEmpty(),
                                    name = ref.resolvedName,
                                    mimeType = ref.resolvedMime ?: "image/png",
                                    headers = peeked?.second ?: emptyMap(),
                                    attachmentKey = makeAttachmentLightboxKey(item.entryId, ref, imgIdx),
                                    rawPath = ref.resolvedPath,
                                    lazyResolver = {
                                        resolveAttachmentImageSource(ref, agentId, repository, context = context)
                                            ?: resolveAttachmentImageSource(ref, agentId, repository, forceRpcFallback = true, context = context)
                                    },
                                    fallbackResolver = {
                                        markImageStreamUnsupported(repository)
                                        evictResolvedAttachmentImageSource(agentId, ref)
                                        resolveAttachmentImageSource(ref, agentId, repository, forceRpcFallback = true, context = context)
                                    }
                                )
                            )
                        }
                }
                else -> Unit
            }
        }
    }

    fun openGalleryAtSource(src: String) {
        val freshGallery = buildConversationGallery()
        val idx = freshGallery.indexOfFirst {
            (src.isNotBlank() && it.source == src) || (src.isNotBlank() && it.rawPath == src)
        }
        if (idx >= 0) {
            val merged = freshGallery.toMutableList()
            if (isDirectlyLoadableMediaSource(src) && !isDirectlyLoadableMediaSource(merged[idx].source)) {
                merged[idx] = merged[idx].copy(source = src)
            }
            lightboxTarget = merged to idx
        } else {
            val resolvedName = src.substringAfterLast('/').substringBefore('?')
                .takeIf { it.isNotBlank() && !src.startsWith("data:", ignoreCase = true) }
                ?: "image.png"
            lightboxTarget = listOf(MediaLightboxItem(source = src, name = resolvedName)) to 0
        }
    }

    fun openGalleryFromItems(galleryItems: List<MediaLightboxItem>, localIdx: Int) {
        if (galleryItems.isEmpty()) return
        val freshGallery = buildConversationGallery()
        lightboxTarget = mergeGalleryItemsIntoConversation(freshGallery, galleryItems, localIdx)
    }

    // Failed outbox summary for sticky FailedSendsBanner
    val failedSendsSummary = remember(chatState.normalizedItems) {
        val failed = chatState.normalizedItems
            .filterIsInstance<NormalizedChatItem.MessageBubble>()
            .filter { it.localStatus == "failed" }
        if (failed.isEmpty()) null
        else FailedSendsSummary(
            count = failed.size,
            firstEntryId = failed.first().entryId,
            firstError = failed.first().localError
        )
    }

    // Active group members currently running/composing for multi-Bot typing attribution
    val activeGroupMembers = remember(agent.isGroup, agent.memberIds, homeState.agents) {
        if (!agent.isGroup) emptyList()
        else agent.memberIds.mapNotNull { id ->
            homeState.agents.find { it.id == id && (it.isRunning || it.isComposingMessage) }
        }
    }

    // Build chronological rows with 5-min Timestamp separators, queued & NEW dividers, approval stacks, and run-grouping
    val displayRowsReversed = remember(
        agentId,
        chatState.agentId,
        chatState.normalizedItems,
        chatState.initialLastViewedAt,
        chatState.windowReachesBoundary,
        chatState.nextBeforeSeq,
        chatState.unreadAnchorEntryId,
        isZh,
        timeZone,
        agent.isGroup,
        homeState.streamingReplies
    ) {
        if (chatState.agentId != agentId) return@remember emptyList()
        val chronological = mutableListOf<ChatRowModel>()
        var lastTs = 0L
        var lastDayKey = -1L
        var lastAuthorId: String? = null
        var insertedNewDivider = false
        var insertedQueuedDivider = false
        val items = if (homeState.streamingReplies) {
            chatState.normalizedItems
        } else {
            chatState.normalizedItems.filterNot { item ->
                item is NormalizedChatItem.MessageBubble && !item.isUser && item.isStreaming
            }
        }
        var idx = 0
        val cal = Calendar.getInstance()
        val cachedNowDate = TimeFormatter.currentDate(timeZone)

        while (idx < items.size) {
            val item = items[idx]
            // Suppress ToolGroup pills & raw JSON from chat transcript; retain ONLY CUA screenshot media items
            if (item is NormalizedChatItem.ToolGroup && TranscriptNormalizer.extractCuaScreenshots(item).isEmpty()) {
                idx++
                continue
            }

            val ts = item.timestampMs
            var separatedByHeader = false
            if (ts > 0L) {
                cal.timeInMillis = ts
                val dayKey = cal.get(Calendar.YEAR) * 1000L + cal.get(Calendar.DAY_OF_YEAR)
                if (dayKey != lastDayKey || (lastTs > 0L && ts - lastTs > MESSAGE_GROUP_WINDOW_MS)) {
                    chronological.add(
                        ChatRowModel.TimestampHeader(
                            key = "ts_${ChatTranscriptLayoutRules.stableTranscriptRowKey(item)}",
                            label = TimeFormatter.formatSeparatorTimestamp(ts, isZh, timeZone, cachedNowDate)
                        )
                    )
                    lastDayKey = dayKey
                    separatedByHeader = true
                }
                lastTs = ts
            }

            if (ChatTranscriptLayoutRules.shouldInsertNewDividerBeforeItem(
                    item = item,
                    unreadAnchorEntryId = chatState.unreadAnchorEntryId,
                    initialLastViewedAt = chatState.initialLastViewedAt,
                    windowReachesBoundary = chatState.windowReachesBoundary || chatState.nextBeforeSeq == null,
                    alreadyInserted = insertedNewDivider
                )
            ) {
                chronological.add(ChatRowModel.NewUnreadDivider())
                insertedNewDivider = true
                separatedByHeader = true
            }

            if (!insertedQueuedDivider && ChatTranscriptLayoutRules.isQueuedOutboxItem(item)) {
                chronological.add(ChatRowModel.QueuedDivider())
                insertedQueuedDivider = true
                separatedByHeader = true
            }

            // Group consecutive pending ApprovalCard runs into ApprovalStackRow
            if (item is NormalizedChatItem.ApprovalCard && item.status.equals("pending", ignoreCase = true)) {
                val run = mutableListOf(item)
                var j = idx + 1
                while (j < items.size) {
                    val nextItem = items[j]
                    if (nextItem is NormalizedChatItem.ApprovalCard && nextItem.status.equals("pending", ignoreCase = true)) {
                        run.add(nextItem)
                        j++
                    } else {
                        break
                    }
                }
                if (run.size >= 2) {
                    lastAuthorId = null
                    chronological.add(
                        ChatRowModel.ApprovalStackRow(
                            key = "appr_stack_${run.first().entryId}",
                            items = run
                        )
                    )
                    idx = j
                    continue
                }
            }

            val bubble = item as? NormalizedChatItem.MessageBubble
            if (bubble != null && TranscriptNormalizer.shouldDropHiddenOutboundBubble(bubble)) {
                idx++
                continue
            }
            val peerComm = bubble?.let { TranscriptNormalizer.resolveVisiblePeerComm(it) }
            if (peerComm != null) {
                val (isFrom, peerRef, peerNameRaw) = peerComm
                val peerBot = homeState.agents.find { it.id == peerRef.id || (!peerNameRaw.isNullOrBlank() && it.name == peerNameRaw) }
                val peerName = peerNameRaw?.takeIf { it.isNotBlank() } ?: peerBot?.name ?: peerRef.id
                val commPeer = AgentCommPeer(
                    isFrom = isFrom,
                    peerId = peerRef.id,
                    peerAgent = peerBot,
                    peerName = peerName
                )
                val prevCommRow = if (!separatedByHeader) chronological.lastOrNull() as? ChatRowModel.AgentCommRow else null
                if (prevCommRow != null) {
                    val mergedPeers = if (prevCommRow.peers.any { it.peerId == commPeer.peerId && it.isFrom == commPeer.isFrom }) {
                        prevCommRow.peers
                    } else {
                        prevCommRow.peers + commPeer
                    }
                    chronological[chronological.lastIndex] = prevCommRow.copy(
                        peers = mergedPeers,
                        messageCount = prevCommRow.messageCount + 1
                    )
                } else {
                    chronological.add(
                        ChatRowModel.AgentCommRow(
                            key = "comm_${ChatTranscriptLayoutRules.stableTranscriptRowKey(item)}",
                            peers = listOf(commPeer),
                            messageCount = 1,
                            primaryPeerId = peerRef.id,
                            primaryPeerName = peerName,
                            timestampMs = item.timestampMs
                        )
                    )
                }
                idx++
                continue
            }

            val authorKey = bubble?.takeIf { !it.isUser }?.let { b ->
                b.author?.id?.takeIf { it.isNotBlank() }
                    ?: b.fromAgent?.id?.takeIf { it.isNotBlank() }
                    ?: b.senderName?.takeIf { it.isNotBlank() }
            }
            val prevRow = if (!separatedByHeader) chronological.lastOrNull() as? ChatRowModel.EntryRow else null
            val prevBubble = prevRow?.item as? NormalizedChatItem.MessageBubble
            val sameRunAsPrev = if (bubble != null && prevBubble != null && bubble.isUser == prevBubble.isUser) {
                val withinWindow = bubble.timestampMs <= 0L || prevBubble.timestampMs <= 0L ||
                    (bubble.timestampMs - prevBubble.timestampMs) in 0L..MESSAGE_GROUP_WINDOW_MS
                val sameSender = bubble.isUser || run {
                    val prevKey = prevBubble.author?.id?.takeIf { it.isNotBlank() }
                        ?: prevBubble.fromAgent?.id?.takeIf { it.isNotBlank() }
                        ?: prevBubble.senderName?.takeIf { it.isNotBlank() }
                    prevKey == authorKey
                }
                withinWindow && sameSender
            } else {
                false
            }
            val showAuthor = agent.isGroup && bubble != null && !bubble.isUser && authorKey != null && !sameRunAsPrev
            lastAuthorId = if (bubble != null && !bubble.isUser) authorKey else null
            if (sameRunAsPrev && prevRow != null) {
                chronological[chronological.lastIndex] = prevRow.copy(isSameRunAsNext = true)
            }

            chronological.add(
                ChatRowModel.EntryRow(
                    item = item,
                    showGroupAuthor = showAuthor,
                    isSameRunAsPrev = sameRunAsPrev,
                    isSameRunAsNext = false,
                    attributionPeersOverride = null,
                    suppressAttribution = false
                )
            )
            idx++
        }
        chronological.asReversed()
    }

    val lazyDividerIdx = remember(displayRowsReversed) {
        resolveLazyUnreadDividerIndex(displayRowsReversed)
    }
    val shouldMaskTranscript = shouldMaskTranscriptForInitialScroll(
        expectsUnreadAnchorOnEntry = expectsUnreadAnchorOnEntry,
        initialScrollSettled = initialScrollSettled,
        isBackSwipePreview = isBackSwipePreview,
        hasShownNonEmptyTranscript = hasShownNonEmptyTranscript,
        displayRowsCount = displayRowsReversed.size,
        lazyDividerIdx = lazyDividerIdx
    )
    val effectiveTranscriptAlpha = if (shouldMaskTranscript) 0f else 1f
    LaunchedEffect(agentId, displayRowsReversed.isNotEmpty(), shouldMaskTranscript) {
        if (displayRowsReversed.isNotEmpty() && !shouldMaskTranscript) {
            hasShownNonEmptyTranscript = true
        }
    }
    LaunchedEffect(agentId, shouldMaskTranscript) {
        if (shouldMaskTranscript) {
            delay(180L)
            initialScrollSettled = true
        }
    }

    val rowsState = rememberUpdatedState(displayRowsReversed)
    var consumedJumpToken by rememberSaveable(agentId) { mutableStateOf<String?>(null) }
    suspend fun jumpToEntry(
        entryId: String,
        pulseHighlight: Boolean = true,
        allowLoadOlder: Boolean = true
    ): Boolean {
        var attempts = 0
        while (true) {
            val idx = rowsState.value.indexOfFirst { row ->
                (row is ChatRowModel.EntryRow && (
                    row.item.entryId == entryId ||
                        (row.item is NormalizedChatItem.ToolGroup && row.item.items.any { it.entryId == entryId })
                    )) ||
                    (row is ChatRowModel.ApprovalStackRow && row.items.any { it.entryId == entryId })
            }
            if (idx >= 0) {
                val layoutInfo = listState.layoutInfo
                val viewportH = layoutInfo.viewportSize.height
                val existingItemSize = layoutInfo.visibleItemsInfo.firstOrNull { it.index == idx }?.size
                    ?: layoutInfo.visibleItemsInfo.takeIf { it.isNotEmpty() }?.map { it.size }?.average()?.toInt()
                    ?: 0
                val centerOffset = computeCenteredJumpScrollOffset(viewportH, existingItemSize)
                listState.animateScrollToItem(idx, centerOffset)
                // Re-center once exact measured height of item idx is known if off by >24px
                val measuredItem = listState.layoutInfo.visibleItemsInfo.firstOrNull { it.index == idx }
                if (measuredItem != null && viewportH > 0) {
                    val exactOffset = computeCenteredJumpScrollOffset(viewportH, measuredItem.size)
                    if (kotlin.math.abs(exactOffset - centerOffset) > 24) {
                        listState.animateScrollToItem(idx, exactOffset)
                    }
                }
                RokBotHaptics.tick(hostView)
                if (pulseHighlight) {
                    highlightEntryId = entryId
                    delay(1800L)
                    if (highlightEntryId == entryId) highlightEntryId = null
                }
                return true
            }
            if (!allowLoadOlder) return false
            if (repository.chatState.value.nextBeforeSeq == null || attempts >= 8) {
                Toast.makeText(context, trZh(isZh, "未在已加载的记录中找到该消息", "Message not found in loaded history"), Toast.LENGTH_SHORT).show()
                return false
            }
            attempts++
            repository.loadOlderMessages()
            delay(120L)
        }
    }

    // Consume pending search-jump from nav route / savedState (jumpEntryId + jumpToken)
    LaunchedEffect(
        agentId,
        chatState.agentId,
        chatState.isLoadingInitial,
        openChatFinished,
        initialJumpEntryId,
        initialJumpToken,
        isBackSwipePreview
    ) {
        if (isBackSwipePreview) return@LaunchedEffect
        val jumpEntry = initialJumpEntryId?.takeIf { it.isNotBlank() } ?: return@LaunchedEffect
        val effectiveToken = initialJumpToken?.takeIf { it.isNotBlank() } ?: jumpEntry
        if (!shouldConsumeNavJump(jumpEntry, effectiveToken, consumedJumpToken)) return@LaunchedEffect
        if (chatState.agentId == agentId && !chatState.isLoadingInitial) {
            val alreadyInLoadedRows = rowsState.value.any { row ->
                row is ChatRowModel.EntryRow && (
                    row.item.entryId == jumpEntry ||
                        (row.item is NormalizedChatItem.ToolGroup && row.item.items.any { it.entryId == jumpEntry })
                    )
            }
            if (alreadyInLoadedRows || openChatFinished) {
                consumedJumpToken = effectiveToken
                onConsumeJump(effectiveToken)
                jumpToEntry(jumpEntry)
            }
        }
    }

    // Debounced Find Bar search query handler (250ms, cancellable)
    fun onFindQueryChanged(nextQuery: String) {
        findQuery = nextQuery
        findCurrentIdx = 0
        findJob?.cancel()
        val trimmed = nextQuery.trim()
        if (trimmed.isEmpty()) {
            findRemoteHits = emptyList()
            findIsSearchingOlder = false
            return
        }
        findJob = scope.launch {
            delay(250L)
            findIsSearchingOlder = true
            try {
                val res = repository.api.searchConversation(agentId, trimmed, limit = 50)
                if (findQuery.trim() == trimmed) {
                    findRemoteHits = res.resolvedMatches
                    val allNow = buildChatFindMatches(trimmed, repository.chatState.value.normalizedItems, res.resolvedMatches)
                    allNow.firstOrNull()?.let { first -> jumpToEntry(first.entryId, pulseHighlight = false) }
                }
            } catch (e: Throwable) {
                if (e is CancellationException) throw e
            } finally {
                if (findQuery.trim() == trimmed) {
                    findIsSearchingOlder = false
                }
            }
        }
    }

    fun stepFindMatch(delta: Int) {
        if (findMatches.isEmpty()) return
        val next = ((findCurrentIdx + delta) % findMatches.size + findMatches.size) % findMatches.size
        findCurrentIdx = next
        val target = findMatches[next]
        scope.launch { jumpToEntry(target.entryId, pulseHighlight = false) }
    }

    // Inline completion text handler with LRU cache + prefix slicing + IME & quality guards
    fun onComposerTextChanged(next: TextFieldValue) {
        val textChanged = next.text != textValue.text
        textValue = next
        if (!textChanged) {
            if (!next.selection.collapsed || next.selection.end != next.text.length || next.composition != null) {
                inlineCompletion = ""
            }
            return
        }

        triggerDraftSave()
        if (dismissedCompletionDraft != null && next.text != dismissedCompletionDraft) {
            dismissedCompletionDraft = null
        }
        if (editingState != null) {
            inlineCompletion = ""
            activeCompletionFull = null
            return
        }

        // 1. Typing-along-prediction prefix slicing (0 network calls!)
        val prevFull = activeCompletionFull
        if (prevFull != null &&
            next.text.isNotEmpty() &&
            prevFull.startsWith(next.text) &&
            next.text.length < prevFull.length &&
            next.composition == null &&
            next.selection.collapsed &&
            next.selection.end == next.text.length
        ) {
            inlineCompletion = prevFull.substring(next.text.length)
            return
        }

        inlineCompletion = ""
        activeCompletionFull = null
        repository.api.cancelInlineCompletion()
        completionJob?.cancel()

        val allowed = isInlineCompletionAllowed(
            value = next,
            completionEnabled = homeState.suggestionSettings.enabled && homeState.suggestionSettings.completionEnabled,
            hasHistory = chatState.normalizedItems.isNotEmpty(),
            recentSentTexts = recentSentTexts
        )
        if (!allowed || next.text == acceptedCompletionFull || next.text == dismissedCompletionDraft) {
            return
        }

        val cacheKey = "$agentId:$lastEntryId\u0000${next.text}"
        val cached = completionLru[cacheKey]
        if (cached != null) {
            if (cached.isNotEmpty()) {
                inlineCompletion = cached
                activeCompletionFull = next.text + cached
            }
            return
        }

        completionJob = scope.launch {
            delay(350L)
            val locale = if (Localize.isChinese(context)) "zh" else "en"
            runCatching { repository.api.fetchInlineCompletion(agentId, next.text, locale) }
                .onSuccess { res ->
                    if (textValue.text != next.text || textValue.composition != null) return@onSuccess
                    val safe = if (res.enabled) sanitizeGhostCompletion(next.text, res.completion) else ""
                    completionLru[cacheKey] = safe
                    if (safe.isNotEmpty()) {
                        inlineCompletion = safe
                        activeCompletionFull = next.text + safe
                    }
                }
        }
    }

    // Attachment upload with 0 B / 25 MB / 200 MB validation, media dimension/duration extraction, mimeType capture, & retry
    fun startAttachmentUpload(itemId: String, uri: Uri) {
        uploadJobs[itemId]?.cancel()
        uploadJobs[itemId] = scope.launch {
            try {
                data class ExtractedAttachmentMeta(
                    val name: String,
                    val size: Long,
                    val mime: String?,
                    val durationMs: Long?,
                    val width: Int?,
                    val height: Int?
                )
                val meta = withContext(Dispatchers.IO) {
                    val cr = context.contentResolver
                    var name = resolveAttachmentDisplayName(context, uri)
                    var size = 0L
                    cr.query(uri, null, null, null, null)?.use { c ->
                        if (c.moveToFirst()) {
                            val nIdx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                            val sIdx = c.getColumnIndex(OpenableColumns.SIZE)
                            if (nIdx >= 0) {
                                val queried = c.getString(nIdx)?.trim()
                                if (!queried.isNullOrEmpty()) name = queried
                            }
                            if (sIdx >= 0) size = c.getLong(sIdx)
                        }
                    }
                    if (size <= 0L) {
                        cr.openAssetFileDescriptor(uri, "r")?.use { afd ->
                            if (afd.length > 0L) size = afd.length
                        }
                    }
                    val mime = cr.getType(uri)
                    val lower = name.lowercase(Locale.US)
                    val isImg = mime?.startsWith("image/", ignoreCase = true) == true ||
                        lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg") ||
                        lower.endsWith(".webp") || lower.endsWith(".gif")
                    val isAudOrVid = mime?.startsWith("audio/", ignoreCase = true) == true ||
                        mime?.startsWith("video/", ignoreCase = true) == true ||
                        listOf(".mp3", ".m4a", ".wav", ".ogg", ".aac", ".flac", ".opus", ".mp4", ".mov", ".webm", ".mkv", ".avi", ".m4v")
                            .any { lower.endsWith(it) }

                    var width: Int? = null
                    var height: Int? = null
                    if (isImg) {
                        runCatching {
                            val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                            cr.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, opts) }
                            var w = opts.outWidth
                            var h = opts.outHeight
                            val orient = cr.openInputStream(uri)?.use { inp ->
                                ExifInterface(inp).getAttributeInt(
                                    ExifInterface.TAG_ORIENTATION,
                                    ExifInterface.ORIENTATION_NORMAL
                                )
                            } ?: ExifInterface.ORIENTATION_NORMAL
                            if (orient == ExifInterface.ORIENTATION_ROTATE_90 ||
                                orient == ExifInterface.ORIENTATION_ROTATE_270 ||
                                orient == ExifInterface.ORIENTATION_TRANSPOSE ||
                                orient == ExifInterface.ORIENTATION_TRANSVERSE
                            ) {
                                val tmp = w
                                w = h
                                h = tmp
                            }
                            if (w > 0 && h > 0) {
                                width = w
                                height = h
                            }
                        }
                    }

                    var durationMs: Long? = null
                    if (isAudOrVid) {
                        val retriever = MediaMetadataRetriever()
                        try {
                            retriever.setDataSource(context, uri)
                            durationMs = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
                                ?.toLongOrNull()
                                ?.takeIf { it > 0L }
                            if (width == null || height == null) {
                                val vw = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull()
                                val vh = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull()
                                val rot = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
                                if (vw != null && vh != null && vw > 0 && vh > 0) {
                                    if (rot == 90 || rot == 270) {
                                        width = vh
                                        height = vw
                                    } else {
                                        width = vw
                                        height = vh
                                    }
                                }
                            }
                        } catch (_: Throwable) {
                        } finally {
                            runCatching { retriever.release() }
                        }
                    }

                    ExtractedAttachmentMeta(name, size, mime, durationMs, width, height)
                }

                val metaName = meta.name
                val metaSize = meta.size
                val metaMime = meta.mime

                // Update metadata immediately so chips render name/size/mime/duration before upload finishes
                val metaIdx = composerAttachments.indexOfFirst { it.id == itemId }
                if (metaIdx >= 0) {
                    composerAttachments[metaIdx] = composerAttachments[metaIdx].copy(
                        name = metaName,
                        size = metaSize,
                        mimeType = metaMime,
                        durationMs = meta.durationMs,
                        width = meta.width,
                        height = meta.height
                    )
                }

                if (metaSize == 0L) {
                    composerAttachments.removeAll { it.id == itemId }
                    RokBotHaptics.reject(hostView)
                    Toast.makeText(context, trZh(isZh, "无法发送空文件（0 B）", "Cannot attach an empty file (0 B)"), Toast.LENGTH_SHORT).show()
                    return@launch
                }

                val (committed, name, size) = repository.uploadUriAttachment(agentId, uri) { prog ->
                    val idx = composerAttachments.indexOfFirst { it.id == itemId }
                    if (idx >= 0) {
                        composerAttachments[idx] = composerAttachments[idx].copy(progress = prog)
                    }
                }
                val idx = composerAttachments.indexOfFirst { it.id == itemId }
                if (idx >= 0) {
                    composerAttachments[idx] = composerAttachments[idx].copy(
                        name = name,
                        size = size,
                        mimeType = metaMime,
                        progress = 1f,
                        committedPath = committed,
                        durationMs = meta.durationMs,
                        width = meta.width,
                        height = meta.height,
                        error = null
                    )
                    triggerDraftSave()
                }
            } catch (e: CancellationException) {
                throw e
            } catch (err: Throwable) {
                val idx = composerAttachments.indexOfFirst { it.id == itemId }
                if (idx >= 0) {
                    composerAttachments[idx] = composerAttachments[idx].copy(
                        error = err.message ?: trZh(isZh, "上传失败", "Upload failed")
                    )
                }
                RokBotHaptics.reject(hostView)
            } finally {
                uploadJobs.remove(itemId)
            }
        }
    }

    fun sendTextAndAttachments(rawText: String, sentAtts: List<DraftAttachment>, replyToEntryId: String?) {
        val trimmed = rawText.trim()
        if (trimmed.isEmpty() && sentAtts.isEmpty()) return

        // Handle local slash commands cleanly
        if (sentAtts.isEmpty() && replyToEntryId == null) {
            when (trimmed.lowercase(Locale.US)) {
                "/search" -> {
                    showFindBar = true
                    return
                }
                "/fresh" -> {
                    showStartFreshConfirm = true
                    return
                }
                "/computer" -> {
                    NativeActivityLauncher.launchComputerViewer(context, agentId, agent.name)
                    return
                }
                "/call" -> {
                    if (!agent.isGroup) {
                        openVoiceCall()
                    }
                    return
                }
                "/compact" -> {
                    scope.launch {
                        runCatching { repository.api.compactContext(agentId) }
                            .onSuccess {
                                Toast.makeText(context, trZh(isZh, "已压缩上下文", "Context compacted"), Toast.LENGTH_SHORT).show()
                            }
                            .onFailure { err ->
                                Toast.makeText(context, err.message ?: trZh(isZh, "压缩失败", "Compaction failed"), Toast.LENGTH_SHORT).show()
                            }
                    }
                    return
                }
            }
            val cmdToken = trimmed.substringBefore(' ').lowercase(Locale.US)
            val pluginCmd = homeState.pluginRuntime?.slashCommands?.firstOrNull {
                it.command.equals(cmdToken, ignoreCase = true)
            }
            if (pluginCmd != null) {
                if (!pluginCmd.insertText.isNullOrBlank()) {
                    insertTextIntoComposer(pluginCmd.insertText)
                    return
                }
                val actionId = pluginCmd.actionId
                if (!actionId.isNullOrBlank()) {
                    val argText = trimmed.substringAfter(' ', "").trim()
                    scope.launch {
                        val payload = if (argText.isNotEmpty()) {
                            kotlinx.serialization.json.buildJsonObject {
                                put("text", kotlinx.serialization.json.JsonPrimitive(argText))
                            }
                        } else null
                        runCatching {
                            repository.api.executePluginAction(
                                pluginId = pluginCmd.pluginId,
                                actionId = actionId,
                                agentId = agentId,
                                payload = payload
                            )
                        }.onSuccess { res ->
                            res.toast?.resolve(isZh)?.takeIf { it.isNotBlank() }?.let { msg ->
                                Toast.makeText(context, msg, Toast.LENGTH_SHORT).show()
                            }
                            if (!res.insertText.isNullOrBlank()) {
                                insertTextIntoComposer(res.insertText)
                            }
                            if (res.widget != null) {
                                activePluginSlashSheet = Triple(
                                    pluginCmd.pluginId,
                                    pluginCmd.title.resolve(isZh).ifBlank { pluginCmd.command },
                                    res.widget
                                )
                            }
                            repository.refreshPluginRuntime(agentId)
                        }.onFailure { err ->
                            Toast.makeText(context, err.message ?: trZh(isZh, "插件命令失败", "Plugin command failed"), Toast.LENGTH_SHORT).show()
                        }
                    }
                    return
                }
            }
        }

        if (trimmed.isNotEmpty()) {
            recentSentMap[trimmed] = System.currentTimeMillis()
        }
        // Force PINNED_BOTTOM immediately on user send and show bottom-left living bot at 0ms
        scrollModeState.value = ChatScrollMode.PINNED_BOTTOM
        unviewedArrivalIds.clear()
        if (!isVoiceSheetOpenHere) {
            optimisticBaselineCount = chatState.normalizedItems.size
            optimisticPendingSinceMs = System.currentTimeMillis()
        }
        scope.launch {
            val sentOverVoice = isVoiceSheetOpenHere && sentAtts.isEmpty() && (
                (voiceCallController?.isCallActiveFor(agentId) == true && voiceCallController.sendTextTurn(trimmed)) ||
                    (voiceTurnSender?.invoke(trimmed) == true)
                )
            if (!sentOverVoice) {
                repository.sendMessage(
                    agentId = agentId,
                    promptText = trimmed,
                    attachments = sentAtts,
                    replyTo = replyToEntryId,
                    onOptimisticInserted = {
                        scope.launch {
                            if (listState.firstVisibleItemIndex != 0 || listState.firstVisibleItemScrollOffset != 0) {
                                listState.scrollToItem(0, 0)
                            }
                        }
                    }
                )
            }
            if (listState.firstVisibleItemIndex != 0 || listState.firstVisibleItemScrollOffset != 0) {
                listState.scrollToItem(0, 0)
            }
        }
    }

    LaunchedEffect(ttsState, ttsPlayer) {
        while (ttsState == "playing") {
            val mp = ttsPlayer
            if (mp != null) {
                val dur = runCatching { mp.duration }.getOrDefault(0)
                val pos = runCatching { mp.currentPosition }.getOrDefault(0)
                if (dur > 0) {
                    ttsProgress = (pos.toFloat() / dur.toFloat()).coerceIn(0f, 1f)
                }
            }
            delay(250L)
        }
    }

    fun stopTts() {
        ttsJob?.cancel()
        ttsJob = null
        runCatching { ttsPlayer?.stop() }
        runCatching { ttsPlayer?.release() }
        ttsPlayer = null
        ttsState = null
        ttsProgress = 0f
    }

    fun pauseOrResumeTts() {
        val mp = ttsPlayer ?: return
        runCatching {
            if (mp.isPlaying) {
                mp.pause()
                ttsState = "paused"
            } else {
                mp.start()
                ttsState = "playing"
            }
        }
    }

    fun readAloud(txt: String) {
        if (txt.isBlank()) return
        stopTts()
        ttsState = "loading"
        ttsProgress = 0f
        ttsJob = scope.launch {
            runCatching {
                val (bytes, _) = repository.api.synthesizeSpeech(txt, agentId = agentId)
                val f = withContext(Dispatchers.IO) {
                    File(context.cacheDir, "tts_${System.currentTimeMillis()}.mp3").also { file ->
                        FileOutputStream(file).use { it.write(bytes) }
                    }
                }
                withContext(Dispatchers.IO) {
                    MediaPlayer().apply {
                        setDataSource(f.absolutePath)
                        prepare()
                    }
                }
            }.onSuccess { player ->
                player.setOnCompletionListener { mp ->
                    runCatching { mp.release() }
                    if (ttsPlayer === mp) {
                        ttsPlayer = null
                        ttsState = null
                        ttsProgress = 0f
                    }
                }
                ttsPlayer = player
                player.start()
                ttsState = "playing"
            }.onFailure { err ->
                if (err is CancellationException) return@onFailure
                ttsState = null
                ttsProgress = 0f
                RokBotHaptics.reject(hostView)
                Toast.makeText(
                    context,
                    trZh(isZh, "朗读失败：${err.message ?: "未知错误"}", "Read aloud failed: ${err.message ?: "unknown error"}"),
                    Toast.LENGTH_SHORT
                ).show()
            }
        }
    }

    fun toggleReaction(entryId: String, emoji: String) {
        if (entryId.startsWith("local-")) return
        EmojiRecentsStore.record(context, emoji)
        scope.launch {
            repository.toggleReaction(agentId, entryId, emoji).onFailure { err ->
                RokBotHaptics.reject(hostView)
                Toast.makeText(
                    context,
                    trZh(isZh, "表情回应失败，已撤销：${err.message ?: ""}", "Reaction failed and was reverted: ${err.message ?: ""}"),
                    Toast.LENGTH_SHORT
                ).show()
            }
        }
    }

    fun retryTurn(anchor: NormalizedChatItem) {
        val items = repository.chatState.value.normalizedItems
        val idx = items.indexOfFirst { it.key == anchor.key }
        val head = if (idx >= 0) items.subList(0, idx + 1) else items
        val prevUser = head.lastOrNull { it is NormalizedChatItem.MessageBubble && it.isUser } as? NormalizedChatItem.MessageBubble
        when {
            prevUser == null || (prevUser.content.isBlank() && prevUser.localStatus != "failed") -> {
                RokBotHaptics.reject(hostView)
                Toast.makeText(context, trZh(isZh, "没有可重试的消息", "Nothing to retry"), Toast.LENGTH_SHORT).show()
            }
            prevUser.localStatus == "failed" -> {
                RokBotHaptics.confirm(hostView)
                scope.launch { repository.retryFailedMessage(prevUser.entryId) }
            }
            else -> {
                RokBotHaptics.confirm(hostView)
                Toast.makeText(context, trZh(isZh, "正在重新生成…", "Regenerating…"), Toast.LENGTH_SHORT).show()
                scope.launch {
                    val regenOk = runCatching {
                        repository.api.regenerateMessage(agentId, anchor.entryId)
                    }.isSuccess
                    if (!regenOk) {
                        repository.sendMessage(agentId, prevUser.content, emptyList())
                    }
                    listState.animateScrollToItem(0)
                }
            }
        }
    }

    fun firstMediaAttachment(item: NormalizedChatItem): AttachmentRef? = when (item) {
        is NormalizedChatItem.MessageBubble -> item.attachments.firstOrNull()
        is NormalizedChatItem.UserAttachmentTile -> AttachmentRef(
            path = item.filePath,
            fileName = item.fileName,
            mimeType = item.mimeType
        )
        else -> null
    }

    suspend fun resolveMediaBytes(ref: AttachmentRef): Pair<ByteArray, String>? = withContext(Dispatchers.IO) {
        runCatching {
            val dUrl = ref.dataUrl
            if (!dUrl.isNullOrBlank() && dUrl.contains("base64,")) {
                val mime = dUrl.substringAfter("data:").substringBefore(";").ifBlank { ref.resolvedMime ?: "image/png" }
                return@runCatching Base64.decode(dUrl.substringAfter("base64,"), Base64.DEFAULT) to mime
            }
            val p = ref.resolvedPath ?: return@runCatching null
            if (p.startsWith("content://")) {
                val uri = Uri.parse(p)
                val mime = context.contentResolver.getType(uri) ?: ref.resolvedMime ?: "application/octet-stream"
                val bytes = context.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: return@runCatching null
                return@runCatching bytes to mime
            }
            if (isImageAttachment(ref)) {
                val imgDataUrl = repository.api.readAttachmentImage(p)
                if (imgDataUrl.contains("base64,")) {
                    val mime = imgDataUrl.substringAfter("data:").substringBefore(";").ifBlank { "image/png" }
                    return@runCatching Base64.decode(imgDataUrl.substringAfter("base64,"), Base64.DEFAULT) to mime
                }
            }
            repository.api.readAttachmentBytes(agentId, p)
        }.getOrNull()
    }

    fun overlayActionsFor(item: NormalizedChatItem): List<OverlayAction> {
        val bubble = item as? NormalizedChatItem.MessageBubble
        val text = extractItemCopyText(item)
        val isLocal = item.entryId.startsWith("local-")
        val media = firstMediaAttachment(item)
        return buildList {
            // Group 0: Reply / Mark Unread / Branch Thread / Copy Table
            if (item.isDeletable && text.isNotBlank()) add(OverlayActions.Reply)
            if (bubble != null && !bubble.isUser && !isLocal) add(OverlayActions.MarkUnread)
            if (bubble != null && !isLocal && !bubble.isStreaming) add(OverlayActions.BranchThread)
            if (bubble != null && formatFirstMarkdownTable(bubble.content) != null) {
                add(OverlayActions.CopyTable)
                add(OverlayActions.CopyMarkdown)
            }

            // Group 1: Copy / Select text / Read aloud / Copy image / Save media / Full screen / Copy link
            if (text.isNotBlank()) add(OverlayActions.Copy)
            if (bubble != null && extractExternalUrls(bubble.content, maxCount = 1).isNotEmpty()) {
                add(OverlayActions.CopyLink)
            }
            if (bubble != null && text.isNotBlank()) add(OverlayActions.SelectText)
            if (bubble != null && text.isNotBlank()) add(OverlayActions.ReadAloud)
            if (media != null && isImageAttachment(media)) add(OverlayActions.CopyImage)
            if (media != null) add(OverlayActions.SaveMedia)
            if (bubble != null && text.length > 600) add(OverlayActions.OpenFullScreen)

            // Group 2: Edit / Regenerate / Resend / Cancel send / Multi-Select
            if (bubble != null && bubble.isUser && !isLocal && !bubble.isStreaming && !bubble.branched && text.isNotBlank()) {
                add(OverlayActions.Edit)
            }
            if (bubble != null && !bubble.isUser && !bubble.isStreaming && !bubble.branched) {
                add(OverlayActions.Regenerate)
            }
            if (bubble != null && bubble.localStatus == "failed") {
                add(OverlayActions.Resend)
            }
            if (bubble != null && isLocal && (bubble.localStatus == "sending" || bubble.localStatus == "queued")) {
                add(OverlayActions.CancelSend)
            }
            if (item.isDeletable && !isLocal) {
                add(OverlayActions.Select)
            }

            // Group 3: Destructive Delete
            if (item.isDeletable) {
                add(OverlayActions.Delete)
            }
        }
    }

    fun isReactable(item: NormalizedChatItem): Boolean =
        when (item) {
            is NormalizedChatItem.MessageBubble -> !item.entryId.startsWith("local-") && item.localStatus == null
            is NormalizedChatItem.UserAttachmentTile -> !item.entryId.startsWith("local-")
            else -> false
        }

    fun canLongPressItem(item: NormalizedChatItem): Boolean {
        if (isReactable(item)) return true
        if (item.isDeletable) return true
        val bubble = item as? NormalizedChatItem.MessageBubble ?: return false
        return !bubble.isUser ||
            bubble.content.isNotBlank() ||
            bubble.attachments.isNotEmpty() ||
            bubble.localStatus == "failed" ||
            (bubble.entryId.startsWith("local-") && (bubble.localStatus == "sending" || bubble.localStatus == "queued"))
    }

    // Priority Back-stack handling
    val actionMenuItem = longPressTarget
    BackHandler(enabled = !isBackSwipePreview && actionMenuItem != null) { longPressTarget = null }
    BackHandler(enabled = !isBackSwipePreview && actionMenuItem == null && showFindBar) {
        showFindBar = false
        findQuery = ""
        findRemoteHits = emptyList()
        keyboardController?.hide()
    }
    BackHandler(enabled = !isBackSwipePreview && actionMenuItem == null && !showFindBar && isMultiSelect) {
        isMultiSelect = false
        selectedIds.clear()
    }
    BackHandler(enabled = !isBackSwipePreview && actionMenuItem == null && !showFindBar && !isMultiSelect && editingState != null) {
        editingState = null
        textValue = TextFieldValue("")
    }
    BackHandler(enabled = !isBackSwipePreview && actionMenuItem == null && !showFindBar && !isMultiSelect && editingState == null && quoteState != null) {
        quoteState = null
        triggerDraftSave()
    }
    BackHandler(enabled = !isBackSwipePreview && actionMenuItem == null && !showFindBar && !isMultiSelect && (showTaskProgressPopover || showActivityPopover)) {
        showTaskProgressPopover = false
        showActivityPopover = false
    }
    BackHandler(
        enabled = !isBackSwipePreview && actionMenuItem == null && !showFindBar && !isMultiSelect && !showTaskProgressPopover && !showActivityPopover &&
            (pendingDeleteIds.isNotEmpty() || showStartFreshConfirm)
    ) {
        if (!deleteInFlight) {
            pendingDeleteIds = emptyList()
            pendingDeletePreview = null
            deleteError = null
        }
        showStartFreshConfirm = false
    }
    BackHandler(
        enabled = !isBackSwipePreview && actionMenuItem == null && !showFindBar && !isMultiSelect && !showTaskProgressPopover && !showActivityPopover &&
            pendingDeleteIds.isEmpty() && !showStartFreshConfirm && localShowVoiceCall && voiceCallController == null
    ) {
        localShowVoiceCall = false
    }

    // Trigger older page load early when approaching top (end of reversed LazyColumn) without recomposing ChatScreen.
    // Do NOT key on isLoadingOlder (mutating it cancels the in-flight load!).
    val latestNextBeforeSeq by rememberUpdatedState(chatState.nextBeforeSeq)
    val latestIsLoadingOlder by rememberUpdatedState(chatState.isLoadingOlder)
    LaunchedEffect(agentId, listState) {
        var lastAttemptedBeforeSeq: Long? = null
        snapshotFlow {
            val info = listState.layoutInfo
            val total = info.totalItemsCount
            val lastVisible = info.visibleItemsInfo.lastOrNull()?.index ?: 0
            val nearTop = total > 0 && lastVisible >= (total - 15).coerceAtLeast(0)
            Triple(nearTop, latestNextBeforeSeq, latestIsLoadingOlder)
        }
            .distinctUntilChanged()
            .collect { (nearTop, beforeSeq, loading) ->
                if (!nearTop) {
                    lastAttemptedBeforeSeq = null
                } else if (beforeSeq != null && !loading && beforeSeq != lastAttemptedBeforeSeq) {
                    lastAttemptedBeforeSeq = beforeSeq
                    repository.loadOlderMessages()
                }
            }
    }

    val hasStreamingEntry = remember(chatState.normalizedItems) {
        chatState.normalizedItems.any { item ->
            (item as? NormalizedChatItem.MessageBubble)?.isStreaming == true ||
                (item as? NormalizedChatItem.ReasoningCard)?.isStreaming == true
        }
    }
    val tailItem = chatState.normalizedItems.lastOrNull()
    val tailUserFailed = (tailItem as? NormalizedChatItem.MessageBubble)?.let { it.isUser && it.localStatus == "failed" } == true
    val hasTurnErrorTail = tailItem is NormalizedChatItem.TurnErrorChip
    val hasPendingAction = remember(chatState.normalizedItems) {
        computeHasPendingChatAction(chatState.normalizedItems)
    }
    val activeSubagentSpawning = remember(chatState.normalizedItems) {
        chatState.normalizedItems.any { item ->
            item is NormalizedChatItem.SubagentRow &&
                item.status.lowercase(Locale.US) in setOf("running", "starting", "spawning", "queued", "pending")
        }
    }
    val activeToolName = remember(chatState.normalizedItems) {
        resolveActiveTurnToolName(chatState.normalizedItems)
    }

    LaunchedEffect(
        agentId,
        isRunning,
        hasStreamingEntry,
        tailUserFailed,
        hasTurnErrorTail,
        hasPendingAction,
        chatState.normalizedItems.size,
        optimisticPendingSinceMs
    ) {
        val hasNewBotReply = chatState.normalizedItems.size > optimisticBaselineCount &&
            chatState.normalizedItems.drop(optimisticBaselineCount).any { item ->
                item is NormalizedChatItem.MessageBubble && !item.isUser
            }
        if (isRunning || hasStreamingEntry || tailUserFailed || hasTurnErrorTail || hasPendingAction || hasNewBotReply) {
            optimisticPendingSinceMs = 0L
            optimisticAwaitingReply = false
        } else if (optimisticPendingSinceMs > 0L && !optimisticAwaitingReply) {
            val remaining = LIVING_ACTIVITY_OPTIMISTIC_GRACE_MS - (System.currentTimeMillis() - optimisticPendingSinceMs)
            if (remaining > 0L) delay(remaining)
            optimisticAwaitingReply = true
        }
    }
    LaunchedEffect(agentId, optimisticAwaitingReply) {
        if (optimisticAwaitingReply) {
            delay(12_000L)
            optimisticAwaitingReply = false
            optimisticPendingSinceMs = 0L
        }
    }

    var finishedHeaderUntilMs by remember(agentId) { mutableLongStateOf(0L) }
    var prevIsRunning by remember(agentId) { mutableStateOf(false) }
    LaunchedEffect(agentId, isRunning, tailUserFailed, hasTurnErrorTail) {
        if (prevIsRunning && !isRunning && !tailUserFailed && !hasTurnErrorTail) {
            val until = System.currentTimeMillis() + 8000L
            finishedHeaderUntilMs = until
            delay(8000L)
            if (finishedHeaderUntilMs == until) {
                finishedHeaderUntilMs = 0L
            }
        } else if (isRunning) {
            finishedHeaderUntilMs = 0L
        }
        prevIsRunning = isRunning
    }
    val isThinkingHead = agent.activeProgress?.phase.equals("thinking", true) ||
        agent.activeProgress?.currentStep.equals("thinking", true) ||
        agent.activeProgress?.currentStep.equals("reasoning", true)
    val headerSemanticHead = remember(activeToolName, agent.activeProgress?.currentStep) {
        resolveSemanticActivity(activeToolName, agent.activeProgress?.currentStep)
    }
    val headerLivingState = when {
        hasTurnErrorTail && !effectiveIsRunning -> BotLivingState.FAILED
        hasPendingAction -> BotLivingState.BLOCKED
        hasStreamingEntry -> BotLivingState.STREAMING
        activeSubagentSpawning -> BotLivingState.SPAWNING
        isThinkingHead -> BotLivingState.THINKING
        headerSemanticHead?.key == "search" -> BotLivingState.SEARCHING
        effectiveIsRunning -> BotLivingState.WORKING
        finishedHeaderUntilMs > 0L -> BotLivingState.FINISHED
        else -> BotLivingState.IDLE
    }

    val animatedArrivalIds = remember(agentId) { mutableStateMapOf<String, Boolean>() }

    // Register chronological voice-memo order with AudioBubbleCoordinator so auto-advance
    // always moves forward to the next voice memo regardless of LazyColumn composition order.
    val orderedVoiceMemos = remember(chatState.normalizedItems, agentId) {
        buildList {
            chatState.normalizedItems.forEach { item ->
                when (item) {
                    is NormalizedChatItem.MessageBubble -> {
                        if (!item.voiceMemo) return@forEach
                        val audioRefs = item.attachments.filterNot { isImageAttachment(it) }.filter { ref ->
                            ref.kind == "audio" ||
                                ref.resolvedMime?.startsWith("audio/", ignoreCase = true) == true ||
                                ref.resolvedName.substringAfterLast('.', "").lowercase() in setOf(
                                    "mp3", "wav", "m4a", "ogg", "aac", "flac", "opus"
                                )
                        }
                        if (audioRefs.isNotEmpty()) {
                            audioRefs.forEach { ref ->
                                val resolvedTranscript = ref.transcript?.takeIf { it.isNotBlank() }
                                    ?: item.content.takeIf { it.isNotBlank() }
                                val fallbackMs = ref.resolvedDurationMs?.takeIf { it > 0L }
                                    ?: estimateSpokenDurationMs(resolvedTranscript)
                                add(buildVoiceMemoKey(agentId, ref, resolvedTranscript, fallbackMs, entryId = item.entryId) to item.entryId)
                            }
                        } else if (!item.isUser && item.content.isNotBlank()) {
                            val textOnlyRef = AttachmentRef(
                                kind = "audio",
                                fileName = "voice_memo.mp3",
                                transcript = item.content,
                                durationMs = estimateSpokenDurationMs(item.content)
                            )
                            add(buildVoiceMemoKey(agentId, textOnlyRef, item.content, textOnlyRef.durationMs ?: 0L, entryId = item.entryId) to item.entryId)
                        }
                    }
                    is NormalizedChatItem.UserAttachmentTile -> {
                        if (!item.voiceMemo) return@forEach
                        val refs = item.attachments.ifEmpty {
                            listOf(
                                AttachmentRef(
                                    path = item.filePath,
                                    fileName = item.fileName,
                                    mimeType = item.mimeType,
                                    durationMs = item.durationMs,
                                    peaks = item.peaks,
                                    transcript = item.transcript
                                )
                            )
                        }
                        refs.forEach { ref ->
                            val resolvedTranscript = ref.transcript?.takeIf { it.isNotBlank() }
                                ?: item.transcript?.takeIf { it.isNotBlank() }
                            val fallbackMs = ref.resolvedDurationMs?.takeIf { it > 0L }
                                ?: estimateSpokenDurationMs(resolvedTranscript)
                            add(buildVoiceMemoKey(agentId, ref, resolvedTranscript, fallbackMs, entryId = item.entryId) to item.entryId)
                        }
                    }
                    else -> Unit
                }
            }
        }
    }
    LaunchedEffect(agentId, orderedVoiceMemos, isBackSwipePreview) {
        if (!isBackSwipePreview) {
            AudioBubbleCoordinator.updatePlaylistOrder(
                agentId = agentId,
                orderedMemos = orderedVoiceMemos,
                onScrollToEntry = { targetEntryId ->
                    scope.launch { jumpToEntry(targetEntryId, pulseHighlight = false) }
                }
            )
        }
    }

    // Start pinned at bottom for already-read chats; only restore unread anchor or explicit search jump.
    val fallbackChatViewportPx = with(LocalDensity.current) {
        (LocalConfiguration.current.screenHeightDp.dp * 0.72f).roundToPx()
    }
    var jumpedToUnreadSignature by remember(agentId) { mutableStateOf<String?>(null) }
    LaunchedEffect(
        agentId,
        chatState.agentId,
        openChatFinished,
        chatState.hasLoadedServerWindow,
        chatState.unreadAnchorEntryId,
        chatState.initialLastViewedAt,
        lazyDividerIdx,
        displayRowsReversed.size,
        isBackSwipePreview
    ) {
        if (isBackSwipePreview || chatState.agentId != agentId) {
            return@LaunchedEffect
        }
        val unreadSignature = if (lazyDividerIdx > 0) {
            "${chatState.unreadAnchorEntryId}:${chatState.initialLastViewedAt}:$lazyDividerIdx"
        } else null
        val canJumpToNewUnreadDivider = !userScrolledBeforeSettle &&
            initialJumpEntryId.isNullOrBlank() &&
            unreadSignature != null &&
            jumpedToUnreadSignature != unreadSignature
        if (restoredScrollPosition && !canJumpToNewUnreadDivider) {
            return@LaunchedEffect
        }
        if (!initialJumpEntryId.isNullOrBlank()) {
            restoredScrollPosition = true
            initialScrollSettled = true
            return@LaunchedEffect
        }
        if (lazyDividerIdx > 0 && unreadSignature != null) {
            jumpedToUnreadSignature = unreadSignature
            restoredScrollPosition = true
            if (!userScrolledBeforeSettle) {
                val dividerOffset = computeUnreadDividerScrollOffset(
                    viewportHeightPx = listState.layoutInfo.viewportSize.height,
                    fallbackViewportHeightPx = fallbackChatViewportPx,
                    topInsetPx = listState.layoutInfo.afterContentPadding,
                    bottomInsetPx = listState.layoutInfo.beforeContentPadding
                )
                scrollModeState.value = ChatScrollMode.FREE
                listState.scrollToItem(lazyDividerIdx, dividerOffset)
                withFrameNanos { }
                val measuredH = listState.layoutInfo.viewportSize.height
                if (measuredH > 0) {
                    val recomputedOffset = computeUnreadDividerScrollOffset(
                        viewportHeightPx = measuredH,
                        fallbackViewportHeightPx = fallbackChatViewportPx,
                        topInsetPx = listState.layoutInfo.afterContentPadding,
                        bottomInsetPx = listState.layoutInfo.beforeContentPadding
                    )
                    if (kotlin.math.abs(recomputedOffset - dividerOffset) > 16) {
                        listState.scrollToItem(lazyDividerIdx, recomputedOffset)
                    }
                }
                hasSeenUnreadDivider = true
            }
            initialScrollSettled = true
            return@LaunchedEffect
        }
        if (expectsUnreadAnchorOnEntry && !chatState.hasLoadedServerWindow && !openChatFinished) {
            // Cached messages (if any) are already visible at alpha=1f in FREE mode while we wait
            // for the server window to deliver the new unread messages.
            return@LaunchedEffect
        }
        if (displayRowsReversed.isEmpty()) {
            if (chatState.hasLoadedServerWindow || openChatFinished) {
                restoredScrollPosition = true
                initialScrollSettled = true
            }
            return@LaunchedEffect
        }
        restoredScrollPosition = true
        if (expectsUnreadAnchorOnEntry && !userScrolledBeforeSettle) {
            scrollModeState.value = ChatScrollMode.PINNED_BOTTOM
            if (listState.firstVisibleItemIndex != 0 || listState.firstVisibleItemScrollOffset != 0) {
                listState.scrollToItem(0, 0)
            }
            withFrameNanos { }
        }
        initialScrollSettled = true
    }

    // Persist scroll position ONLY when user scroll settles (never recomposes during active scroll)
    LaunchedEffect(agentId, listState, isBackSwipePreview) {
        if (isBackSwipePreview) return@LaunchedEffect
        snapshotFlow { listState.isScrollInProgress }
            .distinctUntilChanged()
            .collect { inProgress ->
                if (!inProgress && restoredScrollPosition) {
                    val idx = listState.firstVisibleItemIndex
                    val offset = listState.firstVisibleItemScrollOffset
                    val lastRead = chatState.normalizedItems.lastOrNull()?.entryId
                    repository.savePersistedChatPosition(
                        agentId = agentId,
                        lastReadEntryId = lastRead,
                        scrollItemIndex = idx,
                        scrollItemOffset = offset
                    )
                }
            }
    }

    // Track unviewed new tail arrivals while scrolled up in FREE mode + play arrival haptic.
    // Driven by displayRowsReversed so prepended older history and hidden ToolGroups never inflate unread counts.
    LaunchedEffect(agentId, chatState.agentId, openChatFinished, chatState.hasLoadedServerWindow, chatState.isLoadingOlder, displayRowsReversed) {
        if (chatState.agentId != agentId) return@LaunchedEffect
        val visibleIds = extractTrackableVisibleArrivalIds(displayRowsReversed)
        if (unviewedArrivalIds.isNotEmpty()) {
            val visibleIdSet = visibleIds.toSet()
            unviewedArrivalIds.removeAll { it !in visibleIdSet }
        }

        if (!openChatFinished || !chatState.hasLoadedServerWindow || !seededKnownEntries) {
            val itemsById = chatState.normalizedItems.associateBy { it.entryId }
            visibleIds.forEach { id ->
                knownEntryIds.add(id)
                val item = itemsById[id]
                val nonce = (item as? NormalizedChatItem.MessageBubble)?.clientNonce
                    ?: (item as? NormalizedChatItem.UserAttachmentTile)?.clientNonce
                if (!nonce.isNullOrBlank()) knownClientNonces.add(nonce)
            }
            lastKnownTailVisibleId = visibleIds.lastOrNull()
            if (openChatFinished && chatState.hasLoadedServerWindow) {
                seededKnownEntries = true
            }
            return@LaunchedEffect
        }
        if (chatState.isLoadingOlder) {
            visibleIds.forEach { knownEntryIds.add(it) }
            if (lastKnownTailVisibleId == null) lastKnownTailVisibleId = visibleIds.lastOrNull()
            return@LaunchedEffect
        }

        val tailNewIds = computeNewTailArrivals(visibleIds, lastKnownTailVisibleId, knownEntryIds)
        visibleIds.forEach { knownEntryIds.add(it) }
        if (visibleIds.isNotEmpty()) {
            lastKnownTailVisibleId = visibleIds.last()
        }
        if (tailNewIds.isNotEmpty()) {
            val itemsById = chatState.normalizedItems.associateBy { it.entryId }
            val newlyArrived = tailNewIds.mapNotNull { itemsById[it] }
            newlyArrived.forEach { arrival ->
                val nonce = (arrival as? NormalizedChatItem.MessageBubble)?.clientNonce
                    ?: (arrival as? NormalizedChatItem.UserAttachmentTile)?.clientNonce
                val alreadyAnimatedByNonce = !nonce.isNullOrBlank() && nonce in knownClientNonces
                if (!nonce.isNullOrBlank()) knownClientNonces.add(nonce)
                val isReconciledUserCopy = arrival is NormalizedChatItem.MessageBubble &&
                    arrival.isUser &&
                    !arrival.entryId.startsWith("local-") &&
                    recentSentMap.containsKey(arrival.content.trim())
                if (!alreadyAnimatedByNonce && !isReconciledUserCopy) {
                    animatedArrivalIds[arrival.entryId] = true
                }
            }
            val hasAssistantOrPeerArrival = newlyArrived.any { arrival ->
                arrival is NormalizedChatItem.MessageBubble &&
                    !arrival.isUser &&
                    !arrival.entryId.startsWith("local-")
            }
            if (hasAssistantOrPeerArrival && !isBackSwipePreview) {
                RokBotHaptics.arrival(hostView, homeState.hapticsEnabled)
            }
            if (scrollModeState.value == ChatScrollMode.FREE) {
                tailNewIds.forEach { id ->
                    val arrival = itemsById[id]
                    val isUserEcho = arrival is NormalizedChatItem.MessageBubble &&
                        arrival.isUser &&
                        (id.startsWith("local-") || recentSentMap.containsKey(arrival.content.trim()))
                    if (!isUserEcho && id !in unviewedArrivalIds) {
                        unviewedArrivalIds.add(id)
                    }
                }
            }
        }
    }

    val jumpThresholdPx = with(density) { 320.dp.toPx() }

    // Auto-scroll synchronously whenever pinned to bottom (IME pinning is isolated in ImePinToBottomEffect below)
    val bottomStreamingLength = (displayRowsReversed.firstOrNull() as? ChatRowModel.EntryRow)?.item?.let { bottomItem ->
        when (bottomItem) {
            is NormalizedChatItem.MessageBubble -> if (bottomItem.isStreaming) bottomItem.content.length else 0
            is NormalizedChatItem.ReasoningCard -> if (bottomItem.isStreaming) bottomItem.text.length else 0
            else -> 0
        }
    } ?: 0
    LaunchedEffect(
        displayRowsReversed.firstOrNull()?.key,
        bottomStreamingLength,
        effectiveIsRunning,
        initialScrollSettled
    ) {
        if (initialScrollSettled &&
            scrollModeState.value == ChatScrollMode.PINNED_BOTTOM &&
            !rowPointerActiveRef.get() &&
            !listState.isScrollInProgress &&
            (displayRowsReversed.isNotEmpty() || effectiveIsRunning) &&
            (listState.firstVisibleItemIndex != 0 || listState.firstVisibleItemScrollOffset != 0)
        ) {
            listState.scrollToItem(0, 0)
        }
    }
    LaunchedEffect(agentId, listState, initialScrollSettled) {
        if (!initialScrollSettled) return@LaunchedEffect
        snapshotFlow { !listState.canScrollBackward && !listState.isScrollInProgress }
            .distinctUntilChanged()
            .collect { atBottomIdle ->
                if (atBottomIdle && scrollModeState.value == ChatScrollMode.FREE) {
                    scrollModeState.value = ChatScrollMode.PINNED_BOTTOM
                    unviewedArrivalIds.clear()
                }
            }
    }
    val scrollPinNestedConnection = remember(agentId, listState) {
        object : NestedScrollConnection {
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                if (source == NestedScrollSource.UserInput && kotlin.math.abs(available.y) > 0.5f && !initialScrollSettled) {
                    userScrolledBeforeSettle = true
                    initialScrollSettled = true
                }
                if (source == NestedScrollSource.UserInput && available.y > 0.5f && listState.canScrollForward) {
                    scrollModeState.value = ChatScrollMode.FREE
                }
                return Offset.Zero
            }

            override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
                if (source == NestedScrollSource.UserInput && !listState.canScrollBackward) {
                    scrollModeState.value = ChatScrollMode.PINNED_BOTTOM
                    unviewedArrivalIds.clear()
                }
                return Offset.Zero
            }
        }
    }

    val allDeletableIds = remember(chatState.normalizedItems) {
        chatState.normalizedItems
            .filter { it.isDeletable && !it.entryId.startsWith("local-") }
            .map { it.entryId }
            .take(500)
    }

    val parentInAppLinkHandler = LocalInAppLinkHandler.current
    val suppressBubbleLongPress = remember { mutableStateOf(false) }
    val currentParentInAppLinkHandler by rememberUpdatedState(parentInAppLinkHandler)
    val currentOnOpenBotChat by rememberUpdatedState(onOpenBotChat)
    val currentOnOpenSkillDetail by rememberUpdatedState(onOpenSkillDetail)
    val currentOpenVoiceCall by rememberUpdatedState(openVoiceCall)
    val currentSendTextAndAttachments by rememberUpdatedState<(String, List<DraftAttachment>, String?) -> Unit> { text, atts, reply ->
        sendTextAndAttachments(text, atts, reply)
    }
    val currentJumpToEntry by rememberUpdatedState<suspend (String, Boolean) -> Unit> { id, pulse ->
        jumpToEntry(id, pulseHighlight = pulse)
    }
    val stableInAppLinkHandler = remember(agentId) {
        { url: String ->
            when (val route = classifyChatLinkRoute(url)) {
                is ChatLinkRoute.Bot -> {
                    RokBotHaptics.tick(hostView)
                    if (route.agentId != agentId) {
                        currentOnOpenBotChat(route.agentId)
                    }
                    true
                }
                is ChatLinkRoute.Canvas -> {
                    NativeActivityLauncher.launchCanvas(context, route.canvasId, null)
                    true
                }
                is ChatLinkRoute.Skill -> {
                    RokBotHaptics.tick(hostView)
                    currentOnOpenSkillDetail(route.agentId ?: agentId, route.skillId)
                    true
                }
                is ChatLinkRoute.MessageJump -> {
                    RokBotHaptics.tick(hostView)
                    scope.launch { currentJumpToEntry(route.entryId, true) }
                    true
                }
                is ChatLinkRoute.InAppOther -> {
                    RokBotHaptics.tick(hostView)
                    NativeActivityLauncher.launchSettingsDeepLink(context, route.url) ||
                        currentParentInAppLinkHandler?.invoke(route.url) == true
                }
                is ChatLinkRoute.ExternalWeb -> false
            }
        }
    }
    val stableLightboxActionBridge = remember(agentId) {
        LightboxActionBridge(
            onSendMessageAboutImage = { item, msg ->
                val label = item.caption?.takeIf { it.isNotBlank() } ?: item.name
                val prompt = if (label.isNotBlank()) {
                    trZh(isZh, "关于「$label」：$msg", "Regarding \"$label\": $msg")
                } else {
                    msg
                }
                currentSendTextAndAttachments(prompt, emptyList(), null)
            },
            onStartVoiceCall = { currentOpenVoiceCall() },
            onForwardImage = { item ->
                lightboxTarget = null
                forwardingImageItem = item
            }
        )
    }
    val stableFaviconFallbackFetcher = remember(repository) {
        val fn: suspend (String) -> String? = { url ->
            runCatching { repository.api.getLinkPreview(url).preview?.faviconDataUrl }.getOrNull()
        }
        fn
    }
    BotTintScope(agent = agent, enabled = homeState.botColorInChat) {
        CompositionLocalProvider(
            LocalChatFindHighlights provides findHighlights,
            LocalSuppressBubbleLongPress provides suppressBubbleLongPress,
            LocalInAppLinkHandler provides stableInAppLinkHandler,
            LocalLinkFaviconFallbackFetcher provides stableFaviconFallbackFetcher,
            LocalLightboxActionBridge provides stableLightboxActionBridge
        ) {
            val botTint = LocalBotTint.current
            val backSwipeAllowed = !isMultiSelect &&
                !showFindBar &&
                lightboxTarget == null &&
                longPressTarget == null &&
                !isVoiceSheetOpenHere
            val insideBackSwipe = LocalInsideBackSwipeContainer.current
            val backSwipeLock = LocalBackSwipeLock.current
            SideEffect {
                backSwipeLock?.suppressed = !backSwipeAllowed
            }

            @Composable
            fun ChatBackWrapper(body: @Composable () -> Unit) {
                if (insideBackSwipe) {
                    body()
                } else {
                    RokBotBackSwipeContainer(
                        onBack = onBack,
                        enabled = backSwipeAllowed,
                        hapticsEnabled = homeState.hapticsEnabled
                    ) {
                        body()
                    }
                }
            }

            val backdropScrimAlpha = animateFloatAsState(
                targetValue = if (longPressTarget != null) 1f else 0f,
                animationSpec = tween(220),
                label = "chat_backdrop_scrim"
            )
            var liftedItemKeyHeld by remember { mutableStateOf<String?>(null) }
            LaunchedEffect(longPressTarget?.itemKey) {
                val activeKey = longPressTarget?.itemKey
                if (activeKey != null) {
                    liftedItemKeyHeld = activeKey
                } else if (liftedItemKeyHeld != null) {
                    // 50ms source redraw hold prevents overlap flicker when overlay closes
                    delay(50L)
                    if (longPressTarget == null) {
                        liftedItemKeyHeld = null
                    }
                }
            }

            Box(modifier = Modifier.fillMaxSize()) {
            Box(modifier = Modifier.fillMaxSize()) {
            ChatBackWrapper {
                Scaffold(
                    containerColor = colors.bgPaper,
                    contentWindowInsets = WindowInsets(0, 0, 0, 0)
                ) { _ ->
                Column(
                    modifier = Modifier.fillMaxSize()
                ) {
                    val statusBarTop = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
                    val isTopBarFloating = !isMultiSelect
                    val activeVoiceNudge = homeState.voiceCallNudges[agentId]
                    val showVoiceNudgeBanner = !isMultiSelect && shouldShowVoiceCallNudge(
                        nudge = activeVoiceNudge,
                        currentAgentId = agentId,
                        isVoiceCallActiveForAgent = isVoiceCallActiveHere || localShowVoiceCall,
                        activeCallId = voiceCallController?.activeCallId
                    )
                    val floatingTopInset = (if (isTopBarFloating) statusBarTop + 64.dp else 0.dp) +
                        (if (isTopBarFloating && showFindBar) 56.dp else 0.dp) +
                        (if (isTopBarFloating && ttsState != null) 42.dp else 0.dp) +
                        (if (isTopBarFloating && showVoiceNudgeBanner) 48.dp else 0.dp)

                    @Composable
                    fun TopHeaderContent() {
                        if (!isMultiSelect) {
                            ChatTopBar(
                                agent = agent,
                                allAgents = homeState.agents,
                                gatewayUrl = gatewayUrl,
                                otherUnreadCount = otherUnreadCount,
                                isRunning = isRunning,
                                headerLivingState = headerLivingState,
                                taskCapsuleEnabled = taskCapsuleEnabled,
                                taskProgressSnapshot = taskProgressSnapshot,
                                activeToolName = activeToolName,
                                sessionProjection = sessionProjection,
                                showTaskPopover = showTaskProgressPopover,
                                onToggleTaskPopover = {
                                    RokBotHaptics.tick(hostView)
                                    showActivityPopover = false
                                    showTaskProgressPopover = !showTaskProgressPopover
                                },
                                onBack = dismissKeyboardAndBack,
                                onOpenDetail = { onOpenBotDetail(agentId) },
                                isVoiceCallActive = isVoiceCallActiveHere,
                                voiceCallController = voiceCallController,
                                onOpenMinimizedCall = {
                                    val callAgentId = voiceCallController?.activeAgent?.id
                                    if (!callAgentId.isNullOrBlank() && callAgentId != agentId) {
                                        onOpenBotChat(callAgentId)
                                    }
                                    voiceCallController?.expandSheet()
                                },
                                onOpenVoiceCall = {
                                    RokBotHaptics.tick(hostView)
                                    openVoiceCall()
                                }
                            )

                            AnimatedVisibility(visible = showFindBar) {
                                ChatFindBar(
                                    query = findQuery,
                                    onQueryChange = ::onFindQueryChanged,
                                    currentIndex = findCurrentIdx,
                                    totalMatches = findMatches.size,
                                    isSearchingOlder = findIsSearchingOlder,
                                    onStepPrevious = { stepFindMatch(+1) },
                                    onStepNext = { stepFindMatch(-1) },
                                    onClose = {
                                        showFindBar = false
                                        findQuery = ""
                                        findRemoteHits = emptyList()
                                        findJob?.cancel()
                                        keyboardController?.hide()
                                    }
                                )
                            }
                        }

                        if (voiceCallController == null) {
                            AnimatedVisibility(visible = localShowVoiceCall) {
                                VoiceCallOverlay(
                                    agent = agent,
                                    allAgents = homeState.agents,
                                    gatewayUrl = gatewayUrl,
                                    repository = repository,
                                    onDismiss = { localShowVoiceCall = false },
                                    onRegisterVoiceTurnSender = { sender -> voiceTurnSender = sender }
                                )
                            }
                        }

                        AnimatedVisibility(visible = ttsState != null) {
                            TtsSpeakingPill(
                                loading = ttsState == "loading",
                                paused = ttsState == "paused",
                                progress = ttsProgress,
                                onTogglePause = {
                                    RokBotHaptics.tick(hostView)
                                    pauseOrResumeTts()
                                },
                                onStop = {
                                    RokBotHaptics.tick(hostView)
                                    stopTts()
                                }
                            )
                        }

                        AnimatedVisibility(
                            visible = showVoiceNudgeBanner && activeVoiceNudge != null,
                            enter = expandVertically(
                                expandFrom = Alignment.Top,
                                animationSpec = RokBotMotion.dampedSpring()
                            ) + fadeIn(tween(180)),
                            exit = shrinkVertically(
                                shrinkTowards = Alignment.Top,
                                animationSpec = tween(160)
                            ) + fadeOut(tween(150))
                        ) {
                            activeVoiceNudge?.let { nudge ->
                                VoiceCallNudgePill(
                                    label = nudge.label ?: trZh(isZh, "加入语音通话", "Join Voice Call"),
                                    onJoin = {
                                        RokBotHaptics.confirm(hostView)
                                        repository.dismissVoiceCallNudge(agentId)
                                        openVoiceCall()
                                    },
                                    onDismiss = {
                                        RokBotHaptics.tick(hostView)
                                        repository.dismissVoiceCallNudge(agentId)
                                    }
                                )
                            }
                        }
                    }

                    if (isMultiSelect) {
                        MultiSelectTopBar(
                            selectedCount = selectedIds.size,
                            allSelected = allDeletableIds.isNotEmpty() && selectedIds.size >= allDeletableIds.size,
                            onCancel = {
                                isMultiSelect = false
                                selectedIds.clear()
                            },
                            onToggleSelectAll = {
                                if (selectedIds.size >= allDeletableIds.size && allDeletableIds.isNotEmpty()) {
                                    selectedIds.clear()
                                } else {
                                    selectedIds.clear()
                                    selectedIds.addAll(allDeletableIds)
                                }
                            },
                            onDeleteClick = {
                                if (selectedIds.isNotEmpty()) {
                                    pendingDeleteIds = selectedIds.toList()
                                    pendingDeletePreview = null
                                    pendingDeleteWasMultiSelect = true
                                    deleteError = null
                                }
                            }
                        )
                    }

                    // Transcript area (full-bleed immersive bottom behind transparent floating composer dock)
                    val tableDragLock = LocalTableHorizontalDragLock.current
    val suppressBubbleLongPress = LocalSuppressBubbleLongPress.current
                    val navBarBottom = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
                    var composerDockHeightPx by remember { mutableIntStateOf(0) }
                    var hasBottomActivityIndicator by remember(agentId) { mutableStateOf(false) }
                    val isSendingOrReceiving = effectiveIsRunning ||
                        hasStreamingEntry ||
                        chatState.normalizedItems.any { (it as? NormalizedChatItem.MessageBubble)?.localStatus == "sending" }

                    SubcomposeLayout(
                        modifier = Modifier
                            .weight(1f)
                            .fillMaxWidth()
                    ) { constraints ->
                        val looseConstraints = constraints.copy(minWidth = 0, minHeight = 0)
                        val dockPlaceables = subcompose("bottom_dock") {
                            if (!isMultiSelect) {
                                Box(modifier = Modifier.fillMaxWidth()) {
                                    Box(
                                        modifier = Modifier
                                            .matchParentSize()
                                            .background(
                                                Brush.verticalGradient(
                                                    colorStops = arrayOf(
                                                        0.0f to Color.Transparent,
                                                        0.18f to colors.bgPaper.copy(alpha = if (colors.isDark) 0.58f else 0.62f),
                                                        0.46f to colors.bgPaper.copy(alpha = if (colors.isDark) 0.88f else 0.90f),
                                                        0.74f to colors.bgPaper.copy(alpha = if (colors.isDark) 0.97f else 0.98f),
                                                        1.0f to colors.bgPaper
                                                    )
                                                )
                                            )
                                    )
                                    Column(modifier = Modifier.fillMaxWidth()) {
                                        PluginSlotHost(
                                            slotName = "chat.composer.actions",
                                            repository = repository,
                                            agentId = agentId,
                                            onInsertText = ::insertTextIntoComposer
                                        )
                                        ComposerBar(
                                            agent = agent,
                                            allAgents = homeState.agents,
                                            gatewayUrl = gatewayUrl,
                                            isRunning = effectiveIsRunning || hasStreamingEntry,
                                            textValue = textValue,
                                            onTextChange = ::onComposerTextChanged,
                                            quote = quoteState,
                                            onClearQuote = {
                                                quoteState = null
                                                triggerDraftSave()
                                            },
                                            onClickQuote = {
                                                quoteState?.entryId?.let { targetId ->
                                                    scope.launch { jumpToEntry(targetId) }
                                                }
                                            },
                                            connectionState = homeState.connectionState,
                                            onReconnect = { repository.reconnectNow() },
                                            isManualReconnecting = homeState.isManualReconnecting,
                                            reconnectError = homeState.reconnectErrorMessage,
                                            onOpenDiagnostics = onOpenDiagnostics,
                                            floatingOverlayState = composerFloatingOverlayState,
                                            editingState = editingState,
                                            onCancelEdit = {
                                                editingState = null
                                                textValue = TextFieldValue("")
                                            },
                                            onConfirmEdit = {
                                                val ed = editingState ?: return@ComposerBar
                                                val updatedContent = textValue.text.trim()
                                                if (updatedContent.isEmpty()) return@ComposerBar
                                                editingState = null
                                                textValue = TextFieldValue("")
                                                scope.launch {
                                                    runCatching {
                                                        repository.api.editMessage(agentId, ed.entryId, updatedContent, rerun = true)
                                                    }.onSuccess {
                                                        RokBotHaptics.confirm(hostView)
                                                        Toast.makeText(context, trZh(isZh, "消息已更新", "Message updated"), Toast.LENGTH_SHORT).show()
                                                        repository.openChat(agentId)
                                                    }.onFailure { err ->
                                                        RokBotHaptics.reject(hostView)
                                                        Toast.makeText(context, err.message ?: trZh(isZh, "编辑失败", "Edit failed"), Toast.LENGTH_SHORT).show()
                                                    }
                                                }
                                            },
                                            failedSends = failedSendsSummary,
                                            onRetryAllFailed = {
                                                val ids = chatState.normalizedItems
                                                    .filterIsInstance<NormalizedChatItem.MessageBubble>()
                                                    .filter { it.localStatus == "failed" }
                                                    .map { it.entryId }
                                                scope.launch {
                                                    ids.forEach { repository.retryFailedMessage(it) }
                                                }
                                            },
                                            onDiscardAllFailed = {
                                                val ids = chatState.normalizedItems
                                                    .filterIsInstance<NormalizedChatItem.MessageBubble>()
                                                    .filter { it.localStatus == "failed" }
                                                    .map { it.entryId }
                                                scope.launch {
                                                    ids.forEach { repository.discardFailedMessage(it) }
                                                }
                                            },
                                            onJumpToFailed = { entryId ->
                                                scope.launch { jumpToEntry(entryId) }
                                            },
                                            attachments = composerAttachments,
                                            onAddAttachment = { uri ->
                                                val itemId = UUID.randomUUID().toString()
                                                val initial = ComposerAttachmentItem(
                                                    id = itemId,
                                                    localUri = uri.toString(),
                                                    name = resolveAttachmentDisplayName(context, uri),
                                                    mimeType = runCatching { context.contentResolver.getType(uri) }.getOrNull()
                                                )
                                                composerAttachments.add(initial)
                                                startAttachmentUpload(itemId, uri)
                                            },
                                            onRemoveAttachment = { id ->
                                                uploadJobs.remove(id)?.cancel()
                                                composerAttachments.removeAll { it.id == id }
                                                triggerDraftSave()
                                            },
                                            onRetryAttachment = { id ->
                                                val idx = composerAttachments.indexOfFirst { it.id == id }
                                                if (idx >= 0) {
                                                    val att = composerAttachments[idx]
                                                    composerAttachments[idx] = att.copy(error = null, progress = 0f, committedPath = null)
                                                    startAttachmentUpload(id, Uri.parse(att.localUri))
                                                }
                                            },
                                            onPreviewImage = { src -> openGalleryAtSource(src) },
                                            onMarkupAttachment = { att ->
                                                markupTargetItem = att
                                            },
                                            onPreviewAttachment = { att ->
                                                if (att.isImageOrVideo) {
                                                    openGalleryFromItems(
                                                        listOf(
                                                            MediaLightboxItem(
                                                                source = att.localUri,
                                                                name = att.name,
                                                                mimeType = att.mimeType ?: if (att.isVideo) "video/mp4" else "image/png",
                                                                isVideo = att.isVideo,
                                                                durationMs = att.durationMs
                                                            )
                                                        ),
                                                        0
                                                    )
                                                } else {
                                                    stagedPreviewRef = AttachmentRef(
                                                        path = att.committedPath ?: att.localUri,
                                                        fileName = att.name,
                                                        mimeType = att.mimeType,
                                                        sizeBytes = att.size
                                                    )
                                                }
                                            },
                                            suggestions = chatState.suggestions,
                                            suggestionSettings = homeState.suggestionSettings,
                                            recentSentTexts = recentSentTexts,
                                            isSuggestionsLoading = chatState.isSuggestionsLoading,
                                            suggestionsDismissed = chatState.suggestionsDismissed,
                                            onDismissSuggestions = {
                                                val shown = buildList {
                                                    chatState.suggestions?.let { res ->
                                                        addAll(res.aiSuggestions)
                                                        addAll(res.frequentSuggestions)
                                                    }
                                                }.distinct()
                                                repository.dismissSuggestions(agentId, "$lastEntryId|${quoteState?.entryId.orEmpty()}")
                                                if (shown.isNotEmpty()) {
                                                    scope.launch { repository.api.postSuggestionFeedback(agentId, "dismiss", "", shown) }
                                                }
                                            },
                                            onTapSuggestionSend = { chip, isPhrase, shown ->
                                                inlineCompletion = ""
                                                activeCompletionFull = null
                                                val q = quoteState
                                                quoteState = null
                                                if (!isPhrase) {
                                                    scope.launch { repository.api.postSuggestionFeedback(agentId, "tap", chip, shown) }
                                                }
                                                sendTextAndAttachments(chip, emptyList(), q?.entryId)
                                            },
                                            onLongPressSuggestionInsert = { chip ->
                                                textValue = TextFieldValue(chip, TextRange(chip.length))
                                                triggerDraftSave()
                                                focusComposerIme()
                                            },
                                            onTapLocalMatchFill = { chip ->
                                                inlineCompletion = ""
                                                activeCompletionFull = null
                                                textValue = TextFieldValue(chip, TextRange(chip.length))
                                                triggerDraftSave()
                                            },
                                            inlineCompletion = inlineCompletion,
                                            onAcceptInlineCompletion = {
                                                if (inlineCompletion.isNotBlank()) {
                                                    val combined = textValue.text + inlineCompletion
                                                    acceptedCompletionFull = combined
                                                    inlineCompletion = ""
                                                    activeCompletionFull = null
                                                    textValue = TextFieldValue(combined, TextRange(combined.length))
                                                    triggerDraftSave()
                                                }
                                            },
                                            onDismissInlineCompletion = {
                                                dismissedCompletionDraft = textValue.text
                                                inlineCompletion = ""
                                                activeCompletionFull = null
                                                repository.api.cancelInlineCompletion()
                                            },
                                            onComposerFocused = {
                                                scope.launch { repository.refreshSuggestionSettingsIfStale() }
                                                val shouldFetch = shouldFetchSuggestionsOnFocus(
                                                    isRunning = effectiveIsRunning || hasStreamingEntry,
                                                    draftText = textValue.text,
                                                    isBackSwipePreview = isBackSwipePreview,
                                                    settingsEnabled = homeState.suggestionSettings.enabled,
                                                    aiEnabled = homeState.suggestionSettings.aiEnabled,
                                                    hasHistory = chatState.entries.isNotEmpty(),
                                                    suggestionsDismissed = chatState.suggestionsDismissed,
                                                    currentSuggestions = chatState.suggestions
                                                )
                                                if (shouldFetch) {
                                                    val quotes = quoteState?.let { listOf(it.entryId to it.excerpt) } ?: emptyList()
                                                    focusSuggestionJob?.cancel()
                                                    focusSuggestionJob = scope.launch {
                                                        repository.loadSuggestions(agentId, quotes = quotes, force = false, isPrefetch = false)
                                                        var busyRetries = 0
                                                        while (repository.chatState.value.suggestions?.source == "busy" && busyRetries < 6) {
                                                            busyRetries++
                                                            delay(2500L)
                                                            if (effectiveIsRunning || hasStreamingEntry) break
                                                            repository.loadSuggestions(agentId, quotes = quotes, force = false, isPrefetch = false)
                                                        }
                                                    }
                                                }
                                            },
                                            onSend = {
                                                val rawText = textValue.text.trim()
                                                val q = quoteState
                                                val sentAtts = currentDraftAttachments()
                                                textValue = TextFieldValue("")
                                                quoteState = null
                                                inlineCompletion = ""
                                                activeCompletionFull = null
                                                composerAttachments.clear()
                                                uploadJobs.values.forEach { it.cancel() }
                                                uploadJobs.clear()
                                                sendTextAndAttachments(rawText, sentAtts, q?.entryId)
                                            },
                                            onDirectSendText = { directText ->
                                                val q = quoteState
                                                textValue = TextFieldValue("")
                                                quoteState = null
                                                inlineCompletion = ""
                                                activeCompletionFull = null
                                                sendTextAndAttachments(directText, emptyList(), q?.entryId)
                                            },
                                            onStopRun = {
                                                scope.launch {
                                                    runCatching { repository.api.interruptAgentRun(agentId) }
                                                        .onFailure { err ->
                                                            Toast.makeText(context, err.message ?: trZh(isZh, "停止失败", "Stop failed"), Toast.LENGTH_SHORT).show()
                                                        }
                                                }
                                            },
                                            onOpenVoiceCall = openVoiceCall,
                                            focusRequester = focusRequester,
                                            repository = repository,
                                            imePaddingEnabled = !showFindBar,
                                            hasHistory = chatState.entries.isNotEmpty(),
                                            conversationTurnKey = "$lastEntryId|${quoteState?.entryId.orEmpty()}"
                                        )
                                    }
                                }
                            }
                        }.map { it.measure(looseConstraints) }

                        // Floating suggestions / mention / emoji overlay measured separately from bottom_dock
                        // so showing or hiding suggestions never alters measuredDockHeightPx or shifts LazyColumn.
                        val floatingOverlayPlaceables = subcompose("floating_overlay") {
                            if (!isMultiSelect) {
                                ComposerFloatingOverlayHost(
                                    state = composerFloatingOverlayState,
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(horizontal = 12.dp)
                                )
                            }
                        }.map { it.measure(looseConstraints) }

                        val measuredDockHeightPx = dockPlaceables.maxOfOrNull { it.height } ?: 0
                        if (composerDockHeightPx != measuredDockHeightPx) {
                            composerDockHeightPx = measuredDockHeightPx
                        }
                        val measuredDockHeightDp = with(density) { measuredDockHeightPx.toDp() }
                        val extraBottomClearanceDp = ChatTranscriptLayoutRules.FLOATING_BOTTOM_CLEARANCE_DP.dp

                        val transcriptPlaceables = subcompose("transcript") {
                            Box(
                                modifier = Modifier
                                    .fillMaxSize()
                                    .pointerInput(isMultiSelect, edgeExclusionPx, swipeController) {
                                    if (!isMultiSelect) {
                                        val activationPx = with(density) { 12.dp.toPx() }
                                        val verticalFailPx = with(density) { 12.dp.toPx() }
                                        awaitEachGesture {
                                            val down = awaitFirstDown(requireUnconsumed = false)
                                            if (down.position.x <= edgeExclusionPx ||
                                                down.position.x >= size.width - edgeExclusionPx ||
                                                (tableDragLock?.value == true)
                                            ) {
                                                return@awaitEachGesture
                                            }
                                            var totalDx = 0f
                                            var totalDy = 0f
                                            var peeking = false
                                            var peekDetentFired = false
                                            var rawPeek = 0f
                                            while (true) {
                                                val event = awaitPointerEvent()
                                                val change = event.changes.firstOrNull { it.id == down.id } ?: break
                                                if (!change.pressed) break
                                                if (tableDragLock?.value == true ||
                                                    swipeController.activeMode == TranscriptSwipeMode.RIGHT_QUOTE
                                                ) {
                                                    if (peeking) {
                                                        val start = swipeController.peekOffsetPx
                                                        swipeController.peekSettleJob?.cancel()
                                                        swipeController.peekSettleJob = scope.launch {
                                                            swipeController.peekSettleAnim.snapTo(start)
                                                            swipeController.peekSettleAnim.animateTo(0f, TranscriptSwipeSettleSpring) {
                                                                swipeController.peekOffsetPx = value
                                                            }
                                                        }
                                                    }
                                                    return@awaitEachGesture
                                                }
                                                if (!peeking && change.isConsumed) {
                                                    return@awaitEachGesture
                                                }
                                                val dx = change.position.x - change.previousPosition.x
                                                val dy = change.position.y - change.previousPosition.y
                                                if (!peeking) {
                                                    totalDx += dx
                                                    totalDy += dy
                                                    if (abs(totalDy) > verticalFailPx && abs(totalDy) >= abs(totalDx)) {
                                                        return@awaitEachGesture
                                                    }
                                                    if (totalDx > activationPx && totalDx > abs(totalDy)) {
                                                        return@awaitEachGesture
                                                    }
                                                    if (totalDx <= -activationPx && abs(totalDx) > abs(totalDy) * 1.35f) {
                                                        peeking = true
                                                        swipeController.activeMode = TranscriptSwipeMode.LEFT_PEEK
                                                        swipeController.peekSettleJob?.cancel()
                                                        if (homeState.hapticsEnabled) RokBotHaptics.tick(hostView)
                                                        change.consume()
                                                        rawPeek = (-totalDx - activationPx).coerceAtLeast(0f)
                                                        val peekPx = computeSwipePeekPx(rawPeek, density.density, maxPeekPx)
                                                        swipeController.peekOffsetPx = peekPx
                                                        if (!peekDetentFired && abs(peekPx) >= maxPeekPx * 0.65f) {
                                                            peekDetentFired = true
                                                            if (homeState.hapticsEnabled) RokBotHaptics.lightClick(hostView)
                                                        }
                                                    }
                                                } else {
                                                    change.consume()
                                                    rawPeek = (rawPeek - dx).coerceAtLeast(0f)
                                                    val peekPx = computeSwipePeekPx(rawPeek, density.density, maxPeekPx)
                                                    swipeController.peekOffsetPx = peekPx
                                                    if (!peekDetentFired && abs(peekPx) >= maxPeekPx * 0.65f) {
                                                        peekDetentFired = true
                                                        if (homeState.hapticsEnabled) RokBotHaptics.lightClick(hostView)
                                                    } else if (peekDetentFired && abs(peekPx) < maxPeekPx * 0.45f) {
                                                        peekDetentFired = false
                                                    }
                                                }
                                            }
                                            if (peeking) {
                                                swipeController.resetActiveMode()
                                                val start = swipeController.peekOffsetPx
                                                swipeController.peekSettleJob?.cancel()
                                                swipeController.peekSettleJob = scope.launch {
                                                    swipeController.peekSettleAnim.snapTo(start)
                                                    swipeController.peekSettleAnim.animateTo(0f, TranscriptSwipeSettleSpring) {
                                                        swipeController.peekOffsetPx = value
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            ) {
                                if (shouldShowInitialChatLoadingSpinner(
                                        chatAgentId = chatState.agentId,
                                        targetAgentId = agentId,
                                        isLoadingInitial = chatState.isLoadingInitial,
                                        hasLoadedServerWindow = chatState.hasLoadedServerWindow,
                                        openChatFinished = openChatFinished,
                                        displayRowsCount = displayRowsReversed.size
                                    )
                                ) {
                                    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                                        CircularProgressIndicator()
                                    }
                                } else {
                                    val isListScrollingState = remember(listState) {
                                        derivedStateOf { listState.isScrollInProgress }
                                    }
                                    val agentsAppearanceKey = remember(homeState.agents) {
                                        homeState.agents.map {
                                            AgentAppearanceSnapshot(
                                                id = it.id,
                                                name = it.name,
                                                avatarUrl = it.avatarUrl,
                                                avatarVersion = it.avatarVersion,
                                                avatarColor = it.avatarColor,
                                                avatarShape = it.avatarShape,
                                                avatarDataUrl = it.avatarDataUrl
                                            )
                                        }
                                    }
                                    val stableAgents = remember(agentsAppearanceKey) { homeState.agents }
                                    val hoistedMentionLookup = remember(agentsAppearanceKey) {
                                        AgentMentionLookup.fromAgents(stableAgents)
                                    }
                                    val currentAgentName by rememberUpdatedState(agent.name)
                                    val currentOpenAgentExchange by rememberUpdatedState(onOpenAgentExchange)
                                    val currentOpenBotChat by rememberUpdatedState(onOpenBotChat)
                                    val stableOnClickGroupMember = remember(agentId) {
                                        { memberBot: AgentSummary?, displayName: String ->
                                            RokBotHaptics.tick(hostView)
                                            activeGroupMemberTarget = memberBot to displayName
                                        }
                                    }
                                    val stableOnClickBotChip = remember(agentId) {
                                        { targetBot: AgentSummary ->
                                            RokBotHaptics.tick(hostView)
                                            if (targetBot.id != agentId) {
                                                currentOpenBotChat(targetBot.id)
                                            }
                                        }
                                    }
                                    val stableOnClickAgentAttribution = remember(agentId) {
                                        { peerId: String, peerBot: AgentSummary?, peerName: String ->
                                            RokBotHaptics.tick(hostView)
                                            val cb = currentOpenAgentExchange
                                            if (cb != null) {
                                                cb(agentId, peerId, peerName)
                                            } else {
                                                activeAgentExchangeTarget = Triple(peerId, peerBot, peerName)
                                            }
                                        }
                                    }
                                    val stableOnOpenVoiceReceipt = remember(agentId) {
                                        { receipt: NormalizedChatItem.VoiceCallReceipt ->
                                            RokBotHaptics.tick(hostView)
                                            activeVoiceReceipt = receipt
                                        }
                                    }
                                    val stableOnPointerActiveChange = remember {
                                        { active: Boolean -> rowPointerActiveRef.set(active) }
                                    }
                                    val stableIsListScrolling = remember(listState) {
                                        { listState.isScrollInProgress }
                                    }
                                    val stableListScrollAnchor = remember(listState) {
                                        { listState.firstVisibleItemIndex to listState.firstVisibleItemScrollOffset }
                                    }
                                    val stableOnOpenImage = remember(agentId) {
                                        { src: String -> openGalleryAtSource(src) }
                                    }
                                    val stableOnOpenImageGallery = remember(agentId) {
                                        { galleryItems: List<MediaLightboxItem>, localIdx: Int ->
                                            openGalleryFromItems(galleryItems, localIdx)
                                        }
                                    }
                                    val stableOnOpenComputer = remember(agentId, context) {
                                        { reqId: String? ->
                                            NativeActivityLauncher.launchComputerViewer(
                                                context = context,
                                                agentId = agentId,
                                                agentName = currentAgentName,
                                                interactive = true,
                                                handoffRequestId = reqId
                                            )
                                        }
                                    }
                                    CompositionLocalProvider(
                                        LocalChatListScrollingState provides isListScrollingState,
                                        LocalAgentMentionLookup provides hoistedMentionLookup
                                    ) {
                                    LazyColumn(
                                        state = listState,
                                        reverseLayout = true,
                                        modifier = Modifier
                                            .fillMaxSize()
                                            .graphicsLayer { alpha = effectiveTranscriptAlpha }
                                            .nestedScroll(scrollPinNestedConnection),
                                        contentPadding = PaddingValues(
                                            start = 14.dp,
                                            end = 14.dp,
                                            top = floatingTopInset + 10.dp,
                                            bottom = if (isMultiSelect) navBarBottom + 78.dp else measuredDockHeightDp + extraBottomClearanceDp
                                        ),
                                        verticalArrangement = Arrangement.spacedBy(0.dp)
                                    ) {
                                        item(key = "living_bot_activity_row", contentType = "living_bot_activity") {
                                            val isActivityCovered = longPressTarget != null ||
                                                lightboxTarget != null ||
                                                activeVoiceReceipt != null ||
                                                activeVoiceMemoTarget != null ||
                                                stagedPreviewRef != null ||
                                                forwardingImageItem != null ||
                                                forwardingTextPrompt != null
                                            ChatLivingActivityFooterSlot(
                                                agent = agent,
                                                allAgents = stableAgents,
                                                gatewayUrl = gatewayUrl,
                                                activeGroupMembers = activeGroupMembers,
                                                isRunning = effectiveIsRunning,
                                                hasStreamingEntry = hasStreamingEntry,
                                                tailUserFailed = tailUserFailed,
                                                hasPendingAction = hasPendingAction,
                                                hasTurnErrorTail = hasTurnErrorTail,
                                                activeSubagentSpawning = activeSubagentSpawning,
                                                activeToolName = activeToolName,
                                                isMultiSelect = isMultiSelect,
                                                isCovered = isActivityCovered || showActivityPopover || showTaskProgressPopover,
                                                hapticsEnabled = homeState.hapticsEnabled,
                                                onToggleActivityPopover = {
                                                    showTaskProgressPopover = false
                                                    showActivityPopover = !showActivityPopover
                                                },
                                                onVisibilityChange = { vis ->
                                                    hasBottomActivityIndicator = vis
                                                    if (!vis) showActivityPopover = false
                                                }
                                            )
                                        }

                                        itemsIndexed(
                                            items = displayRowsReversed,
                                            key = { _, row -> row.key },
                                            contentType = { _, row ->
                                                when (row) {
                                                    is ChatRowModel.TimestampHeader -> "timestamp_header"
                                                    is ChatRowModel.NewUnreadDivider -> "new_unread_divider"
                                                    is ChatRowModel.QueuedDivider -> "queued_divider"
                                                    is ChatRowModel.ApprovalStackRow -> "approval_stack"
                                                    is ChatRowModel.AgentCommRow -> "agent_comm"
                                                    is ChatRowModel.EntryRow -> when (val entry = row.item) {
                                                        is NormalizedChatItem.MessageBubble -> when {
                                                            entry.isUser -> "msg_user"
                                                            entry.attachments.isNotEmpty() -> "msg_assistant_media"
                                                            entry.content.contains("```") || entry.content.contains('|') || entry.content.contains("$$") || entry.content.contains("http") -> "msg_assistant_rich"
                                                            else -> "msg_assistant_text"
                                                        }
                                                        is NormalizedChatItem.UserAttachmentTile -> "user_attachment"
                                                        is NormalizedChatItem.ReasoningCard -> "reasoning"
                                                        is NormalizedChatItem.ToolGroup -> "tool_group"
                                                        is NormalizedChatItem.ApprovalCard -> "approval"
                                                        is NormalizedChatItem.FormCard -> "form"
                                                        is NormalizedChatItem.HandoffBanner -> "handoff"
                                                        is NormalizedChatItem.SubagentRow -> "subagent"
                                                        is NormalizedChatItem.CompactionDivider -> "compaction"
                                                        is NormalizedChatItem.TurnErrorChip -> "turn_error"
                                                        is NormalizedChatItem.VoiceCallReceipt -> "voice_call_receipt"
                                                        is NormalizedChatItem.RoutineSuggestionCard -> "routine_suggestion"
                                                        is NormalizedChatItem.RichCard -> "rich_card"
                                                        else -> "entry_other"
                                                    }
                                                }
                                            }
                                        ) { _, row ->
                                            when (row) {
                                                is ChatRowModel.TimestampHeader -> {
                                                    Box(
                                                        modifier = Modifier
                                                            .fillMaxWidth()
                                                            .padding(top = 22.dp, bottom = 16.dp),
                                                        contentAlignment = Alignment.Center
                                                    ) {
                                                        Text(
                                                            text = row.label,
                                                            color = colors.textMuted,
                                                            fontSize = 12.sp,
                                                            style = TextStyle(fontFeatureSettings = "tnum")
                                                        )
                                                    }
                                                }
                                                is ChatRowModel.NewUnreadDivider -> {
                                                    Row(
                                                        modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
                                                        verticalAlignment = Alignment.CenterVertically
                                                    ) {
                                                        HorizontalDivider(modifier = Modifier.weight(1f), thickness = 1.dp, color = colors.blueAccent)
                                                        Text(
                                                            text = tr("新消息", "NEW"),
                                                            color = colors.blueAccent,
                                                            fontSize = 11.sp,
                                                            fontWeight = FontWeight.Bold,
                                                            modifier = Modifier.padding(horizontal = 10.dp)
                                                        )
                                                        HorizontalDivider(modifier = Modifier.weight(1f), thickness = 1.dp, color = colors.blueAccent)
                                                    }
                                                }
                                                is ChatRowModel.QueuedDivider -> {
                                                    Row(
                                                        modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
                                                        verticalAlignment = Alignment.CenterVertically
                                                    ) {
                                                        HorizontalDivider(modifier = Modifier.weight(1f), thickness = 0.8.dp, color = colors.border)
                                                        Text(
                                                            text = tr("待发送队列", "queued"),
                                                            color = colors.textMuted,
                                                            fontSize = 11.sp,
                                                            fontWeight = FontWeight.Medium,
                                                            modifier = Modifier.padding(horizontal = 10.dp)
                                                        )
                                                        HorizontalDivider(modifier = Modifier.weight(1f), thickness = 0.8.dp, color = colors.border)
                                                    }
                                                }
                                                is ChatRowModel.AgentCommRow -> {
                                                    AgentCommEventRow(
                                                        peers = row.peers,
                                                        allAgents = stableAgents,
                                                        gatewayUrl = gatewayUrl,
                                                        messageCount = row.messageCount,
                                                        onClick = {
                                                            val peerBot = stableAgents.find { it.id == row.primaryPeerId }
                                                            stableOnClickAgentAttribution(row.primaryPeerId, peerBot, row.primaryPeerName)
                                                        },
                                                        modifier = Modifier.padding(vertical = 4.dp)
                                                    )
                                                }
                                                is ChatRowModel.ApprovalStackRow -> {
                                                    Box(
                                                        modifier = Modifier
                                                            .fillMaxWidth()
                                                            .padding(top = 18.dp)
                                                    ) {
                                                        ApprovalStackCard(
                                                            items = row.items,
                                                            onResolve = { card, decision, extra ->
                                                                withContext(Dispatchers.IO) {
                                                                    runCatching {
                                                                        repository.api.resolveApproval(
                                                                            agentId = agentId,
                                                                            entryId = card.entryId,
                                                                            approvalType = card.approvalType,
                                                                            decision = decision,
                                                                            extraPayload = extra,
                                                                            requestId = card.requestId
                                                                        )
                                                                        repository.markApprovalResolvedLocally(
                                                                            agentId = agentId,
                                                                            entryId = card.entryId,
                                                                            approvalType = card.approvalType,
                                                                            decision = decision
                                                                        )
                                                                        Unit
                                                                    }
                                                                }
                                                            },
                                                            onOpenComputer = { reqId ->
                                                                NativeActivityLauncher.launchComputerViewer(
                                                                    context = context,
                                                                    agentId = agentId,
                                                                    agentName = agent.name,
                                                                    interactive = true,
                                                                    handoffRequestId = reqId
                                                                )
                                                            }
                                                        )
                                                    }
                                                }
                                                is ChatRowModel.EntryRow -> {
                                                    val isLifted = longPressTarget?.itemKey == row.item.key ||
                                                        liftedItemKeyHeld == row.item.key
                                                    val quotedItem = (row.item as? NormalizedChatItem.MessageBubble)?.replyTo?.let { entryById[it] }
                                                    val quotedPreview = quotedItem?.let { extractItemCopyText(it).lineSequence().firstOrNull { l -> l.isNotBlank() }?.take(120) }
                                                    val quotedAuthor = (quotedItem as? NormalizedChatItem.MessageBubble)?.let { qb ->
                                                        if (qb.isUser) tr("你", "You")
                                                        else {
                                                            val liveName = qb.author?.id?.takeIf { it.isNotBlank() }
                                                                ?.let { aid -> homeState.agents.find { it.id == aid }?.name?.takeIf { it.isNotBlank() } }
                                                            liveName ?: qb.senderName?.takeIf { it.isNotBlank() } ?: qb.author?.name?.takeIf { it.isNotBlank() } ?: agent.name
                                                        }
                                                    }
                                                    val shouldAnimateArrival = animatedArrivalIds[row.item.entryId] == true
                                                    val reducedMotion = LocalReducedMotion.current
                                                    val animateEntrance = shouldAnimateArrival && !reducedMotion
                                                    val entranceOffsetPx = with(density) { 12.dp.toPx() }
                                                    val entranceModifier = if (animateEntrance) {
                                                        val entranceProgress = remember(row.key) { Animatable(0f) }
                                                        LaunchedEffect(row.key) {
                                                            entranceProgress.animateTo(
                                                                targetValue = 1f,
                                                                animationSpec = tween(
                                                                    durationMillis = 260,
                                                                    easing = CubicBezierEasing(0.33f, 1f, 0.68f, 1f)
                                                                )
                                                            )
                                                            animatedArrivalIds.remove(row.item.entryId)
                                                        }
                                                        Modifier.graphicsLayer {
                                                            val p = entranceProgress.value
                                                            val scale = 1f - (1f - p) * 0.011f
                                                            alpha = p
                                                            translationY = (1f - p) * entranceOffsetPx
                                                            scaleX = scale
                                                            scaleY = scale
                                                        }
                                                    } else {
                                                        Modifier
                                                    }
                                                    Box(
                                                        modifier = Modifier
                                                            .fillMaxWidth()
                                                            .padding(top = if (row.isSameRunAsPrev) 12.dp else 20.dp)
                                                            .then(entranceModifier)
                                                    ) {
                                                        TranscriptEntryRowWrapper(
                                                            item = row.item,
                                                            showGroupAuthor = row.showGroupAuthor,
                                                            isGroupChat = agent.isGroup,
                                                            allAgents = stableAgents,
                                                            agentId = agentId,
                                                            gatewayUrl = gatewayUrl,
                                                            repository = repository,
                                                            isMultiSelect = isMultiSelect,
                                                            isSelected = isMultiSelect && (row.item.entryId in selectedIds),
                                                            isLifted = isLifted,
                                                            isHighlighted = highlightEntryId != null && highlightEntryId == row.item.entryId,
                                                            currentUserId = currentUserId,
                                                            quotedPreview = quotedPreview,
                                                            quotedAuthor = quotedAuthor,
                                                            onClickQuote = {
                                                                val targetId = (row.item as? NormalizedChatItem.MessageBubble)?.replyTo
                                                                if (!targetId.isNullOrBlank()) {
                                                                    scope.launch { jumpToEntry(targetId) }
                                                                }
                                                            },
                                                            onClickGroupMember = stableOnClickGroupMember,
                                                            onClickBotChip = stableOnClickBotChip,
                                                            onClickAgentAttribution = stableOnClickAgentAttribution,
                                                            onOpenVoiceReceipt = stableOnOpenVoiceReceipt,
                                                            onOpenVoiceMemoTranscript = null,
                                                            onToggleReaction = { emoji -> toggleReaction(row.item.entryId, emoji) },
                                                            onDoubleTapLike = {
                                                                if (isReactable(row.item)) {
                                                                    RokBotHaptics.emojiPop(hostView)
                                                                    toggleReaction(row.item.entryId, "❤️")
                                                                }
                                                            },
                                                            onRetryTurn = { retryTurn(row.item) },
                                                            peekOffsetPx = 0f,
                                                            peekThresholdPx = peekThresholdPx,
                                                            swipeController = swipeController,
                                                            onPointerActiveChange = stableOnPointerActiveChange,
                                                            isListScrolling = stableIsListScrolling,
                                                            listScrollAnchor = stableListScrollAnchor,
                                                            timeZone = timeZone,
                                                            edgeExclusionPx = edgeExclusionPx,
                                                            hapticsEnabled = homeState.hapticsEnabled,
                                                            isSameRunAsPrev = row.isSameRunAsPrev,
                                                            isSameRunAsNext = row.isSameRunAsNext,
                                                            attributionPeersOverride = row.attributionPeersOverride,
                                                            suppressAttribution = row.suppressAttribution,
                                                            onToggleSelect = {
                                                                if (!row.item.isDeletable || row.item.entryId.startsWith("local-")) return@TranscriptEntryRowWrapper
                                                                if (row.item.entryId in selectedIds) {
                                                                    selectedIds.remove(row.item.entryId)
                                                                } else if (selectedIds.size >= 500) {
                                                                    Toast.makeText(context, trCtxToast(isZh), Toast.LENGTH_SHORT).show()
                                                                } else {
                                                                    selectedIds.add(row.item.entryId)
                                                                }
                                                            },
                                                            canLongPress = canLongPressItem(row.item),
                                                            onLongPress = { bounds ->
                                                                val isMultiImagePileOnly = (row.item as? NormalizedChatItem.MessageBubble)?.let { b ->
                                                                    b.content.isBlank() && b.attachments.count { isImageAttachment(it) } > 1
                                                                } == true
                                                                val targetShape = when (val chatItem = row.item) {
                                                                    is NormalizedChatItem.MessageBubble -> {
                                                                        val isVoiceMemoOnly = !chatItem.isUser && chatItem.voiceMemo &&
                                                                            chatItem.attachments.none { isImageAttachment(it) }
                                                                        if (isVoiceMemoOnly) RoundedCornerShape(26.dp)
                                                                        else computeBubbleShape(chatItem.isUser, row.isSameRunAsPrev, row.isSameRunAsNext)
                                                                    }
                                                                    is NormalizedChatItem.UserAttachmentTile -> {
                                                                        if (chatItem.voiceMemo) RoundedCornerShape(26.dp)
                                                                        else RoundedCornerShape(18.dp)
                                                                    }
                                                                    else -> RoundedCornerShape(20.dp)
                                                                }
                                                                longPressTarget = LongPressTarget(
                                                                    itemKey = row.item.key,
                                                                    entryId = row.item.entryId,
                                                                    isUser = (row.item as? NormalizedChatItem.MessageBubble)?.isUser
                                                                        ?: (row.item is NormalizedChatItem.UserAttachmentTile),
                                                                    screenBounds = bounds,
                                                                    reactable = isReactable(row.item),
                                                                    bubbleShape = targetShape,
                                                                    isSameRunAsPrev = row.isSameRunAsPrev,
                                                                    isSameRunAsNext = row.isSameRunAsNext,
                                                                    applyOuterShadow = !isMultiImagePileOnly
                                                                )
                                                            },
                                                            onSwipeQuote = {
                                                                val excerpt = resolveReplyExcerpt(row.item, isZh)
                                                                if (excerpt.isNotBlank()) {
                                                                    val b = row.item as? NormalizedChatItem.MessageBubble
                                                                    val author = when {
                                                                        b == null -> null
                                                                        b.isUser -> trZh(isZh, "你", "You")
                                                                        else -> {
                                                                            val liveName = b.author?.id?.takeIf { it.isNotBlank() }
                                                                                ?.let { aid -> stableAgents.find { it.id == aid }?.name?.takeIf { it.isNotBlank() } }
                                                                            liveName ?: b.senderName?.takeIf { it.isNotBlank() } ?: b.author?.name?.takeIf { it.isNotBlank() } ?: agent.name
                                                                        }
                                                                    }
                                                                    quoteState = QuoteState(row.item.entryId, excerpt, author)
                                                                    triggerDraftSave()
                                                                    focusComposerIme()
                                                                }
                                                            },
                                                            onRetryFailed = {
                                                                scope.launch { repository.retryFailedMessage(row.item.entryId) }
                                                            },
                                                            onOpenImage = stableOnOpenImage,
                                                            onOpenImageGallery = stableOnOpenImageGallery,
                                                            liftBridge = liftBridge,
                                                            onOpenComputer = stableOnOpenComputer
                                                        )
                                                    }
                                                }
                                            }
                                        }

                                        if (chatState.isLoadingOlder) {
                                            item(key = "loading_older_spinner") {
                                                Box(
                                                    modifier = Modifier.fillMaxWidth().padding(12.dp),
                                                    contentAlignment = Alignment.Center
                                                ) {
                                                    CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp)
                                                }
                                            }
                                        }
                                    }
                                    }
                                }
                            }
                        }.map { it.measure(constraints) }

                        val overlayPlaceables = subcompose("overlays") {
                            Box(modifier = Modifier.fillMaxSize()) {
                                ImePinToBottomEffect(
                                    scrollModeState = scrollModeState,
                                    initialScrollSettled = initialScrollSettled,
                                    isRowPointerActive = { rowPointerActiveRef.get() },
                                    hasRows = displayRowsReversed.isNotEmpty() || effectiveIsRunning,
                                    composerDockHeightPx = measuredDockHeightPx,
                                    listState = listState
                                )

                                // Floating Multi-Select Bottom Pill (`N selected | Copy | Forward | Select All / Clear | Cancel | Delete`)
                                androidx.compose.animation.AnimatedVisibility(
                                    visible = isMultiSelect,
                                    modifier = Modifier
                                        .align(Alignment.BottomCenter)
                                        .navigationBarsPadding()
                                        .padding(horizontal = 12.dp, vertical = 14.dp)
                                ) {
                                    MultiSelectBottomPill(
                                        selectedCount = selectedIds.size,
                                        allSelected = allDeletableIds.isNotEmpty() && selectedIds.size >= allDeletableIds.size,
                                        onToggleSelectAll = {
                                            if (selectedIds.size >= allDeletableIds.size && allDeletableIds.isNotEmpty()) {
                                                selectedIds.clear()
                                            } else {
                                                selectedIds.clear()
                                                selectedIds.addAll(allDeletableIds)
                                            }
                                        },
                                        onCopySelected = {
                                            val chosen = selectedIds.toSet()
                                            val combined = chatState.normalizedItems
                                                .filter { it.entryId in chosen }
                                                .mapNotNull { extractItemCopyText(it).takeIf { txt -> txt.isNotBlank() } }
                                                .joinToString("\n\n")
                                            if (combined.isNotBlank()) {
                                                copyToClipboard(context, combined)
                                                RokBotHaptics.confirm(hostView)
                                                Toast.makeText(
                                                    context,
                                                    trZh(isZh, "已复制 ${chosen.size} 条消息", "Copied ${chosen.size} messages"),
                                                    Toast.LENGTH_SHORT
                                                ).show()
                                                isMultiSelect = false
                                                selectedIds.clear()
                                            }
                                        },
                                        onForwardSelected = {
                                            val chosen = selectedIds.toSet()
                                            val combined = chatState.normalizedItems
                                                .filter { it.entryId in chosen }
                                                .mapNotNull { extractItemCopyText(it).takeIf { txt -> txt.isNotBlank() } }
                                                .joinToString("\n\n")
                                            if (combined.isNotBlank()) {
                                                forwardingTextPrompt = combined
                                            }
                                        },
                                        onCancel = {
                                            isMultiSelect = false
                                            selectedIds.clear()
                                        },
                                        onDelete = {
                                            if (selectedIds.isNotEmpty()) {
                                                pendingDeleteIds = selectedIds.toList()
                                                pendingDeletePreview = null
                                                pendingDeleteWasMultiSelect = true
                                                deleteError = null
                                            }
                                        }
                                    )
                                }

                                // Floating Task Progress Popover anchored beneath ChatTopBar
                                if (taskCapsuleEnabled && showTaskProgressPopover) {
                                    Box(
                                        modifier = Modifier
                                            .fillMaxSize()
                                            .clickable(
                                                interactionSource = remember { androidx.compose.foundation.interaction.MutableInteractionSource() },
                                                indication = null
                                            ) { showTaskProgressPopover = false }
                                    )
                                    FloatingTaskProgressPopover(
                                        agent = agent,
                                        isRunning = effectiveIsRunning,
                                        snapshot = taskProgressSnapshot,
                                        loading = loadingTaskProgress,
                                        projection = sessionProjection,
                                        activeToolName = activeToolName,
                                        actionBusy = activityActionBusy,
                                        onPlanDecision = { decision ->
                                            activityActionBusy = "plan-$decision"
                                            scope.launch {
                                                repository.api.resolvePlanMode(agentId, decision)
                                                repository.api.getSessionProjection(agentId)?.let { sessionProjection = it }
                                                activityActionBusy = null
                                            }
                                        },
                                        onGoalAction = { action ->
                                            activityActionBusy = "goal-$action"
                                            scope.launch {
                                                repository.api.controlAgentGoal(agentId, action)
                                                repository.api.getSessionProjection(agentId)?.let { sessionProjection = it }
                                                activityActionBusy = null
                                            }
                                        },
                                        onClose = { showTaskProgressPopover = false },
                                        onNudge = { kind ->
                                            RokBotHaptics.tick(hostView)
                                            scope.launch {
                                                val res = withContext(Dispatchers.IO) {
                                                    runCatching {
                                                        HostApiClient.nudgeAgentTask(
                                                            context,
                                                            agentId,
                                                            JSONObject().put("action", kind)
                                                        )
                                                    }
                                                }
                                                res.onSuccess {
                                                    Toast.makeText(
                                                        context,
                                                        if (kind == "resume") trZh(isZh, "已请求继续推进", "Requested resume")
                                                        else trZh(isZh, "已催看进度", "Asked for status update"),
                                                        Toast.LENGTH_SHORT
                                                    ).show()
                                                }.onFailure { err ->
                                                    Toast.makeText(context, err.message ?: trZh(isZh, "操作失败", "Failed"), Toast.LENGTH_SHORT).show()
                                                }
                                            }
                                        },
                                        onOpenFullTaskProgress = {
                                            showTaskProgressPopover = false
                                            NativeActivityLauncher.launchTaskProgress(context, agentId, agent.name)
                                        },
                                        modifier = Modifier
                                            .align(Alignment.TopEnd)
                                            .padding(top = statusBarTop + 64.dp, start = 36.dp, end = 14.dp)
                                    )
                                }

                                // Lightweight Desktop-parity Task Progress Popover triggered by tapping the bottom-left dynamic Bot
                                if (showActivityPopover && hasBottomActivityIndicator) {
                                    Box(
                                        modifier = Modifier
                                            .fillMaxSize()
                                            .clickable(
                                                interactionSource = remember { androidx.compose.foundation.interaction.MutableInteractionSource() },
                                                indication = null
                                            ) { showActivityPopover = false }
                                    )
                                    FloatingActivityProgressPopover(
                                        agent = agent,
                                        isRunning = effectiveIsRunning,
                                        projection = sessionProjection,
                                        activeToolName = activeToolName,
                                        actionBusy = activityActionBusy,
                                        onPlanDecision = { decision ->
                                            activityActionBusy = "plan-$decision"
                                            scope.launch {
                                                repository.api.resolvePlanMode(agentId, decision)
                                                repository.api.getSessionProjection(agentId)?.let { sessionProjection = it }
                                                activityActionBusy = null
                                            }
                                        },
                                        onGoalAction = { action ->
                                            activityActionBusy = "goal-$action"
                                            scope.launch {
                                                repository.api.controlAgentGoal(agentId, action)
                                                repository.api.getSessionProjection(agentId)?.let { sessionProjection = it }
                                                activityActionBusy = null
                                            }
                                        },
                                        modifier = Modifier
                                            .align(Alignment.BottomStart)
                                            .padding(
                                                bottom = measuredDockHeightDp.value.dp + 12.dp,
                                                start = 14.dp,
                                                end = 24.dp
                                            )
                                    )
                                }

                                // Immersive translucent PaperFade gradient header (messages scroll behind status bar & floating pills)
                                if (isTopBarFloating) {
                                    val headerFadeHeight = statusBarTop + 82.dp +
                                        (if (showFindBar) 56.dp else 0.dp) +
                                        (if (ttsState != null) 42.dp else 0.dp)
                                    Box(
                                        modifier = Modifier
                                            .align(Alignment.TopCenter)
                                            .fillMaxWidth()
                                            .height(headerFadeHeight)
                                            .background(
                                                Brush.verticalGradient(
                                                    colorStops = arrayOf(
                                                        0.0f to colors.bgPaper.copy(alpha = 0.88f),
                                                        0.42f to colors.bgPaper.copy(alpha = 0.52f),
                                                        0.78f to colors.bgPaper.copy(alpha = 0.14f),
                                                        1.0f to Color.Transparent
                                                    )
                                                )
                                            )
                                    )

                                    Column(
                                        modifier = Modifier
                                            .align(Alignment.TopCenter)
                                            .fillMaxWidth()
                                            .statusBarsPadding()
                                    ) {
                                        TopHeaderContent()
                                    }
                                }

                                // Top-floating "Jump to unread ↑" capsule pill when unread divider is above viewport
                                LaunchedEffect(lazyDividerIdx, listState, initialScrollSettled, hasSeenUnreadDivider) {
                                    if (!initialScrollSettled || hasSeenUnreadDivider || lazyDividerIdx < 0) return@LaunchedEffect
                                    snapshotFlow { listState.layoutInfo.visibleItemsInfo.lastOrNull()?.index }
                                        .collect { lastVisible ->
                                            if (lastVisible != null && lastVisible >= lazyDividerIdx) {
                                                hasSeenUnreadDivider = true
                                            }
                                        }
                                }
                                ChatJumpToUnreadPillSlot(
                                    lazyDividerIdx = lazyDividerIdx,
                                    listState = listState,
                                    isMultiSelect = isMultiSelect,
                                    showFindBar = showFindBar,
                                    hasSeenUnreadDivider = hasSeenUnreadDivider,
                                    initialScrollSettled = initialScrollSettled,
                                    floatingTopInset = floatingTopInset,
                                    onJumpToUnread = {
                                        if (homeState.hapticsEnabled) RokBotHaptics.lightClick(hostView)
                                        hasSeenUnreadDivider = true
                                        if (lazyDividerIdx >= 0) {
                                            val dividerOffset = computeUnreadDividerScrollOffset(
                                                viewportHeightPx = listState.layoutInfo.viewportSize.height,
                                                fallbackViewportHeightPx = fallbackChatViewportPx,
                                                topInsetPx = listState.layoutInfo.afterContentPadding,
                                                bottomInsetPx = listState.layoutInfo.beforeContentPadding
                                            )
                                            scrollModeState.value = resolveScrollModeAfterJumpToUnread()
                                            scope.launch { listState.animateScrollToItem(lazyDividerIdx, dividerOffset) }
                                        }
                                    },
                                    modifier = Modifier
                                        .align(Alignment.TopCenter)
                                        .zIndex(3f)
                                )

                                // Floating jump-to-bottom FAB kept outside bottom_dock so showing/hiding
                                // never changes LazyColumn contentPadding or triggers scroll jank; lifts
                                // smoothly above the floating suggestions strip when visible.
                                ChatJumpToBottomFabSlot(
                                    listState = listState,
                                    jumpThresholdPx = jumpThresholdPx,
                                    arrivalCount = unviewedArrivalIds.size,
                                    unreadCount = 0,
                                    isMultiSelect = isMultiSelect,
                                    isZh = isZh,
                                    measuredDockHeightDp = measuredDockHeightDp.value,
                                    hasFloatingOverlay = composerFloatingOverlayState.hasVisibleOverlay,
                                    onJumpToFirstArrival = {
                                        val visibleIdSet = extractTrackableVisibleArrivalIds(rowsState.value).toSet()
                                        val targetId = unviewedArrivalIds.firstOrNull { it in visibleIdSet }
                                        unviewedArrivalIds.clear()
                                        scope.launch {
                                            val jumped = targetId != null && jumpToEntry(targetId, pulseHighlight = true, allowLoadOlder = false)
                                            if (!jumped) {
                                                scrollModeState.value = ChatScrollMode.PINNED_BOTTOM
                                                listState.animateScrollToItem(0)
                                            }
                                        }
                                    },
                                    onJumpToBottom = {
                                        scrollModeState.value = ChatScrollMode.PINNED_BOTTOM
                                        unviewedArrivalIds.clear()
                                        scope.launch { listState.animateScrollToItem(0) }
                                    },
                                    modifier = Modifier
                                        .align(Alignment.BottomCenter)
                                        .zIndex(2f)
                                )
                            }
                        }.map { it.measure(constraints) }

                        layout(constraints.maxWidth, constraints.maxHeight) {
                            transcriptPlaceables.forEach { it.placeRelative(0, 0) }
                            overlayPlaceables.forEach { it.placeRelative(0, 0) }
                            dockPlaceables.forEach { placeable ->
                                placeable.placeRelative(0, constraints.maxHeight - placeable.height)
                            }
                            floatingOverlayPlaceables.forEach { placeable ->
                                placeable.placeRelative(
                                    0,
                                    (constraints.maxHeight - measuredDockHeightPx - placeable.height).coerceAtLeast(0)
                                )
                            }
                        }
                    }
                }
                }
            }
            } // end blur backdrop container

            val showBackdropScrim by remember {
                derivedStateOf { longPressTarget != null || backdropScrimAlpha.value > 0.005f }
            }
            if (showBackdropScrim) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .zIndex(55f)
                        .graphicsLayer { alpha = backdropScrimAlpha.value }
                        .background(
                            if (colors.isDark) Color.Black.copy(alpha = 0.56f)
                            else Color.Black.copy(alpha = 0.28f)
                        )
                )
            }

            // Flagship long-press overlay (`MessageLiftMenu`, inline for continuous hold-slide-release)
            longPressTarget?.let { target ->
                val liveItem = chatState.normalizedItems.firstOrNull { it.key == target.itemKey }
                if (liveItem == null) {
                    LaunchedEffect(target) {
                        liftBridge.reset()
                        longPressTarget = null
                    }
                } else {
                    val bubble = liveItem as? NormalizedChatItem.MessageBubble
                    val tile = liveItem as? NormalizedChatItem.UserAttachmentTile
                    val reacted = (bubble?.reactions ?: tile?.reactions)
                        ?.filterValues { currentUserId in it }
                        ?.keys
                        ?: emptySet()
                    Box(modifier = Modifier.fillMaxSize().zIndex(60f)) {
                    MessageLongPressOverlay(
                        target = target,
                        reactedEmojis = reacted,
                        actions = overlayActionsFor(liveItem),
                        onDismiss = {
                            liftBridge.reset()
                            longPressTarget = null
                        },
                        onReact = { emoji -> toggleReaction(liveItem.entryId, emoji) },
                        liftBridge = liftBridge,
                        inlineMode = true,
                        onAction = { actionId ->
                            when (actionId) {
                                OverlayActions.Copy.id -> {
                                    copyToClipboard(context, extractItemCopyText(liveItem))
                                    RokBotHaptics.confirm(hostView)
                                    Toast.makeText(context, if (isZh) "已复制" else "Copied", Toast.LENGTH_SHORT).show()
                                }
                                OverlayActions.CopyTable.id -> {
                                    val csv = bubble?.let { formatFirstMarkdownTable(it.content) }
                                    if (!csv.isNullOrBlank()) {
                                        copyToClipboard(context, csv)
                                        RokBotHaptics.confirm(hostView)
                                        Toast.makeText(context, trZh(isZh, "已复制表格", "Table copied"), Toast.LENGTH_SHORT).show()
                                    }
                                }
                                OverlayActions.CopyMarkdown.id -> {
                                    val md = bubble?.let { formatFirstMarkdownTableAsMarkdown(it.content) }
                                    if (!md.isNullOrBlank()) {
                                        copyToClipboard(context, md)
                                        RokBotHaptics.confirm(hostView)
                                        Toast.makeText(context, trZh(isZh, "已复制 Markdown", "Markdown copied"), Toast.LENGTH_SHORT).show()
                                    }
                                }
                                OverlayActions.CopyLink.id -> {
                                    val url = extractExternalUrls(extractItemCopyText(liveItem), maxCount = 1).firstOrNull()
                                    if (!url.isNullOrBlank()) {
                                        copyToClipboard(context, url)
                                        RokBotHaptics.confirm(hostView)
                                        Toast.makeText(context, if (isZh) "已复制链接" else "Link copied", Toast.LENGTH_SHORT).show()
                                    }
                                }
                                OverlayActions.SelectText.id -> {
                                    selectTextContent = extractItemCopyText(liveItem)
                                }
                                OverlayActions.OpenFullScreen.id -> {
                                    fullScreenMessageContent = extractItemCopyText(liveItem)
                                }
                                OverlayActions.CopyImage.id -> {
                                    val ref = firstMediaAttachment(liveItem)
                                    if (ref != null) {
                                        scope.launch {
                                            val resolved = resolveMediaBytes(ref)
                                            val ok = resolved != null && copyImageBytesToClipboard(context, resolved.first, ref.resolvedName)
                                            if (ok) {
                                                RokBotHaptics.confirm(hostView)
                                                Toast.makeText(context, trZh(isZh, "已复制图片", "Image copied"), Toast.LENGTH_SHORT).show()
                                            } else {
                                                RokBotHaptics.reject(hostView)
                                                Toast.makeText(context, trZh(isZh, "复制图片失败", "Failed to copy image"), Toast.LENGTH_SHORT).show()
                                            }
                                        }
                                    }
                                }
                                OverlayActions.SaveMedia.id -> {
                                    val ref = firstMediaAttachment(liveItem)
                                    if (ref != null) {
                                        scope.launch {
                                            val resolved = resolveMediaBytes(ref)
                                            val ok = resolved != null && saveMediaBytesToDevice(
                                                context,
                                                resolved.first,
                                                ref.resolvedName,
                                                resolved.second
                                            )
                                            if (ok) {
                                                RokBotHaptics.confirm(hostView)
                                                Toast.makeText(context, trZh(isZh, "已保存到相册/下载", "Saved to device"), Toast.LENGTH_SHORT).show()
                                            } else {
                                                RokBotHaptics.reject(hostView)
                                                Toast.makeText(context, trZh(isZh, "保存媒体失败", "Failed to save media"), Toast.LENGTH_SHORT).show()
                                            }
                                        }
                                    }
                                }
                                OverlayActions.Reply.id -> {
                                    val excerpt = resolveReplyExcerpt(liveItem, isZh)
                                    if (excerpt.isNotBlank()) {
                                        val author = when {
                                            bubble == null -> null
                                            bubble.isUser -> trZh(isZh, "你", "You")
                                            else -> {
                                                val liveName = bubble.author?.id?.takeIf { it.isNotBlank() }
                                                    ?.let { aid -> homeState.agents.find { it.id == aid }?.name?.takeIf { it.isNotBlank() } }
                                                liveName ?: bubble.senderName?.takeIf { it.isNotBlank() } ?: bubble.author?.name?.takeIf { it.isNotBlank() } ?: agent.name
                                            }
                                        }
                                        quoteState = QuoteState(liveItem.entryId, excerpt, author)
                                        triggerDraftSave()
                                        focusComposerIme()
                                    }
                                }
                                OverlayActions.MarkUnread.id -> {
                                    scope.launch {
                                        repository.markEntryUnread(agentId, liveItem.entryId)
                                            .onSuccess {
                                                RokBotHaptics.confirm(hostView)
                                                Toast.makeText(context, trZh(isZh, "已标为未读", "Marked as unread"), Toast.LENGTH_SHORT).show()
                                            }
                                            .onFailure { err ->
                                                RokBotHaptics.reject(hostView)
                                                Toast.makeText(context, err.message ?: trZh(isZh, "操作失败", "Failed"), Toast.LENGTH_SHORT).show()
                                            }
                                    }
                                }
                                OverlayActions.BranchThread.id -> {
                                    scope.launch {
                                        runCatching { repository.api.branchConversation(agentId, liveItem.entryId) }
                                            .onSuccess { res ->
                                                RokBotHaptics.confirm(hostView)
                                                val branchId = res.agent?.id?.takeIf { it.isNotBlank() }
                                                val branchedName = res.agent?.name?.takeIf { it.isNotBlank() }
                                                Toast.makeText(
                                                    context,
                                                    if (branchedName != null) trZh(isZh, "已创建分支对话：$branchedName", "Branched: $branchedName")
                                                    else trZh(isZh, "已创建分支对话", "Branch conversation created"),
                                                    Toast.LENGTH_SHORT
                                                ).show()
                                                if (branchId != null) {
                                                    onOpenBotChat(branchId)
                                                }
                                            }
                                            .onFailure { err ->
                                                RokBotHaptics.reject(hostView)
                                                Toast.makeText(context, err.message ?: trZh(isZh, "创建分支失败", "Branch failed"), Toast.LENGTH_SHORT).show()
                                            }
                                    }
                                }
                                OverlayActions.ReadAloud.id -> readAloud(extractItemCopyText(liveItem))
                                OverlayActions.Edit.id -> {
                                    if (bubble != null) {
                                        quoteState = null
                                        editingState = EditingMessageState(bubble.entryId, bubble.content)
                                        textValue = TextFieldValue(bubble.content, TextRange(bubble.content.length))
                                        focusComposerIme()
                                    }
                                }
                                OverlayActions.Resend.id -> {
                                    if (bubble != null && bubble.localStatus == "failed") {
                                        scope.launch { repository.retryFailedMessage(bubble.entryId) }
                                    }
                                }
                                OverlayActions.Regenerate.id -> {
                                    retryTurn(liveItem)
                                }
                                OverlayActions.CancelSend.id -> {
                                    scope.launch {
                                        val cancelled = repository.cancelOutboxItem(liveItem.entryId)
                                        RokBotHaptics.confirm(hostView)
                                        if (cancelled != null && cancelled.prompt.isNotBlank() && textValue.text.isBlank()) {
                                            textValue = TextFieldValue(cancelled.prompt, TextRange(cancelled.prompt.length))
                                        }
                                        Toast.makeText(context, trZh(isZh, "已取消发送", "Send cancelled"), Toast.LENGTH_SHORT).show()
                                    }
                                }
                                OverlayActions.Select.id -> {
                                    isMultiSelect = true
                                    selectedIds.clear()
                                    if (liveItem.isDeletable && !liveItem.entryId.startsWith("local-")) {
                                        selectedIds.add(liveItem.entryId)
                                    }
                                }
                                OverlayActions.Delete.id -> {
                                    if (liveItem.entryId.startsWith("local-")) {
                                        scope.launch { repository.discardFailedMessage(liveItem.entryId) }
                                        Toast.makeText(context, if (isZh) "已删除" else "Deleted", Toast.LENGTH_SHORT).show()
                                    } else {
                                        // Single delete opens confirmation directly with 72-char preview WITHOUT forcing multi-select!
                                        pendingDeleteIds = listOf(liveItem.entryId)
                                        pendingDeletePreview = extractItemCopyText(liveItem)
                                            .replace(Regex("\\s+"), " ")
                                            .trim()
                                            .take(72)
                                        pendingDeleteWasMultiSelect = false
                                        deleteError = null
                                    }
                                }
                            }
                        }
                    ) {
                        TranscriptItemBody(
                            item = liveItem,
                            showGroupAuthor = false,
                            isGroupChat = agent.isGroup,
                            allAgents = homeState.agents,
                            agentId = agentId,
                            gatewayUrl = gatewayUrl,
                            repository = repository,
                            currentUserId = currentUserId,
                            quotedPreview = null,
                            quotedAuthor = null,
                            onClickQuote = null,
                            onClickGroupMember = null,
                            onOpenVoiceReceipt = {},
                            onToggleReaction = null,
                            onRetryFailed = {},
                            onRetryTurn = {},
                            onOpenImage = {},
                            onOpenComputer = {},
                            showLinkPreviews = false,
                            isSameRunAsPrev = target.isSameRunAsPrev,
                            isSameRunAsNext = target.isSameRunAsNext,
                            suppressAttribution = true,
                            isLiftPreview = true
                        )
                    }
                    }
                }
            }

            stagedPreviewRef?.let { previewRef ->
                FilePreviewSheet(
                    ref = previewRef,
                    agentId = agentId,
                    repository = repository,
                    onDismiss = { stagedPreviewRef = null }
                )
            }

            // Single or Multi-Message Delete Confirmation Sheet (awaits API result before closing!)
            if (pendingDeleteIds.isNotEmpty()) {
                MessageDeleteConfirmSheet(
                    count = pendingDeleteIds.size,
                    previewSnippet = pendingDeletePreview,
                    isDeleting = deleteInFlight,
                    errorMessage = deleteError,
                    onDismiss = {
                        if (!deleteInFlight) {
                            pendingDeleteIds = emptyList()
                            pendingDeletePreview = null
                            deleteError = null
                        }
                    },
                    onConfirmDelete = {
                        if (deleteInFlight) return@MessageDeleteConfirmSheet
                        val toDelete = pendingDeleteIds.toList()
                        deleteInFlight = true
                        deleteError = null
                        scope.launch {
                            val res = repository.deleteMessages(agentId, toDelete)
                            deleteInFlight = false
                            res.onSuccess {
                                RokBotHaptics.confirm(hostView)
                                pendingDeleteIds = emptyList()
                                pendingDeletePreview = null
                                deleteError = null
                                if (pendingDeleteWasMultiSelect) {
                                    isMultiSelect = false
                                    selectedIds.clear()
                                }
                                Toast.makeText(
                                    context,
                                    if (toDelete.size == 1) trZh(isZh, "已删除消息", "Message deleted")
                                    else trZh(isZh, "已删除 ${toDelete.size} 条消息", "Deleted ${toDelete.size} messages"),
                                    Toast.LENGTH_SHORT
                                ).show()
                            }.onFailure { err ->
                                RokBotHaptics.reject(hostView)
                                deleteError = err.message ?: trZh(isZh, "删除失败，请重试", "Delete failed. Please try again.")
                            }
                        }
                    }
                )
            }

            // Playable Voice Call Transcript Sheet
            activeVoiceReceipt?.let { receipt ->
                VoiceCallTranscriptSheet(
                    agentId = agentId,
                    agentName = agent.name.ifBlank { agent.id },
                    receipt = receipt,
                    repository = repository,
                    onDismiss = { activeVoiceReceipt = null }
                )
            }

            // Tap-to-transcript Voice Memo Sheet
            activeVoiceMemoTarget?.let { memoTarget ->
                VoiceMemoTranscriptSheet(
                    target = memoTarget,
                    agentId = agentId,
                    repository = repository,
                    onDismiss = { activeVoiceMemoTarget = null }
                )
            }

            // Group Member Quick Action Sheet (`DM Bot`, `Mention @Bot`, `View Profile`)
            activeGroupMemberTarget?.let { (memberBot, displayName) ->
                val resolvedName = memberBot?.name?.takeIf { it.isNotBlank() } ?: displayName
                ModalBottomSheet(
                    onDismissRequest = { activeGroupMemberTarget = null },
                    containerColor = colors.bgHeader,
                    shape = RoundedCornerShape(topStart = RokBotRadius.sheet, topEnd = RokBotRadius.sheet)
                ) {
                    Column(modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            if (memberBot != null) {
                                AgentAvatar(
                                    agent = memberBot,
                                    allAgents = homeState.agents,
                                    gatewayUrl = gatewayUrl,
                                    size = 36.dp
                                )
                                Spacer(Modifier.width(10.dp))
                            }
                            Column(modifier = Modifier.weight(1f)) {
                                Text(resolvedName, color = colors.textPrimary, fontSize = 16.sp, fontWeight = FontWeight.Bold)
                                if (!memberBot?.title.isNullOrBlank()) {
                                    Text(memberBot!!.title, color = colors.textSecondary, fontSize = 12.5.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                }
                            }
                        }
                        Spacer(Modifier.height(8.dp))
                        InsetGroup {
                            InsetNavRow(
                                title = tr("提及 @$resolvedName", "Mention @$resolvedName"),
                                leadingIcon = Icons.Rounded.AlternateEmail,
                                onClick = {
                                    activeGroupMemberTarget = null
                                    val cur = textValue.text
                                    val prefix = if (cur.isEmpty() || cur.endsWith(" ") || cur.endsWith("\n")) cur else "$cur "
                                    val updated = "$prefix@$resolvedName "
                                    textValue = TextFieldValue(updated, TextRange(updated.length))
                                    focusComposerIme()
                                }
                            )
                            if (memberBot != null) {
                                InsetDivider()
                                InsetNavRow(
                                    title = tr("私聊 $resolvedName", "DM $resolvedName"),
                                    leadingIcon = Icons.Rounded.ChatBubbleOutline,
                                    onClick = {
                                        activeGroupMemberTarget = null
                                        onOpenBotChat(memberBot.id)
                                    }
                                )
                                InsetDivider()
                                InsetNavRow(
                                    title = tr("查看资料", "View Profile"),
                                    leadingIcon = Icons.Rounded.PersonOutline,
                                    onClick = {
                                        activeGroupMemberTarget = null
                                        onOpenBotDetail(memberBot.id)
                                    }
                                )
                            }
                        }
                        Spacer(Modifier.height(24.dp))
                    }
                }
            }

            // Inter-Bot Agent Exchange Sheet (`/api/getAgentExchange` with legacy transcript fallback)
            activeAgentExchangeTarget?.let { (peerId, peerBot, peerName) ->
                AgentExchangeSheet(
                    agentId = agentId,
                    peerAgentId = peerId,
                    peerAgent = peerBot ?: homeState.agents.find { it.id == peerId },
                    peerName = peerName,
                    allAgents = homeState.agents,
                    gatewayUrl = gatewayUrl,
                    repository = repository,
                    onOpenPeerChat = {
                        activeAgentExchangeTarget = null
                        if (peerId != agentId) {
                            onOpenBotChat(peerId)
                        }
                    },
                    onOpenBotChat = { targetId ->
                        activeAgentExchangeTarget = null
                        if (targetId != agentId) {
                            onOpenBotChat(targetId)
                        }
                    },
                    onDismiss = { activeAgentExchangeTarget = null }
                )
            }

            // Substring Text Selection Dialog (`Select text`)
            selectTextContent?.let { raw ->
                AlertDialog(
                    onDismissRequest = { selectTextContent = null },
                    containerColor = colors.bgCard,
                    title = { Text(tr("选择文本", "Select text"), color = colors.textPrimary, fontWeight = FontWeight.SemiBold) },
                    text = {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(max = 360.dp)
                                .verticalScroll(rememberScrollState())
                        ) {
                            SelectionContainer {
                                Text(
                                    text = raw,
                                    color = colors.textPrimary,
                                    fontSize = 15.sp,
                                    lineHeight = 22.sp
                                )
                            }
                        }
                    },
                    confirmButton = {
                        TextButton(onClick = {
                            copyToClipboard(context, raw)
                            RokBotHaptics.confirm(hostView)
                            selectTextContent = null
                            Toast.makeText(context, trZh(isZh, "已复制全文", "Copied all"), Toast.LENGTH_SHORT).show()
                        }) {
                            Text(tr("复制全部", "Copy all"), color = colors.blueAccent)
                        }
                    },
                    dismissButton = {
                        TextButton(onClick = { selectTextContent = null }) {
                            Text(tr("关闭", "Close"), color = colors.textSecondary)
                        }
                    }
                )
            }

            // Full-Screen Long Message Reader (`Open full screen`)
            fullScreenMessageContent?.let { raw ->
                ModalBottomSheet(
                    onDismissRequest = { fullScreenMessageContent = null },
                    containerColor = colors.bgPaper,
                    shape = RoundedCornerShape(topStart = RokBotRadius.sheet, topEnd = RokBotRadius.sheet)
                ) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .fillMaxHeight(0.88f)
                            .padding(horizontal = 18.dp)
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth().padding(bottom = 10.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = tr("全屏阅读", "Full screen"),
                                color = colors.textPrimary,
                                fontSize = 17.sp,
                                fontWeight = FontWeight.Bold,
                                modifier = Modifier.weight(1f)
                            )
                            TextButton(onClick = {
                                copyToClipboard(context, raw)
                                RokBotHaptics.confirm(hostView)
                                Toast.makeText(context, trZh(isZh, "已复制", "Copied"), Toast.LENGTH_SHORT).show()
                            }) {
                                Text(tr("复制", "Copy"), color = colors.blueAccent)
                            }
                        }
                        HorizontalDivider(thickness = RokBotSize.divider, color = colors.border)
                        Column(
                            modifier = Modifier
                                .weight(1f)
                                .verticalScroll(rememberScrollState())
                                .padding(vertical = 14.dp)
                        ) {
                            SelectionContainer {
                                RokBotMarkdown(
                                    content = raw,
                                    textColor = colors.textPrimary,
                                    isStreaming = false
                                )
                            }
                        }
                    }
                }
            }

            if (showStartFreshConfirm) {
                AlertDialog(
                    onDismissRequest = { showStartFreshConfirm = false },
                    containerColor = colors.bgCard,
                    title = { Text(tr("开始新对话？", "Start fresh conversation?"), color = colors.textPrimary) },
                    text = { Text(tr("将开启新的上下文窗口。", "Starts a fresh context session."), color = colors.textSecondary) },
                    confirmButton = {
                        TextButton(onClick = {
                            showStartFreshConfirm = false
                            scope.launch {
                                runCatching { repository.api.startFreshConversation(agentId) }
                                    .onSuccess {
                                        Toast.makeText(context, trZh(isZh, "已开始新对话", "Started a fresh conversation"), Toast.LENGTH_SHORT).show()
                                        repository.openChat(agentId)
                                    }
                                    .onFailure { err ->
                                        Toast.makeText(context, err.message ?: trZh(isZh, "操作失败", "Failed"), Toast.LENGTH_SHORT).show()
                                    }
                            }
                        }) {
                            Text(tr("确认", "Confirm"), color = colors.danger)
                        }
                    },
                    dismissButton = {
                        TextButton(onClick = { showStartFreshConfirm = false }) {
                            Text(tr("取消", "Cancel"), color = colors.textPrimary)
                        }
                    }
                )
            }

            lightboxTarget?.let { (items, idx) ->
                MediaLightboxDialog(
                    images = items,
                    initialIndex = idx,
                    onDismiss = { lightboxTarget = null }
                )
            }

            if (forwardingImageItem != null || forwardingTextPrompt != null) {
                ModalBottomSheet(
                    onDismissRequest = {
                        forwardingImageItem = null
                        forwardingTextPrompt = null
                    },
                    containerColor = colors.bgHeader,
                    shape = RoundedCornerShape(topStart = RokBotRadius.sheet, topEnd = RokBotRadius.sheet)
                ) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .navigationBarsPadding()
                            .padding(horizontal = 16.dp, vertical = 8.dp)
                    ) {
                        Text(
                            text = tr("转发到 Bot", "Forward to Bot"),
                            color = colors.textPrimary,
                            fontSize = 18.sp,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier.padding(bottom = 10.dp)
                        )
                        val candidates = homeState.agents.filter { !it.isHiddenFromSidebar }
                        InsetGroup {
                            candidates.take(12).forEachIndexed { idx, targetBot ->
                                if (idx > 0) InsetDivider()
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clickable {
                                            val img = forwardingImageItem
                                            val txt = forwardingTextPrompt
                                            val forwardPrompt = when {
                                                img != null -> {
                                                    val label = img.caption?.takeIf { it.isNotBlank() } ?: img.name
                                                    trZh(
                                                        isZh,
                                                        "转发图片「$label」：${img.source}",
                                                        "Forwarded image \"$label\": ${img.source}"
                                                    )
                                                }
                                                else -> txt.orEmpty()
                                            }
                                            forwardingImageItem = null
                                            forwardingTextPrompt = null
                                            isMultiSelect = false
                                            selectedIds.clear()
                                            if (forwardPrompt.isNotBlank()) {
                                                scope.launch {
                                                    runCatching { repository.sendMessage(targetBot.id, forwardPrompt, emptyList()) }
                                                        .onSuccess {
                                                            Toast.makeText(
                                                                context,
                                                                trZh(isZh, "已转发给 ${targetBot.name}", "Forwarded to ${targetBot.name}"),
                                                                Toast.LENGTH_SHORT
                                                            ).show()
                                                        }
                                                        .onFailure {
                                                            Toast.makeText(context, trZh(isZh, "转发失败", "Forward failed"), Toast.LENGTH_SHORT).show()
                                                        }
                                                }
                                            }
                                        }
                                        .padding(horizontal = 14.dp, vertical = 11.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    AgentAvatar(
                                        agent = targetBot,
                                        allAgents = homeState.agents,
                                        gatewayUrl = gatewayUrl,
                                        size = 36.dp
                                    )
                                    Spacer(Modifier.width(12.dp))
                                    Text(
                                        text = targetBot.name.ifBlank { targetBot.id },
                                        color = colors.textPrimary,
                                        fontSize = 15.sp,
                                        fontWeight = FontWeight.Medium,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.weight(1f)
                                    )
                                }
                            }
                        }
                        Spacer(Modifier.height(18.dp))
                    }
                }
            }
            } // close root Box for inline MessageLongPressOverlay
        }
    }

    activePluginSlashSheet?.let { (pluginId, title, widgetJson) ->
        PluginActionResultSheet(
            pluginId = pluginId,
            title = title,
            widgetJson = widgetJson,
            repository = repository,
            agentId = agentId,
            onInsertText = ::insertTextIntoComposer,
            onDismiss = { activePluginSlashSheet = null }
        )
    }

    markupTargetItem?.let { targetAtt ->
        val srcUri = runCatching { Uri.parse(targetAtt.localUri) }.getOrNull()
        if (srcUri != null) {
            ImageMarkupSheet(
                sourceUri = srcUri,
                onDismiss = { markupTargetItem = null },
                onApply = { editedUri ->
                    val idx = composerAttachments.indexOfFirst { it.id == targetAtt.id }
                    if (idx >= 0) {
                        uploadJobs.remove(targetAtt.id)?.cancel()
                        composerAttachments[idx] = targetAtt.copy(
                            localUri = editedUri.toString(),
                            mimeType = "image/png",
                            committedPath = null,
                            progress = 0f,
                            error = null
                        )
                        startAttachmentUpload(targetAtt.id, editedUri)
                        triggerDraftSave()
                    }
                    markupTargetItem = null
                }
            )
        }
    }
}

@Immutable
private data class AgentAppearanceSnapshot(
    val id: String,
    val name: String,
    val avatarUrl: String?,
    val avatarVersion: String?,
    val avatarColor: String,
    val avatarShape: String,
    val avatarDataUrl: String?
)

