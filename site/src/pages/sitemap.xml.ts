import type { APIRoute } from "astro";
import { siteData } from "../lib/data";
import { sitemapXml } from "../lib/sitemap";
import { readVerified } from "../lib/status";
import { cardView } from "../model/card";
import { entityPath } from "../model/paths";
import { programBasics } from "../model/program";

const SITE = "https://op.iexj.com";

export const GET: APIRoute = () => {
  const { dataset, today, dataDate } = siteData();
  const verified = readVerified(process.env.OP_STATUS_DIR);
  const entries = ["/", "/about/", "/cards/", "/programs/"].map((path) => ({ url: `${SITE}${path}`, lastmod: dataDate }));
  for (const entity of dataset.entities.values()) {
    if (entity.kind === "card") {
      const view = cardView(dataset, entity.id, today, verified);
      if (view) entries.push({ url: `${SITE}${entityPath(entity.id)}`, lastmod: view.lastChanged });
    } else if (entity.kind === "program") {
      const basics = programBasics(dataset, entity.id, today);
      if (basics) entries.push({ url: `${SITE}${basics.path}`, lastmod: basics.lastChanged });
    }
  }
  return new Response(sitemapXml(entries), { headers: { "Content-Type": "application/xml; charset=utf-8" } });
};
