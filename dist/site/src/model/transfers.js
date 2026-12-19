import { stateOf } from "../../../src/state.js";
import { toWindow } from "../../../src/dates.js";
import { listText, money, points } from "../lib/format.js";
import { fieldName } from "./change-text.js";
import { entityOf, named } from "./entity.js";
import { firstRecording } from "./events.js";
const ratioText = (ratio) => (ratio ? `${ratio.from}:${ratio.to}` : null);
const byName = (a, b) => a.name.localeCompare(b.name, "en-US") || a.id.localeCompare(b.id);
const WEEK = 168;
const DAY = 24;
function unitFor(hours) {
    if (hours.every((h) => h % WEEK === 0))
        return [WEEK, "week"];
    if (hours.every((h) => h % DAY === 0) && Math.max(...hours) > 2 * DAY)
        return [DAY, "day"];
    return [1, "hour"];
}
export function durationText(time) {
    if (time === null)
        return null;
    const { min_hours: min, max_hours: max } = time;
    if (max === 0)
        return "Instant";
    const [size, unit] = unitFor(min === 0 ? [max] : [min, max]);
    const n = (h) => h / size;
    const units = `${unit}${n(max) === 1 ? "" : "s"}`;
    if (min === 0)
        return `Up to ${n(max)} ${units}`;
    if (min === max)
        return `${n(max)} ${units}`;
    return `${n(min)} to ${n(max)} ${units}`;
}
function statusWindow(entity, to) {
    const events = entity.json.events.filter((e) => e.changes.some((c) => c.path === "/status" && "to" in c && c.to === to));
    const last = events.at(-1);
    return last ? toWindow(last.effective) : null;
}
function minimumOf(minimum) {
    return typeof minimum === "number" || minimum === "none" ? minimum : null;
}
function moneyText(m) {
    return m.currency === "USD" ? money(m.amount) : `${(m.amount / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })} ${m.currency}`;
}
export const NO_FEE = "None";
function feeText(fee) {
    if (fee === null)
        return null;
    if (fee === "none")
        return NO_FEE;
    if ("annual" in fee)
        return `${moneyText(fee.annual)} a year`;
    const cap = fee.cap === null ? ", cap not recorded" : fee.cap === "none" ? ", no cap" : `, up to ${moneyText(fee.cap)}`;
    return `${moneyText(fee.amount)} per ${points(fee.per_points)} points${cap}`;
}
export function programType(dataset, id, today) {
    const entity = entityOf(dataset, id, id);
    const state = (stateOf(entity, { asOf: today }) ?? stateOf(entity));
    if (typeof state?.type !== "string")
        throw new Error(`"${id}" has no program type`);
    return state.type;
}
function lineOf(dataset, entity, state, today) {
    const gate = state.requires_any_card;
    return {
        id: entity.id,
        from: named(dataset, state.from, today),
        to: named(dataset, state.to, today),
        ratio: ratioText(state.ratio),
        ratioByCard: Object.entries(state.ratio_by_card ?? {})
            .map(([card, ratio]) => ({ card: named(dataset, card, today), ratio: ratioText(ratio) }))
            .sort((a, b) => byName(a.card, b.card)),
        requiresAnyCard: gate && gate.length > 0 ? gate.map((card) => named(dataset, card, today)).sort(byName) : null,
        cardRuleRecorded: gate !== null,
        status: state.status,
        transferTime: durationText(state.transfer_time),
        minimum: minimumOf(state.minimum),
        fee: feeText(state.fee),
        fromType: programType(dataset, state.from, today),
        starts: state.status === "announced" ? statusWindow(entity, "active") : null,
        ended: state.status === "ended" ? statusWindow(entity, "ended") : null,
    };
}
const cache = new WeakMap();
export function transferLines(dataset, today) {
    const byDate = cache.get(dataset) ?? new Map();
    cache.set(dataset, byDate);
    const cached = byDate.get(today);
    if (cached)
        return cached;
    const lines = readLines(dataset, today);
    byDate.set(today, lines);
    return lines;
}
function readLines(dataset, today) {
    const out = [];
    for (const entity of dataset.entities.values()) {
        if (entity.kind !== "transfer")
            continue;
        const state = stateOf(entity, { asOf: today });
        if (state)
            out.push(lineOf(dataset, entity, state, today));
    }
    return out.sort((a, b) => byName(a.from, b.from) || byName(a.to, b.to));
}
export function opensTo(line, cardId) {
    if (!line.cardRuleRecorded)
        return false;
    return line.requiresAnyCard === null || line.requiresAnyCard.some((card) => card.id === cardId);
}
export function cardRatio(line, cardId) {
    return line.ratioByCard.find((r) => r.card.id === cardId)?.ratio ?? line.ratio;
}
export function ratioGroups(line) {
    const groups = new Map();
    for (const { card, ratio } of line.ratioByCard.filter((r) => r.ratio !== line.ratio))
        groups.set(ratio, [...(groups.get(ratio) ?? []), card]);
    return [...groups].map(([ratio, cards]) => ({ ratio, cards }));
}
export const cardsKey = (cards) => cards.map((c) => c.id).sort().join(" ");
export function sharedGate(lines) {
    const first = lines[0]?.requiresAnyCard;
    if (!first)
        return null;
    return lines.every((l) => l.requiresAnyCard && cardsKey(l.requiresAnyCard) === cardsKey(first)) ? first : null;
}
const lower = (text) => text.charAt(0).toLowerCase() + text.slice(1);
function sideWords(direction, other) {
    const subject = `Transfers ${direction} ${other}`;
    return {
        subject,
        ratio: `Transfer ratio ${direction} ${other}:`,
        perCard: `Per-card ratios for transfers ${direction} ${other}`,
        fee: `Transfer fee ${direction} ${other}:`,
        ended: `${subject} ended`,
        reopened: `${subject} reopened`,
        starts: `${subject} start`,
    };
}
export function pairWords(pair) {
    return { subject: `${pair} transfers`, ratio: `${pair}: ratio`, perCard: `${pair}: per-card ratios`, fee: `${pair}: fee`, ended: `${pair} transfers end`, reopened: `${pair} transfers start`, starts: `${pair} transfers start` };
}
export function transferChangeText(dataset, change, words, today) {
    const after = "to" in change ? change.to : null;
    const before = "from" in change ? change.from : null;
    if (change.path === "/requires_any_card") {
        if (after === null)
            return null;
        const cards = (value) => (Array.isArray(value) ? value : []);
        if (cards(after).length > 0)
            return `${words.subject} now need one of: ${cards(after).map((c) => named(dataset, c, today)).sort(byName).map((c) => c.name).join(", ")}`;
        return cards(before).length > 0 ? `${words.subject} no longer need a specific card` : null;
    }
    if (change.path === "/ratio")
        return `${words.ratio} ${ratioText(before) ?? "not recorded"} → ${ratioText(after) ?? "not recorded"}`;
    if (change.path === "/fee")
        return `${words.fee} ${feeText(before) ?? "not recorded"} → ${feeText(after) ?? "not recorded"}`;
    if (change.path === "/status" && after === "ended")
        return words.ended;
    if (change.path === "/status" && after === "active")
        return before === "announced" ? words.starts : words.reopened;
    if (change.path === "/ratio_by_card")
        return `${words.perCard} changed`;
    return null;
}
export function transferEventText(dataset, event, programId, today) {
    const state = stateOf(entityOf(dataset, event.entityId, programId));
    const outgoing = state.from === programId;
    const direction = outgoing ? "to" : "from";
    const words = sideWords(direction, named(dataset, outgoing ? state.to : state.from, today).name);
    if (firstRecording(event))
        return `${words.subject}: ${listText(event.changes.map((c) => lower(fieldName(c.path))))} first recorded`;
    return event.changes.map((change) => transferChangeText(dataset, change, words, today) ?? `${words.subject}: ${lower(fieldName(change.path))} changed`).join("; ");
}
