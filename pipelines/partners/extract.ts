import { z } from "zod";
import type { Budget } from "../extract/budget.js";
import { EXTRACTION_MODEL, type ParseClient } from "../extract/claude.js";
import { compactForMatch, looksBlank } from "../text/text.js";
import { askStructured } from "../watch/model.js";

export const partnerRowSchema = z.object({
  partner: z.string().describe("The partner program's name exactly as the page shows it"),
  kind: z.enum(["airline", "hotel"]),
  ratio_from: z.number().describe("Points of the bank or hotel program given up"),
  ratio_to: z.number().describe("Partner miles or points received for ratio_from"),
  minimum: z.number().int().nullable().describe("Smallest transfer in the source program's points, if stated"),
  increment: z.number().int().nullable().describe("Transfer step in the source program's points, if stated"),
  fee: z
    .object({
      per_points: z.number().int().describe("Number of points the fee amount applies to, chosen so the fee is a whole number of minor units: '$0.0006 per point' is 10000"),
      amount_minor: z.number().int().describe("Fee in minor units for per_points points; $0.0006 per point is per_points 10000, amount_minor 600"),
      currency: z.string(),
      cap_minor: z.number().int().nullable().describe("Largest fee per transfer in minor units, if stated: $99 is 9900"),
    })
    .nullable(),
  transfer_time: z.object({ min_hours: z.number().int(), max_hours: z.number().int() }).nullable(),
  card_ratios: z
    .array(
      z.object({
        card: z.string().describe("The card's name as the page states it"),
        ratio_from: z.number(),
        ratio_to: z.number(),
        quote: z.string().describe("The page text that states this card's ratio, copied exactly"),
      }),
    )
    .describe("Only when the page states a different ratio for holders of a specific card; otherwise empty.")
    .default([]),
  quote: z.string().describe("The page text that states this partner's ratio, copied exactly"),
});

export const partnerPageSchema = z.object({
  is_partner_page: z.boolean().describe("True if this page lists the program's transfer partners"),
  rows: z.array(partnerRowSchema),
});

export type PartnerRow = z.infer<typeof partnerRowSchema>;

export interface PartnerExtractor {
  extract(pageText: string, ctx: { programName: string; url: string }): Promise<{ is_partner_page: boolean; rows: PartnerRow[] }>;
}

export class NotAPartnerPageError extends Error {}

export const PARTNER_SYSTEM_PROMPT = `You read one loyalty program's transfer-partner page and list every partner it states.

One row per partner per kind. Copy the partner's name exactly as written. ratio_from and ratio_to are the stated exchange: "1,000 points = 800 miles" is ratio_from 1000, ratio_to 800; "1:1" is 1 and 1. Give the base ratio; ignore block or bonus tiers (for example '60,000 points = 25,000 miles' tiers on hotel pages give the base 3:1).
minimum and increment are in the source program's points, only when the page states them. fee only when the page states a fee; transfer_time only when it states a time.
A fee stated per point becomes whole numbers: "$0.0006 per point, up to $99 per transfer" is fee { per_points: 10000, amount_minor: 600, currency: "USD", cap_minor: 9900 }. If the page states a fixed fee per transfer instead of per point, set per_points to the transfer amount the fee applies to only when the page says it; otherwise leave fee null.
When the page gives different ratios for different cards (for example a premium-card column and a no-annual-fee column), the best ratio is the general one: put it in ratio_from/ratio_to and list each card with a different ratio in card_ratios. Use each card's name as written; when the page names a group of cards ("no-annual-fee cards"), list the group's ratio once under the cards it names, or under the group's name if it names none.
For every row, copy into quote the exact page text that states that partner's ratio. Another program checks each quote against the page.
The page may be a third-party guide covering several programs; list only the partners of the program named in the request.
If this page does not list transfer partners (an error page, a sign-in page, an unrelated page), set is_partner_page to false and return no rows.`;

export class ClaudePartnerExtractor implements PartnerExtractor {
  constructor(
    private readonly client: ParseClient,
    private readonly budget: Budget,
  ) {}

  extract(pageText: string, ctx: { programName: string; url: string }) {
    return askStructured(this.client, this.budget, {
      model: EXTRACTION_MODEL,
      system: PARTNER_SYSTEM_PROMPT,
      user: [`Program: ${ctx.programName}`, `Page: ${ctx.url}`, "", "<page_text>", pageText, "</page_text>"].join("\n"),
      schema: partnerPageSchema,
      maxTokens: 16000,
      where: `partners on ${ctx.url}`,
    });
  }
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

function isWholeFee(fee: NonNullable<PartnerRow["fee"]>): boolean {
  const whole = (n: number) => Number.isInteger(n) && n >= 1;
  return whole(fee.per_points) && whole(fee.amount_minor) && (fee.cap_minor === null || whole(fee.cap_minor));
}

function mentionsNameOrRatio(stated: { quote: string; ratio_from: number; ratio_to: number }, name: string): boolean {
  if (compactForMatch(stated.quote).includes(compactForMatch(name))) return true;
  const quote = stated.quote.replace(/,/g, "");
  return quote.includes(String(stated.ratio_from)) && quote.includes(String(stated.ratio_to));
}

const isWholePositive = (n: number | null): boolean => n === null || (Number.isInteger(n) && n >= 1);

export function wholeRatio(from: number, to: number): { from: number; to: number } | null {
  if (!(from > 0) || !(to > 0)) return null;
  const whole = (n: number) => Math.abs(n - Math.round(n)) < 1e-9;
  const scale = [1, 10, 100, 1000].find((k) => whole(from * k) && whole(to * k));
  if (scale === undefined) return null;
  const f = Math.round(from * scale);
  const t = Math.round(to * scale);
  const d = gcd(f, t);
  return { from: f / d, to: t / d };
}

export interface DroppedCardRatio {
  partner: string;
  card: string;
  reason: string;
}

function checkCardRatios(row: PartnerRow, page: string): { kept: PartnerRow["card_ratios"]; dropped: DroppedCardRatio[] } {
  const kept: PartnerRow["card_ratios"] = [];
  const dropped: DroppedCardRatio[] = [];
  for (const cardRatio of row.card_ratios) {
    const drop = (reason: string) => dropped.push({ partner: row.partner, card: cardRatio.card, reason });
    const ratio = wholeRatio(cardRatio.ratio_from, cardRatio.ratio_to);
    if (!cardRatio.quote.trim() || !page.includes(compactForMatch(cardRatio.quote))) drop("quote not found on the page");
    else if (!mentionsNameOrRatio(cardRatio, cardRatio.card)) drop("quote doesn't mention the card or the ratio");
    else if (!ratio) drop(`ratio ${cardRatio.ratio_from}:${cardRatio.ratio_to} can't be written as whole numbers`);
    else kept.push({ ...cardRatio, ratio_from: ratio.from, ratio_to: ratio.to });
  }
  return { kept, dropped };
}

export function checkRows(
  rows: PartnerRow[],
  pageText: string,
): { kept: PartnerRow[]; dropped: { row: PartnerRow; reason: string }[]; cardRatiosDropped: DroppedCardRatio[] } {
  const page = compactForMatch(pageText);
  const kept: PartnerRow[] = [];
  const dropped: { row: PartnerRow; reason: string }[] = [];
  const cardRatiosDropped: DroppedCardRatio[] = [];
  for (const row of rows) {
    if (!row.quote.trim() || !page.includes(compactForMatch(row.quote))) {
      dropped.push({ row, reason: "quote not found on the page" });
      continue;
    }
    if (!mentionsNameOrRatio(row, row.partner)) {
      dropped.push({ row, reason: "quote doesn't mention the partner or the ratio" });
      continue;
    }
    if (!isWholePositive(row.minimum) || !isWholePositive(row.increment)) {
      dropped.push({ row, reason: "minimum or increment is not a whole positive number" });
      continue;
    }
    const ratio = wholeRatio(row.ratio_from, row.ratio_to);
    if (!ratio) {
      dropped.push({ row, reason: `ratio ${row.ratio_from}:${row.ratio_to} can't be written as whole numbers` });
      continue;
    }
    if (row.fee && !isWholeFee(row.fee)) {
      dropped.push({ row, reason: "fee is not whole positive numbers" });
      continue;
    }
    const cardRatios = checkCardRatios(row, page);
    cardRatiosDropped.push(...cardRatios.dropped);
    kept.push({ ...row, ratio_from: ratio.from, ratio_to: ratio.to, fee: row.fee && { ...row.fee, currency: row.fee.currency.toUpperCase() }, card_ratios: cardRatios.kept });
  }
  return { kept, dropped, cardRatiosDropped };
}

export async function readPartnerPage(extractor: PartnerExtractor, pageText: string, ctx: { programName: string; url: string }) {
  if (looksBlank(pageText)) throw new NotAPartnerPageError(`${ctx.url} came back blank or nearly empty; check the rendering`);
  const answer = await extractor.extract(pageText, ctx);
  if (!answer.is_partner_page) throw new NotAPartnerPageError(`${ctx.url} doesn't look like ${ctx.programName}'s partner page`);
  const checked = checkRows(answer.rows, pageText);
  if (checked.kept.length === 0) throw new NotAPartnerPageError(`${ctx.url}: no partner rows could be verified on the page`);
  return checked;
}
