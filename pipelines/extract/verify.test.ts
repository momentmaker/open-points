import { test } from "node:test";
import assert from "node:assert/strict";
import { sampleExtraction } from "./fixtures.js";
import { statesDate, verifyQuotes } from "./verify.js";

const PAGE = [
  "Chase Sapphire Reserve",
  "Visa   Infinite card",
  "$550\nANNUAL FEE",
  "There are no foreign transaction fees.",
  "Earn 3X points on dining",
  "Earn 50,000 bonus points after you spend $4,000",
].join("\n");

test("values whose quotes are on the page are kept", () => {
  const { extracted, dropped } = verifyQuotes(sampleExtraction(), PAGE);
  assert.deepEqual(dropped, []);
  assert.equal(extracted.annual_fee.value?.amount_minor, 55000);
});

test("a quote that differs only in whitespace, line breaks or case still matches", () => {
  const { dropped } = verifyQuotes(sampleExtraction(), PAGE);
  assert.equal(dropped.includes("annual_fee"), false);
  assert.equal(dropped.includes("network"), false);
});

test("a value whose quote is not on the page is dropped to unknown", () => {
  const extraction = sampleExtraction();
  extraction.annual_fee.quote = "$450 Annual Fee";
  const { extracted, dropped } = verifyQuotes(extraction, PAGE);
  assert.equal(extracted.annual_fee.value, null);
  assert.deepEqual(dropped, ["annual_fee"]);
});

test("a value with no quote is dropped to unknown", () => {
  const extraction = sampleExtraction();
  extraction.fx_fee_bps.quote = null;
  assert.equal(verifyQuotes(extraction, PAGE).extracted.fx_fee_bps.value, null);
});

test("an earn rate whose quote is missing is removed", () => {
  const extraction = sampleExtraction();
  extraction.earn[0].quote = "5X points on dining";
  const { extracted, dropped } = verifyQuotes(extraction, PAGE);
  assert.deepEqual(extracted.earn, []);
  assert.deepEqual(dropped, ["earn:3X points on dining"]);
});

const TAGGED_PAGE = "Chase Sapphire Reserve ®\nEarn 5 X\npoints on travel\nAnnual Fee\nVisa (32)\n$ 95";

function travelRate(quote: string) {
  return { label: "5X on travel", category: "travel", points: 5, per_amount_minor: 100, currency: "USD", channel: "any" as const, rotating: false, auto_top_category: false, cap: null, min_transaction_minor: null, cap_group: null, quote };
}

test("a quote that only lacks the spaces inline tags add still matches", () => {
  const extraction = sampleExtraction();
  extraction.name = { value: "Chase Sapphire Reserve", quote: "Chase Sapphire Reserve®" };
  extraction.earn = [travelRate("Earn 5X points on travel")];
  const { dropped } = verifyQuotes(extraction, TAGGED_PAGE);
  assert.equal(dropped.includes("name"), false);
  assert.equal(dropped.includes("earn:5X on travel"), false);
});

test("a fee quote that doesn't state the amount is dropped", () => {
  const extraction = sampleExtraction();
  extraction.annual_fee = { value: { amount_minor: 9500, currency: "USD", first_year_waived: false }, quote: "Annual Fee" };
  assert.equal(verifyQuotes(extraction, TAGGED_PAGE).extracted.annual_fee.value, null);
});

test("a network quote must name the network", () => {
  const extraction = sampleExtraction();
  extraction.network = { value: "visa", quote: "e" };
  assert.equal(verifyQuotes(extraction, PAGE).extracted.network.value, null);
});

test("an offer quote must state the points", () => {
  const extraction = sampleExtraction();
  extraction.public_offer.quote = "$";
  assert.equal(verifyQuotes(extraction, PAGE).extracted.public_offer.value, null);
});

test("an earn quote must state the rate", () => {
  const extraction = sampleExtraction();
  extraction.earn[0].points = 5;
  extraction.earn[0].quote = "on dining";
  assert.deepEqual(verifyQuotes(extraction, PAGE).extracted.earn, []);
});

test("a foreign fee of zero needs a 'no fee' quote and a percentage needs its number", () => {
  const zero = sampleExtraction();
  zero.fx_fee_bps = { value: 0, quote: "foreign transaction fees" };
  assert.equal(verifyQuotes(zero, PAGE).extracted.fx_fee_bps.value, null);
  const three = sampleExtraction();
  three.fx_fee_bps = { value: 300, quote: "3% of each transaction" };
  assert.equal(verifyQuotes(three, PAGE + "\n3% of each transaction").extracted.fx_fee_bps.value, 300);
});

test("a name quote must contain the name", () => {
  const extraction = sampleExtraction();
  extraction.name = { value: "Chase Sapphire Preferred", quote: "Chase Sapphire Reserve" };
  assert.equal(verifyQuotes(extraction, PAGE).extracted.name.value, null);
});

test("a rejected value keeps the quote that failed, for debugging", () => {
  const extraction = sampleExtraction();
  extraction.annual_fee.quote = "Annual Fee";
  assert.deepEqual(verifyQuotes(extraction, PAGE).rejected, [{ field: "annual_fee", quote: "Annual Fee" }]);
});

test("a rate whose number sits on the line just before its quote is kept", () => {
  const page = "Reward your lifestyle\n8x points\non all purchases through Chase Travel *\n4x points\non flights booked direct *";
  const extraction = sampleExtraction();
  extraction.earn = [{ ...extraction.earn[0], label: "8x on Chase Travel", category: "travel", channel: "portal", points: 8, quote: "on all purchases through Chase Travel" }];
  assert.deepEqual(verifyQuotes(extraction, page).dropped.filter((d) => d.startsWith("earn")), []);
});

test("a number far from the quote still doesn't count", () => {
  const page = `8x points\n${"filler text about the card ".repeat(5)}\non all purchases through Chase Travel`;
  const extraction = sampleExtraction();
  extraction.earn = [{ ...extraction.earn[0], points: 8, quote: "on all purchases through Chase Travel" }];
  assert.deepEqual(verifyQuotes(extraction, page).extracted.earn, []);
});

test("an offer's points can't be backed by a dollar amount", () => {
  const page = "Earn $750 bonus cash back after you spend $6,000 on purchases in the first 3 months";
  const extraction = sampleExtraction();
  extraction.public_offer = { value: { points: 750, spend_minor: 600000, currency: "USD", months: 3 }, quote: "Earn $750 bonus cash back after you spend $6,000" };
  assert.equal(verifyQuotes(extraction, page).extracted.public_offer.value, null);
});

const AMEX_PAGE = "AS HIGH AS 85,000 Bonus Miles after you spend $6,000 in purchases in your first 6 months\n3X MILES At Delta & Hotels\nEarn miles at Delta";
const ceilingOffer = (quote: string) => ({ value: { points: 85000, spend_minor: 600000, currency: "USD", months: 6, up_to: true }, quote });

test("an offer quote without the spend amount is dropped", () => {
  const extraction = sampleExtraction();
  extraction.public_offer = ceilingOffer("AS HIGH AS 85,000 Bonus Miles");
  const { extracted, dropped } = verifyQuotes(extraction, AMEX_PAGE);
  assert.equal(extracted.public_offer.value, null);
  assert.ok(dropped.includes("public_offer"));
});

test("an offer quote with the points and the spend amount is kept", () => {
  const extraction = sampleExtraction();
  extraction.public_offer = ceilingOffer("AS HIGH AS 85,000 Bonus Miles after you spend $6,000");
  assert.notEqual(verifyQuotes(extraction, AMEX_PAGE).extracted.public_offer.value, null);
});

test("an offer's spend can't be backed by a number on the next line", () => {
  const page = "AS HIGH AS 85,000 Bonus Miles\nafter you spend $6,000 in 6 months";
  const extraction = sampleExtraction();
  extraction.public_offer = ceilingOffer("AS HIGH AS 85,000 Bonus Miles");
  assert.equal(verifyQuotes(extraction, page).extracted.public_offer.value, null);
});

test("a rate whose heading sits directly above the quote is kept", () => {
  const extraction = sampleExtraction();
  extraction.earn = [{ ...extraction.earn[0], label: "3X at Delta", points: 3, quote: "Earn miles at Delta" }];
  assert.equal(verifyQuotes(extraction, AMEX_PAGE).extracted.earn.length, 1);
});

test("an earn rate whose quote has no rate within the lookback is dropped", () => {
  const page = `${AMEX_PAGE}\n${"filler text about the card ".repeat(5)}\nEarn miles on hotels`;
  const extraction = sampleExtraction();
  extraction.earn = [{ ...extraction.earn[0], label: "3X on hotels", points: 3, quote: "Earn miles on hotels" }];
  assert.deepEqual(verifyQuotes(extraction, page).extracted.earn, []);
});

test("an earn rate whose quote states the rate is kept", () => {
  const extraction = sampleExtraction();
  extraction.earn = [{ ...extraction.earn[0], label: "3X at Delta", points: 3, quote: "3X MILES At Delta" }];
  assert.equal(verifyQuotes(extraction, AMEX_PAGE).extracted.earn.length, 1);
});

test("a bare multiplier quote for a different rate is dropped", () => {
  const page = "10x total miles: 4 miles from the card plus 6 from the program";
  const extraction = sampleExtraction();
  extraction.earn = [{ ...extraction.earn[0], points: 1.5, quote: "1.5X" }];
  assert.deepEqual(verifyQuotes(extraction, page).extracted.earn, []);
});

const HILTON_QUOTE = "Earn 130,000 Hilton Honors Bonus Points after you spend $3,000 in the first 6 months.";

function withEnds(quote: string) {
  const extraction = sampleExtraction();
  extraction.public_offer = {
    value: { points: 130000, spend_minor: 300000, currency: "USD", months: 6, ends: "2027-01-13" },
    quote,
  };
  return extraction;
}

test("an offer end date is kept when the quote states it", () => {
  const quote = `${HILTON_QUOTE} Offer ends 1/13/2027.`;
  const { extracted } = verifyQuotes(withEnds(quote), quote);
  assert.equal(extracted.public_offer.value?.ends, "2027-01-13");
});

test("an offer end date the quote doesn't state is dropped, and the offer kept", () => {
  const { extracted, dropped } = verifyQuotes(withEnds(HILTON_QUOTE), HILTON_QUOTE);
  assert.equal(extracted.public_offer.value?.points, 130000);
  assert.equal(extracted.public_offer.value?.ends, null);
  assert.ok(dropped.includes("public_offer.ends"));
});

test("dates are recognized in the forms issuers print", () => {
  for (const quote of ["Offer ends 1/13/2027.", "ends 01/13/27", "Apply by January 13, 2027", "through Jan. 13, 2027"]) {
    assert.ok(statesDate(quote, "2027-01-13"), quote);
  }
  assert.ok(!statesDate("Offer ends 1/14/2027.", "2027-01-13"));
});

const HYATT_PAGE = "NEW CARDMEMBER OFFER Earn 4 Free Nights Earn 4 free nights at any Category 1-4 Hyatt hotel after spending $5,000 within the first 3 months of account opening.";
const hyattOffer = (count: number, quote: string, spend_minor = 500000) => ({
  value: { points: null, free_nights: { count, label: "4 free nights at any Category 1-4 Hyatt hotel" }, spend_minor, currency: "USD", months: 3 },
  quote,
});
const HYATT_QUOTE = "Earn 4 free nights at any Category 1-4 Hyatt hotel after spending $5,000 within the first 3 months of account opening";

test("a free-night offer whose quote states the nights and the spend is kept", () => {
  const extraction = sampleExtraction();
  extraction.public_offer = hyattOffer(4, HYATT_QUOTE);
  assert.equal(verifyQuotes(extraction, HYATT_PAGE).extracted.public_offer.value?.free_nights?.count, 4);
});

test("a free-night offer whose quote states a different number of nights is dropped", () => {
  const extraction = sampleExtraction();
  extraction.public_offer = hyattOffer(5, HYATT_QUOTE);
  assert.equal(verifyQuotes(extraction, HYATT_PAGE).extracted.public_offer.value, null);
});

test("a single free night needs the words free night in the quote", () => {
  const page = "Earn 130,000 Hilton Honors Bonus Points plus a Free Night Reward after you spend $3,000 in the first 6 months.";
  const extraction = sampleExtraction();
  const value = { points: 130000, free_nights: { count: 1, label: "Free Night Reward" }, spend_minor: 300000, currency: "USD", months: 6 };
  extraction.public_offer = { value, quote: "Earn 130,000 Hilton Honors Bonus Points plus a Free Night Reward after you spend $3,000" };
  assert.notEqual(verifyQuotes(extraction, page).extracted.public_offer.value, null);
  extraction.public_offer = { value, quote: "Earn 130,000 Hilton Honors Bonus Points" + " after you spend $3,000" };
  assert.equal(verifyQuotes(extraction, page.replace(" plus a Free Night Reward", "")).extracted.public_offer.value, null);
});

test("nights written as a word count", () => {
  const page = "Earn two free nights after you spend $4,000 in the first 3 months.";
  const extraction = sampleExtraction();
  extraction.public_offer = { value: { points: null, free_nights: { count: 2, label: "two free nights" }, spend_minor: 400000, currency: "USD", months: 3 }, quote: "Earn two free nights after you spend $4,000" };
  assert.notEqual(verifyQuotes(extraction, page).extracted.public_offer.value, null);
});

test("an offer with neither points nor free nights is dropped", () => {
  const extraction = sampleExtraction();
  extraction.public_offer = { value: { points: null, free_nights: null, spend_minor: 500000, currency: "USD", months: 3 }, quote: HYATT_QUOTE };
  assert.equal(verifyQuotes(extraction, HYATT_PAGE).extracted.public_offer.value, null);
});

const TIERED_PAGE = "Earn 3 free nights after you spend $5,000 on purchases in the first 3 months of account opening. Plus, 2 free nights after you spend $15,000 on purchases in the first 6 months.";
const tiered = (laterSpend: number) => ({
  value: {
    points: null,
    free_nights: { count: 3, label: "3 free nights" },
    spend_minor: 500000,
    currency: "USD",
    months: 3,
    later_tiers: [{ points: null, free_nights: { count: 2, label: "2 free nights" }, spend_minor: laterSpend, months: 6 }],
  },
  quote: TIERED_PAGE,
});

test("a later tier the quote states is kept", () => {
  const extraction = sampleExtraction();
  extraction.public_offer = tiered(1500000);
  assert.equal(verifyQuotes(extraction, TIERED_PAGE).extracted.public_offer.value?.later_tiers?.length, 1);
});

test("an offer whose later tier the quote doesn't state is dropped whole", () => {
  const extraction = sampleExtraction();
  extraction.public_offer = tiered(2000000);
  const { extracted, dropped } = verifyQuotes(extraction, TIERED_PAGE);
  assert.equal(extracted.public_offer.value, null);
  assert.ok(dropped.includes("public_offer"));
});
