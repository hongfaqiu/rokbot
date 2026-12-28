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


@Composable
fun RokBotMarkdownBlocks(
    blocks: List<MarkdownBlock>,
    textColor: Color,
    isStreaming: Boolean = false,
    entryId: String = "",
    allAgents: List<AgentSummary> = emptyList(),
    gatewayUrl: String? = null,
    isGroupChat: Boolean = false,
    onClickBotChip: ((AgentSummary) -> Unit)? = null,
    wrapContentWidth: Boolean = false,
    compact: Boolean = false,
    modifier: Modifier = Modifier
) {
    val colors = RokBotPalette
    val sand = RokBotSandTokens
    val findHighlights = LocalChatFindHighlights.current
    val findQuery = findHighlights.query.trim()
    val isActiveFindEntry = entryId.isNotBlank() && findHighlights.activeEntryId == entryId
    val widthMod: Modifier = if (wrapContentWidth) Modifier else Modifier.fillMaxWidth()
    val bodyStyle = if (compact) {
        SandChatType.body(textColor).copy(fontSize = 13.5.sp, lineHeight = 20.sp)
    } else {
        SandChatType.body(textColor)
    }

    Column(
        modifier = if (wrapContentWidth) modifier else modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(if (compact) 8.dp else 10.dp)
    ) {
        blocks.forEachIndexed { idx, block ->
            val isLast = idx == blocks.lastIndex
            when (block) {
                is MarkdownBlock.Prose -> {
                    val proseText = block.markdown
                    val elements = remember(proseText) { RokBotMarkdownParser.parseProseElements(proseText) }
                    Column(modifier = widthMod) {
                        elements.forEachIndexed { elIdx, el ->
                            val prevEl = if (elIdx > 0) elements[elIdx - 1] else null
                            val topGap = computeProseElementTopSpacingDp(prevEl, el, compact = compact).dp
                            when (el) {
                                is ProseElement.Heading -> {
                                    val hStyle = if (compact) {
                                        when {
                                            el.level <= 3 -> SandChatType.h1ToH3(textColor).copy(fontSize = 15.5.sp, lineHeight = 21.sp)
                                            el.level == 4 -> SandChatType.h4(textColor).copy(fontSize = 14.5.sp, lineHeight = 20.sp)
                                            else -> SandChatType.h5ToH6(textColor).copy(fontSize = 13.5.sp, lineHeight = 19.sp)
                                        }
                                    } else {
                                        when {
                                            el.level <= 3 -> SandChatType.h1ToH3(textColor)
                                            el.level == 4 -> SandChatType.h4(textColor)
                                            else -> SandChatType.h5ToH6(textColor)
                                        }
                                    }
                                    SandRichInlineText(
                                        raw = el.text,
                                        style = hStyle,
                                        textColor = textColor,
                                        allAgents = allAgents,
                                        gatewayUrl = gatewayUrl,
                                        findQuery = findQuery,
                                        isActiveFindEntry = isActiveFindEntry,
                                        activeOccurrenceIndex = findHighlights.activeOccurrenceIndex,
                                        onClickBotChip = onClickBotChip,
                                        modifier = widthMod.padding(top = topGap)
                                    )
                                }
                                is ProseElement.BulletItem -> {
                                    Row(
                                        modifier = widthMod
                                            .padding(start = (el.indentLevel * 14).dp, top = topGap),
                                        verticalAlignment = Alignment.Top
                                    ) {
                                        Box(
                                            modifier = Modifier
                                                .padding(top = if (compact) 7.dp else 8.dp, end = 9.dp)
                                                .size(5.dp)
                                                .clip(CircleShape)
                                                .background(sand.textTertiary)
                                        )
                                        SandRichInlineText(
                                            raw = el.text,
                                            style = bodyStyle,
                                            textColor = textColor,
                                            allAgents = allAgents,
                                            gatewayUrl = gatewayUrl,
                                            findQuery = findQuery,
                                            isActiveFindEntry = isActiveFindEntry,
                                            activeOccurrenceIndex = findHighlights.activeOccurrenceIndex,
                                            onClickBotChip = onClickBotChip,
                                            modifier = Modifier.weight(1f, fill = !wrapContentWidth)
                                        )
                                    }
                                }
                                is ProseElement.OrderedItem -> {
                                    Row(
                                        modifier = widthMod
                                            .padding(start = (el.indentLevel * 14).dp, top = topGap),
                                        verticalAlignment = Alignment.Top
                                    ) {
                                        Text(
                                            text = el.marker,
                                            style = bodyStyle.copy(
                                                color = sand.textTertiary,
                                                fontSize = if (compact) 13.5.sp else 15.sp,
                                                fontFeatureSettings = "tnum"
                                            ),
                                            modifier = Modifier.padding(end = 8.dp)
                                        )
                                        SandRichInlineText(
                                            raw = el.text,
                                            style = bodyStyle,
                                            textColor = textColor,
                                            allAgents = allAgents,
                                            gatewayUrl = gatewayUrl,
                                            findQuery = findQuery,
                                            isActiveFindEntry = isActiveFindEntry,
                                            activeOccurrenceIndex = findHighlights.activeOccurrenceIndex,
                                            onClickBotChip = onClickBotChip,
                                            modifier = Modifier.weight(1f, fill = !wrapContentWidth)
                                        )
                                    }
                                }
                                is ProseElement.Paragraph -> {
                                    SandRichInlineText(
                                        raw = el.text,
                                        style = bodyStyle,
                                        textColor = textColor,
                                        allAgents = allAgents,
                                        gatewayUrl = gatewayUrl,
                                        findQuery = findQuery,
                                        isActiveFindEntry = isActiveFindEntry,
                                        activeOccurrenceIndex = findHighlights.activeOccurrenceIndex,
                                        onClickBotChip = onClickBotChip,
                                        modifier = widthMod.padding(top = topGap)
                                    )
                                }
                            }
                        }
                    }
                }

                is MarkdownBlock.CodeBlock -> {
                    if (block.isClosed && block.lang.equals("mermaid", ignoreCase = true) && block.code.isNotBlank()) {
                        MermaidDiagramCard(code = block.code)
                    } else {
                        CodeBlockCard(
                            lang = block.lang,
                            code = block.code,
                            findQuery = findQuery,
                            isActiveFindEntry = isActiveFindEntry,
                            activeOccurrenceIndex = findHighlights.activeOccurrenceIndex
                        )
                    }
                }

                is MarkdownBlock.Table -> {
                    StandaloneTableCard(
                        table = block,
                        textColor = textColor,
                        allAgents = allAgents,
                        gatewayUrl = gatewayUrl,
                        onClickBotChip = onClickBotChip,
                        findQuery = findQuery,
                        isActiveFindEntry = isActiveFindEntry,
                        activeOccurrenceIndex = findHighlights.activeOccurrenceIndex
                    )
                }

                is MarkdownBlock.Blockquote -> {
                    BlockquoteCard(
                        lines = block.lines,
                        textColor = textColor,
                        allAgents = allAgents,
                        gatewayUrl = gatewayUrl,
                        findQuery = findQuery,
                        isActiveFindEntry = isActiveFindEntry,
                        activeOccurrenceIndex = findHighlights.activeOccurrenceIndex,
                        onClickBotChip = onClickBotChip
                    )
                }

                is MarkdownBlock.TaskList -> {
                    TaskListCard(
                        items = block.items,
                        textColor = textColor,
                        allAgents = allAgents,
                        gatewayUrl = gatewayUrl,
                        findQuery = findQuery,
                        isActiveFindEntry = isActiveFindEntry,
                        activeOccurrenceIndex = findHighlights.activeOccurrenceIndex,
                        onClickBotChip = onClickBotChip
                    )
                }

                is MarkdownBlock.MathBlock -> {
                    DisplayMathCard(expression = block.expression, textColor = textColor)
                }

                is MarkdownBlock.ThinkingBlock -> {
                    // Internal thinking blocks are suppressed from user-facing chat bubbles.
                }

                is MarkdownBlock.ThematicBreak -> {
                    HorizontalDivider(
                        thickness = RokBotSize.divider,
                        color = sand.strokeSoft,
                        modifier = Modifier.padding(vertical = 2.dp)
                    )
                }
            }
        }
    }
}

internal data class MentionTarget(
    val id: String,
    val display: String,
    val agent: AgentSummary?,
    val isEveryone: Boolean
)

@Immutable
internal data class LinkFaviconTarget(
    val id: String,
    val url: String,
    val linkedAgentId: String? = null,
    val isInAppDeepLink: Boolean = false,
    val pluginIconName: String? = null,
    val fileName: String? = null,
    val host: String = "",
    val origin: String = ""
)

private val INLINE_FILE_LINK_EXTS = setOf(
    "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "csv", "tsv",
    "json", "jsonl", "md", "markdown", "txt", "log", "zip", "tar", "gz",
    "html", "htm", "xml", "yaml", "yml", "py", "kt", "ts", "js",
    "mp3", "wav", "m4a", "mp4", "mov", "png", "jpg", "jpeg", "webp"
)

internal fun buildLinkFaviconTarget(
    id: String,
    rawUrl: String,
    activePluginDeepLinks: List<ActivePluginDeepLinkRule> = emptyList()
): LinkFaviconTarget {
    val cleanUrl = rawUrl.trim()
    val linkedAgentId = extractAgentIdFromDeepLink(cleanUrl)
    if (linkedAgentId != null) {
        return LinkFaviconTarget(id = id, url = cleanUrl, linkedAgentId = linkedAgentId)
    }
    val inApp = isInAppDeepLinkUrl(cleanUrl)
    if (inApp) {
        val matched = resolveActivePluginDeepLink(cleanUrl, activePluginDeepLinks)
        return LinkFaviconTarget(
            id = id,
            url = cleanUrl,
            isInAppDeepLink = true,
            pluginIconName = matched?.rule?.icon
        )
    }
    val pathNoQuery = cleanUrl.substringBefore('?').substringBefore('#')
    val lastSeg = pathNoQuery.substringAfterLast('/', "")
    val ext = lastSeg.substringAfterLast('.', "").lowercase(java.util.Locale.US)
    if (lastSeg.isNotBlank() && ext in INLINE_FILE_LINK_EXTS) {
        return LinkFaviconTarget(id = id, url = cleanUrl, fileName = lastSeg)
    }
    val parsed = runCatching { java.net.URI(cleanUrl) }.getOrNull()
    val scheme = parsed?.scheme?.lowercase(java.util.Locale.US).orEmpty()
    val authority = parsed?.rawAuthority.orEmpty()
    val host = parsed?.host?.removePrefix("www.").orEmpty()
    val origin = if ((scheme == "http" || scheme == "https") && authority.isNotBlank()) {
        "$scheme://$authority"
    } else ""
    return LinkFaviconTarget(id = id, url = cleanUrl, host = host, origin = origin)
}

internal data class SkillChipIconTarget(
    val id: String,
    val url: String,
    val target: SkillLinkTarget
)

internal data class CachedInlineRichEntry(
    val source: String,
    val template: AnnotatedString,
    val mentions: Map<String, MentionTarget>,
    val favicons: Map<String, LinkFaviconTarget>,
    val skillIcons: Map<String, SkillChipIconTarget>
)

internal val plainInlineAnnotatedCache = object : LruCache<String, Pair<String, AnnotatedString>>(1024) {}
internal val richInlineAnnotatedCache = object : LruCache<String, CachedInlineRichEntry>(1024) {}

internal fun computeInlineMentionLookupDigest(lookup: AgentMentionLookup): Int {
    if (lookup.mentionDigest != 0) return lookup.mentionDigest
    if (lookup.sortedByNameLen.isEmpty() && lookup.byId.isEmpty()) return 0
    var h = lookup.sortedByNameLen.size * 31 + lookup.byId.size
    for (a in lookup.sortedByNameLen) {
        h = 31 * h + a.id.hashCode()
        h = 31 * h + a.name.hashCode()
        h = 31 * h + a.avatarColor.hashCode()
    }
    return h
}

internal fun computePluginDeepLinksDigest(rules: List<ActivePluginDeepLinkRule>): Int {
    if (rules.isEmpty()) return 0
    var h = rules.size
    for (r in rules) {
        h = 31 * h + r.pluginId.hashCode()
        h = 31 * h + r.pathPrefix.hashCode()
        h = 31 * h + (r.icon?.hashCode() ?: 0)
        h = 31 * h + r.titleZh.hashCode()
        h = 31 * h + r.titleEn.hashCode()
    }
    return h
}

internal fun isPlainInlineMarkdownCandidate(
    raw: String,
    findQuery: String,
    activePluginDeepLinks: List<ActivePluginDeepLinkRule>
): Boolean = findQuery.isEmpty() &&
    raw.length <= 4000 &&
    raw.indexOf('@') < 0 &&
    !raw.contains("://") &&
    !raw.contains("sand-") &&
    !raw.contains('[') &&
    !raw.contains("http") &&
    !raw.contains("/plugins/") &&
    !raw.contains("/plugin-ui/") &&
    !raw.contains("/local/plugins/") &&
    (activePluginDeepLinks.isEmpty() || raw.indexOf('/') < 0)

internal fun prewarmInlineMarkdownText(
    raw: String,
    textColor: Color,
    linkColor: Color,
    inlineCodeSize: androidx.compose.ui.unit.TextUnit,
    mentionLookup: AgentMentionLookup,
    isDark: Boolean,
    isUserBubble: Boolean,
    includeFavicons: Boolean,
    activePluginDeepLinks: List<ActivePluginDeepLinkRule>,
    isZh: Boolean
) {
    if (raw.isBlank() || raw.length > 4000) return
    if (isPlainInlineMarkdownCandidate(raw, "", activePluginDeepLinks)) {
        val plainKey = "${if (isDark) 1 else 0}|${if (isUserBubble) 1 else 0}|${textColor.value}|${inlineCodeSize.value}|${raw.length}:${raw.hashCode()}"
        val hit = synchronized(plainInlineAnnotatedCache) { plainInlineAnnotatedCache.get(plainKey) }
        if (hit != null && hit.first == raw) return
        val entry = buildOrGetCachedInlineRich(
            raw = raw,
            textColor = textColor,
            linkColor = linkColor,
            inlineCodeSize = inlineCodeSize,
            mentionLookup = mentionLookup,
            isDark = isDark,
            isUserBubble = isUserBubble,
            includeFavicons = false,
            activePluginDeepLinks = activePluginDeepLinks,
            isZh = isZh
        )
        if (entry.mentions.isEmpty() && entry.favicons.isEmpty() && entry.skillIcons.isEmpty()) {
            synchronized(plainInlineAnnotatedCache) { plainInlineAnnotatedCache.put(plainKey, raw to entry.template) }
        }
    } else {
        buildOrGetCachedInlineRich(
            raw = raw,
            textColor = textColor,
            linkColor = linkColor,
            inlineCodeSize = inlineCodeSize,
            mentionLookup = mentionLookup,
            isDark = isDark,
            isUserBubble = isUserBubble,
            includeFavicons = includeFavicons,
            activePluginDeepLinks = activePluginDeepLinks,
            isZh = isZh
        )
    }
}

internal fun buildOrGetCachedInlineRich(
    raw: String,
    textColor: Color,
    linkColor: Color,
    inlineCodeSize: androidx.compose.ui.unit.TextUnit,
    mentionLookup: AgentMentionLookup,
    isDark: Boolean,
    isUserBubble: Boolean,
    includeFavicons: Boolean,
    activePluginDeepLinks: List<ActivePluginDeepLinkRule>,
    isZh: Boolean
): CachedInlineRichEntry {
    val needsMentionLookup = raw.indexOf('@') >= 0 || raw.contains("://") || raw.contains("sand-")
    val needsPluginLookup = activePluginDeepLinks.isNotEmpty() && (raw.contains('/') || raw.contains("://"))
    val cacheKey = if (raw.length <= 4000) {
        val mDigest = if (needsMentionLookup) computeInlineMentionLookupDigest(mentionLookup) else 0
        val pDigest = if (needsPluginLookup) computePluginDeepLinksDigest(activePluginDeepLinks) else 0
        val flags = (if (isDark) 1 else 0) or
            (if (isUserBubble) 2 else 0) or
            (if (includeFavicons) 4 else 0) or
            (if (isZh) 8 else 0)
        "$flags|${textColor.value}|${linkColor.value}|${inlineCodeSize.value}|$mDigest|$pDigest|${raw.length}:${raw.hashCode()}"
    } else null

    if (cacheKey != null) {
        val hit = synchronized(richInlineAnnotatedCache) { richInlineAnnotatedCache.get(cacheKey) }
        if (hit != null && hit.source == raw) return hit
    }

    val localMentions = LinkedHashMap<String, MentionTarget>()
    val localFavicons = LinkedHashMap<String, LinkFaviconTarget>()
    val localSkillIcons = LinkedHashMap<String, SkillChipIconTarget>()
    val template = buildInlineAnnotatedString(
        raw = raw,
        textColor = textColor,
        linkColor = linkColor,
        inlineCodeSize = inlineCodeSize,
        mentionLookup = if (needsMentionLookup) mentionLookup else AgentMentionLookup.EMPTY,
        isDark = isDark,
        isUserBubble = isUserBubble,
        includeFavicons = includeFavicons,
        activePluginDeepLinks = if (needsPluginLookup) activePluginDeepLinks else emptyList(),
        isZh = isZh,
        outTargets = localMentions,
        outFavicons = localFavicons,
        outSkillIcons = localSkillIcons,
        onOpenUrl = {},
        onClickBotChip = null
    )
    val entry = CachedInlineRichEntry(
        source = raw,
        template = template,
        mentions = if (localMentions.isEmpty()) emptyMap() else localMentions,
        favicons = if (localFavicons.isEmpty()) emptyMap() else localFavicons,
        skillIcons = if (localSkillIcons.isEmpty()) emptyMap() else localSkillIcons
    )
    if (cacheKey != null) {
        synchronized(richInlineAnnotatedCache) { richInlineAnnotatedCache.put(cacheKey, entry) }
    }
    return entry
}

internal fun rebindInlineLinkListeners(
    template: AnnotatedString,
    mentionLookup: AgentMentionLookup,
    onOpenUrl: (String) -> Unit,
    onClickBotChip: ((AgentSummary) -> Unit)?
): AnnotatedString {
    val links = template.getLinkAnnotations(0, template.length)
    if (links.isEmpty()) return template
    val builder = AnnotatedString.Builder(template.text)
    for (range in template.spanStyles) {
        builder.addStyle(range.item, range.start, range.end)
    }
    for (range in template.paragraphStyles) {
        builder.addStyle(range.item, range.start, range.end)
    }
    for (sa in template.getStringAnnotations(0, template.length)) {
        builder.addStringAnnotation(sa.tag, sa.item, sa.start, sa.end)
    }
    for (la in links) {
        when (val item = la.item) {
            is LinkAnnotation.Url -> {
                val url = item.url
                builder.addLink(
                    LinkAnnotation.Url(
                        url = url,
                        styles = item.styles,
                        linkInteractionListener = { onOpenUrl(url) }
                    ),
                    la.start,
                    la.end
                )
            }
            is LinkAnnotation.Clickable -> {
                val tag = item.tag
                builder.addLink(
                    LinkAnnotation.Clickable(
                        tag = tag,
                        styles = item.styles,
                        linkInteractionListener = {
                            when {
                                tag.startsWith("bot:") -> {
                                    val botId = tag.removePrefix("bot:")
                                    val bot = mentionLookup.findById(botId)?.toSummary()
                                        ?: AgentSummary(id = botId, name = botId)
                                    if (onClickBotChip != null) {
                                        onClickBotChip.invoke(bot)
                                    } else {
                                        onOpenUrl("rokbot-local://agent/${Uri.encode(botId)}")
                                    }
                                }
                                tag.startsWith("skill:") -> {
                                    onOpenUrl(tag.removePrefix("skill:"))
                                }
                                else -> onOpenUrl(tag)
                            }
                        }
                    ),
                    la.start,
                    la.end
                )
            }
        }
    }
    return builder.toAnnotatedString()
}

internal fun Char.isAsciiAlnum(): Boolean =
    (this in 'a'..'z') || (this in 'A'..'Z') || (this in '0'..'9')

/**
 * Renders inline Markdown + lightweight 15.dp avatar + \u2060 + medium-weight Bot mentions
 * (stripping leading `@` on resolved mentions, no heavy bordered pill box) + inline skill chips
 * (`sand-workflow:` / `sand-skill:`) + 18.dp link favicons + clickable Markdown links with
 * long-press action sheets + plain 0.93x inline code + inline math + find-in-chat highlights.
 */
@Composable
fun SandRichInlineText(
    raw: String,
    style: TextStyle,
    textColor: Color,
    allAgents: List<AgentSummary> = emptyList(),
    gatewayUrl: String? = null,
    findQuery: String = "",
    isActiveFindEntry: Boolean = false,
    activeOccurrenceIndex: Int = 0,
    onClickBotChip: ((AgentSummary) -> Unit)? = null,
    isUserBubble: Boolean = false,
    includeFavicons: Boolean = true,
    modifier: Modifier = Modifier
) {
    val colors = RokBotPalette
    val sand = RokBotSandTokens
    val context = LocalContext.current
    val view = LocalView.current
    val inAppLinkHandler = LocalInAppLinkHandler.current
    val activePluginDeepLinks = LocalActivePluginDeepLinks.current
    val linkLongPressHandler = LocalLinkLongPressHandler.current
    val suppressBubbleLongPress = LocalSuppressBubbleLongPress.current
    val currentInAppLinkHandler by rememberUpdatedState(inAppLinkHandler)
    val currentLinkLongPressHandler by rememberUpdatedState(linkLongPressHandler)
    val currentOnClickBotChip by rememberUpdatedState(onClickBotChip)
    val density = LocalDensity.current

    val textLayoutResultRef = remember { arrayOfNulls<TextLayoutResult>(1) }
    var longPressedLink by remember { mutableStateOf<MarkdownLinkTarget?>(null) }

    val linkColor = textColor
    val inlineCodeSize = (style.fontSize.value * 0.93f).sp
    val hoistedMentionLookup = LocalAgentMentionLookup.current
    val needsMentionOrLinkLookup = remember(raw) {
        raw.indexOf('@') >= 0 || raw.contains("://") || raw.contains("sand-")
    }
    val mentionLookup = if (needsMentionOrLinkLookup) {
        hoistedMentionLookup ?: remember(allAgents) { AgentMentionLookup.fromAgents(allAgents) }
    } else {
        AgentMentionLookup.EMPTY
    }

    val openExternalOrInApp: (String) -> Unit = remember(context) {
        { url ->
            val handledInApp = currentInAppLinkHandler?.invoke(url) == true
            if (!handledInApp) {
                val parsedUri = runCatching { Uri.parse(url) }.getOrNull()
                val opened = parsedUri != null && runCatching {
                    context.startActivity(
                        Intent(Intent.ACTION_VIEW, parsedUri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    )
                }.isSuccess
                if (!opened) {
                    Toast.makeText(
                        context,
                        if (java.util.Locale.getDefault().language.startsWith("zh")) "无法打开链接" else "Unable to open link",
                        Toast.LENGTH_SHORT
                    ).show()
                }
            }
        }
    }

    val clickBotChip: (AgentSummary) -> Unit = remember(context) {
        { bot ->
            val cb = currentOnClickBotChip
            if (cb != null) {
                cb(bot)
            } else {
                currentInAppLinkHandler?.invoke("rokbot-local://agent/${Uri.encode(bot.id)}")
            }
        }
    }

    val isZh = LocalIsChinese.current
    val canUsePlainInlineCache = remember(raw, findQuery, activePluginDeepLinks) {
        isPlainInlineMarkdownCandidate(raw, findQuery, activePluginDeepLinks)
    }
    val built = remember(
        raw, textColor, linkColor, inlineCodeSize, mentionLookup, colors.isDark,
        findQuery, isActiveFindEntry, activeOccurrenceIndex, isUserBubble, includeFavicons,
        activePluginDeepLinks, isZh, openExternalOrInApp, clickBotChip
    ) {
        if (canUsePlainInlineCache) {
            val plainKey = "${if (colors.isDark) 1 else 0}|${if (isUserBubble) 1 else 0}|${textColor.value}|${inlineCodeSize.value}|${raw.length}:${raw.hashCode()}"
            val cached = synchronized(plainInlineAnnotatedCache) { plainInlineAnnotatedCache.get(plainKey) }
            if (cached != null && cached.first == raw) {
                return@remember CachedInlineRichEntry(raw, cached.second, emptyMap(), emptyMap(), emptyMap())
            }
            val entry = buildOrGetCachedInlineRich(
                raw = raw,
                textColor = textColor,
                linkColor = linkColor,
                inlineCodeSize = inlineCodeSize,
                mentionLookup = mentionLookup,
                isDark = colors.isDark,
                isUserBubble = isUserBubble,
                includeFavicons = false,
                activePluginDeepLinks = activePluginDeepLinks,
                isZh = isZh
            )
            if (entry.mentions.isEmpty() && entry.favicons.isEmpty() && entry.skillIcons.isEmpty()) {
                synchronized(plainInlineAnnotatedCache) { plainInlineAnnotatedCache.put(plainKey, raw to entry.template) }
            }
            return@remember entry
        }
        val entry = buildOrGetCachedInlineRich(
            raw = raw,
            textColor = textColor,
            linkColor = linkColor,
            inlineCodeSize = inlineCodeSize,
            mentionLookup = mentionLookup,
            isDark = colors.isDark,
            isUserBubble = isUserBubble,
            includeFavicons = includeFavicons,
            activePluginDeepLinks = activePluginDeepLinks,
            isZh = isZh
        )
        val rebound = rebindInlineLinkListeners(
            template = entry.template,
            mentionLookup = mentionLookup,
            onOpenUrl = openExternalOrInApp,
            onClickBotChip = clickBotChip
        )
        val highlighted = if (findQuery.isNotEmpty()) {
            applyFindHighlights(rebound, findQuery, isActiveFindEntry, activeOccurrenceIndex)
        } else rebound
        if (highlighted === entry.template) entry else entry.copy(template = highlighted)
    }

    val annotated = built.template
    val mentionTargets = built.mentions
    val faviconTargets = built.favicons
    val skillIconTargets = built.skillIcons

    val inlineContent = remember(mentionTargets, faviconTargets, skillIconTargets, mentionLookup, gatewayUrl, colors.isDark, isUserBubble, textColor, density.density, density.fontScale) {
        if (mentionTargets.isEmpty() && faviconTargets.isEmpty() && skillIconTargets.isEmpty()) {
            return@remember emptyMap<String, InlineTextContent>()
        }
        val map = LinkedHashMap<String, InlineTextContent>()
        val avatarSideSp = with(density) { 15.dp.toSp() }
        mentionTargets.forEach { (key, target) ->
            map[key] = InlineTextContent(
                Placeholder(
                    width = avatarSideSp,
                    height = avatarSideSp,
                    placeholderVerticalAlign = PlaceholderVerticalAlign.Center
                )
            ) {
                InlineBotAvatarView(
                    target = target,
                    allAgents = allAgents,
                    gatewayUrl = gatewayUrl,
                    isUserBubble = isUserBubble,
                    bubbleTextColor = textColor,
                    onClick = {
                        target.agent?.let(clickBotChip)
                    }
                )
            }
        }
        val favWidthSp = with(density) { 23.dp.toSp() }
        val favHeightSp = with(density) { 18.dp.toSp() }
        faviconTargets.forEach { (key, fav) ->
            map[key] = InlineTextContent(
                Placeholder(
                    width = favWidthSp,
                    height = favHeightSp,
                    placeholderVerticalAlign = PlaceholderVerticalAlign.Center
                )
            ) {
                InlineLinkFaviconView(
                    fav = fav,
                    isUserBubble = isUserBubble,
                    bubbleTextColor = textColor,
                    mentionLookup = mentionLookup,
                    allAgents = allAgents,
                    gatewayUrl = gatewayUrl,
                    onClickBotChip = clickBotChip,
                    onOpenUrl = { openExternalOrInApp(fav.url) }
                )
            }
        }
        val skillWidthSp = with(density) { 18.dp.toSp() }
        val skillHeightSp = with(density) { 16.dp.toSp() }
        skillIconTargets.forEach { (key, skillTarget) ->
            map[key] = InlineTextContent(
                Placeholder(
                    width = skillWidthSp,
                    height = skillHeightSp,
                    placeholderVerticalAlign = PlaceholderVerticalAlign.Center
                )
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(end = 2.dp)
                        .clip(RoundedCornerShape(4.dp))
                        .background(
                            if (isUserBubble) textColor.copy(alpha = 0.16f)
                            else colors.bgSurface2
                        )
                        .clickable { openExternalOrInApp(skillTarget.url) },
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.Rounded.AutoAwesome,
                        contentDescription = null,
                        tint = if (isUserBubble) textColor else colors.textPrimary.copy(alpha = 0.8f),
                        modifier = Modifier.size(11.dp)
                    )
                }
            }
        }
        map
    }

    val hasLinkMeta = remember(annotated) {
        annotated.getStringAnnotations(ROK_LINK_META_TAG, 0, annotated.length).isNotEmpty()
    }
    val linkLongPressModifier = remember(annotated, hasLinkMeta, suppressBubbleLongPress) {
        if (!hasLinkMeta) {
            Modifier
        } else {
            Modifier.pointerInput(annotated) {
                awaitEachGesture {
                    val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                    val layout = textLayoutResultRef[0] ?: return@awaitEachGesture
                    val charOffset = layout.getOffsetForPosition(down.position).coerceIn(0, (annotated.length - 1).coerceAtLeast(0))
                    val hit = annotated.getStringAnnotations(ROK_LINK_META_TAG, charOffset, charOffset).firstOrNull()
                        ?: if (charOffset > 0) annotated.getStringAnnotations(ROK_LINK_META_TAG, charOffset - 1, charOffset - 1).firstOrNull() else null
                    val target = hit?.item?.let(::decodeLinkMeta) ?: return@awaitEachGesture
                    val touchSlop = viewConfiguration.touchSlop
                    val timeoutMs = viewConfiguration.longPressTimeoutMillis
                    var lifted = false
                    var movedTooFar = false
                    val timedOut = withTimeoutOrNull(timeoutMs) {
                        while (true) {
                            val event = awaitPointerEvent(PointerEventPass.Initial)
                            val ch = event.changes.firstOrNull { it.id == down.id }
                            if (ch == null || !ch.pressed) {
                                lifted = true
                                break
                            }
                            val dist = hypot(ch.position.x - down.position.x, ch.position.y - down.position.y)
                            if (dist > touchSlop) {
                                movedTooFar = true
                                break
                            }
                        }
                    } == null
                    if (timedOut && !lifted && !movedTooFar) {
                        suppressBubbleLongPress?.value = true
                        try {
                            RokBotHaptics.longPressTrigger(view)
                            val cb = currentLinkLongPressHandler
                            if (cb != null) {
                                cb(target)
                            } else {
                                longPressedLink = target
                            }
                            while (true) {
                                val event = awaitPointerEvent(PointerEventPass.Initial)
                                event.changes.forEach { it.consume() }
                                val ch = event.changes.firstOrNull { it.id == down.id }
                                if (ch == null || !ch.pressed) break
                            }
                        } finally {
                            suppressBubbleLongPress?.value = false
                        }
                    }
                }
            }
        }
    }

    Text(
        text = annotated,
        style = style,
        inlineContent = inlineContent,
        onTextLayout = { if (hasLinkMeta) textLayoutResultRef[0] = it },
        modifier = modifier.then(linkLongPressModifier)
    )

    val activeSheetLink = longPressedLink
    if (activeSheetLink != null) {
        MarkdownLinkActionSheet(
            target = activeSheetLink,
            onDismiss = { longPressedLink = null },
            onOpen = {
                longPressedLink = null
                openExternalOrInApp(activeSheetLink.url)
            }
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun MarkdownLinkActionSheet(
    target: MarkdownLinkTarget,
    onDismiss: () -> Unit,
    onOpen: () -> Unit
) {
    val colors = RokBotPalette
    val context = LocalContext.current
    val isZh = LocalIsChinese.current
    val copyText: (String, String) -> Unit = { value, msg ->
        val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
        cm?.setPrimaryClip(ClipData.newPlainText("RokBot", value))
        Toast.makeText(context, msg, Toast.LENGTH_SHORT).show()
        onDismiss()
    }
    val shareLink: () -> Unit = {
        runCatching {
            val sendIntent = Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_TEXT, target.url)
            }
            context.startActivity(
                Intent.createChooser(sendIntent, if (isZh) "分享链接" else "Share link")
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            )
        }
        onDismiss()
    }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = colors.bgCard,
        scrimColor = Color.Black.copy(alpha = 0.42f),
        shape = RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = 16.dp)
                .padding(bottom = 16.dp)
        ) {
            Text(
                text = target.label,
                color = colors.textPrimary,
                fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(horizontal = 4.dp)
            )
            Text(
                text = target.url,
                color = colors.textMuted,
                fontSize = 12.sp,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(start = 4.dp, end = 4.dp, top = 2.dp, bottom = 10.dp)
            )
            HorizontalDivider(thickness = RokBotSize.divider, color = colors.borderSubtle)
            Spacer(Modifier.height(4.dp))
            when (target.kind) {
                MarkdownLinkKind.WEB -> {
                    LinkSheetActionRow(Icons.Rounded.OpenInBrowser, tr("在浏览器中打开", "Open in browser"), onOpen)
                    LinkSheetActionRow(Icons.Rounded.Link, tr("复制链接", "Copy link")) {
                        copyText(target.url, if (isZh) "已复制链接" else "Link copied")
                    }
                    LinkSheetActionRow(Icons.Rounded.ContentCopy, tr("复制文字", "Copy text")) {
                        copyText(target.label, if (isZh) "已复制文字" else "Text copied")
                    }
                    LinkSheetActionRow(Icons.Rounded.Share, tr("分享链接", "Share link"), shareLink)
                }
                MarkdownLinkKind.SKILL -> {
                    LinkSheetActionRow(Icons.Rounded.AutoAwesome, tr("查看技能", "View skill"), onOpen)
                    LinkSheetActionRow(Icons.Rounded.ContentCopy, tr("复制技能名称", "Copy skill name")) {
                        copyText(target.label, if (isZh) "已复制技能名称" else "Skill name copied")
                    }
                    LinkSheetActionRow(Icons.Rounded.Link, tr("复制技能引用", "Copy skill reference")) {
                        copyText("[${target.label}](${target.url})", if (isZh) "已复制技能引用" else "Skill reference copied")
                    }
                }
                MarkdownLinkKind.BOT -> {
                    LinkSheetActionRow(Icons.Rounded.ChatBubbleOutline, tr("打开对话", "Open chat"), onOpen)
                    LinkSheetActionRow(Icons.Rounded.ContentCopy, tr("复制名称", "Copy name")) {
                        copyText(target.label, if (isZh) "已复制名称" else "Name copied")
                    }
                }
                MarkdownLinkKind.MESSAGE_JUMP -> {
                    LinkSheetActionRow(Icons.Rounded.Forum, tr("跳转到消息", "Jump to message"), onOpen)
                    LinkSheetActionRow(Icons.Rounded.Link, tr("复制引用", "Copy link")) {
                        copyText(target.url, if (isZh) "已复制引用" else "Reference copied")
                    }
                }
                MarkdownLinkKind.MAILTO_TEL, MarkdownLinkKind.IN_APP -> {
                    LinkSheetActionRow(Icons.Rounded.OpenInBrowser, tr("打开", "Open"), onOpen)
                    LinkSheetActionRow(Icons.Rounded.Link, tr("复制", "Copy")) {
                        copyText(target.url, if (isZh) "已复制" else "Copied")
                    }
                    LinkSheetActionRow(Icons.Rounded.Share, tr("分享", "Share"), shareLink)
                }
            }
        }
    }
}

@Composable
internal fun LinkSheetActionRow(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    label: String,
    onClick: () -> Unit
) {
    val colors = RokBotPalette
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 8.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Icon(icon, contentDescription = null, tint = colors.textPrimary, modifier = Modifier.size(20.dp))
        Spacer(Modifier.width(12.dp))
        Text(text = label, color = colors.textPrimary, fontSize = 15.sp, fontWeight = FontWeight.Medium)
    }
}

@Composable
internal fun InlineBotAvatarView(
    target: MentionTarget,
    allAgents: List<AgentSummary>,
    gatewayUrl: String?,
    isUserBubble: Boolean,
    bubbleTextColor: Color,
    onClick: () -> Unit
) {
    val colors = RokBotPalette
    val sand = RokBotSandTokens
    val hue = target.agent?.let { BotHues.forAgent(it, colors.isDark) }
    val chipInk = when {
        isUserBubble -> bubbleTextColor
        hue != null -> hue.strong
        else -> sand.blueAccent
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .then(if (target.agent != null) Modifier.clickable(onClick = onClick) else Modifier),
        contentAlignment = Alignment.Center
    ) {
        if (target.agent != null) {
            AgentAvatar(
                agent = target.agent,
                allAgents = allAgents,
                gatewayUrl = gatewayUrl,
                size = 15.dp,
                showRunningDot = false
            )
        } else {
            Box(
                modifier = Modifier
                    .size(15.dp)
                    .clip(CircleShape)
                    .background(chipInk.copy(alpha = 0.16f)),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = Icons.Rounded.Groups,
                    contentDescription = null,
                    tint = chipInk,
                    modifier = Modifier.size(10.dp)
                )
            }
        }
    }
}

internal object InlineFaviconCache {
    private const val MAX_ENTRIES = 128
    private const val NEGATIVE_TTL_MS = 5 * 60_000L
    private const val MAX_ICON_BYTES = 128 * 1024
    private const val MAX_HTML_BYTES = 128 * 1024
    private const val MAX_REDIRECTS = 5
    private const val CHROME_MOBILE_UA =
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Mobile Safari/537.36"

    private data class CacheEntry(
        val bitmap: ImageBitmap?,
        val savedAtMs: Long
    )

    private val lock = Any()
    private val cache = object : LinkedHashMap<String, CacheEntry>(MAX_ENTRIES, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, CacheEntry>?): Boolean =
            size > MAX_ENTRIES
    }
    private val inflight = java.util.concurrent.ConcurrentHashMap<String, kotlinx.coroutines.Deferred<ImageBitmap?>>()
    private val scope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.SupervisorJob() + kotlinx.coroutines.Dispatchers.IO)
    private val hostFallbackSemaphore = Semaphore(3)
    private val httpClient: okhttp3.OkHttpClient by lazy {
        okhttp3.OkHttpClient.Builder()
            .followRedirects(false)
            .connectTimeout(5, java.util.concurrent.TimeUnit.SECONDS)
            .readTimeout(5, java.util.concurrent.TimeUnit.SECONDS)
            .build()
    }

    private fun originKey(rawUrl: String): String {
        val uri = runCatching { java.net.URI.create(rawUrl.trim()) }.getOrNull() ?: return ""
        val scheme = uri.scheme?.lowercase().orEmpty()
        if (scheme != "http" && scheme != "https") return ""
        val authority = uri.authority ?: return ""
        if (authority.isBlank()) return ""
        return "$scheme://$authority"
    }

    private fun readFresh(origin: String): Pair<Boolean, ImageBitmap?> {
        if (origin.isBlank()) return false to null
        val now = System.currentTimeMillis()
        synchronized(lock) {
            val entry = cache[origin] ?: return false to null
            if (entry.bitmap == null && now - entry.savedAtMs > NEGATIVE_TTL_MS) {
                cache.remove(origin)
                return false to null
            }
            return true to entry.bitmap
        }
    }

    private fun put(origin: String, bitmap: ImageBitmap?) {
        if (origin.isBlank()) return
        synchronized(lock) {
            cache[origin] = CacheEntry(bitmap = bitmap, savedAtMs = System.currentTimeMillis())
        }
    }

    fun hasFreshEntry(origin: String): Boolean = readFresh(origin).first

    fun peek(origin: String): ImageBitmap? = readFresh(origin).second

    fun seedFromDataUrl(url: String, faviconDataUrl: String?) {
        if (faviconDataUrl.isNullOrBlank()) return
        val origin = originKey(url)
        if (origin.isBlank()) return
        if (readFresh(origin).second != null) return
        val decoded = FaviconDecoder.decodeDataUrlToBitmap(faviconDataUrl)?.asImageBitmap() ?: return
        put(origin, decoded)
    }

    suspend fun fetch(
        origin: String,
        pageUrl: String,
        hostFallback: (suspend (String) -> String?)? = null
    ): ImageBitmap? {
        if (origin.isBlank()) return null
        val (hit, cached) = readFresh(origin)
        if (hit) return cached

        // Fast-path: reuse any already-cached LinkPreviewCard favicon for this URL.
        val (_, lp) = LinkPreviewCache.get(pageUrl)
        lp?.faviconDataUrl?.let { favData ->
            val decoded = FaviconDecoder.decodeDataUrlToBitmap(favData)?.asImageBitmap()
            if (decoded != null) {
                put(origin, decoded)
                return decoded
            }
        }

        val deferred = inflight.computeIfAbsent(origin) {
            scope.async {
                try {
                    val bitmap =
                        downloadAndDecodeIcon("$origin/favicon.ico")
                            ?: fetchHeadCandidatesAndDecode(pageUrl)
                            ?: downloadAndDecodeIcon("$origin/apple-touch-icon.png")
                            ?: downloadAndDecodeIcon("$origin/favicon.png")
                            ?: fetchViaHostFallback(pageUrl, hostFallback)
                    put(origin, bitmap)
                    bitmap
                } catch (_: Throwable) {
                    put(origin, null)
                    null
                } finally {
                    inflight.remove(origin)
                }
            }
        }
        return deferred.await()
    }

    private suspend fun fetchViaHostFallback(
        pageUrl: String,
        hostFallback: (suspend (String) -> String?)?
    ): ImageBitmap? {
        if (hostFallback == null || !isSafePublicHttpUrl(pageUrl)) return null
        val raw = runCatching {
            hostFallbackSemaphore.withPermit {
                withTimeoutOrNull(8_000L) { hostFallback(pageUrl) }
            }
        }.getOrNull()?.trim().orEmpty()
        if (raw.isEmpty()) return null
        return when {
            raw.startsWith("data:", ignoreCase = true) ->
                FaviconDecoder.decodeDataUrlToBitmap(raw)?.asImageBitmap()
            raw.startsWith("http://", ignoreCase = true) || raw.startsWith("https://", ignoreCase = true) ->
                downloadAndDecodeIcon(raw)
            else -> null
        }
    }

    private fun isSafePublicHttpUrl(rawUrl: String): Boolean {
        val uri = runCatching { java.net.URI.create(rawUrl) }.getOrNull() ?: return false
        val scheme = uri.scheme?.lowercase().orEmpty()
        if (scheme != "http" && scheme != "https") return false
        if (!uri.userInfo.isNullOrEmpty()) return false
        val host = uri.host?.trim('[', ']')?.lowercase().orEmpty()
        if (host.isBlank() || host == "localhost" || host == "127.0.0.1" || host == "::1") return false
        if (host.startsWith("10.") || host.startsWith("192.168.") || host.startsWith("169.254.")) return false
        return true
    }

    private fun fetchBytesWithRedirects(
        startUrl: String,
        accept: String,
        maxBytes: Int
    ): Triple<String, String, ByteArray>? {
        var current = startUrl
        for (hop in 0..MAX_REDIRECTS) {
            if (!isSafePublicHttpUrl(current)) return null
            val req = okhttp3.Request.Builder()
                .url(current)
                .header("User-Agent", CHROME_MOBILE_UA)
                .header("Accept", accept)
                .header("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8")
                .get()
                .build()
            val result = runCatching {
                httpClient.newCall(req).execute().use { resp ->
                    if (resp.code in setOf(301, 302, 303, 307, 308)) {
                        val loc = resp.header("Location") ?: return@use null to null
                        val next = runCatching { java.net.URL(java.net.URL(current), loc).toString() }.getOrNull()
                        return@use next to null
                    }
                    if (!resp.isSuccessful) return@use null to null
                    val body = resp.body ?: return@use null to null
                    val ct = resp.header("Content-Type")?.lowercase().orEmpty()
                    val out = java.io.ByteArrayOutputStream()
                    val buf = ByteArray(4096)
                    body.byteStream().use { input ->
                        while (out.size() < maxBytes) {
                            val n = input.read(buf, 0, minOf(buf.size, maxBytes - out.size()))
                            if (n <= 0) break
                            out.write(buf, 0, n)
                        }
                    }
                    val bytes = out.toByteArray()
                    null to (if (bytes.isNotEmpty()) Triple(current, ct, bytes) else null)
                }
            }.getOrNull() ?: return null
            val redirectTarget = result.first
            val payload = result.second
            if (payload != null) return payload
            if (redirectTarget != null) {
                current = redirectTarget
                continue
            }
            return null
        }
        return null
    }

    private fun downloadAndDecodeIcon(rawUrl: String): ImageBitmap? {
        val hit = fetchBytesWithRedirects(
            startUrl = rawUrl,
            accept = "image/png,image/webp,image/jpeg,image/gif,image/x-icon,image/vnd.microsoft.icon,*/*;q=0.5",
            maxBytes = MAX_ICON_BYTES
        ) ?: return null
        val (_, ct, bytes) = hit
        if (ct.contains("svg") || ct.contains("text/html") || ct.contains("application/xhtml")) return null
        return FaviconDecoder.decodeFaviconToBitmap(bytes)?.asImageBitmap()
    }

    private fun fetchHeadCandidatesAndDecode(pageUrl: String): ImageBitmap? {
        val hit = fetchBytesWithRedirects(
            startUrl = pageUrl,
            accept = "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
            maxBytes = MAX_HTML_BYTES
        ) ?: return null
        val (finalUrl, ct, bytes) = hit
        if (ct.isNotBlank() && !ct.contains("html") && !ct.contains("xhtml")) return null
        val html = String(bytes, Charsets.UTF_8)
        val candidates = FaviconDecoder.extractHeadIconCandidates(html, finalUrl)
        for (candidate in candidates.take(4)) {
            if (candidate.equals("$finalUrl/favicon.ico", ignoreCase = true)) continue
            val decoded = downloadAndDecodeIcon(candidate)
            if (decoded != null) return decoded
        }
        return null
    }
}

@Composable
internal fun InlineLinkFaviconView(
    fav: LinkFaviconTarget,
    isUserBubble: Boolean,
    bubbleTextColor: Color,
    mentionLookup: AgentMentionLookup = AgentMentionLookup.EMPTY,
    allAgents: List<AgentSummary> = emptyList(),
    gatewayUrl: String? = null,
    onClickBotChip: ((AgentSummary) -> Unit)? = null,
    onOpenUrl: (() -> Unit)? = null
) {
    val colors = RokBotPalette
    val sand = RokBotSandTokens
    val cleanUrl = fav.url
    val linkedBot = remember(fav.linkedAgentId, mentionLookup) {
        fav.linkedAgentId?.let { id ->
            mentionLookup.findById(id)?.toSummary()
                ?: allAgents.find { it.id == id }
                ?: AgentSummary(id = id, name = id)
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .padding(end = 5.dp)
            .then(
                when {
                    linkedBot != null && onClickBotChip != null -> Modifier.clickable { onClickBotChip(linkedBot) }
                    onOpenUrl != null -> Modifier.clickable { onOpenUrl() }
                    else -> Modifier
                }
            ),
        contentAlignment = Alignment.CenterStart
    ) {
        when {
            linkedBot != null -> {
                AgentAvatar(
                    agent = linkedBot,
                    allAgents = allAgents,
                    gatewayUrl = gatewayUrl,
                    size = 15.dp,
                    showRunningDot = false
                )
            }
            fav.isInAppDeepLink -> {
                Box(
                    modifier = Modifier
                        .size(17.dp)
                        .clip(RoundedCornerShape(5.dp))
                        .background(if (isUserBubble) bubbleTextColor.copy(alpha = 0.18f) else sand.blueAccent.copy(alpha = 0.14f)),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = if (fav.pluginIconName != null) resolvePluginIcon(fav.pluginIconName) else Icons.Rounded.AutoAwesome,
                        contentDescription = null,
                        tint = if (isUserBubble) bubbleTextColor else sand.blueAccent,
                        modifier = Modifier.size(11.dp)
                    )
                }
            }
            fav.fileName != null -> {
                FileKindIcon(
                    fileName = fav.fileName,
                    size = 18.dp
                )
            }
            fav.host.isNotBlank() -> {
                val origin = fav.origin
                val hostFallback = LocalLinkFaviconFallbackFetcher.current
                val scrollingState = LocalChatListScrollingState.current
                var faviconBitmap by remember(origin) { mutableStateOf(InlineFaviconCache.peek(origin)) }
                LaunchedEffect(origin, cleanUrl, hostFallback) {
                    if (origin.isNotBlank() && faviconBitmap == null) {
                        val freshPeek = InlineFaviconCache.peek(origin)
                        if (freshPeek != null) {
                            faviconBitmap = freshPeek
                            return@LaunchedEffect
                        }
                        if (!InlineFaviconCache.hasFreshEntry(origin)) {
                            awaitChatScrollSettled(scrollingState, settleMs = 120L)
                            faviconBitmap = InlineFaviconCache.fetch(origin, cleanUrl, hostFallback)
                        }
                    }
                }
                val bmp = faviconBitmap
                Box(
                    modifier = Modifier
                        .size(18.dp)
                        .clip(RoundedCornerShape(4.dp)),
                    contentAlignment = Alignment.Center
                ) {
                    if (bmp != null) {
                        Image(
                            bitmap = bmp,
                            contentDescription = null,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier
                                .fillMaxSize()
                                .clip(RoundedCornerShape(4.dp))
                        )
                    } else {
                        Icon(
                            imageVector = Icons.Rounded.Language,
                            contentDescription = null,
                            tint = if (isUserBubble) bubbleTextColor.copy(alpha = 0.80f) else sand.textTertiary,
                            modifier = Modifier.size(16.dp)
                        )
                    }
                }
            }
            else -> {
                Box(
                    modifier = Modifier
                        .size(17.dp)
                        .clip(RoundedCornerShape(4.dp))
                        .background(if (isUserBubble) bubbleTextColor.copy(alpha = 0.16f) else colors.bgSurface2),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Language,
                        contentDescription = null,
                        tint = if (isUserBubble) bubbleTextColor else colors.textMuted,
                        modifier = Modifier.size(11.dp)
                    )
                }
            }
        }
    }
}

/**
 * Recursive inline Markdown parser supporting nested `**bold *italic* \`code\` [link](url)**`,
 * `__bold__`, `*italic*`, `_italic_`, `~~strike~~`, `` `code` ``, `$math$`,
 * `[label](url)` + bare URLs with `18.dp` favicons, and `@bot` mentions with email-safe `![a-zA-Z0-9]` boundary.
 */
internal fun buildInlineAnnotatedString(
    raw: String,
    textColor: Color,
    linkColor: Color,
    inlineCodeSize: androidx.compose.ui.unit.TextUnit,
    allAgents: List<AgentSummary>,
    isDark: Boolean = false,
    isUserBubble: Boolean = false,
    includeFavicons: Boolean = false,
    activePluginDeepLinks: List<ActivePluginDeepLinkRule> = emptyList(),
    isZh: Boolean = false,
    outTargets: MutableMap<String, MentionTarget>,
    outFavicons: MutableMap<String, LinkFaviconTarget> = LinkedHashMap(),
    outSkillIcons: MutableMap<String, SkillChipIconTarget> = LinkedHashMap(),
    onOpenUrl: (String) -> Unit,
    onClickBotChip: ((AgentSummary) -> Unit)? = null
): AnnotatedString {
    val needsLookup = raw.indexOf('@') >= 0 || raw.contains("://") || raw.contains("sand-")
    val lookup = if (needsLookup) AgentMentionLookup.fromAgents(allAgents) else AgentMentionLookup.EMPTY
    return buildInlineAnnotatedString(
        raw = raw,
        textColor = textColor,
        linkColor = linkColor,
        inlineCodeSize = inlineCodeSize,
        mentionLookup = lookup,
        isDark = isDark,
        isUserBubble = isUserBubble,
        includeFavicons = includeFavicons,
        activePluginDeepLinks = activePluginDeepLinks,
        isZh = isZh,
        outTargets = outTargets,
        outFavicons = outFavicons,
        outSkillIcons = outSkillIcons,
        onOpenUrl = onOpenUrl,
        onClickBotChip = onClickBotChip
    )
}

