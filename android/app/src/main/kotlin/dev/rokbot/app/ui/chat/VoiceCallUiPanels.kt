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
 * Single-Canvas RMS waveform driven strictly by real PCM RMS samples when speaking or listening.
 * Never fakes `sin()` oscillation during speech.
 */
@Composable
internal fun VoiceRmsWaveformCanvas(
    phase: VoiceCallPhase,
    activity: VoiceCallActivity,
    level: Float,
    history: List<Float>,
    isMuted: Boolean,
    accentColor: Color,
    barCount: Int = 14,
    modifier: Modifier = Modifier
) {
    val colors = RokBotPalette
    val barColor = when {
        phase == VoiceCallPhase.FAILED -> colors.danger
        phase == VoiceCallPhase.RECONNECTING -> Color(0xFFF59E0B)
        isMuted && activity != VoiceCallActivity.AGENT_SPEAKING -> colors.textMuted.copy(alpha = 0.45f)
        activity == VoiceCallActivity.AGENT_SPEAKING -> accentColor
        activity == VoiceCallActivity.CALLER_SPEAKING -> colors.success
        activity == VoiceCallActivity.AGENT_THINKING -> accentColor.copy(alpha = 0.78f)
        phase == VoiceCallPhase.LIVE -> accentColor.copy(alpha = 0.55f)
        else -> colors.textMuted.copy(alpha = 0.5f)
    }

    val idlePulseTransition = rememberInfiniteTransition(label = "idle_wave_pulse")
    val idlePulse by idlePulseTransition.animateFloat(
        initialValue = 0.18f,
        targetValue = 0.42f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 1200, easing = FastOutSlowInEasing),
            repeatMode = RepeatMode.Reverse
        ),
        label = "idle_pulse"
    )

    val isRealSpeech = activity == VoiceCallActivity.AGENT_SPEAKING ||
        (activity == VoiceCallActivity.CALLER_SPEAKING && !isMuted)

    Canvas(
        modifier = modifier
            .width(((barCount.coerceAtLeast(1) * 7) - 4).coerceAtLeast(28).dp)
            .height(28.dp)
    ) {
        val count = barCount.coerceAtLeast(1)
        val barW = 3.dp.toPx()
        val gapW = 4.dp.toPx()
        val stride = barW + gapW
        val minH = 3.dp.toPx()
        val maxH = size.height
        val last = (count - 1).coerceAtLeast(1).toFloat()
        val rightFalloff = 0.7f
        val restLevel = 0.18f
        val swing = 0.72f

        for (i in 0 until count) {
            val distanceFromLeft = i.toFloat() / last
            val leftBoost = 1f - distanceFromLeft * rightFalloff
            val rawAmplitude = when {
                phase == VoiceCallPhase.FAILED || (isMuted && activity != VoiceCallActivity.AGENT_SPEAKING) -> 0f
                isRealSpeech -> {
                    val histIdx = history.size - count + i
                    val histVal = if (histIdx in history.indices) history[histIdx] else 0f
                    val sample = maxOf(histVal, if (i == count - 1) level else 0f).coerceIn(0f, 1f)
                    (restLevel + sample * swing * leftBoost).coerceIn(0f, 1f)
                }
                activity == VoiceCallActivity.AGENT_THINKING -> {
                    val wave = idlePulse * (0.65f + 0.35f * ((i % 3) / 2f)) * leftBoost
                    (restLevel + wave * swing).coerceIn(0f, 1f)
                }
                phase == VoiceCallPhase.CONNECTING || phase == VoiceCallPhase.RECONNECTING -> {
                    (restLevel + idlePulse * 0.45f * leftBoost).coerceIn(0f, 1f)
                }
                else -> restLevel
            }
            val barH = if (phase == VoiceCallPhase.FAILED || (isMuted && activity != VoiceCallActivity.AGENT_SPEAKING)) {
                minH
            } else {
                (rawAmplitude * maxH).coerceIn(minH, maxH)
            }
            val left = i * stride
            val top = (size.height - barH) * 0.5f
            drawRoundRect(
                color = barColor,
                topLeft = Offset(left, top),
                size = Size(barW, barH),
                cornerRadius = CornerRadius(barW * 0.5f, barW * 0.5f)
            )
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun VoiceSettingsPanel(
    voices: List<VoiceOption>,
    loadingVoices: Boolean,
    selectedVoiceId: String?,
    selectedSpeed: Float,
    selectedLanguage: String,
    selectedVadPacing: VoiceVadPacing,
    audioRoute: VoiceAudioRoute,
    bluetoothAvailable: Boolean,
    preferenceFeedback: String?,
    accentColor: Color,
    onSelectVoice: (String?) -> Unit,
    onSelectSpeed: (Float) -> Unit,
    onSelectLanguage: (String) -> Unit,
    onSelectVadPacing: (VoiceVadPacing) -> Unit,
    onCycleAudioRoute: () -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = RokBotPalette
    val isZh = LocalIsChinese.current
    val routeIcon = when (audioRoute) {
        VoiceAudioRoute.BLUETOOTH -> Icons.Rounded.BluetoothAudio
        VoiceAudioRoute.SPEAKER -> Icons.Rounded.VolumeUp
        VoiceAudioRoute.EARPIECE -> Icons.Rounded.Hearing
    }
    val routeLabel = when (audioRoute) {
        VoiceAudioRoute.BLUETOOTH -> tr("蓝牙", "Bluetooth")
        VoiceAudioRoute.SPEAKER -> tr("扬声器", "Speaker")
        VoiceAudioRoute.EARPIECE -> tr("听筒", "Earpiece")
    }
    Column(
        modifier = modifier,
        verticalArrangement = Arrangement.spacedBy(9.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Text(
                text = tr("通话设置", "Call settings"),
                color = colors.textPrimary,
                fontSize = 13.5.sp,
                fontWeight = FontWeight.SemiBold
            )
            Surface(
                onClick = onCycleAudioRoute,
                shape = RoundedCornerShape(RokBotRadius.pill),
                color = colors.bgSurface2,
                border = BorderStroke(RokBotSize.border, colors.border)
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 9.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Icon(
                        imageVector = routeIcon,
                        contentDescription = null,
                        tint = if (audioRoute == VoiceAudioRoute.BLUETOOTH && bluetoothAvailable) accentColor else colors.textPrimary,
                        modifier = Modifier.size(13.dp)
                    )
                    Text(
                        text = routeLabel,
                        color = colors.textPrimary,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Medium
                    )
                }
            }
        }

        Text(
            text = tr("语言", "Language"),
            color = colors.textSecondary,
            fontSize = 11.5.sp
        )
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
            modifier = Modifier.fillMaxWidth()
        ) {
            VOICE_LANGUAGES.forEach { lang ->
                VoicePillChip(
                    label = if (isZh) lang.zhLabel else lang.enLabel,
                    selected = selectedLanguage == lang.code,
                    accentColor = accentColor,
                    onClick = { onSelectLanguage(lang.code) }
                )
            }
        }

        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            Text(
                text = tr("音色", "Voice"),
                color = colors.textSecondary,
                fontSize = 11.5.sp
            )
            if (loadingVoices) {
                CircularProgressIndicator(modifier = Modifier.size(11.dp), strokeWidth = 1.5.dp, color = accentColor)
            }
        }
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
            modifier = Modifier.fillMaxWidth()
        ) {
            VoicePillChip(
                label = tr("自动（按 Bot 匹配）", "Auto (match Bot)"),
                selected = selectedVoiceId == null,
                accentColor = accentColor,
                onClick = { onSelectVoice(null) }
            )
            voices.forEach { v ->
                VoicePillChip(
                    label = v.name.ifBlank { v.id },
                    selected = selectedVoiceId == v.id,
                    accentColor = accentColor,
                    onClick = { onSelectVoice(v.id) }
                )
            }
        }

        Text(
            text = tr("语速", "Speed"),
            color = colors.textSecondary,
            fontSize = 11.5.sp
        )
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
            modifier = Modifier.fillMaxWidth()
        ) {
            VOICE_SPEED_PRESETS.forEach { preset ->
                val isSelected = abs(selectedSpeed - preset) < 0.04f
                VoicePillChip(
                    label = formatSpeedLabel(preset),
                    selected = isSelected,
                    accentColor = accentColor,
                    onClick = { onSelectSpeed(preset) }
                )
            }
        }

        Text(
            text = tr("断句节奏", "Turn pacing"),
            color = colors.textSecondary,
            fontSize = 11.5.sp
        )
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
            modifier = Modifier.fillMaxWidth()
        ) {
            VoiceVadPacing.values().forEach { pacing ->
                VoicePillChip(
                    label = if (isZh) pacing.zhLabel else pacing.enLabel,
                    selected = selectedVadPacing == pacing,
                    accentColor = accentColor,
                    onClick = { onSelectVadPacing(pacing) }
                )
            }
        }

        Text(
            text = preferenceFeedback ?: tr(
                "设置按 Bot 保存，通话中更改从下一句回复开始生效。",
                "Saved per Bot. Changes apply starting from the next reply."
            ),
            color = if (preferenceFeedback != null) accentColor else colors.textMuted,
            fontSize = 11.sp
        )
    }
}

@Composable
internal fun VoiceTranscriptListBox(
    turns: List<LiveVoiceTurn>,
    streamingBotLine: String,
    agentName: String,
    maxHeightDp: Int,
    isZh: Boolean
) {
    val colors = RokBotPalette
    val listState = rememberLazyListState()
    LaunchedEffect(turns.size, streamingBotLine) {
        if (turns.isNotEmpty() || streamingBotLine.isNotBlank()) {
            runCatching { listState.animateScrollToItem(0) }
        }
    }

    if (turns.isEmpty() && streamingBotLine.isBlank()) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(vertical = 18.dp),
            contentAlignment = Alignment.Center
        ) {
            Text(
                text = if (isZh) "开口说话即可开始对话" else "Start speaking to talk",
                color = colors.textMuted,
                fontSize = 13.5.sp
            )
        }
    } else {
        // Inverted live transcript feed: newest turns sit at bottom and grow upward.
        val reversedTurns = turns.asReversed().toList()
        LazyColumn(
            state = listState,
            reverseLayout = true,
            contentPadding = PaddingValues(vertical = 14.dp),
            modifier = Modifier
                .fillMaxSize()
                .heightIn(max = maxHeightDp.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            if (streamingBotLine.isNotBlank()) {
                item(key = "streaming_bot") {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Start) {
                        Surface(
                            shape = RoundedCornerShape(18.dp),
                            color = colors.assistantBubble,
                            modifier = Modifier.widthIn(max = 280.dp)
                        ) {
                            Text(
                                text = "$agentName: $streamingBotLine",
                                color = colors.textPrimary,
                                fontSize = 14.sp,
                                lineHeight = 19.sp,
                                modifier = Modifier.padding(horizontal = 13.dp, vertical = 8.dp)
                            )
                        }
                    }
                }
            }
            items(reversedTurns, key = { it.id }) { t ->
                val isUser = t.role == "user"
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = if (isUser) Arrangement.End else Arrangement.Start
                ) {
                    Surface(
                        shape = RoundedCornerShape(18.dp),
                        color = if (isUser) colors.userBubble else colors.assistantBubble,
                        modifier = Modifier.widthIn(max = 280.dp)
                    ) {
                        Text(
                            text = (if (isUser) (if (isZh) "你：" else "You: ") else "$agentName: ") + t.text,
                            color = if (isUser) colors.userBubbleText else colors.textPrimary,
                            fontSize = 14.sp,
                            lineHeight = 19.sp,
                            modifier = Modifier.padding(horizontal = 13.dp, vertical = 8.dp)
                        )
                    }
                }
            }
        }
    }
}

@Composable
internal fun VoiceTurnInputBar(
    value: String,
    onValueChange: (String) -> Unit,
    enabled: Boolean,
    hasUncommittedSpeech: Boolean,
    accentColor: Color,
    onAccentColor: Color,
    onSend: () -> Unit,
    onManualDoneCommit: () -> Unit,
    onPushPrompt: () -> Unit
) {
    val colors = RokBotPalette
    val haptics = rememberRokBotHaptics()
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Surface(
            shape = CircleShape,
            color = colors.glassSurface,
            border = BorderStroke(1.dp, colors.glassStroke),
            shadowElevation = 0.dp,
            tonalElevation = 0.dp,
            modifier = Modifier
                .weight(1f)
                .height(42.dp)
                .rokBotSoftShadow(shapeRadiusDp = 21.dp)
        ) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(horizontal = 15.dp),
                contentAlignment = Alignment.CenterStart
            ) {
                if (value.isEmpty()) {
                    Text(
                        text = tr("输入语音内容并发送…", "Type to speak in call…"),
                        color = colors.textMuted,
                        fontSize = 13.5.sp,
                        maxLines = 1
                    )
                }
                BasicTextField(
                    value = value,
                    onValueChange = onValueChange,
                    singleLine = true,
                    textStyle = TextStyle(color = colors.textPrimary, fontSize = 14.sp),
                    cursorBrush = SolidColor(colors.textPrimary),
                    modifier = Modifier.fillMaxWidth()
                )
            }
        }

        if (value.isBlank() && enabled) {
            Surface(
                onClick = {
                    haptics.tick()
                    onManualDoneCommit()
                },
                shape = CircleShape,
                color = if (hasUncommittedSpeech) colors.success else colors.glassSurface,
                border = BorderStroke(1.dp, if (hasUncommittedSpeech) colors.success else colors.glassStroke),
                shadowElevation = 0.dp,
                tonalElevation = 0.dp,
                modifier = Modifier
                    .height(42.dp)
                    .rokBotSoftShadow(shapeRadiusDp = 21.dp)
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Done,
                        contentDescription = null,
                        tint = if (hasUncommittedSpeech) Color.White else colors.textPrimary,
                        modifier = Modifier.size(16.dp)
                    )
                    Text(
                        text = tr("说完", "Done"),
                        color = if (hasUncommittedSpeech) Color.White else colors.textPrimary,
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            }
        }

        Surface(
            onClick = {
                haptics.tick()
                if (value.isNotBlank()) onSend() else onPushPrompt()
            },
            enabled = enabled,
            shape = CircleShape,
            color = if (enabled) colors.textPrimary else colors.bgSurface2,
            border = if (enabled) null else BorderStroke(1.dp, colors.border),
            shadowElevation = 0.dp,
            tonalElevation = 0.dp,
            modifier = Modifier
                .height(42.dp)
                .then(if (enabled) Modifier.rokBotSoftShadow(shapeRadiusDp = 21.dp) else Modifier)
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 13.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                Icon(
                    imageVector = if (value.isNotBlank()) Icons.AutoMirrored.Rounded.Send else Icons.Rounded.RecordVoiceOver,
                    contentDescription = null,
                    tint = if (enabled) colors.bgPaper else colors.textMuted,
                    modifier = Modifier.size(16.dp)
                )
                Text(
                    text = if (value.isNotBlank()) tr("发送", "Send") else tr("发言", "Speak"),
                    color = if (enabled) colors.bgPaper else colors.textMuted,
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.SemiBold
                )
            }
        }
    }
}

@Composable
internal fun VoiceCallExpandedPage(
    agent: AgentSummary,
    allAgents: List<AgentSummary>,
    gatewayUrl: String?,
    phase: VoiceCallPhase,
    activity: VoiceCallActivity,
    elapsedSec: Int,
    audioLevel: Float,
    rmsHistory: List<Float>,
    isMuted: Boolean,
    audioRoute: VoiceAudioRoute,
    bluetoothAvailable: Boolean,
    micPermissionDenied: Boolean,
    hasUncommittedSpeech: Boolean,
    statusSubtitle: String,
    liveTurns: List<LiveVoiceTurn>,
    streamingBotLine: String,
    liveInputText: String,
    canTransfer: Boolean,
    onOpenTransfer: () -> Unit,
    onLiveInputChange: (String) -> Unit,
    onSendTextTurn: () -> Unit,
    onManualDoneCommit: () -> Unit,
    onPushPrompt: () -> Unit,
    onReconnect: () -> Unit,
    onOpenMicSettings: () -> Unit,
    voices: List<VoiceOption>,
    loadingVoices: Boolean,
    selectedVoiceId: String?,
    selectedSpeed: Float,
    selectedLanguage: String,
    selectedVadPacing: VoiceVadPacing,
    preferenceFeedback: String?,
    onSelectVoice: (String?) -> Unit,
    onSelectSpeed: (Float) -> Unit,
    onSelectLanguage: (String) -> Unit,
    onSelectVadPacing: (VoiceVadPacing) -> Unit,
    onToggleMute: () -> Unit,
    onCycleAudioRoute: () -> Unit,
    onCollapse: () -> Unit,
    onHangup: () -> Unit,
    accentColor: Color,
    onAccentColor: Color
) {
    val colors = RokBotPalette
    val isZh = LocalIsChinese.current
    val haptics = rememberRokBotHaptics()
    var showInlineSettings by remember { mutableStateOf(false) }
    var showKeyboardInput by remember { mutableStateOf(false) }
    var sheetDragDp by remember { mutableFloatStateOf(0f) }

    val stateChipColor = when {
        phase == VoiceCallPhase.FAILED -> Color(0xFFEF4444)
        phase == VoiceCallPhase.RECONNECTING -> Color(0xFFF59E0B)
        phase == VoiceCallPhase.CONNECTING -> Color(0xFF60A5FA)
        activity == VoiceCallActivity.AGENT_SPEAKING -> accentColor
        activity == VoiceCallActivity.CALLER_SPEAKING -> Color(0xFF34D399)
        else -> Color(0xFF22C55E)
    }
    val stateChipLabel = when {
        phase == VoiceCallPhase.CONNECTING -> tr("连接中", "Connecting")
        phase == VoiceCallPhase.RECONNECTING -> tr("重连中", "Reconnecting")
        phase == VoiceCallPhase.FAILED -> tr("已断开", "Disconnected")
        phase == VoiceCallPhase.ENDING -> tr("结束中", "Ending")
        activity == VoiceCallActivity.AGENT_SPEAKING -> tr("回复中", "Speaking")
        activity == VoiceCallActivity.AGENT_THINKING -> tr("思考中", "Thinking")
        activity == VoiceCallActivity.CALLER_SPEAKING -> tr("聆听中", "Listening")
        isMuted -> tr("已静音", "Muted")
        else -> tr("通话中", "On Call")
    }

    val acousticTransition = rememberInfiniteTransition(label = "phone_call_rings")
    val ringPulse by acousticTransition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(
                durationMillis = when (activity) {
                    VoiceCallActivity.AGENT_SPEAKING -> 1400
                    VoiceCallActivity.CALLER_SPEAKING -> 1200
                    VoiceCallActivity.AGENT_THINKING -> 1800
                    VoiceCallActivity.QUIET -> 2800
                },
                easing = LinearEasing
            ),
            repeatMode = RepeatMode.Restart
        ),
        label = "ring_pulse"
    )
    val orbBreath by acousticTransition.animateFloat(
        initialValue = 0.985f,
        targetValue = 1.035f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 2200, easing = FastOutSlowInEasing),
            repeatMode = RepeatMode.Reverse
        ),
        label = "orb_breath"
    )
    val reactiveScale by animateFloatAsState(
        targetValue = orbBreath + (audioLevel * 0.12f) + (if (activity == VoiceCallActivity.AGENT_SPEAKING) 0.04f else 0f),
        animationSpec = RokBotMotion.dampedFloatSpring,
        label = "orb_reactive_scale"
    )

    val avatarLivingState = remember(phase, activity) {
        resolveVoiceCallLivingState(phase, activity)
    }
    val hasConversationContent = showInlineSettings || liveTurns.isNotEmpty() || streamingBotLine.isNotBlank()
    val heroAvatarSize by animateDpAsState(
        targetValue = if (hasConversationContent) 72.dp else 96.dp,
        animationSpec = tween(durationMillis = 320, easing = FastOutSlowInEasing),
        label = "voice_hero_avatar_size"
    )
    val heroFieldSize by animateDpAsState(
        targetValue = if (hasConversationContent) 128.dp else 164.dp,
        animationSpec = tween(durationMillis = 320, easing = FastOutSlowInEasing),
        label = "voice_hero_field_size"
    )

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bgPaper)
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null
            ) {}
    ) {
        // Restrained Sand ambient glow behind the centered Bot Orb
        Canvas(modifier = Modifier.fillMaxSize()) {
            val baseAlpha = if (colors.isDark) 0.14f else 0.07f
            val speakingAlpha = if (colors.isDark) 0.21f else 0.11f
            drawCircle(
                brush = Brush.radialGradient(
                    colors = listOf(
                        accentColor.copy(alpha = if (activity == VoiceCallActivity.AGENT_SPEAKING) speakingAlpha else baseAlpha),
                        Color.Transparent
                    ),
                    center = Offset(size.width * 0.5f, size.height * 0.26f),
                    radius = size.minDimension * 0.52f
                ),
                center = Offset(size.width * 0.5f, size.height * 0.26f),
                radius = size.minDimension * 0.52f
            )
        }

        Column(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding()
                .imePadding()
        ) {
            // Top Bar (matching HomeTopBar & ChatTopBar frosted glass pill chrome)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(58.dp)
                    .pointerInput(Unit) {
                        detectVerticalDragGestures(
                            onDragEnd = {
                                if (sheetDragDp > 48f) {
                                    onCollapse()
                                }
                                sheetDragDp = 0f
                            },
                            onDragCancel = { sheetDragDp = 0f },
                            onVerticalDrag = { _, dragAmount ->
                                if (dragAmount > 0f) sheetDragDp += dragAmount / density
                            }
                        )
                    }
                    .padding(horizontal = 12.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                val minInteraction = remember { MutableInteractionSource() }
                Surface(
                    onClick = {
                        haptics.tick()
                        onCollapse()
                    },
                    interactionSource = minInteraction,
                    shape = CircleShape,
                    color = colors.glassSurface,
                    border = BorderStroke(1.dp, colors.glassStroke),
                    shadowElevation = 0.dp,
                    tonalElevation = 0.dp,
                    modifier = Modifier
                        .size(RokBotSize.circleButton)
                        .rokBotPressScale(pressedScale = 0.95f, interactionSource = minInteraction)
                        .rokBotSoftShadow(isCircle = true)
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        Icon(
                            imageVector = Icons.Rounded.KeyboardArrowDown,
                            contentDescription = tr("最小化为顶栏通话按钮", "Minimize call"),
                            tint = colors.textPrimary,
                            modifier = Modifier.size(22.dp)
                        )
                    }
                }

                Spacer(Modifier.weight(1f))

                Surface(
                    shape = CircleShape,
                    color = colors.glassSurface,
                    border = BorderStroke(1.dp, colors.glassStroke),
                    shadowElevation = 0.dp,
                    tonalElevation = 0.dp,
                    modifier = Modifier
                        .height(RokBotSize.circleButton)
                        .rokBotSoftShadow(shapeRadiusDp = 20.dp)
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(7.dp)
                    ) {
                        Box(
                            modifier = Modifier
                                .size(7.dp)
                                .clip(CircleShape)
                                .background(stateChipColor)
                        )
                        Text(
                            text = "%02d:%02d".format(elapsedSec / 60, elapsedSec % 60),
                            color = colors.textPrimary,
                            fontSize = 13.5.sp,
                            fontWeight = FontWeight.SemiBold,
                            style = TextStyle(fontFeatureSettings = "tnum")
                        )
                        if (phase != VoiceCallPhase.LIVE || isMuted) {
                            Text(
                                text = "· $stateChipLabel",
                                color = colors.textSecondary,
                                fontSize = 12.5.sp,
                                fontWeight = FontWeight.Medium
                            )
                        }
                    }
                }

                Spacer(Modifier.weight(1f))

                if (canTransfer) {
                    val transferInteraction = remember { MutableInteractionSource() }
                    Surface(
                        onClick = {
                            haptics.tick()
                            onOpenTransfer()
                        },
                        interactionSource = transferInteraction,
                        shape = CircleShape,
                        color = colors.glassSurface,
                        border = BorderStroke(1.dp, colors.glassStroke),
                        shadowElevation = 0.dp,
                        tonalElevation = 0.dp,
                        modifier = Modifier
                            .size(RokBotSize.circleButton)
                            .rokBotPressScale(pressedScale = 0.95f, interactionSource = transferInteraction)
                            .rokBotSoftShadow(isCircle = true)
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Icon(
                                imageVector = Icons.Rounded.SwapHoriz,
                                contentDescription = tr("转接通话", "Transfer call"),
                                tint = colors.textPrimary,
                                modifier = Modifier.size(19.dp)
                            )
                        }
                    }
                    Spacer(Modifier.width(6.dp))
                }

                val settingsInteraction = remember { MutableInteractionSource() }
                Surface(
                    onClick = {
                        haptics.tick()
                        showInlineSettings = !showInlineSettings
                    },
                    interactionSource = settingsInteraction,
                    shape = CircleShape,
                    color = if (showInlineSettings) colors.textPrimary else colors.glassSurface,
                    border = BorderStroke(1.dp, if (showInlineSettings) colors.textPrimary else colors.glassStroke),
                    shadowElevation = 0.dp,
                    tonalElevation = 0.dp,
                    modifier = Modifier
                        .size(RokBotSize.circleButton)
                        .rokBotPressScale(pressedScale = 0.95f, interactionSource = settingsInteraction)
                        .rokBotSoftShadow(isCircle = true)
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        Icon(
                            imageVector = Icons.Rounded.Settings,
                            contentDescription = tr("音色与语速设置", "Voice and speed settings"),
                            tint = if (showInlineSettings) colors.bgPaper else colors.textPrimary,
                            modifier = Modifier.size(19.dp)
                        )
                    }
                }
            }

            // Mic permission denied banner
            AnimatedVisibility(visible = micPermissionDenied) {
                Surface(
                    shape = SquircleShape(RokBotRadius.card),
                    color = colors.danger.copy(alpha = 0.10f),
                    border = BorderStroke(RokBotSize.border, colors.danger.copy(alpha = 0.35f)),
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 4.dp)
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(Icons.Rounded.MicOff, contentDescription = null, tint = colors.danger, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(8.dp))
                        Text(
                            text = tr("未授予麦克风权限，可点击设置授权", "Mic permission denied"),
                            color = colors.textPrimary,
                            fontSize = 12.sp,
                            modifier = Modifier.weight(1f)
                        )
                        TextButton(
                            onClick = onOpenMicSettings,
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                            modifier = Modifier.height(26.dp)
                        ) {
                            Text(tr("去设置", "Settings"), color = colors.danger, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
            }

            // Sand-styled Voice & Speed selector drawer
            AnimatedVisibility(visible = showInlineSettings) {
                Surface(
                    shape = SquircleShape(RokBotRadius.card),
                    color = colors.bgCard,
                    border = BorderStroke(RokBotSize.border, colors.border),
                    shadowElevation = 0.dp,
                    tonalElevation = 0.dp,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 4.dp)
                        .rokBotSoftShadow(shapeRadiusDp = 20.dp)
                ) {
                    VoiceSettingsPanel(
                        voices = voices,
                        loadingVoices = loadingVoices,
                        selectedVoiceId = selectedVoiceId,
                        selectedSpeed = selectedSpeed,
                        selectedLanguage = selectedLanguage,
                        selectedVadPacing = selectedVadPacing,
                        audioRoute = audioRoute,
                        bluetoothAvailable = bluetoothAvailable,
                        preferenceFeedback = preferenceFeedback,
                        accentColor = accentColor,
                        onSelectVoice = onSelectVoice,
                        onSelectSpeed = onSelectSpeed,
                        onSelectLanguage = onSelectLanguage,
                        onSelectVadPacing = onSelectVadPacing,
                        onCycleAudioRoute = onCycleAudioRoute,
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(max = 260.dp)
                            .verticalScroll(rememberScrollState())
                            .padding(14.dp)
                    )
                }
            }

            // Centered Bot Hero Header (adapts smoothly from 96.dp down to 72.dp once turns appear)
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 6.dp, bottom = 4.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(7.dp)
            ) {
                Box(
                    modifier = Modifier.size(heroFieldSize),
                    contentAlignment = Alignment.Center
                ) {
                    val ringColor = when {
                        phase == VoiceCallPhase.FAILED -> colors.danger
                        activity == VoiceCallActivity.CALLER_SPEAKING -> colors.success
                        else -> accentColor
                    }
                    val energyBoost = when {
                        phase == VoiceCallPhase.FAILED -> 0.0f
                        activity == VoiceCallActivity.AGENT_SPEAKING -> maxOf(audioLevel, 0.26f)
                        activity == VoiceCallActivity.CALLER_SPEAKING -> maxOf(audioLevel, 0.32f)
                        activity == VoiceCallActivity.AGENT_THINKING -> 0.40f
                        else -> 0.16f
                    }
                    Canvas(modifier = Modifier.fillMaxSize()) {
                        val baseRadius = (heroAvatarSize * 0.5f).toPx()
                        val maxRadius = size.minDimension * 0.49f
                        for (ringIdx in 0 until 3) {
                            val t = (ringPulse + ringIdx / 3f) % 1f
                            val radius = baseRadius + (maxRadius - baseRadius) * t * (0.55f + 0.45f * energyBoost)
                            val alpha = (1f - t) * (0.28f * energyBoost + 0.05f)
                            drawCircle(
                                color = ringColor.copy(alpha = alpha.coerceIn(0.02f, 0.30f)),
                                radius = radius,
                                style = Stroke(width = (1.6f - ringIdx * 0.25f).dp.toPx())
                            )
                        }
                    }
                    Box(
                        modifier = Modifier
                            .size(heroAvatarSize)
                            .scale(reactiveScale),
                        contentAlignment = Alignment.Center
                    ) {
                        AgentAvatar(
                            agent = agent,
                            allAgents = allAgents,
                            gatewayUrl = gatewayUrl,
                            size = heroAvatarSize,
                            showRunningDot = phase == VoiceCallPhase.LIVE,
                            livingState = avatarLivingState
                        )
                    }
                }

                Text(
                    text = agent.name.ifBlank { agent.id },
                    color = colors.textPrimary,
                    fontSize = 20.sp,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )

                VoiceRmsWaveformCanvas(
                    phase = phase,
                    activity = activity,
                    level = audioLevel,
                    history = rmsHistory,
                    isMuted = isMuted,
                    accentColor = accentColor,
                    barCount = 18
                )

                // Do not show "正在识别与思考…" text while running; state is expressed via the top Bot animated living shape.
                if (statusSubtitle.isNotBlank()) {
                    Text(
                        text = statusSubtitle,
                        color = if (phase == VoiceCallPhase.FAILED) colors.danger else colors.textSecondary,
                        fontSize = 12.5.sp
                    )
                }

                if (phase == VoiceCallPhase.FAILED) {
                    Surface(
                        onClick = {
                            haptics.tick()
                            onReconnect()
                        },
                        shape = CircleShape,
                        color = colors.textPrimary
                    ) {
                        Text(
                            text = tr("重新连接", "Reconnect"),
                            color = colors.bgPaper,
                            fontSize = 12.5.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.padding(horizontal = 16.dp, vertical = 7.dp)
                        )
                    }
                }
            }

            // Borderless Paper Live Transcript directly on colors.bgPaper with subtle top/bottom edge fades
            Box(
                contentAlignment = Alignment.BottomCenter,
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp)
            ) {
                VoiceTranscriptListBox(
                    turns = liveTurns,
                    streamingBotLine = streamingBotLine,
                    agentName = agent.name.ifBlank { "Bot" },
                    maxHeightDp = 640,
                    isZh = isZh
                )
                Box(
                    modifier = Modifier
                        .align(Alignment.TopCenter)
                        .fillMaxWidth()
                        .height(16.dp)
                        .background(Brush.verticalGradient(colors = listOf(colors.bgPaper, Color.Transparent)))
                )
                Box(
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .fillMaxWidth()
                        .height(16.dp)
                        .background(Brush.verticalGradient(colors = listOf(Color.Transparent, colors.bgPaper)))
                )
            }

            // Optional floating "Done" pill while voice turn is buffering and keyboard bar is closed
            AnimatedVisibility(
                visible = phase == VoiceCallPhase.LIVE &&
                    !showKeyboardInput &&
                    ((selectedVadPacing == VoiceVadPacing.MANUAL && !isMuted) || hasUncommittedSpeech),
                modifier = Modifier.align(Alignment.CenterHorizontally)
            ) {
                Surface(
                    onClick = {
                        haptics.tick()
                        onManualDoneCommit()
                    },
                    shape = CircleShape,
                    color = colors.success,
                    shadowElevation = 0.dp,
                    tonalElevation = 0.dp,
                    modifier = Modifier
                        .padding(bottom = 6.dp)
                        .rokBotSoftShadow(shapeRadiusDp = 18.dp)
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 7.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(5.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Done,
                            contentDescription = null,
                            tint = Color.White,
                            modifier = Modifier.size(15.dp)
                        )
                        Text(
                            text = tr("说完", "Done"),
                            color = Color.White,
                            fontSize = 12.5.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                }
            }

            // Collapsible Composer-style Keyboard Bar (hidden by default so call screen stays uncluttered)
            AnimatedVisibility(visible = showKeyboardInput) {
                Box(modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp)) {
                    VoiceTurnInputBar(
                        value = liveInputText,
                        onValueChange = onLiveInputChange,
                        enabled = phase == VoiceCallPhase.LIVE,
                        hasUncommittedSpeech = hasUncommittedSpeech,
                        accentColor = accentColor,
                        onAccentColor = onAccentColor,
                        onSend = onSendTextTurn,
                        onManualDoneCommit = onManualDoneCommit,
                        onPushPrompt = onPushPrompt
                    )
                }
            }

            val routeIcon = when (audioRoute) {
                VoiceAudioRoute.BLUETOOTH -> Icons.Rounded.BluetoothAudio
                VoiceAudioRoute.SPEAKER -> Icons.Rounded.VolumeUp
                VoiceAudioRoute.EARPIECE -> Icons.Rounded.Hearing
            }
            val routeLabel = when (audioRoute) {
                VoiceAudioRoute.BLUETOOTH -> tr("蓝牙", "Bluetooth")
                VoiceAudioRoute.SPEAKER -> tr("扬声器", "Speaker")
                VoiceAudioRoute.EARPIECE -> tr("听筒", "Earpiece")
            }

            // Unified Frosted Glass 4-Button Dock: [Mute] [Audio Route] [Type] [Hang Up]
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 24.dp, vertical = 14.dp),
                horizontalArrangement = Arrangement.SpaceEvenly,
                verticalAlignment = Alignment.CenterVertically
            ) {
                ToolbarCircleAction(
                    icon = if (isMuted) Icons.Rounded.MicOff else Icons.Rounded.Mic,
                    label = if (isMuted) tr("取消静音", "Unmute") else tr("静音", "Mute"),
                    active = isMuted,
                    activeBg = colors.danger.copy(alpha = 0.14f),
                    activeBorder = colors.danger.copy(alpha = 0.45f),
                    activeTint = colors.danger,
                    onClick = {
                        haptics.switchToggle()
                        onToggleMute()
                    }
                )
                ToolbarCircleAction(
                    icon = routeIcon,
                    label = routeLabel,
                    active = audioRoute != VoiceAudioRoute.EARPIECE,
                    activeBg = colors.textPrimary,
                    activeBorder = colors.textPrimary,
                    activeTint = colors.bgPaper,
                    onClick = {
                        haptics.tick()
                        onCycleAudioRoute()
                    }
                )
                ToolbarCircleAction(
                    icon = Icons.Rounded.Keyboard,
                    label = tr("输入", "Type"),
                    active = showKeyboardInput,
                    activeBg = colors.textPrimary,
                    activeBorder = colors.textPrimary,
                    activeTint = colors.bgPaper,
                    onClick = {
                        haptics.tick()
                        showKeyboardInput = !showKeyboardInput
                    }
                )
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(5.dp)
                ) {
                    val hangupInteraction = remember { MutableInteractionSource() }
                    Surface(
                        onClick = {
                            haptics.confirm()
                            onHangup()
                        },
                        interactionSource = hangupInteraction,
                        shape = CircleShape,
                        color = Color(0xFFEF4444),
                        shadowElevation = 0.dp,
                        tonalElevation = 0.dp,
                        modifier = Modifier
                            .size(54.dp)
                            .rokBotPressScale(pressedScale = 0.94f, interactionSource = hangupInteraction)
                            .rokBotSoftShadow(isCircle = true)
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Icon(
                                imageVector = Icons.Rounded.CallEnd,
                                contentDescription = tr("挂断", "Hang up"),
                                tint = Color.White,
                                modifier = Modifier.size(25.dp)
                            )
                        }
                    }
                    Text(tr("挂断", "End"), color = colors.textSecondary, fontSize = 11.5.sp)
                }
            }
        }
    }
}

@Composable
internal fun ToolbarCircleAction(
    icon: ImageVector,
    label: String,
    active: Boolean,
    activeBg: Color,
    activeBorder: Color,
    activeTint: Color,
    onClick: () -> Unit
) {
    val colors = RokBotPalette
    val interaction = remember { MutableInteractionSource() }
    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(5.dp)) {
        Surface(
            onClick = onClick,
            interactionSource = interaction,
            shape = CircleShape,
            color = if (active) activeBg else colors.glassSurface,
            border = BorderStroke(1.dp, if (active) activeBorder else colors.glassStroke),
            shadowElevation = 0.dp,
            tonalElevation = 0.dp,
            modifier = Modifier
                .size(54.dp)
                .rokBotPressScale(pressedScale = 0.94f, interactionSource = interaction)
                .rokBotSoftShadow(isCircle = true)
        ) {
            Box(contentAlignment = Alignment.Center) {
                Icon(
                    imageVector = icon,
                    contentDescription = label,
                    tint = if (active) activeTint else colors.textPrimary,
                    modifier = Modifier.size(23.dp)
                )
            }
        }
        Text(label, color = colors.textSecondary, fontSize = 11.5.sp)
    }
}

@Composable
internal fun VoicePillChip(
    label: String,
    selected: Boolean,
    accentColor: Color,
    onClick: () -> Unit
) {
    val colors = RokBotPalette
    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(RokBotRadius.pill),
        color = if (selected) accentColor.copy(alpha = 0.14f) else colors.bgCard,
        border = BorderStroke(
            width = if (selected) 1.5.dp else RokBotSize.border,
            color = if (selected) accentColor else colors.border
        )
    ) {
        Text(
            text = label,
            color = if (selected) accentColor else colors.textPrimary,
            fontSize = 12.sp,
            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
            modifier = Modifier.padding(horizontal = 11.dp, vertical = 5.dp)
        )
    }
}

internal fun formatSpeedLabel(speed: Float): String {
    val rounded = (speed * 100f).roundToInt()
    return when {
        rounded == 100 -> "1×"
        rounded == 200 -> "2×"
        rounded % 10 == 0 -> "%.1f×".format(speed)
        else -> "%.2f×".format(speed)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun VoiceTransferBotSheet(
    currentAgent: AgentSummary,
    candidates: List<AgentSummary>,
    gatewayUrl: String?,
    transferring: Boolean,
    onDismiss: () -> Unit,
    onSelectTarget: (AgentSummary, String?) -> Unit
) {
    val colors = RokBotPalette
    var reason by remember { mutableStateOf("") }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = colors.bgHeader,
        shape = SquircleSheetShape(RokBotRadius.sheet)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Text(
                text = tr("转接通话给其他 Bot", "Transfer Call to Another Bot"),
                color = colors.textPrimary,
                fontSize = 18.sp,
                fontWeight = FontWeight.Bold
            )
            Text(
                text = tr(
                    "当前通话（${currentAgent.name}）及实时转录上下文将无缝交接。",
                    "Active call with ${currentAgent.name} and live context will be handed off."
                ),
                color = colors.textSecondary,
                fontSize = 13.sp
            )
            OutlinedTextField(
                value = reason,
                onValueChange = { reason = it.take(120) },
                label = { Text(tr("转接备注（可选）", "Handoff note (optional)")) },
                singleLine = true,
                enabled = !transferring,
                modifier = Modifier.fillMaxWidth()
            )
            if (transferring) {
                LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
            }
            if (candidates.isEmpty()) {
                Text(
                    text = tr("暂无其他可转接的 Bot", "No other Bots available to transfer"),
                    color = colors.textMuted,
                    fontSize = 13.sp,
                    modifier = Modifier.padding(vertical = 16.dp)
                )
            } else {
                LazyColumn(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 320.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    items(candidates, key = { it.id }) { target ->
                        Surface(
                            onClick = { if (!transferring) onSelectTarget(target, reason.trim().takeIf { it.isNotEmpty() }) },
                            shape = SquircleShape(RokBotRadius.card),
                            color = colors.bgCard,
                            border = BorderStroke(RokBotSize.border, colors.border)
                        ) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 12.dp, vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp)
                            ) {
                                AgentAvatar(
                                    agent = target,
                                    allAgents = candidates,
                                    gatewayUrl = gatewayUrl,
                                    size = 38.dp
                                )
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = target.name.ifBlank { target.id },
                                        color = colors.textPrimary,
                                        fontSize = 14.5.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                    if (target.title.isNotBlank()) {
                                        Text(
                                            text = target.title,
                                            color = colors.textSecondary,
                                            fontSize = 12.sp,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                    }
                                }
                                Icon(
                                    imageVector = Icons.Rounded.SwapHoriz,
                                    contentDescription = null,
                                    tint = colors.blueAccent
                                )
                            }
                        }
                    }
                }
            }
            Spacer(Modifier.height(16.dp))
        }
    }
}
