/**
 * Local testing on your own Wi-Fi (see LOCAL.md). When the app is built with
 * QRLT_LOCAL_DEV=1, Android trusts certificate authorities the user has
 * installed (such as the local Caddy's root certificate) and allows plain
 * ws:// to the local server. Without that variable this plugin does nothing,
 * so release builds are unaffected.
 *
 *   QRLT_LOCAL_DEV=1 npx expo run:android
 *
 * iOS needs no change: it trusts a root certificate once it is installed and
 * turned on in Settings, and allows plain connections to local addresses.
 */
const fs = require("fs");
const path = require("path");
const { withAndroidManifest, withDangerousMod } = require("expo/config-plugins");

const XML = `<?xml version="1.0" encoding="utf-8"?>
<!-- Generated for local testing (QRLT_LOCAL_DEV=1). Not used in release builds. -->
<network-security-config>
  <base-config cleartextTrafficPermitted="true">
    <trust-anchors>
      <certificates src="system" />
      <certificates src="user" />
    </trust-anchors>
  </base-config>
</network-security-config>
`;

module.exports = function withLocalDevNetwork(config) {
  if (process.env.QRLT_LOCAL_DEV !== "1") return config;
  config = withDangerousMod(config, [
    "android",
    async (c) => {
      const dir = path.join(c.modRequest.platformProjectRoot, "app", "src", "main", "res", "xml");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "network_security_config.xml"), XML);
      return c;
    },
  ]);
  return withAndroidManifest(config, (c) => {
    const app = c.modResults.manifest.application?.[0];
    if (app) {
      app.$["android:networkSecurityConfig"] = "@xml/network_security_config";
      app.$["android:usesCleartextTraffic"] = "true";
    }
    return c;
  });
};
