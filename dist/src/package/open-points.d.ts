import { type AwardQuote, type AwardRequest } from "../awards.js";
import { type DatasetFile } from "../dataset-file.js";
import { type Kind } from "../kinds.js";
import { type Audience } from "../replay.js";
import { type Route } from "../routes.js";
import { type Eligibility, type HistoryEntry } from "../rules.js";
import type { AllianceState, Airports, AwardChartState, CardState, CarrierState, Categories, HotelChartState, IssuerState, ProgramState, RuleState, TransferBonus, TransferState } from "../types/schema.js";
import type { DatedEvent, EventKind } from "../../site/src/model/events.js";
export interface StateByKind {
    card: CardState;
    program: ProgramState;
    issuer: IssuerState;
    transfer: TransferState;
    carrier: CarrierState;
    alliance: AllianceState;
    rule: RuleState;
    "award-chart": AwardChartState;
    "hotel-chart": HotelChartState;
    "transfer-bonus": TransferBonus;
    categories: Categories;
    airports: Airports;
}
export interface Found<S> {
    id: string;
    movedFrom?: string;
    kind: Kind;
    state: S | null;
    uncertain: string[];
    verified: boolean;
    asOf: string;
    audience: Audience;
}
export type AnyFound = {
    [K in Kind]: Found<StateByKind[K]> & {
        kind: K;
    };
}[Kind];
export interface ChangeItem {
    date: string;
    id: string;
    name: string;
    kind: EventKind;
    audience: DatedEvent["audience"];
    text: string;
    url: string;
}
export interface SearchResult {
    id: string;
    kind: Kind;
    name: string;
}
export type ListableKind = Exclude<Kind, "categories" | "airports" | "transfer-bonus">;
export declare const UNNAMED_KINDS: ReadonlySet<string>;
export interface OpenPoints {
    readonly version: string;
    readonly asOfDate: string;
    readonly audience: Audience;
    asOf(date: string, opts?: {
        audience?: Audience;
    }): OpenPoints;
    entity(id: string): AnyFound | null;
    card(id: string): Found<CardState> | null;
    program(id: string): Found<ProgramState> | null;
    list(kind: ListableKind): Array<{
        id: string;
        name: string;
    }>;
    routes(fromProgram: string, toCarrier: string, opts?: {
        holding?: string[];
        maxHops?: number;
    }): Route[] | null;
    awardPrice(request: AwardRequest): AwardQuote | null;
    eligibility(card: string, history: HistoryEntry[]): Eligibility | null;
    search(text: string, opts?: {
        limit?: number;
    }): SearchResult[];
    changes(opts?: {
        since?: string;
        limit?: number;
    }): ChangeItem[];
}
export declare function createOpenPoints(file: DatasetFile, opts?: {
    asOf?: string;
    audience?: Audience;
    today?: () => string;
}): OpenPoints;
