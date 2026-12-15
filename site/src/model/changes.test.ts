import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { loadDataset } from "../../../src/dataset.js";
import type { TimelineEvent } from "../../../src/replay.js";
import { REPO_ROOT } from "../lib/data.js";
import { board } from "./board.js";
import { BANK, HOTEL_PROGRAM, programDataset, transfer } from "./program-fixtures.js";
import { changeMonths, changesIndex, comingUpView, filterKey } from "./changes.js";
import {
  ALLIANCE, BASIC, baseEntities, boardDataset, card, cardState, carrier, dataset, earnRate, entity, event, fee, offer, PREMIER, pointsReward, withEvents,
} from "./fixtures.js";

const TODAY = "2026-12-09";

const chartTablesEvent = (key: string, effective: TimelineEvent["effective"]) =>
  event(key, effective, [{ op: "set", path: "/tables", from: [], to: [{ zone: "a" }] }], { audience: "all" });

const linksEvent = (key: string, effective: TimelineEvent["effective"]) =>
  event(key, effective, [{ op: "set", path: "/links/official", from: "https://example.com/air", to: "https://example.com/air2" }], { audience: "all" });

function withProgramEvents(base: ReturnType<typeof dataset>, events: TimelineEvent[]) {
  return dataset([...base.entities.values()].map((e) => (e.id === "global/programs/test-air" ? withEvents(e, events) : e)));
}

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

test("the changes page shows at most 50 changes and counts all of them as the month pages do", () => {
  const view = changesIndex(manyChanges(60), TODAY);
  assert.equal(view.days.flatMap((d) => d.items).length, 50);
  assert.equal(view.shown, 50);
  assert.equal(view.counted, 60);
  const board = changesIndex(boardDataset(), TODAY);
  assert.equal(board.counted, board.months.reduce((n, m) => n + m.count, 0));
  assert.equal(board.counted, 6, "the existing-cardholder fee change is listed but not counted");
});

test("the changes page says when the latest change took effect", () => {
  assert.equal(changesIndex(boardDataset(), TODAY).summary,
    "The latest change took effect on Dec 5, 2026: Test Bank Premier: Annual fee: $795 → $895. Below are the 7 most recent, newest first. Since Jan 2021, 6 changes have taken effect for new applicants or everyone; each month's count is below.");
});

test("when the latest change is known only to the month, the changes page gives its window, not its last day", () => {
  const ds = dataset([...baseEntities(), withEvents(card(PREMIER, cardState()), [
    event("fee", "2026-11", [{ op: "set", path: "/annual_fee", from: fee(55000), to: fee(65000) }]),
  ])]);
  const view = changesIndex(ds, TODAY);
  assert.match(view.summary, /^The latest change took effect between Nov 1, 2026 and Nov 30, 2026: Test Bank Premier: Annual fee: \$550 → \$650\./);
});

test("the changes page has nothing to say but that when nothing is recorded", () => {
  assert.equal(changesIndex(dataset(baseEntities()), TODAY).summary, "No change is recorded yet.");
});

test("the board's list is the head of the changes page even when a window and a day end together", () => {
  const windowed = event("offer-window", { not_before: "2026-12-01", not_after: "2026-12-05" }, [
    { op: "set", path: "/earn/dining", from: (cardState().earn as Record<string, object>).dining, to: earnRate("dining", 4, "4X") },
  ]);
  const ds = dataset([...boardDataset().entities.values()].map((e) => (e.id === PREMIER ? withEvents(e, [windowed]) : e)));
  const head = changesIndex(ds, TODAY).days.flatMap((d) => d.items);
  const b = board(ds, TODAY, TODAY, null);
  assert.deepEqual(head.slice(0, b.whatChanged.length), b.whatChanged);
  assert.deepEqual(head.slice(0, 2).map((i) => [i.start, i.end]), [["2026-12-05", "2026-12-05"], ["2026-12-01", "2026-12-05"]]);
});

test("the changes page leaves out first recordings, wide windows and changes it can't put in words", () => {
  const ds = withProgramEvents(boardDataset(), [linksEvent("2026-12-links", "2026-12-04")]);
  const texts = changesIndex(ds, TODAY).days.flatMap((d) => d.items.map((i) => i.text));
  assert.ok(!texts.some((t) => t.includes("Test Alliance")), "the alliance's completed member list is a first recording");
  assert.ok(!texts.some((t) => t.includes("Test Points → Test Air")), "a transfer's first per-card ratio is a first recording");
  assert.ok(!texts.some((t) => t.includes("$595")), "the closed card's 2024–2026 fee window is too wide");
  assert.ok(!texts.some((t) => t.startsWith("Test Air")), "a program's link changed, with no words for it");
});

test("a chart update is listed as one, however many of its tables changed", () => {
  const ds = withChart([
    chartTablesEvent("2026-12-tables", "2026-12-04"),
    event("2026-12-zones", "2026-12-04", [{ op: "set", path: "/zones", from: {}, to: { a: ["US"] } }], { audience: "all" }),
  ]);
  const items = changesIndex(ds, TODAY).days.flatMap((d) => d.items).filter((i) => i.entityId === "global/award-charts/test-air");
  assert.deepEqual(items.map((i) => [i.date, i.kind, i.text, i.path, i.keys]), [
    ["2026-12-04", "chart", "Test Air award chart updated", "/charts/test-air/", ["2026-12-tables", "2026-12-zones"]],
  ]);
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

test("there is a month for each month with a listable change, and prev and next skip the months without", () => {
  const months = changeMonths(boardDataset(), TODAY);
  assert.deepEqual(months.map((m) => [m.prev, m.month, m.next]), [
    [null, "2021-01", "2024-03"],
    ["2021-01", "2024-03", "2025-06"],
    ["2024-03", "2025-06", "2026-10"],
    ["2025-06", "2026-10", "2026-12"],
    ["2026-10", "2026-12", null],
  ]);
});

test("today's month has a page even when nothing is recorded in it yet", () => {
  const months = changeMonths(boardDataset(), "2027-01-20");
  const january = months.at(-1)!;
  assert.deepEqual([january.prev, january.month, january.next], ["2026-12", "2027-01", null]);
  assert.deepEqual(january.days, []);
  assert.deepEqual(january.also, []);
  assert.equal(january.counts.total, 0);
  assert.equal(january.lastChanged, null);
});

test("a month lists every listable change whose window ends in it, existing-cardholder changes labeled", () => {
  const december = changeMonths(boardDataset(), TODAY).at(-1)!;
  assert.deepEqual(december.days.flatMap((d) => d.items.map((i) => i.text)), [
    "Test Bank Premier: Annual fee: $795 → $895",
    "Test Bank Premier: Annual fee: $550 → $999 (existing cardholders)",
    "Test Bank Hotel: Welcome offer: 100,000 points → 130,000 points + Free Night Reward",
  ]);
  assert.equal(december.lastChanged, "2026-12-05");
  assert.equal(december.existing, 1);
});

test("today's month counts the same changes as the home board", () => {
  const ds = withChart([chartTablesEvent("2026-12-tables", "2026-12-04")]);
  const december = changeMonths(ds, TODAY).at(-1)!;
  assert.deepEqual(december.counts, board(ds, TODAY, TODAY, null).changesThisMonth);
  assert.equal(december.counts.total, 3);
});

test("a month names what changed without words, so its count can be traced", () => {
  const ds = withProgramEvents(boardDataset(), [linksEvent("2026-12-links", "2026-12-04")]);
  const december = changeMonths(ds, TODAY).at(-1)!;
  assert.deepEqual(december.also.map((i) => [i.date, i.text, i.path]), [["2026-12-04", "Test Air", "/programs/test-air/"]]);
  assert.equal(december.lastChanged, "2026-12-05");
});

const countedOnPage = (m: ReturnType<typeof changeMonths>[number]) =>
  [...m.days.flatMap((d) => d.items), ...m.also].filter((i) => i.audience !== "existing").reduce((n, i) => n + i.keys.length, 0);

test("a month's count is exactly the changes it lists for everyone and new applicants, worded or not", () => {
  const ds = withProgramEvents(withChart([chartTablesEvent("2026-12-tables", "2026-12-04")]), [linksEvent("2026-12-links", "2026-12-04")]);
  for (const m of changeMonths(ds, TODAY)) assert.equal(countedOnPage(m), m.counts.total, m.month);
});

test("over the real dataset, today's month counts the same changes as the home board", () => {
  const real = loadDataset(join(REPO_ROOT, "data")).dataset;
  const months = changeMonths(real, TODAY);
  assert.deepEqual(months.at(-1)?.counts, board(real, TODAY, TODAY, null).changesThisMonth);
  for (const m of months) assert.equal(countedOnPage(m), m.counts.total, m.month);
});

test("the changes page links every month page with its count", () => {
  const view = changesIndex(boardDataset(), TODAY);
  assert.deepEqual(view.months, [
    { month: "2021-01", count: 1 },
    { month: "2024-03", count: 1 },
    { month: "2025-06", count: 1 },
    { month: "2026-10", count: 1 },
    { month: "2026-12", count: 2 },
  ]);
});

test("coming up lists every upcoming event and offer end date with a countdown, grouped by month", () => {
  const view = comingUpView(boardDataset(), TODAY);
  assert.deepEqual(view.months.map((m) => [m.month, m.items.map((i) => [i.date, i.days, i.text])]), [
    ["2026-12", [["2026-12-16", 7, "Test Airways B leaves Test Alliance"]]],
    ["2027-01", [["2027-01-13", 35, "Test Bank Hotel offer ends"]]],
  ]);
  assert.deepEqual([view.events, view.offerEnds], [1, 1]);
  assert.equal(view.next?.text, "Test Airways B leaves Test Alliance");
  assert.equal(view.summary, "Next: Test Airways B leaves Test Alliance, on Dec 16, 2026, in 7 days. In all, 1 dated change and 1 offer end date are ahead.");
});

test("coming up says nothing is scheduled only when nothing at all is", () => {
  assert.equal(comingUpView(dataset(baseEntities()), TODAY).summary, "Nothing is scheduled: no dated change or offer end date is ahead as of Dec 9, 2026.");
  const onlyUnworded = withProgramEvents(dataset(baseEntities()), [linksEvent("2027-02-links", "2027-02-10")]);
  assert.equal(comingUpView(onlyUnworded, TODAY).summary, "No dated change we can describe or offer end date is ahead, but 1 change is scheduled; it's listed below.");
});

test("coming up isn't cut to the board's six", () => {
  const ends = Array.from({ length: 8 }, (_, i) =>
    card(`us/cards/test-bank/c${i}`, cardState({ name: { en: `C${i}` }, offers: { public: offer([pointsReward(1000)], 1, 1, { ends: `2027-03-0${i + 1}` }) } })),
  );
  const view = comingUpView(dataset([...baseEntities(), ...ends]), TODAY);
  assert.equal(view.months.flatMap((m) => m.items).length, 8);
});

test("coming up keeps a window as a window, lists chart updates and names scheduled changes it can't put in words", () => {
  const ds = withProgramEvents(withChart([chartTablesEvent("2027-01-tables", "2027-01-05")]), [linksEvent("2027-02-links", "2027-02-10")]);
  const late = dataset([...ds.entities.values()].map((e) => (e.id === ALLIANCE ? withEvents(e, [
    event("2027-03-ta-exit", { not_before: "2027-03-01", not_after: "2027-03-31" }, [{ op: "set", path: "/members", from: { ta: true }, to: {} }], { audience: "all" }),
  ]) : e)));
  const view = comingUpView(late, TODAY);
  const march = view.months.find((m) => m.month === "2027-03")!.items[0];
  assert.deepEqual([march.start, march.end, march.exact, march.by, march.days], ["2027-03-01", "2027-03-31", false, false, daysTo("2027-03-01")]);
  assert.deepEqual(view.months.find((m) => m.month === "2027-01")!.items.map((i) => [i.date, i.days, i.text]), [
    ["2027-01-05", 27, "Test Air award chart updated"],
    ["2027-01-13", 35, "Test Bank Hotel offer ends"],
  ]);
  assert.deepEqual(view.also.map((i) => [i.date, i.days, i.text]), [["2027-02-10", daysTo("2027-02-10"), "Test Air"]]);
});

test("coming up dates a window wider than a month by its end, since the start says little", () => {
  const wide = dataset([...boardDataset().entities.values()].map((e) => (e.id === ALLIANCE ? withEvents(e, [
    event("2027-ta-exit", { not_before: "2027-01-01", not_after: "2027-06-30" }, [{ op: "set", path: "/members", from: { ta: true, tb: true }, to: { tb: true } }], { audience: "all" }),
  ]) : e)));
  const view = comingUpView(wide, TODAY);
  const item = view.months.flatMap((m) => m.items).find((i) => i.text === "Test Airways A leaves Test Alliance")!;
  assert.deepEqual([item.by, item.date, item.days], [true, "2027-06-30", daysTo("2027-06-30")]);
  assert.ok(view.months.find((m) => m.month === "2027-06")!.items.includes(item));
});

test("coming up says by when the next change's window is wider than a month", () => {
  const alliance = entity(ALLIANCE, { members: { ta: true }, members_complete: true, name: { en: "Test Alliance" } }, [
    event("2027-ta-exit", { not_before: "2026-12-20", not_after: "2027-03-31" }, [{ op: "set", path: "/members", from: { ta: true }, to: {} }], { audience: "all" }),
  ]);
  const wide = dataset([...baseEntities(), carrier("ta", "Test Airways A"), alliance]);
  assert.match(comingUpView(wide, TODAY).summary, /^Next: Test Airways A leaves Test Alliance, by Mar 31, 2027 \(date uncertain\), in 112 days at the latest\. In all, 1 dated change is ahead\.$/);
});

const daysTo = (iso: string) => Math.round((Date.parse(iso) - Date.parse(TODAY)) / 86_400_000);

const ALL = { audience: "all" as const };
const FEE_SET = { per_points: 1000, amount: { amount: 60, currency: "USD" }, cap: { amount: 9900, currency: "USD" } };

function transferChanges() {
  const gate = event("2026-11-gate", "2026-11-01", [{ op: "set", path: "/requires_any_card", from: [BASIC], to: [PREMIER] }], ALL);
  const first = event("2026-12-first", "2026-12-03", [
    { op: "set", path: "/annual_cap", from: null, to: 100000 },
    { op: "set", path: "/increment", from: null, to: 1000 },
  ], ALL);
  const ratio = event("2026-10-ratio", "2026-10-01", [{ op: "set", path: "/ratio", from: { from: 1, to: 1 }, to: { from: 2, to: 1 } }], ALL);
  const open = event("2026-09-open", "2026-09-01", [{ op: "set", path: "/requires_any_card", from: [BASIC], to: [] }], ALL);
  const fee = event("2026-08-fee", "2026-08-03", [{ op: "set", path: "/fee", from: "none", to: FEE_SET }], ALL);
  const perCard = event("2026-07-per-card", "2026-07-01", [{ op: "set", path: "/ratio_by_card", from: { [BASIC]: { from: 4, to: 3 } }, to: { [BASIC]: { from: 1, to: 1 } } }], ALL);
  const minimum = event("2026-07-minimum", "2026-07-15", [{ op: "set", path: "/minimum", from: 1000, to: 500 }], ALL);
  return programDataset([
    transfer(BANK, "global/programs/test-air", { requires_any_card: [PREMIER] }, [gate]),
    transfer(BANK, HOTEL_PROGRAM, {}, [first, ratio, open, fee, perCard, minimum]),
  ]);
}

test("transfer changes are put in words on /changes/; first recordings stay off and unworded fields go to what else", () => {
  const ds = transferChanges();
  assert.deepEqual(changesIndex(ds, TODAY).days.flatMap((d) => d.items.map((i) => [i.date, i.text])), [
    ["2026-11-01", "Test Points → Test Air transfers now need one of: Test Bank Premier"],
    ["2026-10-01", "Test Points → Test Hotel: ratio 1:1 → 2:1"],
    ["2026-09-01", "Test Points → Test Hotel transfers no longer need a specific card"],
    ["2026-08-03", "Test Points → Test Hotel: fee None → $0.60 per 1,000 points, up to $99"],
    ["2026-07-01", "Test Points → Test Hotel: per-card ratios changed"],
    ["2026-06-01", "Test Points → Solo Air transfers end"],
  ]);
  const july = changeMonths(ds, TODAY).find((m) => m.month === "2026-07")!;
  assert.deepEqual(july.also.map((i) => i.text), ["Test Points → Test Hotel"]);
  for (const m of changeMonths(ds, TODAY)) assert.equal(countedOnPage(m), m.counts.total, m.month);
});
