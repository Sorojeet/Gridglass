package com.gridglass.app

import java.net.URI

/**
 * Where each address the app's screen asks for comes from.
 *
 * The app shows https://gridglass.in/ but serves the page itself and everything under /static/ from the
 * copy packed inside the app (assets/web), so it opens instantly and without a connection. Tools still
 * call the server at /api/. Every other page of the website (guides, privacy, about…) opens in the
 * browser, so the app only ever shows the app itself.
 */
object Routes {
    const val HOST = "gridglass.in"
    const val HOME = "https://$HOST/"

    enum class Kind {
        /** The app's own page: assets/web/index.html. */
        SHELL,
        /** A file under /static/: served from assets/web/static, or the network if it isn't packed. */
        ASSET,
        /** Left to the network: the API, and anything a page loads from other sites. */
        NETWORK,
        /** Opened outside the app: other pages of the website, other sites, mail, the Play Store. */
        EXTERNAL,
    }

    private val SITE_HOSTS = setOf(HOST, "www.$HOST")

    /** [url] is a request the page makes; [isNavigation] is true when it would replace the page. */
    fun classify(url: String, isNavigation: Boolean): Kind {
        val uri = try { URI(url) } catch (e: Exception) { return if (isNavigation) Kind.EXTERNAL else Kind.NETWORK }
        val scheme = uri.scheme?.lowercase()
        if (scheme != "https" && scheme != "http") {
            return if (isNavigation) Kind.EXTERNAL else Kind.NETWORK // market:, mailto:, intent:…
        }
        val onSite = uri.host?.lowercase() in SITE_HOSTS
        val path = uri.rawPath.orEmpty().ifEmpty { "/" }
        if (!onSite || scheme != "https") return if (isNavigation) Kind.EXTERNAL else Kind.NETWORK
        return when {
            path == "/" || path == "/index.html" -> Kind.SHELL
            path.startsWith("/static/") -> if (isNavigation) Kind.EXTERNAL else Kind.ASSET
            isNavigation -> Kind.EXTERNAL
            else -> Kind.NETWORK
        }
    }

    /** "/static/css/app.css?v=3" -> "web/static/css/app.css"; null for anything that isn't a plain static path. */
    fun assetPath(url: String): String? {
        val path = try { URI(url).path } catch (e: Exception) { return null } ?: return null
        if (path == "/" || path == "/index.html") return "web/index.html"
        if (!path.startsWith("/static/") || path.contains("..") || path.endsWith("/")) return null
        return "web$path"
    }

    private val TYPES = mapOf(
        "html" to "text/html", "css" to "text/css", "js" to "text/javascript", "mjs" to "text/javascript",
        "json" to "application/json", "webmanifest" to "application/manifest+json", "svg" to "image/svg+xml",
        "png" to "image/png", "jpg" to "image/jpeg", "webp" to "image/webp", "ico" to "image/x-icon",
        "woff2" to "font/woff2", "woff" to "font/woff", "ttf" to "font/ttf", "txt" to "text/plain",
        "wasm" to "application/wasm",
    )

    fun mimeType(assetPath: String): String =
        TYPES[assetPath.substringAfterLast('.', "").lowercase()] ?: "application/octet-stream"

    /** A file name safe to save on the phone: no folders, no control characters, never empty. */
    fun safeFileName(name: String?): String {
        val cleaned = name.orEmpty().substringAfterLast('/').substringAfterLast('\\')
            .filter { it >= ' ' && it !in "<>:\"|?*" }.trim().trimStart('.')
        return cleaned.take(120).ifEmpty { "gridglass-file" }
    }
}
