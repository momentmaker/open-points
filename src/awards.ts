import { stateOf, type Dataset, type Entity } from "./dataset.js";
import { isValidFullDate, toWindow } from "./dates.js";
import { airportIndex, distanceMiles, isRestZone, zonesOf, type Airport, type Zone } from "./geo.js";
import { isVerifiedAsOf, type Source, type Timeline } from "./replay.js";
import { canBook } from "./routes.js";

export type Cabin = "economy" | "premium" | "business" | "first";
export const CABINS: readonly Cabin[] = ["economy", "premium", "business", "first"];
export type Price = number | null | "none";
export type Prices = Record<Cabin, Price>;
export type Level = "none" | "low" | "high" | null;
export interface Band {
  min: number;
  max: number | null;
}
export interface Row {
  from: string | null;
  to: string | null;
  symmetric: boolean;
  distance: Band | null;
  prices: Prices;
}
export interface PriceTier {
  name: string;
  rank: number;
}
export type CarrierSet = "own" | "partners" | "all" | { carriers: string[] };
export interface Area {
  countries: string[];
  regions: string[];
  airports: string[];
}
// A within value that limits a table to trips inside one country, whichever country that is.
export const SAME_COUNTRY = "same-country";
export interface Table {
  carriers: CarrierSet;
  trip: "one-way" | "round-trip";
  season: string | null;
  distance_basis?: "trip" | "segment";
  zones?: Record<string, Zone>;
  within?: string | Area;
  tier?: PriceTier;
  connections_change_price?: true;
  rows: Row[];
}
export interface Notes {
  stopovers: string | null;
  open_jaw: string | null;
  mixed_cabin: string | null;
}
export type PriceUnit = { kind: "points" } | { kind: "currency"; currency: string } | { kind: "named"; name: string };

export type SeasonRange = { start: string; end: string } | { start: string; end: string; recurring: true };

export function inSeason(range: SeasonRange, date: string): boolean {
  if (!("recurring" in range)) return range.start <= date && date <= range.end;
  const monthDay = date.slice(5);
  return range.start <= range.end ? range.start <= monthDay && monthDay <= range.end : monthDay >= range.start || monthDay <= range.end;
}

export interface AwardChartState {
  program: string;
  pricing: "chart" | "dynamic" | "unknown";
  unit: PriceUnit;
  one_way: "allowed" | "half-round-trip" | "not-allowed" | null;
  zones: Record<string, Zone> | null;
  tables: Table[] | null;
  distance_basis: "trip" | "segment" | null;
  seasons: Record<string, SeasonRange[]> | null;
  surcharges: { default: Level; by_carrier: Record<string, { level: Level; typical_usd: number | null }> };
  dynamic: { floor: Prices | null; cap: Prices | null } | null;
  dynamic_carriers: string[];
  notes: Notes;
}

export interface AwardRequest {
  program: string;
  from: string;
  to: string;
  via?: string[];
  cabin: Cabin;
  carrier: string;
  date?: string;
}

export type Points = number | { min: number; max: number };
export type TierQuote = PriceTier & { points: Points };

export type AwardQuote =
  | {
      status: "priced";
      program: string;
      points: Points;
      tiers: TierQuote[] | null;
      unit: PriceUnit;
      trip: "one-way" | "round-trip";
      halved: boolean;
      zones: { from: string | null; to: string | null } | null;
      distance: number;
      near_band_edge: boolean;
      season: string | null;
      surcharges: { level: Level; typical_usd: number | null };
      verified: boolean;
      verified_as_of: string | null;
      sources: Source[];
      notes: Notes;
    }
  | { status: "dynamic"; program: string; floor: number | null; cap: number | null; unit: PriceUnit; verified: boolean; sources: Source[] }
  | { status: "not-bookable"; program: string; reason: "carrier" | "cabin" }
  | { status: "unknown"; program: string; reason: "no-chart" | "no-zone" | "no-row" | "no-price"; detail: string };

type TableResult =
  | { kind: "priced"; points: number; zones: { from: string | null; to: string | null } | null; nearEdge: boolean }
  | { kind: "none" }
  | { kind: "unknown"; reason: "no-zone" | "no-row" | "no-price"; detail: string };

const today = (): string => new Date().toISOString().slice(0, 10);
const slugOf = (id: string): string => id.slice(id.lastIndexOf("/") + 1);

export function provenance(entity: Entity, asOf: string): { verified: boolean; verified_as_of: string | null; sources: Source[] } {
  const timeline = entity.json as Timeline;
  const inForce = timeline.events.filter((e) => e.audience !== "existing" && toWindow(e.effective).end <= asOf);
  const sources = [...timeline.initial.sources, ...inForce.flatMap((e) => e.sources)];
  const primary = sources.filter((s) => s.type === "primary").map((s) => s.accessed).sort();
  return { verified: isVerifiedAsOf(timeline, asOf, "new"), verified_as_of: primary.at(-1) ?? null, sources };
}

function requireKind(dataset: Dataset, id: string, kind: string, label: string): void {
  if (dataset.entities.get(id)?.kind !== kind) throw new Error(`Unknown ${label} "${id}"`);
}

function requireTravelDate(date: string | undefined): void {
  if (date !== undefined && !isValidFullDate(date)) throw new Error(`Invalid travel date "${date}"; use YYYY-MM-DD`);
}

function airportsFor(dataset: Dataset, codes: string[]): Airport[] {
  const index = airportIndex(dataset);
  return codes.map((code) => {
    const airport = index.get(code.trim().toUpperCase());
    if (!airport) throw new Error(`Unknown airport "${code}"`);
    return airport;
  });
}

const matchesPair = (row: Row, from: string | null, to: string | null): boolean =>
  (row.from === from && row.to === to) || (row.symmetric && row.from === to && row.to === from);

const inBand = (band: Band | null, d: number): boolean => band === null || (d >= band.min && (band.max === null || d < band.max));

const nearBandEdge = (band: Band | null, d: number): boolean =>
  band !== null && ((band.min > 0 && Math.abs(d - band.min) <= d * 0.01) || (band.max !== null && Math.abs(band.max - d) <= d * 0.01));

function priceTable(state: AwardChartState, table: Table, legs: (readonly [Airport, Airport])[], tripDistance: number | null, cabin: Cabin): TableResult {
  let total = 0;
  let nearEdge = false;
  let zones: { from: string | null; to: string | null } | null = null;
  const distanceOnly = table.rows.length > 0 && table.rows.every((r) => r.from === null && r.to === null && r.distance !== null);
  for (const [from, to] of legs) {
    const distance = tripDistance ?? distanceMiles(from, to);
    let zoneFrom: string | null = null;
    let zoneTo: string | null = null;
    const zoneSet = table.zones ?? state.zones;
    if (zoneSet && !distanceOnly) {
      zoneFrom = zonesOf(from, zoneSet)[0] ?? null;
      zoneTo = zonesOf(to, zoneSet)[0] ?? null;
      const missing = zoneFrom === null ? from : zoneTo === null ? to : null;
      if (missing) return { kind: "unknown", reason: "no-zone", detail: `${missing.iata} is in no zone of this ${table.zones ? "table" : "chart"}` };
    }
    const label = `${zoneFrom ?? from.iata} → ${zoneTo ?? to.iata}`;
    const row = table.rows.find((r) => matchesPair(r, zoneFrom, zoneTo) && inBand(r.distance, distance));
    if (!row) return { kind: "unknown", reason: "no-row", detail: `no row for ${label} at ${distance} miles` };
    const price = row.prices[cabin];
    if (price === "none") return { kind: "none" };
    if (price === null) return { kind: "unknown", reason: "no-price", detail: `the ${cabin} price for ${label} is unknown` };
    total += price;
    nearEdge ||= nearBandEdge(row.distance, distance);
    zones = legs.length === 1 ? { from: zoneFrom, to: zoneTo } : null;
  }
  return { kind: "priced", points: total, zones, nearEdge };
}

const inArea = (airport: Airport, area: Area): boolean => area.airports.includes(airport.iata) || area.regions.includes(airport.region) || area.countries.includes(airport.country);

// A within table applies only when every airport of the itinerary is inside its area: true or false
// when that is known, a reason when it is not.
function areaHolds(state: AwardChartState, table: Table, airports: Airport[]): boolean | string {
  const within = table.within;
  if (within === undefined) return true;
  if (within === SAME_COUNTRY) return airports.every((a) => a.country === airports[0].country);
  if (typeof within !== "string") return airports.every((a) => inArea(a, within));
  const zones = table.zones ?? state.zones;
  if (!zones || !Object.hasOwn(zones, within)) return `a table is limited to zone "${within}", which its zones lack`;
  const zone = zones[within];
  const placed = airports.map((a) => zonesOf(a, zones));
  // An except country is one the pipeline could not place in a named zone, so its airports may belong inside the catch-all.
  const excepted = (a: Airport, i: number): boolean => isRestZone(zone) && placed[i].length === 0 && zone.except.includes(a.country);
  if (airports.some((a, i) => !placed[i].includes(within) && !excepted(a, i))) return false;
  const unsure = airports.find(excepted);
  return unsure === undefined ? true : `${unsure.iata} is in a country the catch-all zone "${within}" excepts, so whether its table applies is unknown`;
}

// A per-flight limited table that holds, or may hold, for some legs but not the whole trip would price
// those legs itself, so pricing the whole trip from the general table would be wrong.
function partlyInside(state: AwardChartState, table: Table, stops: Airport[]): string | null {
  if (table.within === undefined || (table.distance_basis ?? state.distance_basis) !== "segment" || areaHolds(state, table, stops) !== false) return null;
  const legs = stops.slice(1).map((to, i) => areaHolds(state, table, [stops[i], to]));
  if (legs.includes(true)) return `part of this trip is inside ${areaName(table.within)}, whose table this chart prices per flight; price it leg by leg`;
  return legs.find((leg): leg is string => typeof leg === "string") ?? null;
}

const areaName = (within: string | Area): string => (within === SAME_COUNTRY ? "one country" : typeof within === "string" ? within : [...within.countries, ...within.regions, ...within.airports].join(", "));

// Precedence: a listed carrier table limited to the trip's area, then a listed table, then a general
// table limited to the area, then a general table. A listed table and a general limited table both
// applying could each be meant, so that case is left unknown rather than guessed.
function matchingTables(state: AwardChartState, carrier: string, own: boolean, stops: Airport[]): Table[] | string {
  const isListed = (t: Table): boolean => typeof t.carriers === "object" && t.carriers.carriers.includes(carrier);
  const candidates = (state.tables ?? []).filter((t) => isListed(t) || t.carriers === "all" || t.carriers === (own ? "own" : "partners"));
  const unresolved = candidates.map((t) => areaHolds(state, t, stops)).find((holds) => typeof holds === "string");
  if (unresolved !== undefined) return unresolved;
  const partly = candidates.map((t) => partlyInside(state, t, stops)).find((reason) => reason !== null);
  if (partly !== undefined) return partly;
  const applying = candidates.filter((t) => areaHolds(state, t, stops) === true);
  const group = (listed: boolean, limited: boolean) => applying.filter((t) => isListed(t) === listed && (t.within !== undefined) === limited);
  const [listedLimited, listed, generalLimited, general] = [group(true, true), group(true, false), group(false, true), group(false, false)];
  if (listedLimited.length > 0) return listedLimited;
  if (listed.length > 0 && generalLimited.length > 0) return `both a table naming ${carrier} and a table limited to an area apply; check the chart`;
  return [listed, generalLimited, general].find((t) => t.length > 0) ?? [];
}

function byTier(tables: Table[]): Table[][] {
  const ranks = [...new Set(tables.map((t) => t.tier?.rank ?? 0))].sort((a, b) => a - b);
  return ranks.map((rank) => tables.filter((t) => (t.tier?.rank ?? 0) === rank));
}

function tablesForDate(state: AwardChartState, tables: Table[], date: string): Table[] {
  const seasonal = tables.filter((t) => t.season !== null && (state.seasons?.[t.season] ?? []).some((r) => inSeason(r, date)));
  if (seasonal.length > 0) return seasonal;
  return tables.filter((t) => t.season === null);
}

// Seasons are picked per tier: a season table in one tier must not hide another tier's regular table.
function pickTables(state: AwardChartState, carrier: string, own: boolean, stops: Airport[], date: string | undefined): Table[] | string {
  const matching = matchingTables(state, carrier, own, stops);
  if (typeof matching === "string") return matching;
  if (matching.some((t) => t.tier) && matching.some((t) => !t.tier)) return "tiered and untiered tables both apply; check the chart";
  if (date === undefined) return matching;
  const tiers = byTier(matching);
  const picked = tiers.map((tables) => tablesForDate(state, tables, date));
  const gap = picked.findIndex((tables) => tables.length === 0);
  if (gap >= 0 && picked.some((tables) => tables.length > 0)) return `the ${tiers[gap][0].tier?.name} tier has no table for ${date}`;
  return picked.flat();
}

const pointsOf = (values: number[]): Points => {
  const min = Math.min(...values);
  const max = Math.max(...values);
  return min === max ? min : { min, max };
};

function tierQuotes(units: { table: Table; points: number }[]): TierQuote[] {
  return byTier(units.map((u) => u.table)).map((tables) => ({
    name: [...new Set(tables.map((t) => t.tier?.name))].join(" / "),
    rank: tables[0].tier?.rank ?? 0,
    points: pointsOf(units.filter((u) => tables.includes(u.table)).map((u) => u.points)),
  }));
}

function unknownDetail(detail: string, table: Table, tables: Table[]): string {
  const severalSeasons = tables.filter((t) => t.tier?.rank === table.tier?.rank).length > 1;
  const where = [table.tier && `${table.tier.name} tier`, severalSeasons && `${table.season ?? "regular"} table`].filter(Boolean);
  return `${detail}${where.length > 0 ? ` (${where.join(", ")})` : ""}${severalSeasons ? "; give a travel date" : ""}`;
}

function connectionTableName(table: Table, own: boolean): string {
  const area = table.within === undefined ? "" : ` for ${areaName(table.within)}`;
  const tier = table.tier ? ` ${table.tier.name} tier` : "";
  return `${own ? "own-flight" : "partner"}${tier} table${area}`;
}

function tripUnit(trip: Table["trip"], oneWay: AwardChartState["one_way"], points: number) {
  if (trip === "one-way") return { points, trip: "one-way" as const, halved: false };
  if (oneWay === "half-round-trip") return { points: Math.ceil(points / 2), trip: "one-way" as const, halved: true };
  return { points, trip: "round-trip" as const, halved: false };
}

export function awardPrice(dataset: Dataset, request: AwardRequest, opts: { asOf?: string } = {}): AwardQuote {
  const asOf = opts.asOf ?? today();
  const { program, cabin, carrier } = request;
  requireKind(dataset, program, "program", "program");
  requireKind(dataset, carrier, "carrier", "carrier");
  requireTravelDate(request.date);
  const stops = airportsFor(dataset, [request.from, ...(request.via ?? []), request.to]);

  const entity = dataset.entities.get(`global/award-charts/${slugOf(program)}`);
  const state = entity?.kind === "award-chart" ? (stateOf(entity, { asOf }) as AwardChartState | null) : null;
  if (!entity || !state || state.pricing === "unknown") {
    return { status: "unknown", program, reason: "no-chart", detail: state ? `${entity?.id} says pricing is unknown` : `no award chart for ${program} as of ${asOf}` };
  }
  if (!canBook(dataset, program, carrier, { asOf })) return { status: "not-bookable", program, reason: "carrier" };
  const prov = provenance(entity, asOf);
  if (state.pricing === "dynamic") {
    const pick = (prices: Prices | null | undefined) => {
      const value = prices?.[cabin];
      return typeof value === "number" ? value : null;
    };
    return { status: "dynamic", program, floor: pick(state.dynamic?.floor), cap: pick(state.dynamic?.cap), unit: state.unit, verified: prov.verified, sources: prov.sources };
  }

  if (state.dynamic_carriers.includes(carrier)) {
    return { status: "dynamic", program, floor: null, cap: null, unit: state.unit, verified: prov.verified, sources: prov.sources };
  }

  const programState = stateOf(dataset.entities.get(program) as Entity, { asOf }) as { operator?: string } | null;
  const own = programState?.operator === carrier;
  const tables = pickTables(state, carrier, own, stops, request.date);
  if (typeof tables === "string") return { status: "unknown", program, reason: "no-row", detail: `${tables} in ${entity.id}` };
  if (tables.length === 0) {
    const when = request.date ? ` for ${request.date}` : "";
    return { status: "unknown", program, reason: "no-row", detail: `no ${own ? "own-flight" : "partner"} table${when} in ${entity.id}` };
  }
  const connectionPriced = (request.via ?? []).length > 0 ? tables.find((t) => t.connections_change_price) : undefined;
  if (connectionPriced) {
    const detail = `this chart's ${connectionTableName(connectionPriced, own)} prices a trip with connections differently; price it without connections or check the program in ${entity.id}`;
    return { status: "unknown", program, reason: "no-row", detail };
  }
  const legs = stops.slice(1).map((to, i) => [stops[i], to] as const);
  const distance = legs.reduce((sum, [from, to]) => sum + distanceMiles(from, to), 0);
  const priced: { table: Table; result: Extract<TableResult, { kind: "priced" }> }[] = [];
  for (const table of tables) {
    const perSegment = (table.distance_basis ?? state.distance_basis) === "segment";
    const result = priceTable(state, table, perSegment ? legs : [[stops[0], stops[stops.length - 1]]], perSegment ? null : distance, cabin);
    if (result.kind === "priced") priced.push({ table, result });
    else if (result.kind === "unknown") return { status: "unknown", program, reason: result.reason, detail: unknownDetail(result.detail, table, tables) };
  }
  if (priced.length === 0) return { status: "not-bookable", program, reason: "cabin" };
  const allUnits = priced.map((p) => ({ p, unit: tripUnit(p.table.trip, state.one_way, p.result.points) }));
  const oneWay = allUnits.filter((x) => x.unit.trip === "one-way");
  const chosen = oneWay.length > 0 ? oneWay : allUnits;
  const roundTripOnly = allUnits.find((x) => x.p.table.tier && !chosen.some((c) => c.p.table.tier?.rank === x.p.table.tier?.rank));
  if (roundTripOnly) return { status: "unknown", program, reason: "no-row", detail: `the ${roundTripOnly.p.table.tier?.name} tier is priced only per round trip; check the chart in ${entity.id}` };
  const units = chosen.map((x) => x.unit);
  const tiers = tables.some((t) => t.tier) ? tierQuotes(chosen.map((x) => ({ table: x.p.table, points: x.unit.points }))) : null;
  const single = chosen.length === 1;
  const first = chosen[0].p;
  const sameZones = chosen.every((x) => JSON.stringify(x.p.result.zones) === JSON.stringify(first.result.zones));
  return {
    status: "priced",
    program,
    points: pointsOf(units.map((u) => u.points)),
    tiers,
    unit: state.unit,
    trip: units[0].trip,
    halved: units[0].halved,
    zones: sameZones ? first.result.zones : null,
    distance,
    near_band_edge: chosen.some((x) => x.p.result.nearEdge),
    season: single ? first.table.season : null,
    surcharges: state.surcharges.by_carrier[carrier] ?? { level: state.surcharges.default, typical_usd: null },
    verified: prov.verified,
    verified_as_of: prov.verified_as_of,
    sources: prov.sources,
    notes: state.notes,
  };
}

export function awardOptions(dataset: Dataset, request: Omit<AwardRequest, "program">, opts: { asOf?: string } = {}): AwardQuote[] {
  const asOf = opts.asOf ?? today();
  requireKind(dataset, request.carrier, "carrier", "carrier");
  requireTravelDate(request.date);
  airportsFor(dataset, [request.from, ...(request.via ?? []), request.to]);
  const programs = [...dataset.entities.values()]
    .filter((e) => e.kind === "program" && (stateOf(e, { asOf }) as { type?: string } | null)?.type === "airline")
    .map((e) => e.id)
    .filter((id) => canBook(dataset, id, request.carrier, { asOf }))
    .sort();
  const rank = (q: AwardQuote) => (q.status === "priced" ? (q.unit.kind === "points" ? 0 : 1) : q.status === "dynamic" ? 2 : 3);
  const lowest = (q: AwardQuote) => (q.status !== "priced" || q.unit.kind !== "points" ? 0 : typeof q.points === "number" ? q.points : q.points.min);
  return programs
    .map((program) => awardPrice(dataset, { ...request, program }, { asOf }))
    .filter((q) => q.status !== "not-bookable")
    .sort((a, b) => rank(a) - rank(b) || lowest(a) - lowest(b) || a.program.localeCompare(b.program));
}

export interface HotelChartState {
  program: string;
  pricing: "chart" | "dynamic" | "unknown";
  categories: Record<string, Record<string, number | null>> | null;
  dynamic: { floor: number | null; cap: number | null } | null;
  notes: { free_night: string | null; other: string | null };
}

export type HotelQuote =
  | { status: "priced"; program: string; points: number | { min: number; max: number }; season: string | null; verified: boolean; verified_as_of: string | null; sources: Source[]; notes: HotelChartState["notes"] }
  | { status: "dynamic"; program: string; floor: number | null; cap: number | null; verified: boolean; sources: Source[] }
  | { status: "unknown"; program: string; reason: "no-chart" | "no-category" | "no-price"; detail: string };

const seasonSlug = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

export function hotelPrice(dataset: Dataset, request: { program: string; category: string; season?: string }, opts: { asOf?: string } = {}): HotelQuote {
  const asOf = opts.asOf ?? today();
  const { program, category } = request;
  const season = request.season === undefined ? undefined : seasonSlug(request.season);
  requireKind(dataset, program, "program", "program");
  const entity = dataset.entities.get(`global/hotel-charts/${slugOf(program)}`);
  const state = entity?.kind === "hotel-chart" ? (stateOf(entity, { asOf }) as HotelChartState | null) : null;
  if (!entity || !state || state.pricing === "unknown") return { status: "unknown", program, reason: "no-chart", detail: `no hotel chart for ${program} as of ${asOf}` };
  const prov = provenance(entity, asOf);
  if (state.pricing === "dynamic") return { status: "dynamic", program, floor: state.dynamic?.floor ?? null, cap: state.dynamic?.cap ?? null, verified: prov.verified, sources: prov.sources };
  const seasons = state.categories?.[category];
  if (!seasons) return { status: "unknown", program, reason: "no-category", detail: `category "${category}" is not in ${entity.id}` };
  const missing = season === undefined ? Object.keys(seasons).filter((k) => typeof seasons[k] !== "number") : [];
  if (missing.length > 0) return { status: "unknown", program, reason: "no-price", detail: `no ${missing.join(", ")} price for category "${category}"; give a season` };
  const values = season === undefined ? Object.values(seasons).filter((v): v is number => typeof v === "number") : typeof seasons[season] === "number" ? [seasons[season] as number] : [];
  if (values.length === 0) return { status: "unknown", program, reason: "no-price", detail: `no ${season ?? "known"} price for category "${category}"` };
  const min = Math.min(...values);
  const max = Math.max(...values);
  return { status: "priced", program, points: min === max ? min : { min, max }, season: season ?? null, verified: prov.verified, verified_as_of: prov.verified_as_of, sources: prov.sources, notes: state.notes };
}
