package dev.rokbot.app.ui.chat

import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.LruCache
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.ChatBubbleOutline
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.ExpandLess
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material.icons.rounded.Extension
import androidx.compose.material.icons.rounded.Forum
import androidx.compose.material.icons.rounded.Groups
import androidx.compose.material.icons.rounded.Language
import androidx.compose.material.icons.rounded.Link
import androidx.compose.material.icons.rounded.OpenInBrowser
import androidx.compose.material.icons.rounded.OpenInFull
import androidx.compose.material.icons.rounded.Psychology
import androidx.compose.material.icons.rounded.Share
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventTimeoutCancellationException
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.IntrinsicMeasurable
import androidx.compose.ui.layout.IntrinsicMeasureScope
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.Measurable
import androidx.compose.ui.layout.MeasurePolicy
import androidx.compose.ui.layout.MeasureResult
import androidx.compose.ui.layout.MeasureScope
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.constrainHeight
import androidx.compose.ui.unit.constrainWidth
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.roundToInt
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import coil3.compose.AsyncImage
import dev.rokbot.app.data.model.AgentSummary
import dev.rokbot.app.data.model.PluginRuntimeResponse
import dev.rokbot.app.data.repo.TranscriptNormalizer
import dev.rokbot.app.ui.components.AgentAvatar
import dev.rokbot.app.ui.plugins.resolvePluginIcon
import dev.rokbot.app.ui.components.BotHues
import dev.rokbot.app.ui.components.RokBotHaptics
import dev.rokbot.app.ui.components.dampedSpring
import dev.rokbot.app.ui.components.holdBackSwipeWhileDragging
import dev.rokbot.app.ui.components.rememberRokBotHaptics
import dev.rokbot.app.ui.theme.LocalIsChinese
import dev.rokbot.app.ui.theme.RokBotPalette
import dev.rokbot.app.ui.theme.RokBotSandTokens
import dev.rokbot.app.ui.theme.SandChatType
import dev.rokbot.app.ui.theme.tr
import dev.rokbot.design.tokens.RokBotMotion
import dev.rokbot.design.tokens.RokBotRadius
import dev.rokbot.design.tokens.RokBotSize
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withTimeoutOrNull
import java.io.ByteArrayInputStream
import kotlin.math.abs
import kotlin.math.hypot


internal fun computeTableColumnWidths(
    intrinsicCellWidths: List<List<Int>>,
    colCount: Int,
    minColWidthPx: Int,
    maxColWidthPx: Int,
    dividerPx: Int,
    minTotalWidthPx: Int = 0
): IntArray {
    if (colCount <= 0) return IntArray(0)
    val safeMin = minColWidthPx.coerceAtLeast(0)
    val safeMax = maxColWidthPx.coerceAtLeast(safeMin)
    val safeDivider = dividerPx.coerceAtLeast(0)
    val widths = IntArray(colCount) { c ->
        var rawMax = 0
        for (row in intrinsicCellWidths) {
            val candidate = row.getOrElse(c) { 0 }.coerceAtLeast(0)
            if (candidate > rawMax) rawMax = candidate
        }
        rawMax.coerceIn(safeMin, safeMax)
    }
    if (minTotalWidthPx > 0) {
        val dividersTotal = safeDivider * (colCount - 1)
        val naturalTotal = widths.sum() + dividersTotal
        if (naturalTotal < minTotalWidthPx) {
            val extra = minTotalWidthPx - naturalTotal
            val currentSum = widths.sum()
            if (currentSum == 0) {
                val base = extra / colCount
                val remainder = extra % colCount
                for (c in 0 until colCount) {
                    widths[c] = base
                }
                widths[colCount - 1] += remainder
            } else {
                var allocated = 0
                for (c in 0 until colCount) {
                    val share = ((extra.toLong() * widths[c].toLong()) / currentSum.toLong()).toInt()
                    widths[c] += share
                    allocated += share
                }
                widths[colCount - 1] += extra - allocated
            }
        }
    }
    return widths
}

internal fun resolveTableMinTotalWidthPx(
    explicitMinTotalWidthPx: Int,
    fallbackWidthPx: Int
): Int = if (explicitMinTotalWidthPx > 0) {
    explicitMinTotalWidthPx
} else {
    fallbackWidthPx.takeIf { it != Constraints.Infinity && it > 0 } ?: 0
}

internal class MarkdownTableGridGeometry {
    var colOffsets: IntArray = IntArray(0)
    var colWidths: IntArray = IntArray(0)
    var rowOffsets: IntArray = IntArray(0)
    var rowHeights: IntArray = IntArray(0)
    var contentWidth: Int = 0
    var contentHeight: Int = 0
    private var rawVersion: Int = 0
    var version: Int by mutableIntStateOf(0)
        private set

    fun update(
        newColOffsets: IntArray,
        newColWidths: IntArray,
        newRowOffsets: IntArray,
        newRowHeights: IntArray,
        newContentWidth: Int,
        newContentHeight: Int
    ) {
        val changed = rawVersion == 0 ||
            contentWidth != newContentWidth ||
            contentHeight != newContentHeight ||
            !colOffsets.contentEquals(newColOffsets) ||
            !colWidths.contentEquals(newColWidths) ||
            !rowOffsets.contentEquals(newRowOffsets) ||
            !rowHeights.contentEquals(newRowHeights)
        colOffsets = newColOffsets
        colWidths = newColWidths
        rowOffsets = newRowOffsets
        rowHeights = newRowHeights
        contentWidth = newContentWidth
        contentHeight = newContentHeight
        if (changed) {
            rawVersion++
            version = rawVersion
        }
    }
}

internal class MarkdownTableGridMeasurePolicy(
    private val rowCount: Int,
    private val colCount: Int,
    private val minColWidthPx: Int,
    private val maxColWidthPx: Int,
    private val dividerPx: Int,
    private val minTotalWidthPx: Int,
    private val geometry: MarkdownTableGridGeometry
) : MeasurePolicy {

    override fun MeasureScope.measure(
        measurables: List<Measurable>,
        constraints: Constraints
    ): MeasureResult {
        val cellCount = rowCount * colCount
        if (cellCount == 0 || measurables.size < cellCount) {
            geometry.update(IntArray(0), IntArray(0), IntArray(0), IntArray(0), 0, 0)
            return layout(0, 0) {}
        }
        val effectiveMinTotalWidthPx = resolveTableMinTotalWidthPx(
            explicitMinTotalWidthPx = minTotalWidthPx,
            fallbackWidthPx = constraints.minWidth
        )
        val intrinsicWidths = List(rowCount) { r ->
            List(colCount) { c ->
                measurables[r * colCount + c].maxIntrinsicWidth(Constraints.Infinity)
            }
        }
        val colWidths = computeTableColumnWidths(
            intrinsicCellWidths = intrinsicWidths,
            colCount = colCount,
            minColWidthPx = minColWidthPx,
            maxColWidthPx = maxColWidthPx,
            dividerPx = dividerPx,
            minTotalWidthPx = effectiveMinTotalWidthPx
        )
        val placeables = Array(rowCount) { r ->
            Array(colCount) { c ->
                val colWidth = colWidths[c]
                measurables[r * colCount + c].measure(
                    Constraints(
                        minWidth = colWidth,
                        maxWidth = colWidth,
                        minHeight = 0,
                        maxHeight = Constraints.Infinity
                    )
                )
            }
        }
        val rowHeights = IntArray(rowCount) { r ->
            var maxHeight = 0
            for (c in 0 until colCount) {
                val h = placeables[r][c].height
                if (h > maxHeight) maxHeight = h
            }
            maxHeight
        }
        val colOffsets = IntArray(colCount)
        var x = 0
        for (c in 0 until colCount) {
            colOffsets[c] = x
            x += colWidths[c] + dividerPx
        }
        val totalWidth = x - dividerPx
        val rowOffsets = IntArray(rowCount)
        var y = 0
        for (r in 0 until rowCount) {
            rowOffsets[r] = y
            y += rowHeights[r] + dividerPx
        }
        val totalHeight = y - dividerPx
        geometry.update(colOffsets, colWidths, rowOffsets, rowHeights, totalWidth, totalHeight)
        val width = constraints.constrainWidth(totalWidth)
        val height = constraints.constrainHeight(totalHeight)
        return layout(width, height) {
            for (r in 0 until rowCount) {
                val rowTop = rowOffsets[r]
                val rowHeight = rowHeights[r]
                for (c in 0 until colCount) {
                    val placeable = placeables[r][c]
                    placeable.place(
                        x = colOffsets[c],
                        y = rowTop + (rowHeight - placeable.height) / 2
                    )
                }
            }
        }
    }

    override fun IntrinsicMeasureScope.minIntrinsicWidth(
        measurables: List<IntrinsicMeasurable>,
        height: Int
    ): Int = computeIntrinsicWidth(measurables, height)

    override fun IntrinsicMeasureScope.maxIntrinsicWidth(
        measurables: List<IntrinsicMeasurable>,
        height: Int
    ): Int = computeIntrinsicWidth(measurables, height)

    override fun IntrinsicMeasureScope.minIntrinsicHeight(
        measurables: List<IntrinsicMeasurable>,
        width: Int
    ): Int = computeIntrinsicHeight(measurables, width)

    override fun IntrinsicMeasureScope.maxIntrinsicHeight(
        measurables: List<IntrinsicMeasurable>,
        width: Int
    ): Int = computeIntrinsicHeight(measurables, width)

    private fun computeIntrinsicWidth(
        measurables: List<IntrinsicMeasurable>,
        height: Int
    ): Int {
        if (rowCount <= 0 || colCount <= 0 || measurables.size < rowCount * colCount) return 0
        val intrinsicWidths = List(rowCount) { r ->
            List(colCount) { c ->
                measurables[r * colCount + c].maxIntrinsicWidth(height).coerceAtLeast(0)
            }
        }
        val colWidths = computeTableColumnWidths(
            intrinsicCellWidths = intrinsicWidths,
            colCount = colCount,
            minColWidthPx = minColWidthPx,
            maxColWidthPx = maxColWidthPx,
            dividerPx = dividerPx,
            minTotalWidthPx = minTotalWidthPx
        )
        return colWidths.sum() + dividerPx * (colCount - 1)
    }

    private fun computeIntrinsicHeight(
        measurables: List<IntrinsicMeasurable>,
        width: Int
    ): Int {
        if (rowCount <= 0 || colCount <= 0 || measurables.size < rowCount * colCount) return 0
        val intrinsicWidths = List(rowCount) { r ->
            List(colCount) { c ->
                measurables[r * colCount + c].maxIntrinsicWidth(Constraints.Infinity).coerceAtLeast(0)
            }
        }
        val effectiveMinTotalWidthPx = resolveTableMinTotalWidthPx(
            explicitMinTotalWidthPx = minTotalWidthPx,
            fallbackWidthPx = width
        )
        val colWidths = computeTableColumnWidths(
            intrinsicCellWidths = intrinsicWidths,
            colCount = colCount,
            minColWidthPx = minColWidthPx,
            maxColWidthPx = maxColWidthPx,
            dividerPx = dividerPx,
            minTotalWidthPx = effectiveMinTotalWidthPx
        )
        var totalHeight = 0
        for (r in 0 until rowCount) {
            var maxHeight = 0
            for (c in 0 until colCount) {
                val h = measurables[r * colCount + c].maxIntrinsicHeight(colWidths[c])
                if (h > maxHeight) maxHeight = h
            }
            totalHeight += maxHeight
        }
        return totalHeight + dividerPx * (rowCount - 1)
    }
}

@Composable
internal fun MarkdownTableGrid(
    table: MarkdownBlock.Table,
    resolvedAlignments: List<TableAlign>,
    textColor: Color,
    dividerColor: Color,
    minColWidth: Dp = 72.dp,
    maxColWidth: Dp = 240.dp,
    minTotalWidthPx: Int = 0,
    allAgents: List<AgentSummary> = emptyList(),
    gatewayUrl: String? = null,
    onClickBotChip: ((AgentSummary) -> Unit)? = null,
    findQuery: String = "",
    isActiveFindEntry: Boolean = false,
    activeOccurrenceIndex: Int = 0,
    modifier: Modifier = Modifier
) {
    val hasHeaders = table.headers.isNotEmpty()
    val colCount = maxOf(table.headers.size, table.rows.maxOfOrNull { it.size } ?: 0)
    val rowCount = (if (hasHeaders) 1 else 0) + table.rows.size
    if (rowCount == 0 || colCount == 0) return

    val density = LocalDensity.current
    val dividerThickness = 0.6.dp
    val dividerPx = with(density) { dividerThickness.roundToPx().coerceAtLeast(1) }
    val minColWidthPx = with(density) { minColWidth.roundToPx() }
    val maxColWidthPx = with(density) { maxColWidth.roundToPx() }.coerceAtLeast(minColWidthPx)
    val geometry = remember { MarkdownTableGridGeometry() }
    val measurePolicy = remember(
        geometry,
        rowCount,
        colCount,
        minColWidthPx,
        maxColWidthPx,
        dividerPx,
        minTotalWidthPx
    ) {
        MarkdownTableGridMeasurePolicy(
            rowCount = rowCount,
            colCount = colCount,
            minColWidthPx = minColWidthPx,
            maxColWidthPx = maxColWidthPx,
            dividerPx = dividerPx,
            minTotalWidthPx = minTotalWidthPx,
            geometry = geometry
        )
    }

    Layout(
        content = {
            for (r in 0 until rowCount) {
                val isHeader = hasHeaders && r == 0
                val rowCells = if (isHeader) {
                    table.headers
                } else {
                    val bodyIndex = r - if (hasHeaders) 1 else 0
                    table.rows.getOrElse(bodyIndex) { emptyList() }
                }
                for (c in 0 until colCount) {
                    TableCellBox(
                        rawText = rowCells.getOrElse(c) { "" },
                        textColor = textColor,
                        isHeader = isHeader,
                        align = resolvedAlignments.getOrElse(c) { TableAlign.LEFT },
                        allAgents = allAgents,
                        gatewayUrl = gatewayUrl,
                        onClickBotChip = onClickBotChip,
                        findQuery = findQuery,
                        isActiveFindEntry = isActiveFindEntry,
                        activeOccurrenceIndex = activeOccurrenceIndex
                    )
                }
            }
        },
        measurePolicy = measurePolicy,
        modifier = modifier.drawWithContent {
            drawContent()
            if (geometry.version == 0) return@drawWithContent
            val contentWidth = geometry.contentWidth.toFloat()
            val contentHeight = geometry.contentHeight.toFloat()
            if (contentWidth <= 0f || contentHeight <= 0f) return@drawWithContent
            val strokeWidth = dividerThickness.toPx()
            val colOffsets = geometry.colOffsets
            val rowOffsets = geometry.rowOffsets
            for (c in 1 until colOffsets.size) {
                val lineX = colOffsets[c] - dividerPx / 2f
                drawLine(
                    color = dividerColor,
                    start = Offset(lineX, 0f),
                    end = Offset(lineX, contentHeight),
                    strokeWidth = strokeWidth
                )
            }
            for (r in 1 until rowOffsets.size) {
                val lineY = rowOffsets[r] - dividerPx / 2f
                drawLine(
                    color = dividerColor,
                    start = Offset(0f, lineY),
                    end = Offset(contentWidth, lineY),
                    strokeWidth = strokeWidth
                )
            }
        }
    )
}

/**
 * Standalone TableCard rendered outside the assistant text bubble:
 * - 20.dp continuous corner radius
 * - Hairline strokeSoft rules, NO zebra striping
 * - Full SandRichInlineText inside cells + auto right-aligned numeric columns
 * - 26x4.dp bottom scroll track + minimal subtle expand trigger
 * - Horizontal nested-scroll lock preventing chat/back swipe interception
 */
@Composable
fun StandaloneTableCard(
    table: MarkdownBlock.Table,
    textColor: Color,
    allAgents: List<AgentSummary> = emptyList(),
    gatewayUrl: String? = null,
    onClickBotChip: ((AgentSummary) -> Unit)? = null,
    findQuery: String = "",
    isActiveFindEntry: Boolean = false,
    activeOccurrenceIndex: Int = 0,
    modifier: Modifier = Modifier
) {
    val colors = RokBotPalette
    val sand = RokBotSandTokens
    val haptics = rememberRokBotHaptics()
    val scrollState = rememberScrollState()
    var showFullscreenReader by remember { mutableStateOf(false) }
    val density = LocalDensity.current
    val initialTableWidthPx = with(density) { (LocalConfiguration.current.screenWidthDp.dp - 30.dp).roundToPx().coerceAtLeast(1) }
    var tableViewportWidthPx by remember(initialTableWidthPx) { mutableIntStateOf(initialTableWidthPx) }
    val horizontalLock = LocalTableHorizontalDragLock.current
    val colCount = maxOf(table.headers.size, table.rows.maxOfOrNull { it.size } ?: 0).coerceAtLeast(1)
    val resolvedAlignments = remember(table) {
        List(colCount) { c -> resolveTableColumnAlignment(table, c) }
    }

    val horizontalScrollSink = remember {
        object : NestedScrollConnection {
            override fun onPostScroll(
                consumed: Offset,
                available: Offset,
                source: NestedScrollSource
            ): Offset = Offset(x = available.x, y = 0f)

            override suspend fun onPostFling(consumed: Velocity, available: Velocity): Velocity {
                return Velocity(x = available.x, y = 0f)
            }
        }
    }

    DisposableEffect(Unit) {
        onDispose { horizontalLock?.value = false }
    }

    Surface(
        shape = RoundedCornerShape(20.dp),
        color = colors.bgPaper,
        border = BorderStroke(0.6.dp, sand.strokeSoft),
        modifier = modifier
            .fillMaxWidth()
            .pointerInput(Unit) {
                val slop = viewConfiguration.touchSlop
                awaitPointerEventScope {
                    while (true) {
                        val down = awaitPointerEvent(PointerEventPass.Initial)
                        val primary = down.changes.firstOrNull { it.pressed } ?: continue
                        val start = primary.position
                        var lockedHere = false
                        try {
                            while (true) {
                                val ev = awaitPointerEvent(PointerEventPass.Initial)
                                val ch = ev.changes.firstOrNull { it.id == primary.id }
                                if (ch == null || !ch.pressed) {
                                    break
                                }
                                val dx = abs(ch.position.x - start.x)
                                val dy = abs(ch.position.y - start.y)
                                if (!lockedHere && dx > slop * 0.5f && dx >= dy) {
                                    lockedHere = true
                                    horizontalLock?.value = true
                                }
                            }
                        } finally {
                            if (lockedHere) horizontalLock?.value = false
                        }
                    }
                }
            }
            .nestedScroll(horizontalScrollSink)
    ) {
        val context = LocalContext.current
        val isZh = LocalIsChinese.current
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(sand.bgCard)
        ) {
            // Dedicated top utility bar above the header row (matching Web & iOS) so Copy CSV never overlaps columns
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 8.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.End)
            ) {
                Surface(
                    onClick = {
                        haptics.tick()
                        copyToClipboard(context, formatTableAsCsv(table))
                        Toast.makeText(context, if (isZh) "已复制 CSV" else "Copied CSV", Toast.LENGTH_SHORT).show()
                    },
                    shape = CircleShape,
                    color = sand.bgCardOpaque,
                    border = BorderStroke(0.5.dp, sand.strokeSoft),
                    modifier = Modifier.height(26.dp)
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(3.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.ContentCopy,
                            contentDescription = tr("复制表格 CSV", "Copy CSV"),
                            tint = sand.textTertiary,
                            modifier = Modifier.size(11.dp)
                        )
                        Text(
                            text = tr("复制 CSV", "Copy CSV"),
                            color = sand.textTertiary,
                            fontSize = 10.5.sp,
                            fontWeight = FontWeight.Medium
                        )
                    }
                }
                Surface(
                    onClick = {
                        haptics.tick()
                        showFullscreenReader = true
                    },
                    shape = CircleShape,
                    color = sand.bgCardOpaque,
                    border = BorderStroke(0.5.dp, sand.strokeSoft),
                    modifier = Modifier.size(26.dp)
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        Icon(
                            imageVector = Icons.Rounded.OpenInFull,
                            contentDescription = tr("全屏表格", "Expand table"),
                            tint = sand.textTertiary,
                            modifier = Modifier.size(13.dp)
                        )
                    }
                }
            }
            HorizontalDivider(thickness = 0.6.dp, color = sand.strokeSoft)

            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .onSizeChanged { w ->
                        if (w.width > 0 && w.width != tableViewportWidthPx) {
                            tableViewportWidthPx = w.width
                        }
                    }
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(scrollState)
                ) {
                    MarkdownTableGrid(
                        table = table,
                        resolvedAlignments = resolvedAlignments,
                        textColor = textColor,
                        dividerColor = sand.strokeSoft,
                        minTotalWidthPx = tableViewportWidthPx,
                        allAgents = allAgents,
                        gatewayUrl = gatewayUrl,
                        onClickBotChip = onClickBotChip,
                        findQuery = findQuery,
                        isActiveFindEntry = isActiveFindEntry,
                        activeOccurrenceIndex = activeOccurrenceIndex
                    )
                }
            }

            val showTableScrollTrack by remember(scrollState) {
                derivedStateOf { scrollState.maxValue > 0 }
            }
            if (showTableScrollTrack) {
                val trackWidthRef = remember { intArrayOf(0) }
                val thumbW = 26.dp
                val thumbWidthPx = with(LocalDensity.current) { thumbW.toPx() }
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 12.dp, vertical = 6.dp)
                        .height(4.dp)
                        .onSizeChanged { trackWidthRef[0] = it.width }
                ) {
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .clip(RoundedCornerShape(2.dp))
                            .background(sand.strokeSoft.copy(alpha = 0.5f))
                    )
                    Box(
                        modifier = Modifier
                            .offset {
                                val maxVal = scrollState.maxValue
                                val frac = if (maxVal > 0) (scrollState.value.toFloat() / maxVal.toFloat()).coerceIn(0f, 1f) else 0f
                                val travelPx = (trackWidthRef[0] - thumbWidthPx).coerceAtLeast(0f)
                                IntOffset((travelPx * frac).roundToInt(), 0)
                            }
                            .width(thumbW)
                            .height(4.dp)
                            .clip(RoundedCornerShape(2.dp))
                            .background(sand.textTertiary)
                    )
                }
            }
        }
    }

    if (showFullscreenReader) {
        FullscreenTableReaderDialog(
            table = table,
            textColor = textColor,
            allAgents = allAgents,
            gatewayUrl = gatewayUrl,
            onClickBotChip = onClickBotChip,
            onDismiss = { showFullscreenReader = false }
        )
    }
}

@Composable
internal fun FullscreenTableReaderDialog(
    table: MarkdownBlock.Table,
    textColor: Color,
    allAgents: List<AgentSummary> = emptyList(),
    gatewayUrl: String? = null,
    onClickBotChip: ((AgentSummary) -> Unit)? = null,
    onDismiss: () -> Unit
) {
    val colors = RokBotPalette
    val sand = RokBotSandTokens
    val context = LocalContext.current
    val isZh = LocalIsChinese.current
    val haptics = rememberRokBotHaptics()
    val hScroll = rememberScrollState()
    val vScroll = rememberScrollState()
    var readerViewportWidthPx by remember { mutableIntStateOf(0) }
    val colCount = maxOf(table.headers.size, table.rows.maxOfOrNull { it.size } ?: 0).coerceAtLeast(1)
    val resolvedAlignments = remember(table) {
        List(colCount) { c -> resolveTableColumnAlignment(table, c) }
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)
    ) {
        BackHandler { onDismiss() }
        Surface(
            modifier = Modifier.fillMaxSize(),
            color = colors.bgPaper
        ) {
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
                        text = tr("表格视图", "Table Reader"),
                        color = colors.textPrimary,
                        fontSize = 17.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.weight(1f)
                    )
                    TextButton(onClick = {
                        haptics.tick()
                        copyToClipboard(context, formatTableAsCsv(table))
                        Toast.makeText(context, if (isZh) "已复制 CSV" else "Copied CSV", Toast.LENGTH_SHORT).show()
                    }) {
                        Icon(Icons.Rounded.ContentCopy, contentDescription = null, modifier = Modifier.size(16.dp), tint = colors.blueAccent)
                        Spacer(Modifier.width(4.dp))
                        Text(tr("复制 CSV", "Copy CSV"), color = colors.blueAccent)
                    }
                }
                HorizontalDivider(thickness = 0.6.dp, color = sand.strokeSoft)
                val contentPadding = 14.dp
                val horizontalPaddingPx = with(LocalDensity.current) { contentPadding.roundToPx() * 2 }
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .onSizeChanged { readerViewportWidthPx = it.width }
                ) {
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .verticalScroll(vScroll)
                            .horizontalScroll(hScroll)
                            .padding(contentPadding)
                            .wrapContentHeight(Alignment.Top)
                    ) {
                        SelectionContainer {
                            Box(
                                modifier = Modifier
                                    .clip(RoundedCornerShape(20.dp))
                                    .background(sand.bgCard),
                                propagateMinConstraints = true
                            ) {
                                MarkdownTableGrid(
                                    table = table,
                                    resolvedAlignments = resolvedAlignments,
                                    textColor = textColor,
                                    dividerColor = sand.strokeSoft,
                                    maxColWidth = 280.dp,
                                    minTotalWidthPx = (readerViewportWidthPx - horizontalPaddingPx).coerceAtLeast(0),
                                    allAgents = allAgents,
                                    gatewayUrl = gatewayUrl,
                                    onClickBotChip = onClickBotChip
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun TableCellBox(
    rawText: String,
    textColor: Color,
    isHeader: Boolean,
    align: TableAlign,
    allAgents: List<AgentSummary> = emptyList(),
    gatewayUrl: String? = null,
    onClickBotChip: ((AgentSummary) -> Unit)? = null,
    findQuery: String = "",
    isActiveFindEntry: Boolean = false,
    activeOccurrenceIndex: Int = 0
) {
    val textAlign = when (align) {
        TableAlign.CENTER -> TextAlign.Center
        TableAlign.RIGHT -> TextAlign.End
        TableAlign.LEFT -> TextAlign.Start
    }
    val boxAlign = when (align) {
        TableAlign.CENTER -> Alignment.Center
        TableAlign.RIGHT -> Alignment.CenterEnd
        TableAlign.LEFT -> Alignment.CenterStart
    }
    Box(
        modifier = Modifier
            .padding(horizontal = 12.dp, vertical = 9.dp),
        contentAlignment = boxAlign
    ) {
        SandRichInlineText(
            raw = rawText,
            style = SandChatType.body(textColor).copy(
                fontSize = 14.sp,
                fontWeight = if (isHeader) FontWeight.SemiBold else FontWeight.Normal,
                textAlign = textAlign,
                lineHeight = 20.sp,
                fontFeatureSettings = "tnum"
            ),
            textColor = textColor,
            allAgents = allAgents,
            gatewayUrl = gatewayUrl,
            findQuery = findQuery,
            isActiveFindEntry = isActiveFindEntry,
            activeOccurrenceIndex = activeOccurrenceIndex,
            onClickBotChip = onClickBotChip,
            includeFavicons = true
        )
    }
}

