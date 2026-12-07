import { isDeepStrictEqual } from "node:util";
import { isValidFullDate, toWindow } from "../../src/dates.js";
import { replay, type Source, type Timeline } from "../../src/replay.js";
import { SCHEMA_BASE } from "../../src/schema.js";

export function chartTimeline(input: {
  kind: "award-chart" | "hotel-chart";
  id: string;
  existing: Timeline | null;
  state: Record<string, unknown>;
  sources: Source[];
  effective: string | null;
  today: string;
}): Timeline | null {
  const stated = input.effective !== null && isValidFullDate(input.effective) && input.effective <= input.today ? input.effective : null;
  if (!input.existing) {
    const effective = stated ?? input.today;
    return { $schema: `${SCHEMA_BASE}${input.kind}.schema.json`, id: input.id, initial: { effective, state: input.state, sources: input.sources }, events: [] };
  }
  const latestPlaced = [input.existing.initial.effective, ...input.existing.events.map((e) => e.effective)].map((d) => toWindow(d).end).sort().at(-1) ?? "";
  const effective = stated !== null && stated > latestPlaced ? stated : input.today;
  const current = replay(input.existing, "new").state as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(current), ...Object.keys(input.state)])].sort();
  const changes = keys
    .filter((key) => !isDeepStrictEqual(current[key], input.state[key]))
    .map((key) => ({ op: "set" as const, path: `/${key}`, from: current[key], to: input.state[key] }));
  if (changes.length === 0) return null;
  const key = `chart-${effective}`;
  if (input.existing.events.some((e) => e.key === key)) throw new Error(`${input.id} already has an event "${key}"; merge or close the earlier PR first`);
  return { ...input.existing, events: [...input.existing.events, { key, announced: null, effective, audience: "all", changes, sources: input.sources, note: null }] };
}
