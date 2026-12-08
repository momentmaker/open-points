import { CABINS, type AwardChartState, type HotelChartState, type Table } from "../../src/awards.js";
import { isRestZone } from "../../src/geo.js";
import type { UnfoundPrice } from "./check.js";
import { areaLabel, type AwardExtraction, type ChartPage } from "./extract.js";

export interface ChartFindings {
  notices: string[];
  unfound: UnfoundPrice[];
  removed: { zone: string; country: string }[];
  dropped: string[];
  disagreements: AwardExtraction["disagreements"];
}

const n = (value: number): string => value.toLocaleString("en-US");
const cell = (value: number | string | null | undefined): string => (typeof value === "number" ? n(value) : value === "none" ? "none" : "—");

const unitLabel = (unit: AwardChartState["unit"]): string => (unit.kind === "points" ? "points" : unit.kind === "currency" ? unit.currency : unit.name);

function tableTitle(table: Table): string {
  const carriers = typeof table.carriers === "object" ? table.carriers.carriers.join(", ") : table.carriers === "own" ? "Own flights" : table.carriers === "partners" ? "Partners" : "All airlines";
  return `${carriers}, ${table.trip}${table.season ? `, ${table.season}` : ""}${table.distance_basis ? `, per ${table.distance_basis}` : ""}${table.within === undefined ? "" : `, within ${areaLabel(table.within)}`}${table.tier ? `, ${table.tier.name} (tier ${table.tier.rank})` : ""}`;
}

function zoneLines(zones: NonNullable<AwardChartState["zones"]>): string[] {
  return Object.entries(zones).map(([slug, z]) => {
    if (isRestZone(z)) return `- **${slug}**: everywhere else${z.except.length > 0 ? `, except ${z.except.join(", ")}` : ""}`;
    const parts = [[...z.countries, ...z.regions, ...z.airports_include].join(", ")];
    const not = [...z.regions_exclude, ...z.airports_exclude];
    if (not.length > 0) parts.push(`not ${not.join(", ")}`);
    return `- **${slug}**: ${parts.join("; ")}`;
  });
}

function findingsMarkdown(f: ChartFindings): string[] {
  const lines = [
    ...f.notices.map((notice) => `- ${notice}`),
    ...f.unfound.map((u) => `- ${n(u.price)} (${u.cabin}, ${u.where}) ${u.reason === "range-end" ? `is printed on page ${u.page} only as one end of a range` : `is not on page ${u.page}`}; left unknown`),
    ...f.removed.map((r) => `- ${r.country} removed from zone ${r.zone}: no page names it`),
    ...f.dropped.map((d) => `- ${d}`),
    ...f.disagreements.map((d) => `- ${d.from ?? "any"} → ${d.to ?? "any"} ${d.cabin}: page ${d.official_page} says ${n(d.official)}; page ${d.other_page} says ${n(d.other)} (official kept)`),
  ];
  return lines.length > 0 ? ["### Check these", "", ...lines, ""] : [];
}

const pagesMarkdown = (pages: ChartPage[]): string[] => ["### Sources", "", ...pages.map((p, i) => `- page ${i}: ${p.url} (${p.kind})`), ""];

export function awardMarkdown(programName: string, pages: ChartPage[], state: AwardChartState, findings: ChartFindings): string {
  const lines = [`## ${programName} award chart`, "", `Pricing: **${state.pricing}**. Unit: ${unitLabel(state.unit)}. One-ways: ${state.one_way ?? "not stated"}. Distance basis: ${state.distance_basis ?? "—"}. Surcharges: ${state.surcharges.default ?? "not stated"}.`, ""];
  if (state.dynamic_carriers.length > 0) lines.push(`Priced dynamically: ${state.dynamic_carriers.join(", ")}`, "");
  if (state.zones) lines.push("### Zones", "", ...zoneLines(state.zones), "");
  for (const table of state.tables ?? []) {
    lines.push(`### ${tableTitle(table)}`, "");
    if (table.zones) lines.push("Zones for this table:", "", ...zoneLines(table.zones), "");
    lines.push("| From | To | Miles | Economy | Premium | Business | First |", "|---|---|---|---|---|---|---|");
    for (const row of table.rows) {
      const band = row.distance ? (row.distance.max === null ? `${n(row.distance.min)}+` : `${n(row.distance.min)}–${n(row.distance.max)}`) : "any";
      lines.push(`| ${row.from ?? "any"} | ${row.to ?? "any"}${row.symmetric ? "" : " (one way)"} | ${band} | ${CABINS.map((c) => cell(row.prices[c])).join(" | ")} |`);
    }
    lines.push("");
  }
  if (state.dynamic) lines.push(`Dynamic floor: ${CABINS.map((c) => `${c} ${cell(state.dynamic?.floor?.[c])}`).join(", ")}. Cap: ${CABINS.map((c) => `${c} ${cell(state.dynamic?.cap?.[c])}`).join(", ")}.`, "");
  return [...lines, ...findingsMarkdown(findings), ...pagesMarkdown(pages)].join("\n");
}

export function hotelMarkdown(programName: string, pages: ChartPage[], state: HotelChartState, findings: ChartFindings): string {
  const lines = [`## ${programName} award chart`, "", `Pricing: **${state.pricing}**.`, ""];
  if (state.categories) {
    const seasons = [...new Set(Object.values(state.categories).flatMap((c) => Object.keys(c)))].sort();
    lines.push(`| Category | ${seasons.join(" | ")} |`, `|---|${seasons.map(() => "---").join("|")}|`);
    for (const [category, prices] of Object.entries(state.categories)) lines.push(`| ${category} | ${seasons.map((s) => cell(prices[s])).join(" | ")} |`);
    lines.push("");
  }
  if (state.dynamic) lines.push(`Dynamic: ${cell(state.dynamic.floor)} to ${cell(state.dynamic.cap)} points a night.`, "");
  return [...lines, ...findingsMarkdown(findings), ...pagesMarkdown(pages)].join("\n");
}
