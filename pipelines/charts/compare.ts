import type { AwardChartState, HotelChartState, Row, Table } from "../../src/awards.js";
import { canonicalAwardState, canonicalHotelState, extractedZoneSets, inZoneMap, slugify, type AwardExtraction, type ExtractedZoneSet } from "./extract.js";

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
    const base = `tables[${carriersLabel(table)}, ${table.trip}, ${table.season ?? "all seasons"}${table.distance_basis ? `, ${table.distance_basis}` : ""}${table.zones ? ", own zones" : ""}]`;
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

function matchZones(firstZones: ExtractedZone[], secondZones: ExtractedZone[], where: string): { mapping: Map<string, string>; notices: string[] } {
  const firstMembers = new Map(firstZones.map((z) => [slugify(z.slug), memberSet(z)]));
  const claimedFirst = new Set<string>();
  const mapping = new Map<string, string>();
  const notices: string[] = [];
  const secondMembers = new Map<string, Set<string>>();
  for (const zone of secondZones) {
    const key = slugify(zone.slug);
    const members = memberSet(zone);
    secondMembers.set(key, members);
    const theirs = firstMembers.get(key);
    if (theirs === undefined || claimedFirst.has(key)) continue;
    claimedFirst.add(key);
    mapping.set(key, key);
    if ((members.size > 0 || theirs.size > 0) && jaccard(members, theirs) < MATCH_THRESHOLD) notices.push(`run 1 and run 2 both name zone ${key}${where} but list different members; check it`);
  }
  const pairs: { from: string; to: string; score: number }[] = [];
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
      for (const row of table.rows) {
        row.from = rename(row.from);
        row.to = rename(row.to);
      }
    }
  }
  return { aligned, notices };
}

export function curatedZoneHome(slug: string, chart: Set<string>, tableSets: Set<string>[]): { home: "chart" } | { home: "table"; set: number } | { home: "none" } | { home: "ambiguous"; sets: number[] } {
  if (chart.has(slug)) return { home: "chart" };
  const sets = tableSets.flatMap((zones, i) => (zones.has(slug) ? [i] : []));
  if (sets.length === 0) return { home: "none" };
  return sets.length === 1 ? { home: "table", set: sets[0] } : { home: "ambiguous", sets };
}

export function unionZones(first: AwardExtraction, second: AwardExtraction, replaced: Set<string> = new Set()): { extraction: AwardExtraction; notices: string[] } {
  const extraction = structuredClone(first);
  const notices: string[] = [];
  const sets = extractedZoneSets(extraction);
  const slugsOf = (set: ExtractedZoneSet): Set<string> => new Set(set.zones.map((z) => slugify(z.slug)));
  const tableSets = sets.filter((set) => set.map !== null);
  const curatedHere = (key: string, set: ExtractedZoneSet): boolean => {
    if (!replaced.has(key)) return false;
    const home = curatedZoneHome(key, slugsOf(sets[0]), tableSets.map(slugsOf));
    return set.map === null ? home.home === "chart" : home.home === "table" && tableSets[home.set].zones === set.zones;
  };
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
    notices.push(...[...secondBySlug.keys()].filter((key) => !seen.has(key)).map((key) => `run 2 also found zone ${key}${where}; not added`));
  }
  const firstMaps = new Set(extraction.zone_maps.map((m) => slugify(m.name)));
  notices.push(...[...new Set(second.zone_maps.map((m) => slugify(m.name)))].filter((name) => !firstMaps.has(name)).map((name) => `run 2 also found zone map ${name}; not added`));
  return { extraction, notices };
}
