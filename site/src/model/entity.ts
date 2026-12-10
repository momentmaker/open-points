import { stateOf, type Dataset, type Entity } from "../../../src/dataset.js";
import { toWindow } from "../../../src/dates.js";
import { TIMELINE_KINDS, type Kind } from "../../../src/kinds.js";
import { asOf, type Source, type Timeline } from "../../../src/replay.js";
import { datedEvents, firstRecording, happened, type DatedEvent, type EventKind } from "./events.js";
import { displayName, entityName } from "./names.js";
import { dataUrl, entityPath } from "./paths.js";

export interface TimelineEntry {
  start: string;
  end: string;
  exact: boolean;
  pending: boolean;
  audience: DatedEvent["audience"];
  kind: EventKind;
  text: string;
  sources: Source[];
}

export interface EntityBasics {
  id: string;
  path: string;
  name: string;
  kind: Kind;
  lastChanged: string;
  timeline: TimelineEntry[];
  rawUrl: string;
}

export interface Named {
  id: string;
  name: string;
  path: string;
}

export function entityOf(dataset: Dataset, id: string, from: string): Entity {
  const entity = dataset.entities.get(id);
  if (!entity) throw new Error(`${from}: "${id}" is not in the dataset`);
  return entity;
}

function nameOf(dataset: Dataset, entity: Entity, state: Record<string, any>, today: string): string {
  if (entity.kind !== "card") return entityName(dataset, entity.id, today, entity.id);
  return displayName(entityName(dataset, state.issuer, today, entity.id), state.name.en);
}

export function named(dataset: Dataset, id: string, today: string): Named {
  const entity = entityOf(dataset, id, id);
  const state = (stateOf(entity, { asOf: today }) ?? stateOf(entity)) as Record<string, any> | null;
  if (!state) throw new Error(`"${id}" has no recorded state`);
  return { id, name: nameOf(dataset, entity, state, today), path: entityPath(id) };
}

const FIRST_RECORDED = "First recorded";

function entryText(entity: Entity, event: DatedEvent): string {
  return entity.kind !== "card" && firstRecording(event) ? FIRST_RECORDED : event.text;
}

export interface RelatedEvents {
  ids: ReadonlySet<string>;
  text: (event: DatedEvent) => string;
}

export function entityBasics(dataset: Dataset, id: string, today: string, related: RelatedEvents | null = null): EntityBasics | null {
  const entity = entityOf(dataset, id, id);
  if (!TIMELINE_KINDS.has(entity.kind)) throw new Error(`"${id}" is a ${entity.kind}, which has no timeline`);
  const timeline = entity.json as Timeline;
  const state = asOf(timeline, today, "new").state;
  if (!state) return null;

  const ours = (e: DatedEvent) => e.entityId === id || (related?.ids.has(e.entityId) ?? false);
  const events = datedEvents(dataset).filter((e) => ours(e) && e.start <= today).reverse();
  const lastHappened = events.find((e) => happened(e, today))?.end;
  const initial = toWindow(timeline.initial.effective).end;
  const textOf = (e: DatedEvent) => (e.entityId === id || !related ? entryText(entity, e) : related.text(e));
  return {
    id,
    path: entityPath(id),
    name: nameOf(dataset, entity, state, today),
    kind: entity.kind,
    lastChanged: lastHappened && lastHappened > initial ? lastHappened : initial,
    timeline: events.map((e) => ({ start: e.start, end: e.end, exact: e.exact, pending: !happened(e, today), audience: e.audience, kind: e.kind, text: textOf(e), sources: e.sources })),
    rawUrl: dataUrl(id),
  };
}
