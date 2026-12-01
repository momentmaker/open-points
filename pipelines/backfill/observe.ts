import { BudgetExceededError } from "../extract/budget.js";
import type { ExtractionContext, ExtractionResult } from "../extract/claude.js";
import { earnKey, isTrackedRate, toCardFacts, type CardFacts } from "../extract/facts.js";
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
  quotes: Map<string, string>;
}

export interface Extractor {
  extract(pageText: string, ctx: ExtractionContext): Promise<ExtractionResult>;
}

export const MAX_DATA_DRIFT_DAYS = 90;

const DAY_MS = 86_400_000;

function dataDriftDays(date: string, from?: string, until?: string): number {
  const at = Date.parse(date);
  const gaps = [from, until].filter((d): d is string => d !== undefined).map((d) => Math.abs(Date.parse(d) - at) / DAY_MS);
  return Math.round(Math.max(0, ...gaps));
}

export interface ObserverDeps {
  pages: PageSource;
  extractor: Extractor;
  cardName: string;
  program: string;
  categories: [string, ...string[]];
  log?: (message: string) => void;
  maxDataDriftDays?: number;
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
    const path = `/earn/${earnKey(rate.category, rate.channel)}`;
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

  private async read(snapshot: Snapshot): Promise<Observation | null> {
    const log = this.deps.log ?? (() => undefined);
    const where = `${snapshot.timestamp} ${snapshot.original}`;
    const page = await this.deps.pages.read(snapshot);
    if (!page.ok) {
      log(`skip ${where}: ${page.reason}`);
      return null;
    }
    const text = page.text;
    if (looksBlank(text)) {
      log(`skip ${where}: blank page`);
      return null;
    }
    const drift = dataDriftDays(snapshotDate(snapshot), page.dataFrom, page.dataUntil);
    if (drift > (this.deps.maxDataDriftDays ?? MAX_DATA_DRIFT_DAYS)) {
      log(`skip ${where}: data captured up to ${drift} days from the page`);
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
      log(`skip ${where}: extraction failed (${(error as Error).message})`);
      return null;
    }
    if (!extracted.is_card_page) {
      log(`skip ${where}: not a page about this card`);
      return null;
    }
    const facts = toCardFacts(extracted, this.deps.program);
    return {
      snapshot,
      date: snapshotDate(snapshot),
      dataFrom: page.dataFrom ?? snapshotDate(snapshot),
      dataUntil: page.dataUntil ?? snapshotDate(snapshot),
      values: trackedValues(facts),
      earnKnown: facts.earn !== undefined,
      quotes: factQuotes(extracted),
    };
  }
}
