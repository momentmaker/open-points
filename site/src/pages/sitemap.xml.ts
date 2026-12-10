import type { APIRoute } from "astro";
import type { Dataset } from "../../../src/dataset.js";
import type { Kind } from "../../../src/kinds.js";
import { siteData } from "../lib/data";
import { sitemapXml } from "../lib/sitemap";
import { readVerified } from "../lib/status";
import { cardView } from "../model/card";
import { changeMonths, changesIndex } from "../model/changes";
import { entityPath } from "../model/paths";
import { allianceBasics } from "../model/alliance";
import { carrierBasics } from "../model/carrier";
import { chartBasics } from "../model/chart";
import { entityBasics, type EntityBasics } from "../model/entity";
import { transferMatrix } from "../model/matrix";
import { programBasics } from "../model/program";

const SITE = "https://op.iexj.com";

const BASICS: Partial<Record<Kind, (dataset: Dataset, id: string, today: string) => EntityBasics | null>> = {
  program: programBasics,
  carrier: carrierBasics,
  alliance: allianceBasics,
  issuer: (dataset, id, today) => entityBasics(dataset, id, today),
  "award-chart": chartBasics,
  "hotel-chart": chartBasics,
};

export const GET: APIRoute = () => {
  const { dataset, today, dataDate } = siteData();
  const verified = readVerified(process.env.OP_STATUS_DIR);
  const entries = ["/", "/about/", "/cards/", "/programs/", "/airlines/", "/alliances/", "/issuers/", "/charts/"].map((path) => ({ url: `${SITE}${path}`, lastmod: dataDate }));
  entries.push({ url: `${SITE}/transfers/`, lastmod: transferMatrix(dataset, today).lastChanged ?? dataDate });
  entries.push({ url: `${SITE}/changes/`, lastmod: changesIndex(dataset, today).latest?.date ?? dataDate });
  entries.push(...changeMonths(dataset, today).map((m) => ({ url: `${SITE}/changes/${m.month}/`, lastmod: m.lastChanged ?? dataDate })));
  entries.push({ url: `${SITE}/coming-up/`, lastmod: dataDate });
  for (const entity of dataset.entities.values()) {
    if (entity.kind === "card") {
      const view = cardView(dataset, entity.id, today, verified);
      if (view) entries.push({ url: `${SITE}${entityPath(entity.id)}`, lastmod: view.lastChanged });
    } else {
      const basics = BASICS[entity.kind]?.(dataset, entity.id, today);
      if (basics) entries.push({ url: `${SITE}${basics.path}`, lastmod: basics.lastChanged });
    }
  }
  return new Response(sitemapXml(entries), { headers: { "Content-Type": "application/xml; charset=utf-8" } });
};
