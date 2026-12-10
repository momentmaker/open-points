import { test } from "node:test";
import assert from "node:assert/strict";
import { brokenLinks, missingCardPages, pageProblems, sitemapGaps } from "./check-lib.js";

const good = `<html><head><title>X · open-points</title><meta name="description" content="d"><link rel="canonical" href="https://op.iexj.com/cards/"><script type="application/ld+json">{"a":1}</script></head><body><h1>X</h1><a href="/about/">a</a></body></html>`;

test("a complete page has no problems", () => {
  assert.deepEqual(pageProblems(good, "/cards/"), []);
});

test("missing description, wrong canonical, two h1s and bad JSON-LD are reported", () => {
  const bad = good.replace(/<meta name="description"[^>]*>/, "").replace('/cards/"', '/other/"').replace("<h1>X</h1>", "<h1>X</h1><h1>Y</h1>").replace('{"a":1}', "{nope");
  assert.equal(pageProblems(bad, "/cards/").length, 4);
});

test("internal links to missing pages are broken; assets and existing pages are fine", () => {
  const pages = new Map([["/", `<a href="/about/">x</a><a href="/nope/">y</a><a href="/favicon.svg">z</a>`], ["/about/", ""]]);
  assert.deepEqual(brokenLinks(pages, new Set(["/favicon.svg"])), ["/ → /nope/"]);
});

test("every card id needs a page, and the sitemap must list every page", () => {
  assert.deepEqual(missingCardPages(["us/cards/a/b", "us/cards/c/d"], new Set(["/cards/a/b/"])), ["us/cards/c/d"]);
  assert.deepEqual(sitemapGaps("<loc>https://op.iexj.com/</loc>", new Set(["/", "/about/"])), ["/about/"]);
});
