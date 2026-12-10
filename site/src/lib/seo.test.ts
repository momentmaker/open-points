import { test } from "node:test";
import assert from "node:assert/strict";
import { cardView } from "../model/card.js";
import { baseEntities, card, cardState, dataset, fixtureDataset, offer, pointsReward, PREMIER } from "../model/fixtures.js";
import { breadcrumbJsonLd, cardDescription, cardTitle, creditCardJsonLd } from "./seo.js";

const URL = "https://op.iexj.com/cards/test-bank/premier/";

test("a card's title and description come from its data", () => {
  const v = cardView(fixtureDataset(), PREMIER, "2026-12-09", null);
  assert.equal(cardTitle(v), "Test Bank Premier: $795 fee, 125,000-point offer");
  assert.ok(cardDescription(v).length <= 160);
  assert.ok(cardDescription(v).startsWith("As of Dec 9, 2026, the Test Bank Premier"));
});

test("the title doesn't repeat the issuer's name", () => {
  const v = cardView(fixtureDataset({ name: "Test Bank Premier" }), PREMIER, "2026-12-09", null);
  assert.equal(cardTitle(v), "Test Bank Premier: $795 fee, 125,000-point offer");
});

test("the title says when there's no offer, no fee, or the card is closed", () => {
  assert.equal(cardTitle(cardView(fixtureDataset({ offers: null }), PREMIER, "2026-12-09", null)), "Test Bank Premier: $795 fee, no public offer");
  const free = dataset([...baseEntities(), card(PREMIER, cardState({ annual_fee: { amount: 0, currency: "USD", first_year_waived: false, tax_included: null, waiver_condition: null } }))]);
  assert.equal(cardTitle(cardView(free, PREMIER, "2026-12-09", null)), "Test Bank Premier: no annual fee, 50,000-point offer");
  assert.equal(cardTitle(cardView(fixtureDataset({ status: "closed-to-new" }), PREMIER, "2026-12-09", null)), "Test Bank Premier: $795 fee, closed to new applicants");
});

test("an unrecorded fee isn't guessed in the title", () => {
  const ds = dataset([...baseEntities(), card(PREMIER, cardState({ annual_fee: null }))]);
  assert.equal(cardTitle(cardView(ds, PREMIER, "2026-12-09", null)), "Test Bank Premier: fee not recorded, 50,000-point offer");
});

test("a tiered offer is titled with its total", () => {
  const tiered = offer([pointsReward(60000)], 300000, 3);
  (tiered.tiers as object[]).push({ months: 12, rewards: [pointsReward(40000)], spend: { amount: 1000000, currency: "USD" } });
  const ds = dataset([...baseEntities(), card(PREMIER, cardState({ offers: { public: tiered } }))]);
  assert.equal(cardTitle(cardView(ds, PREMIER, "2026-12-09", null)), "Test Bank Premier: $550 fee, up to 100,000-point offer");
});

test("a long description is cut on a word boundary with an ellipsis", () => {
  const v = cardView(fixtureDataset(), PREMIER, "2026-12-09", null);
  const d = cardDescription(v);
  assert.ok(v.summary.length > 160);
  assert.ok(d.endsWith("…"));
  assert.ok(v.summary.startsWith(d.slice(0, -1)));
  assert.match(v.summary.slice(d.length - 1), /^[ ,.]/);
});

test("a short summary is the description as is", () => {
  const v = { ...cardView(fixtureDataset(), PREMIER, "2026-12-09", null), summary: "Short." };
  assert.equal(cardDescription(v), "Short.");
});

test("CreditCard JSON-LD names the issuer, fee and offer", () => {
  const v = cardView(fixtureDataset(), PREMIER, "2026-12-09", null);
  const ld = creditCardJsonLd(v, URL) as Record<string, any>;
  assert.equal(ld["@type"], "CreditCard");
  assert.equal(ld.name, "Test Bank Premier");
  assert.equal(ld.url, URL);
  assert.equal(ld.provider.name, "Test Bank");
  assert.equal(ld.annualPercentageRate, undefined, "we don't record APRs, so we don't claim one");
  assert.deepEqual(ld.feesAndCommissionsSpecification, "Annual fee $795");
  assert.equal(ld.offers.description, "125,000 points after $6,000 in 3 months");
  assert.equal(ld.dateModified, v.lastChanged);
});

test("CreditCard JSON-LD leaves out what isn't known", () => {
  const ds = dataset([...baseEntities(), card(PREMIER, cardState({ annual_fee: null, offers: null }))]);
  const ld = creditCardJsonLd(cardView(ds, PREMIER, "2026-12-09", null), URL) as Record<string, any>;
  assert.ok(!("feesAndCommissionsSpecification" in ld));
  assert.ok(!("offers" in ld));
  assert.ok(!JSON.stringify(ld).includes("Not recorded"));
});

test("CreditCard JSON-LD describes a tiered offer and its extras without inventing a spend", () => {
  const tiered = offer([pointsReward(60000), { type: "certificate", label: "Free Night Reward" }], 300000, 3);
  (tiered.tiers as object[]).push({ months: 12, rewards: [pointsReward(40000)], spend: { amount: 1000000, currency: "USD" } });
  const ds = dataset([...baseEntities(), card(PREMIER, cardState({ offers: { public: tiered } }))]);
  const ld = creditCardJsonLd(cardView(ds, PREMIER, "2026-12-09", null), URL) as Record<string, any>;
  assert.equal(ld.offers.description, "Up to 100,000 points plus a Free Night Reward: 60,000 after $3,000 in 3 months; 40,000 after $10,000 in 12 months");
});

test("breadcrumbs are numbered from 1", () => {
  const ld = breadcrumbJsonLd([{ name: "Cards", url: "https://op.iexj.com/cards/" }, { name: "Test Bank Premier", url: URL }]) as Record<string, any>;
  assert.equal(ld["@type"], "BreadcrumbList");
  assert.deepEqual(ld.itemListElement, [
    { "@type": "ListItem", position: 1, name: "Cards", item: "https://op.iexj.com/cards/" },
    { "@type": "ListItem", position: 2, name: "Test Bank Premier", item: URL },
  ]);
});
