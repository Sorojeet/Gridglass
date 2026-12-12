# The page calls these through window.GGNative.
-keepclassmembers class com.gridglass.app.NativeBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes JavascriptInterface
