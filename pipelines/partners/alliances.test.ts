import { test } from "node:test";
import assert from "node:assert/strict";
import type { Timeline } from "../../src/replay.js";
import { buildAllianceWrites } from "./alliances.js";

const STAR: Timeline = { $schema: "x", id: "global/alliances/star-alliance", initial: { effective: "2026-11-29", sources: [], state: { name: { en: "Star Alliance" }, members: { ac: true, nh: true, ua: true }, members_complete: false } }, events: [] };
const store = (records: Timeline[]) => ({ read: (id: string) => records.find((r) => r.id === id) ?? null, idsUnder: () => [] });
const m = (airline: string, iata: string) => ({ airline, iata, quote: airline });
const FULL = [m("Air Canada", "AC"), m("ANA", "NH"), m("United", "UA"), m("Lufthansa", "LH")];
const input = (records: Timeline[], members = FULL) => ({ alliance: "global/alliances/star-alliance", members, pageUrl: "u", today: "2026-12-05", store: store(records) });

test("a full member list completes the alliance with a dated event", () => {
  const { writes, added } = buildAllianceWrites(input([STAR]));
  const event = writes.get("global/alliances/star-alliance")?.events[0];
  assert.deepEqual(event?.changes, [
    { op: "set", path: "/members", from: { ac: true, nh: true, ua: true }, to: { ac: true, lh: true, nh: true, ua: true } },
    { op: "set", path: "/members_complete", from: false, to: true },
  ]);
  assert.deepEqual(added, ["lh"]);
});

test("a member with no carrier record gets one with an unknown program", () => {
  const { writes } = buildAllianceWrites(input([STAR]));
  assert.deepEqual(writes.get("global/carriers/lh")?.initial.state, { iata: "LH", name: { en: "Lufthansa" }, program: null });
});

test("a member that left is reported, not silently dropped", () => {
  const { removed } = buildAllianceWrites(input([STAR], [m("Air Canada", "AC"), m("United", "UA")]));
  assert.deepEqual(removed, ["nh"]);
});

test("an event key already used this month gets a numeric suffix", () => {
  const taken: Timeline = { ...STAR, events: [{ key: "2026-12-members", announced: null, effective: "2026-12-01", audience: "all", changes: [], sources: [], note: null }] };
  const { writes } = buildAllianceWrites(input([taken]));
  assert.equal(writes.get("global/alliances/star-alliance")?.events.at(-1)?.key, "2026-12-members-2");
});
