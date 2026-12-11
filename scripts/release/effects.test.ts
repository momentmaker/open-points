import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commands, formatCommand, gitHubEffects } from "./effects.js";
import type { Effects } from "./flow.js";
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

test("releaseState reads draft status and asset names, and only 'release not found' means absent", () => {
  const found = scripted(() => '{"isDraft":true,"assets":[{"name":"open-points.sqlite"}]}');
  assert.deepEqual(found.fx.releaseState("v0.1.1"), { isDraft: true, assets: ["open-points.sqlite"] });
  assert.match(found.ran[0]!, /^gh release view v0\.1\.1 --json isDraft,assets$/);

  assert.equal(scripted(() => new Error("gh release view failed:\nrelease not found")).fx.releaseState("v0.1.1"), null);
  assert.throws(() => scripted(() => new Error("HTTP 502")).fx.releaseState("v0.1.1"), /HTTP 502/);
});

test("uploading missing files never overwrites a file already on the Release", () => {
  const { fx, ran } = scripted(() => "");
  fx.uploadReleaseFiles("v0.1.1", ["/out/SHA256SUMS"]);
  fx.publishRelease("v0.1.1");
  assert.deepEqual(ran, ["gh release upload v0.1.1 /out/SHA256SUMS", "gh release edit v0.1.1 --draft=false"]);
});
