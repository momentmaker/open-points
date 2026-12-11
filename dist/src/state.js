import { TIMELINE_KINDS } from "./kinds.js";
import { asOf, replay } from "./replay.js";
export function stateOf(entity, opts = {}) {
    if (!TIMELINE_KINDS.has(entity.kind))
        return entity.json;
    const timeline = entity.json;
    const audience = opts.audience ?? "new";
    return opts.asOf ? asOf(timeline, opts.asOf, audience).state : replay(timeline, audience).state;
}
