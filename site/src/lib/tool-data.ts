import { kindOfId } from "../../../src/kinds.js";
import type { Dataset, Entity } from "../../../src/state.js";

export interface RawEntity {
  id: string;
  json: unknown;
}

export function toRaw(dataset: Dataset, keep: (e: Entity) => boolean): RawEntity[] {
  return [...dataset.entities.values()]
    .filter(keep)
    .map((e) => ({ id: e.id, json: e.json }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function fromRaw(raw: RawEntity[]): Dataset {
  const entities = new Map<string, Entity>();
  for (const { id, json } of raw) {
    const kind = kindOfId(id);
    if (!kind) throw new Error(`cannot tell what kind of entity "${id}" is from its path`);
    entities.set(id, { id, kind, file: `data/${id}.json`, text: "", json });
  }
  return { entities };
}

export function toolToday(dataDate: string, local: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const visitorDay = `${local.getFullYear()}-${pad(local.getMonth() + 1)}-${pad(local.getDate())}`;
  return visitorDay > dataDate ? visitorDay : dataDate;
}
