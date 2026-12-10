import { test } from "node:test";
import assert from "node:assert/strict";
import { robotsTxt, sitemapXml } from "./sitemap.js";

test("the sitemap lists each URL with its lastmod, escaped", () => {
  const xml = sitemapXml([{ url: "https://op.iexj.com/cards/a&b/", lastmod: "2026-12-09" }]);
  assert.match(xml, /<loc>https:\/\/op\.iexj\.com\/cards\/a&amp;b\/<\/loc><lastmod>2026-12-09<\/lastmod>/);
});

test("robots.txt allows search and AI crawlers and names the sitemap", () => {
  const txt = robotsTxt("https://op.iexj.com");
  for (const bot of ["GPTBot", "ClaudeBot", "PerplexityBot", "Google-Extended"]) assert.match(txt, new RegExp(`User-agent: ${bot}\\nAllow: /`));
  assert.match(txt, /User-agent: \*\nAllow: \//);
  assert.match(txt, /^# For language models: https:\/\/op\.iexj\.com\/llms\.txt\n/);
  assert.match(txt, /Sitemap: https:\/\/op\.iexj\.com\/sitemap\.xml/);
});
