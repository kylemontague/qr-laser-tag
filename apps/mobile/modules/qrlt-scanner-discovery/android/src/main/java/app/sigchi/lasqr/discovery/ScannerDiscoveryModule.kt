package app.sigchi.lasqr.discovery

import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.functions.Queues

/** The same discovery path used by Android Settings; no device-name filter. */
class ScannerDiscoveryModule : Module() {
  private var receiver: BroadcastReceiver? = null
  private var receiverContext: Context? = null
  private var adapter: BluetoothAdapter? = null
  private var discovering = false

  override fun definition() = ModuleDefinition {
    Name("QrltScannerDiscovery")
    Events("onDeviceFound")

    AsyncFunction("start") {
      stopDiscovery()
      val context = appContext.reactContext ?: throw IllegalStateException("App is not ready")
      val bluetooth = context.getSystemService(BluetoothManager::class.java).adapter
        ?: throw IllegalStateException("Bluetooth is not available")
      if (!bluetooth.isEnabled) throw IllegalStateException("Turn Bluetooth on before searching")
      // Do not interrupt discovery started by Settings or another app.
      if (bluetooth.isDiscovering) throw IllegalStateException("Another Bluetooth search is running. Close it and try again.")
      val listener = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
          if (intent.action != BluetoothDevice.ACTION_FOUND) return
          val device = if (Build.VERSION.SDK_INT >= 33) {
            intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice::class.java)
          } else {
            @Suppress("DEPRECATION")
            intent.getParcelableExtra<BluetoothDevice>(BluetoothDevice.EXTRA_DEVICE)
          } ?: return
          if (device.type != BluetoothDevice.DEVICE_TYPE_LE && device.type != BluetoothDevice.DEVICE_TYPE_DUAL) return
          sendEvent("onDeviceFound", mapOf(
            "id" to device.address,
            "name" to (intent.getStringExtra(BluetoothDevice.EXTRA_NAME) ?: device.name),
            "rssi" to intent.getShortExtra(BluetoothDevice.EXTRA_RSSI, Short.MIN_VALUE).toInt()
          ))
        }
      }
      if (Build.VERSION.SDK_INT >= 33) {
        context.registerReceiver(listener, IntentFilter(BluetoothDevice.ACTION_FOUND), Context.RECEIVER_EXPORTED)
      } else {
        @Suppress("DEPRECATION")
        context.registerReceiver(listener, IntentFilter(BluetoothDevice.ACTION_FOUND))
      }
      receiver = listener
      receiverContext = context
      adapter = bluetooth
      try {
        discovering = bluetooth.startDiscovery()
        if (!discovering) throw IllegalStateException("Android couldn't start discovery. Wait a moment and try again.")
      } catch (error: Exception) {
        stopDiscovery()
        throw error
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("stop") { stopDiscovery() }.runOnQueue(Queues.MAIN)
    OnDestroy { stopDiscovery() }
  }

  private fun stopDiscovery() {
    try {
      if (discovering) adapter?.cancelDiscovery()
    } finally {
      discovering = false
      receiver?.let { listener -> runCatching { receiverContext?.unregisterReceiver(listener) } }
      receiver = null
      receiverContext = null
      adapter = null
    }
  }
}
