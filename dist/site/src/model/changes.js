import { date, inDays, listText, monthYear, plural } from "../lib/format.js";
import { whenText } from "../lib/labels.js";
import { datedEvents } from "./events.js";
import { cardsById, cardViews, countChanges, listItems, monthEvents, newestFirst, offerEndItems, pastItems, pastListable, unwordedItems, upcomingItems, upcomingUnworded, } from "./listable.js";
export const CHANGES_SHOWN = 50;
const FILTER_KEYS = ["offers", "fees", "earn", "partners", "other"];
const FILTER_OF = { offer: "offers", fee: "fees", earn: "earn", partner: "partners", chart: "partners", other: "other" };
const descending = (a, b) => (a < b ? 1 : a > b ? -1 : 0);
const monthOf = (iso) => iso.slice(0, 7);
export function filterKey(kind) {
    return FILTER_OF[kind];
}
export function byDay(items) {
    const days = new Map();
    for (const item of items) {
        const key = `${item.start}|${item.end}`;
        const day = days.get(key) ?? { start: item.start, end: item.end, exact: item.exact, items: [] };
        day.items.push(item);
        days.set(key, day);
    }
    return [...days.values()].sort((a, b) => descending(a.end, b.end) || descending(a.start, b.start));
}
function listed(dataset, today) {
    return { dataset, cards: cardsById(cardViews(dataset, today)), events: datedEvents(dataset), today };
}
export function changeMonths(dataset, today) {
    return months(listed(dataset, today));
}
function months({ dataset, cards, events, today }) {
    const past = events.filter((e) => pastListable(e, cards, today));
    const current = monthOf(today);
    const listedMonths = [...new Set([...past.map((e) => monthOf(e.end)), current])].sort();
    return listedMonths.map((month, i) => {
        const inMonth = past.filter((e) => monthOf(e.end) === month);
        const items = newestFirst(listItems(dataset, cards, inMonth, (e) => e.end, today));
        const also = newestFirst(unwordedItems(dataset, cards, inMonth, (e) => e.end, today));
        const dates = [...items, ...also].map((item) => item.date).sort(descending);
        return {
            month,
            days: byDay(items),
            also,
            counts: countChanges(events, month, today),
            existing: monthEvents(events, month, today).filter((e) => e.audience === "existing").length,
            prev: listedMonths[i - 1] ?? null,
            next: listedMonths[i + 1] ?? null,
            lastChanged: dates[0] ?? null,
        };
    });
}
function indexSummary(shown, months, counted) {
    const latest = shown[0];
    if (!latest)
        return "No change is recorded yet.";
    const since = `Since ${monthYear(months[0].month)}, ${plural(counted, "change")} ${counted === 1 ? "has" : "have"} taken effect for new applicants or everyone; each month's count is below.`;
    return `The latest change took effect ${whenText(latest)}: ${latest.text}. Below are the ${shown.length} most recent, newest first. ${since}`;
}
export function changesIndex(dataset, today) {
    const context = listed(dataset, today);
    const { cards, events } = context;
    const shown = pastItems(dataset, cards, events, today).slice(0, CHANGES_SHOWN);
    const all = months(context);
    const counted = all.reduce((n, m) => n + m.counts.total, 0);
    return {
        days: byDay(shown),
        shown: shown.length,
        counted,
        latest: shown[0] ?? null,
        summary: indexSummary(shown, all, counted),
        filters: FILTER_KEYS.map((key) => ({ key, count: shown.filter((i) => filterKey(i.kind) === key).length })),
        months: all.map((m) => ({ month: m.month, count: m.counts.total })),
    };
}
function upcomingWhen(item) {
    if (item.exact)
        return `${whenText(item)}, ${inDays(item.days)}`;
    if (item.by)
        return `by ${date(item.end)} (date uncertain), ${inDays(item.days)} at the latest`;
    return `${whenText(item)}, ${inDays(item.days)} at the earliest`;
}
function aheadParts(events, offerEnds) {
    return [...(events > 0 ? [plural(events, "dated change")] : []), ...(offerEnds > 0 ? [plural(offerEnds, "offer end date")] : [])];
}
function comingUpSummary(items, also, events, offerEnds, today) {
    const next = items[0];
    if (next) {
        const ahead = `${listText(aheadParts(events, offerEnds))} ${events + offerEnds === 1 ? "is" : "are"} ahead`;
        const extra = also.length > 0 ? `, plus ${plural(also.length, "change")} listed at the end that this page doesn't yet put in words` : "";
        return `Next: ${next.text}, ${upcomingWhen(next)}. In all, ${ahead}${extra}.`;
    }
    if (also.length > 0) {
        return `No dated change we can describe or offer end date is ahead, but ${plural(also.length, "change")} ${also.length === 1 ? "is" : "are"} scheduled; ${also.length === 1 ? "it's" : "they're"} listed below.`;
    }
    return `Nothing is scheduled: no dated change or offer end date is ahead as of ${date(today)}.`;
}
export function comingUpView(dataset, today) {
    const { cards, events } = listed(dataset, today);
    const items = upcomingItems(dataset, cards, events, today);
    const also = upcomingUnworded(dataset, cards, events, today);
    const months = new Map();
    for (const item of items)
        months.set(monthOf(item.date), [...(months.get(monthOf(item.date)) ?? []), item]);
    const offerEnds = offerEndItems(cards).length;
    return {
        months: [...months].map(([month, monthItems]) => ({ month, items: monthItems })),
        also,
        next: items[0] ?? null,
        events: items.length - offerEnds,
        offerEnds,
        summary: comingUpSummary(items, also, items.length - offerEnds, offerEnds, today),
    };
}
