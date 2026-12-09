import { formatJson } from "../../src/canonical.js";
import { branchFor } from "../backfill/pr.js";
import { BudgetExceededError, type Budget } from "../extract/budget.js";
import { EXTRACTION_MODEL, type ParseClient } from "../extract/claude.js";
import { applyLeads } from "../leads/apply.js";
import { checkLead } from "../leads/check.js";
import { leadsMarkdown } from "../leads/report.js";
import { leadsSchema, type ConfirmedLead, type Lead } from "../leads/types.js";
import { replay } from "../../src/replay.js";
import { capTitle, checkPage, currentTimeline, type PageDeps } from "./check.js";
import type { Classification, FeedClassifier, FeedItem, FeedSource, SkipKind, Tracked } from "./feeds.js";
import { dollarAmounts, newItems, offerAmounts, parseFeed, titleSkip } from "./feeds.js";
import { LEAD_LABEL, upsertIssue, WATCH_LABEL } from "./forge.js";
import { askStructured } from "./model.js";
import { pruneSeen, type SkippedPost, type StatusData, type WatchConfig } from "./status.js";
import type { WatchTarget } from "./targets.js";

export interface PostLeadExtractor {
  extract(post: { url: string; text: string }, card: { name: string }, today: string): Promise<Lead[]>;
}

export interface PostDeps {
  page: PageDeps;
  targets: WatchTarget[];
  tracked: Tracked[];
  readPost(url: string): Promise<string | null>;
  leads: PostLeadExtractor;
  program: (id: string) => string;
}

export const POST_LEAD_SYSTEM_PROMPT = `You read one blog post about credit cards and list the dated changes it reports for one card.

Return one lead per change per audience ("new" for new applicants, "existing" for current cardholders, "all" only when the post says both changed on the same date).
date is when the change took effect, YYYY-MM-DD, or YYYY-MM if the post gives only the month. If the post announces a future change, use that future date.
from and to hold only the fields that apply: annual fee in amount_minor ($895 is 89500); welcome offer as points, spend_minor and months; earn rate as points per $1; foreign transaction fee as bps.
Only report what the post states. If it reports no dated change for this card, return no leads.`;

export const leadIssueTitle = (item: FeedItem): string => `Lead: ${item.title}`;

export class ClaudePostLeadExtractor implements PostLeadExtractor {
  constructor(
    private readonly client: ParseClient,
    private readonly budget: Budget,
  ) {}

  async extract(post: { url: string; text: string }, card: { name: string }, today: string): Promise<Lead[]> {
    const { leads } = await askStructured(this.client, this.budget, {
      model: EXTRACTION_MODEL,
      system: POST_LEAD_SYSTEM_PROMPT,
      user: [`Card: ${card.name}`, `Today: ${today}`, `Post: ${post.url}`, "", "<post_text>", post.text.slice(0, 60_000), "</post_text>"].join("\n"),
      schema: leadsSchema,
      maxTokens: 8000,
      where: `leads from ${post.url}`,
    });
    return leads.map((lead) => ({ ...lead, source_url: post.url, source_kind: "blog" as const, quote: null }));
  }
}

async function issueFor(item: FeedItem, verdict: Classification, deps: PostDeps, details: string[]): Promise<"issue"> {
  const excerpt = item.summary.replaceAll("`", "").slice(0, 500);
  const body = [`${item.link}`, "", `Kind: ${verdict.kind}`, excerpt ? `\n\`\`\`text\n${excerpt}\n\`\`\`` : "", ...details].join("\n");
  await upsertIssue(deps.page.forge, leadIssueTitle(item), body, [WATCH_LABEL, LEAD_LABEL]);
  return "issue";
}

type OfferState = {
  annual_fee?: { amount?: number } | null;
  offers?: { public?: { tiers?: { spend?: { amount?: number }; rewards?: { points?: number }[] }[] } | null } | null;
};

interface RecordedOffer {
  points: Set<number>;
  dollars: Set<number>;
}

async function recordedOffer(cardIds: string[], deps: PostDeps): Promise<RecordedOffer> {
  const recorded: RecordedOffer = { points: new Set(), dollars: new Set() };
  for (const id of cardIds) {
    const target = deps.targets.find((t) => t.id === id) as WatchTarget;
    const state = replay(await currentTimeline(target, deps.page), "new").state as OfferState;
    if (typeof state.annual_fee?.amount === "number") recorded.dollars.add(state.annual_fee.amount / 100);
    for (const tier of state.offers?.public?.tiers ?? []) {
      if (typeof tier.spend?.amount === "number") recorded.dollars.add(tier.spend.amount / 100);
      for (const reward of tier.rewards ?? []) if (typeof reward.points === "number") recorded.points.add(reward.points);
    }
  }
  return recorded;
}

async function offerIsRecorded(item: FeedItem, cardIds: string[], deps: PostDeps): Promise<boolean> {
  const named = offerAmounts(`${item.title}\n${item.summary}`);
  if (named.length === 0 || cardIds.length === 0) return false;
  const recorded = await recordedOffer(cardIds, deps);
  const dollars = dollarAmounts(`${item.title}\n${item.summary}`);
  return named.every((points) => recorded.points.has(points)) && dollars.every((amount) => recorded.dollars.has(amount));
}

async function skipHonored(item: FeedItem, verdict: Classification, cardIds: string[], deps: PostDeps): Promise<boolean> {
  if (verdict.skip === "none" || verdict.kind !== "other") return false;
  const named = deps.targets.filter((t) => (t.kind === "card" || t.kind === "program") && verdict.card_ids.includes(t.id));
  for (const target of named) await checkPage(target, deps.page);
  return verdict.skip !== "offer-ending" || offerIsRecorded(item, cardIds, deps);
}

export async function handlePost(item: FeedItem, verdict: Classification, deps: PostDeps): Promise<"ignored" | "skipped" | "pr" | "issue"> {
  if (!verdict.in_scope) return "ignored";
  const cardIds = verdict.card_ids.filter((id) => deps.targets.some((t) => t.kind === "card" && t.id === id));
  if (await skipHonored(item, verdict, cardIds, deps)) return "skipped";
  if (verdict.kind !== "card-change" || cardIds.length === 0) {
    const tracked = verdict.card_ids.some((id) => deps.tracked.some((t) => t.id === id));
    return verdict.kind === "new-card" || tracked ? issueFor(item, verdict, deps, []) : "ignored";
  }
  const text = await deps.readPost(item.link);
  const details: string[] = [];
  let opened = false;
  for (const id of cardIds) {
    const pages = deps.targets.filter((t) => t.id === id);
    for (const target of pages) await checkPage(target, deps.page);
    const card = pages[0];
    if (text === null) {
      details.push(`\n${id}: the post couldn't be read (robots.txt or a fetch error), so only the page check ran.`);
      continue;
    }
    const leads = await deps.leads.extract({ url: item.link, text }, { name: card.name }, deps.page.today);
    const confirmed: ConfirmedLead[] = [];
    const unconfirmed: { lead: Lead; reason: string }[] = [];
    for (const lead of leads) {
      const checked = checkLead(lead, text, deps.page.categories);
      if (checked.status === "confirmed") confirmed.push(checked.lead);
      else unconfirmed.push({ lead, reason: checked.reason });
    }
    const timeline = await currentTimeline(card, deps.page);
    const { timeline: updated, outcomes } = applyLeads(timeline, confirmed, { validator: deps.page.validator, accessed: deps.page.today, program: deps.program(id) });
    const report = leadsMarkdown(id, outcomes, unconfirmed);
    if (outcomes.some((o) => o.result === "added" || o.result === "narrowed" || o.result === "sourced")) {
      await deps.page.forge.upsertPr({ branch: branchFor(id, "watch"), file: card.file, content: formatJson(updated), title: `watch: ${id}`, body: [`From ${item.link}:`, "", report].join("\n") });
      opened = true;
    } else if (leads.length === 0) {
      details.push(`\nno dated change for ${id} was found in the post.`);
    } else if (unconfirmed.length > 0 || outcomes.some((o) => o.result !== "already-applied")) {
      details.push("", report);
    }
  }
  if (details.length > 0) await issueFor(item, verdict, deps, details);
  return opened || details.length === 0 ? "pr" : "issue";
}

function recordSkip(status: StatusData, item: FeedItem, skip: SkipKind, by: SkippedPost["by"], today: string, log: (line: string) => void): void {
  status.feedsSkipped[item.guid] = { seen: today, title: item.title, link: item.link, published: item.published, skip, by };
  log(`${"skipped".padEnd(8)} ${item.title} (${skip}, from the ${by})`);
}

export async function runFeeds(
  feeds: FeedSource[],
  deps: PostDeps & { fetchFeed(url: string): Promise<string | null>; classifier: FeedClassifier },
  config: WatchConfig,
): Promise<void> {
  const { status, today, forge, log } = deps.page;
  const firstRun = Object.keys(status.feedsSeen).length === 0;
  pruneSeen(status, today, config.feeds_seen_days);
  let baselined = 0;
  for (const feed of feeds) {
    let xml: string | null;
    let reason = "could not be read";
    try {
      xml = await deps.fetchFeed(feed.url);
    } catch (error) {
      xml = null;
      reason = `could not be read: ${(error as Error).message}`;
    }
    if (xml === null) {
      await upsertIssue(forge, `Feed failure: ${feed.name}`, `${today}: ${feed.url} ${reason}.`);
      continue;
    }
    for (const item of newItems(parseFeed(xml), status)) {
      if (firstRun) {
        status.feedsSeen[item.guid] = today;
        baselined++;
        continue;
      }
      const ruled = titleSkip(item);
      if (ruled) {
        recordSkip(status, item, ruled, "title", today, log);
        continue;
      }
      try {
        const verdict = await deps.classifier.classify(item, deps.tracked);
        const result = await handlePost(item, verdict, deps);
        if (result === "skipped" && verdict.skip !== "none") {
          recordSkip(status, item, verdict.skip, "classifier", today, log);
        } else {
          log(`${result.padEnd(8)} ${item.title}`);
          status.feedsSeen[item.guid] = today;
        }
      } catch (error) {
        if (error instanceof BudgetExceededError) {
          await upsertIssue(forge, capTitle(today.slice(0, 7)), `${today}: the model budget ran out while reading feeds; unread posts will be read next run.`);
          return;
        }
        const message = (error as Error).message;
        log(`failed   ${item.title}: ${message}`);
        await upsertIssue(forge, `Feed post failed: ${item.title}`, `${today}: ${item.link} could not be handled: ${message}`);
      }
    }
  }
  if (firstRun) log(`first feed run: marked ${baselined} posts as seen`);
}
