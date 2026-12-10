import type { APIRoute } from "astro";
import { airportIndex } from "../../../../src/geo.js";
import { siteData } from "../../lib/data";
import { aliasIndex, type AliasEntry } from "../../lib/palette";
import { liveTools } from "../../lib/tools";
import { entityPages } from "../../model/pages";
import { searchEntries } from "../../model/search";

export const GET: APIRoute = () => {
  const { dataset, today } = siteData();
  const tools: AliasEntry[] = liveTools().map((tool) => ({ target: { name: tool.name, path: tool.path, kind: "Tool" }, names: [tool.name, ...tool.shortForms], ids: [] }));
  const index = aliasIndex([...tools, ...searchEntries(dataset, today, entityPages(dataset, today))]);
  const airports = [...airportIndex(dataset).keys()].sort().join(" ");
  return new Response(JSON.stringify({ ...index, airports }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
};
