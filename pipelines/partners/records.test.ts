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
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Aeroplan"), to: "global/programs/aeroplan", proposal: null, url: "https://x/partners" }], today: TODAY, store: store([]) });
  const t = writes.get("us/transfers/amex-mr/aeroplan");
  assert.deepEqual(t?.initial.state, { from: "us/programs/amex-mr", to: "global/programs/aeroplan", ratio: { from: 1, to: 1 }, block_bonus: null, minimum: 1000, increment: 1000, fee: null, annual_cap: null, transfer_time: null, requires_any_card: null, status: "active" });
  assert.equal(t?.initial.effective, TODAY);
  assert.equal(t?.initial.sources[0].quote, "Aeroplan 1:1");
  assert.deepEqual(report.added.map((a) => a.to), ["global/programs/aeroplan"]);
});

test("an unchanged route writes nothing", () => {
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Aeroplan"), to: "global/programs/aeroplan", proposal: null, url: "https://x/partners" }], today: TODAY, store: store([transfer("global/programs/aeroplan")]) });
  assert.equal(writes.size, 0);
  assert.deepEqual(report.unchanged, ["global/programs/aeroplan"]);
});

test("a changed route gets a dated event from the last read to today", () => {
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Aeroplan", { ratio_from: 5, ratio_to: 4 }), to: "global/programs/aeroplan", proposal: null, url: "https://x/partners" }], today: TODAY, store: store([transfer("global/programs/aeroplan")]) });
  const event = writes.get("us/transfers/amex-mr/aeroplan")?.events[0];
  assert.deepEqual(event?.effective, { not_before: "2026-11-30", not_after: TODAY });
  assert.deepEqual(event?.changes, [{ op: "set", path: "/ratio", from: { from: 1, to: 1 }, to: { from: 5, to: 4 } }]);
  assert.deepEqual(report.changed[0].fields, ["ratio"]);
});

test("a route missing from the page is reported, not removed", () => {
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [], today: TODAY, store: store([transfer("global/programs/aeroplan")]) });
  assert.equal(writes.size, 0);
  assert.deepEqual(report.missing, ["global/programs/aeroplan"]);
});

test("a proposed airline writes its program, carrier and alias", () => {
  const proposal = { name: "Delta SkyMiles", kind: "airline" as const, slug: "delta-skymiles", programName: "Delta SkyMiles", iata: "DL", carrierName: "Delta Air Lines" };
  const { writes, aliases, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Delta SkyMiles"), to: "global/programs/delta-skymiles", proposal, url: "https://x/partners" }], today: TODAY, store: store([]) });
  assert.deepEqual(writes.get("global/programs/delta-skymiles")?.initial.state, { name: { en: "Delta SkyMiles" }, type: "airline", operator: "global/carriers/dl", pooling: null, bookable: { default: "alliance", include: null, exclude: null }, links: { official: null } });
  assert.deepEqual(writes.get("global/carriers/dl")?.initial.state, { iata: "DL", name: { en: "Delta Air Lines" }, program: "global/programs/delta-skymiles" });
  assert.deepEqual(aliases, { "delta skymiles": "global/programs/delta-skymiles" });
  assert.equal(report.proposed.length, 1);
});

test("a proposed hotel has no operator and no booking rule", () => {
  const proposal = { name: "Marriott Bonvoy", kind: "hotel" as const, slug: "marriott-bonvoy", programName: "Marriott Bonvoy", iata: null, carrierName: null };
  const { writes } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Marriott Bonvoy", { kind: "hotel" }), to: "global/programs/marriott-bonvoy", proposal, url: "https://x/partners" }], today: TODAY, store: store([]) });
  const state = writes.get("global/programs/marriott-bonvoy")?.initial.state as Record<string, unknown>;
  assert.equal(state.type, "hotel");
  assert.equal(state.operator, "none");
  assert.equal(state.bookable, "none");
  assert.equal(writes.has("global/carriers/null"), false);
});

test("two rows for one partner write one route and report a conflict", () => {
  const rows = [
    { row: row("Aeroplan"), to: "global/programs/aeroplan", proposal: null, url: "https://x/partners" },
    { row: row("Aeroplan (Canada)", { ratio_from: 2, ratio_to: 1, quote: "Aeroplan (Canada) 2:1" }), to: "global/programs/aeroplan", proposal: null, url: "https://x/partners" },
  ];
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows, today: TODAY, store: store([]) });
  assert.equal([...writes.keys()].filter((id) => id.includes("transfers")).length, 1);
  assert.match(report.conflicts[0], /Aeroplan \(Canada\).*global\/programs\/aeroplan/);
});

test("a proposed carrier whose code already exists keeps the existing carrier", () => {
  const existing: Timeline = { $schema: "x", id: "global/carriers/ba", initial: { effective: "2026-11-30", sources: [], state: { iata: "BA", name: { en: "British Airways" }, program: "global/programs/ba-executive-club" } }, events: [] };
  const proposal = { name: "Avios (Qatar)", kind: "airline" as const, slug: "avios-qatar", programName: "Avios", iata: "BA", carrierName: "British Airways" };
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Avios (Qatar)"), to: "global/programs/avios-qatar", proposal, url: "https://x/partners" }], today: TODAY, store: store([existing]) });
  assert.equal(writes.has("global/carriers/ba"), false);
  assert.match(report.conflicts[0], /BA.*already/);
});

test("an unknown name whose proposal matches an existing program is reported and its alias recorded", () => {
  const existing: Timeline = { $schema: "x", id: "global/programs/aeroplan", initial: { effective: "2026-11-30", sources: [], state: { name: { en: "Aeroplan" } } }, events: [] };
  const proposal = { name: "Air Canada Aeroplan", kind: "airline" as const, slug: "aeroplan", programName: "Aeroplan", iata: "AC", carrierName: "Air Canada" };
  const { writes, aliases, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Air Canada Aeroplan"), to: "global/programs/aeroplan", proposal, url: "u" }], today: TODAY, store: store([existing]) });
  assert.deepEqual(aliases, { "air canada aeroplan": "global/programs/aeroplan" });
  assert.deepEqual(report.aliasesMatched, [{ name: "Air Canada Aeroplan", to: "global/programs/aeroplan" }]);
  assert.equal(writes.has("global/programs/aeroplan"), false);
  assert.equal(writes.has("global/carriers/ac"), false);
});

test("a stored change announced for a later date isn't undone", () => {
  const stored = transfer("global/programs/aeroplan");
  stored.events.push({ key: "later", announced: null, effective: "2027-02-01", audience: "all", changes: [{ op: "set", path: "/ratio", from: { from: 1, to: 1 }, to: { from: 5, to: 4 } }], sources: [], note: "n" });
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Aeroplan"), to: "global/programs/aeroplan", proposal: null, url: "u" }], today: TODAY, store: store([stored]) });
  assert.equal(writes.size, 0);
  assert.deepEqual(report.unchanged, ["global/programs/aeroplan"]);
});

test("a month-only stored date gives a valid window", () => {
  const stored = transfer("global/programs/aeroplan");
  stored.initial.effective = "2026-01-01";
  stored.events.push({ key: "april", announced: null, effective: "2026-04", audience: "all", changes: [{ op: "set", path: "/ratio", from: { from: 1, to: 1 }, to: { from: 2, to: 1 } }], sources: [], note: "n" });
  const { writes } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Aeroplan"), to: "global/programs/aeroplan", proposal: null, url: "u" }], today: TODAY, store: store([stored]) });
  const added = writes.get("us/transfers/amex-mr/aeroplan")?.events.at(-1);
  assert.deepEqual(added?.effective, { not_before: "2026-04-30", not_after: TODAY });
});

test("stored history dated after today leaves the route unchanged and reports a conflict", () => {
  const stored = transfer("global/programs/aeroplan");
  stored.initial.effective = "2027-01-01";
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Aeroplan", { ratio_from: 5, ratio_to: 4 }), to: "global/programs/aeroplan", proposal: null, url: "u" }], today: TODAY, store: store([stored]) });
  assert.equal(writes.size, 0);
  assert.match(report.conflicts[0], /global\/programs\/aeroplan: stored history is dated after today; left unchanged/);
});

test("each row is cited to its own page", () => {
  const rows = [
    { row: row("Aeroplan"), to: "global/programs/aeroplan", proposal: null, url: "https://a/one" },
    { row: row("Flying Blue"), to: "global/programs/flying-blue", proposal: null, url: "https://b/two" },
  ];
  const { writes } = buildWrites({ source: "us/programs/amex-mr", rows, today: TODAY, store: store([]) });
  assert.equal(writes.get("us/transfers/amex-mr/aeroplan")?.initial.sources[0].url, "https://a/one");
  assert.equal(writes.get("us/transfers/amex-mr/flying-blue")?.initial.sources[0].url, "https://b/two");
});

test("a stored transfer that doesn't replay throws", () => {
  const stored = transfer("global/programs/aeroplan");
  stored.events.push({ key: "bad", announced: null, effective: "2026-05-01", audience: "all", changes: [{ op: "set", path: "/nope/deep", from: 1, to: 2 }], sources: [], note: "n" });
  assert.throws(() => buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Aeroplan"), to: "global/programs/aeroplan", proposal: null, url: "u" }], today: TODAY, store: store([stored]) }), /stored record doesn't replay/);
});

test("two rows sharing a new proposal give one proposed program and no matched alias", () => {
  const proposal = { name: "Delta SkyMiles", kind: "airline" as const, slug: "delta-skymiles", programName: "Delta SkyMiles", iata: "DL", carrierName: "Delta Air Lines" };
  const to = "global/programs/delta-skymiles";
  const { report } = buildWrites({
    source: "us/programs/amex-mr",
    rows: [{ row: row("Delta SkyMiles"), to, proposal, url: "https://x/a" }, { row: row("Delta Sky Miles"), to, proposal, url: "https://x/b" }],
    today: TODAY,
    store: store([]),
  });
  assert.equal(report.proposed.length, 1);
  assert.deepEqual(report.aliasesMatched, []);
});
