import { statesFxFee, statesNumber } from "../extract/verify.js";
import { compactForMatch } from "../text/text.js";
import { QUOTE_LIMIT } from "../backfill/assemble.js";
import { dateIndices, flatten, statesDate } from "./dates.js";
import { isPrimaryKind, VALID_PATH, type ConfirmedLead, type Lead } from "./types.js";

const NEAR_CHARS = 300;

export type LeadCheck = { status: "confirmed"; lead: ConfirmedLead; near: boolean } | { status: "unconfirmed"; lead: Lead; reason: string };

function valueNearDate(pageText: string, lead: Lead): boolean {
  const flat = flatten(pageText);
  return dateIndices(flat, lead.date).some((i) => statesValue(flat.slice(Math.max(0, i - NEAR_CHARS), i + NEAR_CHARS), lead));
}

function statesValue(text: string, lead: Lead): boolean {
  const to = lead.to;
  if (lead.path === "/annual_fee") {
    return to.amount_minor !== null && (statesNumber(text, to.amount_minor / 100) || statesNumber(text, to.amount_minor));
  }
  if (lead.path === "/offers/public") return to.points !== null && statesNumber(text, to.points, true);
  if (lead.path === "/fx_fee_bps") return to.bps !== null && statesFxFee(text, to.bps);
  return to.points !== null && statesNumber(text, to.points);
}

export function checkLead(lead: Lead, pageText: string, categories?: readonly string[]): LeadCheck {
  if (!VALID_PATH.test(lead.path)) return { status: "unconfirmed", lead, reason: `the dataset doesn't track ${lead.path}` };
  if (categories && lead.path.startsWith("/earn/")) {
    const category = lead.path.slice("/earn/".length).replace(/-portal$/, "");
    if (!categories.includes(category)) return { status: "unconfirmed", lead, reason: `the dataset has no ${category} category` };
  }
  if (!statesValue(pageText, lead)) return { status: "unconfirmed", lead, reason: "the page doesn't state the new value" };
  if (!statesDate(pageText, lead.date)) return { status: "unconfirmed", lead, reason: "the page doesn't state the date" };
  const near = valueNearDate(pageText, lead);
  if (!isPrimaryKind(lead.source_kind)) return { status: "confirmed", lead: { ...lead, quote: null, near }, near };
  const quote = lead.quote;
  const quoted =
    quote !== null && quote.length <= QUOTE_LIMIT && compactForMatch(pageText).includes(compactForMatch(quote)) && statesValue(quote, lead);
  return { status: "confirmed", lead: quoted ? { ...lead, near } : { ...lead, source_kind: "blog", quote: null, near }, near };
}
