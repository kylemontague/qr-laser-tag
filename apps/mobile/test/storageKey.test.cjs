const assert = require("node:assert/strict");
const { test } = require("node:test");
const { storageKey } = require("../src/storageKey.ts");

test("existing safe keys keep saved names and resume tokens", () => {
  for (const key of ["qrlt.name", "qrlt.resume", "qrlt.profiles", "qrlt.lastEvent"]) assert.equal(storageKey(key), key);
});

test("server-scoped and Unicode keys satisfy SecureStore without collisions", () => {
  const keys = ["", "qrlt.queue.http://192.168.178.85:8080|EV1234", "qrlt.queue.https://192.168.178.85:8443|EV1234", "qrlt.queue.http://other:8080|EV1234", "qrlt.queue.http://other:8080|EV5678", "qrlt.encoded.", "é", "😀"];
  const encoded = keys.map(storageKey);
  assert.equal(new Set(encoded).size, keys.length);
  for (const key of encoded) assert.match(key, /^[A-Za-z0-9._-]+$/);
  // A safe key that looks like an encoded one must not alias the original.
  for (const key of encoded) assert.notEqual(storageKey(key), key);
});
