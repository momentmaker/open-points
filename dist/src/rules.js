import { isValidFullDate } from "./dates.js";
import { stateOf } from "./state.js";
import { asOf as replayAsOf, isVerifiedAsOf } from "./replay.js";
export function addWindow(date, window) {
    const [y, m, d] = date.split("-").map(Number);
    if ("days" in window)
        return new Date(Date.UTC(y, m - 1, d + window.days)).toISOString().slice(0, 10);
    const total = m - 1 + window.months;
    const year = y + Math.floor(total / 12);
    const month = ((total % 12) + 12) % 12;
    const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    return new Date(Date.UTC(year, month, Math.min(d, last))).toISOString().slice(0, 10);
}
const inWindow = (date, window, asOf) => addWindow(date, window) > asOf;
function cardInfo(dataset, id, asOf) {
    const entity = dataset.entities.get(id);
    if (!entity || entity.kind !== "card")
        throw new Error(`Unknown card "${id}"`);
    const state = (stateOf(entity, { asOf }) ?? stateOf(entity));
    const business = state.business;
    return {
        issuer: state.issuer,
        family: typeof state.family === "string" && state.family !== "none" ? state.family : null,
        segment: state.segment,
        reportsToPersonal: state.segment === "personal" ? true : business && typeof business === "object" ? (business.reports_to_personal_credit ?? null) : null,
        cardType: (state.card_type ?? null),
    };
}
function checkDates(entry, index) {
    const card = typeof entry.card === "string" ? entry.card : entry.card?.issuer;
    const dates = [["opened", entry.opened]];
    if (entry.closed !== null)
        dates.push(["closed", entry.closed]);
    if (entry.bonus_received !== null && entry.bonus_received !== "none")
        dates.push(["bonus_received", entry.bonus_received]);
    for (const [field, value] of dates) {
        if (typeof value !== "string" || !isValidFullDate(value))
            throw new Error(`history[${index}] (${card}): ${field} "${value}" must be a real YYYY-MM-DD date`);
    }
}
function issuerId(dataset, issuer) {
    if (dataset.entities.get(issuer)?.kind === "issuer")
        return issuer;
    const name = issuer.toLowerCase();
    const match = [...dataset.entities.values()].find((e) => e.kind === "issuer" && stateOf(e)?.name?.en?.toLowerCase() === name);
    return match?.id ?? issuer;
}
function account(dataset, entry, index, asOf) {
    checkDates(entry, index);
    if (typeof entry.card === "string")
        return { id: entry.card, ...cardInfo(dataset, entry.card, asOf), entry };
    const { issuer, segment, reports_to_personal_credit } = entry.card;
    return { id: null, issuer: issuerId(dataset, issuer), family: null, segment, reportsToPersonal: segment === "personal" ? true : reports_to_personal_credit, cardType: null, entry };
}
function inSet(set, ruleIssuer, card) {
    if ("issuer" in set)
        return card.issuer === ruleIssuer;
    if ("family" in set)
        return card.issuer === ruleIssuer && card.family === set.family;
    return card.id !== null && set.cards.includes(card.id);
}
const isOpenOn = (a, date) => a.entry.opened <= date && (a.entry.closed === null || a.entry.closed > date);
const isOwn = (a) => !a.entry.authorized_user;
function newAccountLimit(rule, accounts, asOf) {
    const p = rule.params;
    let unknownCount = 0;
    const counted = accounts.filter((a) => {
        if (a.entry.opened > asOf || !inWindow(a.entry.opened, p.window, asOf))
            return false;
        if (p.counts.issuers === "same" && a.issuer !== rule.issuer)
            return false;
        if (!p.counts.segments.includes(a.segment))
            return false;
        if (!p.counts.authorized_user && a.entry.authorized_user)
            return false;
        let unknown = false;
        if (p.counts.reports_to_personal_credit === true) {
            if (a.reportsToPersonal === null)
                unknown = true;
            else if (!a.reportsToPersonal)
                return false;
        }
        if (p.counts.card_types) {
            if (a.cardType === null)
                unknown = true;
            else if (!p.counts.card_types.includes(a.cardType))
                return false;
        }
        if (unknown)
            unknownCount++;
        return !unknown;
    });
    if (counted.length > p.max_existing) {
        const dates = counted.map((a) => a.entry.opened).sort();
        return { status: "blocked", until: addWindow(dates[counted.length - p.max_existing - 1], p.window) };
    }
    return counted.length + unknownCount > p.max_existing ? { status: "uncertain", until: null } : null;
}
function holdingLimit(rule, accounts, asOf) {
    const p = rule.params;
    let unknownCount = 0;
    const held = accounts.filter((a) => {
        if (!isOwn(a) || a.issuer !== rule.issuer || !isOpenOn(a, asOf) || !p.counts.segments.includes(a.segment))
            return false;
        if (p.counts.card_types) {
            if (a.cardType === null) {
                unknownCount++;
                return false;
            }
            if (!p.counts.card_types.includes(a.cardType))
                return false;
        }
        return true;
    });
    if (held.length > p.max_existing)
        return { status: "blocked", until: null };
    return held.length + unknownCount > p.max_existing ? { status: "uncertain", until: null } : null;
}
function exclusiveHolding(rule, accounts, asOf, candidate) {
    const held = rule.params.while_holding;
    const matches = (a) => (held === "this-card" ? a.id === candidate.id : inSet(held, rule.issuer, a));
    return accounts.some((a) => isOwn(a) && isOpenOn(a, asOf) && matches(a)) ? { status: "blocked", until: null } : null;
}
function latest(dates) {
    return dates.length === 0 ? null : ([...dates].sort().at(-1) ?? null);
}
function bonusLookback(rule, accounts, asOf, candidate) {
    const p = rule.params;
    const matching = accounts.filter((a) => isOwn(a) && (p.on === "this-card" ? a.id === candidate.id : inSet(p.on, rule.issuer, a)));
    const recent = (date) => date <= asOf && (p.lookback === "lifetime" || inWindow(date, p.lookback, asOf));
    const until = (date) => (p.lookback === "lifetime" ? null : addWindow(date, p.lookback));
    if (p.trigger === "bonus-received") {
        const dated = matching.map((a) => a.entry.bonus_received).filter((d) => typeof d === "string" && d !== "none" && recent(d));
        const hit = latest(dated);
        if (hit)
            return { status: "blocked", until: until(hit) };
        const heldInLookback = (a) => a.entry.opened <= asOf && (p.lookback === "lifetime" || a.entry.closed === null || inWindow(a.entry.closed, p.lookback, asOf));
        return matching.some((a) => a.entry.bonus_received === null && heldInLookback(a)) ? { status: "uncertain", until: null } : null;
    }
    if (p.trigger === "opened") {
        const hit = latest(matching.map((a) => a.entry.opened).filter(recent));
        return hit ? { status: "blocked", until: until(hit) } : null;
    }
    const lastHeld = latest(matching.filter((a) => a.entry.opened <= asOf).map((a) => (a.entry.closed === null || a.entry.closed > asOf ? asOf : a.entry.closed)));
    const stillHeld = matching.some((a) => isOpenOn(a, asOf));
    return lastHeld && recent(lastHeld) ? { status: "blocked", until: stillHeld ? null : until(lastHeld) } : null;
}
const EVALUATE = {
    "new-account-limit": newAccountLimit,
    "holding-limit": holdingLimit,
    "bonus-lookback": bonusLookback,
    "exclusive-holding": exclusiveHolding,
};
function verdict(reasons) {
    const status = reasons.some((r) => r.status === "blocked") ? "blocked" : reasons.length > 0 ? "uncertain" : "likely";
    return { status, reasons };
}
function ruleStates(entity, date) {
    const timeline = entity.json;
    return [
        replayAsOf(timeline, date, "new").state,
        replayAsOf(timeline, date, "new", { pending: "apply" }).state,
    ];
}
const governs = (rule, card) => rule !== null && rule.status === "active" && inSet(rule.applies_to, rule.issuer, card);
function evaluate(rule, accounts, asOf, candidate) {
    if (!governs(rule, candidate))
        return null;
    const outcome = rule.type === "discretionary" ? { status: "uncertain", until: null } : (EVALUATE[rule.type]?.(rule, accounts, asOf, candidate) ?? null);
    return outcome && { effect: rule.effect, ...outcome, summary: rule.summary.en };
}
const laterUntil = (a, b) => (a === null || b === null ? null : a > b ? a : b);
function settle(before, after) {
    if (before === null && after === null)
        return [];
    if (before && after && before.effect === after.effect && before.status === after.status)
        return [{ ...after, until: laterUntil(before.until, after.until) }];
    const summary = (after ?? before).summary;
    const effects = [...new Set([before?.effect, after?.effect].filter((e) => e !== undefined))];
    return effects.map((effect) => ({ effect, status: "uncertain", until: null, summary }));
}
export function eligibility(dataset, cardId, history, opts = {}) {
    const asOf = opts.asOf ?? new Date().toISOString().slice(0, 10);
    const candidateInfo = cardInfo(dataset, cardId, asOf);
    const candidate = { id: cardId, ...candidateInfo, entry: { card: cardId, opened: asOf, closed: null, bonus_received: "none", authorized_user: false } };
    const accounts = history.map((entry, index) => account(dataset, entry, index, asOf));
    const reasons = { "no-approval": [], "no-bonus": [] };
    for (const entity of [...dataset.entities.values()].filter((e) => e.kind === "rule").sort((a, b) => a.id.localeCompare(b.id))) {
        const [before, after] = ruleStates(entity, asOf).map((rule) => evaluate(rule, accounts, asOf, candidate));
        for (const { effect, ...finding } of settle(before, after)) {
            reasons[effect].push({ rule: entity.id, status: finding.status, until: finding.until, verified: isVerifiedAsOf(entity.json, asOf, "new"), summary: finding.summary });
        }
    }
    return { approval: verdict(reasons["no-approval"]), bonus: verdict(reasons["no-bonus"]) };
}
export function rulesGoverning(dataset, cardId, opts = {}) {
    const asOf = opts.asOf ?? new Date().toISOString().slice(0, 10);
    const card = { id: cardId, ...cardInfo(dataset, cardId, asOf) };
    return [...dataset.entities.values()]
        .filter((e) => e.kind === "rule" && ruleStates(e, asOf).some((rule) => governs(rule, card)))
        .map((e) => e.id)
        .sort();
}
