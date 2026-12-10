import { test } from "node:test";
import assert from "node:assert/strict";
import { offerHistory, offerPoints, standing } from "./standing.js";
import { fixtureDataset, PREMIER } from "./fixtures.js";
import type { Timeline } from "../../../src/replay.js";

test("offer points add every points tier and ignore other rewards", () => {
  const offer = { tiers: [
    { spend: { amount: 300000, currency: "USD" }, months: 6, rewards: [{ type: "points", points: 130000, program: "p" }, { type: "certificate", label: "Free Night Reward" }] },
    { spend: { amount: 1000000, currency: "USD" }, months: 12, rewards: [{ type: "points", points: 20000, program: "p" }] },
  ], eligibility_text: null, via: null };
  assert.equal(offerPoints(offer), 150000);
  assert.equal(offerPoints({ tiers: [{ spend: { amount: 1, currency: "USD" }, months: 3, rewards: [{ type: "certificate", label: "x" }] }], eligibility_text: null, via: null }), null);
});

test("the highest recorded offer is named with its basis", () => {
  const s = standing([{ date: "2019-01-01", points: 50000 }, { date: "2021-01-01", points: 60000 }, { date: "2026-10-01", points: 125000 }]);
  assert.deepEqual(s, { kind: "highest", count: 3, since: "2019-01-01" });
});

test("below the usual offer uses the most common value, ties to the more recent", () => {
  const s = standing([{ date: "2019-01-01", points: 75000 }, { date: "2020-01-01", points: 60000 }, { date: "2021-01-01", points: 75000 }, { date: "2022-01-01", points: 60000 }, { date: "2026-01-01", points: 50000 }]);
  assert.deepEqual(s, { kind: "below-usual", usual: 60000, count: 5, since: "2019-01-01" });
});

test("no badge with fewer than two offers", () => {
  assert.equal(standing([{ date: "2026-01-01", points: 60000 }]), null);
});

test("the offer history lists each new public offer with the date it took effect", () => {
  const timeline = fixtureDataset().entities.get(PREMIER)?.json as Timeline;
  assert.deepEqual(offerHistory(timeline, "2026-12-09"), [
    { date: "2019-01-01", points: 50000 },
    { date: "2021-01-01", points: 60000 },
    { date: "2026-10-01", points: 125000 },
  ]);
  assert.deepEqual(offerHistory(timeline, "2025-01-01").map((h) => h.points), [50000, 60000]);
});

test("a pending event that starts earlier doesn't hide a later offer that has taken effect", () => {
  const timeline = fixtureDataset({ pendingFee: { not_before: "2026-09-01", not_after: "2026-12-31", cents: 89500 } }).entities.get(PREMIER)?.json as Timeline;
  assert.equal(offerHistory(timeline, "2026-12-09").at(-1)?.points, 125000);
});

test("no usual offer without a value seen at least twice, so no badge unless it's the highest", () => {
  assert.equal(standing([{ date: "2019-01-01", points: 100000 }, { date: "2021-01-01", points: 60000 }]), null);
  assert.equal(standing([{ date: "2019-01-01", points: 50000 }, { date: "2020-01-01", points: 100000 }, { date: "2021-01-01", points: 75000 }]), null);
  assert.deepEqual(standing([{ date: "2019-01-01", points: 60000 }, { date: "2021-01-01", points: 100000 }]), { kind: "highest", count: 2, since: "2019-01-01" });
});

test("the current offer can be the usual one", () => {
  const s = standing([{ date: "2019-01-01", points: 60000 }, { date: "2020-01-01", points: 75000 }, { date: "2021-01-01", points: 60000 }]);
  assert.deepEqual(s, { kind: "usual", count: 3, since: "2019-01-01" });
});
