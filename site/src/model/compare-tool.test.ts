import { test } from "node:test";
import assert from "node:assert/strict";
import { compareRows, parseCards, type CompareCard } from "./compare-tool.js";

function make(key: string, overrides: Partial<CompareCard> = {}): CompareCard {
  return {
    id: `us/cards/${key}`, key, name: key, path: `/cards/${key}/`, issuer: "Bank", status: "active",
    feeText: "$95", offerText: "60,000 points after $4,000 in 3 months", offerEnds: null, standingText: null,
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

test("an unknown card is an error that doesn't echo what was typed", () => {
  const { error } = parseCards(ALL, "bank/a,nope/zzz") as { error: string };
  assert.match(error, /isn't one of the cards we track/);
  assert.doesNotMatch(error, /nope|zzz/);
  assert.match((parseCards(ALL, "x/y,z/w") as { error: string }).error, /2 of the cards/);
});

test("an unknown card is reported before the count", () => {
  assert.match((parseCards(ALL, "nope/zzz") as { error: string }).error, /isn't one of the cards we track/);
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

test("earn rows cover the union of categories, and a card without one says Not recorded", () => {
  const a = make("bank/a", { earn: [{ category: "dining", label: "Dining", text: "3 points per $1" }, { category: "other", label: "Everything else", text: "1 point per $1" }] });
  const b = make("bank/b", { earn: [{ category: "travel", label: "Travel", text: "5 points per $1" }, { category: "other", label: "Everything else", text: "1 point per $1" }] });
  const rows = compareRows([a, b]).rows.filter((r) => r.label.startsWith("Earn: "));
  assert.deepEqual(rows.map((r) => [r.label, r.cells, r.same]), [
    ["Earn: Dining", ["3 points per $1", "Not recorded"], false],
    ["Earn: Everything else", ["1 point per $1", "1 point per $1"], true],
    ["Earn: Travel", ["Not recorded", "5 points per $1"], false],
  ]);
});

test("cards with no earn at all still get one earn row saying Not recorded", () => {
  const row = compareRows([A, B]).rows.find((r) => r.label === "Earn")!;
  assert.deepEqual([row.cells, row.same], [["Not recorded", "Not recorded"], false]);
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
