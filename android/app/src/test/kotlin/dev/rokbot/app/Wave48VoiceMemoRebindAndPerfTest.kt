package dev.rokbot.app

import android.content.Context
import android.os.Looper
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import dev.rokbot.app.data.local.LocalCacheDb
import dev.rokbot.app.data.model.AttachmentRef
import dev.rokbot.app.data.remote.HostApiService
import dev.rokbot.app.data.remote.HostEventStream
import dev.rokbot.app.data.repo.ChatRepository
import dev.rokbot.app.data.repo.NormalizedChatItem
import dev.rokbot.app.ui.chat.AudioBubbleCoordinator
import dev.rokbot.app.ui.chat.PREF_VOICE_MEMO_AUTO_ADVANCE
import dev.rokbot.app.ui.chat.VoiceMemoPlaybackEngine
import dev.rokbot.app.ui.chat.VoiceMemoPlaybackRegistry
import dev.rokbot.app.ui.chat.VoiceMemoSource
import dev.rokbot.app.ui.chat.buildOrderedVoiceMemoSources
import dev.rokbot.app.ui.chat.buildVoiceMemoKey
import dev.rokbot.app.ui.chat.extractVoiceMemoPlaylistSignature
import dev.rokbot.nativeapp.Storage
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows
import org.robolectric.annotation.Config
import java.io.File
import java.lang.reflect.Proxy
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class Wave48VoiceMemoRebindAndPerfTest {
    private lateinit var context: Context
    private lateinit var db: LocalCacheDb
    private lateinit var repository: ChatRepository

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        val client = OkHttpClient()
        val api = HostApiService(context, client)
        val stream = HostEventStream(context, client) { null }
        db = Room.inMemoryDatabaseBuilder(context, LocalCacheDb::class.java)
            .allowMainThreadQueries()
            .build()
        repository = ChatRepository(context, api, stream, db)
        AudioBubbleCoordinator.resetForTest()
        AudioBubbleCoordinator.clearEngineHooksForTest()
        VoiceMemoPlaybackEngine.attachCoordinatorHooks()
    }

    @After
    fun tearDown() {
        AudioBubbleCoordinator.clearEngineHooksForTest()
        AudioBubbleCoordinator.resetForTest()
        db.close()
    }

    private fun fakeExoPlayer(
        playing: AtomicBoolean,
        positionMs: AtomicLong,
        durationMs: Long = 6000L
    ): ExoPlayer {
        return Proxy.newProxyInstance(
            ExoPlayer::class.java.classLoader,
            arrayOf(ExoPlayer::class.java)
        ) { _, method, _ ->
            when (method.name) {
                "isPlaying" -> playing.get()
                "getPlayWhenReady" -> playing.get()
                "getPlaybackState" -> Player.STATE_READY
                "getDuration" -> durationMs
                "getCurrentPosition" -> positionMs.get()
                "equals" -> false
                "hashCode" -> 0
                "toString" -> "FakeExoPlayer"
                else -> when (method.returnType) {
                    java.lang.Boolean.TYPE -> false
                    java.lang.Integer.TYPE -> 0
                    java.lang.Long.TYPE -> 0L
                    java.lang.Float.TYPE -> 0f
                    java.lang.Double.TYPE -> 0.0
                    else -> null
                }
            }
        } as ExoPlayer
    }

    @Test
    fun `VoiceMemoPlaybackRegistry rebindKey migrates seekHandler and snapshot without leaking`() {
        val oldKey = "bot-1:e1:voice.mp3:123:5000"
        val newKey = "bot-1:e1:/audio/final.mp3"
        val unrelatedKey = "bot-2:e9:/audio/other.mp3"
        val seekCalls = mutableListOf<Long>()
        val handler: (Long) -> Unit = { pos -> seekCalls += pos }
        val unrelatedHandler: (Long) -> Unit = {}

        VoiceMemoPlaybackRegistry.register(oldKey, handler)
        VoiceMemoPlaybackRegistry.register(unrelatedKey, unrelatedHandler)
        VoiceMemoPlaybackRegistry.updateState(oldKey, isPlaying = true, positionMs = 1500L, durationMs = 5000L)

        // Same-key rebind is a safe no-op
        VoiceMemoPlaybackRegistry.rebindKey(oldKey, oldKey)
        assertEquals(oldKey, VoiceMemoPlaybackRegistry.snapshot.value.activeKey)

        // Rebind migrates seekHandler and snapshot.activeKey while preserving playback metrics
        VoiceMemoPlaybackRegistry.rebindKey(oldKey, newKey)
        val snap = VoiceMemoPlaybackRegistry.snapshot.value
        assertEquals(newKey, snap.activeKey)
        assertTrue(snap.isPlaying)
        assertEquals(1500L, snap.positionMs)
        assertEquals(5000L, snap.durationMs)

        // Old key is removed (no leak), new key handles seeks
        assertFalse(VoiceMemoPlaybackRegistry.seekTo(oldKey, 2100L))
        assertTrue(VoiceMemoPlaybackRegistry.seekTo(newKey, 2100L))
        assertEquals(listOf(2100L), seekCalls)
        assertEquals(2100L, VoiceMemoPlaybackRegistry.snapshot.value.positionMs)

        // Unregistering with the rebound key cleans up completely
        VoiceMemoPlaybackRegistry.unregister(newKey, handler)
        assertFalse(VoiceMemoPlaybackRegistry.seekTo(newKey, 900L))
        assertNull(VoiceMemoPlaybackRegistry.snapshot.value.activeKey)

        // Rebinding when newKey already has a handler does not overwrite newKey and ignores unrelated activeKey
        val existingNewHandlerCalls = mutableListOf<Long>()
        val existingNewHandler: (Long) -> Unit = { existingNewHandlerCalls += it }
        VoiceMemoPlaybackRegistry.register(oldKey, handler)
        VoiceMemoPlaybackRegistry.register(newKey, existingNewHandler)
        VoiceMemoPlaybackRegistry.updateState(unrelatedKey, isPlaying = true, positionMs = 300L, durationMs = 2000L)

        VoiceMemoPlaybackRegistry.rebindKey(oldKey, newKey)
        assertEquals(unrelatedKey, VoiceMemoPlaybackRegistry.snapshot.value.activeKey)
        assertFalse(VoiceMemoPlaybackRegistry.seekTo(oldKey, 500L))
        assertTrue(VoiceMemoPlaybackRegistry.seekTo(newKey, 750L))
        assertEquals(listOf(750L), existingNewHandlerCalls)
        assertEquals(listOf(2100L), seekCalls)

        VoiceMemoPlaybackRegistry.unregister(newKey, existingNewHandler)
        VoiceMemoPlaybackRegistry.unregister(unrelatedKey, unrelatedHandler)
    }

    @Test
    fun `onSourceUpdated rebinds registry and keeps startProgressPolling ticking after synthesizing finalizes`() {
        val synthRef = AttachmentRef(
            kind = "audio",
            fileName = "voice-1.mp3",
            transcript = "Hello world",
            durationMs = 6000L,
            audioStatus = "synthesizing",
            liveStreamUrl = "/api/agents/bot-1/voice-live/e1"
        )
        val synthKey = buildVoiceMemoKey("bot-1", synthRef, "Hello world", 6000L, entryId = "e1")
        val synthSource = VoiceMemoSource(
            memoKey = synthKey,
            agentId = "bot-1",
            entryId = "e1",
            ref = synthRef,
            isUser = false,
            transcript = "Hello world",
            estimatedFallbackMs = 6000L,
            isZh = false,
            repository = repository
        )

        val readyRef = AttachmentRef(
            kind = "audio",
            path = "/api/agents/bot-1/media/voice-1.mp3",
            fileName = "voice-1.mp3",
            transcript = "Hello world",
            durationMs = 6000L
        )
        val readyKey = buildVoiceMemoKey("bot-1", readyRef, "Hello world", 6000L, entryId = "e1")
        assertNotEquals(synthKey, readyKey)
        val readySource = synthSource.copy(memoKey = readyKey, ref = readyRef)

        val playing = AtomicBoolean(true)
        val positionMs = AtomicLong(1100L)
        val testPlayer = fakeExoPlayer(playing = playing, positionMs = positionMs, durationMs = 6000L)
        val seekCalls = mutableListOf<Long>()

        VoiceMemoPlaybackEngine.attachTestPlayerForUnitTest(
            source = synthSource,
            testPlayer = testPlayer,
            seekHandler = { pos -> seekCalls += pos },
            isLive = true
        )

        Shadows.shadowOf(Looper.getMainLooper()).idle()
        assertEquals(synthKey, VoiceMemoPlaybackRegistry.snapshot.value.activeKey)
        assertEquals(1100L, VoiceMemoPlaybackRegistry.snapshot.value.positionMs)

        // Finalize synthesizing -> ready while playback + polling are active
        VoiceMemoPlaybackEngine.onSourceUpdated(context, readySource)

        assertEquals(readyKey, AudioBubbleCoordinator.activeMemoKey.value)
        assertEquals(readyKey, VoiceMemoPlaybackEngine.state.value.activeKey)
        assertEquals(readyKey, VoiceMemoPlaybackRegistry.snapshot.value.activeKey)
        assertFalse(VoiceMemoPlaybackRegistry.seekTo(synthKey, 2000L))
        assertTrue(VoiceMemoPlaybackRegistry.seekTo(readyKey, 2000L))
        assertEquals(listOf(2000L), seekCalls)

        // Advance playback position and let startProgressPolling tick past 80ms delay
        positionMs.set(2450L)
        Shadows.shadowOf(Looper.getMainLooper()).idleFor(120L, TimeUnit.MILLISECONDS)

        assertEquals(2450L, VoiceMemoPlaybackEngine.state.value.positionMs)
        assertEquals(readyKey, VoiceMemoPlaybackRegistry.snapshot.value.activeKey)
        assertEquals(2450L, VoiceMemoPlaybackRegistry.snapshot.value.positionMs)

        // Stop polling before resetForTest and verify cleanup leaves zero registry leaks
        playing.set(false)
        Shadows.shadowOf(Looper.getMainLooper()).idleFor(120L, TimeUnit.MILLISECONDS)
        VoiceMemoPlaybackEngine.resetForTest()

        assertFalse(VoiceMemoPlaybackRegistry.seekTo(readyKey, 100L))
        assertNull(VoiceMemoPlaybackRegistry.snapshot.value.activeKey)
    }

    @Test
    fun `extractVoiceMemoPlaylistSignature avoids rebuilds across SSE streaming tokens`() {
        // Empty / text-only chat returns singleton emptyList()
        val textOnly = listOf(
            NormalizedChatItem.MessageBubble(
                entryId = "t1",
                seq = 1L,
                timestampMs = 100L,
                isUser = false,
                content = "Streaming token 1",
                isStreaming = true,
                author = null,
                senderName = "Bot",
                attachments = emptyList(),
                replyTo = null,
                localStatus = null,
                localError = null,
                clientNonce = null,
                voiceMemo = false
            )
        )
        assertSame(emptyList<Any>(), extractVoiceMemoPlaylistSignature(textOnly))

        val audioRef = AttachmentRef(
            kind = "audio",
            path = "/media/m1.mp3",
            fileName = "m1.mp3",
            mimeType = "audio/mpeg",
            durationMs = 4200L,
            transcript = "Audio transcript"
        )
        val voiceMsg = NormalizedChatItem.MessageBubble(
            entryId = "v1",
            seq = 2L,
            timestampMs = 200L,
            isUser = false,
            content = "Audio transcript",
            isStreaming = false,
            author = null,
            senderName = "Bot",
            attachments = listOf(audioRef),
            replyTo = null,
            localStatus = null,
            localError = null,
            clientNonce = null,
            voiceMemo = true
        )
        val textVoiceMsg = NormalizedChatItem.MessageBubble(
            entryId = "v2",
            seq = 3L,
            timestampMs = 300L,
            isUser = false,
            content = "Text-only fallback memo",
            isStreaming = false,
            author = null,
            senderName = "Bot",
            attachments = emptyList(),
            replyTo = null,
            localStatus = null,
            localError = null,
            clientNonce = null,
            voiceMemo = true
        )
        val userTileFallback = NormalizedChatItem.UserAttachmentTile(
            entryId = "u1",
            seq = 4L,
            timestampMs = 400L,
            filePath = "/local/u1.m4a",
            fileName = "u1.m4a",
            mimeType = "audio/mp4",
            localStatus = null,
            localError = null,
            clientNonce = null,
            durationMs = 3100L,
            transcript = "User voice",
            voiceMemo = true
        )

        var lastSignature = extractVoiceMemoPlaylistSignature(listOf(voiceMsg, textVoiceMsg, userTileFallback, textOnly[0]))
        var lastSources = buildOrderedVoiceMemoSources(lastSignature, "bot-1", isZh = false, repository = repository)
        var buildCount = 1
        assertEquals(3, lastSources.size)

        // Simulate 50 SSE streaming text tokens + non-audio item churn
        for (token in 1..50) {
            val streamedItems = listOf(
                voiceMsg.copy(
                    reactions = mapOf("👍" to listOf("u")),
                    content = "Ignored because ref.transcript is non-blank $token",
                    attachments = listOf(audioRef, AttachmentRef(kind = "image", path = "/img/$token.png"))
                ),
                textVoiceMsg,
                userTileFallback,
                textOnly[0].copy(content = "Streaming token $token")
            )
            val sig = extractVoiceMemoPlaylistSignature(streamedItems)
            assertEquals(lastSignature, sig)
            if (sig != lastSignature) {
                lastSignature = sig
                lastSources = buildOrderedVoiceMemoSources(sig, "bot-1", isZh = false, repository = repository)
                buildCount++
            }
        }
        assertEquals("Plain SSE streaming tokens must never trigger VoiceMemoSource rebuilds", 1, buildCount)

        // Mutating an audio field (e.g. synthesizing -> ready resolvedPath) MUST invalidate signature and rebuild
        val updatedVoiceMsg = voiceMsg.copy(
            attachments = listOf(audioRef.copy(path = "/media/m1_final.mp3"))
        )
        val updatedSig = extractVoiceMemoPlaylistSignature(listOf(updatedVoiceMsg, textVoiceMsg, userTileFallback, textOnly[0]))
        assertNotEquals(lastSignature, updatedSig)
        val rebuiltSources = buildOrderedVoiceMemoSources(updatedSig, "bot-1", isZh = false, repository = repository)
        assertEquals(3, rebuiltSources.size)
        assertTrue(rebuiltSources[0].memoKey.contains("/media/m1_final.mp3"))
    }

    @Test
    fun `loadAndPlay increments loadGeneration once on cold start switch and auto-advance and togglePlay cancels loading`() {
        VoiceMemoPlaybackEngine.resetForTest()
        try {
            val emptyRef1 = AttachmentRef(kind = "audio", fileName = "empty-1.mp3", durationMs = 3000L)
            val emptyRef2 = AttachmentRef(kind = "audio", fileName = "empty-2.mp3", durationMs = 3000L)
            val key1 = buildVoiceMemoKey("bot-1", emptyRef1, null, 3000L, entryId = "e1")
            val key2 = buildVoiceMemoKey("bot-1", emptyRef2, null, 3000L, entryId = "e2")
            val src1 = VoiceMemoSource(
                memoKey = key1,
                agentId = "bot-1",
                entryId = "e1",
                ref = emptyRef1,
                isUser = false,
                transcript = null,
                estimatedFallbackMs = 3000L,
                isZh = false,
                repository = repository
            )
            val src2 = src1.copy(memoKey = key2, entryId = "e2", ref = emptyRef2)

            // 0. Direct single-bump invariant on prepareActiveSlot(bumpGeneration = true)
            //    for cold start, same-key reload, same-key non-bump, and switching to a different memo.
            val baseGen = VoiceMemoPlaybackEngine.currentLoadGenerationForTest()
            val coldSlotGen = VoiceMemoPlaybackEngine.prepareActiveSlot(
                src1,
                waiting = false,
                loading = true,
                bumpGeneration = true
            )
            assertEquals(baseGen + 1L, coldSlotGen)
            assertEquals(coldSlotGen, VoiceMemoPlaybackEngine.currentLoadGenerationForTest())

            val sameKeyBumpGen = VoiceMemoPlaybackEngine.prepareActiveSlot(
                src1,
                waiting = false,
                loading = true,
                bumpGeneration = true
            )
            assertEquals(coldSlotGen + 1L, sameKeyBumpGen)
            assertEquals(sameKeyBumpGen, VoiceMemoPlaybackEngine.currentLoadGenerationForTest())

            val sameKeyNoBumpGen = VoiceMemoPlaybackEngine.prepareActiveSlot(
                src1,
                waiting = false,
                loading = false,
                bumpGeneration = false
            )
            assertEquals(sameKeyBumpGen, sameKeyNoBumpGen)
            assertEquals(sameKeyBumpGen, VoiceMemoPlaybackEngine.currentLoadGenerationForTest())

            val switchSlotGen = VoiceMemoPlaybackEngine.prepareActiveSlot(
                src2,
                waiting = false,
                loading = true,
                bumpGeneration = true
            )
            assertEquals(sameKeyBumpGen + 1L, switchSlotGen)
            assertEquals(switchSlotGen, VoiceMemoPlaybackEngine.currentLoadGenerationForTest())

            // Reset to cold state before end-to-end togglePlay / switch / auto-advance checks.
            AudioBubbleCoordinator.resetForTest()
            VoiceMemoPlaybackEngine.attachCoordinatorHooks()

            // 1. Cold start first click must not drop loadAndPlay result via double generation increment
            //    (previously activeSource evaluated to null, leaving isLoading=true and loadError=null forever).
            VoiceMemoPlaybackEngine.togglePlay(context, src1)
            Shadows.shadowOf(Looper.getMainLooper()).idle()
            assertEquals(src1.memoKey, VoiceMemoPlaybackEngine.state.value.activeKey)
            assertFalse(VoiceMemoPlaybackEngine.state.value.isLoading)
            assertEquals("Unable to load audio", VoiceMemoPlaybackEngine.state.value.loadError)

            // 2. Switching to another voice memo settles cleanly on the first tap (no stuck spinner).
            VoiceMemoPlaybackEngine.togglePlay(context, src2)
            Shadows.shadowOf(Looper.getMainLooper()).idle()
            assertEquals(src2.memoKey, VoiceMemoPlaybackEngine.state.value.activeKey)
            assertFalse(VoiceMemoPlaybackEngine.state.value.isLoading)
            assertEquals("Unable to load audio", VoiceMemoPlaybackEngine.state.value.loadError)

            // 3. Auto-advance from src1 -> src2 (switching = true) settles cleanly instead of getting stuck loading.
            VoiceMemoPlaybackEngine.updatePlaylistSources(context, "bot-1", listOf(src1, src2))
            AudioBubbleCoordinator.updatePlaylistOrder(
                agentId = "bot-1",
                orderedMemos = listOf(src1.memoKey to "e1", src2.memoKey to "e2")
            )
            AudioBubbleCoordinator.setAutoAdvanceEnabled(true)
            VoiceMemoPlaybackEngine.prepareActiveSlot(src1, waiting = false, loading = false)
            AudioBubbleCoordinator.activate(src1.memoKey)
            assertTrue(AudioBubbleCoordinator.onPlaybackEnded(src1.memoKey))
            Shadows.shadowOf(Looper.getMainLooper()).idle()
            assertEquals(src2.memoKey, VoiceMemoPlaybackEngine.state.value.activeKey)
            assertFalse(VoiceMemoPlaybackEngine.state.value.isLoading)
            assertEquals("Unable to load audio", VoiceMemoPlaybackEngine.state.value.loadError)

            // 4. Tapping the active memo while loading cancels loading cleanly and advances generation.
            AudioBubbleCoordinator.activate(src1.memoKey)
            val loadGen = VoiceMemoPlaybackEngine.prepareActiveSlot(
                src1,
                waiting = false,
                loading = true,
                bumpGeneration = true
            )
            assertTrue(VoiceMemoPlaybackEngine.state.value.isLoading)
            VoiceMemoPlaybackEngine.togglePlay(context, src1)
            assertFalse(VoiceMemoPlaybackEngine.state.value.isLoading)
            assertNull(AudioBubbleCoordinator.activeMemoKey.value)
            assertTrue(VoiceMemoPlaybackEngine.currentLoadGenerationForTest() > loadGen)
        } finally {
            VoiceMemoPlaybackEngine.resetForTest()
        }
    }

    @Test
    fun `idle synthesizing assistant memo auto-plays on finalize despite memoKey changing and respects user cancel`() {
        AudioBubbleCoordinator.resetForTest()
        VoiceMemoPlaybackEngine.attachCoordinatorHooks()
        AudioBubbleCoordinator.setAutoAdvanceEnabled(true)

        val synthRef = AttachmentRef(
            kind = "audio",
            fileName = "voice-e2.mp3",
            transcript = "Next voice reply",
            durationMs = 4000L,
            audioStatus = "synthesizing"
        )
        val synthKey = buildVoiceMemoKey("bot-1", synthRef, "Next voice reply", 4000L, entryId = "e2")
        val synthSrc = VoiceMemoSource(
            memoKey = synthKey,
            agentId = "bot-1",
            entryId = "e2",
            ref = synthRef,
            isUser = false,
            transcript = "Next voice reply",
            estimatedFallbackMs = 4000L,
            isZh = false,
            repository = repository
        )

        val readyRef = AttachmentRef(
            kind = "audio",
            path = "/media/e2_final.mp3",
            fileName = "e2_final.mp3",
            transcript = "Next voice reply",
            durationMs = 4000L,
            audioStatus = "ready"
        )
        val readyKey = buildVoiceMemoKey("bot-1", readyRef, "Next voice reply", 4000L, entryId = "e2")
        assertNotEquals(synthKey, readyKey)
        val readySrc = synthSrc.copy(memoKey = readyKey, ref = readyRef)

        // 1. M2 arrives synthesizing while coordinator is idle (currentSource is null)
        VoiceMemoPlaybackEngine.onSourceUpdated(context, synthSrc)
        assertNull(AudioBubbleCoordinator.activeMemoKey.value)

        // 2. M2 finalizes into a new memoKey -> must claim autoplay and start loading M2
        VoiceMemoPlaybackEngine.onSourceUpdated(context, readySrc)
        assertEquals(readyKey, AudioBubbleCoordinator.activeMemoKey.value)
        assertEquals(readyKey, VoiceMemoPlaybackEngine.state.value.activeKey)

        // 3. If user explicitly cancels waiting during synthesis, finalizing under a new memoKey must NOT auto-play
        AudioBubbleCoordinator.resetForTest()
        VoiceMemoPlaybackEngine.attachCoordinatorHooks()
        AudioBubbleCoordinator.setAutoAdvanceEnabled(true)

        val synth3 = synthSrc.copy(
            memoKey = buildVoiceMemoKey("bot-1", synthRef, "Next voice reply", 4000L, entryId = "e3"),
            entryId = "e3"
        )
        val ready3 = readySrc.copy(
            memoKey = buildVoiceMemoKey("bot-1", readyRef, "Next voice reply", 4000L, entryId = "e3"),
            entryId = "e3"
        )
        VoiceMemoPlaybackEngine.togglePlay(context, synth3)
        assertTrue(VoiceMemoPlaybackEngine.state.value.waitingForSynthesis)
        VoiceMemoPlaybackEngine.togglePlay(context, synth3) // user cancels waiting
        assertNull(AudioBubbleCoordinator.activeMemoKey.value)

        VoiceMemoPlaybackEngine.onSourceUpdated(context, ready3)
        assertNull(AudioBubbleCoordinator.activeMemoKey.value)
        assertNull(VoiceMemoPlaybackEngine.state.value.activeKey)
    }

    @Test
    fun `direct ready assistant arrival auto-plays when idle without replaying initial history or older pages`() {
        AudioBubbleCoordinator.resetForTest()
        VoiceMemoPlaybackEngine.attachCoordinatorHooks()
        AudioBubbleCoordinator.setAutoAdvanceEnabled(true)

        fun readySource(entryId: String, isUser: Boolean = false): VoiceMemoSource {
            val ref = AttachmentRef(
                kind = "audio",
                path = "/media/$entryId.mp3",
                fileName = "$entryId.mp3",
                transcript = "Transcript $entryId",
                durationMs = 3000L,
                audioStatus = "ready"
            )
            val key = buildVoiceMemoKey("bot-1", ref, ref.transcript, 3000L, entryId = entryId)
            return VoiceMemoSource(
                memoKey = key,
                agentId = "bot-1",
                entryId = entryId,
                ref = ref,
                isUser = isUser,
                transcript = ref.transcript,
                estimatedFallbackMs = 3000L,
                isZh = false,
                repository = repository
            )
        }

        val m0 = readySource("e0")
        val m1 = readySource("e1")
        val u1 = readySource("u1", isUser = true)
        val m2 = readySource("e2")

        // Initial seed when chat finishes loading must NOT auto-play history
        VoiceMemoPlaybackEngine.updatePlaylistSources(context, "bot-1", listOf(m1), allowAutoPlayNewArrivals = true)
        assertNull(AudioBubbleCoordinator.activeMemoKey.value)

        // Prepending older history page must NOT auto-play
        VoiceMemoPlaybackEngine.updatePlaylistSources(context, "bot-1", listOf(m0, m1), allowAutoPlayNewArrivals = true)
        assertNull(AudioBubbleCoordinator.activeMemoKey.value)

        // Appending a user voice memo must NOT auto-play
        VoiceMemoPlaybackEngine.updatePlaylistSources(context, "bot-1", listOf(m0, m1, u1), allowAutoPlayNewArrivals = true)
        assertNull(AudioBubbleCoordinator.activeMemoKey.value)

        // Appending a brand-new ready assistant voice memo at the tail MUST auto-play
        VoiceMemoPlaybackEngine.updatePlaylistSources(context, "bot-1", listOf(m0, m1, u1, m2), allowAutoPlayNewArrivals = true)
        assertEquals(m2.memoKey, AudioBubbleCoordinator.activeMemoKey.value)
        assertEquals(m2.memoKey, VoiceMemoPlaybackEngine.state.value.activeKey)
    }

    @Test
    fun `terminal player error releases coordinator activeKey so next voice memo can auto-play`() {
        AudioBubbleCoordinator.resetForTest()
        VoiceMemoPlaybackEngine.attachCoordinatorHooks()
        AudioBubbleCoordinator.setAutoAdvanceEnabled(true)

        val ref1 = AttachmentRef(kind = "audio", path = "/media/e1.mp3", fileName = "e1.mp3", durationMs = 3000L)
        val key1 = buildVoiceMemoKey("bot-1", ref1, null, 3000L, entryId = "e1")
        val src1 = VoiceMemoSource(
            memoKey = key1,
            agentId = "bot-1",
            entryId = "e1",
            ref = ref1,
            isUser = false,
            transcript = null,
            estimatedFallbackMs = 3000L,
            isZh = false,
            repository = repository
        )

        VoiceMemoPlaybackEngine.prepareActiveSlot(src1, waiting = false, loading = false)
        AudioBubbleCoordinator.activate(key1)
        assertEquals(key1, AudioBubbleCoordinator.activeMemoKey.value)

        VoiceMemoPlaybackEngine.handleTerminalPlayerError(key1, "Decoder failed")
        assertEquals("Decoder failed", VoiceMemoPlaybackEngine.state.value.loadError)
        assertNull(AudioBubbleCoordinator.activeMemoKey.value)
        assertTrue(AudioBubbleCoordinator.claimAutoPlayIfIdle("bot-1:e2:/media/e2.mp3"))
    }

    @Test
    fun `autoAdvanceEnabled persists across cold restarts via Storage prefs`() {
        Storage.setStringPref(context, PREF_VOICE_MEMO_AUTO_ADVANCE, "0")
        try {
            AudioBubbleCoordinator.resetForTest()

            AudioBubbleCoordinator.ensureAutoAdvanceLoaded(context)
            assertFalse(AudioBubbleCoordinator.autoAdvanceEnabled.value)

            // Enabling persists "1"
            assertTrue(AudioBubbleCoordinator.toggleAutoAdvance(context))
            assertEquals("1", Storage.getStringPref(context, PREF_VOICE_MEMO_AUTO_ADVANCE, "0"))

            // Simulate process restart (in-memory reset) and reload from prefs
            AudioBubbleCoordinator.resetForTest()
            assertFalse(AudioBubbleCoordinator.autoAdvanceEnabled.value)
            AudioBubbleCoordinator.ensureAutoAdvanceLoaded(context)
            assertTrue(AudioBubbleCoordinator.autoAdvanceEnabled.value)

            // Disabling persists "0"
            AudioBubbleCoordinator.setAutoAdvanceEnabled(false, context)
            assertEquals("0", Storage.getStringPref(context, PREF_VOICE_MEMO_AUTO_ADVANCE, "0"))
            AudioBubbleCoordinator.resetForTest()
            AudioBubbleCoordinator.ensureAutoAdvanceLoaded(context)
            assertFalse(AudioBubbleCoordinator.autoAdvanceEnabled.value)
        } finally {
            Storage.setStringPref(context, PREF_VOICE_MEMO_AUTO_ADVANCE, "0")
        }
    }

    @Test
    fun `stopIfAgent clears sawSynthesizingKeys so re-entering chat does not auto-play already finalized memos`() {
        AudioBubbleCoordinator.resetForTest()
        VoiceMemoPlaybackEngine.attachCoordinatorHooks()
        AudioBubbleCoordinator.setAutoAdvanceEnabled(true)

        val synthRef = AttachmentRef(
            kind = "audio",
            fileName = "voice-reenter.mp3",
            transcript = "Synthesizing before leave",
            durationMs = 4000L,
            audioStatus = "synthesizing"
        )
        val synthKey = buildVoiceMemoKey("bot-1", synthRef, synthRef.transcript, 4000L, entryId = "e10")
        val synthSrc = VoiceMemoSource(
            memoKey = synthKey,
            agentId = "bot-1",
            entryId = "e10",
            ref = synthRef,
            isUser = false,
            transcript = synthRef.transcript,
            estimatedFallbackMs = 4000L,
            isZh = false,
            repository = repository
        )

        val readyRef = AttachmentRef(
            kind = "audio",
            path = "/media/e10_final.mp3",
            fileName = "e10_final.mp3",
            transcript = synthRef.transcript,
            durationMs = 4000L,
            audioStatus = "ready"
        )
        val readyKey = buildVoiceMemoKey("bot-1", readyRef, readyRef.transcript, 4000L, entryId = "e10")
        val readySrc = synthSrc.copy(memoKey = readyKey, ref = readyRef)

        // Session 1: seed empty chat, then e10 arrives synthesizing and is recorded in sawSynthesizingKeys
        VoiceMemoPlaybackEngine.updatePlaylistSources(context, "bot-1", emptyList(), allowAutoPlayNewArrivals = true)
        VoiceMemoPlaybackEngine.updatePlaylistSources(context, "bot-1", listOf(synthSrc), allowAutoPlayNewArrivals = true)
        assertNull(AudioBubbleCoordinator.activeMemoKey.value)

        // User leaves chat -> stopIfAgent cleans up per-agent state including sawSynthesizingKeys
        VoiceMemoPlaybackEngine.stopIfAgent("bot-1")

        // Session 2: user re-enters chat after e10 has already finalized on Host.
        // First updatePlaylistSources (both pre-seed and initial seed) MUST NOT auto-play historical ready e10.
        VoiceMemoPlaybackEngine.updatePlaylistSources(context, "bot-1", listOf(readySrc), allowAutoPlayNewArrivals = false)
        assertNull(AudioBubbleCoordinator.activeMemoKey.value)
        assertNull(VoiceMemoPlaybackEngine.state.value.activeKey)

        VoiceMemoPlaybackEngine.updatePlaylistSources(context, "bot-1", listOf(readySrc), allowAutoPlayNewArrivals = true)
        assertNull(AudioBubbleCoordinator.activeMemoKey.value)
        assertNull(VoiceMemoPlaybackEngine.state.value.activeKey)

        // Also verify baseline snapshot clears any stray saw marker even if stopIfAgent was not called
        VoiceMemoPlaybackEngine.onSourceUpdated(context, synthSrc) // manually seed stray saw marker
        VoiceMemoPlaybackEngine.stopIfAgent("bot-2") // unrelated agent
        // Simulate fresh chat session for bot-3 where stray marker exists before seeding
        val b3Synth = synthSrc.copy(
            memoKey = buildVoiceMemoKey("bot-3", synthRef, synthRef.transcript, 4000L, entryId = "e30"),
            agentId = "bot-3",
            entryId = "e30"
        )
        val b3Ready = readySrc.copy(
            memoKey = buildVoiceMemoKey("bot-3", readyRef, readyRef.transcript, 4000L, entryId = "e30"),
            agentId = "bot-3",
            entryId = "e30"
        )
        VoiceMemoPlaybackEngine.onSourceUpdated(context, b3Synth)
        VoiceMemoPlaybackEngine.updatePlaylistSources(context, "bot-3", listOf(b3Ready), allowAutoPlayNewArrivals = true)
        assertNull(AudioBubbleCoordinator.activeMemoKey.value)
        assertNull(VoiceMemoPlaybackEngine.state.value.activeKey)
    }

    @Test
    fun `tail assistant memo arriving while loading older history still auto-plays once pagination settles`() {
        AudioBubbleCoordinator.resetForTest()
        VoiceMemoPlaybackEngine.attachCoordinatorHooks()
        AudioBubbleCoordinator.setAutoAdvanceEnabled(true)

        fun readySource(entryId: String): VoiceMemoSource {
            val ref = AttachmentRef(
                kind = "audio",
                path = "/media/$entryId.mp3",
                fileName = "$entryId.mp3",
                transcript = "Transcript $entryId",
                durationMs = 3000L,
                audioStatus = "ready"
            )
            val key = buildVoiceMemoKey("bot-1", ref, ref.transcript, 3000L, entryId = entryId)
            return VoiceMemoSource(
                memoKey = key,
                agentId = "bot-1",
                entryId = entryId,
                ref = ref,
                isUser = false,
                transcript = ref.transcript,
                estimatedFallbackMs = 3000L,
                isZh = false,
                repository = repository
            )
        }

        val m0 = readySource("e0")
        val m1 = readySource("e1")
        val m2 = readySource("e2")

        // Seed chat with m1
        VoiceMemoPlaybackEngine.updatePlaylistSources(context, "bot-1", listOf(m1), allowAutoPlayNewArrivals = true)
        assertNull(AudioBubbleCoordinator.activeMemoKey.value)

        // While loading older history (allowAutoPlayNewArrivals = false), m0 is prepended AND new m2 arrives at tail
        VoiceMemoPlaybackEngine.updatePlaylistSources(context, "bot-1", listOf(m0, m1, m2), allowAutoPlayNewArrivals = false)
        assertNull(AudioBubbleCoordinator.activeMemoKey.value)

        // Once pagination finishes (allowAutoPlayNewArrivals = true), m0 is still suppressed while tail m2 auto-plays
        VoiceMemoPlaybackEngine.updatePlaylistSources(context, "bot-1", listOf(m0, m1, m2), allowAutoPlayNewArrivals = true)
        assertEquals(m2.memoKey, AudioBubbleCoordinator.activeMemoKey.value)
        assertEquals(m2.memoKey, VoiceMemoPlaybackEngine.state.value.activeKey)
    }

    @Test
    fun `synthesizing assistant memo finalized during older history load still auto-plays when allow resumes`() {
        AudioBubbleCoordinator.resetForTest()
        VoiceMemoPlaybackEngine.attachCoordinatorHooks()
        AudioBubbleCoordinator.setAutoAdvanceEnabled(true)

        val synthRef = AttachmentRef(
            kind = "audio",
            fileName = "voice-e20.mp3",
            transcript = "Synthesizing during pagination",
            durationMs = 4000L,
            audioStatus = "synthesizing"
        )
        val synthKey = buildVoiceMemoKey("bot-1", synthRef, synthRef.transcript, 4000L, entryId = "e20")
        val synthSrc = VoiceMemoSource(
            memoKey = synthKey,
            agentId = "bot-1",
            entryId = "e20",
            ref = synthRef,
            isUser = false,
            transcript = synthRef.transcript,
            estimatedFallbackMs = 4000L,
            isZh = false,
            repository = repository,
            entrySeq = 20L
        )

        val readyRef = AttachmentRef(
            kind = "audio",
            path = "/media/e20_final.mp3",
            fileName = "e20_final.mp3",
            transcript = synthRef.transcript,
            durationMs = 4000L,
            audioStatus = "ready"
        )
        val readyKey = buildVoiceMemoKey("bot-1", readyRef, readyRef.transcript, 4000L, entryId = "e20")
        val readySrc = synthSrc.copy(memoKey = readyKey, ref = readyRef)

        // 1. Seed with the synthesizing assistant memo
        VoiceMemoPlaybackEngine.updatePlaylistSources(
            context = context,
            agentId = "bot-1",
            sources = listOf(synthSrc),
            allowAutoPlayNewArrivals = true,
            chatHighWaterSeq = 20L
        )
        assertNull(AudioBubbleCoordinator.activeMemoKey.value)

        // 2. While loading older history (allow = false), the synthesizing memo finalizes -> do NOT play on this frame
        VoiceMemoPlaybackEngine.updatePlaylistSources(
            context = context,
            agentId = "bot-1",
            sources = listOf(readySrc),
            allowAutoPlayNewArrivals = false,
            chatHighWaterSeq = 20L
        )
        assertNull(AudioBubbleCoordinator.activeMemoKey.value)

        // 3. Pagination settles (allow = true, same list) -> preserved saw marker triggers auto-play
        VoiceMemoPlaybackEngine.updatePlaylistSources(
            context = context,
            agentId = "bot-1",
            sources = listOf(readySrc),
            allowAutoPlayNewArrivals = true,
            chatHighWaterSeq = 20L
        )
        assertEquals(readyKey, AudioBubbleCoordinator.activeMemoKey.value)
        assertEquals(readyKey, VoiceMemoPlaybackEngine.state.value.activeKey)
    }

    @Test
    fun `empty voice window seed blocks older paginated voice memos while allowing new tail voice arrival`() {
        fun readySource(entryId: String, seq: Long): VoiceMemoSource {
            val ref = AttachmentRef(
                kind = "audio",
                path = "/media/$entryId.mp3",
                fileName = "$entryId.mp3",
                transcript = "Transcript $entryId",
                durationMs = 3000L,
                audioStatus = "ready"
            )
            val key = buildVoiceMemoKey("bot-1", ref, ref.transcript, 3000L, entryId = entryId)
            return VoiceMemoSource(
                memoKey = key,
                agentId = "bot-1",
                entryId = entryId,
                ref = ref,
                isUser = false,
                transcript = ref.transcript,
                estimatedFallbackMs = 3000L,
                isZh = false,
                repository = repository,
                entrySeq = seq
            )
        }

        // Case A: Text-only recent window (seq up to 100) seeds with empty voice list;
        // older paginated voice memo (seq 50) arriving atomically with allow=true MUST NOT auto-play.
        AudioBubbleCoordinator.resetForTest()
        VoiceMemoPlaybackEngine.attachCoordinatorHooks()
        AudioBubbleCoordinator.setAutoAdvanceEnabled(true)

        val olderMemo = readySource("e50", seq = 50L)
        VoiceMemoPlaybackEngine.updatePlaylistSources(
            context = context,
            agentId = "bot-1",
            sources = emptyList(),
            allowAutoPlayNewArrivals = true,
            chatHighWaterSeq = 100L
        )
        assertNull(AudioBubbleCoordinator.activeMemoKey.value)

        VoiceMemoPlaybackEngine.updatePlaylistSources(
            context = context,
            agentId = "bot-1",
            sources = listOf(olderMemo),
            allowAutoPlayNewArrivals = true,
            chatHighWaterSeq = 100L
        )
        assertNull(AudioBubbleCoordinator.activeMemoKey.value)
        assertNull(VoiceMemoPlaybackEngine.state.value.activeKey)

        // Case B: From the same empty voice seed (highWaterSeq = 100), a genuinely new tail voice memo (seq 101)
        // MUST auto-play.
        AudioBubbleCoordinator.resetForTest()
        VoiceMemoPlaybackEngine.attachCoordinatorHooks()
        AudioBubbleCoordinator.setAutoAdvanceEnabled(true)

        val newTailMemo = readySource("e101", seq = 101L)
        VoiceMemoPlaybackEngine.updatePlaylistSources(
            context = context,
            agentId = "bot-1",
            sources = emptyList(),
            allowAutoPlayNewArrivals = true,
            chatHighWaterSeq = 100L
        )
        VoiceMemoPlaybackEngine.updatePlaylistSources(
            context = context,
            agentId = "bot-1",
            sources = listOf(newTailMemo),
            allowAutoPlayNewArrivals = true,
            chatHighWaterSeq = 101L
        )
        assertEquals(newTailMemo.memoKey, AudioBubbleCoordinator.activeMemoKey.value)
        assertEquals(newTailMemo.memoKey, VoiceMemoPlaybackEngine.state.value.activeKey)
    }

    @Test
    fun `ChatScreen playlist sync guards chatState agentId to prevent cross-session pollution`() {
        val chatScreenFile = listOf(
            File("src/main/kotlin/dev/rokbot/app/ui/chat/ChatScreen.kt"),
            File("app/src/main/kotlin/dev/rokbot/app/ui/chat/ChatScreen.kt")
        ).first { it.exists() }
        val chatScreenSrc = chatScreenFile.readText()
        val playlistBlockStart = chatScreenSrc.indexOf("VoiceMemoPlaybackEngine.updatePlaylistSources(")
        assertTrue(playlistBlockStart > 0)
        val guardWindow = chatScreenSrc.substring(
            (playlistBlockStart - 500).coerceAtLeast(0),
            playlistBlockStart
        )
        assertTrue(
            "ChatScreen voice-memo playlist sync must guard chatState.agentId == agentId",
            guardWindow.contains("chatState.agentId == agentId") || guardWindow.contains("chatState.agentId != agentId")
        )
    }

    @Test
    fun `pre-seed stale chatHighWaterSeq does not poison settled window or block new ready voice memos`() {
        fun readySource(agentId: String, entryId: String, seq: Long): VoiceMemoSource {
            val ref = AttachmentRef(
                kind = "audio",
                path = "/media/$agentId/$entryId.mp3",
                fileName = "$entryId.mp3",
                transcript = "Transcript $entryId",
                durationMs = 3000L,
                audioStatus = "ready"
            )
            val key = buildVoiceMemoKey(agentId, ref, ref.transcript, 3000L, entryId = entryId)
            return VoiceMemoSource(
                memoKey = key,
                agentId = agentId,
                entryId = entryId,
                ref = ref,
                isUser = false,
                transcript = ref.transcript,
                estimatedFallbackMs = 3000L,
                isZh = false,
                repository = repository,
                entrySeq = seq
            )
        }

        AudioBubbleCoordinator.resetForTest()
        VoiceMemoPlaybackEngine.attachCoordinatorHooks()
        AudioBubbleCoordinator.setAutoAdvanceEnabled(true)

        val staleBotASource = readySource("bot-b", "a5000", seq = 5000L)
        val botBInitial = readySource("bot-b", "b20", seq = 20L)
        val botBNewArrival = readySource("bot-b", "b21", seq = 21L)

        // Unsettled frame passes stale seq=5000L
        VoiceMemoPlaybackEngine.updatePlaylistSources(
            context = context,
            agentId = "bot-b",
            sources = listOf(staleBotASource),
            allowAutoPlayNewArrivals = false,
            chatHighWaterSeq = 5000L
        )
        // Settled window for bot-b has seq=20L
        VoiceMemoPlaybackEngine.updatePlaylistSources(
            context = context,
            agentId = "bot-b",
            sources = listOf(botBInitial),
            allowAutoPlayNewArrivals = true,
            chatHighWaterSeq = 20L
        )
        assertNull(AudioBubbleCoordinator.activeMemoKey.value)

        // Genuinely new arrival at seq=21L in bot-b MUST auto-play
        VoiceMemoPlaybackEngine.updatePlaylistSources(
            context = context,
            agentId = "bot-b",
            sources = listOf(botBInitial, botBNewArrival),
            allowAutoPlayNewArrivals = true,
            chatHighWaterSeq = 21L
        )
        assertEquals(botBNewArrival.memoKey, AudioBubbleCoordinator.activeMemoKey.value)
        assertEquals(botBNewArrival.memoKey, VoiceMemoPlaybackEngine.state.value.activeKey)
    }

    @Test
    fun `coordinator onPlaybackEnded does not bleed across agents when playlistAgentId already switched`() {
        AudioBubbleCoordinator.resetForTest()
        VoiceMemoPlaybackEngine.attachCoordinatorHooks()
        AudioBubbleCoordinator.setAutoAdvanceEnabled(true)

        val botAKey = "bot-a:a1:/media/bot-a/a1.mp3"
        val botBKey = "bot-b:b1:/media/bot-b/b1.mp3"
        var botBStarted = false
        AudioBubbleCoordinator.register(botAKey, onStart = {}, onPause = {})
        AudioBubbleCoordinator.register(botBKey, onStart = { botBStarted = true }, onPause = {})
        AudioBubbleCoordinator.updatePlaylistOrder("bot-b", listOf(botBKey to "b1"))
        AudioBubbleCoordinator.activate(botAKey)

        assertFalse(AudioBubbleCoordinator.onPlaybackEnded(botAKey))
        assertFalse(botBStarted)
        assertNull(AudioBubbleCoordinator.activeMemoKey.value)
    }

    @Test
    fun `disabling autoAdvance suppresses arrivals while disabled and re-enabling does not replay or catch-up play`() {
        fun readySource(entryId: String, seq: Long): VoiceMemoSource {
            val ref = AttachmentRef(
                kind = "audio",
                path = "/media/$entryId.mp3",
                fileName = "$entryId.mp3",
                transcript = "Transcript $entryId",
                durationMs = 3000L,
                audioStatus = "ready"
            )
            val key = buildVoiceMemoKey("bot-1", ref, ref.transcript, 3000L, entryId = entryId)
            return VoiceMemoSource(
                memoKey = key,
                agentId = "bot-1",
                entryId = entryId,
                ref = ref,
                isUser = false,
                transcript = ref.transcript,
                estimatedFallbackMs = 3000L,
                isZh = false,
                repository = repository,
                entrySeq = seq
            )
        }

        fun synthSource(entryId: String, seq: Long): VoiceMemoSource {
            val ref = AttachmentRef(
                kind = "audio",
                fileName = "voice-$entryId.mp3",
                transcript = "Synth $entryId",
                durationMs = 3000L,
                audioStatus = "synthesizing"
            )
            val key = buildVoiceMemoKey("bot-1", ref, ref.transcript, 3000L, entryId = entryId)
            return VoiceMemoSource(
                memoKey = key,
                agentId = "bot-1",
                entryId = entryId,
                ref = ref,
                isUser = false,
                transcript = ref.transcript,
                estimatedFallbackMs = 3000L,
                isZh = false,
                repository = repository,
                entrySeq = seq
            )
        }

        Storage.setStringPref(context, PREF_VOICE_MEMO_AUTO_ADVANCE, "0")
        try {
            AudioBubbleCoordinator.resetForTest()
            VoiceMemoPlaybackEngine.attachCoordinatorHooks()
            AudioBubbleCoordinator.setAutoAdvanceEnabled(true, context)

            val m1 = readySource("e1", seq = 1L)
            val m2Synth = synthSource("e2", seq = 2L)
            val m2Ready = readySource("e2", seq = 2L)
            val m3Direct = readySource("e3", seq = 3L)
            val m4AfterReenable = readySource("e4", seq = 4L)

            // Seed with m1 and m2Synth while auto-advance is enabled
            VoiceMemoPlaybackEngine.updatePlaylistSources(
                context = context,
                agentId = "bot-1",
                sources = listOf(m1, m2Synth),
                allowAutoPlayNewArrivals = true,
                chatHighWaterSeq = 2L
            )
            AudioBubbleCoordinator.updatePlaylistOrder(
                agentId = "bot-1",
                orderedMemos = listOf(m1.memoKey to "e1", m2Synth.memoKey to "e2")
            )

            // User disables auto-advance (e.g. while idle or after m1 finished)
            assertFalse(AudioBubbleCoordinator.toggleAutoAdvance(context))
            assertEquals("0", Storage.getStringPref(context, PREF_VOICE_MEMO_AUTO_ADVANCE, "1"))

            // While disabled: m2 finishes synthesizing and m3 arrives direct-ready -> neither plays
            VoiceMemoPlaybackEngine.updatePlaylistSources(
                context = context,
                agentId = "bot-1",
                sources = listOf(m1, m2Ready, m3Direct),
                allowAutoPlayNewArrivals = true,
                chatHighWaterSeq = 3L
            )
            assertNull(AudioBubbleCoordinator.activeMemoKey.value)
            assertNull(VoiceMemoPlaybackEngine.state.value.activeKey)

            // Re-enable auto-advance -> must NOT replay m1 or catch-up play m2/m3
            assertTrue(AudioBubbleCoordinator.toggleAutoAdvance(context))
            assertEquals("1", Storage.getStringPref(context, PREF_VOICE_MEMO_AUTO_ADVANCE, "0"))
            assertNull(AudioBubbleCoordinator.activeMemoKey.value)
            assertNull(VoiceMemoPlaybackEngine.state.value.activeKey)

            // Subsequent new arrival m4 after re-enabling MUST auto-play
            VoiceMemoPlaybackEngine.updatePlaylistSources(
                context = context,
                agentId = "bot-1",
                sources = listOf(m1, m2Ready, m3Direct, m4AfterReenable),
                allowAutoPlayNewArrivals = true,
                chatHighWaterSeq = 4L
            )
            assertEquals(m4AfterReenable.memoKey, AudioBubbleCoordinator.activeMemoKey.value)
            assertEquals(m4AfterReenable.memoKey, VoiceMemoPlaybackEngine.state.value.activeKey)
        } finally {
            Storage.setStringPref(context, PREF_VOICE_MEMO_AUTO_ADVANCE, "0")
        }
    }
}
