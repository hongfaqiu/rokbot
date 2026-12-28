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

internal object ChatTranscriptLayoutRules {
    fun shouldInsertNewDividerBeforeItem(
        item: NormalizedChatItem,
        unreadAnchorEntryId: String?,
        initialLastViewedAt: Long,
        windowReachesBoundary: Boolean,
        alreadyInserted: Boolean
    ): Boolean {
        if (alreadyInserted) return false
        if (!unreadAnchorEntryId.isNullOrBlank()) {
            return item.entryId == unreadAnchorEntryId
        }
        if (!windowReachesBoundary || initialLastViewedAt <= 0L) return false
        val ts = item.timestampMs
        val isUserBubble = item is NormalizedChatItem.MessageBubble && item.isUser
        return ts > initialLastViewedAt && !isUserBubble
    }

    fun isQueuedOutboxItem(item: NormalizedChatItem): Boolean = when (item) {
        is NormalizedChatItem.MessageBubble -> item.localStatus == "queued"
        is NormalizedChatItem.UserAttachmentTile -> item.localStatus == "queued"
        else -> false
    }

    /**
     * Stable LazyColumn key across optimistic local outbox entry -> server-confirmed entry reconciliation,
     * preventing unmount/remount layout jumps on fast replies.
     */
    fun stableTranscriptRowKey(item: NormalizedChatItem): String = when (item) {
        is NormalizedChatItem.MessageBubble ->
            if (item.isUser && !item.clientNonce.isNullOrBlank()) "msg-nonce:${item.clientNonce}" else item.key
        is NormalizedChatItem.UserAttachmentTile ->
            if (!item.clientNonce.isNullOrBlank()) "uatt-nonce:${item.clientNonce}:${item.fileName}" else item.key
        else -> item.key
    }

    fun shouldCancelLongPress(
        localDisplacementPx: Float,
        windowDisplacementPx: Float,
        moveSlopPx: Float,
        isListScrolling: Boolean,
        anchorBefore: Pair<Int, Int>,
        anchorNow: Pair<Int, Int>,
        isPointerConsumed: Boolean,
        isSwipeActive: Boolean
    ): Boolean {
        if (isListScrolling || isPointerConsumed || isSwipeActive) return true
        if (anchorNow.first != anchorBefore.first || abs(anchorNow.second - anchorBefore.second) > 4) return true
        return localDisplacementPx > moveSlopPx || windowDisplacementPx > moveSlopPx
    }

    /**
     * Constant bottom clearance reserved above `bottom_dock` for the floating suggestions strip
     * (`36.dp` strip + `8.dp` breathing margin), matching Desktop's fixed `52px` transcript footer.
     * Because this clearance is invariant, toggling suggestions causes zero layout shift in any state.
     */
    const val FLOATING_BOTTOM_CLEARANCE_DP: Float = 44f

    /**
     * Normal conversation-flow height of `LivingBotActivityRow` (`28.dp` avatar + `6.dp` top +
     * `2.dp` bottom margin) when active directly above the reserved suggestions clearance.
     * Occupies `0.dp` when idle so the living Bot never shares or collides with the suggestions strip.
     */
    const val ACTIVITY_STATUS_SLOT_HEIGHT_DP: Float = 36f

    /** Total constant idle bottom reservation above `bottom_dock` (suggestions strip clearance only). */
    const val TOTAL_BOTTOM_RESERVED_DP: Float = FLOATING_BOTTOM_CLEARANCE_DP

    fun computeExtraBottomClearanceDp(
        hasFloatingOverlay: Boolean,
        isSendingOrReceiving: Boolean,
        hasActivityIndicator: Boolean = isSendingOrReceiving
    ): Float = FLOATING_BOTTOM_CLEARANCE_DP

    fun computeActivityFooterSlotHeightDp(
        isMultiSelect: Boolean,
        showActivityIndicator: Boolean
    ): Float = if (!isMultiSelect && showActivityIndicator) ACTIVITY_STATUS_SLOT_HEIGHT_DP else 0f

    fun computeJumpFabBottomPaddingDp(
        measuredDockHeightDp: Float,
        hasFloatingOverlay: Boolean
    ): Float = measuredDockHeightDp + if (hasFloatingOverlay) 44f else 12f
}

@Immutable
internal sealed interface ChatRowModel {
    val key: String

    @Immutable
    data class TimestampHeader(override val key: String, val label: String) : ChatRowModel
    @Immutable
    data class NewUnreadDivider(override val key: String = "new_divider") : ChatRowModel
    @Immutable
    data class QueuedDivider(override val key: String = "queued_divider") : ChatRowModel
    @Immutable
    data class ApprovalStackRow(
        override val key: String,
        val items: List<NormalizedChatItem.ApprovalCard>
    ) : ChatRowModel
    @Immutable
    data class AgentCommRow(
        override val key: String,
        val peers: List<AgentCommPeer>,
        val messageCount: Int,
        val primaryPeerId: String,
        val primaryPeerName: String,
        val timestampMs: Long
    ) : ChatRowModel
    @Immutable
    data class EntryRow(
        val item: NormalizedChatItem,
        val showGroupAuthor: Boolean,
        val isSameRunAsPrev: Boolean = false,
        val isSameRunAsNext: Boolean = false,
        val attributionPeersOverride: List<AgentCommPeer>? = null,
        val suppressAttribution: Boolean = false
    ) : ChatRowModel {
        override val key: String get() = ChatTranscriptLayoutRules.stableTranscriptRowKey(item)
    }
}

internal fun resolveLazyUnreadDividerIndex(rowsReversed: List<ChatRowModel>): Int {
    val idx = rowsReversed.indexOfFirst { it is ChatRowModel.NewUnreadDivider }
    return if (idx >= 0) idx + 1 else -1
}

/**
 * In a `reverseLayout = true` LazyColumn, scrollOffset = 0 anchors the unread divider flush with
 * the very bottom edge (hiding new messages off-screen underneath). A negative offset lifts it
 * upward into the upper-middle portion of the viewport so the divider and first unread message
 * are immediately visible without manual scrolling.
 */
internal fun computeUnreadDividerScrollOffset(
    viewportHeightPx: Int,
    fallbackViewportHeightPx: Int = 0,
    topInsetPx: Int = 0,
    bottomInsetPx: Int = 0
): Int {
    val effectiveH = if (viewportHeightPx > 0) viewportHeightPx else fallbackViewportHeightPx
    if (effectiveH <= 0) return 0
    return if (topInsetPx > 0 || bottomInsetPx > 0) {
        val usableH = (effectiveH - topInsetPx - bottomInsetPx).coerceAtLeast(0)
        -(usableH * 0.72f).toInt()
    } else {
        -(effectiveH * 0.64f).toInt()
    }
}

internal fun isUnreadDividerAboveViewport(
    lazyDividerIdx: Int,
    lastVisibleIndex: Int?,
    isMultiSelect: Boolean,
    showFindBar: Boolean
): Boolean {
    if (isMultiSelect || showFindBar || lazyDividerIdx < 0) return false
    val lastVisible = lastVisibleIndex ?: return false
    return lazyDividerIdx > lastVisible
}

internal fun computeExpectsUnreadAnchorOnEntry(
    agent: AgentSummary?,
    chatState: dev.rokbot.app.data.repo.ChatSessionState,
    agentId: String,
    initialJumpEntryId: String?
): Boolean {
    if (!initialJumpEntryId.isNullOrBlank()) return false
    if (chatState.agentId == agentId && !chatState.unreadAnchorEntryId.isNullOrBlank()) return true
    if (agent == null) return false
    return agent.hasUnread ||
        agent.unreadCount > 0 ||
        (agent.lastViewedAt > 0L && (agent.lastMessageAt ?: 0L) > agent.lastViewedAt && agent.lastMessageAuthorId != "user")
}

internal fun shouldShowJumpToUnreadPill(
    lazyDividerIdx: Int,
    lastVisibleIndex: Int?,
    isMultiSelect: Boolean,
    showFindBar: Boolean,
    hasSeenUnreadDivider: Boolean,
    initialScrollSettled: Boolean = true
): Boolean {
    if (!initialScrollSettled || hasSeenUnreadDivider) return false
    return isUnreadDividerAboveViewport(
        lazyDividerIdx = lazyDividerIdx,
        lastVisibleIndex = lastVisibleIndex,
        isMultiSelect = isMultiSelect,
        showFindBar = showFindBar
    )
}

internal fun shouldMaskTranscriptForInitialScroll(
    expectsUnreadAnchorOnEntry: Boolean,
    initialScrollSettled: Boolean,
    isBackSwipePreview: Boolean,
    hasShownNonEmptyTranscript: Boolean,
    displayRowsCount: Int,
    lazyDividerIdx: Int
): Boolean {
    if (isBackSwipePreview || !expectsUnreadAnchorOnEntry || initialScrollSettled || hasShownNonEmptyTranscript) {
        return false
    }
    return displayRowsCount > 0 && lazyDividerIdx > 0
}

internal fun shouldShowInitialChatLoadingSpinner(
    chatAgentId: String,
    targetAgentId: String,
    isLoadingInitial: Boolean,
    hasLoadedServerWindow: Boolean,
    openChatFinished: Boolean,
    displayRowsCount: Int
): Boolean {
    if (displayRowsCount > 0) return false
    return chatAgentId != targetAgentId || isLoadingInitial || (!hasLoadedServerWindow && !openChatFinished)
}

internal fun resolveScrollModeAfterJumpToUnread(): ChatScrollMode = ChatScrollMode.FREE

internal sealed interface ChatLinkRoute {
    data class Bot(val agentId: String) : ChatLinkRoute
    data class Canvas(val canvasId: String) : ChatLinkRoute
    data class Skill(val agentId: String?, val skillId: String) : ChatLinkRoute
    data class MessageJump(val entryId: String) : ChatLinkRoute
    data class InAppOther(val url: String) : ChatLinkRoute
    data class ExternalWeb(val url: String) : ChatLinkRoute
}

internal fun classifyChatLinkRoute(url: String): ChatLinkRoute {
    val targetAgentId = extractAgentIdFromDeepLink(url)
    if (!targetAgentId.isNullOrBlank()) return ChatLinkRoute.Bot(targetAgentId)
    val skillTarget = extractSkillLinkTarget(url)
    if (skillTarget != null) return ChatLinkRoute.Skill(skillTarget.agentId, skillTarget.skillId)
    val msgEntryId = extractSandMessageId(url)
    if (!msgEntryId.isNullOrBlank()) return ChatLinkRoute.MessageJump(msgEntryId)
    val canvasId = extractCanvasIdFromLink(url)
    if (!canvasId.isNullOrBlank()) return ChatLinkRoute.Canvas(canvasId)
    if (isInAppDeepLinkUrl(url)) return ChatLinkRoute.InAppOther(url)
    return ChatLinkRoute.ExternalWeb(url)
}

internal enum class TranscriptSwipeMode {
    NONE,
    LEFT_PEEK,
    RIGHT_QUOTE
}

internal val TranscriptSwipeSettleSpring = spring<Float>(
    stiffness = 300f,
    dampingRatio = 1f
)

internal fun computeSwipePeekPx(rawDragPx: Float, density: Float, maxPeekPx: Float): Float {
    val visualDp = chatRubberBandDp((rawDragPx / density).coerceAtLeast(0f), 68f).coerceAtMost(88f)
    return -(visualDp * density).coerceAtMost(maxPeekPx)
}

internal fun computeSwipeQuotePx(rawDragPx: Float, density: Float, maxQuotePx: Float): Float {
    val visualDp = chatRubberBandDp((rawDragPx / density).coerceAtLeast(0f), 34f)
    return (visualDp * density).coerceAtMost(maxQuotePx)
}

/**
 * Unified dual-direction swipe controller merging per-row right-swipe quote-reply (`34.dp` / `54.dp`)
 * and whole-transcript left-swipe `ClockLane` timestamp peek (`68.dp` / `88.dp`).
 */
@Stable
internal class TranscriptSwipeController {
    var activeMode by mutableStateOf(TranscriptSwipeMode.NONE)
    var activeQuoteRowKey by mutableStateOf<String?>(null)
    var peekOffsetPx by mutableFloatStateOf(0f)
    var quoteDragPx by mutableFloatStateOf(0f)
    val peekSettleAnim = Animatable(0f)
    val quoteSettleAnim = Animatable(0f)
    var peekSettleJob: Job? = null
    var quoteSettleJob: Job? = null

    fun quoteOffsetFor(rowKey: String): Float =
        if (activeQuoteRowKey == rowKey) quoteDragPx else 0f

    fun resetActiveMode() {
        activeMode = TranscriptSwipeMode.NONE
    }
}

@Composable
internal fun ImePinToBottomEffect(
    scrollModeState: State<ChatScrollMode>,
    initialScrollSettled: Boolean,
    isRowPointerActive: () -> Boolean,
    hasRows: Boolean,
    composerDockHeightPx: Int = 0,
    listState: androidx.compose.foundation.lazy.LazyListState
) {
    val density = LocalDensity.current
    val imeBottomPx = WindowInsets.ime.getBottom(density)
    LaunchedEffect(imeBottomPx, composerDockHeightPx, initialScrollSettled) {
        if (initialScrollSettled &&
            scrollModeState.value == ChatScrollMode.PINNED_BOTTOM &&
            !isRowPointerActive() &&
            !listState.isScrollInProgress &&
            hasRows &&
            (listState.firstVisibleItemIndex != 0 || listState.firstVisibleItemScrollOffset != 0)
        ) {
            listState.scrollToItem(0, 0)
        }
    }
}

@Composable
internal fun ChatJumpToUnreadPillSlot(
    lazyDividerIdx: Int,
    listState: androidx.compose.foundation.lazy.LazyListState,
    isMultiSelect: Boolean,
    showFindBar: Boolean,
    hasSeenUnreadDivider: Boolean,
    initialScrollSettled: Boolean,
    floatingTopInset: androidx.compose.ui.unit.Dp,
    onJumpToUnread: () -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = RokBotPalette
    val isUnreadDividerAbove by remember(
        lazyDividerIdx, listState, isMultiSelect, showFindBar,
        hasSeenUnreadDivider, initialScrollSettled
    ) {
        derivedStateOf {
            shouldShowJumpToUnreadPill(
                lazyDividerIdx = lazyDividerIdx,
                lastVisibleIndex = listState.layoutInfo.visibleItemsInfo.lastOrNull()?.index,
                isMultiSelect = isMultiSelect,
                showFindBar = showFindBar,
                hasSeenUnreadDivider = hasSeenUnreadDivider,
                initialScrollSettled = initialScrollSettled
            )
        }
    }
    AnimatedVisibility(
        visible = isUnreadDividerAbove,
        enter = fadeIn(tween(180)) + scaleIn(
            initialScale = 0.94f,
            animationSpec = RokBotMotion.dampedSpring()
        ),
        exit = fadeOut(tween(140)) + scaleOut(targetScale = 0.94f),
        modifier = modifier.padding(top = floatingTopInset + 8.dp)
    ) {
        Surface(
            onClick = onJumpToUnread,
            shape = RoundedCornerShape(RokBotRadius.pill),
            color = colors.bgCard.copy(alpha = 0.94f),
            border = BorderStroke(RokBotSize.border, colors.blueAccent.copy(alpha = 0.40f)),
            shadowElevation = 4.dp
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(5.dp)
            ) {
                Icon(
                    imageVector = Icons.Rounded.ArrowUpward,
                    contentDescription = null,
                    tint = colors.blueAccent,
                    modifier = Modifier.size(15.dp)
                )
                Text(
                    text = tr("跳到未读消息", "Jump to unread"),
                    color = colors.blueAccent,
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.SemiBold
                )
            }
        }
    }
}

/**
 * Extracts chronological IDs of rendered, user-visible arrival items from [displayRowsReversed].
 * Excludes non-rendered ToolGroups, reasoning/compaction metadata, subagent rows, and local echoes.
 */
internal fun extractTrackableVisibleArrivalIds(displayRowsReversed: List<ChatRowModel>): List<String> {
    val result = ArrayList<String>(displayRowsReversed.size)
    for (i in displayRowsReversed.indices.reversed()) {
        when (val row = displayRowsReversed[i]) {
            is ChatRowModel.ApprovalStackRow -> {
                row.items.firstOrNull()?.entryId?.takeIf { it.isNotBlank() }?.let { result.add(it) }
            }
            is ChatRowModel.EntryRow -> {
                val item = row.item
                val id = item.entryId
                if (id.isBlank()) continue
                val include = when (item) {
                    is NormalizedChatItem.MessageBubble -> !(item.isUser && id.startsWith("local-"))
                    is NormalizedChatItem.UserAttachmentTile -> !id.startsWith("local-")
                    is NormalizedChatItem.ApprovalCard,
                    is NormalizedChatItem.FormCard,
                    is NormalizedChatItem.HandoffBanner,
                    is NormalizedChatItem.TurnErrorChip,
                    is NormalizedChatItem.VoiceCallReceipt,
                    is NormalizedChatItem.RoutineSuggestionCard,
                    is NormalizedChatItem.RichCard -> true
                    is NormalizedChatItem.ToolGroup,
                    is NormalizedChatItem.ReasoningCard,
                    is NormalizedChatItem.CompactionDivider,
                    is NormalizedChatItem.SubagentRow -> false
                    else -> false
                }
                if (include) result.add(id)
            }
            else -> Unit
        }
    }
    return result
}

/**
 * Computes genuinely newly appended tail arrival IDs, ignoring any prepended older history.
 */
internal fun computeNewTailArrivals(
    visibleIdsChronological: List<String>,
    prevTailId: String?,
    knownIds: Set<String>
): List<String> {
    if (visibleIdsChronological.isEmpty()) return emptyList()
    if (prevTailId != null) {
        val prevIdx = visibleIdsChronological.lastIndexOf(prevTailId)
        if (prevIdx >= 0) {
            if (prevIdx >= visibleIdsChronological.lastIndex) return emptyList()
            return visibleIdsChronological
                .subList(prevIdx + 1, visibleIdsChronological.size)
                .filter { it !in knownIds }
        }
        // Tail was deleted or replaced; only treat items after the last known visible ID as new.
        val lastKnownIdx = visibleIdsChronological.indexOfLast { it in knownIds }
        if (lastKnownIdx < 0 || lastKnownIdx >= visibleIdsChronological.lastIndex) return emptyList()
        return visibleIdsChronological
            .subList(lastKnownIdx + 1, visibleIdsChronological.size)
            .filter { it !in knownIds }
    }
    return visibleIdsChronological.filter { it !in knownIds }
}

internal fun countActiveBackgroundWorkers(prog: ActiveProgress?): Int {
    if (prog == null) return 0
    val explicit = ((prog.runningWorkers ?: 0) + (prog.runningJobs ?: 0)).coerceAtLeast(0)
    val previewCount = prog.workersPreview.size
    val laneFallback = if (
        prog.phase.equals("working", ignoreCase = true) &&
        (prog.lane.equals("worker", ignoreCase = true) || prog.kind.equals("workers", ignoreCase = true))
    ) 1 else 0
    return maxOf(explicit, previewCount, laneFallback)
}

@Composable
internal fun ChatLivingActivityFooterSlot(
    agent: AgentSummary,
    allAgents: List<AgentSummary>,
    gatewayUrl: String?,
    activeGroupMembers: List<AgentSummary>,
    isRunning: Boolean,
    hasStreamingEntry: Boolean,
    tailUserFailed: Boolean,
    hasPendingAction: Boolean,
    hasTurnErrorTail: Boolean,
    activeSubagentSpawning: Boolean,
    activeToolName: String?,
    isMultiSelect: Boolean,
    isCovered: Boolean,
    hapticsEnabled: Boolean,
    onToggleActivityPopover: (() -> Unit)? = null,
    onVisibilityChange: (Boolean) -> Unit = {}
) {
    val pacingStateMachine = remember(agent.id) { BotActivityPacingStateMachine() }
    var pacingTickMs by remember(agent.id) { mutableLongStateOf(System.currentTimeMillis()) }
    val activeBgWorkers = countActiveBackgroundWorkers(agent.activeProgress)
    LaunchedEffect(
        agent.id,
        isRunning,
        agent.isComposingMessage,
        hasStreamingEntry,
        tailUserFailed,
        hasPendingAction,
        hasTurnErrorTail,
        activeSubagentSpawning,
        activeToolName,
        activeBgWorkers,
        agent.activeProgress
    ) {
        pacingTickMs = System.currentTimeMillis()
        while (isActive && (isRunning || agent.isComposingMessage || hasStreamingEntry || activeSubagentSpawning || activeBgWorkers > 0 || activeToolName != null)) {
            delay(250L)
            pacingTickMs = System.currentTimeMillis()
        }
    }
    val pacingOutput = remember(
        pacingTickMs,
        isRunning,
        agent.isComposingMessage,
        hasStreamingEntry,
        tailUserFailed,
        hasPendingAction,
        hasTurnErrorTail,
        activeSubagentSpawning,
        activeToolName,
        activeBgWorkers,
        agent.activeProgress
    ) {
        pacingStateMachine.step(
            BotActivityPacingStateMachine.Input(
                nowMs = pacingTickMs,
                isRunning = isRunning,
                isComposing = agent.isComposingMessage,
                hasStreamingEntry = hasStreamingEntry,
                tailUserFailed = tailUserFailed,
                hasPendingAction = hasPendingAction,
                hasTurnErrorTail = hasTurnErrorTail,
                activeSubagentSpawning = activeSubagentSpawning,
                activeToolName = activeToolName,
                activeProgressStep = agent.activeProgress?.currentStep,
                activeProgressPhase = agent.activeProgress?.phase,
                activeBackgroundWorkers = activeBgWorkers
            )
        )
    }
    val showActivityIndicator = pacingOutput.visible && !isMultiSelect
    val reducedMotion = LocalReducedMotion.current
    LaunchedEffect(showActivityIndicator) {
        onVisibilityChange(showActivityIndicator)
    }
    AnimatedVisibility(
        visible = showActivityIndicator,
        enter = if (reducedMotion) {
            fadeIn(tween(120))
        } else {
            expandVertically(
                expandFrom = Alignment.Top,
                animationSpec = tween(180, easing = CubicBezierEasing(0.2f, 0f, 0f, 1f))
            ) + fadeIn(tween(180))
        },
        exit = if (reducedMotion) {
            fadeOut(tween(100))
        } else {
            shrinkVertically(
                shrinkTowards = Alignment.Top,
                animationSpec = tween(160, easing = CubicBezierEasing(0.4f, 0f, 1f, 1f))
            ) + fadeOut(tween(140))
        }
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .defaultMinSize(minHeight = ChatTranscriptLayoutRules.ACTIVITY_STATUS_SLOT_HEIGHT_DP.dp),
            contentAlignment = Alignment.CenterStart
        ) {
            LivingBotActivityRow(
                agent = agent,
                allAgents = allAgents,
                gatewayUrl = gatewayUrl,
                activeGroupMembers = activeGroupMembers,
                expression = pacingOutput.expression,
                semanticLabel = pacingOutput.semanticLabel,
                elapsedMs = pacingOutput.elapsedMs,
                activeBgWorkers = activeBgWorkers,
                isRunning = isRunning,
                isCovered = isCovered,
                hapticsEnabled = hapticsEnabled,
                onToggleActivityPopover = onToggleActivityPopover
            )
        }
    }
}

internal data class JumpFabScrollSample(
    val firstVisibleIndex: Int,
    val firstVisibleOffsetPx: Int
)

/**
 * Tracks whether the chat jump-to-bottom FAB should float into view.
 * In a `reverseLayout = true` LazyColumn, increasing index/offset means scrolling UP toward older
 * history (hide FAB), while decreasing index/offset means scrolling DOWN toward newest messages
 * (show FAB while still scrolled past threshold).
 */
internal fun computeJumpFabScrollDownState(
    previous: JumpFabScrollSample,
    current: JumpFabScrollSample,
    avgItemHeightPx: Float,
    wasShowingOnScrollDown: Boolean,
    isScrolledPastThreshold: Boolean,
    hysteresisPx: Float = 16f
): Boolean {
    if (!isScrolledPastThreshold) return false
    val safeItemHeight = avgItemHeightPx.coerceAtLeast(1f)
    val deltaPx = ((current.firstVisibleIndex - previous.firstVisibleIndex) * safeItemHeight) +
        (current.firstVisibleOffsetPx - previous.firstVisibleOffsetPx)
    return when {
        deltaPx > hysteresisPx -> false
        deltaPx < -hysteresisPx -> true
        else -> wasShowingOnScrollDown
    }
}

@Composable
internal fun ChatJumpToBottomFabSlot(
    listState: androidx.compose.foundation.lazy.LazyListState,
    jumpThresholdPx: Float,
    arrivalCount: Int,
    unreadCount: Int,
    isMultiSelect: Boolean,
    isZh: Boolean,
    measuredDockHeightDp: Float,
    hasFloatingOverlay: Boolean,
    onJumpToFirstArrival: () -> Unit,
    onJumpToBottom: () -> Unit,
    modifier: Modifier = Modifier
) {
    val jumpFabBottomPad by animateDpAsState(
        targetValue = ChatTranscriptLayoutRules.computeJumpFabBottomPaddingDp(
            measuredDockHeightDp = measuredDockHeightDp,
            hasFloatingOverlay = hasFloatingOverlay
        ).dp,
        animationSpec = tween(170),
        label = "jump_fab_bottom_pad"
    )
    ChatJumpToBottomFab(
        listState = listState,
        jumpThresholdPx = jumpThresholdPx,
        arrivalCount = arrivalCount,
        unreadCount = unreadCount,
        isMultiSelect = isMultiSelect,
        isZh = isZh,
        onJumpToFirstArrival = onJumpToFirstArrival,
        onJumpToBottom = onJumpToBottom,
        modifier = modifier.padding(bottom = jumpFabBottomPad)
    )
}

@Composable
internal fun ChatJumpToBottomFab(
    listState: androidx.compose.foundation.lazy.LazyListState,
    jumpThresholdPx: Float,
    arrivalCount: Int,
    unreadCount: Int,
    isMultiSelect: Boolean,
    isZh: Boolean,
    onJumpToFirstArrival: () -> Unit,
    onJumpToBottom: () -> Unit,
    modifier: Modifier = Modifier
) {
    val isScrolledPastThreshold by remember(listState, jumpThresholdPx) {
        derivedStateOf {
            if (!listState.canScrollBackward) {
                false
            } else if (listState.firstVisibleItemIndex >= 3) {
                true
            } else if (listState.firstVisibleItemIndex == 0) {
                listState.firstVisibleItemScrollOffset > jumpThresholdPx
            } else {
                val layout = listState.layoutInfo
                val avgItemHeight = if (layout.visibleItemsInfo.isNotEmpty()) {
                    layout.visibleItemsInfo.sumOf { it.size }.toFloat() / layout.visibleItemsInfo.size
                } else {
                    0f
                }
                val estimatedOffsetPx = (listState.firstVisibleItemIndex * avgItemHeight) + listState.firstVisibleItemScrollOffset
                estimatedOffsetPx >= jumpThresholdPx
            }
        }
    }
    val visible = !isMultiSelect && (arrivalCount > 0 || isScrolledPastThreshold)
    BackUnreadButton(
        visible = visible,
        arrivalCount = arrivalCount,
        unreadCount = unreadCount,
        isZh = isZh,
        onJumpToFirstArrival = onJumpToFirstArrival,
        onJumpToBottom = onJumpToBottom,
        modifier = modifier
    )
}

internal fun computeCenteredJumpScrollOffset(
    viewportHeightPx: Int,
    itemHeightPx: Int
): Int {
    if (viewportHeightPx <= 0) return 0
    return -((viewportHeightPx - itemHeightPx.coerceAtLeast(0)) / 2).coerceAtLeast(0)
}

internal fun shouldConsumeNavJump(
    jumpEntryId: String?,
    jumpToken: String?,
    consumedToken: String?
): Boolean {
    if (jumpEntryId.isNullOrBlank()) return false
    val effectiveToken = jumpToken?.takeIf { it.isNotBlank() } ?: jumpEntryId
    return effectiveToken != consumedToken
}

