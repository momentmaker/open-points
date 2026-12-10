import { stateOf, type Dataset } from "../../../src/dataset.js";
import { canBook } from "../../../src/routes.js";
import { plural } from "../lib/format.js";
import { carrierProgram, isMember, joinsWhen, lastMove, memberChanges, membershipMoves, type CarrierProgram } from "./alliance.js";
import { entityBasics, entityOf, named, type EntityBasics, type Named, type RelatedEvents } from "./entity.js";
import { firstRecording } from "./events.js";
import { allianceOf, byName, slugOf, statesOf, upcomingWindows, windowText, type Pricing, type Window } from "./program.js";

export interface ChartPricing {
  chart: Named;
  pricing: Pricing | "no-own-table";
  own: boolean;
  bookable: boolean;
}

export interface CarrierView {
  id: string;
  code: string;
  iata: string;
  name: string;
  alliance: (Named & { joined: Window | null; leaves: Window | null }) | null;
  joins: (Named & { joins: Window }) | null;
  left: (Named & { left: Window }) | null;
  program: CarrierProgram;
  bookableBy: (Named & { until: Window | null })[];
  charts: ChartPricing[];
  summary: string;
  basics: EntityBasics;
}

type CarrierState = { iata: string; program: string | null };
type CarrierSet = "own" | "partners" | "all" | { carriers: string[] };
type ChartState = { program: string; pricing: Pricing; dynamic_carriers: string[]; tables: { carriers: CarrierSet }[] | null };

const byEnd = (a: Window, b: Window) => (a.end < b.end ? -1 : a.end > b.end ? 1 : 0);

function allianceIds(dataset: Dataset): string[] {
  return [...dataset.entities.values()].filter((e) => e.kind === "alliance").map((e) => e.id);
}

export function carrierRelated(dataset: Dataset, id: string, today: string): RelatedEvents {
  const slug = slugOf(id);
  const allianceName = (allianceId: string) => named(dataset, allianceId, today).name;
  return {
    ids: new Set(allianceIds(dataset)),
    text: (event) => {
      if (firstRecording(event)) return null;
      const { joined, left } = memberChanges(event);
      if (joined.includes(slug)) return `Joined ${allianceName(event.entityId)}`;
      if (left.includes(slug)) return `Left ${allianceName(event.entityId)}`;
      return null;
    },
  };
}

export function carrierBasics(dataset: Dataset, id: string, today: string): EntityBasics | null {
  return entityBasics(dataset, id, today, { related: carrierRelated(dataset, id, today) });
}

function bookableUntil(dataset: Dataset, programId: string, carrierId: string, today: string): Window | null {
  const entities = [programId, ...allianceIds(dataset)].map((id) => entityOf(dataset, id, carrierId));
  const windows = entities.flatMap((e) => upcomingWindows(e, today)).sort(byEnd);
  return windows.find((w) => !canBook(dataset, programId, carrierId, { asOf: w.end })) ?? null;
}

function bookableBy(dataset: Dataset, carrierId: string, today: string): CarrierView["bookableBy"] {
  return statesOf(dataset, "program", today)
    .map(([program]) => program)
    .filter((program) => canBook(dataset, program, carrierId, { asOf: today }))
    .map((program) => ({ ...named(dataset, program, today), until: bookableUntil(dataset, program, carrierId, today) }))
    .sort(byName);
}

function covers(carriers: CarrierSet, carrierId: string, operator: string | null): boolean {
  if (typeof carriers === "object") return carriers.carriers.includes(carrierId);
  if (carriers === "all") return true;
  return carriers === "own" ? carrierId === operator : carrierId !== operator;
}

function ownPricing(dataset: Dataset, chart: ChartState, carrierId: string, today: string): ChartPricing["pricing"] {
  if (chart.pricing !== "chart") return chart.pricing;
  const operator = (stateOf(entityOf(dataset, chart.program, carrierId), { asOf: today }) as { operator?: string } | null)?.operator ?? null;
  return (chart.tables ?? []).some((t) => covers(t.carriers, carrierId, operator)) ? "chart" : "no-own-table";
}

function chartsPricing(dataset: Dataset, carrierId: string, programId: string | null, today: string): ChartPricing[] {
  const found: ChartPricing[] = [];
  for (const [chartId, state] of statesOf(dataset, "award-chart", today) as [string, ChartState][]) {
    const own = programId !== null && state.program === programId;
    const dynamic = state.dynamic_carriers.includes(carrierId);
    const listed = (state.tables ?? []).some((t) => typeof t.carriers === "object" && t.carriers.carriers.includes(carrierId));
    if (!own && !dynamic && !listed) continue;
    const pricing = dynamic ? "dynamic" : listed ? "chart" : ownPricing(dataset, state, carrierId, today);
    found.push({ chart: named(dataset, chartId, today), pricing, own, bookable: canBook(dataset, state.program, carrierId, { asOf: today }) });
  }
  return found.sort((a, b) => Number(b.own) - Number(a.own) || byName(a.chart, b.chart));
}

function membership(dataset: Dataset, carrierId: string, today: string): Pick<CarrierView, "alliance" | "joins" | "left"> {
  const slug = slugOf(carrierId);
  const current = allianceOf(dataset, carrierId, today);
  const alliance = current
    ? { id: current.id, name: current.name, path: current.path, joined: lastMove(membershipMoves(dataset, current.id, today), slug, "joined"), leaves: current.ends }
    : null;
  const others = allianceIds(dataset).filter((id) => {
    const state = stateOf(entityOf(dataset, id, carrierId), { asOf: today }) as { members: Record<string, true> } | null;
    return state !== null && !isMember(state, slug);
  });
  const joins = others
    .map((id) => ({ ...named(dataset, id, today), joins: joinsWhen(entityOf(dataset, id, carrierId), slug, today) }))
    .filter((a): a is Named & { joins: Window } => a.joins !== null)
    .sort((a, b) => byEnd(a.joins, b.joins))[0] ?? null;
  const left = current
    ? null
    : (others
        .map((id) => ({ ...named(dataset, id, today), left: lastMove(membershipMoves(dataset, id, today), slug, "left") }))
        .filter((a): a is Named & { left: Window } => a.left !== null)
        .sort((a, b) => byEnd(b.left, a.left))[0] ?? null);
  return { alliance, joins, left };
}

type Draft = Omit<CarrierView, "summary" | "basics">;

function allianceSentence(v: Draft): string {
  const who = `${v.name} (${v.iata})`;
  const joins = v.joins ? `joins ${v.joins.name} on ${windowText(v.joins.joins)}` : null;
  if (v.alliance) {
    const until = v.alliance.leaves ? ` until ${windowText(v.alliance.leaves)}` : "";
    return `${who} is in ${v.alliance.name}${until}${joins ? `, and ${joins}` : ""}.`;
  }
  const before = v.left ? `${who} left ${v.left.name} on ${windowText(v.left.left)}` : `${who} isn't recorded as a member of any alliance`;
  return `${before}${joins ? `; it ${joins}` : ""}.`;
}

function programSentence(program: CarrierProgram): string {
  if (program === "none") return "It has no frequent flyer program.";
  if (program === null) return "Its frequent flyer program isn't recorded.";
  return `Its own program is ${program.name}.`;
}

function bookableSentence(n: number): string {
  if (n === 0) return "We haven't recorded any program that can book its flights.";
  return `${plural(n, "program")} can book its flights, by their partner rules as recorded.`;
}

function summarize(v: Draft): string {
  return [allianceSentence(v), programSentence(v.program), bookableSentence(v.bookableBy.length)].join(" ");
}

export function carrierView(dataset: Dataset, id: string, today: string): CarrierView | null {
  const entity = entityOf(dataset, id, id);
  if (entity.kind !== "carrier") throw new Error(`"${id}" is a ${entity.kind}, not a carrier`);
  const state = stateOf(entity, { asOf: today }) as CarrierState | null;
  const basics = carrierBasics(dataset, id, today);
  if (!state || !basics) return null;

  const program = carrierProgram(dataset, state, today);
  const draft: Draft = {
    id,
    code: slugOf(id),
    iata: state.iata,
    name: basics.name,
    ...membership(dataset, id, today),
    program,
    bookableBy: bookableBy(dataset, id, today),
    charts: chartsPricing(dataset, id, typeof program === "object" && program !== null ? program.id : null, today),
  };
  return { ...draft, summary: summarize(draft), basics };
}

export function carriersIndex(dataset: Dataset, today: string): CarrierView[] {
  return [...dataset.entities.values()]
    .filter((e) => e.kind === "carrier")
    .map((e) => carrierView(dataset, e.id, today))
    .filter((v): v is CarrierView => v !== null)
    .sort(byName);
}
