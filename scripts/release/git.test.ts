import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { treeFrom, type Tree } from "../../src/breaking.js";
import { changedEntityIds, changedPaths, classifyPaths, latestTag, run, treeAt, utcDate } from "./git.js";

test("a change under data/ is a data change and nothing else", () => {
  assert.deepEqual(classifyPaths(["data/us/cards/chase/sapphire.json"]), { dataChanged: true, schemaChanged: false });
});

test("a change to redirects.json is a data change, since it ships in the SQLite file", () => {
  assert.deepEqual(classifyPaths(["redirects.json"]), { dataChanged: true, schemaChanged: false });
});

test("a change under schema/ is a schema change", () => {
  assert.deepEqual(classifyPaths(["schema/card.schema.json"]), { dataChanged: false, schemaChanged: true });
});

test("a change to src/kinds.ts is a schema change", () => {
  assert.deepEqual(classifyPaths(["src/kinds.ts"]), { dataChanged: false, schemaChanged: true });
});

test("build/, package.json and code outside data/ and schema/ change neither", () => {
  assert.deepEqual(classifyPaths(["build/index.json", "package.json", "src/replay.ts", "site/src/pages/index.astro", "feeds/changes.xml"]), {
    dataChanged: false,
    schemaChanged: false,
  });
});

test("a path that only starts like data/ is not a data change", () => {
  assert.deepEqual(classifyPaths(["database.md", "schemas.md"]), { dataChanged: false, schemaChanged: false });
});

function tree(files: Record<string, string>): Tree {
  return treeFrom({ schemas: {}, kinds: null, redirects: null, dataFiles: new Map(Object.entries(files)) });
}

test("changed entity ids are the edited and the added ones, sorted, never the removed ones", () => {
  const before = tree({ "data/us/a.json": "1", "data/us/b.json": "2", "data/us/gone.json": "3" });
  const after = tree({ "data/us/a.json": "1", "data/us/b.json": "22", "data/us/new.json": "4" });
  assert.deepEqual(changedEntityIds(before, after), ["us/b", "us/new"]);
});

test("with no previous release every entity counts as changed", () => {
  assert.deepEqual(changedEntityIds(null, tree({ "data/us/b.json": "2", "data/us/a.json": "1" })), ["us/a", "us/b"]);
});

test("utcDate turns a committer date with an offset into the UTC calendar date", () => {
  assert.equal(utcDate("2026-12-10T01:30:00+09:00"), "2026-12-09");
  assert.equal(utcDate("2026-12-09T23:30:00-05:00"), "2026-12-10");
  assert.equal(utcDate("2026-12-10T09:00:00Z"), "2026-12-10");
});

test("utcDate refuses text that is not a date", () => {
  assert.throws(() => utcDate("yesterday"), /not a date/);
});

test("run returns stdout and names the command and its stderr when it fails", () => {
  assert.equal(run("node", ["-e", "process.stdout.write('ok')"], { cwd: tmpdir() }), "ok");
  assert.throws(() => run("node", ["-e", "process.stderr.write('boom'); process.exit(3)"], { cwd: tmpdir() }), (e: Error) => {
    assert.match(e.message, /node -e/);
    assert.match(e.message, /boom/);
    return true;
  });
});

const BOT = ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "-c", "tag.gpgSign=false"];

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", [...BOT, ...args], { cwd, encoding: "utf-8" }).trim();
}

function write(root: string, path: string, content: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

function repoWithRelease(): string {
  const root = mkdtempSync(join(tmpdir(), "open-points-release-git-"));
  git(root, "init", "-q", "-b", "main");
  write(root, "data/us/a.json", "{}\n");
  write(root, "schema/a.schema.json", "{}\n");
  write(root, "src/kinds.ts", 'export type Kind = "card";\nexport const KIND_BY_FOLDER = { cards: "card" };\n');
  git(root, "add", ".");
  git(root, "commit", "-q", "-m", "start");
  git(root, "checkout", "-q", "--detach");
  write(root, "build/index.json", "{}\n");
  write(root, "package.json", "{\"version\":\"0.1.0\"}\n");
  git(root, "add", "-f", "build", "package.json");
  git(root, "commit", "-q", "-m", "release v0.1.0");
  git(root, "tag", "-a", "v0.1.0", "-m", "notes");
  git(root, "checkout", "-q", "main");
  write(root, "data/us/b.json", "{}\n");
  git(root, "add", ".");
  git(root, "commit", "-q", "-m", "add b");
  return root;
}

test("changedPaths diffs HEAD against the commit the release was cut from, so the release's build/ never counts", () => {
  const root = repoWithRelease();
  assert.equal(latestTag(root), "v0.1.0");
  assert.deepEqual(changedPaths(root, "v0.1.0"), ["data/us/b.json"]);
});

test("treeAt reads a ref from git and the working tree when the ref is null", () => {
  const root = repoWithRelease();
  write(root, "data/us/c.json", "{}\n");
  assert.deepEqual([...treeAt(root, "v0.1.0^").ids].sort(), ["us/a"]);
  assert.deepEqual([...treeAt(root, "HEAD").ids].sort(), ["us/a", "us/b"]);
  assert.deepEqual([...treeAt(root, null).ids].sort(), ["us/a", "us/b", "us/c"]);
});
