import { type DateSpec } from "./dates.js";
import { type Change } from "./pointer.js";
export type Audience = "new" | "existing";
type State = Record<string, unknown>;
export interface Source {
    url: string;
    archive_url: string | null;
    type: "primary" | "secondary";
    kind: string;
    accessed: string;
    quote: string | null;
}
export interface TimelineEvent {
    key: string;
    announced: string | null;
    effective: DateSpec;
    audience: Audience | "all";
    changes: Change[];
    sources: Source[];
    note: string | null;
}
export interface Timeline {
    $schema: string;
    id: string;
    initial: {
        effective: DateSpec;
        state: State;
        sources: Source[];
    };
    events: TimelineEvent[];
}
export interface ReplayError {
    eventKey: string;
    message: string;
}
export interface Step {
    key: string;
    state: State;
}
export declare function replaySteps(timeline: Timeline, audience: Audience): {
    steps: Step[];
    errors: ReplayError[];
};
export declare function replay(timeline: Timeline, audience: Audience): {
    state: State;
    errors: ReplayError[];
};
export interface Overlap {
    first: string;
    second: string;
    path: string;
}
export declare function findOverlaps(timeline: Timeline): Overlap[];
export declare function isVerified(sources: Source[]): boolean;
export declare function isVerifiedAsOf(timeline: Timeline, date: string, audience: Audience): boolean;
export declare function asOf(timeline: Timeline, date: string, audience: Audience, opts?: {
    pending?: "skip" | "apply";
}): {
    state: State | null;
    uncertain: string[];
    errors: ReplayError[];
};
export {};
