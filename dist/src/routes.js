import { stateOf } from "./state.js";
const slugOf = (id) => id.slice(id.lastIndexOf("/") + 1);
const routeKey = (route) => route.hops.map((h) => h.transfer).join(">");
function requireKind(dataset, id, kind) {
    const entity = dataset.entities.get(id);
    if (!entity || entity.kind !== kind)
        throw new Error(`Unknown ${kind} "${id}"`);
}
export function canBook(dataset, programId, carrierId, opts = {}) {
    const at = { asOf: opts.asOf, audience: "new" };
    const entity = dataset.entities.get(programId);
    const program = entity ? stateOf(entity, at) : null;
    if (!program || program.type !== "airline" || program.bookable === "none")
        return false;
    const targetSlug = slugOf(carrierId);
    const { include, exclude } = program.bookable;
    if (include && Object.hasOwn(include, targetSlug))
        return true;
    if (exclude && Object.hasOwn(exclude, targetSlug))
        return false;
    if (program.operator === carrierId)
        return true;
    if (program.bookable.default !== "alliance")
        return false;
    const operatorSlug = slugOf(program.operator);
    return [...dataset.entities.values()]
        .filter((e) => e.kind === "alliance")
        .map((e) => stateOf(e, at))
        .some((a) => a !== null && Object.hasOwn(a.members, operatorSlug) && Object.hasOwn(a.members, targetSlug));
}
export function routes(dataset, fromProgram, toCarrier, opts = {}) {
    requireKind(dataset, fromProgram, "program");
    requireKind(dataset, toCarrier, "carrier");
    const at = { asOf: opts.asOf, audience: "new" };
    const entities = [...dataset.entities.values()].sort((a, b) => a.id.localeCompare(b.id));
    const outgoing = new Map();
    for (const entity of entities.filter((e) => e.kind === "transfer")) {
        const state = stateOf(entity, at);
        if (!state || state.status !== "active")
            continue;
        const list = outgoing.get(state.from) ?? [];
        const hop = { transfer: entity.id, ...state };
        list.push(opts.holding ? { ...hop, ratio: ratioFor(hop, opts.holding) } : hop);
        outgoing.set(state.from, list);
    }
    const allowed = (hop) => {
        if (!opts.holding)
            return true;
        if (hop.requires_any_card === null)
            return false;
        return hop.requires_any_card.length === 0 || hop.requires_any_card.some((card) => opts.holding?.includes(card));
    };
    const maxHops = opts.maxHops ?? 3;
    const found = [];
    const visited = new Set([fromProgram]);
    const walk = (program, hops) => {
        if (canBook(dataset, program, toCarrier, { asOf: opts.asOf }))
            found.push({ hops, bookWith: program });
        if (hops.length >= maxHops)
            return;
        for (const hop of outgoing.get(program) ?? []) {
            if (visited.has(hop.to) || !allowed(hop))
                continue;
            visited.add(hop.to);
            walk(hop.to, [...hops, hop]);
            visited.delete(hop.to);
        }
    };
    walk(fromProgram, []);
    return found.sort((a, b) => a.hops.length - b.hops.length || a.bookWith.localeCompare(b.bookWith) || routeKey(a).localeCompare(routeKey(b)));
}
function ratioFor(hop, holding) {
    const byCard = hop.ratio_by_card ?? {};
    const held = holding.filter((card) => Object.hasOwn(byCard, card)).map((card) => byCard[card]);
    if (held.length === 0)
        return hop.ratio;
    return held.sort((a, b) => b.to / b.from - a.to / a.from)[0];
}
export function convert(points, hops, holding = []) {
    let amount = points;
    for (const hop of hops) {
        const ratio = ratioFor(hop, holding);
        if (ratio === null)
            return null;
        if (typeof hop.minimum === "number" && amount < hop.minimum)
            return 0;
        if (typeof hop.increment === "number")
            amount = Math.floor(amount / hop.increment) * hop.increment;
        const base = Math.floor(amount / ratio.from) * ratio.to;
        const bonus = hop.block_bonus !== null && typeof hop.block_bonus === "object"
            ? Math.floor(amount / hop.block_bonus.every) * hop.block_bonus.bonus
            : 0;
        amount = base + bonus;
    }
    return amount;
}
