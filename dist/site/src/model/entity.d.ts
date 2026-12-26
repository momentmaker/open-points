import { type Dataset } from "../../../src/state.js";
import { type Kind } from "../../../src/kinds.js";
import { type Source } from "../../../src/replay.js";
import { type DatedEvent, type EventKind } from "./events.js";
import { entityOf } from "./names.js";
export { entityOf };
export interface TimelineEntry {
    start: string;
    end: string;
    exact: boolean;
    pending: boolean;
    audience: DatedEvent["audience"];
    kind: EventKind;
    text: string;
    sources: Source[];
}
export interface EntityBasics {
    id: string;
    path: string;
    name: string;
    kind: Kind;
    lastChanged: string;
    timeline: TimelineEntry[];
    rawUrl: string;
}
export interface Named {
    id: string;
    name: string;
    path: string;
}
export declare function named(dataset: Dataset, id: string, today: string): Named;
export interface RelatedEvents {
    ids: ReadonlySet<string>;
    text: (event: DatedEvent) => string | null;
}
export interface BasicsOptions {
    related?: RelatedEvents;
    ownText?: (event: DatedEvent) => string;
}
export declare function entityBasics(dataset: Dataset, id: string, today: string, { related, ownText }?: BasicsOptions): EntityBasics | null;
