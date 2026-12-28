package dev.rokbot.app.ui.home

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.StartOffset
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.animateIntOffsetAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.LocalOverscrollFactory
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.PressInteraction
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import dev.rokbot.app.NativeActivityLauncher
import dev.rokbot.app.data.local.DraftEntity
import dev.rokbot.app.data.local.LocalCacheDb
import dev.rokbot.app.data.local.OutboxItemEntity
import dev.rokbot.app.data.model.AgentSummary
import dev.rokbot.app.data.model.SidebarSection
import dev.rokbot.app.ui.plugins.LucideTerminalIcon
import dev.rokbot.app.data.model.normalizedWorkbenchTabs
import dev.rokbot.app.data.remote.StreamConnectionState
import dev.rokbot.app.data.repo.ChatRepository
import dev.rokbot.app.data.repo.GroupedAgents
import dev.rokbot.app.data.repo.HomeGroupKey
import dev.rokbot.app.data.repo.HomeUiState
import dev.rokbot.app.data.repo.TranscriptNormalizer
import dev.rokbot.app.ui.chat.LocalVoiceCallController
import dev.rokbot.app.ui.chat.MinimizedCallTopBarButton
import dev.rokbot.app.ui.chat.VoiceCallSessionController
import dev.rokbot.app.ui.components.*
import dev.rokbot.app.ui.pairing.PairingScreen
import dev.rokbot.app.ui.settings.ModelSettingsSubpage
import dev.rokbot.app.ui.theme.LocalIsChinese
import dev.rokbot.app.ui.theme.LocalReducedMotion
import dev.rokbot.app.ui.theme.RokBotPalette
import dev.rokbot.app.ui.theme.TimeFormatter
import dev.rokbot.app.ui.theme.tr
import dev.rokbot.design.tokens.RokBotMotion
import dev.rokbot.design.tokens.RokBotRadius
import dev.rokbot.design.tokens.RokBotSize
import dev.rokbot.design.tokens.glassStroke
import dev.rokbot.design.tokens.glassSurface
import dev.rokbot.design.tokens.RokBotType
import dev.rokbot.nativeapp.AppUpdater
import dev.rokbot.nativeapp.ConnectionHistory
import dev.rokbot.nativeapp.Storage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlin.math.sqrt

internal val HomeSwipeSpring = spring<Float>(
    dampingRatio = 34f / (2f * sqrt(300f)),
    stiffness = 300f
)
internal val HomeElasticReboundSpring = spring<Float>(
    dampingRatio = Spring.DampingRatioNoBouncy,
    stiffness = 420f
)

internal fun computeHomeElasticOverscrollPx(
    rawPullPx: Float,
    maxOffsetPx: Float = 320f,
    resistancePx: Float = 620f
): Float {
    if (rawPullPx == 0f || maxOffsetPx <= 0f || resistancePx <= 0f) return 0f
    val sign = if (rawPullPx > 0f) 1f else -1f
    val mag = abs(rawPullPx)
    return sign * maxOffsetPx * (1f - kotlin.math.exp((-mag / resistancePx).toDouble()).toFloat())
}

internal fun computeHomeElasticStretchScale(
    overscrollPx: Float,
    maxOverscrollPx: Float,
    maxExtraStretch: Float = 0.12f
): Float {
    if (overscrollPx == 0f || maxOverscrollPx <= 0f || maxExtraStretch <= 0f) return 1f
    val fraction = (abs(overscrollPx) / maxOverscrollPx).coerceIn(0f, 1f)
    return 1f + fraction * maxExtraStretch
}

internal val HOME_SWIPE_READ_BLUE = Color(0xFF0A84FF)
internal val HOME_SWIPE_HIDE_RED = Color(0xFFE5484D)

internal enum class LeadingSwipeOutcome {
    FULL_COMMIT,
    SNAP_OPEN,
    CLOSE
}

internal fun resolveLeadingSwipeOutcome(
    dragPx: Float,
    velocityXPxPerSec: Float,
    leadingArmed: Boolean,
    snapThresholdPx: Float,
    fullSwipeThresholdPx: Float,
    disarmHysteresisPx: Float
): LeadingSwipeOutcome {
    if (dragPx <= 0f) return LeadingSwipeOutcome.CLOSE
    val fullCommit = leadingArmed && dragPx >= (fullSwipeThresholdPx - disarmHysteresisPx)
    if (fullCommit) return LeadingSwipeOutcome.FULL_COMMIT
    val snapOpen = dragPx >= snapThresholdPx || (dragPx >= snapThresholdPx * 0.45f && velocityXPxPerSec >= 550f)
    return if (snapOpen) LeadingSwipeOutcome.SNAP_OPEN else LeadingSwipeOutcome.CLOSE
}

/**
 * Piecewise `[0, 0.4, 1] -> [0.4, 0.86, 1.0]` icon scale interpolation for swipe lane arming.
 */
internal fun interpolateSwipeIconScale(armProgress: Float): Float {
    val p = armProgress.coerceIn(0f, 1f)
    return if (p <= 0.4f) {
        0.4f + (p / 0.4f) * (0.86f - 0.4f)
    } else {
        0.86f + ((p - 0.4f) / 0.6f) * (1.0f - 0.86f)
    }
}

/** Pure section reordering helper for Move up (-1) / Move down (+1). */
internal fun reorderSections(
    sections: List<SidebarSection>,
    sectionId: String,
    delta: Int
): List<SidebarSection> {
    val idx = sections.indexOfFirst { it.id == sectionId }
    if (idx < 0) return sections
    val targetIdx = idx + delta
    if (targetIdx !in sections.indices) return sections
    val mutable = sections.toMutableList()
    val moved = mutable.removeAt(idx)
    mutable.add(targetIdx, moved)
    return mutable
}

/** Pure unread/attention filter matching Home filter pills (`all` | `unread` | `attention`). */
internal fun filterAgentsByUnreadMode(
    agents: List<AgentSummary>,
    filter: String
): List<AgentSummary> {
    return when (filter.lowercase()) {
        "attention" -> agents.filter { TranscriptNormalizer.classifyGroup(it) == HomeGroupKey.PENDING }
        "unread" -> agents.filter {
            val g = TranscriptNormalizer.classifyGroup(it)
            g == HomeGroupKey.UNREAD || g == HomeGroupKey.PENDING
        }
        else -> agents
    }
}

/**
 * Splits visible filtered agents into ordered [pinnedAgents] (shown in [PinnedStrip]) and
 * remaining [unpinnedAgents] for both default Bot-grouping and 4-status grouping modes.
 */
internal fun partitionPinnedAndListAgents(
    filteredAgents: List<AgentSummary>,
    pinnedAgentIds: List<String>
): Pair<List<AgentSummary>, List<AgentSummary>> {
    val visible = filteredAgents.filter { !it.isHiddenFromSidebar }
    if (pinnedAgentIds.isEmpty()) return emptyList<AgentSummary>() to filteredAgents
    val byId = visible.associateBy { it.id }
    val pinned = pinnedAgentIds.mapNotNull { byId[it] }
    if (pinned.isEmpty()) return emptyList<AgentSummary>() to filteredAgents
    val pinnedSet = pinned.map { it.id }.toSet()
    val remaining = filteredAgents.filter { it.id !in pinnedSet }
    return pinned to remaining
}

/**
 * Computes total visible items across [PinnedStrip] and status/list buckets so an all-pinned
 * roster (e.g., 1 bot pinned, 0 unpinned) still renders [PinnedStrip] instead of an empty state.
 */
internal fun computeHomeVisibleCount(pinnedCount: Int, grouped: GroupedAgents): Int =
    pinnedCount + grouped.pending.size + grouped.running.size + grouped.unread.size + grouped.read.size

internal data class UnreadJumpTarget(
    val count: Int,
    val isAttention: Boolean,
    val targetIndex: Int,
    val isAbove: Boolean
)

/**
 * Pure viewport analysis for floating offscreen `UnreadJumpOverlay` pills.
 * [rowGroupKeys] mirrors the LazyColumn item indices (null for headers/footers, HomeGroupKey for Bot rows).
 * Returns `(aboveTarget, belowTarget)`.
 */
internal fun computeUnreadJumpTargets(
    rowGroupKeys: List<HomeGroupKey?>,
    visibleIndices: Set<Int>
): Pair<UnreadJumpTarget?, UnreadJumpTarget?> {
    if (rowGroupKeys.isEmpty() || visibleIndices.isEmpty()) return null to null
    val firstVisible = visibleIndices.minOrNull() ?: return null to null
    val lastVisible = visibleIndices.maxOrNull() ?: return null to null

    var abovePendingCount = 0
    var abovePendingIdx = -1
    var aboveUnreadCount = 0
    var aboveUnreadIdx = -1
    for (i in 0 until firstVisible) {
        when (rowGroupKeys[i]) {
            HomeGroupKey.PENDING -> {
                abovePendingCount += 1
                abovePendingIdx = i // nearest above viewport
            }
            HomeGroupKey.UNREAD -> {
                aboveUnreadCount += 1
                aboveUnreadIdx = i
            }
            else -> Unit
        }
    }

    var belowPendingCount = 0
    var belowPendingIdx = -1
    var belowUnreadCount = 0
    var belowUnreadIdx = -1
    for (i in (lastVisible + 1) until rowGroupKeys.size) {
        when (rowGroupKeys[i]) {
            HomeGroupKey.PENDING -> {
                belowPendingCount += 1
                if (belowPendingIdx < 0) belowPendingIdx = i // nearest below viewport
            }
            HomeGroupKey.UNREAD -> {
                belowUnreadCount += 1
                if (belowUnreadIdx < 0) belowUnreadIdx = i
            }
            else -> Unit
        }
    }

    val above = when {
        abovePendingCount > 0 -> UnreadJumpTarget(abovePendingCount, isAttention = true, targetIndex = abovePendingIdx, isAbove = true)
        aboveUnreadCount > 0 -> UnreadJumpTarget(aboveUnreadCount, isAttention = false, targetIndex = aboveUnreadIdx, isAbove = true)
        else -> null
    }
    val below = when {
        belowPendingCount > 0 -> UnreadJumpTarget(belowPendingCount, isAttention = true, targetIndex = belowPendingIdx, isAbove = false)
        belowUnreadCount > 0 -> UnreadJumpTarget(belowUnreadCount, isAttention = false, targetIndex = belowUnreadIdx, isAbove = false)
        else -> null
    }
    return above to below
}

internal fun zhEn(isZh: Boolean, zh: String, en: String): String = if (isZh) zh else en

internal fun failMsg(isZh: Boolean, err: Throwable): String =
    (if (isZh) "操作失败：" else "Action failed: ") + (err.message ?: if (isZh) "未知错误" else "unknown error")
