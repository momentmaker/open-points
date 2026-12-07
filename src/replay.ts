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

export interface Step {
  key: string;
  state: State;
}

export function replaySteps(timeline: Timeline, audience: Audience): { steps: Step[]; errors: ReplayError[] } {
  const errors: ReplayError[] = [];
  let state = structuredClone(timeline.initial.state);
  const steps: Step[] = [{ key: "initial", state }];
  const initial = initialWindow(timeline, errors);
  if (!initial) return { steps, errors };
  for (const { event } of placeEvents(timeline, initial.start, errors)) {
    if (!appliesTo(event, audience)) continue;
    const next = applyEvent(state, event, errors);
    if (next === state) continue;
    state = next;
    steps.push({ key: event.key, state });
  }
  return { steps, errors };
}

export function replay(timeline: Timeline, audience: Audience): { state: State; errors: ReplayError[] } {
  const { steps, errors } = replaySteps(timeline, audience);
  return { state: steps[steps.length - 1].state, errors };
}

export interface Overlap {
  first: string;
  second: string;
  path: string;
}

function pathsTouch(a: string, b: string): boolean {
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

function audiencesMeet(a: TimelineEvent, b: TimelineEvent): boolean {
  return a.audience === "all" || b.audience === "all" || a.audience === b.audience;
}

export function findOverlaps(timeline: Timeline): Overlap[] {
  const errors: ReplayError[] = [];
  const initial = initialWindow(timeline, errors);
  if (!initial) return [];
  const placed = placeEvents(timeline, initial.start, errors);
  const found: Overlap[] = [];
  placed.forEach((a, i) => {
    for (const b of placed.slice(i + 1)) {
      if (a.window.end <= b.window.end || !audiencesMeet(a.event, b.event)) continue;
      const shared = a.event.changes.flatMap((x) => b.event.changes.filter((y) => pathsTouch(x.path, y.path)).map(() => x.path));
      if (shared.length > 0) found.push({ first: a.event.key, second: b.event.key, path: shared[0] });
    }
  });
  return found;
}

export function isVerified(sources: Source[]): boolean {
  return sources.some((s) => s.type === "primary");
}

export function isVerifiedAsOf(timeline: Timeline, date: string, audience: Audience): boolean {
  const errors: ReplayError[] = [];
  const initial = initialWindow(timeline, errors);
  if (!initial || !isVerified(timeline.initial.sources)) return false;
  return placeEvents(timeline, initial.start, errors)
    .filter(({ event, window }) => appliesTo(event, audience) && window.end <= date)
    .every(({ event }) => isVerified(event.sources));
}

export function asOf(
  timeline: Timeline,
  date: string,
  audience: Audience,
  opts: { pending?: "skip" | "apply" } = {},
): { state: State | null; uncertain: string[]; errors: ReplayError[] } {
  if (!isValidFullDate(date)) throw new Error(`asOf date "${date}" must be a real YYYY-MM-DD date`);
  const applyPending = opts.pending === "apply";
  const errors: ReplayError[] = [];
  const initial = initialWindow(timeline, errors);
  if (!initial || date < (applyPending ? initial.start : initial.end)) return { state: null, uncertain: [], errors };

  let state = structuredClone(timeline.initial.state);
  const uncertain = new Set<string>();
  for (const { event, window } of placeEvents(timeline, initial.start, errors)) {
    if (!appliesTo(event, audience)) continue;
    const pending = window.start <= date && date < window.end;
    if (window.end <= date || (pending && applyPending)) state = applyEvent(state, event, errors);
    if (pending) for (const change of event.changes) uncertain.add(change.path);
  }
  return { state, uncertain: [...uncertain].sort(), errors };
}
