import { test } from "node:test";
import assert from "node:assert/strict";
import { appJoinLink, buildJoinUrl, formatVestRoster, parseJoinUrl, parseVestRoster } from "@qrlt/protocol";

test("join links carry the server and game code", () => {
  const url = buildJoinUrl("https://lasertag.example.org/", "3d1f57");
  assert.equal(url, "https://lasertag.example.org/join/3D1F57");
  assert.deepEqual(parseJoinUrl(url), { origin: "https://lasertag.example.org", serverUrl: "wss://lasertag.example.org/ws", code: "3D1F57" });
  assert.equal(parseJoinUrl("http://192.168.1.10:8080/join/ABCD12")?.serverUrl, "ws://192.168.1.10:8080/ws");
  assert.equal(parseJoinUrl(appJoinLink(url))?.code, "3D1F57");
  for (const bad of ["QLT:V:01:F", "https://example.org/play/ABC123", "https://x.org/join/a!", "javascript:alert(1)", ""]) {
    assert.equal(parseJoinUrl(bad), null, bad);
  }
});

test("vest rosters round-trip between text and a map", () => {
  const { vestTeams, errors } = parseVestRoster("red: 01-03, 09\nBlue: 04-06\n\noops");
  assert.equal(errors.length, 1);
  assert.deepEqual(vestTeams, { "01": "red", "02": "red", "03": "red", "09": "red", "04": "blue", "05": "blue", "06": "blue" });
  assert.equal(formatVestRoster(vestTeams), "red: 01-03, 09\nblue: 04-06");
});
