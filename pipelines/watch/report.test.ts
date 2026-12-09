import { test } from "node:test";
import assert from "node:assert/strict";
import { CARD, CARD2, PROGRAM } from "./fixtures.js";
import { buildReport, formatReport, parseRuns, readStatusBranch, type ReportInput } from "./report.js";
import { emptyStatus, type WatchConfig } from "./status.js";

const CONFIG: WatchConfig = { monthly_cap_usd: 50, pages_run_usd: 10, feeds_run_usd: 3, stale_days: 14, feeds_seen_days: 90 };

function input(over: Partial<ReportInput> = {}): ReportInput {
  return { today: "2026-12-30", targets: [CARD, CARD2, PROGRAM], skipped: [], status: emptyStatus(), config: CONFIG, runs: [], ...over };
}

test("each card's age comes from last-verified and each program's from its page's last check", () => {
  const status = emptyStatus();
  status.lastVerified[CARD.id] = "2026-12-21";
  status.pages[PROGRAM.url] = { hash: "h", checked: "2026-12-28", changed: null, saved: null, failing: false, okStreak: 1 };
  const { verified } = buildReport(input({ status }));
  assert.deepEqual(verified, [
    { id: CARD2.id, kind: "card", last: null, ageDays: null },
    { id: CARD.id, kind: "card", last: "2026-12-21", ageDays: 9 },
    { id: PROGRAM.id, kind: "program", last: "2026-12-28", ageDays: 2 },
  ]);
});

test("a card is stale only past the watcher's threshold, as the watcher counts it", () => {
  const status = emptyStatus();
  status.lastVerified[CARD.id] = "2026-12-16";
  status.lastVerified[CARD2.id] = "2026-12-15";
  assert.deepEqual(buildReport(input({ status })).stale.map((s) => s.id), [CARD2.id]);
});

test("a card or program never verified is listed apart from the stale ones", () => {
  const report = buildReport(input());
  assert.deepEqual(report.never.map((v) => v.id), [CARD.id, CARD2.id, PROGRAM.id]);
  assert.deepEqual(report.stale, []);
});

test("failing pages say whether they ever succeeded and whether they are still watched", () => {
  const status = emptyStatus();
  status.pages[CARD.url] = { hash: null, checked: null, changed: null, saved: null, failing: true, okStreak: 0 };
  status.pages[PROGRAM.url] = { hash: "h", checked: "2026-12-14", changed: null, saved: null, failing: true, okStreak: 0 };
  status.pages["https://old.example/retired"] = { hash: null, checked: null, changed: null, saved: null, failing: true, okStreak: 0 };
  status.pages[CARD2.url] = { hash: "h", checked: "2026-12-28", changed: null, saved: null, failing: false, okStreak: 4 };
  assert.deepEqual(buildReport(input({ status })).failing, [
    { url: "https://old.example/retired", id: null, lastOk: null, watched: false },
    { url: CARD.url, id: CARD.id, lastOk: null, watched: true },
    { url: PROGRAM.url, id: PROGRAM.id, lastOk: "2026-12-14", watched: true },
  ]);
});

test("watched pages the watcher has not tried yet are counted", () => {
  const status = emptyStatus();
  status.pages[CARD.url] = { hash: "h", checked: "2026-12-28", changed: null, saved: null, failing: false, okStreak: 1 };
  assert.equal(buildReport(input({ status })).unchecked, 2);
});

test("spend is this month's total against the monthly cap", () => {
  const status = emptyStatus();
  status.spend = { "2026-11": 20, "2026-12": 6.72 };
  assert.deepEqual(buildReport(input({ status })).spend, { month: "2026-12", usd: 6.72, capUsd: 50 });
});

const SKIPPED_PROGRAM = { target: PROGRAM, skip: { host: "global.americanexpress.com", reason: "the host resets every non-browser connection", since: "2026-12-09" } };

test("a page the skip list names is not watched: not stale, not never verified, not failing", () => {
  const status = emptyStatus();
  status.pages[PROGRAM.url] = { hash: null, checked: "2026-11-01", changed: null, saved: null, failing: true, okStreak: 0 };
  const report = buildReport(input({ targets: [CARD, CARD2], skipped: [SKIPPED_PROGRAM], status }));
  assert.ok(!report.verified.some((v) => v.id === PROGRAM.id));
  assert.deepEqual(report.failing, []);
  assert.deepEqual(report.notWatched, [{ id: PROGRAM.id, url: PROGRAM.url, reason: "the host resets every non-browser connection", since: "2026-12-09" }]);
});

test("the printed report shows each skipped page as not watched with its reason", () => {
  const text = formatReport(buildReport(input({ targets: [CARD, CARD2], skipped: [SKIPPED_PROGRAM] })));
  assert.match(text, /Not watched: 1\n {2}us\/programs\/amex-mr {2}https:\/\/global\.americanexpress\.com\/rewards: not watched: the host resets every non-browser connection \(since 2026-12-09\)/);
});

test("gh run list output becomes run summaries, newest first", () => {
  const json = JSON.stringify([
    { createdAt: "2026-12-07T17:44:43Z", conclusion: "success", status: "completed", event: "schedule", url: "https://x/1" },
    { createdAt: "2026-12-09T21:30:33Z", conclusion: "", status: "in_progress", event: "workflow_dispatch", url: "https://x/2" },
  ]);
  assert.deepEqual(parseRuns("watch-pages.yml", json), [
    { workflow: "watch-pages.yml", date: "2026-12-09", event: "workflow_dispatch", result: "in_progress", url: "https://x/2" },
    { workflow: "watch-pages.yml", date: "2026-12-07", event: "schedule", result: "success", url: "https://x/1" },
  ]);
});

test("the printed report names stale cards, failing pages, runs and spend", () => {
  const status = emptyStatus();
  status.lastVerified[CARD.id] = "2026-12-01";
  status.pages[PROGRAM.url] = { hash: null, checked: null, changed: null, saved: null, failing: true, okStreak: 0 };
  status.spend = { "2026-12": 6.72 };
  const runs = [
    { workflow: "watch-pages.yml", date: "2026-12-28", event: "schedule", result: "success", url: "https://x/1" },
    { workflow: "watch-feeds.yml", date: "2026-12-29", event: "schedule", result: "failure", url: "https://x/2" },
  ];
  const text = formatReport(buildReport(input({ status, runs })));
  assert.match(text, /Watch report, 2026-12-30/);
  assert.match(text, /Stale \(not verified for more than 14 days\): 1\n {2}29 days {2}us\/cards\/amex\/gold/);
  assert.match(text, /Never verified: 2/);
  assert.doesNotMatch(text, /never {2,}us\/cards\/amex\/green/);
  assert.match(text, /never succeeded {2}https:\/\/global\.americanexpress\.com\/rewards \(us\/programs\/amex-mr\)/);
  assert.match(text, /watch-feeds\.yml: 0 of 1 recent runs succeeded\n {4}2026-12-29 {2}failure {2}schedule {2}https:\/\/x\/2/);
  assert.match(text, /\$6\.72 of \$50\.00 \(13%\)/);
});

test("a section with nothing to report says so, and missing run data is explained", () => {
  const status = emptyStatus();
  status.lastVerified[CARD.id] = "2026-12-29";
  status.lastVerified[CARD2.id] = "2026-12-29";
  status.pages[PROGRAM.url] = { hash: "h", checked: "2026-12-29", changed: null, saved: null, failing: false, okStreak: 1 };
  const text = formatReport(buildReport(input({ status, runs: [], runsError: "gh: not logged in" })));
  assert.match(text, /Stale \(not verified for more than 14 days\): none/);
  assert.match(text, /Failing pages: none/);
  assert.match(text, /Runs could not be listed: gh: not logged in/);
});

test("the status branch is fetched and read with git show, a missing file reading as empty", async () => {
  const calls: string[] = [];
  const run = async (command: string, args: string[]) => {
    calls.push(`${command} ${args.join(" ")}`);
    if (args[0] === "show" && args[1] === "origin/status:spend.json") return '{"2026-12":6.72}';
    if (args[0] === "show") throw new Error("fatal: path 'pages.json' does not exist in 'origin/status'");
    return "";
  };
  const read = await readStatusBranch(run);
  assert.equal(calls[0], "git fetch origin status");
  assert.ok("status" in read && read.status.spend["2026-12"] === 6.72);
});

test("a failed fetch falls back to the local copy of the status branch, with a warning", async () => {
  const run = async (_command: string, args: string[]) => {
    if (args[0] === "fetch") throw new Error("Could not resolve host: github.com");
    return args[0] === "show" ? "{}" : "";
  };
  const read = await readStatusBranch(run);
  assert.ok("status" in read);
  assert.match(read.warning ?? "", /reads the local origin\/status: Could not resolve host/);
});

test("with no fetch and no local status branch, the status is reported unavailable instead of thrown", async () => {
  const run = async (_command: string, args: string[]) => {
    if (args[0] === "fetch") throw new Error("Could not resolve host: github.com");
    if (args[0] === "rev-parse") throw new Error("");
    return "";
  };
  const read = await readStatusBranch(run);
  assert.ok("unavailable" in read);
  assert.match(read.unavailable, /status branch is unavailable/);
});
