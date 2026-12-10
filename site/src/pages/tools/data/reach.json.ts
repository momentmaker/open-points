import type { APIRoute } from "astro";
import { siteData } from "../../../lib/data";
import { reachIndex } from "../../../model/points-index";

export const GET: APIRoute = () => {
  const { dataset, today } = siteData();
  return new Response(JSON.stringify({ today, reach: reachIndex(dataset, today) }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
};
