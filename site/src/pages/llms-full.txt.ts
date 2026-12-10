import type { APIRoute } from "astro";
import { siteData } from "../lib/data";
import { llmsFull } from "../model/llms";

export const GET: APIRoute = () => {
  const { dataset, today } = siteData();
  return new Response(llmsFull(dataset, today), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
