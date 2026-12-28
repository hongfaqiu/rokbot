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
internal fun FloatingTaskProgressPopover(
    agent: AgentSummary,
    isRunning: Boolean,
    snapshot: TaskProgressModel.AgentProgressSnapshot?,
    loading: Boolean,
    projection: SessionProjection? = null,
    activeToolName: String? = null,
    actionBusy: String? = null,
    onPlanDecision: (String) -> Unit = {},
    onGoalAction: (String) -> Unit = {},
    onClose: () -> Unit,
    onNudge: (String) -> Unit,
    onOpenFullTaskProgress: () -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = RokBotPalette
    val isZh = LocalIsChinese.current
    val agentProg = agent.activeProgress
    val now = System.currentTimeMillis()

    val projSubagents = remember(projection) {
        projection?.activeSubagents.orEmpty().filter {
            it.status.isNullOrBlank() || it.status == "running"
        }.take(8)
    }
    val projJobs = remember(projection) {
        projection?.backgroundJobs.orEmpty().filter { it.status == "running" }.take(6)
    }
    val snapWorkers = remember(snapshot) {
        snapshot?.workers.orEmpty().filter { w ->
            val st = w.status.orEmpty().lowercase(Locale.US)
            st == "running" || st == "in_progress" || w.stalled
        }
    }
    val previewWorkers = remember(agentProg) { agentProg?.workersPreview.orEmpty() }
    val activeBgWorkers = maxOf(countActiveBackgroundWorkers(agentProg), projSubagents.size + projJobs.size, snapWorkers.size)
    val isEffectivelyActive = isRunning || activeBgWorkers > 0

    val capsulePresentation = remember(agentProg, projection, isRunning, activeToolName, isZh) {
        resolveTaskCapsulePresentation(
            prog = agentProg,
            projection = projection,
            isRunning = isRunning,
            activeToolName = activeToolName,
            isZh = isZh
        )
    }
    val progressRatio = capsulePresentation.determinateProgress
    val headline = capsulePresentation.headline

    // Only keep genuinely active/open tasks (never done/completed/cancelled/dismissed/stale)
    val openTasks = remember(snapshot, isEffectivelyActive) {
        filterActivePopoverTasks(snapshot?.tasks.orEmpty(), isEffectivelyActive, now)
    }
    val recentActivities = remember(snapshot) {
        snapshot?.activity.orEmpty().takeLast(3).asReversed()
    }

    val planStatus = projection?.plan?.status ?: agentProg?.planStatus
    val planTitle = projection?.plan?.title?.takeIf { it.isNotBlank() } ?: agentProg?.planTitle
    val goalStatus = projection?.goal?.status ?: agentProg?.goalStatus
    val goalObjective = projection?.goal?.objective?.takeIf { it.isNotBlank() } ?: agentProg?.goalObjective
    val goalRound = projection?.goal?.roundsCompleted ?: agentProg?.goalRound ?: 0
    val goalMaxRounds = projection?.goal?.maxRounds ?: agentProg?.goalMaxRounds
    val hasPlan = !planStatus.isNullOrBlank() && planStatus != "inactive"
    val hasGoal = goalStatus in setOf("active", "paused", "blocked")

    val hasBgSection = projSubagents.isNotEmpty() || projJobs.isNotEmpty() || snapWorkers.isNotEmpty() || previewWorkers.isNotEmpty()
    val hasAnySection = isRunning || hasBgSection || hasPlan || hasGoal || openTasks.isNotEmpty()

    Surface(
        shape = RoundedCornerShape(22.dp),
        color = colors.glassSurface,
        border = BorderStroke(1.dp, colors.glassStroke),
        shadowElevation = 0.dp,
        tonalElevation = 0.dp,
        modifier = modifier
            .widthIn(min = 260.dp, max = 330.dp)
            .rokBotSoftShadow(shapeRadiusDp = 22.dp)
    ) {
        Column(modifier = Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                when {
                    capsulePresentation.isWarning -> {
                        Box(
                            modifier = Modifier
                                .size(10.dp)
                                .clip(CircleShape)
                                .background(colors.warning)
                        )
                    }
                    progressRatio != null -> {
                        CircularProgressIndicator(
                            progress = { progressRatio },
                            strokeWidth = 2.2.dp,
                            color = colors.textPrimary,
                            trackColor = colors.bgSurface2,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                    else -> {
                        CircularProgressIndicator(
                            strokeWidth = 2.2.dp,
                            color = colors.textPrimary,
                            trackColor = colors.bgSurface2,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                }
                Spacer(Modifier.width(10.dp))
                Text(
                    text = headline,
                    color = colors.textPrimary,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f)
                )
                Spacer(Modifier.width(6.dp))
                Surface(
                    onClick = onClose,
                    shape = CircleShape,
                    color = colors.bgSurface2,
                    modifier = Modifier.size(28.dp)
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        Icon(
                            imageVector = Icons.Rounded.Close,
                            contentDescription = tr("关闭", "Close"),
                            tint = colors.textSecondary,
                            modifier = Modifier.size(16.dp)
                        )
                    }
                }
            }

            Spacer(Modifier.height(10.dp))

            if (progressRatio != null) {
                LinearProgressIndicator(
                    progress = { progressRatio },
                    color = colors.textPrimary,
                    trackColor = colors.bgSurface2,
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(3.dp)
                        .clip(RoundedCornerShape(2.dp))
                )
            } else if (isEffectivelyActive || (loading && snapshot == null && agentProg == null && projection == null)) {
                LinearProgressIndicator(
                    color = colors.textPrimary,
                    trackColor = colors.bgSurface2,
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(3.dp)
                        .clip(RoundedCornerShape(2.dp))
                )
            }

            Spacer(Modifier.height(10.dp))

            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                // 1. Live Main Thread card
                if (isRunning) {
                    val liveStep = agentProg?.liveStep
                    val mainTitle = resolveSemanticActivity(activeToolName ?: liveStep?.toolName, null)
                        ?.takeIf { it.isSpecificTool }
                        ?.let { if (isZh) it.labelZh else it.labelEn }
                        ?: humanizeTaskStep(agentProg?.currentStep, isZh)
                        ?: tr("正在努力推进…", "Working hard on it…")
                    val stepDetail = liveStep?.detail?.takeIf { it.isNotBlank() }
                    val startedAt = liveStep?.startedAtMs?.takeIf { it > 0L }
                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = colors.bgSurface2,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                            verticalArrangement = Arrangement.spacedBy(3.dp)
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(
                                    text = tr("主线程 · 进行中", "Main · Running"),
                                    color = colors.textMuted,
                                    fontSize = 10.5.sp
                                )
                                if (startedAt != null && now >= startedAt) {
                                    Text(
                                        text = "${(now - startedAt) / 1000L}s",
                                        color = colors.textMuted,
                                        fontSize = 10.5.sp,
                                        style = TextStyle(fontFeatureSettings = "tnum")
                                    )
                                }
                            }
                            Text(
                                text = mainTitle,
                                color = colors.textPrimary,
                                fontSize = 12.5.sp,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            if (stepDetail != null) {
                                Text(
                                    text = stepDetail,
                                    color = colors.textMuted,
                                    fontSize = 10.5.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }
                    }
                }

                // 2. Live Background Tasks (subagents + jobs, deduplicated)
                if (hasBgSection) {
                    Text(
                        text = tr("后台任务", "Background Tasks"),
                        color = colors.textMuted,
                        fontSize = 10.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.padding(top = 2.dp)
                    )
                    val shownIds = mutableSetOf<String>()
                    val displaySubagents = when {
                        projSubagents.isNotEmpty() -> projSubagents
                        snapWorkers.isNotEmpty() -> emptyList()
                        else -> previewWorkers.filter { it.kind != "job" }.map { w ->
                            SessionProjectionSubagent(
                                id = w.id,
                                prompt = w.title,
                                status = "running",
                                model = w.model,
                                currentActivity = w.activity,
                                stepsCompleted = w.steps,
                                startedAtMs = w.startedAtMs
                            )
                        }
                    }
                    displaySubagents.take(4).forEach { sub ->
                        if (sub.id.isNotBlank() && !shownIds.add(sub.id)) return@forEach
                        val subElapsedSec = sub.startedAtMs?.takeIf { it > 0L && now >= it }
                            ?.let { (now - it) / 1000L }
                        val meta = buildList {
                            sub.model?.takeIf { it.isNotBlank() }?.let { add(it) }
                            if (subElapsedSec != null) {
                                add(
                                    if (subElapsedSec >= 60L) tr("${subElapsedSec / 60L}分${subElapsedSec % 60L}秒", "${subElapsedSec / 60L}m ${subElapsedSec % 60L}s")
                                    else tr("${subElapsedSec}秒", "${subElapsedSec}s")
                                )
                            }
                        }.joinToString(" · ")
                        Surface(
                            shape = RoundedCornerShape(12.dp),
                            color = colors.bgSurface2,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                                verticalArrangement = Arrangement.spacedBy(2.dp)
                            ) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Box(
                                        modifier = Modifier
                                            .size(7.dp)
                                            .clip(CircleShape)
                                            .background(colors.textPrimary)
                                    )
                                    Spacer(Modifier.width(8.dp))
                                    Text(
                                        text = humanizeTaskStep(sub.prompt, isZh)
                                            ?: tr("后台任务", "Background task"),
                                        color = colors.textPrimary,
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.Medium,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                }
                                sub.currentActivity?.takeIf { it.isNotBlank() }?.let { act ->
                                    humanizeTaskStep(act, isZh)?.let { cleanAct ->
                                        Text(
                                            text = cleanAct,
                                            color = colors.textSecondary,
                                            fontSize = 11.sp,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                            modifier = Modifier.padding(start = 15.dp)
                                        )
                                    }
                                }
                                if (meta.isNotEmpty()) {
                                    Text(
                                        text = meta,
                                        color = colors.textMuted,
                                        fontSize = 10.5.sp,
                                        modifier = Modifier.padding(start = 15.dp)
                                    )
                                }
                            }
                        }
                    }
                    if (projSubagents.isEmpty() && snapWorkers.isNotEmpty()) {
                        snapWorkers.take(3).forEach { w ->
                            if (w.workId.isNotBlank() && !shownIds.add(w.workId)) return@forEach
                            Surface(
                                shape = RoundedCornerShape(12.dp),
                                color = colors.bgSurface2,
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Row(
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .size(7.dp)
                                            .clip(CircleShape)
                                            .background(if (w.stalled) colors.warning else colors.textPrimary)
                                    )
                                    Spacer(Modifier.width(9.dp))
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            text = humanizeTaskStep(w.title, isZh) ?: w.title,
                                            color = colors.textPrimary,
                                            fontSize = 12.sp,
                                            fontWeight = FontWeight.Medium,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                        val sec = (w.elapsedMs / 1000L).coerceAtLeast(0L)
                                        Text(
                                            text = if (w.stalled) {
                                                tr("等待确认 · ${sec}秒", "Needs input · ${sec}s")
                                            } else if (sec >= 60L) {
                                                tr("${sec / 60L}分${sec % 60L}秒", "${sec / 60L}m ${sec % 60L}s")
                                            } else {
                                                tr("${sec}秒", "${sec}s")
                                            },
                                            color = if (w.stalled) colors.warning else colors.textMuted,
                                            fontSize = 10.5.sp
                                        )
                                    }
                                }
                            }
                        }
                    }
                    val displayJobs = if (projJobs.isNotEmpty()) {
                        projJobs
                    } else {
                        previewWorkers.filter { it.kind == "job" }.map { w ->
                            SessionProjectionBackgroundJob(
                                jobId = w.id,
                                command = w.title,
                                status = "running",
                                startedAtMs = w.startedAtMs
                            )
                        }
                    }
                    displayJobs.take(3).forEach { job ->
                        if (job.jobId.isNotBlank() && !shownIds.add(job.jobId)) return@forEach
                        Surface(
                            shape = RoundedCornerShape(12.dp),
                            color = colors.bgSurface2,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Box(
                                    modifier = Modifier
                                        .size(7.dp)
                                        .clip(CircleShape)
                                        .background(colors.textPrimary)
                                )
                                Spacer(Modifier.width(9.dp))
                                Text(
                                    text = job.command.orEmpty(),
                                    color = colors.textPrimary,
                                    fontSize = 11.5.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }
                    }
                }

                // 3. Active Plan & Active Goal
                if (hasPlan) {
                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = colors.bgSurface2,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Text(
                                text = planTitle ?: tr("执行计划", "Plan"),
                                color = colors.textPrimary,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Medium,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f)
                            )
                            if (planStatus == "awaiting_approval") {
                                Surface(
                                    shape = RoundedCornerShape(6.dp),
                                    color = colors.accent,
                                    modifier = Modifier.clickable(enabled = actionBusy != "plan-approve") {
                                        onPlanDecision("approve")
                                    }
                                ) {
                                    Text(
                                        text = tr("批准", "Approve"),
                                        color = colors.accentText,
                                        fontSize = 10.sp,
                                        fontWeight = FontWeight.Medium,
                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                                    )
                                }
                                Surface(
                                    shape = RoundedCornerShape(6.dp),
                                    color = Color.Transparent,
                                    border = BorderStroke(1.dp, colors.border),
                                    modifier = Modifier.clickable(enabled = actionBusy != "plan-reject") {
                                        onPlanDecision("reject")
                                    }
                                ) {
                                    Text(
                                        text = tr("驳回", "Reject"),
                                        color = colors.textSecondary,
                                        fontSize = 10.sp,
                                        fontWeight = FontWeight.Medium,
                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                                    )
                                }
                            }
                        }
                    }
                }
                if (hasGoal) {
                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = colors.bgSurface2,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            val goalLabel = buildString {
                                append(goalObjective ?: tr("长期目标", "Goal"))
                                if (goalMaxRounds != null && goalMaxRounds > 0) {
                                    append("  $goalRound/$goalMaxRounds")
                                }
                            }
                            Text(
                                text = goalLabel,
                                color = colors.textPrimary,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Medium,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f)
                            )
                            val isGoalActive = goalStatus == "active"
                            val action = if (isGoalActive) "pause" else "resume"
                            Surface(
                                shape = RoundedCornerShape(6.dp),
                                color = if (isGoalActive) Color.Transparent else colors.accent.copy(alpha = 0.14f),
                                border = if (isGoalActive) BorderStroke(1.dp, colors.border) else null,
                                modifier = Modifier.clickable(enabled = actionBusy != "goal-$action") {
                                    onGoalAction(action)
                                }
                            ) {
                                Text(
                                    text = if (isGoalActive) tr("暂停", "Pause") else tr("恢复", "Resume"),
                                    color = if (isGoalActive) colors.textPrimary else colors.accent,
                                    fontSize = 10.sp,
                                    fontWeight = FontWeight.Medium,
                                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                                )
                            }
                        }
                    }
                }

                // 4. Active Open Tasks only (never done/completed/cancelled/dismissed)
                if (openTasks.isNotEmpty()) {
                    openTasks.take(5).forEach { step ->
                        val st = step.status.orEmpty().lowercase(Locale.US)
                        val isInProgress = st == "in_progress" || st == "running"
                        val isReviewOrBlocked = st == "for_review" || st == "blocked"
                        Surface(
                            shape = RoundedCornerShape(12.dp),
                            color = colors.bgSurface2,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                when {
                                    isReviewOrBlocked -> Icon(
                                        imageVector = Icons.Rounded.PauseCircle,
                                        contentDescription = null,
                                        tint = colors.warning,
                                        modifier = Modifier.size(17.dp)
                                    )
                                    isInProgress -> CircularProgressIndicator(
                                        strokeWidth = 2.dp,
                                        color = colors.textPrimary,
                                        trackColor = colors.border,
                                        modifier = Modifier.size(15.dp)
                                    )
                                    else -> Icon(
                                        imageVector = Icons.Rounded.RadioButtonUnchecked,
                                        contentDescription = null,
                                        tint = colors.textMuted,
                                        modifier = Modifier.size(17.dp)
                                    )
                                }
                                Spacer(Modifier.width(9.dp))
                                Column(modifier = Modifier.weight(1f)) {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Text(
                                            text = humanizeTaskStep(step.title, isZh) ?: step.title,
                                            color = colors.textPrimary,
                                            fontSize = 13.sp,
                                            fontWeight = if (isInProgress || isReviewOrBlocked) FontWeight.SemiBold else FontWeight.Normal,
                                            maxLines = 2,
                                            overflow = TextOverflow.Ellipsis,
                                            modifier = Modifier.weight(1f, fill = false)
                                        )
                                        if (isReviewOrBlocked) {
                                            Spacer(Modifier.width(6.dp))
                                            Text(
                                                text = tr("等待确认", "Needs review"),
                                                color = colors.warning,
                                                fontSize = 10.5.sp,
                                                fontWeight = FontWeight.SemiBold
                                            )
                                        }
                                    }
                                    if (!step.notes.isNullOrBlank()) {
                                        Text(
                                            text = step.notes,
                                            color = colors.textSecondary,
                                            fontSize = 11.sp,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                // 5. Fallback when no live sections exist
                if (!hasAnySection) {
                    if (recentActivities.isNotEmpty()) {
                        val hhmmss = remember { SimpleDateFormat("HH:mm:ss", Locale.US) }
                        recentActivities.forEach { act ->
                            Surface(
                                shape = RoundedCornerShape(12.dp),
                                color = colors.bgSurface2,
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Row(
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    if (act.atMs > 0L) {
                                        Text(
                                            text = hhmmss.format(Date(act.atMs)),
                                            color = colors.textMuted,
                                            fontSize = 10.5.sp
                                        )
                                        Spacer(Modifier.width(8.dp))
                                    }
                                    Text(
                                        text = humanizeTaskStep(act.label, isZh) ?: act.label.orEmpty(),
                                        color = colors.textPrimary,
                                        fontSize = 12.5.sp,
                                        maxLines = 2,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                }
                            }
                        }
                    } else {
                        Surface(
                            shape = RoundedCornerShape(12.dp),
                            color = colors.bgSurface2,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 9.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                if (isEffectivelyActive) {
                                    CircularProgressIndicator(
                                        strokeWidth = 2.dp,
                                        color = colors.textPrimary,
                                        trackColor = colors.border,
                                        modifier = Modifier.size(15.dp)
                                    )
                                } else {
                                    Icon(
                                        imageVector = Icons.Rounded.TaskAlt,
                                        contentDescription = null,
                                        tint = colors.textSecondary,
                                        modifier = Modifier.size(16.dp)
                                    )
                                }
                                Spacer(Modifier.width(9.dp))
                                Text(
                                    text = if (isEffectivelyActive) tr("正在努力推进…", "Working hard on it…")
                                    else tr("点击下方按钮查看完整任务板", "Open full task board below"),
                                    color = colors.textPrimary,
                                    fontSize = 13.sp,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }
                    }
                }
            }

            Spacer(Modifier.height(12.dp))
            HorizontalDivider(thickness = RokBotSize.divider, color = colors.border)
            Spacer(Modifier.height(10.dp))

            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Surface(
                    onClick = { onNudge("status") },
                    shape = CircleShape,
                    color = colors.accent,
                    modifier = Modifier.size(32.dp)
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        Icon(
                            imageVector = Icons.Rounded.NotificationsActive,
                            contentDescription = tr("催看进度", "Ask update"),
                            tint = colors.accentText,
                            modifier = Modifier.size(16.dp)
                        )
                    }
                }
                Spacer(Modifier.width(8.dp))
                Surface(
                    onClick = { onNudge("resume") },
                    shape = CircleShape,
                    color = colors.bgSurface2,
                    modifier = Modifier.size(32.dp)
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        Icon(
                            imageVector = Icons.Rounded.PlayArrow,
                            contentDescription = tr("继续推进", "Resume"),
                            tint = colors.textPrimary,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                }
                Spacer(Modifier.width(8.dp))
                Surface(
                    onClick = onOpenFullTaskProgress,
                    shape = RoundedCornerShape(RokBotRadius.pill),
                    color = colors.bgSurface2,
                    modifier = Modifier.height(32.dp)
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 10.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.ChecklistRtl,
                            contentDescription = null,
                            tint = colors.textPrimary,
                            modifier = Modifier.size(15.dp)
                        )
                        Spacer(Modifier.width(5.dp))
                        Text(
                            text = tr("任务详情", "Full view"),
                            color = colors.textPrimary,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium
                        )
                    }
                }
                Spacer(Modifier.weight(1f))
                Text(
                    text = if (progressRatio != null) "${(progressRatio * 100).roundToInt()}%"
                    else if (isEffectivelyActive) tr("进行中", "Live")
                    else "",
                    color = colors.textMuted,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Medium
                )
            }
        }
    }
}

@Composable
internal fun FloatingActivityProgressPopover(
    agent: AgentSummary,
    isRunning: Boolean,
    projection: SessionProjection?,
    activeToolName: String?,
    actionBusy: String?,
    onPlanDecision: (String) -> Unit,
    onGoalAction: (String) -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = RokBotPalette
    val isZh = LocalIsChinese.current
    val ap = agent.activeProgress
    val nowMs = System.currentTimeMillis()

    val subagents = remember(projection, ap) {
        val fromProj = projection?.activeSubagents.orEmpty()
        if (fromProj.isNotEmpty()) {
            fromProj.take(8)
        } else {
            ap?.workersPreview.orEmpty()
                .filter { it.kind != "job" }
                .map { w ->
                    SessionProjectionSubagent(
                        id = w.id,
                        prompt = w.title,
                        status = "running",
                        model = w.model,
                        currentActivity = w.activity,
                        stepsCompleted = w.steps,
                        startedAtMs = w.startedAtMs
                    )
                }
        }
    }
    val jobs = remember(projection, ap) {
        val fromProj = projection?.backgroundJobs.orEmpty()
        if (fromProj.isNotEmpty()) {
            fromProj.filter { it.status == "running" }
        } else {
            ap?.workersPreview.orEmpty()
                .filter { it.kind == "job" }
                .map { w ->
                    SessionProjectionBackgroundJob(
                        jobId = w.id,
                        command = w.title,
                        status = "running",
                        startedAtMs = w.startedAtMs
                    )
                }
        }
    }

    val planStatus = projection?.plan?.status ?: ap?.planStatus
    val planTitle = projection?.plan?.title?.takeIf { it.isNotBlank() } ?: ap?.planTitle
    val goalStatus = projection?.goal?.status ?: ap?.goalStatus
    val goalObjective = projection?.goal?.objective?.takeIf { it.isNotBlank() } ?: ap?.goalObjective
    val goalRound = projection?.goal?.roundsCompleted ?: ap?.goalRound ?: 0
    val goalMaxRounds = projection?.goal?.maxRounds ?: ap?.goalMaxRounds
    val touchedFilesCount = projection?.workingState?.touchedFiles?.size ?: ap?.touchedFilesCount ?: 0
    val lastVerificationPassed = projection?.workingState?.verifications?.lastOrNull()?.passed
        ?: ap?.lastVerificationPassed

    val hasMainStep = isRunning && (!activeToolName.isNullOrBlank() || ap?.liveStep != null)
    val hasPlan = !planStatus.isNullOrBlank() && planStatus != "inactive"
    val hasGoal = goalStatus in setOf("active", "paused", "blocked")
    val hasAnySection = hasMainStep || subagents.isNotEmpty() || jobs.isNotEmpty() || hasPlan || hasGoal

    Surface(
        shape = RoundedCornerShape(18.dp),
        color = colors.glassSurface,
        border = BorderStroke(1.dp, colors.glassStroke),
        shadowElevation = 0.dp,
        tonalElevation = 0.dp,
        modifier = modifier
            .widthIn(min = 260.dp, max = 316.dp)
            .rokBotSoftShadow(shapeRadiusDp = 18.dp)
    ) {
        Column(
            modifier = Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            // Header row matching Desktop BotActivityRow
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                CircularProgressIndicator(
                    strokeWidth = 2.dp,
                    color = colors.accent,
                    modifier = Modifier.size(14.dp)
                )
                Text(
                    text = tr("任务进展", "Task Progress"),
                    color = colors.textPrimary,
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f)
                )
            }

            // Main thread live step
            if (hasMainStep) {
                val liveStep = ap?.liveStep
                val stepTitle = humanizeTaskStep(ap?.currentStep, isZh)
                    ?: resolveSemanticActivity(activeToolName ?: liveStep?.toolName, null)?.let {
                        if (isZh) it.labelZh else it.labelEn
                    }?.trimEnd('…')
                    ?: tr("执行中", "Running")
                val stepDetail = liveStep?.detail?.takeIf { it.isNotBlank() }
                val startedAt = liveStep?.startedAtMs?.takeIf { it > 0L }
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = colors.bgCard.copy(alpha = 0.65f),
                    border = BorderStroke(1.dp, colors.borderSubtle),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(
                        modifier = Modifier.padding(10.dp),
                        verticalArrangement = Arrangement.spacedBy(3.dp)
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = tr("主线程 · 进行中", "Main · Running"),
                                color = colors.textMuted,
                                fontSize = 10.5.sp
                            )
                            if (startedAt != null && nowMs >= startedAt) {
                                Text(
                                    text = "${(nowMs - startedAt) / 1000L}s",
                                    color = colors.textMuted,
                                    fontSize = 10.5.sp,
                                    style = TextStyle(fontFeatureSettings = "tnum")
                                )
                            }
                        }
                        Text(
                            text = stepTitle,
                            color = colors.textPrimary,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        if (stepDetail != null) {
                            Text(
                                text = stepDetail,
                                color = colors.textMuted,
                                fontSize = 10.5.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                }
            }

            // Background tasks (subagents + background jobs)
            if (subagents.isNotEmpty() || jobs.isNotEmpty()) {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        text = tr("后台任务", "Background Tasks"),
                        color = colors.textMuted,
                        fontSize = 10.5.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                    subagents.forEach { sub ->
                        val isSubRunning = sub.status.isNullOrBlank() || sub.status == "running"
                        val dotColor = when {
                            isSubRunning -> colors.accent
                            sub.status == "done" -> colors.success
                            else -> colors.textMuted
                        }
                        val subElapsedSec = sub.startedAtMs?.takeIf { it > 0L && nowMs >= it }
                            ?.let { (nowMs - it) / 1000L }
                        Surface(
                            shape = RoundedCornerShape(10.dp),
                            color = colors.bgCard.copy(alpha = 0.65f),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp),
                                verticalArrangement = Arrangement.spacedBy(2.dp)
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .size(6.dp)
                                            .background(dotColor, CircleShape)
                                    )
                                    Text(
                                        text = sub.prompt?.takeIf { it.isNotBlank() }?.take(60)
                                            ?: tr("后台任务", "Background task"),
                                        color = colors.textPrimary,
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.Medium,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                }
                                sub.currentActivity?.takeIf { it.isNotBlank() }?.let { act ->
                                    Text(
                                        text = humanizeTaskStep(act, isZh) ?: act,
                                        color = colors.textSecondary,
                                        fontSize = 11.sp,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.padding(start = 12.dp)
                                    )
                                }
                                val metaParts = buildList {
                                    sub.model?.takeIf { it.isNotBlank() }?.let { add(it) }
                                    if (isSubRunning && subElapsedSec != null) {
                                        add("${subElapsedSec}s")
                                    }
                                }
                                if (metaParts.isNotEmpty()) {
                                    Text(
                                        text = metaParts.joinToString(" · "),
                                        color = colors.textMuted,
                                        fontSize = 10.sp,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.padding(start = 12.dp)
                                    )
                                }
                            }
                        }
                    }
                    jobs.forEach { job ->
                        Surface(
                            shape = RoundedCornerShape(10.dp),
                            color = colors.bgCard.copy(alpha = 0.65f),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                Box(
                                    modifier = Modifier
                                        .size(6.dp)
                                        .background(colors.accent, CircleShape)
                                )
                                Text(
                                    text = job.command.orEmpty(),
                                    color = colors.textPrimary,
                                    fontSize = 10.5.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }
                    }
                }
            }

            // Plan compact card
            if (hasPlan) {
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = colors.bgCard.copy(alpha = 0.65f),
                    border = BorderStroke(1.dp, colors.borderSubtle),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Text(
                            text = planTitle ?: tr("执行计划", "Plan"),
                            color = colors.textPrimary,
                            fontSize = 11.5.sp,
                            fontWeight = FontWeight.Medium,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f)
                        )
                        if (planStatus == "awaiting_approval") {
                            Surface(
                                shape = RoundedCornerShape(6.dp),
                                color = colors.accent,
                                modifier = Modifier.clickable(enabled = actionBusy != "plan-approve") {
                                    onPlanDecision("approve")
                                }
                            ) {
                                Text(
                                    text = tr("批准", "Approve"),
                                    color = Color.White,
                                    fontSize = 10.sp,
                                    fontWeight = FontWeight.Medium,
                                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                                )
                            }
                            Surface(
                                shape = RoundedCornerShape(6.dp),
                                color = Color.Transparent,
                                border = BorderStroke(1.dp, colors.borderSubtle),
                                modifier = Modifier.clickable(enabled = actionBusy != "plan-reject") {
                                    onPlanDecision("reject")
                                }
                            ) {
                                Text(
                                    text = tr("驳回", "Reject"),
                                    color = colors.textSecondary,
                                    fontSize = 10.sp,
                                    fontWeight = FontWeight.Medium,
                                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                                )
                            }
                        }
                    }
                }
            }

            // Goal compact card
            if (hasGoal) {
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = colors.bgCard.copy(alpha = 0.65f),
                    border = BorderStroke(1.dp, colors.borderSubtle),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        val goalLabel = buildString {
                            append(goalObjective ?: tr("长期目标", "Goal"))
                            if (goalMaxRounds != null && goalMaxRounds > 0) {
                                append("  $goalRound/$goalMaxRounds")
                            }
                        }
                        Text(
                            text = goalLabel,
                            color = colors.textPrimary,
                            fontSize = 11.5.sp,
                            fontWeight = FontWeight.Medium,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f)
                        )
                        val isGoalActive = goalStatus == "active"
                        val action = if (isGoalActive) "pause" else "resume"
                        Surface(
                            shape = RoundedCornerShape(6.dp),
                            color = if (isGoalActive) Color.Transparent else colors.accent.copy(alpha = 0.14f),
                            border = if (isGoalActive) BorderStroke(1.dp, colors.borderSubtle) else null,
                            modifier = Modifier.clickable(enabled = actionBusy != "goal-$action") {
                                onGoalAction(action)
                            }
                        ) {
                            Text(
                                text = if (isGoalActive) tr("暂停", "Pause") else tr("恢复", "Resume"),
                                color = if (isGoalActive) colors.textPrimary else colors.accent,
                                fontSize = 10.sp,
                                fontWeight = FontWeight.Medium,
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                            )
                        }
                    }
                }
            }

            // Fallback summary when no sections are active
            if (!hasAnySection) {
                Text(
                    text = humanizeTaskStep(ap?.currentStep ?: ap?.title, isZh)
                        ?: tr("正在处理中…", "Working on it…"),
                    color = colors.textSecondary,
                    fontSize = 12.sp
                )
            }

            // Footer metadata (touched files & verification status)
            if (touchedFilesCount > 0 || lastVerificationPassed != null) {
                HorizontalDivider(color = colors.borderSubtle)
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    if (touchedFilesCount > 0) {
                        Text(
                            text = if (isZh) "$touchedFilesCount 个改动文件" else "$touchedFilesCount file(s)",
                            color = colors.textMuted,
                            fontSize = 10.5.sp
                        )
                    }
                    if (lastVerificationPassed != null) {
                        Text(
                            text = if (lastVerificationPassed) {
                                if (isZh) "✓ 验证通过" else "✓ Verified"
                            } else {
                                if (isZh) "✕ 验证失败" else "✕ Check failed"
                            },
                            color = if (lastVerificationPassed) colors.success else colors.danger,
                            fontSize = 10.5.sp,
                            fontWeight = FontWeight.Medium
                        )
                    }
                }
            }
        }
    }
}

internal val PURE_STEP_PLACEHOLDER_ZH_RE = Regex("^正在推进第\\s*\\d+\\s*步.*|^第\\s*\\d+\\s*步$")
internal val PURE_STEP_PLACEHOLDER_EN_RE = Regex("^working on step\\s*\\d+.*|^step\\s*#?\\d+$", RegexOption.IGNORE_CASE)
internal val LEADING_STEP_PREFIX_RE = Regex("^(?:第\\s*\\d+\\s*步|step\\s*#?\\d+)\\s*(?:[·•:：\\-]\\s*)?", RegexOption.IGNORE_CASE)
internal val RAW_TOOL_TOKEN_RE = Regex("^[a-zA-Z][a-zA-Z0-9_.:-]*$")

internal fun humanizeTaskStep(raw: String?, isZh: Boolean): String? {
    val t = raw?.trim().orEmpty()
    if (t.isEmpty()) return null
    if (PURE_STEP_PLACEHOLDER_ZH_RE.matches(t) || PURE_STEP_PLACEHOLDER_EN_RE.matches(t)) return null
    val cleaned = t.replaceFirst(LEADING_STEP_PREFIX_RE, "").trim()
    if (cleaned.isEmpty()) return null
    if (PURE_STEP_PLACEHOLDER_ZH_RE.matches(cleaned) || PURE_STEP_PLACEHOLDER_EN_RE.matches(cleaned)) return null
    val lower = cleaned.lowercase(Locale.US)
    if (lower == "shell" || lower == "bash" || lower == "run_shell" || lower.startsWith("background command")) {
        return if (isZh) "正在执行终端命令" else "Running command"
    }
    if (lower == "运行脚本" || lower == "在远程电脑运行脚本" || lower == "running script" || lower.startsWith("目标轮次") || lower.startsWith("goal round")) {
        return null
    }
    if (lower == "thinking" || lower == "reasoning") {
        return if (isZh) "正在分析与思考" else "Thinking"
    }
    // Map raw tool tokens (including "computer_window · bash") to friendly semantic labels
    val parts = cleaned.split(Regex("\\s*[·•]\\s*")).map { it.trim() }.filter { it.isNotEmpty() }
    if (parts.all { RAW_TOOL_TOKEN_RE.matches(it) }) {
        val fromLast = parts.lastOrNull()?.let { resolveSemanticActivity(it, null) }?.takeIf { it.isSpecificTool }
        val fromAny = fromLast ?: parts.firstNotNullOfOrNull { resolveSemanticActivity(it, null)?.takeIf { s -> s.isSpecificTool } }
        if (fromAny != null) {
            return if (isZh) fromAny.labelZh else fromAny.labelEn
        }
    }
    return cleaned
}

