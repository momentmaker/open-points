import { test } from "node:test";
import assert from "node:assert/strict";
import { decideRelease, nextVersion, type ReleaseInput } from "./release-version.js";
import type { Bump, BreakingReport } from "./breaking.js";

function report(minimum: Bump): BreakingReport {
  return { previous: "0.1.0", changes: [], minimum };
}

function input(over: Partial<ReleaseInput> = {}): ReleaseInput {
  return {
    latestTag: "v0.1.0",
    packageVersion: "0.1.0",
    dataChanged: true,
    schemaChanged: false,
    codeChanged: false,
    report: report("patch"),
    trigger: { kind: "weekly" },
    ...over,
  };
}

test("nextVersion bumps each part and resets the lower ones", () => {
  assert.equal(nextVersion("0.1.0", "patch"), "0.1.1");
  assert.equal(nextVersion("0.1.4", "minor"), "0.2.0");
  assert.equal(nextVersion("0.3.2", "major"), "1.0.0");
  assert.equal(nextVersion("1.2.3", "patch"), "1.2.4");
  assert.equal(nextVersion("1.2.3", "minor"), "1.3.0");
  assert.equal(nextVersion("1.2.3", "major"), "2.0.0");
});

test("nextVersion strips a leading v", () => {
  assert.equal(nextVersion("v0.1.0", "patch"), "0.1.1");
});

test("nextVersion rejects anything but X.Y.Z", () => {
  for (const bad of ["1.2", "1.2.3-beta.1", "v1.2.3.4", "latest", "01.2.3", ""]) {
    assert.throws(() => nextVersion(bad, "patch"), /version/i, bad);
  }
});

test("weekly skips when no data changed", () => {
  const d = decideRelease(input({ dataChanged: false, report: report("none") }));
  assert.equal(d.action, "skip");
  if (d.action !== "skip") return;
  assert.match(d.reason, /v0\.1\.0/);
});

test("weekly with a data-only change releases the next patch", () => {
  assert.deepEqual(decideRelease(input()), { action: "release", version: "0.1.1", tag: "v0.1.1" });
});

test("weekly refuses and opens an issue when the schema changed", () => {
  const d = decideRelease(input({ schemaChanged: true }));
  assert.equal(d.action, "refuse");
  if (d.action !== "refuse") return;
  assert.equal(d.openIssue, true);
  assert.equal(d.reason, "The schema changed; run a manual release with the bump check-breaking reports.");
});

test("weekly refuses on a schema change even when no data changed", () => {
  const d = decideRelease(input({ schemaChanged: true, dataChanged: false, report: report("none") }));
  assert.equal(d.action, "refuse");
  if (d.action !== "refuse") return;
  assert.equal(d.openIssue, true);
});

test("weekly names the bump and the schema change when both apply", () => {
  const d = decideRelease(input({ schemaChanged: true, report: report("major"), latestTag: "v1.0.0", packageVersion: "1.0.0" }));
  assert.equal(d.action, "refuse");
  if (d.action !== "refuse") return;
  assert.match(d.reason, /needs a major release/i);
  assert.match(d.reason, /schema changed too/);
});

test("weekly refuses with a minor reason when the report needs minor", () => {
  const d = decideRelease(input({ report: report("minor") }));
  assert.equal(d.action, "refuse");
  if (d.action !== "refuse") return;
  assert.equal(d.openIssue, true);
  assert.match(d.reason, /needs a minor release/i);
});

test("weekly refusal names a major release when the report needs major", () => {
  const d = decideRelease(input({ latestTag: "v1.0.0", packageVersion: "1.0.0", report: report("major") }));
  assert.equal(d.action, "refuse");
  if (d.action !== "refuse") return;
  assert.match(d.reason, /needs a major release/i);
});

test("weekly with no tag refuses, asks for a hand-cut first release and opens no issue", () => {
  const d = decideRelease(input({ latestTag: null, packageVersion: "0.1.0" }));
  assert.deepEqual(d, { action: "refuse", reason: "No release yet; cut v0.1.0 by hand first.", openIssue: false });
});

test("weekly with no tag uses the real package version in the reason", () => {
  const d = decideRelease(input({ latestTag: null, packageVersion: "0.4.2" }));
  assert.equal(d.action, "refuse");
  if (d.action !== "refuse") return;
  assert.match(d.reason, /cut v0\.4\.2 by hand first/);
});

test("manual with no tag releases the package version as is", () => {
  const d = decideRelease(input({ latestTag: null, packageVersion: "0.1.0", trigger: { kind: "manual", bump: "patch" } }));
  assert.deepEqual(d, { action: "release", version: "0.1.0", tag: "v0.1.0" });
});

test("manual with no tag rejects an invalid package version", () => {
  assert.throws(
    () => decideRelease(input({ latestTag: null, packageVersion: "0.1", trigger: { kind: "manual", bump: "patch" } })),
    /version/i,
  );
});

test("manual releases the requested bump", () => {
  const d = decideRelease(input({ trigger: { kind: "manual", bump: "minor" }, report: report("minor") }));
  assert.deepEqual(d, { action: "release", version: "0.2.0", tag: "v0.2.0" });
});

test("manual refuses without an issue when the report needs more than the bump", () => {
  const d = decideRelease(input({ trigger: { kind: "manual", bump: "patch" }, report: report("minor") }));
  assert.equal(d.action, "refuse");
  if (d.action !== "refuse") return;
  assert.equal(d.openIssue, false);
  assert.match(d.reason, /needs a minor release/i);
});

test("manual refuses a patch bump for a 0.x breaking change", () => {
  const d = decideRelease(input({ latestTag: "v0.3.0", trigger: { kind: "manual", bump: "patch" }, report: report("minor") }));
  assert.equal(d.action, "refuse");
  if (d.action !== "refuse") return;
  assert.equal(d.openIssue, false);
  assert.match(d.reason, /needs a minor release/i);
});

test("retry works with no tag recorded", () => {
  const d = decideRelease(input({ latestTag: null, trigger: { kind: "retry", tag: "v0.1.0" } }));
  assert.deepEqual(d, { action: "retry", tag: "v0.1.0" });
});

test("manual accepts a bump above the minimum", () => {
  const d = decideRelease(input({ trigger: { kind: "manual", bump: "major" }, report: report("minor") }));
  assert.deepEqual(d, { action: "release", version: "1.0.0", tag: "v1.0.0" });
});

test("manual releases a format change with no data change", () => {
  const d = decideRelease(
    input({ dataChanged: false, schemaChanged: true, trigger: { kind: "manual", bump: "minor" }, report: report("minor") }),
  );
  assert.deepEqual(d, { action: "release", version: "0.2.0", tag: "v0.2.0" });
});

test("manual refuses when nothing changed since the tag", () => {
  const d = decideRelease(
    input({ dataChanged: false, schemaChanged: false, trigger: { kind: "manual", bump: "patch" }, report: report("none") }),
  );
  assert.deepEqual(d, { action: "refuse", reason: "Nothing changed since v0.1.0, so there is nothing to release.", openIssue: false });
});

test("manual releases a change that is only code, such as a build fix", () => {
  const d = decideRelease(
    input({ dataChanged: false, schemaChanged: false, codeChanged: true, trigger: { kind: "manual", bump: "patch" }, report: report("none") }),
  );
  assert.deepEqual(d, { action: "release", version: "0.1.1", tag: "v0.1.1" });
});

test("weekly still skips a change that is only code", () => {
  const d = decideRelease(input({ dataChanged: false, codeChanged: true, report: report("none") }));
  assert.equal(d.action, "skip");
});

test("retry always retries the given tag", () => {
  const d = decideRelease(input({ dataChanged: false, trigger: { kind: "retry", tag: "v0.1.3" } }));
  assert.deepEqual(d, { action: "retry", tag: "v0.1.3" });
});

test("retry rejects a malformed tag", () => {
  for (const bad of ["0.1.3", "v0.1", "v0.1.3-rc1", "main"]) {
    assert.throws(() => decideRelease(input({ trigger: { kind: "retry", tag: bad } })), /tag/i, bad);
  }
});
