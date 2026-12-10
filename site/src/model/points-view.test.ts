import { test } from "node:test";
import assert from "node:assert/strict";
import { AIR, BANK, programDataset, transfer } from "./program-fixtures.js";
import { pointsIndex } from "./points-index.js";
import { parseFilter, resultsView, type Line } from "./points-view.js";

const TODAY = "2026-12-10";
const index = pointsIndex(programDataset(), TODAY);
const text = (line: Line) => line.map((p) => (typeof p === "string" ? p : p.text)).join("");
const view = (from: string, filter = {}) => {
  const [kind, id] = from.includes("/") ? ["card", from] : ["program", from];
  return resultsView(index, { kind, id } as never, filter);
};
const rowOf = (from: string, program: string, filter = {}) => view(from, filter).rows.find((r) => r.program.name === program)!;

test("a filter is read from an airline's code, its name in any case, or an alliance's code", () => {
  assert.deepEqual(parseFilter(index, { carrier: "tc", alliance: "test-alliance" }), { filter: { carrier: "tc", alliance: "test-alliance" }, errors: [] });
  assert.deepEqual(parseFilter(index, { carrier: " test airways c " }).filter, { carrier: "tc" });
  assert.deepEqual(parseFilter(index, {}), { filter: {}, errors: [] });
  assert.deepEqual(parseFilter(index, { carrier: "", alliance: "" }), { filter: {}, errors: [] });
});

test("an unknown airline or alliance is a message naming it, and the filter drops it", () => {
  const bad = parseFilter(index, { carrier: "zz", alliance: "nope" });
  assert.deepEqual(bad.filter, {});
  assert.equal(bad.errors.length, 2);
  assert.match(bad.errors[0]!, /"nope"/);
  assert.match(bad.errors[1]!, /"zz"/);
});

test("a card's first row is its own program with no transfer needed", () => {
  const first = view("test-bank/premier").rows[0]!;
  assert.deepEqual([first.program.name, first.hops, text(first.ratio[0]!)], ["Test Points", 0, "No transfer needed"]);
});

test("a card source resolves its ratio and shows no gate notes", () => {
  const hotel = rowOf("test-bank/basic", "Test Hotel");
  assert.deepEqual(hotel.ratio.map(text), ["4:3"]);
  assert.deepEqual(rowOf("test-bank/premier", "Test Air").ratio.map(text), ["1:1"]);
});

test("a program source says which cards a gated transfer is for, and which cards get a different ratio", () => {
  assert.deepEqual(rowOf("test-points", "Test Air").ratio.map(text), ["1:1", "Only from these of the cards we track: Test Bank Premier"]);
  assert.deepEqual(rowOf("test-points", "Test Hotel").ratio.map(text), ["1:1", "4:3 with Test Bank Basic"]);
});

test("a ratio nobody recorded says so", () => {
  const silent = rowOf("test-points", "Silent Air");
  assert.deepEqual([text(silent.ratio[0]!), silent.time, silent.minimum, silent.fee], ["Not recorded", "Not recorded", "Not recorded", "Not recorded"]);
});

test("an unrecorded card rule is stated, never shown as open to all", () => {
  const unrecorded = pointsIndex(programDataset([transfer(BANK, AIR, { requires_any_card: null })]), TODAY);
  const row = resultsView(unrecorded, { kind: "program", id: "test-points" }, {}).rows.find((r) => r.program.name === "Test Air")!;
  assert.deepEqual(row.ratio.map(text), ["1:1", "Which cards can transfer isn't recorded"]);
});

test("each program's airlines come in groups, with an unrecorded partner list worded as such", () => {
  const air = rowOf("test-points", "Test Air");
  assert.deepEqual(air.airlines.map((g) => [g.label, g.items.map((i) => i.name), g.missing]), [
    ["Own airline", ["Test Airways A"], null],
    ["Test Alliance airlines", ["Test Airways B"], null],
    ["Partners outside Test Alliance", ["Test Airways C"], null],
  ]);
  const silent = rowOf("test-points", "Silent Air");
  assert.deepEqual(silent.airlines.at(-1), { label: "Partners outside Test Alliance", items: [], missing: "not recorded" });
  assert.deepEqual(rowOf("test-points", "Test Hotel").airlines, []);
});

test("an airline program with a recorded empty partner list says none recorded", () => {
  const solo = pointsIndex(programDataset([transfer(BANK, "global/programs/solo-air", {})]), TODAY);
  const row = resultsView(solo, { kind: "program", id: "test-points" }, {}).rows.find((r) => r.program.name === "Solo Air")!;
  assert.deepEqual(row.airlines.at(-1), { label: "Partner airlines", items: [], missing: "none recorded" });
});

test("a closed card is flagged and still lists its transfers", () => {
  const v = view("test-bank/closed");
  assert.match(text(v.intro[0]!), /Test Bank Closed/);
  assert.ok(v.intro.map(text).includes("No longer open to new applicants. Its points still transfer as below."));
  assert.equal(v.rows.length, 3);
});

test("with a filter that matches nothing the answer says so, and names programs it can't rule out", () => {
  const none = view("test-points", { carrier: "td" });
  assert.deepEqual([none.rows.length, none.empty], [0, "No program here is known to reach Test Airways D."]);
  const maybe = view("test-points", { carrier: "tc" });
  assert.equal(maybe.rows.length, 1);
  assert.equal(text(maybe.undetermined!), "These programs don't record their partner airlines, so we can't say whether they reach Test Airways C: Silent Air");
});

test("a program with no recorded transfers says so instead of showing nothing", () => {
  assert.equal(view("solo-air").empty, "No transfers out of Solo Air are recorded.");
});
