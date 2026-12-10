import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadDataset } from "../../../src/dataset.js";
import type { Kind } from "../../../src/kinds.js";
import { REPO_ROOT } from "../lib/data.js";
import { dataDirUrl, dataUrl, entityPath, hasPage, INDEX_PAGES, kindOfPagePath, PAGE_KINDS, pagePath, PAGES_LIVE } from "./paths.js";

const SAMPLES: { kind: Kind; id: string; path: string }[] = [
  { kind: "card", id: "us/cards/amex/platinum", path: "/cards/amex/platinum/" },
  { kind: "program", id: "us/programs/chase-ur", path: "/programs/chase-ur/" },
  { kind: "program", id: "global/programs/aeroplan", path: "/programs/aeroplan/" },
  { kind: "carrier", id: "global/carriers/aa", path: "/airlines/aa/" },
  { kind: "alliance", id: "global/alliances/star-alliance", path: "/alliances/star-alliance/" },
  { kind: "issuer", id: "us/issuers/chase", path: "/issuers/chase/" },
  { kind: "award-chart", id: "global/award-charts/aeroplan", path: "/charts/aeroplan/" },
  { kind: "hotel-chart", id: "global/hotel-charts/world-of-hyatt", path: "/charts/hotels/world-of-hyatt/" },
];

const ROUTES: Partial<Record<Kind, string>> = {
  card: "cards/[issuer]/[slug].astro",
  program: "programs/[slug].astro",
  carrier: "airlines/[code].astro",
  alliance: "alliances/[slug].astro",
  issuer: "issuers/[slug].astro",
  "award-chart": "charts/[slug].astro",
  "hotel-chart": "charts/hotels/[slug].astro",
};

const PAGES_DIR = fileURLToPath(new URL("../pages/", import.meta.url));

test("each page kind has its own site path", () => {
  for (const { id, path } of SAMPLES) assert.equal(pagePath(id), path, id);
});

test("the page kinds are cards, programs, airlines, alliances, issuers and charts", () => {
  assert.deepEqual([...PAGE_KINDS].sort(), ["alliance", "award-chart", "card", "carrier", "hotel-chart", "issuer", "program"]);
});

test("an entity page's path gives back its kind", () => {
  for (const { kind, path } of SAMPLES) assert.equal(kindOfPagePath(path), kind, path);
});

test("index pages, month pages and other paths have no entity kind", () => {
  for (const path of ["/", "/cards/", "/cards/chase/", "/charts/", "/charts/hotels/", "/changes/2026-11/", "/about/", "/search/", "/404.html"]) {
    assert.equal(kindOfPagePath(path), null, path);
  }
});

test("a kind without pages links to its raw JSON on GitHub", () => {
  for (const id of ["us/transfers/chase-ur/hyatt", "us/rules/chase-5-24", "global/taxonomy/categories", "global/geo/airports", "us/transfer-bonuses/x/y"]) {
    assert.equal(pagePath(id), null, id);
    assert.equal(hasPage(id), false, id);
    assert.equal(entityPath(id), dataUrl(id), id);
  }
  assert.equal(dataUrl("global/geo/airports"), "https://github.com/momentmaker/open-points/blob/main/data/global/geo/airports.json");
});

test("a page kind is linked to its page only once that page ships", () => {
  for (const { kind, id, path } of SAMPLES) {
    assert.equal(hasPage(id), PAGES_LIVE.has(kind), id);
    assert.equal(entityPath(id), PAGES_LIVE.has(kind) ? path : dataUrl(id), id);
  }
});

test("cards have pages", () => {
  assert.equal(entityPath("us/cards/chase/sapphire-reserve"), "/cards/chase/sapphire-reserve/");
});

test("a kind is live exactly when its page route exists", () => {
  for (const kind of PAGE_KINDS) {
    const route = ROUTES[kind];
    assert.ok(route, `${kind} has no route listed in this test`);
    assert.equal(PAGES_LIVE.has(kind), existsSync(join(PAGES_DIR, route)), `${kind}: add it to PAGES_LIVE in the commit that adds pages/${route}`);
  }
  for (const kind of PAGES_LIVE) assert.ok(PAGE_KINDS.has(kind), kind);
});

test("an id that isn't an entity id is refused", () => {
  assert.throws(() => entityPath("cards/amex"), /not an entity id/);
});

test("no two entities in the real dataset share a site path, so program slugs are unique across us/ and global/", () => {
  const { dataset } = loadDataset(join(REPO_ROOT, "data"));
  const seen = new Map<string, string>();
  for (const id of dataset.entities.keys()) {
    const path = pagePath(id);
    if (path === null) continue;
    assert.ok(!seen.has(path), `${id} and ${seen.get(path)} would both be at ${path}`);
    seen.set(path, id);
  }
  assert.ok([...seen.values()].some((id) => id.startsWith("us/programs/")) && [...seen.values()].some((id) => id.startsWith("global/programs/")));
});

test("no award chart in the real dataset is slugged hotels, the folder hotel chart pages live under", () => {
  const { dataset } = loadDataset(join(REPO_ROOT, "data"));
  const awardCharts = [...dataset.entities.values()].filter((e) => e.kind === "award-chart");
  assert.ok(awardCharts.length > 0);
  for (const chart of awardCharts) assert.notEqual(pagePath(chart.id), "/charts/hotels/", chart.id);
});

test("a data folder links to its listing on GitHub", () => {
  assert.equal(dataDirUrl("us/transfers"), "https://github.com/momentmaker/open-points/tree/main/data/us/transfers");
});

test("the index pages are every top-level index the site has, plus About", () => {
  assert.deepEqual(INDEX_PAGES.map((p) => p.text), ["Cards", "Programs", "Airlines", "Alliances", "Issuers", "Charts", "Transfers", "Changes", "Coming up", "Tools", "Data", "About"]);
  for (const { href } of INDEX_PAGES) {
    const page = href === "/about/" ? "about.astro" : join(href.slice(1), "index.astro");
    assert.ok(existsSync(join(PAGES_DIR, page)), `${href} has no page`);
  }
});
