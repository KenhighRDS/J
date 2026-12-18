package com.jsignals.app

import android.app.Activity
import android.os.Build
import android.view.WindowManager
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.util.function.Consumer

/**
 * The guest video screen: FLAG_SECURE (screenshots and recordings come out black) while it is open, and a "capture"
 * event when Android reports a screenshot (Android 14+) or a recording that shows the app (Android 15+).
 */
@CapacitorPlugin(name = "JSecure")
class JSecurePlugin : Plugin() {
    private var shotCallback: Activity.ScreenCaptureCallback? = null
    private var recordCallback: Consumer<Int>? = null

    @PluginMethod
    fun setSecure(call: PluginCall) {
        val on = call.getBoolean("on", false) ?: false
        activity.runOnUiThread {
            if (on) activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
            if (on) watch() else unwatch()
            call.resolve(JSObject().put("screenshots", Build.VERSION.SDK_INT >= 34).put("recordings", Build.VERSION.SDK_INT >= 35))
        }
    }

    private fun emit(kind: String) = notifyListeners("capture", JSObject().put("kind", kind))

    private fun watch() {
        if (Build.VERSION.SDK_INT >= 34 && shotCallback == null) {
            val cb = Activity.ScreenCaptureCallback { emit("screenshot") }
            try { activity.registerScreenCaptureCallback(activity.mainExecutor, cb); shotCallback = cb } catch (_: SecurityException) { }
        }
        if (Build.VERSION.SDK_INT >= 35 && recordCallback == null) {
            val cb = Consumer<Int> { state -> if (state == WindowManager.SCREEN_RECORDING_STATE_VISIBLE) emit("recording") }
            try {
                val now = activity.windowManager.addScreenRecordingCallback(activity.mainExecutor, cb)
                recordCallback = cb
                if (now == WindowManager.SCREEN_RECORDING_STATE_VISIBLE) emit("recording")
            } catch (_: SecurityException) { }
        }
    }

    private fun unwatch() {
        if (Build.VERSION.SDK_INT >= 34) shotCallback?.let { activity.unregisterScreenCaptureCallback(it) }
        if (Build.VERSION.SDK_INT >= 35) recordCallback?.let { activity.windowManager.removeScreenRecordingCallback(it) }
        shotCallback = null
        recordCallback = null
    }

    override fun handleOnDestroy() { unwatch() }
}
