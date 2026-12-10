import { plural } from "../lib/format.js";
import { cardRuleUnrecorded, minimumText, onlyCardsLead, statusText } from "../lib/labels.js";
import { parseFrom, reach, undetermined, unrecordedForCard, type PointsFrom, type PointsIndex, type Reach, type ReachFilter } from "./points-tool.js";

export type Part = string | { text: string; href: string };
export type Line = Part[];

export interface AirlineGroup {
  label: string;
  items: { name: string; path: string; until: string | null }[];
  missing: "not recorded" | "none recorded" | null;
}

export interface RowView {
  program: { name: string; path: string };
  hops: 0 | 1;
  ratio: Line[];
  time: string;
  minimum: string;
  fee: string;
  airlines: AirlineGroup[];
}

export interface ResultsView {
  intro: Line[];
  rows: RowView[];
  empty: string | null;
  undetermined: Line | null;
  unrecorded: Line | null;
  announce: string;
}

const NOT_RECORDED = "Not recorded";

export function parseFilter(index: PointsIndex, raw: { alliance?: string; carrier?: string }): { filter: ReachFilter; errors: string[] } {
  const filter: ReachFilter = {};
  const errors: string[] = [];
  const alliance = raw.alliance?.trim().toLowerCase() ?? "";
  if (alliance !== "") {
    if (Object.hasOwn(index.alliances, alliance)) filter.alliance = alliance;
    else errors.push(`We don't track an alliance called "${alliance}".`);
  }
  const carrier = raw.carrier?.trim().toLowerCase() ?? "";
  if (carrier !== "") {
    const found = Object.entries(index.carriers).find(([slug, c]) => slug === carrier || c.name.toLowerCase() === carrier)?.[0];
    if (found) filter.carrier = found;
    else errors.push(`We don't track an airline called "${carrier}".`);
  }
  return { filter, errors };
}

const link = (name: string, path: string): Part => ({ text: name, href: path });

function programLinks(index: PointsIndex, ids: string[]): Line {
  return ids.flatMap((id, i): Line => [...(i > 0 ? [", "] : []), link(index.programs[id]!.name, index.programs[id]!.path)]);
}

function cardLinks(index: PointsIndex, ids: string[]): Line {
  return ids.flatMap((id, i): Line => {
    const card = index.cards[id];
    return [...(i > 0 ? [", "] : []), card ? link(card.name, card.path) : id];
  });
}

function ratioLines(index: PointsIndex, row: Reach, from: PointsFrom): Line[] {
  if (row.hops === 0) return [["No transfer needed"]];
  const lines: Line[] = [[row.ratio ?? NOT_RECORDED]];
  if (from.kind === "card") return lines;
  const byRatio = new Map<string, string[]>();
  for (const [card, ratio] of Object.entries(row.cardRatios)) if (ratio !== row.ratio) byRatio.set(ratio, [...(byRatio.get(ratio) ?? []), card]);
  for (const [ratio, cards] of byRatio) lines.push([`${ratio} with `, ...cardLinks(index, cards.sort())]);
  if (!row.cardRuleRecorded) lines.push([cardRuleUnrecorded()]);
  else if (row.onlyCards) lines.push([onlyCardsLead(), ...cardLinks(index, row.onlyCards)]);
  return lines;
}

function airlineGroups(index: PointsIndex, row: Reach): AirlineGroup[] {
  const program = index.programs[row.program]!;
  if (program.type !== "airline") return [];
  const items = (via: Reach["airlines"][number]["via"]) =>
    row.airlines
      .filter((a) => a.via === via)
      .map((a) => ({ name: index.carriers[a.carrier]?.name ?? a.carrier, path: index.carriers[a.carrier]?.path ?? "", until: program.leaving[a.carrier] ?? null }))
      .sort((a, b) => a.name.localeCompare(b.name, "en-US"));
  const alliance = program.alliance ? index.alliances[program.alliance] : undefined;
  const groups: AirlineGroup[] = [];
  const own = items("own");
  if (own.length > 0) groups.push({ label: "Own airline", items: own, missing: null });
  const members = items("alliance");
  if (alliance && members.length > 0) groups.push({ label: `${alliance.name} airlines`, items: members, missing: null });
  const partners = items("partner");
  groups.push({
    label: alliance ? `Partners outside ${alliance.name}` : "Partner airlines",
    items: partners,
    missing: !row.partnersRecorded ? "not recorded" : partners.length === 0 ? "none recorded" : null,
  });
  return groups;
}

function rowView(index: PointsIndex, row: Reach, from: PointsFrom): RowView {
  const program = index.programs[row.program]!;
  const hop0 = row.hops === 0;
  return {
    program: { name: program.name, path: program.path },
    hops: row.hops,
    ratio: ratioLines(index, row, from),
    time: hop0 ? "—" : (row.time ?? NOT_RECORDED),
    minimum: hop0 ? "—" : minimumText(row.minimum),
    fee: hop0 ? "—" : (row.fee ?? NOT_RECORDED),
    airlines: airlineGroups(index, row),
  };
}

function introOf(index: PointsIndex, from: PointsFrom, total: number, hasRows: boolean): Line[] {
  if (from.kind === "program") {
    if (total === 0) return hasRows ? [[`We haven't recorded any transfers out of ${index.programs[from.id]!.name}.`]] : [];
    const program = index.programs[from.id]!;
    return [[link(program.name, program.path), total === 1 ? " has 1 active transfer partner we track." : ` has ${total} active transfer partners we track.`]];
  }
  const card = index.cards[from.id]!;
  const program = index.programs[card.program]!;
  const lines: Line[] = [[link(card.name, card.path), " earns ", link(program.name, program.path), "."]];
  const status = statusText(card.status);
  if (status) lines.push([`${status}.`], ["These are the transfers recorded for its program."]);
  return lines;
}

function filterWords(index: PointsIndex, filter: ReachFilter): string {
  const parts = [filter.carrier ? index.carriers[filter.carrier]!.name : null, filter.alliance ? index.alliances[filter.alliance]!.name : null];
  return parts.filter((p) => p !== null).join(" and ");
}

export function resultsView(index: PointsIndex, from: PointsFrom, filter: ReachFilter): ResultsView {
  const all = reach(index, from);
  const rows = reach(index, from, filter).map((row) => rowView(index, row, from));
  const filtered = Boolean(filter.alliance || filter.carrier);
  let empty: string | null = null;
  if (rows.length === 0 && filtered) empty = `No program here is known to reach ${filterWords(index, filter)}.`;
  else if (rows.length === 0) empty = `We haven't recorded any transfers out of ${from.kind === "program" ? index.programs[from.id]!.name : index.cards[from.id]!.name}.`;
  const unknown = undetermined(index, from, filter);
  const undeterminedLine: Line | null = unknown.length === 0 ? null : [
    `These programs don't record their partner airlines, so we can't say whether they reach ${filterWords(index, filter)}: `,
    ...programLinks(index, unknown),
  ];
  const unrecorded = unrecordedForCard(index, from, filter);
  const unrecordedLine: Line | null = unrecorded.length === 0 ? null : [
    `${cardRuleUnrecorded()} for `,
    ...programLinks(index, unrecorded),
    unrecorded.length === 1 ? ", so it isn't listed for this card." : ", so they aren't listed for this card.",
  ];
  const announce = empty ?? `${plural(rows.length, "program")} reachable`;
  return { intro: introOf(index, from, all.filter((r) => r.hops === 1).length, rows.length > 0), rows, empty, undetermined: undeterminedLine, unrecorded: unrecordedLine, announce };
}

type Card = PointsIndex["cards"][string];

export function cardOptionLabel(card: Card): string {
  const status = statusText(card.status);
  return status ? `${card.name} (${status.toLowerCase()})` : card.name;
}

export interface StartOption {
  value: string;
  label: string;
}

export function startGroups(index: PointsIndex): { programs: { label: string; options: StartOption[] }[]; cards: { issuer: string; options: StartOption[] }[] } {
  const byLabel = (a: StartOption, b: StartOption) => a.label.localeCompare(b.label, "en-US");
  const programs = (keep: (p: PointsIndex["programs"][string]) => boolean) =>
    Object.entries(index.programs).filter(([, p]) => keep(p)).map(([value, p]) => ({ value, label: p.name })).sort(byLabel);
  const issuers = new Map<string, StartOption[]>();
  for (const [value, card] of Object.entries(index.cards)) {
    issuers.set(card.issuerName, [...(issuers.get(card.issuerName) ?? []), { value, label: cardOptionLabel(card) }]);
  }
  return {
    programs: [
      { label: "Bank programs", options: programs((p) => p.type === "bank") },
      { label: "Other programs with transfers", options: programs((p) => p.type !== "bank" && p.out.length > 0) },
    ].filter((g) => g.options.length > 0),
    cards: [...issuers].map(([issuer, options]) => ({ issuer, options: options.sort((a, b) => a.value.localeCompare(b.value, "en-US")) })).sort((a, b) => a.issuer.localeCompare(b.issuer, "en-US")),
  };
}

export interface Inputs {
  from: PointsFrom | null;
  filter: ReachFilter;
  messages: string[];
  url: { from?: string; alliance?: string; carrier?: string };
}

export function resolveInputs(index: PointsIndex, raw: { from?: string; alliance?: string; carrier?: string }, unknown: string[]): Inputs {
  const rawFrom = raw.from?.trim() ?? "";
  const parsed = rawFrom === "" ? null : parseFrom(index, rawFrom);
  const from = parsed && !("error" in parsed) ? parsed : null;
  const { filter, errors } = parseFilter(index, raw);
  const url: Inputs["url"] = {};
  if (rawFrom !== "") url.from = from ? from.id : rawFrom;
  const rawAlliance = raw.alliance?.trim() ?? "";
  if (rawAlliance !== "") url.alliance = filter.alliance ?? rawAlliance;
  const rawCarrier = raw.carrier?.trim() ?? "";
  if (rawCarrier !== "") url.carrier = rawCarrier;
  const messages = [...(parsed && "error" in parsed ? [parsed.error] : []), ...errors, ...(unknown.length > 0 ? [`Ignoring unknown parameters: ${unknown.join(", ")}.`] : [])];
  return { from, filter, messages, url };
}
