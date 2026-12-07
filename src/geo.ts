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

export interface Zone {
  countries: string[];
  regions: string[];
  regions_exclude: string[];
  airports_include: string[];
  airports_exclude: string[];
}

const EARTH_RADIUS_MILES = 3958.8;

export function airportIndex(dataset: Dataset): Map<string, Airport> {
  const file = dataset.entities.get(AIRPORTS_ID)?.json as { airports?: Airport[] } | undefined;
  return new Map((file?.airports ?? []).map((a) => [a.iata, a]));
}

export function inZone(airport: Airport, zone: Zone): boolean {
  if (zone.airports_include.includes(airport.iata)) return true;
  if (zone.airports_exclude.includes(airport.iata)) return false;
  if (zone.regions.includes(airport.region)) return true;
  if (zone.regions_exclude.includes(airport.region)) return false;
  return zone.countries.includes(airport.country);
}

export function zonesOf(airport: Airport, zones: Record<string, Zone>): string[] {
  return Object.keys(zones)
    .filter((slug) => inZone(airport, zones[slug]))
    .sort();
}

export function distanceMiles(a: Airport, b: Airport): number {
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * EARTH_RADIUS_MILES * Math.asin(Math.sqrt(h)));
}
