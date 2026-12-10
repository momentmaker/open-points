import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { siteData } from "../src/lib/data.js";
import { allianceView } from "../src/model/alliance.js";
import { cardView } from "../src/model/card.js";
import { carrierView } from "../src/model/carrier.js";
import { awardChartView, hotelChartView } from "../src/model/chart.js";
import { issuerView } from "../src/model/issuer.js";
import { OG_MANIFEST, ogPath, readOgManifest } from "../src/lib/og-card.js";
import { INDEX_PAGES, PAGES_LIVE, pagePath } from "../src/model/paths.js";
import { programView } from "../src/model/program.js";
import { cardFaq, faqJsonLd, programFaq } from "../src/model/faq.js";
import { categoryNames } from "../src/model/names.js";
import { liveTools } from "../src/lib/tools.js";
import { readVerified } from "../src/lib/status.js";
import sharp from "sharp";
import { descriptionProblems, leakedTextProblems, toolDataTextProblems, faqProblems, jsBudgetProblems, ogImagePath, ogImageProblems, liveToolProblems, builtToolDate, toolDateProblems, brokenLinks, feedProblems, notFoundProblems, isNoindex, pagefindMetaProblems, expectedEntityPaths, llmsProblems, missingEntityPages, pageProblems, searchProblems, sitemapProblems, strayFeeds } from "./check-lib.js";

const DIST = fileURLToPath(new URL("../dist/", import.meta.url));
const JS_BUDGET_BYTES = 40 * 1024;
const LLMS_FULL_MAX_BYTES = 2 * 1024 * 1024;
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
const verified = readVerified(process.env.OP_STATUS_DIR);
const expected = expectedEntityPaths(
  [...dataset.entities.values()],
  PAGES_LIVE,
  {
    card: (id) => cardView(dataset, id, today, verified),
    program: (id) => programView(dataset, id, today),
    carrier: (id) => carrierView(dataset, id, today),
    alliance: (id) => allianceView(dataset, id, today),
    issuer: (id) => issuerView(dataset, id, today),
    "award-chart": (id) => awardChartView(dataset, id, today),
    "hotel-chart": (id) => hotelChartView(dataset, id, today),
  },
  pagePath,
);
const entityPaths = expected.paths;
const entityPathSet = new Set(entityPaths);
problems.push(...expected.problems);
if (entityPaths.length === 0) problems.push("no entity pages are expected; the check would pass on nothing");

for (const [path, html] of pages) {
  for (const p of [...pageProblems(html, path, { noindex: !indexable.has(path), entity: entityPathSet.has(path), breadcrumb: indexable.has(path) && path !== "/" }), ...pagefindMetaProblems(html), ...faqProblems(html)]) problems.push(`${path}: ${p}`);
}
const categories = categoryNames(dataset);
for (const entity of dataset.entities.values()) {
  if (entity.kind !== "card" && entity.kind !== "program") continue;
  const view = entity.kind === "card" ? cardView(dataset, entity.id, today, verified) : programView(dataset, entity.id, today);
  if (!view) continue;
  const faqs = "issuerId" in view ? cardFaq(view, categories) : programFaq(view);
  const path = pagePath(entity.id);
  if (path !== null && faqJsonLd(faqs) !== null && !pages.get(path)?.includes('"@type":"FAQPage"')) problems.push(`${path}: has FAQ answers in the model but no FAQPage JSON-LD`);
}
problems.push(...brokenLinks(pages, files).map((p) => `broken link ${p}`));
problems.push(...notFoundProblems(pages.get(NOT_FOUND) ?? null, INDEX_PAGES.map((p) => p.href)));

const sitemap = files.has("/sitemap.xml") ? readFileSync(join(DIST, "sitemap.xml"), "utf8") : "";
if (!sitemap) problems.push("sitemap.xml is missing");
if (!files.has("/robots.txt")) problems.push("robots.txt is missing");
problems.push(...sitemapProblems(sitemap, indexable, today));
problems.push(...missingEntityPages(entityPaths, indexable).map((path) => `no page for entity ${path}`));
const feeds = [...files].filter((path) => /\/feed\.(xml|json)$/.test(path));
for (const path of feeds) for (const p of feedProblems(path, readFileSync(join(DIST, path), "utf8"))) problems.push(`${path}: ${p}`);
if (!files.has("/feed.xml") || !files.has("/feed.json")) problems.push("the site-wide feeds are missing");
problems.push(...strayFeeds(files, indexable));
problems.push(...liveToolProblems(liveTools().map((t) => t.path), indexable));
problems.push(...jsBudgetProblems(DIST, JS_BUDGET_BYTES));
const toolData = Object.fromEntries([...files].filter((path) => path.startsWith("/tools/data/") && path.endsWith(".json")).map((path) => [path, readFileSync(join(DIST, path), "utf8")]));
if (Object.keys(toolData).length === 0) problems.push("no tool data files were built");
problems.push(...toolDateProblems(pages, toolData, process.env.OP_TODAY ?? builtToolDate(toolData, today)));
problems.push(...descriptionProblems(pages), ...leakedTextProblems(pages), ...toolDataTextProblems(toolData));
const ogSizes = new Map<string, { width: number; height: number } | null>();
for (const html of pages.values()) {
  const image = ogImagePath(html);
  if (image === null || ogSizes.has(image)) continue;
  const meta = files.has(image) ? await sharp(join(DIST, image)).metadata().catch(() => null) : null;
  ogSizes.set(image, meta?.format === "png" && meta.width && meta.height ? { width: meta.width, height: meta.height } : null);
}
const ownImagePaths = new Set(entityPaths.filter((path) => ogPath(path) !== "/og/site.png"));
problems.push(...ogImageProblems(pages, ogSizes, ownImagePaths, readOgManifest(join(DIST, "og", OG_MANIFEST))));
const builtText = (path: string) => (files.has(path) ? readFileSync(join(DIST, path), "utf8") : null);
problems.push(...llmsProblems(builtText("/llms.txt"), builtText("/llms-full.txt"), entityPaths, LLMS_FULL_MAX_BYTES));
problems.push(...searchProblems(files.has(ALIASES) ? readFileSync(join(DIST, ALIASES), "utf8") : null, files, indexable));

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`Site checks passed: ${indexable.size} pages, ${feeds.length} feeds`);
