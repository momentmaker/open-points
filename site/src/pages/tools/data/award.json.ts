import type { APIRoute } from "astro";
import { AIRPORTS_ID } from "../../../../../src/kinds.js";
import { siteData } from "../../../lib/data";
import { toRaw } from "../../../lib/tool-data";

const KINDS = new Set(["award-chart", "program", "carrier", "alliance"]);

export const GET: APIRoute = () => {
  const { dataset, today, dataDate } = siteData();
  const entities = toRaw(dataset, (e) => KINDS.has(e.kind) || e.id === AIRPORTS_ID);
  return new Response(JSON.stringify({ today, dataDate, entities }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
};
