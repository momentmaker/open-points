import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { loadDataset } from "../../../src/dataset.js";
import { REPO_ROOT } from "../lib/data.js";
import { cardView } from "./card.js";
import { entity } from "./fixtures.js";
import { entityPages } from "./pages.js";
import { entityPath, PAGE_KINDS } from "./paths.js";
import { programDataset } from "./program-fixtures.js";

const TODAY = "2026-12-09";

test("every entity of a page kind with a record as of today has a page; transfers and rules don't", () => {
  const pages = entityPages(programDataset(), TODAY);
  assert.deepEqual([...new Set(pages.map((p) => p.kind))].sort(), ["alliance", "award-chart", "card", "carrier", "hotel-chart", "issuer", "program"]);
  for (const page of pages) assert.equal(page.path, entityPath(page.id), page.id);
  assert.ok(pages.every((p) => PAGE_KINDS.has(p.kind)));
});

test("a page names its entity, a card with its issuer", () => {
  const byId = new Map(entityPages(programDataset(), TODAY).map((p) => [p.id, p.name]));
  assert.equal(byId.get("us/cards/test-bank/premier"), "Test Bank Premier");
  assert.equal(byId.get("global/carriers/ta"), "Test Airways A");
  assert.equal(byId.get("global/award-charts/test-air"), "Test Air award chart");
});

test("an entity first recorded after today has no page yet", () => {
  const later = entity("global/carriers/tz", { iata: "TZ", name: { en: "Later Air" }, program: null }, [], "2027-01-01");
  const ids = entityPages(programDataset([later]), TODAY).map((p) => p.id);
  assert.ok(!ids.includes("global/carriers/tz"));
});

test("in the real dataset, the cards with pages are exactly the cards with a card view", () => {
  const { dataset } = loadDataset(join(REPO_ROOT, "data"));
  const today = new Date().toISOString().slice(0, 10);
  const fromPages = entityPages(dataset, today).filter((p) => p.kind === "card").map((p) => p.id);
  const fromViews = [...dataset.entities.values()].filter((e) => e.kind === "card" && cardView(dataset, e.id, today, null) !== null).map((e) => e.id);
  assert.deepEqual(fromPages, fromViews);
});
