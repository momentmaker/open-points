import { toWindow } from "../../../src/dates.js";
import { TIMELINE_KINDS } from "../../../src/kinds.js";
import { changeText } from "./change-text.js";
const under = (path, prefix) => path === prefix || path.startsWith(`${prefix}/`);
function eventKind(entityKind, firstPath) {
    if (entityKind === "award-chart" || entityKind === "hotel-chart")
        return "chart";
    if (entityKind === "transfer")
        return "partner";
    const path = firstPath ?? "";
    if (entityKind === "alliance" && under(path, "/members"))
        return "partner";
    if (under(path, "/offers"))
        return "offer";
    if (under(path, "/annual_fee"))
        return "fee";
    if (under(path, "/earn"))
        return "earn";
    if (under(path, "/bookable"))
        return "partner";
    return "other";
}
function windowOf(entityId, event) {
    try {
        return toWindow(event.effective);
    }
    catch (e) {
        throw new Error(`${entityId} event "${event.key}": ${e.message}`);
    }
}
const cache = new WeakMap();
export function datedEvents(dataset) {
    const cached = cache.get(dataset);
    if (cached)
        return cached;
    const events = readEvents(dataset);
    cache.set(dataset, events);
    return events;
}
function readEvents(dataset) {
    const out = [];
    for (const entity of dataset.entities.values()) {
        if (!TIMELINE_KINDS.has(entity.kind))
            continue;
        for (const event of entity.json.events) {
            const { start, end } = windowOf(entity.id, event);
            const paths = event.changes.map((c) => c.path);
            out.push({
                entityId: entity.id,
                entityKind: entity.kind,
                key: event.key,
                start,
                end,
                exact: start === end,
                audience: event.audience,
                kind: eventKind(entity.kind, paths[0]),
                paths,
                changes: event.changes,
                sources: event.sources,
                note: event.note,
                text: event.changes.map(changeText).join("; "),
            });
        }
    }
    const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    return out.sort((a, b) => order(a.end, b.end) || order(a.entityId, b.entityId) || order(a.key, b.key));
}
export function happened(e, today) {
    return e.end <= today;
}
export function upcoming(e, today) {
    return e.start > today;
}
export function firstRecording(e) {
    return e.changes.every((c) => c.op === "set" && c.from === null) || e.paths.some((p) => under(p, "/members_complete"));
}
