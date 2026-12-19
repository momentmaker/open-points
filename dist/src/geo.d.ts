import type { Dataset } from "./state.js";
export interface Airport {
    iata: string;
    name: string;
    country: string;
    region: string;
    lat: number;
    lon: number;
}
export interface ListedZone {
    countries: string[];
    regions: string[];
    regions_exclude: string[];
    airports_include: string[];
    airports_exclude: string[];
}
export interface RestZone {
    rest: true;
    except: string[];
}
export type Zone = ListedZone | RestZone;
export declare const isRestZone: (zone: Zone) => zone is RestZone;
export declare const hasNoMembers: (zone: Zone) => boolean;
export declare function airportIndex(dataset: Dataset): Map<string, Airport>;
export declare function inZone(airport: Airport, zone: Zone): boolean;
export declare function zonesOf(airport: Airport, zones: Record<string, Zone>): string[];
export declare const namedZones: (zones: Record<string, Zone>) => Record<string, ListedZone>;
export declare function isIsoCountry(code: string): boolean;
export interface ZoneSet {
    zones: Record<string, Zone>;
    owner: "chart" | "tables";
    tables: number[];
}
export declare function zoneSets(chartZones: Record<string, Zone> | null | undefined, tables: readonly {
    zones?: Record<string, Zone>;
}[]): ZoneSet[];
export declare function distanceMiles(a: Airport, b: Airport): number;
