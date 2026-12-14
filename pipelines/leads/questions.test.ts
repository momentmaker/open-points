import { test } from "node:test";
import assert from "node:assert/strict";
import type { Timeline } from "../../src/replay.js";
import { describeValue, questionsFor } from "./questions.js";

const fee = (amount: number) => ({ amount, currency: "USD", tax_included: null, first_year_waived: false, waiver_condition: null });
const offer = (points: number, spend: number, months: number) => ({
  tiers: [{ spend: { amount: spend, currency: "USD" }, months, rewards: [{ type: "points", points, program: "us/programs/amex-mr" }] }],
  eligibility_text: null,
  via: null,
});
const event = (key: string, effective: Timeline["events"][number]["effective"], path: string, from: unknown, to: unknown) => ({
  key,
  announced: null,
  effective,
  audience: "new" as const,
  changes: [{ op: "set" as const, path, from, to }],
  sources: [],
  note: null,
});
const TIMELINE = {
  $schema: "x",
  id: "us/cards/amex/platinum",
  initial: { effective: "2019-10-01", state: {}, sources: [] },
  events: [
    event("2021-08-annual-fee", { not_before: "2020-12-21", not_after: "2021-08-27" }, "/annual_fee", fee(55000), fee(69500)),
    event("2022-07-offers-public", "2022-07-18", "/offers/public", offer(125000, 600000, 6), offer(100000, 600000, 6)),
  ],
} as Timeline;

test("values are described the way a person would search for them", () => {
  assert.equal(describeValue("/annual_fee", fee(69500)), "$695");
  assert.equal(describeValue("/offers/public", offer(100000, 600000, 6)), "100,000 points after $6,000 in 6 months");
  assert.equal(describeValue("/earn/dining", { points: 4 }), "4x");
  assert.equal(describeValue("/fx_fee_bps", 0), "no foreign transaction fee");
});

test("an offer stated as a ceiling is described as up to", () => {
  const ceiling = offer(85000, 600000, 6);
  (ceiling.tiers[0] as Record<string, unknown>).up_to = true;
  assert.equal(describeValue("/offers/public", ceiling), "up to 85,000 points after $6,000 in 6 months");
});

test("free nights, mixed rewards and later tiers are described", () => {
  const tier = (spend: number, months: number, rewards: object[]) => ({ spend: { amount: spend, currency: "USD" }, months, rewards });
  const nights = (label: string) => ({ type: "certificate", label });
  const points = (n: number) => ({ type: "points", points: n, program: "global/programs/hilton-honors" });
  const value = (...tiers: object[]) => ({ tiers, eligibility_text: null, via: null });
  assert.equal(describeValue("/offers/public", value(tier(500000, 3, [nights("4 free nights at any Category 1-4 Hyatt hotel")]))), "4 free nights at any Category 1-4 Hyatt hotel after $5,000 in 3 months");
  assert.equal(describeValue("/offers/public", value(tier(300000, 6, [points(130000), nights("Free Night Reward")]))), "130,000 points + Free Night Reward after $3,000 in 6 months");
  assert.equal(
    describeValue("/offers/public", value(tier(500000, 3, [nights("3 free nights")]), tier(1500000, 6, [nights("2 free nights")]))),
    "3 free nights after $5,000 in 3 months, then 2 free nights after $15,000 in 6 months",
  );
});

test("a wide window gets a dating question for new applicants and existing cardholders", () => {
  const questions = questionsFor(TIMELINE, "The Platinum Card from American Express", "2026-12-01");
  assert.ok(questions.some((q) => q.includes("annual fee changed from $550 to $695 between 2020-12-21 and 2021-08-27")));
});

test("every fee change also gets an existing-cardholder question", () => {
  const questions = questionsFor(TIMELINE, "The Platinum Card from American Express", "2026-12-01");
  assert.ok(questions.some((q) => q.startsWith("When did existing cardholders of The Platinum Card from American Express start paying $695")));
});

test("an exactly dated non-fee change gets no question", () => {
  const questions = questionsFor(TIMELINE, "The Platinum Card from American Express", "2026-12-01");
  assert.equal(questions.some((q) => q.includes("100,000 points")), false);
});

test("a stretch of more than a year with no change gets a gap question", () => {
  const questions = questionsFor(TIMELINE, "The Platinum Card from American Express", "2026-12-01");
  assert.ok(questions.some((q) => q.includes("since 2022-07-18")));
  assert.equal(questions.some((q) => q.includes("2026-12-01")), false);
  assert.equal(questions.some((q) => q.includes("between 2019-10-01 and 2020-12-21")), true);
});
