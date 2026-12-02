import { test } from "node:test";
import assert from "node:assert/strict";
import type { Timeline } from "../../src/replay.js";
import { createSchemaValidator } from "../../src/schema.js";
import { assembleTimeline, checkTimeline, type BackfillTarget, type DatedChange } from "../backfill/assemble.js";
import { fee, obs, snap } from "../backfill/fixtures.js";
import { applyLeads } from "./apply.js";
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
  const { outcomes, timeline: out } = applyLeads(base, [gap], OPTS);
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
