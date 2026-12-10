import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { siteData } from "../src/lib/data.js";
import { entityPages } from "../src/model/pages.js";
import { brokenLinks, feedProblems, isNoindex, pagefindMetaProblems, missingEntityPages, pageProblems, searchProblems, sitemapProblems, strayFeeds } from "./check-lib.js";

const DIST = fileURLToPath(new URL("../dist/", import.meta.url));
const NOT_FOUND = "/404.html";
const ALIASES = "/search/aliases.json";

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

const pages = new Map<string, string>();
const files = new Set<string>();
for (const file of walk(DIST)) {
  const path = `/${relative(DIST, file).split("\\").join("/")}`;
  if (path.endsWith("/index.html")) pages.set(path.slice(0, -"index.html".length), readFileSync(file, "utf8"));
  else if (path === NOT_FOUND) pages.set(path, readFileSync(file, "utf8"));
  else files.add(path);
}

const indexable = new Set([...pages.keys()].filter((path) => path !== NOT_FOUND && !isNoindex(pages.get(path)!)));
const problems: string[] = [];

const { dataset, today } = siteData();
const entityPaths = entityPages(dataset, today).map((page) => page.path);
const entityPathSet = new Set(entityPaths);

for (const [path, html] of pages) {
  for (const p of [...pageProblems(html, path, { noindex: !indexable.has(path), entity: entityPathSet.has(path) }), ...pagefindMetaProblems(html)]) problems.push(`${path}: ${p}`);
}
problems.push(...brokenLinks(pages, files).map((p) => `broken link ${p}`));

const sitemap = files.has("/sitemap.xml") ? readFileSync(join(DIST, "sitemap.xml"), "utf8") : "";
if (!sitemap) problems.push("sitemap.xml is missing");
if (!files.has("/robots.txt")) problems.push("robots.txt is missing");
problems.push(...sitemapProblems(sitemap, indexable, today));
problems.push(...missingEntityPages(entityPaths, indexable).map((path) => `no page for entity ${path}`));
const feeds = [...files].filter((path) => /\/feed\.(xml|json)$/.test(path));
for (const path of feeds) for (const p of feedProblems(path, readFileSync(join(DIST, path), "utf8"))) problems.push(`${path}: ${p}`);
if (!files.has("/feed.xml") || !files.has("/feed.json")) problems.push("the site-wide feeds are missing");
problems.push(...strayFeeds(files, indexable));
problems.push(...searchProblems(files.has(ALIASES) ? readFileSync(join(DIST, ALIASES), "utf8") : null, files, indexable));

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`Site checks passed: ${indexable.size} pages, ${feeds.length} feeds`);
