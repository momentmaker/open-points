import { type Cabin, type Price, type Table } from "../../../src/awards.js";
import { type Dataset } from "../../../src/state.js";
import type { Source } from "../../../src/replay.js";
import { type EntityBasics, type Named } from "./entity.js";
import { type Pricing, type Window } from "./program.js";
export interface Cell {
    state: "price" | "unknown" | "none";
    text: string;
}
export interface ZoneView {
    slug: string;
    rest: boolean;
    text: string | null;
    except: string[];
    countries: string[];
    regions: string[];
    regionsExcluded: string[];
    airports: string[];
    airportsExcluded: string[];
}
export interface ZoneMap {
    anchor: string;
    title: string;
    tables: number[];
    zones: ZoneView[];
}
export type CarrierMark = Named & {
    note: string | null;
};
export interface TableRow {
    route: {
        from: string;
        to: string;
        symmetric: boolean;
    } | null;
    distance: string | null;
    cells: Cell[];
}
export interface TableView {
    anchor: string;
    heading: string;
    carriers: {
        text: string;
        listed: CarrierMark[] | null;
    };
    within: string | null;
    dynamicExcept: Named[];
    trip: Table["trip"];
    distanceBasis: string | null;
    connectionsChangePrice: boolean;
    zoneMap: string | null;
    hasRoute: boolean;
    hasDistance: boolean;
    cabins: Cabin[];
    notOffered: Cabin[];
    rows: TableRow[];
}
export interface SeasonView {
    key: string;
    label: string;
    ranges: string[];
}
export interface Provenance {
    since: Window;
    sources: Source[];
    verified: string | null;
}
export interface AwardChartView extends Provenance {
    id: string;
    slug: string;
    name: string;
    program: Named;
    pricing: Pricing;
    unit: string;
    oneWay: string;
    distanceBasis: string | null;
    dynamic: {
        cabin: Cabin;
        floor: Cell;
        cap: Cell;
    }[] | null;
    dynamicCarriers: Named[];
    surcharges: {
        default: string;
        byCarrier: {
            carrier: Named;
            level: string;
            typical: string | null;
        }[];
    };
    notes: {
        label: string;
        text: string;
    }[];
    seasons: SeasonView[];
    zoneMaps: ZoneMap[];
    zoneCount: number;
    tables: TableView[];
    seasonsEnded: boolean;
    summary: string;
    basics: EntityBasics;
}
export interface HotelChartView extends Provenance {
    id: string;
    slug: string;
    name: string;
    program: Named;
    pricing: Pricing;
    levels: {
        key: string;
        label: string;
    }[];
    categories: {
        key: string;
        cells: Cell[];
    }[];
    dynamic: {
        floor: string;
        cap: string;
    } | null;
    notes: {
        label: string;
        text: string;
    }[];
    summary: string;
    basics: EntityBasics;
}
export interface ChartRow {
    id: string;
    path: string;
    name: string;
    program: Named;
    pricing: Pricing;
    dynamicCarriers: number;
    lastChanged: string;
}
export declare function priceCell(price: Price): Cell;
export declare function chartBasics(dataset: Dataset, id: string, today: string): EntityBasics | null;
export declare const SEASONS_ENDED = "This chart's recorded seasons have all ended, so prices for future dates aren't recorded.";
export declare function zonesText(v: {
    zoneMaps: ZoneMap[];
    zoneCount: number;
}): string;
export declare function awardChartView(dataset: Dataset, id: string, today: string): AwardChartView | null;
export declare function hotelChartView(dataset: Dataset, id: string, today: string): HotelChartView | null;
export declare function chartsIndex(dataset: Dataset, today: string): {
    award: ChartRow[];
    hotel: ChartRow[];
};
