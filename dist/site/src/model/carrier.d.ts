import { type Dataset } from "../../../src/state.js";
import { type CarrierProgram } from "./alliance.js";
import { type EntityBasics, type Named, type RelatedEvents } from "./entity.js";
import { type Pricing, type Window } from "./program.js";
export interface ChartPricing {
    chart: Named;
    pricing: Pricing | "no-own-table";
    own: boolean;
    bookable: boolean;
}
export interface CarrierView {
    id: string;
    code: string;
    iata: string;
    name: string;
    alliance: (Named & {
        joined: Window | null;
        leaves: Window | null;
    }) | null;
    joins: (Named & {
        joins: Window;
    }) | null;
    left: (Named & {
        left: Window;
    }) | null;
    program: CarrierProgram;
    bookableBy: (Named & {
        until: Window | null;
    })[];
    charts: ChartPricing[];
    summary: string;
    basics: EntityBasics;
}
export declare function carrierRelated(dataset: Dataset, id: string, today: string): RelatedEvents;
export declare function carrierBasics(dataset: Dataset, id: string, today: string): EntityBasics | null;
export declare function carrierView(dataset: Dataset, id: string, today: string): CarrierView | null;
export declare function carriersIndex(dataset: Dataset, today: string): CarrierView[];
