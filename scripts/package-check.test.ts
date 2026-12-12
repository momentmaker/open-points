import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { MAX_UNPACKED_BYTES, REQUIRED, packageProblems } from "./package-check.js";

const complete = () => [
  ...REQUIRED.map((path) => ({ path, size: 100 })),
  { path: "data/us/cards/chase/sapphire-reserve.json", size: 100 },
  { path: "schema/card.schema.json", size: 100 },
];

test("a complete list has no problems", () => {
  assert.deepEqual(packageProblems(complete()), []);
});

test("a missing required file is named", () => {
  const files = complete().filter((f) => f.path !== "dist/src/package/cli.js");
  const problems = packageProblems(files);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /dist\/src\/package\/cli\.js/);
});

test("a missing data or schema file is named", () => {
  const files = complete().filter((f) => !f.path.startsWith("data/") && !f.path.startsWith("schema/"));
  const text = packageProblems(files).join("\n");
  assert.match(text, /data\//);
  assert.match(text, /schema\//);
});

test("scripts/ is forbidden", () => {
  const problems = packageProblems([...complete(), { path: "scripts/release.ts", size: 10 }]);
  assert.match(problems.join("\n"), /scripts\/release\.ts/);
});

test(".env is forbidden", () => {
  const problems = packageProblems([...complete(), { path: ".env", size: 10 }]);
  assert.match(problems.join("\n"), /\.env/);
});

test("dist/site/src/model/names.js is allowed", () => {
  assert.deepEqual(packageProblems([...complete(), { path: "dist/site/src/model/names.js", size: 10 }]), []);
});

test("site/src/model/names.ts is forbidden", () => {
  const problems = packageProblems([...complete(), { path: "site/src/model/names.ts", size: 10 }]);
  assert.match(problems.join("\n"), /site\/src\/model\/names\.ts/);
});

test("src/ outside dist/ is forbidden", () => {
  const problems = packageProblems([...complete(), { path: "src/package/node.ts", size: 10 }]);
  assert.match(problems.join("\n"), /src\/package\/node\.ts/);
});

test("over the size cap names the largest folders", () => {
  const problems = packageProblems([...complete(), { path: "data/big/huge.json", size: MAX_UNPACKED_BYTES }]);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /unpacked/);
  assert.match(problems[0], /data/);
});

test("a package without CHANGELOG.md is missing a required file", () => {
  const problems = packageProblems(complete().filter((f) => f.path !== "CHANGELOG.md"));
  assert.deepEqual(problems, ["missing required file: CHANGELOG.md"]);
});

test("package.json ships CHANGELOG.md, which npm no longer adds on its own", () => {
  const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf-8")) as { files: string[] };
  assert.ok(manifest.files.includes("CHANGELOG.md"));
});

test("a package without feeds/changes.json is missing a required file", () => {
  const problems = packageProblems(complete().filter((f) => f.path !== "feeds/changes.json"));
  assert.deepEqual(problems, ["missing required file: feeds/changes.json"]);
});

test("feeds/ ships only changes.json", () => {
  const problems = packageProblems([...complete(), { path: "feeds/changes.atom", size: 100 }]);
  assert.deepEqual(problems, ["forbidden file in the package: feeds/changes.atom"]);
});

test("package.json ships feeds/changes.json, which iexj reads for its change list", () => {
  const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf-8")) as { files: string[] };
  assert.ok(manifest.files.includes("feeds/changes.json"));
});
