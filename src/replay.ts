import { isValidFullDate, toWindow, type DateSpec, type Window } from "./dates.js";
import { applyChange, ChangeError, type Change } from "./pointer.js";

export type Audience = "new" | "existing";
type State = Record<string, unknown>;

export interface Source {
  url: string;
  archive_url: string | null;
  type: "primary" | "secondary";
  kind: string;
  accessed: string;
  quote: string | null;
}

export interface TimelineEvent {
  key: string;
  announced: string | null;
  effective: DateSpec;
  audience: Audience | "all";
  changes: Change[];
  sources: Source[];
  note: string | null;
}

export interface Timeline {
  $schema: string;
  id: string;
  initial: { effective: DateSpec; state: State; sources: Source[] };
  events: TimelineEvent[];
}

export interface ReplayError {
  eventKey: string;
  message: string;
}

interface Placed {
  event: TimelineEvent;
  window: Window;
}

function appliesTo(event: TimelineEvent, audience: Audience): boolean {
  return event.audience === "all" || event.audience === audience;
}

function initialWindow(timeline: Timeline, errors: ReplayError[]): Window | null {
  try {
    return toWindow(timeline.initial.effective);
  } catch (e) {
    errors.push({ eventKey: "initial", message: (e as Error).message });
    return null;
  }
}

function placeEvents(timeline: Timeline, initialStart: string, errors: ReplayError[]): Placed[] {
  const placed: Placed[] = [];
  for (const event of timeline.events) {
    let window: Window;
    try {
      window = toWindow(event.effective);
    } catch (e) {
      errors.push({ eventKey: event.key, message: (e as Error).message });
      continue;
    }
    if (window.start < initialStart) {
      errors.push({ eventKey: event.key, message: `effective ${window.start} is before the initial state (${initialStart})` });
      continue;
    }
    placed.push({ event, window });
  }
  return placed.sort((a, b) => (a.window.start < b.window.start ? -1 : a.window.start > b.window.start ? 1 : 0));
}

function applyEvent(state: State, event: TimelineEvent, errors: ReplayError[]): State {
  let next = state;
  for (const change of event.changes) {
    try {
      next = applyChange(next, change);
    } catch (e) {
      if (!(e instanceof ChangeError)) throw e;
      errors.push({ eventKey: event.key, message: e.message });
      return state;
    }
  }
  return next;
}

export function replay(timeline: Timeline, audience: Audience): { state: State; errors: ReplayError[] } {
  const errors: ReplayError[] = [];
  let state = structuredClone(timeline.initial.state);
  const initial = initialWindow(timeline, errors);
  if (!initial) return { state, errors };
  for (const { event } of placeEvents(timeline, initial.start, errors)) {
    if (appliesTo(event, audience)) state = applyEvent(state, event, errors);
  }
  return { state, errors };
}

export function asOf(
  timeline: Timeline,
  date: string,
  audience: Audience,
): { state: State | null; uncertain: string[]; errors: ReplayError[] } {
  if (!isValidFullDate(date)) throw new Error(`asOf date "${date}" must be a real YYYY-MM-DD date`);
  const errors: ReplayError[] = [];
  const initial = initialWindow(timeline, errors);
  if (!initial || date < initial.end) return { state: null, uncertain: [], errors };

  let state = structuredClone(timeline.initial.state);
  const uncertain = new Set<string>();
  for (const { event, window } of placeEvents(timeline, initial.start, errors)) {
    if (!appliesTo(event, audience)) continue;
    if (window.end <= date) state = applyEvent(state, event, errors);
    else if (window.start <= date) for (const change of event.changes) uncertain.add(change.path);
  }
  return { state, uncertain: [...uncertain].sort(), errors };
}
