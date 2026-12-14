import { compactForMatch } from "../text/text.js";
import type { ExtractedCard } from "./schema.js";

const NETWORK_WORDS: Record<string, RegExp> = {
  visa: /visa/i,
  mastercard: /master\s*card/i,
  amex: /american\s*express|amex/i,
  discover: /discover/i,
  jcb: /jcb/i,
  diners: /diners/i,
};

export interface Rejected {
  field: string;
  quote: string | null;
}

const TRADEMARKS = /[®™℠]/g;
// Amex prints a rate as a heading ("3X MILES At Delta") on the line above the description the model quotes.
const CONTEXT_CHARS = 24;

export function statesNumber(quote: string, value: number, notDollars = false): boolean {
  const digits = quote.replace(/(\d),(?=\d{3})/g, "$1");
  const number = String(value).replace(".", "\\.");
  const before = notDollars ? "[^\\d.$]" : "[^\\d.]";
  return new RegExp(`(^|${before})${number}(?![\\d])`).test(digits);
}

function statesNumberNearby(context: string, value: number, notDollars = false): boolean {
  const digits = context.replace(/(\d),(?=\d{3})/g, "$1");
  const number = String(value).replace(".", "\\.");
  const before = notDollars ? "[^\\d$]" : "\\D";
  return new RegExp(`(^|${before})${number}(?!\\d|\\.\\d)`).test(digits);
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

export function statesDate(quote: string, isoDate: string): boolean {
  const [year, month, day] = isoDate.split("-").map(Number);
  const text = quote.toLowerCase().replace(/\s+/g, " ");
  const yy = String(year).slice(2);
  const numeric = new RegExp(`(^|\\D)0?${month}/0?${day}/(${year}|${yy})(\\D|$)`);
  if (numeric.test(text)) return true;
  const name = MONTHS[month - 1];
  const named = new RegExp(`(^|\\W)(${name}|${name.slice(0, 3)}\\.?) ${day}(st|nd|rd|th)?,? ${year}(\\D|$)`);
  return named.test(text);
}

export function statesFxFee(quote: string, bps: number): boolean {
  if (bps === 0) return /\bno\b|\bnone\b|(^|[^\d.])0\s*%|\$0(?!\d)/i.test(quote);
  return statesNumber(quote, bps / 100);
}

type OfferTier = { points: number | null; free_nights?: { count: number } | null; spend_minor: number };

const NIGHT_WORDS = ["a", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

// The quote names free nights and their count: "4 free nights", "two Free Night Awards", "a Free Night Reward".
export function statesNights(quote: string, count: number): boolean {
  if (!/free\s+night/i.test(quote)) return false;
  if (count === 1) return !/(^|[^\d.,])([2-9]|\d{2,})\s+(?:[a-z]+\s+){0,2}?free\s+nights?/i.test(quote);
  const word = NIGHT_WORDS[count - 1];
  return new RegExp(`(^|[^\\d.,-])(${count}${word ? `|${word}` : ""})\\s+(?:[a-z]+\\s+){0,2}?free\\s+nights?`, "i").test(quote);
}

export function verifyQuotes(extracted: ExtractedCard, pageText: string): { extracted: ExtractedCard; dropped: string[]; rejected: Rejected[] } {
  const page = compactForMatch(pageText);
  const onPage = (quote: string | null): quote is string =>
    quote !== null && quote.trim() !== "" && page.includes(compactForMatch(quote));
  const withContext = (quote: string): string => {
    const compact = compactForMatch(quote);
    const at = page.indexOf(compact);
    return at < 0 ? quote : page.slice(Math.max(0, at - CONTEXT_CHARS), at + compact.length);
  };
  const result = structuredClone(extracted);
  const dropped: string[] = [];
  const rejected: Rejected[] = [];
  const check = (field: string, quote: string | null, ok: boolean, clear: () => void) => {
    if (ok) return;
    clear();
    dropped.push(field);
    rejected.push({ field, quote });
  };

  const { name, network, annual_fee: fee, fx_fee_bps: fx, public_offer: offer } = result;
  if (name.value !== null) {
    const value = name.value;
    check("name", name.quote, onPage(name.quote) && compactForMatch(name.quote.replace(TRADEMARKS, "")).includes(compactForMatch(value.replace(TRADEMARKS, ""))), () => (name.value = null));
  }
  if (network.value !== null) {
    const words = NETWORK_WORDS[network.value];
    check("network", network.quote, onPage(network.quote) && words.test(network.quote), () => (network.value = null));
  }
  if (fee.value !== null) {
    const { amount_minor } = fee.value;
    check("annual_fee", fee.quote, onPage(fee.quote) && (statesNumber(fee.quote, amount_minor / 100) || statesNumber(fee.quote, amount_minor)), () => (fee.value = null));
  }
  if (fx.value !== null) {
    const bps = fx.value;
    check("fx_fee_bps", fx.quote, onPage(fx.quote) && statesFxFee(fx.quote, bps), () => (fx.value = null));
  }
  if (offer.value !== null) {
    const tiers = [offer.value, ...(offer.value.later_tiers ?? [])];
    const statesTier = (quote: string, tier: OfferTier) => {
      const statesPoints = tier.points === null || statesNumber(quote, tier.points, true) || statesNumberNearby(withContext(quote), tier.points, true);
      const hasNights = !tier.free_nights || (tier.free_nights.count >= 1 && statesNights(quote, tier.free_nights.count));
      const statesSpend = statesNumber(quote, tier.spend_minor / 100) || statesNumber(quote, tier.spend_minor);
      return (tier.points !== null || Boolean(tier.free_nights)) && statesPoints && hasNights && statesSpend;
    };
    check("public_offer", offer.quote, onPage(offer.quote) && tiers.every((tier) => statesTier(offer.quote as string, tier)), () => (offer.value = null));
  }
  if (offer.value !== null && offer.value.ends) {
    const ends = offer.value.ends;
    if (!(offer.quote && statesDate(offer.quote, ends))) {
      offer.value.ends = null;
      dropped.push("public_offer.ends");
      rejected.push({ field: "public_offer.ends", quote: offer.quote });
    }
  }
  result.earn = result.earn.filter((rate) => {
    if (onPage(rate.quote) && (statesNumber(rate.quote, rate.points) || statesNumberNearby(withContext(rate.quote), rate.points))) return true;
    dropped.push(`earn:${rate.label}`);
    rejected.push({ field: `earn:${rate.label}`, quote: rate.quote });
    return false;
  });
  return { extracted: result, dropped, rejected };
}
