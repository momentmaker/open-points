import { test } from "node:test";
import assert from "node:assert/strict";
import type { ReleaseDecision } from "../../src/release-version.js";
import { dryRunEffects } from "./effects.js";
import { issueBody, runFlow, ISSUE_TITLE, type Effects, type Prepared } from "./flow.js";

interface FakeOptions {
  tagExists?: boolean;
  releaseExists?: boolean;
  prExists?: boolean;
  failOn?: keyof Effects;
}

const OUTWARD: ReadonlySet<keyof Effects> = new Set([
  "tagRelease",
  "pushTag",
  "releaseExists",
  "createRelease",
  "changelogPrExists",
  "openChangelogPr",
  "closeReleaseIssue",
  "updateReleaseIssue",
  "runSiteWorkflow",
]);

function fake(options: FakeOptions = {}): { fx: Effects; calls: string[] } {
  const calls: string[] = [];
  const prepared = (tag: string): Prepared => ({ tag, version: tag.slice(1), notes: `## ${tag}\n`, notesFile: "/tmp/notes.md", files: ["/tmp/a", "/tmp/b"] });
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
    releaseExists: () => call("releaseExists", options.releaseExists ?? false),
    createRelease: () => call("createRelease", undefined),
    changelogPrExists: () => call("changelogPrExists", options.prExists ?? false),
    openChangelogPr: () => call("openChangelogPr", undefined),
    closeReleaseIssue: () => call("closeReleaseIssue", undefined),
    updateReleaseIssue: () => call("updateReleaseIssue", undefined),
    runSiteWorkflow: () => call("runSiteWorkflow", undefined),
    cleanUp: () => call("cleanUp", undefined),
  };
  return { fx, calls };
}

const RELEASE: ReleaseDecision = { action: "release", version: "0.1.1", tag: "v0.1.1" };
const RETRY: ReleaseDecision = { action: "retry", tag: "v0.1.1" };

function flow(decision: ReleaseDecision, fx: Effects): { code: number; log: string[] } {
  const log: string[] = [];
  const code = runFlow({ decision, issueBody: "body" }, fx, (line) => log.push(line));
  return { code, log };
}

test("a weekly skip makes no calls and exits 0", () => {
  const { fx, calls } = fake();
  const { code, log } = flow({ action: "skip", reason: "No data changed since v0.1.0." }, fx);
  assert.equal(code, 0);
  assert.deepEqual(calls, []);
  assert.match(log.join("\n"), /No data changed/);
});

test("a weekly refusal opens or updates the release issue and nothing else", () => {
  const { fx, calls } = fake();
  const { code } = flow({ action: "refuse", reason: "Needs a minor release.", openIssue: true }, fx);
  assert.equal(code, 0);
  assert.deepEqual(calls, ["updateReleaseIssue"]);
});

test("a manual refusal touches no issue", () => {
  const { fx, calls } = fake();
  flow({ action: "refuse", reason: "Needs a minor release.", openIssue: false }, fx);
  assert.deepEqual(calls, []);
});

test("a release tags, pushes, publishes, opens the changelog PR, closes the issue and rebuilds the site, in that order", () => {
  const { fx, calls } = fake();
  const { code } = flow(RELEASE, fx);
  assert.equal(code, 0);
  assert.deepEqual(
    calls.filter((c) => !["tagExists", "releaseExists", "changelogPrExists"].includes(c)),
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
  const { fx, calls } = fake({ tagExists: true, releaseExists: true });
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
  flow({ action: "refuse", reason: "Needs a minor release.", openIssue: true }, dryRunEffects(real, plan));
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
