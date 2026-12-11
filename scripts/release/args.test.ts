import { test } from "node:test";
import assert from "node:assert/strict";
import { parseReleaseArgs } from "./args.js";

test("--bump picks a manual release of that size", () => {
  assert.deepEqual(parseReleaseArgs(["--bump", "minor"]), { dryRun: false, trigger: { kind: "manual", bump: "minor" } });
});

test("--weekly is the scheduled run", () => {
  assert.deepEqual(parseReleaseArgs(["--weekly"]), { dryRun: false, trigger: { kind: "weekly" } });
});

test("--retry names the tag to finish", () => {
  assert.deepEqual(parseReleaseArgs(["--retry", "v0.1.2"]), { dryRun: false, trigger: { kind: "retry", tag: "v0.1.2" } });
});

test("--dry-run goes with any trigger, in any order", () => {
  assert.deepEqual(parseReleaseArgs(["--dry-run", "--bump", "patch"]), { dryRun: true, trigger: { kind: "manual", bump: "patch" } });
  assert.deepEqual(parseReleaseArgs(["--weekly", "--dry-run"]), { dryRun: true, trigger: { kind: "weekly" } });
});

test("a run needs exactly one of --bump, --weekly and --retry", () => {
  assert.throws(() => parseReleaseArgs([]), /one of --bump, --weekly or --retry/);
  assert.throws(() => parseReleaseArgs(["--dry-run"]), /one of --bump, --weekly or --retry/);
  assert.throws(() => parseReleaseArgs(["--weekly", "--bump", "patch"]), /only one of --bump, --weekly or --retry/);
  assert.throws(() => parseReleaseArgs(["--retry", "v0.1.0", "--weekly"]), /only one of --bump, --weekly or --retry/);
});

test("--bump takes only patch, minor or major", () => {
  assert.throws(() => parseReleaseArgs(["--bump", "huge"]), /--bump must be patch, minor or major/);
  assert.throws(() => parseReleaseArgs(["--bump"]), /--bump must be patch, minor or major/);
});

test("--retry takes only a release tag", () => {
  assert.throws(() => parseReleaseArgs(["--retry", "0.1.0"]), /--retry needs a release tag \(vX\.Y\.Z\)/);
  assert.throws(() => parseReleaseArgs(["--retry"]), /--retry needs a release tag/);
});

test("an unknown argument is refused", () => {
  assert.throws(() => parseReleaseArgs(["--weekly", "--force"]), /unexpected argument "--force"/);
});
