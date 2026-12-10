import { createHash } from "node:crypto";
import { zonesText, type AwardChartView, type HotelChartView } from "../model/chart.js";
import { displayName } from "../model/names.js";
import { entityPath } from "../model/paths.js";
import type { ProgramView } from "../model/program.js";
import type { CardView } from "../model/view.js";
import { date, money, plural } from "./format.js";
import { offerAmount, offerUnit, pricingText, standingBadge, statusText } from "./labels.js";

export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;

export interface OgCard {
  kind: "card" | "program" | "chart" | "site";
  title: string;
  eyebrow: string;
  lines: string[];
  badge: string | null;
  path: string;
}

const PROGRAM_KINDS: Record<string, string> = { bank: "Bank program", airline: "Airline program", hotel: "Hotel program", retail: "Retail program" };

function offerLines(v: CardView): string[] {
  const closed = statusText(v.status);
  if (closed) return [closed];
  if (v.offerEnded) return ["No current public offer", `Last offer ended ${date(v.offerEnded)}`];
  const { offer } = v;
  if (!offer) return ["No current public offer"];
  const tiered = offer.tiers.length > 1;
  const amount = offerAmount({ points: offer.points, upTo: offer.upTo || tiered, extras: offer.extras });
  const text = offer.points === null ? amount : `${amount} ${offerUnit(offer)}`;
  return [text, ...(offer.ends ? [`Ends ${date(offer.ends)}`] : [])];
}

export function cardOg(v: CardView): OgCard {
  const upTo = v.offer?.upTo ?? false;
  return {
    kind: "card",
    title: displayName(v.issuerName, v.name),
    eyebrow: v.issuerName,
    lines: [`Annual fee ${money(v.fee.cents)}`, ...offerLines(v)],
    badge: upTo ? null : (standingBadge(v.standing)?.text ?? null),
    path: entityPath(v.id),
  };
}

function bookLine(book: NonNullable<ProgramView["bookable"]>, operator: ProgramView["operator"]): string {
  const count = (operator ? 1 : 0) + book.allianceAirlines.length + (book.partners?.length ?? 0);
  return `Books ${plural(count, "airline")}${book.partners === null ? ", partners not recorded" : ""}`;
}

export function programOg(v: ProgramView): OgCard {
  const lines: string[] = [];
  if (v.type === "bank") {
    lines.push(`Earned by ${plural(v.earnedBy.length + v.earnedByClosed.length, "card")}`, `Transfers to ${plural(v.transfersOut.length, "program")}`);
  } else {
    lines.push(`Points from ${plural(v.transfersIn.length, "program")}`);
    if (v.bookable) lines.push(bookLine(v.bookable, v.operator));
    if (v.type === "airline" || v.type === "hotel") lines.push(`Award pricing: ${pricingText(v.chart)}`);
  }
  return { kind: "program", title: v.name, eyebrow: PROGRAM_KINDS[v.type] ?? "Program", lines, badge: null, path: v.basics.path };
}

export function chartOg(v: AwardChartView | HotelChartView): OgCard {
  const pricing = `Award pricing: ${pricingText(v)}`;
  if ("tables" in v) {
    const detail = v.pricing === "chart" ? [plural(v.tables.length, "price table"), zonesText(v)] : [];
    return { kind: "chart", title: v.name, eyebrow: "Award chart", lines: [pricing, ...detail], badge: null, path: v.basics.path };
  }
  const detail = v.pricing === "chart" ? [plural(v.categories.length, "category", "categories"), plural(v.levels.length, "price level")] : [];
  return { kind: "chart", title: v.name, eyebrow: "Hotel chart", lines: [pricing, ...detail], badge: null, path: v.basics.path };
}

export const SITE_OG: OgCard = {
  kind: "site",
  title: "open-points",
  eyebrow: "An open dataset",
  lines: ["Travel cards, points programs and award charts", "Transfer partners and alliances, with every change dated"],
  badge: null,
  path: "/",
};

const IMAGE_PREFIXES: [page: string, segments: number][] = [
  ["/cards/", 2],
  ["/programs/", 1],
  ["/charts/hotels/", 1],
  ["/charts/", 1],
];

export function ogPath(path: string): string {
  const match = IMAGE_PREFIXES.find(([prefix]) => path.startsWith(prefix));
  if (!match || !path.endsWith("/")) return "/og/site.png";
  const segments = path.slice(match[0].length, -1).split("/");
  if (segments.length !== match[1] || segments.some((s) => s === "")) return "/og/site.png";
  return `/og${path.slice(0, -1)}.png`;
}

export function ogAlt(path: string, pageTitle: string): string {
  return ogPath(path) === "/og/site.png" ? "open-points: an open dataset of travel cards, points programs and award charts" : pageTitle;
}

export function ogHash(card: OgCard, rendererVersion: string): string {
  return createHash("sha256").update(JSON.stringify(card)).update("\0").update(rendererVersion).digest("hex");
}
