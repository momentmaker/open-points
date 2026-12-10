import { test } from "node:test";
import assert from "node:assert/strict";
import { brokenLinks, feedProblems, isNoindex, pagefindMetaProblems, missingCardPages, pageProblems, searchProblems, sitemapGaps, strayFeeds } from "./check-lib.js";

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

const atom = `<?xml version="1.0" encoding="utf-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom"><id>x</id><title>A &amp; B</title></feed>\n`;
const jsonFeed = JSON.stringify({ version: "https://jsonfeed.org/version/1.1", title: "x", items: [] });

test("a well-formed Atom feed and a JSON Feed with items have no problems", () => {
  assert.deepEqual(feedProblems("/feed.xml", atom), []);
  assert.deepEqual(feedProblems("/feed.json", jsonFeed), []);
});

test("a malformed Atom feed, a non-Atom root, bad JSON and a JSON Feed without items are reported", () => {
  assert.notDeepEqual(feedProblems("/feed.xml", atom.replace("&amp;", "&")), []);
  assert.notDeepEqual(feedProblems("/feed.xml", "<rss></rss>"), []);
  assert.notDeepEqual(feedProblems("/feed.json", "{nope"), []);
  assert.notDeepEqual(feedProblems("/feed.json", JSON.stringify({ version: "https://jsonfeed.org/version/1.1", title: "x" })), []);
});

test("every page's feed comes as a pair, and no feed lacks its page", () => {
  const files = new Set(["/feed.xml", "/feed.json", "/cards/a/b/feed.xml", "/cards/a/b/feed.json", "/programs/x/feed.xml", "/gone/feed.xml", "/gone/feed.json"]);
  assert.deepEqual(strayFeeds(files, new Set(["/", "/cards/a/b/", "/programs/x/"])), ["/programs/x/feed.json is missing", "/gone/ has feeds but no page"]);
});

test("a page marked noindex is told apart from an indexable one", () => {
  assert.equal(isNoindex(`<head><meta name="robots" content="noindex"></head>`), true);
  assert.equal(isNoindex(good), false);
});

const aliases = JSON.stringify({ targets: [{ name: "ANA", path: "/airlines/nh/", kind: "Airline" }, { name: "Gone", path: "/cards/x/gone/", kind: "Card" }], aliases: { nh: [0] } });

test("the search index must exist and every jump must land on a page", () => {
  const pages = new Set(["/airlines/nh/"]);
  assert.deepEqual(searchProblems(aliases, new Set(["/pagefind/pagefind.js"]), pages), ["the palette jumps to /cards/x/gone/, which has no page"]);
  assert.deepEqual(searchProblems(null, new Set(), pages), ["the Pagefind index is missing (run pagefind after astro build)", "the palette's alias index is missing"]);
  assert.deepEqual(searchProblems("{nope", new Set(["/pagefind/pagefind.js"]), pages), ["the palette's alias index does not parse"]);
});

const noindexPage = `<html><head><title>Search · open-points</title><meta name="description" content="d"><meta name="robots" content="noindex"></head><body><h1>Search</h1></body></html>`;

test("a noindex page needs no canonical but still needs a title, a description, one h1 and parsable JSON-LD", () => {
  assert.deepEqual(pageProblems(noindexPage, "/search/", { noindex: true }), []);
  const bad = noindexPage.replace(/<title>[^<]*<\/title>/, "").replace("<h1>Search</h1>", "<h1>A</h1><h1>B</h1>").replace("</head>", `<script type="application/ld+json">{nope</script></head>`);
  assert.deepEqual(pageProblems(bad, "/search/", { noindex: true }), ["missing <title>", "more than one <h1>", "JSON-LD does not parse"]);
  assert.ok(pageProblems(noindexPage, "/search/").some((p) => p.startsWith("canonical is missing")));
});

test("inline Pagefind meta is one key:value without commas; values with commas go through an attribute", () => {
  assert.deepEqual(pagefindMetaProblems(`<main data-pagefind-meta="kind:Card"><meta data-pagefind-meta="title[content]" content="Cards, points and more">`), []);
  assert.deepEqual(pagefindMetaProblems(`<main data-pagefind-meta="kind:Page, title:Cards, points">`), ["Pagefind meta \"kind:Page, title:Cards, points\" has a comma; Pagefind would split it"]);
});
