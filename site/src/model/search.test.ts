import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { loadDataset } from "../../../src/dataset.js";
import { REPO_ROOT } from "../lib/data.js";
import { aliasIndex, parseQuery } from "../lib/palette.js";
import { entityPages } from "./pages.js";
import { card, cardState } from "./fixtures.js";
import { programDataset } from "./program-fixtures.js";
import { searchEntries } from "./search.js";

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
