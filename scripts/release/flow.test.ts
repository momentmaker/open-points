import { test } from "node:test";
import assert from "node:assert/strict";
import type { ReleaseDecision, Trigger } from "../../src/release-version.js";
import { dryRunEffects } from "./effects.js";
import { issueBody, runFlow, ISSUE_TITLE, type Effects, type Prepared, type ReleaseState } from "./flow.js";

interface FakeOptions {
  tagExists?: boolean;
  release?: ReleaseState | null;
  prExists?: boolean;
  failOn?: keyof Effects;
}

const OUTWARD: ReadonlySet<keyof Effects> = new Set([
  "tagRelease",
  "pushTag",
  "releaseState",
  "createRelease",
  "uploadReleaseFiles",
  "publishRelease",
  "changelogPrExists",
  "openChangelogPr",
  "closeReleaseIssue",
  "updateReleaseIssue",
  "runSiteWorkflow",
]);

const FILES = ["/tmp/out/open-points.sqlite", "/tmp/out/open-points-build.tar.gz", "/tmp/out/SHA256SUMS"];

function fake(options: FakeOptions = {}): { fx: Effects; calls: string[]; uploads: string[][] } {
  const calls: string[] = [];
  const uploads: string[][] = [];
  const prepared = (tag: string): Prepared => ({ tag, version: tag.slice(1), notes: `## ${tag}\n`, notesFile: "/tmp/out/notes.md", files: FILES });
  const call = <T>(name: keyof Effects, value: T): T => {
    calls.push(name);
    if (options.failOn === name) throw new Error(`${name} failed`);
    return value;
  };
  const fx: Effects = {
    tagExists: () => call("tagExists", options.tagExists ?? false),
    prepareRelease: (tag) => call("prepareRelease", prepared(tag)),
    prepareRetry: (tag) => call("prepareRetry", prepared(tag)),
    tagRelease: () => call("tagRelease", undefined),
    pushTag: () => call("pushTag", undefined),
    abandon: () => call("abandon", undefined),
    releaseState: () => call("releaseState", options.release ?? null),
    createRelease: () => call("createRelease", undefined),
    uploadReleaseFiles: (_tag, files) => {
      uploads.push(files);
      return call("uploadReleaseFiles", undefined);
    },
    publishRelease: () => call("publishRelease", undefined),
    changelogPrExists: () => call("changelogPrExists", options.prExists ?? false),
    openChangelogPr: () => call("openChangelogPr", undefined),
    closeReleaseIssue: () => call("closeReleaseIssue", undefined),
    updateReleaseIssue: () => call("updateReleaseIssue", undefined),
    runSiteWorkflow: () => call("runSiteWorkflow", undefined),
    cleanUp: () => call("cleanUp", undefined),
  };
  return { fx, calls, uploads };
}

const RELEASE: ReleaseDecision = { action: "release", version: "0.1.1", tag: "v0.1.1" };
const RETRY: ReleaseDecision = { action: "retry", tag: "v0.1.1" };

const WEEKLY: Trigger = { kind: "weekly" };
const MANUAL: Trigger = { kind: "manual", bump: "patch" };

function flow(decision: ReleaseDecision, fx: Effects, trigger: Trigger = decision.action === "retry" ? { kind: "retry", tag: decision.tag } : MANUAL): { code: number; log: string[] } {
  const log: string[] = [];
  const code = runFlow({ decision, trigger, issueBody: "body" }, fx, (line) => log.push(line));
  return { code, log };
}

test("a weekly skip makes no calls and exits 0", () => {
  const { fx, calls } = fake();
  const { code, log } = flow({ action: "skip", reason: "No data changed since v0.1.0." }, fx, WEEKLY);
  assert.equal(code, 0);
  assert.deepEqual(calls, []);
  assert.match(log.join("\n"), /No data changed/);
});

test("a weekly refusal opens or updates the release issue and nothing else, and exits 0", () => {
  const { fx, calls } = fake();
  const { code } = flow({ action: "refuse", reason: "Needs a minor release.", openIssue: true }, fx, WEEKLY);
  assert.equal(code, 0);
  assert.deepEqual(calls, ["updateReleaseIssue"]);
});

test("a manual refusal touches no issue and exits 1, so the run shows as failed", () => {
  const { fx, calls } = fake();
  const { code } = flow({ action: "refuse", reason: "Needs a minor release.", openIssue: false }, fx, MANUAL);
  assert.equal(code, 1);
  assert.deepEqual(calls, []);
});

test("a weekly refusal before the first release opens no issue and exits 0", () => {
  const { fx, calls } = fake();
  const { code } = flow({ action: "refuse", reason: "No release yet; cut v0.1.0 by hand first.", openIssue: false }, fx, WEEKLY);
  assert.equal(code, 0);
  assert.deepEqual(calls, []);
});

test("a release tags, pushes, publishes, opens the changelog PR, closes the issue and rebuilds the site, in that order", () => {
  const { fx, calls } = fake();
  const { code } = flow(RELEASE, fx);
  assert.equal(code, 0);
  assert.deepEqual(
    calls.filter((c) => !["tagExists", "releaseState", "changelogPrExists"].includes(c)),
    ["prepareRelease", "tagRelease", "pushTag", "createRelease", "openChangelogPr", "closeReleaseIssue", "runSiteWorkflow", "cleanUp"],
  );
});

test("an existing tag on a normal run stops before any effect", () => {
  const { fx, calls } = fake({ tagExists: true });
  const { code, log } = flow(RELEASE, fx);
  assert.equal(code, 1);
  assert.deepEqual(calls, ["tagExists"]);
  assert.match(log.join("\n"), /v0\.1\.1 already exists/);
});

for (const failOn of ["prepareRelease", "tagRelease", "pushTag"] as const) {
  test(`a failure in ${failOn} abandons the local tag and pushes nothing`, () => {
    const { fx, calls } = fake({ failOn });
    const { code, log } = flow(RELEASE, fx);
    assert.equal(code, 1);
    assert.ok(calls.includes("abandon"), calls.join(", "));
    assert.ok(!calls.includes("createRelease"));
    if (failOn !== "pushTag") assert.ok(!calls.includes("pushTag"));
    assert.doesNotMatch(log.join("\n"), /--retry/);
  });
}

test("a failure after the push keeps the tag and names the retry command", () => {
  const { fx, calls } = fake({ failOn: "openChangelogPr" });
  const { code, log } = flow(RELEASE, fx);
  assert.equal(code, 1);
  assert.ok(!calls.includes("abandon"));
  assert.ok(calls.includes("cleanUp"));
  assert.match(log.join("\n"), /retry=v0\.1\.1/);
  assert.match(log.join("\n"), /npm run release -- --retry v0\.1\.1/);
});

test("a retry for an existing tag skips tagging and finishes what is missing", () => {
  const { fx, calls } = fake({ tagExists: true, release: { isDraft: false, assets: ["open-points.sqlite", "open-points-build.tar.gz", "SHA256SUMS"] } });
  const { code } = flow(RETRY, fx);
  assert.equal(code, 0);
  assert.ok(!calls.includes("tagRelease"));
  assert.ok(!calls.includes("pushTag"));
  assert.ok(!calls.includes("createRelease"));
  assert.deepEqual(
    calls.filter((c) => ["prepareRetry", "openChangelogPr", "closeReleaseIssue", "runSiteWorkflow"].includes(c)),
    ["prepareRetry", "openChangelogPr", "closeReleaseIssue", "runSiteWorkflow"],
  );
});

test("a retry uploads only the missing files to a draft Release, then publishes it", () => {
  const { fx, calls, uploads } = fake({ tagExists: true, release: { isDraft: true, assets: ["open-points.sqlite"] } });
  const { code } = flow(RETRY, fx);
  assert.equal(code, 0);
  assert.ok(!calls.includes("createRelease"));
  assert.deepEqual(uploads, [["/tmp/out/open-points-build.tar.gz", "/tmp/out/SHA256SUMS"]]);
  assert.deepEqual(
    calls.filter((c) => ["uploadReleaseFiles", "publishRelease", "openChangelogPr"].includes(c)),
    ["uploadReleaseFiles", "publishRelease", "openChangelogPr"],
  );
});

test("a retry leaves a complete, published Release alone", () => {
  const { fx, calls } = fake({ tagExists: true, release: { isDraft: false, assets: ["SHA256SUMS", "open-points-build.tar.gz", "open-points.sqlite"] } });
  flow(RETRY, fx);
  assert.ok(!calls.includes("createRelease"));
  assert.ok(!calls.includes("uploadReleaseFiles"));
  assert.ok(!calls.includes("publishRelease"));
});

test("a retry leaves an existing changelog PR alone", () => {
  const { fx, calls } = fake({ tagExists: true, prExists: true });
  flow(RETRY, fx);
  assert.ok(calls.includes("createRelease"));
  assert.ok(!calls.includes("openChangelogPr"));
});

test("a retry for a tag that does not exist stops before any effect", () => {
  const { fx, calls } = fake({ tagExists: false });
  const { code, log } = flow(RETRY, fx);
  assert.equal(code, 1);
  assert.deepEqual(calls, ["tagExists"]);
  assert.match(log.join("\n"), /no tag v0\.1\.1/i);
});

test("a dry run builds for real but makes no tag, push or gh call, and plans each one", () => {
  const { fx: real, calls } = fake();
  const plan: string[] = [];
  const { code } = flow(RELEASE, dryRunEffects(real, plan));
  assert.equal(code, 0);
  assert.deepEqual(calls.filter((c) => OUTWARD.has(c as keyof Effects)), []);
  assert.deepEqual(calls, ["tagExists", "prepareRelease", "cleanUp"]);
  const text = plan.join("\n");
  assert.match(text, /git .*tag -a v0\.1\.1/);
  assert.match(text, /git push origin refs\/tags\/v0\.1\.1:refs\/tags\/v0\.1\.1/);
  assert.match(text, /gh release create v0\.1\.1/);
  assert.match(text, /git push origin HEAD:refs\/heads\/changelog\/v0\.1\.1/);
  assert.match(text, /gh pr create --base main --head changelog\/v0\.1\.1/);
  assert.match(text, /gh issue close/);
  assert.match(text, /gh workflow run site\.yml --ref main/);
});

test("a dry-run refusal plans the issue update without calling gh", () => {
  const { fx: real, calls } = fake();
  const plan: string[] = [];
  flow({ action: "refuse", reason: "Needs a minor release.", openIssue: true }, dryRunEffects(real, plan), WEEKLY);
  assert.deepEqual(calls, []);
  assert.match(plan.join("\n"), /gh issue (create|edit)/);
});

test("a dry-run failure before the push deletes no tag", () => {
  const { fx: real, calls } = fake({ failOn: "prepareRelease" });
  const { code } = flow(RELEASE, dryRunEffects(real, []));
  assert.equal(code, 1);
  assert.ok(!calls.includes("abandon"));
  assert.ok(calls.includes("cleanUp"));
});

test("the issue body carries the reason, the check-breaking report and the run link", () => {
  const body = issueBody("Needs a minor release.", "## check-breaking\n\n- x\n", "https://github.com/o/r/actions/runs/1");
  assert.match(body, /Needs a minor release\./);
  assert.match(body, /## check-breaking/);
  assert.match(body, /actions\/runs\/1/);
  assert.equal(ISSUE_TITLE, "Release needs a minor or major bump");
});
