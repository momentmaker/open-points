import type { AllianceView } from "../model/alliance.js";
import type { CarrierView } from "../model/carrier.js";
import { zonesText, type AwardChartView, type HotelChartView } from "../model/chart.js";
import type { IssuerView } from "../model/issuer.js";
import { EXISTING } from "../model/listable.js";
import { groupCount, type TransferMatrix } from "../model/matrix.js";
import { displayName } from "../model/names.js";
import type { ProgramView } from "../model/program.js";
import { withArticle } from "../model/summary.js";
import type { CardOffer, CardView } from "../model/view.js";
import { distributionJsonLd, releaseUrl, sqliteDownloadUrl, type Release } from "./distribution.js";
import { dateWindow, listText, money, plural, points } from "./format.js";
import { memberCount, VARIES } from "./labels.js";

const TEXT_MAX = 160;

const CLOSED_TITLE: Partial<Record<CardView["status"], string>> = {
  "closed-to-new": "closed to new applicants",
  "product-change-only": "product changes only",
  discontinued: "discontinued",
};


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

export const DANGLING = new Set(["and", "or", "after", "with", "for", "of", "to", "in", "by", "a", "an", "the", "as", "at", "on", "from", "than", "plus", "its", "up", "we've", "above", "below", "usual"]);

const QUALIFIER_CLAUSE = /, (the (highest|lowest|usual)|above|below)\b[^,]*$/i;
const ABBREVIATION_END = /(?<!\b[A-Z])(?<!\b(?:Inc|No|Co|e\.g|i\.e))[.!?](?=\s)/g;

function endsSentence(text: string): boolean {
  const ends = [...`${text} `.matchAll(ABBREVIATION_END)];
  return ends.at(-1)?.index === text.length - 1;
}

function dropTrailingFragment(text: string): string {
  let kept = text;
  for (;;) {
    if (endsSentence(kept)) return kept;
    const open = kept.lastIndexOf("(");
    const unclosed = open >= 0 && open > kept.lastIndexOf(")");
    const next = unclosed
      ? kept.slice(0, open)
      : kept.replace(QUALIFIER_CLAUSE, "").replace(/\s+\S*$/, (tail) => {
        const last = tail.trim().replace(/[,;:.]+$/, "");
        return /\d$|%$/.test(last) || DANGLING.has(last.toLowerCase()) ? "" : tail;
      });
    if (endsSentence(next.trimEnd())) return next.trimEnd();
    const trimmed = next.replace(/[\s,;:.]+$/, "");
    if (trimmed === kept || trimmed === "" || !/\s/.test(trimmed)) return trimmed === "" ? kept : trimmed;
    kept = trimmed;
  }
}

export function clipped(text: string, atSentence = true): string {
  if (text.length <= TEXT_MAX) return text;
  const room = text.slice(0, TEXT_MAX + 1);
  const sentenceEnd = Math.max(...[...room.matchAll(ABBREVIATION_END)].map((m) => m.index), -1);
  if (atSentence && sentenceEnd > 0) return room.slice(0, sentenceEnd + 1);
  const fitting = text.slice(0, TEXT_MAX);
  const space = fitting.lastIndexOf(" ");
  if (space <= 0) return `${fitting.slice(0, TEXT_MAX - 1)}…`;
  const cut = dropTrailingFragment(fitting.slice(0, space));
  return endsSentence(cut) ? cut : `${cut}…`;
}

function nonEmpty(text: string, what: string): string {
  if (text.trim() === "") throw new Error(`${what} is empty`);
  return text;
}

export function entityTitle(name: string, facts: string[]): string {
  nonEmpty(name, "An entity title's name");
  for (let n = facts.length; n > 0; n--) {
    const title = `${name}: ${facts.slice(0, n).join(", ")}`;
    if (title.length <= TEXT_MAX) return title;
  }
  return clipped(name);
}

export function entityDescription(summary: string): string {
  return clipped(nonEmpty(summary, "An entity description's summary"));
}

export function monthDescription(answer: string, firstChange: string | null): string {
  if (firstChange === null) return entityDescription(answer);
  const suffix = firstChange.endsWith(EXISTING) ? EXISTING : "";
  const phrases = firstChange.slice(0, firstChange.length - suffix.length).split("; ");
  for (let n = phrases.length; n > 0; n--) {
    const more = n < phrases.length ? "; and more" : "";
    const text = `${answer} ${phrases.slice(0, n).join("; ")}${suffix}${more}.`;
    if (text.length <= TEXT_MAX) return text;
  }
  return entityDescription(answer);
}

export function cardTitle(v: CardView): string {
  return entityTitle(displayName(v.issuerName, v.name), [feeTitle(v.fee.cents), offerTitle(v)].filter((fact): fact is string => fact !== null));
}

export function cardDescription(v: CardView): string {
  const description = entityDescription(v.summary);
  const fee = feeText(v.fee.cents);
  if (fee === null || description.includes(fee) || !v.summary.includes(fee)) return description;
  const byWord = clipped(v.summary, false);
  if (byWord.includes(fee)) return byWord;
  const title = cardTitle(v);
  return title.includes(fee) ? title : description;
}

function feeText(cents: number | null): string | null {
  if (cents === null) return null;
  return cents === 0 ? "no annual fee" : money(cents);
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

function withoutUndefined<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, value]) => value !== undefined)) as T;
}

function feeSpecification(fee: CardView["fee"]): string | undefined {
  if (fee.cents === null) return undefined;
  return `Annual fee ${money(fee.cents)}${fee.firstYearWaived ? ", first year waived" : ""}`;
}

export function webPageJsonLd(name: string, url: string, description: string, dateModified: string, mainEntity?: { "@id": string }): object {
  const page = { "@type": "WebPage", "@id": url, url, name, description, dateModified };
  if (!mainEntity) return { "@context": "https://schema.org", ...page };
  return { "@context": "https://schema.org", "@graph": [{ ...page, mainEntity: { "@id": mainEntity["@id"] } }, mainEntity] };
}

export function cardJsonLd(v: CardView, url: string): object {
  const description = v.offer ? offerDescription(v.offer) : "";
  const card = withoutUndefined({
    "@type": "CreditCard",
    "@id": `${url}#card`,
    name: displayName(v.issuerName, v.name),
    url,
    provider: { "@type": "BankOrCreditUnion", name: v.issuerName },
    feesAndCommissionsSpecification: feeSpecification(v.fee),
    offers: description ? { "@type": "Offer", description } : undefined,
  });
  return webPageJsonLd(cardTitle(v), url, cardDescription(v), v.lastChanged, card);
}

export function programTitle(v: ProgramView): string {
  const counted = (n: number, text: string) => (n > 0 ? [`${text} ${plural(n, "program")}`] : []);
  const from = counted(v.transfersIn.length, "points from");
  const to = counted(v.transfersOut.length, "transfers to");
  const cards = v.earnedBy.length + v.earnedByClosed.length;
  if (v.type === "bank") return entityTitle(v.name, ["bank program", ...to, ...(cards > 0 ? [`earned by ${plural(cards, "card")}`] : [])]);
  if (v.operator) return entityTitle(v.name, [v.operator.name, ...(v.alliance ? [v.alliance.name] : []), ...from, ...to]);
  return entityTitle(v.name, [`${v.type} program`, ...from, ...to]);
}

export function programJsonLd(v: ProgramView, url: string): object {
  const membership = withoutUndefined({
    "@type": "ProgramMembership",
    "@id": `${url}#program`,
    programName: v.name,
    url,
    hostingOrganization: v.operator ? { "@type": "Airline", name: v.operator.name } : undefined,
  });
  return webPageJsonLd(programTitle(v), url, entityDescription(v.summary), v.basics.lastChanged, membership);
}

export function carrierTitle(v: CarrierView): string {
  const books = v.bookableBy.length > 0 ? `bookable with ${plural(v.bookableBy.length, "program")}` : "no program recorded to book it";
  return entityTitle(v.name, [v.iata, ...(v.alliance ? [v.alliance.name] : []), books]);
}

export function carrierJsonLd(v: CarrierView, url: string): object {
  const airline = { "@type": "Airline", "@id": `${url}#airline`, name: v.name, iataCode: v.iata, url };
  return webPageJsonLd(carrierTitle(v), url, entityDescription(v.summary), v.basics.lastChanged, airline);
}

export function allianceTitle(v: AllianceView): string {
  return entityTitle(v.name, [memberCount(v.members.length, v.complete, "member airline"), plural(v.programs.length, "program")]);
}

export function issuerTitle(v: IssuerView): string {
  return entityTitle(v.name, [plural(v.cards.length + v.closed.length, "card"), plural(v.programs.length, "points program")]);
}

const PRICED_OTHERWISE: Record<string, string> = { dynamic: "priced dynamically, no published chart", unknown: "pricing not recorded" };

export function awardChartTitle(v: AwardChartView): string {
  if (v.pricing !== "chart") return entityTitle(v.name, [PRICED_OTHERWISE[v.pricing]]);
  const dynamic = v.dynamicCarriers.length > 0 ? [`${plural(v.dynamicCarriers.length, "airline")} priced dynamically`] : [];
  return entityTitle(v.name, [plural(v.tables.length, "price table"), zonesText(v), ...dynamic]);
}

export function hotelChartTitle(v: HotelChartView): string {
  if (v.pricing !== "chart") return entityTitle(v.name, [PRICED_OTHERWISE[v.pricing]]);
  return entityTitle(v.name, [plural(v.categories.length, "category", "categories"), plural(v.levels.length, "price level")]);
}

export function chartJsonLd(title: string, url: string, description: string, dateModified: string, program: { name: string; url: string }): object {
  const about = { "@type": "ProgramMembership", "@id": `${program.url}#program`, programName: program.name, url: program.url };
  return { "@context": "https://schema.org", "@type": "WebPage", "@id": url, url, name: title, description, dateModified, about };
}

const banksText = (m: TransferMatrix) => plural(m.rows.length, "bank currency", "bank currencies");

export function matrixTitle(m: TransferMatrix): string {
  return entityTitle("Transfer partners", [banksText(m), plural(m.columns.length, "partner program")]);
}

export function matrixDescription(m: TransferMatrix): string {
  return entityDescription(`Transfer ratios from ${banksText(m)} to ${listText(m.groups.map(groupCount))}, with card limits, per-card ratios and fees.`);
}

export function changesTitle(shown: number, newest: { exact: boolean; start: string; end: string } | null): string {
  if (!newest) return entityTitle("Changes", ["none recorded yet"]);
  return entityTitle("Changes", [`the latest ${shown}`, `newest ${dateWindow(newest.start, newest.end)}`]);
}

export function breadcrumbJsonLd(items: { name: string; url: string }[]): object {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, i) => ({ "@type": "ListItem", position: i + 1, name: item.name, item: item.url })),
  };
}

export function datasetJsonLd(dateModified: string, cards: number, release: Release | null = null): object {
  const sqlite = release
    ? [{ "@type": "DataDownload", name: "open-points.sqlite", url: releaseUrl(release), encodingFormat: "application/vnd.sqlite3", contentUrl: sqliteDownloadUrl(release) }]
    : [];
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
    ...(release ? { version: release.version } : {}),
    distribution: [...distributionJsonLd(), ...sqlite],
  };
}
