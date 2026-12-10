import { test } from "node:test";
import assert from "node:assert/strict";
import { ALLIANCE, entity, event } from "./fixtures.js";
import { AIR, BANK, programDataset, transfer } from "./program-fixtures.js";
import { pointsIndex } from "./points-index.js";
import { cardOptionLabel, parseFilter, resolveInputs, resultsView, startGroups, type Line } from "./points-view.js";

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
  assert.deepEqual(rowOf("test-points", "Test Air").ratio.map(text), ["1:1", "Of the cards we track, only Test Bank Premier"]);
  assert.deepEqual(rowOf("test-points", "Test Hotel").ratio.map(text), ["1:1", "4:3 with Test Bank Basic"]);
});

test("a ratio nobody recorded says so", () => {
  const silent = rowOf("test-points", "Silent Air");
  assert.deepEqual([text(silent.ratio[0]!), silent.time, silent.minimum, silent.fee], ["Not recorded", "Not recorded", "Not recorded", "Not recorded"]);
});

test("an unrecorded card rule is stated, never shown as open to all", () => {
  const unrecorded = pointsIndex(programDataset([transfer(BANK, AIR, { requires_any_card: null })]), TODAY);
  const row = resultsView(unrecorded, { kind: "program", id: "test-points" }, {}).rows.find((r) => r.program.name === "Test Air")!;
  assert.deepEqual(row.ratio.map(text), ["1:1", "Which cards can transfer: not recorded"]);
});

test("for a card, transfers whose card rule isn't recorded are named under the table, not shown as reachable", () => {
  const unrecorded = pointsIndex(programDataset([transfer(BANK, AIR, { requires_any_card: null })]), TODAY);
  const result = resultsView(unrecorded, { kind: "card", id: "test-bank/premier" }, {});
  assert.equal(result.rows.some((r) => r.program.name === "Test Air"), false);
  assert.equal(result.unrecorded && text(result.unrecorded), "Which cards can transfer: not recorded for Test Air, so it isn't listed for this card.");
  assert.equal(view("test-bank/premier").unrecorded, null);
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

test("a closed card is flagged and lists the transfers recorded for its program", () => {
  const v = view("test-bank/closed");
  assert.match(text(v.intro[0]!), /Test Bank Closed/);
  assert.ok(v.intro.map(text).includes("Closed to new applicants."));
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
  const solo = view("solo-air");
  assert.equal(solo.empty, "We haven't recorded any transfers out of Solo Air.");
  assert.deepEqual(solo.intro, []);
  assert.equal(solo.announce, "We haven't recorded any transfers out of Solo Air.");
});

const statusIndex = (status: string) => {
  const ds = programDataset();
  const card = ds.entities.get("us/cards/test-bank/premier")!;
  (card.json as { initial: { state: Record<string, unknown> } }).initial.state.status = status;
  return pointsIndex(ds, TODAY);
};
const closedLine = (status: string) => resultsView(statusIndex(status), { kind: "card", id: "test-bank/premier" }, {}).intro.map(text).slice(1);

test("each card status is worded as the card page words it, and never claims points still transfer", () => {
  assert.deepEqual(closedLine("active"), []);
  assert.deepEqual(closedLine("closed-to-new"), ["Closed to new applicants.", "These are the transfers recorded for its program."]);
  assert.deepEqual(closedLine("product-change-only"), ["Product change only.", "These are the transfers recorded for its program."]);
  assert.deepEqual(closedLine("discontinued"), ["Discontinued.", "These are the transfers recorded for its program."]);
  for (const status of ["closed-to-new", "product-change-only", "discontinued"]) assert.ok(!closedLine(status).join(" ").includes("still transfer"));
});

test("a card's option label carries its status in the card page's words", () => {
  assert.equal(cardOptionLabel({ name: "X", path: "", program: "p", issuer: "i", issuerName: "I", status: "active" }), "X");
  assert.equal(cardOptionLabel({ name: "X", path: "", program: "p", issuer: "i", issuerName: "I", status: "discontinued" }), "X (discontinued)");
  assert.equal(cardOptionLabel({ name: "X", path: "", program: "p", issuer: "i", issuerName: "I", status: "product-change-only" }), "X (product change only)");
  assert.equal(cardOptionLabel({ name: "X", path: "", program: "p", issuer: "i", issuerName: "I", status: "closed-to-new" }), "X (closed to new applicants)");
});

test("an airline leaving its alliance shows the date beside it", () => {
  const exit = event("exit", "2026-12-16", [{ op: "set", path: "/members", from: { ta: true, tb: true }, to: { ta: true } }], { audience: "all" });
  const alliance = entity(ALLIANCE, { members: { ta: true, tb: true }, members_complete: true, name: { en: "Test Alliance" } }, [exit]);
  const leaving = pointsIndex(programDataset([alliance]), TODAY);
  const row = resultsView(leaving, { kind: "program", id: "test-points" }, {}).rows.find((r) => r.program.name === "Test Air")!;
  assert.deepEqual(row.airlines[1]!.items, [{ name: "Test Airways B", path: "/airlines/tb/", until: "Dec 16, 2026" }]);
  assert.equal(row.airlines[0]!.items[0]!.until, null);
});

test("the starting list holds bank programs, then any other program with transfers out, then cards by issuer", () => {
  const groups = startGroups(index);
  assert.deepEqual(groups.programs.map((g) => [g.label, g.options.map((o) => o.value)]), [["Bank programs", ["test-points"]], ["Other programs with transfers", ["test-hotel"]]]);
  assert.deepEqual(groups.cards.map((g) => [g.issuer, g.options.map((o) => o.value)]), [["Test Bank", ["test-bank/basic", "test-bank/closed", "test-bank/premier"]]]);
});

const resolve = (raw: { from?: string; alliance?: string; carrier?: string }, unknown: string[] = []) => resolveInputs(index, raw, unknown);

test("an empty form gives no message and no source", () => {
  assert.deepEqual(resolve({}), { from: null, filter: {}, messages: [], url: {} });
});

test("a junk, unknown, or wrong-case source is a message beside the form, and the bad value stays in the URL", () => {
  for (const bad of ["nope", "test-bank/nope"]) {
    const r = resolve({ from: bad });
    assert.equal(r.from, null);
    assert.match(r.messages[0]!, new RegExp(`"${bad}"`));
    assert.equal(r.url.from, bad);
  }
  const wrongCase = resolve({ from: "Test-Points" });
  assert.deepEqual([wrongCase.from, wrongCase.messages, wrongCase.url.from], [{ kind: "program", id: "test-points" }, [], "test-points"]);
});

test("a program that isn't a bank still starts a search when it has transfers, and one without says so", () => {
  assert.deepEqual(resolve({ from: "test-hotel" }).from, { kind: "program", id: "test-hotel" });
  assert.equal(resolve({ from: "solo-air" }).from?.id, "solo-air");
});

test("an unknown alliance or airline is a message, kept in the URL, and unknown parameters are named", () => {
  const r = resolve({ from: "test-points", alliance: "nope", carrier: "zz" }, ["x"]);
  assert.deepEqual(r.filter, {});
  assert.deepEqual(r.url, { from: "test-points", alliance: "nope", carrier: "zz" });
  assert.equal(r.messages.length, 3);
  assert.match(r.messages[0]!, /"nope"/);
  assert.match(r.messages[2]!, /Ignoring unknown parameters: x\./);
});

test("the result is announced in one line: how many programs, or why there are none", () => {
  assert.equal(view("test-points").announce, "3 programs reachable");
  assert.equal(view("test-bank/premier").announce, "4 programs reachable");
  assert.equal(view("test-points", { carrier: "td" }).announce, view("test-points", { carrier: "td" }).empty);
});
