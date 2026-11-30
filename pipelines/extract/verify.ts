import { normalizeForMatch } from "../text/text.js";
import type { ExtractedCard } from "./schema.js";

const QUOTED_FIELDS = ["name", "network", "annual_fee", "fx_fee_bps", "public_offer"] as const;

export function verifyQuotes(extracted: ExtractedCard, pageText: string): { extracted: ExtractedCard; dropped: string[] } {
  const page = normalizeForMatch(pageText);
  const onPage = (quote: string | null): boolean => quote !== null && quote.trim() !== "" && page.includes(normalizeForMatch(quote));
  const result = structuredClone(extracted);
  const dropped: string[] = [];

  for (const field of QUOTED_FIELDS) {
    const entry = result[field] as { value: unknown; quote: string | null };
    if (entry.value !== null && !onPage(entry.quote)) {
      entry.value = null;
      dropped.push(field);
    }
  }
  result.earn = result.earn.filter((rate) => {
    if (onPage(rate.quote)) return true;
    dropped.push(`earn:${rate.label}`);
    return false;
  });
  return { extracted: result, dropped };
}
