package in.xperiserv.pulse

import android.Manifest
import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.view.View
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.content.ContextCompat
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.google.android.material.button.MaterialButton

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var loadingProgress: ProgressBar
    private lateinit var offlineOverlay: LinearLayout

    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var pendingWebPermissionRequest: PermissionRequest? = null
    private var lastBackPressedAt: Long = 0L

    private val allowedHost: String
        get() = BuildConfig.PULSE_APP_HOST.lowercase()

    private val baseUrl: String
        get() = BuildConfig.PULSE_APP_URL

    private val fileChooserLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val callback = filePathCallback
            filePathCallback = null
            if (callback == null) return@registerForActivityResult

            if (result.resultCode != RESULT_OK || result.data == null) {
                callback.onReceiveValue(null)
                return@registerForActivityResult
            }

            val data = result.data!!
            val uris = mutableListOf<Uri>()
            val clipData = data.clipData
            if (clipData != null && clipData.itemCount > 0) {
                for (i in 0 until clipData.itemCount) {
                    clipData.getItemAt(i).uri?.let { uris.add(it) }
                }
            } else {
                data.data?.let { uris.add(it) }
            }
            callback.onReceiveValue(if (uris.isNotEmpty()) uris.toTypedArray() else null)
        }

    private val runtimePermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { results ->
            val pending = pendingWebPermissionRequest
            pendingWebPermissionRequest = null
            if (pending == null) return@registerForActivityResult

            val grantedResources = mutableListOf<String>()
            for (resource in pending.resources) {
                when (resource) {
                    PermissionRequest.RESOURCE_AUDIO_CAPTURE -> {
                        if (hasPermission(Manifest.permission.RECORD_AUDIO) ||
                            results[Manifest.permission.RECORD_AUDIO] == true
                        ) {
                            grantedResources.add(resource)
                        }
                    }
                    PermissionRequest.RESOURCE_VIDEO_CAPTURE -> {
                        if (hasPermission(Manifest.permission.CAMERA) ||
                            results[Manifest.permission.CAMERA] == true
                        ) {
                            grantedResources.add(resource)
                        }
                    }
                }
            }

            if (grantedResources.isNotEmpty()) {
                pending.grant(grantedResources.toTypedArray())
            } else {
                pending.deny()
            }
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen()
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        webView = findViewById(R.id.pulseWebView)
        loadingProgress = findViewById(R.id.loadingProgress)
        offlineOverlay = findViewById(R.id.offlineOverlay)
        val rootContainer = findViewById<View>(R.id.rootContainer)

        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, insets ->
            val systemBars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime(),
            )
            view.setPadding(systemBars.left, systemBars.top, systemBars.right, systemBars.bottom)
            insets
        }

        findViewById<MaterialButton>(R.id.retryButton).setOnClickListener {
            offlineOverlay.visibility = View.GONE
            if (webView.url.isNullOrBlank()) {
                webView.loadUrl(baseUrl)
            } else {
                webView.reload()
            }
        }

        configureWebView()
        setupBackNavigation()
        requestNotificationPermissionIfNeeded()

        val initialUrl = resolveSafeLaunchUrl(intent) ?: baseUrl
        webView.loadUrl(initialUrl)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val deepLinkUrl = resolveSafeLaunchUrl(intent)
        if (deepLinkUrl != null) {
            offlineOverlay.visibility = View.GONE
            webView.loadUrl(deepLinkUrl)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(webView, false)

        with(webView.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = true
            @Suppress("DEPRECATION")
            allowFileAccessFromFileURLs = false
            @Suppress("DEPRECATION")
            allowUniversalAccessFromFileURLs = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            cacheMode = WebSettings.LOAD_DEFAULT
            setSupportMultipleWindows(false)
            useWideViewPort = true
            loadWithOverviewMode = true
            userAgentString = "$userAgentString PulseAndroid/${BuildConfig.VERSION_NAME}"
        }

        webView.addJavascriptInterface(PulseAndroidBridge(this, webView), "PulseAndroid")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?,
            ): Boolean {
                val uri = request?.url ?: return true
                val scheme = uri.scheme?.lowercase().orEmpty()
                val host = uri.host?.lowercase().orEmpty()

                // Strictly keep verified Pulse HTTPS origin inside the WebView
                if (scheme == "https" && host == allowedHost) {
                    return false
                }

                // Open external web links safely in Chrome Custom Tabs
                if (scheme == "https" || scheme == "http") {
                    openExternalUrl(uri)
                    return true
                }

                // Allow Pulse ID QR custom scheme deep links
                if (scheme == "pulse") {
                    val target = buildUrlFromPulseDeepLink(uri)
                    if (target != null) {
                        view?.loadUrl(target)
                    }
                    return true
                }

                // Block javascript:, file:, content:, intent:, etc.
                return true
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                loadingProgress.visibility = View.GONE
                CookieManager.getInstance().flush()
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?,
            ) {
                super.onReceivedError(view, request, error)
                if (request?.isForMainFrame == true) {
                    loadingProgress.visibility = View.GONE
                    offlineOverlay.visibility = View.VISIBLE
                }
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                if (newProgress in 1..99) {
                    loadingProgress.visibility = View.VISIBLE
                    loadingProgress.progress = newProgress
                } else {
                    loadingProgress.visibility = View.GONE
                }
            }

            override fun onPermissionRequest(request: PermissionRequest?) {
                if (request == null) return
                val origin = request.origin
                val isTrustedOrigin =
                    origin?.scheme.equals("https", ignoreCase = true) &&
                        origin?.host.equals(allowedHost, ignoreCase = true)

                if (!isTrustedOrigin) {
                    request.deny()
                    return
                }

                val neededPermissions = mutableListOf<String>()
                val allowedResources = mutableListOf<String>()
                for (res in request.resources) {
                    when (res) {
                        PermissionRequest.RESOURCE_AUDIO_CAPTURE -> {
                            allowedResources.add(res)
                            if (!hasPermission(Manifest.permission.RECORD_AUDIO)) {
                                neededPermissions.add(Manifest.permission.RECORD_AUDIO)
                            }
                        }
                        PermissionRequest.RESOURCE_VIDEO_CAPTURE -> {
                            allowedResources.add(res)
                            if (!hasPermission(Manifest.permission.CAMERA)) {
                                neededPermissions.add(Manifest.permission.CAMERA)
                            }
                        }
                    }
                }

                if (allowedResources.isEmpty()) {
                    request.deny()
                    return
                }

                runOnUiThread {
                    if (neededPermissions.isEmpty()) {
                        request.grant(allowedResources.toTypedArray())
                    } else {
                        pendingWebPermissionRequest?.deny()
                        pendingWebPermissionRequest = request
                        runtimePermissionLauncher.launch(neededPermissions.toTypedArray())
                    }
                }
            }

            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?,
            ): Boolean {
                this@MainActivity.filePathCallback?.onReceiveValue(null)
                this@MainActivity.filePathCallback = filePathCallback

                val intent = Intent(Intent.ACTION_GET_CONTENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "*/*"
                    val acceptTypes = fileChooserParams?.acceptTypes
                        ?.filter { it.isNotBlank() }
                        ?.toTypedArray()
                    if (!acceptTypes.isNullOrEmpty()) {
                        putExtra(Intent.EXTRA_MIME_TYPES, acceptTypes)
                    }
                    putExtra(
                        Intent.EXTRA_ALLOW_MULTIPLE,
                        fileChooserParams?.mode == FileChooserParams.MODE_OPEN_MULTIPLE,
                    )
                }

                return try {
                    fileChooserLauncher.launch(Intent.createChooser(intent, "Choose file"))
                    true
                } catch (_: Exception) {
                    this@MainActivity.filePathCallback?.onReceiveValue(null)
                    this@MainActivity.filePathCallback = null
                    false
                }
            }
        }

        webView.setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            val parsed = Uri.parse(url)
            if (!parsed.scheme.equals("https", ignoreCase = true)) return@setDownloadListener

            val fileName = URLUtil.guessFileName(url, contentDisposition, mimeType)
            val isSameHost = parsed.host.equals(allowedHost, ignoreCase = true)
            val cookies = if (isSameHost) CookieManager.getInstance().getCookie(url) else null
            val request = DownloadManager.Request(parsed).apply {
                setMimeType(mimeType)
                if (!cookies.isNullOrBlank()) {
                    addRequestHeader("Cookie", cookies)
                }
                addRequestHeader("User-Agent", userAgent)
                setTitle(fileName)
                setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName)
            }
            val dm = getSystemService(DOWNLOAD_SERVICE) as DownloadManager
            dm.enqueue(request)
            Toast.makeText(this, R.string.download_started, Toast.LENGTH_SHORT).show()
        }
    }

    private fun setupBackNavigation() {
        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    if (webView.canGoBack()) {
                        webView.goBack()
                        return
                    }
                    val now = System.currentTimeMillis()
                    if (now - lastBackPressedAt < 2000L) {
                        finish()
                    } else {
                        lastBackPressedAt = now
                        Toast.makeText(
                            this@MainActivity,
                            R.string.press_back_again,
                            Toast.LENGTH_SHORT,
                        ).show()
                    }
                }
            },
        )
    }

    private fun resolveSafeLaunchUrl(intent: Intent?): String? {
        val data = intent?.data ?: return null
        val scheme = data.scheme?.lowercase().orEmpty()
        if (scheme == "https" && data.host?.lowercase() == allowedHost) {
            return data.toString()
        }
        if (scheme == "pulse") {
            return buildUrlFromPulseDeepLink(data)
        }
        return null
    }

    private fun buildUrlFromPulseDeepLink(uri: Uri): String? {
        if (!uri.host.equals("user", ignoreCase = true)) return null
        val rawHandle = uri.pathSegments.firstOrNull().orEmpty().trim().removePrefix("@")
        if (!Regex("^[a-zA-Z0-9_.-]{3,28}$").matches(rawHandle)) return null
        return "$baseUrl/?u=${Uri.encode(rawHandle.lowercase())}"
    }

    private fun openExternalUrl(uri: Uri) {
        try {
            val customTabs = CustomTabsIntent.Builder()
                .setShowTitle(true)
                .build()
            customTabs.launchUrl(this, uri)
        } catch (_: Exception) {
            startActivity(Intent(Intent.ACTION_VIEW, uri))
        }
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            !hasPermission(Manifest.permission.POST_NOTIFICATIONS)
        ) {
            runtimePermissionLauncher.launch(arrayOf(Manifest.permission.POST_NOTIFICATIONS))
        }
    }

    private fun hasPermission(permission: String): Boolean {
        return ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED
    }

    override fun onPause() {
        super.onPause()
        CookieManager.getInstance().flush()
    }

    override fun onDestroy() {
        pendingWebPermissionRequest?.deny()
        pendingWebPermissionRequest = null
        filePathCallback?.onReceiveValue(null)
        filePathCallback = null
        webView.destroy()
        super.onDestroy()
    }
}
