import { parsePointer } from "../../../src/pointer.js";
import { money, points } from "../lib/format.js";
import { offerExtras, offerPoints } from "./standing.js";
const FIELD_NAMES = { fx_fee_bps: "foreign transaction fee", annual_fee: "annual fee" };
const words = (segment) => FIELD_NAMES[segment] ?? segment.replace(/[-_]/g, " ");
const capitalized = (s) => s.charAt(0).toUpperCase() + s.slice(1);
export function fieldName(path) {
    const [first = "", ...rest] = parsePointer(path).map(words);
    return rest.length > 0 ? `${capitalized(first)}: ${rest.join(" ")}` : capitalized(first);
}
const field = (value, key) => (value && typeof value === "object" ? value[key] : undefined);
const numberOrNull = (value) => (typeof value === "number" ? value : null);
function arrow(label, before, after, show, unit = "", gone = "none recorded") {
    if (before === after)
        return null;
    if (after === null)
        return before === null ? null : `${label}: ${show(before)}${unit} → ${gone}`;
    if (before === null)
        return `${label}: ${show(after)}${unit}`;
    return `${label}: ${show(before)} → ${show(after)}${unit}`;
}
// An offer with only points keeps the short form ("60,000 → 125,000 points"); one with free nights or
// other rewards on either side names each side in full.
function offerWords(offer) {
    const parts = [...(offerPoints(offer) !== null ? [`${points(offerPoints(offer))} points`] : []), ...offerExtras(offer)];
    return parts.length > 0 ? parts.join(" + ") : null;
}
function offerText(segments, { before, after }) {
    const offerIn = (v) => (segments.length === 1 ? field(v, "public") : v);
    const fallback = segments.length === 1 ? "Offers changed" : "Welcome offer changed";
    const [was, now] = [offerIn(before), offerIn(after)];
    if (offerExtras(was).length > 0 || offerExtras(now).length > 0) {
        return arrow("Welcome offer", offerWords(was), offerWords(now), (text) => text) ?? fallback;
    }
    const gone = now ? "no points" : "none recorded";
    return arrow("Welcome offer", offerPoints(was), offerPoints(now), points, " points", gone) ?? fallback;
}
function feeText(segments, { before, after }) {
    const pick = (v) => numberOrNull(segments.length === 1 ? field(v, "amount") : v);
    return arrow("Annual fee", pick(before), pick(after), money);
}
function earnText(change, category, segments, { before, after }) {
    const label = `Earn on ${words(category)}`;
    const rate = (v) => numberOrNull(segments.length === 2 ? field(v, "points") : v);
    if (change.op === "remove" && segments.length === 2)
        return `${label} removed`;
    if (change.op === "add" && segments.length === 2)
        return rate(after) === null ? null : `${label}: ${rate(after)}x added`;
    const [from, to] = [rate(before), rate(after)];
    return from === null || to === null || from === to ? `${label} changed` : `${label}: ${from}x → ${to}x`;
}
function fxText({ before, after }) {
    return arrow("Foreign transaction fee", numberOrNull(before), numberOrNull(after), (bps) => `${bps / 100}%`);
}
function textArrow(label, { before, after }, read, show) {
    const [from, to] = [read(before), read(after)];
    return typeof from === "string" && typeof to === "string" && from !== to ? `${label}: ${show(from)} → ${show(to)}` : null;
}
export function specificChangeText(change) {
    const segments = parsePointer(change.path);
    const values = { before: "from" in change ? change.from : null, after: "to" in change ? change.to : null };
    const [top, second] = segments;
    if (top === "offers" && (segments.length === 1 || (second === "public" && segments.length === 2)))
        return offerText(segments, values);
    if (top === "annual_fee" && (segments.length === 1 || (second === "amount" && segments.length === 2)))
        return feeText(segments, values);
    if (top === "earn" && second !== undefined && segments.length <= 3 && (segments.length === 2 || segments[2] === "points"))
        return earnText(change, second, segments, values);
    if (top === "fx_fee_bps" && segments.length === 1)
        return fxText(values);
    if (top === "status" && segments.length === 1)
        return textArrow("Status", values, (v) => v, words);
    if (top === "name" && (segments.length === 1 || (second === "en" && segments.length === 2)))
        return textArrow("Name", values, (v) => (segments.length === 1 ? field(v, "en") : v), (s) => s);
    return null;
}
export function changeText(change) {
    return specificChangeText(change) ?? `${fieldName(change.path)} changed`;
}
