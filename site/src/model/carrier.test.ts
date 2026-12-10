import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { loadDataset } from "../../../src/dataset.js";
import { canBook } from "../../../src/routes.js";
import { REPO_ROOT } from "../lib/data.js";
import { carrierView as maybeCarrierView, carriersIndex, type CarrierView } from "./carrier.js";
import { ALLIANCE, entity, event } from "./fixtures.js";
import { AIR, airline, carrier, chart, programDataset, SILENT_AIR, SOLO_AIR } from "./program-fixtures.js";

const TODAY = "2026-12-09";
const TB = "global/carriers/tb";
const TA = "global/carriers/ta";
const TD = "global/carriers/td";
const TE = "global/carriers/te";

function carrierView(...args: Parameters<typeof maybeCarrierView>): CarrierView {
  const view = maybeCarrierView(...args);
  if (!view) throw new Error(`${args[1]} has no record as of ${args[2]}`);
  return view;
}

const names = (list: { name: string }[]) => list.map((x) => x.name);
const day = (d: string) => ({ start: d, end: d });

function alliance(members: Record<string, true>, events: Parameters<typeof entity>[2] = [], complete = true) {
  return entity(ALLIANCE, { members, members_complete: complete, name: { en: "Test Alliance" } }, events);
}

function leavingDataset() {
  const leaves = event("2026-12-tb-exit", "2026-12-16", [{ op: "set", path: "/members", from: { ta: true, tb: true }, to: { ta: true } }], { audience: "all" });
  return programDataset([alliance({ ta: true, tb: true }, [leaves])]);
}

test("a carrier with no record yet has no view; a non-carrier is refused", () => {
  const late = entity(TE, { iata: "TE", name: { en: "Test Airways E" }, program: "none" }, [], "2027-01-01");
  assert.equal(maybeCarrierView(programDataset([late]), TE, TODAY), null);
  assert.throws(() => maybeCarrierView(programDataset(), AIR, TODAY), /is a program, not a carrier/);
});

test("an airline leaving its alliance on a future date is a member until then, and programs booking it through the alliance say until when", () => {
  const v = carrierView(leavingDataset(), TB, TODAY);
  assert.deepEqual([v.code, v.iata, v.name], ["tb", "TB", "Test Airways B"]);
  assert.deepEqual(v.alliance, { id: ALLIANCE, name: "Test Alliance", path: "/alliances/test-alliance/", joined: null, leaves: day("2026-12-16") });
  assert.equal(v.left, null);
  assert.deepEqual(v.bookableBy.map((p) => [p.name, p.until]), [["Silent Air", null], ["Test Air", day("2026-12-16")]]);
  assert.match(v.summary, /^Test Airways B \(TB\) is in Test Alliance until Dec 16, 2026\. /);
});

test("a program's partner list becoming not recorded isn't an end date on the airline's page", () => {
  const include = { tc: { note: null } };
  const unknown = event("2027-04-include-unknown", "2027-04-07", [{ op: "set", path: "/bookable/include", from: include, to: null }], { audience: "all" });
  const v = carrierView(programDataset([airline(AIR, TA, include, {}, [unknown])]), "global/carriers/tc", TODAY);
  assert.deepEqual(v.bookableBy.map((p) => [p.name, p.until]), [["Test Air", null]]);
});

test("on and after the day it leaves, the airline is no longer a member, and the alliance route is gone", () => {
  const v = carrierView(leavingDataset(), TB, "2026-12-16");
  assert.equal(v.alliance, null);
  assert.deepEqual(v.left, { id: ALLIANCE, name: "Test Alliance", path: "/alliances/test-alliance/", left: day("2026-12-16") });
  assert.deepEqual(v.bookableBy.map((p) => [p.name, p.until]), [["Silent Air", null]]);
  assert.match(v.summary, /^Test Airways B \(TB\) left Test Alliance on Dec 16, 2026\. /);
  assert.deepEqual(v.basics.timeline.map((e) => [e.start, e.text]), [["2026-12-16", "Left Test Alliance"]]);
  assert.equal(v.basics.lastChanged, "2026-12-16");
  assert.deepEqual(carrierView(leavingDataset(), TB, "2027-03-01").bookableBy.map((p) => p.name), ["Silent Air"]);
});

test("another member's departure isn't on an airline's timeline", () => {
  const v = carrierView(leavingDataset(), TA, "2026-12-16");
  assert.deepEqual(v.basics.timeline, []);
  assert.deepEqual(v.alliance?.leaves, null);
});

test("an alliance's first recording of its members is neither a join date nor a timeline entry", () => {
  const recorded = event("2026-12-members", "2026-12-03", [
    { op: "set", path: "/members", from: { ta: true }, to: { ta: true, tb: true } },
    { op: "set", path: "/members_complete", from: false, to: true },
  ], { audience: "all" });
  const v = carrierView(programDataset([alliance({ ta: true }, [recorded], false)]), TB, TODAY);
  assert.equal(v.alliance?.joined, null);
  assert.deepEqual(v.basics.timeline, []);
});

test("an airline joining an alliance on a future date isn't a member yet; from that date it is, with the date it joined", () => {
  const joins = event("2027-01-td-joins", "2027-01-10", [{ op: "set", path: "/members", from: { ta: true, tb: true }, to: { ta: true, tb: true, td: true } }], { audience: "all" });
  const ds = programDataset([alliance({ ta: true, tb: true }, [joins])]);
  const before = carrierView(ds, TD, TODAY);
  assert.equal(before.alliance, null);
  assert.deepEqual(before.joins, { id: ALLIANCE, name: "Test Alliance", path: "/alliances/test-alliance/", joins: day("2027-01-10") });
  assert.match(before.summary, /joins Test Alliance on Jan 10, 2027/);
  const after = carrierView(ds, TD, "2027-01-10");
  assert.deepEqual(after.alliance, { id: ALLIANCE, name: "Test Alliance", path: "/alliances/test-alliance/", joined: day("2027-01-10"), leaves: null });
  assert.equal(after.joins, null);
  assert.deepEqual(after.basics.timeline.map((e) => e.text), ["Joined Test Alliance"]);
});

test("an airline no program can book, with no program of its own, says both", () => {
  const v = carrierView(programDataset([carrier("te", "Test Airways E", "none")]), TE, TODAY);
  assert.deepEqual([v.alliance, v.left, v.joins, v.program, v.bookableBy, v.charts], [null, null, null, "none", [], []]);
  assert.equal(v.summary, "Test Airways E (TE) isn't recorded as a member of any alliance. It has no frequent flyer program. We haven't recorded any program that can book its flights.");
});

test("an airline whose program isn't recorded says so rather than guessing", () => {
  const v = carrierView(programDataset([carrier("te", "Test Airways E", null)]), TE, TODAY);
  assert.equal(v.program, null);
  assert.match(v.summary, /Its frequent flyer program isn't recorded\./);
});

test("an airline's own program, and the programs whose partner rules let them book it", () => {
  const v = carrierView(programDataset(), TA, TODAY);
  assert.deepEqual(v.program, { id: AIR, name: "Test Air", path: "/programs/test-air/" });
  assert.deepEqual(names(v.bookableBy), ["Silent Air", "Test Air"]);
  assert.deepEqual(names(carrierView(programDataset(), TD, TODAY).bookableBy), ["Solo Air"]);
  assert.match(v.summary, / Its own program is Test Air\. 2 programs can book its flights, by their partner rules as recorded\./);
});

test("award charts that price an airline: its own program's chart, and charts that name it, with how each prices it", () => {
  const ds = programDataset([
    chart("global/award-charts/test-air", AIR, "chart", [TA], ["partners"]),
    chart("global/award-charts/silent-air", SILENT_AIR, "chart", [], [{ carriers: [TA] }, "own"]),
    chart("global/award-charts/solo-air", SOLO_AIR, "chart", [], ["partners"]),
  ]);
  const shown = (id: string) => carrierView(ds, id, TODAY).charts.map((c) => [c.chart.name, c.pricing, c.own]);
  assert.deepEqual(shown(TA), [["Test Air award chart", "dynamic", true], ["Silent Air award chart", "chart", false]]);
  assert.deepEqual(shown(TB), [["Silent Air award chart", "chart", true]]);
  assert.deepEqual(shown(TD), [["Solo Air award chart", "no-own-table", true]]);
  assert.deepEqual(shown("global/carriers/tc"), [["Test Air award chart", "chart", true]]);
});

test("an own chart with only partner tables has no recorded table for the airline's own flights; one with a table for them does", () => {
  const partnersOnly = programDataset([chart("global/award-charts/test-air", AIR, "chart", [], ["partners", { carriers: [TB] }])]);
  assert.deepEqual(carrierView(partnersOnly, TA, TODAY).charts.map((c) => [c.pricing, c.own]), [["no-own-table", true]]);
  const ownTable = programDataset([chart("global/award-charts/test-air", AIR, "chart", [], ["partners", "own"])]);
  assert.deepEqual(carrierView(ownTable, TA, TODAY).charts.map((c) => c.pricing), ["chart"]);
});

test("a chart that names an airline its program can't book today is kept apart from the charts that price it", () => {
  const ds = programDataset([chart("global/award-charts/test-air", AIR, "chart", [], [{ carriers: [TD] }]), chart("global/award-charts/silent-air", SILENT_AIR, "chart", [], [{ carriers: [TA] }])]);
  assert.deepEqual(carrierView(ds, TD, TODAY).charts.map((c) => [c.chart.name, c.own, c.bookable]), [["Test Air award chart", false, false]]);
  assert.deepEqual(carrierView(ds, TA, TODAY).charts.map((c) => [c.chart.name, c.own, c.bookable]), [["Test Air award chart", true, true], ["Silent Air award chart", false, true]]);
});

test("a dynamic or unrecorded own chart says so", () => {
  const ds = programDataset([chart("global/award-charts/solo-air", SOLO_AIR, "unknown")]);
  assert.deepEqual(carrierView(ds, TD, TODAY).charts.map((c) => [c.pricing, c.own]), [["unknown", true]]);
  assert.deepEqual(carrierView(programDataset(), TB, TODAY).charts.map((c) => [c.pricing, c.own]), [["dynamic", true]]);
});

test("the airlines index lists every recorded airline by name", () => {
  const list = carriersIndex(programDataset([carrier("te", "Test Airways E", "none")]), TODAY);
  assert.deepEqual(names(list), ["Test Airways A", "Test Airways B", "Test Airways C", "Test Airways D", "Test Airways E"]);
});

const real = loadDataset(join(REPO_ROOT, "data")).dataset;

test("every real airline has a view whose bookable programs are exactly those canBook allows", () => {
  const programs = [...real.entities.values()].filter((e) => e.kind === "program").map((e) => e.id);
  const list = carriersIndex(real, TODAY);
  assert.ok(list.length > 50);
  for (const v of list) {
    const expected = programs.filter((p) => canBook(real, p, v.id, { asOf: TODAY })).sort();
    assert.deepEqual(v.bookableBy.map((p) => p.id).sort(), expected, v.id);
  }
});

test("Asiana is in Star Alliance until Dec 16, 2026 in the real data, and out of it from then", () => {
  const before = carrierView(real, "global/carriers/oz", "2026-12-09");
  assert.equal(before.alliance?.name, "Star Alliance");
  assert.deepEqual(before.alliance?.leaves, day("2026-12-16"));
  assert.ok(before.bookableBy.some((p) => p.id === "global/programs/aeroplan" && p.until?.end === "2026-12-16"));
  const after = carrierView(real, "global/carriers/oz", "2026-12-16");
  assert.equal(after.alliance, null);
  assert.equal(after.left?.name, "Star Alliance");
  assert.equal(after.bookableBy.some((p) => p.id === "global/programs/aeroplan"), false);
});
