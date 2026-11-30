package vn.mathtwin.app

import java.io.File
import java.security.MessageDigest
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
    } + ModelArtifact("c", "det.onnx", payload.size.toLong(), sha, "fixture", "fixed", "https://example.invalid/det.onnx")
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
}
