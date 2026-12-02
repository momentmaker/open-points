# open-points Watcher Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep every tracked card current by checking issuer pages weekly and points blogs daily, turning real changes into draft PRs and everything else into issues, and publish change feeds after each merge.

**Architecture:** Three GitHub Actions workflows (`watch-pages`, `watch-feeds`, `changes-feed`) run TypeScript scripts in `scripts/` that orchestrate small modules in `pipelines/watch/` and `pipelines/feeds/`. External systems sit behind interfaces with in-memory fakes: `Forge` (gh CLI), `BlobStore` (Cloudflare R2), `StatusStore` (a `status` git branch), `Triage` and `FeedClassifier` (Claude Haiku 5.5), and the existing `CardExtractor` (Claude Opus 5.5). The page check reuses the backfill's extraction, fact mapping and event assembly; the feed watcher reuses the leads pipeline's `checkLead` and `applyLeads`.

**Tech Stack:** TypeScript ESM on Node ≥22, `tsx`, `node:test`, zod 4, `@anthropic-ai/sdk` 1.14, `playwright-core` with installed Chrome, `aws4fetch` 1.0.20 (new, for R2's S3 API), `gh` CLI, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-01-open-points-watcher-design.md`

## Global Constraints

- Node `>=22`; ESM imports end in `.js`; tests run with `npm test` (`node --import tsx --test`), types with `npm run typecheck`, data with `npm run validate`.
- Raw fetched content is never committed. Previous page text lives only in R2 (or `.cache/` locally). PR and issue bodies may quote at most 20 changed lines of a page.
- Models: triage and feed classification `claude-haiku-5-5`; extraction `EXTRACTION_MODEL` (`claude-opus-5-5`). Haiku 5.5 rejects the `fallbacks` parameter and assistant prefill: never send either to it.
- Haiku 5.5 price: $0.10 input / $0.50 output per million tokens (prompts ≤100K tokens).
- Budget: per-run caps from `watch/config.json` (`pages_run_usd` 10, `feeds_run_usd` 3), monthly cap `monthly_cap_usd` 30. At the cap: verification is still recorded, no model calls are made, and one issue says so.
- Every PR the watcher opens is a draft. A human merges everything. Nothing auto-merges.
- Every issue and PR the watcher opens carries the label `watcher`; feed leads also carry `lead`. An open item with the same title is commented on, never duplicated.
- Secrets: `ANTHROPIC_API_KEY`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`.
- `status` branch files: `last-verified.json`, `pages.json`, `feeds-seen.json`, `spend.json`. One commit per run.
- Staleness threshold 14 days; seen feed posts kept 90 days.
- The API key for local runs lives in `../iexj/.env`; load it only with `npx tsx --env-file=../iexj/.env …`. Never print it.
- Comments: none that restate the code (user rule `~/.claude/rules/comments.md`).

## Review Focus

1. **A bot-challenge page instead of the card page** ("Access Denied", "verify you are human"): must count as a fetch failure, never be stored as the baseline or triaged as cosmetic. Test in Task 1.
2. **A page that changes cosmetically every week** (an unlisted rotating block): the extractor must not run and no PR may open; only the hash moves. Test in Task 7.
3. **A second change while a watcher PR for the card is still open:** it must land in the same PR, built on the PR branch's file, not on `main`'s. Test in Task 7.
4. **The monthly cap is reached mid-run:** remaining changed pages keep their old hash and are not marked verified, so next week retries them; exactly one cap issue is opened. Test in Task 7.
5. **The same feed post handled twice** (a run that died before saving status): no second issue and no duplicate events. Test in Task 10.

---

## File Structure

| Path | Responsibility |
|---|---|
| `pipelines/render/playwright.ts` (modify) | Add `renderUrl(url)` for live pages |
| `pipelines/watch/targets.ts` | Build the list of watched pages from the data files and `watch/hosts.json` |
| `pipelines/watch/live.ts` | Read a live page (plain fetch or render) into text; reject blank and challenge pages |
| `pipelines/watch/normalize.ts` | Strip page chrome, normalize text, hash, line diff |
| `pipelines/watch/status.ts` | `status` branch data, stores, spend and pruning helpers |
| `pipelines/watch/blob.ts` | Previous page text: memory, disk and R2 stores |
| `pipelines/watch/model.ts` | One structured-output call helper shared by triage, classification and post leads |
| `pipelines/watch/triage.ts` | Cosmetic-or-substantive judgment |
| `pipelines/watch/compare.ts` | Diff extracted facts against replayed state; build watcher events |
| `pipelines/watch/forge.ts` | Issues and PRs through `gh`, plus an in-memory forge |
| `pipelines/watch/wayback-save.ts` | Save Page Now |
| `pipelines/watch/check.ts` | The page check for one target, and a whole page run with freshness |
| `pipelines/watch/feeds.ts` | RSS/Atom parsing, classification, new-post filtering |
| `pipelines/watch/posts.ts` | Leads from a post, and handling one classified post |
| `pipelines/feeds/changes.ts` | Build the Atom and JSON change feeds |
| `scripts/watch-access.ts`, `scripts/watch-pages.ts`, `scripts/watch-feeds.ts`, `scripts/build-feeds.ts` | Entry points |
| `watch/hosts.json`, `watch/normalize.json`, `watch/feeds.json`, `watch/config.json` | Configuration |
| `.github/workflows/watch-access.yml`, `watch-pages.yml`, `watch-feeds.yml`, `changes-feed.yml` | Workflows |

---

### Task 1: Live pages, watched targets and the GitHub Actions access check

**Files:**
- Modify: `pipelines/render/playwright.ts`
- Test: `pipelines/render/playwright.test.ts`
- Create: `pipelines/watch/targets.ts`, `pipelines/watch/targets.test.ts`
- Create: `pipelines/watch/live.ts`, `pipelines/watch/live.test.ts`
- Create: `watch/hosts.json`
- Create: `scripts/watch-access.ts`, `.github/workflows/watch-access.yml`
- Modify: `package.json` (script `watch:access`)

**Interfaces:**
- Consumes: `Fetcher` (`pipelines/fetch/http.ts`), `htmlToText`, `looksBlank` (`pipelines/text/text.ts`), `replay` (`src/replay.ts`).
- Produces:
  - `PlaywrightRenderer.renderUrl(url: string): Promise<string>`
  - `interface WatchTarget { kind: "card" | "program"; id: string; file: string; name: string; url: string; render: boolean; program: string | null }`
  - `interface HostsConfig { render: string[] }`
  - `watchTargets(root: string, hosts: HostsConfig): WatchTarget[]`
  - `type LiveRead = { ok: true; text: string } | { ok: false; reason: string }`
  - `interface LivePages { read(target: WatchTarget): Promise<LiveRead> }`
  - `class LivePageReader implements LivePages` — `constructor(fetcher: Fetcher, renderer: { renderUrl(url: string): Promise<string> })`
  - `looksChallenged(text: string): boolean`

- [ ] **Step 1: Write the failing renderer test**

Append to `pipelines/render/playwright.test.ts`:

```ts
test("a live page is visited at its own URL, not through the archive", async () => {
  const { launch, log } = fakeBrowser();
  const html = await new PlaywrightRenderer(launch).renderUrl("https://www.americanexpress.com/us/credit-cards/card/gold-card/");
  assert.deepEqual(log.gotoUrls, ["https://www.americanexpress.com/us/credit-cards/card/gold-card/"]);
  assert.match(html, /Annual Fee: \$695/);
});

test("a live page that answers with an error status fails", async () => {
  const { launch } = fakeBrowser(async () => undefined, 403);
  await assert.rejects(new PlaywrightRenderer(launch).renderUrl("https://www.americanexpress.com/x"), /HTTP 403/);
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `node --import tsx --test pipelines/render/playwright.test.ts`
Expected: FAIL — `renderUrl is not a function`.

- [ ] **Step 3: Implement `renderUrl`**

In `pipelines/render/playwright.ts`, replace the body of `render` with a shared private `load`, and add `renderUrl`:

```ts
  async render(snapshot: Snapshot): Promise<string> {
    const { html, dataUrls } = await this.load(archiveUrl(snapshot), "archive");
    const span = captureSpan(dataUrls);
    const stripped = stripToolbar(html);
    return span ? `${stripped}\n<!-- open-points:data-captures ${span.from} ${span.to} -->` : stripped;
  }

  async renderUrl(url: string): Promise<string> {
    return (await this.load(url, "page")).html;
  }

  private async load(url: string, label: string): Promise<{ html: string; dataUrls: string[] }> {
    this.browser ??= this.launch();
    const page = await (await this.browser).newPage();
    try {
      const dataUrls: string[] = [];
      page.on("response", (response) => {
        if (DATA_TYPES.has(response.request().resourceType())) dataUrls.push(response.url());
      });
      await page.route("**/*", (route) =>
        BLOCKED_RESOURCE_TYPES.has(route.request().resourceType()) ? route.abort() : route.continue(),
      );
      let response: { status(): number } | null | void = null;
      try {
        response = await page.goto(url, { waitUntil: "networkidle", timeout: this.timeoutMs });
      } catch (error) {
        if (!isTimeout(error)) throw error;
      }
      const status = response ? response.status() : 200;
      if (status !== 200) throw new Error(`${label} returned HTTP ${status} for ${url}`);
      return { html: await page.content(), dataUrls };
    } finally {
      await page.close();
    }
  }
```

Keep the message `archive returned HTTP …` for archive renders: `PacedRenderer`'s `REFUSED` pattern in `pipelines/render/render.ts` matches it.

- [ ] **Step 4: Run the renderer tests**

Run: `node --import tsx --test pipelines/render/playwright.test.ts pipelines/render/render.test.ts`
Expected: PASS, including every earlier test.

- [ ] **Step 5: Write the failing targets and live-page tests**

`pipelines/watch/targets.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { watchTargets } from "./targets.js";

function card(id: string, official: string, terms: string | null, program = "us/programs/amex-mr") {
  return {
    $schema: "x",
    id,
    initial: { effective: "2024-01-01", state: { name: { en: `Card ${id}` }, program, links: { official, terms } }, sources: [] },
    events: [],
  };
}

function fixtureRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "targets-"));
  mkdirSync(join(root, "data/us/cards/amex"), { recursive: true });
  mkdirSync(join(root, "data/us/programs"), { recursive: true });
  writeFileSync(join(root, "data/us/cards/amex/gold.json"), JSON.stringify(card("us/cards/amex/gold", "https://www.americanexpress.com/gold/", "https://www.americanexpress.com/gold-terms/")));
  const program = { $schema: "x", id: "us/programs/amex-mr", initial: { effective: "2024-01-01", state: { name: { en: "Membership Rewards" }, links: { official: "https://global.americanexpress.com/rewards" } }, sources: [] }, events: [] };
  writeFileSync(join(root, "data/us/programs/amex-mr.json"), JSON.stringify(program));
  return root;
}

test("each card's official and terms links and each program's official link are watched", () => {
  const targets = watchTargets(fixtureRoot(), { render: [] });
  assert.deepEqual(
    targets.map((t) => [t.kind, t.id, t.url]),
    [
      ["card", "us/cards/amex/gold", "https://www.americanexpress.com/gold/"],
      ["card", "us/cards/amex/gold", "https://www.americanexpress.com/gold-terms/"],
      ["program", "us/programs/amex-mr", "https://global.americanexpress.com/rewards"],
    ],
  );
});

test("hosts listed for rendering are rendered", () => {
  const targets = watchTargets(fixtureRoot(), { render: ["www.americanexpress.com"] });
  assert.deepEqual(targets.map((t) => t.render), [true, true, false]);
});

test("a card target carries its name, file and program", () => {
  const [gold] = watchTargets(fixtureRoot(), { render: [] });
  assert.deepEqual([gold.name, gold.file, gold.program], ["Card us/cards/amex/gold", "data/us/cards/amex/gold.json", "us/programs/amex-mr"]);
});
```

`pipelines/watch/live.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import type { CachedResponse } from "../fetch/cache.js";
import { LivePageReader, looksChallenged } from "./live.js";
import type { WatchTarget } from "./targets.js";

const LONG = `<p>${"The Gold Card earns 4X points at restaurants. ".repeat(20)}</p>`;
const target = (render: boolean): WatchTarget => ({ kind: "card", id: "us/cards/amex/gold", file: "data/us/cards/amex/gold.json", name: "Gold", url: "https://www.americanexpress.com/gold/", render, program: "us/programs/amex-mr" });
const fetcher = (status: number, body: string) => ({ get: async (url: string): Promise<CachedResponse> => ({ url, status, fetchedAt: "2026-12-01T00:00:00Z", body }) });
const renderer = (html: string) => ({ renderUrl: async () => html });

test("a plain page is fetched and turned into text", async () => {
  const read = await new LivePageReader(fetcher(200, LONG), renderer("")).read(target(false));
  assert.equal(read.ok && read.text.includes("4X points"), true);
});

test("a rendered page goes through the renderer", async () => {
  const read = await new LivePageReader(fetcher(500, ""), renderer(LONG)).read(target(true));
  assert.equal(read.ok, true);
});

test("an error status is a failed read", async () => {
  assert.deepEqual(await new LivePageReader(fetcher(403, LONG), renderer("")).read(target(false)), { ok: false, reason: "status 403" });
});

test("a blank page is a failed read", async () => {
  assert.deepEqual(await new LivePageReader(fetcher(200, "<p>hi</p>"), renderer("")).read(target(false)), { ok: false, reason: "blank page" });
});

test("a render error is a failed read", async () => {
  const failing = { renderUrl: async () => { throw new Error("page returned HTTP 403"); } };
  assert.deepEqual(await new LivePageReader(fetcher(200, ""), failing).read(target(true)), { ok: false, reason: "render failed: page returned HTTP 403" });
});

test("a bot-challenge page is a failed read, not a page", async () => {
  const challenge = `<h1>Access Denied</h1><p>${"You don't have permission to access this resource. Reference #18.2f3. ".repeat(8)}</p>`;
  assert.deepEqual(await new LivePageReader(fetcher(200, challenge), renderer("")).read(target(false)), { ok: false, reason: "blocked: the site served a bot challenge" });
});

test("a long card page that mentions access is not a challenge", () => {
  assert.equal(looksChallenged(`Access Denied\n${"x".repeat(5000)}`), false);
});
```

- [ ] **Step 6: Run them to see them fail**

Run: `node --import tsx --test pipelines/watch/targets.test.ts pipelines/watch/live.test.ts`
Expected: FAIL — modules not found.

- [ ] **Step 7: Implement targets and live reads**

`pipelines/watch/targets.ts`:

```ts
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { replay, type Timeline } from "../../src/replay.js";

export interface WatchTarget {
  kind: "card" | "program";
  id: string;
  file: string;
  name: string;
  url: string;
  render: boolean;
  program: string | null;
}

export interface HostsConfig {
  render: string[];
}

function jsonFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf-8" })
    .filter((f) => f.endsWith(".json"))
    .map((f) => join(dir, f))
    .sort();
}

function kindOf(file: string): WatchTarget["kind"] | null {
  if (/\/data\/[a-z]+\/cards\//.test(file)) return "card";
  if (/\/data\/[a-z]+\/programs\/[^/]+\.json$/.test(file)) return "program";
  return null;
}

export function watchTargets(root: string, hosts: HostsConfig): WatchTarget[] {
  const targets: WatchTarget[] = [];
  for (const path of jsonFiles(join(root, "data"))) {
    const kind = kindOf(path);
    if (!kind) continue;
    const timeline = JSON.parse(readFileSync(path, "utf-8")) as Timeline;
    const state = replay(timeline, "new").state as { name?: { en: string }; program?: string; links?: { official?: string | null; terms?: string | null } };
    const urls = [state.links?.official, kind === "card" ? state.links?.terms : null].filter((u): u is string => typeof u === "string");
    for (const url of urls) {
      targets.push({
        kind,
        id: timeline.id,
        file: relative(root, path),
        name: state.name?.en ?? timeline.id,
        url,
        render: hosts.render.includes(new URL(url).host),
        program: kind === "card" ? (state.program ?? null) : null,
      });
    }
  }
  return targets;
}
```

`pipelines/watch/live.ts`:

```ts
import type { Fetcher } from "../fetch/http.js";
import { htmlToText, looksBlank } from "../text/text.js";
import type { WatchTarget } from "./targets.js";

export type LiveRead = { ok: true; text: string } | { ok: false; reason: string };

export interface LivePages {
  read(target: WatchTarget): Promise<LiveRead>;
}

const CHALLENGE = /access denied|verify you are (a )?human|request unsuccessful|captcha|unusual traffic/i;
const CHALLENGE_MAX_CHARS = 2000;

export function looksChallenged(text: string): boolean {
  return text.length < CHALLENGE_MAX_CHARS && CHALLENGE.test(text);
}

export class LivePageReader implements LivePages {
  constructor(
    private readonly fetcher: Fetcher,
    private readonly renderer: { renderUrl(url: string): Promise<string> },
  ) {}

  async read(target: WatchTarget): Promise<LiveRead> {
    let html: string;
    if (target.render) {
      try {
        html = await this.renderer.renderUrl(target.url);
      } catch (error) {
        return { ok: false, reason: `render failed: ${(error as Error).message}` };
      }
    } else {
      const response = await this.fetcher.get(target.url);
      if (response.status !== 200) return { ok: false, reason: `status ${response.status}` };
      html = response.body;
    }
    const text = htmlToText(html);
    if (looksChallenged(text)) return { ok: false, reason: "blocked: the site served a bot challenge" };
    if (looksBlank(text)) return { ok: false, reason: "blank page" };
    return { ok: true, text };
  }
}
```

`watch/hosts.json` (Amex and Capital One needed rendering in the backfill):

```json
{
  "render": ["www.americanexpress.com", "www.capitalone.com"]
}
```

- [ ] **Step 8: Run the tests**

Run: `node --import tsx --test pipelines/watch/targets.test.ts pipelines/watch/live.test.ts`
Expected: PASS (10 tests).

- [ ] **Step 9: Write the access-check script and workflow**

`scripts/watch-access.ts`:

```ts
import { appendFileSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DiskCache } from "../pipelines/fetch/cache.js";
import { PoliteFetcher } from "../pipelines/fetch/http.js";
import { PlaywrightRenderer } from "../pipelines/render/playwright.js";
import { LivePageReader } from "../pipelines/watch/live.js";
import { watchTargets, type HostsConfig } from "../pipelines/watch/targets.js";

const root = join(import.meta.dirname, "..");
const hosts = JSON.parse(readFileSync(join(root, "watch/hosts.json"), "utf-8")) as HostsConfig;
const fetcher = new PoliteFetcher({ cache: new DiskCache(mkdtempSync(join(tmpdir(), "watch-access-"))) });
const renderer = new PlaywrightRenderer();
const reader = new LivePageReader(fetcher, renderer);
const rows = ["| Page | Rendered | Result | Characters |", "|---|---|---|---|"];
let failures = 0;
try {
  for (const target of watchTargets(root, hosts)) {
    const read = await reader.read(target);
    if (!read.ok) failures += 1;
    rows.push(`| ${target.url} | ${target.render ? "yes" : "no"} | ${read.ok ? "ok" : read.reason} | ${read.ok ? read.text.length : 0} |`);
  }
} finally {
  await renderer.close();
}
const report = rows.join("\n");
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report}\n`);
if (failures > 0) {
  console.error(`${failures} page(s) could not be read`);
  process.exitCode = 1;
}
```

`.github/workflows/watch-access.yml`:

```yaml
name: Watch access check

on:
  workflow_dispatch:
  push:
    branches: [watch-access-check]

permissions:
  contents: read

jobs:
  access:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npm run watch:access
```

Add to `package.json` scripts: `"watch:access": "tsx scripts/watch-access.ts"`.

- [ ] **Step 10: Run the access check locally**

Run: `npm run -s watch:access`
Expected: a table with 22 rows (19 cards, 3 programs), every result `ok`. A host that fails locally is a renderer bug to fix before going further.

- [ ] **Step 11: Commit, then run the access check from GitHub Actions**

```bash
git add pipelines/render pipelines/watch watch/hosts.json scripts/watch-access.ts .github/workflows/watch-access.yml package.json
git commit -m "feat: read live issuer pages and check access from GitHub Actions"
git push -q origin HEAD:watch-access-check
gh run watch "$(gh run list --branch watch-access-check --workflow watch-access.yml --limit 1 --json databaseId -q '.[0].databaseId')" --exit-status
gh run view "$(gh run list --branch watch-access-check --workflow watch-access.yml --limit 1 --json databaseId -q '.[0].databaseId')" --log | grep "| https"
git push -q origin --delete watch-access-check
```

Expected: every row `ok`. **If any host fails from Actions, stop and ask the user**: the spec's fallback is Cloudflare Browser Rendering on their Cloudflare account, which is an outside setup. Record the table in the ledger either way.

---

### Task 2: Normalize, hash and diff page text

**Files:**
- Create: `pipelines/watch/normalize.ts`, `pipelines/watch/normalize.test.ts`
- Create: `watch/normalize.json`
- Modify: `pipelines/watch/live.ts` (strip page chrome before `htmlToText`)
- Test: `pipelines/watch/live.test.ts`

**Interfaces:**
- Consumes: `LivePageReader` from Task 1.
- Produces:
  - `stripChrome(html: string): string` — removes `<nav>`, `<header>`, `<footer>` elements
  - `interface NormalizeRules { drop_lines: Record<string, string[]> }` — host (or `"*"`) → regex sources
  - `normalizePage(text: string, host: string, rules: NormalizeRules): string`
  - `hashText(text: string): string` — SHA-256 hex
  - `interface LineDiff { removed: string[]; added: string[] }`
  - `lineDiff(previous: string, next: string): LineDiff`
  - `diffExcerpt(diff: LineDiff, maxLines = 20): string`

- [ ] **Step 1: Write the failing tests**

`pipelines/watch/normalize.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { diffExcerpt, hashText, lineDiff, normalizePage, stripChrome } from "./normalize.js";

const RULES = { drop_lines: { "*": ["^Offer ends"], "www.americanexpress.com": ["^Apply with confidence"] } };
const PAGE = "Annual Fee $895\nEarn 80,000 points\nUpdated December 1, 2026";

test("dates do not change the normalized text", () => {
  const a = normalizePage(PAGE, "www.americanexpress.com", RULES);
  const b = normalizePage(PAGE.replace("December 1, 2026", "12/08/2026"), "www.americanexpress.com", RULES);
  assert.equal(hashText(a), hashText(b));
});

test("tracking parameters do not change the normalized text", () => {
  const a = normalizePage("See https://x.com/a?utm_source=y&eep=1 for terms", "h", RULES);
  assert.equal(a, "See https://x.com/a for terms");
});

test("lines matching a listed pattern are dropped for that host and for all hosts", () => {
  const text = "Annual Fee $895\nApply with confidence today\nOffer ends 1/5";
  assert.equal(normalizePage(text, "www.americanexpress.com", RULES), "Annual Fee $895");
  assert.equal(normalizePage(text, "creditcards.chase.com", RULES), "Annual Fee $895\nApply with confidence today");
});

test("a fee change changes the hash", () => {
  const a = normalizePage(PAGE, "h", RULES);
  const b = normalizePage(PAGE.replace("$895", "$995"), "h", RULES);
  assert.notEqual(hashText(a), hashText(b));
});

test("navigation, header and footer are stripped from the HTML", () => {
  assert.equal(stripChrome("<nav>Menu</nav><main>Fee $95</main><footer>© Bank</footer><header>Top</header>"), "<main>Fee $95</main>");
});

test("the line diff lists removed and added lines in page order", () => {
  assert.deepEqual(lineDiff("a\nb\nc", "a\nc\nd"), { removed: ["b"], added: ["d"] });
});

test("the excerpt shows at most the given number of lines", () => {
  const diff = { removed: ["1", "2", "3"], added: ["4", "5"] };
  assert.equal(diffExcerpt(diff, 3), "- 1\n- 2\n- 3\n… 2 more changed lines");
});
```

Append to `pipelines/watch/live.test.ts`:

```ts
test("navigation and footer text are not part of the page text", async () => {
  const html = `<nav>Personal Business Sign in</nav>${LONG}<footer>Terms apply</footer>`;
  const read = await new LivePageReader(fetcher(200, html), renderer("")).read(target(false));
  assert.equal(read.ok && !read.text.includes("Sign in") && !read.text.includes("Terms apply"), true);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `node --import tsx --test pipelines/watch/normalize.test.ts pipelines/watch/live.test.ts`
Expected: FAIL — module `./normalize.js` not found; the live test fails on "Sign in".

- [ ] **Step 3: Implement**

`pipelines/watch/normalize.ts`:

```ts
import { createHash } from "node:crypto";

export interface NormalizeRules {
  drop_lines: Record<string, string[]>;
}

export interface LineDiff {
  removed: string[];
  added: string[];
}

const CHROME = /<(nav|header|footer)\b[\s\S]*?<\/\1>/gi;
const MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec";
const DATES = new RegExp(
  [`\\b(${MONTHS})\\.? \\d{1,2}(st|nd|rd|th)?,? \\d{4}\\b`, `\\b\\d{1,2} (${MONTHS}) \\d{4}\\b`, "\\b\\d{1,2}/\\d{1,2}/\\d{2,4}\\b", "\\b\\d{4}-\\d{2}-\\d{2}\\b"].join("|"),
  "gi",
);
const QUERY = /(https?:\/\/[^\s?#]+)[?#][^\s]*/g;

export function stripChrome(html: string): string {
  return html.replace(CHROME, "");
}

export function normalizePage(text: string, host: string, rules: NormalizeRules): string {
  const patterns = [...(rules.drop_lines["*"] ?? []), ...(rules.drop_lines[host] ?? [])].map((p) => new RegExp(p, "i"));
  return text
    .split("\n")
    .map((line) => line.replace(DATES, "").replace(QUERY, "$1").replace(/\s+/g, " ").trim())
    .filter((line) => line.length > 0 && !patterns.some((p) => p.test(line)))
    .join("\n");
}

export function hashText(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export function lineDiff(previous: string, next: string): LineDiff {
  const before = previous.split("\n");
  const after = next.split("\n");
  const kept = new Set(after);
  const had = new Set(before);
  return { removed: before.filter((l) => !kept.has(l)), added: after.filter((l) => !had.has(l)) };
}

export function diffExcerpt(diff: LineDiff, maxLines = 20): string {
  const lines = [...diff.removed.map((l) => `- ${l}`), ...diff.added.map((l) => `+ ${l}`)];
  const shown = lines.slice(0, maxLines);
  const rest = lines.length - shown.length;
  return rest > 0 ? `${shown.join("\n")}\n… ${rest} more changed lines` : shown.join("\n");
}
```

In `pipelines/watch/live.ts`, import `stripChrome` and change `const text = htmlToText(html);` to `const text = htmlToText(stripChrome(html));`.

`watch/normalize.json` (start small; add patterns when a page proves noisy):

```json
{
  "drop_lines": {
    "*": ["^Offer ends", "^Limited[- ]time offer", "^Last updated", "^©"]
  }
}
```

- [ ] **Step 4: Run the tests**

Run: `node --import tsx --test pipelines/watch/normalize.test.ts pipelines/watch/live.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add pipelines/watch/normalize.ts pipelines/watch/normalize.test.ts pipelines/watch/live.ts pipelines/watch/live.test.ts watch/normalize.json
git commit -m "feat: normalize, hash and diff watched page text"
```

---

### Task 3: Status branch, page text store and spend

**Files:**
- Create: `pipelines/watch/status.ts`, `pipelines/watch/status.test.ts`
- Create: `pipelines/watch/blob.ts`, `pipelines/watch/blob.test.ts`
- Create: `watch/config.json`
- Modify: `package.json` (dev dependency `aws4fetch` 1.0.20)

**Interfaces:**
- Consumes: `Run` from `pipelines/backfill/pr.ts`.
- Produces:
  - `interface PageStatus { hash: string | null; checked: string | null; changed: string | null; saved: string | null; failing: boolean; okStreak: number }`
  - `interface StatusData { lastVerified: Record<string, string>; pages: Record<string, PageStatus>; feedsSeen: Record<string, string>; spend: Record<string, number> }`
  - `emptyStatus(): StatusData`, `pageStatus(status, url): PageStatus` (creates a blank entry)
  - `interface StatusStore { load(): Promise<StatusData>; save(data: StatusData, message: string): Promise<void> }`
  - `class MemoryStatusStore`, `class DiskStatusStore(dir)`, `class GitStatusStore(run: Run, dir: string, branch = "status")`
  - `monthlyRoom(status, capUsd, today): number`, `recordSpend(status, today, usd): void`, `pruneSeen(status, today, days): void`, `daysBetween(from, to): number`
  - `interface WatchConfig { monthly_cap_usd: number; pages_run_usd: number; feeds_run_usd: number; stale_days: number; feeds_seen_days: number }`
  - `interface BlobStore { get(key: string): Promise<string | null>; put(key: string, text: string): Promise<void> }`
  - `blobKey(url: string): string`
  - `class MemoryBlobStore`, `class DiskBlobStore(dir)`, `class R2BlobStore(config: R2Config, fetchFn?)`
  - `interface R2Config { accountId: string; accessKeyId: string; secretAccessKey: string; bucket: string }`
  - `r2ConfigFromEnv(env = process.env): R2Config` (throws naming the missing variable)

- [ ] **Step 1: Install aws4fetch**

Run: `npm install --save-dev --save-exact aws4fetch@1.0.20`
Expected: `package.json` lists `"aws4fetch": "1.0.20"`. It is a single small file with no dependencies and is the client Cloudflare documents for R2.

- [ ] **Step 2: Write the failing tests**

`pipelines/watch/status.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DiskStatusStore, emptyStatus, GitStatusStore, monthlyRoom, pageStatus, pruneSeen, recordSpend } from "./status.js";

test("spend is recorded per month and the room left is the cap minus it", () => {
  const status = emptyStatus();
  recordSpend(status, "2026-12-03", 4.5);
  recordSpend(status, "2026-12-20", 1.25);
  recordSpend(status, "2027-01-02", 2);
  assert.equal(monthlyRoom(status, 30, "2026-12-28"), 24.25);
  assert.equal(monthlyRoom(status, 30, "2027-01-05"), 28);
});

test("the room left never goes below zero", () => {
  const status = emptyStatus();
  recordSpend(status, "2026-12-03", 31);
  assert.equal(monthlyRoom(status, 30, "2026-12-04"), 0);
});

test("seen posts older than the limit are dropped", () => {
  const status = emptyStatus();
  status.feedsSeen = { old: "2026-08-01", recent: "2026-11-20" };
  pruneSeen(status, "2026-12-01", 90);
  assert.deepEqual(Object.keys(status.feedsSeen), ["recent"]);
});

test("a page's status starts blank", () => {
  assert.deepEqual(pageStatus(emptyStatus(), "https://x"), { hash: null, checked: null, changed: null, saved: null, failing: false, okStreak: 0 });
});

test("the disk store round-trips status", async () => {
  const store = new DiskStatusStore(mkdtempSync(join(tmpdir(), "status-")));
  const status = emptyStatus();
  status.lastVerified["us/cards/amex/gold"] = "2026-12-01";
  await store.save(status, "watch: pages");
  assert.deepEqual(await store.load(), status);
});

test("the git store checks out the status branch, writes the four files and pushes", async () => {
  const calls: string[] = [];
  const run = async (command: string, args: string[]) => {
    calls.push(`${command} ${args.join(" ")}`);
    if (args.includes("--porcelain")) return " M pages.json\n";
    return "";
  };
  const dir = mkdtempSync(join(tmpdir(), "status-git-"));
  const store = new GitStatusStore(run, dir);
  await store.load();
  await store.save(emptyStatus(), "watch: pages 2026-12-01");
  assert.equal(calls[0], "git fetch origin status");
  assert.ok(calls.some((c) => c.startsWith(`git worktree add -B status ${dir} origin/status`)));
  assert.ok(calls.includes(`git -C ${dir} add last-verified.json pages.json feeds-seen.json spend.json`));
  assert.ok(calls.includes(`git -C ${dir} commit -m watch: pages 2026-12-01`));
  assert.ok(calls.includes(`git -C ${dir} push origin status`));
});

test("the git store starts an empty status branch when none exists", async () => {
  const calls: string[] = [];
  const run = async (command: string, args: string[]) => {
    calls.push(`${command} ${args.join(" ")}`);
    if (args[0] === "fetch") throw new Error("couldn't find remote ref status");
    return "";
  };
  const dir = mkdtempSync(join(tmpdir(), "status-git-"));
  assert.deepEqual(await new GitStatusStore(run, dir).load(), emptyStatus());
  assert.ok(calls.includes(`git worktree add --orphan -b status ${dir}`));
});
```

`pipelines/watch/blob.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { blobKey, DiskBlobStore, R2BlobStore, r2ConfigFromEnv } from "./blob.js";

const CONFIG = { accountId: "acct", accessKeyId: "AKID", secretAccessKey: "secret", bucket: "watch-pages" };

test("a page's key is the SHA-256 of its URL", () => {
  assert.match(blobKey("https://x"), /^[0-9a-f]{64}$/);
  assert.notEqual(blobKey("https://x"), blobKey("https://y"));
});

test("the disk store returns null for a missing page and the text after a put", async () => {
  const store = new DiskBlobStore(mkdtempSync(join(tmpdir(), "blobs-")));
  assert.equal(await store.get("k"), null);
  await store.put("k", "Annual Fee $95");
  assert.equal(await store.get("k"), "Annual Fee $95");
});

test("R2 puts are signed requests to the bucket's S3 endpoint", async () => {
  const seen: Request[] = [];
  const store = new R2BlobStore(CONFIG, async (request) => {
    seen.push(request);
    return new Response("", { status: 200 });
  });
  await store.put("abc", "text");
  assert.equal(seen[0].method, "PUT");
  assert.equal(seen[0].url, "https://acct.r2.cloudflarestorage.com/watch-pages/abc");
  assert.match(seen[0].headers.get("authorization") ?? "", /^AWS4-HMAC-SHA256 /);
});

test("an R2 404 is a missing page", async () => {
  const store = new R2BlobStore(CONFIG, async () => new Response("", { status: 404 }));
  assert.equal(await store.get("abc"), null);
});

test("other R2 errors fail loudly", async () => {
  const store = new R2BlobStore(CONFIG, async () => new Response("denied", { status: 403 }));
  await assert.rejects(store.get("abc"), /R2 GET abc failed: 403/);
});

test("a missing R2 setting is named", () => {
  assert.throws(() => r2ConfigFromEnv({ R2_ACCOUNT_ID: "a", R2_ACCESS_KEY_ID: "b", R2_SECRET_ACCESS_KEY: "c" }), /R2_BUCKET/);
});
```

- [ ] **Step 3: Run them to see them fail**

Run: `node --import tsx --test pipelines/watch/status.test.ts pipelines/watch/blob.test.ts`
Expected: FAIL — modules not found.

- [ ] **Step 4: Implement**

`pipelines/watch/status.ts`:

```ts
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { formatJson } from "../../src/canonical.js";
import type { Run } from "../backfill/pr.js";

export interface PageStatus {
  hash: string | null;
  checked: string | null;
  changed: string | null;
  saved: string | null;
  failing: boolean;
  okStreak: number;
}

export interface StatusData {
  lastVerified: Record<string, string>;
  pages: Record<string, PageStatus>;
  feedsSeen: Record<string, string>;
  spend: Record<string, number>;
}

export interface WatchConfig {
  monthly_cap_usd: number;
  pages_run_usd: number;
  feeds_run_usd: number;
  stale_days: number;
  feeds_seen_days: number;
}

export interface StatusStore {
  load(): Promise<StatusData>;
  save(data: StatusData, message: string): Promise<void>;
}

const FILES = { lastVerified: "last-verified.json", pages: "pages.json", feedsSeen: "feeds-seen.json", spend: "spend.json" } as const;
const DAY_MS = 86_400_000;

export function emptyStatus(): StatusData {
  return { lastVerified: {}, pages: {}, feedsSeen: {}, spend: {} };
}

export function pageStatus(status: StatusData, url: string): PageStatus {
  status.pages[url] ??= { hash: null, checked: null, changed: null, saved: null, failing: false, okStreak: 0 };
  return status.pages[url];
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
}

export function recordSpend(status: StatusData, today: string, usd: number): void {
  const month = today.slice(0, 7);
  status.spend[month] = Math.round(((status.spend[month] ?? 0) + usd) * 10_000) / 10_000;
}

export function monthlyRoom(status: StatusData, capUsd: number, today: string): number {
  return Math.max(0, capUsd - (status.spend[today.slice(0, 7)] ?? 0));
}

export function pruneSeen(status: StatusData, today: string, days: number): void {
  for (const [guid, seen] of Object.entries(status.feedsSeen)) {
    if (daysBetween(seen, today) > days) delete status.feedsSeen[guid];
  }
}

function readDir(dir: string): StatusData {
  const data = emptyStatus();
  for (const [field, file] of Object.entries(FILES) as [keyof StatusData, string][]) {
    const path = join(dir, file);
    if (existsSync(path)) Object.assign(data[field], JSON.parse(readFileSync(path, "utf-8")));
  }
  return data;
}

function writeDir(dir: string, data: StatusData): void {
  mkdirSync(dir, { recursive: true });
  for (const [field, file] of Object.entries(FILES) as [keyof StatusData, string][]) {
    writeFileSync(join(dir, file), formatJson(data[field]));
  }
}

export class MemoryStatusStore implements StatusStore {
  constructor(private data: StatusData = emptyStatus()) {}
  async load(): Promise<StatusData> {
    return structuredClone(this.data);
  }
  async save(data: StatusData): Promise<void> {
    this.data = structuredClone(data);
  }
}

export class DiskStatusStore implements StatusStore {
  constructor(private readonly dir: string) {}
  async load(): Promise<StatusData> {
    return readDir(this.dir);
  }
  async save(data: StatusData): Promise<void> {
    writeDir(this.dir, data);
  }
}

export class GitStatusStore implements StatusStore {
  constructor(
    private readonly run: Run,
    private readonly dir: string,
    private readonly branch = "status",
  ) {}

  async load(): Promise<StatusData> {
    try {
      await this.run("git", ["fetch", "origin", this.branch]);
      await this.run("git", ["worktree", "add", "-B", this.branch, this.dir, `origin/${this.branch}`]);
    } catch {
      await this.run("git", ["worktree", "add", "--orphan", "-b", this.branch, this.dir]);
    }
    return readDir(this.dir);
  }

  async save(data: StatusData, message: string): Promise<void> {
    writeDir(this.dir, data);
    await this.run("git", ["-C", this.dir, "add", ...Object.values(FILES)]);
    if ((await this.run("git", ["-C", this.dir, "status", "--porcelain"])).trim() === "") return;
    await this.run("git", ["-C", this.dir, "commit", "-m", message]);
    await this.run("git", ["-C", this.dir, "push", "origin", this.branch]);
  }
}
```

`pipelines/watch/blob.ts`:

```ts
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AwsClient } from "aws4fetch";

export interface BlobStore {
  get(key: string): Promise<string | null>;
  put(key: string, text: string): Promise<void>;
}

export interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
}

export function blobKey(url: string): string {
  return createHash("sha256").update(url).digest("hex");
}

export function r2ConfigFromEnv(env: Record<string, string | undefined> = process.env): R2Config {
  const need = (name: string): string => {
    const value = env[name];
    if (!value) throw new Error(`${name} is not set; the page watcher needs it to reach the R2 bucket`);
    return value;
  };
  return { accountId: need("R2_ACCOUNT_ID"), accessKeyId: need("R2_ACCESS_KEY_ID"), secretAccessKey: need("R2_SECRET_ACCESS_KEY"), bucket: need("R2_BUCKET") };
}

export class MemoryBlobStore implements BlobStore {
  private readonly blobs = new Map<string, string>();
  async get(key: string): Promise<string | null> {
    return this.blobs.get(key) ?? null;
  }
  async put(key: string, text: string): Promise<void> {
    this.blobs.set(key, text);
  }
}

export class DiskBlobStore implements BlobStore {
  constructor(private readonly dir: string) {}
  async get(key: string): Promise<string | null> {
    const path = join(this.dir, key);
    return existsSync(path) ? readFileSync(path, "utf-8") : null;
  }
  async put(key: string, text: string): Promise<void> {
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(join(this.dir, key), text);
  }
}

export class R2BlobStore implements BlobStore {
  private readonly client: AwsClient;

  constructor(
    private readonly config: R2Config,
    private readonly fetchFn: (request: Request) => Promise<Response> = (request) => fetch(request),
  ) {
    this.client = new AwsClient({ accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey, service: "s3", region: "auto" });
  }

  private url(key: string): string {
    return `https://${this.config.accountId}.r2.cloudflarestorage.com/${this.config.bucket}/${key}`;
  }

  async get(key: string): Promise<string | null> {
    const response = await this.fetchFn(await this.client.sign(this.url(key), { method: "GET" }));
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`R2 GET ${key} failed: ${response.status} ${await response.text()}`);
    return response.text();
  }

  async put(key: string, text: string): Promise<void> {
    const response = await this.fetchFn(await this.client.sign(this.url(key), { method: "PUT", body: text, headers: { "content-type": "text/plain; charset=utf-8" } }));
    if (!response.ok) throw new Error(`R2 PUT ${key} failed: ${response.status} ${await response.text()}`);
  }
}
```

`watch/config.json`:

```json
{
  "monthly_cap_usd": 30,
  "pages_run_usd": 10,
  "feeds_run_usd": 3,
  "stale_days": 14,
  "feeds_seen_days": 90
}
```

- [ ] **Step 5: Run the tests and typecheck**

Run: `node --import tsx --test pipelines/watch/status.test.ts pipelines/watch/blob.test.ts && npm run -s typecheck`
Expected: PASS; no type errors.

- [ ] **Step 6: Commit**

```bash
git add pipelines/watch/status.ts pipelines/watch/status.test.ts pipelines/watch/blob.ts pipelines/watch/blob.test.ts watch/config.json package.json package-lock.json
git commit -m "feat: keep watcher status on a branch and page text in R2"
```

---

### Task 4: Structured model calls and triage

**Files:**
- Modify: `pipelines/extract/budget.ts` (Haiku price)
- Test: `pipelines/extract/budget.test.ts`
- Create: `pipelines/watch/model.ts`, `pipelines/watch/model.test.ts`
- Create: `pipelines/watch/triage.ts`, `pipelines/watch/triage.test.ts`

**Interfaces:**
- Consumes: `Budget` (`pipelines/extract/budget.ts`), `ParseClient` (`pipelines/extract/claude.ts`), `LineDiff` (Task 2).
- Produces:
  - `SMALL_MODEL = "claude-haiku-5-5"`
  - `askStructured<T>(client: ParseClient, budget: Budget, req: { model: string; system: string; user: string; schema: z.ZodType<T>; maxTokens: number; where: string }): Promise<T>`
  - `triageSchema`, `type TriageResult = { verdict: "cosmetic" | "substantive"; reason: string }`
  - `interface TriageInput { name: string; url: string; diff: LineDiff; state: unknown }`
  - `interface Triage { judge(input: TriageInput): Promise<TriageResult> }`
  - `class ClaudeTriage implements Triage` — `constructor(client: ParseClient, budget: Budget)`
  - `class ScriptedTriage implements Triage` — `constructor(results: TriageResult[])`, `calls: TriageInput[]`
  - `triageMessage(input: TriageInput): string`

- [ ] **Step 1: Write the failing tests**

Append to `pipelines/extract/budget.test.ts`:

```ts
test("Haiku 5.5 is charged at its own price", () => {
  const budget = new Budget(1);
  const cost = budget.charge("claude-haiku-5-5", { input_tokens: 1_000_000, output_tokens: 1_000_000 });
  assert.equal(Math.round(cost * 100) / 100, 0.6);
});
```

`pipelines/watch/model.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { Budget, BudgetExceededError } from "../extract/budget.js";
import type { ParseClient } from "../extract/claude.js";
import { askStructured, SMALL_MODEL } from "./model.js";

function client(text: string, stop = "end_turn") {
  const requests: Record<string, unknown>[] = [];
  const fake = {
    beta: {
      messages: {
        create: async (body: Record<string, unknown>) => {
          requests.push(body);
          return { model: body.model, stop_reason: stop, usage: { input_tokens: 1000, output_tokens: 100 }, content: [{ type: "text", text }] };
        },
      },
    },
  } as unknown as ParseClient;
  return { fake, requests };
}

const REQ = { model: SMALL_MODEL, system: "s", user: "u", schema: z.object({ ok: z.boolean() }), maxTokens: 500, where: "test" };

test("the parsed answer is returned and the call is charged", async () => {
  const { fake } = client('{"ok":true}');
  const budget = new Budget(1);
  assert.deepEqual(await askStructured(fake, budget, REQ), { ok: true });
  assert.equal(budget.report().calls, 1);
});

test("Haiku requests carry no fallbacks", async () => {
  const { fake, requests } = client('{"ok":true}');
  await askStructured(fake, new Budget(1), REQ);
  assert.equal("fallbacks" in requests[0], false);
  assert.equal("betas" in requests[0], false);
});

test("a spent budget stops the call before it is made", async () => {
  const { fake, requests } = client('{"ok":true}');
  await assert.rejects(askStructured(fake, new Budget(0), REQ), BudgetExceededError);
  assert.equal(requests.length, 0);
});

test("a refusal fails with where it happened", async () => {
  const { fake } = client("", "refusal");
  await assert.rejects(askStructured(fake, new Budget(1), REQ), /refused for test/);
});
```

`pipelines/watch/triage.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { triageMessage } from "./triage.js";

const INPUT = { name: "Gold Card", url: "https://x/gold", diff: { removed: ["Annual Fee $325"], added: ["Annual Fee $350"] }, state: { annual_fee: { amount: 32500 } } };

test("the triage message carries the card, the diff and the current state", () => {
  const message = triageMessage(INPUT);
  assert.match(message, /Card: Gold Card/);
  assert.match(message, /- Annual Fee \$325\n\+ Annual Fee \$350/);
  assert.match(message, /"amount":32500/);
});

test("a very long diff is cut to 200 lines each way", () => {
  const long = { ...INPUT, diff: { removed: Array.from({ length: 500 }, (_, i) => `old ${i}`), added: [] } };
  const message = triageMessage(long);
  assert.match(message, /old 199\n/);
  assert.doesNotMatch(message, /old 200\n/);
  assert.match(message, /300 more removed lines/);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `node --import tsx --test pipelines/extract/budget.test.ts pipelines/watch/model.test.ts pipelines/watch/triage.test.ts`
Expected: FAIL — Haiku is charged at the Opus price; modules not found.

- [ ] **Step 3: Implement**

In `pipelines/extract/budget.ts`, extend the price table:

```ts
export const PRICES_USD_PER_MTOK: Readonly<Record<string, { input: number; output: number }>> = {
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
};
```

`pipelines/watch/model.ts`:

```ts
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import type { Budget } from "../extract/budget.js";
import type { ParseClient } from "../extract/claude.js";

export const SMALL_MODEL = "claude-haiku-5-5";

export async function askStructured<T>(
  client: ParseClient,
  budget: Budget,
  req: { model: string; system: string; user: string; schema: z.ZodType<T>; maxTokens: number; where: string },
): Promise<T> {
  budget.ensureRoom();
  const format = betaZodOutputFormat(req.schema as never);
  const response = await client.beta.messages.create({
    model: req.model,
    max_tokens: req.maxTokens,
    output_config: { format },
    system: req.system,
    messages: [{ role: "user", content: req.user }],
  });
  budget.charge(response.model, response.usage);
  if (response.stop_reason === "refusal") throw new Error(`Model refused for ${req.where}`);
  if (response.stop_reason === "max_tokens") throw new Error(`Model hit max_tokens for ${req.where}`);
  const text = response.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
  try {
    return format.parse(text) as T;
  } catch (error) {
    throw new Error(`Model returned no parseable output for ${req.where}: ${(error as Error).message}`);
  }
}
```

If `npm run typecheck` rejects `req.schema as never` for `betaZodOutputFormat`, type the parameter as `schema: z.ZodObject` and cast the result with `as T` — the call sites all pass `z.object(...)`.

`pipelines/watch/triage.ts`:

```ts
import { z } from "zod";
import type { Budget } from "../extract/budget.js";
import type { ParseClient } from "../extract/claude.js";
import { askStructured, SMALL_MODEL } from "./model.js";
import type { LineDiff } from "./normalize.js";

export const triageSchema = z.object({
  verdict: z.enum(["cosmetic", "substantive"]),
  reason: z.string().describe("One sentence: what changed"),
});

export type TriageResult = z.infer<typeof triageSchema>;

export interface TriageInput {
  name: string;
  url: string;
  diff: LineDiff;
  state: unknown;
}

export interface Triage {
  judge(input: TriageInput): Promise<TriageResult>;
}

const MAX_LINES = 200;

export const TRIAGE_SYSTEM_PROMPT = `You compare two versions of a credit card or rewards program web page and decide whether the change matters to the card's terms.

Answer "substantive" when any removed or added line states, or could state, the annual fee, the welcome offer (bonus, spend or months), an earn rate, the foreign transaction fee, the card's name or network, or a transfer partner or ratio.
Answer "cosmetic" when the change is only about other things: legal boilerplate, layout, navigation, promotions for other products, images, dates, or reworded text with the same values.
When you are not sure, answer "substantive".`;

function section(label: string, lines: string[], sign: string): string {
  const shown = lines.slice(0, MAX_LINES).map((l) => `${sign} ${l}`);
  const rest = lines.length - shown.length;
  return [label, ...shown, ...(rest > 0 ? [`(${rest} more ${label.toLowerCase().replace(":", "")} lines)`] : [])].join("\n");
}

export function triageMessage(input: TriageInput): string {
  return [
    `Card: ${input.name}`,
    `Page: ${input.url}`,
    `Current terms in our data: ${JSON.stringify(input.state)}`,
    "",
    section("Removed:", input.diff.removed, "-"),
    "",
    section("Added:", input.diff.added, "+"),
  ].join("\n");
}

export class ClaudeTriage implements Triage {
  constructor(
    private readonly client: ParseClient,
    private readonly budget: Budget,
  ) {}

  judge(input: TriageInput): Promise<TriageResult> {
    return askStructured(this.client, this.budget, {
      model: SMALL_MODEL,
      system: TRIAGE_SYSTEM_PROMPT,
      user: triageMessage(input),
      schema: triageSchema,
      maxTokens: 2000,
      where: `triage of ${input.url}`,
    });
  }
}

export class ScriptedTriage implements Triage {
  readonly calls: TriageInput[] = [];
  constructor(private readonly results: TriageResult[]) {}
  async judge(input: TriageInput): Promise<TriageResult> {
    this.calls.push(input);
    const next = this.results.shift();
    if (!next) throw new Error("ScriptedTriage ran out of answers");
    return next;
  }
}
```

- [ ] **Step 4: Run the tests and typecheck**

Run: `node --import tsx --test pipelines/extract/budget.test.ts pipelines/watch/model.test.ts pipelines/watch/triage.test.ts && npm run -s typecheck`
Expected: PASS; no type errors.

- [ ] **Step 5: Commit**

```bash
git add pipelines/extract/budget.ts pipelines/extract/budget.test.ts pipelines/watch/model.ts pipelines/watch/model.test.ts pipelines/watch/triage.ts pipelines/watch/triage.test.ts
git commit -m "feat: triage page changes with Haiku 5.5"
```

---

### Task 5: Compare extracted facts with the replayed state and build watcher events

**Files:**
- Modify: `pipelines/backfill/changes.ts` (export a wording-blind comparison)
- Create: `pipelines/watch/compare.ts`, `pipelines/watch/compare.test.ts`

**Interfaces:**
- Consumes: `TrackedValues` (`pipelines/backfill/observe.ts`), `eventKey`, `shortQuote`, `windowStart` (`pipelines/backfill/assemble.ts`), `Change` (`src/pointer.ts`), `Timeline` (`src/replay.ts`).
- Produces:
  - `sameIgnoringWording(a: unknown, b: unknown): boolean` (in `changes.ts`)
  - `diffState(state: Record<string, unknown>, observed: TrackedValues, earnKnown: boolean): Change[]`
  - `interface WatchEventContext { url: string; archiveUrl: string | null; quotes: Map<string, string>; lastChecked: string; today: string }`
  - `watchEvents(timeline: Timeline, changes: Change[], ctx: WatchEventContext): Timeline`

- [ ] **Step 1: Write the failing tests**

`pipelines/watch/compare.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Timeline } from "../../src/replay.js";
import { diffState, watchEvents } from "./compare.js";

const fee = (amount: number) => ({ amount, currency: "USD", tax_included: null, first_year_waived: false, waiver_condition: null });
const rate = (points: number, label = `${points}x`) => ({ label, category: "dining", points, per: { amount: 100, currency: "USD" }, rounding: null, cap: null, channel: "any", rotating: false, auto_top_category: false });
const STATE = { network: "amex", annual_fee: fee(32500), fx_fee_bps: 0, earn: { dining: rate(4) }, offers: { public: { tiers: [] } } };

test("an unchanged page produces no changes", () => {
  const observed = new Map<string, unknown>([["/annual_fee", fee(32500)], ["/earn/dining", rate(4)]]);
  assert.deepEqual(diffState(STATE, observed, true), []);
});

test("an earn rate with new wording but the same points is not a change", () => {
  const observed = new Map<string, unknown>([["/earn/dining", rate(4, "4X Membership Rewards points at restaurants")]]);
  assert.deepEqual(diffState(STATE, observed, true), []);
});

test("a new fee is a set from the current fee", () => {
  const observed = new Map<string, unknown>([["/annual_fee", fee(35000)]]);
  assert.deepEqual(diffState(STATE, observed, true), [{ op: "set", path: "/annual_fee", from: fee(32500), to: fee(35000) }]);
});

test("a value the page does not state is not a removal", () => {
  assert.deepEqual(diffState(STATE, new Map(), false), []);
});

test("an earn rate missing from a page that lists rates is removed, and a new one added", () => {
  const travel = { ...rate(3), category: "travel" };
  const observed = new Map<string, unknown>([["/earn/travel", travel]]);
  assert.deepEqual(diffState(STATE, observed, true), [
    { op: "remove", path: "/earn/dining", from: rate(4) },
    { op: "add", path: "/earn/travel", to: travel },
  ]);
});

test("an offer on a card with no offers sets the whole offers object", () => {
  const offer = { tiers: [{ months: 3 }] };
  const observed = new Map<string, unknown>([["/offers/public", offer]]);
  assert.deepEqual(diffState({ ...STATE, offers: null }, observed, false), [{ op: "set", path: "/offers", from: null, to: { public: offer } }]);
});

const TIMELINE: Timeline = {
  $schema: "x",
  id: "us/cards/amex/gold",
  initial: { effective: "2024-07-25", state: STATE, sources: [] },
  events: [],
};
const CTX = { url: "https://x/gold", archiveUrl: "https://web.archive.org/web/20261207060000/https://x/gold", quotes: new Map([["/annual_fee", "Annual Fee $350"]]), lastChecked: "2026-11-30", today: "2026-12-07" };

test("a change becomes an event dated from the last check to today, citing the page", () => {
  const out = watchEvents(TIMELINE, [{ op: "set", path: "/annual_fee", from: fee(32500), to: fee(35000) }], CTX);
  assert.deepEqual(out.events[0], {
    key: "2026-12-annual-fee",
    announced: null,
    effective: { not_before: "2026-11-30", not_after: "2026-12-07" },
    audience: "new",
    changes: [{ op: "set", path: "/annual_fee", from: fee(32500), to: fee(35000) }],
    sources: [{ url: "https://x/gold", archive_url: CTX.archiveUrl, type: "primary", kind: "official-page", accessed: "2026-12-07", quote: "Annual Fee $350" }],
    note: "Seen by the watcher on 2026-12-07; the page was unchanged when last checked on 2026-11-30.",
  });
});

test("a change seen the same day as the last check gets a single date", () => {
  const out = watchEvents(TIMELINE, [{ op: "set", path: "/fx_fee_bps", from: 0, to: 300 }], { ...CTX, lastChecked: "2026-12-07" });
  assert.equal(out.events[0].effective, "2026-12-07");
});

test("the original timeline is left untouched", () => {
  watchEvents(TIMELINE, [{ op: "set", path: "/fx_fee_bps", from: 0, to: 300 }], CTX);
  assert.equal(TIMELINE.events.length, 0);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `node --import tsx --test pipelines/watch/compare.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

In `pipelines/backfill/changes.ts`, add below `same`:

```ts
export function sameIgnoringWording(a: unknown, b: unknown): boolean {
  return deepEqual(withoutWording(a), withoutWording(b));
}
```

`pipelines/watch/compare.ts`:

```ts
import type { Change } from "../../src/pointer.js";
import type { Source, Timeline } from "../../src/replay.js";
import { eventKey, shortQuote, windowStart } from "../backfill/assemble.js";
import { sameIgnoringWording } from "../backfill/changes.js";
import type { TrackedValues } from "../backfill/observe.js";

export interface WatchEventContext {
  url: string;
  archiveUrl: string | null;
  quotes: Map<string, string>;
  lastChecked: string;
  today: string;
}

const SCALARS = ["/network", "/annual_fee", "/fx_fee_bps"];

function earnOf(observed: TrackedValues): Record<string, unknown> {
  return Object.fromEntries([...observed].filter(([p]) => p.startsWith("/earn/")).map(([p, v]) => [p.slice("/earn/".length), v]));
}

export function diffState(state: Record<string, unknown>, observed: TrackedValues, earnKnown: boolean): Change[] {
  const changes: Change[] = [];
  for (const path of SCALARS) {
    if (!observed.has(path)) continue;
    const current = state[path.slice(1)] ?? null;
    const seen = observed.get(path);
    if (!sameIgnoringWording(current, seen)) changes.push({ op: "set", path, from: current, to: seen });
  }
  if (observed.has("/offers/public")) {
    const seen = observed.get("/offers/public");
    const offers = state.offers as { public?: unknown } | null | undefined;
    if (!offers) changes.push({ op: "set", path: "/offers", from: state.offers ?? null, to: { public: seen } });
    else if (!("public" in offers)) changes.push({ op: "add", path: "/offers/public", to: seen });
    else if (!sameIgnoringWording(offers.public, seen)) changes.push({ op: "set", path: "/offers/public", from: offers.public, to: seen });
  }
  if (earnKnown) {
    const seen = earnOf(observed);
    const earn = state.earn as Record<string, unknown> | null | undefined;
    if (!earn) {
      changes.push({ op: "set", path: "/earn", from: state.earn ?? null, to: seen });
    } else {
      for (const key of [...new Set([...Object.keys(earn), ...Object.keys(seen)])].sort()) {
        const path = `/earn/${key}`;
        if (!(key in seen)) changes.push({ op: "remove", path, from: earn[key] });
        else if (!(key in earn)) changes.push({ op: "add", path, to: seen[key] });
        else if (!sameIgnoringWording(earn[key], seen[key])) changes.push({ op: "set", path, from: earn[key], to: seen[key] });
      }
    }
  }
  return changes;
}

function quoteFor(quotes: Map<string, string>, path: string): string | null {
  const key = path === "/offers" ? "/offers/public" : path;
  const quote = quotes.get(key) ?? (path === "/earn" ? [...quotes].find(([p]) => p.startsWith("/earn/"))?.[1] : undefined);
  return quote ? shortQuote(quote) : null;
}

export function watchEvents(timeline: Timeline, changes: Change[], ctx: WatchEventContext): Timeline {
  const next = structuredClone(timeline);
  const used = new Set(next.events.map((e) => e.key));
  const effective = ctx.lastChecked === ctx.today ? ctx.today : { not_before: ctx.lastChecked, not_after: ctx.today };
  for (const change of changes) {
    const source: Source = { url: ctx.url, archive_url: ctx.archiveUrl, type: "primary", kind: "official-page", accessed: ctx.today, quote: quoteFor(ctx.quotes, change.path) };
    next.events.push({
      key: eventKey(effective, change.path, used),
      announced: null,
      effective,
      audience: "new",
      changes: [change],
      sources: [source],
      note: `Seen by the watcher on ${ctx.today}; the page was unchanged when last checked on ${ctx.lastChecked}.`,
    });
  }
  next.events.sort((a, b) => windowStart(a.effective).localeCompare(windowStart(b.effective)));
  return next;
}
```

- [ ] **Step 4: Run the tests**

Run: `node --import tsx --test pipelines/watch/compare.test.ts pipelines/backfill/changes.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add pipelines/backfill/changes.ts pipelines/watch/compare.ts pipelines/watch/compare.test.ts
git commit -m "feat: turn differences from the live page into watcher events"
```

---

### Task 6: Forge (issues and PRs) and Wayback saves

**Files:**
- Create: `pipelines/watch/forge.ts`, `pipelines/watch/forge.test.ts`
- Create: `pipelines/watch/wayback-save.ts`, `pipelines/watch/wayback-save.test.ts`

**Interfaces:**
- Consumes: `Run` (`pipelines/backfill/pr.ts`), `USER_AGENT` (`pipelines/fetch/http.ts`).
- Produces:
  - `WATCH_LABEL = "watcher"`, `LEAD_LABEL = "lead"`
  - `interface IssueRef { number: number; title: string }`
  - `interface PrInput { branch: string; file: string; content: string; title: string; body: string }`
  - `interface Forge { openIssues(label: string): Promise<IssueRef[]>; createIssue(title: string, body: string, labels: string[]): Promise<number>; commentIssue(n: number, body: string): Promise<void>; closeIssue(n: number, comment: string): Promise<void>; openPrFile(branch: string, file: string): Promise<string | null>; upsertPr(input: PrInput): Promise<string> }`
  - `upsertIssue(forge, title, body, labels = [WATCH_LABEL]): Promise<number>`
  - `closeIssueTitled(forge, title, comment): Promise<boolean>`
  - `class MemoryForge implements Forge` — public `issues: { number; title; body; labels; open; comments: string[] }[]`, `prs: Map<string, { content: string; title: string; bodies: string[] }>`
  - `class GhForge implements Forge` — `constructor(run: Run, base = "main")`
  - `type SaveFetch = (url: string, init: { redirect: "manual"; headers: Record<string, string> }) => Promise<{ status: number; headers: { get(name: string): string | null } }>`
  - `savePage(url: string, fetchFn?: SaveFetch): Promise<string | null>`

- [ ] **Step 1: Write the failing tests**

`pipelines/watch/forge.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { closeIssueTitled, GhForge, MemoryForge, upsertIssue } from "./forge.js";

test("an issue is created once and commented on after that", async () => {
  const forge = new MemoryForge();
  await upsertIssue(forge, "Stale: us/cards/amex/gold", "first");
  await upsertIssue(forge, "Stale: us/cards/amex/gold", "second");
  assert.equal(forge.issues.length, 1);
  assert.deepEqual(forge.issues[0].comments, ["second"]);
  assert.deepEqual(forge.issues[0].labels, ["watcher"]);
});

test("closing by title closes only the open issue with that title", async () => {
  const forge = new MemoryForge();
  await upsertIssue(forge, "Stale: a", "x");
  await upsertIssue(forge, "Stale: b", "x");
  assert.equal(await closeIssueTitled(forge, "Stale: a", "verified again"), true);
  assert.deepEqual(forge.issues.map((i) => i.open), [false, true]);
  assert.equal(await closeIssueTitled(forge, "Stale: a", "again"), false);
});

test("a PR is created once and updated after that, with the latest content", async () => {
  const forge = new MemoryForge();
  await forge.upsertPr({ branch: "watch/x", file: "data/x.json", content: "v1", title: "watch: x", body: "b1" });
  assert.equal(await forge.openPrFile("watch/x", "data/x.json"), "v1");
  await forge.upsertPr({ branch: "watch/x", file: "data/x.json", content: "v2", title: "watch: x", body: "b2" });
  assert.deepEqual(forge.prs.get("watch/x"), { content: "v2", title: "watch: x", bodies: ["b1", "b2"] });
});

test("gh: a new PR is a draft on a fresh branch from the base", async () => {
  const calls: string[] = [];
  const run = async (command: string, args: string[]) => {
    calls.push(`${command} ${args.join(" ")}`);
    if (args[0] === "pr" && args[1] === "list") return "[]";
    if (args[0] === "pr" && args[1] === "create") return "https://github.com/o/r/pull/9\n";
    return "";
  };
  const writes: [string, string][] = [];
  const forge = new GhForge(run, "main", (path, content) => writes.push([path, content]));
  const url = await forge.upsertPr({ branch: "watch/us-cards-amex-gold", file: "data/us/cards/amex/gold.json", content: "{}", title: "watch: us/cards/amex/gold", body: "evidence" });
  assert.equal(url, "https://github.com/o/r/pull/9");
  assert.ok(calls.includes("git switch -C watch/us-cards-amex-gold origin/main"));
  assert.deepEqual(writes, [["data/us/cards/amex/gold.json", "{}"]]);
  assert.ok(calls.some((c) => c.startsWith("gh pr create --draft --base main --head watch/us-cards-amex-gold")));
  assert.equal(calls.at(-1), "git switch main");
});

test("gh: an open PR gets a new commit on its branch and a comment", async () => {
  const calls: string[] = [];
  const run = async (command: string, args: string[]) => {
    calls.push(`${command} ${args.join(" ")}`);
    if (args[0] === "pr" && args[1] === "list") return '[{"number":7,"url":"https://github.com/o/r/pull/7"}]';
    return "";
  };
  const forge = new GhForge(run, "main", () => undefined);
  const url = await forge.upsertPr({ branch: "watch/x", file: "data/x.json", content: "{}", title: "watch: x", body: "more" });
  assert.equal(url, "https://github.com/o/r/pull/7");
  assert.ok(calls.includes("git switch -C watch/x origin/watch/x"));
  assert.ok(calls.includes("gh pr comment 7 --body more"));
  assert.equal(calls.some((c) => c.startsWith("gh pr create")), false);
});
```

`pipelines/watch/wayback-save.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { savePage } from "./wayback-save.js";

const response = (status: number, headers: Record<string, string>) => ({ status, headers: { get: (n: string) => headers[n.toLowerCase()] ?? null } });

test("a save returns the archived copy's URL from the redirect", async () => {
  const url = await savePage("https://x/gold", async () => response(302, { location: "https://web.archive.org/web/20261207060102/https://x/gold" }));
  assert.equal(url, "https://web.archive.org/web/20261207060102/https://x/gold");
});

test("a relative content-location is made absolute", async () => {
  const url = await savePage("https://x/gold", async () => response(200, { "content-location": "/web/20261207060102/https://x/gold" }));
  assert.equal(url, "https://web.archive.org/web/20261207060102/https://x/gold");
});

test("a refused or failed save returns null", async () => {
  assert.equal(await savePage("https://x", async () => response(429, {})), null);
  assert.equal(await savePage("https://x", async () => { throw new Error("timeout"); }), null);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `node --import tsx --test pipelines/watch/forge.test.ts pipelines/watch/wayback-save.test.ts`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement**

`pipelines/watch/forge.ts`:

```ts
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Run } from "../backfill/pr.js";

export const WATCH_LABEL = "watcher";
export const LEAD_LABEL = "lead";

export interface IssueRef {
  number: number;
  title: string;
}

export interface PrInput {
  branch: string;
  file: string;
  content: string;
  title: string;
  body: string;
}

export interface Forge {
  openIssues(label: string): Promise<IssueRef[]>;
  createIssue(title: string, body: string, labels: string[]): Promise<number>;
  commentIssue(n: number, body: string): Promise<void>;
  closeIssue(n: number, comment: string): Promise<void>;
  openPrFile(branch: string, file: string): Promise<string | null>;
  upsertPr(input: PrInput): Promise<string>;
}

export async function upsertIssue(forge: Forge, title: string, body: string, labels: string[] = [WATCH_LABEL]): Promise<number> {
  const existing = (await forge.openIssues(WATCH_LABEL)).find((i) => i.title === title);
  if (existing) {
    await forge.commentIssue(existing.number, body);
    return existing.number;
  }
  return forge.createIssue(title, body, labels);
}

export async function closeIssueTitled(forge: Forge, title: string, comment: string): Promise<boolean> {
  const existing = (await forge.openIssues(WATCH_LABEL)).find((i) => i.title === title);
  if (!existing) return false;
  await forge.closeIssue(existing.number, comment);
  return true;
}

export class MemoryForge implements Forge {
  readonly issues: { number: number; title: string; body: string; labels: string[]; open: boolean; comments: string[] }[] = [];
  readonly prs = new Map<string, { content: string; title: string; bodies: string[] }>();

  async openIssues(label: string): Promise<IssueRef[]> {
    return this.issues.filter((i) => i.open && i.labels.includes(label)).map(({ number, title }) => ({ number, title }));
  }
  async createIssue(title: string, body: string, labels: string[]): Promise<number> {
    const number = this.issues.length + 1;
    this.issues.push({ number, title, body, labels, open: true, comments: [] });
    return number;
  }
  async commentIssue(n: number, body: string): Promise<void> {
    this.issues[n - 1].comments.push(body);
  }
  async closeIssue(n: number, comment: string): Promise<void> {
    this.issues[n - 1].comments.push(comment);
    this.issues[n - 1].open = false;
  }
  async openPrFile(branch: string): Promise<string | null> {
    return this.prs.get(branch)?.content ?? null;
  }
  async upsertPr(input: PrInput): Promise<string> {
    const pr = this.prs.get(input.branch);
    if (pr) {
      pr.content = input.content;
      pr.bodies.push(input.body);
    } else {
      this.prs.set(input.branch, { content: input.content, title: input.title, bodies: [input.body] });
    }
    return `memory://${input.branch}`;
  }
}

type WriteFile = (path: string, content: string) => void;

const writeWithDirs: WriteFile = (path, content) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
};

export class GhForge implements Forge {
  constructor(
    private readonly run: Run,
    private readonly base = "main",
    private readonly write: WriteFile = writeWithDirs,
  ) {}

  async openIssues(label: string): Promise<IssueRef[]> {
    return JSON.parse(await this.run("gh", ["issue", "list", "--label", label, "--state", "open", "--limit", "500", "--json", "number,title"])) as IssueRef[];
  }

  async createIssue(title: string, body: string, labels: string[]): Promise<number> {
    const url = await this.run("gh", ["issue", "create", "--title", title, "--body", body, ...labels.flatMap((l) => ["--label", l])]);
    return Number(url.trim().split("/").at(-1));
  }

  async commentIssue(n: number, body: string): Promise<void> {
    await this.run("gh", ["issue", "comment", String(n), "--body", body]);
  }

  async closeIssue(n: number, comment: string): Promise<void> {
    await this.run("gh", ["issue", "close", String(n), "--comment", comment]);
  }

  private async openPr(branch: string): Promise<{ number: number; url: string } | null> {
    const list = JSON.parse(await this.run("gh", ["pr", "list", "--head", branch, "--state", "open", "--json", "number,url"])) as { number: number; url: string }[];
    return list[0] ?? null;
  }

  async openPrFile(branch: string, file: string): Promise<string | null> {
    if (!(await this.openPr(branch))) return null;
    await this.run("git", ["fetch", "origin", branch]);
    return this.run("git", ["show", `origin/${branch}:${file}`]);
  }

  async upsertPr(input: PrInput): Promise<string> {
    const open = await this.openPr(input.branch);
    await this.run("git", ["fetch", "origin", open ? input.branch : this.base]);
    await this.run("git", ["switch", "-C", input.branch, `origin/${open ? input.branch : this.base}`]);
    try {
      this.write(input.file, input.content);
      await this.run("git", ["add", input.file]);
      await this.run("git", ["commit", "-m", input.title]);
      await this.run("git", ["push", "-u", "origin", input.branch]);
      if (open) {
        await this.run("gh", ["pr", "comment", String(open.number), "--body", input.body]);
        return open.url;
      }
      const url = await this.run("gh", ["pr", "create", "--draft", "--base", this.base, "--head", input.branch, "--title", input.title, "--body", input.body, "--label", WATCH_LABEL]);
      return url.trim();
    } finally {
      await this.run("git", ["switch", this.base]);
    }
  }
}
```

`pipelines/watch/wayback-save.ts`:

```ts
import { USER_AGENT } from "../fetch/http.js";

export type SaveFetch = (
  url: string,
  init: { redirect: "manual"; headers: Record<string, string> },
) => Promise<{ status: number; headers: { get(name: string): string | null } }>;

const ARCHIVED = /\/web\/\d{14}\/.+/;

export async function savePage(url: string, fetchFn: SaveFetch = (u, init) => fetch(u, init)): Promise<string | null> {
  try {
    const response = await fetchFn(`https://web.archive.org/save/${url}`, { redirect: "manual", headers: { "user-agent": USER_AGENT } });
    if (response.status >= 400) return null;
    const where = response.headers.get("location") ?? response.headers.get("content-location");
    const match = where ? ARCHIVED.exec(where) : null;
    return match ? `https://web.archive.org${match[0]}` : null;
  } catch {
    return null;
  }
}
```

- [ ] **Step 4: Run the tests and typecheck**

Run: `node --import tsx --test pipelines/watch/forge.test.ts pipelines/watch/wayback-save.test.ts && npm run -s typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add pipelines/watch/forge.ts pipelines/watch/forge.test.ts pipelines/watch/wayback-save.ts pipelines/watch/wayback-save.test.ts
git commit -m "feat: open and update watcher issues and draft PRs, and save pages to Wayback"
```

---

### Task 7: The page check and a whole page run

**Files:**
- Create: `pipelines/watch/check.ts`, `pipelines/watch/check.test.ts`

**Interfaces:**
- Consumes: everything from Tasks 1–6; `Extractor` (`pipelines/backfill/observe.ts`), `toCardFacts` (`pipelines/extract/facts.ts`), `trackedValues`, `factQuotes` (`pipelines/backfill/observe.ts`), `branchFor` (`pipelines/backfill/pr.ts`), `checkTimeline` (`pipelines/backfill/assemble.ts`), `formatJson` (`src/canonical.ts`), `replay` (`src/replay.ts`), `BudgetExceededError`.
- Produces:
  - `interface PageDeps { pages: LivePages; blobs: BlobStore; triage: Triage; extractor: Extractor; forge: Forge; status: StatusData; rules: NormalizeRules; validator: SchemaValidator; categories: [string, ...string[]]; today: string; save: (url: string) => Promise<string | null>; readMain: (file: string) => string; log: (line: string) => void }`
  - `type PageOutcome = "unchanged" | "baseline" | "cosmetic" | "verified" | "changed" | "program-change" | "failed" | "deferred"`
  - `checkPage(target: WatchTarget, deps: PageDeps): Promise<PageOutcome>`
  - `currentTimeline(target: WatchTarget, deps: Pick<PageDeps, "forge" | "readMain">): Promise<Timeline>`
  - `runPages(targets: WatchTarget[], deps: PageDeps, config: WatchConfig, budgetSpent: () => number): Promise<Map<string, PageOutcome>>` (runs every target, then freshness, then the cap issue)
  - Titles: `failureTitle(url)` = `Watch failure: <url>`, `staleTitle(id)` = `Stale: <id>`, `capTitle(month)` = `Model budget reached for <YYYY-MM>`, `programTitle(id)` = `Program page changed: <id>`

- [ ] **Step 1: Write the failing tests**

`pipelines/watch/check.test.ts`:

```ts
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
```

- [ ] **Step 2: Run them to see them fail**

Run: `node --import tsx --test pipelines/watch/check.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

`pipelines/watch/check.ts`:

```ts
import { formatJson } from "../../src/canonical.js";
import { replay, type Timeline } from "../../src/replay.js";
import type { SchemaValidator } from "../../src/schema.js";
import { checkTimeline } from "../backfill/assemble.js";
import { factQuotes, trackedValues, type Extractor } from "../backfill/observe.js";
import { branchFor } from "../backfill/pr.js";
import { BudgetExceededError } from "../extract/budget.js";
import { toCardFacts } from "../extract/facts.js";
import { blobKey, type BlobStore } from "./blob.js";
import { diffState, watchEvents } from "./compare.js";
import { closeIssueTitled, upsertIssue, type Forge } from "./forge.js";
import type { LivePages } from "./live.js";
import { diffExcerpt, hashText, lineDiff, normalizePage, type LineDiff, type NormalizeRules } from "./normalize.js";
import { daysBetween, pageStatus, type StatusData, type WatchConfig } from "./status.js";
import type { WatchTarget } from "./targets.js";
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
  log: (line: string) => void;
}

export type PageOutcome = "unchanged" | "baseline" | "cosmetic" | "verified" | "changed" | "program-change" | "failed" | "deferred";

const CLOSE_AFTER_SUCCESSES = 3;

export const failureTitle = (url: string): string => `Watch failure: ${url}`;
export const staleTitle = (id: string): string => `Stale: ${id}`;
export const capTitle = (month: string): string => `Model budget reached for ${month}`;
export const programTitle = (id: string): string => `Program page changed: ${id}`;

class PageProblem extends Error {}

export async function currentTimeline(target: WatchTarget, deps: Pick<PageDeps, "forge" | "readMain">): Promise<Timeline> {
  const onPr = await deps.forge.openPrFile(branchFor(target.id, "watch"), target.file);
  return JSON.parse(onPr ?? deps.readMain(target.file)) as Timeline;
}

function prBody(target: WatchTarget, ctx: { reason: string; diff: LineDiff | null; archiveUrl: string | null; lastChecked: string; today: string; changes: string[] }): string {
  return [
    `The watcher saw a change on ${target.url} on ${ctx.today} (last unchanged check: ${ctx.lastChecked}).`,
    "",
    `**Why it was checked:** ${ctx.reason}`,
    `**Wayback copy:** ${ctx.archiveUrl ?? "the save failed; the issuer page is cited without an archive link"}`,
    "",
    "**Changes:**",
    ...ctx.changes.map((c) => `- ${c}`),
    ...(ctx.diff ? ["", "**Changed lines (excerpt):**", "```diff", diffExcerpt(ctx.diff), "```"] : []),
  ].join("\n");
}

async function compareWithData(
  target: WatchTarget,
  text: string,
  deps: PageDeps,
  ctx: { reason: string; diff: LineDiff | null; archiveUrl: string | null; lastChecked: string },
): Promise<"verified" | "changed"> {
  const timeline = await currentTimeline(target, deps);
  const state = replay(timeline, "new").state as Record<string, unknown>;
  const { extracted } = await deps.extractor.extract(text, { cardName: target.name, pageUrl: target.url, snapshotDate: deps.today, categories: deps.categories });
  if (!extracted.is_card_page) throw new PageProblem("the page doesn't look like this card's page; the site may have served something else");
  const facts = toCardFacts(extracted, target.program ?? "");
  const changes = diffState(state, trackedValues(facts), facts.earn !== undefined);
  if (changes.length === 0) return "verified";
  const updated = watchEvents(timeline, changes, { url: target.url, archiveUrl: ctx.archiveUrl, quotes: factQuotes(extracted), lastChecked: ctx.lastChecked, today: deps.today });
  const issues = checkTimeline(deps.validator, updated);
  if (issues.length > 0) throw new PageProblem(`the change would break the timeline: ${issues[0]}`);
  const url = await deps.forge.upsertPr({
    branch: branchFor(target.id, "watch"),
    file: target.file,
    content: formatJson(updated),
    title: `watch: ${target.id}`,
    body: prBody(target, { ...ctx, today: deps.today, changes: changes.map((c) => `${c.op} ${c.path}`) }),
  });
  deps.log(`${target.id}: change → ${url}`);
  return "changed";
}

function markOk(target: WatchTarget, deps: PageDeps): Promise<boolean> | null {
  const page = pageStatus(deps.status, target.url);
  page.checked = deps.today;
  page.okStreak += 1;
  if (target.kind === "card") deps.status.lastVerified[target.id] = deps.today;
  if (page.failing && page.okStreak >= CLOSE_AFTER_SUCCESSES) {
    page.failing = false;
    return closeIssueTitled(deps.forge, failureTitle(target.url), `Read successfully ${CLOSE_AFTER_SUCCESSES} times in a row; closing.`);
  }
  return null;
}

async function markFailed(target: WatchTarget, deps: PageDeps, reason: string): Promise<"failed"> {
  const page = pageStatus(deps.status, target.url);
  page.failing = true;
  page.okStreak = 0;
  await upsertIssue(deps.forge, failureTitle(target.url), `${deps.today}: ${target.id} could not be checked: ${reason}`);
  return "failed";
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
      await markOk(target, deps);
      return "unchanged";
    }
    if (page.hash === null) {
      if (target.kind === "card") await compareWithData(target, read.text, deps, { reason: "first check by the watcher", diff: null, archiveUrl: null, lastChecked: deps.today });
      await store();
      await markOk(target, deps);
      return "baseline";
    }
    const lastChecked = page.checked ?? deps.today;
    const previous = await deps.blobs.get(blobKey(target.url));
    const diff = lineDiff(previous ?? "", normalized);
    const verdict = previous === null ? { verdict: "substantive" as const, reason: "no earlier copy of the page was stored" } : await deps.triage.judge({ name: target.name, url: target.url, diff, state: replay(await currentTimeline(target, deps), "new").state });
    const archiveUrl = await deps.save(target.url);
    page.saved = archiveUrl ? deps.today : page.saved;
    let outcome: PageOutcome;
    if (verdict.verdict === "cosmetic") {
      outcome = "cosmetic";
    } else if (target.kind === "program") {
      await upsertIssue(deps.forge, programTitle(target.id), [`${deps.today}: ${verdict.reason}`, "", "```diff", diffExcerpt(diff), "```"].join("\n"));
      outcome = "program-change";
    } else {
      outcome = await compareWithData(target, read.text, deps, { reason: verdict.reason, diff, archiveUrl, lastChecked });
    }
    await store();
    await markOk(target, deps);
    return outcome;
  } catch (error) {
    if (error instanceof BudgetExceededError) {
      deps.log(`${target.url}: deferred (${error.message})`);
      return "deferred";
    }
    return markFailed(target, deps, (error as Error).message);
  }
}

export async function runPages(targets: WatchTarget[], deps: PageDeps, config: WatchConfig, budgetSpent: () => number): Promise<Map<string, PageOutcome>> {
  const outcomes = new Map<string, PageOutcome>();
  for (const target of targets) {
    const outcome = await checkPage(target, deps);
    outcomes.set(target.url, outcome);
    deps.log(`${outcome.padEnd(14)} ${target.url}`);
  }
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
```

Two notes for the implementer:
- In the cosmetic test, `seen()` stores the hash of the normalized `OLD_PAGE`, so the new page's hash differs and triage runs. Check `markOk` is awaited correctly (`await markOk(...)` handles the `null` return).
- If `currentTimeline` for the triage state reads the PR file, the `MemoryForge` returns the PR content when one is open. That is the intended behavior.

- [ ] **Step 4: Run the tests and typecheck**

Run: `node --import tsx --test pipelines/watch/check.test.ts && npm run -s typecheck`
Expected: PASS (13 tests). If the "substantive change with a new fee" test fails on `checkTimeline`, print `issues` and fix the fixture state, not the check: the fixture must be a valid card (compare with `data/us/cards/amex/gold.json`'s initial state).

- [ ] **Step 5: Run the whole suite**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail)"`
Expected: `fail 0`.

- [ ] **Step 6: Commit**

```bash
git add pipelines/watch/check.ts pipelines/watch/check.test.ts
git commit -m "feat: check watched pages, open PRs for changes and issues for failures and stale cards"
```

---

### Task 8: The page watcher script and workflow, then go live

**Files:**
- Create: `scripts/watch-pages.ts`
- Create: `.github/workflows/watch-pages.yml`
- Modify: `package.json` (script `watch:pages`)

**Interfaces:**
- Consumes: `runPages`, `PageDeps` (Task 7); `GitStatusStore`, `DiskStatusStore`, `R2BlobStore`, `DiskBlobStore`, `r2ConfigFromEnv`, `recordSpend`, `monthlyRoom` (Task 3); `GhForge`, `MemoryForge` (Task 6); `ClaudeTriage` (Task 4); `ClaudeExtractor` (`pipelines/extract/claude.ts`); `savePage` (Task 6); `LivePageReader`, `watchTargets` (Task 1).
- Produces:
  - `scripts/watch-common.ts`: `interface WatchContext { root: string; today: string; dryRun: boolean; config: WatchConfig; status: StatusData; budget: Budget; client: Anthropic; forge: Forge; renderer: PlaywrightRenderer; deps: PageDeps; targets: WatchTarget[]; readJson<T>(path: string): T; log(line: string): void }` and `openWatch(opts: { runBudgetUsd: (config: WatchConfig) => number; onlyCard?: string }): Promise<WatchContext>`, `closeWatch(ctx: WatchContext, message: string): Promise<void>`
  - `npm run watch:pages -- [--card <id>] [--dry-run]`

- [ ] **Step 1: Write the shared setup and the page script**

`scripts/watch-common.ts` (used by the page and feed scripts):

```ts
import Anthropic from "@anthropic-ai/sdk";
import { execFile } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { createSchemaValidator } from "../src/schema.js";
import type { Run } from "../pipelines/backfill/pr.js";
import { Budget } from "../pipelines/extract/budget.js";
import { ClaudeExtractor } from "../pipelines/extract/claude.js";
import { DiskCache } from "../pipelines/fetch/cache.js";
import { PoliteFetcher } from "../pipelines/fetch/http.js";
import { PlaywrightRenderer } from "../pipelines/render/playwright.js";
import { DiskBlobStore, R2BlobStore, r2ConfigFromEnv } from "../pipelines/watch/blob.js";
import type { PageDeps } from "../pipelines/watch/check.js";
import { GhForge, MemoryForge, type Forge } from "../pipelines/watch/forge.js";
import { LivePageReader } from "../pipelines/watch/live.js";
import type { NormalizeRules } from "../pipelines/watch/normalize.js";
import { DiskStatusStore, GitStatusStore, monthlyRoom, recordSpend, type StatusData, type StatusStore, type WatchConfig } from "../pipelines/watch/status.js";
import { watchTargets, type HostsConfig, type WatchTarget } from "../pipelines/watch/targets.js";
import { ClaudeTriage } from "../pipelines/watch/triage.js";
import { savePage } from "../pipelines/watch/wayback-save.js";

export interface WatchContext {
  root: string;
  today: string;
  dryRun: boolean;
  config: WatchConfig;
  status: StatusData;
  statusStore: StatusStore;
  budget: Budget;
  client: Anthropic;
  forge: Forge;
  renderer: PlaywrightRenderer;
  fetcher: PoliteFetcher;
  deps: PageDeps;
  targets: WatchTarget[];
  lines: string[];
  readJson<T>(path: string): T;
  log(line: string): void;
}

export async function openWatch(opts: { runBudgetUsd: (config: WatchConfig) => number; onlyCard?: string }): Promise<WatchContext> {
  const root = join(import.meta.dirname, "..");
  const dryRun = process.argv.includes("--dry-run");
  const readJson = <T>(path: string): T => JSON.parse(readFileSync(join(root, path), "utf-8")) as T;
  const config = readJson<WatchConfig>("watch/config.json");
  const exec = promisify(execFile);
  const run: Run = async (command, args) => (await exec(command, args, { cwd: root, maxBuffer: 64 * 1024 * 1024 })).stdout;
  const today = new Date().toISOString().slice(0, 10);
  const lines: string[] = [];
  const log = (line: string) => {
    lines.push(line);
    console.log(line);
  };
  const statusStore: StatusStore = dryRun ? new DiskStatusStore(join(root, ".cache/watch/status")) : new GitStatusStore(run, join(tmpdir(), `open-points-status-${process.pid}`));
  const status = await statusStore.load();
  const budget = new Budget(Math.min(opts.runBudgetUsd(config), monthlyRoom(status, config.monthly_cap_usd, today)));
  const client = new Anthropic();
  const forge: Forge = dryRun ? new MemoryForge() : new GhForge(run);
  const renderer = new PlaywrightRenderer();
  const fetcher = new PoliteFetcher({ cache: new DiskCache(mkdtempSync(join(tmpdir(), "watch-fetch-"))) });
  const targets = watchTargets(root, readJson<HostsConfig>("watch/hosts.json")).filter((t) => !opts.onlyCard || t.id === opts.onlyCard);
  if (targets.length === 0) throw new Error(opts.onlyCard ? `No watched pages for ${opts.onlyCard}` : "No watched pages");
  const deps: PageDeps = {
    pages: new LivePageReader(fetcher, renderer),
    blobs: dryRun ? new DiskBlobStore(join(root, ".cache/watch/blobs")) : new R2BlobStore(r2ConfigFromEnv()),
    triage: new ClaudeTriage(client, budget),
    extractor: new ClaudeExtractor(client, budget),
    forge,
    status,
    rules: readJson<NormalizeRules>("watch/normalize.json"),
    validator: createSchemaValidator(),
    categories: Object.keys(readJson<{ categories: object }>("data/global/taxonomy/categories.json").categories) as [string, ...string[]],
    today,
    save: dryRun ? async () => null : (url) => savePage(url),
    readMain: (file) => readFileSync(join(root, file), "utf-8"),
    log,
  };
  return { root, today, dryRun, config, status, statusStore, budget, client, forge, renderer, fetcher, deps, targets, lines, readJson, log };
}

export async function closeWatch(ctx: WatchContext, message: string): Promise<void> {
  await ctx.renderer.close();
  recordSpend(ctx.status, ctx.today, ctx.budget.spent);
  await ctx.statusStore.save(ctx.status, message);
  const cost = ctx.budget.report();
  ctx.log(`Model calls ${cost.calls}, $${cost.usd.toFixed(2)}; month so far $${(ctx.status.spend[ctx.today.slice(0, 7)] ?? 0).toFixed(2)} of $${ctx.config.monthly_cap_usd}`);
  if (ctx.dryRun && ctx.forge instanceof MemoryForge) {
    for (const issue of ctx.forge.issues) ctx.log(`[dry run] issue: ${issue.title}\n${[issue.body, ...issue.comments].join("\n---\n")}`);
    for (const [branch, pr] of ctx.forge.prs) ctx.log(`[dry run] PR ${branch}: ${pr.title}\n${pr.bodies.at(-1)}`);
  }
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\`\`\`\n${ctx.lines.join("\n")}\n\`\`\`\n`);
}
```

`scripts/watch-pages.ts`:

```ts
import { runPages } from "../pipelines/watch/check.js";
import { closeWatch, openWatch } from "./watch-common.js";

const cardIndex = process.argv.indexOf("--card");
const ctx = await openWatch({ runBudgetUsd: (c) => c.pages_run_usd, onlyCard: cardIndex >= 0 ? process.argv[cardIndex + 1] : undefined });
try {
  await runPages(ctx.targets, ctx.deps, ctx.config, () => ctx.budget.spent);
} finally {
  await closeWatch(ctx, `watch: pages ${ctx.today}`);
}
```

Add to `package.json` scripts: `"watch:pages": "tsx scripts/watch-pages.ts"`.

- [ ] **Step 2: Typecheck**

Run: `npm run -s typecheck`
Expected: no errors.

- [ ] **Step 3: Dry-run one card locally (about $0.07)**

Run: `rm -rf .cache/watch && npx tsx --env-file=../iexj/.env scripts/watch-pages.ts --card us/cards/amex/platinum --dry-run`
Expected: `baseline https://www.americanexpress.com/us/credit-cards/card/platinum/`, one model call, no `[dry run] PR` line (the stored data matches the live page; if a PR appears, read its body: either the page really changed since the backfill, or extraction disagrees with the data — note which in the ledger).

Run it again: `npx tsx --env-file=../iexj/.env scripts/watch-pages.ts --card us/cards/amex/platinum --dry-run`
Expected: `unchanged …`, zero model calls.

- [ ] **Step 4: Write the workflow**

`.github/workflows/watch-pages.yml`:

```yaml
name: Watch pages

on:
  schedule:
    - cron: "0 6 * * 1"
  workflow_dispatch:
    inputs:
      card:
        description: "Check one card only (for example us/cards/amex/gold)"
        required: false

permissions:
  contents: write
  pull-requests: write
  issues: write

concurrency:
  group: watch
  cancel-in-progress: false

jobs:
  pages:
    runs-on: ubuntu-latest
    timeout-minutes: 60
    steps:
      - uses: actions/checkout@v5
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v5
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: |
          git config user.name "open-points watcher"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
      - run: npx tsx scripts/watch-pages.ts ${CARD:+--card "$CARD"}
        env:
          CARD: ${{ inputs.card }}
          GH_TOKEN: ${{ github.token }}
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
          R2_ACCOUNT_ID: ${{ secrets.R2_ACCOUNT_ID }}
          R2_ACCESS_KEY_ID: ${{ secrets.R2_ACCESS_KEY_ID }}
          R2_SECRET_ACCESS_KEY: ${{ secrets.R2_SECRET_ACCESS_KEY }}
          R2_BUCKET: ${{ secrets.R2_BUCKET }}
```

The shared `concurrency` group keeps page and feed runs from pushing to the `status` branch at the same time.

- [ ] **Step 5: Commit**

```bash
git add scripts/watch-common.ts scripts/watch-pages.ts .github/workflows/watch-pages.yml package.json
git commit -m "feat: run the page watcher weekly from GitHub Actions"
```

- [ ] **Step 6: Go live — stop and ask the user first**

This step touches the user's Cloudflare account, repo secrets and `main`. Ask before each part:
1. **R2:** create a private bucket `open-points-watch` and an R2 API token with object read and write on that bucket only (Cloudflare dashboard → R2, or the Cloudflare MCP tools if the user agrees).
2. **Secrets:** set the five secrets with `gh secret set`. For the API key, pipe the value straight from `../iexj/.env` without printing it: `grep '^ANTHROPIC_API_KEY=' ../iexj/.env | cut -d= -f2- | gh secret set ANTHROPIC_API_KEY`.
3. **Labels:** `gh label create watcher --color 1d76db` and `gh label create lead --color fbca04`.
4. **Merge** the branch to `main` (scheduled workflows only run from the default branch), then start the first run: `gh workflow run watch-pages.yml`, then `gh run watch` it.

Expected first run: 22 `baseline` lines (19 cards, 3 programs; no card has a terms link yet), about 19 model calls (about $1.50), a `status` branch with four files, no failure issues. Ledger the run URL and the date: the 3-week clock in the parent spec starts here.

---

### Task 9: Read feeds and classify posts

**Files:**
- Create: `pipelines/watch/feeds.ts`, `pipelines/watch/feeds.test.ts`
- Create: `watch/feeds.json`

**Interfaces:**
- Consumes: `askStructured`, `SMALL_MODEL` (Task 4), `decodeEntities`, `htmlToText` (`pipelines/text/text.ts`), `StatusData` (Task 3).
- Produces:
  - `interface FeedItem { guid: string; title: string; link: string; summary: string; published: string | null }`
  - `parseFeed(xml: string): FeedItem[]` (RSS 2.0 and Atom)
  - `newItems(items: FeedItem[], status: StatusData): FeedItem[]`
  - `POST_KINDS = ["card-change", "new-card", "transfer-bonus", "transfer-partner", "devaluation", "other"] as const`
  - `classificationSchema`, `type Classification = { in_scope: boolean; kind: (typeof POST_KINDS)[number]; card_ids: string[] }`
  - `interface Tracked { id: string; name: string }`
  - `interface FeedClassifier { classify(item: FeedItem, tracked: Tracked[]): Promise<Classification> }`
  - `class ClaudeFeedClassifier implements FeedClassifier` — `constructor(client: ParseClient, budget: Budget)`
  - `class ScriptedClassifier implements FeedClassifier` — `constructor(results: Classification[])`
  - `classifyMessage(item: FeedItem, tracked: Tracked[]): string`
  - `interface FeedSource { name: string; url: string }`

- [ ] **Step 1: Write the failing tests**

`pipelines/watch/feeds.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyStatus } from "./status.js";
import { classifyMessage, newItems, parseFeed } from "./feeds.js";

const RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>DoC</title>
<item><title>Amex Gold Annual Fee Going To $350</title><link>https://www.doctorofcredit.com/amex-gold-350/</link>
<guid isPermaLink="false">https://www.doctorofcredit.com/?p=1</guid><pubDate>Mon, 07 Dec 2026 14:00:00 +0000</pubDate>
<description><![CDATA[<p>The fee goes up &amp; more.</p>]]></description></item>
<item><title>Bank bonus</title><link>https://www.doctorofcredit.com/bank/</link><description>x</description></item>
</channel></rss>`;

const ATOM = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><entry><title type="html">Chase Sapphire news</title>
<link rel="alternate" href="https://example.com/csr"/><id>tag:example.com,2026:csr</id><updated>2026-12-07T10:00:00Z</updated><summary>Summary text</summary></entry></feed>`;

test("RSS items are parsed with guid, link, plain-text summary and date", () => {
  const [first, second] = parseFeed(RSS);
  assert.deepEqual(first, { guid: "https://www.doctorofcredit.com/?p=1", title: "Amex Gold Annual Fee Going To $350", link: "https://www.doctorofcredit.com/amex-gold-350/", summary: "The fee goes up & more.", published: "2026-12-07" });
  assert.equal(second.guid, "https://www.doctorofcredit.com/bank/");
});

test("Atom entries are parsed", () => {
  assert.deepEqual(parseFeed(ATOM), [{ guid: "tag:example.com,2026:csr", title: "Chase Sapphire news", link: "https://example.com/csr", summary: "Summary text", published: "2026-12-07" }]);
});

test("posts already seen are skipped", () => {
  const status = emptyStatus();
  status.feedsSeen["https://www.doctorofcredit.com/?p=1"] = "2026-12-06";
  assert.deepEqual(newItems(parseFeed(RSS), status).map((i) => i.title), ["Bank bonus"]);
});

test("the classification message lists the tracked cards with their ids", () => {
  const message = classifyMessage(parseFeed(RSS)[0], [{ id: "us/cards/amex/gold", name: "American Express Gold Card" }]);
  assert.match(message, /us\/cards\/amex\/gold: American Express Gold Card/);
  assert.match(message, /Title: Amex Gold Annual Fee Going To \$350/);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `node --import tsx --test pipelines/watch/feeds.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

`pipelines/watch/feeds.ts`:

```ts
import { z } from "zod";
import type { Budget } from "../extract/budget.js";
import type { ParseClient } from "../extract/claude.js";
import { decodeEntities, htmlToText } from "../text/text.js";
import { askStructured, SMALL_MODEL } from "./model.js";
import type { StatusData } from "./status.js";

export interface FeedItem {
  guid: string;
  title: string;
  link: string;
  summary: string;
  published: string | null;
}

export interface FeedSource {
  name: string;
  url: string;
}

export interface Tracked {
  id: string;
  name: string;
}

export const POST_KINDS = ["card-change", "new-card", "transfer-bonus", "transfer-partner", "devaluation", "other"] as const;

export const classificationSchema = z.object({
  in_scope: z.boolean().describe("true if the post reports a change to a credit card's terms, a new travel card, a transfer bonus or partner change, or a program devaluation"),
  kind: z.enum(POST_KINDS),
  card_ids: z.array(z.string()).describe("ids from the tracked list that the post is about; empty if none"),
});

export type Classification = z.infer<typeof classificationSchema>;

export interface FeedClassifier {
  classify(item: FeedItem, tracked: Tracked[]): Promise<Classification>;
}

const CDATA = /^<!\[CDATA\[([\s\S]*?)\]\]>$/;

function tag(block: string, name: string): string | null {
  const match = new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, "i").exec(block);
  if (!match) return null;
  const inner = match[1].trim();
  return CDATA.exec(inner)?.[1] ?? inner;
}

function text(value: string | null): string {
  return value === null ? "" : htmlToText(decodeEntities(value)).replace(/\n/g, " ").trim();
}

function isoDate(value: string | null): string | null {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time).toISOString().slice(0, 10);
}

export function parseFeed(xml: string): FeedItem[] {
  const rss = [...xml.matchAll(/<item\b[\s\S]*?<\/item>/gi)].map((m) => m[0]);
  if (rss.length > 0) {
    return rss.map((block) => {
      const link = text(tag(block, "link"));
      return { guid: text(tag(block, "guid")) || link, title: text(tag(block, "title")), link, summary: text(tag(block, "description")), published: isoDate(tag(block, "pubDate")) };
    });
  }
  return [...xml.matchAll(/<entry\b[\s\S]*?<\/entry>/gi)].map((m) => {
    const block = m[0];
    const link = /<link\b[^>]*rel="alternate"[^>]*href="([^"]+)"/i.exec(block)?.[1] ?? /<link\b[^>]*href="([^"]+)"/i.exec(block)?.[1] ?? "";
    return { guid: text(tag(block, "id")) || link, title: text(tag(block, "title")), link, summary: text(tag(block, "summary") ?? tag(block, "content")), published: isoDate(tag(block, "updated") ?? tag(block, "published")) };
  });
}

export function newItems(items: FeedItem[], status: StatusData): FeedItem[] {
  return items.filter((item) => !(item.guid in status.feedsSeen));
}

export const CLASSIFY_SYSTEM_PROMPT = `You sort posts from points-and-miles blogs for a dataset of travel credit cards and rewards programs.

A post is in scope when it reports: a change to a credit card's annual fee, welcome offer, earn rates or foreign transaction fee; a new travel credit card; a transfer bonus; a new or removed transfer partner or ratio change; or a program devaluation.
Deals for specific merchants, bank account bonuses, trip reports, news about airlines or hotels that does not change a card or program, and opinion pieces are out of scope.
List in card_ids only ids from the tracked list that the post is about. Do not invent ids.`;

export function classifyMessage(item: FeedItem, tracked: Tracked[]): string {
  return [
    "Tracked cards and programs:",
    ...tracked.map((t) => `- ${t.id}: ${t.name}`),
    "",
    `Title: ${item.title}`,
    `Link: ${item.link}`,
    `Summary: ${item.summary.slice(0, 2000)}`,
  ].join("\n");
}

export class ClaudeFeedClassifier implements FeedClassifier {
  constructor(
    private readonly client: ParseClient,
    private readonly budget: Budget,
  ) {}

  classify(item: FeedItem, tracked: Tracked[]): Promise<Classification> {
    return askStructured(this.client, this.budget, {
      model: SMALL_MODEL,
      system: CLASSIFY_SYSTEM_PROMPT,
      user: classifyMessage(item, tracked),
      schema: classificationSchema,
      maxTokens: 2000,
      where: `classification of ${item.link}`,
    });
  }
}

export class ScriptedClassifier implements FeedClassifier {
  constructor(private readonly results: Classification[]) {}
  async classify(): Promise<Classification> {
    const next = this.results.shift();
    if (!next) throw new Error("ScriptedClassifier ran out of answers");
    return next;
  }
}
```

`watch/feeds.json` (check each URL returns a feed with `curl -sI` before committing; a 404 means the site moved its feed):

```json
[
  { "name": "Doctor of Credit", "url": "https://www.doctorofcredit.com/feed/" },
  { "name": "One Mile at a Time", "url": "https://onemileatatime.com/feed/" },
  { "name": "Frequent Miler", "url": "https://frequentmiler.com/feed/" },
  { "name": "Prince of Travel", "url": "https://princeoftravel.com/feed/" }
]
```

- [ ] **Step 4: Run the tests**

Run: `node --import tsx --test pipelines/watch/feeds.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add pipelines/watch/feeds.ts pipelines/watch/feeds.test.ts watch/feeds.json
git commit -m "feat: read blog feeds and classify posts with Haiku 5.5"
```

---

### Task 10: Handle feed posts, the feed script and workflow

**Files:**
- Create: `pipelines/watch/posts.ts`, `pipelines/watch/posts.test.ts`
- Create: `scripts/watch-feeds.ts`, `.github/workflows/watch-feeds.yml`
- Modify: `package.json` (script `watch:feeds`)

**Interfaces:**
- Consumes: `checkPage`, `currentTimeline`, `PageDeps` (Task 7); `FeedItem`, `Classification`, `FeedClassifier`, `Tracked`, `parseFeed`, `newItems` (Task 9); `checkLead` (`pipelines/leads/check.ts`), `applyLeads`, `LeadOutcome` (`pipelines/leads/apply.ts`), `leadsMarkdown` (`pipelines/leads/report.ts`), `leadsSchema`, `Lead`, `ConfirmedLead` (`pipelines/leads/types.ts`), `RobotsGate` (`pipelines/leads/robots.ts`), `askStructured` (Task 4), `EXTRACTION_MODEL`.
- Produces:
  - `interface PostLeadExtractor { extract(post: { url: string; text: string }, card: { name: string }, today: string): Promise<Lead[]> }`
  - `class ClaudePostLeadExtractor implements PostLeadExtractor` — `constructor(client: ParseClient, budget: Budget)`
  - `interface PostDeps { page: PageDeps; targets: WatchTarget[]; readPost(url: string): Promise<string | null>; leads: PostLeadExtractor; program: (id: string) => string }`
  - `leadIssueTitle(item: FeedItem): string` = `Lead: <title>`
  - `handlePost(item: FeedItem, verdict: Classification, deps: PostDeps): Promise<"ignored" | "pr" | "issue">`
  - `runFeeds(feeds: FeedSource[], deps: PostDeps & { fetchFeed(url: string): Promise<string | null>; classifier: FeedClassifier; tracked: Tracked[] }, config: WatchConfig): Promise<void>`

- [ ] **Step 1: Write the failing tests**

`pipelines/watch/posts.test.ts` (reuses the page-check fixtures; export `deps`, `seen`, `OLD_PAGE`, `NEW_PAGE`, `CARD`, `extraction` from `check.test.ts` by moving them into `pipelines/watch/fixtures.ts` first, and import them in both test files):

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Lead } from "../leads/types.js";
import type { FeedItem } from "./feeds.js";
import { CARD, deps, OLD_PAGE, seen } from "./fixtures.js";
import { handlePost, type PostDeps } from "./posts.js";

const POST: FeedItem = { guid: "g1", title: "Amex Gold fee going to $350", link: "https://blog.test/gold-350", summary: "", published: "2026-12-07" };
const POST_TEXT = `${"On December 3, 2026 the Amex Gold annual fee went from $325 to $350 for new applicants. ".repeat(10)}`;
const LEAD: Lead = { path: "/annual_fee", audience: "new", date: "2026-12-03", from: { amount_minor: 32500, points: null, spend_minor: null, months: null, bps: null }, to: { amount_minor: 35000, points: null, spend_minor: null, months: null, bps: null }, source_url: POST.link, source_kind: "blog", quote: null };

function postDeps(over: Partial<PostDeps> = {}) {
  const page = deps();
  const d: PostDeps = { page, targets: [CARD], readPost: async () => POST_TEXT, leads: { extract: async () => [LEAD] }, program: () => "us/programs/amex-mr", ...over };
  return { d, page };
}

test("an out-of-scope post does nothing", async () => {
  const { d, page } = postDeps();
  assert.equal(await handlePost(POST, { in_scope: false, kind: "other", card_ids: [] }, d), "ignored");
  assert.equal(page.forge.issues.length + page.forge.prs.size, 0);
});

test("a post about a tracked card re-checks its page, then its lead narrows the watcher's window", async () => {
  const { d, page } = postDeps();
  await seen(page, OLD_PAGE, "2026-11-30");
  assert.equal(await handlePost(POST, { in_scope: true, kind: "card-change", card_ids: ["us/cards/amex/gold"] }, d), "pr");
  const timeline = JSON.parse(page.forge.prs.get("watch/us-cards-amex-gold")?.content ?? "{}");
  assert.equal(timeline.events[0].effective, "2026-12-03");
  assert.equal(timeline.events[0].sources.at(-1).url, POST.link);
});

test("a post whose leads apply to nothing becomes a lead issue with the reasons", async () => {
  const { d, page } = postDeps({ leads: { extract: async () => [{ ...LEAD, date: "2020-01-01" }] } });
  await seen(page, OLD_PAGE, "2026-11-30");
  page.pages = { read: async () => ({ ok: true, text: OLD_PAGE }) };
  assert.equal(await handlePost(POST, { in_scope: true, kind: "card-change", card_ids: ["us/cards/amex/gold"] }, d), "issue");
  assert.equal(page.forge.issues[0].title, "Lead: Amex Gold fee going to $350");
  assert.deepEqual(page.forge.issues[0].labels, ["watcher", "lead"]);
});

test("a new-card post becomes a lead issue without any page check", async () => {
  const { d, page } = postDeps();
  assert.equal(await handlePost({ ...POST, title: "New Citi card" }, { in_scope: true, kind: "new-card", card_ids: [] }, d), "issue");
  assert.equal(page.extractCalls.length, 0);
});

test("the same post handled twice opens one issue and adds no duplicate events", async () => {
  const { d, page } = postDeps({ leads: { extract: async () => [{ ...LEAD, date: "2020-01-01" }] } });
  page.pages = { read: async () => ({ ok: true, text: OLD_PAGE }) };
  await seen(page, OLD_PAGE, "2026-11-30");
  const verdict = { in_scope: true, kind: "card-change" as const, card_ids: ["us/cards/amex/gold"] };
  await handlePost(POST, verdict, d);
  await handlePost(POST, verdict, d);
  assert.equal(page.forge.issues.length, 1);
});

test("ids the classifier made up are ignored", async () => {
  const { d, page } = postDeps();
  assert.equal(await handlePost(POST, { in_scope: true, kind: "card-change", card_ids: ["us/cards/amex/made-up"] }, d), "issue");
  assert.equal(page.extractCalls.length, 0);
});
```

- [ ] **Step 2: Move the shared fixtures and run the tests to see them fail**

Move `CARD`, `PROGRAM`, `RULES`, `fee`, `TIMELINE`, `GOLD_STATE`, `OLD_PAGE`, `NEW_PAGE`, `extraction`, `deps`, `seen` from `check.test.ts` into `pipelines/watch/fixtures.ts` (exported), and import them in `check.test.ts`.

Run: `node --import tsx --test pipelines/watch/check.test.ts pipelines/watch/posts.test.ts`
Expected: `check.test.ts` still PASSES; `posts.test.ts` FAILS — module `./posts.js` not found.

- [ ] **Step 3: Implement**

`pipelines/watch/posts.ts`:

```ts
import { formatJson } from "../../src/canonical.js";
import { branchFor } from "../backfill/pr.js";
import { BudgetExceededError, type Budget } from "../extract/budget.js";
import { EXTRACTION_MODEL, type ParseClient } from "../extract/claude.js";
import { applyLeads } from "../leads/apply.js";
import { checkLead } from "../leads/check.js";
import { leadsMarkdown } from "../leads/report.js";
import { leadsSchema, type ConfirmedLead, type Lead } from "../leads/types.js";
import { capTitle, checkPage, currentTimeline, type PageDeps } from "./check.js";
import type { Classification, FeedClassifier, FeedItem, FeedSource, Tracked } from "./feeds.js";
import { newItems, parseFeed } from "./feeds.js";
import { LEAD_LABEL, upsertIssue, WATCH_LABEL } from "./forge.js";
import { askStructured } from "./model.js";
import { pruneSeen, type WatchConfig } from "./status.js";
import type { WatchTarget } from "./targets.js";

export interface PostLeadExtractor {
  extract(post: { url: string; text: string }, card: { name: string }, today: string): Promise<Lead[]>;
}

export interface PostDeps {
  page: PageDeps;
  targets: WatchTarget[];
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
  const body = [`${item.link}`, "", `Kind: ${verdict.kind}`, item.summary ? `\n> ${item.summary.slice(0, 500)}` : "", ...details].join("\n");
  await upsertIssue(deps.page.forge, leadIssueTitle(item), body, [WATCH_LABEL, LEAD_LABEL]);
  return "issue";
}

export async function handlePost(item: FeedItem, verdict: Classification, deps: PostDeps): Promise<"ignored" | "pr" | "issue"> {
  if (!verdict.in_scope) return "ignored";
  const cardIds = verdict.card_ids.filter((id) => deps.targets.some((t) => t.kind === "card" && t.id === id));
  if (verdict.kind !== "card-change" || cardIds.length === 0) return issueFor(item, verdict, deps, []);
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
    } else {
      details.push("", report);
    }
  }
  return opened ? "pr" : issueFor(item, verdict, deps, details);
}

export async function runFeeds(
  feeds: FeedSource[],
  deps: PostDeps & { fetchFeed(url: string): Promise<string | null>; classifier: FeedClassifier; tracked: Tracked[] },
  config: WatchConfig,
): Promise<void> {
  const { status, today, forge, log } = deps.page;
  pruneSeen(status, today, config.feeds_seen_days);
  for (const feed of feeds) {
    const xml = await deps.fetchFeed(feed.url);
    if (xml === null) {
      await upsertIssue(forge, `Feed failure: ${feed.name}`, `${today}: ${feed.url} could not be read.`);
      continue;
    }
    for (const item of newItems(parseFeed(xml), status)) {
      try {
        const verdict = await deps.classifier.classify(item, deps.tracked);
        const result = await handlePost(item, verdict, deps);
        log(`${result.padEnd(8)} ${item.title}`);
        status.feedsSeen[item.guid] = today;
      } catch (error) {
        if (error instanceof BudgetExceededError) {
          await upsertIssue(forge, capTitle(today.slice(0, 7)), `${today}: the model budget ran out while reading feeds; unread posts will be read next run.`);
          return;
        }
        log(`failed   ${item.title}: ${(error as Error).message}`);
      }
    }
  }
}
```

Why the second "same post" call stays at one issue and no duplicate events: `upsertIssue` comments on the open issue with the same title, and `applyLeads` reports an already-cited source as `already-applied`.

`scripts/watch-feeds.ts`:

```ts
import { RobotsGate } from "../pipelines/leads/robots.js";
import { htmlToText } from "../pipelines/text/text.js";
import { ClaudeFeedClassifier, type FeedSource } from "../pipelines/watch/feeds.js";
import { ClaudePostLeadExtractor, runFeeds } from "../pipelines/watch/posts.js";
import { closeWatch, openWatch } from "./watch-common.js";

const ctx = await openWatch({ runBudgetUsd: (c) => c.feeds_run_usd });
const robots = new RobotsGate(ctx.fetcher);
const tracked = [...new Map(ctx.targets.map((t) => [t.id, { id: t.id, name: t.name }])).values()];
const programs = new Map(ctx.targets.filter((t) => t.program).map((t) => [t.id, t.program as string]));
try {
  await runFeeds(
    ctx.readJson<FeedSource[]>("watch/feeds.json"),
    {
      page: ctx.deps,
      targets: ctx.targets,
      tracked,
      classifier: new ClaudeFeedClassifier(ctx.client, ctx.budget),
      leads: new ClaudePostLeadExtractor(ctx.client, ctx.budget),
      program: (id) => programs.get(id) ?? "",
      fetchFeed: async (url) => {
        const response = await ctx.fetcher.get(url);
        return response.status === 200 ? response.body : null;
      },
      readPost: async (url) => {
        if (!(await robots.allowed(url))) return null;
        const response = await ctx.fetcher.get(url);
        return response.status === 200 ? htmlToText(response.body) : null;
      },
    },
    ctx.config,
  );
} finally {
  await closeWatch(ctx, `watch: feeds ${ctx.today}`);
}
```

Add `"watch:feeds": "tsx scripts/watch-feeds.ts"` to `package.json`.

`.github/workflows/watch-feeds.yml`:

```yaml
name: Watch feeds

on:
  schedule:
    - cron: "30 6 * * *"
  workflow_dispatch:

permissions:
  contents: write
  pull-requests: write
  issues: write

concurrency:
  group: watch
  cancel-in-progress: false

jobs:
  feeds:
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@v5
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v5
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: |
          git config user.name "open-points watcher"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
      - run: npx tsx scripts/watch-feeds.ts
        env:
          GH_TOKEN: ${{ github.token }}
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
          R2_ACCOUNT_ID: ${{ secrets.R2_ACCOUNT_ID }}
          R2_ACCESS_KEY_ID: ${{ secrets.R2_ACCESS_KEY_ID }}
          R2_SECRET_ACCESS_KEY: ${{ secrets.R2_SECRET_ACCESS_KEY }}
          R2_BUCKET: ${{ secrets.R2_BUCKET }}
```

- [ ] **Step 4: Run the tests and typecheck**

Run: `node --import tsx --test pipelines/watch/posts.test.ts pipelines/watch/check.test.ts && npm run -s typecheck`
Expected: PASS.

- [ ] **Step 5: Dry-run the feeds locally (a few cents)**

Run: `npx tsx --env-file=../iexj/.env scripts/watch-feeds.ts --dry-run`
Expected: one line per new post (`ignored`, `issue` or `pr`), a cost line under $0.50, and `[dry run]` lines for any issue or PR. Read two `issue` bodies to check they make sense; ledger anything odd.

- [ ] **Step 6: Commit**

```bash
git add pipelines/watch/posts.ts pipelines/watch/posts.test.ts pipelines/watch/fixtures.ts pipelines/watch/check.test.ts scripts/watch-feeds.ts .github/workflows/watch-feeds.yml package.json
git commit -m "feat: turn in-scope blog posts into page checks, lead PRs and lead issues"
```

---

### Task 11: Change feeds

**Files:**
- Modify: `pipelines/leads/questions.ts` (export `fieldName`)
- Create: `pipelines/feeds/changes.ts`, `pipelines/feeds/changes.test.ts`
- Create: `pipelines/feeds/fixtures/changes.atom`, `pipelines/feeds/fixtures/changes.json` (golden files written by the test's first passing run, then checked by eye)
- Create: `scripts/build-feeds.ts`, `.github/workflows/changes-feed.yml`
- Modify: `package.json` (script `build:feeds`)

**Interfaces:**
- Consumes: `Timeline` (`src/replay.ts`), `describeValue`, `fieldName` (`pipelines/leads/questions.ts`).
- Produces:
  - `interface ChangeEntry { id: string; title: string; link: string; date: string; verified: boolean }`
  - `collectEntries(timelines: Timeline[], limit = 200): ChangeEntry[]`
  - `toAtom(entries: ChangeEntry[]): string`
  - `toJsonFeed(entries: ChangeEntry[]): string`

- [ ] **Step 1: Write the failing tests**

`pipelines/feeds/changes.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Timeline } from "../../src/replay.js";
import { collectEntries, toAtom, toJsonFeed } from "./changes.js";

const fee = (amount: number) => ({ amount, currency: "USD" });
const source = (type: "primary" | "secondary") => ({ url: "https://x", archive_url: null, type, kind: type === "primary" ? "official-page" : "blog", accessed: "2026-12-01", quote: null });
const PLATINUM: Timeline = {
  $schema: "x",
  id: "us/cards/amex/platinum",
  initial: { effective: "2020-07-02", state: { name: { en: "The Platinum Card from American Express" } }, sources: [] },
  events: [
    { key: "2021-07-annual-fee", announced: null, effective: "2021-07-01", audience: "new", changes: [{ op: "set", path: "/annual_fee", from: fee(55000), to: fee(69500) }], sources: [source("primary")], note: null },
    { key: "2022-01-annual-fee-existing", announced: null, effective: "2022-01-01", audience: "existing", changes: [{ op: "set", path: "/annual_fee", from: fee(55000), to: fee(69500) }], sources: [source("secondary")], note: null },
    { key: "2025-11-annual-fee", announced: null, effective: { not_before: "2025-05-09", not_after: "2025-09-18" }, audience: "new", changes: [{ op: "set", path: "/annual_fee", from: fee(69500), to: fee(89500) }], sources: [source("primary")], note: null },
  ],
};

test("entries are newest first, with readable titles and audiences", () => {
  assert.deepEqual(collectEntries([PLATINUM]).map((e) => [e.date, e.title]), [
    ["2025-09-18", "The Platinum Card from American Express: annual fee $695 → $895 (new applicants)"],
    ["2022-01-01", "The Platinum Card from American Express: annual fee $550 → $695 (existing cardholders)"],
    ["2021-07-01", "The Platinum Card from American Express: annual fee $550 → $695 (new applicants)"],
  ]);
});

test("an event backed only by secondary sources is marked unverified", () => {
  assert.deepEqual(collectEntries([PLATINUM]).map((e) => e.verified), [true, false, true]);
});

test("entry ids and links point at the event and the data file", () => {
  const [first] = collectEntries([PLATINUM]);
  assert.equal(first.id, "us/cards/amex/platinum#2025-11-annual-fee");
  assert.equal(first.link, "https://github.com/momentmaker/open-points/blob/main/data/us/cards/amex/platinum.json");
});

test("only the latest entries are kept", () => {
  assert.equal(collectEntries([PLATINUM], 2).length, 2);
});

test("the Atom and JSON feeds match the golden files", () => {
  const entries = collectEntries([PLATINUM]);
  const dir = join(import.meta.dirname, "fixtures");
  if (process.env.UPDATE_GOLDEN) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "changes.atom"), toAtom(entries));
    writeFileSync(join(dir, "changes.json"), toJsonFeed(entries));
  }
  assert.equal(toAtom(entries), readFileSync(join(dir, "changes.atom"), "utf-8"));
  assert.equal(toJsonFeed(entries), readFileSync(join(dir, "changes.json"), "utf-8"));
});

test("titles are escaped in Atom", () => {
  assert.match(toAtom([{ id: "a#b", title: "Fee <b> & more", link: "https://x", date: "2026-01-01", verified: true }]), /Fee &lt;b&gt; &amp; more/);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `node --import tsx --test pipelines/feeds/changes.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

In `pipelines/leads/questions.ts`, change `function fieldName` to `export function fieldName`.

`pipelines/feeds/changes.ts`:

```ts
import type { Timeline } from "../../src/replay.js";
import { describeValue, fieldName } from "../leads/questions.js";

export interface ChangeEntry {
  id: string;
  title: string;
  link: string;
  date: string;
  verified: boolean;
}

const REPO_BLOB = "https://github.com/momentmaker/open-points/blob/main/data";
const FEED_ID = "https://github.com/momentmaker/open-points/feeds/changes";
const CARD_PATHS = /^\/(annual_fee|fx_fee_bps|offers\/public|earn\/[a-z0-9-]+)$/;
const AUDIENCE: Record<string, string> = { new: " (new applicants)", existing: " (existing cardholders)", all: "" };

function titleFor(name: string, change: Timeline["events"][number]["changes"][number], audience: string): string {
  if (!CARD_PATHS.test(change.path)) return `${name}: ${change.path} changed`;
  const from = "from" in change ? change.from : undefined;
  const to = "to" in change ? change.to : undefined;
  return `${name}: ${fieldName(change.path)} ${describeValue(change.path, from)} → ${describeValue(change.path, to)}${AUDIENCE[audience] ?? ""}`;
}

export function collectEntries(timelines: Timeline[], limit = 200): ChangeEntry[] {
  const entries = timelines.flatMap((timeline) => {
    const name = (timeline.initial.state as { name?: { en: string } }).name?.en ?? timeline.id;
    return timeline.events.map((event) => ({
      id: `${timeline.id}#${event.key}`,
      title: titleFor(name, event.changes[0], event.audience),
      link: `${REPO_BLOB}/${timeline.id}.json`,
      date: typeof event.effective === "string" ? (event.effective.length === 7 ? `${event.effective}-01` : event.effective) : event.effective.not_after,
      verified: event.sources.some((s) => s.type === "primary"),
    }));
  });
  return entries.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id)).slice(0, limit);
}

const escapeXml = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function toAtom(entries: ChangeEntry[]): string {
  const updated = entries[0]?.date ?? "1970-01-01";
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom">',
    "  <title>open-points changes</title>",
    `  <id>${FEED_ID}</id>`,
    `  <updated>${updated}T00:00:00Z</updated>`,
    '  <link rel="alternate" href="https://github.com/momentmaker/open-points"/>',
    ...entries.flatMap((e) => [
      "  <entry>",
      `    <id>${escapeXml(`${FEED_ID}/${e.id}`)}</id>`,
      `    <title>${escapeXml(e.verified ? e.title : `${e.title} [unverified]`)}</title>`,
      `    <link rel="alternate" href="${escapeXml(e.link)}"/>`,
      `    <updated>${e.date}T00:00:00Z</updated>`,
      "  </entry>",
    ]),
    "</feed>",
    "",
  ].join("\n");
}

export function toJsonFeed(entries: ChangeEntry[]): string {
  const feed = {
    version: "https://jsonfeed.org/version/1.1",
    title: "open-points changes",
    home_page_url: "https://github.com/momentmaker/open-points",
    items: entries.map((e) => ({ id: e.id, title: e.title, url: e.link, date_published: `${e.date}T00:00:00Z`, _open_points: { verified: e.verified } })),
  };
  return `${JSON.stringify(feed, null, 2)}\n`;
}
```

- [ ] **Step 4: Write the golden files and check them by eye**

Run: `UPDATE_GOLDEN=1 node --import tsx --test pipelines/feeds/changes.test.ts && cat pipelines/feeds/fixtures/changes.atom pipelines/feeds/fixtures/changes.json`
Expected: three entries in each, newest first, the 2022 one marked `[unverified]` in Atom and `"verified": false` in JSON. Fix the code (not the golden file) if anything is off.

- [ ] **Step 5: Run the tests**

Run: `node --import tsx --test pipelines/feeds/changes.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 6: Write the build script and workflow**

`scripts/build-feeds.ts`:

```ts
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Timeline } from "../src/replay.js";
import { collectEntries, toAtom, toJsonFeed } from "../pipelines/feeds/changes.js";

const root = join(import.meta.dirname, "..");
const dataDir = join(root, "data");
const timelines = readdirSync(dataDir, { recursive: true, encoding: "utf-8" })
  .filter((f) => f.endsWith(".json") && !f.startsWith("global/"))
  .sort()
  .map((f) => JSON.parse(readFileSync(join(dataDir, f), "utf-8")) as Timeline)
  .filter((t) => Array.isArray(t.events));
const entries = collectEntries(timelines);
mkdirSync(join(root, "feeds"), { recursive: true });
writeFileSync(join(root, "feeds/changes.atom"), toAtom(entries));
writeFileSync(join(root, "feeds/changes.json"), toJsonFeed(entries));
console.log(`${entries.length} entries written to feeds/`);
```

Add `"build:feeds": "tsx scripts/build-feeds.ts"` to `package.json`.

`.github/workflows/changes-feed.yml`:

```yaml
name: Change feeds

on:
  push:
    branches: [main]
    paths: ["data/**"]
  workflow_dispatch:

permissions:
  contents: write

jobs:
  feeds:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npm run build:feeds
      - run: |
          if git diff --quiet -- feeds && [ -z "$(git ls-files --others --exclude-standard feeds)" ]; then
            echo "Feeds unchanged"
            exit 0
          fi
          git config user.name "open-points watcher"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
          git add feeds
          git commit -m "chore: update change feeds"
          git push
```

- [ ] **Step 7: Build the feeds locally and commit**

Run: `npm run -s build:feeds && head -12 feeds/changes.atom && npm test 2>&1 | grep -E "^ℹ (pass|fail)" && npm run -s typecheck && npm run -s validate`
Expected: `200 entries written to feeds/` (or fewer if the data has fewer events), a readable first entry, `fail 0`, no type errors, `All data is valid.`

```bash
git add pipelines/leads/questions.ts pipelines/feeds scripts/build-feeds.ts .github/workflows/changes-feed.yml package.json feeds
git commit -m "feat: publish Atom and JSON change feeds after each merge"
```

---

## After the last task

Final review as the execution skill describes, then merge with the user's approval. The feed watcher goes live with that merge (Task 8 already set up secrets and labels); start it once with `gh workflow run watch-feeds.yml` and watch the run.
