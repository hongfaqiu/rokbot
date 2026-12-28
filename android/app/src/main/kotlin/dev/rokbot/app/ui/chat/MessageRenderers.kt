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

data class LinkLiftResult(
    val displayContent: String,
    val urls: List<String>,
    val omitEmptyBubble: Boolean
)

internal val linkLiftCache = object : LruCache<String, Pair<String, LinkLiftResult>>(512) {}
internal val canvasLinkRefsCache = object : LruCache<String, Pair<String, List<CanvasLinkRef>>>(512) {}
internal val imageAspectRatioCache = object : LruCache<String, Float>(512) {}
internal val videoAspectRatioCache = object : LruCache<String, Float>(128) {}
internal val canvasPreviewCache = object : LruCache<String, Pair<String?, String?>>(32) {}

internal fun peekCachedImageAspectRatio(key: String): Float? =
    synchronized(imageAspectRatioCache) { imageAspectRatioCache.get(key) }

internal fun putCachedImageAspectRatio(key: String, ratio: Float) {
    if (!ratio.isFinite() || ratio <= 0f) return
    synchronized(imageAspectRatioCache) { imageAspectRatioCache.put(key, ratio) }
}

/**
 * Strips a trailing external URL from [raw] when link preview cards will render below,
 * and signals [omitEmptyBubble] when the message is a lone link.
 */
fun applyLinkLift(raw: String, isStreaming: Boolean): LinkLiftResult {
    if (isStreaming || raw.isBlank() || (!raw.contains("http://") && !raw.contains("https://"))) {
        return LinkLiftResult(displayContent = raw, urls = emptyList(), omitEmptyBubble = false)
    }
    val cacheKey = if (raw.length <= 16_000) "${raw.length}:${raw.hashCode()}" else null
    if (cacheKey != null) {
        val hit = synchronized(linkLiftCache) { linkLiftCache.get(cacheKey) }
        if (hit != null && hit.first == raw) return hit.second
    }
    val urls = extractExternalUrls(raw, maxCount = 3)
    val result = if (urls.isEmpty()) {
        LinkLiftResult(displayContent = raw, urls = emptyList(), omitEmptyBubble = false)
    } else {
        val trimmed = raw.trimEnd()
        val lastUrl = urls.last()
        val mdSelfLink = "[$lastUrl]($lastUrl)"
        val stripped = when {
            trimmed.endsWith(mdSelfLink) -> trimmed.removeSuffix(mdSelfLink).trimEnd()
            trimmed.endsWith("<$lastUrl>") -> trimmed.removeSuffix("<$lastUrl>").trimEnd()
            trimmed.endsWith(lastUrl) -> trimmed.removeSuffix(lastUrl).trimEnd()
            else -> trimmed
        }
        LinkLiftResult(
            displayContent = stripped,
            urls = urls,
            omitEmptyBubble = stripped.isBlank()
        )
    }
    if (cacheKey != null) {
        synchronized(linkLiftCache) { linkLiftCache.put(cacheKey, raw to result) }
    }
    return result
}

/**
 * Computes continuous asymmetric bubble corners:
 * 20.dp outer corners, 8.dp tucked inner corners along the sender edge for multi-message runs.
 */
fun computeBubbleShape(
    isUser: Boolean,
    isSameRunAsPrev: Boolean,
    isSameRunAsNext: Boolean
): RoundedCornerShape {
    val outer = 20.dp
    val tucked = 8.dp
    return if (isUser) {
        RoundedCornerShape(
            topStart = outer,
            bottomStart = outer,
            topEnd = if (isSameRunAsPrev) tucked else outer,
            bottomEnd = if (isSameRunAsNext) tucked else outer
        )
    } else {
        RoundedCornerShape(
            topEnd = outer,
            bottomEnd = outer,
            topStart = if (isSameRunAsPrev) tucked else outer,
            bottomStart = if (isSameRunAsNext) tucked else outer
        )
    }
}

@Immutable
data class AgentCommPeer(
    val isFrom: Boolean,
    val peerId: String,
    val peerAgent: AgentSummary?,
    val peerName: String
)

data class CanvasLinkRef(
    val canvasId: String,
    val rawUrl: String
)

internal val CANVAS_DEEP_LINK_REGEX = Regex(
    """(?:(?:rokbot|rokbot)://(?:app/v\d+/)?canvas/|canvas://)([A-Za-z0-9][A-Za-z0-9_-]{5,63})""",
    RegexOption.IGNORE_CASE
)
internal val CANVAS_HTTP_LINK_REGEX = Regex(
    """(?:https?://[^\s<>()\[\]"']+)?/canvas/app/([A-Za-z0-9][A-Za-z0-9_-]{5,63})""",
    RegexOption.IGNORE_CASE
)

fun extractCanvasLinkRefs(raw: String, maxCount: Int = 2): List<CanvasLinkRef> {
    if (raw.isBlank() || (!raw.contains("canvas", ignoreCase = true))) return emptyList()
    val cacheKey = if (maxCount == 2 && raw.length <= 16_000) "${raw.length}:${raw.hashCode()}" else null
    if (cacheKey != null) {
        val hit = synchronized(canvasLinkRefsCache) { canvasLinkRefsCache.get(cacheKey) }
        if (hit != null && hit.first == raw) return hit.second
    }
    val seen = LinkedHashSet<String>()
    val out = mutableListOf<CanvasLinkRef>()
    for (m in CANVAS_DEEP_LINK_REGEX.findAll(raw)) {
        val id = m.groupValues[1].lowercase()
        if (seen.add(id)) {
            out.add(CanvasLinkRef(id, m.value))
            if (out.size >= maxCount) break
        }
    }
    if (out.size < maxCount) {
        for (m in CANVAS_HTTP_LINK_REGEX.findAll(raw)) {
            val id = m.groupValues[1].lowercase()
            if (seen.add(id)) {
                out.add(CanvasLinkRef(id, m.value))
                if (out.size >= maxCount) break
            }
        }
    }
    if (cacheKey != null) {
        synchronized(canvasLinkRefsCache) { canvasLinkRefsCache.put(cacheKey, raw to out) }
    }
    return out
}

@Composable
fun MessageBubbleView(
    item: NormalizedChatItem.MessageBubble,
    agentId: String,
    gatewayUrl: String?,
    repository: ChatRepository,
    showGroupAuthor: Boolean,
    onRetry: () -> Unit,
    onOpenImage: (String) -> Unit,
    onOpenImageGallery: ((List<MediaLightboxItem>, Int) -> Unit)? = null,
    currentUserId: String = "",
    onToggleReaction: ((String) -> Unit)? = null,
    bubbleModifier: Modifier = Modifier,
    allAgents: List<AgentSummary> = emptyList(),
    isGroupChat: Boolean = false,
    quotedPreview: String? = null,
    quotedAuthor: String? = null,
    onClickQuote: (() -> Unit)? = null,
    onClickGroupMember: ((AgentSummary?, String) -> Unit)? = null,
    onClickBotChip: ((AgentSummary) -> Unit)? = null,
    onClickAgentAttribution: ((peerAgentId: String, peerAgent: AgentSummary?, peerName: String) -> Unit)? = null,
    onOpenVoiceMemoTranscript: ((AttachmentRef, String?) -> Unit)? = null,
    isSameRunAsPrev: Boolean = false,
    isSameRunAsNext: Boolean = false,
    showLinkPreviews: Boolean = true,
    attributionPeersOverride: List<AgentCommPeer>? = null,
    suppressAttribution: Boolean = false,
    isLiftPreview: Boolean = false
) {
    val colors = RokBotPalette
    val sand = RokBotSandTokens
    val botTint = LocalBotTint.current
    val findHighlights = LocalChatFindHighlights.current

    val speakerBot = remember(item.author?.id, item.senderName, allAgents, isGroupChat, item.isUser) {
        if (!isGroupChat || item.isUser) null
        else {
            val aid = item.author?.id?.takeIf { it.isNotBlank() }
            (if (aid != null) allAgents.find { it.id == aid } else null)
                ?: item.senderName?.takeIf { it.isNotBlank() }?.let { sn ->
                    allAgents.find { it.name.equals(sn, ignoreCase = true) }
                }
        }
    }
    val authorDisplayName = remember(item.author?.name, item.senderName, speakerBot) {
        speakerBot?.name?.takeIf { it.isNotBlank() }
            ?: item.senderName?.takeIf { it.isNotBlank() }
            ?: item.author?.name?.takeIf { it.isNotBlank() }
    }

    val sendingAlpha = if (item.localStatus == "queued") 0.65f else 1f
    val bubbleShape = remember(item.isUser, isSameRunAsPrev, isSameRunAsNext) {
        computeBubbleShape(item.isUser, isSameRunAsPrev, isSameRunAsNext)
    }

    // Inter-Bot attribution target (fromAgent takes precedence, else toAgent)
    val attributionInfo = remember(item.fromAgent, item.fromAgentName, item.toAgent, item.senderName, allAgents) {
        val fromRef = item.fromAgent
        val toRef = item.toAgent
        when {
            fromRef != null && fromRef.id.isNotBlank() -> {
                val peer = allAgents.find { it.id == fromRef.id }
                val name = peer?.name?.takeIf { it.isNotBlank() }
                    ?: item.fromAgentName?.takeIf { it.isNotBlank() }
                    ?: item.senderName?.takeIf { it.isNotBlank() }
                    ?: fromRef.id
                Triple(true, fromRef.id, peer to name)
            }
            toRef != null && toRef.id.isNotBlank() -> {
                val peer = allAgents.find { it.id == toRef.id }
                val name = peer?.name?.takeIf { it.isNotBlank() } ?: toRef.id
                Triple(false, toRef.id, peer to name)
            }
            else -> null
        }
    }

    AuthorTintScope(speakerAgent = speakerBot, enabled = isGroupChat && !item.isUser && speakerBot != null) {
        val authorTint = LocalAuthorTint.current
        val bubbleColor = when {
            item.isUser && botTint.enabled -> botTint.strong
            item.isUser -> colors.userBubble
            else -> colors.assistantBubble
        }
        val textColor = when {
            item.isUser && botTint.enabled -> botTint.onSolid
            item.isUser -> colors.userBubbleText
            else -> colors.assistantBubbleText
        }

        Column(
            modifier = Modifier.fillMaxWidth(),
            horizontalAlignment = if (item.isUser) Alignment.End else Alignment.Start
        ) {
            // Inter-bot attribution is rendered solely as centered ChatRowModel.AgentCommRow rows
            // in ChatScreen (no bubble under attribution). Only keep override fallback for previews.
            if (!isLiftPreview && !suppressAttribution && attributionPeersOverride != null && attributionPeersOverride.isNotEmpty()) {
                AgentCommEventRow(
                    peers = attributionPeersOverride,
                    allAgents = allAgents,
                    gatewayUrl = gatewayUrl,
                    onClick = onClickAgentAttribution?.let { cb ->
                        {
                            val primary = attributionPeersOverride.first()
                            cb(primary.peerId, primary.peerAgent, primary.peerName)
                        }
                    }
                )
            }

            // Avatar + muted / author-tinted sender name ONLY on first bubble of run (`!isSameRunAsPrev`)
            val shouldRenderAuthorName = !isLiftPreview && showGroupAuthor && !isSameRunAsPrev && !item.isUser && !authorDisplayName.isNullOrBlank()
            if (shouldRenderAuthorName) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier
                        .padding(start = 2.dp, bottom = 4.dp)
                        .then(
                            if (onClickGroupMember != null) {
                                Modifier.clickable { onClickGroupMember(speakerBot, authorDisplayName!!) }
                            } else Modifier
                        )
                ) {
                    Box(modifier = Modifier.clip(CircleShape)) {
                        if (speakerBot != null) {
                            AgentAvatar(
                                agent = speakerBot,
                                allAgents = allAgents,
                                gatewayUrl = gatewayUrl,
                                size = 20.dp,
                                showRunningDot = false,
                                livingState = dev.rokbot.app.ui.components.BotLivingState.IDLE
                            )
                        } else {
                            RokBotLivingAvatar(
                                id = item.author?.id?.takeIf { it.isNotBlank() } ?: authorDisplayName ?: item.entryId,
                                size = 20.dp
                            )
                        }
                    }
                    Text(
                        text = authorDisplayName!!,
                        color = authorTint?.strong ?: colors.textSecondary,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = if (item.isUser) Arrangement.End else Arrangement.Start,
                verticalAlignment = Alignment.Top
            ) {

                val hasQuote = !item.replyTo.isNullOrBlank() && !quotedPreview.isNullOrBlank()
                val hasEditedBadge = item.editedAtMs != null && item.editedAtMs > 0L
                val sanitizedContent = remember(item.content, item.isUser) {
                    if (item.isUser) item.content else TranscriptNormalizer.stripThinkingTags(item.content)
                }
                val linkLift = remember(sanitizedContent, item.isStreaming, showLinkPreviews) {
                    if (showLinkPreviews) applyLinkLift(sanitizedContent, item.isStreaming)
                    else LinkLiftResult(sanitizedContent, emptyList(), false)
                }
                val displayContent = linkLift.displayContent
                val imageAttachments = remember(item.attachments) { item.attachments.filter { isImageAttachment(it) } }
                val nonImageAttachments = remember(item.attachments) { item.attachments.filterNot { isImageAttachment(it) } }
                val hasAudioAttachment = remember(nonImageAttachments) { nonImageAttachments.any { isAudioAttachment(it) } }
                val isTextOnlyVoiceMemo = !item.isUser && item.voiceMemo && !hasAudioAttachment && displayContent.isNotBlank()
                val suppressVoiceMemoText = item.voiceMemo && (hasAudioAttachment || isTextOnlyVoiceMemo)

                val hasTextBubble = if (suppressVoiceMemoText && !hasQuote && !hasEditedBadge) {
                    false
                } else if (linkLift.omitEmptyBubble && !hasQuote && !hasEditedBadge) {
                    false
                } else if (displayContent.isBlank() && !hasQuote && !hasEditedBadge &&
                    (imageAttachments.isNotEmpty() || nonImageAttachments.isNotEmpty() || !item.isUser)
                ) {
                    false
                } else {
                    (!suppressVoiceMemoText && displayContent.isNotBlank()) || hasQuote || hasEditedBadge || item.attachments.isEmpty() || item.isStreaming
                }

                val screenWidthDp = LocalConfiguration.current.screenWidthDp.dp
                val containerMaxWidth = (screenWidthDp - 24.dp).coerceAtLeast(200.dp)
                val gutterGatedMax = (containerMaxWidth - 44.dp).coerceAtLeast(180.dp)
                val ninetyPctMax = containerMaxWidth * 0.90f
                val bubbleMaxWidth = if (isLiftPreview) containerMaxWidth else minOf(gutterGatedMax, ninetyPctMax)
                Box(
                    modifier = Modifier.fillMaxWidth()
                ) {

                    Column(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalAlignment = if (item.isUser) Alignment.End else Alignment.Start
                    ) {
                        // ReplyQuote OUTSIDE above bubble (4.dp gap, 252.dp maxWidth)
                        if (!isLiftPreview && hasQuote) {
                            ReplyQuotePill(
                                author = quotedAuthor,
                                excerpt = quotedPreview!!,
                                accentColor = if (botTint.enabled) botTint.strong else sand.blueAccent,
                                onClick = onClickQuote,
                                modifier = Modifier.widthIn(max = 252.dp)
                            )
                            Spacer(Modifier.height(4.dp))
                        }

                        // Text-only Assistant Voice Memo (Option A: renders VoiceMemoPellet even without audio file!)
                        if (isTextOnlyVoiceMemo) {
                            val textOnlyRef = remember(item.entryId, item.content) {
                                AttachmentRef(
                                    kind = "audio",
                                    fileName = "voice_memo.mp3",
                                    transcript = item.content,
                                    durationMs = estimateSpokenDurationMs(item.content)
                                )
                            }
                            Box(
                                modifier = (if (!hasTextBubble && nonImageAttachments.isEmpty() && imageAttachments.isEmpty()) bubbleModifier else Modifier)
                                    .widthIn(max = bubbleMaxWidth)
                                    .alpha(sendingAlpha)
                            ) {
                                VoiceMemoPellet(
                                    ref = textOnlyRef,
                                    agentId = agentId,
                                    repository = repository,
                                    entryId = item.entryId,
                                    transcript = item.content,
                                    initialDurationMs = textOnlyRef.durationMs,
                                    onOpenTranscript = onOpenVoiceMemoTranscript?.let { cb ->
                                        { cb(textOnlyRef, item.content) }
                                    }
                                )
                            }
                            if (hasTextBubble || nonImageAttachments.isNotEmpty()) {
                                Spacer(Modifier.height(8.dp))
                            }
                        }

                        // Non-image attachments (files, audio, video) outside above text bubble
                        if (nonImageAttachments.isNotEmpty()) {
                            Box(
                                modifier = (if (!hasTextBubble && imageAttachments.isEmpty()) bubbleModifier else Modifier)
                                    .widthIn(max = bubbleMaxWidth)
                                    .alpha(sendingAlpha)
                            ) {
                                AttachmentListSection(
                                    attachments = nonImageAttachments,
                                    agentId = agentId,
                                    gatewayUrl = gatewayUrl,
                                    repository = repository,
                                    onOpenImage = onOpenImage,
                                    onOpenImageGallery = onOpenImageGallery,
                                    entryId = item.entryId,
                                    isUser = item.isUser,
                                    isVoiceMemo = item.voiceMemo,
                                    transcriptOverride = item.content.takeIf { it.isNotBlank() },
                                    onOpenVoiceMemoTranscript = onOpenVoiceMemoTranscript
                                )
                            }
                            if (hasTextBubble) {
                                Spacer(Modifier.height(8.dp))
                            }
                        }

                        if (hasTextBubble) {
                            if (item.isUser) {
                                Surface(
                                    shape = bubbleShape,
                                    color = bubbleColor,
                                    modifier = bubbleModifier
                                        .widthIn(max = bubbleMaxWidth)
                                        .alpha(sendingAlpha)
                                ) {
                                    Column(modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp)) {
                                        if (displayContent.isNotBlank()) {
                                            val findQuery = findHighlights.query.trim()
                                            val isActiveFind = findHighlights.activeEntryId == item.entryId
                                            CollapsibleUserMessage(
                                                entryId = item.entryId,
                                                displayContent = displayContent,
                                                textColor = textColor,
                                                allAgents = allAgents,
                                                gatewayUrl = gatewayUrl,
                                                findQuery = findQuery,
                                                isActiveFindEntry = isActiveFind,
                                                activeOccurrenceIndex = findHighlights.activeOccurrenceIndex,
                                                onClickBotChip = onClickBotChip
                                            )
                                        }
                                        if (hasEditedBadge) {
                                            Spacer(Modifier.height(3.dp))
                                            Text(
                                                text = tr("已编辑", "Edited"),
                                                color = textColor.copy(alpha = 0.6f),
                                                fontSize = 10.5.sp
                                            )
                                        }
                                    }
                                }
                            } else {
                                // Assistant: extract GFM tables outside text bubble into standalone TableCard!
                                val markdownSource = displayContent
                                val parsedBlocks = remember(markdownSource) { RokBotMarkdownParser.parseBlocks(markdownSource) }
                                val segments = remember(parsedBlocks) { RokBotMarkdownParser.segmentForBubbleAndTables(parsedBlocks) }
                                val findQuery = findHighlights.query.trim()
                                val isActiveFind = findHighlights.activeEntryId == item.entryId

                                if (segments.isEmpty()) {
                                    if (hasEditedBadge) {
                                        Surface(
                                            shape = bubbleShape,
                                            color = bubbleColor,
                                            modifier = bubbleModifier
                                                .widthIn(max = bubbleMaxWidth)
                                                .alpha(sendingAlpha)
                                        ) {
                                            Column(modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp)) {
                                                Text(
                                                    text = tr("已编辑", "Edited"),
                                                    color = textColor.copy(alpha = 0.6f),
                                                    fontSize = 10.5.sp
                                                )
                                            }
                                        }
                                    }
                                } else {
                                    Column(
                                        verticalArrangement = Arrangement.spacedBy(8.dp),
                                        horizontalAlignment = Alignment.Start
                                    ) {
                                        segments.forEachIndexed { segIdx, seg ->
                                            val isLastSeg = segIdx == segments.lastIndex
                                            when (seg) {
                                                is RichSegment.BubbleBlocks -> {
                                                    Surface(
                                                        shape = bubbleShape,
                                                        color = bubbleColor,
                                                        modifier = (if (segIdx == 0) bubbleModifier else Modifier)
                                                            .widthIn(max = bubbleMaxWidth)
                                                            .alpha(sendingAlpha)
                                                    ) {
                                                        Column(modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp)) {
                                                            RokBotMarkdownBlocks(
                                                                blocks = seg.blocks,
                                                                textColor = textColor,
                                                                isStreaming = item.isStreaming && isLastSeg,
                                                                entryId = item.entryId,
                                                                allAgents = allAgents,
                                                                gatewayUrl = gatewayUrl,
                                                                isGroupChat = isGroupChat,
                                                                onClickBotChip = onClickBotChip,
                                                                wrapContentWidth = true
                                                            )
                                                            if (hasEditedBadge && isLastSeg) {
                                                                Spacer(Modifier.height(3.dp))
                                                                Text(
                                                                    text = tr("已编辑", "Edited"),
                                                                    color = textColor.copy(alpha = 0.6f),
                                                                    fontSize = 10.5.sp
                                                                )
                                                            }
                                                        }
                                                    }
                                                }
                                                is RichSegment.StandaloneTable -> {
                                                    StandaloneTableCard(
                                                        table = seg.table,
                                                        textColor = textColor,
                                                        allAgents = allAgents,
                                                        gatewayUrl = gatewayUrl,
                                                        onClickBotChip = onClickBotChip,
                                                        findQuery = findQuery,
                                                        isActiveFindEntry = isActiveFind,
                                                        activeOccurrenceIndex = findHighlights.activeOccurrenceIndex,
                                                        modifier = (if (segIdx == 0) bubbleModifier else Modifier)
                                                            .widthIn(max = containerMaxWidth)
                                                    )
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }

                        // AfterBubbleImages OUTSIDE below bubble (6.dp gap)
                        if (imageAttachments.isNotEmpty()) {
                            if (hasTextBubble || nonImageAttachments.isNotEmpty()) {
                                Spacer(Modifier.height(8.dp))
                            }
                            Box(
                                modifier = (if (!hasTextBubble) bubbleModifier else Modifier)
                                    .widthIn(max = bubbleMaxWidth)
                                    .alpha(sendingAlpha)
                            ) {
                                AttachmentListSection(
                                    attachments = imageAttachments,
                                    agentId = agentId,
                                    gatewayUrl = gatewayUrl,
                                    repository = repository,
                                    onOpenImage = onOpenImage,
                                    onOpenImageGallery = onOpenImageGallery,
                                    entryId = item.entryId
                                )
                            }
                        }

                        // Inline Canvas preview cards for completed messages containing canvas links
                        val canvasRefs = remember(item.content, item.isStreaming, showLinkPreviews) {
                            if (showLinkPreviews && !item.isStreaming) extractCanvasLinkRefs(item.content) else emptyList()
                        }
                        if (canvasRefs.isNotEmpty()) {
                            Column(
                                modifier = Modifier
                                    .padding(top = 6.dp)
                                    .widthIn(max = minOf(bubbleMaxWidth, 320.dp)),
                                verticalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                canvasRefs.forEach { cRef ->
                                    CanvasPreviewCard(ref = cRef)
                                }
                            }
                        }

                        // Link preview cards directly below bubble when message finished streaming
                        val externalPreviewUrls = remember(linkLift.urls, canvasRefs) {
                            val canvasUrls = canvasRefs.map { it.rawUrl }.toSet()
                            linkLift.urls.filterNot { u -> u in canvasUrls || u.contains("/canvas/app/", ignoreCase = true) }
                        }
                        if (showLinkPreviews && !item.isStreaming && externalPreviewUrls.isNotEmpty()) {
                            MessageLinkPreviewsColumn(
                                content = externalPreviewUrls.joinToString("\n"),
                                isStreaming = false,
                                repository = repository,
                                fallbackToCompactUrl = linkLift.omitEmptyBubble,
                                modifier = Modifier
                                    .padding(top = 6.dp)
                                    .widthIn(max = minOf(bubbleMaxWidth, 320.dp))
                            )
                        }

                        if (!isLiftPreview && item.reactions.isNotEmpty()) {
                            MessageReactionBar(
                                reactions = item.reactions,
                                currentUserId = currentUserId,
                                alignEnd = item.isUser,
                                overlapBubbleBottom = hasTextBubble || imageAttachments.isNotEmpty() || nonImageAttachments.isNotEmpty(),
                                onToggle = onToggleReaction
                            )
                        }

                        if (!isLiftPreview && item.replyCount > 0) {
                            Spacer(Modifier.height(4.dp))
                            Surface(
                                shape = RoundedCornerShape(RokBotRadius.pill),
                                color = colors.bgSurface2,
                                border = BorderStroke(RokBotSize.border, colors.border)
                            ) {
                                Row(
                                    modifier = Modifier.padding(horizontal = 9.dp, vertical = 3.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Icon(
                                        imageVector = Icons.Rounded.CallSplit,
                                        contentDescription = null,
                                        tint = if (botTint.enabled) botTint.strong else sand.blueAccent,
                                        modifier = Modifier.size(13.dp)
                                    )
                                    Spacer(Modifier.width(4.dp))
                                    Text(
                                        text = tr("${item.replyCount} 条分支回复", "${item.replyCount} replies"),
                                        color = colors.textSecondary,
                                        fontSize = 11.5.sp,
                                        fontWeight = FontWeight.Medium
                                    )
                                }
                            }
                        }

                        when (item.localStatus) {
                            "queued" -> {
                                Row(
                                    modifier = Modifier.padding(top = 3.dp, end = 4.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Icon(
                                        imageVector = Icons.Rounded.Schedule,
                                        contentDescription = null,
                                        tint = colors.warning,
                                        modifier = Modifier.size(12.dp)
                                    )
                                    Spacer(Modifier.width(4.dp))
                                    Text(tr("等待网络…", "Queued…"), color = colors.warning, fontSize = 11.sp)
                                }
                            }
                            "failed" -> {
                                Row(
                                    modifier = Modifier
                                        .padding(top = 4.dp, end = 4.dp)
                                        .clickable(onClick = onRetry),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Icon(
                                        imageVector = Icons.Rounded.Warning,
                                        contentDescription = null,
                                        tint = colors.danger,
                                        modifier = Modifier.size(14.dp)
                                    )
                                    Spacer(Modifier.width(4.dp))
                                    Text(
                                        text = tr("点按重试", "Tap to retry"),
                                        color = colors.danger,
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.Medium
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun ReplyQuotePill(
    author: String?,
    excerpt: String,
    accentColor: Color,
    onClick: (() -> Unit)?,
    modifier: Modifier = Modifier
) {
    val colors = RokBotPalette
    val sand = RokBotSandTokens
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = sand.quaternaryFill,
        modifier = modifier
            .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                modifier = Modifier
                    .width(2.5.dp)
                    .height(if (!author.isNullOrBlank()) 28.dp else 18.dp)
                    .background(accentColor, RoundedCornerShape(2.dp))
            )
            Spacer(Modifier.width(8.dp))
            Column(modifier = Modifier.weight(1f, fill = false)) {
                if (!author.isNullOrBlank()) {
                    Text(
                        text = author,
                        color = colors.textSecondary,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
                Text(
                    text = excerpt,
                    color = colors.textSecondary,
                    fontSize = 12.5.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }
    }
}

/**
 * Borderless centered cross-bot attribution row (`18.dp` avatar, `13.sp` textSecondary, `gap = 5.dp`;
 * overlapping up-to-3 avatar stack with `-5.dp` overlap + ring for multi-peer).
 */
@Composable
fun AgentCommEventRow(
    peers: List<AgentCommPeer>,
    allAgents: List<AgentSummary>,
    gatewayUrl: String?,
    messageCount: Int = 1,
    onClick: (() -> Unit)? = null,
    modifier: Modifier = Modifier
) {
    if (peers.isEmpty()) return
    val colors = RokBotPalette
    val primary = peers.first()
    val distinctPeers = remember(peers) { peers.distinctBy { it.peerId }.take(3) }
    val directionLabel = when {
        messageCount > 1 -> tr("${messageCount} 条消息，与", "$messageCount messages with")
        primary.isFrom -> tr("消息来自", "From")
        else -> tr("已发消息给", "Messaged")
    }
    val namesText = remember(distinctPeers) {
        distinctPeers.joinToString(", ") { it.peerName }
    }

    Box(
        modifier = modifier
            .fillMaxWidth()
            .padding(bottom = 6.dp),
        contentAlignment = Alignment.Center
    ) {
        Row(
            modifier = Modifier
                .clip(RoundedCornerShape(RokBotRadius.pill))
                .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
                .padding(horizontal = 8.dp, vertical = 3.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp)
        ) {
            Text(
                text = directionLabel,
                color = colors.textSecondary,
                fontSize = 13.sp,
                fontWeight = FontWeight.Normal
            )
            if (distinctPeers.size == 1) {
                val p = distinctPeers.first()
                if (p.peerAgent != null) {
                    AgentAvatar(
                        agent = p.peerAgent,
                        allAgents = allAgents,
                        gatewayUrl = gatewayUrl,
                        size = 18.dp,
                        showRunningDot = false,
                        livingState = dev.rokbot.app.ui.components.BotLivingState.IDLE
                    )
                } else {
                    RokBotLivingAvatar(id = p.peerId, size = 18.dp)
                }
            } else {
                Row(
                    horizontalArrangement = Arrangement.spacedBy((-5).dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    distinctPeers.forEach { p ->
                        Box(
                            modifier = Modifier
                                .size(21.dp)
                                .clip(CircleShape)
                                .background(colors.bgPaper)
                                .padding(1.5.dp),
                            contentAlignment = Alignment.Center
                        ) {
                            if (p.peerAgent != null) {
                                AgentAvatar(
                                    agent = p.peerAgent,
                                    allAgents = allAgents,
                                    gatewayUrl = gatewayUrl,
                                    size = 18.dp,
                                    showRunningDot = false,
                                    livingState = dev.rokbot.app.ui.components.BotLivingState.IDLE
                                )
                            } else {
                                RokBotLivingAvatar(id = p.peerId, size = 18.dp)
                            }
                        }
                    }
                }
            }
            Text(
                text = namesText,
                color = colors.textSecondary,
                fontSize = 13.sp,
                fontWeight = FontWeight.Medium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}

/**
 * Scaled sandboxed inline preview card for Canvas artifacts/links (`rokbot://app/v1/canvas/...` or
 * `<host>/canvas/app/<uuid>`). Renders scaled sandboxed preview with bottom fade + `PagePreviewFooter`;
 * tapping opens `CanvasActivity`.
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun CanvasPreviewCard(
    ref: CanvasLinkRef,
    modifier: Modifier = Modifier
) {
    val colors = RokBotPalette
    val sand = RokBotSandTokens
    val context = LocalContext.current
    val haptics = rememberRokBotHaptics()
    val scrollingState = LocalChatListScrollingState.current
    val previewCacheKey = remember(ref.canvasId, colors.isDark) { "${ref.canvasId}:${colors.isDark}" }
    val cachedPreview = remember(previewCacheKey) {
        synchronized(canvasPreviewCache) { canvasPreviewCache.get(previewCacheKey) }
    }
    var title by remember(previewCacheKey) { mutableStateOf(cachedPreview?.first) }
    var frameHtml by remember(previewCacheKey) { mutableStateOf(cachedPreview?.second) }
    var loading by remember(previewCacheKey) { mutableStateOf(cachedPreview == null) }

    LaunchedEffect(previewCacheKey) {
        if (cachedPreview != null) return@LaunchedEffect
        awaitChatScrollSettled(scrollingState, settleMs = 120L)
        loading = true
        val res = withContext(Dispatchers.IO) {
            val metaTitle = runCatching {
                HostApiClient.getCanvas(context, ref.canvasId).optString("title").takeIf { it.isNotBlank() }
            }.getOrNull()
            val html = runCatching {
                HostApiClient.fetchCanvasFrame(context, ref.canvasId, colors.isDark)
            }.getOrNull()
            metaTitle to html
        }
        if (res.second != null) {
            synchronized(canvasPreviewCache) { canvasPreviewCache.put(previewCacheKey, res) }
        }
        title = res.first
        frameHtml = res.second
        loading = false
    }

    val displayTitle = title ?: tr("交互式画布", "Interactive Canvas")
    val cardShape = SquircleShape(24.dp)
    Surface(
        onClick = {
            haptics.tick()
            NativeActivityLauncher.launchCanvas(context, ref.canvasId, displayTitle)
        },
        shape = cardShape,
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
    ) {
        Column(modifier = Modifier.fillMaxWidth()) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .aspectRatio(708f / 372f)
                    .background(colors.bgSurface2)
            ) {
                when {
                    loading -> ShimmerBox(modifier = Modifier.fillMaxSize())
                    !frameHtml.isNullOrBlank() -> {
                        val safeHtml = remember(frameHtml) {
                            wrapCanvasSandboxedHtml(frameHtml.orEmpty())
                        }
                        val webViewReady = rememberScrollSettledWebViewReady(ref.canvasId, settleMs = 140L)
                        if (webViewReady) {
                            AndroidView(
                                factory = { ctx ->
                                    val tagKey = "${ref.canvasId}:${colors.isDark}"
                                    WebView(ctx).apply {
                                        tag = tagKey
                                        setBackgroundColor(android.graphics.Color.TRANSPARENT)
                                        settings.javaScriptEnabled = true
                                        settings.allowFileAccess = false
                                        settings.allowContentAccess = false
                                        settings.domStorageEnabled = false
                                        settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                                        settings.useWideViewPort = true
                                        settings.loadWithOverviewMode = true
                                        setInitialScale(50)
                                        webViewClient = object : WebViewClient() {
                                            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean = true
                                            override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse? {
                                                val u = request?.url?.toString().orEmpty()
                                                if (u.startsWith("about:") || u.startsWith("data:")) return null
                                                return WebResourceResponse("text/plain", "UTF-8", ByteArrayInputStream(ByteArray(0)))
                                            }
                                        }
                                        loadDataWithBaseURL("about:blank", safeHtml, "text/html", "UTF-8", null)
                                    }
                                },
                                update = { wv ->
                                    val tagKey = "${ref.canvasId}:${colors.isDark}"
                                    if (wv.tag != tagKey) {
                                        wv.tag = tagKey
                                        wv.loadDataWithBaseURL("about:blank", safeHtml, "text/html", "UTF-8", null)
                                    }
                                },
                                onRelease = { wv ->
                                    wv.stopLoading()
                                    wv.destroy()
                                },
                                modifier = Modifier.fillMaxSize()
                            )
                        } else {
                            Box(modifier = Modifier.fillMaxSize().background(colors.bgSurface2))
                        }
                    }
                    else -> {
                        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                            Icon(
                                imageVector = Icons.Rounded.Web,
                                contentDescription = null,
                                tint = colors.textMuted,
                                modifier = Modifier.size(32.dp)
                            )
                        }
                    }
                }
                // Intercept touch & apply bottom gradient fade into PagePreviewFooter
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .clickable {
                            haptics.tick()
                            NativeActivityLauncher.launchCanvas(context, ref.canvasId, displayTitle)
                        }
                )
                Box(
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .fillMaxWidth()
                        .height(42.dp)
                        .background(
                            Brush.verticalGradient(
                                colors = listOf(Color.Transparent, colors.bgCard)
                            )
                        )
                )
            }
            HorizontalDivider(thickness = 0.5.dp, color = sand.strokeSoft)
            // PagePreviewFooter
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Box(
                    modifier = Modifier
                        .size(40.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(colors.blueAccent.copy(alpha = 0.12f)),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.Rounded.AutoAwesome,
                        contentDescription = null,
                        tint = colors.blueAccent,
                        modifier = Modifier.size(18.dp)
                    )
                }
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                    Text(
                        text = displayTitle,
                        color = colors.textPrimary,
                        fontSize = 15.sp,
                        fontWeight = FontWeight.Medium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        text = tr("画布", "Page"),
                        color = colors.textMuted,
                        fontSize = 13.sp,
                        maxLines = 1
                    )
                }
                Surface(
                    shape = RoundedCornerShape(RokBotRadius.pill),
                    color = colors.bgSurface2,
                    shadowElevation = 0.dp,
                    tonalElevation = 0.dp
                ) {
                    Text(
                        text = tr("打开", "Open"),
                        color = colors.textPrimary,
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.Medium,
                        modifier = Modifier.padding(horizontal = 11.dp, vertical = 5.dp)
                    )
                }
            }
        }
    }
}

internal fun wrapCanvasSandboxedHtml(rawHtml: String): String {
    val csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; form-action 'none'"
    val headTag = "<meta http-equiv=\"Content-Security-Policy\" content=\"$csp\">"
    val headIdx = rawHtml.indexOf("<head>", ignoreCase = true)
    return if (headIdx >= 0) {
        rawHtml.substring(0, headIdx + 6) + headTag + rawHtml.substring(headIdx + 6)
    } else {
        "$headTag$rawHtml"
    }
}

/**
 * Persisted reaction pills (`👍`, `❤️ 2`) rendered directly under a bubble:
 * - Overlaps bubble bottom edge by `-8.dp` with `2.dp` `bgPaper` halo cutout
 * - Hides count when `count == 1`
 * - 2-stage landing flight animation
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun MessageReactionBar(
    reactions: Map<String, List<String>>,
    currentUserId: String,
    alignEnd: Boolean,
    overlapBubbleBottom: Boolean = true,
    onToggle: ((String) -> Unit)?
) {
    val colors = RokBotPalette
    val botTint = LocalBotTint.current
    val view = LocalView.current
    val density = LocalDensity.current
    val activeAccent = if (botTint.enabled) botTint.strong else colors.blueAccent
    val activeFill = if (botTint.enabled) botTint.pale else colors.blueAccent.copy(alpha = if (colors.isDark) 0.26f else 0.14f)
    val liftY = if (overlapBubbleBottom) (-8).dp else 4.dp

    FlowRow(
        modifier = Modifier
            .offset(y = liftY)
            .zIndex(2f)
            .padding(start = 6.dp, end = 6.dp)
            .widthIn(max = 320.dp),
        horizontalArrangement = Arrangement.spacedBy(5.dp, if (alignEnd) Alignment.End else Alignment.Start),
        verticalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        reactions.forEach { (emoji, users) ->
            if (users.isEmpty()) return@forEach
            val mine = currentUserId.isNotBlank() && currentUserId in users
            val reactionState = remember(emoji) {
                object {
                    var lastCount: Int = users.size
                    var lastMine: Boolean = mine
                    var mutated: Boolean = false
                }
            }
            if (users.size != reactionState.lastCount || mine != reactionState.lastMine) {
                reactionState.lastCount = users.size
                reactionState.lastMine = mine
                reactionState.mutated = true
            }
            val popAnim = if (reactionState.mutated) remember(emoji) { Animatable(1f) } else null
            val flightY = if (reactionState.mutated) remember(emoji) { Animatable(0f) } else null
            if (reactionState.mutated && popAnim != null && flightY != null) {
                LaunchedEffect(emoji, users.size, mine) {
                    launch {
                        flightY.snapTo(-with(density) { 8.dp.toPx() })
                        flightY.animateTo(0f, spring(dampingRatio = 0.72f, stiffness = 420f))
                    }
                    popAnim.snapTo(0.84f)
                    popAnim.animateTo(1.16f, tween(durationMillis = 120, easing = FastOutSlowInEasing))
                    popAnim.animateTo(1f, spring(dampingRatio = 0.65f, stiffness = 480f))
                }
            }
            Box(
                modifier = Modifier
                    .then(
                        if (popAnim != null && flightY != null) {
                            Modifier.graphicsLayer {
                                val pop = popAnim.value
                                scaleX = pop
                                scaleY = pop
                                translationY = flightY.value
                            }
                        } else Modifier
                    )
                    .clip(RoundedCornerShape(RokBotRadius.pill))
                    .border(2.dp, colors.bgPaper, RoundedCornerShape(RokBotRadius.pill))
                    .padding(2.dp)
            ) {
                Surface(
                    shape = RoundedCornerShape(RokBotRadius.pill),
                    color = if (mine) activeFill else colors.bgSurface2,
                    border = BorderStroke(
                        if (mine) 1.dp else 0.5.dp,
                        if (mine) activeAccent.copy(alpha = 0.55f) else colors.border
                    ),
                    modifier = Modifier
                        .clip(RoundedCornerShape(RokBotRadius.pill))
                        .then(
                            if (onToggle != null) {
                                Modifier.clickable {
                                    RokBotHaptics.emojiPop(view)
                                    onToggle(emoji)
                                }
                            } else Modifier
                        )
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(emoji, fontSize = 14.sp)
                        if (users.size > 1) {
                            Spacer(Modifier.width(4.dp))
                            Text(
                                text = users.size.toString(),
                                color = if (mine) activeAccent else colors.textSecondary,
                                fontSize = 12.sp,
                                fontWeight = if (mine) FontWeight.SemiBold else FontWeight.Medium,
                                style = TextStyle(fontFeatureSettings = "tnum")
                            )
                        }
                    }
                }
            }
        }
    }
}

internal fun formatUserMentions(
    raw: String,
    textColor: Color,
    mentionTint: Color,
    allAgents: List<AgentSummary> = emptyList(),
    isDark: Boolean = false
): AnnotatedString = buildAnnotatedString {
    val regex = Regex("@[A-Za-z0-9_\\u4E00-\\u9FFF-]+")
    var last = 0
    for (m in regex.findAll(raw)) {
        if (m.range.first > last) {
            withStyle(SpanStyle(color = textColor)) {
                append(raw.substring(last, m.range.first))
            }
        }
        val handle = m.value.drop(1)
        val matched = allAgents.find { it.id.equals(handle, ignoreCase = true) || it.name.equals(handle, ignoreCase = true) }
        val display = matched?.name?.takeIf { it.isNotBlank() }?.let { "@$it" } ?: m.value
        val chipColor = when {
            textColor == Color.White -> Color(0xFF93C5FD)
            matched != null -> BotHues.forAgent(matched, isDark).strong
            else -> mentionTint
        }
        withStyle(
            SpanStyle(
                color = chipColor,
                fontWeight = FontWeight.SemiBold,
                background = textColor.copy(alpha = 0.14f)
            )
        ) {
            append(" $display ")
        }
        last = m.range.last + 1
    }
    if (last < raw.length) {
        withStyle(SpanStyle(color = textColor)) {
            append(raw.substring(last))
        }
    }
}

@Composable
fun WorkingStepPill(
    label: String? = null,
    activeGroupMembers: List<AgentSummary> = emptyList(),
    allAgents: List<AgentSummary> = emptyList(),
    gatewayUrl: String? = null,
    modifier: Modifier = Modifier
) {
    val colors = RokBotPalette
    val botTint = LocalBotTint.current
    val resolvedLabel = when {
        activeGroupMembers.size == 1 -> {
            val n = activeGroupMembers.first().name.ifBlank { activeGroupMembers.first().id }
            label?.takeIf { it.isNotBlank() }?.let { "$n · $it" } ?: tr("$n 正在回复…", "$n is replying…")
        }
        activeGroupMembers.size > 1 -> {
            tr("${activeGroupMembers.size} 位成员正在推进…", "${activeGroupMembers.size} members working…")
        }
        !label.isNullOrBlank() -> label
        else -> tr("正在一点点推进…", "Working step by step…")
    }

    Surface(
        shape = RoundedCornerShape(RokBotRadius.pill),
        color = colors.bgSurface2,
        border = BorderStroke(RokBotSize.border, colors.borderSubtle),
        shadowElevation = 0.dp,
        tonalElevation = 0.dp,
        modifier = modifier
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            if (activeGroupMembers.isNotEmpty()) {
                Row(horizontalArrangement = Arrangement.spacedBy((-6).dp)) {
                    activeGroupMembers.take(3).forEach { member ->
                        AgentAvatar(
                            agent = member,
                            allAgents = allAgents,
                            gatewayUrl = gatewayUrl,
                            size = 20.dp,
                            showRunningDot = false
                        )
                    }
                }
            } else {
                RokBotLivingAvatar(
                    id = "working_mini_orb",
                    style = BotAvatarStyle.orb,
                    shapeKey = "blob",
                    baseColor = if (botTint.enabled) botTint.strong else colors.blueAccent,
                    size = 20.dp,
                    isActive = true
                )
            }
            Spacer(Modifier.width(8.dp))
            Text(
                text = resolvedLabel,
                color = colors.textSecondary,
                fontSize = 13.sp,
                fontWeight = FontWeight.Medium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}

@Composable
fun UserAttachmentTileView(
    item: NormalizedChatItem.UserAttachmentTile,
    agentId: String,
    gatewayUrl: String?,
    repository: ChatRepository,
    onOpenImage: (String) -> Unit,
    onOpenImageGallery: ((List<MediaLightboxItem>, Int) -> Unit)? = null,
    onOpenVoiceMemoTranscript: ((AttachmentRef, String?) -> Unit)? = null,
    currentUserId: String = "",
    onToggleReaction: ((String) -> Unit)? = null,
    bubbleModifier: Modifier = Modifier
) {
    val ref = remember(item) {
        AttachmentRef(
            path = item.filePath,
            fileName = item.fileName,
            mimeType = item.mimeType,
            width = item.width,
            height = item.height,
            sizeBytes = item.sizeBytes,
            durationMs = item.durationMs,
            peaks = item.peaks,
            transcript = item.transcript
        )
    }
    val allRefs = remember(item, ref) {
        if (item.attachments.isNotEmpty()) item.attachments else listOf(ref)
    }
    Column(
        modifier = Modifier.fillMaxWidth(),
        horizontalAlignment = Alignment.End
    ) {
        Box(modifier = bubbleModifier.widthIn(max = 292.dp)) {
            AttachmentListSection(
                attachments = allRefs,
                agentId = agentId,
                gatewayUrl = gatewayUrl,
                repository = repository,
                onOpenImage = onOpenImage,
                onOpenImageGallery = onOpenImageGallery,
                entryId = item.entryId,
                isVoiceMemo = item.voiceMemo,
                transcriptOverride = item.transcript,
                onOpenVoiceMemoTranscript = onOpenVoiceMemoTranscript
            )
        }
        if (item.reactions.isNotEmpty()) {
            MessageReactionBar(
                reactions = item.reactions,
                currentUserId = currentUserId,
                alignEnd = true,
                overlapBubbleBottom = true,
                onToggle = onToggleReaction
            )
        }
    }
}
