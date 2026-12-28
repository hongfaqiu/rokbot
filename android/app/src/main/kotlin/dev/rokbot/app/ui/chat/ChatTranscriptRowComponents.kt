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

@Composable
internal fun TranscriptEntryRowWrapper(
    item: NormalizedChatItem,
    showGroupAuthor: Boolean,
    isGroupChat: Boolean,
    allAgents: List<AgentSummary>,
    agentId: String,
    gatewayUrl: String?,
    repository: ChatRepository,
    isMultiSelect: Boolean,
    isSelected: Boolean,
    isLifted: Boolean,
    isHighlighted: Boolean,
    currentUserId: String,
    quotedPreview: String?,
    quotedAuthor: String?,
    onClickQuote: () -> Unit,
    onClickGroupMember: (AgentSummary?, String) -> Unit,
    onClickBotChip: (AgentSummary) -> Unit = {},
    onClickAgentAttribution: (String, AgentSummary?, String) -> Unit = { _, _, _ -> },
    onOpenVoiceReceipt: (NormalizedChatItem.VoiceCallReceipt) -> Unit,
    onOpenVoiceMemoTranscript: ((AttachmentRef, String?) -> Unit)? = null,
    onToggleReaction: (String) -> Unit,
    onDoubleTapLike: () -> Unit,
    onRetryTurn: () -> Unit,
    peekOffsetPx: Float,
    peekThresholdPx: Float,
    swipeController: TranscriptSwipeController? = null,
    onPointerActiveChange: (Boolean) -> Unit = {},
    isListScrolling: () -> Boolean = { false },
    listScrollAnchor: () -> Pair<Int, Int> = { 0 to 0 },
    timeZone: String?,
    edgeExclusionPx: Float,
    hapticsEnabled: Boolean,
    isSameRunAsPrev: Boolean = false,
    isSameRunAsNext: Boolean = false,
    attributionPeersOverride: List<AgentCommPeer>? = null,
    suppressAttribution: Boolean = false,
    onToggleSelect: () -> Unit,
    canLongPress: Boolean,
    onLongPress: (Rect) -> Unit,
    onSwipeQuote: () -> Unit,
    onRetryFailed: () -> Unit,
    onOpenImage: (String) -> Unit,
    onOpenImageGallery: ((List<MediaLightboxItem>, Int) -> Unit)? = null,
    liftBridge: LiftGestureBridge? = null,
    onOpenComputer: (String?) -> Unit
) {
    val colors = RokBotPalette
    val scope = rememberCoroutineScope()
    val view = LocalView.current
    val density = LocalDensity.current
    val viewConfiguration = LocalViewConfiguration.current
    val tableDragLock = LocalTableHorizontalDragLock.current
    val suppressBubbleLongPress = LocalSuppressBubbleLongPress.current
    var localQuoteDragPx by remember { mutableFloatStateOf(0f) }
    val localQuoteSettleAnim = if (swipeController == null) remember { Animatable(0f) } else null
    var localQuoteSettleJob by remember { mutableStateOf<Job?>(null) }
    val quoteCuePx = with(density) { 6.dp.toPx() }
    val quoteThresholdPx = with(density) { 34.dp.toPx() }
    val quoteMaxLimitPx = with(density) { 54.dp.toPx() }
    val latestItemKey by rememberUpdatedState(item.key)
    val latestIsDeletable by rememberUpdatedState(item.isDeletable)
    val latestTimestampMs by rememberUpdatedState(item.timestampMs)
    val readPeekOffsetPx: () -> Float = { swipeController?.peekOffsetPx ?: peekOffsetPx }
    val readQuoteOffsetPx: () -> Float = { swipeController?.quoteOffsetFor(latestItemKey) ?: localQuoteDragPx }
    val showPeekClock by remember(swipeController) {
        derivedStateOf { latestTimestampMs > 0L && readPeekOffsetPx() < -4f }
    }
    val showQuoteBadge by remember(swipeController, quoteCuePx) {
        derivedStateOf { readQuoteOffsetPx() > quoteCuePx }
    }
    val quotePastThreshold by remember(swipeController, quoteThresholdPx) {
        derivedStateOf { readQuoteOffsetPx() >= quoteThresholdPx }
    }
    var pressed by remember { mutableStateOf(false) }
    val coordsHolder = remember {
        object {
            var content: LayoutCoordinates? = null
            var bubble: LayoutCoordinates? = null
            var row: LayoutCoordinates? = null
        }
    }
    var lastTapUpTimeMs by remember { mutableLongStateOf(0L) }
    var lastTapUpPos by remember { mutableStateOf(Offset.Zero) }
    val latestCanLongPress by rememberUpdatedState(canLongPress)
    val latestOnLongPress by rememberUpdatedState(onLongPress)
    val latestOnDoubleTapLike by rememberUpdatedState(onDoubleTapLike)
    val latestOnSwipeQuote by rememberUpdatedState(onSwipeQuote)
    val latestOnPointerActiveChange by rememberUpdatedState(onPointerActiveChange)
    val latestIsListScrolling by rememberUpdatedState(isListScrolling)
    val latestListScrollAnchor by rememberUpdatedState(listScrollAnchor)
    val isUserDirection = (item as? NormalizedChatItem.MessageBubble)?.isUser
        ?: (item is NormalizedChatItem.UserAttachmentTile)

    val pulseScaleAnim = if (isHighlighted) remember(item.key) { Animatable(1f) } else null
    if (isHighlighted && pulseScaleAnim != null) {
        LaunchedEffect(isHighlighted) {
            delay(280L)
            pulseScaleAnim.animateTo(1.02f, tween(durationMillis = 150))
            pulseScaleAnim.animateTo(1.0f, tween(durationMillis = 1200))
        }
    }

    var hasBeenPressed by remember { mutableStateOf(false) }
    val bubblePressAnim = if (hasBeenPressed) remember { Animatable(0f) } else null
    if (bubblePressAnim != null) {
        LaunchedEffect(pressed) {
            if (pressed || bubblePressAnim.value > 0f) {
                bubblePressAnim.animateTo(
                    targetValue = if (pressed) 1f else 0f,
                    animationSpec = tween(durationMillis = 90)
                )
            }
        }
    }
    val bubbleModifier = Modifier
        .onPlaced { coordsHolder.bubble = it }
        .graphicsLayer {
            val press = bubblePressAnim?.value ?: 0f
            val pulse = pulseScaleAnim?.value ?: 1f
            val combinedScale = (1f - 0.03f * press) * pulse
            scaleX = combinedScale
            scaleY = combinedScale
            transformOrigin = TransformOrigin(if (isUserDirection) 1f else 0f, 0.5f)
            alpha = 1f - 0.15f * press
        }
    val highlightColor = if (isHighlighted) {
        animateColorAsState(
            targetValue = colors.blueAccent.copy(alpha = if (colors.isDark) 0.22f else 0.12f),
            animationSpec = androidx.compose.animation.core.tween(320),
            label = "search_highlight"
        ).value
    } else {
        Color.Transparent
    }

    val rowSelectable = item.isDeletable && !item.entryId.startsWith("local-")

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .onPlaced { coordsHolder.row = it }
            .then(
                if (isHighlighted || highlightColor != Color.Transparent) {
                    Modifier
                        .clip(RoundedCornerShape(14.dp))
                        .background(highlightColor)
                } else {
                    Modifier
                }
            )
            .graphicsLayer {
                alpha = if (isLifted) 0f else 1f
            }
    ) {
        if (showPeekClock) {
            val clockText = remember(item.timestampMs, timeZone) {
                TimeFormatter.formatClock(item.timestampMs, timeZone)
            }
            Text(
                text = clockText,
                color = colors.textMuted,
                fontSize = 12.sp,
                style = TextStyle(fontFeatureSettings = "tnum"),
                modifier = Modifier
                    .align(Alignment.CenterEnd)
                    .padding(end = 4.dp)
                    .graphicsLayer {
                        val peekProgress = (-readPeekOffsetPx() / peekThresholdPx.coerceAtLeast(1f)).coerceIn(0f, 1f)
                        translationX = (1f - peekProgress) * peekThresholdPx * 0.45f
                        alpha = peekProgress
                    }
            )
        }

        if (showQuoteBadge) {
            Surface(
                shape = CircleShape,
                color = if (quotePastThreshold) colors.blueAccent else colors.bgSurface2,
                modifier = Modifier
                    .align(Alignment.CenterStart)
                    .padding(start = 4.dp)
                    .size(28.dp)
                    .graphicsLayer {
                        val q = readQuoteOffsetPx()
                        val progress = ((q - quoteCuePx) / (quoteThresholdPx - quoteCuePx).coerceAtLeast(1f)).coerceIn(0f, 1f)
                        val replyScale = 0.4f + 0.6f * progress
                        scaleX = replyScale
                        scaleY = replyScale
                        alpha = progress
                    }
            ) {
                Box(contentAlignment = Alignment.Center) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Rounded.Reply,
                        contentDescription = null,
                        tint = if (quotePastThreshold) Color.White else colors.textSecondary,
                        modifier = Modifier.size(16.dp)
                    )
                }
            }
        }

        Row(
            modifier = Modifier
                .graphicsLayer { translationX = readPeekOffsetPx() + readQuoteOffsetPx() }
                .fillMaxWidth()
                .alpha(if (isMultiSelect && !rowSelectable) 0.4f else 1f)
                .then(
                    if (isMultiSelect) {
                        Modifier.clickable(enabled = rowSelectable, onClick = onToggleSelect)
                    } else {
                        Modifier
                            .pointerInput(edgeExclusionPx, hapticsEnabled, swipeController) {
                                val activationPx = with(density) { 14.dp.toPx() }
                                val verticalFailPx = with(density) { 10.dp.toPx() }
                                fun setQuoteOffset(px: Float) {
                                    if (swipeController != null) {
                                        swipeController.activeQuoteRowKey = latestItemKey
                                        swipeController.quoteDragPx = px
                                    } else {
                                        localQuoteDragPx = px
                                    }
                                }
                                fun settleQuoteOffset() {
                                    val activeKey = latestItemKey
                                    val start = if (swipeController != null) swipeController.quoteOffsetFor(activeKey) else localQuoteDragPx
                                    if (swipeController != null) {
                                        swipeController.resetActiveMode()
                                        swipeController.quoteSettleJob?.cancel()
                                        swipeController.quoteSettleJob = scope.launch {
                                            swipeController.quoteSettleAnim.snapTo(start)
                                            swipeController.quoteSettleAnim.animateTo(0f, TranscriptSwipeSettleSpring) {
                                                swipeController.quoteDragPx = value
                                            }
                                            if (swipeController.activeQuoteRowKey == activeKey) {
                                                swipeController.activeQuoteRowKey = null
                                            }
                                        }
                                    } else {
                                        localQuoteSettleJob?.cancel()
                                        localQuoteSettleJob = scope.launch {
                                            val anim = localQuoteSettleAnim ?: return@launch
                                            anim.snapTo(start)
                                            anim.animateTo(0f, TranscriptSwipeSettleSpring) {
                                                localQuoteDragPx = value
                                            }
                                        }
                                    }
                                }
                                awaitEachGesture {
                                    val down = awaitFirstDown(requireUnconsumed = false)
                                    if (!latestIsDeletable ||
                                        down.position.x <= edgeExclusionPx ||
                                        down.position.x >= size.width - edgeExclusionPx ||
                                        (tableDragLock?.value == true)
                                    ) {
                                        return@awaitEachGesture
                                    }
                                    var totalDx = 0f
                                    var totalDy = 0f
                                    var draggingRight = false
                                    var rawDrag = 0f
                                    var detentFired = false
                                    while (true) {
                                        val event = awaitPointerEvent()
                                        val change = event.changes.firstOrNull { it.id == down.id } ?: break
                                        if (!change.pressed) break
                                        if (tableDragLock?.value == true ||
                                            swipeController?.activeMode == TranscriptSwipeMode.LEFT_PEEK
                                        ) {
                                            if (draggingRight) settleQuoteOffset()
                                            return@awaitEachGesture
                                        }
                                        val dx = change.position.x - change.previousPosition.x
                                        val dy = change.position.y - change.previousPosition.y
                                        if (!draggingRight) {
                                            totalDx += dx
                                            totalDy += dy
                                            if (abs(totalDy) > verticalFailPx && abs(totalDy) >= abs(totalDx)) {
                                                return@awaitEachGesture
                                            }
                                            if (totalDx < -activationPx && abs(totalDx) > abs(totalDy)) {
                                                return@awaitEachGesture
                                            }
                                            if (totalDx >= activationPx && abs(totalDx) > abs(totalDy) * 1.35f) {
                                                draggingRight = true
                                                swipeController?.activeMode = TranscriptSwipeMode.RIGHT_QUOTE
                                                swipeController?.quoteSettleJob?.cancel()
                                                localQuoteSettleJob?.cancel()
                                                pressed = false
                                                if (hapticsEnabled) RokBotHaptics.tick(view)
                                                change.consume()
                                                rawDrag = (totalDx - activationPx).coerceAtLeast(0f)
                                                val visual = computeSwipeQuotePx(rawDrag, density.density, quoteMaxLimitPx)
                                                if (!detentFired && visual >= quoteThresholdPx) {
                                                    detentFired = true
                                                    if (hapticsEnabled) RokBotHaptics.lightClick(view)
                                                } else if (detentFired && visual < quoteThresholdPx) {
                                                    detentFired = false
                                                }
                                                setQuoteOffset(visual)
                                            }
                                        } else {
                                            change.consume()
                                            rawDrag = (rawDrag + dx).coerceAtLeast(0f)
                                            val visual = computeSwipeQuotePx(rawDrag, density.density, quoteMaxLimitPx)
                                            if (!detentFired && visual >= quoteThresholdPx) {
                                                detentFired = true
                                                if (hapticsEnabled) RokBotHaptics.lightClick(view)
                                            } else if (detentFired && visual < quoteThresholdPx) {
                                                detentFired = false
                                            }
                                            setQuoteOffset(visual)
                                        }
                                    }
                                    if (draggingRight) {
                                        val currentOffset = if (swipeController != null) swipeController.quoteOffsetFor(latestItemKey) else localQuoteDragPx
                                        if (currentOffset >= quoteThresholdPx) {
                                            latestOnSwipeQuote()
                                        }
                                        settleQuoteOffset()
                                    }
                                }
                            }
                            .pointerInput(Unit) {
                                val moveSlopPx = maxOf(viewConfiguration.touchSlop, with(density) { 10.dp.toPx() })
                                val doubleTapSlopPx = with(density) { 40.dp.toPx() }
                                awaitEachGesture {
                                    var downConsumedByChild = false
                                    val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                                    val downPos = down.position
                                    val downWinPos = coordsHolder.row?.takeIf { it.isAttached }?.localToWindow(downPos)
                                    val downScrollAnchor = latestListScrollAnchor()
                                    val startedWhileScrolling = latestIsListScrolling()
                                    var lastLocalPos = downPos
                                    val downTime = down.uptimeMillis
                                    latestOnPointerActiveChange(true)
                                    var longPressFired = false
                                    var movedOrCancelled = startedWhileScrolling
                                    val holdJob = scope.launch {
                                        if (latestCanLongPress && !startedWhileScrolling) {
                                            delay(MESSAGE_PRESS_HIGHLIGHT_DELAY_MS)
                                            val swipeActiveBeforePress = swipeController != null &&
                                                swipeController.activeMode != TranscriptSwipeMode.NONE
                                            val curAnchorBeforePress = latestListScrollAnchor()
                                            if (movedOrCancelled || downConsumedByChild || (suppressBubbleLongPress?.value == true) || ChatTranscriptLayoutRules.shouldCancelLongPress(
                                                    localDisplacementPx = hypot(lastLocalPos.x - downPos.x, lastLocalPos.y - downPos.y),
                                                    windowDisplacementPx = coordsHolder.row?.takeIf { it.isAttached }?.localToWindow(lastLocalPos)
                                                        ?.let { curW -> downWinPos?.let { (curW - it).getDistance() } ?: 0f } ?: 0f,
                                                    moveSlopPx = moveSlopPx,
                                                    isListScrolling = latestIsListScrolling(),
                                                    anchorBefore = downScrollAnchor,
                                                    anchorNow = curAnchorBeforePress,
                                                    isPointerConsumed = downConsumedByChild || (suppressBubbleLongPress?.value == true),
                                                    isSwipeActive = swipeActiveBeforePress
                                                )
                                            ) {
                                                movedOrCancelled = true
                                                return@launch
                                            }
                                            hasBeenPressed = true
                                            pressed = true
                                            delay(MESSAGE_ACTIONS_LONG_PRESS_MS - MESSAGE_PRESS_HIGHLIGHT_DELAY_MS)
                                            val swipeActiveBeforeFire = swipeController != null &&
                                                swipeController.activeMode != TranscriptSwipeMode.NONE
                                            val curAnchorBeforeFire = latestListScrollAnchor()
                                            if (movedOrCancelled || downConsumedByChild || (suppressBubbleLongPress?.value == true) || ChatTranscriptLayoutRules.shouldCancelLongPress(
                                                    localDisplacementPx = hypot(lastLocalPos.x - downPos.x, lastLocalPos.y - downPos.y),
                                                    windowDisplacementPx = coordsHolder.row?.takeIf { it.isAttached }?.localToWindow(lastLocalPos)
                                                        ?.let { curW -> downWinPos?.let { (curW - it).getDistance() } ?: 0f } ?: 0f,
                                                    moveSlopPx = moveSlopPx,
                                                    isListScrolling = latestIsListScrolling(),
                                                    anchorBefore = downScrollAnchor,
                                                    anchorNow = curAnchorBeforeFire,
                                                    isPointerConsumed = downConsumedByChild || (suppressBubbleLongPress?.value == true),
                                                    isSwipeActive = swipeActiveBeforeFire
                                                )
                                            ) {
                                                movedOrCancelled = true
                                                pressed = false
                                                return@launch
                                            }
                                            if (latestCanLongPress) {
                                                pressed = false
                                                val coords = coordsHolder.bubble?.takeIf { it.isAttached }
                                                    ?: coordsHolder.content?.takeIf { it.isAttached }
                                                if (coords != null) {
                                                    longPressFired = true
                                                    RokBotHaptics.longPressTrigger(view)
                                                    val pos = coords.positionInWindow()
                                                    val origin = IntArray(2)
                                                    view.rootView.getLocationOnScreen(origin)
                                                    val left = pos.x + origin[0]
                                                    val top = pos.y + origin[1]
                                                    coordsHolder.row?.takeIf { it.isAttached }?.localToWindow(lastLocalPos)?.let { winPos ->
                                                        liftBridge?.startTracking(winPos)
                                                    }
                                                    latestOnLongPress(
                                                        Rect(
                                                            left,
                                                            top,
                                                            left + coords.size.width,
                                                            top + coords.size.height
                                                        )
                                                    )
                                                }
                                            }
                                        }
                                    }
                                    try {
                                        while (true) {
                                            val event = awaitPointerEvent(PointerEventPass.Final)
                                            if (longPressFired) {
                                                event.changes.forEach { it.consume() }
                                                val ch = event.changes.firstOrNull { it.id == down.id }
                                                if (ch == null || !ch.pressed) {
                                                    val upWin = ch?.position?.let {
                                                        coordsHolder.row?.takeIf { c -> c.isAttached }?.localToWindow(it)
                                                    }
                                                    liftBridge?.finishTracking(upWin)
                                                    break
                                                }
                                                lastLocalPos = ch.position
                                                coordsHolder.row?.takeIf { it.isAttached }?.localToWindow(ch.position)?.let { winPos ->
                                                    liftBridge?.updatePosition(winPos)
                                                }
                                                continue
                                            }
                                            if (event.changes.count { it.pressed } > 1) {
                                                movedOrCancelled = true
                                                holdJob.cancel()
                                                pressed = false
                                                latestOnPointerActiveChange(false)
                                                break
                                            }
                                            val ch = event.changes.firstOrNull { it.id == down.id }
                                            if (ch?.isConsumed == true) {
                                                downConsumedByChild = true
                                            }
                                            if (ch == null || !ch.pressed) {
                                                val upTime = ch?.uptimeMillis ?: downTime
                                                val consumedUp = ch?.isConsumed == true || downConsumedByChild
                                                if (!consumedUp && !movedOrCancelled && (upTime - downTime) < MESSAGE_ACTIONS_LONG_PRESS_MS) {
                                                    if (lastTapUpTimeMs > 0L &&
                                                        (upTime - lastTapUpTimeMs) < 260L &&
                                                        (downPos - lastTapUpPos).getDistance() <= doubleTapSlopPx
                                                    ) {
                                                        lastTapUpTimeMs = 0L
                                                        latestOnDoubleTapLike()
                                                    } else {
                                                        lastTapUpTimeMs = upTime
                                                        lastTapUpPos = downPos
                                                    }
                                                } else if (consumedUp) {
                                                    lastTapUpTimeMs = 0L
                                                }
                                                break
                                            }
                                            lastLocalPos = ch.position
                                            val dx = ch.position.x - downPos.x
                                            val dy = ch.position.y - downPos.y
                                            val curWinPos = coordsHolder.row?.takeIf { it.isAttached }?.localToWindow(ch.position)
                                            val winDist = if (downWinPos != null && curWinPos != null) (curWinPos - downWinPos).getDistance() else 0f
                                            val swipeActive = swipeController != null && swipeController.activeMode != TranscriptSwipeMode.NONE
                                            if (ChatTranscriptLayoutRules.shouldCancelLongPress(
                                                    localDisplacementPx = hypot(dx, dy),
                                                    windowDisplacementPx = winDist,
                                                    moveSlopPx = moveSlopPx,
                                                    isListScrolling = latestIsListScrolling(),
                                                    anchorBefore = downScrollAnchor,
                                                    anchorNow = latestListScrollAnchor(),
                                                    isPointerConsumed = ch.isConsumed || (tableDragLock?.value == true) || (suppressBubbleLongPress?.value == true),
                                                    isSwipeActive = swipeActive
                                                )
                                            ) {
                                                movedOrCancelled = true
                                                holdJob.cancel()
                                                pressed = false
                                                latestOnPointerActiveChange(false)
                                                break
                                            }
                                        }
                                    } finally {
                                        holdJob.cancel()
                                        pressed = false
                                        if (longPressFired && liftBridge?.isTracking == true) {
                                            liftBridge.finishTracking(null)
                                        }
                                        latestOnPointerActiveChange(false)
                                    }
                                }
                            }
                    }
                ),
            verticalAlignment = Alignment.CenterVertically
        ) {
            if (isMultiSelect && rowSelectable) {
                Box(
                    modifier = Modifier
                        .padding(end = 10.dp)
                        .size(22.dp)
                        .clip(CircleShape)
                        .background(if (isSelected) colors.blueAccent else colors.bgSurface2),
                    contentAlignment = Alignment.Center
                ) {
                    if (isSelected) {
                        Icon(Icons.Rounded.Check, contentDescription = null, tint = Color.White, modifier = Modifier.size(14.dp))
                    }
                }
            }

            Box(
                modifier = Modifier
                    .weight(1f)
                    .onPlaced { coordsHolder.content = it }
            ) {
                TranscriptItemBody(
                    item = item,
                    showGroupAuthor = showGroupAuthor,
                    isGroupChat = isGroupChat,
                    allAgents = allAgents,
                    agentId = agentId,
                    gatewayUrl = gatewayUrl,
                    repository = repository,
                    bubbleModifier = bubbleModifier,
                    currentUserId = currentUserId,
                    quotedPreview = quotedPreview,
                    quotedAuthor = quotedAuthor,
                    onClickQuote = onClickQuote,
                    onClickGroupMember = onClickGroupMember,
                    onClickBotChip = onClickBotChip,
                    onClickAgentAttribution = onClickAgentAttribution,
                    onOpenVoiceReceipt = onOpenVoiceReceipt,
                    onOpenVoiceMemoTranscript = onOpenVoiceMemoTranscript,
                    onToggleReaction = if (isMultiSelect) null else onToggleReaction,
                    onRetryFailed = onRetryFailed,
                    onRetryTurn = onRetryTurn,
                    onOpenImage = onOpenImage,
                    onOpenImageGallery = onOpenImageGallery,
                    onOpenComputer = onOpenComputer,
                    showLinkPreviews = true,
                    isSameRunAsPrev = isSameRunAsPrev,
                    isSameRunAsNext = isSameRunAsNext,
                    attributionPeersOverride = attributionPeersOverride,
                    suppressAttribution = suppressAttribution
                )
            }
        }
    }
}

@Composable
internal fun TranscriptItemBody(
    item: NormalizedChatItem,
    showGroupAuthor: Boolean,
    isGroupChat: Boolean,
    allAgents: List<AgentSummary>,
    agentId: String,
    gatewayUrl: String?,
    repository: ChatRepository,
    bubbleModifier: Modifier = Modifier,
    currentUserId: String,
    quotedPreview: String?,
    quotedAuthor: String?,
    onClickQuote: (() -> Unit)?,
    onClickGroupMember: ((AgentSummary?, String) -> Unit)?,
    onClickBotChip: ((AgentSummary) -> Unit)? = null,
    onClickAgentAttribution: ((String, AgentSummary?, String) -> Unit)? = null,
    onOpenVoiceReceipt: (NormalizedChatItem.VoiceCallReceipt) -> Unit,
    onOpenVoiceMemoTranscript: ((AttachmentRef, String?) -> Unit)? = null,
    onToggleReaction: ((String) -> Unit)?,
    onRetryFailed: () -> Unit,
    onRetryTurn: () -> Unit,
    onOpenImage: (String) -> Unit,
    onOpenImageGallery: ((List<MediaLightboxItem>, Int) -> Unit)? = null,
    onOpenComputer: (String?) -> Unit,
    showLinkPreviews: Boolean = true,
    isSameRunAsPrev: Boolean = false,
    isSameRunAsNext: Boolean = false,
    attributionPeersOverride: List<AgentCommPeer>? = null,
    suppressAttribution: Boolean = false,
    isLiftPreview: Boolean = false
) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val isZh = LocalIsChinese.current
    fun reportFailure(err: Throwable) {
        Toast.makeText(context, err.message ?: trZh(isZh, "操作失败", "Action failed"), Toast.LENGTH_SHORT).show()
    }
    when (item) {
        is NormalizedChatItem.MessageBubble -> MessageBubbleView(
            item = item,
            agentId = agentId,
            gatewayUrl = gatewayUrl,
            repository = repository,
            showGroupAuthor = showGroupAuthor,
            onRetry = onRetryFailed,
            onOpenImage = onOpenImage,
            onOpenImageGallery = onOpenImageGallery,
            currentUserId = currentUserId,
            onToggleReaction = onToggleReaction,
            bubbleModifier = bubbleModifier,
            allAgents = allAgents,
            isGroupChat = isGroupChat,
            quotedPreview = quotedPreview,
            quotedAuthor = quotedAuthor,
            onClickQuote = onClickQuote,
            onClickGroupMember = onClickGroupMember,
            onClickBotChip = onClickBotChip,
            onClickAgentAttribution = onClickAgentAttribution,
            onOpenVoiceMemoTranscript = onOpenVoiceMemoTranscript,
            showLinkPreviews = showLinkPreviews,
            isSameRunAsPrev = isSameRunAsPrev,
            isSameRunAsNext = isSameRunAsNext,
            attributionPeersOverride = attributionPeersOverride,
            suppressAttribution = suppressAttribution,
            isLiftPreview = isLiftPreview
        )
        is NormalizedChatItem.UserAttachmentTile -> UserAttachmentTileView(
            item = item,
            agentId = agentId,
            gatewayUrl = gatewayUrl,
            repository = repository,
            onOpenImage = onOpenImage,
            onOpenImageGallery = onOpenImageGallery,
            onOpenVoiceMemoTranscript = onOpenVoiceMemoTranscript,
            currentUserId = currentUserId,
            onToggleReaction = onToggleReaction,
            bubbleModifier = bubbleModifier
        )
        is NormalizedChatItem.VoiceCallReceipt -> VoiceCallReceiptCard(
            item = item,
            onOpenSheet = { onOpenVoiceReceipt(item) }
        )
        is NormalizedChatItem.ReasoningCard -> ReasoningCardView(item)
        is NormalizedChatItem.ToolGroup -> ToolGroupView(
            item = item,
            onOpenComputer = onOpenComputer,
            agentId = agentId,
            gatewayUrl = gatewayUrl,
            repository = repository,
            onOpenImage = onOpenImage,
            onOpenImageGallery = onOpenImageGallery
        )
        is NormalizedChatItem.ApprovalCard -> ApprovalCardView(
            item = item,
            onResolve = { decision ->
                scope.launch {
                    runCatching {
                        repository.api.resolveApproval(
                            agentId = agentId,
                            entryId = item.entryId,
                            approvalType = item.approvalType,
                            decision = decision,
                            requestId = item.requestId
                        )
                    }
                        .onSuccess {
                            repository.markApprovalResolvedLocally(agentId, item.entryId, item.approvalType, decision)
                        }
                        .onFailure(::reportFailure)
                }
            },
            onResolveAsync = { decision, extra ->
                withContext(Dispatchers.IO) {
                    runCatching {
                        repository.api.resolveApproval(
                            agentId = agentId,
                            entryId = item.entryId,
                            approvalType = item.approvalType,
                            decision = decision,
                            extraPayload = extra,
                            requestId = item.requestId
                        )
                        repository.markApprovalResolvedLocally(agentId, item.entryId, item.approvalType, decision)
                        Unit
                    }
                }.onFailure(::reportFailure)
            },
            onOpenComputer = onOpenComputer
        )
        is NormalizedChatItem.FormCard -> FormCardView(
            item = item,
            onRespondWidget = { value ->
                scope.launch {
                    val valueJson = kotlinx.serialization.json.JsonPrimitive(value)
                    runCatching {
                        repository.api.respondToWidget(agentId, item.entryId, valueJson)
                    }.onSuccess {
                        repository.markFormSettledLocally(
                            agentId = agentId,
                            entryId = item.entryId,
                            isUserForm = false,
                            dismissed = false,
                            respondedValue = valueJson
                        )
                    }.onFailure(::reportFailure)
                }
            },
            onSubmitForm = { valuesObj ->
                scope.launch {
                    runCatching { repository.api.submitUserForm(agentId, item.entryId, valuesObj) }
                        .onSuccess {
                            repository.markFormSettledLocally(
                                agentId = agentId,
                                entryId = item.entryId,
                                isUserForm = true,
                                dismissed = false,
                                formResolution = kotlinx.serialization.json.buildJsonObject {
                                    put("status", kotlinx.serialization.json.JsonPrimitive("submitted"))
                                    put("values", valuesObj)
                                }
                            )
                        }
                        .onFailure(::reportFailure)
                }
            },
            onDismiss = {
                scope.launch {
                    val isWidget = item.formType == "widget"
                    runCatching {
                        if (isWidget) repository.api.dismissWidget(agentId, item.entryId)
                        else repository.api.dismissUserForm(agentId, item.entryId)
                    }.onSuccess {
                        repository.markFormSettledLocally(
                            agentId = agentId,
                            entryId = item.entryId,
                            isUserForm = !isWidget,
                            dismissed = true
                        )
                    }.onFailure(::reportFailure)
                }
            },
            onRespondWidgetAsync = { value ->
                withContext(Dispatchers.IO) {
                    val valueJson = kotlinx.serialization.json.JsonPrimitive(value)
                    runCatching {
                        repository.api.respondToWidget(agentId, item.entryId, valueJson)
                        repository.markFormSettledLocally(
                            agentId = agentId,
                            entryId = item.entryId,
                            isUserForm = false,
                            dismissed = false,
                            respondedValue = valueJson
                        )
                        Unit
                    }
                }.onFailure(::reportFailure)
            },
            onSubmitFormAsync = { valuesObj ->
                withContext(Dispatchers.IO) {
                    runCatching {
                        repository.api.submitUserForm(agentId, item.entryId, valuesObj)
                        repository.markFormSettledLocally(
                            agentId = agentId,
                            entryId = item.entryId,
                            isUserForm = true,
                            dismissed = false,
                            formResolution = kotlinx.serialization.json.buildJsonObject {
                                put("status", kotlinx.serialization.json.JsonPrimitive("submitted"))
                                put("values", valuesObj)
                            }
                        )
                        Unit
                    }
                }.onFailure(::reportFailure)
            },
            onDismissAsync = {
                withContext(Dispatchers.IO) {
                    val isWidget = item.formType == "widget"
                    runCatching {
                        if (isWidget) repository.api.dismissWidget(agentId, item.entryId)
                        else repository.api.dismissUserForm(agentId, item.entryId)
                        repository.markFormSettledLocally(
                            agentId = agentId,
                            entryId = item.entryId,
                            isUserForm = !isWidget,
                            dismissed = true
                        )
                        Unit
                    }
                }.onFailure(::reportFailure)
            }
        )
        is NormalizedChatItem.HandoffBanner -> HandoffBannerView(
            item = item,
            onTakeOver = onOpenComputer,
            agentId = agentId,
            repository = repository
        )
        is NormalizedChatItem.RoutineSuggestionCard -> RoutineSuggestionCardView(
            item = item,
            agentId = agentId,
            repository = repository
        )
        is NormalizedChatItem.RichCard -> RichCardBubbleView(item = item)
        is NormalizedChatItem.SubagentRow -> SubagentRowView(item, allAgents = allAgents, gatewayUrl = gatewayUrl)
        is NormalizedChatItem.CompactionDivider -> CompactionDividerView()
        is NormalizedChatItem.TurnErrorChip -> TurnErrorChipView(item, onRetry = onRetryTurn)
    }
}

internal fun computeHasPendingChatAction(items: List<NormalizedChatItem>): Boolean {
    for (i in items.indices.reversed()) {
        val item = items[i]
        if ((item is NormalizedChatItem.MessageBubble && item.isUser) ||
            item is NormalizedChatItem.UserAttachmentTile
        ) {
            return false
        }
        if (item is NormalizedChatItem.ApprovalCard && item.status.equals("pending", ignoreCase = true)) {
            return true
        }
        if (item is NormalizedChatItem.FormCard && !item.resolved && !item.dismissed) {
            return true
        }
    }
    return false
}
