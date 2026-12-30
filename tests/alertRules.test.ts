import { test } from "node:test";
import assert from "node:assert/strict";
import {
  baselineOf,
  fires,
  forgetUnused,
  snapshotQuote,
  type AlertQuote,
  type Rule,
} from "../src/alertRules.ts";

const second = 1_800_000_000;
const rule = (fields: Partial<Rule> = {}): Rule => ({
  id: "901",
  key: "a",
  question: "First round",
  outcome: "North",
  threshold: 0.7,
  above: true,
  ...fields,
});
const live = (price: number, atMs: number, seenAt = atMs): AlertQuote => ({
  id: "901",
  price,
  atMs,
  seenAt,
  live: true,
});

test("a live price from earlier in the same second does not fire", () => {
  const atMs = second * 1000 + 900;
  const set = rule({ baselineAtMs: baselineOf(live(0.62, atMs), atMs + 5000) });
  assert.equal(fires(set, live(0.75, second * 1000 + 100)), false);
  assert.equal(fires(set, live(0.75, atMs + 1)), true);
  assert.equal(fires(set, snapshotQuote("901", 0.75, second)), false);
  assert.equal(fires(set, snapshotQuote("901", 0.75, second + 1)), true);
});

test("a rule set against a snapshot skips the rest of its second", () => {
  const snapshot = snapshotQuote("901", 0.6, second);
  // Saved later, or by a device clock that runs behind the snapshot.
  for (const savedAt of [second * 1000 + 5000, second * 1000 - 5000]) {
    const set = rule({ baselineAtMs: baselineOf(snapshot, savedAt) });
    assert.equal(fires(set, live(0.75, second * 1000 + 500)), false);
    assert.equal(fires(set, live(0.75, second * 1000 + 1000)), true);
  }
});

test("a rule saved within its snapshot's second fires on the next live price", () => {
  const createdAt = second * 1000 + 200;
  const snapshot = snapshotQuote("901", 0.6, second);
  const set = rule({
    createdAt,
    baselineAtMs: baselineOf(snapshot, createdAt),
  });
  assert.equal(fires(set, live(0.75, createdAt - 1, createdAt + 5)), false);
  assert.equal(fires(set, snapshotQuote("901", 0.75, second)), false);
  assert.equal(fires(set, live(0.75, createdAt + 1)), true);
});

test("a price this device held before the rule was saved does not fire", () => {
  const createdAt = second * 1000 + 60_000;
  const set = rule({ baselineAtMs: second * 1000, createdAt });
  const atMs = second * 1000 + 30_000;
  assert.equal(fires(set, live(0.75, atMs)), false);
  assert.equal(fires(set, live(0.75, atMs, createdAt + 5)), true);
  assert.equal(fires(set, snapshotQuote("901", 0.75, second + 30)), false);
  assert.equal(fires(set, snapshotQuote("901", 0.75, second + 60)), true);
  // A device clock that runs hours ahead must not silence the alert.
  const skewed = rule({
    baselineAtMs: second * 1000,
    createdAt: second * 1000 + 3 * 3600_000,
  });
  assert.equal(fires(skewed, snapshotQuote("901", 0.75, second + 120)), true);
});

test("rules saved by older versions keep their second-based baseline", () => {
  const legacy = rule({ baselineAt: second });
  assert.equal(fires(legacy, live(0.75, second * 1000 - 1)), false);
  assert.equal(fires(legacy, live(0.75, second * 1000)), true);
  assert.equal(fires(rule(), live(0.75, 1000)), true);
  assert.equal(fires(rule({ hit: 5 }), live(0.75, 1000)), false);
  assert.equal(fires(rule({ id: "902" }), live(0.75, 1000)), false);
  assert.equal(fires(rule({ above: false }), live(0.75, 1000)), false);
});

test("quotes are forgotten with the last rule of their market", () => {
  const checked = new Map([
    ["901", live(0.6, 1)],
    ["902", live(0.6, 1)],
  ]);
  forgetUnused(checked, [rule(), rule({ key: "b" })]);
  assert.deepEqual([...checked.keys()], ["901"]);
  forgetUnused(checked, []);
  assert.equal(checked.size, 0);
});
