import { readFileSync } from "node:fs";
import { startServer } from "./server";
import { adminTokenFrom } from "./security";

const port = Number(process.env.PORT ?? 8080);
let admin: ReturnType<typeof adminTokenFrom>;
try {
  admin = adminTokenFrom(process.env.ADMIN_TOKEN);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
const adminToken = admin.token;
const tls =
  process.env.TLS_CERT && process.env.TLS_KEY
    ? { cert: readFileSync(process.env.TLS_CERT, "utf8"), key: readFileSync(process.env.TLS_KEY, "utf8") }
    : undefined;

const list = (v?: string) => v?.split(",").map((x) => x.trim()).filter(Boolean);
startServer({
  port,
  adminToken,
  tls,
  publicUrl: process.env.PUBLIC_URL,
  dataDir: process.env.DATA_DIR ?? "data",
  tryDemo: process.env.TRY_DEMO !== "0",
  sourceUrl: process.env.SOURCE_URL || null,
  trustProxy: process.env.TRUST_PROXY === "1",
  appLinks: {
    appleTeamId: process.env.APPLE_TEAM_ID || undefined,
    iosBundleId: process.env.IOS_BUNDLE_ID || undefined,
    androidPackage: process.env.ANDROID_PACKAGE || undefined,
    androidCertSha256: list(process.env.ANDROID_CERT_SHA256),
  },
});

const http = tls ? "https" : "http";
const ws = tls ? "wss" : "ws";
console.log(`QR Laser Tag server on :${port}${tls ? " (TLS)" : ""}`);
console.log(`  Referee:     ${http}://<host>:${port}/admin`);
console.log(`  Camera play: ${http}://<host>:${port}/play  (browsers need HTTPS for the camera)`);
console.log(`  App server:  ${ws}://<host>:${port}/ws`);
if (admin.generated) console.log(`  Admin token: ${adminToken}  (set ADMIN_TOKEN to fix it)`);
if (admin.weak) console.warn("  Warning: ADMIN_TOKEN is short. Use a long random value on any server others can reach (openssl rand -hex 24).");
