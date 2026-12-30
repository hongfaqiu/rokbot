package dev.rokbot.app

import android.content.Context
import android.util.Base64
import androidx.test.core.app.ApplicationProvider
import dev.rokbot.app.data.remote.HostApiService
import dev.rokbot.nativeapp.GatewayEndpointRouter
import dev.rokbot.nativeapp.Storage
import dev.rokbot.nativeapp.TailcatManager
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.ByteArrayInputStream
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

@RunWith(RobolectricTestRunner::class)
class TailcatRoutingAndUploadSpeedTest {

    private lateinit var context: Context

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        context.getSharedPreferences("rokbot_native", Context.MODE_PRIVATE).edit().clear().commit()
        TailcatManager.get().clearFallback()
        TailcatManager.get().clearDirectFallbackUnhealthy()
    }

    @Test
    fun `preferTailcat defaults to false and direct HTTPS is chosen when user did not opt into Tailcat`() {
        assertFalse(Storage.isPreferTailcat(context))

        val tcLink = "tailcat://connect/tc" + "a".repeat(42) + "?port=8000"
        Storage.setTailcatLink(context, tcLink, true)
        Storage.setReportedGatewayUrl(context, "https://prokbot.cosfoc.com")

        // Even with a discovered tailcatLink, preferTailcat defaults to false so public HTTPS is primary.
        assertFalse(
            TailcatManager.shouldUseTailcatRoute(
                Storage.isTailcatEnabled(context),
                Storage.isPreferTailcat(context),
                Storage.getDirectFallbackUrl(context)
            )
        )
        assertEquals("https://prokbot.cosfoc.com", GatewayEndpointRouter.resolveGatewayBaseUrl(context))
        assertEquals("direct", TailcatManager.get().getRouteDescriptor(context))
    }

    @Test
    fun `preferTailcat can be toggled and directFallbackUnhealthy toggles cooldown`() {
        val tm = TailcatManager.get()
        assertFalse(Storage.isPreferTailcat(context))

        Storage.setPreferTailcat(context, true)
        assertTrue(Storage.isPreferTailcat(context))

        Storage.setPreferTailcat(context, false)
        assertFalse(Storage.isPreferTailcat(context))

        assertFalse(tm.isDirectFallbackUnhealthy())
        tm.markDirectFallbackUnhealthy(10_000L)
        assertTrue(tm.isDirectFallbackUnhealthy())
        tm.resetRecoveryBackoff()
        assertFalse(tm.isDirectFallbackUnhealthy())
    }

    @Test
    fun `uploadAttachmentChunked streams 2MiB binary chunks concurrently and falls back to base64 JSON on 404`() = runBlocking {
        val totalSize = 4 * 1024 * 1024 + 512 * 1024 // 4.5 MiB -> 3 chunks (2M + 2M + 512K)
        val payload = ByteArray(totalSize) { idx -> ((idx * 17 + 3) and 0xFF).toByte() }
        val receivedChunks = ConcurrentHashMap<Long, ByteArray>()
        val binaryCalls = AtomicInteger(0)
        val legacyCalls = AtomicInteger(0)

        val binaryServer = MockWebServer()
        binaryServer.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val url = request.requestUrl ?: return MockResponse().setResponseCode(404)
                if (url.encodedPath == "/local/attachments/upload") {
                    binaryCalls.incrementAndGet()
                    val offset = url.queryParameter("offset")?.toLongOrNull() ?: -1L
                    val bytes = request.body.readByteArray()
                    receivedChunks[offset] = bytes
                    val totalReceived = receivedChunks.values.sumOf { it.size }
                    val committed = if (totalReceived >= totalSize) """{"committedPath":"/tmp/big.bin"}""" else "{}"
                    return MockResponse().setResponseCode(200).setBody(committed)
                }
                return MockResponse().setResponseCode(404)
            }
        }
        binaryServer.start()
        try {
            val base = binaryServer.url("/").toString().trimEnd('/')
            val api = HostApiService(
                context = context,
                okHttpClient = OkHttpClient(),
                gatewayUrlProvider = { base },
                tokenProvider = { "tok-123456789012345678" }
            )
            var lastProgress = 0f
            val committed = api.uploadAttachmentChunked(
                agentId = "main",
                filename = "big.bin",
                totalSize = totalSize.toLong(),
                streamProvider = { ByteArrayInputStream(payload) },
                onProgress = { lastProgress = it }
            )
            assertEquals("/tmp/big.bin", committed)
            assertEquals(3, binaryCalls.get())
            assertEquals(1f, lastProgress, 0.001f)
            val reassembled = ByteArray(totalSize)
            receivedChunks.forEach { (off, bytes) ->
                System.arraycopy(bytes, 0, reassembled, off.toInt(), bytes.size)
            }
            assertArrayEquals(payload, reassembled)
        } finally {
            binaryServer.shutdown()
        }

        // Legacy fallback when /local/attachments/upload returns 404
        val legacyReceived = ConcurrentHashMap<Long, ByteArray>()
        val legacyServer = MockWebServer()
        legacyServer.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.requestUrl?.encodedPath.orEmpty()
                if (path == "/local/attachments/upload") {
                    return MockResponse().setResponseCode(404)
                }
                if (path == "/api/uploadAttachmentChunk") {
                    legacyCalls.incrementAndGet()
                    val obj = Json.parseToJsonElement(request.body.readUtf8()).jsonObject
                    val offset = obj["offset"]!!.jsonPrimitive.content.toLong()
                    val b64 = obj["bytesBase64"]!!.jsonPrimitive.content
                    val decoded = Base64.decode(b64, Base64.DEFAULT)
                    legacyReceived[offset] = decoded
                    val totalReceived = legacyReceived.values.sumOf { it.size }
                    val committed = if (totalReceived >= totalSize) """{"committedPath":"/tmp/legacy.bin"}""" else "{}"
                    return MockResponse().setResponseCode(200).setBody(committed)
                }
                return MockResponse().setResponseCode(404)
            }
        }
        legacyServer.start()
        try {
            val base = legacyServer.url("/").toString().trimEnd('/')
            val api = HostApiService(
                context = context,
                okHttpClient = OkHttpClient(),
                gatewayUrlProvider = { base },
                tokenProvider = { "tok-123456789012345678" }
            )
            val committed = api.uploadAttachmentChunked(
                agentId = "main",
                filename = "legacy.bin",
                totalSize = totalSize.toLong(),
                streamProvider = { ByteArrayInputStream(payload) },
                onProgress = {}
            )
            assertEquals("/tmp/legacy.bin", committed)
            assertEquals(3, legacyCalls.get())
            val reassembled = ByteArray(totalSize)
            legacyReceived.forEach { (off, bytes) ->
                System.arraycopy(bytes, 0, reassembled, off.toInt(), bytes.size)
            }
            assertArrayEquals(payload, reassembled)
            assertEquals(3, legacyReceived.size)
        } finally {
            legacyServer.shutdown()
        }
    }

    @Test
    fun `legacy attachment RPC fallback sends chunks strictly sequentially by offset`() = runBlocking {
        val totalSize = 4 * 1024 * 1024 + 512 * 1024
        val payload = ByteArray(totalSize) { 0x2A }
        val observedOffsets = java.util.Collections.synchronizedList(mutableListOf<Long>())

        val legacyServer = MockWebServer()
        legacyServer.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.requestUrl?.encodedPath.orEmpty()
                if (path == "/local/attachments/upload") {
                    return MockResponse().setResponseCode(404)
                }
                if (path == "/api/uploadAttachmentChunk") {
                    val obj = Json.parseToJsonElement(request.body.readUtf8()).jsonObject
                    val offset = obj["offset"]!!.jsonPrimitive.content.toLong()
                    observedOffsets.add(offset)
                    val committed = if (observedOffsets.size == 3) """{"committedPath":"/tmp/seq.bin"}""" else "{}"
                    return MockResponse().setResponseCode(200).setBody(committed)
                }
                return MockResponse().setResponseCode(404)
            }
        }
        legacyServer.start()
        try {
            val base = legacyServer.url("/").toString().trimEnd('/')
            val api = HostApiService(
                context = context,
                okHttpClient = OkHttpClient(),
                gatewayUrlProvider = { base },
                tokenProvider = { "tok-123456789012345678" }
            )
            val committed = api.uploadAttachmentChunked(
                agentId = "main",
                filename = "seq.bin",
                totalSize = totalSize.toLong(),
                streamProvider = { ByteArrayInputStream(payload) },
                onProgress = {}
            )
            assertEquals("/tmp/seq.bin", committed)
            assertEquals(listOf(0L, 2L * 1024 * 1024, 4L * 1024 * 1024), observedOffsets)
        } finally {
            legacyServer.shutdown()
        }
    }
}
