import { test } from "node:test";
import assert from "node:assert/strict";
import { summaryText } from "./summary.js";

const RELEASE = { action: "release", version: "0.1.1", tag: "v0.1.1" } as const;

test("the summary puts each error under Problems, quoted line by line", () => {
  const text = summaryText({ dryRun: false, decision: RELEASE, report: "## check-breaking\n", notes: null, errors: ["git push failed:\nremote rejected"], exitCode: 1 });
  assert.match(text, /\*\*Exit:\*\* 1\n\n### Problems\n\n> git push failed:\n> remote rejected\n/);
});

test("the summary has no Problems section when nothing went wrong", () => {
  const text = summaryText({ dryRun: true, decision: RELEASE, report: "## check-breaking\n", notes: "## v0.1.1 — Dec 10, 2026\n", errors: [], exitCode: 0 });
  assert.ok(!text.includes("Problems"), text);
  assert.match(text, /^## Release \(dry run\)\n/);
  assert.match(text, /\*\*Decision:\*\* release v0\.1\.1/);
  assert.match(text, /### Notes\n\n### v0\.1\.1/);
  assert.match(text, /### check-breaking/);
});
