import { test } from "node:test";
import assert from "node:assert/strict";
import { bisect, changeWindow, observedWindow, type Verdict } from "./bisect.js";
import { snap } from "./fixtures.js";

const ts = (day: number) => `202001${String(day).padStart(2, "0")}120000`;
const ALL = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((day) => snap(ts(day)));
const changedAfterDay5 = async (s: { timestamp: string }): Promise<Verdict> => (s.timestamp <= ts(5) ? "old" : "new");

test("bisect finds the last old and first new snapshot", async () => {
  const n = await bisect({ all: ALL, lastOld: ALL[0], firstNew: ALL[8], probe: changedAfterDay5, maxProbes: 10 });
  assert.equal(n.lastOld.timestamp, ts(5));
  assert.equal(n.firstNew.timestamp, ts(6));
});

test("an unreadable snapshot is skipped and the search goes on", async () => {
  const probe = async (s: { timestamp: string }): Promise<Verdict> => (s.timestamp === ts(5) ? "unknown" : changedAfterDay5(s));
  const n = await bisect({ all: ALL, lastOld: ALL[0], firstNew: ALL[8], probe, maxProbes: 10 });
  assert.equal(n.lastOld.timestamp, ts(4));
  assert.equal(n.firstNew.timestamp, ts(6));
});

test("bisect stops at the probe limit with a wider window", async () => {
  const n = await bisect({ all: ALL, lastOld: ALL[0], firstNew: ALL[8], probe: changedAfterDay5, maxProbes: 1 });
  assert.equal(n.probes, 1);
  assert.equal(n.lastOld.timestamp, ts(5));
  assert.equal(n.firstNew.timestamp, ts(9));
});

test("snapshots outside the two bounds are never probed", async () => {
  const probed: string[] = [];
  await bisect({
    all: ALL,
    lastOld: ALL[3],
    firstNew: ALL[5],
    probe: async (s) => {
      probed.push(s.timestamp);
      return changedAfterDay5(s);
    },
  });
  assert.deepEqual(probed, [ts(5)]);
});

test("the window is a single date when both snapshots share a day", () => {
  assert.equal(changeWindow({ lastOld: snap("20200112010000"), firstNew: snap("20200112230000") }), "2020-01-12");
  assert.deepEqual(changeWindow({ lastOld: snap("20191220000000"), firstNew: snap("20200112000000") }), {
    not_before: "2019-12-20",
    not_after: "2020-01-12",
  });
});

test("a window stretches to cover data the archive served from other dates", () => {
  const lastOld = { date: "2021-03-25", dataFrom: "2021-03-01" };
  const firstNew = { date: "2021-04-11", dataUntil: "2021-08-27" };
  assert.deepEqual(observedWindow(lastOld, firstNew), { not_before: "2021-03-01", not_after: "2021-08-27" });
  assert.equal(observedWindow({ date: "2020-01-14", dataFrom: "2020-01-14" }, { date: "2020-01-14", dataUntil: "2020-01-14" }), "2020-01-14");
});
