import { PermissionsAndroid, Platform } from "react-native";

/** Older Android uses location for BLE discovery; Android 12+ uses Nearby devices. */
export async function ensureBlePermissions(): Promise<"granted" | "denied" | "blocked"> {
  if (Platform.OS !== "android") return "granted";
  const permissions = Number(Platform.Version) >= 31
    ? [PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN, PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT]
    : [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION];
  const res = await PermissionsAndroid.requestMultiple(permissions);
  if (permissions.every((p) => res[p] === PermissionsAndroid.RESULTS.GRANTED)) return "granted";
  return permissions.some((p) => res[p] === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) ? "blocked" : "denied";
}
