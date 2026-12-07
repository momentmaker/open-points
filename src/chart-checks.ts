import { statesOf } from "./checks.js";
import { stateOf, type Dataset, type Issue } from "./dataset.js";
import { airportIndex, zonesOf, type Airport, type Zone } from "./geo.js";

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
  rows: ChartRow[];
}
interface ChartState {
  program: string;
  zones?: Record<string, Zone> | null;
  tables?: ChartTable[] | null;
  seasons?: Record<string, { start: string; end: string }[]> | null;
}

const slugOf = (id: string): string => id.slice(id.lastIndexOf("/") + 1);

const overlaps = (a: Band | null, b: Band | null): boolean =>
  Math.max(a?.min ?? 0, b?.min ?? 0) < Math.min(a?.max ?? Infinity, b?.max ?? Infinity);

const samePair = (a: ChartRow, b: ChartRow): boolean =>
  (a.from === b.from && a.to === b.to) || ((a.symmetric || b.symmetric) && a.from === b.to && a.to === b.from);

const isDistanceOnly = (row: ChartRow): boolean => row.from === null && row.to === null && row.distance !== null;

function checkTables(state: ChartState, report: (message: string) => void): void {
  const zones = state.zones ?? null;
  const zoneKeys = new Set(Object.keys(zones ?? {}));
  const seasonKeys = new Set(Object.keys(state.seasons ?? {}));
  for (const [key, ranges] of Object.entries(state.seasons ?? {})) {
    for (const range of ranges) if (range.start > range.end) report(`season "${key}" range ${range.start} → ${range.end} ends before it starts`);
  }
  const firstWithKey = new Map<string, number>();
  (state.tables ?? []).forEach((table, t) => {
    const key = JSON.stringify([table.carriers, table.trip, table.season]);
    const first = firstWithKey.get(key);
    if (first === undefined) firstWithKey.set(key, t);
    else report(`tables[${first}] and tables[${t}] have the same carriers, trip and season; merge them`);
    if (table.season !== null && !seasonKeys.has(table.season)) report(`tables[${t}] uses season "${table.season}", which is not in seasons`);
    const distanceOnly = table.rows.filter(isDistanceOnly);
    if (zones !== null && distanceOnly.length > 0 && distanceOnly.length < table.rows.length) {
      report(`tables[${t}] mixes zone rows and distance-only rows; split them`);
    }
    table.rows.forEach((row, r) => {
      const allowedDistanceOnly = zones !== null && isDistanceOnly(row);
      for (const end of allowedDistanceOnly ? [] : [row.from, row.to]) {
        if (zones === null && end !== null) report(`tables[${t}].rows[${r}] names zone "${end}" but the chart has no zones`);
        if (zones !== null && (end === null || !zoneKeys.has(end))) report(`tables[${t}].rows[${r}] names zone "${end}", which is not in zones`);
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
}

function checkZoneOverlap(zones: Record<string, Zone>, airports: Airport[], report: (message: string) => void): void {
  const clashes = new Map<string, string[]>();
  for (const airport of airports) {
    const found = zonesOf(airport, zones);
    if (found.length < 2) continue;
    const key = found.map((z) => `"${z}"`).join(" and ");
    clashes.set(key, [...(clashes.get(key) ?? []), airport.iata]);
  }
  for (const [pair, codes] of clashes) {
    const more = codes.length > 5 ? ` and ${codes.length - 5} more` : "";
    report(`zones ${pair} both contain ${codes.slice(0, 5).join(", ")}${more}`);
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
      checkTables(state, report);
      if (state.zones) checkZoneOverlap(state.zones, airports, report);
    }
  }
  return issues;
}
