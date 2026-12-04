import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { formatJson } from "../../src/canonical.js";
import type { Timeline } from "../../src/replay.js";
import type { PartnerRow } from "./extract.js";
import { buildWrites, diskStore, transferId, type RecordStore, type ResolvedRow } from "./records.js";

const TODAY = "2026-12-05";
const LONG_AFTER_ANY_RECORDED_DATE = "2999-01-01";
const row = (partner: string, over: Partial<PartnerRow> = {}): PartnerRow => ({
  partner, kind: "airline", ratio_from: 1, ratio_to: 1, minimum: 1000, increment: 1000, fee: null, transfer_time: null, card_ratios: [], quote: `${partner} 1:1`, ...over,
});

const transfer = (to: string, ratio = { from: 1, to: 1 }, from = "us/programs/amex-mr"): Timeline => ({
  $schema: "x", id: transferId(from, to),
  initial: { effective: "2026-11-30", sources: [], state: { from, to, ratio, block_bonus: null, minimum: 1000, increment: 1000, fee: null, annual_cap: null, transfer_time: null, requires_any_card: null, ratio_by_card: null, status: "active" } },
  events: [],
});

function store(records: Timeline[]): RecordStore {
  const byId = new Map(records.map((r) => [r.id, r]));
  return {
    read: (id) => byId.get(id) ?? null,
    idsUnder: (prefix) => [...byId.keys()].filter((id) => id.startsWith(prefix)),
  };
}

function shippedStoreWith(records: Timeline[]): RecordStore {
  const dir = join(mkdtempSync(join(tmpdir(), "partners-records-")), "data");
  cpSync(join(import.meta.dirname, "../../data"), dir, { recursive: true });
  for (const r of records) {
    const path = join(dir, `${r.id}.json`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, formatJson(r));
  }
  return diskStore(dir);
}

test("a transfer id joins the country, the source slug and the partner slug", () => {
  assert.equal(transferId("us/programs/amex-mr", "global/programs/aeroplan"), "us/transfers/amex-mr/aeroplan");
});

test("a new route is written with every required field", () => {
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Aeroplan"), to: "global/programs/aeroplan", proposal: null, url: "https://x/partners", sourceKind: "official-page", cardRatios: [] }], today: TODAY, store: store([]) });
  const t = writes.get("us/transfers/amex-mr/aeroplan");
  assert.deepEqual(t?.initial.state, { from: "us/programs/amex-mr", to: "global/programs/aeroplan", ratio: { from: 1, to: 1 }, block_bonus: null, minimum: 1000, increment: 1000, fee: null, annual_cap: null, transfer_time: null, requires_any_card: null, ratio_by_card: null, status: "active" });
  assert.equal(t?.initial.effective, TODAY);
  assert.equal(t?.initial.sources[0].quote, "Aeroplan 1:1");
  assert.deepEqual(report.added.map((a) => a.to), ["global/programs/aeroplan"]);
});

test("an unchanged verified route writes nothing", () => {
  const stored = transfer("global/programs/aeroplan");
  stored.initial.sources = [{ url: "https://x/partners", archive_url: null, type: "primary", kind: "official-page", accessed: "2026-11-30", quote: "Aeroplan 1:1" }];
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Aeroplan"), to: "global/programs/aeroplan", proposal: null, url: "https://x/partners", sourceKind: "official-page", cardRatios: [] }], today: TODAY, store: store([stored]) });
  assert.equal(writes.size, 0);
  assert.deepEqual(report.unchanged, ["global/programs/aeroplan"]);
});

test("a changed route gets a dated event from the last read to today", () => {
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Aeroplan", { ratio_from: 5, ratio_to: 4 }), to: "global/programs/aeroplan", proposal: null, url: "https://x/partners", sourceKind: "official-page", cardRatios: [] }], today: TODAY, store: store([transfer("global/programs/aeroplan")]) });
  const event = writes.get("us/transfers/amex-mr/aeroplan")?.events[0];
  assert.deepEqual(event?.effective, { not_before: "2026-11-30", not_after: TODAY });
  assert.deepEqual(event?.changes, [{ op: "set", path: "/ratio", from: { from: 1, to: 1 }, to: { from: 5, to: 4 } }]);
  assert.deepEqual(report.changed[0].changes, [{ field: "ratio", from: { from: 1, to: 1 }, to: { from: 5, to: 4 } }]);
});

test("a route missing from the page is reported, not removed", () => {
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [], today: TODAY, store: store([transfer("global/programs/aeroplan")]) });
  assert.equal(writes.size, 0);
  assert.deepEqual(report.missing, ["global/programs/aeroplan"]);
});

test("a proposed airline writes its program, carrier and alias", () => {
  const proposal = { name: "Delta SkyMiles", kind: "airline" as const, slug: "delta-skymiles", programName: "Delta SkyMiles", iata: "DL", carrierName: "Delta Air Lines" };
  const { writes, aliases, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Delta SkyMiles"), to: "global/programs/delta-skymiles", proposal, url: "https://x/partners", sourceKind: "official-page", cardRatios: [] }], today: TODAY, store: store([]) });
  assert.deepEqual(writes.get("global/programs/delta-skymiles")?.initial.state, { name: { en: "Delta SkyMiles" }, type: "airline", operator: "global/carriers/dl", pooling: null, bookable: { default: "alliance", include: null, exclude: null }, links: { official: null } });
  assert.deepEqual(writes.get("global/carriers/dl")?.initial.state, { iata: "DL", name: { en: "Delta Air Lines" }, program: "global/programs/delta-skymiles" });
  assert.deepEqual(aliases, { "delta skymiles": "global/programs/delta-skymiles" });
  assert.equal(report.proposed.length, 1);
});

test("a program and carrier proposed from an official page cite it as a secondary source", () => {
  const proposal = { name: "Delta SkyMiles", kind: "airline" as const, slug: "delta-skymiles", programName: "Delta SkyMiles", iata: "DL", carrierName: "Delta Air Lines" };
  const { writes } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Delta SkyMiles"), to: "global/programs/delta-skymiles", proposal, url: "https://bank.example/partners", sourceKind: "official-page", cardRatios: [] }], today: TODAY, store: store([]) });
  for (const id of ["global/programs/delta-skymiles", "global/carriers/dl"]) {
    assert.deepEqual(writes.get(id)?.initial.sources, [{ url: "https://bank.example/partners", archive_url: null, type: "secondary", kind: "official-page", accessed: TODAY, quote: null }], id);
  }
  assert.equal(writes.get("us/transfers/amex-mr/delta-skymiles")?.initial.sources[0].type, "primary");
});

test("a proposed hotel has no operator and no booking rule", () => {
  const proposal = { name: "Marriott Bonvoy", kind: "hotel" as const, slug: "marriott-bonvoy", programName: "Marriott Bonvoy", iata: null, carrierName: null };
  const { writes } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Marriott Bonvoy", { kind: "hotel" }), to: "global/programs/marriott-bonvoy", proposal, url: "https://x/partners", sourceKind: "official-page", cardRatios: [] }], today: TODAY, store: store([]) });
  const state = writes.get("global/programs/marriott-bonvoy")?.initial.state as Record<string, unknown>;
  assert.equal(state.type, "hotel");
  assert.equal(state.operator, "none");
  assert.equal(state.bookable, "none");
  assert.equal(writes.has("global/carriers/null"), false);
});

test("an airline proposal with no IATA code writes nothing for its row and is reported", () => {
  const proposal = { name: "Air Miles", kind: "airline" as const, slug: "air-miles", programName: "Air Miles", iata: null, carrierName: null };
  const rows: ResolvedRow[] = [
    { row: row("Air Miles"), to: "global/programs/air-miles", proposal, url: "https://x/partners", sourceKind: "official-page", cardRatios: [] },
    { row: row("Aeroplan"), to: "global/programs/aeroplan", proposal: null, url: "https://x/partners", sourceKind: "official-page", cardRatios: [] },
  ];
  const { writes, aliases, report } = buildWrites({ source: "us/programs/amex-mr", rows, today: TODAY, store: store([]) });
  assert.deepEqual([...writes.keys()], ["us/transfers/amex-mr/aeroplan"]);
  assert.deepEqual(aliases, {});
  assert.deepEqual(report.proposed, []);
  assert.deepEqual(report.conflicts, ['"Air Miles": proposed as an airline program with no operating airline; write the program by hand (retail for a coalition program) and add an alias']);
});

test("two rows for one partner write one route and report a conflict", () => {
  const rows: ResolvedRow[] = [
    { row: row("Aeroplan"), to: "global/programs/aeroplan", proposal: null, url: "https://x/partners", sourceKind: "official-page", cardRatios: [] },
    { row: row("Aeroplan (Canada)", { ratio_from: 2, ratio_to: 1, quote: "Aeroplan (Canada) 2:1" }), to: "global/programs/aeroplan", proposal: null, url: "https://x/partners", sourceKind: "official-page", cardRatios: [] },
  ];
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows, today: TODAY, store: store([]) });
  assert.equal([...writes.keys()].filter((id) => id.includes("transfers")).length, 1);
  assert.match(report.conflicts[0], /Aeroplan \(Canada\).*global\/programs\/aeroplan/);
});

test("a proposed carrier whose code already exists with no program keeps the existing carrier", () => {
  const existing: Timeline = { $schema: "x", id: "global/carriers/ba", initial: { effective: "2026-11-30", sources: [], state: { iata: "BA", name: { en: "British Airways" }, program: "none" } }, events: [] };
  const proposal = { name: "Avios (Qatar)", kind: "airline" as const, slug: "avios-qatar", programName: "Avios", iata: "BA", carrierName: "British Airways" };
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Avios (Qatar)"), to: "global/programs/avios-qatar", proposal, url: "https://x/partners", sourceKind: "official-page", cardRatios: [] }], today: TODAY, store: store([existing]) });
  assert.equal(writes.has("global/carriers/ba"), false);
  assert.match(report.conflicts[0], /BA.*already/);
});

const ita = { name: "ITA Airways Volare", kind: "airline" as const, slug: "ita-volare", programName: "Volare", iata: "AZ", carrierName: "ITA Airways" };
const azSource = { url: "https://alliance.example/members", archive_url: null, type: "primary" as const, kind: "official-page", accessed: "2026-11-30", quote: "ITA Airways" };
const unknownProgramCarrier = (): Timeline => ({ $schema: "x", id: "global/carriers/az", initial: { effective: "2026-11-30", sources: [azSource], state: { iata: "AZ", name: { en: "ITA Airways" }, program: null } }, events: [] });
const itaRow = (): ResolvedRow => ({ row: row("ITA Airways Volare"), to: "global/programs/ita-volare", proposal: ita, url: "https://bank.example/partners", sourceKind: "official-page", cardRatios: [] });

test("a carrier whose program is unknown gets the proposed program filled in", () => {
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [itaRow()], today: TODAY, store: store([unknownProgramCarrier()]) });
  assert.equal(writes.get("global/programs/ita-volare")?.initial.state.operator, "global/carriers/az");
  const carrier = writes.get("global/carriers/az");
  assert.equal(carrier?.initial.state.program, "global/programs/ita-volare");
  assert.deepEqual(carrier?.events, []);
  assert.deepEqual(carrier?.initial.sources, [azSource, { url: "https://bank.example/partners", archive_url: null, type: "secondary", kind: "official-page", accessed: TODAY, quote: null }]);
  assert.deepEqual(report.carriersFilled, [{ carrier: "global/carriers/az", program: "global/programs/ita-volare" }]);
  assert.deepEqual(report.conflicts, []);
});

test("a carrier whose program an event touches is reported, not filled", () => {
  const carrier = unknownProgramCarrier();
  carrier.initial.state.program = "none";
  carrier.events.push({ key: "unknown", announced: null, effective: "2026-12-01", audience: "all", changes: [{ op: "set", path: "/program", from: "none", to: null }], sources: [], note: "n" });
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [itaRow()], today: TODAY, store: store([carrier]) });
  assert.equal(writes.has("global/carriers/az"), false);
  assert.ok(writes.has("global/programs/ita-volare"));
  assert.deepEqual(report.carriersFilled, []);
  assert.deepEqual(report.conflicts, ["global/carriers/az: program is unknown in an earlier state; fill it by hand"]);
});

test("an unknown name whose proposal matches an existing program is reported and its alias recorded", () => {
  const existing: Timeline = { $schema: "x", id: "global/programs/aeroplan", initial: { effective: "2026-11-30", sources: [], state: { name: { en: "Aeroplan" } } }, events: [] };
  const proposal = { name: "Air Canada Aeroplan", kind: "airline" as const, slug: "aeroplan", programName: "Aeroplan", iata: "AC", carrierName: "Air Canada" };
  const { writes, aliases, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Air Canada Aeroplan"), to: "global/programs/aeroplan", proposal, url: "u", sourceKind: "official-page", cardRatios: [] }], today: TODAY, store: store([existing]) });
  assert.deepEqual(aliases, { "air canada aeroplan": "global/programs/aeroplan" });
  assert.deepEqual(report.aliasesMatched, [{ name: "Air Canada Aeroplan", to: "global/programs/aeroplan" }]);
  assert.equal(writes.has("global/programs/aeroplan"), false);
  assert.equal(writes.has("global/carriers/ac"), false);
});

test("a stored change announced for a later date isn't undone", () => {
  const stored = transfer("global/programs/aeroplan");
  stored.events.push({ key: "later", announced: null, effective: "2027-02-01", audience: "all", changes: [{ op: "set", path: "/ratio", from: { from: 1, to: 1 }, to: { from: 5, to: 4 } }], sources: [], note: "n" });
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Aeroplan"), to: "global/programs/aeroplan", proposal: null, url: "u", sourceKind: "official-page", cardRatios: [] }], today: TODAY, store: store([stored]) });
  assert.equal(writes.size, 0);
  assert.deepEqual(report.unchanged, ["global/programs/aeroplan"]);
});

test("a page already showing a change recorded for a later date is a conflict, not a second change", () => {
  const stored = transfer("global/programs/aeroplan");
  stored.events.push({ key: "later", announced: null, effective: "2027-02-01", audience: "all", changes: [{ op: "set", path: "/ratio", from: { from: 1, to: 1 }, to: { from: 5, to: 4 } }], sources: [], note: "n" });
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Aeroplan", { ratio_from: 5, ratio_to: 4 }), to: "global/programs/aeroplan", proposal: null, url: "u", sourceKind: "official-page", cardRatios: [] }], today: TODAY, store: store([stored]) });
  assert.equal(writes.size, 0);
  assert.deepEqual(report.conflicts, ["global/programs/aeroplan: ratio already has a change recorded for 2027-02-01; left unchanged"]);
});

test("a month-only stored date gives a valid window", () => {
  const stored = transfer("global/programs/aeroplan");
  stored.initial.effective = "2026-01-01";
  stored.events.push({ key: "april", announced: null, effective: "2026-04", audience: "all", changes: [{ op: "set", path: "/ratio", from: { from: 1, to: 1 }, to: { from: 2, to: 1 } }], sources: [], note: "n" });
  const { writes } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Aeroplan"), to: "global/programs/aeroplan", proposal: null, url: "u", sourceKind: "official-page", cardRatios: [] }], today: TODAY, store: store([stored]) });
  const added = writes.get("us/transfers/amex-mr/aeroplan")?.events.at(-1);
  assert.deepEqual(added?.effective, { not_before: "2026-04-30", not_after: TODAY });
});

test("stored history dated after today leaves the route unchanged and reports a conflict", () => {
  const stored = transfer("global/programs/aeroplan");
  stored.initial.effective = "2027-01-01";
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Aeroplan", { ratio_from: 5, ratio_to: 4 }), to: "global/programs/aeroplan", proposal: null, url: "u", sourceKind: "official-page", cardRatios: [] }], today: TODAY, store: store([stored]) });
  assert.equal(writes.size, 0);
  assert.match(report.conflicts[0], /global\/programs\/aeroplan: stored history is dated after today; left unchanged/);
});

test("each row is cited to its own page", () => {
  const rows: ResolvedRow[] = [
    { row: row("Aeroplan"), to: "global/programs/aeroplan", proposal: null, url: "https://a/one", sourceKind: "official-page", cardRatios: [] },
    { row: row("Flying Blue"), to: "global/programs/flying-blue", proposal: null, url: "https://b/two", sourceKind: "official-page", cardRatios: [] },
  ];
  const { writes } = buildWrites({ source: "us/programs/amex-mr", rows, today: TODAY, store: store([]) });
  assert.equal(writes.get("us/transfers/amex-mr/aeroplan")?.initial.sources[0].url, "https://a/one");
  assert.equal(writes.get("us/transfers/amex-mr/flying-blue")?.initial.sources[0].url, "https://b/two");
});

test("a stored transfer that doesn't replay throws", () => {
  const stored = transfer("global/programs/aeroplan");
  stored.events.push({ key: "bad", announced: null, effective: "2026-05-01", audience: "all", changes: [{ op: "set", path: "/nope/deep", from: 1, to: 2 }], sources: [], note: "n" });
  assert.throws(() => buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Aeroplan"), to: "global/programs/aeroplan", proposal: null, url: "u", sourceKind: "official-page", cardRatios: [] }], today: TODAY, store: store([stored]) }), /stored record doesn't replay/);
});

test("two rows sharing a new proposal give one proposed program and no matched alias", () => {
  const proposal = { name: "Delta SkyMiles", kind: "airline" as const, slug: "delta-skymiles", programName: "Delta SkyMiles", iata: "DL", carrierName: "Delta Air Lines" };
  const to = "global/programs/delta-skymiles";
  const { report } = buildWrites({
    source: "us/programs/amex-mr",
    rows: [{ row: row("Delta SkyMiles"), to, proposal, url: "https://x/a", sourceKind: "official-page", cardRatios: [] }, { row: row("Delta Sky Miles"), to, proposal, url: "https://x/b", sourceKind: "official-page", cardRatios: [] }],
    today: TODAY,
    store: store([]),
  });
  assert.equal(report.proposed.length, 1);
  assert.deepEqual(report.aliasesMatched, []);
});

test("a route on the shipped data stays unchanged when the page states only the ratio", () => {
  const onlyRatio = row("Aeroplan", { minimum: null, increment: null, fee: null, transfer_time: null });
  const store = shippedStoreWith([transfer("global/programs/aeroplan", { from: 1, to: 1 }, "us/programs/chase-ur")]);
  const { writes, report } = buildWrites({ source: "us/programs/chase-ur", rows: [{ row: onlyRatio, to: "global/programs/aeroplan", proposal: null, url: "u", sourceKind: "official-page", cardRatios: [] }], today: LONG_AFTER_ANY_RECORDED_DATE, store });
  assert.equal(writes.size, 0);
  assert.ok(report.unchanged.includes("global/programs/aeroplan"));
});

test("a stated value where the stored one is unknown is filled, not dated", () => {
  const stored = transfer("global/programs/aeroplan");
  stored.initial.state.minimum = null;
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Aeroplan"), to: "global/programs/aeroplan", proposal: null, url: "u", sourceKind: "official-page", cardRatios: [] }], today: TODAY, store: store([stored]) });
  const written = writes.get("us/transfers/amex-mr/aeroplan");
  assert.equal(written?.initial.state.minimum, 1000);
  assert.deepEqual(written?.events, []);
  assert.deepEqual(report.filled, [{ to: "global/programs/aeroplan", fields: ["minimum"], row: row("Aeroplan") }]);
  assert.deepEqual(report.changed, []);
});

test("a stored null ratio filled by the page is a fill", () => {
  const stored = transfer("global/programs/united-mileageplus");
  stored.initial.state.ratio = null;
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("United MileagePlus"), to: "global/programs/united-mileageplus", proposal: null, url: "u", sourceKind: "official-page", cardRatios: [] }], today: TODAY, store: store([stored]) });
  const written = writes.get("us/transfers/amex-mr/united-mileageplus");
  assert.deepEqual(written?.initial.state.ratio, { from: 1, to: 1 });
  assert.deepEqual(written?.events, []);
  assert.deepEqual(report.filled.map((f) => [f.to, f.fields]), [["global/programs/united-mileageplus", ["ratio"]]]);
});

test("a fill on a path an event touches is skipped and reported", () => {
  const stored = transfer("global/programs/aeroplan");
  stored.events.push({ key: "dropped", announced: null, effective: "2026-12-01", audience: "all", changes: [{ op: "set", path: "/minimum", from: 1000, to: null }], sources: [], note: "n" });
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Aeroplan"), to: "global/programs/aeroplan", proposal: null, url: "u", sourceKind: "official-page", cardRatios: [] }], today: TODAY, store: store([stored]) });
  assert.equal(writes.size, 0);
  assert.deepEqual(report.conflicts, ["global/programs/aeroplan: minimum is unknown in an earlier state; fill it by hand"]);
  assert.deepEqual(report.filled, []);
});

test("a per-point fee is written with amount and cap in money form", () => {
  const fee = { per_points: 10000, amount_minor: 600, currency: "USD", cap_minor: null };
  const { writes } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Aeroplan", { fee }), to: "global/programs/aeroplan", proposal: null, url: "u", sourceKind: "official-page", cardRatios: [] }], today: TODAY, store: store([]) });
  assert.deepEqual(writes.get("us/transfers/amex-mr/aeroplan")?.initial.state.fee, { per_points: 10000, amount: { amount: 600, currency: "USD" }, cap: null });
});

test("a stated transfer time is written as given", () => {
  const { writes } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Aeroplan", { transfer_time: { min_hours: 0, max_hours: 48 } }), to: "global/programs/aeroplan", proposal: null, url: "u", sourceKind: "official-page", cardRatios: [] }], today: TODAY, store: store([]) });
  assert.deepEqual(writes.get("us/transfers/amex-mr/aeroplan")?.initial.state.transfer_time, { min_hours: 0, max_hours: 48 });
});

test("a change touching two fields gives one event with two changes", () => {
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Aeroplan", { ratio_from: 5, ratio_to: 4, minimum: 2000 }), to: "global/programs/aeroplan", proposal: null, url: "u", sourceKind: "official-page", cardRatios: [] }], today: TODAY, store: store([transfer("global/programs/aeroplan")]) });
  const events = writes.get("us/transfers/amex-mr/aeroplan")?.events ?? [];
  assert.equal(events.length, 1);
  assert.deepEqual(events[0].changes.map((c) => c.path), ["/ratio", "/minimum"]);
  assert.deepEqual(report.changed[0].changes.map((c) => c.field), ["ratio", "minimum"]);
});

test("two proposals for one carrier code write one carrier and report a conflict", () => {
  const flyingClub = { name: "Virgin Atlantic Flying Club", kind: "airline" as const, slug: "virgin-atlantic-flying-club", programName: "Flying Club", iata: "VS", carrierName: "Virgin Atlantic" };
  const red = { name: "Virgin Red", kind: "airline" as const, slug: "virgin-red", programName: "Virgin Red", iata: "VS", carrierName: "Virgin Atlantic" };
  const rows: ResolvedRow[] = [
    { row: row("Virgin Atlantic Flying Club"), to: "global/programs/virgin-atlantic-flying-club", proposal: flyingClub, url: "u", sourceKind: "official-page", cardRatios: [] },
    { row: row("Virgin Red"), to: "global/programs/virgin-red", proposal: red, url: "u", sourceKind: "official-page", cardRatios: [] },
  ];
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows, today: TODAY, store: store([]) });
  assert.equal([...writes.keys()].filter((id) => id.startsWith("global/carriers/")).length, 1);
  assert.equal(writes.get("global/carriers/vs")?.initial.state.program, "global/programs/virgin-atlantic-flying-club");
  assert.equal(report.conflicts.length, 1);
  assert.match(report.conflicts[0], /VS/);
});

test("a proposal whose carrier already runs a program resolves to that program", () => {
  const proposal = { name: "United Airlines", kind: "airline" as const, slug: "united-airlines", programName: "MileagePlus", iata: "UA", carrierName: "United Airlines" };
  const ua: Timeline = { $schema: "x", id: "global/carriers/ua", initial: { effective: "2026-11-30", sources: [], state: { iata: "UA", name: { en: "United Airlines" }, program: "global/programs/united-mileageplus" } }, events: [] };
  const { writes, aliases, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("United Airlines"), to: "global/programs/united-airlines", proposal, url: "u", sourceKind: "official-page", cardRatios: [] }], today: TODAY, store: store([ua]) });
  assert.equal(writes.has("global/programs/united-airlines"), false);
  assert.equal(writes.has("global/carriers/ua"), false);
  assert.equal(writes.get("us/transfers/amex-mr/united-mileageplus")?.initial.state.to, "global/programs/united-mileageplus");
  assert.deepEqual(aliases, { "united airlines": "global/programs/united-mileageplus" });
  assert.deepEqual(report.aliasesMatched, [{ name: "United Airlines", to: "global/programs/united-mileageplus" }]);
  assert.deepEqual(report.proposed, []);
  assert.deepEqual(report.added.map((a) => a.to), ["global/programs/united-mileageplus"]);
});

test("a blog row's new route cites a secondary blog source with a null quote", () => {
  const { writes } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Aeroplan"), to: "global/programs/aeroplan", proposal: null, url: "https://blog.example/amex-partners", sourceKind: "blog", cardRatios: [] }], today: TODAY, store: store([]) });
  assert.deepEqual(writes.get("us/transfers/amex-mr/aeroplan")?.initial.sources, [
    { url: "https://blog.example/amex-partners", archive_url: null, type: "secondary", kind: "blog", accessed: TODAY, quote: null },
  ]);
});

test("an official row stays primary with its quote", () => {
  const { writes } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Aeroplan"), to: "global/programs/aeroplan", proposal: null, url: "https://bank.example/partners", sourceKind: "official-page", cardRatios: [] }], today: TODAY, store: store([]) });
  assert.deepEqual(writes.get("us/transfers/amex-mr/aeroplan")?.initial.sources, [
    { url: "https://bank.example/partners", archive_url: null, type: "primary", kind: "official-page", accessed: TODAY, quote: "Aeroplan 1:1" },
  ]);
});

test("a blog row's proposed program and carrier cite the blog as a secondary source", () => {
  const proposal = { name: "Delta SkyMiles", kind: "airline" as const, slug: "delta-skymiles", programName: "Delta SkyMiles", iata: "DL", carrierName: "Delta Air Lines" };
  const { writes } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Delta SkyMiles"), to: "global/programs/delta-skymiles", proposal, url: "https://blog.example/p", sourceKind: "blog", cardRatios: [] }], today: TODAY, store: store([]) });
  for (const id of ["global/programs/delta-skymiles", "global/carriers/dl"]) {
    assert.deepEqual(writes.get(id)?.initial.sources.map((s) => [s.type, s.kind, s.quote]), [["secondary", "blog", null]], id);
  }
});

test("a blog row's fill and change cite the blog as a secondary source", () => {
  const stored = transfer("global/programs/aeroplan");
  stored.initial.state.minimum = null;
  const { writes } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Aeroplan", { ratio_from: 5, ratio_to: 4 }), to: "global/programs/aeroplan", proposal: null, url: "https://blog.example/p", sourceKind: "blog", cardRatios: [] }], today: TODAY, store: store([stored]) });
  const written = writes.get("us/transfers/amex-mr/aeroplan");
  assert.deepEqual(written?.initial.sources.map((s) => [s.type, s.kind, s.quote]), [["secondary", "blog", null]]);
  assert.deepEqual(written?.events[0].sources.map((s) => [s.type, s.kind, s.quote]), [["secondary", "blog", null]]);
});

const SAPPHIRE_RESERVE = "us/cards/chase/sapphire-reserve";
const hyattRow = (cardRatios: ResolvedRow["cardRatios"]): ResolvedRow => ({
  row: row("World of Hyatt", { kind: "hotel", ratio_from: 4, ratio_to: 3 }), to: "global/programs/world-of-hyatt", proposal: null, url: "u", sourceKind: "official-page", cardRatios,
});

test("a row with card ratios writes ratio_by_card keyed by card id in sorted order", () => {
  const { writes } = buildWrites({ source: "us/programs/chase-ur", rows: [hyattRow([{ card: SAPPHIRE_RESERVE, ratio: { from: 1, to: 1 } }, { card: "us/cards/chase/ink-business-preferred", ratio: { from: 1, to: 1 } }])], today: TODAY, store: store([]) });
  const ratioByCard = writes.get("us/transfers/chase-ur/world-of-hyatt")?.initial.state.ratio_by_card as Record<string, unknown>;
  assert.deepEqual(Object.keys(ratioByCard), ["us/cards/chase/ink-business-preferred", SAPPHIRE_RESERVE]);
  assert.deepEqual(ratioByCard[SAPPHIRE_RESERVE], { from: 1, to: 1 });
});

test("a row without card ratios leaves stored card ratios alone", () => {
  const stored = transfer("global/programs/world-of-hyatt", { from: 4, to: 3 });
  stored.initial.state.ratio_by_card = { [SAPPHIRE_RESERVE]: { from: 1, to: 1 } };
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [hyattRow([])], today: TODAY, store: store([stored]) });
  assert.equal(writes.size, 0);
  assert.deepEqual(report.unchanged, ["global/programs/world-of-hyatt"]);
});

test("card ratios where none were recorded are filled", () => {
  const stored = transfer("global/programs/world-of-hyatt", { from: 4, to: 3 });
  stored.initial.state.ratio_by_card = null;
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [hyattRow([{ card: SAPPHIRE_RESERVE, ratio: { from: 1, to: 1 } }])], today: TODAY, store: store([stored]) });
  assert.deepEqual(writes.get("us/transfers/amex-mr/world-of-hyatt")?.initial.state.ratio_by_card, { [SAPPHIRE_RESERVE]: { from: 1, to: 1 } });
  assert.deepEqual(report.filled.map((f) => [f.to, f.fields]), [["global/programs/world-of-hyatt", ["ratio_by_card"]]]);
});

test("a changed card ratio gets a dated event", () => {
  const stored = transfer("global/programs/world-of-hyatt", { from: 4, to: 3 });
  stored.initial.state.ratio_by_card = { [SAPPHIRE_RESERVE]: { from: 1, to: 1 } };
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [hyattRow([{ card: SAPPHIRE_RESERVE, ratio: { from: 5, to: 4 } }])], today: TODAY, store: store([stored]) });
  assert.deepEqual(writes.get("us/transfers/amex-mr/world-of-hyatt")?.events[0].changes, [
    { op: "set", path: "/ratio_by_card", from: { [SAPPHIRE_RESERVE]: { from: 1, to: 1 } }, to: { [SAPPHIRE_RESERVE]: { from: 5, to: 4 } } },
  ]);
  assert.deepEqual(report.changed[0].changes.map((c) => c.field), ["ratio_by_card"]);
  assert.deepEqual(report.added, []);
});

test("an added route with card ratios reports them", () => {
  const cardRatios = [{ card: SAPPHIRE_RESERVE, ratio: { from: 1, to: 1 } }];
  const { report } = buildWrites({ source: "us/programs/chase-ur", rows: [hyattRow(cardRatios)], today: TODAY, store: store([]) });
  assert.deepEqual(report.added[0].cardRatios, cardRatios);
});

const officialSource = { url: "https://bank.example/partners", archive_url: null, type: "primary" as const, kind: "official-page", accessed: "2026-11-30", quote: "Aeroplan 1:1" };
const blogSource = { url: "https://blog.example/guide", archive_url: null, type: "secondary" as const, kind: "blog", accessed: "2026-11-30", quote: null };
const fromBlog = (over: Partial<PartnerRow> = {}): ResolvedRow => ({ row: row("Aeroplan", over), to: "global/programs/aeroplan", proposal: null, url: "https://blog.example/guide", sourceKind: "blog", cardRatios: [] });

test("a blog row doesn't fill a value in a record that has an official source", () => {
  const stored = transfer("global/programs/aeroplan");
  stored.initial.sources = [officialSource];
  stored.initial.state.minimum = null;
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [fromBlog()], today: TODAY, store: store([stored]) });
  assert.equal(writes.size, 0);
  assert.deepEqual(report.filled, []);
  assert.deepEqual(report.conflicts, ["global/programs/aeroplan: minimum is known only from a blog; fill it by hand"]);
});

test("a blog row fills a value in a record whose sources are all blogs", () => {
  const stored = transfer("global/programs/aeroplan");
  stored.initial.sources = [blogSource];
  stored.initial.state.minimum = null;
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [fromBlog()], today: TODAY, store: store([stored]) });
  assert.equal(writes.get("us/transfers/amex-mr/aeroplan")?.initial.state.minimum, 1000);
  assert.deepEqual(report.filled, [{ to: "global/programs/aeroplan", fields: ["minimum"], row: row("Aeroplan") }]);
});

const INK = "us/cards/chase/ink-business-preferred";

test("a stored card ratio the page doesn't mention is kept and reported", () => {
  const stored = transfer("global/programs/world-of-hyatt", { from: 4, to: 3 });
  stored.initial.state.ratio_by_card = { [INK]: { from: 1, to: 1 }, [SAPPHIRE_RESERVE]: { from: 1, to: 1 } };
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [hyattRow([{ card: SAPPHIRE_RESERVE, ratio: { from: 1, to: 1 } }])], today: TODAY, store: store([stored]) });
  assert.equal(writes.size, 0);
  assert.deepEqual(report.unchanged, ["global/programs/world-of-hyatt"]);
  assert.deepEqual(report.conflicts, [`global/programs/world-of-hyatt: card ${INK} isn't on the page; its ratio was kept`]);
});

test("a changed card ratio keeps the stored ratios of cards the page doesn't mention", () => {
  const stored = transfer("global/programs/world-of-hyatt", { from: 4, to: 3 });
  stored.initial.state.ratio_by_card = { [INK]: { from: 1, to: 1 }, [SAPPHIRE_RESERVE]: { from: 1, to: 1 } };
  const { writes } = buildWrites({ source: "us/programs/amex-mr", rows: [hyattRow([{ card: SAPPHIRE_RESERVE, ratio: { from: 5, to: 4 } }])], today: TODAY, store: store([stored]) });
  const change = writes.get("us/transfers/amex-mr/world-of-hyatt")?.events[0].changes[0] as { to: Record<string, unknown> };
  const to = change.to;
  assert.deepEqual(Object.keys(to), [INK, SAPPHIRE_RESERVE]);
  assert.deepEqual(to, { [INK]: { from: 1, to: 1 }, [SAPPHIRE_RESERVE]: { from: 5, to: 4 } });
});

const fromOfficialPage = (over: Partial<PartnerRow> = {}): ResolvedRow => ({ row: row("Aeroplan", over), to: "global/programs/aeroplan", proposal: null, url: "https://bank.example/partners", sourceKind: "official-page", cardRatios: [] });
const blogOnly = (): Timeline => {
  const stored = transfer("global/programs/aeroplan");
  stored.initial.sources = [blogSource];
  return stored;
};
const officialCitation = { url: "https://bank.example/partners", archive_url: null, type: "primary", kind: "official-page", accessed: TODAY, quote: "Aeroplan 1:1" };
const officialSupport = { url: "https://bank.example/partners", archive_url: null, type: "secondary", kind: "official-page", accessed: TODAY, quote: null };

test("an official page that states every known value of a blog-only route re-verifies it", () => {
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [fromOfficialPage()], today: TODAY, store: store([blogOnly()]) });
  const written = writes.get("us/transfers/amex-mr/aeroplan");
  assert.deepEqual(written?.initial.sources, [blogSource, officialCitation]);
  assert.deepEqual(written?.initial.state, blogOnly().initial.state);
  assert.deepEqual(written?.events, []);
  assert.deepEqual(report.reverified, ["global/programs/aeroplan"]);
  assert.deepEqual(report.unchanged, []);
});

test("an official page that states only the ratio of a blog-only route that also knows its minimum doesn't re-verify it", () => {
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [fromOfficialPage({ minimum: null, increment: null })], today: TODAY, store: store([blogOnly()]) });
  assert.equal(writes.size, 0);
  assert.deepEqual(report.reverified, []);
  assert.deepEqual(report.unchanged, ["global/programs/aeroplan"]);
});

test("a blog-only route with events isn't re-verified", () => {
  const stored = blogOnly();
  stored.events.push({ key: "min", announced: null, effective: "2026-12-01", audience: "all", changes: [{ op: "set", path: "/minimum", from: 1000, to: 1000 }], sources: [blogSource], note: "n" });
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [fromOfficialPage()], today: TODAY, store: store([stored]) });
  assert.equal(writes.size, 0);
  assert.deepEqual(report.reverified, []);
});

test("an official fill into a blog-only route whose other values the page doesn't state is cited as secondary", () => {
  const stored = blogOnly();
  stored.initial.state.minimum = null;
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [fromOfficialPage({ increment: null })], today: TODAY, store: store([stored]) });
  const written = writes.get("us/transfers/amex-mr/aeroplan");
  assert.equal(written?.initial.state.minimum, 1000);
  assert.deepEqual(written?.initial.sources, [blogSource, officialSupport]);
  assert.deepEqual(report.reverified, []);
});

test("an official fill into a blog-only route that states every other value too re-verifies it", () => {
  const stored = blogOnly();
  stored.initial.state.minimum = null;
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [fromOfficialPage()], today: TODAY, store: store([stored]) });
  assert.deepEqual(writes.get("us/transfers/amex-mr/aeroplan")?.initial.sources, [blogSource, officialCitation]);
  assert.deepEqual(report.filled.map((f) => f.fields), [["minimum"]]);
  assert.deepEqual(report.reverified, ["global/programs/aeroplan"]);
});
