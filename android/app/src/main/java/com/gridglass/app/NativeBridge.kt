package com.gridglass.app

import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.util.Base64
import android.webkit.JavascriptInterface
import androidx.core.content.FileProvider
import com.google.android.play.core.review.ReviewManagerFactory
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/**
 * `window.GGNative` in the app's page (see gridglass/static/js/native.js for the other side).
 *
 * Files cross between the page and Android in base64 chunks: a download is written to a temporary file
 * chunk by chunk, then saved to Downloads or shared; a file shared *to* the app is read by the page the
 * same way. Methods run on the WebView's background thread; anything touching the screen hops to the
 * main thread.
 */
class NativeBridge(private val activity: MainActivity) {
    private val outgoing = ConcurrentHashMap<String, Outgoing>()
    private val incoming = ConcurrentHashMap<String, Incoming>()

    private class Outgoing(val name: String, val mime: String, val file: File)
    private class Incoming(val uri: Uri, var stream: InputStream? = null)

    // ------------------------------------------------------------------ the page

    /** The first screen is drawn: the splash screen can go. */
    @JavascriptInterface fun ready() = activity.runOnUiThread { activity.onPageReady() }

    /** "light" or "dark": the theme the page is showing, so the status bar matches it. */
    @JavascriptInterface fun setTheme(theme: String) = activity.runOnUiThread { activity.applyTheme(theme == "dark") }

    @JavascriptInterface fun appVersion(): String = BuildConfig.VERSION_NAME

    // ------------------------------------------------------------------ files going out (download, share)

    @JavascriptInterface fun begin(name: String, mime: String): String {
        val id = UUID.randomUUID().toString()
        val dir = File(activity.cacheDir, "out").apply { mkdirs() }
        outgoing[id] = Outgoing(Routes.safeFileName(name), mime.ifBlank { "application/octet-stream" }, File(dir, id))
        return id
    }

    @JavascriptInterface fun append(id: String, chunk: String): Boolean {
        val out = outgoing[id] ?: return false
        return try {
            FileOutputStream(out.file, true).use { it.write(Base64.decode(chunk, Base64.DEFAULT)) }
            true
        } catch (e: Exception) { false }
    }

    /** Saves to Downloads/Gridglass (Android 10+) or asks where to save (older phones); answers via ggNativeDone. */
    @JavascriptInterface fun save(id: String) {
        val out = outgoing.remove(id) ?: return done(id, false, "Couldn't save the file.")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                val values = ContentValues().apply {
                    put(MediaStore.MediaColumns.DISPLAY_NAME, out.name)
                    put(MediaStore.MediaColumns.MIME_TYPE, out.mime)
                    put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Gridglass")
                }
                val resolver = activity.contentResolver
                val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                    ?: return done(id, false, "Couldn't save the file.")
                resolver.openOutputStream(uri)?.use { o -> out.file.inputStream().use { it.copyTo(o) } }
                done(id, true, "Saved to Downloads/Gridglass")
            } catch (e: Exception) {
                done(id, false, "Couldn't save the file.")
            } finally { out.file.delete() }
        } else {
            activity.runOnUiThread {
                activity.chooseSaveLocation(out.name, out.mime) { uri ->
                    Thread {
                        try {
                            if (uri == null) return@Thread done(id, false, "")
                            activity.contentResolver.openOutputStream(uri)?.use { o -> out.file.inputStream().use { it.copyTo(o) } }
                            done(id, true, "Saved ${out.name}")
                        } catch (e: Exception) {
                            done(id, false, "Couldn't save the file.")
                        } finally { out.file.delete() }
                    }.start()
                }
            }
        }
    }

    /** Opens Android's share sheet with the file. */
    @JavascriptInterface fun share(id: String) {
        val out = outgoing.remove(id) ?: return done(id, false, "Couldn't share the file.")
        try {
            val dir = File(activity.cacheDir, "shared").apply { mkdirs(); listFiles()?.forEach { it.delete() } }
            val file = File(dir, out.name)
            out.file.renameTo(file)
            val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.files", file)
            val send = Intent(Intent.ACTION_SEND).apply {
                type = out.mime
                putExtra(Intent.EXTRA_STREAM, uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            activity.runOnUiThread { activity.startActivity(Intent.createChooser(send, out.name)) }
            done(id, true, "")
        } catch (e: Exception) {
            out.file.delete()
            done(id, false, "Couldn't share the file.")
        }
    }

    private fun done(id: String, ok: Boolean, message: String) {
        activity.runJs("window.ggNativeDone && ggNativeDone(${JSONObject.quote(id)}, $ok, ${JSONObject.quote(message)})")
    }

    // ------------------------------------------------------------------ files coming in (share to / open with)

    /** Called by the activity for a file shared to the app; the page then pulls it with [read]. */
    fun offer(uri: Uri) {
        val token = UUID.randomUUID().toString()
        incoming[token] = Incoming(uri)
        var name = "shared-file"
        var size = -1L
        try {
            activity.contentResolver.query(uri, null, null, null, null)?.use { c ->
                if (c.moveToFirst()) {
                    c.getColumnIndex(OpenableColumns.DISPLAY_NAME).takeIf { it >= 0 }?.let { name = c.getString(it) ?: name }
                    c.getColumnIndex(OpenableColumns.SIZE).takeIf { it >= 0 && !c.isNull(it) }?.let { size = c.getLong(it) }
                }
            }
        } catch (e: Exception) { /* keep the defaults */ }
        val mime = activity.contentResolver.getType(uri) ?: ""
        activity.runJs("window.ggReceiveFile && ggReceiveFile(${JSONObject.quote(token)}, " +
            "${JSONObject.quote(Routes.safeFileName(name))}, ${JSONObject.quote(mime)}, $size)")
    }

    /** The next chunk of a shared file as base64; "" at the end (and the file is closed). */
    @JavascriptInterface fun read(token: String): String {
        val f = incoming[token] ?: return ""
        return try {
            val stream = f.stream ?: activity.contentResolver.openInputStream(f.uri).also { f.stream = it } ?: return ""
            val buf = ByteArray(CHUNK)
            var n = 0
            while (n < CHUNK) {
                val r = stream.read(buf, n, CHUNK - n)
                if (r < 0) break
                n += r
            }
            if (n == 0) { close(token); "" } else Base64.encodeToString(buf, 0, n, Base64.NO_WRAP)
        } catch (e: Exception) { close(token); "" }
    }

    @JavascriptInterface fun close(token: String) {
        incoming.remove(token)?.stream?.let { try { it.close() } catch (e: Exception) { /* ignore */ } }
    }

    // ------------------------------------------------------------------ Google Play rating

    /** Google Play's own rating card. Google decides whether it actually appears (it has a quota). */
    @JavascriptInterface fun requestReview() = activity.runOnUiThread {
        val manager = ReviewManagerFactory.create(activity)
        manager.requestReviewFlow().addOnCompleteListener { task ->
            if (task.isSuccessful && !activity.isFinishing) manager.launchReviewFlow(activity, task.result)
        }
    }

    companion object {
        const val CHUNK = 512 * 1024
    }
}
