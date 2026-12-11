import { test } from "node:test";
import { join } from "node:path";
import { loadDataset } from "../../../src/dataset.js";
import { REPO_ROOT } from "./data.js";
import { cardsIndex } from "../model/cards-index.js";
import { money } from "./format.js";
import assert from "node:assert/strict";
import { baseEntities, card, cardState, dataset, fixtureDataset, knownCardView, offer, pointsReward, PREMIER, upTo } from "../model/fixtures.js";
import { entityBasics } from "../model/entity.js";
import { ALLIANCE, boardDataset } from "../model/fixtures.js";
import { programView } from "../model/program.js";
import { AIR, BANK, HOTEL_PROGRAM, program, programDataset } from "../model/program-fixtures.js";
import { allianceView } from "../model/alliance.js";
import { carrierView } from "../model/carrier.js";
import { issuerView } from "../model/issuer.js";
import { awardChartView, hotelChartView } from "../model/chart.js";
import { entity } from "../model/fixtures.js";
import { transferMatrix } from "../model/matrix.js";
import { DANGLING, clipped, allianceTitle, awardChartTitle, changesTitle, matrixDescription, matrixTitle, breadcrumbJsonLd, chartJsonLd, hotelChartTitle, cardDescription, cardJsonLd, cardTitle, carrierJsonLd, carrierTitle, datasetJsonLd, entityDescription, entityTitle, issuerTitle, monthDescription, programJsonLd, programTitle, webPageJsonLd } from "./seo.js";

const URL = "https://op.iexj.com/cards/test-bank/premier/";
const cardView = knownCardView;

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

function graph(ld: object): { page: Record<string, any>; card: Record<string, any> } {
  const nodes = (ld as { "@graph": Record<string, any>[] })["@graph"];
  return { page: nodes.find((n) => n["@type"] === "WebPage") as Record<string, any>, card: nodes.find((n) => n["@type"] === "CreditCard") as Record<string, any> };
}

test("card JSON-LD is a WebPage about a CreditCard naming the issuer, fee and offer", () => {
  const v = cardView(fixtureDataset(), PREMIER, "2026-12-09", null);
  const ld = cardJsonLd(v, URL) as Record<string, any>;
  assert.equal(ld["@context"], "https://schema.org");
  const { page, card } = graph(ld);
  assert.deepEqual(
    [page.url, page.name, page.description, page.dateModified, page.mainEntity],
    [URL, cardTitle(v), cardDescription(v), v.lastChanged, { "@id": card["@id"] }],
  );
  assert.equal(card.name, "Test Bank Premier");
  assert.equal(card.url, URL);
  assert.equal(card.provider.name, "Test Bank");
  assert.equal(card.annualPercentageRate, undefined, "we don't record APRs, so we don't claim one");
  assert.equal(card.feesAndCommissionsSpecification, "Annual fee $795");
  assert.equal(card.offers.description, "125,000 points after $6,000 in 3 months");
  assert.ok(!("dateModified" in card));
  assert.ok(!("isAccessibleForFree" in card));
});

test("card JSON-LD leaves out what isn't known", () => {
  const ds = dataset([...baseEntities(), card(PREMIER, cardState({ annual_fee: null, offers: null }))]);
  const { card: node } = graph(cardJsonLd(cardView(ds, PREMIER, "2026-12-09", null), URL));
  assert.ok(!("feesAndCommissionsSpecification" in node));
  assert.ok(!("offers" in node));
  assert.ok(!JSON.stringify(node).includes("Not recorded"));
});

test("a first-year waiver is part of the fee", () => {
  const waived = { amount: 9500, currency: "USD", first_year_waived: true, tax_included: null, waiver_condition: null };
  const ds = dataset([...baseEntities(), card(PREMIER, cardState({ annual_fee: waived }))]);
  assert.equal(graph(cardJsonLd(cardView(ds, PREMIER, "2026-12-09", null), URL)).card.feesAndCommissionsSpecification, "Annual fee $95, first year waived");
});

test("an ended offer is left out of the title and JSON-LD", () => {
  const v = cardView(fixtureDataset({ ends: "2026-12-01" }), PREMIER, "2026-12-09", null);
  assert.equal(cardTitle(v), "Test Bank Premier: $795 fee");
  assert.ok(!("offers" in graph(cardJsonLd(v, URL)).card));
});

test("CreditCard JSON-LD describes a tiered offer and its extras without inventing a spend", () => {
  const tiered = offer([pointsReward(60000), { type: "certificate", label: "Free Night Reward" }], 300000, 3);
  (tiered.tiers as object[]).push({ months: 12, rewards: [pointsReward(40000)], spend: { amount: 1000000, currency: "USD" } });
  const ds = dataset([...baseEntities(), card(PREMIER, cardState({ offers: { public: tiered } }))]);
  const { card: node } = graph(cardJsonLd(cardView(ds, PREMIER, "2026-12-09", null), URL));
  assert.equal(node.offers.description, "Up to 100,000 points plus a Free Night Reward: 60,000 after $3,000 in 3 months; 40,000 after $10,000 in 12 months");
});

test("an up-to offer is titled up to and described as varying by applicant", () => {
  const v = cardView(fixtureDataset({ latestUpTo: true }), PREMIER, "2026-12-09", null);
  assert.equal(cardTitle(v), "Test Bank Premier: $795 fee, up to 125,000-point offer");
  assert.equal(graph(cardJsonLd(v, URL)).card.offers.description, "Up to 125,000 points (varies by applicant) after $6,000 in 3 months");
  const tiered = offer([pointsReward(60000)], 300000, 3);
  (tiered.tiers as object[]).push({ months: 12, rewards: [pointsReward(40000)], spend: { amount: 1000000, currency: "USD" } });
  const ds = dataset([...baseEntities(), card(PREMIER, cardState({ offers: { public: upTo(tiered) } }))]);
  assert.match(graph(cardJsonLd(cardView(ds, PREMIER, "2026-12-09", null), URL)).card.offers.description, /^Up to 100,000 points \(varies by applicant\): /);
});

test("breadcrumbs are numbered from 1", () => {
  const ld = breadcrumbJsonLd([{ name: "Cards", url: "https://op.iexj.com/cards/" }, { name: "Test Bank Premier", url: URL }]) as Record<string, any>;
  assert.equal(ld["@type"], "BreadcrumbList");
  assert.deepEqual(ld.itemListElement, [
    { "@type": "ListItem", position: 1, name: "Cards", item: "https://op.iexj.com/cards/" },
    { "@type": "ListItem", position: 2, name: "Test Bank Premier", item: URL },
  ]);
});

test("the Dataset JSON-LD declares license, creator and where to get it", () => {
  const ld = datasetJsonLd("2026-12-09", 97) as Record<string, any>;
  assert.equal(ld["@type"], "Dataset");
  assert.equal(ld.license, "https://opendatacommons.org/licenses/odbl/1-0/");
  assert.equal(ld.creator.name, "iexj");
  assert.deepEqual(ld.distribution, [
    { "@type": "DataDownload", name: "open-points repository", url: "https://github.com/momentmaker/open-points", encodingFormat: "application/zip", contentUrl: "https://github.com/momentmaker/open-points/archive/refs/heads/main.zip" },
    { "@type": "DataDownload", name: "llms-full.txt", url: "https://op.iexj.com/llms-full.txt", encodingFormat: "text/plain", contentUrl: "https://op.iexj.com/llms-full.txt" },
  ]);
  assert.equal(ld.dateModified, "2026-12-09");
  assert.match(ld.description, /97 travel credit cards/);
});

test("the Dataset JSON-LD names the version and the SQLite download when a release exists", () => {
  const ld = datasetJsonLd("2026-12-09", 97, { tag: "v0.1.0", version: "0.1.0" }) as Record<string, any>;
  assert.equal(ld.version, "0.1.0");
  assert.deepEqual(ld.distribution.at(-1), {
    "@type": "DataDownload",
    name: "open-points.sqlite",
    url: "https://github.com/momentmaker/open-points/releases/tag/v0.1.0",
    encodingFormat: "application/vnd.sqlite3",
    contentUrl: "https://github.com/momentmaker/open-points/releases/download/v0.1.0/open-points.sqlite",
  });
  assert.equal("version" in (datasetJsonLd("2026-12-09", 97) as object), false);
});

test("an entity's title is its name, then the facts that set it apart", () => {
  assert.equal(entityTitle("Aeroplan", ["Air Canada", "Star Alliance"]), "Aeroplan: Air Canada, Star Alliance");
  assert.equal(entityTitle("Star Alliance", []), "Star Alliance");
});

test("a title drops its last facts rather than run past 160 characters", () => {
  const facts = ["a".repeat(60), "b".repeat(60), "c".repeat(60)];
  const title = entityTitle("Program", facts);
  assert.equal(title, `Program: ${"a".repeat(60)}, ${"b".repeat(60)}`);
  assert.ok(title.length <= 160);
  assert.ok(entityTitle("word ".repeat(50).trim(), facts).length <= 160);
});

test("an entity's description is its summary, cut to 160 characters on a word boundary", () => {
  assert.equal(entityDescription("Short."), "Short.");
  const long = `${"Aeroplan points arrive from five bank programs, ".repeat(5)}end.`;
  const d = entityDescription(long);
  assert.ok(d.length <= 160);
  assert.ok(d.endsWith("…"));
  assert.ok(long.startsWith(d.slice(0, -1)));
  assert.match(long.slice(d.length - 1), /^[ ,.]/);
  assert.equal(entityDescription("x".repeat(200)).length, 160);
});

test("a title or description is never empty", () => {
  assert.throws(() => entityTitle(" ", ["fact"]), /empty/);
  assert.throws(() => entityDescription(""), /empty/);
});

test("a WebPage JSON-LD without a main entity stands alone, modified when the entity last changed", () => {
  const b = entityBasics(boardDataset(), ALLIANCE, "2026-12-09");
  assert.ok(b);
  const url = "https://op.iexj.com/alliances/test-alliance/";
  assert.deepEqual(webPageJsonLd(b.name, url, "Members of Test Alliance.", b.lastChanged), {
    "@context": "https://schema.org",
    "@type": "WebPage",
    "@id": url,
    url,
    name: "Test Alliance",
    description: "Members of Test Alliance.",
    dateModified: "2026-12-03",
  });
});

test("a WebPage JSON-LD with a main entity is a graph pointing at it", () => {
  const airline = { "@type": "Airline", "@id": `${URL}#airline`, name: "Test Air", iataCode: "TA" };
  const ld = webPageJsonLd("Test Air", URL, "About Test Air.", "2026-12-01", airline) as Record<string, any>;
  assert.equal(ld["@context"], "https://schema.org");
  assert.deepEqual(ld["@graph"], [
    { "@type": "WebPage", "@id": URL, url: URL, name: "Test Air", description: "About Test Air.", dateModified: "2026-12-01", mainEntity: { "@id": `${URL}#airline` } },
    airline,
  ]);
});

function knownProgram(id: string) {
  const v = programView(programDataset(), id, "2026-12-09");
  if (!v) throw new Error(`${id} has no view`);
  return v;
}

test("a program's title states its kind and its transfers", () => {
  assert.equal(programTitle(knownProgram(BANK)), "Test Points: bank program, transfers to 3 programs, earned by 3 cards");
  assert.equal(programTitle(knownProgram(AIR)), "Test Air: Test Airways A, Test Alliance, points from 2 programs");
  assert.equal(programTitle(knownProgram(HOTEL_PROGRAM)), "Test Hotel: hotel program, points from 1 program, transfers to 1 program");
  const store = programView(programDataset([program("global/programs/test-store", { type: "retail" })]), "global/programs/test-store", "2026-12-09");
  assert.equal(store && programTitle(store), "Test Store: retail program");
});

test("an airline program's JSON-LD is a ProgramMembership hosted by its airline, inside a WebPage", () => {
  const url = "https://op.iexj.com/programs/test-air/";
  const v = knownProgram(AIR);
  assert.deepEqual(programJsonLd(v, url), {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "WebPage", "@id": url, url, name: programTitle(v), description: v.summary, dateModified: v.basics.lastChanged, mainEntity: { "@id": `${url}#program` } },
      { "@type": "ProgramMembership", "@id": `${url}#program`, programName: "Test Air", url, hostingOrganization: { "@type": "Airline", name: "Test Airways A" } },
    ],
  });
});

test("a program without an operator has no hosting organization rather than a guessed one", () => {
  const graph = (programJsonLd(knownProgram(BANK), "https://op.iexj.com/programs/test-points/") as { "@graph": object[] })["@graph"];
  assert.equal("hostingOrganization" in graph[1], false);
});

function known<T>(v: T | null): T {
  if (!v) throw new Error("no view");
  return v;
}

test("an airline's title gives its code, alliance and how many programs book it", () => {
  assert.equal(carrierTitle(known(carrierView(programDataset(), "global/carriers/ta", "2026-12-09"))), "Test Airways A: TA, Test Alliance, bookable with 2 programs");
  assert.equal(carrierTitle(known(carrierView(programDataset(), "global/carriers/tc", "2026-12-09"))), "Test Airways C: TC, bookable with 1 program");
});

test("an airline's JSON-LD is an Airline with its IATA code, inside a WebPage", () => {
  const url = "https://op.iexj.com/airlines/ta/";
  const v = known(carrierView(programDataset(), "global/carriers/ta", "2026-12-09"));
  assert.deepEqual(carrierJsonLd(v, url), {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "WebPage", "@id": url, url, name: carrierTitle(v), description: v.summary, dateModified: v.basics.lastChanged, mainEntity: { "@id": `${url}#airline` } },
      { "@type": "Airline", "@id": `${url}#airline`, name: "Test Airways A", iataCode: "TA", url },
    ],
  });
});

test("alliance and issuer titles count what the page lists", () => {
  assert.equal(allianceTitle(known(allianceView(programDataset(), ALLIANCE, "2026-12-09"))), "Test Alliance: 2 member airlines, 2 programs");
  assert.equal(issuerTitle(known(issuerView(programDataset(), "us/issuers/test-bank", "2026-12-09"))), "Test Bank: 3 cards, 1 points program");
});

test("an alliance title doesn't claim the whole member count when the list may be incomplete", () => {
  const incomplete = entity(ALLIANCE, { members: { ta: true, tb: true }, members_complete: false, name: { en: "Test Alliance" } });
  assert.equal(allianceTitle(known(allianceView(programDataset([incomplete]), ALLIANCE, "2026-12-09"))), "Test Alliance: at least 2 member airlines, 2 programs");
});

const chartState = (overrides: Record<string, unknown>) => ({
  program: AIR, pricing: "chart", unit: { kind: "points" }, one_way: "allowed", distance_basis: "trip", seasons: null,
  zones: { asia: { countries: ["JP"], regions: [], regions_exclude: [], airports_include: [], airports_exclude: [] } },
  tables: [{ carriers: "partners", trip: "one-way", season: null, rows: [] }],
  surcharges: { default: null, by_carrier: {} }, dynamic: null, dynamic_carriers: [], notes: { stopovers: null, open_jaw: null, mixed_cabin: null }, ...overrides,
});

const awardChart = (overrides: Record<string, unknown> = {}) =>
  known(awardChartView(programDataset([entity("global/award-charts/test-air", chartState(overrides))]), "global/award-charts/test-air", "2026-12-09"));

test("an award chart's title counts its tables and zones, or says how it's priced instead", () => {
  assert.equal(awardChartTitle(awardChart()), "Test Air award chart: 1 price table, 1 zone");
  assert.equal(awardChartTitle(awardChart({ zones: null, dynamic_carriers: ["global/carriers/ta"] })), "Test Air award chart: 1 price table, priced by distance, 1 airline priced dynamically");
  assert.equal(awardChartTitle(awardChart({ pricing: "dynamic", zones: null, tables: null, distance_basis: null })), "Test Air award chart: priced dynamically, no published chart");
  assert.equal(awardChartTitle(awardChart({ pricing: "unknown", zones: null, tables: null, distance_basis: null })), "Test Air award chart: pricing not recorded");
});

test("a chart title with zone maps but no zones says priced by distance, as its summary does", () => {
  const v = awardChart();
  const noZones = { ...v, zoneMaps: [...v.zoneMaps, ...v.zoneMaps], zoneCount: 0 };
  assert.equal(awardChartTitle(noZones), "Test Air award chart: 1 price table, priced by distance");
});

test("a hotel chart's title counts categories and price levels", () => {
  const hotel = (state: Record<string, unknown>) =>
    known(hotelChartView(programDataset([entity("global/hotel-charts/test-hotel", { program: HOTEL_PROGRAM, categories: null, dynamic: null, notes: { free_night: null, other: null }, ...state })]), "global/hotel-charts/test-hotel", "2026-12-09"));
  assert.equal(hotelChartTitle(hotel({ pricing: "chart", categories: { "1": { standard: 5000 }, "2": { standard: 9000 } } })), "Test Hotel hotel chart: 2 categories, 1 price level");
  assert.equal(hotelChartTitle(hotel({ pricing: "dynamic" })), "Test Hotel hotel chart: priced dynamically, no published chart");
});

test("a chart's JSON-LD is a WebPage about its program", () => {
  const v = awardChart();
  const url = "https://op.iexj.com/charts/test-air/";
  const programUrl = "https://op.iexj.com/programs/test-air/";
  assert.deepEqual(chartJsonLd(awardChartTitle(v), url, v.summary, v.basics.lastChanged, { name: "Test Air", url: programUrl }), {
    "@context": "https://schema.org",
    "@type": "WebPage",
    "@id": url,
    url,
    name: "Test Air award chart: 1 price table, 1 zone",
    description: v.summary,
    dateModified: "2019-01-01",
    about: { "@type": "ProgramMembership", "@id": `${programUrl}#program`, programName: "Test Air", url: programUrl },
  });
});

test("the transfer matrix's title and description count its bank currencies and partners", () => {
  const m = transferMatrix(programDataset(), "2026-12-09");
  assert.equal(matrixTitle(m), "Transfer partners: 1 bank currency, 3 partner programs");
  assert.equal(matrixDescription(m), "Transfer ratios from 1 bank currency to 2 airline programs and 1 hotel program, with card limits, per-card ratios and fees.");
});

test("the changes page title gives the newest change's day, or its window when it isn't exact", () => {
  const item = { exact: true, start: "2026-12-05", end: "2026-12-05" };
  assert.equal(changesTitle(7, item), "Changes: the latest 7, newest Dec 5, 2026");
  assert.equal(changesTitle(1, { exact: false, start: "2026-11-01", end: "2026-11-30" }), "Changes: the latest 1, newest Nov 1–30, 2026");
  assert.equal(changesTitle(0, null), "Changes: none recorded yet");
});

test("a month's description adds its first change only in whole phrases, never stopping on a value", () => {
  const answer = "In September 2020, 18 changes took effect (2 offers · 16 earn).";
  assert.equal(monthDescription(answer, "Chase Freedom: Annual fee: $0 → $95"), `${answer} Chase Freedom: Annual fee: $0 → $95.`);
  const long = "Chase Sapphire Preferred Card: Earn on dining: 2x → 3x; Earn on travel portal: 2x → 5x; Earn on streaming: 3x added";
  const cut = monthDescription(answer, long);
  assert.equal(cut, `${answer} Chase Sapphire Preferred Card: Earn on dining: 2x → 3x; and more.`);
  assert.ok(cut.length <= 160);
  const existing = monthDescription(answer, `${long} (existing cardholders)`);
  assert.equal(existing, `${answer} Chase Sapphire Preferred Card: Earn on dining: 2x → 3x (existing cardholders); and more.`);
  assert.equal(monthDescription(answer, `A very long card name that cannot fit in whole at all, not even its first phrase, ${"x".repeat(80)}: 1x → 2x`), answer);
  assert.equal(monthDescription(answer, null), answer);
});

test("a long description is cut at the last sentence end that fits", () => {
  const first = "The Test Card has a $95 annual fee and a 60,000-point welcome offer after $4,000 in 3 months.";
  const text = `${first} Its points are Test Rewards, which transfer to 12 airline programs and 4 hotel programs, only some of them open.`;
  assert.equal(entityDescription(text), first);
});

test("a description with no sentence end that fits never ends right after a number", () => {
  const lead = "A card with a 60,000-point welcome offer, plus benefits that continue far beyond every ordinary need, quite honest, yes really truly, yes";
  const text = `${lead} after $4,000 in 3 months and then more words follow here`;
  assert.ok(text.slice(0, 160).endsWith(" in 3 mont"));
  const d = entityDescription(text);
  assert.ok(d.length <= 160);
  assert.equal(d, `${lead}…`);
});

test("a description never ends on a dangling and, or, after, with, for, of or to", () => {
  for (const word of ["and", "or", "after", "with", "for", "of", "to"]) {
    const filler = "Words go here to fill the line, ".repeat(4).trimEnd();
    const text = `${filler} ${"x".repeat(160 - filler.length - word.length - 2)} ${word} the rest of the sentence continues on`;
    const d = entityDescription(text);
    assert.ok(d.endsWith("…"));
    assert.doesNotMatch(d, new RegExp(`\\b${word}…$`));
  }
});

test("a description that is cut after a currency amount drops the amount and the word before it", () => {
  const text = `${"The Test Card has a long summary that runs on and on, ".repeat(2)}with a welcome offer after $4,000 in 3 months. Its points are Test Rewards.`;
  const d = entityDescription(text);
  assert.doesNotMatch(d, /[\d$]…$/);
  assert.doesNotMatch(d, /\b(after|in)…$/);
});

test("a description that would end on 'of up' or 'above the usual' drops those words", () => {
  const lead = "The Test Card has a $95 annual fee (waived the first year) and a welcome offer, which is a very long offer indeed";
  const text = `${lead} of up to 80,000 points after $4,000 in 3 months, above the usual 75K and more words`;
  const d = entityDescription(text);
  assert.doesNotMatch(d, /\b(up|of|above|the|usual)…$/);
  assert.doesNotMatch(d, /[\d$]…$/);
});

test("an abbreviation like U.S. is not taken for the end of a sentence", () => {
  const text = `As of Dec 10, 2026, the U.S. Test Card has a $95 annual fee and a long run of other terms, benefits, perks and conditions that keep going well past the limit of what anyone would ever read in one go.`;
  const d = entityDescription(text);
  assert.ok(d.length > "As of Dec 10, 2026, the U.S.".length);
  assert.ok(d.endsWith("…"));
});

const FILLER = "Words that fill the line with plain text so the cut falls where the test wants it to fall";

test("a description is never cut inside an open parenthesis", () => {
  const text = `${FILLER}, then a welcome offer of up to 100,000 points (varies by applicant) and more words that go on and on`;
  const d = entityDescription(text);
  assert.ok(d.length <= 160);
  assert.ok((d.match(/\(/g) ?? []).length === (d.match(/\)/g) ?? []).length);
  const open = entityDescription(`${FILLER} ${"x ".repeat(18)}of up to 100,000 points (varies by applicant) after more`);
  assert.doesNotMatch(open, /\([^)]*…$/);
});

test("a trailing comparison clause is dropped whole, not left as 'the highest'", () => {
  const text = `${FILLER} after $4,000 in 3 months, the highest of 3 offers recorded since 2019 and more words follow`;
  const d = entityDescription(text);
  assert.doesNotMatch(d, /highest|, the/);
  assert.ok(d.endsWith("…"));
  assert.doesNotMatch(d, /[\d$]…$/);
});

test("a word cut that falls back to a sentence end keeps the sentence whole, even when it ends on a word like Plus", () => {
  const lead = "Thai Airways International (TG) is in Star Alliance, with partners across Asia and Europe. Its own program is Royal Orchid Plus.";
  assert.ok(lead.length < 150);
  assert.equal(clipped(`${lead} 17 ${"x".repeat(200)}`, false), lead);
  assert.equal(clipped(`${lead} ${"9".repeat(200)}`, false), lead);
});

test("Inc., No., Co., e.g. and i.e. are not sentence ends", () => {
  for (const abbreviation of ["Inc.", "No.", "Co.", "e.g.", "i.e."]) {
    const text = `${FILLER} and ${abbreviation} ${"then more words and words ".repeat(5)}`;
    const d = entityDescription(text);
    assert.ok(d.endsWith("…"), abbreviation);
    assert.ok(d.length > FILLER.length, abbreviation);
  }
});

test("over the real dataset no description ends inside a parenthesis, after a number, on a dangling word or in a comparison clause, and a card's fee stays", () => {
  const real = loadDataset(join(REPO_ROOT, "data")).dataset;
  const today = "2026-12-09";
  const rows = cardsIndex(real, today);
  assert.ok(rows.length > 90);
  const bad: string[] = [];
  for (const row of rows) {
    const v = knownCardView(real, row.id, today, null);
    const d = cardDescription(v);
    const body = d.endsWith("…") ? d.slice(0, -1) : d;
    const last = body.split(" ").at(-1)!.replace(/[,;:.]+$/, "").toLowerCase();
    if ((body.match(/\(/g) ?? []).length !== (body.match(/\)/g) ?? []).length) bad.push(`${row.id}: open parenthesis`);
    if (d.endsWith("…") && /[\d$%]$/.test(body)) bad.push(`${row.id}: ends after a number`);
    if (d.endsWith("…") && DANGLING.has(last)) bad.push(`${row.id}: ends on "${last}"`);
    if (d.endsWith("…") && /, (the (highest|lowest|usual)|above|below)\b[^,]*$/i.test(body)) bad.push(`${row.id}: ends inside a comparison clause`);
    const fee = v.fee.cents === null ? null : v.fee.cents === 0 ? "no annual fee" : money(v.fee.cents);
    if (fee !== null && !d.includes(fee)) bad.push(`${row.id}: lost its fee ${fee}`);
  }
  assert.deepEqual(bad, []);
});
