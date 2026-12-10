import { stateOf, type Dataset, type Entity } from "../../../src/dataset.js";
import { toWindow } from "../../../src/dates.js";
import { asOf, type Timeline } from "../../../src/replay.js";
import { rulesGoverning } from "../../../src/rules.js";
import { money } from "../lib/format.js";
import { datedEvents, happened, type DatedEvent } from "./events.js";
import { offerHistory, offerPoints, publicOffer, standing, valueHistory } from "./standing.js";
import { summarize } from "./summary.js";
import type { CardOffer, CardView } from "./view.js";

export type { CardOffer, CardStatus, CardView } from "./view.js";
export { displayName } from "./names.js";

type State = Record<string, any>;
type Reward = { type: string; label?: string; amount?: { amount: number } };
type Tier = { spend?: { amount: number }; months?: number; up_to?: boolean; rewards?: Reward[] };

function entityOf(dataset: Dataset, id: string, from: string): Entity {
  const entity = dataset.entities.get(id);
  if (!entity) throw new Error(`${from}: "${id}" is not in the dataset`);
  return entity;
}

function nameOf(dataset: Dataset, id: string, today: string, from: string): string {
  const entity = entityOf(dataset, id, from);
  const state = (stateOf(entity, { asOf: today }) ?? stateOf(entity)) as State | null;
  const name = state?.name?.en;
  if (typeof name !== "string") throw new Error(`${from}: "${id}" has no English name`);
  return name;
}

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
    upTo: tiers.some((t) => t.up_to === true),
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

type Ratio = { from: number; to: number };

function transfersOf(dataset: Dataset, cardId: string, programId: string, today: string): CardView["transfers"] {
  const out: CardView["transfers"] = [];
  for (const entity of dataset.entities.values()) {
    if (entity.kind !== "transfer") continue;
    const state = stateOf(entity, { asOf: today }) as State | null;
    if (state?.from !== programId || state.status !== "active") continue;
    const requires = state.requires_any_card as string[] | null;
    if (requires && !requires.includes(cardId)) continue;
    const ratio = ((state.ratio_by_card as Record<string, Ratio> | null)?.[cardId] ?? state.ratio) as Ratio | null;
    out.push({ programId: state.to, programName: nameOf(dataset, state.to, today, cardId), ratio: ratio ? `${ratio.from}:${ratio.to}` : null });
  }
  return out.sort((a, b) => (a.programName < b.programName ? -1 : a.programName > b.programName ? 1 : 0));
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

function timelineOf(events: DatedEvent[], today: string): CardView["timeline"] {
  return events.map((e) => ({ start: e.start, end: e.end, exact: e.exact, pending: !happened(e, today), audience: e.audience, kind: e.kind, text: e.text, sources: e.sources }));
}

export function cardView(dataset: Dataset, id: string, today: string, verified: Record<string, string> | null): CardView {
  const entity = entityOf(dataset, id, id);
  if (entity.kind !== "card") throw new Error(`"${id}" is a ${entity.kind}, not a card`);
  const timeline = entity.json as Timeline;
  const state = asOf(timeline, today, "new").state as State | null;
  if (!state) throw new Error(`${id} has no state as of ${today}`);

  const [, , issuer, slug] = id.split("/");
  const programId = state.program as string;
  const recorded = state.status === "active" ? offerOf(state) : null;
  const ended = recorded?.ends != null && recorded.ends < today;
  const offer = ended ? null : recorded;
  const offerSeries = offerHistory(timeline, today);
  const events = datedEvents(dataset).filter((e) => e.entityId === id && e.start <= today).reverse();
  const lastHappened = events.find((e) => happened(e, today));

  const view: Omit<CardView, "summary"> = {
    id,
    issuer,
    slug,
    name: state.name.en,
    issuerName: nameOf(dataset, state.issuer, today, id),
    network: state.network ?? null,
    programId,
    programName: nameOf(dataset, programId, today, id),
    status: state.status,
    fee: { cents: state.annual_fee?.amount ?? null, firstYearWaived: state.annual_fee?.first_year_waived ?? false },
    fxBps: state.fx_fee_bps ?? null,
    offer,
    offerEnded: ended ? (recorded?.ends ?? null) : null,
    standing: offer?.points != null ? standing(offerSeries) : null,
    offerSeries,
    feeSeries: valueHistory(timeline, today, (s) => (s as State).annual_fee?.amount ?? null).map(({ date, value }) => ({ date, cents: value })),
    earn: earnOf(state),
    transfers: transfersOf(dataset, id, programId, today),
    rules: rulesOf(dataset, id, today),
    timeline: timelineOf(events, today),
    verified: verified?.[id] ?? null,
    lastChanged: lastHappened?.end ?? toWindow(timeline.initial.effective).end,
  };
  return { ...view, summary: summarize(view, today) };
}
