import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commands } from "./effects.js";
import { run } from "./git.js";

test("a release tag keeps the notes' markdown headings, which git's default cleanup would strip as comments", () => {
  const root = mkdtempSync(join(tmpdir(), "open-points-release-tag-"));
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: root });
  git("init", "-q");
  git("commit", "-q", "--allow-empty", "-m", "start");
  const notes = "## v0.1.0 — Dec 10, 2026\n\nData only\n\n### What changed\n\n- one\n";
  const notesFile = join(root, "notes.md");
  writeFileSync(notesFile, notes);
  const [cmd, args] = commands.tag("v0.1.0", notesFile);
  run(cmd, [...args], { cwd: root });
  const [readCmd, readArgs] = commands.tagNotes("v0.1.0");
  assert.equal(run(readCmd, [...readArgs], { cwd: root }).trimEnd(), notes.trimEnd());
});
