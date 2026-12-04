package uk.example.qrlt.keepalive

import android.content.Intent
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class QrltKeepAliveModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("QrltKeepAlive")
    Function("start") { title: String, text: String ->
      val context = appContext.reactContext ?: return@Function false
      val intent = Intent(context, KeepAliveService::class.java)
        .putExtra("title", title).putExtra("text", text)
      try {
        if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent)
        else context.startService(intent)
        true
      } catch (_: Exception) { false }
    }
    Function("stop") {
      appContext.reactContext?.stopService(Intent(appContext.reactContext, KeepAliveService::class.java)) ?: false
    }
    Function("isRunning") { KeepAliveService.running }
    OnDestroy {
      appContext.reactContext?.let { it.stopService(Intent(it, KeepAliveService::class.java)) }
    }
  }
}
