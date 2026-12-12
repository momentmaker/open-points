import { stateOf, type Dataset, type Entity, type Issue } from "./dataset.js";
import { AIRPORTS_ID, TIMELINE_KINDS, type Kind } from "./kinds.js";
import { isValidFullDate, toWindow } from "./dates.js";
import { replaySteps, type Timeline } from "./replay.js";

type State = Record<string, unknown>;

interface Ref {
  field: string;
  id: string;
  kind: Kind;
}

const CATEGORIES_ID = "global/taxonomy/categories";

export function statesOf(entity: Entity): State[] {
  if (!TIMELINE_KINDS.has(entity.kind)) return [entity.json as State];
  const timeline = entity.json as Timeline;
  return [timeline.initial.state, ...(["new", "existing"] as const).flatMap((a) => replaySteps(timeline, a).steps.map((s) => s.state))];
}

function isRef(value: unknown): value is string {
  return typeof value === "string" && value !== "none";
}

function keysOf(value: unknown): string[] {
  return value !== null && typeof value === "object" ? Object.keys(value) : [];
}

function refsOf(kind: Kind, state: State): Ref[] {
  const refs: Ref[] = [];
  const add = (field: string, id: unknown, target: Kind) => {
    if (isRef(id)) refs.push({ field, id, kind: target });
  };
  switch (kind) {
    case "card": {
      add("issuer", state.issuer, "issuer");
      add("program", state.program, "program");
      add("predecessor", state.predecessor, "card");
      const offers = (state.offers ?? {}) as Record<string, { tiers: { rewards: { type: string; program?: string }[] }[] }>;
      for (const [channel, offer] of Object.entries(offers)) {
        offer.tiers.forEach((tier, i) =>
          tier.rewards.forEach((reward) => {
            if (reward.type === "points") add(`offers.${channel}.tiers[${i}].program`, reward.program, "program");
          }),
        );
      }
      break;
    }
    case "program": {
      add("operator", state.operator, "carrier");
      const bookable = state.bookable;
      if (bookable !== null && typeof bookable === "object") {
        const partners = bookable as { exclude: unknown; include: unknown };
        for (const list of ["exclude", "include"] as const) {
          for (const slug of keysOf(partners[list])) add(`bookable.${list}.${slug}`, `global/carriers/${slug}`, "carrier");
        }
      }
      break;
    }
    case "issuer":
      add("parent", state.parent, "issuer");
      break;
    case "transfer":
      add("from", state.from, "program");
      add("to", state.to, "program");
      for (const card of Array.isArray(state.requires_any_card) ? state.requires_any_card : []) add("requires_any_card", card, "card");
      for (const card of keysOf(state.ratio_by_card)) add(`ratio_by_card.${card}`, card, "card");
      break;
    case "carrier":
      add("program", state.program, "program");
      break;
    case "alliance":
      for (const slug of keysOf(state.members)) add(`members.${slug}`, `global/carriers/${slug}`, "carrier");
      break;
    case "transfer-bonus":
      add("transfer", state.transfer, "transfer");
      break;
    case "rule": {
      add("issuer", state.issuer, "issuer");
      const cardsIn = (field: string, set: unknown) => {
        const cards = (set as { cards?: unknown })?.cards;
        if (Array.isArray(cards)) cards.forEach((card, i) => add(`${field}.cards[${i}]`, card, "card"));
      };
      cardsIn("applies_to", state.applies_to);
      const params = (state.params ?? {}) as { on?: unknown; while_holding?: unknown };
      cardsIn("params.on", params.on);
      cardsIn("params.while_holding", params.while_holding);
      break;
    }
    case "categories":
    case "airports":
      break;
    case "award-chart": {
      add("program", state.program, "program");
      ((state.tables ?? []) as { carriers: unknown }[]).forEach((table, t) => {
        const listed = (table.carriers as { carriers?: unknown } | null)?.carriers;
        if (Array.isArray(listed)) listed.forEach((id, i) => add(`tables[${t}].carriers[${i}]`, id, "carrier"));
      });
      if (Array.isArray(state.dynamic_carriers)) state.dynamic_carriers.forEach((id, i) => add(`dynamic_carriers[${i}]`, id, "carrier"));
      for (const id of keysOf((state.surcharges as { by_carrier?: unknown } | null)?.by_carrier)) add(`surcharges.by_carrier.${id}`, id, "carrier");
      break;
    }
    case "hotel-chart":
      add("program", state.program, "program");
      break;
  }
  return refs;
}

export function checkIdentity(dataset: Dataset): Issue[] {
  const issues: Issue[] = [];
  for (const entity of dataset.entities.values()) {
    const json = entity.json as { id?: unknown; events?: { key: string }[] };
    if (json.id !== entity.id) {
      issues.push({ file: entity.file, message: `id "${String(json.id)}" does not match its path; expected "${entity.id}"` });
    }
    if (!TIMELINE_KINDS.has(entity.kind)) continue;
    const seen = new Set<string>();
    for (const { key } of json.events ?? []) {
      if (seen.has(key)) issues.push({ file: entity.file, message: `event key "${key}" is used more than once` });
      seen.add(key);
    }
  }
  return issues;
}

export function checkReferences(dataset: Dataset, targets: Dataset = dataset): Issue[] {
  const issues = new Map<string, Issue>();
  const report = (file: string, message: string) => issues.set(`${file}\u0000${message}`, { file, message });
  const categories = targets.entities.get(CATEGORIES_ID)?.json as { categories?: unknown } | undefined;
  const categoryIds = new Set(keysOf(categories?.categories));

  for (const entity of dataset.entities.values()) {
    for (const state of statesOf(entity)) {
      for (const ref of refsOf(entity.kind, state)) {
        const target = targets.entities.get(ref.id);
        if (!target) report(entity.file, `${ref.field} → "${ref.id}": no such ${ref.kind}`);
        else if (target.kind !== ref.kind) report(entity.file, `${ref.field} → "${ref.id}" is a ${target.kind}, expected a ${ref.kind}`);
      }
      if (entity.kind !== "card") continue;
      for (const [slug, rate] of Object.entries((state.earn ?? {}) as Record<string, { category: string }>)) {
        if (!categoryIds.has(rate.category)) report(entity.file, `earn.${slug}.category "${rate.category}" is not in ${CATEGORIES_ID}`);
      }
    }
  }
  return [...issues.values()];
}

type Dated = { accessed: string };

export function checkDates(dataset: Dataset): Issue[] {
  const issues: Issue[] = [];
  for (const entity of dataset.entities.values()) {
    const report = (message: string) => issues.push({ file: entity.file, message });
    const checkSources = (sources: Dated[] | undefined, where: string) => {
      for (const { accessed } of sources ?? []) {
        if (!isValidFullDate(accessed)) report(`${where}: source accessed "${accessed}" is not a real date`);
      }
    };
    if (TIMELINE_KINDS.has(entity.kind)) {
      const timeline = entity.json as Timeline;
      checkSources(timeline.initial.sources, "initial");
      for (const event of timeline.events) {
        checkSources(event.sources, `event "${event.key}"`);
        if (event.announced === null) continue;
        try {
          toWindow(event.announced);
        } catch {
          report(`event "${event.key}": announced "${event.announced}" is not a real date`);
        }
      }
    }
    if (entity.kind === "transfer-bonus") {
      const bonus = entity.json as { start: string; end: string; sources: Dated[] };
      checkSources(bonus.sources, "bonus");
      for (const [name, value] of [["start", bonus.start], ["end", bonus.end]]) {
        if (!isValidFullDate(value)) report(`${name} "${value}" is not a real date`);
      }
      if (isValidFullDate(bonus.start) && isValidFullDate(bonus.end) && bonus.start > bonus.end) {
        report(`ends before it starts (${bonus.start} → ${bonus.end})`);
      }
    }
  }
  return issues;
}

// routes, awardPrice and eligibility answer unknown while any entity of these kinds has no state.
const KINDS_EVERY_ANSWER_NEEDS: ReadonlySet<Kind> = new Set(["program", "transfer", "carrier", "alliance", "rule", "issuer"]);

export function checkInitialNotFuture(dataset: Dataset, today: string): Issue[] {
  const issues: Issue[] = [];
  for (const entity of dataset.entities.values()) {
    if (!KINDS_EVERY_ANSWER_NEEDS.has(entity.kind)) continue;
    const { effective } = (entity.json as Timeline).initial;
    if (toWindow(effective).end <= today) continue;
    issues.push({
      file: entity.file,
      message: `initial: effective ${JSON.stringify(effective)} ends after today (${today}): until then it has no state, so routes, award prices and eligibility answer unknown for everyone; record it once it has taken effect, or for a transfer, record it now as announced with an event that makes it active`,
    });
  }
  return issues;
}

const MIN_PLAUSIBLE_OFFER_SPEND_CENTS = 10000;
const MIN_PLAUSIBLE_ANNUAL_FEE_CENTS = 1000;

type Offers = Record<string, { tiers?: { spend?: { amount?: unknown } }[] }>;

function looksLikeDollars(amount: unknown, limit: number): amount is number {
  return typeof amount === "number" && amount > 0 && amount < limit;
}

function dollars(cents: number): string {
  return `$${Number.isInteger(cents / 100) ? cents / 100 : (cents / 100).toFixed(2)}`;
}

export function checkMoneyCents(dataset: Dataset): Issue[] {
  const issues = new Map<string, Issue>();
  for (const entity of dataset.entities.values()) {
    if (entity.kind !== "card") continue;
    const report = (label: string, cents: number) => {
      const message = `${entity.id}: ${label} ${cents} cents (${dollars(cents)}) looks like dollars, not cents`;
      issues.set(message, { file: entity.file, message });
    };
    for (const state of statesOf(entity)) {
      const fee = (state.annual_fee as { amount?: unknown } | null)?.amount;
      if (looksLikeDollars(fee, MIN_PLAUSIBLE_ANNUAL_FEE_CENTS)) report("annual fee", fee);
      for (const offer of Object.values((state.offers ?? {}) as Offers)) {
        for (const tier of offer.tiers ?? []) {
          const spend = tier.spend?.amount;
          if (looksLikeDollars(spend, MIN_PLAUSIBLE_OFFER_SPEND_CENTS)) report("offer spend", spend);
        }
      }
    }
  }
  return [...issues.values()];
}

const US_CARDS = "us/cards/";
const US_CURRENCY = "USD";

function moneyCurrencies(value: unknown, path: string[] = []): { path: string; currency: string }[] {
  if (value === null || typeof value !== "object") return [];
  const record = value as Record<string, unknown>;
  const own = "amount" in record && typeof record.currency === "string" ? [{ path: path.join("."), currency: record.currency }] : [];
  return [...own, ...Object.entries(record).flatMap(([key, child]) => moneyCurrencies(child, [...path, key]))];
}

export function checkUsCardCurrency(dataset: Dataset): Issue[] {
  const issues = new Map<string, Issue>();
  for (const entity of dataset.entities.values()) {
    if (entity.kind !== "card" || !entity.id.startsWith(US_CARDS)) continue;
    for (const state of statesOf(entity)) {
      for (const { path, currency } of moneyCurrencies(state)) {
        if (currency === US_CURRENCY) continue;
        const message = `${entity.id}: ${path} currency "${currency}" is not ${US_CURRENCY}`;
        issues.set(message, { file: entity.file, message });
      }
    }
  }
  return [...issues.values()];
}

function reachesAirline(start: string, edges: Map<string, Set<string>>, airline: Set<string>): boolean {
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length > 0) {
    const program = queue.shift() as string;
    if (airline.has(program)) return true;
    for (const next of edges.get(program) ?? []) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return false;
}

export function checkScope(dataset: Dataset): Issue[] {
  const entities = [...dataset.entities.values()];
  const airline = new Set(
    entities.filter((e) => e.kind === "program" && statesOf(e).some((s) => s.type === "airline")).map((e) => e.id),
  );
  const edges = new Map<string, Set<string>>();
  for (const transfer of entities.filter((e) => e.kind === "transfer")) {
    for (const state of statesOf(transfer)) {
      if (state.status !== "active" || typeof state.from !== "string" || typeof state.to !== "string") continue;
      if (!edges.has(state.from)) edges.set(state.from, new Set());
      edges.get(state.from)?.add(state.to);
    }
  }

  const issues: Issue[] = [];
  for (const card of entities.filter((e) => e.kind === "card")) {
    const programs = [...new Set(statesOf(card).map((s) => s.program).filter((p): p is string => typeof p === "string"))];
    if (!programs.some((p) => reachesAirline(p, edges, airline))) {
      issues.push({
        file: card.file,
        message: `program ${programs.join(", ")} cannot reach any airline program through transfers, so this card is out of scope`,
      });
    }
  }
  return issues;
}

function issuerFamilies(dataset: Dataset): Set<string> {
  const families = new Set<string>();
  for (const card of dataset.entities.values()) {
    if (card.kind !== "card") continue;
    for (const state of statesOf(card)) families.add(`${state.issuer} ${state.family}`);
  }
  return families;
}

export function checkRuleCards(dataset: Dataset): Issue[] {
  const issues: Issue[] = [];
  const families = issuerFamilies(dataset);
  for (const entity of dataset.entities.values()) {
    if (entity.kind !== "rule") continue;
    for (const state of statesOf(entity)) {
      const issuer = state.issuer as string;
      const params = (state.params ?? {}) as { on?: unknown; while_holding?: { cards?: string[]; family?: string } };
      const cards = [
        ...(((state.applies_to as { cards?: string[] }).cards ?? []).map((id) => ["applies_to", id] as const)),
        ...((params.while_holding?.cards ?? []).map((id) => ["params.while_holding", id] as const)),
      ];
      for (const [field, id] of cards) {
        const card = dataset.entities.get(id);
        const cardIssuer = card ? (stateOf(card) as { issuer?: string } | null)?.issuer : undefined;
        if (cardIssuer && cardIssuer !== issuer) {
          issues.push({ file: entity.file, message: `${entity.id}: ${field} names ${id}, a card of ${cardIssuer}, but the rule is ${issuer}'s` });
        }
      }
      const named = [
        ["applies_to.family", (state.applies_to as { family?: string }).family],
        ["params.on.family", typeof params.on === "object" && params.on !== null ? (params.on as { family?: string }).family : undefined],
        ["params.while_holding.family", params.while_holding?.family],
      ] as const;
      for (const [field, family] of named) {
        if (family !== undefined && !families.has(`${issuer} ${family}`)) {
          issues.push({ file: entity.file, message: `${entity.id}: ${field} "${family}" is not the family of any ${issuer} card` });
        }
      }
    }
  }
  return issues;
}

export function checkAirports(dataset: Dataset): Issue[] {
  const entity = dataset.entities.get(AIRPORTS_ID);
  if (!entity) return [];
  const codes = (entity.json as { airports: { iata: string }[] }).airports.map((a) => a.iata);
  const issues: Issue[] = [];
  const seen = new Set<string>();
  codes.forEach((code, i) => {
    if (seen.has(code)) issues.push({ file: entity.file, message: `airport ${code} is listed more than once` });
    seen.add(code);
    if (i > 0 && codes[i - 1] > code) issues.push({ file: entity.file, message: `airports must be sorted by code; ${code} comes after ${codes[i - 1]}` });
  });
  return issues;
}
