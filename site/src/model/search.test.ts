import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { loadDataset } from "../../../src/dataset.js";
import { REPO_ROOT } from "../lib/data.js";
import { aliasIndex, parseQuery } from "../lib/palette.js";
import { entityPages } from "./pages.js";
import { card, cardState } from "./fixtures.js";
import { programDataset } from "./program-fixtures.js";
import { searchEntries, siteAliasIndex } from "./search.js";

const TODAY = "2026-12-09";
const dataset = programDataset();
const index = aliasIndex(searchEntries(dataset, TODAY, entityPages(dataset, TODAY)));
const jump = (query: string) => parseQuery(query, index).jumps.map((t) => `${t.kind} ${t.path}`);

test("an airline's IATA code and name jump to its page", () => {
  assert.deepEqual(jump("TA"), ["Airline /airlines/ta/"]);
  assert.deepEqual(jump("test airways a"), ["Airline /airlines/ta/"]);
});

test("a card jumps by its full name, its own name and its id", () => {
  assert.deepEqual(jump("Test Bank Premier"), ["Card /cards/test-bank/premier/"]);
  assert.deepEqual(jump("premier"), ["Card /cards/test-bank/premier/"]);
  assert.deepEqual(jump("test-bank premier"), ["Card /cards/test-bank/premier/"]);
});

test("a card whose name starts with its issuer's also jumps by the rest of its name and by issuer and id, but not by a bare id word", () => {
  const gold = card("us/cards/test-bank/gold", cardState({ name: { en: "Test Bank Gold Rewards®" }, family: "gold" }));
  const ds = programDataset([gold]);
  const goldIndex = aliasIndex(searchEntries(ds, TODAY, entityPages(ds, TODAY)));
  for (const query of ["Test Bank Gold Rewards", "gold rewards", "test-bank gold"]) {
    assert.deepEqual(parseQuery(query, goldIndex).jumps.map((t) => t.path), ["/cards/test-bank/gold/"], query);
  }
  assert.deepEqual(parseQuery("gold", goldIndex).jumps, []);
});

test("in the real dataset, common card words search instead of jumping, and issuer plus id jumps", () => {
  const { dataset: real } = loadDataset(join(REPO_ROOT, "data"));
  const pages = entityPages(real, TODAY);
  const realIndex = aliasIndex(searchEntries(real, TODAY, pages));
  for (const word of ["platinum", "gold", "blue", "green", "frontier", "venture"]) assert.deepEqual(parseQuery(word, realIndex).jumps, [], word);
  assert.deepEqual(parseQuery("amex platinum", realIndex).jumps.map((t) => t.path), ["/cards/amex/platinum/"]);
});

test("an airline's code jumps only when typed in capitals", () => {
  assert.deepEqual(jump("TA"), ["Airline /airlines/ta/"]);
  assert.deepEqual(jump("ta"), []);
  assert.deepEqual(jump("Ta"), []);
});

test("a program jumps by name and by its id; its chart only by the chart's own name", () => {
  assert.deepEqual(jump("test air"), ["Program /programs/test-air/"]);
  assert.deepEqual(jump("test-points"), ["Program /programs/test-points/"]);
  assert.deepEqual(jump("Test Air award chart"), ["Chart /charts/test-air/"]);
  assert.deepEqual(jump("test hotel hotel chart"), ["Chart /charts/hotels/test-hotel/"]);
});

test("issuers and alliances jump by name", () => {
  assert.deepEqual(jump("test bank"), ["Issuer /issuers/test-bank/"]);
  assert.deepEqual(jump("test alliance"), ["Alliance /alliances/test-alliance/"]);
});

test("every page in the real dataset can be reached by its name", () => {
  const { dataset: real } = loadDataset(join(REPO_ROOT, "data"));
  const today = new Date().toISOString().slice(0, 10);
  const pages = entityPages(real, today);
  const realIndex = aliasIndex(searchEntries(real, today, pages));
  for (const page of pages) {
    assert.ok(parseQuery(page.name, realIndex).jumps.some((t) => t.path === page.path), `${page.name} (${page.id})`);
  }
  for (const code of ["NH", "BA", "UA", "AS"]) assert.equal(realIndex.codes[code]?.length, 1, code);
});

const cardIndex = (...extra: ReturnType<typeof card>[]) => {
  const ds = programDataset(extra);
  return aliasIndex(searchEntries(ds, TODAY, entityPages(ds, TODAY)));
};
const paths = (query: string, idx: ReturnType<typeof aliasIndex>) => parseQuery(query, idx).jumps.map((t) => t.path);

test("a card also jumps by its name without a trailing Rewards Credit Card, Credit Card or Card, with or without its issuer", () => {
  const voyager = card("us/cards/test-bank/voyager-x", cardState({ name: { en: "Test Bank Voyager X Rewards Credit Card" }, family: "voyager-x" }));
  const lounge = card("us/cards/test-bank/lounge-club", cardState({ name: { en: "Test Bank Lounge Club℠ Card" }, family: "lounge-club" }));
  const idx = cardIndex(voyager, lounge);
  for (const query of ["voyager x", "test bank voyager x"]) assert.deepEqual(paths(query, idx), ["/cards/test-bank/voyager-x/"], query);
  for (const query of ["lounge club", "test bank lounge club"]) assert.deepEqual(paths(query, idx), ["/cards/test-bank/lounge-club/"], query);
});

test("a short name of one word, of generic words, shared by two cards or taken by another page is not made", () => {
  const voyager = card("us/cards/test-bank/voyager", cardState({ name: { en: "Test Bank Voyager Credit Card" }, family: "voyager" }));
  const business = card("us/cards/test-bank/business", cardState({ name: { en: "Test Bank Business Rewards Card" }, family: "business" }));
  const twinA = card("us/cards/test-bank/twin-a", cardState({ name: { en: "Test Bank Twin Star Card" }, family: "twin-a" }));
  const twinB = card("us/cards/test-bank/twin-b", cardState({ name: { en: "Test Bank Twin Star Credit Card" }, family: "twin-b" }));
  const air = card("us/cards/test-bank/test-air", cardState({ name: { en: "Test Bank Test Air Card" }, family: "test-air" }));
  const idx = cardIndex(voyager, business, twinA, twinB, air);
  assert.deepEqual(paths("voyager", idx), []);
  assert.deepEqual(paths("business rewards", idx), []);
  assert.deepEqual(paths("twin star", idx), []);
  assert.deepEqual(paths("test air", idx), ["/programs/test-air/"]);
});

const { dataset: realData } = loadDataset(join(REPO_ROOT, "data"));
const REAL_TODAY = "2026-12-10";
const realSite = siteAliasIndex(realData, REAL_TODAY);

test("in the real dataset, the documented palette examples jump where they say", () => {
  assert.equal(parseQuery("JFK HND business", realSite).jumps[0]?.path, "/tools/award-price/?from=JFK&to=HND&cabin=business");
  assert.equal(parseQuery("compare sapphire reserve venture x", realSite).jumps[0]?.path, "/tools/compare/?cards=chase/sapphire-reserve,capital-one/venture-x");
  assert.ok(parseQuery("chase ur", realSite).jumps.some((t) => t.path === "/programs/chase-ur/"));
});

test("in the real dataset, no alias leads to two cards", () => {
  const shared = Object.entries(realSite.aliases)
    .filter(([, list]) => list.filter((i) => realSite.targets[i]!.kind === "Card").length > 1)
    .map(([alias]) => alias);
  assert.deepEqual(shared, []);
});

test("in the real dataset, 'ihg one' names no single card", () => {
  assert.deepEqual(parseQuery("ihg one", realSite).jumps.filter((t) => t.kind === "Card"), []);
});

test("in the real dataset, no card alias is a whole-word prefix of a non-card page's name or alias", () => {
  const key = (alias: string) => ` ${alias} `;
  const cardNames = new Set(realSite.targets.flatMap((t, i) => (t.kind === "Card" ? [i] : [])).flatMap((i) => Object.entries(realSite.aliases).filter(([, list]) => list.includes(i)).map(([alias]) => alias)));
  const others = Object.entries(realSite.aliases).filter(([, list]) => list.some((i) => realSite.targets[i]!.kind !== "Card")).map(([alias]) => alias);
  const clashes = [...cardNames].filter((name) => others.some((other) => other !== name && key(other).startsWith(key(name).trimEnd() + " ")));
  assert.deepEqual(clashes, []);
});
