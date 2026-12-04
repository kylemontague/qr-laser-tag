const assert = require("node:assert/strict");
const { test } = require("node:test");
const { phoneSoundFor } = require("../src/phoneFeedback.ts");
const { cueFor } = require("@qrlt/gateway");

test("a trigger pull plus successful decode/hit produces one shooter sound", () => {
  for (const outcome of ["hit", "eliminated"]) {
    const result = cueFor({ v: 1, id: "result", type: "shot_result", shotId: "shot", outcome });
    assert.deepEqual([phoneSoundFor("fire"), phoneSoundFor("scan"), phoneSoundFor(result)].filter(Boolean), ["fire"]);
  }
});

test("confirmed damage produces a sound on the target phone", () => {
  const damage = { v: 1, id: "damage", type: "damage_received", fromPlayerId: "other", fromName: "Other", zone: "front", damage: 25, health: 75, eliminated: false };
  assert.equal(phoneSoundFor(cueFor(damage)), "damage");
  assert.equal(phoneSoundFor(cueFor({ ...damage, eliminated: true, health: 0 })), "eliminated");
});

test("a miss has its initial trigger sound and no second completion sound", () => {
  assert.deepEqual([phoneSoundFor("fire"), phoneSoundFor("miss")].filter(Boolean), ["fire"]);
});
