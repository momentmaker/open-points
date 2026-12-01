# open-points Leads (Plan 2c, part 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Find dated claims about each card's changes on the web, check them against the pages they cite, and use them to:
- narrow archive change windows,
- add events for existing cardholders,
- fill gaps the archive couldn't read,

without overriding the issuers' own pages.

**Architecture:** `pipelines/leads/` holds these pieces:
- `types`: the lead schema
- `dates` and `robots`: pure helpers
- `check`: confirms a lead against its fetched page
- `questions`: builds the questions from a card's timeline
- `finder`: a headless Claude session with web search and fetch
- `apply`: the merge rules
- `report`: the PR body

`scripts/leads.ts` wires them together and opens one PR per card. `scripts/eval-leads.ts` gates the whole pipeline on a hand-confirmed set of well-known changes.

**Tech Stack:** As before (Node ≥ 22, TypeScript strict ESM, `tsx`, `node:test`, `zod` 4). Discovery uses `claude -p` through the existing `RunCli` and `runClaudeCli`.

**Spec:** `docs/superpowers/specs/2026-12-01-open-points-leads-design.md` (parent: `docs/superpowers/specs/2026-11-29-open-points-v1-design.md` §4.6, §5.2)

## Global Constraints

- **Everything in Plans 1 through 2c part 1 still holds:**
  - canonical JSON
  - `null` = unknown
  - raw pages only in `.cache/`
  - quotes ≤ 200 characters and only on primary sources
  - commit messages that explain why and end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`
- **Source rules:**
  - Blog and forum sources are `type: "secondary"`, `kind: "blog"` or `"forum"`, `quote: null`.
  - Press releases, program announcements and issuer pages are `type: "primary"` with a quote that appears on the fetched page.
- **A lead is applied only if confirmed:**
  - `robots.txt` allows the fetch;
  - the page returns 200;
  - the page text states the new value and the date.
- **Merge rule: add and narrow, never override.**
  - A lead outside an archive event's window, or with values that disagree with the replayed state, is listed as conflicting and not applied.
  - Each application must leave `checkTimeline` empty, or it is rolled back and listed as conflicting.
- **Session settings:** discovery runs `claude -p` with `--tools WebSearch,WebFetch`, `--allowedTools WebSearch,WebFetch`, `--setting-sources ""`, `--strict-mcp-config`, `--disable-slash-commands` and `--no-session-persistence`, on model `claude-opus-5-5`, effort `medium`.
- **No PR is merged** without the maintainer's go-ahead.

## Review Focus

1. **A lead dated by month only** (`2025-06`) must match a page that says "June 2025" and must narrow an event to that month. It must never be treated as the 1st of the month for matching. Tests in Tasks 1 and 5.
2. **Running `npm run leads` twice** on the same card must not add sources or events twice. Test in Task 5.
3. **An existing-cardholder lead whose old value disagrees** with the replayed existing-cardholder state is rejected, not applied. Test in Task 5.
4. **A lead that would make the timeline fail replay or overlap checks** is rolled back while the other leads still apply. Test in Task 5.
5. **A primary-kind lead whose quote isn't on the page** is downgraded to a secondary blog source with no quote, not dropped. Test in Task 2.

## File Structure

```
pipelines/leads/types.ts       leadValueSchema, leadSchema, leadsSchema, Lead, LeadValue, isPrimaryKind, VALID_PATH
pipelines/leads/dates.ts       statesDate(text, date)
pipelines/leads/robots.ts      parseRobots, isAllowed, RobotsGate
pipelines/leads/check.ts       checkLead(lead, pageText) → LeadCheck
pipelines/leads/questions.ts   questionsFor(timeline, cardName, today), describeValue
pipelines/leads/finder.ts      LeadFinder (claude -p with WebSearch/WebFetch), DiskJsonStore, LEAD_SYSTEM_PROMPT
pipelines/leads/apply.ts       applyLeads(timeline, leads, opts) → { timeline, outcomes }
pipelines/leads/report.ts      leadsMarkdown(id, outcomes, unconfirmed)
pipelines/backfill/pr.ts       openPullRequest gains `kind` (branch "<kind>/<id>", title "<kind>: <id>")
scripts/leads.ts               npm run leads -- <id> [--dry-run]
scripts/eval-leads.ts          npm run eval:leads
eval/lead-set.json             ~8 well-known changes with confirm URLs
```

---

### Task 1: Pure helpers (lead types, dates, robots)

**Files:**
- Create: `pipelines/leads/types.ts`, `pipelines/leads/dates.ts`, `pipelines/leads/dates.test.ts`, `pipelines/leads/robots.ts`, `pipelines/leads/robots.test.ts`
- Modify: `pipelines/extract/verify.ts` (export `statesNumber` and `statesFxFee`)

**Interfaces:**
- Produces:
  - `leadValueSchema`, `leadSchema` and `leadsSchema` (zod), with `type Lead` and `type LeadValue`
  - `isPrimaryKind(kind): boolean` and `VALID_PATH: RegExp`
  - `statesDate(text: string, date: string): boolean`
  - `parseRobots(text: string): RobotsRules` and `isAllowed(rules: RobotsRules, path: string): boolean`
  - `class RobotsGate { constructor(fetcher: Fetcher); allowed(url: string): Promise<boolean> }`
  - `statesNumber` and `statesFxFee` exported from `verify.ts`

- [ ] **Step 1: Write the failing tests**

`pipelines/leads/dates.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { statesDate } from "./dates.js";

test("a full date is found in the common written forms", () => {
  for (const text of ["Effective June 23, 2025 the fee", "on Jun. 23rd 2025,", "from 23 June 2025", "as of 6/23/2025", "starting 06/23/25", "2025-06-23"]) {
    assert.equal(statesDate(text, "2025-06-23"), true, text);
  }
});

test("a different day in the same month doesn't count", () => {
  assert.equal(statesDate("June 23, 2025", "2025-06-03"), false);
  assert.equal(statesDate("6/23/2025", "2025-06-03"), false);
});

test("a month-only date matches the month and year written out", () => {
  assert.equal(statesDate("The new fee arrives in June 2025 for applicants", "2025-06"), true);
  assert.equal(statesDate("The new fee arrives in July 2025", "2025-06"), false);
});
```

`pipelines/leads/robots.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { isAllowed, parseRobots, RobotsGate } from "./robots.js";

const ROBOTS = ["User-agent: Googlebot", "Disallow: /", "", "User-agent: *", "Disallow: /private/", "Allow: /private/press/", "Disallow: /*.pdf$"].join("\n");

test("rules for every agent are read and the longest match wins", () => {
  const rules = parseRobots(ROBOTS);
  assert.equal(isAllowed(rules, "/2025/06/fee-change/"), true);
  assert.equal(isAllowed(rules, "/private/notes"), false);
  assert.equal(isAllowed(rules, "/private/press/release"), true);
  assert.equal(isAllowed(rules, "/files/terms.pdf"), false);
});

test("a site without robots.txt allows everything, and the file is fetched once per host", async () => {
  const urls: string[] = [];
  const gate = new RobotsGate({
    get: async (url: string) => {
      urls.push(url);
      return { url, status: 404, fetchedAt: "", body: "" };
    },
  });
  assert.equal(await gate.allowed("https://blog.test/a"), true);
  assert.equal(await gate.allowed("https://blog.test/b"), true);
  assert.deepEqual(urls, ["https://blog.test/robots.txt"]);
});

test("a disallowed path is refused", async () => {
  const gate = new RobotsGate({ get: async (url: string) => ({ url, status: 200, fetchedAt: "", body: ROBOTS }) });
  assert.equal(await gate.allowed("https://blog.test/private/x"), false);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test 2>&1 | grep -E "ERR_MODULE_NOT_FOUND\]" | sed 's#.*Cannot#Cannot#' | sort -u`
Expected: `Cannot find module` for `dates.js` and `robots.js`

- [ ] **Step 3: Implement**

In `pipelines/extract/verify.ts`, change `function statesNumber(` to `export function statesNumber(` and `function statesFxFee(` to `export function statesFxFee(`.

`pipelines/leads/types.ts`:

```ts
import { z } from "zod";

export const LEAD_KINDS = ["blog", "forum", "press-release", "program-announcement", "official-page"] as const;
const PRIMARY_KINDS: ReadonlySet<string> = new Set(["press-release", "program-announcement", "official-page"]);

export const VALID_PATH = /^\/(annual_fee|offers\/public|fx_fee_bps|earn\/[a-z0-9-]+)$/;

export const leadValueSchema = z.object({
  amount_minor: z.number().int().nullable().describe("Annual fee in minor units: $895 is 89500"),
  points: z.number().nullable().describe("Welcome-offer bonus points, or the earn rate's points per $1"),
  spend_minor: z.number().int().nullable().describe("Welcome-offer spend in minor units: $8,000 is 800000"),
  months: z.number().int().nullable().describe("Welcome-offer spending window in months"),
  bps: z.number().int().nullable().describe("Foreign transaction fee in basis points: 3% is 300, none is 0"),
});

export const leadSchema = z.object({
  path: z.string().describe('"/annual_fee", "/offers/public", "/fx_fee_bps", or "/earn/<category>" with "-portal" for rates only through the issuer\'s travel site'),
  audience: z.enum(["new", "existing", "all"]),
  date: z.string().describe("When the change took effect: YYYY-MM-DD, or YYYY-MM if the source gives only the month"),
  from: leadValueSchema.nullable(),
  to: leadValueSchema,
  source_url: z.string(),
  source_kind: z.enum(LEAD_KINDS),
  quote: z.string().nullable().describe("Press releases and issuer pages only: the sentence that states the change, copied exactly"),
});

export const leadsSchema = z.object({ leads: z.array(leadSchema) });

export type Lead = z.infer<typeof leadSchema>;
export type LeadValue = z.infer<typeof leadValueSchema>;

export function isPrimaryKind(kind: Lead["source_kind"]): boolean {
  return PRIMARY_KINDS.has(kind);
}
```

`pipelines/leads/dates.ts`:

```ts
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

function monthNames(month: number): string {
  const name = MONTHS[month - 1];
  return `(?:${name}|${name.slice(0, 3)}\\.?)`;
}

export function statesDate(text: string, date: string): boolean {
  const flat = text.replace(/\s+/g, " ").toLowerCase();
  const [y, m, d] = date.split("-").map(Number);
  const month = monthNames(m);
  const mm = String(m).padStart(2, "0");
  if (!d) return new RegExp(`${month} ${y}(?!\\d)|(?<!\\d)${y}-${mm}(?!-?\\d)`).test(flat);
  const dd = String(d).padStart(2, "0");
  const yy = String(y).slice(2);
  const ordinal = `${d}(?:st|nd|rd|th)?`;
  const patterns = [
    `${month} ${ordinal},? ${y}`,
    `(?<!\\d)${ordinal} ${month},? ${y}`,
    `(?<!\\d)0?${m}/0?${d}/(?:${y}|${yy})(?!\\d)`,
    `(?<!\\d)${y}-${mm}-${dd}(?!\\d)`,
  ];
  return patterns.some((p) => new RegExp(p).test(flat));
}
```

`pipelines/leads/robots.ts`:

```ts
import type { Fetcher } from "../fetch/http.js";

export interface RobotsRules {
  allow: string[];
  disallow: string[];
}

export function parseRobots(text: string): RobotsRules {
  const rules: RobotsRules = { allow: [], disallow: [] };
  let agents: string[] = [];
  let inRules = false;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/#.*/, "").trim();
    const match = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!match) continue;
    const [, field, value] = match;
    const key = field.toLowerCase();
    if (key === "user-agent") {
      if (inRules) agents = [];
      inRules = false;
      agents.push(value.trim().toLowerCase());
    } else if (key === "allow" || key === "disallow") {
      inRules = true;
      if (agents.includes("*") && value.trim() !== "") rules[key].push(value.trim());
    }
  }
  return rules;
}

function toRegex(rule: string): RegExp {
  const anchored = rule.endsWith("$");
  const body = (anchored ? rule.slice(0, -1) : rule).replace(/[.+?^{}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${body}${anchored ? "$" : ""}`);
}

export function isAllowed(rules: RobotsRules, path: string): boolean {
  const best = (list: string[]) => Math.max(-1, ...list.filter((r) => toRegex(r).test(path)).map((r) => r.length));
  return best(rules.allow) >= best(rules.disallow);
}

export class RobotsGate {
  private readonly rules = new Map<string, Promise<RobotsRules>>();

  constructor(private readonly fetcher: Fetcher) {}

  async allowed(url: string): Promise<boolean> {
    const { origin, pathname, search } = new URL(url);
    if (!this.rules.has(origin)) {
      this.rules.set(
        origin,
        this.fetcher.get(`${origin}/robots.txt`).then((r) => (r.status === 200 ? parseRobots(r.body) : { allow: [], disallow: [] })),
      );
    }
    return isAllowed(await (this.rules.get(origin) as Promise<RobotsRules>), `${pathname}${search}`);
  }
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail)" && npm run typecheck`
Expected: all pass, typecheck silent

- [ ] **Step 5: Commit**

```bash
git add pipelines/leads pipelines/extract/verify.ts
git commit -m "feat: add lead types, date matching and robots.txt rules

Leads cite blog posts and press releases that we fetch ourselves. Dates
must be found in the forms those pages use, and robots.txt must allow
the fetch before any page is read.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Confirming a lead against its page

**Files:**
- Create: `pipelines/leads/check.ts`, `pipelines/leads/check.test.ts`

**Interfaces:**
- Consumes: `Lead`, `VALID_PATH`, `isPrimaryKind` (Task 1); `statesDate` (Task 1); `statesNumber`, `statesFxFee` (Task 1 export); `compactForMatch` (`pipelines/text/text.ts`)
- Produces:
  - `type LeadCheck = { status: "confirmed"; lead: Lead } | { status: "unconfirmed"; lead: Lead; reason: string }`
  - `checkLead(lead: Lead, pageText: string): LeadCheck`

- [ ] **Step 1: Write the failing tests**

`pipelines/leads/check.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkLead } from "./check.js";
import type { Lead } from "./types.js";

const value = (v: Partial<Lead["to"]>): Lead["to"] => ({ amount_minor: null, points: null, spend_minor: null, months: null, bps: null, ...v });
const LEAD: Lead = {
  path: "/annual_fee",
  audience: "new",
  date: "2025-09-18",
  from: value({ amount_minor: 69500 }),
  to: value({ amount_minor: 89500 }),
  source_url: "https://blog.test/platinum-895",
  source_kind: "blog",
  quote: null,
};
const PAGE = "Amex Platinum refresh. Starting September 18, 2025, the annual fee for new applicants is $895.";

test("a lead whose page states the value and the date is confirmed", () => {
  assert.equal(checkLead(LEAD, PAGE).status, "confirmed");
});

test("a lead whose page lacks the new value or the date is unconfirmed", () => {
  const noValue = checkLead({ ...LEAD, to: value({ amount_minor: 99500 }) }, PAGE);
  assert.deepEqual([noValue.status, noValue.status === "unconfirmed" && noValue.reason], ["unconfirmed", "the page doesn't state the new value"]);
  const noDate = checkLead({ ...LEAD, date: "2025-10-01" }, PAGE);
  assert.deepEqual([noDate.status, noDate.status === "unconfirmed" && noDate.reason], ["unconfirmed", "the page doesn't state the date"]);
});

test("a lead on a field the dataset doesn't track is unconfirmed", () => {
  assert.equal(checkLead({ ...LEAD, path: "/credits/uber" }, PAGE).status, "unconfirmed");
});

test("a primary lead keeps its quote only when the quote is on the page and states the value", () => {
  const press = { ...LEAD, source_kind: "press-release" as const, quote: "the annual fee for new applicants is $895." };
  const kept = checkLead(press, PAGE);
  assert.equal(kept.status === "confirmed" && kept.lead.quote, "the annual fee for new applicants is $895.");
  const faked = checkLead({ ...press, quote: "The annual fee is now $895 for everyone." }, PAGE);
  assert.equal(faked.status, "confirmed");
  assert.deepEqual(faked.status === "confirmed" && [faked.lead.source_kind, faked.lead.quote], ["blog", null]);
});

test("a blog lead never keeps a quote", () => {
  const checked = checkLead({ ...LEAD, quote: "the annual fee for new applicants is $895." }, PAGE);
  assert.equal(checked.status === "confirmed" && checked.lead.quote, null);
});

test("an offer's points can't be confirmed by a dollar amount", () => {
  const offer = { ...LEAD, path: "/offers/public", to: value({ points: 895 }) };
  assert.equal(checkLead(offer, PAGE).status, "unconfirmed");
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --import tsx --test pipelines/leads/check.test.ts 2>&1 | grep -m1 -o "Cannot find module [^ ]*"`
Expected: `Cannot find module …/pipelines/leads/check.js`

- [ ] **Step 3: Implement**

`pipelines/leads/check.ts`:

```ts
import { statesFxFee, statesNumber } from "../extract/verify.js";
import { compactForMatch } from "../text/text.js";
import { statesDate } from "./dates.js";
import { isPrimaryKind, VALID_PATH, type Lead } from "./types.js";

export type LeadCheck = { status: "confirmed"; lead: Lead } | { status: "unconfirmed"; lead: Lead; reason: string };

function statesValue(text: string, lead: Lead): boolean {
  const to = lead.to;
  if (lead.path === "/annual_fee") {
    return to.amount_minor !== null && (statesNumber(text, to.amount_minor / 100) || statesNumber(text, to.amount_minor));
  }
  if (lead.path === "/offers/public") return to.points !== null && statesNumber(text, to.points, true);
  if (lead.path === "/fx_fee_bps") return to.bps !== null && statesFxFee(text, to.bps);
  return to.points !== null && statesNumber(text, to.points);
}

export function checkLead(lead: Lead, pageText: string): LeadCheck {
  if (!VALID_PATH.test(lead.path)) return { status: "unconfirmed", lead, reason: `the dataset doesn't track ${lead.path}` };
  if (!statesValue(pageText, lead)) return { status: "unconfirmed", lead, reason: "the page doesn't state the new value" };
  if (!statesDate(pageText, lead.date)) return { status: "unconfirmed", lead, reason: "the page doesn't state the date" };
  if (!isPrimaryKind(lead.source_kind)) return { status: "confirmed", lead: { ...lead, quote: null } };
  const quote = lead.quote;
  const quoted = quote !== null && compactForMatch(pageText).includes(compactForMatch(quote)) && statesValue(quote, lead);
  return { status: "confirmed", lead: quoted ? lead : { ...lead, source_kind: "blog", quote: null } };
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail)" && npm run typecheck`
Expected: all pass

- [ ] **Step 5: Commit**

```bash
git add pipelines/leads/check.ts pipelines/leads/check.test.ts
git commit -m "feat: confirm each lead against the page it cites

A lead is only usable if the page we fetch ourselves states its new
value and date. A press-release lead whose quote isn't on the page
still counts, but only as a URL-only secondary source.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Questions from a card's timeline

**Files:**
- Create: `pipelines/leads/questions.ts`, `pipelines/leads/questions.test.ts`

**Interfaces:**
- Consumes: `Timeline` (`src/replay.ts`)
- Produces:
  - `describeValue(path: string, value: unknown): string`
  - `questionsFor(timeline: Timeline, cardName: string, today: string): string[]`

- [ ] **Step 1: Write the failing tests**

`pipelines/leads/questions.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Timeline } from "../../src/replay.js";
import { describeValue, questionsFor } from "./questions.js";

const fee = (amount: number) => ({ amount, currency: "USD", tax_included: null, first_year_waived: false, waiver_condition: null });
const offer = (points: number, spend: number, months: number) => ({
  tiers: [{ spend: { amount: spend, currency: "USD" }, months, rewards: [{ type: "points", points, program: "us/programs/amex-mr" }] }],
  eligibility_text: null,
  via: null,
});
const event = (key: string, effective: Timeline["events"][number]["effective"], path: string, from: unknown, to: unknown) => ({
  key,
  announced: null,
  effective,
  audience: "new" as const,
  changes: [{ op: "set" as const, path, from, to }],
  sources: [],
  note: null,
});
const TIMELINE = {
  $schema: "x",
  id: "us/cards/amex/platinum",
  initial: { effective: "2019-10-01", state: {}, sources: [] },
  events: [
    event("2021-08-annual-fee", { not_before: "2020-12-21", not_after: "2021-08-27" }, "/annual_fee", fee(55000), fee(69500)),
    event("2022-07-offers-public", "2022-07-18", "/offers/public", offer(125000, 600000, 6), offer(100000, 600000, 6)),
  ],
} as Timeline;

test("values are described the way a person would search for them", () => {
  assert.equal(describeValue("/annual_fee", fee(69500)), "$695");
  assert.equal(describeValue("/offers/public", offer(100000, 600000, 6)), "100,000 points after $6,000 in 6 months");
  assert.equal(describeValue("/earn/dining", { points: 4 }), "4x");
  assert.equal(describeValue("/fx_fee_bps", 0), "no foreign transaction fee");
});

test("a wide window gets a dating question for new applicants and existing cardholders", () => {
  const questions = questionsFor(TIMELINE, "The Platinum Card from American Express", "2026-12-01");
  assert.ok(questions.some((q) => q.includes("annual fee changed from $550 to $695 between 2020-12-21 and 2021-08-27")));
});

test("every fee change also gets an existing-cardholder question", () => {
  const questions = questionsFor(TIMELINE, "The Platinum Card from American Express", "2026-12-01");
  assert.ok(questions.some((q) => q.startsWith("When did existing cardholders of The Platinum Card from American Express start paying $695")));
});

test("an exactly dated non-fee change gets no question", () => {
  const questions = questionsFor(TIMELINE, "The Platinum Card from American Express", "2026-12-01");
  assert.equal(questions.some((q) => q.includes("100,000 points")), false);
});

test("a stretch of more than a year with no change gets a gap question", () => {
  const questions = questionsFor(TIMELINE, "The Platinum Card from American Express", "2026-12-01");
  assert.ok(questions.some((q) => q.includes("between 2022-07-18 and 2026-12-01")));
  assert.equal(questions.some((q) => q.includes("between 2019-10-01 and 2020-12-21")), true);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --import tsx --test pipelines/leads/questions.test.ts 2>&1 | grep -m1 -o "Cannot find module [^ ]*"`
Expected: `Cannot find module …/pipelines/leads/questions.js`

- [ ] **Step 3: Implement**

`pipelines/leads/questions.ts`:

```ts
import type { Timeline } from "../../src/replay.js";

const DAY_MS = 86_400_000;
const WIDE_DAYS = 7;
const GAP_DAYS = 365;

const money = (minor: number): string => `$${(minor / 100).toLocaleString("en-US")}`;

const FIELD_NAMES: Record<string, string> = {
  "/annual_fee": "annual fee",
  "/offers/public": "public welcome offer",
  "/fx_fee_bps": "foreign transaction fee",
};

function fieldName(path: string): string {
  if (path.startsWith("/earn/")) {
    const key = path.slice("/earn/".length);
    return key.endsWith("-portal") ? `earn rate on ${key.slice(0, -"-portal".length)} booked through the issuer's travel site` : `earn rate on ${key}`;
  }
  return FIELD_NAMES[path] ?? path;
}

export function describeValue(path: string, value: unknown): string {
  if (value === undefined || value === null) return "nothing";
  if (path === "/annual_fee") return money((value as { amount: number }).amount);
  if (path === "/offers/public") {
    const tier = (value as { tiers: { spend: { amount: number }; months: number; rewards: { points: number }[] }[] }).tiers[0];
    return `${tier.rewards[0].points.toLocaleString("en-US")} points after ${money(tier.spend.amount)} in ${tier.months} months`;
  }
  if (path === "/fx_fee_bps") return value === 0 ? "no foreign transaction fee" : `${(value as number) / 100}%`;
  return `${(value as { points: number }).points}x`;
}

const start = (e: Timeline["events"][number]["effective"]): string => (typeof e === "string" ? e : e.not_before);
const end = (e: Timeline["events"][number]["effective"]): string => (typeof e === "string" ? e : e.not_after);
const days = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

export function questionsFor(timeline: Timeline, cardName: string, today: string): string[] {
  const questions: string[] = [];
  for (const event of timeline.events.filter((e) => e.audience !== "existing")) {
    const change = event.changes[0];
    const from = "from" in change ? change.from : undefined;
    const to = "to" in change ? change.to : undefined;
    const field = fieldName(change.path);
    if (typeof event.effective !== "string" && days(event.effective.not_before, event.effective.not_after) > WIDE_DAYS) {
      questions.push(
        `The ${cardName}'s ${field} changed from ${describeValue(change.path, from)} to ${describeValue(change.path, to)} between ${event.effective.not_before} and ${event.effective.not_after}. On what date did this take effect for new applicants, and on what date for existing cardholders?`,
      );
    }
    if (change.path === "/annual_fee" && to !== undefined) {
      questions.push(`When did existing cardholders of ${cardName} start paying ${describeValue(change.path, to)}?`);
    }
  }
  const marks = [timeline.initial.effective, ...timeline.events.map((e) => start(e.effective)), today]
    .map((d) => (typeof d === "string" ? d : start(d)))
    .sort();
  const ends = new Map(timeline.events.map((e) => [start(e.effective), end(e.effective)]));
  for (let i = 1; i < marks.length; i += 1) {
    const from = ends.get(marks[i - 1]) ?? marks[i - 1];
    if (days(from, marks[i]) > GAP_DAYS) {
      questions.push(
        `What changes did the ${cardName}'s annual fee, public welcome offer and earn rates have between ${from} and ${marks[i]}? Give each change's effective date and a source.`,
      );
    }
  }
  return questions;
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail)" && npm run typecheck`
Expected: all pass

- [ ] **Step 5: Commit**

```bash
git add pipelines/leads/questions.ts pipelines/leads/questions.test.ts
git commit -m "feat: ask about a card's loose dates, fee changes and gaps

Questions come from the card's own timeline, so the search targets the
changes the archive dated loosely, the fee changes that need an
existing-cardholder date, and the years with nothing readable.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Lead finder (session with web search)

**Files:**
- Create: `pipelines/leads/finder.ts`, `pipelines/leads/finder.test.ts`

**Interfaces:**
- Consumes: `RunCli`, `runClaudeCli` and `SessionLimitError` (`pipelines/extract/claude-code.ts`); `EXTRACTION_MODEL` (`pipelines/extract/claude.ts`); `leadsSchema` and `Lead` (Task 1)
- Produces:
  - `LEAD_SYSTEM_PROMPT: string`
  - `interface JsonStore { get(key: string): unknown | null; set(key: string, value: unknown): void }`
  - `MemoryJsonStore`, `DiskJsonStore(dir)`
  - `class LeadFinder { constructor(run?: RunCli, store?: JsonStore); storeHits: number; report(): CostReport & { apiEquivalentUsd: number }; find(cardName: string, questions: string[], today: string): Promise<Lead[]> }`

- [ ] **Step 1: Write the failing tests**

`pipelines/leads/finder.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { BudgetExceededError } from "../extract/budget.js";
import type { RunCli } from "../extract/claude-code.js";
import { LEAD_SYSTEM_PROMPT, LeadFinder, MemoryJsonStore } from "./finder.js";

const LEAD = {
  path: "/annual_fee",
  audience: "new",
  date: "2025-09-18",
  from: { amount_minor: 69500, points: null, spend_minor: null, months: null, bps: null },
  to: { amount_minor: 89500, points: null, spend_minor: null, months: null, bps: null },
  source_url: "https://blog.test/platinum-895",
  source_kind: "blog",
  quote: null,
};

function stubCli(result: Record<string, unknown>) {
  const calls: { args: string[]; stdin: string }[] = [];
  const run: RunCli = async (args, stdin) => {
    calls.push({ args, stdin });
    return JSON.stringify({ subtype: "success", is_error: false, total_cost_usd: 0.2, usage: { input_tokens: 10, output_tokens: 20 }, ...result });
  };
  return { run, calls };
}

const value = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

test("the session may only search and fetch the web", async () => {
  const { run, calls } = stubCli({ structured_output: { leads: [LEAD] } });
  await new LeadFinder(run, new MemoryJsonStore()).find("The Platinum Card", ["When did …?"], "2026-12-01");
  const { args, stdin } = calls[0];
  assert.equal(value(args, "--tools"), "WebSearch,WebFetch");
  assert.equal(value(args, "--allowedTools"), "WebSearch,WebFetch");
  assert.equal(value(args, "--setting-sources"), "");
  assert.equal(value(args, "--system-prompt"), LEAD_SYSTEM_PROMPT);
  assert.ok(args.includes("--strict-mcp-config") && args.includes("--no-session-persistence"));
  assert.match(stdin, /Card: The Platinum Card/);
  assert.match(stdin, /1\. When did …\?/);
});

test("leads come back schema-checked and are stored for the next run", async () => {
  const { run, calls } = stubCli({ structured_output: { leads: [LEAD] } });
  const finder = new LeadFinder(run, new MemoryJsonStore());
  assert.equal((await finder.find("The Platinum Card", ["q"], "2026-12-01"))[0].date, "2025-09-18");
  await finder.find("The Platinum Card", ["q"], "2026-12-01");
  assert.equal(calls.length, 1);
  assert.equal(finder.storeHits, 1);
  assert.equal(finder.report().calls, 1);
});

test("a usage limit stops the run", async () => {
  const { run } = stubCli({ is_error: true, subtype: "error_during_execution", api_error_status: 429, result: "usage limit reached" });
  await assert.rejects(new LeadFinder(run, new MemoryJsonStore()).find("Card", ["q"], "2026-12-01"), BudgetExceededError);
});

test("output that doesn't match the lead schema is an error", async () => {
  const { run } = stubCli({ structured_output: { leads: [{ path: "/annual_fee" }] } });
  await assert.rejects(new LeadFinder(run, new MemoryJsonStore()).find("Card", ["q"], "2026-12-01"), /no parseable leads/);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --import tsx --test pipelines/leads/finder.test.ts 2>&1 | grep -m1 -o "Cannot find module [^ ]*"`
Expected: `Cannot find module …/pipelines/leads/finder.js`

- [ ] **Step 3: Implement**

`pipelines/leads/finder.ts`:

```ts
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { CostReport } from "../extract/budget.js";
import { runClaudeCli, SessionLimitError, type RunCli } from "../extract/claude-code.js";
import { EXTRACTION_MODEL } from "../extract/claude.js";
import { leadsSchema, type Lead } from "./types.js";

export const LEAD_SYSTEM_PROMPT = `You find dated, sourced facts about changes to one US credit card's terms.

Use web search and web fetch. For each question, find pages that state the change and the date it took effect: the issuer's press releases and newsroom, the issuer's own pages, and established points-and-miles sites (for example Doctor of Credit, One Mile at a Time, Frequent Miler, The Points Guy, View from the Wing).

Return one lead per change per audience:
- "new" for new applicants, "existing" for current cardholders, "all" only when the source says both changed on the same date.
- date is when the change took effect, not when it was announced. Use YYYY-MM if the source gives only the month. For existing cardholders whose change starts at renewal, use the first date renewals were affected.
- from and to hold only the fields that apply: annual fee in amount_minor ($895 is 89500); welcome offer as points, spend_minor and months; earn rate as points per $1; foreign transaction fee as bps.
- source_url must be a page you fetched that states both the new value and the date. Do not cite a page you did not read.
- quote only for press releases and issuer pages: the exact sentence that states the change. null for blogs and forums.

Only report what a page you read supports. If you can't find a dated source for a question, return no lead for it.`;

const CLI_TOOLS = "WebSearch,WebFetch";
const LIMIT_MESSAGE = /usage limit|rate limit|limit reached/i;

export interface JsonStore {
  get(key: string): unknown | null;
  set(key: string, value: unknown): void;
}

export class MemoryJsonStore implements JsonStore {
  private readonly entries = new Map<string, unknown>();
  get(key: string): unknown | null {
    return this.entries.has(key) ? structuredClone(this.entries.get(key)) : null;
  }
  set(key: string, value: unknown): void {
    this.entries.set(key, structuredClone(value));
  }
}

export class DiskJsonStore implements JsonStore {
  constructor(private readonly dir: string) {}
  private pathFor(key: string): string {
    return join(this.dir, `${key}.json`);
  }
  get(key: string): unknown | null {
    const path = this.pathFor(key);
    return existsSync(path) ? JSON.parse(readFileSync(path, "utf-8")) : null;
  }
  set(key: string, value: unknown): void {
    mkdirSync(this.dir, { recursive: true });
    const path = this.pathFor(key);
    writeFileSync(`${path}.tmp`, JSON.stringify(value));
    renameSync(`${path}.tmp`, path);
  }
}

interface CliResult {
  is_error?: boolean;
  subtype?: string;
  api_error_status?: number | null;
  result?: string;
  structured_output?: unknown;
  total_cost_usd?: number;
  usage?: { input_tokens?: number; output_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number };
}

export class LeadFinder {
  storeHits = 0;
  private calls = 0;
  private inputTokens = 0;
  private outputTokens = 0;
  private apiEquivalentUsd = 0;

  constructor(
    private readonly run: RunCli = runClaudeCli,
    private readonly store: JsonStore = new MemoryJsonStore(),
  ) {}

  report(): CostReport & { apiEquivalentUsd: number } {
    return { calls: this.calls, inputTokens: this.inputTokens, outputTokens: this.outputTokens, usd: 0, apiEquivalentUsd: this.apiEquivalentUsd };
  }

  async find(cardName: string, questions: string[], today: string): Promise<Lead[]> {
    const message = [`Card: ${cardName}`, `Today: ${today}`, "", "Questions:", ...questions.map((q, i) => `${i + 1}. ${q}`)].join("\n");
    const key = createHash("sha256").update(JSON.stringify([EXTRACTION_MODEL, LEAD_SYSTEM_PROMPT, message])).digest("hex");
    const stored = this.store.get(key);
    if (stored) {
      this.storeHits += 1;
      return leadsSchema.parse(stored).leads;
    }
    const { $schema: _draft, ...schema } = z.toJSONSchema(leadsSchema);
    const args = [
      "-p",
      "--output-format",
      "json",
      "--json-schema",
      JSON.stringify(schema),
      "--system-prompt",
      LEAD_SYSTEM_PROMPT,
      "--model",
      EXTRACTION_MODEL,
      "--effort",
      "medium",
      "--tools",
      CLI_TOOLS,
      "--allowedTools",
      CLI_TOOLS,
      "--setting-sources",
      "",
      "--strict-mcp-config",
      "--disable-slash-commands",
      "--no-session-persistence",
    ];
    const raw = await this.run(args, message);
    let result: CliResult;
    try {
      result = JSON.parse(raw) as CliResult;
    } catch {
      throw new Error(`Claude Code returned no JSON for ${cardName}: ${raw.trim().slice(0, 200)}`);
    }
    const usage = result.usage ?? {};
    this.calls += 1;
    this.inputTokens += (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
    this.outputTokens += usage.output_tokens ?? 0;
    this.apiEquivalentUsd += result.total_cost_usd ?? 0;
    if (result.is_error || result.subtype !== "success") {
      const text = result.result || result.subtype || "unknown error";
      if (result.api_error_status === 429 || LIMIT_MESSAGE.test(text)) throw new SessionLimitError(`Claude Code usage limit reached: ${text}`);
      throw new Error(`Lead search failed for ${cardName}: ${text}`);
    }
    const parsed = leadsSchema.safeParse(result.structured_output);
    if (!parsed.success) throw new Error(`Lead search returned no parseable leads for ${cardName}: ${parsed.error.message}`);
    this.store.set(key, parsed.data);
    return parsed.data.leads;
  }
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail)" && npm run typecheck`
Expected: all pass

- [ ] **Step 5: Commit**

```bash
git add pipelines/leads/finder.ts pipelines/leads/finder.test.ts
git commit -m "feat: search the web for dated leads through a Claude session

One headless session per card, limited to web search and fetch, answers
the card's questions with structured leads. Answers are stored, so a
rerun after a limit or a fix costs nothing.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Applying leads

**Files:**
- Create: `pipelines/leads/apply.ts`, `pipelines/leads/apply.test.ts`

**Interfaces:**
- Consumes:
  - `Lead`, `LeadValue`, `isPrimaryKind` (Task 1)
  - `Timeline`, `TimelineEvent`, `Source`, `asOf` (`src/replay.ts`)
  - `SchemaValidator` (`src/schema.ts`)
  - `checkTimeline`, `eventKey`, `windowStart` (`pipelines/backfill/assemble.ts`)
- Produces:
  - `interface LeadOutcome { lead: Lead; result: "narrowed" | "sourced" | "added" | "already-applied" | "conflicting"; detail: string; eventKey?: string }`
  - `applyLeads(timeline: Timeline, leads: Lead[], opts: { validator: SchemaValidator; accessed: string; program: string }): { timeline: Timeline; outcomes: LeadOutcome[] }`

The leads passed in are the confirmed ones. The input timeline is not mutated.

- [ ] **Step 1: Write the failing tests**

`pipelines/leads/apply.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Timeline } from "../../src/replay.js";
import { createSchemaValidator } from "../../src/schema.js";
import { assembleTimeline, checkTimeline, type BackfillTarget, type DatedChange } from "../backfill/assemble.js";
import { fee, obs, snap } from "../backfill/fixtures.js";
import { applyLeads } from "./apply.js";
import type { Lead } from "./types.js";

const TARGET: BackfillTarget = {
  card: "The Platinum Card from American Express",
  urls: ["https://www.americanexpress.com/us/credit-cards/card/platinum/"],
  static: {
    name: { en: "The Platinum Card from American Express" },
    issuer: "us/issuers/amex",
    network: "amex",
    segment: "personal",
    family: "platinum",
    status: "active",
    predecessor: null,
    program: "us/programs/amex-mr",
    business: "none",
    requires_local_credit_history: null,
    links: { official: "https://www.americanexpress.com/us/credit-cards/card/platinum/", terms: null },
  },
};
const CHANGE: DatedChange = {
  path: "/annual_fee",
  op: "set",
  from: fee(69500),
  to: fee(89500),
  before: 0,
  after: 1,
  window: { not_before: "2025-05-09", not_after: "2025-11-28" },
  lastOld: snap("20250509000000"),
  firstNew: snap("20251128000000"),
  quote: "Annual Fee: $895",
};
const OBS = [obs("20200702000000", { "/annual_fee": fee(69500) }), obs("20251128000000", { "/annual_fee": fee(89500) })];
const timeline = (): Timeline => assembleTimeline("us/cards/amex/platinum", TARGET, OBS, [CHANGE], "2026-12-01");
const value = (v: Partial<Lead["to"]>): Lead["to"] => ({ amount_minor: null, points: null, spend_minor: null, months: null, bps: null, ...v });
const lead = (over: Partial<Lead>): Lead => ({
  path: "/annual_fee",
  audience: "new",
  date: "2025-09-18",
  from: value({ amount_minor: 69500 }),
  to: value({ amount_minor: 89500 }),
  source_url: "https://blog.test/895",
  source_kind: "blog",
  quote: null,
  ...over,
});
const OPTS = { validator: createSchemaValidator(), accessed: "2026-12-01", program: "us/programs/amex-mr" };

test("a lead inside an event's window narrows it to the lead's date and adds the source", () => {
  const { timeline: out, outcomes } = applyLeads(timeline(), [lead({})], OPTS);
  assert.equal(outcomes[0].result, "narrowed");
  const event = out.events.find((e) => e.changes[0].path === "/annual_fee" && e.audience === "new");
  assert.equal(event?.effective, "2025-09-18");
  assert.ok(event?.sources.some((s) => s.url === "https://blog.test/895" && s.type === "secondary" && s.quote === null));
  assert.ok(event?.sources.some((s) => s.archive_url?.includes("web.archive.org")));
});

test("a month-only lead narrows to the month", () => {
  const { timeline: out } = applyLeads(timeline(), [lead({ date: "2025-09" })], OPTS);
  assert.equal(out.events.find((e) => e.changes[0].path === "/annual_fee")?.effective, "2025-09");
});

test("a lead outside the window is listed as conflicting and changes nothing", () => {
  const { timeline: out, outcomes } = applyLeads(timeline(), [lead({ date: "2025-01-02" })], OPTS);
  assert.equal(outcomes[0].result, "conflicting");
  assert.deepEqual(out, timeline());
});

test("an existing-cardholder lead adds its own event when its old value matches", () => {
  const { timeline: out, outcomes } = applyLeads(timeline(), [lead({ audience: "existing", date: "2026-01-02", source_url: "https://blog.test/renewal" })], OPTS);
  assert.equal(outcomes[0].result, "added");
  const added = out.events.find((e) => e.audience === "existing");
  assert.equal(added?.key, "2026-01-annual-fee-existing");
  assert.deepEqual(added?.changes[0], { op: "set", path: "/annual_fee", from: fee(69500), to: fee(89500) });
});

test("an existing-cardholder lead with the wrong old value is rejected", () => {
  const { outcomes } = applyLeads(timeline(), [lead({ audience: "existing", date: "2026-01-02", from: value({ amount_minor: 55000 }) })], OPTS);
  assert.equal(outcomes[0].result, "conflicting");
});

test("applying the same leads twice changes nothing the second time", () => {
  const once = applyLeads(timeline(), [lead({})], OPTS).timeline;
  const twice = applyLeads(once, [lead({})], OPTS);
  assert.equal(twice.outcomes[0].result, "already-applied");
  assert.deepEqual(twice.timeline, once);
});

test("two leads that disagree on the date are both listed and neither applied", () => {
  const { outcomes, timeline: out } = applyLeads(timeline(), [lead({}), lead({ date: "2025-10-01", source_url: "https://other.test/x" })], OPTS);
  assert.deepEqual(outcomes.map((o) => o.result), ["conflicting", "conflicting"]);
  assert.deepEqual(out, timeline());
});

test("two leads that agree add both sources", () => {
  const { outcomes, timeline: out } = applyLeads(timeline(), [lead({}), lead({ source_url: "https://other.test/x" })], OPTS);
  assert.deepEqual(outcomes.map((o) => o.result), ["narrowed", "sourced"]);
  assert.equal(out.events.find((e) => e.changes[0].path === "/annual_fee")?.sources.filter((s) => s.type === "secondary").length, 2);
});

test("a gap lead adds a new-applicant event when its old value matches the replayed state", () => {
  const gap = lead({ path: "/fx_fee_bps", date: "2022-03-01", from: value({ bps: 300 }), to: value({ bps: 0 }) });
  const base = timeline();
  (base.initial.state as Record<string, unknown>).fx_fee_bps = 300;
  const { outcomes, timeline: out } = applyLeads(base, [gap], OPTS);
  assert.equal(outcomes[0].result, "added");
  assert.ok(out.events.some((e) => e.key === "2022-03-fx-fee-bps"));
});

test("a lead before the first known state is not applied", () => {
  const { outcomes } = applyLeads(timeline(), [lead({ path: "/fx_fee_bps", date: "2018-01-01", from: value({ bps: 300 }), to: value({ bps: 0 }) })], OPTS);
  assert.equal(outcomes[0].result, "conflicting");
});

test("every result passes the dataset checks", () => {
  const { timeline: out } = applyLeads(timeline(), [lead({}), lead({ audience: "existing", date: "2026-01-02", source_url: "https://blog.test/renewal" })], OPTS);
  assert.deepEqual(checkTimeline(createSchemaValidator(), out), []);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --import tsx --test pipelines/leads/apply.test.ts 2>&1 | grep -m1 -o "Cannot find module [^ ]*"`
Expected: `Cannot find module …/pipelines/leads/apply.js`

- [ ] **Step 3: Implement**

`pipelines/leads/apply.ts`:

```ts
import type { DateSpec } from "../../src/dates.js";
import type { Change } from "../../src/pointer.js";
import { asOf, type Audience, type Source, type Timeline, type TimelineEvent } from "../../src/replay.js";
import type { SchemaValidator } from "../../src/schema.js";
import { checkTimeline, eventKey, windowStart } from "../backfill/assemble.js";
import { isPrimaryKind, type Lead, type LeadValue } from "./types.js";

export interface LeadOutcome {
  lead: Lead;
  result: "narrowed" | "sourced" | "added" | "already-applied" | "conflicting";
  detail: string;
  eventKey?: string;
}

interface Options {
  validator: SchemaValidator;
  accessed: string;
  program: string;
}

type Offer = { tiers: { spend: { amount: number; currency: string }; months: number; rewards: { type: string; points: number; program: string }[] }[]; eligibility_text: null; via: null };

const DAY_MS = 86_400_000;

function leadStart(date: string): string {
  return date.length === 7 ? `${date}-01` : date;
}

function leadEnd(date: string): string {
  if (date.length !== 7) return date;
  const [y, m] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

function dayBefore(date: string): string {
  return new Date(Date.parse(date) - DAY_MS).toISOString().slice(0, 10);
}

function valueAt(state: Record<string, unknown> | null, path: string): unknown {
  if (!state) return undefined;
  if (path === "/offers/public") return (state.offers as { public?: unknown } | null)?.public;
  if (path.startsWith("/earn/")) return (state.earn as Record<string, unknown> | null)?.[path.slice("/earn/".length)];
  return state[path.slice(1)];
}

function matches(stateValue: unknown, value: LeadValue | null, path: string): boolean {
  if (value === null) return stateValue === undefined || stateValue === null;
  if (stateValue === undefined || stateValue === null) return false;
  if (path === "/annual_fee") return (stateValue as { amount: number }).amount === value.amount_minor;
  if (path === "/fx_fee_bps") return stateValue === value.bps;
  if (path === "/offers/public") {
    const tier = (stateValue as Offer).tiers[0];
    return (
      tier.rewards[0].points === value.points &&
      (value.spend_minor === null || tier.spend.amount === value.spend_minor) &&
      (value.months === null || tier.months === value.months)
    );
  }
  return (stateValue as { points: number }).points === value.points;
}

function toStateValue(base: unknown, value: LeadValue, path: string, program: string): unknown {
  if (path === "/annual_fee") {
    const fee = (base as Record<string, unknown> | undefined) ?? { currency: "USD", tax_included: null, first_year_waived: false, waiver_condition: null };
    return { ...fee, amount: value.amount_minor };
  }
  if (path === "/fx_fee_bps") return value.bps;
  if (path === "/offers/public") {
    const tier = (base as Offer | undefined)?.tiers[0];
    return {
      tiers: [
        {
          spend: { amount: value.spend_minor ?? tier?.spend.amount ?? 0, currency: "USD" },
          months: value.months ?? tier?.months ?? 3,
          rewards: [{ type: "points", points: value.points, program }],
        },
      ],
      eligibility_text: null,
      via: null,
    };
  }
  const key = path.slice("/earn/".length);
  const portal = key.endsWith("-portal");
  const rate = (base as Record<string, unknown> | undefined) ?? {
    label: `${value.points}x`,
    category: portal ? key.slice(0, -"-portal".length) : key,
    per: { amount: 100, currency: "USD" },
    rounding: null,
    cap: null,
    channel: portal ? "portal" : "any",
    rotating: false,
    auto_top_category: false,
  };
  return { ...rate, points: value.points };
}

function source(lead: Lead, accessed: string): Source {
  const primary = isPrimaryKind(lead.source_kind);
  return {
    url: lead.source_url,
    archive_url: null,
    type: primary ? "primary" : "secondary",
    kind: primary ? lead.source_kind : lead.source_kind === "forum" ? "forum" : "blog",
    accessed,
    quote: primary ? lead.quote : null,
  };
}

function windowOf(effective: DateSpec): { start: string; end: string } {
  if (typeof effective === "string") return { start: leadStart(effective), end: leadEnd(effective) };
  return { start: effective.not_before, end: effective.not_after };
}

function sameChange(change: Change, lead: Lead): boolean {
  const from = "from" in change ? change.from : undefined;
  const to = "to" in change ? change.to : undefined;
  return change.path === lead.path && (lead.from === null || matches(from, lead.from, lead.path)) && matches(to, lead.to, lead.path);
}

function groupKey(lead: Lead): string {
  const audience = lead.audience === "existing" ? "existing" : "new";
  return `${lead.path}|${audience}|${JSON.stringify(lead.to)}`;
}

function applyOne(timeline: Timeline, lead: Lead, opts: Options): { timeline: Timeline; outcome: LeadOutcome } {
  const next = structuredClone(timeline);
  const src = source(lead, opts.accessed);
  const audience: Audience = lead.audience === "existing" ? "existing" : "new";
  const start = leadStart(lead.date);
  const conflicting = (detail: string) => ({ timeline, outcome: { lead, result: "conflicting" as const, detail } });
  if (start <= windowOf(next.initial.effective).start) return conflicting("the date is before the card's first known state");

  const match = next.events.find((e) => (audience === "existing" ? e.audience === "existing" : e.audience !== "existing") && sameChange(e.changes[0], lead));
  if (match) {
    const w = windowOf(match.effective);
    if (start < w.start || leadEnd(lead.date) > w.end) return conflicting(`the date is outside the archive window ${w.start} – ${w.end}`);
    const narrower = typeof match.effective !== "string" || match.effective.length > lead.date.length;
    match.sources.push(src);
    if (narrower) match.effective = lead.date;
    return { timeline: next, outcome: { lead, result: narrower ? "narrowed" : "sourced", detail: `${match.key} → ${lead.date}`, eventKey: match.key } };
  }

  const state = asOf(next, dayBefore(start), audience).state as Record<string, unknown> | null;
  if (!state) return conflicting("the card has no known state just before the date");
  const current = valueAt(state, lead.path);
  if (lead.from !== null && !matches(current, lead.from, lead.path)) return conflicting("the old value disagrees with the replayed state");
  if (matches(current, lead.to, lead.path)) return conflicting("the card already has the new value at that date");
  const to = toStateValue(current, lead.to, lead.path, opts.program);
  const change: Change = current === undefined ? { op: "add", path: lead.path, to } : { op: "set", path: lead.path, from: current, to };
  const used = new Set(next.events.map((e) => e.key));
  const base = eventKey(lead.date, lead.path, new Set());
  let key = audience === "existing" ? `${base}-existing` : base;
  for (let n = 2; used.has(key); n += 1) key = `${audience === "existing" ? `${base}-existing` : base}-${n}`;
  const event: TimelineEvent = {
    key,
    announced: null,
    effective: lead.date,
    audience,
    changes: [change],
    sources: [src],
    note: src.type === "secondary" ? "From a lead; no primary source confirms it yet." : null,
  };
  next.events.push(event);
  next.events.sort((a, b) => windowStart(a.effective).localeCompare(windowStart(b.effective)));
  return { timeline: next, outcome: { lead, result: "added", detail: key, eventKey: key } };
}

export function applyLeads(timeline: Timeline, leads: Lead[], opts: Options): { timeline: Timeline; outcomes: LeadOutcome[] } {
  let current = timeline;
  const outcomes: LeadOutcome[] = [];
  const groups = new Map<string, Lead[]>();
  for (const lead of leads) groups.set(groupKey(lead), [...(groups.get(groupKey(lead)) ?? []), lead]);
  for (const lead of leads) {
    const group = groups.get(groupKey(lead)) ?? [lead];
    if (new Set(group.map((l) => l.date)).size > 1) {
      outcomes.push({ lead, result: "conflicting", detail: "sources disagree on the date" });
      continue;
    }
    if (current.events.some((e) => e.sources.some((s) => s.url === lead.source_url))) {
      outcomes.push({ lead, result: "already-applied", detail: lead.source_url });
      continue;
    }
    const { timeline: candidate, outcome } = applyOne(current, lead, opts);
    if (outcome.result === "conflicting") {
      outcomes.push(outcome);
      continue;
    }
    const issues = checkTimeline(opts.validator, candidate);
    if (issues.length > 0) {
      outcomes.push({ lead, result: "conflicting", detail: `would break the timeline: ${issues[0]}` });
      continue;
    }
    current = candidate;
    outcomes.push(outcome);
  }
  return { timeline: current, outcomes };
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail)" && npm run typecheck`
Expected: all pass. If a test fails, fix the code, not the test, unless the test contradicts the spec's merge rules. Ledger any such ruling.

- [ ] **Step 5: Commit**

```bash
git add pipelines/leads/apply.ts pipelines/leads/apply.test.ts
git commit -m "feat: apply confirmed leads without overriding the archive

A lead can narrow an archive change's window, add an existing-cardholder
event whose old value matches, or fill a gap. Anything outside a window,
disagreeing with the replayed state, contradicting another lead, or
breaking the dataset checks is listed instead of applied.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Report, PR kind and the leads CLI

**Files:**
- Create: `pipelines/leads/report.ts`, `pipelines/leads/report.test.ts`, `scripts/leads.ts`
- Modify: `pipelines/backfill/pr.ts`, `pipelines/backfill/pr.test.ts`, `package.json`

**Interfaces:**
- Consumes: everything from Tasks 1–5; `PoliteFetcher`, `DiskCache`, `DiskHostClock`; `htmlToText`, `looksBlank`; `ensureCleanBase`, `openPullRequest`; `recordRun`, `formatCost`
- Produces:
  - `leadsMarkdown(id: string, outcomes: LeadOutcome[], unconfirmed: { lead: Lead; reason: string }[]): string`
  - `branchFor(id: string, kind?: string)` and `openPullRequest(run, { …, kind? })`, where `kind` defaults to `"backfill"`
  - CLI: `npm run leads -- <id> [--dry-run]`

- [ ] **Step 1: Write the failing tests**

Append to `pipelines/backfill/pr.test.ts`:

```ts
test("a leads PR uses its own branch and title", async () => {
  const { run, calls } = recorder({ "git diff --cached --name-only": "data/x.json\n", "git branch --list leads/us-cards-amex-platinum": "" });
  await openPullRequest(run, { id: "us/cards/amex/platinum", file: "data/x.json", bodyFile: "/tmp/b.md", kind: "leads" });
  assert.ok(calls.includes("git switch -c leads/us-cards-amex-platinum"));
  assert.ok(calls.some((c) => c.includes("--title leads: us/cards/amex/platinum")));
  assert.equal(branchFor("us/cards/amex/platinum", "leads"), "leads/us-cards-amex-platinum");
});
```

`pipelines/leads/report.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { leadsMarkdown } from "./report.js";
import type { Lead } from "./types.js";

const value = { amount_minor: 89500, points: null, spend_minor: null, months: null, bps: null };
const LEAD: Lead = { path: "/annual_fee", audience: "new", date: "2025-09-18", from: null, to: value, source_url: "https://blog.test/895", source_kind: "blog", quote: null };

test("the report lists applied, conflicting and unconfirmed leads in separate sections", () => {
  const md = leadsMarkdown(
    "us/cards/amex/platinum",
    [
      { lead: LEAD, result: "narrowed", detail: "2025-11-annual-fee → 2025-09-18", eventKey: "2025-11-annual-fee" },
      { lead: { ...LEAD, date: "2025-01-02" }, result: "conflicting", detail: "the date is outside the archive window 2025-05-09 – 2025-11-28" },
    ],
    [{ lead: { ...LEAD, source_url: "https://gone.test/x" }, reason: "the page doesn't state the date" }],
  );
  assert.match(md, /## Applied[\s\S]*narrowed[\s\S]*blog\.test\/895/);
  assert.match(md, /## Conflicting[\s\S]*outside the archive window/);
  assert.match(md, /## Unconfirmed[\s\S]*gone\.test\/x[\s\S]*doesn't state the date/);
});

test("an empty report says nothing was found", () => {
  assert.match(leadsMarkdown("us/cards/amex/platinum", [], []), /No leads found\./);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail)|ERR_MODULE_NOT_FOUND\]" | sort -u`
Expected: failures, with `report.js` missing and the leads PR test failing

- [ ] **Step 3: Implement**

In `pipelines/backfill/pr.ts`:
- `branchFor(id: string, kind = "backfill")` returns `` `${kind}/${id.replace(/\//g, "-")}` ``.
- `openPullRequest` options gain `kind?: string`. Use `const kind = opts.kind ?? "backfill";`, `branchFor(opts.id, kind)` and `` const title = `${kind}: ${opts.id}`; ``.
- In `ensureCleanBase`'s message, replace "a backfill PR" with "a PR".

`pipelines/leads/report.ts`:

```ts
import { describeValue } from "./questions.js";
import type { LeadOutcome } from "./apply.js";
import type { Lead, LeadValue } from "./types.js";

const cell = (text: string): string => text.replace(/\|/g, "\\|").replace(/\n/g, " ");

function shown(path: string, value: LeadValue): string {
  if (path === "/annual_fee") return describeValue(path, { amount: value.amount_minor ?? 0 });
  if (path === "/fx_fee_bps") return describeValue(path, value.bps ?? 0);
  if (path === "/offers/public") return `${(value.points ?? 0).toLocaleString("en-US")} points`;
  return `${value.points}x`;
}

const row = (lead: Lead, detail: string): string =>
  `| \`${lead.path}\` | ${lead.audience} | ${lead.date} | ${cell(shown(lead.path, lead.to))} | [${lead.source_kind}](${lead.source_url}) | ${cell(detail)} |`;

export function leadsMarkdown(id: string, outcomes: LeadOutcome[], unconfirmed: { lead: Lead; reason: string }[]): string {
  if (outcomes.length === 0 && unconfirmed.length === 0) return `Leads for \`${id}\`.\n\nNo leads found.\n`;
  const header = "| Path | Audience | Date | New value | Source | Result |\n|---|---|---|---|---|---|";
  const applied = outcomes.filter((o) => o.result !== "conflicting");
  const conflicting = outcomes.filter((o) => o.result === "conflicting");
  const lines = [`Leads for \`${id}\`: ${applied.length} applied, ${conflicting.length} conflicting, ${unconfirmed.length} unconfirmed.`, ""];
  lines.push("## Applied", "", header, ...applied.map((o) => row(o.lead, `${o.result}: ${o.detail}`)), "");
  lines.push("## Conflicting (not applied)", "", header, ...conflicting.map((o) => row(o.lead, o.detail)), "");
  lines.push("## Unconfirmed (not applied)", "", header, ...unconfirmed.map((u) => row(u.lead, u.reason)), "");
  lines.push("Blog and forum sources are cited by URL only. Events backed only by them are unverified until a primary source confirms them.");
  return `${lines.join("\n")}\n`;
}
```

`scripts/leads.ts`:

```ts
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { formatJson } from "../src/canonical.js";
import type { Timeline } from "../src/replay.js";
import { createSchemaValidator } from "../src/schema.js";
import { ensureCleanBase, openPullRequest, type Run } from "../pipelines/backfill/pr.js";
import { formatCost, recordRun } from "../pipelines/cost/cost.js";
import { BudgetExceededError } from "../pipelines/extract/budget.js";
import { DiskCache } from "../pipelines/fetch/cache.js";
import { DiskHostClock, PoliteFetcher } from "../pipelines/fetch/http.js";
import { applyLeads } from "../pipelines/leads/apply.js";
import { checkLead } from "../pipelines/leads/check.js";
import { DiskJsonStore, LeadFinder } from "../pipelines/leads/finder.js";
import { questionsFor } from "../pipelines/leads/questions.js";
import { leadsMarkdown } from "../pipelines/leads/report.js";
import { RobotsGate } from "../pipelines/leads/robots.js";
import type { Lead } from "../pipelines/leads/types.js";
import { htmlToText, looksBlank } from "../pipelines/text/text.js";

const root = join(import.meta.dirname, "..");
const args = process.argv.slice(2);
const [id] = args;
if (!id || id.startsWith("--")) {
  console.error("Usage: npm run leads -- <card-id> [--dry-run]");
  process.exit(1);
}
const dryRun = args.includes("--dry-run");
const exec = promisify(execFile);
const run: Run = async (command, commandArgs) => (await exec(command, commandArgs, { cwd: root })).stdout;
if (!dryRun) await ensureCleanBase(run);

const file = join("data", `${id}.json`);
const timeline = JSON.parse(readFileSync(join(root, file), "utf-8")) as Timeline;
const state = timeline.initial.state as { name: { en: string }; program: string };
const today = new Date().toISOString().slice(0, 10);
const cacheDir = join(root, ".cache");
const fetcher = new PoliteFetcher({ cache: new DiskCache(join(cacheDir, "fetch")), hostClock: new DiskHostClock(join(cacheDir, "hosts")) });
const robots = new RobotsGate(fetcher);
const finder = new LeadFinder(undefined, new DiskJsonStore(join(cacheDir, "leads")));
const slug = id.replace(/\//g, "-");

try {
  const questions = questionsFor(timeline, state.name.en, today);
  console.log(`${id}: ${questions.length} question(s)`);
  const leads = questions.length > 0 ? await finder.find(state.name.en, questions, today) : [];
  const confirmed: Lead[] = [];
  const unconfirmed: { lead: Lead; reason: string }[] = [];
  for (const lead of leads) {
    if (!(await robots.allowed(lead.source_url))) {
      unconfirmed.push({ lead, reason: "robots.txt disallows fetching this page" });
      continue;
    }
    const response = await fetcher.get(lead.source_url);
    const text = response.status === 200 ? htmlToText(response.body) : "";
    if (looksBlank(text)) {
      unconfirmed.push({ lead, reason: `the page couldn't be read (status ${response.status})` });
      continue;
    }
    const checked = checkLead(lead, text);
    if (checked.status === "confirmed") confirmed.push(checked.lead);
    else unconfirmed.push({ lead, reason: checked.reason });
  }
  const { timeline: updated, outcomes } = applyLeads(timeline, confirmed, {
    validator: createSchemaValidator(),
    accessed: today,
    program: state.program,
  });
  writeFileSync(join(root, file), formatJson(updated));
  mkdirSync(join(cacheDir, "leads"), { recursive: true });
  const bodyFile = join(cacheDir, "leads", `${slug}.md`);
  writeFileSync(bodyFile, leadsMarkdown(id, outcomes, unconfirmed));
  const applied = outcomes.filter((o) => o.result !== "conflicting" && o.result !== "already-applied").length;
  console.log(`${leads.length} lead(s): ${applied} applied, ${outcomes.length - applied} not applied, ${unconfirmed.length} unconfirmed. Report: .cache/leads/${slug}.md`);
  if (!dryRun && applied > 0) console.log(`Opened ${await openPullRequest(run, { id, file, bodyFile, kind: "leads" })}`);
} catch (error) {
  if (!(error instanceof BudgetExceededError)) throw error;
  console.error(`${error.message}. Rerun later; stored answers make the rerun resume.`);
  process.exitCode = 1;
} finally {
  const cost = { ...finder.report(), storeHits: finder.storeHits };
  if (recordRun(join(cacheDir, "costs.jsonl"), { ...cost, date: today, command: "leads", subject: id, via: "session" })) console.log(formatCost(cost));
}
```

In `package.json` `scripts`, add `"leads": "tsx scripts/leads.ts"`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test 2>&1 | grep -E "^ℹ (pass|fail)" && npm run typecheck && npm run -s leads; echo "exit=$?"`
Expected: all pass, typecheck silent, then the usage message and `exit=1`

- [ ] **Step 5: Commit**

```bash
git add pipelines scripts/leads.ts package.json
git commit -m "feat: add npm run leads with a three-part report and its own PRs

Each card's PR lists applied, conflicting and unconfirmed leads, so a
reviewer sees what changed, what was held back and why. Leads PRs use
their own branch and title so they never collide with backfill PRs.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Lead accuracy set and gate

**Files:**
- Create: `eval/lead-set.json`, `scripts/eval-leads.ts`
- Modify: `package.json`

- [ ] **Step 1: Build the set (research)**

Confirm each change's effective date from a page you fetch and read: the issuer's newsroom or a dated blog post. Use WebSearch to find candidates, then WebFetch or `curl` to read them. Record each item only if a fetched page states both the value and the date. Write the confirming URL into the item and log the evidence in the ledger.

Items to confirm, with their date and audience:
1. Chase Sapphire Reserve: annual fee $550 → $795, new applicants
2. Chase Sapphire Reserve: annual fee $550 → $795, existing cardholders (first renewals affected)
3. Chase Sapphire Reserve: annual fee $450 → $550, new applicants (January 2020)
4. Amex Platinum: annual fee $550 → $695, new applicants
5. Amex Platinum: annual fee $550 → $695, existing cardholders
6. Amex Platinum: annual fee $695 → $895, new applicants
7. Amex Gold: annual fee $250 → $325, new applicants
8. Amex Platinum: annual fee $695 → $895, existing cardholders

Drop any item you can't confirm from a fetched page, and ledger the drop. Keep at least 6.

`eval/lead-set.json` shape:

```json
{
  "cases": [
    {
      "id": "csr-795-new",
      "card_id": "us/cards/chase/sapphire-reserve",
      "card": "Chase Sapphire Reserve",
      "path": "/annual_fee",
      "audience": "new",
      "date": "YYYY-MM-DD",
      "to": { "amount_minor": 79500, "points": null, "spend_minor": null, "months": null, "bps": null },
      "confirm_url": "https://…"
    }
  ]
}
```

- [ ] **Step 2: Write the runner**

`scripts/eval-leads.ts`:

```ts
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DiskCache } from "../pipelines/fetch/cache.js";
import { DiskHostClock, PoliteFetcher } from "../pipelines/fetch/http.js";
import { checkLead } from "../pipelines/leads/check.js";
import { DiskJsonStore, LeadFinder } from "../pipelines/leads/finder.js";
import { describeValue } from "../pipelines/leads/questions.js";
import { RobotsGate } from "../pipelines/leads/robots.js";
import type { Lead, LeadValue } from "../pipelines/leads/types.js";
import { htmlToText } from "../pipelines/text/text.js";

interface LeadCase {
  id: string;
  card_id: string;
  card: string;
  path: string;
  audience: "new" | "existing";
  date: string;
  to: LeadValue;
  confirm_url: string;
}

const root = join(import.meta.dirname, "..");
const { cases } = JSON.parse(readFileSync(join(root, "eval", "lead-set.json"), "utf-8")) as { cases: LeadCase[] };
const fetcher = new PoliteFetcher({ cache: new DiskCache(join(root, ".cache", "fetch")), hostClock: new DiskHostClock(join(root, ".cache", "hosts")) });
const robots = new RobotsGate(fetcher);
const finder = new LeadFinder(undefined, new DiskJsonStore(join(root, ".cache", "leads")));
const today = new Date().toISOString().slice(0, 10);
let found = 0;

const sameValue = (a: LeadValue, b: LeadValue) => (Object.keys(b) as (keyof LeadValue)[]).every((k) => b[k] === null || a[k] === b[k]);
const sameDate = (got: string, want: string) => (want.length === 7 ? got.slice(0, 7) === want : got === want);

for (const c of cases) {
  const who = c.audience === "existing" ? "existing cardholders" : "new applicants";
  const question = `When did the ${c.card}'s annual fee change to ${describeValue(c.path, { amount: c.to.amount_minor ?? 0 })} for ${who}? Give the effective date and a source.`;
  const leads = await finder.find(c.card, [question], today);
  const confirmed: Lead[] = [];
  for (const lead of leads) {
    if (!(await robots.allowed(lead.source_url))) continue;
    const page = await fetcher.get(lead.source_url);
    const checked = page.status === 200 ? checkLead(lead, htmlToText(page.body)) : null;
    if (checked?.status === "confirmed") confirmed.push(checked.lead);
  }
  const hit = confirmed.find(
    (l) => l.path === c.path && (l.audience === c.audience || l.audience === "all") && sameValue(l.to, c.to) && sameDate(l.date, c.date),
  );
  if (hit) found += 1;
  const dates = confirmed.filter((l) => l.path === c.path).map((l) => `${l.audience} ${l.date}`).join(", ") || "none";
  console.log(`${c.id}: ${hit ? "ok" : "MISSED"} (confirmed leads: ${dates})`);
}

const report = finder.report();
console.log(`\nfound ${found} of ${cases.length}; session calls ${report.calls}, API equivalent $${report.apiEquivalentUsd.toFixed(2)}`);
if (found < cases.length) process.exit(1);
```

In `package.json` `scripts`, add `"eval:leads": "tsx scripts/eval-leads.ts"`.

- [ ] **Step 3: Check and commit**

Run: `npm run typecheck && node -e 'const s=require("./eval/lead-set.json"); console.log(s.cases.length, s.cases.every(c=>/^\d{4}-\d{2}(-\d{2})?$/.test(c.date) && c.confirm_url.startsWith("https://")))'`
Expected: typecheck silent, then `<n ≥ 6> true`

```bash
git add eval/lead-set.json scripts/eval-leads.ts package.json
git commit -m "eval: add a set of well-known dated fee changes for leads

Lead discovery and confirmation must find these, with the right date
and audience, before leads run on any card.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 4: Run the gate (session)**

Run: `npm run -s eval:leads`
Expected: `found <n> of <n>`.

On a miss, read the printed confirmed leads:
- **Wrong date or no lead:** fix the prompt or the checks with TDD, rerun (stored answers persist only until the prompt changes), and ledger the change.
- **A source the checks can't read:** for example a blocked or JS-rendered page. Ledger it. The item may stay as a known miss only if a different item covers the same audience.

---

### Task 8: Run leads on the 19 cards

- [ ] **Step 1: Dry runs**

Run `npm run -s leads -- <id> --dry-run` for every card file under `data/us/cards/`, one after another, logging each run. Restore each file afterwards with `git checkout -- data/` so the next PR run starts clean; the reports stay in `.cache/leads/`.

- [ ] **Step 2: Review**

For each card, read `.cache/leads/<slug>.md`:
- every applied lead's date sits inside its old window, or is an added event whose old value matched;
- conflicting leads are plausible to hold back.

Record doubtful rows for the maintainer.

- [ ] **Step 3: PRs**

For each card with applied leads, run `npm run -s leads -- <id>` without `--dry-run`. It reads stored answers and fetched pages, so it is free, and it opens one PR. Check CI on each. Report the PR list, the doubtful rows, and the session use to the maintainer. Merging is the maintainer's call.
