import { CABINS } from "../../src/awards.js";
import type { Source } from "../../src/replay.js";
import { compactForMatch } from "../text/text.js";
import { extractedAreaLabel, extractedZoneSets, inZoneMap, isSameCountry, slugify, upperSorted, type AwardExtraction, type HotelExtraction, type ReadPage } from "./extract.js";

export interface UnfoundPrice {
  where: string;
  cell?: { table: number; row: number };
  cabin: string;
  price: number;
  page: number;
  reason?: "range-end";
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function priceForms(n: number): string[] {
  const forms = [n.toLocaleString("en-US"), String(n)];
  if (n >= 1000 && n % 500 === 0) forms.push(`${n / 1000}k`, `${n / 1000}K`);
  return forms;
}

const THOUSANDS_SEPARATOR = "[ \\u00A0\\u2009\\u202F.]";
const SAYS_VALUES_IN_THOUSANDS = /\bin thousands\b|\bthousands of (miles|points|avios)\b|\(in 1,?000|\(0{3}s?\)|'0{3}s?\b|[x×] ?1,?000\b|单位[：:]\s*千/gi;
// A chart that says "values in thousands" usually says it once, above a few tables; text further on is not covered.
const THOUSANDS_LABEL_REACH = 6000;

function separatedForm(n: number): string | null {
  const groups = n.toLocaleString("en-US").split(",");
  return groups.length > 1 ? groups.join(THOUSANDS_SEPARATOR) : null;
}

const STANDALONE_NUMBER = (digits: string) => new RegExp(`(?<![0-9.,\\p{L}])${digits}(?![0-9%\\p{L}]|[.,][0-9])`, "gu");
const MIN_NUMBERS_IN_TABLE_ROW = 3;

// Some pages extract one table cell per line; a number alone on its line counts as a cell
// only when other lone-number lines sit close by, so a stray page number never does.
const CELL_LINE = /^\s*[0-9]+(?:\.[0-9]+)?\s*$/;
const CELL_NEIGHBORHOOD = 3;

const countNumbers = (line: string): number => (line.match(STANDALONE_NUMBER("[0-9]+(?:\\.[0-9]+)?")) ?? []).length;

function isTableLine(lines: string[], i: number): boolean {
  if (countNumbers(lines[i]) >= MIN_NUMBERS_IN_TABLE_ROW) return true;
  if (!CELL_LINE.test(lines[i])) return false;
  const nearby = lines.slice(Math.max(0, i - CELL_NEIGHBORHOOD), i + CELL_NEIGHBORHOOD + 1).filter((line) => CELL_LINE.test(line)).length;
  return nearby >= MIN_NUMBERS_IN_TABLE_ROW;
}

function tableRowsAfterThousandsLabels(text: string): string[] {
  const labeled = [...text.matchAll(SAYS_VALUES_IN_THOUSANDS)].map((m) => text.slice(m.index, m.index + THOUSANDS_LABEL_REACH));
  return labeled.flatMap((block) => {
    const lines = block.split("\n");
    return lines.filter((_, i) => isTableLine(lines, i));
  });
}

export type PriceStatement = "alone" | "range-end" | "absent";

const RANGE_BEFORE = /[0-9][^\S\n]*(?:[–—-]|\bto)[^\S\n]*$/i;
const RANGE_AFTER = /^[^\S\n]*(?:[–—-]|to\b)[^\S\n]*[0-9]/i;
const RANGE_CONTEXT = 12;
const DASH = /^[–—-]$/;
const NUMBER_TOKEN = /^\(?[0-9][0-9,.]*k?[;:,.)]*$/i;

function lineAround(text: string, index: number): string {
  const end = text.indexOf("\n", index);
  return text.slice(text.lastIndexOf("\n", index) + 1, end < 0 ? text.length : end);
}

function usesDashesForEmptyCells(line: string): boolean {
  const tokens = line.trim().split(/\s+/);
  return tokens.some((token, i) => DASH.test(token) && !(NUMBER_TOKEN.test(tokens[i - 1] ?? "") && NUMBER_TOKEN.test(tokens[i + 1] ?? "")));
}

function statements(text: string, pattern: RegExp): PriceStatement[] {
  return [...text.matchAll(pattern)].map((m) => {
    const before = text.slice(Math.max(0, m.index - RANGE_CONTEXT), m.index);
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + RANGE_CONTEXT);
    const inRange = (RANGE_BEFORE.test(before) || RANGE_AFTER.test(after)) && !usesDashesForEmptyCells(lineAround(text, m.index));
    return inRange ? "range-end" : "alone";
  });
}

function inThousandsStatements(text: string, n: number): PriceStatement[] {
  if (n < 1000 || n % 10 !== 0) return [];
  const form = STANDALONE_NUMBER(escape(String(n / 1000)));
  return tableRowsAfterThousandsLabels(text).flatMap((line) => statements(line, form));
}

export function priceStatement(text: string, n: number): PriceStatement {
  const bounded = (pattern: string) => new RegExp(`(?<![0-9.,])${pattern}(?![0-9]|[.,][0-9])`, "g");
  const separated = separatedForm(n);
  const patterns = [...priceForms(n).map((form) => escape(form)), ...(separated ? [separated] : [])];
  const found = [...patterns.flatMap((pattern) => statements(text, bounded(pattern))), ...inThousandsStatements(text, n)];
  if (found.includes("alone")) return "alone";
  return found.length > 0 ? "range-end" : "absent";
}

export function statesPrice(text: string, n: number): boolean {
  return priceStatement(text, n) !== "absent";
}

function unstatedReason(text: string, n: number): Pick<UnfoundPrice, "reason"> | null {
  const statement = priceStatement(text, n);
  if (statement === "alone") return null;
  return statement === "range-end" ? { reason: "range-end" } : {};
}

export function checkAwardPrices(x: AwardExtraction, texts: string[]): { extraction: AwardExtraction; unfound: UnfoundPrice[] } {
  const copy = structuredClone(x);
  const unfound: UnfoundPrice[] = [];
  copy.tables.forEach((table, t) =>
    table.rows.forEach((row, r) => {
      for (const cabin of CABINS) {
        const price = row.prices[cabin];
        if (typeof price !== "number") continue;
        const reason = unstatedReason(texts[row.page] ?? "", price);
        if (!reason) continue;
        unfound.push({ where: `tables[${t}] ${row.from ?? "any"} → ${row.to ?? "any"}`, cell: { table: t, row: r }, cabin, price, page: row.page, ...reason });
        row.prices[cabin] = null;
      }
    }),
  );
  for (const key of ["dynamic_floor", "dynamic_cap"] as const) {
    const prices = copy[key];
    if (!prices) continue;
    for (const cabin of CABINS) {
      const price = prices[cabin];
      if (typeof price !== "number" || texts.some((text) => statesPrice(text, price))) continue;
      unfound.push({ where: key, cabin, price, page: -1 });
      prices[cabin] = null;
    }
  }
  return { extraction: copy, unfound };
}

export function checkHotelPrices(x: HotelExtraction, texts: string[]): { extraction: HotelExtraction; unfound: UnfoundPrice[] } {
  const copy = structuredClone(x);
  const unfound: UnfoundPrice[] = [];
  for (const category of copy.categories) {
    for (const entry of category.prices) {
      if (entry.points === null) continue;
      const reason = unstatedReason(texts[category.page] ?? "", entry.points);
      if (!reason) continue;
      unfound.push({ where: `category ${category.category}`, cabin: entry.season, price: entry.points, page: category.page, ...reason });
      entry.points = null;
    }
  }
  for (const key of ["dynamic_floor", "dynamic_cap"] as const) {
    const value = copy[key];
    if (value !== null && !texts.some((text) => statesPrice(text, value))) {
      unfound.push({ where: key, cabin: "night", price: value, page: -1 });
      copy[key] = null;
    }
  }
  return { extraction: copy, unfound };
}

const ALIASES: Record<string, string[]> = {
  US: ["USA", "U.S.", "United States of America", "continental US", "contiguous US"],
  GB: ["UK", "U.K.", "Great Britain", "Britain", "England"],
  KR: ["Korea", "Republic of Korea"],
  AE: ["UAE", "United Arab Emirates"],
  CZ: ["Czech Republic"],
  TR: ["Turkey", "Türkiye"],
  HK: ["Hong Kong"],
  MO: ["Macau", "Macao"],
  TW: ["Taiwan"],
  VN: ["Vietnam"],
  RU: ["Russia"],
  CN: ["China", "Mainland China"],
  CW: ["Curacao"],
  BQ: ["Bonaire"],
  MM: ["Burma", "Myanmar"],
  CI: ["Ivory Coast", "Cote d'Ivoire"],
  CD: ["Democratic Republic of the Congo", "DR Congo"],
  CG: ["Republic of the Congo", "Congo"],
  PS: ["Palestine"],
  VA: ["Vatican", "Vatican City"],
  SZ: ["Swaziland", "Eswatini"],
};
const displayNames = new Intl.DisplayNames(["en"], { type: "region" });

export function countryNames(code: string): string[] {
  const upper = code.trim().toUpperCase();
  const name = displayNames.of(upper);
  return [...(name && name !== upper ? [name] : []), ...(ALIASES[upper] ?? [])];
}

function normalizeNames(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[\u2018\u2019\u02BC]/g, "'")
    .replace(/\s*&\s*/g, " and ")
    .replace(/\bSt\.?\s+/gi, "Saint ")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function nameForms(name: string): string[] {
  const bare = normalizeNames(name.replace(/\([^)]*\)/g, " ")).trim();
  return bare.includes(" - ") ? [bare, ...bare.split(" - ").map((side) => side.trim())] : [bare];
}

function namesCountry(normalizedText: string, code: string): boolean {
  return countryNames(code)
    .flatMap(nameForms)
    .filter((name) => name !== "")
    .some((name) => new RegExp(`(?<![a-z])${escape(name)}(?![a-z])`).test(normalizedText));
}

const keptLine = (area: string, codes: string[]): string => `${area} limits a table; no page names ${codes.join(", ")}; trips there take that table's price`;

function limitingZones(x: AwardExtraction, map: string | null): Set<string> {
  const mapKey = map === null ? null : slugify(map);
  return new Set(x.tables.flatMap((t) => ((t.zone_map === null ? null : slugify(t.zone_map)) === mapKey && t.within !== null && !isSameCountry(t.within) && t.within.zone ? [slugify(t.within.zone)] : [])));
}

// A country no page names is removed from a zone, except from a zone or area that limits a table:
// removing it there would send trips inside the area to the general table, a wrong price. A removed
// country is excepted from its set's catch-all, which would otherwise take its trips at a guessed price.
export function checkZones(x: AwardExtraction, texts: string[]): { extraction: AwardExtraction; removed: { zone: string; country: string }[]; notices: string[] } {
  const all = normalizeNames(texts.join("\n").replace(/[()]/g, " "));
  const copy = structuredClone(x);
  const removed: { zone: string; country: string }[] = [];
  const notices: string[] = [];
  const unnamed = (codes: string[]): string[] => codes.filter((code) => !namesCountry(all, code)).map((code) => code.trim().toUpperCase());
  for (const set of extractedZoneSets(copy)) {
    const limiting = limitingZones(copy, set.map);
    const catchAlls = set.zones.filter((zone) => zone.rest);
    for (const zone of set.zones) {
      if (zone.rest) continue;
      const missing = unnamed(zone.countries);
      if (missing.length === 0) continue;
      const label = `${zone.slug}${inZoneMap(set.map)}`;
      if (limiting.has(slugify(zone.slug))) {
        notices.push(keptLine(`Zone ${label}`, missing));
        continue;
      }
      zone.countries = zone.countries.filter((code) => !missing.includes(code.trim().toUpperCase()));
      removed.push(...missing.map((country) => ({ zone: label, country })));
      for (const catchAll of catchAlls) catchAll.except = upperSorted([...(catchAll.except ?? []), ...missing]);
    }
  }
  for (const { within } of copy.tables) {
    if (within === null || isSameCountry(within)) continue;
    const missing = upperSorted(unnamed(within.countries));
    if (missing.length > 0) notices.push(keptLine(`Area ${extractedAreaLabel(within)}`, missing));
  }
  return { extraction: copy, removed, notices };
}

export function checkDisagreements(x: AwardExtraction, texts: string[]): AwardExtraction["disagreements"] {
  return x.disagreements.filter((d) => statesPrice(texts[d.official_page] ?? "", d.official) && statesPrice(texts[d.other_page] ?? "", d.other));
}

const MIN_QUOTE = 8;

const MAX_QUOTE = 200;

function fitQuote(raw: string): string {
  const quote = raw.trim();
  if (quote.length <= MAX_QUOTE) return quote;
  const head = quote.slice(0, MAX_QUOTE + 1);
  const cut = head.search(/\s\S*$/);
  return (cut > 0 ? head.slice(0, cut) : "").trim();
}

export function chartSources(pagesUsed: number[], quotes: { page: number; quote: string }[], pages: ReadPage[], today: string): Source[] {
  return [...new Set(pagesUsed)]
    .filter((i) => pages[i] !== undefined)
    .sort((a, b) => a - b)
    .map((i) => {
      const page = pages[i];
      const official = page.kind === "official-page";
      const onPage = compactForMatch(page.text);
      const quote = official
        ? (quotes.map((q) => (q.page === i ? fitQuote(q.quote) : "")).find((q) => compactForMatch(q).length >= MIN_QUOTE && onPage.includes(compactForMatch(q))) ?? null)
        : null;
      return { url: page.url, archive_url: null, type: quote !== null ? "primary" : "secondary", kind: page.kind, accessed: today, quote };
    });
}
