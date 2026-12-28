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

/**
 * Clean 1.31.0 sentence-case section header (`ref-02-home-status.png`):
 * - Zero folder icons anywhere
 * - Title normalized to 32-char limit with `weight(1f, fill = false)` & `Ellipsis`
 * - Decoupled subtle count + rotating chevron (`-90° ↔ 0°`) + optional `…` menu button so count & chevron NEVER get ellipsized away
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun SectionGroupHeader(
    title: String,
    count: Int,
    collapsed: Boolean,
    onToggle: () -> Unit,
    alwaysShowCount: Boolean = false,
    trailingActionLabel: String? = null,
    onTrailingAction: (() -> Unit)? = null,
    onRenameSection: (() -> Unit)? = null,
    onEditSectionBots: (() -> Unit)? = null,
    onMoveUp: (() -> Unit)? = null,
    onMoveDown: (() -> Unit)? = null,
    onDeleteSection: (() -> Unit)? = null
) {
    val colors = RokBotPalette
    val isZh = LocalIsChinese.current
    val displayTitle = remember(title) { SidebarSection.normalizeTitle(title).ifBlank { title.trim() } }
    val showCount = collapsed || alwaysShowCount
    val hasMenu = onRenameSection != null || onEditSectionBots != null || onMoveUp != null || onMoveDown != null || onDeleteSection != null
    val reducedMotion = LocalReducedMotion.current
    var showMenu by remember { mutableStateOf(false) }
    val rotation by animateFloatAsState(
        targetValue = if (collapsed) 0f else 90f,
        animationSpec = if (reducedMotion) snap() else tween(durationMillis = if (collapsed) 200 else 240),
        label = "chevron_rot"
    )
    val a11yLabel = if (isZh) {
        "$displayTitle，$count 个会话"
    } else {
        "$displayTitle, $count ${if (count == 1) "chat" else "chats"}"
    }

    Surface(
        color = Color.Transparent,
        modifier = Modifier
            .fillMaxWidth()
            .semantics { contentDescription = a11yLabel }
            .combinedClickable(
                onClick = onToggle,
                onLongClick = if (hasMenu) ({ showMenu = true }) else null
            )
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(start = 20.dp, end = 12.dp, top = 10.dp, bottom = 6.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            // Decoupled cluster inside weight(1f): count + chevron are measured first so title ellipsizes cleanly before them
            Row(
                modifier = Modifier.weight(1f),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = displayTitle,
                    color = colors.textMuted,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Medium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false)
                )
                if (showCount) {
                    Spacer(Modifier.width(6.dp))
                    Text(
                        text = count.toString(),
                        color = colors.textMuted.copy(alpha = 0.78f),
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Normal,
                        maxLines = 1,
                        softWrap = false
                    )
                }
                Spacer(Modifier.width(4.dp))
                Icon(
                    imageVector = Icons.AutoMirrored.Rounded.KeyboardArrowRight,
                    contentDescription = if (collapsed) "Collapsed" else "Expanded",
                    tint = colors.textMuted,
                    modifier = Modifier
                        .size(16.dp)
                        .rotate(rotation)
                )
            }
            if (!trailingActionLabel.isNullOrBlank() && onTrailingAction != null) {
                Surface(
                    onClick = onTrailingAction,
                    shape = RoundedCornerShape(RokBotRadius.pill),
                    color = HOME_SWIPE_READ_BLUE.copy(alpha = if (colors.isDark) 0.22f else 0.11f),
                    border = BorderStroke(RokBotSize.border, HOME_SWIPE_READ_BLUE.copy(alpha = 0.35f)),
                    modifier = Modifier.height(26.dp)
                ) {
                    Box(
                        modifier = Modifier.padding(horizontal = 10.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = trailingActionLabel,
                            color = HOME_SWIPE_READ_BLUE,
                            fontSize = 11.5.sp,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 1
                        )
                    }
                }
            }
            if (hasMenu) {
                Spacer(Modifier.width(4.dp))
                Box {
                    IconButton(
                        onClick = { showMenu = true },
                        modifier = Modifier.size(28.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.MoreHoriz,
                            contentDescription = tr("管理分组", "Manage section"),
                            tint = colors.textMuted,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                    DropdownMenu(
                        expanded = showMenu,
                        onDismissRequest = { showMenu = false },
                        containerColor = colors.bgCard
                    ) {
                        onRenameSection?.let { rename ->
                            DropdownMenuItem(
                                text = { Text(tr("重命名分组", "Rename section")) },
                                leadingIcon = { Icon(Icons.Rounded.Edit, contentDescription = null) },
                                onClick = {
                                    showMenu = false
                                    rename()
                                }
                            )
                        }
                        onEditSectionBots?.let { editBots ->
                            DropdownMenuItem(
                                text = { Text(tr("管理分组 Bot", "Edit Bots in section")) },
                                leadingIcon = { Icon(Icons.Rounded.Checklist, contentDescription = null) },
                                onClick = {
                                    showMenu = false
                                    editBots()
                                }
                            )
                        }
                        onMoveUp?.let { up ->
                            DropdownMenuItem(
                                text = { Text(tr("上移分组", "Move up")) },
                                leadingIcon = { Icon(Icons.Rounded.ArrowUpward, contentDescription = null) },
                                onClick = {
                                    showMenu = false
                                    up()
                                }
                            )
                        }
                        onMoveDown?.let { down ->
                            DropdownMenuItem(
                                text = { Text(tr("下移分组", "Move down")) },
                                leadingIcon = { Icon(Icons.Rounded.ArrowDownward, contentDescription = null) },
                                onClick = {
                                    showMenu = false
                                    down()
                                }
                            )
                        }
                        onDeleteSection?.let { del ->
                            DropdownMenuItem(
                                text = { Text(tr("删除分组", "Delete section"), color = colors.danger) },
                                leadingIcon = { Icon(Icons.Rounded.DeleteOutline, contentDescription = null, tint = colors.danger) },
                                onClick = {
                                    showMenu = false
                                    del()
                                }
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun HiddenChatsSectionRow(
    count: Int,
    onClick: () -> Unit
) {
    val colors = RokBotPalette
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(horizontal = 20.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Icon(
            imageVector = Icons.Rounded.VisibilityOff,
            contentDescription = null,
            tint = colors.textMuted,
            modifier = Modifier.size(18.dp)
        )
        Spacer(Modifier.width(10.dp))
        Text(
            text = tr("已隐藏的 Bot", "Hidden Bots"),
            color = colors.textMuted,
            fontSize = 14.sp,
            fontWeight = FontWeight.Medium,
            modifier = Modifier.weight(1f)
        )
        Text(
            text = count.toString(),
            color = colors.textMuted,
            fontSize = 13.sp
        )
        Spacer(Modifier.width(4.dp))
        Icon(
            imageVector = Icons.AutoMirrored.Rounded.KeyboardArrowRight,
            contentDescription = null,
            tint = colors.textMuted,
            modifier = Modifier.size(18.dp)
        )
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun PinnedStrip(
    pinnedAgents: List<AgentSummary>,
    allAgents: List<AgentSummary>,
    mainAgentId: String? = null,
    gatewayUrl: String?,
    isOffline: Boolean,
    onPrewarmAgent: (AgentSummary) -> Unit = {},
    onClickAgent: (AgentSummary) -> Unit,
    onLongPressAgent: (AgentSummary, Rect) -> Unit
) {
    val colors = RokBotPalette
    val density = LocalDensity.current
    val reducedMotion = LocalReducedMotion.current
    val tileHeightDp = 136.dp
    val rowGapDp = 8.dp

    BoxWithConstraints(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 12.dp)
    ) {
        val totalRows = ((pinnedAgents.size + 2) / 3).coerceAtLeast(1)
        val totalHeightDp = tileHeightDp * totalRows + rowGapDp * (totalRows - 1).coerceAtLeast(0)
        val containerWidthPx = with(density) { maxWidth.toPx() }
        val slotWidthDp = maxWidth / 3f
        val slotWidthPx = containerWidthPx / 3f
        val rowHeightPx = with(density) { tileHeightDp.toPx() }
        val rowGapPx = with(density) { rowGapDp.toPx() }

        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(totalHeightDp)
        ) {
            pinnedAgents.forEachIndexed { idx, agent ->
                key(agent.id) {
                    val rowIdx = idx / 3
                    val colIdx = idx % 3
                    val itemsInRow = minOf(3, pinnedAgents.size - rowIdx * 3)
                    val rowStartX = (containerWidthPx - itemsInRow * slotWidthPx) / 2f
                    val targetOffset = IntOffset(
                        x = (rowStartX + colIdx * slotWidthPx).roundToInt(),
                        y = (rowIdx * (rowHeightPx + rowGapPx)).roundToInt()
                    )
                    val animatedOffset by animateIntOffsetAsState(
                        targetValue = targetOffset,
                        animationSpec = if (reducedMotion) {
                            snap()
                        } else {
                            spring(dampingRatio = 1.0f, stiffness = 1000f)
                        },
                        label = "pinned_slot_glide_${agent.id}"
                    )

                    val groupKey = TranscriptNormalizer.classifyGroup(agent)
                    val showUnreadDot = TranscriptNormalizer.shouldShowUnreadDot(agent, groupKey)
                    val mainBot = isMainBot(agent, mainAgentId ?: allAgents.firstOrNull { it.isMain }?.id)
                    val coordsRef = remember(agent.id) { arrayOfNulls<LayoutCoordinates>(1) }
                    val tileInteraction = remember(agent.id) { MutableInteractionSource() }
                    LaunchedEffect(tileInteraction, agent.id) {
                        tileInteraction.interactions.collect { interaction ->
                            if (interaction is PressInteraction.Press) {
                                onPrewarmAgent(agent)
                            }
                        }
                    }

                    Column(
                        modifier = Modifier
                            .offset { animatedOffset }
                            .width(slotWidthDp)
                            .height(tileHeightDp)
                            .onGloballyPositioned { coordsRef[0] = it }
                            .rokBotPressScale(pressedScale = 0.96f, interactionSource = tileInteraction)
                            .clip(SquircleShape(18.dp))
                            .combinedClickable(
                                interactionSource = tileInteraction,
                                indication = null,
                                onClick = {
                                    onPrewarmAgent(agent)
                                    onClickAgent(agent)
                                },
                                onLongClick = {
                                    val bounds = coordsRef[0]?.takeIf { it.isAttached }?.boundsInWindow() ?: Rect.Zero
                                    onLongPressAgent(agent, bounds)
                                }
                            )
                            .padding(horizontal = 4.dp, vertical = 4.dp),
                        horizontalAlignment = Alignment.CenterHorizontally
                    ) {
                        Box(
                            modifier = Modifier.size(96.dp),
                            contentAlignment = Alignment.Center
                        ) {
                            AgentAvatar(
                                agent = agent,
                                allAgents = allAgents,
                                gatewayUrl = gatewayUrl,
                                size = 96.dp,
                                showRunningDot = false,
                                dimmed = isOffline
                            )

                            if (mainBot) {
                                // 22.dp #FF9800 notched main star (right: 3.dp, bottom: 3.dp)
                                Box(
                                    modifier = Modifier
                                        .align(Alignment.BottomEnd)
                                        .padding(end = 3.dp, bottom = 3.dp)
                                        .size(22.dp)
                                        .clip(CircleShape)
                                        .background(colors.bgPaper)
                                        .padding(2.dp)
                                        .clip(CircleShape)
                                        .background(Color(0xFFFF9800)),
                                    contentAlignment = Alignment.Center
                                ) {
                                    Icon(
                                        imageVector = Icons.Rounded.Star,
                                        contentDescription = null,
                                        tint = Color.White,
                                        modifier = Modifier.size(12.dp)
                                    )
                                }
                            }
                        }

                        Spacer(Modifier.height(6.dp))

                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 4.dp),
                            horizontalArrangement = Arrangement.Center,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = agent.name.ifBlank { agent.id },
                                color = colors.textPrimary,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.Medium,
                                textAlign = TextAlign.Center,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f, fill = false)
                            )
                            if (showUnreadDot) {
                                Spacer(Modifier.width(5.dp))
                                Box(
                                    modifier = Modifier
                                        .size(10.dp)
                                        .clip(CircleShape)
                                        .background(colors.blueAccent)
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun TypingDots(
    mode: String,
    color: Color,
    reducedMotion: Boolean,
    modifier: Modifier = Modifier
) {
    val isTypingMode = mode == "typing"
    val staggerMs = if (isTypingMode) 150 else 220
    val pulseMs = if (isTypingMode) 300 else 520
    val periodMs = (pulseMs * 2 + staggerMs * 2).coerceAtLeast(600)
    val cycleState: State<Float>? = if (!reducedMotion) {
        val transition = rememberInfiniteTransition(label = "typing_dots_$mode")
        transition.animateFloat(
            initialValue = 0f,
            targetValue = 1f,
            animationSpec = infiniteRepeatable(
                animation = tween(durationMillis = periodMs, easing = LinearEasing),
                repeatMode = RepeatMode.Restart
            ),
            label = "dot_cycle_$mode"
        )
    } else {
        null
    }

    Row(
        modifier = modifier,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        for (i in 0 until 3) {
            val phaseOffset = (i * staggerMs).toFloat() / periodMs.toFloat()
            Box(
                modifier = Modifier
                    .size(5.dp)
                    .graphicsLayer {
                        if (cycleState == null) {
                            scaleX = 1f
                            scaleY = 1f
                            alpha = 0.80f
                        } else {
                            val raw = ((cycleState.value - phaseOffset) % 1f + 1f) % 1f
                            val wave = (kotlin.math.sin(raw * 2.0 * kotlin.math.PI) * 0.5 + 0.5).toFloat()
                            val p = FastOutSlowInEasing.transform(wave)
                            val dotScale = 0.80f + 0.22f * p
                            scaleX = dotScale
                            scaleY = dotScale
                            alpha = 0.34f + 0.66f * p
                        }
                    }
                    .clip(CircleShape)
                    .background(color)
            )
        }
    }
}

@Composable
internal fun ActivityLabel(
    text: String,
    color: Color,
    reducedMotion: Boolean,
    modifier: Modifier = Modifier
) {
    AnimatedContent(
        targetState = text,
        transitionSpec = {
            if (reducedMotion) {
                fadeIn(snap()) togetherWith fadeOut(snap())
            } else {
                (slideInVertically(tween(220, easing = FastOutSlowInEasing)) { it / 2 } + fadeIn(tween(200))) togetherWith
                    (slideOutVertically(tween(180)) { -it / 2 } + fadeOut(tween(150)))
            }
        },
        modifier = modifier,
        label = "activity_label"
    ) { label ->
        Text(
            text = label,
            color = color,
            fontSize = RokBotType.listPreviewSize,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun HomeAgentRow(
    agent: AgentSummary,
    groupKey: HomeGroupKey,
    allAgents: List<AgentSummary>,
    gatewayUrl: String?,
    isPinned: Boolean,
    isMain: Boolean = false,
    draft: DraftEntity?,
    outboxCount: Int,
    isOffline: Boolean,
    timeZone: String?,
    isSwipeOpen: Boolean,
    onSwipeOpenChange: (Boolean) -> Unit,
    onClick: () -> Unit,
    onLongPressWithBounds: (Rect) -> Unit,
    onToggleRead: () -> Unit,
    onTogglePin: () -> Unit,
    onHide: () -> Unit,
    @Suppress("UNUSED_PARAMETER") onDelete: () -> Unit,
    onPrewarm: () -> Unit = {},
    modifier: Modifier = Modifier
) {
    val colors = RokBotPalette
    val isZh = LocalIsChinese.current
    val rowHeightDp = 80.dp
    val reducedMotion = LocalReducedMotion.current
    val density = LocalDensity.current
    val hostView = LocalView.current
    val scope = rememberCoroutineScope()
    val coordsRef = remember(agent.id) { arrayOfNulls<LayoutCoordinates>(1) }
    val rowInteraction = remember(agent.id) { MutableInteractionSource() }
    val isUnread = groupKey == HomeGroupKey.UNREAD || agent.hasUnread || agent.unreadCount > 0
    val showUnreadDot = TranscriptNormalizer.shouldShowUnreadDot(agent, groupKey)

    val leadingSnapPx = with(density) { 80.dp.toPx() }
    val trailingSnapPx = with(density) { 148.dp.toPx() }
    val fullSwipeThresholdPx = with(density) { 176.dp.toPx() }
    val disarmHysteresisPx = with(density) { 14.dp.toPx() }
    val offsetX = remember(agent.id) { Animatable(0f) }
    var leadingArmed by remember(agent.id) { mutableStateOf(false) }

    LaunchedEffect(isSwipeOpen) {
        if (!isSwipeOpen && kotlin.math.abs(offsetX.value) > 0.5f) {
            if (reducedMotion) offsetX.snapTo(0f) else offsetX.animateTo(0f, HomeSwipeSpring)
            leadingArmed = false
        }
    }

    // Spring-damped AgentSwipeRow: leading Read/Unread (#0A84FF) + trailing Pin & Hide (#E5484D)
    Box(
        modifier = modifier
            .fillMaxWidth()
            .height(rowHeightDp)
            .clip(RectangleShape)
            .pointerInput(agent.id, reducedMotion) {
                val touchSlop = viewConfiguration.touchSlop
                awaitEachGesture {
                    val down = awaitFirstDown(requireUnconsumed = false)
                    val startOffset = offsetX.value
                    var totalDx = 0f
                    var totalDy = 0f
                    var horizontalLocked = false
                    var yieldedToVertical = false
                    val velocityTracker = VelocityTracker()
                    velocityTracker.addPosition(down.uptimeMillis, down.position)

                    while (true) {
                        val event = awaitPointerEvent()
                        val change = event.changes.firstOrNull { it.id == down.id } ?: break
                        if (!change.pressed) break
                        val delta = change.positionChange()
                        totalDx += delta.x
                        totalDy += delta.y
                        velocityTracker.addPosition(change.uptimeMillis, change.position)

                        if (!horizontalLocked && !yieldedToVertical) {
                            val absX = kotlin.math.abs(totalDx)
                            val absY = kotlin.math.abs(totalDy)
                            if (absY > touchSlop && absY > absX * 0.9f) {
                                yieldedToVertical = true
                                break
                            }
                            if (absX > touchSlop && absX > absY * 1.1f) {
                                horizontalLocked = true
                                onSwipeOpenChange(true)
                            }
                        }
                        if (horizontalLocked) {
                            change.consume()
                            val target = (startOffset + totalDx).coerceIn(
                                -trailingSnapPx * 1.12f,
                                fullSwipeThresholdPx * 1.12f
                            )
                            val wasArmed = leadingArmed
                            val nowArmed = if (wasArmed) {
                                target >= (fullSwipeThresholdPx - disarmHysteresisPx)
                            } else {
                                target >= fullSwipeThresholdPx
                            }
                            if (nowArmed != wasArmed) {
                                leadingArmed = nowArmed
                                RokBotHaptics.tick(hostView)
                            }
                            scope.launch { offsetX.snapTo(target) }
                        }
                    }

                    if (horizontalLocked) {
                        val vx = velocityTracker.calculateVelocity().x
                        val cur = offsetX.value
                        if (cur > 0f) {
                            when (resolveLeadingSwipeOutcome(
                                dragPx = cur,
                                velocityXPxPerSec = vx,
                                leadingArmed = leadingArmed,
                                snapThresholdPx = leadingSnapPx,
                                fullSwipeThresholdPx = fullSwipeThresholdPx,
                                disarmHysteresisPx = disarmHysteresisPx
                            )) {
                                LeadingSwipeOutcome.FULL_COMMIT -> {
                                    RokBotHaptics.confirm(hostView)
                                    leadingArmed = false
                                    onToggleRead()
                                    onSwipeOpenChange(false)
                                    scope.launch {
                                        if (reducedMotion) offsetX.snapTo(0f) else offsetX.animateTo(0f, HomeSwipeSpring)
                                    }
                                }
                                LeadingSwipeOutcome.SNAP_OPEN -> {
                                    leadingArmed = false
                                    onSwipeOpenChange(true)
                                    scope.launch {
                                        if (reducedMotion) offsetX.snapTo(leadingSnapPx) else offsetX.animateTo(leadingSnapPx, HomeSwipeSpring)
                                    }
                                }
                                LeadingSwipeOutcome.CLOSE -> {
                                    leadingArmed = false
                                    onSwipeOpenChange(false)
                                    scope.launch {
                                        if (reducedMotion) offsetX.snapTo(0f) else offsetX.animateTo(0f, HomeSwipeSpring)
                                    }
                                }
                            }
                        } else {
                            leadingArmed = false
                            val openTrailing = cur <= -trailingSnapPx * 0.45f || vx <= -550f
                            onSwipeOpenChange(openTrailing)
                            val target = if (openTrailing) -trailingSnapPx else 0f
                            scope.launch {
                                if (reducedMotion) offsetX.snapTo(target) else offsetX.animateTo(target, HomeSwipeSpring)
                            }
                        }
                    }
                }
            }
    ) {
        val showLeadingSwipe by remember(offsetX) { derivedStateOf { offsetX.value > 0.5f } }
        val showTrailingSwipe by remember(offsetX) { derivedStateOf { offsetX.value < -0.5f } }
        if (showLeadingSwipe) {
            Box(
                modifier = Modifier
                    .fillMaxHeight()
                    .width(with(density) { leadingSnapPx.toDp() })
                    .align(Alignment.CenterStart)
                    .background(HOME_SWIPE_READ_BLUE)
                    .graphicsLayer {
                        val cur = offsetX.value.coerceAtLeast(0f)
                        scaleX = (cur / leadingSnapPx).coerceIn(0f, 1.4f)
                        transformOrigin = TransformOrigin(0f, 0.5f)
                    }
                    .clickable {
                        RokBotHaptics.confirm(hostView)
                        onToggleRead()
                        onSwipeOpenChange(false)
                        scope.launch {
                            if (reducedMotion) offsetX.snapTo(0f) else offsetX.animateTo(0f, HomeSwipeSpring)
                        }
                    },
                contentAlignment = Alignment.Center
            ) {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    modifier = Modifier.graphicsLayer {
                        val leadingProgress = (offsetX.value / leadingSnapPx).coerceIn(0f, 1f)
                        val iconScale = interpolateSwipeIconScale(leadingProgress)
                        scaleX = iconScale
                        scaleY = iconScale
                    }
                ) {
                    Icon(
                        imageVector = if (isUnread) Icons.Rounded.MarkChatRead else Icons.Rounded.MarkChatUnread,
                        contentDescription = if (isUnread) tr("标为已读", "Mark read") else tr("标为未读", "Mark unread"),
                        tint = Color.White,
                        modifier = Modifier.size(20.dp)
                    )
                    Spacer(Modifier.height(2.dp))
                    Text(
                        text = if (isUnread) tr("已读", "Read") else tr("未读", "Unread"),
                        color = Color.White,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1
                    )
                }
            }
        }
        if (showTrailingSwipe) {
            Row(
                modifier = Modifier
                    .fillMaxHeight()
                    .width(with(density) { trailingSnapPx.toDp() })
                    .align(Alignment.CenterEnd)
                    .graphicsLayer {
                        val revealedPx = (-offsetX.value).coerceAtLeast(0f)
                        translationX = (trailingSnapPx - revealedPx).coerceAtLeast(0f)
                    }
            ) {
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxHeight()
                        .background(colors.bgSurface2)
                        .clickable {
                            RokBotHaptics.tick(hostView)
                            onTogglePin()
                            onSwipeOpenChange(false)
                            scope.launch {
                                if (reducedMotion) offsetX.snapTo(0f) else offsetX.animateTo(0f, HomeSwipeSpring)
                            }
                        },
                    contentAlignment = Alignment.Center
                ) {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        modifier = Modifier.graphicsLayer {
                            val trailingProgress = ((-offsetX.value) / trailingSnapPx).coerceIn(0f, 1f)
                            val iconScale = interpolateSwipeIconScale(trailingProgress)
                            scaleX = iconScale
                            scaleY = iconScale
                        }
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.PushPin,
                            contentDescription = if (isPinned) tr("取消置顶", "Unpin") else tr("置顶", "Pin"),
                            tint = colors.textPrimary,
                            modifier = Modifier.size(18.dp)
                        )
                        Spacer(Modifier.height(2.dp))
                        Text(
                            text = if (isPinned) tr("取消", "Unpin") else tr("置顶", "Pin"),
                            color = colors.textPrimary,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 1
                        )
                    }
                }
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxHeight()
                        .background(HOME_SWIPE_HIDE_RED)
                        .clickable {
                            RokBotHaptics.tick(hostView)
                            onHide()
                            onSwipeOpenChange(false)
                            scope.launch {
                                if (reducedMotion) offsetX.snapTo(0f) else offsetX.animateTo(0f, HomeSwipeSpring)
                            }
                        },
                    contentAlignment = Alignment.Center
                ) {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        modifier = Modifier.graphicsLayer {
                            val trailingProgress = ((-offsetX.value) / trailingSnapPx).coerceIn(0f, 1f)
                            val iconScale = interpolateSwipeIconScale(trailingProgress)
                            scaleX = iconScale
                            scaleY = iconScale
                        }
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.VisibilityOff,
                            contentDescription = tr("隐藏", "Hide"),
                            tint = Color.White,
                            modifier = Modifier.size(18.dp)
                        )
                        Spacer(Modifier.height(2.dp))
                        Text(
                            text = tr("隐藏", "Hide"),
                            color = Color.White,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 1
                        )
                    }
                }
            }
        }

        // Foreground row content: 80.dp height, 48.dp avatar, 10.dp unread red dot, marginH=12, padStart=8, padEnd=10, gap=14
        LaunchedEffect(rowInteraction, agent.id) {
            rowInteraction.interactions.collect { interaction ->
                if (interaction is PressInteraction.Press) {
                    onPrewarm()
                }
            }
        }
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(rowHeightDp)
                .offset { IntOffset(offsetX.value.roundToInt(), 0) }
                .onGloballyPositioned { coordsRef[0] = it }
                .rokBotPressScale(pressedScale = 0.985f, interactionSource = rowInteraction)
                .background(colors.bgPaper)
                .combinedClickable(
                    interactionSource = rowInteraction,
                    indication = null,
                    onClick = {
                        if (kotlin.math.abs(offsetX.value) > 4f) {
                            onSwipeOpenChange(false)
                            scope.launch {
                                if (reducedMotion) offsetX.snapTo(0f) else offsetX.animateTo(0f, HomeSwipeSpring)
                            }
                        } else {
                            onPrewarm()
                            onClick()
                        }
                    },
                    onLongClick = {
                        if (kotlin.math.abs(offsetX.value) <= 4f) {
                            val bounds = coordsRef[0]?.takeIf { it.isAttached }?.boundsInWindow() ?: Rect.Zero
                            onLongPressWithBounds(bounds)
                        }
                    }
                )
                .padding(horizontal = 12.dp)
                .padding(start = 8.dp, end = 10.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box {
                AgentAvatar(
                    agent = agent,
                    allAgents = allAgents,
                    gatewayUrl = gatewayUrl,
                    size = 48.dp,
                    showRunningDot = false,
                    dimmed = isOffline
                )
                if (isMain) {
                    NotchedMainAgentStar(
                        notchBackground = colors.bgPaper,
                        modifier = Modifier.align(Alignment.BottomEnd)
                    )
                }
            }

            Spacer(Modifier.width(14.dp))

            Column(modifier = Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (isPinned) {
                        Icon(
                            imageVector = Icons.Rounded.PushPin,
                            contentDescription = null,
                            tint = colors.textMuted,
                            modifier = Modifier
                                .size(14.dp)
                                .padding(end = 4.dp)
                        )
                    }
                    Text(
                        text = agent.name.ifBlank { agent.id },
                        color = colors.textPrimary,
                        fontSize = RokBotType.listTitleSize,
                        fontWeight = RokBotType.listTitleWeight,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f)
                    )
                    Spacer(Modifier.width(8.dp))
                    val formattedTime = remember(agent.sortTimestamp, isZh, timeZone) {
                        TimeFormatter.formatListTimestamp(agent.sortTimestamp, isZh, timeZone)
                    }
                    Text(
                        text = formattedTime,
                        color = colors.textMuted,
                        fontSize = RokBotType.timestampSize
                    )
                }

                Spacer(Modifier.height(3.dp))

                Row(verticalAlignment = Alignment.CenterVertically) {
                    val draftText = draft?.text
                    if (!draftText.isNullOrBlank()) {
                        val draftAnnotated = remember(draftText, isZh, colors.danger, colors.textSecondary, colors.textPrimary, colors.bgSurface2) {
                            buildAnnotatedString {
                                withStyle(SpanStyle(color = colors.danger, fontWeight = FontWeight.Medium)) {
                                    append(if (isZh) "[草稿] " else "[Draft] ")
                                }
                                append(
                                    buildRichPreviewAnnotatedString(
                                        raw = draftText,
                                        baseColor = colors.textSecondary,
                                        strongColor = colors.textPrimary,
                                        codeBg = colors.bgSurface2
                                    )
                                )
                            }
                        }
                        Text(
                            text = draftAnnotated,
                            fontSize = RokBotType.listPreviewSize,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f)
                        )
                    } else if (groupKey == HomeGroupKey.RUNNING || agent.isRunning || agent.isComposingMessage || TranscriptNormalizer.hasActiveBackgroundWork(agent)) {
                        val preview = remember(
                            agent.id, agent.activeProgress, agent.lastMessagePreview, agent.isComposingMessage, isZh
                        ) {
                            buildAgentPreview(agent, HomeGroupKey.RUNNING, allAgents, isZh)
                        }
                        ActivityLabel(
                            text = preview,
                            color = colors.textSecondary,
                            reducedMotion = reducedMotion,
                            modifier = Modifier.weight(1f)
                        )
                    } else {
                        val lastAuthorId = if (agent.isGroup) agent.lastMessageAuthorId else null
                        val lastAuthorName = remember(lastAuthorId, allAgents) {
                            if (lastAuthorId != null) allAgents.find { it.id == lastAuthorId }?.name else null
                        }
                        val parsedPreview = remember(
                            agent.id, groupKey, agent.pendingAction, agent.lastMessagePreview,
                            agent.lastEntry, agent.title, agent.description, isZh
                        ) {
                            TranscriptNormalizer.parseRichPreview(agent, groupKey, allAgents, isZh)
                        }
                        val baseColor = if (groupKey == HomeGroupKey.PENDING) colors.warning else colors.textSecondary
                        val richPreview = remember(parsedPreview.body, baseColor, colors.textPrimary, colors.bgSurface2) {
                            buildRichPreviewAnnotatedString(
                                raw = parsedPreview.body,
                                baseColor = baseColor,
                                strongColor = colors.textPrimary,
                                codeBg = colors.bgSurface2,
                                alreadyNormalized = true
                            )
                        }
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                            modifier = Modifier.weight(1f)
                        ) {
                            if (!lastAuthorName.isNullOrBlank()) {
                                Text(
                                    text = "$lastAuthorName:",
                                    color = baseColor,
                                    fontSize = RokBotType.listPreviewSize,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                            parsedPreview.mediaKind?.let { mk ->
                                val (icon, label) = when (mk) {
                                    TranscriptNormalizer.PreviewMediaKind.VOICE ->
                                        Icons.Rounded.GraphicEq to (if (isZh) "语音" else "Voice")
                                    TranscriptNormalizer.PreviewMediaKind.VOICE_CALL ->
                                        Icons.Rounded.Phone to (if (isZh) "通话" else "Call")
                                    TranscriptNormalizer.PreviewMediaKind.IMAGE ->
                                        Icons.Rounded.Image to (if (isZh) "图片" else "Photo")
                                    TranscriptNormalizer.PreviewMediaKind.VIDEO ->
                                        Icons.Rounded.Videocam to (if (isZh) "视频" else "Video")
                                    TranscriptNormalizer.PreviewMediaKind.FILE ->
                                        Icons.Rounded.AttachFile to (if (isZh) "文件" else "File")
                                }
                                val badgeText = if ((parsedPreview.mediaCount ?: 1) > 1) "$label ×${parsedPreview.mediaCount}" else label
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(3.dp),
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(5.dp))
                                        .background(colors.bgSurface2)
                                        .padding(horizontal = 5.dp, vertical = 1.dp)
                                ) {
                                    Icon(
                                        imageVector = icon,
                                        contentDescription = null,
                                        tint = colors.textPrimary,
                                        modifier = Modifier.size(11.dp)
                                    )
                                    Text(
                                        text = badgeText,
                                        color = colors.textPrimary,
                                        fontSize = 10.5.sp,
                                        fontWeight = FontWeight.Medium,
                                        maxLines = 1
                                    )
                                }
                            }
                            parsedPreview.toneTags.forEach { tone ->
                                Box(
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(4.dp))
                                        .background(colors.bgSurface2.copy(alpha = 0.75f))
                                        .padding(horizontal = 4.5.dp, vertical = 0.5.dp)
                                ) {
                                    Text(
                                        text = tone,
                                        color = colors.textSecondary,
                                        fontSize = 10.5.sp,
                                        fontStyle = FontStyle.Italic,
                                        maxLines = 1
                                    )
                                }
                            }
                            if (parsedPreview.body.isNotEmpty()) {
                                Text(
                                    text = richPreview,
                                    color = baseColor,
                                    fontSize = RokBotType.listPreviewSize,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f)
                                )
                            }
                        }
                    }

                    if (outboxCount > 0) {
                        Spacer(Modifier.width(6.dp))
                        Icon(
                            imageVector = Icons.Rounded.ErrorOutline,
                            contentDescription = null,
                            tint = colors.danger,
                            modifier = Modifier.size(16.dp)
                        )
                    } else if (showUnreadDot) {
                        Spacer(Modifier.width(8.dp))
                        Box(
                            modifier = Modifier
                                .size(10.dp)
                                .clip(CircleShape)
                                .background(colors.blueAccent)
                        )
                    }
                }
            }
        }
    }
}

internal fun buildRichPreviewAnnotatedString(
    raw: String,
    baseColor: Color,
    strongColor: Color,
    codeBg: Color,
    alreadyNormalized: Boolean = false
): AnnotatedString {
    val tokens = TranscriptNormalizer.parseInlineRichTokens(raw, alreadyNormalized = alreadyNormalized)
    if (tokens.isEmpty()) return AnnotatedString(raw.replace('\n', ' '))
    return buildAnnotatedString {
        tokens.forEach { tok ->
            when (tok.kind) {
                TranscriptNormalizer.RichPreviewSpanKind.TEXT ->
                    withStyle(SpanStyle(color = baseColor)) { append(tok.text) }
                TranscriptNormalizer.RichPreviewSpanKind.BOLD ->
                    withStyle(SpanStyle(color = strongColor, fontWeight = FontWeight.SemiBold)) { append(tok.text) }
                TranscriptNormalizer.RichPreviewSpanKind.ITALIC ->
                    withStyle(SpanStyle(color = baseColor, fontStyle = FontStyle.Italic)) { append(tok.text) }
                TranscriptNormalizer.RichPreviewSpanKind.CODE ->
                    withStyle(
                        SpanStyle(
                            color = strongColor,
                            background = codeBg,
                            fontFamily = FontFamily.Monospace
                        )
                    ) { append(tok.text) }
                TranscriptNormalizer.RichPreviewSpanKind.STRIKE ->
                    withStyle(SpanStyle(color = baseColor, textDecoration = TextDecoration.LineThrough)) { append(tok.text) }
            }
        }
    }
}

internal fun buildAgentPreview(
    agent: AgentSummary,
    groupKey: HomeGroupKey,
    allAgents: List<AgentSummary>,
    isZh: Boolean,
    preserveInlineMarkdown: Boolean = false
): String {
    fun formatSnippet(s: String): String =
        if (preserveInlineMarkdown) TranscriptNormalizer.normalizeInlineRichPreview(s)
        else TranscriptNormalizer.stripMarkdownForPreview(s)

    if (groupKey == HomeGroupKey.PENDING) {
        val kind = agent.pendingAction?.kind
        return when (kind) {
            "approval" -> if (isZh) "需要你审批操作" else "Approval required"
            "question" -> if (isZh) "等待你回答问题" else "Waiting for your answer"
            else -> if (isZh) "需要你的确认" else "Needs your attention"
        }
    }
    if (groupKey == HomeGroupKey.RUNNING) {
        val prog = agent.activeProgress?.workersPreview?.firstOrNull()?.activity?.takeIf { it.isNotBlank() }
            ?: agent.activeProgress?.currentStep?.takeIf { it.isNotBlank() }
            ?: agent.activeProgress?.title?.takeIf { it.isNotBlank() }
            ?: agent.activeProgress?.summary?.takeIf { it.isNotBlank() }
        if (!prog.isNullOrBlank()) return TranscriptNormalizer.stripMarkdownForPreview(prog)
        val streamingPreview = agent.lastMessagePreview?.let { TranscriptNormalizer.stripMarkdownForPreview(it) }
        if (!streamingPreview.isNullOrBlank()) return "$streamingPreview…"
        if (agent.isComposingMessage) return if (isZh) "正在输入…" else "Typing…"
        return if (isZh) "正在处理…" else "Working…"
    }

    val memberPrefix = if (agent.isGroup && !agent.lastMessageAuthorId.isNullOrBlank()) {
        val memberName = allAgents.find { it.id == agent.lastMessageAuthorId }?.name
        if (!memberName.isNullOrBlank()) "$memberName: " else ""
    } else ""

    val le = agent.lastEntry
    if (le != null) {
        if (le.kind == "text" && !le.text.isNullOrBlank()) {
            return memberPrefix + formatSnippet(le.text)
        }
        if (le.kind == "attachment") {
            val count = le.count ?: 1
            val firstKind = le.kinds.firstOrNull()?.kind ?: "file"
            val label = when (firstKind) {
                "image" -> if (isZh) "[图片]" else "[Image]"
                "video" -> if (isZh) "[视频]" else "[Video]"
                "audio" -> if (isZh) "[语音]" else "[Audio]"
                else -> if (isZh) "[文件]" else "[File]"
            }
            return memberPrefix + if (count > 1) "$label ×$count" else label
        }
    }
    val raw = agent.lastMessagePreview?.takeIf { it.isNotBlank() }
        ?: agent.title.takeIf { it.isNotBlank() }
        ?: agent.description.takeIf { it.isNotBlank() }
        ?: (if (isZh) "开始对话" else "Start a conversation")
    return memberPrefix + formatSnippet(raw).ifBlank { raw.replace('\n', ' ') }
}
