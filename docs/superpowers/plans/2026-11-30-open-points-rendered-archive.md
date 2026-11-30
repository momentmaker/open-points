# open-points Rendered Archive Pages (Plan 2c, part 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the backfill read archived pages that only show their terms after JavaScript runs, and use it to backfill every Amex Membership Rewards card and every Capital One Miles card.

**Architecture:**
- `pipelines/render/` holds two renderers:
  - a `PacedRenderer`, which caches, spaces renders a minute apart and handles archive blocks;
  - a `PlaywrightRenderer`, which drives the installed Chrome.
- `pipelines/backfill/pages.ts` hides raw versus rendered pages behind a `PageSource` that the observer reads from.
- A target or accuracy case opts in with `render: true`.

Everything after page text (extraction, quote checks, change detection, bisect, assembly, PRs) is unchanged.

**Tech Stack:** As before, plus `playwright-core@1.65.1` (no bundled browser; `channel: "chrome"`).

**Spec:** `docs/superpowers/specs/2026-11-30-open-points-rendered-archive-design.md` (parent: `docs/superpowers/specs/2026-11-29-open-points-v1-design.md`)

## Global Constraints

- Everything in Plans 1, 2a and 2b still holds:
  - canonical JSON
  - `null` = unknown
  - raw and rendered pages only in `.cache/`
  - quotes ≤ 200 characters
  - commit messages that explain why and end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`
- At most one render per 60 seconds, recorded on disk under the clock key `web.archive.org render`.
- A refused connection while rendering waits 300 seconds and retries once. A second refusal throws `ArchiveBlockedError`, a subclass of `BudgetExceededError`, so runs stop and resume as they do at a usage limit.
- Rendering blocks `image`, `media` and `font` requests and opens the viewer URL `https://web.archive.org/web/<timestamp>/<url>`.
- No test contacts the archive or launches a browser unless `OPEN_POINTS_RENDER_TEST=1`.
- Transfer ratios, minimums and fees are filled in only when a primary source states them. Otherwise they are `null`.
- Extraction for live runs goes through the session (`--via session`), which is the backfill default.

## Review Focus

1. **A cached render must never trigger a browser or a wait.** Reruns and bisect probes depend on it. Test in Task 1.
2. **A page that never reaches network idle,** because archived pages often keep polling, must still be read after the timeout, not fail. Test in Task 2.
3. **The browser must be closed when a run ends, fails or stops at a limit,** or the process hangs. Tests in Task 2, wired in Task 3.
4. **A refused-connection error from Chrome reaches `PacedRenderer` with its `net::ERR_CONNECTION_REFUSED` text intact,** so the block is recognised. Test across Tasks 1 and 2.
5. **Raw targets behave exactly as before** after the observer moves to `PageSource`. The existing observe tests run through `RawPageSource` in Task 3.

## File Structure

```
pipelines/render/render.ts            Renderer, PacedRenderer, ArchiveBlockedError, renderCacheKey
pipelines/render/playwright.ts        PlaywrightRenderer, launchChrome, BLOCKED_RESOURCE_TYPES
pipelines/backfill/pages.ts           PageSource, RawPageSource, RenderedPageSource
data/us/issuers/{amex,capital-one}.json
data/us/programs/{amex-mr,capital-one-miles}.json
data/us/transfers/amex-mr/{aeroplan,ana-mileage-club}.json, data/us/transfers/capital-one-miles/aeroplan.json
pipelines/backfill/targets.json       + Amex MR and Capital One Miles targets with render: true
eval/accuracy-set.json                + about 6 rendered cases with render: true
```

---

### Task 1: Paced, cached renderer

**Files:**
- Create: `pipelines/render/render.ts`, `pipelines/render/render.test.ts`

**Interfaces:**
- Consumes: `DiskCache` (`pipelines/fetch/cache.ts`); `HostClock` and `MemoryHostClock` (`pipelines/fetch/http.ts`); `BudgetExceededError` (`pipelines/extract/budget.ts`); `archiveUrl` and `Snapshot` (`pipelines/wayback/wayback.ts`)
- Produces:
  - `interface Renderer { render(snapshot: Snapshot): Promise<string> }`
  - `class ArchiveBlockedError extends BudgetExceededError`
  - `renderCacheKey(s: Pick<Snapshot, "timestamp" | "original">): string`
  - `class PacedRenderer implements Renderer`, with options `{ inner, cache, hostClock, minIntervalMs? = 60000, blockedWaitMs? = 300000, sleep?, now? }`
  - `PacedRenderer.isCached(snapshot): boolean`
  - `PacedRenderer.renders: number`

- [ ] **Step 1: Write the failing tests**

`pipelines/render/render.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BudgetExceededError } from "../extract/budget.js";
import { DiskCache } from "../fetch/cache.js";
import { MemoryHostClock } from "../fetch/http.js";
import { ArchiveBlockedError, PacedRenderer, type Renderer } from "./render.js";

const snap = (timestamp: string) => ({ timestamp, original: "https://www.americanexpress.com/us/credit-cards/card/platinum/", digest: timestamp });

function harness(results: (string | Error)[], hostClock = new MemoryHostClock(), time = { now: 0 }) {
  const sleeps: number[] = [];
  let calls = 0;
  const inner: Renderer = {
    render: async () => {
      calls += 1;
      const next = results.shift() ?? "<p>ok</p>";
      if (next instanceof Error) throw next;
      return next;
    },
  };
  const renderer = new PacedRenderer({
    inner,
    cache: new DiskCache(mkdtempSync(join(tmpdir(), "op-render-"))),
    hostClock,
    now: () => time.now,
    sleep: async (ms) => {
      sleeps.push(ms);
      time.now += ms;
    },
  });
  return { renderer, sleeps, calls: () => calls };
}

test("a cached render is returned without rendering or waiting", async () => {
  const { renderer, sleeps, calls } = harness(["<p>first</p>"]);
  await renderer.render(snap("20231001025500"));
  assert.equal(await renderer.render(snap("20231001025500")), "<p>first</p>");
  assert.equal(calls(), 1);
  assert.deepEqual(sleeps, []);
  assert.equal(renderer.isCached(snap("20231001025500")), true);
  assert.equal(renderer.isCached(snap("20251001000147")), false);
});

test("renders are spaced a minute apart", async () => {
  const { renderer, sleeps } = harness([]);
  await renderer.render(snap("20231001025500"));
  await renderer.render(snap("20251001000147"));
  assert.deepEqual(sleeps, [60_000]);
  assert.equal(renderer.renders, 2);
});

test("spacing holds across renderers that share a clock", async () => {
  const clock = new MemoryHostClock();
  const time = { now: 0 };
  const a = harness([], clock, time);
  const b = harness([], clock, time);
  await a.renderer.render(snap("20231001025500"));
  await b.renderer.render(snap("20251001000147"));
  assert.deepEqual(b.sleeps, [60_000]);
});

test("a refused connection waits five minutes and retries once", async () => {
  const { renderer, sleeps, calls } = harness([new Error("page.goto: net::ERR_CONNECTION_REFUSED at https://web.archive.org/web/x"), "<p>later</p>"]);
  assert.equal(await renderer.render(snap("20231001025500")), "<p>later</p>");
  assert.equal(calls(), 2);
  assert.ok(sleeps.includes(300_000));
});

test("a second refusal stops the run like a spent budget", async () => {
  const refused = () => new Error("net::ERR_CONNECTION_REFUSED");
  const { renderer } = harness([refused(), refused()]);
  await assert.rejects(renderer.render(snap("20231001025500")), (error: Error) => {
    assert.ok(error instanceof ArchiveBlockedError);
    assert.ok(error instanceof BudgetExceededError);
    return true;
  });
});

test("other render errors are passed on without a retry", async () => {
  const { renderer, calls } = harness([new Error("Target page, context or browser has been closed")]);
  await assert.rejects(renderer.render(snap("20231001025500")), /has been closed/);
  assert.equal(calls(), 1);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --import tsx --test pipelines/render/render.test.ts 2>&1 | grep -m1 -o "Cannot find module [^ ]*"`
Expected: `Cannot find module '…/pipelines/render/render.js'`

- [ ] **Step 3: Implement**

`pipelines/render/render.ts`:

```ts
import { BudgetExceededError } from "../extract/budget.js";
import type { DiskCache } from "../fetch/cache.js";
import type { HostClock } from "../fetch/http.js";
import { archiveUrl, type Snapshot } from "../wayback/wayback.js";

export interface Renderer {
  render(snapshot: Snapshot): Promise<string>;
}

export class ArchiveBlockedError extends BudgetExceededError {}

const REFUSED = /ERR_CONNECTION_REFUSED|ECONNREFUSED|ERR_CONNECTION_RESET|ERR_EMPTY_RESPONSE/;
const CLOCK_KEY = "web.archive.org render";

export function renderCacheKey(s: Pick<Snapshot, "timestamp" | "original">): string {
  return `render:${archiveUrl(s)}`;
}

export interface PacedRendererOptions {
  inner: Renderer;
  cache: DiskCache;
  hostClock: HostClock;
  minIntervalMs?: number;
  blockedWaitMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export class PacedRenderer implements Renderer {
  renders = 0;
  private readonly minIntervalMs: number;
  private readonly blockedWaitMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;

  constructor(private readonly opts: PacedRendererOptions) {
    this.minIntervalMs = opts.minIntervalMs ?? 60_000;
    this.blockedWaitMs = opts.blockedWaitMs ?? 300_000;
    this.sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = opts.now ?? (() => Date.now());
  }

  isCached(snapshot: Snapshot): boolean {
    return this.opts.cache.get(renderCacheKey(snapshot)) !== null;
  }

  async render(snapshot: Snapshot): Promise<string> {
    const key = renderCacheKey(snapshot);
    const cached = this.opts.cache.get(key);
    if (cached) return cached.body;
    for (let attempt = 0; ; attempt += 1) {
      await this.waitForTurn();
      try {
        const html = await this.opts.inner.render(snapshot);
        this.renders += 1;
        this.opts.cache.set({ url: key, status: 200, fetchedAt: new Date(this.now()).toISOString(), body: html });
        return html;
      } catch (error) {
        if (!REFUSED.test((error as Error).message)) throw error;
        if (attempt >= 1) {
          throw new ArchiveBlockedError(
            `The Wayback Machine refused connections twice while rendering ${archiveUrl(snapshot)}; rerun later to resume`,
          );
        }
        await this.sleep(this.blockedWaitMs);
      }
    }
  }

  private async waitForTurn(): Promise<void> {
    const last = this.opts.hostClock.last(CLOCK_KEY);
    if (last !== undefined) {
      const wait = last + this.minIntervalMs - this.now();
      if (wait > 0) await this.sleep(wait);
    }
    this.opts.hostClock.mark(CLOCK_KEY, this.now());
  }
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail)" && npm run typecheck`
Expected: all pass, typecheck silent

- [ ] **Step 5: Commit**

```bash
git add pipelines/render
git commit -m "feat: add a paced, cached renderer for archived pages

Rendering an archived page pulls dozens of files from the Wayback
Machine, and about 15 quick renders got us blocked. Renders are cached
forever, spaced a minute apart across runs, and a refused connection
waits five minutes, then stops the run so it can resume later.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Chrome renderer

**Files:**
- Create: `pipelines/render/playwright.ts`, `pipelines/render/playwright.test.ts`, `pipelines/render/playwright.integration.test.ts`
- Modify: `package.json`, `package-lock.json`

**Interfaces:**
- Consumes: `Renderer` (Task 1), `archiveUrl`
- Produces:
  - `BLOCKED_RESOURCE_TYPES: ReadonlySet<string>`
  - `TOOLBAR_REMOVAL: string` (a script)
  - `interface BrowserLike`, `interface PageLike`, `interface RouteLike`
  - `class PlaywrightRenderer implements Renderer { constructor(launch?: () => Promise<BrowserLike>, timeoutMs? = 60000); close(): Promise<void> }`
  - `launchChrome(): Promise<BrowserLike>`

- [ ] **Step 1: Install**

Run: `npm install --save-dev playwright-core@1.65.1`
Expected: added to `devDependencies`. No browser download, because `playwright-core` doesn't bundle one.

- [ ] **Step 2: Write the failing tests**

`pipelines/render/playwright.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { PlaywrightRenderer, TOOLBAR_REMOVAL, type BrowserLike, type PageLike, type RouteLike } from "./playwright.js";

const SNAPSHOT = { timestamp: "20231001025500", original: "https://www.americanexpress.com/us/credit-cards/card/platinum/", digest: "d" };

function fakeBrowser(goto: () => Promise<void> = async () => undefined) {
  const log = { launches: 0, gotoUrls: [] as string[], scripts: [] as string[], closedPages: 0, closedBrowsers: 0 };
  let handler: ((route: RouteLike) => Promise<void>) | null = null;
  const page: PageLike = {
    route: async (_pattern, h) => {
      handler = h;
    },
    goto: async (url) => {
      log.gotoUrls.push(url);
      await goto();
    },
    evaluate: async (script) => {
      log.scripts.push(script);
    },
    content: async () => "<p>Annual Fee: $695</p>",
    close: async () => {
      log.closedPages += 1;
    },
  };
  const browser: BrowserLike = {
    newPage: async () => page,
    close: async () => {
      log.closedBrowsers += 1;
    },
  };
  const launch = async () => {
    log.launches += 1;
    return browser;
  };
  const route = async (type: string) => {
    let outcome = "";
    await handler?.({
      request: () => ({ resourceType: () => type }),
      abort: async () => {
        outcome = "abort";
      },
      continue: async () => {
        outcome = "continue";
      },
    });
    return outcome;
  };
  return { launch, log, route };
}

test("images, media and fonts are blocked and everything else loads", async () => {
  const { launch, route } = fakeBrowser();
  await new PlaywrightRenderer(launch).render(SNAPSHOT);
  const outcomes = Object.fromEntries(
    await Promise.all(["image", "media", "font", "script", "xhr", "fetch", "stylesheet", "document"].map(async (t) => [t, await route(t)])),
  );
  assert.deepEqual(outcomes, {
    image: "abort",
    media: "abort",
    font: "abort",
    script: "continue",
    xhr: "continue",
    fetch: "continue",
    stylesheet: "continue",
    document: "continue",
  });
});

test("the viewer URL is opened and the toolbar removed before reading", async () => {
  const { launch, log } = fakeBrowser();
  const html = await new PlaywrightRenderer(launch).render(SNAPSHOT);
  assert.deepEqual(log.gotoUrls, [`https://web.archive.org/web/20231001025500/${SNAPSHOT.original}`]);
  assert.deepEqual(log.scripts, [TOOLBAR_REMOVAL]);
  assert.equal(html, "<p>Annual Fee: $695</p>");
  assert.equal(log.closedPages, 1);
});

test("a page that never goes idle is still read after the timeout", async () => {
  const timeout = Object.assign(new Error("page.goto: Timeout 60000ms exceeded."), { name: "TimeoutError" });
  const { launch } = fakeBrowser(async () => Promise.reject(timeout));
  assert.equal(await new PlaywrightRenderer(launch).render(SNAPSHOT), "<p>Annual Fee: $695</p>");
});

test("a connection error is passed on with its text, and the page is closed", async () => {
  const { launch, log } = fakeBrowser(async () => Promise.reject(new Error("page.goto: net::ERR_CONNECTION_REFUSED at https://web.archive.org/")));
  await assert.rejects(new PlaywrightRenderer(launch).render(SNAPSHOT), /net::ERR_CONNECTION_REFUSED/);
  assert.equal(log.closedPages, 1);
});

test("the browser starts once for many renders and closes once", async () => {
  const { launch, log } = fakeBrowser();
  const renderer = new PlaywrightRenderer(launch);
  await renderer.render(SNAPSHOT);
  await renderer.render({ ...SNAPSHOT, timestamp: "20251001000147" });
  await renderer.close();
  await renderer.close();
  assert.equal(log.launches, 1);
  assert.equal(log.closedBrowsers, 1);
});

test("closing a renderer that never rendered starts no browser", async () => {
  const { launch, log } = fakeBrowser();
  await new PlaywrightRenderer(launch).close();
  assert.equal(log.launches, 0);
});
```

`pipelines/render/playwright.integration.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { htmlToText } from "../text/text.js";
import { PlaywrightRenderer } from "./playwright.js";

test("a real archived Amex Platinum page renders its annual fee", { skip: process.env.OPEN_POINTS_RENDER_TEST !== "1" }, async () => {
  const renderer = new PlaywrightRenderer();
  try {
    const html = await renderer.render({
      timestamp: "20231001025500",
      original: "https://www.americanexpress.com/us/credit-cards/card/platinum/",
      digest: "",
    });
    assert.match(htmlToText(html), /Annual Fee: \$695/);
  } finally {
    await renderer.close();
  }
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `node --import tsx --test pipelines/render/playwright.test.ts 2>&1 | grep -m1 -o "Cannot find module [^ ]*"`
Expected: `Cannot find module '…/pipelines/render/playwright.js'`

- [ ] **Step 4: Implement**

`pipelines/render/playwright.ts`:

```ts
import { archiveUrl, type Snapshot } from "../wayback/wayback.js";
import type { Renderer } from "./render.js";

export const BLOCKED_RESOURCE_TYPES: ReadonlySet<string> = new Set(["image", "media", "font"]);
export const TOOLBAR_REMOVAL = 'for (const id of ["wm-ipp-base", "wm-ipp", "donato"]) document.getElementById(id)?.remove();';

export interface RouteLike {
  request(): { resourceType(): string };
  abort(): Promise<void>;
  continue(): Promise<void>;
}

export interface PageLike {
  route(pattern: string, handler: (route: RouteLike) => Promise<void>): Promise<void>;
  goto(url: string, options: { waitUntil: "networkidle"; timeout: number }): Promise<unknown>;
  evaluate(script: string): Promise<unknown>;
  content(): Promise<string>;
  close(): Promise<void>;
}

export interface BrowserLike {
  newPage(): Promise<PageLike>;
  close(): Promise<void>;
}

export async function launchChrome(): Promise<BrowserLike> {
  const { chromium } = await import("playwright-core");
  try {
    return (await chromium.launch({ channel: "chrome", headless: true })) as unknown as BrowserLike;
  } catch (error) {
    throw new Error(`Could not start Chrome for rendering (playwright-core, channel "chrome"); install Google Chrome. ${(error as Error).message}`);
  }
}

const isTimeout = (error: unknown): boolean =>
  error instanceof Error && (error.name === "TimeoutError" || /Timeout \d+ms exceeded/.test(error.message));

export class PlaywrightRenderer implements Renderer {
  private browser: Promise<BrowserLike> | null = null;

  constructor(
    private readonly launch: () => Promise<BrowserLike> = launchChrome,
    private readonly timeoutMs = 60_000,
  ) {}

  async render(snapshot: Snapshot): Promise<string> {
    this.browser ??= this.launch();
    const page = await (await this.browser).newPage();
    try {
      await page.route("**/*", (route) =>
        BLOCKED_RESOURCE_TYPES.has(route.request().resourceType()) ? route.abort() : route.continue(),
      );
      try {
        await page.goto(archiveUrl(snapshot), { waitUntil: "networkidle", timeout: this.timeoutMs });
      } catch (error) {
        if (!isTimeout(error)) throw error;
      }
      await page.evaluate(TOOLBAR_REMOVAL);
      return await page.content();
    } finally {
      await page.close();
    }
  }

  async close(): Promise<void> {
    if (!this.browser) return;
    const browser = this.browser;
    this.browser = null;
    await (await browser).close();
  }
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail|skipped)" && npm run typecheck`
Expected: all pass, the integration test skipped, typecheck silent

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json pipelines/render
git commit -m "feat: render archived pages in the installed Chrome

playwright-core drives the Chrome already on the machine, so there is no
browser download, and it can block images, fonts and video while still
running the page's scripts. Pages that keep polling are read after the
timeout instead of failing.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Page sources, opt-in targets and wiring

**Files:**
- Create: `pipelines/backfill/pages.ts`, `pipelines/backfill/pages.test.ts`
- Modify: `pipelines/backfill/observe.ts`, `pipelines/backfill/observe.test.ts`, `pipelines/backfill/assemble.ts`, `pipelines/backfill/targets.test.ts`, `scripts/backfill.ts`, `scripts/eval-accuracy.ts`

**Interfaces:**
- Consumes: `Renderer`, `PacedRenderer`, `ArchiveBlockedError` (Task 1); `PlaywrightRenderer` (Task 2); `Fetcher`; `htmlToText`; `snapshotUrl`
- Produces:
  - `type PageRead = { ok: true; text: string } | { ok: false; reason: string }`
  - `interface PageSource { read(snapshot: Snapshot): Promise<PageRead> }`
  - `class RawPageSource { constructor(fetcher: Fetcher) }`
  - `class RenderedPageSource { constructor(renderer: Renderer) }`
  - `ObserverDeps` takes `pages: PageSource` instead of `fetcher: Fetcher`
  - `BackfillTarget.render?: boolean`
  - the accuracy case shape gains `render?: boolean`

- [ ] **Step 1: Write the failing tests**

`pipelines/backfill/pages.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { snap } from "./fixtures.js";
import { RawPageSource, RenderedPageSource } from "./pages.js";

test("a raw page that isn't a 200 is skipped with its status", async () => {
  const pages = new RawPageSource({ get: async (url) => ({ url, status: 404, fetchedAt: "", body: "" }) });
  assert.deepEqual(await pages.read(snap("20231001025500")), { ok: false, reason: "status 404" });
});

test("a raw page is read as text from the raw snapshot", async () => {
  const urls: string[] = [];
  const pages = new RawPageSource({
    get: async (url) => {
      urls.push(url);
      return { url, status: 200, fetchedAt: "", body: "<p>Annual fee</p><p>$95</p>" };
    },
  });
  assert.deepEqual(await pages.read(snap("20231001025500")), { ok: true, text: "Annual fee\n$95" });
  assert.match(urls[0], /\/web\/20231001025500id_\//);
});

test("a rendered page is read as text from the renderer", async () => {
  const pages = new RenderedPageSource({ render: async () => "<div>Annual Fee: $695</div><script>x()</script>" });
  assert.deepEqual(await pages.read(snap("20231001025500")), { ok: true, text: "Annual Fee: $695" });
});
```

In `pipelines/backfill/observe.test.ts`:
- Import `RawPageSource` from `./pages.js`.
- In `harness` and in the `failing` helper, replace the `fetcher` dependency with `pages: new RawPageSource(fetcher)`. In `failing`, the fetcher is the inline object, so this becomes `pages: new RawPageSource({ get: async (url: string) => ({ url, status: 200, fetchedAt: "", body: CARD_PAGE }) })`.
- Append:

```ts
test("a skipped page logs the page source's reason", async () => {
  const messages: string[] = [];
  const observer = new SnapshotObserver({
    pages: { read: async () => ({ ok: false, reason: "status 404" }) },
    extractor: { extract: async () => Promise.reject(new Error("must not extract")) },
    cardName: "Chase Sapphire Reserve",
    program: "us/programs/chase-ur",
    categories: ["dining"],
    log: (m) => messages.push(m),
  });
  assert.equal(await observer.observe(snap("20200114181737")), null);
  assert.match(messages[0], /status 404/);
});
```

Append to `pipelines/backfill/targets.test.ts`:

```ts
test("a render flag, when present, is a boolean", () => {
  for (const [id, target] of Object.entries(targets)) {
    if ("render" in target) assert.equal(typeof target.render, "boolean", id);
  }
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail)|ERR_MODULE_NOT_FOUND\]" | sort -u`
Expected: failures, with `Cannot find module …/pipelines/backfill/pages.js`

- [ ] **Step 3: Implement**

`pipelines/backfill/pages.ts`:

```ts
import type { Fetcher } from "../fetch/http.js";
import type { Renderer } from "../render/render.js";
import { htmlToText } from "../text/text.js";
import { snapshotUrl, type Snapshot } from "../wayback/wayback.js";

export type PageRead = { ok: true; text: string } | { ok: false; reason: string };

export interface PageSource {
  read(snapshot: Snapshot): Promise<PageRead>;
}

export class RawPageSource implements PageSource {
  constructor(private readonly fetcher: Fetcher) {}

  async read(snapshot: Snapshot): Promise<PageRead> {
    const response = await this.fetcher.get(snapshotUrl(snapshot));
    return response.status === 200 ? { ok: true, text: htmlToText(response.body) } : { ok: false, reason: `status ${response.status}` };
  }
}

export class RenderedPageSource implements PageSource {
  constructor(private readonly renderer: Renderer) {}

  async read(snapshot: Snapshot): Promise<PageRead> {
    return { ok: true, text: htmlToText(await this.renderer.render(snapshot)) };
  }
}
```

In `pipelines/backfill/observe.ts`:
- Replace `import type { Fetcher } from "../fetch/http.js";` with `import type { PageSource } from "./pages.js";`.
- In `ObserverDeps`, replace `fetcher: Fetcher;` with `pages: PageSource;`.
- In `read`, replace the fetch block (from `const response = await this.deps.fetcher.get(snapshotUrl(snapshot));` through `const text = htmlToText(response.body);`) with:

```ts
    const page = await this.deps.pages.read(snapshot);
    if (!page.ok) {
      log(`skip ${where}: ${page.reason}`);
      return null;
    }
    const text = page.text;
```

- Drop the now-unused `htmlToText` and `snapshotUrl` imports; keep `looksBlank` and `snapshotDate`.

In `pipelines/backfill/assemble.ts`, add `render?: boolean;` to `BackfillTarget`.

In `scripts/backfill.ts`:
- Imports:
  - `DiskCache` (already there)
  - `PacedRenderer` from `../pipelines/render/render.js`
  - `PlaywrightRenderer` from `../pipelines/render/playwright.js`
  - `RawPageSource` and `RenderedPageSource` from `../pipelines/backfill/pages.js`
- After `fetcher` is constructed, add:

```ts
const chrome = target.render ? new PlaywrightRenderer() : null;
const renderer = chrome
  ? new PacedRenderer({ inner: chrome, cache: new DiskCache(join(cacheDir, "render")), hostClock: new DiskHostClock(join(cacheDir, "hosts")) })
  : null;
const pages = renderer ? new RenderedPageSource(renderer) : new RawPageSource(fetcher);
```

- Pass `pages` instead of `fetcher` to `new SnapshotObserver({ … })`.
- Replace the `--estimate` loop body so a rendered target counts uncached renders instead of rendering:

```ts
    let stored = 0;
    let toRender = 0;
    for (const snapshot of sample) {
      if (renderer && !renderer.isCached(snapshot)) {
        toRender += 1;
        continue;
      }
      const page = await pages.read(snapshot);
      const text = page.ok ? page.text : "";
      const ctx = { cardName: target.card, pageUrl: snapshot.original, snapshotDate: snapshotDate(snapshot), categories };
      if (looksBlank(text) || extractor.isStored(text, ctx)) stored += 1;
    }
    if (renderer) {
      console.log(`${toRender} of ${sample.length} samples still need rendering: about ${toRender} minutes at one render a minute, plus up to 4 renders per change found.`);
    }
```

- Remove the now-unused `htmlToText` and `snapshotUrl` imports if nothing else uses them.
- In the existing `finally` block, after `recordCost();`, add `await chrome?.close();`. In the estimate branch, add `await chrome?.close();` before `process.exit(0)`.

In `scripts/eval-accuracy.ts`:
- Add `render?: boolean;` to `AccuracyCase`.
- Build `raw = new RawPageSource(fetcher)`, plus a lazily created `chrome`, `renderer` and `rendered` only if `cases.some((c) => c.render)`, using the same construction as the backfill.
- In the case callback, replace the fetch-and-text lines with:

```ts
  const snapshot = { timestamp: c.timestamp, original: c.page, digest: "" };
  const page = await (c.render && rendered ? rendered : raw).read(snapshot);
  const text = page.ok ? page.text : "";
  if (looksBlank(text)) throw new Error(`snapshot is blank or unavailable (${page.ok ? "blank" : page.reason}); replace this case`);
```

- Close `chrome` after `runCases` returns, before printing the summary: `await chrome?.close();`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail)" && npm run typecheck && npm run -s backfill -- us/cards/chase/sapphire-reserve --estimate 2>&1 | tail -1`
Expected:
- all pass, typecheck silent
- the Sapphire Reserve estimate prints the usual session line. It is a raw target, so no rendering line appears and no browser starts.

- [ ] **Step 5: Commit**

```bash
git add pipelines/backfill scripts
git commit -m "feat: let a backfill target or accuracy case read rendered pages

The observer now reads page text from a source, either raw HTML or a
rendered page, chosen per target with render: true, so Amex and Capital
One cards go through the same extraction, checks and PRs as Chase.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Amex and Capital One issuers, programs and transfers

This is data entry with research. Every value must come from a source you read in this task, and every quote must appear on that source.

**Files:**
- Create:
  - `data/us/issuers/amex.json`, `data/us/issuers/capital-one.json`
  - `data/us/programs/amex-mr.json`, `data/us/programs/capital-one-miles.json`
  - `data/us/transfers/amex-mr/aeroplan.json`, `data/us/transfers/amex-mr/ana-mileage-club.json`, `data/us/transfers/capital-one-miles/aeroplan.json`

- [ ] **Step 1: Issuers and programs**

Write these files, following the shape of `data/us/issuers/chase.json` and `data/us/programs/chase-ur.json`. Set `initial.effective` and every source's `accessed` to today's date.

| File | `name.en` | Other state | Source URL |
|---|---|---|---|
| `us/issuers/amex` | American Express | `parent: "none"`, `links.official: "https://www.americanexpress.com"` | `https://www.americanexpress.com` |
| `us/issuers/capital-one` | Capital One | `parent: "none"`, `links.official: "https://www.capitalone.com"` | `https://www.capitalone.com` |
| `us/programs/amex-mr` | American Express Membership Rewards | `type: "bank"`, `operator: "none"`, `bookable: "none"`, `pooling: null`, `links.official: "https://www.americanexpress.com/us/rewards/membership-rewards/"` | that page |
| `us/programs/capital-one-miles` | Capital One Miles | `type: "bank"`, `operator: "none"`, `bookable: "none"`, `pooling: null`, `links.official: "https://www.capitalone.com/credit-cards/benefits/travel-transfer-partners/"` | that page |

All sources are `type: "primary"`, `kind: "official-page"`, `archive_url: null`, `quote: null`.

Check each `links.official` URL with `curl -s -o /dev/null -w "%{http_code}" -L <url>`. If it isn't 200, find the program's current page on the issuer's site and use that. Record the change in the ledger.

- [ ] **Step 2: Transfers**

For each of the three transfers, find a primary source that states the ratio:
- the issuer's transfer-partner page, read live with `npm run snapshot -- text`, or rendered if it is blank;
- or the issuer's or airline's press release.

Then write the file in the shape of `data/us/transfers/chase-ur/aeroplan.json`:
- `ratio`, `minimum` and `increment` come only from a quote you can see. Otherwise they are `null`.
- `block_bonus`, `annual_cap` and `fee` are `null` unless a source states them.
- `transfer_time: null`, `requires_any_card: null`, `status: "active"`.
- Every source has its quote (≤ 200 characters, copied exactly) or `quote: null`.

Record every source tried, and what it said or didn't say, in the ledger.

- [ ] **Step 3: Validate**

Run: `npm run -s format && npm run -s validate && npm test 2>&1 | grep -E "^ℹ (pass|fail)"`
Expected: `All data is valid.`, all tests pass

- [ ] **Step 4: Commit**

```bash
git add data
git commit -m "data: add Amex and Capital One issuers, programs and airline transfers

Membership Rewards and Capital One Miles cards are only in scope if
their points can reach an airline; Aeroplan and ANA are the airline
programs already in the dataset. Ratios are filled in only where a
primary source states them.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Find URLs and write the targets

**Files:**
- Modify: `pipelines/backfill/targets.json`

- [ ] **Step 1: Prefix searches**

Run each search (they're free; they only call the Wayback CDX API) and keep each card's product-page URLs:

```bash
npm run -s snapshot -- urls www.americanexpress.com/us/credit-cards/card/ > .cache/urls-amex-cards.txt
npm run -s snapshot -- urls www.americanexpress.com/us/business/ > .cache/urls-amex-business.txt
npm run -s snapshot -- urls www.capitalone.com/credit-cards/ > .cache/urls-capone-cards.txt
npm run -s snapshot -- urls www.capitalone.com/small-business/credit-cards/ > .cache/urls-capone-business.txt
```

Strip query strings and keep only product pages for the cards below. Drop asset, compare, apply and benefits pages, and A/B copies like `…1`, `…2` or `…/test`. For each kept URL, run `npm run -s snapshot -- list <url> | head -1; npm run -s snapshot -- list <url> | tail -1` to record its date range. Record every kept and rejected URL, with the reason, in the ledger.

- [ ] **Step 2: Write the targets**

Add one target per card to `pipelines/backfill/targets.json`, in the same shape as the Chase targets, plus `"render": true`:

| id | `card` | issuer | program | family | segment | network |
|---|---|---|---|---|---|---|
| `us/cards/amex/platinum` | The Platinum Card from American Express | amex | amex-mr | `platinum` | personal | `amex` |
| `us/cards/amex/gold` | American Express Gold Card | amex | amex-mr | `gold` | personal | `amex` |
| `us/cards/amex/green` | American Express Green Card | amex | amex-mr | `green` | personal | `amex` |
| `us/cards/amex/business-platinum` | The Business Platinum Card from American Express | amex | amex-mr | `platinum` | business | `amex` |
| `us/cards/amex/business-gold` | American Express Business Gold Card | amex | amex-mr | `gold` | business | `amex` |
| `us/cards/amex/blue-business-plus` | The Blue Business Plus Credit Card from American Express | amex | amex-mr | `blue-business` | business | `amex` |
| `us/cards/capital-one/venture-x` | Capital One Venture X Rewards Credit Card | capital-one | capital-one-miles | `venture` | personal | from the page |
| `us/cards/capital-one/venture` | Capital One Venture Rewards Credit Card | capital-one | capital-one-miles | `venture` | personal | from the page |
| `us/cards/capital-one/ventureone` | Capital One VentureOne Rewards Credit Card | capital-one | capital-one-miles | `venture` | personal | from the page |
| `us/cards/capital-one/venture-x-business` | Capital One Venture X Business | capital-one | capital-one-miles | `venture` | business | from the page |
| `us/cards/capital-one/spark-miles` | Capital One Spark Miles for Business | capital-one | capital-one-miles | `spark` | business | from the page |
| `us/cards/capital-one/spark-miles-select` | Capital One Spark Miles Select for Business | capital-one | capital-one-miles | `spark` | business | from the page |

Rules:
- `status: "active"`, `predecessor: null`, `requires_local_credit_history: null`, `business: "none"` for personal and `null` for business cards.
- `links.official` is the newest URL, and `links.terms` is `null`.
- **Capital One network:** render the newest snapshot of each Capital One card once (`npx tsx -e` with `PacedRenderer` and `PlaywrightRenderer`, or open it in a browser) and use the network the page names (`visa` or `mastercard`). If the page doesn't name one, ledger it and use the network from the card's current official page.
- **Cards with no URLs:** if a card has no product-page URL in the archive, leave it out and record why in the ledger.
- **Discontinued cards:** EveryDay and EveryDay Preferred are out of this part because their discontinued status needs a source. Ledger that.

- [ ] **Step 3: Validate**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail)"`
Expected: all pass, including the targets tests (valid static fields and boolean `render` flags)

- [ ] **Step 4: Commit**

```bash
git add pipelines/backfill/targets.json
git commit -m "feat: add rendered backfill targets for Amex MR and Capital One Miles cards

Each card lists every URL its product page has had in the archive and
renders its snapshots, since the raw HTML holds none of the terms.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Rendered accuracy cases

**Files:**
- Modify: `eval/accuracy-set.json`

- [ ] **Step 1: Render six snapshots**

Render these (the cache keeps them for the eval) and save their text under `.superpowers/` for reading:

| id | page | timestamp |
|---|---|---|
| `amex-platinum-2021-07` | `https://www.americanexpress.com/us/credit-cards/card/platinum/` | `20210702080351` |
| `amex-platinum-2023-10` | same | `20231001025500` |
| `amex-platinum-2025-10` | same | `20251001000147` |
| `amex-gold-<YYYY-MM>` | the Gold URL from Task 5 | its newest snapshot that renders with a fee |
| `venture-x-2021-11` | `https://www.capitalone.com/credit-cards/venture-x/` | `20211109142945` |
| `venture-<YYYY-MM>` | the Venture URL from Task 5 | a snapshot that renders with a fee |

If a snapshot renders blank, take the next one in the same year and ledger the swap.

- [ ] **Step 2: Record expected values**

For each, add a case with `"render": true` in the existing shape. The `program` is `us/programs/amex-mr` or `us/programs/capital-one-miles`. Use the same keys and rules as the existing cases:
- Every value must be readable in the rendered text.
- Earn keys use the taxonomy, including the new categories.
- An offer stated only in dollars is `null`.

- [ ] **Step 3: Check the file**

Run: `node -e 'const s=require("./eval/accuracy-set.json"); const ids=s.cases.map(c=>c.id); console.log(ids.length, new Set(ids).size, s.cases.filter(c=>c.render).length)'`
Expected: `26 26 6`

- [ ] **Step 4: Commit**

```bash
git add eval/accuracy-set.json
git commit -m "eval: add six rendered Amex and Capital One pages to the accuracy set

Extraction on rendered text gets measured before any rendered card is
backfilled. Values were read from the rendered text and still need a
human check, as the set's provenance note says.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Live runs (session) and PRs

These use the maintainer's Claude subscription (no API dollars) and the Wayback Machine at one render a minute.

- [ ] **Step 1: Accuracy set through the session**

Run: `npx tsx scripts/eval-accuracy.ts --via session`
Expected: precision ≥ 0.98 and recall ≥ 0.80. If not, stop and report the rejected quotes and mistakes before backfilling anything.

- [ ] **Step 2: Amex Platinum canary**

Run:
- `npm run -s backfill -- us/cards/amex/platinum --estimate`
- then `npx tsx scripts/backfill.ts us/cards/amex/platinum --dry-run`

Check:
- `npm run -s validate` passes;
- `npm run -s as-of -- us/cards/amex/platinum <date>` shows the fee at `$695` for 2023-06-01 and `$895` for 2026-01-01;
- every event in `.cache/backfill/us-cards-amex-platinum.md` is plausible, and any doubtful row is listed for the maintainer.

- [ ] **Step 3: The rest, in one background chain**

Run the dry runs for the other targets from Task 5, one after another, logging each to `.superpowers/…`. A card that stops at `ArchiveBlockedError` or a usage limit is rerun later; the caches make the rerun resume.

- [ ] **Step 4: Review and open PRs**

- Review each card the same way as Step 2.
- Fix extraction defects with TDD and re-run from the store (free) before opening PRs.
- Then, for each card, move the dry-run file aside (`.cache/backfill/next/`) and run the non-dry backfill to open its PR from stored answers.
- Report the PR list, the doubtful rows, and the cost (session calls, renders, API equivalent) to the maintainer. Merging is the maintainer's call.
