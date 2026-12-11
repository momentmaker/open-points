import { test } from "node:test";
import assert from "node:assert/strict";
import type { ReleaseDecision, Trigger } from "../../src/release-version.js";
import { dryRunEffects, type ReleaseEffects } from "./effects.js";
import { issueBody, retryHint, runFlow, ISSUE_TITLE, type Effects, type Prepared, type ReleaseState } from "./flow.js";

interface FakeOptions {
  tagExists?: boolean;
  release?: ReleaseState | null;
  previous?: ReleaseState | null;
  prExists?: boolean;
  onNpm?: boolean;
  packageProblem?: string | null;
  failOn?: keyof ReleaseEffects;
}

const OUTWARD: ReadonlySet<keyof Effects> = new Set([
  "tagRelease",
  "pushTag",
  "releaseState",
  "previousReleaseState",
  "createRelease",
  "deleteDraftRelease",
  "changelogPrExists",
  "openChangelogPr",
  "closeReleaseIssue",
  "updateReleaseIssue",
  "runSiteWorkflow",
  "npmHasVersion",
  "publishPackage",
]);


const FILES = ["/tmp/out/open-points.sqlite", "/tmp/out/open-points-build.tar.gz", "/tmp/out/SHA256SUMS"];
const COMPLETE: ReleaseState = { isDraft: false, assets: FILES.map((file) => ({ name: file.split("/").pop()!, state: "uploaded" })) };

function fake(options: FakeOptions = {}): { fx: ReleaseEffects; calls: string[] } {
  const calls: string[] = [];
  const prepared = (tag: string): Prepared => ({ tag, version: tag.slice(1), notes: `## ${tag}\n`, notesFile: "/tmp/out/notes.md", files: FILES, worktree: "/tmp/worktree" });
  const call = <T>(name: keyof ReleaseEffects, value: T): T => {
    calls.push(name);
    if (options.failOn === name) throw new Error(`${name} failed`);
    return value;
  };
  const fx: ReleaseEffects = {
    tagExists: () => call("tagExists", options.tagExists ?? false),
    prepareRelease: (tag) => call("prepareRelease", prepared(tag)),
    prepareRetry: (tag) => call("prepareRetry", prepared(tag)),
    tagRelease: () => call("tagRelease", undefined),
    pushTag: () => call("pushTag", undefined),
    abandon: () => call("abandon", undefined),
    releaseState: () => call("releaseState", options.release ?? null),
    previousReleaseState: () => call("previousReleaseState", options.previous === undefined ? COMPLETE : options.previous),
    createRelease: () => call("createRelease", undefined),
    deleteDraftRelease: () => call("deleteDraftRelease", undefined),
    changelogPrExists: () => call("changelogPrExists", options.prExists ?? false),
    openChangelogPr: () => call("openChangelogPr", undefined),
    closeReleaseIssue: () => call("closeReleaseIssue", undefined),
    updateReleaseIssue: () => call("updateReleaseIssue", undefined),
    runSiteWorkflow: () => call("runSiteWorkflow", undefined),
    packageProblem: () => call("packageProblem", options.packageProblem ?? null),
    npmHasVersion: () => call("npmHasVersion", options.onNpm ?? false),
    publishPackage: () => call("publishPackage", undefined),
    publishDryRun: () => call("publishDryRun", ["dist/src/package/node.js"]),
    cleanUp: () => call("cleanUp", undefined),
  };
  return { fx, calls };
}

const RELEASE: ReleaseDecision = { action: "release", version: "0.1.1", tag: "v0.1.1" };
const RETRY: ReleaseDecision = { action: "retry", tag: "v0.1.1" };

const WEEKLY: Trigger = { kind: "weekly" };
const MANUAL: Trigger = { kind: "manual", bump: "patch" };

function flow(
  decision: ReleaseDecision,
  fx: Effects,
  trigger: Trigger = decision.action === "retry" ? { kind: "retry", tag: decision.tag } : MANUAL,
  previousTag: string | null = "v0.1.0",
  npm = false,
): { code: number; log: string[]; errors: string[] } {
  const log: string[] = [];
  const errors: string[] = [];
  const code = runFlow({ decision, trigger, issueBody: "body", previousTag, npm }, fx, (line) => log.push(line), (line) => {
    errors.push(line);
    log.push(line);
  });
  return { code, log, errors };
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
    calls.filter((c) => !["tagExists", "previousReleaseState", "releaseState", "changelogPrExists"].includes(c)),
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
  const { fx, calls } = fake({ tagExists: true, release: published(["open-points.sqlite", "open-points-build.tar.gz", "SHA256SUMS"]) });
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

const uploaded = (name: string) => ({ name, state: "uploaded" });
const published = (names: string[]): ReleaseState => ({ isDraft: false, assets: names.map(uploaded) });
const WRITES = ["createRelease", "deleteDraftRelease", "openChangelogPr", "closeReleaseIssue", "runSiteWorkflow"];

test("a retry deletes a draft Release, whatever it holds, and creates it fresh with all three files", () => {
  for (const assets of [[uploaded("open-points.sqlite")], [uploaded("open-points.sqlite"), { name: "SHA256SUMS", state: "open" }]]) {
    const { fx, calls } = fake({ tagExists: true, release: { isDraft: true, assets } });
    const { code } = flow(RETRY, fx);
    assert.equal(code, 0);
    assert.deepEqual(
      calls.filter((c) => ["deleteDraftRelease", "createRelease", "openChangelogPr"].includes(c)),
      ["deleteDraftRelease", "createRelease", "openChangelogPr"],
    );
  }
});

test("a retry leaves a complete, published Release alone", () => {
  const { fx, calls } = fake({ tagExists: true, release: published(["SHA256SUMS", "open-points-build.tar.gz", "open-points.sqlite"]) });
  const { code } = flow(RETRY, fx);
  assert.equal(code, 0);
  assert.ok(!calls.includes("createRelease"));
  assert.ok(!calls.includes("deleteDraftRelease"));
});

test("a published Release missing a file is refused untouched, naming the tag and the file", () => {
  const { fx, calls } = fake({ tagExists: true, release: published(["open-points.sqlite", "SHA256SUMS"]) });
  const { code, errors } = flow(RETRY, fx);
  assert.equal(code, 1);
  assert.deepEqual(calls.filter((c) => WRITES.includes(c)), []);
  const text = errors.join("\n");
  assert.match(text, /Release v0\.1\.1 is public but its files are incomplete; fix it by hand \(delete the bad assets and upload a matched set from one build\) — the runner won't mix builds\./);
  assert.match(text, /open-points-build\.tar\.gz/);
  assert.doesNotMatch(text, /open-points\.sqlite/);
});

test("a published Release with a file not fully uploaded is refused untouched", () => {
  const assets = [uploaded("open-points.sqlite"), { name: "open-points-build.tar.gz", state: "open" }, uploaded("SHA256SUMS")];
  const { fx, calls } = fake({ tagExists: true, release: { isDraft: false, assets } });
  const { code, errors } = flow(RETRY, fx);
  assert.equal(code, 1);
  assert.deepEqual(calls.filter((c) => WRITES.includes(c)), []);
  assert.match(errors.join("\n"), /open-points-build\.tar\.gz \(open\)/);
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
  const { code } = flow(RELEASE, dryRunEffects(real, plan, []));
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
  flow({ action: "refuse", reason: "Needs a minor release.", openIssue: true }, dryRunEffects(real, plan, []), WEEKLY);
  assert.deepEqual(calls, []);
  assert.match(plan.join("\n"), /gh issue (create|edit)/);
});

test("a dry-run failure before the push deletes no tag", () => {
  const { fx: real, calls } = fake({ failOn: "prepareRelease" });
  const { code } = flow(RELEASE, dryRunEffects(real, [], []));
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

const UNFINISHED: [string, ReleaseState | null][] = [
  ["missing", null],
  ["a draft", { isDraft: true, assets: [] }],
];
for (const [what, previous] of UNFINISHED) {
  for (const trigger of [MANUAL, WEEKLY]) {
    test(`a ${trigger.kind} release refuses with exit 1 while the previous tag's Release is ${what}, and names the retry`, () => {
      const { fx, calls } = fake({ previous });
      const { code, errors } = flow(RELEASE, fx, trigger);
      assert.equal(code, 1);
      assert.deepEqual(calls, ["tagExists", "previousReleaseState"]);
      const text = errors.join("\n");
      assert.match(text, /v0\.1\.0 was tagged but its Release isn't finished; run the release workflow with retry: v0\.1\.0 first\./);
      assert.match(text, /npm run release -- --retry v0\.1\.0/);
    });
  }
}

test("a release goes ahead when the previous tag's Release is published", () => {
  const { fx, calls } = fake({ previous: { isDraft: false, assets: [] } });
  assert.equal(flow(RELEASE, fx).code, 0);
  assert.ok(calls.includes("pushTag"));
});

test("the first release checks no previous Release", () => {
  const { fx, calls } = fake({ previous: null });
  assert.equal(flow(RELEASE, fx, MANUAL, null).code, 0);
  assert.ok(!calls.includes("previousReleaseState"));
});

test("a retry checks no previous Release", () => {
  const { fx, calls } = fake({ tagExists: true, previous: null });
  assert.equal(flow(RETRY, fx).code, 0);
  assert.ok(!calls.includes("previousReleaseState"));
});

test("a dry run plans the previous Release check and assumes it is complete", () => {
  const { fx: real, calls } = fake({ previous: null });
  const plan: string[] = [];
  assert.equal(flow(RELEASE, dryRunEffects(real, plan, [])).code, 0);
  assert.ok(!calls.includes("previousReleaseState"));
  assert.match(plan.join("\n"), /would run: gh release view v0\.1\.0 --json isDraft,assets {3}# the previous Release; assumed published/);
});

test("an effect that throws outside the release steps is reported as an error and exits 1", () => {
  const { fx } = fake({ failOn: "updateReleaseIssue" });
  const { code, errors } = flow({ action: "refuse", reason: "Needs a minor release.", openIssue: true }, fx, WEEKLY);
  assert.equal(code, 1);
  assert.match(errors.join("\n"), /updateReleaseIssue failed/);
});

test("a tag check that throws is reported as an error and exits 1", () => {
  const { fx } = fake({ failOn: "tagExists" });
  const { code, errors } = flow(RELEASE, fx);
  assert.equal(code, 1);
  assert.match(errors.join("\n"), /tagExists failed/);
});

const flowNpm = (decision: ReleaseDecision, fx: Effects) => flow(decision, fx, undefined, "v0.1.0", true);

test("with npm publishing off, nothing is published and the log says why", () => {
  const { fx, calls } = fake();
  const { code, log } = flow(RELEASE, fx);
  assert.equal(code, 0);
  assert.ok(!calls.includes("npmHasVersion"));
  assert.ok(!calls.includes("publishPackage"));
  assert.ok(log.includes("npm publishing is off (NPM_PUBLISH isn't on); skipped."), log.join("\n"));
});

test("with npm publishing on, a version already on npm is not published again", () => {
  const { fx, calls } = fake({ onNpm: true });
  const { code, log } = flowNpm(RELEASE, fx);
  assert.equal(code, 0);
  assert.ok(!calls.includes("publishPackage"));
  assert.ok(log.includes("open-points@0.1.1 is already on npm."), log.join("\n"));
});

test("with npm publishing on, a missing version is published once, after the Release and before the changelog PR", () => {
  const { fx, calls } = fake();
  const { code } = flowNpm(RELEASE, fx);
  assert.equal(code, 0);
  assert.deepEqual(
    calls.filter((c) => ["pushTag", "createRelease", "npmHasVersion", "publishPackage", "openChangelogPr"].includes(c)),
    ["pushTag", "createRelease", "npmHasVersion", "publishPackage", "openChangelogPr"],
  );
});

test("a failed npm publish exits 1 with the retry command and opens no changelog PR", () => {
  const { fx, calls } = fake({ failOn: "publishPackage" });
  const { code, errors } = flowNpm(RELEASE, fx);
  assert.equal(code, 1);
  assert.ok(!calls.includes("openChangelogPr"));
  assert.ok(!calls.includes("abandon"));
  assert.match(errors.join("\n"), /v0\.1\.1 is tagged and pushed, but a later step failed:\npublishPackage failed/);
  assert.match(errors.join("\n"), /retry=v0\.1\.1/);
});

test("a retry with npm publishing on publishes a version npm doesn't have", () => {
  const { fx, calls } = fake({ tagExists: true, prExists: true, release: COMPLETE });
  const { code } = flowNpm(RETRY, fx);
  assert.equal(code, 0);
  assert.equal(calls.filter((c) => c === "publishPackage").length, 1);
});

test("a dry run with npm publishing on packs for real but publishes nothing, and plans the check and the publish", () => {
  const { fx: real, calls } = fake();
  const plan: string[] = [];
  const packed: string[] = [];
  const { code } = flowNpm(RELEASE, dryRunEffects(real, plan, packed));
  assert.equal(code, 0);
  assert.deepEqual(calls, ["tagExists", "prepareRelease", "packageProblem", "publishDryRun", "cleanUp"]);
  assert.deepEqual(packed, ["dist/src/package/node.js"]);
  const text = plan.join("\n");
  assert.match(text, /would run: npm view open-points@0\.1\.1 version/);
  assert.match(text, /would run: npm publish --access public {3}# in the release worktree/);
});

test("a tag from before the npm package is not published, and the release still finishes", () => {
  const { fx, calls } = fake({ tagExists: true, release: COMPLETE, packageProblem: "Its package.json has no files or exports." });
  const { code, log } = flowNpm(RETRY, fx);
  assert.equal(code, 0);
  assert.ok(!calls.includes("npmHasVersion"));
  assert.ok(!calls.includes("publishPackage"));
  assert.ok(calls.includes("openChangelogPr"));
  assert.ok(log.includes("v0.1.1 predates the npm package; not published."), log.join("\n"));
});

test("a package.json whose version isn't the tag's fails the run before any publish, with the retry hint", () => {
  const { fx, calls } = fake({ failOn: "packageProblem" });
  const { code, errors } = flowNpm(RELEASE, fx);
  assert.equal(code, 1);
  assert.ok(!calls.includes("publishPackage"));
  assert.ok(!calls.includes("openChangelogPr"));
  assert.match(errors.join("\n"), /v0\.1\.1 is tagged and pushed, but a later step failed:\npackageProblem failed/);
});

test("with npm publishing on, a failure after the push points only to the workflow's retry, since npm trusts only CI", () => {
  const { fx } = fake({ failOn: "publishPackage" });
  const text = flowNpm(RELEASE, fx).errors.join("\n");
  assert.match(text, /gh workflow run release\.yml -f retry=v0\.1\.1 -f dry_run=false/);
  assert.doesNotMatch(text, /npm run release -- --retry/);
});

test("the workflow-only retry hint explains why a local retry won't do", () => {
  assert.equal(
    retryHint("v0.2.0", true),
    "Finish it with the release workflow and retry=v0.2.0 (gh workflow run release.yml -f retry=v0.2.0 -f dry_run=false); npm's trusted publishing works only there, so a local retry would skip npm.",
  );
  assert.match(retryHint("v0.2.0", false), /or locally: npm run release -- --retry v0\.2\.0$/);
});
