import type { AwardExtraction } from "./extract.js";

export const prices = (economy: number | null, business: number | null) => ({ economy, premium: null, business, first: "none" as const });

export function extraction(over: Partial<AwardExtraction> = {}): AwardExtraction {
  return {
    pricing: "chart",
    unit_kind: "points",
    unit_currency: null,
    unit_name: null,
    distance_unit: "mi",
    one_way: "allowed",
    distance_basis: "trip",
    zones: [
      { slug: "North America", name: "North America", rest: false, countries: ["us", "CA"], regions: [], regions_exclude: [], airports_include: [], airports_exclude: [] },
      { slug: "Asia 1", name: "Asia 1", rest: false, countries: ["JP"], regions: [], regions_exclude: [], airports_include: [], airports_exclude: [] },
    ],
    zone_maps: [],
    tables: [
      {
        carriers: "partners",
        carrier_codes: [],
        trip: "one-way",
        season: null,
        distance_basis: null,
        zone_map: null,
        within: null,
        tier_name: null,
        tier_rank: null,
        connections_change_price: false,
        rows: [{ from: "North America", to: "Asia 1", symmetric: true, distance_min: null, distance_max: null, prices: prices(35000, 75000), page: 0 }],
      },
    ],
    seasons: [],
    surcharges_default: "low",
    surcharges_by_carrier: [{ carrier_code: "LH", level: "high", typical_usd: 450 }, { carrier_code: "ZZ", level: "high", typical_usd: null }],
    dynamic_floor: null,
    dynamic_cap: null,
    dynamic_carrier_codes: [],
    notes: { stopovers: "5,000 points", open_jaw: null, mixed_cabin: null },
    effective: null,
    effective_future: null,
    quotes: [{ page: 0, quote: "Business 75,000" }],
    disagreements: [],
    ...over,
  };
}
