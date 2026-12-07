import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRows, NotAPartnerPageError, PARTNER_SYSTEM_PROMPT, partnerRowSchema, readPartnerPage, wholeRatio, type PartnerExtractor, type PartnerRow } from "./extract.js";

const PAGE = `${"Transfer your points to our airline partners. ".repeat(12)}
Air Canada Aeroplan 1:1 Minimum transfer 1,000 points
Avios (British Airways Executive Club) 5:4
Delta SkyMiles 1:1, fee of $0.0006 per point up to $99`;

const row = (over: Partial<PartnerRow>): PartnerRow => ({
  partner: "Air Canada Aeroplan", kind: "airline", ratio_from: 1, ratio_to: 1, minimum: 1000, increment: null, fee: null, transfer_time: null, card_ratios: [],
  quote: "Air Canada Aeroplan 1:1 Minimum transfer 1,000 points", ...over,
});

test("rows whose quote is on the page are kept", () => {
  const { kept, dropped } = checkRows([row({})], PAGE);
  assert.equal(kept.length, 1);
  assert.equal(dropped.length, 0);
});

test("a row whose quote isn't on the page is dropped with a reason", () => {
  const { kept, dropped } = checkRows([row({ quote: "Air Canada Aeroplan 2:1" })], PAGE);
  assert.equal(kept.length, 0);
  assert.match(dropped[0].reason, /quote not found/);
});

test("fractional ratios become the smallest whole-number ratio", () => {
  assert.deepEqual(wholeRatio(1, 0.8), { from: 5, to: 4 });
  assert.deepEqual(wholeRatio(2.5, 1), { from: 5, to: 2 });
  assert.deepEqual(wholeRatio(1000, 800), { from: 5, to: 4 });
  assert.equal(wholeRatio(1, 0), null);
});

test("a row with a ratio that can't be made whole is dropped", () => {
  const { dropped } = checkRows([row({ ratio_from: 1, ratio_to: 0 })], PAGE);
  assert.match(dropped[0].reason, /ratio/);
});

const extractor = (answer: { is_partner_page: boolean; rows: PartnerRow[] }): PartnerExtractor => ({ extract: async () => answer });

test("a page that isn't a partner list stops the run", async () => {
  await assert.rejects(readPartnerPage(extractor({ is_partner_page: false, rows: [] }), PAGE, { programName: "X", url: "u" }), NotAPartnerPageError);
});

test("a blank page stops the run before any model call", async () => {
  let called = false;
  const spy: PartnerExtractor = { extract: async () => { called = true; return { is_partner_page: true, rows: [] }; } };
  await assert.rejects(readPartnerPage(spy, "Sign in", { programName: "X", url: "u" }), NotAPartnerPageError);
  assert.equal(called, false);
});

test("a per-point fee in whole minor units is kept", () => {
  const fee = { per_points: 10000, amount_minor: 600, currency: "USD", cap_minor: 9900 };
  const { kept, dropped } = checkRows([row({ partner: "Delta SkyMiles", quote: "Delta SkyMiles 1:1, fee of $0.0006 per point up to $99", fee })], PAGE);
  assert.equal(kept.length, 1);
  assert.equal(dropped.length, 0);
});

test("a fee that isn't whole positive numbers is dropped", () => {
  const fee = { per_points: 1, amount_minor: 0, currency: "USD", cap_minor: null };
  const { dropped } = checkRows([row({ partner: "Delta SkyMiles", quote: "Delta SkyMiles 1:1, fee of $0.0006 per point up to $99", fee })], PAGE);
  assert.match(dropped[0].reason, /fee is not whole positive numbers/);
});

test("a quote split across lines on the page still matches", () => {
  const { kept, dropped } = checkRows([row({ partner: "Iberia Plus", quote: "Iberia Plus 1:1", ratio_from: 1, ratio_to: 1, minimum: null })], `${"Transfer your points to our airline partners. ".repeat(12)}\nIberia Plus\n1:1`);
  assert.equal(kept.length, 1);
  assert.equal(dropped.length, 0);
});

test("the prompt asks for the base ratio and a fixed fee only when the page gives its transfer amount", () => {
  assert.match(PARTNER_SYSTEM_PROMPT, /Give the base ratio; ignore block or bonus tiers \(for example '60,000 points = 25,000 miles' tiers on hotel pages give the base 3:1\)\./);
  assert.match(PARTNER_SYSTEM_PROMPT, /If the page states a fixed fee per transfer instead of per point, set per_points to the transfer amount the fee applies to only when the page says it; otherwise leave fee null\./);
  assert.doesNotMatch(PARTNER_SYSTEM_PROMPT, /mention nothing/);
});

test("a partner page where no row can be verified stops the run", async () => {
  const unverified = row({ quote: "not on the page" });
  await assert.rejects(readPartnerPage(extractor({ is_partner_page: true, rows: [unverified] }), PAGE, { programName: "X", url: "https://x/p" }), (error: Error) => {
    assert.ok(error instanceof NotAPartnerPageError);
    assert.equal(error.message, "https://x/p: no partner rows could be verified on the page");
    return true;
  });
});

const TABLE_PAGE = `${"Transfer your points to our airline partners. ".repeat(12)}
Aeroplan
1,000 points = 800 miles
Minimum transfer 1,000 points`;

test("a quote that states the ratio without naming the partner is kept", () => {
  const { kept } = checkRows([row({ partner: "Aeroplan", ratio_from: 1000, ratio_to: 800, quote: "1,000 points = 800 miles" })], TABLE_PAGE);
  assert.deepEqual(kept.map((r) => [r.ratio_from, r.ratio_to]), [[5, 4]]);
});

test("a quote that neither names the partner nor states the ratio is dropped", () => {
  const { kept, dropped } = checkRows([row({ partner: "Avios", ratio_from: 5, ratio_to: 4, quote: "Minimum transfer 1,000 points" })], TABLE_PAGE);
  assert.equal(kept.length, 0);
  assert.equal(dropped[0].reason, "quote doesn't mention the partner or the ratio");
});

test("a minimum or increment that isn't a whole positive number is dropped", () => {
  const { kept, dropped } = checkRows([row({ minimum: 0 }), row({ increment: 2.5 })], PAGE);
  assert.equal(kept.length, 0);
  assert.deepEqual(dropped.map((d) => d.reason), ["minimum or increment is not a whole positive number", "minimum or increment is not a whole positive number"]);
});

test("a fee currency is uppercased", () => {
  const fee = { per_points: 10000, amount_minor: 600, currency: "usd", cap_minor: 9900 };
  const { kept } = checkRows([row({ partner: "Delta SkyMiles", quote: "Delta SkyMiles 1:1, fee of $0.0006 per point up to $99", fee })], PAGE);
  assert.equal(kept[0].fee?.currency, "USD");
});

const CARD_PAGE = `${"Transfer your points to our hotel partners. ".repeat(12)}
World of Hyatt 4:3
Sapphire Reserve cardmembers transfer to World of Hyatt at 1:1`;

const hyatt = (over: Partial<PartnerRow> = {}): PartnerRow => ({
  ...row({ partner: "World of Hyatt", kind: "hotel", ratio_from: 4, ratio_to: 3, minimum: null, quote: "World of Hyatt 4:3" }),
  card_ratios: [{ card: "Sapphire Reserve", ratio_from: 1, ratio_to: 1, quote: "Sapphire Reserve cardmembers transfer to World of Hyatt at 1:1" }],
  ...over,
});

test("a row the model gives without card ratios has none", () => {
  const { card_ratios: _, ...withoutCards } = row({});
  assert.deepEqual(partnerRowSchema.parse(withoutCards).card_ratios, []);
});

test("the prompt takes the best ratio as the general one and lists other cards' ratios separately", () => {
  assert.match(PARTNER_SYSTEM_PROMPT, /When the page gives different ratios for different cards \(for example a premium-card column and a no-annual-fee column\), the best ratio is the general one: put it in ratio_from\/ratio_to and list each card with a different ratio in card_ratios\./);
});

test("a card ratio whose quote is on the page is kept", () => {
  const { kept, cardRatiosDropped } = checkRows([hyatt()], CARD_PAGE);
  assert.deepEqual(kept[0].card_ratios.map((c) => [c.card, c.ratio_from, c.ratio_to]), [["Sapphire Reserve", 1, 1]]);
  assert.deepEqual(cardRatiosDropped, []);
});

test("a card ratio whose quote isn't on the page is dropped and the row kept", () => {
  const made = hyatt({ card_ratios: [{ card: "Sapphire Reserve", ratio_from: 1, ratio_to: 1, quote: "Reserve holders get 1:1" }] });
  const { kept, dropped, cardRatiosDropped } = checkRows([made], CARD_PAGE);
  assert.deepEqual(kept.map((r) => [r.partner, r.card_ratios]), [["World of Hyatt", []]]);
  assert.deepEqual(dropped, []);
  assert.deepEqual(cardRatiosDropped, [{ partner: "World of Hyatt", card: "Sapphire Reserve", reason: "quote not found on the page" }]);
});

test("a card ratio is written as the smallest whole numbers, or dropped if it can't be", () => {
  const quote = "Sapphire Reserve cardmembers transfer to World of Hyatt at 1:1";
  const { kept, cardRatiosDropped } = checkRows([hyatt({ card_ratios: [{ card: "Sapphire Reserve", ratio_from: 1000, ratio_to: 1000, quote }, { card: "Sapphire Reserve", ratio_from: 1, ratio_to: 0, quote }] })], CARD_PAGE);
  assert.deepEqual(kept[0].card_ratios.map((c) => [c.card, c.ratio_from, c.ratio_to]), [["Sapphire Reserve", 1, 1]]);
  assert.deepEqual(cardRatiosDropped.map((d) => d.reason), ["ratio 1:0 can't be written as whole numbers"]);
});

test("the prompt says a guide may cover several programs", () => {
  assert.match(PARTNER_SYSTEM_PROMPT, /The page may be a third-party guide covering several programs; list only the partners of the program named in the request\./);
});

test("a card ratio whose quote names neither the card nor its ratio is dropped", () => {
  const { kept, cardRatiosDropped } = checkRows([hyatt({ card_ratios: [{ card: "Sapphire Reserve", ratio_from: 1, ratio_to: 1, quote: "World of Hyatt 4:3" }] })], CARD_PAGE);
  assert.deepEqual(kept[0].card_ratios, []);
  assert.deepEqual(cardRatiosDropped, [{ partner: "World of Hyatt", card: "Sapphire Reserve", reason: "quote doesn't mention the card or the ratio" }]);
});

test("a card ratio whose quote states the ratio without naming the card is kept", () => {
  const page = `${CARD_PAGE}\nReserve holders: 1,000 points to 1,000 Hyatt points`;
  const { kept } = checkRows([hyatt({ card_ratios: [{ card: "Sapphire Reserve", ratio_from: 1000, ratio_to: 1000, quote: "Reserve holders: 1,000 points to 1,000 Hyatt points" }] })], page);
  assert.deepEqual(kept[0].card_ratios.map((c) => [c.ratio_from, c.ratio_to]), [[1, 1]]);
});
