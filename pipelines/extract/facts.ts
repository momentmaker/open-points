import { nightCount } from "./nights.js";
import type { ExtractedCard } from "./schema.js";

type Money = { amount: number; currency: string };

export interface EarnState {
  label: string;
  category: string;
  points: number;
  per: Money;
  rounding: null;
  cap: { amount: Money; period: string } | null;
  min_transaction: Money | null;
  cap_group: string | null;
  channel: string;
  rotating: boolean;
  auto_top_category: boolean;
}

export interface OfferState {
  tiers: { spend: Money; months: number; up_to?: true; rewards: OfferReward[] }[];
  eligibility_text: null;
  via: null;
  ends?: string;
}

export interface CardFacts {
  name?: { en: string };
  network?: string;
  annual_fee?: { amount: number; currency: string; tax_included: null; first_year_waived: boolean; waiver_condition: null };
  fx_fee_bps?: number;
  earn?: Record<string, EarnState>;
  offers?: { public: OfferState };
}

export function earnKey(category: string, channel: string, minTransactionMinor?: number | null): string {
  let key = category;
  if (minTransactionMinor) key = category === "other" ? "large-purchases" : `${category}-min-${minTransactionMinor}`;
  return channel === "portal" ? `${key}-portal` : key;
}

function capGroupOf(rate: ExtractedRate): string | null {
  const label = rate.cap_group?.trim().toLowerCase() ?? "";
  if (label === "" || label === "none" || !rate.cap) return null;
  return `cap-${rate.cap.amount_minor}-${rate.cap.period}`;
}

type ExtractedRate = ExtractedCard["earn"][number];

const isCardRate = (rate: { category: string; rotating: boolean }): boolean => !rate.rotating || rate.category === "rotating";

export function isTrackedRate(rate: { category: string; rotating: boolean; includes_program_points?: boolean }): boolean {
  return isCardRate(rate) && !rate.includes_program_points;
}

const keyOf = (rate: ExtractedRate): string => earnKey(rate.category, rate.channel, rate.min_transaction_minor);

export function programTotalKeys(e: ExtractedCard): Set<string> {
  const recorded = new Set(e.earn.filter(isTrackedRate).map(keyOf));
  return new Set(e.earn.filter((rate) => isCardRate(rate) && rate.includes_program_points).map(keyOf).filter((key) => !recorded.has(key)));
}

const ISO_CURRENCIES = new Set(Intl.supportedValuesOf("currency"));

type OfferReward = { type: "points"; points: number; program: string } | { type: "certificate"; label: string };

function certificateLabel(nights: { count: number; label: string }): string {
  return nightCount(nights.label) === nights.count ? nights.label : `${nights.count} × ${nights.label}`;
}

function tierRewards(tier: { points: number | null; free_nights?: { count: number; label: string } | null }, programId: string): OfferReward[] {
  return [
    ...(tier.points !== null ? [{ type: "points" as const, points: tier.points, program: programId }] : []),
    ...(tier.free_nights ? [{ type: "certificate" as const, label: certificateLabel(tier.free_nights) }] : []),
  ];
}

export function toCardFacts(e: ExtractedCard, programId: string, marketCurrency = "USD"): CardFacts {
  const money = (currency: string): string => (ISO_CURRENCIES.has(currency) ? currency : marketCurrency);
  const facts: CardFacts = {};
  if (e.name.value !== null) facts.name = { en: e.name.value };
  if (e.network.value !== null) facts.network = e.network.value;
  if (e.annual_fee.value !== null) {
    facts.annual_fee = {
      amount: e.annual_fee.value.amount_minor,
      currency: money(e.annual_fee.value.currency),
      tax_included: null,
      first_year_waived: e.annual_fee.value.first_year_waived,
      waiver_condition: null,
    };
  }
  if (e.fx_fee_bps.value !== null) facts.fx_fee_bps = e.fx_fee_bps.value;
  const rates = e.earn.filter(isTrackedRate);
  if (rates.length > 0) {
    const earn: Record<string, EarnState> = {};
    for (const rate of rates) {
      const key = keyOf(rate);
      if (key in earn) continue;
      earn[key] = {
        label: rate.label,
        category: rate.category,
        points: rate.points,
        per: { amount: rate.per_amount_minor, currency: money(rate.currency) },
        rounding: null,
        cap: rate.cap ? { amount: { amount: rate.cap.amount_minor, currency: money(rate.currency) }, period: rate.cap.period } : null,
        min_transaction: rate.min_transaction_minor ? { amount: rate.min_transaction_minor, currency: money(rate.currency) } : null,
        cap_group: capGroupOf(rate),
        channel: rate.channel,
        rotating: rate.rotating,
        auto_top_category: rate.auto_top_category,
      };
    }
    facts.earn = earn;
  }
  if (e.public_offer.value !== null) {
    const offer = e.public_offer.value;
    facts.offers = {
      public: {
        tiers: [
          {
            spend: { amount: offer.spend_minor, currency: money(offer.currency) },
            months: offer.months,
            ...(offer.up_to ? { up_to: true as const } : {}),
            rewards: tierRewards(offer, programId),
          },
          ...(offer.later_tiers ?? []).map((tier) => ({
            spend: { amount: tier.spend_minor, currency: money(offer.currency) },
            months: tier.months,
            rewards: tierRewards(tier, programId),
          })),
        ],
        eligibility_text: null,
        via: null,
        ...(offer.ends ? { ends: offer.ends } : {}),
      },
    };
  }
  return facts;
}

export function flattenFacts(f: CardFacts): Record<string, string | number> {
  const flat: Record<string, string | number> = {};
  if (f.name) flat.name = f.name.en;
  if (f.network) flat.network = f.network;
  if (f.annual_fee) flat["annual_fee.amount"] = f.annual_fee.amount;
  if (f.fx_fee_bps !== undefined) flat.fx_fee_bps = f.fx_fee_bps;
  for (const [key, rate] of Object.entries(f.earn ?? {})) flat[`earn.${key}`] = rate.points;
  const tier = f.offers?.public.tiers[0];
  if (tier) {
    for (const reward of tier.rewards) {
      if (reward.type === "points") flat["offer.public.points"] = reward.points;
      else flat["offer.public.nights"] = nightCount(reward.label) ?? reward.label;
    }
    flat["offer.public.spend"] = tier.spend.amount;
    flat["offer.public.months"] = tier.months;
  }
  return flat;
}
