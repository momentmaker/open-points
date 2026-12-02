import { test } from "node:test";
import assert from "node:assert/strict";
import { closeIssueTitled, GhForge, MemoryForge, upsertIssue } from "./forge.js";

test("an issue is created once and commented on after that", async () => {
  const forge = new MemoryForge();
  await upsertIssue(forge, "Stale: us/cards/amex/gold", "first");
  await upsertIssue(forge, "Stale: us/cards/amex/gold", "second");
  assert.equal(forge.issues.length, 1);
  assert.deepEqual(forge.issues[0].comments, ["second"]);
  assert.deepEqual(forge.issues[0].labels, ["watcher"]);
});

test("closing by title closes only the open issue with that title", async () => {
  const forge = new MemoryForge();
  await upsertIssue(forge, "Stale: a", "x");
  await upsertIssue(forge, "Stale: b", "x");
  assert.equal(await closeIssueTitled(forge, "Stale: a", "verified again"), true);
  assert.deepEqual(forge.issues.map((i) => i.open), [false, true]);
  assert.equal(await closeIssueTitled(forge, "Stale: a", "again"), false);
});

test("a PR is created once and updated after that, with the latest content", async () => {
  const forge = new MemoryForge();
  await forge.upsertPr({ branch: "watch/x", file: "data/x.json", content: "v1", title: "watch: x", body: "b1" });
  assert.equal(await forge.openPrFile("watch/x", "data/x.json"), "v1");
  await forge.upsertPr({ branch: "watch/x", file: "data/x.json", content: "v2", title: "watch: x", body: "b2" });
  assert.deepEqual(forge.prs.get("watch/x"), { content: "v2", title: "watch: x", bodies: ["b1", "b2"] });
});

test("gh: a new PR is a draft on a fresh branch from the base", async () => {
  const calls: string[] = [];
  const run = async (command: string, args: string[]) => {
    calls.push(`${command} ${args.join(" ")}`);
    if (args[0] === "pr" && args[1] === "list") return "[]";
    if (args[0] === "diff") return "data/us/cards/amex/gold.json\n";
    if (args[0] === "pr" && args[1] === "create") return "https://github.com/o/r/pull/9\n";
    return "";
  };
  const writes: [string, string][] = [];
  const forge = new GhForge(run, "main", (path, content) => writes.push([path, content]));
  const url = await forge.upsertPr({ branch: "watch/us-cards-amex-gold", file: "data/us/cards/amex/gold.json", content: "{}", title: "watch: us/cards/amex/gold", body: "evidence" });
  assert.equal(url, "https://github.com/o/r/pull/9");
  assert.ok(calls.includes("git switch -C watch/us-cards-amex-gold origin/main"));
  assert.deepEqual(writes, [["data/us/cards/amex/gold.json", "{}"]]);
  assert.ok(calls.some((c) => c.startsWith("gh pr create --draft --base main --head watch/us-cards-amex-gold")));
  assert.ok(calls.includes("gh workflow run validate.yml --ref watch/us-cards-amex-gold"));
  assert.equal(calls.at(-1), "git switch main");
});

test("gh: an open PR gets a new commit on its branch and a comment", async () => {
  const calls: string[] = [];
  const run = async (command: string, args: string[]) => {
    calls.push(`${command} ${args.join(" ")}`);
    if (args[0] === "pr" && args[1] === "list") return '[{"number":7,"url":"https://github.com/o/r/pull/7"}]';
    if (args[0] === "diff") return "data/x.json\n";
    return "";
  };
  const forge = new GhForge(run, "main", () => undefined);
  const url = await forge.upsertPr({ branch: "watch/x", file: "data/x.json", content: "{}", title: "watch: x", body: "more" });
  assert.equal(url, "https://github.com/o/r/pull/7");
  assert.ok(calls.includes("git switch -C watch/x origin/watch/x"));
  assert.ok(calls.includes("gh pr comment 7 --body more"));
  assert.equal(calls.some((c) => c.startsWith("gh pr create")), false);
  assert.ok(calls.includes("gh workflow run validate.yml --ref watch/x"));
});

test("gh: a failed validate dispatch does not fail the PR", async () => {
  const run = async (_command: string, args: string[]) => {
    if (noPrList(args)) return "[]";
    if (args[0] === "diff") return "data/x.json\n";
    if (args[0] === "workflow") throw new Error("403");
    if (args[0] === "pr" && args[1] === "create") return "https://github.com/o/r/pull/9\n";
    return "";
  };
  const forge = new GhForge(run, "main", () => undefined);
  assert.equal(await forge.upsertPr(input), "https://github.com/o/r/pull/9");
});

test("gh: a failed PR creation deletes the branch it just pushed and reports the error", async () => {
  const calls: string[] = [];
  const run = async (command: string, args: string[]) => {
    calls.push(`${command} ${args.join(" ")}`);
    if (noPrList(args)) return "[]";
    if (args[0] === "diff") return "data/x.json\n";
    if (args[0] === "pr" && args[1] === "create") throw new Error("create failed");
    if (args[0] === "push" && args[1] === "origin") throw new Error("delete failed too");
    return "";
  };
  const forge = new GhForge(run, "main", () => undefined);
  await assert.rejects(forge.upsertPr(input), /create failed/);
  assert.ok(calls.includes("git push origin --delete watch/x"));
  assert.equal(calls.at(-1), "git switch main");
});

const input = { branch: "watch/x", file: "data/x.json", content: "{}", title: "watch: x", body: "b" };
const noPrList = (args: string[]) => args[0] === "pr" && args[1] === "list";

test("gh: a leftover branch without an open PR fails with a clear message and switches nothing", async () => {
  const calls: string[] = [];
  const run = async (command: string, args: string[]) => {
    calls.push(`${command} ${args.join(" ")}`);
    if (noPrList(args)) return "[]";
    if (args[0] === "ls-remote") return "abc123\trefs/heads/watch/x\n";
    return "";
  };
  const forge = new GhForge(run, "main", () => undefined);
  await assert.rejects(forge.upsertPr(input), /Branch watch\/x exists on origin without an open PR; delete it \(git push origin --delete watch\/x\)/);
  assert.equal(calls.some((c) => c.startsWith("git switch")), false);
});

test("gh: re-sending the same content to an open PR does nothing and returns its URL", async () => {
  const calls: string[] = [];
  const run = async (command: string, args: string[]) => {
    calls.push(`${command} ${args.join(" ")}`);
    if (noPrList(args)) return '[{"number":7,"url":"https://github.com/o/r/pull/7"}]';
    return "";
  };
  const forge = new GhForge(run, "main", () => undefined);
  assert.equal(await forge.upsertPr(input), "https://github.com/o/r/pull/7");
  assert.equal(calls.some((c) => c.startsWith("git commit") || c.startsWith("git push") || c.startsWith("gh pr comment")), false);
  assert.equal(calls.at(-1), "git switch main");
});

test("gh: unchanged content with no open PR fails", async () => {
  const run = async (_command: string, args: string[]) => (noPrList(args) ? "[]" : "");
  const forge = new GhForge(run, "main", () => undefined);
  await assert.rejects(forge.upsertPr(input), /data\/x.json is unchanged from main; there is nothing to open a PR for/);
});

test("gh: a dirty working tree stops before switching branches", async () => {
  const calls: string[] = [];
  const run = async (command: string, args: string[]) => {
    calls.push(`${command} ${args.join(" ")}`);
    if (args[0] === "status") return " M data/y.json\n";
    return "[]";
  };
  const forge = new GhForge(run, "main", () => undefined);
  await assert.rejects(forge.upsertPr(input), /working tree has uncommitted changes/);
  assert.equal(calls.some((c) => c.startsWith("git switch")), false);
});

test("gh: a failed push resets, switches back to the base and reports the push error", async () => {
  const calls: string[] = [];
  const run = async (command: string, args: string[]) => {
    calls.push(`${command} ${args.join(" ")}`);
    if (noPrList(args)) return "[]";
    if (args[0] === "diff") return "data/x.json\n";
    if (args[0] === "push") throw new Error("push rejected");
    return "";
  };
  const forge = new GhForge(run, "main", () => undefined);
  await assert.rejects(forge.upsertPr(input), /push rejected/);
  assert.ok(calls.includes("git reset --hard"));
  assert.equal(calls.at(-1), "git switch main");
});
