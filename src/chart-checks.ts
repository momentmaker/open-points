import { SAME_COUNTRY } from "./awards.js";
import { canonicalize } from "./canonical.js";
import { statesOf } from "./checks.js";
import { isValidMonthDay } from "./dates.js";
import { stateOf, type Dataset, type Issue } from "./dataset.js";
import { airportIndex, hasNoMembers, isIsoCountry, isRestZone, namedZones, zoneSets, zonesOf, type Airport, type Zone } from "./geo.js";

interface Band {
  min: number;
  max: number | null;
}
interface ChartRow {
  from: string | null;
  to: string | null;
  symmetric: boolean;
  distance: Band | null;
}
interface ChartTable {
  carriers: unknown;
  trip: string;
  season: string | null;
  distance_basis?: string;
  zones?: Record<string, Zone>;
  within?: unknown;
  tier?: { name: string; rank: number };
  rows: ChartRow[];
}
interface ChartState {
  program: string;
  zones?: Record<string, Zone> | null;
  distance_basis?: string | null;
  tables?: ChartTable[] | null;
  seasons?: Record<string, { start: string; end: string; recurring?: true }[]> | null;
}

const slugOf = (id: string): string => id.slice(id.lastIndexOf("/") + 1);

const overlaps = (a: Band | null, b: Band | null): boolean =>
  Math.max(a?.min ?? 0, b?.min ?? 0) < Math.min(a?.max ?? Infinity, b?.max ?? Infinity);

const samePair = (a: ChartRow, b: ChartRow): boolean =>
  (a.from === b.from && a.to === b.to) || ((a.symmetric || b.symmetric) && a.from === b.to && a.to === b.from);

const isDistanceOnly = (row: ChartRow): boolean => row.from === null && row.to === null && row.distance !== null;

const isDistanceOnlyTable = (table: ChartTable): boolean => table.rows.length > 0 && table.rows.every(isDistanceOnly);
const isZoneTable = (table: ChartTable): boolean => !isDistanceOnlyTable(table) && table.rows.some((r) => r.from !== null || r.to !== null);

const canonicalJson = (value: unknown): string => JSON.stringify(canonicalize(value ?? null));

function areaKey(within: unknown): unknown {
  if (within === null || typeof within !== "object") return within ?? null;
  return Object.fromEntries(Object.entries(within).map(([list, codes]) => [list, Array.isArray(codes) ? [...codes].sort() : codes]));
}

function carrierList(carriers: unknown): string[] | null {
  const list = (carriers as { carriers?: unknown } | null)?.carriers;
  return Array.isArray(list) ? (list as string[]) : null;
}

function carriersClash(a: unknown, b: unknown, operator: string | undefined): boolean {
  if (a === "all" || b === "all") return true;
  const listA = carrierList(a);
  const listB = carrierList(b);
  if (listA && listB) return listA.some((c) => listB.includes(c));
  const [list, general] = listA ? [listA, b] : listB ? [listB, a] : [null, null];
  if (list === null) return a === b;
  if (operator === undefined) return true;
  return general === "own" ? list.includes(operator) : list.some((c) => c !== operator);
}

function checkTableClashes(tables: ChartTable[], operator: string | undefined, report: (message: string) => void): void {
  tables.forEach((distanceTable, d) => {
    if (!isDistanceOnlyTable(distanceTable)) return;
    tables.forEach((zoneTable, z) => {
      if (isZoneTable(zoneTable) && distanceTable.tier?.rank === zoneTable.tier?.rank && canonicalJson(areaKey(distanceTable.within)) === canonicalJson(areaKey(zoneTable.within)) && carriersClash(distanceTable.carriers, zoneTable.carriers, operator)) {
        report(`tables[${Math.min(d, z)}] and tables[${Math.max(d, z)}] price the same carriers by zone and by distance; keep one`);
      }
    });
  });
}

// Tables that match the same trips are either price tiers of one route, sharing its zone map, or one table split in two.
function checkSameTrips(tables: ChartTable[], earlier: number[], t: number, report: (message: string) => void): void {
  const table = tables[t];
  const first = earlier[0];
  const sameZones = canonicalJson(tables[first].zones) === canonicalJson(table.zones);
  if (!sameZones) report(`tables[${first}] and tables[${t}] use different zone maps; one carrier set can use one zone map per trip and season`);
  const mixed = earlier.find((e) => (tables[e].tier === undefined) !== (table.tier === undefined));
  const sameRank = earlier.find((e) => table.tier !== undefined && tables[e].tier?.rank === table.tier.rank);
  if (mixed !== undefined) report(`tables[${mixed}] and tables[${t}] match the same trips; give both a tier or neither`);
  else if (sameRank !== undefined) report(`tables[${sameRank}] and tables[${t}] match the same trips and both have tier rank ${table.tier?.rank}`);
  else if (table.tier === undefined && sameZones) report(`tables[${first}] and tables[${t}] have the same carriers, trip and season; merge them`);
}

function checkTables(state: ChartState, operator: string | undefined, report: (message: string) => void): void {
  const seasonKeys = new Set(Object.keys(state.seasons ?? {}));
  for (const [key, ranges] of Object.entries(state.seasons ?? {})) {
    for (const range of ranges) {
      if (range.recurring) {
        if (!isValidMonthDay(range.start) || !isValidMonthDay(range.end)) report(`season "${key}" recurring range ${range.start} → ${range.end} has an impossible month and day`);
      } else if (range.start > range.end) report(`season "${key}" range ${range.start} → ${range.end} ends before it starts`);
    }
  }
  const sameTrips = new Map<string, number[]>();
  const tables = state.tables ?? [];
  tables.forEach((table, t) => {
    const key = canonicalJson([table.carriers, table.trip, table.season, table.distance_basis ?? state.distance_basis ?? null, areaKey(table.within)]);
    const group = sameTrips.get(key) ?? [];
    sameTrips.set(key, [...group, t]);
    if (group.length > 0) checkSameTrips(tables, group, t, report);
    if (table.season !== null && !seasonKeys.has(table.season)) report(`tables[${t}] uses season "${table.season}", which is not in seasons`);
    const zones = table.zones ?? state.zones ?? null;
    const zoneKeys = new Set(Object.keys(zones ?? {}));
    const zoneSetName = table.zones ? "the table's zones" : "zones";
    if (typeof table.within === "string" && table.within !== SAME_COUNTRY) {
      if (zones === null) report(`tables[${t}] is limited to zone "${table.within}" but the chart has no zones`);
      else if (!zoneKeys.has(table.within)) report(`tables[${t}] is limited to zone "${table.within}", which is not in ${zoneSetName}`);
      else if (hasNoMembers(zones[table.within])) report(`tables[${t}] is limited to zone "${table.within}", which has no members`);
    }
    const withBand = table.rows.filter(isDistanceOnly).length;
    const namingZones = table.rows.filter((r) => r.from !== null || r.to !== null).length;
    if (zones !== null && withBand > 0 && namingZones > 0) {
      report(`tables[${t}] mixes zone rows and distance-only rows; split them`);
    }
    table.rows.forEach((row, r) => {
      const allowedDistanceOnly = zones !== null && isDistanceOnly(row);
      for (const end of allowedDistanceOnly ? [] : [row.from, row.to]) {
        if (zones === null && end !== null) report(`tables[${t}].rows[${r}] names zone "${end}" but the chart has no zones`);
        if (zones !== null && (end === null || !zoneKeys.has(end))) report(`tables[${t}].rows[${r}] names zone "${end}", which is not in ${zoneSetName}`);
      }
      if (zones === null && row.distance === null) report(`tables[${t}].rows[${r}] has neither zones nor a distance band`);
      if (row.distance && row.distance.max !== null && row.distance.max <= row.distance.min) report(`tables[${t}].rows[${r}] distance band ${row.distance.min}–${row.distance.max} is empty`);
      for (let o = 0; o < r; o++) {
        if (samePair(row, table.rows[o]) && overlaps(row.distance, table.rows[o].distance)) {
          report(`tables[${t}].rows[${o}] and rows[${r}] both price ${row.from ?? "any"} → ${row.to ?? "any"} over the same distances`);
        }
      }
    });
  });
  if (zoneSets(state.zones, tables).length > 0) checkTableClashes(tables, operator, report);
}

function checkCatchAll(zones: Record<string, Zone>, owner: string, airports: Airport[], report: (message: string) => void): void {
  const rests = Object.keys(zones).filter((slug) => isRestZone(zones[slug])).sort();
  if (rests.length > 1) report(`${owner}zones ${rests.map((slug) => `"${slug}"`).join(" and ")} are both catch-all zones; keep one`);
  for (const slug of rests) {
    const zone = zones[slug];
    const notIso = isRestZone(zone) ? zone.except.filter((code) => !isIsoCountry(code)) : [];
    if (notIso.length > 0) report(`${owner}catch-all zone "${slug}" excepts ${notIso.join(", ")}, which ${notIso.length === 1 ? "is not an ISO 3166-1 country code" : "are not ISO 3166-1 country codes"}; if a named zone listed it, fix the code there, since the country meant falls to the catch-all`);
  }
  if (rests.length === 0) return;
  const airportRegions = new Set(airports.map((a) => a.region));
  for (const [slug, zone] of Object.entries(namedZones(zones))) {
    const notIso = [...zone.countries.filter((code) => !isIsoCountry(code)), ...zone.regions.filter((code) => !isIsoCountry(code.split("-")[0]))];
    if (notIso.length > 0) report(`${owner}zone "${slug}" lists ${notIso.join(", ")}, which name no ISO 3166-1 country; the country meant would be priced from catch-all zone "${rests[0]}"`);
    const noAirport = airports.length > 0 ? zone.regions.filter((code) => isIsoCountry(code.split("-")[0]) && !airportRegions.has(code)) : [];
    if (noAirport.length > 0) report(`${owner}zone "${slug}" lists ${noAirport.join(", ")}, which no airport in the airports table has; its airports would be priced from catch-all zone "${rests[0]}"`);
  }
}

// The catch-all holds only airports no named zone does, so it never overlaps one.
function checkZoneOverlap(zones: Record<string, Zone>, owner: string, airports: Airport[], report: (message: string) => void): void {
  const clashes = new Map<string, string[]>();
  const named = namedZones(zones);
  for (const airport of airports) {
    const found = zonesOf(airport, named);
    if (found.length < 2) continue;
    const key = found.map((z) => `"${z}"`).join(" and ");
    clashes.set(key, [...(clashes.get(key) ?? []), airport.iata]);
  }
  for (const [pair, codes] of clashes) {
    const more = codes.length > 5 ? ` and ${codes.length - 5} more` : "";
    report(`${owner}zones ${pair} both contain ${codes.slice(0, 5).join(", ")}${more}`);
  }
}

export function checkCharts(dataset: Dataset): Issue[] {
  const issues: Issue[] = [];
  const airports = [...airportIndex(dataset).values()];
  for (const entity of dataset.entities.values()) {
    if (entity.kind !== "award-chart" && entity.kind !== "hotel-chart") continue;
    const seen = new Set<string>();
    const report = (message: string) => {
      if (seen.has(message)) return;
      seen.add(message);
      issues.push({ file: entity.file, message });
    };
    const expectedType = entity.kind === "award-chart" ? "airline" : "hotel";
    for (const state of statesOf(entity) as unknown as ChartState[]) {
      if (slugOf(state.program) !== slugOf(entity.id)) report(`program ${state.program} does not match the chart's id; expected global/programs/${slugOf(entity.id)}`);
      const program = dataset.entities.get(state.program);
      const type = program?.kind === "program" ? (stateOf(program) as { type?: string } | null)?.type : undefined;
      if (type !== undefined && type !== expectedType) report(`program ${state.program} is a ${type} program; a ${entity.kind} needs a ${expectedType} program`);
      if (entity.kind === "hotel-chart") continue;
      const operator = program?.kind === "program" ? (stateOf(program) as { operator?: string } | null)?.operator : undefined;
      checkTables(state, operator, report);
      for (const set of zoneSets(state.zones, state.tables ?? [])) {
        const owner = set.owner === "chart" ? "" : `${set.tables.map((t) => `tables[${t}]`).join(", ")} `;
        if (Object.hasOwn(set.zones, SAME_COUNTRY)) report(`${owner}zone "${SAME_COUNTRY}" has the name same-country tables use; rename it`);
        checkCatchAll(set.zones, owner, airports, report);
        checkZoneOverlap(set.zones, owner, airports, report);
      }
    }
  }
  return issues;
}
