import { stateOf, type Dataset } from "../../../src/dataset.js";
import { isValidFullDate } from "../../../src/dates.js";
import type { Kind } from "../../../src/kinds.js";
import { whenText } from "../lib/labels.js";
import { escapeXml } from "../lib/xml.js";
import { carrierRelated } from "./carrier.js";
import { CHANGES_SHOWN } from "./changes.js";
import { entityBasics, type EntityBasics, type RelatedEvents } from "./entity.js";
import { datedEvents, type DatedEvent } from "./events.js";
import { cardsById, cardViews, groupKey, pastItems, type ListItem } from "./listable.js";
import { SITE_URL } from "./paths.js";
import { programRelated } from "./program.js";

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

const TAG = "tag:op.iexj.com,2026:";
const AUTHOR = { name: "open-points", url: `${SITE_URL}/` };
const SITE_TITLE = "open-points changes";

const NOUNS: Partial<Record<Kind, string>> = {
  card: "card",
  program: "program",
  carrier: "airline",
  alliance: "alliance",
  issuer: "issuer",
  "award-chart": "chart",
  "hotel-chart": "chart",
};

const RELATED: Partial<Record<Kind, (dataset: Dataset, id: string, today: string) => RelatedEvents>> = {
  program: programRelated,
  carrier: carrierRelated,
};

export const SITE_FEED_LINKS: FeedLinks = { label: "Follow all changes", title: SITE_TITLE, atom: "/feed.xml", json: "/feed.json" };

export function entityFeedLinks(path: string, kind: Kind, name: string): FeedLinks {
  const noun = NOUNS[kind];
  if (!noun) throw new Error(`a ${kind} has no page to follow`);
  return { label: `Follow this ${noun}`, title: `${name} · open-points`, atom: `${path}feed.xml`, json: `${path}feed.json` };
}

const absolute = (path: string) => new URL(path, SITE_URL).href;

const listed = new WeakMap<Dataset, Map<string, ListItem[]>>();

function allPast(dataset: Dataset, today: string): ListItem[] {
  const byToday = listed.get(dataset) ?? new Map<string, ListItem[]>();
  listed.set(dataset, byToday);
  const cached = byToday.get(today);
  if (cached) return cached;
  const items = pastItems(dataset, cardsById(cardViews(dataset, today)), datedEvents(dataset), today);
  byToday.set(today, items);
  return items;
}

function feedItem(item: ListItem, url: string): FeedItem {
  const when = `Took effect ${whenText(item)}${item.exact ? "" : " (date uncertain)"}.`;
  const link = absolute(url);
  return { id: `${TAG}${groupKey(item)}`, title: item.text, url: link, date: item.end, content: `${when}\nMore on its page: ${link}` };
}

const updatedOf = (items: FeedItem[], today: string, dataDate: string) => items[0]?.date ?? (isValidFullDate(dataDate) ? dataDate : today);

export function siteFeed(dataset: Dataset, today: string, dataDate: string): Feed {
  const items = allPast(dataset, today).slice(0, CHANGES_SHOWN).map((item) => feedItem(item, item.path));
  return {
    id: `${TAG}feed`,
    title: SITE_TITLE,
    description: "The latest dated changes to travel cards, points programs, transfers, alliances and award charts, newest first.",
    page: absolute("/changes/"),
    atom: absolute(SITE_FEED_LINKS.atom),
    json: absolute(SITE_FEED_LINKS.json),
    updated: updatedOf(items, today, dataDate),
    items,
  };
}

function issuerCards(dataset: Dataset, id: string, today: string): Set<string> {
  const cards = [...dataset.entities.values()].filter((e) => {
    if (e.kind !== "card") return false;
    const state = (stateOf(e, { asOf: today }) ?? stateOf(e)) as { issuer?: string } | null;
    return state?.issuer === id;
  });
  return new Set(cards.map((e) => e.id));
}

function relatedItem(dataset: Dataset, related: RelatedEvents): (item: ListItem) => boolean {
  const events = new Map<string, DatedEvent>(datedEvents(dataset).filter((e) => related.ids.has(e.entityId)).map((e) => [`${e.entityId}#${e.key}`, e]));
  const shows = (entityId: string, key: string) => {
    const event = events.get(`${entityId}#${key}`);
    return event !== undefined && related.text(event) !== null;
  };
  return (item) => related.ids.has(item.entityId) && item.keys.some((key) => shows(item.entityId, key));
}

function belongsTo(dataset: Dataset, id: string, kind: Kind, today: string): (item: ListItem) => boolean {
  if (kind === "issuer") {
    const cards = issuerCards(dataset, id, today);
    return (item) => item.entityId === id || cards.has(item.entityId);
  }
  const related = RELATED[kind]?.(dataset, id, today);
  const isRelated = related ? relatedItem(dataset, related) : () => false;
  return (item) => item.entityId === id || isRelated(item);
}

export function entityChanges(dataset: Dataset, basics: EntityBasics, today: string): ListItem[] {
  const belongs = belongsTo(dataset, basics.id, basics.kind, today);
  return allPast(dataset, today)
    .filter(belongs)
    .slice(0, CHANGES_SHOWN)
    .map((item) => (item.path.startsWith("/") ? item : { ...item, path: basics.path }));
}

export function entityFeed(dataset: Dataset, id: string, today: string, dataDate: string): Feed | null {
  const basics = entityBasics(dataset, id, today);
  if (!basics) return null;
  const links = entityFeedLinks(basics.path, basics.kind, basics.name);
  const items = entityChanges(dataset, basics, today).map((item) => feedItem(item, item.path));
  return {
    id: `${TAG}feed/${id}`,
    title: links.title,
    description: `Dated changes to ${basics.name}, newest first.`,
    page: absolute(basics.path),
    atom: absolute(links.atom),
    json: absolute(links.json),
    updated: updatedOf(items, today, dataDate),
    items,
  };
}

const stamp = (date: string) => `${date}T00:00:00Z`;

export function atomXml(feed: Feed): string {
  const x = escapeXml;
  const entries = feed.items.flatMap((item) => [
    "  <entry>",
    `    <id>${x(item.id)}</id>`,
    `    <title>${x(item.title)}</title>`,
    `    <link rel="alternate" type="text/html" href="${x(item.url)}"/>`,
    `    <updated>${stamp(item.date)}</updated>`,
    `    <summary>${x(item.content)}</summary>`,
    "  </entry>",
  ]);
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="en">',
    `  <id>${x(feed.id)}</id>`,
    `  <title>${x(feed.title)}</title>`,
    `  <subtitle>${x(feed.description)}</subtitle>`,
    `  <updated>${stamp(feed.updated)}</updated>`,
    `  <link rel="self" type="application/atom+xml" href="${x(feed.atom)}"/>`,
    `  <link rel="alternate" type="text/html" href="${x(feed.page)}"/>`,
    `  <author><name>${x(AUTHOR.name)}</name><uri>${x(AUTHOR.url)}</uri></author>`,
    ...entries,
    "</feed>",
    "",
  ].join("\n");
}

export function jsonFeed(feed: Feed): string {
  const json = {
    version: "https://jsonfeed.org/version/1.1",
    title: feed.title,
    home_page_url: feed.page,
    feed_url: feed.json,
    description: feed.description,
    language: "en",
    authors: [AUTHOR],
    items: feed.items.map((item) => ({ id: item.id, url: item.url, title: item.title, content_text: item.content, date_published: stamp(item.date) })),
  };
  return `${JSON.stringify(json, null, 2)}\n`;
}
