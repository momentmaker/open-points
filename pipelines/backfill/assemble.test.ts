import { test } from "node:test";
import assert from "node:assert/strict";
import { createSchemaValidator } from "../../src/schema.js";
import { assembleTimeline, baseState, checkTimeline, eventKey, finalEarnQuotes, liveChanges, orderWindows, shortQuote, type BackfillTarget, type DatedChange } from "./assemble.js";
import { detectChanges } from "./changes.js";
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
const live = (values: Record<string, unknown>) => obs("20261209000000", values);
const compare = (archived: ReturnType<typeof obs>[], now: ReturnType<typeof obs>) => liveChanges(archived, detectChanges(archived), now);
const offer = (points: number, spend = 300000, months = 3) => ({
  tiers: [{ spend: { amount: spend, currency: "USD" }, months, up_to: true, rewards: [{ type: "points", points, program: "us/programs/chase-ur" }] }],
  eligibility_text: null,
  via: null,
});

test("a fee the live page shows differently is a change from the archived value, dated from its last reading to today", () => {
  const archived = [{ ...obs("20140301000000", { "/annual_fee": fee(9500) }), dataFrom: "2014-02-20" }];
  const [change, ...rest] = compare(archived, live({ "/annual_fee": fee(12900) }));
  assert.deepEqual(rest, []);
  assert.deepEqual([change.path, change.op, change.from, change.to], ["/annual_fee", "set", fee(9500), fee(12900)]);
  assert.deepEqual(change.window, { not_before: "2014-02-20", not_after: TODAY });
  assert.equal(change.lastOld, archived[0].snapshot);
  assert.equal(change.quote, "quote for /annual_fee");
  assert.equal(change.live, true);
  const timeline = assembleTimeline(ID, TARGET, archived, [change], TODAY);
  assert.equal((timeline.initial.state as { annual_fee: { amount: number } }).annual_fee.amount, 9500);
  assert.equal(timeline.initial.effective, "2014-03-01");
});

test("the live page is compared with the archive's final value, after the archived changes", () => {
  const archived = OBSERVATIONS;
  assert.deepEqual(compare(archived, live({ "/annual_fee": fee(55000) })), []);
  assert.deepEqual(compare(archived, live({ "/annual_fee": fee(69500) })).map((c) => [c.from, c.to]), [[fee(55000), fee(69500)]]);
});

test("a field only the live page shows, or one the live page lacks, is left alone", () => {
  const archived = [obs("20140301000000", { "/annual_fee": fee(9500), "/earn/dining": rate("dining", 3) }), obs("20140901000000", { "/annual_fee": fee(9500), "/earn/dining": rate("dining", 3) })];
  assert.deepEqual(compare(archived, live({ "/offers/public": offer(80000), "/earn/travel": rate("travel", 2), "/fx_fee_bps": 300 })), []);
  const timeline = assembleTimeline(ID, TARGET, archived, [], TODAY);
  assert.equal((timeline.initial.state as { offers: unknown }).offers, null);
});

test("a rate the live page files under another key changes nothing", () => {
  const archived = [obs("20140301000000", { "/earn/hotels": rate("hotels", 10) }), obs("20140901000000", { "/earn/hotels": rate("hotels", 10) })];
  assert.deepEqual(compare(archived, live({ "/earn/hotels-portal": { ...rate("hotels", 10), channel: "portal" } })), []);
});

test("a rate the archive last read as removed isn't brought back by the live page", () => {
  const archived = [
    obs("20140301000000", { "/earn/hotels": rate("hotels", 10), "/earn/other": rate("other", 1) }),
    obs("20140901000000", { "/earn/hotels": rate("hotels", 10), "/earn/other": rate("other", 1) }),
    obs("20150301000000", { "/earn/other": rate("other", 1) }),
    obs("20150901000000", { "/earn/other": rate("other", 1) }),
  ];
  assert.deepEqual(compare(archived, live({ "/earn/hotels": rate("hotels", 12) })), []);
});

test("only the fee amount can change from the live page", () => {
  const waived = { ...fee(9500), first_year_waived: true };
  const archived = [obs("20140301000000", { "/annual_fee": waived }), obs("20140901000000", { "/annual_fee": waived })];
  assert.deepEqual(compare(archived, live({ "/annual_fee": fee(9500) })), []);
  assert.deepEqual(compare(archived, live({ "/annual_fee": fee(12900) }))[0].to, { ...waived, amount: 12900 });
});

test("only an earn rate's points and spend can change from the live page", () => {
  const capped = { ...rate("dining", 3), label: "3X at restaurants", cap: { amount: { amount: 150000, currency: "USD" }, period: "quarter" } };
  const archived = [obs("20140301000000", { "/earn/dining": capped }), obs("20140901000000", { "/earn/dining": capped })];
  assert.deepEqual(compare(archived, live({ "/earn/dining": { ...rate("dining", 3), channel: "direct" } })), []);
  const [change] = compare(archived, live({ "/earn/dining": { ...rate("dining", 4), per: { amount: 200, currency: "USD" } } }));
  assert.deepEqual(change.to, { ...capped, points: 4, per: { amount: 200, currency: "USD" } });
});

test("only an offer's points, spend, months and ceiling can change from the live page", () => {
  const flat = (points: number) => {
    const o = offer(points);
    delete (o.tiers[0] as { up_to?: true }).up_to;
    return o;
  };
  const ceiling = [obs("20140301000000", { "/offers/public": offer(100000) }), obs("20140901000000", { "/offers/public": offer(100000) })];
  assert.deepEqual(compare(ceiling, live({ "/offers/public": offer(100000) })), []);
  assert.deepEqual(compare(ceiling, live({ "/offers/public": offer(80000, 400000, 6) }))[0].to, offer(80000, 400000, 6));
  assert.deepEqual(compare(ceiling, live({ "/offers/public": flat(80000) }))[0].to, flat(80000));
  const fixed = [obs("20140301000000", { "/offers/public": flat(60000) }), obs("20140901000000", { "/offers/public": flat(60000) })];
  assert.deepEqual(compare(fixed, live({ "/offers/public": offer(175000) }))[0].to, offer(175000));
  const kept = { ...flat(60000), eligibility_text: "Not for current cardmembers" };
  const withText = [obs("20140301000000", { "/offers/public": kept }), obs("20140901000000", { "/offers/public": kept })];
  assert.deepEqual(compare(withText, live({ "/offers/public": flat(60000) })), []);
});

test("an event from the live page cites the live page, not an archive, and passes the dataset's checks", () => {
  const [change] = compare(OBSERVATIONS, live({ "/annual_fee": fee(79500) }));
  const timeline = assembleTimeline(ID, TARGET, OBSERVATIONS, [FEE_CHANGE, change], TODAY);
  const event = timeline.events.find((e) => e.key === "2026-12-annual-fee");
  assert.deepEqual(event?.sources, [
    { url: LIVE_PAGE, archive_url: null, type: "primary", kind: "official-page", accessed: TODAY, quote: "quote for /annual_fee" },
  ]);
  assert.equal(event?.note, `First seen on the live page on ${TODAY}; the snapshot of 20200301000000 still showed the previous value.`);
  assert.deepEqual(checkTimeline(createSchemaValidator(), timeline), []);
});

test("each final earn rate is quoted from its newest reading, the live page's when it changed the rate", () => {
  const quoted = (timestamp: string, quote: string) => {
    const o = obs(timestamp, { "/earn/hotels": rate("hotels", 26), "/earn/dining": rate("dining", 3) });
    o.quotes.set("/earn/hotels", quote);
    return o;
  };
  const archived = [quoted("20160101000000", "Earn 26 points total per $1 at IHG"), quoted("20250101000000", "Earn up to 26 points total per $1 at IHG")];
  assert.equal(finalEarnQuotes(archived, []).get("/earn/hotels"), "Earn up to 26 points total per $1 at IHG");
  const now = live({ "/earn/dining": rate("dining", 4) });
  now.quotes.set("/earn/dining", "Earn up to 4X on dining");
  const changes = liveChanges(archived, detectChanges(archived), now);
  assert.equal(finalEarnQuotes(archived, changes).get("/earn/dining"), "Earn up to 4X on dining");
});
