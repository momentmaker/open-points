import { formatJson } from "./canonical.js";
import { kindOfId } from "./kinds.js";
import type { Redirects } from "./redirect-ids.js";
import type { Dataset, Entity } from "./state.js";

export interface DatasetFile {
  version: string;
  today: string;
  entities: Record<string, unknown>;
  redirects: Redirects;
}

export function datasetFromFile(file: DatasetFile): Dataset {
  const entities = new Map<string, Entity>();
  for (const [id, json] of Object.entries(file.entities)) {
    const kind = kindOfId(id);
    if (!kind) throw new Error(`dataset file: cannot tell what kind of entity "${id}" is from its path`);
    entities.set(id, { id, kind, file: `data/${id}.json`, text: formatJson(json), json });
  }
  return { entities };
}

function sortedRecord<T>(record: Readonly<Record<string, T>>): Record<string, T> {
  return Object.fromEntries(Object.keys(record).sort().map((key) => [key, record[key]]));
}

export function datasetFileText(file: DatasetFile): string {
  return `${JSON.stringify({ ...file, entities: sortedRecord(file.entities), redirects: sortedRecord(file.redirects) })}\n`;
}
