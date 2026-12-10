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

export interface RelatedEvents {
  ids: ReadonlySet<string>;
  text: (event: DatedEvent) => string | null;
}

export interface BasicsOptions {
  related?: RelatedEvents;
  ownText?: (event: DatedEvent) => string;
}

export function entityBasics(dataset: Dataset, id: string, today: string, { related, ownText }: BasicsOptions = {}): EntityBasics | null {
  const entity = entityOf(dataset, id, id);
  if (!TIMELINE_KINDS.has(entity.kind)) throw new Error(`"${id}" is a ${entity.kind}, which has no timeline`);
  const timeline = entity.json as Timeline;
  const state = asOf(timeline, today, "new").state;
  if (!state) return null;

  const textOf = (e: DatedEvent): string | null => {
    if (e.entityId !== id) return related?.ids.has(e.entityId) ? related.text(e) : null;
    return entity.kind !== "card" && firstRecording(e) ? FIRST_RECORDED : (ownText?.(e) ?? e.text);
  };
  const events = datedEvents(dataset)
    .filter((e) => e.start <= today)
    .map((e) => ({ e, text: textOf(e) }))
    .filter((x): x is { e: DatedEvent; text: string } => x.text !== null)
    .reverse();
  const lastHappened = events.find(({ e }) => happened(e, today))?.e.end;
  const initial = toWindow(timeline.initial.effective).end;
  return {
    id,
    path: entityPath(id),
    name: nameOf(dataset, entity, state, today),
    kind: entity.kind,
    lastChanged: lastHappened && lastHappened > initial ? lastHappened : initial,
    timeline: events.map(({ e, text }) => ({ start: e.start, end: e.end, exact: e.exact, pending: !happened(e, today), audience: e.audience, kind: e.kind, text, sources: e.sources })),
    rawUrl: dataUrl(id),
  };
}
