import { test } from "node:test";
import assert from "node:assert/strict";
import type { Timeline } from "../../src/replay.js";
import { buildAllianceWrites, checkMembers } from "./alliances.js";

const STAR: Timeline = { $schema: "x", id: "global/alliances/star-alliance", initial: { effective: "2026-11-29", sources: [], state: { name: { en: "Star Alliance" }, members: { ac: true, nh: true, ua: true }, members_complete: false } }, events: [] };
const store = (records: Timeline[]) => ({ read: (id: string) => records.find((r) => r.id === id) ?? null, idsUnder: () => [] });
const m = (airline: string, iata: string) => ({ airline, iata, quote: airline });
const FULL = [m("Air Canada", "AC"), m("ANA", "NH"), m("United", "UA"), m("Lufthansa", "LH")];
const input = (records: Timeline[], members = FULL, complete = true) => ({ alliance: "global/alliances/star-alliance", members, complete, pageUrl: "u", today: "2026-12-05", store: store(records) });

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

test("a member list with dropped members adds them but doesn't mark the alliance complete", () => {
  const { writes } = buildAllianceWrites(input([STAR], FULL, false));
  const event = writes.get("global/alliances/star-alliance")?.events[0];
  assert.deepEqual(event?.changes.map((c) => c.path), ["/members"]);
});

test("an empty member list stops with a clear error", () => {
  assert.throws(() => buildAllianceWrites(input([STAR], [])), /global\/alliances\/star-alliance: no members were read from u/);
});

test("members whose quote isn't on the page or whose IATA code isn't two characters are dropped with a reason", () => {
  const page = "Our members: Air Canada, Lufthansa, United";
  const { kept, dropped } = checkMembers([m("Air Canada", "AC"), m("Lufthansa", "LHX"), m("United", "U-"), m("Ghost Air", "GA")], page);
  assert.deepEqual(kept.map((k) => k.iata), ["AC"]);
  assert.deepEqual(dropped.map((d) => [d.member.airline, d.reason]), [
    ["Lufthansa", "IATA code isn't two letters or digits"],
    ["United", "IATA code isn't two letters or digits"],
    ["Ghost Air", "quote not on the page"],
  ]);
});

test("an alliance with a member change recorded for a later date stops with a clear error", () => {
  const later = structuredClone(STAR);
  later.events.push({ key: "2027-03-members", announced: null, effective: "2027-03-01", audience: "all", changes: [{ op: "set", path: "/members", from: { ac: true, nh: true, ua: true }, to: { ac: true, nh: true, ua: true, ha: true } }], sources: [], note: null });
  assert.throws(() => buildAllianceWrites(input([later])), /global\/alliances\/star-alliance has a change recorded for 2027-03-01; update its members by hand/);
});

test("a member with an empty quote is dropped", () => {
  const { kept, dropped } = checkMembers([{ airline: "Ghost Air", iata: "GA", quote: "  " }, m("Air Canada", "AC")], "Our members: Air Canada");
  assert.deepEqual(kept.map((k) => k.iata), ["AC"]);
  assert.deepEqual(dropped.map((d) => [d.member.airline, d.reason]), [["Ghost Air", "empty quote"]]);
});
