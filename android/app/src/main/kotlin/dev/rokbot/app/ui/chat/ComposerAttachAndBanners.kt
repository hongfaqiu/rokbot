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

@Composable
internal fun AttachPopoverCard(
    onPickRecentPhoto: (Uri) -> Unit,
    onPickPhotos: () -> Unit,
    onTakePhoto: () -> Unit,
    onChooseFile: () -> Unit
) {
    val colors = RokBotPalette
    val sand = RokBotSandTokens
    Surface(
        shape = SquircleShape(22.dp),
        color = sand.surfaceElevated,
        border = BorderStroke(1.dp, sand.hairlineRing),
        shadowElevation = 0.dp,
        tonalElevation = 0.dp,
        modifier = Modifier
            .widthIn(min = 232.dp, max = 276.dp)
            .rokBotSoftShadow(shapeRadiusDp = 22.dp)
    ) {
        Column(modifier = Modifier.padding(vertical = 8.dp)) {
            RecentPhotosFan(
                onSelectPhoto = onPickRecentPhoto,
                modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp)
            )
            HorizontalDivider(
                color = colors.border,
                modifier = Modifier.padding(horizontal = 12.dp, vertical = 2.dp)
            )
            AttachPopoverRow(
                icon = Icons.Outlined.PhotoLibrary,
                label = tr("照片或视频", "Photo or video"),
                onClick = onPickPhotos
            )
            AttachPopoverRow(
                icon = Icons.Outlined.PhotoCamera,
                label = tr("拍照", "Take photo"),
                onClick = onTakePhoto
            )
            AttachPopoverRow(
                icon = Icons.Outlined.Folder,
                label = tr("选择文件", "Choose file"),
                onClick = onChooseFile
            )
        }
    }
}

internal fun requiredRecentPhotoPermissions(): Array<String> {
    return when {
        Build.VERSION.SDK_INT >= 34 -> arrayOf(
            Manifest.permission.READ_MEDIA_IMAGES,
            Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED
        )
        Build.VERSION.SDK_INT >= 33 -> arrayOf(Manifest.permission.READ_MEDIA_IMAGES)
        else -> arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE)
    }
}

internal fun hasRecentPhotoAccess(context: Context): Boolean {
    val fullGranted = if (Build.VERSION.SDK_INT >= 33) {
        ContextCompat.checkSelfPermission(context, Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED
    } else {
        ContextCompat.checkSelfPermission(context, Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED
    }
    if (fullGranted) return true
    if (Build.VERSION.SDK_INT >= 34) {
        return ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED
        ) == PackageManager.PERMISSION_GRANTED
    }
    return false
}

internal suspend fun queryRecentPhotoUris(context: Context, limit: Int = 8): List<Uri> =
    withContext(Dispatchers.IO) {
        runCatching {
            val uris = ArrayList<Uri>(limit)
            val projection = arrayOf(MediaStore.Images.Media._ID)
            val sortOrder = "${MediaStore.Images.Media.DATE_ADDED} DESC"
            context.contentResolver.query(
                MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                projection,
                null,
                null,
                sortOrder
            )?.use { cursor ->
                val idCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media._ID)
                while (cursor.moveToNext() && uris.size < limit) {
                    val id = cursor.getLong(idCol)
                    uris.add(ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id))
                }
            }
            uris
        }.getOrDefault(emptyList())
    }

/**
 * Fanned quick-access strip of recent MediaStore photos inside the `+` attachment popover.
 */
@Composable
internal fun RecentPhotosFan(
    onSelectPhoto: (Uri) -> Unit,
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    val colors = RokBotPalette
    val haptics = rememberRokBotHaptics()
    var hasAccess by remember { mutableStateOf(hasRecentPhotoAccess(context)) }
    var recentUris by remember { mutableStateOf<List<Uri>>(emptyList()) }

    val permissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestMultiplePermissions()
    ) {
        hasAccess = hasRecentPhotoAccess(context)
    }

    LaunchedEffect(hasAccess) {
        recentUris = if (hasAccess) queryRecentPhotoUris(context, limit = 8) else emptyList()
    }

    if (!hasAccess) {
        Surface(
            onClick = {
                haptics.detent()
                permissionLauncher.launch(requiredRecentPhotoPermissions())
            },
            shape = SquircleShape(12.dp),
            color = colors.bgSurface2,
            modifier = modifier.fillMaxWidth()
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 10.dp, vertical = 9.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Icon(
                    imageVector = Icons.Outlined.Collections,
                    contentDescription = null,
                    tint = colors.textSecondary,
                    modifier = Modifier.size(18.dp)
                )
                Text(
                    text = tr("授权显示最近照片", "Show recent photos"),
                    color = colors.textPrimary,
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.Medium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }
        return
    }

    if (recentUris.isEmpty()) return

    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Text(
            text = tr("最近照片", "Recent photos"),
            color = colors.textMuted,
            fontSize = 11.sp,
            fontWeight = FontWeight.SemiBold
        )
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy((-10).dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            recentUris.forEachIndexed { idx, uri ->
                val fanAngle = when (idx) {
                    0 -> -4.5f
                    1 -> -1.5f
                    2 -> 2.0f
                    else -> 4.5f
                }
                Box(
                    modifier = Modifier
                        .size(54.dp)
                        .graphicsLayer { rotationZ = fanAngle }
                        .clip(SquircleShape(12.dp))
                        .background(colors.bgSurface2)
                        .clickable {
                            haptics.detent()
                            onSelectPhoto(uri)
                        }
                ) {
                    AsyncImage(
                        model = uri,
                        contentDescription = null,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxSize()
                    )
                }
            }
        }
    }
}

@Composable
internal fun AttachPopoverRow(
    icon: ImageVector,
    label: String,
    onClick: () -> Unit
) {
    val colors = RokBotPalette
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(46.dp)
            .clickable(onClick = onClick)
            .padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            tint = colors.textSecondary,
            modifier = Modifier.size(20.dp)
        )
        Spacer(Modifier.width(13.dp))
        Text(
            text = label,
            color = colors.textPrimary,
            fontSize = 15.5.sp,
            fontWeight = FontWeight.Normal,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}

@Composable
internal fun OfflineReconnectBanner(
    isReconnecting: Boolean,
    isManualReconnecting: Boolean = false,
    errorMessage: String? = null,
    onRetry: () -> Unit,
    onOpenDiagnostics: (() -> Unit)? = null
) {
    val colors = RokBotPalette
    val hasError = !isManualReconnecting && !errorMessage.isNullOrBlank()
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
        shape = SquircleShape(14.dp),
        color = bgColor,
        border = BorderStroke(1.dp, borderColor),
        shadowElevation = 0.dp,
        tonalElevation = 0.dp,
        modifier = Modifier
            .fillMaxWidth()
            .padding(bottom = 8.dp)
            .zIndex(6f)
            .rokBotSoftShadow(shapeRadiusDp = 14.dp, offsetY = 2.dp, blurRadius = 10.dp, alpha = 0.10f)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 9.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            when {
                isReconnecting -> CircularProgressIndicator(
                    modifier = Modifier.size(15.dp),
                    strokeWidth = 2.dp,
                    color = colors.warning
                )
                hasError -> Icon(
                    imageVector = Icons.Rounded.ErrorOutline,
                    contentDescription = null,
                    tint = colors.danger,
                    modifier = Modifier.size(17.dp)
                )
                else -> Icon(
                    imageVector = Icons.Rounded.CloudOff,
                    contentDescription = null,
                    tint = colors.warning,
                    modifier = Modifier.size(17.dp)
                )
            }
            Spacer(Modifier.width(8.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = when {
                        isReconnecting -> tr("正在重新连接服务器…", "Reconnecting to server…")
                        hasError -> tr("仍未连接到服务器", "Still not connected")
                        else -> tr("无法连接到服务器", "Unable to connect to server")
                    },
                    color = colors.textPrimary,
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.Medium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                if (hasError) {
                    Text(
                        text = errorMessage.orEmpty(),
                        color = colors.danger,
                        fontSize = 11.sp,
                        lineHeight = 14.sp,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
            if (onOpenDiagnostics != null) {
                Spacer(Modifier.width(6.dp))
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
            }
            Spacer(Modifier.width(6.dp))
            Surface(
                onClick = onRetry,
                enabled = !isManualReconnecting,
                shape = RoundedCornerShape(RokBotRadius.pill),
                color = if (isManualReconnecting) accentTone.copy(alpha = 0.55f) else accentTone,
                modifier = Modifier.heightIn(min = 30.dp)
            ) {
                Box(
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 5.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = if (isManualReconnecting) tr("重连中…", "Retrying…") else tr("重试", "Retry"),
                        color = Color.White,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            }
        }
    }
}

@Composable
internal fun MicPermissionDeniedBanner(
    onOpenSettings: () -> Unit,
    onDismiss: () -> Unit
) {
    val colors = RokBotPalette
    val bgColor = if (colors.isDark) Color(0xFF2B1B1C) else Color(0xFFFFF5F5)
    val borderColor = if (colors.isDark) Color(0xFF633235) else Color(0xFFF3C5C5)
    Surface(
        shape = SquircleShape(14.dp),
        color = bgColor,
        border = BorderStroke(1.dp, borderColor),
        shadowElevation = 0.dp,
        tonalElevation = 0.dp,
        modifier = Modifier
            .fillMaxWidth()
            .padding(bottom = 8.dp)
            .zIndex(6f)
            .rokBotSoftShadow(shapeRadiusDp = 14.dp, offsetY = 2.dp, blurRadius = 10.dp, alpha = 0.10f)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 10.dp, vertical = 7.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(
                imageVector = Icons.Rounded.MicOff,
                contentDescription = null,
                tint = colors.danger,
                modifier = Modifier.size(17.dp)
            )
            Spacer(Modifier.width(8.dp))
            Text(
                text = tr("需要麦克风权限才能语音输入", "Microphone permission required for dictation"),
                color = colors.textPrimary,
                fontSize = 12.sp,
                fontWeight = FontWeight.Medium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f)
            )
            Spacer(Modifier.width(6.dp))
            Surface(
                onClick = onOpenSettings,
                shape = RoundedCornerShape(RokBotRadius.pill),
                color = colors.danger
            ) {
                Text(
                    text = tr("打开设置", "Open Settings"),
                    color = Color.White,
                    fontSize = 11.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
                )
            }
            Spacer(Modifier.width(4.dp))
            IconButton(onClick = onDismiss, modifier = Modifier.size(24.dp)) {
                Icon(Icons.Rounded.Close, contentDescription = null, tint = colors.danger, modifier = Modifier.size(15.dp))
            }
        }
    }
}

@Composable
internal fun FailedSendsBanner(
    summary: FailedSendsSummary,
    onJump: () -> Unit,
    onRetryAll: () -> Unit,
    onDiscardAll: () -> Unit
) {
    val colors = RokBotPalette
    val bgColor = if (colors.isDark) Color(0xFF2B1B1C) else Color(0xFFFFF5F5)
    val borderColor = if (colors.isDark) Color(0xFF633235) else Color(0xFFF3C5C5)
    Surface(
        shape = SquircleShape(14.dp),
        color = bgColor,
        border = BorderStroke(1.dp, borderColor),
        shadowElevation = 0.dp,
        tonalElevation = 0.dp,
        modifier = Modifier
            .fillMaxWidth()
            .padding(bottom = 8.dp)
            .zIndex(6f)
            .rokBotSoftShadow(shapeRadiusDp = 14.dp, offsetY = 2.dp, blurRadius = 10.dp, alpha = 0.10f)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clickable(onClick = onJump)
                .padding(horizontal = 10.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(
                imageVector = Icons.Rounded.ErrorOutline,
                contentDescription = null,
                tint = colors.danger,
                modifier = Modifier.size(18.dp)
            )
            Spacer(Modifier.width(8.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = if (summary.count == 1) {
                        tr("1 条消息发送失败", "1 message failed to send")
                    } else {
                        tr("${summary.count} 条消息发送失败", "${summary.count} messages failed to send")
                    },
                    color = colors.danger,
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1
                )
                if (!summary.firstError.isNullOrBlank()) {
                    Text(
                        text = summary.firstError,
                        color = colors.textSecondary,
                        fontSize = 11.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
            Spacer(Modifier.width(6.dp))
            Surface(
                onClick = onRetryAll,
                shape = RoundedCornerShape(RokBotRadius.pill),
                color = colors.danger
            ) {
                Text(
                    text = tr("全部重试", "Retry All"),
                    color = Color.White,
                    fontSize = 11.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp)
                )
            }
            Spacer(Modifier.width(4.dp))
            IconButton(
                onClick = onDiscardAll,
                modifier = Modifier.size(26.dp)
            ) {
                Icon(
                    imageVector = Icons.Rounded.Close,
                    contentDescription = tr("放弃", "Discard"),
                    tint = colors.danger,
                    modifier = Modifier.size(16.dp)
                )
            }
        }
    }
}

@Composable
internal fun StagedAttachmentCard(
    att: ComposerAttachmentItem,
    onRemove: () -> Unit,
    onRetry: () -> Unit,
    onMarkup: (() -> Unit)? = null,
    onPreview: () -> Unit
) {
    val colors = RokBotPalette
    val context = LocalContext.current
    val hasError = !att.error.isNullOrBlank()

    if (att.isImageOrVideo) {
        val videoThumb by produceState<ImageBitmap?>(initialValue = null, key1 = att.localUri, key2 = att.isVideo) {
            value = if (att.isVideo && att.localUri.isNotBlank()) {
                extractLocalVideoThumbnail(context, att.localUri)
            } else {
                null
            }
        }
        val videoDurationMs by produceState<Long?>(initialValue = att.durationMs, key1 = att.localUri, key2 = att.isVideo, key3 = att.durationMs) {
            value = att.durationMs ?: if (att.isVideo && att.localUri.isNotBlank()) {
                extractLocalVideoDurationMs(context, att.localUri)
            } else {
                null
            }
        }
        Box(
            modifier = Modifier
                .size(74.dp)
                .clip(SquircleShape(13.dp))
                .background(colors.bgSurface2)
                .clickable { if (hasError) onRetry() else onPreview() }
        ) {
            if (att.isVideo) {
                val thumb = videoThumb
                if (thumb != null) {
                    Image(
                        bitmap = thumb,
                        contentDescription = att.name,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxSize()
                    )
                } else {
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        Icon(
                            imageVector = Icons.Rounded.Videocam,
                            contentDescription = att.name,
                            tint = colors.textMuted,
                            modifier = Modifier.size(26.dp)
                        )
                    }
                }
                if (!hasError && att.committedPath != null) {
                    Box(
                        modifier = Modifier
                            .align(Alignment.Center)
                            .size(26.dp)
                            .clip(CircleShape)
                            .background(Color.Black.copy(alpha = 0.56f)),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.PlayArrow,
                            contentDescription = null,
                            tint = Color.White,
                            modifier = Modifier.size(16.dp)
                        )
                    }
                }
                val dur = videoDurationMs
                if (dur != null && dur > 0L) {
                    StagedVideoDurationPill(
                        durationMs = dur,
                        modifier = Modifier
                            .align(Alignment.BottomStart)
                            .padding(5.dp)
                    )
                }
            } else {
                AsyncImage(
                    model = att.localUri,
                    contentDescription = att.name,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize()
                )
            }
            if (hasError) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(colors.danger.copy(alpha = 0.72f)),
                    contentAlignment = Alignment.Center
                ) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Icon(Icons.Rounded.Refresh, contentDescription = null, tint = Color.White, modifier = Modifier.size(20.dp))
                        Text(tr("重试", "Retry"), color = Color.White, fontSize = 10.5.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            } else if (att.committedPath == null) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(Color.Black.copy(alpha = 0.42f)),
                    contentAlignment = Alignment.Center
                ) {
                    CircularProgressIndicator(
                        progress = { att.progress.coerceIn(0.05f, 1f) },
                        modifier = Modifier.size(26.dp),
                        strokeWidth = 2.5.dp,
                        color = Color.White
                    )
                }
            }
            RemoveAttachmentBadge(onClick = onRemove, modifier = Modifier.align(Alignment.TopEnd))
            if (onMarkup != null && !hasError) {
                Surface(
                    onClick = onMarkup,
                    shape = CircleShape,
                    color = Color.Black.copy(alpha = 0.56f),
                    modifier = Modifier
                        .align(Alignment.BottomEnd)
                        .padding(5.dp)
                        .size(24.dp)
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        Icon(
                            imageVector = Icons.Rounded.Edit,
                            contentDescription = tr("涂鸦裁剪", "Markup"),
                            tint = Color.White,
                            modifier = Modifier.size(13.dp)
                        )
                    }
                }
            }
        }
    } else {
        // Non-media file card (`74.dp` height, concentric `13.dp` squircle, `FileKindIcon`, tap to preview)
        Box(
            modifier = Modifier
                .widthIn(min = 152.dp, max = 208.dp)
                .height(74.dp)
        ) {
            Surface(
                onClick = { if (hasError) onRetry() else onPreview() },
                shape = SquircleShape(13.dp),
                color = if (hasError) colors.danger.copy(alpha = 0.12f) else colors.bgCard,
                border = BorderStroke(RokBotSize.border, if (hasError) colors.danger else colors.border),
                modifier = Modifier.fillMaxSize()
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(start = 10.dp, end = 22.dp, top = 8.dp, bottom = 8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Box(
                        modifier = Modifier
                            .size(40.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .background(if (hasError) colors.danger.copy(alpha = 0.16f) else colors.bgSurface2),
                        contentAlignment = Alignment.Center
                    ) {
                        when {
                            hasError -> Icon(Icons.Rounded.Refresh, contentDescription = null, tint = colors.danger, modifier = Modifier.size(18.dp))
                            att.committedPath == null -> CircularProgressIndicator(
                                progress = { att.progress.coerceIn(0.05f, 1f) },
                                modifier = Modifier.size(20.dp),
                                strokeWidth = 2.dp,
                                color = colors.blueAccent
                            )
                            else -> FileKindIcon(
                                fileName = att.name,
                                mimeType = att.mimeType,
                                size = 34.dp
                            )
                        }
                    }
                    Spacer(Modifier.width(9.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = att.name,
                            color = colors.textPrimary,
                            fontSize = 12.sp,
                            lineHeight = 15.sp,
                            fontWeight = FontWeight.Medium,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis
                        )
                        Spacer(Modifier.height(2.dp))
                        Text(
                            text = when {
                                hasError -> tr("上传失败 · 点按重试", "Failed · Tap retry")
                                att.size > 0L -> formatFileSizeShort(att.size)
                                att.committedPath == null -> tr("上传中…", "Uploading…")
                                else -> tr("已就绪", "Ready")
                            },
                            color = if (hasError) colors.danger else colors.textMuted,
                            fontSize = 10.5.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
            }
            RemoveAttachmentBadge(onClick = onRemove, modifier = Modifier.align(Alignment.TopEnd))
        }
    }
}

@Composable
internal fun StagedVideoDurationPill(
    durationMs: Long,
    modifier: Modifier = Modifier
) {
    Surface(
        shape = RoundedCornerShape(8.dp),
        color = Color.Black.copy(alpha = 0.65f),
        modifier = modifier
    ) {
        Text(
            text = formatDurationSeconds(durationMs),
            color = Color.White,
            fontSize = 10.5.sp,
            fontWeight = FontWeight.Medium,
            style = TextStyle(fontFeatureSettings = "tnum"),
            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
        )
    }
}

@Composable
internal fun ComposerEditorSheet(
    agent: AgentSummary,
    textValue: TextFieldValue,
    onTextChange: (TextFieldValue) -> Unit,
    visualTransformation: VisualTransformation,
    canSend: Boolean,
    primaryAccent: Color,
    primaryAccentInk: Color,
    cursorColor: Color,
    onDismiss: () -> Unit,
    onSend: () -> Unit
) {
    val colors = RokBotPalette
    val haptics = rememberRokBotHaptics()
    val focusReq = remember { FocusRequester() }
    LaunchedEffect(Unit) {
        delay(80L)
        runCatching { focusReq.requestFocus() }
    }
    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)
    ) {
        Surface(
            color = colors.bgPaper,
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding()
                .imePadding()
        ) {
            Column(modifier = Modifier.fillMaxSize()) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = tr("编辑消息 · ${agent.name}", "Compose · ${agent.name}"),
                        color = colors.textPrimary,
                        fontSize = 16.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.weight(1f)
                    )
                    IconButton(onClick = {
                        haptics.tick()
                        onDismiss()
                    }) {
                        Icon(
                            imageVector = Icons.Rounded.CloseFullscreen,
                            contentDescription = tr("收起", "Collapse"),
                            tint = colors.textSecondary
                        )
                    }
                }
                HorizontalDivider(thickness = RokBotSize.divider, color = colors.borderSubtle)
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .padding(16.dp)
                ) {
                    @Suppress("DEPRECATION")
                    val style = TextStyle(
                        color = colors.textPrimary,
                        fontSize = 16.sp,
                        lineHeight = 24.sp,
                        platformStyle = PlatformTextStyle(includeFontPadding = false)
                    )
                    BasicTextField(
                        value = textValue,
                        onValueChange = onTextChange,
                        textStyle = style,
                        visualTransformation = visualTransformation,
                        cursorBrush = SolidColor(cursorColor),
                        decorationBox = { inner ->
                            Box(modifier = Modifier.fillMaxSize()) {
                                if (textValue.text.isEmpty()) {
                                    Text(
                                        text = formatComposerPlaceholder(
                                            agentName = agent.name,
                                            isGroupChat = agent.isGroup,
                                            isZh = LocalIsChinese.current
                                        ),
                                        style = style.copy(color = colors.textMuted)
                                    )
                                }
                                inner()
                            }
                        },
                        modifier = Modifier
                            .fillMaxSize()
                            .focusRequester(focusReq)
                    )
                }
                HorizontalDivider(thickness = RokBotSize.divider, color = colors.borderSubtle)
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 10.dp),
                    horizontalArrangement = Arrangement.End,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Button(
                        onClick = {
                            haptics.tick()
                            onSend()
                        },
                        enabled = canSend,
                        shape = RoundedCornerShape(RokBotRadius.pill),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = primaryAccent,
                            contentColor = primaryAccentInk
                        )
                    ) {
                        Icon(Icons.Rounded.ArrowUpward, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(6.dp))
                        Text(tr("发送", "Send"), fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        }
    }
}
@Composable
internal fun RemoveAttachmentBadge(onClick: () -> Unit, modifier: Modifier = Modifier) {
    Surface(
        onClick = onClick,
        shape = CircleShape,
        color = Color.Black.copy(alpha = 0.65f),
        modifier = modifier
            .padding(3.dp)
            .size(20.dp)
    ) {
        Box(contentAlignment = Alignment.Center) {
            Icon(Icons.Rounded.Close, contentDescription = "Remove", tint = Color.White, modifier = Modifier.size(13.dp))
        }
    }
}

/**
 * Floating frosted circular dismiss button paired with floating suggestions / completion strips.
 * Keeps a comfortable 32.dp hit target while remaining crisp over scrolled message bubbles.
 */
@Composable
internal fun FloatingDismissPillButton(
    contentDescription: String,
    enabled: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = RokBotPalette
    val interaction = remember { MutableInteractionSource() }
    Box(
        modifier = modifier
            .size(32.dp)
            .semantics { this.contentDescription = contentDescription },
        contentAlignment = Alignment.Center
    ) {
        Surface(
            onClick = { if (enabled) onClick() },
            enabled = enabled,
            interactionSource = interaction,
            shape = CircleShape,
            color = colors.glassSurface,
            border = BorderStroke(1.dp, colors.glassStroke),
            shadowElevation = 0.dp,
            tonalElevation = 0.dp,
            modifier = Modifier
                .size(28.dp)
                .rokBotSoftShadow(isCircle = true, blurRadius = 8.dp, alpha = 0.08f)
                .rokBotPressScale(enabled = enabled, pressedScale = 0.90f, interactionSource = interaction)
        ) {
            Box(contentAlignment = Alignment.Center) {
                Icon(
                    imageVector = Icons.Rounded.Close,
                    contentDescription = null,
                    tint = colors.textSecondary,
                    modifier = Modifier.size(14.dp)
                )
            }
        }
    }
}
