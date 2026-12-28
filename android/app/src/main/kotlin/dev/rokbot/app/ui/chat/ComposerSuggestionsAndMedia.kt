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

/**
 * Floating frosted Suggestions Strip (`36.dp` total height with `28.dp` frosted glass chips,
 * subtle floating shadow, horizontal scroll edge fade, empty-space touch passthrough to the
 * transcript underneath, back-swipe lock during horizontal scroll, and downward swipe-to-dismiss).
 */
@Composable
internal fun SuggestionsBarRow(
    chips: List<SuggestionChipItem>,
    isLocalMatchMode: Boolean,
    isLoading: Boolean,
    interactive: Boolean = true,
    onTap: (SuggestionChipItem) -> Unit,
    onLongPress: (SuggestionChipItem) -> Unit,
    onDismiss: () -> Unit
) {
    val colors = RokBotPalette
    val density = LocalDensity.current
    val scope = rememberCoroutineScope()
    val scrollState = rememberScrollState()
    val latestOnDismiss by rememberUpdatedState(onDismiss)
    val dragOffsetY = remember { Animatable(0f) }
    var dragAlpha by remember { mutableFloatStateOf(1f) }
    val dismissThresholdPx = with(density) { 22.dp.toPx() }
    var showSkeletonsAfterGrace by remember(isLoading) { mutableStateOf(false) }
    var hadSkeletons by remember { mutableStateOf(false) }
    LaunchedEffect(isLoading) {
        if (isLoading) {
            delay(140L)
            showSkeletonsAfterGrace = true
            hadSkeletons = true
        } else {
            showSkeletonsAfterGrace = false
        }
    }
    LaunchedEffect(chips, isLoading) {
        if (!isLoading && chips.isNotEmpty() && hadSkeletons) {
            delay((chips.size * RokBotMotion.chipStaggerMs + RokBotMotion.chipFadeInMs).toLong())
            hadSkeletons = false
        }
    }
    LaunchedEffect(interactive) {
        if (interactive) {
            dragOffsetY.snapTo(0f)
            dragAlpha = 1f
        }
    }

    // Outer Row intentionally carries NO pointerInput so empty space between short chips
    // and the right-pinned dismiss pill passes clicks and scrolls directly to LazyColumn.
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(36.dp)
            .graphicsLayer {
                translationY = dragOffsetY.value
                alpha = dragAlpha
            },
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        val fadeWidthPx = with(density) { 18.dp.toPx() }
        val swipeDismissModifier = if (interactive) {
            Modifier.pointerInput(dismissThresholdPx) {
                val touchSlop = viewConfiguration.touchSlop
                awaitEachGesture {
                    val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                    var totalDx = 0f
                    var totalDy = 0f
                    var lockedAxis = 0 // 0 = undecided, 1 = horizontal/up (yield), 2 = down (dismiss)
                    var lastDecision = FloatingSuggestionSwipeDecision(
                        action = FloatingSuggestionSwipeAction.NONE,
                        translationYPx = 0f,
                        alpha = 1f
                    )
                    while (true) {
                        val event = awaitPointerEvent(pass = PointerEventPass.Initial)
                        val change = event.changes.firstOrNull { it.id == down.id } ?: break
                        if (!change.pressed) {
                            if (lockedAxis == 2) {
                                change.consume()
                                val releaseDecision = evaluateFloatingSuggestionSwipeDismiss(
                                    totalDxPx = totalDx,
                                    totalDyPx = totalDy,
                                    touchSlopPx = touchSlop,
                                    dismissThresholdPx = dismissThresholdPx,
                                    released = true
                                )
                                if (releaseDecision.action == FloatingSuggestionSwipeAction.DISMISS) {
                                    latestOnDismiss()
                                } else {
                                    dragAlpha = 1f
                                    scope.launch {
                                        dragOffsetY.animateTo(0f, spring(dampingRatio = 0.82f, stiffness = 520f))
                                    }
                                }
                            }
                            break
                        }
                        val dx = change.position.x - change.previousPosition.x
                        val dy = change.position.y - change.previousPosition.y
                        totalDx += dx
                        totalDy += dy
                        if (lockedAxis == 0) {
                            if (abs(totalDx) > touchSlop && abs(totalDx) >= abs(totalDy)) {
                                lockedAxis = 1
                            } else if (totalDy < -touchSlop && abs(totalDy) > abs(totalDx)) {
                                lockedAxis = 1
                            } else {
                                val probe = evaluateFloatingSuggestionSwipeDismiss(
                                    totalDxPx = totalDx,
                                    totalDyPx = totalDy,
                                    touchSlopPx = touchSlop,
                                    dismissThresholdPx = dismissThresholdPx,
                                    released = false
                                )
                                if (probe.action == FloatingSuggestionSwipeAction.DRAGGING) {
                                    lockedAxis = 2
                                    lastDecision = probe
                                    change.consume()
                                    dragAlpha = probe.alpha
                                    scope.launch { dragOffsetY.snapTo(probe.translationYPx) }
                                }
                            }
                        } else if (lockedAxis == 2) {
                            change.consume()
                            val decision = evaluateFloatingSuggestionSwipeDismiss(
                                totalDxPx = totalDx,
                                totalDyPx = totalDy,
                                touchSlopPx = touchSlop,
                                dismissThresholdPx = dismissThresholdPx,
                                released = false
                            )
                            lastDecision = decision
                            dragAlpha = decision.alpha
                            scope.launch { dragOffsetY.snapTo(decision.translationYPx) }
                        }
                    }
                    if (lockedAxis == 2 && lastDecision.action != FloatingSuggestionSwipeAction.DISMISS && dragOffsetY.value != 0f) {
                        dragAlpha = 1f
                        scope.launch {
                            dragOffsetY.animateTo(0f, spring(dampingRatio = 0.82f, stiffness = 520f))
                        }
                    }
                }
            }
        } else {
            Modifier
        }

        // weight(1f, fill = false) wraps tightly around short chip lists so empty trailing space
        // stays non-intercepting, while overflowing chip lists scroll smoothly with edge fade.
        Box(
            modifier = Modifier
                .weight(1f, fill = false)
                .padding(end = 6.dp)
                .then(swipeDismissModifier)
                .then(
                    if (scrollState.canScrollBackward || scrollState.canScrollForward) {
                        Modifier
                            .graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
                            .drawWithContent {
                                drawContent()
                                val w = size.width
                                if (w > fadeWidthPx * 2f) {
                                    if (scrollState.canScrollBackward) {
                                        drawRect(
                                            brush = Brush.horizontalGradient(
                                                colors = listOf(Color.Transparent, Color.Black),
                                                startX = 0f,
                                                endX = fadeWidthPx
                                            ),
                                            blendMode = BlendMode.DstIn
                                        )
                                    }
                                    if (scrollState.canScrollForward) {
                                        drawRect(
                                            brush = Brush.horizontalGradient(
                                                colors = listOf(Color.Black, Color.Transparent),
                                                startX = w - fadeWidthPx,
                                                endX = w
                                            ),
                                            blendMode = BlendMode.DstIn
                                        )
                                    }
                                }
                            }
                    } else {
                        Modifier
                    }
                )
        ) {
            Row(
                modifier = Modifier
                    .then(if (interactive) Modifier.holdBackSwipeWhileDragging() else Modifier)
                    .horizontalScroll(scrollState, enabled = interactive)
                    .padding(vertical = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                chips.forEachIndexed { idx, chip ->
                    val shouldStaggerReveal = hadSkeletons &&
                        !isLocalMatchMode &&
                        chip.kind != SuggestionChipKind.LOCAL_MATCH &&
                        chip.kind != SuggestionChipKind.PHRASE
                    val chipAlpha = if (!shouldStaggerReveal) {
                        1f
                    } else {
                        var visible by remember(chip.text) { mutableStateOf(false) }
                        LaunchedEffect(chip.text) {
                            delay(idx * RokBotMotion.chipStaggerMs.toLong())
                            visible = true
                        }
                        val anim by animateFloatAsState(
                            targetValue = if (visible) 1f else 0f,
                            animationSpec = tween(RokBotMotion.chipFadeInMs),
                            label = "chip_fade"
                        )
                        anim
                    }
                    val chipInteraction = remember(chip.text) { MutableInteractionSource() }
                    Surface(
                        shape = RoundedCornerShape(RokBotRadius.pill),
                        color = colors.glassSurface,
                        border = BorderStroke(1.dp, colors.glassStroke),
                        shadowElevation = 0.dp,
                        tonalElevation = 0.dp,
                        modifier = Modifier
                            .alpha(chipAlpha)
                            .height(28.dp)
                            .widthIn(max = 208.dp)
                            .rokBotSoftShadow(shapeRadiusDp = 14.dp, blurRadius = 8.dp, alpha = 0.08f)
                            .rokBotPressScale(
                                enabled = interactive,
                                pressedScale = 0.95f,
                                interactionSource = chipInteraction
                            )
                            .clip(RoundedCornerShape(RokBotRadius.pill))
                            .combinedClickable(
                                enabled = interactive,
                                interactionSource = chipInteraction,
                                indication = null,
                                onClick = { onTap(chip) },
                                onLongClick = { onLongPress(chip) }
                            )
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 11.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            val leadingIcon = when (chip.kind) {
                                SuggestionChipKind.PHRASE -> Icons.Rounded.Bolt
                                SuggestionChipKind.AI -> Icons.Rounded.AutoAwesome
                                SuggestionChipKind.FREQUENT -> Icons.Rounded.History
                                SuggestionChipKind.LOCAL_MATCH -> Icons.Rounded.SubdirectoryArrowRight
                            }
                            Icon(
                                imageVector = leadingIcon,
                                contentDescription = null,
                                tint = colors.textMuted,
                                modifier = Modifier.size(13.dp)
                            )
                            Spacer(Modifier.width(4.dp))
                            Text(
                                text = chip.text,
                                color = colors.textPrimary.copy(alpha = 0.88f),
                                fontSize = 12.5.sp,
                                fontWeight = FontWeight.Medium,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                }

                if (isLoading && showSkeletonsAfterGrace) {
                    val shimmerWidths = remember { listOf(86.dp, 118.dp, 72.dp) }
                    shimmerWidths.forEachIndexed { idx, w ->
                        var showShimmer by remember { mutableStateOf(false) }
                        LaunchedEffect(idx) {
                            delay(idx * 120L)
                            showShimmer = true
                        }
                        if (showShimmer) {
                            ShimmerBox(modifier = Modifier.width(w).height(28.dp))
                        }
                    }
                }
            }
        }

        FloatingDismissPillButton(
            contentDescription = tr("关闭建议", "Dismiss suggestions"),
            enabled = interactive,
            onClick = onDismiss
        )
    }
}

internal data class MentionPopupResolution(
    val showEveryone: Boolean,
    val agents: List<AgentSummary>,
    val showNoMatches: Boolean,
    val shouldDisplay: Boolean
)

/**
 * Resolves `@` popup items cleanly:
 * - Prepend `@everyone` ONLY when `isGroupChat && agents.size >= 2`
 * - Multi-word unmatched queries auto-hide (`shouldDisplay = false`)
 * - Single-word unmatched queries show `"No matches"` (`showNoMatches = true`)
 */
internal fun resolveMentionPopup(
    query: String,
    isGroupChat: Boolean,
    agents: List<AgentSummary>
): MentionPopupResolution {
    val cleanQuery = query.trim()
    val showEveryone = isGroupChat && agents.size >= 2 &&
        (cleanQuery.isEmpty() || "everyone".contains(cleanQuery, ignoreCase = true) || "所有人".contains(cleanQuery))
    val matchedAgents = agents.filter {
        cleanQuery.isEmpty() ||
            it.name.contains(cleanQuery, ignoreCase = true) ||
            it.id.contains(cleanQuery, ignoreCase = true)
    }.take(6)

    if (showEveryone || matchedAgents.isNotEmpty()) {
        return MentionPopupResolution(
            showEveryone = showEveryone,
            agents = matchedAgents,
            showNoMatches = false,
            shouldDisplay = true
        )
    }
    val isMultiWord = query.any { it.isWhitespace() }
    return if (isMultiWord) {
        MentionPopupResolution(
            showEveryone = false,
            agents = emptyList(),
            showNoMatches = false,
            shouldDisplay = false
        )
    } else {
        MentionPopupResolution(
            showEveryone = false,
            agents = emptyList(),
            showNoMatches = true,
            shouldDisplay = true
        )
    }
}

@Composable
internal fun MentionSuggestionMenu(
    prefix: String,
    query: String,
    isGroupChat: Boolean,
    agents: List<AgentSummary>,
    allAgents: List<AgentSummary>,
    gatewayUrl: String?,
    groupMemberIds: Set<String>,
    skills: List<SkillItem> = emptyList(),
    onPick: (String) -> Unit
) {
    val colors = RokBotPalette
    val isZh = LocalIsChinese.current
    val mentionResolution = remember(prefix, query, isGroupChat, agents) {
        if (prefix == "@") resolveMentionPopup(query, isGroupChat, agents) else null
    }
    val commandCandidates = remember(prefix, query, isGroupChat, skills, isZh) {
        if (prefix != "@") {
            val builtIn = buildList {
                if (!isGroupChat) {
                    add(Triple("/call", if (isZh) "发起语音通话" else "Start voice call", false))
                }
                add(Triple("/compact", if (isZh) "压缩上下文" else "Compact context", false))
                add(Triple("/fresh", if (isZh) "开启新对话" else "Start fresh conversation", false))
                add(Triple("/computer", if (isZh) "打开电脑视图" else "Open computer viewer", false))
                add(Triple("/search", if (isZh) "搜索对话" else "Search conversation", false))
            }
            val skillCmds = skills.mapNotNull { sk ->
                val rawSlug = (sk.name.takeIf { it.isNotBlank() } ?: sk.id)
                    .trim()
                    .replace(Regex("\\s+"), "-")
                if (rawSlug.isEmpty()) return@mapNotNull null
                val cmd = "/$rawSlug"
                val desc = sk.description?.trim().orEmpty().ifBlank { sk.name }
                Triple(cmd, desc, true)
            }
            (builtIn + skillCmds)
                .distinctBy { it.first.lowercase(Locale.US) }
                .filter { (cmd, desc, _) ->
                    query.isBlank() ||
                        cmd.contains(query, ignoreCase = true) ||
                        desc.contains(query, ignoreCase = true)
                }
                .take(8)
        } else emptyList()
    }
    if (prefix == "@" && mentionResolution?.shouldDisplay != true) return
    if (prefix != "@" && commandCandidates.isEmpty()) return

    Surface(
        shape = RoundedCornerShape(22.dp),
        color = colors.glassSurface,
        border = BorderStroke(1.dp, colors.glassStroke),
        shadowElevation = 0.dp,
        tonalElevation = 0.dp,
        modifier = Modifier
            .fillMaxWidth()
            .padding(bottom = 6.dp)
            .rokBotSoftShadow(shapeRadiusDp = 22.dp)
    ) {
        Column {
            if (prefix == "@" && mentionResolution != null) {
                val showEveryone = mentionResolution.showEveryone
                val agentCandidates = mentionResolution.agents
                if (mentionResolution.showNoMatches) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = tr("无匹配成员", "No matches"),
                            color = colors.textMuted,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.Medium
                        )
                    }
                }
                if (showEveryone) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { onPick("@everyone") }
                            .padding(horizontal = 14.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Box(
                            modifier = Modifier
                                .size(24.dp)
                                .clip(CircleShape)
                                .background(colors.bgSurface2),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.Groups,
                                contentDescription = null,
                                tint = colors.textSecondary,
                                modifier = Modifier.size(16.dp)
                            )
                        }
                        Spacer(Modifier.width(10.dp))
                        Text("everyone", color = colors.textPrimary, fontWeight = FontWeight.Medium, fontSize = 15.sp)
                    }
                    if (agentCandidates.isNotEmpty()) {
                        HorizontalDivider(
                            modifier = Modifier.padding(start = 48.dp),
                            thickness = RokBotSize.divider,
                            color = colors.borderSubtle
                        )
                    }
                }
                agentCandidates.forEachIndexed { idx, bot ->
                    val token = "@${bot.name.ifBlank { bot.id }}"
                    val isMember = bot.id in groupMemberIds
                    if (idx > 0) {
                        HorizontalDivider(
                            modifier = Modifier.padding(start = 48.dp),
                            thickness = RokBotSize.divider,
                            color = colors.borderSubtle
                        )
                    }
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { onPick(token) }
                            .padding(horizontal = 14.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        AgentAvatar(
                            agent = bot,
                            allAgents = allAgents,
                            gatewayUrl = gatewayUrl,
                            size = 24.dp
                        )
                        Spacer(Modifier.width(10.dp))
                        Text(bot.name.ifBlank { bot.id }, color = colors.textPrimary, fontWeight = FontWeight.Medium, fontSize = 15.sp)
                        if (isMember) {
                            Spacer(Modifier.width(6.dp))
                            Surface(
                                shape = RoundedCornerShape(RokBotRadius.pill),
                                color = colors.blueAccent.copy(alpha = 0.14f)
                            ) {
                                Text(
                                    text = tr("群成员", "Member"),
                                    color = colors.blueAccent,
                                    fontSize = 10.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    modifier = Modifier.padding(horizontal = 6.dp, vertical = 1.dp)
                                )
                            }
                        }
                        if (bot.title.isNotBlank()) {
                            Spacer(Modifier.width(8.dp))
                            Text(bot.title, color = colors.textMuted, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
            } else {
                commandCandidates.forEachIndexed { idx, (token, desc, isSkill) ->
                    if (idx > 0) {
                        HorizontalDivider(
                            modifier = Modifier.padding(start = 14.dp),
                            thickness = RokBotSize.divider,
                            color = colors.borderSubtle
                        )
                    }
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { onPick(token) }
                            .padding(horizontal = 14.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = token,
                            color = if (isSkill) Color(0xFFFF9800) else colors.textPrimary,
                            fontWeight = FontWeight.SemiBold,
                            fontSize = 14.sp
                        )
                        if (isSkill) {
                            Spacer(Modifier.width(6.dp))
                            Surface(
                                shape = RoundedCornerShape(RokBotRadius.pill),
                                color = Color(0xFFFF9800).copy(alpha = 0.14f)
                            ) {
                                Text(
                                    text = tr("技能", "Skill"),
                                    color = Color(0xFFFF9800),
                                    fontSize = 10.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    modifier = Modifier.padding(horizontal = 6.dp, vertical = 1.dp)
                                )
                            }
                        }
                        if (desc.isNotBlank()) {
                            Spacer(Modifier.width(10.dp))
                            Text(desc, color = colors.textMuted, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
            }
        }
    }
}

internal fun iconForFileMime(mimeType: String?, name: String) = when {
    mimeType?.contains("pdf", ignoreCase = true) == true || name.endsWith(".pdf", true) -> Icons.Rounded.PictureAsPdf
    mimeType?.startsWith("audio/", ignoreCase = true) == true || name.endsWith(".mp3", true) || name.endsWith(".wav", true) -> Icons.Rounded.AudioFile
    mimeType?.contains("zip", ignoreCase = true) == true || name.endsWith(".zip", true) || name.endsWith(".tar", true) -> Icons.Rounded.FolderZip
    else -> Icons.Rounded.Description
}

internal fun formatFileSizeShort(bytes: Long): String {
    if (bytes <= 0L) return ""
    val kb = bytes / 1024.0
    if (kb < 1024.0) return "%.0f KB".format(kb.coerceAtLeast(1.0))
    val mb = kb / 1024.0
    return "%.1f MB".format(mb)
}

@SuppressLint("MissingPermission")
internal suspend fun recordDictationPcm16(
    sampleRate: Int,
    keepRecording: () -> Boolean,
    isPaused: () -> Boolean = { false },
    onLevel: (Float) -> Unit,
    onSnapshot: ((ByteArray) -> Unit)? = null,
    onSizeLimitReached: () -> Unit
): ByteArray {
    val minBuf = AudioRecord.getMinBufferSize(sampleRate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
    if (minBuf <= 0) error("AudioRecord unsupported")
    val recorder = AudioRecord(
        MediaRecorder.AudioSource.VOICE_RECOGNITION,
        sampleRate,
        AudioFormat.CHANNEL_IN_MONO,
        AudioFormat.ENCODING_PCM_16BIT,
        maxOf(minBuf, sampleRate)
    )
    if (recorder.state != AudioRecord.STATE_INITIALIZED) {
        recorder.release()
        error("AudioRecord failed to initialize")
    }
    val out = ByteArrayOutputStream()
    val buf = ByteArray(2048)
    var lastSnapMs = System.currentTimeMillis()
    var lastSnapBytes = 0
    try {
        recorder.startRecording()
        while (currentCoroutineContext().isActive && keepRecording()) {
            val read = recorder.read(buf, 0, buf.size)
            if (isPaused()) {
                onLevel(0f)
                continue
            }
            if (read > 0) {
                if (out.size() + read > MAX_DICTATION_PCM_BYTES) {
                    val remaining = (MAX_DICTATION_PCM_BYTES - out.size()).coerceAtLeast(0)
                    if (remaining > 0) out.write(buf, 0, remaining)
                    onSizeLimitReached()
                    break
                }
                out.write(buf, 0, read)
                var peak = 0
                var i = 0
                while (i + 1 < read) {
                    val sample = ((buf[i + 1].toInt() shl 8) or (buf[i].toInt() and 0xFF)).toShort().toInt()
                    peak = maxOf(peak, abs(sample))
                    i += 2
                }
                onLevel((peak / 32768f).coerceIn(0f, 1f))
                if (onSnapshot != null) {
                    val now = System.currentTimeMillis()
                    if (out.size() - lastSnapBytes >= 16_000 && now - lastSnapMs >= 900L) {
                        lastSnapBytes = out.size()
                        lastSnapMs = now
                        onSnapshot(out.toByteArray())
                    }
                }
            }
        }
    } finally {
        onLevel(0f)
        runCatching {
            recorder.stop()
            recorder.release()
        }
    }
    return out.toByteArray()
}

internal fun wrapWavHeader(pcmData: ByteArray, sampleRate: Int): ByteArray {
    val totalDataLen = pcmData.size + 36
    val byteRate = sampleRate * 2
    val header = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN).apply {
        put("RIFF".toByteArray())
        putInt(totalDataLen)
        put("WAVE".toByteArray())
        put("fmt ".toByteArray())
        putInt(16)
        putShort(1.toShort())
        putShort(1.toShort())
        putInt(sampleRate)
        putInt(byteRate)
        putShort(2.toShort())
        putShort(16.toShort())
        put("data".toByteArray())
        putInt(pcmData.size)
    }.array()
    return header + pcmData
}

/**
 * Extracts a crisp first-frame thumbnail for a queued local video `content://` or file path
 * so pre-send composer attachments never render as blank gray tiles.
 */
internal suspend fun extractLocalVideoThumbnail(
    context: Context,
    rawUri: String
): ImageBitmap? = withContext(Dispatchers.IO) {
    runCatching {
        val retriever = MediaMetadataRetriever()
        try {
            if (rawUri.startsWith("content://", ignoreCase = true) || rawUri.startsWith("file://", ignoreCase = true)) {
                retriever.setDataSource(context, Uri.parse(rawUri))
            } else {
                retriever.setDataSource(rawUri)
            }
            val raw = retriever.getFrameAtTime(100_000L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                ?: retriever.getFrameAtTime(0L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                ?: retriever.frameAtTime
                ?: return@runCatching null
            val maxDim = maxOf(raw.width, raw.height)
            val scaled = if (maxDim > 256 && raw.width > 0 && raw.height > 0) {
                val ratio = 256f / maxDim.toFloat()
                val w = (raw.width * ratio).toInt().coerceAtLeast(1)
                val h = (raw.height * ratio).toInt().coerceAtLeast(1)
                Bitmap.createScaledBitmap(raw, w, h, true).also {
                    if (it !== raw) raw.recycle()
                }
            } else {
                raw
            }
            scaled.asImageBitmap()
        } finally {
            runCatching { retriever.release() }
        }
    }.getOrNull()
}

internal suspend fun extractLocalVideoDurationMs(
    context: Context,
    rawUri: String
): Long? = withContext(Dispatchers.IO) {
    runCatching {
        val retriever = MediaMetadataRetriever()
        try {
            if (rawUri.startsWith("content://", ignoreCase = true) || rawUri.startsWith("file://", ignoreCase = true)) {
                retriever.setDataSource(context, Uri.parse(rawUri))
            } else {
                retriever.setDataSource(rawUri)
            }
            retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull()
        } finally {
            runCatching { retriever.release() }
        }
    }.getOrNull()
}

@Composable
internal fun ComposerInlineQuotePill(
    quote: QuoteState,
    onClick: () -> Unit,
    onDismiss: () -> Unit
) {
    val colors = RokBotPalette
    val quoteText = remember(quote.authorName, quote.excerpt, colors.textSecondary, colors.textMuted) {
        buildAnnotatedString {
            val author = quote.authorName?.takeIf { it.isNotBlank() }
            if (author != null) {
                withStyle(SpanStyle(color = colors.textSecondary, fontWeight = FontWeight.Medium)) {
                    append("$author: ")
                }
            }
            withStyle(SpanStyle(color = colors.textMuted)) {
                append(quote.excerpt)
            }
        }
    }

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = 14.dp, end = 10.dp, top = 8.dp, bottom = 2.dp)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(8.dp))
                .clickable(onClick = onClick)
                .padding(vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(
                imageVector = Icons.AutoMirrored.Rounded.Reply,
                contentDescription = null,
                tint = colors.textMuted,
                modifier = Modifier.size(12.dp)
            )
            Spacer(Modifier.width(5.dp))
            Text(
                text = quoteText,
                fontSize = 11.5.sp,
                lineHeight = 15.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f)
            )
            Spacer(Modifier.width(4.dp))
            Box(
                modifier = Modifier
                    .size(20.dp)
                    .clip(CircleShape)
                    .clickable(onClick = onDismiss),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = Icons.Rounded.Close,
                    contentDescription = tr("取消引用", "Clear quote"),
                    tint = colors.textMuted,
                    modifier = Modifier.size(13.dp)
                )
            }
        }
    }
}
