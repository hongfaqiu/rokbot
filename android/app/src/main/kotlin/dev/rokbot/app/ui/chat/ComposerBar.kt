package dev.rokbot.app.ui.chat

import android.Manifest
import android.annotation.SuppressLint
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaMetadataRetriever
import android.media.MediaRecorder
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.provider.MediaStore
import android.provider.Settings
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandHorizontally
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.shrinkHorizontally
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.content.MediaType
import androidx.compose.foundation.content.ReceiveContentListener
import androidx.compose.foundation.content.consume
import androidx.compose.foundation.content.contentReceiver
import androidx.compose.foundation.content.hasMediaType
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.Reply
import androidx.compose.material.icons.outlined.*
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.PlatformTextStyle
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupProperties
import androidx.compose.ui.zIndex
import androidx.core.content.ContextCompat
import coil3.compose.AsyncImage
import dev.rokbot.app.data.model.AgentSummary
import dev.rokbot.app.data.model.SkillItem
import dev.rokbot.app.data.model.SuggestionSettings
import dev.rokbot.app.data.model.SuggestionsResponse
import dev.rokbot.app.data.remote.StreamConnectionState
import dev.rokbot.app.data.repo.ChatRepository
import dev.rokbot.app.ui.components.AgentAvatar
import dev.rokbot.app.ui.components.LocalBotTint
import dev.rokbot.app.ui.components.ShimmerBox
import dev.rokbot.app.ui.components.SquircleShape
import dev.rokbot.app.ui.components.holdBackSwipeWhileDragging
import dev.rokbot.app.ui.components.rememberRokBotHaptics
import dev.rokbot.app.ui.components.rokBotPressScale
import dev.rokbot.app.ui.components.rokBotSoftShadow
import dev.rokbot.app.ui.theme.LocalIsChinese
import dev.rokbot.app.ui.theme.LocalReducedMotion
import dev.rokbot.app.ui.theme.RokBotPalette
import dev.rokbot.app.ui.theme.RokBotSandTokens
import dev.rokbot.app.ui.theme.tr
import dev.rokbot.design.tokens.RokBotMotion
import dev.rokbot.design.tokens.RokBotRadius
import dev.rokbot.design.tokens.RokBotSize
import dev.rokbot.design.tokens.RokBotType
import dev.rokbot.design.tokens.glassStroke
import dev.rokbot.design.tokens.glassSurface
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Locale
import java.util.UUID
import kotlin.math.abs

@Composable
fun ComposerFloatingOverlayHost(
    state: ComposerFloatingOverlayState,
    modifier: Modifier = Modifier
) {
    Box(modifier = modifier) {
        state.content?.invoke()
    }
}

@Composable
internal fun ComposerWrapHysteresisBox(
    lineHeightPx: Float,
    minHysteresisPx: Float,
    resetKey: Boolean,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit
) {
    val scope = rememberCoroutineScope()
    var restingHeightPx by remember { mutableIntStateOf(0) }
    var targetHeightPx by remember { mutableIntStateOf(0) }
    val animHeight = remember { Animatable(0f) }
    val heightUpdates = remember {
        kotlinx.coroutines.channels.Channel<Int>(kotlinx.coroutines.channels.Channel.CONFLATED)
    }

    LaunchedEffect(Unit) {
        var animJob: Job? = null
        for (measuredH in heightUpdates) {
            if (restingHeightPx == 0 || (resetKey && measuredH < restingHeightPx)) {
                restingHeightPx = measuredH
                targetHeightPx = measuredH
                animJob?.cancel()
                animHeight.snapTo(measuredH.toFloat())
            } else {
                val decision = evaluateComposerWrapHeight(
                    measuredHeightPx = measuredH,
                    currentHeightPx = targetHeightPx,
                    restingHeightPx = restingHeightPx,
                    lineHeightPx = lineHeightPx,
                    minHysteresisPx = minHysteresisPx
                )
                if (decision.targetHeightPx != targetHeightPx) {
                    targetHeightPx = decision.targetHeightPx
                    animJob?.cancel()
                    if (decision.snapImmediate) {
                        animHeight.snapTo(decision.targetHeightPx.toFloat())
                    } else {
                        animJob = launch {
                            animHeight.animateTo(decision.targetHeightPx.toFloat(), ComposerShrinkSpring)
                        }
                    }
                }
            }
        }
    }

    LaunchedEffect(resetKey) {
        if (resetKey && restingHeightPx > 0 && targetHeightPx != restingHeightPx) {
            heightUpdates.trySend(restingHeightPx)
        }
    }

    Layout(
        content = content,
        modifier = modifier
    ) { measurables, constraints ->
        val placeable = measurables.first().measure(constraints)
        val measuredH = placeable.height
        heightUpdates.trySend(measuredH)
        val curAnim = animHeight.value.toInt()
        val layoutH = when {
            restingHeightPx == 0 -> measuredH.coerceAtLeast(1)
            measuredH > targetHeightPx -> measuredH.coerceAtLeast(1)
            curAnim > 0 -> curAnim.coerceAtLeast(1)
            else -> measuredH.coerceAtLeast(1)
        }
        layout(placeable.width, layoutH) {
            placeable.placeRelative(0, (layoutH - measuredH).coerceAtLeast(0) / 2)
        }
    }
}

/**
 * Single-tree adaptive composer layout keeping `leading`, `field`, and `trailing` permanently
 * mounted so toggling between compact single-row mode and stacked two-row mode never unmounts
 * `BasicTextField`, drops keyboard focus, or interrupts IME composition.
 */
@Composable
internal fun ComposerAdaptiveInputLayout(
    stacked: Boolean,
    onCompactFieldWidthMeasured: (Int) -> Unit,
    modifier: Modifier = Modifier,
    leading: @Composable () -> Unit,
    field: @Composable () -> Unit,
    trailing: @Composable () -> Unit
) {
    val density = LocalDensity.current
    val minRowHeightPx = with(density) { 36.dp.roundToPx() }
    val leadingWithIconGapPx = with(density) { 10.dp.roundToPx() }
    val editLeadingGapPx = with(density) { 6.dp.roundToPx() }
    val trailingGapPx = with(density) { 8.dp.roundToPx() }
    val stackedFieldHorizontalInsetPx = with(density) { 8.dp.roundToPx() }
    val stackedFieldTopPaddingPx = with(density) { 4.dp.roundToPx() }
    val stackedRowGapPx = with(density) { 6.dp.roundToPx() }

    Layout(
        content = {
            Box { leading() }
            Box { field() }
            Box { trailing() }
        },
        modifier = modifier
    ) { measurables, constraints ->
        val maxW = constraints.maxWidth
        val loose = constraints.copy(minWidth = 0, minHeight = 0)
        val leadingPlaceable = measurables[0].measure(loose)
        val trailingPlaceable = measurables[2].measure(loose)
        val leadingGapPx = if (leadingPlaceable.width > 0) leadingWithIconGapPx else editLeadingGapPx
        val compactFieldMaxW = (maxW - leadingPlaceable.width - leadingGapPx - trailingGapPx - trailingPlaceable.width)
            .coerceAtLeast(1)
        onCompactFieldWidthMeasured(compactFieldMaxW)

        if (!stacked) {
            val fieldPlaceable = measurables[1].measure(
                loose.copy(minWidth = compactFieldMaxW, maxWidth = compactFieldMaxW)
            )
            val rowHeight = maxOf(
                minRowHeightPx,
                leadingPlaceable.height,
                fieldPlaceable.height,
                trailingPlaceable.height
            )
            layout(maxW, rowHeight) {
                leadingPlaceable.placeRelative(0, rowHeight - leadingPlaceable.height)
                fieldPlaceable.placeRelative(
                    leadingPlaceable.width + leadingGapPx,
                    rowHeight - fieldPlaceable.height
                )
                trailingPlaceable.placeRelative(
                    (maxW - trailingPlaceable.width).coerceAtLeast(0),
                    rowHeight - trailingPlaceable.height
                )
            }
        } else {
            val stackedFieldW = (maxW - stackedFieldHorizontalInsetPx * 2).coerceAtLeast(1)
            val fieldPlaceable = measurables[1].measure(
                loose.copy(minWidth = stackedFieldW, maxWidth = stackedFieldW)
            )
            val actionRowTop = stackedFieldTopPaddingPx + fieldPlaceable.height + stackedRowGapPx
            val actionRowHeight = maxOf(
                minRowHeightPx,
                leadingPlaceable.height,
                trailingPlaceable.height
            )
            val totalHeight = actionRowTop + actionRowHeight
            layout(maxW, totalHeight) {
                fieldPlaceable.placeRelative(stackedFieldHorizontalInsetPx, stackedFieldTopPaddingPx)
                leadingPlaceable.placeRelative(
                    0,
                    actionRowTop + (actionRowHeight - leadingPlaceable.height) / 2
                )
                trailingPlaceable.placeRelative(
                    (maxW - trailingPlaceable.width).coerceAtLeast(0),
                    actionRowTop + (actionRowHeight - trailingPlaceable.height) / 2
                )
            }
        }
    }
}

internal fun formatComposerPlaceholder(
    agentName: String,
    isGroupChat: Boolean,
    isZh: Boolean
): String {
    val base = if (isZh) "向 $agentName 提问" else "Ask $agentName"
    return if (isGroupChat) {
        if (isZh) "$base · @ 提及成员" else "$base · @ to mention"
    } else {
        base
    }
}

@Composable
fun ComposerBar(
    agent: AgentSummary,
    allAgents: List<AgentSummary>,
    gatewayUrl: String? = null,
    isRunning: Boolean,
    textValue: TextFieldValue,
    onTextChange: (TextFieldValue) -> Unit,
    quote: QuoteState?,
    onClearQuote: () -> Unit,
    onClickQuote: () -> Unit = {},
    editingState: EditingMessageState? = null,
    onCancelEdit: () -> Unit = {},
    onConfirmEdit: () -> Unit = {},
    failedSends: FailedSendsSummary? = null,
    onRetryAllFailed: () -> Unit = {},
    onDiscardAllFailed: () -> Unit = {},
    onJumpToFailed: (String) -> Unit = {},
    attachments: List<ComposerAttachmentItem>,
    onAddAttachment: (Uri) -> Unit,
    onRemoveAttachment: (String) -> Unit,
    onRetryAttachment: (String) -> Unit = {},
    onPreviewImage: (String) -> Unit = {},
    onPreviewAttachment: ((ComposerAttachmentItem) -> Unit)? = null,
    onMarkupAttachment: ((ComposerAttachmentItem) -> Unit)? = null,
    suggestions: SuggestionsResponse?,
    suggestionSettings: SuggestionSettings = SuggestionSettings(),
    recentSentTexts: Set<String> = emptySet(),
    isSuggestionsLoading: Boolean,
    suggestionsDismissed: Boolean,
    onDismissSuggestions: () -> Unit,
    onTapSuggestionSend: (String, Boolean, List<String>) -> Unit,
    onLongPressSuggestionInsert: (String) -> Unit = {},
    onTapLocalMatchFill: (String) -> Unit = {},
    inlineCompletion: String,
    onAcceptInlineCompletion: () -> Unit,
    onDismissInlineCompletion: () -> Unit = {},
    onComposerFocused: () -> Unit = {},
    onSend: () -> Unit,
    onDirectSendText: (String) -> Unit = {},
    onStopRun: () -> Unit,
    onOpenVoiceCall: () -> Unit,
    focusRequester: FocusRequester,
    repository: ChatRepository,
    imePaddingEnabled: Boolean = true,
    connectionState: StreamConnectionState = StreamConnectionState.CONNECTED,
    onReconnect: () -> Unit = {},
    isManualReconnecting: Boolean = false,
    reconnectError: String? = null,
    onOpenDiagnostics: (() -> Unit)? = null,
    floatingOverlayState: ComposerFloatingOverlayState? = null,
    hasHistory: Boolean = true,
    conversationTurnKey: String = ""
) {
    val colors = RokBotPalette
    val botTint = LocalBotTint.current
    val isZh = LocalIsChinese.current
    val context = LocalContext.current
    val density = LocalDensity.current
    val focusManager = LocalFocusManager.current
    val keyboardController = LocalSoftwareKeyboardController.current
    val scope = rememberCoroutineScope()
    val haptics = rememberRokBotHaptics()
    val primaryAccent = if (botTint.enabled) botTint.strong else colors.accent
    val primaryAccentInk = if (botTint.enabled) botTint.onSolid else colors.accentText
    val cursorColor = if (botTint.enabled) botTint.strong else colors.blueAccent

    val isImeVisible = WindowInsets.ime.getBottom(density) > 0
    var showAttachSheet by remember { mutableStateOf(false) }
    var showExpandedEditor by remember { mutableStateOf(false) }
    var isComposerFocused by remember(agent.id) { mutableStateOf(false) }
    var suppressSuggestionsUntilRefocus by remember(agent.id) { mutableStateOf(false) }
    var dismissedMatchDraft by remember(agent.id) { mutableStateOf<String?>(null) }
    var wasImeVisible by remember(agent.id) { mutableStateOf(isImeVisible) }
    var lastFocusDispatchMs by remember(agent.id) { mutableLongStateOf(0L) }
    var prevRunning by remember(agent.id) { mutableStateOf(isRunning) }
    var dismissedTriggerToken by remember(agent.id) { mutableStateOf<String?>(null) }
    var showMicPermissionDeniedBanner by remember { mutableStateOf(false) }
    var agentSkills by remember(agent.id) { mutableStateOf<List<SkillItem>>(emptyList()) }

    val latestOnComposerFocused by rememberUpdatedState(onComposerFocused)
    fun dispatchComposerFocused(clearSuppression: Boolean) {
        if (clearSuppression) {
            suppressSuggestionsUntilRefocus = false
        }
        val nowMs = SystemClock.uptimeMillis()
        if (nowMs - lastFocusDispatchMs < 120L) return
        lastFocusDispatchMs = nowMs
        latestOnComposerFocused()
    }

    LaunchedEffect(isImeVisible) {
        if (wasImeVisible && !isImeVisible) {
            suppressSuggestionsUntilRefocus = false
            if (isComposerFocused) {
                runCatching { focusManager.clearFocus(force = true) }
            }
        } else if (!wasImeVisible && isImeVisible && isComposerFocused) {
            dispatchComposerFocused(clearSuppression = true)
        }
        wasImeVisible = isImeVisible
    }

    LaunchedEffect(agent.id, conversationTurnKey) {
        suppressSuggestionsUntilRefocus = false
    }

    LaunchedEffect(isRunning) {
        if (prevRunning && !isRunning) {
            suppressSuggestionsUntilRefocus = false
        }
        prevRunning = isRunning
    }

    LaunchedEffect(textValue.text) {
        if (dismissedMatchDraft != null && textValue.text != dismissedMatchDraft) {
            dismissedMatchDraft = null
        }
    }

    LaunchedEffect(agent.id) {
        agentSkills = runCatching { repository.api.listAgentSkills(agent.id) }.getOrDefault(emptyList())
    }

    // Inline dictation state (tap Mic to start/stop; recognized text streams directly into the composer)
    var isDictating by remember { mutableStateOf(false) }
    var isTranscribing by remember { mutableStateOf(false) }
    var dictationAborted by remember { mutableStateOf(false) }
    var dictationJob by remember { mutableStateOf<Job?>(null) }
    var pendingStartDictationAfterPerm by remember { mutableStateOf(false) }

    val latestTextValue by rememberUpdatedState(textValue)
    val latestOnTextChange by rememberUpdatedState(onTextChange)
    val latestOnAddAttachment by rememberUpdatedState(onAddAttachment)

    val photoPicker = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia()) { uris ->
        uris.forEach(onAddAttachment)
    }
    val filePicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        uris.forEach(onAddAttachment)
    }
    var cameraUri by remember { mutableStateOf<Uri?>(null) }
    val cameraLauncher = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { success ->
        val uri = cameraUri
        cameraUri = null
        if (uri != null) {
            if (success) {
                onAddAttachment(uri)
            } else {
                // Clean up unused MediaStore URI when user cancels camera capture
                runCatching { context.contentResolver.delete(uri, null, null) }
            }
        }
    }

    val micPermLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted && pendingStartDictationAfterPerm) {
            pendingStartDictationAfterPerm = false
            showMicPermissionDeniedBanner = false
            dictationAborted = false
            isDictating = true
        } else {
            pendingStartDictationAfterPerm = false
            if (!granted) {
                haptics.reject()
                showMicPermissionDeniedBanner = true
            }
        }
    }

    fun startDictation() {
        val ok = ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        if (!ok) {
            pendingStartDictationAfterPerm = true
            micPermLauncher.launch(Manifest.permission.RECORD_AUDIO)
            return
        }
        showMicPermissionDeniedBanner = false
        dictationAborted = false
        isDictating = true
    }

    fun stopDictation() {
        dictationAborted = false
        isDictating = false
    }

    fun abortDictationKeepDraft() {
        dictationAborted = true
        isDictating = false
        isTranscribing = false
        dictationJob?.cancel()
        dictationJob = null
    }

    DisposableEffect(agent.id) {
        onDispose {
            dictationAborted = true
            isDictating = false
            isTranscribing = false
            dictationJob?.cancel()
            dictationJob = null
        }
    }

    LaunchedEffect(isDictating) {
        if (isDictating) {
            dictationJob?.cancel()
            dictationJob = scope.launch(Dispatchers.IO) {
                val lang = if (isZh) "zh" else null
                var partialJob: kotlinx.coroutines.Job? = null
                val lastPartialBytes = java.util.concurrent.atomic.AtomicInteger(0)
                val lastPartialText = java.util.concurrent.atomic.AtomicReference("")
                var mergeState = InlineDictationMergeState(effectiveBase = latestTextValue.text)

                suspend fun applyTranscriptOnMain(transcript: String, isFinal: Boolean): Boolean =
                    withContext(Dispatchers.Main) {
                        if (dictationAborted) return@withContext false
                        if (!isFinal && !isDictating) return@withContext false
                        val current = latestTextValue.text
                        val result = applyInlineDictationTranscript(current, mergeState, transcript)
                        mergeState = result.nextState
                        if (result.changed) {
                            latestOnTextChange(
                                TextFieldValue(result.updatedText, TextRange(result.updatedText.length))
                            )
                        }
                        result.nextState.lastAppliedText != null
                    }

                val pcmBytes = try {
                    recordDictationPcm16(
                        sampleRate = 16_000,
                        keepRecording = { isDictating && !dictationAborted },
                        onLevel = {},
                        onSnapshot = { snap ->
                            if (partialJob?.isActive != true && isDictating && !dictationAborted) {
                                partialJob = scope.launch(Dispatchers.IO) {
                                    runCatching {
                                        repository.api.transcribeAudio(wrapWavHeader(snap, 16_000), "audio/wav", lang)
                                    }.onSuccess { res ->
                                        val t = res.text.trim()
                                        if (t.isNotBlank() && isDictating && !dictationAborted) {
                                            lastPartialBytes.set(snap.size)
                                            lastPartialText.set(t)
                                            applyTranscriptOnMain(t, isFinal = false)
                                        }
                                    }
                                }
                            }
                        },
                        onSizeLimitReached = {
                            scope.launch(Dispatchers.Main) {
                                isDictating = false
                                Toast.makeText(
                                    context,
                                    if (isZh) "录音太长，请分段输入。" else "Recording too long. Dictate in shorter parts.",
                                    Toast.LENGTH_SHORT
                                ).show()
                            }
                        }
                    )
                } catch (e: CancellationException) {
                    partialJob?.cancel()
                    throw e
                } catch (e: Throwable) {
                    partialJob?.cancel()
                    withContext(Dispatchers.Main) {
                        isDictating = false
                        haptics.reject()
                        Toast.makeText(
                            context,
                            e.message ?: if (isZh) "麦克风录音失败" else "Microphone recording failed",
                            Toast.LENGTH_SHORT
                        ).show()
                    }
                    return@launch
                }

                partialJob?.cancel()
                if (dictationAborted) {
                    return@launch
                }
                if (pcmBytes.size < 1600) {
                    withContext(Dispatchers.Main) {
                        if (mergeState.lastAppliedText == null) {
                            haptics.reject()
                            Toast.makeText(
                                context,
                                if (isZh) "未检测到语音输入" else "No speech captured",
                                Toast.LENGTH_SHORT
                            ).show()
                        }
                    }
                    return@launch
                }

                val cachedPartialText = lastPartialText.get()
                if (pcmBytes.size == lastPartialBytes.get() && cachedPartialText.isNotBlank()) {
                    applyTranscriptOnMain(cachedPartialText, isFinal = true)
                    withContext(Dispatchers.Main) { haptics.confirm() }
                    return@launch
                }

                withContext(Dispatchers.Main) { isTranscribing = true }
                val wav = wrapWavHeader(pcmBytes, 16_000)
                runCatching { repository.api.transcribeAudio(wav, "audio/wav", lang) }
                    .onSuccess { res ->
                        val transcribed = res.text.trim()
                        if (transcribed.isNotBlank()) {
                            applyTranscriptOnMain(transcribed, isFinal = true)
                        }
                        withContext(Dispatchers.Main) {
                            isTranscribing = false
                            if (dictationAborted) return@withContext
                            if (transcribed.isBlank() && mergeState.lastAppliedText == null) {
                                haptics.reject()
                                Toast.makeText(
                                    context,
                                    if (isZh) "未能识别语音内容" else "Could not transcribe audio",
                                    Toast.LENGTH_SHORT
                                ).show()
                            } else if (transcribed.isNotBlank()) {
                                haptics.confirm()
                            }
                        }
                    }
                    .onFailure { err ->
                        if (err is CancellationException) return@onFailure
                        withContext(Dispatchers.Main) {
                            isTranscribing = false
                            if (dictationAborted) return@withContext
                            if (mergeState.lastAppliedText == null) {
                                haptics.reject()
                                Toast.makeText(
                                    context,
                                    err.message ?: if (isZh) "语音转写失败" else "Transcription failed",
                                    Toast.LENGTH_SHORT
                                ).show()
                            }
                        }
                    }
            }
        }
    }

    // Caret-aware @ or / mention trigger scanning from selection.end
    val triggerMatch = remember(textValue.text, textValue.selection.end) {
        detectComposerTrigger(textValue.text, textValue.selection.end)
    }
    val rawTriggerToken = remember(triggerMatch) {
        triggerMatch?.let { "${it.prefix}${it.query}" }.orEmpty()
    }
    LaunchedEffect(rawTriggerToken) {
        if (dismissedTriggerToken != null && rawTriggerToken != dismissedTriggerToken) {
            dismissedTriggerToken = null
        }
    }
    val activeTrigger = remember(triggerMatch, rawTriggerToken, dismissedTriggerToken) {
        if (triggerMatch == null || rawTriggerToken == dismissedTriggerToken) {
            null
        } else {
            triggerMatch.prefix.toString() to triggerMatch.query
        }
    }

    BackHandler(enabled = showAttachSheet) {
        showAttachSheet = false
    }
    BackHandler(enabled = !showAttachSheet && activeTrigger != null) {
        dismissedTriggerToken = rawTriggerToken
    }

    val groupMemberIds = remember(agent.isGroup, agent.memberIds) {
        if (agent.isGroup) agent.memberIds.toSet() else emptySet()
    }
    val groupMembers = remember(agent.isGroup, agent.memberIds, allAgents) {
        if (!agent.isGroup) emptyList()
        else agent.memberIds.mapNotNull { id -> allAgents.find { it.id == id && !it.isGroup } }
    }
    // Strictly scope @ candidates in group chats to roomMembers (never leak non-members)
    val orderedMentionAgents = remember(agent.isGroup, groupMembers, allAgents) {
        val nonGroup = allAgents.filter { !it.isGroup }
        if (agent.isGroup) groupMembers else nonGroup
    }
    val validMentionNames = remember(orderedMentionAgents, agent.isGroup) {
        buildSet {
            orderedMentionAgents.forEach { bot ->
                if (bot.name.isNotBlank()) add(bot.name.trim())
                if (bot.id.isNotBlank()) add(bot.id.trim())
            }
            if (agent.isGroup && orderedMentionAgents.size >= 2) {
                add("everyone")
            }
        }
    }
    val sortedMentionNames = remember(validMentionNames) {
        validMentionNames.sortedByDescending { it.length }
    }

    // Build focus-gated suggestions (empty-draft Quick Phrases + AI/Frequent OR typing Local-Match chips)
    val effectiveQuickPhrases = remember(suggestions, suggestionSettings) {
        val fromResp = suggestions?.quickPhrases?.mapNotNull { it.text.trim().takeIf { t -> t.isNotEmpty() } }.orEmpty()
        val fromSettings = suggestionSettings.quickPhrases.mapNotNull { it.text.trim().takeIf { t -> t.isNotEmpty() } }
        (fromResp.ifEmpty { fromSettings }).distinct()
    }

    val emptyModeChips = remember(suggestions, suggestionSettings, effectiveQuickPhrases, isRunning, recentSentTexts) {
        if (!suggestionSettings.enabled || suggestions?.enabled == false) return@remember emptyList()
        val out = mutableListOf<SuggestionChipItem>()
        val seen = LinkedHashSet<String>()
        // 1. Quick phrases always shown first (even while Bot is busy!)
        effectiveQuickPhrases.forEach { p ->
            if (seen.add(p)) out.add(SuggestionChipItem(p, SuggestionChipKind.PHRASE))
        }
        // 2. AI smart replies (hidden while busy, filtered for assistant-offer voice & recentSent)
        if (!isRunning && suggestionSettings.aiEnabled && suggestions != null) {
            val aiRaw = buildList {
                addAll(suggestions.aiSuggestions)
                if (isEmpty()) {
                    suggestions.items.filter { it.type != "phrase" && it.type != "quick_phrase" }.forEach { add(it.text) }
                    addAll(suggestions.suggestions)
                }
            }
            var aiAdded = 0
            for (raw in aiRaw) {
                val clean = raw.trim()
                if (clean.isEmpty() || clean in recentSentTexts || isAssistantOfferPhrase(clean)) continue
                if (seen.add(clean)) {
                    out.add(SuggestionChipItem(clean, SuggestionChipKind.AI))
                    aiAdded++
                    if (aiAdded >= 3) break
                }
            }
            // 3. Frequent user habits filling up to 3 non-phrase slots
            if (aiAdded < 3) {
                for (raw in suggestions.frequentSuggestions) {
                    val clean = raw.trim()
                    if (clean.isEmpty() || clean in recentSentTexts) continue
                    if (seen.add(clean)) {
                        out.add(SuggestionChipItem(clean, SuggestionChipKind.FREQUENT))
                        aiAdded++
                        if (aiAdded >= 3) break
                    }
                }
            }
        }
        out
    }

    val localMatchChips = remember(textValue.text, suggestionSettings, effectiveQuickPhrases, suggestions, inlineCompletion) {
        if (!suggestionSettings.enabled || !suggestionSettings.localCompletionEnabled) return@remember emptyList()
        if (textValue.text.isBlank() || inlineCompletion.isNotBlank()) return@remember emptyList()
        buildLocalMatchCandidates(
            draft = textValue.text,
            quickPhrases = effectiveQuickPhrases,
            completionCandidates = suggestions?.completionCandidates.orEmpty(),
            maxCount = 3
        ).map { SuggestionChipItem(it, SuggestionChipKind.LOCAL_MATCH) }
    }

    val (showEmptySuggestionsStrip, showAiLoadingShimmer) = evaluateEmptySuggestionsStripVisibility(
        isComposerFocused = isComposerFocused,
        suppressUntilRefocus = suppressSuggestionsUntilRefocus,
        isEditing = editingState != null,
        draftText = textValue.text,
        suggestionsDismissed = suggestionsDismissed,
        settingsEnabled = suggestionSettings.enabled,
        responseEnabled = suggestions?.enabled,
        isRunning = isRunning,
        aiEnabled = suggestionSettings.aiEnabled,
        hasHistory = hasHistory,
        isSuggestionsLoading = isSuggestionsLoading,
        hasEmptyModeChips = emptyModeChips.isNotEmpty()
    )

    val showLocalMatchStrip = isComposerFocused &&
        editingState == null &&
        activeTrigger == null &&
        textValue.text != dismissedMatchDraft &&
        localMatchChips.isNotEmpty()

    val bottomInsets = if (imePaddingEnabled) {
        WindowInsets.navigationBars.union(WindowInsets.ime)
    } else {
        WindowInsets.navigationBars
    }

    val showAcceptChip = inlineCompletion.isNotBlank() && editingState == null && !isDictating
    val hasFloatingOverlay = activeTrigger != null || showAcceptChip ||
        showEmptySuggestionsStrip || showLocalMatchStrip

    val overlayComposable: @Composable () -> Unit = {
        val reducedMotion = LocalReducedMotion.current
        val enterSlideOffsetPx = with(density) { 8.dp.roundToPx() }
        val exitSlideOffsetPx = with(density) { 6.dp.roundToPx() }
        val overlayVisible = floatingOverlayState?.hasVisibleOverlay ?: hasFloatingOverlay
        val enterAnim = if (reducedMotion) {
            fadeIn(tween(120))
        } else {
            fadeIn(tween(180)) +
                androidx.compose.animation.slideInVertically(
                    tween(200, easing = CubicBezierEasing(0.22f, 1f, 0.36f, 1f))
                ) { enterSlideOffsetPx } +
                scaleIn(
                    initialScale = 0.96f,
                    transformOrigin = TransformOrigin(0.5f, 1f),
                    animationSpec = tween(190, easing = CubicBezierEasing(0.22f, 1f, 0.36f, 1f))
                )
        }
        val exitAnim = if (reducedMotion) {
            fadeOut(tween(100))
        } else {
            fadeOut(tween(140)) +
                androidx.compose.animation.slideOutVertically(
                    tween(150, easing = CubicBezierEasing(0.4f, 0f, 1f, 1f))
                ) { exitSlideOffsetPx } +
                scaleOut(
                    targetScale = 0.96f,
                    transformOrigin = TransformOrigin(0.5f, 1f),
                    animationSpec = tween(140)
                )
        }
        AnimatedVisibility(
            visible = overlayVisible,
            enter = enterAnim,
            exit = exitAnim
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .zIndex(4f),
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                if (activeTrigger != null && triggerMatch != null) {
                    if (activeTrigger.first == ":") {
                        EmojiAutocompletePopupCard(
                            query = activeTrigger.second,
                            onPickEmoji = { entry ->
                                val start = triggerMatch.tokenStart.coerceIn(0, textValue.text.length)
                                val end = triggerMatch.tokenEnd.coerceIn(start, textValue.text.length)
                                val before = textValue.text.substring(0, start)
                                val after = textValue.text.substring(end)
                                val updated = "$before${entry.emoji}$after"
                                val newCaret = (before.length + entry.emoji.length).coerceAtMost(updated.length)
                                onTextChange(TextFieldValue(updated, TextRange(newCaret)))
                            }
                        )
                    } else {
                        MentionSuggestionMenu(
                            prefix = activeTrigger.first,
                            query = activeTrigger.second,
                            isGroupChat = agent.isGroup,
                            agents = orderedMentionAgents,
                            allAgents = allAgents,
                            gatewayUrl = gatewayUrl,
                            groupMemberIds = groupMemberIds,
                            skills = agentSkills,
                            onPick = { replacement ->
                                val start = triggerMatch.tokenStart.coerceIn(0, textValue.text.length)
                                val end = triggerMatch.tokenEnd.coerceIn(start, textValue.text.length)
                                val before = textValue.text.substring(0, start)
                                val after = textValue.text.substring(end)
                                if (replacement == "/call" && !agent.isGroup) {
                                    val updated = (before + after).trimEnd()
                                    onTextChange(TextFieldValue(updated, TextRange(before.length.coerceAtMost(updated.length))))
                                    onOpenVoiceCall()
                                } else {
                                    val suffix = if (after.startsWith(" ") || after.startsWith("\n")) "" else " "
                                    val updated = "$before$replacement$suffix$after"
                                    val newCaret = (before.length + replacement.length + suffix.length).coerceAtMost(updated.length)
                                    onTextChange(TextFieldValue(updated, TextRange(newCaret)))
                                }
                            }
                        )
                    }
                }

                if (showAcceptChip) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(34.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        val acceptInteraction = remember { MutableInteractionSource() }
                        Surface(
                            onClick = {
                                if (overlayVisible) {
                                    haptics.tick()
                                    onAcceptInlineCompletion()
                                }
                            },
                            enabled = overlayVisible,
                            interactionSource = acceptInteraction,
                            shape = RoundedCornerShape(RokBotRadius.pill),
                            color = colors.glassSurface,
                            border = BorderStroke(1.dp, colors.glassStroke),
                            shadowElevation = 0.dp,
                            tonalElevation = 0.dp,
                            modifier = Modifier
                                .height(28.dp)
                                .weight(1f, fill = false)
                                .widthIn(max = 264.dp)
                                .padding(end = 6.dp)
                                .rokBotSoftShadow(shapeRadiusDp = 14.dp, blurRadius = 8.dp, alpha = 0.08f)
                                .rokBotPressScale(enabled = overlayVisible, pressedScale = 0.95f, interactionSource = acceptInteraction)
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 11.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(
                                    text = tr("⇥ 补全", "⇥ Accept"),
                                    color = colors.textPrimary.copy(alpha = 0.88f),
                                    fontSize = 11.5.sp,
                                    fontWeight = FontWeight.SemiBold
                                )
                                Spacer(Modifier.width(6.dp))
                                Text(
                                    text = inlineCompletion.trim(),
                                    color = colors.textSecondary,
                                    fontSize = 12.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }
                        FloatingDismissPillButton(
                            contentDescription = tr("忽略补全", "Dismiss completion"),
                            enabled = overlayVisible,
                            onClick = {
                                haptics.tick()
                                onDismissInlineCompletion()
                            }
                        )
                    }
                }

                if (showEmptySuggestionsStrip || showLocalMatchStrip) {
                    val activeChips = if (showLocalMatchStrip) localMatchChips else emptyModeChips
                    val allShownTexts = remember(activeChips) { activeChips.map { it.text } }
                    SuggestionsBarRow(
                        chips = activeChips,
                        isLocalMatchMode = showLocalMatchStrip,
                        isLoading = showEmptySuggestionsStrip && showAiLoadingShimmer,
                        interactive = overlayVisible,
                        onTap = { chip ->
                            haptics.tick()
                            if (chip.kind == SuggestionChipKind.LOCAL_MATCH) {
                                onTapLocalMatchFill(chip.text)
                            } else {
                                suppressSuggestionsUntilRefocus = true
                                onTapSuggestionSend(chip.text, chip.kind == SuggestionChipKind.PHRASE, allShownTexts)
                            }
                        },
                        onLongPress = { chip ->
                            haptics.lightClick()
                            suppressSuggestionsUntilRefocus = true
                            onLongPressSuggestionInsert(chip.text)
                        },
                        onDismiss = {
                            haptics.tick()
                            if (showLocalMatchStrip) {
                                dismissedMatchDraft = textValue.text
                            } else {
                                suppressSuggestionsUntilRefocus = true
                                onDismissSuggestions()
                            }
                        }
                    )
                }
            }
        }
    }

    if (floatingOverlayState != null) {
        SideEffect {
            if (hasFloatingOverlay) {
                floatingOverlayState.content = overlayComposable
                if (!floatingOverlayState.hasVisibleOverlay) {
                    floatingOverlayState.hasVisibleOverlay = true
                }
            } else if (floatingOverlayState.hasVisibleOverlay) {
                floatingOverlayState.hasVisibleOverlay = false
            }
        }
        LaunchedEffect(floatingOverlayState, hasFloatingOverlay) {
            if (!hasFloatingOverlay && floatingOverlayState.content != null) {
                delay(maxOf(RokBotMotion.suggestionBarFadeMs.toLong(), 160L) + 50L)
                floatingOverlayState.content = null
            }
        }
        DisposableEffect(floatingOverlayState) {
            onDispose {
                floatingOverlayState.content = null
                floatingOverlayState.hasVisibleOverlay = false
            }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .windowInsetsPadding(bottomInsets)
            .padding(horizontal = 12.dp, vertical = 8.dp)
    ) {
        if (floatingOverlayState == null && (hasFloatingOverlay || (suggestionSettings.enabled && emptyModeChips.isNotEmpty() && !suggestionsDismissed))) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .defaultMinSize(minHeight = 36.dp)
                    .padding(bottom = 2.dp)
                    .zIndex(4f),
                contentAlignment = Alignment.BottomStart
            ) {
                if (hasFloatingOverlay) {
                    overlayComposable()
                }
            }
        }

        // Offline / Reconnecting Retry banner above composer
        val showOfflineBanner = connectionState == StreamConnectionState.DISCONNECTED ||
            connectionState == StreamConnectionState.RECONNECTING ||
            isManualReconnecting ||
            !reconnectError.isNullOrBlank()
        AnimatedVisibility(visible = showOfflineBanner) {
            OfflineReconnectBanner(
                isReconnecting = connectionState == StreamConnectionState.RECONNECTING || isManualReconnecting,
                isManualReconnecting = isManualReconnecting,
                errorMessage = reconnectError,
                onRetry = {
                    haptics.tick()
                    onReconnect()
                },
                onOpenDiagnostics = onOpenDiagnostics?.let { openDiag ->
                    {
                        haptics.tick()
                        openDiag()
                    }
                }
            )
        }

        // Mic-denied Open Settings banner
        AnimatedVisibility(visible = showMicPermissionDeniedBanner) {
            MicPermissionDeniedBanner(
                onOpenSettings = {
                    showMicPermissionDeniedBanner = false
                    runCatching {
                        val intent = Intent(
                            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            Uri.fromParts("package", context.packageName, null)
                        ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        context.startActivity(intent)
                    }
                },
                onDismiss = { showMicPermissionDeniedBanner = false }
            )
        }

        // Sticky Failed-Sends Banner above composer
        AnimatedVisibility(visible = failedSends != null && failedSends.count > 0) {
            failedSends?.let { fs ->
                FailedSendsBanner(
                    summary = fs,
                    onJump = { onJumpToFailed(fs.firstEntryId) },
                    onRetryAll = {
                        haptics.tick()
                        onRetryAllFailed()
                    },
                    onDiscardAll = {
                        haptics.tick()
                        onDiscardAllFailed()
                    }
                )
            }
        }

        // Edit Mode banner
        AnimatedVisibility(visible = editingState != null) {
            editingState?.let { ed ->
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = colors.bgSurface2,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(bottom = 6.dp)
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Box(
                            modifier = Modifier
                                .width(3.dp)
                                .height(26.dp)
                                .background(cursorColor, RoundedCornerShape(2.dp))
                        )
                        Spacer(Modifier.width(8.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = tr("正在编辑消息", "Editing message"),
                                color = cursorColor,
                                fontSize = 11.5.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                            Text(
                                text = ed.originalText.lineSequence().firstOrNull().orEmpty(),
                                color = colors.textSecondary,
                                fontSize = 12.5.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                        IconButton(onClick = onCancelEdit, modifier = Modifier.size(24.dp)) {
                            Icon(Icons.Rounded.Close, contentDescription = tr("取消编辑", "Cancel edit"), tint = colors.textMuted, modifier = Modifier.size(16.dp))
                        }
                    }
                }
            }
        }

        // Composer surface stays permanently visible and interactive (including during inline dictation)
        val hasContent = textValue.text.isNotBlank() || attachments.isNotEmpty()
        val canSend = if (editingState != null) {
            textValue.text.isNotBlank()
        } else {
            hasContent && attachments.all { it.error == null }
        }
        val trailingControls = resolveComposerTrailingControls(
            isEditing = editingState != null,
            hasContent = hasContent,
            isRunning = isRunning
        )
        val textLayoutResultRef = remember { arrayOfNulls<TextLayoutResult>(1) }
        var showExpandEditorButton by remember { mutableStateOf(false) }
        var fieldContainerWidthPx by remember { mutableIntStateOf(0) }
        var isStackedLayout by remember(agent.id) { mutableStateOf(false) }
        var compactFieldWidthPx by remember { mutableIntStateOf(0) }
        val unstackMarginPx = with(density) { 16.dp.toPx() }
        val lineHeightPx = with(density) { 24.sp.toPx() }
        val wrapHysteresisPx = with(density) { 12.dp.toPx() }
        val minGhostSpacePx = with(density) { 20.dp.toPx() }

        LaunchedEffect(textValue.text, compactFieldWidthPx) {
            if (textValue.text.isEmpty()) {
                if (isStackedLayout) isStackedLayout = false
            } else if (textValue.text.contains('\n')) {
                if (!isStackedLayout) isStackedLayout = true
            } else if (isStackedLayout) {
                val layout = textLayoutResultRef[0]
                if (layout != null && layout.layoutInput.text.text == textValue.text) {
                    val firstLineW = if (layout.lineCount > 0) layout.getLineRight(0) else 0f
                    val nextStacked = resolveComposerStackedMode(
                        currentlyStacked = isStackedLayout,
                        text = textValue.text,
                        lineCount = layout.lineCount,
                        firstLineWidthPx = firstLineW,
                        compactFieldWidthPx = compactFieldWidthPx,
                        unstackMarginPx = unstackMarginPx
                    )
                    if (isStackedLayout != nextStacked) {
                        isStackedLayout = nextStacked
                    }
                }
            }
        }
        val effectiveCaretEndForSyntax = if (textValue.text.indexOf('@') >= 0 && textValue.selection.collapsed) {
            textValue.selection.end
        } else {
            -1
        }
        val syntaxVisualTransformation = remember(sortedMentionNames, effectiveCaretEndForSyntax, colors.blueAccent) {
            ComposerSyntaxVisualTransformation(
                sortedMentionNames = sortedMentionNames,
                caretEnd = effectiveCaretEndForSyntax,
                mentionColor = colors.blueAccent,
                skillColor = Color(0xFFFF9800)
            )
        }
        val receiveContentListener = remember {
            ReceiveContentListener { transferableContent ->
                if (!transferableContent.hasMediaType(MediaType.Image)) {
                    return@ReceiveContentListener transferableContent
                }
                val clipData = transferableContent.clipEntry.clipData
                var consumedAny = false
                for (idx in 0 until clipData.itemCount) {
                    val itemUri = clipData.getItemAt(idx)?.uri ?: continue
                    val mime = runCatching { context.contentResolver.getType(itemUri) }.getOrNull()
                    if (mime == null || mime.startsWith("image/", ignoreCase = true)) {
                        latestOnAddAttachment(itemUri)
                        consumedAny = true
                    }
                }
                if (consumedAny) {
                    transferableContent.consume { item -> item.uri != null }
                } else {
                    transferableContent
                }
            }
        }
        val composerBorderColor by animateColorAsState(
            targetValue = if (isDictating) colors.danger.copy(alpha = 0.55f) else colors.glassStroke,
            label = "composer_border_color"
        )

        Box(modifier = Modifier.fillMaxWidth()) {
            Surface(
                shape = RoundedCornerShape(23.dp),
                color = colors.glassSurface,
                border = BorderStroke(1.dp, composerBorderColor),
                shadowElevation = 0.dp,
                tonalElevation = 0.dp,
                modifier = Modifier
                    .fillMaxWidth()
                    .rokBotSoftShadow(shapeRadiusDp = 23.dp)
            ) {
                Column(modifier = Modifier.fillMaxWidth()) {
                    AnimatedVisibility(
                        visible = quote != null && editingState == null,
                        enter = expandVertically(
                            animationSpec = tween(240, easing = CubicBezierEasing(0.33f, 1f, 0.68f, 1f))
                        ) + fadeIn(tween(180)),
                        exit = shrinkVertically(
                            animationSpec = tween(200, easing = CubicBezierEasing(0.33f, 1f, 0.68f, 1f))
                        ) + fadeOut(tween(140))
                    ) {
                        quote?.let { q ->
                            ComposerInlineQuotePill(
                                quote = q,
                                onClick = {
                                    haptics.tick()
                                    onClickQuote()
                                },
                                onDismiss = {
                                    haptics.tick()
                                    onClearQuote()
                                }
                            )
                        }
                    }

                    // Staged attachment tray placed directly inside the glass composer box
                    AnimatedVisibility(
                        visible = attachments.isNotEmpty() && editingState == null,
                        enter = expandVertically(
                            animationSpec = tween(220, easing = CubicBezierEasing(0.33f, 1f, 0.68f, 1f))
                        ) + fadeIn(tween(160)),
                        exit = shrinkVertically(
                            animationSpec = tween(180, easing = CubicBezierEasing(0.33f, 1f, 0.68f, 1f))
                        ) + fadeOut(tween(120))
                    ) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .holdBackSwipeWhileDragging()
                                .horizontalScroll(rememberScrollState())
                                .padding(
                                    start = 10.dp,
                                    end = 10.dp,
                                    top = if (quote != null) 4.dp else 10.dp,
                                    bottom = 4.dp
                                ),
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            attachments.forEach { att ->
                                val isImage = att.mimeType?.startsWith("image/", ignoreCase = true) == true ||
                                    Regex("\\.(png|jpe?g|webp|gif|heic|bmp)$", RegexOption.IGNORE_CASE).containsMatchIn(att.name)
                                StagedAttachmentCard(
                                    att = att,
                                    onRemove = { onRemoveAttachment(att.id) },
                                    onRetry = { onRetryAttachment(att.id) },
                                    onMarkup = if (isImage && !att.isVideo && att.localUri.isNotBlank() && onMarkupAttachment != null) {
                                        { onMarkupAttachment(att) }
                                    } else null,
                                    onPreview = {
                                        if (onPreviewAttachment != null) {
                                            onPreviewAttachment(att)
                                        } else {
                                            if (isImage && att.localUri.isNotBlank()) {
                                                onPreviewImage(att.localUri)
                                            }
                                        }
                                    }
                                )
                            }
                        }
                    }

                    ComposerWrapHysteresisBox(
                        lineHeightPx = lineHeightPx,
                        minHysteresisPx = wrapHysteresisPx,
                        resetKey = textValue.text.isEmpty(),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        ComposerAdaptiveInputLayout(
                            stacked = isStackedLayout,
                            onCompactFieldWidthMeasured = { w ->
                                if (compactFieldWidthPx != w) compactFieldWidthPx = w
                            },
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 8.dp, vertical = 5.dp),
                            leading = {
                                // Leading + attach button locked in 36.dp container
                                if (editingState == null) {
                                    Box(modifier = Modifier.size(36.dp)) {
                                        val attachInteraction = remember { MutableInteractionSource() }
                                        Surface(
                                            onClick = {
                                                haptics.tick()
                                                showAttachSheet = !showAttachSheet
                                            },
                                            interactionSource = attachInteraction,
                                            shape = CircleShape,
                                            color = colors.bgSurface2,
                                            modifier = Modifier
                                                .size(36.dp)
                                                .rokBotPressScale(pressedScale = 0.92f, interactionSource = attachInteraction)
                                        ) {
                                            Box(contentAlignment = Alignment.Center) {
                                                Icon(
                                                    imageVector = Icons.Rounded.Add,
                                                    contentDescription = tr("添加附件", "Attach"),
                                                    tint = colors.textPrimary,
                                                    modifier = Modifier.size(20.dp)
                                                )
                                            }
                                        }

                                        if (showAttachSheet) {
                                            val attachPopTransition = remember {
                                                MutableTransitionState(false).apply { targetState = true }
                                            }
                                            val popupOffsetY = -with(density) { 54.dp.roundToPx() }
                                            Popup(
                                                alignment = Alignment.BottomStart,
                                                offset = IntOffset(0, popupOffsetY),
                                                onDismissRequest = { showAttachSheet = false },
                                                properties = PopupProperties(focusable = true)
                                            ) {
                                                androidx.compose.animation.AnimatedVisibility(
                                                    visibleState = attachPopTransition,
                                                    enter = fadeIn(tween(150)) + scaleIn(
                                                        initialScale = 0.88f,
                                                        transformOrigin = TransformOrigin(0.14f, 1f),
                                                        animationSpec = tween(170, easing = CubicBezierEasing(0.22f, 1f, 0.36f, 1f))
                                                    ),
                                                    exit = fadeOut(tween(110)) + scaleOut(
                                                        targetScale = 0.90f,
                                                        transformOrigin = TransformOrigin(0.14f, 1f),
                                                        animationSpec = tween(110)
                                                    )
                                                ) {
                                                    AttachPopoverCard(
                                                        onPickRecentPhoto = { uri ->
                                                            showAttachSheet = false
                                                            onAddAttachment(uri)
                                                        },
                                                        onPickPhotos = {
                                                            showAttachSheet = false
                                                            photoPicker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo))
                                                        },
                                                        onTakePhoto = {
                                                            showAttachSheet = false
                                                            val values = ContentValues().apply {
                                                                put(MediaStore.Images.Media.DISPLAY_NAME, "rokbot_${System.currentTimeMillis()}.jpg")
                                                                put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg")
                                                            }
                                                            val photoUri = context.contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
                                                            if (photoUri != null) {
                                                                cameraUri = photoUri
                                                                runCatching { cameraLauncher.launch(photoUri) }
                                                            }
                                                        },
                                                        onChooseFile = {
                                                            showAttachSheet = false
                                                            filePicker.launch(arrayOf("*/*"))
                                                        }
                                                    )
                                                }
                                            }
                                        }
                                    }
                                }
                            },
                            field = {
                                // Text field with caret-measured single-line ghost completion overlay (NEVER wraps BasicTextField)
                                val textBoxInteraction = remember { MutableInteractionSource() }
                                @Suppress("DEPRECATION")
                                val inputTextStyle = remember(colors.textPrimary) {
                                    TextStyle(
                                        color = colors.textPrimary,
                                        fontSize = 17.sp,
                                        lineHeight = 24.sp,
                                        letterSpacing = 0.01.em,
                                        platformStyle = PlatformTextStyle(includeFontPadding = false)
                                    )
                                }
                                Box(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .heightIn(max = 240.dp)
                                        .pointerInput(agent.id) {
                                            awaitEachGesture {
                                                awaitFirstDown(pass = PointerEventPass.Initial)
                                                if (showAttachSheet) showAttachSheet = false
                                                if (isComposerFocused) {
                                                    dispatchComposerFocused(clearSuppression = true)
                                                }
                                            }
                                        }
                                        .clickable(
                                            interactionSource = textBoxInteraction,
                                            indication = null
                                        ) {
                                            if (showAttachSheet) showAttachSheet = false
                                            runCatching { focusRequester.requestFocus() }
                                            keyboardController?.show()
                                        }
                                        .pointerInput(inlineCompletion) {
                                            if (inlineCompletion.isNotBlank()) {
                                                detectHorizontalDragGestures { _, dragAmount ->
                                                    if (dragAmount > 24f) {
                                                        haptics.tick()
                                                        onAcceptInlineCompletion()
                                                    }
                                                }
                                            }
                                        },
                                    contentAlignment = Alignment.CenterStart
                                ) {
                                    BasicTextField(
                                        value = textValue,
                                        onValueChange = { next ->
                                            val atomic = tryAtomicChipBackspace(textValue, next, validMentionNames)
                                            onTextChange(atomic ?: next)
                                        },
                                        textStyle = inputTextStyle,
                                        visualTransformation = syntaxVisualTransformation,
                                        cursorBrush = SolidColor(cursorColor),
                                        maxLines = 12,
                                        onTextLayout = {
                                            textLayoutResultRef[0] = it
                                            val shouldShow = it.lineCount >= 4
                                            if (showExpandEditorButton != shouldShow) {
                                                showExpandEditorButton = shouldShow
                                            }
                                            val firstLineW = if (it.lineCount > 0) it.getLineRight(0) else 0f
                                            val nextStacked = resolveComposerStackedMode(
                                                currentlyStacked = isStackedLayout,
                                                text = it.layoutInput.text.text,
                                                lineCount = it.lineCount,
                                                firstLineWidthPx = firstLineW,
                                                compactFieldWidthPx = compactFieldWidthPx,
                                                unstackMarginPx = unstackMarginPx
                                            )
                                            if (isStackedLayout != nextStacked) {
                                                isStackedLayout = nextStacked
                                            }
                                        },
                                        decorationBox = { innerTextField ->
                                            Box(
                                                modifier = Modifier
                                                    .fillMaxWidth()
                                                    .onSizeChanged { fieldContainerWidthPx = it.width }
                                                    .defaultMinSize(minHeight = 36.dp)
                                                    .padding(
                                                        top = 4.dp,
                                                        bottom = 4.dp,
                                                        end = if (showExpandEditorButton) 30.dp else 0.dp
                                                    ),
                                                contentAlignment = Alignment.CenterStart
                                            ) {
                                                if (textValue.text.isEmpty()) {
                                                    Text(
                                                        text = if (isDictating) {
                                                            tr("正在聆听…", "Listening…")
                                                        } else {
                                                            formatComposerPlaceholder(
                                                                agentName = agent.name,
                                                                isGroupChat = agent.isGroup,
                                                                isZh = isZh
                                                            )
                                                        },
                                                        style = inputTextStyle.copy(
                                                            color = if (isDictating) {
                                                                colors.danger.copy(alpha = 0.8f)
                                                            } else {
                                                                colors.textMuted
                                                            }
                                                        ),
                                                        maxLines = 1,
                                                        overflow = TextOverflow.Ellipsis
                                                    )
                                                }
                                                innerTextField()

                                                // Full-width single-line ghost suffix overlay measured from trailing caret (caretX);
                                                // padding(start = caretXDp) precedes clickable so taps on gray ghost text accept
                                                // immediately while taps on typed text still pass through to BasicTextField.
                                                val layout = textLayoutResultRef[0]
                                                val canDrawGhost = layout != null &&
                                                    inlineCompletion.isNotBlank() &&
                                                    editingState == null &&
                                                    textValue.composition == null &&
                                                    textValue.selection.collapsed &&
                                                    textValue.selection.end == textValue.text.length &&
                                                    !textValue.text.contains('\n') &&
                                                    layout.lineCount <= 1
                                                if (canDrawGhost && layout != null) {
                                                    val cursorRect = runCatching {
                                                        layout.getCursorRect(textValue.selection.end.coerceIn(0, textValue.text.length))
                                                    }.getOrNull()
                                                    val caretX = cursorRect?.right ?: 0f
                                                    val endPadPx = if (showExpandEditorButton) with(density) { 30.dp.toPx() } else 0f
                                                    val availableWidthPx = maxOf(
                                                        fieldContainerWidthPx.toFloat() - endPadPx,
                                                        layout.size.width.toFloat()
                                                    )
                                                    val remainingPx = availableWidthPx - caretX
                                                    if (remainingPx >= minGhostSpacePx) {
                                                        val caretXDp = with(density) { caretX.toDp() }
                                                        val ghostInteraction = remember { MutableInteractionSource() }
                                                        Box(
                                                            modifier = Modifier
                                                                .fillMaxWidth()
                                                                .padding(start = caretXDp)
                                                                .defaultMinSize(minHeight = 32.dp)
                                                                .clickable(
                                                                    interactionSource = ghostInteraction,
                                                                    indication = null
                                                                ) {
                                                                    haptics.tick()
                                                                    onAcceptInlineCompletion()
                                                                }
                                                                .clipToBounds(),
                                                            contentAlignment = Alignment.CenterStart
                                                        ) {
                                                            Text(
                                                                text = inlineCompletion,
                                                                style = inputTextStyle.copy(color = colors.textMuted.copy(alpha = 0.65f)),
                                                                softWrap = false,
                                                                maxLines = 1,
                                                                overflow = TextOverflow.Ellipsis
                                                            )
                                                        }
                                                    }
                                                }
                                            }
                                        },
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .contentReceiver(receiveContentListener)
                                            .focusRequester(focusRequester)
                                            .onFocusChanged { fs ->
                                                val wasFocused = isComposerFocused
                                                isComposerFocused = fs.isFocused
                                                if (fs.isFocused && !wasFocused) {
                                                    dispatchComposerFocused(clearSuppression = true)
                                                } else if (!fs.isFocused) {
                                                    suppressSuggestionsUntilRefocus = false
                                                }
                                            }
                                            .onPreviewKeyEvent { ev ->
                                                if (ev.type == KeyEventType.KeyDown && inlineCompletion.isNotBlank() && activeTrigger == null) {
                                                    when (ev.key) {
                                                        Key.Tab, Key.DirectionRight -> {
                                                            if (textValue.selection.collapsed && textValue.selection.end == textValue.text.length) {
                                                                onAcceptInlineCompletion()
                                                                true
                                                            } else false
                                                        }
                                                        Key.Escape -> {
                                                            onDismissInlineCompletion()
                                                            true
                                                        }
                                                        else -> false
                                                    }
                                                } else false
                                            }
                                    )

                                    if (showExpandEditorButton) {
                                        IconButton(
                                            onClick = {
                                                haptics.tick()
                                                showExpandedEditor = true
                                            },
                                            modifier = Modifier
                                                .align(Alignment.TopEnd)
                                                .size(26.dp)
                                        ) {
                                            Icon(
                                                imageVector = Icons.Rounded.OpenInFull,
                                                contentDescription = tr("展开编辑", "Expand editor"),
                                                tint = colors.textMuted,
                                                modifier = Modifier.size(15.dp)
                                            )
                                        }
                                    }
                                }
                            },
                            trailing = {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    val actionMorphSpring = remember { spring<Float>(dampingRatio = 0.80f, stiffness = 500f) }
                                    val actionRevealSpec = remember { spring<androidx.compose.ui.unit.IntSize>(dampingRatio = 1.0f, stiffness = 520f) }

                                    // Permanent Voice Input (Mic) button — always visible to the left of Send/Stop/Edit.
                                    // Tap to toggle inline recording; recognized speech appends directly into the input box.
                                    if (trailingControls.showVoiceInput) {
                                        val micInteraction = remember { MutableInteractionSource() }
                                        val micBgColor by animateColorAsState(
                                            targetValue = if (isDictating) colors.danger else colors.bgSurface2,
                                            label = "composer_mic_bg"
                                        )
                                        val micPulseAlpha = if (isDictating) {
                                            val pulseTransition = rememberInfiniteTransition(label = "composer_mic_pulse")
                                            val animatedAlpha by pulseTransition.animateFloat(
                                                initialValue = 1f,
                                                targetValue = 0.68f,
                                                animationSpec = infiniteRepeatable(tween(620), RepeatMode.Reverse),
                                                label = "composer_mic_pulse_alpha"
                                            )
                                            animatedAlpha
                                        } else {
                                            1f
                                        }
                                        Box(modifier = Modifier.size(36.dp)) {
                                            Surface(
                                                onClick = {
                                                    when {
                                                        isDictating -> {
                                                            haptics.tick()
                                                            stopDictation()
                                                        }
                                                        isTranscribing -> Unit
                                                        else -> {
                                                            haptics.tick()
                                                            startDictation()
                                                        }
                                                    }
                                                },
                                                interactionSource = micInteraction,
                                                shape = CircleShape,
                                                color = micBgColor.copy(alpha = micPulseAlpha),
                                                modifier = Modifier
                                                    .size(36.dp)
                                                    .rokBotPressScale(
                                                        enabled = !isTranscribing,
                                                        pressedScale = 0.92f,
                                                        interactionSource = micInteraction
                                                    )
                                            ) {
                                                Box(contentAlignment = Alignment.Center) {
                                                    if (isTranscribing && !isDictating) {
                                                        CircularProgressIndicator(
                                                            modifier = Modifier.size(16.dp),
                                                            strokeWidth = 2.dp,
                                                            color = primaryAccent
                                                        )
                                                    } else {
                                                        Icon(
                                                            imageVector = Icons.Rounded.Mic,
                                                            contentDescription = if (isDictating) {
                                                                tr("停止语音输入", "Stop dictation")
                                                            } else {
                                                                tr("语音输入", "Dictate")
                                                            },
                                                            tint = if (isDictating) Color.White else colors.textPrimary,
                                                            modifier = Modifier.size(19.dp)
                                                        )
                                                    }
                                                }
                                            }
                                        }
                                    }

                                    // When running with typed content, keep dedicated Stop (■) visible alongside Mic and Send/Queue (↑)
                                    AnimatedVisibility(
                                        visible = trailingControls.showSecondaryStop,
                                        enter = fadeIn(actionMorphSpring) + expandHorizontally(
                                            animationSpec = actionRevealSpec,
                                            expandFrom = Alignment.End
                                        ),
                                        exit = fadeOut(actionMorphSpring) + shrinkHorizontally(
                                            animationSpec = actionRevealSpec,
                                            shrinkTowards = Alignment.End
                                        )
                                    ) {
                                        Row(verticalAlignment = Alignment.CenterVertically) {
                                            Spacer(Modifier.width(6.dp))
                                            val stopInteraction = remember { MutableInteractionSource() }
                                            Box(modifier = Modifier.size(36.dp)) {
                                                Surface(
                                                    onClick = {
                                                        haptics.tick()
                                                        onStopRun()
                                                    },
                                                    interactionSource = stopInteraction,
                                                    shape = CircleShape,
                                                    color = colors.bgSurface2,
                                                    modifier = Modifier
                                                        .size(36.dp)
                                                        .rokBotPressScale(pressedScale = 0.92f, interactionSource = stopInteraction)
                                                ) {
                                                    Box(contentAlignment = Alignment.Center) {
                                                        Icon(
                                                            imageVector = Icons.Rounded.Stop,
                                                            contentDescription = tr("停止", "Stop"),
                                                            tint = colors.textPrimary,
                                                            modifier = Modifier.size(18.dp)
                                                        )
                                                    }
                                                }
                                            }
                                        }
                                    }

                                    // Trailing Send / Stop / Edit control shown to the right of Mic when active
                                    var lastPrimaryAction by remember { mutableStateOf<ComposerRightAction?>(null) }
                                    if (trailingControls.primaryAction != null) {
                                        lastPrimaryAction = trailingControls.primaryAction
                                    }
                                    AnimatedVisibility(
                                        visible = trailingControls.primaryAction != null,
                                        enter = fadeIn(actionMorphSpring) + expandHorizontally(
                                            animationSpec = actionRevealSpec,
                                            expandFrom = Alignment.End
                                        ),
                                        exit = fadeOut(actionMorphSpring) + shrinkHorizontally(
                                            animationSpec = actionRevealSpec,
                                            shrinkTowards = Alignment.End
                                        )
                                    ) {
                                        val activePrimary = trailingControls.primaryAction ?: lastPrimaryAction ?: ComposerRightAction.SEND
                                        Row(verticalAlignment = Alignment.CenterVertically) {
                                            Spacer(Modifier.width(6.dp))
                                            Box(modifier = Modifier.size(36.dp)) {
                                                AnimatedContent(
                                                    targetState = activePrimary,
                                                    transitionSpec = {
                                                        (scaleIn(initialScale = 0.82f, animationSpec = actionMorphSpring) + fadeIn(actionMorphSpring))
                                                            .togetherWith(scaleOut(targetScale = 0.82f, animationSpec = actionMorphSpring) + fadeOut(actionMorphSpring))
                                                    },
                                                    label = "composer_right_action"
                                                ) { action ->
                                                    when (action) {
                                                        ComposerRightAction.EDIT -> {
                                                            val editInteraction = remember { MutableInteractionSource() }
                                                            Surface(
                                                                onClick = {
                                                                    if (canSend) {
                                                                        if (isDictating || isTranscribing) abortDictationKeepDraft()
                                                                        haptics.confirm()
                                                                        onConfirmEdit()
                                                                    }
                                                                },
                                                                interactionSource = editInteraction,
                                                                shape = CircleShape,
                                                                color = if (canSend) primaryAccent else colors.bgSurface2,
                                                                modifier = Modifier
                                                                    .size(36.dp)
                                                                    .rokBotPressScale(enabled = canSend, pressedScale = 0.92f, interactionSource = editInteraction)
                                                            ) {
                                                                Box(contentAlignment = Alignment.Center) {
                                                                    Icon(
                                                                        imageVector = Icons.Rounded.Check,
                                                                        contentDescription = tr("保存编辑", "Save edit"),
                                                                        tint = if (canSend) primaryAccentInk else colors.textMuted,
                                                                        modifier = Modifier.size(20.dp)
                                                                    )
                                                                }
                                                            }
                                                        }
                                                        ComposerRightAction.SEND -> {
                                                            val sendInteraction = remember { MutableInteractionSource() }
                                                            Surface(
                                                                onClick = {
                                                                    if (canSend) {
                                                                        if (isDictating || isTranscribing) abortDictationKeepDraft()
                                                                        haptics.tick()
                                                                        onSend()
                                                                    }
                                                                },
                                                                interactionSource = sendInteraction,
                                                                shape = CircleShape,
                                                                color = if (canSend) primaryAccent else colors.bgSurface2,
                                                                modifier = Modifier
                                                                    .size(36.dp)
                                                                    .rokBotPressScale(enabled = canSend, pressedScale = 0.92f, interactionSource = sendInteraction)
                                                            ) {
                                                                Box(contentAlignment = Alignment.Center) {
                                                                    Icon(
                                                                        imageVector = Icons.Rounded.ArrowUpward,
                                                                        contentDescription = tr("发送", "Send"),
                                                                        tint = if (canSend) primaryAccentInk else colors.textMuted,
                                                                        modifier = Modifier.size(20.dp)
                                                                    )
                                                                }
                                                            }
                                                        }
                                                        ComposerRightAction.STOP -> {
                                                            val stopInteraction = remember { MutableInteractionSource() }
                                                            Surface(
                                                                onClick = {
                                                                    haptics.tick()
                                                                    onStopRun()
                                                                },
                                                                interactionSource = stopInteraction,
                                                                shape = CircleShape,
                                                                color = primaryAccent,
                                                                modifier = Modifier
                                                                    .size(36.dp)
                                                                    .rokBotPressScale(pressedScale = 0.92f, interactionSource = stopInteraction)
                                                            ) {
                                                                Box(contentAlignment = Alignment.Center) {
                                                                    Icon(
                                                                        imageVector = Icons.Rounded.Stop,
                                                                        contentDescription = tr("停止", "Stop"),
                                                                        tint = primaryAccentInk,
                                                                        modifier = Modifier.size(18.dp)
                                                                    )
                                                                }
                                                            }
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        )
                    }
                }
            }
        }

        if (showExpandedEditor) {
            ComposerEditorSheet(
                agent = agent,
                textValue = textValue,
                onTextChange = { next ->
                    val atomic = tryAtomicChipBackspace(textValue, next, validMentionNames)
                    onTextChange(atomic ?: next)
                },
                visualTransformation = syntaxVisualTransformation,
                canSend = canSend,
                primaryAccent = primaryAccent,
                primaryAccentInk = primaryAccentInk,
                cursorColor = cursorColor,
                onDismiss = { showExpandedEditor = false },
                onSend = {
                    if (isDictating || isTranscribing) abortDictationKeepDraft()
                    showExpandedEditor = false
                    onSend()
                }
            )
        }
    }
}
