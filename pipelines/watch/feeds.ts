import { z } from "zod";
import type { Budget } from "../extract/budget.js";
import type { ParseClient } from "../extract/claude.js";
import { decodeEntities, htmlToText } from "../text/text.js";
import { askStructured, SMALL_MODEL } from "./model.js";
import type { StatusData } from "./status.js";

export interface FeedItem {
  guid: string;
  title: string;
  link: string;
  summary: string;
  published: string | null;
}

export interface FeedSource {
  name: string;
  url: string;
}

export interface Tracked {
  id: string;
  name: string;
}

export const POST_KINDS = ["card-change", "new-card", "transfer-bonus", "transfer-partner", "devaluation", "other"] as const;

export const classificationSchema = z.object({
  in_scope: z.boolean().describe("true if the post reports a change to a credit card's terms, a new travel card, a transfer bonus or partner change, or a program devaluation"),
  kind: z.enum(POST_KINDS),
  card_ids: z.array(z.string()).describe("ids from the tracked list that the post is about; empty if none"),
});

export type Classification = z.infer<typeof classificationSchema>;

export interface FeedClassifier {
  classify(item: FeedItem, tracked: Tracked[]): Promise<Classification>;
}

const CDATA = /^<!\[CDATA\[([\s\S]*?)\]\]>$/;

function tag(block: string, name: string): string | null {
  const match = new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, "i").exec(block);
  if (!match) return null;
  const inner = match[1].trim();
  return CDATA.exec(inner)?.[1] ?? inner;
}

function text(value: string | null): string {
  return value === null ? "" : htmlToText(decodeEntities(value)).replace(/\n/g, " ").trim();
}

function isoDate(value: string | null): string | null {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time).toISOString().slice(0, 10);
}

export function parseFeed(xml: string): FeedItem[] {
  const rss = [...xml.matchAll(/<item\b[\s\S]*?<\/item>/gi)].map((m) => m[0]);
  if (rss.length > 0) {
    return rss.map((block) => {
      const link = text(tag(block, "link"));
      return { guid: text(tag(block, "guid")) || link, title: text(tag(block, "title")), link, summary: text(tag(block, "description")), published: isoDate(tag(block, "pubDate")) };
    });
  }
  return [...xml.matchAll(/<entry\b[\s\S]*?<\/entry>/gi)].map((m) => {
    const block = m[0];
    const link = /<link\b[^>]*rel="alternate"[^>]*href="([^"]+)"/i.exec(block)?.[1] ?? /<link\b[^>]*href="([^"]+)"/i.exec(block)?.[1] ?? "";
    return { guid: text(tag(block, "id")) || link, title: text(tag(block, "title")), link, summary: text(tag(block, "summary") ?? tag(block, "content")), published: isoDate(tag(block, "updated") ?? tag(block, "published")) };
  });
}

export function newItems(items: FeedItem[], status: StatusData): FeedItem[] {
  return items.filter((item) => !(item.guid in status.feedsSeen));
}

export const CLASSIFY_SYSTEM_PROMPT = `You sort posts from points-and-miles blogs for a dataset of travel credit cards and rewards programs.

A post is in scope when it reports: a change to a credit card's annual fee, welcome offer, earn rates or foreign transaction fee; a new travel credit card; a transfer bonus; a new or removed transfer partner or ratio change; or a program devaluation.
Deals for specific merchants, bank account bonuses, trip reports, news about airlines or hotels that does not change a card or program, and opinion pieces are out of scope.
List in card_ids only ids from the tracked list that the post is about. Do not invent ids.`;

export function classifyMessage(item: FeedItem, tracked: Tracked[]): string {
  return [
    "Tracked cards and programs:",
    ...tracked.map((t) => `- ${t.id}: ${t.name}`),
    "",
    `Title: ${item.title}`,
    `Link: ${item.link}`,
    `Summary: ${item.summary.slice(0, 2000)}`,
  ].join("\n");
}

export class ClaudeFeedClassifier implements FeedClassifier {
  constructor(
    private readonly client: ParseClient,
    private readonly budget: Budget,
  ) {}

  classify(item: FeedItem, tracked: Tracked[]): Promise<Classification> {
    return askStructured(this.client, this.budget, {
      model: SMALL_MODEL,
      system: CLASSIFY_SYSTEM_PROMPT,
      user: classifyMessage(item, tracked),
      schema: classificationSchema,
      maxTokens: 2000,
      where: `classification of ${item.link}`,
    });
  }
}

export class ScriptedClassifier implements FeedClassifier {
  constructor(private readonly results: Classification[]) {}
  async classify(): Promise<Classification> {
    const next = this.results.shift();
    if (!next) throw new Error("ScriptedClassifier ran out of answers");
    return next;
  }
}
