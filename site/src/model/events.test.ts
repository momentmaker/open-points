import { test } from "node:test";
import assert from "node:assert/strict";
import { datedEvents, happened, upcoming } from "./events.js";
import { card, cardState, dataset, earnRate, entity, event, fixtureDataset } from "./fixtures.js";

test("events carry their window, kind and audience, sorted by date", () => {
  const events = datedEvents(fixtureDataset({ pendingFee: { not_before: "2026-12-01", not_after: "2026-12-31", cents: 89500 } }));
  const fee = events.find((e) => e.kind === "fee" && !e.exact);
  assert.deepEqual([fee?.start, fee?.end, fee?.exact], ["2026-12-01", "2026-12-31", false]);
  assert.deepEqual(events.map((e) => e.end), [...events.map((e) => e.end)].sort());
});

test("a pending event has neither happened nor is upcoming", () => {
  const [fee] = datedEvents(fixtureDataset({ pendingFee: { not_before: "2026-12-01", not_after: "2026-12-31", cents: 89500 } })).filter((e) => !e.exact);
  assert.equal(happened(fee, "2026-12-09"), false);
  assert.equal(upcoming(fee, "2026-12-09"), false);
});

test("an event describes its change in words", () => {
  const texts = datedEvents(fixtureDataset()).map((e) => e.text);
  assert.deepEqual(texts, ["Welcome offer: 50,000 → 60,000 points", "Annual fee: $550 → $795", "Welcome offer: 60,000 → 125,000 points"]);
});

test("earn changes name the category and the rate", () => {
  const rate = (points: number, category = "dining") => earnRate(category, points, `${points}X on ${category}`);
  const ds = dataset([card("us/cards/test-bank/earner", cardState(), [
    event("a", "2022-01-01", [{ op: "set", path: "/earn/dining", from: rate(3), to: rate(4) }]),
    event("b", "2023-01-01", [{ op: "add", path: "/earn/travel-portal", to: rate(8, "travel-portal") }]),
    event("c", "2024-01-01", [{ op: "remove", path: "/earn/travel-portal", from: rate(8, "travel-portal") }]),
  ])]);
  assert.deepEqual(datedEvents(ds).map((e) => [e.kind, e.text]), [
    ["earn", "Earn on dining: 3x → 4x"],
    ["earn", "Earn on travel portal: 8x added"],
    ["earn", "Earn on travel portal removed"],
  ]);
});

test("a change with no specific wording names the field in words, never raw JSON", () => {
  const ds = dataset([card("us/cards/test-bank/credits", cardState(), [
    event("a", "2022-01-01", [{ op: "set", path: "/credits/travel", from: { amount: 1 }, to: { amount: 2 } }]),
  ])]);
  assert.deepEqual(datedEvents(ds).map((e) => [e.kind, e.text]), [["other", "Credits: travel changed"]]);
});

test("transfer and award-chart events are partner and chart changes", () => {
  const ds = dataset([
    entity("us/transfers/test-points/test-air", { ratio: { from: 1, to: 1 } }, [event("a", "2022-01-01", [{ op: "set", path: "/ratio", from: { from: 1, to: 1 }, to: { from: 1, to: 2 } }])]),
    entity("global/award-charts/test-air", { tables: [] }, [event("b", "2023-01-01", [{ op: "set", path: "/tables", from: [], to: [] }])]),
  ]);
  assert.deepEqual(datedEvents(ds).map((e) => e.kind), ["partner", "chart"]);
});

test("offer, earn, status and name changes without a number to compare still read as words", () => {
  const ds = dataset([card("us/cards/test-bank/words", cardState(), [
    event("a", "2022-01-01", [{ op: "set", path: "/offers/public", from: { tiers: [{ rewards: [{ type: "points", points: 1 }] }] }, to: { tiers: [{ rewards: [{ type: "points", points: 1 }] }], ends: "2022-02-01" } }]),
    event("b", "2022-02-01", [{ op: "set", path: "/earn/dining", from: earnRate("dining", 3, "old"), to: earnRate("dining", 3, "new") }]),
    event("c", "2022-03-01", [{ op: "set", path: "/status", from: "active", to: "closed-to-new" }]),
    event("d", "2022-04-01", [{ op: "set", path: "/name/en", from: "Old Card", to: "Co-Brand Card" }]),
  ])]);
  assert.deepEqual(datedEvents(ds).map((e) => e.text), ["Welcome offer changed", "Earn on dining changed", "Status: active → closed to new", "Name: Old Card → Co-Brand Card"]);
});

test("an offer that changes to one with no points names its reward, and a removed offer is none recorded", () => {
  const certificateOnly = { tiers: [{ rewards: [{ type: "certificate", label: "Free Night Reward" }] }] };
  const ds = dataset([card("us/cards/test-bank/nights", cardState(), [
    event("a", "2022-01-01", [{ op: "set", path: "/offers/public", from: { tiers: [{ rewards: [{ type: "points", points: 60000 }] }] }, to: certificateOnly }]),
    event("b", "2023-01-01", [{ op: "set", path: "/offers", from: { public: { tiers: [{ rewards: [{ type: "points", points: 70000 }] }] } }, to: null }]),
  ])]);
  assert.deepEqual(datedEvents(ds).map((e) => e.text), ["Welcome offer: 60,000 points → Free Night Reward", "Welcome offer: 70,000 points → none recorded"]);
});

test("an event whose window ends today has happened", () => {
  const [fee] = datedEvents(fixtureDataset({ pendingFee: { not_before: "2026-12-01", not_after: "2026-12-09", cents: 89500 } })).filter((e) => !e.exact);
  assert.equal(happened(fee, "2026-12-09"), true);
  assert.equal(upcoming(fee, "2026-12-09"), false);
});

test("events are read once per dataset", () => {
  const ds = fixtureDataset();
  assert.equal(datedEvents(ds), datedEvents(ds));
});
