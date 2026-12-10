import { test } from "node:test";
import assert from "node:assert/strict";
import { cardFaq, faqJsonLd, programFaq } from "./faq.js";
import { programView } from "./program.js";
import { baseEntities, boardDataset, BASIC, card, cardState, CLOSED, dataset, fixtureDataset, knownCardView, offer, pointsReward, PREMIER, upTo } from "./fixtures.js";
import { AIR, BANK, HOTEL_PROGRAM, SILENT_AIR, SOLO_AIR, chart, programDataset, transfer } from "./program-fixtures.js";

const TODAY = "2026-12-09";
const CATEGORIES = { dining: "Dining", other: "Other purchases" };
const answers = (faqs: { question: string; answer: string }[]) => Object.fromEntries(faqs.map((f) => [f.question, f.answer]));

function program(id: string, replace: Parameters<typeof programDataset>[0] = []) {
  const view = programView(programDataset(replace), id, TODAY);
  if (!view) throw new Error(`${id} has no view`);
  return view;
}

test("a normal card answers offer history, fee history, earn and transfers, each with one sentence", () => {
  const faqs = cardFaq(knownCardView(fixtureDataset(), PREMIER, TODAY, null), CATEGORIES);
  assert.deepEqual(faqs.map((f) => f.question), ["How has the welcome offer changed?", "How has the annual fee changed?", "What does it earn?", "Where can the points go?"]);
  assert.deepEqual(answers(faqs), {
    "How has the welcome offer changed?": "We've recorded 3 public welcome offers since Jan 1, 2019; the last is today's.",
    "How has the annual fee changed?": "We've recorded 2 annual fees for new applicants since Jan 1, 2019.",
    "What does it earn?": "It earns 3 points per $1 on Dining; 1 on Other purchases.",
    "Where can the points go?": "Its points are Test Points, which transfer to 1 program from this card.",
  });
});

test("an up-to offer says it varies by applicant and never claims to be the highest", () => {
  const single = card(PREMIER, cardState({ offers: { public: upTo(offer([pointsReward(80000)], 400000, 3)) } }));
  const view = knownCardView(dataset([...baseEntities(), single]), PREMIER, TODAY, null);
  const [first] = cardFaq(view, CATEGORIES);
  assert.equal(first.answer, "We've recorded one public welcome offer: up to 80,000 points (varies by applicant), since Jan 1, 2019.");
  assert.doesNotMatch(first.answer, /highest/);
});

test("a card whose offer was withdrawn says none of its offers is current", () => {
  const view = knownCardView(fixtureDataset({ offers: null }), PREMIER, TODAY, null);
  assert.equal(answers(cardFaq(view, CATEGORIES))["How has the welcome offer changed?"], "We recorded 3 public welcome offers for this card, the first from Jan 1, 2019. None of them is current.");
});

test("a card that never had a public offer says so", () => {
  const view = knownCardView(boardDataset(), BASIC, TODAY, null);
  assert.equal(answers(cardFaq(view, CATEGORIES))["How has the welcome offer changed?"], "We haven't recorded a public welcome offer for this card.");
});

test("a closed card's one recorded offer isn't current", () => {
  const view = knownCardView(boardDataset(), CLOSED, TODAY, null);
  assert.equal(answers(cardFaq(view, CATEGORIES))["How has the welcome offer changed?"], "We recorded one public welcome offer for this card: 200,000 points, from Jan 1, 2019. It isn't current.");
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

test("a program earned by cards says how many we track and how many are closed", () => {
  const faqs = answers(programFaq(program(BANK)));
  assert.equal(faqs["Which cards earn Test Points?"], "Of the cards we track, 3 earn Test Points; 1 is closed to new applicants.");
});

test("a program no card earns says so", () => {
  const faqs = answers(programFaq(program(BANK, [card(PREMIER, cardState({ program: AIR })), card(BASIC, cardState({ program: AIR })), card(CLOSED, cardState({ program: AIR }))])));
  assert.equal(faqs["Which cards earn Test Points?"], "No card we track earns Test Points.");
});

test("transfers out with per-line gates point to the table for which cards can use each", () => {
  const faqs = answers(programFaq(program(BANK)));
  assert.equal(faqs["Where can Test Points points go?"], "Test Points transfers to 3 programs. The ratio is points sent to points received. The table shows which cards can use each transfer, where recorded.");
});

test("transfers out gated by the same cards name those cards, led by 'Of the cards we track, only'", () => {
  const gated = { requires_any_card: [PREMIER] };
  const view = program(BANK, [transfer(BANK, AIR, gated), transfer(BANK, HOTEL_PROGRAM, gated), transfer(BANK, SILENT_AIR, gated)]);
  assert.equal(answers(programFaq(view))["Where can Test Points points go?"], "Test Points transfers to 3 programs. The ratio is points sent to points received. Of the cards we track, only these can transfer: Test Bank Premier.");
});

test("a program with no transfer partners says it hasn't recorded any", () => {
  const lone = programView(dataset(baseEntities().filter((e) => e.kind !== "transfer")), "us/programs/test-points", TODAY);
  assert.equal(answers(programFaq(lone!))["Where can Test Points points go?"], "We haven't recorded any transfer partners for Test Points.");
});

test("an airline answers where its points come from and whether it has a chart", () => {
  const faqs = answers(programFaq(program(AIR)));
  assert.equal(faqs["Where do Test Air points come from?"], "2 programs transfer to Test Air. The ratio is points sent to points received.");
  assert.equal(faqs["Does Test Air have an award chart?"], "Yes. Test Air prices awards by a published chart.");
  assert.equal(Object.keys(faqs).includes("Where can Test Air points go?"), false);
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
