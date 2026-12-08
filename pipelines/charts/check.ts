import { CABINS } from "../../src/awards.js";
import type { Source } from "../../src/replay.js";
import { compactForMatch } from "../text/text.js";
import { extractedZoneSets, inZoneMap, type AwardExtraction, type HotelExtraction, type ReadPage } from "./extract.js";

export interface UnfoundPrice {
  where: string;
  cell?: { table: number; row: number };
  cabin: string;
  price: number;
  page: number;
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function priceForms(n: number): string[] {
  const forms = [n.toLocaleString("en-US"), String(n)];
  if (n >= 1000 && n % 500 === 0) forms.push(`${n / 1000}k`, `${n / 1000}K`);
  return forms;
}

export function statesPrice(text: string, n: number): boolean {
  return priceForms(n).some((form) => new RegExp(`(?<![0-9.,])${escape(form)}(?![0-9]|[.,][0-9])`).test(text));
}

export function checkAwardPrices(x: AwardExtraction, texts: string[]): { extraction: AwardExtraction; unfound: UnfoundPrice[] } {
  const copy = structuredClone(x);
  const unfound: UnfoundPrice[] = [];
  copy.tables.forEach((table, t) =>
    table.rows.forEach((row, r) => {
      for (const cabin of CABINS) {
        const price = row.prices[cabin];
        if (typeof price !== "number" || statesPrice(texts[row.page] ?? "", price)) continue;
        unfound.push({ where: `tables[${t}] ${row.from ?? "any"} → ${row.to ?? "any"}`, cell: { table: t, row: r }, cabin, price, page: row.page });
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
      if (entry.points === null || statesPrice(texts[category.page] ?? "", entry.points)) continue;
      unfound.push({ where: `category ${category.category}`, cabin: entry.season, price: entry.points, page: category.page });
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

export function checkZones(x: AwardExtraction, texts: string[]): { extraction: AwardExtraction; removed: { zone: string; country: string }[] } {
  const all = normalizeNames(texts.join("\n").replace(/[()]/g, " "));
  const copy = structuredClone(x);
  const removed: { zone: string; country: string }[] = [];
  for (const set of extractedZoneSets(copy)) {
    for (const zone of set.zones) {
      zone.countries = zone.countries.filter((code) => {
        if (namesCountry(all, code)) return true;
        removed.push({ zone: `${zone.slug}${inZoneMap(set.map)}`, country: code.trim().toUpperCase() });
        return false;
      });
    }
  }
  return { extraction: copy, removed };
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
