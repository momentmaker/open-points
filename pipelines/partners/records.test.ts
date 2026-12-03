import { test } from "node:test";
import assert from "node:assert/strict";
import type { Timeline } from "../../src/replay.js";
import type { PartnerRow } from "./extract.js";
import { buildWrites, transferId, type RecordStore } from "./records.js";

const TODAY = "2026-12-05";
const row = (partner: string, over: Partial<PartnerRow> = {}): PartnerRow => ({
  partner, kind: "airline", ratio_from: 1, ratio_to: 1, minimum: 1000, increment: 1000, fee: null, transfer_time: null, quote: `${partner} 1:1`, ...over,
});

const transfer = (to: string, ratio = { from: 1, to: 1 }): Timeline => ({
  $schema: "x", id: transferId("us/programs/amex-mr", to),
  initial: { effective: "2026-11-30", sources: [], state: { from: "us/programs/amex-mr", to, ratio, block_bonus: null, minimum: 1000, increment: 1000, fee: null, annual_cap: null, transfer_time: null, requires_any_card: null, status: "active" } },
  events: [],
});

function store(records: Timeline[]): RecordStore {
  const byId = new Map(records.map((r) => [r.id, r]));
  return {
    read: (id) => byId.get(id) ?? null,
    idsUnder: (prefix) => [...byId.keys()].filter((id) => id.startsWith(prefix)),
  };
}

test("a transfer id joins the country, the source slug and the partner slug", () => {
  assert.equal(transferId("us/programs/amex-mr", "global/programs/aeroplan"), "us/transfers/amex-mr/aeroplan");
});

test("a new route is written with every required field", () => {
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Aeroplan"), to: "global/programs/aeroplan", proposal: null }], pageUrl: "https://x/partners", today: TODAY, store: store([]) });
  const t = writes.get("us/transfers/amex-mr/aeroplan");
  assert.deepEqual(t?.initial.state, { from: "us/programs/amex-mr", to: "global/programs/aeroplan", ratio: { from: 1, to: 1 }, block_bonus: null, minimum: 1000, increment: 1000, fee: null, annual_cap: null, transfer_time: null, requires_any_card: null, status: "active" });
  assert.equal(t?.initial.effective, TODAY);
  assert.equal(t?.initial.sources[0].quote, "Aeroplan 1:1");
  assert.deepEqual(report.added.map((a) => a.to), ["global/programs/aeroplan"]);
});

test("an unchanged route writes nothing", () => {
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Aeroplan"), to: "global/programs/aeroplan", proposal: null }], pageUrl: "u", today: TODAY, store: store([transfer("global/programs/aeroplan")]) });
  assert.equal(writes.size, 0);
  assert.deepEqual(report.unchanged, ["global/programs/aeroplan"]);
});

test("a changed route gets a dated event from the last read to today", () => {
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Aeroplan", { ratio_from: 5, ratio_to: 4 }), to: "global/programs/aeroplan", proposal: null }], pageUrl: "u", today: TODAY, store: store([transfer("global/programs/aeroplan")]) });
  const event = writes.get("us/transfers/amex-mr/aeroplan")?.events[0];
  assert.deepEqual(event?.effective, { not_before: "2026-11-30", not_after: TODAY });
  assert.deepEqual(event?.changes, [{ op: "set", path: "/ratio", from: { from: 1, to: 1 }, to: { from: 5, to: 4 } }]);
  assert.deepEqual(report.changed[0].fields, ["ratio"]);
});

test("a route missing from the page is reported, not removed", () => {
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [], pageUrl: "u", today: TODAY, store: store([transfer("global/programs/aeroplan")]) });
  assert.equal(writes.size, 0);
  assert.deepEqual(report.missing, ["global/programs/aeroplan"]);
});

test("a proposed airline writes its program, carrier and alias", () => {
  const proposal = { name: "Delta SkyMiles", kind: "airline" as const, slug: "delta-skymiles", programName: "Delta SkyMiles", iata: "DL", carrierName: "Delta Air Lines" };
  const { writes, aliases, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Delta SkyMiles"), to: "global/programs/delta-skymiles", proposal }], pageUrl: "u", today: TODAY, store: store([]) });
  assert.deepEqual(writes.get("global/programs/delta-skymiles")?.initial.state, { name: { en: "Delta SkyMiles" }, type: "airline", operator: "global/carriers/dl", pooling: null, bookable: { default: "alliance", include: null, exclude: null }, links: { official: null } });
  assert.deepEqual(writes.get("global/carriers/dl")?.initial.state, { iata: "DL", name: { en: "Delta Air Lines" }, program: "global/programs/delta-skymiles" });
  assert.deepEqual(aliases, { "delta skymiles": "global/programs/delta-skymiles" });
  assert.equal(report.proposed.length, 1);
});

test("a proposed hotel has no operator and no booking rule", () => {
  const proposal = { name: "Marriott Bonvoy", kind: "hotel" as const, slug: "marriott-bonvoy", programName: "Marriott Bonvoy", iata: null, carrierName: null };
  const { writes } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Marriott Bonvoy", { kind: "hotel" }), to: "global/programs/marriott-bonvoy", proposal }], pageUrl: "u", today: TODAY, store: store([]) });
  const state = writes.get("global/programs/marriott-bonvoy")?.initial.state as Record<string, unknown>;
  assert.equal(state.type, "hotel");
  assert.equal(state.operator, "none");
  assert.equal(state.bookable, "none");
  assert.equal(writes.has("global/carriers/null"), false);
});

test("two rows for one partner write one route and report a conflict", () => {
  const rows = [
    { row: row("Aeroplan"), to: "global/programs/aeroplan", proposal: null },
    { row: row("Aeroplan (Canada)", { ratio_from: 2, ratio_to: 1, quote: "Aeroplan (Canada) 2:1" }), to: "global/programs/aeroplan", proposal: null },
  ];
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows, pageUrl: "u", today: TODAY, store: store([]) });
  assert.equal([...writes.keys()].filter((id) => id.includes("transfers")).length, 1);
  assert.match(report.conflicts[0], /Aeroplan \(Canada\).*global\/programs\/aeroplan/);
});

test("a proposed carrier whose code already exists keeps the existing carrier", () => {
  const existing: Timeline = { $schema: "x", id: "global/carriers/ba", initial: { effective: "2026-11-30", sources: [], state: { iata: "BA", name: { en: "British Airways" }, program: "global/programs/ba-executive-club" } }, events: [] };
  const proposal = { name: "Avios (Qatar)", kind: "airline" as const, slug: "avios-qatar", programName: "Avios", iata: "BA", carrierName: "British Airways" };
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Avios (Qatar)"), to: "global/programs/avios-qatar", proposal }], pageUrl: "u", today: TODAY, store: store([existing]) });
  assert.equal(writes.has("global/carriers/ba"), false);
  assert.match(report.conflicts[0], /BA.*already/);
});
