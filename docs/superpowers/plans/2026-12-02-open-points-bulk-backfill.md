# Bulk US Backfill and Partners Pipeline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record every transfer route from the dataset's transferable programs (with the airline programs, carriers and alliance members they reach), then backfill batch A: about 40 Chase and Amex co-brand cards.

**Architecture:** A new `pipelines/partners/` module reads a program's partner page (fetched or rendered), extracts partner rows with quote checks, resolves partner names to program ids through a reviewed alias table, and turns them into timeline records:
- transfer routes;
- new programs and carriers;
- events for changed routes.

`scripts/partners.ts` and `scripts/alliances.ts` run it and open one PR per source. Batch A cards then run through the existing backfill and leads pipelines on the Claude subscription.

**Tech Stack:** TypeScript ESM on Node ≥22, `tsx`, `node:test`, zod 4, `@anthropic-ai/sdk` 1.14, `playwright-core` with installed Chrome, `gh` CLI.

**Spec:** `docs/superpowers/specs/2026-12-02-open-points-bulk-backfill-design.md`

## Global Constraints

- Node `>=22`; ESM imports end in `.js`; `npm test`, `npm run typecheck` and `npm run validate` must pass at every commit.
- Partner extraction uses `EXTRACTION_MODEL` (`claude-opus-5-5`) through `askStructured` (pipelines/watch/model.ts). Name proposals use `SMALL_MODEL` (`claude-haiku-5-5`). Never send `fallbacks` or prefill to Haiku.
- Every extracted partner row needs a quote found on the page (compact match). Rows without one are dropped and listed in the PR. Committed quotes go through `shortQuote` (≤200 characters).
- Transfer routes are never removed automatically. A route missing from a page is reported in the PR.
- Unknown partner names are written only as proposals inside a PR, and merging the PR is the acceptance. The alias table lives at `pipelines/partners/aliases.json`, not under `data/`, because the validator rejects files under `data/` that aren't entities.
- Record paths: airline and hotel programs `global/programs/<slug>`, carriers `global/carriers/<iata lowercase>`, transfers `<country>/transfers/<from-slug>/<to-slug>`, alliances `global/alliances/<slug>`.
- Schema shapes (from schema/v0):
  - program `operator` is an id or `"none"`;
  - carrier `program` is an id, `"none"` or null;
  - transfer `fee` is `{per_points, amount: money, cap: money|"none"|null}`, `"none"` or null;
  - `transfer_time` is `{min_hours, max_hours}` or null;
  - `ratio` is `{from: int≥1, to: int≥1}` or null;
  - `minimum`, `increment` and `annual_cap` are int≥1, `"none"` or null.
- Card backfill and leads run with `--via session`, and never with the paid API in bulk. The API key for local partner runs loads only with `npx tsx --env-file=../iexj/.env …` and is never printed.
- A human merges every PR. Partner PRs for a batch merge before that batch's card PRs.
- Comments: none that restate the code.

## Review Focus

1. **The same partner listed twice on one page** (for example two rows for one airline with different regions or tiers): both rows resolve to one program. Expect a reported conflict and one route written, never two writes to one file or a silent overwrite. Test in Task 3.
2. **A fractional ratio** ("1:0.8", "2.5:1"): the schema needs whole numbers. Expect the smallest whole-number ratio (5:4, 5:2) or a dropped row with a reason, never an invalid file. Test in Task 2.
3. **A page that isn't a partner list** (an error page, a sign-in wall, or a page that renders blank): expect the run to stop with a clear message and no PR. Test in Task 2.
4. **A proposed carrier whose IATA code already belongs to an existing carrier record:** expect the existing carrier to be kept and the clash reported, never overwritten. Test in Task 3.
5. **Re-running on a page whose terms haven't changed:** expect no writes, no PR ("nothing changed") and no error. Test in Task 3 ("an unchanged route writes nothing"); the script prints "Nothing changed; no PR." when there are no writes.

---

## File Structure

| Path | Responsibility |
|---|---|
| `pipelines/partners/aliases.ts` + `aliases.json` | Name normalization, the alias table, name proposals |
| `pipelines/partners/extract.ts` | Partner-page extraction schema, prompt, quote checks |
| `pipelines/partners/records.ts` | Rows → transfer, program and carrier records, plus the report |
| `pipelines/partners/report.ts` | PR body markdown |
| `pipelines/partners/alliances.ts` | Alliance member extraction and update |
| `pipelines/partners/sources.json` | Partner-page URLs per source program |
| `pipelines/backfill/pr.ts` (modify) | `openPullRequest` accepts several files |
| `scripts/partners.ts`, `scripts/alliances.ts` | Entry points |

---

### Task 1: Aliases, name normalization and proposals

**Files:**
- Create: `pipelines/partners/aliases.ts`, `pipelines/partners/aliases.test.ts`, `pipelines/partners/aliases.json`
- Modify: `docs/superpowers/specs/2026-12-02-open-points-bulk-backfill-design.md` (§3.3 and §3.4: alias table path)

**Interfaces:**
- Consumes: `askStructured`, `SMALL_MODEL` (pipelines/watch/model.ts); `Budget` (pipelines/extract/budget.ts); `ParseClient` (pipelines/extract/claude.ts).
- Produces:
  - `normalizeName(name: string): string`
  - `type AliasTable = Record<string, string>` (normalized name → program id)
  - `loadAliases(file: string): AliasTable`; `resolveName(name: string, table: AliasTable): string | null`
  - `interface Proposal { name: string; kind: "airline" | "hotel"; slug: string; programName: string; iata: string | null; carrierName: string | null }`
  - `interface NameProposer { propose(name: string, kind: "airline" | "hotel"): Promise<Proposal> }`
  - `class ClaudeNameProposer implements NameProposer` (constructor `(client: ParseClient, budget: Budget)`); `class ScriptedProposer implements NameProposer` (constructor `(answers: Proposal[])`)

- [ ] **Step 1: Write the failing tests**

`pipelines/partners/aliases.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeName, resolveName } from "./aliases.js";

const TABLE = { "united mileageplus": "global/programs/united-mileageplus", "aeroplan": "global/programs/aeroplan" };

test("names are compared without case, marks or punctuation", () => {
  assert.equal(normalizeName("  United® MileagePlus™ "), "united mileageplus");
  assert.equal(normalizeName("Avios (British Airways Executive Club)"), "avios british airways executive club");
  assert.equal(normalizeName("Delta SkyMiles & More"), "delta skymiles and more");
});

test("a known name resolves through the table, in any spelling", () => {
  assert.equal(resolveName("UNITED MileagePlus®", TABLE), "global/programs/united-mileageplus");
  assert.equal(resolveName("Air Canada Aeroplan", TABLE), null);
});

test("the shipped alias table maps the existing programs", async () => {
  const { loadAliases } = await import("./aliases.js");
  const table = loadAliases(new URL("./aliases.json", import.meta.url).pathname);
  assert.equal(resolveName("Air Canada Aeroplan", table), "global/programs/aeroplan");
  assert.equal(resolveName("ANA Mileage Club", table), "global/programs/ana-mileage-club");
  assert.equal(resolveName("United MileagePlus", table), "global/programs/united-mileageplus");
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `node --import tsx --test pipelines/partners/aliases.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

`pipelines/partners/aliases.json`:

```json
{
  "aeroplan": "global/programs/aeroplan",
  "air canada aeroplan": "global/programs/aeroplan",
  "ana mileage club": "global/programs/ana-mileage-club",
  "all nippon airways ana mileage club": "global/programs/ana-mileage-club",
  "ana": "global/programs/ana-mileage-club",
  "united mileageplus": "global/programs/united-mileageplus",
  "mileageplus": "global/programs/united-mileageplus",
  "united airlines mileageplus": "global/programs/united-mileageplus"
}
```

`pipelines/partners/aliases.ts`:

```ts
import { readFileSync } from "node:fs";
import { z } from "zod";
import type { Budget } from "../extract/budget.js";
import type { ParseClient } from "../extract/claude.js";
import { askStructured, SMALL_MODEL } from "../watch/model.js";

export type AliasTable = Record<string, string>;

export interface Proposal {
  name: string;
  kind: "airline" | "hotel";
  slug: string;
  programName: string;
  iata: string | null;
  carrierName: string | null;
}

export interface NameProposer {
  propose(name: string, kind: "airline" | "hotel"): Promise<Proposal>;
}

export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[®™©]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function loadAliases(file: string): AliasTable {
  return JSON.parse(readFileSync(file, "utf-8")) as AliasTable;
}

export function resolveName(name: string, table: AliasTable): string | null {
  return table[normalizeName(name)] ?? null;
}

const proposalSchema = z.object({
  slug: z.string().describe("Lowercase hyphenated id for the loyalty program, e.g. 'ba-executive-club', 'delta-skymiles', 'marriott-bonvoy'"),
  program_name: z.string().describe("The program's official English name"),
  iata: z.string().nullable().describe("Two-character IATA code of the airline that runs the program; null for hotels"),
  carrier_name: z.string().nullable().describe("The operating airline's English name; null for hotels"),
});

const PROPOSE_SYSTEM = `You identify airline and hotel loyalty programs from the names banks use on their transfer-partner pages. Give the program's own official name and a short lowercase hyphenated slug for it. For an airline program, give the operating airline's two-character IATA code and name. If you are not sure, still answer with your best guess; a human reviews every answer.`;

export class ClaudeNameProposer implements NameProposer {
  constructor(
    private readonly client: ParseClient,
    private readonly budget: Budget,
  ) {}

  async propose(name: string, kind: "airline" | "hotel"): Promise<Proposal> {
    const answer = await askStructured(this.client, this.budget, {
      model: SMALL_MODEL,
      system: PROPOSE_SYSTEM,
      user: `Partner name on the page: ${name}\nKind: ${kind}`,
      schema: proposalSchema,
      maxTokens: 1000,
      where: `name proposal for "${name}"`,
    });
    return {
      name,
      kind,
      slug: answer.slug.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, ""),
      programName: answer.program_name,
      iata: kind === "airline" && answer.iata ? answer.iata.toUpperCase() : null,
      carrierName: kind === "airline" ? answer.carrier_name : null,
    };
  }
}

export class ScriptedProposer implements NameProposer {
  readonly calls: string[] = [];
  constructor(private readonly answers: Proposal[]) {}
  async propose(name: string): Promise<Proposal> {
    this.calls.push(name);
    const next = this.answers.shift();
    if (!next) throw new Error("ScriptedProposer ran out of answers");
    return next;
  }
}
```

In the spec, replace `data/global/aliases.json` with `pipelines/partners/aliases.json` in §3.3, and add: "(outside `data/`, because the validator only accepts entity files there)".

- [ ] **Step 4: Run the tests and typecheck**

Run: `node --import tsx --test pipelines/partners/aliases.test.ts && npm run -s typecheck`
Expected: PASS (3 tests); no type errors.

- [ ] **Step 5: Commit**

```bash
git add pipelines/partners/aliases.ts pipelines/partners/aliases.test.ts pipelines/partners/aliases.json docs/superpowers/specs/2026-12-02-open-points-bulk-backfill-design.md
git commit -m "feat(partners): resolve partner names through a reviewed alias table"
```

---

### Task 2: Partner-page extraction

**Files:**
- Create: `pipelines/partners/extract.ts`, `pipelines/partners/extract.test.ts`

**Interfaces:**
- Consumes: `askStructured` (pipelines/watch/model.ts); `EXTRACTION_MODEL`, `ParseClient` (pipelines/extract/claude.ts); `Budget`; `compactForMatch`, `looksBlank` (pipelines/text/text.ts).
- Produces:
  - `partnerRowSchema`, `partnerPageSchema`; `type PartnerRow = { partner: string; kind: "airline" | "hotel"; ratio_from: number; ratio_to: number; minimum: number | null; increment: number | null; fee: { per_points: number; amount_minor: number; currency: string; cap_minor: number | null } | null; transfer_time: { min_hours: number; max_hours: number } | null; quote: string }`
  - `interface PartnerExtractor { extract(pageText: string, ctx: { programName: string; url: string }): Promise<{ is_partner_page: boolean; rows: PartnerRow[] }> }`
  - `class ClaudePartnerExtractor implements PartnerExtractor` (constructor `(client: ParseClient, budget: Budget)`)
  - `checkRows(rows: PartnerRow[], pageText: string): { kept: PartnerRow[]; dropped: { row: PartnerRow; reason: string }[] }`
  - `wholeRatio(from: number, to: number): { from: number; to: number } | null`
  - `class NotAPartnerPageError extends Error`
  - `readPartnerPage(extractor: PartnerExtractor, pageText: string, ctx): Promise<{ kept: PartnerRow[]; dropped: … }>`: throws `NotAPartnerPageError` on a blank page or when `is_partner_page` is false.

- [ ] **Step 1: Write the failing tests**

`pipelines/partners/extract.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRows, NotAPartnerPageError, readPartnerPage, wholeRatio, type PartnerExtractor, type PartnerRow } from "./extract.js";

const PAGE = `${"Transfer your points to our airline partners. ".repeat(12)}
Air Canada Aeroplan 1:1 Minimum transfer 1,000 points
Avios (British Airways Executive Club) 5:4
Delta SkyMiles 1:1, fee of $0.0006 per point up to $99`;

const row = (over: Partial<PartnerRow>): PartnerRow => ({
  partner: "Air Canada Aeroplan", kind: "airline", ratio_from: 1, ratio_to: 1, minimum: 1000, increment: null, fee: null, transfer_time: null,
  quote: "Air Canada Aeroplan 1:1 Minimum transfer 1,000 points", ...over,
});

test("rows whose quote is on the page are kept", () => {
  const { kept, dropped } = checkRows([row({})], PAGE);
  assert.equal(kept.length, 1);
  assert.equal(dropped.length, 0);
});

test("a row whose quote isn't on the page is dropped with a reason", () => {
  const { kept, dropped } = checkRows([row({ quote: "Air Canada Aeroplan 2:1" })], PAGE);
  assert.equal(kept.length, 0);
  assert.match(dropped[0].reason, /quote not found/);
});

test("fractional ratios become the smallest whole-number ratio", () => {
  assert.deepEqual(wholeRatio(1, 0.8), { from: 5, to: 4 });
  assert.deepEqual(wholeRatio(2.5, 1), { from: 5, to: 2 });
  assert.deepEqual(wholeRatio(1000, 800), { from: 5, to: 4 });
  assert.equal(wholeRatio(1, 0), null);
});

test("a row with a ratio that can't be made whole is dropped", () => {
  const { dropped } = checkRows([row({ ratio_from: 1, ratio_to: 0 })], PAGE);
  assert.match(dropped[0].reason, /ratio/);
});

const extractor = (answer: { is_partner_page: boolean; rows: PartnerRow[] }): PartnerExtractor => ({ extract: async () => answer });

test("a page that isn't a partner list stops the run", async () => {
  await assert.rejects(readPartnerPage(extractor({ is_partner_page: false, rows: [] }), PAGE, { programName: "X", url: "u" }), NotAPartnerPageError);
});

test("a blank page stops the run before any model call", async () => {
  let called = false;
  const spy: PartnerExtractor = { extract: async () => { called = true; return { is_partner_page: true, rows: [] }; } };
  await assert.rejects(readPartnerPage(spy, "Sign in", { programName: "X", url: "u" }), NotAPartnerPageError);
  assert.equal(called, false);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `node --import tsx --test pipelines/partners/extract.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

`pipelines/partners/extract.ts`:

```ts
import { z } from "zod";
import type { Budget } from "../extract/budget.js";
import { EXTRACTION_MODEL, type ParseClient } from "../extract/claude.js";
import { compactForMatch, looksBlank } from "../text/text.js";
import { askStructured } from "../watch/model.js";

export const partnerRowSchema = z.object({
  partner: z.string().describe("The partner program's name exactly as the page shows it"),
  kind: z.enum(["airline", "hotel"]),
  ratio_from: z.number().describe("Points of the bank or hotel program given up"),
  ratio_to: z.number().describe("Partner miles or points received for ratio_from"),
  minimum: z.number().int().nullable().describe("Smallest transfer in the source program's points, if stated"),
  increment: z.number().int().nullable().describe("Transfer step in the source program's points, if stated"),
  fee: z
    .object({
      per_points: z.number().int().describe("Points the fee is charged per, e.g. 1 for '$0.0006 per point'"),
      amount_minor: z.number().int().describe("Fee in minor units for per_points points; $0.0006 per point is per_points 10000, amount_minor 600"),
      currency: z.string(),
      cap_minor: z.number().int().nullable().describe("Largest fee per transfer in minor units, if stated: $99 is 9900"),
    })
    .nullable(),
  transfer_time: z.object({ min_hours: z.number().int(), max_hours: z.number().int() }).nullable(),
  quote: z.string().describe("The page text that states this partner's ratio, copied exactly"),
});

export const partnerPageSchema = z.object({
  is_partner_page: z.boolean().describe("True if this page lists the program's transfer partners"),
  rows: z.array(partnerRowSchema),
});

export type PartnerRow = z.infer<typeof partnerRowSchema>;

export interface PartnerExtractor {
  extract(pageText: string, ctx: { programName: string; url: string }): Promise<{ is_partner_page: boolean; rows: PartnerRow[] }>;
}

export class NotAPartnerPageError extends Error {}

export const PARTNER_SYSTEM_PROMPT = `You read one loyalty program's transfer-partner page and list every partner it states.

One row per partner per kind. Copy the partner's name exactly as written. ratio_from and ratio_to are the stated exchange: "1,000 points = 800 miles" is ratio_from 1000, ratio_to 800; "1:1" is 1 and 1.
minimum and increment are in the source program's points, only when the page states them. fee only when the page states a fee; transfer_time only when it states a time.
For every row, copy into quote the exact page text that states that partner's ratio. Another program checks each quote against the page.
If this page does not list transfer partners (an error page, a sign-in page, an unrelated page), set is_partner_page to false and return no rows.`;

export class ClaudePartnerExtractor implements PartnerExtractor {
  constructor(
    private readonly client: ParseClient,
    private readonly budget: Budget,
  ) {}

  extract(pageText: string, ctx: { programName: string; url: string }) {
    return askStructured(this.client, this.budget, {
      model: EXTRACTION_MODEL,
      system: PARTNER_SYSTEM_PROMPT,
      user: [`Program: ${ctx.programName}`, `Page: ${ctx.url}`, "", "<page_text>", pageText, "</page_text>"].join("\n"),
      schema: partnerPageSchema,
      maxTokens: 16000,
      where: `partners on ${ctx.url}`,
    });
  }
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

export function wholeRatio(from: number, to: number): { from: number; to: number } | null {
  if (!(from > 0) || !(to > 0)) return null;
  const whole = (n: number) => Math.abs(n - Math.round(n)) < 1e-9;
  const scale = [1, 10, 100, 1000].find((k) => whole(from * k) && whole(to * k));
  if (scale === undefined) return null;
  const f = Math.round(from * scale);
  const t = Math.round(to * scale);
  const d = gcd(f, t);
  return { from: f / d, to: t / d };
}

export function checkRows(rows: PartnerRow[], pageText: string): { kept: PartnerRow[]; dropped: { row: PartnerRow; reason: string }[] } {
  const page = compactForMatch(pageText);
  const kept: PartnerRow[] = [];
  const dropped: { row: PartnerRow; reason: string }[] = [];
  for (const row of rows) {
    if (!row.quote.trim() || !page.includes(compactForMatch(row.quote))) {
      dropped.push({ row, reason: "quote not found on the page" });
      continue;
    }
    const ratio = wholeRatio(row.ratio_from, row.ratio_to);
    if (!ratio) {
      dropped.push({ row, reason: `ratio ${row.ratio_from}:${row.ratio_to} can't be written as whole numbers` });
      continue;
    }
    kept.push({ ...row, ratio_from: ratio.from, ratio_to: ratio.to });
  }
  return { kept, dropped };
}

export async function readPartnerPage(extractor: PartnerExtractor, pageText: string, ctx: { programName: string; url: string }) {
  if (looksBlank(pageText)) throw new NotAPartnerPageError(`${ctx.url} came back blank or nearly empty; check the rendering`);
  const answer = await extractor.extract(pageText, ctx);
  if (!answer.is_partner_page) throw new NotAPartnerPageError(`${ctx.url} doesn't look like ${ctx.programName}'s partner page`);
  return checkRows(answer.rows, pageText);
}
```

- [ ] **Step 4: Run the tests and typecheck**

Run: `node --import tsx --test pipelines/partners/extract.test.ts && npm run -s typecheck`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add pipelines/partners/extract.ts pipelines/partners/extract.test.ts
git commit -m "feat(partners): extract partner rows with quote checks and whole-number ratios"
```

---

### Task 3: Records from partner rows

**Files:**
- Create: `pipelines/partners/records.ts`, `pipelines/partners/records.test.ts`

**Interfaces:**
- Consumes: `PartnerRow` (Task 2); `Proposal`, `AliasTable`, `normalizeName` (Task 1); `Timeline`, `Source` (src/replay.ts); `replay` (src/replay.ts); `deepEqual` (src/pointer.ts); `eventKey`, `shortQuote` (pipelines/backfill/assemble.ts).
- Produces:
  - `interface RecordStore { read(id: string): Timeline | null; idsUnder(prefix: string): string[] }`
  - `interface ResolvedRow { row: PartnerRow; to: string; proposal: Proposal | null }`
  - `interface PartnerReport { added: { to: string; row: PartnerRow }[]; changed: { to: string; fields: string[]; row: PartnerRow }[]; unchanged: string[]; missing: string[]; proposed: Proposal[]; conflicts: string[] }`
  - `buildWrites(input: { source: string; rows: ResolvedRow[]; pageUrl: string; today: string; store: RecordStore }): { writes: Map<string, Timeline>; aliases: AliasTable; report: PartnerReport }`
  - `transferId(source: string, to: string): string`
  - `SCHEMA_BASE` from src/schema.ts is used for `$schema`: `${SCHEMA_BASE}<kind>.schema.json`

- [ ] **Step 1: Write the failing tests**

`pipelines/partners/records.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Timeline } from "../../src/replay.js";
import type { PartnerRow } from "./extract.js";
import { buildWrites, transferId, type RecordStore } from "./records.js";

const TODAY = "2026-12-05";
const row = (partner: string, over: Partial<PartnerRow> = {}): PartnerRow => ({
  partner, kind: "airline", ratio_from: 1, ratio_to: 1, minimum: 1000, increment: 1000, fee: null, transfer_time: null, quote: `${partner} 1:1`, ...over,
});

const transfer = (to: string, ratio = { from: 1, to: 1 }): Timeline => ({
  $schema: "x", id: transferId("us/programs/amex-mr", to),
  initial: { effective: "2026-11-30", sources: [], state: { from: "us/programs/amex-mr", to, ratio, block_bonus: null, minimum: 1000, increment: 1000, fee: null, annual_cap: null, transfer_time: null, requires_any_card: null, status: "active" } },
  events: [],
});

function store(records: Timeline[]): RecordStore {
  const byId = new Map(records.map((r) => [r.id, r]));
  return {
    read: (id) => byId.get(id) ?? null,
    idsUnder: (prefix) => [...byId.keys()].filter((id) => id.startsWith(prefix)),
  };
}

test("a transfer id joins the country, the source slug and the partner slug", () => {
  assert.equal(transferId("us/programs/amex-mr", "global/programs/aeroplan"), "us/transfers/amex-mr/aeroplan");
});

test("a new route is written with every required field", () => {
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Aeroplan"), to: "global/programs/aeroplan", proposal: null }], pageUrl: "https://x/partners", today: TODAY, store: store([]) });
  const t = writes.get("us/transfers/amex-mr/aeroplan");
  assert.deepEqual(t?.initial.state, { from: "us/programs/amex-mr", to: "global/programs/aeroplan", ratio: { from: 1, to: 1 }, block_bonus: null, minimum: 1000, increment: 1000, fee: null, annual_cap: null, transfer_time: null, requires_any_card: null, status: "active" });
  assert.equal(t?.initial.effective, TODAY);
  assert.equal(t?.initial.sources[0].quote, "Aeroplan 1:1");
  assert.deepEqual(report.added.map((a) => a.to), ["global/programs/aeroplan"]);
});

test("an unchanged route writes nothing", () => {
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Aeroplan"), to: "global/programs/aeroplan", proposal: null }], pageUrl: "u", today: TODAY, store: store([transfer("global/programs/aeroplan")]) });
  assert.equal(writes.size, 0);
  assert.deepEqual(report.unchanged, ["global/programs/aeroplan"]);
});

test("a changed route gets a dated event from the last read to today", () => {
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Aeroplan", { ratio_from: 5, ratio_to: 4 }), to: "global/programs/aeroplan", proposal: null }], pageUrl: "u", today: TODAY, store: store([transfer("global/programs/aeroplan")]) });
  const event = writes.get("us/transfers/amex-mr/aeroplan")?.events[0];
  assert.deepEqual(event?.effective, { not_before: "2026-11-30", not_after: TODAY });
  assert.deepEqual(event?.changes, [{ op: "set", path: "/ratio", from: { from: 1, to: 1 }, to: { from: 5, to: 4 } }]);
  assert.deepEqual(report.changed[0].fields, ["ratio"]);
});

test("a route missing from the page is reported, not removed", () => {
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [], pageUrl: "u", today: TODAY, store: store([transfer("global/programs/aeroplan")]) });
  assert.equal(writes.size, 0);
  assert.deepEqual(report.missing, ["global/programs/aeroplan"]);
});

test("a proposed airline writes its program, carrier and alias", () => {
  const proposal = { name: "Delta SkyMiles", kind: "airline" as const, slug: "delta-skymiles", programName: "Delta SkyMiles", iata: "DL", carrierName: "Delta Air Lines" };
  const { writes, aliases, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Delta SkyMiles"), to: "global/programs/delta-skymiles", proposal }], pageUrl: "u", today: TODAY, store: store([]) });
  assert.deepEqual(writes.get("global/programs/delta-skymiles")?.initial.state, { name: { en: "Delta SkyMiles" }, type: "airline", operator: "global/carriers/dl", pooling: null, bookable: { default: "alliance", include: null, exclude: null }, links: { official: null } });
  assert.deepEqual(writes.get("global/carriers/dl")?.initial.state, { iata: "DL", name: { en: "Delta Air Lines" }, program: "global/programs/delta-skymiles" });
  assert.deepEqual(aliases, { "delta skymiles": "global/programs/delta-skymiles" });
  assert.equal(report.proposed.length, 1);
});

test("a proposed hotel has no operator and no booking rule", () => {
  const proposal = { name: "Marriott Bonvoy", kind: "hotel" as const, slug: "marriott-bonvoy", programName: "Marriott Bonvoy", iata: null, carrierName: null };
  const { writes } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Marriott Bonvoy", { kind: "hotel" }), to: "global/programs/marriott-bonvoy", proposal }], pageUrl: "u", today: TODAY, store: store([]) });
  const state = writes.get("global/programs/marriott-bonvoy")?.initial.state as Record<string, unknown>;
  assert.equal(state.type, "hotel");
  assert.equal(state.operator, "none");
  assert.equal(state.bookable, "none");
  assert.equal(writes.has("global/carriers/null"), false);
});

test("two rows for one partner write one route and report a conflict", () => {
  const rows = [
    { row: row("Aeroplan"), to: "global/programs/aeroplan", proposal: null },
    { row: row("Aeroplan (Canada)", { ratio_from: 2, ratio_to: 1, quote: "Aeroplan (Canada) 2:1" }), to: "global/programs/aeroplan", proposal: null },
  ];
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows, pageUrl: "u", today: TODAY, store: store([]) });
  assert.equal([...writes.keys()].filter((id) => id.includes("transfers")).length, 1);
  assert.match(report.conflicts[0], /Aeroplan \(Canada\).*global\/programs\/aeroplan/);
});

test("a proposed carrier whose code already exists keeps the existing carrier", () => {
  const existing: Timeline = { $schema: "x", id: "global/carriers/ba", initial: { effective: "2026-11-30", sources: [], state: { iata: "BA", name: { en: "British Airways" }, program: "global/programs/ba-executive-club" } }, events: [] };
  const proposal = { name: "Avios (Qatar)", kind: "airline" as const, slug: "avios-qatar", programName: "Avios", iata: "BA", carrierName: "British Airways" };
  const { writes, report } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Avios (Qatar)"), to: "global/programs/avios-qatar", proposal }], pageUrl: "u", today: TODAY, store: store([existing]) });
  assert.equal(writes.has("global/carriers/ba"), false);
  assert.match(report.conflicts[0], /BA.*already/);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `node --import tsx --test pipelines/partners/records.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

`pipelines/partners/records.ts`:

```ts
import { deepEqual } from "../../src/pointer.js";
import { replay, type Source, type Timeline } from "../../src/replay.js";
import { SCHEMA_BASE } from "../../src/schema.js";
import { eventKey, shortQuote } from "../backfill/assemble.js";
import { normalizeName, type AliasTable, type Proposal } from "./aliases.js";
import type { PartnerRow } from "./extract.js";

export interface RecordStore {
  read(id: string): Timeline | null;
  idsUnder(prefix: string): string[];
}

export interface ResolvedRow {
  row: PartnerRow;
  to: string;
  proposal: Proposal | null;
}

export interface PartnerReport {
  added: { to: string; row: PartnerRow }[];
  changed: { to: string; fields: string[]; row: PartnerRow }[];
  unchanged: string[];
  missing: string[];
  proposed: Proposal[];
  conflicts: string[];
}

const slugOf = (id: string): string => id.split("/").at(-1) as string;
const countryOf = (id: string): string => id.split("/")[0];

export function transferId(source: string, to: string): string {
  return `${countryOf(source)}/transfers/${slugOf(source)}/${slugOf(to)}`;
}

function record(kind: string, id: string, state: Record<string, unknown>, sources: Source[], today: string): Timeline {
  return { $schema: `${SCHEMA_BASE}${kind}.schema.json`, id, initial: { effective: today, state, sources }, events: [] };
}

function transferState(source: string, to: string, row: PartnerRow): Record<string, unknown> {
  return {
    from: source,
    to,
    ratio: { from: row.ratio_from, to: row.ratio_to },
    block_bonus: null,
    minimum: row.minimum,
    increment: row.increment,
    fee: row.fee
      ? {
          per_points: row.fee.per_points,
          amount: { amount: row.fee.amount_minor, currency: row.fee.currency },
          cap: row.fee.cap_minor === null ? null : { amount: row.fee.cap_minor, currency: row.fee.currency },
        }
      : null,
    annual_cap: null,
    transfer_time: row.transfer_time,
    requires_any_card: null,
    status: "active",
  };
}

function lastRead(t: Timeline): string {
  const ends = [t.initial.effective, ...t.events.map((e) => e.effective)].map((e) => (typeof e === "string" ? e : e.not_after));
  return ends.sort().at(-1) as string;
}

export function buildWrites(input: { source: string; rows: ResolvedRow[]; pageUrl: string; today: string; store: RecordStore }): {
  writes: Map<string, Timeline>;
  aliases: AliasTable;
  report: PartnerReport;
} {
  const { source, pageUrl, today, store } = input;
  const writes = new Map<string, Timeline>();
  const aliases: AliasTable = {};
  const report: PartnerReport = { added: [], changed: [], unchanged: [], missing: [], proposed: [], conflicts: [] };
  const seen = new Map<string, string>();
  const cite = (row: PartnerRow): Source => ({ url: pageUrl, archive_url: null, type: "primary", kind: "official-page", accessed: today, quote: shortQuote(row.quote) });

  for (const { row, to, proposal } of input.rows) {
    const id = transferId(source, to);
    const earlier = seen.get(id);
    if (earlier !== undefined) {
      report.conflicts.push(`"${row.partner}" and "${earlier}" both resolve to ${to}; kept the first and skipped "${row.partner}"`);
      continue;
    }
    seen.set(id, row.partner);

    if (proposal && !store.read(to) && !writes.has(to)) {
      report.proposed.push(proposal);
      aliases[normalizeName(proposal.name)] = to;
      const carrierId = proposal.iata ? `global/carriers/${proposal.iata.toLowerCase()}` : null;
      writes.set(
        to,
        record(
          "program",
          to,
          {
            name: { en: proposal.programName },
            type: proposal.kind,
            operator: carrierId ?? "none",
            pooling: null,
            bookable: proposal.kind === "airline" ? { default: "alliance", include: null, exclude: null } : "none",
            links: { official: null },
          },
          [cite(row)],
          today,
        ),
      );
      if (carrierId) {
        if (store.read(carrierId)) {
          report.conflicts.push(`carrier ${proposal.iata} already exists; kept it and did not point it at ${to}`);
        } else {
          writes.set(carrierId, record("carrier", carrierId, { iata: proposal.iata, name: { en: proposal.carrierName ?? proposal.programName }, program: to }, [cite(row)], today));
        }
      }
    }

    const state = transferState(source, to, row);
    const existing = store.read(id);
    if (!existing) {
      writes.set(id, record("transfer", id, state, [cite(row)], today));
      report.added.push({ to, row });
      continue;
    }
    const current = replay(existing, "new").state as Record<string, unknown>;
    const fields = Object.keys(state).filter((k) => !deepEqual(current[k], state[k]));
    if (fields.length === 0) {
      report.unchanged.push(to);
      continue;
    }
    const next = structuredClone(existing);
    const effective = { not_before: lastRead(existing), not_after: today };
    next.events.push({
      key: eventKey(effective, `/${fields[0]}`, new Set(existing.events.map((e) => e.key))),
      announced: null,
      effective,
      audience: "all",
      changes: fields.map((k) => ({ op: "set" as const, path: `/${k}`, from: current[k], to: state[k] })),
      sources: [cite(row)],
      note: `Read from the partner page on ${today}; unchanged when last read on ${effective.not_before}.`,
    });
    writes.set(id, next);
    report.changed.push({ to, fields, row });
  }

  const prefix = `${countryOf(source)}/transfers/${slugOf(source)}/`;
  for (const id of store.idsUnder(prefix)) {
    if (!seen.has(id)) report.missing.push((replay(store.read(id) as Timeline, "new").state as { to: string }).to);
  }
  return { writes, aliases, report };
}
```

If `SCHEMA_BASE` isn't exported from src/schema.ts, export it. It is already exported (`export const SCHEMA_BASE`).

- [ ] **Step 4: Run the tests and typecheck**

Run: `node --import tsx --test pipelines/partners/records.test.ts && npm run -s typecheck`
Expected: PASS (9 tests). If a schema check later rejects a record shape, fix the record in `records.ts`, not the schema.

- [ ] **Step 5: Commit**

```bash
git add pipelines/partners/records.ts pipelines/partners/records.test.ts
git commit -m "feat(partners): turn partner rows into transfer, program and carrier records"
```

---

### Task 4: PR body, multi-file PRs and the `partners` command

**Files:**
- Create: `pipelines/partners/report.ts`, `pipelines/partners/report.test.ts`, `pipelines/partners/sources.json`, `pipelines/partners/e2e.test.ts`, `scripts/partners.ts`
- Modify: `pipelines/backfill/pr.ts` (`openPullRequest` accepts `files`), `pipelines/backfill/pr.test.ts`, `package.json` (script `partners`)

**Interfaces:**
- Consumes: Tasks 1–3; `openPullRequest`, `ensureCleanBase`, `branchFor` (pipelines/backfill/pr.ts); `PoliteFetcher`, `DiskCache`; `PlaywrightRenderer.renderUrl`; `htmlToText`; `stripChrome` (pipelines/watch/normalize.ts); `formatJson`; `validate` (src/validate.ts); `recordRun`, `formatCost` (pipelines/cost/cost.ts).
- Produces:
  - `partnersMarkdown(sourceName: string, report: PartnerReport, dropped: { row: PartnerRow; reason: string }[]): string`
  - `openPullRequest(run, { id, file?, files?, bodyFile, base?, kind? })`: stages every file in `files` (or `file`)
  - `npm run partners -- <program-id> [--dry-run]`
  - `sources.json` shape: `Record<string, { name: string; pages: { url: string; render: boolean }[] }>`

- [ ] **Step 1: Write the failing tests**

`pipelines/partners/report.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { partnersMarkdown } from "./report.js";

const row = { partner: "Aeroplan", kind: "airline" as const, ratio_from: 1, ratio_to: 1, minimum: 1000, increment: 1000, fee: null, transfer_time: null, quote: "Aeroplan 1:1" };

test("the PR body lists added, changed, proposed, missing, conflicts and dropped rows", () => {
  const md = partnersMarkdown("Membership Rewards", {
    added: [{ to: "global/programs/aeroplan", row }],
    changed: [{ to: "global/programs/ana-mileage-club", fields: ["ratio"], row: { ...row, partner: "ANA", ratio_from: 5, ratio_to: 4 } }],
    unchanged: ["global/programs/united-mileageplus"],
    missing: ["global/programs/old"],
    proposed: [{ name: "Delta SkyMiles", kind: "airline", slug: "delta-skymiles", programName: "Delta SkyMiles", iata: "DL", carrierName: "Delta Air Lines" }],
    conflicts: ["carrier BA already exists"],
  }, [{ row: { ...row, partner: "Ghost" }, reason: "quote not found on the page" }]);
  assert.match(md, /\| Aeroplan \| `global\/programs\/aeroplan` \| 1:1 \|/);
  assert.match(md, /ANA.*ratio.*5:4/);
  assert.match(md, /Delta SkyMiles \| `global\/programs\/delta-skymiles` \| DL Delta Air Lines/);
  assert.match(md, /no longer on the page.*global\/programs\/old/s);
  assert.match(md, /carrier BA already exists/);
  assert.match(md, /Ghost.*quote not found/);
  assert.match(md, /1 route unchanged/);
});

test("an empty section is left out", () => {
  const md = partnersMarkdown("X", { added: [], changed: [], unchanged: [], missing: [], proposed: [], conflicts: [] }, []);
  assert.doesNotMatch(md, /Proposed/);
});
```

Append to `pipelines/backfill/pr.test.ts`:

```ts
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
```

`pipelines/partners/e2e.test.ts` (end to end on the real dataset, in a temporary copy):

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { formatJson } from "../../src/canonical.js";
import { validate } from "../../src/validate.js";
import { buildWrites, diskStore } from "./records.js";

test("records built from a partner page pass the dataset's validation", () => {
  const root = mkdtempSync(join(tmpdir(), "partners-e2e-"));
  cpSync(join(import.meta.dirname, "../../data"), join(root, "data"), { recursive: true });
  const store = diskStore(join(root, "data"));
  const proposal = { name: "Delta SkyMiles", kind: "airline" as const, slug: "delta-skymiles", programName: "Delta SkyMiles", iata: "DL", carrierName: "Delta Air Lines" };
  const row = { partner: "Delta SkyMiles", kind: "airline" as const, ratio_from: 1, ratio_to: 1, minimum: 1000, increment: 1000, fee: { per_points: 10000, amount_minor: 600, currency: "USD", cap_minor: 9900 }, transfer_time: null, quote: "Delta SkyMiles 1:1" };
  const { writes } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row, to: "global/programs/delta-skymiles", proposal }], pageUrl: "https://x", today: "2026-12-05", store });
  for (const [id, timeline] of writes) {
    const path = join(root, "data", `${id}.json`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, formatJson(timeline));
  }
  assert.deepEqual(validate(join(root, "data")), []);
});
```

This test also needs `diskStore(dataDir: string): RecordStore` in records.ts, which reads `<dataDir>/<id>.json` and lists ids under a prefix. Add it in Step 3.

- [ ] **Step 2: Run them to see them fail**

Run: `node --import tsx --test pipelines/partners/report.test.ts pipelines/backfill/pr.test.ts pipelines/partners/e2e.test.ts`
Expected: FAIL — report module missing; `files` not supported; `diskStore` missing.

- [ ] **Step 3: Implement**

`pipelines/partners/report.ts`:

```ts
import type { PartnerReport } from "./records.js";
import type { PartnerRow } from "./extract.js";

const ratio = (r: PartnerRow): string => `${r.ratio_from}:${r.ratio_to}`;

export function partnersMarkdown(sourceName: string, report: PartnerReport, dropped: { row: PartnerRow; reason: string }[]): string {
  const out: string[] = [`Transfer partners of ${sourceName}, read from its partner page.`, ""];
  if (report.added.length > 0) {
    out.push("### Routes added", "", "| Partner on the page | Program | Ratio | Quote |", "|---|---|---|---|");
    for (const a of report.added) out.push(`| ${a.row.partner} | \`${a.to}\` | ${ratio(a.row)} | ${a.row.quote} |`);
    out.push("");
  }
  if (report.changed.length > 0) {
    out.push("### Routes changed", "", "| Partner | Program | Fields | New ratio |", "|---|---|---|---|");
    for (const c of report.changed) out.push(`| ${c.row.partner} | \`${c.to}\` | ${c.fields.join(", ")} | ${ratio(c.row)} |`);
    out.push("");
  }
  if (report.proposed.length > 0) {
    out.push("### Proposed new programs and carriers (merging this PR accepts them)", "", "| Name on the page | Program | Carrier |", "|---|---|---|");
    for (const p of report.proposed) out.push(`| ${p.name} | \`global/programs/${p.slug}\` | ${p.iata ? `${p.iata} ${p.carrierName ?? ""}`.trim() : "—"} |`);
    out.push("");
  }
  if (report.missing.length > 0) out.push("### Routes no longer on the page (not removed; decide by hand)", "", ...report.missing.map((m) => `- \`${m}\``), "");
  if (report.conflicts.length > 0) out.push("### Conflicts", "", ...report.conflicts.map((c) => `- ${c}`), "");
  if (dropped.length > 0) out.push("### Rows dropped", "", ...dropped.map((d) => `- ${d.row.partner}: ${d.reason}`), "");
  if (report.unchanged.length > 0) out.push(`${report.unchanged.length} route${report.unchanged.length === 1 ? "" : "s"} unchanged.`);
  return out.join("\n");
}
```

Add `diskStore` to `records.ts`:

```ts
export function diskStore(dataDir: string): RecordStore {
  return {
    read: (id) => {
      const path = join(dataDir, `${id}.json`);
      return existsSync(path) ? (JSON.parse(readFileSync(path, "utf-8")) as Timeline) : null;
    },
    idsUnder: (prefix) => {
      const dir = join(dataDir, prefix);
      if (!existsSync(dir)) return [];
      return readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => `${prefix}${f.slice(0, -5)}`).sort();
    },
  };
}
```

with the imports `existsSync`, `readdirSync`, `readFileSync` from `node:fs` and `join` from `node:path`.

In `pipelines/backfill/pr.ts`, change the options to `{ id: string; file?: string; files?: string[]; bodyFile: string; base?: string; kind?: string }`.
- Compute `const files = opts.files ?? (opts.file ? [opts.file] : [])`, and throw if it's empty.
- Replace `git add opts.file` with `git add ...files`.
- Use `files.join(", ")` in the "unchanged" message.

Existing callers pass `file` and keep working.

`pipelines/partners/sources.json` (batch A sources; Task 6 fills in and checks the URLs):

```json
{
  "us/programs/amex-mr": { "name": "Amex Membership Rewards", "pages": [] },
  "us/programs/chase-ur": { "name": "Chase Ultimate Rewards", "pages": [] },
  "us/programs/capital-one-miles": { "name": "Capital One Miles", "pages": [] }
}
```

`scripts/partners.ts`:

```ts
import Anthropic from "@anthropic-ai/sdk";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { formatJson } from "../src/canonical.js";
import { validate } from "../src/validate.js";
import { ensureCleanBase, openPullRequest, type Run } from "../pipelines/backfill/pr.js";
import { formatCost, recordRun } from "../pipelines/cost/cost.js";
import { Budget } from "../pipelines/extract/budget.js";
import { DiskCache } from "../pipelines/fetch/cache.js";
import { PoliteFetcher } from "../pipelines/fetch/http.js";
import { ClaudeNameProposer, loadAliases, resolveName } from "../pipelines/partners/aliases.js";
import { ClaudePartnerExtractor, readPartnerPage, type PartnerRow } from "../pipelines/partners/extract.js";
import { buildWrites, diskStore, type ResolvedRow } from "../pipelines/partners/records.js";
import { partnersMarkdown } from "../pipelines/partners/report.js";
import { PlaywrightRenderer } from "../pipelines/render/playwright.js";
import { htmlToText } from "../pipelines/text/text.js";
import { stripChrome } from "../pipelines/watch/normalize.js";

const root = join(import.meta.dirname, "..");
const args = process.argv.slice(2);
const source = args.find((a) => !a.startsWith("--"));
const dryRun = args.includes("--dry-run");
if (!source) throw new Error("Usage: npm run partners -- <program-id> [--dry-run]");
const sources = JSON.parse(readFileSync(join(root, "pipelines/partners/sources.json"), "utf-8")) as Record<string, { name: string; pages: { url: string; render: boolean }[] }>;
const entry = sources[source];
if (!entry || entry.pages.length === 0) throw new Error(`No partner pages listed for ${source} in pipelines/partners/sources.json`);
const exec = promisify(execFile);
const run: Run = async (command, commandArgs) => (await exec(command, commandArgs, { cwd: root })).stdout;
if (!dryRun) await ensureCleanBase(run);

const today = new Date().toISOString().slice(0, 10);
const budget = new Budget(5);
const client = new Anthropic();
const extractor = new ClaudePartnerExtractor(client, budget);
const proposer = new ClaudeNameProposer(client, budget);
const aliasFile = join(root, "pipelines/partners/aliases.json");
const aliases = loadAliases(aliasFile);
const fetcher = new PoliteFetcher({ cache: new DiskCache(mkdtempSync(join(tmpdir(), "partners-"))) });
const renderer = new PlaywrightRenderer();
const dataDir = join(root, "data");

try {
  const resolved: ResolvedRow[] = [];
  const dropped: { row: PartnerRow; reason: string }[] = [];
  let pageUrl = entry.pages[0].url;
  for (const page of entry.pages) {
    pageUrl = page.url;
    const html = page.render ? await renderer.renderUrl(page.url) : (await fetcher.get(page.url)).body;
    const result = await readPartnerPage(extractor, htmlToText(stripChrome(html)), { programName: entry.name, url: page.url });
    dropped.push(...result.dropped);
    for (const row of result.kept) {
      const known = resolveName(row.partner, aliases);
      if (known) {
        resolved.push({ row, to: known, proposal: null });
        continue;
      }
      const proposal = await proposer.propose(row.partner, row.kind);
      resolved.push({ row, to: `global/programs/${proposal.slug}`, proposal });
    }
  }
  const { writes, aliases: newAliases, report } = buildWrites({ source, rows: resolved, pageUrl, today, store: diskStore(dataDir) });
  const body = partnersMarkdown(entry.name, report, dropped);
  console.log(body);
  if (writes.size === 0) {
    console.log("Nothing changed; no PR.");
  } else if (!dryRun) {
    const files: string[] = [];
    for (const [id, timeline] of writes) {
      const path = join(dataDir, `${id}.json`);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, formatJson(timeline));
      files.push(`data/${id}.json`);
    }
    if (Object.keys(newAliases).length > 0) {
      writeFileSync(aliasFile, `${JSON.stringify({ ...aliases, ...newAliases }, Object.keys({ ...aliases, ...newAliases }).sort(), 2)}\n`);
      files.push("pipelines/partners/aliases.json");
    }
    const issues = validate(dataDir);
    if (issues.length > 0) throw new Error(`The new records fail validation:\n${issues.map((i) => `${i.file}: ${i.message}`).join("\n")}`);
    const bodyFile = join(mkdtempSync(join(tmpdir(), "partners-body-")), "body.md");
    writeFileSync(bodyFile, body);
    console.log(`Opened ${await openPullRequest(run, { id: source, files, bodyFile, kind: "partners" })}`);
  }
} finally {
  await renderer.close();
  const cost = { ...budget.report(), storeHits: 0 };
  if (recordRun(join(root, ".cache/costs.jsonl"), { ...cost, date: today, command: "partners", subject: source, via: "api" })) console.log(formatCost(cost));
}
```

Add `"partners": "tsx scripts/partners.ts"` to `package.json`.

- [ ] **Step 4: Run the tests and typecheck**

Run: `node --import tsx --test pipelines/partners/report.test.ts pipelines/backfill/pr.test.ts pipelines/partners/e2e.test.ts && npm test 2>&1 | grep -E "^ℹ (pass|fail)" && npm run -s typecheck`
Expected: PASS; `fail 0`. If the e2e test reports schema issues, fix the record shapes in records.ts.

- [ ] **Step 5: Commit**

```bash
git add pipelines/partners pipelines/backfill/pr.ts pipelines/backfill/pr.test.ts scripts/partners.ts package.json
git commit -m "feat(partners): open one PR per program's partner list"
```

---

### Task 5: Alliance members

**Files:**
- Create: `pipelines/partners/alliances.ts`, `pipelines/partners/alliances.test.ts`, `scripts/alliances.ts`
- Modify: `package.json` (script `alliances`)

**Interfaces:**
- Consumes: `askStructured` (pipelines/watch/model.ts), `EXTRACTION_MODEL`; `RecordStore` and `diskStore` (Task 3/4); `Timeline` and `replay` (src/replay.ts); `openPullRequest` with `files` (Task 4).
- Produces:
  - `allianceSchema` (`{ is_member_page: boolean; members: { airline: string; iata: string; quote: string }[] }`)
  - `buildAllianceWrites(input: { alliance: string; members: { airline: string; iata: string; quote: string }[]; pageUrl: string; today: string; store: RecordStore }): { writes: Map<string, Timeline>; added: string[]; removed: string[] }`
  - `npm run alliances -- <global/alliances/id> <member-page-url> [--render] [--dry-run]`

- [ ] **Step 1: Write the failing tests**

`pipelines/partners/alliances.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Timeline } from "../../src/replay.js";
import { buildAllianceWrites } from "./alliances.js";

const STAR: Timeline = { $schema: "x", id: "global/alliances/star-alliance", initial: { effective: "2026-11-29", sources: [], state: { name: { en: "Star Alliance" }, members: { ac: true, nh: true, ua: true }, members_complete: false } }, events: [] };
const store = (records: Timeline[]) => ({ read: (id: string) => records.find((r) => r.id === id) ?? null, idsUnder: () => [] });
const m = (airline: string, iata: string) => ({ airline, iata, quote: airline });

test("a full member list completes the alliance with a dated event", () => {
  const { writes, added } = buildAllianceWrites({ alliance: "global/alliances/star-alliance", members: [m("Air Canada", "AC"), m("ANA", "NH"), m("United", "UA"), m("Lufthansa", "LH")], pageUrl: "u", today: "2026-12-05", store: store([STAR]) });
  const event = writes.get("global/alliances/star-alliance")?.events[0];
  assert.deepEqual(event?.changes, [
    { op: "set", path: "/members", from: { ac: true, nh: true, ua: true }, to: { ac: true, lh: true, nh: true, ua: true } },
    { op: "set", path: "/members_complete", from: false, to: true },
  ]);
  assert.deepEqual(added, ["lh"]);
});

test("a member with no carrier record gets one with an unknown program", () => {
  const { writes } = buildAllianceWrites({ alliance: "global/alliances/star-alliance", members: [m("Air Canada", "AC"), m("ANA", "NH"), m("United", "UA"), m("Lufthansa", "LH")], pageUrl: "u", today: "2026-12-05", store: store([STAR]) });
  assert.deepEqual(writes.get("global/carriers/lh")?.initial.state, { iata: "LH", name: { en: "Lufthansa" }, program: null });
});

test("a member that left is reported, not silently dropped", () => {
  const { removed } = buildAllianceWrites({ alliance: "global/alliances/star-alliance", members: [m("Air Canada", "AC"), m("United", "UA")], pageUrl: "u", today: "2026-12-05", store: store([STAR]) });
  assert.deepEqual(removed, ["nh"]);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `node --import tsx --test pipelines/partners/alliances.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

`pipelines/partners/alliances.ts`:

```ts
import { z } from "zod";
import { replay, type Source, type Timeline } from "../../src/replay.js";
import { SCHEMA_BASE } from "../../src/schema.js";
import { shortQuote } from "../backfill/assemble.js";
import type { RecordStore } from "./records.js";

export const allianceSchema = z.object({
  is_member_page: z.boolean().describe("True if the page lists the alliance's member airlines"),
  members: z.array(z.object({ airline: z.string(), iata: z.string().describe("Two-character IATA code"), quote: z.string().describe("The page text naming this member, copied exactly") })),
});

export const ALLIANCE_SYSTEM_PROMPT = `You read an airline alliance's member page and list every full member airline (not connecting partners or affiliates unless the page calls them members). Give each airline's name as written, its two-character IATA code, and the exact page text naming it.`;

export function buildAllianceWrites(input: { alliance: string; members: { airline: string; iata: string; quote: string }[]; pageUrl: string; today: string; store: RecordStore }): {
  writes: Map<string, Timeline>;
  added: string[];
  removed: string[];
} {
  const { alliance, pageUrl, today, store } = input;
  const existing = store.read(alliance);
  if (!existing) throw new Error(`${alliance} doesn't exist; add the alliance record first`);
  const cite = (quote: string): Source => ({ url: pageUrl, archive_url: null, type: "primary", kind: "official-page", accessed: today, quote: shortQuote(quote) });
  const state = replay(existing, "new").state as { members: Record<string, true>; members_complete: boolean };
  const codes = [...new Set(input.members.map((m) => m.iata.toLowerCase()))].sort();
  const before = Object.keys(state.members).sort();
  const writes = new Map<string, Timeline>();
  const added = codes.filter((c) => !before.includes(c));
  const removed = before.filter((c) => !codes.includes(c));
  const members: Record<string, true> = Object.fromEntries([...codes, ...removed].sort().map((c) => [c, true as const]));
  const changes = [];
  if (added.length > 0) changes.push({ op: "set" as const, path: "/members", from: state.members, to: members });
  if (!state.members_complete && removed.length === 0) changes.push({ op: "set" as const, path: "/members_complete", from: false, to: true });
  if (changes.length > 0) {
    const next = structuredClone(existing);
    next.events.push({ key: `${today.slice(0, 7)}-members`, announced: null, effective: today, audience: "all", changes, sources: [cite(input.members[0]?.quote ?? "")], note: null });
    writes.set(alliance, next);
  }
  for (const m of input.members) {
    const id = `global/carriers/${m.iata.toLowerCase()}`;
    if (store.read(id) || writes.has(id)) continue;
    writes.set(id, { $schema: `${SCHEMA_BASE}carrier.schema.json`, id, initial: { effective: today, state: { iata: m.iata.toUpperCase(), name: { en: m.airline }, program: null }, sources: [cite(m.quote)] }, events: [] });
  }
  return { writes, added, removed };
}
```

Members that left stay in the record, and the list is not marked complete, until a human decides.

`scripts/alliances.ts`:

```ts
import Anthropic from "@anthropic-ai/sdk";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { formatJson } from "../src/canonical.js";
import { validate } from "../src/validate.js";
import { ensureCleanBase, openPullRequest, type Run } from "../pipelines/backfill/pr.js";
import { formatCost, recordRun } from "../pipelines/cost/cost.js";
import { Budget } from "../pipelines/extract/budget.js";
import { EXTRACTION_MODEL } from "../pipelines/extract/claude.js";
import { DiskCache } from "../pipelines/fetch/cache.js";
import { PoliteFetcher } from "../pipelines/fetch/http.js";
import { ALLIANCE_SYSTEM_PROMPT, allianceSchema, buildAllianceWrites } from "../pipelines/partners/alliances.js";
import { diskStore } from "../pipelines/partners/records.js";
import { PlaywrightRenderer } from "../pipelines/render/playwright.js";
import { compactForMatch, htmlToText, looksBlank } from "../pipelines/text/text.js";
import { askStructured } from "../pipelines/watch/model.js";
import { stripChrome } from "../pipelines/watch/normalize.js";

const root = join(import.meta.dirname, "..");
const args = process.argv.slice(2);
const [alliance, url] = args.filter((a) => !a.startsWith("--"));
const dryRun = args.includes("--dry-run");
if (!alliance || !url) throw new Error("Usage: npm run alliances -- <global/alliances/id> <member-page-url> [--render] [--dry-run]");
const exec = promisify(execFile);
const run: Run = async (command, commandArgs) => (await exec(command, commandArgs, { cwd: root })).stdout;
if (!dryRun) await ensureCleanBase(run);
const today = new Date().toISOString().slice(0, 10);
const budget = new Budget(2);
const renderer = new PlaywrightRenderer();
const dataDir = join(root, "data");

try {
  const html = args.includes("--render") ? await renderer.renderUrl(url) : (await new PoliteFetcher({ cache: new DiskCache(mkdtempSync(join(tmpdir(), "alliances-"))) }).get(url)).body;
  const text = htmlToText(stripChrome(html));
  if (looksBlank(text)) throw new Error(`${url} came back blank; try --render`);
  const answer = await askStructured(new Anthropic(), budget, { model: EXTRACTION_MODEL, system: ALLIANCE_SYSTEM_PROMPT, user: `Alliance: ${alliance}\nPage: ${url}\n\n<page_text>\n${text}\n</page_text>`, schema: allianceSchema, maxTokens: 8000, where: `members on ${url}` });
  if (!answer.is_member_page) throw new Error(`${url} doesn't look like ${alliance}'s member list`);
  const page = compactForMatch(text);
  const kept = answer.members.filter((m) => page.includes(compactForMatch(m.quote)));
  const dropped = answer.members.filter((m) => !kept.includes(m));
  const { writes, added, removed } = buildAllianceWrites({ alliance, members: kept, pageUrl: url, today, store: diskStore(dataDir) });
  const body = [
    `Members of \`${alliance}\`, read from ${url}.`,
    "",
    `Added: ${added.join(", ") || "none"}`,
    `No longer listed (kept; decide by hand): ${removed.join(", ") || "none"}`,
    `Dropped (quote not on the page): ${dropped.map((m) => m.airline).join(", ") || "none"}`,
    `New carrier records: ${[...writes.keys()].filter((id) => id.startsWith("global/carriers/")).join(", ") || "none"}`,
  ].join("\n");
  console.log(body);
  if (writes.size === 0) {
    console.log("Nothing changed; no PR.");
  } else if (!dryRun) {
    const files: string[] = [];
    for (const [id, timeline] of writes) {
      const path = join(dataDir, `${id}.json`);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, formatJson(timeline));
      files.push(`data/${id}.json`);
    }
    const issues = validate(dataDir);
    if (issues.length > 0) throw new Error(`The new records fail validation:\n${issues.map((i) => `${i.file}: ${i.message}`).join("\n")}`);
    const bodyFile = join(mkdtempSync(join(tmpdir(), "alliances-body-")), "body.md");
    writeFileSync(bodyFile, body);
    console.log(`Opened ${await openPullRequest(run, { id: alliance, files, bodyFile, kind: "alliances" })}`);
  }
} finally {
  await renderer.close();
  const cost = { ...budget.report(), storeHits: 0 };
  if (recordRun(join(root, ".cache/costs.jsonl"), { ...cost, date: today, command: "alliances", subject: alliance, via: "api" })) console.log(formatCost(cost));
}
```

Add `"alliances": "tsx scripts/alliances.ts"` to `package.json`.

- [ ] **Step 4: Run the tests and typecheck**

Run: `node --import tsx --test pipelines/partners/alliances.test.ts && npm test 2>&1 | grep -E "^ℹ (pass|fail)" && npm run -s typecheck`
Expected: PASS; `fail 0`.

- [ ] **Step 5: Commit**

```bash
git add pipelines/partners/alliances.ts pipelines/partners/alliances.test.ts scripts/alliances.ts package.json
git commit -m "feat(partners): read alliance member lists"
```

---

### Task 6: Run the partners pipeline for batch A (operational; stops for merges)

**Files:**
- Modify: `pipelines/partners/sources.json`, `.github/workflows/watch-pages.yml` (`timeout-minutes: 300`)

This task runs real extractions through the API (about $0.10 per page). Each PR needs the user's review and merge before the next step that depends on it. **Stop and ask the user at each merge point.**

- [ ] **Step 1: Find and check partner-page URLs**

For each source, find the official partner-list page or pages and check each with `curl -sL -o /dev/null -w "%{http_code} %{url_effective}"`.
- **Bank programs:** Amex Membership Rewards, Chase Ultimate Rewards and Capital One Miles.
- **Hotel programs:** Marriott Bonvoy (airline partners), Hilton Honors (airline partners), IHG One Rewards (airline partners) and World of Hyatt (airline partners).
- **Render flag:** mark `render: true` when the partner table is drawn by JavaScript. Check this by fetching the page and looking for a known partner name in `htmlToText` of the raw HTML.

Add the hotel programs to `sources.json` under the ids the bank PRs will create (`global/programs/marriott-bonvoy` and so on), with their pages. Commit "chore(partners): list batch A partner pages" together with the watcher timeout change.

- [ ] **Step 2: Dry-run the three bank programs**

Run: `npx tsx --env-file=../iexj/.env scripts/partners.ts us/programs/amex-mr --dry-run`, then the same for `chase-ur` and `capital-one-miles`.
Expected: each prints a PR body with routes added, routes unchanged (the 5 existing routes), proposals for new programs, and no NotAPartnerPageError. Read the proposals table. A wrong slug or IATA code is fixed by adding an entry to `pipelines/partners/overrides.json`, then re-running, never by editing the output.

- [ ] **Step 3: Open the three bank PRs one at a time, stopping for each merge**

Run one source without `--dry-run`, ask the user to merge its PR, `git pull`, then the next.
Expected: one PR per source (`partners/us-programs-…`) with green CI.
The sources overlap heavily, so parallel PRs would conflict or duplicate programs. **Stop and ask the user to review and merge each PR before running the next source.** Hotel and airline programs only exist once these merge.

- [ ] **Step 4: Hotel programs, then stop**

After the merges, `git pull`, then dry-run Marriott, Hilton, IHG and Hyatt and open their PRs the same way as Step 3: one source without `--dry-run`, ask the user to merge its PR, `git pull`, then the next. **Stop and ask the user to merge each one before the next.**

- [ ] **Step 5: Alliances, then stop**

Run `npm run alliances` for `global/alliances/star-alliance`, then for oneworld and SkyTeam with their member pages.
- If oneworld or SkyTeam has no record yet, add the alliance record first in a small commit: `name`, `members: {}`, `members_complete: false`, with a primary source.
- Open the PRs. **Stop and ask the user to merge them.**

Ledger the PR numbers, the API spend from `npm run costs`, and any aliases you corrected.

---

### Task 7: Batch A targets (operational; stops for merge)

**Files:**
- Modify: `pipelines/backfill/targets.json`

- [ ] **Step 1: Research each batch A card**

For each card in spec §4.1, record:
- the official product-page URL, checked with curl;
- the `render` flag (true for www.americanexpress.com, false for creditcards.chase.com, as for existing targets);
- the static fields in the same shape as existing entries: `name`, `issuer`, `network`, `segment`, `family`, `status: "active"`, `predecessor: null`, `program`, `business` (`"none"` for personal cards, null when unknown for business cards), `requires_local_credit_history: null`, `links`.

The `program` must be an id that exists after Task 6, for example `global/programs/delta-skymiles` or `global/programs/marriott-bonvoy`. Leave out any card whose program isn't in the data, and list it in the PR body instead.

- [ ] **Step 2: Check the scope rule**

Run `npm run validate` after a trial backfill-free check: write each card's static state as a minimal timeline into a temporary copy of `data/` and run `validate` on it. Every target card must be in scope (§4.5 of the parent spec). Drop any that isn't, and say why in the PR.

- [ ] **Step 3: Open the targets PR, then stop**

Commit "data: batch A backfill targets (N cards)" on branch `targets/batch-a`, push and open a PR listing every card with its program. **Stop and ask the user to merge it.**

---

### Task 8: Backfill batch A (operational; long-running; stops for merges)

- [ ] **Step 1: Run each card through the session**

After the targets PR merges, for each batch A id in targets order:

```bash
npm run -s backfill -- <id> --via session
npm run -s leads -- <id>
```

Run them in the background, one card at a time.
- **Usage limits:** a limit ends a card cleanly; resume later and stored answers skip finished work.
- **Failures:** a card that fails for another reason, such as a blank render, is listed with its error and skipped.
- **Ledger:** after each card, record its PR number, the change count and the session calls.

- [ ] **Step 2: Report, then stop**

When the batch is done, give the user:
- the list of card PRs;
- any cards skipped or failed;
- the session use from `npm run costs`.

**Stop and ask the user to review and merge, singly or in bulk.**

- [ ] **Step 3: Raise the watcher budget when the dataset passes 60 cards**

After the merges, if `ls data/us/cards/*/*.json | wc -l` is more than 60, set `monthly_cap_usd` to 50 in `watch/config.json`. Commit "chore(watch): raise the monthly cap for the larger dataset" and push it with the user's OK.
