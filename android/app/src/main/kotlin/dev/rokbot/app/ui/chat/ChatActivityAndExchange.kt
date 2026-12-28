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

internal fun resolveLivingBotActivityPhrase(
    expression: LivingBotExpression,
    semanticLabel: SemanticActivityLabel?,
    activeBgWorkers: Int,
    isRunning: Boolean,
    bgActivityRaw: String?,
    phraseIndex: Int,
    isZh: Boolean
): String {
    if (expression == LivingBotExpression.TURN_FAILED) {
        return if (isZh) "这一轮遇到了一点问题" else "Turn ran into an issue"
    }
    if (expression == LivingBotExpression.NEEDS_YOU) {
        return if (isZh) "等待你的确认…" else "Needs your input…"
    }
    if (expression == LivingBotExpression.TYPING) {
        return if (isZh) "正在输入回复…" else "Typing reply…"
    }
    if (!isRunning && activeBgWorkers > 0) {
        val humanized = humanizeTaskStep(bgActivityRaw, isZh)?.trim()?.trimEnd('…', '.')
        if (!humanized.isNullOrBlank()) {
            val phrased = if (isZh && !humanized.startsWith("正在") && !humanized.startsWith("在")) "正在$humanized"
            else humanized
            return "$phrased…"
        }
        return if (isZh) "正在努力推进…" else "Working hard on it…"
    }
    if (semanticLabel != null && semanticLabel.isSpecificTool) {
        return if (isZh) semanticLabel.labelZh else semanticLabel.labelEn
    }
    if (expression == LivingBotExpression.THINKING || expression == LivingBotExpression.SPAWNING) {
        val zh = listOf("正在思考…", "正在分析上下文…", "正在权衡方案…")
        val en = listOf("Thinking…", "Analyzing context…", "Reasoning…")
        val safeIdx = ((phraseIndex % zh.size) + zh.size) % zh.size
        return if (isZh) zh[safeIdx] else en[safeIdx]
    }
    val zh = listOf("正在努力推进…", "正在稳步处理…", "正在整理思路…")
    val en = listOf("Working hard on it…", "Making steady progress…", "Putting things together…")
    val safeIdx = ((phraseIndex % zh.size) + zh.size) % zh.size
    return if (isZh) zh[safeIdx] else en[safeIdx]
}

@Composable
internal fun LivingBotActivityRow(
    agent: AgentSummary,
    allAgents: List<AgentSummary>,
    gatewayUrl: String?,
    activeGroupMembers: List<AgentSummary>,
    expression: LivingBotExpression,
    semanticLabel: SemanticActivityLabel?,
    elapsedMs: Long,
    activeBgWorkers: Int = 0,
    isRunning: Boolean = false,
    isCovered: Boolean = false,
    hapticsEnabled: Boolean,
    onToggleActivityPopover: (() -> Unit)? = null
) {
    val colors = RokBotPalette
    val isZh = LocalIsChinese.current
    val reducedMotion = LocalReducedMotion.current
    val view = LocalView.current
    var pokeTrigger by remember { mutableIntStateOf(0) }
    var textWidthPx by remember { mutableFloatStateOf(0f) }

    // 340ms spring mark arrival (scale 0f -> 1f, dampingRatio = 0.82f)
    val markScale = remember { Animatable(if (reducedMotion) 1f else 0f) }
    LaunchedEffect(reducedMotion) {
        if (!reducedMotion && markScale.value < 1f) {
            markScale.animateTo(
                targetValue = 1f,
                animationSpec = spring(dampingRatio = 0.82f, stiffness = 260f)
            )
        } else {
            markScale.snapTo(1f)
        }
    }

    var phraseIndex by remember(expression) { mutableIntStateOf(0) }
    LaunchedEffect(expression, semanticLabel?.key) {
        if (semanticLabel == null || !semanticLabel.isSpecificTool) {
            while (isActive) {
                delay(3500L)
                phraseIndex = (phraseIndex + 1) % 3
            }
        }
    }

    val bgActivityRaw = agent.activeProgress?.workersPreview?.firstOrNull()?.activity?.takeIf { it.isNotBlank() }
        ?: agent.activeProgress?.currentStep?.takeIf { it.isNotBlank() }
    val phrase = resolveLivingBotActivityPhrase(
        expression = expression,
        semanticLabel = semanticLabel,
        activeBgWorkers = activeBgWorkers,
        isRunning = isRunning,
        bgActivityRaw = bgActivityRaw,
        phraseIndex = phraseIndex,
        isZh = isZh
    )

    val resolvedLabel = when {
        activeGroupMembers.size == 1 -> {
            val n = activeGroupMembers.first().name.ifBlank { activeGroupMembers.first().id }
            "$n · $phrase"
        }
        activeGroupMembers.size > 1 ->
            if (isZh) "${activeGroupMembers.size} 位成员$phrase" else "${activeGroupMembers.size} members · $phrase"
        else -> phrase
    }

    val shimmerPaused = reducedMotion || isCovered
    val shimmerProgressState: State<Float>? = if (!shimmerPaused) {
        val transition = rememberInfiniteTransition(label = "living_bot_shimmer")
        transition.animateFloat(
            initialValue = 0f,
            targetValue = 1f,
            animationSpec = infiniteRepeatable(
                animation = tween(durationMillis = RokBotMotion.shimmerPeriodMs, easing = LinearEasing),
                repeatMode = RepeatMode.Restart
            ),
            label = "shimmer_progress"
        )
    } else {
        null
    }

    val baseColor = when (expression) {
        LivingBotExpression.TURN_FAILED -> colors.danger
        LivingBotExpression.NEEDS_YOU -> colors.warning
        else -> colors.textMuted
    }
    val highlightColor = when (expression) {
        LivingBotExpression.TURN_FAILED -> colors.danger.copy(alpha = 0.72f)
        LivingBotExpression.NEEDS_YOU -> colors.warning.copy(alpha = 0.78f)
        else -> colors.textPrimary.copy(alpha = if (colors.isDark) 0.92f else 0.80f)
    }

    val targetAgent = activeGroupMembers.firstOrNull() ?: agent
    val livingState = when (expression) {
        LivingBotExpression.THINKING -> BotLivingState.THINKING
        LivingBotExpression.TYPING -> BotLivingState.STREAMING
        LivingBotExpression.SPAWNING -> BotLivingState.SPAWNING
        LivingBotExpression.NEEDS_YOU -> BotLivingState.BLOCKED
        LivingBotExpression.TURN_FAILED -> BotLivingState.FAILED
        LivingBotExpression.CELEBRATING -> BotLivingState.FINISHED
        LivingBotExpression.WORKING -> when (semanticLabel?.key) {
            "search" -> BotLivingState.SEARCHING
            else -> BotLivingState.WORKING
        }
    }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null
            ) {
                if (hapticsEnabled) RokBotHaptics.emojiPop(view)
                pokeTrigger += 1
                onToggleActivityPopover?.invoke()
            }
            .padding(top = 6.dp, bottom = 2.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box(
            modifier = Modifier
                .graphicsLayer {
                    scaleX = markScale.value
                    scaleY = markScale.value
                }
        ) {
            AgentAvatar(
                agent = targetAgent,
                allAgents = allAgents,
                gatewayUrl = gatewayUrl,
                size = 28.dp,
                livingState = livingState,
                pokeTrigger = pokeTrigger
            )
        }
        if (activeGroupMembers.size > 1) {
            Spacer(Modifier.width(4.dp))
            Row(horizontalArrangement = Arrangement.spacedBy((-6).dp)) {
                activeGroupMembers.drop(1).take(2).forEach { member ->
                    AgentAvatar(
                        agent = member,
                        allAgents = allAgents,
                        gatewayUrl = gatewayUrl,
                        size = 20.dp,
                        showRunningDot = false
                    )
                }
            }
        }
        Spacer(Modifier.width(12.dp))
        Text(
            text = resolvedLabel,
            style = TextStyle(
                color = if (shimmerProgressState != null) Color.White else colors.textSecondary,
                fontSize = 14.sp,
                fontWeight = FontWeight.Medium
            ),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier
                .weight(1f, fill = false)
                .then(
                    if (shimmerProgressState != null) {
                        Modifier
                            .graphicsLayer {
                                compositingStrategy = androidx.compose.ui.graphics.CompositingStrategy.Offscreen
                            }
                            .drawWithContent {
                                drawContent()
                                val p = shimmerProgressState.value
                                val stepped = ((p * 60f).toInt().coerceIn(0, 59)) / 60f
                                val w = size.width.coerceAtLeast(120f)
                                val sweepCenter = -0.35f * w + stepped * (1.70f * w)
                                val bandHalf = (0.35f * w).coerceAtLeast(48f)
                                val peakWeight = when {
                                    stepped < 0.25f -> 0.40f
                                    stepped < 0.60f -> 0.40f + 0.60f * ((stepped - 0.25f) / 0.35f)
                                    stepped < 0.75f -> 1.00f - 0.60f * ((stepped - 0.60f) / 0.15f)
                                    else -> 0.40f
                                }
                                val peakColor = androidx.compose.ui.graphics.lerp(baseColor, highlightColor, peakWeight)
                                drawRect(
                                    brush = Brush.linearGradient(
                                        colors = listOf(baseColor, peakColor, baseColor),
                                        start = Offset(sweepCenter - bandHalf, 0f),
                                        end = Offset(sweepCenter + bandHalf, 0f)
                                    ),
                                    blendMode = androidx.compose.ui.graphics.BlendMode.SrcIn
                                )
                            }
                    } else {
                        Modifier
                    }
                )
        )
        val formattedElapsed = formatLivingActivityElapsed(elapsedMs)
        if (formattedElapsed != null) {
            Spacer(Modifier.width(6.dp))
            Text(
                text = "· $formattedElapsed",
                color = colors.textMuted,
                fontSize = 13.sp,
                style = TextStyle(fontFeatureSettings = "tnum")
            )
        }
    }
}

internal data class AgentExchangeItem(
    val id: String,
    val senderName: String,
    val isFromPeer: Boolean,
    val content: String,
    val timestampLabel: String
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun AgentExchangeSheet(
    agentId: String,
    peerAgentId: String,
    peerAgent: AgentSummary?,
    peerName: String,
    allAgents: List<AgentSummary>,
    gatewayUrl: String?,
    repository: ChatRepository,
    onOpenPeerChat: () -> Unit,
    onOpenBotChat: (String) -> Unit,
    onDismiss: () -> Unit
) {
    val colors = RokBotPalette
    val isZh = LocalIsChinese.current
    val selfAgent = remember(allAgents, agentId) { allAgents.find { it.id == agentId } }
    val selfName = selfAgent?.name?.takeIf { it.isNotBlank() } ?: agentId
    var loading by remember { mutableStateOf(true) }
    var showSpinner by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    var items by remember { mutableStateOf<List<AgentExchangeItem>>(emptyList()) }
    var reloadNonce by remember { mutableIntStateOf(0) }

    LaunchedEffect(loading) {
        if (loading) {
            delay(300L)
            if (loading) showSpinner = true
        } else {
            showSpinner = false
        }
    }

    LaunchedEffect(agentId, peerAgentId, reloadNonce) {
        loading = true
        errorMsg = null
        val localEntries = TranscriptNormalizer.filterAgentExchangeEntries(
            entries = repository.chatState.value.entries,
            selfAgentId = agentId,
            peerAgentId = peerAgentId,
            peerName = peerName,
            fromPeerPerspective = false
        )
        val localItems = TranscriptNormalizer.extractAgentExchangeMessages(
            entries = localEntries,
            selfAgentId = agentId,
            selfAgentName = selfName,
            peerAgentId = peerAgentId,
            peerName = peerName,
            allAgents = allAgents
        ).map { msg ->
            AgentExchangeItem(
                id = msg.id,
                senderName = msg.senderName,
                isFromPeer = msg.isFromPeer,
                content = msg.content,
                timestampLabel = if (msg.timestampMs > 0L) TimeFormatter.formatClock(msg.timestampMs, null) else ""
            )
        }
        if (localItems.isNotEmpty() && items.isEmpty()) {
            items = localItems
        }

        val res = withContext(Dispatchers.IO) {
            runCatching {
                repository.api.getAgentExchange(
                    agentId = agentId,
                    peerAgentId = peerAgentId,
                    limit = 60,
                    peerName = peerName
                )
            }
        }
        res.onSuccess { remoteEntries ->
            val remoteItems = TranscriptNormalizer.extractAgentExchangeMessages(
                entries = remoteEntries,
                selfAgentId = agentId,
                selfAgentName = selfName,
                peerAgentId = peerAgentId,
                peerName = peerName,
                allAgents = allAgents
            ).map { msg ->
                AgentExchangeItem(
                    id = msg.id,
                    senderName = msg.senderName,
                    isFromPeer = msg.isFromPeer,
                    content = msg.content,
                    timestampLabel = if (msg.timestampMs > 0L) TimeFormatter.formatClock(msg.timestampMs, null) else ""
                )
            }
            if (remoteItems.isNotEmpty()) {
                items = remoteItems
            } else if (localItems.isNotEmpty()) {
                items = localItems
            }
            errorMsg = null
            loading = false
        }.onFailure { err ->
            if (localItems.isNotEmpty()) {
                items = localItems
                errorMsg = null
            } else if (items.isEmpty()) {
                errorMsg = err.message ?: trZh(isZh, "加载协作记录失败", "Failed to load exchange")
            }
            loading = false
        }
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = colors.bgPaper,
        shape = RoundedCornerShape(topStart = RokBotRadius.sheet, topEnd = RokBotRadius.sheet)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .fillMaxHeight(0.75f)
                .navigationBarsPadding()
                .padding(horizontal = 16.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(bottom = 12.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                AgentAvatar(
                    agent = peerAgent ?: AgentSummary(id = peerAgentId, name = peerName),
                    allAgents = allAgents,
                    gatewayUrl = gatewayUrl,
                    size = 34.dp
                )
                Spacer(Modifier.width(10.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = peerName.ifBlank { peerAgentId },
                        color = colors.textPrimary,
                        fontSize = 16.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        text = tr("Bot 间协作记录", "Inter-Bot Exchange"),
                        color = colors.textMuted,
                        fontSize = 12.sp
                    )
                }
                TextButton(onClick = onOpenPeerChat) {
                    Text(tr("打开对话", "Open Chat"), color = colors.blueAccent, fontWeight = FontWeight.SemiBold)
                }
            }
            HorizontalDivider(thickness = RokBotSize.divider, color = colors.borderSubtle)
            when {
                loading && items.isEmpty() -> {
                    Box(modifier = Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
                        if (showSpinner) {
                            CircularProgressIndicator(modifier = Modifier.size(26.dp), strokeWidth = 2.5.dp)
                        }
                    }
                }
                errorMsg != null && items.isEmpty() -> {
                    Column(
                        modifier = Modifier.weight(1f).fillMaxWidth(),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.Center
                    ) {
                        Text(errorMsg.orEmpty(), color = colors.danger, fontSize = 14.sp)
                        Spacer(Modifier.height(10.dp))
                        OutlinedButton(onClick = { reloadNonce++ }, shape = RoundedCornerShape(RokBotRadius.pill)) {
                            Text(tr("重试", "Retry"), color = colors.textPrimary)
                        }
                    }
                }
                items.isEmpty() -> {
                    Box(modifier = Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
                        Text(
                            text = tr("暂无协作对话记录", "No agent exchange messages yet"),
                            color = colors.textMuted,
                            fontSize = 14.sp
                        )
                    }
                }
                else -> {
                    LazyColumn(
                        modifier = Modifier.weight(1f).fillMaxWidth(),
                        contentPadding = PaddingValues(vertical = 12.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        itemsIndexed(items, key = { _, item -> item.id }) { _, ex ->
                            val senderAgent = if (ex.isFromPeer) {
                                peerAgent ?: AgentSummary(id = peerAgentId, name = peerName)
                            } else {
                                selfAgent ?: AgentSummary(id = agentId, name = selfName)
                            }
                            Surface(
                                shape = RoundedCornerShape(14.dp),
                                color = if (ex.isFromPeer) RokBotSandTokens.bgCard else colors.bgSurface2,
                                border = BorderStroke(RokBotSize.border, colors.borderSubtle),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Column(modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp)) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        AgentAvatar(
                                            agent = senderAgent,
                                            allAgents = allAgents,
                                            gatewayUrl = gatewayUrl,
                                            size = 18.dp,
                                            showRunningDot = false
                                        )
                                        Spacer(Modifier.width(6.dp))
                                        Text(
                                            text = ex.senderName,
                                            color = colors.textSecondary,
                                            fontSize = 12.sp,
                                            fontWeight = FontWeight.SemiBold,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                            modifier = Modifier.weight(1f)
                                        )
                                        if (ex.timestampLabel.isNotBlank()) {
                                            Text(
                                                text = ex.timestampLabel,
                                                color = colors.textMuted,
                                                fontSize = 11.sp,
                                                style = TextStyle(fontFeatureSettings = "tnum")
                                            )
                                        }
                                    }
                                    Spacer(Modifier.height(6.dp))
                                    RokBotMarkdown(
                                        content = ex.content,
                                        textColor = colors.textPrimary,
                                        allAgents = allAgents,
                                        gatewayUrl = gatewayUrl,
                                        onClickBotChip = { targetBot ->
                                            onDismiss()
                                            onOpenBotChat(targetBot.id)
                                        }
                                    )
                                }
                            }
                        }
                    }
                }
            }
            // Locked read-only footer pill
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(vertical = 10.dp),
                contentAlignment = Alignment.Center
            ) {
                Surface(
                    shape = RoundedCornerShape(RokBotRadius.pill),
                    color = colors.bgSurface2,
                    border = BorderStroke(RokBotSize.border, colors.borderSubtle)
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Lock,
                            contentDescription = null,
                            tint = colors.textMuted,
                            modifier = Modifier.size(13.dp)
                        )
                        Text(
                            text = tr("Bot 间协作记录为只读视图", "Agent exchange transcript is read-only"),
                            color = colors.textMuted,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium
                        )
                    }
                }
            }
        }
    }
}

