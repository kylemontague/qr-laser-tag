import { test } from "node:test";
import assert from "node:assert/strict";
import { EventStore } from "../src/proceedings/events";
import { LIBRARY } from "../src/proceedings/library";
import { reviewedStatus } from "../src/proceedings/review";

test("new events start with the organisers' reviewed decisions", () => {
  const store = new EventStore(null);
  const ev = store.create("CHI 2027");
  const count = (kind: string) => {
    const lines = store.library(ev).filter((l) => l.kind === kind);
    return `${lines.filter((l) => l.status === "approved").length}/${lines.length}`;
  };
  assert.deepEqual(
    Object.fromEntries(["calling", "last", "schedule", "commentary", "award", "relationship", "discovery"].map((k) => [k, count(k)])),
    { calling: "31/38", last: "26/40", schedule: "7/12", commentary: "17/18", award: "8/10", relationship: "8/8", discovery: "2/2" },
  );
  // Every line in the library was reviewed
  assert.deepEqual(LIBRARY.filter((l) => reviewedStatus(l.id) === "pending").map((l) => l.id), []);
  // Spot checks against the doc
  assert.equal(reviewedStatus("cc-15"), "rejected"); // N = 1. Effect size: enormous.
  assert.equal(reviewedStatus("ci-1"), "approved"); // Tell {targetInstitution}...
  assert.equal(reviewedStatus("aw-4"), "rejected"); // Best Reviewer
  assert.equal(reviewedStatus("ch-3"), "rejected"); // Promise me you'll go to...
});

test("event changes override the defaults, and reset returns to them", () => {
  const store = new EventStore(null);
  const ev = store.create("CHI 2027");
  store.setLine(ev, "cc-15", "approved");
  store.setLine(ev, "cc-1", "rejected");
  const status = (id: string) => store.library(ev).find((l) => l.id === id)!.status;
  assert.equal(status("cc-15"), "approved");
  assert.equal(status("cc-1"), "rejected");
  store.resetLines(ev, "calling");
  assert.equal(status("cc-15"), "rejected");
  assert.equal(status("cc-1"), "approved");
});
