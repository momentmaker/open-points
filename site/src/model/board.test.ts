import { test } from "node:test";
import assert from "node:assert/strict";
import { board } from "./board.js";
import { ALLIANCE, baseEntities, boardDataset, card, cardState, dataset, event, HOTEL, offer, PREMIER, pointsReward } from "./fixtures.js";

const TODAY = "2026-12-09";
const GITHUB = "https://github.com/momentmaker/open-points/blob/main/data/";

test("the bonus index averages current public offers of open cards, points only", () => {
  const b = board(boardDataset(), TODAY, TODAY, null);
  assert.equal(b.bonusIndex?.cards, 2, "the closed card and the card without an offer are left out");
  assert.equal(b.bonusIndex?.average, Math.round((125000 + 130000) / 2));
});

test("the index series has one point per month-end since the earliest offer", () => {
  const b = board(boardDataset(), TODAY, TODAY, null);
  assert.equal(b.bonusIndex?.series[0].month, "2019-01");
  assert.equal(b.bonusIndex?.series.at(-1)?.month, "2026-11");
  assert.equal(b.bonusIndex?.series.length, 8 * 12 - 1);
});

test("each month of the series counts the cards open at that month-end", () => {
  const series = new Map(board(boardDataset(), TODAY, TODAY, null).bonusIndex?.series.map((p) => [p.month, p.average]));
  assert.equal(series.get("2019-01"), (50000 + 200000) / 2, "the hotel card starts in 2020");
  assert.equal(series.get("2024-02"), (60000 + 100000 + 200000) / 3);
  assert.equal(series.get("2024-03"), (60000 + 100000) / 2, "the closed card leaves when it closes");
  assert.equal(series.get("2026-11"), (125000 + 100000) / 2);
});

test("each month of the series says how many cards it averages", () => {
  const counts = new Map(board(boardDataset(), TODAY, TODAY, null).bonusIndex?.series.map((p) => [p.month, p.cards]));
  assert.deepEqual([counts.get("2019-01"), counts.get("2024-02"), counts.get("2024-03")], [2, 3, 2]);
});

test("the index change compares the last month with twelve months before it", () => {
  const b = board(boardDataset(), TODAY, TODAY, null);
  assert.equal(b.bonusIndex?.changePct, 40.6, "112,500 in Nov 2026 against 80,000 in Nov 2025");
  const young = dataset([...baseEntities(), card(PREMIER, cardState())]);
  assert.equal(board(young, "2019-06-15", "2019-06-15", null).bonusIndex?.changePct, null);
});

test("the index agrees with the card pages: an ended offer is left out now and at the month-end after it ends", () => {
  const atMonthEnd = board(boardDataset(), "2027-01-31", "2027-01-31", null);
  assert.equal(atMonthEnd.bonusIndex?.cards, 1);
  assert.equal(atMonthEnd.bonusIndex?.average, 125000);
  const nextMonth = board(boardDataset(), "2027-02-09", "2027-02-09", null);
  assert.deepEqual(nextMonth.bonusIndex?.series.at(-1), { month: "2027-01", average: atMonthEnd.bonusIndex?.average, cards: atMonthEnd.bonusIndex?.cards });
});

test("a multi-tier offer counts its points across every tier", () => {
  const tiered = offer([pointsReward(60000)], 300000, 3);
  (tiered.tiers as object[]).push({ months: 12, rewards: [pointsReward(40000)], spend: { amount: 1000000, currency: "USD" } });
  const ds = dataset([...baseEntities(), card(PREMIER, cardState({ offers: { public: tiered } }))]);
  assert.equal(board(ds, TODAY, TODAY, null).bonusIndex?.average, 100000);
});

test("there is no bonus index when no open card has an offer", () => {
  const ds = dataset([...baseEntities(), card(PREMIER, cardState({ offers: null }))]);
  assert.equal(board(ds, TODAY, TODAY, null).bonusIndex, null);
});

test("changes this month count happened events by kind", () => {
  const b = board(boardDataset(), TODAY, TODAY, null);
  assert.deepEqual(b.changesThisMonth, { total: 2, offers: 1, fees: 1, partnersAndCharts: 0 });
});

test("verified this week is left off when status is unavailable", () => {
  assert.equal(board(boardDataset(), TODAY, TODAY, null).verifiedThisWeek, null);
  const b = board(boardDataset(), TODAY, TODAY, { "us/cards/test-bank/premier": "2026-12-07", "us/cards/test-bank/hotel": "2026-11-20" });
  assert.deepEqual(b.verifiedThisWeek, { verified: 1, watched: 2 });
});

test("coming up lists future events and offer end dates; pending events are in neither list", () => {
  const b = board(boardDataset(), TODAY, TODAY, null);
  assert.deepEqual(b.comingUp.map((c) => [c.date, c.days]), [["2026-12-16", 7], ["2027-01-13", 35]]);
  assert.ok(!b.whatChanged.some((w) => w.date === "2026-12-31"));
  assert.ok(!b.comingUp.some((c) => c.date === "2026-12-01"));
});

test("coming up names the entity and links cards to their page and other entities to their data", () => {
  const b = board(boardDataset(), TODAY, TODAY, null);
  assert.deepEqual(b.comingUp.map((c) => [c.text, c.path]), [
    ["Test Alliance: Members: tb changed", `${GITHUB}${ALLIANCE}.json`],
    ["Test Bank Hotel offer ends", "/cards/test-bank/hotel/"],
  ]);
});

test("an offer that has ended or belongs to a closed card isn't coming up", () => {
  assert.ok(!board(boardDataset(), "2027-01-14", "2027-01-14", null).comingUp.some((c) => c.path === "/cards/test-bank/hotel/"));
  const closed = dataset([...baseEntities(), card(PREMIER, cardState({ status: "closed-to-new", offers: { public: offer([pointsReward(1)], 1, 1, { ends: "2027-01-01" }) } }))]);
  assert.deepEqual(board(closed, TODAY, TODAY, null).comingUp, []);
});

test("what changed lists the latest happened events, newest first", () => {
  const b = board(boardDataset(), TODAY, TODAY, null);
  assert.deepEqual(b.whatChanged.map((w) => [w.date, w.text, w.path]), [
    ["2026-12-05", "Test Bank Premier: Annual fee: $795 → $895", "/cards/test-bank/premier/"],
    ["2026-12-02", "Test Bank Hotel: Welcome offer: 100,000 → 130,000 points", "/cards/test-bank/hotel/"],
    ["2026-10-01", "Test Bank Premier: Welcome offer: 60,000 → 125,000 points", "/cards/test-bank/premier/"],
    ["2025-06-23", "Test Bank Premier: Annual fee: $550 → $795", "/cards/test-bank/premier/"],
    ["2024-03-01", "Test Bank Closed: Status: active → closed to new", "/cards/test-bank/closed/"],
    ["2021-01-01", "Test Bank Premier: Welcome offer: 50,000 → 60,000 points", "/cards/test-bank/premier/"],
  ]);
});

test("offers at their high come first by points, then offers below their usual, open cards only", () => {
  const usualThenLow = [80000, 60000, 80000, 50000];
  const steps = usualThenLow.slice(1).map((points, i) => event(`low-${i}`, `202${i + 2}-01-01`, [
    { op: "set", path: "/offers/public", from: offer([pointsReward(usualThenLow[i])], 1, 1), to: offer([pointsReward(points)], 1, 1) },
  ]));
  const low = card("us/cards/test-bank/low", cardState({ name: { en: "Low" }, offers: { public: offer([pointsReward(80000)], 1, 1) } }), steps);
  const ds = dataset([...boardDataset().entities.values(), low]);
  const b = board(ds, TODAY, TODAY, null);
  assert.deepEqual(b.offersAtHigh.map((o) => [o.id, o.points, o.standing?.kind]), [
    [HOTEL, 130000, "highest"],
    [PREMIER, 125000, "highest"],
    ["us/cards/test-bank/low", 50000, "below-usual"],
  ]);
  assert.deepEqual(b.offersAtHigh[1].series, [50000, 60000, 125000]);
  assert.equal(b.offersAtHigh[1].name, "Test Bank Premier");
  assert.equal(b.offersAtHigh[1].path, "/cards/test-bank/premier/");
});

test("the data date is passed through", () => {
  assert.equal(board(boardDataset(), TODAY, "2026-12-08", null).dataDate, "2026-12-08");
});
