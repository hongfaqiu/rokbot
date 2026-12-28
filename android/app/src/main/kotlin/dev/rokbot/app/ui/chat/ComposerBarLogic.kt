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

/** 25 MB minus 44-byte WAV header (~13 minutes at 16 kHz mono PCM16). */
internal const val MAX_DICTATION_PCM_BYTES = 25 * 1024 * 1024 - 44

data class ComposerAttachmentItem(
    val id: String = UUID.randomUUID().toString(),
    val localUri: String,
    val name: String,
    val size: Long = 0L,
    val mimeType: String? = null,
    val progress: Float = 0f,
    val committedPath: String? = null,
    val error: String? = null,
    val durationMs: Long? = null,
    val width: Int? = null,
    val height: Int? = null
) {
    val isVideo: Boolean
        get() {
            val mime = mimeType?.lowercase(Locale.US).orEmpty()
            if (mime.startsWith("video/")) return true
            val lower = name.lowercase(Locale.US)
            return lower.endsWith(".mp4") || lower.endsWith(".mov") || lower.endsWith(".webm") ||
                lower.endsWith(".mkv") || lower.endsWith(".avi") || lower.endsWith(".m4v")
        }

    val isImageOrVideo: Boolean
        get() {
            if (isVideo) return true
            val mime = mimeType?.lowercase(Locale.US).orEmpty()
            if (mime.startsWith("image/")) return true
            val lower = name.lowercase(Locale.US)
            return lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg") ||
                lower.endsWith(".webp") || lower.endsWith(".gif") || lower.endsWith(".heic")
        }
}

data class QuoteState(
    val entryId: String,
    val excerpt: String,
    val authorName: String? = null
)

data class EditingMessageState(
    val entryId: String,
    val originalText: String
)

data class FailedSendsSummary(
    val count: Int,
    val firstEntryId: String,
    val firstError: String?
)

internal data class ComposerTriggerMatch(
    val prefix: Char,
    val query: String,
    val tokenStart: Int,
    val tokenEnd: Int
)

internal data class ComposerChipRange(
    val start: Int,
    val end: Int,
    val isMention: Boolean
)

/** Caret-aware `@` / `/` / `:` trigger scanner anchored at [cursorEnd] instead of end-of-string. */
internal fun detectComposerTrigger(text: String, cursorEnd: Int): ComposerTriggerMatch? {
    if (text.isEmpty()) return null
    val end = cursorEnd.coerceIn(0, text.length)
    val lineStart = (text.lastIndexOf('\n', (end - 1).coerceAtLeast(0)) + 1).coerceAtLeast(0)
    if (end <= lineStart) return null
    val slice = text.substring(lineStart, end)

    // 1. Check slash trigger (continuous token starting with '/' at start of line or after whitespace)
    val lastWhitespaceInSlice = slice.lastIndexOf(' ').let { sp ->
        maxOf(sp, slice.lastIndexOf('\t'))
    }
    val wordStartInSlice = lastWhitespaceInSlice + 1
    if (wordStartInSlice < slice.length && slice[wordStartInSlice] == '/') {
        return ComposerTriggerMatch(
            prefix = '/',
            query = slice.substring(wordStartInSlice + 1),
            tokenStart = lineStart + wordStartInSlice,
            tokenEnd = end
        )
    }

    // 2. Check ':' emoji trigger (continuous token starting with ':' at start of line or after whitespace)
    if (wordStartInSlice < slice.length && slice[wordStartInSlice] == ':') {
        val emojiQuery = slice.substring(wordStartInSlice + 1)
        if (!emojiQuery.contains(':')) {
            return ComposerTriggerMatch(
                prefix = ':',
                query = emojiQuery,
                tokenStart = lineStart + wordStartInSlice,
                tokenEnd = end
            )
        }
    }

    // 3. Check '@' trigger (supports multi-word bot names; email-safe preceding boundary)
    val lastAtInSlice = slice.lastIndexOf('@')
    if (lastAtInSlice >= 0) {
        val globalAt = lineStart + lastAtInSlice
        val prev = if (globalAt > 0) text[globalAt - 1] else null
        val prevIsAsciiAlnum = prev != null &&
            (prev in 'a'..'z' || prev in 'A'..'Z' || prev in '0'..'9')
        if (!prevIsAsciiAlnum) {
            return ComposerTriggerMatch(
                prefix = '@',
                query = slice.substring(lastAtInSlice + 1),
                tokenStart = globalAt,
                tokenEnd = end
            )
        }
    }
    return null
}

/** Finds valid `@BotName` / `@everyone` mention tokens and `/command` / `/skill` tokens for styling & atomic backspace. */
internal fun findComposerHighlightRanges(
    text: String,
    validMentionNames: Set<String>
): List<ComposerChipRange> {
    if (text.isEmpty() || (text.indexOf('@') < 0 && text.indexOf('/') < 0)) return emptyList()
    val sortedNames = validMentionNames
        .map { it.trim() }
        .filter { it.isNotEmpty() }
        .sortedByDescending { it.length }
    return findComposerHighlightRangesSorted(text, sortedNames)
}

internal fun findComposerHighlightRangesSorted(
    text: String,
    sortedMentionNames: List<String>
): List<ComposerChipRange> {
    if (text.isEmpty() || (text.indexOf('@') < 0 && text.indexOf('/') < 0)) return emptyList()
    val ranges = mutableListOf<ComposerChipRange>()
    val hasAt = text.indexOf('@') >= 0

    var i = 0
    while (i < text.length) {
        val ch = text[i]
        val prev = if (i > 0) text[i - 1] else null
        val atBoundary = prev == null || prev.isWhitespace()
        val emailSafe = prev == null || !(prev in 'a'..'z' || prev in 'A'..'Z' || prev in '0'..'9')
        if (hasAt && ch == '@' && emailSafe && sortedMentionNames.isNotEmpty()) {
            var matchedLen = -1
            for (name in sortedMentionNames) {
                if (text.regionMatches(i + 1, name, 0, name.length, ignoreCase = true)) {
                    val afterIdx = i + 1 + name.length
                    val after = if (afterIdx < text.length) text[afterIdx] else null
                    val validEnd = after == null || after.isWhitespace() ||
                        after in charArrayOf(',', '.', '!', '?', ':', ';', ')', ']', '，', '。', '！', '？')
                    if (validEnd) {
                        matchedLen = 1 + name.length
                        break
                    }
                }
            }
            if (matchedLen > 1) {
                ranges.add(ComposerChipRange(i, i + matchedLen, isMention = true))
                i += matchedLen
                continue
            }
        } else if (ch == '/' && atBoundary) {
            var end = i + 1
            while (end < text.length && !text[end].isWhitespace()) {
                end++
            }
            if (end > i + 1) {
                ranges.add(ComposerChipRange(i, end, isMention = false))
                i = end
                continue
            }
        }
        i++
    }
    return ranges
}

/** Deletes an entire `@BotName` / `@everyone` chip atomically on 1-char Backspace when caret is at token end. */
internal fun tryAtomicChipBackspace(
    prev: TextFieldValue,
    next: TextFieldValue,
    validMentionNames: Set<String>
): TextFieldValue? {
    if (!prev.selection.collapsed || !next.selection.collapsed) return null
    val prevEnd = prev.selection.end
    val nextEnd = next.selection.end
    if (prev.text.length - next.text.length != 1 || nextEnd != prevEnd - 1 || prevEnd <= 0) return null
    if (prev.text.removeRange(nextEnd, prevEnd) != next.text) return null
    val hit = findComposerHighlightRanges(prev.text, validMentionNames)
        .firstOrNull { it.isMention && it.end == prevEnd }
        ?: return null
    val cleaned = prev.text.removeRange(hit.start, hit.end)
    return TextFieldValue(cleaned, TextRange(hit.start))
}

internal class ComposerSyntaxVisualTransformation(
    private val sortedMentionNames: List<String>,
    private val caretEnd: Int,
    private val mentionColor: Color,
    private val skillColor: Color
) : VisualTransformation {
    override fun filter(text: AnnotatedString): TransformedText {
        val raw = text.text
        if (raw.indexOf('@') < 0 && raw.indexOf('/') < 0) {
            return TransformedText(text, OffsetMapping.Identity)
        }
        val ranges = findComposerHighlightRangesSorted(raw, sortedMentionNames)
        if (ranges.isEmpty()) {
            return TransformedText(text, OffsetMapping.Identity)
        }
        val styled = buildAnnotatedString {
            append(raw)
            for (r in ranges) {
                if (r.isMention) {
                    val armed = caretEnd == r.end
                    addStyle(
                        SpanStyle(
                            color = mentionColor,
                            fontWeight = if (armed) FontWeight.Bold else FontWeight.SemiBold
                        ),
                        r.start,
                        r.end
                    )
                } else {
                    addStyle(
                        SpanStyle(
                            color = skillColor,
                            fontWeight = FontWeight.Bold
                        ),
                        r.start,
                        r.end
                    )
                }
            }
        }
        return TransformedText(styled, OffsetMapping.Identity)
    }

    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is ComposerSyntaxVisualTransformation) return false
        return caretEnd == other.caretEnd &&
            mentionColor == other.mentionColor &&
            skillColor == other.skillColor &&
            sortedMentionNames == other.sortedMentionNames
    }

    override fun hashCode(): Int {
        var result = sortedMentionNames.hashCode()
        result = 31 * result + caretEnd
        result = 31 * result + mentionColor.hashCode()
        result = 31 * result + skillColor.hashCode()
        return result
    }
}

internal enum class ComposerRightAction {
    EDIT,
    SEND,
    STOP
}

internal data class ComposerTrailingControlsState(
    val showVoiceInput: Boolean,
    val showSecondaryStop: Boolean,
    val primaryAction: ComposerRightAction?
)

/**
 * Resolves composer trailing controls so the voice-input (microphone) button stays permanently
 * visible alongside Send / Stop / Edit actions without being hidden or swapped out.
 */
internal fun resolveComposerTrailingControls(
    isEditing: Boolean,
    hasContent: Boolean,
    isRunning: Boolean
): ComposerTrailingControlsState {
    val primaryAction = when {
        isEditing -> ComposerRightAction.EDIT
        hasContent -> ComposerRightAction.SEND
        isRunning -> ComposerRightAction.STOP
        else -> null
    }
    return ComposerTrailingControlsState(
        showVoiceInput = true,
        showSecondaryStop = !isEditing && isRunning && hasContent,
        primaryAction = primaryAction
    )
}

/**
 * Hysteresis decision for switching the composer between compact single-row mode
 * (`[+] [field] [buttons]`) and stacked two-row mode (`[full-width field]` above `[+] ... [buttons]`).
 *
 * - Enters stacked mode when the draft contains an explicit newline or wraps to >= 2 lines.
 * - Remains stacked while line 0 still exceeds `compactFieldWidthPx - unstackMarginPx` to prevent
 *   1-line <-> 2-line layout oscillation when widening the field lets wrapped text fit on one line.
 * - Exits stacked mode when the draft is empty or comfortably fits inside the compact field width.
 */
internal fun resolveComposerStackedMode(
    currentlyStacked: Boolean,
    text: String,
    lineCount: Int,
    firstLineWidthPx: Float,
    compactFieldWidthPx: Int,
    unstackMarginPx: Float
): Boolean {
    if (text.isEmpty()) return false
    if (text.contains('\n')) return true
    if (lineCount >= 2) return true
    if (!currentlyStacked) return false
    if (compactFieldWidthPx <= 0) return true
    val safeThreshold = (compactFieldWidthPx.toFloat() - unstackMarginPx.coerceAtLeast(0f)).coerceAtLeast(0f)
    return firstLineWidthPx > safeThreshold
}

internal fun isAsciiWordChar(ch: Char): Boolean =
    (ch in 'a'..'z') || (ch in 'A'..'Z') || (ch in '0'..'9')

/**
 * Appends transcribed speech onto [baseText] without overwriting any existing draft.
 * Inserts a single space only when joining two adjacent ASCII word characters so
 * CJK drafts join naturally and existing trailing spaces/newlines are preserved verbatim.
 */
internal fun mergeDictationDraft(baseText: String, spoken: String): String {
    val cleanSpoken = spoken.trim()
    if (cleanSpoken.isEmpty()) return baseText
    if (baseText.isEmpty()) return cleanSpoken
    val lastChar = baseText.last()
    val firstChar = cleanSpoken.first()
    val needsSpace = !lastChar.isWhitespace() &&
        !firstChar.isWhitespace() &&
        isAsciiWordChar(lastChar) &&
        isAsciiWordChar(firstChar)
    return if (needsSpace) "$baseText $cleanSpoken" else "$baseText$cleanSpoken"
}

internal data class InlineDictationMergeState(
    val effectiveBase: String,
    val lastAppliedText: String? = null,
    val lastInsertedSegment: String = "",
    val lastFullSpoken: String = "",
    val consumedSpokenPrefix: String = ""
)

internal data class InlineDictationMergeResult(
    val updatedText: String,
    val nextState: InlineDictationMergeState,
    val changed: Boolean
)

/**
 * Applies a cumulative streaming or final transcription [newSpoken] directly to the live
 * composer text [currentText] without covering the composer or overwriting existing draft content.
 */
internal fun applyInlineDictationTranscript(
    currentText: String,
    state: InlineDictationMergeState,
    newSpoken: String
): InlineDictationMergeResult {
    val cleanSpoken = newSpoken.trim()
    if (cleanSpoken.isEmpty()) {
        return InlineDictationMergeResult(currentText, state, changed = false)
    }

    // 1. First transcript update in this recording session: append onto the live draft text.
    if (state.lastAppliedText == null) {
        val merged = mergeDictationDraft(currentText, cleanSpoken)
        return InlineDictationMergeResult(
            updatedText = merged,
            nextState = InlineDictationMergeState(
                effectiveBase = currentText,
                lastAppliedText = merged,
                lastInsertedSegment = cleanSpoken,
                lastFullSpoken = cleanSpoken,
                consumedSpokenPrefix = ""
            ),
            changed = merged != currentText
        )
    }

    val activeSpoken = if (state.consumedSpokenPrefix.isNotEmpty()) {
        when {
            cleanSpoken.startsWith(state.consumedSpokenPrefix) ->
                cleanSpoken.removePrefix(state.consumedSpokenPrefix).trim()
            state.effectiveBase.contains(cleanSpoken) -> ""
            else -> cleanSpoken
        }
    } else {
        cleanSpoken
    }

    // 2. Normal streaming progression (no manual edits since previous applied update).
    if (currentText == state.lastAppliedText) {
        if (activeSpoken.isEmpty()) {
            return InlineDictationMergeResult(
                updatedText = currentText,
                nextState = state.copy(lastFullSpoken = cleanSpoken),
                changed = false
            )
        }
        val merged = mergeDictationDraft(state.effectiveBase, activeSpoken)
        return InlineDictationMergeResult(
            updatedText = merged,
            nextState = state.copy(
                lastAppliedText = merged,
                lastInsertedSegment = activeSpoken,
                lastFullSpoken = cleanSpoken
            ),
            changed = merged != currentText
        )
    }

    // 3. User cleared the draft mid-dictation: re-anchor cleanly on empty draft.
    if (currentText.isEmpty()) {
        val segment = if (
            state.lastFullSpoken.isNotEmpty() &&
            cleanSpoken.startsWith(state.lastFullSpoken)
        ) {
            cleanSpoken.removePrefix(state.lastFullSpoken).trim()
        } else {
            cleanSpoken
        }
        if (segment.isEmpty()) {
            return InlineDictationMergeResult(
                updatedText = "",
                nextState = InlineDictationMergeState(
                    effectiveBase = "",
                    lastAppliedText = "",
                    lastInsertedSegment = "",
                    lastFullSpoken = cleanSpoken,
                    consumedSpokenPrefix = cleanSpoken
                ),
                changed = false
            )
        }
        val prefix = if (segment != cleanSpoken) state.lastFullSpoken else ""
        return InlineDictationMergeResult(
            updatedText = segment,
            nextState = InlineDictationMergeState(
                effectiveBase = "",
                lastAppliedText = segment,
                lastInsertedSegment = segment,
                lastFullSpoken = cleanSpoken,
                consumedSpokenPrefix = prefix
            ),
            changed = true
        )
    }

    // 4. User edited the prefix before the dictated tail while leaving the dictated tail intact.
    if (state.lastInsertedSegment.isNotEmpty() && currentText.endsWith(state.lastInsertedSegment)) {
        val rawBase = currentText.removeSuffix(state.lastInsertedSegment)
        val normalizedBase = if (
            rawBase.endsWith(" ") &&
            state.lastAppliedText == "${state.effectiveBase} ${state.lastInsertedSegment}"
        ) {
            rawBase.dropLast(1)
        } else {
            rawBase
        }
        val segment = activeSpoken.ifEmpty { cleanSpoken }
        val merged = mergeDictationDraft(normalizedBase, segment)
        return InlineDictationMergeResult(
            updatedText = merged,
            nextState = state.copy(
                effectiveBase = normalizedBase,
                lastAppliedText = merged,
                lastInsertedSegment = segment,
                lastFullSpoken = cleanSpoken
            ),
            changed = merged != currentText
        )
    }

    // 5. User typed extra characters after the last partial transcript: append only the new spoken delta.
    if (state.lastFullSpoken.isNotEmpty() && cleanSpoken.startsWith(state.lastFullSpoken)) {
        val delta = cleanSpoken.removePrefix(state.lastFullSpoken).trim()
        if (delta.isEmpty()) {
            return InlineDictationMergeResult(currentText, state, changed = false)
        }
        val merged = mergeDictationDraft(currentText, delta)
        return InlineDictationMergeResult(
            updatedText = merged,
            nextState = InlineDictationMergeState(
                effectiveBase = currentText,
                lastAppliedText = merged,
                lastInsertedSegment = delta,
                lastFullSpoken = cleanSpoken,
                consumedSpokenPrefix = state.lastFullSpoken
            ),
            changed = merged != currentText
        )
    }

    // 6. General manual edit fallback: if previous dictated segment still appears, update it in place;
    // otherwise append without overwriting the user's draft.
    if (state.lastInsertedSegment.isNotEmpty()) {
        val idx = currentText.lastIndexOf(state.lastInsertedSegment)
        if (idx >= 0) {
            val segment = activeSpoken.ifEmpty { cleanSpoken }
            val updated = currentText.substring(0, idx) + segment + currentText.substring(idx + state.lastInsertedSegment.length)
            return InlineDictationMergeResult(
                updatedText = updated,
                nextState = state.copy(
                    lastAppliedText = updated,
                    lastInsertedSegment = segment,
                    lastFullSpoken = cleanSpoken
                ),
                changed = updated != currentText
            )
        }
    }

    val segment = activeSpoken.ifEmpty { cleanSpoken }
    val merged = mergeDictationDraft(currentText, segment)
    return InlineDictationMergeResult(
        updatedText = merged,
        nextState = InlineDictationMergeState(
            effectiveBase = currentText,
            lastAppliedText = merged,
            lastInsertedSegment = segment,
            lastFullSpoken = cleanSpoken,
            consumedSpokenPrefix = state.consumedSpokenPrefix
        ),
        changed = merged != currentText
    )
}

/** Critically damped shrink spring for composer pill (`dampingRatio = 1.0f, stiffness = 1004.89f`). */
internal val ComposerShrinkSpring = spring<Float>(dampingRatio = 1.0f, stiffness = 1004.89f)

/**
 * Pure wrap-hysteresis height decision for zero-jitter typing (`Δy == 0px`):
 * - Ignores small IME/CJK composing height shifts (`measuredHeightPx - restingHeightPx < thresholdPx`)
 *   where `thresholdPx = maxOf(minHysteresisPx, lineHeightPx * 0.5f)`.
 * - Instant growth (`snap = true`) when a real line wrap occurs.
 * - Critically damped shrink (`snap = false`) when lines are deleted.
 */
internal data class WrapHysteresisDecision(
    val targetHeightPx: Int,
    val snapImmediate: Boolean
)

internal fun evaluateComposerWrapHeight(
    measuredHeightPx: Int,
    currentHeightPx: Int,
    restingHeightPx: Int,
    lineHeightPx: Float,
    minHysteresisPx: Float
): WrapHysteresisDecision {
    val threshold = maxOf(minHysteresisPx, lineHeightPx * 0.5f)
    if (currentHeightPx <= 0 || restingHeightPx <= 0) {
        return WrapHysteresisDecision(measuredHeightPx, snapImmediate = true)
    }
    if (measuredHeightPx > currentHeightPx) {
        if (currentHeightPx <= restingHeightPx && (measuredHeightPx - restingHeightPx) < threshold) {
            return WrapHysteresisDecision(restingHeightPx, snapImmediate = true)
        }
        return WrapHysteresisDecision(measuredHeightPx, snapImmediate = true)
    }
    if (measuredHeightPx < currentHeightPx) {
        val clampedTarget = if (measuredHeightPx <= restingHeightPx) restingHeightPx else measuredHeightPx
        return WrapHysteresisDecision(clampedTarget, snapImmediate = false)
    }
    return WrapHysteresisDecision(currentHeightPx, snapImmediate = true)
}

/**
 * Prefix-slices an active completion string when the user keeps typing along the prediction.
 */
internal fun sliceInlineCompletion(activeFull: String?, newDraft: String): String {
    if (activeFull.isNullOrEmpty() || newDraft.isEmpty()) return ""
    if (!activeFull.startsWith(newDraft) || newDraft.length >= activeFull.length) return ""
    return activeFull.substring(newDraft.length)
}

/** 64-entry LRU cache for inline completions keyed by `(agentId, lastEntryId, draft)`. */
internal class CompletionLruCache(private val maxEntries: Int = 64) {
    private val map = object : LinkedHashMap<String, String>(maxEntries, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, String>?): Boolean = size > maxEntries
    }

    fun get(key: String): String? = synchronized(map) { map[key] }
    fun put(key: String, value: String) {
        synchronized(map) { map[key] = value }
    }
    fun size(): Int = synchronized(map) { map.size }
}

enum class SuggestionChipKind {
    PHRASE,
    AI,
    FREQUENT,
    LOCAL_MATCH
}

data class SuggestionChipItem(
    val text: String,
    val kind: SuggestionChipKind
)

/**
 * Guards inline completion eligibility (composer-assist.cjs parity):
 *  - Enabled & chat has history
 *  - >= 2 Unicode code points (trimmed)
 *  - Single-line draft, caret collapsed at end, NOT inside IME composition (`composition == null`)
 *  - Not a `/command`, not inside unclosed code fence or inline code span
 */
fun isInlineCompletionAllowed(
    value: TextFieldValue,
    completionEnabled: Boolean,
    hasHistory: Boolean,
    recentSentTexts: Set<String> = emptySet()
): Boolean {
    if (!completionEnabled || !hasHistory) return false
    if (value.composition != null) return false
    if (!value.selection.collapsed || value.selection.end != value.text.length) return false
    val raw = value.text
    if (raw.trimEnd('\n').contains('\n')) return false
    val trimmed = raw.trim()
    if (trimmed.codePointCount(0, trimmed.length) < 2) return false
    if (trimmed.startsWith("/")) return false
    // Unclosed fenced code block or inline backtick
    if (raw.contains("```") || raw.count { it == '`' } % 2 == 1) return false
    if (trimmed in recentSentTexts) return false
    return true
}

internal val ASSISTANT_OFFER_PATTERNS = listOf(
    "要不要我", "需要我帮", "我可以帮你", "我来帮你", "是否需要我", "要我帮你", "请问需要",
    "would you like me", "shall i ", "do you want me to", "can i help", "let me know if you"
)

fun isAssistantOfferPhrase(text: String): Boolean {
    val lower = text.trim().lowercase(Locale.US)
    if (lower.isEmpty()) return false
    return ASSISTANT_OFFER_PATTERNS.any { lower.startsWith(it) || lower.contains(it) }
}

/**
 * Cleans and validates an inline ghost completion string (`voiceSafeCompletion` & `completionFitsDraft`).
 */
fun sanitizeGhostCompletion(draft: String, rawCompletion: String): String {
    val clean = rawCompletion.replace(Regex("[\\r\\n]+"), " ").trimEnd()
    if (clean.isBlank()) return ""
    // Reject mid-word English uppercase continuation (e.g. "hel" + "World")
    if (draft.isNotEmpty() && draft.last().isLetter() && draft.last().code < 128 &&
        clean.first().isUpperCase() && clean.first().code < 128
    ) {
        return ""
    }
    // Reject assistant-offer voice leakage unless draft itself started with it
    if (!isAssistantOfferPhrase(draft) && isAssistantOfferPhrase(draft + clean)) {
        return ""
    }
    // Reject completion that restates the draft opening (>= 75% overlap)
    val normDraft = draft.trim().lowercase(Locale.US)
    val normComp = clean.trim().lowercase(Locale.US)
    if (normDraft.length >= 4 && normComp.startsWith(normDraft.take((normDraft.length * 3) / 4))) {
        return ""
    }
    return clean
}

/**
 * Pure local matcher for typing-mode suggestions (`Local-Match mode`, max 3 chips):
 * prefix matches -> substring matches -> ordered-character fuzzy matches.
 */
fun buildLocalMatchCandidates(
    draft: String,
    quickPhrases: List<String>,
    completionCandidates: List<String>,
    maxCount: Int = 3
): List<String> {
    val q = draft.trim()
    if (q.isEmpty()) return emptyList()
    val pool = LinkedHashSet<String>()
    quickPhrases.forEach { if (it.isNotBlank()) pool.add(it.trim()) }
    completionCandidates.forEach { if (it.isNotBlank()) pool.add(it.trim()) }

    val lowerQ = q.lowercase(Locale.US)
    val prefix = mutableListOf<String>()
    val substr = mutableListOf<String>()
    val fuzzy = mutableListOf<String>()

    for (cand in pool) {
        val lowerC = cand.lowercase(Locale.US)
        if (lowerC == lowerQ) continue
        when {
            lowerC.startsWith(lowerQ) -> prefix.add(cand)
            lowerC.contains(lowerQ) -> substr.add(cand)
            isOrderedFuzzyMatch(lowerQ, lowerC) -> fuzzy.add(cand)
        }
    }
    return (prefix + substr + fuzzy).take(maxCount)
}

internal fun isOrderedFuzzyMatch(query: String, target: String): Boolean {
    if (query.length < 2 || query.length >= target.length) return false
    var qi = 0
    for (ch in target) {
        if (ch == query[qi]) {
            qi++
            if (qi == query.length) return true
        }
    }
    return false
}

/**
 * Pure empty-draft suggestions strip visibility rule (old Android `ComposerSuggestionsOverlay` parity):
 * - Quick phrases remain visible on focus even while the Bot is busy (`isRunning == true`).
 * - AI loading shimmers appear only when `!isRunning && isSuggestionsLoading && aiEnabled && hasHistory`.
 */
internal fun evaluateEmptySuggestionsStripVisibility(
    isComposerFocused: Boolean,
    suppressUntilRefocus: Boolean,
    isEditing: Boolean,
    draftText: String,
    suggestionsDismissed: Boolean,
    settingsEnabled: Boolean,
    responseEnabled: Boolean?,
    isRunning: Boolean,
    aiEnabled: Boolean,
    hasHistory: Boolean,
    isSuggestionsLoading: Boolean,
    hasEmptyModeChips: Boolean
): Pair<Boolean, Boolean> {
    val showAiShimmer = !isRunning && isSuggestionsLoading && aiEnabled && hasHistory
    val showStrip = isComposerFocused &&
        !suppressUntilRefocus &&
        !isEditing &&
        draftText.isEmpty() &&
        !suggestionsDismissed &&
        settingsEnabled &&
        responseEnabled != false &&
        (showAiShimmer || hasEmptyModeChips)
    return showStrip to showAiShimmer
}

/**
 * Pure rule determining whether focusing the empty composer should issue a `/local/suggestions` request.
 * Retries `"busy"`, `"model-error"`, `"model-unavailable"`, and phrase-only responses when AI is enabled
 * for a chat with history (matching old Android `ComposerSuggestionsOverlay` and `RBSuggestions.m`).
 */
internal fun shouldFetchSuggestionsOnFocus(
    isRunning: Boolean,
    draftText: String,
    isBackSwipePreview: Boolean,
    settingsEnabled: Boolean,
    aiEnabled: Boolean,
    hasHistory: Boolean,
    suggestionsDismissed: Boolean,
    currentSuggestions: SuggestionsResponse?
): Boolean {
    if (isBackSwipePreview || draftText.isNotEmpty() || !settingsEnabled || suggestionsDismissed) return false
    if (currentSuggestions == null) return true
    if (isRunning) return false
    if (currentSuggestions.source in setOf("busy", "model-error", "model-unavailable")) return true
    if (aiEnabled && hasHistory) {
        val hasAiOrFreq = currentSuggestions.aiSuggestions.isNotEmpty() ||
            currentSuggestions.items.any { it.type != "phrase" && it.type != "quick_phrase" } ||
            currentSuggestions.suggestions.isNotEmpty() ||
            currentSuggestions.frequentSuggestions.isNotEmpty()
        if (!hasAiOrFreq && currentSuggestions.source != "phrases-only") return true
    }
    return false
}

class ComposerFloatingOverlayState {
    var content by mutableStateOf<(@Composable () -> Unit)?>(null)
    var hasVisibleOverlay by mutableStateOf(false)
}

internal enum class FloatingSuggestionSwipeAction {
    NONE,
    DRAGGING,
    DISMISS
}

internal data class FloatingSuggestionSwipeDecision(
    val action: FloatingSuggestionSwipeAction,
    val translationYPx: Float,
    val alpha: Float
)

/**
 * Pure downward-swipe-to-dismiss arbitration for the floating suggestions strip:
 * - Yields completely to taps, upward drags, and horizontal scrolling (`|dx| >= |dy|`).
 * - Activates only on clear downward drag (`dy > touchSlopPx && dy > |dx| * 1.4f`),
 *   giving damped vertical tracking + alpha fade and dismissing on release past `dismissThresholdPx`.
 */
internal fun evaluateFloatingSuggestionSwipeDismiss(
    totalDxPx: Float,
    totalDyPx: Float,
    touchSlopPx: Float,
    dismissThresholdPx: Float,
    released: Boolean
): FloatingSuggestionSwipeDecision {
    val effectiveSlop = touchSlopPx.coerceAtLeast(1f)
    val effectiveThreshold = dismissThresholdPx.coerceAtLeast(effectiveSlop)
    if (totalDyPx <= effectiveSlop || totalDyPx <= abs(totalDxPx) * 1.4f) {
        return FloatingSuggestionSwipeDecision(
            action = FloatingSuggestionSwipeAction.NONE,
            translationYPx = 0f,
            alpha = 1f
        )
    }
    val dragPx = (totalDyPx - effectiveSlop).coerceAtLeast(0f)
    if (released) {
        return if (dragPx >= effectiveThreshold) {
            FloatingSuggestionSwipeDecision(
                action = FloatingSuggestionSwipeAction.DISMISS,
                translationYPx = effectiveThreshold,
                alpha = 0f
            )
        } else {
            FloatingSuggestionSwipeDecision(
                action = FloatingSuggestionSwipeAction.NONE,
                translationYPx = 0f,
                alpha = 1f
            )
        }
    }
    val dampedTranslation = dragPx.coerceAtMost(effectiveThreshold * 1.5f)
    val progress = (dampedTranslation / effectiveThreshold).coerceIn(0f, 1f)
    return FloatingSuggestionSwipeDecision(
        action = FloatingSuggestionSwipeAction.DRAGGING,
        translationYPx = dampedTranslation,
        alpha = (1f - progress * 0.55f).coerceIn(0.45f, 1f)
    )
}
