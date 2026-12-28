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

internal fun hasBluetoothCommunicationDevice(audioMgr: AudioManager?): Boolean {
    if (audioMgr == null) return false
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        runCatching {
            audioMgr.availableCommunicationDevices.any {
                it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO ||
                    it.type == AudioDeviceInfo.TYPE_BLE_HEADSET ||
                    it.type == AudioDeviceInfo.TYPE_BLE_SPEAKER
            }
        }.getOrDefault(false)
    } else {
        @Suppress("DEPRECATION")
        runCatching { audioMgr.isBluetoothScoAvailableOffCall }.getOrDefault(false)
    }
}

internal fun applyAudioRoutingCompat(audioMgr: AudioManager?, route: VoiceAudioRoute) {
    if (audioMgr == null) return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        runCatching {
            val devices = audioMgr.availableCommunicationDevices
            val target = when (route) {
                VoiceAudioRoute.BLUETOOTH -> devices.firstOrNull {
                    it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO ||
                        it.type == AudioDeviceInfo.TYPE_BLE_HEADSET
                } ?: devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
                VoiceAudioRoute.SPEAKER -> devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
                VoiceAudioRoute.EARPIECE -> devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE }
            }
            if (target != null) {
                audioMgr.setCommunicationDevice(target)
            } else {
                audioMgr.clearCommunicationDevice()
            }
        }
    } else {
        @Suppress("DEPRECATION")
        runCatching {
            when (route) {
                VoiceAudioRoute.BLUETOOTH -> {
                    audioMgr.isSpeakerphoneOn = false
                    audioMgr.startBluetoothSco()
                    audioMgr.isBluetoothScoOn = true
                }
                VoiceAudioRoute.SPEAKER -> {
                    if (audioMgr.isBluetoothScoOn) {
                        audioMgr.isBluetoothScoOn = false
                        audioMgr.stopBluetoothSco()
                    }
                    audioMgr.isSpeakerphoneOn = true
                }
                VoiceAudioRoute.EARPIECE -> {
                    if (audioMgr.isBluetoothScoOn) {
                        audioMgr.isBluetoothScoOn = false
                        audioMgr.stopBluetoothSco()
                    }
                    audioMgr.isSpeakerphoneOn = false
                }
            }
        }
    }
}

internal fun clearAudioRoutingCompat(audioMgr: AudioManager?) {
    if (audioMgr == null) return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        runCatching { audioMgr.clearCommunicationDevice() }
    } else {
        @Suppress("DEPRECATION")
        runCatching {
            if (audioMgr.isBluetoothScoOn) {
                audioMgr.isBluetoothScoOn = false
                audioMgr.stopBluetoothSco()
            }
            audioMgr.isSpeakerphoneOn = false
        }
    }
}

internal fun playVoiceCallChime(isConnect: Boolean) {
    runCatching {
        val pcm = synthesizeChimePcm16(isConnect = isConnect, sampleRate = VOICE_SAMPLE_RATE_HZ)
        val attrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()
        val format = AudioFormat.Builder()
            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .setSampleRate(VOICE_SAMPLE_RATE_HZ)
            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
            .build()
        val track = AudioTrack.Builder()
            .setAudioAttributes(attrs)
            .setAudioFormat(format)
            .setBufferSizeInBytes(pcm.size)
            .setTransferMode(AudioTrack.MODE_STATIC)
            .build()
        track.write(pcm, 0, pcm.size)
        track.play()
        val durMs = (pcm.size * 1000L) / (VOICE_SAMPLE_RATE_HZ * 2L)
        Thread.sleep(durMs + 40L)
        track.stop()
        track.release()
    }
}

/**
 * Resamples signed 16-bit LE PCM from arbitrary sampleRate/channels into 24kHz mono PCM16LE
 * so decoded sentence chunks can be written directly to the persistent call AudioTrack with
 * zero per-sentence track teardown or tail clipping.
 */
internal fun resamplePcm16ToMono24k(
    input: ByteArray,
    inputLength: Int,
    inputSampleRate: Int,
    inputChannels: Int
): ByteArray {
    val safeLen = inputLength.coerceIn(0, input.size)
    val safeCh = inputChannels.coerceAtLeast(1)
    val safeRate = inputSampleRate.coerceAtLeast(8_000)
    val frameBytes = safeCh * 2
    val alignedLen = safeLen - (safeLen % frameBytes)
    if (alignedLen <= 0) return ByteArray(0)

    if (safeRate == VOICE_SAMPLE_RATE_HZ && safeCh == 1) {
        return if (alignedLen == input.size) input else input.copyOf(alignedLen)
    }

    val inFrames = alignedLen / frameBytes
    val mono = FloatArray(inFrames)
    for (f in 0 until inFrames) {
        var sum = 0f
        val base = f * frameBytes
        for (c in 0 until safeCh) {
            val off = base + c * 2
            val lo = input[off].toInt() and 0xff
            val hi = input[off + 1].toInt()
            val sample = ((hi shl 8) or lo).toShort()
            sum += sample.toFloat()
        }
        mono[f] = sum / safeCh.toFloat()
    }

    if (safeRate == VOICE_SAMPLE_RATE_HZ) {
        val out = ByteArray(inFrames * 2)
        for (i in 0 until inFrames) {
            val v = mono[i].roundToInt().coerceIn(-32768, 32767)
            out[i * 2] = (v and 0xff).toByte()
            out[i * 2 + 1] = ((v ushr 8) and 0xff).toByte()
        }
        return out
    }

    val outFrames = ((inFrames.toLong() * VOICE_SAMPLE_RATE_HZ.toLong()) + (safeRate / 2L)) / safeRate.toLong()
    val safeOutFrames = outFrames.coerceAtLeast(1L).toInt()
    val ratio = safeRate.toDouble() / VOICE_SAMPLE_RATE_HZ.toDouble()
    val out = ByteArray(safeOutFrames * 2)
    for (i in 0 until safeOutFrames) {
        val srcPos = i * ratio
        val idx0 = srcPos.toInt().coerceIn(0, inFrames - 1)
        val idx1 = (idx0 + 1).coerceAtMost(inFrames - 1)
        val frac = (srcPos - idx0).toFloat()
        val interpolated = mono[idx0] * (1f - frac) + mono[idx1] * frac
        val v = interpolated.roundToInt().coerceIn(-32768, 32767)
        out[i * 2] = (v and 0xff).toByte()
        out[i * 2 + 1] = ((v ushr 8) and 0xff).toByte()
    }
    return out
}

internal fun calculateAudioTrackDrainWaitMs(
    writtenFrames: Long,
    playbackHeadFrames: Long,
    sampleRate: Int
): Long {
    val safeRate = sampleRate.coerceAtLeast(8_000).toLong()
    val remaining = (writtenFrames - playbackHeadFrames).coerceAtLeast(0L)
    if (remaining == 0L) return 0L
    return ((remaining * 1000L + safeRate - 1L) / safeRate).coerceIn(0L, 1_500L)
}

internal fun awaitAudioTrackDrain(
    track: AudioTrack?,
    targetFrames: Long,
    sampleRate: Int,
    shouldContinue: () -> Boolean
) {
    if (track == null || targetFrames <= 0L) return
    val deadlineMs = System.currentTimeMillis() + 1_500L
    var lastHead = -1L
    var lastProgressMs = System.currentTimeMillis()
    while (shouldContinue() && System.currentTimeMillis() < deadlineMs) {
        val head = runCatching { track.playbackHeadPosition.toLong() and 0xFFFFFFFFL }.getOrDefault(targetFrames)
        if (head >= targetFrames) break
        val waitMs = calculateAudioTrackDrainWaitMs(targetFrames, head, sampleRate)
        if (waitMs <= 0L) break
        val now = System.currentTimeMillis()
        if (head != lastHead) {
            lastHead = head
            lastProgressMs = now
        } else if (now - lastProgressMs > 250L) {
            break
        }
        try {
            Thread.sleep(20L)
        } catch (_: InterruptedException) {
            break
        }
    }
}

/**
 * Decodes synthesized MP3/WAV via MediaExtractor + MediaCodec and plays directly through the
 * persistent call AudioTrack (resampled to 24kHz mono PCM16) so consecutive sentences never
 * chop trailing audio via per-chunk pause()/flush(). Falls back to a drained local track only
 * if no shared track is available, returning false if codec decode isn't possible.
 */
internal fun playFileAsPcmWithRealRms(
    file: File,
    sharedTrack: AudioTrack? = null,
    onSharedTrackFramesWritten: (Long) -> Unit = {},
    shouldContinue: () -> Boolean,
    onPlaybackStarted: () -> Unit,
    onPcmPlayed: (eq24kBytes: Long, rms: Float) -> Unit
): Boolean {
    val extractor = MediaExtractor()
    var codec: MediaCodec? = null
    var localTrack: AudioTrack? = null
    var localWrittenFrames = 0L
    var localSampleRate = VOICE_SAMPLE_RATE_HZ
    var playbackStartedNotified = false
    return try {
        extractor.setDataSource(file.absolutePath)
        var audioTrackIdx = -1
        var format: MediaFormat? = null
        for (i in 0 until extractor.trackCount) {
            val fmt = extractor.getTrackFormat(i)
            val mime = fmt.getString(MediaFormat.KEY_MIME).orEmpty()
            if (mime.startsWith("audio/")) {
                audioTrackIdx = i
                format = fmt
                break
            }
        }
        if (audioTrackIdx < 0 || format == null) return false
        val mime = format.getString(MediaFormat.KEY_MIME) ?: return false
        extractor.selectTrack(audioTrackIdx)

        var sampleRate = if (format.containsKey(MediaFormat.KEY_SAMPLE_RATE)) format.getInteger(MediaFormat.KEY_SAMPLE_RATE) else VOICE_SAMPLE_RATE_HZ
        var channels = if (format.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) format.getInteger(MediaFormat.KEY_CHANNEL_COUNT) else 1

        codec = MediaCodec.createDecoderByType(mime)
        codec.configure(format, null, null, 0)
        codec.start()

        fun ensureLocalTrack(sr: Int, ch: Int): AudioTrack {
            val existing = localTrack
            if (existing != null) return existing
            localSampleRate = sr.coerceAtLeast(8_000)
            val mask = if (ch >= 2) AudioFormat.CHANNEL_OUT_STEREO else AudioFormat.CHANNEL_OUT_MONO
            val minBuf = AudioTrack.getMinBufferSize(sr, mask, AudioFormat.ENCODING_PCM_16BIT).coerceAtLeast(sr)
            val created = AudioTrack.Builder()
                .setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build()
                )
                .setAudioFormat(
                    AudioFormat.Builder()
                        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                        .setSampleRate(sr)
                        .setChannelMask(mask)
                        .build()
                )
                .setBufferSizeInBytes(maxOf(minBuf * 2, 4096))
                .setTransferMode(AudioTrack.MODE_STREAM)
                .build()
            created.play()
            localTrack = created
            if (!playbackStartedNotified) {
                playbackStartedNotified = true
                onPlaybackStarted()
            }
            return created
        }

        val info = MediaCodec.BufferInfo()
        var inputDone = false
        var outputDone = false
        var totalWritten = 0L
        while (!outputDone && shouldContinue()) {
            if (!inputDone) {
                val inIdx = codec.dequeueInputBuffer(10_000)
                if (inIdx >= 0) {
                    val buf = codec.getInputBuffer(inIdx)
                    val sampleSize = if (buf != null) extractor.readSampleData(buf, 0) else -1
                    if (sampleSize < 0) {
                        codec.queueInputBuffer(inIdx, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                        inputDone = true
                    } else {
                        codec.queueInputBuffer(inIdx, 0, sampleSize, extractor.sampleTime, 0)
                        extractor.advance()
                    }
                }
            }

            val outIdx = codec.dequeueOutputBuffer(info, 10_000)
            when {
                outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                    val outFmt = codec.outputFormat
                    if (outFmt.containsKey(MediaFormat.KEY_SAMPLE_RATE)) {
                        sampleRate = outFmt.getInteger(MediaFormat.KEY_SAMPLE_RATE)
                    }
                    if (outFmt.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) {
                        channels = outFmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
                    }
                }
                outIdx >= 0 -> {
                    val outBuf = codec.getOutputBuffer(outIdx)
                    if (outBuf != null && info.size > 0 && shouldContinue()) {
                        outBuf.position(info.offset)
                        outBuf.limit(info.offset + info.size)
                        val pcm = ByteArray(info.size)
                        outBuf.get(pcm)
                        if (sharedTrack != null) {
                            val resampled = resamplePcm16ToMono24k(pcm, pcm.size, sampleRate, channels)
                            if (resampled.isNotEmpty()) {
                                if (sharedTrack.playState != AudioTrack.PLAYSTATE_PLAYING) {
                                    runCatching { sharedTrack.play() }
                                }
                                if (!playbackStartedNotified) {
                                    playbackStartedNotified = true
                                    onPlaybackStarted()
                                }
                                val written = sharedTrack.write(resampled, 0, resampled.size)
                                if (written > 0) {
                                    totalWritten += written.toLong()
                                    onSharedTrackFramesWritten((written / 2).toLong())
                                    val rms = computePcm16Rms(resampled, written)
                                    onPcmPlayed(written.toLong(), rms)
                                }
                            }
                        } else {
                            val activeTrack = ensureLocalTrack(sampleRate, channels)
                            val written = activeTrack.write(pcm, 0, pcm.size)
                            if (written > 0) {
                                totalWritten += written.toLong()
                                localWrittenFrames += (written / (channels.coerceAtLeast(1) * 2)).toLong()
                                val rms = computePcm16Rms(pcm, written)
                                val eq24kBytes = (written.toLong() * VOICE_SAMPLE_RATE_HZ) /
                                    (sampleRate.coerceAtLeast(8000).toLong() * channels.coerceAtLeast(1))
                                onPcmPlayed(eq24kBytes, rms)
                            }
                        }
                    }
                    codec.releaseOutputBuffer(outIdx, false)
                    if ((info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                        outputDone = true
                    }
                }
            }
        }
        totalWritten > 0L
    } catch (_: Throwable) {
        false
    } finally {
        localTrack?.let { lt ->
            runCatching {
                if (shouldContinue()) {
                    awaitAudioTrackDrain(lt, localWrittenFrames, localSampleRate, shouldContinue)
                } else {
                    lt.pause()
                    lt.flush()
                }
                lt.stop()
                lt.release()
            }
        }
        runCatching {
            codec?.stop()
            codec?.release()
        }
        runCatching { extractor.release() }
    }
}

internal class MicCaptureSession(
    val recorder: AudioRecord,
    val aec: AcousticEchoCanceler?,
    val agc: AutomaticGainControl?,
    val ns: NoiseSuppressor?
) {
    fun release() {
        runCatching { aec?.release() }
        runCatching { agc?.release() }
        runCatching { ns?.release() }
        runCatching {
            recorder.stop()
            recorder.release()
        }
    }
}

@SuppressLint("MissingPermission")
internal fun createMicCaptureSession(sampleRate: Int): MicCaptureSession {
    val minBuf = AudioRecord.getMinBufferSize(
        sampleRate,
        AudioFormat.CHANNEL_IN_MONO,
        AudioFormat.ENCODING_PCM_16BIT
    )
    if (minBuf <= 0) error("AudioRecord unsupported")
    val recorder = AudioRecord(
        MediaRecorder.AudioSource.VOICE_COMMUNICATION,
        sampleRate,
        AudioFormat.CHANNEL_IN_MONO,
        AudioFormat.ENCODING_PCM_16BIT,
        maxOf(minBuf, sampleRate / 2)
    )
    if (recorder.state != AudioRecord.STATE_INITIALIZED) {
        recorder.release()
        error("AudioRecord failed to initialize")
    }
    val sessionId = recorder.audioSessionId
    val aec = runCatching {
        if (AcousticEchoCanceler.isAvailable()) {
            AcousticEchoCanceler.create(sessionId)?.apply { enabled = true }
        } else null
    }.getOrNull()
    val agc = runCatching {
        if (AutomaticGainControl.isAvailable()) {
            AutomaticGainControl.create(sessionId)?.apply { enabled = true }
        } else null
    }.getOrNull()
    val ns = runCatching {
        if (NoiseSuppressor.isAvailable()) {
            NoiseSuppressor.create(sessionId)?.apply { enabled = true }
        } else null
    }.getOrNull()
    recorder.startRecording()
    return MicCaptureSession(recorder, aec, agc, ns)
}

@SuppressLint("MissingPermission")
internal suspend fun streamMicPcmWithEffects(
    sampleRate: Int,
    isMutedProvider: () -> Boolean,
    onLevel: (Float, Long) -> Unit,
    onChunk: (ByteArray) -> Unit
) {
    var session = createMicCaptureSession(sampleRate)
    val chunkBytes = ByteArray(sampleRate / 10 * 2) // 100ms PCM16
    val defaultFrameMs = 100L
    var lastNonZeroAtMs = SystemClock.elapsedRealtime()
    var consecutiveRestarts = 0

    try {
        while (kotlinx.coroutines.currentCoroutineContext().isActive) {
            val read = session.recorder.read(chunkBytes, 0, chunkBytes.size)
            val nowMs = SystemClock.elapsedRealtime()
            if (read > 0) {
                lastNonZeroAtMs = nowMs
                consecutiveRestarts = 0
                val frameMs = ((read.toLong() * 1000L) / (sampleRate.toLong() * 2L)).coerceAtLeast(1L)
                if (!isMutedProvider()) {
                    val rms = computePcm16Rms(chunkBytes, read)
                    onLevel(rms, frameMs)
                    onChunk(if (read == chunkBytes.size) chunkBytes.copyOf() else chunkBytes.copyOf(read))
                } else {
                    onLevel(0f, frameMs)
                }
            } else {
                onLevel(0f, defaultFrameMs)
                if (shouldTriggerMicWatchdog(lastNonZeroAtMs, nowMs, VOICE_MIC_WATCHDOG_MS)) {
                    if (consecutiveRestarts < 3) {
                        consecutiveRestarts += 1
                        session.release()
                        delay(120L)
                        session = createMicCaptureSession(sampleRate)
                        lastNonZeroAtMs = SystemClock.elapsedRealtime()
                    } else {
                        error("AudioRecord stalled after watchdog restarts")
                    }
                } else {
                    delay(40L)
                }
            }
        }
    } finally {
        session.release()
    }
}
