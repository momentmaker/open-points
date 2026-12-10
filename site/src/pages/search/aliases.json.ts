import type { APIRoute } from "astro";
import { siteData } from "../../lib/data";
import { aliasIndex } from "../../lib/palette";
import { entityPages } from "../../model/pages";
import { searchEntries } from "../../model/search";

export const GET: APIRoute = () => {
  const { dataset, today } = siteData();
  const index = aliasIndex(searchEntries(dataset, today, entityPages(dataset, today)));
  return new Response(JSON.stringify(index), { headers: { "Content-Type": "application/json; charset=utf-8" } });
};
