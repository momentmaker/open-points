import type { APIRoute } from "astro";
import { entityFeedPaths, jsonFeedResponse } from "../../../../lib/feed-routes";
import type { Feed } from "../../../../model/feed";

export const getStaticPaths = () => entityFeedPaths("card", ([issuer, slug]) => ({ issuer: issuer!, slug: slug! }));

export const GET: APIRoute<{ feed: Feed }> = ({ props }) => jsonFeedResponse(props.feed);
