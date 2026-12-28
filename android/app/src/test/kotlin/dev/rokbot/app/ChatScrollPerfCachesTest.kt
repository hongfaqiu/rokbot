package dev.rokbot.app

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.sp
import dev.rokbot.app.data.model.AgentSummary
import dev.rokbot.app.ui.chat.ActivePluginDeepLinkRule
import dev.rokbot.app.ui.chat.AgentMentionLookup
import dev.rokbot.app.ui.chat.CodeHighlighter
import dev.rokbot.app.ui.chat.ROK_LINK_TAP_TAG
import dev.rokbot.app.ui.chat.RokBotMarkdownParser
import dev.rokbot.app.ui.chat.buildLinkFaviconTarget
import dev.rokbot.app.ui.chat.getOrBuildCachedRichInline
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class ChatScrollPerfCachesTest {

    @Test
    fun codeHighlighterReusesCachedAnnotatedString() {
        val code = "fun greet(name: String) = \"Hello, \$name\""
        val first = CodeHighlighter.highlight(code, "kotlin", isDark = true)
        val second = CodeHighlighter.highlight(code, "kotlin", isDark = true)
        assertSame(first, second)
        assertEquals(code, second.text)
    }

    @Test
    fun markdownParserReusesCachedBlocksAndProseElements() {
        val md = "# Heading\n\nSome **bold** text.\n\n- item 1\n- item 2"
        val blocks1 = RokBotMarkdownParser.parseBlocks(md)
        val blocks2 = RokBotMarkdownParser.parseBlocks(md)
        assertSame(blocks1, blocks2)

        val prose1 = RokBotMarkdownParser.parseProseElements(md)
        val prose2 = RokBotMarkdownParser.parseProseElements(md)
        assertSame(prose1, prose2)
    }

    @Test
    fun richInlineCacheCoversLinksPluginRoutesMentionsWithNoClosureLeak() {
        val rules = listOf(
            ActivePluginDeepLinkRule(
                pluginId = "agy-remote",
                pathPrefix = "/plugins/agy-remote",
                titleZh = "反重力远程",
                titleEn = "Antigravity Remote",
                icon = "monitor",
                openMode = "workbench",
                workbenchTabId = "agy-remote"
            )
        )
        val lookup = AgentMentionLookup.fromAgents(
            listOf(AgentSummary(id = "peer-1", name = "CodeReviewer"))
        )
        val raw = "See [Compose](https://developer.android.com/compose), https://github.com/androidx/androidx, `/plugins/agy-remote/c/abc123`, and @CodeReviewer"
        val first = getOrBuildCachedRichInline(
            raw = raw,
            textColor = Color.Black,
            linkColor = Color.Black,
            inlineCodeSize = 14.sp,
            mentionLookup = lookup,
            isDark = false,
            isUserBubble = false,
            includeFavicons = true,
            activePluginDeepLinks = rules,
            isZh = true,
            needsMentionLookup = true,
            needsPluginRules = true
        )
        val second = getOrBuildCachedRichInline(
            raw = raw,
            textColor = Color.Black,
            linkColor = Color.Black,
            inlineCodeSize = 14.sp,
            mentionLookup = lookup,
            isDark = false,
            isUserBubble = false,
            includeFavicons = true,
            activePluginDeepLinks = rules,
            isZh = true,
            needsMentionLookup = true,
            needsPluginRules = true
        )
        assertSame(first, second)
        assertTrue(first.favicons.size >= 3)
        assertEquals(1, first.mentions.size)
        assertTrue("Expected hasTapLinks == true for rich inline cache", first.hasTapLinks)
        assertTrue("Expected hasLinkMeta == true for rich inline cache", first.hasLinkMeta)
        val linkAnnotations = first.annotated.getLinkAnnotations(0, first.annotated.length)
        assertTrue("Expected zero LinkAnnotations so BasicText bypasses TextLinkScope", linkAnnotations.isEmpty())
        val tapAnnotations = first.annotated.getStringAnnotations(ROK_LINK_TAP_TAG, 0, first.annotated.length)
        assertTrue("Expected ROK_LINK_TAP_TAG annotations for web/plugin links and @mentions", tapAnnotations.size >= 4)
        assertTrue(tapAnnotations.any { it.item == "https://developer.android.com/compose" })
        assertTrue(tapAnnotations.any { it.item == "https://github.com/androidx/androidx" })
        assertTrue(tapAnnotations.any { it.item == "/plugins/agy-remote/c/abc123" })
        assertTrue(tapAnnotations.any { it.item.startsWith("rokbot-bot-chip://") })
    }

    @Test
    fun buildLinkFaviconTargetPreParsesOriginHostAndFileLink() {
        val web = buildLinkFaviconTarget("f1", "https://www.github.com/androidx/androidx?tab=readme")
        assertEquals("https://www.github.com", web.origin)
        assertEquals("github.com", web.host)
        assertEquals(false, web.isFileLink)

        val file = buildLinkFaviconTarget("f2", "https://cdn.example.com/assets/report.pdf")
        assertTrue(file.isFileLink)
        assertEquals("report.pdf", file.fileName)
        assertEquals("", file.origin)

        val rules = listOf(
            ActivePluginDeepLinkRule(
                pluginId = "agy-remote",
                pathPrefix = "/plugins/agy-remote",
                titleZh = "反重力远程",
                titleEn = "Antigravity Remote",
                icon = "monitor",
                openMode = "workbench",
                workbenchTabId = "agy-remote"
            )
        )
        val plugin = buildLinkFaviconTarget("f3", "/plugins/agy-remote/c/xyz", rules)
        assertTrue(plugin.isInApp)
        assertEquals("monitor", plugin.matchedPluginIconName)
        assertEquals("", plugin.origin)
    }
}
