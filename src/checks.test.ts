import { test } from "node:test";
import assert from "node:assert/strict";
import { checkIdentity, checkInitialNotFuture, checkMoneyCents, checkUsCardCurrency, checkReferences, checkRuleCards, checkScope } from "./checks.js";
import { loadDataset } from "./dataset.js";
import { airlineProgramState, cardState, chartWorld, event, issuerState, ruleState, smallWorld, timeline, tl, writeData } from "./test-fixtures.js";

const CARD = "us/cards/test-bank/test-card";

function load(world: Record<string, unknown>) {
  return loadDataset(writeData(world)).dataset;
}

function messages(issues: { message: string }[]): string {
  return issues.map((i) => i.message).join("\n");
}

test("the small world has no identity, reference or scope issues", () => {
  const dataset = load(smallWorld());
  assert.deepEqual([...checkIdentity(dataset), ...checkReferences(dataset), ...checkScope(dataset)], []);
});

test("an id that does not match the file path is reported", () => {
  const world = smallWorld();
  tl(world, CARD).id = "us/cards/test-bank/other";
  assert.match(messages(checkIdentity(load(world))), /does not match its path/);
});

test("a repeated event key is reported", () => {
  const world = smallWorld();
  tl(world, CARD).events = [
    event("fx", "2021-01-01", [{ op: "set", path: "/fx_fee_bps", from: 0, to: 300 }]),
    event("fx", "2022-01-01", [{ op: "set", path: "/fx_fee_bps", from: 300, to: 0 }]),
  ];
  assert.match(messages(checkIdentity(load(world))), /event key "fx" is used more than once/);
});

test("a reference to a missing entity is reported", () => {
  const world = smallWorld();
  tl(world, CARD).initial.state.issuer = "us/issuers/nobody";
  assert.match(messages(checkReferences(load(world))), /issuer → "us\/issuers\/nobody": no such issuer/);
});

test("a reference to the wrong kind of entity is reported", () => {
  const world = smallWorld();
  tl(world, CARD).initial.state.program = "global/carriers/xa";
  assert.match(messages(checkReferences(load(world))), /is a carrier, expected a program/);
});

test("an earn category missing from the taxonomy is reported", () => {
  const world = smallWorld();
  tl(world, CARD).initial.state.earn.dining.category = "dinner";
  assert.match(messages(checkReferences(load(world))), /earn\.dining\.category "dinner" is not in global\/taxonomy\/categories/);
});

test("an alliance member without a carrier file is reported", () => {
  const world = smallWorld();
  tl(world, "global/alliances/test-alliance").initial.state.members.zz = true;
  assert.match(messages(checkReferences(load(world))), /members\.zz → "global\/carriers\/zz": no such carrier/);
});

test("a reference introduced by a later event is checked too", () => {
  const world = smallWorld();
  tl(world, CARD).events = [
    event("moved", "2022-01-01", [{ op: "set", path: "/program", from: "us/programs/test-points", to: "us/programs/gone" }]),
  ];
  assert.match(messages(checkReferences(load(world))), /no such program/);
});

test("a card-specific ratio for a missing card is reported", () => {
  const world = smallWorld();
  tl(world, "us/transfers/test-points/xa-miles").initial.state.ratio_by_card = { "us/cards/test-bank/gone": { from: 1, to: 1 } };
  assert.match(messages(checkReferences(load(world))), /ratio_by_card\.us\/cards\/test-bank\/gone → "us\/cards\/test-bank\/gone": no such card/);
});

test("a card-specific ratio for a card that exists passes", () => {
  const world = smallWorld();
  tl(world, "us/transfers/test-points/xa-miles").initial.state.ratio_by_card = { [CARD]: { from: 1, to: 1 } };
  assert.deepEqual(checkReferences(load(world)), []);
});

test("a card whose points cannot reach an airline is out of scope", () => {
  const world = smallWorld();
  delete world["us/transfers/test-points/xa-miles"];
  delete world["us/transfers/test-points/hotel-points"];
  assert.match(messages(checkScope(load(world))), /out of scope/);
});

test("a card that earns airline miles directly is in scope", () => {
  const world = smallWorld();
  world["us/cards/test-bank/air-card"] = timeline(
    "card",
    "us/cards/test-bank/air-card",
    cardState({ program: "global/programs/xa-miles" }),
  );
  assert.deepEqual(checkScope(load(world)), []);
});

test("a transfer that has ended still counts if it was active earlier", () => {
  const world = smallWorld();
  delete world["us/transfers/test-points/hotel-points"];
  tl(world, "us/transfers/test-points/xa-miles").events = [
    event("ended", "2024-06-01", [{ op: "set", path: "/status", from: "active", to: "ended" }]),
  ];
  assert.deepEqual(checkScope(load(world)), []);
});

test("an airline program operated by a missing carrier is reported", () => {
  const world = smallWorld();
  world["global/programs/zz-miles"] = timeline("program", "global/programs/zz-miles", airlineProgramState("global/carriers/zz"));
  assert.match(messages(checkReferences(load(world))), /operator → "global\/carriers\/zz": no such carrier/);
});

test("a rule's issuer and card ids must exist", () => {
  const world = smallWorld();
  world["us/rules/test-bank/r"] = timeline("rule", "us/rules/test-bank/r", ruleState({ issuer: "us/issuers/nope", applies_to: { cards: ["us/cards/test-bank/nope"] } }));
  const text = messages(checkReferences(load(world)));
  assert.match(text, /issuer → "us\/issuers\/nope": no such issuer/);
  assert.match(text, /applies_to\.cards\[0\] → "us\/cards\/test-bank\/nope": no such card/);
});

test("a rule applies only to its own issuer's cards, but a bonus lookback may name other issuers' cards", () => {
  const world = smallWorld();
  world["us/issuers/other-bank"] = timeline("issuer", "us/issuers/other-bank", issuerState({ name: { en: "Other" } }));
  world["us/cards/other-bank/other-card"] = timeline("card", "us/cards/other-bank/other-card", cardState({ issuer: "us/issuers/other-bank" }));
  world["us/rules/test-bank/wrong"] = timeline("rule", "us/rules/test-bank/wrong", ruleState({ applies_to: { cards: ["us/cards/other-bank/other-card"] } }));
  world["us/rules/test-bank/cross"] = timeline("rule", "us/rules/test-bank/cross", ruleState({
    effect: "no-bonus", type: "bonus-lookback", applies_to: { cards: ["us/cards/test-bank/test-card"] },
    params: { lookback: { months: 24 }, trigger: "bonus-received", on: { cards: ["us/cards/other-bank/other-card"] } },
  }));
  const text = messages(checkRuleCards(load(world)));
  assert.match(text, /us\/rules\/test-bank\/wrong.*applies_to.*us\/cards\/other-bank\/other-card.*us\/issuers\/other-bank/);
  assert.doesNotMatch(text, /cross/);
});

test("a rule's while_holding cards must be its own issuer's", () => {
  const world = smallWorld();
  world["us/issuers/other-bank"] = timeline("issuer", "us/issuers/other-bank", issuerState({ name: { en: "Other" } }));
  world["us/cards/other-bank/other-card"] = timeline("card", "us/cards/other-bank/other-card", cardState({ issuer: "us/issuers/other-bank" }));
  world["us/rules/test-bank/r"] = timeline("rule", "us/rules/test-bank/r", ruleState({ type: "exclusive-holding", params: { while_holding: { cards: ["us/cards/other-bank/other-card"] } } }));
  assert.match(messages(checkRuleCards(load(world))), /us\/rules\/test-bank\/r.*params\.while_holding.*us\/cards\/other-bank\/other-card.*us\/issuers\/other-bank/);
});

test("a rule's families must belong to some card of its issuer, in any state", () => {
  const world = smallWorld();
  world["us/issuers/other-bank"] = timeline("issuer", "us/issuers/other-bank", issuerState({ name: { en: "Other" } }));
  world["us/cards/other-bank/other-card"] = timeline("card", "us/cards/other-bank/other-card", cardState({ issuer: "us/issuers/other-bank", family: "rubies" }));
  world["us/cards/test-bank/gem-card"] = timeline("card", "us/cards/test-bank/gem-card", cardState({ family: "none" }), [
    event("renamed", "2024-01-01", [{ op: "set", path: "/family", from: "none", to: "gems" }]),
  ]);
  world["us/rules/test-bank/ok"] = timeline("rule", "us/rules/test-bank/ok", ruleState({ type: "exclusive-holding", applies_to: { family: "gems" }, params: { while_holding: { family: "gems" } } }));
  world["us/rules/test-bank/typo"] = timeline("rule", "us/rules/test-bank/typo", ruleState({ applies_to: { family: "gemz" } }));
  world["us/rules/test-bank/on"] = timeline("rule", "us/rules/test-bank/on", ruleState({ effect: "no-bonus", type: "bonus-lookback", params: { lookback: { months: 48 }, trigger: "bonus-received", on: { family: "rubies" } } }));
  world["us/rules/test-bank/holding"] = timeline("rule", "us/rules/test-bank/holding", ruleState({ type: "exclusive-holding", params: { while_holding: { family: "opals" } } }));
  const text = messages(checkRuleCards(load(world)));
  assert.match(text, /us\/rules\/test-bank\/typo: applies_to\.family "gemz" is not the family of any us\/issuers\/test-bank card/);
  assert.match(text, /us\/rules\/test-bank\/on: params\.on\.family "rubies" is not the family of any us\/issuers\/test-bank card/);
  assert.match(text, /us\/rules\/test-bank\/holding: params\.while_holding\.family "opals"/);
  assert.doesNotMatch(text, /test-bank\/ok/);
});

const offerWith = (spend: number) => ({
  online: { tiers: [{ spend: { amount: spend, currency: "USD" }, months: 3, rewards: [] }] },
});

test("an offer spend that looks like dollars is reported with its dollar reading", () => {
  const world = smallWorld();
  world[CARD] = timeline("card", CARD, cardState({ offers: offerWith(7000) }));
  assert.equal(messages(checkMoneyCents(load(world))), `${CARD}: offer spend 7000 cents ($70) looks like dollars, not cents`);
});

test("an offer spend in cents and a card with no offers pass the money check", () => {
  const world = smallWorld();
  world[CARD] = timeline("card", CARD, cardState({ offers: offerWith(400000) }));
  assert.deepEqual(checkMoneyCents(load(world)), []);
  assert.deepEqual(checkMoneyCents(load(smallWorld())), []);
});

test("an annual fee that looks like dollars is reported, but zero is fine", () => {
  const fee = (amount: number) => ({ amount, currency: "USD", tax_included: null, first_year_waived: false, waiver_condition: null });
  const world = smallWorld();
  world[CARD] = timeline("card", CARD, cardState({ annual_fee: fee(95) }));
  assert.equal(messages(checkMoneyCents(load(world))), `${CARD}: annual fee 95 cents ($0.95) looks like dollars, not cents`);
  world[CARD] = timeline("card", CARD, cardState({ annual_fee: fee(0) }));
  assert.deepEqual(checkMoneyCents(load(world)), []);
});

test("money in a later event's replaced values is checked too, once", () => {
  const world = smallWorld();
  world[CARD] = timeline("card", CARD, cardState({ offers: offerWith(400000) }), [
    event("bump", "2024-01-01", [{ op: "set", path: "/offers/online", from: offerWith(400000).online, to: offerWith(7000).online }]),
  ]);
  assert.equal(messages(checkMoneyCents(load(world))), `${CARD}: offer spend 7000 cents ($70) looks like dollars, not cents`);
});

test("a US card's money in a currency other than USD is reported with its path", () => {
  const world = smallWorld();
  const state = cardState();
  state.earn.dining.per.currency = "IHG";
  world[CARD] = timeline("card", CARD, state);
  assert.equal(messages(checkUsCardCurrency(load(world))), `${CARD}: earn.dining.per currency "IHG" is not USD`);
});

test("non-USD money in an event, a cap, a minimum purchase, an offer or a credit is reported once each", () => {
  const world = smallWorld();
  const capped = { ...cardState().earn.dining, cap: { amount: { amount: 150000, currency: "EUR" }, period: "quarter" }, min_transaction: { amount: 500, currency: "GBP" } };
  world[CARD] = timeline("card", CARD, cardState(), [
    event("earn", "2024-01-01", [{ op: "set", path: "/earn/dining", from: cardState().earn.dining, to: capped }]),
    event("offer", "2024-02-01", [{ op: "set", path: "/offers", from: null, to: { public: { tiers: [{ spend: { amount: 400000, currency: "PTS" }, months: 3, rewards: [] }], eligibility_text: null, via: null } } }]),
    event("credit", "2024-03-01", [{ op: "set", path: "/credits", from: null, to: { travel: { type: "statement-credit", amount: { amount: 30000, currency: "CAD" } } } }]),
  ]);
  assert.deepEqual(checkUsCardCurrency(load(world)).map((i) => i.message).sort(), [
    `${CARD}: credits.travel.amount currency "CAD" is not USD`,
    `${CARD}: earn.dining.cap.amount currency "EUR" is not USD`,
    `${CARD}: earn.dining.min_transaction currency "GBP" is not USD`,
    `${CARD}: offers.public.tiers.0.spend currency "PTS" is not USD`,
  ]);
});

test("US cards in USD pass the currency check", () => {
  assert.deepEqual(checkUsCardCurrency(load(smallWorld())), []);
});

const TODAY = "2026-12-12";
const RULE = "us/rules/test-bank/test-rule";

function worldWithRule() {
  const world = chartWorld();
  world[RULE] = timeline("rule", RULE, ruleState());
  return world;
}

test("an initial state that starts after today is reported for every kind the tools depend on", () => {
  const ids = ["global/programs/xa-miles", "global/transfers/hotel-points/xa-miles", "global/carriers/xa", "global/alliances/test-alliance", RULE, "us/issuers/test-bank"];
  for (const id of ids) {
    const world = worldWithRule();
    tl(world, id).initial.effective = "2026-12-13";
    assert.deepEqual(
      checkInitialNotFuture(load(world), TODAY).map((i) => i.message),
      [`initial: effective "2026-12-13" ends after today (${TODAY}): until then it has no state, so routes, award prices and eligibility answer unknown for everyone; record it once it has taken effect, or for a transfer, record it now as announced with an event that makes it active`],
      id,
    );
  }
});

test("an initial window or month that hasn't ended by today is reported", () => {
  for (const effective of ["2026-12", "2026", { not_before: "2026-12-01", not_after: "2026-12-20" }]) {
    const world = worldWithRule();
    tl(world, "global/programs/xa-miles").initial.effective = effective;
    assert.equal(checkInitialNotFuture(load(world), TODAY).length, 1, JSON.stringify(effective));
  }
});

test("an initial state that has taken effect by today is fine", () => {
  for (const effective of ["2026-12-12", "2026-11", { not_before: "2026-12-01", not_after: "2026-12-12" }]) {
    const world = worldWithRule();
    tl(world, "global/programs/xa-miles").initial.effective = effective;
    assert.deepEqual(checkInitialNotFuture(load(world), TODAY), [], JSON.stringify(effective));
  }
});

test("a card or a chart may start after today, since only its own answers wait for it", () => {
  const world = worldWithRule();
  for (const id of [CARD, "global/award-charts/xa-miles", "global/hotel-charts/hotel-points"]) tl(world, id).initial.effective = "2027-01-01";
  assert.deepEqual(checkInitialNotFuture(load(world), TODAY), []);
});
