/**
 * Stand-in for react-native-ble-plx in the web design preview only.
 * Returns sample devices, characteristics and notifications so screens
 * that use Bluetooth can be rendered and reviewed in a browser.
 */
type Listener<T> = (error: null, value: T) => void;
export interface Subscription {
  remove(): void;
}
export const ScanMode = { LowLatency: 2 };
const sub = (stop: () => void = () => {}): Subscription => ({ remove: stop });
const SIG = (x: string) => `0000${x}-0000-1000-8000-00805f9b34fb`;

const DEVICES = [
  { id: "AA:01", name: "NT-1228BL", localName: null, rssi: -48 },
  { id: "AA:02", name: "NT-1228BL", localName: null, rssi: -71 },
  { id: "AA:03", name: "Mi Smart Band", localName: null, rssi: -80 },
];

const CHARS: Record<string, Array<{ uuid: string; isNotifiable: boolean; isIndicatable: boolean; isWritableWithResponse: boolean; isWritableWithoutResponse: boolean }>> = {
  [SIG("180a")]: [{ uuid: SIG("2a29"), isNotifiable: false, isIndicatable: false, isWritableWithResponse: false, isWritableWithoutResponse: false }],
  [SIG("fff0")]: [
    { uuid: SIG("fff1"), isNotifiable: true, isIndicatable: false, isWritableWithResponse: false, isWritableWithoutResponse: false },
    { uuid: SIG("fff2"), isNotifiable: false, isIndicatable: false, isWritableWithResponse: true, isWritableWithoutResponse: true },
  ],
};

const b64 = (bytes: number[]) => btoa(String.fromCharCode(...bytes));
const SAMPLE = [
  [5, 246, 0, 0, 2, 255, 3],
  [...new TextEncoder().encode("QLT:V:07:F"), 13],
  [5, 246, 0, 0, 2, 255, 3],
];

export class BleManager {
  async state() { return "PoweredOn"; }
  startDeviceScan(_uuids: unknown, _opts: unknown, cb: Listener<(typeof DEVICES)[number]>) {
    DEVICES.forEach((d, i) => setTimeout(() => cb(null, d), 150 * (i + 1)));
    return Promise.resolve();
  }
  stopDeviceScan() {}
  async connectToDevice(id: string) {
    return { id, discoverAllServicesAndCharacteristics: async () => ({}), requestMTU: async () => ({}) };
  }
  async discoverAllServicesAndCharacteristicsForDevice() {
    return {};
  }
  async servicesForDevice() {
    return Object.keys(CHARS).map((uuid) => ({ uuid }));
  }
  async characteristicsForDevice(_id: string, service: string) {
    return CHARS[service] ?? [];
  }
  monitorCharacteristicForDevice(_id: string, _s: string, _c: string, cb: Listener<{ value: string }>) {
    const timers = SAMPLE.map((bytes, i) => setTimeout(() => cb(null, { value: b64(bytes) }), 300 + i * 400));
    return sub(() => timers.forEach(clearTimeout));
  }
  async writeCharacteristicWithResponseForDevice() {}
  async writeCharacteristicWithoutResponseForDevice() {}
  async cancelDeviceConnection() {}
  onDeviceDisconnected() {
    return sub();
  }
}
