import { TIMELINE_KINDS, type Kind } from "./kinds.js";
import { asOf, replay, type Audience, type Timeline } from "./replay.js";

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

export function stateOf(
  entity: Entity,
  opts: { asOf?: string; audience?: Audience } = {},
): Record<string, unknown> | null {
  if (!TIMELINE_KINDS.has(entity.kind)) return entity.json as Record<string, unknown>;
  const timeline = entity.json as Timeline;
  const audience = opts.audience ?? "new";
  return opts.asOf ? asOf(timeline, opts.asOf, audience).state : replay(timeline, audience).state;
}
