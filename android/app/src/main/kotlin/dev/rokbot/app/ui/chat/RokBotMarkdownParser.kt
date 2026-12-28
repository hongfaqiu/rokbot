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


object RokBotMarkdownParser {
    private const val MAX_CACHE_BLOCKS_LEN = 16_000
    private const val MAX_CACHE_PROSE_LEN = 8_000
    private class CachedEntry<T>(val source: String, val value: T)
    private val blocksCache = object : LruCache<String, CachedEntry<List<MarkdownBlock>>>(256) {}
    private val proseElementsCache = object : LruCache<String, CachedEntry<List<ProseElement>>>(512) {}

    fun parseBlocks(raw: String): List<MarkdownBlock> {
        val cacheKey = if (raw.length <= MAX_CACHE_BLOCKS_LEN) "${raw.length}:${raw.hashCode()}" else null
        if (cacheKey != null) {
            val hit = synchronized(blocksCache) { blocksCache.get(cacheKey) }
            if (hit != null && hit.source == raw) {
                return hit.value
            }
        }
        val parsed = parseBlocksUncached(raw)
        if (cacheKey != null) {
            synchronized(blocksCache) { blocksCache.put(cacheKey, CachedEntry(raw, parsed)) }
        }
        return parsed
    }

    private fun parseBlocksUncached(raw: String): List<MarkdownBlock> {
        val sanitized = TranscriptNormalizer.stripThinkingTags(raw)
        if (sanitized.isBlank()) return emptyList()
        val lines = sanitized.replace("\r\n", "\n").split('\n')
        val out = mutableListOf<MarkdownBlock>()
        val proseBuf = mutableListOf<String>()

        fun flushProse() {
            val text = proseBuf.joinToString("\n").trim('\n')
            if (text.isNotBlank()) {
                out.add(MarkdownBlock.Prose(text))
            }
            proseBuf.clear()
        }

        var i = 0
        while (i < lines.size) {
            val line = lines[i]
            val trimmed = line.trimStart()

            // 1. Fenced code block (``` or ~~~) — handles unclosed streaming fences!
            if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
                flushProse()
                val fenceChar = trimmed.first()
                val fenceLen = trimmed.takeWhile { it == fenceChar }.length.coerceAtLeast(3)
                val fencePrefix = fenceChar.toString().repeat(fenceLen)
                val lang = trimmed.drop(fenceLen).trim()
                val codeLines = mutableListOf<String>()
                var closed = false
                i++
                while (i < lines.size) {
                    val cur = lines[i]
                    if (cur.trimStart().startsWith(fencePrefix) && cur.trim().all { it == fenceChar }) {
                        closed = true
                        i++
                        break
                    }
                    codeLines.add(cur)
                    i++
                }
                out.add(MarkdownBlock.CodeBlock(lang = lang, code = codeLines.joinToString("\n"), isClosed = closed))
                continue
            }

            // 2. Strip <think> / <thinking> / <thought> / <reasoning> blocks (including streaming unclosed blocks)
            val thinkMatch = THINK_OPEN_REGEX.matchEntire(trimmed)
            if (thinkMatch != null) {
                flushProse()
                val tag = thinkMatch.groupValues[1].lowercase()
                val closeTag = "</$tag>"
                val afterOpen = thinkMatch.groupValues[2]
                val closeIdxSameLine = afterOpen.indexOf(closeTag, ignoreCase = true)
                if (closeIdxSameLine >= 0) {
                    val remainder = afterOpen.substring(closeIdxSameLine + closeTag.length).trim()
                    if (remainder.isNotEmpty()) {
                        proseBuf.add(remainder)
                    }
                    i++
                    continue
                }
                i++
                while (i < lines.size) {
                    val cur = lines[i]
                    val closeMatch = THINK_CLOSE_REGEX.find(cur)
                    if (closeMatch != null) {
                        val afterClose = cur.substring(closeMatch.range.last + 1).trim()
                        if (afterClose.isNotEmpty()) {
                            proseBuf.add(afterClose)
                        }
                        i++
                        break
                    }
                    i++
                }
                continue
            }

            // 3. Display Math block ($$ ... $$)
            if (trimmed.startsWith("$$")) {
                flushProse()
                val rest = trimmed.drop(2)
                val closeSameLine = rest.indexOf("$$")
                if (closeSameLine >= 0 && rest.isNotBlank()) {
                    out.add(MarkdownBlock.MathBlock(rest.substring(0, closeSameLine).trim()))
                    i++
                    continue
                }
                val mathLines = mutableListOf<String>()
                if (rest.isNotBlank()) mathLines.add(rest)
                i++
                while (i < lines.size) {
                    val cur = lines[i]
                    val curTrim = cur.trim()
                    if (curTrim.endsWith("$$")) {
                        val before = curTrim.dropLast(2).trim()
                        if (before.isNotBlank()) mathLines.add(before)
                        i++
                        break
                    }
                    mathLines.add(cur)
                    i++
                }
                val expr = mathLines.joinToString("\n").trim()
                if (expr.isNotEmpty()) {
                    out.add(MarkdownBlock.MathBlock(expr))
                }
                continue
            }

            // 4. Standalone Thematic Break (--- / *** / ___)
            if (isThematicBreak(trimmed)) {
                flushProse()
                out.add(MarkdownBlock.ThematicBreak)
                i++
                continue
            }

            // 5. GFM Table (header line with | followed by separator line |---|)
            if (i + 1 < lines.size && looksLikeTableRow(line) && isTableSeparator(lines[i + 1])) {
                flushProse()
                val headers = splitTableCells(line)
                val (alignments, explicitAlignments) = parseAlignmentsWithExplicit(lines[i + 1], headers.size)
                val rows = mutableListOf<List<String>>()
                i += 2
                while (i < lines.size && looksLikeTableRow(lines[i])) {
                    val rowCells = splitTableCells(lines[i])
                    if (rowCells.isNotEmpty()) {
                        rows.add(rowCells)
                    }
                    i++
                }
                out.add(
                    MarkdownBlock.Table(
                        headers = headers,
                        alignments = alignments,
                        rows = rows,
                        explicitAlignments = explicitAlignments
                    )
                )
                continue
            }

            // 6. Task checkbox list (- [ ] / - [x]) with nested indent
            if (TASK_LINE_REGEX.matches(line)) {
                flushProse()
                val tasks = mutableListOf<TaskItem>()
                while (i < lines.size) {
                    val m = TASK_LINE_REGEX.matchEntire(lines[i]) ?: break
                    val indent = (m.groupValues[1].length / 2).coerceIn(0, 4)
                    val checked = m.groupValues[2].equals("x", ignoreCase = true)
                    tasks.add(TaskItem(checked = checked, text = m.groupValues[3].trim(), indentLevel = indent))
                    i++
                }
                out.add(MarkdownBlock.TaskList(tasks))
                continue
            }

            // 7. Blockquote (> ...)
            if (trimmed.startsWith(">")) {
                flushProse()
                val quoteLines = mutableListOf<String>()
                while (i < lines.size) {
                    val qTrim = lines[i].trimStart()
                    if (!qTrim.startsWith(">")) break
                    quoteLines.add(qTrim.drop(1).removePrefix(" "))
                    i++
                }
                out.add(MarkdownBlock.Blockquote(quoteLines))
                continue
            }

            proseBuf.add(line)
            i++
        }
        flushProse()
        return out
    }

    /** Segments blocks so GFM tables render as standalone TableCards outside the text bubble. */
    fun segmentForBubbleAndTables(blocks: List<MarkdownBlock>): List<RichSegment> {
        if (blocks.isEmpty()) return emptyList()
        val out = mutableListOf<RichSegment>()
        val buf = mutableListOf<MarkdownBlock>()
        for (b in blocks) {
            if (b is MarkdownBlock.Table) {
                if (buf.isNotEmpty()) {
                    out.add(RichSegment.BubbleBlocks(buf.toList()))
                    buf.clear()
                }
                out.add(RichSegment.StandaloneTable(b))
            } else {
                buf.add(b)
            }
        }
        if (buf.isNotEmpty()) {
            out.add(RichSegment.BubbleBlocks(buf.toList()))
        }
        return out
    }

    /** Splits prose markdown into headings, bullet/ordered lists, and paragraphs so rich inline overlays never collapse structure. */
    fun parseProseElements(markdown: String): List<ProseElement> {
        if (markdown.isBlank()) return emptyList()
        val cacheKey = if (markdown.length <= MAX_CACHE_PROSE_LEN) "${markdown.length}:${markdown.hashCode()}" else null
        if (cacheKey != null) {
            val hit = synchronized(proseElementsCache) { proseElementsCache.get(cacheKey) }
            if (hit != null && hit.source == markdown) {
                return hit.value
            }
        }
        val parsed = parseProseElementsUncached(markdown)
        if (cacheKey != null) {
            synchronized(proseElementsCache) { proseElementsCache.put(cacheKey, CachedEntry(markdown, parsed)) }
        }
        return parsed
    }

    private fun parseProseElementsUncached(markdown: String): List<ProseElement> {
        if (markdown.isBlank()) return emptyList()
        val lines = markdown.replace("\r\n", "\n").split('\n')
        val out = mutableListOf<ProseElement>()
        val paraBuf = mutableListOf<String>()

        fun flushPara() {
            val text = paraBuf.joinToString("\n").trim('\n')
            if (text.isNotBlank()) {
                out.add(ProseElement.Paragraph(text))
            }
            paraBuf.clear()
        }

        for (line in lines) {
            if (line.isBlank()) {
                flushPara()
                continue
            }
            val hMatch = HEADING_LINE_REGEX.matchEntire(line)
            if (hMatch != null) {
                flushPara()
                val level = hMatch.groupValues[1].length.coerceIn(1, 6)
                out.add(ProseElement.Heading(level = level, text = hMatch.groupValues[2].trim()))
                continue
            }
            val bMatch = BULLET_LINE_REGEX.matchEntire(line)
            if (bMatch != null) {
                flushPara()
                val indent = (bMatch.groupValues[1].length / 2).coerceIn(0, 4)
                out.add(ProseElement.BulletItem(indentLevel = indent, text = bMatch.groupValues[2].trim()))
                continue
            }
            val oMatch = ORDERED_LINE_REGEX.matchEntire(line)
            if (oMatch != null) {
                flushPara()
                val indent = (oMatch.groupValues[1].length / 2).coerceIn(0, 4)
                out.add(ProseElement.OrderedItem(indentLevel = indent, marker = oMatch.groupValues[2], text = oMatch.groupValues[3].trim()))
                continue
            }
            paraBuf.add(line)
        }
        flushPara()
        return out
    }

    private fun isThematicBreak(trimmed: String): Boolean {
        if (trimmed.length < 3) return false
        val ch = trimmed.first()
        if (ch != '-' && ch != '*' && ch != '_') return false
        return trimmed.all { it == ch || it == ' ' } && trimmed.count { it == ch } >= 3
    }

    private fun looksLikeTableRow(line: String): Boolean {
        val t = line.trim()
        return t.contains('|') && t.count { it == '|' } >= 1 && !t.startsWith(">")
    }

    private fun isTableSeparator(line: String): Boolean {
        val t = line.trim()
        if (!t.contains('|') || !t.contains('-')) return false
        val cells = splitTableCells(t)
        if (cells.isEmpty()) return false
        return cells.all { cell ->
            val c = cell.trim()
            c.isNotEmpty() && c.matches(TABLE_SEPARATOR_CELL_REGEX)
        }
    }

    private fun splitTableCells(line: String): List<String> {
        var t = line.trim()
        if (t.startsWith("|")) t = t.drop(1)
        if (t.endsWith("|")) t = t.dropLast(1)
        return t.split('|').map { it.trim() }
    }

    private fun parseAlignmentsWithExplicit(sepLine: String, cols: Int): Pair<List<TableAlign>, List<Boolean>> {
        val cells = splitTableCells(sepLine)
        val aligns = mutableListOf<TableAlign>()
        val explicit = mutableListOf<Boolean>()
        for (idx in 0 until cols) {
            val raw = cells.getOrNull(idx)?.trim().orEmpty()
            val left = raw.startsWith(":")
            val right = raw.endsWith(":")
            explicit.add(left || right)
            aligns.add(
                when {
                    left && right -> TableAlign.CENTER
                    right -> TableAlign.RIGHT
                    else -> TableAlign.LEFT
                }
            )
        }
        return aligns to explicit
    }
}

@Composable
fun RokBotMarkdown(
    content: String,
    textColor: Color,
    isStreaming: Boolean = false,
    entryId: String = "",
    allAgents: List<AgentSummary> = emptyList(),
    gatewayUrl: String? = null,
    isGroupChat: Boolean = false,
    onClickBotChip: ((AgentSummary) -> Unit)? = null,
    compact: Boolean = false,
    modifier: Modifier = Modifier
) {
    val blocks = remember(content) { RokBotMarkdownParser.parseBlocks(content) }
    RokBotMarkdownBlocks(
        blocks = blocks,
        textColor = textColor,
        isStreaming = isStreaming,
        entryId = entryId,
        allAgents = allAgents,
        gatewayUrl = gatewayUrl,
        isGroupChat = isGroupChat,
        onClickBotChip = onClickBotChip,
        compact = compact,
        modifier = modifier
    )
}

internal fun computeProseElementTopSpacingDp(
    prev: ProseElement?,
    current: ProseElement,
    compact: Boolean = false
): Int {
    if (prev == null) return 0
    if (compact) {
        return when {
            current is ProseElement.Heading -> if (current.level <= 3) 10 else 8
            prev is ProseElement.Heading -> 4
            (prev is ProseElement.BulletItem && current is ProseElement.BulletItem) ||
                (prev is ProseElement.OrderedItem && current is ProseElement.OrderedItem) -> 3
            prev is ProseElement.Paragraph || current is ProseElement.Paragraph -> 8
            else -> 6
        }
    }
    return when {
        current is ProseElement.Heading -> if (current.level <= 3) 12 else 10
        prev is ProseElement.Heading -> 6
        (prev is ProseElement.BulletItem && current is ProseElement.BulletItem) ||
            (prev is ProseElement.OrderedItem && current is ProseElement.OrderedItem) -> 4
        prev is ProseElement.Paragraph || current is ProseElement.Paragraph -> 12
        else -> 8
    }
}

