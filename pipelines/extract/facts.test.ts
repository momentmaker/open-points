import { test } from "node:test";
import assert from "node:assert/strict";
import { earnKey, flattenFacts, programTotalKeys, toCardFacts } from "./facts.js";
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

test("a three-letter program code that isn't a real currency falls back to the market's currency", () => {
  const extraction = sampleExtraction();
  extraction.earn = [{ ...extraction.earn[0], currency: "IHG" }];
  extraction.annual_fee.value = { amount_minor: 9900, currency: "IHG", first_year_waived: false };
  const facts = toCardFacts(extraction, PROGRAM);
  assert.equal(facts.earn?.dining.per.currency, "USD");
  assert.equal(facts.annual_fee?.currency, "USD");
});

test("a real currency the page states is kept", () => {
  const extraction = sampleExtraction();
  extraction.annual_fee.value = { amount_minor: 11000, currency: "JPY", first_year_waived: false };
  assert.equal(toCardFacts(extraction, PROGRAM).annual_fee?.currency, "JPY");
});

const CAP = { amount_minor: 2500000, period: "year" as const };

test("a minimum purchase is carried into the rate", () => {
  const extraction = sampleExtraction();
  extraction.earn = [{ ...extraction.earn[0], category: "other", min_transaction_minor: 500000 }];
  assert.deepEqual(toCardFacts(extraction, PROGRAM).earn?.["large-purchases"].min_transaction, { amount: 500000, currency: "USD" });
});

test("rates the model says share a cap get the same name, taken from the cap", () => {
  const extraction = sampleExtraction();
  const base = extraction.earn[0];
  extraction.earn = [
    { ...base, category: "advertising", cap: CAP, cap_group: "bonus-5x" },
    { ...base, category: "shipping", cap: CAP, cap_group: "office-5x" },
  ];
  const earn = toCardFacts(extraction, PROGRAM).earn ?? {};
  assert.equal(earn.advertising.cap_group, "cap-2500000-year");
  assert.equal(earn.shipping.cap_group, "cap-2500000-year");
});

test("a cap group label without a cap is null", () => {
  const extraction = sampleExtraction();
  extraction.earn = [{ ...extraction.earn[0], cap: null, cap_group: "bonus-5x" }];
  assert.equal(toCardFacts(extraction, PROGRAM).earn?.dining.cap_group, null);
});

test("a cap group of none, or an empty one, is null", () => {
  for (const label of ["none", "  ", null]) {
    const extraction = sampleExtraction();
    extraction.earn = [{ ...extraction.earn[0], cap: CAP, cap_group: label }];
    assert.equal(toCardFacts(extraction, PROGRAM).earn?.dining.cap_group, null);
  }
});

test("a rate with a minimum purchase gets its own key", () => {
  assert.equal(earnKey("other", "any", 500000), "large-purchases");
  assert.equal(earnKey("dining", "any", 2500000), "dining-min-2500000");
  assert.equal(earnKey("dining", "portal", 2500000), "dining-min-2500000-portal");
});

test("the same category with and without a minimum purchase are two rates", () => {
  const extraction = sampleExtraction();
  const base = extraction.earn[0];
  extraction.earn = [base, { ...base, points: 5, min_transaction_minor: 1000000 }];
  assert.deepEqual(Object.keys(toCardFacts(extraction, PROGRAM).earn ?? {}).sort(), ["dining", "dining-min-1000000"]);
});

test("an offer stated as a ceiling carries up_to", () => {
  const extraction = sampleExtraction();
  extraction.public_offer.value = { points: 85000, spend_minor: 600000, currency: "USD", months: 6, up_to: true };
  assert.equal(toCardFacts(extraction, PROGRAM).offers?.public.tiers[0].up_to, true);
});

test("an offer not stated as a ceiling leaves up_to out", () => {
  assert.equal("up_to" in (toCardFacts(sampleExtraction(), PROGRAM).offers?.public.tiers[0] ?? {}), false);
});

test("a rate given only as a total with the program's points is not recorded, and its key is unknown", () => {
  const extraction = sampleExtraction();
  const hotels = { ...extraction.earn[0], category: "hotels", points: 26, includes_program_points: true, quote: "Earn up to 26 points total" };
  extraction.earn = [extraction.earn[0], hotels];
  assert.deepEqual(Object.keys(toCardFacts(extraction, PROGRAM).earn ?? {}), ["dining"]);
  assert.deepEqual([...programTotalKeys(extraction)], ["hotels"]);
});

test("a key the page also gives as the card's own rate is not unknown", () => {
  const extraction = sampleExtraction();
  const own = { ...extraction.earn[0], category: "hotels", points: 10 };
  extraction.earn = [{ ...own, points: 26, includes_program_points: true }, own];
  assert.equal(toCardFacts(extraction, PROGRAM).earn?.hotels.points, 10);
  assert.deepEqual([...programTotalKeys(extraction)], []);
});

test("an offer's end date carries into the facts", () => {
  const extracted = sampleExtraction();
  extracted.public_offer.value = { points: 60000, spend_minor: 400000, currency: "USD", months: 3, ends: "2027-01-13" };
  assert.equal(toCardFacts(extracted, PROGRAM).offers?.public.ends, "2027-01-13");
});

test("an offer without an end date has no ends field", () => {
  const extracted = sampleExtraction();
  extracted.public_offer.value = { points: 60000, spend_minor: 400000, currency: "USD", months: 3, ends: null };
  assert.equal("ends" in (toCardFacts(extracted, PROGRAM).offers?.public ?? {}), false);
});

const HYATT = "global/programs/world-of-hyatt";
const nights = (count: number, label: string) => ({ count, label });

test("an offer of free nights becomes a certificate reward", () => {
  const extracted = sampleExtraction();
  extracted.public_offer.value = { points: null, free_nights: nights(4, "4 free nights at any Category 1-4 Hyatt hotel"), spend_minor: 500000, currency: "USD", months: 3 };
  assert.deepEqual(toCardFacts(extracted, HYATT).offers?.public.tiers, [
    { spend: { amount: 500000, currency: "USD" }, months: 3, rewards: [{ type: "certificate", label: "4 free nights at any Category 1-4 Hyatt hotel" }] },
  ]);
});

test("an offer of points and a free night lists both rewards", () => {
  const extracted = sampleExtraction();
  extracted.public_offer.value = { points: 130000, free_nights: nights(1, "Free Night Reward"), spend_minor: 300000, currency: "USD", months: 6 };
  assert.deepEqual(toCardFacts(extracted, PROGRAM).offers?.public.tiers[0].rewards, [
    { type: "points", points: 130000, program: PROGRAM },
    { type: "certificate", label: "Free Night Reward" },
  ]);
});

test("a free-night label without its count gets the count in front", () => {
  const extracted = sampleExtraction();
  extracted.public_offer.value = { points: null, free_nights: nights(3, "Free Night Awards"), spend_minor: 300000, currency: "USD", months: 3 };
  assert.deepEqual(toCardFacts(extracted, PROGRAM).offers?.public.tiers[0].rewards, [{ type: "certificate", label: "3 × Free Night Awards" }]);
});

test("later tiers follow the first in the offer", () => {
  const extracted = sampleExtraction();
  extracted.public_offer.value = {
    points: null,
    free_nights: nights(3, "3 free nights"),
    spend_minor: 500000,
    currency: "USD",
    months: 3,
    later_tiers: [{ points: null, free_nights: nights(2, "2 free nights"), spend_minor: 1500000, months: 6 }],
  };
  const tiers = toCardFacts(extracted, HYATT).offers?.public.tiers ?? [];
  assert.deepEqual(tiers.map((t) => [t.spend.amount, t.months, t.rewards]), [
    [500000, 3, [{ type: "certificate", label: "3 free nights" }]],
    [1500000, 6, [{ type: "certificate", label: "2 free nights" }]],
  ]);
});

test("flattenFacts gives a free-night offer's night count", () => {
  const extracted = sampleExtraction();
  extracted.public_offer.value = { points: null, free_nights: { count: 4, label: "4 free nights" }, spend_minor: 500000, currency: "USD", months: 3 };
  const flat = flattenFacts(toCardFacts(extracted, PROGRAM));
  assert.equal(flat["offer.public.nights"], 4);
  assert.equal("offer.public.points" in flat, false);
});
