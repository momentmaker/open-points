import type { APIRoute } from "astro";
import { siteData } from "../../lib/data";
import { siteAliasIndex } from "../../model/search";

export const GET: APIRoute = () => {
  const { dataset, today } = siteData();
  return new Response(JSON.stringify(siteAliasIndex(dataset, today)), { headers: { "Content-Type": "application/json; charset=utf-8" } });
};
