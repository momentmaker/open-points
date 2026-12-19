import type { Dataset } from "../../../src/state.js";
import { type Kind } from "../../../src/kinds.js";
import type { Change } from "../../../src/pointer.js";
import type { Source } from "../../../src/replay.js";
export type EventKind = "offer" | "fee" | "earn" | "partner" | "chart" | "other";
export interface DatedEvent {
    entityId: string;
    entityKind: Kind;
    key: string;
    start: string;
    end: string;
    exact: boolean;
    audience: "new" | "existing" | "all";
    kind: EventKind;
    paths: string[];
    changes: Change[];
    sources: Source[];
    note: string | null;
    text: string;
}
export declare function datedEvents(dataset: Dataset): DatedEvent[];
export declare function happened(e: DatedEvent, today: string): boolean;
export declare function upcoming(e: DatedEvent, today: string): boolean;
export declare function firstRecording(e: DatedEvent): boolean;
