package uk.example.qrlt.keepalive

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager

/** Runs only during a game, cannot be started by another app, never restarts itself. */
class KeepAliveService : Service() {
  companion object {
    @Volatile var running = false
      private set
    private const val CHANNEL = "qrlt-game"
    private const val NOTIFICATION = 1801
  }
  private var wakeLock: PowerManager.WakeLock? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    try {
      val manager = getSystemService(NotificationManager::class.java)
      if (Build.VERSION.SDK_INT >= 26) {
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "Game in progress", NotificationManager.IMPORTANCE_LOW))
      }
      val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else {
        @Suppress("DEPRECATION")
        Notification.Builder(this)
      }
      builder.setContentTitle(intent?.getStringExtra("title") ?: "QR Laser Tag")
        .setContentText(intent?.getStringExtra("text") ?: "Controller connected")
        .setSmallIcon(android.R.drawable.ic_media_play)
        .setOngoing(true)
      packageManager.getLaunchIntentForPackage(packageName)?.let {
        builder.setContentIntent(PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
      }
      if (Build.VERSION.SDK_INT >= 29) {
        startForeground(NOTIFICATION, builder.build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
      } else startForeground(NOTIFICATION, builder.build())
      if (wakeLock?.isHeld != true) {
        wakeLock = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "qrlt:game")
          .apply { setReferenceCounted(false); acquire(4 * 60 * 60 * 1000L) }
      }
      running = true
    } catch (_: Exception) {
      stopSelf()
    }
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    running = false
    wakeLock?.let { if (it.isHeld) it.release() }
    wakeLock = null
    stopForeground(STOP_FOREGROUND_REMOVE)
    super.onDestroy()
  }
  override fun onTaskRemoved(rootIntent: Intent?) { stopSelf() }
  override fun onBind(intent: Intent?): IBinder? = null
}
