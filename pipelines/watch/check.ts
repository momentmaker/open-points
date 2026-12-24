import { formatJson } from "../../src/canonical.js";
import { replay, type Timeline } from "../../src/replay.js";
import type { SchemaValidator } from "../../src/schema.js";
import { checkTimeline } from "../backfill/assemble.js";
import { factQuotes, trackedValues, type Extractor } from "../backfill/observe.js";
import { branchFor } from "../backfill/pr.js";
import { BudgetExceededError } from "../extract/budget.js";
import { programTotalKeys, toCardFacts } from "../extract/facts.js";
import { describeValue } from "../leads/questions.js";
import type { Change } from "../../src/pointer.js";
import { blobKey, type BlobStore } from "./blob.js";
import { diffState, READING_CHANGED, watchEvents } from "./compare.js";
import { closeIssueTitled, upsertIssue, WATCH_LABEL, type Forge, type IssueRef } from "./forge.js";
import type { LivePages } from "./live.js";
import { diffExcerpt, hashText, lineDiff, normalizePage, type LineDiff, type NormalizeRules } from "./normalize.js";
import { daysBetween, pageStatus, type StatusData, type WatchConfig } from "./status.js";
import type { TargetLoad, WatchTarget } from "./targets.js";
import type { Triage } from "./triage.js";

export interface PageDeps {
  pages: LivePages;
  blobs: BlobStore;
  triage: Triage;
  extractor: Extractor;
  forge: Forge;
  status: StatusData;
  rules: NormalizeRules;
  validator: SchemaValidator;
  categories: [string, ...string[]];
  today: string;
  save: (url: string) => Promise<string | null>;
  readMain: (file: string) => string;
  rulesFor?: (cardId: string) => string[];
  log: (line: string) => void;
}

export type PageOutcome = "unchanged" | "baseline" | "cosmetic" | "verified" | "changed" | "program-change" | "failed" | "deferred";

const CLOSE_AFTER_SUCCESSES = 3;

export const failureTitle = (host: string): string => `Watch failure: ${host}`;
export const staleTitle = (id: string): string => `Stale: ${id}`;
export const capTitle = (month: string): string => `Model budget reached for ${month}`;
export const programTitle = (id: string): string => `Program page changed: ${id}`;
export const chartTitle = (id: string, url: string): string => `Award chart page changed: ${id} (${url})`;

const SECONDARY_NOTE = "This page is a blog source (secondary), watched because the program has no official chart page we can read. Check the program's own site before changing the chart.";

class PageProblem extends Error {
  constructor(
    message: string,
    readonly pageText?: string,
  ) {
    super(message);
  }
}

const PAGE_START_CHARS = 300;

// Kept in the failure issue so a person can tell a block or an empty shell from a bad extraction.
function pageStart(text: string): { length: number; text: string } {
  const flat = text.replace(/`/g, "").replace(/\s+/g, " ").trim();
  return { length: text.length, text: flat.length > PAGE_START_CHARS ? `${flat.slice(0, PAGE_START_CHARS)}…` : flat };
}

export async function currentTimeline(target: WatchTarget, deps: Pick<PageDeps, "forge" | "readMain">): Promise<Timeline> {
  const onPr = await deps.forge.openPrFile(branchFor(target.id, "watch"), target.file);
  return JSON.parse(onPr ?? deps.readMain(target.file)) as Timeline;
}

const DESCRIBED_PATHS = ["/annual_fee", "/offers/public", "/fx_fee_bps"];
const MAX_VALUE_CHARS = 120;

function showValue(path: string, value: unknown): string {
  if (value === undefined || value === null) return "nothing";
  if (path === "/offers") {
    try {
      return describeValue("/offers/public", (value as { public: unknown }).public);
    } catch {
    }
  }
  if (DESCRIBED_PATHS.includes(path) || path.startsWith("/earn/")) {
    try {
      return describeValue(path, value);
    } catch {
    }
  }
  return JSON.stringify(value).slice(0, MAX_VALUE_CHARS);
}

function describeChange(change: Change): string {
  const from = "from" in change ? change.from : undefined;
  const to = "to" in change ? change.to : undefined;
  return `${change.path}: ${showValue(change.path, from)} → ${showValue(change.path, to)}`;
}

const windowEnd = (e: Timeline["initial"]["effective"] | Timeline["events"][number]["effective"]): string =>
  typeof e === "string" ? (e.length === 7 ? `${e}-01` : e) : e.not_after;

function lastRecordedDate(timeline: Timeline): string {
  return [windowEnd(timeline.initial.effective), ...timeline.events.map((e) => windowEnd(e.effective))].sort().at(-1) as string;
}

function prBody(target: WatchTarget, ctx: { reason: string; diff: LineDiff | null; archiveUrl: string | null; lastChecked: string; today: string; changes: string[]; baseline: boolean; readingChanged?: boolean; rules: string[] }): string {
  const opening = ctx.baseline
    ? `The watcher's first check of ${target.url} on ${ctx.today}${ctx.readingChanged ? READING_CHANGED : ""} found the page differs from our data. The change happened after ${ctx.lastChecked}, the last date our data records; narrow it with a lead if you can.`
    : `The watcher saw a change on ${target.url} on ${ctx.today} (last unchanged check: ${ctx.lastChecked}).`;
  return [
    opening,
    "",
    `**Why it was checked:** ${ctx.reason}`,
    `**Wayback copy:** ${ctx.archiveUrl ?? "the save failed; the issuer page is cited without an archive link"}`,
    "",
    "**Changes:**",
    ...ctx.changes.map((c) => `- ${c}`),
    ...(ctx.diff ? ["", "**Changed lines (excerpt):**", "```diff", diffExcerpt(ctx.diff), "```"] : []),
    ...(ctx.rules.length > 0 ? ["", `**Rules that govern this card:** ${ctx.rules.join(", ")}`, "Check whether the offer's eligibility wording changed any of them."] : []),
  ].join("\n");
}

async function compareWithData(
  target: WatchTarget,
  text: string,
  deps: PageDeps,
  ctx: { reason: string; diff: LineDiff | null; archiveUrl: string | null; lastChecked: string | null; readingChanged?: boolean },
): Promise<{ outcome: "verified" | "changed"; removalsPending: boolean }> {
  const timeline = await currentTimeline(target, deps);
  const state = replay(timeline, "new").state as Record<string, unknown>;
  const { extracted } = await deps.extractor.extract(text, { cardName: target.name, pageUrl: target.url, snapshotDate: deps.today, categories: deps.categories });
  if (!extracted.is_card_page) throw new PageProblem("the page doesn't look like this card's page; the site may have served something else", text);
  const facts = toCardFacts(extracted, target.program ?? "");
  const page = pageStatus(deps.status, target.url);
  const confirmed = new Set(page.pendingRemovals ?? []);
  const seenMissing: string[] = [];
  const unknown = new Set([...programTotalKeys(extracted)].map((key) => `/earn/${key}`));
  const changes = diffState(state, trackedValues(facts), facts.earn !== undefined).filter((change) => {
    if (change.op !== "remove" || !change.path.startsWith("/earn/")) return true;
    if (unknown.has(change.path)) return false;
    seenMissing.push(change.path);
    return confirmed.has(change.path);
  });
  const pending = seenMissing.filter((path) => !confirmed.has(path));
  const removalsPending = pending.length > 0;
  const recordPending = () => {
    if (removalsPending) {
      page.pendingRemovals = pending;
      deps.log(`${target.id}: holding back earn removals until the next check: ${pending.join(", ")}`);
    } else {
      delete page.pendingRemovals;
    }
  };
  if (changes.length === 0) {
    recordPending();
    return { outcome: "verified", removalsPending };
  }
  const baseline = ctx.lastChecked === null;
  const lastChecked = ctx.lastChecked ?? lastRecordedDate(timeline);
  const updated = watchEvents(timeline, changes, { url: target.url, archiveUrl: ctx.archiveUrl, quotes: factQuotes(extracted), lastChecked, today: deps.today, firstCheck: baseline, readingChanged: ctx.readingChanged });
  const issues = checkTimeline(deps.validator, updated);
  if (issues.length > 0) throw new PageProblem(`the change would break the timeline: ${issues[0]}`);
  const touchesOffer = changes.some((c) => c.path.startsWith("/offers"));
  const rules = target.kind === "card" && touchesOffer ? governingRules(target.id, deps) : [];
  const url = await deps.forge.upsertPr({
    branch: branchFor(target.id, "watch"),
    file: target.file,
    content: formatJson(updated),
    title: `watch: ${target.id}`,
    body: prBody(target, { ...ctx, lastChecked, baseline, today: deps.today, changes: changes.map(describeChange), rules }),
  });
  recordPending();
  deps.log(`${target.id}: change → ${url}`);
  return { outcome: "changed", removalsPending };
}

function governingRules(cardId: string, deps: PageDeps): string[] {
  try {
    return deps.rulesFor?.(cardId) ?? [];
  } catch (error) {
    deps.log(`${cardId}: could not list the rules that govern it: ${(error as Error).message}`);
    return [];
  }
}

function markOk(target: WatchTarget, deps: PageDeps): void {
  const page = pageStatus(deps.status, target.url);
  page.checked = deps.today;
  page.okStreak += 1;
  page.rendered = target.render;
  delete page.pageStart;
  if (target.kind === "card") deps.status.lastVerified[target.id] = deps.today;
  if (page.failing && page.okStreak >= CLOSE_AFTER_SUCCESSES) {
    page.failing = false;
    delete page.failure;
  }
}

function markFailed(target: WatchTarget, deps: PageDeps, reason: string, pageText?: string): "failed" {
  const page = pageStatus(deps.status, target.url);
  page.failing = true;
  page.okStreak = 0;
  page.failure = reason;
  if (pageText === undefined) delete page.pageStart;
  else page.pageStart = pageStart(pageText);
  return "failed";
}

const hostOf = (url: string): string => new URL(url).host;

function siteIsFailing(status: StatusData, host: string, except: Set<string> = new Set()): boolean {
  return Object.entries(status.pages).some(([url, page]) => page.failing && !except.has(url) && hostOf(url) === host);
}

function targetLines(target: WatchTarget, deps: PageDeps): string[] {
  const start = deps.status.pages[target.url]?.pageStart;
  const line = `- ${target.id}: ${target.url}`;
  return start ? [line, `  Page text (${start.length} characters) began: \`${start.text}\``] : [line];
}

function failureBody(host: string, failed: WatchTarget[], deps: PageDeps): string {
  const byReason = new Map<string, WatchTarget[]>();
  for (const target of failed) {
    const reason = deps.status.pages[target.url]?.failure ?? "unknown reason";
    byReason.set(reason, [...(byReason.get(reason) ?? []), target]);
  }
  const count = failed.length === 1 ? "1 page" : `${failed.length} pages`;
  return [
    `${deps.today}: ${count} on ${host} could not be checked.`,
    ...[...byReason].flatMap(([reason, targets]) => ["", reason, ...targets.flatMap((t) => targetLines(t, deps))]),
  ].join("\n");
}

// One issue per site: a site that refuses the watcher fails every page on it the same way.
async function reportFailures(targets: WatchTarget[], outcomes: Map<string, PageOutcome>, deps: PageDeps): Promise<void> {
  const unique = [...new Map(targets.map((t) => [t.url, t])).values()];
  const hosts = [...new Set(unique.map((t) => hostOf(t.url)))];
  const open = await deps.forge.openIssues(WATCH_LABEL);
  for (const host of hosts) {
    const issue = open.find((i) => i.title === failureTitle(host));
    const failed = unique.filter((t) => hostOf(t.url) === host && outcomes.get(t.url) === "failed");
    if (failed.length > 0) {
      const body = failureBody(host, failed, deps);
      if (issue) await deps.forge.commentIssue(issue.number, body);
      else await deps.forge.createIssue(failureTitle(host), body, [WATCH_LABEL]);
    } else if (issue && !siteIsFailing(deps.status, host)) {
      try {
        await deps.forge.closeIssue(issue.number, `Every page on ${host} has read successfully ${CLOSE_AFTER_SUCCESSES} times in a row; closing.`);
      } catch (error) {
        deps.log(`${host}: could not close the failure issue: ${(error as Error).message}`);
      }
    }
  }
}

export async function checkPage(target: WatchTarget, deps: PageDeps): Promise<PageOutcome> {
  const read = await deps.pages.read(target);
  if (!read.ok) return markFailed(target, deps, read.reason);
  const normalized = normalizePage(read.text, new URL(target.url).host, deps.rules);
  const hash = hashText(normalized);
  const page = pageStatus(deps.status, target.url);
  const store = async () => {
    await deps.blobs.put(blobKey(target.url), normalized);
    page.hash = hash;
    page.changed = deps.today;
  };
  try {
    if (page.hash === hash) {
      delete page.pendingRemovals;
      markOk(target, deps);
      return "unchanged";
    }
    // A page read a new way (rendered or not) shows text the old way missed, so it is dated like a first check.
    const readingChanged = page.hash !== null && page.rendered !== undefined && page.rendered !== target.render;
    if (page.hash === null || readingChanged) {
      if (target.kind === "card") {
        const archiveUrl = await deps.save(target.url);
        page.saved = archiveUrl ? deps.today : page.saved;
        const reason = readingChanged ? `first check by the watcher${READING_CHANGED}` : "first check by the watcher";
        const { removalsPending } = await compareWithData(target, read.text, deps, { reason, diff: null, archiveUrl, lastChecked: null, readingChanged });
        if (removalsPending) {
          markOk(target, deps);
          return "baseline";
        }
      }
      await store();
      markOk(target, deps);
      return "baseline";
    }
    const lastChecked = page.checked ?? deps.today;
    const previous = await deps.blobs.get(blobKey(target.url));
    const diff = lineDiff(previous ?? "", normalized);
    const verdict = previous === null ? { verdict: "substantive" as const, reason: "no earlier copy of the page was stored" } : await deps.triage.judge({ name: target.name, url: target.url, diff, state: replay(await currentTimeline(target, deps), "new").state });
    const archiveUrl = await deps.save(target.url);
    page.saved = archiveUrl ? deps.today : page.saved;
    let outcome: PageOutcome;
    let removalsPending = false;
    if (verdict.verdict === "cosmetic") {
      delete page.pendingRemovals;
      outcome = "cosmetic";
    } else if (target.kind !== "card") {
      delete page.pendingRemovals;
      await upsertIssue(deps.forge, target.kind === "chart" ? chartTitle(target.id, target.url) : programTitle(target.id), [`${deps.today}: ${verdict.reason}`, ...(target.secondary ? [SECONDARY_NOTE] : []), "", "```diff", diffExcerpt(diff), "```"].join("\n"));
      outcome = "program-change";
    } else {
      ({ outcome, removalsPending } = await compareWithData(target, read.text, deps, { reason: verdict.reason, diff, archiveUrl, lastChecked }));
    }
    if (!removalsPending) await store();
    markOk(target, deps);
    return outcome;
  } catch (error) {
    if (error instanceof BudgetExceededError) {
      deps.log(`${target.url}: deferred (${error.message})`);
      return "deferred";
    }
    return markFailed(target, deps, (error as Error).message, error instanceof PageProblem ? error.pageText : undefined);
  }
}

function dropComment(urls: string[], skips: Map<string, { reason: string; since: string }>): string {
  return [
    "The watcher stopped checking the failing pages on this site:",
    ...urls.map((url) => {
      const skip = skips.get(url);
      return skip ? `- ${url}: no longer checked: ${skip.reason} (watch/hosts.json, since ${skip.since}).` : `- ${url}: the data no longer links this page, so the watcher stopped checking it.`;
    }),
  ].join("\n");
}

export async function dropUnwatched(load: TargetLoad, deps: Pick<PageDeps, "status" | "forge" | "log">): Promise<string[]> {
  if (!load.complete) {
    deps.log("Not dropping unwatched pages: the chart targets did not load completely.");
    return [];
  }
  const watched = new Set([...load.targets.map((t) => t.url), ...load.keep]);
  const skips = new Map(load.skipped.map(({ target, skip }) => [target.url, skip]));
  const leaving = new Set(Object.keys(deps.status.pages).filter((u) => !watched.has(u)));
  const failingByHost = new Map<string, string[]>();
  for (const url of leaving) {
    if (deps.status.pages[url].failing) failingByHost.set(hostOf(url), [...(failingByHost.get(hostOf(url)) ?? []), url]);
  }
  const kept = new Set<string>();
  let open: IssueRef[] | null = null;
  for (const [host, urls] of failingByHost) {
    if (siteIsFailing(deps.status, host, leaving)) continue;
    try {
      open ??= await deps.forge.openIssues(WATCH_LABEL);
      const issue = open.find((i) => i.title === failureTitle(host));
      if (issue) await deps.forge.closeIssue(issue.number, dropComment(urls, skips));
    } catch (error) {
      deps.log(`${host}: pages no longer watched, but the failure issue could not be closed: ${(error as Error).message}`);
      for (const url of urls) kept.add(url);
    }
  }
  const dropped: string[] = [];
  for (const url of [...leaving].filter((u) => !kept.has(u))) {
    const skip = skips.get(url);
    delete deps.status.pages[url];
    dropped.push(url);
    deps.log(`${"dropped".padEnd(14)} ${url} (${skip ? `not watched: ${skip.reason}` : "no longer watched"})`);
  }
  return dropped;
}

export async function runPages(targets: WatchTarget[], deps: PageDeps, config: WatchConfig, budgetSpent: () => number): Promise<Map<string, PageOutcome>> {
  const outcomes = new Map<string, PageOutcome>();
  for (const target of targets) {
    const outcome = await checkPage(target, deps);
    outcomes.set(target.url, outcome);
    deps.log(`${outcome.padEnd(14)} ${target.url}`);
  }
  await reportFailures(targets, outcomes, deps);
  for (const id of [...new Set(targets.filter((t) => t.kind === "card").map((t) => t.id))]) {
    const last = deps.status.lastVerified[id];
    if (!last) continue;
    if (daysBetween(last, deps.today) > config.stale_days) {
      await upsertIssue(deps.forge, staleTitle(id), `${deps.today}: ${id} was last verified on ${last}.`);
    } else if (last === deps.today) {
      await closeIssueTitled(deps.forge, staleTitle(id), `Verified on ${deps.today}.`);
    }
  }
  if ([...outcomes.values()].includes("deferred")) {
    const deferred = [...outcomes].filter(([, o]) => o === "deferred").map(([url]) => `- ${url}`);
    await upsertIssue(deps.forge, capTitle(deps.today.slice(0, 7)), [`${deps.today}: the model budget ran out ($${budgetSpent().toFixed(2)} spent this run). These pages changed and will be checked again next run:`, ...deferred].join("\n"));
  }
  return outcomes;
}
