import { isValidFullDate } from "../../../src/dates.js";
import { eligibility, rulesGoverning, type Eligibility, type HistoryEntry, type Status, type Verdict } from "../../../src/rules.js";
import { stateOf, type Dataset, type Entity } from "../../../src/state.js";
import { date, monthYear } from "../lib/format.js";
import { statusText } from "../lib/labels.js";
import { displayName, entityName } from "./names.js";
import { dataUrl, entityPath } from "./paths.js";
import type { CardStatus } from "./view.js";

export const STORAGE_KEY = "op-eligibility-v1";
export const NO_BLOCK = "No published rule we track blocks this";
export const RESULT_LABEL = "Published rules only; issuers also decide case by case.";
export const MAX_MONTH_ONLY = 6;

export type Segment = "personal" | "business";
export interface OtherCard {
  issuer: string;
  segment: Segment;
}
export interface HeldCard {
  card: string | OtherCard;
  opened: string;
  closed: string | null;
  bonus: "yes" | "no" | "unknown";
  bonusDate: string | null;
  authorizedUser: boolean;
}

export interface VerdictLine {
  text: string;
  rule: string;
  ruleUrl: string;
  verified: boolean;
}
export interface ToolVerdict {
  status: Status;
  lines: VerdictLine[];
  notes: string[];
  decidingCards: string[];
}
export interface CardResult {
  card: string;
  key: string;
  name: string;
  path: string;
  issuer: string;
  issuerName: string;
  approval: ToolVerdict;
  bonus: ToolVerdict;
}
export interface ResultGroup {
  issuer: string;
  issuerName: string;
  cards: CardResult[];
}

type State = Record<string, any>;
type DateField = "opened" | "closed" | "bonus";

const UNKNOWN_CARD = "A card in your list isn't one of the cards we track. Remove it, or add it again as a card from another bank.";
const NEEDS_BANK = "A card from another bank needs the bank's name.";
const MONTH = /^(\d{4})-(\d{2})$/;
const FIELD_NAME: Record<DateField, string> = { opened: "the date opened", closed: "the date closed", bonus: "the bonus date" };
const RANK: Record<Status, number> = { blocked: 0, uncertain: 1, likely: 2 };
const FROZEN_SINCE = "1900-01-01";

const isMonth = (value: string): boolean => {
  const match = MONTH.exec(value);
  return match !== null && Number(match[2]) >= 1 && Number(match[2]) <= 12;
};
const isDate = (value: string): boolean => isMonth(value) || isValidFullDate(value);
const byText = (a: string, b: string): number => a.localeCompare(b, "en-US");
const capitalized = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

function lastDay(month: string): string {
  const [year, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(year, m, 0)).toISOString().slice(0, 10);
}

function isAfter(value: string, today: string): boolean {
  return isMonth(value) ? value > today.slice(0, 7) : value > today;
}

function isBefore(value: string, other: string): boolean {
  return isMonth(value) || isMonth(other) ? value.slice(0, 7) < other.slice(0, 7) : value < other;
}

function stateAt(entity: Entity, today: string): State | null {
  return (stateOf(entity, { asOf: today }) ?? stateOf(entity)) as State | null;
}

const isCard = (dataset: Dataset, id: string): boolean => dataset.entities.get(id)?.kind === "card";

function cardName(dataset: Dataset, id: string, today: string): string {
  const state = stateAt(dataset.entities.get(id)!, today);
  return displayName(entityName(dataset, state?.issuer, today, id), state?.name?.en ?? "");
}

function issuerLabel(dataset: Dataset, issuer: string, today: string): string {
  const typed = issuer.trim();
  if (dataset.entities.get(typed)?.kind === "issuer") return entityName(dataset, typed, today, "eligibility tool");
  const match = [...dataset.entities.values()].find((e) => e.kind === "issuer" && (stateOf(e) as State | null)?.name?.en?.toLowerCase() === typed.toLowerCase());
  return match ? entityName(dataset, match.id, today, "eligibility tool") : typed;
}

function when(value: string): string {
  return isMonth(value) ? monthYear(value) : date(value);
}

export function heldLabels(dataset: Dataset, list: HeldCard[], today: string): string[] {
  const base = list.map(({ card }) => {
    if (typeof card !== "string") return `your ${issuerLabel(dataset, card.issuer, today)} ${card.segment} card`;
    return isCard(dataset, card) ? cardName(dataset, card, today) : "an unknown card";
  });
  return base.map((label, i) => {
    const opened = list[i]!.opened;
    const twin = base.some((other, j) => j !== i && other === label);
    return twin && isDate(opened) ? `${label} (opened ${when(opened)})` : label;
  });
}

function dateProblem(value: string, field: DateField, today: string): string | null {
  if (!isDate(value)) return `${FIELD_NAME[field]} isn't a real date. Give a month, and the day if you know it.`;
  return isAfter(value, today) ? `${FIELD_NAME[field]} is after today.` : null;
}

function bonusDateOf(held: HeldCard): string | null {
  return held.bonus === "yes" ? held.bonusDate : null;
}

function datesOf(held: HeldCard): [DateField, string][] {
  const dates: [DateField, string][] = [["opened", held.opened]];
  if (held.closed !== null) dates.push(["closed", held.closed]);
  const bonus = bonusDateOf(held);
  if (bonus !== null) dates.push(["bonus", bonus]);
  return dates;
}

function cardProblems(dataset: Dataset, held: HeldCard, label: string, today: string): string[] {
  if (typeof held.card === "string") {
    if (!isCard(dataset, held.card)) return [UNKNOWN_CARD];
  } else if (held.card.issuer.trim() === "") return [NEEDS_BANK];
  const problems: string[] = [];
  for (const [field, value] of datesOf(held)) {
    const problem = dateProblem(value, field, today);
    if (problem) problems.push(problem);
    else if (field !== "opened" && isDate(held.opened) && isBefore(value, held.opened)) problems.push(`${FIELD_NAME[field]} is before the date opened.`);
  }
  return problems.map((problem) => `${capitalized(label)}: ${problem}`);
}

export function validateHeld(dataset: Dataset, list: HeldCard[], today: string): string[] {
  const labels = heldLabels(dataset, list, today);
  const messages: string[] = [];
  let monthOnly = 0;
  list.forEach((held, i) => {
    const problems = cardProblems(dataset, held, labels[i]!, today);
    messages.push(...problems);
    if (problems.length === 0) monthOnly += rangesOf(held, today).filter((range) => range.first !== range.last).length;
  });
  if (monthOnly > MAX_MONTH_ONLY) {
    messages.push(`${monthOnly} of your dates are a month only. Add the day to at least ${monthOnly - MAX_MONTH_ONLY} of them, so every case can be checked.`);
  }
  return [...new Set(messages)];
}

interface Slot {
  entry: number;
  field: DateField;
  first: string;
  last: string;
}
interface Variant {
  picks: number;
  history: HistoryEntry[];
}

function entryOf(held: HeldCard): HistoryEntry {
  const card = typeof held.card === "string" ? held.card : { issuer: held.card.issuer.trim(), segment: held.card.segment, reports_to_personal_credit: null };
  const bonus = held.bonus === "no" ? "none" : bonusDateOf(held);
  return { card, opened: held.opened, closed: held.closed, bonus_received: bonus, authorized_user: held.authorizedUser };
}

function setDate(entry: HistoryEntry, field: DateField, value: string): void {
  if (field === "bonus") entry.bonus_received = value;
  else entry[field] = value;
}

function isPossible(entry: HistoryEntry): boolean {
  const bonus = entry.bonus_received;
  return (entry.closed === null || entry.closed >= entry.opened) && (bonus === null || bonus === "none" || bonus >= entry.opened);
}

function rangesOf(held: HeldCard, today: string): Omit<Slot, "entry">[] {
  const fullOpened = isMonth(held.opened) ? null : held.opened;
  const fullEnds = [held.closed, bonusDateOf(held)].filter((value): value is string => value !== null && !isMonth(value));
  return datesOf(held).filter(([, value]) => isMonth(value)).map(([field, value]) => {
    let first = `${value}-01`;
    let last = lastDay(value) > today ? today : lastDay(value);
    if (field === "opened") for (const end of fullEnds) last = end < last ? end : last;
    else if (fullOpened !== null && fullOpened > first) first = fullOpened;
    return { field, first, last };
  });
}

function variantsOf(list: HeldCard[], today: string): { slots: Slot[]; variants: Variant[] } {
  const base = list.map(entryOf);
  const slots: Slot[] = [];
  list.forEach((held, entry) => {
    for (const range of rangesOf(held, today)) {
      if (range.first === range.last) setDate(base[entry]!, range.field, range.first);
      else slots.push({ entry, ...range });
    }
  });
  if (slots.length > MAX_MONTH_ONLY) throw new Error(`historyVariants: ${slots.length} month-only dates, but at most ${MAX_MONTH_ONLY} can be checked`);
  const variants: Variant[] = [];
  for (let picks = 0; picks < 2 ** slots.length; picks++) {
    const history = base.map((entry) => ({ ...entry }));
    slots.forEach((slot, i) => setDate(history[slot.entry]!, slot.field, (picks >> i) & 1 ? slot.last : slot.first));
    if (history.every(isPossible)) variants.push({ picks, history });
  }
  return { slots, variants };
}

export function historyVariants(list: HeldCard[], today: string): HistoryEntry[][] {
  return variantsOf(list, today).variants.map((variant) => variant.history);
}

function lineText(status: Status, untils: (string | null)[], summary: string): string {
  if (status !== "blocked") return `Uncertain: ${summary}`;
  if (untils.some((until) => until === null)) return `Blocked: ${summary}`;
  const ends = [...new Set(untils as string[])].sort();
  if (ends.length === 1) return `Blocked until ${date(ends[0]!)}: ${summary}`;
  return `Blocked until between ${date(ends[0]!)} and ${date(ends.at(-1)!)}: ${summary}`;
}

function linesOf(verdicts: Verdict[], status: Status): VerdictLine[] {
  const rules = [...new Set(verdicts.flatMap((v) => v.reasons.map((r) => r.rule)))].sort((a, b) => a.localeCompare(b));
  return rules.map((rule) => {
    const found = verdicts.map((v) => v.reasons.find((r) => r.rule === rule));
    const present = found.filter((r) => r !== undefined);
    const first = present[0]!;
    const steady = present.length === verdicts.length && present.every((r) => r.status === first.status);
    const blocksWherePresent = present.every((r) => r.status === "blocked");
    const text = steady
      ? lineText(first.status, present.map((r) => r.until), first.summary)
      : status === "blocked" && blocksWherePresent ? `Blocked on some of the possible days: ${first.summary}` : `Uncertain: ${first.summary}`;
    return { text, rule, ruleUrl: dataUrl(rule), verified: first.verified };
  });
}

const DEPENDS_ON: Record<DateField, (label: string) => string> = {
  opened: (label) => `the exact day you opened ${label}`,
  closed: (label) => `the exact day you closed ${label}`,
  bonus: (label) => `the exact day you got the welcome bonus on ${label}`,
};

function decidingSlots(verdicts: Verdict[], variants: Variant[], slots: Slot[]): Slot[] {
  const signature = (v: Verdict) => JSON.stringify(v.reasons.map((r) => [r.rule, r.status, r.until]));
  const byPicks = new Map(variants.map((variant, i) => [variant.picks, signature(verdicts[i]!)]));
  const deciding = slots.filter((_, i) => variants.some(({ picks }) => {
    if ((picks >> i) & 1) return false;
    const other = byPicks.get(picks | (1 << i));
    return other !== undefined && other !== byPicks.get(picks);
  }));
  return deciding.length > 0 ? deciding : slots;
}

function merge(verdicts: Verdict[], variants: Variant[], slots: Slot[], labels: string[]): ToolVerdict {
  const statuses = new Set(verdicts.map((v) => v.status));
  const status: Status = statuses.size === 1 ? verdicts[0]!.status : "uncertain";
  const lines = linesOf(verdicts, status);
  const signatures = new Set(verdicts.map((v) => JSON.stringify(v.reasons.map((r) => [r.rule, r.status, r.until]))));
  if (signatures.size <= 1) return { status, lines, notes: [], decidingCards: [] };
  const shapes = new Set(verdicts.map((v) => JSON.stringify(v.reasons.map((r) => [r.rule, r.status]))));
  const lead = shapes.size === 1 ? "The end date depends on" : status === "blocked" ? "Which rules apply depends on" : "Depends on";
  const deciding = decidingSlots(verdicts, variants, slots);
  return {
    status,
    lines,
    notes: [...new Set(deciding.map((slot) => `${lead} ${DEPENDS_ON[slot.field](labels[slot.entry]!)}`))],
    decidingCards: [...new Set(deciding.map((slot) => labels[slot.entry]!))],
  };
}

function frozenCard(entity: Entity, today: string): Entity {
  const state = stateAt(entity, today);
  if (state === null) return entity;
  const json = entity.json as { $schema?: string };
  return { ...entity, json: { $schema: json.$schema, id: entity.id, initial: { effective: FROZEN_SINCE, state, sources: [] }, events: [] } };
}

// eligibility() reads a card only through cardInfo (src/rules.ts), at the one asOf every run shares, so each card's state is replayed once here instead of once per run; rules stay whole.
function workingEntities(dataset: Dataset, today: string): [string, Entity][] {
  return [...dataset.entities.values()]
    .filter((e) => e.kind === "card" || e.kind === "issuer")
    .map((e) => [e.id, e.kind === "card" ? frozenCard(e, today) : e]);
}

const LIKELY: ToolVerdict = { status: "likely", lines: [], notes: [], decidingCards: [] };

function sortKey(result: CardResult): number[] {
  const approval = RANK[result.approval.status];
  const bonus = RANK[result.bonus.status];
  return [Math.min(approval, bonus), approval, bonus];
}

function compareResults(a: CardResult, b: CardResult): number {
  const issuer = byText(a.issuerName, b.issuerName);
  if (issuer !== 0) return issuer;
  const [ka, kb] = [sortKey(a), sortKey(b)];
  const rank = ka.findIndex((n, i) => n !== kb[i]);
  return rank >= 0 ? ka[rank]! - kb[rank]! : byText(a.name, b.name);
}

export function openCards(dataset: Dataset, today: string): Entity[] {
  return [...dataset.entities.values()].filter((e) => e.kind === "card" && (stateOf(e, { asOf: today }) as State | null)?.status === "active");
}

function runsOf(dataset: Dataset, list: HeldCard[], today: string, variants: Variant[]): { card: string; runs: Eligibility[] | null }[] {
  const problems = validateHeld(dataset, list, today);
  if (problems.length > 0) throw new Error(`cardVerdicts: the list has problems: ${problems.join(" ")}`);
  const working = workingEntities(dataset, today);
  const allRules = [...dataset.entities.values()].filter((e) => e.kind === "rule").map((e) => [e.id, e] as [string, Entity]);
  const frozen: Dataset = { entities: new Map([...working, ...allRules]) };
  return openCards(dataset, today).map(({ id }) => {
    const rules = rulesGoverning(frozen, id, { asOf: today });
    if (rules.length === 0) return { card: id, runs: null };
    const subset: Dataset = { entities: new Map([...working, ...rules.map((rule) => [rule, dataset.entities.get(rule)!] as [string, Entity])]) };
    return { card: id, runs: variants.map((variant) => eligibility(subset, id, variant.history, { asOf: today })) };
  });
}

export function variantRuns(dataset: Dataset, list: HeldCard[], today: string): { card: string; runs: Eligibility[] }[] {
  const { variants } = variantsOf(list, today);
  const none: Verdict = { status: "likely", reasons: [] };
  return runsOf(dataset, list, today, variants).map(({ card, runs }) => ({ card, runs: runs ?? variants.map(() => ({ approval: none, bonus: none })) }));
}

export function cardVerdicts(dataset: Dataset, list: HeldCard[], today: string): CardResult[] {
  const labels = heldLabels(dataset, list, today);
  const { slots, variants } = variantsOf(list, today);

  return runsOf(dataset, list, today, variants).map(({ card: id, runs }) => {
    const state = stateAt(dataset.entities.get(id)!, today)!;
    const approval = runs ? merge(runs.map((run) => run.approval), variants, slots, labels) : LIKELY;
    const bonus = runs ? merge(runs.map((run) => run.bonus), variants, slots, labels) : LIKELY;
    return {
      card: id,
      key: id.split("/").slice(2).join("/"),
      name: cardName(dataset, id, today),
      path: entityPath(id),
      issuer: state.issuer as string,
      issuerName: entityName(dataset, state.issuer, today, id),
      approval,
      bonus,
    };
  }).sort(compareResults);
}

export function resultGroups(results: CardResult[]): ResultGroup[] {
  const groups: ResultGroup[] = [];
  for (const result of results) {
    const last = groups.at(-1);
    if (last?.issuer === result.issuer) last.cards.push(result);
    else groups.push({ issuer: result.issuer, issuerName: result.issuerName, cards: [result] });
  }
  return groups;
}

export function resolveFocus(dataset: Dataset, value: string | undefined, today: string): { card: string; name: string } | { message: string } | null {
  if (value === undefined) return null;
  const entity = [...dataset.entities.values()].find((e) => e.kind === "card" && e.id.split("/").slice(2).join("/") === value);
  if (!entity) return { message: "That card isn't one of the cards we track." };
  const name = cardName(dataset, entity.id, today);
  if ((stateOf(entity, { asOf: today }) as State | null)?.status === "active") return { card: entity.id, name };
  return { message: `${name} isn't open to new applicants, so there's nothing to check.` };
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isNullableString = (value: unknown): value is string | null => value === null || typeof value === "string";

function parseHeld(value: unknown): HeldCard | null {
  if (!isRecord(value)) return null;
  const { card, opened, closed, bonus, bonusDate, authorizedUser } = value;
  let parsedCard: HeldCard["card"];
  if (typeof card === "string" && card !== "") parsedCard = card;
  else if (isRecord(card) && typeof card.issuer === "string" && (card.segment === "personal" || card.segment === "business")) parsedCard = { issuer: card.issuer, segment: card.segment };
  else return null;
  if (typeof opened !== "string" || !isNullableString(closed) || !isNullableString(bonusDate) || typeof authorizedUser !== "boolean") return null;
  if (bonus !== "yes" && bonus !== "no" && bonus !== "unknown") return null;
  return { card: parsedCard, opened, closed, bonus, bonusDate, authorizedUser };
}

export function writeStored(cards: HeldCard[]): string {
  return JSON.stringify({ version: 1, cards });
}

export function readStored(text: string | null): { cards: HeldCard[]; problem: string | null } {
  if (text === null) return { cards: [], problem: null };
  const unreadable = { cards: [], problem: "Your saved cards couldn't be read, so the list starts empty." };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return unreadable;
  }
  if (!isRecord(data) || data.version !== 1 || !Array.isArray(data.cards)) return unreadable;
  const cards = data.cards.map(parseHeld).filter((card) => card !== null);
  const dropped = data.cards.length - cards.length;
  if (dropped === 0) return { cards, problem: null };
  return { cards, problem: `${dropped} of your saved cards couldn't be read and ${dropped === 1 ? "was" : "were"} left out.` };
}

export function joinDate(month: string, day: string): string {
  const m = month.trim();
  const d = day.trim();
  return d === "" ? m : `${m}-${d.padStart(2, "0")}`;
}

export function splitDate(value: string): { month: string; day: string } {
  return isValidFullDate(value) ? { month: value.slice(0, 7), day: String(Number(value.slice(8))) } : { month: value, day: "" };
}

const shown = (value: string): string => (value === "" ? "(no date)" : isDate(value) ? when(value) : value);

export function heldSummary(held: HeldCard): string {
  const parts = [`Opened ${shown(held.opened)}`];
  if (held.closed !== null) parts.push(`closed ${shown(held.closed)}`);
  if (held.bonus === "yes") parts.push(held.bonusDate === null ? "bonus received" : `bonus received ${shown(held.bonusDate)}`);
  else parts.push(held.bonus === "no" ? "no bonus" : "not sure about the bonus");
  if (held.authorizedUser) parts.push("authorized user");
  return parts.join(" · ");
}

const NOT_OFFERED = "Not open to new applicants";

function closedLabel(entity: Entity, today: string): string | null {
  const current = stateOf(entity, { asOf: today }) as State | null;
  if (current === null) return NOT_OFFERED;
  return statusText(current.status as CardStatus);
}

export function cardOptions(dataset: Dataset, today: string): { issuer: string; options: { value: string; label: string }[] }[] {
  const byIssuer = new Map<string, { value: string; label: string }[]>();
  for (const entity of dataset.entities.values()) {
    if (entity.kind !== "card") continue;
    const issuer = entityName(dataset, stateAt(entity, today)?.issuer, today, entity.id);
    const name = cardName(dataset, entity.id, today);
    const options = byIssuer.get(issuer) ?? [];
    const closed = closedLabel(entity, today);
    options.push({ value: entity.id, label: closed ? `${name} (${closed.toLowerCase()})` : name });
    byIssuer.set(issuer, options);
  }
  return [...byIssuer].sort(([a], [b]) => byText(a, b)).map(([issuer, options]) => ({ issuer, options: options.sort((a, b) => byText(a.label, b.label)) }));
}

export function issuerOptions(dataset: Dataset, today: string): { value: string; label: string }[] {
  return [...dataset.entities.values()]
    .filter((e) => e.kind === "issuer")
    .map((e) => ({ value: e.id, label: entityName(dataset, e.id, today, "eligibility tool") }))
    .sort((a, b) => byText(a.label, b.label));
}

export function resultSummary(results: CardResult[]): string {
  const worst = results.map((r) => Math.min(RANK[r.approval.status], RANK[r.bonus.status]));
  const count = (rank: number) => worst.filter((w) => w === rank).length;
  return `Of ${results.length} cards open to new applicants: ${count(RANK.blocked)} blocked, ${count(RANK.uncertain)} uncertain, ${count(RANK.likely)} with no published block.`;
}

const NAME_FILLER = new Set(["bank", "card", "credit", "na"]);

function bankWords(name: string): string[] {
  return name.toLowerCase().replace(/[.']/g, "").split(/[^a-z0-9]+/).filter((word) => word !== "");
}

function normalizedBank(name: string): string {
  return bankWords(name).filter((word) => !NAME_FILLER.has(word)).join(" ");
}

function initials(name: string): string[] {
  const all = bankWords(name);
  return [all, all.filter((word) => !NAME_FILLER.has(word))].filter((words) => words.length > 1).map((words) => words.map((word) => word[0]).join(""));
}

function nearlyNamed(typed: string, issuerName: string): boolean {
  const a = normalizedBank(typed);
  const b = normalizedBank(issuerName);
  if (a === "" || b === "") return false;
  if (a === b || initials(issuerName).includes(a.replace(/ /g, ""))) return true;
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  const rest = longer.slice(shorter.length);
  return shorter.length >= 3 && longer.startsWith(shorter) && (rest.startsWith(" ") || NAME_FILLER.has(rest));
}

export function typedBankMatch(dataset: Dataset, typed: string, today: string): string | null {
  const text = typed.trim();
  if (dataset.entities.get(text)?.kind === "issuer") return null;
  const names = issuerOptions(dataset, today).map((option) => option.label);
  if (names.some((name) => name.toLowerCase() === text.toLowerCase())) return null;
  return names.find((name) => nearlyNamed(text, name)) ?? null;
}

export function bankWarnings(dataset: Dataset, list: HeldCard[], today: string): string[] {
  const matches = list.flatMap(({ card }) => (typeof card === "string" ? [] : [typedBankMatch(dataset, card.issuer, today)])).filter((name) => name !== null);
  return [...new Set(matches)].map((name) => `A bank you typed looks like ${name}. If the card is from ${name}, choose ${name} in the bank list, so its own rules count the card.`);
}
