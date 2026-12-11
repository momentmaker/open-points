import { renameSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { buildOutputs } from "../../src/build.js";
import type { Dataset } from "../../src/dataset.js";
import { TIMELINE_KINDS } from "../../src/kinds.js";
import type { Redirects } from "../../src/redirects.js";
import type { Timeline } from "../../src/replay.js";

export interface SqliteMeta {
  version: string;
  dataDate: string;
  commit: string;
  builtAt: string;
  today: string;
}

interface IndexEntry {
  id: string;
  kind: string;
  country: string;
  name: string | null;
  status: string | null;
}

const SCHEMA = `
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE entities (id TEXT PRIMARY KEY, kind TEXT, country TEXT, name TEXT, status TEXT, path TEXT, current TEXT);
CREATE TABLE events (
  entity_id TEXT, seq INTEGER, effective TEXT, audience TEXT, changes TEXT, sources TEXT,
  PRIMARY KEY (entity_id, seq)
);
CREATE TABLE redirects (old_id TEXT PRIMARY KEY, new_id TEXT);
CREATE INDEX entities_kind ON entities(kind);
CREATE INDEX entities_country ON entities(country);
CREATE INDEX events_effective ON events(effective);
`;

function dateText(effective: unknown): string {
  return typeof effective === "string" ? effective : JSON.stringify(effective);
}

function closeQuietly(db: DatabaseSync): void {
  try {
    db.close();
  } catch {
    return;
  }
}

export function writeSqlite(
  path: string,
  dataset: Dataset,
  redirects: Redirects,
  meta: SqliteMeta,
): { entities: number; events: number } {
  const files = buildOutputs(dataset, meta.today);
  const index = (JSON.parse(files.get("index.json")!) as { entities: IndexEntry[] }).entities;
  const tempPath = `${path}.tmp`;
  rmSync(tempPath, { force: true });

  const db = new DatabaseSync(tempPath);
  let entities = 0;
  let events = 0;
  try {
    db.exec(SCHEMA);
    db.exec("BEGIN");
    const putMeta = db.prepare("INSERT INTO meta (key, value) VALUES (?, ?)");
    const putEntity = db.prepare("INSERT INTO entities (id, kind, country, name, status, path, current) VALUES (?, ?, ?, ?, ?, ?, ?)");
    const putEvent = db.prepare("INSERT INTO events (entity_id, seq, effective, audience, changes, sources) VALUES (?, ?, ?, ?, ?, ?)");
    const putRedirect = db.prepare("INSERT INTO redirects (old_id, new_id) VALUES (?, ?)");

    putMeta.run("version", meta.version);
    putMeta.run("data_date", meta.dataDate);
    putMeta.run("commit", meta.commit);
    putMeta.run("built_at", meta.builtAt);
    putMeta.run("license", "ODbL-1.0");

    for (const entry of index) {
      const entity = dataset.entities.get(entry.id)!;
      const currentPath = `current/${entry.id}.json`;
      putEntity.run(entry.id, entry.kind, entry.country, entry.name, entry.status, entity.file, files.get(currentPath)!);
      entities++;
      if (!TIMELINE_KINDS.has(entity.kind)) continue;

      const timeline = entity.json as Timeline;
      const { initial } = timeline;
      putEvent.run(entry.id, 0, dateText(initial.effective), null, JSON.stringify(initial.state), JSON.stringify(initial.sources));
      events++;
      timeline.events.forEach((event, i) => {
        putEvent.run(entry.id, i + 1, dateText(event.effective), event.audience, JSON.stringify(event.changes), JSON.stringify(event.sources));
        events++;
      });
    }

    for (const [oldId, newId] of Object.entries(redirects)) putRedirect.run(oldId, newId);
    db.exec("COMMIT");
    db.close();
    renameSync(tempPath, path);
  } catch (error) {
    closeQuietly(db);
    rmSync(tempPath, { force: true });
    throw error;
  }
  return { entities, events };
}
