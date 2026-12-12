import { stateOf, type Dataset, type Entity } from "../../../src/state.js";
import { toWindow } from "../../../src/dates.js";
import { asOf, type Timeline } from "../../../src/replay.js";
import { canBook } from "../../../src/routes.js";
import { entityBasics, entityOf, named, type EntityBasics, type Named, type RelatedEvents } from "./entity.js";
import { withArticle } from "./summary.js";
import { date, dateWindow, listText, plural } from "../lib/format.js";
import { entityPath } from "./paths.js";
import { sharedGate, transferEventText, transferLines, type TransferLine } from "./transfers.js";

export type { Named } from "./entity.js";
export type { TransferLine } from "./transfers.js";

export type ProgramType = "bank" | "airline" | "hotel" | "retail";
export type Pricing = "chart" | "dynamic" | "unknown";

export type Window = { start: string; end: string };

export type Leaving = Named & { ends: Window | null };

export interface Bookable {
  alliance: Named | null;
  allianceAirlines: Leaving[];
  partners: (Named & { note: string | null; ends: Window | null })[] | null;
  excluded: Named[];
}

export interface ProgramView {
  id: string;
  slug: string;
  name: string;
  type: ProgramType;
  pooling: string | null;
  operator: Named | null;
  alliance: Leaving | null;
  earnedBy: Named[];
  earnedByClosed: Named[];
  transfersOut: TransferLine[];
  transfersIn: TransferLine[];
  announced: TransferLine[];
  ended: TransferLine[];
  bookable: Bookable | null;
  chart: { id: string; path: string; pricing: Pricing; dynamicCarriers: Named[] } | null;
  summary: string;
  basics: EntityBasics;
}

type Partners = Record<string, { note: string | null }> | null;
type ProgramState = {
  type: ProgramType;
  operator: string;
  pooling: string | null;
  bookable: "none" | { default: "alliance" | "none"; include: Partners; exclude: Partners };
};

export const carrierId = (slug: string) => `global/carriers/${slug}`;
export const slugOf = (id: string) => id.slice(id.lastIndexOf("/") + 1);
export const byName = (a: { id: string; name: string }, b: { id: string; name: string }) => a.name.localeCompare(b.name, "en-US") || a.id.localeCompare(b.id);

export function statesOf(dataset: Dataset, kind: string, today: string): [string, Record<string, any>][] {
  return [...dataset.entities.values()]
    .filter((e) => e.kind === kind)
    .map((e) => [e.id, stateOf(e, { asOf: today }) as Record<string, any> | null] as const)
    .filter((pair): pair is [string, Record<string, any>] => pair[1] !== null);
}

type State = Record<string, any>;

export function upcomingWindows(entity: Entity, today: string): Window[] {
  return (entity.json as Timeline).events.map((e) => toWindow(e.effective)).filter((w) => w.start > today).sort((a, b) => (a.end < b.end ? -1 : 1));
}

export function endsWhen(entity: Entity, today: string, gone: (after: State) => boolean): Window | null {
  const timeline = entity.json as Timeline;
  return upcomingWindows(entity, today).find((w) => {
    const after = asOf(timeline, w.end, "new", { pending: "apply" }).state;
    return after !== null && gone(after);
  }) ?? null;
}

export function memberEnds(entity: Entity, slug: string, today: string): Window | null {
  return endsWhen(entity, today, (after) => !Object.hasOwn(after.members ?? {}, slug));
}

export function allianceIds(dataset: Dataset): string[] {
  return [...dataset.entities.values()].filter((e) => e.kind === "alliance").map((e) => e.id);
}

export const byEnd = (a: Window, b: Window) => (a.end < b.end ? -1 : a.end > b.end ? 1 : 0);

function partnerListed(dataset: Dataset, programId: string, carrierId: string, at: string): boolean | null {
  const state = stateOf(entityOf(dataset, programId, carrierId), { asOf: at }) as ProgramState | null;
  if (!state || state.bookable === "none") return false;
  return state.bookable.include === null ? null : Object.hasOwn(state.bookable.include, slugOf(carrierId));
}

export function bookableUntil(dataset: Dataset, programId: string, carrierId: string, today: string): Window | null {
  const entities = [programId, ...allianceIds(dataset)].map((id) => entityOf(dataset, id, carrierId));
  const windows = entities.flatMap((e) => upcomingWindows(e, today)).sort(byEnd);
  const viaPartnerList = partnerListed(dataset, programId, carrierId, today) === true;
  const becomesUnknown = (at: string) => viaPartnerList && partnerListed(dataset, programId, carrierId, at) === null;
  return windows.find((w) => !canBook(dataset, programId, carrierId, { asOf: w.end }) && !becomesUnknown(w.end)) ?? null;
}

export function allianceOf(dataset: Dataset, operator: string, today: string): Leaving | null {
  const found = statesOf(dataset, "alliance", today)
    .filter(([, state]) => Object.hasOwn(state.members ?? {}, slugOf(operator)))
    .map(([id]) => ({ ...named(dataset, id, today), ends: memberEnds(entityOf(dataset, id, id), slugOf(operator), today) }))
    .sort(byName);
  return found[0] ?? null;
}

function bookableOf(dataset: Dataset, id: string, state: ProgramState, alliance: Leaving | null, today: string): Bookable | null {
  if (state.type !== "airline" || state.bookable === "none") return null;
  const { include, exclude } = state.bookable;
  const listed = new Set([state.operator, ...Object.keys(include ?? {}).map(carrierId)]);
  const allianceAirlines = statesOf(dataset, "carrier", today)
    .map(([carrier]) => carrier)
    .filter((carrier) => !listed.has(carrier) && canBook(dataset, id, carrier, { asOf: today }))
    .map((carrier) => ({ ...named(dataset, carrier, today), ends: bookableUntil(dataset, id, carrier, today) }))
    .sort(byName);
  return {
    alliance: state.bookable.default === "alliance" && alliance ? { id: alliance.id, name: alliance.name, path: alliance.path } : null,
    allianceAirlines,
    partners: include === null ? null : Object.entries(include).map(([slug, { note }]) => ({ ...named(dataset, carrierId(slug), today), note, ends: bookableUntil(dataset, id, carrierId(slug), today) })).sort(byName),
    excluded: Object.keys(exclude ?? {}).map((slug) => named(dataset, carrierId(slug), today)).sort(byName),
  };
}

export function outsidePartners(bookable: Bookable): { label: string; missing: "not recorded" | "none recorded" | null } {
  const label = bookable.alliance ? `Partners outside ${bookable.alliance.name}` : "Partner airlines";
  if (bookable.partners === null) return { label, missing: "not recorded" };
  return { label, missing: bookable.partners.length === 0 ? "none recorded" : null };
}

function chartOf(dataset: Dataset, id: string, type: ProgramType, today: string): ProgramView["chart"] {
  const kind = type === "hotel" ? "hotel-chart" : type === "airline" ? "award-chart" : null;
  if (!kind) return null;
  const found = statesOf(dataset, kind, today).find(([, state]) => state.program === id);
  if (!found) return null;
  const [chartId, state] = found;
  const dynamicCarriers = ((state.dynamic_carriers ?? []) as string[]).map((carrier) => named(dataset, carrier, today)).sort(byName);
  return { id: chartId, path: entityPath(chartId), pricing: state.pricing as Pricing, dynamicCarriers };
}

const CLOSED_TO_NEW = new Set(["closed-to-new", "product-change-only"]);

function cardsEarning(dataset: Dataset, id: string, today: string, open: (status: string) => boolean): Named[] {
  return statesOf(dataset, "card", today)
    .filter(([, state]) => state.program === id && open(state.status))
    .map(([card]) => named(dataset, card, today))
    .sort(byName);
}

export const TYPE_ORDER: ProgramType[] = ["bank", "airline", "hotel", "retail"];

export function programsText(dataset: Dataset, ends: Named[], today: string): string {
  const counts = new Map<string, number>();
  for (const end of ends) {
    const type = (stateOf(entityOf(dataset, end.id, end.id), { asOf: today }) as ProgramState | null)?.type ?? "retail";
    counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  const parts = TYPE_ORDER.filter((t) => counts.has(t)).map((t) => plural(counts.get(t) ?? 0, `${t} program`));
  return listText(parts);
}

const possessive = (name: string) => (name.endsWith("s") ? `${name}'` : `${name}'s`);

const CHART_SENTENCES: Record<Pricing | "none", string> = {
  chart: "Its awards are priced by a published chart.",
  dynamic: "It prices awards dynamically, with no published chart.",
  unknown: "How it prices awards isn't recorded.",
  none: "We haven't recorded an award chart for it.",
};

type Draft = Omit<ProgramView, "summary" | "basics">;

function gateClause(lines: TransferLine[]): string {
  const shared = sharedGate(lines);
  if (shared) return `, only from ${shared.length} of the cards we track`;
  return lines.some((l) => l.requiresAnyCard) ? ", some only from certain cards" : "";
}

function earnedClause(open: number, closed: number): string {
  if (open === 0 && closed === 0) return "; no card we track earns it";
  if (closed === 0) return `, earned by ${plural(open, "card")} open to new applicants`;
  if (open === 0) return `, earned by ${plural(closed, "card")} closed to new applicants`;
  return `, earned by ${plural(open, "card")} open to new applicants and ${closed} closed to them`;
}

export function windowText(w: Window): string {
  return w.start === w.end ? date(w.end) : `${dateWindow(w.start, w.end)} (date uncertain)`;
}

function identity(v: Draft): string {
  if (v.type === "bank") return `${v.name} is a bank points program${earnedClause(v.earnedBy.length, v.earnedByClosed.length)}.`;
  if (v.operator) {
    const until = v.alliance?.ends ? ` until ${windowText(v.alliance.ends)}` : "";
    return `${v.name} is ${possessive(v.operator.name)} program${v.alliance ? ` in ${v.alliance.name}${until}` : ""}.`;
  }
  return `${v.name} is ${withArticle(`${v.type} program`)}.`;
}

function transfersSentence(dataset: Dataset, v: Draft, today: string): string {
  const out = programsText(dataset, v.transfersOut.map((t) => t.to), today);
  const into = programsText(dataset, v.transfersIn.map((t) => t.from), today);
  if (into) return `Points transfer in from ${into}${out ? `, and out to ${out}` : ""}.`;
  if (out) return `Its points transfer to ${out}${gateClause(v.transfersOut)}.`;
  return v.type === "bank" ? "We haven't recorded any transfer partners for it." : "We haven't recorded any program that transfers to it.";
}

function chartSentence(chart: ProgramView["chart"]): string {
  const dynamic = chart?.pricing === "chart" ? chart.dynamicCarriers : [];
  if (dynamic.length === 0) return CHART_SENTENCES[chart?.pricing ?? "none"];
  return `Its awards are priced by a published chart, except on ${listText(dynamic.map((c) => c.name))}, which ${dynamic.length === 1 ? "is" : "are"} priced dynamically.`;
}

function summarize(dataset: Dataset, v: Draft, today: string): string {
  const chart = v.type === "airline" || v.type === "hotel" ? chartSentence(v.chart) : null;
  return [identity(v), transfersSentence(dataset, v, today), chart].filter(Boolean).join(" ");
}

function transfersTouching(dataset: Dataset, id: string): Set<string> {
  const touching = [...dataset.entities.values()].filter((e) => {
    if (e.kind !== "transfer") return false;
    const state = stateOf(e) as { from: string; to: string } | null;
    return state?.from === id || state?.to === id;
  });
  return new Set(touching.map((e) => e.id));
}

export function programRelated(dataset: Dataset, id: string, today: string): RelatedEvents {
  return { ids: transfersTouching(dataset, id), text: (event) => transferEventText(dataset, event, id, today) };
}

export function programBasics(dataset: Dataset, id: string, today: string): EntityBasics | null {
  return entityBasics(dataset, id, today, { related: programRelated(dataset, id, today) });
}

export function programView(dataset: Dataset, id: string, today: string): ProgramView | null {
  const entity = entityOf(dataset, id, id);
  if (entity.kind !== "program") throw new Error(`"${id}" is a ${entity.kind}, not a program`);
  const state = stateOf(entity, { asOf: today }) as ProgramState | null;
  const basics = programBasics(dataset, id, today);
  if (!state || !basics) return null;

  const lines = transferLines(dataset, today);
  const operator = state.type === "airline" ? named(dataset, state.operator, today) : null;
  const alliance = operator ? allianceOf(dataset, operator.id, today) : null;
  const touches = (t: TransferLine) => t.from.id === id || t.to.id === id;
  const draft: Draft = {
    id,
    slug: slugOf(id),
    name: basics.name,
    type: state.type,
    pooling: state.pooling,
    operator,
    alliance,
    earnedBy: cardsEarning(dataset, id, today, (status) => status === "active"),
    earnedByClosed: cardsEarning(dataset, id, today, (status) => CLOSED_TO_NEW.has(status)),
    transfersOut: lines.filter((t) => t.status === "active" && t.from.id === id).sort((a, b) => byName(a.to, b.to)),
    transfersIn: lines.filter((t) => t.status === "active" && t.to.id === id).sort((a, b) => byName(a.from, b.from)),
    announced: lines.filter((t) => t.status === "announced" && touches(t)),
    ended: lines.filter((t) => t.status === "ended" && touches(t)),
    bookable: bookableOf(dataset, id, state, alliance, today),
    chart: chartOf(dataset, id, state.type, today),
  };
  return { ...draft, summary: summarize(dataset, draft, today), basics };
}

export const PROGRAM_GROUPS: { type: ProgramType; label: string }[] = [
  { type: "bank", label: "Bank programs" },
  { type: "airline", label: "Airline programs" },
  { type: "hotel", label: "Hotel programs" },
  { type: "retail", label: "Other programs" },
];

export function programsIndex(dataset: Dataset, today: string): { type: ProgramType; label: string; programs: ProgramView[] }[] {
  const views = [...dataset.entities.values()]
    .filter((e) => e.kind === "program")
    .map((e) => programView(dataset, e.id, today))
    .filter((v): v is ProgramView => v !== null)
    .sort(byName);
  return PROGRAM_GROUPS.map((g) => ({ ...g, programs: views.filter((v) => v.type === g.type) })).filter((g) => g.programs.length > 0);
}
