package dev.rokbot.app.ui.home

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.StartOffset
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.animateIntOffsetAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.LocalOverscrollFactory
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.PressInteraction
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import dev.rokbot.app.NativeActivityLauncher
import dev.rokbot.app.data.local.DraftEntity
import dev.rokbot.app.data.local.LocalCacheDb
import dev.rokbot.app.data.local.OutboxItemEntity
import dev.rokbot.app.data.model.AgentSummary
import dev.rokbot.app.data.model.SidebarSection
import dev.rokbot.app.ui.plugins.LucideTerminalIcon
import dev.rokbot.app.data.model.normalizedWorkbenchTabs
import dev.rokbot.app.data.remote.StreamConnectionState
import dev.rokbot.app.data.repo.ChatRepository
import dev.rokbot.app.data.repo.GroupedAgents
import dev.rokbot.app.data.repo.HomeGroupKey
import dev.rokbot.app.data.repo.HomeUiState
import dev.rokbot.app.data.repo.TranscriptNormalizer
import dev.rokbot.app.ui.chat.LocalVoiceCallController
import dev.rokbot.app.ui.chat.MinimizedCallTopBarButton
import dev.rokbot.app.ui.chat.VoiceCallSessionController
import dev.rokbot.app.ui.components.*
import dev.rokbot.app.ui.pairing.PairingScreen
import dev.rokbot.app.ui.settings.ModelSettingsSubpage
import dev.rokbot.app.ui.theme.LocalIsChinese
import dev.rokbot.app.ui.theme.LocalReducedMotion
import dev.rokbot.app.ui.theme.RokBotPalette
import dev.rokbot.app.ui.theme.TimeFormatter
import dev.rokbot.app.ui.theme.tr
import dev.rokbot.design.tokens.RokBotMotion
import dev.rokbot.design.tokens.RokBotRadius
import dev.rokbot.design.tokens.RokBotSize
import dev.rokbot.design.tokens.glassStroke
import dev.rokbot.design.tokens.glassSurface
import dev.rokbot.design.tokens.RokBotType
import dev.rokbot.nativeapp.AppUpdater
import dev.rokbot.nativeapp.ConnectionHistory
import dev.rokbot.nativeapp.Storage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlin.math.sqrt

@Stable
class HomeScrollPositionHolder(
    var index: Int = 0,
    var offset: Int = 0
)

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun HomeScreen(
    repository: ChatRepository,
    gatewayUrl: String?,
    onOpenChat: (String) -> Unit,
    onOpenSettings: () -> Unit,
    onOpenSettingsTarget: (SettingsSearchTarget) -> Unit = { onOpenSettings() },
    onOpenConnectors: () -> Unit,
    onOpenWorkbench: (String?) -> Unit = {},
    onOpenPairing: () -> Unit,
    onOpenNotificationSettings: () -> Unit = onOpenSettings,
    onOpenChatEntry: (agentId: String, entryId: String?) -> Unit = { id, _ -> onOpenChat(id) },
    onOpenBotDetail: (String) -> Unit = { onOpenChat(it) },
    onOpenThreads: () -> Unit = {},
    onOpenUpdates: ((autoInstall: Boolean) -> Unit)? = null,
    onOpenDiagnostics: () -> Unit = {},
    scrollPositionHolder: HomeScrollPositionHolder? = null
) {
    val state by repository.homeState.collectAsState()
    val draftsByAgent by repository.draftsByAgent.collectAsState()
    val colors = RokBotPalette
    val isZh = LocalIsChinese.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val isBackSwipePreview = LocalIsBackSwipePreview.current
    val haptics = LocalHapticFeedback.current
    val rbHaptics = rememberRokBotHaptics()
    val listState = rememberLazyListState(
        initialFirstVisibleItemIndex = scrollPositionHolder?.index ?: 0,
        initialFirstVisibleItemScrollOffset = scrollPositionHolder?.offset ?: 0
    )
    LaunchedEffect(listState, scrollPositionHolder, isBackSwipePreview) {
        if (!isBackSwipePreview && scrollPositionHolder != null) {
            snapshotFlow { listState.firstVisibleItemIndex to listState.firstVisibleItemScrollOffset }
                .collect { (idx, off) ->
                    scrollPositionHolder.index = idx
                    scrollPositionHolder.offset = off
                }
        }
    }
    DisposableEffect(listState, scrollPositionHolder, isBackSwipePreview) {
        onDispose {
            if (!isBackSwipePreview && scrollPositionHolder != null) {
                scrollPositionHolder.index = listState.firstVisibleItemIndex
                scrollPositionHolder.offset = listState.firstVisibleItemScrollOffset
            }
        }
    }
    var itemAnimationsEnabled by remember { mutableStateOf(false) }
    LaunchedEffect(isBackSwipePreview) {
        if (!isBackSwipePreview) {
            delay(360L)
            itemAnimationsEnabled = true
        }
    }
    val liveGateway by repository.api.liveGatewayUrl.collectAsState()
    val effectiveGatewayUrl = remember(liveGateway, gatewayUrl, state.savedAccounts, state.profile) {
        selectEffectiveHttpGatewayUrl(liveGateway ?: gatewayUrl, Storage.getGatewayUrl(context))
    }

    var plusButtonBounds by remember { mutableStateOf(Rect.Zero) }
    var plusMenuAnchorBounds by remember { mutableStateOf<Rect?>(null) }
    var showCreateBotDialog by remember { mutableStateOf(false) }
    var showCreateGroupSheet by remember { mutableStateOf(false) }
    var showCreateSectionSheet by remember { mutableStateOf(false) }
    var createSectionPreselectedAgentId by remember { mutableStateOf<String?>(null) }
    var editingSection by remember { mutableStateOf<SidebarSection?>(null) }
    var renamingSection by remember { mutableStateOf<SidebarSection?>(null) }
    var deletingSection by remember { mutableStateOf<SidebarSection?>(null) }
    var moveToGroupAgent by remember { mutableStateOf<AgentSummary?>(null) }
    var renamingAgent by remember { mutableStateOf<AgentSummary?>(null) }
    var showNotificationsSheet by remember { mutableStateOf(false) }
    var showAccountSwitcherSheet by remember { mutableStateOf(false) }
    var showAddAccountLogin by remember { mutableStateOf(false) }
    var showModelSettingsOverlay by remember { mutableStateOf(false) }
    var showHiddenBotsSheet by remember { mutableStateOf(false) }
    var showHiddenHelpSheet by remember { mutableStateOf(false) }
    var showFailuresSheet by remember { mutableStateOf(false) }
    var showImportTemplateSheet by remember { mutableStateOf(false) }
    var contextMenuRequest by remember { mutableStateOf<HomeContextMenuRequest?>(null) }
    var deleteConfirmAgent by remember { mutableStateOf<AgentSummary?>(null) }
    var snackbarMessage by remember { mutableStateOf<String?>(null) }
    var activeToast by remember { mutableStateOf<Toast?>(null) }
    val voiceCallController = LocalVoiceCallController.current

    // Full-screen in-place Search state (rememberSaveable + hoisted scroll/snapshot so Back from Chat preserves query & scroll)
    var isSearchActive by rememberSaveable { mutableStateOf(false) }
    var searchQuery by rememberSaveable { mutableStateOf("") }
    var searchFilterId by rememberSaveable { mutableStateOf(HomeSearchFilter.ALL.id) }
    val searchFilter = remember(searchFilterId) {
        HomeSearchFilter.entries.find { it.id == searchFilterId } ?: HomeSearchFilter.ALL
    }
    val searchListState = rememberLazyListState()
    val searchCacheSnapshot = remember { HomeSearchCacheSnapshot() }

    // Observe AppUpdater availability for avatar badge & dismissible update banner
    var updateState by remember { mutableIntStateOf(AppUpdater.state()) }
    var updateInfo by remember { mutableStateOf(AppUpdater.info()) }
    var updateProgress by remember { mutableIntStateOf(AppUpdater.progress()) }
    val dismissedUpdateCode by repository.dismissedUpdateBannerCode.collectAsState()
    var hasAppUpdate by remember {
        mutableStateOf(
            AppUpdater.state().let {
                it == AppUpdater.STATE_AVAILABLE || it == AppUpdater.STATE_DOWNLOADING || it == AppUpdater.STATE_READY
            }
        )
    }
    DisposableEffect(Unit) {
        val listener = Runnable {
            val s = AppUpdater.state()
            updateState = s
            updateInfo = AppUpdater.info()
            updateProgress = AppUpdater.progress()
            hasAppUpdate = s == AppUpdater.STATE_AVAILABLE || s == AppUpdater.STATE_DOWNLOADING || s == AppUpdater.STATE_READY
        }
        AppUpdater.addListener(listener)
        onDispose { AppUpdater.removeListener(listener) }
    }
    val showUpdateBanner = hasAppUpdate && (updateInfo?.availableVersionCode ?: 0L) != dismissedUpdateCode

    val allVisibleAgents = remember(state.agents) {
        state.agents.filter { !it.isHiddenFromSidebar }
    }
    val hiddenAgents = remember(state.agents) {
        state.agents.filter { it.isHiddenFromSidebar }
    }
    val workbenchTabs = remember(state.pluginRuntime) {
        state.pluginRuntime?.normalizedWorkbenchTabs().orEmpty()
    }
    LaunchedEffect(state.isPaired) {
        if (state.isPaired && state.pluginRuntime == null) {
            repository.refreshPluginRuntime()
        }
    }
    LaunchedEffect(state.unreadFilter) {
        if (state.unreadFilter != "all") {
            repository.setUnreadFilter("all")
        }
    }
    val filteredAgents = state.agents
    val isFiltered = false
    var openSwipeAgentId by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(listState.isScrollInProgress) {
        if (listState.isScrollInProgress && openSwipeAgentId != null) {
            openSwipeAgentId = null
        }
    }
    LaunchedEffect(repository, isBackSwipePreview) {
        if (isBackSwipePreview) return@LaunchedEffect
        repository.reconnectFeedbackEvents.collect { fb ->
            if (!fb.connected) {
                rbHaptics.reject()
                val detail = fb.detail?.takeIf { it.isNotBlank() }
                val msg = if (detail != null) {
                    zhEn(isZh, "未连接到服务器：$detail", "Could not connect: $detail")
                } else {
                    zhEn(isZh, "仍未连接到服务器", "Still unable to connect to server")
                }
                activeToast?.cancel()
                activeToast = Toast.makeText(context, msg, Toast.LENGTH_LONG).also { it.show() }
            } else {
                rbHaptics.confirm()
                val msg = zhEn(isZh, "已重新连接到服务器", "Reconnected to server")
                activeToast?.cancel()
                activeToast = Toast.makeText(context, msg, Toast.LENGTH_SHORT).also { it.show() }
            }
        }
    }
    val showOfflineFloatingBar = state.isOffline || state.isStaleSnapshot ||
        state.isManualReconnecting || !state.reconnectErrorMessage.isNullOrBlank()
    val hasBanners = state.needsModel || (state.diskPressure?.isActiveWarning == true)

    val isStatusGroupedMode = state.listArrangement == "lastMessage"
    val (pinnedAgents, unpinnedFilteredAgents) = remember(filteredAgents, state.hostSettings.pinnedAgentIds) {
        partitionPinnedAndListAgents(filteredAgents, state.hostSettings.pinnedAgentIds)
    }
    val grouped = remember(unpinnedFilteredAgents) {
        TranscriptNormalizer.groupAgents(unpinnedFilteredAgents, emptyList())
    }
    val flatAgents = remember(unpinnedFilteredAgents) {
        TranscriptNormalizer.flatSortAgents(unpinnedFilteredAgents, emptyList())
    }
    val botSections = remember(unpinnedFilteredAgents, state.hostSettings.sidebarSections, isZh, isFiltered) {
        val built = TranscriptNormalizer.buildBotSections(
            agents = unpinnedFilteredAgents,
            pinnedIds = emptyList(),
            sidebarSections = state.hostSettings.sidebarSections,
            pinnedTitle = if (isZh) "置顶" else "Pinned",
            otherTitle = if (isZh) "其他 Bot" else "All Bots"
        ).filter { !it.isPinned }
        if (isFiltered) built.filter { it.agents.isNotEmpty() } else built
    }
    val hasExplicitBotGroups = state.hostSettings.sidebarSections.isNotEmpty()

    // Mirror displayed LazyColumn row indices -> HomeGroupKey? for accurate UnreadJumpOverlay
    val rowGroupKeys = remember(
        hasBanners,
        isStatusGroupedMode,
        hasExplicitBotGroups,
        pinnedAgents,
        grouped,
        botSections,
        flatAgents,
        state.sectionCollapsed,
        hiddenAgents.size
    ) {
        buildList<HomeGroupKey?> {
            if (hasBanners) add(null)
            if (pinnedAgents.isNotEmpty()) {
                add(null) // PinnedStrip (shown in both default and 4-status modes)
            }
            if (isStatusGroupedMode) {
                val sections = listOf(
                    HomeGroupKey.PENDING to grouped.pending,
                    HomeGroupKey.RUNNING to grouped.running,
                    HomeGroupKey.UNREAD to grouped.unread,
                    HomeGroupKey.READ to grouped.read
                )
                for ((groupKey, itemsList) in sections) {
                    if (itemsList.isEmpty()) continue
                    val collapsed = state.sectionCollapsed[groupKey.name.lowercase()] == true
                    add(null) // stickyHeader
                    if (!collapsed) {
                        repeat(itemsList.size) { add(groupKey) }
                    }
                }
            } else if (hasExplicitBotGroups) {
                for (group in botSections) {
                    val secKey = "bot_${group.id}"
                    val collapsed = (state.sectionCollapsed[secKey] ?: state.sectionCollapsed[group.id]) == true
                    add(null) // stickyHeader
                    if (!collapsed) {
                        if (group.agents.isEmpty() && group.section != null) {
                            add(null) // empty section placeholder row
                        } else {
                            group.agents.forEach { add(TranscriptNormalizer.classifyGroup(it)) }
                        }
                    }
                }
            } else {
                flatAgents.forEach { add(TranscriptNormalizer.classifyGroup(it)) }
            }
            if (hiddenAgents.isNotEmpty() && !isFiltered) {
                add(null) // HiddenChatsSectionRow
            }
        }
    }

    val jumpTargets by remember(rowGroupKeys) {
        derivedStateOf {
            val visible = listState.layoutInfo.visibleItemsInfo.map { it.index }.toSet()
            computeUnreadJumpTargets(rowGroupKeys, visible)
        }
    }

    val totalFailedSends = remember(state.outboxCountByAgent, state.trays) {
        state.outboxCountByAgent.values.sum() + state.trays.size
    }

    val openUpdatesPage: (Boolean) -> Unit = { autoInstall ->
        val custom = onOpenUpdates
        if (custom != null) {
            custom(autoInstall)
        } else {
            runCatching {
                context.startActivity(
                    android.content.Intent(context, dev.rokbot.nativeapp.UpdateActivity::class.java).apply {
                        putExtra(dev.rokbot.nativeapp.UpdateActivity.EXTRA_AUTO_INSTALL, autoInstall)
                    }
                )
            }
        }
    }

    val renderHomeBanners: @Composable () -> Unit = {
        HomeBanners(
            state = state,
            onOpenModels = { showModelSettingsOverlay = true }
        )
    }

    val snackbarHostState = remember { SnackbarHostState() }
    LaunchedEffect(snackbarMessage) {
        snackbarMessage?.let {
            snackbarHostState.showSnackbar(it)
            snackbarMessage = null
        }
    }

    val rosterAlphaState = animateFloatAsState(
        targetValue = if (isSearchActive) 0f else 1f,
        animationSpec = tween(160),
        label = "roster_crossfade"
    )
    val reducedMotion = LocalReducedMotion.current
    val peekBlurDp by animateDpAsState(
        targetValue = if (contextMenuRequest != null) 12.dp else 0.dp,
        animationSpec = tween(if (reducedMotion) 0 else 180),
        label = "home_peek_blur"
    )

    Box(modifier = Modifier.fillMaxSize()) {
        // Layer 1: Home Roster (full-bleed list under transparent floating TopBar + BottomBar)
        Scaffold(
            containerColor = colors.bgPaper,
            contentWindowInsets = WindowInsets(0),
            snackbarHost = { SnackbarHost(snackbarHostState) },
            modifier = Modifier
                .graphicsLayer { alpha = rosterAlphaState.value }
                .then(
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && peekBlurDp > 0.1.dp) {
                        Modifier.blur(peekBlurDp)
                    } else {
                        Modifier
                    }
                )
        ) { innerPadding ->
            val statusTop = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
            val navBottom = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
            val headerBarHeight = 58.dp
            val headerTopInset = statusTop + headerBarHeight
            val updateBannerTopSpace = if (showUpdateBanner) 72.dp else 0.dp
            val bottomInset = maxOf(innerPadding.calculateBottomPadding(), navBottom) + 92.dp +
                (if (showOfflineFloatingBar) 58.dp else 0.dp)

            Box(modifier = Modifier.fillMaxSize()) {
                val density = LocalDensity.current
                val reducedMotion = LocalReducedMotion.current
                val maxOverscrollPx = with(density) { 120.dp.toPx() }
                val resistancePx = with(density) { 220.dp.toPx() }
                val silentRefreshThresholdPx = with(density) { 64.dp.toPx() }
                var overscrollViewportHeightPx by remember { mutableIntStateOf(0) }
                val headerTopContentPx = with(density) { (headerTopInset + 4.dp).toPx() }
                val overscrollOffset = remember { Animatable(0f) }
                var rawPullPx by remember { mutableFloatStateOf(0f) }
                var reboundJob by remember { mutableStateOf<Job?>(null) }
                var lastSilentRefreshAtMs by remember { mutableLongStateOf(0L) }
                var silentRefreshDetentFired by remember { mutableStateOf(false) }

                fun releaseElasticOverscroll() {
                    if (rawPullPx == 0f && overscrollOffset.value == 0f) return
                    val pulledDownPx = overscrollOffset.value
                    rawPullPx = 0f
                    silentRefreshDetentFired = false
                    if (pulledDownPx >= silentRefreshThresholdPx) {
                        val now = System.currentTimeMillis()
                        if (now - lastSilentRefreshAtMs >= 3_000L) {
                            lastSilentRefreshAtMs = now
                            scope.launch { runCatching { repository.refreshHomeFromHost() } }
                        }
                    }
                    reboundJob?.cancel()
                    reboundJob = scope.launch {
                        if (reducedMotion) {
                            overscrollOffset.snapTo(0f)
                        } else {
                            overscrollOffset.animateTo(0f, HomeElasticReboundSpring)
                        }
                    }
                }

                val elasticNestedScroll = remember(maxOverscrollPx, resistancePx, silentRefreshThresholdPx, reducedMotion) {
                    object : NestedScrollConnection {
                        override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                            if (source != NestedScrollSource.UserInput || rawPullPx == 0f || available.y == 0f) {
                                return Offset.Zero
                            }
                            // Only unwind active stretch when dragging back toward 0
                            if ((rawPullPx > 0f && available.y < 0f) || (rawPullPx < 0f && available.y > 0f)) {
                                reboundJob?.cancel()
                                val prevRaw = rawPullPx
                                val nextRaw = prevRaw + available.y
                                val crossedZero = (prevRaw > 0f && nextRaw <= 0f) || (prevRaw < 0f && nextRaw >= 0f)
                                val consumedY = if (crossedZero) -prevRaw else available.y
                                rawPullPx = if (crossedZero) 0f else nextRaw
                                val rubber = computeHomeElasticOverscrollPx(rawPullPx, maxOverscrollPx, resistancePx)
                                scope.launch { overscrollOffset.snapTo(rubber) }
                                return Offset(0f, consumedY)
                            }
                            return Offset.Zero
                        }

                        override fun onPostScroll(
                            consumed: Offset,
                            available: Offset,
                            source: NestedScrollSource
                        ): Offset {
                            if (source != NestedScrollSource.UserInput || available.y == 0f) {
                                return Offset.Zero
                            }
                            reboundJob?.cancel()
                            rawPullPx += available.y
                            val rubber = computeHomeElasticOverscrollPx(rawPullPx, maxOverscrollPx, resistancePx)
                            if (rubber >= silentRefreshThresholdPx && !silentRefreshDetentFired) {
                                silentRefreshDetentFired = true
                                rbHaptics.tick()
                            } else if (rubber < silentRefreshThresholdPx && silentRefreshDetentFired) {
                                silentRefreshDetentFired = false
                            }
                            scope.launch { overscrollOffset.snapTo(rubber) }
                            return Offset(0f, available.y)
                        }

                        override suspend fun onPreFling(available: Velocity): Velocity {
                            if (rawPullPx != 0f || overscrollOffset.value != 0f) {
                                releaseElasticOverscroll()
                                return available
                            }
                            return Velocity.Zero
                        }
                    }
                }

                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .onSizeChanged { overscrollViewportHeightPx = it.height }
                        .nestedScroll(elasticNestedScroll)
                        .pointerInput(Unit) {
                            awaitEachGesture {
                                awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Final)
                                while (true) {
                                    val event = awaitPointerEvent(PointerEventPass.Final)
                                    if (event.changes.none { it.pressed }) {
                                        releaseElasticOverscroll()
                                        break
                                    }
                                }
                            }
                        }
                ) {
                    val topAnchorFraction = if (overscrollViewportHeightPx > 0) {
                        (headerTopContentPx / overscrollViewportHeightPx.toFloat()).coerceIn(0f, 0.35f)
                    } else {
                        0f
                    }
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .graphicsLayer {
                                val dy = overscrollOffset.value
                                scaleY = computeHomeElasticStretchScale(dy, maxOverscrollPx)
                                transformOrigin = TransformOrigin(0.5f, if (dy >= 0f) topAnchorFraction else 1f)
                            }
                    ) {
                        val visibleCount = computeHomeVisibleCount(pinnedAgents.size, grouped)
                        when {
                        visibleCount == 0 && !state.isLoading && hiddenAgents.isNotEmpty() -> {
                            Column(
                                modifier = Modifier
                                    .fillMaxSize()
                                    .padding(top = headerTopInset + updateBannerTopSpace + 4.dp, bottom = bottomInset)
                            ) {
                                if (hasBanners) {
                                    renderHomeBanners()
                                }
                                Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
                                    AllHiddenEmptyState(
                                        hiddenCount = hiddenAgents.size,
                                        onShowHidden = { showHiddenBotsSheet = true },
                                        onCreateBot = { showCreateBotDialog = true }
                                    )
                                }
                            }
                        }

                        visibleCount == 0 && !state.isLoading && state.isOffline -> {
                            Column(
                                modifier = Modifier
                                    .fillMaxSize()
                                    .padding(top = headerTopInset + updateBannerTopSpace + 4.dp, bottom = bottomInset)
                            ) {
                                if (hasBanners) {
                                    renderHomeBanners()
                                }
                                Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
                                    OfflineErrorEmptyState(
                                        isReconnecting = state.isManualReconnecting,
                                        errorMessage = state.reconnectErrorMessage,
                                        onRetry = {
                                            rbHaptics.tick()
                                            repository.reconnectNow()
                                        },
                                        onOpenDiagnostics = onOpenDiagnostics
                                    )
                                }
                            }
                        }

                        visibleCount == 0 && !state.isLoading -> {
                            Column(
                                modifier = Modifier
                                    .fillMaxSize()
                                    .padding(top = headerTopInset + updateBannerTopSpace + 4.dp, bottom = bottomInset)
                            ) {
                                if (hasBanners) {
                                    renderHomeBanners()
                                }
                                Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
                                    HomeEmptyState(onCreateBot = { showCreateBotDialog = true })
                                }
                            }
                        }

                        else -> {
                            Box(modifier = Modifier.fillMaxSize()) {
                                CompositionLocalProvider(LocalOverscrollFactory provides null) {
                                LazyColumn(
                                    state = listState,
                                    modifier = Modifier.fillMaxSize(),
                                    contentPadding = PaddingValues(top = headerTopInset + updateBannerTopSpace + 4.dp, bottom = bottomInset)
                                ) {
                                    if (hasBanners) {
                                        item(key = "home_banners", contentType = "home_banners") {
                                            Column(modifier = Modifier.fillMaxWidth()) {
                                                renderHomeBanners()
                                            }
                                        }
                                    }

                                    val collapsedSections = state.sectionCollapsed
                                    if (pinnedAgents.isNotEmpty()) {
                                        item(key = "pinned_strip", contentType = "pinned_strip") {
                                            PinnedStrip(
                                                pinnedAgents = pinnedAgents,
                                                allAgents = state.agents,
                                                mainAgentId = state.mainAgentId,
                                                gatewayUrl = effectiveGatewayUrl,
                                                isOffline = state.isOffline,
                                                onPrewarmAgent = { agent -> repository.prewarmChat(agent.id) },
                                                onClickAgent = { agent ->
                                                    onOpenChat(agent.id)
                                                },
                                                onLongPressAgent = { agent, bounds ->
                                                    if (state.hapticsEnabled) {
                                                        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                                                    }
                                                    contextMenuRequest = HomeContextMenuRequest(
                                                        agent = agent,
                                                        anchorBoundsInWindow = bounds,
                                                        fromPinnedTile = true
                                                    )
                                                }
                                            )
                                        }
                                    }

                                    if (isStatusGroupedMode) {
                                        val sections = listOf(
                                            Triple(HomeGroupKey.PENDING, grouped.pending, Pair("待处理", "Needs attention")),
                                            Triple(HomeGroupKey.RUNNING, grouped.running, Pair("进行中", "In progress")),
                                            Triple(HomeGroupKey.UNREAD, grouped.unread, Pair("未读", "Unread")),
                                            Triple(HomeGroupKey.READ, grouped.read, Pair("已读", "Read"))
                                        )

                                        for ((groupKey, itemsList, labels) in sections) {
                                            if (itemsList.isEmpty()) continue
                                            val collapsed = collapsedSections[groupKey.name.lowercase()] == true

                                            item(key = "hdr_${groupKey.name}", contentType = "section_header") {
                                                SectionGroupHeader(
                                                    title = if (isZh) labels.first else labels.second,
                                                    count = itemsList.size,
                                                    collapsed = collapsed,
                                                    onToggle = { repository.toggleSectionCollapsed(groupKey, collapsed) }
                                                )
                                            }

                                            if (!collapsed) {
                                                items(
                                                    items = itemsList,
                                                    key = { "${groupKey.name}:${it.id}" },
                                                    contentType = { "agent_row" }
                                                ) { agent ->
                                                    val isPinned = agent.id in state.hostSettings.pinnedAgentIds
                                                    val draft = draftsByAgent[agent.id]
                                                    val outboxCount = state.outboxCountByAgent[agent.id] ?: 0
                                                    HomeAgentRow(
                                                        agent = agent,
                                                        groupKey = groupKey,
                                                        allAgents = state.agents,
                                                        gatewayUrl = effectiveGatewayUrl,
                                                        isPinned = isPinned,
                                                        isMain = isMainBot(agent, state.mainAgentId),
                                                        draft = draft,
                                                        outboxCount = outboxCount,
                                                        isOffline = state.isOffline,
                                                        timeZone = state.hostSettings.userTimeZone.takeIf { state.hostSettings.userTimeZoneOverride },
                                                        isSwipeOpen = openSwipeAgentId == agent.id,
                                                        onSwipeOpenChange = { open ->
                                                            openSwipeAgentId = if (open) agent.id else if (openSwipeAgentId == agent.id) null else openSwipeAgentId
                                                        },
                                                        onClick = { onOpenChat(agent.id) },
                                                        onLongPressWithBounds = { bounds ->
                                                            if (state.hapticsEnabled) {
                                                                haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                                                            }
                                                            contextMenuRequest = HomeContextMenuRequest(
                                                                agent = agent,
                                                                anchorBoundsInWindow = bounds,
                                                                fromPinnedTile = false
                                                            )
                                                        },
                                                        onToggleRead = {
                                                            scope.launch {
                                                                val makeUnread = !(groupKey == HomeGroupKey.UNREAD || agent.hasUnread || agent.unreadCount > 0)
                                                                runCatching { repository.setAgentUnread(agent.id, makeUnread) }
                                                                    .onFailure { snackbarMessage = failMsg(isZh, it) }
                                                            }
                                                        },
                                                        onTogglePin = {
                                                            scope.launch {
                                                                runCatching { repository.togglePinAgent(agent.id) }
                                                                    .onSuccess {
                                                                        snackbarMessage = if (isPinned) zhEn(isZh, "已取消置顶", "Unpinned") else zhEn(isZh, "已置顶", "Pinned")
                                                                    }
                                                                    .onFailure { snackbarMessage = failMsg(isZh, it) }
                                                            }
                                                        },
                                                        onHide = {
                                                            scope.launch {
                                                                runCatching { repository.hideAgent(agent.id) }
                                                                    .onSuccess { snackbarMessage = zhEn(isZh, "已隐藏 ${agent.name}", "${agent.name} hidden") }
                                                                    .onFailure { snackbarMessage = failMsg(isZh, it) }
                                                            }
                                                        },
                                                        onDelete = { deleteConfirmAgent = agent },
                                                        onPrewarm = { repository.prewarmChat(agent.id) },
                                                        modifier = if (itemAnimationsEnabled && !reducedMotion) {
                                                            Modifier.animateItem(fadeInSpec = null, fadeOutSpec = null)
                                                        } else Modifier
                                                    )
                                                }
                                            }
                                        }
                                    } else if (hasExplicitBotGroups) {
                                        val allCustomSections = state.hostSettings.sidebarSections
                                        for (group in botSections) {
                                            val secKey = "bot_${group.id}"
                                            val collapsed = (collapsedSections[secKey] ?: collapsedSections[group.id]) == true
                                            val customSec = group.section
                                            val customIdx = if (customSec != null) {
                                                allCustomSections.indexOfFirst { it.id == customSec.id }
                                            } else -1
                                            val canMoveUp = customSec != null && customIdx > 0
                                            val canMoveDown = customSec != null && customIdx >= 0 && customIdx < allCustomSections.lastIndex

                                            item(key = "bot_hdr_${group.id}", contentType = "section_header") {
                                                SectionGroupHeader(
                                                    title = group.name,
                                                    count = group.agents.size,
                                                    collapsed = collapsed,
                                                    alwaysShowCount = false,
                                                    onToggle = {
                                                        repository.toggleCustomSectionCollapsed("bot_${group.id}", collapsed)
                                                    },
                                                    onRenameSection = customSec?.let { sec -> { renamingSection = sec } },
                                                    onEditSectionBots = customSec?.let { sec -> { editingSection = sec } },
                                                    onMoveUp = if (canMoveUp) {
                                                        {
                                                            val reordered = reorderSections(allCustomSections, customSec!!.id, -1)
                                                            scope.launch {
                                                                runCatching { repository.saveSidebarSections(reordered) }
                                                                    .onSuccess { rbHaptics.tick() }
                                                                    .onFailure { snackbarMessage = failMsg(isZh, it) }
                                                            }
                                                        }
                                                    } else null,
                                                    onMoveDown = if (canMoveDown) {
                                                        {
                                                            val reordered = reorderSections(allCustomSections, customSec!!.id, +1)
                                                            scope.launch {
                                                                runCatching { repository.saveSidebarSections(reordered) }
                                                                    .onSuccess { rbHaptics.tick() }
                                                                    .onFailure { snackbarMessage = failMsg(isZh, it) }
                                                            }
                                                        }
                                                    } else null,
                                                    onDeleteSection = customSec?.let { sec -> { deletingSection = sec } }
                                                )
                                            }

                                            if (!collapsed) {
                                                if (group.agents.isEmpty() && customSec != null) {
                                                    item(key = "bot_empty_${group.id}", contentType = "section_empty") {
                                                        Row(
                                                            modifier = Modifier
                                                                .fillMaxWidth()
                                                                .clickable { editingSection = customSec }
                                                                .padding(horizontal = 20.dp, vertical = 10.dp),
                                                            verticalAlignment = Alignment.CenterVertically
                                                        ) {
                                                            Text(
                                                                text = tr("此分组暂无 Bot · 点按添加", "No Bots in this group · Tap to add"),
                                                                color = colors.textMuted,
                                                                fontSize = 13.sp
                                                            )
                                                        }
                                                    }
                                                } else {
                                                    items(
                                                        items = group.agents,
                                                        key = { "bot:${group.id}:${it.id}" },
                                                        contentType = { "agent_row" }
                                                    ) { agent ->
                                                        val groupKey = TranscriptNormalizer.classifyGroup(agent)
                                                        val isPinned = agent.id in state.hostSettings.pinnedAgentIds
                                                        val draft = draftsByAgent[agent.id]
                                                        val outboxCount = state.outboxCountByAgent[agent.id] ?: 0
                                                        HomeAgentRow(
                                                            agent = agent,
                                                            groupKey = groupKey,
                                                            allAgents = state.agents,
                                                            gatewayUrl = effectiveGatewayUrl,
                                                            isPinned = isPinned,
                                                            isMain = isMainBot(agent, state.mainAgentId),
                                                            draft = draft,
                                                            outboxCount = outboxCount,
                                                            isOffline = state.isOffline,
                                                            timeZone = state.hostSettings.userTimeZone.takeIf { state.hostSettings.userTimeZoneOverride },
                                                            isSwipeOpen = openSwipeAgentId == agent.id,
                                                            onSwipeOpenChange = { open ->
                                                                openSwipeAgentId = if (open) agent.id else if (openSwipeAgentId == agent.id) null else openSwipeAgentId
                                                            },
                                                            onClick = { onOpenChat(agent.id) },
                                                            onLongPressWithBounds = { bounds ->
                                                                if (state.hapticsEnabled) {
                                                                    haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                                                                }
                                                                contextMenuRequest = HomeContextMenuRequest(
                                                                    agent = agent,
                                                                    anchorBoundsInWindow = bounds,
                                                                    fromPinnedTile = false
                                                                )
                                                            },
                                                            onToggleRead = {
                                                                scope.launch {
                                                                    val makeUnread = !(groupKey == HomeGroupKey.UNREAD || agent.hasUnread || agent.unreadCount > 0)
                                                                    runCatching { repository.setAgentUnread(agent.id, makeUnread) }
                                                                        .onFailure { snackbarMessage = failMsg(isZh, it) }
                                                                }
                                                            },
                                                            onTogglePin = {
                                                                scope.launch {
                                                                    runCatching { repository.togglePinAgent(agent.id) }
                                                                        .onSuccess {
                                                                            snackbarMessage = if (isPinned) zhEn(isZh, "已取消置顶", "Unpinned") else zhEn(isZh, "已置顶", "Pinned")
                                                                        }
                                                                        .onFailure { snackbarMessage = failMsg(isZh, it) }
                                                                }
                                                            },
                                                            onHide = {
                                                                scope.launch {
                                                                    runCatching { repository.hideAgent(agent.id) }
                                                                        .onSuccess { snackbarMessage = zhEn(isZh, "已隐藏 ${agent.name}", "${agent.name} hidden") }
                                                                        .onFailure { snackbarMessage = failMsg(isZh, it) }
                                                                }
                                                            },
                                                            onDelete = { deleteConfirmAgent = agent },
                                                            onPrewarm = { repository.prewarmChat(agent.id) },
                                                            modifier = if (itemAnimationsEnabled && !reducedMotion) {
                                                                Modifier.animateItem(fadeInSpec = null, fadeOutSpec = null)
                                                            } else Modifier
                                                        )
                                                    }
                                                }
                                            }
                                        }
                                    } else {
                                        items(
                                            items = flatAgents,
                                            key = { "flat:${it.id}" },
                                            contentType = { "agent_row" }
                                        ) { agent ->
                                            val groupKey = TranscriptNormalizer.classifyGroup(agent)
                                            val isPinned = agent.id in state.hostSettings.pinnedAgentIds
                                            val draft = draftsByAgent[agent.id]
                                            val outboxCount = state.outboxCountByAgent[agent.id] ?: 0
                                            HomeAgentRow(
                                                agent = agent,
                                                groupKey = groupKey,
                                                allAgents = state.agents,
                                                gatewayUrl = effectiveGatewayUrl,
                                                isPinned = isPinned,
                                                isMain = isMainBot(agent, state.mainAgentId),
                                                draft = draft,
                                                outboxCount = outboxCount,
                                                isOffline = state.isOffline,
                                                timeZone = state.hostSettings.userTimeZone.takeIf { state.hostSettings.userTimeZoneOverride },
                                                isSwipeOpen = openSwipeAgentId == agent.id,
                                                onSwipeOpenChange = { open ->
                                                    openSwipeAgentId = if (open) agent.id else if (openSwipeAgentId == agent.id) null else openSwipeAgentId
                                                },
                                                onClick = { onOpenChat(agent.id) },
                                                onLongPressWithBounds = { bounds ->
                                                    if (state.hapticsEnabled) {
                                                        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                                                    }
                                                    contextMenuRequest = HomeContextMenuRequest(
                                                        agent = agent,
                                                        anchorBoundsInWindow = bounds,
                                                        fromPinnedTile = false
                                                    )
                                                },
                                                onToggleRead = {
                                                    scope.launch {
                                                        val makeUnread = !(groupKey == HomeGroupKey.UNREAD || agent.hasUnread || agent.unreadCount > 0)
                                                        runCatching { repository.setAgentUnread(agent.id, makeUnread) }
                                                            .onFailure { snackbarMessage = failMsg(isZh, it) }
                                                    }
                                                },
                                                onTogglePin = {
                                                    scope.launch {
                                                        runCatching { repository.togglePinAgent(agent.id) }
                                                            .onSuccess {
                                                                snackbarMessage = if (isPinned) zhEn(isZh, "已取消置顶", "Unpinned") else zhEn(isZh, "已置顶", "Pinned")
                                                            }
                                                            .onFailure { snackbarMessage = failMsg(isZh, it) }
                                                    }
                                                },
                                                onHide = {
                                                    scope.launch {
                                                        runCatching { repository.hideAgent(agent.id) }
                                                            .onSuccess { snackbarMessage = zhEn(isZh, "已隐藏 ${agent.name}", "${agent.name} hidden") }
                                                            .onFailure { snackbarMessage = failMsg(isZh, it) }
                                                    }
                                                },
                                                onDelete = { deleteConfirmAgent = agent },
                                                onPrewarm = { repository.prewarmChat(agent.id) },
                                                modifier = if (itemAnimationsEnabled && !reducedMotion) {
                                                    Modifier.animateItem(fadeInSpec = null, fadeOutSpec = null)
                                                } else Modifier
                                            )
                                        }
                                    }

                                    if (hiddenAgents.isNotEmpty() && !isFiltered) {
                                        item(key = "hidden_chats_row", contentType = "hidden_chats_row") {
                                            HiddenChatsSectionRow(
                                                count = hiddenAgents.size,
                                                onClick = { showHiddenBotsSheet = true }
                                            )
                                        }
                                    }
                                }
                                }

                                // Floating offscreen unread/attention jump pills
                                UnreadJumpOverlay(
                                    aboveTarget = jumpTargets.first,
                                    belowTarget = jumpTargets.second,
                                    topPadding = headerTopInset + updateBannerTopSpace + 6.dp,
                                    bottomPadding = bottomInset + 6.dp,
                                    onJump = { idx ->
                                        rbHaptics.tick()
                                        scope.launch {
                                            listState.animateScrollToItem(idx.coerceAtLeast(0))
                                        }
                                    }
                                )
                            }
                        }
                    }
                    }
                }

                // Subtle top PaperFade gradient (transparent floating header — trimmed so cards stay crisp)
                Box(
                    modifier = Modifier
                        .align(Alignment.TopCenter)
                        .fillMaxWidth()
                        .height(headerTopInset + 10.dp)
                        .background(
                            Brush.verticalGradient(
                                colors = listOf(
                                    colors.bgPaper.copy(alpha = 0.94f),
                                    colors.bgPaper.copy(alpha = 0.58f),
                                    Color.Transparent
                                )
                            )
                        )
                )

                // Transparent Floating Top Bar (Avatar left; Failures/Bell/Plus right)
                Box(
                    modifier = Modifier
                        .align(Alignment.TopCenter)
                        .fillMaxWidth()
                        .padding(top = statusTop)
                ) {
                    HomeTopBar(
                        state = state,
                        hasAppUpdate = hasAppUpdate,
                        failedSendsCount = totalFailedSends,
                        voiceCallController = voiceCallController,
                        onOpenActiveCall = {
                            val callAgentId = voiceCallController?.activeAgent?.id
                            if (!callAgentId.isNullOrBlank()) {
                                onOpenChat(callAgentId)
                            }
                            voiceCallController?.expandSheet()
                        },
                        onAvatarClick = {
                            rbHaptics.tick()
                            onOpenSettings()
                        },
                        onAvatarLongClick = {
                            rbHaptics.tick()
                            showAccountSwitcherSheet = true
                        },
                        onFailuresClick = {
                            rbHaptics.tick()
                            showFailuresSheet = true
                        },
                        onBellClick = {
                            rbHaptics.tick()
                            val nextMode = repository.toggleListArrangement()
                            val msg = if (nextMode == "lastMessage") {
                                zhEn(
                                    isZh,
                                    "会话列表：待处理 → 进行中 → 未读 → 已读（长按铃铛打开通知中心）",
                                    "Chats: needs attention → in progress → unread → read (long-press for notifications)"
                                )
                            } else {
                                zhEn(
                                    isZh,
                                    "会话列表：默认 BOT 分组（长按铃铛打开通知中心）",
                                    "Chats: default Bot grouping (long-press for notifications)"
                                )
                            }
                            activeToast?.cancel()
                            activeToast = Toast.makeText(context, msg, Toast.LENGTH_SHORT).also { it.show() }
                        },
                        onBellLongClick = {
                            rbHaptics.tick()
                            showNotificationsSheet = true
                        },
                        onPlusBoundsChanged = { plusButtonBounds = it },
                        onPlusClick = {
                            rbHaptics.lightClick()
                            contextMenuRequest = null
                            plusMenuAnchorBounds = plusButtonBounds
                        }
                    )
                }

                // Subtle bottom ScrollEdgeFade gradient behind floating bar
                Box(
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .fillMaxWidth()
                        .height(bottomInset + 4.dp)
                        .background(
                            Brush.verticalGradient(
                                colors = listOf(
                                    Color.Transparent,
                                    colors.bgPaper.copy(alpha = 0.72f),
                                    colors.bgPaper.copy(alpha = 0.96f),
                                    colors.bgPaper
                                )
                            )
                        )
                )

                // Opaque floating Update Ready/Available card cleanly below TopBar (never washed out by PaperFade)
                AnimatedVisibility(
                    visible = showUpdateBanner,
                    enter = fadeIn(tween(200)) + slideInVertically(tween(220)) { -it / 2 },
                    exit = fadeOut(tween(150)) + slideOutVertically(tween(180)) { -it / 2 },
                    modifier = Modifier
                        .align(Alignment.TopCenter)
                        .fillMaxWidth()
                        .padding(top = headerTopInset + 4.dp, start = 16.dp, end = 16.dp)
                        .zIndex(25f)
                ) {
                    HomeUpdateCard(
                        updateState = updateState,
                        updateInfo = updateInfo,
                        updateProgress = updateProgress,
                        onOpenUpdate = { openUpdatesPage(false) },
                        onActionClick = { openUpdatesPage(updateState == AppUpdater.STATE_READY) },
                        onDismiss = {
                            repository.dismissUpdateBanner(updateInfo?.availableVersionCode ?: 0L)
                        }
                    )
                }

                // Opaque floating Offline/Disconnected card cleanly above the bottom search bar
                AnimatedVisibility(
                    visible = showOfflineFloatingBar,
                    enter = fadeIn(tween(200)) + slideInVertically(tween(220)) { it / 2 },
                    exit = fadeOut(tween(150)) + slideOutVertically(tween(180)) { it / 2 },
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .fillMaxWidth()
                        .padding(
                            start = 16.dp,
                            end = 16.dp,
                            bottom = maxOf(innerPadding.calculateBottomPadding(), navBottom) + 74.dp
                        )
                        .zIndex(24f)
                ) {
                    HomeOfflineCard(
                        isReconnecting = state.isManualReconnecting,
                        errorMessage = state.reconnectErrorMessage,
                        onRetryConnect = {
                            rbHaptics.tick()
                            repository.reconnectNow()
                        },
                        onOpenDiagnostics = {
                            rbHaptics.tick()
                            onOpenDiagnostics()
                        },
                        onSwitchAccount = { showAccountSwitcherSheet = true }
                    )
                }

                // Bottom floating bar (Connectors 4-squares+ button + Search pill)
                val isAdminRole = Storage.getAccountRole(context).equals("admin", ignoreCase = true)
                HomeFloatingBottomBar(
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .padding(
                            start = 18.dp,
                            end = 18.dp,
                            bottom = maxOf(innerPadding.calculateBottomPadding(), navBottom) + 14.dp
                        )
                        .zIndex(25f),
                    showConnectors = isAdminRole,
                    showWorkbench = workbenchTabs.isNotEmpty(),
                    onConnectorsClick = onOpenConnectors,
                    onWorkbenchClick = {
                        rbHaptics.tick()
                        onOpenWorkbench(null)
                    },
                    onSearchClick = {
                        rbHaptics.tick()
                        isSearchActive = true
                    }
                )
            }
        }

        // Layer 2: 1:1 Android 1.31.0 Full-Screen In-Place Search Crossfade Overlay
        AnimatedVisibility(
            visible = isSearchActive,
            enter = fadeIn(tween(180)),
            exit = fadeOut(tween(150))
        ) {
            HomeSearchOverlay(
                repository = repository,
                gatewayUrl = gatewayUrl,
                query = searchQuery,
                onQueryChange = { searchQuery = it },
                filter = searchFilter,
                onFilterChange = { searchFilterId = it.id },
                listState = searchListState,
                cacheSnapshot = searchCacheSnapshot,
                onClose = {
                    isSearchActive = false
                    searchQuery = ""
                    searchFilterId = HomeSearchFilter.ALL.id
                    searchCacheSnapshot.clear()
                },
                onOpenAgent = { agentId ->
                    onOpenChat(agentId)
                },
                onOpenMessageHit = { agentId, entryId ->
                    onOpenChatEntry(agentId, entryId)
                },
                onOpenRoutine = { agentId ->
                    onOpenBotDetail(agentId)
                },
                onOpenSetting = { target ->
                    onOpenSettingsTarget(target)
                },
                onLongPressAgent = { agent, bounds ->
                    if (state.hapticsEnabled) {
                        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                    }
                    plusMenuAnchorBounds = null
                    contextMenuRequest = HomeContextMenuRequest(
                        agent = agent,
                        anchorBoundsInWindow = bounds,
                        fromPinnedTile = false
                    )
                }
            )
        }

        // Layer 3: iOS Peek & Pop style long-press preview card & context menu + Top-Bar '+' Popover
        AndroidSandMenuOverlay(
            request = contextMenuRequest,
            isPinnedFor = { target -> target.id in state.hostSettings.pinnedAgentIds },
            isUnreadFor = { target ->
                TranscriptNormalizer.classifyGroup(target) == HomeGroupKey.UNREAD || target.hasUnread || target.unreadCount > 0
            },
            sections = state.hostSettings.sidebarSections,
            mainAgentId = state.mainAgentId,
            allAgents = state.agents,
            gatewayUrl = effectiveGatewayUrl,
            initialPreviewBubbles = { id -> repository.getPeekPreviewBubblesFromMemory(id, 4) },
            loadPreviewBubbles = { id -> repository.loadPeekPreviewBubbles(id, 4) },
            onOpenChat = { target ->
                contextMenuRequest = null
                repository.primeChatFromMemoryCache(target.id)
                onOpenChat(target.id)
            },
            onDismiss = { contextMenuRequest = null },
            onToggleUnread = { target ->
                val wasUnread = TranscriptNormalizer.classifyGroup(target) == HomeGroupKey.UNREAD || target.hasUnread || target.unreadCount > 0
                contextMenuRequest = null
                scope.launch {
                    runCatching { repository.setAgentUnread(target.id, !wasUnread) }
                        .onFailure { snackbarMessage = failMsg(isZh, it) }
                }
            },
            onTogglePin = { target ->
                val wasPinned = target.id in state.hostSettings.pinnedAgentIds
                contextMenuRequest = null
                scope.launch {
                    runCatching { repository.togglePinAgent(target.id) }
                        .onSuccess {
                            snackbarMessage = if (wasPinned) zhEn(isZh, "已取消置顶", "Unpinned") else zhEn(isZh, "已置顶", "Pinned")
                        }
                        .onFailure { snackbarMessage = failMsg(isZh, it) }
                }
            },
            onToggleMainBot = { target ->
                val wasMain = isMainBot(target, state.mainAgentId)
                contextMenuRequest = null
                scope.launch {
                    runCatching { repository.setMainAgent(if (wasMain) null else target.id) }
                        .onSuccess {
                            rbHaptics.confirm()
                            val msg = if (wasMain) {
                                zhEn(isZh, "已取消主 Bot 标记", "Cleared Main Bot")
                            } else {
                                zhEn(isZh, "已将 ${target.name} 设为主 Bot", "Set ${target.name} as Main Bot")
                            }
                            activeToast?.cancel()
                            activeToast = Toast.makeText(context, msg, Toast.LENGTH_SHORT).also { it.show() }
                        }
                        .onFailure { snackbarMessage = failMsg(isZh, it) }
                }
            },
            onMoveToSection = { target, targetSecId, targetSecName ->
                contextMenuRequest = null
                scope.launch {
                    runCatching { repository.moveAgentToSection(target.id, targetSecId) }
                        .onSuccess {
                            rbHaptics.confirm()
                            val msg = if (targetSecName != null) {
                                zhEn(isZh, "已将 ${target.name} 移入「$targetSecName」", "Moved ${target.name} to \"$targetSecName\"")
                            } else {
                                zhEn(isZh, "已将 ${target.name} 移回其他 Bot", "Moved ${target.name} out of group")
                            }
                            activeToast?.cancel()
                            activeToast = Toast.makeText(context, msg, Toast.LENGTH_SHORT).also { it.show() }
                        }
                        .onFailure { snackbarMessage = failMsg(isZh, it) }
                }
            },
            onCreateNewSection = { target ->
                contextMenuRequest = null
                createSectionPreselectedAgentId = target.id
                showCreateSectionSheet = true
            },
            onRename = { target ->
                contextMenuRequest = null
                renamingAgent = target
            },
            onHide = { target ->
                contextMenuRequest = null
                scope.launch {
                    runCatching { repository.hideAgent(target.id) }
                        .onSuccess { snackbarMessage = zhEn(isZh, "已隐藏 ${target.name}", "${target.name} hidden") }
                        .onFailure { snackbarMessage = failMsg(isZh, it) }
                }
            },
            onCopyId = { target ->
                contextMenuRequest = null
                val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                cm?.setPrimaryClip(ClipData.newPlainText("Bot ID", target.id))
                rbHaptics.tick()
                activeToast?.cancel()
                activeToast = Toast.makeText(
                    context,
                    zhEn(isZh, "已复制 Bot ID：${target.id}", "Copied Bot ID: ${target.id}"),
                    Toast.LENGTH_SHORT
                ).also { it.show() }
            },
            onDelete = { target ->
                contextMenuRequest = null
                deleteConfirmAgent = target
            }
        )

        val plusMenuItems = remember(isZh) {
            listOf(
                SandMenuActionItem(
                    label = zhEn(isZh, "新建 Bot", "New Bot"),
                    icon = Icons.Rounded.SmartToy,
                    onClick = {
                        plusMenuAnchorBounds = null
                        showCreateBotDialog = true
                    }
                ),
                SandMenuActionItem(
                    label = zhEn(isZh, "导入 Bot 模板", "Import Template"),
                    icon = Icons.Rounded.IosShare,
                    onClick = {
                        plusMenuAnchorBounds = null
                        showImportTemplateSheet = true
                    }
                ),
                SandMenuActionItem(
                    label = zhEn(isZh, "新建群组", "New Group"),
                    icon = Icons.Rounded.Groups,
                    onClick = {
                        plusMenuAnchorBounds = null
                        showCreateGroupSheet = true
                    }
                ),
                SandMenuActionItem(
                    label = zhEn(isZh, "新建分组", "New Section"),
                    icon = Icons.Rounded.ViewAgenda,
                    onClick = {
                        plusMenuAnchorBounds = null
                        createSectionPreselectedAgentId = null
                        showCreateSectionSheet = true
                    }
                )
            )
        }
        AndroidSandMenuOverlay(
            anchorBoundsInWindow = plusMenuAnchorBounds,
            items = plusMenuItems,
            fitsContent = true,
            onDismiss = { plusMenuAnchorBounds = null }
        )
    }

    if (showCreateSectionSheet || editingSection != null) {
        val targetSec = editingSection
        CreateSectionSheet(
            agents = state.agents.filter { !it.isHiddenFromSidebar },
            gatewayUrl = gatewayUrl,
            existingSection = targetSec,
            preselectedAgentIds = targetSec?.agentIds ?: listOfNotNull(createSectionPreselectedAgentId),
            onDismiss = {
                showCreateSectionSheet = false
                editingSection = null
                createSectionPreselectedAgentId = null
            },
            onSave = { sectionName, pickedIds ->
                val secToEdit = targetSec
                showCreateSectionSheet = false
                editingSection = null
                createSectionPreselectedAgentId = null
                scope.launch {
                    runCatching {
                        if (secToEdit == null) {
                            repository.createSidebarSection(sectionName, pickedIds)
                        } else {
                            val updated = state.hostSettings.sidebarSections.map { sec ->
                                if (sec.id == secToEdit.id) {
                                    sec.copy(name = sectionName.trim(), title = sectionName.trim(), agentIds = pickedIds.distinct())
                                } else {
                                    sec.copy(agentIds = sec.agentIds.filterNot { it in pickedIds })
                                }
                            }
                            repository.saveSidebarSections(updated)
                        }
                    }.onSuccess {
                        rbHaptics.confirm()
                        val toastMsg = if (secToEdit == null) {
                            zhEn(isZh, "已创建分组「$sectionName」", "Created section \"$sectionName\"")
                        } else {
                            zhEn(isZh, "已更新分组「$sectionName」", "Updated section \"$sectionName\"")
                        }
                        activeToast?.cancel()
                        activeToast = Toast.makeText(context, toastMsg, Toast.LENGTH_SHORT).also { it.show() }
                    }.onFailure {
                        rbHaptics.reject()
                        snackbarMessage = failMsg(isZh, it)
                    }
                }
            }
        )
    }

    renamingSection?.let { sec ->
        var nextName by remember(sec.id) { mutableStateOf(sec.displayTitle) }
        AlertDialog(
            onDismissRequest = { renamingSection = null },
            containerColor = colors.bgCard,
            title = { Text(tr("重命名分组", "Rename Section"), color = colors.textPrimary) },
            text = {
                OutlinedTextField(
                    value = nextName,
                    onValueChange = { nextName = it.take(32) },
                    label = { Text(tr("分组名称", "Section name")) },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
            },
            confirmButton = {
                TextButton(
                    enabled = nextName.isNotBlank(),
                    onClick = {
                        val trimmed = SidebarSection.normalizeTitle(nextName)
                        renamingSection = null
                        if (trimmed.isNotEmpty()) {
                            scope.launch {
                                runCatching { repository.renameSidebarSection(sec.id, trimmed) }
                                    .onSuccess {
                                        rbHaptics.confirm()
                                        activeToast?.cancel()
                                        activeToast = Toast.makeText(
                                            context,
                                            zhEn(isZh, "已重命名为「$trimmed」", "Renamed to \"$trimmed\""),
                                            Toast.LENGTH_SHORT
                                        ).also { it.show() }
                                    }
                                    .onFailure { snackbarMessage = failMsg(isZh, it) }
                            }
                        }
                    }
                ) {
                    Text(tr("保存", "Save"))
                }
            },
            dismissButton = {
                TextButton(onClick = { renamingSection = null }) {
                    Text(tr("取消", "Cancel"), color = colors.textPrimary)
                }
            }
        )
    }

    deletingSection?.let { sec ->
        AlertDialog(
            onDismissRequest = { deletingSection = null },
            containerColor = colors.bgCard,
            title = { Text(tr("删除分组？", "Delete section?"), color = colors.textPrimary) },
            text = {
                Text(
                    tr("将删除分组「${sec.displayTitle}」，其中的 Bot 会回到「其他 Bot」，不会被删除。", "Section \"${sec.displayTitle}\" will be removed. Its Bots stay in \"All Bots\"."),
                    color = colors.textSecondary
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    deletingSection = null
                    scope.launch {
                        runCatching { repository.deleteSidebarSection(sec.id) }
                            .onSuccess {
                                rbHaptics.confirm()
                                activeToast?.cancel()
                                activeToast = Toast.makeText(
                                    context,
                                    zhEn(isZh, "已删除分组「${sec.displayTitle}」", "Deleted section \"${sec.displayTitle}\""),
                                    Toast.LENGTH_SHORT
                                ).also { it.show() }
                            }
                            .onFailure { snackbarMessage = failMsg(isZh, it) }
                    }
                }) {
                    Text(tr("删除", "Delete"), color = colors.danger)
                }
            },
            dismissButton = {
                TextButton(onClick = { deletingSection = null }) {
                    Text(tr("取消", "Cancel"), color = colors.textPrimary)
                }
            }
        )
    }

    renamingAgent?.let { target ->
        var nextName by remember(target.id) { mutableStateOf(target.name) }
        var saving by remember { mutableStateOf(false) }
        AlertDialog(
            onDismissRequest = { if (!saving) renamingAgent = null },
            containerColor = colors.bgCard,
            title = { Text(tr("重命名", "Rename"), color = colors.textPrimary) },
            text = {
                OutlinedTextField(
                    value = nextName,
                    onValueChange = { nextName = it.take(48) },
                    label = { Text(tr("名称", "Name")) },
                    singleLine = true,
                    enabled = !saving,
                    modifier = Modifier.fillMaxWidth()
                )
            },
            confirmButton = {
                TextButton(
                    enabled = nextName.trim().isNotEmpty() && !saving,
                    onClick = {
                        val trimmed = nextName.trim()
                        saving = true
                        scope.launch {
                            runCatching {
                                repository.api.updateAgent(id = target.id, name = trimmed)
                                repository.refreshHomeFromHost()
                            }.onSuccess {
                                saving = false
                                renamingAgent = null
                                rbHaptics.confirm()
                                activeToast?.cancel()
                                activeToast = Toast.makeText(
                                    context,
                                    zhEn(isZh, "已重命名为「$trimmed」", "Renamed to \"$trimmed\""),
                                    Toast.LENGTH_SHORT
                                ).also { it.show() }
                            }.onFailure { err ->
                                saving = false
                                snackbarMessage = failMsg(isZh, err)
                            }
                        }
                    }
                ) {
                    Text(tr("保存", "Save"))
                }
            },
            dismissButton = {
                TextButton(enabled = !saving, onClick = { renamingAgent = null }) {
                    Text(tr("取消", "Cancel"), color = colors.textPrimary)
                }
            }
        )
    }

    moveToGroupAgent?.let { target ->
        MoveToGroupSheet(
            agent = target,
            sections = state.hostSettings.sidebarSections,
            onDismiss = { moveToGroupAgent = null },
            onSelectSection = { targetSecId, targetSecName ->
                moveToGroupAgent = null
                scope.launch {
                    runCatching { repository.moveAgentToSection(target.id, targetSecId) }
                        .onSuccess {
                            rbHaptics.confirm()
                            val msg = if (targetSecName != null) {
                                zhEn(isZh, "已将 ${target.name} 移入「$targetSecName」", "Moved ${target.name} to \"$targetSecName\"")
                            } else {
                                zhEn(isZh, "已将 ${target.name} 移回其他 Bot", "Moved ${target.name} out of group")
                            }
                            activeToast?.cancel()
                            activeToast = Toast.makeText(context, msg, Toast.LENGTH_SHORT).also { it.show() }
                        }
                        .onFailure { snackbarMessage = failMsg(isZh, it) }
                }
            },
            onCreateNewSection = {
                moveToGroupAgent = null
                createSectionPreselectedAgentId = target.id
                showCreateSectionSheet = true
            }
        )
    }

    if (showCreateBotDialog) {
        CreateBotSheet(
            repository = repository,
            onDismiss = { showCreateBotDialog = false },
            onCreated = { id ->
                showCreateBotDialog = false
                onOpenChat(id)
            }
        )
    }

    if (showCreateGroupSheet) {
        CreateGroupSheet(
            repository = repository,
            agents = state.agents,
            gatewayUrl = gatewayUrl,
            onDismiss = { showCreateGroupSheet = false },
            onCreated = { id ->
                showCreateGroupSheet = false
                onOpenChat(id)
            }
        )
    }



    deleteConfirmAgent?.let { target ->
        AlertDialog(
            onDismissRequest = { deleteConfirmAgent = null },
            containerColor = colors.bgCard,
            title = { Text(tr("删除 Bot？", "Delete Bot?"), color = colors.textPrimary) },
            text = {
                Text(
                    tr("将删除 ${target.name} 及其本地缓存。", "This will delete ${target.name} and its conversation history."),
                    color = colors.textSecondary
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    val toDelete = target
                    deleteConfirmAgent = null
                    scope.launch {
                        runCatching { repository.deleteAgent(toDelete.id) }
                            .onSuccess { snackbarMessage = zhEn(isZh, "已删除 ${toDelete.name}", "${toDelete.name} deleted") }
                            .onFailure { snackbarMessage = failMsg(isZh, it) }
                    }
                }) {
                    Text(tr("删除", "Delete"), color = colors.danger)
                }
            },
            dismissButton = {
                TextButton(onClick = { deleteConfirmAgent = null }) {
                    Text(tr("取消", "Cancel"), color = colors.textPrimary)
                }
            }
        )
    }

    if (showHiddenBotsSheet) {
        HiddenBotsSheet(
            hiddenAgents = hiddenAgents,
            allAgents = state.agents,
            gatewayUrl = gatewayUrl,
            onDismiss = { showHiddenBotsSheet = false },
            onShowHelp = { showHiddenHelpSheet = true },
            onOpenChat = { agentId ->
                showHiddenBotsSheet = false
                onOpenChat(agentId)
            },
            onUnhide = { agent ->
                val wasLastHidden = hiddenAgents.size <= 1
                scope.launch {
                    runCatching {
                        repository.unhideAgent(agent.id)
                    }.onSuccess {
                        rbHaptics.confirm()
                        if (wasLastHidden) showHiddenBotsSheet = false
                        activeToast?.cancel()
                        activeToast = Toast.makeText(
                            context,
                            zhEn(isZh, "已恢复显示 ${agent.name}", "Unhid ${agent.name}"),
                            Toast.LENGTH_SHORT
                        ).also { it.show() }
                    }.onFailure {
                        rbHaptics.reject()
                        activeToast?.cancel()
                        activeToast = Toast.makeText(
                            context,
                            failMsg(isZh, it),
                            Toast.LENGTH_LONG
                        ).also { t -> t.show() }
                    }
                }
            }
        )
    }

    if (showHiddenHelpSheet) {
        HiddenChatsHelpSheet(
            hiddenCount = hiddenAgents.size,
            onDismiss = { showHiddenHelpSheet = false }
        )
    }

    if (showImportTemplateSheet) {
        dev.rokbot.app.ui.detail.BotShareSheet(
            agent = null,
            repository = repository,
            gatewayUrl = effectiveGatewayUrl,
            initialTab = 1,
            onDismiss = { showImportTemplateSheet = false },
            onImported = { created ->
                showImportTemplateSheet = false
                if (created.id.isNotBlank()) onOpenChat(created.id)
            }
        )
    }

    if (showFailuresSheet) {
        FailuresCenterSheet(
            repository = repository,
            agents = state.agents,
            gatewayUrl = effectiveGatewayUrl,
            onDismiss = { showFailuresSheet = false },
            onOpenAgent = { agentId ->
                showFailuresSheet = false
                onOpenChat(agentId)
            }
        )
    }

    if (showNotificationsSheet) {
        NotificationHistorySheet(
            repository = repository,
            gatewayUrl = gatewayUrl,
            onDismiss = { showNotificationsSheet = false },
            onOpenAgent = { agentId ->
                showNotificationsSheet = false
                onOpenChat(agentId)
            },
            onOpenNotificationSettings = {
                showNotificationsSheet = false
                onOpenNotificationSettings()
            }
        )
    }

    if (showAccountSwitcherSheet) {
        AccountSwitcherSheet(
            repository = repository,
            state = state,
            onDismiss = { showAccountSwitcherSheet = false },
            onAddNewAccount = {
                showAccountSwitcherSheet = false
                showAddAccountLogin = true
            },
            onSwitched = {
                showAccountSwitcherSheet = false
            },
            onSignedOut = {
                showAccountSwitcherSheet = false
            },
            onOpenSettings = onOpenSettings
        )
    }

    if (showAddAccountLogin) {
        BackHandler(enabled = !isBackSwipePreview) { showAddAccountLogin = false }
        Surface(
            modifier = Modifier.fillMaxSize(),
            color = colors.bgPaper
        ) {
            PairingScreen(
                repository = repository,
                isModal = true,
                forceLoginForm = true,
                onPairedSuccess = {
                    showAddAccountLogin = false
                    repository.onPairingStateChanged()
                },
                onBack = { showAddAccountLogin = false },
                onOpenAbout = { NativeActivityLauncher.launchAbout(context) }
            )
        }
    }

    if (showModelSettingsOverlay) {
        BackHandler(enabled = !isBackSwipePreview) { showModelSettingsOverlay = false }
        Surface(
            modifier = Modifier.fillMaxSize(),
            color = colors.bgPaper
        ) {
            ModelSettingsSubpage(
                repository = repository,
                onBack = { showModelSettingsOverlay = false }
            )
        }
    }
}
