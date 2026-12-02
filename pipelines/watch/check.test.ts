import { test } from "node:test";
import assert from "node:assert/strict";
import { formatJson } from "../../src/canonical.js";
import type { Timeline } from "../../src/replay.js";
import { createSchemaValidator } from "../../src/schema.js";
import { BudgetExceededError } from "../extract/budget.js";
import type { ExtractionContext, ExtractionResult } from "../extract/claude.js";
import { blobKey, MemoryBlobStore } from "./blob.js";
import { checkPage, runPages, type PageDeps } from "./check.js";
import { MemoryForge } from "./forge.js";
import type { LiveRead } from "./live.js";
import { hashText, normalizePage } from "./normalize.js";
import { emptyStatus } from "./status.js";
import type { WatchTarget } from "./targets.js";
import { ScriptedTriage } from "./triage.js";

const CARD: WatchTarget = { kind: "card", id: "us/cards/amex/gold", file: "data/us/cards/amex/gold.json", name: "American Express Gold Card", url: "https://www.americanexpress.com/gold/", render: false, program: "us/programs/amex-mr" };
const PROGRAM: WatchTarget = { kind: "program", id: "us/programs/amex-mr", file: "data/us/programs/amex-mr.json", name: "Membership Rewards", url: "https://global.americanexpress.com/rewards", render: false, program: null };
const RULES = { drop_lines: {} };
const fee = (amount: number) => ({ amount, currency: "USD", tax_included: null, first_year_waived: false, waiver_condition: null });
const TIMELINE: Timeline = {
  $schema: "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/card.schema.json",
  id: "us/cards/amex/gold",
  initial: { effective: "2024-07-25", state: GOLD_STATE(), sources: [{ url: "https://www.americanexpress.com/gold/", archive_url: null, type: "primary", kind: "official-page", accessed: "2026-12-01", quote: null }] },
  events: [],
};
const OLD_PAGE = "American Express Gold Card\nAnnual Fee $325\n".repeat(20);
const NEW_PAGE = OLD_PAGE.replace(/\$325/g, "$350");

function GOLD_STATE(): Record<string, unknown> {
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
    links: { official: "https://www.americanexpress.com/gold/", terms: null },
    annual_fee: fee(32500),
    fx_fee_bps: null,
    earn: null,
    credits: null,
    benefits: null,
    offers: null,
  };
}

function extraction(amount: number | null, isCard = true): ExtractionResult {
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
      earn: [],
    },
    dropped: [],
    rejected: [],
    fromCache: false,
  } as unknown as ExtractionResult;
}

function deps(over: Partial<PageDeps> & { page?: LiveRead; extracted?: ExtractionResult | Error } = {}): PageDeps & { forge: MemoryForge; blobs: MemoryBlobStore; extractCalls: ExtractionContext[] } {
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

async function seen(d: PageDeps, text: string, checked = "2026-11-30") {
  const normalized = normalizePage(text, "www.americanexpress.com", RULES);
  await d.blobs.put(blobKey(CARD.url), normalized);
  d.status.pages[CARD.url] = { hash: hashText(normalized), checked, changed: null, saved: null, failing: false, okStreak: 0 };
}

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

test("a failed read opens a failure issue and does not verify the card", async () => {
  const d = deps({ page: { ok: false, reason: "status 403" } });
  await seen(d, OLD_PAGE);
  assert.equal(await checkPage(CARD, d), "failed");
  assert.equal(d.forge.issues[0].title, "Watch failure: https://www.americanexpress.com/gold/");
  assert.equal(d.status.lastVerified[CARD.id], undefined);
});

test("three successful checks in a row close the failure issue", async () => {
  const d = deps({ page: { ok: false, reason: "status 403" } });
  await seen(d, OLD_PAGE);
  await checkPage(CARD, d);
  const ok = { ...d, pages: { read: async (): Promise<LiveRead> => ({ ok: true, text: OLD_PAGE }) } };
  for (const day of ["2026-12-14", "2026-12-21"]) await checkPage(CARD, { ...ok, today: day });
  assert.equal(d.forge.issues[0].open, true);
  await checkPage(CARD, { ...ok, today: "2026-12-28" });
  assert.equal(d.forge.issues[0].open, false);
});

test("a page that isn't the card's page is a failure, not a verification", async () => {
  const d = deps({ extracted: extraction(null, false) });
  await seen(d, OLD_PAGE);
  assert.equal(await checkPage(CARD, d), "failed");
  assert.match(d.forge.issues[0].body, /doesn't look like this card's page/);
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
