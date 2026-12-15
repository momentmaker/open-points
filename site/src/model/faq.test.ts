import { test } from "node:test";
import assert from "node:assert/strict";
import { cardFaq, faqJsonLd, offerHistoryLead, programFaq } from "./faq.js";
import { programView } from "./program.js";
import { baseEntities, boardDataset, BASIC, card, cardState, CLOSED, dataset, event, fee, fixtureDataset, knownCardView, offer, pointsReward, PREMIER, upTo } from "./fixtures.js";
import { AIR, BANK, HOTEL_PROGRAM, SILENT_AIR, SOLO_AIR, chart, programDataset, programEntities, transfer } from "./program-fixtures.js";

const TODAY = "2026-12-09";
const CATEGORIES = { dining: "Dining", other: "Other purchases" };
const answers = (faqs: { question: string; answer: string }[]) => Object.fromEntries(faqs.map((f) => [f.question, f.answer]));

function program(id: string, replace: Parameters<typeof programDataset>[0] = []) {
  const view = programView(programDataset(replace), id, TODAY);
  if (!view) throw new Error(`${id} has no view`);
  return view;
}

test("a normal card answers the offer, how it changed, fee change, earn and transfers, each with one sentence", () => {
  const faqs = cardFaq(knownCardView(fixtureDataset(), PREMIER, TODAY, null), CATEGORIES);
  assert.deepEqual(faqs.map((f) => f.question), ["What's the welcome offer?", "How has the welcome offer changed?", "How has the annual fee changed?", "What does it earn?", "Where can the points go?"]);
  assert.deepEqual(answers(faqs), {
    "What's the welcome offer?": "The current welcome offer is 125,000 points.",
    "How has the welcome offer changed?": "It was 50,000 points, from Jan 1, 2019; it's 125,000 points now, since Oct 1, 2026.",
    "How has the annual fee changed?": "It was $550, from Jan 1, 2019; it's $795 now, since Jun 23, 2025.",
    "What does it earn?": "It earns 3 points per $1 on Dining; 1 on Other purchases.",
    "Where can the points go?": "Its points are Test Points, which transfer to Test Air from this card.",
  });
});

test("an up-to offer is 'up to N points (varies by applicant)' and no answer claims it is the highest", () => {
  const single = card(PREMIER, cardState({ offers: { public: upTo(offer([pointsReward(80000)], 400000, 3)) } }));
  const faqs = answers(cardFaq(knownCardView(dataset([...baseEntities(), single]), PREMIER, TODAY, null), CATEGORIES));
  assert.equal(faqs["What's the welcome offer?"], "The current welcome offer is up to 80,000 points (varies by applicant).");
  assert.equal("How has the welcome offer changed?" in faqs, false);
  const several = answers(cardFaq(knownCardView(fixtureDataset({ latestUpTo: true }), PREMIER, TODAY, null), CATEGORIES));
  assert.equal(several["How has the welcome offer changed?"], "It was 50,000 points, from Jan 1, 2019; it's up to 125,000 points (varies by applicant) now, since Oct 1, 2026.");
  assert.doesNotMatch(Object.values(several).join(" "), /highest/);
});

test("a card whose offer was withdrawn says none of its offers is current", () => {
  const faqs = answers(cardFaq(knownCardView(fixtureDataset({ offers: null }), PREMIER, TODAY, null), CATEGORIES));
  assert.equal(faqs["What's the welcome offer?"], "We haven't recorded a public welcome offer for this card.");
  assert.equal(faqs["How has the welcome offer changed?"], "It was 50,000 points, from Jan 1, 2019; the last one we recorded was 125,000 points, from Oct 1, 2026. None of them is current.");
});

test("an offer that has ended is worded as the page words it", () => {
  const faqs = answers(cardFaq(knownCardView(fixtureDataset({ ends: "2026-12-01" }), PREMIER, TODAY, null), CATEGORIES));
  assert.equal(faqs["What's the welcome offer?"], "Its last recorded welcome offer ended Dec 1, 2026, and we haven't rechecked since.");
});

test("a card that never had a public offer says so and has no change question", () => {
  const faqs = answers(cardFaq(knownCardView(boardDataset(), BASIC, TODAY, null), CATEGORIES));
  assert.equal(faqs["What's the welcome offer?"], "We haven't recorded a public welcome offer for this card.");
  assert.equal("How has the welcome offer changed?" in faqs, false);
});

test("a closed card has no current offer and one recorded offer isn't a change", () => {
  const faqs = answers(cardFaq(knownCardView(boardDataset(), CLOSED, TODAY, null), CATEGORIES));
  assert.equal(faqs["What's the welcome offer?"], "The card isn't open to new applicants, so it has no current welcome offer.");
  assert.equal("How has the welcome offer changed?" in faqs, false);
});

function seriesChange(...offers: (number | { points: number; upTo: true })[]): string {
  const view = knownCardView(fixtureDataset(), PREMIER, TODAY, null);
  const point = (o: number | { points: number; upTo: true }) => ({ ...view.offerSeries[0]!, ...(typeof o === "number" ? { points: o, upTo: false } : o) });
  return answers(cardFaq({ ...view, offerSeries: offers.map(point) }, CATEGORIES))["How has the welcome offer changed?"]!;
}

test("the change answer adds a range only when the offers in between go beyond the first and last", () => {
  assert.match(seriesChange(80000, 120000, 60000, 90000), / In between, offers ranged from 60,000 to 120,000 points\.$/);
});

test("one offer in between is named, not given as a range", () => {
  assert.match(seriesChange(75000, 100000, 75000), /\. Between them, it was 100,000 points\.$/);
  assert.match(seriesChange(200000, 150000, 200000), /\. Between them, it was 150,000 points\.$/);
});

test("the range covers only the offers in between, never the first or last", () => {
  assert.match(seriesChange(30000, 45000, 60000, 40000, 60000, 40000), / In between, offers ranged from 40,000 to 60,000 points\.$/);
});

test("offers in between that stay inside the first and last add nothing", () => {
  assert.doesNotMatch(seriesChange(50000, 60000, 70000, 80000), /between/i);
});

test("several offers in between at one amount are named once", () => {
  assert.match(seriesChange(30000, 60000, 60000, 40000), /\. Between them, it was 60,000 points\.$/);
});

test("two offers have nothing in between", () => {
  assert.doesNotMatch(seriesChange(75000, 100000), /between/i);
});

test("an up-to offer in between leaves the in-between sentence out", () => {
  assert.doesNotMatch(seriesChange(75000, { points: 150000, upTo: true }, 75000), /between/i);
});

test("a card with one fee has no fee question", () => {
  const view = knownCardView(boardDataset(), BASIC, TODAY, null);
  assert.equal(cardFaq(view, CATEGORIES).some((f) => f.question === "How has the annual fee changed?"), false);
});

test("earn groups categories by rate, names the channel when it isn't anywhere, and falls back to the issuer's wording", () => {
  const view = knownCardView(fixtureDataset(), PREMIER, TODAY, null);
  const mixed = { ...view, earn: [
    { category: "travel", label: "8x on travel", points: 8, channel: "portal" },
    { category: "flights", label: "4x on flights", points: 4, channel: "direct" },
    { category: "hotels", label: "4x on hotels", points: 4, channel: "direct" },
    { category: "other", label: "1x on everything", points: 1, channel: "any" },
  ] };
  assert.equal(answers(cardFaq(mixed, { travel: "Travel", flights: "Flights", hotels: "Hotels" }))["What does it earn?"], "It earns 8 points per $1 on Travel (issuer's travel portal); 4 on Flights (booked direct) and Hotels (booked direct); 1 on 1x on everything.");
});

test("earn names the channel of every category in a group that mixes channels, and quotes names that hold a comma", () => {
  const view = knownCardView(fixtureDataset(), PREMIER, TODAY, null);
  const mixed = { ...view, earn: [
    { category: "flights", label: "5x flights", points: 5, channel: "any" },
    { category: "hotels", label: "5x hotels", points: 5, channel: "portal" },
    { category: "internet", label: "1x internet", points: 1, channel: "any" },
    { category: "gas", label: "1x gas", points: 1, channel: "any" },
  ] };
  assert.equal(answers(cardFaq(mixed, { flights: "Flights", hotels: "Hotels", internet: "Internet, cable and phone", gas: "Gas" }))["What does it earn?"], "It earns 5 points per $1 on Flights (anywhere) and Hotels (issuer's travel portal); 1 on \u201cInternet, cable and phone\u201d and Gas.");
});

test("rows that share a category are left out of the sentence, which points to the table", () => {
  const view = knownCardView(fixtureDataset(), PREMIER, TODAY, null);
  const business = { ...view, earn: [
    { category: "flights", label: "5x flights", points: 5, channel: "portal" },
    { category: "other", label: "2X points on each eligible purchase of $5,000 or more", points: 2, channel: "any" },
    { category: "shipping", label: "2x shipping", points: 2, channel: "any" },
    { category: "other", label: "1 point for each dollar you spend on eligible purchases", points: 1, channel: "any" },
  ] };
  assert.equal(answers(cardFaq(business, { flights: "Flights", other: "Everything else", shipping: "Shipping" }))["What does it earn?"], "It earns 5 points per $1 on Flights (issuer's travel portal); 2 on Shipping; and other rates in the table below.");
  const onlyShared = { ...view, earn: business.earn.filter((r) => r.category === "other") };
  assert.equal(cardFaq(onlyShared, CATEGORIES).some((f) => f.question === "What does it earn?"), false);
});

test("earn at one point reads as a singular and an unrecorded earn has no question", () => {
  const view = knownCardView(fixtureDataset(), PREMIER, TODAY, null);
  const one = { ...view, earn: [{ category: "other", label: "Everything", points: 1, channel: "any" }] };
  assert.equal(answers(cardFaq(one, CATEGORIES))["What does it earn?"], "It earns 1 point per $1 on Other purchases.");
  assert.equal(cardFaq({ ...view, earn: [] }, CATEGORIES).some((f) => f.question === "What does it earn?"), false);
});

test("a card with no transfer partners says it hasn't recorded any", () => {
  const ds = dataset(baseEntities().filter((e) => e.kind !== "transfer").concat(card(PREMIER, cardState())));
  const view = knownCardView(ds, PREMIER, TODAY, null);
  assert.equal(answers(cardFaq(view, CATEGORIES))["Where can the points go?"], "Its points are Test Points. We haven't recorded any transfer partners for this card.");
});

test("a program earned by cards names the open cards and the closed ones", () => {
  const faqs = answers(programFaq(program(BANK)));
  assert.equal(faqs["Which cards earn Test Points?"], "Of the cards we track, Test Bank Basic and Test Bank Premier earn Test Points. Closed to new applicants: Test Bank Closed.");
});

test("a program no card earns says so", () => {
  const faqs = answers(programFaq(program(BANK, [card(PREMIER, cardState({ program: AIR })), card(BASIC, cardState({ program: AIR })), card(CLOSED, cardState({ program: AIR }))])));
  assert.equal(faqs["Which cards earn Test Points?"], "No card we track earns Test Points.");
});

test("transfers out with per-line gates point to the table for which cards can use each", () => {
  const faqs = answers(programFaq(program(BANK)));
  assert.equal(faqs["Where can Test Points points go?"], "Test Points transfers to Silent Air, Test Air and Test Hotel. The ratio is points sent to points received. The table shows which cards can use each transfer, where recorded.");
});

test("transfers out gated by the same cards name those cards, led by 'Of the cards we track, only'", () => {
  const gated = { requires_any_card: [PREMIER] };
  const view = program(BANK, [transfer(BANK, AIR, gated), transfer(BANK, HOTEL_PROGRAM, gated), transfer(BANK, SILENT_AIR, gated)]);
  assert.equal(answers(programFaq(view))["Where can Test Points points go?"], "Test Points transfers to Silent Air, Test Air and Test Hotel. The ratio is points sent to points received. Of the cards we track, only these can transfer: Test Bank Premier.");
});

test("several gating cards are listed as a sentence, as on the page", () => {
  const gated = { requires_any_card: [PREMIER, BASIC] };
  const view = program(BANK, [transfer(BANK, AIR, gated), transfer(BANK, HOTEL_PROGRAM, gated), transfer(BANK, SILENT_AIR, gated)]);
  assert.match(answers(programFaq(view))["Where can Test Points points go?"]!, / Of the cards we track, only these can transfer: Test Bank Basic and Test Bank Premier\.$/);
});

test("a program with no transfer partners says it hasn't recorded any", () => {
  const lone = programView(dataset(baseEntities().filter((e) => e.kind !== "transfer")), "us/programs/test-points", TODAY);
  assert.equal(answers(programFaq(lone!))["Where can Test Points points go?"], "We haven't recorded any transfer partners for Test Points.");
});

test("an airline answers where its points come from and whether it has a chart", () => {
  const faqs = answers(programFaq(program(AIR)));
  assert.equal(faqs["Where do Test Air points come from?"], "Test Hotel and Test Points transfer to Test Air; some only from certain cards (of the cards we track). The ratio is points sent to points received.");
  assert.equal(faqs["Does Test Air have an award chart?"], "Yes. Test Air prices awards by a published chart.");
  assert.equal(Object.keys(faqs).includes("Where can Test Air points go?"), false);
});

test("a source whose card rule isn't recorded says so", () => {
  const unrecorded = transfer(BANK, AIR, { requires_any_card: null });
  const answer = answers(programFaq(program(AIR, [unrecorded])))["Where do Test Air points come from?"];
  assert.equal(answer, "Test Hotel and Test Points transfer to Test Air; for some, which cards can transfer isn't recorded. The ratio is points sent to points received.");
});

test("one source with an unrecorded card rule says so without \"some\"", () => {
  const lone = programView(dataset([...programEntities().filter((e) => e.kind !== "transfer"), transfer(BANK, AIR, { requires_any_card: null })]), AIR, TODAY);
  assert.equal(answers(programFaq(lone!))["Where do Test Air points come from?"], "Test Points transfers to Test Air; which cards can transfer isn't recorded. The ratio is points sent to points received.");
});

test("one gated source is qualified without \"some\"", () => {
  const lone = programView(dataset([...programEntities().filter((e) => e.kind !== "transfer"), transfer(BANK, AIR, { requires_any_card: [PREMIER] })]), AIR, TODAY);
  assert.equal(answers(programFaq(lone!))["Where do Test Air points come from?"], "Test Points transfers to Test Air; only from certain cards (of the cards we track). The ratio is points sent to points received.");
});

test("gated and unrecorded sources each get their qualifier", () => {
  const unrecorded = transfer(HOTEL_PROGRAM, AIR, { requires_any_card: null, ratio: { from: 3, to: 1 } });
  const answer = answers(programFaq(program(AIR, [unrecorded])))["Where do Test Air points come from?"];
  assert.equal(answer, "Test Hotel and Test Points transfer to Test Air; some only from certain cards (of the cards we track); for some, which cards can transfer isn't recorded. The ratio is points sent to points received.");
});

test("sources open to every card carry no card qualifier", () => {
  const open = transfer(BANK, AIR, { requires_any_card: [] });
  const answer = answers(programFaq(program(AIR, [open])))["Where do Test Air points come from?"];
  assert.equal(answer, "Test Hotel and Test Points transfer to Test Air. The ratio is points sent to points received.");
});

test("a dynamic or unrecorded chart is answered as the page answers it", () => {
  assert.equal(answers(programFaq(program(SILENT_AIR)))["Does Silent Air have an award chart?"], "No. Silent Air prices awards dynamically, with no published chart.");
  const unknown = chart("global/award-charts/silent-air", SILENT_AIR, "unknown");
  assert.equal(answers(programFaq(program(SILENT_AIR, [unknown])))["Does Silent Air have an award chart?"], "We haven't recorded how Silent Air prices awards.");
  assert.equal(answers(programFaq(program(SOLO_AIR)))["Does Solo Air have an award chart?"], "We haven't recorded an award chart for Solo Air.");
  assert.equal(answers(programFaq(program(HOTEL_PROGRAM)))["Does Test Hotel have a hotel chart?"], "No. Test Hotel prices awards dynamically, with no published chart.");
});

test("a chart with dynamic carriers names them", () => {
  const priced = chart("global/award-charts/test-air", AIR, "chart", ["global/carriers/tb"]);
  assert.equal(answers(programFaq(program(AIR, [priced])))["Does Test Air have an award chart?"], "Yes. Test Air prices awards by a published chart, except on Test Airways B, which is priced dynamically.");
});

test("faqJsonLd is null for no questions and a FAQPage otherwise", () => {
  assert.equal(faqJsonLd([]), null);
  assert.deepEqual(faqJsonLd([{ question: "Q?", answer: "A." }]), {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: [{ "@type": "Question", name: "Q?", acceptedAnswer: { "@type": "Answer", text: "A." } }],
  });
});

function backToStart() {
  const o = (points: number) => offer([pointsReward(points)], 400000, 3);
  const offers = (key: string, effective: string, from: number, to: number) => event(key, effective, [{ op: "set", path: "/offers/public", from: o(from), to: o(to) }]);
  const fees = (key: string, effective: string, from: number, to: number) => event(key, effective, [{ op: "set", path: "/annual_fee", from: fee(from), to: fee(to) }]);
  const events = [
    offers("2021-01-offers-public", "2021-01-01", 100000, 80000),
    offers("2024-06-offers-public", "2024-06-01", 80000, 100000),
    fees("2022-01-annual-fee", "2022-01-01", 55000, 79500),
    fees("2025-06-annual-fee", "2025-06-23", 79500, 55000),
  ];
  const premier = card(PREMIER, cardState({ offers: { public: o(100000) } }), events);
  return answers(cardFaq(knownCardView(dataset([...baseEntities(), premier]), PREMIER, TODAY, null), CATEGORIES));
}

test("an offer that is back where it started says so instead of repeating itself, and names the offer in between", () => {
  assert.equal(backToStart()["How has the welcome offer changed?"], "It's back at 100,000 points, since Jun 1, 2024, the same as it was from Jan 1, 2019. Between them, it was 80,000 points.");
});

test("a fee that is back where it started says so", () => {
  assert.equal(backToStart()["How has the annual fee changed?"], "It's back at $550, since Jun 23, 2025, the same as it was from Jan 1, 2019.");
});

test("a current offer of free nights is current, and the change answer names it", () => {
  const points = offer([pointsReward(30000)], 300000, 3);
  const nights = offer([{ type: "certificate", label: "4 free nights at any Category 1-4 Test hotel" }], 500000, 3);
  const ds = dataset([...baseEntities(), card(PREMIER, cardState({ offers: { public: points } }), [
    event("2026-11-offers-public", "2026-11-05", [{ op: "set", path: "/offers/public", from: points, to: nights }]),
  ])]);
  const a = answers(cardFaq(knownCardView(ds, PREMIER, TODAY, null), CATEGORIES));
  assert.equal(a["What's the welcome offer?"], "The current welcome offer is 4 free nights at any Category 1-4 Test hotel.");
  assert.match(a["How has the welcome offer changed?"], /^It was 30,000 points, from .*; it's 4 free nights at any Category 1-4 Test hotel now, since Nov 5, 2026\.$/);
});

test("an unknown stretch isn't counted as an offer or ranged in between", () => {
  const view = knownCardView(fixtureDataset(), PREMIER, TODAY, null);
  const known = (points: number) => ({ ...view.offerSeries[0]!, points, upTo: false });
  const unknown = { ...view.offerSeries[0]!, points: null, upTo: false, extras: [], unknown: true as const };
  const faqs = answers(cardFaq({ ...view, offerSeries: [known(80000), unknown, known(60000), known(90000)] }, CATEGORIES));
  assert.match(faqs["How has the welcome offer changed?"]!, /\. Between them, it was 60,000 points\.$/);
  assert.match(offerHistoryLead({ ...view, offerSeries: [known(80000), unknown, known(60000), known(90000)] }), /^We've recorded 3 public welcome offers since /);
});
