import { test } from "node:test";
import assert from "node:assert/strict";
import { branchFor, ensureCleanBase, openPullRequest, type Run } from "./pr.js";

function recorder(answers: Record<string, string> = {}) {
  const calls: string[] = [];
  const run: Run = async (command, args) => {
    const line = [command, ...args].join(" ");
    calls.push(line);
    return answers[line] ?? "";
  };
  return { run, calls };
}

test("a PR is opened from a branch named after the card", async () => {
  const { run, calls } = recorder({
    "gh pr create --base main --head backfill/us-cards-chase-sapphire-reserve --title backfill: us/cards/chase/sapphire-reserve --body-file /tmp/b.md":
      "https://github.com/momentmaker/open-points/pull/7\n",
  });
  const url = await openPullRequest(run, { id: "us/cards/chase/sapphire-reserve", file: "data/us/cards/chase/sapphire-reserve.json", bodyFile: "/tmp/b.md" });
  assert.equal(url, "https://github.com/momentmaker/open-points/pull/7");
  assert.deepEqual(calls, [
    "git switch -c backfill/us-cards-chase-sapphire-reserve",
    "git add data/us/cards/chase/sapphire-reserve.json",
    "git commit -m backfill: us/cards/chase/sapphire-reserve",
    "git push -u origin backfill/us-cards-chase-sapphire-reserve",
    "gh pr create --base main --head backfill/us-cards-chase-sapphire-reserve --title backfill: us/cards/chase/sapphire-reserve --body-file /tmp/b.md",
    "git switch main",
  ]);
});

test("a PR run refuses to start from a dirty tree or another branch", async () => {
  await assert.rejects(ensureCleanBase(recorder({ "git status --porcelain": " M src/x.ts\n" }).run), /uncommitted changes/);
  await assert.rejects(
    ensureCleanBase(recorder({ "git branch --show-current": "feature\n" }).run),
    /must start on main/,
  );
  await ensureCleanBase(recorder({ "git branch --show-current": "main\n" }).run);
});

test("branch names replace path separators", () => {
  assert.equal(branchFor("jp/cards/saison/amex-platinum"), "backfill/jp-cards-saison-amex-platinum");
});
