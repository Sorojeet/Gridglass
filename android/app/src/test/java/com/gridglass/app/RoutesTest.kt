package com.gridglass.app

import com.gridglass.app.Routes.Kind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class RoutesTest {
    private fun nav(url: String) = Routes.classify(url, isNavigation = true)
    private fun req(url: String) = Routes.classify(url, isNavigation = false)

    @Test fun theAppPageComesFromTheApp() {
        assertEquals(Kind.SHELL, nav("https://gridglass.in/"))
        assertEquals(Kind.SHELL, nav("https://gridglass.in"))
        assertEquals(Kind.SHELL, nav("https://gridglass.in/#/tool/sort"))
        assertEquals(Kind.SHELL, nav("https://gridglass.in/?source=android"))
        assertEquals(Kind.SHELL, req("https://www.gridglass.in/index.html"))
    }

    @Test fun staticFilesComeFromTheApp() {
        assertEquals(Kind.ASSET, req("https://gridglass.in/static/js/app.js"))
        assertEquals(Kind.ASSET, req("https://gridglass.in/static/css/app.css?v=12"))
    }

    @Test fun toolsUseTheServer() {
        assertEquals(Kind.NETWORK, req("https://gridglass.in/api/v1/files"))
        assertEquals(Kind.NETWORK, req("https://fonts.example.com/font.woff2"))
    }

    @Test fun otherPagesOpenOutsideTheApp() {
        assertEquals(Kind.EXTERNAL, nav("https://gridglass.in/guides"))
        assertEquals(Kind.EXTERNAL, nav("https://gridglass.in/privacy"))
        assertEquals(Kind.EXTERNAL, nav("https://gridglass.in/static/icon-512.png"))
        assertEquals(Kind.EXTERNAL, nav("https://example.com/"))
        assertEquals(Kind.EXTERNAL, nav("http://gridglass.in/"))
        assertEquals(Kind.EXTERNAL, nav("market://details?id=com.gridglass.app"))
        assertEquals(Kind.EXTERNAL, nav("mailto:hello@gridglass.in"))
        assertEquals(Kind.EXTERNAL, nav("not a url"))
    }

    @Test fun assetPaths() {
        assertEquals("web/index.html", Routes.assetPath("https://gridglass.in/"))
        assertEquals("web/static/js/app.js", Routes.assetPath("https://gridglass.in/static/js/app.js?v=2"))
        assertNull(Routes.assetPath("https://gridglass.in/static/../secret"))
        assertNull(Routes.assetPath("https://gridglass.in/static/"))
        assertNull(Routes.assetPath("https://gridglass.in/api/v1/files"))
    }

    @Test fun mimeTypes() {
        assertEquals("text/javascript", Routes.mimeType("web/static/js/app.js"))
        assertEquals("font/woff2", Routes.mimeType("web/static/fonts/x.WOFF2"))
        assertEquals("application/octet-stream", Routes.mimeType("web/static/blob"))
    }

    @Test fun safeNames() {
        assertEquals("report.csv", Routes.safeFileName("../../report.csv"))
        assertEquals("a b.xlsx", Routes.safeFileName("a\u0000 b.xlsx"))
        assertEquals("gridglass-file", Routes.safeFileName(""))
        assertEquals("gridglass-file", Routes.safeFileName(null))
        assertEquals("hidden.csv", Routes.safeFileName("..hidden.csv"))
    }
}
