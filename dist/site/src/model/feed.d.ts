import { type Dataset } from "../../../src/state.js";
import type { Kind } from "../../../src/kinds.js";
import { type EntityBasics } from "./entity.js";
import { type ListItem } from "./listable.js";
export interface FeedItem {
    id: string;
    title: string;
    url: string;
    date: string;
    content: string;
}
export interface Feed {
    id: string;
    title: string;
    description: string;
    page: string;
    atom: string;
    json: string;
    updated: string;
    items: FeedItem[];
}
export interface FeedLinks {
    label: string;
    title: string;
    atom: string;
    json: string;
}
export declare const SITE_FEED_LINKS: FeedLinks;
export declare function entityFeedLinks(path: string, kind: Kind, name: string): FeedLinks;
export declare function siteFeed(dataset: Dataset, today: string, dataDate: string): Feed;
export declare function entityChanges(dataset: Dataset, basics: EntityBasics, today: string): ListItem[];
export declare function entityFeed(dataset: Dataset, id: string, today: string, dataDate: string): Feed | null;
export declare function atomXml(feed: Feed): string;
export declare function jsonFeed(feed: Feed): string;
