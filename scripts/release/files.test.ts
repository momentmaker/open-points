import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { CHANGELOG_HEADER, hasChangelogEntry, prependChangelog, sha256sums, tagMessageNotes } from "./files.js";

const NOTES = "## v0.1.1 — Dec 14, 2026\n\nData only\n";
const OLDER = "## v0.1.0 — Dec 10, 2026\n\nData only\n";

test("the first entry goes under the header and the intro", () => {
  assert.equal(prependChangelog(CHANGELOG_HEADER, OLDER), `${CHANGELOG_HEADER}\n${OLDER}`);
});

test("a new entry goes above the newest one", () => {
  const before = `${CHANGELOG_HEADER}\n${OLDER}`;
  assert.equal(prependChangelog(before, NOTES), `${CHANGELOG_HEADER}\n${NOTES}\n${OLDER}`);
});

test("a missing CHANGELOG.md starts from the header", () => {
  assert.equal(prependChangelog(null, OLDER), `${CHANGELOG_HEADER}\n${OLDER}`);
});

test("the header starts with # Changelog and one line of intro", () => {
  assert.match(CHANGELOG_HEADER, /^# Changelog\n\nReleases of open-points\. Each entry lists what changed since the previous release\.\n$/);
});

test("SHA256SUMS lists each file's sha256 and name in shasum's format, sorted by name", () => {
  const sums = sha256sums([
    { name: "open-points.sqlite", bytes: Buffer.from("db") },
    { name: "open-points-build.tar.gz", bytes: Buffer.from("tar") },
  ]);
  const hex = (s: string) => createHash("sha256").update(s).digest("hex");
  assert.equal(sums, `${hex("tar")}  open-points-build.tar.gz\n${hex("db")}  open-points.sqlite\n`);
});

test("notes read back from a tag keep their text and end with one newline", () => {
  assert.equal(tagMessageNotes("## v0.1.0 — Dec 10, 2026\n\nData only\n\n", "v0.1.0"), "## v0.1.0 — Dec 10, 2026\n\nData only\n");
});

test("a tag with no notes in its message is refused rather than published blank", () => {
  assert.throws(() => tagMessageNotes("\n", "v0.1.0"), /v0\.1\.0 has no release notes in its message/);
});

test("a changelog has a tag's entry only when a ## heading starts with that exact tag", () => {
  const text = `${CHANGELOG_HEADER}\n## v0.1.10 — Dec 20, 2026\n\nMentions v0.1.1 in passing.\n\n## v0.1.2 — Dec 13, 2026\n`;
  assert.equal(hasChangelogEntry(text, "v0.1.2"), true);
  assert.equal(hasChangelogEntry(text, "v0.1.10"), true);
  assert.equal(hasChangelogEntry(text, "v0.1.1"), false);
  assert.equal(hasChangelogEntry(CHANGELOG_HEADER, "v0.1.2"), false);
});
