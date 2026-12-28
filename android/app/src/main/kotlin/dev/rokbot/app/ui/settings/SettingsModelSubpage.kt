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

internal data class ScenarioMeta(val key: String, val zh: String, val en: String)

internal val MODEL_SCENARIO_LIST = listOf(
    ScenarioMeta("suggestions", "输入框建议", "Input suggestions"),
    ScenarioMeta("summarization", "上下文压缩", "Context summarization"),
    ScenarioMeta("memoryExtraction", "记忆提取", "Memory extraction"),
    ScenarioMeta("autoReview", "自动审核", "Auto review"),
    ScenarioMeta("subagent", "子 Agent 执行", "Subagent execution"),
    ScenarioMeta("automation", "定时任务", "Automations"),
    ScenarioMeta("proactive", "主动互动", "Proactive check-ins"),
    ScenarioMeta("voiceCall", "语音通话", "Voice call")
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ModelSettingsSubpage(
    repository: ChatRepository,
    onBack: () -> Unit
) {
    val state by repository.homeState.collectAsState()
    val colors = RokBotPalette
    val context = LocalContext.current
    val isZh = LocalIsChinese.current
    val haptics = rememberRokBotHaptics()
    val scope = rememberCoroutineScope()

    val role = remember(state.profile.role, state.isPaired) {
        state.profile.role?.takeIf { it.isNotBlank() } ?: Storage.getAccountRole(context).orEmpty()
    }
    val isAdmin = role.equals("admin", ignoreCase = true)

    var summaryResp by remember { mutableStateOf<ModelSummaryResponse?>(state.modelSummary) }
    var modelResp by remember { mutableStateOf<ModelGetResponse?>(null) }
    var isLoading by remember { mutableStateOf(state.modelSummary == null) }
    var loadError by remember { mutableStateOf<String?>(null) }
    var busyProfileId by remember { mutableStateOf<String?>(null) }
    var testingProfileId by remember { mutableStateOf<String?>(null) }
    var refreshingOAuthProfileId by remember { mutableStateOf<String?>(null) }
    var testResults by remember { mutableStateOf<Map<String, ModelTestResponse>>(emptyMap()) }
    var heroTestStatus by remember { mutableStateOf<Pair<Boolean, String>?>(null) }
    var scenariosExpanded by remember { mutableStateOf(false) }
    var activeScenarioPicker by remember { mutableStateOf<ScenarioMeta?>(null) }
    var botModelsExpanded by remember { mutableStateOf(false) }
    var activeBotModelPicker by remember { mutableStateOf<dev.rokbot.app.data.model.AgentSummary?>(null) }
    var activeBotVoiceModelPicker by remember { mutableStateOf<dev.rokbot.app.data.model.AgentSummary?>(null) }
    var showDefaultModelPicker by remember { mutableStateOf(false) }
    var modelSearchQuery by remember { mutableStateOf("") }
    var modelScopeFilter by remember { mutableStateOf("all") }
    var expandedProviderIds by remember { mutableStateOf<Set<String>>(emptySet()) }
    var favoriteModels by remember { mutableStateOf(dev.rokbot.app.ui.chat.ModelFavoritesStore.load(context)) }
    var catalogByProvider by remember { mutableStateOf<Map<String, List<dev.rokbot.app.data.model.CatalogModelEntry>>>(emptyMap()) }
    var switchingBotModel by remember { mutableStateOf(false) }
    var botModelSwitchError by remember { mutableStateOf<String?>(null) }

    fun reload() {
        scope.launch {
            isLoading = true
            val sumRes = runCatching { repository.refreshModelSummary() ?: repository.api.getModelSummary() }
            sumRes.onSuccess { summary ->
                summaryResp = summary
                loadError = null
                if (summary.canEditDefaultRoute || isAdmin || summary.profiles.isNotEmpty()) {
                    modelResp = runCatching { repository.api.getModelConfig() }.getOrNull()
                }
            }.onFailure { err ->
                // Fallback to /local/model for legacy Hosts or members with allowModelSwitch
                val cfgRes = runCatching { repository.api.getModelConfig() }
                cfgRes.onSuccess {
                    modelResp = it
                    loadError = null
                }.onFailure {
                    loadError = err.message ?: (if (isZh) "无法加载模型配置" else "Failed to load model config")
                }
            }
            isLoading = false
        }
    }

    LaunchedEffect(Unit) { reload() }

    LaunchedEffect(modelResp?.config?.providers) {
        val provs = modelResp?.config?.providers.orEmpty()
        provs.forEach { prov ->
            if (prov.id.isNotBlank() && !catalogByProvider.containsKey(prov.id)) {
                val items = repository.api.fetchModelCatalogModels(prov.id)
                if (items.isNotEmpty()) {
                    catalogByProvider = catalogByProvider + (prov.id to items)
                }
            }
        }
    }

    val effectiveSummary = summaryResp ?: state.modelSummary
    val canEditDefault = effectiveSummary?.canEditDefaultRoute ?: isAdmin
    val providers = modelResp?.config?.providers.orEmpty()
    val providerById = remember(providers) { providers.associateBy { it.id } }
    val summaryProfiles = remember(effectiveSummary, modelResp, providerById) {
        val fromSummary = effectiveSummary?.profiles.orEmpty()
        if (fromSummary.isNotEmpty()) {
            fromSummary
        } else {
            modelResp?.config?.profiles.orEmpty().map { p ->
                val prov = providerById[p.providerId]
                ModelSummaryProfile(
                    id = p.id,
                    name = p.name,
                    providerId = p.providerId,
                    providerName = prov?.name ?: p.providerId,
                    model = p.model,
                    authType = prov?.authType ?: "api-key",
                    accountLabel = prov?.accountLabel,
                    oauthStatus = prov?.oauthStatus,
                    oauthExpiresAtMs = prov?.oauthExpiresAtMs,
                    efforts = p.efforts,
                    contextWindowTokens = p.contextWindowTokens,
                    summaryThresholdTokens = p.summaryThresholdTokens
                )
            }
        }
    }
    val defaultRoute = effectiveSummary?.defaultRoute ?: modelResp?.config?.defaultRoute
    val defaultProfileId = defaultRoute?.profileId.orEmpty()
    val activeEffort = defaultRoute?.effort?.ifBlank { "default" } ?: "default"
    val defaultProfile = summaryProfiles.firstOrNull { it.id == defaultProfileId }
    val defaultProvider = defaultProfile?.let { providerById[it.providerId] }
    val scenarioRoutes = modelResp?.config?.scenarioRoutes.orEmpty()
    val customScenarioCount = MODEL_SCENARIO_LIST.count { !scenarioRoutes[it.key]?.profileId.isNullOrBlank() }

    fun runProfileTest(profId: String, fromHero: Boolean) {
        if (!canEditDefault || testingProfileId != null) return
        testingProfileId = profId
        if (fromHero) heroTestStatus = null
        scope.launch {
            val res = runCatching { repository.api.testModelProfile(profId) }
            res.onSuccess { resp ->
                testResults = testResults + (profId to resp)
                if (fromHero || profId == defaultProfileId) {
                    val preview = resp.replyPreview?.takeIf { it.isNotBlank() }
                        ?: resp.reply?.takeIf { it.isNotBlank() }
                        ?: resp.model.orEmpty()
                    val msg = if (resp.ok) {
                        if (isZh) "响应正常 (${resp.latencyMs}ms)${if (preview.isNotBlank()) " · $preview" else ""}"
                        else "OK (${resp.latencyMs}ms)${if (preview.isNotBlank()) " · $preview" else ""}"
                    } else {
                        resp.error ?: resp.message ?: if (isZh) "模型测试未通过" else "Model test failed"
                    }
                    heroTestStatus = resp.ok to msg
                }
                if (resp.ok) haptics.confirm() else haptics.reject()
            }.onFailure { err ->
                val msg = err.message ?: (if (isZh) "测试失败" else "Test failed")
                testResults = testResults + (profId to ModelTestResponse(ok = false, error = msg))
                if (fromHero || profId == defaultProfileId) heroTestStatus = false to msg
                haptics.reject()
            }
            testingProfileId = null
        }
    }

    fun switchDefault(profileId: String, effort: String) {
        if (!canEditDefault || busyProfileId != null) return
        busyProfileId = profileId
        scope.launch {
            val res = repository.switchDefaultModelRoute(profileId, effort)
            val ok = if (res.isSuccess) {
                true
            } else {
                repository.api.setDefaultModelRoute(profileId, effort)
            }
            busyProfileId = null
            if (ok) {
                haptics.confirm()
                reload()
            } else {
                haptics.reject()
                Toast.makeText(context, if (isZh) "更新模型配置失败" else "Failed to update model config", Toast.LENGTH_SHORT).show()
            }
        }
    }

    fun triggerOAuthRefresh(prof: ModelSummaryProfile) {
        if (!canEditDefault || refreshingOAuthProfileId != null) return
        refreshingOAuthProfileId = prof.id
        haptics.tick()
        scope.launch {
            val res = runCatching {
                repository.api.refreshModelOAuth(
                    profileId = prof.id,
                    providerId = prof.providerId.takeIf { it.isNotBlank() }
                )
            }
            refreshingOAuthProfileId = null
            res.onSuccess { ok ->
                if (ok) {
                    haptics.confirm()
                    Toast.makeText(
                        context,
                        if (isZh) "OAuth 授权已刷新" else "OAuth credentials refreshed",
                        Toast.LENGTH_SHORT
                    ).show()
                    reload()
                } else {
                    haptics.reject()
                    Toast.makeText(
                        context,
                        if (isZh) "OAuth 刷新未成功，请前往 /admin/#models 重新授权" else "OAuth refresh failed — re-auth in /admin/#models",
                        Toast.LENGTH_LONG
                    ).show()
                }
            }.onFailure { err ->
                haptics.reject()
                val detail = err.message?.takeIf { it.isNotBlank() }
                val msg = if (detail != null) {
                    if (isZh) "刷新失败：$detail（如授权已失效请前往 /admin/#models）"
                    else "Refresh failed: $detail (re-auth in /admin/#models if revoked)"
                } else {
                    if (isZh) "OAuth 刷新失败，请前往 /admin/#models 重新授权"
                    else "OAuth refresh failed — re-auth in /admin/#models"
                }
                Toast.makeText(context, msg, Toast.LENGTH_LONG).show()
            }
        }
    }

    val refreshAngleState: State<Float>? = if (isLoading) {
        val refreshSpin = rememberInfiniteTransition(label = "models_settings_refresh")
        refreshSpin.animateFloat(
            initialValue = 0f,
            targetValue = 360f,
            animationSpec = infiniteRepeatable(
                animation = tween(durationMillis = 850, easing = LinearEasing),
                repeatMode = RepeatMode.Restart
            ),
            label = "models_settings_refresh_angle"
        )
    } else {
        null
    }
    SubpageScaffold(
        title = tr("模型", "Models"),
        onBack = onBack,
        trailingAction = {
            IconButton(
                onClick = { haptics.tick(); reload() },
                enabled = !isLoading
            ) {
                Icon(
                    Icons.Rounded.Refresh,
                    contentDescription = tr("刷新", "Refresh"),
                    tint = colors.textSecondary,
                    modifier = Modifier.graphicsLayer { rotationZ = refreshAngleState?.value ?: 0f }
                )
            }
        }
    ) {
        Column(
            modifier = Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            if (loadError != null) {
                Surface(
                    shape = RoundedCornerShape(14.dp),
                    color = colors.danger.copy(alpha = 0.1f),
                    border = BorderStroke(RokBotSize.border, colors.danger.copy(alpha = 0.35f)),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Row(modifier = Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(loadError.orEmpty(), color = colors.danger, fontSize = 13.sp, modifier = Modifier.weight(1f))
                        TextButton(onClick = { reload() }) { Text(tr("重试", "Retry"), color = colors.textPrimary) }
                    }
                }
            }

            if (!canEditDefault && !isLoading) {
                Surface(
                    shape = RoundedCornerShape(14.dp),
                    color = colors.bgSurface2,
                    border = BorderStroke(RokBotSize.border, colors.border),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Row(
                        modifier = Modifier.padding(12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Icon(Icons.Rounded.Info, contentDescription = null, tint = colors.textPrimary, modifier = Modifier.size(18.dp))
                        Text(
                            text = tr(
                                "当前账号可查看 Host 默认模型与可用模型档案；修改默认路由需管理员权限，你仍可在 Bot 详情设置中为单个 Bot 切换模型。",
                                "You can view the Host default model and available profiles. Changing the default route requires admin access; you can still switch models per bot inside Bot Settings."
                            ),
                            color = colors.textSecondary,
                            fontSize = 12.5.sp,
                            lineHeight = 17.sp
                        )
                    }
                }
            }

            // 1. Hero Active Model Card
            val heroProviderName = defaultProvider?.name ?: defaultProfile?.providerName.orEmpty()
            val heroBrandId = resolveProfileBrandKey(
                model = defaultProfile?.model.orEmpty(),
                profileName = defaultProfile?.name.orEmpty(),
                providerName = heroProviderName,
                providerBaseUrl = defaultProvider?.baseUrl.orEmpty(),
                oauthProviderId = defaultProvider?.oauthProviderId.orEmpty()
            )
            val heroContextLabel = dev.rokbot.app.ui.chat.formatShortContextWindow(defaultProfile?.contextWindowTokens)
            InsetGroup {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    // Identity row (full width, no crammed trailing buttons)
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        ModelBrandIcon(
                            brandKey = heroBrandId,
                            fallbackLabel = defaultProfile?.name?.ifBlank { defaultProfile.model } ?: heroProviderName.ifBlank { "AI" },
                            size = 46.dp,
                            framed = true,
                            isProviderFallback = defaultProfile == null
                        )
                        Spacer(Modifier.width(12.dp))
                        Column(
                            modifier = Modifier.weight(1f),
                            verticalArrangement = Arrangement.spacedBy(3.dp)
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                Text(tr("当前默认模型", "Active Default"), color = colors.textMuted, fontSize = 11.5.sp)
                                Surface(
                                    shape = RoundedCornerShape(RokBotRadius.pill),
                                    color = if (defaultProfile != null) colors.success.copy(alpha = 0.14f) else colors.warning.copy(alpha = 0.14f)
                                ) {
                                    Row(
                                        modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(4.dp)
                                    ) {
                                        Box(
                                            modifier = Modifier
                                                .size(5.dp)
                                                .clip(CircleShape)
                                                .background(if (defaultProfile != null) colors.success else colors.warning)
                                        )
                                        Text(
                                            text = if (defaultProfile != null) tr("已就绪", "Active") else tr("未指定", "Unset"),
                                            color = if (defaultProfile != null) colors.success else colors.warning,
                                            fontSize = 10.5.sp,
                                            fontWeight = FontWeight.SemiBold
                                        )
                                    }
                                }
                                if (!heroContextLabel.isNullOrBlank()) {
                                    Surface(
                                        shape = RoundedCornerShape(RokBotRadius.pill),
                                        color = colors.bgSurface2
                                    ) {
                                        Text(
                                            text = heroContextLabel,
                                            color = colors.textSecondary,
                                            fontSize = 10.sp,
                                            fontWeight = FontWeight.Medium,
                                            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                                        )
                                    }
                                }
                                defaultProfile?.let {
                                    QuickAuthBadge(
                                        authType = it.authType,
                                        accountLabel = it.accountLabel,
                                        oauthStatus = it.oauthStatus,
                                        oauthExpiresAtMs = it.oauthExpiresAtMs
                                    )
                                }
                            }
                            Text(
                                text = defaultProfile?.let {
                                    dev.rokbot.app.ui.chat.stripProviderNamePrefix(it.name, it.model, heroProviderName)
                                } ?: if (summaryProfiles.isNotEmpty() || modelResp?.configured == true) {
                                    tr("已配置", "Configured")
                                } else {
                                    tr("尚未配置默认模型", "Not configured")
                                },
                                color = colors.textPrimary,
                                fontSize = 17.5.sp,
                                fontWeight = FontWeight.Bold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            val subLine = listOfNotNull(
                                heroProviderName.takeIf { it.isNotBlank() },
                                defaultProfile?.model?.takeIf { it.isNotBlank() }
                            ).joinToString(" · ")
                            if (subLine.isNotBlank()) {
                                Text(
                                    text = subLine,
                                    color = colors.textSecondary,
                                    fontSize = 12.sp,
                                    fontFamily = FontFamily.Monospace,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }
                    }

                    // Balanced full-width action row
                    if (defaultProfile != null && canEditDefault) {
                        val isHeroTesting = testingProfileId == defaultProfile.id
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Surface(
                                onClick = { haptics.tick(); showDefaultModelPicker = true },
                                shape = RoundedCornerShape(12.dp),
                                color = colors.accent,
                                modifier = Modifier.weight(1f).height(38.dp)
                            ) {
                                Row(
                                    modifier = Modifier.fillMaxSize().padding(horizontal = 12.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.Center
                                ) {
                                    Icon(
                                        Icons.Rounded.SwapHoriz,
                                        contentDescription = null,
                                        tint = colors.accentText,
                                        modifier = Modifier.size(16.dp)
                                    )
                                    Spacer(Modifier.width(6.dp))
                                    Text(
                                        text = tr("切换模型", "Switch Model"),
                                        color = colors.accentText,
                                        fontSize = 13.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        maxLines = 1
                                    )
                                }
                            }
                            Surface(
                                onClick = { if (!isHeroTesting) { haptics.tick(); runProfileTest(defaultProfile.id, fromHero = true) } },
                                shape = RoundedCornerShape(12.dp),
                                color = colors.bgSurface2,
                                border = BorderStroke(0.75.dp, colors.border),
                                modifier = Modifier.height(38.dp)
                            ) {
                                Row(
                                    modifier = Modifier.padding(horizontal = 14.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.Center
                                ) {
                                    if (isHeroTesting) {
                                        CircularProgressIndicator(
                                            modifier = Modifier.size(13.dp),
                                            strokeWidth = 1.6.dp,
                                            color = colors.textPrimary
                                        )
                                    } else {
                                        Icon(
                                            Icons.Rounded.Bolt,
                                            contentDescription = null,
                                            tint = colors.textPrimary,
                                            modifier = Modifier.size(15.dp)
                                        )
                                    }
                                    Spacer(Modifier.width(5.dp))
                                    Text(
                                        text = if (isHeroTesting) tr("测试中…", "Testing…") else tr("测试连通", "Test"),
                                        color = colors.textPrimary,
                                        fontSize = 13.sp,
                                        fontWeight = FontWeight.Medium,
                                        maxLines = 1
                                    )
                                }
                            }
                        }
                    }

                    // Stacked Reasoning Effort Pills (shows all effort options)
                    val heroEffortChoices = remember(defaultProfile) {
                        val raw = defaultProfile?.efforts.orEmpty()
                        val list = if (raw.isNotEmpty()) raw else listOf("low", "medium", "high")
                        (listOf("default") + list).distinct()
                    }
                    if (defaultProfile != null && canEditDefault) {
                        InsetDivider()
                        Column(
                            modifier = Modifier.fillMaxWidth(),
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Text(
                                    tr("推理强度", "Reasoning effort"),
                                    color = colors.textSecondary,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Medium
                                )
                                Text(
                                    formatEffortLabel(activeEffort, isZh),
                                    color = colors.textMuted,
                                    fontSize = 11.5.sp,
                                    fontWeight = FontWeight.Medium
                                )
                            }
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(12.dp))
                                    .background(colors.bgSurface2)
                                    .holdBackSwipeWhileDragging()
                                    .horizontalScroll(rememberScrollState())
                                    .padding(3.dp),
                                horizontalArrangement = Arrangement.spacedBy(3.dp)
                            ) {
                                heroEffortChoices.forEach { efKey ->
                                    val selected = activeEffort == efKey
                                    Surface(
                                        onClick = {
                                            if (!selected) {
                                                haptics.tick()
                                                switchDefault(defaultProfile.id, efKey)
                                            }
                                        },
                                        shape = RoundedCornerShape(9.dp),
                                        color = if (selected) colors.bgCard else Color.Transparent,
                                        border = if (selected) BorderStroke(0.6.dp, colors.border.copy(alpha = 0.7f)) else null
                                    ) {
                                        Text(
                                            text = formatEffortLabel(efKey, isZh),
                                            color = if (selected) colors.textPrimary else colors.textMuted,
                                            fontSize = 12.sp,
                                            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                                            maxLines = 1,
                                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp)
                                        )
                                    }
                                }
                            }
                        }
                    }

                    heroTestStatus?.let { (ok, msg) ->
                        val bannerColor = if (ok) colors.success else colors.danger
                        Surface(
                            shape = RoundedCornerShape(10.dp),
                            color = bannerColor.copy(alpha = 0.11f),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(7.dp)
                            ) {
                                Icon(
                                    imageVector = if (ok) Icons.Rounded.CheckCircle else Icons.Rounded.ErrorOutline,
                                    contentDescription = null,
                                    tint = bannerColor,
                                    modifier = Modifier.size(15.dp)
                                )
                                Text(
                                    text = msg,
                                    color = bannerColor,
                                    fontSize = 12.sp,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f)
                                )
                            }
                        }
                    }
                }
            }

            // 2. Provider-Grouped Collapsible Model Cards with official vendor icons
            if (summaryProfiles.isNotEmpty()) {
                val (filteredGroups, _) = remember(summaryProfiles, providers, modelScopeFilter, modelSearchQuery, favoriteModels) {
                    dev.rokbot.app.ui.chat.filterAndGroupHostModels(
                        profiles = summaryProfiles,
                        providers = providers,
                        scope = modelScopeFilter,
                        query = modelSearchQuery,
                        favorites = favoriteModels,
                        includeCatalog = false
                    )
                }
                val railProvItems = remember(summaryProfiles, providers) {
                    val map = linkedMapOf<String, Triple<String, String, String>>()
                    providers.forEach {
                        map[it.id] = Triple(it.name.ifBlank { it.id }, it.baseUrl, it.oauthProviderId.orEmpty())
                    }
                    summaryProfiles.forEach { p ->
                        val pid = p.providerId.ifBlank { "default" }
                        if (!map.containsKey(pid)) {
                            map[pid] = Triple(p.providerName.ifBlank { pid }, "", "")
                        }
                    }
                    map.entries.map { (id, meta) -> Triple(id, meta.first, meta.second to meta.third) }
                }
                val favCount = remember(summaryProfiles, favoriteModels) {
                    summaryProfiles.count { p ->
                        val pid = p.providerId.ifBlank { "default" }
                        dev.rokbot.app.ui.chat.favoriteModelKey(pid, p.model) in favoriteModels
                    }
                }
                val canToggleAll = modelSearchQuery.isBlank() && modelScopeFilter == "all" && filteredGroups.isNotEmpty()
                val allExpanded = canToggleAll && filteredGroups.all { it.providerId in expandedProviderIds }
                val activeRowBg = if (colors.isDark) {
                    Color(0xFF818CF8).copy(alpha = 0.13f)
                } else {
                    Color(0xFF4F46E5).copy(alpha = 0.055f)
                }
                val activeBarColor = if (colors.isDark) Color(0xFF818CF8) else Color(0xFF4F46E5)

                val expiredOAuthProfiles = remember(summaryProfiles) {
                    summaryProfiles.filter { isOAuthTokenExpired(it.authType, it.oauthStatus, it.oauthExpiresAtMs) }
                }
                if (expiredOAuthProfiles.isNotEmpty()) {
                    val targetOAuthProfile = expiredOAuthProfiles.first()
                    val isRefreshingBanner = refreshingOAuthProfileId == targetOAuthProfile.id
                    Surface(
                        shape = RoundedCornerShape(14.dp),
                        color = colors.warning.copy(alpha = if (colors.isDark) 0.16f else 0.10f),
                        border = BorderStroke(RokBotSize.border, colors.warning.copy(alpha = 0.40f)),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Row(
                            modifier = Modifier.padding(12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Icon(Icons.Rounded.WarningAmber, contentDescription = null, tint = colors.warning, modifier = Modifier.size(18.dp))
                            Text(
                                text = if (canEditDefault) {
                                    tr(
                                        "检测到 OAuth 模型授权已过期或异常，可点击右侧刷新或前往 Host 管理后台 (/admin/#models) 重新授权。",
                                        "OAuth authorization has expired for a model profile. Refresh now or re-auth in Host Admin (/admin/#models)."
                                    )
                                } else {
                                    tr(
                                        "检测到 OAuth 模型授权已过期或异常，请前往 Host 管理后台 (/admin/#models) 重新授权。",
                                        "OAuth authorization has expired for a model profile. Re-authenticate in Host Admin (/admin/#models)."
                                    )
                                },
                                color = colors.warning,
                                fontSize = 12.5.sp,
                                lineHeight = 17.sp,
                                modifier = Modifier.weight(1f)
                            )
                            if (canEditDefault) {
                                Surface(
                                    onClick = { triggerOAuthRefresh(targetOAuthProfile) },
                                    enabled = refreshingOAuthProfileId == null,
                                    shape = RoundedCornerShape(RokBotRadius.pill),
                                    color = colors.warning.copy(alpha = if (colors.isDark) 0.28f else 0.18f),
                                    border = BorderStroke(RokBotSize.border, colors.warning.copy(alpha = 0.45f))
                                ) {
                                    Text(
                                        text = if (isRefreshingBanner) "…" else tr("刷新", "Refresh"),
                                        color = colors.warning,
                                        fontSize = 11.5.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp)
                                    )
                                }
                            }
                        }
                    }
                }

                // Header row with count pill & expand/collapse all toggle
                Row(
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 2.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Text(
                        text = tr("可用模型", "Available Models"),
                        color = colors.textSecondary,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                    Surface(
                        shape = RoundedCornerShape(RokBotRadius.pill),
                        color = colors.bgSurface2
                    ) {
                        Text(
                            text = "${summaryProfiles.size}",
                            color = colors.textMuted,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Medium,
                            modifier = Modifier.padding(horizontal = 7.dp, vertical = 1.dp)
                        )
                    }
                    Spacer(Modifier.weight(1f))
                    if (canToggleAll) {
                        Text(
                            text = if (allExpanded) tr("收起全部", "Collapse all") else tr("展开全部", "Expand all"),
                            color = colors.textSecondary,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium,
                            modifier = Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .clickable {
                                    haptics.tick()
                                    expandedProviderIds = if (allExpanded) {
                                        emptySet()
                                    } else {
                                        filteredGroups.map { it.providerId }.toSet()
                                    }
                                }
                                .padding(horizontal = 6.dp, vertical = 3.dp)
                        )
                    }
                }

                // Search bar
                Surface(
                    shape = RoundedCornerShape(14.dp),
                    color = colors.bgCard,
                    border = BorderStroke(0.75.dp, colors.border),
                    modifier = Modifier.fillMaxWidth().height(42.dp)
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 13.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Icon(Icons.Rounded.Search, contentDescription = null, tint = colors.textMuted, modifier = Modifier.size(17.dp))
                        Box(modifier = Modifier.weight(1f)) {
                            if (modelSearchQuery.isEmpty()) {
                                Text(tr("筛选，或输入任意模型 ID...", "Filter, or enter any model ID..."), color = colors.textMuted, fontSize = 13.5.sp)
                            }
                            androidx.compose.foundation.text.BasicTextField(
                                value = modelSearchQuery,
                                onValueChange = { modelSearchQuery = it },
                                singleLine = true,
                                textStyle = androidx.compose.ui.text.TextStyle(color = colors.textPrimary, fontSize = 13.5.sp),
                                cursorBrush = androidx.compose.ui.graphics.SolidColor(colors.textPrimary),
                                modifier = Modifier.fillMaxWidth()
                            )
                        }
                        if (modelSearchQuery.isNotEmpty()) {
                            Icon(
                                Icons.Rounded.Close,
                                contentDescription = tr("清空", "Clear"),
                                tint = colors.textMuted,
                                modifier = Modifier.size(17.dp).clip(CircleShape).clickable { modelSearchQuery = "" }
                            )
                        }
                    }
                }

                // Horizontal filter chips with bare official icons + provider labels
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .holdBackSwipeWhileDragging()
                        .horizontalScroll(rememberScrollState()),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    val allActive = modelScopeFilter == "all"
                    Surface(
                        onClick = { haptics.tick(); modelScopeFilter = "all" },
                        shape = RoundedCornerShape(10.dp),
                        color = if (allActive) colors.accent else colors.bgCard,
                        border = if (allActive) null else BorderStroke(0.75.dp, colors.border),
                        modifier = Modifier.height(34.dp)
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 11.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(5.dp)
                        ) {
                            Icon(
                                Icons.Rounded.GridView,
                                contentDescription = null,
                                tint = if (allActive) colors.accentText else colors.textSecondary,
                                modifier = Modifier.size(14.dp)
                            )
                            Text(
                                tr("全部", "All"),
                                color = if (allActive) colors.accentText else colors.textSecondary,
                                fontSize = 12.sp,
                                fontWeight = if (allActive) FontWeight.SemiBold else FontWeight.Medium,
                                maxLines = 1
                            )
                        }
                    }
                    val favActive = modelScopeFilter == "fav"
                    Surface(
                        onClick = { haptics.tick(); modelScopeFilter = "fav" },
                        shape = RoundedCornerShape(10.dp),
                        color = if (favActive) colors.accent else colors.bgCard,
                        border = if (favActive) null else BorderStroke(0.75.dp, colors.border),
                        modifier = Modifier.height(34.dp)
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 11.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(5.dp)
                        ) {
                            Icon(
                                if (favActive) Icons.Rounded.Star else Icons.Rounded.StarOutline,
                                contentDescription = null,
                                tint = if (favActive) colors.accentText else colors.textSecondary,
                                modifier = Modifier.size(14.dp)
                            )
                            Text(
                                if (favCount > 0) "${tr("收藏", "Favorites")} $favCount" else tr("收藏", "Favorites"),
                                color = if (favActive) colors.accentText else colors.textSecondary,
                                fontSize = 12.sp,
                                fontWeight = if (favActive) FontWeight.SemiBold else FontWeight.Medium,
                                maxLines = 1
                            )
                        }
                    }
                    if (railProvItems.isNotEmpty()) {
                        Box(
                            modifier = Modifier
                                .padding(horizontal = 2.dp)
                                .width(1.dp)
                                .height(18.dp)
                                .background(colors.border)
                        )
                    }
                    railProvItems.forEach { (pid, pLabel, urls) ->
                        val (pBase, pOAuthId) = urls
                        val active = modelScopeFilter == pid
                        Surface(
                            onClick = {
                                haptics.tick()
                                modelScopeFilter = if (active) "all" else pid
                            },
                            shape = RoundedCornerShape(10.dp),
                            color = colors.bgCard,
                            border = BorderStroke(
                                width = if (active) 1.2.dp else 0.75.dp,
                                color = if (active) colors.accent else colors.border
                            ),
                            modifier = Modifier.height(34.dp)
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                ModelBrandIcon(
                                    brandKey = resolveModelBrandKey(pLabel, pBase, pOAuthId),
                                    fallbackLabel = pLabel,
                                    size = 15.dp,
                                    framed = false,
                                    isProviderFallback = true
                                )
                                Text(
                                    text = pLabel,
                                    color = if (active) colors.textPrimary else colors.textSecondary,
                                    fontSize = 12.sp,
                                    fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.widthIn(max = 108.dp)
                                )
                            }
                        }
                    }
                }

                if (filteredGroups.isEmpty()) {
                    InsetGroup {
                        Text(
                            text = if (modelScopeFilter == "fav") tr("暂无收藏模型，点击右侧星标收藏", "No favorite models yet") else tr("无匹配模型", "No matching models"),
                            color = colors.textMuted,
                            fontSize = 13.sp,
                            modifier = Modifier.fillMaxWidth().padding(18.dp)
                        )
                    }
                }

                filteredGroups.forEach { group ->
                    val prov = providerById[group.providerId]
                    val pName = group.providerName
                    val items = group.profiles
                    val provOAuthId = prov?.oauthProviderId.orEmpty()
                    val provBrandId = resolveModelBrandKey(pName, group.providerBaseUrl, provOAuthId)
                    val sampleItem = items.firstOrNull()
                    val groupAuthType = sampleItem?.authType ?: prov?.authType ?: "api-key"
                    val activeInGroup = items.firstOrNull { it.id == defaultProfileId }
                    val isGroupOAuth = groupAuthType.equals("oauth", ignoreCase = true)
                    val hasExpiredInGroup = items.any { isOAuthTokenExpired(it.authType, it.oauthStatus, it.oauthExpiresAtMs) }
                    val isExpanded = dev.rokbot.app.ui.chat.isProviderGroupExpanded(
                        providerId = group.providerId,
                        expandedProviderIds = expandedProviderIds,
                        scope = modelScopeFilter,
                        searchQuery = modelSearchQuery
                    )
                    val lockedOpen = modelSearchQuery.isNotBlank() || modelScopeFilter != "all"
                    val chevronDeg by animateFloatAsState(
                        targetValue = if (isExpanded) 180f else 0f,
                        label = "prov_chevron_${group.providerId}"
                    )
                    val countText = if (isZh) "${items.size} 个模型" else "${items.size} models"
                    val metaText = if (prov != null && prov.apiFormat.isNotBlank()) {
                        "$countText · ${prov.apiFormat}"
                    } else {
                        countText
                    }

                    InsetGroup {
                        // Collapsible provider accordion header
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable(enabled = !lockedOpen) {
                                    haptics.tick()
                                    expandedProviderIds = if (group.providerId in expandedProviderIds) {
                                        expandedProviderIds - group.providerId
                                    } else {
                                        expandedProviderIds + group.providerId
                                    }
                                }
                                .padding(horizontal = 14.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            ModelBrandIcon(
                                brandKey = provBrandId,
                                fallbackLabel = pName,
                                size = 32.dp,
                                framed = true,
                                isProviderFallback = true
                            )
                            Spacer(Modifier.width(10.dp))
                            Column(
                                modifier = Modifier.weight(1f),
                                verticalArrangement = Arrangement.spacedBy(2.dp)
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                                ) {
                                    Text(
                                        text = pName,
                                        color = colors.textPrimary,
                                        fontSize = 14.5.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.weight(1f, fill = false)
                                    )
                                    Surface(
                                        shape = RoundedCornerShape(RokBotRadius.pill),
                                        color = colors.bgSurface2
                                    ) {
                                        Text(
                                            text = "${items.size}",
                                            color = colors.textMuted,
                                            fontSize = 10.5.sp,
                                            fontWeight = FontWeight.Medium,
                                            modifier = Modifier.padding(horizontal = 6.dp, vertical = 1.dp)
                                        )
                                    }
                                }
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                                ) {
                                    Text(
                                        text = metaText,
                                        color = colors.textMuted,
                                        fontSize = 11.5.sp,
                                        maxLines = 1
                                    )
                                    if (activeInGroup != null) {
                                        val activeDisp = dev.rokbot.app.ui.chat.stripProviderNamePrefix(
                                            activeInGroup.name,
                                            activeInGroup.model,
                                            pName
                                        )
                                        Row(
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                                            modifier = Modifier.weight(1f, fill = false)
                                        ) {
                                            Box(
                                                modifier = Modifier
                                                    .size(5.dp)
                                                    .clip(CircleShape)
                                                    .background(colors.success)
                                            )
                                            Text(
                                                text = if (isZh) "当前: $activeDisp" else "Active: $activeDisp",
                                                color = colors.success,
                                                fontSize = 11.sp,
                                                fontWeight = FontWeight.Medium,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis
                                            )
                                        }
                                    }
                                }
                            }
                            Spacer(Modifier.width(8.dp))
                            if (isGroupOAuth || hasExpiredInGroup) {
                                QuickAuthBadge(
                                    authType = groupAuthType,
                                    accountLabel = sampleItem?.accountLabel ?: prov?.accountLabel,
                                    oauthStatus = sampleItem?.oauthStatus ?: prov?.oauthStatus,
                                    oauthExpiresAtMs = sampleItem?.oauthExpiresAtMs ?: prov?.oauthExpiresAtMs
                                )
                                Spacer(Modifier.width(4.dp))
                            }
                            if (!lockedOpen) {
                                Icon(
                                    imageVector = Icons.Rounded.KeyboardArrowDown,
                                    contentDescription = if (isExpanded) tr("收起", "Collapse") else tr("展开", "Expand"),
                                    tint = colors.textMuted,
                                    modifier = Modifier
                                        .size(20.dp)
                                        .graphicsLayer { rotationZ = chevronDeg }
                                )
                            }
                        }

                        AnimatedVisibility(visible = isExpanded) {
                            Column(modifier = Modifier.fillMaxWidth()) {
                                items.forEach { prof ->
                                    InsetDivider()
                                    val isDefault = prof.id == defaultProfileId
                                    val testRes = testResults[prof.id]
                                    val isTesting = testingProfileId == prof.id
                                    val isSwitching = busyProfileId == prof.id
                                    val isProfOAuth = prof.authType.equals("oauth", ignoreCase = true)
                                    val ctxLabel = dev.rokbot.app.ui.chat.formatShortContextWindow(prof.contextWindowTokens)
                                    val dispName = dev.rokbot.app.ui.chat.stripProviderNamePrefix(prof.name, prof.model, pName)
                                    val fk = dev.rokbot.app.ui.chat.favoriteModelKey(group.providerId, prof.model)
                                    val isFav = fk in favoriteModels
                                    val itemBrand = resolveProfileBrandKey(
                                        model = prof.model,
                                        profileName = prof.name,
                                        providerName = pName,
                                        providerBaseUrl = group.providerBaseUrl,
                                        oauthProviderId = provOAuthId
                                    )
                                    Box(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .background(if (isDefault) activeRowBg else Color.Transparent)
                                            .clickable(enabled = canEditDefault && !isDefault && busyProfileId == null) {
                                                haptics.tick()
                                                switchDefault(prof.id, activeEffort)
                                            }
                                    ) {
                                        if (isDefault) {
                                            Box(
                                                modifier = Modifier
                                                    .align(Alignment.CenterStart)
                                                    .width(3.dp)
                                                    .height(34.dp)
                                                    .clip(RoundedCornerShape(topEnd = 3.dp, bottomEnd = 3.dp))
                                                    .background(activeBarColor)
                                            )
                                        }
                                        Row(
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .padding(start = 14.dp, end = 6.dp, top = 10.dp, bottom = 10.dp),
                                            verticalAlignment = Alignment.CenterVertically
                                        ) {
                                            ModelBrandIcon(
                                                brandKey = itemBrand,
                                                fallbackLabel = dispName,
                                                size = 30.dp,
                                                framed = true
                                            )
                                            Spacer(Modifier.width(10.dp))
                                            Column(
                                                modifier = Modifier.weight(1f),
                                                verticalArrangement = Arrangement.spacedBy(2.dp)
                                            ) {
                                                Row(
                                                    verticalAlignment = Alignment.CenterVertically,
                                                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                                                ) {
                                                    Text(
                                                        text = dispName,
                                                        color = colors.textPrimary,
                                                        fontSize = 14.sp,
                                                        fontWeight = if (isDefault) FontWeight.SemiBold else FontWeight.Medium,
                                                        maxLines = 1,
                                                        overflow = TextOverflow.Ellipsis,
                                                        modifier = Modifier.weight(1f, fill = false)
                                                    )
                                                    if (isDefault || isSwitching) {
                                                        Surface(
                                                            shape = RoundedCornerShape(6.dp),
                                                            color = colors.success.copy(alpha = 0.14f)
                                                        ) {
                                                            Text(
                                                                text = if (isSwitching) "…" else tr("默认", "Default"),
                                                                color = colors.success,
                                                                fontSize = 10.sp,
                                                                fontWeight = FontWeight.SemiBold,
                                                                modifier = Modifier.padding(horizontal = 6.dp, vertical = 1.dp)
                                                            )
                                                        }
                                                    }
                                                    if (!ctxLabel.isNullOrBlank()) {
                                                        Surface(
                                                            shape = RoundedCornerShape(6.dp),
                                                            color = colors.bgSurface2
                                                        ) {
                                                            Text(
                                                                text = ctxLabel,
                                                                color = colors.textSecondary,
                                                                fontSize = 10.sp,
                                                                fontWeight = FontWeight.Medium,
                                                                modifier = Modifier.padding(horizontal = 5.dp, vertical = 1.dp)
                                                            )
                                                        }
                                                    }
                                                    if (isProfOAuth) {
                                                        QuickAuthBadge(
                                                            authType = prof.authType,
                                                            accountLabel = prof.accountLabel,
                                                            oauthStatus = prof.oauthStatus,
                                                            oauthExpiresAtMs = prof.oauthExpiresAtMs
                                                        )
                                                    }
                                                }
                                                Text(
                                                    text = prof.model,
                                                    color = colors.textMuted,
                                                    fontSize = 11.5.sp,
                                                    fontFamily = FontFamily.Monospace,
                                                    maxLines = 1,
                                                    overflow = TextOverflow.Ellipsis
                                                )
                                            }
                                            if (canEditDefault) {
                                                Spacer(Modifier.width(6.dp))
                                                if (canShowAdminOAuthRefreshAction(canEditDefault, prof, hasCallback = true)) {
                                                    val isRefreshingRow = refreshingOAuthProfileId == prof.id
                                                    Surface(
                                                        onClick = { triggerOAuthRefresh(prof) },
                                                        enabled = refreshingOAuthProfileId == null,
                                                        shape = RoundedCornerShape(RokBotRadius.pill),
                                                        color = colors.warning.copy(alpha = if (colors.isDark) 0.22f else 0.14f)
                                                    ) {
                                                        Text(
                                                            text = if (isRefreshingRow) "…" else tr("刷新", "Refresh"),
                                                            color = colors.warning,
                                                            fontSize = 11.sp,
                                                            fontWeight = FontWeight.SemiBold,
                                                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
                                                        )
                                                    }
                                                    Spacer(Modifier.width(4.dp))
                                                }
                                                if (testRes != null) {
                                                    Surface(
                                                        shape = RoundedCornerShape(RokBotRadius.pill),
                                                        color = (if (testRes.ok) colors.success else colors.danger).copy(alpha = 0.12f)
                                                    ) {
                                                        Text(
                                                            text = if (testRes.ok) "${testRes.latencyMs}ms" else tr("失败", "Err"),
                                                            color = if (testRes.ok) colors.success else colors.danger,
                                                            fontSize = 10.5.sp,
                                                            fontWeight = FontWeight.SemiBold,
                                                            modifier = Modifier.padding(horizontal = 6.dp, vertical = 3.dp)
                                                        )
                                                    }
                                                    Spacer(Modifier.width(4.dp))
                                                }
                                                Surface(
                                                    onClick = { if (!isTesting) { haptics.tick(); runProfileTest(prof.id, fromHero = false) } },
                                                    shape = RoundedCornerShape(RokBotRadius.pill),
                                                    color = colors.bgSurface2,
                                                    border = BorderStroke(0.6.dp, colors.border)
                                                ) {
                                                    Text(
                                                        text = if (isTesting) "…" else tr("测试", "Test"),
                                                        color = colors.textSecondary,
                                                        fontSize = 11.sp,
                                                        fontWeight = FontWeight.Medium,
                                                        modifier = Modifier.padding(horizontal = 9.dp, vertical = 4.dp)
                                                    )
                                                }
                                            }
                                            IconButton(
                                                onClick = {
                                                    haptics.tick()
                                                    favoriteModels = dev.rokbot.app.ui.chat.ModelFavoritesStore.toggle(context, fk)
                                                },
                                                modifier = Modifier.size(34.dp)
                                            ) {
                                                Icon(
                                                    imageVector = if (isFav) Icons.Rounded.Star else Icons.Rounded.StarOutline,
                                                    contentDescription = if (isFav) tr("取消收藏", "Unfavorite") else tr("收藏", "Favorite"),
                                                    tint = if (isFav) Color(0xFFF59E0B) else colors.textMuted.copy(alpha = 0.5f),
                                                    modifier = Modifier.size(18.dp)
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

            // 3. Collapsible Scenario Routing (Admin only)
            if (canEditDefault && modelResp != null) {
                InsetGroup {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable {
                                haptics.tick()
                                scenariosExpanded = !scenariosExpanded
                            }
                            .padding(horizontal = 14.dp, vertical = 13.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(Icons.Rounded.Tune, contentDescription = null, tint = colors.textSecondary, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(10.dp))
                        Text(
                            text = tr("场景专属路由", "Scenario Routes"),
                            color = colors.textPrimary,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.weight(1f)
                        )
                        Surface(shape = RoundedCornerShape(RokBotRadius.pill), color = colors.bgSurface2) {
                            Text(
                                text = if (customScenarioCount > 0) {
                                    if (isZh) "$customScenarioCount 项自定义" else "$customScenarioCount custom"
                                } else tr("全部沿用默认", "All default"),
                                color = colors.textMuted,
                                fontSize = 11.sp,
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                            )
                        }
                        Spacer(Modifier.width(6.dp))
                        Icon(
                            imageVector = if (scenariosExpanded) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore,
                            contentDescription = null,
                            tint = colors.textMuted,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                    AnimatedVisibility(visible = scenariosExpanded) {
                        Column(modifier = Modifier.fillMaxWidth()) {
                            MODEL_SCENARIO_LIST.forEach { sc ->
                                InsetDivider()
                                val curPid = scenarioRoutes[sc.key]?.profileId.orEmpty()
                                val curProf = summaryProfiles.firstOrNull { it.id == curPid }
                                InsetNavRow(
                                    title = tr(sc.zh, sc.en),
                                    subtitle = curProf?.name?.ifBlank { curProf.model }
                                        ?: if (sc.key == "voiceCall") tr("跟随 Bot 模型", "Follow Bot model") else tr("沿用默认主模型", "Follow primary model"),
                                    leadingIcon = Icons.Rounded.Route,
                                    trailingText = if (curProf != null) tr("更换", "Change") else null,
                                    enabled = canEditDefault,
                                    onClick = {
                                        haptics.tick()
                                        activeScenarioPicker = sc
                                    }
                                )
                            }
                        }
                    }
                }
            }

            // 4. Collapsible Per-Bot Model Routing Management
            val configurableBots = remember(state.agents) { state.agents.filter { !it.isGroup } }
            if (configurableBots.isNotEmpty()) {
                val botRoutesMap = effectiveSummary?.botRoutes.orEmpty()
                val botVoiceRoutesMap = effectiveSummary?.botVoiceRoutes ?: modelResp?.config?.botVoiceRoutes.orEmpty()
                val globalVoicePid = effectiveSummary?.voiceCallRoute?.profileId ?: scenarioRoutes["voiceCall"]?.profileId.orEmpty()
                val overrideCount = configurableBots.count {
                    !botRoutesMap[it.id]?.profileId.isNullOrBlank() ||
                        !botVoiceRoutesMap[it.id]?.profileId.isNullOrBlank()
                }
                InsetGroup {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable {
                                haptics.tick()
                                botModelsExpanded = !botModelsExpanded
                            }
                            .padding(horizontal = 14.dp, vertical = 13.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(Icons.Rounded.SmartToy, contentDescription = null, tint = colors.textSecondary, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(10.dp))
                        Text(
                            text = tr("Bot 专属模型", "Per-Bot Models"),
                            color = colors.textPrimary,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.weight(1f)
                        )
                        Surface(shape = RoundedCornerShape(RokBotRadius.pill), color = colors.bgSurface2) {
                            Text(
                                text = if (overrideCount > 0) {
                                    if (isZh) "$overrideCount 个专属" else "$overrideCount custom"
                                } else tr("全部跟随默认", "All default"),
                                color = colors.textMuted,
                                fontSize = 11.sp,
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                            )
                        }
                        Spacer(Modifier.width(6.dp))
                        Icon(
                            imageVector = if (botModelsExpanded) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore,
                            contentDescription = null,
                            tint = colors.textMuted,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                    AnimatedVisibility(visible = botModelsExpanded) {
                        val effectiveGw = remember(state.savedAccounts, state.profile) {
                            Storage.getGatewayUrl(context)?.takeIf { it.isNotBlank() }
                        }
                        Column(modifier = Modifier.fillMaxWidth()) {
                            configurableBots.forEach { bot ->
                                InsetDivider()
                                val route = botRoutesMap[bot.id]
                                val isOverridden = !route?.profileId.isNullOrBlank()
                                val prof = if (isOverridden) {
                                    summaryProfiles.firstOrNull { it.id == route?.profileId }
                                } else defaultProfile
                                val effLabel = route?.effort?.takeIf { it.isNotBlank() && it != "default" }
                                    ?.let { " · ${dev.rokbot.app.ui.chat.formatEffortLabel(it, isZh)}" }.orEmpty()
                                val subLabel = if (isOverridden) {
                                    tr("专属 · ${prof?.name?.ifBlank { prof.model } ?: route?.profileId.orEmpty()}$effLabel",
                                        "Custom · ${prof?.name?.ifBlank { prof.model } ?: route?.profileId.orEmpty()}$effLabel")
                                } else {
                                    tr("跟随默认 (${prof?.name?.ifBlank { prof.model } ?: "—"})",
                                        "Default (${prof?.name?.ifBlank { prof.model } ?: "—"})")
                                }
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clickable {
                                            haptics.tick()
                                            botModelSwitchError = null
                                            activeBotModelPicker = bot
                                        }
                                        .padding(horizontal = 14.dp, vertical = 10.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                                ) {
                                    AgentAvatar(
                                        agent = bot,
                                        allAgents = state.agents,
                                        gatewayUrl = effectiveGw,
                                        size = 34.dp,
                                        showRunningDot = false
                                    )
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            text = bot.name.ifBlank { bot.id },
                                            color = colors.textPrimary,
                                            fontSize = 14.sp,
                                            fontWeight = FontWeight.Medium,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                        Text(
                                            text = subLabel,
                                            color = if (isOverridden) colors.textSecondary else colors.textMuted,
                                            fontSize = 12.sp,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                    }
                                    if (isOverridden) {
                                        Surface(
                                            shape = RoundedCornerShape(RokBotRadius.pill),
                                            color = colors.accent.copy(alpha = if (colors.isDark) 0.16f else 0.08f)
                                        ) {
                                            Text(
                                                text = tr("专属", "Custom"),
                                                color = colors.textPrimary,
                                                fontSize = 10.sp,
                                                fontWeight = FontWeight.SemiBold,
                                                modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                                            )
                                        }
                                    }
                                    Icon(
                                        imageVector = Icons.Rounded.ChevronRight,
                                        contentDescription = null,
                                        tint = colors.textMuted,
                                        modifier = Modifier.size(18.dp)
                                    )
                                }
                                val voiceRoute = botVoiceRoutesMap[bot.id]
                                val voicePid = voiceRoute?.profileId.orEmpty()
                                val voiceProf = if (voicePid.isNotBlank()) summaryProfiles.firstOrNull { it.id == voicePid } else null
                                val voiceSubLabel = voiceProf?.name?.ifBlank { voiceProf.model }
                                    ?: if (globalVoicePid.isNotBlank()) tr("跟随全局通话模型", "Follow global voice model") else tr("跟随 Bot 模型", "Follow Bot model")
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clickable {
                                            haptics.tick()
                                            activeBotVoiceModelPicker = bot
                                        }
                                        .padding(start = 58.dp, end = 14.dp, top = 2.dp, bottom = 10.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                                ) {
                                    Icon(
                                        imageVector = Icons.Rounded.Phone,
                                        contentDescription = null,
                                        tint = colors.textMuted,
                                        modifier = Modifier.size(14.dp)
                                    )
                                    Text(
                                        text = tr("语音通话模型", "Voice call model"),
                                        color = colors.textSecondary,
                                        fontSize = 12.sp,
                                        modifier = Modifier.weight(1f)
                                    )
                                    Text(
                                        text = voiceSubLabel,
                                        color = if (voiceProf != null) colors.textPrimary else colors.textMuted,
                                        fontSize = 11.5.sp,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                    Icon(
                                        imageVector = Icons.Rounded.ChevronRight,
                                        contentDescription = null,
                                        tint = colors.textMuted,
                                        modifier = Modifier.size(15.dp)
                                    )
                                }
                            }
                        }
                    }
                }
            }

            Text(
                text = tr(
                    "新增服务商、API Key 与免费预设模型请在 Host 管理后台（/admin/）中配置。",
                    "Providers, API keys, and free presets are managed in Host Admin (/admin/)."
                ),
                color = colors.textMuted,
                fontSize = 12.sp,
                lineHeight = 17.sp,
                modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
            )

            Spacer(Modifier.height(24.dp))
        }
    }

    if (showDefaultModelPicker) {
        dev.rokbot.app.ui.chat.HostModelPickerSheet(
            title = tr("选择默认模型", "Select Default Model"),
            profiles = summaryProfiles,
            providers = providers,
            catalogByProvider = catalogByProvider,
            selectedProfileId = defaultProfileId.ifBlank { null },
            defaultProfileId = defaultProfileId.ifBlank { null },
            allowInherit = false,
            showEffort = defaultProfile != null,
            activeEffort = activeEffort,
            supportedEfforts = defaultProfile?.efforts.orEmpty(),
            isBusy = busyProfileId != null,
            canEditDefaultRoute = canEditDefault,
            onSelectProfile = { profileId, effort ->
                if (!profileId.isNullOrBlank()) {
                    showDefaultModelPicker = false
                    switchDefault(profileId, effort)
                }
            },
            onSelectEffort = { effort ->
                if (defaultProfileId.isNotBlank()) {
                    switchDefault(defaultProfileId, effort)
                }
            },
            onEnableCustomModel = if (canEditDefault && modelResp != null) {
                { pvId, mdId, disp, ctx ->
                    val newPid = repository.api.enableCustomModelProfile(pvId, mdId, disp, ctx)
                    if (!newPid.isNullOrBlank()) {
                        showDefaultModelPicker = false
                        switchDefault(newPid, "default")
                    }
                }
            } else null,
            onRefresh = { reload() },
            onRefreshOAuth = { prof ->
                runCatching {
                    repository.api.refreshModelOAuth(
                        profileId = prof.id,
                        providerId = prof.providerId.takeIf { it.isNotBlank() }
                    )
                    Unit
                }.onSuccess { reload() }
            },
            onDismiss = { showDefaultModelPicker = false }
        )
    }

    activeBotModelPicker?.let { bot ->
        val botModelState = dev.rokbot.app.ui.chat.resolveEffectiveBotModelState(
            agentId = bot.id,
            isGroup = false,
            summary = effectiveSummary,
            isZh = isZh
        )
        dev.rokbot.app.ui.chat.QuickModelSwitcherSheet(
            agentName = bot.name.ifBlank { bot.id },
            summary = effectiveSummary,
            state = botModelState,
            isBusy = switchingBotModel,
            errorMessage = botModelSwitchError,
            providers = providers,
            catalogByProvider = catalogByProvider,
            onEnableCustomModel = if (canEditDefault && modelResp != null) {
                { pvId, mdId, disp, ctx ->
                    val newPid = repository.api.enableCustomModelProfile(pvId, mdId, disp, ctx)
                    if (!newPid.isNullOrBlank()) {
                        repository.switchBotModelRoute(bot.id, newPid, "default")
                        reload()
                        activeBotModelPicker = null
                    }
                }
            } else null,
            onSelectProfile = { profileId, effort ->
                if (switchingBotModel) return@QuickModelSwitcherSheet
                switchingBotModel = true
                botModelSwitchError = null
                scope.launch {
                    val res = repository.switchBotModelRoute(bot.id, profileId, effort)
                    switchingBotModel = false
                    res.onSuccess { resp ->
                        val targetName = effectiveSummary?.profiles
                            ?.firstOrNull { it.id == profileId }
                            ?.let { it.name.ifBlank { it.model } }
                        Toast.makeText(
                            context,
                            dev.rokbot.app.ui.chat.formatModelSwitchNotice(resp, targetName, isZh),
                            Toast.LENGTH_SHORT
                        ).show()
                        summaryResp = repository.homeState.value.modelSummary
                        activeBotModelPicker = null
                    }.onFailure { err ->
                        botModelSwitchError = err.message ?: if (isZh) "切换失败" else "Switch failed"
                    }
                }
            },
            onSelectEffort = { effort ->
                val currentPid = botModelState.activeProfile?.id ?: return@QuickModelSwitcherSheet
                if (switchingBotModel) return@QuickModelSwitcherSheet
                switchingBotModel = true
                botModelSwitchError = null
                scope.launch {
                    val res = repository.switchBotModelRoute(bot.id, currentPid, effort)
                    switchingBotModel = false
                    res.onSuccess { resp ->
                        Toast.makeText(
                            context,
                            dev.rokbot.app.ui.chat.formatModelSwitchNotice(resp, botModelState.displayLabel, isZh),
                            Toast.LENGTH_SHORT
                        ).show()
                        summaryResp = repository.homeState.value.modelSummary
                    }.onFailure { err ->
                        botModelSwitchError = err.message ?: if (isZh) "更新失败" else "Update failed"
                    }
                }
            },
            onRefresh = { reload() },
            onDismiss = {
                botModelSwitchError = null
                activeBotModelPicker = null
            },
            canEditDefaultRoute = canEditDefault,
            onRefreshOAuth = { prof ->
                runCatching {
                    repository.api.refreshModelOAuth(
                        profileId = prof.id,
                        providerId = prof.providerId.takeIf { it.isNotBlank() }
                    )
                    Unit
                }.onSuccess { reload() }
            }
        )
    }

    activeBotVoiceModelPicker?.let { bot ->
        val botVoiceRoutesMap = effectiveSummary?.botVoiceRoutes ?: modelResp?.config?.botVoiceRoutes.orEmpty()
        val globalVoicePid = effectiveSummary?.voiceCallRoute?.profileId ?: scenarioRoutes["voiceCall"]?.profileId.orEmpty()
        val botCustomPid = effectiveSummary?.botRoutes?.get(bot.id)?.profileId.orEmpty()
        val currentVoicePid = botVoiceRoutesMap[bot.id]?.profileId.orEmpty()
        dev.rokbot.app.ui.chat.HostModelPickerSheet(
            title = tr("语音通话模型", "Voice Call Model"),
            subtitleTag = bot.name.ifBlank { bot.id },
            profiles = summaryProfiles,
            providers = providers,
            catalogByProvider = catalogByProvider,
            selectedProfileId = currentVoicePid.ifBlank { null },
            defaultProfileId = botCustomPid.ifBlank { globalVoicePid }.ifBlank { defaultProfileId }.ifBlank { null },
            allowInherit = true,
            inheritTitle = if (globalVoicePid.isNotBlank()) tr("跟随全局通话模型", "Follow global voice model") else tr("跟随 Bot 模型", "Follow Bot model"),
            showEffort = false,
            onSelectProfile = { profileId, _ ->
                activeBotVoiceModelPicker = null
                scope.launch {
                    val res = repository.switchBotVoiceModelRoute(bot.id, profileId)
                    res.onSuccess {
                        summaryResp = repository.homeState.value.modelSummary
                        haptics.confirm()
                        Toast.makeText(
                            context,
                            if (profileId.isNullOrBlank()) {
                                if (isZh) "已恢复跟随 Bot/全局通话模型" else "Voice call model reset to inherit"
                            } else {
                                if (isZh) "已更新语音通话模型，下一句生效" else "Voice call model updated for next turn"
                            },
                            Toast.LENGTH_SHORT
                        ).show()
                    }.onFailure { err ->
                        haptics.reject()
                        Toast.makeText(
                            context,
                            err.message ?: if (isZh) "切换失败" else "Switch failed",
                            Toast.LENGTH_SHORT
                        ).show()
                    }
                }
            },
            onRefresh = { reload() },
            onDismiss = { activeBotVoiceModelPicker = null }
        )
    }

    activeScenarioPicker?.let { scenario ->
        val currentPid = scenarioRoutes[scenario.key]?.profileId.orEmpty()
        dev.rokbot.app.ui.chat.HostModelPickerSheet(
            title = tr("选择「${scenario.zh}」模型", "Model for ${scenario.en}"),
            profiles = summaryProfiles,
            providers = providers,
            catalogByProvider = catalogByProvider,
            selectedProfileId = currentPid.ifBlank { null },
            defaultProfileId = defaultProfileId.ifBlank { null },
            allowInherit = true,
            inheritTitle = if (scenario.key == "voiceCall") tr("跟随 Bot 模型", "Follow Bot model") else tr("沿用默认路由", "Follow default route"),
            showEffort = false,
            onSelectProfile = { profileId, _ ->
                val targetKey = scenario.key
                activeScenarioPicker = null
                scope.launch {
                    if (repository.api.setScenarioModelRoute(targetKey, profileId)) {
                        haptics.confirm()
                        reload()
                    } else haptics.reject()
                }
            },
            onEnableCustomModel = if (canEditDefault && modelResp != null) {
                { pvId, mdId, disp, ctx ->
                    val newPid = repository.api.enableCustomModelProfile(pvId, mdId, disp, ctx)
                    if (!newPid.isNullOrBlank()) {
                        val targetKey = scenario.key
                        activeScenarioPicker = null
                        if (repository.api.setScenarioModelRoute(targetKey, newPid)) {
                            haptics.confirm()
                            reload()
                        } else haptics.reject()
                    }
                }
            } else null,
            onRefresh = { reload() },
            onDismiss = { activeScenarioPicker = null }
        )
    }
}
