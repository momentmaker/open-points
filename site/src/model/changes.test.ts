import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { loadDataset } from "../../../src/dataset.js";
import type { TimelineEvent } from "../../../src/replay.js";
import { REPO_ROOT } from "../lib/data.js";
import { board } from "./board.js";
import { changeMonths, changesIndex, comingUpView, filterKey } from "./changes.js";
import {
  ALLIANCE, baseEntities, boardDataset, card, cardState, dataset, earnRate, entity, event, fee, offer, PREMIER, pointsReward, withEvents,
} from "./fixtures.js";

const TODAY = "2026-12-09";

const chartTablesEvent = (key: string, effective: TimelineEvent["effective"]) =>
  event(key, effective, [{ op: "set", path: "/tables", from: [], to: [{ zone: "a" }] }], { audience: "all" });

function withChart(events: TimelineEvent[]) {
  const chart = entity("global/award-charts/test-air", { program: "global/programs/test-air", tables: [] }, events);
  return dataset([...boardDataset().entities.values(), chart]);
}

function manyChanges(n: number) {
  const events = Array.from({ length: n }, (_, i) => {
    const day = String((i % 28) + 1).padStart(2, "0");
    const month = String(Math.floor(i / 28) + 1).padStart(2, "0");
    return event(`fee-${i}`, `2025-${month}-${day}`, [{ op: "set", path: "/annual_fee", from: fee(50000 + i * 100), to: fee(50100 + i * 100) }]);
  });
  return dataset([...baseEntities(), withEvents(card(PREMIER, cardState()), events)]);
}

test("the changes page lists the latest listable changes newest first, the board's list being its head", () => {
  const view = changesIndex(boardDataset(), TODAY);
  const items = view.days.flatMap((d) => d.items);
  const b = board(boardDataset(), TODAY, TODAY, null);
  assert.deepEqual(items.slice(0, b.whatChanged.length), b.whatChanged);
  assert.deepEqual(items.map((i) => i.date), ["2026-12-05", "2026-12-03", "2026-12-02", "2026-10-01", "2025-06-23", "2024-03-01", "2021-01-01"]);
});

test("the changes page shows at most 50 changes and says how many there are in all", () => {
  const view = changesIndex(manyChanges(60), TODAY);
  assert.equal(view.days.flatMap((d) => d.items).length, 50);
  assert.equal(view.shown, 50);
  assert.equal(view.total, 60);
});

test("the changes page leaves out first recordings, wide windows and changes it can't put in words", () => {
  const ds = withChart([chartTablesEvent("2026-12-tables", "2026-12-04")]);
  const texts = changesIndex(ds, TODAY).days.flatMap((d) => d.items.map((i) => i.text));
  assert.ok(!texts.some((t) => t.includes("Test Alliance")), "the alliance's completed member list is a first recording");
  assert.ok(!texts.some((t) => t.includes("Test Points → Test Air")), "a transfer's first per-card ratio is a first recording");
  assert.ok(!texts.some((t) => t.includes("$595")), "the closed card's 2024–2026 fee window is too wide");
  assert.ok(!texts.some((t) => t.includes("award chart")), "a chart's tables changed, with no words for it");
});

test("changes are grouped by date, newest first, with a window kept as its own group", () => {
  const windowed = event("offer-window", { not_before: "2026-12-01", not_after: "2026-12-05" }, [
    { op: "set", path: "/earn/dining", from: (cardState().earn as Record<string, object>).dining, to: earnRate("dining", 4, "4X") },
  ]);
  const ds = dataset([...boardDataset().entities.values()].map((e) => (e.id === PREMIER ? withEvents(e, [windowed]) : e)));
  const days = changesIndex(ds, TODAY).days.slice(0, 3);
  assert.deepEqual(days.map((d) => [d.start, d.end, d.exact, d.items.length]), [
    ["2026-12-05", "2026-12-05", true, 1],
    ["2026-12-01", "2026-12-05", false, 1],
    ["2026-12-03", "2026-12-03", true, 1],
  ]);
});

test("each change carries the filter it belongs to", () => {
  assert.deepEqual(["offer", "fee", "earn", "partner", "chart", "other"].map((k) => filterKey(k as Parameters<typeof filterKey>[0])), [
    "offers", "fees", "earn", "partners", "partners", "other",
  ]);
  const view = changesIndex(boardDataset(), TODAY);
  assert.deepEqual(view.filters, [
    { key: "offers", count: 3 },
    { key: "fees", count: 3 },
    { key: "earn", count: 0 },
    { key: "partners", count: 0 },
    { key: "other", count: 1 },
  ]);
});

test("months run from the earliest listable change to today's month, each with prev and next", () => {
  const months = changeMonths(boardDataset(), TODAY);
  assert.equal(months[0].month, "2021-01");
  assert.equal(months.at(-1)?.month, "2026-12");
  assert.equal(months.length, 6 * 12);
  assert.deepEqual([months[0].prev, months[0].next], [null, "2021-02"]);
  assert.deepEqual([months.at(-1)?.prev, months.at(-1)?.next], ["2026-11", null]);
});

test("a month lists every listable change whose window ends in it, existing-cardholder changes labeled", () => {
  const december = changeMonths(boardDataset(), TODAY).at(-1)!;
  assert.deepEqual(december.days.flatMap((d) => d.items.map((i) => i.text)), [
    "Test Bank Premier: Annual fee: $795 → $895",
    "Test Bank Premier: Annual fee: $550 → $999 (existing cardholders)",
    "Test Bank Hotel: Welcome offer: 100,000 → 130,000 points",
  ]);
  assert.equal(december.lastChanged, "2026-12-05");
  assert.equal(december.existing, 1);
});

test("a month with nothing recorded is empty, not an error", () => {
  const march = changeMonths(boardDataset(), TODAY).find((m) => m.month === "2023-03")!;
  assert.deepEqual(march.days, []);
  assert.equal(march.counts.total, 0);
  assert.equal(march.lastChanged, null);
});

test("today's month counts the same changes as the home board", () => {
  const ds = withChart([chartTablesEvent("2026-12-tables", "2026-12-04")]);
  const december = changeMonths(ds, TODAY).at(-1)!;
  assert.deepEqual(december.counts, board(ds, TODAY, TODAY, null).changesThisMonth);
  assert.equal(december.counts.total, 3);
});

test("a month names what changed without words, so its count can be traced", () => {
  const ds = withChart([chartTablesEvent("2026-12-tables", "2026-12-04")]);
  const december = changeMonths(ds, TODAY).at(-1)!;
  assert.deepEqual(december.also.map((i) => [i.date, i.text, i.path]), [["2026-12-04", "Test Air award chart", "/charts/test-air/"]]);
  assert.equal(december.lastChanged, "2026-12-05");
});

test("over the real dataset, today's month counts the same changes as the home board", () => {
  const real = loadDataset(join(REPO_ROOT, "data")).dataset;
  const months = changeMonths(real, TODAY);
  assert.deepEqual(months.at(-1)?.counts, board(real, TODAY, TODAY, null).changesThisMonth);
});

test("the changes page links every month with its count", () => {
  const view = changesIndex(boardDataset(), TODAY);
  assert.equal(view.months.length, 72);
  assert.deepEqual(view.months.at(-1), { month: "2026-12", count: 2 });
  assert.deepEqual(view.months.find((m) => m.month === "2026-10"), { month: "2026-10", count: 1 });
});

test("coming up lists every upcoming event and offer end date with a countdown, grouped by month", () => {
  const view = comingUpView(boardDataset(), TODAY);
  assert.deepEqual(view.months.map((m) => [m.month, m.items.map((i) => [i.date, i.days, i.text])]), [
    ["2026-12", [["2026-12-16", 7, "Test Airways B leaves Test Alliance"]]],
    ["2027-01", [["2027-01-13", 35, "Test Bank Hotel offer ends"]]],
  ]);
  assert.deepEqual([view.events, view.offerEnds], [1, 1]);
  assert.equal(view.next?.text, "Test Airways B leaves Test Alliance");
});

test("coming up isn't cut to the board's six", () => {
  const ends = Array.from({ length: 8 }, (_, i) =>
    card(`us/cards/test-bank/c${i}`, cardState({ name: { en: `C${i}` }, offers: { public: offer([pointsReward(1000)], 1, 1, { ends: `2027-03-0${i + 1}` }) } })),
  );
  const view = comingUpView(dataset([...baseEntities(), ...ends]), TODAY);
  assert.equal(view.months.flatMap((m) => m.items).length, 8);
});

test("coming up keeps a window as a window and names scheduled changes it can't put in words", () => {
  const ds = withChart([chartTablesEvent("2027-01-tables", "2027-01-05")]);
  const late = dataset([...ds.entities.values()].map((e) => (e.id === ALLIANCE ? withEvents(e, [
    event("2027-03-ta-exit", { not_before: "2027-03-01", not_after: "2027-03-31" }, [{ op: "set", path: "/members", from: { ta: true }, to: {} }], { audience: "all" }),
  ]) : e)));
  const view = comingUpView(late, TODAY);
  const march = view.months.find((m) => m.month === "2027-03")!.items[0];
  assert.deepEqual([march.start, march.end, march.exact, march.days], ["2027-03-01", "2027-03-31", false, daysTo("2027-03-01")]);
  assert.deepEqual(view.also.map((i) => [i.date, i.days, i.text]), [["2027-01-05", 27, "Test Air award chart"]]);
});

const daysTo = (iso: string) => Math.round((Date.parse(iso) - Date.parse(TODAY)) / 86_400_000);
