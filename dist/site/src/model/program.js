import { stateOf } from "../../../src/state.js";
import { toWindow } from "../../../src/dates.js";
import { asOf } from "../../../src/replay.js";
import { canBook } from "../../../src/routes.js";
import { entityBasics, entityOf, named } from "./entity.js";
import { withArticle } from "./summary.js";
import { date, dateWindow, listText, plural } from "../lib/format.js";
import { entityPath } from "./paths.js";
import { sharedGate, transferEventText, transferLines } from "./transfers.js";
export const carrierId = (slug) => `global/carriers/${slug}`;
export const slugOf = (id) => id.slice(id.lastIndexOf("/") + 1);
export const byName = (a, b) => a.name.localeCompare(b.name, "en-US") || a.id.localeCompare(b.id);
export function statesOf(dataset, kind, today) {
    return [...dataset.entities.values()]
        .filter((e) => e.kind === kind)
        .map((e) => [e.id, stateOf(e, { asOf: today })])
        .filter((pair) => pair[1] !== null);
}
export function upcomingWindows(entity, today) {
    return entity.json.events.map((e) => toWindow(e.effective)).filter((w) => w.start > today).sort((a, b) => (a.end < b.end ? -1 : 1));
}
export function endsWhen(entity, today, gone) {
    const timeline = entity.json;
    return upcomingWindows(entity, today).find((w) => {
        const after = asOf(timeline, w.end, "new", { pending: "apply" }).state;
        return after !== null && gone(after);
    }) ?? null;
}
export function memberEnds(entity, slug, today) {
    return endsWhen(entity, today, (after) => !Object.hasOwn(after.members ?? {}, slug));
}
export function allianceIds(dataset) {
    return [...dataset.entities.values()].filter((e) => e.kind === "alliance").map((e) => e.id);
}
export const byEnd = (a, b) => (a.end < b.end ? -1 : a.end > b.end ? 1 : 0);
function partnerListed(dataset, programId, carrierId, at) {
    const state = stateOf(entityOf(dataset, programId, carrierId), { asOf: at });
    if (!state || state.bookable === "none")
        return false;
    return state.bookable.include === null ? null : Object.hasOwn(state.bookable.include, slugOf(carrierId));
}
export function bookableUntil(dataset, programId, carrierId, today) {
    const entities = [programId, ...allianceIds(dataset)].map((id) => entityOf(dataset, id, carrierId));
    const windows = entities.flatMap((e) => upcomingWindows(e, today)).sort(byEnd);
    const viaPartnerList = partnerListed(dataset, programId, carrierId, today) === true;
    const becomesUnknown = (at) => viaPartnerList && partnerListed(dataset, programId, carrierId, at) === null;
    return windows.find((w) => !canBook(dataset, programId, carrierId, { asOf: w.end }) && !becomesUnknown(w.end)) ?? null;
}
export function allianceOf(dataset, operator, today) {
    const found = statesOf(dataset, "alliance", today)
        .filter(([, state]) => Object.hasOwn(state.members ?? {}, slugOf(operator)))
        .map(([id]) => ({ ...named(dataset, id, today), ends: memberEnds(entityOf(dataset, id, id), slugOf(operator), today) }))
        .sort(byName);
    return found[0] ?? null;
}
function bookableOf(dataset, id, state, alliance, today) {
    if (state.type !== "airline" || state.bookable === "none")
        return null;
    const { include, exclude } = state.bookable;
    const listed = new Set([state.operator, ...Object.keys(include ?? {}).map(carrierId)]);
    const allianceAirlines = statesOf(dataset, "carrier", today)
        .map(([carrier]) => carrier)
        .filter((carrier) => !listed.has(carrier) && canBook(dataset, id, carrier, { asOf: today }))
        .map((carrier) => ({ ...named(dataset, carrier, today), ends: bookableUntil(dataset, id, carrier, today) }))
        .sort(byName);
    return {
        alliance: state.bookable.default === "alliance" && alliance ? { id: alliance.id, name: alliance.name, path: alliance.path } : null,
        allianceAirlines,
        partners: include === null ? null : Object.entries(include).map(([slug, { note }]) => ({ ...named(dataset, carrierId(slug), today), note, ends: bookableUntil(dataset, id, carrierId(slug), today) })).sort(byName),
        excluded: Object.keys(exclude ?? {}).map((slug) => named(dataset, carrierId(slug), today)).sort(byName),
    };
}
export function outsidePartners(bookable) {
    const label = bookable.alliance ? `Partners outside ${bookable.alliance.name}` : "Partner airlines";
    if (bookable.partners === null)
        return { label, missing: "not recorded" };
    return { label, missing: bookable.partners.length === 0 ? "none recorded" : null };
}
function chartOf(dataset, id, type, today) {
    const kind = type === "hotel" ? "hotel-chart" : type === "airline" ? "award-chart" : null;
    if (!kind)
        return null;
    const found = statesOf(dataset, kind, today).find(([, state]) => state.program === id);
    if (!found)
        return null;
    const [chartId, state] = found;
    const dynamicCarriers = (state.dynamic_carriers ?? []).map((carrier) => named(dataset, carrier, today)).sort(byName);
    return { id: chartId, path: entityPath(chartId), pricing: state.pricing, dynamicCarriers };
}
const CLOSED_TO_NEW = new Set(["closed-to-new", "product-change-only"]);
function cardsEarning(dataset, id, today, open) {
    return statesOf(dataset, "card", today)
        .filter(([, state]) => state.program === id && open(state.status))
        .map(([card]) => named(dataset, card, today))
        .sort(byName);
}
export const TYPE_ORDER = ["bank", "airline", "hotel", "retail"];
export function programsText(dataset, ends, today) {
    const counts = new Map();
    for (const end of ends) {
        const type = stateOf(entityOf(dataset, end.id, end.id), { asOf: today })?.type ?? "retail";
        counts.set(type, (counts.get(type) ?? 0) + 1);
    }
    const parts = TYPE_ORDER.filter((t) => counts.has(t)).map((t) => plural(counts.get(t) ?? 0, `${t} program`));
    return listText(parts);
}
const possessive = (name) => (name.endsWith("s") ? `${name}'` : `${name}'s`);
const CHART_SENTENCES = {
    chart: "Its awards are priced by a published chart.",
    dynamic: "It prices awards dynamically, with no published chart.",
    unknown: "How it prices awards isn't recorded.",
    none: "We haven't recorded an award chart for it.",
};
function gateClause(lines) {
    const shared = sharedGate(lines);
    if (shared)
        return `, only from ${shared.length} of the cards we track`;
    return lines.some((l) => l.requiresAnyCard) ? ", some only from certain cards" : "";
}
function earnedClause(open, closed) {
    if (open === 0 && closed === 0)
        return "; no card we track earns it";
    if (closed === 0)
        return `, earned by ${plural(open, "card")} open to new applicants`;
    if (open === 0)
        return `, earned by ${plural(closed, "card")} closed to new applicants`;
    return `, earned by ${plural(open, "card")} open to new applicants and ${closed} closed to them`;
}
export function windowText(w) {
    return w.start === w.end ? date(w.end) : `${dateWindow(w.start, w.end)} (date uncertain)`;
}
function identity(v) {
    if (v.type === "bank")
        return `${v.name} is a bank points program${earnedClause(v.earnedBy.length, v.earnedByClosed.length)}.`;
    if (v.operator) {
        const until = v.alliance?.ends ? ` until ${windowText(v.alliance.ends)}` : "";
        return `${v.name} is ${possessive(v.operator.name)} program${v.alliance ? ` in ${v.alliance.name}${until}` : ""}.`;
    }
    return `${v.name} is ${withArticle(`${v.type} program`)}.`;
}
function transfersSentence(dataset, v, today) {
    const out = programsText(dataset, v.transfersOut.map((t) => t.to), today);
    const into = programsText(dataset, v.transfersIn.map((t) => t.from), today);
    if (into)
        return `Points transfer in from ${into}${out ? `, and out to ${out}` : ""}.`;
    if (out)
        return `Its points transfer to ${out}${gateClause(v.transfersOut)}.`;
    return v.type === "bank" ? "We haven't recorded any transfer partners for it." : "We haven't recorded any program that transfers to it.";
}
function chartSentence(chart) {
    const dynamic = chart?.pricing === "chart" ? chart.dynamicCarriers : [];
    if (dynamic.length === 0)
        return CHART_SENTENCES[chart?.pricing ?? "none"];
    return `Its awards are priced by a published chart, except on ${listText(dynamic.map((c) => c.name))}, which ${dynamic.length === 1 ? "is" : "are"} priced dynamically.`;
}
function summarize(dataset, v, today) {
    const chart = v.type === "airline" || v.type === "hotel" ? chartSentence(v.chart) : null;
    return [identity(v), transfersSentence(dataset, v, today), chart].filter(Boolean).join(" ");
}
function transfersTouching(dataset, id) {
    const touching = [...dataset.entities.values()].filter((e) => {
        if (e.kind !== "transfer")
            return false;
        const state = stateOf(e);
        return state?.from === id || state?.to === id;
    });
    return new Set(touching.map((e) => e.id));
}
export function programRelated(dataset, id, today) {
    return { ids: transfersTouching(dataset, id), text: (event) => transferEventText(dataset, event, id, today) };
}
export function programBasics(dataset, id, today) {
    return entityBasics(dataset, id, today, { related: programRelated(dataset, id, today) });
}
export function programView(dataset, id, today) {
    const entity = entityOf(dataset, id, id);
    if (entity.kind !== "program")
        throw new Error(`"${id}" is a ${entity.kind}, not a program`);
    const state = stateOf(entity, { asOf: today });
    const basics = programBasics(dataset, id, today);
    if (!state || !basics)
        return null;
    const lines = transferLines(dataset, today);
    const operator = state.type === "airline" ? named(dataset, state.operator, today) : null;
    const alliance = operator ? allianceOf(dataset, operator.id, today) : null;
    const touches = (t) => t.from.id === id || t.to.id === id;
    const draft = {
        id,
        slug: slugOf(id),
        name: basics.name,
        type: state.type,
        pooling: state.pooling,
        operator,
        alliance,
        earnedBy: cardsEarning(dataset, id, today, (status) => status === "active"),
        earnedByClosed: cardsEarning(dataset, id, today, (status) => CLOSED_TO_NEW.has(status)),
        transfersOut: lines.filter((t) => t.status === "active" && t.from.id === id).sort((a, b) => byName(a.to, b.to)),
        transfersIn: lines.filter((t) => t.status === "active" && t.to.id === id).sort((a, b) => byName(a.from, b.from)),
        announced: lines.filter((t) => t.status === "announced" && touches(t)),
        ended: lines.filter((t) => t.status === "ended" && touches(t)),
        bookable: bookableOf(dataset, id, state, alliance, today),
        chart: chartOf(dataset, id, state.type, today),
    };
    return { ...draft, summary: summarize(dataset, draft, today), basics };
}
export const PROGRAM_GROUPS = [
    { type: "bank", label: "Bank programs" },
    { type: "airline", label: "Airline programs" },
    { type: "hotel", label: "Hotel programs" },
    { type: "retail", label: "Other programs" },
];
export function programsIndex(dataset, today) {
    const views = [...dataset.entities.values()]
        .filter((e) => e.kind === "program")
        .map((e) => programView(dataset, e.id, today))
        .filter((v) => v !== null)
        .sort(byName);
    return PROGRAM_GROUPS.map((g) => ({ ...g, programs: views.filter((v) => v.type === g.type) })).filter((g) => g.programs.length > 0);
}
