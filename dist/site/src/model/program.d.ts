import { type Dataset, type Entity } from "../../../src/state.js";
import { type EntityBasics, type Named, type RelatedEvents } from "./entity.js";
import { type TransferLine } from "./transfers.js";
export type { Named } from "./entity.js";
export type { TransferLine } from "./transfers.js";
export type ProgramType = "bank" | "airline" | "hotel" | "retail";
export type Pricing = "chart" | "dynamic" | "unknown";
export type Window = {
    start: string;
    end: string;
};
export type Leaving = Named & {
    ends: Window | null;
};
export interface Bookable {
    alliance: Named | null;
    allianceAirlines: Leaving[];
    partners: (Named & {
        note: string | null;
        ends: Window | null;
    })[] | null;
    excluded: Named[];
}
export interface ProgramView {
    id: string;
    slug: string;
    name: string;
    type: ProgramType;
    pooling: string | null;
    operator: Named | null;
    alliance: Leaving | null;
    earnedBy: Named[];
    earnedByClosed: Named[];
    transfersOut: TransferLine[];
    transfersIn: TransferLine[];
    announced: TransferLine[];
    ended: TransferLine[];
    bookable: Bookable | null;
    chart: {
        id: string;
        path: string;
        pricing: Pricing;
        dynamicCarriers: Named[];
    } | null;
    summary: string;
    basics: EntityBasics;
}
export declare const carrierId: (slug: string) => string;
export declare const slugOf: (id: string) => string;
export declare const byName: (a: {
    id: string;
    name: string;
}, b: {
    id: string;
    name: string;
}) => number;
export declare function statesOf(dataset: Dataset, kind: string, today: string): [string, Record<string, any>][];
type State = Record<string, any>;
export declare function upcomingWindows(entity: Entity, today: string): Window[];
export declare function endsWhen(entity: Entity, today: string, gone: (after: State) => boolean): Window | null;
export declare function memberEnds(entity: Entity, slug: string, today: string): Window | null;
export declare function allianceIds(dataset: Dataset): string[];
export declare const byEnd: (a: Window, b: Window) => -1 | 0 | 1;
export declare function bookableUntil(dataset: Dataset, programId: string, carrierId: string, today: string): Window | null;
export declare function allianceOf(dataset: Dataset, operator: string, today: string): Leaving | null;
export declare function outsidePartners(bookable: Bookable): {
    label: string;
    missing: "not recorded" | "none recorded" | null;
};
export declare const TYPE_ORDER: ProgramType[];
export declare function programsText(dataset: Dataset, ends: Named[], today: string): string;
export declare function windowText(w: Window): string;
export declare function programRelated(dataset: Dataset, id: string, today: string): RelatedEvents;
export declare function programBasics(dataset: Dataset, id: string, today: string): EntityBasics | null;
export declare function programView(dataset: Dataset, id: string, today: string): ProgramView | null;
export declare const PROGRAM_GROUPS: {
    type: ProgramType;
    label: string;
}[];
export declare function programsIndex(dataset: Dataset, today: string): {
    type: ProgramType;
    label: string;
    programs: ProgramView[];
}[];
