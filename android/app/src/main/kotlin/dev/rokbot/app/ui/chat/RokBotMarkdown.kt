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

enum class TableAlign {
    LEFT, CENTER, RIGHT
}

@Immutable
data class AgentMentionEntry(
    val id: String,
    val name: String,
    val avatarUrl: String?,
    val avatarColor: String,
    val avatarShape: String,
    val avatarDataUrl: String? = null,
    val avatarVersion: String? = null
) {
    fun toSummary(): AgentSummary = AgentSummary(
        id = id,
        name = name,
        avatarUrl = avatarUrl,
        avatarDataUrl = avatarDataUrl,
        avatarVersion = avatarVersion,
        avatarColor = avatarColor,
        avatarShape = avatarShape
    )
}

@Immutable
data class AgentMentionLookup(
    val sortedByNameLen: List<AgentMentionEntry> = emptyList(),
    val byId: Map<String, AgentMentionEntry> = emptyMap(),
    val byNameLower: Map<String, AgentMentionEntry> = emptyMap(),
    val mentionDigest: Int = 0
) {
    fun findById(id: String): AgentMentionEntry? = byId[id]
    fun findByIdOrName(handle: String): AgentMentionEntry? {
        byId[handle]?.let { return it }
        val lower = handle.lowercase()
        byNameLower[lower]?.let { return it }
        return sortedByNameLen.firstOrNull {
            it.id.equals(handle, ignoreCase = true) || it.name.equals(handle, ignoreCase = true)
        }
    }

    companion object {
        val EMPTY = AgentMentionLookup()

        fun fromAgents(agents: List<AgentSummary>): AgentMentionLookup {
            if (agents.isEmpty()) return EMPTY
            val entries = agents.map { ag ->
                AgentMentionEntry(
                    id = ag.id,
                    name = ag.name,
                    avatarUrl = ag.avatarUrl,
                    avatarColor = ag.avatarColor,
                    avatarShape = ag.avatarShape,
                    avatarDataUrl = ag.avatarDataUrl,
                    avatarVersion = ag.avatarVersion
                )
            }
            val sorted = entries.filter { it.name.isNotBlank() }.sortedByDescending { it.name.length }
            val idMap = HashMap<String, AgentMentionEntry>(entries.size * 2)
            val nameMap = HashMap<String, AgentMentionEntry>(entries.size * 2)
            for (entry in entries) {
                if (entry.id.isNotEmpty() && !idMap.containsKey(entry.id)) {
                    idMap[entry.id] = entry
                }
                val lowerName = entry.name.lowercase()
                if (lowerName.isNotEmpty() && !nameMap.containsKey(lowerName)) {
                    nameMap[lowerName] = entry
                }
            }
            var digest = sorted.size * 31 + idMap.size
            for (a in sorted) {
                digest = 31 * digest + a.id.hashCode()
                digest = 31 * digest + a.name.hashCode()
                digest = 31 * digest + a.avatarColor.hashCode()
            }
            return AgentMentionLookup(
                sortedByNameLen = sorted,
                byId = idMap,
                byNameLower = nameMap,
                mentionDigest = digest
            )
        }
    }
}

@Immutable
data class TaskItem(
    val checked: Boolean,
    val text: String,
    val indentLevel: Int = 0
)

@Immutable
sealed interface MarkdownBlock {
    @Immutable
    data class Prose(val markdown: String) : MarkdownBlock
    @Immutable
    data class CodeBlock(val lang: String, val code: String, val isClosed: Boolean) : MarkdownBlock
    @Immutable
    data class Table(
        val headers: List<String>,
        val alignments: List<TableAlign>,
        val rows: List<List<String>>,
        val explicitAlignments: List<Boolean> = emptyList()
    ) : MarkdownBlock
    @Immutable
    data class Blockquote(val lines: List<String>) : MarkdownBlock
    @Immutable
    data class TaskList(val items: List<TaskItem>) : MarkdownBlock
    @Immutable
    data class MathBlock(val expression: String) : MarkdownBlock
    @Immutable
    data class ThinkingBlock(val content: String, val isClosed: Boolean) : MarkdownBlock
    @Immutable
    data object ThematicBreak : MarkdownBlock
}

@Immutable
sealed interface ProseElement {
    @Immutable
    data class Heading(val level: Int, val text: String) : ProseElement
    @Immutable
    data class BulletItem(val indentLevel: Int, val text: String) : ProseElement
    @Immutable
    data class OrderedItem(val indentLevel: Int, val marker: String, val text: String) : ProseElement
    @Immutable
    data class Paragraph(val text: String) : ProseElement
}

@Immutable
sealed interface RichSegment {
    @Immutable
    data class BubbleBlocks(val blocks: List<MarkdownBlock>) : RichSegment
    @Immutable
    data class StandaloneTable(val table: MarkdownBlock.Table) : RichSegment
}

/** Shared lock toggled while user drags horizontally inside a TableCard so parent swipes yield. */
val LocalTableHorizontalDragLock = staticCompositionLocalOf<MutableState<Boolean>?> { null }

/** Optional in-app URL / deep-link router (`rokbot://`, `rokbot://`). Returns true if handled in-app. */
val LocalInAppLinkHandler = compositionLocalOf<((String) -> Boolean)?> { null }

/** Optional Host `/local/link-preview` fallback fetcher returning `faviconDataUrl` for inline link favicons. */
val LocalLinkFaviconFallbackFetcher = staticCompositionLocalOf<(suspend (String) -> String?)?> { null }

enum class MarkdownLinkKind {
    WEB,
    SKILL,
    BOT,
    MESSAGE_JUMP,
    MAILTO_TEL,
    IN_APP
}

data class MarkdownLinkTarget(
    val kind: MarkdownLinkKind,
    val url: String,
    val label: String
)

data class SkillLinkTarget(
    val agentId: String?,
    val skillId: String
)

data class PluginLinkTarget(
    val pluginId: String,
    val relativePath: String?,
    val queryParams: List<Pair<String, String>> = emptyList(),
    val fragment: String? = null
)

@Immutable
data class ActivePluginDeepLinkRule(
    val pluginId: String,
    val pathPrefix: String,
    val titleZh: String,
    val titleEn: String,
    val icon: String? = null,
    val openMode: String = "panel",
    val workbenchTabId: String? = null
) {
    fun resolveTitle(isZh: Boolean): String =
        if (isZh) titleZh.ifBlank { titleEn.ifBlank { pluginId } }
        else titleEn.ifBlank { titleZh.ifBlank { pluginId } }
}

data class ResolvedPluginDeepLink(
    val target: PluginLinkTarget,
    val rule: ActivePluginDeepLinkRule
)

/** Active plugin deep-link rules from Host `/local/plugins/runtime` (hot-pluggable, zero hardcoded plugin IDs). */
val LocalActivePluginDeepLinks = compositionLocalOf<List<ActivePluginDeepLinkRule>> { emptyList() }

/** Hoisted mention lookup provided once per chat screen to avoid rebuilding per paragraph/cell. */
val LocalAgentMentionLookup = staticCompositionLocalOf<AgentMentionLookup?> { null }

/**
 * Defers expensive WebView inflation while the chat LazyColumn is actively scrolling.
 * Returns `true` immediately when the list is idle, or waits until scroll settles + [settleMs].
 */
@Composable
fun rememberScrollSettledWebViewReady(key: Any, settleMs: Long = 140L): Boolean {
    val scrollingState = LocalChatListScrollingState.current
    var ready by remember(key) {
        mutableStateOf(!Snapshot.withoutReadObservation { scrollingState.value })
    }
    LaunchedEffect(key) {
        if (!ready) {
            snapshotFlow { scrollingState.value }.first { !it }
            delay(settleMs)
            ready = true
        }
    }
    return ready
}

/** Optional parent handler for link long-press action sheets. */
val LocalLinkLongPressHandler = staticCompositionLocalOf<((MarkdownLinkTarget) -> Unit)?> { null }

/** Shared flag set while a link long-press gesture is active so the message bubble does not lift. */
val LocalSuppressBubbleLongPress = staticCompositionLocalOf<MutableState<Boolean>?> { null }

internal const val ROK_LINK_META_TAG = "rok_link_meta"
internal const val ROK_LINK_META_SEP = "\u0000"

internal fun decodeLinkSegment(raw: String): String = runCatching {
    java.net.URLDecoder.decode(raw, java.nio.charset.StandardCharsets.UTF_8.name())
}.getOrDefault(raw)

/**
 * Pure JVM-testable parser for official skill / workflow links:
 * - `sand-workflow:<workflowId>`
 * - `sand-skill:<agentId>/<skillId>`
 * - `sand-skill:<skillId>`
 */
fun extractSkillLinkTarget(rawUrl: String): SkillLinkTarget? {
    val trimmed = rawUrl.trim()
    val lower = trimmed.lowercase(java.util.Locale.US)
    if (lower.startsWith("sand-workflow:")) {
        val rest = trimmed.substring("sand-workflow:".length).substringBefore('?').substringBefore('#').trim().trim('/')
        if (rest.isEmpty()) return null
        val decoded = decodeLinkSegment(rest).trim()
        return if (decoded.isNotEmpty() && !decoded.contains("..")) SkillLinkTarget(agentId = null, skillId = decoded) else null
    }
    if (lower.startsWith("sand-skill:")) {
        val rest = trimmed.substring("sand-skill:".length).substringBefore('?').substringBefore('#').trim().trim('/')
        if (rest.isEmpty()) return null
        val parts = rest.split('/').filter { it.isNotBlank() }
        return when {
            parts.size >= 2 -> {
                val aid = decodeLinkSegment(parts[0]).trim()
                val sid = decodeLinkSegment(parts.drop(1).joinToString("/")).trim()
                if (aid.isNotEmpty() && sid.isNotEmpty() && !aid.contains("..") && !sid.contains("..")) {
                    SkillLinkTarget(agentId = aid, skillId = sid)
                } else null
            }
            parts.size == 1 -> {
                val sid = decodeLinkSegment(parts[0]).trim()
                if (sid.isNotEmpty() && !sid.contains("..")) SkillLinkTarget(agentId = null, skillId = sid) else null
            }
            else -> null
        }
    }
    return null
}

/** Pure JVM-testable parser for `sand-msg:<entryId>` message jump links. */
fun extractSandMessageId(rawUrl: String): String? {
    val trimmed = rawUrl.trim()
    if (!trimmed.lowercase(java.util.Locale.US).startsWith("sand-msg:")) return null
    val rest = trimmed.substring("sand-msg:".length).substringBefore('?').substringBefore('#').trim()
    if (rest.isEmpty()) return null
    val decoded = decodeLinkSegment(rest).trim()
    return decoded.takeIf { it.isNotEmpty() && !it.contains('/') && !it.contains("..") }
}

internal fun isMailtoOrTelUrl(url: String): Boolean {
    val lower = url.trim().lowercase(java.util.Locale.US)
    return lower.startsWith("mailto:") || lower.startsWith("tel:")
}

internal fun classifyMarkdownLinkKind(url: String): MarkdownLinkKind = when {
    extractAgentIdFromDeepLink(url) != null -> MarkdownLinkKind.BOT
    extractSkillLinkTarget(url) != null -> MarkdownLinkKind.SKILL
    extractSandMessageId(url) != null -> MarkdownLinkKind.MESSAGE_JUMP
    isMailtoOrTelUrl(url) -> MarkdownLinkKind.MAILTO_TEL
    isInAppDeepLinkUrl(url) -> MarkdownLinkKind.IN_APP
    else -> MarkdownLinkKind.WEB
}

internal fun encodeLinkMeta(kind: MarkdownLinkKind, url: String, label: String): String =
    "${kind.name}$ROK_LINK_META_SEP${url.replace(ROK_LINK_META_SEP, "")}$ROK_LINK_META_SEP${label.replace(ROK_LINK_META_SEP, " ")}"

internal fun decodeLinkMeta(encoded: String): MarkdownLinkTarget? {
    val parts = encoded.split(ROK_LINK_META_SEP, limit = 3)
    if (parts.size < 3) return null
    val kind = runCatching { MarkdownLinkKind.valueOf(parts[0]) }.getOrNull() ?: return null
    val url = parts[1].trim()
    if (url.isEmpty()) return null
    return MarkdownLinkTarget(kind = kind, url = url, label = parts[2].ifBlank { url })
}

internal val VALID_DEEP_LINK_AGENT_ID = Regex("^[A-Za-z0-9_.:-]{1,128}$")
internal val DEEP_LINK_VERSION_SEG = Regex("^v\\d+$", RegexOption.IGNORE_CASE)

internal fun extractUriQueryParam(rawQuery: String?, key: String): String? {
    if (rawQuery.isNullOrBlank()) return null
    for (pair in rawQuery.split('&')) {
        val eq = pair.indexOf('=')
        val k = if (eq >= 0) pair.substring(0, eq) else pair
        if (k != key) continue
        val rawVal = if (eq >= 0) pair.substring(eq + 1) else ""
        return runCatching {
            java.net.URLDecoder.decode(rawVal, java.nio.charset.StandardCharsets.UTF_8.name())
        }.getOrDefault(rawVal)
    }
    return null
}

/**
 * Extracts a target Bot agentId from in-app deep links using pure `java.net.URI`
 * (JVM-testable without Robolectric). Supports:
 * - `rokbot://`, `rokbot://`, `rokbot-local://`, `sand://`
 * - hosts `agent`, `chat`, `bot` (`/<id>`, `?id=<id>`, `?agentId=<id>`)
 * - host `app` with `/v<N>/(chat|agent|bot)` (`/<id>`, `?id=<id>`, `?agentId=<id>`)
 */
fun extractAgentIdFromDeepLink(rawUrl: String): String? {
    val trimmed = rawUrl.trim()
    if (trimmed.isEmpty()) return null
    val uri = runCatching { java.net.URI(trimmed) }.getOrNull() ?: return null
    val scheme = uri.scheme?.lowercase(java.util.Locale.US) ?: return null
    if (scheme !in setOf("rokbot", "rokbot-local", "sand")) return null
    val host = uri.host?.lowercase(java.util.Locale.US).orEmpty()
    val pathSegs = uri.path.orEmpty().split('/').filter { it.isNotBlank() }
    val rawQuery = uri.rawQuery
    val candidate = when {
        host in setOf("agent", "chat", "bot") -> {
            pathSegs.firstOrNull()
                ?: extractUriQueryParam(rawQuery, "id")
                ?: extractUriQueryParam(rawQuery, "agentId")
        }
        host == "app" &&
            pathSegs.size >= 2 &&
            DEEP_LINK_VERSION_SEG.matches(pathSegs[0]) &&
            pathSegs[1].lowercase(java.util.Locale.US) in setOf("chat", "agent", "bot") -> {
            pathSegs.getOrNull(2)
                ?: extractUriQueryParam(rawQuery, "id")
                ?: extractUriQueryParam(rawQuery, "agentId")
        }
        else -> null
    }
    val clean = candidate?.trim() ?: return null
    if (clean.isBlank() || clean.contains("..") || !VALID_DEEP_LINK_AGENT_ID.matches(clean)) return null
    return clean
}

internal val VALID_PLUGIN_LINK_ID = Regex("^[A-Za-z0-9._-]{1,128}$")

internal fun encodeLinkSegment(raw: String): String = runCatching {
    java.net.URLEncoder.encode(raw, java.nio.charset.StandardCharsets.UTF_8.name()).replace("+", "%20")
}.getOrDefault(raw)

internal fun encodeQueryComponent(raw: String): String = runCatching {
    java.net.URLEncoder.encode(raw, java.nio.charset.StandardCharsets.UTF_8.name()).replace("+", "%20")
}.getOrDefault(raw)

internal fun parseQueryPairs(rawQuery: String?): List<Pair<String, String>> {
    if (rawQuery.isNullOrBlank()) return emptyList()
    val out = ArrayList<Pair<String, String>>()
    for (pair in rawQuery.split('&')) {
        if (pair.isEmpty()) continue
        val eq = pair.indexOf('=')
        val rawKey = if (eq >= 0) pair.substring(0, eq) else pair
        val rawVal = if (eq >= 0) pair.substring(eq + 1) else ""
        val key = decodeLinkSegment(rawKey)
        if (key.isEmpty()) continue
        out.add(key to decodeLinkSegment(rawVal))
    }
    return out
}

/**
 * Pure JVM-testable validator for safe Host-relative paths starting with a single `/`
 * (e.g. `/plugins/agy-remote/c/<id>`, `/plugins/agy-remote/?project=<id>`, `/canvas/app/<id>`).
 * Rejects protocol-relative URLs (`//...`), backslashes, whitespace/control chars, and `..` traversal.
 */
fun isHostRelativeUrl(url: String): Boolean {
    val trimmed = url.trim()
    if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return false
    if (trimmed.contains('\\') || trimmed.any { it.isWhitespace() || it.isISOControl() }) return false
    val pathOnly = trimmed.substringBefore('?').substringBefore('#')
    val segments = pathOnly.split('/')
    for (seg in segments) {
        if (seg.isEmpty()) continue
        val decoded = decodeLinkSegment(seg)
        if (decoded == ".." || decoded.contains('\\') || decoded.contains('/')) return false
    }
    return true
}

internal fun normalizeScopedPluginPrefix(rawPrefix: String?, pluginId: String): String? {
    val trimmed = rawPrefix?.trim().orEmpty()
    val cleanId = pluginId.trim()
    if (trimmed.isEmpty() || cleanId.isEmpty() || !VALID_PLUGIN_LINK_ID.matches(cleanId)) return null
    if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null
    if (trimmed.contains('\\') || trimmed.contains('?') || trimmed.contains('#') ||
        trimmed.any { it.isWhitespace() || it.isISOControl() }
    ) return null
    val normalized = trimmed.trimEnd('/')
    val segs = normalized.split('/').filter { it.isNotEmpty() }
    for (seg in segs) {
        val dec = decodeLinkSegment(seg)
        if (dec == ".." || dec == "." || dec.contains('\\') || dec.contains('/')) return null
    }
    val allowedNamespaces = listOf(
        "/plugins/$cleanId",
        "/plugin-ui/$cleanId",
        "/local/plugins/$cleanId/ui"
    )
    return if (allowedNamespaces.any { ns -> normalized == ns || normalized.startsWith("$ns/") }) {
        normalized
    } else null
}

/**
 * Pure JVM-testable builder of active plugin deep-link rules from Host `/local/plugins/runtime`.
 * - Primary source: `runtime.deepLinks` (manifest-declared or Host-derived for enabled plugins only).
 * - Backwards-compatible fallback for older Hosts that do not emit `deepLinks`: derives rules from
 *   enabled `runtime.workbenchTabs` (`uiPath` / `entryUrl`) and `runtime.plugins` (`enabled && hasUi`).
 * - Zero hardcoded plugin IDs: disabling or uninstalling a plugin removes its rules immediately.
 */
fun buildActivePluginDeepLinkRules(runtime: PluginRuntimeResponse?): List<ActivePluginDeepLinkRule> {
    if (runtime == null) return emptyList()
    val out = ArrayList<ActivePluginDeepLinkRule>()
    val seen = HashSet<String>()

    fun addRule(
        pluginId: String,
        rawPrefix: String?,
        titleZh: String,
        titleEn: String,
        icon: String?,
        openMode: String,
        workbenchTabId: String?
    ) {
        val norm = normalizeScopedPluginPrefix(rawPrefix, pluginId) ?: return
        val key = "$pluginId::$norm"
        if (!seen.add(key)) return
        out.add(
            ActivePluginDeepLinkRule(
                pluginId = pluginId,
                pathPrefix = norm,
                titleZh = titleZh.ifBlank { titleEn.ifBlank { pluginId } },
                titleEn = titleEn.ifBlank { titleZh.ifBlank { pluginId } },
                icon = icon,
                openMode = openMode,
                workbenchTabId = workbenchTabId
            )
        )
    }

    if (runtime.deepLinks.isNotEmpty()) {
        for (dl in runtime.deepLinks) {
            val id = dl.pluginId.trim()
            if (id.isEmpty()) continue
            val tZh = dl.title?.zh?.takeIf { it.isNotBlank() }
                ?: dl.pluginName.zh.takeIf { it.isNotBlank() }
                ?: dl.title?.en?.takeIf { it.isNotBlank() }
                ?: dl.pluginName.en.ifBlank { id }
            val tEn = dl.title?.en?.takeIf { it.isNotBlank() }
                ?: dl.pluginName.en.takeIf { it.isNotBlank() }
                ?: tZh
            addRule(
                pluginId = id,
                rawPrefix = dl.pathPrefix,
                titleZh = tZh,
                titleEn = tEn,
                icon = dl.icon,
                openMode = dl.openMode.ifBlank { "panel" },
                workbenchTabId = dl.workbenchTabId
            )
        }
    } else {
        for (tab in runtime.workbenchTabs) {
            val id = tab.pluginId.trim()
            val rawPath = tab.uiPath?.takeIf { it.isNotBlank() } ?: tab.entryUrl
            if (id.isEmpty() || rawPath.isNullOrBlank()) continue
            val tZh = tab.title.zh.ifBlank { tab.pluginName.zh.ifBlank { tab.title.en.ifBlank { id } } }
            val tEn = tab.title.en.ifBlank { tab.pluginName.en.ifBlank { tZh } }
            addRule(
                pluginId = id,
                rawPrefix = rawPath,
                titleZh = tZh,
                titleEn = tEn,
                icon = tab.icon,
                openMode = "workbench",
                workbenchTabId = tab.id.takeIf { it.isNotBlank() }
            )
        }
        for (plugin in runtime.plugins) {
            if (!plugin.enabled || !plugin.hasUi) continue
            val id = plugin.id.trim()
            if (id.isEmpty()) continue
            val tZh = plugin.nameI18n.zh.ifBlank { plugin.name.ifBlank { id } }
            val tEn = plugin.nameI18n.en.ifBlank { plugin.name.ifBlank { tZh } }
            addRule(
                pluginId = id,
                rawPrefix = "/plugin-ui/$id",
                titleZh = tZh,
                titleEn = tEn,
                icon = plugin.icon,
                openMode = "panel",
                workbenchTabId = null
            )
        }
    }

    out.sortByDescending { it.pathPrefix.length }
    return out
}

internal val PLUGIN_RELATIVE_PATH_REGEX = Regex(
    "^/(?:plugins/[^/\\s?#]+|plugin-ui/[^/\\s?#]+|local/plugins/[^/\\s?#]+/ui)(?:/|$|[?#])",
    RegexOption.IGNORE_CASE
)
internal val PLUGIN_SCHEME_URL_REGEX = Regex(
    "^(?:rokbot|rokbot-local|grokbot|sand)://plugins(?:/|$|[?#])",
    RegexOption.IGNORE_CASE
)

/** Returns true if the URL belongs to any plugin-scoped path or custom plugin deep-link scheme. */
fun isPluginScopedUrl(rawUrl: String): Boolean {
    val trimmed = rawUrl.trim()
    if (trimmed.isEmpty()) return false
    return if (trimmed.startsWith("/")) {
        PLUGIN_RELATIVE_PATH_REGEX.containsMatchIn(trimmed)
    } else {
        PLUGIN_SCHEME_URL_REGEX.containsMatchIn(trimmed)
    }
}

/**
 * Pure JVM-testable generic parser for plugin links (zero hardcoded plugin IDs):
 * - `/plugins/<pluginId>[/<subpath>][?<query>][#<fragment>]`
 * - `/plugin-ui/<pluginId>[/<subpath>][?<query>][#<fragment>]`
 * - `/local/plugins/<pluginId>/ui[/<subpath>][?<query>][#<fragment>]`
 * - `rokbot://plugins/<pluginId>[/<subpath>][?<query>][#<fragment>]` (and `rokbot-local://`, `sand://`, `grokbot://`)
 */
fun parsePluginLinkTarget(rawUrl: String): PluginLinkTarget? {
    val trimmed = rawUrl.trim()
    if (trimmed.isEmpty()) return null

    if (trimmed.startsWith("/")) {
        if (!isHostRelativeUrl(trimmed)) return null
        val beforeHash = trimmed.substringBefore('#')
        val fragment = if (trimmed.contains('#')) trimmed.substringAfter('#').takeIf { it.isNotEmpty() } else null
        val rawPath = beforeHash.substringBefore('?')
        val rawQuery = if (beforeHash.contains('?')) beforeHash.substringAfter('?') else null
        val rawSegs = rawPath.split('/').filter { it.isNotEmpty() }
        val decodedSegs = rawSegs.map(::decodeLinkSegment)
        if (decodedSegs.size < 2) return null

        val pluginId: String
        val normalizedPath: String
        when {
            decodedSegs[0] == "plugins" -> {
                pluginId = decodedSegs[1].trim()
                normalizedPath = if (rawSegs.size == 2 && !rawPath.endsWith("/")) "$rawPath/" else rawPath
            }
            decodedSegs[0] == "plugin-ui" -> {
                pluginId = decodedSegs[1].trim()
                normalizedPath = if (rawSegs.size == 2 && !rawPath.endsWith("/")) "$rawPath/" else rawPath
            }
            decodedSegs.size >= 4 &&
                decodedSegs[0] == "local" &&
                decodedSegs[1] == "plugins" &&
                decodedSegs[3] == "ui" -> {
                pluginId = decodedSegs[2].trim()
                normalizedPath = rawPath
            }
            else -> return null
        }
        if (pluginId.isBlank() || !VALID_PLUGIN_LINK_ID.matches(pluginId)) return null
        return PluginLinkTarget(
            pluginId = pluginId,
            relativePath = normalizedPath,
            queryParams = parseQueryPairs(rawQuery),
            fragment = fragment
        )
    }

    val uri = runCatching { java.net.URI(trimmed) }.getOrNull() ?: return null
    val scheme = uri.scheme?.lowercase(java.util.Locale.US) ?: return null
    if (scheme !in setOf("rokbot", "rokbot-local", "sand", "grokbot")) return null
    val host = uri.host?.lowercase(java.util.Locale.US).orEmpty()
    if (host != "plugins") return null
    val rawSegs = uri.rawPath.orEmpty().split('/').filter { it.isNotEmpty() }
    val decodedSegs = rawSegs.map(::decodeLinkSegment)
    if (decodedSegs.isEmpty() || decodedSegs.any { it == ".." || it.contains('\\') || it.contains('/') }) return null
    val pluginId = decodedSegs.first().trim()
    if (pluginId.isBlank() || !VALID_PLUGIN_LINK_ID.matches(pluginId)) return null
    val restSegs = decodedSegs.drop(1)
    val queryPairs = parseQueryPairs(uri.rawQuery)
    val fragment = uri.rawFragment?.takeIf { it.isNotEmpty() }
    val convFromQuery = queryPairs.firstOrNull { it.first == "c" || it.first == "conversationId" }?.second?.trim()?.takeIf { it.isNotEmpty() }
    val filteredQuery = queryPairs.filterNot { it.first == "c" || it.first == "conversationId" }
    val relativePath = when {
        restSegs.isNotEmpty() ->
            "/plugins/${encodeLinkSegment(pluginId)}/${restSegs.joinToString("/") { encodeLinkSegment(it) }}"
        convFromQuery != null ->
            "/plugins/${encodeLinkSegment(pluginId)}/c/${encodeLinkSegment(convFromQuery)}"
        else -> null
    }
    return PluginLinkTarget(
        pluginId = pluginId,
        relativePath = relativePath,
        queryParams = filteredQuery,
        fragment = fragment
    )
}

/**
 * Matches a candidate URL strictly against currently enabled plugins' declared/derived rules.
 * Returns `null` when the plugin is disabled, uninstalled, or does not claim that route prefix.
 */
fun resolveActivePluginDeepLink(
    rawUrl: String,
    rules: List<ActivePluginDeepLinkRule>
): ResolvedPluginDeepLink? {
    if (rules.isEmpty()) return null
    val target = parsePluginLinkTarget(rawUrl) ?: return null
    val trimmed = rawUrl.trim()
    if (trimmed.startsWith("/")) {
        val cleanPath = target.relativePath.orEmpty().trimEnd('/')
        val rule = rules.firstOrNull { r ->
            r.pluginId == target.pluginId &&
                (cleanPath == r.pathPrefix || cleanPath.startsWith("${r.pathPrefix}/"))
        } ?: return null
        return ResolvedPluginDeepLink(target = target, rule = rule)
    }

    val rule = rules.firstOrNull { it.pluginId == target.pluginId } ?: return null
    val effectiveTarget = if (target.relativePath.isNullOrBlank()) {
        target.copy(relativePath = "${rule.pathPrefix}/")
    } else if (!target.relativePath.trimEnd('/').let { it == rule.pathPrefix || it.startsWith("${rule.pathPrefix}/") }) {
        val tail = target.relativePath.removePrefix("/plugins/${encodeLinkSegment(target.pluginId)}")
        target.copy(relativePath = "${rule.pathPrefix}${if (tail.startsWith("/")) tail else "/$tail"}")
    } else {
        target
    }
    return ResolvedPluginDeepLink(target = effectiveTarget, rule = rule)
}

internal val BARE_PLUGIN_PATH_REGEX = Regex(
    """/(?:plugins|plugin-ui)/[A-Za-z0-9._-]+(?:/[A-Za-z0-9._~:/?#\[\]@!$&'()*+,;=%-]*[A-Za-z0-9/_~%-])?|/local/plugins/[A-Za-z0-9._-]+/ui(?:/[A-Za-z0-9._~:/?#\[\]@!$&'()*+,;=%-]*[A-Za-z0-9/_~%-])?"""
)

internal val PLUGIN_CONVERSATION_SEG_REGEX = Regex("""/c/([A-Za-z0-9_-]{6,})""")

fun formatFriendlyPluginLinkLabel(
    resolved: ResolvedPluginDeepLink,
    rawUrl: String,
    isZh: Boolean
): String {
    val base = resolved.rule.resolveTitle(isZh).ifBlank {
        when (resolved.rule.pluginId) {
            "agy-remote" -> if (isZh) "反重力远程" else "Antigravity Remote"
            "coding-workbench" -> if (isZh) "编码工作台" else "Coding Workbench"
            else -> resolved.rule.pluginId
        }
    }
    val convId = PLUGIN_CONVERSATION_SEG_REGEX.find(rawUrl)?.groupValues?.getOrNull(1)
    return if (!convId.isNullOrBlank()) "$base · ${convId.take(8)}" else base
}

/**
 * Pure JVM-testable URL builder for opening an in-app plugin WebView panel.
 * Completely generic across all plugins: preserves exact subpaths (e.g. `/c/<id>`) and query
 * parameters (e.g. `?project=<id>`, `?machine=<id>`), while attaching `theme`, `lang`, and `ticket`.
 */
fun buildPluginPanelUrl(
    gatewayBaseUrl: String,
    resolved: ResolvedPluginDeepLink,
    ticket: String?,
    ticketUiUrl: String?,
    theme: String,
    lang: String
): String {
    val target = resolved.target
    val rule = resolved.rule
    val cleanBase = gatewayBaseUrl.trim().trimEnd('/')
    val mergedParams = LinkedHashMap<String, String>()

    val chosenBaseWithPath: String = if (!target.relativePath.isNullOrBlank()) {
        val path = target.relativePath
        "$cleanBase${if (path.startsWith("/")) path else "/$path"}"
    } else if (!ticketUiUrl.isNullOrBlank()) {
        val trimmedUi = ticketUiUrl.trim()
        val beforeHash = trimmedUi.substringBefore('#')
        val pathPart = beforeHash.substringBefore('?')
        if (beforeHash.contains('?')) {
            for ((k, v) in parseQueryPairs(beforeHash.substringAfter('?'))) {
                mergedParams[k] = v
            }
        }
        if (pathPart.startsWith("http://", ignoreCase = true) || pathPart.startsWith("https://", ignoreCase = true)) {
            pathPart
        } else {
            "$cleanBase${if (pathPart.startsWith("/")) pathPart else "/$pathPart"}"
        }
    } else {
        "$cleanBase${rule.pathPrefix}/"
    }

    for ((k, v) in target.queryParams) {
        if (k == "ticket") continue
        mergedParams[k] = v
    }
    mergedParams.putIfAbsent("theme", theme)
    mergedParams.putIfAbsent("lang", lang)
    if (!ticket.isNullOrBlank() && !mergedParams.containsKey("ticket")) {
        mergedParams["ticket"] = ticket
    }

    val qs = mergedParams.entries.joinToString("&") { (k, v) ->
        "${encodeQueryComponent(k)}=${encodeQueryComponent(v)}"
    }
    return buildString {
        append(chosenBaseWithPath)
        if (qs.isNotEmpty()) {
            append(if (chosenBaseWithPath.contains('?')) '&' else '?')
            append(qs)
        }
        if (!target.fragment.isNullOrBlank()) {
            append('#')
            append(target.fragment)
        }
    }
}

fun isInAppDeepLinkUrl(url: String): Boolean {
    val trimmed = url.trim()
    val lower = trimmed.lowercase(java.util.Locale.US)
    return lower.startsWith("rokbot://") ||
        lower.startsWith("rokbot-local://") ||
        lower.startsWith("grokbot://") ||
        lower.startsWith("sand://") ||
        lower.startsWith("canvas://") ||
        lower.startsWith("sand-workflow:") ||
        lower.startsWith("sand-skill:") ||
        lower.startsWith("sand-msg:") ||
        isHostRelativeUrl(trimmed)
}

internal val TASK_LINE_REGEX = Regex("^(\\s*)[-*+]\\s+\\[([ xX])]\\s+(.*)$")
internal val THINK_OPEN_REGEX = Regex("^<(think|thinking|thought|reasoning)>\\s*(.*)$", RegexOption.IGNORE_CASE)
internal val THINK_CLOSE_REGEX = Regex("</(think|thinking|thought|reasoning)>", RegexOption.IGNORE_CASE)
internal val INLINE_MATH_REGEX = Regex("(?<!\\\\)\\$(?!\\s)([^\\n$]+?)(?<!\\s)\\$")
internal val HEADING_LINE_REGEX = Regex("^\\s{0,3}(#{1,6})\\s+(.*?)(?:\\s+#+)?\\s*$")
internal val BULLET_LINE_REGEX = Regex("^(\\s*)[-*+]\\s+(.*)$")
internal val ORDERED_LINE_REGEX = Regex("^(\\s*)(\\d{1,3}[.)])\\s+(.*)$")
internal val MD_LINK_REGEX = Regex(
    "\\[([^\\]\\n]{1,512})]\\(((?:(?:https?://|rokbot://|rokbot-local://|grokbot://|sand://|canvas://|sand-workflow:|sand-skill:|sand-msg:|mailto:|tel:)(?:[^)\\s(]|\\([^)\\s]{0,128}\\)){1,512}|/(?!/)(?:[^)\\s(]|\\([^)\\s]{0,128}\\)){0,512}))\\)",
    RegexOption.IGNORE_CASE
)
internal val BARE_URL_REGEX = Regex("(https?://|rokbot://|rokbot-local://|grokbot://|sand://|canvas://|sand-workflow:|sand-skill:|sand-msg:)[^\\s<>\\[\\]\"']+", RegexOption.IGNORE_CASE)
internal val MENTION_TOKEN_REGEX = Regex("@[\\p{L}\\p{N}_.\\-·]+")
internal val NUMERIC_CELL_REGEX = Regex("^[+-]?[$€£¥]?\\s*\\d[\\d,]*(?:\\.\\d+)?%?\\s*$")
internal val TABLE_SEPARATOR_CELL_REGEX = Regex("^:?-{2,}:?$")

internal fun trimBareUrlPunctuation(rawUrl: String): String {
    var out = rawUrl
    while (out.isNotEmpty()) {
        val last = out.last()
        if (last in charArrayOf('.', ',', ';', ':', '!', '?')) {
            out = out.dropLast(1)
        } else if (last == ')' && out.count { it == '(' } < out.count { it == ')' }) {
            out = out.dropLast(1)
        } else {
            break
        }
    }
    return out
}

fun extractDeepAndWebUrls(raw: String): List<String> {
    if (raw.isBlank()) return emptyList()
    val results = LinkedHashSet<String>()
    var i = 0
    while (i < raw.length) {
        val md = MD_LINK_REGEX.matchAt(raw, i)
        if (md != null) {
            results.add(md.groupValues[2])
            i = md.range.last + 1
            continue
        }
        val bare = BARE_URL_REGEX.matchAt(raw, i)
        if (bare != null) {
            val cleaned = trimBareUrlPunctuation(bare.value)
            if (cleaned.isNotEmpty()) results.add(cleaned)
            i += cleaned.length.coerceAtLeast(1)
            continue
        }
        i++
    }
    return results.toList()
}

