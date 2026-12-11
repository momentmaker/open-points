import { stateOf } from "../../../src/state.js";
import { listText, plural } from "../lib/format.js";
import { entityBasics, entityOf, named } from "./entity.js";
import { datedEvents, firstRecording, happened } from "./events.js";
import { byName, carrierId, endsWhen, memberEnds, slugOf, statesOf, windowText } from "./program.js";
const memberSlugs = (value) => (value && typeof value === "object" ? Object.keys(value).filter((k) => value[k]) : []);
export function memberMoves(change) {
    if (change.path === "/members") {
        const before = memberSlugs("from" in change ? change.from : null);
        const after = memberSlugs("to" in change ? change.to : null);
        return { joins: after.filter((m) => !before.includes(m)), leaves: before.filter((m) => !after.includes(m)) };
    }
    const slug = change.path.slice("/members/".length);
    const was = "from" in change && Boolean(change.from);
    const is = change.op !== "remove" && Boolean(change.to);
    return { joins: !was && is ? [slug] : [], leaves: was && !is ? [slug] : [] };
}
export function memberChanges(event) {
    const moves = event.changes.filter((c) => c.path === "/members" || c.path.startsWith("/members/")).map(memberMoves);
    return { joined: moves.flatMap((m) => m.joins).sort(), left: moves.flatMap((m) => m.leaves).sort() };
}
export function isMember(state, slug) {
    return state !== null && Object.hasOwn(state.members ?? {}, slug);
}
export function membershipMoves(dataset, allianceId, today) {
    return datedEvents(dataset)
        .filter((e) => e.entityId === allianceId && happened(e, today) && !firstRecording(e))
        .map((e) => ({ ...e, moves: memberChanges(e) }));
}
export function lastMove(moves, slug, move) {
    const found = moves.filter((e) => e.moves[move].includes(slug)).at(-1);
    return found ? { start: found.start, end: found.end } : null;
}
export function joinsWhen(alliance, slug, today) {
    return endsWhen(alliance, today, (after) => isMember(after, slug));
}
export function carrierProgram(dataset, state, today) {
    return state.program === null || state.program === "none" ? state.program : named(dataset, state.program, today);
}
function carrierFacts(dataset, id, from, today) {
    const entity = entityOf(dataset, id, from);
    const state = (stateOf(entity, { asOf: today }) ?? stateOf(entity));
    return { ...named(dataset, id, today), iata: state.iata, program: carrierProgram(dataset, state, today) };
}
function moveText(dataset, event, today) {
    const { joined, left } = memberChanges(event);
    const nameList = (slugs) => listText(slugs.map((s) => named(dataset, carrierId(s), today).name));
    const parts = [joined.length > 0 ? `${nameList(joined)} joined` : null, left.length > 0 ? `${nameList(left)} left` : null].filter((p) => p !== null);
    return parts.length > 0 ? parts.join("; ") : event.text;
}
export function allianceBasics(dataset, id, today) {
    return entityBasics(dataset, id, today, { ownText: (event) => moveText(dataset, event, today) });
}
function summarize(v) {
    const count = v.complete
        ? `${v.name} has ${plural(v.members.length, "member airline")}, as recorded.`
        : `${v.name} has at least ${plural(v.members.length, "member airline")}; our member list may be incomplete.`;
    const leaving = v.members.flatMap((m) => (m.leaves ? [`${m.name} leaves on ${windowText(m.leaves)}.`] : []));
    const joining = v.joining.map((m) => `${m.name} joins on ${windowText(m.joins)}.`);
    const former = v.former.map((m) => `${m.name} left on ${windowText(m.left)}.`);
    const programs = v.programs.length > 0 ? `We track ${plural(v.programs.length, "program")} run by its members.` : "We don't track a program run by any of its members.";
    return [count, ...leaving, ...joining, ...former, programs].join(" ");
}
export function allianceView(dataset, id, today) {
    const entity = entityOf(dataset, id, id);
    if (entity.kind !== "alliance")
        throw new Error(`"${id}" is a ${entity.kind}, not an alliance`);
    const state = stateOf(entity, { asOf: today });
    const basics = allianceBasics(dataset, id, today);
    if (!state || !basics)
        return null;
    const moves = membershipMoves(dataset, id, today);
    const members = Object.keys(state.members)
        .map((slug) => ({ ...carrierFacts(dataset, carrierId(slug), id, today), leaves: memberEnds(entity, slug, today) }))
        .sort(byName);
    const outside = statesOf(dataset, "carrier", today).map(([carrier]) => carrier).filter((carrier) => !isMember(state, slugOf(carrier)));
    const joining = outside
        .map((carrier) => ({ ...carrierFacts(dataset, carrier, id, today), joins: joinsWhen(entity, slugOf(carrier), today) }))
        .filter((m) => m.joins !== null)
        .sort(byName);
    const former = outside
        .map((carrier) => ({ ...carrierFacts(dataset, carrier, id, today), left: lastMove(moves, slugOf(carrier), "left") }))
        .filter((m) => m.left !== null)
        .sort(byName);
    const programs = statesOf(dataset, "program", today)
        .filter(([, s]) => s.type === "airline" && isMember(state, slugOf(s.operator)))
        .map(([program, s]) => ({ ...named(dataset, program, today), ends: memberEnds(entity, slugOf(s.operator), today) }))
        .sort(byName);
    const draft = { id, slug: slugOf(id), name: basics.name, complete: state.members_complete, members, joining, former, programs };
    return { ...draft, summary: summarize(draft), basics };
}
export function alliancesIndex(dataset, today) {
    return [...dataset.entities.values()]
        .filter((e) => e.kind === "alliance")
        .map((e) => allianceView(dataset, e.id, today))
        .filter((v) => v !== null)
        .sort(byName);
}
