import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commands, dryRunEffects, formatCommand, gitHubEffects, packedPaths, type ReleaseEffects } from "./effects.js";
import { runFlow, type Effects, type Prepared } from "./flow.js";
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

type Reply = string | Error;

function scripted(replies: (cmd: string, args: readonly string[], cwd: string) => Reply): { fx: ReleaseEffects; ran: string[]; dirs: string[] } {
  const ran: string[] = [];
  const dirs: string[] = [];
  const fx = gitHubEffects({
    root: tmpdir(),
    outDir: mkdtempSync(join(tmpdir(), "open-points-release-effects-")),
    today: "2026-12-14",
    builtAt: "2026-12-14T09:00:00Z",
    commit: "abc",
    dataDate: "2026-12-13",
    previousDate: "2026-12-07",
    report: { previous: "v0.1.0", changes: [], minimum: "patch" },
    codeChanged: false,
    changedEntityIds: [],
    previousIds: null,
    trace: () => undefined,
    runner: (cmd, args, cwd) => {
      ran.push(formatCommand([cmd, args]));
      dirs.push(cwd);
      const reply = replies(cmd, args, cwd);
      if (reply instanceof Error) throw reply;
      return reply;
    },
  });
  return { fx, ran, dirs };
}

function issueReplies(labels: string) {
  return (_cmd: string, args: readonly string[]): Reply => {
    if (args[0] === "label" && args[1] === "list") return labels;
    if (args[0] === "issue" && args[1] === "list") return "[]";
    return "";
  };
}

test("a refusal creates the release label only when no label has that exact name", () => {
  const missing = scripted(issueReplies('[{"name":"release-notes"}]'));
  missing.fx.updateReleaseIssue("body");
  assert.ok(missing.ran.some((c) => c.startsWith("gh label create release ")), missing.ran.join("\n"));
  assert.ok(missing.ran.every((c) => !c.includes("--force")));

  const present = scripted(issueReplies('[{"name":"release"}]'));
  present.fx.updateReleaseIssue("body");
  assert.ok(present.ran.every((c) => !c.startsWith("gh label create")), present.ran.join("\n"));
  assert.ok(present.ran.some((c) => c.startsWith("gh issue create")));
});

test("releaseState reads draft status and each asset's name and state, and only 'release not found' means absent", () => {
  const found = scripted(() => '{"isDraft":true,"assets":[{"name":"open-points.sqlite","state":"uploaded"},{"name":"SHA256SUMS","state":"open"}]}');
  assert.deepEqual(found.fx.releaseState("v0.1.1"), {
    isDraft: true,
    assets: [
      { name: "open-points.sqlite", state: "uploaded" },
      { name: "SHA256SUMS", state: "open" },
    ],
  });
  assert.match(found.ran[0]!, /^gh release view v0\.1\.1 --json isDraft,assets$/);

  assert.equal(scripted(() => new Error("gh release view failed:\nrelease not found")).fx.releaseState("v0.1.1"), null);
  assert.throws(() => scripted(() => new Error("HTTP 502")).fx.releaseState("v0.1.1"), /HTTP 502/);
});

test("the label check lists up to 100 labels", () => {
  const { fx, ran } = scripted(issueReplies('[{"name":"release"}]'));
  fx.updateReleaseIssue("body");
  assert.equal(ran[0], "gh label list --search release --json name --limit 100");
});

const PREPARED: Prepared = {
  tag: "v0.1.1",
  version: "0.1.1",
  notes: "## v0.1.1\n",
  notesFile: "/out/notes.md",
  files: ["/out/open-points.sqlite", "/out/open-points-build.tar.gz", "/out/SHA256SUMS"],
  worktree: "/work/v0.1.1",
};

function retryOver(view: string): { code: number; ran: string[] } {
  const { fx: real, ran } = scripted((_cmd, args) => (args[0] === "release" && args[1] === "view" ? view : ""));
  const fx: Effects = {
    ...real,
    tagExists: () => true,
    prepareRetry: () => PREPARED,
    changelogOnMain: () => true,
    closeReleaseIssue: () => undefined,
    runSiteWorkflow: () => undefined,
    cleanUp: () => undefined,
  };
  const code = runFlow({ decision: { action: "retry", tag: "v0.1.1" }, trigger: { kind: "retry", tag: "v0.1.1" }, issueBody: "", previousTag: "v0.1.1", npm: false }, fx, () => undefined);
  return { code, ran };
}

const asset = (name: string, state = "uploaded") => ({ name, state });
const ALL = ["open-points.sqlite", "open-points-build.tar.gz", "SHA256SUMS"];
const CREATE = "gh release create v0.1.1 --verify-tag --title v0.1.1 --notes-file /out/notes.md /out/open-points.sqlite /out/open-points-build.tar.gz /out/SHA256SUMS";
const isWrite = (command: string) => !command.startsWith("gh release view");

test("a draft with one of three files is deleted, keeping the tag, then created with all three", () => {
  const { code, ran } = retryOver(JSON.stringify({ isDraft: true, assets: [asset("open-points.sqlite")] }));
  assert.equal(code, 0);
  assert.deepEqual(ran.filter(isWrite), ["gh release delete v0.1.1 --yes", CREATE]);
  assert.ok(ran.every((c) => !c.includes("--cleanup-tag")));
});

test("a draft with a file still in state open is deleted, then created with all three", () => {
  const { code, ran } = retryOver(JSON.stringify({ isDraft: true, assets: ALL.map((n, i) => asset(n, i === 2 ? "open" : "uploaded")) }));
  assert.equal(code, 0);
  assert.deepEqual(ran.filter(isWrite), ["gh release delete v0.1.1 --yes", CREATE]);
});

test("a published Release with all three files uploaded gets no gh write", () => {
  const { code, ran } = retryOver(JSON.stringify({ isDraft: false, assets: ALL.map((n) => asset(n)) }));
  assert.equal(code, 0);
  assert.deepEqual(ran.filter(isWrite), []);
});

test("a published Release missing a file exits 1 with no gh write", () => {
  const { code, ran } = retryOver(JSON.stringify({ isDraft: false, assets: ALL.slice(0, 2).map((n) => asset(n)) }));
  assert.equal(code, 1);
  assert.deepEqual(ran.filter(isWrite), []);
});

test("a published Release with a file not in state uploaded exits 1 with no gh write", () => {
  const { code, ran } = retryOver(JSON.stringify({ isDraft: false, assets: ALL.map((n, i) => asset(n, i === 0 ? "starter" : "uploaded")) }));
  assert.equal(code, 1);
  assert.deepEqual(ran.filter(isWrite), []);
});

test("the previous Release's state is read with gh release view, and a missing Release reads as null", () => {
  const draft = scripted(() => '{"isDraft":true,"assets":[]}');
  assert.deepEqual(draft.fx.previousReleaseState("v0.1.0"), { isDraft: true, assets: [] });
  assert.deepEqual(draft.ran, ["gh release view v0.1.0 --json isDraft,assets"]);
  const missing = scripted(() => new Error("gh release view failed:\nrelease not found"));
  assert.equal(missing.fx.previousReleaseState("v0.1.0"), null);
});

function hasModules(dir: string): boolean {
  try {
    return lstatSync(join(dir, "node_modules")).isSymbolicLink();
  } catch {
    return false;
  }
}

test("a release sets the version, then builds and checks the package with node_modules, then commits build/ and dist/ without it", () => {
  const withModules: string[] = [];
  const { fx, ran } = scripted((cmd, args, cwd) => {
    if (hasModules(cwd)) withModules.push(formatCommand([cmd, args]));
    return args.includes("commit") ? new Error("stop after the commit") : "";
  });
  assert.throws(() => fx.prepareRelease("v0.2.0", "0.2.0"), /stop after the commit/);
  fx.cleanUp();
  assert.deepEqual(ran.slice(1, 7), [
    "npm version 0.2.0 --no-git-tag-version --allow-same-version",
    "npm run --silent build -- --today 2026-12-14",
    "npm run --silent build:package",
    "npm run --silent check:package",
    "git add -f build/ dist/ package.json package-lock.json",
    "git -c 'user.name=github-actions[bot]' -c 'user.email=41898282+github-actions[bot]@users.noreply.github.com' -c commit.gpgsign=false -c tag.gpgSign=false commit -q -m 'release v0.2.0'",
  ]);
  assert.deepEqual(withModules, ran.slice(1, 5));
});

test("npmHasVersion asks npm for exactly that version", () => {
  const { fx, ran } = scripted(() => "0.2.0\n");
  assert.equal(fx.npmHasVersion("0.2.0"), true);
  assert.deepEqual(ran, ["npm view open-points@0.2.0 version"]);
});

test("npmHasVersion is false when npm prints nothing for that version", () => {
  assert.equal(scripted(() => "").fx.npmHasVersion("0.2.0"), false);
});

test("npmHasVersion reads npm's not-found errors as false and rethrows any other error", () => {
  assert.equal(scripted(() => new Error("npm view failed with exit 1:\nnpm error code E404\nnpm error 404 Not Found")).fx.npmHasVersion("0.2.0"), false);
  assert.equal(scripted(() => new Error("npm error 404  'open-points@0.2.0' is not in this registry.")).fx.npmHasVersion("0.2.0"), false);
  assert.throws(() => scripted(() => new Error("npm error code ETIMEDOUT")).fx.npmHasVersion("0.2.0"), /ETIMEDOUT/);
});

test("publishPackage runs npm publish in the release worktree", () => {
  const { fx, ran, dirs } = scripted(() => "");
  fx.publishPackage(PREPARED);
  assert.deepEqual(ran, ["npm publish --access public"]);
  assert.deepEqual(dirs, ["/work/v0.1.1"]);
});

const PUBLISH_JSON = JSON.stringify({ "open-points": { id: "open-points@0.1.1", files: [{ path: "LICENSE" }, { path: "dist/src/package/node.js" }] } });

test("a dry-run publish packs with --dry-run in the release worktree and never runs a real npm publish", () => {
  const { fx: real, ran, dirs } = scripted((_cmd, args) => (args[0] === "publish" ? PUBLISH_JSON : ""));
  const plan: string[] = [];
  const packed: string[] = [];
  const fx = dryRunEffects(real, plan, packed);
  assert.equal(fx.npmHasVersion("0.1.1"), false);
  fx.publishPackage(PREPARED);
  assert.deepEqual(ran, ["npm publish --access public --dry-run --json"]);
  assert.deepEqual(dirs, ["/work/v0.1.1"]);
  assert.deepEqual(packed, ["LICENSE", "dist/src/package/node.js"]);
  assert.deepEqual(plan, ["would run: npm view open-points@0.1.1 version", "would run: npm publish --access public   # in the release worktree"]);
});

test("packedPaths reads npm publish --json output keyed by package name, or bare", () => {
  assert.deepEqual(packedPaths(PUBLISH_JSON), ["LICENSE", "dist/src/package/node.js"]);
  assert.deepEqual(packedPaths(JSON.stringify({ id: "open-points@0.1.1", files: [{ path: "LICENSE" }] })), ["LICENSE"]);
  assert.throws(() => packedPaths("{}"), /no file list/);
});

function packageWorktree(pkg: object, withDist: boolean): Prepared {
  const dir = mkdtempSync(join(tmpdir(), "open-points-release-package-"));
  writeFileSync(join(dir, "package.json"), JSON.stringify(pkg));
  if (withDist) {
    mkdirSync(join(dir, "dist", "src", "package"), { recursive: true });
    writeFileSync(join(dir, "dist", "src", "package", "node.js"), "");
  }
  return { ...PREPARED, tag: "v0.2.0", version: "0.2.0", worktree: dir };
}

const PACKAGE_JSON = { name: "open-points", version: "0.2.0", files: ["dist/"], exports: { ".": "./dist/src/package/node.js" } };

test("packageProblem names what a tag from before the npm package lacks", () => {
  const { fx } = scripted(() => "");
  assert.match(fx.packageProblem(packageWorktree({ name: "open-points", version: "0.2.0" }, false)) ?? "", /no files or exports/);
  assert.match(fx.packageProblem(packageWorktree(PACKAGE_JSON, false)) ?? "", /no dist\/src\/package\/node\.js/);
});

test("packageProblem passes a tag with the package built", () => {
  assert.equal(scripted(() => "").fx.packageProblem(packageWorktree(PACKAGE_JSON, true)), null);
});

test("packageProblem refuses a package.json whose version isn't the tag's", () => {
  const prepared = packageWorktree({ ...PACKAGE_JSON, version: "0.1.9" }, true);
  assert.throws(() => scripted(() => "").fx.packageProblem(prepared), /^Error: package\.json in v0\.2\.0 says 0\.1\.9, not 0\.2\.0; not publishing\.$/);
});

test("a dry run checks the package for real", () => {
  const plan: string[] = [];
  const fx = dryRunEffects(scripted(() => "").fx, plan, []);
  assert.match(fx.packageProblem(packageWorktree({ name: "open-points", version: "0.2.0" }, false)) ?? "", /no files or exports/);
  assert.deepEqual(plan, []);
});

const REJECTED = new Error("git push origin HEAD:refs/heads/main failed with exit 1:\n ! [rejected]        HEAD -> main (fetch first)");

function changelogReplies(push: () => Reply, mainChangelog: string | null = null) {
  return (_cmd: string, args: readonly string[]): Reply => {
    if (args[0] === "worktree" && args[1] === "add" && mainChangelog !== null) writeFileSync(join(args[3]!, "CHANGELOG.md"), mainChangelog);
    if (args[0] === "push") return push();
    return "";
  };
}

test("the changelog is committed straight to main, with no branch or PR", () => {
  const { fx, ran } = scripted(changelogReplies(() => ""));
  fx.commitChangelog(PREPARED);
  assert.ok(ran.includes("git push origin HEAD:refs/heads/main"), ran.join("\n"));
  assert.ok(ran.some((c) => c.includes("commit -q -m 'Changelog for v0.1.1'")), ran.join("\n"));
  assert.ok(ran.every((c) => !c.startsWith("gh ") && !c.includes("changelog/")), ran.join("\n"));
});

test("a push rejected because main moved fetches again and rebuilds the commit on the new main", () => {
  let pushes = 0;
  const { fx, ran } = scripted(changelogReplies(() => (++pushes === 1 ? REJECTED : "")));
  fx.commitChangelog(PREPARED);
  assert.equal(ran.filter((c) => c.startsWith("git fetch")).length, 2);
  assert.equal(ran.filter((c) => c.startsWith("git worktree add --detach") && c.endsWith(" origin/main")).length, 2);
  assert.equal(pushes, 2);
});

test("a push rejected three times stops with an error that names the tag", () => {
  const { fx, ran } = scripted(changelogReplies(() => REJECTED));
  assert.throws(() => fx.commitChangelog(PREPARED), /Could not push v0\.1\.1's changelog to main after 3 tries/);
  assert.equal(ran.filter((c) => c === "git push origin HEAD:refs/heads/main").length, 3);
});

test("a push that fails for another reason is not retried", () => {
  const { fx, ran } = scripted(changelogReplies(() => new Error("git push failed: Permission denied")));
  assert.throws(() => fx.commitChangelog(PREPARED), /Permission denied/);
  assert.equal(ran.filter((c) => c.startsWith("git push")).length, 1);
});

test("a main that already has the tag's entry gets no commit", () => {
  const { fx, ran } = scripted(changelogReplies(() => "", "# Changelog\n\n## v0.1.1 — Dec 14, 2026\n"));
  fx.commitChangelog(PREPARED);
  assert.ok(ran.every((c) => !c.includes("commit -q") && !c.startsWith("git push")), ran.join("\n"));
});

test("changelogOnMain reads CHANGELOG.md on origin/main, and only a missing file means no entry", () => {
  const show = (reply: Reply) => scripted((_cmd, args) => (args[0] === "show" ? reply : ""));
  const found = show("# Changelog\n\n## v0.1.1 — Dec 14, 2026\n");
  assert.equal(found.fx.changelogOnMain("v0.1.1"), true);
  assert.ok(found.ran.includes("git show origin/main:CHANGELOG.md"), found.ran.join("\n"));
  assert.ok(found.ran[0]!.startsWith("git fetch"));
  assert.equal(show("# Changelog\n\n## v0.1.0 — Dec 7, 2026\n").fx.changelogOnMain("v0.1.1"), false);
  assert.equal(show(new Error("fatal: path 'CHANGELOG.md' does not exist in 'origin/main'")).fx.changelogOnMain("v0.1.1"), false);
  assert.throws(() => show(new Error("fatal: unable to access")).fx.changelogOnMain("v0.1.1"), /unable to access/);
});
