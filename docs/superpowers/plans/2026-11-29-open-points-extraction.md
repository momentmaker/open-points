# open-points Extraction (Plan 2a) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix two format gaps found in Plan 1's review. Then build the pieces the backfill stands on (polite cached fetching, Wayback snapshot listing, page-to-text, Claude extraction with quote verification and a spending cap) and a hand-verified accuracy set that measures extraction before any history is generated.

**Architecture:** `pipelines/` holds repo tooling that is not part of the published library:
- `fetch/`: a disk cache plus a fetcher with per-host rate limiting and retries.
- `wayback/`: CDX listing, quarterly sampling and snapshot URLs.
- `text/`: HTML to plain text.
- `extract/`: a zod schema, quote verification, facts mapping, budget, and the Claude extractor.
- `eval/`: accuracy scoring.

All network and API access is injected, so every unit is tested without the network. Live runs happen only through `scripts/` CLIs.

**Tech Stack:** Node ≥ 22, TypeScript strict ESM, `tsx`, `node:test`, `@anthropic-ai/sdk` 1.14 (`client.beta.messages.parse`, `betaZodOutputFormat` from `@anthropic-ai/sdk/helpers/beta/zod`), `zod` 4.

**Spec:** `docs/superpowers/specs/2026-11-29-open-points-v1-design.md` (§4.4, §5.1, §5.2, §7)

## Roadmap

| Plan | Delivers |
|---|---|
| 1. Core | Done |
| **2a. Extraction (this plan)** | Format fixes, fetch layer, Wayback, page text, Claude extractor, accuracy set and runner |
| 2b. Backfill | Bisect, leads from web search, CFPB agreements, timeline assembly, `npm run backfill`, PR creation, flagship acceptance run |
| 3. Watcher + feeds | As before |
| 4. Distribution + release | As before |

## Global Constraints

- Everything in Plan 1's Global Constraints still holds: canonical JSON, `null` = unknown, `"none"` = known absent, ids = paths, integer minor units, and commit messages that explain why and end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Raw fetched pages live only in `.cache/` (git-ignored) and are never committed. Committed files may hold URLs, Wayback timestamps and values, never page text.
- Extraction model: `claude-opus-5-5`, `output_config.effort: "medium"`, `max_tokens: 16000`, beta `server-side-fallback-2026-07-01` with `fallbacks: "default"`.
- Every live API run takes `--max-usd` (default `5`) and stops before a request once that much has been spent.
- An extracted value is kept only if its quote appears in the page text after whitespace and case normalization.
- Fetching: user agent `open-points-backfill/0 (+https://github.com/momentmaker/open-points)`, at least 2,000 ms between requests to one host, and at most 3 retries on 429/5xx with exponential backoff.
- Accuracy gate: precision ≥ 0.98 and recall ≥ 0.80 over the whole set.

## Review Focus

1. **A quote that differs from the page only in whitespace, line breaks or letter case** must still verify. Test in Task 5.
2. **A numeric HTML entity outside Unicode** (`&#99999999;`) is left as is, never a crash. Test in Task 4.
3. **A CDX answer with no snapshots** (`""` or `[]`) gives an empty list, not an exception. Test in Task 3.
4. **A response served by a fallback model** that has no entry in the price table is still charged, at Opus 5.5 prices. Test in Task 5.
5. **A 404 from Wayback** is cached and not retried, so a run doesn't hammer the archive. Test in Task 2.

## File Structure

```
pipelines/
  fetch/cache.ts, fetch/http.ts            disk cache; PoliteFetcher (rate limit, retry, cache)
  wayback/wayback.ts                       CDX URL, parse, quarterly sample, snapshot/archive URLs
  text/text.ts                             htmlToText, decodeEntities, looksBlank, normalizeForMatch
  extract/schema.ts                        zod schema for one page's extracted facts
  extract/verify.ts                        drop values whose quote isn't on the page
  extract/facts.ts                         extracted → card-state fragments; flatten for scoring
  extract/budget.ts                        spending cap from response usage
  extract/claude.ts                        ClaudeExtractor (beta.messages.parse)
  eval/accuracy.ts                         per-case scoring, summary, threshold
scripts/snapshot.ts                        list quarterly snapshots / print a snapshot's text
scripts/eval-accuracy.ts                   run the accuracy set live
eval/accuracy-set.json                     hand-verified cases (URLs + expected values only)
```

---

### Task 1: Format fixes (unknown ratio, partial alliance lists)

**Files:**
- Modify: `schema/v0/transfer.state.schema.json`, `schema/v0/alliance.state.schema.json`
- Modify: `src/routes.ts`, `src/routes.test.ts`, `src/schema.test.ts`, `src/test-fixtures.ts`
- Modify: `data/global/alliances/star-alliance.json`, `data/us/transfers/chase-ur/united-mileageplus.json`
- Modify: `docs/superpowers/specs/2026-11-29-open-points-v1-design.md`, `IMPLEMENTATION_PLAN.md`

**Interfaces:**
- Consumes: Plan 1's `TransferState`, `convert`, `allianceState`
- Produces:
  - `TransferState.ratio: { from: number; to: number } | null`
  - `convert(points: number, hops: Hop[]): number | null` (null when any hop's ratio is unknown)
  - alliance state field `members_complete: boolean`
  - `allianceState(members: string[], complete?: boolean)`

- [ ] **Step 1: Write the failing tests**

Append to `src/routes.test.ts`:

```ts
test("convert is unknown when any hop's ratio is unknown", () => {
  const known = hop(transferState("a", "b"));
  const unknown = hop(transferState("b", "c", { ratio: null }));
  assert.equal(convert(1000, [known, unknown]), null);
});

test("routes still lists a transfer whose ratio is unknown", () => {
  const world = smallWorld();
  tl(world, "us/transfers/test-points/xa-miles").initial.state.ratio = null;
  assert.equal(routes(load(world), POINTS, "global/carriers/xa").length, 2);
});
```

Append to `src/schema.test.ts`:

```ts
test("an unknown transfer ratio is null", () => {
  const state = transferState("us/programs/test-points", "global/programs/xa-miles", { ratio: null });
  assert.deepEqual(validator.validateState("transfer", state), []);
});

test("an alliance must say whether its member list is complete", () => {
  const world = smallWorld();
  delete tl(world, "global/alliances/test-alliance").initial.state.members_complete;
  assertRejected("alliance", world["global/alliances/test-alliance"]);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail)"`
Expected: 3 failing tests. The two schema tests fail because the schemas don't allow these yet. The convert test fails on a `TypeError` reading `null.from`. "routes still lists a transfer whose ratio is unknown" already passes; it guards the behavior through the type change.

- [ ] **Step 3: Implement**

In `schema/v0/transfer.state.schema.json`, replace the `"ratio"` property with:

```json
    "ratio": {
      "anyOf": [
        {
          "type": "object",
          "required": ["from", "to"],
          "properties": { "from": { "type": "integer", "minimum": 1 }, "to": { "type": "integer", "minimum": 1 } },
          "additionalProperties": false
        },
        { "type": "null" }
      ]
    },
```

In `schema/v0/alliance.state.schema.json`, set `"required": ["name", "members", "members_complete"]` and add to `properties`:

```json
    "members_complete": { "type": "boolean" },
```

In `src/routes.ts`:
- Change `ratio: { from: number; to: number };` in `TransferState` to `ratio: { from: number; to: number } | null;`.
- Replace `convert` with:

```ts
export function convert(points: number, hops: Hop[]): number | null {
  let amount = points;
  for (const hop of hops) {
    if (hop.ratio === null) return null;
    if (typeof hop.minimum === "number" && amount < hop.minimum) return 0;
    if (typeof hop.increment === "number") amount = Math.floor(amount / hop.increment) * hop.increment;
    const base = Math.floor(amount / hop.ratio.from) * hop.ratio.to;
    const bonus =
      hop.block_bonus !== null && typeof hop.block_bonus === "object"
        ? Math.floor(amount / hop.block_bonus.every) * hop.block_bonus.bonus
        : 0;
    amount = base + bonus;
  }
  return amount;
}
```

In `src/test-fixtures.ts`, replace `allianceState` with:

```ts
export function allianceState(members: string[], complete = true) {
  return {
    name: { en: "Test Alliance" },
    members: Object.fromEntries(members.map((slug) => [slug, true])),
    members_complete: complete,
  };
}
```

Data:
- In `data/global/alliances/star-alliance.json`, add `"members_complete": false` to `initial.state`.
- In `data/us/transfers/chase-ur/united-mileageplus.json`, set `"ratio": null`. No cited Chase page states the United ratio (Plan 1 ruling).

Spec, §4.4:
- In the transfer list, change ``- `ratio`: `{ "from": <int>, "to": <int> }` `` to ``- `ratio`: `{ "from": <int>, "to": <int> }`, or `null` if unknown``.
- Change the alliance line to: ``**alliance:** `name`, `members` keyed by carrier slug (`"nh": true`), and `members_complete` (`false` while the list is known to be partial). Joining an alliance is an `add` operation; leaving is a `remove`.``

`IMPLEMENTATION_PLAN.md`: replace the `## Stage 2: Fetch + backfill` block with two stages:

```markdown
## Stage 2a: Extraction
**Goal**: Format fixes, fetch layer, Wayback, page text, Claude extractor, accuracy set and runner.
**Success Criteria**: All tests pass; `npm run eval:accuracy` meets precision ≥ 0.98 and recall ≥ 0.80 on the hand-verified set.
**Tests**: fetch, wayback, text, verify, facts, budget, extractor (stubbed client), accuracy scoring. Details in `docs/superpowers/plans/2026-11-29-open-points-extraction.md`.
**Status**: In Progress

## Stage 2b: Backfill
**Goal**: Bisect, leads, CFPB agreements, timeline assembly, backfill CLI, PRs.
**Success Criteria**: Flagship cards reproduce known histories (e.g. Sapphire Reserve $450 → $550 → $795).
**Tests**: bisect, assembly, dry-run PRs.
**Status**: Not Started
```

- [ ] **Step 4: Run everything**

Run: `npm run format && npm test 2>&1 | grep -E "^ℹ (pass|fail)" && npm run typecheck && npm run validate`
Expected: all tests pass, typecheck is silent, `All data is valid.`

If typecheck reports `convert(...)` used as a number somewhere, handle `null` there by printing `unknown` rather than casting.

- [ ] **Step 5: Commit**

```bash
git add schema src data docs IMPLEMENTATION_PLAN.md
git commit -m "fix: allow an unknown transfer ratio and mark partial alliance lists

Plan 1 review: 'null means unknown' had two exceptions. A ratio had to be
a number even when no source states it, and a three-member Star Alliance
list read as the full membership.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Disk cache and polite fetcher

**Files:**
- Create: `pipelines/fetch/cache.ts`, `pipelines/fetch/http.ts`
- Test: `pipelines/fetch/http.test.ts`
- Modify: `package.json` (test glob, dependencies), `tsconfig.json` (include)

**Interfaces:**
- Produces:
  - `interface CachedResponse { url: string; status: number; fetchedAt: string; body: string }`
  - `class DiskCache { constructor(dir: string); get(url: string): CachedResponse | null; set(entry: CachedResponse): void }`
  - `type FetchLike = (url: string, init: { headers: Record<string, string> }) => Promise<{ status: number; text(): Promise<string> }>`
  - `interface Fetcher { get(url: string): Promise<CachedResponse> }`
  - `class PoliteFetcher implements Fetcher` with options `{ cache, fetch?, minIntervalMs? = 2000, maxRetries? = 3, sleep?, now? }`
  - `USER_AGENT: string`

- [ ] **Step 1: Wire the test glob and dependencies**

In `package.json`:
- Set `"test"` to `node --import tsx --test \"src/**/*.test.ts\" \"pipelines/**/*.test.ts\"`.
- Add `"snapshot": "tsx scripts/snapshot.ts"` and `"eval:accuracy": "tsx scripts/eval-accuracy.ts"` to `scripts`.

In `tsconfig.json`, set `"include": ["src/**/*.ts", "scripts/**/*.ts", "pipelines/**/*.ts"]`.

Run: `npm install --save-dev @anthropic-ai/sdk@1.14.0 zod@4.6.7`

- [ ] **Step 2: Write the failing tests**

`pipelines/fetch/http.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DiskCache } from "./cache.js";
import { PoliteFetcher, USER_AGENT, type FetchLike } from "./http.js";

function harness(statuses: number[], minIntervalMs = 2000, maxRetries = 3) {
  let clock = 0;
  const sleeps: number[] = [];
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const queue = [...statuses];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, headers: init.headers });
    const status = queue.shift() ?? 200;
    return { status, text: async () => `body ${status} for ${url}` };
  };
  const cache = new DiskCache(mkdtempSync(join(tmpdir(), "op-cache-")));
  const fetcher = new PoliteFetcher({
    cache,
    fetch,
    minIntervalMs,
    maxRetries,
    now: () => clock,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
  });
  return { fetcher, cache, sleeps, calls };
}

test("a cached URL is returned without a network request", async () => {
  const { fetcher, cache, calls } = harness([]);
  cache.set({ url: "https://a.test/x", status: 200, fetchedAt: "2026-01-01T00:00:00.000Z", body: "cached" });
  assert.equal((await fetcher.get("https://a.test/x")).body, "cached");
  assert.equal(calls.length, 0);
});

test("a successful response is cached for the next run", async () => {
  const { fetcher, cache } = harness([200]);
  await fetcher.get("https://a.test/x");
  assert.equal(cache.get("https://a.test/x")?.body, "body 200 for https://a.test/x");
});

test("requests send the open-points user agent", async () => {
  const { fetcher, calls } = harness([200]);
  await fetcher.get("https://a.test/x");
  assert.equal(calls[0].headers["user-agent"], USER_AGENT);
});

test("requests to the same host wait the minimum interval", async () => {
  const { fetcher, sleeps } = harness([200, 200]);
  await fetcher.get("https://a.test/1");
  await fetcher.get("https://a.test/2");
  assert.deepEqual(sleeps, [2000]);
});

test("requests to different hosts are not delayed", async () => {
  const { fetcher, sleeps } = harness([200, 200]);
  await fetcher.get("https://a.test/1");
  await fetcher.get("https://b.test/1");
  assert.deepEqual(sleeps, []);
});

test("a 429 is retried with backoff and then succeeds", async () => {
  const { fetcher, sleeps, calls } = harness([429, 200]);
  const response = await fetcher.get("https://a.test/x");
  assert.equal(response.status, 200);
  assert.equal(calls.length, 2);
  assert.deepEqual(sleeps, [4000]);
});

test("after the last retry the error is returned and not cached", async () => {
  const { fetcher, cache } = harness([503, 503], 2000, 1);
  assert.equal((await fetcher.get("https://a.test/x")).status, 503);
  assert.equal(cache.get("https://a.test/x"), null);
});

test("a 404 is cached and not retried", async () => {
  const { fetcher, cache, calls } = harness([404]);
  assert.equal((await fetcher.get("https://a.test/gone")).status, 404);
  assert.equal(calls.length, 1);
  assert.equal(cache.get("https://a.test/gone")?.status, 404);
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `node --import tsx --test pipelines/fetch/http.test.ts 2>&1 | grep -m1 ERR_MODULE_NOT_FOUND`
Expected: `Cannot find module …/pipelines/fetch/cache.js`

- [ ] **Step 4: Implement**

`pipelines/fetch/cache.ts`:

```ts
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface CachedResponse {
  url: string;
  status: number;
  fetchedAt: string;
  body: string;
}

export class DiskCache {
  constructor(private readonly dir: string) {}

  private pathFor(url: string): string {
    return join(this.dir, `${createHash("sha256").update(url).digest("hex")}.json`);
  }

  get(url: string): CachedResponse | null {
    const path = this.pathFor(url);
    return existsSync(path) ? (JSON.parse(readFileSync(path, "utf-8")) as CachedResponse) : null;
  }

  set(entry: CachedResponse): void {
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(this.pathFor(entry.url), JSON.stringify(entry));
  }
}
```

`pipelines/fetch/http.ts`:

```ts
import type { CachedResponse, DiskCache } from "./cache.js";

export type FetchLike = (
  url: string,
  init: { headers: Record<string, string> },
) => Promise<{ status: number; text(): Promise<string> }>;

export interface Fetcher {
  get(url: string): Promise<CachedResponse>;
}

export const USER_AGENT = "open-points-backfill/0 (+https://github.com/momentmaker/open-points)";
const DEFINITIVE_STATUSES = new Set([200, 404, 410]);

export interface PoliteFetcherOptions {
  cache: DiskCache;
  fetch?: FetchLike;
  minIntervalMs?: number;
  maxRetries?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export class PoliteFetcher implements Fetcher {
  private readonly lastRequestAt = new Map<string, number>();
  private readonly fetchFn: FetchLike;
  private readonly minIntervalMs: number;
  private readonly maxRetries: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;

  constructor(private readonly opts: PoliteFetcherOptions) {
    this.fetchFn = opts.fetch ?? ((url, init) => fetch(url, init));
    this.minIntervalMs = opts.minIntervalMs ?? 2000;
    this.maxRetries = opts.maxRetries ?? 3;
    this.sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = opts.now ?? (() => Date.now());
  }

  async get(url: string): Promise<CachedResponse> {
    const cached = this.opts.cache.get(url);
    if (cached) return cached;
    const host = new URL(url).host;
    for (let attempt = 0; ; attempt += 1) {
      await this.waitForTurn(host);
      const response = await this.fetchFn(url, { headers: { "user-agent": USER_AGENT } });
      const retryable = response.status === 429 || response.status >= 500;
      if (retryable && attempt < this.maxRetries) {
        await this.sleep(this.minIntervalMs * 2 ** (attempt + 1));
        continue;
      }
      const entry: CachedResponse = {
        url,
        status: response.status,
        fetchedAt: new Date(this.now()).toISOString(),
        body: await response.text(),
      };
      if (DEFINITIVE_STATUSES.has(response.status)) this.opts.cache.set(entry);
      return entry;
    }
  }

  private async waitForTurn(host: string): Promise<void> {
    const last = this.lastRequestAt.get(host);
    if (last !== undefined) {
      const wait = last + this.minIntervalMs - this.now();
      if (wait > 0) await this.sleep(wait);
    }
    this.lastRequestAt.set(host, this.now());
  }
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail)" && npm run typecheck`
Expected: all pass, typecheck silent

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json tsconfig.json pipelines/fetch
git commit -m "feat: add a cached, rate-limited fetcher for backfill sources

Backfill reads hundreds of archived pages. Caching means each page is
fetched once, and per-host spacing plus backoff keeps us a polite client
of the Wayback Machine and issuer sites.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Wayback snapshots

**Files:**
- Create: `pipelines/wayback/wayback.ts`
- Test: `pipelines/wayback/wayback.test.ts`

**Interfaces:**
- Consumes: `Fetcher` (Task 2)
- Produces:
  - `interface Snapshot { timestamp: string; original: string; digest: string }`
  - `cdxUrl(pageUrl: string): string`
  - `parseCdx(body: string): Snapshot[]` (sorted by timestamp)
  - `quarterlySample(snapshots: Snapshot[]): Snapshot[]`
  - `snapshotUrl(s: Pick<Snapshot, "timestamp" | "original">): string` (raw page, `id_`)
  - `archiveUrl(s: Pick<Snapshot, "timestamp" | "original">): string` (human-viewable)
  - `snapshotDate(s: Pick<Snapshot, "timestamp">): string` (YYYY-MM-DD)
  - `listSnapshots(fetcher: Fetcher, pageUrl: string): Promise<Snapshot[]>` (throws on non-200)

- [ ] **Step 1: Write the failing tests**

`pipelines/wayback/wayback.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { archiveUrl, cdxUrl, listSnapshots, parseCdx, quarterlySample, snapshotDate, snapshotUrl } from "./wayback.js";

const PAGE = "https://creditcards.chase.com/rewards-credit-cards/sapphire/reserve";
const CDX = JSON.stringify([
  ["timestamp", "original", "statuscode", "digest"],
  ["20170302120000", PAGE, "200", "B"],
  ["20160901080000", PAGE, "200", "A"],
  ["20170115000000", PAGE, "200", "C"],
  ["20170420000000", PAGE, "200", "D"],
]);

test("cdxUrl asks for de-duplicated 200 snapshots as JSON", () => {
  const url = new URL(cdxUrl(PAGE));
  assert.equal(url.origin + url.pathname, "https://web.archive.org/cdx/search/cdx");
  assert.equal(url.searchParams.get("url"), PAGE);
  assert.equal(url.searchParams.get("output"), "json");
  assert.equal(url.searchParams.get("filter"), "statuscode:200");
  assert.equal(url.searchParams.get("collapse"), "digest");
});

test("parseCdx reads rows by header name and sorts by time", () => {
  assert.deepEqual(
    parseCdx(CDX).map((s) => s.digest),
    ["A", "C", "B", "D"],
  );
});

test("an empty CDX answer is an empty list", () => {
  assert.deepEqual(parseCdx(""), []);
  assert.deepEqual(parseCdx("[]"), []);
});

test("quarterlySample keeps the first snapshot of each quarter", () => {
  assert.deepEqual(
    quarterlySample(parseCdx(CDX)).map((s) => s.digest),
    ["A", "C", "D"],
  );
});

test("snapshot URLs point at the raw page and the viewer page", () => {
  const s = { timestamp: "20200112093000", original: PAGE };
  assert.equal(snapshotUrl(s), `https://web.archive.org/web/20200112093000id_/${PAGE}`);
  assert.equal(archiveUrl(s), `https://web.archive.org/web/20200112093000/${PAGE}`);
  assert.equal(snapshotDate(s), "2020-01-12");
});

test("listSnapshots fails loudly when the CDX query fails", async () => {
  const fetcher = { get: async (url: string) => ({ url, status: 503, fetchedAt: "", body: "" }) };
  await assert.rejects(listSnapshots(fetcher, PAGE), /CDX query failed \(503\)/);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --import tsx --test pipelines/wayback/wayback.test.ts 2>&1 | grep -m1 ERR_MODULE_NOT_FOUND`
Expected: `Cannot find module …/pipelines/wayback/wayback.js`

- [ ] **Step 3: Implement**

`pipelines/wayback/wayback.ts`:

```ts
import type { Fetcher } from "../fetch/http.js";

export interface Snapshot {
  timestamp: string;
  original: string;
  digest: string;
}

type Located = Pick<Snapshot, "timestamp" | "original">;

export function cdxUrl(pageUrl: string): string {
  const params = new URLSearchParams({
    url: pageUrl,
    output: "json",
    fl: "timestamp,original,statuscode,digest",
    filter: "statuscode:200",
    collapse: "digest",
  });
  return `https://web.archive.org/cdx/search/cdx?${params}`;
}

export function parseCdx(body: string): Snapshot[] {
  if (body.trim() === "") return [];
  const rows = JSON.parse(body) as string[][];
  if (rows.length === 0) return [];
  const [header, ...data] = rows;
  const column = (name: string): number => {
    const index = header.indexOf(name);
    if (index === -1) throw new Error(`CDX response has no "${name}" column`);
    return index;
  };
  const t = column("timestamp");
  const o = column("original");
  const d = column("digest");
  return data
    .map((row) => ({ timestamp: row[t], original: row[o], digest: row[d] }))
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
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

export async function listSnapshots(fetcher: Fetcher, pageUrl: string): Promise<Snapshot[]> {
  const response = await fetcher.get(cdxUrl(pageUrl));
  if (response.status !== 200) throw new Error(`CDX query failed (${response.status}) for ${pageUrl}`);
  return parseCdx(response.body);
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail)" && npm run typecheck`
Expected: all pass

- [ ] **Step 5: Commit**

```bash
git add pipelines/wayback
git commit -m "feat: list and sample Wayback snapshots of a card page

Quarterly samples are the backbone of the backfill: one archived view
of each card page per quarter, de-duplicated by content digest.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Page text and the snapshot CLI

**Files:**
- Create: `pipelines/text/text.ts`, `scripts/snapshot.ts`
- Test: `pipelines/text/text.test.ts`

**Interfaces:**
- Consumes: `PoliteFetcher`, `DiskCache` (Task 2); `listSnapshots`, `quarterlySample`, `snapshotUrl`, `snapshotDate` (Task 3)
- Produces:
  - `decodeEntities(text: string): string`
  - `htmlToText(html: string): string`
  - `BLANK_THRESHOLD = 400`, `looksBlank(text: string): boolean`
  - `normalizeForMatch(text: string): string`
  - CLI: `npm run snapshot -- list <page-url>` and `npm run snapshot -- text <page-url> <timestamp>`

- [ ] **Step 1: Write the failing tests**

`pipelines/text/text.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeEntities, htmlToText, looksBlank, normalizeForMatch } from "./text.js";

test("scripts, styles and comments are removed", () => {
  const html = "<p>Fee</p><script>var x = '$1';</script><style>p{}</style><!-- $2 --><p>$795</p>";
  assert.equal(htmlToText(html), "Fee\n$795");
});

test("block elements become line breaks and inline tags join text", () => {
  assert.equal(htmlToText("<div>Earn <b>3X</b> points</div><div>on dining</div>"), "Earn 3X points\non dining");
});

test("named and numeric entities are decoded", () => {
  assert.equal(decodeEntities("AT&amp;T &#36;95 &#x24;5 &rsquo;s&nbsp;fee"), "AT&T $95 $5 ’s fee");
});

test("an entity outside Unicode is left as written", () => {
  assert.equal(decodeEntities("x &#99999999; y"), "x &#99999999; y");
});

test("a page with almost no text looks blank", () => {
  assert.equal(looksBlank(htmlToText("<div id='root'></div><script>app()</script>")), true);
  assert.equal(looksBlank("x".repeat(400)), false);
});

test("normalizeForMatch ignores whitespace and case differences", () => {
  assert.equal(normalizeForMatch("  $795\n Annual FEE "), "$795 annual fee");
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --import tsx --test pipelines/text/text.test.ts 2>&1 | grep -m1 ERR_MODULE_NOT_FOUND`
Expected: `Cannot find module …/pipelines/text/text.js`

- [ ] **Step 3: Implement**

`pipelines/text/text.ts`:

```ts
const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  ndash: "–",
  mdash: "—",
  reg: "®",
  trade: "™",
  copy: "©",
  hellip: "…",
};

const MAX_CODE_POINT = 0x10ffff;
const DROPPED_ELEMENTS = /<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi;
const BLOCK_BREAKS = /<\/(p|div|li|h[1-6]|tr|section|article|header|footer|ul|ol|table)>|<br\s*\/?>/gi;

export const BLANK_THRESHOLD = 400;

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    if (code.startsWith("#")) {
      const value = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(value) && value <= MAX_CODE_POINT ? String.fromCodePoint(value) : match;
    }
    return NAMED_ENTITIES[code.toLowerCase()] ?? match;
  });
}

export function htmlToText(html: string): string {
  const withoutMarkup = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(DROPPED_ELEMENTS, " ")
    .replace(BLOCK_BREAKS, "\n")
    .replace(/<[^>]+>/g, " ");
  return decodeEntities(withoutMarkup)
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length > 0)
    .join("\n");
}

export function looksBlank(text: string): boolean {
  return text.length < BLANK_THRESHOLD;
}

export function normalizeForMatch(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}
```

`scripts/snapshot.ts`:

```ts
import { join } from "node:path";
import { DiskCache } from "../pipelines/fetch/cache.js";
import { PoliteFetcher } from "../pipelines/fetch/http.js";
import { htmlToText, looksBlank } from "../pipelines/text/text.js";
import { listSnapshots, quarterlySample, snapshotDate, snapshotUrl } from "../pipelines/wayback/wayback.js";

const [command, pageUrl, timestamp] = process.argv.slice(2);
const fetcher = new PoliteFetcher({ cache: new DiskCache(join(import.meta.dirname, "..", ".cache", "fetch")) });

if (command === "list" && pageUrl) {
  for (const s of quarterlySample(await listSnapshots(fetcher, pageUrl))) console.log(`${s.timestamp}  ${snapshotDate(s)}`);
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
  console.error("Usage:\n  npm run snapshot -- list <page-url>\n  npm run snapshot -- text <page-url> <timestamp>");
  process.exit(1);
}
```

- [ ] **Step 4: Run the tests and a live smoke check**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail)" && npm run typecheck`
Expected: all pass

Run: `npm run -s snapshot -- list https://creditcards.chase.com/rewards-credit-cards/sapphire/reserve | head -5`
Expected: lines like `2016xxxxxxxxxx  2016-xx-xx`. If the Wayback Machine is unreachable, record that in the ledger and continue. The unit tests are the gate.

- [ ] **Step 5: Commit**

```bash
git add pipelines/text scripts/snapshot.ts
git commit -m "feat: turn archived card pages into plain text

Extraction and quote checks work on text, not HTML. The snapshot CLI
lets a person read exactly what the extractor will see.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Extraction schema, quote verification, facts and budget

**Files:**
- Create: `pipelines/extract/schema.ts`, `pipelines/extract/verify.ts`, `pipelines/extract/facts.ts`, `pipelines/extract/budget.ts`, `pipelines/extract/fixtures.ts`
- Test: `pipelines/extract/verify.test.ts`, `pipelines/extract/facts.test.ts`, `pipelines/extract/budget.test.ts`

**Interfaces:**
- Consumes: `normalizeForMatch` (Task 4)
- Produces:
  - `extractedCardSchema(categories: [string, ...string[]])` (zod object) and `type ExtractedCard`
  - `verifyQuotes(extracted: ExtractedCard, pageText: string): { extracted: ExtractedCard; dropped: string[] }`
  - `type CardFacts` and `toCardFacts(e: ExtractedCard, programId: string): CardFacts`
  - `earnKey(category: string, channel: string): string`
  - `flattenFacts(f: CardFacts): Record<string, string | number>`
  - `PRICES_USD_PER_MTOK`, `class BudgetExceededError`, `class Budget { constructor(maxUsd: number); spent: number; charge(model, usage): number; ensureRoom(): void }`

- [ ] **Step 1: Write the schema**

The schema is consumed by the tests, so it comes first. `pipelines/extract/schema.ts`:

```ts
import { z } from "zod";

const quote = z.string().nullable().describe("The exact text from the page that states this value, or null if the page does not state it");

export function extractedCardSchema(categories: [string, ...string[]]) {
  return z.object({
    is_card_page: z.boolean().describe("True if the page describes this card's terms"),
    name: z.object({ value: z.string().nullable(), quote }),
    network: z.object({ value: z.enum(["visa", "mastercard", "amex", "discover", "jcb", "diners"]).nullable(), quote }),
    annual_fee: z.object({
      value: z
        .object({
          amount_minor: z.number().int().describe("Fee in minor units: $95 is 9500; ¥11,000 is 11000"),
          currency: z.string().describe("ISO 4217 code, e.g. USD"),
          first_year_waived: z.boolean(),
        })
        .nullable(),
      quote,
    }),
    fx_fee_bps: z.object({
      value: z.number().int().nullable().describe("Foreign transaction fee in basis points: 3% is 300; none is 0"),
      quote,
    }),
    earn: z.array(
      z.object({
        label: z.string().describe("The page's wording for this rate"),
        category: z.enum(categories),
        points: z.number().describe("Points earned per `per_amount_minor` of spend"),
        per_amount_minor: z.number().int().describe("Spend that earns `points`, in minor units: per $1 is 100"),
        currency: z.string(),
        channel: z.enum(["direct", "portal", "any"]).describe("portal = only when booked through the issuer's travel site"),
        rotating: z.boolean(),
        auto_top_category: z.boolean(),
        quote: z.string(),
      }),
    ),
    public_offer: z.object({
      value: z
        .object({
          points: z.number().int(),
          spend_minor: z.number().int(),
          currency: z.string(),
          months: z.number().int(),
        })
        .nullable(),
      quote,
    }),
  });
}

export type ExtractedCard = z.infer<ReturnType<typeof extractedCardSchema>>;
```

- [ ] **Step 2: Write the failing tests**

`pipelines/extract/fixtures.ts` (test data shared by several test files; it holds no tests itself):

```ts
import type { ExtractedCard } from "./schema.js";

export function sampleExtraction(): ExtractedCard {
  return {
    is_card_page: true,
    name: { value: "Chase Sapphire Reserve", quote: "Chase Sapphire Reserve" },
    network: { value: "visa", quote: "Visa Infinite" },
    annual_fee: { value: { amount_minor: 55000, currency: "USD", first_year_waived: false }, quote: "$550 Annual Fee" },
    fx_fee_bps: { value: 0, quote: "no foreign transaction fees" },
    earn: [
      {
        label: "3X points on dining",
        category: "dining",
        points: 3,
        per_amount_minor: 100,
        currency: "USD",
        channel: "any",
        rotating: false,
        auto_top_category: false,
        quote: "3X points on dining",
      },
    ],
    public_offer: { value: { points: 50000, spend_minor: 400000, currency: "USD", months: 3 }, quote: "Earn 50,000 bonus points" },
  };
}
```

`pipelines/extract/verify.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { sampleExtraction } from "./fixtures.js";
import { verifyQuotes } from "./verify.js";

const PAGE = [
  "Chase Sapphire Reserve",
  "Visa   Infinite card",
  "$550\nANNUAL FEE",
  "There are no foreign transaction fees.",
  "Earn 3X points on dining",
  "Earn 50,000 bonus points after you spend $4,000",
].join("\n");

test("values whose quotes are on the page are kept", () => {
  const { extracted, dropped } = verifyQuotes(sampleExtraction(), PAGE);
  assert.deepEqual(dropped, []);
  assert.equal(extracted.annual_fee.value?.amount_minor, 55000);
});

test("a quote that differs only in whitespace, line breaks or case still matches", () => {
  const { dropped } = verifyQuotes(sampleExtraction(), PAGE);
  assert.equal(dropped.includes("annual_fee"), false);
  assert.equal(dropped.includes("network"), false);
});

test("a value whose quote is not on the page is dropped to unknown", () => {
  const extraction = sampleExtraction();
  extraction.annual_fee.quote = "$450 Annual Fee";
  const { extracted, dropped } = verifyQuotes(extraction, PAGE);
  assert.equal(extracted.annual_fee.value, null);
  assert.deepEqual(dropped, ["annual_fee"]);
});

test("a value with no quote is dropped to unknown", () => {
  const extraction = sampleExtraction();
  extraction.fx_fee_bps.quote = null;
  assert.equal(verifyQuotes(extraction, PAGE).extracted.fx_fee_bps.value, null);
});

test("an earn rate whose quote is missing is removed", () => {
  const extraction = sampleExtraction();
  extraction.earn[0].quote = "5X points on dining";
  const { extracted, dropped } = verifyQuotes(extraction, PAGE);
  assert.deepEqual(extracted.earn, []);
  assert.deepEqual(dropped, ["earn:3X points on dining"]);
});
```

`pipelines/extract/facts.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { earnKey, flattenFacts, toCardFacts } from "./facts.js";
import { sampleExtraction } from "./fixtures.js";

const PROGRAM = "us/programs/chase-ur";

test("extracted values become card-state fragments in the dataset's shape", () => {
  const facts = toCardFacts(sampleExtraction(), PROGRAM);
  assert.deepEqual(facts.annual_fee, {
    amount: 55000,
    currency: "USD",
    tax_included: null,
    first_year_waived: false,
    waiver_condition: null,
  });
  assert.deepEqual(facts.earn?.dining, {
    label: "3X points on dining",
    category: "dining",
    points: 3,
    per: { amount: 100, currency: "USD" },
    rounding: null,
    cap: null,
    channel: "any",
    rotating: false,
    auto_top_category: false,
  });
  assert.deepEqual(facts.offers?.public.tiers[0].rewards, [{ type: "points", points: 50000, program: PROGRAM }]);
});

test("unknown values are left out rather than written as null", () => {
  const extraction = sampleExtraction();
  extraction.fx_fee_bps.value = null;
  extraction.earn = [];
  const facts = toCardFacts(extraction, PROGRAM);
  assert.equal("fx_fee_bps" in facts, false);
  assert.equal("earn" in facts, false);
});

test("portal-only rates get their own key", () => {
  assert.equal(earnKey("travel", "portal"), "travel-portal");
  assert.equal(earnKey("travel", "any"), "travel");
});

test("flattenFacts produces comparable scalar values", () => {
  assert.deepEqual(flattenFacts(toCardFacts(sampleExtraction(), PROGRAM)), {
    name: "Chase Sapphire Reserve",
    network: "visa",
    "annual_fee.amount": 55000,
    fx_fee_bps: 0,
    "earn.dining": 3,
    "offer.public.points": 50000,
    "offer.public.spend": 400000,
    "offer.public.months": 3,
  });
});
```

`pipelines/extract/budget.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { Budget, BudgetExceededError } from "./budget.js";

test("cost follows token usage at the model's price", () => {
  const budget = new Budget(10);
  const cost = budget.charge("claude-opus-5-5", { input_tokens: 1_000_000, output_tokens: 100_000 });
  assert.equal(cost, 4 + 2);
  assert.equal(budget.spent, 6);
});

test("cache reads and writes are priced at their multiples", () => {
  const budget = new Budget(10);
  const cost = budget.charge("claude-opus-5-5", {
    input_tokens: 0,
    output_tokens: 0,
    cache_creation_input_tokens: 1_000_000,
    cache_read_input_tokens: 1_000_000,
  });
  assert.equal(Number(cost.toFixed(6)), 5.4);
});

test("a fallback model missing from the price table is charged at Opus 5.5 prices", () => {
  const budget = new Budget(10);
  assert.equal(budget.charge("claude-some-fallback", { input_tokens: 1_000_000, output_tokens: 0 }), 4);
});

test("ensureRoom stops work once the cap is reached", () => {
  const budget = new Budget(1);
  budget.ensureRoom();
  budget.charge("claude-opus-5-5", { input_tokens: 250_000, output_tokens: 0 });
  assert.throws(() => budget.ensureRoom(), BudgetExceededError);
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `npm test 2>&1 | grep -E "ERR_MODULE_NOT_FOUND\]" | sed 's#.*Cannot#Cannot#' | sort -u`
Expected: `Cannot find module` for `verify.js`, `facts.js` and `budget.js`

- [ ] **Step 4: Implement**

`pipelines/extract/verify.ts`:

```ts
import { normalizeForMatch } from "../text/text.js";
import type { ExtractedCard } from "./schema.js";

const QUOTED_FIELDS = ["name", "network", "annual_fee", "fx_fee_bps", "public_offer"] as const;

export function verifyQuotes(extracted: ExtractedCard, pageText: string): { extracted: ExtractedCard; dropped: string[] } {
  const page = normalizeForMatch(pageText);
  const onPage = (quote: string | null): boolean => quote !== null && quote.trim() !== "" && page.includes(normalizeForMatch(quote));
  const result = structuredClone(extracted);
  const dropped: string[] = [];

  for (const field of QUOTED_FIELDS) {
    const entry = result[field] as { value: unknown; quote: string | null };
    if (entry.value !== null && !onPage(entry.quote)) {
      entry.value = null;
      dropped.push(field);
    }
  }
  result.earn = result.earn.filter((rate) => {
    if (onPage(rate.quote)) return true;
    dropped.push(`earn:${rate.label}`);
    return false;
  });
  return { extracted: result, dropped };
}
```

`pipelines/extract/facts.ts`:

```ts
import type { ExtractedCard } from "./schema.js";

type Money = { amount: number; currency: string };

export interface EarnState {
  label: string;
  category: string;
  points: number;
  per: Money;
  rounding: null;
  cap: null;
  channel: string;
  rotating: boolean;
  auto_top_category: boolean;
}

export interface OfferState {
  tiers: { spend: Money; months: number; rewards: { type: "points"; points: number; program: string }[] }[];
  eligibility_text: null;
  via: null;
}

export interface CardFacts {
  name?: { en: string };
  network?: string;
  annual_fee?: { amount: number; currency: string; tax_included: null; first_year_waived: boolean; waiver_condition: null };
  fx_fee_bps?: number;
  earn?: Record<string, EarnState>;
  offers?: { public: OfferState };
}

export function earnKey(category: string, channel: string): string {
  return channel === "portal" ? `${category}-portal` : category;
}

export function toCardFacts(e: ExtractedCard, programId: string): CardFacts {
  const facts: CardFacts = {};
  if (e.name.value !== null) facts.name = { en: e.name.value };
  if (e.network.value !== null) facts.network = e.network.value;
  if (e.annual_fee.value !== null) {
    facts.annual_fee = {
      amount: e.annual_fee.value.amount_minor,
      currency: e.annual_fee.value.currency,
      tax_included: null,
      first_year_waived: e.annual_fee.value.first_year_waived,
      waiver_condition: null,
    };
  }
  if (e.fx_fee_bps.value !== null) facts.fx_fee_bps = e.fx_fee_bps.value;
  if (e.earn.length > 0) {
    const earn: Record<string, EarnState> = {};
    for (const rate of e.earn) {
      const key = earnKey(rate.category, rate.channel);
      if (key in earn) continue;
      earn[key] = {
        label: rate.label,
        category: rate.category,
        points: rate.points,
        per: { amount: rate.per_amount_minor, currency: rate.currency },
        rounding: null,
        cap: null,
        channel: rate.channel,
        rotating: rate.rotating,
        auto_top_category: rate.auto_top_category,
      };
    }
    facts.earn = earn;
  }
  if (e.public_offer.value !== null) {
    const offer = e.public_offer.value;
    facts.offers = {
      public: {
        tiers: [
          {
            spend: { amount: offer.spend_minor, currency: offer.currency },
            months: offer.months,
            rewards: [{ type: "points", points: offer.points, program: programId }],
          },
        ],
        eligibility_text: null,
        via: null,
      },
    };
  }
  return facts;
}

export function flattenFacts(f: CardFacts): Record<string, string | number> {
  const flat: Record<string, string | number> = {};
  if (f.name) flat.name = f.name.en;
  if (f.network) flat.network = f.network;
  if (f.annual_fee) flat["annual_fee.amount"] = f.annual_fee.amount;
  if (f.fx_fee_bps !== undefined) flat.fx_fee_bps = f.fx_fee_bps;
  for (const [key, rate] of Object.entries(f.earn ?? {})) flat[`earn.${key}`] = rate.points;
  const tier = f.offers?.public.tiers[0];
  if (tier) {
    flat["offer.public.points"] = tier.rewards[0].points;
    flat["offer.public.spend"] = tier.spend.amount;
    flat["offer.public.months"] = tier.months;
  }
  return flat;
}
```

`pipelines/extract/budget.ts`:

```ts
export const PRICES_USD_PER_MTOK: Readonly<Record<string, { input: number; output: number }>> = {
  "claude-opus-5-5": { input: 4, output: 20 },
};

const CACHE_WRITE_MULTIPLIER = 1.25;
const CACHE_READ_MULTIPLIER = 0.1;
const DEFAULT_PRICED_MODEL = "claude-opus-5-5";

export interface UsageLike {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}

export class BudgetExceededError extends Error {}

export class Budget {
  private spentUsd = 0;

  constructor(private readonly maxUsd: number) {}

  get spent(): number {
    return this.spentUsd;
  }

  charge(model: string, usage: UsageLike): number {
    const price = PRICES_USD_PER_MTOK[model] ?? PRICES_USD_PER_MTOK[DEFAULT_PRICED_MODEL];
    const inputTokens =
      usage.input_tokens +
      CACHE_WRITE_MULTIPLIER * (usage.cache_creation_input_tokens ?? 0) +
      CACHE_READ_MULTIPLIER * (usage.cache_read_input_tokens ?? 0);
    const cost = (inputTokens * price.input + usage.output_tokens * price.output) / 1_000_000;
    this.spentUsd += cost;
    return cost;
  }

  ensureRoom(): void {
    if (this.spentUsd >= this.maxUsd) {
      throw new BudgetExceededError(`Spending cap reached: $${this.spentUsd.toFixed(2)} of $${this.maxUsd.toFixed(2)}`);
    }
  }
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail)" && npm run typecheck`
Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add pipelines/extract
git commit -m "feat: verify extracted values against page quotes and cap spending

A value the model can't point to on the page becomes unknown instead of
entering the dataset. A dollar cap stops a live run before it costs more
than intended.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Claude extractor

**Files:**
- Create: `pipelines/extract/claude.ts`
- Test: `pipelines/extract/claude.test.ts`

**Interfaces:**
- Consumes: `extractedCardSchema`, `ExtractedCard` (Task 5); `verifyQuotes` (Task 5); `Budget` (Task 5)
- Produces:
  - `EXTRACTION_MODEL = "claude-opus-5-5"`
  - `interface ExtractionContext { cardName: string; pageUrl: string; snapshotDate: string; categories: [string, ...string[]] }`
  - `type ParseClient = Pick<Anthropic, "beta">`
  - `class ClaudeExtractor { constructor(client: ParseClient, budget: Budget); extract(pageText: string, ctx: ExtractionContext): Promise<{ extracted: ExtractedCard; dropped: string[] }> }`

- [ ] **Step 1: Write the failing tests**

`pipelines/extract/claude.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { Budget, BudgetExceededError } from "./budget.js";
import { ClaudeExtractor, EXTRACTION_MODEL, type ExtractionContext, type ParseClient } from "./claude.js";
import { sampleExtraction } from "./fixtures.js";

const CTX: ExtractionContext = {
  cardName: "Chase Sapphire Reserve",
  pageUrl: "https://creditcards.chase.com/rewards-credit-cards/sapphire/reserve",
  snapshotDate: "2020-01-12",
  categories: ["dining", "travel", "other"],
};

const PAGE = "Chase Sapphire Reserve. Visa Infinite. $550 Annual Fee. no foreign transaction fees. 3X points on dining. Earn 50,000 bonus points";

function stubClient(response: Record<string, unknown>) {
  const requests: Record<string, unknown>[] = [];
  const client = {
    beta: {
      messages: {
        parse: async (params: Record<string, unknown>) => {
          requests.push(params);
          return response;
        },
      },
    },
  } as unknown as ParseClient;
  return { client, requests };
}

const OK = {
  model: EXTRACTION_MODEL,
  stop_reason: "end_turn",
  usage: { input_tokens: 10_000, output_tokens: 1_000 },
  parsed_output: sampleExtraction(),
};

test("the request uses Opus 5.5, medium effort and server-side fallbacks", async () => {
  const { client, requests } = stubClient(OK);
  await new ClaudeExtractor(client, new Budget(5)).extract(PAGE, CTX);
  const params = requests[0];
  assert.equal(params.model, EXTRACTION_MODEL);
  assert.equal(params.fallbacks, "default");
  assert.deepEqual(params.betas, ["server-side-fallback-2026-07-01"]);
  assert.equal((params.output_config as { effort: string }).effort, "medium");
});

test("the page text and context reach the model", async () => {
  const { client, requests } = stubClient(OK);
  await new ClaudeExtractor(client, new Budget(5)).extract(PAGE, CTX);
  const content = JSON.stringify(requests[0].messages);
  assert.match(content, /Archived on: 2020-01-12/);
  assert.match(content, /\$550 Annual Fee/);
});

test("extracted values are quote-verified and the call is charged", async () => {
  const response = { ...OK, parsed_output: { ...sampleExtraction(), fx_fee_bps: { value: 300, quote: "3% foreign fee" } } };
  const { client } = stubClient(response);
  const budget = new Budget(5);
  const { extracted, dropped } = await new ClaudeExtractor(client, budget).extract(PAGE, CTX);
  assert.equal(extracted.fx_fee_bps.value, null);
  assert.deepEqual(dropped, ["fx_fee_bps"]);
  assert.ok(budget.spent > 0);
});

test("a refusal is an error, not an empty extraction", async () => {
  const { client } = stubClient({ ...OK, stop_reason: "refusal", parsed_output: null });
  await assert.rejects(new ClaudeExtractor(client, new Budget(5)).extract(PAGE, CTX), /refused/);
});

test("no parseable output is an error", async () => {
  const { client } = stubClient({ ...OK, parsed_output: null });
  await assert.rejects(new ClaudeExtractor(client, new Budget(5)).extract(PAGE, CTX), /no parseable output/);
});

test("an exhausted budget stops the call before it is made", async () => {
  const { client, requests } = stubClient(OK);
  const budget = new Budget(0);
  await assert.rejects(new ClaudeExtractor(client, budget).extract(PAGE, CTX), BudgetExceededError);
  assert.equal(requests.length, 0);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --import tsx --test pipelines/extract/claude.test.ts 2>&1 | grep -m1 ERR_MODULE_NOT_FOUND`
Expected: `Cannot find module …/pipelines/extract/claude.js`

- [ ] **Step 3: Implement**

`pipelines/extract/claude.ts`:

```ts
import type Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { Budget } from "./budget.js";
import { extractedCardSchema, type ExtractedCard } from "./schema.js";
import { verifyQuotes } from "./verify.js";

export const EXTRACTION_MODEL = "claude-opus-5-5";

export type ParseClient = Pick<Anthropic, "beta">;

export interface ExtractionContext {
  cardName: string;
  pageUrl: string;
  snapshotDate: string;
  categories: [string, ...string[]];
}

const SYSTEM_PROMPT = `You extract facts about one credit card from the text of an archived web page.

Report only what this page states. If the page does not state a value, return null for it. Do not use outside knowledge or infer from other cards.

For every value, copy the exact words from the page that state it into "quote". Another program checks each quote against the page, and values without a matching quote are discarded.

Money is in minor units: $95 is 9500, $4,000 is 400000, ¥11,000 is 11000 (yen has no minor unit).
Earn rates: one entry per rate the page lists. "3X points per $1 on dining" is points 3, per_amount_minor 100, category dining. Use category "other" for the base rate on everything else. Mark channel "portal" only when the rate applies only to bookings through the issuer's travel site.
Foreign transaction fee: "no foreign transaction fees" is 0; "3% of each transaction" is 300.
public_offer is the welcome bonus shown to the general public on this page.
If this is not a page about this card's terms (an error page, a sign-in page, a list of many cards), set is_card_page to false and every value to null.`;

export class ClaudeExtractor {
  constructor(
    private readonly client: ParseClient,
    private readonly budget: Budget,
  ) {}

  async extract(pageText: string, ctx: ExtractionContext): Promise<{ extracted: ExtractedCard; dropped: string[] }> {
    this.budget.ensureRoom();
    const response = await this.client.beta.messages.parse({
      model: EXTRACTION_MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: betaZodOutputFormat(extractedCardSchema(ctx.categories)) },
      system: SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: [
            `Card: ${ctx.cardName}`,
            `Page: ${ctx.pageUrl}`,
            `Archived on: ${ctx.snapshotDate}`,
            `Allowed earn categories: ${ctx.categories.join(", ")}`,
            "",
            "<page_text>",
            pageText,
            "</page_text>",
          ].join("\n"),
        },
      ],
    });
    this.budget.charge(response.model, response.usage);

    const where = `${ctx.pageUrl} (${ctx.snapshotDate})`;
    if (response.stop_reason === "refusal") throw new Error(`Extraction refused for ${where}`);
    if (response.stop_reason === "max_tokens") throw new Error(`Extraction hit max_tokens for ${where}`);
    if (!response.parsed_output) throw new Error(`Extraction returned no parseable output for ${where}`);
    return verifyQuotes(response.parsed_output, pageText);
  }
}
```

- [ ] **Step 4: Run the tests and typecheck**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail)" && npm run typecheck`
Expected: all pass, typecheck silent.

If typecheck rejects a request field (`fallbacks`, `betas` or `output_config.effort` on `beta.messages.parse`), inspect `node_modules/@anthropic-ai/sdk/resources/beta/messages/messages.d.ts` for the field's current name. Use that name and record a ruling. Do not cast the params to `any`.

- [ ] **Step 5: Commit**

```bash
git add pipelines/extract/claude.ts pipelines/extract/claude.test.ts
git commit -m "feat: extract card facts from page text with Claude

Structured output keeps responses in the dataset's shape. Every value
still has to quote the page, and refusals or truncation fail loudly
instead of producing an empty, plausible-looking result.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Accuracy scoring and runner

**Files:**
- Create: `pipelines/eval/accuracy.ts`, `scripts/eval-accuracy.ts`, `eval/accuracy-set.json` (with an empty `cases` list; filled in Task 8)
- Test: `pipelines/eval/accuracy.test.ts`

**Interfaces:**
- Consumes: `flattenFacts`, `toCardFacts` (Task 5); `ClaudeExtractor`, `Budget` (Tasks 5–6); fetch, Wayback and text helpers (Tasks 2–4)
- Produces:
  - `type Expected = Record<string, string | number | null>`
  - `interface Score { correct: number; wrong: number; missed: number; expectedValues: number; mistakes: string[] }`
  - `scoreCase(expected: Expected, actual: Record<string, string | number>): Score`
  - `summarize(scores: Score[]): { precision: number; recall: number }`
  - `THRESHOLD = { precision: 0.98, recall: 0.8 }`, `meetsThreshold(s: { precision: number; recall: number }): boolean`
  - `eval/accuracy-set.json` shape: `{ "cases": [{ "id", "card", "program", "page", "timestamp", "expected" }] }`

- [ ] **Step 1: Write the failing tests**

`pipelines/eval/accuracy.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { meetsThreshold, scoreCase, summarize } from "./accuracy.js";

test("matching values are correct", () => {
  const s = scoreCase({ "annual_fee.amount": 45000, network: "visa" }, { "annual_fee.amount": 45000, network: "visa" });
  assert.deepEqual([s.correct, s.wrong, s.missed, s.expectedValues], [2, 0, 0, 2]);
});

test("a different value is wrong and explained", () => {
  const s = scoreCase({ "annual_fee.amount": 45000 }, { "annual_fee.amount": 55000 });
  assert.equal(s.wrong, 1);
  assert.match(s.mistakes[0], /annual_fee\.amount: expected 45000, extracted 55000/);
});

test("a value the page doesn't state counts as wrong if extracted", () => {
  const s = scoreCase({ fx_fee_bps: null }, { fx_fee_bps: 0 });
  assert.equal(s.wrong, 1);
  assert.equal(s.expectedValues, 0);
});

test("a stated value left unextracted is missed", () => {
  const s = scoreCase({ "earn.dining": 3 }, {});
  assert.equal(s.missed, 1);
});

test("an extracted value not in the expected set is wrong", () => {
  const s = scoreCase({}, { "earn.groceries": 2 });
  assert.equal(s.wrong, 1);
});

test("precision and recall sum over cases and gate the run", () => {
  const scores = [scoreCase({ a: 1, b: 2 }, { a: 1, b: 2 }), scoreCase({ c: 3 }, {})];
  const summary = summarize(scores);
  assert.equal(summary.precision, 1);
  assert.equal(Number(summary.recall.toFixed(4)), 0.6667);
  assert.equal(meetsThreshold(summary), false);
  assert.equal(meetsThreshold({ precision: 0.98, recall: 0.8 }), true);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --import tsx --test pipelines/eval/accuracy.test.ts 2>&1 | grep -m1 ERR_MODULE_NOT_FOUND`
Expected: `Cannot find module …/pipelines/eval/accuracy.js`

- [ ] **Step 3: Implement**

`pipelines/eval/accuracy.ts`:

```ts
export type Expected = Record<string, string | number | null>;

export interface Score {
  correct: number;
  wrong: number;
  missed: number;
  expectedValues: number;
  mistakes: string[];
}

export const THRESHOLD = { precision: 0.98, recall: 0.8 } as const;

export function scoreCase(expected: Expected, actual: Record<string, string | number>): Score {
  const score: Score = { correct: 0, wrong: 0, missed: 0, expectedValues: 0, mistakes: [] };
  for (const [key, want] of Object.entries(expected)) {
    const got = actual[key] ?? null;
    if (want === null) {
      if (got !== null) {
        score.wrong += 1;
        score.mistakes.push(`${key}: the page doesn't state it, extracted ${got}`);
      }
      continue;
    }
    score.expectedValues += 1;
    if (got === null) {
      score.missed += 1;
      score.mistakes.push(`${key}: missed, expected ${want}`);
    } else if (got === want) {
      score.correct += 1;
    } else {
      score.wrong += 1;
      score.mistakes.push(`${key}: expected ${want}, extracted ${got}`);
    }
  }
  for (const [key, got] of Object.entries(actual)) {
    if (key in expected) continue;
    score.wrong += 1;
    score.mistakes.push(`${key}: not expected, extracted ${got}`);
  }
  return score;
}

export function summarize(scores: Score[]): { precision: number; recall: number } {
  const correct = scores.reduce((n, s) => n + s.correct, 0);
  const wrong = scores.reduce((n, s) => n + s.wrong, 0);
  const expected = scores.reduce((n, s) => n + s.expectedValues, 0);
  return {
    precision: correct + wrong === 0 ? 1 : correct / (correct + wrong),
    recall: expected === 0 ? 1 : correct / expected,
  };
}

export function meetsThreshold(summary: { precision: number; recall: number }): boolean {
  return summary.precision >= THRESHOLD.precision && summary.recall >= THRESHOLD.recall;
}
```

`eval/accuracy-set.json`:

```json
{
  "cases": []
}
```

`scripts/eval-accuracy.ts`:

```ts
import Anthropic from "@anthropic-ai/sdk";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { meetsThreshold, scoreCase, summarize, THRESHOLD, type Expected, type Score } from "../pipelines/eval/accuracy.js";
import { Budget } from "../pipelines/extract/budget.js";
import { ClaudeExtractor } from "../pipelines/extract/claude.js";
import { flattenFacts, toCardFacts } from "../pipelines/extract/facts.js";
import { DiskCache } from "../pipelines/fetch/cache.js";
import { PoliteFetcher } from "../pipelines/fetch/http.js";
import { htmlToText, looksBlank } from "../pipelines/text/text.js";
import { snapshotDate, snapshotUrl } from "../pipelines/wayback/wayback.js";

interface AccuracyCase {
  id: string;
  card: string;
  program: string;
  page: string;
  timestamp: string;
  expected: Expected;
}

const root = join(import.meta.dirname, "..");
const maxUsdFlag = process.argv.indexOf("--max-usd");
const maxUsd = maxUsdFlag >= 0 ? Number(process.argv[maxUsdFlag + 1]) : 5;
if (!Number.isFinite(maxUsd) || maxUsd <= 0) {
  console.error("--max-usd must be a positive number of dollars");
  process.exit(1);
}

const { cases } = JSON.parse(readFileSync(join(root, "eval", "accuracy-set.json"), "utf-8")) as { cases: AccuracyCase[] };
if (cases.length === 0) {
  console.error("eval/accuracy-set.json has no cases yet.");
  process.exit(1);
}
const categories = Object.keys(
  (JSON.parse(readFileSync(join(root, "data", "global", "taxonomy", "categories.json"), "utf-8")) as { categories: object }).categories,
) as [string, ...string[]];

const fetcher = new PoliteFetcher({ cache: new DiskCache(join(root, ".cache", "fetch")) });
const budget = new Budget(maxUsd);
const extractor = new ClaudeExtractor(new Anthropic(), budget);
const scores: Score[] = [];
let failed = false;

for (const c of cases) {
  const response = await fetcher.get(snapshotUrl({ timestamp: c.timestamp, original: c.page }));
  const text = response.status === 200 ? htmlToText(response.body) : "";
  if (looksBlank(text)) {
    console.error(`${c.id}: snapshot is blank or unavailable (status ${response.status}); replace this case`);
    failed = true;
    continue;
  }
  const { extracted, dropped } = await extractor.extract(text, {
    cardName: c.card,
    pageUrl: c.page,
    snapshotDate: snapshotDate(c),
    categories,
  });
  const score = scoreCase(c.expected, flattenFacts(toCardFacts(extracted, c.program)));
  scores.push(score);
  const status = score.mistakes.length === 0 ? "ok" : `${score.mistakes.length} issue(s)`;
  console.log(`${c.id}: ${status}${dropped.length ? ` (dropped unquoted: ${dropped.join(", ")})` : ""}`);
  for (const mistake of score.mistakes) console.log(`  - ${mistake}`);
}

const summary = summarize(scores);
console.log(
  `\nprecision ${summary.precision.toFixed(3)} (need ${THRESHOLD.precision}), recall ${summary.recall.toFixed(3)} (need ${THRESHOLD.recall}), spent $${budget.spent.toFixed(2)}`,
);
if (failed || !meetsThreshold(summary)) process.exit(1);
```

- [ ] **Step 4: Run the tests and typecheck**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail)" && npm run typecheck && npm run -s eval:accuracy; echo "exit=$?"`
Expected: all tests pass, typecheck silent, then `eval/accuracy-set.json has no cases yet.` and `exit=1`

- [ ] **Step 5: Commit**

```bash
git add pipelines/eval eval scripts/eval-accuracy.ts
git commit -m "feat: score extraction against hand-verified pages

Precision is held to 98% because a wrong value is worse than an unknown
one; recall to 80% because the backfill can live with gaps it reports.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Build the accuracy set

This task is data entry and checking by hand, not code. The quality of every later backfill depends on it.

**Files:**
- Modify: `eval/accuracy-set.json`

**Interfaces:**
- Consumes: `npm run snapshot` (Task 4); the case shape (Task 7)
- Produces: 20 cases, each an archived card page with every value read and recorded by hand

- [ ] **Step 1: Pick 20 snapshots**

Use these pages, five snapshots each, spread across the card's life (about one per two years, oldest to newest):

| Card | `card` | `program` | `page` |
|---|---|---|---|
| Chase Sapphire Reserve | `Chase Sapphire Reserve` | `us/programs/chase-ur` | `https://creditcards.chase.com/rewards-credit-cards/sapphire/reserve` |
| Chase Sapphire Preferred | `Chase Sapphire Preferred` | `us/programs/chase-ur` | `https://creditcards.chase.com/rewards-credit-cards/sapphire/preferred` |
| Amex Platinum | `The Platinum Card from American Express` | `us/programs/amex-mr` | `https://www.americanexpress.com/us/credit-cards/card/platinum/` |
| Capital One Venture X | `Capital One Venture X` | `us/programs/capital-one-miles` | `https://www.capitalone.com/credit-cards/venture-x/` |

For each page, run `npm run snapshot -- list <page>` and pick timestamps. Then run `npm run snapshot -- text <page> <timestamp>` for each pick.

If the text command reports a blank snapshot, try the next timestamp in the same year. If a whole card is blank across years (the page is rendered by JavaScript), replace it with Amex Gold (`https://www.americanexpress.com/us/credit-cards/card/gold-card/`, `us/programs/amex-mr`). Record the swap as a ruling.

The `program` ids don't need to exist in `data/` yet. They're only used to build offer rewards for scoring.

- [ ] **Step 2: Record expected values by reading the text**

For each snapshot, write a case. Use `id` `<card-slug>-<YYYY-MM>`, for example `csr-2017-03`. Fill `expected` with these keys:

- `name`: the card name exactly as the page writes it.
- `network`: `visa`, `mastercard`, `amex` and so on, if the page states it; otherwise `null`.
- `annual_fee.amount`: in cents.
- `fx_fee_bps`: `0` for "no foreign transaction fees"; `null` if not stated.
- `earn.<key>`: one key per earn rate the page lists, using the taxonomy categories (`dining`, `travel`, `flights`, `hotels`, `groceries`, `gas`, `other`), with `-portal` for portal-only rates. The value is points per $1.
- `offer.public.points`, `offer.public.spend` (cents) and `offer.public.months`: the public welcome offer, or `null` for all three if the page shows none.

Rules:
- Every value must be readable in that snapshot's text. Values you know from memory but can't see on the page are `null`.
- If a rate doesn't map cleanly to one category (for example "travel and dining"), record one key per category the page clearly states, and add the case to the ledger as "ambiguous mapping".
- Never put page text in the file. Only the URL, the timestamp and the values go in.

Example case shape. The values are placeholders showing types; record what the snapshot actually says:

```json
{
  "id": "csr-2017-03",
  "card": "Chase Sapphire Reserve",
  "program": "us/programs/chase-ur",
  "page": "https://creditcards.chase.com/rewards-credit-cards/sapphire/reserve",
  "timestamp": "20170302120000",
  "expected": {
    "name": "Chase Sapphire Reserve",
    "network": null,
    "annual_fee.amount": 45000,
    "fx_fee_bps": 0,
    "earn.travel": 3,
    "earn.dining": 3,
    "earn.other": 1,
    "offer.public.points": 50000,
    "offer.public.spend": 400000,
    "offer.public.months": 3
  }
}
```

- [ ] **Step 3: Check the file**

Run: `node -e 'const s=require("./eval/accuracy-set.json"); const ids=s.cases.map(c=>c.id); console.log(ids.length, new Set(ids).size, s.cases.every(c=>/^\d{14}$/.test(c.timestamp)))'`
Expected: `20 20 true`

- [ ] **Step 4: Commit**

```bash
git add eval/accuracy-set.json
git commit -m "eval: add 20 hand-verified card page snapshots

Each case records what one archived card page states, read by hand,
so extraction quality is measured before any history is generated.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 5: Stop for the live run**

Running `npm run eval:accuracy -- --max-usd 5` calls the API and costs money, so it needs the maintainer's credentials and go-ahead. Stop here and report the setup it needs: `ANTHROPIC_API_KEY` exported, or an `ant auth login` profile. Plan 2b starts only after the run meets the threshold.
