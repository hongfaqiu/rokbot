package dev.rokbot.app.ui.settings

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.MediaPlayer
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.VolumeOff
import androidx.compose.material.icons.automirrored.rounded.VolumeUp
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import kotlin.math.roundToInt
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import dev.rokbot.app.NativeActivityLauncher
import dev.rokbot.app.R
import dev.rokbot.app.data.model.ModelGetResponse
import dev.rokbot.app.data.model.ModelProfileInfo
import dev.rokbot.app.data.model.ModelProviderInfo
import dev.rokbot.app.data.model.ModelSummaryProfile
import dev.rokbot.app.data.model.ModelSummaryResponse
import dev.rokbot.app.data.model.ModelTestResponse
import dev.rokbot.app.data.model.QuickPhrase
import dev.rokbot.app.data.model.SuggestionSettings
import dev.rokbot.app.data.repo.ChatRepository
import dev.rokbot.app.ui.chat.QuickAuthBadge
import dev.rokbot.app.ui.chat.canShowAdminOAuthRefreshAction
import dev.rokbot.app.ui.chat.formatAuthBadgeLabel
import dev.rokbot.app.ui.chat.formatEffortLabel
import dev.rokbot.app.ui.chat.isOAuthTokenExpired
import dev.rokbot.app.ui.components.*
import dev.rokbot.app.ui.connectors.ConnectorsScreen
import dev.rokbot.app.ui.connectors.ModelBrandIcon
import dev.rokbot.app.ui.connectors.resolveModelBrandKey
import dev.rokbot.app.ui.connectors.resolveProfileBrandKey
import dev.rokbot.app.ui.theme.LocalIsChinese
import dev.rokbot.app.ui.theme.RokBotPalette
import dev.rokbot.app.ui.theme.tr
import dev.rokbot.design.tokens.BotAvatarStyle
import dev.rokbot.design.tokens.RokBotRadius
import dev.rokbot.design.tokens.RokBotSize
import dev.rokbot.nativeapp.AppContextHolder
import dev.rokbot.nativeapp.ConnectionHistory
import dev.rokbot.nativeapp.HostProfile
import dev.rokbot.nativeapp.NotificationService
import dev.rokbot.nativeapp.Storage
import kotlinx.coroutines.launch
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import java.io.File
import java.time.ZoneId

/**
 * Native Compose Account Profile subpage (`SettingsSubpageRoute.ACCOUNT_PROFILE`) with:
 * - Centered 88dp circular avatar + edit badge + upload spinner
 * - "Change profile photo" action sheet (Take photo / Choose from Photos / conditional Remove photo / Cancel)
 * - Shared [AdjustPhotoScreen] interactive cropper -> `PUT /local/profile`
 * - Display Name editor + Change Password dialog
 */
@Composable
fun AccountProfileSubpage(
    repository: ChatRepository,
    onBack: () -> Unit,
    onOpenPairing: () -> Unit = {},
    onOpenManageDevices: () -> Unit = {}
) {
    val state by repository.homeState.collectAsState()
    val colors = RokBotPalette
    val context = LocalContext.current
    val isZh = LocalIsChinese.current
    val haptics = rememberRokBotHaptics()
    val scope = rememberCoroutineScope()

    val profile = state.profile
    val storedName = remember { Storage.getAccountDisplayName(context).orEmpty() }
    val username = remember(profile.username) {
        profile.username?.takeIf { it.isNotBlank() } ?: Storage.getAccountUsername(context).orEmpty()
    }
    val role = remember(profile.role) {
        profile.role?.takeIf { it.isNotBlank() } ?: Storage.getAccountRole(context).orEmpty()
    }
    val gatewayUrl = remember(profile.hostName, state.savedAccounts) {
        Storage.getGatewayUrl(context).orEmpty()
    }
    val hostLabel = remember(profile.hostName) {
        val raw = profile.hostName?.takeIf { it.isNotBlank() }
            ?: HostProfile.hostName(context)?.takeIf { it.isNotBlank() }
            ?: gatewayUrl
        raw.replace(Regex("\\b[A-Za-z]+\\s+Bot\\s+Host\\b", RegexOption.IGNORE_CASE), "RokBot Host")
    }

    var displayName by remember(profile.displayName) {
        mutableStateOf(profile.displayName.ifBlank { storedName })
    }
    var uploadingAvatar by remember { mutableStateOf(false) }
    var savingName by remember { mutableStateOf(false) }
    var showPhotoSheet by remember { mutableStateOf(false) }
    var pendingCropUri by remember { mutableStateOf<Uri?>(null) }
    var pendingCameraUri by remember { mutableStateOf<Uri?>(null) }
    var showCameraPermissionRationale by remember { mutableStateOf(false) }
    var showChangePassword by remember { mutableStateOf(false) }
    var showRevokeConfirm by remember { mutableStateOf(false) }
    var revokingDevice by remember { mutableStateOf(false) }

    val takePictureLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.TakePicture()
    ) { success ->
        val uri = pendingCameraUri
        if (success && uri != null) {
            pendingCropUri = uri
        } else {
            pendingCameraUri = null
        }
    }

    fun launchCameraCapture() {
        runCatching {
            val dir = File(context.cacheDir, "camera_avatars").apply { mkdirs() }
            val file = File(dir, "profile_${System.currentTimeMillis()}.jpg")
            val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
            pendingCameraUri = uri
            takePictureLauncher.launch(uri)
        }.onFailure { err ->
            Toast.makeText(
                context,
                (if (isZh) "无法启动相机：" else "Couldn't open camera: ") + (err.message ?: ""),
                Toast.LENGTH_LONG
            ).show()
        }
    }

    val cameraPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            launchCameraCapture()
        } else {
            showCameraPermissionRationale = true
        }
    }

    val visualMediaLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickVisualMedia()
    ) { uri ->
        if (uri != null) pendingCropUri = uri
    }

    val getContentLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.GetContent()
    ) { uri ->
        if (uri != null) pendingCropUri = uri
    }

    fun launchPhotoPicker() {
        runCatching {
            visualMediaLauncher.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
        }.onFailure {
            runCatching { getContentLauncher.launch("image/*") }
                .onFailure { err ->
                    Toast.makeText(
                        context,
                        (if (isZh) "无法打开相册：" else "Couldn't open photos: ") + (err.message ?: ""),
                        Toast.LENGTH_LONG
                    ).show()
                }
        }
    }

    fun requestCameraOrLaunch() {
        val granted = ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
        if (granted) {
            launchCameraCapture()
        } else {
            cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
        }
    }

    // Full-screen AdjustPhotoScreen when user picked/captured an image
    pendingCropUri?.let { uri ->
        AdjustPhotoScreen(
            imageUri = uri,
            onDismiss = { pendingCropUri = null },
            onChooseAnother = {
                pendingCropUri = null
                launchPhotoPicker()
            },
            onConfirm = { pngBase64, _ ->
                pendingCropUri = null
                uploadingAvatar = true
                val dataUrl = "data:image/png;base64,$pngBase64"
                scope.launch {
                    runCatching {
                        repository.updateProfile(
                            displayName = displayName.trim().takeIf { it.isNotBlank() },
                            avatarDataUrl = dataUrl
                        )
                    }.onSuccess {
                        haptics.confirm()
                        Toast.makeText(context, if (isZh) "头像已更新" else "Profile photo updated", Toast.LENGTH_SHORT).show()
                    }.onFailure { err ->
                        haptics.reject()
                        Toast.makeText(
                            context,
                            (if (isZh) "上传头像失败：" else "Failed to upload photo: ") + (err.message ?: ""),
                            Toast.LENGTH_LONG
                        ).show()
                    }
                    uploadingAvatar = false
                }
            }
        )
        return
    }

    val avatarUrl = profile.avatarDataUrl?.takeIf { it.isNotBlank() }
    val avatarLabel = displayName.ifBlank { profile.displayName.ifBlank { username.ifBlank { "RokBot" } } }

    SubpageScaffold(title = tr("账号与安全", "Account & Security"), onBack = onBack) {
        Column(
            modifier = Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState()),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Spacer(Modifier.height(14.dp))

            // Centered 88dp circular avatar with bottom-right edit badge + upload spinner
            Box(
                modifier = Modifier
                    .size(92.dp)
                    .semantics { contentDescription = "account_profile_avatar" }
                    .clickable(enabled = !uploadingAvatar) { showPhotoSheet = true },
                contentAlignment = Alignment.Center
            ) {
                Box(
                    modifier = Modifier
                        .size(88.dp)
                        .clip(CircleShape)
                ) {
                    SingleAvatarCore(
                        id = Storage.getDeviceId(context) ?: "user",
                        name = avatarLabel,
                        avatarUrl = avatarUrl,
                        size = 88.dp
                    )
                    if (uploadingAvatar) {
                        Box(
                            modifier = Modifier
                                .fillMaxSize()
                                .background(Color.Black.copy(alpha = 0.45f)),
                            contentAlignment = Alignment.Center
                        ) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(28.dp),
                                strokeWidth = 2.5.dp,
                                color = Color.White
                            )
                        }
                    }
                }
                Box(
                    modifier = Modifier
                        .align(Alignment.BottomEnd)
                        .size(30.dp)
                        .clip(CircleShape)
                        .background(colors.accent)
                        .border(2.dp, colors.bgPaper, CircleShape),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Edit,
                        contentDescription = tr("更换头像", "Change profile photo"),
                        tint = colors.accentText,
                        modifier = Modifier.size(15.dp)
                    )
                }
            }

            Spacer(Modifier.height(10.dp))
            Text(
                text = tr("点击头像更换照片", "Tap avatar to change photo"),
                color = colors.textSecondary,
                fontSize = 12.5.sp
            )

            // Account identity metadata: @username + Admin/Member pill + Host
            if (username.isNotBlank() || role.isNotBlank()) {
                Spacer(Modifier.height(10.dp))
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    if (username.isNotBlank()) {
                        Text(
                            text = "@$username",
                            color = colors.textSecondary,
                            fontSize = 13.5.sp,
                            fontWeight = FontWeight.Medium
                        )
                    }
                    if (role.isNotBlank()) {
                        val isAdmin = role.equals("admin", ignoreCase = true)
                        Surface(
                            shape = RoundedCornerShape(RokBotRadius.pill),
                            color = if (isAdmin) colors.accent.copy(alpha = 0.12f) else colors.bgSurface2,
                            border = BorderStroke(RokBotSize.border, colors.border)
                        ) {
                            Text(
                                text = if (isAdmin) tr("管理员", "Admin") else tr("成员", "Member"),
                                color = colors.textPrimary,
                                fontSize = 11.5.sp,
                                fontWeight = FontWeight.SemiBold,
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 3.dp)
                            )
                        }
                    }
                }
            }
            if (hostLabel.isNotBlank()) {
                Spacer(Modifier.height(4.dp))
                Text(
                    text = hostLabel,
                    color = colors.textMuted,
                    fontSize = 12.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }

            Spacer(Modifier.height(18.dp))

            // Display Name Editor Card
            SectionLabel(tr("显示名称", "Display Name"))
            InsetGroup {
                Column(
                    modifier = Modifier.padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    OutlinedTextField(
                        value = displayName,
                        onValueChange = { if (it.length <= 60) displayName = it },
                        placeholder = { Text(tr("输入显示名称", "Enter display name")) },
                        singleLine = true,
                        enabled = !savingName,
                        shape = RoundedCornerShape(RokBotRadius.input),
                        modifier = Modifier.fillMaxWidth()
                    )
                    Button(
                        onClick = {
                            val trimmed = displayName.trim()
                            if (trimmed.isEmpty()) {
                                Toast.makeText(context, if (isZh) "名称不能为空" else "Display name cannot be empty", Toast.LENGTH_SHORT).show()
                                return@Button
                            }
                            savingName = true
                            scope.launch {
                                runCatching { repository.updateProfile(displayName = trimmed) }
                                    .onSuccess {
                                        haptics.confirm()
                                        Toast.makeText(context, if (isZh) "资料已保存" else "Profile saved", Toast.LENGTH_SHORT).show()
                                    }
                                    .onFailure { err ->
                                        haptics.reject()
                                        Toast.makeText(
                                            context,
                                            (if (isZh) "保存失败：" else "Save failed: ") + (err.message ?: ""),
                                            Toast.LENGTH_LONG
                                        ).show()
                                    }
                                savingName = false
                            }
                        },
                        enabled = !savingName && displayName.trim().isNotEmpty(),
                        shape = RoundedCornerShape(RokBotRadius.pill),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = colors.accent,
                            contentColor = colors.accentText
                        ),
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(46.dp)
                    ) {
                        if (savingName) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(16.dp),
                                strokeWidth = 2.dp,
                                color = colors.accentText
                            )
                            Spacer(Modifier.width(8.dp))
                        }
                        Text(
                            text = if (savingName) tr("保存中…", "Saving…") else tr("保存资料", "Save Profile"),
                            fontWeight = FontWeight.SemiBold,
                            fontSize = 14.5.sp
                        )
                    }
                }
            }

            // Security / Change Password & Devices
            SectionLabel(tr("安全与设备", "Security & Devices"))
            InsetGroup {
                InsetNavRow(
                    title = tr("修改密码", "Change Password"),
                    subtitle = tr("修改当前账号的 Host 登录密码", "Update your Host account password"),
                    leadingIcon = Icons.Rounded.Key,
                    onClick = { showChangePassword = true }
                )
                InsetDivider()
                InsetNavRow(
                    title = tr("管理已登录设备", "Manage Devices"),
                    subtitle = tr("查看并撤销账号下的其他设备会话", "Inspect & revoke signed-in devices"),
                    leadingIcon = Icons.Rounded.Devices,
                    onClick = onOpenManageDevices
                )
                InsetDivider()
                InsetNavRow(
                    title = tr("撤销本设备", "Revoke this device"),
                    leadingIcon = Icons.Rounded.PhonelinkErase,
                    titleColor = colors.danger,
                    trailingIcon = null,
                    enabled = !revokingDevice,
                    onClick = { showRevokeConfirm = true }
                )
            }

            Spacer(Modifier.height(32.dp))
        }
    }

    if (showPhotoSheet) {
        ModalBottomSheet(
            onDismissRequest = { showPhotoSheet = false },
            containerColor = colors.bgHeader,
            shape = RoundedCornerShape(topStart = RokBotRadius.sheet, topEnd = RokBotRadius.sheet)
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 6.dp)
            ) {
                Text(
                    text = tr("更换头像", "Change profile photo"),
                    color = colors.textPrimary,
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.padding(bottom = 12.dp)
                )
                InsetGroup {
                    InsetNavRow(
                        title = tr("拍照", "Take photo"),
                        leadingIcon = Icons.Rounded.PhotoCamera,
                        onClick = {
                            showPhotoSheet = false
                            requestCameraOrLaunch()
                        }
                    )
                    InsetDivider()
                    InsetNavRow(
                        title = tr("从相册选择", "Choose from Photos"),
                        leadingIcon = Icons.Rounded.PhotoLibrary,
                        onClick = {
                            showPhotoSheet = false
                            launchPhotoPicker()
                        }
                    )
                    if (avatarUrl != null) {
                        InsetDivider()
                        InsetNavRow(
                            title = tr("移除头像", "Remove photo"),
                            leadingIcon = Icons.Rounded.DeleteOutline,
                            titleColor = colors.danger,
                            trailingIcon = null,
                            onClick = {
                                showPhotoSheet = false
                                uploadingAvatar = true
                                scope.launch {
                                    runCatching { repository.deleteProfileAvatar() }
                                        .onSuccess {
                                            haptics.confirm()
                                            Toast.makeText(context, if (isZh) "已移除头像" else "Profile photo removed", Toast.LENGTH_SHORT).show()
                                        }
                                        .onFailure { err ->
                                            haptics.reject()
                                            Toast.makeText(
                                                context,
                                                (if (isZh) "移除失败：" else "Remove failed: ") + (err.message ?: ""),
                                                Toast.LENGTH_LONG
                                            ).show()
                                        }
                                    uploadingAvatar = false
                                }
                            }
                        )
                    }
                }
                Spacer(Modifier.height(10.dp))
                OutlinedButton(
                    onClick = { showPhotoSheet = false },
                    shape = RoundedCornerShape(RokBotRadius.pill),
                    border = BorderStroke(RokBotSize.border, colors.border),
                    colors = ButtonDefaults.outlinedButtonColors(
                        containerColor = colors.bgCard,
                        contentColor = colors.textPrimary
                    ),
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(46.dp)
                ) {
                    Text(tr("取消", "Cancel"), fontWeight = FontWeight.Medium)
                }
                Spacer(Modifier.height(24.dp))
            }
        }
    }

    if (showCameraPermissionRationale) {
        AlertDialog(
            onDismissRequest = { showCameraPermissionRationale = false },
            containerColor = colors.bgCard,
            title = { Text(tr("需要相机权限", "Camera Permission Needed"), color = colors.textPrimary) },
            text = {
                Text(
                    text = tr("请在系统设置中允许 RokBot 使用相机，以拍摄头像照片。", "Allow Camera permission in system settings to take a profile photo."),
                    color = colors.textSecondary
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    showCameraPermissionRationale = false
                    runCatching {
                        val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                            data = Uri.fromParts("package", context.packageName, null)
                        }
                        context.startActivity(intent)
                    }
                }) {
                    Text(tr("前往设置", "Open Settings"), color = colors.textPrimary)
                }
            },
            dismissButton = {
                TextButton(onClick = { showCameraPermissionRationale = false }) {
                    Text(tr("取消", "Cancel"), color = colors.textSecondary)
                }
            }
        )
    }

    if (showChangePassword) {
        ChangePasswordDialog(
            repository = repository,
            onDismiss = { showChangePassword = false }
        )
    }

    if (showRevokeConfirm) {
        AlertDialog(
            onDismissRequest = { if (!revokingDevice) showRevokeConfirm = false },
            containerColor = colors.bgCard,
            title = { Text(tr("撤销本设备？", "Revoke this device?"), color = colors.textPrimary) },
            text = {
                Text(
                    tr(
                        "将向 Host 申请立即注销设备令牌，注销后需重新登录。",
                        "Requests the Host to invalidate this device token immediately. You'll need to sign in again."
                    ),
                    color = colors.textSecondary
                )
            },
            confirmButton = {
                TextButton(
                    enabled = !revokingDevice,
                    onClick = {
                        haptics.destructiveConfirm()
                        revokingDevice = true
                        scope.launch {
                            runCatching { repository.api.revokeDevice() }
                            revokingDevice = false
                            showRevokeConfirm = false
                            ConnectionHistory.forgetCurrent(context)
                            Storage.clearCredentials(context)
                            AppContextHolder.onPairingChanged()
                        }
                    }
                ) {
                    Text(tr("撤销", "Revoke"), color = colors.danger)
                }
            },
            dismissButton = {
                TextButton(enabled = !revokingDevice, onClick = { showRevokeConfirm = false }) {
                    Text(tr("取消", "Cancel"), color = colors.textSecondary)
                }
            }
        )
    }
}

@Composable
fun ConnectorsSubpage(
    repository: ChatRepository,
    onBack: () -> Unit
) {
    ConnectorsScreen(
        repository = repository,
        onBack = onBack
    )
}
