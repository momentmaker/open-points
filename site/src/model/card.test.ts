import { test } from "node:test";
import assert from "node:assert/strict";
import { cardView as maybeCardView, displayName } from "./card.js";
import { baseEntities, card, cardState, dataset, earnRate, entity, event, fixtureDataset, knownCardView, offer, pointsReward, PREMIER, premierCard, upTo } from "./fixtures.js";

const cardView = knownCardView;

test("a card with no record yet as of today has no view", () => {
  const ds = dataset([...baseEntities(), entity(PREMIER, cardState(), [], "2027-01-01")]);
  assert.equal(maybeCardView(ds, PREMIER, "2026-12-09", null), null);
});

test("the summary states fee and offer with the date, answer first", () => {
  const view = cardView(fixtureDataset(), "us/cards/test-bank/premier", "2026-12-09", null);
  assert.equal(view.summary, "As of Dec 9, 2026, the Test Bank Premier has a $795 annual fee and a 125,000-point welcome offer after $6,000 in 3 months, the highest of 3 offers we've recorded since Jan 1, 2019. Its points are Test Points, which transfer to 1 program.");
});

test("a card name that already starts with the issuer's name isn't doubled", () => {
  const view = cardView(fixtureDataset({ name: "Test Bank Premier" }), "us/cards/test-bank/premier", "2026-12-09", null);
  assert.match(view.summary, /^As of Dec 9, 2026, the Test Bank Premier has /);
  assert.equal(displayName("Chase", "Chase Sapphire Reserve"), "Chase Sapphire Reserve");
  assert.equal(displayName("Citi", "Citigold"), "Citi Citigold");
});

test("a card with no public offer says so and has no standing", () => {
  const view = cardView(fixtureDataset({ offers: null }), "us/cards/test-bank/premier", "2026-12-09", null);
  assert.equal(view.offer, null);
  assert.equal(view.standing, null);
  assert.match(view.summary, /no public welcome offer recorded/);
});

test("extra rewards and an end date appear on the offer", () => {
  const view = cardView(fixtureDataset({ withFreeNight: true, ends: "2027-01-13" }), "us/cards/test-bank/premier", "2026-12-09", null);
  assert.deepEqual(view.offer?.extras, ["Free Night Reward"]);
  assert.equal(view.offer?.ends, "2027-01-13");
  assert.match(view.summary, /plus a Free Night Reward/);
  assert.match(view.summary, /ends Jan 13, 2027/);
});

test("an offer whose end date has passed is treated as ended, not current", () => {
  const view = cardView(fixtureDataset({ ends: "2026-12-01" }), PREMIER, "2026-12-09", null);
  assert.equal(view.offer, null);
  assert.equal(view.standing, null);
  assert.equal(view.offerEnded, "2026-12-01");
  assert.equal(view.summary, "As of Dec 9, 2026, the Test Bank Premier has a $795 annual fee; its last recorded welcome offer ended Dec 1, 2026. Its points are Test Points, which transfer to 1 program.");
});

test("an offer that ends today is still current", () => {
  const view = cardView(fixtureDataset({ ends: "2026-12-09" }), PREMIER, "2026-12-09", null);
  assert.equal(view.offer?.ends, "2026-12-09");
  assert.equal(view.offerEnded, null);
  assert.match(view.summary, /which ends Dec 9, 2026/);
});

test("an offer with several spend tiers totals its points and lists the tiers", () => {
  const tiered = offer([pointsReward(60000)], 300000, 3);
  (tiered.tiers as object[]).push({ months: 12, rewards: [pointsReward(40000)], spend: { amount: 1000000, currency: "USD" } });
  const ds = dataset([...baseEntities(), card(PREMIER, cardState({ offers: { public: tiered } }))]);
  const view = cardView(ds, PREMIER, "2026-12-09", null);
  assert.deepEqual(view.offer, {
    points: 100000, extras: [], spendCents: null, months: null, upTo: false, ends: null,
    tiers: [{ points: 60000, spendCents: 300000, months: 3 }, { points: 40000, spendCents: 1000000, months: 12 }],
  });
  assert.match(view.summary, /has a \$550 annual fee and a welcome offer of up to 100,000 points across 2 spend tiers\. /);
});

test("an up-to offer says it varies by applicant and has no standing, but stays in the offer history", () => {
  const view = cardView(fixtureDataset({ latestUpTo: true }), PREMIER, "2026-12-09", null);
  assert.equal(view.offer?.upTo, true);
  assert.equal(view.standing, null);
  assert.deepEqual(view.offerSeries.map((p) => [p.points, p.upTo]), [[50000, false], [60000, false], [125000, true]]);
  assert.equal(view.summary, "As of Dec 9, 2026, the Test Bank Premier has a $795 annual fee and a welcome offer of up to 125,000 points (varies by applicant) after $6,000 in 3 months. Its points are Test Points, which transfer to 1 program.");
});

test("a flat offer is ranked only against earlier flat offers, not an earlier up-to ceiling", () => {
  const first = offer([pointsReward(60000)], 400000, 3);
  const ceiling = upTo(offer([pointsReward(200000)], 1500000, 3));
  const now = offer([pointsReward(125000)], 600000, 3);
  const ds = dataset([...baseEntities(), card(PREMIER, cardState({ offers: { public: first } }), [
    event("2024-01-offers-public", "2024-01-01", [{ op: "set", path: "/offers/public", from: first, to: ceiling }]),
    event("2026-10-offers-public", "2026-10-01", [{ op: "set", path: "/offers/public", from: ceiling, to: now }]),
  ])]);
  const view = cardView(ds, PREMIER, "2026-12-09", null);
  assert.deepEqual(view.standing, { kind: "highest", count: 2, since: "2019-01-01" });
  assert.equal(view.offerSeries.length, 3);
  assert.match(view.summary, /the highest of 2 offers we've recorded since Jan 1, 2019\./);
});

test("a tiered up-to offer says both that it varies and how many tiers it has", () => {
  const tiered = offer([pointsReward(60000)], 300000, 3);
  (tiered.tiers as object[]).push({ months: 12, rewards: [pointsReward(40000)], spend: { amount: 1000000, currency: "USD" } });
  const view = cardView(dataset([...baseEntities(), card(PREMIER, cardState({ offers: { public: upTo(tiered) } }))]), PREMIER, "2026-12-09", null);
  assert.match(view.summary, /a welcome offer of up to 100,000 points \(varies by applicant\) across 2 spend tiers\. /);
});

test("a closed card says so first", () => {
  const view = cardView(fixtureDataset({ status: "closed-to-new" }), "us/cards/test-bank/premier", "2026-12-09", null);
  assert.match(view.summary, /^The Test Bank Premier is closed to new applicants\./);
});

test("a card that isn't open to new applicants has no offer, no standing and no offer clause", () => {
  for (const status of ["closed-to-new", "product-change-only", "discontinued"] as const) {
    const view = cardView(fixtureDataset({ status }), "us/cards/test-bank/premier", "2026-12-09", null);
    assert.equal(view.offer, null, status);
    assert.equal(view.standing, null, status);
    assert.doesNotMatch(view.summary, /welcome offer/, status);
    assert.match(view.summary, /As of Dec 9, 2026, the Test Bank Premier has a \$795 annual fee\. Its points are Test Points, which transfer to 1 program\.$/, status);
  }
});

test("a discontinued card says so first", () => {
  const view = cardView(fixtureDataset({ status: "discontinued" }), "us/cards/test-bank/premier", "2026-12-09", null);
  assert.match(view.summary, /^The Test Bank Premier is discontinued\./);
});

test("an event pending today is on the timeline as uncertain, not in the current terms", () => {
  const view = cardView(fixtureDataset({ pendingFee: { not_before: "2026-12-01", not_after: "2026-12-31", cents: 89500 } }), "us/cards/test-bank/premier", "2026-12-09", null);
  assert.equal(view.fee.cents, 79500);
  const pending = view.timeline.find((t) => t.kind === "fee" && !t.exact);
  assert.ok(pending);
  assert.equal(pending.end, "2026-12-31");
  assert.equal(pending.pending, true);
  assert.ok(view.timeline.filter((t) => t !== pending).every((t) => !t.pending));
});

test("an event whose window ends today has happened and is in the current terms", () => {
  const view = cardView(fixtureDataset({ pendingFee: { not_before: "2026-12-01", not_after: "2026-12-09", cents: 89500 } }), "us/cards/test-bank/premier", "2026-12-09", null);
  assert.equal(view.fee.cents, 89500);
  const fee = view.timeline.find((t) => t.end === "2026-12-09");
  assert.deepEqual([fee?.exact, fee?.pending], [false, false]);
  assert.equal(view.lastChanged, "2026-12-09");
});

test("future events stay off the timeline", () => {
  const view = cardView(fixtureDataset({ pendingFee: { not_before: "2027-01-01", not_after: "2027-01-31", cents: 89500 } }), "us/cards/test-bank/premier", "2026-12-09", null);
  assert.ok(!view.timeline.some((t) => t.start > "2026-12-09"));
});

test("existing-cardholder events are on the timeline with their audience, not in the terms for new applicants", () => {
  const view = cardView(fixtureDataset({ existingFee: "2025-10-26" }), "us/cards/test-bank/premier", "2026-12-09", null);
  assert.ok(view.timeline.some((t) => t.audience === "existing" && t.kind === "fee" && t.text === "Annual fee: $550 → $999"));
  assert.equal(view.fee.cents, 79500);
  assert.deepEqual(view.feeSeries.map((f) => f.cents), [55000, 79500]);
});

test("the timeline is newest first, with words for each change", () => {
  const view = cardView(fixtureDataset(), "us/cards/test-bank/premier", "2026-12-09", null);
  assert.deepEqual(view.timeline.map((t) => [t.end, t.text]), [
    ["2026-10-01", "Welcome offer: 60,000 → 125,000 points"],
    ["2025-06-23", "Annual fee: $550 → $795"],
    ["2021-01-01", "Welcome offer: 50,000 → 60,000 points"],
  ]);
  assert.equal(view.lastChanged, "2026-10-01");
});

test("the watcher's last check is shown when known", () => {
  const view = cardView(fixtureDataset(), "us/cards/test-bank/premier", "2026-12-09", { "us/cards/test-bank/premier": "2026-12-07" });
  assert.equal(view.verified, "2026-12-07");
});

test("current terms, series, earn and transfers come from the data", () => {
  const view = cardView(fixtureDataset(), "us/cards/test-bank/premier", "2026-12-09", null);
  assert.deepEqual(
    [view.issuer, view.slug, view.name, view.issuerName, view.network, view.programId, view.programName, view.status, view.fxBps],
    ["test-bank", "premier", "Premier", "Test Bank", "visa", "us/programs/test-points", "Test Points", "active", 0],
  );
  assert.deepEqual(view.fee, { cents: 79500, firstYearWaived: false });
  assert.deepEqual(view.offer, { points: 125000, extras: [], spendCents: 600000, months: 3, upTo: false, ends: null, tiers: [{ points: 125000, spendCents: 600000, months: 3 }] });
  assert.deepEqual(view.standing, { kind: "highest", count: 3, since: "2019-01-01" });
  assert.deepEqual(view.feeSeries, [{ start: "2019-01-01", end: "2019-01-01", exact: true, cents: 55000 }, { start: "2025-06-23", end: "2025-06-23", exact: true, cents: 79500 }]);
  assert.deepEqual(view.earn.map((e) => [e.category, e.points, e.channel]), [["dining", 3, "any"], ["other", 1, "any"]]);
  assert.deepEqual(view.transfers, [{ programId: "global/programs/test-air", programName: "Test Air", ratio: "1:1" }]);
});

test("rules that govern the card come with their summaries", () => {
  const rule = entity("us/rules/test-bank/five-in-24", {
    issuer: "us/issuers/test-bank", effect: "no-approval", applies_to: { issuer: true }, type: "discretionary", params: {},
    summary: { en: "Test Bank may deny applicants with many recent accounts." }, status: "active",
  });
  const view = cardView(dataset([...baseEntities(), premierCard(), rule]), "us/cards/test-bank/premier", "2026-12-09", null);
  assert.deepEqual(view.rules, [{ id: "us/rules/test-bank/five-in-24", summary: "Test Bank may deny applicants with many recent accounts." }]);
});

test("a rule without an English summary fails loudly", () => {
  const rule = entity("us/rules/test-bank/silent", {
    issuer: "us/issuers/test-bank", effect: "no-approval", applies_to: { issuer: true }, type: "discretionary", params: {}, summary: {}, status: "active",
  });
  assert.throws(() => cardView(dataset([...baseEntities(), premierCard(), rule]), PREMIER, "2026-12-09", null), /us\/rules\/test-bank\/silent.*summary/);
});

test("transfers use the card's own ratio and leave out partners that need another card", () => {
  const transfer = (to: string, extra: Record<string, unknown>) => entity(`us/transfers/test-points/${to}`, {
    annual_cap: null, block_bonus: null, fee: null, from: "us/programs/test-points", increment: null, minimum: 1000,
    ratio: { from: 1, to: 1 }, ratio_by_card: null, requires_any_card: [], status: "active", to: `global/programs/${to}`,
    transfer_time: null, ...extra,
  });
  const program = (slug: string, name: string) => entity(`global/programs/${slug}`, { name: { en: name } });
  const ds = dataset([
    ...baseEntities(), premierCard(), card("us/cards/test-bank/other", cardState({ name: { en: "Other" }, family: "other" })),
    program("test-hotel", "Test Hotel"), program("test-gated", "Test Gated"), program("test-open-to-us", "Test Open To Us"),
    transfer("test-hotel", { ratio_by_card: { [PREMIER]: { from: 4, to: 3 }, "us/cards/test-bank/other": { from: 1, to: 1 } } }),
    transfer("test-gated", { requires_any_card: ["us/cards/test-bank/other"] }),
    transfer("test-open-to-us", { requires_any_card: [PREMIER] }),
  ]);
  const view = cardView(ds, PREMIER, "2026-12-09", null);
  assert.deepEqual(view.transfers.map((t) => [t.programName, t.ratio]), [["Test Air", "1:1"], ["Test Hotel", "4:3"], ["Test Open To Us", "1:1"]]);
  assert.match(view.summary, /which transfer to 3 programs\.$/);
});

test("an unknown card id fails loudly", () => {
  assert.throws(() => cardView(fixtureDataset(), "us/cards/test-bank/nope", "2026-12-09", null), /us\/cards\/test-bank\/nope/);
});

test("an earn rate names its taxonomy category, not the key it's stored under", () => {
  const portal = { ...earnRate("hotels", 10, "10x on hotels booked through the portal"), channel: "portal" };
  const ds = dataset([...baseEntities(), card(PREMIER, cardState({ earn: { "hotels-portal": portal, other: earnRate("other", 1, "1x on everything else") } }))]);
  const view = cardView(ds, PREMIER, "2026-12-09", null);
  assert.deepEqual(view.earn.map((e) => [e.category, e.points, e.channel]), [["hotels", 10, "portal"], ["other", 1, "any"]]);
});

test("an uncertain first record states the day it was in effect by, never the start of its window", () => {
  const view = cardView(fixtureDataset({ firstEffective: { not_before: "2009-10-08", not_after: "2018-12-31" } }), PREMIER, "2026-12-09", null);
  assert.deepEqual(view.offerSeries[0], { start: "2009-10-08", end: "2018-12-31", exact: false, points: 50000, upTo: false, extras: [] });
  assert.deepEqual(view.feeSeries[0], { start: "2009-10-08", end: "2018-12-31", exact: false, cents: 55000 });
  assert.deepEqual(view.standing, { kind: "highest", count: 3, since: "2018-12-31" });
  assert.match(view.summary, /the highest of 3 offers we've recorded since Dec 31, 2018\./);
  assert.doesNotMatch(view.summary, /2009/);
});

test("a name that starts with \"The\" doesn't get a second article", () => {
  const open = cardView(fixtureDataset({ name: "The Premier Card from Test Bank" }), PREMIER, "2026-12-09", null);
  assert.match(open.summary, /^As of Dec 9, 2026, The Premier Card from Test Bank has /);
  const closed = cardView(fixtureDataset({ name: "The Premier Card from Test Bank", status: "closed-to-new" }), PREMIER, "2026-12-09", null);
  assert.match(closed.summary, /^The Premier Card from Test Bank is closed to new applicants\. As of Dec 9, 2026, The Premier Card from Test Bank has /);
});

test("a transfer with an empty list of required cards is open to every card", () => {
  const ds = dataset([...baseEntities().map((e) => (e.id === "us/transfers/test-points/test-air" ? entity(e.id, { ...(e.json as { initial: { state: Record<string, unknown> } }).initial.state, requires_any_card: [] }) : e)), premierCard()]);
  assert.deepEqual(cardView(ds, PREMIER, "2026-12-09", null).transfers.map((t) => t.programName), ["Test Air"]);
});

const NIGHTS = "4 free nights at any Category 1-4 Test hotel";
function nightsDataset(): ReturnType<typeof dataset> {
  const points = offer([pointsReward(30000)], 300000, 3);
  const nights = offer([{ type: "certificate", label: NIGHTS }], 500000, 3);
  return dataset([...baseEntities(), entity(PREMIER, cardState({ offers: { public: points } }), [
    event("2026-11-offers-public", "2026-11-05", [{ op: "set", path: "/offers/public", from: points, to: nights }]),
  ], "2019-01-01")]);
}

test("an offer of free nights reads without an article and keeps its spend", () => {
  const view = cardView(nightsDataset(), PREMIER, "2026-12-09", null);
  assert.match(view.summary, / and a welcome offer of 4 free nights at any Category 1-4 Test hotel after \$5,000 in 3 months/);
});

test("a free-night offer is in the offer history, after the points offers", () => {
  const view = cardView(nightsDataset(), PREMIER, "2026-12-09", null);
  assert.deepEqual(view.offerSeries.map(({ points, extras }) => ({ points, extras })), [
    { points: 30000, extras: [] },
    { points: null, extras: [NIGHTS] },
  ]);
  assert.equal(view.standing, null);
});

test("a change to a free-night offer names the nights", () => {
  const view = cardView(nightsDataset(), PREMIER, "2026-12-09", null);
  assert.deepEqual(view.timeline.map((t) => t.text), [`Welcome offer: 30,000 points → ${NIGHTS}`]);
});
