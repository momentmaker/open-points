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
  assert.equal(calls.at(-1), "git switch main");
});

test("gh: an open PR gets a new commit on its branch and a comment", async () => {
  const calls: string[] = [];
  const run = async (command: string, args: string[]) => {
    calls.push(`${command} ${args.join(" ")}`);
    if (args[0] === "pr" && args[1] === "list") return '[{"number":7,"url":"https://github.com/o/r/pull/7"}]';
    return "";
  };
  const forge = new GhForge(run, "main", () => undefined);
  const url = await forge.upsertPr({ branch: "watch/x", file: "data/x.json", content: "{}", title: "watch: x", body: "more" });
  assert.equal(url, "https://github.com/o/r/pull/7");
  assert.ok(calls.includes("git switch -C watch/x origin/watch/x"));
  assert.ok(calls.includes("gh pr comment 7 --body more"));
  assert.equal(calls.some((c) => c.startsWith("gh pr create")), false);
});
