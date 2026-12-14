import { date, money, plural, points, pointsShort } from "../lib/format.js";
import { VARIES } from "../lib/labels.js";
import { displayName } from "./names.js";
import type { CardView } from "./view.js";

function article(phrase: string): "a" | "an" {
  const number = /^\$?(\d+)/.exec(phrase);
  if (number) return number[1].startsWith("8") || number[1] === "11" || number[1] === "18" ? "an" : "a";
  return /^[aeiou]/i.test(phrase) ? "an" : "a";
}

export const withArticle = (phrase: string) => `${article(phrase)} ${phrase}`;

const STATUS_FIRST: Partial<Record<CardView["status"], string>> = {
  "closed-to-new": "is closed to new applicants",
  "product-change-only": "is open only to product changes",
  discontinued: "is discontinued",
};

function feeClause(fee: CardView["fee"]): string {
  if (fee.cents === null) return "an annual fee we haven't recorded";
  if (fee.cents === 0) return "no annual fee";
  const waived = fee.firstYearWaived ? " (waived the first year)" : "";
  return `${withArticle(money(fee.cents))} annual fee${waived}`;
}

// "4 free nights" already says how many; "Free Night Reward" needs "a".
const COUNTED = /^(\d|(two|three|four|five|six|seven|eight|nine|ten)\b)/i;
const extraWithArticle = (extra: string) => (COUNTED.test(extra) ? extra : withArticle(extra));

function offerClause(offer: CardView["offer"], offerEnded: string | null): string {
  if (offerEnded) return `; its last recorded welcome offer ended ${date(offerEnded)}`;
  if (!offer) return " and no public welcome offer recorded";
  const extras = offer.extras.map(extraWithArticle).join(" and ");
  let text: string;
  if (offer.points === null) {
    text = extras ? ` and a welcome offer of ${extras}` : " and a welcome offer";
    if (offer.tiers.length > 1) text += ` across ${offer.tiers.length} spend tiers`;
  }
  else if (offer.upTo || offer.tiers.length > 1) {
    text = ` and a welcome offer of up to ${points(offer.points)} points`;
    if (offer.upTo) text += ` ${VARIES}`;
    if (offer.tiers.length > 1) text += ` across ${offer.tiers.length} spend tiers`;
  } else text = ` and ${withArticle(points(offer.points))}-point welcome offer`;
  if (offer.spendCents !== null && offer.months !== null) text += ` after ${money(offer.spendCents)} in ${plural(offer.months, "month")}`;
  if (offer.points !== null && extras) text += ` plus ${extras}`;
  if (offer.ends) text += `, which ends ${date(offer.ends)}`;
  return text;
}

function standingClause(s: CardView["standing"]): string {
  if (!s) return "";
  if (s.kind === "highest") return `, the highest of ${s.count} offers we've recorded since ${date(s.since)}`;
  if (s.kind === "above-usual") return `, above the usual ${pointsShort(s.usual)}`;
  if (s.kind === "below-usual") return `, below the usual ${pointsShort(s.usual)}`;
  return "";
}

const definite = (name: string, article: "the" | "The") => (/^The\s/.test(name) ? name : `${article} ${name}`);

export function summarize(view: Omit<CardView, "summary">, today: string): string {
  const name = displayName(view.issuerName, view.name);
  const status = STATUS_FIRST[view.status];
  const first = status ? `${definite(name, "The")} ${status}. ` : "";
  const offer = status ? "" : `${offerClause(view.offer, view.offerEnded)}${standingClause(view.standing)}`;
  const terms = `As of ${date(today)}, ${definite(name, "the")} has ${feeClause(view.fee)}${offer}.`;
  const reach = view.transfers.length > 0 ? `, which transfer to ${plural(view.transfers.length, "program")}` : "";
  return `${first}${terms} Its points are ${view.programName}${reach}.`;
}
