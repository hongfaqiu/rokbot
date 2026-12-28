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

internal fun canManageHighRiskCommandApproval(accountRole: String): Boolean =
    accountRole.equals("admin", ignoreCase = true)

@Composable
fun AutoReviewRulesSubpage(
    repository: ChatRepository,
    onBack: () -> Unit
) {
    val state by repository.homeState.collectAsState()
    val colors = RokBotPalette
    val context = LocalContext.current
    val isZh = LocalIsChinese.current
    val haptics = rememberRokBotHaptics()
    val scope = rememberCoroutineScope()
    var newAllowRule by remember { mutableStateOf("") }
    var newBlockRule by remember { mutableStateOf("") }
    var saving by remember { mutableStateOf(false) }
    var pendingDeleteRule by remember { mutableStateOf<Pair<Boolean, String>?>(null) } // (isAllow, ruleText)

    val rules = state.hostSettings.autoReviewInstructions
    val perm = state.hostSettings.localToolPermission
    val accountRole = remember(state.profile.role, state.isPaired) {
        state.profile.role?.takeIf { it.isNotBlank() } ?: Storage.getAccountRole(context).orEmpty()
    }
    val isAdmin = canManageHighRiskCommandApproval(accountRole)
    val highRiskApproval = state.hostSettings.highRiskCommandApprovalEnabled

    fun savePatch(
        enabled: Boolean = rules.isEnabled,
        allow: List<String> = rules.allowInstructions,
        block: List<String> = rules.blockInstructions,
        toolPerm: String = perm,
        highRiskApprovalEnabled: Boolean = highRiskApproval,
        onError: (() -> Unit)? = null
    ) {
        if (saving) return
        saving = true
        scope.launch {
            runCatching {
                repository.updateHostSettingsPatch(buildJsonObject {
                    put("localToolPermission", toolPerm)
                    if (isAdmin) {
                        put("highRiskCommandApprovalEnabled", highRiskApprovalEnabled)
                    }
                    putJsonObject("autoReviewInstructions") {
                        put("isEnabled", enabled)
                        putJsonArray("allowInstructions") { allow.forEach { add(it) } }
                        putJsonArray("blockInstructions") { block.forEach { add(it) } }
                    }
                })
            }.onSuccess {
                haptics.confirm()
            }.onFailure { err ->
                haptics.reject()
                onError?.invoke()
                Toast.makeText(
                    context,
                    (if (isZh) "保存规则失败：" else "Failed to save rules: ") + (err.message ?: ""),
                    Toast.LENGTH_LONG
                ).show()
            }
            saving = false
        }
    }

    SubpageScaffold(title = tr("自动审查", "Auto Review"), onBack = onBack) {
        Column(modifier = Modifier.verticalScroll(rememberScrollState())) {
            Spacer(Modifier.height(8.dp))
            InsetGroup {
                InsetToggleRow(
                    title = tr("启用自动审查", "Enable auto-review"),
                    checked = rules.isEnabled,
                    enabled = !saving,
                    onCheckedChange = { savePatch(enabled = it) }
                )
                if (isAdmin) {
                    InsetDivider()
                    InsetToggleRow(
                        title = tr("高危命令二次审批", "High-risk command approval"),
                        subtitle = tr(
                            "仅管理员 · 拦截 rm -rf、sudo 等命令（关闭后仅对管理员生效，成员仍受保护）",
                            "Admin only · Confirm rm -rf, sudo, etc. (disabling affects admins only; members remain protected)"
                        ),
                        checked = highRiskApproval,
                        enabled = !saving,
                        onCheckedChange = { savePatch(highRiskApprovalEnabled = it) }
                    )
                }
            }
            SectionLabel(tr("本地工具权限", "Local tool permission"))
            InsetGroup {
                listOf(
                    "always" to tr("始终允许", "Always allow"),
                    "ask" to tr("每次询问", "Ask every time"),
                    "never" to tr("禁止", "Never")
                ).forEachIndexed { idx, (key, label) ->
                    if (idx > 0) InsetDivider()
                    InsetNavRow(
                        title = label,
                        trailingIcon = if (perm == key) Icons.Rounded.Check else null,
                        enabled = !saving,
                        onClick = { savePatch(toolPerm = key) }
                    )
                }
            }

            SectionLabel(tr("允许规则", "Allow rules"))
            InsetGroup {
                rules.allowInstructions.forEachIndexed { idx, rule ->
                    if (idx > 0) InsetDivider()
                    RuleDeletableRow(
                        text = rule,
                        enabled = !saving,
                        onRequestDelete = { pendingDeleteRule = true to rule }
                    )
                }
                Row(
                    modifier = Modifier.fillMaxWidth().padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    OutlinedTextField(
                        value = newAllowRule,
                        onValueChange = { newAllowRule = it },
                        placeholder = { Text(tr("新增允许规则…", "Add allow rule…")) },
                        singleLine = true,
                        enabled = !saving,
                        shape = RoundedCornerShape(RokBotRadius.input),
                        modifier = Modifier.weight(1f)
                    )
                    Spacer(Modifier.width(8.dp))
                    Button(
                        enabled = !saving && newAllowRule.isNotBlank(),
                        shape = RoundedCornerShape(RokBotRadius.pill),
                        colors = ButtonDefaults.buttonColors(containerColor = colors.accent, contentColor = colors.accentText),
                        onClick = {
                            val r = newAllowRule.trim()
                            newAllowRule = ""
                            savePatch(
                                allow = rules.allowInstructions + r,
                                onError = { newAllowRule = r }
                            )
                        }
                    ) { Text(tr("添加", "Add")) }
                }
            }

            SectionLabel(tr("拦截规则", "Block rules"))
            InsetGroup {
                rules.blockInstructions.forEachIndexed { idx, rule ->
                    if (idx > 0) InsetDivider()
                    RuleDeletableRow(
                        text = rule,
                        enabled = !saving,
                        onRequestDelete = { pendingDeleteRule = false to rule }
                    )
                }
                Row(
                    modifier = Modifier.fillMaxWidth().padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    OutlinedTextField(
                        value = newBlockRule,
                        onValueChange = { newBlockRule = it },
                        placeholder = { Text(tr("新增拦截规则…", "Add block rule…")) },
                        singleLine = true,
                        enabled = !saving,
                        shape = RoundedCornerShape(RokBotRadius.input),
                        modifier = Modifier.weight(1f)
                    )
                    Spacer(Modifier.width(8.dp))
                    Button(
                        enabled = !saving && newBlockRule.isNotBlank(),
                        shape = RoundedCornerShape(RokBotRadius.pill),
                        colors = ButtonDefaults.buttonColors(containerColor = colors.accent, contentColor = colors.accentText),
                        onClick = {
                            val r = newBlockRule.trim()
                            newBlockRule = ""
                            savePatch(
                                block = rules.blockInstructions + r,
                                onError = { newBlockRule = r }
                            )
                        }
                    ) { Text(tr("添加", "Add")) }
                }
            }
            Spacer(Modifier.height(24.dp))
        }
    }

    pendingDeleteRule?.let { (isAllow, ruleText) ->
        AlertDialog(
            onDismissRequest = { pendingDeleteRule = null },
            containerColor = colors.bgCard,
            title = { Text(tr("删除此规则？", "Delete this rule?"), color = colors.textPrimary) },
            text = {
                Text(
                    text = ruleText,
                    color = colors.textSecondary,
                    fontSize = 14.sp
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    pendingDeleteRule = null
                    if (isAllow) {
                        savePatch(allow = rules.allowInstructions - ruleText)
                    } else {
                        savePatch(block = rules.blockInstructions - ruleText)
                    }
                }) {
                    Text(tr("删除", "Delete"), color = colors.danger)
                }
            },
            dismissButton = {
                TextButton(onClick = { pendingDeleteRule = null }) {
                    Text(tr("取消", "Cancel"), color = colors.textSecondary)
                }
            }
        )
    }
}

@Composable
internal fun RuleDeletableRow(
    text: String,
    enabled: Boolean,
    onRequestDelete: () -> Unit
) {
    val colors = RokBotPalette
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = 48.dp)
            .padding(start = 16.dp, end = 6.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(
            text = text,
            color = colors.textPrimary,
            fontSize = 15.sp,
            modifier = Modifier.weight(1f)
        )
        IconButton(
            onClick = onRequestDelete,
            enabled = enabled,
            modifier = Modifier.size(44.dp)
        ) {
            Icon(
                imageVector = Icons.Rounded.Close,
                contentDescription = tr("删除规则", "Delete rule"),
                tint = colors.danger,
                modifier = Modifier.size(18.dp)
            )
        }
    }
}

/**
 * Native Compose Input Suggestions subpage (`SettingsSubpageRoute.INPUT_SUGGESTIONS`),
 * matching `ref-12-input-suggestions.png` 1:1 with unified monochrome [InsetToggleRow] / [RokBotSwitch].
 */
@Composable
fun InputSuggestionsSubpage(
    repository: ChatRepository,
    onBack: () -> Unit
) {
    val state by repository.homeState.collectAsState()
    val colors = RokBotPalette
    val context = LocalContext.current
    val isZh = LocalIsChinese.current
    val haptics = rememberRokBotHaptics()
    val scope = rememberCoroutineScope()

    val settings = state.suggestionSettings
    var isSyncing by remember { mutableStateOf(false) }
    var isMutating by remember { mutableStateOf(false) }
    var offlineError by remember { mutableStateOf<String?>(null) }

    var newPhraseText by remember { mutableStateOf("") }
    var inlineEditingId by remember { mutableStateOf<String?>(null) }
    var editDraft by remember { mutableStateOf("") }
    var showClearHabitsConfirm by remember { mutableStateOf(false) }
    val snackbarHostState = remember { SnackbarHostState() }
    var draggingPhraseId by remember { mutableStateOf<String?>(null) }
    var dragOffsetY by remember { mutableFloatStateOf(0f) }
    var pendingDeleteIds by remember { mutableStateOf<Set<String>>(emptySet()) }

    fun loadSettings() {
        if (isSyncing) return
        isSyncing = true
        scope.launch {
            repository.refreshSuggestionSettings()
                .onSuccess {
                    offlineError = null
                }
                .onFailure { err ->
                    offlineError = err.message?.takeIf { it.isNotBlank() }
                        ?: if (isZh) "无法连接 Host，当前显示本地缓存" else "Host unreachable — showing cached settings"
                }
            isSyncing = false
        }
    }

    LaunchedEffect(Unit) { loadSettings() }

    val writesEnabled = offlineError == null && !isMutating

    fun mutateSettings(
        optimistic: SuggestionSettings,
        call: suspend () -> SuggestionSettings
    ) {
        val previous = settings
        isMutating = true
        repository.updateSuggestionSettingsLocal(optimistic)
        scope.launch {
            runCatching { call() }
                .onSuccess { updated ->
                    offlineError = null
                    repository.updateSuggestionSettingsLocal(updated)
                    repository.invalidateSuggestionsAndRefresh()
                }
                .onFailure { err ->
                    haptics.reject()
                    repository.updateSuggestionSettingsLocal(previous)
                    Toast.makeText(
                        context,
                        (if (isZh) "保存失败：" else "Save failed: ") + (err.message ?: ""),
                        Toast.LENGTH_LONG
                    ).show()
                }
            isMutating = false
        }
    }

    fun addQuickPhrase() {
        val cleaned = newPhraseText.replace(Regex("\\s+"), " ").trim().take(MAX_QUICK_PHRASE_LEN)
        if (cleaned.isEmpty() || !writesEnabled) return
        isMutating = true
        scope.launch {
            runCatching { repository.api.addQuickPhrase(cleaned) }
                .onSuccess { res ->
                    haptics.confirm()
                    newPhraseText = ""
                    repository.updateSuggestionSettingsLocal(
                        settings.copy(quickPhrases = res.quickPhrases, updatedAt = res.updatedAt)
                    )
                    repository.invalidateSuggestionsAndRefresh()
                }
                .onFailure { err ->
                    haptics.reject()
                    Toast.makeText(
                        context,
                        (if (isZh) "添加失败：" else "Add failed: ") + (err.message ?: ""),
                        Toast.LENGTH_LONG
                    ).show()
                }
            isMutating = false
        }
    }

    fun reorderPhrase(index: Int, delta: Int) {
        val target = index + delta
        val list = settings.quickPhrases
        if (!writesEnabled || target !in list.indices) return
        val reordered = list.toMutableList().apply {
            val item = removeAt(index)
            add(target, item)
        }
        val previous = settings
        isMutating = true
        haptics.tick()
        repository.updateSuggestionSettingsLocal(settings.copy(quickPhrases = reordered))
        scope.launch {
            runCatching { repository.api.reorderQuickPhrases(reordered.map { it.id }) }
                .onSuccess { res ->
                    if (res.quickPhrases.isNotEmpty()) {
                        repository.updateSuggestionSettingsLocal(
                            settings.copy(quickPhrases = res.quickPhrases, updatedAt = res.updatedAt)
                        )
                    }
                    repository.invalidateSuggestionsAndRefresh()
                }
                .onFailure { err ->
                    haptics.reject()
                    repository.updateSuggestionSettingsLocal(previous)
                    Toast.makeText(
                        context,
                        (if (isZh) "排序失败：" else "Reorder failed: ") + (err.message ?: ""),
                        Toast.LENGTH_SHORT
                    ).show()
                }
            isMutating = false
        }
    }

    fun deletePhraseWithUndo(phrase: QuickPhrase) {
        if (!writesEnabled) return
        val previous = settings
        val filtered = settings.quickPhrases.filterNot { it.id == phrase.id }
        pendingDeleteIds = pendingDeleteIds + phrase.id
        repository.updateSuggestionSettingsLocal(settings.copy(quickPhrases = filtered))
        haptics.destructiveConfirm()
        scope.launch {
            val result = snackbarHostState.showSnackbar(
                message = if (isZh) "已删除「${phrase.text}」" else "Deleted \"${phrase.text}\"",
                actionLabel = if (isZh) "撤销" else "Undo",
                duration = SnackbarDuration.Short
            )
            if (result == SnackbarResult.ActionPerformed) {
                pendingDeleteIds = pendingDeleteIds - phrase.id
                repository.updateSuggestionSettingsLocal(previous)
                haptics.tick()
                return@launch
            }
            isMutating = true
            runCatching { repository.api.deleteQuickPhrase(phrase.id) }
                .onSuccess { res ->
                    val nextList = if (res.quickPhrases.isNotEmpty() || previous.quickPhrases.size <= 1) {
                        res.quickPhrases
                    } else {
                        previous.quickPhrases.filterNot { it.id == phrase.id }
                    }
                    repository.updateSuggestionSettingsLocal(
                        settings.copy(quickPhrases = nextList, updatedAt = res.updatedAt)
                    )
                    repository.invalidateSuggestionsAndRefresh()
                }
                .onFailure { err ->
                    haptics.reject()
                    repository.updateSuggestionSettingsLocal(previous)
                    Toast.makeText(
                        context,
                        (if (isZh) "删除失败：" else "Delete failed: ") + (err.message ?: ""),
                        Toast.LENGTH_LONG
                    ).show()
                }
            pendingDeleteIds = pendingDeleteIds - phrase.id
            isMutating = false
        }
    }

    fun commitInlineEdit(phrase: QuickPhrase) {
        val cleaned = editDraft.replace(Regex("\\s+"), " ").trim().take(MAX_QUICK_PHRASE_LEN)
        if (cleaned.isEmpty() || cleaned == phrase.text) {
            inlineEditingId = null
            return
        }
        isMutating = true
        scope.launch {
            runCatching { repository.api.updateQuickPhrase(phrase.id, cleaned) }
                .onSuccess { res ->
                    haptics.confirm()
                    inlineEditingId = null
                    repository.updateSuggestionSettingsLocal(
                        settings.copy(quickPhrases = res.quickPhrases, updatedAt = res.updatedAt)
                    )
                    repository.invalidateSuggestionsAndRefresh()
                }
                .onFailure { err ->
                    haptics.reject()
                    Toast.makeText(
                        context,
                        (if (isZh) "更新失败：" else "Update failed: ") + (err.message ?: ""),
                        Toast.LENGTH_LONG
                    ).show()
                }
            isMutating = false
        }
    }

    fun commitReorderedList(reordered: List<QuickPhrase>, previous: SuggestionSettings) {
        isMutating = true
        scope.launch {
            runCatching { repository.api.reorderQuickPhrases(reordered.map { it.id }) }
                .onSuccess { res ->
                    if (res.quickPhrases.isNotEmpty()) {
                        repository.updateSuggestionSettingsLocal(
                            settings.copy(quickPhrases = res.quickPhrases, updatedAt = res.updatedAt)
                        )
                    }
                    repository.invalidateSuggestionsAndRefresh()
                }
                .onFailure { err ->
                    haptics.reject()
                    repository.updateSuggestionSettingsLocal(previous)
                    Toast.makeText(
                        context,
                        (if (isZh) "排序失败：" else "Reorder failed: ") + (err.message ?: ""),
                        Toast.LENGTH_SHORT
                    ).show()
                }
            isMutating = false
        }
    }

    Box(modifier = Modifier.fillMaxSize()) {
    SubpageScaffold(
        title = tr("对话与流式", "Chat & Streaming"),
        onBack = onBack,
        trailingAction = {
            if (isSyncing) {
                Box(
                    modifier = Modifier.size(40.dp),
                    contentAlignment = Alignment.Center
                ) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(18.dp),
                        strokeWidth = 2.dp,
                        color = colors.textPrimary
                    )
                }
            } else {
                CircleIconButton(
                    icon = Icons.Rounded.Refresh,
                    contentDescription = tr("刷新", "Refresh"),
                    onClick = { loadSettings() }
                )
            }
        }
    ) {
        Column(
            modifier = Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState())
        ) {
            if (offlineError != null) {
                Surface(
                    shape = RoundedCornerShape(RokBotRadius.card),
                    color = colors.danger.copy(alpha = if (colors.isDark) 0.16f else 0.08f),
                    border = BorderStroke(RokBotSize.border, colors.danger.copy(alpha = 0.35f)),
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = 4.dp, bottom = 8.dp)
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.CloudOff,
                            contentDescription = null,
                            tint = colors.danger,
                            modifier = Modifier.size(20.dp)
                        )
                        Spacer(Modifier.width(10.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = tr("无法连接 Host（显示缓存）", "Host unreachable (cached)"),
                                color = colors.textPrimary,
                                fontSize = 13.5.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                            Text(
                                text = offlineError.orEmpty(),
                                color = colors.textSecondary,
                                fontSize = 12.sp,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                        Spacer(Modifier.width(8.dp))
                        Button(
                            onClick = { loadSettings() },
                            enabled = !isSyncing,
                            shape = RoundedCornerShape(RokBotRadius.pill),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = colors.accent,
                                contentColor = colors.accentText
                            ),
                            contentPadding = PaddingValues(horizontal = 14.dp, vertical = 6.dp)
                        ) {
                            Text(tr("重试", "Retry"), fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
            }

            // Section 0: Chat Replies (Streaming)
            SectionLabel(tr("对话回复", "Chat Replies"))
            InsetGroup {
                InsetToggleRow(
                    title = tr("流式回答", "Streaming replies"),
                    subtitle = tr(
                        "开启后边生成边显示，关闭则完成后一次性展示（默认关闭）",
                        "Stream replies live as they generate (default off)"
                    ),
                    checked = state.streamingReplies,
                    leadingIcon = Icons.Rounded.GraphicEq,
                    onCheckedChange = { enabled ->
                        haptics.tick()
                        repository.setStreamingReplies(enabled)
                    }
                )
            }

            // Section 1: Switches
            SectionLabel(tr("开关", "Switches"))
            InsetGroup {
                InsetToggleRow(
                    title = tr("输入建议", "Input Suggestions"),
                    subtitle = tr(
                        "输入框聚焦时显示常用语与快捷建议，点击直接发送",
                        "Show quick phrases and smart replies on focus; tap to send"
                    ),
                    checked = settings.enabled,
                    enabled = writesEnabled,
                    onCheckedChange = { next ->
                        mutateSettings(settings.copy(enabled = next)) {
                            repository.api.updateSuggestionSettings(enabled = next)
                        }
                    }
                )
                InsetDivider()
                InsetToggleRow(
                    title = tr("AI 生成建议", "AI-Generated Suggestions"),
                    subtitle = tr(
                        "根据当前对话上下文由模型自动生成回复建议",
                        "Generate contextual replies from conversation history"
                    ),
                    checked = settings.aiEnabled,
                    enabled = writesEnabled && settings.enabled,
                    onCheckedChange = { next ->
                        mutateSettings(settings.copy(aiEnabled = next)) {
                            repository.api.updateSuggestionSettings(aiEnabled = next)
                        }
                    }
                )
                InsetDivider()
                InsetToggleRow(
                    title = tr("输入补全", "Inline Completion"),
                    subtitle = tr(
                        "输入时以灰色文字预测后续内容，点按补全即可采用",
                        "Predict the rest of your message in gray while typing; tap to accept"
                    ),
                    checked = settings.completionEnabled,
                    enabled = writesEnabled,
                    onCheckedChange = { next ->
                        mutateSettings(settings.copy(completionEnabled = next)) {
                            repository.api.updateSuggestionSettings(completionEnabled = next)
                        }
                    }
                )
            }

            // Section 2: Personalization (both gated on master settings.enabled!)
            SectionLabel(tr("个性化", "Personalization"))
            InsetGroup {
                InsetToggleRow(
                    title = tr("根据习惯学习", "Learn From My Habits"),
                    subtitle = tr(
                        "参考你常发的话和点选记录，让建议更像你会说的话；仅保存在你的 Host 上",
                        "Use the messages you often send and the suggestions you pick; stored only on your Host"
                    ),
                    checked = settings.learningEnabled,
                    enabled = writesEnabled && settings.enabled,
                    onCheckedChange = { next ->
                        mutateSettings(settings.copy(learningEnabled = next)) {
                            repository.api.updateSuggestionSettings(learningEnabled = next)
                        }
                    }
                )
                InsetDivider()
                InsetToggleRow(
                    title = tr("本地补全", "Local Completion"),
                    subtitle = tr(
                        "输入时匹配常用语和你常发的话，点按填入输入框",
                        "While typing, match quick phrases and your frequent messages; tap to fill the input"
                    ),
                    checked = settings.localCompletionEnabled,
                    enabled = writesEnabled && settings.enabled,
                    onCheckedChange = { next ->
                        mutateSettings(settings.copy(localCompletionEnabled = next)) {
                            repository.api.updateSuggestionSettings(localCompletionEnabled = next)
                        }
                    }
                )
            }

            Spacer(Modifier.height(12.dp))
            OutlinedButton(
                onClick = { showClearHabitsConfirm = true },
                enabled = writesEnabled,
                shape = RoundedCornerShape(RokBotRadius.pill),
                border = BorderStroke(RokBotSize.border, colors.border),
                colors = ButtonDefaults.outlinedButtonColors(
                    containerColor = colors.bgCard,
                    contentColor = colors.textPrimary
                ),
                contentPadding = PaddingValues(horizontal = 18.dp, vertical = 10.dp)
            ) {
                Text(
                    text = tr("清空学习记录", "Clear Learned Habits"),
                    fontSize = 14.sp,
                    fontWeight = FontWeight.SemiBold
                )
            }

            // Section 3: Quick Phrases
            SectionLabel(tr("自定义常用语", "Quick Phrases"))
            Text(
                text = tr(
                    "常用语显示在 AI 建议之前，在所有设备间同步。空会话仅显示常用语。",
                    "Shown before AI suggestions and synced across devices. Empty chats only show quick phrases."
                ),
                color = colors.textSecondary,
                fontSize = 13.sp,
                lineHeight = 18.sp,
                modifier = Modifier.padding(start = 4.dp, end = 4.dp, bottom = 10.dp)
            )

            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically
            ) {
                OutlinedTextField(
                    value = newPhraseText,
                    onValueChange = { if (it.length <= MAX_QUICK_PHRASE_LEN) newPhraseText = it },
                    placeholder = {
                        Text(
                            text = tr("输入常用语，例如：继续、总结一下", "Add a quick phrase, e.g. Continue"),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    },
                    singleLine = true,
                    enabled = writesEnabled,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { addQuickPhrase() }),
                    shape = RoundedCornerShape(16.dp),
                    modifier = Modifier.weight(1f)
                )
                Spacer(Modifier.width(8.dp))
                Button(
                    onClick = { addQuickPhrase() },
                    enabled = writesEnabled && newPhraseText.trim().isNotEmpty(),
                    shape = RoundedCornerShape(RokBotRadius.pill),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = colors.accent,
                        contentColor = colors.accentText
                    ),
                    contentPadding = PaddingValues(horizontal = 18.dp, vertical = 12.dp),
                    modifier = Modifier.heightIn(min = 48.dp)
                ) {
                    Text(tr("添加", "Add"), fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                }
            }

            Spacer(Modifier.height(12.dp))
            InsetGroup {
                if (settings.quickPhrases.isEmpty()) {
                    Text(
                        text = tr("暂未添加常用语", "No quick phrases yet"),
                        color = colors.textMuted,
                        fontSize = 13.5.sp,
                        textAlign = TextAlign.Center,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(vertical = 20.dp, horizontal = 16.dp)
                    )
                } else {
                    val density = LocalDensity.current
                    val rowStepPx = with(density) { 56.dp.toPx() }
                    var dragStartSnapshot by remember { mutableStateOf<SuggestionSettings?>(null) }

                    settings.quickPhrases.forEachIndexed { idx, phrase ->
                        if (idx > 0) InsetDivider()
                        val isDragging = draggingPhraseId == phrase.id
                        val isInlineEditing = inlineEditingId == phrase.id
                        val dismissState = rememberSwipeToDismissBoxState(
                            confirmValueChange = { value ->
                                if (value == SwipeToDismissBoxValue.EndToStart && writesEnabled && !isInlineEditing) {
                                    deletePhraseWithUndo(phrase)
                                    true
                                } else {
                                    false
                                }
                            }
                        )

                        SwipeToDismissBox(
                            state = dismissState,
                            enableDismissFromStartToEnd = false,
                            enableDismissFromEndToStart = writesEnabled && !isInlineEditing && draggingPhraseId == null,
                            backgroundContent = {
                                Box(
                                    modifier = Modifier
                                        .fillMaxSize()
                                        .background(colors.danger.copy(alpha = 0.9f))
                                        .padding(horizontal = 16.dp),
                                    contentAlignment = Alignment.CenterEnd
                                ) {
                                    Icon(
                                        imageVector = Icons.Rounded.DeleteOutline,
                                        contentDescription = tr("删除", "Delete"),
                                        tint = Color.White
                                    )
                                }
                            }
                        ) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .zIndex(if (isDragging) 10f else 0f)
                                    .offset { IntOffset(0, if (isDragging) dragOffsetY.roundToInt() else 0) }
                                    .background(if (isDragging) colors.bgSurface2 else colors.bgPaper)
                                    .defaultMinSize(minHeight = 56.dp)
                                    .padding(start = 8.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Icon(
                                    imageVector = Icons.Rounded.DragIndicator,
                                    contentDescription = tr("拖动排序", "Drag to reorder"),
                                    tint = colors.textMuted,
                                    modifier = Modifier
                                        .size(32.dp)
                                        .padding(6.dp)
                                        .pointerInput(phrase.id, settings.quickPhrases.size, writesEnabled) {
                                            if (!writesEnabled) return@pointerInput
                                            detectVerticalDragGestures(
                                                onDragStart = {
                                                    draggingPhraseId = phrase.id
                                                    dragOffsetY = 0f
                                                    dragStartSnapshot = settings
                                                    haptics.tick()
                                                },
                                                onDragEnd = {
                                                    val snap = dragStartSnapshot
                                                    draggingPhraseId = null
                                                    dragOffsetY = 0f
                                                    dragStartSnapshot = null
                                                    if (snap != null) {
                                                        commitReorderedList(settings.quickPhrases, snap)
                                                    }
                                                },
                                                onDragCancel = {
                                                    val snap = dragStartSnapshot
                                                    draggingPhraseId = null
                                                    dragOffsetY = 0f
                                                    dragStartSnapshot = null
                                                    if (snap != null) {
                                                        repository.updateSuggestionSettingsLocal(snap)
                                                    }
                                                },
                                                onVerticalDrag = { change, dragAmount ->
                                                    change.consume()
                                                    dragOffsetY += dragAmount
                                                    val curList = settings.quickPhrases
                                                    val curIdx = curList.indexOfFirst { it.id == phrase.id }
                                                    if (curIdx >= 0) {
                                                        if (dragOffsetY > rowStepPx * 0.65f && curIdx < curList.lastIndex) {
                                                            val swapped = curList.toMutableList().apply {
                                                                val item = removeAt(curIdx)
                                                                add(curIdx + 1, item)
                                                            }
                                                            repository.updateSuggestionSettingsLocal(settings.copy(quickPhrases = swapped))
                                                            dragOffsetY -= rowStepPx
                                                            haptics.tick()
                                                        } else if (dragOffsetY < -rowStepPx * 0.65f && curIdx > 0) {
                                                            val swapped = curList.toMutableList().apply {
                                                                val item = removeAt(curIdx)
                                                                add(curIdx - 1, item)
                                                            }
                                                            repository.updateSuggestionSettingsLocal(settings.copy(quickPhrases = swapped))
                                                            dragOffsetY += rowStepPx
                                                            haptics.tick()
                                                        }
                                                    }
                                                }
                                            )
                                        }
                                )
                                if (isInlineEditing) {
                                    OutlinedTextField(
                                        value = editDraft,
                                        onValueChange = { if (it.length <= MAX_QUICK_PHRASE_LEN) editDraft = it },
                                        singleLine = true,
                                        enabled = !isMutating,
                                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                                        keyboardActions = KeyboardActions(onDone = { commitInlineEdit(phrase) }),
                                        shape = RoundedCornerShape(RokBotRadius.input),
                                        modifier = Modifier
                                            .weight(1f)
                                            .padding(vertical = 2.dp)
                                    )
                                    IconButton(
                                        onClick = { commitInlineEdit(phrase) },
                                        enabled = !isMutating && editDraft.trim().isNotEmpty(),
                                        modifier = Modifier.size(40.dp)
                                    ) {
                                        Icon(
                                            imageVector = Icons.Rounded.Check,
                                            contentDescription = tr("保存", "Save"),
                                            tint = colors.accent,
                                            modifier = Modifier.size(20.dp)
                                        )
                                    }
                                    IconButton(
                                        onClick = { inlineEditingId = null },
                                        enabled = !isMutating,
                                        modifier = Modifier.size(40.dp)
                                    ) {
                                        Icon(
                                            imageVector = Icons.Rounded.Close,
                                            contentDescription = tr("取消", "Cancel"),
                                            tint = colors.textMuted,
                                            modifier = Modifier.size(20.dp)
                                        )
                                    }
                                } else {
                                    Text(
                                        text = phrase.text,
                                        color = colors.textPrimary,
                                        fontSize = 14.5.sp,
                                        maxLines = 2,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier
                                            .weight(1f)
                                            .clickable(enabled = writesEnabled) {
                                                inlineEditingId = phrase.id
                                                editDraft = phrase.text
                                            }
                                            .padding(vertical = 6.dp)
                                    )
                                    IconButton(
                                        onClick = {
                                            inlineEditingId = phrase.id
                                            editDraft = phrase.text
                                        },
                                        enabled = writesEnabled,
                                        modifier = Modifier.size(40.dp)
                                    ) {
                                        Icon(
                                            imageVector = Icons.Rounded.Edit,
                                            contentDescription = tr("编辑", "Edit"),
                                            tint = colors.textSecondary.copy(alpha = if (writesEnabled) 1f else 0.35f),
                                            modifier = Modifier.size(18.dp)
                                        )
                                    }
                                    IconButton(
                                        onClick = { deletePhraseWithUndo(phrase) },
                                        enabled = writesEnabled,
                                        modifier = Modifier.size(40.dp)
                                    ) {
                                        Icon(
                                            imageVector = Icons.Rounded.DeleteOutline,
                                            contentDescription = tr("删除", "Delete"),
                                            tint = colors.danger.copy(alpha = if (writesEnabled) 1f else 0.35f),
                                            modifier = Modifier.size(19.dp)
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }

            Spacer(Modifier.height(32.dp))
        }
    }

    if (showClearHabitsConfirm) {
        AlertDialog(
            onDismissRequest = { if (!isMutating) showClearHabitsConfirm = false },
            containerColor = colors.bgCard,
            title = { Text(tr("清空学习记录？", "Clear Learned Habits?"), color = colors.textPrimary) },
            text = {
                Text(
                    text = tr(
                        "将删除 Host 上为每个 Bot 学到的常用说法和点选记录，常用语不受影响。",
                        "Deletes the habits and pick history learned for every Bot on your Host. Quick phrases are kept."
                    ),
                    color = colors.textSecondary
                )
            },
            confirmButton = {
                TextButton(
                    enabled = !isMutating,
                    onClick = {
                        isMutating = true
                        scope.launch {
                            runCatching { repository.api.clearSuggestionHabits() }
                                .onSuccess {
                                    showClearHabitsConfirm = false
                                    haptics.confirm()
                                    repository.invalidateSuggestionsAndRefresh()
                                    Toast.makeText(
                                        context,
                                        if (isZh) "已清空学习记录" else "Learned habits cleared",
                                        Toast.LENGTH_SHORT
                                    ).show()
                                }
                                .onFailure { err ->
                                    haptics.reject()
                                    Toast.makeText(
                                        context,
                                        (if (isZh) "清空失败：" else "Clear failed: ") + (err.message ?: ""),
                                        Toast.LENGTH_LONG
                                    ).show()
                                }
                            isMutating = false
                        }
                    }
                ) {
                    Text(tr("清空", "Clear"), color = colors.danger)
                }
            },
            dismissButton = {
                TextButton(enabled = !isMutating, onClick = { showClearHabitsConfirm = false }) {
                    Text(tr("取消", "Cancel"), color = colors.textSecondary)
                }
            }
        )
    }

    SnackbarHost(
        hostState = snackbarHostState,
        modifier = Modifier
            .align(Alignment.BottomCenter)
            .navigationBarsPadding()
            .padding(16.dp)
    )
    }
}
