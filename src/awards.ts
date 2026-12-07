import { stateOf, type Dataset, type Entity } from "./dataset.js";
import { toWindow } from "./dates.js";
import { airportIndex, distanceMiles, zonesOf, type Airport, type Zone } from "./geo.js";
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
export type CarrierSet = "own" | "partners" | "all" | { carriers: string[] };
export interface Table {
  carriers: CarrierSet;
  trip: "one-way" | "round-trip";
  season: string | null;
  rows: Row[];
}
export interface Notes {
  stopovers: string | null;
  open_jaw: string | null;
  mixed_cabin: string | null;
}
export interface AwardChartState {
  program: string;
  pricing: "chart" | "dynamic" | "unknown";
  one_way: "allowed" | "half-round-trip" | "not-allowed" | null;
  zones: Record<string, Zone> | null;
  tables: Table[] | null;
  distance_basis: "trip" | "segment" | null;
  seasons: Record<string, { start: string; end: string }[]> | null;
  surcharges: { default: Level; by_carrier: Record<string, { level: Level; typical_usd: number | null }> };
  dynamic: { floor: Prices | null; cap: Prices | null } | null;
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

export type AwardQuote =
  | {
      status: "priced";
      program: string;
      points: number | { min: number; max: number };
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
  | { status: "dynamic"; program: string; floor: number | null; cap: number | null; verified: boolean; sources: Source[] }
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
  for (const [from, to] of legs) {
    const distance = tripDistance ?? distanceMiles(from, to);
    let zoneFrom: string | null = null;
    let zoneTo: string | null = null;
    if (state.zones) {
      zoneFrom = zonesOf(from, state.zones)[0] ?? null;
      zoneTo = zonesOf(to, state.zones)[0] ?? null;
      const missing = zoneFrom === null ? from : zoneTo === null ? to : null;
      if (missing) return { kind: "unknown", reason: "no-zone", detail: `${missing.iata} is in no zone of this chart` };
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

function matchingTables(state: AwardChartState, carrier: string, own: boolean): Table[] {
  const all = state.tables ?? [];
  const listed = all.filter((t) => typeof t.carriers === "object" && t.carriers.carriers.includes(carrier));
  if (listed.length > 0) return listed;
  return all.filter((t) => t.carriers === "all" || t.carriers === (own ? "own" : "partners"));
}

function pickTables(state: AwardChartState, carrier: string, own: boolean): Table[] {
  return matchingTables(state, carrier, own).filter((t) => t.season === null);
}

function tripUnit(trip: Table["trip"], oneWay: AwardChartState["one_way"], points: number) {
  if (trip === "one-way") return { points, trip: "one-way" as const, halved: false };
  if (oneWay === "half-round-trip" || oneWay === "allowed") return { points: Math.ceil(points / 2), trip: "one-way" as const, halved: true };
  return { points, trip: "round-trip" as const, halved: false };
}

export function awardPrice(dataset: Dataset, request: AwardRequest, opts: { asOf?: string } = {}): AwardQuote {
  const asOf = opts.asOf ?? today();
  const { program, cabin, carrier } = request;
  requireKind(dataset, program, "program", "program");
  requireKind(dataset, carrier, "carrier", "carrier");
  const stops = airportsFor(dataset, [request.from, request.to]);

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
    return { status: "dynamic", program, floor: pick(state.dynamic?.floor), cap: pick(state.dynamic?.cap), verified: prov.verified, sources: prov.sources };
  }

  const programState = stateOf(dataset.entities.get(program) as Entity, { asOf }) as { operator?: string } | null;
  const own = programState?.operator === carrier;
  const tables = pickTables(state, carrier, own);
  if (tables.length === 0) return { status: "unknown", program, reason: "no-row", detail: `no ${own ? "own-flight" : "partner"} table in ${entity.id}` };
  const distance = distanceMiles(stops[0], stops[1]);
  const table = tables[0];
  const result = priceTable(state, table, [[stops[0], stops[1]]], distance, cabin);
  if (result.kind === "none") return { status: "not-bookable", program, reason: "cabin" };
  if (result.kind === "unknown") return { status: "unknown", program, reason: result.reason, detail: result.detail };
  const unit = tripUnit(table.trip, state.one_way, result.points);
  return {
    status: "priced",
    program,
    ...unit,
    zones: result.zones,
    distance,
    near_band_edge: result.nearEdge,
    season: table.season,
    surcharges: state.surcharges.by_carrier[carrier] ?? { level: state.surcharges.default, typical_usd: null },
    verified: prov.verified,
    verified_as_of: prov.verified_as_of,
    sources: prov.sources,
    notes: state.notes,
  };
}
