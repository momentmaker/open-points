import { asOf } from "../../../src/replay.js";
import { rulesGoverning } from "../../../src/rules.js";
import { money } from "../lib/format.js";
import { entityBasics, entityOf } from "./entity.js";
import { entityName } from "./names.js";
import { isUpTo, liveOffer, offerHistory, offerPoints, publicOffer, standing, valueHistory } from "./standing.js";
import { summarize } from "./summary.js";
import { cardRatio, opensTo, transferLines } from "./transfers.js";
export { displayName } from "./names.js";
function offerOf(state) {
    const offer = publicOffer(state);
    if (!offer)
        return null;
    const tiers = offer.tiers ?? [];
    const extras = tiers.flatMap((t) => t.rewards ?? []).flatMap((r) => {
        if (r.type === "certificate" && r.label)
            return [r.label];
        if (r.type === "statement-credit" && r.amount)
            return [`${money(r.amount.amount)} statement credit`];
        return [];
    });
    const single = tiers.length === 1;
    return {
        points: offerPoints(offer),
        extras,
        spendCents: single ? (tiers[0].spend?.amount ?? null) : null,
        months: single ? (tiers[0].months ?? null) : null,
        upTo: isUpTo(offer),
        ends: offer.ends ?? null,
        tiers: tiers.map((t) => ({ points: offerPoints({ tiers: [t] }), spendCents: t.spend?.amount, months: t.months })),
    };
}
function earnOf(state) {
    return Object.entries((state.earn ?? {}))
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([, rate]) => ({ category: rate.category, label: rate.label, points: rate.points, channel: rate.channel }))
        .sort((a, b) => b.points - a.points);
}
function transfersOf(dataset, cardId, programId, today) {
    return transferLines(dataset, today)
        .filter((line) => line.from.id === programId && line.status === "active" && opensTo(line, cardId))
        .map((line) => ({ programId: line.to.id, programName: line.to.name, ratio: cardRatio(line, cardId) }))
        .sort((a, b) => (a.programName < b.programName ? -1 : a.programName > b.programName ? 1 : 0));
}
function rulesOf(dataset, id, today) {
    return rulesGoverning(dataset, id, { asOf: today }).map((ruleId) => {
        const timeline = entityOf(dataset, ruleId, id).json;
        const state = (asOf(timeline, today, "new").state ?? asOf(timeline, today, "new", { pending: "apply" }).state);
        const summary = state?.summary?.en;
        if (typeof summary !== "string")
            throw new Error(`${id}: rule "${ruleId}" has no English summary`);
        return { id: ruleId, summary };
    });
}
export function cardView(dataset, id, today, verified) {
    const entity = entityOf(dataset, id, id);
    if (entity.kind !== "card")
        throw new Error(`"${id}" is a ${entity.kind}, not a card`);
    const timeline = entity.json;
    const state = asOf(timeline, today, "new").state;
    const basics = entityBasics(dataset, id, today);
    if (!state || !basics)
        return null;
    const [, , issuer, slug] = id.split("/");
    const programId = state.program;
    const recorded = state.status === "active" ? offerOf(state) : null;
    const offer = liveOffer(state, today) ? recorded : null;
    const offerSeries = offerHistory(timeline, today);
    const view = {
        id,
        issuer,
        slug,
        name: state.name.en,
        issuerId: state.issuer,
        issuerName: entityName(dataset, state.issuer, today, id),
        network: state.network ?? null,
        programId,
        programName: entityName(dataset, programId, today, id),
        status: state.status,
        fee: { cents: state.annual_fee?.amount ?? null, firstYearWaived: state.annual_fee?.first_year_waived ?? false },
        fxBps: state.fx_fee_bps ?? null,
        offer,
        offerEnded: offer ? null : (recorded?.ends ?? null),
        standing: offer?.points != null ? standing(offerSeries) : null,
        offerSeries,
        feeSeries: valueHistory(timeline, today, (s) => s.annual_fee?.amount ?? null).map(({ value, ...when }) => ({ ...when, cents: value })),
        earn: earnOf(state),
        transfers: transfersOf(dataset, id, programId, today),
        rules: rulesOf(dataset, id, today),
        timeline: basics.timeline,
        verified: verified?.[id] ?? null,
        lastChanged: basics.lastChanged,
    };
    return { ...view, summary: summarize(view, today) };
}
