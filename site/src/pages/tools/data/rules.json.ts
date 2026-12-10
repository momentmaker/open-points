import type { APIRoute } from "astro";
import { siteData } from "../../../lib/data";
import { toRaw } from "../../../lib/tool-data";

const KINDS = new Set(["rule", "card", "issuer"]);

export const GET: APIRoute = () => {
  const { dataset, today, dataDate } = siteData();
  const entities = toRaw(dataset, (e) => KINDS.has(e.kind));
  return new Response(JSON.stringify({ today, dataDate, entities }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
};
