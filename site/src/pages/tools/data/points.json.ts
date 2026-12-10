import type { APIRoute } from "astro";
import { siteData } from "../../../lib/data";
import { toolEndpointResponse } from "../../../lib/tool-endpoints";

export const GET: APIRoute = () => {
  const { dataset, today } = siteData();
  return toolEndpointResponse("points", dataset, today);
};
