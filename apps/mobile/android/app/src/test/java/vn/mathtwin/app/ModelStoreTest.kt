package vn.mathtwin.app

import java.io.File
import java.security.MessageDigest
import java.net.HttpURLConnection
import java.net.URL
import java.io.ByteArrayInputStream
import java.io.IOException
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Host JVM only: tiny local files, no Android runtime, network or real weights. */
class ModelStoreTest {
    @get:Rule val temporary = TemporaryFolder()
    private val payload = "test weight".toByteArray()
    private val sha = MessageDigest.getInstance("SHA-256").digest(payload).joinToString("") { "%02x".format(it) }
    private val artifacts = listOf("det.onnx", "encoder_fp16.onnx", "decoder_fp16.onnx", "vocab.txt").map {
        ModelArtifact("h", it, payload.size.toLong(), sha, "fixture", "fixed", "https://example.invalid/$it")
    }.let { h -> h + h.map { it.copy(model = "h2", repository = "fixture/models", revision = "h2-v1",
        url = "https://github.com/fixture/models/releases/download/h2-v1/${it.filename}") } } +
        ModelArtifact("c", "det.onnx", payload.size.toLong(), sha, "fixture", "fixed", "https://example.invalid/det.onnx")
    private fun store(): ModelStore = ModelStore(null, temporary.newFolder(), artifacts)
    private fun install(store: ModelStore, model: String) {
        for (entry in store.entries(model)) store.file(entry).writeBytes(payload)
        store.verifiedFiles(model)
    }
    private fun failure(code: String, action: () -> Unit) {
        try { action(); fail("Expected $code") } catch (error: MobileFailure) { assertEquals(code, error.code) }
    }

    @Test fun everyManifestFileIsRequired() {
        for (missing in artifacts.filter { it.model == "h" }) {
            val store = store()
            install(store, "h")
            assertEquals(4, store.entries("h").size)
            assertTrue(store.isReady("h"))
            store.file(missing).delete()
            assertFalse(store.isReady("h"))
            failure("model_missing") { store.verifiedFiles("h") }
        }
    }

    @Test fun wrongShaNeverRemainsReadyAndCanBeReplaced() {
        val store = store()
        install(store, "h")
        val entry = store.entries("h")[0]
        val target = store.file(entry)
        target.writeBytes(ByteArray(payload.size) { 0 })
        target.setLastModified(target.lastModified() + 2000)
        assertFalse(store.isReady("h"))
        failure("checksum") { store.verifiedFiles("h") }
        assertFalse(target.exists())
        assertFalse(store.isReady("h"))
        target.writeBytes(payload)
        store.verifiedFiles("h")
        assertTrue(store.isReady("h"))
    }

    @Test fun deletingCLeavesIndependentHDetectorIntact() {
        val store = store()
        install(store, "h"); install(store, "c")
        val detector = store.file(store.entries("h").first { it.filename == "det.onnx" })
        assertNotEquals(detector, store.file(store.entries("c").single()))
        store.remove("c")
        assertFalse(store.isReady("c"))
        assertTrue(store.isReady("h"))
        assertEquals(payload.toList(), detector.readBytes().toList())
        assertEquals(4, store.verifiedFiles("h").size)
    }

    @Test fun expectedCountComesFromManifestRatherThanModelName() {
        val store = ModelStore(null, temporary.newFolder(), artifacts.filter { it.model == "h" }.take(2))
        assertEquals(2, store.entries("h").size)
        install(store, "h")
        assertTrue(store.isReady("h"))
    }

    private class Response(url: URL, val status: Int = 200, val body: ByteArray,
        val headers: Map<String, String> = emptyMap(), val afterChunk: () -> Unit = {}) : HttpURLConnection(url) {
        var closed = false
        override fun connect() {}
        override fun disconnect() { closed = true }
        override fun usingProxy() = false
        override fun getResponseCode() = status
        override fun getHeaderField(name: String) = headers[name]
        override fun getInputStream(): java.io.InputStream = object : ByteArrayInputStream(body) {
            // A socket does not promise the rest of the response is immediately available.
            override fun available() = 0
            override fun read(bytes: ByteArray, offset: Int, length: Int): Int {
                val count = super.read(bytes, offset, minOf(length, 4))
                if (count > 0) afterChunk()
                return count
            }
        }
    }
    private fun downloading(open: (URL) -> HttpURLConnection): ModelStore =
        ModelStore(null, temporary.newFolder(), artifacts, open)

    @Test fun h2DownloadsFourVerifiedFilesAndDeletingHOrCDoesNotAffectIt() {
        val requests = mutableListOf<Response>()
        lateinit var store: ModelStore
        store = downloading { url ->
            assertTrue(url.toString().startsWith("https://github.com/fixture/models/releases/download/h2-v1/"))
            val entry = store.entries("h2").first { url.path.endsWith(it.filename) }
            assertFalse(store.file(entry).exists())
            Response(url, body = payload).also { requests.add(it) }
        }
        store.download("h2")
        assertEquals(4, requests.size); assertTrue(requests.all { it.closed })
        assertTrue(store.isReady("h2")); store.download("h2"); assertEquals(4, requests.size)
        install(store, "h"); install(store, "c"); store.remove("h"); store.remove("c")
        assertTrue(store.isReady("h2"))
    }

    @Test fun h2RequiresEveryFileAndRejectsBadSizeAndShaBeforePublishing() {
        for (bytes in listOf(payload.dropLast(1).toByteArray(), ByteArray(payload.size), payload + byteArrayOf(0))) {
            val store = downloading { Response(it, body = bytes) }
            failure(if (bytes.size < payload.size) "download_failed" else "checksum") { store.download("h2") }
            assertFalse(store.isReady("h2"))
            assertFalse(store.file(store.entries("h2").first()).exists())
        }
        for (missing in artifacts.filter { it.model == "h2" }) {
            val store = store(); install(store, "h2"); store.file(missing).delete()
            assertFalse(store.isReady("h2")); failure("model_missing") { store.verifiedFiles("h2") }
        }
    }

    @Test fun h2NetworkFailureCanRetryAndResumePartialOrRestartIfRangeIsIgnored() {
        for (resume in listOf(true, false)) {
            var stage = 0
            val requests = mutableListOf<Response>()
            val store = downloading { url ->
                when (stage++) {
                    0 -> throw IOException("offline")
                    1 -> Response(url, body = payload.copyOf(4))
                    2 -> Response(url, status = if (resume) 206 else 200,
                        body = if (resume) payload.copyOfRange(4, payload.size) else payload,
                        headers = if (resume) mapOf("Content-Range" to "bytes 4-${payload.size - 1}/${payload.size}") else emptyMap()).also { requests.add(it) }
                    else -> Response(url, body = payload)
                }
            }
            failure("download_failed") { store.download("h2") }
            failure("download_failed") { store.download("h2") }
            assertFalse(store.isReady("h2")); store.beginOperation(); store.download("h2")
            assertTrue(store.isReady("h2"))
            assertEquals("bytes=4-", requests.single().getRequestProperty("Range"))
        }
    }

    @Test fun h2CancellationRetainsPartialAndRetryCompletes() {
        lateinit var store: ModelStore
        var cancel = true
        store = downloading { url -> Response(url, body = payload, afterChunk = { if (cancel) store.cancel() }) }
        failure("aborted") { store.download("h2") }
        assertFalse(store.isReady("h2")); assertFalse(store.file(store.entries("h2").first()).exists())
        assertEquals(4L, File(store.file(store.entries("h2").first()).path + ".part").length())
        cancel = false; store.beginOperation(); store.download("h2"); assertTrue(store.isReady("h2"))
    }

    @Test fun h2FollowsHttpsReleaseAssetRedirects() {
        val requests = mutableListOf<Response>()
        val store = downloading { url ->
            (if (url.host == "github.com") Response(url, status = 302, body = byteArrayOf(),
                headers = mapOf("Location" to "https://release-assets.githubusercontent.com/asset"))
            else Response(url, body = payload)).also { requests.add(it) }
        }
        store.download("h2")
        assertEquals(8, requests.size); assertTrue(requests.all { it.closed }); assertTrue(store.isReady("h2"))
    }

    @Test fun h2RefusesBadRangesHttpErrorsAndInsecureRedirects() {
        val responses = listOf<(URL) -> HttpURLConnection>(
            { Response(it, status = 206, body = payload, headers = mapOf("Content-Range" to "bytes 4-9/10")) },
            { Response(it, status = 404, body = byteArrayOf()) },
            { Response(it, status = 302, body = byteArrayOf(), headers = mapOf("Location" to "http://example.invalid/model")) }
        )
        for (open in responses) {
            val store = downloading(open); failure("download_failed") { store.download("h2") }; assertFalse(store.isReady("h2"))
        }
    }

    @Test fun h2UnconfiguredReleaseMakesNoConnection() {
        val entries = artifacts.filter { it.model == "h2" }.map { it.copy(url = "https://github.com/<owner>/<repo>/releases/download/<tag>/${it.filename}") }
        val store = ModelStore(null, temporary.newFolder(), entries) { error("No network expected") }
        failure("download_unconfigured") { store.download("h2") }
    }
}
