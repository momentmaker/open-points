import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { loadDataset } from "../../../src/dataset.js";
import { REPO_ROOT } from "../lib/data.js";
import { money, points } from "../lib/format.js";
import { fxText } from "../lib/labels.js";
import { spendText } from "../lib/seo.js";
import { compareCards } from "./compare.js";
import { baseEntities, card, cardState, dataset, earnRate, fixtureDataset, knownCardView, offer, pointsReward, PREMIER } from "./fixtures.js";

const TODAY = "2026-12-09";
const only = (ds: ReturnType<typeof dataset>, key = "test-bank/premier") => compareCards(ds, TODAY, null).find((c) => c.key === key)!;

test("a card is keyed by issuer and slug, with its name, path and program", () => {
  const c = only(fixtureDataset());
  assert.deepEqual([c.id, c.key, c.name, c.path, c.issuer, c.status, c.programName], [PREMIER, "test-bank/premier", "Test Bank Premier", "/cards/test-bank/premier/", "Test Bank", "active", "Test Points"]);
});

test("fee, offer, standing, foreign fee and earn read the way the card page words them", () => {
  const c = only(fixtureDataset());
  assert.equal(c.feeText, "$795");
  assert.equal(c.offerText, "125,000 points after $6,000 in 3 months");
  assert.equal(c.standingText, "Highest of 3 offers since 2019");
  assert.equal(c.offerEnds, null);
  assert.equal(c.fxText, "None");
  assert.deepEqual(c.earn, [
    { category: "dining", label: "3X Points on dining at restaurants", text: "3 points per $1" },
    { category: "other", label: "1 point per dollar on all other purchases", text: "1 point per $1" },
  ]);
});

test("extras ride along with the points, and an end date is its own text", () => {
  const c = only(fixtureDataset({ withFreeNight: true, ends: "2027-01-13" }));
  assert.equal(c.offerText, "125,000 points + Free Night Reward after $6,000 in 3 months");
  assert.equal(c.offerEnds, "Ends Jan 13, 2027");
});

test("an up-to offer says up to, varies by applicant, and gets no standing", () => {
  const c = only(fixtureDataset({ latestUpTo: true }));
  assert.equal(c.offerText, "Up to 125,000 points (varies by applicant) after $6,000 in 3 months");
  assert.equal(c.standingText, null);
});

test("a tiered offer says up to and lists its tiers, with no standing", () => {
  const tiered = offer([pointsReward(60000)], 300000, 3);
  (tiered.tiers as object[]).push({ months: 12, rewards: [pointsReward(40000)], spend: { amount: 1000000, currency: "USD" } });
  const c = only(dataset([...baseEntities(), card(PREMIER, cardState({ offers: { public: tiered } }))]));
  assert.equal(c.offerText, "Up to 100,000 points: 60,000 after $3,000 in 3 months; 40,000 after $10,000 in 12 months");
  assert.equal(c.standingText, null);
});

test("an offer with no recorded spend says so", () => {
  const o = offer([pointsReward(50000)], 400000, 3);
  delete (o.tiers as Record<string, unknown>[])[0].spend;
  const c = only(dataset([...baseEntities(), card(PREMIER, cardState({ offers: { public: o } }))]));
  assert.equal(c.offerText, "50,000 points, spend not recorded");
});

test("no offer, an ended offer and a closed card each say what they are", () => {
  assert.equal(only(fixtureDataset({ offers: null })).offerText, "None recorded");
  const ended = only(fixtureDataset({ ends: "2026-12-01" }));
  assert.deepEqual([ended.offerText, ended.offerEnds, ended.standingText], ["Ended Dec 1, 2026", null, null]);
  const closed = only(fixtureDataset({ status: "closed-to-new" }));
  assert.deepEqual([closed.offerText, closed.standingText, closed.status], ["None", null, "closed-to-new"]);
});

test("a first-year-waived fee says so, and an unrecorded fee says not recorded", () => {
  const waived = only(dataset([...baseEntities(), card(PREMIER, cardState({ annual_fee: { amount: 9500, currency: "USD", first_year_waived: true, tax_included: null, waiver_condition: null } }))]));
  assert.equal(waived.feeText, "$95 (waived the first year)");
  const unknown = only(dataset([...baseEntities(), card(PREMIER, cardState({ annual_fee: null, fx_fee_bps: null }))]));
  assert.deepEqual([unknown.feeText, unknown.fxText], ["Not recorded", "Not recorded"]);
});

test("the real Sapphire Reserve vs Venture X dining row doesn't say Venture X earns nothing there", async () => {
  const { compareRows } = await import("./compare-tool.js");
  const cards = compareCards(real, "2026-12-10", null);
  const pair = ["chase/sapphire-reserve", "capital-one/venture-x"].map((k) => cards.find((c) => c.key === k)!);
  const dining = compareRows(pair).rows.find((r) => r.label === "Earn: Dining")!;
  assert.match(dining.cells[0], /^3 points per \$1$/);
  assert.equal(dining.cells[1], `No separate rate; everything else earns ${pair[1].earn.find((e) => e.category === "other")!.text}`);
  assert.equal(compareRows(pair).rows.filter((r) => r.label.startsWith("Earn")).at(-1)!.label, "Earn: Everything else");
});

test("knowledge flags: no offer, an ended offer and a missing fee are unknown; a real offer is known", () => {
  assert.equal(only(fixtureDataset()).offerKnown, true);
  assert.equal(only(fixtureDataset({ offers: null })).offerKnown, false);
  assert.equal(only(fixtureDataset({ ends: "2026-12-01" })).offerKnown, false);
  const c = only(dataset([...baseEntities(), card(PREMIER, cardState({ annual_fee: null, fx_fee_bps: null }))]));
  assert.deepEqual([c.feeKnown, c.fxKnown], [false, false]);
  assert.deepEqual([only(fixtureDataset()).feeKnown, only(fixtureDataset()).fxKnown], [true, true]);
});

test("a card that earns on a channel other than anywhere names it", () => {
  const rate = { ...earnRate("travel", 5, "5X on travel booked through the portal"), channel: "portal" };
  const c = only(dataset([...baseEntities(), card(PREMIER, cardState({ earn: { travel: rate } }))]));
  assert.equal(c.earn[0].text, "5 points per $1 (Issuer's travel portal)");
});

test("credit pieces that are missing or odd read as not recorded, never as junk", () => {
  const base = { enrollment_required: false, every_years: null, merchants: null, reset: "calendar", frequency: "annual", amount: { amount: 10000, currency: "USD" }, label: "Credit" };
  const texts = (credits: Record<string, unknown>) => only(dataset([...baseEntities(), card(PREMIER, cardState({ credits }))])).credits!;
  assert.deepEqual(texts({ a: { ...base, frequency: undefined } }), [{ label: "Credit", text: "$100, frequency not recorded" }]);
  assert.deepEqual(texts({ a: { ...base, frequency: "every-n-years", every_years: 2.5 } }), [{ label: "Credit", text: "$100, frequency not recorded" }]);
  assert.deepEqual(texts({ a: { ...base, frequency: "every-n-years", every_years: 1 } }), [{ label: "Credit", text: "$100, frequency not recorded" }]);
  assert.deepEqual(texts({ a: { ...base, frequency: "every-n-years", every_years: null } }), [{ label: "Credit", text: "$100, frequency not recorded" }]);
  assert.deepEqual(texts({ a: { ...base, frequency: "weekly" } }), [{ label: "Credit", text: "$100, frequency not recorded" }]);
  assert.deepEqual(texts({ a: { ...base, label: undefined } }), [{ label: "Credit name not recorded", text: "$100 a year" }]);
  assert.deepEqual(texts({ a: { ...base, label: "  " } }), [{ label: "Credit name not recorded", text: "$100 a year" }]);
  assert.deepEqual(texts({ a: { ...base, amount: undefined } }), [{ label: "Credit", text: "Amount not recorded a year" }]);
  assert.deepEqual(texts({ a: { ...base, amount: { amount: 10000 } } }), [{ label: "Credit", text: "Amount not recorded a year" }]);
  assert.deepEqual(texts({ a: { ...base, amount: { amount: 10000, currency: "EUR" } } }), [{ label: "Credit", text: "100 EUR a year" }]);
  assert.deepEqual(texts({ a: { ...base, amount: undefined, frequency: undefined } }), [{ label: "Credit", text: "Amount not recorded, frequency not recorded" }]);
});

test("credits: null is unrecorded, an empty map is none, and each credit is worded plainly", () => {
  assert.equal(only(fixtureDataset()).credits, null);
  assert.deepEqual(only(dataset([...baseEntities(), card(PREMIER, cardState({ credits: {} }))])).credits, []);
  const money = (amount: number) => ({ amount, currency: "USD" });
  const base = { enrollment_required: false, every_years: null, merchants: null, reset: "calendar" };
  const credits = {
    travel: { ...base, label: "Travel credit", amount: money(30000), frequency: "annual" },
    dining: { ...base, label: "Dining credit", amount: money(1000), frequency: "monthly", enrollment_required: true },
    quarter: { ...base, label: "Hotel credit", amount: money(5000), frequency: "quarterly" },
    half: { ...base, label: "Airline credit", amount: money(7500), frequency: "semiannual" },
    entry: { ...base, label: "Global Entry", amount: money(12000), frequency: "every-n-years", every_years: 4, reset: "cardmember" },
  };
  const c = only(dataset([...baseEntities(), card(PREMIER, cardState({ credits }))]));
  assert.deepEqual(c.credits, [
    { label: "Airline credit", text: "$75 every 6 months" },
    { label: "Dining credit", text: "$10 a month, enrollment required" },
    { label: "Global Entry", text: "$120 every 4 years" },
    { label: "Hotel credit", text: "$50 a quarter" },
    { label: "Travel credit", text: "$300 a year" },
  ]);
});

test("transfers carry the partner's name, path and the card's own ratio", () => {
  const c = only(fixtureDataset());
  assert.deepEqual(c.transfers, [{ program: "global/programs/test-air", name: "Test Air", path: "/programs/test-air/", ratio: "1:1" }]);
});

test("cards come back sorted by issuer, then name, and every card with a record is included", () => {
  const ds = dataset([...baseEntities(), card(PREMIER, cardState()), card("us/cards/test-bank/basic", cardState({ name: { en: "Basic" } }))]);
  assert.deepEqual(compareCards(ds, TODAY, null).map((c) => c.key), ["test-bank/basic", "test-bank/premier"]);
});

const real = loadDataset(join(REPO_ROOT, "data")).dataset;

test("over the real dataset, Sapphire Reserve and Venture X are worded as their card pages word them", () => {
  const cards = compareCards(real, "2026-12-10", null);
  for (const [key, id] of [["chase/sapphire-reserve", "us/cards/chase/sapphire-reserve"], ["capital-one/venture-x", "us/cards/capital-one/venture-x"]]) {
    const compared = cards.find((c) => c.key === key)!;
    const view = knownCardView(real, id, "2026-12-10", null);
    assert.equal(compared.feeText, money(view.fee.cents), key);
    assert.equal(compared.fxText, fxText(view.fxBps), key);
    assert.equal(compared.offerText, `${points(view.offer!.points!)} points after ${spendText(view.offer!.spendCents, view.offer!.months)}`, key);
  }
});

test("over the real dataset, keys are unique and every card has a program name", () => {
  const cards = compareCards(real, "2026-12-10", null);
  assert.equal(new Set(cards.map((c) => c.key)).size, cards.length);
  assert.ok(cards.every((c) => c.programName !== ""));
});
