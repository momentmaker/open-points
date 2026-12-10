import type { Dataset } from "../../../src/dataset.js";
import { toWindow } from "../../../src/dates.js";
import { TIMELINE_KINDS, type Kind } from "../../../src/kinds.js";
import type { Change } from "../../../src/pointer.js";
import type { Source, Timeline, TimelineEvent } from "../../../src/replay.js";
import { changeText } from "./change-text.js";

export type EventKind = "offer" | "fee" | "earn" | "partner" | "chart" | "other";

export interface DatedEvent {
  entityId: string;
  entityKind: Kind;
  key: string;
  start: string;
  end: string;
  exact: boolean;
  audience: "new" | "existing" | "all";
  kind: EventKind;
  paths: string[];
  changes: Change[];
  sources: Source[];
  note: string | null;
  text: string;
}

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

function eventKind(entityKind: Kind, firstPath: string | undefined): EventKind {
  if (entityKind === "award-chart" || entityKind === "hotel-chart") return "chart";
  if (entityKind === "transfer") return "partner";
  const path = firstPath ?? "";
  if (entityKind === "alliance" && under(path, "/members")) return "partner";
  if (under(path, "/offers")) return "offer";
  if (under(path, "/annual_fee")) return "fee";
  if (under(path, "/earn")) return "earn";
  if (under(path, "/bookable")) return "partner";
  return "other";
}

function windowOf(entityId: string, event: TimelineEvent) {
  try {
    return toWindow(event.effective);
  } catch (e) {
    throw new Error(`${entityId} event "${event.key}": ${(e as Error).message}`);
  }
}

const cache = new WeakMap<Dataset, DatedEvent[]>();

export function datedEvents(dataset: Dataset): DatedEvent[] {
  const cached = cache.get(dataset);
  if (cached) return cached;
  const events = readEvents(dataset);
  cache.set(dataset, events);
  return events;
}

function readEvents(dataset: Dataset): DatedEvent[] {
  const out: DatedEvent[] = [];
  for (const entity of dataset.entities.values()) {
    if (!TIMELINE_KINDS.has(entity.kind)) continue;
    for (const event of (entity.json as Timeline).events) {
      const { start, end } = windowOf(entity.id, event);
      const paths = event.changes.map((c) => c.path);
      out.push({
        entityId: entity.id,
        entityKind: entity.kind,
        key: event.key,
        start,
        end,
        exact: start === end,
        audience: event.audience,
        kind: eventKind(entity.kind, paths[0]),
        paths,
        changes: event.changes,
        sources: event.sources,
        note: event.note,
        text: event.changes.map(changeText).join("; "),
      });
    }
  }
  const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return out.sort((a, b) => order(a.end, b.end) || order(a.entityId, b.entityId) || order(a.key, b.key));
}

export function happened(e: DatedEvent, today: string): boolean {
  return e.end <= today;
}

export function upcoming(e: DatedEvent, today: string): boolean {
  return e.start > today;
}

export function firstRecording(e: DatedEvent): boolean {
  return e.changes.every((c) => c.op === "set" && c.from === null) || e.paths.some((p) => under(p, "/members_complete"));
}
