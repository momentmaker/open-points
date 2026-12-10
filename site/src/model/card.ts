import { stateOf, type Dataset, type Entity } from "../../../src/dataset.js";
import { toWindow } from "../../../src/dates.js";
import { asOf, type Source, type Timeline } from "../../../src/replay.js";
import { rulesGoverning } from "../../../src/rules.js";
import { money } from "../lib/format.js";
import { datedEvents, happened, type DatedEvent, type EventKind } from "./events.js";
import { offerHistory, offerPoints, publicOffer, standing, valueHistory, type Standing } from "./standing.js";
import { summarize } from "./summary.js";

export type CardStatus = "active" | "closed-to-new" | "product-change-only" | "discontinued";

export interface CardOffer {
  points: number | null;
  extras: string[];
  spendCents: number | null;
  months: number | null;
  upTo: boolean;
  ends: string | null;
}

export interface CardView {
  id: string;
  issuer: string;
  slug: string;
  name: string;
  issuerName: string;
  network: string | null;
  programId: string;
  programName: string;
  status: CardStatus;
  fee: { cents: number | null; firstYearWaived: boolean };
  fxBps: number | null;
  offer: CardOffer | null;
  standing: Standing;
  offerSeries: { date: string; points: number }[];
  feeSeries: { date: string; cents: number }[];
  earn: { category: string; label: string; points: number; channel: string }[];
  transfers: { programId: string; programName: string; ratio: string | null }[];
  rules: { id: string; summary: string }[];
  timeline: { start: string; end: string; exact: boolean; audience: string; kind: EventKind; text: string; sources: Source[] }[];
  verified: string | null;
  summary: string;
  lastChanged: string;
}

type State = Record<string, any>;
type Reward = { type: string; label?: string; amount?: { amount: number } };
type Tier = { spend?: { amount: number }; months?: number; up_to?: boolean; rewards?: Reward[] };

export function displayName(issuerName: string, name: string): string {
  return name === issuerName || name.startsWith(`${issuerName} `) ? name : `${issuerName} ${name}`;
}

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
  return {
    points: offerPoints(offer),
    extras,
    spendCents: tiers[0]?.spend?.amount ?? null,
    months: tiers[0]?.months ?? null,
    upTo: tiers.some((t) => t.up_to === true),
    ends: offer.ends ?? null,
  };
}

function earnOf(state: State): CardView["earn"] {
  return Object.entries((state.earn ?? {}) as Record<string, State>)
    .map(([category, rate]) => ({ category, label: rate.label as string, points: rate.points as number, channel: rate.channel as string }))
    .sort((a, b) => b.points - a.points || (a.category < b.category ? -1 : 1));
}

function transfersOf(dataset: Dataset, programId: string, today: string, from: string): CardView["transfers"] {
  const out: CardView["transfers"] = [];
  for (const entity of dataset.entities.values()) {
    if (entity.kind !== "transfer") continue;
    const state = stateOf(entity, { asOf: today }) as State | null;
    if (state?.from !== programId || state.status !== "active") continue;
    const ratio = state.ratio as { from: number; to: number } | null;
    out.push({ programId: state.to, programName: nameOf(dataset, state.to, today, from), ratio: ratio ? `${ratio.from}:${ratio.to}` : null });
  }
  return out.sort((a, b) => (a.programName < b.programName ? -1 : a.programName > b.programName ? 1 : 0));
}

function rulesOf(dataset: Dataset, id: string, today: string): CardView["rules"] {
  return rulesGoverning(dataset, id, { asOf: today }).map((ruleId) => {
    const timeline = entityOf(dataset, ruleId, id).json as Timeline;
    const state = (asOf(timeline, today, "new").state ?? asOf(timeline, today, "new", { pending: "apply" }).state) as State | null;
    return { id: ruleId, summary: state?.summary?.en as string };
  });
}

function timelineOf(events: DatedEvent[]): CardView["timeline"] {
  return events.map(({ start, end, exact, audience, kind, text, sources }) => ({ start, end, exact, audience, kind, text, sources }));
}

export function cardView(dataset: Dataset, id: string, today: string, verified: Record<string, string> | null): CardView {
  const entity = entityOf(dataset, id, id);
  if (entity.kind !== "card") throw new Error(`"${id}" is a ${entity.kind}, not a card`);
  const timeline = entity.json as Timeline;
  const state = asOf(timeline, today, "new").state as State | null;
  if (!state) throw new Error(`${id} has no state as of ${today}`);

  const [, , issuer, slug] = id.split("/");
  const programId = state.program as string;
  const offer = offerOf(state);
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
    standing: offer?.points != null ? standing(offerSeries) : null,
    offerSeries,
    feeSeries: valueHistory(timeline, today, (s) => (s as State).annual_fee?.amount ?? null).map(({ date, value }) => ({ date, cents: value })),
    earn: earnOf(state),
    transfers: transfersOf(dataset, programId, today, id),
    rules: rulesOf(dataset, id, today),
    timeline: timelineOf(events),
    verified: verified?.[id] ?? null,
    lastChanged: lastHappened?.end ?? toWindow(timeline.initial.effective).end,
  };
  return { ...view, summary: summarize(view, today) };
}
