import { isValidFullDate, toWindow } from "./dates.js";
import { applyChange, ChangeError } from "./pointer.js";
function appliesTo(event, audience) {
    return event.audience === "all" || event.audience === audience;
}
function initialWindow(timeline, errors) {
    try {
        return toWindow(timeline.initial.effective);
    }
    catch (e) {
        errors.push({ eventKey: "initial", message: e.message });
        return null;
    }
}
function placeEvents(timeline, initialStart, errors) {
    const placed = [];
    for (const event of timeline.events) {
        let window;
        try {
            window = toWindow(event.effective);
        }
        catch (e) {
            errors.push({ eventKey: event.key, message: e.message });
            continue;
        }
        if (window.start < initialStart) {
            errors.push({ eventKey: event.key, message: `effective ${window.start} is before the initial state (${initialStart})` });
            continue;
        }
        placed.push({ event, window });
    }
    return placed.sort((a, b) => (a.window.start < b.window.start ? -1 : a.window.start > b.window.start ? 1 : 0));
}
function applyEvent(state, event, errors) {
    let next = state;
    for (const change of event.changes) {
        try {
            next = applyChange(next, change);
        }
        catch (e) {
            if (!(e instanceof ChangeError))
                throw e;
            errors.push({ eventKey: event.key, message: e.message });
            return state;
        }
    }
    return next;
}
export function replaySteps(timeline, audience) {
    const errors = [];
    let state = structuredClone(timeline.initial.state);
    const steps = [{ key: "initial", state }];
    const initial = initialWindow(timeline, errors);
    if (!initial)
        return { steps, errors };
    for (const { event } of placeEvents(timeline, initial.start, errors)) {
        if (!appliesTo(event, audience))
            continue;
        const next = applyEvent(state, event, errors);
        if (next === state)
            continue;
        state = next;
        steps.push({ key: event.key, state });
    }
    return { steps, errors };
}
export function replay(timeline, audience) {
    const { steps, errors } = replaySteps(timeline, audience);
    return { state: steps[steps.length - 1].state, errors };
}
function pathsTouch(a, b) {
    return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}
function audiencesMeet(a, b) {
    return a.audience === "all" || b.audience === "all" || a.audience === b.audience;
}
export function findOverlaps(timeline) {
    const errors = [];
    const initial = initialWindow(timeline, errors);
    if (!initial)
        return [];
    const placed = placeEvents(timeline, initial.start, errors);
    const found = [];
    placed.forEach((a, i) => {
        for (const b of placed.slice(i + 1)) {
            if (a.window.end <= b.window.end || !audiencesMeet(a.event, b.event))
                continue;
            const shared = a.event.changes.flatMap((x) => b.event.changes.filter((y) => pathsTouch(x.path, y.path)).map(() => x.path));
            if (shared.length > 0)
                found.push({ first: a.event.key, second: b.event.key, path: shared[0] });
        }
    });
    return found;
}
export function isVerified(sources) {
    return sources.some((s) => s.type === "primary");
}
export function isVerifiedAsOf(timeline, date, audience) {
    const errors = [];
    const initial = initialWindow(timeline, errors);
    if (!initial || !isVerified(timeline.initial.sources))
        return false;
    return placeEvents(timeline, initial.start, errors)
        .filter(({ event, window }) => appliesTo(event, audience) && window.end <= date)
        .every(({ event }) => isVerified(event.sources));
}
export function asOf(timeline, date, audience, opts = {}) {
    if (!isValidFullDate(date))
        throw new Error(`asOf date "${date}" must be a real YYYY-MM-DD date`);
    const applyPending = opts.pending === "apply";
    const errors = [];
    const initial = initialWindow(timeline, errors);
    if (!initial || date < (applyPending ? initial.start : initial.end))
        return { state: null, uncertain: [], errors };
    let state = structuredClone(timeline.initial.state);
    const uncertain = new Set();
    for (const { event, window } of placeEvents(timeline, initial.start, errors)) {
        if (!appliesTo(event, audience))
            continue;
        const pending = window.start <= date && date < window.end;
        if (window.end <= date || (pending && applyPending))
            state = applyEvent(state, event, errors);
        if (pending)
            for (const change of event.changes)
                uncertain.add(change.path);
    }
    return { state, uncertain: [...uncertain].sort(), errors };
}
