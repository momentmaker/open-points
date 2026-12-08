import { test } from "node:test";
import assert from "node:assert/strict";
import type { Timeline } from "../../src/replay.js";
import { createSchemaValidator } from "../../src/schema.js";
import { assembleTimeline, checkTimeline, type BackfillTarget, type DatedChange } from "../backfill/assemble.js";
import { fee, obs, rate, snap } from "../backfill/fixtures.js";
import { applyLeads, toStateValue } from "./apply.js";
import type { Lead } from "./types.js";

const TARGET: BackfillTarget = {
  card: "The Platinum Card from American Express",
  urls: ["https://www.americanexpress.com/us/credit-cards/card/platinum/"],
  static: {
    name: { en: "The Platinum Card from American Express" },
    issuer: "us/issuers/amex",
    network: "amex",
    segment: "personal",
    family: "platinum",
    status: "active",
    predecessor: null,
    program: "us/programs/amex-mr",
    business: "none",
    requires_local_credit_history: null,
    links: { official: "https://www.americanexpress.com/us/credit-cards/card/platinum/", terms: null },
  },
};
const CHANGE: DatedChange = {
  path: "/annual_fee",
  op: "set",
  from: fee(69500),
  to: fee(89500),
  before: 1,
  after: 2,
  window: { not_before: "2025-05-09", not_after: "2025-11-28" },
  lastOld: snap("20250509000000"),
  firstNew: snap("20251128000000"),
  quote: "Annual Fee: $895",
};
const OBS = [
  obs("20200702000000", { "/annual_fee": fee(69500) }),
  obs("20210102000000", { "/annual_fee": fee(69500) }),
  obs("20251128000000", { "/annual_fee": fee(89500) }),
];
const timeline = (): Timeline => assembleTimeline("us/cards/amex/platinum", TARGET, OBS, [CHANGE], "2026-12-01");
const value = (v: Partial<Lead["to"]>): Lead["to"] => ({ amount_minor: null, points: null, spend_minor: null, months: null, bps: null, ...v });
const lead = (over: Partial<Lead>): Lead => ({
  path: "/annual_fee",
  audience: "new",
  date: "2025-09-18",
  from: value({ amount_minor: 69500 }),
  to: value({ amount_minor: 89500 }),
  source_url: "https://blog.test/895",
  source_kind: "blog",
  quote: null,
  ...over,
});
const OPTS = { validator: createSchemaValidator(), accessed: "2026-12-01", program: "us/programs/amex-mr" };

test("a lead inside an event's window narrows it to the lead's date and adds the source", () => {
  const { timeline: out, outcomes } = applyLeads(timeline(), [lead({})], OPTS);
  assert.equal(outcomes[0].result, "narrowed");
  const event = out.events.find((e) => e.changes[0].path === "/annual_fee" && e.audience === "new");
  assert.equal(event?.effective, "2025-09-18");
  assert.ok(event?.sources.some((s) => s.url === "https://blog.test/895" && s.type === "secondary" && s.quote === null));
  assert.ok(event?.sources.some((s) => s.archive_url?.includes("web.archive.org")));
});

test("a month-only lead narrows to the month", () => {
  const { timeline: out } = applyLeads(timeline(), [lead({ date: "2025-09" })], OPTS);
  assert.equal(out.events.find((e) => e.changes[0].path === "/annual_fee")?.effective, "2025-09");
});

test("a lead outside the window is listed as conflicting and changes nothing", () => {
  const { timeline: out, outcomes } = applyLeads(timeline(), [lead({ date: "2025-01-02" })], OPTS);
  assert.equal(outcomes[0].result, "conflicting");
  assert.deepEqual(out, timeline());
});

test("an existing-cardholder lead adds its own event when its old value matches", () => {
  const { timeline: out, outcomes } = applyLeads(timeline(), [lead({ audience: "existing", date: "2026-01-02", source_url: "https://blog.test/renewal" })], OPTS);
  assert.equal(outcomes[0].result, "added");
  const added = out.events.find((e) => e.audience === "existing");
  assert.equal(added?.key, "2026-01-annual-fee-existing");
  assert.deepEqual(added?.changes[0], { op: "set", path: "/annual_fee", from: fee(69500), to: fee(89500) });
});

test("an existing-cardholder lead with the wrong old value is rejected", () => {
  const { outcomes } = applyLeads(timeline(), [lead({ audience: "existing", date: "2026-01-02", from: value({ amount_minor: 55000 }) })], OPTS);
  assert.equal(outcomes[0].result, "conflicting");
});

test("applying the same leads twice changes nothing the second time", () => {
  const once = applyLeads(timeline(), [lead({})], OPTS).timeline;
  const twice = applyLeads(once, [lead({})], OPTS);
  assert.equal(twice.outcomes[0].result, "already-applied");
  assert.deepEqual(twice.timeline, once);
});

test("two leads that disagree on the date are both listed and neither applied", () => {
  const { outcomes, timeline: out } = applyLeads(timeline(), [lead({}), lead({ date: "2025-10-01", source_url: "https://other.test/x" })], OPTS);
  assert.deepEqual(outcomes.map((o) => o.result), ["conflicting", "conflicting"]);
  assert.deepEqual(out, timeline());
});

test("two leads that agree add both sources", () => {
  const { outcomes, timeline: out } = applyLeads(timeline(), [lead({}), lead({ source_url: "https://other.test/x" })], OPTS);
  assert.deepEqual(outcomes.map((o) => o.result), ["narrowed", "sourced"]);
  assert.equal(out.events.find((e) => e.changes[0].path === "/annual_fee")?.sources.filter((s) => s.type === "secondary").length, 2);
});

test("a gap lead adds a new-applicant event when its old value matches the replayed state", () => {
  const gap = lead({ path: "/fx_fee_bps", date: "2022-03-01", from: value({ bps: 300 }), to: value({ bps: 0 }) });
  const base = timeline();
  (base.initial.state as Record<string, unknown>).fx_fee_bps = 300;
  const back = lead({ path: "/fx_fee_bps", date: "2023-03-01", from: value({ bps: 0 }), to: value({ bps: 300 }), source_url: "https://blog.test/back" });
  const { outcomes, timeline: out } = applyLeads(base, [gap, back], OPTS);
  assert.equal(outcomes[0].result, "added");
  assert.ok(out.events.some((e) => e.key === "2022-03-fx-fee-bps"));
});

test("a lead before the first known state is not applied", () => {
  const { outcomes } = applyLeads(timeline(), [lead({ path: "/fx_fee_bps", date: "2018-01-01", from: value({ bps: 300 }), to: value({ bps: 0 }) })], OPTS);
  assert.equal(outcomes[0].result, "conflicting");
});

test("every result passes the dataset checks", () => {
  const { timeline: out } = applyLeads(timeline(), [lead({}), lead({ audience: "existing", date: "2026-01-02", source_url: "https://blog.test/renewal" })], OPTS);
  assert.deepEqual(checkTimeline(createSchemaValidator(), out), []);
});

test("one article can back several leads", () => {
  const url = "https://media.test/press";
  const { outcomes } = applyLeads(timeline(), [lead({ source_url: url }), lead({ audience: "existing", date: "2026-01-02", source_url: url })], OPTS);
  assert.deepEqual(outcomes.map((o) => o.result), ["narrowed", "added"]);
});

test("the same transition at different times is two changes, not a disagreement", () => {
  const first = lead({ date: "2025-09-18" });
  const later = lead({ date: "2027-03-01", source_url: "https://other.test/x" });
  assert.equal(applyLeads(timeline(), [first, later], OPTS).outcomes[0].result, "narrowed");
});

test("leads on the same change a few weeks apart disagree", () => {
  const { outcomes } = applyLeads(timeline(), [lead({}), lead({ date: "2025-10-20", source_url: "https://other.test/x" })], OPTS);
  assert.deepEqual(outcomes.map((o) => o.result), ["conflicting", "conflicting"]);
});

test("a rejected old value says what the replayed state holds", () => {
  const { outcomes } = applyLeads(timeline(), [lead({ audience: "existing", date: "2026-01-02", from: value({ amount_minor: 55000 }) })], OPTS);
  assert.match(outcomes[0].detail, /replayed state has \$695/);
});

const OFFER = (points: number) => ({
  tiers: [{ spend: { amount: 500000, currency: "USD" }, months: 3, rewards: [{ type: "points", points, program: "us/programs/amex-mr" }] }],
  eligibility_text: null,
  via: null,
});
const offerLead = (date: string, from: number, to: number, url = "https://history.test/offers"): Lead =>
  lead({ path: "/offers/public", date, from: value({ points: from }), to: value({ points: to, spend_minor: 500000, months: 3 }), source_url: url });
const withOffer = (): Timeline => {
  const base = timeline();
  (base.initial.state as Record<string, unknown>).offers = { public: OFFER(75000) };
  (base.initial.state as Record<string, unknown>).fx_fee_bps = 300;
  return base;
};

test("a temporary offer with nothing to end it is not applied", () => {
  const { outcomes } = applyLeads(withOffer(), [offerLead("2022-01-15", 75000, 200000)], OPTS);
  assert.equal(outcomes[0].result, "conflicting");
  assert.match(outcomes[0].detail, /nothing ends it/);
});

test("a temporary offer and the lead that ends it both apply, even from one article", () => {
  const { outcomes, timeline: out } = applyLeads(withOffer(), [offerLead("2022-01-15", 75000, 200000), offerLead("2022-04-15", 200000, 75000)], OPTS);
  assert.deepEqual(outcomes.map((o) => o.result), ["added", "added"]);
  assert.equal(out.events.filter((e) => e.changes[0].path === "/offers/public").length, 2);
});

test("two gap leads on one field from the same article both apply", () => {
  const fx = (date: string, from: number, to: number) => lead({ path: "/fx_fee_bps", date, from: value({ bps: from }), to: value({ bps: to }), source_url: "https://same.test/a" });
  const { outcomes } = applyLeads(withOffer(), [fx("2022-03-01", 300, 0), fx("2023-03-01", 0, 300)], OPTS);
  assert.deepEqual(outcomes.map((o) => o.result), ["added", "added"]);
});

test("an existing-cardholder fee lead without an old value is not applied", () => {
  const { outcomes } = applyLeads(timeline(), [lead({ audience: "existing", date: "2026-01-02", from: null })], OPTS);
  assert.equal(outcomes[0].result, "conflicting");
});

test("an existing-cardholder earn rate copies the new-applicant rate it matches", () => {
  const base = timeline();
  (base.initial.state as Record<string, unknown>).earn = {};
  const direct = { ...rate("flights", 4), channel: "direct", label: "4x on flights booked direct" };
  base.events.push({ key: "2025-06-earn-flights", announced: null, effective: "2025-06-23", audience: "new", changes: [{ op: "add", path: "/earn/flights", to: direct }], sources: base.events[0].sources, note: null });
  const earnLead = lead({ path: "/earn/flights", audience: "existing", date: "2025-10-26", from: null, to: value({ points: 4 }), source_url: "https://press.test/x" });
  const { outcomes, timeline: out } = applyLeads(base, [earnLead], OPTS);
  assert.equal(outcomes[0].result, "added");
  assert.deepEqual(out.events.find((e) => e.audience === "existing")?.changes[0], { op: "add", path: "/earn/flights", to: direct });
});

test("a month-precision event narrows to a day when a dated lead arrives", () => {
  const once = applyLeads(timeline(), [lead({ date: "2025-09" })], OPTS).timeline;
  const { outcomes, timeline: out } = applyLeads(once, [lead({ date: "2025-09-18", source_url: "https://other.test/day" })], OPTS);
  assert.equal(outcomes[0].result, "narrowed");
  assert.equal(out.events.find((e) => e.changes[0].path === "/annual_fee")?.effective, "2025-09-18");
});

test("an added event needs its value and date close together on the page", () => {
  const far = { ...lead({ audience: "existing", date: "2026-01-02", source_url: "https://far.test/x" }), near: false };
  assert.equal(applyLeads(timeline(), [far], OPTS).outcomes[0].result, "conflicting");
});

const withOfferRound = (): Timeline => {
  const base = withOffer();
  const sources = base.events[0].sources;
  base.events.push(
    { key: "2022-02-offers-public", announced: null, effective: { not_before: "2022-01-10", not_after: "2022-02-20" }, audience: "new", changes: [{ op: "set", path: "/offers/public", from: OFFER(75000), to: OFFER(100000) }], sources, note: null },
    { key: "2022-06-offers-public", announced: null, effective: { not_before: "2022-05-10", not_after: "2022-06-20" }, audience: "new", changes: [{ op: "set", path: "/offers/public", from: OFFER(100000), to: OFFER(75000) }], sources, note: null },
  );
  return base;
};

test("a repeat of an archived change years later is a new change, not the archived one", () => {
  const { outcomes } = applyLeads(withOfferRound(), [offerLead("2022-06-01", 100000, 75000), offerLead("2024-03-01", 75000, 100000), offerLead("2024-06-01", 100000, 75000)], OPTS);
  assert.deepEqual(outcomes.map((o) => o.result), ["narrowed", "added", "added"]);
});

test("leads apply in date order whatever order they arrive in", () => {
  const { outcomes } = applyLeads(withOffer(), [offerLead("2022-04-15", 200000, 75000), offerLead("2022-01-15", 75000, 200000)], OPTS);
  assert.deepEqual(outcomes.map((o) => o.result), ["added", "added"]);
});

test("a temporary offer whose ending lead is rejected is rolled back too", () => {
  const ender = { ...offerLead("2022-04-15", 200000, 75000), near: false };
  const { outcomes, timeline: out } = applyLeads(withOffer(), [offerLead("2022-01-15", 75000, 200000), ender], OPTS);
  assert.deepEqual(outcomes.map((o) => o.result), ["conflicting", "conflicting"]);
  assert.equal(out.events.filter((e) => e.changes[0].path === "/offers/public").length, 0);
});

test("an earn rate built from scratch records no minimum purchase and no shared cap", () => {
  const rateFromScratch = toStateValue(undefined, value({ points: 4 }), "/earn/flights", "us/programs/amex-mr") as Record<string, unknown>;
  assert.equal(rateFromScratch.min_transaction, null);
  assert.equal(rateFromScratch.cap_group, null);
});

test("a copied earn rate keeps the minimum purchase and cap group of the rate it copies", () => {
  const base = { ...rate("flights", 4), min_transaction: { amount: 500000, currency: "USD" }, cap_group: "bonus-2x" };
  const copied = toStateValue(base, value({ points: 5 }), "/earn/flights", "us/programs/amex-mr") as Record<string, unknown>;
  assert.deepEqual(copied.min_transaction, { amount: 500000, currency: "USD" });
  assert.equal(copied.cap_group, "bonus-2x");
});

test("applying a lead to a ceiling offer keeps up_to", () => {
  const base = { tiers: [{ spend: { amount: 600000, currency: "USD" }, months: 6, up_to: true, rewards: [{ type: "points", points: 85000, program: "us/programs/amex-mr" }] }], eligibility_text: null, via: null };
  const next = toStateValue(base, value({ points: 75000 }), "/offers/public", "us/programs/amex-mr") as { tiers: { up_to?: boolean }[] };
  assert.equal(next.tiers[0].up_to, true);
});
