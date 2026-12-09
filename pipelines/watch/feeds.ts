import { z } from "zod";
import { stateOf, type Dataset } from "../../src/dataset.js";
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
  dynamic?: boolean;
}

export const POST_KINDS = ["card-change", "new-card", "transfer-bonus", "transfer-partner", "devaluation", "other"] as const;

export const SKIP_KINDS = ["rumor", "targeted-offer", "roundup", "dynamic-pricing", "program-promo", "offer-ending"] as const;

export type SkipKind = (typeof SKIP_KINDS)[number];

export const classificationSchema = z.object({
  in_scope: z.boolean().describe("true if the post reports a change to a credit card's terms, a new travel card, a transfer bonus or partner change, or a program devaluation"),
  kind: z.enum(POST_KINDS),
  card_ids: z.array(z.string()).describe("ids from the tracked list that the post is about; empty if none"),
  skip: z.enum(["none", ...SKIP_KINDS]).describe('why an in-scope post brings no new public data, or "none"; "none" when unsure'),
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

const TITLE_RULES: [SkipKind, RegExp][] = [
  ["rumor", /^\s*(\[rumou?r\]|rumou?r:)/i],
  ["roundup", /^\s*(last chance deals|week in review|weekly (deals? )?round-?up|best posts (of )?last week)\b/i],
];

export function titleSkip(item: FeedItem): SkipKind | null {
  return TITLE_RULES.find(([, pattern]) => pattern.test(item.title))?.[0] ?? null;
}

export function dynamicallyPriced(dataset: Dataset): Set<string> {
  const ids = new Set<string>();
  for (const entity of dataset.entities.values()) {
    if (entity.kind !== "award-chart") continue;
    const state = stateOf(entity) as { pricing?: string; program?: string } | null;
    if (state?.pricing !== "dynamic") continue;
    ids.add(entity.id);
    if (state.program) ids.add(state.program);
  }
  return ids;
}

export function offerAmounts(text: string): number[] {
  const thousands = [...text.matchAll(/(?<![$\d.,])(\d+(?:\.\d+)?)\s?K\b/gi)].map((m) => Math.round(Number(m[1]) * 1000));
  const written = [...text.matchAll(/(?<![$\d.,])(\d{1,3}(?:,\d{3})+)(?![\d,])/g)].map((m) => Number(m[1].replaceAll(",", "")));
  return [...new Set([...written, ...thousands])];
}

export function dollarAmounts(text: string): number[] {
  const thousands = [...text.matchAll(/\$(\d+(?:\.\d+)?)\s?K\b/gi)].map((m) => Math.round(Number(m[1]) * 1000));
  const plain = [...text.matchAll(/\$(\d{1,3}(?:,\d{3})+|\d+)(?![\d,]|\.\d|\s?K\b)/gi)].map((m) => Number(m[1].replaceAll(",", "")));
  return [...new Set([...plain, ...thousands])];
}

function skippedUnchanged(item: FeedItem, status: StatusData): boolean {
  const skipped = status.feedsSkipped[item.guid];
  return skipped !== undefined && skipped.title === item.title && skipped.published === item.published;
}

export function newItems(items: FeedItem[], status: StatusData): FeedItem[] {
  return items.filter((item) => !(item.guid in status.feedsSeen) && !skippedUnchanged(item, status));
}

export const CLASSIFY_SYSTEM_PROMPT = `You sort posts from points-and-miles blogs for a dataset of travel credit cards and rewards programs.

A post is in scope when it reports: a change to a credit card's annual fee, welcome offer, earn rates or foreign transaction fee; a new travel credit card; a transfer bonus; a new or removed transfer partner or ratio change; or a program devaluation.
Deals for specific merchants, bank account bonuses, trip reports, news about airlines or hotels that does not change a card or program, and opinion pieces are out of scope.
List in card_ids only ids from the tracked list that the post is about. Do not invent ids.

Set skip when an in-scope post brings no new public data for the dataset. Such a post is kind "other"; skip applies only to posts of kind "other". If a post also reports a real change (a public offer, fee or earn change, a new card, a transfer bonus or partner change, a devaluation of a published chart), give it that change's kind and skip "none".
- rumor: rumors, leaks or speculation about a card or change the issuer hasn't announced.
- targeted-offer: offers only some people get: targeted, invitation-only, "no lifetime language" (NLL), upgrade, retention, referral-only or CardMatch offers.
- roundup: weekly or daily lists of deals, of what's ending soon, or of the best posts.
- dynamic-pricing: award prices moving on a program marked "awards priced dynamically" in the tracked list.
- program-promo: loyalty program promotions and rules that aren't card terms: join or registration bonuses, promo codes, status or Companion Pass rules and deadlines.
- offer-ending: a reminder that a card offer ends soon ("Last Call", "ending soon", "last chance") with no new value.
Answer "none" for every other post, including any post that announces a new or changed public welcome offer, annual fee, earn rate, foreign transaction fee, transfer partner or ratio, transfer bonus or published award chart. When you are not sure, answer "none".`;

export function classifyMessage(item: FeedItem, tracked: Tracked[]): string {
  return [
    "Tracked cards and programs:",
    ...tracked.map((t) => `- ${t.id}: ${t.name}${t.dynamic ? " (awards priced dynamically)" : ""}`),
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
