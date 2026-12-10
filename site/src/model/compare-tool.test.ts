import { test } from "node:test";
import assert from "node:assert/strict";
import { compareRows, compareSummary, parseCards, rawKeys, type CompareCard } from "./compare-tool.js";

function make(key: string, overrides: Partial<CompareCard> = {}): CompareCard {
  return {
    id: `us/cards/${key}`, key, name: key, path: `/cards/${key}/`, issuer: "Bank", status: "active",
    feeText: "$95", feeKnown: true, offerKnown: true, fxKnown: true, offerText: "60,000 points after $4,000 in 3 months", offerEnds: null, standingText: null,
    fxText: "None", earn: [], credits: [], transfers: [], programName: "Bank Points", ...overrides,
  };
}

const A = make("bank/a");
const B = make("bank/b");
const C = make("bank/c");
const D = make("bank/d");
const ALL = [A, B, C, D];

test("two or three known, distinct cards parse in the order given", () => {
  assert.deepEqual(parseCards(ALL, "bank/b,bank/a"), { cards: [B, A] });
  assert.deepEqual(parseCards(ALL, "bank/a, bank/b ,bank/c"), { cards: [A, B, C] });
});

test("a missing or empty value asks for two cards", () => {
  for (const value of [undefined, "", " , "]) assert.match((parseCards(ALL, value) as { error: string }).error, /two or three/i);
});

test("one card is an error", () => {
  assert.match((parseCards(ALL, "bank/a") as { error: string }).error, /at least two/i);
});

test("four cards are an error", () => {
  assert.match((parseCards(ALL, "bank/a,bank/b,bank/c,bank/d") as { error: string }).error, /at most three/i);
});

test("a duplicate is an error that names the card", () => {
  assert.match((parseCards(ALL, "bank/a,bank/b,bank/a") as { error: string }).error, /bank\/a.*twice/);
});

const errorOf = (value: string) => (parseCards(ALL, value) as { error: string }).error;

test("an unknown card is an error that names what was typed, trimmed", () => {
  assert.equal(errorOf("bank/a, nope/zzz "), `We don't track a card called "nope/zzz". Choose cards from the list.`);
  assert.equal(errorOf("x/y,z/w"), `We don't track cards called "x/y" and "z/w". Choose cards from the list.`);
  assert.equal(errorOf("a/1,b/2,c/3,d/4,e/5"), `We don't track cards called "a/1", "b/2", "c/3" and 2 more. Choose cards from the list.`);
});

test("a long unknown card is cut short in the message", () => {
  const error = errorOf(`bank/a,${"x".repeat(200)}`);
  assert.match(error, /"x{40}…"/);
  assert.ok(error.length < 120, error);
});

test("an unknown card is reported before the count", () => {
  assert.match(errorOf("nope/zzz"), /We don't track a card called "nope\/zzz"/);
});

test("the comparison is announced in one line", () => {
  assert.equal(compareSummary([A, B]), "Comparing 2 cards");
  assert.equal(compareSummary([A, B, C]), "Comparing 3 cards");
});

test("rows match across cards only when every cell is equal", () => {
  const { rows } = compareRows([A, make("bank/b", { feeText: "$550" })]);
  const byLabel = Object.fromEntries(rows.map((r) => [r.label, r]));
  assert.deepEqual(byLabel["Annual fee"], { label: "Annual fee", cells: ["$95", "$550"], same: false });
  assert.equal(byLabel["Foreign transaction fee"].same, true);
  assert.equal(byLabel["Currency"].same, true);
});

test("the welcome offer row carries the standing and the end date on their own lines", () => {
  const rich = make("bank/a", { standingText: "Highest of 3 offers since 2019", offerEnds: "Ends Jan 13, 2027" });
  const row = compareRows([rich, B]).rows.find((r) => r.label === "Welcome offer")!;
  assert.equal(row.cells[0], "60,000 points after $4,000 in 3 months\nHighest of 3 offers since 2019\nEnds Jan 13, 2027");
  assert.equal(row.cells[1], "60,000 points after $4,000 in 3 months");
  assert.equal(row.same, false);
});

test("a card with no offer says so instead of leaving the cell empty", () => {
  const row = compareRows([make("bank/a", { offerText: null }), B]).rows.find((r) => r.label === "Welcome offer")!;
  assert.equal(row.cells[0], "None recorded");
});

const rate = (category: string, label: string, text: string) => ({ category, label, text });
const earnRowsOf = (cards: CompareCard[]) => compareRows(cards).rows.filter((r) => r.label.startsWith("Earn"));

test("a category one card lacks says the card has no separate rate and states its everything-else rate", () => {
  const a = make("bank/a", { earn: [rate("dining", "Dining", "3 points per $1"), rate("other", "Everything else", "1 point per $1")] });
  const b = make("bank/b", { earn: [rate("other", "Everything else", "2 points per $1")] });
  const dining = earnRowsOf([a, b]).find((r) => r.label === "Earn: Dining")!;
  assert.deepEqual([dining.cells, dining.same], [["3 points per $1", "No separate rate; everything else earns 2 points per $1"], false]);
});

test("a card with earn data but no everything-else rate says no separate rate recorded", () => {
  const a = make("bank/a", { earn: [rate("dining", "Dining", "3 points per $1")] });
  const b = make("bank/b", { earn: [rate("travel", "Travel", "5 points per $1")] });
  const rows = Object.fromEntries(earnRowsOf([a, b]).map((r) => [r.label, r.cells]));
  assert.deepEqual(rows["Earn: Dining"], ["3 points per $1", "No separate rate recorded"]);
  assert.deepEqual(rows["Earn: Travel"], ["No separate rate recorded", "5 points per $1"]);
});

test("a card with no earn data at all says Not recorded", () => {
  const a = make("bank/a", { earn: [rate("dining", "Dining", "3 points per $1")] });
  assert.deepEqual(earnRowsOf([a, B])[0].cells, ["3 points per $1", "Not recorded"]);
});

test("the everything-else row comes last among the earn rows", () => {
  const a = make("bank/a", { earn: [rate("other", "Everything else", "1 point per $1"), rate("dining", "Dining", "3 points per $1")] });
  const b = make("bank/b", { earn: [rate("other", "Everything else", "1 point per $1"), rate("travel", "Travel", "5 points per $1")] });
  assert.deepEqual(earnRowsOf([a, b]).map((r) => r.label), ["Earn: Dining", "Earn: Travel", "Earn: Everything else"]);
  assert.equal(earnRowsOf([a, b]).at(-1)!.same, true);
});

test("cards with no earn at all still get one earn row saying Not recorded, and it isn't a match", () => {
  const row = compareRows([A, B]).rows.find((r) => r.label === "Earn")!;
  assert.deepEqual([row.cells, row.same], [["Not recorded", "Not recorded"], false]);
});

test("two cards with the same derived no-separate-rate text do match", () => {
  const a = make("bank/a", { earn: [rate("other", "Everything else", "2 points per $1")] });
  const b = make("bank/b", { earn: [rate("other", "Everything else", "2 points per $1")] });
  const c = make("bank/c", { earn: [rate("dining", "Dining", "3 points per $1"), rate("other", "Everything else", "2 points per $1")] });
  assert.equal(earnRowsOf([a, b]).every((r) => r.same), true);
  assert.equal(earnRowsOf([a, c]).find((r) => r.label === "Earn: Dining")!.same, false);
});

test("unknown values never count as matching, whatever their wording", () => {
  const none = { offerText: "None recorded", offerKnown: false };
  const ended = { offerText: "Ended Dec 1, 2026", offerKnown: false };
  const offerRow = (x: Partial<CompareCard>, y: Partial<CompareCard>) => compareRows([make("bank/a", x), make("bank/b", y)]).rows.find((r) => r.label === "Welcome offer")!;
  assert.equal(offerRow(none, none).same, false);
  assert.equal(offerRow(ended, ended).same, false);
  assert.equal(offerRow({}, {}).same, true);
  const fee = compareRows([make("bank/a", { feeText: "Not recorded", feeKnown: false }), make("bank/b", { feeText: "Not recorded", feeKnown: false })]).rows[0];
  assert.equal(fee.same, false);
  const fx = compareRows([make("bank/a", { fxText: "Not recorded", fxKnown: false }), make("bank/b", { fxText: "Not recorded", fxKnown: false })]).rows.find((r) => r.label === "Foreign transaction fee")!;
  assert.equal(fx.same, false);
});

test("raw keys split the way parseCards reads them", () => {
  assert.deepEqual(rawKeys(" a/b, ,c/d"), ["a/b", "c/d"]);
  assert.deepEqual(rawKeys(undefined), []);
  assert.deepEqual(rawKeys(","), []);
});

test("credits say Not recorded when unrecorded, None when recorded as none, and list each credit", () => {
  const listed = make("bank/a", { credits: [{ label: "Travel credit", text: "$300 a year" }, { label: "Lounge", text: "$10 a month" }] });
  const none = make("bank/b", { credits: [] });
  const unknown = make("bank/c", { credits: null });
  const row = compareRows([listed, none, unknown]).rows.find((r) => r.label === "Credits")!;
  assert.deepEqual(row.cells, ["Travel credit: $300 a year\nLounge: $10 a month", "None", "Not recorded"]);
  assert.equal(row.same, false);
});

test("two cards that both lack a value don't count as matching", () => {
  const row = compareRows([make("bank/a", { credits: null }), make("bank/b", { credits: null })]).rows.find((r) => r.label === "Credits")!;
  assert.deepEqual(row.cells, ["Not recorded", "Not recorded"]);
  assert.equal(row.same, false);
});

test("the currency row names each card's program", () => {
  const row = compareRows([A, make("bank/b", { programName: "Other Points" })]).rows.find((r) => r.label === "Currency")!;
  assert.deepEqual([row.cells, row.same], [["Bank Points", "Other Points"], false]);
});

const t = (program: string, ratio: string | null) => ({ program, name: program.toUpperCase(), path: `/programs/${program}/`, ratio });

test("shared partners come first with their ratio, then each card's own", () => {
  const a = make("bank/a", { name: "Card A", transfers: [t("hy", "1:1"), t("aa", "1:1")] });
  const b = make("bank/b", { name: "Card B", transfers: [t("hy", "1:1"), t("ba", "1:1")] });
  const { sharedPartners, onlyIn } = compareRows([a, b]);
  assert.deepEqual(sharedPartners, ["HY (1:1)"]);
  assert.deepEqual(onlyIn, { "bank/a": ["AA (1:1)"], "bank/b": ["BA (1:1)"] });
});

test("a shared partner with different ratios shows each card's ratio", () => {
  const a = make("bank/a", { name: "Card A", transfers: [t("hy", "1:1")] });
  const b = make("bank/b", { name: "Card B", transfers: [t("hy", "1:2")] });
  assert.deepEqual(compareRows([a, b]).sharedPartners, ["HY (Card A 1:1; Card B 1:2)"]);
});

test("an unrecorded ratio is said, never shown as 1:1", () => {
  const a = make("bank/a", { name: "Card A", transfers: [t("hy", null)] });
  const b = make("bank/b", { name: "Card B", transfers: [t("hy", null), t("zz", null)] });
  const { sharedPartners, onlyIn } = compareRows([a, b]);
  assert.deepEqual(sharedPartners, ["HY (ratio not recorded)"]);
  assert.deepEqual(onlyIn["bank/b"], ["ZZ (ratio not recorded)"]);
});

test("a card with no partners has an empty own list, and nothing is shared with it", () => {
  const a = make("bank/a", { transfers: [t("hy", "1:1")] });
  const { sharedPartners, onlyIn } = compareRows([a, B]);
  assert.deepEqual(sharedPartners, []);
  assert.deepEqual(onlyIn, { "bank/a": ["HY (1:1)"], "bank/b": [] });
});

test("three cards share only what all three have", () => {
  const cards = [make("bank/a", { transfers: [t("hy", "1:1"), t("aa", "1:1")] }), make("bank/b", { transfers: [t("hy", "1:1"), t("aa", "1:1")] }), make("bank/c", { transfers: [t("hy", "1:1")] })];
  const { sharedPartners, onlyIn } = compareRows(cards);
  assert.deepEqual(sharedPartners, ["HY (1:1)"]);
  assert.deepEqual(onlyIn["bank/a"], ["AA (1:1)"]);
});
