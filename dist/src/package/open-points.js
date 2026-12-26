import { awardPrice } from "../awards.js";
import { datasetFromFile } from "../dataset-file.js";
import { localToday, realDate } from "../dates.js";
import { TIMELINE_KINDS } from "../kinds.js";
import { resolveId } from "../redirect-ids.js";
import { asOf as replayAsOf, isVerifiedAsOf } from "../replay.js";
import { routes } from "../routes.js";
import { eligibility } from "../rules.js";
import { stateOf } from "../state.js";
import { entityName } from "../../site/src/model/names.js";
import { changeItems } from "./changes.js";
import { searchEntities } from "./search.js";
export const UNNAMED_KINDS = new Set(["categories", "airports", "transfer-bonus"]);
function knownAudience(audience) {
    if (audience !== "new" && audience !== "existing")
        throw new Error(`audience must be "new" or "existing", got "${audience}"`);
    return audience;
}
function positiveLimit(limit) {
    if (limit !== undefined && !(Number.isInteger(limit) && limit > 0))
        throw new Error(`limit must be a positive whole number, got ${limit}`);
    return limit;
}
function listed(dataset, kind, date) {
    if (UNNAMED_KINDS.has(kind))
        throw new Error(`list() has no names for "${kind}"`);
    return [...dataset.entities.values()]
        .filter((entity) => entity.kind === kind)
        .map((entity) => entity.id)
        .sort()
        .map((id) => ({ id, name: entityName(dataset, id, date, id) }));
}
const withArticle = (kind) => (/^[aeiou]/.test(kind) ? `an ${kind}` : `a ${kind}`);
function find(data, asked, date, audience) {
    const id = resolveId(data.redirects, asked);
    const entity = data.dataset.entities.get(id);
    if (!entity)
        return null;
    const head = { id, ...(id === asked ? {} : { movedFrom: asked }), kind: entity.kind };
    const tail = { asOf: date, audience };
    if (!TIMELINE_KINDS.has(entity.kind)) {
        return { ...head, state: structuredClone(entity.json), uncertain: [], verified: false, ...tail };
    }
    const timeline = entity.json;
    const { state, uncertain, errors } = replayAsOf(timeline, date, audience);
    if (errors.length > 0)
        throw new Error(`${id}: ${errors[0].message}`);
    const verified = state !== null && isVerifiedAsOf(timeline, date, audience);
    return { ...head, state, uncertain, verified, ...tail };
}
function ofKind(found, asked, kind) {
    if (found && found.kind !== kind)
        throw new Error(`${asked} is ${withArticle(found.kind)}, not ${withArticle(kind)}`);
    return found;
}
function resolvedHistory(redirects, history) {
    return history.map((entry) => typeof entry.card === "string"
        ? { ...entry, card: resolveId(redirects, entry.card) }
        : { ...entry, card: { ...entry.card, issuer: resolveId(redirects, entry.card.issuer) } });
}
const slugOf = (id) => id.slice(id.lastIndexOf("/") + 1);
// A tool's answer is only as good as the states it reads: when one of them isn't recorded on the
// date, the tool would answer as if that entity didn't exist, so the view answers unknown instead.
function recordedOn(dataset, date) {
    const hasState = (id) => {
        const entity = dataset.entities.get(id);
        return entity === undefined || stateOf(entity, { asOf: date }) !== null;
    };
    const byKind = new Map();
    const allOf = (...kinds) => kinds.every((kind) => {
        if (!byKind.has(kind))
            byKind.set(kind, [...dataset.entities.values()].every((e) => e.kind !== kind || hasState(e.id)));
        return byKind.get(kind);
    });
    return { hasState, allOf };
}
const known = (answer, recorded) => (recorded ? structuredClone(answer) : null);
function view(data, date, audience) {
    const { dataset, redirects } = data;
    const resolve = (id) => resolveId(redirects, id);
    const at = { asOf: date };
    const recorded = recordedOn(dataset, date);
    return {
        version: data.version,
        asOfDate: date,
        audience,
        asOf: (next, opts = {}) => view(data, realDate(next), knownAudience(opts.audience ?? audience)),
        entity: (id) => find(data, id, date, audience),
        card: (id) => ofKind(find(data, id, date, audience), id, "card"),
        program: (id) => ofKind(find(data, id, date, audience), id, "program"),
        list: (kind) => listed(dataset, kind, date),
        routes: (fromProgram, toCarrier, opts = {}) => {
            const found = routes(dataset, resolve(fromProgram), resolve(toCarrier), { ...opts, holding: opts.holding?.map(resolve), ...at });
            return known(found, recorded.allOf("program", "transfer", "carrier", "alliance"));
        },
        awardPrice: (request) => {
            const [program, carrier] = [resolve(request.program), resolve(request.carrier)];
            const quote = awardPrice(dataset, { ...request, program, carrier }, at);
            const needed = [program, carrier, `global/award-charts/${slugOf(program)}`];
            return known(quote, needed.every(recorded.hasState) && recorded.allOf("alliance"));
        },
        eligibility: (card, history) => {
            const [target, entries] = [resolve(card), resolvedHistory(redirects, history)];
            const result = eligibility(dataset, target, entries, at);
            const cards = entries.flatMap((entry) => (typeof entry.card === "string" ? [entry.card] : []));
            return known(result, [target, ...cards].every(recorded.hasState) && recorded.allOf("rule", "issuer"));
        },
        search: (text, opts = {}) => searchEntities(dataset, date, text, positiveLimit(opts.limit) ?? 10),
        changes: (opts = {}) => changeItems(dataset, date, { ...opts, limit: positiveLimit(opts.limit) }),
    };
}
export function createOpenPoints(file, opts = {}) {
    const today = opts.today ?? (() => localToday());
    const data = { version: file.version, dataset: datasetFromFile(file), redirects: file.redirects };
    return view(data, realDate(opts.asOf ?? today()), knownAudience(opts.audience ?? "new"));
}
