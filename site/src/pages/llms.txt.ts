import type { APIRoute } from "astro";
import { siteData } from "../lib/data";
import { llmsIndex } from "../model/llms";
import { entityPages } from "../model/pages";

export const GET: APIRoute = () => {
  const { dataset, today } = siteData();
  return new Response(llmsIndex(dataset, today, entityPages(dataset, today)), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
