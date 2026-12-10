import { test } from "node:test";
import assert from "node:assert/strict";
import { cardsIndex } from "./cards-index.js";
import { baseEntities, card, cardState, dataset, entity, fixtureDataset, offer, pointsReward, PREMIER, premierCard } from "./fixtures.js";

test("the cards index lists every card with its path and terms", () => {
  const rows = cardsIndex(fixtureDataset(), "2026-12-09");
  assert.deepEqual(rows.map((r) => [r.path, r.feeCents, r.offerPoints]), [["/cards/test-bank/premier/", 79500, 125000]]);
  assert.deepEqual(rows[0].standing, { kind: "highest", count: 3, since: "2019-01-01" });
  assert.deepEqual([rows[0].id, rows[0].name, rows[0].issuerName, rows[0].network, rows[0].status], ["us/cards/test-bank/premier", "Test Bank Premier", "Test Bank", "visa", "active"]);
});

test("the cards index is sorted by issuer, then name", () => {
  const ds = dataset([
    ...baseEntities(),
    entity("us/issuers/acme", { links: { official: "https://example.com/acme" }, name: { en: "Acme" }, parent: "none" }),
    premierCard(),
    card("us/cards/test-bank/basic", cardState({ name: { en: "Basic" } })),
    card("us/cards/acme/zeta", cardState({ name: { en: "Zeta" }, issuer: "us/issuers/acme" })),
  ]);
  assert.deepEqual(cardsIndex(ds, "2026-12-09").map((r) => r.id), ["us/cards/acme/zeta", "us/cards/test-bank/basic", "us/cards/test-bank/premier"]);
});

test("issuers sort as people read them, not by character code", () => {
  const ds = dataset([
    ...baseEntities(),
    entity("us/issuers/fnbo", { links: { official: "https://example.com/fnbo" }, name: { en: "FNBO" }, parent: "none" }),
    entity("us/issuers/first", { links: { official: "https://example.com/first" }, name: { en: "First Electronic Bank" }, parent: "none" }),
    card("us/cards/fnbo/one", cardState({ issuer: "us/issuers/fnbo" })),
    card("us/cards/first/one", cardState({ issuer: "us/issuers/first" })),
  ]);
  assert.deepEqual(cardsIndex(ds, "2026-12-09").map((r) => r.issuerName), ["First Electronic Bank", "FNBO"]);
});

test("a closed card is listed with its status and no offer", () => {
  const [row] = cardsIndex(fixtureDataset({ status: "closed-to-new" }), "2026-12-09");
  assert.deepEqual([row.status, row.offerPoints, row.standing], ["closed-to-new", null, null]);
});

test("an up-to or tiered offer is marked up to", () => {
  const tiered = offer([pointsReward(60000)], 300000, 3);
  (tiered.tiers as object[]).push({ months: 12, rewards: [pointsReward(40000)], spend: { amount: 1000000, currency: "USD" } });
  const [tieredRow] = cardsIndex(dataset([...baseEntities(), card(PREMIER, cardState({ offers: { public: tiered } }))]), "2026-12-09");
  assert.deepEqual([tieredRow.offerPoints, tieredRow.upTo], [100000, true]);
  const upTo = offer([pointsReward(85000)], 300000, 3);
  (upTo.tiers as Record<string, unknown>[])[0].up_to = true;
  const [upToRow] = cardsIndex(dataset([...baseEntities(), card(PREMIER, cardState({ offers: { public: upTo } }))]), "2026-12-09");
  assert.deepEqual([upToRow.offerPoints, upToRow.upTo], [85000, true]);
  assert.equal(upToRow.standing, null);
  assert.equal(cardsIndex(fixtureDataset(), "2026-12-09")[0].upTo, false);
});

test("an offer of only an extra reward lists the extra", () => {
  const extrasOnly = offer([{ type: "certificate", label: "Free Night Reward" }], 300000, 3);
  const [row] = cardsIndex(dataset([...baseEntities(), card(PREMIER, cardState({ offers: { public: extrasOnly } }))]), "2026-12-09");
  assert.deepEqual([row.offerPoints, row.extras], [null, ["Free Night Reward"]]);
});

test("an index row carries the first-year waiver and an ended offer's date", () => {
  const waived = { amount: 9500, currency: "USD", first_year_waived: true, tax_included: null, waiver_condition: null };
  assert.equal(cardsIndex(dataset([...baseEntities(), card(PREMIER, cardState({ annual_fee: waived }))]), "2026-12-09")[0].feeFirstYearWaived, true);
  const [ended] = cardsIndex(fixtureDataset({ ends: "2026-12-01" }), "2026-12-09");
  assert.deepEqual([ended.offerPoints, ended.offerEnded], [null, "2026-12-01"]);
});

test("a card with no record yet as of today isn't listed", () => {
  const ds = dataset([...baseEntities(), premierCard(), entity("us/cards/test-bank/future", cardState({ name: { en: "Future" } }), [], "2027-01-01")]);
  assert.deepEqual(cardsIndex(ds, "2026-12-09").map((r) => r.id), [PREMIER]);
});

test("an up-to offer is listed without a standing badge", () => {
  const [row] = cardsIndex(fixtureDataset({ latestUpTo: true }), "2026-12-09");
  assert.deepEqual([row.offerPoints, row.upTo, row.standing], [125000, true, null]);
});
