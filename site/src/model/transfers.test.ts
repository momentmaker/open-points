import { test } from "node:test";
import assert from "node:assert/strict";
import { BASIC, event, PREMIER } from "./fixtures.js";
import { AIR, BANK, ENDED_TRANSFER, HOTEL_PROGRAM, programDataset, SILENT_AIR, SOLO_AIR, transfer } from "./program-fixtures.js";
import { cardsKey, cardRatio, durationText, opensTo, pairWords, ratioGroups, sharedGate, transferChangeText, transferLines, type TransferLine } from "./transfers.js";

const TODAY = "2026-12-09";

function line(id: string): TransferLine {
  const found = transferLines(programDataset(), TODAY).find((l) => l.id === id);
  if (!found) throw new Error(`no line ${id}`);
  return found;
}

test("a transfer line names both ends, links them and reads its terms", () => {
  const l = line("us/transfers/test-hotel/test-air");
  assert.deepEqual(l.from, { id: HOTEL_PROGRAM, name: "Test Hotel", path: "/programs/test-hotel/" });
  assert.deepEqual(l.to, { id: AIR, name: "Test Air", path: "/programs/test-air/" });
  assert.deepEqual([l.ratio, l.ratioByCard, l.requiresAnyCard, l.status, l.transferTime, l.minimum, l.ended, l.fee, l.fromType], ["3:1", [], null, "active", "2 to 3 weeks", 3000, null, null, "hotel"]);
});

test("a transfer only some cards can make lists those cards, named as their pages name them", () => {
  assert.deepEqual(line("us/transfers/test-points/test-air").requiresAnyCard, [{ id: PREMIER, name: "Test Bank Premier", path: "/cards/test-bank/premier/" }]);
});

test("an empty list of required cards means any card can transfer", () => {
  const ds = programDataset([transfer(BANK, AIR, { requires_any_card: [] })]);
  const l = transferLines(ds, TODAY).find((x) => x.to.id === AIR && x.from.id === BANK)!;
  assert.deepEqual([l.requiresAnyCard, l.cardRuleRecorded, opensTo(l, BASIC)], [null, true, true]);
});

test("a transfer whose card rule isn't recorded says so, and no card is assumed to qualify", () => {
  const ds = programDataset([transfer(BANK, AIR, { requires_any_card: null })]);
  const l = transferLines(ds, TODAY).find((x) => x.to.id === AIR && x.from.id === BANK)!;
  assert.deepEqual([l.requiresAnyCard, l.cardRuleRecorded, opensTo(l, PREMIER), sharedGate([l])], [null, false, false, null]);
});

test("a card rule that stops being recorded isn't worded as opening the transfer to every card", () => {
  const change = { op: "set" as const, path: "/requires_any_card", from: [PREMIER], to: null };
  assert.equal(transferChangeText(programDataset(), change, pairWords("Test Points → Test Air"), TODAY), null);
});

test("per-card ratios are listed per card, next to the default ratio", () => {
  const l = line("us/transfers/test-points/test-hotel");
  assert.equal(l.ratio, "1:1");
  assert.deepEqual(l.ratioByCard, [{ card: { id: BASIC, name: "Test Bank Basic", path: "/cards/test-bank/basic/" }, ratio: "4:3" }]);
  assert.deepEqual(ratioGroups(l), [{ ratio: "4:3", cards: [l.ratioByCard[0].card] }]);
});

test("ratio groups leave out cards whose own ratio is the default", () => {
  const ds = programDataset([transfer(BANK, HOTEL_PROGRAM, { ratio_by_card: { [BASIC]: { from: 4, to: 3 }, [PREMIER]: { from: 1, to: 1 } } })]);
  const l = transferLines(ds, TODAY).find((x) => x.id === "us/transfers/test-points/test-hotel")!;
  assert.equal(l.ratioByCard.length, 2);
  assert.deepEqual(ratioGroups(l).map((g) => [g.ratio, g.cards.map((c) => c.id)]), [["4:3", [BASIC]]]);
});

test("a transfer with no recorded ratio, time or minimum says so with null, never 1:1", () => {
  const l = line(`us/transfers/test-points/${SILENT_AIR.split("/")[2]}`);
  assert.deepEqual([l.ratio, l.transferTime, l.minimum], [null, null, null]);
});

test("an ended transfer carries its status and the date it ended", () => {
  const l = line(ENDED_TRANSFER);
  assert.equal(l.to.id, SOLO_AIR);
  assert.equal(l.status, "ended");
  assert.deepEqual(l.ended, { start: "2026-06-01", end: "2026-06-01" });
});

test("a transfer that hasn't started yet has no line", () => {
  const ds = programDataset([transfer(HOTEL_PROGRAM, SOLO_AIR, {}, [], "2027-01-01")]);
  assert.equal(transferLines(ds, TODAY).some((l) => l.id === "us/transfers/test-hotel/solo-air"), false);
});

test("an announced transfer carries its status and the date it starts", () => {
  const starts = event("2027-01-starts", "2027-01-15", [{ op: "set", path: "/status", from: "announced", to: "active" }], { audience: "all" });
  const ds = programDataset([transfer(HOTEL_PROGRAM, SOLO_AIR, { status: "announced" }, [starts], "2026-12-01")]);
  const l = transferLines(ds, TODAY).find((x) => x.id === "us/transfers/test-hotel/solo-air")!;
  assert.deepEqual([l.status, l.starts, l.ended], ["announced", { start: "2027-01-15", end: "2027-01-15" }, null]);
  assert.equal(transferLines(ds, "2027-01-15").find((x) => x.id === "us/transfers/test-hotel/solo-air")!.status, "active");
});

test("an announced transfer becoming active reads as a start", () => {
  const change = { op: "set" as const, path: "/status", from: "announced", to: "active" };
  assert.equal(transferChangeText(programDataset(), change, pairWords("Test Hotel → Solo Air"), TODAY), "Test Hotel → Solo Air transfers start");
});

test("a card can use a transfer that isn't gated, or is gated to it, at its own ratio", () => {
  const gated = line("us/transfers/test-points/test-air");
  const perCard = line("us/transfers/test-points/test-hotel");
  assert.deepEqual([opensTo(gated, PREMIER), opensTo(gated, BASIC), opensTo(perCard, BASIC)], [true, false, true]);
  assert.deepEqual([cardRatio(perCard, BASIC), cardRatio(perCard, PREMIER)], ["4:3", "1:1"]);
});

test("cards shared by every gated line are reported once; mixed gates aren't shared", () => {
  const gated = line("us/transfers/test-points/test-air");
  const open = line("us/transfers/test-points/test-hotel");
  assert.deepEqual(sharedGate([gated, { ...gated, id: "x" }]), gated.requiresAnyCard);
  assert.equal(sharedGate([gated, open]), null);
  assert.equal(sharedGate([open]), null);
  assert.equal(sharedGate([]), null);
});

test("transfer times read in hours, days or weeks", () => {
  const cases: [number, number, string][] = [
    [0, 0, "Instant"], [0, 48, "Up to 48 hours"], [48, 48, "48 hours"], [5, 5, "5 hours"], [96, 96, "4 days"],
    [0, 720, "Up to 30 days"], [336, 504, "2 to 3 weeks"], [1008, 1344, "6 to 8 weeks"], [24, 72, "1 to 3 days"], [0, 24, "Up to 24 hours"], [12, 36, "12 to 36 hours"],
  ];
  for (const [min, max, text] of cases) assert.equal(durationText({ min_hours: min, max_hours: max }), text, `${min}-${max}`);
  assert.equal(durationText(null), null);
});

test("a transfer fee reads from the data's own fields; none and not recorded stay apart", () => {
  const usd = (amount: number) => ({ amount, currency: "USD" });
  const cases: [unknown, string | null][] = [
    [{ per_points: 10000, amount: usd(600), cap: usd(9900) }, "$6 per 10,000 points, up to $99"],
    [{ per_points: 1000, amount: usd(50), cap: "none" }, "$0.50 per 1,000 points, no cap"],
    [{ per_points: 1000, amount: usd(50), cap: null }, "$0.50 per 1,000 points, cap not recorded"],
    [{ annual: usd(5000) }, "$50 a year"],
    [{ annual: { amount: 5000, currency: "EUR" } }, "50 EUR a year"],
    ["none", "None"],
    [null, null],
  ];
  for (const [fee, text] of cases) {
    const ds = programDataset([transfer(BANK, AIR, { fee })]);
    assert.equal(transferLines(ds, TODAY).find((l) => l.id === "us/transfers/test-points/test-air")?.fee, text, JSON.stringify(fee));
  }
});

test("a set of cards has one key whatever order the cards come in", () => {
  const a = { id: "us/cards/b/a", name: "Z", path: "/a/" };
  const b = { id: "us/cards/b/b", name: "A", path: "/b/" };
  assert.equal(cardsKey([a, b]), cardsKey([b, a]));
});
