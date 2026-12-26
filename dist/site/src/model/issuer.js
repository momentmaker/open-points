import { stateOf } from "../../../src/state.js";
import { listText, plural } from "../lib/format.js";
import { cardsIndex } from "./cards-index.js";
import { entityBasics, entityOf, named } from "./entity.js";
import { entityChanges } from "./feed.js";
import { byName, programsText, slugOf, TYPE_ORDER } from "./program.js";
const NAMED_PROGRAMS = 3;
function programsOf(dataset, rows, today) {
    return [...new Set(rows.map((r) => r.programId))]
        .map((id) => {
        const entity = entityOf(dataset, id, id);
        const state = (stateOf(entity, { asOf: today }) ?? stateOf(entity));
        return { ...named(dataset, id, today), type: state.type };
    })
        .sort((a, b) => TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type) || byName(a, b));
}
function cardsClause(open, closed) {
    const total = plural(open + closed, "card");
    if (closed === 0)
        return `${total} we track, ${open === 1 ? "" : "all "}open to new applicants`;
    if (open === 0)
        return `${total} we track, ${closed === 1 ? "" : "all "}closed to new applicants`;
    return `${total} we track: ${open} open to new applicants and ${closed} closed to them`;
}
function summarize(dataset, v, today) {
    if (v.cards.length + v.closed.length === 0)
        return `We haven't recorded any cards from ${v.name}.`;
    const byType = programsText(dataset, v.programs, today);
    const oneType = new Set(v.programs.map((p) => p.type)).size === 1;
    const programs = v.programs.length <= NAMED_PROGRAMS
        ? `Its cards earn ${listText(v.programs.map((p) => p.name))}.`
        : oneType ? `Its cards earn ${byType}.` : `Its cards earn ${plural(v.programs.length, "points program")}: ${byType}.`;
    return `${v.name} issues ${cardsClause(v.cards.length, v.closed.length)}. ${programs}`;
}
export function issuerBasics(dataset, id, today) {
    const basics = entityBasics(dataset, id, today);
    if (!basics)
        return null;
    const newestCardChange = entityChanges(dataset, basics, today)[0]?.end;
    return newestCardChange && newestCardChange > basics.lastChanged ? { ...basics, lastChanged: newestCardChange } : basics;
}
export function issuerView(dataset, id, today, rows = cardsIndex(dataset, today)) {
    const entity = entityOf(dataset, id, id);
    if (entity.kind !== "issuer")
        throw new Error(`"${id}" is a ${entity.kind}, not an issuer`);
    const state = stateOf(entity, { asOf: today });
    const basics = issuerBasics(dataset, id, today);
    if (!state || !basics)
        return null;
    const ours = rows.filter((r) => r.issuerId === id);
    const draft = {
        id,
        slug: slugOf(id),
        name: basics.name,
        official: state.links.official ?? null,
        cards: ours.filter((r) => r.status === "active"),
        closed: ours.filter((r) => r.status !== "active"),
        programs: programsOf(dataset, ours, today),
    };
    return { ...draft, changes: entityChanges(dataset, basics, today), summary: summarize(dataset, draft, today), basics };
}
export function issuersIndex(dataset, today) {
    const rows = cardsIndex(dataset, today);
    return [...dataset.entities.values()]
        .filter((e) => e.kind === "issuer")
        .map((e) => issuerView(dataset, e.id, today, rows))
        .filter((v) => v !== null)
        .sort(byName);
}
