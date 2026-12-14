import { deepEqual } from "../../src/pointer.js";
import { nightCount } from "../extract/nights.js";
import type { Observation } from "./observe.js";

export interface DetectedChange {
  path: string;
  op: "set" | "add" | "remove";
  from?: unknown;
  to?: unknown;
  before: number;
  after: number;
}

const ABSENT = Symbol("absent");

interface Reading {
  index: number;
  date: string;
  value: unknown;
}

const isEarn = (path: string): boolean => path.startsWith("/earn/");

const OFF_PORTAL = "any-or-direct";

// A free night is compared by how many nights it is, not by how the page words it.
function rewardWithoutWording(reward: Record<string, unknown>): Record<string, unknown> {
  if (reward.type !== "certificate" || typeof reward.label !== "string") return reward;
  const nights = nightCount(reward.label);
  return nights === null ? reward : { type: "certificate", nights };
}

function offerWithoutWording(offer: Record<string, unknown>): Record<string, unknown> {
  const tiers = offer.tiers as { rewards: Record<string, unknown>[] }[];
  return { ...offer, tiers: tiers.map((tier) => ({ ...tier, rewards: tier.rewards.map(rewardWithoutWording) })) };
}

function withoutWording(value: unknown, ignoreCapGroup: boolean): unknown {
  if (value !== null && typeof value === "object" && Array.isArray((value as { tiers?: unknown }).tiers)) return offerWithoutWording(value as Record<string, unknown>);
  if (value === null || typeof value !== "object" || !("label" in value)) return value;
  const { label: _label, cap_group: _capGroup, ...rest } = value as Record<string, unknown>;
  const channel = rest.channel === "any" || rest.channel === "direct" ? OFF_PORTAL : rest.channel;
  const compared = { ...rest, channel };
  return ignoreCapGroup ? compared : { ...compared, cap_group: _capGroup };
}

const hasUnrecordedCapGroup = (value: unknown): boolean =>
  value !== null && typeof value === "object" && "cap_group" in value && (value as { cap_group: unknown }).cap_group === null;

function same(a: unknown, b: unknown): boolean {
  if (a === ABSENT || b === ABSENT) return a === b;
  return sameIgnoringWording(a, b);
}

export function sameIgnoringWording(a: unknown, b: unknown): boolean {
  const ignoreCapGroup = hasUnrecordedCapGroup(a) || hasUnrecordedCapGroup(b);
  return deepEqual(withoutWording(a, ignoreCapGroup), withoutWording(b, ignoreCapGroup));
}

function readingOf(observation: Observation, path: string): unknown {
  return observation.values.has(path) ? observation.values.get(path) : ABSENT;
}

function counts(observation: Observation, path: string): boolean {
  if (observation.unknown.has(path)) return false;
  return isEarn(path) ? observation.earnKnown : observation.values.has(path);
}

function readings(observations: Observation[], path: string): Reading[] {
  return observations.flatMap((o, index) => (counts(o, path) ? [{ index, date: o.date, value: readingOf(o, path) }] : []));
}

function establishedAt(series: Reading[]): number {
  const index = series.findIndex((r, i) => i === series.length - 1 || same(series[i + 1].value, r.value));
  return Math.max(index, 0);
}

export interface Established {
  index: number;
  value: unknown;
  present: boolean;
}

export function firstEstablished(observations: Observation[], path: string): Established | undefined {
  const series = readings(observations, path);
  if (series.length === 0) return undefined;
  const reading = series[establishedAt(series)];
  const present = reading.value !== ABSENT;
  return { index: reading.index, value: present ? reading.value : undefined, present };
}

export function finalReading(
  observations: Observation[],
  changes: DetectedChange[],
  path: string,
): { index: number; value: unknown } | undefined {
  const established = firstEstablished(observations, path);
  if (!established) return undefined;
  let value: unknown = established.present ? established.value : ABSENT;
  for (const change of changes) {
    if (change.path === path) value = change.op === "remove" ? ABSENT : change.to;
  }
  if (value === ABSENT) return undefined;
  return { index: readings(observations, path).at(-1)?.index ?? established.index, value };
}

function toChange(path: string, old: Reading, next: Reading): DetectedChange {
  const base = { path, before: old.index, after: next.index };
  if (old.value === ABSENT) return { ...base, op: "add", to: next.value };
  if (next.value === ABSENT) return { ...base, op: "remove", from: old.value };
  return { ...base, op: "set", from: old.value, to: next.value };
}

const MISREAD_GAP_DAYS = 730;

function daysBetween(from: string, to: string): number {
  return (Date.parse(to) - Date.parse(from)) / 86_400_000;
}

function comesBack(series: Reading[], absentAt: number, lastSeen: Reading): boolean {
  if (series[absentAt].value !== ABSENT) return false;
  const reappears = series.slice(absentAt + 1).find((r) => r.value !== ABSENT);
  return reappears !== undefined && same(reappears.value, lastSeen.value) && daysBetween(lastSeen.date, reappears.date) <= MISREAD_GAP_DAYS;
}

export function detectChanges(observations: Observation[]): DetectedChange[] {
  const paths = [...new Set(observations.flatMap((o) => [...o.values.keys()]))].sort();
  const changes: DetectedChange[] = [];
  for (const path of paths) {
    const series = readings(observations, path);
    const start = establishedAt(series);
    let current = series[start];
    for (let i = start + 1; i < series.length; i += 1) {
      const next = series[i];
      if (same(next.value, current.value)) {
        current = { ...next, value: current.value };
        continue;
      }
      const lasting = i === series.length - 1 || same(series[i + 1].value, next.value);
      if (!lasting || comesBack(series, i, current)) continue;
      changes.push(toChange(path, current, next));
      current = next;
    }
  }
  return changes.sort((a, b) => a.after - b.after || a.path.localeCompare(b.path));
}

export function classify(observation: Observation | null, change: DetectedChange): "old" | "new" | "unknown" {
  if (!observation || !counts(observation, change.path)) return "unknown";
  const value = readingOf(observation, change.path);
  if (same(value, change.op === "add" ? ABSENT : change.from)) return "old";
  if (same(value, change.op === "remove" ? ABSENT : change.to)) return "new";
  return "unknown";
}
