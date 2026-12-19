package com.indexesstore.nasqo_pro_erp

import android.content.Context
import android.print.PrintManager
import android.print.PrintAttributes
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.webkit.WebChromeClient
import android.webkit.ConsoleMessage
import android.webkit.WebResourceError
import android.webkit.PermissionRequest
import android.graphics.Bitmap
import android.util.Log
import android.view.Choreographer
import android.view.ViewTreeObserver
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityManager
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsAnimationCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.MethodChannel
import io.flutter.plugin.common.StandardMessageCodec
import io.flutter.plugin.platform.PlatformView
import io.flutter.plugin.platform.PlatformViewFactory
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.util.UUID

/** Ephemeral instance IDs only; never record URLs, workspace/record IDs or text. */
internal object HybridLifecycleDiagnostics {
    val processInstance: String = UUID.randomUUID().toString()
    fun log(event: String, instance: String, detail: String = "") {
        Log.i("NASQO_LIFECYCLE", "process=$processInstance instance=$instance event=$event $detail")
    }
}

/**
 * Serves the bundled React ES modules from a local HTTPS origin.
 * Every unknown path, remote request and external navigation is rejected.
 * The only native bridge is an explicit, main-frame-only NasqoHome channel.
 */
interface HybridCameraPermissionHost {
    fun requestCameraPermission(owner: Any, callback: (Boolean) -> Unit)
    fun cancelCameraPermission(owner: Any)
    fun registerCameraStopListener(listener: () -> Unit)
    fun unregisterCameraStopListener(listener: () -> Unit)
}

class OfflineHybridViewFactory(
    private val messenger: BinaryMessenger,
    private val cameraHost: HybridCameraPermissionHost
) :
    PlatformViewFactory(StandardMessageCodec.INSTANCE) {
    override fun create(context: Context, viewId: Int, args: Any?): PlatformView =
        OfflineHybridView(context, messenger, viewId, cameraHost)
}

private class OfflineHybridView(
    context: Context,
    messenger: BinaryMessenger,
    id: Int,
    private val cameraHost: HybridCameraPermissionHost
) : PlatformView {
    // Match the hard UTF-16 envelope bound in Dart and messageLimits.ts.
    // Dart applies the smaller per-action budgets plus command validation.
    private val maxRequestLength = 16 * 1024 * 1024
    private val origin = "https://appassets.androidplatform.net"
    private val resourcePrefix = "/offline/flutter_assets/assets/web/"
    private val assetLoader = WebViewAssetLoader.Builder()
        .setDomain("appassets.androidplatform.net")
        .addPathHandler("/offline/", WebViewAssetLoader.AssetsPathHandler(context))
        .build()

    private val webView = WebView(context)
    private val channel = MethodChannel(messenger, "nasqo/offline_hybrid/$id")
    private val instance = UUID.randomUUID().toString()
    private var pageLoads = 0
    private var started = false
    private var disposed = false
    private var lastImeVisible = false
    private var lastWebViewHeight = 0
    private var pendingA11yViewportSync = false
    private var viewportSyncQueued = false
    private val accessibilityManager =
        context.getSystemService(Context.ACCESSIBILITY_SERVICE) as? AccessibilityManager
    private val a11yStateListener = AccessibilityManager.AccessibilityStateChangeListener { enabled ->
        if (enabled && pendingA11yViewportSync && !disposed && started) {
            syncAccessibilityAfterViewportChange("a11y-enabled")
        }
    }
    private val globalLayoutListener = ViewTreeObserver.OnGlobalLayoutListener {
        if (disposed || !started) return@OnGlobalLayoutListener
        val imeVisible = ViewCompat.getRootWindowInsets(webView)
            ?.isVisible(WindowInsetsCompat.Type.ime()) == true
        if (imeVisible) {
            pendingA11yViewportSync = false
        } else if (lastImeVisible) {
            syncAccessibilityAfterViewportChange("global-layout-ime-hidden")
        }
        lastImeVisible = imeVisible
    }
    private var pendingCamera: PermissionRequest? = null
    @Volatile
    private var activeReplyProxy: androidx.webkit.JavaScriptReplyProxy? = null
    private val cameraStopListener: () -> Unit = { stopCameraCapture() }

    init {
        // Inspect the bundled UI only in debuggable test builds; release remains closed.
        if ((context.applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true)
        }
        HybridLifecycleDiagnostics.log("webview-created", instance)
        cameraHost.registerCameraStopListener(cameraStopListener)
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            blockNetworkLoads = true
            javaScriptCanOpenWindowsAutomatically = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.M) {
                offscreenPreRaster = true
            }
        }
        // Prevent Chromium AutofillHintsService NullPointerException inside Flutter
        // PlatformView hosting while preserving HTML input semantics and IME.
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
            webView.importantForAutofill = android.view.View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
        }
        // Refresh Chromium's cached accessibility bounds and React visualViewport
        // immediately when the IME hides or the hosted WebView expands back on API 36.
        accessibilityManager?.addAccessibilityStateChangeListener(a11yStateListener)
        webView.viewTreeObserver.addOnGlobalLayoutListener(globalLayoutListener)
        ViewCompat.setOnApplyWindowInsetsListener(webView) { view, insets ->
            val imeVisible = insets.isVisible(WindowInsetsCompat.Type.ime())
            if (imeVisible) {
                pendingA11yViewportSync = false
            } else if (lastImeVisible) {
                syncAccessibilityAfterViewportChange("ime-insets-hidden")
            }
            lastImeVisible = imeVisible
            ViewCompat.onApplyWindowInsets(view, insets)
        }
        ViewCompat.setWindowInsetsAnimationCallback(
            webView,
            object : WindowInsetsAnimationCompat.Callback(DISPATCH_MODE_CONTINUE_ON_SUBTREE) {
                override fun onProgress(
                    insets: WindowInsetsCompat,
                    runningAnimations: MutableList<WindowInsetsAnimationCompat>
                ): WindowInsetsCompat = insets

                override fun onEnd(animation: WindowInsetsAnimationCompat) {
                    if ((animation.typeMask and WindowInsetsCompat.Type.ime()) != 0) {
                        val imeVisible = ViewCompat.getRootWindowInsets(webView)
                            ?.isVisible(WindowInsetsCompat.Type.ime()) == true
                        if (!imeVisible) {
                            syncAccessibilityAfterViewportChange("ime-anim-end")
                        }
                    }
                }
            }
        )
        webView.addOnLayoutChangeListener { _, _, top, _, bottom, _, _, _, _ ->
            val height = bottom - top
            if (lastWebViewHeight > 0 && height > lastWebViewHeight) {
                syncAccessibilityAfterViewportChange("layout-expand")
            }
            if (height > 0) lastWebViewHeight = height
        }
        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                // getUserMedia is called only by the QR camera button. Never grant
                // all requested resources: audio and non-local origins are denied.
                if (disposed || !started || pendingCamera != null ||
                    !HybridCameraPolicy.allows(request.origin.toString(), webView.url, request.resources)) {
                    request.deny()
                    return
                }
                pendingCamera = request
                cameraHost.requestCameraPermission(this@OfflineHybridView) { granted ->
                    if (pendingCamera !== request) return@requestCameraPermission
                    pendingCamera = null
                    if (granted && started && !disposed &&
                        HybridCameraPolicy.allows(request.origin.toString(), webView.url, request.resources)) {
                        request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
                        HybridLifecycleDiagnostics.log("camera-permission-granted", instance)
                    } else {
                        request.deny()
                        HybridLifecycleDiagnostics.log("camera-permission-denied", instance)
                    }
                }
            }

            override fun onPermissionRequestCanceled(request: PermissionRequest) {
                if (pendingCamera === request) {
                    pendingCamera = null
                    cameraHost.cancelCameraPermission(this@OfflineHybridView)
                }
            }

            override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                // Never log financial records or restored backup content.
                return true
            }
        }
        webView.webViewClient = object : WebViewClient() {
            override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
                activeReplyProxy = null
                cancelPendingCamera()
            }
            override fun onPageFinished(view: WebView, url: String) {
                pageLoads += 1
                HybridLifecycleDiagnostics.log("page-finished", instance, "loads=$pageLoads")
            }
            override fun onReceivedError(
                view: WebView,
                request: WebResourceRequest,
                error: WebResourceError
            ) {
                Log.e("NASQO_HYBRID", "load-error code=${error.errorCode} mainFrame=${request.isForMainFrame}")
            }
            override fun onReceivedHttpError(
                view: WebView,
                request: WebResourceRequest,
                response: WebResourceResponse
            ) {
                Log.e("NASQO_HYBRID", "http-error status=${response.statusCode} mainFrame=${request.isForMainFrame}")
            }
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse {
                val url = request.url
                if (request.method != "GET" ||
                    url.scheme != "https" ||
                    url.host != "appassets.androidplatform.net" ||
                    !url.path.orEmpty().startsWith(resourcePrefix)) {
                    return denied()
                }
                return assetLoader.shouldInterceptRequest(url) ?: denied()
            }

            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                val url = request.url
                return url.scheme != "https" ||
                    url.host != "appassets.androidplatform.net" ||
                    !url.path.orEmpty().startsWith(resourcePrefix)
            }
        }

        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(webView, "NasqoHome", setOf(origin)) {
                _, message, sourceOrigin, isMainFrame, replyProxy ->
                if (isMainFrame && sourceOrigin.toString() == origin &&
                    message.type == WebMessageCompat.TYPE_STRING) {
                    activeReplyProxy = replyProxy
                    val data = message.data
                    if (data != null && data.length <= maxRequestLength) {
                        channel.invokeMethod("message", data)
                    } else if (data != null) {
                        HybridLifecycleDiagnostics.log("bridge-oversized", instance, "length=${data.length}")
                    }
                }
            }
            // Flutter registers its MethodChannel handler first, then sends "start".
        } else {
            webView.loadDataWithBaseURL(
                origin,
                "<html><body><p>Android WebView is not supported.</p></body></html>",
                "text/html",
                "UTF-8",
                null
            )
        }

        channel.setMethodCallHandler { call, result ->
            when (call.method) {
                "dispatchBack" -> {
                    // Android dialogs and external Activities consume back
                    // before Flutter. A WebView IME must consume it before JS.
                    val event = call.arguments as? String
                    if (!started || disposed || event == null || event.length > 1000) {
                        result.success("unavailable")
                    } else if (ViewCompat.getRootWindowInsets(webView)
                            ?.isVisible(WindowInsetsCompat.Type.ime()) == true) {
                        ViewCompat.getWindowInsetsController(webView)?.hide(WindowInsetsCompat.Type.ime())
                        webView.evaluateJavascript(
                            "(function(){var e=document.activeElement;if(e&&typeof e.blur==='function')e.blur();})()", null)
                        webView.clearFocus()
                        syncAccessibilityAfterViewportChange("back-ime")
                        HybridLifecycleDiagnostics.log("back-ime", instance)
                        result.success("ime")
                    } else {
                        webView.evaluateJavascript(
                            "(function(){return typeof window.__nasqoHybridReceive==='function' && window.__nasqoHybridReceive(${JSONObject.quote(event)});})()"
                        ) { accepted ->
                            // No bridge reply or listener is NEVER permission
                            // to finish Activity. Flutter awaits a correlated reply.
                            result.success(if (accepted == "true") "sent" else "unavailable")
                        }
                    }
                }
                "lifecycle" -> {
                    val state = call.arguments as? String
                    if (state in setOf("resumed", "inactive", "hidden", "paused", "detached")) {
                        HybridLifecycleDiagnostics.log("flutter-$state", instance, "loads=$pageLoads")
                        if (started && !disposed && state in setOf("inactive", "hidden", "paused")) {
                            // Best-effort extra checkpoint; React also writes
                            // every committed UI change, never only on pause.
                            webView.evaluateJavascript(
                                "window.dispatchEvent(new CustomEvent('nasqo:checkpoint'));", null)
                        }
                        // An Android runtime permission dialog can make Flutter
                        // inactive. Cancel only on actual background transitions.
                        if (state in setOf("hidden", "paused", "detached")) {
                            stopCameraCapture()
                            if (started && !disposed) webView.onPause()
                        } else if (state == "resumed" && started && !disposed) {
                            webView.onResume()
                        }
                    }
                    // Do not loadUrl/reload or synthesize financial requests.
                    result.success(null)
                }
                "start" -> {
                    if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
                        result.error("UNSUPPORTED", "WebView message listener is unavailable", null)
                    } else {
                        if (!started) {
                            started = true
                            webView.loadUrl("$origin${resourcePrefix}index.html")
                        }
                        result.success(null)
                    }
                }
                "printCurrentPage" -> {
                    try {
                        val title = call.arguments as? String ?: throw IllegalArgumentException()
                        require(started && title.length in 1..160 && webView.url.orEmpty().startsWith("$origin$resourcePrefix"))
                        val manager = context.getSystemService(Context.PRINT_SERVICE) as PrintManager
                        manager.print(title, webView.createPrintDocumentAdapter(title),
                            PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build())
                        result.success(true)
                    } catch (_: Exception) {
                        result.error("PRINT_FAILED", "Unable to open Android print preview", null)
                    }
                }
                "respond" -> {
                    val response = call.arguments as? String
                    val reply = activeReplyProxy
                    if (response == null || response.length > 24000000) {
                        result.error("INVALID_RESPONSE", "Invalid bridge response", null)
                    } else if (reply != null && WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
                        try {
                            reply.postMessage(response)
                            result.success(null)
                            return@setMethodCallHandler
                        } catch (_: Exception) {
                            activeReplyProxy = null
                        }
                    } else if (response.length <= 64000) {
                        webView.evaluateJavascript("window.__nasqoHybridReceive(${JSONObject.quote(response)});", null)
                        result.success(null)
                    } else {
                        val key = JSONObject.quote(UUID.randomUUID().toString())
                        fun send(offset: Int) {
                            if (offset >= response.length) {
                                webView.evaluateJavascript("(function(){var m=window.__nasqoNativeChunks;var s=m[$key].join('');delete m[$key];window.__nasqoHybridReceive(s);})()", null)
                                result.success(null)
                                return
                            }
                            val end = minOf(response.length, offset + 64000).let {
                                if (it < response.length && Character.isHighSurrogate(response[it-1])) it-1 else it
                            }
                            val quoted = JSONObject.quote(response.substring(offset,end))
                            val script = "(function(){var m=window.__nasqoNativeChunks||(window.__nasqoNativeChunks=Object.create(null));(m[$key]||(m[$key]=[])).push($quoted);})()"
                            webView.evaluateJavascript(script) { send(end) }
                        }
                        send(0)
                    }
                }
                else -> result.notImplemented()
            }
        }
    }

    private fun syncAccessibilityAfterViewportChange(reason: String) {
        if (disposed || !started) return
        val imeVisible = ViewCompat.getRootWindowInsets(webView)
            ?.isVisible(WindowInsetsCompat.Type.ime()) == true
        if (reason != "a11y-enabled" && !imeVisible) {
            pendingA11yViewportSync = true
        }
        if (viewportSyncQueued) return
        viewportSyncQueued = true
        webView.post {
            viewportSyncQueued = false
            if (disposed || !started) return@post
            val currentImeVisible = ViewCompat.getRootWindowInsets(webView)
                ?.isVisible(WindowInsetsCompat.Type.ime()) == true
            val a11yEnabled = accessibilityManager?.isEnabled == true
            if (a11yEnabled && !currentImeVisible && reason == "a11y-enabled") {
                pendingA11yViewportSync = false
            }
            HybridLifecycleDiagnostics.log(
                "viewport-sync",
                instance,
                "reason=$reason h=${webView.height} ime=$currentImeVisible a11y=$a11yEnabled pending=$pendingA11yViewportSync"
            )
            webView.requestLayout()
            webView.invalidate()
            Choreographer.getInstance().postFrameCallback {
                if (disposed || !started) return@postFrameCallback
                if (webView.isAttachedToWindow) {
                    webView.parent?.notifySubtreeAccessibilityStateChanged(
                        webView,
                        webView,
                        AccessibilityEvent.CONTENT_CHANGE_TYPE_SUBTREE
                    )
                }
                webView.sendAccessibilityEvent(AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED)
                webView.sendAccessibilityEvent(AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED)
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('nasqo:viewport-sync'));window.dispatchEvent(new Event('resize'));",
                    null
                )
            }
        }
    }

    private fun denied(): WebResourceResponse =
        WebResourceResponse("text/plain", "utf-8", ByteArrayInputStream(ByteArray(0)))

    private fun cancelPendingCamera() {
        val request = pendingCamera
        pendingCamera = null
        cameraHost.cancelCameraPermission(this)
        request?.deny()
    }

    private fun stopCameraCapture() {
        cancelPendingCamera()
        if (started && !disposed) {
            webView.evaluateJavascript("window.dispatchEvent(new Event('nasqo:camera-stop'));", null)
        }
    }

    override fun getView(): WebView = webView

    override fun dispose() {
        activeReplyProxy = null
        stopCameraCapture()
        cameraHost.unregisterCameraStopListener(cameraStopListener)
        disposed = true
        accessibilityManager?.removeAccessibilityStateChangeListener(a11yStateListener)
        if (webView.viewTreeObserver.isAlive) {
            webView.viewTreeObserver.removeOnGlobalLayoutListener(globalLayoutListener)
        }
        ViewCompat.setWindowInsetsAnimationCallback(webView, null)
        HybridLifecycleDiagnostics.log("webview-disposed", instance, "loads=$pageLoads")
        channel.setMethodCallHandler(null)
        webView.stopLoading()
        webView.destroy()
    }
}
