package com.gridglass.app

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.ViewGroup
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.browser.customtabs.CustomTabColorSchemeParams
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import java.io.IOException

/**
 * Gridglass for Android: one screen showing the app's own page (packed inside the app, see [Routes]),
 * with Android doing what a web page can't: the system splash, the back button, choosing and receiving
 * files, saving to Downloads, the share sheet and Google Play's rating card.
 */
class MainActivity : AppCompatActivity() {
    private lateinit var web: WebView
    private lateinit var root: FrameLayout
    private val bridge by lazy { NativeBridge(this) }

    private var pageReady = false
    private val startedAt = SystemClock.uptimeMillis()
    private val pendingJs = mutableListOf<String>()
    private var pendingFiles = mutableListOf<Uri>()

    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private val pickFiles = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val data = result.data
        val uris = when {
            result.resultCode != RESULT_OK || data == null -> null
            data.clipData != null -> Array(data.clipData!!.itemCount) { data.clipData!!.getItemAt(it).uri }
            data.data != null -> arrayOf(data.data!!)
            else -> null
        }
        fileCallback?.onReceiveValue(uris)
        fileCallback = null
    }

    private var saveCallback: ((Uri?) -> Unit)? = null
    private val createDocument = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        saveCallback?.invoke(if (result.resultCode == RESULT_OK) result.data?.data else null)
        saveCallback = null
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        val splash = installSplashScreen()
        super.onCreate(savedInstanceState)
        // Keep Android's splash until the first screen is drawn (at most 4 s, so it can never get stuck).
        splash.setKeepOnScreenCondition { !pageReady && SystemClock.uptimeMillis() - startedAt < 4000 }
        enableEdgeToEdge()

        val night = isSystemDark()
        root = FrameLayout(this)
        web = WebView(this)
        root.addView(web, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        setContentView(root)
        applyTheme(night)
        // The page draws below the status bar and above the navigation bar and keyboard.
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime() or
                WindowInsetsCompat.Type.displayCutout())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }

        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            mediaPlaybackRequiresUserGesture = true
            setSupportMultipleWindows(false)
            userAgentString = "$userAgentString GridglassApp/${BuildConfig.VERSION_NAME}"
        }
        web.setBackgroundColor(Color.TRANSPARENT)
        web.addJavascriptInterface(bridge, "GGNative")
        web.webViewClient = Client()
        web.webChromeClient = Chrome()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (web.canGoBack()) web.goBack() else finish()
            }
        })

        if (savedInstanceState != null) web.restoreState(savedInstanceState) else web.loadUrl(Routes.HOME)
        handleIncoming(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIncoming(intent)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    override fun onDestroy() {
        root.removeView(web)
        web.destroy()
        super.onDestroy()
    }

    // ------------------------------------------------------------------ called by the bridge

    fun onPageReady() {
        if (pageReady) return
        pageReady = true
        pendingJs.forEach { web.evaluateJavascript(it, null) }
        pendingJs.clear()
        pendingFiles.forEach { bridge.offer(it) }
        pendingFiles.clear()
    }

    /** Runs JavaScript in the page once it's ready (from any thread). */
    fun runJs(js: String) = runOnUiThread {
        if (pageReady) web.evaluateJavascript(js, null) else pendingJs += js
    }

    fun applyTheme(dark: Boolean) {
        val ground = if (dark) GROUND_DARK else GROUND_LIGHT
        root.setBackgroundColor(ground)
        window.decorView.setBackgroundColor(ground)
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = !dark
            isAppearanceLightNavigationBars = !dark
        }
    }

    fun chooseSaveLocation(name: String, mime: String, then: (Uri?) -> Unit) {
        saveCallback = then
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = mime
            putExtra(Intent.EXTRA_TITLE, name)
        }
        try { createDocument.launch(intent) } catch (e: ActivityNotFoundException) { saveCallback = null; then(null) }
    }

    // ------------------------------------------------------------------ files shared to the app

    private fun handleIncoming(intent: Intent?) {
        val uri: Uri? = when (intent?.action) {
            Intent.ACTION_SEND -> streamExtra(intent)
            Intent.ACTION_SEND_MULTIPLE -> streamListExtra(intent)?.firstOrNull()
            Intent.ACTION_VIEW -> intent.data?.takeIf { it.scheme == "content" }
            else -> null
        }
        if (uri == null) return
        if (pageReady) bridge.offer(uri) else pendingFiles += uri
    }

    @Suppress("DEPRECATION")
    private fun streamExtra(intent: Intent): Uri? =
        if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
        else intent.getParcelableExtra(Intent.EXTRA_STREAM)

    @Suppress("DEPRECATION")
    private fun streamListExtra(intent: Intent): List<Uri>? =
        if (Build.VERSION.SDK_INT >= 33) intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
        else intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM)

    // ------------------------------------------------------------------ the page's requests

    private inner class Client : WebViewClient() {
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            val url = request.url.toString()
            return when (Routes.classify(url, isNavigation = false)) {
                Routes.Kind.SHELL, Routes.Kind.ASSET -> fromApp(url)
                else -> null // the network
            }
        }

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (!request.isForMainFrame) return false
            val url = request.url.toString()
            return when (Routes.classify(url, isNavigation = true)) {
                Routes.Kind.SHELL -> false
                else -> { openOutside(request.url); true }
            }
        }

        override fun onPageFinished(view: WebView, url: String) {
            // Fallback if the page never says it's ready (e.g. a script failed): show it anyway.
            view.postDelayed({ if (!pageReady) onPageReady() }, 1500)
        }
    }

    /** A file packed inside the app, or null to fetch it from the network instead. */
    private fun fromApp(url: String): WebResourceResponse? {
        val path = Routes.assetPath(url) ?: return null
        return try {
            val stream = assets.open(path)
            WebResourceResponse(Routes.mimeType(path), "utf-8", stream).apply {
                responseHeaders = mapOf("Cache-Control" to "no-cache", "Access-Control-Allow-Origin" to "https://${Routes.HOST}")
            }
        } catch (e: IOException) { null }
    }

    private fun openOutside(uri: Uri) {
        val scheme = uri.scheme?.lowercase()
        try {
            if (scheme == "https" || scheme == "http") {
                val dark = isSystemDark()
                CustomTabsIntent.Builder()
                    .setShowTitle(true)
                    .setDefaultColorSchemeParams(CustomTabColorSchemeParams.Builder()
                        .setToolbarColor(if (dark) GROUND_DARK else GROUND_LIGHT).build())
                    .build().launchUrl(this, uri)
            } else {
                startActivity(Intent(Intent.ACTION_VIEW, uri))
            }
        } catch (e: ActivityNotFoundException) {
            if (scheme == "market") openOutside(Uri.parse("https://play.google.com/store/apps/details?id=$packageName"))
            else Toast.makeText(this, "No app can open this link.", Toast.LENGTH_SHORT).show()
        }
    }

    private inner class Chrome : WebChromeClient() {
        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            fileCallback?.onReceiveValue(null)
            fileCallback = callback
            val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = "*/*" // file managers label CSVs inconsistently; the app checks the file itself
                putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
            }
            return try { pickFiles.launch(intent); true } catch (e: ActivityNotFoundException) {
                fileCallback = null
                false
            }
        }
    }

    private fun isSystemDark() =
        resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES

    companion object {
        private val GROUND_LIGHT = Color.parseColor("#EEF3F6")
        private val GROUND_DARK = Color.parseColor("#070B12")
    }
}
