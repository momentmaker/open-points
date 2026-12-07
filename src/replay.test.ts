import { test } from "node:test";
import assert from "node:assert/strict";
import type { Change } from "./pointer.js";
import { asOf, findOverlaps, isVerified, replay, replaySteps, type Source, type Timeline, type TimelineEvent } from "./replay.js";

function ev(key: string, effective: TimelineEvent["effective"], audience: TimelineEvent["audience"], changes: Change[]): TimelineEvent {
  return { key, announced: null, effective, audience, changes, sources: [], note: null };
}

function feeTimeline(events: TimelineEvent[]): Timeline {
  return {
    $schema: "test",
    id: "us/cards/test-bank/test-card",
    initial: { effective: "2016-08-21", state: { fee: 450 }, sources: [] },
    events,
  };
}

const reserveHistory = feeTimeline([
  ev("fee-2025-new", "2025-06-23", "new", [{ op: "set", path: "/fee", from: 550, to: 795 }]),
  ev("fee-2020", "2020-01-12", "all", [{ op: "set", path: "/fee", from: 450, to: 550 }]),
  ev("fee-2025-existing", "2025-10-26", "existing", [{ op: "set", path: "/fee", from: 550, to: 795 }]),
]);

test("replay applies events in date order, not file order", () => {
  const { state, errors } = replay(reserveHistory, "new");
  assert.deepEqual(errors, []);
  assert.equal(state.fee, 795);
});

test("new applicants and existing cardholders can see different fees on the same day", () => {
  assert.equal(asOf(reserveHistory, "2025-07-01", "new").state?.fee, 795);
  assert.equal(asOf(reserveHistory, "2025-07-01", "existing").state?.fee, 550);
});

test("asOf before a change returns the earlier value", () => {
  assert.equal(asOf(reserveHistory, "2019-12-31", "new").state?.fee, 450);
});

test("asOf on the effective day includes the change", () => {
  assert.equal(asOf(reserveHistory, "2020-01-12", "new").state?.fee, 550);
});

test("asOf before the initial state is unknown", () => {
  assert.equal(asOf(reserveHistory, "2016-01-01", "new").state, null);
});

test("a date inside an event's window keeps the old value and marks the field uncertain", () => {
  const timeline = feeTimeline([ev("fee-2020", "2020-01", "all", [{ op: "set", path: "/fee", from: 450, to: 550 }])]);
  const during = asOf(timeline, "2020-01-15", "new");
  assert.equal(during.state?.fee, 450);
  assert.deepEqual(during.uncertain, ["/fee"]);
  const after = asOf(timeline, "2020-01-31", "new");
  assert.equal(after.state?.fee, 550);
  assert.deepEqual(after.uncertain, []);
});

test("asOf can assume that pending changes have already happened", () => {
  const timeline = feeTimeline([ev("fee-2020", "2020-01", "all", [{ op: "set", path: "/fee", from: 450, to: 550 }])]);
  const during = asOf(timeline, "2020-01-15", "new", { pending: "apply" });
  assert.equal(during.state?.fee, 550);
  assert.deepEqual(during.uncertain, ["/fee"]);
  assert.equal(asOf(timeline, "2019-12-31", "new", { pending: "apply" }).state?.fee, 450);
});

test("asOf can assume that a pending initial state has already started", () => {
  const timeline = { ...feeTimeline([]), initial: { effective: "2016-08", state: { fee: 450 }, sources: [] } };
  assert.equal(asOf(timeline, "2016-08-15", "new").state, null);
  assert.equal(asOf(timeline, "2016-08-15", "new", { pending: "apply" }).state?.fee, 450);
  assert.equal(asOf(timeline, "2016-07-31", "new", { pending: "apply" }).state, null);
});

test("a missing earlier event is reported and the later event is skipped", () => {
  const timeline = feeTimeline([ev("fee-2025-new", "2025-06-23", "new", [{ op: "set", path: "/fee", from: 550, to: 795 }])]);
  const { state, errors } = replay(timeline, "new");
  assert.equal(state.fee, 450);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].eventKey, "fee-2025-new");
  assert.match(errors[0].message, /an earlier event may be missing/);
});

test("events on the same date apply in file order", () => {
  const timeline = feeTimeline([
    ev("first", "2021-05-01", "all", [{ op: "set", path: "/fee", from: 450, to: 500 }]),
    ev("second", "2021-05-01", "all", [{ op: "set", path: "/fee", from: 500, to: 600 }]),
  ]);
  const { state, errors } = replay(timeline, "new");
  assert.deepEqual(errors, []);
  assert.equal(state.fee, 600);
});

test("an event with one failing change applies none of its changes", () => {
  const timeline = feeTimeline([
    ev("mixed", "2021-05-01", "all", [
      { op: "set", path: "/fee", from: 450, to: 550 },
      { op: "set", path: "/missing", from: 1, to: 2 },
    ]),
  ]);
  const { state, errors } = replay(timeline, "new");
  assert.equal(state.fee, 450);
  assert.equal(errors.length, 1);
});

test("an event dated before the initial state is reported", () => {
  const timeline = feeTimeline([ev("too-early", "2015-01-01", "all", [{ op: "set", path: "/fee", from: 450, to: 500 }])]);
  assert.match(replay(timeline, "new").errors[0].message, /before the initial state/);
});

test("an impossible event date is reported instead of crashing", () => {
  const timeline = feeTimeline([ev("bad-date", "2023-02-30", "all", [{ op: "set", path: "/fee", from: 450, to: 500 }])]);
  assert.match(replay(timeline, "new").errors[0].message, /Invalid date "2023-02-30"/);
});

test("asOf rejects a malformed query date", () => {
  assert.throws(() => asOf(reserveHistory, "2020-1-1", "new"), /must be a real YYYY-MM-DD date/);
});

test("replaySteps records the state after each applied event", () => {
  const { steps } = replaySteps(reserveHistory, "existing");
  assert.deepEqual(
    steps.map((s) => [s.key, s.state.fee]),
    [
      ["initial", 450],
      ["fee-2020", 550],
      ["fee-2025-existing", 795],
    ],
  );
});

test("findOverlaps flags a coarse window that ends after a later exact event on the same field", () => {
  const timeline = feeTimeline([
    ev("year", "2021", "all", [{ op: "set", path: "/fee", from: 450, to: 500 }]),
    ev("march", "2021-03-01", "all", [{ op: "set", path: "/fee", from: 500, to: 600 }]),
  ]);
  assert.deepEqual(findOverlaps(timeline), [{ first: "year", second: "march", path: "/fee" }]);
});

test("findOverlaps ignores other fields, other audiences and windows that end in time", () => {
  const timeline = feeTimeline([
    ev("year-new", "2021", "new", [{ op: "set", path: "/fee", from: 450, to: 500 }]),
    ev("march-existing", "2021-03-01", "existing", [{ op: "set", path: "/fee", from: 450, to: 600 }]),
    ev("year-other", "2022", "all", [{ op: "set", path: "/other", from: 1, to: 2 }]),
    ev("march-fee", "2022-03-01", "all", [{ op: "set", path: "/fee", from: 500, to: 700 }]),
    ev("q1", { not_before: "2023-01-01", not_after: "2023-02-01" }, "all", [{ op: "set", path: "/fee", from: 700, to: 750 }]),
    ev("feb", "2023-02-15", "all", [{ op: "set", path: "/fee", from: 750, to: 800 }]),
  ]);
  assert.deepEqual(findOverlaps(timeline), []);
});

test("sources are verified when at least one is primary", () => {
  const cited = (type: Source["type"]): Source => ({ url: "https://x", archive_url: null, type, kind: type === "primary" ? "official-page" : "blog", accessed: "2026-12-01", quote: null });
  assert.equal(isVerified([cited("secondary"), cited("primary")]), true);
  assert.equal(isVerified([cited("secondary")]), false);
  assert.equal(isVerified([]), false);
});
