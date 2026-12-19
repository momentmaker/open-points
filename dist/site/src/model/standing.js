import { toWindow } from "../../../src/dates.js";
import { money } from "../lib/format.js";
import { replaySteps } from "../../../src/replay.js";
export function offerPoints(offer) {
    const total = (offer?.tiers ?? [])
        .flatMap((t) => t.rewards ?? [])
        .filter((r) => r.type === "points" && typeof r.points === "number")
        .reduce((sum, r) => sum + r.points, 0);
    return total > 0 ? total : null;
}
// Rewards that aren't points, in the page's words: free nights, companion fares, statement credits.
export function offerExtras(offer) {
    return (offer?.tiers ?? [])
        .flatMap((t) => t.rewards ?? [])
        .flatMap((r) => {
        if (r.type === "certificate" && r.label)
            return [r.label];
        if (r.type === "statement-credit" && r.amount)
            return [`${money(r.amount.amount)} statement credit`];
        return [];
    });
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
const UNKNOWN_OFFER = { points: null, upTo: false, extras: [], unknown: true };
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
    if (state.offers === null)
        return UNKNOWN_OFFER;
    const offer = publicOffer(state);
    const points = offerPoints(offer);
    const extras = offerExtras(offer);
    return points === null && extras.length === 0 ? null : { points, upTo: isUpTo(offer), extras };
}
export function offerHistory(timeline, today) {
    const same = (a, b) => a.unknown === b.unknown && a.points === b.points && a.upTo === b.upTo && a.extras.join("\n") === b.extras.join("\n");
    const history = valueHistory(timeline, today, offerReading, same).map(({ value, ...when }) => ({ ...when, ...value }));
    const firstKnown = history.findIndex((o) => !o.unknown);
    return firstKnown === -1 ? [] : history.slice(firstKnown);
}
// Ranks the current offer's points against earlier points offers; an offer of free nights alone has no rank.
export function standing(offers) {
    const last = offers.at(-1);
    if (!last || last.upTo || last.points === null)
        return null;
    const history = offers.filter((o) => !o.upTo && o.points !== null);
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
