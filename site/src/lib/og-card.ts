import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { zonesText, type AwardChartView, type HotelChartView } from "../model/chart.js";
import { displayName } from "../model/names.js";
import { entityPath } from "../model/paths.js";
import type { ProgramView } from "../model/program.js";
import type { CardView } from "../model/view.js";
import { date, money, plural } from "./format.js";
import { offerReading, pricingText, standingBadge } from "./labels.js";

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
  const { value, sub, current } = offerReading(v);
  if (current) return [[value, sub].filter(Boolean).join(" "), ...(v.offer?.ends ? [`Ends ${date(v.offer.ends)}`] : [])];
  const reading = `Welcome offer: ${value}`;
  return sub ? [reading, sub] : [reading];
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
  return ogPath(path) === "/og/site.png" ? "open-points: an open dataset of travel cards, points programs and award charts" : `Preview of ${pageTitle}`;
}

export function ogHash(card: OgCard, rendererVersion: string): string {
  return createHash("sha256").update(JSON.stringify(card)).update("\0").update(rendererVersion).digest("hex");
}

export type OgManifest = Record<string, string>;

export const OG_MANIFEST = "manifest.json";

export function ogVersion(hash: string): string {
  return hash.slice(0, 8);
}

export function ogImageUrl(path: string, manifest: OgManifest): string {
  const image = ogPath(path);
  const version = manifest[image];
  if (!version) throw new Error(`The preview image manifest has no version for ${image}; the og step must run before the build`);
  return `${image}?v=${version}`;
}

const manifests = new Map<string, OgManifest>();

export function readOgManifest(file: string): OgManifest {
  const cached = manifests.get(file);
  if (cached) return cached;
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    throw new Error(`${file} is missing; the og step (tsx scripts/og.ts) writes it before the build`);
  }
  const manifest = JSON.parse(text) as OgManifest;
  manifests.set(file, manifest);
  return manifest;
}
