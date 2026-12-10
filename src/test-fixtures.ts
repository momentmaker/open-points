import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { formatJson } from "./canonical.js";
import { SCHEMA_BASE } from "./schema.js";

export type TimelineJson = {
  $schema: string;
  id: string;
  initial: { effective: unknown; state: Record<string, any>; sources: unknown[] };
  events: unknown[];
};

export function source(overrides: Record<string, unknown> = {}) {
  return {
    url: "https://example.com/card",
    archive_url: null,
    type: "primary",
    kind: "official-page",
    accessed: "2026-11-30",
    quote: "Annual fee: $95",
    ...overrides,
  };
}

export function event(key: string, effective: unknown, changes: unknown[], overrides: Record<string, unknown> = {}) {
  return { key, announced: null, effective, audience: "all", changes, sources: [source()], note: null, ...overrides };
}

export function timeline(kind: string, id: string, state: Record<string, unknown>, events: unknown[] = []): TimelineJson {
  return {
    $schema: `${SCHEMA_BASE}${kind}.schema.json`,
    id,
    initial: { effective: "2020-01-01", state, sources: [source()] },
    events,
  };
}

export function ruleState(overrides: Record<string, unknown> = {}) {
  return {
    issuer: "us/issuers/test-bank",
    effect: "no-approval",
    applies_to: { issuer: true },
    type: "new-account-limit",
    params: {
      max_existing: 4,
      window: { months: 24 },
      counts: { issuers: "all", segments: ["personal", "business"], reports_to_personal_credit: true, authorized_user: true, card_types: null },
    },
    summary: { en: "Applications are usually denied with 5 or more new personal accounts in 24 months." },
    status: "active",
    ...overrides,
  };
}

export function cardState(overrides: Record<string, unknown> = {}) {
  return {
    name: { en: "Test Card" },
    issuer: "us/issuers/test-bank",
    network: "visa",
    segment: "personal",
    family: "none",
    status: "active",
    predecessor: "none",
    program: "us/programs/test-points",
    annual_fee: { amount: 9500, currency: "USD", tax_included: null, first_year_waived: false, waiver_condition: null },
    fx_fee_bps: 0,
    earn: {
      dining: {
        label: "3x points on dining",
        category: "dining",
        points: 3,
        per: { amount: 100, currency: "USD" },
        rounding: null,
        cap: "none",
        min_transaction: null,
        cap_group: null,
        channel: "any",
        rotating: false,
        auto_top_category: false,
      },
    },
    credits: null,
    benefits: null,
    business: "none",
    requires_local_credit_history: null,
    card_type: "credit",
    offers: null,
    links: { official: "https://example.com/card", terms: null },
    ...overrides,
  };
}

export function programState(overrides: Record<string, unknown> = {}) {
  return {
    name: { en: "Test Points" },
    type: "bank",
    operator: "none",
    pooling: "own-cards",
    bookable: "none",
    links: { official: null },
    ...overrides,
  };
}

export function airlineProgramState(operator: string, overrides: Record<string, unknown> = {}) {
  return programState({
    name: { en: "Test Air Miles" },
    type: "airline",
    operator,
    pooling: null,
    bookable: { default: "alliance", exclude: null, include: null },
    ...overrides,
  });
}

export function transferState(from: string, to: string, overrides: Record<string, unknown> = {}) {
  return {
    from,
    to,
    ratio: { from: 1, to: 1 },
    block_bonus: "none",
    minimum: "none",
    increment: "none",
    fee: "none",
    annual_cap: "none",
    transfer_time: null,
    requires_any_card: [],
    ratio_by_card: null,
    status: "active",
    ...overrides,
  };
}

export function carrierState(iata: string, overrides: Record<string, unknown> = {}) {
  return { name: { en: `Carrier ${iata}` }, iata, program: "none", ...overrides };
}

export function allianceState(members: string[], complete = true) {
  return {
    name: { en: "Test Alliance" },
    members: Object.fromEntries(members.map((slug) => [slug, true])),
    members_complete: complete,
  };
}

export function issuerState(overrides: Record<string, unknown> = {}) {
  return { name: { en: "Test Bank" }, parent: "none", links: { official: null }, ...overrides };
}

export function categoriesFile() {
  return {
    $schema: `${SCHEMA_BASE}categories.schema.json`,
    id: "global/taxonomy/categories",
    categories: { dining: { name: { en: "Dining" } }, other: { name: { en: "Everything else" } } },
  };
}

export function airport(iata: string, country: string, region: string, lat: number, lon: number) {
  return { iata, name: `${iata} Airport`, country, region, lat, lon };
}

export const TEST_AIRPORTS = [
  airport("HND", "JP", "JP-13", 35.5523, 139.78),
  airport("HNL", "US", "US-HI", 21.3187, -157.9225),
  airport("ICN", "KR", "KR-28", 37.4691, 126.451),
  airport("JFK", "US", "US-NY", 40.6398, -73.7789),
  airport("LHR", "GB", "GB-ENG", 51.4706, -0.4619),
  airport("LPA", "ES", "ES-CN", 27.9319, -15.3866),
  airport("MAD", "ES", "ES-M", 40.4719, -3.5626),
  airport("NRT", "JP", "JP-12", 35.7647, 140.3864),
  airport("SFO", "US", "US-CA", 37.6189, -122.375),
];

export function airportsFile(airports: unknown[] = TEST_AIRPORTS) {
  return {
    $schema: `${SCHEMA_BASE}airports.schema.json`,
    id: "global/geo/airports",
    source: { url: "https://example.com/airports.csv", fetched: "2026-12-07" },
    airports,
  };
}

export function smallWorld(): Record<string, unknown> {
  return {
    "global/taxonomy/categories": categoriesFile(),
    "global/carriers/xa": timeline("carrier", "global/carriers/xa", carrierState("XA", { program: "global/programs/xa-miles" })),
    "global/carriers/xb": timeline("carrier", "global/carriers/xb", carrierState("XB")),
    "global/carriers/xc": timeline("carrier", "global/carriers/xc", carrierState("XC", { program: "global/programs/xc-miles" })),
    "global/alliances/test-alliance": timeline("alliance", "global/alliances/test-alliance", allianceState(["xa", "xb"])),
    "global/programs/xa-miles": timeline("program", "global/programs/xa-miles", airlineProgramState("global/carriers/xa")),
    "global/programs/xc-miles": timeline("program", "global/programs/xc-miles", airlineProgramState("global/carriers/xc")),
    "global/programs/hotel-points": timeline(
      "program",
      "global/programs/hotel-points",
      programState({ name: { en: "Hotel Points" }, type: "hotel" }),
    ),
    "global/transfers/hotel-points/xa-miles": timeline(
      "transfer",
      "global/transfers/hotel-points/xa-miles",
      transferState("global/programs/hotel-points", "global/programs/xa-miles", {
        ratio: { from: 3, to: 1 },
        block_bonus: { every: 60000, bonus: 5000 },
      }),
    ),
    "us/issuers/test-bank": timeline("issuer", "us/issuers/test-bank", issuerState()),
    "us/programs/test-points": timeline("program", "us/programs/test-points", programState()),
    "us/transfers/test-points/xa-miles": timeline(
      "transfer",
      "us/transfers/test-points/xa-miles",
      transferState("us/programs/test-points", "global/programs/xa-miles", { minimum: 1000, increment: 1000 }),
    ),
    "us/transfers/test-points/hotel-points": timeline(
      "transfer",
      "us/transfers/test-points/hotel-points",
      transferState("us/programs/test-points", "global/programs/hotel-points", { ratio: { from: 1, to: 2 } }),
    ),
    "us/cards/test-bank/test-card": timeline("card", "us/cards/test-bank/test-card", cardState()),
  };
}

export function tl(world: Record<string, unknown>, id: string): TimelineJson {
  const found = world[id];
  if (!found) throw new Error(`smallWorld has no entity "${id}"`);
  return found as TimelineJson;
}

function writeFile(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

export function writeData(files: Record<string, unknown>, raw: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), "open-points-"));
  const dataDir = join(root, "data");
  mkdirSync(dataDir, { recursive: true });
  writeFile(join(root, "redirects.json"), "{}\n");
  for (const [id, json] of Object.entries(files)) writeFile(join(dataDir, `${id}.json`), formatJson(json));
  for (const [rel, text] of Object.entries(raw)) writeFile(join(dataDir, rel), text);
  return dataDir;
}

export function awardChartState(overrides: Record<string, unknown> = {}) {
  const zone = (countries: string[], regions: string[] = [], regionsExclude: string[] = []) => ({ countries, regions, regions_exclude: regionsExclude, airports_include: [], airports_exclude: [] });
  return {
    program: "global/programs/xa-miles",
    pricing: "chart",
    unit: { kind: "points" },
    one_way: "allowed",
    zones: { home: zone(["US"], [], ["US-HI"]), hawaii: zone([], ["US-HI"]), asia: zone(["JP", "KR"]) },
    tables: [
      {
        carriers: "partners",
        trip: "one-way",
        season: null,
        rows: [
          { from: "home", to: "asia", symmetric: true, distance: { min: 0, max: 6000 }, prices: { economy: 35000, premium: null, business: 75000, first: "none" } },
          { from: "home", to: "asia", symmetric: true, distance: { min: 6000, max: null }, prices: { economy: 45000, premium: null, business: 87500, first: "none" } },
          { from: "home", to: "hawaii", symmetric: true, distance: null, prices: { economy: 15000, premium: null, business: 30000, first: "none" } },
          { from: "asia", to: "asia", symmetric: true, distance: null, prices: { economy: 10000, premium: null, business: 25000, first: "none" } },
        ],
      },
      {
        carriers: "own",
        trip: "one-way",
        season: null,
        rows: [{ from: "home", to: "asia", symmetric: true, distance: null, prices: { economy: 30000, premium: 50000, business: 70000, first: 110000 } }],
      },
    ],
    distance_basis: "trip",
    seasons: null,
    surcharges: { default: "low", by_carrier: { "global/carriers/xb": { level: "high", typical_usd: 450 } } },
    dynamic: null,
    dynamic_carriers: [],
    notes: { stopovers: "One stopover for 5,000 points", open_jaw: null, mixed_cabin: null },
    ...overrides,
  };
}

// Turkish-style promotion and standard tables pricing the same routes, listed dearest first.
export function tieredChartState(overrides: Record<string, unknown> = {}) {
  const row = (to: string, economy: number, business: number) => ({ from: "home", to, symmetric: true, distance: null, prices: { economy, premium: null, business, first: "none" } });
  const table = (name: string, rank: number, business: number) => ({
    carriers: "partners",
    trip: "one-way",
    season: null,
    tier: { name, rank },
    rows: [row("asia", business / 2, business), row("hawaii", 7500 * rank, 15000 * rank)],
  });
  return awardChartState({ tables: [table("Award Ticket", 2, 8500), table("Promotion Award Ticket", 1, 4500)], ...overrides });
}

export function hotelChartState(overrides: Record<string, unknown> = {}) {
  return {
    program: "global/programs/hotel-points",
    pricing: "chart",
    categories: { "1": { "off-peak": 3500, standard: 5000, peak: 6500 }, "2": { "off-peak": 6500, standard: 8000, peak: null } },
    dynamic: null,
    notes: { free_night: null, other: null },
    ...overrides,
  };
}

export function chartWorld(): Record<string, unknown> {
  const world = smallWorld();
  world["global/geo/airports"] = airportsFile();
  world["global/award-charts/xa-miles"] = timeline("award-chart", "global/award-charts/xa-miles", awardChartState());
  world["global/hotel-charts/hotel-points"] = timeline("hotel-chart", "global/hotel-charts/hotel-points", hotelChartState());
  return world;
}
