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

/**
 * Computes an exact bounded dp size for a single chat image so `Modifier.clip(RoundedCornerShape(16.dp))`
 * always rounds all four corners inside the rendered box (never overflowing `heightIn`/`widthIn`
 * via Compose's unconstrained `aspectRatio` fallback on tall portrait phone screenshots).
 */
internal fun computeSingleImageSizeDp(
    aspectRatio: Float?,
    maxWidthDp: Float = 264f,
    maxHeightDp: Float = 300f,
    minWidthDp: Float = 140f,
    minHeightDp: Float = 120f
): Pair<Float, Float> {
    if (aspectRatio == null || !aspectRatio.isFinite() || aspectRatio <= 0f) {
        return 240f to 240f
    }
    val r = aspectRatio.coerceIn(0.45f, 2.2f)
    var w = maxWidthDp
    var h = w / r
    if (h > maxHeightDp) {
        h = maxHeightDp
        w = h * r
    }
    return w.coerceIn(minWidthDp, maxWidthDp) to h.coerceIn(minHeightDp, maxHeightDp)
}

internal fun stripThumbnailQueryParams(url: String): String {
    if (!url.contains("/local/attachments/stream")) return url
    val hashIdx = url.indexOf('#')
    val fragment = if (hashIdx >= 0) url.substring(hashIdx) else ""
    val withoutHash = if (hashIdx >= 0) url.substring(0, hashIdx) else url
    val qIdx = withoutHash.indexOf('?')
    if (qIdx < 0) return url
    val base = withoutHash.substring(0, qIdx)
    val query = withoutHash.substring(qIdx + 1)
    if (query.isEmpty()) return base + fragment
    val kept = query.split('&').filter { part ->
        if (part.isEmpty()) {
            false
        } else {
            val eqIdx = part.indexOf('=')
            val key = if (eqIdx >= 0) part.substring(0, eqIdx) else part
            key != "w" && key != "q"
        }
    }
    return if (kept.isEmpty()) base + fragment else "$base?${kept.joinToString("&")}$fragment"
}

@Composable
internal fun AttachmentListSection(
    attachments: List<AttachmentRef>,
    agentId: String,
    gatewayUrl: String?,
    repository: ChatRepository,
    onOpenImage: (String) -> Unit,
    onOpenImageGallery: ((List<MediaLightboxItem>, Int) -> Unit)? = null,
    entryId: String? = null,
    isUser: Boolean = false,
    isVoiceMemo: Boolean = false,
    transcriptOverride: String? = null,
    onOpenVoiceMemoTranscript: ((AttachmentRef, String?) -> Unit)? = null
) {
    val colors = RokBotPalette
    val context = LocalContext.current
    val isZh = LocalIsChinese.current
    val scope = rememberCoroutineScope()
    val haptics = rememberRokBotHaptics()
    var lightboxGallery by remember { mutableStateOf<Pair<List<MediaLightboxItem>, Int>?>(null) }
    var previewFileRef by remember { mutableStateOf<AttachmentRef?>(null) }
    var fileMenuRef by remember { mutableStateOf<AttachmentRef?>(null) }

    fun openGalleryAt(imageRefs: List<AttachmentRef>, resolvedMap: Map<Int, Pair<String, Map<String, String>>>, index: Int, resolvedSrc: String) {
        val hostStorageKey = repository.api.currentHostStorageKey()
        val galleryItems = imageRefs.mapIndexed { idx, refItem ->
            val cachedPair = resolvedMap[idx]?.takeIf { isDirectlyLoadableMediaSource(it.first) }
                ?: if (idx == index && isDirectlyLoadableMediaSource(resolvedSrc)) {
                    resolvedSrc to emptyMap()
                } else {
                    peekResolvedAttachmentImageSource(refItem, agentId, context, hostStorageKey, "full")
                }
            val fullResSource = cachedPair?.first?.let(::stripThumbnailQueryParams).orEmpty()
            MediaLightboxItem(
                source = fullResSource,
                name = refItem.resolvedName,
                mimeType = refItem.resolvedMime ?: "image/png",
                headers = cachedPair?.second ?: emptyMap(),
                attachmentKey = makeAttachmentLightboxKey(entryId, refItem, idx),
                rawPath = refItem.resolvedPath,
                lazyResolver = {
                    resolveAttachmentImageSource(refItem, agentId, repository, context = context)
                        ?: resolveAttachmentImageSource(refItem, agentId, repository, forceRpcFallback = true, context = context)
                },
                fallbackResolver = {
                    markImageStreamUnsupported(repository)
                    evictResolvedAttachmentImageSource(agentId, refItem)
                    resolveAttachmentImageSource(refItem, agentId, repository, forceRpcFallback = true, context = context)
                }
            )
        }
        if (onOpenImageGallery != null) {
            onOpenImageGallery(galleryItems, index)
        } else if (imageRefs.size == 1 && galleryItems.first().headers.isEmpty() && isDirectlyLoadableMediaSource(galleryItems.first().source)) {
            onOpenImage(galleryItems.first().source)
        } else {
            lightboxGallery = galleryItems to index
        }
    }

    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        val imageRefs = attachments.filter { isImageAttachment(it) }
        val otherRefs = attachments.filterNot { isImageAttachment(it) }

        if (imageRefs.isNotEmpty()) {
            val resolvedMap = remember(imageRefs) { mutableStateMapOf<Int, Pair<String, Map<String, String>>>() }
            when (imageRefs.size) {
                1 -> {
                    val img = imageRefs.first()
                    val density = LocalDensity.current
                    val scrollingState = LocalChatListScrollingState.current
                    val hostStorageKey = remember(repository) { repository.api.currentHostStorageKey() }
                    val explicitRatio = if (img.width != null && img.height != null && img.width > 0 && img.height > 0) {
                        img.width.toFloat() / img.height.toFloat()
                    } else null
                    val aspectKey = remember(hostStorageKey, agentId, img.resolvedPath, img.dataUrl) {
                        img.resolvedPath?.takeIf { it.isNotBlank() }?.let { "$hostStorageKey|$agentId|$it" }
                            ?: img.dataUrl?.let { "data:${it.length}:${it.hashCode()}" }
                    }
                    var naturalRatio by remember(aspectKey) {
                        mutableStateOf(explicitRatio ?: aspectKey?.let(::peekCachedImageAspectRatio))
                    }
                    var pendingRatio by remember(aspectKey) { mutableStateOf<Float?>(null) }
                    LaunchedEffect(pendingRatio) {
                        val next = pendingRatio ?: return@LaunchedEffect
                        awaitChatScrollSettled(scrollingState, settleMs = 60L)
                        naturalRatio = next
                        pendingRatio = null
                    }
                    val (wDp, hDp) = computeSingleImageSizeDp(explicitRatio ?: naturalRatio)
                    val targetMaxPx = remember(wDp, hDp, density.density) {
                        with(density) { maxOf(wDp, hDp).dp.roundToPx().coerceIn(240, 560) }
                    }
                    val singleMod = Modifier.size(width = wDp.dp, height = hDp.dp)
                    AttachmentImageCard(
                        ref = img,
                        agentId = agentId,
                        repository = repository,
                        targetMaxPx = targetMaxPx,
                        onResolved = { src, headers -> resolvedMap[0] = src to headers },
                        onIntrinsicAspectRatio = { r ->
                            if (r.isFinite() && r > 0f) {
                                aspectKey?.let { putCachedImageAspectRatio(it, r) }
                                if (explicitRatio == null) {
                                    if (!Snapshot.withoutReadObservation { scrollingState.value }) {
                                        naturalRatio = r
                                    } else {
                                        pendingRatio = r
                                    }
                                }
                            }
                        },
                        onOpenImage = { resolvedSrc ->
                            openGalleryAt(imageRefs, resolvedMap, 0, resolvedSrc)
                        },
                        modifier = singleMod
                    )
                }
                2 -> {
                    ImagePairPile(
                        imageRefs = imageRefs,
                        agentId = agentId,
                        repository = repository,
                        resolvedMap = resolvedMap,
                        onOpenAt = { idx, src -> openGalleryAt(imageRefs, resolvedMap, idx, src) }
                    )
                }
                else -> {
                    ImageFanPile(
                        imageRefs = imageRefs,
                        agentId = agentId,
                        repository = repository,
                        resolvedMap = resolvedMap,
                        onOpenAt = { idx, src -> openGalleryAt(imageRefs, resolvedMap, idx, src) }
                    )
                }
            }
        }

        otherRefs.forEach { ref ->
            when {
                isAudioAttachment(ref) && isVoiceMemo -> {
                    val resolvedTranscript = ref.transcript?.takeIf { it.isNotBlank() }
                        ?: transcriptOverride?.takeIf { it.isNotBlank() }
                    VoiceMemoPellet(
                        ref = ref,
                        agentId = agentId,
                        repository = repository,
                        entryId = entryId,
                        isUser = isUser,
                        transcript = resolvedTranscript,
                        initialDurationMs = ref.resolvedDurationMs,
                        peaks = ref.peaks,
                        onOpenTranscript = onOpenVoiceMemoTranscript?.let { cb ->
                            { cb(ref, resolvedTranscript) }
                        }
                    )
                }
                isVideoAttachment(ref) -> {
                    StreamingVideoAttachmentCard(
                        ref = ref,
                        agentId = agentId,
                        repository = repository
                    )
                }
                else -> {
                    FileAttachmentCardView(
                        ref = ref,
                        onClick = {
                            haptics.tick()
                            previewFileRef = ref
                        },
                        onLongPressShare = {
                            haptics.lightClick()
                            fileMenuRef = ref
                        }
                    )
                }
            }
        }
    }

    lightboxGallery?.let { (items, idx) ->
        MediaLightboxDialog(
            images = items,
            initialIndex = idx,
            onDismiss = { lightboxGallery = null }
        )
    }

    previewFileRef?.let { ref ->
        FilePreviewSheet(
            ref = ref,
            agentId = agentId,
            repository = repository,
            onDismiss = { previewFileRef = null },
            onOpenTranscript = onOpenVoiceMemoTranscript
        )
    }

    fileMenuRef?.let { target ->
        val fullName = target.resolvedName
        val extLabel = remember(fullName, target.resolvedMime) {
            val ext = fullName.substringAfterLast('.', "").uppercase()
            if (ext.isNotBlank() && ext.length <= 6) ext
            else classifyFileKind(fullName, target.resolvedMime).badge
        }
        val sizeLabel = target.resolvedSizeBytes?.takeIf { it > 0L }?.let(::formatAttachmentBytes)
        val metaLine = listOfNotNull(extLabel, sizeLabel).joinToString(" · ")
        ModalBottomSheet(
            onDismissRequest = { fileMenuRef = null },
            containerColor = colors.bgHeader,
            shape = SquircleSheetShape()
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .navigationBarsPadding()
                    .padding(horizontal = 16.dp, vertical = 6.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 8.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    FileKindIcon(fileName = fullName, mimeType = target.resolvedMime, size = 40.dp)
                    Spacer(Modifier.width(12.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = fullName,
                            color = colors.textPrimary,
                            fontSize = 15.sp,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 1,
                            overflow = TextOverflow.MiddleEllipsis
                        )
                        if (metaLine.isNotBlank()) {
                            Text(
                                text = metaLine,
                                color = colors.textMuted,
                                fontSize = 12.sp,
                                maxLines = 1
                            )
                        }
                    }
                }
                HorizontalDivider(thickness = RokBotSize.divider, color = colors.borderSubtle)
                Spacer(Modifier.height(2.dp))

                AttachmentActionSheetRow(
                    icon = Icons.Rounded.Visibility,
                    label = tr("预览文件", "Preview"),
                    onClick = {
                        haptics.tick()
                        fileMenuRef = null
                        previewFileRef = target
                    }
                )
                AttachmentActionSheetRow(
                    icon = Icons.Rounded.Download,
                    label = tr("下载到本地", "Download"),
                    onClick = {
                        haptics.confirm()
                        fileMenuRef = null
                        scope.launch {
                            val ok = exportAttachmentToMediaStoreOrShare(context, target, agentId, repository, saveToGallery = true)
                            Toast.makeText(
                                context,
                                if (ok) {
                                    if (isZh) "已保存到「下载/RokBot」" else "Saved to Downloads/RokBot"
                                } else {
                                    if (isZh) "下载失败" else "Download failed"
                                },
                                Toast.LENGTH_SHORT
                            ).show()
                        }
                    }
                )
                AttachmentActionSheetRow(
                    icon = Icons.Rounded.Share,
                    label = tr("分享文件", "Share"),
                    onClick = {
                        haptics.tick()
                        fileMenuRef = null
                        scope.launch {
                            val ok = exportAttachmentToMediaStoreOrShare(context, target, agentId, repository, saveToGallery = false)
                            if (!ok) {
                                Toast.makeText(context, if (isZh) "无法分享此文件" else "Unable to share file", Toast.LENGTH_SHORT).show()
                            }
                        }
                    }
                )
                AttachmentActionSheetRow(
                    icon = Icons.AutoMirrored.Rounded.OpenInNew,
                    label = tr("用其他应用打开", "Open externally"),
                    onClick = {
                        haptics.tick()
                        fileMenuRef = null
                        scope.launch {
                            val ok = openAttachmentExternally(context, target, agentId, repository)
                            if (!ok) {
                                Toast.makeText(
                                    context,
                                    if (isZh) "无法用其他应用打开此文件" else "No app found to open this file",
                                    Toast.LENGTH_SHORT
                                ).show()
                            }
                        }
                    }
                )
                AttachmentActionSheetRow(
                    icon = Icons.Rounded.ContentCopy,
                    label = tr("复制文件名", "Copy filename"),
                    onClick = {
                        haptics.confirm()
                        fileMenuRef = null
                        copyToClipboard(context, target.resolvedName)
                        Toast.makeText(context, if (isZh) "已复制文件名" else "Filename copied", Toast.LENGTH_SHORT).show()
                    }
                )
                Spacer(Modifier.height(10.dp))
            }
        }
    }
}

@Composable
internal fun AttachmentActionSheetRow(
    icon: ImageVector,
    label: String,
    onClick: () -> Unit
) {
    val colors = RokBotPalette
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(48.dp)
            .clip(RoundedCornerShape(12.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            tint = colors.textPrimary,
            modifier = Modifier.size(20.dp)
        )
        Spacer(Modifier.width(14.dp))
        Text(
            text = label,
            color = colors.textPrimary,
            fontSize = 15.sp,
            fontWeight = FontWeight.Medium
        )
    }
}

@Composable
internal fun ImagePairPile(
    imageRefs: List<AttachmentRef>,
    agentId: String,
    repository: ChatRepository,
    resolvedMap: MutableMap<Int, Pair<String, Map<String, String>>>,
    onOpenAt: (Int, String) -> Unit
) {
    Row(
        modifier = Modifier.widthIn(max = 272.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        imageRefs.take(2).forEachIndexed { idx, img ->
            AttachmentImageCard(
                ref = img,
                agentId = agentId,
                repository = repository,
                targetMaxPx = 360,
                onResolved = { src, headers -> resolvedMap[idx] = src to headers },
                onOpenImage = { resolvedSrc -> onOpenAt(idx, resolvedSrc) },
                modifier = Modifier
                    .weight(1f)
                    .height(168.dp)
            )
        }
    }
}

/**
 * Swipable fanned `ImageFanPile` for 3+ images (`200×280.dp`, `16/10.dp` step, `lean * slot * 5f` tilt,
 * `0.035f` scale step, `[1f, 0.93f, 0.87f]` opacity, live drag tracking `8.dp` / `52.dp`,
 * tappable `1 / N` counter pill -> `ImageStackGridScreen`).
 */
@Composable
internal fun ImageFanPile(
    imageRefs: List<AttachmentRef>,
    agentId: String,
    repository: ChatRepository,
    resolvedMap: MutableMap<Int, Pair<String, Map<String, String>>>,
    onOpenAt: (Int, String) -> Unit
) {
    val density = LocalDensity.current
    val scope = rememberCoroutineScope()
    val haptics = rememberRokBotHaptics()
    val tableDragLock = LocalTableHorizontalDragLock.current
    var frontIndex by remember(imageRefs) { mutableIntStateOf(0) }
    var leanSign by remember(imageRefs) { mutableFloatStateOf(1f) }
    val dragOffsetAnim = remember { Animatable(0f) }
    var showStackGrid by remember { mutableStateOf(false) }

    val turnActivationPx = with(density) { 8.dp.toPx() }
    val commitTravelPx = with(density) { 52.dp.toPx() }
    val layerOpacities = remember { floatArrayOf(1f, 0.93f, 0.87f) }

    DisposableEffect(Unit) {
        onDispose { tableDragLock?.value = false }
    }
    Box(
        modifier = Modifier
            .size(width = 248.dp, height = 292.dp)
            .holdBackSwipeWhileDragging()
            .pointerInput(imageRefs.size) {
                awaitEachGesture {
                    val down = awaitFirstDown(requireUnconsumed = false)
                    var totalDx = 0f
                    var totalDy = 0f
                    var dragging = false
                    var detentFired = false
                    try {
                        while (true) {
                            val ev = awaitPointerEvent()
                            val ch = ev.changes.firstOrNull { it.id == down.id } ?: break
                            if (!ch.pressed) {
                                if (dragging) ch.consume()
                                break
                            }
                            val dx = ch.position.x - ch.previousPosition.x
                            val dy = ch.position.y - ch.previousPosition.y
                            if (!dragging) {
                                totalDx += dx
                                totalDy += dy
                                if (abs(totalDy) > turnActivationPx && abs(totalDy) > abs(totalDx)) {
                                    break
                                }
                                if (abs(totalDx) >= turnActivationPx && abs(totalDx) > abs(totalDy) * 1.2f) {
                                    dragging = true
                                    tableDragLock?.value = true
                                    haptics.tick()
                                    ch.consume()
                                    val live = totalDx.coerceIn(-commitTravelPx * 1.6f, commitTravelPx * 1.6f)
                                    leanSign = if (live < 0f) -1f else 1f
                                    scope.launch { dragOffsetAnim.snapTo(live) }
                                }
                            } else {
                                ch.consume()
                                val next = (dragOffsetAnim.value + dx).coerceIn(-commitTravelPx * 1.6f, commitTravelPx * 1.6f)
                                if (abs(next) > 4f) leanSign = if (next < 0f) -1f else 1f
                                if (!detentFired && abs(next) >= commitTravelPx) {
                                    detentFired = true
                                    haptics.lightClick()
                                } else if (detentFired && abs(next) < commitTravelPx) {
                                    detentFired = false
                                }
                                scope.launch { dragOffsetAnim.snapTo(next) }
                            }
                        }
                        if (dragging) {
                            val finalDx = dragOffsetAnim.value
                            if (finalDx <= -commitTravelPx) {
                                haptics.tick()
                                frontIndex = (frontIndex + 1) % imageRefs.size
                            } else if (finalDx >= commitTravelPx) {
                                haptics.tick()
                                frontIndex = (frontIndex - 1 + imageRefs.size) % imageRefs.size
                            }
                            scope.launch {
                                dragOffsetAnim.animateTo(0f, spring(dampingRatio = 0.82f, stiffness = 380f))
                            }
                        }
                    } finally {
                        if (dragging) {
                            tableDragLock?.value = false
                        }
                    }
                }
            },
        contentAlignment = Alignment.CenterStart
    ) {
        val visibleLayers = minOf(3, imageRefs.size)
        val liveDrag = dragOffsetAnim.value
        val dragFrac = (abs(liveDrag) / commitTravelPx).coerceIn(0f, 1f)
        for (slot in (visibleLayers - 1) downTo 0) {
            val itemIdx = (frontIndex + slot) % imageRefs.size
            val ref = imageRefs[itemIdx]
            val baseX = (slot * 16).dp
            val baseY = (slot * 10).dp
            val baseScale = 1f - (slot * 0.035f)
            val baseOpacity = layerOpacities.getOrElse(slot) { 0.87f }
            val tiltDeg = leanSign * slot * 5f + if (slot == 0) (liveDrag / commitTravelPx) * 6f else 0f
            val cardScale = if (slot == 0) baseScale else baseScale + dragFrac * 0.025f
            val cardAlpha = if (slot == 0) (1f - dragFrac * 0.12f) else baseOpacity

            AttachmentImageCard(
                ref = ref,
                agentId = agentId,
                repository = repository,
                targetMaxPx = 480,
                onResolved = { src, headers -> resolvedMap[itemIdx] = src to headers },
                onOpenImage = { resolvedSrc -> onOpenAt(itemIdx, resolvedSrc) },
                modifier = Modifier
                    .zIndex((visibleLayers - slot).toFloat())
                    .offset(x = baseX, y = baseY)
                    .graphicsLayer {
                        if (slot == 0) translationX = liveDrag
                        rotationZ = tiltDeg
                        scaleX = cardScale
                        scaleY = cardScale
                        alpha = cardAlpha
                    }
                    .size(width = 200.dp, height = 280.dp)
            )
        }

        // Tappable 22.dp counter pill -> opens ImageStackGridScreen
        Surface(
            onClick = {
                haptics.tick()
                showStackGrid = true
            },
            shape = CircleShape,
            color = Color.Black.copy(alpha = 0.65f),
            modifier = Modifier
                .zIndex(10f)
                .align(Alignment.BottomStart)
                .padding(start = 10.dp, bottom = 18.dp)
                .height(22.dp)
        ) {
            Box(
                modifier = Modifier.padding(horizontal = 9.dp),
                contentAlignment = Alignment.Center
            ) {
                Text(
                    text = "${frontIndex + 1} / ${imageRefs.size}",
                    color = Color.White,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold,
                    style = TextStyle(fontFeatureSettings = "tnum")
                )
            }
        }
    }

    if (showStackGrid) {
        ImageStackGridScreen(
            imageRefs = imageRefs,
            agentId = agentId,
            repository = repository,
            resolvedMap = resolvedMap,
            onSelectIndex = { idx ->
                showStackGrid = false
                val src = resolvedMap[idx]?.first ?: imageRefs[idx].dataUrl.orEmpty()
                onOpenAt(idx, src)
            },
            onDismiss = { showStackGrid = false }
        )
    }
}

@Composable
internal fun ImageStackGridScreen(
    imageRefs: List<AttachmentRef>,
    agentId: String,
    repository: ChatRepository,
    resolvedMap: MutableMap<Int, Pair<String, Map<String, String>>>,
    onSelectIndex: (Int) -> Unit,
    onDismiss: () -> Unit
) {
    val colors = RokBotPalette
    val haptics = rememberRokBotHaptics()
    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)
    ) {
        BackHandler { onDismiss() }
        Surface(modifier = Modifier.fillMaxSize(), color = colors.bgPaper) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .statusBarsPadding()
                    .navigationBarsPadding()
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    IconButton(onClick = onDismiss) {
                        Icon(Icons.Rounded.Close, contentDescription = tr("关闭", "Close"), tint = colors.textPrimary)
                    }
                    Text(
                        text = tr("全部图片 (${imageRefs.size})", "All Photos (${imageRefs.size})"),
                        color = colors.textPrimary,
                        fontSize = 17.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.weight(1f)
                    )
                }
                HorizontalDivider(thickness = RokBotSize.divider, color = colors.borderSubtle)
                LazyVerticalGrid(
                    columns = GridCells.Fixed(3),
                    contentPadding = PaddingValues(10.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.fillMaxSize()
                ) {
                    itemsIndexed(imageRefs) { idx, ref ->
                        AttachmentImageCard(
                            ref = ref,
                            agentId = agentId,
                            repository = repository,
                            targetMaxPx = 320,
                            onResolved = { src, headers -> resolvedMap[idx] = src to headers },
                            onOpenImage = {
                                haptics.tick()
                                onSelectIndex(idx)
                            },
                            modifier = Modifier
                                .fillMaxWidth()
                                .aspectRatio(1f)
                        )
                    }
                }
            }
        }
    }
}

/**
 * Cleanroom `FileAttachmentCardView`:
 * - `24.dp` radius, `0.5.dp` fine ring (`0.12` alpha)
 * - `44.dp` `FileKindIcon` tile
 * - Base filename (strip extension + middle ellipsis)
 * - Non-monospace `<TYPE> · <size>`
 * - NO trailing `OpenInNew` icon
 * - `0.70f` press opacity, long-press Share
 */
@Composable
fun FileAttachmentCardView(
    ref: AttachmentRef,
    onClick: () -> Unit,
    onLongPressShare: () -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = RokBotPalette
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()

    val fullName = ref.resolvedName
    val baseName = remember(fullName) {
        val dot = fullName.lastIndexOf('.')
        if (dot > 0) fullName.substring(0, dot) else fullName
    }
    val extLabel = remember(fullName, ref.resolvedMime) {
        val ext = fullName.substringAfterLast('.', "").uppercase()
        if (ext.isNotBlank() && ext.length <= 6) ext
        else classifyFileKind(fullName, ref.resolvedMime).badge
    }
    val sizeLabel = ref.resolvedSizeBytes?.takeIf { it > 0L }?.let(::formatAttachmentBytes)
    val metaLine = listOfNotNull(extLabel, sizeLabel).joinToString(" · ")

    val fileCardShape = SquircleShape(24.dp)
    Surface(
        shape = fileCardShape,
        color = colors.bgCard,
        border = BorderStroke(RokBotSize.border, colors.borderSubtle),
        shadowElevation = 0.dp,
        tonalElevation = 0.dp,
        modifier = modifier
            .fillMaxWidth()
            .then(
                if (!colors.isDark) {
                    Modifier.rokBotSoftShadow(shapeRadiusDp = 24.dp, blurRadius = 22.dp, offsetY = 4.dp, alpha = 0.035f)
                } else {
                    Modifier
                }
            )
            .alpha(if (pressed) 0.70f else 1f)
            .clip(fileCardShape)
            .combinedClickable(
                interactionSource = interaction,
                indication = LocalIndication.current,
                onClick = onClick,
                onLongClick = onLongPressShare
            )
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            FileKindIcon(
                fileName = fullName,
                mimeType = ref.resolvedMime,
                size = 44.dp
            )
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    text = baseName,
                    color = colors.textPrimary,
                    fontSize = 14.5.sp,
                    fontWeight = FontWeight.Medium,
                    maxLines = 1,
                    overflow = TextOverflow.MiddleEllipsis
                )
                Text(
                    text = metaLine,
                    color = colors.textMuted,
                    fontSize = 12.sp,
                    fontFamily = FontFamily.Default,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }
    }
}

internal val resolvedImageSourceCache = object : LruCache<String, Pair<String, Map<String, String>>>(256) {}
internal val imageStreamUnsupportedHosts: MutableSet<String> =
    java.util.Collections.synchronizedSet(mutableSetOf<String>())

internal val ATT_IMG_CACHE_EXTENSIONS = listOf("png", "jpg", "webp", "gif", "avif", "bmp")

internal fun markImageStreamUnsupported(repository: ChatRepository) {
    val hostKey = repository.api.currentGatewayUrl()?.trimEnd('/').orEmpty()
    if (hostKey.isNotEmpty()) {
        imageStreamUnsupportedHosts.add(hostKey)
    }
}

internal fun evictResolvedAttachmentImageSource(agentId: String, ref: AttachmentRef) {
    val p = ref.resolvedPath?.takeIf { it.isNotBlank() } ?: return
    resolvedImageSourceCache.remove("$agentId|$p")
}

internal fun makeAttachmentLightboxKey(
    entryId: String?,
    ref: AttachmentRef,
    indexInMessage: Int
): String = "${entryId.orEmpty()}|${ref.resolvedPath.orEmpty()}|${ref.resolvedName}|$indexInMessage"

internal fun findCachedDiskImageUri(context: Context, cacheKey: String): String? {
    val dir = File(context.cacheDir, "att_img_cache")
    if (!dir.exists() || !dir.isDirectory) return null
    val prefix = cacheKey.hashCode().toUInt().toString(16)
    for (ext in ATT_IMG_CACHE_EXTENSIONS) {
        val file = File(dir, "$prefix.$ext")
        if (file.exists() && file.isFile && file.canRead() && file.length() > 0L) {
            return Uri.fromFile(file).toString()
        }
    }
    return null
}

internal fun peekResolvedAttachmentImageSourceMemoryOnly(
    ref: AttachmentRef,
    agentId: String
): Pair<String, Map<String, String>>? {
    ref.dataUrl?.takeIf { it.isNotBlank() }?.let { return it to emptyMap() }
    val p = ref.resolvedPath?.takeIf { it.isNotBlank() } ?: return null
    val cacheKey = "$agentId|$p"
    resolvedImageSourceCache.get(cacheKey)?.let { hit ->
        if (isDirectlyLoadableMediaSource(hit.first)) {
            return hit
        }
        resolvedImageSourceCache.remove(cacheKey)
    }
    return null
}

internal fun peekResolvedAttachmentImageSource(
    ref: AttachmentRef,
    agentId: String,
    context: Context? = null,
    hostKey: String = "default",
    variant: String = "full"
): Pair<String, Map<String, String>>? {
    ref.dataUrl?.takeIf { it.isNotBlank() }?.let { return it to emptyMap() }
    val p = ref.resolvedPath?.takeIf { it.isNotBlank() } ?: return null
    val cacheKey = "$agentId|$p"
    resolvedImageSourceCache.get(cacheKey)?.let { hit ->
        if (isDirectlyLoadableMediaSource(hit.first)) {
            return hit
        }
        resolvedImageSourceCache.remove(cacheKey)
    }
    if (p.startsWith("data:", true) || p.startsWith("content:", true) || isExistingLocalFileUri(p)) {
        val result: Pair<String, Map<String, String>> = p to emptyMap()
        resolvedImageSourceCache.put(cacheKey, result)
        return result
    }
    if (p.startsWith("/") && isDirectlyLoadableMediaSource(p)) {
        val result: Pair<String, Map<String, String>> = p to emptyMap()
        resolvedImageSourceCache.put(cacheKey, result)
        return result
    }
    if (context != null) {
        val stableKey = MediaDiskCache.stableMediaCacheKey(hostKey, agentId, p, variant)
        MediaDiskCache.peekImageFile(context, stableKey)?.let { persisted ->
            val result: Pair<String, Map<String, String>> = Uri.fromFile(persisted).toString() to emptyMap()
            resolvedImageSourceCache.put(cacheKey, result)
            return result
        }
        if (variant != "full") {
            val fullKey = MediaDiskCache.stableMediaCacheKey(hostKey, agentId, p, "full")
            MediaDiskCache.peekImageFile(context, fullKey)?.let { persisted ->
                val result: Pair<String, Map<String, String>> = Uri.fromFile(persisted).toString() to emptyMap()
                resolvedImageSourceCache.put(cacheKey, result)
                return result
            }
        }
        findCachedDiskImageUri(context, cacheKey)?.let { diskUri ->
            val result: Pair<String, Map<String, String>> = diskUri to emptyMap()
            resolvedImageSourceCache.put(cacheKey, result)
            return result
        }
    }
    return null
}

internal fun stripFileSchemePath(raw: String): String {
    val trimmed = raw.trim()
    if (!trimmed.startsWith("file:", ignoreCase = true)) return trimmed
    val withoutScheme = when {
        trimmed.startsWith("file://localhost/", ignoreCase = true) -> trimmed.substring("file://localhost".length)
        trimmed.startsWith("file://", ignoreCase = true) -> trimmed.substring("file://".length)
        else -> trimmed.substring("file:".length)
    }
    return runCatching {
        java.net.URLDecoder.decode(withoutScheme.replace("+", "%2B"), "UTF-8")
    }.getOrDefault(withoutScheme)
}

internal fun isExistingLocalFileUri(raw: String): Boolean {
    val trimmed = raw.trim()
    if (!trimmed.startsWith("file:", ignoreCase = true)) return false
    val decodedPath = stripFileSchemePath(trimmed)
    if (decodedPath.isBlank()) return false
    return runCatching {
        val f = File(decodedPath)
        f.exists() && f.isFile && f.canRead()
    }.getOrDefault(false)
}

internal suspend fun persistDataUrlOrBytesToCache(
    context: Context?,
    cacheKey: String,
    dataUrl: String? = null,
    rawBytes: ByteArray? = null,
    mimeHint: String? = null,
    stableDiskKey: String? = null
): Pair<String, Map<String, String>>? = withContext(Dispatchers.IO) {
    val bytes: ByteArray
    val mime: String
    when {
        rawBytes != null && rawBytes.isNotEmpty() -> {
            bytes = rawBytes
            mime = mimeHint?.takeIf { it.isNotBlank() } ?: "image/png"
        }
        !dataUrl.isNullOrBlank() && dataUrl.contains("base64,") -> {
            mime = dataUrl.substringAfter("data:").substringBefore(";").ifBlank { mimeHint ?: "image/png" }
            val b64 = dataUrl.substringAfter("base64,").replace(Regex("\\s+"), "")
            bytes = runCatching { Base64.decode(b64, Base64.DEFAULT) }.getOrNull()?.takeIf { it.isNotEmpty() }
                ?: return@withContext dataUrl to emptyMap()
        }
        !dataUrl.isNullOrBlank() -> return@withContext dataUrl to emptyMap()
        else -> return@withContext null
    }
    if (context != null) {
        if (!stableDiskKey.isNullOrBlank()) {
            MediaDiskCache.putImageBytes(context, stableDiskKey, bytes, mime)?.let { file ->
                return@withContext Uri.fromFile(file).toString() to emptyMap()
            }
        }
        val ext = MediaDiskCache.extForMime(mime)
        val written = runCatching {
            val dir = File(context.cacheDir, "att_img_cache").apply { mkdirs() }
            val file = File(dir, "${cacheKey.hashCode().toUInt().toString(16)}.$ext")
            FileOutputStream(file).use { it.write(bytes) }
            Uri.fromFile(file).toString()
        }.getOrNull()
        if (!written.isNullOrBlank()) {
            return@withContext written to emptyMap()
        }
    }
    if (!dataUrl.isNullOrBlank()) {
        dataUrl to emptyMap()
    } else {
        "data:$mime;base64,${Base64.encodeToString(bytes, Base64.NO_WRAP)}" to emptyMap()
    }
}

internal suspend fun resolveAttachmentImageSource(
    ref: AttachmentRef,
    agentId: String,
    repository: ChatRepository,
    forceRpcFallback: Boolean = false,
    context: Context? = null,
    maxWidth: Int? = null,
    skipPeek: Boolean = false
): Pair<String, Map<String, String>>? {
    ref.dataUrl?.takeIf { it.isNotBlank() }?.let { return it to emptyMap() }
    val p = ref.resolvedPath?.takeIf { it.isNotBlank() } ?: return null
    val cacheKey = "$agentId|$p"
    val hostKey = repository.api.currentHostStorageKey()
    val variant = if (maxWidth != null && maxWidth >= 128) "w$maxWidth" else "full"
    val stableDiskKey = MediaDiskCache.stableMediaCacheKey(hostKey, agentId, p, variant)
    if (!forceRpcFallback && !skipPeek) {
        withContext(Dispatchers.IO) {
            peekResolvedAttachmentImageSource(ref, agentId, context, hostKey, variant)
        }?.let { return it }
    }

    if (p.startsWith("data:", true) || p.startsWith("content:", true)) {
        val result: Pair<String, Map<String, String>> = p to emptyMap()
        resolvedImageSourceCache.put(cacheKey, result)
        return result
    }
    if (isExistingLocalFileUri(p)) {
        val result: Pair<String, Map<String, String>> = p to emptyMap()
        resolvedImageSourceCache.put(cacheKey, result)
        return result
    }
    if (p.startsWith("http://", true) || p.startsWith("https://", true)) {
        val spec = runCatching { repository.api.attachmentStreamSpec(agentId, p, maxWidth = maxWidth) }.getOrNull()
        val result: Pair<String, Map<String, String>> = if (spec != null && spec.url.isNotBlank()) {
            spec.url to spec.headers
        } else {
            p to emptyMap()
        }
        resolvedImageSourceCache.put(cacheKey, result)
        return result
    }

    val strippedPath = stripFileSchemePath(p)
    val gwKey = repository.api.currentGatewayUrl()?.trimEnd('/').orEmpty()

    // Prefer direct binary HTTP stream on Hosts that support image streaming (new host-native & upgraded legacy Host).
    if (!forceRpcFallback && (gwKey.isEmpty() || gwKey !in imageStreamUnsupportedHosts)) {
        val spec = runCatching {
            repository.api.attachmentStreamSpec(agentId, strippedPath, maxWidth = maxWidth)
        }.getOrNull()
        if (spec != null && spec.url.isNotBlank()) {
            val result: Pair<String, Map<String, String>> = spec.url to spec.headers
            resolvedImageSourceCache.put(cacheKey, result)
            return result
        }
    }

    val rpcCandidates = buildList {
        add(p)
        if (p.startsWith("file:", true) && strippedPath.isNotBlank() && strippedPath != p) {
            add(strippedPath)
        } else if (!p.startsWith("file:", true) && p.startsWith("/")) {
            add("file://$p")
        }
    }
    for (candidate in rpcCandidates) {
        val dataUrl = runCatching { repository.api.readAttachmentImage(candidate) }.getOrNull()
        if (!dataUrl.isNullOrBlank()) {
            val persisted = persistDataUrlOrBytesToCache(
                context = context,
                cacheKey = cacheKey,
                dataUrl = dataUrl,
                mimeHint = ref.resolvedMime,
                stableDiskKey = MediaDiskCache.stableMediaCacheKey(hostKey, agentId, p, "full")
            )
            if (persisted != null) {
                resolvedImageSourceCache.put(cacheKey, persisted)
                return persisted
            }
        }
    }
    if (p.startsWith("file:", true)) {
        val connectDataUrl = runCatching { repository.api.readConnectAttachment(p) }.getOrNull()
        if (!connectDataUrl.isNullOrBlank()) {
            val persisted = persistDataUrlOrBytesToCache(
                context = context,
                cacheKey = cacheKey,
                dataUrl = connectDataUrl,
                mimeHint = ref.resolvedMime,
                stableDiskKey = MediaDiskCache.stableMediaCacheKey(hostKey, agentId, p, "full")
            )
            if (persisted != null) {
                resolvedImageSourceCache.put(cacheKey, persisted)
                return persisted
            }
        }
    }
    val byteCandidates = if (strippedPath != p && strippedPath.isNotBlank()) listOf(strippedPath, p) else listOf(p)
    for (candidate in byteCandidates) {
        val fetched = runCatching { repository.api.readAttachmentBytes(agentId, candidate) }.getOrNull()
        if (fetched != null && fetched.first.isNotEmpty()) {
            val persisted = persistDataUrlOrBytesToCache(
                context = context,
                cacheKey = cacheKey,
                rawBytes = fetched.first,
                mimeHint = fetched.second.ifBlank { ref.resolvedMime },
                stableDiskKey = stableDiskKey
            )
            if (persisted != null) {
                resolvedImageSourceCache.put(cacheKey, persisted)
                return persisted
            }
        }
    }
    return null
}

internal const val FAST_SCROLL_NETWORK_SETTLE_MS = 120L

internal fun shouldDeferMediaNetworkFetch(hasLocalHit: Boolean, isScrolling: Boolean): Boolean =
    !hasLocalHit && isScrolling

internal suspend fun awaitChatScrollSettled(
    scrollingState: State<Boolean>,
    settleMs: Long = FAST_SCROLL_NETWORK_SETTLE_MS
) {
    if (!Snapshot.withoutReadObservation { scrollingState.value }) return
    while (true) {
        snapshotFlow { scrollingState.value }.first { !it }
        if (settleMs > 0L) delay(settleMs)
        if (!Snapshot.withoutReadObservation { scrollingState.value }) return
    }
}

val LocalChatListScrollingState = compositionLocalOf<State<Boolean>> { mutableStateOf(false) }

/**
 * Warms resolved disk paths, intrinsic aspect ratios (bounds-only, zero pixel decode), and
 * Coil MemoryCache entries for already-cached chat images so the first upward scroll hits
 * memory immediately without disk/decode/upload spikes.
 */
internal suspend fun prewarmAttachmentImages(
    context: Context,
    agentId: String,
    hostKey: String,
    items: List<NormalizedChatItem>,
    maxImages: Int = 12,
    targetPx: Int = 540
) = withContext(Dispatchers.IO) {
    val imageLoader = coil3.SingletonImageLoader.get(context)
    val memCache = imageLoader.memoryCache
    val enqueued = ArrayList<coil3.request.Disposable>()
    var warmed = 0
    try {
        for (i in items.indices.reversed()) {
            ensureActive()
            if (warmed >= maxImages) break
            val item = items[i]
            val refs = when (item) {
                is NormalizedChatItem.MessageBubble -> item.attachments
                is NormalizedChatItem.UserAttachmentTile -> item.attachments.ifEmpty {
                    listOf(
                        AttachmentRef(
                            path = item.filePath,
                            fileName = item.fileName,
                            mimeType = item.mimeType,
                            width = item.width,
                            height = item.height
                        )
                    )
                }
                else -> emptyList()
            }
            for (ref in refs) {
                ensureActive()
                if (warmed >= maxImages) break
                if (!isImageAttachment(ref)) continue
                val hit = peekResolvedAttachmentImageSource(ref, agentId, context, hostKey, "w720") ?: continue
                val rawPathKey = ref.dataUrl?.let { "data:${it.length}:${it.hashCode()}" } ?: "$hostKey|$agentId|${ref.resolvedPath.orEmpty()}"
                val stableThumbKey = ref.resolvedPath?.takeIf { it.isNotBlank() }?.let {
                    MediaDiskCache.stableMediaCacheKey(hostKey, agentId, it, "w720")
                } ?: rawPathKey
                val aspectKey = ref.resolvedPath?.takeIf { it.isNotBlank() }?.let { "$hostKey|$agentId|$it" }
                    ?: ref.dataUrl?.let { "data:${it.length}:${it.hashCode()}" }
                if (aspectKey != null && peekCachedImageAspectRatio(aspectKey) == null) {
                    val src = hit.first
                    if (src.startsWith("file:", ignoreCase = true) || src.startsWith("/")) {
                        val filePath = stripFileSchemePath(src)
                        val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                        runCatching { BitmapFactory.decodeFile(filePath, opts) }
                        if (opts.outWidth > 0 && opts.outHeight > 0) {
                            putCachedImageAspectRatio(aspectKey, opts.outWidth.toFloat() / opts.outHeight.toFloat())
                        }
                    }
                }
                val coilMemKey = "att_img:$stableThumbKey"
                val src = hit.first
                val isLocalCached = src.startsWith("file:", ignoreCase = true) ||
                    src.startsWith("content:", ignoreCase = true) ||
                    src.startsWith("data:", ignoreCase = true) ||
                    src.startsWith("/")
                if (isLocalCached && memCache?.get(coil3.memory.MemoryCache.Key(coilMemKey)) == null) {
                    val req = ImageRequest.Builder(context)
                        .data(src)
                        .size(targetPx, targetPx)
                        .precision(coil3.size.Precision.INEXACT)
                        .memoryCacheKey(coilMemKey)
                        .diskCacheKey(coilMemKey)
                        .build()
                    runCatching { imageLoader.enqueue(req) }.getOrNull()?.let { enqueued.add(it) }
                }
                warmed++
            }
        }
    } catch (ce: kotlinx.coroutines.CancellationException) {
        enqueued.forEach { runCatching { it.dispose() } }
        throw ce
    }
}

@Composable
internal fun AttachmentImageCard(
    ref: AttachmentRef,
    agentId: String,
    repository: ChatRepository,
    targetMaxPx: Int = 540,
    onResolved: (String, Map<String, String>) -> Unit = { _, _ -> },
    onIntrinsicAspectRatio: ((Float) -> Unit)? = null,
    onOpenImage: (String) -> Unit,
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    val haptics = rememberRokBotHaptics()
    val scrollingState = LocalChatListScrollingState.current
    val hostStorageKey = remember(repository) { repository.api.currentHostStorageKey() }
    val rawPathKey = remember(hostStorageKey, agentId, ref.resolvedPath, ref.dataUrl) {
        ref.dataUrl?.let { "data:${it.length}:${it.hashCode()}" } ?: "$hostStorageKey|$agentId|${ref.resolvedPath.orEmpty()}"
    }
    val stableThumbKey = remember(hostStorageKey, agentId, ref.resolvedPath, ref.dataUrl) {
        ref.resolvedPath?.takeIf { it.isNotBlank() }?.let {
            MediaDiskCache.stableMediaCacheKey(hostStorageKey, agentId, it, "w720")
        } ?: rawPathKey
    }
    val preResolved = remember(rawPathKey, hostStorageKey) {
        peekResolvedAttachmentImageSourceMemoryOnly(ref, agentId)
    }
    var resolvedSource by remember(rawPathKey) { mutableStateOf(preResolved?.first) }
    var streamHeaders by remember(rawPathKey) { mutableStateOf(preResolved?.second ?: emptyMap()) }
    var resolveDone by remember(rawPathKey) { mutableStateOf(preResolved != null) }
    var imageDecodeError by remember(rawPathKey) { mutableStateOf(false) }
    var triedRpcFallback by remember(rawPathKey) { mutableStateOf(false) }
    var retryNonce by remember { mutableIntStateOf(0) }

    val cacheSuffix = if (triedRpcFallback) ":rpc" else ""
    val coilMemKey = "att_img:$stableThumbKey$cacheSuffix"
    val hasCoilMemoryHit = remember(coilMemKey, context) {
        coil3.SingletonImageLoader.get(context).memoryCache
            ?.get(coil3.memory.MemoryCache.Key(coilMemKey)) != null
    }

    LaunchedEffect(rawPathKey, triedRpcFallback, retryNonce) {
        imageDecodeError = false
        if (resolvedSource == null || retryNonce > 0) {
            if (retryNonce == 0 && !triedRpcFallback && !hasCoilMemoryHit) {
                if (Snapshot.withoutReadObservation { scrollingState.value }) {
                    awaitChatScrollSettled(scrollingState, settleMs = 70L)
                }
            }
            if (retryNonce == 0 && !triedRpcFallback) {
                val diskHit = withContext(Dispatchers.IO) {
                    peekResolvedAttachmentImageSource(ref, agentId, context, hostStorageKey, "w720")
                }
                if (diskHit != null) {
                    resolvedSource = diskHit.first
                    streamHeaders = diskHit.second
                    resolveDone = true
                    onResolved(diskHit.first, diskHit.second)
                    return@LaunchedEffect
                }
            }
            if (retryNonce == 0 && Snapshot.withoutReadObservation { scrollingState.value }) {
                awaitChatScrollSettled(scrollingState, settleMs = 70L)
            }
            if (retryNonce > 0) {
                ref.resolvedPath?.let { resolvedImageSourceCache.remove("$agentId|$it") }
            }
            resolveDone = false
            val res = resolveAttachmentImageSource(
                ref = ref,
                agentId = agentId,
                repository = repository,
                forceRpcFallback = triedRpcFallback,
                context = context,
                maxWidth = 720,
                skipPeek = (retryNonce == 0 && !triedRpcFallback)
            )
            resolvedSource = res?.first
            streamHeaders = res?.second ?: emptyMap()
            resolveDone = true
        }
        resolvedSource?.let { onResolved(it, streamHeaders) }
    }

    var decodeGateOpen by remember(rawPathKey, resolvedSource, hasCoilMemoryHit) {
        val scrollingNow = Snapshot.withoutReadObservation { scrollingState.value }
        mutableStateOf(hasCoilMemoryHit || !scrollingNow)
    }
    LaunchedEffect(rawPathKey, resolvedSource, hasCoilMemoryHit) {
        if (!decodeGateOpen) {
            awaitChatScrollSettled(scrollingState, settleMs = 70L)
            decodeGateOpen = true
        }
    }

    val model = remember(resolvedSource, streamHeaders, coilMemKey, targetMaxPx, decodeGateOpen) {
        if (!decodeGateOpen) return@remember null
        val src = resolvedSource ?: return@remember null
        val builder = ImageRequest.Builder(context)
            .data(src)
            .size(targetMaxPx, targetMaxPx)
            .precision(coil3.size.Precision.INEXACT)
            .memoryCacheKey(coilMemKey)
            .diskCacheKey(coilMemKey)
        if (streamHeaders.isNotEmpty() && src.startsWith("http", true)) {
            val nh = NetworkHeaders.Builder().apply {
                streamHeaders.forEach { (k, v) -> set(k, v) }
            }.build()
            builder.httpHeaders(nh)
        }
        builder.build()
    }

    val colors = RokBotPalette
    val imageShape = RoundedCornerShape(16.dp)
    val unavailable = (resolveDone && resolvedSource == null) || imageDecodeError
    var imageLoaded by remember(model) { mutableStateOf(false) }

    Box(
        modifier = modifier
            .clip(imageShape)
            .background(colors.bgSurface2)
            .clickable(enabled = resolvedSource != null || unavailable) {
                if (unavailable) {
                    haptics.tick()
                    triedRpcFallback = false
                    retryNonce++
                } else {
                    resolvedSource?.let(onOpenImage)
                }
            },
        contentAlignment = Alignment.Center
    ) {
        when {
            unavailable -> {
                Column(
                    modifier = Modifier.padding(12.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Icon(
                        imageVector = Icons.Rounded.BrokenImage,
                        contentDescription = null,
                        tint = colors.textMuted,
                        modifier = Modifier.size(24.dp)
                    )
                    Text(
                        text = tr("图片无法加载", "Media unavailable"),
                        color = colors.textMuted,
                        fontSize = 11.5.sp
                    )
                    Text(
                        text = tr("点按重试", "Tap to retry"),
                        color = colors.blueAccent,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Medium
                    )
                }
            }
            model != null -> {
                if (!imageLoaded) {
                    Box(modifier = Modifier.fillMaxSize().background(colors.bgSurface2))
                }
                AsyncImage(
                    model = model,
                    contentDescription = ref.resolvedName,
                    contentScale = ContentScale.Crop,
                    onSuccess = { state ->
                        imageLoaded = true
                        val w = state.result.image.width
                        val h = state.result.image.height
                        if (w > 0 && h > 0) {
                            onIntrinsicAspectRatio?.invoke(w.toFloat() / h.toFloat())
                        }
                    },
                    onError = {
                        val failedSrc = resolvedSource.orEmpty()
                        val isStreamEndpoint = failedSrc.contains("/local/attachments/stream")
                        if (!triedRpcFallback && isStreamEndpoint) {
                            val hostKey = repository.api.currentGatewayUrl()?.trimEnd('/').orEmpty()
                            if (hostKey.isNotEmpty()) {
                                imageStreamUnsupportedHosts.add(hostKey)
                            }
                            ref.resolvedPath?.let { resolvedImageSourceCache.remove("$agentId|$it") }
                            resolvedSource = null
                            streamHeaders = emptyMap()
                            resolveDone = false
                            triedRpcFallback = true
                        } else {
                            imageDecodeError = true
                        }
                    },
                    modifier = Modifier.fillMaxSize()
                )
            }
            else -> {
                Box(modifier = Modifier.fillMaxSize().background(colors.bgSurface2))
            }
        }
    }
}
