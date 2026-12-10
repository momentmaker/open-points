import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { loadDataset } from "../../../src/dataset.js";
import { awardChartView, hotelChartView } from "../model/chart.js";
import { fixtureDataset, knownCardView, PREMIER } from "../model/fixtures.js";
import { programView } from "../model/program.js";
import { AIR, BANK, HOTEL_PROGRAM, programDataset } from "../model/program-fixtures.js";
import { REPO_ROOT } from "./data.js";
import { offerReading } from "./labels.js";
import { cardOg, chartOg, ogAlt, ogHash, ogImageUrl, ogPath, ogVersion, programOg, SITE_OG, type OgCard } from "./og-card.js";

const TODAY = "2026-12-09";
const view = (options: Parameters<typeof fixtureDataset>[0] = {}) => knownCardView(fixtureDataset(options), PREMIER, TODAY, null);

test("a normal card shows its issuer, fee, offer and standing badge", () => {
  assert.deepEqual(cardOg(view()), {
    kind: "card",
    title: "Test Bank Premier",
    eyebrow: "Test Bank",
    lines: ["Annual fee $795", "125,000 points"],
    badge: "Highest of 3 offers since 2019",
    path: "/cards/test-bank/premier/",
  });
});

test("an offer with an end date adds an Ends line", () => {
  assert.deepEqual(cardOg(view({ ends: "2027-01-13" })).lines, ["Annual fee $795", "125,000 points", "Ends Jan 13, 2027"]);
});

test("an up-to offer says so, with the page's wording, and has no badge", () => {
  const og = cardOg(view({ latestUpTo: true }));
  assert.deepEqual(og.lines, ["Annual fee $795", "Up to 125,000 points (varies by applicant)"]);
  assert.equal(og.badge, null);
});

test("a card with no offer says what its page says", () => {
  const og = cardOg(view({ offers: null }));
  const reading = offerReading(view({ offers: null }));
  assert.deepEqual(reading, { value: "None recorded", sub: "No public offer recorded", current: false });
  assert.deepEqual(og.lines, ["Annual fee $795", "Welcome offer: None recorded", "No public offer recorded"]);
  assert.equal(og.badge, null);
});

test("an ended offer is not shown as current", () => {
  const og = cardOg(view({ ends: "2026-12-01" }));
  const reading = offerReading(view({ ends: "2026-12-01" }));
  assert.deepEqual(reading, { value: "Ended Dec 1, 2026", sub: "Not rechecked since", current: false });
  assert.deepEqual(og.lines, ["Annual fee $795", "Welcome offer: Ended Dec 1, 2026", "Not rechecked since"]);
  assert.equal(og.badge, null);
});

test("a card closed to new applicants says so instead of an offer", () => {
  assert.deepEqual(cardOg(view({ status: "closed-to-new" })).lines, ["Annual fee $795", "Welcome offer: None", "Not open to new applicants"]);
});

test("a card name that repeats its issuer isn't doubled in the title", () => {
  assert.equal(cardOg(view({ name: "Test Bank Premier" })).title, "Test Bank Premier");
});

test("a bank program shows the cards that earn it and where it transfers", () => {
  const v = programView(programDataset(), BANK, TODAY);
  assert.ok(v);
  const og = programOg(v);
  assert.equal(og.kind, "program");
  assert.equal(og.title, "Test Points");
  assert.equal(og.eyebrow, "Bank program");
  assert.equal(og.path, "/programs/test-points/");
  assert.deepEqual(og.lines, [`Earned by ${v.earnedBy.length + v.earnedByClosed.length} cards`, `Transfers to ${v.transfersOut.length} programs`]);
  assert.equal(og.badge, null);
});

test("an airline program shows points in, airlines it books and award pricing", () => {
  const v = programView(programDataset(), AIR, TODAY);
  assert.ok(v);
  const og = programOg(v);
  assert.equal(og.eyebrow, "Airline program");
  assert.equal(og.lines[0], `Points from ${v.transfersIn.length} programs`);
  assert.match(og.lines[1]!, /^Books \d+ airlines?$/);
  assert.equal(og.lines[2], "Award pricing: Published chart");
});

test("a hotel program shows points in and award pricing", () => {
  const v = programView(programDataset(), HOTEL_PROGRAM, TODAY);
  assert.ok(v);
  assert.deepEqual(programOg(v).lines, [`Points from ${v.transfersIn.length} program${v.transfersIn.length === 1 ? "" : "s"}`, "Award pricing: Dynamic"]);
});

const real = loadDataset(join(REPO_ROOT, "data")).dataset;

test("an award chart shows its program's pricing, tables and zones", () => {
  const v = awardChartView(real, "global/award-charts/aadvantage", TODAY);
  assert.ok(v);
  const og = chartOg(v);
  assert.equal(og.kind, "chart");
  assert.equal(og.title, v.name);
  assert.equal(og.eyebrow, "Award chart");
  assert.equal(og.path, v.basics.path);
  assert.equal(og.lines[0], "Award pricing: Published chart");
  assert.match(og.lines[1]!, /^\d+ price tables?$/);
});

test("a hotel chart is labeled as one", () => {
  const id = [...real.entities.values()].find((e) => e.kind === "hotel-chart" && hotelChartView(real, e.id, TODAY)?.pricing === "chart")?.id;
  assert.ok(id);
  const v = hotelChartView(real, id, TODAY)!;
  const og = chartOg(v);
  assert.equal(og.eyebrow, "Hotel chart");
  assert.equal(og.lines[0], "Award pricing: Published chart");
  assert.match(og.lines[1]!, /categor/);
});

test("the site image names the project and has no badge", () => {
  assert.equal(SITE_OG.kind, "site");
  assert.equal(SITE_OG.title, "open-points");
  assert.equal(SITE_OG.badge, null);
});

test("each page kind maps to its image path; every other page uses the site image", () => {
  assert.equal(ogPath("/cards/chase/sapphire-reserve/"), "/og/cards/chase/sapphire-reserve.png");
  assert.equal(ogPath("/programs/test-points/"), "/og/programs/test-points.png");
  assert.equal(ogPath("/charts/aadvantage/"), "/og/charts/aadvantage.png");
  assert.equal(ogPath("/charts/hotels/hyatt/"), "/og/charts/hotels/hyatt.png");
  for (const path of ["/", "/cards/", "/airlines/ba/", "/issuers/chase/", "/tools/award/", "/charts/", "/404.html"]) assert.equal(ogPath(path), "/og/site.png");
});

test("the hash is stable and changes with any field or the renderer version", () => {
  const base: OgCard = { kind: "card", title: "T", eyebrow: "E", lines: ["a"], badge: null, path: "/cards/x/y/" };
  assert.equal(ogHash(base, "1"), ogHash({ ...base }, "1"));
  const changed: OgCard[] = [
    { ...base, kind: "program" }, { ...base, title: "U" }, { ...base, eyebrow: "F" },
    { ...base, lines: ["b"] }, { ...base, lines: ["a", "b"] }, { ...base, badge: "B" }, { ...base, path: "/cards/x/z/" },
  ];
  const hashes = new Set([ogHash(base, "1"), ogHash(base, "2"), ...changed.map((c) => ogHash(c, "1"))]);
  assert.equal(hashes.size, changed.length + 2);
  assert.match(ogHash(base, "1"), /^[0-9a-f]{64}$/);
});

test("an image URL carries the first 8 hex characters of its hash, so a changed image gets a new URL", () => {
  const hash = "0123456789abcdef".repeat(4);
  assert.equal(ogVersion(hash), "01234567");
  const manifest = { "/og/site.png": "aaaaaaaa", "/og/cards/a/b.png": "bbbbbbbb" };
  assert.equal(ogImageUrl("/cards/a/b/", manifest), "/og/cards/a/b.png?v=bbbbbbbb");
  assert.equal(ogImageUrl("/about/", manifest), "/og/site.png?v=aaaaaaaa");
  assert.throws(() => ogImageUrl("/cards/a/c/", manifest), /\/og\/cards\/a\/c\.png/);
});

test("a page's image alt describes the preview of its title, and the site image has its own", () => {
  assert.equal(ogAlt("/cards/a/b/", "Name: $95 fee · open-points"), "Preview of Name: $95 fee · open-points");
  assert.match(ogAlt("/about/", "About · open-points"), /^open-points: an open dataset/);
});

test("an offer reading is current only for an open card with a live offer", () => {
  assert.equal(offerReading(view()).current, true);
  assert.equal(offerReading(view({ latestUpTo: true })).current, true);
  assert.equal(offerReading(view({ offers: null })).current, false);
  assert.equal(offerReading(view({ ends: "2026-12-01" })).current, false);
  assert.equal(offerReading(view({ status: "closed-to-new" })).current, false);
});
