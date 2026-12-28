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

@Composable
internal fun HomeEmptyState(onCreateBot: () -> Unit) {
    val colors = RokBotPalette
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(32.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Surface(
            shape = CircleShape,
            color = colors.bgSurface2,
            modifier = Modifier.size(72.dp)
        ) {
            Box(contentAlignment = Alignment.Center) {
                Icon(
                    imageVector = Icons.Rounded.SmartToy,
                    contentDescription = null,
                    tint = colors.textSecondary,
                    modifier = Modifier.size(34.dp)
                )
            }
        }
        Spacer(Modifier.height(16.dp))
        Text(
            text = tr("还没有 Bot", "No Bots yet"),
            color = colors.textPrimary,
            fontSize = 18.sp,
            fontWeight = FontWeight.SemiBold
        )
        Spacer(Modifier.height(18.dp))
        Button(
            onClick = onCreateBot,
            shape = RoundedCornerShape(RokBotRadius.pill),
            colors = ButtonDefaults.buttonColors(
                containerColor = colors.accent,
                contentColor = colors.accentText
            ),
            contentPadding = PaddingValues(horizontal = 24.dp, vertical = 12.dp)
        ) {
            Text(tr("新建 Bot", "New Bot"), fontWeight = FontWeight.SemiBold)
        }
    }
}

@Composable
internal fun AllHiddenEmptyState(
    hiddenCount: Int,
    onShowHidden: () -> Unit,
    onCreateBot: () -> Unit
) {
    val colors = RokBotPalette
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(32.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Surface(
            shape = CircleShape,
            color = colors.bgSurface2,
            modifier = Modifier.size(68.dp)
        ) {
            Box(contentAlignment = Alignment.Center) {
                Icon(
                    imageVector = Icons.Rounded.VisibilityOff,
                    contentDescription = null,
                    tint = colors.textSecondary,
                    modifier = Modifier.size(30.dp)
                )
            }
        }
        Spacer(Modifier.height(14.dp))
        Text(
            text = tr("所有 Bot 都已隐藏（$hiddenCount）", "All Bots are hidden ($hiddenCount)"),
            color = colors.textPrimary,
            fontSize = 17.sp,
            fontWeight = FontWeight.SemiBold
        )
        Spacer(Modifier.height(16.dp))
        Button(
            onClick = onShowHidden,
            shape = RoundedCornerShape(RokBotRadius.pill),
            colors = ButtonDefaults.buttonColors(
                containerColor = colors.accent,
                contentColor = colors.accentText
            )
        ) {
            Text(tr("查看已隐藏的 Bot", "Show hidden Bots"), fontWeight = FontWeight.SemiBold)
        }
        Spacer(Modifier.height(8.dp))
        TextButton(onClick = onCreateBot) {
            Text(tr("新建 Bot", "New Bot"), color = colors.textSecondary)
        }
    }
}

@Composable
internal fun FilteredEmptyState(
    filter: String,
    onShowAll: () -> Unit
) {
    val colors = RokBotPalette
    val title = if (filter == "attention") {
        tr("没有待处理的 Bot", "No Bots need attention")
    } else {
        tr("没有未读会话", "No unread Bots")
    }
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(32.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Icon(
            imageVector = Icons.Rounded.CheckCircleOutline,
            contentDescription = null,
            tint = colors.textMuted,
            modifier = Modifier.size(44.dp)
        )
        Spacer(Modifier.height(12.dp))
        Text(text = title, color = colors.textPrimary, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
        Spacer(Modifier.height(14.dp))
        OutlinedButton(
            onClick = onShowAll,
            shape = RoundedCornerShape(RokBotRadius.pill),
            border = BorderStroke(RokBotSize.border, colors.border)
        ) {
            Text(tr("显示全部", "Show all"), color = colors.textPrimary)
        }
    }
}

@Composable
internal fun OfflineErrorEmptyState(
    isReconnecting: Boolean = false,
    errorMessage: String? = null,
    onRetry: () -> Unit,
    onOpenDiagnostics: () -> Unit = {}
) {
    val colors = RokBotPalette
    val hasError = !isReconnecting && !errorMessage.isNullOrBlank()
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(32.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        if (isReconnecting) {
            CircularProgressIndicator(
                modifier = Modifier.size(36.dp),
                strokeWidth = 3.dp,
                color = colors.warning
            )
        } else {
            Icon(
                imageVector = if (hasError) Icons.Rounded.ErrorOutline else Icons.Rounded.WarningAmber,
                contentDescription = null,
                tint = if (hasError) colors.danger else colors.warning,
                modifier = Modifier.size(44.dp)
            )
        }
        Spacer(Modifier.height(12.dp))
        Text(
            text = when {
                isReconnecting -> tr("正在重连服务器…", "Reconnecting to Host…")
                hasError -> tr("仍无法连接到 Host", "Still unable to reach Host")
                else -> tr("无法加载 Bot 列表", "Couldn't load Bots")
            },
            color = colors.textPrimary,
            fontSize = 17.sp,
            fontWeight = FontWeight.SemiBold
        )
        if (hasError) {
            Spacer(Modifier.height(6.dp))
            Text(
                text = errorMessage.orEmpty(),
                color = colors.danger,
                fontSize = 13.sp,
                textAlign = TextAlign.Center
            )
        }
        Spacer(Modifier.height(14.dp))
        Button(
            onClick = onRetry,
            enabled = !isReconnecting,
            shape = RoundedCornerShape(RokBotRadius.pill),
            colors = ButtonDefaults.buttonColors(containerColor = colors.accent, contentColor = colors.accentText)
        ) {
            Text(
                if (isReconnecting) tr("重连中…", "Retrying…") else tr("重试", "Try again"),
                fontWeight = FontWeight.SemiBold
            )
        }
        Spacer(Modifier.height(8.dp))
        OutlinedButton(
            onClick = onOpenDiagnostics,
            shape = RoundedCornerShape(RokBotRadius.pill),
            border = BorderStroke(RokBotSize.border, colors.border)
        ) {
            Text(tr("运行诊断", "Run Diagnostics"), color = colors.textPrimary)
        }
    }
}

@Composable
internal fun HomeFloatingBottomBar(
    modifier: Modifier = Modifier,
    showConnectors: Boolean = true,
    showWorkbench: Boolean = false,
    onConnectorsClick: () -> Unit,
    onWorkbenchClick: () -> Unit = {},
    onSearchClick: () -> Unit
) {
    val colors = RokBotPalette
    val connectInteraction = remember { MutableInteractionSource() }
    val workbenchInteraction = remember { MutableInteractionSource() }
    val searchInteraction = remember { MutableInteractionSource() }
    Row(
        modifier = modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically
    ) {
        if (showConnectors) {
        val connectDesc = tr("连接应用", "Connect apps")
        Surface(
            onClick = onConnectorsClick,
            interactionSource = connectInteraction,
            shape = CircleShape,
            color = colors.glassSurface,
            border = BorderStroke(1.dp, colors.glassStroke),
            shadowElevation = 0.dp,
            tonalElevation = 0.dp,
            modifier = Modifier
                .size(44.dp)
                .rokBotPressScale(pressedScale = 0.95f, interactionSource = connectInteraction)
                .rokBotSoftShadow(isCircle = true)
                .semantics { contentDescription = connectDesc }
        ) {
            Box(contentAlignment = Alignment.Center) {
                Canvas(modifier = Modifier.size(20.dp)) {
                    val strokeW = 1.8.dp.toPx()
                    val sq = size.minDimension * 0.36f
                    val r = CornerRadius(2.5.dp.toPx(), 2.5.dp.toPx())
                    val gap = size.minDimension * 0.56f
                    drawRoundRect(
                        color = colors.textPrimary,
                        topLeft = Offset(size.width * 0.08f, size.height * 0.08f),
                        size = Size(sq, sq),
                        cornerRadius = r,
                        style = Stroke(width = strokeW)
                    )
                    drawRoundRect(
                        color = colors.textPrimary,
                        topLeft = Offset(gap, size.height * 0.08f),
                        size = Size(sq, sq),
                        cornerRadius = r,
                        style = Stroke(width = strokeW)
                    )
                    drawRoundRect(
                        color = colors.textPrimary,
                        topLeft = Offset(size.width * 0.08f, gap),
                        size = Size(sq, sq),
                        cornerRadius = r,
                        style = Stroke(width = strokeW)
                    )
                    val cx = gap + sq / 2f
                    val cy = gap + sq / 2f
                    val arm = sq * 0.48f
                    drawLine(
                        color = colors.textPrimary,
                        start = Offset(cx - arm, cy),
                        end = Offset(cx + arm, cy),
                        strokeWidth = strokeW,
                        cap = StrokeCap.Round
                    )
                    drawLine(
                        color = colors.textPrimary,
                        start = Offset(cx, cy - arm),
                        end = Offset(cx, cy + arm),
                        strokeWidth = strokeW,
                        cap = StrokeCap.Round
                    )
                }
            }
        }
        Spacer(Modifier.width(10.dp))
        }
        if (showWorkbench) {
            val workbenchDesc = tr("工作台", "Workbench")
            Surface(
                onClick = onWorkbenchClick,
                interactionSource = workbenchInteraction,
                shape = CircleShape,
                color = colors.glassSurface,
                border = BorderStroke(1.dp, colors.glassStroke),
                shadowElevation = 0.dp,
                tonalElevation = 0.dp,
                modifier = Modifier
                    .size(44.dp)
                    .rokBotPressScale(pressedScale = 0.95f, interactionSource = workbenchInteraction)
                    .rokBotSoftShadow(isCircle = true)
                    .semantics { contentDescription = workbenchDesc }
            ) {
                Box(contentAlignment = Alignment.Center) {
                    Icon(
                        imageVector = LucideTerminalIcon,
                        contentDescription = null,
                        tint = colors.textPrimary,
                        modifier = Modifier.size(20.dp)
                    )
                }
            }
            Spacer(Modifier.width(10.dp))
        }
        Surface(
            onClick = onSearchClick,
            interactionSource = searchInteraction,
            shape = CircleShape,
            color = colors.glassSurface,
            border = BorderStroke(1.dp, colors.glassStroke),
            shadowElevation = 0.dp,
            tonalElevation = 0.dp,
            modifier = Modifier
                .weight(1f)
                .height(44.dp)
                .rokBotPressScale(pressedScale = 0.97f, interactionSource = searchInteraction)
                .rokBotSoftShadow(shapeRadiusDp = 22.dp)
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 16.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Icon(
                    imageVector = Icons.Rounded.Search,
                    contentDescription = null,
                    tint = colors.textPrimary,
                    modifier = Modifier.size(20.dp)
                )
                Spacer(Modifier.width(10.dp))
                Text(
                    text = tr("搜索", "Search"),
                    color = colors.textMuted,
                    fontSize = 15.sp
                )
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun CreateSectionSheet(
    agents: List<AgentSummary>,
    gatewayUrl: String?,
    existingSection: SidebarSection? = null,
    preselectedAgentIds: List<String> = emptyList(),
    onDismiss: () -> Unit,
    onSave: (name: String, agentIds: List<String>) -> Unit
) {
    val colors = RokBotPalette
    val haptics = rememberRokBotHaptics()
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var sectionName by remember(existingSection?.id) { mutableStateOf(existingSection?.displayTitle.orEmpty()) }
    val selectedIds = remember(existingSection?.id, preselectedAgentIds) {
        mutableStateListOf<String>().apply { addAll(preselectedAgentIds.distinct()) }
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = colors.bgHeader,
        shape = SquircleSheetShape(RokBotRadius.sheet)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .fillMaxHeight(0.84f)
                .padding(horizontal = 16.dp)
                .imePadding()
        ) {
            Text(
                text = if (existingSection == null) tr("新建分组", "New Section") else tr("编辑分组", "Edit Section"),
                color = colors.textPrimary,
                fontSize = 19.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.padding(horizontal = 4.dp, vertical = 6.dp)
            )
            OutlinedTextField(
                value = sectionName,
                onValueChange = { sectionName = it.take(32) },
                label = { Text(tr("分组名称 *", "Section name *")) },
                placeholder = { Text(tr("例如：研发助手、日常效率", "e.g. Engineering, Daily")) },
                singleLine = true,
                shape = RoundedCornerShape(RokBotRadius.input),
                modifier = Modifier.fillMaxWidth()
            )
            SectionLabel(
                tr("选择要包含的 Bot（已选 ${selectedIds.size}）", "Include Bots (${selectedIds.size} selected)"),
                modifier = Modifier.padding(top = 12.dp)
            )
            Surface(
                shape = SquircleShape(RokBotRadius.card),
                color = colors.bgCard,
                border = BorderStroke(RokBotSize.border, colors.border),
                modifier = Modifier
                    .fillMaxWidth()
                    .weight(1f)
                    .padding(top = 6.dp)
            ) {
                if (agents.isEmpty()) {
                    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        Text(tr("暂无可选 Bot", "No Bots available"), color = colors.textMuted, fontSize = 14.sp)
                    }
                } else {
                    LazyColumn(modifier = Modifier.blockModalSheetBottomBounce()) {
                        items(agents, key = { it.id }) { agent ->
                            val picked = agent.id in selectedIds
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable {
                                        haptics.tick()
                                        if (picked) selectedIds.remove(agent.id) else selectedIds.add(agent.id)
                                    }
                                    .padding(horizontal = 14.dp, vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                AgentAvatar(
                                    agent = agent,
                                    allAgents = agents,
                                    gatewayUrl = gatewayUrl,
                                    size = 38.dp
                                )
                                Spacer(Modifier.width(12.dp))
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = agent.name.ifBlank { agent.id },
                                        color = colors.textPrimary,
                                        fontSize = 15.sp,
                                        fontWeight = FontWeight.Medium,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                    if (agent.title.isNotBlank()) {
                                        Text(
                                            text = agent.title,
                                            color = colors.textSecondary,
                                            fontSize = 12.sp,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                    }
                                }
                                Box(
                                    modifier = Modifier
                                        .size(24.dp)
                                        .clip(CircleShape)
                                        .background(if (picked) colors.blueAccent else colors.bgSurface2),
                                    contentAlignment = Alignment.Center
                                ) {
                                    if (picked) {
                                        Icon(Icons.Rounded.Check, contentDescription = null, tint = Color.White, modifier = Modifier.size(16.dp))
                                    }
                                }
                            }
                        }
                    }
                }
            }
            Spacer(Modifier.height(12.dp))
            Button(
                onClick = {
                    val trimmed = SidebarSection.normalizeTitle(sectionName)
                    if (trimmed.isNotEmpty()) onSave(trimmed, selectedIds.toList())
                },
                enabled = sectionName.isNotBlank(),
                shape = RoundedCornerShape(RokBotRadius.pill),
                colors = ButtonDefaults.buttonColors(containerColor = colors.accent, contentColor = colors.accentText),
                modifier = Modifier
                    .fillMaxWidth()
                    .height(50.dp)
            ) {
                Text(
                    text = if (existingSection == null) tr("创建分组", "Create Section") else tr("保存分组", "Save Section"),
                    fontWeight = FontWeight.SemiBold
                )
            }
            Spacer(Modifier.height(20.dp))
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun MoveToGroupSheet(
    agent: AgentSummary,
    sections: List<SidebarSection>,
    onDismiss: () -> Unit,
    onSelectSection: (sectionId: String?, sectionName: String?) -> Unit,
    onCreateNewSection: () -> Unit
) {
    val colors = RokBotPalette
    val currentSectionId = sections.find { agent.id in it.agentIds }?.id
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = colors.bgHeader,
        shape = SquircleSheetShape(RokBotRadius.sheet)
    ) {
        Column(modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
            Text(
                text = tr("移入分组 · ${agent.name}", "Move ${agent.name} to Group"),
                color = colors.textPrimary,
                fontSize = 18.sp,
                fontWeight = FontWeight.Bold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(horizontal = 6.dp, vertical = 8.dp)
            )
            InsetGroup {
                InsetNavRow(
                    title = tr("其他 Bot（不分组）", "All Bots (Ungrouped)"),
                    leadingIcon = Icons.Rounded.ViewAgenda,
                    trailingIcon = if (currentSectionId == null) Icons.Rounded.Check else null,
                    onClick = { onSelectSection(null, null) }
                )
                sections.forEach { sec ->
                    InsetDivider()
                    InsetNavRow(
                        title = sec.displayTitle.ifBlank { sec.id },
                        trailingText = "${sec.agentIds.size}",
                        leadingIcon = Icons.Rounded.BookmarkBorder,
                        trailingIcon = if (currentSectionId == sec.id) Icons.Rounded.Check else null,
                        onClick = { onSelectSection(sec.id, sec.displayTitle) }
                    )
                }
                InsetDivider()
                InsetNavRow(
                    title = tr("新建分组并移入…", "New section & move…"),
                    leadingIcon = Icons.Rounded.Add,
                    titleColor = colors.blueAccent,
                    onClick = onCreateNewSection
                )
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}



@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun HiddenBotsSheet(
    hiddenAgents: List<AgentSummary>,
    allAgents: List<AgentSummary>,
    gatewayUrl: String?,
    onDismiss: () -> Unit,
    onShowHelp: () -> Unit = {},
    onOpenChat: (String) -> Unit,
    onUnhide: (AgentSummary) -> Unit
) {
    val colors = RokBotPalette
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = colors.bgHeader,
        shape = SquircleSheetShape(RokBotRadius.sheet)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 8.dp)
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 4.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = tr("已隐藏的 Bot", "Hidden Bots"),
                    color = colors.textPrimary,
                    fontSize = 19.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.weight(1f)
                )
                IconButton(onClick = onShowHelp) {
                    Icon(
                        imageVector = Icons.Rounded.HelpOutline,
                        contentDescription = tr("隐藏说明", "Hidden Bots help"),
                        tint = colors.textSecondary
                    )
                }
            }
            if (hiddenAgents.isEmpty()) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = 32.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(tr("没有已隐藏的 Bot", "No hidden Bots"), color = colors.textMuted, fontSize = 14.sp)
                }
            } else {
                InsetGroup {
                    hiddenAgents.forEachIndexed { idx, agent ->
                        if (idx > 0) InsetDivider()
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { onOpenChat(agent.id) }
                                .padding(horizontal = 14.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            AgentAvatar(
                                agent = agent,
                                allAgents = allAgents,
                                gatewayUrl = gatewayUrl,
                                size = 40.dp
                            )
                            Spacer(Modifier.width(12.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = agent.name.ifBlank { agent.id },
                                    color = colors.textPrimary,
                                    fontSize = 15.sp,
                                    fontWeight = FontWeight.Medium,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                                if (agent.title.isNotBlank()) {
                                    Text(
                                        text = agent.title,
                                        color = colors.textSecondary,
                                        fontSize = 12.sp,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                }
                            }
                            TextButton(onClick = { onUnhide(agent) }) {
                                Text(tr("恢复显示", "Unhide"), color = colors.blueAccent, fontWeight = FontWeight.SemiBold)
                            }
                        }
                    }
                }
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun FailedSendsSheet(
    repository: ChatRepository,
    agents: List<AgentSummary>,
    gatewayUrl: String?,
    onDismiss: () -> Unit,
    onOpenAgent: (String) -> Unit
) {
    val colors = RokBotPalette
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val haptics = rememberRokBotHaptics()
    var items by remember { mutableStateOf<List<OutboxItemEntity>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }

    suspend fun reload() {
        loading = true
        val hostId = repository.refreshHostId()
        items = withContext(Dispatchers.IO) {
            runCatching { LocalCacheDb.getInstance(context).outboxDao().getOutbox(hostId) }
                .getOrDefault(emptyList())
        }
        loading = false
    }

    LaunchedEffect(Unit) { reload() }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = colors.bgHeader,
        shape = SquircleSheetShape(RokBotRadius.sheet)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 8.dp)
        ) {
            Text(
                text = tr("未发送成功的消息", "Failed Sends"),
                color = colors.textPrimary,
                fontSize = 19.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.padding(horizontal = 4.dp, vertical = 8.dp)
            )
            when {
                loading -> {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(vertical = 28.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        CircularProgressIndicator(strokeWidth = 2.dp, modifier = Modifier.size(24.dp))
                    }
                }

                items.isEmpty() -> {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(vertical = 28.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(tr("暂无发送失败的消息", "No failed messages"), color = colors.textMuted, fontSize = 14.sp)
                    }
                }

                else -> {
                    InsetGroup {
                        items.forEachIndexed { idx, outbox ->
                            if (idx > 0) InsetDivider()
                            val agent = agents.find { it.id == outbox.agentId }
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable { onOpenAgent(outbox.agentId) }
                                    .padding(horizontal = 14.dp, vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                if (agent != null) {
                                    AgentAvatar(agent = agent, allAgents = agents, gatewayUrl = gatewayUrl, size = 36.dp)
                                    Spacer(Modifier.width(10.dp))
                                }
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = agent?.name ?: outbox.agentId,
                                        color = colors.textPrimary,
                                        fontSize = 15.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                    Text(
                                        text = outbox.prompt.ifBlank { tr("[附件消息]", "[Attachment]") },
                                        color = colors.textSecondary,
                                        fontSize = 13.sp,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                    if (!outbox.lastError.isNullOrBlank()) {
                                        Text(
                                            text = outbox.lastError,
                                            color = colors.danger,
                                            fontSize = 12.sp,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                    }
                                }
                                IconButton(onClick = {
                                    haptics.tick()
                                    scope.launch {
                                        runCatching { repository.retryFailedMessage("local-${outbox.id}") }
                                        reload()
                                    }
                                }) {
                                    Icon(Icons.Rounded.Refresh, contentDescription = tr("重试", "Retry"), tint = colors.blueAccent)
                                }
                                IconButton(onClick = {
                                    haptics.tick()
                                    scope.launch {
                                        runCatching { repository.discardFailedMessage("local-${outbox.id}") }
                                        reload()
                                    }
                                }) {
                                    Icon(Icons.Rounded.DeleteOutline, contentDescription = tr("丢弃", "Discard"), tint = colors.danger)
                                }
                            }
                        }
                    }
                }
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}
