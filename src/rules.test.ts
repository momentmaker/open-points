import { test } from "node:test";
import assert from "node:assert/strict";
import { loadDataset } from "./dataset.js";
import { addWindow, eligibility, type HistoryEntry } from "./rules.js";
import { cardState, issuerState, ruleState, smallWorld, source, timeline, writeData } from "./test-fixtures.js";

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
  const rule = ruleState({ params: { max_existing: 0, window: { months: 6 }, counts: { issuers: "same", segments: ["personal"], reports_to_personal_credit: null, authorized_user: false } } });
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
