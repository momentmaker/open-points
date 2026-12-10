import type { APIRoute } from "astro";
import { robotsTxt } from "../lib/sitemap";
import { SITE_URL } from "../model/paths";

export const GET: APIRoute = () => new Response(robotsTxt(SITE_URL), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
