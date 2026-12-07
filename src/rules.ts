import { isValidFullDate } from "./dates.js";
import { stateOf, type Dataset, type Entity } from "./dataset.js";
import { asOf as replayAsOf, isVerifiedAsOf, type Timeline } from "./replay.js";

export interface HistoryEntry {
  card: string | { issuer: string; segment: "personal" | "business" | "corporate"; reports_to_personal_credit: boolean | null };
  opened: string;
  closed: string | null;
  bonus_received: string | "none" | null;
  authorized_user: boolean;
}
export type Status = "likely" | "blocked" | "uncertain";
export interface Reason { rule: string; status: "blocked" | "uncertain"; until: string | null; verified: boolean; summary: string }
export interface Verdict { status: Status; reasons: Reason[] }
export interface Eligibility { approval: Verdict; bonus: Verdict }

type Window = { months: number } | { days: number };
type CardSet = { issuer: true } | { family: string } | { cards: string[] };
interface RuleState {
  issuer: string;
  effect: "no-approval" | "no-bonus";
  applies_to: CardSet;
  type: "new-account-limit" | "holding-limit" | "bonus-lookback" | "exclusive-holding" | "discretionary";
  params: Record<string, any>;
  summary: { en: string };
  status: "active" | "ended";
}
interface Account {
  id: string | null;
  issuer: string;
  family: string | null;
  segment: string;
  reportsToPersonal: boolean | null;
  cardType: string | null;
  entry: HistoryEntry;
}
type Outcome = { status: "blocked" | "uncertain"; until: string | null } | null;

export function addWindow(date: string, window: Window): string {
  const [y, m, d] = date.split("-").map(Number);
  if ("days" in window) return new Date(Date.UTC(y, m - 1, d + window.days)).toISOString().slice(0, 10);
  const total = m - 1 + window.months;
  const year = y + Math.floor(total / 12);
  const month = ((total % 12) + 12) % 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(d, last))).toISOString().slice(0, 10);
}

const inWindow = (date: string, window: Window, asOf: string): boolean => addWindow(date, window) > asOf;

function cardInfo(dataset: Dataset, id: string, asOf: string) {
  const entity = dataset.entities.get(id);
  if (!entity || entity.kind !== "card") throw new Error(`Unknown card "${id}"`);
  const state = (stateOf(entity, { asOf }) ?? stateOf(entity)) as Record<string, any>;
  const business = state.business;
  return {
    issuer: state.issuer as string,
    family: typeof state.family === "string" && state.family !== "none" ? state.family : null,
    segment: state.segment as string,
    reportsToPersonal: state.segment === "personal" ? true : business && typeof business === "object" ? (business.reports_to_personal_credit ?? null) : null,
    cardType: (state.card_type ?? null) as string | null,
  };
}

function checkDates(entry: HistoryEntry, index: number): void {
  const card = typeof entry.card === "string" ? entry.card : entry.card?.issuer;
  const dates: [string, unknown][] = [["opened", entry.opened]];
  if (entry.closed !== null) dates.push(["closed", entry.closed]);
  if (entry.bonus_received !== null && entry.bonus_received !== "none") dates.push(["bonus_received", entry.bonus_received]);
  for (const [field, value] of dates) {
    if (typeof value !== "string" || !isValidFullDate(value)) throw new Error(`history[${index}] (${card}): ${field} "${value}" must be a real YYYY-MM-DD date`);
  }
}

function issuerId(dataset: Dataset, issuer: string): string {
  if (dataset.entities.get(issuer)?.kind === "issuer") return issuer;
  const name = issuer.toLowerCase();
  const match = [...dataset.entities.values()].find((e) => e.kind === "issuer" && (stateOf(e) as { name?: { en?: string } } | null)?.name?.en?.toLowerCase() === name);
  return match?.id ?? issuer;
}

function account(dataset: Dataset, entry: HistoryEntry, index: number, asOf: string): Account {
  checkDates(entry, index);
  if (typeof entry.card === "string") return { id: entry.card, ...cardInfo(dataset, entry.card, asOf), entry };
  const { issuer, segment, reports_to_personal_credit } = entry.card;
  return { id: null, issuer: issuerId(dataset, issuer), family: null, segment, reportsToPersonal: segment === "personal" ? true : reports_to_personal_credit, cardType: null, entry };
}

function inSet(set: CardSet, ruleIssuer: string, card: { id: string | null; issuer: string; family: string | null }): boolean {
  if ("issuer" in set) return card.issuer === ruleIssuer;
  if ("family" in set) return card.issuer === ruleIssuer && card.family === set.family;
  return card.id !== null && set.cards.includes(card.id);
}

const isOpenOn = (a: Account, date: string): boolean => a.entry.opened <= date && (a.entry.closed === null || a.entry.closed > date);
const isOwn = (a: Account): boolean => !a.entry.authorized_user;

function newAccountLimit(rule: RuleState, accounts: Account[], asOf: string): Outcome {
  const p = rule.params;
  let unknownCount = 0;
  const counted = accounts.filter((a) => {
    if (a.entry.opened > asOf || !inWindow(a.entry.opened, p.window, asOf)) return false;
    if (p.counts.issuers === "same" && a.issuer !== rule.issuer) return false;
    if (!p.counts.segments.includes(a.segment)) return false;
    if (!p.counts.authorized_user && a.entry.authorized_user) return false;
    let unknown = false;
    if (p.counts.reports_to_personal_credit === true) {
      if (a.reportsToPersonal === null) unknown = true;
      else if (!a.reportsToPersonal) return false;
    }
    if (p.counts.card_types) {
      if (a.cardType === null) unknown = true;
      else if (!p.counts.card_types.includes(a.cardType)) return false;
    }
    if (unknown) unknownCount++;
    return !unknown;
  });
  if (counted.length > p.max_existing) {
    const dates = counted.map((a) => a.entry.opened).sort();
    return { status: "blocked", until: addWindow(dates[counted.length - p.max_existing - 1], p.window) };
  }
  return counted.length + unknownCount > p.max_existing ? { status: "uncertain", until: null } : null;
}

function holdingLimit(rule: RuleState, accounts: Account[], asOf: string): Outcome {
  const p = rule.params;
  let unknownCount = 0;
  const held = accounts.filter((a) => {
    if (!isOwn(a) || a.issuer !== rule.issuer || !isOpenOn(a, asOf) || !p.counts.segments.includes(a.segment)) return false;
    if (p.counts.card_types) {
      if (a.cardType === null) { unknownCount++; return false; }
      if (!p.counts.card_types.includes(a.cardType)) return false;
    }
    return true;
  });
  if (held.length > p.max_existing) return { status: "blocked", until: null };
  return held.length + unknownCount > p.max_existing ? { status: "uncertain", until: null } : null;
}

function exclusiveHolding(rule: RuleState, accounts: Account[], asOf: string, candidate: Account): Outcome {
  const held = rule.params.while_holding;
  const matches = (a: Account) => (held === "this-card" ? a.id === candidate.id : inSet(held, rule.issuer, a));
  return accounts.some((a) => isOwn(a) && isOpenOn(a, asOf) && matches(a)) ? { status: "blocked", until: null } : null;
}

function latest(dates: string[]): string | null {
  return dates.length === 0 ? null : ([...dates].sort().at(-1) ?? null);
}

function bonusLookback(rule: RuleState, accounts: Account[], asOf: string, candidate: Account): Outcome {
  const p = rule.params;
  const matching = accounts.filter((a) => isOwn(a) && (p.on === "this-card" ? a.id === candidate.id : inSet(p.on, rule.issuer, a)));
  const recent = (date: string) => date <= asOf && (p.lookback === "lifetime" || inWindow(date, p.lookback, asOf));
  const until = (date: string) => (p.lookback === "lifetime" ? null : addWindow(date, p.lookback));

  if (p.trigger === "bonus-received") {
    const dated = matching.map((a) => a.entry.bonus_received).filter((d): d is string => typeof d === "string" && d !== "none" && recent(d));
    const hit = latest(dated);
    if (hit) return { status: "blocked", until: until(hit) };
    const heldInLookback = (a: Account) => a.entry.opened <= asOf && (p.lookback === "lifetime" || a.entry.closed === null || inWindow(a.entry.closed, p.lookback, asOf));
    return matching.some((a) => a.entry.bonus_received === null && heldInLookback(a)) ? { status: "uncertain", until: null } : null;
  }
  if (p.trigger === "opened") {
    const hit = latest(matching.map((a) => a.entry.opened).filter(recent));
    return hit ? { status: "blocked", until: until(hit) } : null;
  }
  const lastHeld = latest(matching.filter((a) => a.entry.opened <= asOf).map((a) => (a.entry.closed === null || a.entry.closed > asOf ? asOf : a.entry.closed)));
  const stillHeld = matching.some((a) => isOpenOn(a, asOf));
  return lastHeld && recent(lastHeld) ? { status: "blocked", until: stillHeld ? null : until(lastHeld) } : null;
}

const EVALUATE: Partial<Record<RuleState["type"], (rule: RuleState, accounts: Account[], asOf: string, candidate: Account) => Outcome>> = {
  "new-account-limit": newAccountLimit,
  "holding-limit": holdingLimit,
  "bonus-lookback": bonusLookback,
  "exclusive-holding": exclusiveHolding,
};

function verdict(reasons: Reason[]): Verdict {
  const status: Status = reasons.some((r) => r.status === "blocked") ? "blocked" : reasons.length > 0 ? "uncertain" : "likely";
  return { status, reasons };
}

function ruleStates(entity: Entity, date: string): [RuleState | null, RuleState | null] {
  const timeline = entity.json as Timeline;
  return [
    replayAsOf(timeline, date, "new").state as RuleState | null,
    replayAsOf(timeline, date, "new", { pending: "apply" }).state as RuleState | null,
  ];
}

const governs = (rule: RuleState | null, card: { id: string | null; issuer: string; family: string | null }): rule is RuleState =>
  rule !== null && rule.status === "active" && inSet(rule.applies_to, rule.issuer, card);

type Finding = { effect: RuleState["effect"]; status: "blocked" | "uncertain"; until: string | null; summary: string };

function evaluate(rule: RuleState | null, accounts: Account[], asOf: string, candidate: Account): Finding | null {
  if (!governs(rule, candidate)) return null;
  const outcome: Outcome = rule.type === "discretionary" ? { status: "uncertain", until: null } : (EVALUATE[rule.type]?.(rule, accounts, asOf, candidate) ?? null);
  return outcome && { effect: rule.effect, ...outcome, summary: rule.summary.en };
}

const laterUntil = (a: string | null, b: string | null): string | null => (a === null || b === null ? null : a > b ? a : b);

function settle(before: Finding | null, after: Finding | null): Finding[] {
  if (before === null && after === null) return [];
  if (before && after && before.effect === after.effect && before.status === after.status) return [{ ...after, until: laterUntil(before.until, after.until) }];
  const summary = (after ?? before)!.summary;
  const effects = [...new Set([before?.effect, after?.effect].filter((e): e is RuleState["effect"] => e !== undefined))];
  return effects.map((effect) => ({ effect, status: "uncertain", until: null, summary }));
}

export function eligibility(dataset: Dataset, cardId: string, history: HistoryEntry[], opts: { asOf?: string } = {}): Eligibility {
  const asOf = opts.asOf ?? new Date().toISOString().slice(0, 10);
  const candidateInfo = cardInfo(dataset, cardId, asOf);
  const candidate: Account = { id: cardId, ...candidateInfo, entry: { card: cardId, opened: asOf, closed: null, bonus_received: "none", authorized_user: false } };
  const accounts = history.map((entry, index) => account(dataset, entry, index, asOf));
  const reasons: Record<RuleState["effect"], Reason[]> = { "no-approval": [], "no-bonus": [] };

  for (const entity of [...dataset.entities.values()].filter((e) => e.kind === "rule").sort((a, b) => a.id.localeCompare(b.id))) {
    const [before, after] = ruleStates(entity, asOf).map((rule) => evaluate(rule, accounts, asOf, candidate));
    for (const { effect, ...finding } of settle(before, after)) {
      reasons[effect].push({ rule: entity.id, status: finding.status, until: finding.until, verified: isVerifiedAsOf(entity.json as Timeline, asOf, "new"), summary: finding.summary });
    }
  }
  return { approval: verdict(reasons["no-approval"]), bonus: verdict(reasons["no-bonus"]) };
}

export function rulesGoverning(dataset: Dataset, cardId: string, opts: { asOf?: string } = {}): string[] {
  const asOf = opts.asOf ?? new Date().toISOString().slice(0, 10);
  const card = { id: cardId, ...cardInfo(dataset, cardId, asOf) };
  return [...dataset.entities.values()]
    .filter((e) => e.kind === "rule" && ruleStates(e, asOf).some((rule) => governs(rule, card)))
    .map((e) => e.id)
    .sort();
}
