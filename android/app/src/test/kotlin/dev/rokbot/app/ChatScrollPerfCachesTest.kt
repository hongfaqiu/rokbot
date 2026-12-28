package dev.rokbot.app

import dev.rokbot.app.ui.chat.CodeHighlighter
import dev.rokbot.app.ui.chat.RokBotMarkdownParser
import org.junit.Assert.assertSame
import org.junit.Assert.assertEquals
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
}
