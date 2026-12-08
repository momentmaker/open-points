import type { AwardChartState } from "../../src/awards.js";
import type { Airport } from "../../src/geo.js";
import { isValidFullDate } from "../../src/dates.js";
import { replay, type Timeline } from "../../src/replay.js";
import type { StructuredAsk } from "./ask.js";
import { alignZones, compareAwardRuns, compareHotelRuns, MEMBER_LISTS, unionZones } from "./compare.js";
import { chartSources, checkAwardPrices, checkDisagreements, checkHotelPrices, checkZones, type UnfoundPrice } from "./check.js";
import { describeUnit, extractAward, extractHotel, resolveUnit, toAwardState, toHotelState, type AwardExtraction, type ReadPage } from "./extract.js";
import type { CuratedZone } from "./sources.js";
import { chartTimeline } from "./records.js";
import { awardMarkdown, hotelMarkdown } from "./report.js";

export interface SkippedPage {
  url: string;
  reason: string;
}

function notices(input: { existing: Timeline | null; skipped: SkippedPage[]; today: string }, pricing: string, dates: { effective: string | null; effective_future: string | null }, dynamicCarriers: string[] = []): string[] {
  const before = input.existing ? (replay(input.existing, "new").state as { pricing?: string; dynamic_carriers?: string[] }) : undefined;
  const lines = before?.pricing === "chart" && pricing !== "chart" ? [`This replaces a fixed award chart with pricing ${pricing}; confirm the program really changed`] : [];
  for (const carrier of pricing === "chart" ? (before?.dynamic_carriers ?? []) : []) {
    if (!dynamicCarriers.includes(carrier)) lines.push(`${carrier} is no longer listed as priced dynamically; it will now be priced from the chart`);
  }
  if (dates.effective_future !== null && isValidFullDate(dates.effective_future) && dates.effective_future > input.today) lines.push(`A page announces a new chart from ${dates.effective_future}; rerun on or after that date`);
  if (dates.effective !== null && isValidFullDate(dates.effective) && dates.effective > input.today) lines.push(`The page's effective date ${dates.effective} is in the future; the record is dated today`);
  return [...lines, ...input.skipped.map((page) => `${page.url} could not be read: ${page.reason}`)];
}

function emptyZoneNotices(state: AwardChartState): string[] {
  return Object.entries(state.zones ?? {})
    .filter(([, zone]) => zone.countries.length + zone.regions.length + zone.airports_include.length === 0)
    .map(([slug]) => {
      const rows = (state.tables ?? []).flatMap((t) => t.rows).filter((r) => r.from === slug || r.to === slug).length;
      return `Zone ${slug} has no members; ${rows} ${rows === 1 ? "row" : "rows"} naming it can never match`;
    });
}

function staleSeasonNotices(state: AwardChartState, today: string): string[] {
  return Object.entries(state.seasons ?? {}).flatMap(([key, ranges]) => {
    if (ranges.some((r) => "recurring" in r)) return [];
    const last = ranges.map((r) => r.end).sort().at(-1);
    return last !== undefined && last < today ? [`Season ${key} ends ${last}, before today; the chart may be out of date`] : [];
  });
}

function wrappingSeasonNotices(state: AwardChartState): string[] {
  return Object.entries(state.seasons ?? {}).flatMap(([key, ranges]) =>
    ranges.filter((r) => "recurring" in r && r.end < r.start).map((r) => `Season ${key} wraps the year (${r.start} to ${r.end}); confirm the page means that, not a swapped range`),
  );
}

const usesKilometers = (x: AwardExtraction): boolean => x.distance_unit === "km" && x.tables.some((t) => t.rows.some((r) => r.distance_min !== null || r.distance_max !== null));

function applyCuratedZones(zones: NonNullable<AwardChartState["zones"]> | null, curated: Record<string, CuratedZone>, airports?: Map<string, Airport>): { zones: NonNullable<AwardChartState["zones"]> | null; notices: string[] } {
  const result = zones === null ? null : { ...zones };
  const notices: string[] = [];
  for (const [slug, zone] of Object.entries(curated)) {
    if (result === null || !(slug in result)) {
      notices.push(`Curated zone ${slug} is not in the extracted chart; ignored`);
      continue;
    }
    const lists = Object.fromEntries(MEMBER_LISTS.map((list) => [list, [...new Set(zone[list].map((code) => code.trim().toUpperCase()))].sort()])) as Record<(typeof MEMBER_LISTS)[number], string[]>;
    result[slug] = lists;
    if (airports && airports.size > 0) {
      const unknown = [...new Set([...lists.airports_include, ...lists.airports_exclude])].filter((code) => !airports.has(code));
      if (unknown.length > 0) notices.push(`Curated zone ${slug} names unknown airport(s) ${unknown.join(", ")}`);
    }
    notices.push(`Zone ${slug} uses curated members from ${zone.source}${zone.note ? `: ${zone.note}` : ""}`);
  }
  return { zones: result, notices };
}

export async function buildChart(input: {
  program: string;
  programName: string;
  kind: "award-chart" | "hotel-chart";
  pages: ReadPage[];
  ask: StructuredAsk;
  knownCarriers: Set<string>;
  airports?: Map<string, Airport>;
  existing: Timeline | null;
  skipped: SkippedPage[];
  today: string;
  runs?: number;
  curatedZones?: Record<string, CuratedZone>;
}): Promise<{ timeline: Timeline | null; markdown: string }> {
  const runs = input.runs ?? 1;
  const texts = input.pages.map((p) => p.text);
  const id = `global/${input.kind === "award-chart" ? "award-charts" : "hotel-charts"}/${input.program.slice(input.program.lastIndexOf("/") + 1)}`;
  if (input.kind === "award-chart") {
    const raw = await extractAward(input.ask, input.programName, input.today, input.pages);
    const requireUnit = (x: AwardExtraction): void => {
      if (resolveUnit(x) === null) throw new Error(`${input.programName}: the price unit is unclear (${describeUnit(x)}); check the pages`);
    };
    requireUnit(raw);
    const priced = checkAwardPrices(raw, texts);
    const firstZoned = checkZones(priced.extraction, texts);
    const convert = (extraction: AwardExtraction, unfound: UnfoundPrice[]) => toAwardState(extraction, input.program, input.knownCarriers, input.airports, unfound);
    let zoned = firstZoned;
    let runNotices: string[] = [];
    let dynamicFromRun2: string[] = [];
    if (runs >= 2) {
      const raw2 = await extractAward(input.ask, input.programName, input.today, input.pages);
      requireUnit(raw2);
      const priced2 = checkAwardPrices(raw2, texts);
      const zoned2 = checkZones(priced2.extraction, texts);
      const { aligned, notices: alignNotices } = alignZones(firstZoned.extraction, zoned2.extraction);
      const union = unionZones(firstZoned.extraction, aligned, new Set(Object.keys(input.curatedZones ?? {})));
      zoned = { ...firstZoned, extraction: union.extraction };
      const state2 = convert(aligned, priced2.unfound).state;
      runNotices = [...alignNotices, ...union.notices, ...compareAwardRuns(convert(firstZoned.extraction, priced.unfound).state, state2)];
      dynamicFromRun2 = state2.dynamic_carriers;
    }
    const converted = convert(zoned.extraction, priced.unfound);
    const onlyRun2 = dynamicFromRun2.filter((id) => !converted.state.dynamic_carriers.includes(id));
    converted.state = { ...converted.state, dynamic_carriers: [...new Set([...converted.state.dynamic_carriers, ...dynamicFromRun2])].sort() };
    runNotices = [...converted.carved, ...runNotices, ...onlyRun2.map((id) => `Run 2 also marks ${id} as priced dynamically; treated as dynamic`)];
    const { dropped } = converted;
    const curated = applyCuratedZones(converted.state.zones, input.curatedZones ?? {}, input.airports);
    const state = { ...converted.state, zones: curated.zones };
    runNotices = [...runNotices, ...curated.notices, ...emptyZoneNotices(state as AwardChartState), ...staleSeasonNotices(state as AwardChartState, input.today), ...wrappingSeasonNotices(state as AwardChartState), ...(usesKilometers(zoned.extraction) ? ["Distance bands converted from kilometers to miles"] : [])];
    if (state.pricing === "chart" && (state.tables ?? []).length === 0) throw new Error(`${input.programName}: no usable prices found on the pages`);
    const used = [...zoned.extraction.tables.flatMap((t) => t.rows.map((r) => r.page)), ...zoned.extraction.quotes.map((q) => q.page)];
    const sources = chartSources(used, zoned.extraction.quotes, input.pages, input.today);
    if (sources.length === 0) throw new Error(`${input.programName}: no page supports the chart; check the sources`);
    const findings = { notices: [...notices(input, state.pricing, raw, state.dynamic_carriers), ...runNotices], unfound: priced.unfound, removed: zoned.removed, dropped, disagreements: checkDisagreements(raw, texts) };
    return { timeline: chartTimeline({ kind: input.kind, id, existing: input.existing, state: state as never, sources, effective: raw.effective, today: input.today }), markdown: awardMarkdown(input.programName, input.pages, state, findings) };
  }
  const raw = await extractHotel(input.ask, input.programName, input.today, input.pages);
  const priced = checkHotelPrices(raw, texts);
  const { state, dropped } = toHotelState(priced.extraction, input.program);
  let runNotices: string[] = [];
  if (runs >= 2) {
    const raw2 = await extractHotel(input.ask, input.programName, input.today, input.pages);
    runNotices = compareHotelRuns(state, toHotelState(checkHotelPrices(raw2, texts).extraction, input.program).state);
  }
  if (state.pricing === "chart" && state.categories === null) throw new Error(`${input.programName}: no category prices found on the pages`);
  const used = [...priced.extraction.categories.map((c) => c.page), ...priced.extraction.quotes.map((q) => q.page)];
  const sources = chartSources(used, priced.extraction.quotes, input.pages, input.today);
  if (sources.length === 0) throw new Error(`${input.programName}: no page supports the chart; check the sources`);
  const findings = { notices: [...notices(input, state.pricing, raw), ...runNotices], unfound: priced.unfound, removed: [], dropped, disagreements: [] };
  return { timeline: chartTimeline({ kind: input.kind, id, existing: input.existing, state: state as never, sources, effective: raw.effective, today: input.today }), markdown: hotelMarkdown(input.programName, input.pages, state, findings) };
}
