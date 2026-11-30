import React, { useEffect, useRef, useState } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import { SCANNER_PROFILES, ScannerProfile } from "@qrlt/controller";
import { bleManager } from "../ble/BlePlxLink";
import { ensureBlePermissions } from "../ble/permissions";
import { runtime } from "../runtime";
import { InspectorScreen } from "./InspectorScreen";
import { Button, colours, s } from "./ui";

/** Add a profile per supported scanner model in packages/controller/src/profiles.ts. */
const PROFILES: ScannerProfile[] = SCANNER_PROFILES;

interface Found {
  id: string;
  name: string;
  rssi: number | null;
}

export function ControllerScreen({ onDone }: { onDone?: () => void }) {
  const [profile, setProfile] = useState<ScannerProfile>(PROFILES[0]!);
  const [scanning, setScanning] = useState(false);
  const [found, setFound] = useState<Found[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [inspect, setInspect] = useState<Found | null>(null);
  const seen = useRef(new Map<string, Found>());

  useEffect(() => () => void bleManager.stopDeviceScan(), []);

  async function scan() {
    setError(null);
    if (!(await ensureBlePermissions())) return setError("Bluetooth permission is needed to find your scanner.");
    seen.current.clear();
    setFound([]);
    setScanning(true);
    // Filter by advertised service when the profile knows it; otherwise list named devices.
    await bleManager.startDeviceScan(profile.advertisedServices ?? null, null, async (err, d) => {
      if (err) {
        setError(err.message);
        setScanning(false);
        return;
      }
      const name = d?.name ?? d?.localName;
      if (!d || (!profile.advertisedServices && !name)) return;
      seen.current.set(d.id, { id: d.id, name: name ?? "Unnamed scanner", rssi: d.rssi });
      const hint = (f: Found) => (profile.nameHint?.test(f.name) ? 1 : 0);
      setFound([...seen.current.values()].sort((a, b) => hint(b) - hint(a) || (b.rssi ?? -999) - (a.rssi ?? -999)));
    });
    setTimeout(() => {
      bleManager.stopDeviceScan();
      setScanning(false);
    }, 10_000);
  }

  async function pick(id: string) {
    bleManager.stopDeviceScan();
    setScanning(false);
    setError(null);
    const ok = await runtime.useBleScanner(id, profile);
    if (ok) onDone?.();
    else setError(runtime.getState().lastError);
  }

  if (inspect) return <InspectorScreen deviceId={inspect.id} name={inspect.name} onClose={() => setInspect(null)} />;

  return (
    <View style={s.screen}>
      <Text style={s.h1}>Connect controller</Text>
      <Text style={s.label}>Your scanner</Text>
      <View style={{ gap: 8 }}>
        {PROFILES.map((p) => (
          <Pressable key={p.name} onPress={() => setProfile(p)} style={[s.card, { borderWidth: 2, borderColor: p === profile ? colours.accent : "transparent" }]}>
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
      <Button title={scanning ? "Searching…" : "Search for scanners"} onPress={scan} disabled={scanning} />
      {error ? <Text style={s.error}>{error}</Text> : null}
      <FlatList
        data={found}
        keyExtractor={(d) => d.id}
        style={{ flexGrow: 0 }}
        contentContainerStyle={{ gap: 8 }}
        renderItem={({ item }) => (
          <Pressable
            onPress={() => pick(item.id)}
            onLongPress={() => {
              bleManager.stopDeviceScan();
              setScanning(false);
              setInspect(item);
            }}
            style={s.card}
          >
            <Text style={s.body}>{item.name}</Text>
            <Text style={s.muted}>Signal {item.rssi ?? "?"} dBm. Tap to connect, hold to inspect.</Text>
          </Pressable>
        )}
      />
      <Button
        title="Use on-screen simulator"
        kind="plain"
        onPress={async () => {
          await runtime.useSimulator();
          onDone?.();
        }}
      />
    </View>
  );
}
