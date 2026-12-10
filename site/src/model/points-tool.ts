import type { CardStatus } from "./view.js";

export interface PointsTransfer {
  to: string;
  ratio: string | null;
  ratioByCard: Record<string, string>;
  onlyCards: string[] | null;
  cardRuleRecorded: boolean;
  time: string | null;
  minimum: number | "none" | null;
  fee: string | null;
}

export interface PointsProgram {
  name: string;
  path: string;
  type: string;
  out: PointsTransfer[];
  alliance: string | null;
  allianceAirlines: string[];
  partners: string[] | null;
  operator: string | null;
  leaving: Record<string, string>;
}

export interface PointsIndex {
  today: string;
  programs: Record<string, PointsProgram>;
  carriers: Record<string, { name: string; path: string; alliance: string | null }>;
  alliances: Record<string, { name: string; path: string }>;
  cards: Record<string, { name: string; path: string; program: string; status: CardStatus; issuer: string; issuerName: string }>;
}

export type PointsFrom = { kind: "program"; id: string } | { kind: "card"; id: string };

export interface Reach {
  program: string;
  hops: 0 | 1;
  ratio: string | null;
  cardRatios: Record<string, string>;
  onlyCards: string[] | null;
  cardRuleRecorded: boolean;
  time: string | null;
  minimum: number | "none" | null;
  fee: string | null;
  airlines: { carrier: string; via: "own" | "alliance" | "partner" }[];
  partnersRecorded: boolean;
}

export interface ReachFilter {
  alliance?: string;
  carrier?: string;
}

export function parseFrom(index: PointsIndex, from: string | undefined): PointsFrom | { error: string } {
  const id = from?.trim().toLowerCase() ?? "";
  if (id === "") return { error: "Choose a bank program or a card to start from." };
  if (Object.hasOwn(index.programs, id)) return { kind: "program", id };
  if (Object.hasOwn(index.cards, id)) return { kind: "card", id };
  return { error: `We don't track a program or card called "${id}". Pick one from the list.` };
}

function airlinesOf(program: PointsProgram): Reach["airlines"] {
  const seen = new Set<string>();
  const out: Reach["airlines"] = [];
  const add = (carrier: string, via: Reach["airlines"][number]["via"]) => {
    if (seen.has(carrier)) return;
    seen.add(carrier);
    out.push({ carrier, via });
  };
  if (program.operator !== null) add(program.operator, "own");
  for (const carrier of program.allianceAirlines) add(carrier, "alliance");
  for (const carrier of program.partners ?? []) add(carrier, "partner");
  return out;
}

function rowOf(index: PointsIndex, programId: string, hops: 0 | 1, transfer: Partial<PointsTransfer>, ratio: string | null): Reach {
  const program = index.programs[programId]!;
  return {
    program: programId,
    hops,
    ratio,
    cardRatios: transfer.ratioByCard ?? {},
    onlyCards: transfer.onlyCards ?? null,
    cardRuleRecorded: transfer.cardRuleRecorded ?? true,
    time: transfer.time ?? null,
    minimum: transfer.minimum ?? null,
    fee: transfer.fee ?? null,
    airlines: airlinesOf(program),
    partnersRecorded: program.partners !== null,
  };
}

const byProgramName = (index: PointsIndex) => (a: Reach, b: Reach) =>
  index.programs[a.program]!.name.localeCompare(index.programs[b.program]!.name, "en-US") || a.program.localeCompare(b.program);

function unfiltered(index: PointsIndex, from: PointsFrom): Reach[] {
  if (from.kind === "program") {
    const out = index.programs[from.id]?.out ?? [];
    return out.map((t) => rowOf(index, t.to, 1, t, t.ratio)).sort(byProgramName(index));
  }
  const card = index.cards[from.id];
  if (!card) return [];
  const opens = (t: PointsTransfer) => t.cardRuleRecorded && (t.onlyCards === null || t.onlyCards.includes(from.id));
  const transfers = index.programs[card.program]!.out
    .filter(opens)
    .map((t) => rowOf(index, t.to, 1, { ...t, ratioByCard: {}, onlyCards: null }, t.ratioByCard[from.id] ?? t.ratio))
    .sort(byProgramName(index));
  return [rowOf(index, card.program, 0, {}, null), ...transfers];
}

function matches(index: PointsIndex, row: Reach, filter: ReachFilter): boolean {
  const { alliance, carrier } = filter;
  if (carrier && !row.airlines.some((a) => a.carrier === carrier)) return false;
  if (alliance && !row.airlines.some((a) => index.carriers[a.carrier]?.alliance === alliance)) return false;
  return true;
}

export function reach(index: PointsIndex, from: PointsFrom, filter: ReachFilter = {}): Reach[] {
  return unfiltered(index, from).filter((row) => matches(index, row, filter));
}

export function unrecordedForCard(index: PointsIndex, from: PointsFrom, filter: ReachFilter): string[] {
  if (from.kind !== "card") return [];
  const card = index.cards[from.id];
  if (!card) return [];
  return index.programs[card.program]!.out
    .filter((t) => !t.cardRuleRecorded)
    .map((t) => rowOf(index, t.to, 1, t, t.ratio))
    .filter((row) => matches(index, row, filter) || !row.partnersRecorded)
    .sort(byProgramName(index))
    .map((row) => row.program);
}

export function undetermined(index: PointsIndex, from: PointsFrom, filter: ReachFilter): string[] {
  if (!filter.alliance && !filter.carrier) return [];
  return unfiltered(index, from)
    .filter((row) => !row.partnersRecorded && !matches(index, row, filter))
    .map((row) => row.program);
}
