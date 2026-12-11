import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { buildOutputs } from "../../src/build.js";
import { loadDataset } from "../../src/dataset.js";
import { TIMELINE_KINDS } from "../../src/kinds.js";
import type { Timeline } from "../../src/replay.js";
import { event, smallWorld, tl, writeData } from "../../src/test-fixtures.js";
import { writeSqlite } from "./sqlite.js";

const CARD = "us/cards/test-bank/test-card";
const TODAY = "2026-11-30";
const META = { version: "0.2.0", dataDate: TODAY, commit: "abc123", builtAt: "2026-12-01T09:00:00Z", today: TODAY };

function tempPath(): string {
  return join(mkdtempSync(join(tmpdir(), "open-points-sqlite-")), "open-points.sqlite");
}

function worldWithEvents() {
  const world = smallWorld();
  tl(world, CARD).events = [
    event("fee-up", "2025-03-01", [{ op: "set", path: "/annual_fee", from: 95, to: 125 }], { audience: "new" }),
    event("fee-up-again", { from: "2026-06-01", to: "2026-06-30" }, [{ op: "set", path: "/annual_fee", from: 125, to: 150 }]),
  ];
  return world;
}

function open(path: string): DatabaseSync {
  return new DatabaseSync(path, { readOnly: true });
}

test("a fixture dataset round-trips: counts, one entity's current, one event's changes", () => {
  const dataset = loadDataset(writeData(worldWithEvents())).dataset;
  const path = tempPath();
  const counts = writeSqlite(path, dataset, { "us/cards/old": CARD }, META);
  const db = open(path);
  try {
    const entities = (db.prepare("SELECT COUNT(*) AS n FROM entities").get() as { n: number }).n;
    assert.equal(entities, counts.entities);
    const events = (db.prepare("SELECT COUNT(*) AS n FROM events").get() as { n: number }).n;
    assert.equal(events, counts.events);

    const row = db.prepare("SELECT * FROM entities WHERE id = ?").get(CARD) as Record<string, string>;
    assert.equal(row.kind, "card");
    assert.equal(row.country, "us");
    assert.equal(row.name, "Test Card");
    assert.equal(row.status, "active");
    assert.equal(row.current, buildOutputs(dataset, TODAY).get(`current/${CARD}.json`));
    assert.equal(row.path, `data/${CARD}.json`);

    const change = db.prepare("SELECT * FROM events WHERE entity_id = ? AND seq = 1").get(CARD) as Record<string, string>;
    assert.equal(change.effective, "2025-03-01");
    assert.equal(change.audience, "new");
    assert.deepEqual(JSON.parse(change.changes), [{ op: "set", path: "/annual_fee", from: 95, to: 125 }]);
    assert.equal(JSON.parse(change.sources).length, 1);
  } finally {
    db.close();
  }
});

test("seq 0 is the initial state, and window dates are stored as JSON text", () => {
  const dataset = loadDataset(writeData(worldWithEvents())).dataset;
  const path = tempPath();
  writeSqlite(path, dataset, {}, META);
  const db = open(path);
  try {
    const initial = db.prepare("SELECT * FROM events WHERE entity_id = ? AND seq = 0").get(CARD) as Record<string, string>;
    assert.equal(initial.effective, "2020-01-01");
    assert.equal(initial.audience, null);
    assert.equal(JSON.parse(initial.changes).annual_fee.amount, 9500);
    const windowed = db.prepare("SELECT effective FROM events WHERE entity_id = ? AND seq = 2").get(CARD) as { effective: string };
    assert.deepEqual(JSON.parse(windowed.effective), { from: "2026-06-01", to: "2026-06-30" });
  } finally {
    db.close();
  }
});

test("a partial date is stored as written", () => {
  const world = smallWorld();
  tl(world, CARD).events = [event("partial", "2016-10", [{ op: "set", path: "/annual_fee/amount", from: 9500, to: 12500 }])];
  const dataset = loadDataset(writeData(world)).dataset;
  const path = tempPath();
  writeSqlite(path, dataset, {}, META);
  const db = open(path);
  try {
    const row = db.prepare("SELECT effective FROM events WHERE entity_id = ? AND seq = 1").get(CARD) as { effective: string };
    assert.equal(row.effective, "2016-10");
  } finally {
    db.close();
  }
});

test("non-timeline entities get a row and no events", () => {
  const dataset = loadDataset(writeData(smallWorld())).dataset;
  const path = tempPath();
  writeSqlite(path, dataset, {}, META);
  const db = open(path);
  try {
    const row = db.prepare("SELECT current, path FROM entities WHERE id = 'global/taxonomy/categories'").get() as { current: string; path: string };
    assert.ok(row.current);
    assert.equal(row.path, "data/global/taxonomy/categories.json");
    const count = (db.prepare("SELECT COUNT(*) AS n FROM events WHERE entity_id = 'global/taxonomy/categories'").get() as { n: number }).n;
    assert.equal(count, 0);
  } finally {
    db.close();
  }
});

test("meta and redirects are written", () => {
  const dataset = loadDataset(writeData(smallWorld())).dataset;
  const path = tempPath();
  writeSqlite(path, dataset, { "us/cards/old": CARD }, META);
  const db = open(path);
  try {
    const meta = Object.fromEntries((db.prepare("SELECT key, value FROM meta").all() as { key: string; value: string }[]).map((r) => [r.key, r.value]));
    assert.deepEqual(meta, { version: "0.2.0", data_date: TODAY, commit: "abc123", built_at: "2026-12-01T09:00:00Z", license: "ODbL-1.0" });
    assert.deepEqual(db.prepare("SELECT old_id, new_id FROM redirects").all().map((r) => ({ ...r })), [{ old_id: "us/cards/old", new_id: CARD }]);
  } finally {
    db.close();
  }
});

test("the indexes from the spec exist", () => {
  const dataset = loadDataset(writeData(smallWorld())).dataset;
  const path = tempPath();
  writeSqlite(path, dataset, {}, META);
  const db = open(path);
  try {
    const names = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]).map((r) => r.name).sort();
    assert.deepEqual(names, ["entities_country", "entities_kind", "events_effective"]);
  } finally {
    db.close();
  }
});

test("an existing file is replaced, and no temporary file is left behind", () => {
  const dataset = loadDataset(writeData(smallWorld())).dataset;
  const path = tempPath();
  writeSqlite(path, dataset, { "us/cards/old": CARD }, META);
  writeSqlite(path, dataset, {}, META);
  const db = open(path);
  try {
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM redirects").get() as { n: number }).n, 0);
  } finally {
    db.close();
  }
  assert.deepEqual(readdirSync(join(path, "..")), ["open-points.sqlite"]);
});

test("a failed build leaves no file at the target", () => {
  const dataset = loadDataset(writeData(smallWorld())).dataset;
  const path = tempPath();
  const bad = { x: {} as unknown as string };
  assert.throws(() => writeSqlite(path, dataset, bad, META));
  assert.equal(existsSync(path), false);
  assert.deepEqual(readdirSync(join(path, "..")), []);
});

test("the real dataset: entity count, event count and one card's current match the build", () => {
  const dataDir = join(import.meta.dirname, "..", "..", "data");
  const dataset = loadDataset(dataDir).dataset;
  const today = TODAY;
  const files = buildOutputs(dataset, today);
  const index = JSON.parse(files.get("index.json")!) as { entities: { id: string }[] };
  const path = tempPath();
  const counts = writeSqlite(path, dataset, {}, { ...META, today });
  const db = open(path);
  try {
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM entities").get() as { n: number }).n, index.entities.length);
    assert.equal(counts.entities, index.entities.length);

    const expectedEvents = index.entities.reduce((sum, { id }) => {
      const entity = dataset.entities.get(id)!;
      return TIMELINE_KINDS.has(entity.kind) ? sum + (entity.json as Timeline).events.length + 1 : sum;
    }, 0);
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM events").get() as { n: number }).n, expectedEvents);
    assert.equal(counts.events, expectedEvents);

    const id = (JSON.parse(files.get("index.json")!) as { entities: { id: string; kind: string }[] }).entities.find((e) => e.kind === "card")!.id;
    const row = db.prepare("SELECT current FROM entities WHERE id = ?").get(id) as { current: string };
    assert.equal(row.current, files.get(`current/${id}.json`));
  } finally {
    db.close();
  }
});
