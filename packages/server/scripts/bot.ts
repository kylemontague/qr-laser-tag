/**
 * Practice dummy: joins a game wearing a vest so a single tester can shoot it.
 *
 *   npm run bot -w @qrlt/server -- <SESSION_CODE> [vestId] [ws://host:8080/ws]
 *
 * Print its vest codes with the QR sheet generator (tools/print-vests.html).
 */
import { TestClient } from "./client";

const [code, vest = "99", url = "ws://localhost:8080/ws"] = process.argv.slice(2);
if (!code) {
  console.error("usage: bot <SESSION_CODE> [vestId] [wsUrl]");
  process.exit(1);
}
const c = new TestClient(url);
await c.open();
c.send({ type: "join", sessionCode: code, displayName: `Dummy ${vest}` });
await c.waitFor("welcome");
c.send({
  type: "controller_status",
  connected: true,
  capabilities: { triggerPress: true, triggerRelease: true, scanFailed: true, commands: [], source: "simulator" },
});
c.send({ type: "register_vest", vestId: vest });
c.send({ type: "ready", ready: true });
console.log(`Dummy joined ${code} wearing vest ${vest}. Ctrl+C to leave.`);
setInterval(() => c.send({ type: "heartbeat" }), 5000);
for (;;) {
  const m = await c.waitFor("damage_received", () => true, 1e9).catch(() => null);
  if (m) console.log(`Hit by ${m.fromName} (${m.zone}): health ${m.health}${m.eliminated ? " ELIMINATED" : ""}`);
}
