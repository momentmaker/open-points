import type { Kind } from "../../../src/kinds.js";
import { atomXml, entityFeed, jsonFeed, type Feed } from "../model/feed";
import { siteData } from "./data";

export const atomResponse = (feed: Feed) => new Response(atomXml(feed), { headers: { "Content-Type": "application/atom+xml; charset=utf-8" } });

export const jsonFeedResponse = (feed: Feed) => new Response(jsonFeed(feed), { headers: { "Content-Type": "application/feed+json; charset=utf-8" } });

export function entityFeedPaths<P extends Record<string, string>>(kind: Kind, params: (segments: string[]) => P) {
  const { dataset, today, dataDate } = siteData();
  return [...dataset.entities.values()]
    .filter((entity) => entity.kind === kind)
    .flatMap((entity) => {
      const feed = entityFeed(dataset, entity.id, today, dataDate);
      return feed ? [{ params: params(entity.id.split("/").slice(2)), props: { feed } }] : [];
    });
}
