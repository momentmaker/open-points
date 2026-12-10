import type { APIRoute } from "astro";
import { siteData } from "../../../lib/data";
import { readVerified } from "../../../lib/status";
import { compareCards } from "../../../model/compare";

export const GET: APIRoute = () => {
  const { dataset, today, dataDate } = siteData();
  const cards = compareCards(dataset, today, readVerified(process.env.OP_STATUS_DIR));
  return new Response(JSON.stringify({ dataDate, cards }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
};
