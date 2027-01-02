package dev.rokbot.app

import androidx.media3.common.Player
import dev.rokbot.app.ui.chat.AudioBubbleCoordinator
import dev.rokbot.app.ui.chat.VoiceMemoPlaybackEngine
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class VoiceMemoOffscreenPlaybackTest {

    @Before
    fun setUp() {
        AudioBubbleCoordinator.resetForTest()
        AudioBubbleCoordinator.clearEngineHooksForTest()
    }

    @After
    fun tearDown() {
        AudioBubbleCoordinator.clearEngineHooksForTest()
        AudioBubbleCoordinator.resetForTest()
    }

    @Test
    fun `detachView preserves activeMemoKey when engine owns the key while unregister clears it`() {
        val ownedKeys = mutableSetOf("m1")
        AudioBubbleCoordinator.installEngineHooks(
            onPauseFallback = {},
            onAutoStartFallback = { false },
            ownsKey = { it in ownedKeys }
        )

        AudioBubbleCoordinator.register("m1", onStart = {}, onPause = {})
        AudioBubbleCoordinator.activate("m1")
        assertEquals("m1", AudioBubbleCoordinator.activeMemoKey.value)

        // Scrolling off-screen calls detachView -> active playback stays alive!
        AudioBubbleCoordinator.detachView("m1")
        assertEquals("m1", AudioBubbleCoordinator.activeMemoKey.value)

        // Non-owned key clears cleanly on detachView
        AudioBubbleCoordinator.register("m2", onStart = {}, onPause = {})
        AudioBubbleCoordinator.activate("m2")
        AudioBubbleCoordinator.detachView("m2")
        assertNull(AudioBubbleCoordinator.activeMemoKey.value)

        // Legacy unregister still clears activeMemoKey unconditionally
        AudioBubbleCoordinator.register("m1", onStart = {}, onPause = {})
        AudioBubbleCoordinator.activate("m1")
        AudioBubbleCoordinator.unregister("m1")
        assertNull(AudioBubbleCoordinator.activeMemoKey.value)
    }

    @Test
    fun `activating another memo invokes engine pause fallback for detached playing memo`() {
        val paused = mutableListOf<String>()
        AudioBubbleCoordinator.installEngineHooks(
            onPauseFallback = { paused += it },
            onAutoStartFallback = { false },
            ownsKey = { it == "m1" }
        )

        AudioBubbleCoordinator.register("m1", onStart = {}, onPause = { paused += "view:m1" })
        AudioBubbleCoordinator.activate("m1")
        AudioBubbleCoordinator.detachView("m1")

        // m1 is off-screen; starting m2 must pause m1 via engine fallback (not view callback)
        AudioBubbleCoordinator.register("m2", onStart = {}, onPause = {})
        AudioBubbleCoordinator.activate("m2")

        assertEquals(listOf("m1"), paused)
        assertEquals("m2", AudioBubbleCoordinator.activeMemoKey.value)

        // pauseActive on detached m2 also invokes fallback
        AudioBubbleCoordinator.detachView("m2")
        AudioBubbleCoordinator.activate("m1")
        AudioBubbleCoordinator.detachView("m1")
        AudioBubbleCoordinator.pauseActive("m1")
        assertEquals(listOf("m1", "m1"), paused)
        assertNull(AudioBubbleCoordinator.activeMemoKey.value)
    }

    @Test
    fun `onPlaybackEnded prefers engine auto-start for off-screen next memo and falls back to scroll`() {
        val engineStarted = mutableListOf<String>()
        val scrolledTo = mutableListOf<String>()
        val engineCanStart = mutableSetOf("k2")

        AudioBubbleCoordinator.installEngineHooks(
            onPauseFallback = {},
            onAutoStartFallback = { key ->
                if (key in engineCanStart) {
                    engineStarted += key
                    true
                } else {
                    false
                }
            },
            ownsKey = { false }
        )

        AudioBubbleCoordinator.updatePlaylistOrder(
            agentId = "bot-1",
            orderedMemos = listOf("k1" to "e1", "k2" to "e2", "k3" to "e3"),
            onScrollToEntry = { scrolledTo += it }
        )
        AudioBubbleCoordinator.setAutoAdvanceEnabled(true)
        AudioBubbleCoordinator.activate("k1")

        // k2 is off-screen but engine can play it directly -> no scroll jump!
        assertTrue(AudioBubbleCoordinator.onPlaybackEnded("k1"))
        assertEquals(listOf("k2"), engineStarted)
        assertEquals("k2", AudioBubbleCoordinator.activeMemoKey.value)
        assertTrue(scrolledTo.isEmpty())

        // k3 is off-screen and engine has no source -> falls back to scrollToEntryCallback
        assertTrue(AudioBubbleCoordinator.onPlaybackEnded("k2"))
        assertEquals(listOf("e3"), scrolledTo)
        assertEquals("k3", AudioBubbleCoordinator.activeMemoKey.value)

        // Last memo stops cleanly
        assertFalse(AudioBubbleCoordinator.onPlaybackEnded("k3"))
        assertNull(AudioBubbleCoordinator.activeMemoKey.value)
    }

    @Test
    fun `rebindKey migrates active and lastInteracted keys without dropping playback`() {
        AudioBubbleCoordinator.installEngineHooks(
            onPauseFallback = {},
            onAutoStartFallback = { false },
            ownsKey = { it == "old" || it == "new" }
        )
        AudioBubbleCoordinator.register("old", onStart = {}, onPause = {})
        AudioBubbleCoordinator.activate("old")
        AudioBubbleCoordinator.detachView("old")

        AudioBubbleCoordinator.rebindKey("old", "new")
        assertEquals("new", AudioBubbleCoordinator.activeMemoKey.value)
        assertEquals("new", AudioBubbleCoordinator.lastInteractedMemoKey.value)
    }

    @Test
    fun `stopIfAgent only affects matching agent and leaves other agents untouched`() {
        // With no active player, stopIfAgent must be a safe no-op even on JVM unit tests
        VoiceMemoPlaybackEngine.attachCoordinatorHooks()
        AudioBubbleCoordinator.activate("bot-1:e1")
        VoiceMemoPlaybackEngine.stopIfAgent("bot-2")
        assertEquals("bot-1:e1", AudioBubbleCoordinator.activeMemoKey.value)
    }

    @Test
    fun `shouldPreserveLiveStreamOnFinalize preserves loading buffering and paused live streams`() {
        // Active playing -> preserve
        assertTrue(
            VoiceMemoPlaybackEngine.shouldPreserveLiveStreamOnFinalize(
                isPlaying = true,
                isLoading = false,
                hasPlayer = true,
                playWhenReady = true,
                playbackState = Player.STATE_READY,
                hasQueuedSeek = false
            )
        )
        // Loading -> preserve (must not tear down before first buffer)
        assertTrue(
            VoiceMemoPlaybackEngine.shouldPreserveLiveStreamOnFinalize(
                isPlaying = false,
                isLoading = true,
                hasPlayer = false,
                playWhenReady = false,
                playbackState = Player.STATE_IDLE,
                hasQueuedSeek = false
            )
        )
        // Buffering with playWhenReady -> preserve even when isPlaying is temporarily false
        assertTrue(
            VoiceMemoPlaybackEngine.shouldPreserveLiveStreamOnFinalize(
                isPlaying = false,
                isLoading = false,
                hasPlayer = true,
                playWhenReady = true,
                playbackState = Player.STATE_BUFFERING,
                hasQueuedSeek = false
            )
        )
        // Paused non-ended live stream with no pending seek -> preserve
        assertTrue(
            VoiceMemoPlaybackEngine.shouldPreserveLiveStreamOnFinalize(
                isPlaying = false,
                isLoading = false,
                hasPlayer = true,
                playWhenReady = false,
                playbackState = Player.STATE_READY,
                hasQueuedSeek = false
            )
        )
        // Paused live stream WITH pending seek -> transition to finalized audio
        assertFalse(
            VoiceMemoPlaybackEngine.shouldPreserveLiveStreamOnFinalize(
                isPlaying = false,
                isLoading = false,
                hasPlayer = true,
                playWhenReady = false,
                playbackState = Player.STATE_READY,
                hasQueuedSeek = true
            )
        )
        // Ended live stream -> do not preserve
        assertFalse(
            VoiceMemoPlaybackEngine.shouldPreserveLiveStreamOnFinalize(
                isPlaying = false,
                isLoading = false,
                hasPlayer = true,
                playWhenReady = true,
                playbackState = Player.STATE_ENDED,
                hasQueuedSeek = false
            )
        )
        // Idle / missing player -> do not preserve
        assertFalse(
            VoiceMemoPlaybackEngine.shouldPreserveLiveStreamOnFinalize(
                isPlaying = false,
                isLoading = false,
                hasPlayer = false,
                playWhenReady = false,
                playbackState = Player.STATE_IDLE,
                hasQueuedSeek = false
            )
        )
    }

    @Test
    fun `ownsKey returns false when idle and respects rebindKey during offscreen ownership`() {
        VoiceMemoPlaybackEngine.attachCoordinatorHooks()
        assertFalse(VoiceMemoPlaybackEngine.ownsKey("bot-1:e1"))

        val owned = mutableSetOf("bot-1:e1:temp")
        AudioBubbleCoordinator.installEngineHooks(
            onPauseFallback = {},
            onAutoStartFallback = { false },
            ownsKey = { it in owned }
        )
        AudioBubbleCoordinator.activate("bot-1:e1:temp")
        AudioBubbleCoordinator.detachView("bot-1:e1:temp")
        assertEquals("bot-1:e1:temp", AudioBubbleCoordinator.activeMemoKey.value)

        owned.remove("bot-1:e1:temp")
        owned.add("bot-1:e1:/audio/final.mp3")
        AudioBubbleCoordinator.rebindKey("bot-1:e1:temp", "bot-1:e1:/audio/final.mp3")
        assertEquals("bot-1:e1:/audio/final.mp3", AudioBubbleCoordinator.activeMemoKey.value)
        // Detaching the newly bound view still preserves playback because engine owns rebound key
        AudioBubbleCoordinator.detachView("bot-1:e1:/audio/final.mp3")
        assertEquals("bot-1:e1:/audio/final.mp3", AudioBubbleCoordinator.activeMemoKey.value)
    }

    @Test
    fun `updatePlaylistOrder rebinds pendingAutoStartKey when offscreen synthesizing memo finalizes and clears if removed`() {
        val engineStarted = mutableListOf<String>()
        val scrolledTo = mutableListOf<String>()
        val engineAvailable = mutableSetOf<String>()

        AudioBubbleCoordinator.installEngineHooks(
            onPauseFallback = {},
            onAutoStartFallback = { key ->
                if (key in engineAvailable) {
                    engineStarted += key
                    true
                } else {
                    false
                }
            },
            ownsKey = { false }
        )

        val k1 = "bot-1:e1:/audio/m1.mp3"
        val k2Synth = "bot-1:e2:voice-e2.mp3:111:3000"
        val k2Ready = "bot-1:e2:/audio/m2.mp3"

        AudioBubbleCoordinator.updatePlaylistOrder(
            agentId = "bot-1",
            orderedMemos = listOf(k1 to "e1", k2Synth to "e2"),
            onScrollToEntry = { scrolledTo += it }
        )
        AudioBubbleCoordinator.setAutoAdvanceEnabled(true)
        AudioBubbleCoordinator.activate(k1)

        // k2Synth is off-screen and not in engine yet -> sets pendingAutoStartKey = k2Synth and scrolls to e2
        assertTrue(AudioBubbleCoordinator.onPlaybackEnded(k1))
        assertEquals(listOf("e2"), scrolledTo)
        assertEquals(k2Synth, AudioBubbleCoordinator.activeMemoKey.value)

        // Before view attaches, k2 finishes synthesis and its key changes k2Synth -> k2Ready
        engineAvailable.add(k2Ready)
        AudioBubbleCoordinator.updatePlaylistOrder(
            agentId = "bot-1",
            orderedMemos = listOf(k1 to "e1", k2Ready to "e2"),
            onScrollToEntry = { scrolledTo += it }
        )
        assertEquals(listOf(k2Ready), engineStarted)
        assertEquals(k2Ready, AudioBubbleCoordinator.activeMemoKey.value)

        // If a pending target disappears from the playlist, pending lock clears so claimAutoPlayIfIdle is not wedged
        val k3Synth = "bot-1:e3:voice-e3.mp3:222:3000"
        AudioBubbleCoordinator.updatePlaylistOrder(
            agentId = "bot-1",
            orderedMemos = listOf(k2Ready to "e2", k3Synth to "e3"),
            onScrollToEntry = { scrolledTo += it }
        )
        assertTrue(AudioBubbleCoordinator.onPlaybackEnded(k2Ready))
        assertEquals(k3Synth, AudioBubbleCoordinator.activeMemoKey.value)
        assertFalse(AudioBubbleCoordinator.claimAutoPlayIfIdle("bot-1:e4:/audio/m4.mp3"))

        // Remove e3 from playlist -> stale pendingAutoStartKey & activeKey are cleared
        AudioBubbleCoordinator.updatePlaylistOrder(
            agentId = "bot-1",
            orderedMemos = listOf(k2Ready to "e2"),
            onScrollToEntry = { scrolledTo += it }
        )
        assertNull(AudioBubbleCoordinator.activeMemoKey.value)
        assertTrue(AudioBubbleCoordinator.claimAutoPlayIfIdle("bot-1:e4:/audio/m4.mp3"))

        // Multi-attachment entry: pending second attachment rebinds to ordinal 1, not ordinal 0
        AudioBubbleCoordinator.pauseActive()
        val kMulti0 = "bot-1:e5:/audio/att0.mp3"
        val kMulti1Synth = "bot-1:e5:voice-e5-1.mp3:555:3000"
        val kMulti1Ready = "bot-1:e5:/audio/att1.mp3"
        AudioBubbleCoordinator.updatePlaylistOrder(
            agentId = "bot-1",
            orderedMemos = listOf(kMulti0 to "e5", kMulti1Synth to "e5"),
            onScrollToEntry = { scrolledTo += it }
        )
        AudioBubbleCoordinator.activate(kMulti0)
        assertTrue(AudioBubbleCoordinator.onPlaybackEnded(kMulti0))
        assertEquals(kMulti1Synth, AudioBubbleCoordinator.activeMemoKey.value)

        engineAvailable.add(kMulti1Ready)
        AudioBubbleCoordinator.updatePlaylistOrder(
            agentId = "bot-1",
            orderedMemos = listOf(kMulti0 to "e5", kMulti1Ready to "e5"),
            onScrollToEntry = { scrolledTo += it }
        )
        assertEquals(kMulti1Ready, AudioBubbleCoordinator.activeMemoKey.value)
        assertEquals(listOf(k2Ready, kMulti1Ready), engineStarted)
    }
}
