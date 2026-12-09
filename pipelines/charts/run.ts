import { SAME_COUNTRY, type AwardChartState, type Table } from "../../src/awards.js";
import { hasNoMembers, isRestZone, zoneSets, type Airport, type ListedZone, type Zone, type ZoneSet } from "../../src/geo.js";
import { canonicalize } from "../../src/canonical.js";
import { isValidFullDate } from "../../src/dates.js";
import { replay, type Timeline } from "../../src/replay.js";
import type { StructuredAsk } from "./ask.js";
import { alignZones, compareAwardRuns, compareHotelRuns, curatedZoneHome, MEMBER_LISTS, unionConnectionFlags, unionZones, type CuratedSlugs } from "./compare.js";
import { chartSources, checkAwardPrices, checkDisagreements, checkHotelPrices, checkZones, type UnfoundPrice } from "./check.js";
import { describeUnit, extractAward, extractHotel, inZoneMap, resolveUnit, tableLabel, toAwardState, toHotelState, type AwardExtraction, type ReadPage, type ZoneMapCurator } from "./extract.js";
import type { CuratedZone, CuratedZones } from "./sources.js";
import { chartTimeline } from "./records.js";
import { awardMarkdown, hotelMarkdown } from "./report.js";

export interface SkippedPage {
  url: string;
  reason: string;
  robots?: boolean;
}

function notices(input: { existing: Timeline | null; skipped: SkippedPage[]; today: string }, pricing: string, dates: { effective: string | null; effective_future: string | null }, dynamicCarriers: string[] = []): string[] {
  const before = input.existing ? (replay(input.existing, "new").state as { pricing?: string; dynamic_carriers?: string[] }) : undefined;
  const lines = before?.pricing === "chart" && pricing !== "chart" ? [`This replaces a fixed award chart with pricing ${pricing}; confirm the program really changed`] : [];
  for (const carrier of pricing === "chart" ? (before?.dynamic_carriers ?? []) : []) {
    if (!dynamicCarriers.includes(carrier)) lines.push(`${carrier} is no longer listed as priced dynamically; it will now be priced from the chart`);
  }
  if (dates.effective_future !== null && isValidFullDate(dates.effective_future) && dates.effective_future > input.today) lines.push(`A page announces a new chart from ${dates.effective_future}; rerun on or after that date`);
  if (dates.effective !== null && isValidFullDate(dates.effective) && dates.effective > input.today) lines.push(`The page's effective date ${dates.effective} is in the future; the record is dated today`);
  return [...lines, ...input.skipped.map((page) => (page.robots ? `${page.url} skipped: ${page.reason}` : `${page.url} could not be read: ${page.reason}`))];
}

const zoneSetsOf = (state: AwardChartState): ZoneSet[] => zoneSets(state.zones, state.tables ?? []);

const setTables = (set: ZoneSet, tables: Table[]): string => set.tables.map((t) => tableLabel(tables[t])).join(" and ");

const inTableMap = (set: ZoneSet, tables: Table[]): string => (set.owner === "chart" ? "" : ` in the zone map of ${setTables(set, tables)}`);

function emptyZoneNotices(state: AwardChartState): string[] {
  const tables = state.tables ?? [];
  return zoneSetsOf(state).flatMap((set) =>
    Object.entries(set.zones)
      .filter(([, zone]) => hasNoMembers(zone))
      .map(([slug]) => {
        const rows = set.tables.flatMap((t) => tables[t].rows).filter((r) => r.from === slug || r.to === slug).length;
        const limited = set.tables.filter((t) => tables[t].within === slug).length;
        const limitedTo = limited === 0 ? "" : ` and ${limited} ${limited === 1 ? "table" : "tables"} limited to it`;
        return `Zone ${slug}${inTableMap(set, tables)} has no members; ${rows} ${rows === 1 ? "row" : "rows"} naming it${limitedTo} can never match`;
      }),
  );
}

const withoutZones = (zones: Record<string, Zone>, slugs: string[]): Record<string, Zone> => Object.fromEntries(Object.entries(zones).filter(([slug]) => !slugs.includes(slug)));

// An empty named zone means the catch-all would take airports that zone should hold, at a guessed
// price, so the catch-all goes and trips there are unknown. A limited table can't be dropped safely
// (its area's trips would fall to the general table), nor can one tier of several (the kept tiers
// would price its trips alone), so losing one stops the run.
function dropCatchAllBesideEmptyZone(state: AwardChartState, programName: string): { state: AwardChartState; notices: string[] } {
  const tables = structuredClone(state.tables ?? []);
  let zones = state.zones;
  const notices: string[] = [];
  const emptiedBy = new Map<number, string>();
  for (const set of zoneSetsOf(state)) {
    const slugs = Object.keys(set.zones);
    const catchAlls = slugs.filter((slug) => isRestZone(set.zones[slug]));
    const empty = slugs.filter((slug) => hasNoMembers(set.zones[slug]));
    if (catchAlls.length === 0 || empty.length === 0) continue;
    const limited = set.tables.find((t) => typeof tables[t].within === "string" && catchAlls.includes(tables[t].within));
    if (limited !== undefined) {
      throw new Error(`${programName}: zone ${empty[0]} has no members, so the catch-all zone ${tables[limited].within} cannot be kept, and table ${tableLabel(tables[limited])} is limited to it; fix the chart's zones`);
    }
    notices.push(...empty.flatMap((slug) => catchAlls.map((rest) => `Zone ${slug}${inTableMap(set, state.tables ?? [])} has no members, so the catch-all zone ${rest} was dropped; trips there are unknown`)));
    const kept = withoutZones(set.zones, catchAlls);
    if (set.owner === "chart") zones = kept;
    for (const t of set.tables) {
      if (set.owner === "tables") tables[t].zones = kept;
      tables[t].rows = tables[t].rows.filter((r) => !catchAlls.includes(r.from ?? "") && !catchAlls.includes(r.to ?? ""));
      if (tables[t].rows.length > 0) continue;
      if (tables[t].within !== undefined) {
        throw new Error(`${programName}: zone ${empty[0]} has no members, so the catch-all zone ${catchAlls.join(", ")} was dropped, and table ${tableLabel(tables[t])} priced only trips there; fix the chart's zones`);
      }
      emptiedBy.set(t, `zone ${empty[0]} has no members, so the catch-all zone ${catchAlls.join(", ")} was dropped`);
    }
  }
  if (notices.length === 0) return { state, notices };
  const tripsGroup = (t: Table): string => JSON.stringify(canonicalize([t.carriers, t.trip, t.season, t.distance_basis ?? state.distance_basis, t.within ?? null]));
  const keptGroups = new Set(tables.filter((t) => t.rows.length > 0).map(tripsGroup));
  const lostTier = [...emptiedBy].find(([t]) => tables[t].tier !== undefined && keptGroups.has(tripsGroup(tables[t])));
  if (lostTier !== undefined) {
    const [t, cause] = lostTier;
    throw new Error(`${programName}: ${cause}, and table ${tableLabel(tables[t])} priced only trips there while another tier of the same trips remains; fix the chart's zones`);
  }
  return { state: { ...state, zones, tables: state.tables === null ? null : tables.filter((t) => t.rows.length > 0) }, notices };
}

function basisOverrideNotices(state: AwardChartState): string[] {
  return (state.tables ?? []).flatMap((t) => (t.distance_basis !== undefined && t.distance_basis !== state.distance_basis ? [`Table ${tableLabel(t)} prices per ${t.distance_basis} while the chart prices per ${state.distance_basis}; confirm`] : []));
}

function sameCountryNotices(state: AwardChartState): string[] {
  return (state.tables ?? []).flatMap((t) => (t.within === SAME_COUNTRY ? [`Table ${tableLabel(t)} applies within one country; trips to territories with their own country code (for example US–Puerto Rico) take the general table; confirm against the source`] : []));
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

function curatedLists(zone: CuratedZone): ListedZone {
  return Object.fromEntries(MEMBER_LISTS.map((list) => [list, [...new Set(zone[list].map((code) => code.trim().toUpperCase()))].sort()])) as unknown as ListedZone;
}

function curatedZoneNotices(slug: string, where: string, zone: CuratedZone, lists: ListedZone, airports: Map<string, Airport> | undefined): string[] {
  const notices: string[] = [];
  if (airports && airports.size > 0) {
    const unknown = [...new Set([...lists.airports_include, ...lists.airports_exclude])].filter((code) => !airports.has(code));
    if (unknown.length > 0) notices.push(`Curated zone ${slug}${where} names unknown airport(s) ${unknown.join(", ")}`);
  }
  notices.push(`Zone ${slug}${where} uses curated members from ${zone.source}${zone.note ? `: ${zone.note}` : ""}`);
  return notices;
}

function applyCuratedZones(state: AwardChartState, curated: CuratedZones, airports?: Map<string, Airport>): { state: AwardChartState; notices: string[] } {
  const chartZones = state.zones === null ? null : { ...state.zones };
  const tableSets = zoneSets(null, state.tables ?? []).map((set) => new Set(Object.keys(set.zones)));
  const notices: string[] = [];
  for (const [slug, zone] of Object.entries(curated)) {
    const home = curatedZoneHome(slug, new Set(Object.keys(chartZones ?? {})), tableSets);
    if (home === "none") {
      notices.push(`Curated zone ${slug} is not in the extracted chart; ignored`);
      continue;
    }
    if (home === "table-only") {
      notices.push(`Curated zone ${slug} is only in a table's zone map; ignored`);
      continue;
    }
    const lists = curatedLists(zone);
    chartZones![slug] = lists;
    notices.push(...curatedZoneNotices(slug, "", zone, lists, airports));
  }
  return { state: { ...state, zones: chartZones }, notices };
}

// A table's zones are built from its zone map during conversion, where the map's name is still known,
// so a curated map replaces zones there, as applyCuratedZones does for the chart's zones afterwards.
function zoneMapCuration(curatedMaps: Record<string, CuratedZones>, airports?: Map<string, Airport>): { curate: ZoneMapCurator; notices: () => string[] } {
  const found = new Set<string>();
  const applied: string[] = [];
  const curate: ZoneMapCurator = (map, zones) => {
    if (!Object.hasOwn(curatedMaps, map)) return;
    found.add(map);
    for (const [slug, zone] of Object.entries(curatedMaps[map])) {
      if (!zones.has(slug)) {
        applied.push(`Curated zone ${slug} is not in zone map ${map}; ignored`);
        continue;
      }
      const lists = curatedLists(zone);
      zones.set(slug, lists);
      applied.push(...curatedZoneNotices(slug, inZoneMap(map), zone, lists, airports));
    }
  };
  const notices = (): string[] => [...applied, ...Object.keys(curatedMaps).filter((map) => !found.has(map)).map((map) => `Curated zone map ${map} not found in this run`)];
  return { curate, notices };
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
  curatedZones?: CuratedZones;
  curatedZoneMaps?: Record<string, CuratedZones>;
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
    const convert = (extraction: AwardExtraction, unfound: UnfoundPrice[], curate?: ZoneMapCurator) => {
      try {
        return toAwardState(extraction, input.program, input.knownCarriers, input.airports, unfound, curate);
      } catch (error) {
        throw new Error(`${input.programName}: ${(error as Error).message}`);
      }
    };
    let zoned = firstZoned;
    let runNotices: string[] = [];
    let dynamicFromRun2: string[] = [];
    let run2State: AwardChartState | null = null;
    if (runs >= 2) {
      const raw2 = await extractAward(input.ask, input.programName, input.today, input.pages);
      requireUnit(raw2);
      const priced2 = checkAwardPrices(raw2, texts);
      const zoned2 = checkZones(priced2.extraction, texts);
      const { aligned, notices: alignNotices } = alignZones(firstZoned.extraction, zoned2.extraction);
      const curatedSlugs: CuratedSlugs = new Map([[null, new Set(Object.keys(input.curatedZones ?? {}))], ...Object.entries(input.curatedZoneMaps ?? {}).map(([map, zones]) => [map, new Set(Object.keys(zones))] as const)]);
      const union = unionZones(firstZoned.extraction, aligned, curatedSlugs, input.airports);
      const rechecked = checkZones(union.extraction, texts);
      zoned = { ...rechecked, removed: [...firstZoned.removed, ...rechecked.removed] };
      const state2 = convert(aligned, priced2.unfound).state;
      runNotices = [...alignNotices, ...union.notices, ...compareAwardRuns(convert(firstZoned.extraction, priced.unfound).state, state2)];
      dynamicFromRun2 = state2.dynamic_carriers;
      run2State = state2;
    }
    const mapCuration = zoneMapCuration(input.curatedZoneMaps ?? {}, input.airports);
    const converted = convert(zoned.extraction, priced.unfound, mapCuration.curate);
    const onlyRun2 = dynamicFromRun2.filter((id) => !converted.state.dynamic_carriers.includes(id));
    converted.state = { ...converted.state, dynamic_carriers: [...new Set([...converted.state.dynamic_carriers, ...dynamicFromRun2])].sort() };
    const connections = run2State === null ? { state: converted.state, flagged: [] } : unionConnectionFlags(converted.state, run2State);
    converted.state = connections.state;
    runNotices = [
      ...converted.carved,
      ...zoned.notices,
      ...runNotices,
      ...onlyRun2.map((id) => `Run 2 also marks ${id} as priced dynamically; treated as dynamic`),
      ...connections.flagged.map((t) => `Run 2 also says connections change the price of table ${tableLabel(t)}; treated as such`),
    ];
    const { dropped } = converted;
    const curated = applyCuratedZones(converted.state, input.curatedZones ?? {}, input.airports);
    const guarded = dropCatchAllBesideEmptyZone(curated.state, input.programName);
    const state = guarded.state;
    runNotices = [...runNotices, ...curated.notices, ...mapCuration.notices(), ...guarded.notices, ...emptyZoneNotices(state), ...basisOverrideNotices(state), ...sameCountryNotices(state), ...staleSeasonNotices(state, input.today), ...wrappingSeasonNotices(state), ...(usesKilometers(zoned.extraction) ? ["Distance bands converted from kilometers to miles"] : [])];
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
