import { BleManager, Subscription } from "react-native-ble-plx";
import type { BleLink, GattCharacteristicInfo } from "@qrlt/controller";
import { base64ToBytes, bytesToBase64 } from "./base64";

/** One BleManager per app, as the library recommends. */
export const bleManager = new BleManager();

/**
 * react-native-ble-plx implementation of the platform-free BleLink.
 * All scanner-specific knowledge stays in the ScannerProfile.
 */
export class BlePlxLink implements BleLink {
  private subs: Subscription[] = [];

  constructor(private deviceId: string) {}

  async connect() {
    const d = await bleManager.connectToDevice(this.deviceId, { autoConnect: false, timeout: 10_000 });
    await d.discoverAllServicesAndCharacteristics();
    // Larger MTU avoids fragmenting decoded codes (Android only; iOS negotiates itself).
    await d.requestMTU(185).catch(() => undefined);
  }

  async discover(): Promise<GattCharacteristicInfo[]> {
    return discoverCharacteristics(this.deviceId);
  }

  async disconnect() {
    this.subs.forEach((s) => s.remove());
    this.subs = [];
    await bleManager.cancelDeviceConnection(this.deviceId).catch(() => undefined);
  }

  async subscribe(service: string, characteristic: string, onData: (bytes: Uint8Array) => void) {
    const sub = bleManager.monitorCharacteristicForDevice(this.deviceId, service, characteristic, (err, c) => {
      if (err || !c?.value) return;
      onData(base64ToBytes(c.value));
    });
    this.subs.push(sub);
    return () => sub.remove();
  }

  async write(service: string, characteristic: string, bytes: Uint8Array, withResponse: boolean) {
    const v = bytesToBase64(bytes);
    if (withResponse) await bleManager.writeCharacteristicWithResponseForDevice(this.deviceId, service, characteristic, v);
    else await bleManager.writeCharacteristicWithoutResponseForDevice(this.deviceId, service, characteristic, v);
  }

  onDisconnected(cb: () => void) {
    const sub = bleManager.onDeviceDisconnected(this.deviceId, () => cb());
    this.subs.push(sub);
    return () => sub.remove();
  }
}

export async function discoverCharacteristics(deviceId: string): Promise<GattCharacteristicInfo[]> {
  const out: GattCharacteristicInfo[] = [];
  for (const svc of await bleManager.servicesForDevice(deviceId)) {
    for (const c of await bleManager.characteristicsForDevice(deviceId, svc.uuid)) {
      out.push({
        service: svc.uuid,
        uuid: c.uuid,
        notify: c.isNotifiable,
        indicate: c.isIndicatable,
        write: c.isWritableWithResponse,
        writeWithoutResponse: c.isWritableWithoutResponse,
      });
    }
  }
  return out;
}
