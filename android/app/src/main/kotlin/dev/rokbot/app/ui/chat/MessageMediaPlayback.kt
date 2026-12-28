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

@androidx.annotation.OptIn(UnstableApi::class)
internal fun createStreamingExoPlayer(
    context: Context,
    uri: Uri,
    headers: Map<String, String>,
    customCacheKey: String? = null,
    apiService: HostApiService? = null
): ExoPlayer {
    val scheme = uri.scheme.orEmpty().lowercase()
    val mediaItem = MediaItem.Builder()
        .setUri(uri)
        .apply {
            if (!customCacheKey.isNullOrBlank()) {
                setCustomCacheKey(customCacheKey)
            }
        }
        .build()
    return when {
        scheme == "http" || scheme == "https" -> {
            val httpFactory = DefaultHttpDataSource.Factory()
                .setAllowCrossProtocolRedirects(true)
                .apply {
                    if (headers.isNotEmpty()) setDefaultRequestProperties(headers)
                }
            val dataSourceFactory = runCatching {
                CacheDataSource.Factory()
                    .setCache(MediaDiskCache.getVideoCache(context))
                    .setUpstreamDataSourceFactory(httpFactory)
                    .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR)
            }.getOrElse { httpFactory }
            ExoPlayer.Builder(context)
                .setMediaSourceFactory(DefaultMediaSourceFactory(dataSourceFactory))
                .build()
                .apply {
                    setMediaItem(mediaItem)
                    prepare()
                }
        }
        scheme == AttachmentChunkDataSource.SCHEME && apiService != null -> {
            val chunkFactory = AttachmentChunkDataSource.Factory(apiService)
            val dataSourceFactory = runCatching {
                CacheDataSource.Factory()
                    .setCache(MediaDiskCache.getVideoCache(context))
                    .setUpstreamDataSourceFactory(chunkFactory)
                    .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR)
            }.getOrElse { chunkFactory }
            ExoPlayer.Builder(context)
                .setMediaSourceFactory(DefaultMediaSourceFactory(dataSourceFactory))
                .build()
                .apply {
                    setMediaItem(mediaItem)
                    prepare()
                }
        }
        else -> {
            ExoPlayer.Builder(context).build().apply {
                setMediaItem(mediaItem)
                prepare()
            }
        }
    }
}

internal fun formatDurationSeconds(ms: Long): String {
    val totalSec = (ms.coerceAtLeast(0L) / 1000L).toInt()
    val m = totalSec / 60
    val s = totalSec % 60
    return "$m:${s.toString().padStart(2, '0')}"
}

internal fun formatAttachmentBytes(bytes: Long): String {
    if (bytes < 1024L) return "$bytes B"
    val kb = bytes / 1024.0
    if (kb < 1024.0) return String.format("%.1f KB", kb)
    val mb = kb / 1024.0
    return String.format("%.1f MB", mb)
}

internal val videoPosterMemoryCache = object : LruCache<String, Bitmap>(64) {}

internal suspend fun loadVideoPosterThumbnail(
    context: Context,
    ref: AttachmentRef,
    agentId: String,
    repository: ChatRepository
): ImageBitmap? = withContext(Dispatchers.IO) {
    val path = ref.resolvedPath?.takeIf { it.isNotBlank() } ?: return@withContext null
    val hostKey = repository.api.currentHostStorageKey()
    val stablePosterKey = MediaDiskCache.stableMediaCacheKey(hostKey, agentId, path, "poster")
    val cacheKey = "$agentId|$path"
    videoPosterMemoryCache.get(stablePosterKey)?.let { return@withContext it.asImageBitmap() }

    MediaDiskCache.peekPosterFile(context, stablePosterKey)?.let { persisted ->
        val decoded = runCatching { decodeSampledBitmapFile(persisted.absolutePath, 720) }.getOrNull()
        if (decoded != null) {
            videoPosterMemoryCache.put(stablePosterKey, decoded)
            return@withContext decoded.asImageBitmap()
        }
    }

    val diskCacheFile = File(context.cacheDir, "video_poster_${cacheKey.hashCode()}.jpg")
    if (diskCacheFile.exists() && diskCacheFile.length() > 0L) {
        val decoded = runCatching { decodeSampledBitmapFile(diskCacheFile.absolutePath, 720) }.getOrNull()
        if (decoded != null) {
            videoPosterMemoryCache.put(stablePosterKey, decoded)
            MediaDiskCache.putPosterBitmap(context, stablePosterKey, decoded)
            return@withContext decoded.asImageBitmap()
        }
    }

    fun extractFromRetriever(configure: (MediaMetadataRetriever) -> Unit): Bitmap? {
        val retriever = MediaMetadataRetriever()
        return try {
            configure(retriever)
            retriever.getFrameAtTime(100_000L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                ?: retriever.getFrameAtTime(0L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                ?: retriever.frameAtTime
        } catch (_: Throwable) {
            null
        } finally {
            runCatching { retriever.release() }
        }
    }

    var rawBitmap: Bitmap? = when {
        path.startsWith("content://", true) || isExistingLocalFileUri(path) -> {
            extractFromRetriever { it.setDataSource(context, Uri.parse(path)) }
        }
        File(path).exists() && File(path).canRead() -> {
            extractFromRetriever { it.setDataSource(path) }
        }
        else -> {
            val strippedPath = stripFileSchemePath(path)
            val spec = runCatching { repository.api.attachmentStreamSpec(agentId, strippedPath) }.getOrNull()
            var bmp = if (spec != null) {
                extractFromRetriever { it.setDataSource(spec.url, spec.headers) }
            } else {
                null
            }
            if (bmp == null) {
                // Fallback for local/stream endpoints where MediaMetadataRetriever HTTP range seek fails
                // or Legacy Host lacks /local/attachments/stream (stream via readAttachmentChunk RPC).
                val safeName = ref.resolvedName.replace(Regex("[^A-Za-z0-9._-]"), "_").ifBlank { "video.mp4" }
                val mediaCache = File(context.cacheDir, "video_src_${cacheKey.hashCode()}_$safeName")
                val hasFile = (mediaCache.exists() && mediaCache.length() > 0L) ||
                    (spec != null && runCatching { repository.api.downloadStreamToFile(spec, mediaCache) }.getOrDefault(false)) ||
                    (repository.api.downloadAttachmentChunksToFile(agentId, path, mediaCache) != null)
                if (hasFile && mediaCache.exists() && mediaCache.length() > 0L) {
                    bmp = extractFromRetriever { it.setDataSource(mediaCache.absolutePath) }
                }
            }
            bmp
        }
    }

    val raw = rawBitmap ?: return@withContext null
    val maxDim = max(raw.width, raw.height)
    val scaled = if (maxDim > 720) {
        val scale = 720f / maxDim.toFloat()
        val w = max(1, (raw.width * scale).roundToInt())
        val h = max(1, (raw.height * scale).roundToInt())
        Bitmap.createScaledBitmap(raw, w, h, true).also {
            if (it !== raw) raw.recycle()
        }
    } else {
        raw
    }

    MediaDiskCache.putPosterBitmap(context, stablePosterKey, scaled)
    videoPosterMemoryCache.put(stablePosterKey, scaled)
    scaled.asImageBitmap()
}

internal suspend fun resolvePlaybackSpec(
    context: Context,
    ref: AttachmentRef,
    agentId: String,
    repository: ChatRepository,
    forceChunkDownload: Boolean = false
): Pair<Uri, Map<String, String>>? {
    val p = ref.resolvedPath?.takeIf { it.isNotBlank() } ?: return null
    if (p.startsWith("content://", true) || isExistingLocalFileUri(p)) {
        return Uri.parse(p) to emptyMap()
    }
    val localPath = stripFileSchemePath(p)
    val localFile = File(localPath)
    if (localFile.exists() && localFile.isFile && localFile.canRead()) {
        return Uri.fromFile(localFile) to emptyMap()
    }
    val safeName = ref.resolvedName.replace(Regex("[^A-Za-z0-9._-]"), "_").ifBlank { "media.mp4" }
    val cachedFile = File(context.cacheDir, "media_${localPath.hashCode()}_$safeName")
    if (cachedFile.exists() && cachedFile.length() > 0L) {
        return Uri.fromFile(cachedFile) to emptyMap()
    }
    if (!forceChunkDownload) {
        val spec = repository.api.attachmentStreamSpec(agentId, localPath)
        if (spec != null) {
            return Uri.parse(spec.url) to spec.headers
        }
        // Stream chunk-by-chunk via ExoPlayer AttachmentChunkDataSource + SimpleCache
        // so Legacy Host videos play immediately without waiting for full download.
        return AttachmentChunkDataSource.buildUri(agentId, p) to emptyMap()
    }
    val mime = repository.api.downloadAttachmentChunksToFile(agentId, p, cachedFile)
    if (mime != null && cachedFile.exists() && cachedFile.length() > 0L) {
        return Uri.fromFile(cachedFile) to emptyMap()
    }
    return null
}

internal suspend fun exportAttachmentToMediaStoreOrShare(
    context: Context,
    ref: AttachmentRef,
    agentId: String,
    repository: ChatRepository,
    saveToGallery: Boolean
): Boolean {
    val p = ref.resolvedPath ?: return false
    val mime = ref.resolvedMime?.takeIf { it.isNotBlank() } ?: inferMimeFromExtension(ref.resolvedName)
    val safeName = ref.resolvedName.replace(Regex("[^A-Za-z0-9._-]"), "_").ifBlank { "attachment.bin" }
    val shareDir = File(context.cacheDir, "shared_media").apply { mkdirs() }
    val tempFile = File(shareDir, "export_${p.hashCode()}_$safeName")
    val downloaded = withContext(Dispatchers.IO) {
        if (tempFile.exists() && tempFile.length() > 0L) {
            true
        } else if (p.startsWith("content://", true)) {
            runCatching {
                context.contentResolver.openInputStream(Uri.parse(p))?.use { input ->
                    FileOutputStream(tempFile).use { out -> input.copyTo(out) }
                }
                tempFile.exists() && tempFile.length() > 0L
            }.getOrDefault(false)
        } else {
            val localFile = resolveLocalDeviceFile(p)
            if (localFile != null) {
                runCatching {
                    localFile.copyTo(tempFile, overwrite = true)
                    tempFile.exists() && tempFile.length() > 0L
                }.getOrDefault(false)
            } else {
                val strippedPath = stripFileSchemePath(p)
                val spec = repository.api.attachmentStreamSpec(agentId, strippedPath, download = true)
                if (spec != null && repository.api.downloadStreamToFile(spec, tempFile)) {
                    true
                } else if (repository.api.downloadAttachmentChunksToFile(agentId, p, tempFile) != null) {
                    true
                } else {
                    runCatching {
                        val (bytes, _) = repository.api.readAttachmentBytes(agentId, p)
                        tempFile.writeBytes(bytes)
                        true
                    }.getOrDefault(false)
                }
            }
        }
    }
    if (!downloaded || !tempFile.exists()) return false
    if (saveToGallery) {
        val bytes = withContext(Dispatchers.IO) { tempFile.readBytes() }
        return saveMediaBytesToDevice(context, bytes, ref.resolvedName, mime)
    }
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", tempFile)
    val intent = Intent(Intent.ACTION_SEND).apply {
        type = mime
        putExtra(Intent.EXTRA_STREAM, uri)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    context.startActivity(Intent.createChooser(intent, ref.resolvedName))
    return true
}

internal suspend fun openAttachmentExternally(
    context: Context,
    ref: AttachmentRef,
    agentId: String,
    repository: ChatRepository
): Boolean {
    val p = ref.resolvedPath ?: return false
    val mime = ref.resolvedMime?.takeIf { it.isNotBlank() } ?: inferMimeFromExtension(ref.resolvedName)
    val safeName = ref.resolvedName.replace(Regex("[^A-Za-z0-9._-]"), "_").ifBlank { "attachment.bin" }
    val shareDir = File(context.cacheDir, "shared_media").apply { mkdirs() }
    val tempFile = File(shareDir, "open_${p.hashCode()}_$safeName")
    val downloaded = withContext(Dispatchers.IO) {
        if (tempFile.exists() && tempFile.length() > 0L) {
            true
        } else if (p.startsWith("content://", true)) {
            runCatching {
                context.contentResolver.openInputStream(Uri.parse(p))?.use { input ->
                    FileOutputStream(tempFile).use { out -> input.copyTo(out) }
                }
                tempFile.exists() && tempFile.length() > 0L
            }.getOrDefault(false)
        } else {
            val localFile = resolveLocalDeviceFile(p)
            if (localFile != null) {
                runCatching {
                    localFile.copyTo(tempFile, overwrite = true)
                    tempFile.exists() && tempFile.length() > 0L
                }.getOrDefault(false)
            } else {
                val strippedPath = stripFileSchemePath(p)
                val spec = repository.api.attachmentStreamSpec(agentId, strippedPath, download = true)
                if (spec != null && repository.api.downloadStreamToFile(spec, tempFile)) {
                    true
                } else if (repository.api.downloadAttachmentChunksToFile(agentId, p, tempFile) != null) {
                    true
                } else {
                    runCatching {
                        val (bytes, _) = repository.api.readAttachmentBytes(agentId, p)
                        tempFile.writeBytes(bytes)
                        true
                    }.getOrDefault(false)
                }
            }
        }
    }
    if (!downloaded || !tempFile.exists()) return false
    return runCatching {
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", tempFile)
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, mime)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(Intent.createChooser(intent, ref.resolvedName))
        true
    }.getOrDefault(false)
}

internal fun inferMimeFromExtension(name: String): String {
    val ext = name.substringAfterLast('.', "").lowercase()
    return when (ext) {
        "mp4", "m4v" -> "video/mp4"
        "mov" -> "video/quicktime"
        "webm" -> "video/webm"
        "mp3" -> "audio/mpeg"
        "m4a" -> "audio/mp4"
        "wav" -> "audio/wav"
        "ogg" -> "audio/ogg"
        "aac" -> "audio/aac"
        "pdf" -> "application/pdf"
        "html", "htm", "xhtml" -> "text/html"
        "css" -> "text/css"
        "js", "mjs" -> "application/javascript"
        "svg" -> "image/svg+xml"
        "csv" -> "text/csv"
        "tsv" -> "text/tab-separated-values"
        "xml" -> "application/xml"
        "doc" -> "application/msword"
        "docx" -> "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        "xls" -> "application/vnd.ms-excel"
        "xlsx" -> "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        "ppt" -> "application/vnd.ms-powerpoint"
        "pptx" -> "application/vnd.openxmlformats-officedocument.presentationml.presentation"
        "txt", "log" -> "text/plain"
        "md", "markdown" -> "text/markdown"
        "json" -> "application/json"
        "zip" -> "application/zip"
        "png" -> "image/png"
        "jpg", "jpeg" -> "image/jpeg"
        "webp" -> "image/webp"
        "gif" -> "image/gif"
        else -> "application/octet-stream"
    }
}

@Composable
internal fun StreamingVideoAttachmentCard(
    ref: AttachmentRef,
    agentId: String,
    repository: ChatRepository
) {
    val context = LocalContext.current
    val colors = RokBotPalette
    val isZh = LocalIsChinese.current
    val haptics = rememberRokBotHaptics()
    val scope = rememberCoroutineScope()
    val scrollingState = LocalChatListScrollingState.current
    val hostStorageKey = remember(repository) { repository.api.currentHostStorageKey() }
    val stablePosterKey = remember(hostStorageKey, agentId, ref.resolvedPath) {
        ref.resolvedPath?.takeIf { it.isNotBlank() }?.let {
            MediaDiskCache.stableMediaCacheKey(hostStorageKey, agentId, it, "poster")
        }.orEmpty()
    }
    val stableVideoCacheKey = remember(hostStorageKey, agentId, ref.resolvedPath) {
        ref.resolvedPath?.takeIf { it.isNotBlank() }?.let {
            MediaDiskCache.stableMediaCacheKey(hostStorageKey, agentId, it, "video")
        }
    }
    var posterBitmap by remember(stablePosterKey) {
        val mem = if (stablePosterKey.isNotEmpty()) videoPosterMemoryCache.get(stablePosterKey)?.asImageBitmap() else null
        mutableStateOf(mem)
    }
    var durationMs by remember(ref.resolvedPath, ref.resolvedDurationMs) {
        mutableLongStateOf(ref.resolvedDurationMs ?: 0L)
    }
    var lightboxItem by remember(ref.resolvedPath) { mutableStateOf<MediaLightboxItem?>(null) }
    var loading by remember(ref.resolvedPath) { mutableStateOf(false) }
    var showVideoMenu by remember { mutableStateOf(false) }

    fun launchVideoPlayback() {
        if (loading) return
        loading = true
        scope.launch {
            val spec = resolvePlaybackSpec(context, ref, agentId, repository)
            loading = false
            if (spec != null) {
                val primaryScheme = spec.first.scheme.orEmpty().lowercase()
                val rawPath = ref.resolvedPath
                val chunkFallback: (suspend () -> Pair<String, Map<String, String>>?)? =
                    if (!rawPath.isNullOrBlank() && (primaryScheme == "http" || primaryScheme == "https")) {
                        { AttachmentChunkDataSource.buildUri(agentId, rawPath).toString() to emptyMap() }
                    } else {
                        null
                    }
                lightboxItem = MediaLightboxItem(
                    source = spec.first.toString(),
                    name = ref.resolvedName,
                    mimeType = ref.resolvedMime ?: inferMimeFromExtension(ref.resolvedName),
                    headers = spec.second,
                    isVideo = true,
                    durationMs = durationMs.takeIf { it > 0L },
                    attachmentKey = stableVideoCacheKey,
                    rawPath = rawPath,
                    fallbackResolver = chunkFallback,
                    lazyResolver = {
                        resolvePlaybackSpec(context, ref, agentId, repository, forceChunkDownload = true)?.let { (uri, hdrs) ->
                            uri.toString() to hdrs
                        }
                    }
                )
            } else {
                Toast.makeText(context, if (isZh) "无法播放视频" else "Unable to play video", Toast.LENGTH_SHORT).show()
            }
        }
    }

    val explicitVideoRatio = remember(ref.width, ref.height) {
        if (ref.width != null && ref.height != null && ref.width > 0 && ref.height > 0) {
            (ref.width.toFloat() / ref.height.toFloat()).coerceIn(0.55f, 2.4f)
        } else null
    }
    var cachedVideoRatio by remember(stablePosterKey) {
        mutableStateOf(
            explicitVideoRatio ?: if (stablePosterKey.isNotEmpty()) {
                synchronized(videoAspectRatioCache) { videoAspectRatioCache.get(stablePosterKey) }
            } else null
        )
    }
    LaunchedEffect(ref.resolvedPath, agentId) {
        if (posterBitmap == null && Snapshot.withoutReadObservation { scrollingState.value }) {
            awaitChatScrollSettled(scrollingState, settleMs = 100L)
        }
        if (posterBitmap == null) {
            val loadedPoster = loadVideoPosterThumbnail(context, ref, agentId, repository)
            if (loadedPoster != null) {
                val r = if (loadedPoster.width > 0 && loadedPoster.height > 0) {
                    (loadedPoster.width.toFloat() / loadedPoster.height.toFloat()).coerceIn(0.55f, 2.4f)
                } else null
                if (r != null && stablePosterKey.isNotEmpty()) {
                    synchronized(videoAspectRatioCache) { videoAspectRatioCache.put(stablePosterKey, r) }
                }
                posterBitmap = loadedPoster
                if (explicitVideoRatio == null && r != null) {
                    awaitChatScrollSettled(scrollingState, settleMs = 60L)
                    cachedVideoRatio = r
                }
            }
        }
        if (durationMs <= 0L && !ref.resolvedPath.isNullOrBlank()) {
            if (Snapshot.withoutReadObservation { scrollingState.value }) {
                awaitChatScrollSettled(scrollingState, settleMs = 100L)
            }
            val probed = withContext(Dispatchers.IO) {
                val r = MediaMetadataRetriever()
                try {
                    val p = ref.resolvedPath!!
                    when {
                        p.startsWith("content://", true) || isExistingLocalFileUri(p) ->
                            r.setDataSource(context, Uri.parse(p))
                        File(p).exists() && File(p).canRead() ->
                            r.setDataSource(p)
                        else -> {
                            val strippedPath = stripFileSchemePath(p)
                            val spec = runCatching { repository.api.attachmentStreamSpec(agentId, strippedPath) }.getOrNull()
                            if (spec != null) r.setDataSource(spec.url, spec.headers)
                        }
                    }
                    r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
                } catch (_: Throwable) {
                    0L
                } finally {
                    runCatching { r.release() }
                }
            }
            if (probed > 0L) durationMs = probed
        }
    }

    val aspectRatio = explicitVideoRatio ?: cachedVideoRatio ?: 1.4f // 280x200 fallback aspect
    val interactionSource = remember { MutableInteractionSource() }
    val pressed by interactionSource.collectIsPressedAsState()

    Box(
        modifier = Modifier
            .widthIn(max = 280.dp)
            .heightIn(max = 360.dp)
            .aspectRatio(aspectRatio, matchHeightConstraintsFirst = false)
            .clip(RoundedCornerShape(16.dp))
            .background(Color.Black)
            .combinedClickable(
                interactionSource = interactionSource,
                indication = null,
                onClick = {
                    if (loading) return@combinedClickable
                    haptics.tick()
                    launchVideoPlayback()
                },
                onLongClick = {
                    haptics.lightClick()
                    showVideoMenu = true
                }
            ),
        contentAlignment = Alignment.Center
    ) {
        posterBitmap?.let { poster ->
            Image(
                bitmap = poster,
                contentDescription = ref.resolvedName,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize()
            )
        }
        // Centered 56.dp play circle (rgba(0,0,0,0.45 -> 0.65))
        Box(
            modifier = Modifier
                .size(56.dp)
                .clip(CircleShape)
                .background(
                    Color.Black.copy(alpha = if (pressed) 0.65f else 0.45f)
                )
                .border(1.dp, Color.White.copy(alpha = 0.28f), CircleShape),
            contentAlignment = Alignment.Center
        ) {
            if (loading) {
                CircularProgressIndicator(
                    color = Color.White,
                    strokeWidth = 2.dp,
                    modifier = Modifier.size(22.dp)
                )
            } else {
                Icon(
                    imageVector = Icons.Rounded.PlayArrow,
                    contentDescription = tr("播放视频", "Play video"),
                    tint = Color.White,
                    modifier = Modifier.size(30.dp)
                )
            }
        }
        // Bottom-left 6.dp VideoDurationPill
        if (durationMs > 0L) {
            Surface(
                shape = RoundedCornerShape(RokBotRadius.pill),
                color = Color.Black.copy(alpha = 0.45f),
                modifier = Modifier
                    .align(Alignment.BottomStart)
                    .padding(6.dp)
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(3.dp),
                    modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                ) {
                    Icon(
                        imageVector = Icons.Rounded.PlayArrow,
                        contentDescription = null,
                        tint = Color.White,
                        modifier = Modifier.size(10.dp)
                    )
                    Text(
                        text = formatDurationSeconds(durationMs),
                        color = Color.White,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Medium,
                        style = TextStyle(fontFeatureSettings = "tnum")
                    )
                }
            }
        }
    }

    lightboxItem?.let { item ->
        MediaLightboxDialog(
            images = listOf(item),
            initialIndex = 0,
            onDismiss = { lightboxItem = null }
        )
    }

    if (showVideoMenu) {
        ModalBottomSheet(
            onDismissRequest = { showVideoMenu = false },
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
                Text(
                    text = ref.resolvedName,
                    color = colors.textPrimary,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.MiddleEllipsis,
                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 8.dp)
                )
                HorizontalDivider(thickness = RokBotSize.divider, color = colors.borderSubtle)
                Spacer(Modifier.height(2.dp))
                AttachmentActionSheetRow(
                    icon = Icons.Rounded.PlayArrow,
                    label = tr("播放视频", "Play video"),
                    onClick = {
                        haptics.tick()
                        showVideoMenu = false
                        launchVideoPlayback()
                    }
                )
                AttachmentActionSheetRow(
                    icon = Icons.Rounded.Download,
                    label = tr("保存到相册", "Save to gallery"),
                    onClick = {
                        haptics.confirm()
                        showVideoMenu = false
                        scope.launch {
                            val ok = exportAttachmentToMediaStoreOrShare(context, ref, agentId, repository, saveToGallery = true)
                            Toast.makeText(
                                context,
                                if (ok) {
                                    if (isZh) "已保存到相册" else "Saved to gallery"
                                } else {
                                    if (isZh) "保存失败" else "Save failed"
                                },
                                Toast.LENGTH_SHORT
                            ).show()
                        }
                    }
                )
                AttachmentActionSheetRow(
                    icon = Icons.Rounded.Share,
                    label = tr("分享视频", "Share video"),
                    onClick = {
                        haptics.tick()
                        showVideoMenu = false
                        scope.launch {
                            val ok = exportAttachmentToMediaStoreOrShare(context, ref, agentId, repository, saveToGallery = false)
                            if (!ok) {
                                Toast.makeText(context, if (isZh) "无法分享此视频" else "Unable to share video", Toast.LENGTH_SHORT).show()
                            }
                        }
                    }
                )
                AttachmentActionSheetRow(
                    icon = Icons.Rounded.ContentCopy,
                    label = tr("复制文件名", "Copy filename"),
                    onClick = {
                        haptics.confirm()
                        showVideoMenu = false
                        copyToClipboard(context, ref.resolvedName)
                        Toast.makeText(context, if (isZh) "已复制文件名" else "Filename copied", Toast.LENGTH_SHORT).show()
                    }
                )
                Spacer(Modifier.height(10.dp))
            }
        }
    }
}
