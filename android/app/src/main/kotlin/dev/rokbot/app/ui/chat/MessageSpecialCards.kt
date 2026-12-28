package dev.rokbot.app.ui.chat

import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.ExifInterface
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.util.LruCache
import android.view.ViewGroup
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.rounded.OpenInNew
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.compose.ui.zIndex
import androidx.core.content.FileProvider
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.cache.CacheDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import coil3.compose.AsyncImage
import coil3.network.NetworkHeaders
import coil3.network.httpHeaders
import coil3.request.ImageRequest
import dev.rokbot.app.NativeActivityLauncher
import dev.rokbot.app.data.local.MediaDiskCache
import dev.rokbot.app.data.model.AgentSummary
import dev.rokbot.app.data.model.AttachmentRef
import dev.rokbot.app.data.remote.AttachmentChunkDataSource
import dev.rokbot.app.data.remote.HostApiService
import dev.rokbot.app.data.remote.StreamRequestSpec
import dev.rokbot.app.data.repo.ChatRepository
import dev.rokbot.app.data.repo.NormalizedChatItem
import dev.rokbot.app.data.repo.TranscriptNormalizer
import dev.rokbot.app.ui.components.AgentAvatar
import dev.rokbot.app.ui.components.AuthorTintScope
import dev.rokbot.app.ui.components.BotHues
import dev.rokbot.app.ui.components.LocalAuthorTint
import dev.rokbot.app.ui.components.LocalBotTint
import dev.rokbot.app.ui.components.RokBotHaptics
import dev.rokbot.app.ui.components.holdBackSwipeWhileDragging
import dev.rokbot.app.ui.components.ShimmerBox
import dev.rokbot.app.ui.components.SquircleShape
import dev.rokbot.app.ui.components.SquircleSheetShape
import dev.rokbot.app.ui.components.rememberRokBotHaptics
import dev.rokbot.app.ui.components.rokBotSoftShadow
import dev.rokbot.app.ui.components.RokBotLivingAvatar
import dev.rokbot.app.ui.theme.LocalIsChinese
import dev.rokbot.app.ui.theme.RokBotPalette
import dev.rokbot.app.ui.theme.RokBotSandTokens
import dev.rokbot.app.ui.theme.SandChatType
import dev.rokbot.app.ui.theme.tr
import dev.rokbot.design.tokens.BotAvatarStyle
import dev.rokbot.design.tokens.RokBotRadius
import dev.rokbot.design.tokens.RokBotSize
import dev.rokbot.nativeapp.HostApiClient
import dev.rokbot.nativeapp.ImageViewerMath
import dev.rokbot.nativeapp.ZoomImageView
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.io.BufferedOutputStream
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileOutputStream
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt

internal fun formatThoughtDuration(durationMs: Long?): String? {
    val ms = durationMs ?: return null
    if (ms <= 0L) return null
    val totalSec = (ms / 1000L).coerceAtLeast(1L)
    val mins = totalSec / 60L
    val secs = totalSec % 60L
    return if (mins > 0L) "${mins}m ${secs}s" else "${secs}s"
}

@Composable
fun ReasoningCardView(item: NormalizedChatItem.ReasoningCard) {
    val colors = RokBotPalette
    val context = LocalContext.current
    val isZh = LocalIsChinese.current
    val haptics = rememberRokBotHaptics()
    var expanded by remember(item.entryId) { mutableStateOf(false) }
    val interactionSource = remember { MutableInteractionSource() }
    val pressed by interactionSource.collectIsPressedAsState()
    val chevronRot by animateFloatAsState(
        targetValue = if (expanded) 180f else 0f,
        animationSpec = tween(durationMillis = 200),
        label = "reasoning_chevron"
    )
    val durationText = formatThoughtDuration(item.durationMs)
    val label = when {
        item.isStreaming -> tr("思考中…", "Thinking…")
        durationText != null -> tr("已思考 $durationText", "Thought for $durationText")
        else -> tr("思考过程", "Thought process")
    }
    val streamingSnippet = remember(item.text, item.isStreaming, expanded) {
        if (!item.isStreaming || expanded || item.text.isBlank()) null
        else item.text.trim().lineSequence().filter { it.isNotBlank() }.lastOrNull()?.take(80)
    }

    Column(
        modifier = Modifier.animateContentSize(animationSpec = tween(220))
    ) {
        Surface(
            onClick = {
                haptics.tick()
                expanded = !expanded
            },
            interactionSource = interactionSource,
            shape = RoundedCornerShape(RokBotRadius.pill),
            color = colors.toolBubble,
            modifier = Modifier.alpha(if (pressed) 0.70f else 1f)
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Icon(
                    imageVector = Icons.Rounded.Psychology,
                    contentDescription = null,
                    tint = colors.textSecondary,
                    modifier = Modifier.size(16.dp)
                )
                Spacer(Modifier.width(6.dp))
                Text(label, color = colors.textSecondary, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                if (!streamingSnippet.isNullOrBlank()) {
                    Spacer(Modifier.width(6.dp))
                    Text(
                        text = streamingSnippet,
                        color = colors.textMuted,
                        fontSize = 12.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.widthIn(max = 160.dp)
                    )
                }
                Spacer(Modifier.width(4.dp))
                Icon(
                    imageVector = Icons.Rounded.ExpandMore,
                    contentDescription = null,
                    tint = colors.textMuted,
                    modifier = Modifier
                        .size(16.dp)
                        .graphicsLayer { rotationZ = chevronRot }
                )
            }
        }
        AnimatedVisibility(visible = expanded && item.text.isNotBlank()) {
            Surface(
                shape = RoundedCornerShape(14.dp),
                color = colors.toolBubble,
                modifier = Modifier
                    .padding(top = 6.dp)
                    .fillMaxWidth(0.94f)
            ) {
                Column(modifier = Modifier.padding(12.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.End
                    ) {
                        Row(
                            modifier = Modifier
                                .clip(RoundedCornerShape(RokBotRadius.pill))
                                .clickable {
                                    haptics.tick()
                                    copyToClipboard(context, item.text)
                                    Toast.makeText(context, if (isZh) "已复制" else "Copied", Toast.LENGTH_SHORT).show()
                                }
                                .padding(horizontal = 8.dp, vertical = 3.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(Icons.Rounded.ContentCopy, contentDescription = tr("复制", "Copy"), tint = colors.textMuted, modifier = Modifier.size(13.dp))
                            Spacer(Modifier.width(4.dp))
                            Text(tr("复制", "Copy"), color = colors.textMuted, fontSize = 11.5.sp)
                        }
                    }
                    RokBotMarkdown(
                        content = item.text,
                        textColor = colors.textSecondary,
                        isStreaming = item.isStreaming
                    )
                }
            }
        }
    }
}

internal fun toolIconForName(name: String): ImageVector {
    val n = name.lowercase()
    return when {
        n.contains("bash") || n.contains("exec") || n.contains("shell") || n.contains("terminal") -> Icons.Rounded.Terminal
        n.contains("search") || n.contains("web") || n.contains("fetch") || n.contains("browse") -> Icons.Rounded.Public
        n.contains("read") || n.contains("write") || n.contains("edit") || n.contains("file") -> Icons.Rounded.Description
        n.contains("computer") || n.contains("click") || n.contains("screen") || n.contains("gui") -> Icons.Rounded.Computer
        n.contains("memory") || n.contains("recall") -> Icons.Rounded.Psychology
        else -> Icons.Rounded.Build
    }
}

internal fun localizedToolStatus(status: String, isError: Boolean, isZh: Boolean): String {
    if (isError) return if (isZh) "失败" else "Failed"
    return when (status.lowercase()) {
        "running", "in_progress", "starting" -> if (isZh) "运行中" else "Running"
        "pending", "queued" -> if (isZh) "排队中" else "Queued"
        "done", "completed", "success", "ok" -> if (isZh) "完成" else "Done"
        "error", "failed" -> if (isZh) "失败" else "Failed"
        else -> status
    }
}

internal fun extractToolScreenshotPath(tc: NormalizedChatItem.ToolCallItem): String? {
    val combined = "${tc.inputJson}\n${tc.outputJson.orEmpty()}"
    val match = Regex("""(/[^"\s]+\.(?:png|jpg|jpeg|webp))""", RegexOption.IGNORE_CASE).find(combined)
    return match?.groupValues?.getOrNull(1)
}

@Composable
fun ToolGroupView(
    item: NormalizedChatItem.ToolGroup,
    onOpenComputer: ((String?) -> Unit)? = null,
    agentId: String = "",
    gatewayUrl: String? = null,
    repository: ChatRepository? = null,
    onOpenImage: (String) -> Unit = {},
    onOpenImageGallery: ((List<MediaLightboxItem>, Int) -> Unit)? = null
) {
    val cuaScreenshots = remember(item.items) {
        TranscriptNormalizer.extractCuaScreenshots(item)
    }
    if (cuaScreenshots.isEmpty() || repository == null) {
        return
    }
    AttachmentListSection(
        attachments = cuaScreenshots,
        agentId = agentId,
        gatewayUrl = gatewayUrl,
        repository = repository,
        onOpenImage = onOpenImage,
        onOpenImageGallery = onOpenImageGallery,
        entryId = item.entryId
    )
}

@Composable
fun FormCardView(
    item: NormalizedChatItem.FormCard,
    onRespondWidget: (String) -> Unit,
    onSubmitForm: (JsonObject) -> Unit,
    onDismiss: () -> Unit,
    onRespondWidgetAsync: (suspend (String) -> Result<Unit>)? = null,
    onSubmitFormAsync: (suspend (JsonObject) -> Result<Unit>)? = null,
    onDismissAsync: (suspend () -> Result<Unit>)? = null
) {
    InteractiveFormCard(
        item = item,
        onRespondWidget = onRespondWidget,
        onSubmitForm = onSubmitForm,
        onDismiss = onDismiss,
        onRespondWidgetAsync = onRespondWidgetAsync,
        onSubmitFormAsync = onSubmitFormAsync,
        onDismissAsync = onDismissAsync
    )
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun HandoffBannerView(
    item: NormalizedChatItem.HandoffBanner,
    onTakeOver: (String?) -> Unit,
    agentId: String = "",
    repository: ChatRepository? = null
) {
    val colors = RokBotPalette
    val haptics = rememberRokBotHaptics()
    var liveVncUrl by remember(agentId, item.entryId, item.resolved) { mutableStateOf<String?>(null) }
    var snapshotDataUrl by remember(agentId, item.entryId, item.resolved) { mutableStateOf<String?>(null) }
    var boxState by remember(agentId, item.entryId, item.resolved) { mutableStateOf("") }

    LaunchedEffect(agentId, item.resolved, repository) {
        if (!item.resolved && repository != null && agentId.isNotBlank()) {
            while (true) {
                runCatching { repository.api.getForeverBoxStatus(agentId) }.onSuccess { status ->
                    boxState = status.state
                    liveVncUrl = status.vncUrl?.takeIf { it.isNotBlank() }
                        ?: status.windows.firstOrNull { it.vncUrl.isNotBlank() }?.vncUrl
                    val handoffObj = status.handoff
                    val snap = (handoffObj?.get("snapshot") as? JsonPrimitive)?.content
                        ?: (handoffObj?.get("holdFrameDataUrl") as? JsonPrimitive)?.content
                        ?: (handoffObj?.get("screenshot") as? JsonPrimitive)?.content
                        ?: (handoffObj?.get("imageUrl") as? JsonPrimitive)?.content
                    if (!snap.isNullOrBlank()) {
                        snapshotDataUrl = snap
                    }
                }
                delay(6000L)
            }
        }
    }

    var decodedSnapshotBitmap by remember(snapshotDataUrl) { mutableStateOf<ImageBitmap?>(null) }
    LaunchedEffect(snapshotDataUrl) {
        val raw = snapshotDataUrl
        if (raw == null || !raw.startsWith("data:image/")) {
            decodedSnapshotBitmap = null
            return@LaunchedEffect
        }
        val commaIdx = raw.indexOf(',')
        if (commaIdx <= 0) {
            decodedSnapshotBitmap = null
            return@LaunchedEffect
        }
        decodedSnapshotBitmap = withContext(Dispatchers.IO) {
            runCatching {
                val bytes = Base64.decode(raw.substring(commaIdx + 1), Base64.DEFAULT)
                decodeSampledBitmapBytes(bytes, 720)?.asImageBitmap()
            }.getOrNull()
        }
    }

    Surface(
        shape = SquircleShape(RokBotRadius.card),
        color = colors.bgCard,
        border = BorderStroke(
            RokBotSize.border,
            if (item.resolved) colors.border else colors.warning.copy(alpha = 0.6f)
        ),
        modifier = Modifier
            .fillMaxWidth()
            .animateContentSize(tween(260, easing = FastOutSlowInEasing))
    ) {
        Column(modifier = Modifier.fillMaxWidth()) {
            if (!item.resolved) {
                val targetReqId = item.handoffRequestId ?: item.entryId
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(142.dp)
                        .background(colors.bgSurface2)
                        .clickable {
                            haptics.lightClick()
                            onTakeOver(targetReqId)
                        }
                ) {
                    val snapBmp = decodedSnapshotBitmap
                    when {
                        snapBmp != null -> {
                            Image(
                                bitmap = snapBmp,
                                contentDescription = null,
                                contentScale = ContentScale.Crop,
                                modifier = Modifier.fillMaxSize()
                            )
                        }
                        !snapshotDataUrl.isNullOrBlank() -> {
                            AsyncImage(
                                model = snapshotDataUrl,
                                contentDescription = null,
                                contentScale = ContentScale.Crop,
                                modifier = Modifier.fillMaxSize()
                            )
                        }
                        !liveVncUrl.isNullOrBlank() -> {
                            val resolvedPreviewUrl = remember(liveVncUrl, repository) {
                                val raw = liveVncUrl!!.trim()
                                val baseGw = runCatching { repository?.api?.currentGatewayUrl() }.getOrNull()?.trimEnd('/').orEmpty()
                                val abs = when {
                                    raw.startsWith("http://", ignoreCase = true) || raw.startsWith("https://", ignoreCase = true) -> raw
                                    raw.startsWith("/") && baseGw.isNotBlank() -> "$baseGw$raw"
                                    baseGw.isNotBlank() -> "$baseGw/$raw"
                                    else -> raw
                                }
                                dev.rokbot.nativeapp.ComputerViewerActivity.enforceVncQueryParams(
                                    abs,
                                    false,
                                    "scale"
                                )
                            }
                            val viewOnlyUrl = resolvedPreviewUrl
                            val handoffWebReady = rememberScrollSettledWebViewReady(viewOnlyUrl, settleMs = 140L)
                            if (handoffWebReady) {
                                AndroidView(
                                    factory = { ctx ->
                                        WebView(ctx).apply {
                                            settings.javaScriptEnabled = true
                                            settings.useWideViewPort = true
                                            settings.loadWithOverviewMode = true
                                            settings.domStorageEnabled = true
                                            settings.allowFileAccess = false
                                            settings.allowContentAccess = false
                                            settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                                            isClickable = false
                                            isFocusable = false
                                            webViewClient = object : WebViewClient() {
                                                override fun onPageStarted(view: WebView?, url: String?, favicon: android.graphics.Bitmap?) {
                                                    super.onPageStarted(view, url, favicon)
                                                    view?.evaluateJavascript("try{delete window.VideoDecoder;}catch(_e){}", null)
                                                }
                                                override fun onPageFinished(view: WebView?, url: String?) {
                                                    super.onPageFinished(view, url)
                                                    view?.evaluateJavascript(
                                                        "(function(){if(document.getElementById('rok-preview-css'))return;var s=document.createElement('style');s.id='rok-preview-css';s.textContent='#noVNC_control_bar_anchor,#noVNC_hint_anchor,#noVNC_control_bar_hint,#noVNC_status,#noVNC_transition,#noVNC_connect_dlg{display:none!important;}html,body{background:#000!important;margin:0!important;overflow:hidden!important;}';document.head&&document.head.appendChild(s);})();",
                                                        null
                                                    )
                                                }
                                            }
                                            loadUrl(viewOnlyUrl)
                                        }
                                    },
                                    update = { wv ->
                                        if (wv.url != viewOnlyUrl) {
                                            wv.loadUrl(viewOnlyUrl)
                                        }
                                    },
                                    onRelease = { wv ->
                                        wv.stopLoading()
                                        wv.destroy()
                                    },
                                    modifier = Modifier.fillMaxSize()
                                )
                            } else {
                                ShimmerBox(modifier = Modifier.fillMaxSize())
                            }
                            // Intercept touch over WebView so tapping anywhere takes over
                            Box(
                                modifier = Modifier
                                    .fillMaxSize()
                                    .clickable {
                                        haptics.lightClick()
                                        onTakeOver(targetReqId)
                                    }
                            )
                        }
                        else -> {
                            ShimmerBox(modifier = Modifier.fillMaxSize())
                            Column(
                                modifier = Modifier.align(Alignment.Center),
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                Icon(
                                    imageVector = Icons.Rounded.Computer,
                                    contentDescription = null,
                                    tint = colors.textMuted,
                                    modifier = Modifier.size(28.dp)
                                )
                                Text(
                                    text = tr("实时桌面画面", "Live desktop preview"),
                                    color = colors.textMuted,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Medium
                                )
                            }
                        }
                    }

                    // Bottom gradient scrim + subtle tap hint
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(44.dp)
                            .align(Alignment.BottomCenter)
                            .background(
                                Brush.verticalGradient(
                                    listOf(Color.Transparent, Color.Black.copy(alpha = 0.45f))
                                )
                            )
                    )
                    Surface(
                        shape = RoundedCornerShape(RokBotRadius.pill),
                        color = Color.Black.copy(alpha = 0.56f),
                        modifier = Modifier
                            .align(Alignment.TopStart)
                            .padding(10.dp)
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(5.dp)
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(7.dp)
                                    .clip(CircleShape)
                                    .background(
                                        if (boxState.equals("running", ignoreCase = true) || !liveVncUrl.isNullOrBlank()) {
                                            colors.success
                                        } else {
                                            colors.warning
                                        }
                                    )
                            )
                            Text(
                                text = tr("等待人工接管", "LIVE HANDOFF"),
                                color = Color.White,
                                fontSize = 11.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                    }
                    Row(
                        modifier = Modifier
                            .align(Alignment.BottomEnd)
                            .padding(horizontal = 10.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        Text(
                            text = tr("点击接管桌面", "Tap to take over"),
                            color = Color.White.copy(alpha = 0.92f),
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Medium
                        )
                        Icon(
                            imageVector = Icons.Rounded.OpenInFull,
                            contentDescription = null,
                            tint = Color.White.copy(alpha = 0.92f),
                            modifier = Modifier.size(13.dp)
                        )
                    }
                }
            }

            Row(
                modifier = Modifier.padding(14.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Icon(
                    imageVector = if (item.resolved) Icons.Rounded.CheckCircle else Icons.Rounded.Computer,
                    contentDescription = null,
                    tint = if (item.resolved) colors.success else colors.warning,
                    modifier = Modifier.size(22.dp)
                )
                Spacer(Modifier.width(12.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = if (item.resolved) tr("已完成人工接管", "Computer handoff completed") else tr("接管电脑", "Take over computer"),
                        color = colors.textPrimary,
                        fontWeight = FontWeight.SemiBold
                    )
                    if (item.reason.isNotBlank()) {
                        Text(item.reason, color = colors.textSecondary, fontSize = 13.sp)
                    }
                }
                if (item.resolved) {
                    Surface(
                        shape = RoundedCornerShape(RokBotRadius.pill),
                        color = colors.success.copy(alpha = 0.14f)
                    ) {
                        Text(
                            text = tr("已接管", "Resolved"),
                            color = colors.success,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp)
                        )
                    }
                } else {
                    Button(
                        onClick = {
                            haptics.lightClick()
                            onTakeOver(item.handoffRequestId ?: item.entryId)
                        },
                        shape = RoundedCornerShape(RokBotRadius.pill),
                        colors = ButtonDefaults.buttonColors(containerColor = colors.accent, contentColor = colors.accentText)
                    ) {
                        Text(tr("打开", "Open"))
                    }
                }
            }
        }
    }
}

@Composable
fun RichCardBubbleView(
    item: NormalizedChatItem.RichCard,
    modifier: Modifier = Modifier
) {
    dev.rokbot.app.ui.chat.cards.RichCardView(item = item, modifier = modifier)
}

@Composable
fun RoutineSuggestionCardView(
    item: NormalizedChatItem.RoutineSuggestionCard,
    agentId: String,
    repository: ChatRepository
) {
    val colors = RokBotPalette
    val isZh = LocalIsChinese.current
    val haptics = rememberRokBotHaptics()
    val scope = rememberCoroutineScope()
    var localState by remember(item.entryId, item.accepted, item.dismissed) {
        mutableStateOf(
            when {
                item.accepted -> "added"
                item.dismissed -> "dismissed"
                else -> "pending"
            }
        )
    }
    var submitting by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }

    Surface(
        shape = SquircleShape(RokBotRadius.card),
        color = colors.bgCard,
        border = BorderStroke(RokBotSize.border, colors.border),
        modifier = Modifier
            .fillMaxWidth()
            .animateContentSize(tween(260, easing = FastOutSlowInEasing))
    ) {
        AnimatedContent(
            targetState = localState,
            transitionSpec = {
                fadeIn(tween(260, easing = FastOutSlowInEasing)) togetherWith
                    fadeOut(tween(260, easing = FastOutSlowInEasing))
            },
            label = "routineSuggestionState"
        ) { state ->
            if (state != "pending") {
                val added = state == "added"
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 14.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Icon(
                        imageVector = if (added) Icons.Rounded.CheckCircle else Icons.Rounded.Close,
                        contentDescription = null,
                        tint = if (added) colors.success else colors.textMuted,
                        modifier = Modifier.size(18.dp)
                    )
                    Text(
                        text = if (added) {
                            tr("已添加到定时任务：${item.title}", "Added routine: ${item.title}")
                        } else {
                            tr("已忽略建议：${item.title}", "Dismissed: ${item.title}")
                        },
                        color = if (added) colors.textPrimary else colors.textMuted,
                        fontSize = 13.5.sp,
                        fontWeight = FontWeight.Medium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f)
                    )
                }
            } else {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Surface(
                            shape = RoundedCornerShape(10.dp),
                            color = colors.blueAccent.copy(alpha = 0.14f)
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.Schedule,
                                contentDescription = null,
                                tint = colors.blueAccent,
                                modifier = Modifier
                                    .padding(8.dp)
                                    .size(18.dp)
                            )
                        }
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = item.title.ifBlank { tr("建议定时任务", "Suggested Routine") },
                                color = colors.textPrimary,
                                fontSize = 15.sp,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            if (item.cron.isNotBlank()) {
                                Text(
                                    text = item.cron,
                                    color = colors.textMuted,
                                    fontSize = 12.sp,
                                    fontFamily = FontFamily.Monospace
                                )
                            }
                        }
                    }

                    if (!item.description.isNullOrBlank()) {
                        Text(
                            text = item.description.orEmpty(),
                            color = colors.textSecondary,
                            fontSize = 13.5.sp,
                            lineHeight = 19.sp
                        )
                    }

                    if (!errorMsg.isNullOrBlank()) {
                        Text(
                            text = errorMsg!!,
                            color = colors.danger,
                            fontSize = 12.sp
                        )
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Button(
                            onClick = {
                                if (submitting) return@Button
                                haptics.confirm()
                                errorMsg = null
                                submitting = true
                                scope.launch {
                                    runCatching {
                                        repository.api.createAgentAutomation(
                                            agentId = agentId,
                                            name = item.title.ifBlank { if (isZh) "定时任务" else "Routine" },
                                            cron = item.cron,
                                            prompt = item.prompt.ifBlank { item.description.orEmpty() }
                                        )
                                    }.onSuccess {
                                        submitting = false
                                        localState = "added"
                                    }.onFailure { err ->
                                        submitting = false
                                        errorMsg = err.message ?: if (isZh) "添加失败" else "Failed to add routine"
                                    }
                                }
                            },
                            enabled = !submitting,
                            shape = RoundedCornerShape(RokBotRadius.pill),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = colors.accent,
                                contentColor = colors.accentText
                            ),
                            modifier = Modifier.weight(1f)
                        ) {
                            if (submitting) {
                                CircularProgressIndicator(
                                    modifier = Modifier.size(15.dp),
                                    strokeWidth = 2.dp,
                                    color = colors.accentText
                                )
                            } else {
                                Text(tr("添加", "Add"), fontWeight = FontWeight.SemiBold)
                            }
                        }

                        OutlinedButton(
                            onClick = {
                                if (submitting) return@OutlinedButton
                                haptics.tick()
                                localState = "dismissed"
                            },
                            enabled = !submitting,
                            shape = RoundedCornerShape(RokBotRadius.pill),
                            border = BorderStroke(RokBotSize.border, colors.border),
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = colors.textSecondary),
                            modifier = Modifier.weight(1f)
                        ) {
                            Text(tr("忽略", "Dismiss"), fontWeight = FontWeight.Medium)
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun SubagentRowView(
    item: NormalizedChatItem.SubagentRow,
    allAgents: List<AgentSummary> = emptyList(),
    gatewayUrl: String? = null
) {
    AgentCommChip(item = item, allAgents = allAgents, gatewayUrl = gatewayUrl)
}

@Composable
fun AgentCommChip(
    item: NormalizedChatItem.SubagentRow,
    allAgents: List<AgentSummary> = emptyList(),
    gatewayUrl: String? = null
) {
    val colors = RokBotPalette
    val isZh = LocalIsChinese.current
    val haptics = rememberRokBotHaptics()
    var showExchangeSheet by remember { mutableStateOf(false) }
    val interactionSource = remember { MutableInteractionSource() }
    val pressed by interactionSource.collectIsPressedAsState()
    val statusLower = item.status.lowercase()
    val isRunning = statusLower in setOf("running", "starting", "spawning", "queued", "pending", "in_progress")
    val isError = statusLower in setOf("error", "failed")
    val peerBot = remember(allAgents, item.toAgentId, item.fromAgentId, item.subagentId, item.name) {
        allAgents.find { it.id == item.toAgentId || it.id == item.subagentId || it.id == item.fromAgentId || it.name == item.name }
    }

    Surface(
        onClick = {
            haptics.tick()
            showExchangeSheet = true
        },
        interactionSource = interactionSource,
        shape = RoundedCornerShape(14.dp),
        color = colors.toolBubble,
        modifier = Modifier.alpha(if (pressed) 0.60f else 1f)
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 11.dp, vertical = 7.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            if (peerBot != null) {
                AgentAvatar(
                    agent = peerBot,
                    allAgents = allAgents,
                    gatewayUrl = gatewayUrl,
                    size = 20.dp
                )
            } else {
                Icon(Icons.Rounded.SmartToy, contentDescription = null, tint = colors.textSecondary, modifier = Modifier.size(16.dp))
            }
            Spacer(Modifier.width(8.dp))
            Text(
                text = item.name,
                color = colors.textPrimary,
                fontSize = 13.sp,
                fontWeight = FontWeight.Medium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f, fill = false)
            )
            Spacer(Modifier.width(8.dp))
            when {
                isRunning -> CircularProgressIndicator(modifier = Modifier.size(13.dp), strokeWidth = 2.dp, color = colors.blueAccent)
                isError -> Icon(Icons.Rounded.ErrorOutline, contentDescription = null, tint = colors.danger, modifier = Modifier.size(15.dp))
                else -> Icon(Icons.Rounded.CheckCircleOutline, contentDescription = null, tint = colors.success, modifier = Modifier.size(15.dp))
            }
            Spacer(Modifier.width(4.dp))
            Icon(
                imageVector = Icons.AutoMirrored.Rounded.KeyboardArrowRight,
                contentDescription = null,
                tint = colors.textMuted,
                modifier = Modifier.size(15.dp)
            )
        }
    }

    if (showExchangeSheet) {
        ModalBottomSheet(
            onDismissRequest = { showExchangeSheet = false },
            containerColor = colors.bgHeader,
            shape = SquircleSheetShape()
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .navigationBarsPadding()
                    .padding(horizontal = 18.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (peerBot != null) {
                        AgentAvatar(agent = peerBot, allAgents = allAgents, gatewayUrl = gatewayUrl, size = 34.dp)
                        Spacer(Modifier.width(10.dp))
                    }
                    Column(modifier = Modifier.weight(1f)) {
                        Text(item.name, color = colors.textPrimary, fontSize = 16.sp, fontWeight = FontWeight.Bold)
                        Text(localizedToolStatus(item.status, isError, isZh), color = if (isError) colors.danger else colors.textMuted, fontSize = 12.5.sp)
                    }
                }
                if (!item.promptText.isNullOrBlank()) {
                    Surface(shape = RoundedCornerShape(12.dp), color = colors.bgCard, border = BorderStroke(RokBotSize.border, colors.border)) {
                        Column(modifier = Modifier.fillMaxWidth().padding(12.dp)) {
                            Text(tr("委派任务", "Delegated Prompt"), color = colors.textMuted, fontSize = 11.5.sp, fontWeight = FontWeight.Medium)
                            Spacer(Modifier.height(4.dp))
                            SelectionContainer {
                                Text(item.promptText, color = colors.textPrimary, fontSize = 13.5.sp, lineHeight = 19.sp)
                            }
                        }
                    }
                }
                if (!item.summary.isNullOrBlank()) {
                    Surface(shape = RoundedCornerShape(12.dp), color = colors.bgCard, border = BorderStroke(RokBotSize.border, colors.border)) {
                        Column(modifier = Modifier.fillMaxWidth().padding(12.dp)) {
                            Text(tr("执行结果", "Exchange Summary"), color = colors.textMuted, fontSize = 11.5.sp, fontWeight = FontWeight.Medium)
                            Spacer(Modifier.height(4.dp))
                            SelectionContainer {
                                RokBotMarkdown(content = item.summary, textColor = colors.textPrimary)
                            }
                        }
                    }
                }
                Spacer(Modifier.height(12.dp))
            }
        }
    }
}

@Composable
fun CompactionDividerView() {
    val colors = RokBotPalette
    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        HorizontalDivider(modifier = Modifier.weight(1f), thickness = RokBotSize.divider, color = colors.border)
        Text(
            text = tr("上下文已压缩", "Context compacted"),
            color = colors.textMuted,
            fontSize = 12.sp,
            modifier = Modifier.padding(horizontal = 10.dp)
        )
        HorizontalDivider(modifier = Modifier.weight(1f), thickness = RokBotSize.divider, color = colors.border)
    }
}

@Composable
fun TurnErrorChipView(
    item: NormalizedChatItem.TurnErrorChip,
    onRetry: () -> Unit
) {
    val colors = RokBotPalette
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = colors.danger.copy(alpha = 0.12f),
        border = BorderStroke(RokBotSize.border, colors.danger.copy(alpha = 0.4f))
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(Icons.Rounded.ErrorOutline, contentDescription = null, tint = colors.danger, modifier = Modifier.size(16.dp))
            Spacer(Modifier.width(8.dp))
            Text(item.errorText, color = colors.danger, fontSize = 13.sp, modifier = Modifier.weight(1f))
            TextButton(onClick = onRetry) {
                Text(tr("重试", "Retry"), color = colors.danger)
            }
        }
    }
}

internal fun prepareViewerImageSource(context: Context, imageSource: String): ZoomImageView.Source? {
    if (imageSource.isBlank()) return null
    if (imageSource.startsWith("http://", ignoreCase = true) || imageSource.startsWith("https://", ignoreCase = true)) {
        return null
    }

    val key = ImageViewerMath.sourceKey(imageSource)
    var reusedExisting = false
    val targetFile: File = runCatching {
        if (imageSource.startsWith("/") || imageSource.startsWith("file://", ignoreCase = true)) {
            val localPath = if (imageSource.startsWith("file://", ignoreCase = true)) {
                Uri.parse(imageSource).path
            } else {
                imageSource
            }
            val file = localPath?.let(::File) ?: return null
            if (!file.exists() || !file.canRead() || file.length() <= 0L) return null
            reusedExisting = true
            return@runCatching file
        }

        val outFile = File(context.cacheDir, "viewer_$key.img")
        if (outFile.exists() && outFile.length() > 0L) {
            reusedExisting = true
            return@runCatching outFile
        }

        val tmp = File.createTempFile("viewer_${key}_", ".tmp", context.cacheDir)
        try {
            if (imageSource.startsWith("data:", ignoreCase = true)) {
                val comma = imageSource.indexOf(',')
                val header = if (comma > 5) imageSource.substring(5, comma).lowercase() else ""
                if (header.isNotEmpty() && !header.startsWith("image/")) {
                    return null
                }
                val payloadStart = ImageViewerMath.base64PayloadStart(imageSource)
                if (payloadStart >= 0) {
                    BufferedOutputStream(FileOutputStream(tmp)).use { out ->
                        ImageViewerMath.decodeBase64(imageSource, payloadStart, out)
                    }
                } else {
                    val idx = imageSource.indexOf("base64,", ignoreCase = true)
                    if (idx < 0) return null
                    val bytes = Base64.decode(imageSource.substring(idx + 7), Base64.DEFAULT)
                    FileOutputStream(tmp).use { it.write(bytes) }
                }
            } else if (imageSource.startsWith("content://", ignoreCase = true)) {
                val uri = Uri.parse(imageSource)
                val mime = runCatching { context.contentResolver.getType(uri) }.getOrNull()
                if (mime != null && !mime.startsWith("image/", ignoreCase = true)) {
                    return null
                }
                val copied = context.contentResolver.openInputStream(uri)?.use { inp ->
                    FileOutputStream(tmp).use { out -> inp.copyTo(out) > 0L }
                } ?: false
                if (!copied) return null
            } else {
                return null
            }

            if (tmp.length() <= 0L) return null
            if (!tmp.renameTo(outFile)) {
                tmp.copyTo(outFile, overwrite = true)
                tmp.delete()
            }
            outFile
        } finally {
            if (tmp.exists()) {
                tmp.delete()
            }
        }
    }.getOrNull() ?: return null

    return runCatching {
        val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(targetFile.absolutePath, opts)
        if (opts.outWidth <= 0 || opts.outHeight <= 0) {
            if (!reusedExisting) {
                targetFile.delete()
            }
            return null
        }
        val exif = runCatching { ExifInterface(targetFile.absolutePath) }.getOrNull()
        val rot = ImageViewerMath.rotationOf(
            exif?.getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
                ?: ExifInterface.ORIENTATION_NORMAL
        )
        ZoomImageView.Source(key, targetFile.absolutePath, opts.outWidth, opts.outHeight, rot)
    }.getOrNull()
}

@Composable
fun FullscreenZoomImageDialog(
    imageSource: String,
    onDismiss: () -> Unit
) {
    MediaLightboxDialog(
        images = listOf(MediaLightboxItem(source = imageSource)),
        initialIndex = 0,
        onDismiss = onDismiss
    )
}

fun isImageAttachment(ref: AttachmentRef): Boolean {
    if (ref.kind.equals("image", ignoreCase = true)) return true
    val mime = ref.resolvedMime?.lowercase().orEmpty()
    if (mime.startsWith("image/")) return true
    if (ref.dataUrl?.startsWith("data:image/", ignoreCase = true) == true) return true
    val cleanName = ref.resolvedName.substringBefore('?').substringBefore('#').lowercase()
    return cleanName.endsWith(".png") || cleanName.endsWith(".jpg") || cleanName.endsWith(".jpeg") ||
        cleanName.endsWith(".jfif") || cleanName.endsWith(".webp") || cleanName.endsWith(".gif") ||
        cleanName.endsWith(".heic") || cleanName.endsWith(".heif") || cleanName.endsWith(".avif") ||
        cleanName.endsWith(".bmp")
}

internal fun isAudioAttachment(ref: AttachmentRef): Boolean {
    if (ref.kind == "audio") return true
    val mime = ref.resolvedMime?.lowercase().orEmpty()
    if (mime.startsWith("audio/")) return true
    val name = ref.resolvedName.lowercase()
    return name.endsWith(".mp3") || name.endsWith(".wav") || name.endsWith(".m4a") ||
        name.endsWith(".ogg") || name.endsWith(".aac") || name.endsWith(".flac") || name.endsWith(".opus")
}

internal fun isVideoAttachment(ref: AttachmentRef): Boolean {
    if (ref.kind == "video") return true
    val mime = ref.resolvedMime?.lowercase().orEmpty()
    if (mime.startsWith("video/")) return true
    val name = ref.resolvedName.lowercase()
    return name.endsWith(".mp4") || name.endsWith(".mov") || name.endsWith(".webm") ||
        name.endsWith(".mkv") || name.endsWith(".avi") || name.endsWith(".m4v")
}

internal fun isVideoOrAudio(ref: AttachmentRef): Boolean = isAudioAttachment(ref) || isVideoAttachment(ref)

fun copyToClipboard(context: Context, text: String) {
    val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
    cm.setPrimaryClip(ClipData.newPlainText("RokBot", text))
}

/** Copies image bytes to system clipboard using FileProvider URI (`${packageName}.fileprovider`). */
suspend fun copyImageBytesToClipboard(context: Context, bytes: ByteArray, fileName: String): Boolean =
    withContext(Dispatchers.IO) {
        runCatching {
            val dir = File(context.cacheDir, "shared_images").apply { mkdirs() }
            val safeName = fileName.replace(Regex("[^A-Za-z0-9._-]"), "_").ifBlank { "image.png" }
            val file = File(dir, safeName)
            FileOutputStream(file).use { it.write(bytes) }
            val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
            val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return@runCatching false
            cm.setPrimaryClip(ClipData.newUri(context.contentResolver, "RokBot Image", uri))
            true
        }.getOrDefault(false)
    }

/** Saves image/video/file bytes to Android MediaStore (`Pictures/RokBot` or `Downloads/RokBot`). */
suspend fun saveMediaBytesToDevice(
    context: Context,
    bytes: ByteArray,
    fileName: String,
    mimeType: String
): Boolean = withContext(Dispatchers.IO) {
    runCatching {
        val isImage = mimeType.startsWith("image/", ignoreCase = true)
        val isVideo = mimeType.startsWith("video/", ignoreCase = true)
        val collection = when {
            isImage -> MediaStore.Images.Media.EXTERNAL_CONTENT_URI
            isVideo -> MediaStore.Video.Media.EXTERNAL_CONTENT_URI
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q -> MediaStore.Downloads.EXTERNAL_CONTENT_URI
            else -> MediaStore.Files.getContentUri("external")
        }
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, fileName.ifBlank { "rokbot_media_${System.currentTimeMillis()}" })
            put(MediaStore.MediaColumns.MIME_TYPE, mimeType.ifBlank { "application/octet-stream" })
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val relDir = when {
                    isImage -> "${Environment.DIRECTORY_PICTURES}/RokBot"
                    isVideo -> "${Environment.DIRECTORY_MOVIES}/RokBot"
                    else -> "${Environment.DIRECTORY_DOWNLOADS}/RokBot"
                }
                put(MediaStore.MediaColumns.RELATIVE_PATH, relDir)
            }
        }
        val uri = context.contentResolver.insert(collection, values) ?: return@runCatching false
        context.contentResolver.openOutputStream(uri)?.use { it.write(bytes) } ?: return@runCatching false
        true
    }.getOrDefault(false)
}

internal const val USER_MESSAGE_COLLAPSE_MAX_LINES = 10

internal fun shouldCollapseUserMessage(
    text: String,
    maxLines: Int = USER_MESSAGE_COLLAPSE_MAX_LINES
): Boolean {
    if (text.isBlank()) return false
    val lines = text.lines()
    if (lines.size > maxLines) return true
    val estimatedWrappedLines = lines.sumOf { line ->
        maxOf(1, (line.length + 39) / 40)
    }
    return estimatedWrappedLines > maxLines
}

internal fun collapseUserMessagePreview(
    text: String,
    maxLines: Int = USER_MESSAGE_COLLAPSE_MAX_LINES
): String {
    val lines = text.lines()
    if (lines.size > maxLines) {
        return lines.take(maxLines).joinToString("\n").trimEnd() + "…"
    }
    val maxChars = maxLines * 40
    return if (text.length > maxChars) text.take(maxChars).trimEnd() + "…" else text
}

@Composable
internal fun CollapsibleUserMessage(
    entryId: String,
    displayContent: String,
    textColor: Color,
    allAgents: List<AgentSummary>,
    gatewayUrl: String?,
    findQuery: String,
    isActiveFindEntry: Boolean,
    activeOccurrenceIndex: Int,
    onClickBotChip: ((AgentSummary) -> Unit)? = null
) {
    val haptics = rememberRokBotHaptics()
    val collapsible = remember(displayContent) { shouldCollapseUserMessage(displayContent) }
    var expanded by remember(entryId) { mutableStateOf(false) }
    val renderedText = remember(displayContent, collapsible, expanded, findQuery) {
        if (!collapsible || expanded || findQuery.isNotBlank()) displayContent
        else collapseUserMessagePreview(displayContent)
    }
    Column(
        modifier = if (collapsible) Modifier.animateContentSize(animationSpec = tween(220)) else Modifier
    ) {
        SandRichInlineText(
            raw = renderedText,
            style = SandChatType.body(textColor),
            textColor = textColor,
            allAgents = allAgents,
            gatewayUrl = gatewayUrl,
            findQuery = findQuery,
            isActiveFindEntry = isActiveFindEntry,
            activeOccurrenceIndex = activeOccurrenceIndex,
            onClickBotChip = onClickBotChip,
            isUserBubble = true
        )
        if (collapsible && findQuery.isBlank()) {
            Spacer(Modifier.height(4.dp))
            Text(
                text = if (expanded) tr("收起", "Show less") else tr("展开全部", "Show more"),
                color = textColor.copy(alpha = 0.78f),
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier
                    .clickable {
                        haptics.detent()
                        expanded = !expanded
                    }
                    .padding(vertical = 2.dp)
            )
        }
    }
}

internal fun calculateSampleSize(opts: BitmapFactory.Options, maxDim: Int): Int {
    val rawMax = max(opts.outWidth, opts.outHeight)
    var sample = 1
    while (rawMax / sample > maxDim * 2) {
        sample *= 2
    }
    return sample
}

internal fun decodeSampledBitmapFile(path: String, maxDim: Int): Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(path, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
    val opts = BitmapFactory.Options().apply {
        inSampleSize = calculateSampleSize(bounds, maxDim)
    }
    return BitmapFactory.decodeFile(path, opts)
}

internal fun decodeSampledBitmapBytes(bytes: ByteArray, maxDim: Int): Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
    val opts = BitmapFactory.Options().apply {
        inSampleSize = calculateSampleSize(bounds, maxDim)
    }
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)
}
