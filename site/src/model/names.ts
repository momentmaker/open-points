import { stateOf, type Dataset, type Entity } from "../../../src/dataset.js";

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function displayName(issuerName: string, name: string): string {
  return new RegExp(`(^|\\s)${escape(issuerName)}(\\s|$|[®™℠])`).test(name) ? name : `${issuerName} ${name}`;
}

export function categoryNames(dataset: Dataset): Record<string, string> {
  const json = dataset.entities.get("global/taxonomy/categories")?.json as { categories?: Record<string, { name?: { en?: string } }> } | undefined;
  const out: Record<string, string> = {};
  for (const [slug, category] of Object.entries(json?.categories ?? {})) {
    if (typeof category.name?.en === "string") out[slug] = category.name.en;
  }
  return out;
}

type State = Record<string, any>;

export function entityOf(dataset: Dataset, id: string, from: string): Entity {
  const entity = dataset.entities.get(id);
  if (!entity) throw new Error(`${from}: "${id}" is not in the dataset`);
  return entity;
}

export function entityName(dataset: Dataset, id: string, today: string, from: string): string {
  const entity = entityOf(dataset, id, from);
  const state = (stateOf(entity, { asOf: today }) ?? stateOf(entity)) as State | null;
  const name = state?.name?.en ?? (entity.kind === "rule" ? state?.summary?.en : undefined);
  if (typeof name === "string") return name;
  if (entity.kind === "transfer") return `${entityName(dataset, state?.from, today, from)} → ${entityName(dataset, state?.to, today, from)}`;
  if (entity.kind === "award-chart") return `${entityName(dataset, state?.program, today, from)} award chart`;
  if (entity.kind === "hotel-chart") return `${entityName(dataset, state?.program, today, from)} hotel chart`;
  throw new Error(`${from}: "${id}" has no English name`);
}
