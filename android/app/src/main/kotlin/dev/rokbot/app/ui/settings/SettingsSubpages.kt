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

internal const val MAX_QUICK_PHRASE_LEN = 120
internal const val PREF_LANG_VARIANT = "interface_language_variant"

enum class SettingsSubpageRoute(val route: String) {
    APPEARANCE("appearance"),
    LANGUAGE("language"),
    TIMEZONE("timezone"),
    SOUND_PREVIEW("sound_preview"),
    HAPTICS("haptics"),
    AUTO_REVIEW("auto_review"),
    CONNECTORS("connectors"),
    INPUT_SUGGESTIONS("input_suggestions"),
    ACCOUNT_PROFILE("account_profile"),
    MODELS("models"),
    DIAGNOSTICS("diagnostics"),
    WIDGET_STYLE("widget_style")
}

internal fun friendlySoundLabel(soundKey: String, isZh: Boolean): String {
    val norm = soundKey.trim().lowercase().replace('-', '_')
    return when (norm) {
        "ping_1_open_blip", "1_open_blip" -> if (isZh) "轻柔提示音" else "Open Blip"
        "ping_2_tick", "2_tick" -> if (isZh) "清脆滴答" else "Tick"
        "ping_3_double_tick", "3_double_tick" -> if (isZh) "双响提示" else "Double Tick"
        "ping_4_chime_a", "4_chime_a" -> if (isZh) "铃音 A" else "Chime A"
        "ping_5_chime_b", "5_chime_b" -> if (isZh) "铃音 B" else "Chime B"
        "custom" -> if (isZh) "自定义" else "Custom"
        else -> if (isZh) "轻柔提示音" else "Open Blip"
    }
}

@Composable
internal fun friendlySoundLabel(soundKey: String): String {
    val norm = soundKey.trim().lowercase().replace('-', '_')
    return when (norm) {
        "ping_1_open_blip", "1_open_blip" -> tr("轻柔提示音", "Open Blip")
        "ping_2_tick", "2_tick" -> tr("清脆滴答", "Tick")
        "ping_3_double_tick", "3_double_tick" -> tr("双响提示", "Double Tick")
        "ping_4_chime_a", "4_chime_a" -> tr("铃音 A", "Chime A")
        "ping_5_chime_b", "5_chime_b" -> tr("铃音 B", "Chime B")
        "custom" -> tr("自定义", "Custom")
        else -> tr("轻柔提示音", "Open Blip")
    }
}

internal fun soundKeyToHostId(soundKey: String): String {
    val norm = soundKey.trim().lowercase().replace('_', '-')
    return when {
        norm.startsWith("ping-") -> norm
        else -> "ping-1-open-blip"
    }
}

internal fun readEffectiveLanguageKey(context: Context, repoLang: String): String {
    if (repoLang == "auto") return "auto"
    if (repoLang == "zh") {
        val variant = runCatching { Storage.getStringPref(context, PREF_LANG_VARIANT, "") }.getOrDefault("")
        if (variant == "zh-TW") return "zh-TW"
        return "zh-CN"
    }
    return dev.rokbot.nativeapp.Localize.normalizeLocaleCode(repoLang)
}

internal fun friendlyLanguageLabel(langKey: String, isZh: Boolean): String {
    if (langKey == "auto") return if (isZh) "跟随系统" else "System"
    return dev.rokbot.nativeapp.Localize.findEntry(langKey).nativeName
}

@Composable
internal fun friendlyLanguageLabel(langKey: String): String {
    if (langKey == "auto") return tr("跟随系统", "System")
    return dev.rokbot.nativeapp.Localize.findEntry(langKey).nativeName
}

@Composable
internal fun SubpageScaffold(
    title: String,
    onBack: () -> Unit,
    trailingAction: (@Composable RowScope.() -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit
) {
    val colors = RokBotPalette
    val pageBg = if (colors.isDark) colors.bgPaper else colors.bgSidebar
    Scaffold(containerColor = pageBg) { innerPadding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .padding(horizontal = 16.dp)
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                CircleIconButton(
                    icon = Icons.AutoMirrored.Rounded.ArrowBack,
                    contentDescription = tr("返回", "Back"),
                    onClick = onBack
                )
                Spacer(Modifier.width(12.dp))
                Text(
                    text = title,
                    color = colors.textPrimary,
                    fontSize = 19.sp,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f)
                )
                if (trailingAction != null) {
                    trailingAction()
                }
            }
            content()
        }
    }
}

@Composable
fun AppearanceSubpage(
    repository: ChatRepository,
    onBack: () -> Unit,
    onOpenAvatarStyle: () -> Unit = {},
    onOpenLanguage: () -> Unit = {},
    onOpenHaptics: () -> Unit = {}
) {
    val state by repository.homeState.collectAsState()
    val colors = RokBotPalette
    val context = LocalContext.current
    val isZh = LocalIsChinese.current
    val haptics = rememberRokBotHaptics()
    val options = listOf(
        "auto" to tr("跟随系统", "System"),
        "light" to tr("浅色", "Light"),
        "dark" to tr("深色", "Dark")
    )
    var previewSwatchHex by remember {
        mutableStateOf(
            state.agents.firstOrNull { it.avatarColor.isNotBlank() }?.avatarColor ?: "#10B981"
        )
    }
    val swatches = listOf("#10B981", "#3B82F6", "#8B5CF6", "#F97316", "#EC4899")

    SubpageScaffold(title = tr("外观与交互", "Appearance & Interaction"), onBack = onBack) {
        Column(
            modifier = Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Spacer(Modifier.height(4.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                options.forEach { (key, label) ->
                    val selected = state.appearance == key
                    AppearanceMiniChatPreviewCard(
                        mode = key,
                        label = label,
                        selected = selected,
                        onClick = {
                            haptics.tick()
                            repository.setAppearance(key)
                        },
                        modifier = Modifier.weight(1f)
                    )
                }
            }

            SectionLabel(tr("聊天个性化", "Chat Personalization"))
            InsetGroup {
                InsetToggleRow(
                    title = tr("聊天中使用 Bot 主题色", "Bot Color in Chat"),
                    subtitle = tr("使用每个 Bot 的主题色柔和点缀聊天界面", "Tint chat accents subtly with each Bot's color"),
                    checked = state.botColorInChat,
                    leadingIcon = Icons.Rounded.Palette,
                    onCheckedChange = { enabled ->
                        haptics.tick()
                        repository.setBotColorInChat(enabled)
                    }
                )
                InsetDivider()
                val rawTint = runCatching { Color(android.graphics.Color.parseColor(previewSwatchHex)) }
                    .getOrDefault(colors.accent)
                val liveTint by animateColorAsState(
                    targetValue = if (state.botColorInChat) rawTint else colors.textSecondary,
                    label = "botColorPreviewTint"
                )
                Column(
                    modifier = Modifier.padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = tr("实时色彩预览", "Live Swatch Preview"),
                            color = colors.textMuted,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            swatches.forEach { hex ->
                                val c = Color(android.graphics.Color.parseColor(hex))
                                val active = previewSwatchHex.equals(hex, ignoreCase = true)
                                Box(
                                    modifier = Modifier
                                        .size(20.dp)
                                        .clip(CircleShape)
                                        .background(c)
                                        .border(
                                            width = if (active) 2.dp else 0.dp,
                                            color = if (active) colors.textPrimary else Color.Transparent,
                                            shape = CircleShape
                                        )
                                        .clickable {
                                            haptics.tick()
                                            previewSwatchHex = hex
                                        }
                                )
                            }
                        }
                    }
                    Surface(
                        shape = RoundedCornerShape(RokBotRadius.input),
                        color = colors.bgSidebar,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(
                            modifier = Modifier.padding(12.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Box(
                                    modifier = Modifier
                                        .size(24.dp)
                                        .clip(CircleShape)
                                        .background(liveTint.copy(alpha = 0.22f)),
                                    contentAlignment = Alignment.Center
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .size(10.dp)
                                            .clip(CircleShape)
                                            .background(liveTint)
                                    )
                                }
                                Surface(
                                    shape = RoundedCornerShape(12.dp),
                                    color = liveTint.copy(alpha = if (state.botColorInChat) 0.14f else 0.08f),
                                    border = BorderStroke(0.8.dp, liveTint.copy(alpha = 0.28f))
                                ) {
                                    Text(
                                        text = tr("已按当前主题色渲染 Bot 气泡", "Previewing live Bot accent tint"),
                                        color = colors.textPrimary,
                                        fontSize = 12.sp,
                                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp)
                                    )
                                }
                            }
                        }
                    }
                }
            }

            SectionLabel(tr("图标、语言与触感", "Icon, Language & Haptics"))
            InsetGroup {
                val curAvatarStyle = BotAvatarStyle.fromId(state.avatarStyle)
                InsetNavRow(
                    title = tr("Bot 图标样式", "Bot Icon Style"),
                    trailingText = tr(curAvatarStyle.nameZh, curAvatarStyle.nameEn),
                    leadingIcon = Icons.Rounded.Style,
                    onClick = onOpenAvatarStyle
                )
                InsetDivider()
                val effLang = readEffectiveLanguageKey(context, state.language)
                InsetNavRow(
                    title = tr("语言", "Language"),
                    trailingText = friendlyLanguageLabel(effLang),
                    leadingIcon = Icons.Rounded.Translate,
                    onClick = onOpenLanguage
                )
                InsetDivider()
                InsetNavRow(
                    title = tr("触感反馈", "Haptics"),
                    trailingText = if (state.hapticsEnabled) tr("开", "On") else tr("关", "Off"),
                    leadingIcon = Icons.Rounded.Vibration,
                    onClick = onOpenHaptics
                )
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}

@Composable
internal fun AppearanceMiniChatPreviewCard(
    mode: String,
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val colors = RokBotPalette
    Surface(
        shape = RoundedCornerShape(RokBotRadius.card),
        color = colors.bgPaper,
        border = BorderStroke(
            width = if (selected) 2.dp else 0.8.dp,
            color = if (selected) colors.accent else colors.border
        ),
        modifier = modifier
            .clip(RoundedCornerShape(RokBotRadius.card))
            .clickable(onClick = onClick)
    ) {
        Column(
            modifier = Modifier.padding(8.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(74.dp)
                    .clip(RoundedCornerShape(RokBotRadius.input))
            ) {
                when (mode) {
                    "light" -> MiniPreviewPane(dark = false, modifier = Modifier.fillMaxSize())
                    "dark" -> MiniPreviewPane(dark = true, modifier = Modifier.fillMaxSize())
                    else -> Row(modifier = Modifier.fillMaxSize()) {
                        MiniPreviewPane(dark = false, modifier = Modifier.weight(1f).fillMaxHeight())
                        MiniPreviewPane(dark = true, modifier = Modifier.weight(1f).fillMaxHeight())
                    }
                }
            }
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                if (selected) {
                    Icon(
                        Icons.Rounded.CheckCircle,
                        contentDescription = null,
                        tint = colors.accent,
                        modifier = Modifier.size(14.dp)
                    )
                }
                Text(
                    text = label,
                    color = if (selected) colors.accent else colors.textPrimary,
                    fontSize = 12.sp,
                    fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                    maxLines = 1
                )
            }
        }
    }
}

@Composable
internal fun MiniPreviewPane(dark: Boolean, modifier: Modifier = Modifier) {
    val bg = if (dark) Color(0xFF141519) else Color(0xFFF6F6F2)
    val botBubble = if (dark) Color(0xFF23252C) else Color(0xFFFFFFFF)
    val userBubble = if (dark) Color(0xFF3A7AFE) else Color(0xFF1A1A1A)
    Column(
        modifier = modifier
            .background(bg)
            .padding(8.dp),
        verticalArrangement = Arrangement.SpaceBetween
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth(0.75f)
                .height(14.dp)
                .clip(RoundedCornerShape(6.dp))
                .background(botBubble)
        )
        Box(
            modifier = Modifier
                .align(Alignment.End)
                .fillMaxWidth(0.62f)
                .height(14.dp)
                .clip(RoundedCornerShape(6.dp))
                .background(userBubble)
        )
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(10.dp)
                .clip(RoundedCornerShape(5.dp))
                .background(botBubble.copy(alpha = 0.7f))
        )
    }
}

@Composable
fun LanguageSubpage(
    repository: ChatRepository,
    onBack: () -> Unit
) {
    val state by repository.homeState.collectAsState()
    val context = LocalContext.current
    val haptics = rememberRokBotHaptics()
    var search by remember { mutableStateOf("") }
    val selectedKey = readEffectiveLanguageKey(context, state.language)
    val allOptions = remember {
        dev.rokbot.nativeapp.Localize.SUPPORTED_LOCALES.map { Triple(it.code, it.nativeName, it.englishName) }
    }
    val filteredOptions = remember(search) {
        val q = search.trim().lowercase()
        if (q.isEmpty()) allOptions
        else allOptions.filter { (code, native, english) ->
            code.lowercase().contains(q) || native.lowercase().contains(q) || english.lowercase().contains(q)
        }
    }
    SubpageScaffold(title = tr("语言", "Language"), onBack = onBack) {
        Spacer(Modifier.height(8.dp))
        OutlinedTextField(
            value = search,
            onValueChange = { search = it },
            singleLine = true,
            leadingIcon = { Icon(Icons.Rounded.Search, contentDescription = null) },
            trailingIcon = {
                if (search.isNotEmpty()) {
                    IconButton(onClick = { search = "" }) {
                        Icon(Icons.Rounded.Close, contentDescription = tr("清除", "Clear"))
                    }
                }
            },
            placeholder = { Text(tr("搜索语言…", "Search languages...")) },
            shape = RoundedCornerShape(RokBotRadius.pill),
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 4.dp, vertical = 6.dp)
        )
        Spacer(Modifier.height(6.dp))
        Column(
            modifier = Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState())
        ) {
            InsetGroup {
                if (search.isBlank()) {
                    InsetNavRow(
                        title = tr("跟随系统", "System"),
                        trailingIcon = if (selectedKey == "auto") Icons.Rounded.Check else null,
                        onClick = {
                            haptics.tick()
                            repository.setLanguage("auto")
                        }
                    )
                }
                filteredOptions.forEachIndexed { idx, (key, nativeName, englishName) ->
                    if (idx > 0 || search.isBlank()) InsetDivider()
                    InsetNavRow(
                        title = nativeName,
                        subtitle = if (nativeName != englishName) englishName else null,
                        trailingIcon = if (selectedKey == key) Icons.Rounded.Check else null,
                        onClick = {
                            haptics.tick()
                            repository.setLanguage(key)
                        }
                    )
                }
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}

@Composable
fun LanguagePickerDialog(
    currentLangKey: String,
    onSelect: (String) -> Unit,
    onDismiss: () -> Unit
) {
    val haptics = rememberRokBotHaptics()
    val colors = RokBotPalette
    var search by remember { mutableStateOf("") }
    val allOptions = remember {
        dev.rokbot.nativeapp.Localize.SUPPORTED_LOCALES.map { Triple(it.code, it.nativeName, it.englishName) }
    }
    val filteredOptions = remember(search) {
        val q = search.trim().lowercase()
        if (q.isEmpty()) allOptions
        else allOptions.filter { (code, native, english) ->
            code.lowercase().contains(q) || native.lowercase().contains(q) || english.lowercase().contains(q)
        }
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = colors.bgCard,
        title = { Text(tr("语言", "Language"), color = colors.textPrimary, fontWeight = FontWeight.SemiBold) },
        text = {
            Column(modifier = Modifier.fillMaxWidth().heightIn(max = 420.dp)) {
                OutlinedTextField(
                    value = search,
                    onValueChange = { search = it },
                    singleLine = true,
                    leadingIcon = { Icon(Icons.Rounded.Search, contentDescription = null) },
                    trailingIcon = {
                        if (search.isNotEmpty()) {
                            IconButton(onClick = { search = "" }) {
                                Icon(Icons.Rounded.Close, contentDescription = tr("清除", "Clear"))
                            }
                        }
                    },
                    placeholder = { Text(tr("搜索语言…", "Search languages...")) },
                    shape = RoundedCornerShape(RokBotRadius.pill),
                    modifier = Modifier.fillMaxWidth()
                )
                Spacer(Modifier.height(10.dp))
                LazyColumn(modifier = Modifier.fillMaxWidth().weight(1f, fill = false)) {
                    if (search.isBlank()) {
                        item(key = "auto") {
                            InsetNavRow(
                                title = tr("跟随系统", "System"),
                                trailingIcon = if (currentLangKey == "auto") Icons.Rounded.Check else null,
                                onClick = {
                                    haptics.tick()
                                    onSelect("auto")
                                    onDismiss()
                                }
                            )
                            InsetDivider()
                        }
                    }
                    items(filteredOptions, key = { it.first }) { (key, nativeName, englishName) ->
                        InsetNavRow(
                            title = nativeName,
                            subtitle = if (nativeName != englishName) englishName else null,
                            trailingIcon = if (currentLangKey == key) Icons.Rounded.Check else null,
                            onClick = {
                                haptics.tick()
                                onSelect(key)
                                onDismiss()
                            }
                        )
                        InsetDivider()
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) {
                Text(tr("关闭", "Close"), color = colors.textPrimary)
            }
        }
    )
}

@Composable
fun TimezoneSubpage(
    repository: ChatRepository,
    onBack: () -> Unit
) {
    val state by repository.homeState.collectAsState()
    val context = LocalContext.current
    val isZh = LocalIsChinese.current
    val haptics = rememberRokBotHaptics()
    val scope = rememberCoroutineScope()
    var search by remember { mutableStateOf("") }
    var saving by remember { mutableStateOf(false) }

    val allZones = remember { ZoneId.getAvailableZoneIds().sorted() }
    val currentZone = state.hostSettings.userTimeZone.ifBlank { ZoneId.systemDefault().id }
    val filteredZones = remember(search, currentZone) {
        if (search.isBlank()) {
            // Pin currently selected timezone at top, followed by all IANA timezones (no 60-item cap).
            if (currentZone in allZones) {
                listOf(currentZone) + allZones.filterNot { it == currentZone }
            } else {
                allZones
            }
        } else {
            allZones.filter { it.contains(search.trim(), ignoreCase = true) }
        }
    }

    SubpageScaffold(title = tr("时区", "Time zone"), onBack = onBack) {
        InsetGroup {
            InsetToggleRow(
                title = tr("自动设置时区", "Set time zone automatically"),
                subtitle = tr("Bot 的电脑跟随本设备时区", "Your Bot's computer follows this device's time zone"),
                checked = !state.hostSettings.userTimeZoneOverride,
                enabled = !saving,
                onCheckedChange = { auto ->
                    val tz = ZoneId.systemDefault().id
                    saving = true
                    scope.launch {
                        runCatching {
                            repository.updateHostSettingsPatch(buildJsonObject {
                                put("userTimeZoneOverride", !auto)
                                if (auto) put("userTimeZone", tz)
                            })
                        }.onSuccess {
                            haptics.confirm()
                        }.onFailure { err ->
                            haptics.reject()
                            Toast.makeText(
                                context,
                                (if (isZh) "更新时区失败：" else "Failed to update time zone: ") + (err.message ?: ""),
                                Toast.LENGTH_LONG
                            ).show()
                        }
                        saving = false
                    }
                }
            )
        }
        Spacer(Modifier.height(12.dp))
        OutlinedTextField(
            value = search,
            onValueChange = { search = it },
            placeholder = { Text(tr("搜索 IANA 时区…", "Search IANA time zone…")) },
            leadingIcon = { Icon(Icons.Rounded.Search, contentDescription = null) },
            trailingIcon = {
                if (search.isNotEmpty()) {
                    IconButton(onClick = { search = "" }) {
                        Icon(Icons.Rounded.Close, contentDescription = tr("清除", "Clear"))
                    }
                }
            },
            singleLine = true,
            enabled = state.hostSettings.userTimeZoneOverride,
            shape = RoundedCornerShape(RokBotRadius.pill),
            modifier = Modifier.fillMaxWidth()
        )
        Spacer(Modifier.height(10.dp))
        LazyColumn(modifier = Modifier.weight(1f)) {
            items(filteredZones, key = { it }, contentType = { "timezone_row" }) { zone ->
                val selected = currentZone == zone
                InsetNavRow(
                    title = zone,
                    trailingIcon = if (selected) Icons.Rounded.Check else null,
                    enabled = state.hostSettings.userTimeZoneOverride && !saving,
                    onClick = {
                        saving = true
                        scope.launch {
                            runCatching {
                                repository.updateHostSettingsPatch(buildJsonObject {
                                    put("userTimeZoneOverride", true)
                                    put("userTimeZone", zone)
                                })
                            }.onSuccess {
                                haptics.confirm()
                                Toast.makeText(
                                    context,
                                    if (isZh) "已设置时区：$zone" else "Time zone set to $zone",
                                    Toast.LENGTH_SHORT
                                ).show()
                            }.onFailure { err ->
                                haptics.reject()
                                Toast.makeText(
                                    context,
                                    (if (isZh) "保存时区失败：" else "Failed to save time zone: ") + (err.message ?: ""),
                                    Toast.LENGTH_LONG
                                ).show()
                            }
                            saving = false
                        }
                    }
                )
                InsetDivider()
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SoundPreviewSubpage(
    repository: ChatRepository,
    onBack: () -> Unit,
    onOpenPushSettings: () -> Unit = {}
) {
    val state by repository.homeState.collectAsState()
    val colors = RokBotPalette
    val context = LocalContext.current
    val isZh = LocalIsChinese.current
    val scope = rememberCoroutineScope()
    val haptics = rememberRokBotHaptics()
    var notifFreq by remember { mutableStateOf(repository.getCachedNotifFrequency()) }
    var showNotifFreqSheet by remember { mutableStateOf(false) }
    var savingNotif by remember { mutableStateOf(false) }
    var savingFreq by remember { mutableStateOf(false) }
    var sendingTestPush by remember { mutableStateOf(false) }
    var testPushPill by remember { mutableStateOf<Pair<Boolean, String>?>(null) }
    val notificationPermLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { /* Result is reflected via OS notification settings / NotificationService. */ }
    var activePlayer by remember { mutableStateOf<MediaPlayer?>(null) }
    var playingSoundKey by remember { mutableStateOf<String?>(null) }
    var customSoundName by remember {
        mutableStateOf(
            Storage.getStringPref(context, NotificationService.PREF_CUSTOM_SOUND_NAME, "").orEmpty()
        )
    }
    var hasCustomSound by remember {
        mutableStateOf(NotificationService.getCustomSoundFile(context) != null)
    }

    LaunchedEffect(Unit) {
        runCatching { repository.api.getNotificationSettings() }
            .onSuccess {
                notifFreq = it.frequency
                repository.syncNotificationSettingsFromHost(it)
            }
    }

    fun toastError(zhPrefix: String, enPrefix: String, err: Throwable) {
        haptics.reject()
        val prefix = if (isZh) zhPrefix else enPrefix
        val detail = err.message?.takeIf { it.isNotBlank() }
        Toast.makeText(context, if (detail != null) "$prefix: $detail" else prefix, Toast.LENGTH_LONG).show()
    }

    DisposableEffect(Unit) {
        onDispose {
            activePlayer?.release()
            playingSoundKey = null
        }
    }

    fun playCustomPreview() {
        val file = NotificationService.getCustomSoundFile(context) ?: return
        runCatching {
            activePlayer?.release()
            playingSoundKey = NotificationService.SOUND_KEY_CUSTOM
            val mp = MediaPlayer().apply {
                setDataSource(file.absolutePath)
                setOnCompletionListener { finished ->
                    finished.release()
                    if (activePlayer === finished) activePlayer = null
                    if (playingSoundKey == NotificationService.SOUND_KEY_CUSTOM) playingSoundKey = null
                }
                prepare()
                start()
            }
            activePlayer = mp
        }.onFailure {
            playingSoundKey = null
            Toast.makeText(
                context,
                if (isZh) "无法播放该音频文件" else "Could not play custom audio",
                Toast.LENGTH_SHORT
            ).show()
        }
    }

    val customSoundPicker = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocument()
    ) { uri: Uri? ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            val saved = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                runCatching {
                    val cr = context.contentResolver
                    var displayName = if (isZh) "自定义提示音" else "Custom sound"
                    cr.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                        if (c.moveToFirst()) {
                            val idx = c.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME)
                            if (idx >= 0) {
                                c.getString(idx)?.takeIf { it.isNotBlank() }?.let { displayName = it }
                            }
                        }
                    }
                    val mime = cr.getType(uri).orEmpty().lowercase()
                    val ext = when {
                        displayName.contains('.') -> displayName.substringAfterLast('.').lowercase().replace(Regex("[^a-z0-9]"), "").take(8)
                        mime.contains("mpeg") || mime.contains("mp3") -> "mp3"
                        mime.contains("ogg") -> "ogg"
                        mime.contains("mp4") || mime.contains("m4a") -> "m4a"
                        else -> "wav"
                    }.ifBlank { "wav" }

                    val maxBytes = 5L * 1024L * 1024L
                    val dir = java.io.File(context.filesDir, "notification_sounds").apply { mkdirs() }
                    val outFile = java.io.File(dir, "custom_${System.currentTimeMillis()}.$ext")
                    var total = 0L
                    cr.openInputStream(uri)?.use { input ->
                        java.io.FileOutputStream(outFile).use { output ->
                            val buf = ByteArray(16 * 1024)
                            while (true) {
                                val read = input.read(buf)
                                if (read <= 0) break
                                total += read
                                if (total > maxBytes) {
                                    throw IllegalArgumentException(
                                        if (isZh) "音频文件不能超过 5MB" else "Audio file must be under 5 MB"
                                    )
                                }
                                output.write(buf, 0, read)
                            }
                        }
                    } ?: error(if (isZh) "无法读取音频文件" else "Could not read audio file")
                    if (total <= 0L) {
                        outFile.delete()
                        error(if (isZh) "音频文件为空" else "Audio file is empty")
                    }
                    // Delete previous custom sound file(s)
                    dir.listFiles()?.forEach { f ->
                        if (f.absolutePath != outFile.absolutePath) runCatching { f.delete() }
                    }
                    val prevRev = Storage.getStringPref(context, NotificationService.PREF_CUSTOM_SOUND_REV, "1")
                        ?.toLongOrNull() ?: 1L
                    Storage.setStringPref(context, NotificationService.PREF_CUSTOM_SOUND_PATH, outFile.absolutePath)
                    Storage.setStringPref(context, NotificationService.PREF_CUSTOM_SOUND_NAME, displayName)
                    Storage.setStringPref(context, NotificationService.PREF_CUSTOM_SOUND_REV, (prevRev + 1L).toString())
                    displayName
                }
            }
            saved.onSuccess { name ->
                customSoundName = name
                hasCustomSound = true
                repository.setSelectedSound(NotificationService.SOUND_KEY_CUSTOM)
                runCatching { NotificationService.createChannels(context) }
                haptics.confirm()
                playCustomPreview()
            }.onFailure { err ->
                haptics.reject()
                Toast.makeText(
                    context,
                    err.message ?: if (isZh) "导入自定义提示音失败" else "Failed to import custom sound",
                    Toast.LENGTH_LONG
                ).show()
            }
        }
    }

    val sounds = listOf(
        Triple("ping_1_open_blip", R.raw.ping_1_open_blip, friendlySoundLabel("ping_1_open_blip")),
        Triple("ping_2_tick", R.raw.ping_2_tick, friendlySoundLabel("ping_2_tick")),
        Triple("ping_3_double_tick", R.raw.ping_3_double_tick, friendlySoundLabel("ping_3_double_tick")),
        Triple("ping_4_chime_a", R.raw.ping_4_chime_a, friendlySoundLabel("ping_4_chime_a")),
        Triple("ping_5_chime_b", R.raw.ping_5_chime_b, friendlySoundLabel("ping_5_chime_b"))
    )

    SubpageScaffold(title = tr("通知与音效", "Notifications & Sound"), onBack = onBack) {
        Column(
            modifier = Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState())
        ) {
            SectionLabel(tr("通知设置", "Notification Preferences"))
            InsetGroup {
                InsetToggleRow(
                    title = tr("通知", "Notifications"),
                    checked = state.hostSettings.notifications.isEnabled,
                    leadingIcon = Icons.Rounded.NotificationsNone,
                    enabled = !savingNotif,
                    onCheckedChange = { enabled ->
                        if (enabled && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                        ) {
                            notificationPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                        }
                        savingNotif = true
                        scope.launch {
                            runCatching {
                                repository.setGlobalNotificationsEnabled(enabled)
                            }.onSuccess {
                                haptics.confirm()
                            }.onFailure { err ->
                                toastError("更新通知开关失败", "Failed to update notifications", err)
                            }
                            savingNotif = false
                        }
                    }
                )
                InsetDivider()
                InsetNavRow(
                    title = tr("通知频率", "Frequency"),
                    trailingText = when (notifFreq) {
                        "task-complete" -> tr("仅任务完成", "Task complete only")
                        "attention-only", "action-needed" -> tr("仅需处理", "Needs attention only")
                        else -> tr("每条回复", "Every reply")
                    },
                    leadingIcon = Icons.Rounded.FilterList,
                    enabled = !savingFreq,
                    onClick = { showNotifFreqSheet = true }
                )
                InsetDivider()
                InsetNavRow(
                    title = tr("推送方式", "Push provider"),
                    leadingIcon = Icons.Rounded.NotificationsActive,
                    onClick = onOpenPushSettings
                )
                InsetDivider()
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable(enabled = !sendingTestPush) {
                            haptics.tick()
                            sendingTestPush = true
                            testPushPill = null
                            scope.launch {
                                runCatching { repository.api.sendTestPush() }
                                    .onSuccess {
                                        haptics.confirm()
                                        testPushPill = true to (if (isZh) "已发送 ✓" else "Sent ✓")
                                    }
                                    .onFailure { err ->
                                        haptics.reject()
                                        testPushPill = false to humanizePushError(err.message.orEmpty(), isZh)
                                    }
                                sendingTestPush = false
                            }
                        }
                        .padding(horizontal = 16.dp, vertical = 14.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Send,
                        contentDescription = null,
                        tint = colors.textSecondary,
                        modifier = Modifier.size(20.dp)
                    )
                    Spacer(Modifier.width(12.dp))
                    Text(
                        text = tr("发送测试推送", "Send test push"),
                        color = colors.textPrimary,
                        fontSize = 15.sp,
                        modifier = Modifier.weight(1f)
                    )
                    if (sendingTestPush) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(16.dp),
                            color = colors.accent,
                            strokeWidth = 2.dp
                        )
                    } else if (testPushPill != null) {
                        val (ok, msg) = testPushPill!!
                        Surface(
                            shape = RoundedCornerShape(RokBotRadius.pill),
                            color = (if (ok) colors.success else colors.danger).copy(alpha = 0.14f)
                        ) {
                            Text(
                                text = msg,
                                color = if (ok) colors.success else colors.danger,
                                fontSize = 11.sp,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
                            )
                        }
                    } else {
                        Icon(
                            imageVector = Icons.Rounded.ChevronRight,
                            contentDescription = null,
                            tint = colors.textMuted,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                }
            }

            SectionLabel(tr("音效", "Sound"))
            InsetGroup {
                InsetToggleRow(
                    title = tr("播放通知提示音", "Play Notification Sound"),
                    subtitle = tr("关闭后新消息通知将以静音方式送达", "Deliver notifications silently when turned off"),
                    checked = state.playNotificationSound,
                    leadingIcon = if (state.playNotificationSound) Icons.AutoMirrored.Rounded.VolumeUp else Icons.AutoMirrored.Rounded.VolumeOff,
                    onCheckedChange = { enabled ->
                        repository.setPlayNotificationSound(enabled)
                        runCatching { NotificationService.createChannels(context) }
                        scope.launch {
                            runCatching {
                                repository.api.updateNotificationSettings(
                                    frequency = repository.getCachedNotifFrequency(),
                                    playSound = enabled
                                )
                            }
                        }
                    }
                )
            }
            SectionLabel(tr("提示音", "Sound"))
            InsetGroup {
                sounds.forEachIndexed { idx, (key, resId, label) ->
                    if (idx > 0) InsetDivider()
                    val selected = state.selectedSoundResName == key
                    val isPlaying = playingSoundKey == key
                    InsetNavRow(
                        title = label,
                        leadingIcon = if (isPlaying) Icons.AutoMirrored.Rounded.VolumeUp else Icons.Rounded.MusicNote,
                        trailingText = when {
                            isPlaying -> tr("播放中…", "Playing…")
                            selected -> tr("已选", "Selected")
                            else -> tr("试听", "Play")
                        },
                        trailingIcon = when {
                            isPlaying -> Icons.Rounded.GraphicEq
                            selected -> Icons.Rounded.Check
                            else -> Icons.Rounded.PlayArrow
                        },
                        enabled = state.playNotificationSound,
                        onClick = {
                            haptics.tick()
                            repository.setSelectedSound(key)
                            runCatching { NotificationService.createChannels(context) }
                            runCatching {
                                activePlayer?.release()
                                playingSoundKey = key
                                activePlayer = MediaPlayer.create(context, resId)?.apply {
                                    setOnCompletionListener { mp ->
                                        mp.release()
                                        if (activePlayer === mp) activePlayer = null
                                        if (playingSoundKey == key) playingSoundKey = null
                                    }
                                    start()
                                }
                            }.onFailure {
                                playingSoundKey = null
                            }
                            scope.launch {
                                runCatching {
                                    repository.api.updateNotificationSettings(
                                        frequency = repository.getCachedNotifFrequency(),
                                        sound = soundKeyToHostId(key)
                                    )
                                }
                            }
                        }
                    )
                }
            }
            SectionLabel(tr("自定义提示音", "Custom Sound"))
            InsetGroup {
                if (hasCustomSound) {
                    val selected = state.selectedSoundResName == NotificationService.SOUND_KEY_CUSTOM
                    val isPlaying = playingSoundKey == NotificationService.SOUND_KEY_CUSTOM
                    InsetNavRow(
                        title = customSoundName.ifBlank { tr("自定义提示音", "Custom sound") },
                        leadingIcon = if (isPlaying) Icons.AutoMirrored.Rounded.VolumeUp else Icons.Rounded.AudioFile,
                        trailingText = when {
                            isPlaying -> tr("播放中…", "Playing…")
                            selected -> tr("已选", "Selected")
                            else -> tr("试听", "Play")
                        },
                        trailingIcon = when {
                            isPlaying -> Icons.Rounded.GraphicEq
                            selected -> Icons.Rounded.Check
                            else -> Icons.Rounded.PlayArrow
                        },
                        enabled = state.playNotificationSound,
                        onClick = {
                            haptics.tick()
                            repository.setSelectedSound(NotificationService.SOUND_KEY_CUSTOM)
                            runCatching { NotificationService.createChannels(context) }
                            playCustomPreview()
                        }
                    )
                    InsetDivider()
                }
                InsetNavRow(
                    title = if (hasCustomSound) tr("更换自定义音频…", "Replace custom audio…") else tr("选择自定义音频…", "Choose custom audio…"),
                    leadingIcon = Icons.Rounded.UploadFile,
                    enabled = state.playNotificationSound,
                    onClick = {
                        haptics.lightClick()
                        customSoundPicker.launch(arrayOf("audio/*"))
                    }
                )
                if (hasCustomSound) {
                    InsetDivider()
                    InsetNavRow(
                        title = tr("清除自定义提示音", "Clear custom sound"),
                        leadingIcon = Icons.Rounded.DeleteOutline,
                        titleColor = RokBotPalette.danger,
                        trailingIcon = null,
                        onClick = {
                            haptics.tick()
                            runCatching {
                                activePlayer?.release()
                                activePlayer = null
                                playingSoundKey = null
                                val dir = java.io.File(context.filesDir, "notification_sounds")
                                dir.listFiles()?.forEach { runCatching { it.delete() } }
                            }
                            Storage.setStringPref(context, NotificationService.PREF_CUSTOM_SOUND_PATH, "")
                            Storage.setStringPref(context, NotificationService.PREF_CUSTOM_SOUND_NAME, "")
                            hasCustomSound = false
                            customSoundName = ""
                            if (state.selectedSoundResName == NotificationService.SOUND_KEY_CUSTOM) {
                                repository.setSelectedSound("ping_1_open_blip")
                                runCatching { NotificationService.createChannels(context) }
                                scope.launch {
                                    runCatching {
                                        repository.api.updateNotificationSettings(
                                            frequency = repository.getCachedNotifFrequency(),
                                            sound = soundKeyToHostId("ping_1_open_blip")
                                        )
                                    }
                                }
                            }
                        }
                    )
                }
            }
            Spacer(Modifier.height(24.dp))
        }
    }

    if (showNotifFreqSheet) {
        ModalBottomSheet(
            onDismissRequest = { showNotifFreqSheet = false },
            containerColor = colors.bgHeader,
            shape = RoundedCornerShape(topStart = RokBotRadius.sheet, topEnd = RokBotRadius.sheet)
        ) {
            Column(modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
                Text(
                    text = tr("通知频率", "Notification Frequency"),
                    color = colors.textPrimary,
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.padding(bottom = 12.dp)
                )
                InsetGroup {
                    val options = listOf(
                        Triple("every-reply", tr("每条回复", "Every reply"), tr("Bot 每次回复都提醒", "Notify on every Bot reply")),
                        Triple("task-complete", tr("仅任务完成", "Task complete only"), tr("仅在长任务或回合完成时提醒", "Notify only when a task completes")),
                        Triple("attention-only", tr("仅需处理", "Needs attention only"), tr("仅在需要你审批或回答时提醒", "Notify only for approvals or questions"))
                    )
                    options.forEachIndexed { idx, (key, label, sub) ->
                        if (idx > 0) InsetDivider()
                        val selected = notifFreq == key || (key == "attention-only" && notifFreq == "action-needed")
                        InsetNavRow(
                            title = label,
                            subtitle = sub,
                            trailingIcon = if (selected) Icons.Rounded.Check else null,
                            onClick = {
                                haptics.tick()
                                showNotifFreqSheet = false
                                val previous = notifFreq
                                notifFreq = key
                                savingFreq = true
                                scope.launch {
                                    runCatching { repository.api.updateNotificationSettings(frequency = key) }
                                        .onSuccess {
                                            notifFreq = it.frequency
                                            repository.syncNotificationSettingsFromHost(it)
                                            haptics.confirm()
                                        }
                                        .onFailure { err ->
                                            notifFreq = previous
                                            toastError("更新通知频率失败", "Failed to update notification frequency", err)
                                        }
                                    savingFreq = false
                                }
                            }
                        )
                    }
                }
                Spacer(Modifier.height(24.dp))
            }
        }
    }
}

@Composable
fun HapticsSubpage(
    repository: ChatRepository,
    onBack: () -> Unit
) {
    val state by repository.homeState.collectAsState()
    val haptics = rememberRokBotHaptics()
    SubpageScaffold(title = tr("触感反馈", "Haptics"), onBack = onBack) {
        Spacer(Modifier.height(8.dp))
        InsetGroup {
            InsetToggleRow(
                title = tr("启用触感反馈", "Enable haptic feedback"),
                subtitle = tr("长按消息、开关切换与滑动引用时触发震动反馈", "Vibrate on long-press, switches, and swipe-to-quote"),
                checked = state.hapticsEnabled,
                onCheckedChange = { enabled ->
                    repository.setHapticsEnabled(enabled)
                    if (enabled) haptics.heavyClick()
                }
            )
            InsetDivider()
            InsetNavRow(
                title = tr("测试长按触感", "Test long-press pulse"),
                leadingIcon = Icons.Rounded.Vibration,
                trailingIcon = null,
                enabled = state.hapticsEnabled,
                onClick = { if (state.hapticsEnabled) haptics.heavyClick() }
            )
            InsetDivider()
            InsetNavRow(
                title = tr("测试滑动阈值触感", "Test quote threshold tick"),
                leadingIcon = Icons.Rounded.TouchApp,
                trailingIcon = null,
                enabled = state.hapticsEnabled,
                onClick = { if (state.hapticsEnabled) haptics.tick() }
            )
        }
    }
}
