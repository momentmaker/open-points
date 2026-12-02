import { test } from "node:test";
import assert from "node:assert/strict";
import { earnKey, flattenFacts, toCardFacts } from "./facts.js";
import { sampleExtraction } from "./fixtures.js";

const PROGRAM = "us/programs/chase-ur";

test("extracted values become card-state fragments in the dataset's shape", () => {
  const facts = toCardFacts(sampleExtraction(), PROGRAM);
  assert.deepEqual(facts.annual_fee, {
    amount: 55000,
    currency: "USD",
    tax_included: null,
    first_year_waived: false,
    waiver_condition: null,
  });
  assert.deepEqual(facts.earn?.dining, {
    label: "3X points on dining",
    category: "dining",
    points: 3,
    per: { amount: 100, currency: "USD" },
    rounding: null,
    cap: null,
    min_transaction: null,
    cap_group: null,
    channel: "any",
    rotating: false,
    auto_top_category: false,
  });
  assert.deepEqual(facts.offers?.public.tiers[0].rewards, [{ type: "points", points: 50000, program: PROGRAM }]);
});

test("unknown values are left out rather than written as null", () => {
  const extraction = sampleExtraction();
  extraction.fx_fee_bps.value = null;
  extraction.earn = [];
  const facts = toCardFacts(extraction, PROGRAM);
  assert.equal("fx_fee_bps" in facts, false);
  assert.equal("earn" in facts, false);
});

test("portal-only rates get their own key", () => {
  assert.equal(earnKey("travel", "portal"), "travel-portal");
  assert.equal(earnKey("travel", "any"), "travel");
});

test("flattenFacts produces comparable scalar values", () => {
  assert.deepEqual(flattenFacts(toCardFacts(sampleExtraction(), PROGRAM)), {
    name: "Chase Sapphire Reserve",
    network: "visa",
    "annual_fee.amount": 55000,
    fx_fee_bps: 0,
    "earn.dining": 3,
    "offer.public.points": 50000,
    "offer.public.spend": 400000,
    "offer.public.months": 3,
  });
});

test("a rotating bonus is not taken as the card's base rate", () => {
  const extraction = sampleExtraction();
  const base = { ...extraction.earn[0], label: "1% on all other purchases", category: "other", points: 1, quote: "1% on all other purchases" };
  extraction.earn = [{ ...base, label: "5% in rotating categories", points: 5, rotating: true, quote: "5% in rotating categories" }, base];
  assert.deepEqual(Object.keys(toCardFacts(extraction, PROGRAM).earn ?? {}), ["other"]);
  assert.equal(toCardFacts(extraction, PROGRAM).earn?.other.points, 1);
});

test("a rate's spending cap is kept with its period", () => {
  const extraction = sampleExtraction();
  extraction.earn = [{ ...extraction.earn[0], category: "travel", cap: { amount_minor: 15_000_000, period: "cardmember-year" } }];
  assert.deepEqual(toCardFacts(extraction, PROGRAM).earn?.travel.cap, {
    amount: { amount: 15_000_000, currency: "USD" },
    period: "cardmember-year",
  });
});

test("a rotating bonus is kept as one 'rotating' rate", () => {
  const extraction = sampleExtraction();
  const base = { ...extraction.earn[0], category: "other", points: 1, quote: "1% on all other purchases" };
  extraction.earn = [{ ...base, category: "rotating", points: 5, rotating: true, quote: "5% in rotating categories" }, base];
  assert.deepEqual(Object.keys(toCardFacts(extraction, PROGRAM).earn ?? {}).sort(), ["other", "rotating"]);
});

test("a points program written where a currency belongs falls back to the market's currency", () => {
  const extraction = sampleExtraction();
  extraction.earn = [{ ...extraction.earn[0], currency: "MR" }];
  extraction.public_offer.value = { points: 125000, spend_minor: 800000, currency: "points", months: 6 };
  const facts = toCardFacts(extraction, PROGRAM);
  assert.equal(facts.earn?.dining.per.currency, "USD");
  assert.equal(facts.offers?.public.tiers[0].spend.currency, "USD");
  assert.equal(toCardFacts(extraction, PROGRAM, "JPY").earn?.dining.per.currency, "JPY");
});

test("a minimum purchase and cap group are carried into the rate", () => {
  const extraction = sampleExtraction();
  extraction.earn = [{ ...extraction.earn[0], category: "other", min_transaction_minor: 500000, cap_group: "bonus-2x" }];
  const rate = toCardFacts(extraction, PROGRAM).earn?.["large-purchases"];
  assert.deepEqual(rate?.min_transaction, { amount: 500000, currency: "USD" });
  assert.equal(rate?.cap_group, "bonus-2x");
});

test("a messy cap group is turned into a slug", () => {
  const extraction = sampleExtraction();
  extraction.earn = [{ ...extraction.earn[0], cap_group: " Bonus 2X " }];
  assert.equal(toCardFacts(extraction, PROGRAM).earn?.dining.cap_group, "bonus-2x");
});

test("a cap group with no usable characters is null", () => {
  const extraction = sampleExtraction();
  extraction.earn = [{ ...extraction.earn[0], cap_group: "  " }];
  assert.equal(toCardFacts(extraction, PROGRAM).earn?.dining.cap_group, null);
});

test("a rate with a minimum purchase gets its own key", () => {
  assert.equal(earnKey("other", "any", 500000), "large-purchases");
  assert.equal(earnKey("dining", "any", 2500000), "dining-min-25000");
  assert.equal(earnKey("dining", "portal", 2500000), "dining-min-25000-portal");
});

test("the same category with and without a minimum purchase are two rates", () => {
  const extraction = sampleExtraction();
  const base = extraction.earn[0];
  extraction.earn = [base, { ...base, points: 5, min_transaction_minor: 1000000 }];
  assert.deepEqual(Object.keys(toCardFacts(extraction, PROGRAM).earn ?? {}).sort(), ["dining", "dining-min-10000"]);
});
