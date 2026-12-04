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
    "git diff --cached --name-only": "data/us/cards/chase/sapphire-reserve.json\n",
    "gh pr create --base main --head backfill/us-cards-chase-sapphire-reserve --title backfill: us/cards/chase/sapphire-reserve --body-file /tmp/b.md":
      "https://github.com/momentmaker/open-points/pull/7\n",
  });
  const url = await openPullRequest(run, { id: "us/cards/chase/sapphire-reserve", file: "data/us/cards/chase/sapphire-reserve.json", bodyFile: "/tmp/b.md" });
  assert.equal(url, "https://github.com/momentmaker/open-points/pull/7");
  assert.deepEqual(calls, [
    "git branch --list backfill/us-cards-chase-sapphire-reserve",
    "git switch -c backfill/us-cards-chase-sapphire-reserve",
    "git add data/us/cards/chase/sapphire-reserve.json",
    "git diff --cached --name-only",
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

const onMain = { "git branch --show-current": "main\n" };

test("a PR run refuses to start from a main that differs from origin/main", async () => {
  const { run } = recorder({ ...onMain, "git rev-parse main": "aaa\n", "git rev-parse origin/main": "bbb\n" });
  await assert.rejects(ensureCleanBase(run), /^Error: local main is not the same as origin\/main; run git pull and retry$/);
});

test("a PR run fetches origin/main and starts when main matches it", async () => {
  const { run, calls } = recorder({ ...onMain, "git rev-parse main": "aaa\n", "git rev-parse origin/main": "aaa\n" });
  await ensureCleanBase(run);
  assert.deepEqual(calls.slice(-3), ["git fetch origin main", "git rev-parse main", "git rev-parse origin/main"]);
});

test("branch names replace path separators", () => {
  assert.equal(branchFor("jp/cards/saison/amex-platinum"), "backfill/jp-cards-saison-amex-platinum");
});

const OPTS = { id: "us/cards/chase/sapphire-reserve", file: "data/us/cards/chase/sapphire-reserve.json", bodyFile: "/tmp/b.md" };

test("a failed push still returns to main", async () => {
  const calls: string[] = [];
  const run: Run = async (command, args) => {
    const line = [command, ...args].join(" ");
    calls.push(line);
    if (line.startsWith("git push")) throw new Error("permission denied");
    return line === "git diff --cached --name-only" ? OPTS.file : "";
  };
  await assert.rejects(openPullRequest(run, OPTS), /permission denied/);
  assert.equal(calls.at(-1), "git switch main");
});

test("an unchanged file opens no PR and returns to main", async () => {
  const { run, calls } = recorder();
  await assert.rejects(openPullRequest(run, OPTS), /unchanged/);
  assert.equal(calls.some((c) => c.startsWith("git commit")), false);
  assert.deepEqual(calls.slice(-2), ["git switch main", "git branch -D backfill/us-cards-chase-sapphire-reserve"]);
});

test("a leftover branch from an earlier attempt stops the run before anything changes", async () => {
  const { run, calls } = recorder({ "git branch --list backfill/us-cards-chase-sapphire-reserve": "  backfill/us-cards-chase-sapphire-reserve\n" });
  await assert.rejects(openPullRequest(run, OPTS), /already exists/);
  assert.deepEqual(calls, ["git branch --list backfill/us-cards-chase-sapphire-reserve"]);
});

test("a leads PR uses its own branch and title", async () => {
  const { run, calls } = recorder({ "git diff --cached --name-only": "data/x.json\n", "git branch --list leads/us-cards-amex-platinum": "" });
  await openPullRequest(run, { id: "us/cards/amex/platinum", file: "data/x.json", bodyFile: "/tmp/b.md", kind: "leads" });
  assert.ok(calls.includes("git switch -c leads/us-cards-amex-platinum"));
  assert.ok(calls.some((c) => c.includes("--title leads: us/cards/amex/platinum")));
  assert.equal(branchFor("us/cards/amex/platinum", "leads"), "leads/us-cards-amex-platinum");
});

test("a PR with several files stages each of them", async () => {
  const calls: string[] = [];
  const run = async (command: string, args: string[]) => {
    calls.push(`${command} ${args.join(" ")}`);
    if (args[0] === "diff") return "data/a.json\n";
    if (args[0] === "pr") return "https://github.com/o/r/pull/1\n";
    return "";
  };
  await openPullRequest(run, { id: "us/programs/amex-mr", files: ["data/a.json", "data/b.json"], bodyFile: "/tmp/b.md", kind: "partners" });
  assert.ok(calls.includes("git add data/a.json data/b.json"));
  assert.ok(calls.some((c) => c.startsWith("git switch -c partners/us-programs-amex-mr")));
});
