import type { ExtractedCard } from "./schema.js";

export function sampleExtraction(): ExtractedCard {
  return {
    is_card_page: true,
    name: { value: "Chase Sapphire Reserve", quote: "Chase Sapphire Reserve" },
    network: { value: "visa", quote: "Visa Infinite" },
    annual_fee: { value: { amount_minor: 55000, currency: "USD", first_year_waived: false }, quote: "$550 Annual Fee" },
    fx_fee_bps: { value: 0, quote: "no foreign transaction fees" },
    earn: [
      {
        label: "3X points on dining",
        category: "dining",
        points: 3,
        per_amount_minor: 100,
        currency: "USD",
        channel: "any",
        rotating: false,
        auto_top_category: false,
        cap: null,
        min_transaction_minor: null,
        cap_group: null,
        quote: "3X points on dining",
      },
    ],
    public_offer: { value: { points: 50000, spend_minor: 400000, currency: "USD", months: 3 }, quote: "Earn 50,000 bonus points after you spend $4,000" },
  };
}
