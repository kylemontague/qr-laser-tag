const assert = require("node:assert/strict");
const { test } = require("node:test");
const { expo } = require("../app.json");
const { addScanPermissionToManifest, addLocationPermissionToManifest } = require("react-native-ble-plx/plugin/build/withBLEAndroidManifest");

test("Android BLE scanning does not require location on Android 12+", () => {
  const [, options] = expo.plugins.find((p) => Array.isArray(p) && p[0] === "react-native-ble-plx");
  const manifest = { manifest: { $: {}, "uses-permission": expo.android.permissions.map((name) => ({ $: { "android:name": name } })) } };
  addScanPermissionToManifest(manifest, options.neverForLocation);
  addLocationPermissionToManifest(manifest, options.neverForLocation);
  const scan = manifest.manifest["uses-permission"].filter((p) => p.$["android:name"] === "android.permission.BLUETOOTH_SCAN");
  assert.equal(scan.length, 1);
  // Predeclaring BLUETOOTH_SCAN in app.json bypasses the plugin's flag.
  assert.equal(scan[0].$["android:usesPermissionFlags"], "neverForLocation");
  const location = manifest.manifest["uses-permission-sdk-23"].filter((p) => p.$["android:name"].includes("LOCATION"));
  assert.ok(location.length > 0);
  assert.ok(location.every((p) => p.$["android:maxSdkVersion"] === "30"));
});
