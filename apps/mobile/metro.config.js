// Default Expo config, plus: in design-preview builds for the web, swap the
// native Bluetooth library for a stub that returns sample devices and data.
const { getDefaultConfig } = require("expo/metro-config");
const path = require("path");

const config = getDefaultConfig(__dirname);
const stub = path.resolve(__dirname, "gallery/ble-plx-web-stub.ts");
const upstream = config.resolver.resolveRequest;

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (platform === "web" && moduleName === "react-native-ble-plx") {
    return { type: "sourceFile", filePath: stub };
  }
  return upstream ? upstream(context, moduleName, platform) : context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
