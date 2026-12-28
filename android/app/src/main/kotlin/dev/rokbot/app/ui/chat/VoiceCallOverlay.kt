package dev.rokbot.app.ui.chat

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaPlayer
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.AutomaticGainControl
import android.media.audiofx.NoiseSuppressor
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import android.util.Base64
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.Send
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.platform.LocalDensity
import androidx.core.content.ContextCompat
import dev.rokbot.app.data.model.AgentSummary
import dev.rokbot.app.data.model.VoiceCallTurn
import dev.rokbot.app.data.model.VoiceOption
import dev.rokbot.app.data.model.VoiceOptionsResponse
import dev.rokbot.app.data.repo.ChatRepository
import dev.rokbot.app.ui.components.AgentAvatar
import dev.rokbot.app.ui.components.BotLivingState
import dev.rokbot.app.ui.components.LocalBackSwipeLock
import dev.rokbot.app.ui.components.LocalBotTint
import dev.rokbot.app.ui.components.SquircleShape
import dev.rokbot.app.ui.components.SquircleSheetShape
import dev.rokbot.app.ui.components.dampedFloatSpring
import dev.rokbot.app.ui.components.rememberRokBotHaptics
import dev.rokbot.app.ui.components.rokBotPressScale
import dev.rokbot.app.ui.components.rokBotSoftShadow
import dev.rokbot.app.ui.theme.LocalIsChinese
import dev.rokbot.app.ui.theme.RokBotPalette
import dev.rokbot.app.ui.theme.tr
import dev.rokbot.design.tokens.RokBotMotion
import dev.rokbot.design.tokens.RokBotRadius
import dev.rokbot.design.tokens.RokBotSize
import dev.rokbot.design.tokens.glassStroke
import dev.rokbot.design.tokens.glassSurface
import dev.rokbot.nativeapp.VoiceCallService
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.*
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.io.File
import java.io.FileOutputStream
import java.util.UUID
import java.util.concurrent.atomic.AtomicLong
import kotlin.coroutines.resume
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * App/Activity-scoped Voice Call session controller hoisted above [ChatScreen] so minimizing
 * or navigating to Home/Settings keeps the live call alive with [HiddenCallButton].
 */
@Stable
class VoiceCallSessionController {
    var activeAgent by mutableStateOf<AgentSummary?>(null)
        private set
    var activeCallId by mutableStateOf<String?>(null)
        private set
    var pendingIncomingCallId by mutableStateOf<String?>(null)
        private set
    var allAgents by mutableStateOf<List<AgentSummary>>(emptyList())
        private set
    var gatewayUrl by mutableStateOf<String?>(null)
        private set
    var sessionKey by mutableIntStateOf(0)
        private set
    var isSheetVisible by mutableStateOf(false)
        private set
    var phase by mutableStateOf(VoiceCallPhase.CONNECTING)
        internal set
    var activity by mutableStateOf(VoiceCallActivity.QUIET)
        internal set
    var elapsedSec by mutableIntStateOf(0)
        internal set
    var isMuted by mutableStateOf(false)
        internal set

    private var turnSender: ((String) -> Boolean)? = null
    private var hangupTrigger: (() -> Unit)? = null
    private var muteToggleTrigger: (() -> Unit)? = null

    val hasActiveCall: Boolean
        get() = activeAgent != null

    fun shouldShowMinimizedButton(): Boolean =
        hasActiveCall && !isSheetVisible && phase != VoiceCallPhase.ENDING

    fun isCallActiveFor(agentId: String): Boolean =
        activeAgent?.id == agentId && phase != VoiceCallPhase.ENDING

    fun updateTransferredAgent(target: AgentSummary, newCallId: String? = null) {
        activeAgent = target
        if (!newCallId.isNullOrBlank()) {
            activeCallId = newCallId
        }
    }

    fun startOrExpandCall(
        agent: AgentSummary,
        agents: List<AgentSummary>,
        gateway: String?,
        callId: String? = null,
        incomingCallId: String? = null
    ) {
        allAgents = agents
        gatewayUrl = gateway
        if (!incomingCallId.isNullOrBlank()) {
            pendingIncomingCallId = incomingCallId
        }
        val current = activeAgent
        if (current != null && current.id == agent.id && phase != VoiceCallPhase.ENDING) {
            if (activeCallId.isNullOrBlank()) {
                activeCallId = callId?.takeIf { it.isNotBlank() } ?: UUID.randomUUID().toString()
            }
            isSheetVisible = true
            return
        }
        activeAgent = agent
        activeCallId = callId?.takeIf { it.isNotBlank() } ?: UUID.randomUUID().toString()
        phase = VoiceCallPhase.CONNECTING
        activity = VoiceCallActivity.QUIET
        elapsedSec = 0
        isMuted = false
        sessionKey += 1
        isSheetVisible = true
    }

    fun consumePendingIncomingCallId(): String? {
        val id = pendingIncomingCallId
        pendingIncomingCallId = null
        return id
    }

    fun minimizeSheet() {
        isSheetVisible = false
    }

    fun expandSheet() {
        if (activeAgent != null) {
            isSheetVisible = true
        }
    }

    fun registerTurnSender(sender: ((String) -> Boolean)?) {
        turnSender = sender
    }

    fun registerHangupTrigger(trigger: (() -> Unit)?) {
        hangupTrigger = trigger
    }

    fun registerMuteToggleTrigger(trigger: (() -> Unit)?) {
        muteToggleTrigger = trigger
    }

    fun toggleMute() {
        muteToggleTrigger?.invoke() ?: run { isMuted = !isMuted }
    }

    fun sendTextTurn(text: String): Boolean = turnSender?.invoke(text) == true

    fun hangup() {
        hangupTrigger?.invoke() ?: clearSession()
    }

    fun clearSession() {
        activeAgent = null
        activeCallId = null
        isSheetVisible = false
        turnSender = null
        hangupTrigger = null
        muteToggleTrigger = null
        phase = VoiceCallPhase.CONNECTING
        activity = VoiceCallActivity.QUIET
        elapsedSec = 0
        isMuted = false
    }
}

val LocalVoiceCallController = staticCompositionLocalOf<VoiceCallSessionController?> { null }

/**
 * Interactive 76.dp floating Voice Call Island (`SquircleShape`) with tap-to-mute button,
 * tap-body-to-expand, live status/timer, and 300f/30f rubber-band pull-down expansion gesture.
 */
@Composable
fun VoiceCallIsland(
    agent: AgentSummary,
    allAgents: List<AgentSummary>,
    gatewayUrl: String?,
    elapsedSec: Int,
    phase: VoiceCallPhase,
    activity: VoiceCallActivity,
    isMuted: Boolean,
    onToggleMute: () -> Unit,
    onExpand: () -> Unit,
    onHangup: () -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = RokBotPalette
    val isZh = LocalIsChinese.current
    val haptics = rememberRokBotHaptics()
    val density = LocalDensity.current
    val scope = rememberCoroutineScope()
    val dragOffsetPx = remember { Animatable(0f) }
    val expandThresholdPx = with(density) { 46.dp.toPx() }
    val maxExtentPx = with(density) { 120.dp.toPx() }

    val pulseTransition = rememberInfiniteTransition(label = "voice_island_pulse")
    val dotScale by pulseTransition.animateFloat(
        initialValue = 0.85f,
        targetValue = 1.25f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 900, easing = FastOutSlowInEasing),
            repeatMode = RepeatMode.Reverse
        ),
        label = "voice_island_dot"
    )
    val statusColor = when {
        phase == VoiceCallPhase.FAILED -> Color(0xFFEF4444)
        phase == VoiceCallPhase.RECONNECTING -> Color(0xFFF59E0B)
        isMuted -> Color(0xFFF87171)
        activity == VoiceCallActivity.AGENT_SPEAKING -> Color(0xFF86EFAC)
        activity == VoiceCallActivity.CALLER_SPEAKING -> Color(0xFF34D399)
        else -> Color(0xFF4ADE80)
    }
    val statusText = when {
        phase == VoiceCallPhase.CONNECTING -> tr("正在接通…", "Connecting…")
        phase == VoiceCallPhase.RECONNECTING -> tr("重连中…", "Reconnecting…")
        phase == VoiceCallPhase.FAILED -> tr("已断开", "Disconnected")
        isMuted -> tr("已静音 · 点击可取消", "Muted · Tap mic")
        activity == VoiceCallActivity.AGENT_SPEAKING -> tr("正在说话", "Speaking")
        activity == VoiceCallActivity.CALLER_SPEAKING -> tr("聆听中", "Listening")
        else -> tr("通话中 · 下拉展开", "On call · Pull to expand")
    }
    val islandBg = if (colors.isDark) Color(0xF0181C24) else Color(0xF212161E)

    Surface(
        onClick = {
            haptics.tick()
            onExpand()
        },
        shape = SquircleShape(RokBotRadius.card),
        color = islandBg,
        border = BorderStroke(1.dp, Color.White.copy(alpha = 0.18f)),
        shadowElevation = 8.dp,
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = 14.dp)
            .height(VOICE_ISLAND_HEIGHT_DP)
            .offset { IntOffset(0, dragOffsetPx.value.roundToInt()) }
            .pointerInput(Unit) {
                var rawDrag = 0f
                detectVerticalDragGestures(
                    onDragStart = { rawDrag = 0f },
                    onDragEnd = {
                        val reached = rawDrag >= expandThresholdPx
                        scope.launch {
                            dragOffsetPx.animateTo(0f, VoiceRubberBandSpring)
                        }
                        if (reached) {
                            haptics.confirm()
                            onExpand()
                        }
                    },
                    onDragCancel = {
                        scope.launch { dragOffsetPx.animateTo(0f, VoiceRubberBandSpring) }
                    },
                    onVerticalDrag = { _, dragAmount ->
                        rawDrag += dragAmount
                        val rubber = applyVoiceRubberBandOffset(rawDrag, maxExtentPx)
                        scope.launch { dragOffsetPx.snapTo(rubber) }
                    }
                )
            }
    ) {
        Row(
            modifier = Modifier
                .fillMaxSize()
                .padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Box(contentAlignment = Alignment.BottomEnd) {
                AgentAvatar(
                    agent = agent,
                    allAgents = allAgents,
                    gatewayUrl = gatewayUrl,
                    size = 44.dp,
                    livingState = resolveVoiceCallLivingState(phase, activity)
                )
                Box(
                    modifier = Modifier
                        .size(10.dp)
                        .scale(dotScale)
                        .clip(CircleShape)
                        .background(statusColor)
                )
            }

            Column(modifier = Modifier.weight(1f)) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Text(
                        text = agent.name.ifBlank { agent.id },
                        color = Color.White,
                        fontSize = 14.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false)
                    )
                    Surface(
                        shape = RoundedCornerShape(RokBotRadius.pill),
                        color = Color.White.copy(alpha = 0.12f)
                    ) {
                        Text(
                            text = "%02d:%02d".format(elapsedSec / 60, elapsedSec % 60),
                            color = Color.White,
                            fontSize = 11.5.sp,
                            fontWeight = FontWeight.SemiBold,
                            style = TextStyle(fontFeatureSettings = "tnum"),
                            modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp)
                        )
                    }
                }
                Spacer(Modifier.height(2.dp))
                Text(
                    text = if (isZh) statusText else statusText,
                    color = Color.White.copy(alpha = 0.74f),
                    fontSize = 12.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }

            Surface(
                onClick = {
                    haptics.switchToggle()
                    onToggleMute()
                },
                shape = CircleShape,
                color = if (isMuted) Color(0x38EF4444) else Color.White.copy(alpha = 0.14f),
                modifier = Modifier.size(38.dp)
            ) {
                Box(contentAlignment = Alignment.Center) {
                    Icon(
                        imageVector = if (isMuted) Icons.Rounded.MicOff else Icons.Rounded.Mic,
                        contentDescription = if (isMuted) tr("取消静音", "Unmute") else tr("静音", "Mute"),
                        tint = if (isMuted) Color(0xFFF87171) else Color.White,
                        modifier = Modifier.size(18.dp)
                    )
                }
            }

            Surface(
                onClick = {
                    haptics.confirm()
                    onHangup()
                },
                shape = CircleShape,
                color = Color(0xFFEF4444),
                modifier = Modifier.size(38.dp)
            ) {
                Box(contentAlignment = Alignment.Center) {
                    Icon(
                        imageVector = Icons.Rounded.CallEnd,
                        contentDescription = tr("挂断", "Hang up"),
                        tint = Color.White,
                        modifier = Modifier.size(18.dp)
                    )
                }
            }
        }
    }
}

@Composable
fun MinimizedCallTopBarButton(
    elapsedSec: Int,
    phase: VoiceCallPhase,
    isMuted: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    agent: AgentSummary? = null
) {
    val haptics = rememberRokBotHaptics()
    val interaction = remember { MutableInteractionSource() }
    val bgColor = when (phase) {
        VoiceCallPhase.FAILED -> Color(0xFFDC2626)
        VoiceCallPhase.RECONNECTING -> Color(0xFFD97706)
        else -> Color(0xFF16A34A)
    }
    val borderColor = when (phase) {
        VoiceCallPhase.FAILED -> Color(0xFFF87171)
        VoiceCallPhase.RECONNECTING -> Color(0xFFFBBF24)
        else -> Color(0xFF4ADE80)
    }
    val labelText = if (phase == VoiceCallPhase.CONNECTING && elapsedSec <= 0) {
        "…"
    } else {
        "%02d:%02d".format(elapsedSec / 60, elapsedSec % 60)
    }
    Surface(
        onClick = {
            haptics.tick()
            onClick()
        },
        interactionSource = interaction,
        shape = CircleShape,
        color = bgColor,
        border = BorderStroke(1.dp, borderColor),
        shadowElevation = 0.dp,
        tonalElevation = 0.dp,
        modifier = modifier
            .height(RokBotSize.circleButton)
            .rokBotPressScale(pressedScale = 0.95f, interactionSource = interaction)
            .rokBotSoftShadow(shapeRadiusDp = 20.dp)
    ) {
        Row(
            modifier = Modifier.padding(
                start = if (agent != null) 7.dp else 11.dp,
                end = 11.dp
            ),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp)
        ) {
            if (agent != null) {
                AgentAvatar(
                    agent = agent,
                    allAgents = emptyList(),
                    gatewayUrl = null,
                    size = 20.dp
                )
            }
            Icon(
                imageVector = if (isMuted) Icons.Rounded.MicOff else Icons.Rounded.Call,
                contentDescription = tr("回到通话", "Return to call"),
                tint = Color.White,
                modifier = Modifier.size(14.dp)
            )
            Text(
                text = labelText,
                color = Color.White,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                style = TextStyle(fontFeatureSettings = "tnum")
            )
        }
    }
}

@Composable
fun HiddenCallButton(
    elapsedSec: Int,
    agentName: String?,
    isMuted: Boolean,
    activity: VoiceCallActivity,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    agent: AgentSummary? = null
) {
    MinimizedCallTopBarButton(
        elapsedSec = elapsedSec,
        phase = VoiceCallPhase.LIVE,
        isMuted = isMuted,
        onClick = onClick,
        modifier = modifier,
        agent = agent
    )
}

/** Shown while user speech is being transcribed and the Bot is thinking. */
@Composable
fun VoiceCallPendingBar(
    isZh: Boolean,
    accentColor: Color,
    modifier: Modifier = Modifier
) {
    val transition = rememberInfiniteTransition(label = "voice_pending_bar")
    val pulse by transition.animateFloat(
        initialValue = 0.35f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 750, easing = FastOutSlowInEasing),
            repeatMode = RepeatMode.Reverse
        ),
        label = "voice_pending_alpha"
    )
    Surface(
        shape = RoundedCornerShape(RokBotRadius.pill),
        color = accentColor.copy(alpha = 0.16f),
        border = BorderStroke(RokBotSize.border, accentColor.copy(alpha = 0.36f)),
        modifier = modifier
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            CircularProgressIndicator(
                modifier = Modifier.size(13.dp),
                strokeWidth = 2.dp,
                color = accentColor
            )
            Text(
                text = if (isZh) "正在识别与思考…" else "Transcribing & thinking…",
                color = Color.White.copy(alpha = 0.72f + 0.28f * pulse),
                fontSize = 12.sp,
                fontWeight = FontWeight.Medium
            )
        }
    }
}

/**
 * Root-level Voice Call host mounted in [MainActivity] above [RokBotNavHost] so calls survive
 * route changes and display [VoiceCallIsland] when minimized.
 */
@Composable
fun VoiceCallSessionHost(
    controller: VoiceCallSessionController,
    repository: ChatRepository,
    isOnChatOrDetailRoute: Boolean,
    showFloatingMinimizedPill: Boolean = false,
    modifier: Modifier = Modifier
) {
    val agent = controller.activeAgent ?: return
    Box(modifier = modifier.fillMaxSize()) {
        key(controller.sessionKey) {
            VoiceCallSessionContent(
                agent = agent,
                allAgents = controller.allAgents,
                gatewayUrl = controller.gatewayUrl,
                repository = repository,
                controller = controller,
                isSheetVisible = controller.isSheetVisible,
                showFloatingMinimizedPill = showFloatingMinimizedPill,
                onMinimize = { controller.minimizeSheet() },
                onExpand = { controller.expandSheet() },
                onDismiss = { controller.clearSession() }
            )
        }
    }
}

/** Backwards-compatible standalone entry point if invoked directly outside [VoiceCallSessionHost]. */
@Composable
fun VoiceCallOverlay(
    agent: AgentSummary,
    allAgents: List<AgentSummary>,
    gatewayUrl: String?,
    repository: ChatRepository,
    onDismiss: () -> Unit,
    onRegisterVoiceTurnSender: (((String) -> Boolean)?) -> Unit = {},
    modifier: Modifier = Modifier
) {
    val standaloneController = remember(agent.id) {
        VoiceCallSessionController().apply {
            startOrExpandCall(agent, allAgents, gatewayUrl)
        }
    }
    DisposableEffect(standaloneController) {
        onDispose { standaloneController.clearSession() }
    }
    VoiceCallSessionContent(
        agent = agent,
        allAgents = allAgents,
        gatewayUrl = gatewayUrl,
        repository = repository,
        controller = standaloneController,
        isSheetVisible = standaloneController.isSheetVisible,
        onMinimize = { standaloneController.minimizeSheet() },
        onExpand = { standaloneController.expandSheet() },
        onDismiss = onDismiss,
        onRegisterVoiceTurnSender = onRegisterVoiceTurnSender,
        modifier = modifier
    )
}

@OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3Api::class)
@Composable
internal fun VoiceCallSessionContent(
    agent: AgentSummary,
    allAgents: List<AgentSummary>,
    gatewayUrl: String?,
    repository: ChatRepository,
    controller: VoiceCallSessionController,
    isSheetVisible: Boolean,
    showFloatingMinimizedPill: Boolean = false,
    onMinimize: () -> Unit,
    onExpand: () -> Unit,
    onDismiss: () -> Unit,
    onRegisterVoiceTurnSender: (((String) -> Boolean)?) -> Unit = {},
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    val colors = RokBotPalette
    val botTint = LocalBotTint.current
    val isZh = LocalIsChinese.current
    val scope = rememberCoroutineScope()
    val haptics = rememberRokBotHaptics()
    val backSwipeLock = LocalBackSwipeLock.current
    DisposableEffect(backSwipeLock, isSheetVisible) {
        if (backSwipeLock != null && isSheetVisible) backSwipeLock.overlayLockCount += 1
        onDispose {
            if (backSwipeLock != null && isSheetVisible) {
                backSwipeLock.overlayLockCount = (backSwipeLock.overlayLockCount - 1).coerceAtLeast(0)
            }
        }
    }
    val accentColor = if (botTint.enabled) botTint.strong else colors.blueAccent
    val onAccentColor = if (botTint.enabled) botTint.onSolid else colors.accentText

    var hasPermission by remember {
        mutableStateOf(
            ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        )
    }
    var micUnavailable by remember { mutableStateOf(false) }
    var micPermissionDenied by remember { mutableStateOf(false) }
    val permLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        hasPermission = granted
        if (!granted) {
            micUnavailable = true
            micPermissionDenied = true
        } else {
            micPermissionDenied = false
        }
    }
    LaunchedEffect(Unit) {
        if (!hasPermission) permLauncher.launch(Manifest.permission.RECORD_AUDIO)
    }

    val langPrefs = remember { context.getSharedPreferences("rokbot_voice_lang", Context.MODE_PRIVATE) }
    val savedPref = remember(agent.id) { repository.getBotVoicePreference(agent.id) }
    var selectedLanguage by remember(agent.id) {
        mutableStateOf(langPrefs.getString("lang_${agent.id}", "auto") ?: "auto")
    }
    var selectedVadPacing by remember(agent.id) {
        mutableStateOf(VoiceVadPacing.fromId(langPrefs.getString("vad_pacing_${agent.id}", null)))
    }
    var selectedVoiceId by remember(agent.id) { mutableStateOf(savedPref?.resolvedId) }
    var selectedSpeed by remember(agent.id) {
        mutableFloatStateOf((savedPref?.speed ?: 1.0f).coerceIn(0.5f, 2.0f))
    }

    val callId = remember(controller.sessionKey) {
        controller.activeCallId?.takeIf { it.isNotBlank() } ?: UUID.randomUUID().toString()
    }
    val callStartedAtMs = remember(controller.sessionKey) { System.currentTimeMillis() }
    var currentAgent by remember(controller.sessionKey) { mutableStateOf(agent) }
    var showTransferSheet by remember { mutableStateOf(false) }
    var transferringCall by remember { mutableStateOf(false) }

    var phase by remember { mutableStateOf(VoiceCallPhase.CONNECTING) }
    var activity by remember { mutableStateOf(VoiceCallActivity.QUIET) }
    var reconnectAttempt by remember { mutableIntStateOf(0) }
    var userEndedCall by remember { mutableStateOf(false) }
    var connectFeedbackPlayed by remember { mutableStateOf(false) }
    var receiptRecorded by remember { mutableStateOf(false) }

    var transcriptLine by remember { mutableStateOf("") }
    var userSubtitleLine by remember { mutableStateOf("") }
    val liveTurns = remember { mutableStateListOf<LiveVoiceTurn>() }
    var liveInputText by remember { mutableStateOf("") }
    var errorLine by remember { mutableStateOf<String?>(null) }

    var isMuted by remember { mutableStateOf(false) }
    var audioFocusState by remember { mutableStateOf(VoiceAudioFocusState()) }
    var audioRoute by remember { mutableStateOf(VoiceAudioRoute.SPEAKER) }
    var bluetoothAvailable by remember { mutableStateOf(false) }
    var elapsedSec by remember { mutableIntStateOf(0) }
    var micRmsLevel by remember { mutableFloatStateOf(0f) }
    var speakerRmsLevel by remember { mutableFloatStateOf(0f) }
    val rmsWaveformHistory = remember { mutableStateListOf<Float>() }
    var hasUncommittedSpeech by remember { mutableStateOf(false) }

    var showFeedbackSheet by remember { mutableStateOf(false) }
    var feedbackSubmitted by remember { mutableStateOf(false) }
    var feedbackRating by remember { mutableStateOf<String?>(null) }
    var feedbackComment by remember { mutableStateOf("") }

    var voiceOptions by remember { mutableStateOf<VoiceOptionsResponse?>(null) }
    var loadingVoiceOptions by remember { mutableStateOf(false) }
    var preferenceFeedback by remember { mutableStateOf<String?>(null) }

    val wsRef = remember { mutableStateOf<WebSocket?>(null) }
    val audioTrackRef = remember { mutableStateOf<AudioTrack?>(null) }
    val mediaPlayerRef = remember { mutableStateOf<MediaPlayer?>(null) }
    val mp3PlaybackJobRef = remember { mutableStateOf<kotlinx.coroutines.Job?>(null) }
    val remoteHangupEndingRef = remember { mutableStateOf<String?>(null) }
    val remoteHangupJobRef = remember { mutableStateOf<kotlinx.coroutines.Job?>(null) }
    val audioQueueGate = remember { VoiceAudioQueueGate() }
    val cancelledResponseTracker = remember { VoiceCancelledResponseTracker() }
    val audioChunkQueue = remember { Channel<QueuedVoiceAudioChunk>(Channel.UNLIMITED) }
    val pcmChunkQueue = remember { Channel<Pair<Long, ByteArray>>(Channel.UNLIMITED) }
    val responseDoneForCurrentIdRef = remember { mutableStateOf(false) }
    val currentResponseIdRef = remember { mutableStateOf<String?>(null) }
    val currentResponseItemIdRef = remember { mutableStateOf<String?>(null) }
    val receivedMp3RespIdRef = remember { mutableStateOf<String?>(null) }
    val receivedAudioRespIdRef = remember { mutableStateOf<String?>(null) }
    val playedAudioBytesRef = remember { mutableLongStateOf(0L) }
    val audioTrackWrittenFramesRef = remember { mutableLongStateOf(0L) }
    val vadRef = remember { ClientSilenceVad() }
    val latestOnDismiss by rememberUpdatedState(onDismiss)

    // Keep controller state mirrored for HiddenCallButton
    LaunchedEffect(phase, activity, elapsedSec, isMuted) {
        controller.phase = phase
        controller.activity = activity
        controller.elapsedSec = elapsedSec
        controller.isMuted = isMuted
    }

    fun pushWaveformSample(rms: Float) {
        val clamped = rms.coerceIn(0f, 1f)
        if (rmsWaveformHistory.size >= 24) {
            rmsWaveformHistory.removeAt(0)
        }
        rmsWaveformHistory.add(clamped)
    }

    val mergedVoices = remember(voiceOptions, selectedLanguage) {
        val byId = LinkedHashMap<String, VoiceOption>()
        voiceOptions?.voices.orEmpty().forEach { v ->
            if (v.id.isNotBlank()) byId[v.id] = v
        }
        CURATED_TTS_VOICES.forEach { v ->
            byId.putIfAbsent(v.id, v)
        }
        val all = byId.values.toList()
        when {
            selectedLanguage.startsWith("zh") -> all.sortedByDescending { it.language?.startsWith("zh") == true }
            selectedLanguage.startsWith("en") -> all.sortedByDescending { it.language?.startsWith("en") == true }
            else -> all
        }
    }

    fun applyAudioRoute(route: VoiceAudioRoute) {
        audioRoute = route
        val am = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
        applyAudioRoutingCompat(am, route)
    }

    fun stopActivePlayback() {
        audioQueueGate.advanceGeneration()
        while (audioChunkQueue.tryReceive().isSuccess) {
            // Drain all queued sentence chunks on barge-in or hangup
        }
        while (pcmChunkQueue.tryReceive().isSuccess) {
            // Drain all queued PCM chunks on barge-in or hangup
        }
        mp3PlaybackJobRef.value?.cancel()
        mp3PlaybackJobRef.value = null
        runCatching { mediaPlayerRef.value?.stop() }
        runCatching { mediaPlayerRef.value?.release() }
        mediaPlayerRef.value = null
        runCatching {
            audioTrackRef.value?.pause()
            audioTrackRef.value?.flush()
            audioTrackRef.value?.play()
        }
        audioTrackWrittenFramesRef.longValue = 0L
        playedAudioBytesRef.longValue = 0L
        currentResponseItemIdRef.value = null
        speakerRmsLevel = 0f
        if (activity == VoiceCallActivity.AGENT_SPEAKING) {
            activity = VoiceCallActivity.QUIET
        }
    }

    fun commitPendingAssistantTranscriptIfNeeded() {
        val replyText = transcriptLine.trim()
        if (replyText.isNotBlank()) {
            val last = liveTurns.lastOrNull()
            if (last == null || last.role != "assistant" || last.text.trim() != replyText) {
                liveTurns.add(
                    LiveVoiceTurn(
                        id = "a-${System.currentTimeMillis()}-${liveTurns.size}",
                        role = "assistant",
                        text = replyText,
                        timestampMs = System.currentTimeMillis()
                    )
                )
            }
        }
        transcriptLine = ""
    }

    fun performBargeIn(webSocket: WebSocket?) {
        // Capture item ID and playedMs BEFORE stopActivePlayback() clears them!
        val truncation = computeBargeInTruncation(
            activeItemId = currentResponseItemIdRef.value,
            playedAudioBytes = playedAudioBytesRef.longValue,
            sampleRateHz = VOICE_SAMPLE_RATE_HZ
        )
        cancelledResponseTracker.markCancelled(
            responseId = currentResponseIdRef.value,
            itemId = currentResponseItemIdRef.value
        )
        commitPendingAssistantTranscriptIfNeeded()
        responseDoneForCurrentIdRef.value = false
        stopActivePlayback()
        if (webSocket != null) {
            runCatching {
                webSocket.send(buildJsonObject { put("type", "response.cancel") }.toString())
                if (!truncation.itemId.isNullOrBlank()) {
                    webSocket.send(
                        buildJsonObject {
                            put("type", "conversation.item.truncate")
                            put("item_id", truncation.itemId)
                            put("content_index", 0)
                            put("audio_end_ms", truncation.playedMs)
                        }.toString()
                    )
                }
            }
        }
    }

    fun playSynthesizedAudio(bytes: ByteArray, ext: String, responseId: String = currentResponseIdRef.value ?: "") {
        if (bytes.isEmpty() || phase == VoiceCallPhase.ENDING || userEndedCall) return
        audioChunkQueue.trySend(
            QueuedVoiceAudioChunk(
                responseId = responseId,
                bytes = bytes,
                ext = ext,
                generation = audioQueueGate.currentGeneration()
            )
        )
    }

    fun persistVoicePref(voiceId: String?, speed: Float, language: String = selectedLanguage) {
        val snappedSpeed = ((speed * 100f).roundToInt() / 100f).coerceIn(0.5f, 2.0f)
        repository.saveBotVoicePreference(agent.id, voiceId, snappedSpeed)
        langPrefs.edit().putString("lang_${agent.id}", language).apply()
        scope.launch {
            runCatching { repository.api.setVoicePreference(agent.id, voiceId, snappedSpeed) }
                .onSuccess { res ->
                    preferenceFeedback = if (res.applied) {
                        if (isZh) "已应用，将从下一句回复开始生效。" else "Applied. Takes effect on the next reply."
                    } else {
                        if (isZh) "已保存，下次通话生效。" else "Saved. Takes effect on the next call."
                    }
                }
            runCatching {
                wsRef.value?.send(
                    buildJsonObject {
                        put("type", "session.update")
                        putJsonObject("session") {
                            if (!voiceId.isNullOrBlank()) put("voice", voiceId)
                            put("speed", snappedSpeed)
                            if (language != "auto") put("language", language)
                            val pacing = selectedVadPacing
                            if (pacing.silenceMs != null) {
                                putJsonObject("turn_detection") {
                                    put("type", "server_vad")
                                    put("silence_duration_ms", pacing.silenceMs)
                                }
                            } else {
                                put("turn_detection", JsonNull)
                            }
                        }
                    }.toString()
                )
            }
        }
    }

    fun applyVadPacing(pacing: VoiceVadPacing) {
        selectedVadPacing = pacing
        langPrefs.edit().putString("vad_pacing_${agent.id}", pacing.id).apply()
        vadRef.updatePacing(pacing)
        preferenceFeedback = if (isZh) {
            "已应用断句节奏：${pacing.zhLabel}"
        } else {
            "Turn pacing: ${pacing.enLabel}"
        }
        runCatching {
            wsRef.value?.send(
                buildJsonObject {
                    put("type", "session.update")
                    putJsonObject("session") {
                        if (pacing.silenceMs != null) {
                            putJsonObject("turn_detection") {
                                put("type", "server_vad")
                                put("silence_duration_ms", pacing.silenceMs)
                            }
                        } else {
                            put("turn_detection", JsonNull)
                        }
                    }
                }.toString()
            )
        }
    }

    fun commitVoiceAudioBuffer(manual: Boolean): Boolean {
        val ws = wsRef.value ?: return false
        if (phase != VoiceCallPhase.LIVE) return false
        if (manual) {
            vadRef.onManualCommit()
        }
        hasUncommittedSpeech = false
        val sent = runCatching {
            ws.send(buildJsonObject { put("type", "input_audio_buffer.commit") }.toString())
        }.getOrDefault(false)
        if (sent) {
            activity = VoiceCallActivity.AGENT_THINKING
        }
        return sent
    }

    fun sendVoiceTextTurn(rawText: String): Boolean {
        val trimmed = rawText.trim()
        if (trimmed.isEmpty()) return false
        val ws = wsRef.value ?: return false
        if (phase != VoiceCallPhase.LIVE) return false
        val createFrame = buildJsonObject {
            put("type", "conversation.item.create")
            putJsonObject("item") {
                put("type", "message")
                put("role", "user")
                putJsonArray("content") {
                    addJsonObject {
                        put("type", "input_text")
                        put("text", trimmed)
                    }
                }
            }
        }.toString()
        val respFrame = buildJsonObject {
            put("type", "response.create")
        }.toString()
        val okCreate = runCatching { ws.send(createFrame) }.getOrDefault(false)
        val okResp = if (okCreate) runCatching { ws.send(respFrame) }.getOrDefault(false) else false
        if (okCreate) {
            userSubtitleLine = trimmed
            transcriptLine = ""
            liveTurns.add(
                LiveVoiceTurn(
                    id = "u-${System.currentTimeMillis()}-${liveTurns.size}",
                    role = "user",
                    text = trimmed,
                    timestampMs = System.currentTimeMillis()
                )
            )
            activity = VoiceCallActivity.AGENT_THINKING
        }
        return okCreate && okResp
    }

    fun recordCallReceiptOnce(ending: String) {
        if (receiptRecorded) return
        if (liveTurns.isEmpty() && elapsedSec <= 0) return
        receiptRecorded = true
        val endedAtMs = System.currentTimeMillis()
        val durationMs = maxOf(elapsedSec * 1000L, endedAtMs - callStartedAtMs).coerceAtLeast(0L)
        val modelTurns = liveTurns.map { t ->
            VoiceCallTurn(
                id = t.id,
                speaker = t.role,
                text = t.text,
                atMs = t.timestampMs,
                timestampMs = t.timestampMs
            )
        }
        repository.recordAndInsertOptimisticVoiceCallReceipt(
            agentId = agent.id,
            callId = callId,
            startedAtMs = callStartedAtMs,
            endedAtMs = endedAtMs,
            durationMs = durationMs,
            turns = modelTurns,
            ending = ending
        )
    }

    fun finalizeRemoteHangup(ending: String = "agent-ended", showToast: Boolean = true) {
        if (userEndedCall) return
        userEndedCall = true
        remoteHangupJobRef.value?.cancel()
        remoteHangupJobRef.value = null
        remoteHangupEndingRef.value = null
        phase = VoiceCallPhase.ENDING
        activity = VoiceCallActivity.QUIET
        commitPendingAssistantTranscriptIfNeeded()
        scope.launch(Dispatchers.IO) { playVoiceCallChime(isConnect = false) }
        stopActivePlayback()
        runCatching {
            wsRef.value?.close(
                1000,
                if (ending == "agent-ended") "Ended by assistant" else "Remote closed"
            )
        }
        wsRef.value = null
        VoiceCallService.stop(context)
        recordCallReceiptOnce(ending = ending)
        if (showToast && ending == "agent-ended") {
            val botName = currentAgent.name
            val msg = if (isZh) "$botName 已挂断通话" else "$botName ended the call"
            Toast.makeText(context, msg, Toast.LENGTH_SHORT).show()
        }
        controller.minimizeSheet()
        latestOnDismiss()
    }

    fun sendPlaybackDoneIfNeeded(webSocket: WebSocket?) {
        val itemId = currentResponseItemIdRef.value
        if (!itemId.isNullOrBlank() && webSocket != null) {
            runCatching {
                webSocket.send(
                    buildJsonObject {
                        put("type", "response.playback.done")
                        put("item_id", itemId)
                    }.toString()
                )
            }
        }
        val pendingEnding = remoteHangupEndingRef.value
        if (pendingEnding != null) {
            remoteHangupJobRef.value?.cancel()
            remoteHangupJobRef.value = scope.launch(Dispatchers.Main) {
                delay(200L)
                finalizeRemoteHangup(
                    ending = pendingEnding,
                    showToast = pendingEnding == "agent-ended"
                )
            }
        }
    }

    fun triggerHangup() {
        if (userEndedCall) return
        remoteHangupJobRef.value?.cancel()
        remoteHangupJobRef.value = null
        remoteHangupEndingRef.value = null
        userEndedCall = true
        phase = VoiceCallPhase.ENDING
        activity = VoiceCallActivity.QUIET
        haptics.heavyClick()
        scope.launch(Dispatchers.IO) { playVoiceCallChime(isConnect = false) }
        stopActivePlayback()
        runCatching {
            wsRef.value?.send(buildJsonObject { put("type", "session.close") }.toString())
            wsRef.value?.close(1000, "User ended call")
        }
        wsRef.value = null
        VoiceCallService.stop(context)
        recordCallReceiptOnce(ending = "user-ended")
        controller.minimizeSheet()
        // Post-call feedback sheet intentionally disabled per user preference.
        latestOnDismiss()
    }

    // Load real voice options upfront
    LaunchedEffect(agent.id) {
        if (voiceOptions == null && !loadingVoiceOptions) {
            loadingVoiceOptions = true
            voiceOptions = runCatching { repository.api.getVoiceOptions() }.getOrNull()
            loadingVoiceOptions = false
        }
    }

    // Expose live voice turn sender, mute toggle & hangup trigger to ChatScreen / Controller
    DisposableEffect(currentAgent.id, controller) {
        val sender: (String) -> Boolean = { text -> sendVoiceTextTurn(text) }
        controller.registerTurnSender(sender)
        controller.registerHangupTrigger { triggerHangup() }
        controller.registerMuteToggleTrigger {
            val nextMuted = !isMuted
            isMuted = nextMuted
            audioFocusState = audioFocusState.copy(isMuted = nextMuted, pausedByFocusLoss = false)
        }
        onRegisterVoiceTurnSender(sender)
        onDispose {
            controller.registerTurnSender(null)
            controller.registerHangupTrigger(null)
            controller.registerMuteToggleTrigger(null)
            onRegisterVoiceTurnSender(null)
        }
    }

    fun handleTransferredEvent(toAgentId: String, toAgentName: String, greeting: String?) {
        val target = allAgents.find { it.id == toAgentId }
            ?: currentAgent.copy(id = toAgentId, name = toAgentName.ifBlank { toAgentId })
        currentAgent = target
        controller.updateTransferredAgent(target)
        val notice = if (isZh) "已转接至 ${target.name}" else "Transferred to ${target.name}"
        if (liveTurns.lastOrNull()?.text != notice) {
            liveTurns.add(
                LiveVoiceTurn(
                    id = "xfer-${System.currentTimeMillis()}-${liveTurns.size}",
                    role = "assistant",
                    text = notice,
                    timestampMs = System.currentTimeMillis()
                )
            )
        }
        if (!greeting.isNullOrBlank() && liveTurns.lastOrNull()?.text != greeting) {
            liveTurns.add(
                LiveVoiceTurn(
                    id = "xgreet-${System.currentTimeMillis()}-${liveTurns.size}",
                    role = "assistant",
                    text = greeting,
                    timestampMs = System.currentTimeMillis()
                )
            )
        }
    }

    fun transferCallTo(target: AgentSummary, reason: String?) {
        if (transferringCall || target.id == currentAgent.id) return
        transferringCall = true
        val snapshotTurns = liveTurns.map { t ->
            VoiceCallTurn(
                id = t.id,
                speaker = t.role,
                text = t.text,
                atMs = t.timestampMs,
                timestampMs = t.timestampMs
            )
        }
        scope.launch {
            runCatching {
                repository.api.transferVoiceCall(
                    callId = callId,
                    fromAgentId = currentAgent.id,
                    toAgentId = target.id,
                    reason = reason,
                    turns = snapshotTurns
                )
            }.onSuccess { res ->
                haptics.confirm()
                showTransferSheet = false
                handleTransferredEvent(
                    toAgentId = res.toAgentId.ifBlank { target.id },
                    toAgentName = res.toAgentName.ifBlank { target.name },
                    greeting = res.handoffGreeting
                )
                Toast.makeText(
                    context,
                    if (isZh) "已转接至 ${target.name}" else "Transferred to ${target.name}",
                    Toast.LENGTH_SHORT
                ).show()
            }.onFailure { err ->
                haptics.reject()
                Toast.makeText(
                    context,
                    err.message ?: if (isZh) "转接失败" else "Transfer failed",
                    Toast.LENGTH_SHORT
                ).show()
            }
            transferringCall = false
        }
    }

    // Foreground microphone service & notification actions
    DisposableEffect(agent.id, hasPermission) {
        VoiceCallService.setActionListener(object : VoiceCallService.ActionListener {
            override fun onToggleMute() {
                scope.launch(Dispatchers.Main) {
                    isMuted = !isMuted
                    audioFocusState = audioFocusState.copy(isMuted = isMuted, pausedByFocusLoss = false)
                }
            }

            override fun onEndCall() {
                scope.launch(Dispatchers.Main) { triggerHangup() }
            }
        })
        if (hasPermission) {
            VoiceCallService.start(context, agent.id, agent.name.ifBlank { agent.id }, callStartedAtMs)
        }
        onDispose {
            VoiceCallService.stop(context)
        }
    }

    val latestBotCaption = liveTurns.lastOrNull { it.role != "user" && it.text.isNotBlank() }?.text
    LaunchedEffect(isMuted, phase, hasPermission, latestBotCaption) {
        if (hasPermission && (phase == VoiceCallPhase.LIVE || phase == VoiceCallPhase.RECONNECTING)) {
            val status = when {
                phase == VoiceCallPhase.RECONNECTING -> if (isZh) "语音重连中…" else "Reconnecting…"
                isMuted -> if (isZh) "麦克风已静音" else "Microphone muted"
                else -> if (isZh) "实时语音通话中" else "Voice call active"
            }
            VoiceCallService.updateStatus(
                context,
                agent.id,
                agent.name.ifBlank { agent.id },
                status,
                isMuted,
                latestBotCaption,
                callStartedAtMs
            )
        }
    }

    LaunchedEffect(phase) {
        if (phase == VoiceCallPhase.LIVE || phase == VoiceCallPhase.RECONNECTING) {
            while (isActive) {
                delay(1000L)
                if (phase == VoiceCallPhase.LIVE) {
                    elapsedSec++
                    if (elapsedSec % 5 == 0) {
                        val turnsSnapshot = liveTurns.map { t ->
                            VoiceCallTurn(
                                id = t.id,
                                speaker = t.role,
                                text = t.text,
                                atMs = t.timestampMs,
                                timestampMs = t.timestampMs
                            )
                        }
                        repository.checkpointActiveVoiceCall(
                            agentId = agent.id,
                            agentName = agent.name.ifBlank { agent.id },
                            callId = callId,
                            startedAtMs = callStartedAtMs,
                            turns = turnsSnapshot
                        )
                    }
                }
            }
        }
    }

    LaunchedEffect(liveTurns.size, phase) {
        if ((phase == VoiceCallPhase.LIVE || phase == VoiceCallPhase.RECONNECTING) &&
            !userEndedCall &&
            !receiptRecorded &&
            liveTurns.isNotEmpty()
        ) {
            val turnsSnapshot = liveTurns.map { t ->
                VoiceCallTurn(
                    id = t.id,
                    speaker = t.role,
                    text = t.text,
                    atMs = t.timestampMs,
                    timestampMs = t.timestampMs
                )
            }
            repository.checkpointActiveVoiceCall(
                agentId = agent.id,
                agentName = agent.name.ifBlank { agent.id },
                callId = callId,
                startedAtMs = callStartedAtMs,
                turns = turnsSnapshot
            )
        }
    }

    // WebSocket + AudioFocus + CommunicationDevice + Playback session lifecycle
    DisposableEffect(agent.id, reconnectAttempt) {
        val sampleRate = VOICE_SAMPLE_RATE_HZ
        val audioAttrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()

        val audioMgr = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        var focusRequest: AudioFocusRequest? = null
        val focusListener = AudioManager.OnAudioFocusChangeListener { change ->
            scope.launch(Dispatchers.Main) {
                val next = reduceAudioFocusChange(audioFocusState.copy(isMuted = isMuted), change)
                audioFocusState = next
                if (next.isMuted != isMuted) {
                    isMuted = next.isMuted
                }
                if (next.pausedByFocusLoss) {
                    runCatching { mediaPlayerRef.value?.pause() }
                    runCatching { audioTrackRef.value?.pause() }
                } else {
                    val vol = if (next.isDucking) 0.25f else 1.0f
                    runCatching { mediaPlayerRef.value?.setVolume(vol, vol) }
                    runCatching { audioTrackRef.value?.setVolume(vol) }
                    if (change == AudioManager.AUDIOFOCUS_GAIN) {
                        runCatching { mediaPlayerRef.value?.start() }
                        runCatching { audioTrackRef.value?.play() }
                    }
                }
            }
        }

        // Request audio focus & apply communication routing BEFORE creating AudioTrack
        // so Android 12+ routes playback to the active speaker/earpiece/Bluetooth device.
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                focusRequest = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)
                    .setAudioAttributes(audioAttrs)
                    .setAcceptsDelayedFocusGain(false)
                    .setOnAudioFocusChangeListener(focusListener)
                    .build()
                focusRequest?.let { audioMgr?.requestAudioFocus(it) }
            }
            audioMgr?.mode = AudioManager.MODE_IN_COMMUNICATION
            val btConnected = hasBluetoothCommunicationDevice(audioMgr)
            bluetoothAvailable = btConnected
            val initialRoute = if (btConnected) VoiceAudioRoute.BLUETOOTH else audioRoute
            audioRoute = initialRoute
            applyAudioRoutingCompat(audioMgr, initialRoute)
        }

        val track = runCatching {
            val minPlayBuf = AudioTrack.getMinBufferSize(
                sampleRate,
                AudioFormat.CHANNEL_OUT_MONO,
                AudioFormat.ENCODING_PCM_16BIT
            )
            AudioTrack.Builder()
                .setAudioAttributes(audioAttrs)
                .setAudioFormat(
                    AudioFormat.Builder()
                        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                        .setSampleRate(sampleRate)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                        .build()
                )
                .setBufferSizeInBytes(maxOf(minPlayBuf * 2, sampleRate))
                .setTransferMode(AudioTrack.MODE_STREAM)
                .build()
                .also {
                    it.setVolume(1.0f)
                    it.play()
                }
        }.getOrNull()
        audioTrackWrittenFramesRef.longValue = 0L
        audioTrackRef.value = track

        val pcmQueueConsumerJob = scope.launch(Dispatchers.IO) {
            for ((chunkGen, pcm) in pcmChunkQueue) {
                if (phase == VoiceCallPhase.ENDING || userEndedCall) break
                if (!audioQueueGate.shouldPlay(chunkGen) || pcm.isEmpty()) continue
                val activeTrack = audioTrackRef.value ?: continue
                if (activeTrack.playState != AudioTrack.PLAYSTATE_PLAYING) {
                    runCatching { activeTrack.play() }
                }
                val written = runCatching { activeTrack.write(pcm, 0, pcm.size) }.getOrDefault(0)
                if (written > 0) {
                    audioTrackWrittenFramesRef.longValue += (written / 2).toLong()
                    playedAudioBytesRef.longValue += written.toLong()
                    val frameRms = computePcm16Rms(pcm, written)
                    scope.launch(Dispatchers.Main) {
                        activity = VoiceCallActivity.AGENT_SPEAKING
                        speakerRmsLevel = frameRms
                        pushWaveformSample(frameRms)
                    }
                }
                if (pcmChunkQueue.isEmpty && audioChunkQueue.isEmpty && responseDoneForCurrentIdRef.value) {
                    val targetFrames = audioTrackWrittenFramesRef.longValue
                    awaitAudioTrackDrain(
                        track = activeTrack,
                        targetFrames = targetFrames,
                        sampleRate = sampleRate,
                        shouldContinue = {
                            isActive &&
                                audioQueueGate.shouldPlay(chunkGen) &&
                                phase != VoiceCallPhase.ENDING &&
                                !userEndedCall &&
                                pcmChunkQueue.isEmpty &&
                                audioChunkQueue.isEmpty
                        }
                    )
                    if (pcmChunkQueue.isEmpty && audioChunkQueue.isEmpty && audioQueueGate.shouldPlay(chunkGen)) {
                        scope.launch(Dispatchers.Main) {
                            sendPlaybackDoneIfNeeded(wsRef.value)
                            speakerRmsLevel = 0f
                            if (activity == VoiceCallActivity.AGENT_SPEAKING) {
                                activity = VoiceCallActivity.QUIET
                            }
                        }
                    }
                }
            }
        }

        val audioQueueConsumerJob = scope.launch {
            for (chunk in audioChunkQueue) {
                if (phase == VoiceCallPhase.ENDING || userEndedCall) break
                val chunkGen = chunk.generation
                if (!audioQueueGate.shouldPlay(chunkGen) || chunk.bytes.isEmpty()) continue
                val chunkJob = launch {
                    runCatching {
                        val file = withContext(Dispatchers.IO) {
                            File(context.cacheDir, "voice_live_${System.currentTimeMillis()}.${chunk.ext}").also { f ->
                                FileOutputStream(f).use { it.write(chunk.bytes) }
                            }
                        }
                        if (!audioQueueGate.shouldPlay(chunkGen) || phase == VoiceCallPhase.ENDING || userEndedCall) {
                            runCatching { file.delete() }
                            return@launch
                        }

                        val decodedOk = withContext(Dispatchers.IO) {
                            playFileAsPcmWithRealRms(
                                file = file,
                                sharedTrack = audioTrackRef.value,
                                onSharedTrackFramesWritten = { frames ->
                                    audioTrackWrittenFramesRef.longValue += frames
                                },
                                shouldContinue = {
                                    isActive &&
                                        audioQueueGate.shouldPlay(chunkGen) &&
                                        phase != VoiceCallPhase.ENDING &&
                                        !userEndedCall
                                },
                                onPlaybackStarted = {
                                    scope.launch(Dispatchers.Main) { activity = VoiceCallActivity.AGENT_SPEAKING }
                                },
                                onPcmPlayed = { eq24kBytes, rms ->
                                    playedAudioBytesRef.longValue += eq24kBytes
                                    scope.launch(Dispatchers.Main) {
                                        speakerRmsLevel = rms
                                        pushWaveformSample(rms)
                                    }
                                }
                            )
                        }

                        if (decodedOk) {
                            runCatching { file.delete() }
                            return@launch
                        }

                        if (!audioQueueGate.shouldPlay(chunkGen) || phase == VoiceCallPhase.ENDING || userEndedCall) {
                            runCatching { file.delete() }
                            return@launch
                        }

                        // Suspending MediaPlayer fallback so sequential sentence chunks NEVER overlap
                        runCatching { mediaPlayerRef.value?.stop() }
                        runCatching { mediaPlayerRef.value?.release() }
                        mediaPlayerRef.value = null
                        val attrs = AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build()
                        val mp = withContext(Dispatchers.IO) {
                            MediaPlayer().apply {
                                setAudioAttributes(attrs)
                                setDataSource(file.absolutePath)
                                prepare()
                            }
                        }
                        mediaPlayerRef.value = mp
                        activity = VoiceCallActivity.AGENT_SPEAKING
                        suspendCancellableCoroutine<Unit> { cont ->
                            mp.setOnCompletionListener { finished ->
                                runCatching { finished.release() }
                                runCatching { file.delete() }
                                if (mediaPlayerRef.value === finished) mediaPlayerRef.value = null
                                if (cont.isActive) cont.resume(Unit)
                            }
                            mp.setOnErrorListener { failed, _, _ ->
                                runCatching { failed.release() }
                                runCatching { file.delete() }
                                if (mediaPlayerRef.value === failed) mediaPlayerRef.value = null
                                if (cont.isActive) cont.resume(Unit)
                                true
                            }
                            cont.invokeOnCancellation {
                                runCatching { mp.stop() }
                                runCatching { mp.release() }
                                runCatching { file.delete() }
                                if (mediaPlayerRef.value === mp) mediaPlayerRef.value = null
                            }
                            mp.start()
                        }
                    }
                }
                mp3PlaybackJobRef.value = chunkJob
                chunkJob.join()
                if (mp3PlaybackJobRef.value === chunkJob) {
                    mp3PlaybackJobRef.value = null
                }
                if (audioChunkQueue.isEmpty && pcmChunkQueue.isEmpty && (responseDoneForCurrentIdRef.value || !audioQueueGate.shouldPlay(chunkGen))) {
                    if (responseDoneForCurrentIdRef.value && audioQueueGate.shouldPlay(chunkGen)) {
                        val targetFrames = audioTrackWrittenFramesRef.longValue
                        withContext(Dispatchers.IO) {
                            awaitAudioTrackDrain(
                                track = audioTrackRef.value,
                                targetFrames = targetFrames,
                                sampleRate = sampleRate,
                                shouldContinue = {
                                    isActive &&
                                        audioQueueGate.shouldPlay(chunkGen) &&
                                        phase != VoiceCallPhase.ENDING &&
                                        !userEndedCall &&
                                        audioChunkQueue.isEmpty &&
                                        pcmChunkQueue.isEmpty
                                }
                            )
                        }
                        if (audioChunkQueue.isEmpty && pcmChunkQueue.isEmpty && audioQueueGate.shouldPlay(chunkGen)) {
                            sendPlaybackDoneIfNeeded(wsRef.value)
                            speakerRmsLevel = 0f
                            if (activity == VoiceCallActivity.AGENT_SPEAKING) {
                                activity = VoiceCallActivity.QUIET
                            }
                        }
                    } else {
                        speakerRmsLevel = 0f
                        if (activity == VoiceCallActivity.AGENT_SPEAKING) {
                            activity = VoiceCallActivity.QUIET
                        }
                    }
                }
            }
        }

        val wsJob = scope.launch(Dispatchers.IO) {
            try {
                if (reconnectAttempt > 0) {
                    delay(1000L * reconnectAttempt)
                }
                if (userEndedCall) return@launch
                val pendingInc = controller.consumePendingIncomingCallId()
                val session = repository.createVoiceSessionWithPreference(agent.id, incomingCallId = pendingInc)
                val baseGateway = repository.api.resolveGatewayUrl()?.trimEnd('/').orEmpty()
                val wsUrl = when {
                    session.websocketUrl.startsWith("ws://") || session.websocketUrl.startsWith("wss://") -> session.websocketUrl
                    session.websocketUrl.startsWith("http://") -> "ws://" + session.websocketUrl.removePrefix("http://")
                    session.websocketUrl.startsWith("https://") -> "wss://" + session.websocketUrl.removePrefix("https://")
                    else -> {
                        val wsBase = baseGateway.replaceFirst("https://", "wss://").replaceFirst("http://", "ws://")
                        val rel = if (session.websocketUrl.startsWith("/")) session.websocketUrl else "/${session.websocketUrl}"
                        "$wsBase$rel"
                    }
                }

                val req = Request.Builder()
                    .url(wsUrl)
                    .header("Sec-WebSocket-Protocol", "xai-client-secret.${session.clientSecret}")
                    .build()

                val ws = repository.api.okHttpClient.newWebSocket(req, object : WebSocketListener() {
                    override fun onOpen(webSocket: WebSocket, response: Response) {
                        runCatching {
                            webSocket.send(
                                buildJsonObject {
                                    put("type", "session.update")
                                    putJsonObject("session") {
                                        if (!selectedVoiceId.isNullOrBlank()) put("voice", selectedVoiceId)
                                        put("speed", selectedSpeed)
                                        if (selectedLanguage != "auto") put("language", selectedLanguage)
                                        val pacing = selectedVadPacing
                                        if (pacing.silenceMs != null) {
                                            putJsonObject("turn_detection") {
                                                put("type", "server_vad")
                                                put("silence_duration_ms", pacing.silenceMs)
                                            }
                                        } else {
                                            put("turn_detection", JsonNull)
                                        }
                                    }
                                }.toString()
                            )
                        }
                        scope.launch(Dispatchers.Main) {
                            if (userEndedCall) return@launch
                            phase = VoiceCallPhase.LIVE
                            activity = VoiceCallActivity.QUIET
                            errorLine = null
                            if (!connectFeedbackPlayed) {
                                connectFeedbackPlayed = true
                                haptics.confirm()
                                scope.launch(Dispatchers.IO) { playVoiceCallChime(isConnect = true) }
                            }
                        }
                    }

                    override fun onMessage(webSocket: WebSocket, text: String) {
                        runCatching {
                            val obj = Json.parseToJsonElement(text).jsonObject
                            val type = obj["type"]?.jsonPrimitive?.contentOrNull.orEmpty()
                            scope.launch(Dispatchers.Main) {
                                if (userEndedCall) return@launch
                                when (type) {
                                    "session.created", "session.updated" -> {
                                        phase = VoiceCallPhase.LIVE
                                        errorLine = null
                                    }
                                    "input_audio_buffer.speech_started" -> {
                                        if (activity == VoiceCallActivity.AGENT_SPEAKING ||
                                            playedAudioBytesRef.longValue > 0L ||
                                            !currentResponseItemIdRef.value.isNullOrBlank()
                                        ) {
                                            performBargeIn(webSocket)
                                        }
                                        activity = VoiceCallActivity.CALLER_SPEAKING
                                    }
                                    "input_audio_buffer.speech_stopped" -> {
                                        vadRef.reset()
                                        hasUncommittedSpeech = false
                                        activity = VoiceCallActivity.AGENT_THINKING
                                    }
                                    "conversation.item.input_audio_transcription.completed" -> {
                                        val trText = obj["transcript"]?.jsonPrimitive?.contentOrNull.orEmpty().trim()
                                        if (trText.isNotBlank()) {
                                            userSubtitleLine = trText
                                            val lastTurn = liveTurns.lastOrNull()
                                            if (lastTurn == null || lastTurn.role != "user" || lastTurn.text != trText) {
                                                liveTurns.add(
                                                    LiveVoiceTurn(
                                                        id = "u-${System.currentTimeMillis()}-${liveTurns.size}",
                                                        role = "user",
                                                        text = trText,
                                                        timestampMs = System.currentTimeMillis()
                                                    )
                                                )
                                            }
                                            activity = VoiceCallActivity.AGENT_THINKING
                                        }
                                    }
                                    "response.created" -> {
                                        commitPendingAssistantTranscriptIfNeeded()
                                        val respId = obj["response"]?.jsonObject?.get("id")?.jsonPrimitive?.contentOrNull
                                        cancelledResponseTracker.onResponseCreated(respId)
                                        currentResponseIdRef.value = respId
                                        receivedMp3RespIdRef.value = null
                                        receivedAudioRespIdRef.value = null
                                        responseDoneForCurrentIdRef.value = false
                                        playedAudioBytesRef.longValue = 0L
                                        currentResponseItemIdRef.value = null
                                        activity = VoiceCallActivity.AGENT_THINKING
                                    }
                                    "response.output_item.added" -> {
                                        val respId = obj["response_id"]?.jsonPrimitive?.contentOrNull
                                        val itemObj = obj["item"] as? JsonObject
                                        val id = itemObj?.get("id")?.jsonPrimitive?.contentOrNull
                                            ?: obj["item_id"]?.jsonPrimitive?.contentOrNull
                                        if (cancelledResponseTracker.shouldIgnore(respId, id)) return@launch
                                        if (!id.isNullOrBlank()) {
                                            currentResponseItemIdRef.value = id
                                        }
                                    }
                                    "response.audio_transcript.delta", "response.output_audio_transcript.delta", "response.text.delta", "response.output_text.delta" -> {
                                        val respId = obj["response_id"]?.jsonPrimitive?.contentOrNull
                                        val itemId = obj["item_id"]?.jsonPrimitive?.contentOrNull
                                        if (cancelledResponseTracker.shouldIgnore(respId, itemId)) return@launch
                                        activity = VoiceCallActivity.AGENT_SPEAKING
                                        val delta = obj["delta"]?.jsonPrimitive?.contentOrNull.orEmpty()
                                        transcriptLine += delta
                                    }
                                    "response.audio_transcript.done", "response.output_audio_transcript.done", "response.text.done", "response.output_text.done" -> {
                                        val respId = obj["response_id"]?.jsonPrimitive?.contentOrNull
                                        val itemId = obj["item_id"]?.jsonPrimitive?.contentOrNull
                                        if (cancelledResponseTracker.shouldIgnore(respId, itemId)) return@launch
                                        if (transcriptLine.isBlank()) {
                                            val finalChunk = (
                                                obj["transcript"]?.jsonPrimitive?.contentOrNull
                                                    ?: obj["text"]?.jsonPrimitive?.contentOrNull
                                                ).orEmpty()
                                            if (finalChunk.isNotBlank()) {
                                                transcriptLine = finalChunk
                                            }
                                        }
                                    }
                                    "response.audio.mp3" -> {
                                        val respId = obj["response_id"]?.jsonPrimitive?.contentOrNull
                                        val itemId = obj["item_id"]?.jsonPrimitive?.contentOrNull
                                        if (cancelledResponseTracker.shouldIgnore(respId, itemId)) return@launch
                                        val b64 = obj["audio"]?.jsonPrimitive?.contentOrNull
                                        val mime = obj["mimeType"]?.jsonPrimitive?.contentOrNull ?: "audio/mpeg"
                                        if (!b64.isNullOrBlank()) {
                                            val effectiveRespId = respId ?: currentResponseIdRef.value ?: "mp3"
                                            receivedMp3RespIdRef.value = effectiveRespId
                                            receivedAudioRespIdRef.value = effectiveRespId
                                            val bytes = Base64.decode(b64, Base64.DEFAULT)
                                            val ext = if (mime.contains("wav", ignoreCase = true)) "wav" else "mp3"
                                            playSynthesizedAudio(bytes, ext, effectiveRespId)
                                        }
                                    }
                                    "response.audio.delta", "response.output_audio.delta" -> {
                                        val respId = obj["response_id"]?.jsonPrimitive?.contentOrNull
                                        val itemId = obj["item_id"]?.jsonPrimitive?.contentOrNull
                                        if (cancelledResponseTracker.shouldIgnore(respId, itemId)) return@launch
                                        if (respId != null && respId == receivedMp3RespIdRef.value) {
                                            return@launch
                                        }
                                        if (!itemId.isNullOrBlank()) currentResponseItemIdRef.value = itemId
                                        val b64 = obj["delta"]?.jsonPrimitive?.contentOrNull ?: obj["audio"]?.jsonPrimitive?.contentOrNull ?: return@launch
                                        val pcm = Base64.decode(b64, Base64.DEFAULT)
                                        if (pcm.any { it.toInt() != 0 }) {
                                            receivedAudioRespIdRef.value = respId ?: currentResponseIdRef.value ?: "pcm"
                                            activity = VoiceCallActivity.AGENT_SPEAKING
                                            pcmChunkQueue.trySend(audioQueueGate.currentGeneration() to pcm)
                                        }
                                    }
                                    "response.done" -> {
                                        val respId = obj["response"]?.jsonObject?.get("id")?.jsonPrimitive?.contentOrNull
                                            ?: obj["response_id"]?.jsonPrimitive?.contentOrNull
                                            ?: currentResponseIdRef.value
                                        val itemId = obj["item_id"]?.jsonPrimitive?.contentOrNull
                                        if (cancelledResponseTracker.shouldIgnore(respId, itemId)) return@launch
                                        responseDoneForCurrentIdRef.value = true
                                        val replyText = transcriptLine.trim()
                                        commitPendingAssistantTranscriptIfNeeded()
                                        val alreadyHadAudio = receivedMp3RespIdRef.value == respId ||
                                            receivedAudioRespIdRef.value == respId ||
                                            playedAudioBytesRef.longValue > 0L ||
                                            !pcmChunkQueue.isEmpty ||
                                            mediaPlayerRef.value != null ||
                                            mp3PlaybackJobRef.value?.isActive == true
                                        if (replyText.isNotBlank() && !alreadyHadAudio) {
                                            scope.launch {
                                                runCatching {
                                                    val (bytes, ct) = repository.api.synthesizeSpeech(
                                                        text = replyText,
                                                        voiceId = selectedVoiceId,
                                                        agentId = agent.id
                                                    )
                                                    val ext = if (ct.contains("wav", ignoreCase = true)) "wav" else "mp3"
                                                    playSynthesizedAudio(bytes, ext, respId.orEmpty())
                                                }
                                            }
                                        } else if (audioChunkQueue.isEmpty &&
                                            pcmChunkQueue.isEmpty &&
                                            mediaPlayerRef.value == null &&
                                            mp3PlaybackJobRef.value?.isActive != true
                                        ) {
                                            val doneGen = audioQueueGate.currentGeneration()
                                            val targetFrames = audioTrackWrittenFramesRef.longValue
                                            val hadPlayed = playedAudioBytesRef.longValue > 0L
                                            if (hadPlayed && audioTrackRef.value != null) {
                                                scope.launch(Dispatchers.IO) {
                                                    awaitAudioTrackDrain(
                                                        track = audioTrackRef.value,
                                                        targetFrames = targetFrames,
                                                        sampleRate = sampleRate,
                                                        shouldContinue = {
                                                            isActive &&
                                                                audioQueueGate.shouldPlay(doneGen) &&
                                                                phase != VoiceCallPhase.ENDING &&
                                                                !userEndedCall &&
                                                                audioChunkQueue.isEmpty &&
                                                                pcmChunkQueue.isEmpty
                                                        }
                                                    )
                                                    if (audioQueueGate.shouldPlay(doneGen) && audioChunkQueue.isEmpty && pcmChunkQueue.isEmpty) {
                                                        launch(Dispatchers.Main) {
                                                            sendPlaybackDoneIfNeeded(webSocket)
                                                            speakerRmsLevel = 0f
                                                            if (activity == VoiceCallActivity.AGENT_SPEAKING) {
                                                                activity = VoiceCallActivity.QUIET
                                                            }
                                                        }
                                                    }
                                                }
                                            } else {
                                                sendPlaybackDoneIfNeeded(webSocket)
                                                speakerRmsLevel = 0f
                                                activity = VoiceCallActivity.QUIET
                                            }
                                        }
                                    }
                                    "response.cancelled" -> {
                                        val respId = obj["response"]?.jsonObject?.get("id")?.jsonPrimitive?.contentOrNull
                                            ?: obj["response_id"]?.jsonPrimitive?.contentOrNull
                                        val itemId = obj["item_id"]?.jsonPrimitive?.contentOrNull
                                        cancelledResponseTracker.markCancelled(respId, itemId)
                                        commitPendingAssistantTranscriptIfNeeded()
                                        speakerRmsLevel = 0f
                                        if (activity != VoiceCallActivity.CALLER_SPEAKING &&
                                            mediaPlayerRef.value == null &&
                                            mp3PlaybackJobRef.value?.isActive != true &&
                                            pcmChunkQueue.isEmpty
                                        ) {
                                            activity = VoiceCallActivity.QUIET
                                        }
                                    }
                                    "voice.main_thread_update" -> {
                                        val kind = obj["kind"]?.jsonPrimitive?.contentOrNull.orEmpty()
                                        val sum = obj["summary"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
                                        val msgText = if (kind == "approval-needed") {
                                            if (isZh) "后台任务需要审批：${sum.ifBlank { "请查看聊天窗口" }}"
                                            else "Background task needs approval: ${sum.ifBlank { "check chat" }}"
                                        } else {
                                            if (isZh) "后台任务已完成${if (sum.isNotBlank()) "：$sum" else ""}"
                                            else "Background task completed${if (sum.isNotBlank()) ": $sum" else ""}"
                                        }
                                        android.widget.Toast.makeText(context, msgText, android.widget.Toast.LENGTH_SHORT).show()
                                    }
                                    "error" -> {
                                        activity = VoiceCallActivity.QUIET
                                        val errCode = obj["error"]?.jsonObject?.get("code")?.jsonPrimitive?.contentOrNull
                                            ?: obj["code"]?.jsonPrimitive?.contentOrNull
                                            ?: ""
                                        val rawMsg = obj["error"]?.jsonObject?.get("message")?.jsonPrimitive?.contentOrNull
                                            ?: obj["message"]?.jsonPrimitive?.contentOrNull
                                            ?: ""
                                        errorLine = when (errCode) {
                                            "voice_llm_failed" -> if (isZh) {
                                                "语音模型调用失败：${rawMsg.ifBlank { "请检查模型配置" }}"
                                            } else {
                                                "Voice model failed: ${rawMsg.ifBlank { "check model config" }}"
                                            }
                                            "voice_empty_reply" -> if (isZh) {
                                                "语音模型返回空内容：${rawMsg.ifBlank { "可降低推理强度或切换更快的通话模型" }}"
                                            } else {
                                                "Voice model returned an empty reply: ${rawMsg.ifBlank { "try lowering effort or selecting a faster model" }}"
                                            }
                                            else -> rawMsg.ifBlank {
                                                if (isZh) "语音服务异常，请重试" else "Voice service error"
                                            }
                                        }
                                    }
                                    "voice.transferred" -> {
                                        val toId = obj["toAgentId"]?.jsonPrimitive?.contentOrNull.orEmpty()
                                        if (toId.isNotBlank()) {
                                            val toName = obj["toAgentName"]?.jsonPrimitive?.contentOrNull ?: toId
                                            val greeting = obj["handoffGreeting"]?.jsonPrimitive?.contentOrNull
                                            handleTransferredEvent(toId, toName, greeting)
                                        }
                                    }
                                    "voice.ended" -> {
                                        val endedBy = obj["endedBy"]?.jsonPrimitive?.contentOrNull ?: "agent"
                                        val ending = if (endedBy == "agent") "agent-ended" else "remote-closed"
                                        val waitForPlayback = obj["waitForPlayback"]?.jsonPrimitive?.booleanOrNull ?: true
                                        commitPendingAssistantTranscriptIfNeeded()
                                        remoteHangupEndingRef.value = ending
                                        remoteHangupJobRef.value?.cancel()
                                        val audioStillPlaying = activity == VoiceCallActivity.AGENT_SPEAKING ||
                                            mediaPlayerRef.value != null ||
                                            mp3PlaybackJobRef.value?.isActive == true ||
                                            !audioChunkQueue.isEmpty ||
                                            !pcmChunkQueue.isEmpty
                                        val delayMs = if (waitForPlayback && audioStillPlaying) 15_000L else 200L
                                        remoteHangupJobRef.value = scope.launch(Dispatchers.Main) {
                                            delay(delayMs)
                                            finalizeRemoteHangup(
                                                ending = ending,
                                                showToast = ending == "agent-ended"
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }

                    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                        scope.launch(Dispatchers.Main) {
                            if (userEndedCall) return@launch
                            activity = VoiceCallActivity.QUIET
                            if (reconnectAttempt < 2) {
                                phase = VoiceCallPhase.RECONNECTING
                                errorLine = null
                                reconnectAttempt += 1
                            } else {
                                errorLine = t.message?.takeIf { it.isNotBlank() }
                                    ?: if (isZh) "语音连接失败，请检查网络或 Host 语音配置" else "Voice connection failed"
                                phase = VoiceCallPhase.FAILED
                            }
                        }
                    }

                    override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                        scope.launch(Dispatchers.Main) {
                            if (userEndedCall) return@launch
                            val pendingEnding = remoteHangupEndingRef.value
                            if (pendingEnding != null) {
                                val audioStillPlaying = activity == VoiceCallActivity.AGENT_SPEAKING ||
                                    mediaPlayerRef.value != null ||
                                    mp3PlaybackJobRef.value?.isActive == true ||
                                    !audioChunkQueue.isEmpty ||
                                    !pcmChunkQueue.isEmpty
                                if (!audioStillPlaying) {
                                    finalizeRemoteHangup(
                                        ending = pendingEnding,
                                        showToast = pendingEnding == "agent-ended"
                                    )
                                }
                                return@launch
                            }
                            activity = VoiceCallActivity.QUIET
                            if (code != 1000 && reconnectAttempt < 2) {
                                phase = VoiceCallPhase.RECONNECTING
                                reconnectAttempt += 1
                            } else if (phase != VoiceCallPhase.FAILED) {
                                finalizeRemoteHangup(ending = "remote-closed", showToast = false)
                            }
                        }
                    }
                })
                wsRef.value = ws
            } catch (e: Throwable) {
                withContext(Dispatchers.Main) {
                    if (userEndedCall) return@withContext
                    if (reconnectAttempt < 2) {
                        phase = VoiceCallPhase.RECONNECTING
                        reconnectAttempt += 1
                    } else {
                        errorLine = e.message?.takeIf { it.isNotBlank() }
                            ?: if (isZh) "语音服务不可用" else "Voice service unavailable"
                        phase = VoiceCallPhase.FAILED
                    }
                }
            }
        }

        onDispose {
            remoteHangupJobRef.value?.cancel()
            remoteHangupJobRef.value = null
            remoteHangupEndingRef.value = null
            wsJob.cancel()
            audioQueueGate.advanceGeneration()
            cancelledResponseTracker.reset()
            while (audioChunkQueue.tryReceive().isSuccess) {}
            while (pcmChunkQueue.tryReceive().isSuccess) {}
            audioQueueConsumerJob.cancel()
            pcmQueueConsumerJob.cancel()
            mp3PlaybackJobRef.value?.cancel()
            mp3PlaybackJobRef.value = null
            runCatching {
                wsRef.value?.send(buildJsonObject { put("type", "session.close") }.toString())
                wsRef.value?.close(1000, "Call disposed")
            }
            wsRef.value = null
            runCatching { mediaPlayerRef.value?.stop() }
            runCatching { mediaPlayerRef.value?.release() }
            mediaPlayerRef.value = null
            runCatching {
                track?.stop()
                track?.release()
            }
            audioTrackRef.value = null
            runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    focusRequest?.let { audioMgr?.abandonAudioFocusRequest(it) }
                }
                clearAudioRoutingCompat(audioMgr)
                audioMgr?.mode = AudioManager.MODE_NORMAL
            }
        }
    }

    LaunchedEffect(selectedVadPacing) {
        vadRef.updatePacing(selectedVadPacing)
    }

    // Mic capture coroutine with native AEC + AGC + NS + Client Silence VAD + 3s zero-byte stall watchdog
    LaunchedEffect(hasPermission, phase) {
        if (!hasPermission || phase != VoiceCallPhase.LIVE) return@LaunchedEffect
        val ws = wsRef.value ?: return@LaunchedEffect
        val sampleRate = VOICE_SAMPLE_RATE_HZ
        vadRef.reset()
        runCatching {
            withContext(Dispatchers.IO) {
                streamMicPcmWithEffects(
                    sampleRate = sampleRate,
                    isMutedProvider = { isMuted || remoteHangupEndingRef.value != null },
                    onLevel = { lvl, frameMs ->
                        val effectiveMuted = isMuted || remoteHangupEndingRef.value != null
                        val botSpeaking = activity == VoiceCallActivity.AGENT_SPEAKING ||
                            mediaPlayerRef.value != null ||
                            mp3PlaybackJobRef.value?.isActive == true ||
                            !pcmChunkQueue.isEmpty
                        val vadResult = vadRef.onAudioFrame(lvl, frameMs, effectiveMuted, isBotSpeaking = botSpeaking)
                        scope.launch(Dispatchers.Main) {
                            micRmsLevel = lvl
                            hasUncommittedSpeech = vadRef.hasUncommittedSpeech
                            if (activity == VoiceCallActivity.CALLER_SPEAKING || (!effectiveMuted && vadRef.isSpeechActive)) {
                                pushWaveformSample(lvl)
                            }
                            if (vadResult.speechStarted) {
                                if (activity == VoiceCallActivity.AGENT_SPEAKING ||
                                    playedAudioBytesRef.longValue > 0L ||
                                    !currentResponseItemIdRef.value.isNullOrBlank()
                                ) {
                                    performBargeIn(ws)
                                }
                                activity = VoiceCallActivity.CALLER_SPEAKING
                            } else if (vadResult.speechStoppedCommit) {
                                commitVoiceAudioBuffer(manual = false)
                            } else if ((effectiveMuted || (!vadRef.isSpeechActive && lvl <= 0.03f)) &&
                                activity == VoiceCallActivity.CALLER_SPEAKING
                            ) {
                                activity = VoiceCallActivity.QUIET
                            }
                        }
                    },
                    onChunk = { chunk ->
                        if (remoteHangupEndingRef.value == null) {
                            val b64 = Base64.encodeToString(chunk, Base64.NO_WRAP)
                            val frame = buildJsonObject {
                                put("type", "input_audio_buffer.append")
                                put("audio", b64)
                            }.toString()
                            ws.send(frame)
                        }
                    }
                )
            }
        }.onFailure {
            micUnavailable = true
            micRmsLevel = 0f
        }
    }

    val statusSubtitleText = when {
        errorLine != null -> errorLine.orEmpty()
        phase == VoiceCallPhase.CONNECTING -> tr("正在接通…", "Connecting…")
        phase == VoiceCallPhase.RECONNECTING -> tr("网络重连中…", "Reconnecting…")
        phase == VoiceCallPhase.FAILED -> tr("连接异常", "Call failed")
        phase == VoiceCallPhase.ENDING -> tr("正在挂断…", "Ending call…")
        activity == VoiceCallActivity.AGENT_THINKING -> ""
        activity == VoiceCallActivity.AGENT_SPEAKING -> ""
        activity == VoiceCallActivity.CALLER_SPEAKING -> ""
        isMuted -> tr("已静音", "Muted")
        micUnavailable -> tr("文本语音模式", "Text voice mode")
        else -> ""
    }

    val effectiveLevel = when (activity) {
        VoiceCallActivity.AGENT_SPEAKING -> speakerRmsLevel
        VoiceCallActivity.CALLER_SPEAKING -> micRmsLevel
        else -> maxOf(speakerRmsLevel, micRmsLevel)
    }

    BackHandler(enabled = isSheetVisible && !showFeedbackSheet) {
        haptics.tick()
        onMinimize()
    }

    // Island-first full-screen modal sheet with explicit 320ms slide-in / 260ms slide-out
    AnimatedVisibility(
        visible = isSheetVisible && !showFeedbackSheet,
        enter = slideInVertically(
            animationSpec = tween(durationMillis = VOICE_SHEET_ENTER_MS, easing = FastOutSlowInEasing)
        ) { it } + fadeIn(tween(VOICE_SHEET_ENTER_MS)),
        exit = slideOutVertically(
            animationSpec = tween(durationMillis = VOICE_SHEET_EXIT_MS, easing = FastOutSlowInEasing)
        ) { it } + fadeOut(tween(VOICE_SHEET_EXIT_MS)),
        modifier = modifier.fillMaxSize()
    ) {
        VoiceCallExpandedPage(
            agent = currentAgent,
            allAgents = allAgents,
            gatewayUrl = gatewayUrl,
            phase = phase,
            activity = activity,
            elapsedSec = elapsedSec,
            audioLevel = effectiveLevel,
            rmsHistory = rmsWaveformHistory,
            isMuted = isMuted,
            audioRoute = audioRoute,
            bluetoothAvailable = bluetoothAvailable,
            micPermissionDenied = micPermissionDenied,
            hasUncommittedSpeech = hasUncommittedSpeech,
            statusSubtitle = statusSubtitleText,
            liveTurns = liveTurns,
            streamingBotLine = transcriptLine,
            liveInputText = liveInputText,
            canTransfer = allAgents.any { !it.isGroup && it.id != currentAgent.id },
            onOpenTransfer = { showTransferSheet = true },
            onLiveInputChange = { liveInputText = it },
            onSendTextTurn = {
                val txt = liveInputText.trim()
                if (txt.isNotEmpty() && sendVoiceTextTurn(txt)) {
                    liveInputText = ""
                }
            },
            onManualDoneCommit = {
                haptics.tick()
                if (!commitVoiceAudioBuffer(manual = true)) {
                    Toast.makeText(context, if (isZh) "语音连接尚未就绪" else "Voice connection not ready", Toast.LENGTH_SHORT).show()
                }
            },
            onPushPrompt = {
                haptics.tick()
                val sample = if (isZh) "你好，请简要汇报当前工作进度" else "Hi, give me a brief status update"
                sendVoiceTextTurn(sample)
            },
            onReconnect = {
                haptics.tick()
                errorLine = null
                phase = VoiceCallPhase.CONNECTING
                reconnectAttempt += 1
            },
            onOpenMicSettings = {
                runCatching {
                    context.startActivity(
                        Intent(
                            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            Uri.fromParts("package", context.packageName, null)
                        ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    )
                }
            },
            voices = mergedVoices,
            loadingVoices = loadingVoiceOptions,
            selectedVoiceId = selectedVoiceId,
            selectedSpeed = selectedSpeed,
            selectedLanguage = selectedLanguage,
            selectedVadPacing = selectedVadPacing,
            preferenceFeedback = preferenceFeedback,
            onSelectVoice = { vid ->
                haptics.tick()
                selectedVoiceId = vid
                persistVoicePref(vid, selectedSpeed, selectedLanguage)
            },
            onSelectSpeed = { spd ->
                haptics.tick()
                selectedSpeed = spd
                persistVoicePref(selectedVoiceId, spd, selectedLanguage)
            },
            onSelectLanguage = { langCode ->
                haptics.tick()
                selectedLanguage = langCode
                persistVoicePref(selectedVoiceId, selectedSpeed, langCode)
            },
            onSelectVadPacing = { pacing ->
                haptics.tick()
                applyVadPacing(pacing)
            },
            onToggleMute = {
                haptics.switchToggle()
                val nextMuted = !isMuted
                isMuted = nextMuted
                audioFocusState = audioFocusState.copy(isMuted = nextMuted, pausedByFocusLoss = false)
            },
            onCycleAudioRoute = {
                haptics.switchToggle()
                val nextRoute = when (audioRoute) {
                    VoiceAudioRoute.SPEAKER -> if (bluetoothAvailable) VoiceAudioRoute.BLUETOOTH else VoiceAudioRoute.EARPIECE
                    VoiceAudioRoute.BLUETOOTH -> VoiceAudioRoute.EARPIECE
                    VoiceAudioRoute.EARPIECE -> VoiceAudioRoute.SPEAKER
                }
                applyAudioRoute(nextRoute)
            },
            onCollapse = {
                haptics.tick()
                onMinimize()
            },
            onHangup = {
                triggerHangup()
            },
            accentColor = accentColor,
            onAccentColor = onAccentColor
        )
    }

    if (showTransferSheet) {
        VoiceTransferBotSheet(
            currentAgent = currentAgent,
            candidates = allAgents.filter { !it.isGroup && it.id != currentAgent.id },
            gatewayUrl = gatewayUrl,
            transferring = transferringCall,
            onDismiss = { if (!transferringCall) showTransferSheet = false },
            onSelectTarget = { target, reason -> transferCallTo(target, reason) }
        )
    }

    // Post-Call Feedback Sheet (`VoiceCallFeedbackSheet`) with rating + comment input + submit action
    if (showFeedbackSheet) {
        ModalBottomSheet(
            onDismissRequest = {
                showFeedbackSheet = false
                latestOnDismiss()
            },
            containerColor = colors.bgHeader,
            shape = RoundedCornerShape(topStart = RokBotRadius.sheet, topEnd = RokBotRadius.sheet)
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .navigationBarsPadding()
                    .imePadding()
                    .padding(horizontal = 20.dp, vertical = 12.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text(
                    text = tr("通话已结束 · 音质如何？", "Call ended · How was the audio?"),
                    color = colors.textPrimary,
                    fontSize = 16.sp,
                    fontWeight = FontWeight.SemiBold
                )
                Text(
                    text = tr("通话时长 %02d:%02d · %d 条对话", "Duration %02d:%02d · %d turns")
                        .format(elapsedSec / 60, elapsedSec % 60, liveTurns.size),
                    color = colors.textSecondary,
                    fontSize = 12.5.sp
                )
                Row(
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    modifier = Modifier.padding(vertical = 2.dp)
                ) {
                    val greatSelected = feedbackRating == "up"
                    val issuesSelected = feedbackRating == "down"
                    Surface(
                        onClick = {
                            haptics.tick()
                            feedbackRating = if (greatSelected) null else "up"
                        },
                        shape = RoundedCornerShape(RokBotRadius.pill),
                        color = if (greatSelected) colors.success.copy(alpha = 0.16f) else colors.bgCard,
                        border = BorderStroke(
                            width = if (greatSelected) 1.5.dp else RokBotSize.border,
                            color = if (greatSelected) colors.success else colors.border
                        )
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 18.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            Icon(Icons.Rounded.ThumbUp, contentDescription = null, tint = colors.success, modifier = Modifier.size(18.dp))
                            Text(tr("清晰流畅", "Great"), color = colors.textPrimary, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                        }
                    }
                    Surface(
                        onClick = {
                            haptics.tick()
                            feedbackRating = if (issuesSelected) null else "down"
                        },
                        shape = RoundedCornerShape(RokBotRadius.pill),
                        color = if (issuesSelected) colors.danger.copy(alpha = 0.16f) else colors.bgCard,
                        border = BorderStroke(
                            width = if (issuesSelected) 1.5.dp else RokBotSize.border,
                            color = if (issuesSelected) colors.danger else colors.border
                        )
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 18.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            Icon(Icons.Rounded.ThumbDown, contentDescription = null, tint = colors.danger, modifier = Modifier.size(18.dp))
                            Text(tr("有待改进", "Issues"), color = colors.textPrimary, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                        }
                    }
                }

                OutlinedTextField(
                    value = feedbackComment,
                    onValueChange = { feedbackComment = it },
                    placeholder = {
                        Text(
                            text = tr("可选：写下通话音质或延迟反馈…", "Optional: share audio or latency feedback…"),
                            fontSize = 13.sp,
                            color = colors.textMuted
                        )
                    },
                    maxLines = 3,
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth()
                )

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    TextButton(
                        onClick = {
                            showFeedbackSheet = false
                            latestOnDismiss()
                        },
                        modifier = Modifier.weight(1f)
                    ) {
                        Text(tr("跳过", "Skip"), color = colors.textMuted, fontSize = 13.5.sp)
                    }
                    Button(
                        onClick = {
                            val chosenRating = feedbackRating ?: "up"
                            val commentText = feedbackComment.trim()
                            haptics.confirm()
                            feedbackSubmitted = true
                            showFeedbackSheet = false
                            scope.launch {
                                repository.api.submitVoiceCallFeedback(
                                    agentId = agent.id,
                                    callId = callId,
                                    rating = chosenRating,
                                    comment = commentText.takeIf { it.isNotEmpty() },
                                    durationMs = elapsedSec * 1000L
                                )
                            }
                            Toast.makeText(
                                context,
                                if (isZh) "感谢你的通话反馈" else "Thanks for your feedback",
                                Toast.LENGTH_SHORT
                            ).show()
                            latestOnDismiss()
                        },
                        enabled = feedbackRating != null || feedbackComment.isNotBlank(),
                        shape = RoundedCornerShape(RokBotRadius.pill),
                        colors = ButtonDefaults.buttonColors(containerColor = accentColor, contentColor = onAccentColor),
                        modifier = Modifier.weight(1.6f)
                    ) {
                Text(tr("提交反馈", "Submit feedback"), fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        }
    }

    if (!isSheetVisible && !showFeedbackSheet && showFloatingMinimizedPill) {
        Box(modifier = Modifier.fillMaxSize()) {
            MinimizedCallTopBarButton(
                elapsedSec = elapsedSec,
                phase = phase,
                isMuted = isMuted,
                agent = currentAgent,
                onClick = {
                    haptics.tick()
                    onExpand()
                },
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .statusBarsPadding()
                    .padding(top = 8.dp, end = 14.dp)
            )
        }
    }
}
