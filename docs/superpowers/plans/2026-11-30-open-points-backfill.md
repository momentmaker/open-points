# open-points Wayback Backfill (Plan 2b) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn a card's archived pages into a sourced timeline. Find every URL the card's page has had, read one snapshot per quarter, find the changes, narrow each change to the shortest window the archive allows, write the card file, and open one PR per card with an evidence table. The Sapphire Reserve acceptance run comes at the end.

**Architecture:** `pipelines/backfill/` holds pure, tested steps:
- `observe`: snapshot → tracked values with quotes.
- `changes`: a series of observations → lasting changes.
- `bisect`: a change → its narrowest window.
- `assemble`: observations and dated changes → a timeline that passes the dataset checks.
- `evidence`: the PR body.
- `pr`: git and gh commands through an injected runner.

`scripts/backfill.ts` wires them together with the Plan 2a fetcher, extractor and budget. Every network, API and git call is injected, so the tests make none.

**Tech Stack:** As in Plan 2a: Node ≥ 22, TypeScript strict ESM, `tsx`, `node:test`, `@anthropic-ai/sdk` 1.14, `zod` 4. Uses the `gh` CLI for PRs.

**Spec:** `docs/superpowers/specs/2026-11-29-open-points-v1-design.md` (§4.2, §4.3, §4.6, §5.1, §5.2, §7)

## Roadmap

| Plan | Delivers |
|---|---|
| 1. Core | Done |
| 2a. Extraction | Done (eval passed: precision 0.982, recall 0.835) |
| **2b. Wayback backfill (this plan)** | Plan 2a carry-overs, extraction store, URL discovery, observations, change detection, bisect, assembly, evidence, PRs, flagship targets, cost reporting and estimates, Sapphire Reserve acceptance run |
| 2c. Leads and agreements | Secondary-source leads (blogs), CFPB card agreements, events for existing cardholders, cards whose pages are JavaScript-only in the archive (Amex, Capital One) |
| 3. Watcher + feeds | As before |
| 4. Distribution + release | As before |

## Global Constraints

- Everything in Plans 1 and 2a still holds:
  - canonical JSON
  - `null` = unknown
  - ids = paths
  - integer minor units
  - raw pages only in `.cache/`
  - commit messages that explain why and end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`
- Archive requests (`web.archive.org`) go through `curl` and at least 15 s apart, because the archive answers Node's fetch client with HTTP 429 ("suspected abusive bot traffic") while curl with the same user agent gets 200; `Retry-After` and the exit-75 abort on a persistent 429 still apply.
- A source quote is at most 200 characters (`common.schema.json`), so longer quotes are cut at a word boundary.
- Every event derived from an issuer's own card page has `audience: "new"`. Those pages show terms for applicants. Existing-cardholder dates come from leads in Plan 2c.
- An event's `effective` is the window between the last snapshot showing the old value and the first showing the new one. When both fall on the same day, it is that full date.
- A value seen in only one snapshot is noise, not a change, unless it is the newest snapshot.
- A snapshot whose value is unknown (field missing, blank page, not a card page) never creates or ends a change.
- `npm run backfill` takes `--max-usd` (default `10`) and `--dry-run`. Without `--dry-run` it refuses to start unless the working tree is clean and on `main`.
- **No live API run, push or PR in this plan happens without the maintainer's go-ahead.** Task 9 ends at that stop.

## Review Focus

1. **An unknown reading between two equal values** must not produce a change (for example, a 2020 snapshot whose fee wasn't extracted between two $450 readings). Test in Task 5.
2. **A one-snapshot blip** (an extraction mistake or a short promotion) must not produce two events, one there and one back. Test in Task 5.
3. **Bisect meeting unreadable snapshots** must skip them and still end with a valid, wider window, never loop. Test in Task 6.
4. **Two changes to one field in the same month** need distinct event keys. Test in Task 7.
5. **A dry run** must never call git or gh. Test in Task 8.

## File Structure

```
pipelines/
  cli/args.ts                    numberFlag (--name 3 and --name=3)
  extract/store.ts               ExtractionStore: memory and disk, keyed by model+prompt+card+text
  backfill/fixtures.ts           test builders: snap, obs, fee, rate (no tests inside)
  backfill/observe.ts            SnapshotObserver, trackedValues, factQuotes
  backfill/changes.ts            detectChanges, classify
  backfill/bisect.ts             bisect, changeWindow
  backfill/assemble.ts           baseState, assembleTimeline, checkTimeline, shortQuote, eventKey, windowStart
  backfill/evidence.ts           evidenceMarkdown
  backfill/pr.ts                 ensureCleanBase, openPullRequest, branchFor
  backfill/targets.json          per-card URLs and static fields
  cost/cost.ts                   cost report, cost log, estimate, summary
scripts/backfill.ts              npm run backfill -- <id> [--dry-run] [--max-usd N]
scripts/as-of.ts                 npm run as-of -- <id> <YYYY-MM-DD> [new|existing]
scripts/costs.ts                 npm run costs (spend per card and per call)
```

---

### Task 1: Plan 2a carry-overs

**Files:**
- Create: `pipelines/cli/args.ts`, `pipelines/cli/args.test.ts`
- Modify: `pipelines/extract/verify.ts`, `pipelines/extract/verify.test.ts`, `pipelines/extract/claude.ts`, `pipelines/eval/run.ts`, `scripts/eval-accuracy.ts`, `pipelines/wayback/wayback.ts`, `pipelines/wayback/wayback.test.ts`, `IMPLEMENTATION_PLAN.md`

**Interfaces:**
- Produces:
  - `interface Rejected { field: string; quote: string | null }`
  - `verifyQuotes(...)` now returns `{ extracted; dropped; rejected: Rejected[] }`
  - `numberFlag(argv: string[], name: string, fallback: number): number`
  - `cdxUrl(pageUrl: string, to?: string)`
  - `listSnapshots(fetcher, pageUrl, to?: string)`
  - `parseCdx` throws `CDX response is not JSON` on a non-JSON body

- [ ] **Step 1: Write the failing tests**

Append to `pipelines/extract/verify.test.ts`:

```ts
test("a rejected value keeps the quote that failed, for debugging", () => {
  const extraction = sampleExtraction();
  extraction.annual_fee.quote = "Annual Fee";
  assert.deepEqual(verifyQuotes(extraction, PAGE).rejected, [{ field: "annual_fee", quote: "Annual Fee" }]);
});
```

Append to `pipelines/wayback/wayback.test.ts`:

```ts
test("cdxUrl can bound the query to a day so the cached answer refreshes", () => {
  assert.equal(new URL(cdxUrl(PAGE, "20261130")).searchParams.get("to"), "20261130");
  assert.equal(new URL(cdxUrl(PAGE)).searchParams.has("to"), false);
});

test("a CDX answer that isn't JSON fails with a clear message", () => {
  assert.throws(() => parseCdx("<html>Too many requests</html>"), /CDX response is not JSON/);
});
```

`pipelines/cli/args.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { numberFlag } from "./args.js";

test("a number flag reads both --name 3 and --name=3", () => {
  assert.equal(numberFlag(["--max-usd", "3"], "max-usd", 5), 3);
  assert.equal(numberFlag(["--max-usd=2.5"], "max-usd", 5), 2.5);
});

test("a missing flag uses the fallback and a flag without a value is not a number", () => {
  assert.equal(numberFlag([], "max-usd", 5), 5);
  assert.ok(Number.isNaN(numberFlag(["--max-usd"], "max-usd", 5)));
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail)|^✖|ERR_MODULE_NOT_FOUND" | sort -u`
Expected:
- `args.test.ts` fails with a missing module.
- The `rejected` test fails (`undefined`).
- The `to` test fails (`null` ≠ `"20261130"`).
- The JSON test fails because the error is a `SyntaxError`, not the expected message.

- [ ] **Step 3: Implement**

`pipelines/cli/args.ts`:

```ts
export function numberFlag(argv: string[], name: string, fallback: number): number {
  const inline = argv.find((arg) => arg.startsWith(`--${name}=`));
  if (inline) return Number(inline.slice(name.length + 3));
  const index = argv.indexOf(`--${name}`);
  return index >= 0 ? Number(argv[index + 1]) : fallback;
}
```

In `pipelines/extract/verify.ts`:
- Add after the imports:

```ts
export interface Rejected {
  field: string;
  quote: string | null;
}
```

- Change the signature to `export function verifyQuotes(extracted: ExtractedCard, pageText: string): { extracted: ExtractedCard; dropped: string[]; rejected: Rejected[] } {`.
- Replace the `check` helper and its five calls, and the earn filter, so each failure also records its quote:

```ts
  const rejected: Rejected[] = [];
  const check = (field: string, quote: string | null, ok: boolean, clear: () => void) => {
    if (ok) return;
    clear();
    dropped.push(field);
    rejected.push({ field, quote });
  };
```

The five calls become:
- `check("name", name.quote, …)`
- `check("network", network.quote, …)`
- `check("annual_fee", fee.quote, …)`
- `check("fx_fee_bps", fx.quote, …)`
- `check("public_offer", offer.quote, …)`

Each keeps its existing condition and clear function.

The earn filter becomes:

```ts
  result.earn = result.earn.filter((rate) => {
    if (onPage(rate.quote) && statesNumber(rate.quote, rate.points)) return true;
    dropped.push(`earn:${rate.label}`);
    rejected.push({ field: `earn:${rate.label}`, quote: rate.quote });
    return false;
  });
  return { extracted: result, dropped, rejected };
```

In `pipelines/extract/claude.ts`:
- Change `async extract(pageText: string, ctx: ExtractionContext): Promise<{ extracted: ExtractedCard; dropped: string[] }> {` to `async extract(pageText: string, ctx: ExtractionContext): Promise<ReturnType<typeof verifyQuotes>> {`.
- In `SYSTEM_PROMPT`, replace the line `For every value, copy the exact words from the page that state it into "quote". Another program checks each quote against the page, and values without a matching quote are discarded.` with:

```
For every value, copy the exact words from the page that state it into "quote". Another program checks each quote against the page, and values without a matching quote are discarded.
Copy quotes character for character, keeping words such as "points" and the page's own spacing; never reformat numbers or symbols. Each quote must contain the value it supports: the fee amount, the rate, the bonus points or the network name. For the welcome offer, quote the text that contains the bonus points, even when it runs onto the next line.
```

In `pipelines/eval/run.ts`:
- Import `type Rejected` from `../extract/verify.js`.
- Add `rejected?: Rejected[];` to `CaseOutcome`.
- Change the `evaluate` type to `(c: C) => Promise<{ score: Score; dropped: string[]; rejected?: Rejected[] }>`.

In `scripts/eval-accuracy.ts`:
- Import `numberFlag` from `../pipelines/cli/args.js`.
- Replace the two `maxUsdFlag`/`maxUsd` lines with `const maxUsd = numberFlag(process.argv, "max-usd", 5);`.
- Destructure `const { extracted, dropped, rejected } = await extractor.extract(…)` and return `{ score: …, dropped, rejected }`.
- After the line that prints each mistake, add `for (const r of outcome.rejected ?? []) console.log(`  rejected ${r.field}: ${JSON.stringify(r.quote)}`);`.

In `pipelines/wayback/wayback.ts`:
- `cdxUrl(pageUrl: string, to?: string)`: after building `params`, add `if (to) params.set("to", to);`.
- In `parseCdx`, replace `const rows = JSON.parse(body) as string[][];` with:

```ts
  let rows: string[][];
  try {
    rows = JSON.parse(body) as string[][];
  } catch {
    throw new Error(`CDX response is not JSON: ${body.slice(0, 80)}`);
  }
```

- `listSnapshots(fetcher: Fetcher, pageUrl: string, to?: string)` calls `fetcher.get(cdxUrl(pageUrl, to))`.

`IMPLEMENTATION_PLAN.md`:
- Set Stage 2a's `**Status**` to `Complete (gate met 2026-11-30; the accuracy set still needs a human review)`.
- Replace the `## Stage 2b: Backfill` block with:

```markdown
## Stage 2b: Wayback backfill
**Goal**: URL discovery, observations, change detection, bisect, assembly, evidence and PRs, one card at a time.
**Success Criteria**: A dry run for the Sapphire Reserve reproduces $450 → $550 (January 2020) → $795 (June 2025) for new applicants, and its file passes `npm run validate`.
**Tests**: observe, changes, bisect, assemble, evidence, pr, targets. Details in `docs/superpowers/plans/2026-11-30-open-points-backfill.md`.
**Status**: In Progress

## Stage 2c: Leads and agreements
**Goal**: Blog leads, CFPB card agreements, existing-cardholder events, issuers whose archived pages are JavaScript-only.
**Success Criteria**: Amex Platinum history with sourced events; Sapphire Reserve existing-cardholder fee dates.
**Tests**: To be planned.
**Status**: Not Started
```

- [ ] **Step 4: Run everything**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail)" && npm run typecheck && npm run -s eval:accuracy -- --max-usd=0; echo "exit=$?"`
Expected: all pass, typecheck silent, then `--max-usd must be a positive number of dollars` and `exit=1`. This proves the `=` form is parsed, and it makes no API call.

- [ ] **Step 5: Commit**

```bash
git add pipelines scripts IMPLEMENTATION_PLAN.md
git commit -m "fix: show rejected quotes, bound CDX caching, accept --max-usd=N

Plan 2a's second eval lost recall to quotes that left out the number
they back, and it couldn't show which. Rejected quotes are now printed,
and the prompt asks for quotes that contain the value. CDX answers can
be bounded by day so the backfill sees new captures.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Extraction store

**Files:**
- Create: `pipelines/extract/store.ts`, `pipelines/extract/store.test.ts`
- Modify: `pipelines/extract/claude.ts`, `pipelines/extract/claude.test.ts`, `scripts/eval-accuracy.ts`

**Interfaces:**
- Consumes: `ExtractedCard` (Plan 2a), `verifyQuotes` (Task 1)
- Produces:
  - `interface ExtractionStore { get(key: string): ExtractedCard | null; set(key: string, value: ExtractedCard): void }`
  - `MemoryExtractionStore`, `DiskExtractionStore(dir)`
  - `extractionKey(parts: { model: string; prompt: string; cardName: string; categories: string[]; pageText: string }): string`
  - `type ExtractionResult = ReturnType<typeof verifyQuotes> & { fromCache: boolean }`
  - `new ClaudeExtractor(client, budget, store?)`, where `extract` returns `ExtractionResult`

The key leaves out the snapshot date and URL on purpose. The same text on two dates is the same extraction, and quarterly snapshots often repeat.

- [ ] **Step 1: Write the failing tests**

`pipelines/extract/store.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sampleExtraction } from "./fixtures.js";
import { DiskExtractionStore, extractionKey } from "./store.js";

const PARTS = { model: "claude-opus-5-5", prompt: "p", cardName: "Card", categories: ["dining"], pageText: "text" };

test("a disk store returns what was saved", () => {
  const dir = mkdtempSync(join(tmpdir(), "op-extract-"));
  new DiskExtractionStore(dir).set("k", sampleExtraction());
  assert.deepEqual(new DiskExtractionStore(dir).get("k"), sampleExtraction());
  assert.equal(new DiskExtractionStore(dir).get("other"), null);
});

test("the key changes with the prompt, card or page text and nothing else", () => {
  const key = extractionKey(PARTS);
  assert.equal(extractionKey({ ...PARTS }), key);
  assert.notEqual(extractionKey({ ...PARTS, prompt: "q" }), key);
  assert.notEqual(extractionKey({ ...PARTS, cardName: "Other" }), key);
  assert.notEqual(extractionKey({ ...PARTS, pageText: "new text" }), key);
});
```

Append to `pipelines/extract/claude.test.ts` (and add `import { MemoryExtractionStore } from "./store.js";` to its imports):

```ts
test("the same page text is extracted once and then served from the store", async () => {
  const { client, requests } = stubClient(OK);
  const budget = new Budget(5);
  const extractor = new ClaudeExtractor(client, budget, new MemoryExtractionStore());
  await extractor.extract(PAGE, CTX);
  const spent = budget.spent;
  const second = await extractor.extract(PAGE, { ...CTX, snapshotDate: "2021-01-01" });
  assert.equal(requests.length, 1);
  assert.equal(budget.spent, spent);
  assert.equal(second.fromCache, true);
});

test("a stored extraction is served even when the budget is spent", async () => {
  const store = new MemoryExtractionStore();
  const { client } = stubClient(OK);
  await new ClaudeExtractor(client, new Budget(5), store).extract(PAGE, CTX);
  const again = await new ClaudeExtractor(client, new Budget(0), store).extract(PAGE, CTX);
  assert.equal(again.fromCache, true);
});

test("a different card name is a separate extraction", async () => {
  const { client, requests } = stubClient(OK);
  const extractor = new ClaudeExtractor(client, new Budget(5), new MemoryExtractionStore());
  await extractor.extract(PAGE, CTX);
  await extractor.extract(PAGE, { ...CTX, cardName: "Chase Sapphire Preferred" });
  assert.equal(requests.length, 2);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail)|^✖|ERR_MODULE_NOT_FOUND" | sort -u`
Expected: `store.test.ts` and `claude.test.ts` fail on the missing `./store.js` module.

- [ ] **Step 3: Implement**

`pipelines/extract/store.ts`:

```ts
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtractedCard } from "./schema.js";

export interface ExtractionStore {
  get(key: string): ExtractedCard | null;
  set(key: string, value: ExtractedCard): void;
}

export function extractionKey(parts: {
  model: string;
  prompt: string;
  cardName: string;
  categories: string[];
  pageText: string;
}): string {
  const material = JSON.stringify([parts.model, parts.prompt, parts.cardName, parts.categories, parts.pageText]);
  return createHash("sha256").update(material).digest("hex");
}

export class MemoryExtractionStore implements ExtractionStore {
  private readonly entries = new Map<string, ExtractedCard>();

  get(key: string): ExtractedCard | null {
    return this.entries.get(key) ?? null;
  }

  set(key: string, value: ExtractedCard): void {
    this.entries.set(key, structuredClone(value));
  }
}

export class DiskExtractionStore implements ExtractionStore {
  constructor(private readonly dir: string) {}

  private pathFor(key: string): string {
    return join(this.dir, `${key}.json`);
  }

  get(key: string): ExtractedCard | null {
    const path = this.pathFor(key);
    return existsSync(path) ? (JSON.parse(readFileSync(path, "utf-8")) as ExtractedCard) : null;
  }

  set(key: string, value: ExtractedCard): void {
    mkdirSync(this.dir, { recursive: true });
    const path = this.pathFor(key);
    writeFileSync(`${path}.tmp`, JSON.stringify(value));
    renameSync(`${path}.tmp`, path);
  }
}
```

In `pipelines/extract/claude.ts`:
- Import `{ extractionKey, MemoryExtractionStore, type ExtractionStore }` from `./store.js`.
- Add `export type ExtractionResult = ReturnType<typeof verifyQuotes> & { fromCache: boolean };`.
- Add a third constructor parameter `private readonly store: ExtractionStore = new MemoryExtractionStore(),`.
- Change the `extract` return type to `Promise<ExtractionResult>`.
- Replace its first line `this.budget.ensureRoom();` with:

```ts
    const key = extractionKey({
      model: EXTRACTION_MODEL,
      prompt: SYSTEM_PROMPT,
      cardName: ctx.cardName,
      categories: ctx.categories,
      pageText,
    });
    const stored = this.store.get(key);
    if (stored) return { ...verifyQuotes(stored, pageText), fromCache: true };
    this.budget.ensureRoom();
```

- Replace the final `return verifyQuotes(parsed, pageText);` with:

```ts
    this.store.set(key, parsed);
    return { ...verifyQuotes(parsed, pageText), fromCache: false };
```

In `scripts/eval-accuracy.ts`:
- Import `DiskExtractionStore` from `../pipelines/extract/store.js`.
- Construct the extractor as `new ClaudeExtractor(new Anthropic(), budget, new DiskExtractionStore(join(root, ".cache", "extract")))`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail)" && npm run typecheck`
Expected: all pass, typecheck silent.

- [ ] **Step 5: Commit**

```bash
git add pipelines/extract scripts/eval-accuracy.ts
git commit -m "feat: store extractions so a page is paid for once

Bisecting revisits snapshots, quarterly samples repeat the same text,
and reruns after a failure would otherwise pay again. The key covers
the model, prompt, card and text, so a prompt change still re-extracts.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: URL discovery and merged snapshot lists

**Files:**
- Modify: `pipelines/wayback/wayback.ts`, `pipelines/wayback/wayback.test.ts`, `scripts/snapshot.ts`

**Interfaces:**
- Consumes: `Fetcher` (Plan 2a), `cdxUrl`/`listSnapshots` with `to` (Task 1)
- Produces:
  - `interface CapturedUrl { original: string; firstTimestamp: string }`
  - `prefixCdxUrl(prefix: string): string`
  - `parseUrlList(body: string): CapturedUrl[]` (asset URLs removed, sorted by URL)
  - `listUrls(fetcher, prefix): Promise<CapturedUrl[]>`
  - `listSnapshotsForUrls(fetcher, urls: string[], to?: string): Promise<Snapshot[]>` (all URLs merged, sorted by time)
  - CLI: `npm run snapshot -- urls <prefix>`

- [ ] **Step 1: Write the failing tests**

Append to `pipelines/wayback/wayback.test.ts` (extend the import from `./wayback.js` with `listSnapshotsForUrls, parseUrlList, prefixCdxUrl`):

```ts
test("prefixCdxUrl asks for one row per distinct URL under a prefix", () => {
  const url = new URL(prefixCdxUrl("creditcards.chase.com/rewards-credit-cards/sapphire"));
  assert.equal(url.searchParams.get("matchType"), "prefix");
  assert.equal(url.searchParams.get("collapse"), "urlkey");
  assert.equal(url.searchParams.get("filter"), "statuscode:200");
});

test("parseUrlList drops assets and sorts by URL", () => {
  const body = JSON.stringify([
    ["original", "timestamp"],
    ["https://x.test/cards/reserve", "20160901000000"],
    ["https://x.test/cards/app.js", "20160901000000"],
    ["https://x.test/cards/art.png?v=2", "20160901000000"],
    ["https://x.test/cards/preferred", "20150101000000"],
  ]);
  assert.deepEqual(
    parseUrlList(body).map((u) => u.original),
    ["https://x.test/cards/preferred", "https://x.test/cards/reserve"],
  );
});

test("snapshots from several URLs are merged in time order", async () => {
  const answers: Record<string, string> = {
    "https://x.test/old": JSON.stringify([["timestamp", "original", "statuscode", "digest"], ["20170101000000", "https://x.test/old", "200", "A"]]),
    "https://x.test/new": JSON.stringify([["timestamp", "original", "statuscode", "digest"], ["20160101000000", "https://x.test/new", "200", "B"], ["20210101000000", "https://x.test/new", "200", "C"]]),
  };
  const fetcher = {
    get: async (url: string) => ({ url, status: 200, fetchedAt: "", body: answers[new URL(url).searchParams.get("url") ?? ""] }),
  };
  const merged = await listSnapshotsForUrls(fetcher, ["https://x.test/old", "https://x.test/new"]);
  assert.deepEqual(merged.map((s) => s.digest), ["B", "A", "C"]);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --import tsx --test pipelines/wayback/wayback.test.ts 2>&1 | grep -m1 -E "does not provide an export named"`
Expected: `does not provide an export named 'listSnapshotsForUrls'` (or another of the new names)

- [ ] **Step 3: Implement**

Replace `pipelines/wayback/wayback.ts` with:

```ts
import type { Fetcher } from "../fetch/http.js";

export interface Snapshot {
  timestamp: string;
  original: string;
  digest: string;
}

export interface CapturedUrl {
  original: string;
  firstTimestamp: string;
}

type Located = Pick<Snapshot, "timestamp" | "original">;

const CDX_ENDPOINT = "https://web.archive.org/cdx/search/cdx";
const ASSET = /\.(js|css|png|jpe?g|gif|svg|ico|webp|woff2?|ttf|json|xml|pdf)(\?|$)/i;

export function cdxUrl(pageUrl: string, to?: string): string {
  const params = new URLSearchParams({
    url: pageUrl,
    output: "json",
    fl: "timestamp,original,statuscode,digest",
    filter: "statuscode:200",
    collapse: "digest",
  });
  if (to) params.set("to", to);
  return `${CDX_ENDPOINT}?${params}`;
}

export function prefixCdxUrl(prefix: string): string {
  const params = new URLSearchParams({
    url: prefix,
    matchType: "prefix",
    output: "json",
    fl: "original,timestamp",
    filter: "statuscode:200",
    collapse: "urlkey",
  });
  return `${CDX_ENDPOINT}?${params}`;
}

function parseRows(body: string): { header: string[]; data: string[][] } {
  if (body.trim() === "") return { header: [], data: [] };
  let rows: string[][];
  try {
    rows = JSON.parse(body) as string[][];
  } catch {
    throw new Error(`CDX response is not JSON: ${body.slice(0, 80)}`);
  }
  const [header = [], ...data] = rows;
  return { header, data };
}

function column(header: string[], name: string): number {
  const index = header.indexOf(name);
  if (index === -1) throw new Error(`CDX response has no "${name}" column`);
  return index;
}

export function parseCdx(body: string): Snapshot[] {
  const { header, data } = parseRows(body);
  if (data.length === 0) return [];
  const t = column(header, "timestamp");
  const o = column(header, "original");
  const d = column(header, "digest");
  return data
    .map((row) => ({ timestamp: row[t], original: row[o], digest: row[d] }))
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

export function parseUrlList(body: string): CapturedUrl[] {
  const { header, data } = parseRows(body);
  if (data.length === 0) return [];
  const o = column(header, "original");
  const t = column(header, "timestamp");
  return data
    .map((row) => ({ original: row[o], firstTimestamp: row[t] }))
    .filter((u) => !ASSET.test(u.original))
    .sort((a, b) => a.original.localeCompare(b.original));
}

export function quarterlySample(snapshots: Snapshot[]): Snapshot[] {
  const seen = new Set<string>();
  const sample: Snapshot[] = [];
  for (const snapshot of [...snapshots].sort((a, b) => a.timestamp.localeCompare(b.timestamp))) {
    const quarter = Math.floor((Number(snapshot.timestamp.slice(4, 6)) - 1) / 3) + 1;
    const key = `${snapshot.timestamp.slice(0, 4)}-Q${quarter}`;
    if (seen.has(key)) continue;
    seen.add(key);
    sample.push(snapshot);
  }
  return sample;
}

export function snapshotUrl(s: Located): string {
  return `https://web.archive.org/web/${s.timestamp}id_/${s.original}`;
}

export function archiveUrl(s: Located): string {
  return `https://web.archive.org/web/${s.timestamp}/${s.original}`;
}

export function snapshotDate(s: Pick<Snapshot, "timestamp">): string {
  return `${s.timestamp.slice(0, 4)}-${s.timestamp.slice(4, 6)}-${s.timestamp.slice(6, 8)}`;
}

export async function listSnapshots(fetcher: Fetcher, pageUrl: string, to?: string): Promise<Snapshot[]> {
  const response = await fetcher.get(cdxUrl(pageUrl, to));
  if (response.status !== 200) throw new Error(`CDX query failed (${response.status}) for ${pageUrl}`);
  return parseCdx(response.body);
}

export async function listSnapshotsForUrls(fetcher: Fetcher, urls: string[], to?: string): Promise<Snapshot[]> {
  const all: Snapshot[] = [];
  for (const url of urls) all.push(...(await listSnapshots(fetcher, url, to)));
  return all.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

export async function listUrls(fetcher: Fetcher, prefix: string): Promise<CapturedUrl[]> {
  const response = await fetcher.get(prefixCdxUrl(prefix));
  if (response.status !== 200) throw new Error(`CDX prefix query failed (${response.status}) for ${prefix}`);
  return parseUrlList(response.body);
}
```

Replace `scripts/snapshot.ts` with:

```ts
import { join } from "node:path";
import { DiskCache } from "../pipelines/fetch/cache.js";
import { DiskHostClock, PoliteFetcher } from "../pipelines/fetch/http.js";
import { htmlToText, looksBlank } from "../pipelines/text/text.js";
import { listSnapshots, listUrls, quarterlySample, snapshotDate, snapshotUrl } from "../pipelines/wayback/wayback.js";

const [command, pageUrl, timestamp] = process.argv.slice(2);
const cacheDir = join(import.meta.dirname, "..", ".cache");
const fetcher = new PoliteFetcher({
  cache: new DiskCache(join(cacheDir, "fetch")),
  hostClock: new DiskHostClock(join(cacheDir, "hosts")),
});

if (command === "list" && pageUrl) {
  for (const s of quarterlySample(await listSnapshots(fetcher, pageUrl))) console.log(`${s.timestamp}  ${snapshotDate(s)}`);
} else if (command === "urls" && pageUrl) {
  for (const u of await listUrls(fetcher, pageUrl)) console.log(`${snapshotDate({ timestamp: u.firstTimestamp })}  ${u.original}`);
} else if (command === "text" && pageUrl && timestamp) {
  const response = await fetcher.get(snapshotUrl({ timestamp, original: pageUrl }));
  if (response.status !== 200) {
    console.error(`Snapshot fetch failed with status ${response.status}`);
    process.exit(1);
  }
  const text = htmlToText(response.body);
  console.log(text);
  if (looksBlank(text)) console.error("\nThis snapshot looks blank (the page is probably rendered by JavaScript).");
} else {
  console.error(
    "Usage:\n  npm run snapshot -- list <page-url>\n  npm run snapshot -- urls <url-prefix>\n  npm run snapshot -- text <page-url> <timestamp>",
  );
  process.exit(1);
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail)" && npm run typecheck`
Expected: all pass

- [ ] **Step 5: Commit**

```bash
git add pipelines/wayback scripts/snapshot.ts
git commit -m "feat: find every URL a card page has had and merge their snapshots

The Sapphire pages only exist at today's URLs from 2020; earlier years
lived elsewhere. A prefix search lists candidate URLs, and a card's
history reads all of its URLs as one series.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Observations

**Files:**
- Create: `pipelines/backfill/fixtures.ts`, `pipelines/backfill/observe.ts`, `pipelines/backfill/observe.test.ts`

**Interfaces:**
- Consumes: `Fetcher` (Plan 2a); `ExtractionContext`, `ExtractionResult` (Task 2); `toCardFacts`, `earnKey`, `CardFacts` (Plan 2a); `ExtractedCard`; `htmlToText`, `looksBlank`; `Snapshot`, `snapshotUrl`, `snapshotDate`
- Produces:
  - `type TrackedValues = Map<string, unknown>`. Keys are state paths: `/name`, `/network`, `/annual_fee`, `/fx_fee_bps`, `/offers/public` and `/earn/<key>`.
  - `interface Observation { snapshot: Snapshot; date: string; values: TrackedValues; earnKnown: boolean; quotes: Map<string, string> }`
  - `interface Extractor { extract(pageText: string, ctx: ExtractionContext): Promise<ExtractionResult> }`
  - `trackedValues(facts: CardFacts): TrackedValues`
  - `factQuotes(e: ExtractedCard): Map<string, string>`
  - `class SnapshotObserver { constructor(deps: ObserverDeps); observe(s: Snapshot): Promise<Observation | null> }`, where `ObserverDeps = { fetcher; extractor; cardName; program; categories; log? }`
  - fixtures:
    - `snap(timestamp, original?)`
    - `obs(timestamp, values, earnKnown?)`
    - `fee(amount)`
    - `rate(category, points)`

- [ ] **Step 1: Write the fixtures and the failing tests**

`pipelines/backfill/fixtures.ts` (test data shared by several test files; it holds no tests itself):

```ts
import type { Snapshot } from "../wayback/wayback.js";
import type { Observation } from "./observe.js";

export function snap(timestamp: string, original = "https://card.test/page"): Snapshot {
  return { timestamp, original, digest: `d${timestamp}` };
}

export function obs(
  timestamp: string,
  values: Record<string, unknown>,
  earnKnown = Object.keys(values).some((path) => path.startsWith("/earn/")),
): Observation {
  return {
    snapshot: snap(timestamp),
    date: `${timestamp.slice(0, 4)}-${timestamp.slice(4, 6)}-${timestamp.slice(6, 8)}`,
    values: new Map(Object.entries(values)),
    earnKnown,
    quotes: new Map(Object.keys(values).map((path) => [path, `quote for ${path}`])),
  };
}

export function fee(amount: number) {
  return { amount, currency: "USD", tax_included: null, first_year_waived: false, waiver_condition: null };
}

export function rate(category: string, points: number) {
  return {
    label: `${points}X on ${category}`,
    category,
    points,
    per: { amount: 100, currency: "USD" },
    rounding: null,
    cap: null,
    channel: "any",
    rotating: false,
    auto_top_category: false,
  };
}
```

`pipelines/backfill/observe.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { sampleExtraction } from "../extract/fixtures.js";
import type { ExtractedCard } from "../extract/schema.js";
import { snap } from "./fixtures.js";
import { SnapshotObserver, type Extractor } from "./observe.js";

const CARD_PAGE = `<p>${"Chase Sapphire Reserve card terms. ".repeat(20)}</p>`;

function harness(body: string, extracted: ExtractedCard = sampleExtraction()) {
  const counts = { fetches: 0, extractions: 0 };
  const fetcher = {
    get: async (url: string) => {
      counts.fetches += 1;
      return { url, status: 200, fetchedAt: "", body };
    },
  };
  const extractor: Extractor = {
    extract: async () => {
      counts.extractions += 1;
      return { extracted, dropped: [], rejected: [], fromCache: false };
    },
  };
  const observer = new SnapshotObserver({
    fetcher,
    extractor,
    cardName: "Chase Sapphire Reserve",
    program: "us/programs/chase-ur",
    categories: ["dining", "travel", "other"],
  });
  return { observer, counts };
}

test("an observation holds the page's values and quotes by state path", async () => {
  const { observer } = harness(CARD_PAGE);
  const o = await observer.observe(snap("20200114181737"));
  assert.equal((o?.values.get("/annual_fee") as { amount: number }).amount, 55000);
  assert.equal((o?.values.get("/earn/dining") as { points: number }).points, 3);
  assert.equal(o?.quotes.get("/annual_fee"), "$550 Annual Fee");
  assert.equal(o?.date, "2020-01-14");
  assert.equal(o?.earnKnown, true);
});

test("a blank snapshot is skipped without an extraction", async () => {
  const { observer, counts } = harness("<div id='root'></div>");
  assert.equal(await observer.observe(snap("20200114181737")), null);
  assert.equal(counts.extractions, 0);
});

test("a page that isn't about the card is skipped", async () => {
  const { observer } = harness(CARD_PAGE, { ...sampleExtraction(), is_card_page: false });
  assert.equal(await observer.observe(snap("20200114181737")), null);
});

test("a snapshot is fetched and read only once", async () => {
  const { observer, counts } = harness(CARD_PAGE);
  await observer.observe(snap("20200114181737"));
  await observer.observe(snap("20200114181737"));
  assert.deepEqual(counts, { fetches: 1, extractions: 1 });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --import tsx --test pipelines/backfill/observe.test.ts 2>&1 | grep -m1 ERR_MODULE_NOT_FOUND`
Expected: `Cannot find module …/pipelines/backfill/observe.js`

- [ ] **Step 3: Implement**

`pipelines/backfill/observe.ts`:

```ts
import type { ExtractionContext, ExtractionResult } from "../extract/claude.js";
import { earnKey, toCardFacts, type CardFacts } from "../extract/facts.js";
import type { ExtractedCard } from "../extract/schema.js";
import type { Fetcher } from "../fetch/http.js";
import { htmlToText, looksBlank } from "../text/text.js";
import { snapshotDate, snapshotUrl, type Snapshot } from "../wayback/wayback.js";

export type TrackedValues = Map<string, unknown>;

export interface Observation {
  snapshot: Snapshot;
  date: string;
  values: TrackedValues;
  earnKnown: boolean;
  quotes: Map<string, string>;
}

export interface Extractor {
  extract(pageText: string, ctx: ExtractionContext): Promise<ExtractionResult>;
}

export interface ObserverDeps {
  fetcher: Fetcher;
  extractor: Extractor;
  cardName: string;
  program: string;
  categories: [string, ...string[]];
  log?: (message: string) => void;
}

export function trackedValues(facts: CardFacts): TrackedValues {
  const values: TrackedValues = new Map();
  if (facts.name) values.set("/name", facts.name);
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
  for (const rate of e.earn) {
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
    const response = await this.deps.fetcher.get(snapshotUrl(snapshot));
    if (response.status !== 200) {
      log(`skip ${where}: status ${response.status}`);
      return null;
    }
    const text = htmlToText(response.body);
    if (looksBlank(text)) {
      log(`skip ${where}: blank page`);
      return null;
    }
    const { extracted } = await this.deps.extractor.extract(text, {
      cardName: this.deps.cardName,
      pageUrl: snapshot.original,
      snapshotDate: snapshotDate(snapshot),
      categories: this.deps.categories,
    });
    if (!extracted.is_card_page) {
      log(`skip ${where}: not a page about this card`);
      return null;
    }
    const facts = toCardFacts(extracted, this.deps.program);
    return {
      snapshot,
      date: snapshotDate(snapshot),
      values: trackedValues(facts),
      earnKnown: facts.earn !== undefined,
      quotes: factQuotes(extracted),
    };
  }
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail)" && npm run typecheck`
Expected: all pass

- [ ] **Step 5: Commit**

```bash
git add pipelines/backfill
git commit -m "feat: read a snapshot into card values keyed by state path

Keying observations by the same JSON Pointer paths the timeline uses
lets change detection and assembly work without translating names.
Blank pages and pages about something else are skipped, not guessed.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Change detection

**Files:**
- Create: `pipelines/backfill/changes.ts`, `pipelines/backfill/changes.test.ts`

**Interfaces:**
- Consumes: `Observation` (Task 4), `deepEqual` from `src/pointer.ts`
- Produces:
  - `interface DetectedChange { path: string; op: "set" | "add" | "remove"; from?: unknown; to?: unknown; before: number; after: number }`. `before` and `after` are indices into the observations.
  - `detectChanges(observations: Observation[]): DetectedChange[]` (sorted by `after`, then path)
  - `classify(observation: Observation | null, change: DetectedChange): "old" | "new" | "unknown"`

Rules:
- Non-earn paths: only observations that hold the path count.
- Earn paths: only observations with `earnKnown` count, and a key missing from such an observation means the rate is absent.
- A new value is accepted when the next counted observation agrees or when it is the last one.
- Offer removal is not detected, because "no offer extracted" can't be told apart from "unknown". That is left to Plan 2c leads.

- [ ] **Step 1: Write the failing tests**

`pipelines/backfill/changes.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { classify, detectChanges } from "./changes.js";
import { fee, obs, rate } from "./fixtures.js";

const T = ["20190101000000", "20190401000000", "20190701000000", "20191001000000", "20200101000000"];

test("an unknown reading between two equal values is not a change", () => {
  const series = [obs(T[0], { "/annual_fee": fee(45000) }), obs(T[1], {}), obs(T[2], { "/annual_fee": fee(45000) })];
  assert.deepEqual(detectChanges(series), []);
});

test("a value seen in one snapshot only is noise", () => {
  const series = [45000, 99900, 45000, 45000].map((amount, i) => obs(T[i], { "/annual_fee": fee(amount) }));
  assert.deepEqual(detectChanges(series), []);
});

test("a lasting change is reported between the nearest readings", () => {
  const series = [
    obs(T[0], { "/annual_fee": fee(45000) }),
    obs(T[1], { "/annual_fee": fee(45000) }),
    obs(T[2], {}),
    obs(T[3], { "/annual_fee": fee(55000) }),
    obs(T[4], { "/annual_fee": fee(55000) }),
  ];
  assert.deepEqual(detectChanges(series), [
    { path: "/annual_fee", op: "set", from: fee(45000), to: fee(55000), before: 1, after: 3 },
  ]);
});

test("a change in the newest snapshot counts", () => {
  const series = [55000, 55000, 79500].map((amount, i) => obs(T[i], { "/annual_fee": fee(amount) }));
  assert.equal(detectChanges(series)[0].after, 2);
});

test("an earn rate that appears is an add and one that goes away is a remove", () => {
  const series = [
    obs(T[0], { "/earn/dining": rate("dining", 2), "/earn/other": rate("other", 1) }),
    obs(T[1], { "/earn/dining": rate("dining", 2), "/earn/other": rate("other", 1) }),
    obs(T[2], { "/earn/dining": rate("dining", 2), "/earn/other": rate("other", 1), "/earn/travel": rate("travel", 3) }),
    obs(T[3], { "/earn/dining": rate("dining", 2), "/earn/travel": rate("travel", 3) }),
    obs(T[4], { "/earn/dining": rate("dining", 2), "/earn/travel": rate("travel", 3) }),
  ];
  assert.deepEqual(
    detectChanges(series).map((c) => [c.path, c.op, c.before, c.after]),
    [
      ["/earn/travel", "add", 1, 2],
      ["/earn/other", "remove", 2, 3],
    ],
  );
});

test("a snapshot that lists no earn rates doesn't make rates disappear", () => {
  const series = [
    obs(T[0], { "/earn/dining": rate("dining", 3) }),
    obs(T[1], { "/annual_fee": fee(55000) }, false),
    obs(T[2], { "/earn/dining": rate("dining", 3) }),
  ];
  assert.deepEqual(detectChanges(series), []);
});

test("classify says which side of a change a snapshot is on", () => {
  const change = { path: "/annual_fee", op: "set" as const, from: fee(45000), to: fee(55000), before: 0, after: 1 };
  assert.equal(classify(obs(T[0], { "/annual_fee": fee(45000) }), change), "old");
  assert.equal(classify(obs(T[0], { "/annual_fee": fee(55000) }), change), "new");
  assert.equal(classify(obs(T[0], {}), change), "unknown");
  assert.equal(classify(null, change), "unknown");
});

test("classify treats a missing rate on a page that lists rates as the old side of an add", () => {
  const change = { path: "/earn/travel", op: "add" as const, to: rate("travel", 3), before: 0, after: 1 };
  assert.equal(classify(obs(T[0], { "/earn/dining": rate("dining", 2) }), change), "old");
  assert.equal(classify(obs(T[0], { "/annual_fee": fee(1) }, false), change), "unknown");
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --import tsx --test pipelines/backfill/changes.test.ts 2>&1 | grep -m1 ERR_MODULE_NOT_FOUND`
Expected: `Cannot find module …/pipelines/backfill/changes.js`

- [ ] **Step 3: Implement**

`pipelines/backfill/changes.ts`:

```ts
import { deepEqual } from "../../src/pointer.js";
import type { Observation } from "./observe.js";

export interface DetectedChange {
  path: string;
  op: "set" | "add" | "remove";
  from?: unknown;
  to?: unknown;
  before: number;
  after: number;
}

const ABSENT = Symbol("absent");

interface Reading {
  index: number;
  value: unknown;
}

const isEarn = (path: string): boolean => path.startsWith("/earn/");

function same(a: unknown, b: unknown): boolean {
  if (a === ABSENT || b === ABSENT) return a === b;
  return deepEqual(a, b);
}

function readingOf(observation: Observation, path: string): unknown {
  return observation.values.has(path) ? observation.values.get(path) : ABSENT;
}

function counts(observation: Observation, path: string): boolean {
  return isEarn(path) ? observation.earnKnown : observation.values.has(path);
}

function toChange(path: string, old: Reading, next: Reading): DetectedChange {
  const base = { path, before: old.index, after: next.index };
  if (old.value === ABSENT) return { ...base, op: "add", to: next.value };
  if (next.value === ABSENT) return { ...base, op: "remove", from: old.value };
  return { ...base, op: "set", from: old.value, to: next.value };
}

export function detectChanges(observations: Observation[]): DetectedChange[] {
  const paths = [...new Set(observations.flatMap((o) => [...o.values.keys()]))].sort();
  const changes: DetectedChange[] = [];
  for (const path of paths) {
    const series: Reading[] = observations.flatMap((o, index) =>
      counts(o, path) ? [{ index, value: readingOf(o, path) }] : [],
    );
    let current = series[0];
    for (let i = 1; i < series.length; i += 1) {
      const next = series[i];
      if (same(next.value, current.value)) {
        current = next;
        continue;
      }
      const lasting = i === series.length - 1 || same(series[i + 1].value, next.value);
      if (!lasting) continue;
      changes.push(toChange(path, current, next));
      current = next;
    }
  }
  return changes.sort((a, b) => a.after - b.after || a.path.localeCompare(b.path));
}

export function classify(observation: Observation | null, change: DetectedChange): "old" | "new" | "unknown" {
  if (!observation || !counts(observation, change.path)) return "unknown";
  const value = readingOf(observation, change.path);
  if (same(value, change.op === "add" ? ABSENT : change.from)) return "old";
  if (same(value, change.op === "remove" ? ABSENT : change.to)) return "new";
  return "unknown";
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail)" && npm run typecheck`
Expected: all pass

- [ ] **Step 5: Commit**

```bash
git add pipelines/backfill/changes.ts pipelines/backfill/changes.test.ts
git commit -m "feat: find lasting changes in a card's snapshot series

Unknown readings are skipped and a value seen only once is treated as
noise, so an extraction slip or a missing field can't invent a pair of
events. Earn rates are compared only on pages that list rates.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Bisect

**Files:**
- Create: `pipelines/backfill/bisect.ts`, `pipelines/backfill/bisect.test.ts`

**Interfaces:**
- Consumes: `Snapshot`, `snapshotDate` (Plan 2a); `DateSpec` from `src/dates.ts`
- Produces:
  - `type Verdict = "old" | "new" | "unknown"`
  - `interface Narrowed { lastOld: Snapshot; firstNew: Snapshot; probes: number }`
  - `bisect(opts: { all: Snapshot[]; lastOld: Snapshot; firstNew: Snapshot; probe: (s: Snapshot) => Promise<Verdict>; maxProbes?: number }): Promise<Narrowed>`. `maxProbes` defaults to 4, which bounds the cost at 4 extractions per change.
  - `changeWindow(n: Pick<Narrowed, "lastOld" | "firstNew">): DateSpec`

- [ ] **Step 1: Write the failing tests**

`pipelines/backfill/bisect.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { bisect, changeWindow, type Verdict } from "./bisect.js";
import { snap } from "./fixtures.js";

const ts = (day: number) => `202001${String(day).padStart(2, "0")}120000`;
const ALL = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((day) => snap(ts(day)));
const changedAfterDay5 = async (s: { timestamp: string }): Promise<Verdict> => (s.timestamp <= ts(5) ? "old" : "new");

test("bisect finds the last old and first new snapshot", async () => {
  const n = await bisect({ all: ALL, lastOld: ALL[0], firstNew: ALL[8], probe: changedAfterDay5, maxProbes: 10 });
  assert.equal(n.lastOld.timestamp, ts(5));
  assert.equal(n.firstNew.timestamp, ts(6));
});

test("an unreadable snapshot is skipped and the search goes on", async () => {
  const probe = async (s: { timestamp: string }): Promise<Verdict> => (s.timestamp === ts(5) ? "unknown" : changedAfterDay5(s));
  const n = await bisect({ all: ALL, lastOld: ALL[0], firstNew: ALL[8], probe, maxProbes: 10 });
  assert.equal(n.lastOld.timestamp, ts(4));
  assert.equal(n.firstNew.timestamp, ts(6));
});

test("bisect stops at the probe limit with a wider window", async () => {
  const n = await bisect({ all: ALL, lastOld: ALL[0], firstNew: ALL[8], probe: changedAfterDay5, maxProbes: 1 });
  assert.equal(n.probes, 1);
  assert.equal(n.lastOld.timestamp, ts(5));
  assert.equal(n.firstNew.timestamp, ts(9));
});

test("snapshots outside the two bounds are never probed", async () => {
  const probed: string[] = [];
  await bisect({
    all: ALL,
    lastOld: ALL[3],
    firstNew: ALL[5],
    probe: async (s) => {
      probed.push(s.timestamp);
      return changedAfterDay5(s);
    },
  });
  assert.deepEqual(probed, [ts(5)]);
});

test("the window is a single date when both snapshots share a day", () => {
  assert.equal(changeWindow({ lastOld: snap("20200112010000"), firstNew: snap("20200112230000") }), "2020-01-12");
  assert.deepEqual(changeWindow({ lastOld: snap("20191220000000"), firstNew: snap("20200112000000") }), {
    not_before: "2019-12-20",
    not_after: "2020-01-12",
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --import tsx --test pipelines/backfill/bisect.test.ts 2>&1 | grep -m1 ERR_MODULE_NOT_FOUND`
Expected: `Cannot find module …/pipelines/backfill/bisect.js`

- [ ] **Step 3: Implement**

`pipelines/backfill/bisect.ts`:

```ts
import type { DateSpec } from "../../src/dates.js";
import { snapshotDate, type Snapshot } from "../wayback/wayback.js";

export type Verdict = "old" | "new" | "unknown";

export interface Narrowed {
  lastOld: Snapshot;
  firstNew: Snapshot;
  probes: number;
}

export async function bisect(opts: {
  all: Snapshot[];
  lastOld: Snapshot;
  firstNew: Snapshot;
  probe: (s: Snapshot) => Promise<Verdict>;
  maxProbes?: number;
}): Promise<Narrowed> {
  const maxProbes = opts.maxProbes ?? 4;
  let { lastOld, firstNew } = opts;
  let candidates = opts.all.filter((s) => s.timestamp > lastOld.timestamp && s.timestamp < firstNew.timestamp);
  let probes = 0;
  while (candidates.length > 0 && probes < maxProbes) {
    const mid = Math.floor(candidates.length / 2);
    const snapshot = candidates[mid];
    probes += 1;
    const verdict = await opts.probe(snapshot);
    if (verdict === "old") {
      lastOld = snapshot;
      candidates = candidates.slice(mid + 1);
    } else if (verdict === "new") {
      firstNew = snapshot;
      candidates = candidates.slice(0, mid);
    } else {
      candidates = [...candidates.slice(0, mid), ...candidates.slice(mid + 1)];
    }
  }
  return { lastOld, firstNew, probes };
}

export function changeWindow(n: Pick<Narrowed, "lastOld" | "firstNew">): DateSpec {
  const notBefore = snapshotDate(n.lastOld);
  const notAfter = snapshotDate(n.firstNew);
  return notBefore === notAfter ? notAfter : { not_before: notBefore, not_after: notAfter };
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail)" && npm run typecheck`
Expected: all pass

- [ ] **Step 5: Commit**

```bash
git add pipelines/backfill/bisect.ts pipelines/backfill/bisect.test.ts
git commit -m "feat: narrow each change to the closest pair of snapshots

A quarterly sample dates a change only to within three months. Probing
the snapshots in between, at most four per change, gets most changes
to within days, and unreadable snapshots just leave the window wider.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Assembly

**Files:**
- Create: `pipelines/backfill/assemble.ts`, `pipelines/backfill/assemble.test.ts`

**Interfaces:**
- Consumes: `Observation` (Task 4); `DetectedChange` (Task 5); `Snapshot`, `archiveUrl`; `Timeline`, `TimelineEvent`, `Source`, `replaySteps`, `findOverlaps` from `src/replay.ts`; `SchemaValidator`; `DateSpec`; `Change` from `src/pointer.ts`
- Produces:
  - `CARD_SCHEMA` (string), `QUOTE_LIMIT = 200`
  - `interface BackfillTarget { card: string; urls: string[]; static: Record<string, unknown> }`
  - `interface DatedChange extends DetectedChange { window: DateSpec; lastOld: Snapshot; firstNew: Snapshot; quote: string | null }`
  - `baseState(target: BackfillTarget): Record<string, unknown>`
  - `windowStart(spec: DateSpec): string`
  - `shortQuote(quote: string): string`
  - `eventKey(window: DateSpec, path: string, used: Set<string>): string`
  - `assembleTimeline(id: string, target: BackfillTarget, observations: Observation[], changes: DatedChange[], accessed: string): Timeline`
  - `checkTimeline(validator: SchemaValidator, timeline: Timeline): string[]`

How the initial state is built:
- Start from `baseState` (the target's static fields, with every tracked field `null`).
- For each tracked path, take the first value any observation shows.
- `initial.effective` is the first observation's date.

A value first read at a later snapshot is assumed unchanged since the start. No change was observed, and the alternative is an event that only records the value becoming known. Change detection starts each path from that same first reading, so replay stays consistent.

- [ ] **Step 1: Write the failing tests**

`pipelines/backfill/assemble.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSchemaValidator } from "../../src/schema.js";
import { assembleTimeline, checkTimeline, eventKey, shortQuote, type BackfillTarget, type DatedChange } from "./assemble.js";
import { fee, obs, rate, snap } from "./fixtures.js";

const ID = "us/cards/chase/sapphire-reserve";
const TARGET: BackfillTarget = {
  card: "Chase Sapphire Reserve",
  urls: ["https://creditcards.chase.com/rewards-credit-cards/sapphire/reserve"],
  static: {
    name: { en: "Chase Sapphire Reserve" },
    issuer: "us/issuers/chase",
    network: "visa",
    segment: "personal",
    family: "sapphire",
    status: "active",
    predecessor: "none",
    program: "us/programs/chase-ur",
    business: "none",
    requires_local_credit_history: null,
    links: { official: "https://creditcards.chase.com/rewards-credit-cards/sapphire/reserve", terms: null },
  },
};

const OBSERVATIONS = [
  obs("20190301000000", { "/annual_fee": fee(45000), "/earn/dining": rate("dining", 3) }),
  obs("20190901000000", { "/annual_fee": fee(45000) }),
  obs("20200301000000", { "/annual_fee": fee(55000), "/earn/dining": rate("dining", 3) }),
];

const FEE_CHANGE: DatedChange = {
  path: "/annual_fee",
  op: "set",
  from: fee(45000),
  to: fee(55000),
  before: 1,
  after: 2,
  window: { not_before: "2019-12-20", not_after: "2020-01-12" },
  lastOld: snap("20191220000000"),
  firstNew: snap("20200112000000"),
  quote: "$550 annual fee",
};

const TRAVEL_ADD: DatedChange = {
  path: "/earn/travel",
  op: "add",
  to: rate("travel", 3),
  before: 0,
  after: 2,
  window: { not_before: "2019-10-01", not_after: "2020-02-01" },
  lastOld: snap("20191001000000"),
  firstNew: snap("20200201000000"),
  quote: "3X on travel",
};

test("the initial state holds the earliest values on top of the static fields", () => {
  const timeline = assembleTimeline(ID, TARGET, OBSERVATIONS, [], "2026-12-01");
  const state = timeline.initial.state as { annual_fee: { amount: number }; issuer: string; earn: Record<string, unknown> };
  assert.equal(state.annual_fee.amount, 45000);
  assert.equal(state.issuer, "us/issuers/chase");
  assert.deepEqual(Object.keys(state.earn), ["dining"]);
  assert.equal(timeline.initial.effective, "2019-03-01");
});

test("each lasting change becomes a dated event for new applicants", () => {
  const [event] = assembleTimeline(ID, TARGET, OBSERVATIONS, [FEE_CHANGE], "2026-12-01").events;
  assert.equal(event.key, "2020-01-annual-fee");
  assert.deepEqual(event.effective, FEE_CHANGE.window);
  assert.equal(event.audience, "new");
  assert.deepEqual(event.changes, [{ op: "set", path: "/annual_fee", from: fee(45000), to: fee(55000) }]);
  assert.equal(event.sources[0].archive_url, "https://web.archive.org/web/20200112000000/https://card.test/page");
  assert.equal(event.sources[0].quote, "$550 annual fee");
});

test("an earn rate that appears is an add operation without a from value", () => {
  const [event] = assembleTimeline(ID, TARGET, OBSERVATIONS, [TRAVEL_ADD], "2026-12-01").events;
  assert.deepEqual(event.changes, [{ op: "add", path: "/earn/travel", to: rate("travel", 3) }]);
});

test("the assembled timeline passes the dataset's checks", () => {
  const timeline = assembleTimeline(ID, TARGET, OBSERVATIONS, [FEE_CHANGE, TRAVEL_ADD], "2026-12-01");
  assert.deepEqual(checkTimeline(createSchemaValidator(), timeline), []);
});

test("checkTimeline reports a change whose from value doesn't match the replayed state", () => {
  const wrong = { ...FEE_CHANGE, from: fee(99900) };
  const issues = checkTimeline(createSchemaValidator(), assembleTimeline(ID, TARGET, OBSERVATIONS, [wrong], "2026-12-01"));
  assert.ok(issues.some((issue) => issue.startsWith("replay")));
});

test("quotes longer than 200 characters are cut at a word boundary", () => {
  const quote = shortQuote("annual fee ".repeat(40));
  assert.ok(quote.length <= 200);
  assert.ok(quote.endsWith("fee"));
});

test("two changes to one field in one month get distinct keys", () => {
  const used = new Set<string>();
  assert.equal(eventKey("2020-01-12", "/annual_fee", used), "2020-01-annual-fee");
  assert.equal(eventKey({ not_before: "2020-01-13", not_after: "2020-01-20" }, "/annual_fee", used), "2020-01-annual-fee-2");
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --import tsx --test pipelines/backfill/assemble.test.ts 2>&1 | grep -m1 ERR_MODULE_NOT_FOUND`
Expected: `Cannot find module …/pipelines/backfill/assemble.js`

- [ ] **Step 3: Implement**

`pipelines/backfill/assemble.ts`:

```ts
import type { DateSpec } from "../../src/dates.js";
import type { Change } from "../../src/pointer.js";
import { findOverlaps, replaySteps, type Source, type Timeline, type TimelineEvent } from "../../src/replay.js";
import type { SchemaValidator } from "../../src/schema.js";
import { archiveUrl, type Snapshot } from "../wayback/wayback.js";
import type { DetectedChange } from "./changes.js";
import type { Observation } from "./observe.js";

export const CARD_SCHEMA = "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/card.schema.json";
export const QUOTE_LIMIT = 200;

export interface BackfillTarget {
  card: string;
  urls: string[];
  static: Record<string, unknown>;
}

export interface DatedChange extends DetectedChange {
  window: DateSpec;
  lastOld: Snapshot;
  firstNew: Snapshot;
  quote: string | null;
}

const TRACKED_PATHS = ["/name", "/network", "/annual_fee", "/fx_fee_bps", "/offers/public"];

export function baseState(target: BackfillTarget): Record<string, unknown> {
  return {
    annual_fee: null,
    fx_fee_bps: null,
    earn: null,
    credits: null,
    benefits: null,
    offers: null,
    ...target.static,
  };
}

export function windowStart(spec: DateSpec): string {
  return typeof spec === "string" ? spec : spec.not_before;
}

function windowEnd(spec: DateSpec): string {
  return typeof spec === "string" ? spec : spec.not_after;
}

export function shortQuote(quote: string): string {
  const flat = quote.replace(/\s+/g, " ").trim();
  if (flat.length <= QUOTE_LIMIT) return flat;
  const cut = flat.slice(0, QUOTE_LIMIT);
  const space = cut.lastIndexOf(" ");
  return space > 0 ? cut.slice(0, space) : cut;
}

export function eventKey(window: DateSpec, path: string, used: Set<string>): string {
  const base = `${windowEnd(window).slice(0, 7)}-${path.slice(1).replace(/[^a-z0-9]+/g, "-")}`;
  let key = base;
  for (let n = 2; used.has(key); n += 1) key = `${base}-${n}`;
  used.add(key);
  return key;
}

function source(snapshot: Snapshot, quote: string | null, accessed: string): Source {
  return {
    url: snapshot.original,
    archive_url: archiveUrl(snapshot),
    type: "primary",
    kind: "official-page",
    accessed,
    quote: quote ? shortQuote(quote) : null,
  };
}

function initial(target: BackfillTarget, observations: Observation[], accessed: string): Timeline["initial"] {
  const state = baseState(target);
  const sources = new Map<string, Source>();
  const cite = (o: Observation, path: string) => {
    const s = source(o.snapshot, o.quotes.get(path) ?? null, accessed);
    sources.set(`${s.archive_url} ${s.quote}`, s);
  };
  for (const path of TRACKED_PATHS) {
    const first = observations.find((o) => o.values.has(path));
    if (!first) continue;
    const value = first.values.get(path);
    if (path === "/offers/public") state.offers = { public: value };
    else state[path.slice(1)] = value;
    cite(first, path);
  }
  const firstEarn = observations.find((o) => o.earnKnown);
  if (firstEarn) {
    const earnPaths = [...firstEarn.values.keys()].filter((path) => path.startsWith("/earn/"));
    state.earn = Object.fromEntries(earnPaths.map((path) => [path.slice("/earn/".length), firstEarn.values.get(path)]));
    for (const path of earnPaths) cite(firstEarn, path);
  }
  if (sources.size === 0) cite(observations[0], "");
  return { effective: observations[0].date, state, sources: [...sources.values()] };
}

function operation(c: DatedChange): Change {
  if (c.op === "add") return { op: "add", path: c.path, to: c.to };
  if (c.op === "remove") return { op: "remove", path: c.path, from: c.from };
  return { op: "set", path: c.path, from: c.from, to: c.to };
}

export function assembleTimeline(
  id: string,
  target: BackfillTarget,
  observations: Observation[],
  changes: DatedChange[],
  accessed: string,
): Timeline {
  if (observations.length === 0) throw new Error(`No readable snapshots for ${id}`);
  const used = new Set<string>();
  const ordered = [...changes].sort(
    (a, b) => windowStart(a.window).localeCompare(windowStart(b.window)) || a.path.localeCompare(b.path),
  );
  const events: TimelineEvent[] = ordered.map((c) => ({
    key: eventKey(c.window, c.path, used),
    announced: null,
    effective: c.window,
    audience: "new",
    changes: [operation(c)],
    sources: [source(c.firstNew, c.quote, accessed)],
    note: `First shown in the Wayback snapshot of ${c.firstNew.timestamp}; the snapshot of ${c.lastOld.timestamp} still showed the previous value.`,
  }));
  return { $schema: CARD_SCHEMA, id, initial: initial(target, observations, accessed), events };
}

export function checkTimeline(validator: SchemaValidator, timeline: Timeline): string[] {
  const issues = validator.validateFile("card", timeline).map((i) => `schema ${i.path}: ${i.message}`);
  for (const audience of ["new", "existing"] as const) {
    const { steps, errors } = replaySteps(timeline, audience);
    issues.push(...errors.map((e) => `replay (${audience}) ${e.eventKey}: ${e.message}`));
    for (const step of steps) {
      issues.push(
        ...validator
          .validateState("card", step.state)
          .map((i) => `state after "${step.key}" (${audience}) ${i.path}: ${i.message}`),
      );
    }
  }
  issues.push(...findOverlaps(timeline).map((o) => `overlapping windows: ${o.first} and ${o.second} at ${o.path}`));
  return issues;
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail)" && npm run typecheck`
Expected: all pass

If `the assembled timeline passes the dataset's checks` fails, print the issues with `console.log` in a scratch run and fix the assembly, not the test. Each issue names the schema path or event key.

- [ ] **Step 5: Commit**

```bash
git add pipelines/backfill/assemble.ts pipelines/backfill/assemble.test.ts
git commit -m "feat: assemble observations and dated changes into a card timeline

The output goes through the same schema, replay and overlap checks as
the dataset, so a backfill that would fail CI is caught before a PR.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Evidence, PRs and the backfill CLI

**Files:**
- Create: `pipelines/backfill/evidence.ts`, `pipelines/backfill/evidence.test.ts`, `pipelines/backfill/pr.ts`, `pipelines/backfill/pr.test.ts`, `pipelines/backfill/targets.json`, `scripts/backfill.ts`
- Modify: `package.json`

**Interfaces:**
- Consumes: everything from Tasks 1–7
- Produces:
  - `evidenceMarkdown(timeline: Timeline, changes: DatedChange[], stats: { snapshots: number; spentUsd: number }): string`
  - `type Run = (command: string, args: string[]) => Promise<string>`
  - `branchFor(id: string): string`
  - `ensureCleanBase(run: Run, base?: string): Promise<void>`
  - `openPullRequest(run: Run, opts: { id: string; file: string; bodyFile: string; base?: string }): Promise<string>`
  - CLI: `npm run backfill -- <id> [--dry-run] [--max-usd N]`

- [ ] **Step 1: Write the failing tests**

`pipelines/backfill/evidence.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Timeline } from "../../src/replay.js";
import type { DatedChange } from "./assemble.js";
import { evidenceMarkdown } from "./evidence.js";
import { fee, snap } from "./fixtures.js";

const TIMELINE = {
  $schema: "x",
  id: "us/cards/chase/sapphire-reserve",
  initial: { effective: "2016-08-21", state: {}, sources: [] },
  events: [],
} as Timeline;

const CHANGE: DatedChange = {
  path: "/annual_fee",
  op: "set",
  from: fee(45000),
  to: fee(55000),
  before: 0,
  after: 1,
  window: { not_before: "2019-12-20", not_after: "2020-01-12" },
  lastOld: snap("20191220000000"),
  firstNew: snap("20200112000000"),
  quote: "$550 annual fee | per year",
};

test("each change is a table row with its window and both snapshots", () => {
  const md = evidenceMarkdown(TIMELINE, [CHANGE], { snapshots: 40, spentUsd: 3.2 });
  const row = md.split("\n").find((line) => line.startsWith("| `/annual_fee`"));
  assert.ok(row);
  assert.match(row, /2019-12-20 → 2020-01-12/);
  assert.match(row, /web\.archive\.org\/web\/20191220000000\//);
  assert.match(row, /web\.archive\.org\/web\/20200112000000\//);
  assert.match(row, /\$550 annual fee \\\| per year/);
});

test("a backfill without changes says so", () => {
  assert.match(evidenceMarkdown(TIMELINE, [], { snapshots: 3, spentUsd: 0 }), /No changes found\./);
});
```

`pipelines/backfill/pr.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { branchFor, ensureCleanBase, openPullRequest, type Run } from "./pr.js";

function recorder(answers: Record<string, string> = {}) {
  const calls: string[] = [];
  const run: Run = async (command, args) => {
    const line = [command, ...args].join(" ");
    calls.push(line);
    return answers[line] ?? "";
  };
  return { run, calls };
}

test("a PR is opened from a branch named after the card", async () => {
  const { run, calls } = recorder({
    "gh pr create --base main --head backfill/us-cards-chase-sapphire-reserve --title backfill: us/cards/chase/sapphire-reserve --body-file /tmp/b.md":
      "https://github.com/momentmaker/open-points/pull/7\n",
  });
  const url = await openPullRequest(run, { id: "us/cards/chase/sapphire-reserve", file: "data/us/cards/chase/sapphire-reserve.json", bodyFile: "/tmp/b.md" });
  assert.equal(url, "https://github.com/momentmaker/open-points/pull/7");
  assert.deepEqual(calls, [
    "git switch -c backfill/us-cards-chase-sapphire-reserve",
    "git add data/us/cards/chase/sapphire-reserve.json",
    "git commit -m backfill: us/cards/chase/sapphire-reserve",
    "git push -u origin backfill/us-cards-chase-sapphire-reserve",
    "gh pr create --base main --head backfill/us-cards-chase-sapphire-reserve --title backfill: us/cards/chase/sapphire-reserve --body-file /tmp/b.md",
    "git switch main",
  ]);
});

test("a PR run refuses to start from a dirty tree or another branch", async () => {
  await assert.rejects(ensureCleanBase(recorder({ "git status --porcelain": " M src/x.ts\n" }).run), /uncommitted changes/);
  await assert.rejects(
    ensureCleanBase(recorder({ "git branch --show-current": "feature\n" }).run),
    /must start on main/,
  );
  await ensureCleanBase(recorder({ "git branch --show-current": "main\n" }).run);
});

test("branch names replace path separators", () => {
  assert.equal(branchFor("jp/cards/saison/amex-platinum"), "backfill/jp-cards-saison-amex-platinum");
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test 2>&1 | grep -E "ERR_MODULE_NOT_FOUND\]" | sed 's#.*Cannot#Cannot#' | sort -u`
Expected: `Cannot find module` for `evidence.js` and `pr.js`

- [ ] **Step 3: Implement**

`pipelines/backfill/evidence.ts`:

```ts
import type { Timeline } from "../../src/replay.js";
import { archiveUrl } from "../wayback/wayback.js";
import { windowStart, type DatedChange } from "./assemble.js";

function show(value: unknown): string {
  if (value === undefined) return "—";
  const text = JSON.stringify(value);
  return text.length > 80 ? `${text.slice(0, 77)}...` : text;
}

function cell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\n/g, " ");
}

function windowText(c: DatedChange): string {
  return typeof c.window === "string" ? c.window : `${c.window.not_before} → ${c.window.not_after}`;
}

export function evidenceMarkdown(timeline: Timeline, changes: DatedChange[], stats: { snapshots: number; spentUsd: number }): string {
  const lines = [
    `Backfill of \`${timeline.id}\` from ${stats.snapshots} readable Wayback snapshots (extraction cost $${stats.spentUsd.toFixed(2)}).`,
    "",
    `The initial state is as of ${windowStart(timeline.initial.effective)} and cites ${timeline.initial.sources.length} source(s).`,
    "",
  ];
  if (changes.length === 0) {
    lines.push("No changes found.");
    return `${lines.join("\n")}\n`;
  }
  lines.push("| Path | Change | Window | Before | After | Quote |", "|---|---|---|---|---|---|");
  for (const c of changes) {
    lines.push(
      [
        `| \`${c.path}\``,
        cell(`${show(c.from)} → ${show(c.to)}`),
        windowText(c),
        `[${c.lastOld.timestamp}](${archiveUrl(c.lastOld)})`,
        `[${c.firstNew.timestamp}](${archiveUrl(c.firstNew)})`,
        `${cell(c.quote ?? "")} |`,
      ].join(" | "),
    );
  }
  lines.push(
    "",
    "Every event is for new applicants and comes from the card's own page. Check each row against its two snapshots before merging.",
  );
  return `${lines.join("\n")}\n`;
}
```

`pipelines/backfill/pr.ts`:

```ts
export type Run = (command: string, args: string[]) => Promise<string>;

export function branchFor(id: string): string {
  return `backfill/${id.replace(/\//g, "-")}`;
}

export async function ensureCleanBase(run: Run, base = "main"): Promise<void> {
  if ((await run("git", ["status", "--porcelain"])).trim() !== "") {
    throw new Error("The working tree has uncommitted changes; commit or stash them before opening a backfill PR");
  }
  const branch = (await run("git", ["branch", "--show-current"])).trim();
  if (branch !== base) throw new Error(`A backfill PR must start on ${base}, not ${branch || "a detached HEAD"}`);
}

export async function openPullRequest(
  run: Run,
  opts: { id: string; file: string; bodyFile: string; base?: string },
): Promise<string> {
  const base = opts.base ?? "main";
  const branch = branchFor(opts.id);
  const title = `backfill: ${opts.id}`;
  await run("git", ["switch", "-c", branch]);
  await run("git", ["add", opts.file]);
  await run("git", ["commit", "-m", title]);
  await run("git", ["push", "-u", "origin", branch]);
  const url = await run("gh", ["pr", "create", "--base", base, "--head", branch, "--title", title, "--body-file", opts.bodyFile]);
  await run("git", ["switch", base]);
  return url.trim();
}
```

`pipelines/backfill/targets.json`:

```json
{}
```

`scripts/backfill.ts`:

```ts
import Anthropic from "@anthropic-ai/sdk";
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { formatJson } from "../src/canonical.js";
import { createSchemaValidator } from "../src/schema.js";
import { assembleTimeline, checkTimeline, windowStart, type BackfillTarget, type DatedChange } from "../pipelines/backfill/assemble.js";
import { bisect, changeWindow } from "../pipelines/backfill/bisect.js";
import { classify, detectChanges } from "../pipelines/backfill/changes.js";
import { evidenceMarkdown } from "../pipelines/backfill/evidence.js";
import { SnapshotObserver, type Observation } from "../pipelines/backfill/observe.js";
import { ensureCleanBase, openPullRequest, type Run } from "../pipelines/backfill/pr.js";
import { numberFlag } from "../pipelines/cli/args.js";
import { Budget, BudgetExceededError } from "../pipelines/extract/budget.js";
import { ClaudeExtractor } from "../pipelines/extract/claude.js";
import { DiskExtractionStore } from "../pipelines/extract/store.js";
import { DiskCache } from "../pipelines/fetch/cache.js";
import { DiskHostClock, PoliteFetcher } from "../pipelines/fetch/http.js";
import { listSnapshotsForUrls, quarterlySample } from "../pipelines/wayback/wayback.js";

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const root = join(import.meta.dirname, "..");
const args = process.argv.slice(2);
const [id] = args;
if (!id || id.startsWith("--")) fail("Usage: npm run backfill -- <card-id> [--dry-run] [--max-usd N]");
const dryRun = args.includes("--dry-run");
const maxUsd = numberFlag(args, "max-usd", 10);
if (!Number.isFinite(maxUsd) || maxUsd <= 0) fail("--max-usd must be a positive number of dollars");

const targets = JSON.parse(readFileSync(join(root, "pipelines", "backfill", "targets.json"), "utf-8")) as Record<string, BackfillTarget>;
const target = targets[id];
if (!target) fail(`No backfill target for ${id} in pipelines/backfill/targets.json`);

const exec = promisify(execFile);
const run: Run = async (command, commandArgs) => (await exec(command, commandArgs, { cwd: root })).stdout;
if (!dryRun) await ensureCleanBase(run);

const categories = Object.keys(
  (JSON.parse(readFileSync(join(root, "data", "global", "taxonomy", "categories.json"), "utf-8")) as { categories: object }).categories,
) as [string, ...string[]];
const cacheDir = join(root, ".cache");
const fetcher = new PoliteFetcher({ cache: new DiskCache(join(cacheDir, "fetch")), hostClock: new DiskHostClock(join(cacheDir, "hosts")) });
const budget = new Budget(maxUsd);
const extractor = new ClaudeExtractor(new Anthropic(), budget, new DiskExtractionStore(join(cacheDir, "extract")));
const observer = new SnapshotObserver({
  fetcher,
  extractor,
  cardName: target.card,
  program: String(target.static.program),
  categories,
  log: (message) => console.log(`  ${message}`),
});
const today = new Date().toISOString().slice(0, 10);
const slug = id.replace(/\//g, "-");
const outDir = join(cacheDir, "backfill");

try {
  const all = await listSnapshotsForUrls(fetcher, target.urls, today.replace(/-/g, ""));
  const sample = quarterlySample(all);
  console.log(`${id}: ${all.length} snapshots across ${target.urls.length} URL(s); reading ${sample.length} quarterly samples`);

  const observations: Observation[] = [];
  for (const snapshot of sample) {
    const observation = await observer.observe(snapshot);
    if (observation) observations.push(observation);
  }

  const dated: DatedChange[] = [];
  for (const change of detectChanges(observations)) {
    const narrowed = await bisect({
      all,
      lastOld: observations[change.before].snapshot,
      firstNew: observations[change.after].snapshot,
      probe: async (snapshot) => classify(await observer.observe(snapshot), change),
    });
    const after = await observer.observe(narrowed.firstNew);
    dated.push({
      ...change,
      window: changeWindow(narrowed),
      lastOld: narrowed.lastOld,
      firstNew: narrowed.firstNew,
      quote: after?.quotes.get(change.path) ?? null,
    });
  }
  dated.sort((a, b) => windowStart(a.window).localeCompare(windowStart(b.window)) || a.path.localeCompare(b.path));

  const timeline = assembleTimeline(id, target, observations, dated, today);
  mkdirSync(outDir, { recursive: true });
  const issues = checkTimeline(createSchemaValidator(), timeline);
  if (issues.length > 0) {
    writeFileSync(join(outDir, `${slug}.json`), formatJson(timeline));
    fail(`The assembled timeline fails the dataset checks (saved to .cache/backfill/${slug}.json):\n  - ${issues.join("\n  - ")}`);
  }

  const file = join("data", `${id}.json`);
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), formatJson(timeline));
  const bodyFile = join(outDir, `${slug}.md`);
  writeFileSync(bodyFile, evidenceMarkdown(timeline, dated, { snapshots: observations.length, spentUsd: budget.spent }));
  console.log(`Wrote ${file} with ${timeline.events.length} event(s). Evidence: .cache/backfill/${slug}.md. Spent $${budget.spent.toFixed(2)}.`);
  if (!dryRun) console.log(`Opened ${await openPullRequest(run, { id, file, bodyFile })}`);
} catch (error) {
  if (error instanceof BudgetExceededError) {
    fail(`${error.message}. Nothing was written. Extractions so far are stored, so a rerun with a higher --max-usd resumes where this one stopped.`);
  }
  throw error;
}
```

In `package.json` `scripts`, add `"backfill": "tsx scripts/backfill.ts"`.

- [ ] **Step 4: Run the tests and typecheck**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail)" && npm run typecheck && npm run -s backfill -- us/cards/chase/sapphire-reserve --dry-run; echo "exit=$?"`
Expected:
- all tests pass and typecheck is silent
- then `No backfill target for us/cards/chase/sapphire-reserve in pipelines/backfill/targets.json` and `exit=1`

That exit comes before any network or API call.

- [ ] **Step 5: Commit**

```bash
git add pipelines/backfill package.json scripts/backfill.ts
git commit -m "feat: add npm run backfill with an evidence table and one PR per card

A reviewer gets one row per event with both snapshots linked, so each
change can be checked in two clicks. Dry runs write the file and the
PR body locally and never touch git.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Flagship targets, as-of check, and the stop

**Files:**
- Create: `pipelines/backfill/targets.test.ts`, `scripts/as-of.ts`
- Modify: `pipelines/backfill/targets.json`, `package.json`

**Interfaces:**
- Consumes: `BackfillTarget`, `baseState` (Task 7); `createSchemaValidator`; `asOf` from `src/replay.ts`
- Produces:
  - targets for `us/cards/chase/sapphire-reserve` and `us/cards/chase/sapphire-preferred`
  - `npm run as-of -- <id> <YYYY-MM-DD> [new|existing]`

- [ ] **Step 1: Write the failing test**

`pipelines/backfill/targets.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createSchemaValidator } from "../../src/schema.js";
import { baseState, type BackfillTarget } from "./assemble.js";

const targets = JSON.parse(readFileSync(join(import.meta.dirname, "targets.json"), "utf-8")) as Record<string, BackfillTarget>;

test("the flagship cards have backfill targets", () => {
  assert.ok(targets["us/cards/chase/sapphire-reserve"]);
  assert.ok(targets["us/cards/chase/sapphire-preferred"]);
});

test("every target is a card id with a name and at least one URL", () => {
  for (const [id, target] of Object.entries(targets)) {
    assert.match(id, /^[a-z]{2}\/cards\/[a-z0-9-]+\/[a-z0-9-]+$/, id);
    assert.ok(target.card.length > 0, id);
    assert.ok(target.urls.length > 0 && target.urls.every((u) => u.startsWith("https://")), id);
  }
});

test("every target's static fields make a valid card state", () => {
  const validator = createSchemaValidator();
  for (const [id, target] of Object.entries(targets)) {
    assert.deepEqual(validator.validateState("card", baseState(target)), [], id);
  }
});
```

Run: `node --import tsx --test pipelines/backfill/targets.test.ts 2>&1 | grep -E "^ℹ (pass|fail)"`
Expected: 1 failing (the flagship test; `{}` has no targets)

- [ ] **Step 2: Find the older URLs**

The current Sapphire URLs only have snapshots from 2020. Run prefix searches (free; they only call the Wayback CDX API) and keep each URL whose path looks like this card's product page:

```bash
npm run -s snapshot -- urls creditcards.chase.com/rewards-credit-cards/sapphire > .cache/sapphire-urls.txt; wc -l .cache/sapphire-urls.txt
grep -iE "reserve|preferred" .cache/sapphire-urls.txt | grep -viE "compare|apply|benefits|faq" | head -40
```

For each candidate, check that it has snapshots before 2020 and that one of them reads as the card's page:
- `npm run -s snapshot -- list <url> | head -3`
- `npm run -s snapshot -- text <url> <timestamp> | head -40`

If nothing under that prefix predates 2020, repeat with `creditcards.chase.com/sapphire` and `creditcards.chase.com/credit-cards`.

Record every prefix searched and every URL kept or rejected (with the reason) in the ledger. Keep query strings out of the target URLs. A URL with `?` only splits the same page.

- [ ] **Step 3: Write the targets**

Replace `pipelines/backfill/targets.json` with the two targets. `urls` lists the URLs found in Step 2, oldest first, followed by today's URL:

```json
{
  "us/cards/chase/sapphire-preferred": {
    "card": "Chase Sapphire Preferred",
    "urls": ["https://creditcards.chase.com/rewards-credit-cards/sapphire/preferred"],
    "static": {
      "name": { "en": "Chase Sapphire Preferred" },
      "issuer": "us/issuers/chase",
      "network": "visa",
      "segment": "personal",
      "family": "sapphire",
      "status": "active",
      "predecessor": "none",
      "program": "us/programs/chase-ur",
      "business": "none",
      "requires_local_credit_history": null,
      "links": { "official": "https://creditcards.chase.com/rewards-credit-cards/sapphire/preferred", "terms": null }
    }
  },
  "us/cards/chase/sapphire-reserve": {
    "card": "Chase Sapphire Reserve",
    "urls": ["https://creditcards.chase.com/rewards-credit-cards/sapphire/reserve"],
    "static": {
      "name": { "en": "Chase Sapphire Reserve" },
      "issuer": "us/issuers/chase",
      "network": "visa",
      "segment": "personal",
      "family": "sapphire",
      "status": "active",
      "predecessor": "none",
      "program": "us/programs/chase-ur",
      "business": "none",
      "requires_local_credit_history": null,
      "links": { "official": "https://creditcards.chase.com/rewards-credit-cards/sapphire/reserve", "terms": null }
    }
  }
}
```

`scripts/as-of.ts`:

```ts
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { asOf, type Audience, type Timeline } from "../src/replay.js";

const [id, date, audience = "new"] = process.argv.slice(2);
if (!id || !date || (audience !== "new" && audience !== "existing")) {
  console.error("Usage: npm run as-of -- <id> <YYYY-MM-DD> [new|existing]");
  process.exit(1);
}
const timeline = JSON.parse(readFileSync(join(import.meta.dirname, "..", "data", `${id}.json`), "utf-8")) as Timeline;
console.log(JSON.stringify(asOf(timeline, date, audience as Audience), null, 2));
```

In `package.json` `scripts`, add `"as-of": "tsx scripts/as-of.ts"`.

- [ ] **Step 4: Run everything**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail)" && npm run typecheck && npm run -s validate && npm run -s as-of -- us/cards/chase/sapphire-reserve 2026-11-30 | grep -m1 '"amount"'`
Expected:
- all tests pass and typecheck is silent
- `All data is valid.`
- `"amount": 79500` (from the seed file)

- [ ] **Step 5: Commit**

```bash
git add pipelines/backfill scripts/as-of.ts package.json
git commit -m "feat: add Sapphire backfill targets and an as-of lookup

The flagship pair is the acceptance test for the backfill, and the
as-of lookup is how its result is checked against known history.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: Cost reporting and estimates

The maintainer wants to see what inference costs before and after every paid run, and to project the cost of the full US backfill.

**Files:**
- Create: `pipelines/cost/cost.ts`, `pipelines/cost/cost.test.ts`, `scripts/costs.ts`
- Modify: `pipelines/extract/budget.ts`, `pipelines/extract/budget.test.ts`, `pipelines/extract/claude.ts`, `pipelines/extract/claude.test.ts`, `scripts/eval-accuracy.ts`, `scripts/backfill.ts`, `package.json`

**Interfaces:**
- Consumes: `Budget` (Plan 2a), `ClaudeExtractor` with its store (Task 2), the backfill CLI (Task 8)
- Produces:
  - `interface CostReport { calls: number; inputTokens: number; outputTokens: number; usd: number }` and `Budget.report(): CostReport`
  - `ClaudeExtractor.storeHits: number` and `ClaudeExtractor.isStored(pageText, ctx): boolean`
  - `DEFAULT_CALL_USD = 0.07`
  - `interface CostEntry extends CostReport { date: string; command: string; subject: string; storeHits: number }`
  - `formatCost(r: CostReport & { storeHits: number }): string`
  - `appendCostLog(file: string, entry: CostEntry): void` and `readCostLog(file: string): CostEntry[]`
  - `averageCallUsd(entries: CostEntry[]): number` (`DEFAULT_CALL_USD` when the log is empty)
  - `estimateText(e: { sampleReads: number; storedReads: number; perCallUsd: number; maxProbesPerChange: number }): string`
  - `summarizeLog(entries: CostEntry[]): string[]`
  - CLIs: `npm run backfill -- <id> --estimate` (Wayback only, no API calls) and `npm run costs`

The log lives in `.cache/costs.jsonl`. It is git-ignored because it is per machine.

- [ ] **Step 1: Write the failing tests**

Append to `pipelines/extract/budget.test.ts`:

```ts
test("the report counts calls, tokens and dollars", () => {
  const budget = new Budget(10);
  budget.charge("claude-opus-5-5", { input_tokens: 10_000, output_tokens: 2_000, cache_read_input_tokens: 5_000 });
  budget.charge("claude-opus-5-5", { input_tokens: 20_000, output_tokens: 1_000 });
  const report = budget.report();
  assert.deepEqual([report.calls, report.inputTokens, report.outputTokens], [2, 35_000, 3_000]);
  assert.equal(report.usd, budget.spent);
});
```

Append to `pipelines/extract/claude.test.ts`:

```ts
test("isStored tells whether a page would be served without an API call", async () => {
  const { client, requests } = stubClient(OK);
  const extractor = new ClaudeExtractor(client, new Budget(5), new MemoryExtractionStore());
  assert.equal(extractor.isStored(PAGE, CTX), false);
  await extractor.extract(PAGE, CTX);
  assert.equal(extractor.isStored(PAGE, CTX), true);
  await extractor.extract(PAGE, CTX);
  assert.equal(extractor.storeHits, 1);
  assert.equal(requests.length, 1);
});
```

`pipelines/cost/cost.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendCostLog, averageCallUsd, DEFAULT_CALL_USD, estimateText, formatCost, readCostLog, summarizeLog, type CostEntry } from "./cost.js";

const entry = (subject: string, command: string, calls: number, usd: number): CostEntry => ({
  date: "2026-12-01",
  command,
  subject,
  calls,
  storeHits: 0,
  inputTokens: calls * 15_000,
  outputTokens: calls * 2_000,
  usd,
});

test("a cost line shows calls, store hits, tokens, dollars and the per-call average", () => {
  const line = formatCost({ calls: 40, storeHits: 12, inputTokens: 600_000, outputTokens: 80_000, usd: 4 });
  assert.equal(line, "API calls 40 (12 served from the store), 600k input and 80k output tokens, $4.00 ($0.100 per call)");
});

test("the cost log round-trips and averages per call", () => {
  const file = join(mkdtempSync(join(tmpdir(), "op-cost-")), "costs.jsonl");
  assert.equal(averageCallUsd(readCostLog(file)), DEFAULT_CALL_USD);
  appendCostLog(file, entry("accuracy-set", "eval", 20, 1.4));
  appendCostLog(file, entry("us/cards/chase/sapphire-reserve", "backfill", 60, 4.6));
  assert.equal(readCostLog(file).length, 2);
  assert.equal(averageCallUsd(readCostLog(file)), 0.075);
});

test("an estimate separates reading the samples from bisecting changes", () => {
  assert.equal(
    estimateText({ sampleReads: 40, storedReads: 10, perCallUsd: 0.075, maxProbesPerChange: 4 }),
    "40 quarterly reads, 10 already stored: about $2.25 to read them, plus up to $0.30 for each change found.",
  );
});

test("the summary totals each card and averages backfill cost per card", () => {
  const lines = summarizeLog([
    entry("us/cards/chase/sapphire-reserve", "backfill", 50, 4),
    entry("us/cards/chase/sapphire-reserve", "backfill", 10, 0.5),
    entry("us/cards/chase/sapphire-preferred", "backfill", 30, 2.5),
    entry("accuracy-set", "eval", 20, 1.4),
  ]);
  assert.ok(lines.includes("backfill us/cards/chase/sapphire-reserve: 2 runs, 60 calls, $4.50"));
  assert.ok(lines.includes("Average backfill cost per card: $3.50 over 2 cards"));
  assert.ok(lines.includes("Total: 110 calls, $8.40 ($0.076 per call)"));
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail)|^✖|ERR_MODULE_NOT_FOUND" | sort -u`
Expected:
- `cost.test.ts` fails on a missing module
- the `report` test fails (`budget.report is not a function`)
- the `isStored` test fails (`extractor.isStored is not a function`)

- [ ] **Step 3: Implement**

In `pipelines/extract/budget.ts`:
- Add:

```ts
export interface CostReport {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  usd: number;
}
```

- In the class, add three counters next to `spentUsd`: `private calls = 0;`, `private inputTokens = 0;` and `private outputTokens = 0;`.
- In `charge`, before `this.spentUsd += cost;`, add:

```ts
    this.calls += 1;
    this.inputTokens += usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
    this.outputTokens += usage.output_tokens;
```

- Add the method:

```ts
  report(): CostReport {
    return { calls: this.calls, inputTokens: this.inputTokens, outputTokens: this.outputTokens, usd: this.spentUsd };
  }
```

In `pipelines/extract/claude.ts`:
- Add a public counter `storeHits = 0;` to the class.
- Move the `extractionKey({ … })` call into `private keyFor(pageText: string, ctx: ExtractionContext): string`.
- Add:

```ts
  isStored(pageText: string, ctx: ExtractionContext): boolean {
    return this.store.get(this.keyFor(pageText, ctx)) !== null;
  }
```

- In `extract`, use `const key = this.keyFor(pageText, ctx);` and increment `this.storeHits += 1;` just before returning a stored result.

`pipelines/cost/cost.ts`:

```ts
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import type { CostReport } from "../extract/budget.js";

export const DEFAULT_CALL_USD = 0.07;

export interface CostEntry extends CostReport {
  date: string;
  command: string;
  subject: string;
  storeHits: number;
}

const kTokens = (n: number): string => `${Math.round(n / 1000)}k`;

export function formatCost(r: CostReport & { storeHits: number }): string {
  const average = r.calls > 0 ? ` ($${(r.usd / r.calls).toFixed(3)} per call)` : "";
  return `API calls ${r.calls} (${r.storeHits} served from the store), ${kTokens(r.inputTokens)} input and ${kTokens(r.outputTokens)} output tokens, $${r.usd.toFixed(2)}${average}`;
}

export function appendCostLog(file: string, entry: CostEntry): void {
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify(entry)}\n`);
}

export function readCostLog(file: string): CostEntry[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf-8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as CostEntry);
}

export function averageCallUsd(entries: CostEntry[]): number {
  const calls = entries.reduce((n, e) => n + e.calls, 0);
  return calls > 0 ? entries.reduce((n, e) => n + e.usd, 0) / calls : DEFAULT_CALL_USD;
}

export function estimateText(e: { sampleReads: number; storedReads: number; perCallUsd: number; maxProbesPerChange: number }): string {
  const reads = (e.sampleReads - e.storedReads) * e.perCallUsd;
  const perChange = e.maxProbesPerChange * e.perCallUsd;
  return `${e.sampleReads} quarterly reads, ${e.storedReads} already stored: about $${reads.toFixed(2)} to read them, plus up to $${perChange.toFixed(2)} for each change found.`;
}

export function summarizeLog(entries: CostEntry[]): string[] {
  const groups = new Map<string, { runs: number; calls: number; usd: number }>();
  for (const e of entries) {
    const key = `${e.command} ${e.subject}`;
    const group = groups.get(key) ?? { runs: 0, calls: 0, usd: 0 };
    groups.set(key, { runs: group.runs + 1, calls: group.calls + e.calls, usd: group.usd + e.usd });
  }
  const lines = [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, g]) => `${key}: ${g.runs} run${g.runs === 1 ? "" : "s"}, ${g.calls} calls, $${g.usd.toFixed(2)}`);
  const cards = [...groups.entries()].filter(([key]) => key.startsWith("backfill "));
  if (cards.length > 0) {
    const perCard = cards.reduce((n, [, g]) => n + g.usd, 0) / cards.length;
    lines.push(`Average backfill cost per card: $${perCard.toFixed(2)} over ${cards.length} card${cards.length === 1 ? "" : "s"}`);
  }
  const calls = entries.reduce((n, e) => n + e.calls, 0);
  const usd = entries.reduce((n, e) => n + e.usd, 0);
  lines.push(`Total: ${calls} calls, $${usd.toFixed(2)} ($${averageCallUsd(entries).toFixed(3)} per call)`);
  return lines;
}
```

`scripts/costs.ts`:

```ts
import { join } from "node:path";
import { readCostLog, summarizeLog } from "../pipelines/cost/cost.js";

const entries = readCostLog(join(import.meta.dirname, "..", ".cache", "costs.jsonl"));
if (entries.length === 0) {
  console.log("No paid runs recorded yet (.cache/costs.jsonl is empty).");
} else {
  for (const line of summarizeLog(entries)) console.log(line);
}
```

In `scripts/eval-accuracy.ts`, after the precision/recall line:

```ts
const cost = { ...budget.report(), storeHits: extractor.storeHits };
console.log(formatCost(cost));
appendCostLog(join(root, ".cache", "costs.jsonl"), {
  ...cost,
  date: new Date().toISOString().slice(0, 10),
  command: "eval",
  subject: "accuracy-set",
});
```

It imports `appendCostLog` and `formatCost` from `../pipelines/cost/cost.js`.

In `scripts/backfill.ts`:
- Import `htmlToText` and `looksBlank` from `../pipelines/text/text.js`, `snapshotDate` and `snapshotUrl` from the Wayback module, and `appendCostLog`, `averageCallUsd`, `estimateText`, `formatCost` and `readCostLog` from `../pipelines/cost/cost.js`.
- Add `const estimate = args.includes("--estimate");`.
- Skip `ensureCleanBase` when `estimate` is set: `if (!dryRun && !estimate) await ensureCleanBase(run);`.
- Define `const costLog = join(cacheDir, "costs.jsonl");`.
- Right after the line that prints the snapshot counts, add:

```ts
  if (estimate) {
    let stored = 0;
    for (const snapshot of sample) {
      const response = await fetcher.get(snapshotUrl(snapshot));
      const text = response.status === 200 ? htmlToText(response.body) : "";
      const ctx = { cardName: target.card, pageUrl: snapshot.original, snapshotDate: snapshotDate(snapshot), categories };
      if (looksBlank(text) || extractor.isStored(text, ctx)) stored += 1;
    }
    console.log(estimateText({ sampleReads: sample.length, storedReads: stored, perCallUsd: averageCallUsd(readCostLog(costLog)), maxProbesPerChange: 4 }));
    process.exit(0);
  }
```

Blank pages are counted as stored because they cost nothing.

- After the `Wrote …` line, and also in the `BudgetExceededError` branch before `fail(…)`, record the run:

```ts
  const cost = { ...budget.report(), storeHits: extractor.storeHits };
  console.log(formatCost(cost));
  appendCostLog(costLog, { ...cost, date: today, command: "backfill", subject: id });
```

In `package.json` `scripts`, add `"costs": "tsx scripts/costs.ts"`.

- [ ] **Step 4: Run everything**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail)" && npm run typecheck && npm run -s costs`
Expected: all pass, typecheck silent, then a summary.

The summary shows `No paid runs recorded yet …` on a fresh machine. On this machine, where the two Plan 2a eval runs happened before the log existed, it shows the same line, since those runs weren't logged.

- [ ] **Step 5: Commit**

```bash
git add pipelines/cost pipelines/extract scripts package.json
git commit -m "feat: show what inference costs before and after every paid run

An estimate from the Wayback listing and the extraction store comes
before any spend; each run then logs calls, tokens and dollars, and
npm run costs averages them per card to project the full backfill.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 6: Stop for the live runs**

These steps call the Anthropic API or push to GitHub, so they need the maintainer's go-ahead. Stop here and report the following, including the free estimate from item 2. The key is loaded with `--env-file=../iexj/.env`.

1. **Accuracy set again.** Task 1 changed the prompt, and the spec requires a rerun after any prompt change. About $1.50.
   `npx tsx --env-file=../iexj/.env scripts/eval-accuracy.ts --max-usd 3`
2. **Sapphire Reserve estimate, then dry run.** The estimate is free and should be run and reported before the stop.
   - `npm run -s backfill -- us/cards/chase/sapphire-reserve --estimate`
   - `npx tsx --env-file=../iexj/.env scripts/backfill.ts us/cards/chase/sapphire-reserve --dry-run --max-usd 10`
3. **Acceptance check** (free):
   `npm run -s validate`, then `npm run -s as-of -- us/cards/chase/sapphire-reserve <date>` for these dates:
   - `2017-06-01` → `45000`
   - `2020-06-01` → `55000`
   - `2025-09-01` → `79500`
   Read `.cache/backfill/us-cards-chase-sapphire-reserve.md` and check each row against its snapshots.
4. **Opening the PR**, after the maintainer has read the evidence: commit or stash the dry-run file first, then rerun without `--dry-run`.

---

## Self-review notes

- **Spec coverage:**
  - §5.2 step 1 (find URLs): Task 3 and Task 9 Step 2
  - step 3 (sample): `quarterlySample` over merged URLs
  - step 4 (bisect): Task 6
  - step 5 (verify with quotes; unknowns stay null): Plan 2a plus Tasks 1 and 4
  - step 6 (assemble, replay check, PR with evidence table): Tasks 7 and 8
  - step 2 (leads), CFPB agreements and the existing-cardholder fee dates: Plan 2c
  - §7 dry-run mode: Task 8
  - §7 acceptance test: Task 9 Step 6
- **Known limits:**
  - Offer removals are not detected.
  - Values first seen after the first snapshot are dated from the first snapshot.
  - Credits and benefits are not extracted yet, so they stay `null`.
