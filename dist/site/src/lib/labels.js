import { date, daysUntil, inDays, plural, points, pointsShort } from "./format.js";
const FRESH_DAYS = 14;
export const VARIES = "(varies by applicant)";
const NETWORKS = {
    visa: "Visa",
    mastercard: "Mastercard",
    amex: "American Express",
    discover: "Discover",
    jcb: "JCB",
    diners: "Diners Club",
};
const STATUSES = {
    active: null,
    "closed-to-new": "Closed to new applicants",
    "product-change-only": "Product change only",
    discontinued: "Discontinued",
};
const CHANNELS = {
    any: "Anywhere",
    direct: "Booked direct",
    portal: "Issuer's travel portal",
};
const SOURCE_KINDS = {
    "official-page": "Official page",
    terms: "Terms",
    "cfpb-agreement": "CFPB card agreement",
    "press-release": "Press release",
    "program-announcement": "Program announcement",
    blog: "Blog",
    forum: "Forum",
};
const EVENT_KINDS = {
    offer: "Offer",
    fee: "Fee",
    earn: "Earn",
    partner: "Partner",
    chart: "Chart",
    other: "Terms",
};
const FILTERS = {
    offers: "Offers",
    fees: "Fees",
    earn: "Earn",
    partners: "Partners & charts",
    other: "Other",
};
export function eventKindText(kind) {
    return EVENT_KINDS[kind];
}
export function filterText(key) {
    return FILTERS[key];
}
export function whenText(item) {
    return item.exact ? `on ${date(item.end)}` : `between ${date(item.start)} and ${date(item.end)}`;
}
export function networkName(network) {
    if (network === null)
        return "Not recorded";
    return NETWORKS[network] ?? network;
}
export function onlyCardsLead() {
    return "Of the cards we track, only ";
}
export function cardRuleUnrecorded() {
    return "Which cards can transfer: not recorded";
}
export function statusText(status) {
    return STATUSES[status];
}
export function fxText(bps) {
    if (bps === null)
        return "Not recorded";
    if (bps === 0)
        return "None";
    return `${bps / 100}%`;
}
export function channelText(channel) {
    return CHANNELS[channel] ?? channel;
}
export function sourceKindText(kind) {
    return SOURCE_KINDS[kind] ?? kind;
}
export function standingBadge(standing) {
    if (!standing)
        return null;
    if (standing.kind === "highest")
        return { tone: "signal", text: `Highest of ${standing.count} offers since ${standing.since.slice(0, 4)}` };
    if (standing.kind === "above-usual")
        return { tone: "signal", text: `Above the usual ${pointsShort(standing.usual)}` };
    if (standing.kind === "below-usual")
        return { tone: "neutral", text: `Below the usual ${pointsShort(standing.usual)}` };
    return null;
}
export function offerAmount(offer) {
    if (offer.points === null)
        return offer.extras.join(" + ") || "Not recorded";
    return `${offer.upTo ? "Up to " : ""}${points(offer.points)}`;
}
export function offerUnit(offer) {
    const unit = ["points", ...offer.extras].join(" + ");
    return offer.upTo ? `${unit} ${VARIES}` : unit;
}
export function offerReading(v) {
    const { offer } = v;
    if (statusText(v.status))
        return { value: "None", sub: "Not open to new applicants", current: false };
    if (v.offerEnded)
        return { value: `Ended ${date(v.offerEnded)}`, sub: "Not rechecked since", current: false };
    if (!offer)
        return { value: "None recorded", sub: "No public offer recorded", current: false };
    const value = offerAmount({ points: offer.points, upTo: offer.upTo || offer.tiers.length > 1, extras: offer.extras });
    return { value, sub: offer.points === null ? undefined : offerUnit(offer), current: true };
}
const upToPrefix = (p) => (p.upTo ? "up to " : "");
export function seriesPoints(p) {
    if (p.unknown)
        return "Not known";
    const parts = [...(p.points !== null ? [`${points(p.points)} points`] : []), ...(p.extras ?? [])];
    return `${upToPrefix(p)}${parts.join(" + ")}`;
}
export function seriesShort(p) {
    return `${upToPrefix(p)}${pointsShort(p.points)}`;
}
export function freshTone(verified, today) {
    return daysUntil(verified, today) <= FRESH_DAYS ? "good" : "warn";
}
export function countdownText(i) {
    if (i.exact)
        return inDays(i.days);
    return `${inDays(i.days)} ${i.by ? "at the latest" : "at the earliest"}`;
}
export function monthAnswer(m, name, current) {
    const when = current ? `So far in ${name}` : `In ${name}`;
    if (m.counts.total > 0) {
        const another = m.existing === 1
            ? " One more change, only for existing cardholders, took effect too."
            : m.existing > 1 ? ` Another ${m.existing} changes only for existing cardholders took effect too.` : "";
        return `${when}, ${plural(m.counts.total, "change")} took effect (${changesSplit(m.counts)}).${another}`;
    }
    if (m.existing > 0)
        return `${when}, ${plural(m.existing, "change")} only for existing cardholders took effect, and no other change is recorded.`;
    return `No change is recorded as taking effect in ${name}${current ? " so far" : ""}.`;
}
export function changesSplit(c) {
    const parts = [
        [c.offers, c.offers === 1 ? "offer" : "offers"],
        [c.fees, c.fees === 1 ? "fee" : "fees"],
        [c.earn, "earn"],
        [c.partnersAndCharts, c.partnersAndCharts === 1 ? "partner or chart" : "partners & charts"],
        [c.other, "other"],
    ];
    const named = parts.filter(([n]) => n > 0).map(([n, word]) => `${n} ${word}`);
    return named.length > 0 ? named.join(" · ") : null;
}
export function atHighBadge(o) {
    const amount = `${o.upTo ? "up to " : ""}${pointsShort(o.points)}`;
    if (o.standing?.kind === "below-usual")
        return { tone: "neutral", arrow: "▼", text: `${amount} below usual` };
    if (o.standing?.kind === "above-usual")
        return { tone: "signal", arrow: "▲", text: `${amount} above usual` };
    return { tone: "signal", arrow: "▲", text: `${amount} high` };
}
export function seriesWhen(p, current) {
    if (p.exact)
        return { text: `${current ? "Since" : "From"} ${date(p.start)}`, window: null };
    return { text: `In effect by ${date(p.end)}`, window: `started between ${date(p.start)} and ${date(p.end)}` };
}
const POOLING = {
    "own-cards": "Between your own cards",
    household: "Within a household",
    anyone: "With anyone",
    none: "Not allowed",
};
export function poolingText(pooling) {
    return pooling === null ? "Not recorded" : (POOLING[pooling] ?? pooling);
}
const PRICING = { chart: "Published chart", dynamic: "Dynamic", unknown: "Not recorded", "no-own-table": "No table for its own flights recorded" };
export function pricingText(chart) {
    return chart === null ? "No chart recorded" : (PRICING[chart.pricing] ?? chart.pricing);
}
export function minimumText(minimum) {
    if (minimum === null)
        return "Not recorded";
    return minimum === "none" ? "None" : points(minimum);
}
export function memberTotal(count, complete) {
    return complete ? String(count) : `At least ${count}`;
}
export function memberCount(count, complete, word) {
    return complete ? plural(count, word) : `at least ${plural(count, word)}`;
}
export function noneOrUnrecorded(value) {
    return value === "none" ? "None" : value === null ? "Not recorded" : value;
}
export function cardCount(open, closed) {
    if (closed === 0)
        return String(open);
    return open === 0 ? `${closed} closed` : `${open} + ${closed} closed`;
}
