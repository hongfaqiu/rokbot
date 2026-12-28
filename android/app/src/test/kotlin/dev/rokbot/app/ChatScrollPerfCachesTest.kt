package dev.rokbot.app

import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.rokbot.app.data.model.AgentSummary
import dev.rokbot.app.ui.chat.ActivePluginDeepLinkRule
import dev.rokbot.app.ui.chat.AgentMentionLookup
import dev.rokbot.app.ui.chat.CodeHighlighter
import dev.rokbot.app.ui.chat.RokBotMarkdownParser
import dev.rokbot.app.ui.chat.applyLinkLift
import dev.rokbot.app.ui.chat.buildLinkFaviconTarget
import dev.rokbot.app.ui.chat.buildOrGetCachedInlineRich
import dev.rokbot.app.ui.chat.peekCachedImageAspectRatio
import dev.rokbot.app.ui.chat.putCachedImageAspectRatio
import dev.rokbot.app.ui.chat.rebindInlineLinkListeners
import dev.rokbot.app.ui.components.SquircleShape
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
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
    fun richInlineCacheReusesTemplateAndRebindsFreshListeners() {
        val agents = listOf(AgentSummary(id = "bot-alpha", name = "Alpha", avatarColor = "blue"))
        val lookup = AgentMentionLookup.fromAgents(agents)
        val rules = listOf(
            ActivePluginDeepLinkRule(
                pluginId = "ci-tracker",
                pathPrefix = "/plugins/ci-tracker",
                titleZh = "构建详情",
                titleEn = "CI Build",
                icon = "bolt",
                openMode = "panel"
            )
        )
        val raw = "See [Docs](https://example.com/guide), [Build](/plugins/ci-tracker/runs/42), [Skill](sand-skill:deploy), and @Alpha."

        val entry1 = buildOrGetCachedInlineRich(
            raw = raw,
            textColor = Color.Black,
            linkColor = Color.Blue,
            inlineCodeSize = 14.sp,
            mentionLookup = lookup,
            isDark = false,
            isUserBubble = false,
            includeFavicons = true,
            activePluginDeepLinks = rules,
            isZh = false
        )
        val entry2 = buildOrGetCachedInlineRich(
            raw = raw,
            textColor = Color.Black,
            linkColor = Color.Blue,
            inlineCodeSize = 14.sp,
            mentionLookup = lookup,
            isDark = false,
            isUserBubble = false,
            includeFavicons = true,
            activePluginDeepLinks = rules,
            isZh = false
        )

        assertSame(entry1, entry2)
        assertTrue(entry1.favicons.isNotEmpty())
        assertTrue(entry1.mentions.isNotEmpty())
        assertTrue(entry1.skillIcons.isNotEmpty())

        val openedFirst = mutableListOf<String>()
        val botFirst = mutableListOf<String>()
        val bound1 = rebindInlineLinkListeners(
            template = entry1.template,
            mentionLookup = lookup,
            onOpenUrl = { openedFirst.add(it) },
            onClickBotChip = { botFirst.add(it.id) }
        )

        val openedSecond = mutableListOf<String>()
        val botSecond = mutableListOf<String>()
        val bound2 = rebindInlineLinkListeners(
            template = entry2.template,
            mentionLookup = lookup,
            onOpenUrl = { openedSecond.add(it) },
            onClickBotChip = { botSecond.add(it.id) }
        )

        // Preserves inlineContent placeholder annotations
        val inlineAnns = bound2.getStringAnnotations("androidx.compose.foundation.text.inlineContent", 0, bound2.length)
        assertTrue(inlineAnns.isNotEmpty())
        val metaAnns = bound2.getStringAnnotations("rok_link_meta", 0, bound2.length)
        assertTrue(metaAnns.isNotEmpty())

        // Clicking rebound links hits ONLY the new listener (no stale closure capture)
        val links1 = bound1.getLinkAnnotations(0, bound1.length)
        links1.forEach { la ->
            when (val item = la.item) {
                is LinkAnnotation.Url -> item.linkInteractionListener?.onClick(item)
                is LinkAnnotation.Clickable -> item.linkInteractionListener?.onClick(item)
            }
        }
        val links2 = bound2.getLinkAnnotations(0, bound2.length)
        links2.forEach { la ->
            when (val item = la.item) {
                is LinkAnnotation.Url -> item.linkInteractionListener?.onClick(item)
                is LinkAnnotation.Clickable -> item.linkInteractionListener?.onClick(item)
            }
        }

        assertEquals(
            listOf("https://example.com/guide", "/plugins/ci-tracker/runs/42", "sand-skill:deploy"),
            openedFirst
        )
        assertEquals(openedFirst, openedSecond)
        assertEquals(listOf("bot-alpha"), botFirst)
        assertEquals(listOf("bot-alpha"), botSecond)
    }

    @Test
    fun buildLinkFaviconTargetPreclassifiesAllLinkKinds() {
        val rules = listOf(
            ActivePluginDeepLinkRule(
                pluginId = "notes",
                pathPrefix = "/plugins/notes",
                titleZh = "笔记",
                titleEn = "Notes",
                icon = "sparkles"
            )
        )

        val web = buildLinkFaviconTarget("f1", "https://www.example.com/article?id=1", rules)
        assertEquals("example.com", web.host)
        assertEquals("https://www.example.com", web.origin)
        assertNull(web.fileName)
        assertFalse(web.isInAppDeepLink)

        val file = buildLinkFaviconTarget("f2", "https://cdn.example.com/files/report.pdf?download=1", rules)
        assertEquals("report.pdf", file.fileName)

        val bot = buildLinkFaviconTarget("f3", "rokbot://agent/agent-123", rules)
        assertEquals("agent-123", bot.linkedAgentId)

        val plugin = buildLinkFaviconTarget("f4", "/plugins/notes/doc/9", rules)
        assertTrue(plugin.isInAppDeepLink)
        assertEquals("sparkles", plugin.pluginIconName)
    }

    @Test
    fun aspectRatioAndLinkLiftCachesWorkAndFilterInvalidRatios() {
        putCachedImageAspectRatio("img_bad_nan", Float.NaN)
        putCachedImageAspectRatio("img_bad_zero", 0f)
        putCachedImageAspectRatio("img_bad_neg", -1.5f)
        assertNull(peekCachedImageAspectRatio("img_bad_nan"))
        assertNull(peekCachedImageAspectRatio("img_bad_zero"))
        assertNull(peekCachedImageAspectRatio("img_bad_neg"))

        putCachedImageAspectRatio("img_valid", 1.77f)
        assertEquals(1.77f, peekCachedImageAspectRatio("img_valid") ?: 0f, 0.001f)

        val text = "Check this out\nhttps://example.com/post"
        val lift1 = applyLinkLift(text, isStreaming = false)
        val lift2 = applyLinkLift(text, isStreaming = false)
        assertSame(lift1, lift2)
        assertEquals(listOf("https://example.com/post"), lift2.urls)
        assertEquals("Check this out", lift2.displayContent)
    }

    @Test
    fun squircleShapeDefaultCurvatureProducesValidOutline() {
        val outline = SquircleShape(24.dp).createOutline(
            size = Size(240f, 120f),
            layoutDirection = LayoutDirection.Ltr,
            density = Density(2f)
        )
        assertTrue(outline is Outline.Generic)
        val bounds = (outline as Outline.Generic).path.getBounds()
        assertNotNull(bounds)
        assertTrue(bounds.width > 200f && bounds.height > 100f)
    }
}
