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


internal fun buildInlineAnnotatedString(
    raw: String,
    textColor: Color,
    linkColor: Color,
    inlineCodeSize: androidx.compose.ui.unit.TextUnit,
    mentionLookup: AgentMentionLookup,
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
): AnnotatedString = buildAnnotatedString {
    val hasAt = raw.indexOf('@') >= 0
    val sortedAgentsByNameLen = if (hasAt) mentionLookup.sortedByNameLen else emptyList()

    var mentionCounter = 0
    var faviconCounter = 0
    var skillCounter = 0

    fun findClosingDelim(src: String, start: Int, end: Int, delim: String, requireWordBoundary: Boolean = false): Int {
        var idx = start
        while (idx <= end - delim.length) {
            if (src[idx] == '\\' && idx + 1 < end) {
                idx += 2
                continue
            }
            if (src[idx] == '`') {
                val codeEnd = src.indexOf('`', idx + 1)
                if (codeEnd in (idx + 1) until end) {
                    idx = codeEnd + 1
                    continue
                }
            }
            if (src.startsWith(delim, idx) && idx > start) {
                if (delim.length == 1 && idx + 1 < end && src[idx + 1] == delim[0]) {
                    idx += 2
                    continue
                }
                val prev = src[idx - 1]
                if (!prev.isWhitespace()) {
                    if (!requireWordBoundary || idx + delim.length >= end || !src[idx + delim.length].isLetterOrDigit()) {
                        return idx
                    }
                }
            }
            idx++
        }
        return -1
    }

    fun parseRange(start: Int, end: Int, baseStyle: SpanStyle, allowLinksAndFavicons: Boolean = true) {
        val rangeHasAt = hasAt && raw.indexOf('@', start).let { it in start until end }
        var i = start
        var runStart = -1

        fun flushPlain(upto: Int) {
            if (runStart >= 0 && upto > runStart) {
                withStyle(baseStyle) {
                    append(raw, runStart, upto)
                }
                runStart = -1
            }
        }

        while (i < end) {
            // 0. Escaped punctuation
            if (raw[i] == '\\' && i + 1 < end && raw[i + 1] in "*_`~[]()\\$") {
                flushPlain(i)
                withStyle(baseStyle) { append(raw[i + 1]) }
                i += 2
                continue
            }

            // 1. Markdown Link [label](url)
            if (allowLinksAndFavicons && raw[i] == '[') {
                val lm = MD_LINK_REGEX.matchAt(raw, i)
                val candidateUrl = lm?.groupValues?.getOrNull(2)
                val isValidMatchedUrl = candidateUrl != null &&
                    (!candidateUrl.startsWith("/") || isHostRelativeUrl(candidateUrl))
                if (lm != null && isValidMatchedUrl && lm.range.last < end) {
                    flushPlain(i)
                    val label = lm.groupValues[1]
                    val url = candidateUrl!!
                    val linkedAgentId = extractAgentIdFromDeepLink(url)
                    if (linkedAgentId != null) {
                        val cleanLabel = label.trim()
                        val resolvedBot = mentionLookup.findById(linkedAgentId)?.toSummary()
                            ?: (if (cleanLabel.isNotBlank()) mentionLookup.byNameLower[cleanLabel.lowercase()]?.toSummary() else null)
                            ?: AgentSummary(id = linkedAgentId, name = cleanLabel.ifBlank { linkedAgentId })
                        val key = "bot_link_${mentionCounter++}"
                        val inkColor = if (isUserBubble) textColor else BotHues.forAgent(resolvedBot, isDark).strong
                        outTargets[key] = MentionTarget(key, resolvedBot.name, resolvedBot, isEveryone = false)
                        val metaIdx = pushStringAnnotation(ROK_LINK_META_TAG, encodeLinkMeta(MarkdownLinkKind.BOT, url, cleanLabel.ifBlank { resolvedBot.name }))
                        appendInlineContent(id = key, alternateText = "\uFFFD")
                        append('\u2060')
                        withLink(
                            LinkAnnotation.Clickable(
                                tag = "bot:${resolvedBot.id}",
                                styles = TextLinkStyles(
                                    style = baseStyle.merge(
                                        SpanStyle(
                                            color = inkColor,
                                            fontWeight = FontWeight.Medium
                                        )
                                    )
                                ),
                                linkInteractionListener = {
                                    if (onClickBotChip != null) {
                                        onClickBotChip.invoke(resolvedBot)
                                    } else {
                                        onOpenUrl(url)
                                    }
                                }
                            )
                        ) {
                            val labelStart = lm.range.first + 1
                            val labelEnd = labelStart + label.length
                            parseRange(
                                start = labelStart,
                                end = labelEnd,
                                baseStyle = baseStyle.merge(SpanStyle(color = inkColor, fontWeight = FontWeight.Medium)),
                                allowLinksAndFavicons = false
                            )
                        }
                        pop(metaIdx)
                        i = lm.range.last + 1
                        continue
                    }
                    val skillTarget = extractSkillLinkTarget(url)
                    if (skillTarget != null) {
                        val cleanLabel = label.trim().ifBlank { skillTarget.skillId }
                        val skillKey = "skill_chip_${skillCounter++}"
                        val skillBg = if (isUserBubble) textColor.copy(alpha = 0.16f) else Color(if (isDark) 0x33FFFFFF else 0x14000000)
                        val skillInk = textColor
                        outSkillIcons[skillKey] = SkillChipIconTarget(skillKey, url, skillTarget)
                        val metaIdx = pushStringAnnotation(ROK_LINK_META_TAG, encodeLinkMeta(MarkdownLinkKind.SKILL, url, cleanLabel))
                        appendInlineContent(id = skillKey, alternateText = "\uFFFD")
                        append('\u2060')
                        withLink(
                            LinkAnnotation.Clickable(
                                tag = "skill:$url",
                                styles = TextLinkStyles(
                                    style = baseStyle.merge(
                                        SpanStyle(
                                            color = skillInk,
                                            background = skillBg,
                                            fontWeight = FontWeight.Medium
                                        )
                                    )
                                ),
                                linkInteractionListener = { onOpenUrl(url) }
                            )
                        ) {
                            val labelStart = lm.range.first + 1
                            val labelEnd = labelStart + label.length
                            parseRange(
                                start = labelStart,
                                end = labelEnd,
                                baseStyle = baseStyle.merge(
                                    SpanStyle(
                                        color = skillInk,
                                        background = skillBg,
                                        fontWeight = FontWeight.Medium
                                    )
                                ),
                                allowLinksAndFavicons = false
                            )
                        }
                        pop(metaIdx)
                        i = lm.range.last + 1
                        continue
                    }
                    // Plugin-scoped links are hot-pluggable: render clickable ONLY when declared/active in pluginRuntime;
                    // otherwise gracefully degrade to clean non-clickable plain text without raw markdown syntax.
                    if (isPluginScopedUrl(url) && resolveActivePluginDeepLink(url, activePluginDeepLinks) == null) {
                        val labelStart = lm.range.first + 1
                        val labelEnd = labelStart + label.length
                        parseRange(
                            start = labelStart,
                            end = labelEnd,
                            baseStyle = baseStyle,
                            allowLinksAndFavicons = false
                        )
                        i = lm.range.last + 1
                        continue
                    }
                    val isMailtoTel = isMailtoOrTelUrl(url)
                    val isMsgJump = extractSandMessageId(url) != null
                    val metaKind = classifyMarkdownLinkKind(url)
                    val metaIdx = pushStringAnnotation(ROK_LINK_META_TAG, encodeLinkMeta(metaKind, url, label.trim().ifBlank { url }))
                    if (includeFavicons && !isMailtoTel && !isMsgJump) {
                        val favKey = "link_fav_${faviconCounter++}"
                        outFavicons[favKey] = buildLinkFaviconTarget(favKey, url, activePluginDeepLinks)
                        appendInlineContent(id = favKey, alternateText = "\uFFFD")
                        append('\u2060')
                    }
                    withLink(
                        LinkAnnotation.Url(
                            url = url,
                            styles = TextLinkStyles(
                                style = baseStyle.merge(
                                    SpanStyle(
                                        color = linkColor,
                                        fontWeight = FontWeight.Medium,
                                        textDecoration = TextDecoration.Underline
                                    )
                                )
                            ),
                            linkInteractionListener = { onOpenUrl(url) }
                        )
                    ) {
                        val labelStart = lm.range.first + 1
                        val labelEnd = labelStart + label.length
                        parseRange(
                            start = labelStart,
                            end = labelEnd,
                            baseStyle = baseStyle.merge(
                                SpanStyle(
                                    color = linkColor,
                                    fontWeight = FontWeight.Medium,
                                    textDecoration = TextDecoration.Underline
                                )
                            ),
                            allowLinksAndFavicons = false
                        )
                    }
                    pop(metaIdx)
                    i = lm.range.last + 1
                    continue
                }
            }

            // 1.5 Bare URL (https://, http://, rokbot://, rokbot://, rokbot-local://, sand://, canvas://, sand-workflow:, sand-skill:, sand-msg:)
            if (allowLinksAndFavicons &&
                (raw[i] == 'h' || raw[i] == 'g' || raw[i] == 'r' || raw[i] == 's' || raw[i] == 'c' ||
                    raw[i] == 'H' || raw[i] == 'G' || raw[i] == 'R' || raw[i] == 'S' || raw[i] == 'C') &&
                (i == 0 || !raw[i - 1].isLetterOrDigit())
            ) {
                val bare = BARE_URL_REGEX.matchAt(raw, i)
                if (bare != null && bare.range.first < end) {
                    val bounded = bare.value.take((end - i).coerceAtLeast(0))
                    val url = trimBareUrlPunctuation(bounded)
                    if (url.isNotEmpty()) {
                        flushPlain(i)
                        val linkedAgentId = extractAgentIdFromDeepLink(url)
                        if (linkedAgentId != null) {
                            val resolvedBot = mentionLookup.findById(linkedAgentId)?.toSummary()
                                ?: AgentSummary(id = linkedAgentId, name = linkedAgentId)
                            val key = "bot_link_${mentionCounter++}"
                            val inkColor = if (isUserBubble) textColor else BotHues.forAgent(resolvedBot, isDark).strong
                            outTargets[key] = MentionTarget(key, resolvedBot.name, resolvedBot, isEveryone = false)
                            val metaIdx = pushStringAnnotation(ROK_LINK_META_TAG, encodeLinkMeta(MarkdownLinkKind.BOT, url, resolvedBot.name))
                            appendInlineContent(id = key, alternateText = "\uFFFD")
                            append('\u2060')
                            withLink(
                                LinkAnnotation.Clickable(
                                    tag = "bot:${resolvedBot.id}",
                                    styles = TextLinkStyles(
                                        style = baseStyle.merge(
                                            SpanStyle(
                                                color = inkColor,
                                                fontWeight = FontWeight.Medium
                                            )
                                        )
                                    ),
                                    linkInteractionListener = {
                                        if (onClickBotChip != null) {
                                            onClickBotChip.invoke(resolvedBot)
                                        } else {
                                            onOpenUrl(url)
                                        }
                                    }
                                )
                            ) {
                                withStyle(baseStyle.merge(SpanStyle(color = inkColor, fontWeight = FontWeight.Medium))) {
                                    append(resolvedBot.name)
                                }
                            }
                            pop(metaIdx)
                            i += url.length
                            continue
                        }
                        val skillTarget = extractSkillLinkTarget(url)
                        if (skillTarget != null) {
                            val skillKey = "skill_chip_${skillCounter++}"
                            val skillBg = if (isUserBubble) textColor.copy(alpha = 0.16f) else Color(if (isDark) 0x33FFFFFF else 0x14000000)
                            val skillInk = textColor
                            outSkillIcons[skillKey] = SkillChipIconTarget(skillKey, url, skillTarget)
                            val metaIdx = pushStringAnnotation(ROK_LINK_META_TAG, encodeLinkMeta(MarkdownLinkKind.SKILL, url, skillTarget.skillId))
                            appendInlineContent(id = skillKey, alternateText = "\uFFFD")
                            append('\u2060')
                            withLink(
                                LinkAnnotation.Clickable(
                                    tag = "skill:$url",
                                    styles = TextLinkStyles(
                                        style = baseStyle.merge(
                                            SpanStyle(
                                                color = skillInk,
                                                background = skillBg,
                                                fontWeight = FontWeight.Medium
                                            )
                                        )
                                    ),
                                    linkInteractionListener = { onOpenUrl(url) }
                                )
                            ) {
                                withStyle(baseStyle.merge(SpanStyle(color = skillInk, background = skillBg, fontWeight = FontWeight.Medium))) {
                                    append(skillTarget.skillId)
                                }
                            }
                            pop(metaIdx)
                            i += url.length
                            continue
                        }
                        if (isPluginScopedUrl(url) && resolveActivePluginDeepLink(url, activePluginDeepLinks) == null) {
                            withStyle(baseStyle) {
                                append(url)
                            }
                            i += url.length
                            continue
                        }
                        val isMsgJump = extractSandMessageId(url) != null
                        val metaIdx = pushStringAnnotation(ROK_LINK_META_TAG, encodeLinkMeta(classifyMarkdownLinkKind(url), url, url))
                        if (includeFavicons && !isMsgJump) {
                            val favKey = "link_fav_${faviconCounter++}"
                            outFavicons[favKey] = buildLinkFaviconTarget(favKey, url, activePluginDeepLinks)
                            appendInlineContent(id = favKey, alternateText = "\uFFFD")
                            append('\u2060')
                        }
                        withLink(
                            LinkAnnotation.Url(
                                url = url,
                                styles = TextLinkStyles(
                                    style = baseStyle.merge(
                                        SpanStyle(
                                            color = linkColor,
                                            fontWeight = FontWeight.Medium,
                                            textDecoration = TextDecoration.Underline
                                        )
                                    )
                                ),
                                linkInteractionListener = { onOpenUrl(url) }
                            )
                        ) {
                            withStyle(
                                baseStyle.merge(
                                    SpanStyle(
                                        color = linkColor,
                                        fontWeight = FontWeight.Medium,
                                        textDecoration = TextDecoration.Underline
                                    )
                                )
                            ) {
                                append(url)
                            }
                        }
                        pop(metaIdx)
                        i += url.length
                        continue
                    }
                }
            }

            // 2. Bold **...** or __...__ (FontWeight.SemiBold, recursive inner spans)
            if ((raw.startsWith("**", i) || raw.startsWith("__", i)) && i + 2 < end) {
                val delim = raw.substring(i, i + 2)
                if (!raw[i + 2].isWhitespace()) {
                    val close = findClosingDelim(raw, i + 2, end, delim, requireWordBoundary = delim == "__")
                    if (close > i + 2) {
                        flushPlain(i)
                        parseRange(
                            start = i + 2,
                            end = close,
                            baseStyle = baseStyle.merge(SpanStyle(fontWeight = FontWeight.SemiBold, color = baseStyle.color)),
                            allowLinksAndFavicons = allowLinksAndFavicons
                        )
                        i = close + 2
                        continue
                    }
                }
            }

            // 3. Strikethrough ~~...~~ (recursive inner spans)
            if (raw.startsWith("~~", i) && i + 2 < end && !raw[i + 2].isWhitespace()) {
                val close = findClosingDelim(raw, i + 2, end, "~~")
                if (close > i + 2) {
                    flushPlain(i)
                    parseRange(
                        start = i + 2,
                        end = close,
                        baseStyle = baseStyle.merge(
                            SpanStyle(
                                textDecoration = TextDecoration.LineThrough,
                                color = (if (baseStyle.color != Color.Unspecified) baseStyle.color else textColor).copy(alpha = 0.7f)
                            )
                        ),
                        allowLinksAndFavicons = allowLinksAndFavicons
                    )
                    i = close + 2
                    continue
                }
            }

            // 4. Official 0.93x inline code (soft neutral pill, letterSpacing = 0)
            //    When inline code wraps an active plugin-scoped route (e.g. `/plugins/agy-remote/c/<id>`),
            //    render it as a clickable friendly link chip instead of dead gray monospace text.
            if (raw[i] == '`') {
                val codeEnd = raw.indexOf('`', i + 1)
                if (codeEnd in (i + 1) until end) {
                    flushPlain(i)
                    val codeText = raw.substring(i + 1, codeEnd)
                    val trimmedCode = codeText.trim()
                    val matchedPluginCode = if (allowLinksAndFavicons && isPluginScopedUrl(trimmedCode)) {
                        resolveActivePluginDeepLink(trimmedCode, activePluginDeepLinks)
                    } else null
                    if (matchedPluginCode != null) {
                        val friendlyLabel = formatFriendlyPluginLinkLabel(matchedPluginCode, trimmedCode, isZh)
                        val metaIdx = pushStringAnnotation(ROK_LINK_META_TAG, encodeLinkMeta(classifyMarkdownLinkKind(trimmedCode), trimmedCode, friendlyLabel))
                        if (includeFavicons) {
                            val favKey = "link_fav_${faviconCounter++}"
                            outFavicons[favKey] = buildLinkFaviconTarget(favKey, trimmedCode, activePluginDeepLinks)
                            appendInlineContent(id = favKey, alternateText = "\uFFFD")
                            append('\u2060')
                        }
                        withLink(
                            LinkAnnotation.Url(
                                url = trimmedCode,
                                styles = TextLinkStyles(
                                    style = baseStyle.merge(
                                        SpanStyle(
                                            color = linkColor,
                                            fontWeight = FontWeight.Medium,
                                            textDecoration = TextDecoration.Underline
                                        )
                                    )
                                ),
                                linkInteractionListener = { onOpenUrl(trimmedCode) }
                            )
                        ) {
                            append(friendlyLabel)
                        }
                        pop(metaIdx)
                    } else {
                        val codeBg = if (isUserBubble) textColor.copy(alpha = 0.14f) else {
                            if (isDark) Color.White.copy(alpha = 0.08f) else Color(0xFF000000).copy(alpha = 0.055f)
                        }
                        val codeFg = if (isUserBubble) textColor else {
                            if (isDark) Color(0xFFD4D4D8) else Color(0xFF52525B)
                        }
                        withStyle(
                            baseStyle.merge(
                                SpanStyle(
                                    fontFamily = FontFamily.Monospace,
                                    fontSize = inlineCodeSize,
                                    letterSpacing = 0.sp,
                                    color = codeFg,
                                    background = codeBg
                                )
                            )
                        ) {
                            append(codeText)
                        }
                    }
                    i = codeEnd + 1
                    continue
                }
            }

            // 5. Inline Math $...$
            if (raw[i] == '$' && i + 1 < end && !raw[i + 1].isWhitespace()) {
                val match = INLINE_MATH_REGEX.matchAt(raw, i)
                if (match != null && match.range.last < end) {
                    flushPlain(i)
                    val expr = prettifyMathExpression(match.groupValues[1])
                    withStyle(
                        baseStyle.merge(
                            SpanStyle(
                                fontFamily = FontFamily.Serif,
                                fontStyle = FontStyle.Italic
                            )
                        )
                    ) {
                        append(expr)
                    }
                    i = match.range.last + 1
                    continue
                }
            }

            // 6. Italic *...* or _..._ (word-boundary guarded for _ so snake_case is preserved)
            if ((raw[i] == '*' || raw[i] == '_') && i + 1 < end && !raw[i + 1].isWhitespace()) {
                val ch = raw[i]
                val validUnderscoreOpen = ch != '_' || i == 0 || !raw[i - 1].isLetterOrDigit()
                if (validUnderscoreOpen && raw.getOrNull(i + 1) != ch) {
                    val close = findClosingDelim(raw, i + 1, end, ch.toString(), requireWordBoundary = ch == '_')
                    if (close > i + 1) {
                        flushPlain(i)
                        parseRange(
                            start = i + 1,
                            end = close,
                            baseStyle = baseStyle.merge(SpanStyle(fontStyle = FontStyle.Italic)),
                            allowLinksAndFavicons = allowLinksAndFavicons
                        )
                        i = close + 1
                        continue
                    }
                }
            }

            // 7. Lightweight inline 15.dp avatar + \u2060 + medium-weight Bot name (no @, no pill box)
            // Email-safe boundary check: ![a-zA-Z0-9] before @
            if (rangeHasAt && raw[i] == '@' && (i == 0 || !raw[i - 1].isAsciiAlnum())) {
                val afterAt = raw.substring(i + 1, end)
                val nameEntry = sortedAgentsByNameLen.firstOrNull { ag ->
                    afterAt.startsWith(ag.name, ignoreCase = true) &&
                        (afterAt.length == ag.name.length || !afterAt[ag.name.length].isLetterOrDigit())
                }
                val nameMatch = nameEntry?.toSummary()
                if (nameMatch != null) {
                    flushPlain(i)
                    val displayName = nameMatch.name
                    val key = "bot_chip_${mentionCounter++}"
                    val inkColor = when {
                        isUserBubble -> textColor
                        else -> BotHues.forAgent(nameMatch, isDark).strong
                    }
                    outTargets[key] = MentionTarget(key, displayName, nameMatch, isEveryone = false)
                    appendInlineContent(id = key, alternateText = "\uFFFD")
                    append('\u2060')
                    withLink(
                        LinkAnnotation.Clickable(
                            tag = "bot:${nameMatch.id}",
                            styles = TextLinkStyles(
                                style = baseStyle.merge(
                                    SpanStyle(
                                        color = inkColor,
                                        fontWeight = FontWeight.Medium
                                    )
                                )
                            ),
                            linkInteractionListener = { onClickBotChip?.invoke(nameMatch) }
                        )
                    ) {
                        append(displayName)
                    }
                    i += 1 + nameMatch.name.length
                    continue
                }
                val tokenMatch = MENTION_TOKEN_REGEX.matchAt(raw, i)
                if (tokenMatch != null && tokenMatch.range.last < end) {
                    val token = tokenMatch.value
                    val handle = token.drop(1)
                    val isEveryone = handle.equals("everyone", ignoreCase = true) ||
                        handle.equals("all", ignoreCase = true) ||
                        handle == "所有人"
                    val matchedBot = if (!isEveryone) {
                        mentionLookup.findByIdOrName(handle)?.toSummary()
                    } else null
                    if (isEveryone || matchedBot != null) {
                        flushPlain(i)
                        val displayName = matchedBot?.name?.takeIf { it.isNotBlank() } ?: handle
                        val key = "bot_chip_${mentionCounter++}"
                        val inkColor = when {
                            isUserBubble -> textColor
                            matchedBot != null -> BotHues.forAgent(matchedBot, isDark).strong
                            else -> linkColor
                        }
                        outTargets[key] = MentionTarget(key, displayName, matchedBot, isEveryone = isEveryone)
                        appendInlineContent(id = key, alternateText = "\uFFFD")
                        append('\u2060')
                        if (matchedBot != null) {
                            withLink(
                                LinkAnnotation.Clickable(
                                    tag = "bot:${matchedBot.id}",
                                    styles = TextLinkStyles(
                                        style = baseStyle.merge(
                                            SpanStyle(
                                                color = inkColor,
                                                fontWeight = FontWeight.Medium
                                            )
                                        )
                                    ),
                                    linkInteractionListener = { onClickBotChip?.invoke(matchedBot) }
                                )
                            ) {
                                append(displayName)
                            }
                        } else {
                            withStyle(baseStyle.merge(SpanStyle(color = inkColor, fontWeight = FontWeight.Medium))) {
                                append(displayName)
                            }
                        }
                        i = tokenMatch.range.last + 1
                        continue
                    }
                }
            }

            // 8. Bare relative plugin routes (e.g. /plugins/agy-remote/c/<id>) when plugin is enabled
            if (allowLinksAndFavicons && activePluginDeepLinks.isNotEmpty() && raw[i] == '/') {
                val prevCh = raw.getOrNull(i - 1)
                val validBoundary = prevCh == null || prevCh.isWhitespace() || prevCh in "(:;，。；：、（）「」『』【】\"'"
                if (validBoundary) {
                    val pm = BARE_PLUGIN_PATH_REGEX.matchAt(raw, i)
                    if (pm != null && pm.range.last < end) {
                        val candidate = pm.value.trimEnd('.', ',', ';', ':', ')', '。', '，', '；', '：', '）')
                        val matched = resolveActivePluginDeepLink(candidate, activePluginDeepLinks)
                        if (matched != null) {
                            flushPlain(i)
                            val friendlyLabel = formatFriendlyPluginLinkLabel(matched, candidate, isZh)
                            val metaIdx = pushStringAnnotation(ROK_LINK_META_TAG, encodeLinkMeta(classifyMarkdownLinkKind(candidate), candidate, friendlyLabel))
                            if (includeFavicons) {
                                val favKey = "link_fav_${faviconCounter++}"
                                outFavicons[favKey] = buildLinkFaviconTarget(favKey, candidate, activePluginDeepLinks)
                                appendInlineContent(id = favKey, alternateText = "\uFFFD")
                                append('\u2060')
                            }
                            withLink(
                                LinkAnnotation.Url(
                                    url = candidate,
                                    styles = TextLinkStyles(
                                        style = baseStyle.merge(
                                            SpanStyle(
                                                color = linkColor,
                                                fontWeight = FontWeight.Medium,
                                                textDecoration = TextDecoration.Underline
                                            )
                                        )
                                    ),
                                    linkInteractionListener = { onOpenUrl(candidate) }
                                )
                            ) {
                                append(friendlyLabel)
                            }
                            pop(metaIdx)
                            i += candidate.length
                            continue
                        }
                    }
                }
            }

            if (runStart < 0) runStart = i
            i++
        }
        flushPlain(end)
    }

    parseRange(0, raw.length, SpanStyle(color = textColor), allowLinksAndFavicons = true)
}

internal fun resolveCodeBlockControlHighlighted(enabled: Boolean): Boolean = enabled

