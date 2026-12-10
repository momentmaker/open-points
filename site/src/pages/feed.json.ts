import type { APIRoute } from "astro";
import { siteData } from "../lib/data";
import { jsonFeedResponse } from "../lib/feed-routes";
import { siteFeed } from "../model/feed";

export const GET: APIRoute = () => {
  const { dataset, today, dataDate } = siteData();
  return jsonFeedResponse(siteFeed(dataset, today, dataDate));
};
