import { stateOf, type Dataset, type Entity } from "../../../src/dataset.js";
import type { Change } from "../../../src/pointer.js";
import { listText, plural } from "../lib/format.js";
import { entityBasics, entityOf, named, type EntityBasics, type Named } from "./entity.js";
import { datedEvents, firstRecording, happened, type DatedEvent } from "./events.js";
import { byName, carrierId, endsWhen, memberEnds, slugOf, statesOf, windowText, type Leaving, type Window } from "./program.js";

export type CarrierProgram = Named | "none" | null;

export interface Airline extends Named {
  iata: string;
  program: CarrierProgram;
}

export interface Member extends Airline {
  leaves: Window | null;
}

export interface AllianceView {
  id: string;
  slug: string;
  name: string;
  complete: boolean;
  members: Member[];
  joining: (Airline & { joins: Window })[];
  former: (Airline & { left: Window })[];
  programs: Leaving[];
  summary: string;
  basics: EntityBasics;
}

type AllianceState = { members: Record<string, true>; members_complete: boolean };

const memberSlugs = (value: unknown): string[] => (value && typeof value === "object" ? Object.keys(value).filter((k) => (value as Record<string, unknown>)[k]) : []);

export function memberMoves(change: Change): { joins: string[]; leaves: string[] } {
  if (change.path === "/members") {
    const before = memberSlugs("from" in change ? change.from : null);
    const after = memberSlugs("to" in change ? change.to : null);
    return { joins: after.filter((m) => !before.includes(m)), leaves: before.filter((m) => !after.includes(m)) };
  }
  const slug = change.path.slice("/members/".length);
  const was = "from" in change && Boolean(change.from);
  const is = change.op !== "remove" && Boolean(change.to);
  return { joins: !was && is ? [slug] : [], leaves: was && !is ? [slug] : [] };
}

export function memberChanges(event: DatedEvent): { joined: string[]; left: string[] } {
  const moves = event.changes.filter((c) => c.path === "/members" || c.path.startsWith("/members/")).map(memberMoves);
  return { joined: moves.flatMap((m) => m.joins).sort(), left: moves.flatMap((m) => m.leaves).sort() };
}

export function isMember(state: { members?: Record<string, true> } | null, slug: string): boolean {
  return state !== null && Object.hasOwn(state.members ?? {}, slug);
}

export function membershipMoves(dataset: Dataset, allianceId: string, today: string): (DatedEvent & { moves: { joined: string[]; left: string[] } })[] {
  return datedEvents(dataset)
    .filter((e) => e.entityId === allianceId && happened(e, today) && !firstRecording(e))
    .map((e) => ({ ...e, moves: memberChanges(e) }));
}

export function lastMove(moves: ReturnType<typeof membershipMoves>, slug: string, move: "joined" | "left"): Window | null {
  const found = moves.filter((e) => e.moves[move].includes(slug)).at(-1);
  return found ? { start: found.start, end: found.end } : null;
}

export function joinsWhen(alliance: Entity, slug: string, today: string): Window | null {
  return endsWhen(alliance, today, (after) => isMember(after as AllianceState, slug));
}

export function carrierProgram(dataset: Dataset, state: { program: string | null }, today: string): CarrierProgram {
  return state.program === null || state.program === "none" ? state.program : named(dataset, state.program, today);
}

function carrierFacts(dataset: Dataset, id: string, from: string, today: string): Airline {
  const entity = entityOf(dataset, id, from);
  const state = (stateOf(entity, { asOf: today }) ?? stateOf(entity)) as { iata: string; program: string | null };
  return { ...named(dataset, id, today), iata: state.iata, program: carrierProgram(dataset, state, today) };
}

function moveText(dataset: Dataset, event: DatedEvent, today: string): string {
  const { joined, left } = memberChanges(event);
  const nameList = (slugs: string[]) => listText(slugs.map((s) => named(dataset, carrierId(s), today).name));
  const parts = [joined.length > 0 ? `${nameList(joined)} joined` : null, left.length > 0 ? `${nameList(left)} left` : null].filter((p): p is string => p !== null);
  return parts.length > 0 ? parts.join("; ") : event.text;
}

export function allianceBasics(dataset: Dataset, id: string, today: string): EntityBasics | null {
  return entityBasics(dataset, id, today, { ownText: (event) => moveText(dataset, event, today) });
}

type Draft = Omit<AllianceView, "summary" | "basics">;

function summarize(v: Draft): string {
  const count = v.complete
    ? `${v.name} has ${plural(v.members.length, "member airline")}, as recorded.`
    : `${v.name} has at least ${plural(v.members.length, "member airline")}; our member list may be incomplete.`;
  const leaving = v.members.flatMap((m) => (m.leaves ? [`${m.name} leaves on ${windowText(m.leaves)}.`] : []));
  const joining = v.joining.map((m) => `${m.name} joins on ${windowText(m.joins)}.`);
  const former = v.former.map((m) => `${m.name} left on ${windowText(m.left)}.`);
  const programs = v.programs.length > 0 ? `We track ${plural(v.programs.length, "program")} run by its members.` : "We don't track a program run by any of its members.";
  return [count, ...leaving, ...joining, ...former, programs].join(" ");
}

export function allianceView(dataset: Dataset, id: string, today: string): AllianceView | null {
  const entity = entityOf(dataset, id, id);
  if (entity.kind !== "alliance") throw new Error(`"${id}" is a ${entity.kind}, not an alliance`);
  const state = stateOf(entity, { asOf: today }) as AllianceState | null;
  const basics = allianceBasics(dataset, id, today);
  if (!state || !basics) return null;

  const moves = membershipMoves(dataset, id, today);
  const members = Object.keys(state.members)
    .map((slug) => ({ ...carrierFacts(dataset, carrierId(slug), id, today), leaves: memberEnds(entity, slug, today) }))
    .sort(byName);
  const outside = statesOf(dataset, "carrier", today).map(([carrier]) => carrier).filter((carrier) => !isMember(state, slugOf(carrier)));
  const joining = outside
    .map((carrier) => ({ ...carrierFacts(dataset, carrier, id, today), joins: joinsWhen(entity, slugOf(carrier), today) }))
    .filter((m): m is Airline & { joins: Window } => m.joins !== null)
    .sort(byName);
  const former = outside
    .map((carrier) => ({ ...carrierFacts(dataset, carrier, id, today), left: lastMove(moves, slugOf(carrier), "left") }))
    .filter((m): m is Airline & { left: Window } => m.left !== null)
    .sort(byName);
  const programs = statesOf(dataset, "program", today)
    .filter(([, s]) => s.type === "airline" && isMember(state, slugOf(s.operator)))
    .map(([program, s]) => ({ ...named(dataset, program, today), ends: memberEnds(entity, slugOf(s.operator), today) }))
    .sort(byName);
  const draft: Draft = { id, slug: slugOf(id), name: basics.name, complete: state.members_complete, members, joining, former, programs };
  return { ...draft, summary: summarize(draft), basics };
}

export function alliancesIndex(dataset: Dataset, today: string): AllianceView[] {
  return [...dataset.entities.values()]
    .filter((e) => e.kind === "alliance")
    .map((e) => allianceView(dataset, e.id, today))
    .filter((v): v is AllianceView => v !== null)
    .sort(byName);
}
