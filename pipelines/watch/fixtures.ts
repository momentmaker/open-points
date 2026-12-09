import { formatJson } from "../../src/canonical.js";
import type { Timeline } from "../../src/replay.js";
import { createSchemaValidator } from "../../src/schema.js";
import type { ExtractionContext, ExtractionResult } from "../extract/claude.js";
import { blobKey, MemoryBlobStore } from "./blob.js";
import type { PageDeps } from "./check.js";
import { MemoryForge } from "./forge.js";
import type { LiveRead } from "./live.js";
import { hashText, normalizePage } from "./normalize.js";
import { emptyStatus } from "./status.js";
import type { WatchTarget } from "./targets.js";
import { ScriptedTriage } from "./triage.js";

export const CARD: WatchTarget = { kind: "card", id: "us/cards/amex/gold", file: "data/us/cards/amex/gold.json", name: "American Express Gold Card", url: "https://www.americanexpress.com/gold/", render: false, program: "us/programs/amex-mr" };
export const CARD2: WatchTarget = { kind: "card", id: "us/cards/amex/green", file: "data/us/cards/amex/green.json", name: "American Express Green Card", url: "https://www.americanexpress.com/green/", render: false, program: "us/programs/amex-mr" };
export const PROGRAM: WatchTarget = { kind: "program", id: "us/programs/amex-mr", file: "data/us/programs/amex-mr.json", name: "Membership Rewards", url: "https://global.americanexpress.com/rewards", render: false, program: null };
export const RULES = { drop_lines: {} };
export const fee = (amount: number) => ({ amount, currency: "USD", tax_included: null, first_year_waived: false, waiver_condition: null });
export const TIMELINE: Timeline = {
  $schema: "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/card.schema.json",
  id: "us/cards/amex/gold",
  initial: { effective: "2024-07-25", state: GOLD_STATE(), sources: [{ url: "https://www.americanexpress.com/gold/", archive_url: null, type: "primary", kind: "official-page", accessed: "2026-12-01", quote: null }] },
  events: [],
};
export const OLD_PAGE = "American Express Gold Card\nAnnual Fee $325\n".repeat(20);
export const NEW_PAGE = OLD_PAGE.replace(/\$325/g, "$350");

export function GOLD_STATE(): Record<string, unknown> {
  return {
    name: { en: "American Express Gold Card" },
    issuer: "us/issuers/amex",
    network: "amex",
    segment: "personal",
    family: "gold",
    status: "active",
    predecessor: null,
    program: "us/programs/amex-mr",
    business: "none",
    requires_local_credit_history: null,
    card_type: null,
    links: { official: "https://www.americanexpress.com/gold/", terms: null },
    annual_fee: fee(32500),
    fx_fee_bps: null,
    earn: null,
    credits: null,
    benefits: null,
    offers: null,
  };
}

export const earnRate = (category: string, points: number) => ({ label: `${points}X at ${category}`, category, points, per_amount_minor: 100, currency: "USD", channel: "any", rotating: false, auto_top_category: false, cap: null, min_transaction_minor: null, cap_group: null, quote: `${points}X at ${category}` });

export const earnState = (category: string, points: number) => ({ label: `${points}X at ${category}`, category, points, per: { amount: 100, currency: "USD" }, rounding: null, cap: null, min_transaction: null, cap_group: null, channel: "any", rotating: false, auto_top_category: false });

export const TIMELINE_WITH_EARN: Timeline = {
  ...TIMELINE,
  initial: { ...TIMELINE.initial, state: { ...GOLD_STATE(), earn: { dining: earnState("dining", 4), other: earnState("other", 1) } } },
};

export function extraction(amount: number | null, isCard = true, earn: (ReturnType<typeof earnRate> & { includes_program_points?: boolean })[] = []): ExtractionResult {
  const field = (value: unknown, quote: string | null) => ({ value, quote });
  const annualFee = amount === null ? null : { amount_minor: amount, currency: "USD", first_year_waived: false };
  return {
    extracted: {
      is_card_page: isCard,
      name: field(null, null),
      network: field(null, null),
      annual_fee: field(annualFee, amount === null ? null : `Annual Fee $${amount / 100}`),
      fx_fee_bps: field(null, null),
      public_offer: field(null, null),
      earn,
    },
    dropped: [],
    rejected: [],
    fromCache: false,
  } as unknown as ExtractionResult;
}

export function deps(over: Partial<PageDeps> & { page?: LiveRead; extracted?: ExtractionResult | Error } = {}): PageDeps & { forge: MemoryForge; blobs: MemoryBlobStore; extractCalls: ExtractionContext[] } {
  const extractCalls: ExtractionContext[] = [];
  const forge = new MemoryForge();
  const blobs = new MemoryBlobStore();
  const page = over.page ?? { ok: true, text: NEW_PAGE };
  return {
    pages: { read: async () => page },
    blobs,
    triage: new ScriptedTriage([{ verdict: "substantive", reason: "the annual fee changed" }]),
    extractor: {
      extract: async (_text, ctx) => {
        extractCalls.push(ctx);
        if (over.extracted instanceof Error) throw over.extracted;
        return over.extracted ?? extraction(35000);
      },
    },
    forge,
    status: emptyStatus(),
    rules: RULES,
    validator: createSchemaValidator(),
    categories: ["dining", "other"],
    today: "2026-12-07",
    save: async (url) => `https://web.archive.org/web/20261207060000/${url}`,
    readMain: () => formatJson(TIMELINE),
    log: () => undefined,
    extractCalls,
    ...over,
  } as PageDeps & { forge: MemoryForge; blobs: MemoryBlobStore; extractCalls: ExtractionContext[] };
}

export async function seen(d: PageDeps, text: string, checked = "2026-11-30") {
  const normalized = normalizePage(text, "www.americanexpress.com", RULES);
  await d.blobs.put(blobKey(CARD.url), normalized);
  d.status.pages[CARD.url] = { hash: hashText(normalized), checked, changed: null, saved: null, failing: false, okStreak: 0 };
}
