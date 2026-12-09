import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DiskStatusStore, emptyStatus, GitStatusStore, monthlyRoom, pageStatus, pruneSeen, recordSpend, STATUS_FILES, statusFrom } from "./status.js";

test("spend is recorded per month and the room left is the cap minus it", () => {
  const status = emptyStatus();
  recordSpend(status, "2026-12-03", 4.5);
  recordSpend(status, "2026-12-20", 1.25);
  recordSpend(status, "2027-01-02", 2);
  assert.equal(monthlyRoom(status, 30, "2026-12-28"), 24.25);
  assert.equal(monthlyRoom(status, 30, "2027-01-05"), 28);
});

test("the room left never goes below zero", () => {
  const status = emptyStatus();
  recordSpend(status, "2026-12-03", 31);
  assert.equal(monthlyRoom(status, 30, "2026-12-04"), 0);
});

test("seen posts older than the limit are dropped", () => {
  const status = emptyStatus();
  status.feedsSeen = { old: "2026-08-01", recent: "2026-11-20" };
  pruneSeen(status, "2026-12-01", 90);
  assert.deepEqual(Object.keys(status.feedsSeen), ["recent"]);
});

test("skipped posts older than the limit are dropped with the seen ones", () => {
  const status = emptyStatus();
  const post = { title: "t", link: "https://blog.test/t", published: null, skip: "rumor" as const, by: "title" as const };
  status.feedsSkipped = { old: { ...post, seen: "2026-08-01" }, recent: { ...post, seen: "2026-11-20" } };
  pruneSeen(status, "2026-12-01", 90);
  assert.deepEqual(Object.keys(status.feedsSkipped), ["recent"]);
});

test("a page's status starts blank", () => {
  assert.deepEqual(pageStatus(emptyStatus(), "https://x"), { hash: null, checked: null, changed: null, saved: null, failing: false, okStreak: 0 });
});

test("status is read from its files, and a missing file reads as empty", () => {
  const files: Record<string, string> = { "last-verified.json": '{"us/cards/amex/gold":"2026-12-07"}', "spend.json": '{"2026-12":6.72}' };
  const status = statusFrom((file) => files[file] ?? null);
  assert.deepEqual(STATUS_FILES, ["last-verified.json", "pages.json", "feeds-seen.json", "feeds-skipped.json", "spend.json"]);
  assert.deepEqual(status, { ...emptyStatus(), lastVerified: { "us/cards/amex/gold": "2026-12-07" }, spend: { "2026-12": 6.72 } });
});

test("the disk store round-trips status", async () => {
  const store = new DiskStatusStore(mkdtempSync(join(tmpdir(), "status-")));
  const status = emptyStatus();
  status.lastVerified["us/cards/amex/gold"] = "2026-12-01";
  await store.save(status, "watch: pages");
  assert.deepEqual(await store.load(), status);
});

test("the git store checks out the status branch, writes the four files and pushes", async () => {
  const calls: string[] = [];
  const run = async (command: string, args: string[]) => {
    calls.push(`${command} ${args.join(" ")}`);
    if (args.includes("--porcelain")) return " M pages.json\n";
    return "";
  };
  const dir = mkdtempSync(join(tmpdir(), "status-git-"));
  const store = new GitStatusStore(run, dir);
  await store.load();
  await store.save(emptyStatus(), "watch: pages 2026-12-01");
  assert.equal(calls[0], "git fetch origin status");
  assert.ok(calls.some((c) => c.startsWith(`git worktree add -B status ${dir} origin/status`)));
  assert.ok(calls.includes(`git -C ${dir} add last-verified.json pages.json feeds-seen.json feeds-skipped.json spend.json`));
  assert.ok(calls.includes(`git -C ${dir} commit -m watch: pages 2026-12-01`));
  assert.ok(calls.includes(`git -C ${dir} push origin status`));
});

test("the git store starts an empty status branch when none exists", async () => {
  const calls: string[] = [];
  const run = async (command: string, args: string[]) => {
    calls.push(`${command} ${args.join(" ")}`);
    if (args[0] === "fetch") throw new Error("couldn't find remote ref status");
    return "";
  };
  const dir = mkdtempSync(join(tmpdir(), "status-git-"));
  assert.deepEqual(await new GitStatusStore(run, dir).load(), emptyStatus());
  assert.ok(calls.includes(`git worktree add --orphan -b status ${dir}`));
});

test("a fetch failure other than a missing branch fails loudly", async () => {
  const calls: string[] = [];
  const run = async (command: string, args: string[]) => {
    calls.push(`${command} ${args.join(" ")}`);
    if (args[0] === "fetch") throw new Error("Could not resolve host: github.com");
    return "";
  };
  const dir = mkdtempSync(join(tmpdir(), "status-git-"));
  await assert.rejects(new GitStatusStore(run, dir).load(), /Could not resolve host: github\.com/);
  assert.ok(!calls.some((c) => c.includes("--orphan")));
});

test("an unchanged status makes no commit or push", async () => {
  const calls: string[] = [];
  const run = async (command: string, args: string[]) => {
    calls.push(`${command} ${args.join(" ")}`);
    return "";
  };
  const dir = mkdtempSync(join(tmpdir(), "status-git-"));
  await new GitStatusStore(run, dir).save(emptyStatus(), "watch: pages");
  assert.ok(!calls.some((c) => c.includes(" commit ") || c.includes(" push ")));
});
