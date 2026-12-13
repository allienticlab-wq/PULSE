package in.xperiserv.pulse

import android.content.Intent
import android.view.HapticFeedbackConstants
import android.webkit.JavascriptInterface
import android.webkit.WebView

/**
 * Minimal, read-only & non-privileged native bridge exposed as `window.PulseAndroid`
 * exclusively to the verified Pulse HTTPS origin.
 */
class PulseAndroidBridge(
    private val activity: MainActivity,
    private val webView: WebView,
) {
    @JavascriptInterface
    fun getPlatform(): String = "android-native"

    @JavascriptInterface
    fun getAppVersion(): String = BuildConfig.VERSION_NAME

    @JavascriptInterface
    fun getPackageName(): String = BuildConfig.APPLICATION_ID

    @JavascriptInterface
    fun hapticTap() {
        activity.runOnUiThread {
            webView.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
        }
    }

    @JavascriptInterface
    fun shareText(title: String?, text: String?) {
        val safeText = text?.trim()?.take(1000) ?: return
        if (safeText.isEmpty()) return
        val safeTitle = title?.trim()?.take(120).orEmpty().ifEmpty { "Share via Pulse" }
        activity.runOnUiThread {
            val sendIntent = Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_SUBJECT, safeTitle)
                putExtra(Intent.EXTRA_TEXT, safeText)
            }
            activity.startActivity(Intent.createChooser(sendIntent, safeTitle))
        }
    }
}
