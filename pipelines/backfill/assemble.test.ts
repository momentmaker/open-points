import { test } from "node:test";
import assert from "node:assert/strict";
import { createSchemaValidator } from "../../src/schema.js";
import { assembleTimeline, baseState, checkTimeline, eventKey, finalEarnQuotes, liveChange, orderWindows, shortQuote, type BackfillTarget, type DatedChange } from "./assemble.js";
import { fee, obs, rate, snap } from "./fixtures.js";

const ID = "us/cards/chase/sapphire-reserve";
const TARGET: BackfillTarget = {
  card: "Chase Sapphire Reserve",
  urls: ["https://creditcards.chase.com/rewards-credit-cards/sapphire/reserve"],
  static: {
    name: { en: "Chase Sapphire Reserve" },
    issuer: "us/issuers/chase",
    network: "visa",
    segment: "personal",
    family: "sapphire",
    status: "active",
    predecessor: "none",
    program: "us/programs/chase-ur",
    business: "none",
    requires_local_credit_history: null,
    links: { official: "https://creditcards.chase.com/rewards-credit-cards/sapphire/reserve", terms: null },
  },
};

const OBSERVATIONS = [
  obs("20190301000000", { "/annual_fee": fee(45000), "/earn/dining": rate("dining", 3) }),
  obs("20190901000000", { "/annual_fee": fee(45000) }),
  obs("20200301000000", { "/annual_fee": fee(55000), "/earn/dining": rate("dining", 3) }),
];

const FEE_CHANGE: DatedChange = {
  path: "/annual_fee",
  op: "set",
  from: fee(45000),
  to: fee(55000),
  before: 1,
  after: 2,
  window: { not_before: "2019-12-20", not_after: "2020-01-12" },
  lastOld: snap("20191220000000"),
  firstNew: snap("20200112000000"),
  quote: "$550 annual fee",
};

const TRAVEL_ADD: DatedChange = {
  path: "/earn/travel",
  op: "add",
  to: rate("travel", 3),
  before: 0,
  after: 2,
  window: { not_before: "2019-10-01", not_after: "2020-02-01" },
  lastOld: snap("20191001000000"),
  firstNew: snap("20200201000000"),
  quote: "3X on travel",
};

test("the initial state holds the earliest values on top of the static fields", () => {
  const timeline = assembleTimeline(ID, TARGET, OBSERVATIONS, [], "2026-12-01");
  const state = timeline.initial.state as { annual_fee: { amount: number }; issuer: string; earn: Record<string, unknown> };
  assert.equal(state.annual_fee.amount, 45000);
  assert.equal(state.issuer, "us/issuers/chase");
  assert.deepEqual(Object.keys(state.earn), ["dining"]);
  assert.equal(timeline.initial.effective, "2019-03-01");
});

test("each lasting change becomes a dated event for new applicants", () => {
  const [event] = assembleTimeline(ID, TARGET, OBSERVATIONS, [FEE_CHANGE], "2026-12-01").events;
  assert.equal(event.key, "2020-01-annual-fee");
  assert.deepEqual(event.effective, FEE_CHANGE.window);
  assert.equal(event.audience, "new");
  assert.deepEqual(event.changes, [{ op: "set", path: "/annual_fee", from: fee(45000), to: fee(55000) }]);
  assert.equal(event.sources[0].archive_url, "https://web.archive.org/web/20200112000000/https://card.test/page");
  assert.equal(event.sources[0].quote, "$550 annual fee");
});

test("an earn rate that appears is an add operation without a from value", () => {
  const [event] = assembleTimeline(ID, TARGET, OBSERVATIONS, [TRAVEL_ADD], "2026-12-01").events;
  assert.deepEqual(event.changes, [{ op: "add", path: "/earn/travel", to: rate("travel", 3) }]);
});

test("the assembled timeline passes the dataset's checks", () => {
  const timeline = assembleTimeline(ID, TARGET, OBSERVATIONS, [FEE_CHANGE, TRAVEL_ADD], "2026-12-01");
  assert.deepEqual(checkTimeline(createSchemaValidator(), timeline), []);
});

test("checkTimeline reports a change whose from value doesn't match the replayed state", () => {
  const wrong = { ...FEE_CHANGE, from: fee(99900) };
  const issues = checkTimeline(createSchemaValidator(), assembleTimeline(ID, TARGET, OBSERVATIONS, [wrong], "2026-12-01"));
  assert.ok(issues.some((issue) => issue.startsWith("replay")));
});

test("quotes longer than 200 characters are cut at a word boundary", () => {
  const quote = shortQuote("annual fee ".repeat(40));
  assert.ok(quote.length <= 200);
  assert.ok(quote.endsWith("fee"));
});

test("two changes to one field in one month get distinct keys", () => {
  const used = new Set<string>();
  assert.equal(eventKey("2020-01-12", "/annual_fee", used), "2020-01-annual-fee");
  assert.equal(eventKey({ not_before: "2020-01-13", not_after: "2020-01-20" }, "/annual_fee", used), "2020-01-annual-fee-2");
});

test("the initial state uses each field's first confirmed reading", () => {
  const series = [
    obs("20190301000000", { "/annual_fee": fee(99900), "/earn/dining": rate("dining", 3) }),
    obs("20190601000000", { "/annual_fee": fee(45000), "/earn/dining": rate("dining", 3), "/earn/travel": rate("travel", 3) }),
    obs("20190901000000", { "/annual_fee": fee(45000), "/earn/dining": rate("dining", 3), "/earn/travel": rate("travel", 3) }),
  ];
  const timeline = assembleTimeline(ID, TARGET, series, [], "2026-12-01");
  const state = timeline.initial.state as { annual_fee: { amount: number }; earn: Record<string, unknown> };
  assert.equal(state.annual_fee.amount, 45000);
  assert.deepEqual(Object.keys(state.earn), ["dining", "travel"]);
  assert.deepEqual(checkTimeline(createSchemaValidator(), timeline), []);
});

test("windows of successive changes to one field keep their order and never nest", () => {
  const offer = (pts: number) => ({ ...FEE_CHANGE, path: "/offers/public", from: pts, to: pts + 1 });
  const first = { ...offer(1), window: { not_before: "2020-08-18", not_after: "2023-08-27" } };
  const second = { ...offer(2), window: { not_before: "2021-07-29", not_after: "2022-07-18" } };
  const other = { ...FEE_CHANGE, window: { not_before: "2019-01-01", not_after: "2019-02-01" } };
  const [a, b, c] = orderWindows([first, second, other]);
  assert.deepEqual(a.window, first.window);
  assert.deepEqual(b.window, { not_before: "2021-07-29", not_after: "2023-08-27" });
  assert.deepEqual(c.window, other.window);
});

test("no change starts before the initial state", () => {
  const early = { ...FEE_CHANGE, window: { not_before: "2020-05-01", not_after: "2021-01-12" } };
  assert.deepEqual(orderWindows([early], "2020-07-02")[0].window, { not_before: "2020-07-02", not_after: "2021-01-12" });
});

test("a target without card_type starts with card_type unknown", () => {
  assert.equal(baseState({ card: "X", urls: ["https://x"], static: { name: { en: "X" } } }).card_type, null);
});

test("a target's card_type is kept", () => {
  assert.equal(baseState({ card: "X", urls: ["https://x"], static: { name: { en: "X" }, card_type: "charge" } }).card_type, "charge");
});

test("each earn rate of the final state keeps the quote it was last read with", () => {
  const dropOther: DatedChange = { ...TRAVEL_ADD, path: "/earn/dining", op: "remove", from: rate("dining", 3), to: undefined, quote: null };
  const quotes = finalEarnQuotes(OBSERVATIONS, [TRAVEL_ADD]);
  assert.deepEqual([...quotes], [
    ["/earn/dining", "quote for /earn/dining"],
    ["/earn/travel", "3X on travel"],
  ]);
  assert.deepEqual([...finalEarnQuotes(OBSERVATIONS, [dropOther])], []);
});

const TODAY = "2026-12-09";
const LIVE_PAGE = "https://card.test/page";
const live = (values: Record<string, unknown>) => ({ ...obs("20261209000000", values), live: true as const });

test("a change first seen on the live page is dated from the last archived reading to today, without bisecting", () => {
  const before = { ...obs("20250901000000", { "/annual_fee": fee(55000) }), dataFrom: "2025-08-20" };
  const now = live({ "/annual_fee": fee(79500) });
  const change = liveChange({ path: "/annual_fee", op: "set", from: fee(55000), to: fee(79500), before: 2, after: 3 }, before, now);
  assert.deepEqual(change.window, { not_before: "2025-08-20", not_after: TODAY });
  assert.equal(change.lastOld, before.snapshot);
  assert.equal(change.firstNew, now.snapshot);
  assert.equal(change.quote, "quote for /annual_fee");
  assert.equal(change.live, true);
});

test("an event from the live page cites the live page, not an archive", () => {
  const series = [...OBSERVATIONS, live({ "/annual_fee": fee(79500) })];
  const change = liveChange({ path: "/annual_fee", op: "set", from: fee(55000), to: fee(79500), before: 2, after: 3 }, series[2], series[3]);
  const timeline = assembleTimeline(ID, TARGET, series, [FEE_CHANGE, change], TODAY);
  const event = timeline.events.find((e) => e.key === "2026-12-annual-fee");
  assert.deepEqual(event?.sources, [
    { url: LIVE_PAGE, archive_url: null, type: "primary", kind: "official-page", accessed: TODAY, quote: "quote for /annual_fee" },
  ]);
  assert.equal(event?.note, `First seen on the live page on ${TODAY}; the snapshot of 20200301000000 still showed the previous value.`);
  assert.deepEqual(checkTimeline(createSchemaValidator(), timeline), []);
});

test("a field only the live page shows starts in the initial state, citing the live page", () => {
  const series = [obs("20190301000000", { "/annual_fee": fee(45000) }), obs("20190901000000", { "/annual_fee": fee(45000) }), live({ "/fx_fee_bps": 0, "/earn/dining": rate("dining", 3) })];
  const timeline = assembleTimeline(ID, TARGET, series, [], TODAY);
  const state = timeline.initial.state as { fx_fee_bps: number; earn: Record<string, unknown> };
  assert.equal(state.fx_fee_bps, 0);
  assert.deepEqual(Object.keys(state.earn), ["dining"]);
  assert.ok(timeline.initial.sources.some((s) => s.url === LIVE_PAGE && s.archive_url === null && s.quote === "quote for /fx_fee_bps"));
  assert.deepEqual(checkTimeline(createSchemaValidator(), timeline), []);
});
