import { z } from "zod";
import { CABINS, SAME_COUNTRY, type Area, type AwardChartState, type CarrierSet, type PriceTier, type PriceUnit, type HotelChartState, type Prices, type Row, type Table } from "../../src/awards.js";
import { canonicalize } from "../../src/canonical.js";
import { isValidFullDate, isValidMonthDay } from "../../src/dates.js";
import { inZone, isIsoCountry, isRestZone, type Airport, type ListedZone, type Zone } from "../../src/geo.js";
import type { StructuredAsk } from "./ask.js";
import type { UnfoundPrice } from "./check.js";

export interface ChartPage {
  url: string;
  kind: "official-page" | "blog" | "forum";
  render: boolean;
}
export interface ReadPage extends ChartPage {
  text: string;
}

const price = z.union([z.number().int().positive(), z.literal("none")]).nullable().describe('Price in the chart\'s unit; "none" if this cabin cannot be booked here; null if not stated');
const prices = z.object({ economy: price, premium: price, business: price, first: price });
const level = z.enum(["none", "low", "high"]);
const extractedZone = z.object({
  slug: z.string(),
  name: z.string(),
  rest: z.boolean().describe("true when the chart defines this zone as every country no other zone names; it then lists no members"),
  countries: z.array(z.string()).describe("ISO 3166-1 alpha-2 codes of countries a page names in this zone"),
  regions: z.array(z.string()).describe("ISO 3166-2 codes of parts of countries put in this zone, such as US-HI"),
  regions_exclude: z.array(z.string()),
  airports_include: z.array(z.string()),
  airports_exclude: z.array(z.string()),
});

export const awardExtractionSchema = z.object({
  pricing: z.enum(["chart", "dynamic", "unknown"]),
  unit_kind: z.enum(["points", "currency", "named"]).describe('The unit the prices are quoted in: points or miles are "points"; a cash currency is "currency"; a program\'s own currency is "named"'),
  unit_currency: z.string().nullable().describe("ISO 4217 code when unit_kind is currency"),
  unit_name: z.string().nullable().describe("The unit's name when unit_kind is named, such as Airpoints Dollars"),
  distance_unit: z.enum(["mi", "km"]).describe("The unit the chart prints its distance bands in"),
  one_way: z.enum(["allowed", "half-round-trip", "not-allowed"]).nullable(),
  distance_basis: z.enum(["trip", "segment"]).nullable(),
  zones: z.array(extractedZone),
  zone_maps: z.array(z.object({ name: z.string(), zones: z.array(extractedZone) })).describe("Zone maps other than the chart's own zones, for tables that use a different zone definition"),
  tables: z.array(
    z.object({
      carriers: z.enum(["own", "partners", "all", "listed"]),
      carrier_codes: z.array(z.string()).describe("Two-character IATA codes when carriers is listed"),
      trip: z.enum(["one-way", "round-trip"]),
      season: z.string().nullable(),
      distance_basis: z.enum(["trip", "segment"]).nullable().describe("This table's own distance basis when it differs from the chart's; null otherwise"),
      zone_map: z.string().nullable().describe("Name of the zone_maps entry this table's rows use; null when they use zones"),
      within: z
        .union([
          z.object({ same_country: z.literal(true) }).describe("The table applies to flights within one country, whichever country that is"),
          z.object({
            zone: z.string().nullable().describe("A zone of the table's zone map that is the area; null when the area is given as codes"),
            countries: z.array(z.string()).describe("ISO 3166-1 alpha-2 codes of the area's countries"),
            regions: z.array(z.string()).describe("ISO 3166-2 codes of the area's parts of countries"),
            airports: z.array(z.string()).describe("IATA codes of the area's airports"),
          }),
        ])
        .nullable()
        .describe("The only area this table applies in; null when it applies everywhere"),
      tier_name: z.string().nullable().describe("The price tier this table's column is, named as the page names it (Saver, Promotion Award Ticket, PLUS miles); null when the chart has one price per route"),
      tier_rank: z.number().int().positive().nullable().describe("1 for the cheapest tier, 2 for the next; null when tier_name is null"),
      connections_change_price: z.boolean().describe("true when the page says this table's awards must be nonstop, or that a connection or stopover changes the price"),
      rows: z.array(
        z.object({
          from: z.string().nullable(),
          to: z.string().nullable(),
          symmetric: z.boolean(),
          distance_min: z.number().int().nonnegative().nullable(),
          distance_max: z.number().int().positive().nullable(),
          prices,
          page: z.number().int().nonnegative().describe("Number of the page these prices are copied from"),
        }),
      ),
    }),
  ),
  seasons: z.array(z.object({ slug: z.string(), start: z.string(), end: z.string(), recurring: z.boolean().describe("true when the dates carry no year and repeat every year") })),
  surcharges_default: level.nullable(),
  surcharges_by_carrier: z.array(z.object({ carrier_code: z.string(), level, typical_usd: z.number().int().nonnegative().nullable() })),
  dynamic_floor: prices.nullable(),
  dynamic_cap: prices.nullable(),
  dynamic_carrier_codes: z.array(z.string()).describe("Two-character IATA codes of airlines the pages say this program prices dynamically rather than from this chart (for example 'Select Partners' or the program's own flights)"),
  notes: z.object({ stopovers: z.string().nullable(), open_jaw: z.string().nullable(), mixed_cabin: z.string().nullable() }),
  effective: z.string().nullable().describe("YYYY-MM-DD the chart took effect, only if a page states it"),
  effective_future: z.string().nullable().describe("YYYY-MM-DD a future chart starts, only if a page announces one"),
  quotes: z.array(z.object({ page: z.number().int().nonnegative(), quote: z.string() })),
  disagreements: z.array(
    z.object({
      from: z.string().nullable(),
      to: z.string().nullable(),
      cabin: z.enum(CABINS as [string, ...string[]]),
      official: z.number().int().positive(),
      official_page: z.number().int().nonnegative(),
      other: z.number().int().positive(),
      other_page: z.number().int().nonnegative(),
    }),
  ),
});
// except is not asked of the model: the country check fills it with the countries it removes from
// named zones, so their airports resolve to no zone rather than to the catch-all.
type ExtractedZone = z.infer<typeof extractedZone> & { except?: string[] };
export type AwardExtraction = Omit<z.infer<typeof awardExtractionSchema>, "zones" | "zone_maps"> & {
  zones: ExtractedZone[];
  zone_maps: { name: string; zones: ExtractedZone[] }[];
};
export type ExtractedWithin = NonNullable<AwardExtraction["tables"][number]["within"]>;
export const isSameCountry = (within: ExtractedWithin): within is { same_country: true } => "same_country" in within;

export const hotelExtractionSchema = z.object({
  pricing: z.enum(["chart", "dynamic", "unknown"]),
  categories: z.array(
    z.object({
      category: z.string(),
      prices: z.array(z.object({ season: z.string(), points: z.number().int().positive().nullable() })),
      page: z.number().int().nonnegative(),
    }),
  ),
  dynamic_floor: z.number().int().positive().nullable(),
  dynamic_cap: z.number().int().positive().nullable(),
  notes: z.object({ free_night: z.string().nullable(), other: z.string().nullable() }),
  effective: z.string().nullable(),
  effective_future: z.string().nullable().describe("YYYY-MM-DD a future chart starts, only if a page announces one"),
  quotes: z.array(z.object({ page: z.number().int().nonnegative(), quote: z.string() })),
});
export type HotelExtraction = z.infer<typeof hotelExtractionSchema>;

export const AWARD_SYSTEM_PROMPT = `You read one airline loyalty program's award prices from the numbered pages given and return them as structured data.

pricing: "chart" if the pages give fixed prices for award seats; "dynamic" if they say prices vary with demand (give any stated minimum per cabin as dynamic_floor and maximum as dynamic_cap); "unknown" if they say neither.
unit_kind: the unit the prices are quoted in: points or miles are "points"; a cash currency is "currency" with its ISO 4217 code in unit_currency; a program's own currency (e.g. Airpoints Dollars) is "named" with its name in unit_name. Leave unit_currency and unit_name null otherwise.
zones: one per zone the chart names. slug is the zone's own name; when the chart numbers its zones, slug is the number, as in zone-1 for "Japan (Zone 1)". countries are the ISO 3166-1 alpha-2 codes of the countries a page names in that zone; list only countries a page names. When a zone is defined by cities or airports rather than countries, list their IATA airport codes in airports_include (use every airport in the city's IATA metropolitan area, e.g. Tokyo (TYO) is HND and NRT, London (LON) is LHR, LGW, STN, LTN, LCY and SEN). When a zone is named for a country or part of one, such as South Korea or Hawaii, list that country or region code too. Use regions (ISO 3166-2: Hawaii is US-HI, Alaska US-AK, the Canary Islands ES-CN) and the exclude lists only when a page splits a country. If the chart prices by distance alone, return no zones and leave every row's from and to null. A table that prices by distance regardless of zones (common for partner awards) leaves from and to null on every row, even when the chart also has zones. When a chart splits one country into several zones (for example US West Coast and US East), list each zone's ISO 3166-2 regions or its airports, never the whole country in more than one zone. If a chart defines a zone as all other countries, any route not involving the listed countries, or other destinations, give that zone rest true and no members. Zones within one map must not overlap. If two printed routes share an airport, make a smaller zone for that airport and repeat the row for each zone.
zone_maps: when tables use different zone definitions (for example each partner airline has its own zone map), put the zones the chart itself defines in zones and give every other map as a zone_maps entry with a name and its zones. Each table's zone_map is the name of the zone map its rows use, or null when it uses zones. Zones of different maps may share countries and airports; within one map, follow the rules above. Keep charts with different zone maps (for example short-haul and long-haul) as separate tables.
tables: one per combination of carriers, trip unit and season the chart distinguishes. carriers is "own" for the program's own airline, "partners" for partner airlines, "all" when one table covers both, and "listed" with carrier_codes when a table covers named airlines only. trip is the unit the prices are quoted in. season is null unless prices are seasonal; season names must match the seasons list. When the pages give separate season calendars for different routes, list every calendar's date ranges under the season names they share. A seasonal table carries every cabin the chart prices in that season; copy cabins printed once for all seasons into each season's table. Skip round-the-world and multi-carrier itinerary charts; mention them in notes. If a page gives season dates without a year, give them as MM-DD with recurring true. If a chart prints parallel price columns for the same routes, such as Saver and Standard, Promotion and Award, or base and PLUS miles, write one table per column with tier_name as the page names it and tier_rank 1 for the cheapest. Set connections_change_price on a table when the page says its awards must be nonstop, or that a connection or stopover changes the price (for example a domestic connection counted as a separate award).
within: If a table applies only inside one area (e.g. flights within North America under a distance limit), set within to that area. If a table applies to flights within one country, whichever country that is (for example partner domestic flights), set within to same_country. A table for flights from one airport or country to anywhere is not a within table; leave within null. Give the area as one zone of the table's zone map in zone, or as codes in countries (ISO 3166-1 alpha-2), regions (ISO 3166-2) and airports (IATA), never both. A table applies only when every airport of the trip is inside its area. within is null for a table that applies everywhere.
rows: from and to are zone slugs. symmetric is true unless the chart prices the reverse direction differently. distance_min and distance_max are the row's band in miles (distance_max null for "and over"). distance_max is the first mileage NOT in the band: a band printed 0–4,000 followed by 4,001–6,000 is distance_min 0, distance_max 4001, then 4001 and 6001. Both null when the row has no band. prices per cabin (economy, premium for premium economy, business, first): the points, "none" if the chart says that cabin can't be booked, null if the chart doesn't give it. If the chart marks a cabin as not available (N/A, —) for a zone pair, that cabin's price is "none". If a price depends on the flight number, leave it null. page is the number of the page the row's prices are copied from; prefer official pages.
distance_unit is the unit the chart prints its distance bands in. Copy distance_min and distance_max exactly as printed, in that unit; do not convert them.
distance_basis: "segment" if each flight is priced separately and added up (as with Avios), "trip" if the whole journey is priced once; null unless pricing is "chart". If the chart prices each flight of a connecting itinerary separately (Avios-style distance charts, as used by British Airways, Iberia, Qatar and others), distance_basis is "segment". If one table prices per flight and another per trip (e.g. own flights per segment, partner awards per direction), set distance_basis on each table. A table's distance_basis is null when it follows the chart's.
one_way: "allowed" if one-way awards are sold, "half-round-trip" if a one-way costs half a round-trip, "not-allowed" if only round-trips are sold; null if the pages don't say.
surcharges_default is the usual level of carrier-imposed surcharges on these awards ("none", "low", "high"), null if not stated; surcharges_by_carrier lists airlines the pages single out, by two-character IATA code, with a typical amount in US dollars if stated.
dynamic_carrier_codes: two-character IATA codes of airlines the pages say this program prices dynamically rather than from this chart (for example "Select Partners" or the program's own flights); those airlines' prices must not be put in any table.
notes: one short sentence each on stopover, open-jaw and mixed-cabin rules if the pages state them.
effective: the date this chart took effect, if a page states it, as YYYY-MM-DD.
Return the chart in force today. If a page announces a future chart, ignore it except to set effective_future to its start date.
quotes: for each page you used, one short line copied exactly from it, such as a table row.
disagreements: when an official page and another page give different prices for the same row and cabin, list both with their page numbers.
Only report what the pages state.
Write every note in American English; copy quotes exactly as the page writes them.`;

export const HOTEL_SYSTEM_PROMPT = `You read one hotel loyalty program's award night prices from the numbered pages given and return them as structured data.

pricing: "chart" if the pages give fixed points prices per hotel category; "dynamic" if prices vary with demand (give any stated minimum and maximum per night as dynamic_floor and dynamic_cap); "unknown" if they say neither.
categories: one per hotel category, named as the chart names it ("1", "A", "Tier 2"). prices lists each season the chart prices (for example off-peak, standard, peak) with its points per night, null if the chart doesn't give it. page is the number of the page the prices are copied from; prefer official pages.
notes: free_night is one short sentence on any free-night benefit on award stays (such as every fifth night free); other is one short sentence on anything else a planner must know.
effective: the date this chart took effect, if a page states it, as YYYY-MM-DD.
Return the chart in force today. If a page announces a future chart, ignore it except to set effective_future to its start date.
quotes: for each page you used, one short line copied exactly from it.
Only report what the pages state.
Write every note in American English; copy quotes exactly as the page writes them.`;

export function slugify(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

export const upperSorted = (codes: string[]): string[] => [...new Set(codes.map((c) => c.trim().toUpperCase()))].sort();
const carrierId = (code: string): string => `global/carriers/${code.trim().toLowerCase()}`;

export function chartMessage(programName: string, today: string, pages: ReadPage[]): string {
  return [`Program: ${programName}`, `Today: ${today}`, "", ...pages.flatMap((p, i) => [`<page number="${i}" kind="${p.kind}" url="${p.url}">`, p.text, "</page>", ""])].join("\n");
}

const tableKey = (t: Table): string => JSON.stringify([t.carriers, t.trip, t.season, t.distance_basis ?? null, t.zones ?? null, t.within ?? null, t.tier ?? null]);
const carriersLabel = (carriers: CarrierSet): string => (typeof carriers === "object" ? carriers.carriers.join(", ") : carriers);
export const areaLabel = (within: string | Area): string => (within === SAME_COUNTRY ? "one country" : typeof within === "string" ? `zone ${within}` : [...within.countries, ...within.regions, ...within.airports].join(", "));
export const tableLabel = (t: Table): string => `${carriersLabel(t.carriers)} ${t.trip} ${t.season ?? "regular"}${t.within === undefined ? "" : ` within ${areaLabel(t.within)}`}${t.tier ? ` (${t.tier.name})` : ""}`;

function mergeTables(tables: Table[], dropped: string[]): Table[] {
  const byKey = new Map<string, { table: Table; count: number }>();
  for (const t of tables) {
    const seen = byKey.get(tableKey(t));
    if (seen) {
      seen.table.rows.push(...t.rows);
      if (t.connections_change_price) seen.table.connections_change_price = true;
      seen.count++;
    } else {
      byKey.set(tableKey(t), { table: { ...t, rows: [...t.rows] }, count: 1 });
    }
  }
  for (const { table, count } of byKey.values()) {
    if (count > 1) dropped.push(`merged ${count} tables for ${tableLabel(table)}`);
  }
  return [...byKey.values()].map((m) => m.table);
}

const MILES_PER_KM = 0.621371;

function convertKilometerBands(tables: Table[]): void {
  for (const table of tables) {
    const byPair = new Map<string, Row[]>();
    for (const row of table.rows) {
      if (row.distance === null) continue;
      const { from, to } = canonicalRow(row);
      byPair.set(JSON.stringify([from, to]), [...(byPair.get(JSON.stringify([from, to])) ?? []), row]);
    }
    for (const rows of byPair.values()) {
      const bands = rows.map((row) => ({ row, printed: row.distance! })).sort((x, y) => x.printed.min - y.printed.min);
      const overlapping = bands.some((b, i) => i > 0 && (bands[i - 1].printed.max === null || b.printed.min < bands[i - 1].printed.max!));
      let previousMax: number | null = null;
      let previousPrintedMax: number | null = null;
      for (const { row, printed } of bands) {
        const chained = !overlapping && previousMax !== null && previousPrintedMax !== null && printed.min - previousPrintedMax <= 1;
        const min: number = chained ? previousMax! : Math.floor(printed.min * MILES_PER_KM);
        const max = printed.max === null ? null : Math.max(Math.ceil(printed.max * MILES_PER_KM), min + 1);
        row.distance = { min, max };
        previousMax = max;
        previousPrintedMax = printed.max;
      }
    }
  }
}

const rowKey = (row: Row): string => JSON.stringify([row.from, row.to, row.distance]);

function fillNoneFromSiblings(tables: Table[], checkedNulls: Map<Row, Set<string>>, dropped: string[]): void {
  for (const table of tables) {
    const siblingKey = (t: Table): string => JSON.stringify([t.carriers, t.season, t.zones ?? null, t.within ?? null, t.tier ?? null]);
    const siblings = tables.filter((o) => o !== table && siblingKey(o) === siblingKey(table));
    for (const row of table.rows) {
      const key = rowKey(canonicalRow(row));
      for (const cabin of CABINS) {
        if (row.prices[cabin] !== null || checkedNulls.get(row)?.has(cabin)) continue;
        const marked = siblings.some((o) => o.rows.some((other) => rowKey(canonicalRow(other)) === key && other.prices[cabin] === "none"));
        if (!marked) continue;
        row.prices[cabin] = "none";
        dropped.push(`${cabin} for ${row.from ?? "any"} to ${row.to ?? "any"} in the ${table.trip} table set to none: the same carriers' other table marks it none`);
      }
    }
  }
}

const compareNullsFirst = <T extends string | number>(a: T | null, b: T | null): number => (a === b ? 0 : a === null ? -1 : b === null ? 1 : a < b ? -1 : 1);

// A limited table's flat price ("any trip within one country") arrives as an any-to-any row
// with no band; an open band from 0 lets it match every trip inside the area.
function rowBand(r: AwardExtraction["tables"][number]["rows"][number], limited: boolean): Row["distance"] {
  if (r.distance_min !== null || r.distance_max !== null) return { min: r.distance_min ?? 0, max: r.distance_max };
  return limited && r.from === null && r.to === null ? { min: 0, max: null } : null;
}

function canonicalRow(row: Row): Row {
  const swap = row.symmetric && row.from !== null && row.to !== null && row.from > row.to;
  return swap ? { ...row, from: row.to, to: row.from } : row;
}

const compareRows = (a: Row, b: Row): number => compareNullsFirst(a.from, b.from) || compareNullsFirst(a.to, b.to) || compareNullsFirst(a.distance?.min ?? null, b.distance?.min ?? null);

const tableSortKey = (t: Table): string => JSON.stringify([t.carriers, t.trip, t.season ?? "", t.distance_basis ?? "", t.zones ?? "", t.within ?? "", t.tier?.rank ?? 0]);

const nextDay = (date: string): string => new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

const nextMonthDay = (monthDay: string): string => nextDay(`2000-${monthDay}`).slice(5);

type SeasonRange = NonNullable<AwardChartState["seasons"]>[string][number];
type PlainRange = { start: string; end: string };

function mergeSorted(ranges: PlainRange[], next: (day: string) => string): PlainRange[] {
  const sorted = [...ranges].sort((a, b) => compareNullsFirst(a.start, b.start) || compareNullsFirst(a.end, b.end));
  const out: PlainRange[] = [];
  for (const range of sorted) {
    const last = out[out.length - 1];
    if (last && (range.start <= last.end || range.start <= next(last.end))) last.end = range.end > last.end ? range.end : last.end;
    else out.push({ ...range });
  }
  return out;
}

function coalesceRecurring(ranges: PlainRange[]): PlainRange[] {
  const wrapping = ranges.filter((r) => r.end < r.start);
  const sameYear = ranges.filter((r) => r.end >= r.start);
  const wrapped = [...new Map(wrapping.map((r) => [`${r.start}|${r.end}`, r])).values()].sort((x, y) => compareNullsFirst(x.start, y.start) || compareNullsFirst(x.end, y.end));
  return [...mergeSorted(sameYear, nextMonthDay), ...wrapped];
}

function coalesceRanges(ranges: SeasonRange[]): SeasonRange[] {
  const isRecurring = (r: SeasonRange): boolean => "recurring" in r;
  const isValid = (r: SeasonRange): boolean => (isRecurring(r) ? isValidMonthDay(r.start) && isValidMonthDay(r.end) : isValidFullDate(r.start) && isValidFullDate(r.end) && r.start <= r.end);
  const invalid = ranges.filter((r) => !isValid(r));
  const full = mergeSorted(ranges.filter((r) => isValid(r) && !isRecurring(r)), nextDay);
  const recurring = coalesceRecurring(ranges.filter((r) => isValid(r) && isRecurring(r))).map((r) => ({ ...r, recurring: true as const }));
  return [...full, ...recurring, ...invalid.map((r) => ({ ...r }))];
}

type ZoneSetLists = NonNullable<AwardChartState["zones"]>;

const sortedZones = (zones: ZoneSetLists | Map<string, ZoneSetLists[string]>): ZoneSetLists =>
  Object.fromEntries([...(zones instanceof Map ? zones : Object.entries(zones))].sort(([a], [b]) => compareNullsFirst(a, b)));

const sameZoneSet = (a: ZoneSetLists, b: ZoneSetLists | null): boolean => b !== null && JSON.stringify(canonicalize(a)) === JSON.stringify(canonicalize(b));

function canonicalTableZones(zones: ZoneSetLists | undefined, chartZones: ZoneSetLists | null): { zones?: ZoneSetLists } {
  if (zones === undefined) return {};
  return sameZoneSet(zones, chartZones) ? {} : { zones: sortedZones(zones) };
}

const canonicalWithin = (within: Table["within"]): { within?: Table["within"] } =>
  within === undefined ? {} : { within: typeof within === "string" ? within : { countries: upperSorted(within.countries), regions: upperSorted(within.regions), airports: upperSorted(within.airports) } };

export function canonicalAwardState(state: AwardChartState): AwardChartState {
  const tables = state.tables === null ? null : state.tables.map(({ distance_basis, zones, within, ...t }) => ({ ...t, ...(distance_basis !== undefined && distance_basis !== state.distance_basis ? { distance_basis } : {}), ...canonicalTableZones(zones, state.zones), ...canonicalWithin(within), rows: t.rows.map(canonicalRow).sort(compareRows) })).sort((a, b) => compareNullsFirst(tableSortKey(a), tableSortKey(b)));
  const seasons = state.seasons === null ? null : Object.fromEntries(Object.entries(state.seasons).map(([name, ranges]) => {
    return [name, coalesceRanges(ranges)];
  }));
  return { ...state, tables, seasons };
}

export function canonicalHotelState(state: HotelChartState): HotelChartState {
  if (state.categories === null) return state;
  const categories = Object.fromEntries(Object.entries(state.categories).sort(([a], [b]) => compareNullsFirst(a, b)).map(([name, seasons]) => [name, Object.fromEntries(Object.entries(seasons).sort(([a], [b]) => compareNullsFirst(a, b)))]));
  return { ...state, categories };
}

export const inZoneMap = (map: string | null): string => (map === null ? "" : ` in zone map ${map}`);

function tidyAirportsInclude(slug: string, map: string | null, zone: ListedZone, airports: Map<string, Airport>, dropped: string[]): string[] {
  const withoutIncludes = { ...zone, airports_include: [] };
  return zone.airports_include.filter((code) => {
    const airport = airports.get(code);
    if (!airport) {
      dropped.push(`airport ${code} dropped from zone ${slug}${inZoneMap(map)}: it is not in the airports table`);
      return false;
    }
    return !inZone(airport, withoutIncludes);
  });
}

function carveOutOwnZones(zoneMap: Map<string, Zone>, map: string | null, airports: Map<string, Airport> | undefined, carved: string[]): void {
  for (const [keyA, a] of zoneMap) {
    for (const [keyB, b] of zoneMap) {
      if (keyA === keyB || isRestZone(a) || isRestZone(b)) continue;
      for (const region of b.regions) {
        const country = region.split("-")[0];
        if (!a.countries.includes(country) || b.countries.includes(country) || a.regions.includes(region) || a.regions_exclude.includes(region)) continue;
        a.regions_exclude = upperSorted([...a.regions_exclude, region]);
        carved.push(`Zone ${keyA}${inZoneMap(map)} now excludes ${region} because zone ${keyB} lists it; confirm the chart prices ${region} from ${keyB}`);
      }
      for (const code of b.airports_include) {
        const airport = airports?.get(code);
        if (!airport || b.countries.includes(airport.country) || a.airports_include.includes(code) || a.airports_exclude.includes(code) || !a.countries.includes(airport.country)) continue;
        a.airports_exclude = upperSorted([...a.airports_exclude, code]);
        carved.push(`Zone ${keyA}${inZoneMap(map)} now excludes ${code} because zone ${keyB} lists it; confirm the chart prices ${code} from ${keyB}`);
      }
    }
  }
}

export interface ExtractedZoneSet {
  map: string | null;
  zones: AwardExtraction["zones"];
}

export const extractedZoneSets = (x: AwardExtraction): ExtractedZoneSet[] => [{ map: null, zones: x.zones }, ...x.zone_maps.map((m) => ({ map: m.name, zones: m.zones }))];

function catchAllZone(z: ExtractedZone, key: string, map: string | null, dropped: string[]): Zone {
  const members = [...upperSorted(z.countries), ...upperSorted(z.regions), ...upperSorted(z.regions_exclude), ...upperSorted(z.airports_include), ...upperSorted(z.airports_exclude)];
  if (members.length > 0) dropped.push(`zone ${key}${inZoneMap(map)} is the catch-all zone, so the members it lists (${members.join(", ")}) were dropped`);
  return { rest: true, except: upperSorted(z.except ?? []) };
}

// Catch-all zones removed because a named zone of their set was dropped or lost members, by zone map (null for the chart's zones).
type LostCatchAlls = Map<string | null, Set<string>>;

// A code no airport resolves to (UK for GB, or the real region GB-LND the airports table files under GB-ENG) leaves the airports meant in no named zone.
function membersMatchingNoAirport(zone: ListedZone, airports: Map<string, Airport> | undefined): string[] {
  const knownAirports = airports !== undefined && airports.size > 0;
  const airportRegions = knownAirports ? new Set([...airports.values()].map((a) => a.region)) : undefined;
  return [
    ...zone.countries.filter((code) => !isIsoCountry(code)),
    ...zone.regions.filter((code) => !isIsoCountry(code.split("-")[0]) || (airportRegions !== undefined && !airportRegions.has(code))),
    ...(knownAirports ? zone.airports_include.filter((code) => !airports.has(code)) : []),
  ];
}

// A named zone that lost airports would send them to the catch-all at a guessed price, so the catch-all goes too.
function dropCatchAllsBesideLostMembers(zoneMap: Map<string, Zone>, droppedNamed: string[], map: string | null, airports: Map<string, Airport> | undefined, lost: LostCatchAlls, dropped: string[]): void {
  const causes = droppedNamed.length > 0 ? [`zone ${droppedNamed.join(", ")}${inZoneMap(map)} was dropped`] : [];
  for (const [key, zone] of zoneMap) {
    const unmatched = isRestZone(zone) ? [] : membersMatchingNoAirport(zone, airports);
    if (unmatched.length > 0) causes.push(`zone ${key}${inZoneMap(map)} lists ${unmatched.join(", ")}, which ${unmatched.length === 1 ? "matches" : "match"} no airport`);
  }
  if (causes.length === 0) return;
  for (const [key, zone] of zoneMap) {
    if (!isRestZone(zone)) continue;
    zoneMap.delete(key);
    lost.set(map, new Set([...(lost.get(map) ?? []), key]));
    dropped.push(`${causes.join("; ")}, so the catch-all zone ${key} was dropped; trips there are unknown`);
  }
}

function buildZoneSet(extracted: ExtractedZone[], map: string | null, airports: Map<string, Airport> | undefined, dropped: string[], carved: string[], lost: LostCatchAlls): Map<string, Zone> {
  const zoneMap = new Map<string, Zone>();
  const droppedNamed: string[] = [];
  for (const z of extracted) {
    const key = slugify(z.slug);
    if (key === "" || zoneMap.has(key)) {
      dropped.push(`zone "${z.slug}"${inZoneMap(map)} dropped: ${key === "" ? "its name has no letters or digits" : `its slug "${key}" repeats an earlier zone`}`);
      if (!z.rest) droppedNamed.push(`"${z.slug}"`);
    } else if (z.rest) {
      zoneMap.set(key, catchAllZone(z, key, map, dropped));
    } else {
      zoneMap.set(key, { countries: upperSorted(z.countries), regions: upperSorted(z.regions), regions_exclude: upperSorted(z.regions_exclude), airports_include: upperSorted(z.airports_include), airports_exclude: upperSorted(z.airports_exclude) });
    }
  }
  dropCatchAllsBesideLostMembers(zoneMap, droppedNamed, map, airports, lost, dropped);
  carveOutOwnZones(zoneMap, map, airports, carved);
  if (airports && airports.size > 0) {
    for (const [key, zone] of zoneMap) if (!isRestZone(zone)) zone.airports_include = tidyAirportsInclude(key, map, zone, airports, dropped);
  }
  return zoneMap;
}

interface ZoneMaps {
  usable: Map<string, ZoneSetLists | null>;
  dropped: Set<string>;
}

export type ZoneMapCurator = (map: string, zones: Map<string, Zone>) => void;

function buildZoneMaps(x: AwardExtraction, chartZones: ZoneSetLists | null, airports: Map<string, Airport> | undefined, dropped: string[], carved: string[], lost: LostCatchAlls, curate?: ZoneMapCurator): ZoneMaps {
  const names = x.zone_maps.map((m) => slugify(m.name));
  const named = new Set(x.tables.flatMap((t) => (t.zone_map === null ? [] : [slugify(t.zone_map)])));
  const maps: ZoneMaps = { usable: new Map(), dropped: new Set() };
  x.zone_maps.forEach((m, i) => {
    const name = names[i];
    if (name === "") {
      dropped.push(`zone map "${m.name}" dropped: its name has no letters or digits`);
    } else if (names.indexOf(name) !== names.lastIndexOf(name)) {
      if (!maps.dropped.has(name)) dropped.push(`zone map ${name} dropped: two zone maps share that name`);
      maps.dropped.add(name);
    } else if (!named.has(name)) {
      dropped.push(`zone map ${name} dropped: no table names it`);
    } else {
      const zones = buildZoneSet(m.zones, name, airports, dropped, carved, lost);
      curate?.(name, zones);
      if (zones.size === 0) {
        dropped.push(`zone map ${name} dropped: it has no zones`);
        maps.dropped.add(name);
      } else {
        const sorted = sortedZones(zones);
        maps.usable.set(name, sameZoneSet(sorted, chartZones) ? null : sorted);
      }
    }
  });
  return maps;
}

export function extractedAreaLabel(within: ExtractedWithin): string {
  if (isSameCountry(within)) return "one country";
  const zone = within.zone?.trim() ? [`zone ${within.zone.trim()}`] : [];
  return [...zone, ...upperSorted(within.countries), ...upperSorted(within.regions), ...upperSorted(within.airports)].join(", ") || "an empty area";
}

function tableArea(extracted: AwardExtraction["tables"][number]["within"], zones: ZoneSetLists | null): { area?: Table["within"]; problem?: string } {
  if (extracted === null) return {};
  if (isSameCountry(extracted)) return { area: SAME_COUNTRY };
  const area: Area = { countries: upperSorted(extracted.countries), regions: upperSorted(extracted.regions), airports: upperSorted(extracted.airports) };
  const hasCodes = area.countries.length + area.regions.length + area.airports.length > 0;
  const zone = extracted.zone === null ? "" : slugify(extracted.zone);
  if (zone === "") return hasCodes ? { area } : { problem: "its within area names no zone and no codes" };
  if (hasCodes) return { problem: "its within area names both a zone and codes" };
  return zones !== null && Object.hasOwn(zones, zone) ? { area: zone } : { problem: `it is limited to zone "${extracted.zone}", which its zones lack` };
}

// The codes an area lists, before the airport tidy drops unknown airports from a zone.
function extractedAreaCodes(x: AwardExtraction, mapName: string | null, within: string | Area): { countries: string[]; airports: string[] } {
  if (typeof within !== "string") return within;
  if (within === SAME_COUNTRY) return { countries: [], airports: [] };
  const zones = mapName === null ? x.zones : (x.zone_maps.find((m) => slugify(m.name) === mapName)?.zones ?? []);
  const zone = zones.find((z) => slugify(z.slug) === within);
  if (zone?.rest) return { countries: [], airports: [] };
  return { countries: upperSorted(zone?.countries ?? []), airports: upperSorted(zone?.airports_include ?? []) };
}

function unknownAreaCodes(codes: { countries: string[]; airports: string[] }, airports: Map<string, Airport>): string[] {
  const countries = new Set([...airports.values()].map((a) => a.country));
  return [...codes.countries.filter((code) => !countries.has(code) && !isIsoCountry(code)), ...codes.airports.filter((code) => !airports.has(code))];
}

const isBlank = (value: string | null): boolean => value === null || value.trim() === "";

const tableTier = (t: AwardExtraction["tables"][number]): { tier?: PriceTier } =>
  t.tier_name === null || isBlank(t.tier_name) || t.tier_rank === null ? {} : { tier: { name: t.tier_name.trim(), rank: t.tier_rank } };

export function resolveUnit(x: AwardExtraction): PriceUnit | null {
  if (x.unit_kind === "currency") {
    const currency = x.unit_currency?.trim().toUpperCase() ?? "";
    return /^[A-Z]{3}$/.test(currency) ? { kind: "currency", currency } : null;
  }
  if (x.unit_kind === "named") {
    const name = x.unit_name?.trim() ?? "";
    return name === "" ? null : { kind: "named", name };
  }
  return isBlank(x.unit_currency) && isBlank(x.unit_name) ? { kind: "points" } : null;
}

export const describeUnit = (x: AwardExtraction): string => `${x.unit_kind}, ${x.unit_kind === "currency" ? x.unit_currency : x.unit_kind === "named" ? x.unit_name : `currency ${x.unit_currency}, name ${x.unit_name}`}`;

export function toAwardState(x: AwardExtraction, program: string, knownCarriers: Set<string>, airports?: Map<string, Airport>, unfound: UnfoundPrice[] = [], curateZoneMap?: ZoneMapCurator): { state: AwardChartState; dropped: string[]; carved: string[] } {
  const unit = resolveUnit(x);
  if (unit === null) throw new Error(`the price unit is unclear (${describeUnit(x)})`);
  const dropped: string[] = [];
  const carved: string[] = [];
  const isChart = x.pricing === "chart";
  const lostCatchAlls: LostCatchAlls = new Map();
  const chartZones = buildZoneSet(isChart ? x.zones : [], null, airports, dropped, carved, lostCatchAlls);
  const zones = chartZones.size > 0 ? sortedZones(chartZones) : null;
  const zoneMaps = buildZoneMaps(isChart ? x : { ...x, zone_maps: [], tables: [] }, zones, airports, dropped, carved, lostCatchAlls, curateZoneMap);
  const seasonMap = new Map<string, SeasonRange[]>();
  for (const s of isChart ? x.seasons : []) {
    const key = slugify(s.slug);
    if (key === "") {
      dropped.push(`season "${s.slug}" dropped: its name has no letters or digits`);
      continue;
    }
    const valid = s.recurring ? isValidMonthDay(s.start) && isValidMonthDay(s.end) : isValidFullDate(s.start) && isValidFullDate(s.end) && s.start <= s.end;
    if (!valid) {
      dropped.push(`season "${key}" range ${s.start} to ${s.end} dropped: not a valid date range`);
      continue;
    }
    const range: SeasonRange = s.recurring ? { start: s.start, end: s.end, recurring: true } : { start: s.start, end: s.end };
    seasonMap.set(key, [...(seasonMap.get(key) ?? []), range]);
  }
  const seasons = seasonMap.size > 0 ? Object.fromEntries([...seasonMap].sort(([a], [b]) => a.localeCompare(b))) : null;

  const chartBasis = x.distance_basis ?? "trip";
  const tables: Table[] = [];
  const checkedNulls = new Map<Row, Set<string>>();
  const droppedAreas: string[] = [];
  const unknownAreas: string[] = [];
  const tripsGroup = (t: AwardExtraction["tables"][number]): string =>
    JSON.stringify([t.carriers, t.carriers === "listed" ? upperSorted(t.carrier_codes) : [], t.trip, t.season === null ? null : slugify(t.season), t.distance_basis ?? chartBasis, t.within === null ? null : extractedAreaLabel(t.within)]);
  const keptGroups = new Set<string>();
  const droppedTiers: { group: string; line: string }[] = [];
  const drop = (t: AwardExtraction["tables"][number], line: string, reason: string): void => {
    dropped.push(line);
    if (t.within !== null) droppedAreas.push(`the table limited to ${extractedAreaLabel(t.within)} was dropped (${reason})`);
    const { tier } = tableTier(t);
    if (tier) droppedTiers.push({ group: tripsGroup(t), line: `the ${tier.name} tier table for ${t.carriers} ${t.trip} ${t.season === null ? "regular" : slugify(t.season)} was dropped (${reason})` });
  };
  for (const [tableIndex, t] of (isChart ? x.tables : []).entries()) {
    if (t.rows.length === 0) {
      drop(t, `a ${t.carriers} ${t.trip} table with no rows dropped`, "it has no rows");
      continue;
    }
    const mapName = t.zone_map === null ? null : slugify(t.zone_map);
    const lost = lostCatchAlls.get(mapName) ?? new Set<string>();
    const namesLost = (r: AwardExtraction["tables"][number]["rows"][number]): boolean => [r.from, r.to].some((end) => end !== null && lost.has(slugify(end)));
    if (t.rows.every(namesLost)) {
      drop(t, `a ${t.carriers} ${t.trip} table dropped: every row names a dropped catch-all zone`, "every row names a dropped catch-all zone");
      continue;
    }
    if (mapName !== null && !zoneMaps.usable.has(mapName)) {
      const reason = `it names zone map "${t.zone_map}", which ${zoneMaps.dropped.has(mapName) ? "was dropped" : "no zone map defines"}`;
      drop(t, `a ${t.carriers} ${t.trip} table dropped: ${reason}`, reason);
      continue;
    }
    const tableZones = mapName === null ? null : zoneMaps.usable.get(mapName)!;
    const within = tableArea(t.within, tableZones ?? zones);
    if (within.problem !== undefined) {
      drop(t, `a ${t.carriers} ${t.trip} table dropped: ${within.problem}`, within.problem);
      continue;
    }
    const season = t.season === null ? null : slugify(t.season);
    if (season !== null && !seasonMap.has(season)) {
      drop(t, `table for season "${season}" dropped: the pages give no dates for that season`, `the pages give no dates for season "${season}"`);
      continue;
    }
    let carriers: CarrierSet = t.carriers === "listed" ? { carriers: [] } : t.carriers;
    if (t.carriers === "listed") {
      const ids = upperSorted(t.carrier_codes).map((code) => {
        if (!knownCarriers.has(carrierId(code))) dropped.push(`table carrier ${code} is not in the dataset`);
        return carrierId(code);
      }).filter((id) => knownCarriers.has(id));
      if (ids.length === 0) {
        drop(t, "a table for listed carriers dropped: none of its carriers are in the dataset", "none of its carriers are in the dataset");
        continue;
      }
      carriers = { carriers: ids };
    }
    const table: Table = {
      carriers,
      trip: t.trip,
      season,
      ...(t.distance_basis !== null && t.distance_basis !== chartBasis ? { distance_basis: t.distance_basis } : {}),
      ...(tableZones !== null ? { zones: structuredClone(tableZones) } : {}),
      ...(within.area !== undefined ? { within: within.area } : {}),
      ...tableTier(t),
      ...(t.connections_change_price ? { connections_change_price: true as const } : {}),
      rows: t.rows.flatMap((r, rowIndex) => {
        if (namesLost(r)) return [];
        const row: Row = {
          from: r.from === null ? null : slugify(r.from),
          to: r.to === null ? null : slugify(r.to),
          symmetric: r.symmetric,
          distance: rowBand(r, within.area !== undefined),
          prices: r.prices as Prices,
        };
        const nulled = unfound.filter((u) => u.cell?.table === tableIndex && u.cell.row === rowIndex).map((u) => u.cabin);
        if (nulled.length > 0) checkedNulls.set(row, new Set(nulled));
        return [row];
      }),
    };
    if (isBlank(t.tier_name) !== (t.tier_rank === null)) dropped.push(`tier of table ${tableLabel(table)} dropped: it needs both a tier_name and a tier_rank`);
    const unknown = airports && airports.size > 0 && table.within !== undefined ? unknownAreaCodes(extractedAreaCodes(x, mapName, table.within), airports) : [];
    if (unknown.length > 0) unknownAreas.push(`the area of table ${tableLabel(table)} lists unknown code(s) ${unknown.join(", ")}`);
    tables.push(table);
    keptGroups.add(tripsGroup(t));
  }

  // A dropped limited table would leave the trips inside its area to the general table: a wrong price.
  if (droppedAreas.length > 0) throw new Error(`${droppedAreas.join("; ")}; trips inside it would be priced from the general table`);
  // An unknown code (UK for GB) leaves the real country's trips to the general table: a wrong price.
  if (unknownAreas.length > 0) throw new Error(`${unknownAreas.join("; ")}; fix the chart's area before it can be priced`);
  // A dropped tier beside a kept one would price the trip from the kept tiers alone: the partial range spec A forbids.
  const lostTiers = droppedTiers.filter((d) => keptGroups.has(d.group)).map((d) => d.line);
  if (lostTiers.length > 0) throw new Error(`${lostTiers.join("; ")} while another tier of the same trips remains; a quote would leave that tier's price out`);

  const merged = mergeTables(tables, dropped);
  if (x.distance_unit === "km") convertKilometerBands(merged);
  fillNoneFromSiblings(merged, checkedNulls, dropped);
  if (isChart && x.distance_basis === null && !merged.some((t) => t.distance_basis === "segment")) dropped.push("distance basis not stated; assumed trip (check: Avios-style charts price each flight)");

  const byCarrier: AwardChartState["surcharges"]["by_carrier"] = {};
  for (const s of x.surcharges_by_carrier) {
    const id = carrierId(s.carrier_code);
    if (knownCarriers.has(id)) byCarrier[id] = { level: s.level, typical_usd: s.typical_usd };
    else dropped.push(`surcharge for unknown carrier ${s.carrier_code.trim().toUpperCase()}`);
  }

  const dynamicCarriers: string[] = [];
  for (const code of isChart ? upperSorted(x.dynamic_carrier_codes) : []) {
    if (knownCarriers.has(carrierId(code))) dynamicCarriers.push(carrierId(code));
    else dropped.push(`dynamic carrier ${code} is not in the dataset`);
  }

  const state: AwardChartState = {
    program,
    pricing: x.pricing,
    unit,
    one_way: x.one_way,
    zones,
    tables: isChart ? merged : null,
    distance_basis: isChart ? (x.distance_basis ?? "trip") : null,
    seasons: isChart ? seasons : null,
    surcharges: { default: x.surcharges_default, by_carrier: byCarrier },
    dynamic: x.pricing === "dynamic" ? { floor: (x.dynamic_floor as Prices | null) ?? null, cap: (x.dynamic_cap as Prices | null) ?? null } : null,
    dynamic_carriers: dynamicCarriers,
    notes: x.notes,
  };
  return { state: canonicalAwardState(state), dropped, carved };
}

const CATEGORY_NAME = /^[A-Za-z0-9][A-Za-z0-9 .-]*$/;

export function toHotelState(x: HotelExtraction, program: string): { state: HotelChartState; dropped: string[] } {
  const dropped: string[] = [];
  const isChart = x.pricing === "chart";
  const categories: Record<string, Record<string, number | null>> = {};
  for (const c of isChart ? x.categories : []) {
    const name = c.category.trim();
    if (!CATEGORY_NAME.test(name)) {
      dropped.push(`category "${c.category}" dropped: its name is not a valid category name`);
      continue;
    }
    if (name in categories) {
      dropped.push(`category "${name}" dropped: it repeats an earlier category`);
      continue;
    }
    const seasons: Record<string, number | null> = {};
    for (const p of c.prices) {
      const key = slugify(p.season);
      if (key === "") dropped.push(`season "${p.season}" of category "${name}" dropped: its name has no letters or digits`);
      else if (key in seasons) dropped.push(`season "${p.season}" of category "${name}" dropped: it repeats an earlier season`);
      else seasons[key] = p.points;
    }
    if (Object.keys(seasons).length === 0) {
      dropped.push(`category "${name}" dropped: it has no prices`);
      continue;
    }
    categories[name] = seasons;
  }
  return {
    state: canonicalHotelState({
      program,
      pricing: x.pricing,
      categories: isChart && Object.keys(categories).length > 0 ? categories : null,
      dynamic: x.pricing === "dynamic" ? { floor: x.dynamic_floor, cap: x.dynamic_cap } : null,
      notes: x.notes,
    }),
    dropped,
  };
}

export function extractAward(ask: StructuredAsk, programName: string, today: string, pages: ReadPage[]): Promise<AwardExtraction> {
  return ask.ask({ system: AWARD_SYSTEM_PROMPT, user: chartMessage(programName, today, pages), schema: awardExtractionSchema, where: `award chart for ${programName}` });
}

export function extractHotel(ask: StructuredAsk, programName: string, today: string, pages: ReadPage[]): Promise<HotelExtraction> {
  return ask.ask({ system: HOTEL_SYSTEM_PROMPT, user: chartMessage(programName, today, pages), schema: hotelExtractionSchema, where: `hotel chart for ${programName}` });
}
