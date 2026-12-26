export type Kind = "card" | "program" | "issuer" | "transfer" | "carrier" | "alliance" | "rule" | "transfer-bonus" | "categories" | "airports" | "award-chart" | "hotel-chart";
export declare const KIND_BY_FOLDER: Readonly<Record<string, Kind>>;
export declare const TIMELINE_KINDS: ReadonlySet<Kind>;
export declare const AIRPORTS_ID = "global/geo/airports";
export declare function kindOfId(id: string): Kind | null;
