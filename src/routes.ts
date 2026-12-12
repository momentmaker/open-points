import { stateOf, type Dataset } from "./state.js";
import type { Kind } from "./kinds.js";

type Money = { amount: number; currency: string };
type Optional<T> = T | "none" | null;

export interface TransferState {
  from: string;
  to: string;
  ratio: { from: number; to: number } | null;
  block_bonus: Optional<{ every: number; bonus: number }>;
  minimum: Optional<number>;
  increment: Optional<number>;
  fee: Optional<{ per_points: number; amount: Money; cap: Optional<Money> } | { annual: Money }>;
  annual_cap: Optional<number>;
  transfer_time: { min_hours: number; max_hours: number } | null;
  requires_any_card: string[] | null;
  ratio_by_card: Record<string, { from: number; to: number }> | null;
  status: "announced" | "active" | "ended";
}

export interface Hop extends TransferState {
  transfer: string;
}

export interface Route {
  hops: Hop[];
  bookWith: string;
}

export interface RouteOptions {
  asOf?: string;
  /** Cards the traveler holds. A transfer whose card rule isn't recorded is left out, since we can't say these cards qualify. */
  holding?: string[];
  maxHops?: number;
}

interface ProgramState {
  type: string;
  operator: string;
  bookable:
    | "none"
    | { default: "alliance" | "none"; exclude: Record<string, unknown> | null; include: Record<string, unknown> | null };
}

interface AllianceState {
  members: Record<string, true>;
}

const slugOf = (id: string): string => id.slice(id.lastIndexOf("/") + 1);
const routeKey = (route: Route): string => route.hops.map((h) => h.transfer).join(">");

function requireKind(dataset: Dataset, id: string, kind: Kind): void {
  const entity = dataset.entities.get(id);
  if (!entity || entity.kind !== kind) throw new Error(`Unknown ${kind} "${id}"`);
}

export function canBook(dataset: Dataset, programId: string, carrierId: string, opts: { asOf?: string } = {}): boolean {
  const at = { asOf: opts.asOf, audience: "new" as const };
  const entity = dataset.entities.get(programId);
  const program = entity ? (stateOf(entity, at) as ProgramState | null) : null;
  if (!program || program.type !== "airline" || program.bookable === "none") return false;
  const targetSlug = slugOf(carrierId);
  const { include, exclude } = program.bookable;
  if (include && Object.hasOwn(include, targetSlug)) return true;
  if (exclude && Object.hasOwn(exclude, targetSlug)) return false;
  if (program.operator === carrierId) return true;
  if (program.bookable.default !== "alliance") return false;
  const operatorSlug = slugOf(program.operator);
  return [...dataset.entities.values()]
    .filter((e) => e.kind === "alliance")
    .map((e) => stateOf(e, at) as AllianceState | null)
    .some((a) => a !== null && Object.hasOwn(a.members, operatorSlug) && Object.hasOwn(a.members, targetSlug));
}

export function routes(dataset: Dataset, fromProgram: string, toCarrier: string, opts: RouteOptions = {}): Route[] {
  requireKind(dataset, fromProgram, "program");
  requireKind(dataset, toCarrier, "carrier");
  const at = { asOf: opts.asOf, audience: "new" as const };
  const entities = [...dataset.entities.values()].sort((a, b) => a.id.localeCompare(b.id));

  const outgoing = new Map<string, Hop[]>();
  for (const entity of entities.filter((e) => e.kind === "transfer")) {
    const state = stateOf(entity, at) as TransferState | null;
    if (!state || state.status !== "active") continue;
    const list = outgoing.get(state.from) ?? [];
    const hop: Hop = { transfer: entity.id, ...state };
    list.push(opts.holding ? { ...hop, ratio: ratioFor(hop, opts.holding) } : hop);
    outgoing.set(state.from, list);
  }

  const allowed = (hop: Hop): boolean => {
    if (!opts.holding) return true;
    if (hop.requires_any_card === null) return false;
    return hop.requires_any_card.length === 0 || hop.requires_any_card.some((card) => opts.holding?.includes(card));
  };

  const maxHops = opts.maxHops ?? 3;
  const found: Route[] = [];
  const visited = new Set([fromProgram]);
  const walk = (program: string, hops: Hop[]): void => {
    if (canBook(dataset, program, toCarrier, { asOf: opts.asOf })) found.push({ hops, bookWith: program });
    if (hops.length >= maxHops) return;
    for (const hop of outgoing.get(program) ?? []) {
      if (visited.has(hop.to) || !allowed(hop)) continue;
      visited.add(hop.to);
      walk(hop.to, [...hops, hop]);
      visited.delete(hop.to);
    }
  };
  walk(fromProgram, []);

  return found.sort(
    (a, b) => a.hops.length - b.hops.length || a.bookWith.localeCompare(b.bookWith) || routeKey(a).localeCompare(routeKey(b)),
  );
}

function ratioFor(hop: Hop, holding: string[]): { from: number; to: number } | null {
  const byCard = hop.ratio_by_card ?? {};
  const held = holding.filter((card) => Object.hasOwn(byCard, card)).map((card) => byCard[card]);
  if (held.length === 0) return hop.ratio;
  return held.sort((a, b) => b.to / b.from - a.to / a.from)[0];
}

export function convert(points: number, hops: Hop[], holding: string[] = []): number | null {
  let amount = points;
  for (const hop of hops) {
    const ratio = ratioFor(hop, holding);
    if (ratio === null) return null;
    if (typeof hop.minimum === "number" && amount < hop.minimum) return 0;
    if (typeof hop.increment === "number") amount = Math.floor(amount / hop.increment) * hop.increment;
    const base = Math.floor(amount / ratio.from) * ratio.to;
    const bonus =
      hop.block_bonus !== null && typeof hop.block_bonus === "object"
        ? Math.floor(amount / hop.block_bonus.every) * hop.block_bonus.bonus
        : 0;
    amount = base + bonus;
  }
  return amount;
}
