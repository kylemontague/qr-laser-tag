import { requireOptionalNativeModule } from "expo";

export interface DiscoveredScanner {
  id: string;
  name: string | null;
  rssi: number;
}

interface ScannerDiscoveryNative {
  start(): Promise<void>;
  stop(): Promise<void>;
  addListener(event: "onDeviceFound", listener: (device: DiscoveredScanner) => void): { remove(): void };
}

export const ScannerDiscovery = requireOptionalNativeModule<ScannerDiscoveryNative>("QrltScannerDiscovery");
