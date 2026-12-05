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

let verifierTokens: Record<string, string> = {};
try {
  const configured = JSON.parse(process.env.VERIFIER_TOKENS ?? "{}");
  if (!configured || typeof configured !== "object" || Array.isArray(configured) || Object.values(configured).some((value) => typeof value !== "string")) throw new Error();
  verifierTokens = configured;
} catch { console.error("VERIFIER_TOKENS must be a JSON object of staff IDs and secret tokens."); process.exit(1); }
const sharedVerifierToken = process.env.VERIFIER_TOKEN || undefined;
if (!Object.keys(verifierTokens).length && !sharedVerifierToken) {
  verifierTokens["local-helper"] = adminTokenFrom(undefined).token;
  console.log(`  Verifier token: ${verifierTokens["local-helper"]} (limited verification access; set VERIFIER_TOKENS to keep it)`);
}

const list = (v?: string) => v?.split(",").map((x) => x.trim()).filter(Boolean);
startServer({
  port,
  adminToken,
  verifierTokens,
  sharedVerifierToken,
  researchExportEnabled: process.env.RESEARCH_EXPORT_ENABLED === "1",
  researchConsentTextVersion: process.env.RESEARCH_CONSENT_TEXT_VERSION || undefined,
  researchConsentText: process.env.RESEARCH_CONSENT_TEXT || undefined,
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
