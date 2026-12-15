import type { Board } from "../model/board.js";
import type { FilterKey } from "../model/changes.js";
import type { EventKind } from "../model/events.js";
import type { SeriesPoint, Standing } from "../model/standing.js";
import type { CardStatus, CardView } from "../model/view.js";
import { date, daysUntil, inDays, plural, points, pointsShort } from "./format.js";

const FRESH_DAYS = 14;

export const VARIES = "(varies by applicant)";

const NETWORKS: Record<string, string> = {
  visa: "Visa",
  mastercard: "Mastercard",
  amex: "American Express",
  discover: "Discover",
  jcb: "JCB",
  diners: "Diners Club",
};

const STATUSES: Record<CardStatus, string | null> = {
  active: null,
  "closed-to-new": "Closed to new applicants",
  "product-change-only": "Product change only",
  discontinued: "Discontinued",
};

const CHANNELS: Record<string, string> = {
  any: "Anywhere",
  direct: "Booked direct",
  portal: "Issuer's travel portal",
};

const SOURCE_KINDS: Record<string, string> = {
  "official-page": "Official page",
  terms: "Terms",
  "cfpb-agreement": "CFPB card agreement",
  "press-release": "Press release",
  "program-announcement": "Program announcement",
  blog: "Blog",
  forum: "Forum",
};

const EVENT_KINDS: Record<EventKind, string> = {
  offer: "Offer",
  fee: "Fee",
  earn: "Earn",
  partner: "Partner",
  chart: "Chart",
  other: "Terms",
};

const FILTERS: Record<FilterKey, string> = {
  offers: "Offers",
  fees: "Fees",
  earn: "Earn",
  partners: "Partners & charts",
  other: "Other",
};

export function eventKindText(kind: EventKind): string {
  return EVENT_KINDS[kind];
}

export function filterText(key: FilterKey): string {
  return FILTERS[key];
}

export function whenText(item: { exact: boolean; start: string; end: string }): string {
  return item.exact ? `on ${date(item.end)}` : `between ${date(item.start)} and ${date(item.end)}`;
}

export function networkName(network: string | null): string {
  if (network === null) return "Not recorded";
  return NETWORKS[network] ?? network;
}

export function onlyCardsLead(): string {
  return "Of the cards we track, only ";
}

export function cardRuleUnrecorded(): string {
  return "Which cards can transfer: not recorded";
}

export function statusText(status: CardStatus): string | null {
  return STATUSES[status];
}

export function fxText(bps: number | null): string {
  if (bps === null) return "Not recorded";
  if (bps === 0) return "None";
  return `${bps / 100}%`;
}

export function channelText(channel: string): string {
  return CHANNELS[channel] ?? channel;
}

export function sourceKindText(kind: string): string {
  return SOURCE_KINDS[kind] ?? kind;
}

export function standingBadge(standing: Standing): { tone: "signal" | "neutral"; text: string } | null {
  if (!standing) return null;
  if (standing.kind === "highest") return { tone: "signal", text: `Highest of ${standing.count} offers since ${standing.since.slice(0, 4)}` };
  if (standing.kind === "above-usual") return { tone: "signal", text: `Above the usual ${pointsShort(standing.usual)}` };
  if (standing.kind === "below-usual") return { tone: "neutral", text: `Below the usual ${pointsShort(standing.usual)}` };
  return null;
}

export function offerAmount(offer: { points: number | null; upTo: boolean; extras: string[] }): string {
  if (offer.points === null) return offer.extras.join(" + ") || "Not recorded";
  return `${offer.upTo ? "Up to " : ""}${points(offer.points)}`;
}

export function offerUnit(offer: { upTo: boolean; extras: string[] }): string {
  const unit = ["points", ...offer.extras].join(" + ");
  return offer.upTo ? `${unit} ${VARIES}` : unit;
}

export function offerReading(v: CardView): { value: string; sub: string | undefined; current: boolean } {
  const { offer } = v;
  if (statusText(v.status)) return { value: "None", sub: "Not open to new applicants", current: false };
  if (v.offerEnded) return { value: `Ended ${date(v.offerEnded)}`, sub: "Not rechecked since", current: false };
  if (!offer) return { value: "None recorded", sub: "No public offer recorded", current: false };
  const value = offerAmount({ points: offer.points, upTo: offer.upTo || offer.tiers.length > 1, extras: offer.extras });
  return { value, sub: offer.points === null ? undefined : offerUnit(offer), current: true };
}

const upToPrefix = (p: { upTo: boolean }) => (p.upTo ? "up to " : "");

export function seriesPoints(p: { points: number | null; upTo: boolean; extras?: string[]; unknown?: true }): string {
  if (p.unknown) return "Not known";
  const parts = [...(p.points !== null ? [`${points(p.points)} points`] : []), ...(p.extras ?? [])];
  return `${upToPrefix(p)}${parts.join(" + ")}`;
}

export function seriesShort(p: { points: number; upTo: boolean }): string {
  return `${upToPrefix(p)}${pointsShort(p.points)}`;
}

export function freshTone(verified: string, today: string): "good" | "warn" {
  return daysUntil(verified, today) <= FRESH_DAYS ? "good" : "warn";
}

export function countdownText(i: { exact: boolean; by: boolean; days: number }): string {
  if (i.exact) return inDays(i.days);
  return `${inDays(i.days)} ${i.by ? "at the latest" : "at the earliest"}`;
}

export function monthAnswer(m: { counts: Board["changesThisMonth"]; existing: number }, name: string, current: boolean): string {
  const when = current ? `So far in ${name}` : `In ${name}`;
  if (m.counts.total > 0) {
    const another = m.existing === 1
      ? " One more change, only for existing cardholders, took effect too."
      : m.existing > 1 ? ` Another ${m.existing} changes only for existing cardholders took effect too.` : "";
    return `${when}, ${plural(m.counts.total, "change")} took effect (${changesSplit(m.counts)}).${another}`;
  }
  if (m.existing > 0) return `${when}, ${plural(m.existing, "change")} only for existing cardholders took effect, and no other change is recorded.`;
  return `No change is recorded as taking effect in ${name}${current ? " so far" : ""}.`;
}

export function changesSplit(c: Board["changesThisMonth"]): string | null {
  const parts = [
    [c.offers, c.offers === 1 ? "offer" : "offers"],
    [c.fees, c.fees === 1 ? "fee" : "fees"],
    [c.earn, "earn"],
    [c.partnersAndCharts, c.partnersAndCharts === 1 ? "partner or chart" : "partners & charts"],
    [c.other, "other"],
  ] as const;
  const named = parts.filter(([n]) => n > 0).map(([n, word]) => `${n} ${word}`);
  return named.length > 0 ? named.join(" · ") : null;
}

export function atHighBadge(o: { points: number; upTo: boolean; standing: Standing }): { tone: "signal" | "neutral"; arrow: string; text: string } {
  const amount = `${o.upTo ? "up to " : ""}${pointsShort(o.points)}`;
  if (o.standing?.kind === "below-usual") return { tone: "neutral", arrow: "▼", text: `${amount} below usual` };
  if (o.standing?.kind === "above-usual") return { tone: "signal", arrow: "▲", text: `${amount} above usual` };
  return { tone: "signal", arrow: "▲", text: `${amount} high` };
}

export function seriesWhen(p: SeriesPoint, current: boolean): { text: string; window: string | null } {
  if (p.exact) return { text: `${current ? "Since" : "From"} ${date(p.start)}`, window: null };
  return { text: `In effect by ${date(p.end)}`, window: `started between ${date(p.start)} and ${date(p.end)}` };
}

const POOLING: Record<string, string> = {
  "own-cards": "Between your own cards",
  household: "Within a household",
  anyone: "With anyone",
  none: "Not allowed",
};

export function poolingText(pooling: string | null): string {
  return pooling === null ? "Not recorded" : (POOLING[pooling] ?? pooling);
}

const PRICING: Record<string, string> = { chart: "Published chart", dynamic: "Dynamic", unknown: "Not recorded", "no-own-table": "No table for its own flights recorded" };

export function pricingText(chart: { pricing: string } | null): string {
  return chart === null ? "No chart recorded" : (PRICING[chart.pricing] ?? chart.pricing);
}

export function minimumText(minimum: number | "none" | null): string {
  if (minimum === null) return "Not recorded";
  return minimum === "none" ? "None" : points(minimum);
}

export function memberTotal(count: number, complete: boolean): string {
  return complete ? String(count) : `At least ${count}`;
}

export function memberCount(count: number, complete: boolean, word: string): string {
  return complete ? plural(count, word) : `at least ${plural(count, word)}`;
}

export function noneOrUnrecorded<T>(value: T | "none" | null): T | string {
  return value === "none" ? "None" : value === null ? "Not recorded" : value;
}

export function cardCount(open: number, closed: number): string {
  if (closed === 0) return String(open);
  return open === 0 ? `${closed} closed` : `${open} + ${closed} closed`;
}
