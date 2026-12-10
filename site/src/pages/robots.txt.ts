import type { APIRoute } from "astro";
import { robotsTxt } from "../lib/sitemap";

export const GET: APIRoute = () => new Response(robotsTxt("https://op.iexj.com"), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
