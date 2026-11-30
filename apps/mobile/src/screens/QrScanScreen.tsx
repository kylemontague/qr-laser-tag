import React, { useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import { Button, colours, fonts, s } from "./ui";

/**
 * Full-screen QR scanner using the phone camera. `onCode` returns true to
 * accept the code (the screen closes) or a message explaining why not.
 */
export function QrScanScreen({
  title,
  hint,
  onCode,
  onCancel,
}: {
  title: string;
  hint: string;
  onCode: (text: string) => true | string;
  onCancel: () => void;
}) {
  const [permission, requestPermission] = useCameraPermissions();
  const [message, setMessage] = useState<string | null>(null);
  const last = useRef({ text: "", at: 0 });

  if (!permission) return <View style={s.screen} />;
  if (!permission.granted) {
    return (
      <View style={[s.screen, { justifyContent: "center" }]}>
        <Text style={s.h1}>{title}</Text>
        <Text style={s.body}>The camera is needed to scan the code. Nothing is recorded or sent.</Text>
        <Button title={permission.canAskAgain ? "Allow the camera" : "Open settings to allow the camera"} onPress={requestPermission} />
        <Button title="Cancel" kind="plain" onPress={onCancel} />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: "#000" }}>
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
        onBarcodeScanned={({ data }) => {
          // The camera reports the same code many times a second; handle each once.
          const now = Date.now();
          if (data === last.current.text && now - last.current.at < 2500) return;
          last.current = { text: data, at: now };
          const result = onCode(data);
          if (result !== true) setMessage(result);
        }}
      />
      <View style={styles.shade} pointerEvents="none">
        <View style={styles.frame} />
      </View>
      <View style={styles.top}>
        <Text style={[s.h1, { color: "#fff" }]}>{title}</Text>
        <Text style={[s.body, { color: "#fff" }]}>{hint}</Text>
        {message ? (
          <View style={styles.message}>
            <Text style={[s.body, { color: colours.accentInk, fontFamily: fonts.bodySemi }]}>{message}</Text>
          </View>
        ) : null}
      </View>
      <View style={styles.bottom}>
        <Button title="Cancel" kind="plain" onPress={onCancel} style={{ borderColor: "#fff" }} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  shade: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center" },
  frame: { width: "70%", aspectRatio: 1, borderWidth: 4, borderColor: colours.accent, borderRadius: 18 },
  top: { position: "absolute", top: 0, left: 0, right: 0, padding: 20, paddingTop: 56, gap: 8, backgroundColor: "rgba(0,0,0,0.55)" },
  message: { backgroundColor: colours.accent, borderRadius: 6, padding: 10, marginTop: 4 },
  bottom: { position: "absolute", left: 20, right: 20, bottom: 40 },
});
