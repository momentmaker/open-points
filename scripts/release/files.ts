import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadDataset } from "../../src/dataset.js";
import { loadRedirects } from "../../src/redirects.js";
import { run } from "./git.js";
import { writeSqlite, type SqliteMeta } from "./sqlite.js";

export const CHANGELOG_HEADER = "# Changelog\n\nReleases of open-points. Each entry lists what changed since the previous release.\n";
export const SQLITE = "open-points.sqlite";
export const TARBALL = "open-points-build.tar.gz";
export const SUMS = "SHA256SUMS";
export const NOTES = "notes.md";

export function prependChangelog(current: string | null, notes: string): string {
  const text = current ?? CHANGELOG_HEADER;
  const first = text.search(/^## /m);
  if (first < 0) return `${text.trimEnd()}\n\n${notes}`;
  return `${text.slice(0, first)}${notes}\n${text.slice(first)}`;
}

export function hasChangelogEntry(text: string, tag: string): boolean {
  return text.split("\n").some((line) => line === `## ${tag}` || line.startsWith(`## ${tag} `));
}

export function tagMessageNotes(message: string, tag: string): string {
  const notes = message.trim();
  if (notes === "") throw new Error(`${tag} has no release notes in its message, so a retry would publish a blank Release`);
  return `${notes}\n`;
}

export function sha256sums(files: { name: string; bytes: Buffer }[]): string {
  return [...files]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map(({ name, bytes }) => `${createHash("sha256").update(bytes).digest("hex")}  ${name}\n`)
    .join("");
}

export function writeReleaseFiles(outDir: string, treeRoot: string, meta: SqliteMeta, notes: string): { notesFile: string; files: string[] } {
  const sqlite = join(outDir, SQLITE);
  const tarball = join(outDir, TARBALL);
  const sums = join(outDir, SUMS);
  const notesFile = join(outDir, NOTES);
  writeSqlite(sqlite, loadDataset(join(treeRoot, "data")).dataset, loadRedirects(treeRoot), meta);
  run("tar", ["-czf", tarball, "-C", treeRoot, "build", "feeds"], { cwd: treeRoot, env: { ...process.env, COPYFILE_DISABLE: "1" } });
  writeFileSync(sums, sha256sums([SQLITE, TARBALL].map((name) => ({ name, bytes: readFileSync(join(outDir, name)) }))));
  writeFileSync(notesFile, notes);
  return { notesFile, files: [sqlite, tarball, sums] };
}
