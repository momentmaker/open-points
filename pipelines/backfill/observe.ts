import { BudgetExceededError } from "../extract/budget.js";
import type { ExtractionContext, ExtractionResult } from "../extract/claude.js";
import { earnKey, isTrackedRate, programTotalKeys, toCardFacts, type CardFacts } from "../extract/facts.js";
import type { ExtractedCard } from "../extract/schema.js";
import type { PageSource } from "./pages.js";
import { looksBlank } from "../text/text.js";
import { snapshotDate, type Snapshot } from "../wayback/wayback.js";

export type TrackedValues = Map<string, unknown>;

export interface Observation {
  snapshot: Snapshot;
  date: string;
  dataFrom: string;
  dataUntil: string;
  values: TrackedValues;
  earnKnown: boolean;
  unknown: Set<string>;
  quotes: Map<string, string>;
  live?: true;
}

export interface Extractor {
  extract(pageText: string, ctx: ExtractionContext): Promise<ExtractionResult>;
}

export interface ObserverDeps {
  pages: PageSource;
  extractor: Extractor;
  cardName: string;
  program: string;
  categories: [string, ...string[]];
  log?: (message: string) => void;
}

export function trackedValues(facts: CardFacts): TrackedValues {
  const values: TrackedValues = new Map();
  if (facts.network) values.set("/network", facts.network);
  if (facts.annual_fee) values.set("/annual_fee", facts.annual_fee);
  if (facts.fx_fee_bps !== undefined) values.set("/fx_fee_bps", facts.fx_fee_bps);
  if (facts.offers) values.set("/offers/public", facts.offers.public);
  for (const [key, rate] of Object.entries(facts.earn ?? {})) values.set(`/earn/${key}`, rate);
  return values;
}

export function factQuotes(e: ExtractedCard): Map<string, string> {
  const quotes = new Map<string, string>();
  const put = (path: string, value: unknown, quote: string | null) => {
    if (value !== null && quote) quotes.set(path, quote);
  };
  put("/name", e.name.value, e.name.quote);
  put("/network", e.network.value, e.network.quote);
  put("/annual_fee", e.annual_fee.value, e.annual_fee.quote);
  put("/fx_fee_bps", e.fx_fee_bps.value, e.fx_fee_bps.quote);
  put("/offers/public", e.public_offer.value, e.public_offer.quote);
  for (const rate of e.earn.filter(isTrackedRate)) {
    const path = `/earn/${earnKey(rate.category, rate.channel, rate.min_transaction_minor)}`;
    if (!quotes.has(path)) quotes.set(path, rate.quote);
  }
  return quotes;
}

export class SnapshotObserver {
  private readonly seen = new Map<string, Observation | null>();

  constructor(private readonly deps: ObserverDeps) {}

  async observe(snapshot: Snapshot): Promise<Observation | null> {
    const key = `${snapshot.timestamp} ${snapshot.original}`;
    if (!this.seen.has(key)) this.seen.set(key, await this.read(snapshot));
    return this.seen.get(key) ?? null;
  }

  async observeLive(url: string, text: string, today: string): Promise<Observation | null> {
    const snapshot: Snapshot = { timestamp: `${today.replace(/-/g, "")}000000`, original: url, digest: "live" };
    const observation = await this.fromText(text, snapshot, `live page ${url}`);
    return observation && { ...observation, live: true };
  }

  private async read(snapshot: Snapshot): Promise<Observation | null> {
    const page = await this.deps.pages.read(snapshot);
    const where = `${snapshot.timestamp} ${snapshot.original}`;
    if (!page.ok) {
      this.log(`skip ${where}: ${page.reason}`);
      return null;
    }
    const observation = await this.fromText(page.text, snapshot, where);
    return observation && { ...observation, dataFrom: page.dataFrom ?? observation.dataFrom, dataUntil: page.dataUntil ?? observation.dataUntil };
  }

  private log(message: string): void {
    this.deps.log?.(message);
  }

  private async fromText(text: string, snapshot: Snapshot, where: string): Promise<Observation | null> {
    if (looksBlank(text)) {
      this.log(`skip ${where}: blank page`);
      return null;
    }
    let extracted: ExtractedCard;
    try {
      ({ extracted } = await this.deps.extractor.extract(text, {
        cardName: this.deps.cardName,
        pageUrl: snapshot.original,
        snapshotDate: snapshotDate(snapshot),
        categories: this.deps.categories,
      }));
    } catch (error) {
      if (error instanceof BudgetExceededError) throw error;
      this.log(`skip ${where}: extraction failed (${(error as Error).message})`);
      return null;
    }
    if (!extracted.is_card_page) {
      this.log(`skip ${where}: not a page about this card`);
      return null;
    }
    const facts = toCardFacts(extracted, this.deps.program);
    const date = snapshotDate(snapshot);
    return {
      snapshot,
      date,
      dataFrom: date,
      dataUntil: date,
      values: trackedValues(facts),
      earnKnown: facts.earn !== undefined,
      unknown: new Set([...programTotalKeys(extracted)].map((key) => `/earn/${key}`)),
      quotes: factQuotes(extracted),
    };
  }
}
