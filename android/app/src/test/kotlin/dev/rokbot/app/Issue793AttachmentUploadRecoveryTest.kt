package dev.rokbot.app

import android.content.Context
import android.net.Uri
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import dev.rokbot.app.data.local.LocalCacheDb
import dev.rokbot.app.data.remote.ATTACHMENT_UPLOAD_READ_TIMEOUT_SECONDS
import dev.rokbot.app.data.remote.ATTACHMENT_UPLOAD_WRITE_PROGRESS_CAP
import dev.rokbot.app.data.remote.HostApiService
import dev.rokbot.app.data.remote.HostEventStream
import dev.rokbot.app.data.repo.ChatRepository
import dev.rokbot.app.ui.chat.ComposerAttachmentItem
import dev.rokbot.app.ui.chat.applyAttachmentUploadProgress
import dev.rokbot.app.ui.chat.findOrphanedUncommittedAttachments
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.ByteArrayInputStream
import java.io.File
import java.util.Collections
import java.util.concurrent.atomic.AtomicReference

@RunWith(RobolectricTestRunner::class)
class Issue793AttachmentUploadRecoveryTest {

    private lateinit var context: Context

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        runCatching { (context as? RokBotApp)?.eventStream?.stop() }
    }

    @Test
    fun `findOrphanedUncommittedAttachments selects only uncommitted non-errored inactive items`() {
        val orphaned = ComposerAttachmentItem(
            id = "att-orphaned",
            localUri = "content://media/external/images/media/1",
            name = "1.jpg",
            committedPath = null,
            error = null
        )
        val active = ComposerAttachmentItem(
            id = "att-active",
            localUri = "content://media/external/images/media/2",
            name = "2.jpg",
            committedPath = null,
            error = null
        )
        val committed = ComposerAttachmentItem(
            id = "att-committed",
            localUri = "content://media/external/images/media/3",
            name = "3.jpg",
            committedPath = "/tmp/3.jpg",
            error = null
        )
        val errored = ComposerAttachmentItem(
            id = "att-error",
            localUri = "content://media/external/images/media/4",
            name = "4.jpg",
            committedPath = null,
            error = "Upload failed"
        )
        val blankCommitted = ComposerAttachmentItem(
            id = "att-blank-committed",
            localUri = "content://media/external/images/media/5",
            name = "5.jpg",
            committedPath = "   ",
            error = null
        )

        val result = findOrphanedUncommittedAttachments(
            attachments = listOf(orphaned, active, committed, errored, blankCommitted),
            activeUploadIds = setOf("att-active")
        )

        assertEquals(listOf("att-orphaned", "att-blank-committed"), result.map { it.id })
    }

    @Test
    fun `applyAttachmentUploadProgress enforces monotonic clamped updates and terminal guards`() {
        val items = mutableListOf(
            ComposerAttachmentItem(
                id = "att-1",
                localUri = "content://media/external/images/media/1",
                name = "1.jpg",
                progress = 0.2f
            ),
            ComposerAttachmentItem(
                id = "att-done",
                localUri = "content://media/external/images/media/2",
                name = "2.jpg",
                progress = 1f,
                committedPath = "/tmp/2.jpg"
            ),
            ComposerAttachmentItem(
                id = "att-err",
                localUri = "content://media/external/images/media/3",
                name = "3.jpg",
                progress = 0.1f,
                error = "network error"
            )
        )

        assertFalse(applyAttachmentUploadProgress(items, "missing", 0.5f))
        assertFalse(applyAttachmentUploadProgress(items, "att-1", 0.15f))
        assertFalse(applyAttachmentUploadProgress(items, "att-1", 0.2f))
        assertTrue(applyAttachmentUploadProgress(items, "att-1", 0.65f))
        assertEquals(0.65f, items[0].progress, 0.0001f)
        assertTrue(applyAttachmentUploadProgress(items, "att-1", 1.5f))
        assertEquals(1f, items[0].progress, 0.0001f)
        assertFalse(applyAttachmentUploadProgress(items, "att-done", 0.9f))
        assertFalse(applyAttachmentUploadProgress(items, "att-err", 0.9f))
    }

    @Test
    fun `attachment upload read timeout is tightened to 30 seconds`() {
        assertEquals(30L, ATTACHMENT_UPLOAD_READ_TIMEOUT_SECONDS)
    }

    @Test
    fun `single-chunk upload emits monotonic write progress before HTTP 200 and forwards uploadId`() = runBlocking {
        val payloadSize = 440 * 1024
        val payload = ByteArray(payloadSize) { 0x2A }
        val progressSamples = Collections.synchronizedList(mutableListOf<Float>())
        val capturedUploadId = AtomicReference<String?>(null)

        val server = MockWebServer()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val url = request.requestUrl ?: return MockResponse().setResponseCode(404)
                if (url.encodedPath == "/local/attachments/upload") {
                    capturedUploadId.set(url.queryParameter("uploadId"))
                    request.body.readByteArray()
                    return MockResponse()
                        .setResponseCode(200)
                        .addHeader("X-RokBot-Upload-Idempotent", "1")
                        .setBody("""{"committedPath":"/tmp/18761.jpg"}""")
                }
                return MockResponse().setResponseCode(404)
            }
        }
        server.start()
        try {
            val base = server.url("/").toString().trimEnd('/')
            val api = HostApiService(
                context = context,
                okHttpClient = OkHttpClient(),
                gatewayUrlProvider = { base },
                tokenProvider = { "tok-123456789012345678" }
            )
            val committed = api.uploadAttachmentChunked(
                agentId = "main",
                filename = "18761.jpg",
                totalSize = payloadSize.toLong(),
                streamProvider = { ByteArrayInputStream(payload) },
                uploadId = "stable-upload-793",
                onProgress = { progressSamples.add(it) }
            )
            assertEquals("/tmp/18761.jpg", committed)
            assertEquals("stable-upload-793", capturedUploadId.get())
            assertTrue("expected intermediate write progress samples: $progressSamples", progressSamples.size >= 2)
            assertTrue(
                "expected write progress in (0, $ATTACHMENT_UPLOAD_WRITE_PROGRESS_CAP]: $progressSamples",
                progressSamples.any { it > 0f && it <= ATTACHMENT_UPLOAD_WRITE_PROGRESS_CAP }
            )
            for (i in 1 until progressSamples.size) {
                assertTrue(
                    "progress must be strictly monotonic at index $i: $progressSamples",
                    progressSamples[i] > progressSamples[i - 1]
                )
            }
            assertEquals(1f, progressSamples.last(), 0.0001f)
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun `ChatRepository uploadUriAttachment forwards explicit uploadId across retries`() = runBlocking {
        val externalDir = File.createTempFile("issue793-ext-", ".dir").apply {
            delete()
            mkdirs()
        }
        val imageFile = File(externalDir, "test-793.jpg").apply {
            writeBytes(ByteArray(1024) { 0x11 })
        }
        val seenUploadIds = Collections.synchronizedList(mutableListOf<String?>())
        val server = MockWebServer()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val url = request.requestUrl ?: return MockResponse().setResponseCode(404)
                if (url.encodedPath == "/local/attachments/upload") {
                    seenUploadIds.add(url.queryParameter("uploadId"))
                    request.body.readByteArray()
                    return MockResponse()
                        .setResponseCode(200)
                        .addHeader("X-RokBot-Upload-Idempotent", "1")
                        .setBody("""{"committedPath":"/tmp/test-793.jpg"}""")
                }
                return MockResponse().setResponseCode(404)
            }
        }
        server.start()
        val base = server.url("/").toString().trimEnd('/')
        val db = Room.inMemoryDatabaseBuilder(context, LocalCacheDb::class.java).allowMainThreadQueries().build()
        val api = HostApiService(
            context = context,
            okHttpClient = OkHttpClient(),
            gatewayUrlProvider = { base },
            tokenProvider = { "tok-123456789012345678" }
        )
        val stream = HostEventStream(context, OkHttpClient()) { base }
        val repo = ChatRepository(context, api, stream, db)

        try {
            val uri = Uri.fromFile(imageFile)
            val (path1, name1, size1) = repo.uploadUriAttachment(
                agentId = "agent-793",
                uri = uri,
                uploadId = "retry-stable-id-793",
                onProgress = {}
            )
            val (path2, _, _) = repo.uploadUriAttachment(
                agentId = "agent-793",
                uri = uri,
                uploadId = "retry-stable-id-793",
                onProgress = {}
            )
            assertEquals("/tmp/test-793.jpg", path1)
            assertEquals("/tmp/test-793.jpg", path2)
            assertEquals("test-793.jpg", name1)
            assertEquals(1024L, size1)
            assertEquals(listOf("retry-stable-id-793", "retry-stable-id-793"), seenUploadIds)
        } finally {
            stream.stop()
            db.close()
            server.shutdown()
            externalDir.deleteRecursively()
        }
    }
}
