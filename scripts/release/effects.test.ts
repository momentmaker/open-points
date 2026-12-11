import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commands, formatCommand, gitHubEffects } from "./effects.js";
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

function scripted(replies: (cmd: string, args: readonly string[]) => Reply): { fx: Effects; ran: string[] } {
  const ran: string[] = [];
  const fx = gitHubEffects({
    root: tmpdir(),
    outDir: mkdtempSync(join(tmpdir(), "open-points-release-effects-")),
    today: "2026-12-14",
    builtAt: "2026-12-14T09:00:00Z",
    commit: "abc",
    dataDate: "2026-12-13",
    previousDate: "2026-12-07",
    report: { previous: "v0.1.0", changes: [], minimum: "patch" },
    changedEntityIds: [],
    previousIds: null,
    repository: null,
    trace: () => undefined,
    runner: (cmd, args) => {
      ran.push(formatCommand([cmd, args]));
      const reply = replies(cmd, args);
      if (reply instanceof Error) throw reply;
      return reply;
    },
  });
  return { fx, ran };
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
};

function retryOver(view: string): { code: number; ran: string[] } {
  const { fx: real, ran } = scripted((_cmd, args) => (args[0] === "release" && args[1] === "view" ? view : ""));
  const fx: Effects = {
    ...real,
    tagExists: () => true,
    prepareRetry: () => PREPARED,
    changelogPrExists: () => true,
    closeReleaseIssue: () => undefined,
    runSiteWorkflow: () => undefined,
    cleanUp: () => undefined,
  };
  const code = runFlow({ decision: { action: "retry", tag: "v0.1.1" }, trigger: { kind: "retry", tag: "v0.1.1" }, issueBody: "", previousTag: "v0.1.1" }, fx, () => undefined);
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
