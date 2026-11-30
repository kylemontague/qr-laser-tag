import React, { useEffect, useRef, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { GattCharacteristicInfo, pickSerialChannel } from "@qrlt/controller";
import { bleManager, discoverCharacteristics } from "../ble/BlePlxLink";
import { base64ToBytes } from "../ble/base64";
import { Button, colours, s } from "./ui";

/**
 * Connects to a device, lists every GATT characteristic and shows raw
 * notifications from all of them. Use it to confirm the NT-1228BL's data
 * channel and to check whether it sends anything on trigger or failed reads.
 */
export function InspectorScreen({ deviceId, name, onClose }: { deviceId: string; name: string; onClose: () => void }) {
  const [chars, setChars] = useState<GattCharacteristicInfo[]>([]);
  const [log, setLog] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(Date.now());

  useEffect(() => {
    const subs: { remove(): void }[] = [];
    let cancelled = false;
    const add = (line: string) =>
      setLog((l) => [`+${((Date.now() - started.current) / 1000).toFixed(2)}s ${line}`, ...l].slice(0, 200));

    (async () => {
      try {
        await bleManager.connectToDevice(deviceId, { timeout: 10_000 });
        await bleManager.discoverAllServicesAndCharacteristicsForDevice(deviceId);
        const list = await discoverCharacteristics(deviceId);
        if (cancelled) return;
        setChars(list);
        for (const c of list.filter((x) => x.notify || x.indicate)) {
          subs.push(
            bleManager.monitorCharacteristicForDevice(deviceId, c.service, c.uuid, (err, v) => {
              if (err || !v?.value) return;
              const bytes = base64ToBytes(v.value);
              const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join(" ");
              const text = String.fromCharCode(...bytes).replace(/[\x00-\x1f\x7f]/g, "·");
              add(`${short(c.uuid)}  "${text}"  [${hex}]`);
            }),
          );
        }
        add("Listening. Press the trigger at nothing, then scan a code.");
      } catch (e) {
        setError(String(e));
      }
    })();
    return () => {
      cancelled = true;
      subs.forEach((x) => x.remove());
      void bleManager.cancelDeviceConnection(deviceId).catch(() => undefined);
    };
  }, [deviceId]);

  const picked = chars.length ? pickSerialChannel(chars) : null;

  return (
    <ScrollView style={{ backgroundColor: colours.bg }} contentContainerStyle={s.screen}>
      <Text style={s.h1}>Inspect {name}</Text>
      {error ? <Text style={s.error}>{error}</Text> : null}
      <View style={s.card}>
        <Text style={s.h2}>Characteristics</Text>
        {chars.map((c) => (
          <Text key={c.service + c.uuid} style={[s.muted, { fontFamily: "Courier" }]}>
            {short(c.service)} / {short(c.uuid)} {flags(c)}
            {picked?.notify === c.uuid ? "  ← data channel" : ""}
          </Text>
        ))}
        {picked ? (
          <Text style={s.body}>
            Auto-selected service {picked.service}, notify {picked.notify}. Pin these in the Netum profile once confirmed.
          </Text>
        ) : chars.length ? (
          <Text style={s.error}>No serial channel found. Check the scanner is in BLE mode, not HID or SPP.</Text>
        ) : null}
      </View>
      <View style={s.card}>
        <Text style={s.h2}>Notifications</Text>
        {log.map((l, i) => (
          <Text key={i} style={[s.muted, { fontFamily: "Courier" }]}>{l}</Text>
        ))}
      </View>
      <Button title="Done" kind="plain" onPress={onClose} />
    </ScrollView>
  );
}

function short(uuid: string) {
  const m = /^0000([0-9a-f]{4})-0000-1000-8000-00805f9b34fb$/i.exec(uuid);
  return m ? m[1]!.toUpperCase() : uuid.toUpperCase();
}

function flags(c: GattCharacteristicInfo) {
  return [c.notify && "N", c.indicate && "I", c.write && "W", c.writeWithoutResponse && "w"].filter(Boolean).join("");
}
