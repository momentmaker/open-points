import type { APIRoute } from "astro";
import { REPO_ROOT, siteData } from "../lib/data";
import { sitemapXml } from "../lib/sitemap";
import { changeMonths, changesIndex } from "../model/changes";
import { transferMatrix } from "../model/matrix";
import { entityPages } from "../model/pages";
import { liveTools, TOOLS_PATH } from "../lib/tools";
import { SITE_URL } from "../model/paths";
import { schemaDocs, schemaPath } from "../model/schema-ref";
import { join } from "node:path";

export const GET: APIRoute = () => {
  const { dataset, today, dataDate } = siteData();
  const entries = ["/", "/about/", "/cards/", "/programs/", "/airlines/", "/alliances/", "/issuers/", "/charts/"].map((path) => ({ url: `${SITE_URL}${path}`, lastmod: dataDate }));
  entries.push({ url: `${SITE_URL}/transfers/`, lastmod: transferMatrix(dataset, today).lastChanged ?? dataDate });
  entries.push({ url: `${SITE_URL}/changes/`, lastmod: changesIndex(dataset, today).latest?.date ?? dataDate });
  entries.push(...changeMonths(dataset, today).map((m) => ({ url: `${SITE_URL}/changes/${m.month}/`, lastmod: m.lastChanged ?? dataDate })));
  entries.push(...[TOOLS_PATH, ...liveTools().map((t) => t.path)].map((path) => ({ url: `${SITE_URL}${path}`, lastmod: dataDate })));
  entries.push(...["/data/", ...schemaDocs(join(REPO_ROOT, "schema", "v0")).map((d) => schemaPath(d.kind))].map((path) => ({ url: `${SITE_URL}${path}`, lastmod: dataDate })));
  entries.push({ url: `${SITE_URL}/coming-up/`, lastmod: dataDate });
  entries.push(...entityPages(dataset, today).map((page) => ({ url: `${SITE_URL}${page.path}`, lastmod: page.lastChanged })));
  return new Response(sitemapXml(entries), { headers: { "Content-Type": "application/xml; charset=utf-8" } });
};
