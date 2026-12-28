package dev.rokbot.app.ui.chat

import android.content.Context
import android.graphics.BitmapFactory
import android.media.ExifInterface
import android.media.MediaMetadataRetriever
import android.media.MediaPlayer
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import android.webkit.MimeTypeMap
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.keyframes
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.rounded.Reply
import androidx.compose.material.icons.automirrored.rounded.VolumeUp
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.SubcomposeLayout
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.zIndex
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.LocalViewConfiguration
import androidx.compose.ui.text.PlatformTextStyle
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import dev.rokbot.app.BuildConfig
import dev.rokbot.app.NativeActivityLauncher
import dev.rokbot.app.data.local.DraftAttachment
import dev.rokbot.app.data.model.ActiveProgress
import dev.rokbot.app.data.model.AgentSummary
import dev.rokbot.app.data.model.AttachmentRef
import dev.rokbot.app.data.model.SearchConversationHit
import dev.rokbot.app.data.model.SessionProjection
import dev.rokbot.app.data.model.SessionProjectionBackgroundJob
import dev.rokbot.app.data.model.SessionProjectionSubagent
import dev.rokbot.app.data.model.TranscriptEntry
import dev.rokbot.app.data.model.VoiceCallNudgeEvent
import dev.rokbot.app.data.remote.HostEventDecoder
import dev.rokbot.app.data.repo.ChatRepository
import dev.rokbot.app.data.repo.NormalizedChatItem
import dev.rokbot.app.data.repo.TranscriptNormalizer
import dev.rokbot.app.ui.components.*
import dev.rokbot.app.ui.plugins.PluginActionResultSheet
import dev.rokbot.app.ui.plugins.PluginSlotHost
import dev.rokbot.app.ui.theme.AvatarHelpers
import dev.rokbot.app.ui.theme.LocalIsChinese
import dev.rokbot.app.ui.theme.LocalReducedMotion
import dev.rokbot.app.ui.theme.RokBotPalette
import dev.rokbot.app.ui.theme.RokBotSandTokens
import dev.rokbot.app.ui.theme.TimeFormatter
import dev.rokbot.app.ui.theme.tr
import dev.rokbot.design.tokens.RokBotMotion
import dev.rokbot.design.tokens.RokBotRadius
import dev.rokbot.design.tokens.RokBotSize
import dev.rokbot.design.tokens.glassStroke
import dev.rokbot.design.tokens.glassSurface
import dev.rokbot.nativeapp.AppContextHolder
import dev.rokbot.nativeapp.HostApiClient
import dev.rokbot.nativeapp.Localize
import dev.rokbot.nativeapp.Storage
import dev.rokbot.nativeapp.TaskProgressModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.UUID
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.roundToInt
import kotlin.math.sin

@Composable
internal fun BackUnreadButton(
    visible: Boolean,
    arrivalCount: Int,
    unreadCount: Int,
    isZh: Boolean,
    onJumpToFirstArrival: () -> Unit,
    onJumpToBottom: () -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = RokBotPalette
    val haptics = rememberRokBotHaptics()
    androidx.compose.animation.AnimatedVisibility(
        visible = visible,
        enter = fadeIn(tween(180)) + scaleIn(
            initialScale = 0.9f,
            animationSpec = tween(180, easing = CubicBezierEasing(0f, 0f, 0.2f, 1f))
        ),
        exit = fadeOut(tween(160)) + scaleOut(
            targetScale = 0.9f,
            animationSpec = tween(160)
        ),
        modifier = modifier
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            if (arrivalCount > 0) {
                Surface(
                    onClick = {
                        haptics.detent()
                        onJumpToFirstArrival()
                    },
                    shape = CircleShape,
                    color = colors.blueAccent,
                    shadowElevation = 0.dp,
                    tonalElevation = 0.dp,
                    modifier = Modifier.rokBotSoftShadow(shapeRadiusDp = 18.dp)
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.ArrowDownward,
                            contentDescription = null,
                            tint = Color.White,
                            modifier = Modifier.size(13.dp)
                        )
                        Text(
                            text = if (isZh) "$arrivalCount 条新消息" else "$arrivalCount new",
                            color = Color.White,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            style = TextStyle(fontFeatureSettings = "tnum")
                        )
                    }
                }
            }
            val jumpContentDesc = tr("回到底部", "Jump to bottom")
            Box(
                modifier = Modifier
                    .sizeIn(minWidth = 38.dp, minHeight = 38.dp)
                    .semantics { this.contentDescription = jumpContentDesc },
                contentAlignment = Alignment.Center
            ) {
                Surface(
                    onClick = {
                        haptics.detent()
                        onJumpToBottom()
                    },
                    shape = CircleShape,
                    color = colors.glassSurface,
                    border = BorderStroke(1.dp, colors.glassStroke),
                    shadowElevation = 0.dp,
                    tonalElevation = 0.dp,
                    modifier = Modifier
                        .size(34.dp)
                        .rokBotSoftShadow(isCircle = true)
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        Icon(
                            imageVector = Icons.Rounded.ArrowDownward,
                            contentDescription = null,
                            tint = colors.textPrimary,
                            modifier = Modifier.size(17.dp)
                        )
                    }
                }
                if (arrivalCount == 0 && unreadCount > 0) {
                    Box(
                        modifier = Modifier
                            .align(Alignment.TopEnd)
                            .padding(2.dp)
                            .size(14.dp)
                            .clip(CircleShape)
                            .background(colors.warning),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = if (unreadCount > 9) "9+" else unreadCount.toString(),
                            color = Color.White,
                            fontSize = 8.5.sp,
                            fontWeight = FontWeight.Bold
                        )
                    }
                }
            }
        }
    }
}

@Composable
internal fun ChatTopBar(
    agent: AgentSummary,
    allAgents: List<AgentSummary>,
    gatewayUrl: String?,
    otherUnreadCount: Int,
    isRunning: Boolean,
    headerLivingState: BotLivingState = BotLivingState.IDLE,
    taskCapsuleEnabled: Boolean,
    taskProgressSnapshot: TaskProgressModel.AgentProgressSnapshot?,
    activeToolName: String? = null,
    sessionProjection: SessionProjection? = null,
    showTaskPopover: Boolean,
    onToggleTaskPopover: () -> Unit,
    onBack: () -> Unit,
    onOpenDetail: () -> Unit,
    isVoiceCallActive: Boolean = false,
    voiceCallController: VoiceCallSessionController? = null,
    onOpenMinimizedCall: () -> Unit = {},
    onOpenVoiceCall: () -> Unit
) {
    val colors = RokBotPalette
    val isZh = LocalIsChinese.current
    val prog = agent.activeProgress
    // Stale task filtering: hide idle stale progress capsules older than 6h
    val progressIsFresh = remember(prog, isRunning, agent.lastActivityAt, agent.updatedAtMs) {
        if (isRunning) true
        else if (prog == null) false
        else {
            val lastTs = maxOf(agent.lastActivityAt, agent.updatedAtMs, agent.updatedAt)
            lastTs <= 0L || (System.currentTimeMillis() - lastTs) < STALE_IN_PROGRESS_TASK_MS
        }
    }
    val activeBackgroundTasks = remember(prog, taskProgressSnapshot, progressIsFresh) {
        computeActiveBackgroundTasks(prog, taskProgressSnapshot, progressIsFresh)
    }
    val showTaskCapsule = taskCapsuleEnabled && activeBackgroundTasks > 0
    val capsulePresentation = remember(prog, sessionProjection, isRunning, activeToolName, isZh) {
        resolveTaskCapsulePresentation(
            prog = prog,
            projection = sessionProjection,
            isRunning = isRunning,
            activeToolName = activeToolName,
            isZh = isZh
        )
    }
    val isReviewOrBlocked = capsulePresentation.isWarning
    val chevronRot by animateFloatAsState(
        targetValue = if (showTaskPopover) 180f else 0f,
        animationSpec = RokBotMotion.TactileSpring,
        label = "task_capsule_chevron"
    )

    val chatTopControlHeight = 46.dp
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(64.dp)
            .padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        // Left floating frosted Back pill with optional black unread counter badge (matching official app)
        val backInteraction = remember { MutableInteractionSource() }
        if (otherUnreadCount > 0) {
            val badgeText = if (otherUnreadCount > 99) "99+" else otherUnreadCount.toString()
            Surface(
                onClick = onBack,
                interactionSource = backInteraction,
                shape = CircleShape,
                color = colors.glassSurface,
                border = BorderStroke(1.dp, colors.glassStroke),
                shadowElevation = 0.dp,
                tonalElevation = 0.dp,
                modifier = Modifier
                    .height(chatTopControlHeight)
                    .wrapContentWidth(unbounded = false)
                    .rokBotPressScale(pressedScale = 0.95f, interactionSource = backInteraction)
                    .rokBotSoftShadow(shapeRadiusDp = 23.dp)
            ) {
                Row(
                    modifier = Modifier.padding(start = 10.dp, end = 10.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Rounded.KeyboardArrowLeft,
                        contentDescription = tr("返回", "Back"),
                        tint = colors.textPrimary,
                        modifier = Modifier.size(24.dp)
                    )
                    Spacer(Modifier.width(4.dp))
                    Box(
                        modifier = (if (badgeText.length == 1) {
                            Modifier.size(24.dp)
                        } else {
                            Modifier
                                .height(24.dp)
                                .defaultMinSize(minWidth = 24.dp)
                        })
                            .clip(CircleShape)
                            .background(colors.textPrimary)
                            .then(if (badgeText.length > 1) Modifier.padding(horizontal = 6.dp) else Modifier),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = badgeText,
                            color = colors.bgCard,
                            fontSize = 12.5.sp,
                            lineHeight = 13.sp,
                            fontWeight = FontWeight.Bold,
                            maxLines = 1,
                            softWrap = false,
                            style = TextStyle(platformStyle = PlatformTextStyle(includeFontPadding = false))
                        )
                    }
                }
            }
        } else {
            Surface(
                onClick = onBack,
                interactionSource = backInteraction,
                shape = CircleShape,
                color = colors.glassSurface,
                border = BorderStroke(1.dp, colors.glassStroke),
                shadowElevation = 0.dp,
                tonalElevation = 0.dp,
                modifier = Modifier
                    .size(chatTopControlHeight)
                    .rokBotPressScale(pressedScale = 0.95f, interactionSource = backInteraction)
                    .rokBotSoftShadow(isCircle = true)
            ) {
                Box(contentAlignment = Alignment.Center) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Rounded.KeyboardArrowLeft,
                        contentDescription = tr("返回", "Back"),
                        tint = colors.textPrimary,
                        modifier = Modifier.size(27.dp)
                    )
                }
            }
        }

        Spacer(Modifier.width(10.dp))

        Row(
            modifier = Modifier.weight(1f),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.Start)
        ) {
            val detailInteraction = remember { MutableInteractionSource() }
            Surface(
                onClick = onOpenDetail,
                interactionSource = detailInteraction,
                shape = CircleShape,
                color = colors.glassSurface,
                border = BorderStroke(1.dp, colors.glassStroke),
                shadowElevation = 0.dp,
                tonalElevation = 0.dp,
                modifier = Modifier
                    .weight(1f, fill = false)
                    .heightIn(min = chatTopControlHeight)
                    .rokBotPressScale(pressedScale = 0.96f, interactionSource = detailInteraction)
                    .rokBotSoftShadow(shapeRadiusDp = 23.dp)
            ) {
                Row(
                    modifier = Modifier.padding(start = 7.dp, end = 16.dp, top = 5.dp, bottom = 5.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    val groupMembers = remember(agent.isGroup, agent.memberIds, allAgents) {
                        if (agent.isGroup) agent.memberIds.mapNotNull { id -> allAgents.find { it.id == id } }
                        else emptyList()
                    }
                    if (agent.isGroup && groupMembers.size >= 2) {
                        OverlappingGroupAvatars(
                            members = groupMembers,
                            allAgents = allAgents,
                            gatewayUrl = gatewayUrl,
                            avatarSize = 28.dp,
                            maxShown = 3
                        )
                    } else {
                        AgentAvatar(
                            agent = agent,
                            allAgents = allAgents,
                            gatewayUrl = gatewayUrl,
                            size = 30.dp,
                            livingState = headerLivingState
                        )
                    }
                    Spacer(Modifier.width(9.dp))
                    if (agent.isGroup) {
                        Column {
                            Text(
                                text = agent.name.ifBlank { agent.id },
                                color = colors.textPrimary,
                                fontSize = 15.sp,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                lineHeight = 17.sp
                            )
                            Text(
                                text = tr("${agent.memberIds.size} 位成员", "${agent.memberIds.size} members"),
                                color = colors.textMuted,
                                fontSize = 11.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                lineHeight = 13.sp
                            )
                        }
                    } else {
                        Text(
                            text = agent.name.ifBlank { agent.id },
                            color = colors.textPrimary,
                            fontSize = 16.5.sp,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
            }

            if (showTaskCapsule) {
                val stepLabel = capsulePresentation.headline
                val subLabel = capsulePresentation.sublabel
                val determinate = capsulePresentation.determinateProgress
                val taskInteraction = remember { MutableInteractionSource() }
                Surface(
                    onClick = onToggleTaskPopover,
                    interactionSource = taskInteraction,
                    shape = CircleShape,
                    color = colors.glassSurface,
                    border = BorderStroke(
                        1.dp,
                        when {
                            isReviewOrBlocked -> colors.warning
                            showTaskPopover -> colors.accent
                            else -> colors.glassStroke
                        }
                    ),
                    shadowElevation = 0.dp,
                    tonalElevation = 0.dp,
                    modifier = Modifier
                        .weight(1f, fill = false)
                        .heightIn(min = chatTopControlHeight)
                        .rokBotPressScale(pressedScale = 0.96f, interactionSource = taskInteraction)
                        .rokBotSoftShadow(shapeRadiusDp = 23.dp)
                ) {
                    Row(
                        modifier = Modifier.padding(start = 9.dp, end = 7.dp, top = 4.dp, bottom = 4.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        when {
                            isReviewOrBlocked -> {
                                Box(
                                    modifier = Modifier
                                        .size(10.dp)
                                        .clip(CircleShape)
                                        .background(colors.warning)
                                )
                            }
                            determinate != null -> {
                                CircularProgressIndicator(
                                    progress = { determinate },
                                    strokeWidth = 2.dp,
                                    color = colors.textPrimary,
                                    trackColor = colors.bgSurface2,
                                    modifier = Modifier.size(16.dp)
                                )
                            }
                            else -> {
                                CircularProgressIndicator(
                                    strokeWidth = 2.dp,
                                    color = colors.textPrimary,
                                    trackColor = colors.bgSurface2,
                                    modifier = Modifier.size(16.dp)
                                )
                            }
                        }
                        Spacer(Modifier.width(7.dp))
                        Column(modifier = Modifier.widthIn(max = 108.dp)) {
                            Text(
                                text = stepLabel,
                                color = colors.textPrimary,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                lineHeight = 14.sp
                            )
                            if (!subLabel.isNullOrBlank()) {
                                Text(
                                    text = subLabel,
                                    color = if (isReviewOrBlocked) colors.warning else colors.textMuted,
                                    fontSize = 10.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    lineHeight = 12.sp
                                )
                            }
                        }
                        Spacer(Modifier.width(3.dp))
                        Icon(
                            imageVector = Icons.Rounded.KeyboardArrowDown,
                            contentDescription = tr("任务进度详情", "Task progress details"),
                            tint = colors.textSecondary,
                            modifier = Modifier
                                .size(16.dp)
                                .rotate(chevronRot)
                        )
                    }
                }
            }
        }

        // Right control: compact green call-duration pill when minimized, else frosted 40dp handset in 1:1 chats
        if (voiceCallController != null && voiceCallController.shouldShowMinimizedButton()) {
            Spacer(Modifier.width(6.dp))
            val activeCallee = allAgents.firstOrNull { it.id == voiceCallController.activeAgent?.id }
                ?: voiceCallController.activeAgent
                ?: agent
            MinimizedCallTopBarButton(
                elapsedSec = voiceCallController.elapsedSec,
                phase = voiceCallController.phase,
                isMuted = voiceCallController.isMuted,
                onClick = onOpenMinimizedCall,
                agent = activeCallee
            )
        } else if (!agent.isGroup) {
            Spacer(Modifier.width(6.dp))
            val callInteraction = remember { MutableInteractionSource() }
            Surface(
                onClick = onOpenVoiceCall,
                interactionSource = callInteraction,
                shape = CircleShape,
                color = if (isVoiceCallActive) Color(0xFF15803D) else colors.glassSurface,
                border = BorderStroke(1.dp, if (isVoiceCallActive) Color(0xFF4ADE80) else colors.glassStroke),
                shadowElevation = 0.dp,
                tonalElevation = 0.dp,
                modifier = Modifier
                    .size(chatTopControlHeight)
                    .rokBotPressScale(pressedScale = 0.95f, interactionSource = callInteraction)
                    .rokBotSoftShadow(isCircle = true)
            ) {
                Box(contentAlignment = Alignment.Center) {
                    Icon(
                        imageVector = Icons.Rounded.Call,
                        contentDescription = tr("语音通话", "Voice call"),
                        tint = if (isVoiceCallActive) Color.White else colors.textPrimary,
                        modifier = Modifier.size(21.dp)
                    )
                }
            }
        }
    }
}

@Composable
internal fun MultiSelectTopBar(
    selectedCount: Int,
    allSelected: Boolean,
    onCancel: () -> Unit,
    onToggleSelectAll: () -> Unit,
    onDeleteClick: () -> Unit
) {
    val colors = RokBotPalette
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(colors.bgHeader)
            .statusBarsPadding()
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        IconButton(onClick = onCancel) {
            Icon(Icons.Rounded.Close, contentDescription = tr("取消", "Cancel"), tint = colors.textPrimary)
        }
        Text(
            text = tr("已选 $selectedCount 条", "$selectedCount selected"),
            color = colors.textPrimary,
            fontSize = 17.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.weight(1f)
        )
        TextButton(onClick = onToggleSelectAll) {
            Text(
                text = if (allSelected) tr("清空", "Clear") else tr("全选", "Select all"),
                color = colors.blueAccent
            )
        }
        IconButton(onClick = onDeleteClick, enabled = selectedCount > 0) {
            Icon(
                Icons.Rounded.DeleteOutline,
                contentDescription = tr("删除", "Delete"),
                tint = if (selectedCount > 0) colors.danger else colors.textMuted
            )
        }
    }
}

/** Floating multi-select bottom pill (`N selected | Copy | Forward | Select All / Clear | Cancel | Delete`). */
@Composable
internal fun MultiSelectBottomPill(
    selectedCount: Int,
    allSelected: Boolean,
    onToggleSelectAll: () -> Unit,
    onCopySelected: () -> Unit,
    onForwardSelected: () -> Unit,
    onCancel: () -> Unit,
    onDelete: () -> Unit
) {
    val colors = RokBotPalette
    Surface(
        shape = CircleShape,
        color = colors.glassSurface,
        border = BorderStroke(1.dp, colors.glassStroke),
        shadowElevation = 0.dp,
        tonalElevation = 0.dp,
        modifier = Modifier.rokBotSoftShadow(shapeRadiusDp = 22.dp)
    ) {
        Row(
            modifier = Modifier
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = 10.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            Text(
                text = tr("$selectedCount 条", "$selectedCount"),
                color = colors.textPrimary,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                style = TextStyle(fontFeatureSettings = "tnum"),
                modifier = Modifier.padding(start = 4.dp, end = 2.dp)
            )
            IconButton(
                onClick = onCopySelected,
                enabled = selectedCount > 0,
                modifier = Modifier.size(32.dp)
            ) {
                Icon(
                    imageVector = Icons.Rounded.ContentCopy,
                    contentDescription = tr("复制", "Copy"),
                    tint = if (selectedCount > 0) colors.textPrimary else colors.textMuted,
                    modifier = Modifier.size(16.dp)
                )
            }
            IconButton(
                onClick = onForwardSelected,
                enabled = selectedCount > 0,
                modifier = Modifier.size(32.dp)
            ) {
                Icon(
                    imageVector = Icons.AutoMirrored.Rounded.Reply,
                    contentDescription = tr("转发", "Forward"),
                    tint = if (selectedCount > 0) colors.textPrimary else colors.textMuted,
                    modifier = Modifier
                        .size(17.dp)
                        .graphicsLayer { scaleX = -1f }
                )
            }
            TextButton(
                onClick = onToggleSelectAll,
                contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp),
                modifier = Modifier.height(32.dp)
            ) {
                Text(
                    text = if (allSelected) tr("清空", "Clear") else tr("全选", "All"),
                    color = colors.blueAccent,
                    fontSize = 12.5.sp
                )
            }
            TextButton(
                onClick = onCancel,
                contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp),
                modifier = Modifier.height(32.dp)
            ) {
                Text(tr("取消", "Cancel"), color = colors.textSecondary, fontSize = 12.5.sp)
            }
            Surface(
                onClick = onDelete,
                enabled = selectedCount > 0,
                shape = RoundedCornerShape(RokBotRadius.pill),
                color = if (selectedCount > 0) colors.danger else colors.bgSurface2
            ) {
                Text(
                    text = if (selectedCount > 0) tr("删除 ($selectedCount)", "Delete ($selectedCount)") else tr("删除", "Delete"),
                    color = if (selectedCount > 0) Color.White else colors.textMuted,
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp)
                )
            }
        }
    }
}


internal fun shouldShowVoiceCallNudge(
    nudge: VoiceCallNudgeEvent?,
    currentAgentId: String,
    isVoiceCallActiveForAgent: Boolean,
    activeCallId: String? = null
): Boolean {
    if (nudge == null || isVoiceCallActiveForAgent) return false
    if (nudge.agentId != currentAgentId) return false
    if (!activeCallId.isNullOrBlank() && !nudge.callId.isNullOrBlank() && activeCallId == nudge.callId) {
        return false
    }
    return true
}

@Composable
internal fun VoiceCallNudgePill(
    label: String,
    onJoin: () -> Unit,
    onDismiss: () -> Unit
) {
    val colors = RokBotPalette
    Box(modifier = Modifier.fillMaxWidth().padding(top = 6.dp), contentAlignment = Alignment.Center) {
        Surface(
            shape = RoundedCornerShape(22.dp),
            color = colors.glassSurface,
            border = BorderStroke(1.dp, colors.blueAccent.copy(alpha = 0.42f)),
            shadowElevation = 0.dp,
            tonalElevation = 0.dp,
            modifier = Modifier.rokBotSoftShadow(shapeRadiusDp = 22.dp)
        ) {
            Row(
                modifier = Modifier.padding(start = 12.dp, end = 6.dp, top = 5.dp, bottom = 5.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Icon(
                    imageVector = Icons.Rounded.Call,
                    contentDescription = null,
                    tint = colors.blueAccent,
                    modifier = Modifier.size(16.dp)
                )
                Text(
                    text = label,
                    color = colors.textPrimary,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Surface(
                    onClick = onJoin,
                    shape = RoundedCornerShape(RokBotRadius.pill),
                    color = colors.blueAccent
                ) {
                    Text(
                        text = tr("加入", "Join"),
                        color = Color.White,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
                    )
                }
                IconButton(
                    onClick = onDismiss,
                    modifier = Modifier.size(26.dp)
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Close,
                        contentDescription = tr("关闭提示", "Dismiss nudge"),
                        tint = colors.textMuted,
                        modifier = Modifier.size(15.dp)
                    )
                }
            }
        }
    }
}

@Composable
internal fun TtsSpeakingPill(
    loading: Boolean,
    paused: Boolean = false,
    progress: Float = 0f,
    onTogglePause: () -> Unit = {},
    onStop: () -> Unit
) {
    val colors = RokBotPalette
    Box(modifier = Modifier.fillMaxWidth().padding(top = 6.dp), contentAlignment = Alignment.Center) {
        Surface(
            shape = RoundedCornerShape(22.dp),
            color = colors.glassSurface,
            border = BorderStroke(1.dp, colors.glassStroke),
            shadowElevation = 0.dp,
            tonalElevation = 0.dp,
            modifier = Modifier.rokBotSoftShadow(shapeRadiusDp = 22.dp)
        ) {
            Column(modifier = Modifier.width(IntrinsicSize.Max)) {
                Row(
                    modifier = Modifier.padding(start = 12.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    if (loading) {
                        CircularProgressIndicator(modifier = Modifier.size(14.dp), strokeWidth = 2.dp, color = colors.blueAccent)
                    } else {
                        IconButton(
                            onClick = onTogglePause,
                            modifier = Modifier.size(28.dp)
                        ) {
                            Icon(
                                imageVector = if (paused) Icons.Rounded.PlayArrow else Icons.Rounded.Pause,
                                contentDescription = if (paused) tr("继续", "Resume") else tr("暂停", "Pause"),
                                tint = colors.blueAccent,
                                modifier = Modifier.size(17.dp)
                            )
                        }
                    }
                    Spacer(Modifier.width(6.dp))
                    Text(
                        text = when {
                            loading -> tr("正在生成语音…", "Preparing audio…")
                            paused -> tr("已暂停", "Paused")
                            else -> tr("正在朗读…", "Reading aloud…")
                        },
                        color = colors.textPrimary,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium
                    )
                    Spacer(Modifier.width(6.dp))
                    TextButton(
                        onClick = onStop,
                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 0.dp),
                        modifier = Modifier.height(30.dp)
                    ) {
                        Icon(Icons.Rounded.Stop, contentDescription = null, tint = colors.danger, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(4.dp))
                        Text(tr("停止", "Stop"), color = colors.danger, fontSize = 13.sp)
                    }
                }
                if (!loading && progress > 0f) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 14.dp)
                            .padding(bottom = 4.dp)
                            .height(2.dp)
                            .clip(CircleShape)
                            .background(colors.border)
                    ) {
                        Box(
                            modifier = Modifier
                                .fillMaxHeight()
                                .fillMaxWidth(progress.coerceIn(0f, 1f))
                                .background(colors.blueAccent)
                        )
                    }
                }
            }
        }
    }
}

/**
 * Single & multi-message delete confirmation sheet:
 *  - Shows a 72-char preview snippet for single-message delete (without forcing multi-select!)
 *  - Awaits API completion with loading indicator & inline error display on failure
 */
@Composable
internal fun MessageDeleteConfirmSheet(
    count: Int,
    previewSnippet: String?,
    isDeleting: Boolean,
    errorMessage: String?,
    onDismiss: () -> Unit,
    onConfirmDelete: () -> Unit
) {
    val colors = RokBotPalette
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = colors.bgHeader,
        shape = RoundedCornerShape(topStart = RokBotRadius.sheet, topEnd = RokBotRadius.sheet)
    ) {
        Column(
            modifier = Modifier
                .navigationBarsPadding()
                .padding(horizontal = 20.dp, vertical = 12.dp)
        ) {
            Text(
                text = if (count == 1) tr("删除这条消息？", "Delete this message?")
                else tr("删除 $count 条消息？", "Delete $count messages?"),
                color = colors.textPrimary,
                fontSize = 18.sp,
                fontWeight = FontWeight.Bold
            )
            if (count == 1 && !previewSnippet.isNullOrBlank()) {
                Spacer(Modifier.height(10.dp))
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = colors.bgCard,
                    border = BorderStroke(RokBotSize.border, colors.border),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        text = "\"$previewSnippet\"",
                        color = colors.textSecondary,
                        fontSize = 13.5.sp,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 9.dp)
                    )
                }
            }
            Spacer(Modifier.height(8.dp))
            Text(
                text = tr(
                    "仅从本会话记录中移除，Bot 的记忆不受影响。",
                    "This will be permanently removed from this conversation history only."
                ),
                color = colors.textSecondary,
                fontSize = 14.sp
            )
            if (!errorMessage.isNullOrBlank()) {
                Spacer(Modifier.height(8.dp))
                Text(
                    text = errorMessage,
                    color = colors.danger,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Medium
                )
            }
            Spacer(Modifier.height(18.dp))
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedButton(
                    onClick = onDismiss,
                    enabled = !isDeleting,
                    shape = RoundedCornerShape(RokBotRadius.pill),
                    modifier = Modifier.weight(1f)
                ) {
                    Text(tr("取消", "Cancel"), color = colors.textPrimary)
                }
                Button(
                    onClick = onConfirmDelete,
                    enabled = !isDeleting,
                    shape = RoundedCornerShape(RokBotRadius.pill),
                    colors = ButtonDefaults.buttonColors(containerColor = colors.danger, contentColor = Color.White),
                    modifier = Modifier.weight(1f)
                ) {
                    if (isDeleting) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(16.dp),
                            strokeWidth = 2.dp,
                            color = Color.White
                        )
                    } else {
                        Text(tr("删除", "Delete"))
                    }
                }
            }
            Spacer(Modifier.height(20.dp))
        }
    }
}

internal fun extractItemCopyText(item: NormalizedChatItem): String {
    return when (item) {
        is NormalizedChatItem.MessageBubble -> item.content
        is NormalizedChatItem.ReasoningCard -> item.text
        is NormalizedChatItem.ApprovalCard -> listOfNotNull(item.title, item.subtitle, item.detail).joinToString("\n")
        is NormalizedChatItem.FormCard -> item.prompt
        is NormalizedChatItem.UserAttachmentTile -> item.fileName
        is NormalizedChatItem.VoiceCallReceipt -> item.summary?.takeIf { it.isNotBlank() }
            ?: item.turns.joinToString("\n") { "${it.speaker}: ${it.text}" }
        is NormalizedChatItem.RoutineSuggestionCard -> listOfNotNull(item.title, item.description).filter { it.isNotBlank() }.joinToString("\n")
        is NormalizedChatItem.RichCard -> listOfNotNull(item.title, item.subtitle, item.summary).filter { it.isNotBlank() }.joinToString("\n")
        else -> ""
    }
}

internal fun extractCanvasIdFromLink(rawUrl: String): String? {
    val trimmed = rawUrl.trim()
    val patterns = listOf(
        Regex("^canvas://([^/?#\\s]+)", RegexOption.IGNORE_CASE),
        Regex("^(?:rokbot|rokbot-local|grokbot|sand)://(?:app/v\\d+/)?canvas/([^/?#\\s]+)", RegexOption.IGNORE_CASE),
        Regex("/canvas/app/([^/?#\\s]+)", RegexOption.IGNORE_CASE)
    )
    for (p in patterns) {
        val m = p.find(trimmed) ?: continue
        return m.groupValues.getOrNull(1)?.takeIf { it.isNotBlank() }
    }
    return null
}

internal fun resolveAttachmentDisplayName(context: Context, uri: Uri): String {
    var displayName: String? = null
    runCatching {
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) {
                val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (idx >= 0) {
                    displayName = cursor.getString(idx)?.trim()?.takeIf { it.isNotEmpty() }
                }
            }
        }
    }
    val base = displayName
        ?: uri.lastPathSegment?.substringAfterLast('/')?.trim()?.takeIf { it.isNotEmpty() }
        ?: "file"
    if (base.contains('.')) return base
    val mime = runCatching { context.contentResolver.getType(uri) }.getOrNull()
    val ext = mime?.let { MimeTypeMap.getSingleton().getExtensionFromMimeType(it) }?.takeIf { it.isNotBlank() }
    return if (ext != null) "$base.$ext" else base
}

internal fun trCtxToast(isZh: Boolean): String = if (isZh) "最多选择 500 条消息" else "Maximum 500 messages"

internal fun resolveReplyExcerpt(item: NormalizedChatItem, isZh: Boolean): String {
    val text = extractItemCopyText(item).lineSequence().firstOrNull { it.isNotBlank() }.orEmpty().trim()
    if (text.isNotBlank()) return text.take(120)
    val bubble = item as? NormalizedChatItem.MessageBubble ?: return ""
    val firstAtt = bubble.attachments.firstOrNull() ?: return ""
    val name = firstAtt.name?.takeIf { it.isNotBlank() }
        ?: firstAtt.fileName?.takeIf { it.isNotBlank() }
        ?: firstAtt.fileNameSnake?.takeIf { it.isNotBlank() }
    if (!name.isNullOrBlank()) return name.take(120)
    val kind = (firstAtt.kind ?: firstAtt.mimeType ?: firstAtt.mimeTypeSnake ?: "").lowercase()
    return when {
        kind.startsWith("image") -> trZh(isZh, "[图片]", "Photo")
        kind.startsWith("video") -> trZh(isZh, "[视频]", "Video")
        kind.startsWith("audio") -> trZh(isZh, "[语音]", "Audio")
        else -> trZh(isZh, "[文件]", "File")
    }
}

internal fun trZh(isZh: Boolean, zh: String, en: String): String = if (isZh) zh else en
