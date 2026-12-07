import { test } from "node:test";
import assert from "node:assert/strict";
import { loadDataset } from "./dataset.js";
import { addWindow, eligibility, rulesGoverning, type HistoryEntry } from "./rules.js";
import { cardState, event, issuerState, ruleState, smallWorld, source, timeline, writeData } from "./test-fixtures.js";

const ASOF = "2026-06-15";
const CARD = "us/cards/test-bank/test-card";
const SIBLING = "us/cards/test-bank/sibling-card";
const OTHER = "us/cards/other-bank/other-card";

function world(rules: Record<string, Record<string, unknown>>) {
  const w = smallWorld();
  w["us/issuers/other-bank"] = timeline("issuer", "us/issuers/other-bank", issuerState({ name: { en: "Other Bank" } }));
  w[SIBLING] = timeline("card", SIBLING, cardState({ name: { en: "Sibling" }, family: "gems" }));
  w[OTHER] = timeline("card", OTHER, cardState({ name: { en: "Other" }, issuer: "us/issuers/other-bank" }));
  for (const [slug, state] of Object.entries(rules)) w[`us/rules/test-bank/${slug}`] = timeline("rule", `us/rules/test-bank/${slug}`, state);
  return loadDataset(writeData(w)).dataset;
}
const opened = (card: HistoryEntry["card"], date: string, extra: Partial<HistoryEntry> = {}): HistoryEntry =>
  ({ card, opened: date, closed: null, bonus_received: "none", authorized_user: false, ...extra });

test("addWindow adds months and clamps to the month's end", () => {
  assert.equal(addWindow("2024-01-31", { months: 1 }), "2024-02-29");
  assert.equal(addWindow("2024-06-15", { months: 24 }), "2026-06-15");
  assert.equal(addWindow("2026-06-15", { days: 90 }), "2026-09-13");
});

test("with no rules, approval and bonus are likely", () => {
  const verdict = eligibility(world({}), CARD, [], { asOf: ASOF });
  assert.deepEqual(verdict, { approval: { status: "likely", reasons: [] }, bonus: { status: "likely", reasons: [] } });
});

test("5/24 blocks with five accounts in 24 months and says when the oldest leaves the window", () => {
  const history = ["2024-08-01", "2025-01-01", "2025-06-01", "2026-01-01", "2026-03-01"].map((d) => opened(OTHER, d));
  const verdict = eligibility(world({ "five-24": ruleState() }), CARD, history, { asOf: ASOF });
  assert.equal(verdict.approval.status, "blocked");
  assert.deepEqual(verdict.approval.reasons.map((r) => [r.rule, r.until]), [["us/rules/test-bank/five-24", "2026-08-01"]]);
  assert.equal(verdict.bonus.status, "likely");
});

test("an account opened exactly 24 months before no longer counts", () => {
  const history = ["2024-06-15", "2025-01-01", "2025-06-01", "2026-01-01", "2026-03-01"].map((d) => opened(OTHER, d));
  assert.equal(eligibility(world({ "five-24": ruleState() }), CARD, history, { asOf: ASOF }).approval.status, "likely");
});

test("closed accounts count toward a new-account limit", () => {
  const history = ["2024-08-01", "2025-01-01", "2025-06-01", "2026-01-01", "2026-03-01"].map((d) => opened(OTHER, d, { closed: "2026-04-01" }));
  assert.equal(eligibility(world({ "five-24": ruleState() }), CARD, history, { asOf: ASOF }).approval.status, "blocked");
});

test("authorized-user accounts count only when the rule says so", () => {
  const history = ["2024-08-01", "2025-01-01", "2025-06-01", "2026-01-01"].map((d) => opened(OTHER, d)).concat(opened(OTHER, "2026-03-01", { authorized_user: true }));
  const counting = ruleState();
  const notCounting = ruleState({ params: { ...ruleState().params, counts: { ...ruleState().params.counts, authorized_user: false } } });
  assert.equal(eligibility(world({ r: counting }), CARD, history, { asOf: ASOF }).approval.status, "blocked");
  assert.equal(eligibility(world({ r: notCounting }), CARD, history, { asOf: ASOF }).approval.status, "likely");
});

test("accounts outside the dataset count by issuer and segment; an unknown reporting flag is uncertain", () => {
  const outside = (reports: boolean | null) => ({ issuer: "Discover", segment: "business" as const, reports_to_personal_credit: reports });
  const four = ["2025-01-01", "2025-06-01", "2026-01-01", "2026-03-01"].map((d) => opened(OTHER, d));
  const rules = { "five-24": ruleState() };
  assert.equal(eligibility(world(rules), CARD, [...four, opened(outside(true), "2026-04-01")], { asOf: ASOF }).approval.status, "blocked");
  assert.equal(eligibility(world(rules), CARD, [...four, opened(outside(false), "2026-04-01")], { asOf: ASOF }).approval.status, "likely");
  const unknown = eligibility(world(rules), CARD, [...four, opened(outside(null), "2026-04-01")], { asOf: ASOF });
  assert.equal(unknown.approval.status, "uncertain");
  assert.match(unknown.approval.reasons[0].summary, /5 or more/);
});

test("a same-issuer limit ignores other issuers' accounts", () => {
  const rule = ruleState({ params: { max_existing: 0, window: { months: 6 }, counts: { issuers: "same", segments: ["personal"], reports_to_personal_credit: null, authorized_user: false, card_types: null } } });
  assert.equal(eligibility(world({ r: rule }), CARD, [opened(OTHER, "2026-05-01")], { asOf: ASOF }).approval.status, "likely");
  const blocked = eligibility(world({ r: rule }), CARD, [opened(SIBLING, "2026-05-01")], { asOf: ASOF });
  assert.deepEqual([blocked.approval.status, blocked.approval.reasons[0].until], ["blocked", "2026-11-01"]);
});

test("a holding limit counts open accounts with the issuer and has no until", () => {
  const rule = ruleState({ type: "holding-limit", params: { max_existing: 1, counts: { segments: ["personal"], card_types: null } } });
  const two = [opened(SIBLING, "2020-01-01"), opened(SIBLING, "2021-01-01")];
  const verdict = eligibility(world({ r: rule }), CARD, two, { asOf: ASOF });
  assert.deepEqual([verdict.approval.status, verdict.approval.reasons[0].until], ["blocked", null]);
  assert.equal(eligibility(world({ r: rule }), CARD, [opened(SIBLING, "2020-01-01"), opened(SIBLING, "2021-01-01", { closed: "2022-01-01" })], { asOf: ASOF }).approval.status, "likely");
});

test("exclusive holding blocks while a listed card is open", () => {
  const rule = ruleState({ type: "exclusive-holding", applies_to: { family: "gems" }, params: { while_holding: { family: "gems" } } });
  const w = world({ r: rule });
  assert.equal(eligibility(w, SIBLING, [opened(SIBLING, "2020-01-01")], { asOf: ASOF }).approval.status, "blocked");
  assert.equal(eligibility(w, SIBLING, [opened(SIBLING, "2020-01-01", { closed: "2025-01-01" })], { asOf: ASOF }).approval.status, "likely");
  assert.equal(eligibility(w, CARD, [opened(SIBLING, "2020-01-01")], { asOf: ASOF }).approval.status, "likely");
});

test("exclusive holding can name the card being applied for", () => {
  const rule = ruleState({ type: "exclusive-holding", applies_to: { family: "gems" }, params: { while_holding: "this-card" } });
  const w = world({ r: rule });
  assert.equal(eligibility(w, SIBLING, [opened(SIBLING, "2020-01-01")], { asOf: ASOF }).approval.status, "blocked");
  assert.equal(eligibility(w, SIBLING, [opened(SIBLING, "2020-01-01", { closed: "2025-01-01" })], { asOf: ASOF }).approval.status, "likely");
  assert.equal(eligibility(w, SIBLING, [opened(CARD, "2020-01-01")], { asOf: ASOF }).approval.status, "likely");
});

test("an unverified rule's reason says so", () => {
  const w = smallWorld();
  const blog = source({ type: "secondary", kind: "blog", quote: null, url: "https://blog.example/5-24" });
  const rule = timeline("rule", "us/rules/test-bank/five-24", ruleState());
  rule.initial.sources = [blog];
  w["us/rules/test-bank/five-24"] = rule;
  const history = ["2024-08-01", "2025-01-01", "2025-06-01", "2026-01-01", "2026-03-01"].map((d) => opened("us/cards/test-bank/test-card", d));
  const verdict = eligibility(loadDataset(writeData(w)).dataset, CARD, history, { asOf: ASOF });
  assert.equal(verdict.approval.reasons[0].verified, false);
});

test("unknown card ids fail with the id", () => {
  assert.throws(() => eligibility(world({}), "us/cards/test-bank/nope", [], { asOf: ASOF }), /us\/cards\/test-bank\/nope/);
  assert.throws(() => eligibility(world({}), CARD, [opened("us/cards/x/nope", "2025-01-01")], { asOf: ASOF }), /us\/cards\/x\/nope/);
});

test("a month-end window lifts on the day `until` reports", () => {
  const history = ["2024-02-29", "2025-01-01", "2025-06-01", "2026-01-01", "2026-02-01"].map((d) => opened(OTHER, d));
  const w = world({ "five-24": ruleState() });
  const dayBefore = eligibility(w, CARD, history, { asOf: "2026-02-27" });
  assert.deepEqual([dayBefore.approval.status, dayBefore.approval.reasons[0].until], ["blocked", "2026-02-28"]);
  assert.equal(eligibility(w, CARD, history, { asOf: "2026-02-28" }).approval.status, "likely");
});

test("several accounts with unknown reporting make a new-account limit uncertain", () => {
  const unknown = { issuer: "Discover", segment: "business" as const, reports_to_personal_credit: null };
  const history = [...["2025-06-01", "2026-01-01", "2026-03-01"].map((d) => opened(OTHER, d)), opened(unknown, "2026-04-01"), opened(unknown, "2026-05-01")];
  assert.equal(eligibility(world({ "five-24": ruleState() }), CARD, history, { asOf: ASOF }).approval.status, "uncertain");
});

test("holding limit with card types: known types are filtered, unknown types make it uncertain", () => {
  const rule = ruleState({ type: "holding-limit", params: { max_existing: 1, counts: { segments: ["personal"], card_types: ["charge"] } } });
  const w = smallWorld();
  w["us/cards/test-bank/charge-a"] = timeline("card", "us/cards/test-bank/charge-a", cardState({ name: { en: "A" }, card_type: "charge" }));
  w["us/cards/test-bank/charge-b"] = timeline("card", "us/cards/test-bank/charge-b", cardState({ name: { en: "B" }, card_type: "charge" }));
  w["us/cards/test-bank/unknown-a"] = timeline("card", "us/cards/test-bank/unknown-a", cardState({ name: { en: "UA" }, card_type: null }));
  w["us/cards/test-bank/unknown-b"] = timeline("card", "us/cards/test-bank/unknown-b", cardState({ name: { en: "UB" }, card_type: null }));
  w["us/cards/test-bank/unknown-c"] = timeline("card", "us/cards/test-bank/unknown-c", cardState({ name: { en: "UC" }, card_type: null }));
  w["us/rules/test-bank/r"] = timeline("rule", "us/rules/test-bank/r", rule);
  const dataset = loadDataset(writeData(w)).dataset;
  const id = (s: string) => `us/cards/test-bank/${s}`;
  const run = (...slugs: string[]) => eligibility(dataset, CARD, slugs.map((s) => opened(id(s), "2020-01-01")), { asOf: ASOF }).approval.status;
  assert.equal(run("charge-a", CARD.split("/").pop()!), "likely");
  assert.equal(run("charge-a", "charge-b"), "blocked");
  assert.equal(run("unknown-a", "unknown-b", "unknown-c"), "uncertain");
});

const lifetime = ruleState({ effect: "no-bonus", type: "bonus-lookback", applies_to: { cards: [CARD] }, params: { lookback: "lifetime", trigger: "held", on: "this-card" }, summary: { en: "Welcome offer not available if you have or have had this card." } });
const family48 = ruleState({ effect: "no-bonus", type: "bonus-lookback", applies_to: { family: "gems" }, params: { lookback: { months: 48 }, trigger: "bonus-received", on: { family: "gems" } } });

test("a lifetime rule blocks the bonus for anyone who has held the card, with no until", () => {
  const verdict = eligibility(world({ r: lifetime }), CARD, [opened(CARD, "2015-01-01", { closed: "2016-01-01" })], { asOf: ASOF });
  assert.deepEqual([verdict.bonus.status, verdict.bonus.reasons[0].until, verdict.approval.status], ["blocked", null, "likely"]);
  assert.equal(eligibility(world({ r: lifetime }), CARD, [], { asOf: ASOF }).bonus.status, "likely");
});

test("a 48-month family rule blocks until 48 months after the last family bonus", () => {
  const history = [opened(SIBLING, "2023-01-01", { bonus_received: "2023-04-10" })];
  const sib2 = "us/cards/test-bank/sibling-two";
  const w = smallWorld();
  w[SIBLING] = timeline("card", SIBLING, cardState({ name: { en: "Sibling" }, family: "gems" }));
  w[sib2] = timeline("card", sib2, cardState({ name: { en: "Sibling Two" }, family: "gems" }));
  w["us/rules/test-bank/r"] = timeline("rule", "us/rules/test-bank/r", family48);
  const verdict = eligibility(loadDataset(writeData(w)).dataset, sib2, history, { asOf: ASOF });
  assert.deepEqual([verdict.bonus.status, verdict.bonus.reasons[0].until], ["blocked", "2027-04-10"]);
});

test("an unknown bonus date makes a bonus-received rule uncertain; 'none' clears it", () => {
  assert.equal(eligibility(world({ r: family48 }), SIBLING, [opened(SIBLING, "2024-01-01", { bonus_received: null })], { asOf: ASOF }).bonus.status, "uncertain");
  assert.equal(eligibility(world({ r: family48 }), SIBLING, [opened(SIBLING, "2024-01-01", { bonus_received: "none" })], { asOf: ASOF }).bonus.status, "likely");
});

test("a bonus lookback can name another issuer's cards", () => {
  const cross = ruleState({ effect: "no-bonus", type: "bonus-lookback", applies_to: { cards: [CARD] }, params: { lookback: { months: 24 }, trigger: "bonus-received", on: { cards: [OTHER] } } });
  const verdict = eligibility(world({ r: cross }), CARD, [opened(OTHER, "2025-03-01", { bonus_received: "2025-05-01" })], { asOf: ASOF });
  assert.deepEqual([verdict.bonus.status, verdict.bonus.reasons[0].until], ["blocked", "2027-05-01"]);
});

test("a discretionary rule makes an otherwise-likely verdict uncertain", () => {
  const popup = ruleState({ effect: "no-bonus", type: "discretionary", params: {}, summary: { en: "The issuer may decline the bonus at its discretion." } });
  const verdict = eligibility(world({ r: popup }), CARD, [], { asOf: ASOF });
  assert.deepEqual([verdict.bonus.status, verdict.bonus.reasons[0].summary], ["uncertain", "The issuer may decline the bonus at its discretion."]);
});

test("several blocking rules are all listed, each with its own until", () => {
  const history = ["2024-08-01", "2025-01-01", "2025-06-01", "2026-01-01", "2026-03-01"].map((d) => opened(OTHER, d));
  const sameIssuer = ruleState({ params: { max_existing: 0, window: { months: 6 }, counts: { issuers: "all", segments: ["personal"], reports_to_personal_credit: null, authorized_user: false, card_types: null } } });
  const verdict = eligibility(world({ a: ruleState(), b: sameIssuer }), CARD, history, { asOf: ASOF });
  assert.deepEqual(verdict.approval.reasons.map((r) => [r.rule, r.until]), [["us/rules/test-bank/a", "2026-08-01"], ["us/rules/test-bank/b", "2026-09-01"]]);
});

test("rules are read as of the date: a rule that starts later doesn't apply yet, and a change applies from its date", () => {
  const w = smallWorld();
  const rule = timeline("rule", "us/rules/test-bank/r", ruleState(), [
    event("2026-07-tighter", "2026-07-01", [{ op: "set", path: "/params/max_existing", from: 4, to: 2 }]),
  ]);
  rule.initial.effective = "2026-01-01";
  w["us/rules/test-bank/r"] = rule;
  const dataset = loadDataset(writeData(w)).dataset;
  const three = ["2025-01-01", "2025-06-01", "2026-01-01"].map((d) => opened("us/cards/test-bank/test-card", d));
  assert.equal(eligibility(dataset, CARD, three, { asOf: "2025-12-01" }).approval.status, "likely");
  assert.equal(eligibility(dataset, CARD, three, { asOf: "2026-06-15" }).approval.status, "likely");
  assert.equal(eligibility(dataset, CARD, three, { asOf: "2026-07-15" }).approval.status, "blocked");
});

test("a rule that starts on a date doesn't apply the day before", () => {
  const w = smallWorld();
  const rule = timeline("rule", "us/rules/test-bank/r", ruleState({ params: { max_existing: 0, window: { months: 6 }, counts: { issuers: "all", segments: ["personal"], reports_to_personal_credit: null, authorized_user: false, card_types: null } } }));
  rule.initial.effective = "2026-01-01";
  w["us/rules/test-bank/r"] = rule;
  const dataset = loadDataset(writeData(w)).dataset;
  const history = [opened(CARD, "2025-11-01")];
  assert.equal(eligibility(dataset, CARD, history, { asOf: "2025-12-31" }).approval.status, "likely");
  assert.equal(eligibility(dataset, CARD, history, { asOf: "2026-01-01" }).approval.status, "blocked");
});

test("rulesGoverning lists the active rules that apply to a card", () => {
  const w = world({ "five-24": ruleState(), gems: ruleState({ applies_to: { family: "gems" } }), ended: ruleState({ status: "ended" }) });
  assert.deepEqual(rulesGoverning(w, CARD, { asOf: ASOF }), ["us/rules/test-bank/five-24"]);
  assert.deepEqual(rulesGoverning(w, SIBLING, { asOf: ASOF }), ["us/rules/test-bank/five-24", "us/rules/test-bank/gems"]);
});

test("a history date that isn't a real YYYY-MM-DD date fails with the entry's card and the value", () => {
  const w = world({ "five-24": ruleState() });
  assert.throws(() => eligibility(w, CARD, [opened(OTHER, "2026-4-1")], { asOf: ASOF }), /us\/cards\/other-bank\/other-card.*opened "2026-4-1"/);
  assert.throws(() => eligibility(w, CARD, [opened(OTHER, "2025-01-01", { closed: "04/01/2026" })], { asOf: ASOF }), /other-card.*closed "04\/01\/2026"/);
  assert.throws(() => eligibility(w, CARD, [opened({ issuer: "Discover", segment: "personal", reports_to_personal_credit: true }, "2025-01-01", { bonus_received: "2025-02-30" })], { asOf: ASOF }), /Discover.*bonus_received "2025-02-30"/);
  assert.throws(() => eligibility(w, CARD, [{ card: OTHER } as unknown as HistoryEntry], { asOf: ASOF }), /other-card.*opened/);
});

test("an outside entry's issuer matches a dataset issuer by id or by name, ignoring case", () => {
  const rule = ruleState({ type: "holding-limit", params: { max_existing: 1, counts: { segments: ["personal"], card_types: null } } });
  const outside = (issuer: string) => opened({ issuer, segment: "personal", reports_to_personal_credit: true }, "2020-01-01");
  const run = (issuer: string) => eligibility(world({ r: rule }), CARD, [outside(issuer), outside(issuer)], { asOf: ASOF }).approval.status;
  assert.equal(run("us/issuers/test-bank"), "blocked");
  assert.equal(run("Test Bank"), "blocked");
  assert.equal(run("test bank"), "blocked");
});

test("an outside entry with an unmatched issuer name counts for every-issuer limits, never same-issuer ones", () => {
  const limit = (issuers: string) => ruleState({ params: { max_existing: 0, window: { months: 6 }, counts: { issuers, segments: ["personal"], reports_to_personal_credit: null, authorized_user: false, card_types: null } } });
  const history = [opened({ issuer: "Discover", segment: "personal", reports_to_personal_credit: true }, "2026-05-01")];
  assert.equal(eligibility(world({ r: limit("all") }), CARD, history, { asOf: ASOF }).approval.status, "blocked");
  assert.equal(eligibility(world({ r: limit("same") }), CARD, history, { asOf: ASOF }).approval.status, "likely");
});

test("an outside personal card always reports to personal credit", () => {
  const four = ["2025-01-01", "2025-06-01", "2026-01-01", "2026-03-01"].map((d) => opened(OTHER, d));
  const personal = (reports: boolean | null) => opened({ issuer: "Discover", segment: "personal", reports_to_personal_credit: reports }, "2026-04-01");
  assert.equal(eligibility(world({ "five-24": ruleState() }), CARD, [...four, personal(null)], { asOf: ASOF }).approval.status, "blocked");
  assert.equal(eligibility(world({ "five-24": ruleState() }), CARD, [...four, personal(false)], { asOf: ASOF }).approval.status, "blocked");
});

test("authorized-user accounts don't count toward a holding limit", () => {
  const rule = ruleState({ type: "holding-limit", params: { max_existing: 1, counts: { segments: ["personal"], card_types: null } } });
  const history = [opened(SIBLING, "2020-01-01"), opened(SIBLING, "2021-01-01", { authorized_user: true })];
  assert.equal(eligibility(world({ r: rule }), CARD, history, { asOf: ASOF }).approval.status, "likely");
});

test("an authorized-user account doesn't trigger an exclusive holding", () => {
  const rule = ruleState({ type: "exclusive-holding", applies_to: { family: "gems" }, params: { while_holding: { family: "gems" } } });
  assert.equal(eligibility(world({ r: rule }), SIBLING, [opened(SIBLING, "2021-01-01", { authorized_user: true })], { asOf: ASOF }).approval.status, "likely");
});

test("an authorized-user account doesn't trigger a bonus lookback", () => {
  assert.equal(eligibility(world({ r: lifetime }), CARD, [opened(CARD, "2021-01-01", { authorized_user: true })], { asOf: ASOF }).bonus.status, "likely");
  assert.equal(eligibility(world({ r: family48 }), SIBLING, [opened(SIBLING, "2024-01-01", { authorized_user: true, bonus_received: "2024-03-01" })], { asOf: ASOF }).bonus.status, "likely");
});

test("an unknown bonus is uncertain while the account was open inside the lookback, even if opened before it", () => {
  const unknown = (extra: Partial<HistoryEntry>) => eligibility(world({ r: family48 }), SIBLING, [opened(SIBLING, "2022-05-01", { bonus_received: null, ...extra })], { asOf: ASOF }).bonus.status;
  assert.equal(unknown({}), "uncertain");
  assert.equal(unknown({ closed: "2023-01-01" }), "uncertain");
  assert.equal(unknown({ closed: "2022-06-01" }), "likely");
});

test("under a lifetime bonus-received rule, any account with an unknown bonus is uncertain", () => {
  const ever = ruleState({ effect: "no-bonus", type: "bonus-lookback", applies_to: { cards: [CARD] }, params: { lookback: "lifetime", trigger: "bonus-received", on: "this-card" } });
  assert.equal(eligibility(world({ r: ever }), CARD, [opened(CARD, "2010-01-01", { closed: "2011-01-01", bonus_received: null })], { asOf: ASOF }).bonus.status, "uncertain");
});

test("a new-account limit with card types counts only those types; an unknown type is uncertain", () => {
  const twoNinety = ruleState({ params: { max_existing: 1, window: { days: 90 }, counts: { issuers: "same", segments: ["personal", "business"], reports_to_personal_credit: null, authorized_user: false, card_types: ["credit"] } } });
  const w = smallWorld();
  for (const [slug, type] of [["charge-a", "charge"], ["charge-b", "charge"], ["credit-a", "credit"], ["credit-b", "credit"], ["unknown-a", null]] as const) {
    w[`us/cards/test-bank/${slug}`] = timeline("card", `us/cards/test-bank/${slug}`, cardState({ name: { en: slug }, card_type: type }));
  }
  w["us/rules/test-bank/r"] = timeline("rule", "us/rules/test-bank/r", twoNinety);
  const dataset = loadDataset(writeData(w)).dataset;
  const run = (a: string, b: string) => eligibility(dataset, CARD, [opened(`us/cards/test-bank/${a}`, "2026-05-01"), opened(`us/cards/test-bank/${b}`, "2026-06-01")], { asOf: ASOF }).approval.status;
  assert.equal(run("charge-a", "charge-b"), "likely");
  assert.equal(run("credit-a", "credit-b"), "blocked");
  assert.equal(run("credit-a", "unknown-a"), "uncertain");
});

function ruleWorld(rule: ReturnType<typeof timeline>) {
  const w = smallWorld();
  w[rule.id] = rule;
  return loadDataset(writeData(w)).dataset;
}

test("a rule that starts some time in a month is uncertain during that month when it would block", () => {
  const rule = timeline("rule", "us/rules/test-bank/r", ruleState({ params: { max_existing: 0, window: { months: 6 }, counts: { issuers: "all", segments: ["personal"], reports_to_personal_credit: null, authorized_user: false, card_types: null } } }));
  rule.initial.effective = "2026-06";
  const dataset = ruleWorld(rule);
  const history = [opened(CARD, "2026-05-01")];
  const during = eligibility(dataset, CARD, history, { asOf: "2026-06-15" });
  assert.deepEqual(during.approval.reasons.map((r) => [r.rule, r.status, r.until]), [["us/rules/test-bank/r", "uncertain", null]]);
  assert.equal(eligibility(dataset, CARD, history, { asOf: "2026-05-31" }).approval.status, "likely");
  assert.equal(eligibility(dataset, CARD, history, { asOf: "2026-06-30" }).approval.status, "blocked");
  assert.equal(eligibility(dataset, CARD, [], { asOf: "2026-06-15" }).approval.status, "likely");
});

test("a change dated only to a month is uncertain during that month when it changes the outcome", () => {
  const rule = timeline("rule", "us/rules/test-bank/r", ruleState(), [event("2026-06-tighter", "2026-06", [{ op: "set", path: "/params/max_existing", from: 4, to: 2 }])]);
  const dataset = ruleWorld(rule);
  const three = ["2025-01-01", "2025-06-01", "2026-01-01"].map((d) => opened(CARD, d));
  assert.equal(eligibility(dataset, CARD, three, { asOf: "2026-06-15" }).approval.status, "uncertain");
  assert.equal(eligibility(dataset, CARD, three, { asOf: "2026-05-31" }).approval.status, "likely");
  assert.equal(eligibility(dataset, CARD, three, { asOf: "2026-07-01" }).approval.status, "blocked");
  assert.equal(eligibility(dataset, CARD, three.slice(0, 2), { asOf: "2026-06-15" }).approval.status, "likely");
});

test("a pending change that blocks either way stays blocked, until the later of the two dates", () => {
  const rule = timeline("rule", "us/rules/test-bank/r", ruleState({ params: { max_existing: 0, window: { months: 6 }, counts: { issuers: "all", segments: ["personal"], reports_to_personal_credit: null, authorized_user: false, card_types: null } } }), [
    event("2026-06-longer", "2026-06", [{ op: "set", path: "/params/window/months", from: 6, to: 12 }]),
  ]);
  const verdict = eligibility(ruleWorld(rule), CARD, [opened(CARD, "2026-03-01")], { asOf: "2026-06-15" });
  assert.deepEqual([verdict.approval.status, verdict.approval.reasons[0].until], ["blocked", "2027-03-01"]);
});

test("rulesGoverning counts a rule that may already have started", () => {
  const rule = timeline("rule", "us/rules/test-bank/r", ruleState());
  rule.initial.effective = "2026-06";
  const dataset = ruleWorld(rule);
  assert.deepEqual(rulesGoverning(dataset, CARD, { asOf: "2026-06-15" }), ["us/rules/test-bank/r"]);
  assert.deepEqual(rulesGoverning(dataset, CARD, { asOf: "2026-05-31" }), []);
});

test("an opened-trigger lookback blocks until the lookback after the latest matching opening", () => {
  const ninety = ruleState({ effect: "no-bonus", type: "bonus-lookback", applies_to: { cards: [CARD] }, params: { lookback: { days: 90 }, trigger: "opened", on: { cards: [OTHER] } } });
  const verdict = eligibility(world({ r: ninety }), CARD, [opened(OTHER, "2026-01-01"), opened(OTHER, "2026-04-01")], { asOf: ASOF });
  assert.deepEqual([verdict.bonus.status, verdict.bonus.reasons[0].until], ["blocked", "2026-06-30"]);
  assert.equal(eligibility(world({ r: ninety }), CARD, [opened(OTHER, "2026-03-01")], { asOf: ASOF }).bonus.status, "likely");
});

test("a held-trigger lookback with a window: an open card blocks with no until, a closed one until the lookback after closing", () => {
  const thirty = ruleState({ effect: "no-bonus", type: "bonus-lookback", applies_to: { cards: [CARD] }, params: { lookback: { days: 30 }, trigger: "held", on: { cards: [OTHER] } } });
  const run = (closed: string | null) => eligibility(world({ r: thirty }), CARD, [opened(OTHER, "2020-01-01", { closed })], { asOf: ASOF }).bonus;
  assert.deepEqual([run(null).status, run(null).reasons[0].until], ["blocked", null]);
  assert.deepEqual([run("2026-06-01").status, run("2026-06-01").reasons[0].until], ["blocked", "2026-07-01"]);
  assert.equal(run("2026-05-01").status, "likely");
});
