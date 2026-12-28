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

enum class ChatScrollMode {
    PINNED_BOTTOM,
    FREE
}

enum class LivingBotExpression {
    SPAWNING,
    THINKING,
    WORKING,
    TYPING,
    NEEDS_YOU,
    CELEBRATING,
    TURN_FAILED
}

data class SemanticActivityLabel(
    val key: String,
    val labelZh: String,
    val labelEn: String,
    val isSpecificTool: Boolean
)

/**
 * Pure count of active background / scheduled tasks for gating `TaskCapsule`.
 * Never counts ordinary single-turn `isRunning` chat streaming.
 */
fun computeActiveBackgroundTasks(
    prog: ActiveProgress?,
    snapshot: TaskProgressModel.AgentProgressSnapshot?,
    progressIsFresh: Boolean
): Int {
    val snapWorkers = snapshot?.workers?.count { w ->
        val st = w.status.orEmpty().lowercase(Locale.US)
        st == "running" || st == "in_progress" || w.stalled
    } ?: 0
    val progWorkers = maxOf(
        ((prog?.runningWorkers ?: 0) + (prog?.runningJobs ?: 0)).coerceAtLeast(0),
        prog?.workersPreview?.size ?: 0
    )
    val isActiveWorkerLane = prog != null &&
        prog.phase.equals("working", ignoreCase = true) &&
        (prog.lane.equals("worker", ignoreCase = true) || prog.kind.equals("workers", ignoreCase = true))
    val activeWorkers = maxOf(snapWorkers, progWorkers, if (isActiveWorkerLane) 1 else 0)

    val snapTasks = snapshot?.tasks?.count { t ->
        val st = t.status.orEmpty().lowercase(Locale.US)
        st == "in_progress" || st == "running" || st == "open" || st == "queued" || st == "pending" || st == "for_review" || st == "blocked"
    } ?: 0
    val progTasks = if (progressIsFresh && prog != null) {
        val total = prog.total ?: 0
        val done = prog.done ?: 0
        val openTasks = when {
            prog.open != null -> prog.open.coerceAtLeast(0)
            total > 0 -> (total - done).coerceAtLeast(0)
            else -> 0
        }
        val blockedTasks = (prog.blocked ?: 0).coerceAtLeast(0)
        val pendingApprovals = (prog.pendingApprovals ?: 0).coerceAtLeast(0)
        val isBlockedOrReview = prog.status.equals("for_review", true) ||
            prog.status.equals("blocked", true) ||
            prog.phase.equals("blocked", true) ||
            prog.planStatus == "awaiting_approval" ||
            prog.goalStatus == "blocked" ||
            pendingApprovals > 0 ||
            blockedTasks > 0
        val isScheduledOrBackground = prog.status.equals("scheduled", true) ||
            prog.phase.equals("background", true) ||
            prog.phase.equals("scheduled", true) ||
            prog.phase.equals("cron", true) ||
            prog.goalStatus == "active" ||
            prog.liveStep != null
        when {
            openTasks > 0 -> openTasks
            pendingApprovals > 0 -> pendingApprovals
            isBlockedOrReview || isScheduledOrBackground -> 1
            else -> 0
        }
    } else 0

    return activeWorkers + maxOf(snapTasks, progTasks)
}

internal fun resolveActiveTurnToolName(items: List<NormalizedChatItem>): String? {
    val activeStatuses = setOf("running", "pending", "in_progress", "starting")
    for (i in items.indices.reversed()) {
        val item = items[i]
        if (item is NormalizedChatItem.MessageBubble && item.isUser) break
        if (item is NormalizedChatItem.ToolGroup) {
            val runningItem = item.items.lastOrNull {
                it.status.lowercase(Locale.US) in activeStatuses
            }
            if (runningItem != null && runningItem.name.isNotBlank()) {
                return runningItem.name
            }
        }
    }
    return null
}

internal fun filterActivePopoverTasks(
    tasks: List<TaskProgressModel.TaskItem>,
    isEffectivelyActive: Boolean,
    nowMs: Long = System.currentTimeMillis()
): List<TaskProgressModel.TaskItem> {
    val activeStatuses = setOf(
        "in_progress", "running", "for_review", "blocked", "open", "queued", "pending"
    )
    return tasks.filter { t ->
        val st = t.status.orEmpty().lowercase(Locale.US)
        if (st !in activeStatuses) return@filter false
        val updated = t.updatedAtMs
        when {
            updated <= 0L -> true
            (st == "in_progress" || st == "running") && !isEffectivelyActive ->
                (nowMs - updated) < STALE_IN_PROGRESS_TASK_MS
            st == "open" || st == "queued" || st == "pending" ->
                (nowMs - updated) < STALE_OPEN_TASK_MS
            else -> true
        }
    }
}

internal data class TaskCapsulePresentation(
    val headline: String,
    val sublabel: String,
    val determinateProgress: Float?,
    val isWarning: Boolean
)

internal fun resolveTaskCapsulePresentation(
    prog: ActiveProgress?,
    projection: SessionProjection?,
    isRunning: Boolean,
    activeToolName: String?,
    isZh: Boolean
): TaskCapsulePresentation {
    val projSubagents = projection?.activeSubagents.orEmpty().filter {
        it.status.isNullOrBlank() || it.status == "running"
    }
    val projJobs = projection?.backgroundJobs.orEmpty().filter { it.status == "running" }
    val activeBgWorkers = maxOf(countActiveBackgroundWorkers(prog), projSubagents.size + projJobs.size)
    val pendingApprovals = maxOf(prog?.pendingApprovals ?: 0, projection?.pendingApprovalsCount ?: 0)
    val planStatus = projection?.plan?.status ?: prog?.planStatus
    val planTitle = projection?.plan?.title?.takeIf { it.isNotBlank() } ?: prog?.planTitle
    val goalStatus = projection?.goal?.status ?: prog?.goalStatus
    val goalRound = projection?.goal?.roundsCompleted ?: prog?.goalRound ?: 0
    val goalMaxRounds = projection?.goal?.maxRounds ?: prog?.goalMaxRounds ?: 0
    val openTasks = when {
        prog?.open != null -> prog.open.coerceAtLeast(0)
        (prog?.total ?: 0) > 0 -> ((prog?.total ?: 0) - (prog?.done ?: 0)).coerceAtLeast(0)
        else -> 0
    }
    val hasGenuineOpenTaskRatio = prog?.done != null &&
        prog.total != null &&
        prog.total > 0 &&
        openTasks > 0 &&
        prog.done < prog.total
    val isWarning = pendingApprovals > 0 ||
        planStatus == "awaiting_approval" ||
        goalStatus == "blocked" ||
        prog?.status.equals("for_review", ignoreCase = true) ||
        prog?.status.equals("blocked", ignoreCase = true) ||
        prog?.phase.equals("for_review", ignoreCase = true) ||
        prog?.phase.equals("blocked", ignoreCase = true) ||
        (prog?.blocked ?: 0) > 0

    fun cleanNonGeneric(raw: String?): String? {
        val t = raw?.trim().orEmpty()
        if (t.isEmpty()) return null
        if (t.equals("Working", ignoreCase = true) || t.equals("Idle", ignoreCase = true)) return null
        return humanizeTaskStep(t, isZh)
    }

    val liveWorkerHeadline = projSubagents.firstOrNull()?.let { sub ->
        cleanNonGeneric(sub.currentActivity) ?: cleanNonGeneric(sub.prompt)
    } ?: prog?.workersPreview?.firstOrNull()?.let { w ->
        cleanNonGeneric(w.activity) ?: cleanNonGeneric(w.title)
    } ?: projJobs.firstOrNull()?.let { job ->
        cleanNonGeneric(job.command)
    }

    val headline = when {
        planStatus == "awaiting_approval" ->
            planTitle?.let { if (isZh) "计划待确认 · $it" else "Review plan · $it" }
                ?: if (isZh) "计划待确认" else "Plan review"
        pendingApprovals > 0 ->
            if (isZh) "待确认操作 ($pendingApprovals)" else "Needs approval ($pendingApprovals)"
        goalStatus == "blocked" ->
            if (isZh) "目标受阻" else "Goal blocked"
        isRunning -> {
            resolveSemanticActivity(activeToolName, null)
                ?.takeIf { it.isSpecificTool }
                ?.let { if (isZh) it.labelZh else it.labelEn }
                ?: prog?.liveStep?.let { step ->
                    cleanNonGeneric(prog.currentStep)
                        ?: resolveSemanticActivity(step.toolName, null)
                            ?.takeIf { it.isSpecificTool }
                            ?.let { if (isZh) it.labelZh else it.labelEn }
                }
                ?: liveWorkerHeadline
                ?: cleanNonGeneric(prog?.currentStep)
                ?: cleanNonGeneric(prog?.title)
                ?: cleanNonGeneric(prog?.summary)
                ?: if (isZh) "正在努力推进…" else "Working hard on it…"
        }
        else -> {
            liveWorkerHeadline
                ?: cleanNonGeneric(prog?.currentStep)
                ?: cleanNonGeneric(prog?.title)
                ?: cleanNonGeneric(prog?.summary)
                ?: if (activeBgWorkers > 0) {
                    if (isZh) "$activeBgWorkers 个后台任务" else "$activeBgWorkers bg tasks"
                } else {
                    if (isZh) "正在努力推进…" else "Working on it…"
                }
        }
    }

    val sublabel = when {
        isWarning -> if (isZh) "• 等待确认" else "• Needs input"
        activeBgWorkers > 0 && !isRunning -> {
            if (activeBgWorkers == 1) {
                if (isZh) "• 后台执行中" else "• Background"
            } else {
                if (isZh) "• $activeBgWorkers 个后台任务" else "• $activeBgWorkers bg"
            }
        }
        activeBgWorkers > 0 && isRunning ->
            if (isZh) "• 主聊 + 后台协同" else "• Main + bg"
        isRunning ->
            if (isZh) "• 进行中" else "• Live"
        goalStatus == "active" && goalMaxRounds > 0 ->
            if (isZh) "• 推进目标" else "• Working on goal"
        hasGenuineOpenTaskRatio ->
            "• ${prog!!.done}/${prog.total}"
        else ->
            if (isZh) "• 推进中" else "• Active"
    }

    val determinateProgress: Float? = when {
        isWarning || isRunning || activeBgWorkers > 0 -> null
        hasGenuineOpenTaskRatio -> (prog!!.done!!.toFloat() / prog.total!!.toFloat()).coerceIn(0f, 1f)
        prog?.percent != null && prog.percent in 0..99 -> (prog.percent / 100f).coerceIn(0f, 1f)
        else -> null
    }

    return TaskCapsulePresentation(
        headline = headline,
        sublabel = sublabel,
        determinateProgress = determinateProgress,
        isWarning = isWarning
    )
}

/**
 * Maps 25+ semantic tool/activity names into localized shimmer labels.
 */
fun resolveSemanticActivity(toolName: String?, rawStep: String?): SemanticActivityLabel? {
    val raw = (toolName?.takeIf { it.isNotBlank() } ?: rawStep)?.trim().orEmpty()
    if (raw.isEmpty()) return null
    val lower = raw.lowercase(Locale.US)

    return when {
        lower.contains("web_search") || lower.contains("search_web") || lower.contains("tavily") || lower.contains("google_search") || lower == "search" ->
            SemanticActivityLabel("search", "正在搜索网络", "Searching the web", true)
        lower.contains("fetch_url") || lower.contains("web_fetch") || lower.contains("read_webpage") || lower.contains("open_url") || lower.contains("crawl") ->
            SemanticActivityLabel("webpage", "正在阅读网页", "Reading webpage", true)
        lower.contains("browser") || lower.contains("playwright") || lower.contains("navigate") ->
            SemanticActivityLabel("browser", "正在操作浏览器", "Using browser", true)
        lower.contains("screenshot") || lower.contains("screen_capture") ->
            SemanticActivityLabel("screenshot", "正在截取屏幕", "Capturing screen", true)
        lower.contains("read_file") || lower.contains("view_file") || lower == "read" || lower == "cat" ->
            SemanticActivityLabel("file_read", "正在读取文件", "Reading file", true)
        lower.contains("write_file") || lower.contains("edit_file") || lower.contains("replace_file") || lower.contains("create_file") || lower.contains("patch") ->
            SemanticActivityLabel("file_write", "正在编辑文件", "Editing file", true)
        lower.contains("list_dir") || lower.contains("find_files") || lower.contains("find_by_name") || lower.contains("glob") || lower.contains("grep") || lower.contains("search_files") || lower.contains("ripgrep") ->
            SemanticActivityLabel("file_search", "正在检索文件", "Searching files", true)
        lower.contains("move_file") || lower.contains("organize") || lower.contains("mkdir") || lower.contains("delete_file") || lower.contains("copy_file") ->
            SemanticActivityLabel("file_organize", "正在整理文件", "Organizing files", true)
        lower == "bash" || lower == "shell" || lower.contains("run_shell") || lower.contains("run_command") || lower.contains("exec") || lower.contains("terminal") ->
            SemanticActivityLabel("shell", "正在运行命令", "Running command", true)
        lower.contains("python") || lower.contains("node") || lower.contains("code_interpreter") || lower.contains("run_code") || lower == "eval" ->
            SemanticActivityLabel("code", "正在执行代码", "Running code", true)
        lower.contains("computer") || lower.contains("desktop") || lower.contains("mouse") || lower.contains("keyboard") || lower.contains("gui") || lower.contains("vnc") ->
            SemanticActivityLabel("computer", "正在操作电脑", "Controlling computer", true)
        lower.contains("generate_image") || lower.contains("image_gen") || lower.contains("dalle") || lower.contains("imagen") ->
            SemanticActivityLabel("image_gen", "正在生成图片", "Generating image", true)
        lower.contains("generate_video") || lower.contains("video_gen") || lower.contains("veo") ->
            SemanticActivityLabel("video_gen", "正在生成视频", "Generating video", true)
        lower.contains("analyze_image") || lower.contains("vision") || lower.contains("ocr") ->
            SemanticActivityLabel("vision", "正在识别图像", "Analyzing image", true)
        lower.contains("transcribe") || lower.contains("whisper") || lower.contains("speech_to_text") ->
            SemanticActivityLabel("audio_transcribe", "正在转录音频", "Transcribing audio", true)
        lower.contains("text_to_speech") || lower == "tts" || lower.contains("tts_") || lower.contains("synthesize") ->
            SemanticActivityLabel("tts", "正在合成语音", "Generating speech", true)
        lower.contains("sessions_spawn") || lower.contains("spawn_subagent") || lower.contains("delegate") || lower.contains("invoke_subagent") ->
            SemanticActivityLabel("delegate", "正在委派子任务", "Delegating task", true)
        lower.contains("deliveragentmessage") || lower.contains("agent_message") || lower.contains("contact_bot") || lower.contains("send_to_agent") ->
            SemanticActivityLabel("interbot", "正在联系其他 Bot", "Messaging another Bot", true)
        lower.contains("memory_search") || lower.contains("memory_read") || lower.contains("recall") ->
            SemanticActivityLabel("memory_read", "正在检索记忆", "Recalling memory", true)
        lower.contains("memory_save") || lower.contains("memory_write") || lower.contains("remember") ->
            SemanticActivityLabel("memory_save", "正在保存记忆", "Saving memory", true)
        lower.contains("calendar") || lower.contains("schedule") || lower.contains("cron") || lower.contains("reminder") ->
            SemanticActivityLabel("schedule", "正在安排日程", "Scheduling task", true)
        lower.contains("gmail") || lower.contains("email") || lower.contains("send_mail") ->
            SemanticActivityLabel("email", "正在处理邮件", "Handling email", true)
        lower.contains("slack") || lower.contains("discord") || lower.contains("telegram") || lower.contains("feishu") ->
            SemanticActivityLabel("messaging", "正在同步消息", "Syncing messages", true)
        lower.contains("github") || lower.contains("git_") || lower == "git" || lower.contains("pull_request") ->
            SemanticActivityLabel("git", "正在操作代码库", "Working with repository", true)
        lower.contains("sql") || lower.contains("database") || lower.contains("query_db") ->
            SemanticActivityLabel("database", "正在查询数据库", "Querying database", true)
        lower.contains("pdf") || lower.contains("docx") || lower.contains("xlsx") || lower.contains("spreadsheet") ->
            SemanticActivityLabel("document", "正在处理文档", "Processing document", true)
        lower.contains("install") || lower.contains("build") || lower.contains("test") || lower.contains("compile") ->
            SemanticActivityLabel("build", "正在构建与测试", "Building & testing", true)
        lower.startsWith("mcp_") || lower.contains("connector") ->
            SemanticActivityLabel("mcp", "正在调用扩展工具", "Calling extension tool", true)
        lower == "thinking" || lower == "reasoning" ->
            SemanticActivityLabel("thinking", "正在思考", "Thinking", false)
        else ->
            SemanticActivityLabel("working", "正在处理", "Working", false)
    }
}

/**
 * Formats [elapsedMs] ONLY once `>= 60_000L` (1m, 1h 5m — never 1s..59s).
 */
internal fun formatLivingActivityElapsed(elapsedMs: Long): String? {
    if (elapsedMs < 60_000L) return null
    val totalMin = elapsedMs / 60_000L
    val hours = totalMin / 60L
    val mins = totalMin % 60L
    return when {
        hours > 0L && mins > 0L -> "${hours}h ${mins}m"
        hours > 0L -> "${hours}h"
        else -> "${totalMin}m"
    }
}

/**
 * Pure pacing state machine for the in-transcript living Bot activity row:
 * - 5000ms quiet-onset grace for generic working
 * - 2500ms quiet-onset grace for thinking
 * - 0ms onset for specific tools / typing / spawning / needs-you
 * - 800ms minimum dwell across ALL transitions (toolA -> toolB AND tool -> generic)
 * - 260ms fade exit
 * - Suppressed when tail user message failed OR when any transcript entry has isStreaming == true
 */
class BotActivityPacingStateMachine {
    companion object {
        const val GENERIC_WORKING_GRACE_MS = 0L
        const val THINKING_GRACE_MS = 0L
        const val TOOL_REVERT_DEBOUNCE_MS = 800L
        const val TOOL_MIN_DWELL_MS = 800L
        const val FADE_EXIT_MS = 260L
    }

    data class Input(
        val nowMs: Long,
        val isRunning: Boolean,
        val isComposing: Boolean,
        val hasStreamingEntry: Boolean,
        val tailUserFailed: Boolean,
        val hasPendingAction: Boolean,
        val hasTurnErrorTail: Boolean,
        val activeSubagentSpawning: Boolean,
        val activeToolName: String?,
        val activeProgressStep: String?,
        val activeProgressPhase: String?,
        val activeBackgroundWorkers: Int = 0
    )

    data class Output(
        val visible: Boolean,
        val expression: LivingBotExpression,
        val semanticLabel: SemanticActivityLabel?,
        val elapsedSec: Long,
        val elapsedMs: Long = elapsedSec * 1000L
    )

    private var runStartMs: Long = 0L
    private var lastSpecificToolAtMs: Long = 0L
    private var lastSpecificToolLabel: SemanticActivityLabel? = null
    private var genericStartMs: Long = 0L
    private var thinkingStartMs: Long = 0L
    private var wasActiveRun: Boolean = false
    private var celebratingUntilMs: Long = 0L

    fun step(input: Input): Output {
        val now = input.nowMs
        if (input.tailUserFailed) {
            reset()
            return Output(
                visible = false,
                expression = LivingBotExpression.WORKING,
                semanticLabel = null,
                elapsedSec = 0L,
                elapsedMs = 0L
            )
        }

        if (input.hasTurnErrorTail && !input.isRunning) {
            val elapsedMs = if (runStartMs > 0L) (now - runStartMs).coerceAtLeast(0L) else 0L
            wasActiveRun = false
            return Output(
                visible = true,
                expression = LivingBotExpression.TURN_FAILED,
                semanticLabel = SemanticActivityLabel("turn_failed", "本轮出错", "Turn failed", true),
                elapsedSec = elapsedMs / 1000L,
                elapsedMs = elapsedMs
            )
        }

        if (input.hasPendingAction && !input.isRunning) {
            val elapsedMs = if (runStartMs > 0L) (now - runStartMs).coerceAtLeast(0L) else 0L
            return Output(
                visible = true,
                expression = LivingBotExpression.NEEDS_YOU,
                semanticLabel = SemanticActivityLabel("needs_you", "等待你的确认", "Needs your input", true),
                elapsedSec = elapsedMs / 1000L,
                elapsedMs = elapsedMs
            )
        }

        val active = input.isRunning ||
            input.isComposing ||
            input.hasStreamingEntry ||
            input.activeSubagentSpawning ||
            input.activeBackgroundWorkers > 0 ||
            !input.activeToolName.isNullOrBlank()
        if (active) {
            if (!wasActiveRun) {
                runStartMs = now
                genericStartMs = 0L
                thinkingStartMs = 0L
                lastSpecificToolAtMs = 0L
                lastSpecificToolLabel = null
            }
            wasActiveRun = true
            celebratingUntilMs = 0L
            val elapsedMs = (now - runStartMs).coerceAtLeast(0L)
            val elapsed = elapsedMs / 1000L

            if (input.isComposing) {
                return Output(
                    visible = true,
                    expression = LivingBotExpression.TYPING,
                    semanticLabel = SemanticActivityLabel("typing", "正在输入", "Typing", true),
                    elapsedSec = elapsed,
                    elapsedMs = elapsedMs
                )
            }

            if (input.activeSubagentSpawning) {
                return Output(
                    visible = true,
                    expression = LivingBotExpression.SPAWNING,
                    semanticLabel = SemanticActivityLabel("spawning", "正在处理", "Working", true),
                    elapsedSec = elapsed,
                    elapsedMs = elapsedMs
                )
            }

            val toolResolved = resolveSemanticActivity(input.activeToolName, null)
            if (toolResolved != null && toolResolved.isSpecificTool) {
                val prev = lastSpecificToolLabel
                // Enforce 800ms minimum dwell across toolA -> toolB transitions
                if (prev != null && prev.key != toolResolved.key && (now - lastSpecificToolAtMs) < TOOL_MIN_DWELL_MS) {
                    return Output(
                        visible = true,
                        expression = LivingBotExpression.WORKING,
                        semanticLabel = prev,
                        elapsedSec = elapsed,
                        elapsedMs = elapsedMs
                    )
                }
                if (prev == null || prev.key != toolResolved.key) {
                    lastSpecificToolAtMs = now
                    lastSpecificToolLabel = toolResolved
                }
                genericStartMs = 0L
                return Output(
                    visible = true,
                    expression = LivingBotExpression.WORKING,
                    semanticLabel = toolResolved,
                    elapsedSec = elapsed,
                    elapsedMs = elapsedMs
                )
            }

            // 800ms minimum dwell when reverting from a specific tool back to generic
            if (lastSpecificToolLabel != null && (now - lastSpecificToolAtMs) < TOOL_MIN_DWELL_MS) {
                return Output(
                    visible = true,
                    expression = LivingBotExpression.WORKING,
                    semanticLabel = lastSpecificToolLabel,
                    elapsedSec = elapsed,
                    elapsedMs = elapsedMs
                )
            }
            lastSpecificToolLabel = null

            val stepResolved = resolveSemanticActivity(null, input.activeProgressStep)
            if (stepResolved != null && stepResolved.isSpecificTool) {
                lastSpecificToolAtMs = now
                lastSpecificToolLabel = stepResolved
                return Output(
                    visible = true,
                    expression = LivingBotExpression.WORKING,
                    semanticLabel = stepResolved,
                    elapsedSec = elapsed,
                    elapsedMs = elapsedMs
                )
            }

            val isThinkingPhase = input.activeProgressPhase.equals("thinking", true) ||
                input.activeProgressStep.equals("thinking", true) ||
                input.activeProgressStep.equals("reasoning", true)
            if (isThinkingPhase) {
                if (thinkingStartMs == 0L) thinkingStartMs = now
                val visible = (now - thinkingStartMs) >= THINKING_GRACE_MS
                return Output(
                    visible = visible,
                    expression = LivingBotExpression.THINKING,
                    semanticLabel = SemanticActivityLabel("thinking", "正在思考", "Thinking", false),
                    elapsedSec = elapsed,
                    elapsedMs = elapsedMs
                )
            }

            if (input.hasStreamingEntry) {
                return Output(
                    visible = true,
                    expression = LivingBotExpression.TYPING,
                    semanticLabel = SemanticActivityLabel("typing", "正在回复", "Replying", false),
                    elapsedSec = elapsed,
                    elapsedMs = elapsedMs
                )
            }

            if (!input.isRunning && !input.isComposing && input.activeBackgroundWorkers > 0) {
                return Output(
                    visible = true,
                    expression = LivingBotExpression.WORKING,
                    semanticLabel = SemanticActivityLabel("bg_working", "正在处理中", "Working", false),
                    elapsedSec = elapsed,
                    elapsedMs = elapsedMs
                )
            }

            if (genericStartMs == 0L) genericStartMs = now
            val visible = (now - genericStartMs) >= GENERIC_WORKING_GRACE_MS
            return Output(
                visible = visible,
                expression = LivingBotExpression.WORKING,
                semanticLabel = null,
                elapsedSec = elapsed,
                elapsedMs = elapsedMs
            )
        }

        reset()
        return Output(
            visible = false,
            expression = LivingBotExpression.WORKING,
            semanticLabel = null,
            elapsedSec = 0L,
            elapsedMs = 0L
        )
    }

    private fun reset() {
        runStartMs = 0L
        lastSpecificToolAtMs = 0L
        lastSpecificToolLabel = null
        genericStartMs = 0L
        thinkingStartMs = 0L
        wasActiveRun = false
        celebratingUntilMs = 0L
    }
}

