import { displayName } from "../model/names.js";
import { withArticle } from "../model/summary.js";
import type { CardOffer, CardView } from "../model/view.js";
import { money, points } from "./format.js";
import { VARIES } from "./labels.js";

const DESCRIPTION_MAX = 160;

const CLOSED_TITLE: Partial<Record<CardView["status"], string>> = {
  "closed-to-new": "closed to new applicants",
  "product-change-only": "product changes only",
  discontinued: "discontinued",
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function feeTitle(cents: number | null): string {
  if (cents === null) return "fee not recorded";
  if (cents === 0) return "no annual fee";
  return `${money(cents)} fee`;
}

function offerTitle(v: CardView): string | null {
  const closed = CLOSED_TITLE[v.status];
  if (closed) return closed;
  if (v.offerEnded) return null;
  if (!v.offer) return "no public offer";
  if (v.offer.points === null) return "welcome offer";
  const upTo = v.offer.upTo || v.offer.tiers.length > 1 ? "up to " : "";
  return `${upTo}${points(v.offer.points)}-point offer`;
}

export function cardTitle(v: CardView): string {
  return `${displayName(v.issuerName, v.name)}: ${[feeTitle(v.fee.cents), offerTitle(v)].filter(Boolean).join(", ")}`;
}

export function cardDescription(v: CardView): string {
  if (v.summary.length <= DESCRIPTION_MAX) return v.summary;
  const room = v.summary.slice(0, DESCRIPTION_MAX);
  const cut = room.slice(0, room.lastIndexOf(" ")).replace(/[,;:.]+$/, "");
  return `${cut}…`;
}

export function spendText(spendCents: number | null, months: number | null): string | null {
  if (spendCents === null || months === null) return null;
  return `${money(spendCents)} in ${plural(months, "month")}`;
}

const pointsPhrase = (n: number, upTo: boolean) => (upTo ? `Up to ${points(n)} points ${VARIES}` : `${points(n)} points`);

function offerDescription(offer: CardOffer): string {
  const extras = offer.extras.map(withArticle).join(" and ");
  if (offer.tiers.length > 1) {
    const tiers = offer.tiers.map((t) => [t.points === null ? null : points(t.points), spendText(t.spendCents, t.months)].filter(Boolean).join(" after "));
    const head = offer.points === null ? "Welcome offer" : `Up to ${points(offer.points)} points${offer.upTo ? ` ${VARIES}` : ""}`;
    return `${head}${extras ? ` plus ${extras}` : ""}: ${tiers.join("; ")}`;
  }
  const what = offer.points === null ? extras : `${pointsPhrase(offer.points, offer.upTo)}${extras ? ` plus ${extras}` : ""}`;
  const spend = spendText(offer.spendCents, offer.months);
  return spend ? `${what} after ${spend}` : what;
}

function withoutUndefined(o: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(o).filter(([, value]) => value !== undefined));
}

function feeSpecification(fee: CardView["fee"]): string | undefined {
  if (fee.cents === null) return undefined;
  return `Annual fee ${money(fee.cents)}${fee.firstYearWaived ? ", first year waived" : ""}`;
}

export function cardJsonLd(v: CardView, url: string): object {
  const cardId = `${url}#card`;
  const description = v.offer ? offerDescription(v.offer) : "";
  const card = withoutUndefined({
    "@type": "CreditCard",
    "@id": cardId,
    name: displayName(v.issuerName, v.name),
    url,
    provider: { "@type": "BankOrCreditUnion", name: v.issuerName },
    feesAndCommissionsSpecification: feeSpecification(v.fee),
    offers: description ? { "@type": "Offer", description } : undefined,
  });
  const page = {
    "@type": "WebPage",
    "@id": url,
    url,
    name: cardTitle(v),
    description: cardDescription(v),
    dateModified: v.lastChanged,
    mainEntity: { "@id": cardId },
  };
  return { "@context": "https://schema.org", "@graph": [page, card] };
}

export function breadcrumbJsonLd(items: { name: string; url: string }[]): object {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, i) => ({ "@type": "ListItem", position: i + 1, name: item.name, item: item.url })),
  };
}

export function datasetJsonLd(dateModified: string, cards: number): object {
  return {
    "@context": "https://schema.org",
    "@type": "Dataset",
    name: "open-points",
    description: `An open dataset of ${cards} travel credit cards, points programs, transfer partners, airline alliances and award charts, with the dated history of every change.`,
    url: "https://op.iexj.com/",
    license: "https://opendatacommons.org/licenses/odbl/1-0/",
    creator: { "@type": "Organization", name: "iexj", url: "https://iexj.com" },
    isAccessibleForFree: true,
    dateModified,
    distribution: [{ "@type": "DataDownload", encodingFormat: "application/zip", contentUrl: "https://github.com/momentmaker/open-points/archive/refs/heads/main.zip" }],
  };
}
