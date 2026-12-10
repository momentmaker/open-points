import { CABINS, provenance, SAME_COUNTRY, type Area, type AwardChartState, type Band, type Cabin, type HotelChartState, type Price, type SeasonRange, type Table } from "../../../src/awards.js";
import { stateOf, type Dataset } from "../../../src/dataset.js";
import { toWindow } from "../../../src/dates.js";
import { airportIndex, isRestZone, zoneSets, type Airport, type Zone } from "../../../src/geo.js";
import { parsePointer } from "../../../src/pointer.js";
import type { Source, Timeline } from "../../../src/replay.js";
import { canBook } from "../../../src/routes.js";
import { date, dateWindow, listText, money, monthDay, plural, points } from "../lib/format.js";
import { changeText } from "./change-text.js";
import { entityBasics, entityOf, named, type EntityBasics, type Named } from "./entity.js";
import type { DatedEvent } from "./events.js";
import { byName, slugOf, type Pricing, type Window } from "./program.js";

export interface Cell {
  state: "price" | "unknown" | "none";
  text: string;
}

export interface ZoneView {
  slug: string;
  rest: boolean;
  text: string | null;
  except: string[];
  countries: string[];
  regions: string[];
  regionsExcluded: string[];
  airports: string[];
  airportsExcluded: string[];
}

export interface ZoneMap {
  anchor: string;
  title: string;
  tables: number[];
  zones: ZoneView[];
}

export type CarrierMark = Named & { note: string | null };

export interface TableRow {
  route: { from: string; to: string; symmetric: boolean } | null;
  distance: string | null;
  cells: Cell[];
}

export interface TableView {
  anchor: string;
  heading: string;
  carriers: { text: string; listed: CarrierMark[] | null };
  within: string | null;
  dynamicExcept: Named[];
  trip: Table["trip"];
  distanceBasis: string | null;
  connectionsChangePrice: boolean;
  zoneMap: string | null;
  hasRoute: boolean;
  hasDistance: boolean;
  cabins: Cabin[];
  notOffered: Cabin[];
  rows: TableRow[];
}

export interface SeasonView {
  key: string;
  label: string;
  ranges: string[];
}

export interface Provenance {
  since: Window;
  sources: Source[];
  verified: string | null;
}

export interface AwardChartView extends Provenance {
  id: string;
  slug: string;
  name: string;
  program: Named;
  pricing: Pricing;
  unit: string;
  oneWay: string;
  distanceBasis: string | null;
  dynamic: { cabin: Cabin; floor: Cell; cap: Cell }[] | null;
  dynamicCarriers: Named[];
  surcharges: { default: string; byCarrier: { carrier: Named; level: string; typical: string | null }[] };
  notes: { label: string; text: string }[];
  seasons: SeasonView[];
  zoneMaps: ZoneMap[];
  zoneCount: number;
  tables: TableView[];
  seasonsEnded: boolean;
  summary: string;
  basics: EntityBasics;
}

export interface HotelChartView extends Provenance {
  id: string;
  slug: string;
  name: string;
  program: Named;
  pricing: Pricing;
  levels: { key: string; label: string }[];
  categories: { key: string; cells: Cell[] }[];
  dynamic: { floor: string; cap: string } | null;
  notes: { label: string; text: string }[];
  summary: string;
  basics: EntityBasics;
}

export interface ChartRow {
  id: string;
  path: string;
  name: string;
  program: Named;
  pricing: Pricing;
  dynamicCarriers: number;
  lastChanged: string;
}

const NOT_RECORDED = "Not recorded";

export function priceCell(price: Price): Cell {
  if (price === null) return { state: "unknown", text: NOT_RECORDED };
  if (price === "none") return { state: "none", text: "Not offered" };
  return { state: "price", text: points(price) };
}

const regionNames = new Intl.DisplayNames(["en"], { type: "region" });
const byText = (a: string, b: string) => a.localeCompare(b, "en-US");
const countryNames = (codes: string[]) => codes.map((code) => regionNames.of(code) ?? code).sort(byText);
const capitalized = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const ISO_CODES = Array.from({ length: 26 * 26 }, (_, i) => String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26)));
const PLACE_WORDS = new Set([
  ...ISO_CODES.map((code) => regionNames.of(code) ?? code).filter((name, i) => name !== ISO_CODES[i]).flatMap((name) => name.toLowerCase().split(/[\s&,.()-]+/)),
  "africa", "america", "americas", "asia", "atlantic", "caribbean", "europe", "mediterranean", "oceania", "pacific",
].filter((word) => word.length > 2 && !["and", "the", "islands", "island", "republic", "north", "south", "east", "west", "central", "new"].includes(word)));

const keyLabel = (key: string) => capitalized(key.split("-").map((word) => (PLACE_WORDS.has(word) ? capitalized(word) : word)).join(" "));

const CHART_FIELDS: Record<string, string> = {
  tables: "Price tables",
  zones: "Zones",
  seasons: "Seasons",
  surcharges: "Surcharges",
  notes: "Notes",
  dynamic_carriers: "Airlines priced dynamically",
  dynamic: "Dynamic price range",
  one_way: "One-way rule",
  distance_basis: "Distance basis",
  unit: "Price unit",
  pricing: "Pricing",
  categories: "Categories",
};

function chartEventText(event: DatedEvent): string {
  const texts = event.changes.map((change) => {
    const label = CHART_FIELDS[parsePointer(change.path)[0] ?? ""];
    return label ? `${label} changed` : changeText(change);
  });
  return [...new Set(texts)].join("; ");
}

export function chartBasics(dataset: Dataset, id: string, today: string): EntityBasics | null {
  return entityBasics(dataset, id, today, { ownText: chartEventText });
}

function provenanceOf(dataset: Dataset, id: string, today: string): Provenance {
  const entity = entityOf(dataset, id, id);
  const { sources, verified_as_of } = provenance(entity, today);
  const unique = [...new Map(sources.map((s) => [s.url, s])).values()];
  return { since: toWindow((entity.json as Timeline).initial.effective), sources: unique, verified: verified_as_of };
}

function airportText(code: string, airports: Map<string, Airport>): string {
  const airport = airports.get(code);
  return airport ? `${code} (${airport.name})` : code;
}

function zoneView(slug: string, zone: Zone, airports: Map<string, Airport>): ZoneView {
  const empty = { countries: [], regions: [], regionsExcluded: [], airports: [], airportsExcluded: [] };
  if (isRestZone(zone)) {
    const except = countryNames(zone.except);
    return { slug, rest: true, text: except.length > 0 ? `Everywhere else, except ${listText(except)}` : "Everywhere else", except, ...empty };
  }
  return {
    slug,
    rest: false,
    text: null,
    except: [],
    countries: countryNames(zone.countries),
    regions: [...zone.regions].sort(),
    regionsExcluded: [...zone.regions_exclude].sort(),
    airports: [...zone.airports_include].sort().map((code) => airportText(code, airports)),
    airportsExcluded: [...zone.airports_exclude].sort().map((code) => airportText(code, airports)),
  };
}

function zoneMapsOf(dataset: Dataset, state: AwardChartState): { maps: ZoneMap[]; byTable: (string | null)[] } {
  const tables = state.tables ?? [];
  const airports = airportIndex(dataset);
  const byTable: (string | null)[] = tables.map(() => null);
  const maps = zoneSets(state.zones, tables).map((set, i) => {
    const anchor = i === 0 ? "zones" : `zones-${i + 1}`;
    for (const t of set.tables) byTable[t] = anchor;
    const numbers = set.tables.map((t) => t + 1);
    const title = set.owner === "chart" ? "Zones" : `Zones for ${numbers.length === 1 ? "table" : "tables"} ${listText(numbers.map(String))}`;
    const zones = Object.keys(set.zones).sort().map((slug) => zoneView(slug, set.zones[slug], airports));
    return { anchor, title, tables: numbers, zones };
  });
  return { maps, byTable };
}

const DISTANCE_BASIS: Record<"trip" | "segment", string> = {
  trip: "The whole trip is priced as one",
  segment: "Each flight is priced on its own and the prices are added",
};

const ONE_WAY: Record<string, { value: string; sentence: string }> = {
  allowed: { value: "Allowed", sentence: "One-way awards are allowed." },
  "half-round-trip": { value: "Half the round-trip price", sentence: "A one-way award costs half the round-trip price." },
  "not-allowed": { value: "Not allowed", sentence: "One-way awards aren't allowed." },
};

const LEVELS: Record<string, string> = { none: "None", low: "Low", high: "High" };
const levelText = (level: string | null) => (level === null ? NOT_RECORDED : (LEVELS[level] ?? level));

const AWARD_NOTES: Record<string, string> = { stopovers: "Stopovers", open_jaw: "Open jaws", mixed_cabin: "Mixed cabins" };
const HOTEL_NOTES: Record<string, string> = { free_night: "Free nights", other: "Other" };

function notesOf(notes: Record<string, string | null>, labels: Record<string, string>): { label: string; text: string }[] {
  return Object.entries(labels).flatMap(([key, label]) => (typeof notes[key] === "string" ? [{ label, text: notes[key] as string }] : []));
}

function unitText(unit: AwardChartState["unit"]): string {
  if (unit.kind === "currency") return unit.currency;
  return unit.kind === "named" ? unit.name : "Points";
}

function distanceText(band: Band | null): string | null {
  if (band === null) return null;
  return band.max === null ? `${points(band.min)} and over` : `${points(band.min)}–${points(band.max - 1)}`;
}

const LISTED_IN_HEADING = 3;

function withinText(within: string | Area): { full: string; short: string } {
  if (within === SAME_COUNTRY) return { full: "Only for trips inside a single country (any country)", short: "Only for trips inside a single country (any country)" };
  if (typeof within === "string") return { full: `Only within zone ${within}`, short: `Only within zone ${within}` };
  const places = [...countryNames(within.countries), ...within.regions, ...within.airports];
  const full = `Only within ${listText(places)}`;
  return { full, short: places.length > LISTED_IN_HEADING ? `Only within ${plural(places.length, "listed place")}` : full };
}

const ended = (range: SeasonRange, today: string) => !("recurring" in range) && range.end < today;

function rangeText(range: SeasonRange, today: string): string {
  if ("recurring" in range) return `${monthDay(`2000-${range.start}`)} – ${monthDay(`2000-${range.end}`)}, every year`;
  return `${dateWindow(range.start, range.end)}${ended(range, today) ? " (ended)" : ""}`;
}

function seasonKeys(state: AwardChartState): string[] {
  const keys = new Set([...Object.keys(state.seasons ?? {}), ...(state.tables ?? []).flatMap((t) => (t.season === null ? [] : [t.season]))]);
  return [...keys].sort();
}

function seasonsOf(state: AwardChartState, today: string): SeasonView[] {
  return seasonKeys(state).map((key) => ({ key, label: keyLabel(key), ranges: (state.seasons?.[key] ?? []).map((range) => rangeText(range, today)) }));
}

function allSeasonsEnded(state: AwardChartState, tables: Table[], today: string): boolean {
  if (tables.length === 0 || tables.some((t) => t.season === null)) return false;
  const ranges = seasonKeys(state).flatMap((key) => state.seasons?.[key] ?? []);
  return ranges.length > 0 && ranges.every((range) => ended(range, today));
}

const pricingGroup = (t: Table) => JSON.stringify([t.carriers, t.within ?? null, t.tier?.rank ?? null]);

interface TableContext {
  dataset: Dataset;
  today: string;
  program: Named;
  operator: string | null;
  dynamic: Set<string>;
  seasonal: boolean;
  seasonalGroups: Set<string>;
  chartBasis: AwardChartState["distance_basis"];
}

function carriersOf(table: Table, ctx: TableContext): TableView["carriers"] {
  const { dataset, today, program } = ctx;
  if (table.carriers === "own") return { text: ctx.operator ? `${named(dataset, ctx.operator, today).name} flights` : "Its own flights", listed: null };
  if (table.carriers === "partners") return { text: "Partner airlines", listed: null };
  if (table.carriers === "all") return { text: "All airlines", listed: null };
  const listed = table.carriers.carriers
    .map((id) => {
      const note = !canBook(dataset, program.id, id, { asOf: today }) ? `Not bookable with ${program.name} as of ${date(today)}` : ctx.dynamic.has(id) ? "Priced dynamically" : null;
      return { ...named(dataset, id, today), note };
    })
    .sort(byName);
  const text = listed.length <= LISTED_IN_HEADING ? listText(listed.map((c) => c.name)) : `${listed.length} listed airlines`;
  return { text, listed };
}

function dynamicExcept(table: Table, ctx: TableContext): string[] {
  const dynamic = [...ctx.dynamic];
  if (table.carriers === "all") return dynamic;
  if (table.carriers === "own") return dynamic.filter((id) => id === ctx.operator);
  if (table.carriers === "partners") return dynamic.filter((id) => id !== ctx.operator);
  return [];
}

function tableView(table: Table, index: number, zoneMap: string | null, ctx: TableContext): TableView {
  const carriers = carriersOf(table, ctx);
  const season = table.season !== null ? `${keyLabel(table.season)} season` : !ctx.seasonal ? null : ctx.seasonalGroups.has(pricingGroup(table)) ? "Other dates" : "All dates";
  const tier = table.tier ? `${table.tier.name} (tier ${table.tier.rank})` : null;
  const within = table.within === undefined ? null : withinText(table.within);
  const heading = [carriers.text, table.trip === "one-way" ? "One-way" : "Round-trip", season, tier, within?.short ?? null].filter((part): part is string => part !== null).join(" · ");
  const cabins = CABINS.filter((cabin) => table.rows.length === 0 || table.rows.some((r) => r.prices[cabin] !== "none"));
  const basis = table.distance_basis !== undefined && table.distance_basis !== ctx.chartBasis ? DISTANCE_BASIS[table.distance_basis] : null;
  return {
    anchor: `table-${index + 1}`,
    heading,
    carriers,
    within: within?.full ?? null,
    dynamicExcept: dynamicExcept(table, ctx).map((id) => named(ctx.dataset, id, ctx.today)).sort(byName),
    trip: table.trip,
    distanceBasis: basis,
    connectionsChangePrice: table.connections_change_price === true,
    zoneMap: table.rows.some((r) => r.from !== null) || (typeof table.within === "string" && table.within !== SAME_COUNTRY) ? zoneMap : null,
    hasRoute: table.rows.some((r) => r.from !== null),
    hasDistance: table.rows.some((r) => r.distance !== null),
    cabins,
    notOffered: CABINS.filter((cabin) => !cabins.includes(cabin)),
    rows: table.rows.map((r) => ({
      route: r.from !== null && r.to !== null ? { from: r.from, to: r.to, symmetric: r.symmetric } : null,
      distance: distanceText(r.distance),
      cells: cabins.map((cabin) => priceCell(r.prices[cabin])),
    })),
  };
}

function chartEntity(dataset: Dataset, id: string, kind: "award-chart" | "hotel-chart") {
  const entity = entityOf(dataset, id, id);
  if (entity.kind !== kind) throw new Error(`"${id}" is a ${entity.kind}, not ${kind === "award-chart" ? "an" : "a"} ${kind}`);
  return entity;
}

export const SEASONS_ENDED = "This chart's recorded seasons have all ended, so prices for future dates aren't recorded.";

export function zonesText(v: { zoneMaps: ZoneMap[]; zoneCount: number }): string {
  if (v.zoneCount === 0) return "priced by distance";
  return v.zoneMaps.length > 1 ? plural(v.zoneMaps.length, "zone map") : plural(v.zoneCount, "zone");
}

function awardSummary(v: Omit<AwardChartView, "summary" | "basics">, oneWay: string | null, today: string): string {
  const who = v.program.name;
  if (v.pricing === "dynamic") return `${who} prices awards dynamically, with no published chart.`;
  if (v.pricing === "unknown") return `How ${who} prices awards isn't recorded.`;
  const over = v.zoneCount > 0 ? `over ${zonesText(v)}` : "priced by distance";
  const unit = v.unit === "Points" ? "points" : v.unit;
  const sentences = [`${who} prices awards from a published chart: ${plural(v.tables.length, "price table")} ${over}, in ${unit}.`];
  sentences.push(oneWay === null ? "Whether one-way awards are allowed isn't recorded." : (ONE_WAY[oneWay]?.sentence ?? `One-way awards: ${oneWay}.`));
  if (v.dynamicCarriers.length > 0) sentences.push(`${listText(v.dynamicCarriers.map((c) => c.name))} ${v.dynamicCarriers.length === 1 ? "is" : "are"} priced dynamically, not from the chart.`);
  const unbookable = new Set(v.tables.flatMap((t) => (t.carriers.listed ?? []).filter((c) => c.note?.startsWith("Not bookable")).map((c) => c.id)));
  if (unbookable.size > 0) sentences.push(`Its tables name ${plural(unbookable.size, "airline")} ${who} can't book as of ${date(today)}, by its partner rules as recorded.`);
  if (v.seasonsEnded) sentences.push(SEASONS_ENDED);
  return sentences.join(" ");
}

export function awardChartView(dataset: Dataset, id: string, today: string): AwardChartView | null {
  const entity = chartEntity(dataset, id, "award-chart");
  const state = stateOf(entity, { asOf: today }) as AwardChartState | null;
  const basics = chartBasics(dataset, id, today);
  if (!state || !basics) return null;

  const program = named(dataset, state.program, today);
  const programState = stateOf(entityOf(dataset, state.program, id), { asOf: today }) as { operator?: string } | null;
  const operator = typeof programState?.operator === "string" && dataset.entities.has(programState.operator) ? programState.operator : null;
  const tables = state.pricing === "chart" ? (state.tables ?? []) : [];
  const ctx: TableContext = { dataset, today, program, operator, dynamic: new Set(state.dynamic_carriers), seasonal: tables.some((t) => t.season !== null), seasonalGroups: new Set(tables.filter((t) => t.season !== null).map(pricingGroup)), chartBasis: state.distance_basis };
  const zones = state.pricing === "chart" ? zoneMapsOf(dataset, state) : { maps: [], byTable: [] };
  const range = state.pricing === "dynamic" && state.dynamic && (state.dynamic.floor || state.dynamic.cap) ? state.dynamic : null;
  const draft = {
    id,
    slug: slugOf(id),
    name: basics.name,
    program,
    pricing: state.pricing,
    unit: unitText(state.unit),
    oneWay: state.one_way === null ? NOT_RECORDED : (ONE_WAY[state.one_way]?.value ?? state.one_way),
    distanceBasis: state.distance_basis === null ? null : DISTANCE_BASIS[state.distance_basis],
    dynamic: range ? CABINS.map((cabin) => ({ cabin, floor: priceCell(range.floor?.[cabin] ?? null), cap: priceCell(range.cap?.[cabin] ?? null) })) : null,
    dynamicCarriers: state.dynamic_carriers.map((carrier) => named(dataset, carrier, today)).sort(byName),
    surcharges: {
      default: levelText(state.surcharges.default),
      byCarrier: Object.entries(state.surcharges.by_carrier)
        .map(([carrier, s]) => ({ carrier: named(dataset, carrier, today), level: levelText(s.level), typical: s.typical_usd === null ? null : money(s.typical_usd * 100) }))
        .sort((a, b) => byName(a.carrier, b.carrier)),
    },
    notes: notesOf(state.notes as unknown as Record<string, string | null>, AWARD_NOTES),
    seasons: state.pricing === "chart" ? seasonsOf(state, today) : [],
    seasonsEnded: allSeasonsEnded(state, tables, today),
    zoneMaps: zones.maps,
    zoneCount: zones.maps.reduce((n, m) => n + m.zones.length, 0),
    tables: tables.map((table, i) => tableView(table, i, zones.byTable[i] ?? null, ctx)),
    ...provenanceOf(dataset, id, today),
  };
  return { ...draft, summary: awardSummary(draft, state.one_way, today), basics };
}

function levelsOf(categories: Record<string, Record<string, number | null>>): { key: string; label: string }[] {
  const keys = [...new Set(Object.values(categories).flatMap((levels) => Object.keys(levels)))];
  const mean = (key: string) => {
    const values = Object.values(categories).map((levels) => levels[key]).filter((v): v is number => typeof v === "number");
    return values.length === 0 ? Infinity : values.reduce((a, b) => a + b, 0) / values.length;
  };
  return keys.sort((a, b) => mean(a) - mean(b) || byText(a, b)).map((key) => ({ key, label: keyLabel(key) }));
}

const categoryOrder = (a: string, b: string) => a.localeCompare(b, "en-US", { numeric: true });

function hotelSummary(name: string, state: HotelChartState, categories: number, levels: number): string {
  if (state.pricing === "unknown") return `How ${name} prices free nights isn't recorded.`;
  if (state.pricing === "dynamic") {
    const head = `${name} prices free nights dynamically, with no published chart.`;
    const floor = state.dynamic?.floor ?? null;
    const cap = state.dynamic?.cap ?? null;
    if (floor !== null && cap !== null) return `${head} Recorded prices run from ${points(floor)} to ${points(cap)} points.`;
    if (floor !== null) return `${head} The lowest price we've recorded is ${points(floor)} points.`;
    if (cap !== null) return `${head} The highest price we've recorded is ${points(cap)} points.`;
    return head;
  }
  const values = Object.values(state.categories ?? {}).flatMap((levels) => Object.values(levels)).filter((v): v is number => typeof v === "number");
  const range = values.length > 0 ? `, from ${points(Math.min(...values))} to ${points(Math.max(...values))} points` : "";
  return `${name} prices free nights from a published chart: ${plural(categories, "category", "categories")} at ${plural(levels, "price level")}${range}.`;
}

export function hotelChartView(dataset: Dataset, id: string, today: string): HotelChartView | null {
  const entity = chartEntity(dataset, id, "hotel-chart");
  const state = stateOf(entity, { asOf: today }) as HotelChartState | null;
  const basics = chartBasics(dataset, id, today);
  if (!state || !basics) return null;

  const program = named(dataset, state.program, today);
  const categories = state.pricing === "chart" ? (state.categories ?? {}) : {};
  const levels = levelsOf(categories);
  const cell = (v: number | null | undefined) => (typeof v === "number" ? points(v) : NOT_RECORDED);
  return {
    id,
    slug: slugOf(id),
    name: basics.name,
    program,
    pricing: state.pricing,
    levels,
    categories: Object.keys(categories).sort(categoryOrder).map((key) => ({ key, cells: levels.map((level) => priceCell(categories[key][level.key] ?? null)) })),
    dynamic: state.pricing === "dynamic" ? { floor: cell(state.dynamic?.floor), cap: cell(state.dynamic?.cap) } : null,
    notes: notesOf(state.notes, HOTEL_NOTES),
    summary: hotelSummary(program.name, state, Object.keys(categories).length, levels.length),
    basics,
    ...provenanceOf(dataset, id, today),
  };
}

function chartRows(dataset: Dataset, kind: "award-chart" | "hotel-chart", today: string): ChartRow[] {
  return [...dataset.entities.values()]
    .filter((e) => e.kind === kind)
    .flatMap((e) => {
      const state = stateOf(e, { asOf: today }) as { program: string; pricing: Pricing; dynamic_carriers?: string[] } | null;
      const basics = chartBasics(dataset, e.id, today);
      if (!state || !basics) return [];
      return [{ id: e.id, path: basics.path, name: basics.name, program: named(dataset, state.program, today), pricing: state.pricing, dynamicCarriers: state.dynamic_carriers?.length ?? 0, lastChanged: basics.lastChanged }];
    })
    .sort(byName);
}

export function chartsIndex(dataset: Dataset, today: string): { award: ChartRow[]; hotel: ChartRow[] } {
  return { award: chartRows(dataset, "award-chart", today), hotel: chartRows(dataset, "hotel-chart", today) };
}
