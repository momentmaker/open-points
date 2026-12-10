import type { APIRoute } from "astro";
import { siteData } from "../../../lib/data";
import { reachIndex } from "../../../model/points-index";

export const GET: APIRoute = () => {
  const { dataset, dataDate } = siteData();
  return new Response(JSON.stringify({ dataDate, reach: reachIndex(dataset, dataDate) }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
};
