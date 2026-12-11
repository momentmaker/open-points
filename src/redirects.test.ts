import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadRedirects, redirectIssues, resolveId } from "./redirects.js";

const OLD = "global/programs/old-miles";
const NEW = "global/programs/new-miles";
const OTHER = "global/programs/other-miles";
const IDS = new Set([NEW, OTHER]);

function rootWith(text: string): string {
  const root = mkdtempSync(join(tmpdir(), "open-points-redirects-"));
  writeFileSync(join(root, "redirects.json"), text);
  return root;
}

test("an empty file has no issues", () => {
  assert.deepEqual(redirectIssues({}, IDS), []);
});

test("a valid redirect has no issues", () => {
  assert.deepEqual(redirectIssues({ [OLD]: NEW }, IDS), []);
});

test("a missing target is reported", () => {
  assert.match(redirectIssues({ [OLD]: "global/programs/nowhere" }, IDS).join("\n"), /target "global\/programs\/nowhere" is not an existing entity id/);
});

test("an old id that still exists is reported", () => {
  assert.match(redirectIssues({ [NEW]: OTHER }, IDS).join("\n"), new RegExp(`"${NEW}" still exists`));
});

test("a chain is reported", () => {
  const ids = new Set(["global/programs/c-miles"]);
  const issues = redirectIssues({ "global/programs/a-miles": "global/programs/b-miles", "global/programs/b-miles": "global/programs/c-miles" }, ids);
  assert.match(issues.join("\n"), /chain/);
});

test("a loop is reported", () => {
  assert.match(redirectIssues({ [OLD]: OLD }, IDS).join("\n"), /chain/);
});

test("an id that is not an entity id is reported", () => {
  assert.match(redirectIssues({ "not-an-id": NEW }, IDS).join("\n"), /"not-an-id" is not an entity id/);
});

test("a target that is not an entity id is reported", () => {
  assert.match(redirectIssues({ [OLD]: "nope" }, IDS).join("\n"), /"nope" is not an entity id/);
});

test("unsorted keys are reported", () => {
  const issues = redirectIssues({ "global/programs/z-miles": NEW, "global/programs/a-miles": OTHER }, IDS);
  assert.deepEqual(issues, ["keys are not sorted"]);
});

test("loadRedirects reads the file at the root", () => {
  assert.deepEqual(loadRedirects(rootWith(`{ "${OLD}": "${NEW}" }\n`)), { [OLD]: NEW });
});

test("invalid JSON names the file", () => {
  assert.throws(() => loadRedirects(rootWith("{")), /redirects\.json/);
});

test("a non-string value names the file", () => {
  assert.throws(() => loadRedirects(rootWith(`{ "${OLD}": 3 }`)), /redirects\.json/);
});

test("a non-object file names the file", () => {
  assert.throws(() => loadRedirects(rootWith("[]")), /redirects\.json/);
});

test("resolveId follows a redirect", () => {
  assert.equal(resolveId({ [OLD]: NEW }, OLD), NEW);
});

test("resolveId leaves any other id unchanged", () => {
  assert.equal(resolveId({ [OLD]: NEW }, OTHER), OTHER);
});

test("resolveId ignores inherited object keys", () => {
  assert.equal(resolveId({}, "constructor"), "constructor");
});
