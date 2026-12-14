import type Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { Budget, CostReport } from "./budget.js";
import { extractedCardSchema, type ExtractedCard } from "./schema.js";
import { extractionKey, MemoryExtractionStore, type ExtractionStore } from "./store.js";
import { verifyQuotes } from "./verify.js";

export const EXTRACTION_MODEL = "claude-opus-5-5";

export type ExtractionResult = ReturnType<typeof verifyQuotes> & { fromCache: boolean };

export type ParseClient = Pick<Anthropic, "beta">;

export interface ExtractionContext {
  cardName: string;
  pageUrl: string;
  snapshotDate: string;
  categories: [string, ...string[]];
}

export const SYSTEM_PROMPT = `You extract facts about one credit card from the text of an archived web page.

Report only what this page states. If the page does not state a value, return null for it. Do not use outside knowledge or infer from other cards.

For every value, copy the exact words from the page that state it into "quote". Another program checks each quote against the page, and values without a matching quote are discarded.
Copy quotes character for character, keeping words such as "points" and the page's own spacing; never reformat numbers or symbols. Each quote must contain the value it supports: the fee amount, the rate, the bonus points or the network name. For the welcome offer, quote the text that contains the bonus (points, free nights or both) and the spend amount of every tier you give, even when it runs onto the next line.

Money is in minor units: $95 is 9500, $4,000 is 400000, ¥11,000 is 11000 (yen has no minor unit).
An earn rate is what the card itself pays. Pages often give a total that adds points the loyalty program pays for membership, elite status or a promotion ('up to 26 points total', 'earn up to 5X, including 2X as a 25K member', 'double your miles up to 1,000 a month'). For such a total, use the card's own portion if the page states it ('10x total miles: 4 miles from the card plus 6 from the program' is points 4, includes_program_points false). If the page gives only the total, record the total and set includes_program_points true.
Earn rates: one entry per rate the page lists. "3X points per $1 on dining" is points 3, per_amount_minor 100, category dining. Use category "other" for the base rate on everything else. Mark channel "portal" only when the rate applies only to bookings through the issuer's travel site.
Leave out rates whose category is not in the allowed list (for example rideshare or attractions), and limited-time promotions that end on a stated date. Never file them under "other"; "other" is only the base rate on everything else.
Use "travel" only for a rate on travel in general. A rate on airfare is "flights" and a rate on hotels is "hotels"; do not also list it as "travel".
A rate on several categories ("3X on shipping, advertising and travel", "10x on hotels and car rentals") is one entry per category, each with the same points, channel and cap.
A rotating quarterly bonus ("5% in bonus categories that change each quarter") is one entry with category "rotating" and rotating true. Do not list that quarter's specific categories as separate rates.
cap is the most spend the rate applies to when the page states one: "on the first $150,000 spent each account anniversary year" is 15000000 per cardmember-year; "on up to $1,500 each quarter" is 150000 per quarter. Otherwise cap is null.
min_transaction_minor is the smallest single purchase that earns the rate: "2X on each purchase of $5,000 or more" is 500000. Otherwise it is null.
cap_group names a cap shared by several rates: when "the first $2,000,000 in combined purchases each calendar year" covers five rates, give all five the same short label such as "bonus-2x" and repeat the cap on each. Otherwise cap_group is null.
Foreign transaction fee: "no foreign transaction fees" is 0; "3% of each transaction" is 300.
public_offer is the welcome bonus shown to the general public on this page. If the page states the bonus as a ceiling ('as high as', 'up to'), set up_to true.
A bonus paid in free nights goes in free_nights, with the number of nights as count and the page's wording, count included, as label: "Earn 4 free nights at any Category 1-4 Hyatt hotel after spending $5,000" is points null, free_nights { count 4, label "4 free nights at any Category 1-4 Hyatt hotel" }. A bonus of points plus a free night has both. A bonus paid in cash back or a statement credit is not points; leave public_offer null.
A second bonus for a larger spend within a stated time ("Plus, 2 free nights after you spend $15,000 in the first 6 months") goes in later_tiers. Extra points earned on everyday purchases ("up to 30,000 more by earning 2X on purchases in the first 6 months") are not a tier; leave them out. If the page states when the offer ends ('Offer ends 1/13/2027', 'apply by January 13, 2027'), give that date as ends (YYYY-MM-DD) and include it in the quote; otherwise ends is null.
If this is not a page about this card's terms (an error page, a sign-in page, a list of many cards), set is_card_page to false and every value to null.`;

export function userMessage(pageText: string, ctx: ExtractionContext): string {
  return [
    `Card: ${ctx.cardName}`,
    `Page: ${ctx.pageUrl}`,
    `Archived on: ${ctx.snapshotDate}`,
    `Allowed earn categories: ${ctx.categories.join(", ")}`,
    "",
    "<page_text>",
    pageText,
    "</page_text>",
  ].join("\n");
}

export interface CardExtractor {
  storeHits: number;
  extract(pageText: string, ctx: ExtractionContext): Promise<ExtractionResult>;
  isStored(pageText: string, ctx: ExtractionContext): boolean;
  report(): CostReport;
}

export class ClaudeExtractor implements CardExtractor {
  storeHits = 0;

  constructor(
    private readonly client: ParseClient,
    private readonly budget: Budget,
    private readonly store: ExtractionStore = new MemoryExtractionStore(),
  ) {}

  report(): CostReport {
    return this.budget.report();
  }

  isStored(pageText: string, ctx: ExtractionContext): boolean {
    return this.store.get(this.keyFor(pageText, ctx)) !== null;
  }

  private keyFor(pageText: string, ctx: ExtractionContext): string {
    return extractionKey({
      model: EXTRACTION_MODEL,
      prompt: SYSTEM_PROMPT,
      cardName: ctx.cardName,
      categories: ctx.categories,
      pageText,
    });
  }

  async extract(pageText: string, ctx: ExtractionContext): Promise<ExtractionResult> {
    const key = this.keyFor(pageText, ctx);
    const stored = this.store.get(key);
    if (stored) {
      this.storeHits += 1;
      return { ...verifyQuotes(stored, pageText), fromCache: true };
    }
    this.budget.ensureRoom();
    const format = betaZodOutputFormat(extractedCardSchema(ctx.categories));
    const response = await this.client.beta.messages.create({
      model: EXTRACTION_MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format },
      system: SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: userMessage(pageText, ctx),
        },
      ],
    });
    this.budget.charge(response.model, response.usage);

    const where = `${ctx.pageUrl} (${ctx.snapshotDate})`;
    if (response.stop_reason === "refusal") throw new Error(`Extraction refused for ${where}`);
    if (response.stop_reason === "max_tokens") throw new Error(`Extraction hit max_tokens for ${where}`);
    const text = response.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
    let parsed: ExtractedCard;
    try {
      parsed = format.parse(text);
    } catch (error) {
      throw new Error(`Extraction returned no parseable output for ${where}: ${(error as Error).message}`);
    }
    this.store.set(key, parsed);
    return { ...verifyQuotes(parsed, pageText), fromCache: false };
  }
}
