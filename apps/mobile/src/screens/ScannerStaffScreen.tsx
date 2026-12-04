import React, { useEffect, useRef, useState } from "react";
import { Linking, Pressable, ScrollView, Text, View } from "react-native";
import { ScanMode } from "react-native-ble-plx";
import { netumNt1228blProfile, ScannerProfile } from "@qrlt/controller";
import { bleManager } from "../ble/BlePlxLink";
import { ensureBlePermissions } from "../ble/permissions";
import { ScannerDiscovery } from "../../modules/qrlt-scanner-discovery";
import { runtime } from "../runtime";
import { InspectorScreen } from "./InspectorScreen";
import { TriggerSetupScreen } from "./TriggerSetupScreen";
import { SetupBarcode } from "./SetupBarcode";
import { Button, colours, s } from "./ui";

/** Add a profile per supported scanner model in packages/controller/src/profiles.ts. */
const PROFILES: ScannerProfile[] = [netumNt1228blProfile];

interface Found {
  id: string;
  name: string;
  rssi: number | null;
  named: boolean;
  matchesService: boolean;
}

export function ScannerStaffScreen({ onDone }: { onDone?: () => void }) {
  const [setup, setSetup] = useState(false);
  const [codes, setCodes] = useState(false);
  const [profile, setProfile] = useState<ScannerProfile>(PROFILES[0]!);
  const [scanning, setScanning] = useState(false);
  const [found, setFound] = useState<Found[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("Put your scanner in Bluetooth BLE mode, then search. HID and SPP modes won't appear.");
  const [blocked, setBlocked] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [showUnnamed, setShowUnnamed] = useState(false);
  const [inspect, setInspect] = useState<Found | null>(null);
  const seen = useRef(new Map<string, Found>());
  const scanId = useRef(0);
  const scanTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const discoverySubscription = useRef<{ remove(): void } | null>(null);

  function stopScan() {
    scanId.current++;
    if (scanTimer.current) clearTimeout(scanTimer.current);
    scanTimer.current = null;
    discoverySubscription.current?.remove();
    discoverySubscription.current = null;
    return Promise.all([
      Promise.resolve(bleManager.stopDeviceScan()).catch(() => undefined),
      ScannerDiscovery?.stop().catch(() => undefined),
    ]);
  }

  useEffect(() => () => { void stopScan(); }, []);

  async function scan(androidDiscovery = false) {
    const stopping = stopScan();
    const id = scanId.current;
    await stopping;
    if (id !== scanId.current) return;
    setError(null);
    setBlocked(false);
    seen.current.clear();
    setFound([]);
    setScanning(true);
    setStatus("Checking Bluetooth permissions…");
    try {
      const permission = await ensureBlePermissions();
      if (id !== scanId.current) return;
      if (permission !== "granted") {
        setBlocked(permission === "blocked");
        throw new Error(permission === "blocked"
          ? "Bluetooth permission is blocked. Open app settings and allow Nearby devices (Location on Android 11 or earlier)."
          : "Allow Nearby devices to find and connect your scanner (Location on Android 11 or earlier).");
      }
      const state = await bleManager.state();
      if (id !== scanId.current) return;
      if (state !== "PoweredOn") {
        if (state === "Unauthorized") setBlocked(true);
        throw new Error(state === "PoweredOff" ? "Bluetooth is off. Turn it on, then search again."
          : state === "Unauthorized" ? "Bluetooth access is denied. Allow it in app settings."
          : state === "Unsupported" ? "This device doesn't support Bluetooth LE."
          : "Bluetooth is starting. Try searching again in a moment.");
      }
      setStatus(androidDiscovery
        ? "Searching with Android device discovery for 12 seconds… Keep your scanner awake."
        : "Searching nearby for 10 seconds… Keep the scanner awake and close to your phone.");
      const record = (d: { id: string; name?: string | null; localName?: string | null; serviceUUIDs?: string[] | null; rssi: number | null }) => {
        if (id !== scanId.current) return;
        const name = d.name ?? d.localName;
        const matchesService = !!d.serviceUUIDs?.some((uuid) => profile.advertisedServices?.some((service) => service.toLowerCase() === uuid.toLowerCase()));
        if (__DEV__ && !seen.current.has(d.id)) console.info("[BLE discovery]", JSON.stringify({ id: d.id, name, services: d.serviceUUIDs, rssi: d.rssi }));
        const previous = seen.current.get(d.id);
        seen.current.set(d.id, { id: d.id, name: name ?? previous?.name ?? `Unnamed device · ${d.id.slice(-5)}`, rssi: d.rssi, named: !!name || !!previous?.named, matchesService: matchesService || !!previous?.matchesService });
        const hint = (f: Found) => (profile.nameHint?.test(f.name) ? 1 : 0);
        setFound([...seen.current.values()].sort((a, b) => hint(b) - hint(a) || (b.rssi ?? -999) - (a.rssi ?? -999)));
      };
      if (androidDiscovery && ScannerDiscovery) {
        discoverySubscription.current = ScannerDiscovery.addListener("onDeviceFound", record);
        await ScannerDiscovery.start();
      } else {
        // Accept every advertisement. Names and services only label and sort
        // results; the chosen profile's data channel is checked on connection.
        await bleManager.startDeviceScan(null, { scanMode: ScanMode.LowLatency, legacyScan: true }, async (err, d) => {
          if (id !== scanId.current) return;
          if (err) {
            setError(err.message);
            void stopScan();
            setScanning(false);
            setStatus("Search stopped. Check Bluetooth and try again.");
            return;
          }
          if (!d) return;
          record(d);
        });
      }
      if (id !== scanId.current) return;
      scanTimer.current = setTimeout(() => {
        if (id !== scanId.current) return;
        void stopScan();
        setScanning(false);
        setStatus(seen.current.size
          ? "Search finished. Tap your scanner below, or search again."
          : "No scanners found. Check BLE mode, wake the scanner, and disconnect it from other phones before searching again.");
      }, androidDiscovery ? 12_000 : 10_000);
    } catch (e) {
      if (id !== scanId.current) return;
      void stopScan();
      setError(e instanceof Error ? e.message : String(e));
      setStatus("Search couldn't start.");
      setScanning(false);
    }
  }

  function selectProfile(next: ScannerProfile) {
    void stopScan();
    setScanning(false);
    setProfile(next);
    setFound([]);
    setError(null);
    setBlocked(false);
    setStatus("Put your scanner in Bluetooth BLE mode, then search. HID and SPP modes won't appear.");
  }

  async function pick(id: string) {
    await stopScan();
    setScanning(false);
    setConnecting(true);
    setError(null);
    try {
      const ok = await runtime.useBleScanner(id, profile);
      if (!ok) setError(runtime.getState().lastError);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setConnecting(false);
    }
  }

  if (setup) return <TriggerSetupScreen onClose={() => setSetup(false)} />;
  if (inspect) return <InspectorScreen deviceId={inspect.id} name={inspect.name} onClose={() => setInspect(null)} />;
  const unnamedCount = found.filter((d) => !d.named && !d.matchesService).length;
  const visibleDevices = found.filter((d) => showUnnamed || d.named || d.matchesService);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colours.bg }} contentContainerStyle={[s.screen, { flex: undefined, flexGrow: 1 }]}>
      <Text style={s.h1}>Event team: controllers</Text>
      <Text style={s.muted}>Configure Bluetooth transmission, BLE mode and trigger reporting before handing controllers to players.</Text>
      <Button title={codes ? "Hide setup barcodes" : "Prepare a controller"} kind="plain" onPress={() => setCodes(!codes)} />
      {codes ? <>
        <Text style={s.label}>1. Bluetooth transmission</Text>
        <SetupBarcode source={require("../../assets/setup/bluetooth-transmission.png")} label="Select Bluetooth transmission" />
        <Text style={s.label}>2. BLE mode</Text>
        <SetupBarcode source={require("../../assets/setup/ble-mode.png")} label="Select BLE mode" />
        <Text style={s.muted}>Then connect below and enable trigger reporting. These manual setup codes come from the Netum manual via Arcade Controller Kit.</Text>
      </> : null}
      {runtime.scanner?.isConnected() ? <Button title="Configure and check trigger reporting" onPress={() => setSetup(true)} /> : null}
      <Text style={s.label}>Your scanner</Text>
      <View style={{ gap: 8 }}>
        {PROFILES.map((p) => (
          <Pressable key={p.name} disabled={connecting} accessibilityRole="radio" accessibilityState={{ checked: p === profile }} onPress={() => selectProfile(p)} style={[s.card, { borderWidth: 2, borderColor: p === profile ? colours.accent : "transparent" }]}>
            <Text style={s.body}>{p.name}</Text>
            <Text style={s.muted}>
              {p.capabilities.triggerPress
                ? "Counts every trigger pull"
                : p.manualModeCommands?.length
                  ? "Counts hits; can count misses after a one-minute setup"
                  : "Counts hits only"}
            </Text>
          </Pressable>
        ))}
      </View>
      <Button title={scanning ? "Searching…" : "Search for scanners"} onPress={() => void scan()} disabled={scanning || connecting} />
      {ScannerDiscovery ? <Button title="Try Android device discovery" kind="plain" onPress={() => void scan(true)} disabled={scanning || connecting} /> : null}
      <Text style={s.muted} accessibilityLiveRegion="polite">{connecting ? "Connecting to scanner…" : status}</Text>
      {error ? <Text style={s.error} accessibilityRole="alert">{error}</Text> : null}
      {blocked ? <Button title="Open app settings" kind="plain" onPress={() => void Linking.openSettings().catch(() => setError("Open your phone's Settings → Apps → QR Laser Tag → Permissions."))} /> : null}
      {found.length ? <Text style={s.label}>Nearby devices · {found.length}</Text> : null}
      {unnamedCount ? <Button title={showUnnamed ? "Hide unnamed devices" : `Show unnamed devices (${unnamedCount})`} kind="plain" onPress={() => setShowUnnamed(!showUnnamed)} /> : null}
      <View style={{ gap: 8 }}>
        {visibleDevices.map((item) => (
          <Pressable
            key={item.id}
            disabled={connecting}
            accessibilityRole="button"
            onPress={() => pick(item.id)}
            onLongPress={() => {
              void stopScan();
              setScanning(false);
              setInspect(item);
            }}
            style={s.card}
          >
            <Text style={s.body}>{item.name}</Text>
            <Text style={s.muted}>Signal {item.rssi ?? "?"} dBm. Tap to connect, hold to inspect.</Text>
          </Pressable>
        ))}
      </View>
      <Button title="Done: release controller" kind="plain" onPress={async () => { await stopScan(); await runtime.releaseController(false); onDone?.(); }} />
    </ScrollView>
  );
}
