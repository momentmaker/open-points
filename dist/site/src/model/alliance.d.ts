import { type Dataset, type Entity } from "../../../src/state.js";
import type { Change } from "../../../src/pointer.js";
import { type EntityBasics, type Named } from "./entity.js";
import { type DatedEvent } from "./events.js";
import { type Leaving, type Window } from "./program.js";
export type CarrierProgram = Named | "none" | null;
export interface Airline extends Named {
    iata: string;
    program: CarrierProgram;
}
export interface Member extends Airline {
    leaves: Window | null;
}
export interface AllianceView {
    id: string;
    slug: string;
    name: string;
    complete: boolean;
    members: Member[];
    joining: (Airline & {
        joins: Window;
    })[];
    former: (Airline & {
        left: Window;
    })[];
    programs: Leaving[];
    summary: string;
    basics: EntityBasics;
}
export declare function memberMoves(change: Change): {
    joins: string[];
    leaves: string[];
};
export declare function memberChanges(event: DatedEvent): {
    joined: string[];
    left: string[];
};
export declare function isMember(state: {
    members?: Record<string, true>;
} | null, slug: string): boolean;
export declare function membershipMoves(dataset: Dataset, allianceId: string, today: string): (DatedEvent & {
    moves: {
        joined: string[];
        left: string[];
    };
})[];
export declare function lastMove(moves: ReturnType<typeof membershipMoves>, slug: string, move: "joined" | "left"): Window | null;
export declare function joinsWhen(alliance: Entity, slug: string, today: string): Window | null;
export declare function carrierProgram(dataset: Dataset, state: {
    program: string | null;
}, today: string): CarrierProgram;
export declare function allianceBasics(dataset: Dataset, id: string, today: string): EntityBasics | null;
export declare function allianceView(dataset: Dataset, id: string, today: string): AllianceView | null;
export declare function alliancesIndex(dataset: Dataset, today: string): AllianceView[];
