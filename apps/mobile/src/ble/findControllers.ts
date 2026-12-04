import { ScanMode } from "react-native-ble-plx";
import { netumNt1228blProfile } from "@qrlt/controller";
import { ScannerDiscovery } from "../../modules/qrlt-scanner-discovery";
import { bleManager } from "./BlePlxLink";

export interface ControllerCandidate { id: string; name: string | null; rssi: number | null; advertised: boolean }
let scanTail = Promise.resolve();

/** Discovery never proves identity. Candidates must pass Netum GATT/module validation. */
export async function findControllers(signal: AbortSignal): Promise<ControllerCandidate[]> {
  const previous = scanTail;
  let release!: () => void;
  scanTail = new Promise<void>((resolve) => { release = resolve; });
  await previous;
  let subscription: { remove(): void } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancel = () => {};
  const seen = new Map<string, ControllerCandidate>();
  try {
    if (signal.aborted) throw new Error("Search cancelled");
    await new Promise<void>((resolve, reject) => {
      cancel = () => reject(new Error("Search cancelled"));
      signal.addEventListener("abort", cancel, { once: true });
      timer = setTimeout(resolve, ScannerDiscovery ? 15000 : 10000);
      const record = (d: { id: string; name?: string | null; localName?: string | null; rssi: number | null; serviceUUIDs?: string[] | null }) => {
        if (signal.aborted) return;
        const old = seen.get(d.id);
        seen.set(d.id, {
          id: d.id, name: d.name ?? d.localName ?? old?.name ?? null, rssi: d.rssi,
          advertised: !!old?.advertised || !!d.serviceUUIDs?.some((s) => netumNt1228blProfile.advertisedServices?.includes(s.toLowerCase())),
        });
      };
      if (ScannerDiscovery) {
        subscription = ScannerDiscovery.addListener("onDeviceFound", record);
        void ScannerDiscovery.start().catch(reject);
      } else {
        void bleManager.startDeviceScan(null, { scanMode: ScanMode.LowLatency }, async (err, device) => {
          if (err) reject(err);
          else if (device) record(device);
        }).catch(reject);
      }
    });
    if (signal.aborted) throw new Error("Search cancelled");
    const rank = (d: ControllerCandidate) => d.advertised ? 2 : netumNt1228blProfile.nameHint?.test(d.name ?? "") ? 1 : 0;
    // Hints prioritize probes; they never exclude a renamed/unnamed controller.
    return [...seen.values()]
      .filter((d) => rank(d) > 0 || (d.rssi !== null && d.rssi >= -65))
      .sort((a, b) => rank(b) - rank(a) || (b.rssi ?? -999) - (a.rssi ?? -999))
      .slice(0, 8);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
    subscription?.remove();
    try { await ScannerDiscovery?.stop(); await bleManager.stopDeviceScan(); }
    finally { release(); }
  }
}
