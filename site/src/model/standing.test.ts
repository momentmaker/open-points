import { test } from "node:test";
import assert from "node:assert/strict";
import { isUpTo, offerHistory, offerPoints, standing } from "./standing.js";
import { fixtureDataset, offer, pointsReward, PREMIER, upTo } from "./fixtures.js";
import type { Timeline } from "../../../src/replay.js";

const on = (date: string, points: number) => ({ start: date, end: date, exact: true, points, upTo: false, extras: [] });
const upToOn = (date: string, points: number) => ({ ...on(date, points), upTo: true });

test("offer points add every points tier and ignore other rewards", () => {
  const offer = { tiers: [
    { spend: { amount: 300000, currency: "USD" }, months: 6, rewards: [{ type: "points", points: 130000, program: "p" }, { type: "certificate", label: "Free Night Reward" }] },
    { spend: { amount: 1000000, currency: "USD" }, months: 12, rewards: [{ type: "points", points: 20000, program: "p" }] },
  ], eligibility_text: null, via: null };
  assert.equal(offerPoints(offer), 150000);
  assert.equal(offerPoints({ tiers: [{ spend: { amount: 1, currency: "USD" }, months: 3, rewards: [{ type: "certificate", label: "x" }] }], eligibility_text: null, via: null }), null);
});

test("the highest recorded offer is named with its basis", () => {
  const s = standing([on("2019-01-01", 50000), on("2021-01-01", 60000), on("2026-10-01", 125000)]);
  assert.deepEqual(s, { kind: "highest", count: 3, since: "2019-01-01" });
});

test("below the usual offer uses the most common value, ties to the more recent", () => {
  const s = standing([on("2019-01-01", 75000), on("2020-01-01", 60000), on("2021-01-01", 75000), on("2022-01-01", 60000), on("2026-01-01", 50000)]);
  assert.deepEqual(s, { kind: "below-usual", usual: 60000, count: 5, since: "2019-01-01" });
});

test("no badge with fewer than two offers", () => {
  assert.equal(standing([on("2026-01-01", 60000)]), null);
});

test("the offer history lists each new public offer with the date it took effect", () => {
  const timeline = fixtureDataset().entities.get(PREMIER)?.json as Timeline;
  assert.deepEqual(offerHistory(timeline, "2026-12-09"), [
    on("2019-01-01", 50000),
    on("2021-01-01", 60000),
    on("2026-10-01", 125000),
  ]);
  assert.deepEqual(offerHistory(timeline, "2025-01-01").map((h) => h.points), [50000, 60000]);
});

test("a pending event that starts earlier doesn't hide a later offer that has taken effect", () => {
  const timeline = fixtureDataset({ pendingFee: { not_before: "2026-09-01", not_after: "2026-12-31", cents: 89500 } }).entities.get(PREMIER)?.json as Timeline;
  assert.equal(offerHistory(timeline, "2026-12-09").at(-1)?.points, 125000);
});

test("no usual offer without a value seen at least twice, so no badge unless it's the highest", () => {
  assert.equal(standing([on("2019-01-01", 100000), on("2021-01-01", 60000)]), null);
  assert.equal(standing([on("2019-01-01", 50000), on("2020-01-01", 100000), on("2021-01-01", 75000)]), null);
  assert.deepEqual(standing([on("2019-01-01", 60000), on("2021-01-01", 100000)]), { kind: "highest", count: 2, since: "2019-01-01" });
});

test("the current offer can be the usual one", () => {
  const s = standing([on("2019-01-01", 60000), on("2020-01-01", 75000), on("2021-01-01", 60000)]);
  assert.deepEqual(s, { kind: "usual", count: 3, since: "2019-01-01" });
});

test("an offer whose start is uncertain keeps its whole window", () => {
  const timeline = fixtureDataset({ latestOfferEffective: { not_before: "2025-12-22", not_after: "2026-12-02" } }).entities.get(PREMIER)?.json as Timeline;
  assert.deepEqual(offerHistory(timeline, "2026-12-09").at(-1), { start: "2025-12-22", end: "2026-12-02", exact: false, points: 125000, upTo: false, extras: [] });
});

test("the basis of an uncertain first offer is the day it was in effect by, not the start of its window", () => {
  const first = { start: "2009-10-08", end: "2018-12-31", exact: false, points: 50000, upTo: false, extras: [] };
  assert.deepEqual(standing([first, on("2021-01-01", 60000)]), { kind: "highest", count: 2, since: "2018-12-31" });
});

test("an offer is up to when any tier is marked up_to", () => {
  const flat = offer([pointsReward(100000)], 600000, 3);
  assert.equal(isUpTo(flat), false);
  assert.equal(isUpTo(upTo(flat)), true);
  assert.equal(isUpTo(null), false);
});

test("an up-to offer has no standing: a ceiling isn't ranked against flat offers", () => {
  assert.equal(standing([on("2019-01-01", 50000), on("2021-01-01", 60000), upToOn("2026-10-01", 300000)]), null);
  assert.equal(standing([on("2019-01-01", 60000), on("2020-01-01", 75000), on("2021-01-01", 60000), upToOn("2026-10-01", 60000)]), null);
});

test("earlier up-to offers are left out of a flat offer's history, and out of its count", () => {
  assert.deepEqual(standing([on("2019-01-01", 60000), upToOn("2024-01-01", 200000), on("2026-10-01", 125000)]), { kind: "highest", count: 2, since: "2019-01-01" });
  assert.deepEqual(standing([upToOn("2018-01-01", 90000), on("2019-01-01", 60000), on("2021-01-01", 75000)]), { kind: "highest", count: 2, since: "2019-01-01" });
  assert.equal(standing([upToOn("2019-01-01", 50000), on("2026-10-01", 125000)]), null, "one flat offer is too few to compare");
  assert.deepEqual(
    standing([on("2019-01-01", 60000), upToOn("2020-01-01", 75000), upToOn("2021-01-01", 75000), on("2022-01-01", 60000), on("2026-01-01", 50000)]),
    { kind: "below-usual", usual: 60000, count: 3, since: "2019-01-01" },
  );
});

test("the offer history marks up-to offers, and a ceiling of the same amount as a flat offer is a new entry", () => {
  const timeline = fixtureDataset({ latestUpTo: true }).entities.get(PREMIER)?.json as Timeline;
  assert.deepEqual(offerHistory(timeline, "2026-12-09").at(-1), upToOn("2026-10-01", 125000));
  const same = fixtureDataset().entities.get(PREMIER)?.json as Timeline;
  const latest = offer([pointsReward(125000)], 600000, 3);
  same.events.push({ ...same.events[2], key: "2026-11-offers-public", effective: "2026-11-01", changes: [{ op: "set", path: "/offers/public", from: latest, to: upTo(latest) }] });
  assert.deepEqual(offerHistory(same, "2026-12-09").map((h) => [h.points, h.upTo]), [[50000, false], [60000, false], [125000, false], [125000, true]]);
});

test("flat offers that were all the same amount set no record, so the current one is usual, not highest", () => {
  assert.deepEqual(standing([on("2022-10-01", 85000), upToOn("2025-01-01", 135000), on("2026-05-01", 85000)]), { kind: "usual", count: 2, since: "2022-10-01" });
  assert.deepEqual(standing([on("2019-01-01", 60000), on("2021-01-01", 60000), on("2026-01-01", 60000)]), { kind: "usual", count: 3, since: "2019-01-01" });
});

const withUnknownStretch = (unknownFirst = false): Timeline => {
  const timeline = structuredClone(fixtureDataset().entities.get(PREMIER)?.json as Timeline);
  const offers = timeline.initial.state.offers as { public: unknown };
  const next = timeline.events.find((e) => e.key === "2021-01-offers-public")!;
  const sixty = (next.changes[0] as { to: unknown }).to;
  next.changes = [{ op: "set", path: "/offers", from: null, to: { ...offers, public: sixty } }];
  if (unknownFirst) timeline.initial.state.offers = null;
  else timeline.events.push({ ...next, key: "2020-01-offers", effective: "2020-01-01", changes: [{ op: "set", path: "/offers", from: offers, to: null }] });
  return timeline;
};

test("a stretch where the offer isn't known is its own entry, so the offer before it doesn't seem to run on", () => {
  assert.deepEqual(offerHistory(withUnknownStretch(), "2026-12-09"), [
    on("2019-01-01", 50000),
    { start: "2020-01-01", end: "2020-01-01", exact: true, points: null, upTo: false, extras: [], unknown: true },
    on("2021-01-01", 60000),
    on("2026-10-01", 125000),
  ]);
});

test("an unknown offer before the first known one isn't listed", () => {
  assert.deepEqual(offerHistory(withUnknownStretch(true), "2026-12-09").map((h) => h.points), [60000, 125000]);
});

test("an unknown stretch has no standing and doesn't count as an offer", () => {
  const unknown = { start: "2020-01-01", end: "2020-01-01", exact: true, points: null, upTo: false, extras: [], unknown: true as const };
  assert.deepEqual(standing([on("2019-01-01", 50000), unknown, on("2021-01-01", 60000)]), { kind: "highest", count: 2, since: "2019-01-01" });
});
