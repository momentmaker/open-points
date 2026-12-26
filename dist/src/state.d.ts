import { type Kind } from "./kinds.js";
import { type Audience } from "./replay.js";
export interface Entity {
    id: string;
    kind: Kind;
    file: string;
    text: string;
    json: unknown;
}
export interface Dataset {
    entities: Map<string, Entity>;
}
export declare function stateOf(entity: Entity, opts?: {
    asOf?: string;
    audience?: Audience;
}): Record<string, unknown> | null;
