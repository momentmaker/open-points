import { canonicalize } from "./canonical.js";
import type { Dataset } from "./dataset.js";
import { AIRPORTS_ID } from "./kinds.js";

export interface Airport {
  iata: string;
  name: string;
  country: string;
  region: string;
  lat: number;
  lon: number;
}

export interface ListedZone {
  countries: string[];
  regions: string[];
  regions_exclude: string[];
  airports_include: string[];
  airports_exclude: string[];
}

// Every airport no other zone of its set holds, minus airports in the except countries.
export interface RestZone {
  rest: true;
  except: string[];
}

export type Zone = ListedZone | RestZone;

export const isRestZone = (zone: Zone): zone is RestZone => "rest" in zone;

export const hasNoMembers = (zone: Zone): boolean => !isRestZone(zone) && zone.countries.length + zone.regions.length + zone.airports_include.length === 0;

const EARTH_RADIUS_MILES = 3958.8;

export function airportIndex(dataset: Dataset): Map<string, Airport> {
  const file = dataset.entities.get(AIRPORTS_ID)?.json as { airports?: Airport[] } | undefined;
  return new Map((file?.airports ?? []).map((a) => [a.iata, a]));
}

export function inZone(airport: Airport, zone: Zone): boolean {
  if (isRestZone(zone)) throw new Error(`inZone cannot place ${airport.iata} in a catch-all zone without its zone set; use zonesOf`);
  if (zone.airports_include.includes(airport.iata)) return true;
  if (zone.airports_exclude.includes(airport.iata)) return false;
  if (zone.regions.includes(airport.region)) return true;
  if (zone.regions_exclude.includes(airport.region)) return false;
  return zone.countries.includes(airport.country);
}

// Named zones come first: an airport falls to the catch-all only when no named zone holds it.
export function zonesOf(airport: Airport, zones: Record<string, Zone>): string[] {
  const slugs = Object.keys(zones).sort();
  const named = slugs.filter((slug) => !isRestZone(zones[slug]) && inZone(airport, zones[slug]));
  if (named.length > 0) return named;
  return slugs.filter((slug) => {
    const zone = zones[slug];
    return isRestZone(zone) && !zone.except.includes(airport.country);
  });
}

export const namedZones = (zones: Record<string, Zone>): Record<string, ListedZone> =>
  Object.fromEntries(Object.entries(zones).filter((entry): entry is [string, ListedZone] => !isRestZone(entry[1])));

const regionNames = new Intl.DisplayNames(["en"], { type: "region" });

// Codes Intl names that are not ISO 3166-1 countries: exceptionally or transitionally reserved, or user-assigned.
const NOT_ISO_COUNTRIES = new Set(["AC", "CP", "CQ", "DG", "EA", "EU", "EZ", "IC", "QO", "TA", "UN", "XA", "XB", "ZZ"]);

// Intl names deprecated aliases too (UK, SU, YU), so a code must also be its own canonical form.
export function isIsoCountry(code: string): boolean {
  if (!/^[A-Z]{2}$/.test(code) || NOT_ISO_COUNTRIES.has(code) || regionNames.of(code) === code) return false;
  return Intl.getCanonicalLocales(`und-${code}`)[0] === `und-${code}`;
}

export interface ZoneSet {
  zones: Record<string, Zone>;
  owner: "chart" | "tables";
  tables: number[];
}

// Zones of different sets are independent: partners' maps may list the same airport, so no
// zone operation ever compares zones across sets. Tables carrying identical maps share a set.
export function zoneSets(chartZones: Record<string, Zone> | null | undefined, tables: readonly { zones?: Record<string, Zone> }[]): ZoneSet[] {
  const sets: ZoneSet[] = [];
  const chartTables = tables.flatMap((t, i) => (t.zones === undefined ? [i] : []));
  if (chartZones) sets.push({ zones: chartZones, owner: "chart", tables: chartTables });
  const byContent = new Map<string, ZoneSet>();
  tables.forEach((t, i) => {
    if (t.zones === undefined) return;
    const key = JSON.stringify(canonicalize(t.zones));
    const seen = byContent.get(key);
    if (seen) seen.tables.push(i);
    else {
      const set: ZoneSet = { zones: t.zones, owner: "tables", tables: [i] };
      byContent.set(key, set);
      sets.push(set);
    }
  });
  return sets;
}

export function distanceMiles(a: Airport, b: Airport): number {
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * EARTH_RADIUS_MILES * Math.asin(Math.sqrt(h)));
}
