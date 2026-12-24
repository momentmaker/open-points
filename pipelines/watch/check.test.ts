import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Timeline } from "../../src/replay.js";
import { BudgetExceededError } from "../extract/budget.js";
import { formatJson } from "../../src/canonical.js";
import { minimalPdf } from "../charts/fixtures.js";
import { blobKey } from "./blob.js";
import { checkPage, dropUnwatched, runPages, type PageDeps } from "./check.js";
import { upsertIssue } from "./forge.js";
import { loadWatchTargets, type SkippedTarget, type WatchTarget } from "./targets.js";
import { CARD, CARD2, deps, earnRate, extraction, OLD_PAGE, NEW_PAGE, PROGRAM, RULES, seen, TIMELINE_WITH_EARN } from "./fixtures.js";
import { LivePageReader, type LiveRead } from "./live.js";
import { hashText, normalizePage } from "./normalize.js";
import { ScriptedTriage } from "./triage.js";

test("an unchanged page is verified without any model call", async () => {
  const d = deps({ page: { ok: true, text: OLD_PAGE } });
  await seen(d, OLD_PAGE);
  assert.equal(await checkPage(CARD, d), "unchanged");
  assert.equal(d.status.lastVerified[CARD.id], "2026-12-07");
  assert.equal(d.extractCalls.length, 0);
});

test("a cosmetic change moves the hash and runs no extraction", async () => {
  const d = deps({ triage: new ScriptedTriage([{ verdict: "cosmetic", reason: "a promo banner changed" }]) });
  await seen(d, OLD_PAGE);
  assert.equal(await checkPage(CARD, d), "cosmetic");
  assert.equal(d.extractCalls.length, 0);
  assert.equal(d.forge.prs.size, 0);
  assert.equal(d.status.pages[CARD.url].hash, hashText(normalizePage(NEW_PAGE, "www.americanexpress.com", RULES)));
});

test("a substantive change with a new fee opens a draft PR with a watcher event", async () => {
  const d = deps();
  await seen(d, OLD_PAGE);
  assert.equal(await checkPage(CARD, d), "changed");
  const pr = d.forge.prs.get("watch/us-cards-amex-gold");
  const timeline = JSON.parse(pr?.content ?? "{}") as Timeline;
  assert.deepEqual(timeline.events[0].effective, { not_before: "2026-11-30", not_after: "2026-12-07" });
  assert.equal(timeline.events[0].sources[0].archive_url, "https://web.archive.org/web/20261207060000/https://www.americanexpress.com/gold/");
  assert.match(pr?.bodies[0] ?? "", /the annual fee changed/);
  assert.match(pr?.bodies[0] ?? "", /\$325 → \$350/);
});

test("a check after the watcher changes how it reads a page is dated like a first check", async () => {
  const d = deps();
  await seen(d, OLD_PAGE);
  d.status.pages[CARD.url].rendered = false;
  assert.equal(await checkPage({ ...CARD, render: true }, d), "baseline");
  const pr = d.forge.prs.get("watch/us-cards-amex-gold");
  const timeline = JSON.parse(pr?.content ?? "{}") as Timeline;
  assert.deepEqual(timeline.events[0].effective, { not_before: "2024-07-25", not_after: "2026-12-07" });
  assert.equal(timeline.events[0].note, "Seen by the watcher's first check on 2026-12-07 since it changed how it reads the page; our data's last recorded date before that was 2024-07-25.");
  assert.match(pr?.bodies[0] ?? "", /since it changed how it reads the page/);
  assert.equal(d.status.pages[CARD.url].rendered, true);
});

test("a page status from before the watcher recorded how it read the page is checked as usual and starts the record", async () => {
  const d = deps();
  await seen(d, OLD_PAGE);
  assert.equal(await checkPage(CARD, d), "changed");
  assert.equal(d.status.pages[CARD.url].rendered, false);
});

test("a failed read after a reading change keeps the change pending", async () => {
  const d = deps({ page: { ok: false, reason: "status 403" } });
  await seen(d, OLD_PAGE);
  d.status.pages[CARD.url].rendered = false;
  assert.equal(await checkPage({ ...CARD, render: true }, d), "failed");
  assert.equal(d.status.pages[CARD.url].rendered, false);
});

test("a substantive change whose facts match our data is just verified", async () => {
  const d = deps({ extracted: extraction(32500) });
  await seen(d, OLD_PAGE);
  assert.equal(await checkPage(CARD, d), "verified");
  assert.equal(d.forge.prs.size, 0);
  assert.equal(d.status.lastVerified[CARD.id], "2026-12-07");
});

test("a second change while the watcher PR is open is built on the PR's file", async () => {
  const d = deps();
  await seen(d, OLD_PAGE);
  await checkPage(CARD, d);
  const third = NEW_PAGE.replace(/\$350/g, "$375");
  const again = { ...d, pages: { read: async (): Promise<LiveRead> => ({ ok: true, text: third }) }, triage: new ScriptedTriage([{ verdict: "substantive", reason: "fee again" }]), today: "2026-12-14", extractor: { extract: async () => extraction(37500) } };
  assert.equal(await checkPage(CARD, again), "changed");
  const timeline = JSON.parse(d.forge.prs.get("watch/us-cards-amex-gold")?.content ?? "{}") as Timeline;
  assert.deepEqual(timeline.events.map((e) => (e.changes[0] as { to: { amount: number } }).to.amount), [35000, 37500]);
});

test("a program page change opens an issue, not a PR", async () => {
  const d = deps();
  await d.blobs.put(blobKey(PROGRAM.url), "old partners");
  d.status.pages[PROGRAM.url] = { hash: "old", checked: "2026-11-30", changed: null, saved: null, failing: false, okStreak: 0 };
  assert.equal(await checkPage(PROGRAM, d), "program-change");
  assert.equal(d.forge.issues[0].title, "Program page changed: us/programs/amex-mr");
  assert.equal(d.forge.prs.size, 0);
});

test("a chart page change opens a chart issue, not a PR", async () => {
  const CHART: WatchTarget = { kind: "chart", id: "global/award-charts/aeroplan", file: "data/global/award-charts/aeroplan.json", name: "Aeroplan award chart", url: "https://www.aircanada.com/chart", render: false, program: null };
  const d = deps({ readMain: () => JSON.stringify({ $schema: "x", id: CHART.id, initial: { effective: "2026-12-08", state: {}, sources: [] }, events: [] }) });
  await d.blobs.put(blobKey(CHART.url), "old chart");
  d.status.pages[CHART.url] = { hash: "old", checked: "2026-11-30", changed: null, saved: null, failing: false, okStreak: 0 };
  assert.equal(await checkPage(CHART, d), "program-change");
  assert.equal(d.forge.issues[0].title, "Award chart page changed: global/award-charts/aeroplan (https://www.aircanada.com/chart)");
  assert.equal(d.forge.prs.size, 0);
  assert.doesNotMatch(d.forge.issues[0].body, /secondary/);
});

const chartTimeline = (id: string) => () => JSON.stringify({ $schema: "x", id, initial: { effective: "2026-12-08", state: {}, sources: [] }, events: [] });
const previously = async (d: ReturnType<typeof deps>, url: string, text: string) => {
  await d.blobs.put(blobKey(url), text);
  d.status.pages[url] = { hash: "old", checked: "2026-11-30", changed: null, saved: null, failing: false, okStreak: 0 };
};

test("a PDF chart page is read through pdfText and its change opens the chart issue", async () => {
  const PDF_CHART: WatchTarget = { kind: "chart", id: "global/award-charts/air-china-phoenixmiles", file: "data/global/award-charts/air-china-phoenixmiles.json", name: "PhoenixMiles award chart", url: "https://www.airchina.com.cn/chart.pdf", render: false, program: null };
  const pdfOnly = {
    get: async () => { throw new Error("a PDF must not go through the HTML fetch"); },
    getBytes: async () => ({ status: 200, bytes: minimalPdf("Business 75,000 miles one way.\n".repeat(15)) }),
  };
  const noRender = { renderUrl: async (): Promise<string> => { throw new Error("a PDF must not be rendered"); } };
  const d = deps({ pages: new LivePageReader(pdfOnly, noRender, { allowed: async () => true }), readMain: chartTimeline(PDF_CHART.id) });
  await previously(d, PDF_CHART.url, "Business 70,000 miles one way.");
  assert.equal(await checkPage(PDF_CHART, d), "program-change");
  assert.equal(d.forge.issues[0].title, "Award chart page changed: global/award-charts/air-china-phoenixmiles (https://www.airchina.com.cn/chart.pdf)");
  assert.match(d.forge.issues[0].body, /\+ Business 75,000 miles one way\./);
});

test("a blog chart page change opens the chart issue marking the source as secondary", async () => {
  const BLOG_CHART: WatchTarget = { kind: "chart", id: "global/award-charts/aadvantage", file: "data/global/award-charts/aadvantage.json", name: "AAdvantage award chart", url: "https://awardwallet.example/aa-award-chart/", render: false, program: null, secondary: true };
  const d = deps({ readMain: chartTimeline(BLOG_CHART.id) });
  await previously(d, BLOG_CHART.url, "old chart");
  assert.equal(await checkPage(BLOG_CHART, d), "program-change");
  assert.equal(d.forge.issues[0].title, "Award chart page changed: global/award-charts/aadvantage (https://awardwallet.example/aa-award-chart/)");
  assert.match(d.forge.issues[0].body, /blog source \(secondary\)/);
});

const CONFIG = { monthly_cap_usd: 30, pages_run_usd: 10, feeds_run_usd: 3, stale_days: 14, feeds_seen_days: 90 };
const ROBOTS_DOWN: LiveRead = { ok: false, reason: "fetch failed: robots.txt unavailable (fetch failed)" };
const readsOk = (d: ReturnType<typeof deps>, today: string, failing: string[] = []) => ({
  ...d,
  today,
  pages: { read: async (t: WatchTarget): Promise<LiveRead> => (failing.includes(t.url) ? ROBOTS_DOWN : { ok: true, text: OLD_PAGE }) },
});
const amexIssue = (d: ReturnType<typeof deps>) => d.forge.issues.find((i) => i.title === "Watch failure: www.americanexpress.com");

test("a failed read is recorded as failing and does not verify the card", async () => {
  const d = deps({ page: { ok: false, reason: "status 403" } });
  await seen(d, OLD_PAGE);
  assert.equal(await checkPage(CARD, d), "failed");
  assert.equal(d.status.pages[CARD.url].failing, true);
  assert.equal(d.status.lastVerified[CARD.id], undefined);
});

test("pages that fail on one site share one failure issue, named for the site", async () => {
  const d = deps({ page: ROBOTS_DOWN });
  await runPages([CARD, CARD2], d, CONFIG, () => 0);
  assert.deepEqual(d.forge.issues.map((i) => i.title), ["Watch failure: www.americanexpress.com"]);
  const body = d.forge.issues[0].body;
  assert.match(body, /^2026-12-07: 2 pages on www\.americanexpress\.com could not be checked\./);
  assert.equal(body.split("robots.txt unavailable").length - 1, 1);
  assert.match(body, /- us\/cards\/amex\/gold: https:\/\/www\.americanexpress\.com\/gold\//);
  assert.match(body, /- us\/cards\/amex\/green: https:\/\/www\.americanexpress\.com\/green\//);  assert.doesNotMatch(body, /Page text/);
});

test("a site still failing on the next run gets a comment on its issue, not a new issue", async () => {
  const d = deps({ page: ROBOTS_DOWN });
  await runPages([CARD, CARD2], d, CONFIG, () => 0);
  await runPages([CARD, CARD2], { ...d, today: "2026-12-14" }, CONFIG, () => 0);
  assert.equal(d.forge.issues.length, 1);
  assert.equal(d.forge.issues[0].comments.length, 1);
  assert.match(d.forge.issues[0].comments[0], /^2026-12-14: 2 pages/);
});

test("a site's failure issue closes once every page on it has read successfully three times in a row", async () => {
  const d = deps({ page: ROBOTS_DOWN });
  await seen(d, OLD_PAGE);
  await runPages([CARD, CARD2], d, CONFIG, () => 0);
  for (const day of ["2026-12-14", "2026-12-21"]) await runPages([CARD, CARD2], readsOk(d, day), CONFIG, () => 0);
  assert.equal(amexIssue(d)?.open, true);
  await runPages([CARD, CARD2], readsOk(d, "2026-12-28"), CONFIG, () => 0);
  assert.equal(amexIssue(d)?.open, false);
  assert.match(amexIssue(d)?.comments.at(-1) ?? "", /Every page on www\.americanexpress\.com has read successfully 3 times in a row/);
});

test("a site's failure issue stays open while another page on it still fails", async () => {
  const d = deps({ page: ROBOTS_DOWN });
  await seen(d, OLD_PAGE);
  await runPages([CARD, CARD2], d, CONFIG, () => 0);
  for (const day of ["2026-12-14", "2026-12-21", "2026-12-28"]) await runPages([CARD, CARD2], readsOk(d, day, [CARD2.url]), CONFIG, () => 0);
  assert.equal(amexIssue(d)?.open, true);
  assert.equal(d.status.pages[CARD.url].failing, false);
  assert.match(amexIssue(d)?.comments.at(-1) ?? "", /^2026-12-28: 1 page on www\.americanexpress\.com could not be checked\./);
});

test("a GitHub error while closing a failure issue doesn't fail the run, and the next run closes it", async () => {
  const d = deps({ page: ROBOTS_DOWN });
  await seen(d, OLD_PAGE);
  await runPages([CARD], d, CONFIG, () => 0);
  const close = d.forge.closeIssue.bind(d.forge);
  d.forge.closeIssue = async () => {
    throw new Error("github is down");
  };
  const logs: string[] = [];
  for (const day of ["2026-12-14", "2026-12-21", "2026-12-28"]) await runPages([CARD], { ...readsOk(d, day), log: (line: string) => logs.push(line) }, CONFIG, () => 0);
  assert.equal(d.status.lastVerified[CARD.id], "2026-12-28");
  assert.equal(amexIssue(d)?.open, true);
  assert.match(logs.join("\n"), /www\.americanexpress\.com: could not close the failure issue: github is down/);
  d.forge.closeIssue = close;
  await runPages([CARD], readsOk(d, "2027-01-04"), CONFIG, () => 0);
  assert.equal(amexIssue(d)?.open, false);
});

const loaded = (targets: WatchTarget[], skipped: SkippedTarget[] = []) => ({ targets, skipped, complete: true, keep: new Set<string>() });

function chartsRoot(targetsJson: string): string {
  const root = mkdtempSync(join(tmpdir(), "drop-"));
  mkdirSync(join(root, "data/global/award-charts"), { recursive: true });
  mkdirSync(join(root, "pipelines/charts"), { recursive: true });
  writeFileSync(join(root, "pipelines/charts/targets.json"), targetsJson);
  return root;
}

function failingChartPage(d: PageDeps, url: string): void {
  d.status.pages[url] = { hash: "h", checked: "2026-11-30", changed: null, saved: null, failing: true, okStreak: 0 };
}

test("pages the data no longer links are dropped from the status", async () => {
  const d = deps();
  await seen(d, OLD_PAGE);
  d.status.pages["https://www.capitalone.com/small-business/credit-cards/spark-miles/"] = { hash: null, checked: null, changed: null, saved: "2026-12-02", failing: false, okStreak: 0 };
  assert.deepEqual(await dropUnwatched(loaded([CARD]), d), ["https://www.capitalone.com/small-business/credit-cards/spark-miles/"]);
  assert.deepEqual(Object.keys(d.status.pages), [CARD.url]);
});

test("a broken charts targets.json drops nothing", async (t) => {
  t.mock.method(console, "warn", () => {});
  const d = deps();
  failingChartPage(d, "https://www.aircanada.com/chart");
  await upsertIssue(d.forge, "Watch failure: www.aircanada.com", "blank page");
  assert.deepEqual(await dropUnwatched(loadWatchTargets(chartsRoot("{ not json"), { render: [] }), d), []);
  assert.ok(d.status.pages["https://www.aircanada.com/chart"]);
  assert.equal(d.forge.issues[0].open, true);
});

test("a chart whose data file is missing keeps its pages", async () => {
  const d = deps();
  failingChartPage(d, "https://www.aircanada.com/chart");
  const root = chartsRoot(JSON.stringify({ "global/programs/aeroplan": { name: "Aeroplan", pages: [{ url: "https://www.aircanada.com/chart", kind: "official-page", render: false }] } }));
  assert.deepEqual(await dropUnwatched(loadWatchTargets(root, { render: [] }), d), []);
  assert.ok(d.status.pages["https://www.aircanada.com/chart"]);
});

test("a dropped page's open failure issue is closed", async () => {
  const d = deps({ page: { ok: false, reason: "blank page" } });
  await runPages([CARD2], d, CONFIG, () => 0);
  await dropUnwatched(loaded([CARD]), d);
  assert.equal(d.forge.issues[0].open, false);
  assert.match(d.forge.issues[0].comments.at(-1) ?? "", /- https:\/\/www\.americanexpress\.com\/green\/: the data no longer links this page/);
});

test("a page the skip list names is dropped, and its failure issue is closed with the reason", async () => {
  const d = deps({ page: { ok: false, reason: "blank page" } });
  await runPages([CARD2], d, CONFIG, () => 0);
  const skip = { host: "www.americanexpress.com", reason: "the host serves a blank form to plain fetches", since: "2026-12-09" };
  assert.deepEqual(await dropUnwatched(loaded([CARD], [{ target: CARD2, skip }]), d), [CARD2.url]);
  assert.equal(d.forge.issues[0].open, false);
  assert.match(d.forge.issues[0].comments.at(-1) ?? "", /- https:\/\/www\.americanexpress\.com\/green\/: no longer checked: the host serves a blank form to plain fetches \(watch\/hosts\.json, since 2026-12-09\)/);
});

test("a dropped page leaves its site's issue open while another page there still fails", async () => {
  const d = deps({ page: { ok: false, reason: "blank page" } });
  await runPages([CARD, CARD2], d, CONFIG, () => 0);
  assert.deepEqual(await dropUnwatched(loaded([CARD]), d), [CARD2.url]);
  assert.equal(amexIssue(d)?.open, true);
});

test("a dropped page whose failure issue can't be closed stays, to be closed next run", async () => {
  const d = deps({ page: { ok: false, reason: "blank page" } });
  await runPages([CARD2], d, CONFIG, () => 0);
  d.forge.closeIssue = async () => {
    throw new Error("gh: HTTP 502");
  };
  assert.deepEqual(await dropUnwatched(loaded([CARD]), d), []);
  assert.ok(d.status.pages[CARD2.url]);
});

test("a page that isn't the card's page is a failure, not a verification", async () => {
  const d = deps({ extracted: extraction(null, false) });
  await seen(d, OLD_PAGE);
  assert.equal(await checkPage(CARD, d), "failed");
  assert.match(d.status.pages[CARD.url].failure ?? "", /doesn't look like this card's page/);
});

test("the failure issue shows how a page that isn't the card's page began, in a code span with no backticks", async () => {
  const text = "Interstitial   Link `menu` @someone\n" + "x".repeat(400);
  const d = deps({ page: { ok: true, text }, extracted: extraction(null, false) });
  await runPages([CARD], d, CONFIG, () => 0);
  const body = d.forge.issues[0].body;
  const excerpt = "Interstitial Link menu @someone " + "x".repeat(300 - "Interstitial Link menu @someone ".length);
  assert.ok(body.includes(`  Page text (${text.length} characters) began: \`${excerpt}…\``), body);
});

test("a page that passes again drops the page text kept from its failure", async () => {
  const d = deps({ page: { ok: true, text: OLD_PAGE }, extracted: extraction(null, false) });
  assert.equal(await checkPage(CARD, d), "failed");
  assert.ok(d.status.pages[CARD.url].pageStart);
  const again = { ...d, extractor: { extract: async () => extraction(32500) } };
  assert.equal(await checkPage(CARD, again), "baseline");
  assert.equal(d.status.pages[CARD.url].pageStart, undefined);
});

test("the first run stores the baseline and checks it against our data", async () => {
  const d = deps({ page: { ok: true, text: OLD_PAGE }, extracted: extraction(32500) });
  assert.equal(await checkPage(CARD, d), "baseline");
  assert.equal(d.extractCalls.length, 1);
  assert.notEqual(await d.blobs.get(blobKey(CARD.url)), null);
  assert.equal(d.status.lastVerified[CARD.id], "2026-12-07");
});

test("the first run opens a PR when the live page differs from our data, dated from the last date our data records", async () => {
  const d = deps({ page: { ok: true, text: NEW_PAGE }, extracted: extraction(35000) });
  assert.equal(await checkPage(CARD, d), "baseline");
  const pr = d.forge.prs.get("watch/us-cards-amex-gold");
  const timeline = JSON.parse(pr?.content ?? "{}") as Timeline;
  assert.deepEqual(timeline.events[0].effective, { not_before: "2024-07-25", not_after: "2026-12-07" });
  assert.notEqual(timeline.events[0].sources[0].archive_url, null);
  assert.match(pr?.bodies[0] ?? "", /first check/);
  assert.equal(timeline.events[0].note, "Seen by the watcher's first check on 2026-12-07; our data's last recorded date before that was 2024-07-25.");
});

test("the first run with matching facts opens no PR", async () => {
  const d = deps({ page: { ok: true, text: OLD_PAGE }, extracted: extraction(32500) });
  await checkPage(CARD, d);
  assert.equal(d.forge.prs.size, 0);
});

test("a spent budget defers a changed page: old hash kept, not verified", async () => {
  const d = deps({ triage: { judge: async () => { throw new BudgetExceededError("cap"); } } });
  await seen(d, OLD_PAGE);
  const before = d.status.pages[CARD.url].hash;
  assert.equal(await checkPage(CARD, d), "deferred");
  assert.equal(d.status.pages[CARD.url].hash, before);
  assert.equal(d.status.lastVerified[CARD.id], undefined);
});

test("a run with deferred pages opens one budget issue", async () => {
  const d = deps({ triage: { judge: async () => { throw new BudgetExceededError("cap"); } } });
  await seen(d, OLD_PAGE);
  const config = { monthly_cap_usd: 30, pages_run_usd: 10, feeds_run_usd: 3, stale_days: 14, feeds_seen_days: 90 };
  await runPages([CARD, CARD], d, config, () => 0);
  assert.deepEqual(d.forge.issues.map((i) => i.title), ["Model budget reached for 2026-12"]);
});

test("a card not verified for more than 14 days gets a stale issue, closed once verified", async () => {
  const d = deps({ page: { ok: false, reason: "status 403" } });
  await seen(d, OLD_PAGE);
  d.status.lastVerified[CARD.id] = "2026-11-20";
  const config = { monthly_cap_usd: 30, pages_run_usd: 10, feeds_run_usd: 3, stale_days: 14, feeds_seen_days: 90 };
  await runPages([CARD], d, config, () => 0);
  assert.ok(d.forge.issues.some((i) => i.title === "Stale: us/cards/amex/gold" && i.open));
  const ok = { ...d, pages: { read: async (): Promise<LiveRead> => ({ ok: true, text: OLD_PAGE }) }, today: "2026-12-14" };
  await runPages([CARD], ok, config, () => 0);
  assert.equal(d.forge.issues.find((i) => i.title === "Stale: us/cards/amex/gold")?.open, false);
});

const earnDeps = (earn: Parameters<typeof extraction>[2], fee = 32500) => deps({ readMain: () => formatJson(TIMELINE_WITH_EARN), extracted: extraction(fee, true, earn) });
const withoutDining = [earnRate("other", 1)];
const withDining = [earnRate("dining", 4), earnRate("other", 1)];
const nextWeek = (d: ReturnType<typeof deps>, over: object) => ({ ...d, today: "2026-12-14", triage: new ScriptedTriage([{ verdict: "substantive", reason: "earn section changed" }]), ...over });

test("an earn rate missing once is held back, not removed", async () => {
  const d = earnDeps(withoutDining);
  await seen(d, OLD_PAGE);
  const before = d.status.pages[CARD.url].hash;
  assert.equal(await checkPage(CARD, d), "verified");
  assert.equal(d.forge.prs.size, 0);
  assert.deepEqual(d.status.pages[CARD.url].pendingRemovals, ["/earn/dining"]);
  assert.equal(d.status.pages[CARD.url].hash, before);
  assert.equal(d.status.lastVerified[CARD.id], "2026-12-07");
});

test("an earn rate the page gives only as a total with the program's points is unknown, not held back for removal", async () => {
  const d = earnDeps([{ ...earnRate("dining", 9), includes_program_points: true }, earnRate("other", 1)]);
  await seen(d, OLD_PAGE);
  assert.equal(await checkPage(CARD, d), "verified");
  assert.equal(d.status.pages[CARD.url].pendingRemovals, undefined);
});

test("an earn rate missing on two checks in a row is removed in a PR", async () => {
  const d = earnDeps(withoutDining);
  await seen(d, OLD_PAGE);
  await checkPage(CARD, d);
  assert.equal(await checkPage(CARD, nextWeek(d, {})), "changed");
  const timeline = JSON.parse(d.forge.prs.get("watch/us-cards-amex-gold")?.content ?? "{}") as Timeline;
  assert.deepEqual(timeline.events.map((e) => e.changes[0].path), ["/earn/dining"]);
  assert.equal(timeline.events[0].changes[0].op, "remove");
  assert.equal(d.status.pages[CARD.url].hash, hashText(normalizePage(NEW_PAGE, "www.americanexpress.com", RULES)));
  assert.equal(d.status.pages[CARD.url].pendingRemovals, undefined);
});

test("a held-back rate that reappears is cleared", async () => {
  const d = earnDeps(withoutDining);
  await seen(d, OLD_PAGE);
  await checkPage(CARD, d);
  const back = nextWeek(d, { extractor: { extract: async () => extraction(32500, true, withDining) } });
  assert.equal(await checkPage(CARD, back), "verified");
  assert.equal(d.forge.prs.size, 0);
  assert.equal(d.status.pages[CARD.url].pendingRemovals, undefined);
  assert.equal(d.status.pages[CARD.url].hash, hashText(normalizePage(NEW_PAGE, "www.americanexpress.com", RULES)));
});

test("other changes in the same check still open a PR", async () => {
  const d = earnDeps(withoutDining, 35000);
  await seen(d, OLD_PAGE);
  const before = d.status.pages[CARD.url].hash;
  assert.equal(await checkPage(CARD, d), "changed");
  const timeline = JSON.parse(d.forge.prs.get("watch/us-cards-amex-gold")?.content ?? "{}") as Timeline;
  assert.deepEqual(timeline.events.map((e) => e.changes[0].path), ["/annual_fee"]);
  assert.deepEqual(d.status.pages[CARD.url].pendingRemovals, ["/earn/dining"]);
  assert.equal(d.status.pages[CARD.url].hash, before);
});

test("a held-back removal is forgotten when the next check finds the stored page unchanged", async () => {
  const d = earnDeps(withoutDining);
  await seen(d, OLD_PAGE);
  await checkPage(CARD, d);
  const normal = nextWeek(d, { pages: { read: async (): Promise<LiveRead> => ({ ok: true, text: OLD_PAGE }) } });
  assert.equal(await checkPage(CARD, normal), "unchanged");
  assert.equal(d.status.pages[CARD.url].pendingRemovals, undefined);
  assert.equal(await checkPage(CARD, nextWeek(d, { today: "2026-12-21" })), "verified");
  assert.equal(d.forge.prs.size, 0);
  assert.deepEqual(d.status.pages[CARD.url].pendingRemovals, ["/earn/dining"]);
});

test("a held-back removal is forgotten after a cosmetic change", async () => {
  const d = earnDeps(withoutDining);
  await seen(d, OLD_PAGE);
  await checkPage(CARD, d);
  const cosmetic = nextWeek(d, { triage: new ScriptedTriage([{ verdict: "cosmetic", reason: "a promo banner changed" }]) });
  assert.equal(await checkPage(CARD, cosmetic), "cosmetic");
  assert.equal(d.status.pages[CARD.url].pendingRemovals, undefined);
});

test("a first check holds back a missing earn rate and the next check confirms it", async () => {
  const d = earnDeps(withoutDining);
  assert.equal(await checkPage(CARD, d), "baseline");
  assert.equal(d.status.pages[CARD.url].hash, null);
  assert.deepEqual(d.status.pages[CARD.url].pendingRemovals, ["/earn/dining"]);
  assert.equal(d.forge.prs.size, 0);
  await checkPage(CARD, nextWeek(d, {}));
  const timeline = JSON.parse(d.forge.prs.get("watch/us-cards-amex-gold")?.content ?? "{}") as Timeline;
  assert.deepEqual(timeline.events.map((e) => e.changes[0].path), ["/earn/dining"]);
});

test("an offer change names the rules that govern the card in the PR body", async () => {
  const base = extraction(32500);
  const offer = { points: 60000, spend_minor: 400000, currency: "USD", months: 6 };
  const extracted = { ...base, extracted: { ...base.extracted, public_offer: { value: offer, quote: "Earn 60,000 points" } } } as typeof base;
  const d = deps({ extracted, rulesFor: () => ["us/rules/chase/five-24"] });
  await seen(d, OLD_PAGE);
  assert.equal(await checkPage(CARD, d), "changed");
  const body = d.forge.prs.get("watch/us-cards-amex-gold")?.bodies[0] ?? "";
  assert.match(body, /\*\*Rules that govern this card:\*\* us\/rules\/chase\/five-24/);
  assert.match(body, /Check whether the offer's eligibility wording changed any of them\./);
});

test("an offer change still opens its PR when listing the governing rules fails", async () => {
  const base = extraction(32500);
  const offer = { points: 60000, spend_minor: 400000, currency: "USD", months: 6 };
  const extracted = { ...base, extracted: { ...base.extracted, public_offer: { value: offer, quote: "Earn 60,000 points" } } } as typeof base;
  const logs: string[] = [];
  const d = deps({ extracted, log: (line) => logs.push(line), rulesFor: () => { throw new Error("rule us/rules/chase/x has no applies_to"); } });
  await seen(d, OLD_PAGE);
  assert.equal(await checkPage(CARD, d), "changed");
  assert.doesNotMatch(d.forge.prs.get("watch/us-cards-amex-gold")?.bodies[0] ?? "", /Rules that govern/);
  assert.match(logs.join("\n"), /could not list the rules.*has no applies_to/);
});

test("a fee-only change does not mention rules", async () => {
  const d = deps({ rulesFor: () => ["us/rules/chase/five-24"] });
  await seen(d, OLD_PAGE);
  assert.equal(await checkPage(CARD, d), "changed");
  assert.doesNotMatch(d.forge.prs.get("watch/us-cards-amex-gold")?.bodies[0] ?? "", /Rules that govern/);
});

test("a card's first-seen ceiling offer is described as up to in the PR body", async () => {
  const found = extraction(32500);
  found.extracted.public_offer = { value: { points: 85000, spend_minor: 600000, currency: "USD", months: 6, up_to: true }, quote: "AS HIGH AS 85,000 Bonus Miles after you spend $6,000" };
  const d = deps({ extracted: found });
  await seen(d, OLD_PAGE);
  assert.equal(await checkPage(CARD, d), "changed");
  assert.match(d.forge.prs.get("watch/us-cards-amex-gold")?.bodies[0] ?? "", /\/offers: nothing → up to 85,000 points after \$6,000 in 6 months/);
});
