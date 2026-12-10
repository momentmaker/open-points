import { stateOf, type Dataset, type Entity } from "../../../src/dataset.js";
import { toWindow } from "../../../src/dates.js";
import type { Timeline } from "../../../src/replay.js";
import type { TransferState } from "../../../src/routes.js";
import { named, type Named } from "./entity.js";

export interface TransferLine {
  id: string;
  from: Named;
  to: Named;
  ratio: string | null;
  ratioByCard: { card: Named; ratio: string }[];
  requiresAnyCard: Named[] | null;
  status: "active" | "ended";
  transferTime: string | null;
  minimum: number | "none" | null;
  ended: { start: string; end: string } | null;
}

type Ratio = { from: number; to: number };
type Hours = { min_hours: number; max_hours: number };

const ratioText = (ratio: Ratio | null): string | null => (ratio ? `${ratio.from}:${ratio.to}` : null);
const byName = (a: Named, b: Named) => a.name.localeCompare(b.name, "en-US") || a.id.localeCompare(b.id);

const WEEK = 168;
const DAY = 24;

function unitFor(hours: number[]): [number, string] {
  if (hours.every((h) => h % WEEK === 0)) return [WEEK, "week"];
  if (hours.every((h) => h % DAY === 0) && Math.max(...hours) > 2 * DAY) return [DAY, "day"];
  return [1, "hour"];
}

export function durationText(time: Hours | null): string | null {
  if (time === null) return null;
  const { min_hours: min, max_hours: max } = time;
  if (max === 0) return "Instant";
  const [size, unit] = unitFor(min === 0 ? [max] : [min, max]);
  const n = (h: number) => h / size;
  const units = `${unit}${n(max) === 1 ? "" : "s"}`;
  if (min === 0) return `Up to ${n(max)} ${units}`;
  if (min === max) return `${n(max)} ${units}`;
  return `${n(min)} to ${n(max)} ${units}`;
}

function endedWindow(entity: Entity): TransferLine["ended"] {
  const events = (entity.json as Timeline).events.filter((e) => e.changes.some((c) => c.path === "/status" && "to" in c && c.to === "ended"));
  const last = events.at(-1);
  return last ? toWindow(last.effective) : null;
}

function minimumOf(minimum: TransferState["minimum"]): TransferLine["minimum"] {
  return typeof minimum === "number" || minimum === "none" ? minimum : null;
}

function lineOf(dataset: Dataset, entity: Entity, state: TransferState, today: string): TransferLine {
  const gate = state.requires_any_card;
  return {
    id: entity.id,
    from: named(dataset, state.from, today),
    to: named(dataset, state.to, today),
    ratio: ratioText(state.ratio),
    ratioByCard: Object.entries(state.ratio_by_card ?? {})
      .map(([card, ratio]) => ({ card: named(dataset, card, today), ratio: ratioText(ratio) as string }))
      .sort((a, b) => byName(a.card, b.card)),
    requiresAnyCard: gate && gate.length > 0 ? gate.map((card) => named(dataset, card, today)).sort(byName) : null,
    status: state.status,
    transferTime: durationText(state.transfer_time),
    minimum: minimumOf(state.minimum),
    ended: state.status === "ended" ? endedWindow(entity) : null,
  };
}

const cache = new WeakMap<Dataset, Map<string, TransferLine[]>>();

export function transferLines(dataset: Dataset, today: string): TransferLine[] {
  const byDate = cache.get(dataset) ?? new Map<string, TransferLine[]>();
  cache.set(dataset, byDate);
  const cached = byDate.get(today);
  if (cached) return cached;
  const lines = readLines(dataset, today);
  byDate.set(today, lines);
  return lines;
}

function readLines(dataset: Dataset, today: string): TransferLine[] {
  const out: TransferLine[] = [];
  for (const entity of dataset.entities.values()) {
    if (entity.kind !== "transfer") continue;
    const state = stateOf(entity, { asOf: today }) as TransferState | null;
    if (state) out.push(lineOf(dataset, entity, state, today));
  }
  return out.sort((a, b) => byName(a.from, b.from) || byName(a.to, b.to));
}

export function opensTo(line: TransferLine, cardId: string): boolean {
  return line.requiresAnyCard === null || line.requiresAnyCard.some((card) => card.id === cardId);
}

export function cardRatio(line: TransferLine, cardId: string): string | null {
  return line.ratioByCard.find((r) => r.card.id === cardId)?.ratio ?? line.ratio;
}

export function ratioGroups(line: TransferLine): { ratio: string; cards: Named[] }[] {
  const groups = new Map<string, Named[]>();
  for (const { card, ratio } of line.ratioByCard.filter((r) => r.ratio !== line.ratio)) groups.set(ratio, [...(groups.get(ratio) ?? []), card]);
  return [...groups].map(([ratio, cards]) => ({ ratio, cards }));
}

const gateKey = (cards: Named[]) => cards.map((c) => c.id).join(" ");

export function sharedGate(lines: TransferLine[]): Named[] | null {
  const first = lines[0]?.requiresAnyCard;
  if (!first) return null;
  return lines.every((l) => l.requiresAnyCard && gateKey(l.requiresAnyCard) === gateKey(first)) ? first : null;
}
