import { toWindow } from "../../../src/dates.js";
import { replaySteps } from "../../../src/replay.js";
export function offerPoints(offer) {
    const total = (offer?.tiers ?? [])
        .flatMap((t) => t.rewards ?? [])
        .filter((r) => r.type === "points" && typeof r.points === "number")
        .reduce((sum, r) => sum + r.points, 0);
    return total > 0 ? total : null;
}
export function isUpTo(offer) {
    return (offer?.tiers ?? []).some((t) => t.up_to === true);
}
export function publicOffer(state) {
    const offers = state?.offers;
    return offers?.public ?? null;
}
export function liveOffer(state, date) {
    if (state.status !== "active")
        return null;
    const offer = publicOffer(state);
    return offer?.ends != null && offer.ends < date ? null : offer;
}
export const inEffectBy = (p) => (p.exact ? p.start : p.end);
export function valueHistory(timeline, today, read, same = (a, b) => a === b) {
    const initial = toWindow(timeline.initial.effective);
    if (initial.end > today)
        return [];
    const windows = new Map([["initial", initial]]);
    const settled = timeline.events.filter((e) => {
        const window = toWindow(e.effective);
        windows.set(e.key, window);
        return window.end <= today;
    });
    const out = [];
    for (const step of replaySteps({ ...timeline, events: settled }, "new").steps) {
        const value = read(step.state);
        const last = out.at(-1);
        if (value === null || (last && same(last.value, value)))
            continue;
        const { start, end } = windows.get(step.key);
        out.push({ start, end, exact: start === end, value });
    }
    return out;
}
function offerReading(state) {
    const offer = publicOffer(state);
    const points = offerPoints(offer);
    return points === null ? null : { points, upTo: isUpTo(offer) };
}
export function offerHistory(timeline, today) {
    const same = (a, b) => a.points === b.points && a.upTo === b.upTo;
    return valueHistory(timeline, today, offerReading, same).map(({ value, ...when }) => ({ ...when, ...value }));
}
export function standing(offers) {
    if (offers.at(-1)?.upTo)
        return null;
    const history = offers.filter((o) => !o.upTo);
    if (history.length < 2)
        return null;
    const current = history[history.length - 1].points;
    const count = history.length;
    const since = inEffectBy(history[0]);
    if (history.every((h) => h.points === current))
        return { kind: "usual", count, since };
    if (history.every((h) => h.points <= current))
        return { kind: "highest", count, since };
    const values = history.map((h) => h.points);
    const tally = new Map();
    values.forEach((p) => tally.set(p, (tally.get(p) ?? 0) + 1));
    const [usual, seen] = [...tally.entries()].sort((a, b) => b[1] - a[1] || values.lastIndexOf(b[0]) - values.lastIndexOf(a[0]))[0];
    if (seen < 2)
        return null;
    if (current === usual)
        return { kind: "usual", count, since };
    return { kind: current > usual ? "above-usual" : "below-usual", usual, count, since };
}
