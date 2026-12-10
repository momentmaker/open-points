import type { Dataset } from "../../../src/dataset.js";
import { asOf, type Timeline } from "../../../src/replay.js";
import { rulesGoverning } from "../../../src/rules.js";
import { money } from "../lib/format.js";
import { entityBasics, entityOf } from "./entity.js";
import { entityName } from "./names.js";
import { isUpTo, liveOffer, offerHistory, offerPoints, publicOffer, standing, valueHistory } from "./standing.js";
import { summarize } from "./summary.js";
import { cardRatio, opensTo, transferLines } from "./transfers.js";
import type { CardOffer, CardView } from "./view.js";

export type { CardOffer, CardStatus, CardView } from "./view.js";
export { displayName } from "./names.js";

type State = Record<string, any>;
type Reward = { type: string; label?: string; amount?: { amount: number } };
type Tier = { spend?: { amount: number }; months?: number; rewards?: Reward[] };

function offerOf(state: State): CardOffer | null {
  const offer = publicOffer(state) as { tiers?: Tier[]; ends?: string } | null;
  if (!offer) return null;
  const tiers = offer.tiers ?? [];
  const extras = tiers.flatMap((t) => t.rewards ?? []).flatMap((r) => {
    if (r.type === "certificate" && r.label) return [r.label];
    if (r.type === "statement-credit" && r.amount) return [`${money(r.amount.amount)} statement credit`];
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
    tiers: tiers.map((t) => ({ points: offerPoints({ tiers: [t] }), spendCents: t.spend?.amount as number, months: t.months as number })),
  };
}

function earnOf(state: State): CardView["earn"] {
  return Object.entries((state.earn ?? {}) as Record<string, State>)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([, rate]) => ({ category: rate.category as string, label: rate.label as string, points: rate.points as number, channel: rate.channel as string }))
    .sort((a, b) => b.points - a.points);
}

function transfersOf(dataset: Dataset, cardId: string, programId: string, today: string): CardView["transfers"] {
  return transferLines(dataset, today)
    .filter((line) => line.from.id === programId && line.status === "active" && opensTo(line, cardId))
    .map((line) => ({ programId: line.to.id, programName: line.to.name, ratio: cardRatio(line, cardId) }))
    .sort((a, b) => (a.programName < b.programName ? -1 : a.programName > b.programName ? 1 : 0));
}

function rulesOf(dataset: Dataset, id: string, today: string): CardView["rules"] {
  return rulesGoverning(dataset, id, { asOf: today }).map((ruleId) => {
    const timeline = entityOf(dataset, ruleId, id).json as Timeline;
    const state = (asOf(timeline, today, "new").state ?? asOf(timeline, today, "new", { pending: "apply" }).state) as State | null;
    const summary = state?.summary?.en;
    if (typeof summary !== "string") throw new Error(`${id}: rule "${ruleId}" has no English summary`);
    return { id: ruleId, summary };
  });
}

export function cardView(dataset: Dataset, id: string, today: string, verified: Record<string, string> | null): CardView | null {
  const entity = entityOf(dataset, id, id);
  if (entity.kind !== "card") throw new Error(`"${id}" is a ${entity.kind}, not a card`);
  const timeline = entity.json as Timeline;
  const state = asOf(timeline, today, "new").state as State | null;
  const basics = entityBasics(dataset, id, today);
  if (!state || !basics) return null;

  const [, , issuer, slug] = id.split("/");
  const programId = state.program as string;
  const recorded = state.status === "active" ? offerOf(state) : null;
  const offer = liveOffer(state, today) ? recorded : null;
  const offerSeries = offerHistory(timeline, today);

  const view: Omit<CardView, "summary"> = {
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
    feeSeries: valueHistory(timeline, today, (s) => (s as State).annual_fee?.amount ?? null).map(({ value, ...when }) => ({ ...when, cents: value })),
    earn: earnOf(state),
    transfers: transfersOf(dataset, id, programId, today),
    rules: rulesOf(dataset, id, today),
    timeline: basics.timeline,
    verified: verified?.[id] ?? null,
    lastChanged: basics.lastChanged,
  };
  return { ...view, summary: summarize(view, today) };
}
