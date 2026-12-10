import type { APIRoute } from "astro";
import { entityFeedPaths, atomResponse } from "../../../lib/feed-routes";
import type { Feed } from "../../../model/feed";

export const getStaticPaths = () => entityFeedPaths("alliance", ([slug]) => ({ slug: slug! }));

export const GET: APIRoute<{ feed: Feed }> = ({ props }) => atomResponse(props.feed);
