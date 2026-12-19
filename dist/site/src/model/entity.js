import { stateOf } from "../../../src/state.js";
import { toWindow } from "../../../src/dates.js";
import { TIMELINE_KINDS } from "../../../src/kinds.js";
import { asOf } from "../../../src/replay.js";
import { datedEvents, firstRecording, happened } from "./events.js";
import { displayName, entityName, entityOf } from "./names.js";
import { dataUrl, entityPath } from "./paths.js";
export { entityOf };
function nameOf(dataset, entity, state, today) {
    if (entity.kind !== "card")
        return entityName(dataset, entity.id, today, entity.id);
    return displayName(entityName(dataset, state.issuer, today, entity.id), state.name.en);
}
export function named(dataset, id, today) {
    const entity = entityOf(dataset, id, id);
    const state = (stateOf(entity, { asOf: today }) ?? stateOf(entity));
    if (!state)
        throw new Error(`"${id}" has no recorded state`);
    return { id, name: nameOf(dataset, entity, state, today), path: entityPath(id) };
}
const FIRST_RECORDED = "First recorded";
export function entityBasics(dataset, id, today, { related, ownText } = {}) {
    const entity = entityOf(dataset, id, id);
    if (!TIMELINE_KINDS.has(entity.kind))
        throw new Error(`"${id}" is a ${entity.kind}, which has no timeline`);
    const timeline = entity.json;
    const state = asOf(timeline, today, "new").state;
    if (!state)
        return null;
    const textOf = (e) => {
        if (e.entityId !== id)
            return related?.ids.has(e.entityId) ? related.text(e) : null;
        return entity.kind !== "card" && firstRecording(e) ? FIRST_RECORDED : (ownText?.(e) ?? e.text);
    };
    const events = datedEvents(dataset)
        .filter((e) => e.start <= today)
        .map((e) => ({ e, text: textOf(e) }))
        .filter((x) => x.text !== null)
        .reverse();
    const lastHappened = events.find(({ e }) => happened(e, today))?.e.end;
    const initial = toWindow(timeline.initial.effective).end;
    return {
        id,
        path: entityPath(id),
        name: nameOf(dataset, entity, state, today),
        kind: entity.kind,
        lastChanged: lastHappened && lastHappened > initial ? lastHappened : initial,
        timeline: events.map(({ e, text }) => ({ start: e.start, end: e.end, exact: e.exact, pending: !happened(e, today), audience: e.audience, kind: e.kind, text, sources: e.sources })),
        rawUrl: dataUrl(id),
    };
}
