import { test } from "node:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import assert from "node:assert/strict";
import { descriptionProblems, leakedTextProblems, toolDataTextProblems, faqProblems, jsBudgetProblems, ogImageProblems, liveToolProblems, builtToolDate, toolDateProblems, brokenLinks, feedProblems, notFoundProblems, isNoindex, pagefindMetaProblems, expectedEntityPaths, llmsProblems, missingEntityPages, pageProblems, searchProblems, sitemapProblems, strayFeeds } from "./check-lib.js";
import { entityPath, pagePath } from "../src/model/paths.js";
import type { Kind } from "../../src/kinds.js";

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

test("every entity of a live kind needs its built page", () => {
  assert.deepEqual(missingEntityPages(["/cards/a/b/", "/airlines/nh/", "/charts/x/"], new Set(["/cards/a/b/", "/charts/x/"])), ["/airlines/nh/"]);
});

const urlset = (...entries: [string, string][]) => `<urlset>${entries.map(([loc, lastmod]) => `<url><loc>https://op.iexj.com${loc}</loc><lastmod>${lastmod}</lastmod></url>`).join("")}</urlset>`;

test("the sitemap must list every indexable page and every listed page must exist", () => {
  const sitemap = urlset(["/", "2026-12-01"], ["/gone/", "2026-12-01"]);
  assert.deepEqual(sitemapProblems(sitemap, new Set(["/", "/about/"]), "2026-12-10"), ["sitemap lacks /about/", "sitemap lists /gone/, which has no page"]);
});

test("every lastmod is a real YYYY-MM-DD date no later than the build date", () => {
  const sitemap = urlset(["/", "2026-12-10"], ["/a/", "2026-12-11"], ["/b/", "2026-12-1"], ["/c/", "2026-02-30"]);
  assert.deepEqual(sitemapProblems(sitemap, new Set(["/", "/a/", "/b/", "/c/"]), "2026-12-10"), [
    "sitemap lastmod 2026-12-11 for /a/ is after the build date 2026-12-10",
    "sitemap lastmod 2026-12-1 for /b/ is not a YYYY-MM-DD date",
    "sitemap lastmod 2026-02-30 for /c/ is not a YYYY-MM-DD date",
  ]);
});

test("a loc without a lastmod is reported", () => {
  assert.deepEqual(sitemapProblems(`<urlset><url><loc>https://op.iexj.com/</loc></url></urlset>`, new Set(["/"]), "2026-12-10"), ["sitemap has no lastmod for /"]);
});

test("a local link to a page kind that has no pages is broken", () => {
  assert.deepEqual(brokenLinks(new Map([["/", `<a href="/transfers/x/">x</a>`], ["/transfers/", ""]]), new Set()), ["/ → /transfers/x/"]);
});

test("entityPath sends a kind without pages to GitHub", () => {
  assert.ok(entityPath("us/transfers/amex/delta").startsWith("https://github.com/"));
});

test("a sitemap loc listed twice or on another host is reported", () => {
  const sitemap = `<urlset><url><loc>https://op.iexj.com/</loc><lastmod>2026-12-01</lastmod></url><url><loc>https://op.iexj.com/</loc><lastmod>2026-12-01</lastmod></url><url><loc>https://evil.example/x/</loc><lastmod>2026-12-01</lastmod></url></urlset>`;
  assert.deepEqual(sitemapProblems(sitemap, new Set(["/"]), "2026-12-10"), ["sitemap lists / twice", "sitemap lists https://evil.example/x/, which is not on https://op.iexj.com"]);
});

const ENTITIES: { id: string; kind: Kind }[] = [
  { id: "us/cards/a/b", kind: "card" },
  { id: "us/cards/a/new", kind: "card" },
  { id: "global/carriers/nh", kind: "carrier" },
  { id: "us/transfers/x/y", kind: "transfer" },
];
const LIVE = new Set<Kind>(["card", "carrier"]);
const viewOf = { card: (id: string) => (id.endsWith("new") ? null : {}), carrier: () => ({}) };

test("the expected pages are every live-kind entity with a view today, independent of the page generator", () => {
  const { paths, problems } = expectedEntityPaths(ENTITIES, LIVE, viewOf, pagePath);
  assert.deepEqual(paths, ["/cards/a/b/", "/airlines/nh/"]);
  assert.deepEqual(problems, []);
});

test("a generator that drops an entity fails the check", () => {
  const { paths } = expectedEntityPaths(ENTITIES, LIVE, viewOf, pagePath);
  assert.deepEqual(missingEntityPages(paths, new Set(["/cards/a/b/"])), ["/airlines/nh/"]);
});

test("a live kind with no view function is reported, not skipped", () => {
  const { paths, problems } = expectedEntityPaths(ENTITIES, LIVE, { card: viewOf.card }, pagePath);
  assert.deepEqual(paths, ["/cards/a/b/"]);
  assert.deepEqual(problems, ["no view function checks carrier pages (global/carriers/nh)"]);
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

const withLd = (...blocks: string[]) => good.replace(/<script[^>]*>[^<]*<\/script>/, blocks.map((b) => `<script data-x="1" type="application/ld+json" id="a">${b}</script>`).join(""));
const webPage = `{"@context":"https://schema.org","@graph":[{"@type":"WebPage"},{"@type":"Airline"}]}`;
const breadcrumb = `{"@type":"BreadcrumbList"}`;

test("JSON-LD is found whatever the attribute order, and bad JSON is still reported", () => {
  assert.deepEqual(pageProblems(withLd(webPage, breadcrumb), "/cards/", { entity: true }), []);
  assert.deepEqual(pageProblems(withLd("{nope"), "/cards/"), ["JSON-LD does not parse"]);
});

test("an entity page needs a WebPage and a BreadcrumbList in its JSON-LD", () => {
  assert.deepEqual(pageProblems(withLd(), "/cards/", { entity: true }), ["no WebPage JSON-LD", "no BreadcrumbList JSON-LD"]);
  assert.deepEqual(pageProblems(withLd(webPage), "/cards/", { entity: true }), ["no BreadcrumbList JSON-LD"]);
  assert.deepEqual(pageProblems(withLd(breadcrumb), "/cards/", { entity: true }), ["no WebPage JSON-LD"]);
  assert.deepEqual(pageProblems(withLd(), "/cards/"), []);
});

test("an empty title is reported, and a page needs exactly one h1", () => {
  assert.deepEqual(pageProblems(good.replace("X · open-points", " "), "/cards/"), ["empty <title>"]);
  assert.deepEqual(pageProblems(good.replace("<h1>X</h1>", ""), "/cards/"), ["missing <h1>"]);
  assert.deepEqual(pageProblems(noindexPage.replace("<h1>Search</h1>", ""), "/search/", { noindex: true }), ["missing <h1>"]);
});

test("only a script of type application/ld+json counts, not a data-type look-alike", () => {
  const fake = good.replace('<script type="application/ld+json">{"a":1}</script>', '<script data-type="application/ld+json">{nope</script>');
  assert.deepEqual(pageProblems(fake, "/cards/"), []);
});

test("an array @type is read", () => {
  const html = withLd(`{"@type":["Thing","WebPage"]}`, breadcrumb);
  assert.deepEqual(pageProblems(html, "/cards/", { entity: true }), []);
});

test("every indexable page but the home page needs a BreadcrumbList", () => {
  assert.deepEqual(pageProblems(withLd(webPage), "/cards/", { breadcrumb: true }), ["no BreadcrumbList JSON-LD"]);
  assert.deepEqual(pageProblems(withLd(breadcrumb), "/cards/", { breadcrumb: true }), []);
  assert.deepEqual(pageProblems(withLd(webPage), "/cards/"), []);
});

test("the 404 page must link every index page", () => {
  const html = `<html><body><a href="/cards/">Cards</a><a href="/about/">About</a></body></html>`;
  assert.deepEqual(notFoundProblems(html, ["/cards/", "/programs/", "/about/"]), ["the 404 page doesn't link /programs/"]);
  assert.deepEqual(notFoundProblems(html, ["/cards/", "/about/"]), []);
  assert.deepEqual(notFoundProblems(null, ["/cards/"]), ["the 404 page is missing"]);
});

function distWith(files: Record<string, string>): string {
  const dist = mkdtempSync(join(tmpdir(), "op-dist-"));
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(dist, path, ".."), { recursive: true });
    writeFileSync(join(dist, path), body);
  }
  return dist;
}

const noise = (n: number) => Array.from({ length: n }, (_, i) => `v${i}=${(i * 2654435761) % 1000003};`).join("");
const gz = (text: string) => gzipSync(text).length;
const page = (...tags: string[]) => `<html><head>${tags.join("")}</head><body></body></html>`;

test("a page under the JS budget has no problems", () => {
  const dist = distWith({ "_astro/a.js": "console.log(1)", "index.html": page('<script type="module" src="/_astro/a.js"></script>') });
  assert.deepEqual(jsBudgetProblems(dist, 1024), []);
});

test("a page over the budget is reported with its path and gzipped bytes", () => {
  const big = noise(4000);
  const dist = distWith({ "_astro/big.js": big, "tools/x/index.html": page('<script type="module" src="/_astro/big.js"></script>') });
  assert.deepEqual(jsBudgetProblems(dist, 1024), [`/tools/x/ uses ${gz(big)} gzipped bytes of JavaScript, over the limit of 1024`]);
});

test("a chunk shared by a script and a modulepreload counts once per page", () => {
  const chunk = noise(600);
  const dist = distWith({
    "_astro/c.js": chunk,
    "index.html": page('<link rel="modulepreload" href="/_astro/c.js">', '<script type="module" src="/_astro/c.js"></script>'),
  });
  assert.deepEqual(jsBudgetProblems(dist, gz(chunk)), []);
  assert.equal(jsBudgetProblems(dist, gz(chunk) - 1).length, 1);
});

test("chunks a counted script imports count too, each file once per page", () => {
  const [entry, shared, deep] = [`import{a}from"./shared.js";import"./deep.js";${noise(300)}`, `import"/_astro/deep.js";export const a=1;${noise(300)}`, noise(300)];
  const lazy = noise(3000);
  const dist = distWith({
    "_astro/entry.js": `${entry}const later=()=>import("./lazy.js");`,
    "_astro/shared.js": shared,
    "_astro/deep.js": deep,
    "_astro/lazy.js": lazy,
    "index.html": page('<script type="module" src="/_astro/entry.js"></script>', '<script type="module">import "/_astro/shared.js";</script>'),
  });
  const inline = gz('import "/_astro/shared.js";');
  const total = gz(`${entry}const later=()=>import("./lazy.js");`) + gz(shared) + gz(deep) + inline;
  assert.deepEqual(jsBudgetProblems(dist, total), []);
  assert.equal(jsBudgetProblems(dist, total - 1).length, 1);
});

test("an imported chunk that is not in dist is reported", () => {
  const dist = distWith({ "_astro/a.js": 'import"./gone.js";', "index.html": page('<script type="module" src="/_astro/a.js"></script>') });
  assert.match(jsBudgetProblems(dist, 1024)[0]!, /gone\.js/);
});

test("inline scripts count, and JSON-LD does not", () => {
  const inline = noise(600);
  const jsonLd = `{"data":"${noise(600)}"}`;
  const dist = distWith({ "index.html": page(`<script>${inline}</script>`, `<script type="application/ld+json">${jsonLd}</script>`) });
  assert.deepEqual(jsBudgetProblems(dist, gz(inline)), []);
  assert.equal(jsBudgetProblems(dist, gz(inline) - 1).length, 1);
});

test("a referenced script that is not in dist is reported", () => {
  const dist = distWith({ "index.html": page('<script src="/_astro/missing.js"></script>') });
  assert.match(jsBudgetProblems(dist, 1024)[0]!, /missing\.js/);
});

test("every live tool needs its built page", () => {
  assert.deepEqual(liveToolProblems(["/tools/points/", "/tools/compare/"], new Set(["/tools/points/"])), ["the live tool /tools/compare/ has no built page"]);
  assert.deepEqual(liveToolProblems([], new Set()), []);
});

const asOfPage = (text: string) => `<p class="as-of">As of <span id="tool-as-of">${text}</span></p>`;

test("tool pages and tool data agree on the build date", () => {
  const pages = new Map([["/tools/points/", asOfPage("Jan 5, 2027")], ["/tools/", "<p>no tool date here</p>"]]);
  const data = { "/tools/data/points.json": `{"today":"2027-01-05"}` };
  assert.deepEqual(toolDateProblems(pages, data, "2027-01-05"), []);
});

test("a tool page or data file that shows another date is reported", () => {
  const pages = new Map([["/tools/points/", asOfPage("Dec 10, 2026")]]);
  const data = { "/tools/data/cards.json": `{"today":"2026-12-10"}`, "/tools/data/reach.json": `{"dataDate":"2026-12-10"}` };
  assert.deepEqual(toolDateProblems(pages, data, "2027-01-05"), [
    "/tools/points/ shows As of Dec 10, 2026, not the build date Jan 5, 2027",
    "/tools/data/cards.json is as of 2026-12-10, not the build date 2027-01-05",
    "/tools/data/reach.json is as of nothing, not the build date 2027-01-05",
  ]);
});

test("the build date is read from the built tool data when the check has no OP_TODAY", () => {
  const data = { "/tools/data/cards.json": `{"today":"2027-01-05"}`, "/tools/data/points.json": `{"today":"2027-01-05"}` };
  const pages = new Map([["/tools/points/", asOfPage("Jan 5, 2027")]]);
  const clockAfterMidnight = "2027-01-06";
  assert.notEqual(builtToolDate(data, clockAfterMidnight), clockAfterMidnight);
  assert.deepEqual(toolDateProblems(pages, data, builtToolDate(data, clockAfterMidnight)), []);
});

test("a data file that disagrees with the first one by name is still reported", () => {
  const data = { "/tools/data/cards.json": `{"today":"2027-01-05"}`, "/tools/data/points.json": `{"today":"2027-01-06"}` };
  assert.deepEqual(toolDateProblems(new Map(), data, builtToolDate(data, "2027-01-06")), ["/tools/data/points.json is as of 2027-01-06, not the build date 2027-01-05"]);
});

test("the check's own date stands in when no tool data can say", () => {
  assert.equal(builtToolDate({}, "2027-01-06"), "2027-01-06");
  assert.equal(builtToolDate({ "/tools/data/cards.json": "{}" }, "2027-01-06"), "2027-01-06");
});

const VERSIONS: Record<string, string> = { "/og/site.png": "11111111", "/og/cards/a/b.png": "22222222", "/og/programs/x.png": "33333333", "/og/gone.png": "44444444", "/og/small.png": "55555555" };
const ogPage = (image: string, version = VERSIONS[image]) => {
  const url = `https://op.iexj.com${image}${version ? `?v=${version}` : ""}`;
  return `<meta property="og:image" content="${url}"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${url}">`;
};
const okSize = { width: 1200, height: 630 };

test("pages whose images exist at 1200x630 have no image problems", () => {
  const pages = new Map([["/", ogPage("/og/site.png")], ["/cards/a/b/", ogPage("/og/cards/a/b.png")]]);
  const sizes = new Map([["/og/site.png", okSize], ["/og/cards/a/b.png", okSize]]);
  assert.deepEqual(ogImageProblems(pages, sizes, new Set(["/cards/a/b/"]), VERSIONS), []);
});

test("a missing og:image, a missing file and a wrong size are reported", () => {
  const pages = new Map([["/a/", "<head></head>"], ["/b/", ogPage("/og/gone.png")], ["/c/", ogPage("/og/small.png")]]);
  const sizes = new Map([["/og/gone.png", null], ["/og/small.png", { width: 600, height: 315 }]]);
  const problems = ogImageProblems(pages, sizes, new Set(), VERSIONS);
  assert.equal(problems.length, 3);
  assert.match(problems[0]!, /^\/a\/: og:image is missing/);
  assert.match(problems[1]!, /not in the build/);
  assert.match(problems[2]!, /600x315, not 1200x630/);
});

test("a card page on the site image, or two entity pages sharing one image, is reported", () => {
  const sizes = new Map([["/og/site.png", okSize], ["/og/programs/x.png", okSize]]);
  const onSite = ogImageProblems(new Map([["/programs/x/", ogPage("/og/site.png")]]), sizes, new Set(["/programs/x/"]), VERSIONS);
  assert.match(onSite[0]!, /should use its own image \/og\/programs\/x\.png/);
  const shared = ogImageProblems(new Map([["/programs/x/", ogPage("/og/programs/x.png")], ["/programs/y/", ogPage("/og/programs/x.png")]]), sizes, new Set(["/programs/x/", "/programs/y/"]), VERSIONS);
  assert.ok(shared.some((p) => /share the image/.test(p)));
});

test("a page that still says twitter:card summary is reported", () => {
  const html = ogPage("/og/site.png").replace("summary_large_image", "summary");
  assert.match(ogImageProblems(new Map([["/", html]]), new Map([["/og/site.png", okSize]]), new Set(), VERSIONS)[0]!, /summary_large_image/);
});

test("an image URL without a version, or with a stale one, is reported", () => {
  const sizes = new Map([["/og/site.png", okSize]]);
  const unversioned = ogImageProblems(new Map([["/", ogPage("/og/site.png", "")]]), sizes, new Set(), VERSIONS);
  assert.deepEqual(unversioned, ["/: og:image /og/site.png has version none, not the image's current 11111111"]);
  const stale = ogImageProblems(new Map([["/", ogPage("/og/site.png", "99999999")]]), sizes, new Set(), VERSIONS);
  assert.deepEqual(stale, ["/: og:image /og/site.png has version 99999999, not the image's current 11111111"]);
  const twitterStale = ogPage("/og/site.png").replace(/(twitter:image" content="[^"]*v=)11111111/, "$199999999");
  assert.match(ogImageProblems(new Map([["/", twitterStale]]), sizes, new Set(), VERSIONS)[0]!, /same image/);
});

const llmsIndex = "# open-points\n\n> A summary.\n\n## Sections\n- [Cards](https://op.iexj.com/cards/): x\n\n## Optional\n- [llms-full.txt](https://op.iexj.com/llms-full.txt): y\n";
const llmsFull = "# open-points: full text\n\n> s\n\n## A\nhttps://op.iexj.com/cards/a/b/\nSummary.\n\n## B\nhttps://op.iexj.com/airlines/nh/\nSummary.\n";

test("llms files that list every entity page once and stay small have no problems", () => {
  assert.deepEqual(llmsProblems(llmsIndex, llmsFull, ["/cards/a/b/", "/airlines/nh/"], 2 * 1024 * 1024), []);
});

test("a missing llms file, a missing or doubled entity, a placeholder and a big file are reported", () => {
  assert.equal(llmsProblems(null, llmsFull, [], 1000).length, 1);
  assert.equal(llmsProblems(llmsIndex, null, [], 1000).length, 1);
  assert.deepEqual(llmsProblems(llmsIndex, llmsFull, ["/cards/a/b/", "/charts/x/"], 100).map((p) => p.replace(/\d+ bytes.*/, "N")), ["llms-full.txt has no block for /charts/x/", "llms-full.txt is N"]);
  assert.match(llmsProblems(llmsIndex, `${llmsFull}${llmsFull}`, ["/cards/a/b/"], 1e6)[0], /\/cards\/a\/b\/ 2 times/);
  assert.match(llmsProblems(llmsIndex, `${llmsFull}\nWelcome offer: undefined\n`, ["/cards/a/b/"], 1e6)[0], /undefined/);
  assert.match(llmsProblems("# nope\n", llmsFull, [], 1e6)[0], /llms\.txt/);
});

const faqPage = (faq: object | null, body: string) => `<html><head><script type="application/ld+json">{"@context":"https://schema.org","@type":"WebPage"}</script>${faq ? `<script type="application/ld+json">${JSON.stringify(faq)}</script>` : ""}</head><body><h1>X</h1>${body}</body></html>`;
const faqOf = (...pairs: [string, string][]) => ({ "@context": "https://schema.org", "@type": "FAQPage", mainEntity: pairs.map(([name, text]) => ({ "@type": "Question", name, acceptedAnswer: { "@type": "Answer", text } })) });

test("a page whose FAQ answers and questions are on the page has no FAQ problems", () => {
  const page = faqPage(faqOf(["What's it?", "It's a card, and it's \"good\" & cheap."]), `<h2 id="a">What&#39;s it?</h2><p>It&#39;s a card,\n  and <a href="/x/">it&#39;s</a> &quot;good&quot; &amp; cheap.</p>`);
  assert.deepEqual(faqProblems(page), []);
});

test("a FAQ answer that the page doesn't show word for word is reported", () => {
  const page = faqPage(faqOf(["What's it?", "It's a card."]), `<h2>What's it?</h2><p>It's a different card.</p>`);
  assert.deepEqual(faqProblems(page), [`FAQ answer isn't in the page's visible text under its question: "It's a card."`]);
});

test("a FAQ answer found only in JSON-LD, a script or a style isn't visible", () => {
  const page = faqPage(faqOf(["Q?", "Hidden answer."]), `<h2>Q?</h2><script>var a = "Hidden answer.";</script><style>.x::after{content:"Hidden answer."}</style>`);
  assert.equal(faqProblems(page).length, 1);
});

test("a FAQ question that isn't an h2 is reported", () => {
  const page = faqPage(faqOf(["Q?", "An answer."]), `<h3>Q?</h3><p>An answer.</p>`);
  assert.deepEqual(faqProblems(page), [`FAQ question isn't an h2: "Q?"`]);
});

test("a page with no FAQ has no FAQ problems, and an empty FAQPage is reported", () => {
  assert.deepEqual(faqProblems(faqPage(null, "<h2>Q?</h2>")), []);
  assert.deepEqual(faqProblems(faqPage(faqOf(), "")), ["FAQPage has no questions"]);
});

test("a FAQ answer shown under a different question's heading doesn't count", () => {
  const page = faqPage(faqOf(["One?", "First answer."], ["Two?", "Second answer."]), `<h2>One?</h2><p>Second answer.</p><h2>Two?</h2><p>First answer.</p>`);
  assert.equal(faqProblems(page).length, 2);
});

test("visible text with undefined, NaN or [object Object] is reported, scripts and attributes are not", () => {
  const pages = new Map([
    ["/cards/a/", `<body><h1>A</h1><p>Fee: <b>undefined</b> and NaN points</p></body>`],
    ["/cards/b/", `<body><p>Offer [object Object]</p></body>`],
    ["/cards/c/", `<body><p>Fine, or null in the schema.</p><a title="undefined" href="/x/">x</a><script>var a = undefined; NaN</script><style>.NaN{}</style></body>`],
    ["/cards/d/", `<body><p>Nothing undefinedly odd, and Nan is a name; banana.</p></body>`],
  ]);
  assert.deepEqual(leakedTextProblems(pages), [
    `/cards/a/: the page text shows "undefined"`,
    `/cards/a/: the page text shows "NaN"`,
    `/cards/b/: the page text shows "[object Object]"`,
  ]);
});

test("a tool data file with a string value that leaked is reported with its path inside the file", () => {
  const data = {
    "/tools/data/cards.json": JSON.stringify({ today: "2026-12-10", cards: [{ name: "A", fee: "undefined" }, { name: "B", note: "NaN%" }], count: null }),
    "/tools/data/ok.json": JSON.stringify({ a: ["null is a word here", "Fine"], undefined: 1 }),
  };
  assert.deepEqual(toolDataTextProblems(data), [
    `/tools/data/cards.json: cards[0].fee shows "undefined"`,
    `/tools/data/cards.json: cards[1].note shows "NaN"`,
  ]);
});

test("a tool data file that is not JSON is reported by name", () => {
  assert.deepEqual(toolDataTextProblems({ "/tools/data/bad.json": "{nope" }), ["/tools/data/bad.json: is not valid JSON"]);
});

const withDescription = (content: string) => `<head><meta name="description" content="${content}"></head>`;

test("a complete sentence may end on a word that would dangle in a cut one", () => {
  const pages = new Map([
    ["/airlines/tg/", withDescription("Thai Airways International (TG) is in Star Alliance. Its own program is Royal Orchid Plus.")],
    ["/cards/cut/", withDescription("Its points transfer to Royal Orchid plus…")],
  ]);
  assert.deepEqual(descriptionProblems(pages), [`/cards/cut/: the description ends on "plus"`]);
});

test("a built description that is cut mid-clause is reported, a clean one is not", () => {
  const pages = new Map([
    ["/cards/open/", withDescription("Earn 60,000 points (after $4,000 in spend…")],
    ["/cards/number/", withDescription("Earn points after spending $4,000…")],
    ["/cards/dangling/", withDescription("A card with a fee of $95 and…")],
    ["/cards/clause/", withDescription("Offer of 60,000 points, below the usual range…")],
    ["/cards/ok/", withDescription("Earn 60,000 points (after $4,000 in spend). No annual fee.")],
    ["/cards/plain/", withDescription("Earn 80,000 points after spending $4,000 &amp; more…")],
    ["/cards/whole/", withDescription("A 90,000-point offer, above the usual 75K.")],
    ["/cards/none/", "<head></head>"],
  ]);
  assert.deepEqual(descriptionProblems(pages), [
    `/cards/open/: the description has an unclosed "("`,
    `/cards/number/: the description is cut off after a number`,
    `/cards/dangling/: the description ends on "and"`,
    `/cards/clause/: the description ends inside a comparison clause`,
  ]);
});
