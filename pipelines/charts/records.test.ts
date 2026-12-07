import { test } from "node:test";
import assert from "node:assert/strict";
import { replay, type Source } from "../../src/replay.js";
import { awardChartState, event, source, timeline } from "../../src/test-fixtures.js";
import { chartTimeline } from "./records.js";

const ID = "global/award-charts/xa-miles";
const base = { kind: "award-chart" as const, id: ID, sources: [source()] as Source[], today: "2026-12-08" };

test("a new chart starts on the stated effective date, or today", () => {
  const stated = chartTimeline({ ...base, existing: null, state: awardChartState(), effective: "2024-03-01" });
  assert.equal(stated?.initial.effective, "2024-03-01");
  assert.match(stated?.$schema ?? "", /award-chart\.schema\.json$/);
  assert.equal(chartTimeline({ ...base, existing: null, state: awardChartState(), effective: null })?.initial.effective, "2026-12-08");
  assert.equal(chartTimeline({ ...base, existing: null, state: awardChartState(), effective: "2027-01-01" })?.initial.effective, "2026-12-08");
  assert.equal(chartTimeline({ ...base, existing: null, state: awardChartState(), effective: "2024-02-30" })?.initial.effective, "2026-12-08");
});

test("an unchanged chart writes nothing; a changed one adds an event of top-level replacements", () => {
  const existing = timeline("award-chart", ID, awardChartState()) as never;
  assert.equal(chartTimeline({ ...base, existing, state: awardChartState(), effective: null }), null);
  const next = awardChartState({ one_way: "not-allowed" });
  const updated = chartTimeline({ ...base, existing, state: next, effective: null });
  assert.equal(updated?.events.length, 1);
  assert.deepEqual(updated?.events[0], { key: "chart-2026-12-08", announced: null, effective: "2026-12-08", audience: "all", changes: [{ op: "set", path: "/one_way", from: "allowed", to: "not-allowed" }], sources: [source()], note: null });
  assert.deepEqual(replay(updated as never, "new").state, next);
});

test("a stated date that is not after the last placed date falls back to today", () => {
  const existing = timeline("award-chart", ID, awardChartState(), [event("old", "2025-05-01", [{ op: "set", path: "/one_way", from: "allowed", to: "not-allowed" }])]) as never;
  const next = awardChartState({ one_way: "allowed" });
  const updated = chartTimeline({ ...base, existing, state: next, effective: "2024-12-01" });
  assert.equal(updated?.events[1].effective, "2026-12-08");
  assert.deepEqual(replay(updated as never, "new").state, next);
});

test("a stated date after the last placed date is used", () => {
  const existing = timeline("award-chart", ID, awardChartState(), [event("old", "2025-05-01", [{ op: "set", path: "/one_way", from: "allowed", to: "not-allowed" }])]) as never;
  const updated = chartTimeline({ ...base, existing, state: awardChartState({ one_way: "allowed" }), effective: "2026-06-01" });
  assert.equal(updated?.events[1].effective, "2026-06-01");
});
