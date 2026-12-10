import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { loadDataset } from "../../../src/dataset.js";
import { REPO_ROOT } from "../lib/data.js";
import { BASIC, card, cardState, CLOSED, entity, event, fee, PREMIER } from "./fixtures.js";
import { entityBasics } from "./entity.js";
import { entityFeed } from "./feed.js";
import { issuerBasics, issuerView as maybeIssuerView, issuersIndex, type IssuerView } from "./issuer.js";
import { AIR, BANK, program, programDataset } from "./program-fixtures.js";
import { entityPages } from "./pages.js";
import { SITE_URL } from "./paths.js";

const TODAY = "2026-12-09";
const ISSUER = "us/issuers/test-bank";
const LONELY = "us/issuers/lonely-bank";

function issuerView(...args: Parameters<typeof maybeIssuerView>): IssuerView {
  const view = maybeIssuerView(...args);
  if (!view) throw new Error(`${args[1]} has no record as of ${args[2]}`);
  return view;
}

const issuer = (id: string, name: string) => entity(id, { links: { official: "https://example.com/bank" }, name: { en: name }, parent: "none" });
const ids = (list: { id: string }[]) => list.map((x) => x.id);

test("an issuer with no record yet has no view; a non-issuer is refused", () => {
  const late = entity(LONELY, { links: { official: "https://example.com" }, name: { en: "Lonely Bank" }, parent: "none" }, [], "2027-01-01");
  assert.equal(maybeIssuerView(programDataset([late]), LONELY, TODAY), null);
  assert.throws(() => maybeIssuerView(programDataset(), BANK, TODAY), /is a program, not an issuer/);
});

test("an issuer lists its cards open to new applicants first and its closed cards apart", () => {
  const v = issuerView(programDataset(), ISSUER, TODAY);
  assert.deepEqual([v.slug, v.name, v.official], ["test-bank", "Test Bank", "https://example.com"]);
  assert.deepEqual(ids(v.cards), [BASIC, PREMIER]);
  assert.deepEqual(v.closed.map((c) => [c.id, c.status]), [[CLOSED, "closed-to-new"]]);
  assert.equal(v.cards[0].path, "/cards/test-bank/basic/");
});

test("an issuer's points programs are the programs its cards earn, bank programs first", () => {
  const cobrand = card("us/cards/test-bank/air", cardState({ name: { en: "Air" }, family: "air", program: AIR }));
  const v = issuerView(programDataset([cobrand]), ISSUER, TODAY);
  assert.deepEqual(v.programs.map((p) => [p.id, p.type, p.path]), [[BANK, "bank", "/programs/test-points/"], [AIR, "airline", "/programs/test-air/"]]);
  assert.equal(v.summary, "Test Bank issues 4 cards we track: 3 open to new applicants and 1 closed to them. Its cards earn Test Points and Test Air.");
});

test("an issuer with only closed cards lists none as open and says so", () => {
  const lonely = card("us/cards/lonely-bank/old", cardState({ issuer: LONELY, name: { en: "Old" }, family: "old", status: "closed-to-new" }));
  const v = issuerView(programDataset([issuer(LONELY, "Lonely Bank"), lonely]), LONELY, TODAY);
  assert.deepEqual([ids(v.cards), ids(v.closed)], [[], ["us/cards/lonely-bank/old"]]);
  assert.equal(v.summary, "Lonely Bank issues 1 card we track, closed to new applicants. Its cards earn Test Points.");
});

test("an issuer whose cards earn more than three programs counts them by kind", () => {
  const cobrands = ["a", "b", "c"].map((slug) => program(`global/programs/air-${slug}`, { type: "airline" }));
  const cards = ["a", "b", "c"].map((slug) => card(`us/cards/test-bank/air-${slug}`, cardState({ name: { en: `Air ${slug}` }, family: `air-${slug}`, program: `global/programs/air-${slug}` })));
  const v = issuerView(programDataset([...cobrands, ...cards]), ISSUER, TODAY);
  assert.match(v.summary, /Its cards earn 4 points programs: 1 bank program and 3 airline programs\.$/);
});

test("an issuer whose many programs are all one type names the type once", () => {
  const cobrands = ["a", "b", "c", "d"].map((slug) => program(`global/programs/air-${slug}`, { type: "airline" }));
  const cards = ["a", "b", "c", "d"].map((slug) => card(`us/cards/lonely-bank/air-${slug}`, cardState({ issuer: LONELY, name: { en: `Air ${slug}` }, family: `air-${slug}`, program: `global/programs/air-${slug}` })));
  const v = issuerView(programDataset([issuer(LONELY, "Lonely Bank"), ...cobrands, ...cards]), LONELY, TODAY);
  assert.match(v.summary, /Its cards earn 4 airline programs\.$/);
});

test("an issuer with no cards says we haven't recorded any", () => {
  const v = issuerView(programDataset([issuer(LONELY, "Lonely Bank")]), LONELY, TODAY);
  assert.deepEqual([v.cards, v.closed, v.programs], [[], [], []]);
  assert.equal(v.summary, "We haven't recorded any cards from Lonely Bank.");
});

test("the issuers index lists each issuer by name", () => {
  assert.deepEqual(issuersIndex(programDataset([issuer(LONELY, "Lonely Bank")]), TODAY).map((v) => v.name), ["Lonely Bank", "Test Bank"]);
});

test("every real issuer has a view, and every card shows on exactly one issuer page", () => {
  const real = loadDataset(join(REPO_ROOT, "data")).dataset;
  const views = issuersIndex(real, TODAY);
  assert.equal(views.length, [...real.entities.values()].filter((e) => e.kind === "issuer").length);
  const shown = views.flatMap((v) => [...ids(v.cards), ...ids(v.closed)]).sort();
  assert.equal(new Set(shown).size, shown.length);
  assert.ok(shown.length > 90);
  assert.ok(views.every((v) => v.closed.every((c) => c.status !== "active") && v.cards.every((c) => c.status === "active")));
});

test("an issuer page lists the same changes to its cards as its feed, newest first", () => {
  const feeChange = (key: string, effective: Parameters<typeof event>[1], from: number, to: number) => event(key, effective, [{ op: "set", path: "/annual_fee", from: fee(from), to: fee(to) }]);
  const ds = programDataset([
    card(PREMIER, cardState(), [feeChange("2026-10-annual-fee", "2026-10-01", 69500, 79500)]),
    card(BASIC, cardState({ name: { en: "Basic" }, family: "basic", offers: null }), [feeChange("2026-11-annual-fee", { not_before: "2026-11-03", not_after: "2026-11-20" }, 0, 9500)]),
  ]);
  const v = issuerView(ds, ISSUER, TODAY);
  const feed = entityFeed(ds, ISSUER, TODAY, TODAY)!;
  assert.equal(v.changes.length, 2);
  assert.deepEqual(v.changes.map((i) => [i.text, new URL(i.path, SITE_URL).href, i.end]), feed.items.map((i) => [i.title, i.url, i.date]));
  assert.deepEqual(ids(v.changes.map((i) => ({ id: i.entityId }))), [BASIC, PREMIER]);
});

test("an issuer's last change is the newest of its own timeline and its cards' changes", () => {
  const feeChange = (key: string, effective: Parameters<typeof event>[1], from: number, to: number) => event(key, effective, [{ op: "set", path: "/annual_fee", from: fee(from), to: fee(to) }]);
  const ds = programDataset([card(PREMIER, cardState(), [feeChange("2026-10-annual-fee", "2026-10-01", 69500, 79500)])]);
  const v = issuerView(ds, ISSUER, TODAY);
  assert.equal(v.changes[0].end, "2026-10-01");
  assert.equal(v.basics.lastChanged, "2026-10-01");
  assert.equal(issuerBasics(ds, ISSUER, TODAY)?.lastChanged, "2026-10-01");
});

test("an issuer with no card changes keeps its own last change", () => {
  const ds = programDataset([card(PREMIER, cardState())]);
  const v = issuerView(ds, ISSUER, TODAY);
  assert.equal(v.changes.length, 0);
  assert.equal(v.basics.lastChanged, entityBasics(ds, ISSUER, TODAY)?.lastChanged);
});

test("the sitemap's issuer lastmod is the issuer page's lastChanged", () => {
  const feeChange = event("2026-10-annual-fee", "2026-10-01", [{ op: "set", path: "/annual_fee", from: fee(69500), to: fee(79500) }]);
  const ds = programDataset([card(PREMIER, cardState(), [feeChange])]);
  const page = entityPages(ds, TODAY).find((p) => p.id === ISSUER);
  assert.equal(page?.lastChanged, issuerView(ds, ISSUER, TODAY).basics.lastChanged);
  assert.equal(page?.lastChanged, "2026-10-01");
});
