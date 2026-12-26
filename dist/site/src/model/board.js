import { toWindow } from "../../../src/dates.js";
import { asOf } from "../../../src/replay.js";
import { daysUntil, shiftMonth } from "../lib/format.js";
import { datedEvents } from "./events.js";
import { cardName, cardsById, cardViews, countChanges, pastItems, touches, upcomingItems } from "./listable.js";
import { entityPath } from "./paths.js";
import { isUpTo, liveOffer, offerPoints } from "./standing.js";
const LIST_LENGTH = 6;
const SERIES_COVERAGE = 0.8;
const MIN_CHANGE_CARDS = 10;
const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const sum = (values) => values.reduce((total, v) => total + v, 0);
const mean = (values) => (values.length === 0 ? null : Math.round(sum(values) / values.length));
function monthEnd(month) {
    const [y, m] = month.split("-").map(Number);
    return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
function yearAgoMonthEnd(today) {
    const yearAgo = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`;
    const end = monthEnd(yearAgo.slice(0, 7));
    return end <= yearAgo ? end : monthEnd(shiftMonth(yearAgo.slice(0, 7), -1));
}
function livePointsAt(timeline, date) {
    const { state, uncertain } = asOf(timeline, date, "new");
    if (!state || uncertain.some((p) => touches(p, "/offers") || touches(p, "/status")))
        return null;
    const offer = liveOffer(state, date);
    return isUpTo(offer) ? null : offerPoints(offer);
}
function indexSeries(timelines, today, todayCards) {
    const first = timelines.map((t) => toWindow(t.initial.effective).end.slice(0, 7)).sort(order)[0];
    const last = shiftMonth(today.slice(0, 7), -1);
    const series = [];
    for (let month = first; month <= last; month = shiftMonth(month, 1)) {
        const end = monthEnd(month);
        const offers = timelines.map((t) => livePointsAt(t, end)).filter((p) => p !== null);
        const average = mean(offers);
        if (average !== null)
            series.push({ month, average, cards: offers.length });
    }
    const start = series.findIndex((p) => p.cards >= SERIES_COVERAGE * todayCards);
    return start === -1 ? [] : series.slice(start);
}
function indexChange(current, today) {
    const since = yearAgoMonthEnd(today);
    const matched = current.flatMap(({ timeline, points }) => {
        const then = livePointsAt(timeline, since);
        return then === null ? [] : [{ then, now: points }];
    });
    if (matched.length < MIN_CHANGE_CARDS)
        return null;
    const [then, now] = [sum(matched.map((m) => m.then)), sum(matched.map((m) => m.now))];
    return { pct: Math.round(((now - then) / then) * 1000) / 10, since, cards: matched.length };
}
function bonusIndex(dataset, views, today) {
    const timelineOf = (id) => dataset.entities.get(id)?.json;
    const current = views.flatMap((v) => (v.offer?.points != null && !v.offer.upTo ? [{ timeline: timelineOf(v.id), points: v.offer.points }] : []));
    const average = mean(current.map((c) => c.points));
    if (average === null)
        return null;
    const cards = [...dataset.entities.values()].filter((e) => e.kind === "card").map((e) => e.json);
    const change = indexChange(current, today);
    return {
        average,
        cards: current.length,
        series: indexSeries(cards, today, current.length),
        changePct: change?.pct ?? null,
        changeBasis: change ? { since: change.since, cards: change.cards } : null,
    };
}
function verifiedThisWeek(open, verified, today) {
    if (verified === null || Object.keys(verified).length === 0)
        return null;
    const checked = open.map((v) => verified[v.id]).filter((d) => d !== undefined);
    return { verified: checked.filter((d) => daysUntil(d, today) <= 7).length, watched: checked.length };
}
function offersAtHigh(open) {
    const withOffer = open.filter((v) => v.offer?.points != null && !v.offer.upTo && v.standing !== null);
    const byPoints = (a, b) => b.offer?.points - a.offer?.points;
    const high = withOffer.filter((v) => v.standing?.kind === "highest" || v.standing?.kind === "above-usual").sort(byPoints);
    const low = withOffer.filter((v) => v.standing?.kind === "below-usual").sort(byPoints);
    return [...high, ...low].slice(0, LIST_LENGTH).map((v) => ({
        id: v.id,
        path: entityPath(v.id),
        name: cardName(v),
        points: v.offer?.points,
        upTo: (v.offer?.tiers.length ?? 0) > 1,
        standing: v.standing,
        series: v.offerSeries.flatMap(({ points, upTo }) => (points === null ? [] : [{ points, upTo }])),
    }));
}
function comingUp(dataset, cards, events, today) {
    return upcomingItems(dataset, cards, events, today).slice(0, LIST_LENGTH);
}
function whatChanged(dataset, cards, events, today) {
    return pastItems(dataset, cards, events, today).slice(0, LIST_LENGTH);
}
export function board(dataset, today, dataDate, verified) {
    const views = cardViews(dataset, today);
    const cards = cardsById(views);
    const open = views.filter((v) => v.status === "active");
    const events = datedEvents(dataset);
    return {
        bonusIndex: bonusIndex(dataset, views, today),
        changesThisMonth: countChanges(events, today.slice(0, 7), today),
        verifiedThisWeek: verifiedThisWeek(open, verified, today),
        dataDate,
        offersAtHigh: offersAtHigh(open),
        comingUp: comingUp(dataset, cards, events, today),
        whatChanged: whatChanged(dataset, cards, events, today),
    };
}
