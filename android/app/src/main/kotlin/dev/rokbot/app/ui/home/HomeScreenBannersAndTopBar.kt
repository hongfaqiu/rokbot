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

@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun HomeTopBar(
    state: HomeUiState,
    hasAppUpdate: Boolean,
    failedSendsCount: Int,
    voiceCallController: VoiceCallSessionController? = null,
    onOpenActiveCall: () -> Unit = {},
    onAvatarClick: () -> Unit,
    onAvatarLongClick: () -> Unit,
    onFailuresClick: () -> Unit,
    onBellClick: () -> Unit,
    onBellLongClick: () -> Unit,
    onPlusBoundsChanged: (Rect) -> Unit,
    onPlusClick: () -> Unit
) {
    val colors = RokBotPalette
    val context = LocalContext.current
    val accountDesc = tr("账号", "Account")

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = 18.dp, end = 18.dp, top = 6.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        // User Avatar with crisp 1dp outer border ring + optional update dot + Account accessibility label
        val avatarInteraction = remember { MutableInteractionSource() }
        Box(
            modifier = Modifier
                .sizeIn(minWidth = RokBotSize.minTouchTarget, minHeight = RokBotSize.minTouchTarget)
                .semantics { contentDescription = accountDesc },
            contentAlignment = Alignment.Center
        ) {
            Surface(
                shape = CircleShape,
                color = colors.glassSurface,
                border = BorderStroke(1.dp, colors.glassStroke),
                shadowElevation = 0.dp,
                tonalElevation = 0.dp,
                modifier = Modifier
                    .size(RokBotSize.circleButton)
                    .rokBotPressScale(pressedScale = 0.95f, interactionSource = avatarInteraction)
                    .rokBotSoftShadow(isCircle = true)
                    .clip(CircleShape)
                    .combinedClickable(
                        interactionSource = avatarInteraction,
                        indication = null,
                        onClick = onAvatarClick,
                        onLongClick = onAvatarLongClick
                    )
            ) {
                val profileUrl = state.profile.avatarDataUrl?.takeIf { it.isNotBlank() }
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(2.dp)
                        .clip(CircleShape)
                ) {
                    SingleAvatarCore(
                        id = Storage.getDeviceId(context) ?: "user",
                        name = state.profile.displayName.ifBlank { Storage.getAccountDisplayName(context) ?: "Me" },
                        avatarUrl = profileUrl,
                        size = RokBotSize.circleButton - 4.dp
                    )
                }
            }
            if (hasAppUpdate) {
                Box(
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(3.dp)
                        .size(11.dp)
                        .clip(CircleShape)
                        .background(colors.bgPaper)
                        .padding(1.5.dp)
                        .clip(CircleShape)
                        .background(colors.blueAccent)
                )
            }
        }

        Spacer(Modifier.weight(1f))

        if (voiceCallController != null && voiceCallController.shouldShowMinimizedButton()) {
            val activeCallee = state.agents.firstOrNull { it.id == voiceCallController.activeAgent?.id } ?: voiceCallController.activeAgent
            MinimizedCallTopBarButton(
                elapsedSec = voiceCallController.elapsedSec,
                phase = voiceCallController.phase,
                isMuted = voiceCallController.isMuted,
                onClick = onOpenActiveCall,
                agent = activeCallee
            )
            Spacer(Modifier.width(6.dp))
        }

        if (failedSendsCount > 0) {
            CircleIconButton(
                icon = Icons.Rounded.ErrorOutline,
                contentDescription = tr("发送失败队列", "Failed sends"),
                tint = colors.danger,
                badgeCount = failedSendsCount,
                onClick = onFailuresClick
            )
            Spacer(Modifier.width(4.dp))
        }

        NotificationBellButton(
            groupedMode = state.listArrangement == "lastMessage",
            unreadCount = state.unreadNotificationCount,
            onClick = onBellClick,
            onLongClick = onBellLongClick
        )
        Spacer(Modifier.width(4.dp))
        CircleIconButton(
            icon = Icons.Rounded.Add,
            contentDescription = tr("新建", "New"),
            onClick = onPlusClick,
            modifier = Modifier.onGloballyPositioned { onPlusBoundsChanged(it.boundsInWindow()) }
        )
    }
}

@Composable
internal fun UnreadFilterBar(
    activeFilter: String,
    unreadCount: Int,
    attentionCount: Int,
    unreadNotificationCount: Int = 0,
    onSelectFilter: (String) -> Unit,
    onMarkAllRead: (() -> Unit)? = null,
    onOpenNotifications: () -> Unit = {}
) {
    val colors = RokBotPalette
    val isZh = LocalIsChinese.current
    val options = buildList {
        add(Triple("all", if (isZh) "全部" else "All", 0))
        add(Triple("unread", if (isZh) "未读" else "Unread", unreadCount))
        if (attentionCount > 0 || activeFilter == "attention") {
            add(Triple("attention", if (isZh) "待处理" else "Needs attention", attentionCount))
        }
    }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState())
            .padding(horizontal = 18.dp, vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        options.forEach { (id, label, badge) ->
            val isSelected = activeFilter == id
            val fullText = if (badge > 0) "$label · $badge" else label
            Surface(
                onClick = { onSelectFilter(id) },
                shape = RoundedCornerShape(RokBotRadius.pill),
                color = if (isSelected) colors.accent else colors.bgSurface2,
                modifier = Modifier
                    .height(30.dp)
                    .semantics { selected = isSelected }
            ) {
                Box(
                    modifier = Modifier.padding(horizontal = 12.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = fullText,
                        color = if (isSelected) colors.accentText else colors.textSecondary,
                        fontSize = 13.sp,
                        fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Medium,
                        maxLines = 1
                    )
                }
            }
        }
        if (unreadCount > 0 && onMarkAllRead != null) {
            Surface(
                onClick = onMarkAllRead,
                shape = RoundedCornerShape(RokBotRadius.pill),
                color = HOME_SWIPE_READ_BLUE.copy(alpha = if (colors.isDark) 0.22f else 0.12f),
                border = BorderStroke(RokBotSize.border, HOME_SWIPE_READ_BLUE.copy(alpha = 0.35f)),
                modifier = Modifier.height(30.dp)
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 11.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Icon(
                        imageVector = Icons.Rounded.DoneAll,
                        contentDescription = null,
                        tint = HOME_SWIPE_READ_BLUE,
                        modifier = Modifier.size(14.dp)
                    )
                    Text(
                        text = tr("全部已读", "Mark all read"),
                        color = HOME_SWIPE_READ_BLUE,
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1
                    )
                }
            }
        }
        if (unreadNotificationCount > 0) {
            Surface(
                onClick = onOpenNotifications,
                shape = RoundedCornerShape(RokBotRadius.pill),
                color = colors.warning.copy(alpha = if (colors.isDark) 0.2f else 0.14f),
                border = BorderStroke(RokBotSize.border, colors.warning.copy(alpha = 0.45f)),
                modifier = Modifier.height(30.dp)
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 11.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Icon(
                        imageVector = Icons.Rounded.NotificationsNone,
                        contentDescription = null,
                        tint = colors.warning,
                        modifier = Modifier.size(14.dp)
                    )
                    Text(
                        text = tr("通知 · $unreadNotificationCount", "Alerts · $unreadNotificationCount"),
                        color = colors.warning,
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1
                    )
                }
            }
        }
    }
}

@Composable
internal fun BoxScope.UnreadJumpOverlay(
    aboveTarget: UnreadJumpTarget?,
    belowTarget: UnreadJumpTarget?,
    topPadding: androidx.compose.ui.unit.Dp,
    bottomPadding: androidx.compose.ui.unit.Dp,
    onJump: (Int) -> Unit
) {
    AnimatedVisibility(
        visible = aboveTarget != null,
        enter = fadeIn(tween(160)) + scaleIn(initialScale = 0.9f),
        exit = fadeOut(tween(140)) + scaleOut(targetScale = 0.9f),
        modifier = Modifier
            .align(Alignment.TopCenter)
            .padding(top = topPadding)
    ) {
        aboveTarget?.let { target ->
            UnreadJumpPill(target = target, onClick = { onJump(target.targetIndex) })
        }
    }

    AnimatedVisibility(
        visible = belowTarget != null,
        enter = fadeIn(tween(160)) + scaleIn(initialScale = 0.9f),
        exit = fadeOut(tween(140)) + scaleOut(targetScale = 0.9f),
        modifier = Modifier
            .align(Alignment.BottomCenter)
            .padding(bottom = bottomPadding)
    ) {
        belowTarget?.let { target ->
            UnreadJumpPill(target = target, onClick = { onJump(target.targetIndex) })
        }
    }
}

@Composable
internal fun UnreadJumpPill(
    target: UnreadJumpTarget,
    onClick: () -> Unit
) {
    val colors = RokBotPalette
    val isZh = LocalIsChinese.current
    val bgColor = if (target.isAttention) colors.warning else colors.blueAccent
    val label = when {
        target.isAttention -> if (isZh) "${target.count} 项待处理" else if (target.count == 1) "Needs attention" else "${target.count} need attention"
        else -> if (isZh) "${target.count} 条未读" else "${target.count} unread"
    }
    Surface(
        onClick = onClick,
        shape = CircleShape,
        color = bgColor,
        shadowElevation = 0.dp,
        tonalElevation = 0.dp,
        modifier = Modifier.rokBotSoftShadow(shapeRadiusDp = 22.dp)
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 13.dp, vertical = 7.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = label,
                color = Color.White,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1
            )
            Spacer(Modifier.width(4.dp))
            Icon(
                imageVector = if (target.isAbove) Icons.Rounded.KeyboardArrowUp else Icons.Rounded.KeyboardArrowDown,
                contentDescription = null,
                tint = Color.White,
                modifier = Modifier.size(16.dp)
            )
        }
    }
}

@Composable
internal fun HomeUpdateCard(
    updateState: Int,
    updateInfo: dev.rokbot.nativeapp.UpdateManager.UpdateManifestInfo?,
    updateProgress: Int,
    onOpenUpdate: () -> Unit,
    onActionClick: () -> Unit,
    onDismiss: () -> Unit
) {
    val colors = RokBotPalette
    val verName = updateInfo?.availableVersionName?.takeIf { it.isNotBlank() } ?: ""
    val deltaBadge = if (updateInfo?.hasDelta == true && updateInfo.deltaSize > 0) {
        dev.rokbot.nativeapp.UpdateManager.formatBytes(updateInfo.deltaSize)
    } else null
    val title = when (updateState) {
        AppUpdater.STATE_READY -> if (verName.isNotEmpty()) {
            tr("新版本 v$verName 已就绪", "Update v$verName ready")
        } else {
            tr("新版本已就绪", "Update ready")
        }
        AppUpdater.STATE_DOWNLOADING -> if (verName.isNotEmpty()) {
            tr("正在下载 v$verName", "Downloading v$verName")
        } else {
            tr("正在下载更新", "Downloading update")
        }
        else -> if (verName.isNotEmpty()) {
            tr("发现新版本 v$verName", "Update v$verName available")
        } else {
            tr("发现 RokBot 新版本", "RokBot update available")
        }
    }
    val subtitle = when (updateState) {
        AppUpdater.STATE_READY -> tr("点击立即安装更新", "Tap to install now")
        AppUpdater.STATE_DOWNLOADING -> if (updateProgress in 0..100) {
            tr("已下载 $updateProgress%", "$updateProgress% downloaded")
        } else {
            tr("后台下载中…", "Downloading in background…")
        }
        else -> if (deltaBadge != null) {
            tr("增量包 $deltaBadge · 点击查看", "Delta $deltaBadge · Tap to view")
        } else {
            tr("点击查看更新说明", "Tap to view release notes")
        }
    }
    val actionLabel = when (updateState) {
        AppUpdater.STATE_READY -> tr("安装", "Install")
        AppUpdater.STATE_DOWNLOADING -> tr("查看", "View")
        else -> tr("更新", "Update")
    }

    Surface(
        onClick = onOpenUpdate,
        color = colors.bgCardOpaque,
        shadowElevation = 0.dp,
        tonalElevation = 0.dp,
        shape = SquircleShape(16.dp),
        border = BorderStroke(1.dp, colors.border),
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .rokBotSoftShadow(shapeRadiusDp = 16.dp, offsetY = 4.dp, blurRadius = 16.dp, alpha = 0.12f)
    ) {
        Row(
            modifier = Modifier.padding(start = 12.dp, end = 6.dp, top = 10.dp, bottom = 10.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                modifier = Modifier
                    .size(36.dp)
                    .clip(CircleShape)
                    .background(colors.bgSurface2),
                contentAlignment = Alignment.Center
            ) {
                when (updateState) {
                    AppUpdater.STATE_READY -> Icon(
                        imageVector = Icons.Rounded.CheckCircle,
                        contentDescription = null,
                        tint = colors.success,
                        modifier = Modifier.size(20.dp)
                    )
                    AppUpdater.STATE_DOWNLOADING -> CircularProgressIndicator(
                        modifier = Modifier.size(18.dp),
                        strokeWidth = 2.dp,
                        color = colors.textPrimary
                    )
                    else -> Icon(
                        imageVector = Icons.Rounded.SystemUpdate,
                        contentDescription = null,
                        tint = colors.textPrimary,
                        modifier = Modifier.size(19.dp)
                    )
                }
            }
            Spacer(Modifier.width(10.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = title,
                    color = colors.textPrimary,
                    fontSize = 13.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    text = subtitle,
                    color = colors.textSecondary,
                    fontSize = 11.5.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
            Spacer(Modifier.width(8.dp))
            Surface(
                onClick = onActionClick,
                shape = RoundedCornerShape(RokBotRadius.pill),
                color = colors.accent,
                modifier = Modifier.heightIn(min = 34.dp)
            ) {
                Box(
                    modifier = Modifier.padding(horizontal = 13.dp, vertical = 6.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = actionLabel,
                        color = colors.accentText,
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1
                    )
                }
            }
            IconButton(
                onClick = onDismiss,
                modifier = Modifier.size(32.dp)
            ) {
                Icon(
                    imageVector = Icons.Rounded.Close,
                    contentDescription = tr("关闭", "Dismiss"),
                    tint = colors.textMuted,
                    modifier = Modifier.size(16.dp)
                )
            }
        }
    }
}

@Composable
internal fun HomeOfflineCard(
    isReconnecting: Boolean = false,
    errorMessage: String? = null,
    onRetryConnect: () -> Unit,
    onOpenDiagnostics: () -> Unit = {},
    onSwitchAccount: () -> Unit
) {
    val colors = RokBotPalette
    val hasError = !isReconnecting && !errorMessage.isNullOrBlank()
    val bgColor = when {
        hasError && colors.isDark -> Color(0xFF2A1919)
        hasError -> Color(0xFFFFF5F5)
        colors.isDark -> Color(0xFF262017)
        else -> Color(0xFFFFFBF2)
    }
    val borderColor = when {
        hasError && colors.isDark -> Color(0xFF6B2D2D)
        hasError -> Color(0xFFF0B4B4)
        colors.isDark -> Color(0xFF5A4522)
        else -> Color(0xFFEBD2A0)
    }
    val accentTone = if (hasError) colors.danger else colors.warning
    Surface(
        color = bgColor,
        shadowElevation = 0.dp,
        tonalElevation = 0.dp,
        shape = SquircleShape(14.dp),
        border = BorderStroke(1.dp, borderColor),
        modifier = Modifier
            .fillMaxWidth()
            .rokBotSoftShadow(shapeRadiusDp = 14.dp, offsetY = 3.dp, blurRadius = 14.dp, alpha = 0.12f)
    ) {
        Column(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.fillMaxWidth()
            ) {
                when {
                    isReconnecting -> CircularProgressIndicator(
                        modifier = Modifier.size(16.dp),
                        strokeWidth = 2.dp,
                        color = colors.warning
                    )
                    hasError -> Icon(
                        imageVector = Icons.Rounded.ErrorOutline,
                        contentDescription = null,
                        tint = colors.danger,
                        modifier = Modifier.size(18.dp)
                    )
                    else -> Icon(
                        imageVector = Icons.Rounded.WifiOff,
                        contentDescription = null,
                        tint = colors.warning,
                        modifier = Modifier.size(18.dp)
                    )
                }
                Spacer(Modifier.width(8.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = when {
                            isReconnecting -> tr("正在重连服务器…", "Reconnecting…")
                            hasError -> tr("仍未连接到服务器", "Still not connected")
                            else -> tr("未连接到服务器", "Not connected to server")
                        },
                        color = colors.textPrimary,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    if (hasError) {
                        Text(
                            text = errorMessage.orEmpty(),
                            color = colors.danger,
                            fontSize = 11.5.sp,
                            lineHeight = 15.sp,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
                Spacer(Modifier.width(8.dp))
                Surface(
                    onClick = onRetryConnect,
                    enabled = !isReconnecting,
                    shape = RoundedCornerShape(RokBotRadius.pill),
                    color = if (isReconnecting) accentTone.copy(alpha = 0.55f) else accentTone,
                    modifier = Modifier.heightIn(min = 30.dp)
                ) {
                    Box(
                        modifier = Modifier.padding(horizontal = 11.dp, vertical = 5.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = if (isReconnecting) tr("重连中…", "Retrying…") else tr("重试", "Retry"),
                            color = Color.White,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 1
                        )
                    }
                }
                if (!hasError) {
                    Spacer(Modifier.width(4.dp))
                    Text(
                        text = tr("诊断", "Diag"),
                        color = colors.blueAccent,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .clickable(onClick = onOpenDiagnostics)
                            .padding(horizontal = 5.dp, vertical = 4.dp)
                    )
                    Text(
                        text = tr("切换", "Switch"),
                        color = colors.textSecondary,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .clickable(onClick = onSwitchAccount)
                            .padding(horizontal = 5.dp, vertical = 4.dp)
                    )
                }
            }
            if (hasError) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.End,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = tr("运行诊断", "Run Diagnostics"),
                        color = colors.blueAccent,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .clickable(onClick = onOpenDiagnostics)
                            .padding(horizontal = 8.dp, vertical = 3.dp)
                    )
                    Spacer(Modifier.width(6.dp))
                    Text(
                        text = tr("切换账号", "Switch Account"),
                        color = colors.textSecondary,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .clickable(onClick = onSwitchAccount)
                            .padding(horizontal = 8.dp, vertical = 3.dp)
                    )
                }
            }
        }
    }
}

@Composable
internal fun HomeBanners(
    state: HomeUiState,
    onOpenModels: () -> Unit
) {
    val colors = RokBotPalette

    AnimatedVisibility(visible = state.needsModel) {
        Surface(
            onClick = onOpenModels,
            color = colors.bgCardOpaque,
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 4.dp),
            shape = SquircleShape(RokBotRadius.card),
            border = BorderStroke(RokBotSize.border, colors.warning.copy(alpha = 0.55f))
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Icon(
                    imageVector = Icons.Rounded.AutoAwesome,
                    contentDescription = null,
                    tint = colors.warning,
                    modifier = Modifier.size(18.dp)
                )
                Spacer(Modifier.width(10.dp))
                Text(
                    text = tr("尚未配置模型", "Model not configured"),
                    color = colors.textPrimary,
                    fontSize = 14.sp,
                    modifier = Modifier.weight(1f)
                )
                Text(
                    text = tr("去配置", "Configure"),
                    color = colors.blueAccent,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.SemiBold
                )
            }
        }
    }

    val activeDiskPressure = state.diskPressure?.takeIf { it.isActiveWarning }
    var dismissedDiskBannerKey by remember { mutableStateOf<String?>(null) }
    val showDiskBanner = activeDiskPressure != null &&
        dismissedDiskBannerKey != "${activeDiskPressure.level}:${activeDiskPressure.freeBytes}"

    activeDiskPressure?.takeIf { showDiskBanner }?.let { dp ->
        val isCritical = dp.level == "critical"
        val diskBg = when {
            isCritical && colors.isDark -> Color(0xFF2B1B1C)
            isCritical -> Color(0xFFFFF5F5)
            colors.isDark -> Color(0xFF262017)
            else -> Color(0xFFFFFBF2)
        }
        val diskBorder = when {
            isCritical && colors.isDark -> Color(0xFF633235)
            isCritical -> Color(0xFFF3C5C5)
            colors.isDark -> Color(0xFF5A4522)
            else -> Color(0xFFEBD2A0)
        }
        Surface(
            color = diskBg,
            border = BorderStroke(1.dp, diskBorder),
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 4.dp),
            shape = SquircleShape(12.dp)
        ) {
            Row(
                modifier = Modifier.padding(start = 14.dp, end = 6.dp, top = 6.dp, bottom = 6.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Icon(
                    imageVector = Icons.Rounded.Storage,
                    contentDescription = null,
                    tint = if (dp.level == "critical") colors.danger else colors.warning,
                    modifier = Modifier.size(16.dp)
                )
                Spacer(Modifier.width(8.dp))
                val freeMb = (dp.freeBytes / (1024 * 1024)).coerceAtLeast(0L)
                val sizeLabel = if (freeMb > 0L) {
                    tr("云端存储空间偏低（剩余 ${freeMb} MB）", "Box disk space low (${freeMb} MB free)")
                } else {
                    tr("云端存储空间偏低", "Box disk space low")
                }
                Text(
                    text = sizeLabel,
                    color = colors.textPrimary,
                    fontSize = 13.sp,
                    modifier = Modifier.weight(1f)
                )
                IconButton(
                    onClick = { dismissedDiskBannerKey = "${dp.level}:${dp.freeBytes}" },
                    modifier = Modifier.size(28.dp)
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Close,
                        contentDescription = tr("关闭", "Dismiss"),
                        tint = colors.textSecondary,
                        modifier = Modifier.size(15.dp)
                    )
                }
            }
        }
    }
}
