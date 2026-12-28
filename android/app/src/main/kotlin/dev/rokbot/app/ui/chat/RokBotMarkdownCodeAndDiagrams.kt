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


/**
 * Minimal CodeBlock: quaternaryFill, r = 8.dp, NO header bar, NO border, 8v/12h pad,
 * 14/20 textSecondary soft-wrapping + top-right 34x34.dp icon copy (no streaming cursor).
 */
@Composable
internal fun CodeBlockCard(
    lang: String,
    code: String,
    findQuery: String = "",
    isActiveFindEntry: Boolean = false,
    activeOccurrenceIndex: Int = 0
) {
    val colors = RokBotPalette
    val sand = RokBotSandTokens
    val isZh = LocalIsChinese.current
    val context = LocalContext.current
    val haptics = rememberRokBotHaptics()
    var copied by remember { mutableStateOf(false) }
    var wordWrap by remember { mutableStateOf(true) }
    var showLineNumbers by remember { mutableStateOf(false) }

    LaunchedEffect(copied) {
        if (copied) {
            delay(1800L)
            copied = false
        }
    }

    val baseStyle = SandChatType.codeBlock(colors.textSecondary)
    val highlighted = remember(code, lang, findQuery, isActiveFindEntry, activeOccurrenceIndex, colors.isDark, colors.textSecondary, showLineNumbers) {
        val syntaxHighlighted = CodeHighlighter.highlight(code, lang, isDark = colors.isDark)
        val baseAnnotated = if (findQuery.isNotEmpty()) {
            applyFindHighlights(syntaxHighlighted, findQuery, isActiveFindEntry, activeOccurrenceIndex)
        } else {
            syntaxHighlighted
        }
        if (showLineNumbers) {
            prependCodeLineNumbers(baseAnnotated, colors.textMuted)
        } else {
            baseAnnotated
        }
    }

    val normLang = remember(lang) { lang.trim().lowercase() }
    val supportsPreview = remember(normLang, code) {
        (normLang == "html" || normLang == "htm" || normLang == "svg") && code.isNotBlank()
    }
    var showPreviewDialog by remember { mutableStateOf(false) }
    val hScrollState = rememberScrollState()

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(8.dp))
            .background(sand.quaternaryFill)
    ) {
        // Compact Code Header bar with language label, Wrap, # (line numbers), optional Preview, and Copy
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(start = 12.dp, end = 6.dp, top = 5.dp, bottom = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            Text(
                text = normLang.ifBlank { "code" },
                color = colors.textMuted,
                fontSize = 11.sp,
                fontWeight = FontWeight.Medium,
                maxLines = 1,
                modifier = Modifier.weight(1f)
            )
            Surface(
                onClick = {
                    haptics.tick()
                    showLineNumbers = !showLineNumbers
                },
                shape = RoundedCornerShape(RokBotRadius.pill),
                color = if (resolveCodeBlockControlHighlighted(showLineNumbers)) colors.blueAccent.copy(alpha = 0.16f) else Color.Transparent,
                border = BorderStroke(0.6.dp, if (resolveCodeBlockControlHighlighted(showLineNumbers)) colors.blueAccent.copy(alpha = 0.45f) else sand.strokeSoft)
            ) {
                Text(
                    text = "#",
                    color = if (resolveCodeBlockControlHighlighted(showLineNumbers)) colors.blueAccent else colors.textSecondary,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp)
                )
            }
            Surface(
                onClick = {
                    haptics.tick()
                    wordWrap = !wordWrap
                },
                shape = RoundedCornerShape(RokBotRadius.pill),
                color = if (resolveCodeBlockControlHighlighted(wordWrap)) colors.blueAccent.copy(alpha = 0.16f) else Color.Transparent,
                border = BorderStroke(0.6.dp, if (resolveCodeBlockControlHighlighted(wordWrap)) colors.blueAccent.copy(alpha = 0.45f) else sand.strokeSoft)
            ) {
                Text(
                    text = tr("换行", "Wrap"),
                    color = if (resolveCodeBlockControlHighlighted(wordWrap)) colors.blueAccent else colors.textSecondary,
                    fontSize = 10.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp)
                )
            }
            if (supportsPreview) {
                Surface(
                    onClick = {
                        haptics.tick()
                        showPreviewDialog = true
                    },
                    shape = RoundedCornerShape(RokBotRadius.pill),
                    color = colors.bgCard.copy(alpha = 0.88f),
                    border = BorderStroke(0.6.dp, sand.strokeSoft)
                ) {
                    Text(
                        text = tr("预览", "Preview"),
                        color = colors.blueAccent,
                        fontSize = 10.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp)
                    )
                }
            }
            Box(
                modifier = Modifier
                    .size(28.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .clickable {
                        haptics.tick()
                        copyToClipboard(context, code)
                        copied = true
                        Toast.makeText(context, if (isZh) "已复制" else "Copied", Toast.LENGTH_SHORT).show()
                    },
                contentAlignment = Alignment.Center
            ) {
                AnimatedContent(targetState = copied, label = "code_copy_icon") { isCopied ->
                    Icon(
                        imageVector = if (isCopied) Icons.Rounded.Check else Icons.Rounded.ContentCopy,
                        contentDescription = "Copy code",
                        tint = if (isCopied) colors.success else colors.textSecondary,
                        modifier = Modifier.size(15.dp)
                    )
                }
            }
        }
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .then(if (wordWrap) Modifier else Modifier.horizontalScroll(hScrollState))
        ) {
            Text(
                text = highlighted,
                style = baseStyle,
                softWrap = wordWrap,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(start = 12.dp, end = 12.dp, top = 4.dp, bottom = 10.dp)
            )
        }
    }

    if (showPreviewDialog) {
        SandboxedHtmlSvgPreviewDialog(
            code = code,
            isSvg = normLang == "svg",
            onDismiss = { showPreviewDialog = false }
        )
    }
}

internal fun formatCodeWithLineNumbers(code: String): String {
    val lines = code.split('\n')
    val width = lines.size.toString().length.coerceAtLeast(2)
    return lines.mapIndexed { idx, line ->
        "${(idx + 1).toString().padStart(width)} | $line"
    }.joinToString("\n")
}

internal fun prependCodeLineNumbers(
    highlighted: androidx.compose.ui.text.AnnotatedString,
    gutterColor: Color
): androidx.compose.ui.text.AnnotatedString {
    val raw = highlighted.text
    val lineStarts = buildList {
        add(0)
        raw.forEachIndexed { idx, ch ->
            if (ch == '\n') add(idx + 1)
        }
    }
    val totalLines = lineStarts.size
    val width = totalLines.toString().length.coerceAtLeast(2)
    return androidx.compose.ui.text.buildAnnotatedString {
        lineStarts.forEachIndexed { lineIdx, start ->
            val end = if (lineIdx + 1 < lineStarts.size) lineStarts[lineIdx + 1] else raw.length
            val prefix = "${(lineIdx + 1).toString().padStart(width)}  "
            pushStyle(androidx.compose.ui.text.SpanStyle(color = gutterColor))
            append(prefix)
            pop()
            append(highlighted.subSequence(start, end))
        }
    }
}

internal fun sanitizeUntrustedPreviewMarkup(raw: String): String {
    if (raw.isBlank()) return ""
    val dangerousBlockPatterns = listOf(
        Regex("(?is)<script\\b[^>]*>.*?</script\\s*>"),
        Regex("(?is)<foreignObject\\b[^>]*>.*?</foreignObject\\s*>"),
        Regex("(?is)<iframe\\b[^>]*>.*?</iframe\\s*>"),
        Regex("(?is)<object\\b[^>]*>.*?</object\\s*>"),
        Regex("(?is)<embed\\b[^>]*>.*?</embed\\s*>")
    )
    val dangerousTagPattern = Regex("(?is)</?(?:script|foreignObject|iframe|object|embed|base|meta)\\b[^>]*>")
    val eventHandlerPattern = Regex("""(?is)(?<=[\s</"'`])on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|`[^`]*`|[^\s>]+)""")
    val fallbackEventPattern = Regex("(?i)\\bon[a-z0-9_-]+\\s*=")
    val unsafeUriSchemePattern = Regex("(?i)\\b(?:javascript|vbscript)\\s*:")

    var cleaned = raw
    for (pass in 0 until 5) {
        val before = cleaned
        for (pat in dangerousBlockPatterns) {
            cleaned = pat.replace(cleaned, "")
        }
        cleaned = dangerousTagPattern.replace(cleaned, "")
        cleaned = eventHandlerPattern.replace(cleaned, "")
        cleaned = fallbackEventPattern.replace(cleaned, "data-blocked-")
        cleaned = unsafeUriSchemePattern.replace(cleaned, "blocked:")
        if (cleaned == before) break
    }
    return cleaned
}

internal fun buildSandboxedPreviewHtml(code: String, isSvg: Boolean, isDark: Boolean): String {
    val bg = if (isDark) "#141414" else "#FCFCFC"
    val fg = if (isDark) "#F5F5F7" else "#141414"
    val safeCode = sanitizeUntrustedPreviewMarkup(code)
    val bodyContent = if (isSvg && !safeCode.contains("<html", ignoreCase = true)) {
        """<div style="display:flex;justify-content:center;align-items:flex-start;padding:12px;">$safeCode</div>"""
    } else {
        safeCode
    }
    return """
        <!DOCTYPE html>
        <html>
        <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=4,user-scalable=yes">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:;">
        <style>
          html, body { margin:0; padding:12px; background:$bg; color:$fg; font-family:-apple-system, Roboto, sans-serif; }
          svg, img { max-width:100%; height:auto; }
        </style>
        </head>
        <body>$bodyContent</body>
        </html>
    """.trimIndent()
}

@Composable
internal fun SandboxedHtmlSvgPreviewDialog(
    code: String,
    isSvg: Boolean,
    onDismiss: () -> Unit
) {
    val colors = RokBotPalette
    val htmlDoc = remember(code, isSvg, colors.isDark) {
        buildSandboxedPreviewHtml(code, isSvg, colors.isDark)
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
                        text = if (isSvg) tr("SVG 沙盒预览", "SVG Sandboxed Preview") else tr("HTML 沙盒预览", "HTML Sandboxed Preview"),
                        color = colors.textPrimary,
                        fontSize = 16.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.weight(1f)
                    )
                }
                HorizontalDivider(thickness = RokBotSize.divider, color = colors.border)
                AndroidView(
                    factory = { ctx ->
                        WebView(ctx).apply {
                            setBackgroundColor(android.graphics.Color.TRANSPARENT)
                            settings.apply {
                                javaScriptEnabled = false
                                setSupportMultipleWindows(false)
                                allowFileAccess = false
                                allowContentAccess = false
                                domStorageEnabled = false
                                builtInZoomControls = true
                                displayZoomControls = false
                                useWideViewPort = true
                                loadWithOverviewMode = true
                            }
                            webViewClient = object : WebViewClient() {
                                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean = true
                                override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse? {
                                    val url = request?.url?.toString().orEmpty()
                                    if (url == "about:blank" || url.startsWith("data:")) return null
                                    return WebResourceResponse("text/plain", "utf-8", null)
                                }
                            }
                            loadDataWithBaseURL(null, htmlDoc, "text/html", "UTF-8", null)
                        }
                    },
                    update = { wv ->
                        val key = "${colors.isDark}:${isSvg}:${code.hashCode()}"
                        if (wv.tag != key) {
                            wv.tag = key
                            wv.loadDataWithBaseURL(null, htmlDoc, "text/html", "UTF-8", null)
                        }
                    },
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                )
            }
        }
    }
}

/**
 * Sandboxed offline SVG diagram card for completed ` ```mermaid ` code blocks + tap lightbox.
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
internal fun MermaidDiagramCard(code: String) {
    val colors = RokBotPalette
    val sand = RokBotSandTokens
    val haptics = rememberRokBotHaptics()
    var showLightbox by remember { mutableStateOf(false) }

    val htmlDoc = remember(code, colors.isDark) {
        buildMermaidSvgHtml(code, isDark = colors.isDark)
    }

    Surface(
        shape = RoundedCornerShape(14.dp),
        color = sand.quaternaryFill,
        border = BorderStroke(0.6.dp, sand.strokeSoft),
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .clickable {
                haptics.tick()
                showLightbox = true
            }
    ) {
        Box(modifier = Modifier.fillMaxWidth()) {
            val webViewReady = rememberScrollSettledWebViewReady(htmlDoc, settleMs = 140L)
            if (webViewReady) {
                AndroidView(
                    factory = { ctx ->
                        createSandboxedSvgWebView(ctx).apply {
                            loadDataWithBaseURL("about:blank", htmlDoc, "text/html", "UTF-8", null)
                        }
                    },
                    update = { wv ->
                        val key = "${colors.isDark}:${code.hashCode()}"
                        if (wv.tag != key) {
                            wv.tag = key
                            wv.loadDataWithBaseURL("about:blank", htmlDoc, "text/html", "UTF-8", null)
                        }
                    },
                    onRelease = { wv ->
                        wv.stopLoading()
                        wv.destroy()
                    },
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 140.dp, max = 260.dp)
                )
            } else {
                Spacer(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(160.dp)
                )
            }
            Surface(
                onClick = {
                    haptics.tick()
                    showLightbox = true
                },
                shape = CircleShape,
                color = sand.bgCardOpaque.copy(alpha = 0.90f),
                border = BorderStroke(0.5.dp, sand.strokeSoft),
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(8.dp)
                    .size(28.dp)
            ) {
                Box(contentAlignment = Alignment.Center) {
                    Icon(
                        imageVector = Icons.Rounded.OpenInFull,
                        contentDescription = tr("放大图表", "Expand diagram"),
                        tint = colors.textSecondary,
                        modifier = Modifier.size(14.dp)
                    )
                }
            }
        }
    }

    if (showLightbox) {
        MermaidLightboxDialog(
            code = code,
            htmlDoc = htmlDoc,
            onDismiss = { showLightbox = false }
        )
    }
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
internal fun MermaidLightboxDialog(
    code: String,
    htmlDoc: String,
    onDismiss: () -> Unit
) {
    val colors = RokBotPalette
    val sand = RokBotSandTokens
    val context = LocalContext.current
    val isZh = LocalIsChinese.current
    val haptics = rememberRokBotHaptics()
    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)
    ) {
        BackHandler { onDismiss() }
        Surface(modifier = Modifier.fillMaxSize(), color = colors.bgPaper) {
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
                        text = tr("流程图预览", "Diagram"),
                        color = colors.textPrimary,
                        fontSize = 17.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.weight(1f)
                    )
                    TextButton(onClick = {
                        haptics.tick()
                        copyToClipboard(context, code)
                        Toast.makeText(context, if (isZh) "已复制 Mermaid 源码" else "Copied Mermaid source", Toast.LENGTH_SHORT).show()
                    }) {
                        Icon(Icons.Rounded.ContentCopy, contentDescription = null, modifier = Modifier.size(16.dp), tint = colors.blueAccent)
                        Spacer(Modifier.width(4.dp))
                        Text(tr("复制源码", "Copy Source"), color = colors.blueAccent)
                    }
                }
                HorizontalDivider(thickness = 0.6.dp, color = sand.strokeSoft)
                AndroidView(
                    factory = { ctx ->
                        createSandboxedSvgWebView(ctx, zoomable = true).apply {
                            loadDataWithBaseURL("about:blank", htmlDoc, "text/html", "UTF-8", null)
                        }
                    },
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                )
            }
        }
    }
}

@SuppressLint("SetJavaScriptEnabled")
internal fun createSandboxedSvgWebView(context: android.content.Context, zoomable: Boolean = false): WebView {
    return WebView(context).apply {
        setBackgroundColor(android.graphics.Color.TRANSPARENT)
        settings.javaScriptEnabled = true
        settings.setSupportMultipleWindows(false)
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        settings.domStorageEnabled = false
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        settings.builtInZoomControls = zoomable
        settings.displayZoomControls = false
        settings.setSupportZoom(zoomable)
        webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean = true
            override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse? {
                val url = request?.url?.toString().orEmpty()
                if (url.startsWith("about:") || url.startsWith("data:")) return null
                return WebResourceResponse("text/plain", "UTF-8", ByteArrayInputStream(ByteArray(0)))
            }
        }
    }
}

fun formatTableAsCsv(table: MarkdownBlock.Table): String {
    fun escapeCsv(cell: String): String {
        val clean = cell.replace("\r\n", " ").replace("\n", " ")
        return if (clean.contains(',') || clean.contains('"')) {
            "\"${clean.replace("\"", "\"\"")}\""
        } else {
            clean
        }
    }
    return buildString {
        if (table.headers.isNotEmpty()) {
            appendLine(table.headers.joinToString(",") { escapeCsv(it) })
        }
        table.rows.forEach { row ->
            appendLine(row.joinToString(",") { escapeCsv(it) })
        }
    }.trimEnd()
}

fun formatTableAsMarkdown(table: MarkdownBlock.Table): String {
    val colCount = maxOf(table.headers.size, table.rows.maxOfOrNull { it.size } ?: 0).coerceAtLeast(1)
    fun rowLine(cells: List<String>): String =
        "| " + (0 until colCount).joinToString(" | ") { c -> cells.getOrElse(c) { "" }.replace("|", "\\|") } + " |"
    val sepLine = "| " + (0 until colCount).joinToString(" | ") { c ->
        when (table.alignments.getOrElse(c) { TableAlign.LEFT }) {
            TableAlign.CENTER -> ":---:"
            TableAlign.RIGHT -> "---:"
            TableAlign.LEFT -> "---"
        }
    } + " |"
    return buildString {
        appendLine(rowLine(table.headers))
        appendLine(sepLine)
        table.rows.forEach { r -> appendLine(rowLine(r)) }
    }.trimEnd()
}

fun formatFirstMarkdownTable(raw: String): String? {
    val firstTable = RokBotMarkdownParser.parseBlocks(raw).filterIsInstance<MarkdownBlock.Table>().firstOrNull()
        ?: return null
    return formatTableAsCsv(firstTable)
}

fun formatFirstMarkdownTableAsMarkdown(raw: String): String? {
    val firstTable = RokBotMarkdownParser.parseBlocks(raw).filterIsInstance<MarkdownBlock.Table>().firstOrNull()
        ?: return null
    return formatTableAsMarkdown(firstTable)
}

internal fun resolveTableColumnAlignment(table: MarkdownBlock.Table, colIdx: Int): TableAlign {
    val explicit = table.explicitAlignments.getOrElse(colIdx) { false }
    val declared = table.alignments.getOrElse(colIdx) { TableAlign.LEFT }
    if (explicit) return declared
    val bodyCells = table.rows.mapNotNull { r -> r.getOrNull(colIdx)?.trim()?.takeIf { it.isNotEmpty() } }
    if (bodyCells.isNotEmpty() && bodyCells.all { NUMERIC_CELL_REGEX.matches(it) }) {
        return TableAlign.RIGHT
    }
    return declared
}

/** Clean Blockquote: 2.dp rounded textTertiary vertical bar supporting nested BlockList/blocks. */
@Composable
internal fun BlockquoteCard(
    lines: List<String>,
    textColor: Color,
    allAgents: List<AgentSummary>,
    gatewayUrl: String?,
    findQuery: String,
    isActiveFindEntry: Boolean,
    activeOccurrenceIndex: Int,
    onClickBotChip: ((AgentSummary) -> Unit)?
) {
    val sand = RokBotSandTokens
    val joined = remember(lines) { lines.joinToString("\n") }
    val innerBlocks = remember(joined) { RokBotMarkdownParser.parseBlocks(joined) }
    val quoteInk = textColor.copy(alpha = 0.86f)
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(IntrinsicSize.Min)
            .padding(vertical = 2.dp)
    ) {
        Box(
            modifier = Modifier
                .width(2.dp)
                .fillMaxHeight()
                .clip(RoundedCornerShape(2.dp))
                .background(sand.textTertiary)
        )
        Spacer(Modifier.width(10.dp))
        RokBotMarkdownBlocks(
            blocks = innerBlocks,
            textColor = quoteInk,
            isStreaming = false,
            allAgents = allAgents,
            gatewayUrl = gatewayUrl,
            onClickBotChip = onClickBotChip,
            modifier = Modifier.weight(1f)
        )
    }
}

@Composable
internal fun TaskListCard(
    items: List<TaskItem>,
    textColor: Color,
    allAgents: List<AgentSummary>,
    gatewayUrl: String?,
    findQuery: String,
    isActiveFindEntry: Boolean,
    activeOccurrenceIndex: Int,
    onClickBotChip: ((AgentSummary) -> Unit)?
) {
    val colors = RokBotPalette
    val sand = RokBotSandTokens
    Column(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        items.forEach { task ->
            val ink = if (task.checked) textColor.copy(alpha = 0.65f) else textColor
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(start = (task.indentLevel * 14).dp),
                verticalAlignment = Alignment.Top,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Surface(
                    shape = RoundedCornerShape(4.5.dp),
                    color = if (task.checked) sand.blueAccent else Color.Transparent,
                    border = BorderStroke(1.2.dp, if (task.checked) sand.blueAccent else colors.textMuted.copy(alpha = 0.6f)),
                    modifier = Modifier
                        .padding(top = 4.dp)
                        .size(16.dp)
                ) {
                    if (task.checked) {
                        Box(contentAlignment = Alignment.Center) {
                            Icon(
                                imageVector = Icons.Rounded.Check,
                                contentDescription = null,
                                tint = Color.White,
                                modifier = Modifier.size(11.dp)
                            )
                        }
                    }
                }
                SandRichInlineText(
                    raw = task.text,
                    style = SandChatType.body(ink).copy(
                        textDecoration = if (task.checked) TextDecoration.LineThrough else TextDecoration.None
                    ),
                    textColor = ink,
                    allAgents = allAgents,
                    gatewayUrl = gatewayUrl,
                    findQuery = findQuery,
                    isActiveFindEntry = isActiveFindEntry,
                    activeOccurrenceIndex = activeOccurrenceIndex,
                    onClickBotChip = onClickBotChip,
                    modifier = Modifier.weight(1f)
                )
            }
        }
    }
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
internal fun DisplayMathCard(
    expression: String,
    textColor: Color
) {
    val colors = RokBotPalette
    val sand = RokBotSandTokens
    val scrollState = rememberScrollState()
    val mathHtml = remember(expression, textColor, colors.isDark) {
        val argb = textColor.toArgb()
        val hexColor = String.format("#%06X", 0xFFFFFF and argb)
        buildDisplayMathHtml(expression, hexColor, colors.isDark)
    }

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(8.dp))
            .background(sand.quaternaryFill)
            .holdBackSwipeWhileDragging()
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(scrollState)
                .padding(horizontal = 14.dp, vertical = 10.dp),
            contentAlignment = Alignment.Center
        ) {
            val mathWebReady = rememberScrollSettledWebViewReady(mathHtml, settleMs = 140L)
            if (mathWebReady) {
                AndroidView(
                    factory = { ctx ->
                        createSandboxedSvgWebView(ctx).apply {
                            isHorizontalScrollBarEnabled = false
                            isVerticalScrollBarEnabled = false
                            loadDataWithBaseURL("about:blank", mathHtml, "text/html", "UTF-8", null)
                        }
                    },
                    update = { wv ->
                        val key = "${colors.isDark}:${expression.hashCode()}"
                        if (wv.tag != key) {
                            wv.tag = key
                            wv.loadDataWithBaseURL("about:blank", mathHtml, "text/html", "UTF-8", null)
                        }
                    },
                    onRelease = { wv ->
                        wv.stopLoading()
                        wv.destroy()
                    },
                    modifier = Modifier
                        .widthIn(min = 120.dp)
                        .wrapContentWidth()
                        .heightIn(min = 38.dp, max = 140.dp)
                )
            } else {
                Text(
                    text = remember(expression) { prettifyMathExpression(expression) },
                    color = textColor,
                    fontSize = 15.5.sp,
                    fontStyle = FontStyle.Italic,
                    modifier = Modifier.heightIn(min = 38.dp)
                )
            }
        }
        val fadeRampPx = with(LocalDensity.current) { 16.dp.toPx() }.coerceAtLeast(1f)
        val leadingBrush = remember(sand.quaternaryFill) {
            Brush.horizontalGradient(listOf(sand.quaternaryFill, Color.Transparent))
        }
        val trailingBrush = remember(sand.quaternaryFill) {
            Brush.horizontalGradient(listOf(Color.Transparent, sand.quaternaryFill))
        }
        Box(
            modifier = Modifier
                .align(Alignment.CenterStart)
                .width(20.dp)
                .matchParentSize()
                .graphicsLayer {
                    alpha = (scrollState.value.toFloat() / fadeRampPx).coerceIn(0f, 1f)
                }
                .background(leadingBrush)
        )
        Box(
            modifier = Modifier
                .align(Alignment.CenterEnd)
                .width(20.dp)
                .matchParentSize()
                .graphicsLayer {
                    alpha = ((scrollState.maxValue - scrollState.value).toFloat() / fadeRampPx).coerceIn(0f, 1f)
                }
                .background(trailingBrush)
        )
    }
}

internal val MATH_REPLACEMENTS = listOf(
    "\\alpha" to "α", "\\beta" to "β", "\\gamma" to "γ", "\\delta" to "δ",
    "\\epsilon" to "ε", "\\varepsilon" to "ε", "\\zeta" to "ζ", "\\eta" to "η",
    "\\theta" to "θ", "\\vartheta" to "ϑ", "\\iota" to "ι", "\\kappa" to "κ",
    "\\lambda" to "λ", "\\mu" to "μ", "\\nu" to "ν", "\\xi" to "ξ",
    "\\pi" to "π", "\\rho" to "ρ", "\\sigma" to "σ", "\\tau" to "τ",
    "\\upsilon" to "υ", "\\phi" to "φ", "\\varphi" to "ϕ", "\\chi" to "χ",
    "\\psi" to "ψ", "\\omega" to "ω",
    "\\Gamma" to "Γ", "\\Sigma" to "Σ", "\\Delta" to "Δ", "\\Theta" to "Θ",
    "\\Lambda" to "Λ", "\\Xi" to "Ξ", "\\Pi" to "Π", "\\Phi" to "Φ",
    "\\Psi" to "Ψ", "\\Omega" to "Ω",
    "\\sum" to "∑", "\\prod" to "∏", "\\coprod" to "∐", "\\int" to "∫",
    "\\iint" to "∬", "\\oint" to "∮", "\\sqrt" to "√", "\\infty" to "∞",
    "\\partial" to "∂", "\\nabla" to "∇", "\\forall" to "∀", "\\exists" to "∃",
    "\\emptyset" to "∅", "\\varnothing" to "∅",
    "\\leq" to "≤", "\\le" to "≤", "\\geq" to "≥", "\\ge" to "≥",
    "\\neq" to "≠", "\\ne" to "≠", "\\approx" to "≈", "\\sim" to "∼",
    "\\simeq" to "≃", "\\cong" to "≅", "\\equiv" to "≡", "\\propto" to "∝",
    "\\times" to "×", "\\cdot" to "·", "\\div" to "÷", "\\pm" to "±", "\\mp" to "∓",
    "\\to" to "→", "\\rightarrow" to "→", "\\leftarrow" to "←", "\\leftrightarrow" to "↔",
    "\\Rightarrow" to "⇒", "\\Leftarrow" to "⇐", "\\Leftrightarrow" to "⇔", "\\mapsto" to "↦",
    "\\in" to "∈", "\\notin" to "∉", "\\ni" to "∋", "\\subset" to "⊂",
    "\\subseteq" to "⊆", "\\supset" to "⊃", "\\supseteq" to "⊇",
    "\\cup" to "∪", "\\cap" to "∩", "\\setminus" to "∖",
    "\\land" to "∧", "\\lor" to "∨", "\\neg" to "¬", "\\dots" to "…", "\\ldots" to "…", "\\cdots" to "⋯",
    "\\mathbb{R}" to "ℝ", "\\mathbb{N}" to "ℕ", "\\mathbb{Z}" to "ℤ", "\\mathbb{C}" to "ℂ", "\\mathbb{Q}" to "ℚ"
)

internal val LATEX_FRAC_REGEX = Regex("""\\(?:d|t)?frac\{([^{}]+)\}\{([^{}]+)\}""")

internal fun prettifyMathExpression(raw: String): String {
    var out = raw.trim()
    out = out.replace(LATEX_FRAC_REGEX) { m ->
        "(${m.groupValues[1]})/(${m.groupValues[2]})"
    }
    for ((latex, unicode) in MATH_REPLACEMENTS) {
        out = out.replace(latex, unicode)
    }
    return out
}

internal fun escapeHtmlString(s: String): String = s
    .replace("&", "&amp;")
    .replace("<", "&lt;")
    .replace(">", "&gt;")
    .replace("\"", "&quot;")

/**
 * Self-contained offline LaTeX -> native MathML HTML document for sandboxed WebView rendering.
 * Handles fractions, roots, stacked limits, subscripts/superscripts, matrices/cases, accents, and 80+ symbols.
 */
internal fun buildDisplayMathHtml(expression: String, hexColor: String, isDark: Boolean): String {
    val escapedTex = expression
        .replace("\\", "\\\\")
        .replace("\"", "\\\"")
        .replace("\n", "\\n")
        .replace("</", "<\\/")
    val fallbackText = escapeHtmlString(prettifyMathExpression(expression))
    return """
        <!DOCTYPE html>
        <html>
        <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline';">
        <style>
          html, body {
            margin: 0; padding: 0; background: transparent; color: $hexColor;
            font-family: 'Times New Roman', Georgia, serif; font-size: 16px; line-height: 1.45;
            display: flex; align-items: center; justify-content: center; min-height: 36px;
          }
          #out { padding: 2px 4px; white-space: nowrap; }
          math { font-size: 1.08em; }
        </style>
        </head>
        <body>
        <div id="out">$fallbackText</div>
        <script>
        (function(){
          var tex = "$escapedTex";
          var SYM = {
            alpha:'α',beta:'β',gamma:'γ',delta:'δ',epsilon:'ε',varepsilon:'ε',zeta:'ζ',eta:'η',
            theta:'θ',vartheta:'ϑ',iota:'ι',kappa:'κ',lambda:'λ',mu:'μ',nu:'ν',xi:'ξ',
            pi:'π',rho:'ρ',sigma:'σ',tau:'τ',upsilon:'υ',phi:'φ',varphi:'ϕ',chi:'χ',psi:'ψ',omega:'ω',
            Gamma:'Γ',Delta:'Δ',Theta:'Θ',Lambda:'Λ',Xi:'Ξ',Pi:'Π',Sigma:'Σ',Upsilon:'Υ',Phi:'Φ',Psi:'Ψ',Omega:'Ω',
            infty:'∞',partial:'∂',nabla:'∇',forall:'∀',exists:'∃',emptyset:'∅',varnothing:'∅',
            leq:'≤',le:'≤',geq:'≥',ge:'≥',neq:'≠',ne:'≠',approx:'≈',sim:'∼',simeq:'≃',cong:'≅',equiv:'≡',propto:'∝',
            times:'×',cdot:'·',div:'÷',pm:'±',mp:'∓',to:'→',rightarrow:'→',leftarrow:'←',leftrightarrow:'↔',
            Rightarrow:'⇒',Leftarrow:'⇐',Leftrightarrow:'⇔',mapsto:'↦',
            'in':'∈',notin:'∉',ni:'∋',subset:'⊂',subseteq:'⊆',supset:'⊃',supseteq:'⊇',
            cup:'∪',cap:'∩',setminus:'∖',land:'∧',lor:'∨',neg:'¬',dots:'…',ldots:'…',cdots:'⋯',vdots:'⋮',ddots:'⋱',
            sum:'∑',prod:'∏',coprod:'∐','int':'∫',iint:'∬',oint:'∮',lim:'lim',sin:'sin',cos:'cos',tan:'tan',log:'log',ln:'ln',exp:'exp',max:'max',min:'min',sup:'sup',inf:'inf',arg:'arg',det:'det'
          };
          var BIG = {sum:1,prod:1,coprod:1,'int':1,iint:1,oint:1,lim:1,max:1,min:1,sup:1,inf:1};
          var BB = {R:'ℝ',N:'ℕ',Z:'ℤ',C:'ℂ',Q:'ℚ',P:'ℙ',E:'𝔼'};
          function esc(s){return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');}
          var i = 0, n = tex.length;
          function skipWs(){while(i<n && /\s/.test(tex[i]))i++;}
          function readGroup(){
            skipWs();
            if(i>=n) return '';
            if(tex[i]==='{'){
              i++; var d=1, start=i;
              while(i<n && d>0){ if(tex[i]==='{'&&tex[i-1]!=='\\')d++; else if(tex[i]==='}'&&tex[i-1]!=='\\')d--; i++; }
              return tex.slice(start, d===0?i-1:i);
            }
            if(tex[i]==='\\'){
              var s=i; i++;
              if(i<n && /[A-Za-z]/.test(tex[i])){while(i<n && /[A-Za-z]/.test(tex[i]))i++;} else if(i<n){i++;}
              return tex.slice(s,i);
            }
            return tex[i++];
          }
          function parseExpr(stop){
            var nodes = [];
            while(i<n){
              skipWs();
              if(i>=n) break;
              if(stop && tex.slice(i, i+stop.length)===stop) break;
              var node = parseAtom();
              if(node !== null) nodes.push(node);
            }
            return nodes.length===1 ? nodes[0] : '<mrow>' + nodes.join('') + '</mrow>';
          }
          function parseSubExpr(s){
            var savedTex = tex, savedI = i, savedN = n;
            tex = s; i = 0; n = s.length;
            var res = parseExpr(null);
            tex = savedTex; i = savedI; n = savedN;
            return res;
          }
          function parseAtom(){
            skipWs();
            if(i>=n) return null;
            var base = '';
            var isBig = false;
            var ch = tex[i];
            if(ch==='{'){
              base = parseSubExpr(readGroup());
            } else if(ch==='\\'){
              i++;
              var cmd = '';
              if(i<n && /[A-Za-z]/.test(tex[i])){ while(i<n && /[A-Za-z]/.test(tex[i])) cmd += tex[i++]; }
              else if(i<n){ cmd = tex[i++]; }
              if(cmd==='frac' || cmd==='dfrac' || cmd==='tfrac'){
                var num = parseSubExpr(readGroup()), den = parseSubExpr(readGroup());
                base = '<mfrac>' + num + den + '</mfrac>';
              } else if(cmd==='sqrt'){
                skipWs();
                if(tex[i]==='['){
                  i++; var deg=''; while(i<n && tex[i]!==']') deg+=tex[i++]; if(tex[i]===']')i++;
                  base = '<mroot>' + parseSubExpr(readGroup()) + parseSubExpr(deg) + '</mroot>';
                } else {
                  base = '<msqrt>' + parseSubExpr(readGroup()) + '</msqrt>';
                }
              } else if(cmd==='text' || cmd==='mathrm' || cmd==='textbf'){
                base = '<mtext>' + esc(readGroup()) + '</mtext>';
              } else if(cmd==='mathbb'){
                var g = readGroup().trim();
                base = '<mi>' + esc(BB[g] || g) + '</mi>';
              } else if(cmd==='hat' || cmd==='bar' || cmd==='overline' || cmd==='vec' || cmd==='tilde' || cmd==='dot'){
                var ov = cmd==='hat'?'^':cmd==='vec'?'→':cmd==='tilde'?'~':cmd==='dot'?'˙':'¯';
                base = '<mover accent="true">' + parseSubExpr(readGroup()) + '<mo>' + ov + '</mo></mover>';
              } else if(cmd==='underline'){
                base = '<munder accentunder="true">' + parseSubExpr(readGroup()) + '<mo>_</mo></munder>';
              } else if(cmd==='left' || cmd==='right'){
                skipWs();
                var d = tex[i] || ''; if(d==='\\'){i++; d = tex[i]||'';} if(i<n) i++;
                if(d==='.') d='';
                base = d ? '<mo stretchy="true">' + esc(d==='{'||d==='}'?d:d) + '</mo>' : '<mrow/>';
              } else if(cmd==='begin'){
                var env = readGroup().trim();
                var endTok = '\\end{' + env + '}';
                var endIdx = tex.indexOf(endTok, i);
                var body = endIdx>=0 ? tex.slice(i, endIdx) : tex.slice(i);
                i = endIdx>=0 ? endIdx + endTok.length : n;
                var rowStrs = body.split('\\\\');
                var mrows = rowStrs.map(function(r){
                  var cells = r.split('&').map(function(c){ return '<mtd>' + parseSubExpr(c) + '</mtd>'; }).join('');
                  return '<mtr>' + cells + '</mtr>';
                }).join('');
                var tbl = '<mtable>' + mrows + '</mtable>';
                if(env==='pmatrix') base = '<mrow><mo>(</mo>' + tbl + '<mo>)</mo></mrow>';
                else if(env==='bmatrix') base = '<mrow><mo>[</mo>' + tbl + '<mo>]</mo></mrow>';
                else if(env==='vmatrix') base = '<mrow><mo>|</mo>' + tbl + '<mo>|</mo></mrow>';
                else if(env==='cases') base = '<mrow><mo>{</mo>' + tbl + '</mrow>';
                else base = tbl;
              } else if(cmd==='\\' || cmd==='quad' || cmd==='qquad' || cmd===',' || cmd===';' || cmd===':'){
                base = '<mspace width="0.4em"/>';
              } else if(SYM[cmd]){
                isBig = !!BIG[cmd];
                base = (cmd==='lim'||cmd==='sin'||cmd==='cos'||cmd==='tan'||cmd==='log'||cmd==='ln'||cmd==='exp'||cmd==='max'||cmd==='min'||cmd==='sup'||cmd==='inf'||cmd==='arg'||cmd==='det')
                  ? '<mi mathvariant="normal">' + SYM[cmd] + '</mi>'
                  : '<mo>' + SYM[cmd] + '</mo>';
              } else {
                base = '<mi>' + esc(cmd) + '</mi>';
              }
            } else if(/[0-9]/.test(ch)){
              var numStr=''; while(i<n && /[0-9.]/.test(tex[i])) numStr+=tex[i++];
              base = '<mn>' + numStr + '</mn>';
            } else if(/[A-Za-z]/.test(ch)){
              base = '<mi>' + esc(tex[i++]) + '</mi>';
            } else {
              base = '<mo>' + esc(tex[i++]) + '</mo>';
            }

            var sub = null, sup = null;
            while(true){
              skipWs();
              if(i<n && tex[i]==='_' && sub===null){ i++; sub = parseSubExpr(readGroup()); }
              else if(i<n && tex[i]==='^' && sup===null){ i++; sup = parseSubExpr(readGroup()); }
              else break;
            }
            if(sub!==null && sup!==null){
              return isBig ? '<munderover>' + base + sub + sup + '</munderover>' : '<msubsup>' + base + sub + sup + '</msubsup>';
            } else if(sub!==null){
              return isBig ? '<munder>' + base + sub + '</munder>' : '<msub>' + base + sub + '</msub>';
            } else if(sup!==null){
              return isBig ? '<mover>' + base + sup + '</mover>' : '<msup>' + base + sup + '</msup>';
            }
            return base;
          }
          try {
            var mml = '<math display="block" xmlns="http://www.w3.org/1998/Math/MathML">' + parseExpr(null) + '</math>';
            document.getElementById('out').innerHTML = mml;
          } catch(e){}
        })();
        </script>
        </body>
        </html>
    """.trimIndent()
}

/**
 * Self-contained offline Mermaid -> SVG HTML renderer for flowchart/graph, sequenceDiagram, stateDiagram, and pie.
 */
internal fun buildMermaidSvgHtml(code: String, isDark: Boolean): String {
    val bg = if (isDark) "#1E1E24" else "#F6F7F9"
    val card = if (isDark) "#2C2C32" else "#FFFFFF"
    val stroke = if (isDark) "#52525B" else "#CBD5E1"
    val accent = if (isDark) "#60A5FA" else "#2563EB"
    val text = if (isDark) "#F5F5F7" else "#141414"
    val muted = if (isDark) "#A1A1AA" else "#6E6E73"
    val escapedCode = code
        .replace("\\", "\\\\")
        .replace("\"", "\\\"")
        .replace("\n", "\\n")
        .replace("</", "<\\/")
    return """
        <!DOCTYPE html>
        <html>
        <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=4,user-scalable=yes">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline';">
        <style>
          html, body { margin:0; padding:8px; background:$bg; color:$text; font-family: -apple-system, Roboto, sans-serif; }
          svg { display:block; margin:0 auto; max-width:100%; height:auto; }
          pre { margin:0; font-family: monospace; font-size:12px; color:$muted; white-space:pre-wrap; }
        </style>
        </head>
        <body>
        <div id="root"></div>
        <script>
        (function(){
          var src = "$escapedCode".trim();
          var lines = src.split(/\r?\n/).map(function(l){return l.trim();}).filter(function(l){return l && !l.startsWith('%%');});
          var first = (lines[0]||'').toLowerCase();
          function esc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}
          function svgEl(w,h,inner){
            return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+w+' '+h+'" width="'+w+'" height="'+h+'">' +
              '<defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="$accent"/></marker></defs>' +
              inner + '</svg>';
          }
          if(first.startsWith('sequencediagram')){
            var actors = [], actorMap = {}, msgs = [];
            function addA(id, label){ if(!actorMap[id]){ actorMap[id] = {id:id, label:label||id, idx:actors.length}; actors.push(actorMap[id]); } }
            for(var k=1;k<lines.length;k++){
              var ln = lines[k];
              var pm = ln.match(/^(?:participant|actor)\s+(\S+)(?:\s+as\s+(.+))?$/i);
              if(pm){ addA(pm[1], pm[2]||pm[1]); continue; }
              var mm = ln.match(/^(\S+?)\s*(->>|-->>|->|-->)\s*(\S+?)\s*:\s*(.*)$/);
              if(mm){ addA(mm[1],mm[1]); addA(mm[3],mm[3]); msgs.push({from:mm[1],op:mm[2],to:mm[3],txt:mm[4]}); }
            }
            if(actors.length){
              var colW = 140, padX = 24, boxW = 104, boxH = 34, topY = 16, rowH = 44;
              var W = Math.max(280, padX*2 + actors.length*colW - (colW-boxW));
              var H = topY + boxH + 24 + msgs.length*rowH + 24;
              var out = '';
              actors.forEach(function(a,idx){
                var cx = padX + idx*colW + boxW/2;
                out += '<line x1="'+cx+'" y1="'+(topY+boxH)+'" x2="'+cx+'" y2="'+(H-16)+'" stroke="$stroke" stroke-dasharray="4 4" stroke-width="1.4"/>';
                out += '<rect x="'+(cx-boxW/2)+'" y="'+topY+'" width="'+boxW+'" height="'+boxH+'" rx="8" fill="$card" stroke="$stroke" stroke-width="1.3"/>';
                out += '<text x="'+cx+'" y="'+(topY+21)+'" text-anchor="middle" fill="$text" font-size="12" font-weight="600">'+esc(a.label.slice(0,14))+'</text>';
              });
              msgs.forEach(function(m,idx){
                var y = topY + boxH + 34 + idx*rowH;
                var x1 = padX + actorMap[m.from].idx*colW + boxW/2;
                var x2 = padX + actorMap[m.to].idx*colW + boxW/2;
                var dash = m.op.indexOf('--')===0 ? ' stroke-dasharray="5 3"' : '';
                if(x1===x2){
                  out += '<path d="M '+x1+' '+y+' h 34 v 18 h -34" fill="none" stroke="$accent" stroke-width="1.6" marker-end="url(#arr)"/>';
                  out += '<text x="'+(x1+38)+'" y="'+(y+13)+'" fill="$muted" font-size="11">'+esc(m.txt.slice(0,26))+'</text>';
                } else {
                  out += '<line x1="'+x1+'" y1="'+y+'" x2="'+x2+'" y2="'+y+'" stroke="$accent" stroke-width="1.6"'+dash+' marker-end="url(#arr)"/>';
                  out += '<text x="'+((x1+x2)/2)+'" y="'+(y-6)+'" text-anchor="middle" fill="$text" font-size="11">'+esc(m.txt.slice(0,30))+'</text>';
                }
              });
              document.getElementById('root').innerHTML = svgEl(W,H,out);
              return;
            }
          }
          // Flowchart / Graph / StateDiagram
          var isLR = /\b(LR|RL)\b/i.test(first);
          var nodes = {}, nodeOrder = [], edges = [];
          function parseNodeToken(tok){
            var m = tok.trim().match(/^([A-Za-z0-9_.\-]+)\s*(?:\(\((.+?)\)\)|\[\((.+?)\)\]|\{(.+?)\}|\[(.+?)\]|\((.+?)\))?$/);
            if(!m) return null;
            var id = m[1];
            var lbl = m[2]||m[3]||m[4]||m[5]||m[6]||id;
            var shape = m[2]?'circle':m[4]?'diamond':m[6]?'round':'rect';
            if(id==='[*]'){ id='__start__'; lbl='●'; shape='circle'; }
            if(!nodes[id]){ nodes[id]={id:id,label:lbl,shape:shape,lvl:0}; nodeOrder.push(id); }
            else if(lbl!==id){ nodes[id].label=lbl; nodes[id].shape=shape; }
            return id;
          }
          for(var k=1;k<lines.length;k++){
            var ln = lines[k];
            if(/^(subgraph|end|style|classDef|class|direction)\b/i.test(ln)) continue;
            var em = ln.match(/^(.+?)\s*(?:-->|-\.->|==>|---)\s*(?:\|([^|]+)\|\s*)?(.+)$/);
            if(em){
              var a = parseNodeToken(em[1]), b = parseNodeToken(em[3]);
              if(a && b){ edges.push({from:a,to:b,label:em[2]||''}); continue; }
            }
            parseNodeToken(ln);
          }
          if(nodeOrder.length){
            for(var pass=0; pass<nodeOrder.length; pass++){
              edges.forEach(function(e){ if(nodes[e.to].lvl <= nodes[e.from].lvl) nodes[e.to].lvl = nodes[e.from].lvl + 1; });
            }
            var byLvl = {};
            nodeOrder.forEach(function(id){ var l=nodes[id].lvl; (byLvl[l]=byLvl[l]||[]).push(nodes[id]); });
            var lvls = Object.keys(byLvl).map(Number).sort(function(a,b){return a-b;});
            var nW = 128, nH = 40, gapMain = 52, gapCross = 26, pad = 20;
            var maxPerLvl = Math.max.apply(null, lvls.map(function(l){return byLvl[l].length;}));
            var pos = {};
            lvls.forEach(function(l, li){
              var row = byLvl[l];
              row.forEach(function(nd, ri){
                if(isLR){
                  nd.x = pad + li*(nW+gapMain);
                  nd.y = pad + ri*(nH+gapCross) + ((maxPerLvl-row.length)*(nH+gapCross))/2;
                } else {
                  nd.x = pad + ri*(nW+gapCross) + ((maxPerLvl-row.length)*(nW+gapCross))/2;
                  nd.y = pad + li*(nH+gapMain);
                }
                pos[nd.id] = nd;
              });
            });
            var W = isLR ? pad*2 + lvls.length*(nW+gapMain) - gapMain : pad*2 + maxPerLvl*(nW+gapCross) - gapCross;
            var H = isLR ? pad*2 + maxPerLvl*(nH+gapCross) - gapCross : pad*2 + lvls.length*(nH+gapMain) - gapMain;
            var out = '';
            edges.forEach(function(e){
              var a = pos[e.from], b = pos[e.to];
              var x1 = isLR ? a.x+nW : a.x+nW/2, y1 = isLR ? a.y+nH/2 : a.y+nH;
              var x2 = isLR ? b.x : b.x+nW/2, y2 = isLR ? b.y+nH/2 : b.y;
              var mx = (x1+x2)/2, my = (y1+y2)/2;
              var path = isLR
                ? 'M '+x1+' '+y1+' C '+mx+' '+y1+', '+mx+' '+y2+', '+x2+' '+y2
                : 'M '+x1+' '+y1+' C '+x1+' '+my+', '+x2+' '+my+', '+x2+' '+y2;
              out += '<path d="'+path+'" fill="none" stroke="$accent" stroke-width="1.6" marker-end="url(#arr)"/>';
              if(e.label) out += '<text x="'+mx+'" y="'+(my-4)+'" text-anchor="middle" fill="$muted" font-size="10.5">'+esc(e.label.slice(0,18))+'</text>';
            });
            nodeOrder.forEach(function(id){
              var nd = pos[id];
              var rx = nd.shape==='round'?20:nd.shape==='circle'?20:9;
              if(nd.shape==='diamond'){
                var cx=nd.x+nW/2, cy=nd.y+nH/2;
                out += '<polygon points="'+cx+','+nd.y+' '+(nd.x+nW)+','+cy+' '+cx+','+(nd.y+nH)+' '+nd.x+','+cy+'" fill="$card" stroke="$stroke" stroke-width="1.4"/>';
              } else {
                out += '<rect x="'+nd.x+'" y="'+nd.y+'" width="'+nW+'" height="'+nH+'" rx="'+rx+'" fill="$card" stroke="$stroke" stroke-width="1.4"/>';
              }
              out += '<text x="'+(nd.x+nW/2)+'" y="'+(nd.y+nH/2+4)+'" text-anchor="middle" fill="$text" font-size="12" font-weight="500">'+esc(nd.label.slice(0,18))+'</text>';
            });
            document.getElementById('root').innerHTML = svgEl(Math.max(220,W), Math.max(120,H), out);
            return;
          }
          document.getElementById('root').innerHTML = '<pre>' + esc(src) + '</pre>';
        })();
        </script>
        </body>
        </html>
    """.trimIndent()
}

