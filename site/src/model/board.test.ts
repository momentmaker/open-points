import { test } from "node:test";
import assert from "node:assert/strict";
import type { Entity } from "../../../src/dataset.js";
import type { TimelineEvent } from "../../../src/replay.js";
import { board } from "./board.js";
import {
  ALLIANCE, baseEntities, boardDataset, card, cardState, carrier, dataset, earnRate, entity, event, fee, HOTEL, offer, PREMIER, pointsReward, TRANSFER, upTo, withEvents,
} from "./fixtures.js";

const TODAY = "2026-12-09";
const GITHUB = "https://github.com/momentmaker/open-points/blob/main/data/";

function simpleCard(slug: string, effective: string, points: number, events: TimelineEvent[] = []): Entity {
  return entity(`us/cards/test-bank/${slug}`, cardState({ name: { en: slug }, offers: { public: offer([pointsReward(points)], 1, 1) } }), events, effective);
}

function offerChange(key: string, effective: TimelineEvent["effective"], from: number, to: number): TimelineEvent {
  return event(key, effective, [{ op: "set", path: "/offers/public", from: offer([pointsReward(from)], 1, 1), to: offer([pointsReward(to)], 1, 1) }]);
}

function ceilingChange(key: string, effective: TimelineEvent["effective"], from: number, to: number): TimelineEvent {
  return event(key, effective, [{ op: "set", path: "/offers/public", from: offer([pointsReward(from)], 1, 1), to: upTo(offer([pointsReward(to)], 1, 1)) }]);
}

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

test("the series starts at the first month-end covering at least 80% of today's index cards", () => {
  const ds = dataset([...baseEntities(), simpleCard("old", "2019-01-01", 50000), simpleCard("young-a", "2023-01-01", 60000), simpleCard("young-b", "2023-01-01", 70000)]);
  const series = board(ds, TODAY, TODAY, null).bonusIndex?.series;
  assert.deepEqual(series?.[0], { month: "2023-01", average: 60000, cards: 3 });
});

test("a card whose offer or status is pending at a month-end is left out of that month", () => {
  const ds = dataset([
    ...baseEntities(),
    simpleCard("steady", "2019-01-01", 50000),
    simpleCard("offer-window", "2019-01-01", 80000, [offerChange("offer", { not_before: "2025-01-15", not_after: "2025-03-15" }, 80000, 90000)]),
    simpleCard("status-window", "2019-01-01", 70000, [
      event("status", { not_before: "2025-05-10", not_after: "2025-06-20" }, [{ op: "set", path: "/status", from: "active", to: "closed-to-new" }]),
    ]),
  ]);
  const counts = new Map(board(ds, TODAY, TODAY, null).bonusIndex?.series.map((p) => [p.month, p.cards]));
  assert.deepEqual([counts.get("2024-12"), counts.get("2025-01"), counts.get("2025-03"), counts.get("2025-05")], [3, 2, 3, 2]);
});

test("the index change compares the same cards today and at the month-end a year ago", () => {
  const ten = Array.from({ length: 10 }, (_, i) => simpleCard(`c${i}`, "2024-01-01", 50000, [offerChange("raise", "2026-06-01", 50000, 60000)]));
  const newcomer = simpleCard("newcomer", "2026-03-01", 200000);
  const b = board(dataset([...baseEntities(), ...ten, newcomer]), TODAY, TODAY, null);
  assert.equal(b.bonusIndex?.changePct, 20, "the newcomer isn't in the year-ago point, so it's left out of the change");
  assert.deepEqual(b.bonusIndex?.changeBasis, { since: "2025-11-30", cards: 10 });
});

test("the index change is left off with fewer than 10 cards to compare", () => {
  const nine = Array.from({ length: 9 }, (_, i) => simpleCard(`c${i}`, "2024-01-01", 50000, [offerChange("raise", "2026-06-01", 50000, 60000)]));
  const b = board(dataset([...baseEntities(), ...nine]), TODAY, TODAY, null);
  assert.equal(b.bonusIndex?.changePct, null);
  assert.equal(b.bonusIndex?.changeBasis, null);
  assert.equal(board(boardDataset(), TODAY, TODAY, null).bonusIndex?.changePct, null);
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

test("an up-to offer is left out of the bonus index average", () => {
  const ceiling = simpleCard("ceiling", "2019-01-01", 50000, [ceilingChange("ceiling", "2026-10-01", 50000, 300000)]);
  const b = board(dataset([...boardDataset().entities.values(), ceiling]), TODAY, TODAY, null);
  assert.equal(b.bonusIndex?.cards, 2);
  assert.equal(b.bonusIndex?.average, Math.round((125000 + 130000) / 2));
});

test("an up-to offer is left out of the index series from the month it starts", () => {
  const ceiling = simpleCard("ceiling", "2019-01-01", 50000, [ceilingChange("ceiling", "2026-10-01", 50000, 300000)]);
  const series = new Map(board(dataset([...boardDataset().entities.values(), ceiling]), TODAY, TODAY, null).bonusIndex?.series.map((p) => [p.month, p]));
  assert.deepEqual(series.get("2026-09"), { month: "2026-09", average: Math.round((60000 + 100000 + 50000) / 3), cards: 3 });
  assert.deepEqual(series.get("2026-10"), { month: "2026-10", average: Math.round((125000 + 100000) / 2), cards: 2 });
});

test("the index change leaves out a card whose offer is up to now or was up to a year ago", () => {
  const ten = Array.from({ length: 10 }, (_, i) => simpleCard(`c${i}`, "2024-01-01", 50000, [offerChange("raise", "2026-06-01", 50000, 60000)]));
  const nowUpTo = simpleCard("now-up-to", "2024-01-01", 50000, [ceilingChange("ceiling", "2026-06-01", 50000, 300000)]);
  const thenUpTo = entity("us/cards/test-bank/then-up-to", cardState({ name: { en: "then" }, offers: { public: upTo(offer([pointsReward(300000)], 1, 1)) } }), [
    event("flat", "2026-06-01", [{ op: "set", path: "/offers/public", from: upTo(offer([pointsReward(300000)], 1, 1)), to: offer([pointsReward(20000)], 1, 1) }]),
  ], "2024-01-01");
  const b = board(dataset([...baseEntities(), ...ten, nowUpTo, thenUpTo]), TODAY, TODAY, null);
  assert.equal(b.bonusIndex?.changePct, 20);
  assert.deepEqual(b.bonusIndex?.changeBasis, { since: "2025-11-30", cards: 10 });
});

test("there is no bonus index when no open card has an offer", () => {
  const ds = dataset([...baseEntities(), card(PREMIER, cardState({ offers: null }))]);
  assert.equal(board(ds, TODAY, TODAY, null).bonusIndex, null);
});

test("a card with no record yet as of today is skipped, not an error", () => {
  const ds = dataset([...boardDataset().entities.values(), simpleCard("future", "2027-01-01", 500000)]);
  const b = board(ds, TODAY, TODAY, null);
  assert.equal(b.bonusIndex?.cards, 2);
  assert.ok(!b.offersAtHigh.some((o) => o.id === "us/cards/test-bank/future"));
});

test("changes this month count happened events by kind", () => {
  const b = board(boardDataset(), TODAY, TODAY, null);
  assert.deepEqual(b.changesThisMonth, { total: 2, offers: 1, fees: 1, earn: 0, partnersAndCharts: 0, other: 0 });
});

function onlyThisEvent(e: TimelineEvent, id = PREMIER): ReturnType<typeof dataset> {
  return dataset([...baseEntities(), carrier("ta", "Test Airways A"), withEvents(id === ALLIANCE
    ? entity(ALLIANCE, { members: {}, members_complete: false, name: { en: "Test Alliance" } })
    : card(PREMIER, cardState()), [e])]);
}

const DINING_3 = (cardState().earn as Record<string, object>).dining;

for (const [what, e, id] of [
  ["a first recording (every change set from nothing)", event("first", "2026-12-04", [{ op: "set", path: "/credits", from: null, to: { travel: true } }]), PREMIER],
  ["a completed member list", event("complete", "2026-12-04", [
    { op: "set", path: "/members", from: {}, to: { ta: true } },
    { op: "set", path: "/members_complete", from: false, to: true },
  ], { audience: "all" }), ALLIANCE],
  ["a window wider than one month", event("wide", { not_before: "2024-05-01", not_after: "2026-12-07" }, [{ op: "set", path: "/annual_fee", from: fee(55000), to: fee(59500) }]), PREMIER],
] as const) {
  test(`${what} is neither counted this month nor listed`, () => {
    const b = board(onlyThisEvent(e, id), TODAY, TODAY, null);
    assert.equal(b.changesThisMonth.total, 0);
    assert.deepEqual(b.whatChanged, []);
  });
}

test("an existing-cardholder change is listed but not counted this month", () => {
  const e = event("existing", "2026-12-04", [{ op: "set", path: "/earn/dining", from: DINING_3, to: earnRate("dining", 4, "4X") }], { audience: "existing" });
  const b = board(onlyThisEvent(e), TODAY, TODAY, null);
  assert.equal(b.changesThisMonth.total, 0);
  assert.deepEqual(b.whatChanged.map((w) => w.text), ["Test Bank Premier: Earn on dining: 3x → 4x (existing cardholders)"]);
});

test("changes this month split every kind, so the parts add up to the total", () => {
  const chart = entity("global/award-charts/test-air", { program: "global/programs/test-air", tables: [] }, [
    event("2026-12-tables", "2026-12-04", [{ op: "set", path: "/tables", from: [], to: [{ zone: "a" }] }], { audience: "all" }),
  ]);
  const earner = withEvents(card(PREMIER, cardState()), [event("2026-12-earn", "2026-12-06", [{ op: "set", path: "/earn/dining", from: DINING_3, to: earnRate("dining", 4, "4X") }])]);
  const alliance = entity(ALLIANCE, { members: { ta: true }, members_complete: true, name: { en: "Test Alliance" } }, [
    event("2026-12-join", "2026-12-07", [{ op: "add", path: "/members/tb", to: true }], { audience: "all" }),
  ]);
  const ds = dataset([...baseEntities(), carrier("ta", "Test Airways A"), carrier("tb", "Test Airways B"), chart, earner, alliance]);
  assert.deepEqual(board(ds, TODAY, TODAY, null).changesThisMonth, { total: 3, offers: 0, fees: 0, earn: 1, partnersAndCharts: 2, other: 0 });
});

test("verified this week is left off when status is unavailable", () => {
  assert.equal(board(boardDataset(), TODAY, TODAY, null).verifiedThisWeek, null);
  assert.equal(board(boardDataset(), TODAY, TODAY, {}).verifiedThisWeek, null);
  const b = board(boardDataset(), TODAY, TODAY, { "us/cards/test-bank/premier": "2026-12-07", "us/cards/test-bank/hotel": "2026-11-20" });
  assert.deepEqual(b.verifiedThisWeek, { verified: 1, watched: 2 });
});

test("coming up lists future events and offer end dates; pending events are in neither list", () => {
  const b = board(boardDataset(), TODAY, TODAY, null);
  assert.deepEqual(b.comingUp.map((c) => [c.date, c.days]), [["2026-12-16", 7], ["2027-01-13", 35]]);
  assert.ok(!b.whatChanged.some((w) => w.date === "2026-12-31"));
  assert.ok(!b.comingUp.some((c) => c.date === "2026-12-01"));
});

test("coming up names the change and links entities to their page, or to their data when they have none", () => {
  const b = board(boardDataset(), TODAY, TODAY, null);
  assert.deepEqual(b.comingUp, [
    {
      date: "2026-12-16", start: "2026-12-16", end: "2026-12-16", exact: true, audience: "all", kind: "partner", days: 7, by: false,
      text: "Test Airways B leaves Test Alliance", path: "/alliances/test-alliance/", entityId: ALLIANCE, keys: ["2026-12-tb-exit"],
    },
    {
      date: "2027-01-13", start: "2027-01-13", end: "2027-01-13", exact: true, audience: "new", kind: "offer", days: 35, by: false,
      text: "Test Bank Hotel offer ends", path: "/cards/test-bank/hotel/", entityId: HOTEL, keys: [],
    },
  ]);
});

test("coming up leaves out changes for new applicants to a card that isn't open", () => {
  const b = board(boardDataset(), TODAY, TODAY, null);
  assert.ok(!b.comingUp.some((c) => c.path === "/cards/test-bank/closed/"), "the closed card's fee change on 2027-02-01 is for new applicants");
});

test("an offer that has ended or belongs to a closed card isn't coming up", () => {
  assert.ok(!board(boardDataset(), "2027-01-14", "2027-01-14", null).comingUp.some((c) => c.path === "/cards/test-bank/hotel/"));
  const closed = dataset([...baseEntities(), card(PREMIER, cardState({ status: "closed-to-new", offers: { public: offer([pointsReward(1)], 1, 1, { ends: "2027-01-01" }) } }))]);
  assert.deepEqual(board(closed, TODAY, TODAY, null).comingUp, []);
});

test("what changed lists the latest dated events, newest first, marking existing-cardholder changes", () => {
  const b = board(boardDataset(), TODAY, TODAY, null);
  assert.deepEqual(b.whatChanged.map((w) => [w.date, w.audience, w.text, w.path]), [
    ["2026-12-05", "new", "Test Bank Premier: Annual fee: $795 → $895", "/cards/test-bank/premier/"],
    ["2026-12-03", "existing", "Test Bank Premier: Annual fee: $550 → $999 (existing cardholders)", "/cards/test-bank/premier/"],
    ["2026-12-02", "new", "Test Bank Hotel: Welcome offer: 100,000 points → 130,000 points + Free Night Reward", "/cards/test-bank/hotel/"],
    ["2026-10-01", "new", "Test Bank Premier: Welcome offer: 60,000 → 125,000 points", "/cards/test-bank/premier/"],
    ["2025-06-23", "new", "Test Bank Premier: Annual fee: $550 → $795", "/cards/test-bank/premier/"],
    ["2024-03-01", "new", "Test Bank Closed: Status: active → closed to new", "/cards/test-bank/closed/"],
  ], "first recordings (the alliance's full member list, a transfer's first per-card ratio) and the 2024–2026 fee window are left out");
});

test("what changed keeps a window within one month, with its start and end", () => {
  const ds = dataset([...baseEntities(), simpleCard("windowed", "2019-01-01", 50000, [offerChange("offer", { not_before: "2026-12-01", not_after: "2026-12-07" }, 50000, 70000)])]);
  const [item] = board(ds, TODAY, TODAY, null).whatChanged;
  assert.deepEqual([item.date, item.start, item.end, item.exact], ["2026-12-07", "2026-12-01", "2026-12-07", false]);
});

test("one card's changes of one kind on one date are one item", () => {
  const ds = dataset([...baseEntities(), withEvents(card(PREMIER, cardState()), [
    event("dining", "2026-12-06", [{ op: "set", path: "/earn/dining", from: DINING_3, to: earnRate("dining", 4, "4X") }]),
    event("travel", "2026-12-06", [{ op: "add", path: "/earn/travel", to: earnRate("travel", 8, "8X") }]),
  ])]);
  const b = board(ds, TODAY, TODAY, null);
  assert.deepEqual(b.whatChanged.map((w) => w.text), ["Test Bank Premier: Earn on dining: 3x → 4x; Earn on travel: 8x added"]);
});

test("the lists say who joins and leaves an alliance, when transfers start or end and when a chart is updated, and drop changes they can't put in words", () => {
  const chart = entity("global/award-charts/test-air", { program: "global/programs/test-air", tables: [] }, [
    event("2026-12-tables", "2026-12-04", [{ op: "set", path: "/tables", from: [], to: [{ zone: "a" }] }], { audience: "all" }),
  ]);
  const alliance = entity(ALLIANCE, { members: { ta: true }, members_complete: true, name: { en: "Test Alliance" } }, [
    event("2026-11-join", "2026-11-07", [{ op: "add", path: "/members/tb", to: true }], { audience: "all" }),
  ]);
  const transfers = baseEntities().map((e) => (e.id === TRANSFER ? withEvents(e, [
    event("2026-10-end", "2026-10-01", [{ op: "set", path: "/status", from: "active", to: "ended" }], { audience: "all" }),
    event("2026-12-start", "2026-12-08", [{ op: "set", path: "/status", from: "ended", to: "active" }], { audience: "all" }),
  ]) : e));
  const hotelChart = entity("global/hotel-charts/test-hotels", { program: "global/programs/test-air", categories: [] }, [
    event("2026-12-categories", "2026-12-06", [{ op: "set", path: "/categories", from: [], to: [{ category: 1 }] }], { audience: "all" }),
  ]);
  const programs = transfers.map((e) => (e.id === "global/programs/test-air" ? withEvents(e, [
    event("2026-12-links", "2026-12-07", [{ op: "set", path: "/links/official", from: "https://example.com/air", to: "https://example.com/air2" }], { audience: "all" }),
  ]) : e));
  const ds = dataset([...programs, carrier("ta", "Test Airways A"), carrier("tb", "Test Airways B"), chart, hotelChart, alliance]);
  assert.deepEqual(board(ds, TODAY, TODAY, null).whatChanged.map((w) => [w.text, w.path]), [
    ["Test Points → Test Air transfers start", `${GITHUB}${TRANSFER}.json`],
    ["Test Air hotel chart updated", "/charts/hotels/test-hotels/"],
    ["Test Air award chart updated", "/charts/test-air/"],
    ["Test Airways B joins Test Alliance", "/alliances/test-alliance/"],
    ["Test Points → Test Air transfers end", `${GITHUB}${TRANSFER}.json`],
  ]);
});

test("offers at their high come first by points, then offers below their usual, open cards only", () => {
  const low = simpleCard("low", "2019-01-01", 80000, [offerChange("a", "2022-01-01", 80000, 60000), offerChange("b", "2023-01-01", 60000, 80000), offerChange("c", "2024-01-01", 80000, 50000)]);
  const ds = dataset([...boardDataset().entities.values(), low]);
  const b = board(ds, TODAY, TODAY, null);
  assert.deepEqual(b.offersAtHigh.map((o) => [o.id, o.points, o.standing?.kind]), [
    [HOTEL, 130000, "highest"],
    [PREMIER, 125000, "highest"],
    ["us/cards/test-bank/low", 50000, "below-usual"],
  ]);
  assert.deepEqual(b.offersAtHigh[1].series, [{ points: 50000, upTo: false }, { points: 60000, upTo: false }, { points: 125000, upTo: false }]);
  assert.equal(b.offersAtHigh[1].name, "Test Bank Premier");
  assert.equal(b.offersAtHigh[1].path, "/cards/test-bank/premier/");
});

test("an up-to offer is left off the offers at their high, however high its ceiling", () => {
  const ceiling = simpleCard("ceiling", "2019-01-01", 50000, [ceilingChange("ceiling", "2026-10-01", 50000, 300000)]);
  const b = board(dataset([...boardDataset().entities.values(), ceiling]), TODAY, TODAY, null);
  assert.deepEqual(b.offersAtHigh.map((o) => o.id), [HOTEL, PREMIER]);
});

test("an offer at its high keeps an earlier up-to offer in its sparkline, marked up to", () => {
  const flat = simpleCard("flat", "2019-01-01", 50000, [
    ceilingChange("ceiling", "2024-01-01", 50000, 300000),
    event("flat", "2026-10-01", [{ op: "set", path: "/offers/public", from: upTo(offer([pointsReward(300000)], 1, 1)), to: offer([pointsReward(140000)], 1, 1) }]),
  ]);
  const b = board(dataset([...boardDataset().entities.values(), flat]), TODAY, TODAY, null);
  const row = b.offersAtHigh.find((o) => o.id === "us/cards/test-bank/flat");
  assert.deepEqual(row?.standing, { kind: "highest", count: 2, since: "2019-01-01" });
  assert.deepEqual(row?.series, [{ points: 50000, upTo: false }, { points: 300000, upTo: true }, { points: 140000, upTo: false }]);
});

test("a flat offer that only matches earlier flat offers of the same amount isn't at its high", () => {
  const same = simpleCard("same", "2019-01-01", 85000, [
    ceilingChange("ceiling", "2024-01-01", 85000, 135000),
    event("flat", "2026-05-01", [{ op: "set", path: "/offers/public", from: upTo(offer([pointsReward(135000)], 1, 1)), to: offer([pointsReward(85000)], 1, 1) }]),
  ]);
  const b = board(dataset([...boardDataset().entities.values(), same]), TODAY, TODAY, null);
  assert.ok(!b.offersAtHigh.some((o) => o.id === "us/cards/test-bank/same"));
});

test("an offer at its high says when its points are a tiered total", () => {
  const tiered = offer([pointsReward(60000)], 300000, 3);
  (tiered.tiers as object[]).push({ months: 12, rewards: [pointsReward(40000)], spend: { amount: 1000000, currency: "USD" } });
  const tieredCard = simpleCard("tiered", "2019-01-01", 50000, [event("t", "2024-01-01", [{ op: "set", path: "/offers/public", from: offer([pointsReward(50000)], 1, 1), to: tiered }])]);
  const b = board(dataset([...boardDataset().entities.values(), tieredCard]), TODAY, TODAY, null);
  const upTo = Object.fromEntries(b.offersAtHigh.map((o) => [o.id, o.upTo]));
  assert.deepEqual(upTo, { [HOTEL]: false, [PREMIER]: false, "us/cards/test-bank/tiered": true });
});

test("the data date is passed through", () => {
  assert.equal(board(boardDataset(), TODAY, "2026-12-08", null).dataDate, "2026-12-08");
});
