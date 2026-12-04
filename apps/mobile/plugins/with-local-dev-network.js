/** Local LAN trust belongs only to Android's debug source set. */
const fs = require("fs");
const path = require("path");
const { withAndroidManifest, withDangerousMod } = require("expo/config-plugins");

const XML = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="true">
    <trust-anchors>
      <certificates src="system" />
      <certificates src="user" />
    </trust-anchors>
  </base-config>
</network-security-config>
`;
const DEBUG_MANIFEST = `<manifest xmlns:android="http://schemas.android.com/apk/res/android" xmlns:tools="http://schemas.android.com/tools">
  <application android:networkSecurityConfig="@xml/qrlt_local_network" android:usesCleartextTraffic="true" tools:replace="android:networkSecurityConfig,android:usesCleartextTraffic" />
</manifest>
`;

function writeLocalNetwork(projectRoot, enabled) {
  // Migrate files from the old plugin: these must never remain in main/.
  fs.rmSync(path.join(projectRoot, "app/src/main/res/xml/network_security_config.xml"), { force: true });
  const debug = path.join(projectRoot, "app/src/debug");
  const res = path.join(debug, "res/xml");
  fs.mkdirSync(res, { recursive: true });
  const file = path.join(res, "qrlt_local_network.xml");
  // The overlay is debug-only even when a release is built from this prebuild.
  if (enabled) {
    fs.writeFileSync(file, XML);
    const manifest = path.join(debug, "AndroidManifest.xml");
    const previous = fs.existsSync(manifest) ? fs.readFileSync(manifest, "utf8") : DEBUG_MANIFEST;
    const application = /<application\b[^>]*>/;
    const match = previous.match(application);
    if (!match) throw new Error("Debug manifest has no application element");
    let tag = match[0].replace(/\sandroid:(?:networkSecurityConfig|usesCleartextTraffic)="[^"]*"/g, "");
    tag = tag.replace(/\s*\/?>$/, (end) => ` android:networkSecurityConfig="@xml/qrlt_local_network" android:usesCleartextTraffic="true"${end}`);
    fs.writeFileSync(manifest, previous.replace(application, tag));
  } else {
    fs.rmSync(file, { force: true });
    const manifest = path.join(debug, "AndroidManifest.xml");
    if (fs.existsSync(manifest)) {
      const previous = fs.readFileSync(manifest, "utf8");
      fs.writeFileSync(manifest, previous.replace(/\sandroid:networkSecurityConfig="@xml\/qrlt_local_network"/, ""));
    }
  }
}

module.exports = function withLocalDevNetwork(config) {
  const enabled = process.env.QRLT_LOCAL_DEV === "1";
  config = withDangerousMod(config, ["android", async (c) => {
    writeLocalNetwork(c.modRequest.platformProjectRoot, enabled);
    return c;
  }]);
  return withAndroidManifest(config, (c) => {
    const app = c.modResults.manifest.application?.[0];
    if (app?.$["android:networkSecurityConfig"] === "@xml/network_security_config") {
      delete app.$["android:networkSecurityConfig"];
      delete app.$["android:usesCleartextTraffic"];
    }
    return c;
  });
};
module.exports.writeLocalNetwork = writeLocalNetwork;
