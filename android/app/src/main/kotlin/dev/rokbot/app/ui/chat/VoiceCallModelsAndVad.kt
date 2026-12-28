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

const val VOICE_SHEET_ENTER_MS = 320
const val VOICE_SHEET_EXIT_MS = 260
const val VOICE_SAMPLE_RATE_HZ = 24_000
const val VOICE_VAD_SILENCE_MS = 1500L

enum class VoiceVadPacing(
    val id: String,
    val silenceMs: Long?,
    val zhLabel: String,
    val enLabel: String
) {
    FAST("fast", 900L, "快 0.9s", "Fast 0.9s"),
    NORMAL("normal", 1500L, "标准 1.5s", "Standard 1.5s"),
    LONG("long", 2400L, "长句 2.4s", "Long 2.4s"),
    MANUAL("manual", null, "手动发送", "Manual");

    companion object {
        fun fromId(raw: String?): VoiceVadPacing =
            values().firstOrNull { it.id == raw } ?: NORMAL
    }
}
const val VOICE_MIC_WATCHDOG_MS = 3_000L
val VOICE_ISLAND_HEIGHT_DP = 76.dp
const val VOICE_RUBBER_BAND_STIFFNESS = 300f
const val VOICE_RUBBER_BAND_DAMPING = 30f

internal val VoiceRubberBandSpring = spring<Float>(
    dampingRatio = VOICE_RUBBER_BAND_DAMPING / (2f * sqrt(VOICE_RUBBER_BAND_STIFFNESS)),
    stiffness = VOICE_RUBBER_BAND_STIFFNESS
)

internal fun applyVoiceRubberBandOffset(rawDragPx: Float, maxExtentPx: Float = 240f): Float {
    if (rawDragPx == 0f) return 0f
    val sign = if (rawDragPx >= 0f) 1f else -1f
    val mag = abs(rawDragPx)
    val damped = maxExtentPx * (1f - kotlin.math.exp((-mag / maxExtentPx).toDouble()).toFloat())
    return sign * damped
}

enum class VoiceCallPhase {
    CONNECTING,
    LIVE,
    RECONNECTING,
    ENDING,
    FAILED
}

enum class VoiceCallActivity {
    QUIET,
    CALLER_SPEAKING,
    AGENT_THINKING,
    AGENT_SPEAKING
}

enum class VoiceAudioRoute {
    SPEAKER,
    EARPIECE,
    BLUETOOTH
}

data class BargeInTruncation(
    val itemId: String?,
    val playedMs: Long
)

/** Queued audio chunk + generation gate for ordered sentence-by-sentence playback with instant barge-in drop. */
internal data class QueuedVoiceAudioChunk(
    val responseId: String,
    val bytes: ByteArray,
    val ext: String,
    val generation: Long
)

internal class VoiceAudioQueueGate {
    private val gen = AtomicLong(0L)
    fun currentGeneration(): Long = gen.get()
    fun advanceGeneration(): Long = gen.incrementAndGet()
    fun shouldPlay(chunkGeneration: Long): Boolean = chunkGeneration == gen.get()
}

/** Tracks cancelled response/item IDs after barge-in so stale in-flight audio/done frames are ignored. */
internal class VoiceCancelledResponseTracker(private val maxIds: Int = 32) {
    private val cancelledResponseIds = LinkedHashSet<String>()
    private val cancelledItemIds = LinkedHashSet<String>()
    private var awaitingNewResponse: Boolean = false

    @Synchronized
    fun markCancelled(responseId: String?, itemId: String?) {
        val cleanResp = responseId?.trim().orEmpty()
        if (cleanResp.isNotEmpty()) {
            cancelledResponseIds.remove(cleanResp)
            cancelledResponseIds.add(cleanResp)
            while (cancelledResponseIds.size > maxIds) {
                val it = cancelledResponseIds.iterator()
                if (it.hasNext()) {
                    it.next()
                    it.remove()
                }
            }
        }
        val cleanItem = itemId?.trim().orEmpty()
        if (cleanItem.isNotEmpty()) {
            cancelledItemIds.remove(cleanItem)
            cancelledItemIds.add(cleanItem)
            while (cancelledItemIds.size > maxIds) {
                val it = cancelledItemIds.iterator()
                if (it.hasNext()) {
                    it.next()
                    it.remove()
                }
            }
        }
        awaitingNewResponse = true
    }

    @Synchronized
    fun onResponseCreated(responseId: String?) {
        awaitingNewResponse = false
    }

    @Synchronized
    fun shouldIgnore(responseId: String?, itemId: String?): Boolean {
        val cleanResp = responseId?.trim().orEmpty()
        if (cleanResp.isNotEmpty() && cancelledResponseIds.contains(cleanResp)) return true
        val cleanItem = itemId?.trim().orEmpty()
        if (cleanItem.isNotEmpty() && cancelledItemIds.contains(cleanItem)) return true
        if (awaitingNewResponse && cleanResp.isEmpty() && cleanItem.isEmpty()) return true
        return false
    }

    @Synchronized
    fun reset() {
        cancelledResponseIds.clear()
        cancelledItemIds.clear()
        awaitingNewResponse = false
    }
}

/** Computes exact millisecond playback offset from 24kHz mono PCM16 byte count. */
fun computePlayedAudioMs(
    playedAudioBytes: Long,
    sampleRateHz: Int = VOICE_SAMPLE_RATE_HZ
): Long {
    if (playedAudioBytes <= 0L || sampleRateHz <= 0) return 0L
    return (playedAudioBytes * 1000L) / (sampleRateHz.toLong() * 2L)
}

/**
 * Captures the active item ID and played millisecond offset BEFORE clearing/flushing playback state
 * so `response.cancel` + `conversation.item.truncate` never race with `stopActivePlayback()`.
 */
fun computeBargeInTruncation(
    activeItemId: String?,
    playedAudioBytes: Long,
    sampleRateHz: Int = VOICE_SAMPLE_RATE_HZ
): BargeInTruncation = BargeInTruncation(
    itemId = activeItemId?.takeIf { it.isNotBlank() },
    playedMs = computePlayedAudioMs(playedAudioBytes, sampleRateHz).coerceAtLeast(0L)
)

/** Computes normalized true RMS `[0f, 1f]` directly from PCM16 little-endian audio frames. */
fun computePcm16Rms(pcmBytes: ByteArray, length: Int = pcmBytes.size): Float {
    val usable = minOf(length, pcmBytes.size)
    if (usable < 2) return 0f
    var sumSq = 0.0
    var samples = 0
    var i = 0
    while (i + 1 < usable) {
        val sample = ((pcmBytes[i + 1].toInt() shl 8) or (pcmBytes[i].toInt() and 0xFF)).toShort().toDouble()
        val norm = sample / 32768.0
        sumSq += norm * norm
        samples++
        i += 2
    }
    if (samples == 0) return 0f
    return sqrt(sumSq / samples).toFloat().coerceIn(0f, 1f)
}

data class VadStepResult(
    val speechStarted: Boolean = false,
    val speechStoppedCommit: Boolean = false,
    val isSpeechActive: Boolean = false,
    val silenceElapsedMs: Long = 0L
)

/**
 * Client-side Silence VAD tracker for PCM16@24kHz capture:
 * - Detects speech onset once mic RMS >= [speechThreshold] for >= [speechOnsetMs].
 * - Auto-commits (`input_audio_buffer.commit`) after [silenceCommitMs] (900ms) of post-speech silence.
 * - Supports explicit manual "Done / Send" commits while resetting cleanly.
 */
class ClientSilenceVad(
    val speechThreshold: Float = 0.025f,
    val speechOnsetMs: Long = 120L,
    silenceCommitMs: Long = VOICE_VAD_SILENCE_MS,
    val bargeInThreshold: Float = 0.22f,
    val bargeInOnsetMs: Long = 450L,
    val silenceThreshold: Float = 0.014f
) {
    private val effectiveSilenceThreshold: Float = minOf(silenceThreshold, speechThreshold * 0.7f)
    var silenceCommitMs: Long = silenceCommitMs
    var autoCommitEnabled: Boolean = true
    var isSpeechActive: Boolean = false
        private set
    var hasUncommittedSpeech: Boolean = false
        private set
    private var consecutiveSpeechMs: Long = 0L
    private var consecutiveBargeInMs: Long = 0L
    var silenceAfterSpeechMs: Long = 0L
        private set

    fun updatePacing(pacing: VoiceVadPacing) {
        autoCommitEnabled = pacing.silenceMs != null
        pacing.silenceMs?.let { silenceCommitMs = it }
        silenceAfterSpeechMs = 0L
    }

    fun onAudioFrame(
        rms: Float,
        frameDurationMs: Long,
        isMuted: Boolean,
        isBotSpeaking: Boolean = false
    ): VadStepResult {
        val safeFrameMs = frameDurationMs.coerceAtLeast(1L)
        if (isMuted) {
            consecutiveSpeechMs = 0L
            consecutiveBargeInMs = 0L
            if (isSpeechActive || hasUncommittedSpeech) {
                silenceAfterSpeechMs += safeFrameMs
                if (autoCommitEnabled && silenceAfterSpeechMs >= silenceCommitMs) {
                    isSpeechActive = false
                    hasUncommittedSpeech = false
                    silenceAfterSpeechMs = 0L
                    return VadStepResult(speechStoppedCommit = true, isSpeechActive = false, silenceElapsedMs = 0L)
                }
                return VadStepResult(isSpeechActive = isSpeechActive, silenceElapsedMs = silenceAfterSpeechMs)
            }
            return VadStepResult()
        }

        if (isBotSpeaking) {
            consecutiveSpeechMs = 0L
            silenceAfterSpeechMs = 0L
            if (rms >= bargeInThreshold) {
                consecutiveBargeInMs += safeFrameMs
                if (consecutiveBargeInMs >= bargeInOnsetMs) {
                    consecutiveBargeInMs = 0L
                    isSpeechActive = true
                    hasUncommittedSpeech = true
                    return VadStepResult(speechStarted = true, isSpeechActive = true, silenceElapsedMs = 0L)
                }
            } else {
                consecutiveBargeInMs = 0L
            }
            return VadStepResult(isSpeechActive = isSpeechActive, silenceElapsedMs = 0L)
        }
        consecutiveBargeInMs = 0L

        if (rms >= speechThreshold) {
            silenceAfterSpeechMs = 0L
            consecutiveSpeechMs += safeFrameMs
            val startedNow = if (!isSpeechActive && consecutiveSpeechMs >= speechOnsetMs) {
                isSpeechActive = true
                hasUncommittedSpeech = true
                true
            } else {
                if (isSpeechActive) hasUncommittedSpeech = true
                false
            }
            return VadStepResult(
                speechStarted = startedNow,
                isSpeechActive = isSpeechActive,
                silenceElapsedMs = 0L
            )
        }

        val inTurn = isSpeechActive || hasUncommittedSpeech
        if (inTurn && rms >= effectiveSilenceThreshold) {
            // Hysteresis band: gentle tail syllables / breaths keep the current turn alive.
            silenceAfterSpeechMs = 0L
            return VadStepResult(isSpeechActive = isSpeechActive, silenceElapsedMs = 0L)
        }

        consecutiveSpeechMs = 0L
        if (inTurn) {
            if (!autoCommitEnabled) {
                // Manual pacing never auto-commits; keep uncommitted speech pending explicit commit.
                return VadStepResult(isSpeechActive = isSpeechActive, silenceElapsedMs = silenceAfterSpeechMs)
            }
            silenceAfterSpeechMs += safeFrameMs
            if (silenceAfterSpeechMs >= silenceCommitMs) {
                isSpeechActive = false
                hasUncommittedSpeech = false
                silenceAfterSpeechMs = 0L
                return VadStepResult(
                    speechStoppedCommit = true,
                    isSpeechActive = false,
                    silenceElapsedMs = 0L
                )
            }
            return VadStepResult(
                isSpeechActive = isSpeechActive,
                silenceElapsedMs = silenceAfterSpeechMs
            )
        }
        return VadStepResult()
    }

    fun onManualCommit(): Boolean {
        isSpeechActive = false
        hasUncommittedSpeech = false
        consecutiveSpeechMs = 0L
        silenceAfterSpeechMs = 0L
        return true
    }

    fun reset() {
        isSpeechActive = false
        hasUncommittedSpeech = false
        consecutiveSpeechMs = 0L
        consecutiveBargeInMs = 0L
        silenceAfterSpeechMs = 0L
    }
}

data class VoiceAudioFocusState(
    val isMuted: Boolean = false,
    val wasMutedBeforeLoss: Boolean = false,
    val pausedByFocusLoss: Boolean = false,
    val isDucking: Boolean = false
)

/** Pure audio-focus state reducer for transient loss / duck / gain transitions. */
fun reduceAudioFocusChange(current: VoiceAudioFocusState, focusChange: Int): VoiceAudioFocusState {
    return when (focusChange) {
        AudioManager.AUDIOFOCUS_LOSS_TRANSIENT, AudioManager.AUDIOFOCUS_LOSS -> {
            val savedMuted = if (current.pausedByFocusLoss) current.wasMutedBeforeLoss else current.isMuted
            current.copy(
                isMuted = true,
                wasMutedBeforeLoss = savedMuted,
                pausedByFocusLoss = true,
                isDucking = false
            )
        }
        AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> {
            current.copy(isDucking = true)
        }
        AudioManager.AUDIOFOCUS_GAIN -> {
            if (current.pausedByFocusLoss) {
                current.copy(
                    isMuted = current.wasMutedBeforeLoss,
                    pausedByFocusLoss = false,
                    isDucking = false
                )
            } else {
                current.copy(isDucking = false)
            }
        }
        else -> current
    }
}

/** Returns true when `AudioRecord` has returned 0/error bytes continuously for >= [thresholdMs] (default 3s). */
fun shouldTriggerMicWatchdog(
    lastNonZeroReadAtMs: Long,
    nowMs: Long,
    thresholdMs: Long = VOICE_MIC_WATCHDOG_MS
): Boolean = (nowMs - lastNonZeroReadAtMs) >= thresholdMs

/** Synthesizes a gentle two-note sine envelope chime in PCM16@24kHz for connect/disconnect cues. */
fun synthesizeChimePcm16(isConnect: Boolean, sampleRate: Int = VOICE_SAMPLE_RATE_HZ): ByteArray {
    val freqs = if (isConnect) doubleArrayOf(523.25, 659.25) else doubleArrayOf(587.33, 392.00)
    val toneMs = 90
    val gapMs = 20
    val toneSamples = (sampleRate * toneMs) / 1000
    val gapSamples = (sampleRate * gapMs) / 1000
    val totalSamples = toneSamples * 2 + gapSamples
    val out = ByteArray(totalSamples * 2)
    val amp = 0.12 * 32767.0

    fun writeTone(startSample: Int, freq: Double) {
        for (i in 0 until toneSamples) {
            val env = 0.5 * (1.0 - cos((2.0 * PI * i) / (toneSamples - 1).coerceAtLeast(1)))
            val valD = sin(2.0 * PI * freq * i / sampleRate) * amp * env
            val s = valD.roundToInt().coerceIn(-32768, 32767).toShort()
            val byteIdx = (startSample + i) * 2
            out[byteIdx] = (s.toInt() and 0xFF).toByte()
            out[byteIdx + 1] = ((s.toInt() ushr 8) and 0xFF).toByte()
        }
    }
    writeTone(0, freqs[0])
    writeTone(toneSamples + gapSamples, freqs[1])
    return out
}

/** Maps live voice call phase/activity to living Bot avatar poses. */
fun resolveVoiceCallLivingState(phase: VoiceCallPhase, activity: VoiceCallActivity): BotLivingState {
    return when {
        phase == VoiceCallPhase.FAILED -> BotLivingState.FAILED
        phase == VoiceCallPhase.CONNECTING || phase == VoiceCallPhase.RECONNECTING -> BotLivingState.SPAWNING
        activity == VoiceCallActivity.AGENT_THINKING -> BotLivingState.THINKING
        activity == VoiceCallActivity.AGENT_SPEAKING -> BotLivingState.STREAMING
        activity == VoiceCallActivity.CALLER_SPEAKING -> BotLivingState.LISTENING
        phase == VoiceCallPhase.LIVE -> BotLivingState.LISTENING
        else -> BotLivingState.IDLE
    }
}

internal data class LiveVoiceTurn(
    val id: String,
    val role: String,
    val text: String,
    val timestampMs: Long
)

internal data class VoiceLanguageItem(
    val code: String,
    val zhLabel: String,
    val enLabel: String
)

internal val VOICE_LANGUAGES = listOf(
    VoiceLanguageItem("auto", "自动", "Auto"),
    VoiceLanguageItem("zh-CN", "中文", "Chinese"),
    VoiceLanguageItem("en-US", "English", "English"),
    VoiceLanguageItem("ja-JP", "日本語", "Japanese"),
    VoiceLanguageItem("ko-KR", "한국어", "Korean"),
    VoiceLanguageItem("es-ES", "Español", "Spanish"),
    VoiceLanguageItem("fr-FR", "Français", "French"),
    VoiceLanguageItem("de-DE", "Deutsch", "German")
)

internal val VOICE_SPEED_PRESETS = listOf(0.5f, 0.75f, 1.0f, 1.25f, 1.5f, 2.0f)

internal val CURATED_TTS_VOICES = listOf(
    VoiceOption(id = "zh-CN-XiaoxiaoNeural", name = "晓晓 · 女声", language = "zh-CN"),
    VoiceOption(id = "zh-CN-YunxiNeural", name = "云希 · 男声", language = "zh-CN"),
    VoiceOption(id = "zh-CN-YunjianNeural", name = "云健 · 沉稳", language = "zh-CN"),
    VoiceOption(id = "zh-CN-XiaoyiNeural", name = "晓伊 · 清新", language = "zh-CN"),
    VoiceOption(id = "alloy", name = "Alloy", language = "en"),
    VoiceOption(id = "nova", name = "Nova", language = "en"),
    VoiceOption(id = "shimmer", name = "Shimmer", language = "en"),
    VoiceOption(id = "echo", name = "Echo", language = "en"),
    VoiceOption(id = "fable", name = "Fable", language = "en"),
    VoiceOption(id = "onyx", name = "Onyx", language = "en")
)
