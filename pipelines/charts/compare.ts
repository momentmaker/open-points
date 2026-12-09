import type { AwardChartState, HotelChartState, Row, Table } from "../../src/awards.js";
import type { Airport } from "../../src/geo.js";
import { areaLabel, canonicalAwardState, canonicalHotelState, extractedZoneSets, inZoneMap, isSameCountry, slugify, upperSorted, type AwardExtraction, type ExtractedZoneSet } from "./extract.js";

const MAX_LISTED = 10;
export const MEMBER_LISTS = ["countries", "regions", "regions_exclude", "airports_include", "airports_exclude"] as const;

type Cells = Map<string, string>;

const carriersLabel = (t: Table): string => (typeof t.carriers === "object" ? t.carriers.carriers.join("+") : t.carriers);
const bandLabel = (r: Row): string => (r.distance ? `${r.distance.min}-${r.distance.max ?? "up"}` : "any");

function addUnique(cells: Cells, path: string, value: string): void {
  let key = path;
  for (let n = 2; cells.has(key); n += 1) key = `${path}#${n}`;
  cells.set(key, value);
}

function tableCells(tables: Table[] | null, cells: Cells): void {
  if (tables === null) {
    cells.set("tables", "none");
    return;
  }
  for (const table of tables) {
    const base = `tables[${carriersLabel(table)}, ${table.trip}, ${table.season ?? "all seasons"}${table.distance_basis ? `, ${table.distance_basis}` : ""}${table.zones ? ", own zones" : ""}${table.within === undefined ? "" : `, within ${areaLabel(table.within)}`}${table.tier ? `, ${table.tier.name}` : ""}${table.connections_change_price ? ", connections change price" : ""}]`;
    const seen = new Set<string>();
    for (const row of table.rows) {
      let rowKey = `${base}.${row.from ?? "any"}>${row.to ?? "any"} ${bandLabel(row)}`;
      for (let n = 2; seen.has(rowKey); n += 1) rowKey = `${rowKey.replace(/#\d+$/, "")}#${n}`;
      seen.add(rowKey);
      for (const [cabin, value] of Object.entries(row.prices)) addUnique(cells, `${rowKey}.${cabin}`, String(value));
      addUnique(cells, `${rowKey}.symmetric`, String(row.symmetric));
    }
  }
}

function awardCells(state: AwardChartState): Cells {
  const canonical = canonicalAwardState(state);
  const cells: Cells = new Map();
  cells.set("pricing", canonical.pricing);
  cells.set("unit", JSON.stringify(canonical.unit));
  cells.set("one_way", String(canonical.one_way));
  cells.set("distance_basis", String(canonical.distance_basis));
  cells.set("dynamic_carriers", JSON.stringify([...canonical.dynamic_carriers].sort()));
  tableCells(canonical.tables, cells);
  for (const [name, ranges] of Object.entries(canonical.seasons ?? {})) cells.set(`seasons.${name}`, JSON.stringify(ranges));
  return cells;
}

function hotelCells(state: HotelChartState): Cells {
  const canonical = canonicalHotelState(state);
  const cells: Cells = new Map([["pricing", canonical.pricing]]);
  for (const [category, seasons] of Object.entries(canonical.categories ?? {})) {
    for (const [season, value] of Object.entries(seasons)) cells.set(`categories.${category}.${season}`, JSON.stringify(value));
  }
  return cells;
}

function differences(first: Cells, second: Cells): string[] {
  const paths = [...new Set([...first.keys(), ...second.keys()])].sort();
  return paths.filter((p) => first.get(p) !== second.get(p)).map((p) => `${p}: run 1 ${first.get(p) ?? "absent"}, run 2 ${second.get(p) ?? "absent"}`);
}

function disagreementNotice(diffs: string[]): string[] {
  if (diffs.length === 0) return [];
  const listed = diffs.slice(0, MAX_LISTED);
  const more = diffs.length > MAX_LISTED ? [`and ${diffs.length - MAX_LISTED} more`] : [];
  return [`The two extractions disagree on ${diffs.length} ${diffs.length === 1 ? "cell" : "cells"}; the chart uses the first run\n${[...listed, ...more].map((d) => `  - ${d}`).join("\n")}`];
}

export const compareAwardRuns = (first: AwardChartState, second: AwardChartState): string[] => disagreementNotice(differences(awardCells(first), awardCells(second)));
export const compareHotelRuns = (first: HotelChartState, second: HotelChartState): string[] => disagreementNotice(differences(hotelCells(first), hotelCells(second)));

// The chart keeps run 1's tables, so a connections flag only run 2 sets would be lost and a
// connecting trip under-quoted; the flag fails toward unknown, as dynamic carriers do.
export function unionConnectionFlags(first: AwardChartState, second: AwardChartState): { state: AwardChartState; flagged: Table[] } {
  const sameTrips = (state: AwardChartState, t: Table): string => JSON.stringify([t.carriers, t.trip, t.season, t.distance_basis ?? state.distance_basis, t.within ?? null, t.tier ?? null]);
  const flaggedInSecond = new Set((second.tables ?? []).filter((t) => t.connections_change_price).map((t) => sameTrips(second, t)));
  const flagged: Table[] = [];
  const tables = first.tables?.map((t) => {
    if (t.connections_change_price || !flaggedInSecond.has(sameTrips(first, t))) return t;
    const table: Table = { ...t, connections_change_price: true };
    flagged.push(table);
    return table;
  });
  return { state: tables === undefined ? first : { ...first, tables }, flagged };
}

const MATCH_THRESHOLD = 0.5;

type ExtractedZone = AwardExtraction["zones"][number];

const memberSet = (zone: ExtractedZone): Set<string> =>
  new Set([...zone.countries, ...zone.regions, ...zone.airports_include].map((code) => code.trim().toUpperCase()));

function jaccard(a: Set<string>, b: Set<string>): number {
  const shared = [...a].filter((code) => b.has(code)).length;
  const total = new Set([...a, ...b]).size;
  return total === 0 ? 0 : shared / total;
}

const sharesMember = (a: Set<string>, b: Set<string>): boolean => [...a].some((code) => b.has(code));

const mapKey = (map: string | null): string | null => (map === null ? null : slugify(map));

function findZoneSet(x: AwardExtraction, key: string | null): ExtractedZoneSet | undefined {
  const found = extractedZoneSets(x).filter((set) => mapKey(set.map) === key);
  return found.length === 1 ? found[0] : undefined;
}

// A catch-all's listed codes mean nothing, so it pairs only with the other run's catch-all, never by members.
function matchZones(firstZones: ExtractedZone[], secondZones: ExtractedZone[], where: string): { mapping: Map<string, string>; notices: string[] } {
  const firstBySlug = new Map(firstZones.map((z) => [slugify(z.slug), z]));
  const firstMembers = new Map(firstZones.filter((z) => !z.rest).map((z) => [slugify(z.slug), memberSet(z)]));
  const firstCatchAlls = firstZones.filter((z) => z.rest).map((z) => slugify(z.slug));
  const claimedFirst = new Set<string>();
  const mapping = new Map<string, string>();
  const notices: string[] = [];
  const secondMembers = new Map<string, Set<string>>();
  const secondCatchAlls: string[] = [];
  for (const zone of secondZones) {
    const key = slugify(zone.slug);
    const members = memberSet(zone);
    if (zone.rest) secondCatchAlls.push(key);
    else secondMembers.set(key, members);
    const theirs = firstBySlug.get(key);
    if (theirs === undefined || claimedFirst.has(key)) continue;
    claimedFirst.add(key);
    mapping.set(key, key);
    if (theirs.rest !== zone.rest) {
      notices.push(`run 1 and run 2 both name zone ${key}${where}, but only run ${theirs.rest ? 1 : 2} makes it the catch-all; check it`);
      continue;
    }
    const theirMembers = memberSet(theirs);
    if (!zone.rest && (members.size > 0 || theirMembers.size > 0) && jaccard(members, theirMembers) < MATCH_THRESHOLD) notices.push(`run 1 and run 2 both name zone ${key}${where} but list different members; check it`);
  }
  const pairs: { from: string; to: string; score: number }[] = [];
  if (firstCatchAlls.length === 1) pairs.push(...secondCatchAlls.filter((from) => !mapping.has(from)).map((from) => ({ from, to: firstCatchAlls[0], score: 1 })));
  for (const [from, members] of secondMembers) {
    if (mapping.has(from)) continue;
    const scored = [...firstMembers].map(([to, theirs]) => ({ from, to, score: jaccard(members, theirs) })).filter((p) => p.score >= MATCH_THRESHOLD);
    const best = Math.max(0, ...scored.map((p) => p.score));
    const top = scored.filter((p) => p.score === best);
    if (top.length !== 1) continue;
    const overlapping = [...firstMembers].filter(([, theirs]) => sharesMember(members, theirs)).map(([to]) => to);
    if (overlapping.some((to) => to !== top[0].to)) continue;
    pairs.push(top[0]);
  }
  pairs.sort((x, y) => y.score - x.score || x.to.localeCompare(y.to) || x.from.localeCompare(y.from));
  for (const pair of pairs) {
    if (claimedFirst.has(pair.to) || mapping.has(pair.from)) continue;
    claimedFirst.add(pair.to);
    mapping.set(pair.from, pair.to);
  }
  return { mapping, notices };
}

export function alignZones(first: AwardExtraction, second: AwardExtraction): { aligned: AwardExtraction; notices: string[] } {
  const aligned = structuredClone(second);
  const notices: string[] = [];
  for (const set of extractedZoneSets(aligned)) {
    const key = mapKey(set.map);
    const theirs = findZoneSet(first, key);
    if (theirs === undefined || findZoneSet(aligned, key)?.zones !== set.zones) continue;
    const where = inZoneMap(key);
    const { mapping, notices: found } = matchZones(theirs.zones, set.zones, where);
    const renamed = [...mapping].filter(([from, to]) => from !== to);
    notices.push(...found, ...renamed.map(([from, to]) => `run 2 zone ${from} matched run 1 zone ${to}${where}`));
    if (renamed.length === 0) continue;
    const rename = (name: string | null): string | null => (name === null ? null : (mapping.get(slugify(name)) ?? name));
    for (const zone of set.zones) zone.slug = mapping.get(slugify(zone.slug)) ?? zone.slug;
    for (const table of aligned.tables.filter((t) => mapKey(t.zone_map) === key)) {
      if (table.within !== null && !isSameCountry(table.within) && table.within.zone) table.within.zone = rename(table.within.zone);
      for (const row of table.rows) {
        row.from = rename(row.from);
        row.to = rename(row.to);
      }
    }
  }
  return { aligned, notices };
}

// Curated chart zones apply to the chart's zones only: a partner's map that shares a slug is a different
// zone, curated under its map's name instead.
export function curatedZoneHome(slug: string, chart: Set<string>, tableSets: Set<string>[]): "chart" | "table-only" | "none" {
  if (chart.has(slug)) return "chart";
  return tableSets.some((zones) => zones.has(slug)) ? "table-only" : "none";
}

// A catch-all never gains members from run 2; only the countries it excepts are united.
function unionExcept(zone: ExtractedZone, theirs: ExtractedZone, label: string): string[] {
  const before = zone.except ?? [];
  const fresh = upperSorted(theirs.except ?? []).filter((code) => !before.includes(code));
  zone.except = upperSorted([...before, ...fresh]);
  return fresh.length > 0 ? [`Zone ${label}: run 2 added except ${fresh.join(", ")}`] : [];
}

const countriesOf = (zone: ExtractedZone, airports: Map<string, Airport> | undefined): string[] =>
  upperSorted([...zone.countries, ...zone.regions.map((code) => code.trim().split("-")[0]), ...zone.airports_include.flatMap((code) => airports?.get(code.trim().toUpperCase())?.country ?? [])]);

// A zone only run 2 found is not added, so its airports would fall to run 1's catch-all at a guessed
// price; the countries no run 1 named zone lists are excepted instead, so trips there are unknown.
function exceptZoneOnlyInRun2(zones: ExtractedZone[], key: string, theirs: ExtractedZone, where: string, airports: Map<string, Airport> | undefined): string {
  const catchAlls = zones.filter((z) => z.rest);
  const held = new Set(zones.filter((z) => !z.rest).flatMap((z) => z.countries.map((code) => code.trim().toUpperCase())));
  const excepted = theirs.rest || catchAlls.length === 0 ? [] : countriesOf(theirs, airports).filter((code) => !held.has(code));
  for (const catchAll of catchAlls) catchAll.except = upperSorted([...(catchAll.except ?? []), ...excepted]);
  const because = excepted.length > 0 ? `, so the catch-all zone ${catchAlls.map((z) => slugify(z.slug)).join(", ")} excepts ${excepted.join(", ")} and trips there are unknown` : "";
  return `run 2 also found zone ${key}${where}; not added${because}`;
}

// Curated zone slugs by zone map name, null for the chart's zones.
export type CuratedSlugs = Map<string | null, Set<string>>;

export function unionZones(first: AwardExtraction, second: AwardExtraction, replaced: CuratedSlugs = new Map(), airports?: Map<string, Airport>): { extraction: AwardExtraction; notices: string[] } {
  const extraction = structuredClone(first);
  const notices: string[] = [];
  const sets = extractedZoneSets(extraction);
  const curatedHere = (key: string, set: ExtractedZoneSet): boolean => replaced.get(mapKey(set.map))?.has(key) === true;
  for (const set of sets) {
    const mapName = mapKey(set.map);
    const where = inZoneMap(mapName);
    const other = findZoneSet(second, mapName);
    if (other === undefined || findZoneSet(extraction, mapName)?.zones !== set.zones) continue;
    const secondBySlug = new Map(other.zones.map((z) => [slugify(z.slug), z]));
    const seen = new Set<string>();
    for (const zone of set.zones) {
      const key = slugify(zone.slug);
      seen.add(key);
      const theirs = secondBySlug.get(key);
      if (!theirs) continue;
      if (zone.rest || theirs.rest) {
        if (zone.rest && theirs.rest) notices.push(...unionExcept(zone, theirs, `${key}${where}`));
        continue;
      }
      const added: string[] = [];
      for (const list of MEMBER_LISTS) {
        const before = new Set(zone[list].map((code) => code.trim().toUpperCase()));
        const merged = new Set([...before, ...theirs[list].map((code) => code.trim().toUpperCase())]);
        const fresh = [...merged].filter((code) => !before.has(code));
        if (fresh.length > 0) added.push(`${list} ${fresh.join(", ")}`);
        zone[list] = [...merged].sort();
      }
      if (added.length > 0 && !curatedHere(key, set)) notices.push(`Zone ${key}${where}: run 2 added ${added.join("; ")}`);
    }
    notices.push(...[...secondBySlug].filter(([key]) => !seen.has(key)).map(([key, theirs]) => exceptZoneOnlyInRun2(set.zones, key, theirs, where, airports)));
  }
  const firstMaps = new Set(extraction.zone_maps.map((m) => slugify(m.name)));
  notices.push(...[...new Set(second.zone_maps.map((m) => slugify(m.name)))].filter((name) => !firstMaps.has(name)).map((name) => `run 2 also found zone map ${name}; not added`));
  return { extraction, notices };
}
