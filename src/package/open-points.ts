import { awardPrice, type AwardQuote, type AwardRequest } from "../awards.js";
import { datasetFromFile, type DatasetFile } from "../dataset-file.js";
import { localToday, realDate } from "../dates.js";
import { TIMELINE_KINDS, type Kind } from "../kinds.js";
import { resolveId, type Redirects } from "../redirect-ids.js";
import { asOf as replayAsOf, isVerifiedAsOf, type Audience, type Timeline } from "../replay.js";
import { routes, type Route } from "../routes.js";
import { eligibility, type Eligibility, type HistoryEntry } from "../rules.js";
import { stateOf, type Dataset } from "../state.js";
import type {
  AllianceState,
  Airports,
  AwardChartState,
  CardState,
  CarrierState,
  Categories,
  HotelChartState,
  IssuerState,
  ProgramState,
  RuleState,
  TransferBonus,
  TransferState,
} from "../types/schema.js";
import type { DatedEvent, EventKind } from "../../site/src/model/events.js";
import { entityName } from "../../site/src/model/names.js";
import { changeItems } from "./changes.js";
import { searchEntities } from "./search.js";

export interface StateByKind {
  card: CardState;
  program: ProgramState;
  issuer: IssuerState;
  transfer: TransferState;
  carrier: CarrierState;
  alliance: AllianceState;
  rule: RuleState;
  "award-chart": AwardChartState;
  "hotel-chart": HotelChartState;
  "transfer-bonus": TransferBonus;
  categories: Categories;
  airports: Airports;
}

export interface Found<S> {
  id: string;
  movedFrom?: string;
  kind: Kind;
  state: S | null;
  uncertain: string[];
  verified: boolean;
  asOf: string;
  audience: Audience;
}

export type AnyFound = { [K in Kind]: Found<StateByKind[K]> & { kind: K } }[Kind];

export interface ChangeItem {
  date: string;
  id: string;
  name: string;
  kind: EventKind;
  audience: DatedEvent["audience"];
  text: string;
  url: string;
}

export interface SearchResult {
  id: string;
  kind: Kind;
  name: string;
}

export type ListableKind = Exclude<Kind, "categories" | "airports" | "transfer-bonus">;

export const UNNAMED_KINDS: ReadonlySet<string> = new Set(["categories", "airports", "transfer-bonus"]);

export interface OpenPoints {
  readonly version: string;
  readonly asOfDate: string;
  readonly audience: Audience;
  asOf(date: string, opts?: { audience?: Audience }): OpenPoints;
  entity(id: string): AnyFound | null;
  card(id: string): Found<CardState> | null;
  program(id: string): Found<ProgramState> | null;
  list(kind: ListableKind): Array<{ id: string; name: string }>;
  routes(fromProgram: string, toCarrier: string, opts?: { holding?: string[]; maxHops?: number }): Route[] | null;
  awardPrice(request: AwardRequest): AwardQuote | null;
  eligibility(card: string, history: HistoryEntry[]): Eligibility | null;
  search(text: string, opts?: { limit?: number }): SearchResult[];
  changes(opts?: { since?: string; limit?: number }): ChangeItem[];
}

interface Data {
  version: string;
  dataset: Dataset;
  redirects: Redirects;
}

function knownAudience(audience: string): Audience {
  if (audience !== "new" && audience !== "existing") throw new Error(`audience must be "new" or "existing", got "${audience}"`);
  return audience;
}

function positiveLimit(limit: number | undefined): number | undefined {
  if (limit !== undefined && !(Number.isInteger(limit) && limit > 0)) throw new Error(`limit must be a positive whole number, got ${limit}`);
  return limit;
}

function listed(dataset: Dataset, kind: ListableKind, date: string): Array<{ id: string; name: string }> {
  if (UNNAMED_KINDS.has(kind)) throw new Error(`list() has no names for "${kind}"`);
  return [...dataset.entities.values()]
    .filter((entity) => entity.kind === kind)
    .map((entity) => entity.id)
    .sort()
    .map((id) => ({ id, name: entityName(dataset, id, date, id) }));
}

const withArticle = (kind: Kind) => (/^[aeiou]/.test(kind) ? `an ${kind}` : `a ${kind}`);

function find(data: Data, asked: string, date: string, audience: Audience): AnyFound | null {
  const id = resolveId(data.redirects, asked);
  const entity = data.dataset.entities.get(id);
  if (!entity) return null;
  const head = { id, ...(id === asked ? {} : { movedFrom: asked }), kind: entity.kind };
  const tail = { asOf: date, audience };
  if (!TIMELINE_KINDS.has(entity.kind)) {
    return { ...head, state: structuredClone(entity.json), uncertain: [], verified: false, ...tail } as AnyFound;
  }
  const timeline = entity.json as Timeline;
  const { state, uncertain, errors } = replayAsOf(timeline, date, audience);
  if (errors.length > 0) throw new Error(`${id}: ${errors[0].message}`);
  const verified = state !== null && isVerifiedAsOf(timeline, date, audience);
  return { ...head, state, uncertain, verified, ...tail } as AnyFound;
}

function ofKind<K extends Kind>(found: AnyFound | null, asked: string, kind: K): Found<StateByKind[K]> | null {
  if (found && found.kind !== kind) throw new Error(`${asked} is ${withArticle(found.kind)}, not ${withArticle(kind)}`);
  return found as Found<StateByKind[K]> | null;
}

function resolvedHistory(redirects: Redirects, history: HistoryEntry[]): HistoryEntry[] {
  return history.map((entry) =>
    typeof entry.card === "string"
      ? { ...entry, card: resolveId(redirects, entry.card) }
      : { ...entry, card: { ...entry.card, issuer: resolveId(redirects, entry.card.issuer) } },
  );
}

const slugOf = (id: string) => id.slice(id.lastIndexOf("/") + 1);

// A tool's answer is only as good as the states it reads: when one of them isn't recorded on the
// date, the tool would answer as if that entity didn't exist, so the view answers unknown instead.
function recordedOn(dataset: Dataset, date: string) {
  const hasState = (id: string) => {
    const entity = dataset.entities.get(id);
    return entity === undefined || stateOf(entity, { asOf: date }) !== null;
  };
  const byKind = new Map<Kind, boolean>();
  const allOf = (...kinds: Kind[]) =>
    kinds.every((kind) => {
      if (!byKind.has(kind)) byKind.set(kind, [...dataset.entities.values()].every((e) => e.kind !== kind || hasState(e.id)));
      return byKind.get(kind)!;
    });
  return { hasState, allOf };
}

const known = <T>(answer: T, recorded: boolean): T | null => (recorded ? structuredClone(answer) : null);

function view(data: Data, date: string, audience: Audience): OpenPoints {
  const { dataset, redirects } = data;
  const resolve = (id: string) => resolveId(redirects, id);
  const at = { asOf: date };
  const recorded = recordedOn(dataset, date);
  return {
    version: data.version,
    asOfDate: date,
    audience,
    asOf: (next, opts = {}) => view(data, realDate(next), knownAudience(opts.audience ?? audience)),
    entity: (id) => find(data, id, date, audience),
    card: (id) => ofKind(find(data, id, date, audience), id, "card"),
    program: (id) => ofKind(find(data, id, date, audience), id, "program"),
    list: (kind) => listed(dataset, kind, date),
    routes: (fromProgram, toCarrier, opts = {}) => {
      const found = routes(dataset, resolve(fromProgram), resolve(toCarrier), { ...opts, holding: opts.holding?.map(resolve), ...at });
      return known(found, recorded.allOf("program", "transfer", "carrier", "alliance"));
    },
    awardPrice: (request) => {
      const [program, carrier] = [resolve(request.program), resolve(request.carrier)];
      const quote = awardPrice(dataset, { ...request, program, carrier }, at);
      const needed = [program, carrier, `global/award-charts/${slugOf(program)}`];
      return known(quote, needed.every(recorded.hasState) && recorded.allOf("alliance"));
    },
    eligibility: (card, history) => {
      const [target, entries] = [resolve(card), resolvedHistory(redirects, history)];
      const result = eligibility(dataset, target, entries, at);
      const cards = entries.flatMap((entry) => (typeof entry.card === "string" ? [entry.card] : []));
      return known(result, [target, ...cards].every(recorded.hasState) && recorded.allOf("rule", "issuer"));
    },
    search: (text, opts = {}) => searchEntities(dataset, date, text, positiveLimit(opts.limit) ?? 10),
    changes: (opts = {}) => changeItems(dataset, date, { ...opts, limit: positiveLimit(opts.limit) }),
  };
}

export function createOpenPoints(file: DatasetFile, opts: { asOf?: string; audience?: Audience; today?: () => string } = {}): OpenPoints {
  const today = opts.today ?? (() => localToday());
  const data = { version: file.version, dataset: datasetFromFile(file), redirects: file.redirects };
  return view(data, realDate(opts.asOf ?? today()), knownAudience(opts.audience ?? "new"));
}
