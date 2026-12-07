import type { AwardChartState, HotelChartState, Row, Table } from "../../src/awards.js";
import { canonicalAwardState, canonicalHotelState, slugify, type AwardExtraction } from "./extract.js";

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
    const base = `tables[${carriersLabel(table)}, ${table.trip}, ${table.season ?? "all seasons"}]`;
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

const memberSet = (zone: AwardExtraction["zones"][number]): Set<string> =>
  new Set([...zone.countries, ...zone.regions, ...zone.airports_include].map((code) => code.trim().toUpperCase()));

function jaccard(a: Set<string>, b: Set<string>): number {
  const shared = [...a].filter((code) => b.has(code)).length;
  const total = new Set([...a, ...b]).size;
  return total === 0 ? 0 : shared / total;
}

export function alignZones(first: AwardExtraction, second: AwardExtraction): { aligned: AwardExtraction; notices: string[] } {
  const firstZones = new Map(first.zones.map((z) => [slugify(z.slug), z]));
  const claimed = new Set<string>();
  const mapping = new Map<string, string>();
  for (const zone of second.zones) {
    const key = slugify(zone.slug);
    if (firstZones.has(key) && !claimed.has(key)) {
      claimed.add(key);
      mapping.set(key, key);
    }
  }
  for (const zone of second.zones) {
    const key = slugify(zone.slug);
    if (mapping.has(key)) continue;
    const members = memberSet(zone);
    let best: { slug: string; score: number } | null = null;
    for (const [slug, candidate] of firstZones) {
      if (claimed.has(slug)) continue;
      const score = jaccard(members, memberSet(candidate));
      if (score >= MATCH_THRESHOLD && (best === null || score > best.score)) best = { slug, score };
    }
    if (best) {
      claimed.add(best.slug);
      mapping.set(key, best.slug);
    }
  }
  const renamed = [...mapping].filter(([from, to]) => from !== to);
  if (renamed.length === 0) return { aligned: second, notices: [] };
  const rename = (name: string | null): string | null => (name === null ? null : (mapping.get(slugify(name)) ?? name));
  const aligned = structuredClone(second);
  for (const zone of aligned.zones) zone.slug = mapping.get(slugify(zone.slug)) ?? zone.slug;
  for (const table of aligned.tables) {
    for (const row of table.rows) {
      row.from = rename(row.from);
      row.to = rename(row.to);
    }
  }
  return { aligned, notices: renamed.map(([from, to]) => `run 2 zone ${from} matched run 1 zone ${to}`) };
}

export function unionZones(first: AwardExtraction, second: AwardExtraction, replaced: Set<string> = new Set()): { extraction: AwardExtraction; notices: string[] } {
  const extraction = structuredClone(first);
  const notices: string[] = [];
  const secondBySlug = new Map(second.zones.map((z) => [slugify(z.slug), z]));
  const seen = new Set<string>();
  for (const zone of extraction.zones) {
    const key = slugify(zone.slug);
    seen.add(key);
    const other = secondBySlug.get(key);
    if (!other) continue;
    const added: string[] = [];
    for (const list of MEMBER_LISTS) {
      const before = new Set(zone[list].map((code) => code.trim().toUpperCase()));
      const merged = new Set([...before, ...other[list].map((code) => code.trim().toUpperCase())]);
      const fresh = [...merged].filter((code) => !before.has(code));
      if (fresh.length > 0) added.push(`${list} ${fresh.join(", ")}`);
      zone[list] = [...merged].sort();
    }
    if (added.length > 0 && !replaced.has(key)) notices.push(`Zone ${key}: run 2 added ${added.join("; ")}`);
  }
  notices.push(...[...secondBySlug.keys()].filter((key) => !seen.has(key)).map((key) => `run 2 also found zone ${key}; not added`));
  return { extraction, notices };
}
