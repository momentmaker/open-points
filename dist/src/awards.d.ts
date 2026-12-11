import { type Dataset, type Entity } from "./state.js";
import { type Zone } from "./geo.js";
import { type Source } from "./replay.js";
export type Cabin = "economy" | "premium" | "business" | "first";
export declare const CABINS: readonly Cabin[];
export type Price = number | null | "none";
export type Prices = Record<Cabin, Price>;
export type Level = "none" | "low" | "high" | null;
export interface Band {
    min: number;
    max: number | null;
}
export interface Row {
    from: string | null;
    to: string | null;
    symmetric: boolean;
    distance: Band | null;
    prices: Prices;
}
export interface PriceTier {
    name: string;
    rank: number;
}
export type CarrierSet = "own" | "partners" | "all" | {
    carriers: string[];
};
export interface Area {
    countries: string[];
    regions: string[];
    airports: string[];
}
export declare const SAME_COUNTRY = "same-country";
export interface Table {
    carriers: CarrierSet;
    trip: "one-way" | "round-trip";
    season: string | null;
    distance_basis?: "trip" | "segment";
    zones?: Record<string, Zone>;
    within?: string | Area;
    tier?: PriceTier;
    connections_change_price?: true;
    rows: Row[];
}
export interface Notes {
    stopovers: string | null;
    open_jaw: string | null;
    mixed_cabin: string | null;
}
export type PriceUnit = {
    kind: "points";
} | {
    kind: "currency";
    currency: string;
} | {
    kind: "named";
    name: string;
};
export type SeasonRange = {
    start: string;
    end: string;
} | {
    start: string;
    end: string;
    recurring: true;
};
export declare function inSeason(range: SeasonRange, date: string): boolean;
export interface AwardChartState {
    program: string;
    pricing: "chart" | "dynamic" | "unknown";
    unit: PriceUnit;
    one_way: "allowed" | "half-round-trip" | "not-allowed" | null;
    zones: Record<string, Zone> | null;
    tables: Table[] | null;
    distance_basis: "trip" | "segment" | null;
    seasons: Record<string, SeasonRange[]> | null;
    surcharges: {
        default: Level;
        by_carrier: Record<string, {
            level: Level;
            typical_usd: number | null;
        }>;
    };
    dynamic: {
        floor: Prices | null;
        cap: Prices | null;
    } | null;
    dynamic_carriers: string[];
    notes: Notes;
}
export interface AwardRequest {
    program: string;
    from: string;
    to: string;
    via?: string[];
    cabin: Cabin;
    carrier: string;
    date?: string;
}
export type Points = number | {
    min: number;
    max: number;
};
export type TierQuote = PriceTier & {
    points: Points;
};
export type AwardQuote = {
    status: "priced";
    program: string;
    points: Points;
    tiers: TierQuote[] | null;
    unit: PriceUnit;
    trip: "one-way" | "round-trip";
    halved: boolean;
    zones: {
        from: string | null;
        to: string | null;
    } | null;
    distance: number;
    near_band_edge: boolean;
    season: string | null;
    surcharges: {
        level: Level;
        typical_usd: number | null;
    };
    verified: boolean;
    verified_as_of: string | null;
    sources: Source[];
    notes: Notes;
} | {
    status: "dynamic";
    program: string;
    floor: number | null;
    cap: number | null;
    unit: PriceUnit;
    verified: boolean;
    sources: Source[];
} | {
    status: "not-bookable";
    program: string;
    reason: "carrier" | "cabin";
} | {
    status: "unknown";
    program: string;
    reason: "no-chart" | "no-zone" | "no-row" | "no-price";
    detail: string;
};
export declare function provenance(entity: Entity, asOf: string): {
    verified: boolean;
    verified_as_of: string | null;
    sources: Source[];
};
export declare function awardPrice(dataset: Dataset, request: AwardRequest, opts?: {
    asOf?: string;
}): AwardQuote;
export declare function awardOptions(dataset: Dataset, request: Omit<AwardRequest, "program">, opts?: {
    asOf?: string;
}): AwardQuote[];
export interface HotelChartState {
    program: string;
    pricing: "chart" | "dynamic" | "unknown";
    categories: Record<string, Record<string, number | null>> | null;
    dynamic: {
        floor: number | null;
        cap: number | null;
    } | null;
    notes: {
        free_night: string | null;
        other: string | null;
    };
}
export type HotelQuote = {
    status: "priced";
    program: string;
    points: number | {
        min: number;
        max: number;
    };
    season: string | null;
    verified: boolean;
    verified_as_of: string | null;
    sources: Source[];
    notes: HotelChartState["notes"];
} | {
    status: "dynamic";
    program: string;
    floor: number | null;
    cap: number | null;
    verified: boolean;
    sources: Source[];
} | {
    status: "unknown";
    program: string;
    reason: "no-chart" | "no-category" | "no-price";
    detail: string;
};
export declare function hotelPrice(dataset: Dataset, request: {
    program: string;
    category: string;
    season?: string;
}, opts?: {
    asOf?: string;
}): HotelQuote;
