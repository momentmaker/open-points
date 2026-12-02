import { test } from "node:test";
import assert from "node:assert/strict";
import type { Timeline } from "../../src/replay.js";
import { diffState, watchEvents } from "./compare.js";

const fee = (amount: number) => ({ amount, currency: "USD", tax_included: null, first_year_waived: false, waiver_condition: null });
const rate = (points: number, label = `${points}x`) => ({ label, category: "dining", points, per: { amount: 100, currency: "USD" }, rounding: null, cap: null, min_transaction: null, cap_group: null, channel: "any", rotating: false, auto_top_category: false });
const STATE = { network: "amex", annual_fee: fee(32500), fx_fee_bps: 0, earn: { dining: rate(4) }, offers: { public: { tiers: [] } } };

test("an unchanged page produces no changes", () => {
  const observed = new Map<string, unknown>([["/annual_fee", fee(32500)], ["/earn/dining", rate(4)]]);
  assert.deepEqual(diffState(STATE, observed, true), []);
});

test("an earn rate whose cap group is newly recorded is not a change", () => {
  const observed = new Map<string, unknown>([["/earn/dining", { ...rate(4), cap_group: "cap-2500000-year" }]]);
  assert.deepEqual(diffState(STATE, observed, true), []);
});

test("an earn rate with new wording but the same points is not a change", () => {
  const observed = new Map<string, unknown>([["/earn/dining", rate(4, "4X Membership Rewards points at restaurants")]]);
  assert.deepEqual(diffState(STATE, observed, true), []);
});

test("a new fee is a set from the current fee", () => {
  const observed = new Map<string, unknown>([["/annual_fee", fee(35000)]]);
  assert.deepEqual(diffState(STATE, observed, false), [{ op: "set", path: "/annual_fee", from: fee(32500), to: fee(35000) }]);
});

test("a value the page does not state is not a removal", () => {
  assert.deepEqual(diffState(STATE, new Map(), false), []);
});

test("an earn rate missing from a page that lists rates is removed, and a new one added", () => {
  const travel = { ...rate(3), category: "travel" };
  const observed = new Map<string, unknown>([["/earn/travel", travel]]);
  assert.deepEqual(diffState(STATE, observed, true), [
    { op: "remove", path: "/earn/dining", from: rate(4) },
    { op: "add", path: "/earn/travel", to: travel },
  ]);
});

test("an offer on a card with no offers sets the whole offers object", () => {
  const offer = { tiers: [{ months: 3 }] };
  const observed = new Map<string, unknown>([["/offers/public", offer]]);
  assert.deepEqual(diffState({ ...STATE, offers: null }, observed, false), [{ op: "set", path: "/offers", from: null, to: { public: offer } }]);
});

const TIMELINE: Timeline = {
  $schema: "x",
  id: "us/cards/amex/gold",
  initial: { effective: "2024-07-25", state: STATE, sources: [] },
  events: [],
};
const CTX = { url: "https://x/gold", archiveUrl: "https://web.archive.org/web/20261207060000/https://x/gold", quotes: new Map([["/annual_fee", "Annual Fee $350"]]), lastChecked: "2026-11-30", today: "2026-12-07" };

test("a change becomes an event dated from the last check to today, citing the page", () => {
  const out = watchEvents(TIMELINE, [{ op: "set", path: "/annual_fee", from: fee(32500), to: fee(35000) }], CTX);
  assert.deepEqual(out.events[0], {
    key: "2026-12-annual-fee",
    announced: null,
    effective: { not_before: "2026-11-30", not_after: "2026-12-07" },
    audience: "new",
    changes: [{ op: "set", path: "/annual_fee", from: fee(32500), to: fee(35000) }],
    sources: [{ url: "https://x/gold", archive_url: CTX.archiveUrl, type: "primary", kind: "official-page", accessed: "2026-12-07", quote: "Annual Fee $350" }],
    note: "Seen by the watcher on 2026-12-07; the page was unchanged when last checked on 2026-11-30.",
  });
});

test("a first-check change says so instead of claiming the page was unchanged", () => {
  const out = watchEvents(TIMELINE, [{ op: "set", path: "/fx_fee_bps", from: 0, to: 300 }], { ...CTX, firstCheck: true });
  assert.equal(out.events[0].note, "Seen by the watcher's first check on 2026-12-07; our data's last recorded date before that was 2026-11-30.");
});

test("a change seen the same day as the last check gets a single date", () => {
  const out = watchEvents(TIMELINE, [{ op: "set", path: "/fx_fee_bps", from: 0, to: 300 }], { ...CTX, lastChecked: "2026-12-07" });
  assert.equal(out.events[0].effective, "2026-12-07");
});

test("the original timeline is left untouched", () => {
  watchEvents(TIMELINE, [{ op: "set", path: "/fx_fee_bps", from: 0, to: 300 }], CTX);
  assert.equal(TIMELINE.events.length, 0);
});
