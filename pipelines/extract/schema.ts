import { z } from "zod";

const quote = z.string().nullable().describe("The exact text from the page that states this value, or null if the page does not state it");

const freeNights = z
  .object({
    count: z.number().int().describe("How many free nights: 'Earn 4 free nights' is 4; 'a Free Night Reward' is 1"),
    label: z.string().describe("The page's wording for the free nights, including the count: '4 free nights at any Category 1-4 Hyatt hotel'"),
  })
  .nullable()
  .optional()
  .describe("Free night awards in this tier, or null when it pays none");

export function extractedCardSchema(categories: [string, ...string[]]) {
  return z.object({
    is_card_page: z.boolean().describe("True if the page describes this card's terms"),
    name: z.object({ value: z.string().nullable(), quote }),
    network: z.object({ value: z.enum(["visa", "mastercard", "amex", "discover", "jcb", "diners"]).nullable(), quote }),
    annual_fee: z.object({
      value: z
        .object({
          amount_minor: z.number().int().describe("Fee in minor units: $95 is 9500; ¥11,000 is 11000"),
          currency: z.string().describe("ISO 4217 code, e.g. USD"),
          first_year_waived: z.boolean(),
        })
        .nullable(),
      quote,
    }),
    fx_fee_bps: z.object({
      value: z.number().int().nullable().describe("Foreign transaction fee in basis points: 3% is 300; none is 0"),
      quote,
    }),
    earn: z.array(
      z.object({
        label: z.string().describe("The page's wording for this rate"),
        category: z.enum(categories),
        points: z.number().describe("Points earned per `per_amount_minor` of spend"),
        per_amount_minor: z.number().int().describe("Spend that earns `points`, in minor units: per $1 is 100"),
        currency: z.string(),
        channel: z.enum(["direct", "portal", "any"]).describe("portal = only when booked through the issuer's travel site"),
        rotating: z.boolean(),
        auto_top_category: z.boolean(),
        cap: z
          .object({
            amount_minor: z.number().int().describe("Most spend the rate applies to, in minor units: $1,500 is 150000"),
            period: z.enum(["month", "quarter", "year", "cardmember-year"]),
          })
          .nullable()
          .describe("The spending limit the rate applies to, or null if the page states none"),
        min_transaction_minor: z
          .number()
          .int()
          .nullable()
          .describe("Smallest single purchase that earns this rate, in minor units: 'each purchase of $5,000 or more' is 500000; null if the page states none"),
        cap_group: z
          .string()
          .nullable()
          .describe("Give rates that share one spending cap any matching short label, e.g. 'bonus-2x'; null when the rate has its own cap or none"),
        includes_program_points: z
          .boolean()
          .optional()
          .describe("True when the rate is a total that adds the loyalty program's member, status or promotional points and the page doesn't state the card's own portion"),
        quote: z.string(),
      }),
    ),
    public_offer: z.object({
      value: z
        .object({
          points: z.number().int().nullable().describe("Bonus points in this tier, or null when the tier pays only free nights"),
          free_nights: freeNights,
          spend_minor: z.number().int(),
          currency: z.string(),
          months: z.number().int(),
          up_to: z.boolean().optional().describe("True when the page states the bonus as a ceiling: 'as high as 85,000' or 'up to 85,000'"),
          ends: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/)
            .nullable()
            .optional()
            .describe("The last day to apply for this offer, YYYY-MM-DD, only when the page states it ('Offer ends 1/13/2027'); otherwise null"),
          later_tiers: z
            .array(
              z.object({
                points: z.number().int().nullable(),
                free_nights: freeNights,
                spend_minor: z.number().int(),
                months: z.number().int(),
              }),
            )
            .optional()
            .describe("Further bonuses paid after a larger stated spend within stated months ('Plus, 2 free nights after you spend $15,000 in the first 6 months'); never bonus earning rates on everyday spend"),
        })
        .nullable(),
      quote,
    }),
  });
}

export type ExtractedCard = z.infer<ReturnType<typeof extractedCardSchema>>;
