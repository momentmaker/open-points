# open-points Core (Plan 1 of 4) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the open-points data format, the TypeScript library that reads it (replay, as-of queries, transfer routes), the CI checks that keep the data honest, and a small hand-verified seed dataset.

**Architecture:** Each entity is one canonical JSON file under `data/`. Its path is its id. Timeline entities store an initial state plus dated events made of JSON-Pointer changes. The library replays events per audience, answers as-of queries with uncertainty marking, and searches the transfer graph for booking routes. `npm run validate` combines JSON Schema validation, replay consistency and cross-file integrity checks. `npm run build` produces current-state snapshots, an index and a graph.

**Tech Stack:** Node ≥ 22, TypeScript (strict, ESM), `tsx`, `ajv` (JSON Schema 2020-12) with `ajv-formats`, `node:test`. Same stack as `~/GitHub/momentmaker/open-pilgrimages`.

**Spec:** `docs/superpowers/specs/2026-11-29-open-points-v1-design.md`

## Roadmap (all four plans)

| Plan | Delivers | Depends on |
|---|---|---|
| **1. Core (this plan)** | Format, schemas, library, validation, build, seed data, CI | none |
| 2. Fetch + backfill | Fetch layer with a private cache, Wayback/CFPB/blog sources, extraction with the accuracy set, bisect, PR assembly, flagship acceptance test | 1 |
| 3. Watcher + feeds | Daily page watch, Save Page Now, triage/extraction, draft PRs, RSS leads, `status` branch, `feeds/changes.atom` | 1, 2 |
| 4. Distribution + release | npm package exports and CLI, generated types, `redirects.json`, `check-breaking`, release workflow and weekly patch tags, SQLite asset, docs site, `llms.txt` | 1 |

## Global Constraints

- Node ≥ 22 (`"engines": { "node": ">=22" }`). ESM only (`"type": "module"`). TypeScript `strict`.
- Tests are `node:test` files named `*.test.ts`, placed next to the code they test, run with `node --import tsx --test`.
- Canonical data format: `$schema` first, `id` second, all other keys sorted by code unit at every depth, arrays keep their order, 2-space indent, trailing newline.
- `null` always means unknown. `"none"` means an optional thing is known to be absent. `{}` means a keyed object is known to be empty. `[]` in `requires_any_card` means no card is required.
- An id is the file path under `data/` without `.json`, using `/`. Ids are never deleted.
- Money is `{ "amount": <integer minor units>, "currency": "<ISO 4217>" }`.
- Schema base URL: `https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/`.
- Licenses: code MIT (`LICENSE`), data ODbL v1.0 (`LICENSE-DATA`).
- Every commit message explains why and ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Never commit fetched third-party page content. Only URLs and short quotes from primary sources go into `data/`.

## Review Focus

1. **Impossible or partial dates** (`2023-02-30`, `2024-02`, `2020-13`): leap Februaries end on the 29th, and impossible dates are reported as errors, never crashes. Tests in Task 1 and Task 3.
2. **A change under a map that is still `null`** (adding `/earn/dining` while `earn` is unknown): fails with "parent is null", not a TypeError. Test in Task 2.
3. **`from` values that are equal but written in a different key order** must match. Test in Task 2.
4. **Transfer cycles** (Avios-style A→B→A): route search terminates and never visits a program twice. Test in Task 7.
5. **A schema-invalid file**: reported once, and later checks don't crash on it. Test in Task 8.

## File Structure

```
open-points/
  package.json, tsconfig.json, .gitignore, README.md, LICENSE, LICENSE-DATA
  .github/workflows/validate.yml      CI: test, typecheck, validate
  schema/v0/
    common.schema.json                shared $defs (id, slug, none, dates, money, names, sources)
    timeline.schema.json              generic timeline file (initial + events + changes)
    card|program|issuer|transfer|carrier|alliance.schema.json   file schemas (timeline + typed initial.state)
    card|program|issuer|transfer|carrier|alliance.state.schema.json   state shapes
    transfer-bonus.schema.json, categories.schema.json          record files
  src/
    dates.ts          date strings and windows
    pointer.ts        JSON Pointer change application, deepEqual
    replay.ts         timeline types, replay(), asOf()
    kinds.ts          entity kinds and folder mapping
    schema.ts         ajv-based schema validator
    canonical.ts      canonical key order and formatting
    dataset.ts        loading data/, Entity/Dataset/Issue types, stateOf()
    checks.ts         identity, reference and scope checks
    routes.ts         transfer-route search and point conversion
    validate.ts       full validation pipeline
    build.ts          build outputs (current/, index.json, graph.json)
    test-fixtures.ts  builders, smallWorld(), writeData() for tests
  scripts/
    validate.ts, format.ts, build.ts  CLI entry points
  data/               seed dataset (Task 9)
```

---

### Task 1: Project scaffold and dates

**Files:**
- Create: `package.json`, `tsconfig.json`, `.gitignore`, `README.md`, `LICENSE`, `LICENSE-DATA`
- Create: `src/dates.ts`
- Test: `src/dates.test.ts`

**Interfaces:**
- Consumes: none
- Produces:
  - `type DateSpec = string | { not_before: string; not_after: string }`
  - `interface Window { start: string; end: string }`
  - `isValidFullDate(s: string): boolean`
  - `toWindow(spec: DateSpec): Window` (throws `Error` on an invalid date)

- [ ] **Step 1: Create the scaffold**

`package.json`:

```json
{
  "name": "open-points",
  "version": "0.1.0",
  "description": "Open dataset of travel credit cards, points programs, transfer partners and airline alliances, with the dated history of every change",
  "type": "module",
  "license": "MIT",
  "engines": { "node": ">=22" },
  "scripts": {
    "test": "node --import tsx --test \"src/**/*.test.ts\"",
    "typecheck": "tsc --noEmit",
    "validate": "tsx scripts/validate.ts",
    "format": "tsx scripts/format.ts",
    "build": "tsx scripts/build.ts"
  }
}
```

`tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "esModuleInterop": true,
    "strict": true,
    "resolveJsonModule": true,
    "noEmit": true,
    "skipLibCheck": true,
    "types": ["node"]
  },
  "include": ["src/**/*.ts", "scripts/**/*.ts"]
}
```

`.gitignore`:

```
node_modules/
build/
.cache/
.env
.env.*
.DS_Store
*.log
```

`README.md`:

```markdown
# open-points

An open dataset of travel credit cards, points programs, transfer partners and airline alliances, with the dated history of every change.

**Status: 0.x.** The format can still change and coverage is incomplete. 1.0.0 is the first stable release.

- Data lives in `data/`, one JSON file per entity. The file path is the id: `data/us/cards/chase/sapphire-reserve.json` is `us/cards/chase/sapphire-reserve`.
- The format is defined by `schema/v0/` and explained in `docs/superpowers/specs/2026-11-29-open-points-v1-design.md`.
- `null` means unknown. `"none"` means known to be absent.

## Commands

- `npm test`: library tests
- `npm run validate`: check every data file
- `npm run format`: rewrite data files in canonical format
- `npm run build`: write `build/` (current states, index, graph)

## License

Code: MIT (`LICENSE`). Data: Open Database License v1.0 (`LICENSE-DATA`). Credit the data as "Data: open-points (ODbL)" with a link to this repository.
```

`LICENSE`:

```
MIT License

Copyright (c) 2026 momentmaker

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

Copy the full ODbL text from the sibling repo:

```bash
cp ../open-pilgrimages/LICENSE-DATA ./LICENSE-DATA
head -1 LICENSE-DATA
```

Expected: `Open Data Commons Open Database License (ODbL) v1.0`

Install dev dependencies:

```bash
npm install --save-dev typescript tsx ajv ajv-formats @types/node
```

- [ ] **Step 2: Write the failing tests**

`src/dates.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { isValidFullDate, toWindow } from "./dates.js";

test("a full date is a one-day window", () => {
  assert.deepEqual(toWindow("2020-01-12"), { start: "2020-01-12", end: "2020-01-12" });
});

test("a month covers every day of that month", () => {
  assert.deepEqual(toWindow("2020-01"), { start: "2020-01-01", end: "2020-01-31" });
});

test("February of a leap year ends on the 29th", () => {
  assert.deepEqual(toWindow("2024-02"), { start: "2024-02-01", end: "2024-02-29" });
});

test("February of a common year ends on the 28th", () => {
  assert.deepEqual(toWindow("2023-02"), { start: "2023-02-01", end: "2023-02-28" });
});

test("a year covers January 1 to December 31", () => {
  assert.deepEqual(toWindow("2018"), { start: "2018-01-01", end: "2018-12-31" });
});

test("an explicit window passes through", () => {
  assert.deepEqual(toWindow({ not_before: "2019-12-01", not_after: "2020-02-15" }), {
    start: "2019-12-01",
    end: "2020-02-15",
  });
});

test("a window that ends before it starts is rejected", () => {
  assert.throws(() => toWindow({ not_before: "2020-02-01", not_after: "2020-01-01" }), /not_before is after not_after/);
});

test("an impossible calendar date is rejected", () => {
  assert.equal(isValidFullDate("2023-02-30"), false);
  assert.throws(() => toWindow("2023-02-30"), /Invalid date "2023-02-30"/);
});

test("month 13 is rejected", () => {
  assert.throws(() => toWindow("2020-13"), /Invalid date "2020-13"/);
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `npm test`
Expected: FAIL with `Cannot find module` for `./dates.js`

- [ ] **Step 4: Implement**

`src/dates.ts`:

```ts
export type DateSpec = string | { not_before: string; not_after: string };

export interface Window {
  start: string;
  end: string;
}

const FULL = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH = /^(\d{4})-(\d{2})$/;
const YEAR = /^\d{4}$/;

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isValidFullDate(s: string): boolean {
  const match = FULL.exec(s);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

export function toWindow(spec: DateSpec): Window {
  if (typeof spec === "object") {
    if (!isValidFullDate(spec.not_before) || !isValidFullDate(spec.not_after)) {
      throw new Error(`Invalid date window ${JSON.stringify(spec)}: both ends must be real YYYY-MM-DD dates`);
    }
    if (spec.not_before > spec.not_after) {
      throw new Error(`Invalid date window ${JSON.stringify(spec)}: not_before is after not_after`);
    }
    return { start: spec.not_before, end: spec.not_after };
  }
  if (isValidFullDate(spec)) return { start: spec, end: spec };
  const month = MONTH.exec(spec);
  if (month) {
    const monthNumber = Number(month[2]);
    if (monthNumber < 1 || monthNumber > 12) {
      throw new Error(`Invalid date "${spec}": month must be 01 to 12`);
    }
    const last = String(daysInMonth(Number(month[1]), monthNumber)).padStart(2, "0");
    return { start: `${spec}-01`, end: `${spec}-${last}` };
  }
  if (YEAR.test(spec)) return { start: `${spec}-01-01`, end: `${spec}-12-31` };
  throw new Error(`Invalid date "${spec}": use YYYY, YYYY-MM, YYYY-MM-DD or a {not_before, not_after} window`);
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npm test && npm run typecheck`
Expected: 9 tests pass, typecheck prints nothing

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json tsconfig.json .gitignore README.md LICENSE LICENSE-DATA src/dates.ts src/dates.test.ts
git commit -m "feat: scaffold open-points and add date windows

Partial dates (2020, 2020-01) and explicit windows are how the dataset
says 'we only know this happened in this range', so every later piece
needs one shared, strict interpretation of them.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: JSON Pointer changes

**Files:**
- Create: `src/pointer.ts`
- Test: `src/pointer.test.ts`

**Interfaces:**
- Consumes: none
- Produces:
  - `type Change = { op: "set"; path: string; from: unknown; to: unknown } | { op: "add"; path: string; to: unknown } | { op: "remove"; path: string; from: unknown }`
  - `class ChangeError extends Error`
  - `parsePointer(path: string): string[]`
  - `deepEqual(a: unknown, b: unknown): boolean`
  - `applyChange(state: Record<string, unknown>, change: Change): Record<string, unknown>` (returns a new object; throws `ChangeError`)

- [ ] **Step 1: Write the failing tests**

`src/pointer.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyChange, ChangeError, deepEqual, parsePointer } from "./pointer.js";

const isChangeError = (pattern: RegExp) => (e: unknown) => e instanceof ChangeError && pattern.test(e.message);

test("set replaces a value when from matches", () => {
  assert.deepEqual(applyChange({ fee: 450 }, { op: "set", path: "/fee", from: 450, to: 550 }), { fee: 550 });
});

test("set with a different from value names the likely cause", () => {
  assert.throws(
    () => applyChange({ fee: 450 }, { op: "set", path: "/fee", from: 550, to: 795 }),
    isChangeError(/expected from=550 but state has 450; an earlier event may be missing/),
  );
});

test("from comparison ignores key order", () => {
  const state = { fee: { amount: 450, currency: "USD" } };
  const next = applyChange(state, {
    op: "set",
    path: "/fee",
    from: { currency: "USD", amount: 450 },
    to: { amount: 550, currency: "USD" },
  });
  assert.deepEqual(next.fee, { amount: 550, currency: "USD" });
});

test("add creates a new key", () => {
  assert.deepEqual(applyChange({ earn: {} }, { op: "add", path: "/earn/dining", to: { points: 3 } }), {
    earn: { dining: { points: 3 } },
  });
});

test("add refuses to overwrite an existing key", () => {
  assert.throws(
    () => applyChange({ earn: { dining: 1 } }, { op: "add", path: "/earn/dining", to: 3 }),
    isChangeError(/already exists/),
  );
});

test("remove deletes a key when from matches", () => {
  assert.deepEqual(applyChange({ earn: { dining: 3 } }, { op: "remove", path: "/earn/dining", from: 3 }), { earn: {} });
});

test("a change inside a null map fails with a clear message", () => {
  assert.throws(
    () => applyChange({ earn: null }, { op: "add", path: "/earn/dining", to: { points: 3 } }),
    isChangeError(/parent is null, not an object/),
  );
});

test("a missing intermediate key fails with a clear message", () => {
  assert.throws(() => applyChange({}, { op: "set", path: "/a/b", from: 1, to: 2 }), isChangeError(/"a" does not exist/));
});

test("the input state is not modified", () => {
  const state = { fee: 450 };
  applyChange(state, { op: "set", path: "/fee", from: 450, to: 550 });
  assert.deepEqual(state, { fee: 450 });
});

test("parsePointer unescapes ~1 and ~0", () => {
  assert.deepEqual(parsePointer("/a~1b/c~0d"), ["a/b", "c~d"]);
});

test("deepEqual compares arrays by position", () => {
  assert.equal(deepEqual([1, 2], [1, 2]), true);
  assert.equal(deepEqual([1, 2], [2, 1]), false);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test`
Expected: FAIL with `Cannot find module` for `./pointer.js`

- [ ] **Step 3: Implement**

`src/pointer.ts`:

```ts
export type Change =
  | { op: "set"; path: string; from: unknown; to: unknown }
  | { op: "add"; path: string; to: unknown }
  | { op: "remove"; path: string; from: unknown };

type Obj = Record<string, unknown>;

export class ChangeError extends Error {}

export function parsePointer(path: string): string[] {
  if (!path.startsWith("/")) throw new ChangeError(`Invalid JSON Pointer "${path}": must start with "/"`);
  return path
    .slice(1)
    .split("/")
    .map((segment) => segment.replace(/~1/g, "/").replace(/~0/g, "~"));
}

function isObj(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function describe(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "an array";
  return typeof value;
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, i) => deepEqual(item, b[i]));
  }
  if (!isObj(a) || !isObj(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => Object.hasOwn(b, key) && deepEqual(a[key], b[key]));
}

export function applyChange(state: Obj, change: Change): Obj {
  const next = structuredClone(state);
  const keys = parsePointer(change.path);
  const last = keys.pop() as string;
  let parent: unknown = next;
  for (const key of keys) {
    if (!isObj(parent)) throw new ChangeError(`${change.path}: parent is ${describe(parent)}, not an object`);
    if (!Object.hasOwn(parent, key)) throw new ChangeError(`${change.path}: "${key}" does not exist`);
    parent = parent[key];
  }
  if (!isObj(parent)) throw new ChangeError(`${change.path}: parent is ${describe(parent)}, not an object`);

  const exists = Object.hasOwn(parent, last);
  if (change.op === "add") {
    if (exists) throw new ChangeError(`${change.path}: add target already exists; use "set"`);
    parent[last] = structuredClone(change.to);
    return next;
  }
  if (!exists) throw new ChangeError(`${change.path}: ${change.op} target does not exist`);
  if (!deepEqual(parent[last], change.from)) {
    throw new ChangeError(
      `${change.path}: expected from=${JSON.stringify(change.from)} but state has ${JSON.stringify(parent[last])}; an earlier event may be missing`,
    );
  }
  if (change.op === "set") parent[last] = structuredClone(change.to);
  else delete parent[last];
  return next;
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test && npm run typecheck`
Expected: all tests pass

- [ ] **Step 5: Commit**

```bash
git add src/pointer.ts src/pointer.test.ts
git commit -m "feat: apply JSON Pointer changes with from-value checks

Every history event is a list of set/add/remove changes. Requiring the
old value on set/remove is what lets CI detect a missing event instead
of silently producing a wrong history.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Replay and as-of queries

**Files:**
- Create: `src/replay.ts`
- Test: `src/replay.test.ts`

**Interfaces:**
- Consumes: `toWindow`, `isValidFullDate`, `DateSpec`, `Window` (Task 1); `applyChange`, `ChangeError`, `Change` (Task 2)
- Produces:
  - `type Audience = "new" | "existing"`
  - `interface Source { url: string; archive_url: string | null; type: "primary" | "secondary"; kind: string; accessed: string; quote: string | null }`
  - `interface TimelineEvent { key: string; announced: string | null; effective: DateSpec; audience: Audience | "all"; changes: Change[]; sources: Source[]; note: string | null }`
  - `interface Timeline { $schema: string; id: string; initial: { effective: DateSpec; state: Record<string, unknown>; sources: Source[] }; events: TimelineEvent[] }`
  - `interface ReplayError { eventKey: string; message: string }`
  - `replay(timeline: Timeline, audience: Audience): { state: Record<string, unknown>; errors: ReplayError[] }`
  - `asOf(timeline: Timeline, date: string, audience: Audience): { state: Record<string, unknown> | null; uncertain: string[]; errors: ReplayError[] }`

- [ ] **Step 1: Write the failing tests**

`src/replay.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Change } from "./pointer.js";
import { asOf, replay, type Timeline, type TimelineEvent } from "./replay.js";

function ev(key: string, effective: TimelineEvent["effective"], audience: TimelineEvent["audience"], changes: Change[]): TimelineEvent {
  return { key, announced: null, effective, audience, changes, sources: [], note: null };
}

function feeTimeline(events: TimelineEvent[]): Timeline {
  return {
    $schema: "test",
    id: "us/cards/test-bank/test-card",
    initial: { effective: "2016-08-21", state: { fee: 450 }, sources: [] },
    events,
  };
}

const reserveHistory = feeTimeline([
  ev("fee-2025-new", "2025-06-23", "new", [{ op: "set", path: "/fee", from: 550, to: 795 }]),
  ev("fee-2020", "2020-01-12", "all", [{ op: "set", path: "/fee", from: 450, to: 550 }]),
  ev("fee-2025-existing", "2025-10-26", "existing", [{ op: "set", path: "/fee", from: 550, to: 795 }]),
]);

test("replay applies events in date order, not file order", () => {
  const { state, errors } = replay(reserveHistory, "new");
  assert.deepEqual(errors, []);
  assert.equal(state.fee, 795);
});

test("new applicants and existing cardholders can see different fees on the same day", () => {
  assert.equal(asOf(reserveHistory, "2025-07-01", "new").state?.fee, 795);
  assert.equal(asOf(reserveHistory, "2025-07-01", "existing").state?.fee, 550);
});

test("asOf before a change returns the earlier value", () => {
  assert.equal(asOf(reserveHistory, "2019-12-31", "new").state?.fee, 450);
});

test("asOf on the effective day includes the change", () => {
  assert.equal(asOf(reserveHistory, "2020-01-12", "new").state?.fee, 550);
});

test("asOf before the initial state is unknown", () => {
  assert.equal(asOf(reserveHistory, "2016-01-01", "new").state, null);
});

test("a date inside an event's window keeps the old value and marks the field uncertain", () => {
  const timeline = feeTimeline([ev("fee-2020", "2020-01", "all", [{ op: "set", path: "/fee", from: 450, to: 550 }])]);
  const during = asOf(timeline, "2020-01-15", "new");
  assert.equal(during.state?.fee, 450);
  assert.deepEqual(during.uncertain, ["/fee"]);
  const after = asOf(timeline, "2020-01-31", "new");
  assert.equal(after.state?.fee, 550);
  assert.deepEqual(after.uncertain, []);
});

test("a missing earlier event is reported and the later event is skipped", () => {
  const timeline = feeTimeline([ev("fee-2025-new", "2025-06-23", "new", [{ op: "set", path: "/fee", from: 550, to: 795 }])]);
  const { state, errors } = replay(timeline, "new");
  assert.equal(state.fee, 450);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].eventKey, "fee-2025-new");
  assert.match(errors[0].message, /an earlier event may be missing/);
});

test("events on the same date apply in file order", () => {
  const timeline = feeTimeline([
    ev("first", "2021-05-01", "all", [{ op: "set", path: "/fee", from: 450, to: 500 }]),
    ev("second", "2021-05-01", "all", [{ op: "set", path: "/fee", from: 500, to: 600 }]),
  ]);
  const { state, errors } = replay(timeline, "new");
  assert.deepEqual(errors, []);
  assert.equal(state.fee, 600);
});

test("an event with one failing change applies none of its changes", () => {
  const timeline = feeTimeline([
    ev("mixed", "2021-05-01", "all", [
      { op: "set", path: "/fee", from: 450, to: 550 },
      { op: "set", path: "/missing", from: 1, to: 2 },
    ]),
  ]);
  const { state, errors } = replay(timeline, "new");
  assert.equal(state.fee, 450);
  assert.equal(errors.length, 1);
});

test("an event dated before the initial state is reported", () => {
  const timeline = feeTimeline([ev("too-early", "2015-01-01", "all", [{ op: "set", path: "/fee", from: 450, to: 500 }])]);
  assert.match(replay(timeline, "new").errors[0].message, /before the initial state/);
});

test("an impossible event date is reported instead of crashing", () => {
  const timeline = feeTimeline([ev("bad-date", "2023-02-30", "all", [{ op: "set", path: "/fee", from: 450, to: 500 }])]);
  assert.match(replay(timeline, "new").errors[0].message, /Invalid date "2023-02-30"/);
});

test("asOf rejects a malformed query date", () => {
  assert.throws(() => asOf(reserveHistory, "2020-1-1", "new"), /must be a real YYYY-MM-DD date/);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test`
Expected: FAIL with `Cannot find module` for `./replay.js`

- [ ] **Step 3: Implement**

`src/replay.ts`:

```ts
import { isValidFullDate, toWindow, type DateSpec, type Window } from "./dates.js";
import { applyChange, ChangeError, type Change } from "./pointer.js";

export type Audience = "new" | "existing";
type State = Record<string, unknown>;

export interface Source {
  url: string;
  archive_url: string | null;
  type: "primary" | "secondary";
  kind: string;
  accessed: string;
  quote: string | null;
}

export interface TimelineEvent {
  key: string;
  announced: string | null;
  effective: DateSpec;
  audience: Audience | "all";
  changes: Change[];
  sources: Source[];
  note: string | null;
}

export interface Timeline {
  $schema: string;
  id: string;
  initial: { effective: DateSpec; state: State; sources: Source[] };
  events: TimelineEvent[];
}

export interface ReplayError {
  eventKey: string;
  message: string;
}

interface Placed {
  event: TimelineEvent;
  window: Window;
}

function appliesTo(event: TimelineEvent, audience: Audience): boolean {
  return event.audience === "all" || event.audience === audience;
}

function initialWindow(timeline: Timeline, errors: ReplayError[]): Window | null {
  try {
    return toWindow(timeline.initial.effective);
  } catch (e) {
    errors.push({ eventKey: "initial", message: (e as Error).message });
    return null;
  }
}

function placeEvents(timeline: Timeline, initialStart: string, errors: ReplayError[]): Placed[] {
  const placed: Placed[] = [];
  for (const event of timeline.events) {
    let window: Window;
    try {
      window = toWindow(event.effective);
    } catch (e) {
      errors.push({ eventKey: event.key, message: (e as Error).message });
      continue;
    }
    if (window.start < initialStart) {
      errors.push({ eventKey: event.key, message: `effective ${window.start} is before the initial state (${initialStart})` });
      continue;
    }
    placed.push({ event, window });
  }
  return placed.sort((a, b) => (a.window.start < b.window.start ? -1 : a.window.start > b.window.start ? 1 : 0));
}

function applyEvent(state: State, event: TimelineEvent, errors: ReplayError[]): State {
  let next = state;
  for (const change of event.changes) {
    try {
      next = applyChange(next, change);
    } catch (e) {
      if (!(e instanceof ChangeError)) throw e;
      errors.push({ eventKey: event.key, message: e.message });
      return state;
    }
  }
  return next;
}

export function replay(timeline: Timeline, audience: Audience): { state: State; errors: ReplayError[] } {
  const errors: ReplayError[] = [];
  let state = structuredClone(timeline.initial.state);
  const initial = initialWindow(timeline, errors);
  if (!initial) return { state, errors };
  for (const { event } of placeEvents(timeline, initial.start, errors)) {
    if (appliesTo(event, audience)) state = applyEvent(state, event, errors);
  }
  return { state, errors };
}

export function asOf(
  timeline: Timeline,
  date: string,
  audience: Audience,
): { state: State | null; uncertain: string[]; errors: ReplayError[] } {
  if (!isValidFullDate(date)) throw new Error(`asOf date "${date}" must be a real YYYY-MM-DD date`);
  const errors: ReplayError[] = [];
  const initial = initialWindow(timeline, errors);
  if (!initial || date < initial.end) return { state: null, uncertain: [], errors };

  let state = structuredClone(timeline.initial.state);
  const uncertain = new Set<string>();
  for (const { event, window } of placeEvents(timeline, initial.start, errors)) {
    if (!appliesTo(event, audience)) continue;
    if (window.end <= date) state = applyEvent(state, event, errors);
    else if (window.start <= date) for (const change of event.changes) uncertain.add(change.path);
  }
  return { state, uncertain: [...uncertain].sort(), errors };
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test && npm run typecheck`
Expected: all tests pass

- [ ] **Step 5: Commit**

```bash
git add src/replay.ts src/replay.test.ts
git commit -m "feat: replay timelines per audience and answer as-of queries

History lives in the data, so the library must rebuild any past state:
separately for new applicants and existing cardholders (grandfathering),
and honestly when a change date is only known to a window.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: JSON Schemas and the schema validator

**Files:**
- Create: `schema/v0/common.schema.json`, `schema/v0/timeline.schema.json`
- Create: `schema/v0/{card,program,issuer,transfer,carrier,alliance}.schema.json`
- Create: `schema/v0/{card,program,issuer,transfer,carrier,alliance}.state.schema.json`
- Create: `schema/v0/transfer-bonus.schema.json`, `schema/v0/categories.schema.json`
- Create: `src/kinds.ts`, `src/schema.ts`, `src/test-fixtures.ts`
- Test: `src/schema.test.ts`

**Interfaces:**
- Consumes: none
- Produces:
  - `type Kind = "card" | "program" | "issuer" | "transfer" | "carrier" | "alliance" | "transfer-bonus" | "categories"`
  - `KIND_BY_FOLDER: Readonly<Record<string, Kind>>`, `TIMELINE_KINDS: ReadonlySet<Kind>`, `kindOfId(id: string): Kind | null`
  - `SCHEMA_BASE: string`, `SCHEMA_DIR: string`
  - `interface SchemaIssue { path: string; message: string }`
  - `createSchemaValidator(): SchemaValidator` where `SchemaValidator = { validateFile(kind: Kind, json: unknown): SchemaIssue[]; validateState(kind: Kind, state: unknown): SchemaIssue[] }`
  - In `src/test-fixtures.ts`: `source()`, `event()`, `timeline()`, `cardState()`, `programState()`, `airlineProgramState()`, `transferState()`, `carrierState()`, `allianceState()`, `issuerState()`, `categoriesFile()`, `smallWorld()`, `tl()`, and `type TimelineJson`

- [ ] **Step 1: Write the schemas**

`schema/v0/common.schema.json`:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/common.schema.json",
  "$defs": {
    "id": { "type": "string", "pattern": "^(global|[a-z]{2})(/[a-z0-9][a-z0-9-]*)+$" },
    "slug": { "type": "string", "pattern": "^[a-z0-9][a-z0-9-]*$" },
    "none": { "const": "none" },
    "date": { "type": "string", "pattern": "^[0-9]{4}(-[0-9]{2}(-[0-9]{2})?)?$" },
    "fullDate": { "type": "string", "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" },
    "dateSpec": {
      "anyOf": [
        { "$ref": "#/$defs/date" },
        {
          "type": "object",
          "required": ["not_before", "not_after"],
          "properties": {
            "not_before": { "$ref": "#/$defs/fullDate" },
            "not_after": { "$ref": "#/$defs/fullDate" }
          },
          "additionalProperties": false
        }
      ]
    },
    "money": {
      "type": "object",
      "required": ["amount", "currency"],
      "properties": {
        "amount": { "type": "integer" },
        "currency": { "type": "string", "pattern": "^[A-Z]{3}$" }
      },
      "additionalProperties": false
    },
    "localizedName": {
      "type": "object",
      "required": ["en"],
      "propertyNames": { "pattern": "^[a-z]{2,3}(-[A-Za-z0-9]+)*$" },
      "additionalProperties": { "type": "string", "minLength": 1 }
    },
    "url": { "type": "string", "format": "uri", "pattern": "^https?://" },
    "optionalUrl": { "anyOf": [{ "$ref": "#/$defs/url" }, { "type": "null" }] },
    "source": {
      "type": "object",
      "required": ["url", "archive_url", "type", "kind", "accessed", "quote"],
      "properties": {
        "url": { "$ref": "#/$defs/url" },
        "archive_url": { "$ref": "#/$defs/optionalUrl" },
        "type": { "enum": ["primary", "secondary"] },
        "kind": {
          "enum": ["official-page", "terms", "cfpb-agreement", "press-release", "program-announcement", "blog", "forum"]
        },
        "accessed": { "$ref": "#/$defs/fullDate" },
        "quote": { "anyOf": [{ "type": "string", "minLength": 1, "maxLength": 200 }, { "type": "null" }] }
      },
      "additionalProperties": false,
      "allOf": [
        {
          "if": { "properties": { "type": { "const": "secondary" } }, "required": ["type"] },
          "then": { "properties": { "quote": { "type": "null" }, "kind": { "enum": ["blog", "forum"] } } }
        },
        {
          "if": { "properties": { "type": { "const": "primary" } }, "required": ["type"] },
          "then": {
            "properties": {
              "kind": { "enum": ["official-page", "terms", "cfpb-agreement", "press-release", "program-announcement"] }
            }
          }
        }
      ]
    },
    "sources": { "type": "array", "minItems": 1, "items": { "$ref": "#/$defs/source" } },
    "links": {
      "type": "object",
      "required": ["official"],
      "properties": { "official": { "$ref": "#/$defs/optionalUrl" } },
      "additionalProperties": false
    }
  }
}
```

`schema/v0/timeline.schema.json`:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/timeline.schema.json",
  "type": "object",
  "required": ["$schema", "id", "initial", "events"],
  "properties": {
    "$schema": { "type": "string" },
    "id": { "$ref": "common.schema.json#/$defs/id" },
    "initial": {
      "type": "object",
      "required": ["effective", "state", "sources"],
      "properties": {
        "effective": { "$ref": "common.schema.json#/$defs/dateSpec" },
        "state": { "type": "object" },
        "sources": { "$ref": "common.schema.json#/$defs/sources" }
      },
      "additionalProperties": false
    },
    "events": { "type": "array", "items": { "$ref": "#/$defs/event" } }
  },
  "additionalProperties": false,
  "$defs": {
    "pointer": { "type": "string", "pattern": "^(/[^/]+)+$" },
    "event": {
      "type": "object",
      "required": ["key", "announced", "effective", "audience", "changes", "sources", "note"],
      "properties": {
        "key": { "$ref": "common.schema.json#/$defs/slug" },
        "announced": { "anyOf": [{ "$ref": "common.schema.json#/$defs/date" }, { "type": "null" }] },
        "effective": { "$ref": "common.schema.json#/$defs/dateSpec" },
        "audience": { "enum": ["new", "existing", "all"] },
        "changes": { "type": "array", "minItems": 1, "items": { "$ref": "#/$defs/change" } },
        "sources": { "$ref": "common.schema.json#/$defs/sources" },
        "note": { "anyOf": [{ "type": "string", "minLength": 1 }, { "type": "null" }] }
      },
      "additionalProperties": false
    },
    "change": {
      "oneOf": [
        {
          "type": "object",
          "required": ["op", "path", "from", "to"],
          "properties": { "op": { "const": "set" }, "path": { "$ref": "#/$defs/pointer" }, "from": true, "to": true },
          "additionalProperties": false
        },
        {
          "type": "object",
          "required": ["op", "path", "to"],
          "properties": { "op": { "const": "add" }, "path": { "$ref": "#/$defs/pointer" }, "to": true },
          "additionalProperties": false
        },
        {
          "type": "object",
          "required": ["op", "path", "from"],
          "properties": { "op": { "const": "remove" }, "path": { "$ref": "#/$defs/pointer" }, "from": true },
          "additionalProperties": false
        }
      ]
    }
  }
}
```

The six timeline file schemas share one shape. Write each one, replacing `KIND` with `card`, `program`, `issuer`, `transfer`, `carrier` and `alliance` in turn, so that you have six files, for example `schema/v0/card.schema.json`:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/KIND.schema.json",
  "$ref": "timeline.schema.json",
  "properties": {
    "$schema": { "const": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/KIND.schema.json" },
    "initial": { "properties": { "state": { "$ref": "KIND.state.schema.json" } } }
  }
}
```

`schema/v0/card.state.schema.json`:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/card.state.schema.json",
  "type": "object",
  "required": [
    "name", "issuer", "network", "segment", "family", "status", "predecessor", "program", "annual_fee",
    "fx_fee_bps", "earn", "credits", "benefits", "business", "requires_local_credit_history", "offers", "links"
  ],
  "properties": {
    "name": { "$ref": "common.schema.json#/$defs/localizedName" },
    "issuer": { "$ref": "common.schema.json#/$defs/id" },
    "network": { "enum": ["visa", "mastercard", "amex", "discover", "jcb", "diners"] },
    "segment": { "enum": ["personal", "business", "corporate"] },
    "family": {
      "anyOf": [{ "$ref": "common.schema.json#/$defs/slug" }, { "$ref": "common.schema.json#/$defs/none" }, { "type": "null" }]
    },
    "status": { "enum": ["active", "closed-to-new", "product-change-only", "discontinued"] },
    "predecessor": {
      "anyOf": [{ "$ref": "common.schema.json#/$defs/id" }, { "$ref": "common.schema.json#/$defs/none" }, { "type": "null" }]
    },
    "program": { "$ref": "common.schema.json#/$defs/id" },
    "annual_fee": { "anyOf": [{ "$ref": "#/$defs/annualFee" }, { "type": "null" }] },
    "fx_fee_bps": { "anyOf": [{ "type": "integer", "minimum": 0 }, { "type": "null" }] },
    "earn": { "anyOf": [{ "$ref": "#/$defs/earnMap" }, { "type": "null" }] },
    "credits": { "anyOf": [{ "$ref": "#/$defs/creditMap" }, { "type": "null" }] },
    "benefits": { "anyOf": [{ "$ref": "#/$defs/benefitMap" }, { "type": "null" }] },
    "business": { "anyOf": [{ "$ref": "#/$defs/business" }, { "$ref": "common.schema.json#/$defs/none" }, { "type": "null" }] },
    "requires_local_credit_history": { "type": ["boolean", "null"] },
    "offers": { "anyOf": [{ "$ref": "#/$defs/offerMap" }, { "type": "null" }] },
    "links": {
      "type": "object",
      "required": ["official", "terms"],
      "properties": {
        "official": { "$ref": "common.schema.json#/$defs/optionalUrl" },
        "terms": { "$ref": "common.schema.json#/$defs/optionalUrl" }
      },
      "additionalProperties": false
    }
  },
  "additionalProperties": false,
  "allOf": [
    {
      "if": { "properties": { "segment": { "const": "personal" } }, "required": ["segment"] },
      "then": { "properties": { "business": { "const": "none" } } },
      "else": { "properties": { "business": { "anyOf": [{ "$ref": "#/$defs/business" }, { "type": "null" }] } } }
    }
  ],
  "$defs": {
    "annualFee": {
      "type": "object",
      "required": ["amount", "currency", "tax_included", "first_year_waived", "waiver_condition"],
      "properties": {
        "amount": { "type": "integer", "minimum": 0 },
        "currency": { "type": "string", "pattern": "^[A-Z]{3}$" },
        "tax_included": { "type": ["boolean", "null"] },
        "first_year_waived": { "type": "boolean" },
        "waiver_condition": { "type": ["string", "null"] }
      },
      "additionalProperties": false
    },
    "earnMap": {
      "type": "object",
      "propertyNames": { "$ref": "common.schema.json#/$defs/slug" },
      "additionalProperties": { "$ref": "#/$defs/earn" }
    },
    "earn": {
      "type": "object",
      "required": ["label", "category", "points", "per", "rounding", "cap", "channel", "rotating", "auto_top_category"],
      "properties": {
        "label": { "type": "string", "minLength": 1 },
        "category": { "$ref": "common.schema.json#/$defs/slug" },
        "points": { "type": "number", "exclusiveMinimum": 0 },
        "per": { "$ref": "common.schema.json#/$defs/money" },
        "rounding": { "enum": ["per-transaction", "per-statement", null] },
        "cap": {
          "anyOf": [
            {
              "type": "object",
              "required": ["amount", "period"],
              "properties": {
                "amount": { "$ref": "common.schema.json#/$defs/money" },
                "period": { "enum": ["month", "quarter", "year", "cardmember-year"] }
              },
              "additionalProperties": false
            },
            { "$ref": "common.schema.json#/$defs/none" },
            { "type": "null" }
          ]
        },
        "channel": { "enum": ["direct", "portal", "any"] },
        "rotating": { "type": "boolean" },
        "auto_top_category": { "type": "boolean" }
      },
      "additionalProperties": false
    },
    "creditMap": {
      "type": "object",
      "propertyNames": { "$ref": "common.schema.json#/$defs/slug" },
      "additionalProperties": { "$ref": "#/$defs/credit" }
    },
    "credit": {
      "type": "object",
      "required": ["label", "amount", "frequency", "every_years", "reset", "enrollment_required", "merchants"],
      "properties": {
        "label": { "type": "string", "minLength": 1 },
        "amount": { "$ref": "common.schema.json#/$defs/money" },
        "frequency": { "enum": ["monthly", "quarterly", "semiannual", "annual", "every-n-years"] },
        "every_years": { "anyOf": [{ "type": "integer", "minimum": 2 }, { "type": "null" }] },
        "reset": { "enum": ["calendar", "cardmember"] },
        "enrollment_required": { "type": "boolean" },
        "merchants": { "anyOf": [{ "type": "array", "items": { "type": "string", "minLength": 1 } }, { "type": "null" }] }
      },
      "additionalProperties": false,
      "allOf": [
        {
          "if": { "properties": { "frequency": { "const": "every-n-years" } }, "required": ["frequency"] },
          "then": { "properties": { "every_years": { "type": "integer" } } },
          "else": { "properties": { "every_years": { "type": "null" } } }
        }
      ]
    },
    "benefitMap": {
      "type": "object",
      "propertyNames": { "$ref": "common.schema.json#/$defs/slug" },
      "additionalProperties": { "$ref": "#/$defs/benefit" }
    },
    "benefit": {
      "type": "object",
      "required": ["label", "kind", "detail"],
      "properties": {
        "label": { "type": "string", "minLength": 1 },
        "kind": { "enum": ["lounge", "status", "companion-certificate", "free-bag", "insurance", "other"] },
        "detail": { "type": ["string", "null"] }
      },
      "additionalProperties": false
    },
    "business": {
      "type": "object",
      "required": ["reports_to_personal_credit", "personal_guarantee", "sole_proprietor_ok"],
      "properties": {
        "reports_to_personal_credit": { "type": ["boolean", "null"] },
        "personal_guarantee": { "type": ["boolean", "null"] },
        "sole_proprietor_ok": { "type": ["boolean", "null"] }
      },
      "additionalProperties": false
    },
    "offerMap": {
      "type": "object",
      "propertyNames": { "enum": ["public", "targeted", "referral", "point-site", "in-branch"] },
      "additionalProperties": { "$ref": "#/$defs/offer" }
    },
    "offer": {
      "type": "object",
      "required": ["tiers", "eligibility_text", "via"],
      "properties": {
        "tiers": { "type": "array", "minItems": 1, "items": { "$ref": "#/$defs/tier" } },
        "eligibility_text": { "type": ["string", "null"] },
        "via": { "type": ["string", "null"] }
      },
      "additionalProperties": false
    },
    "tier": {
      "type": "object",
      "required": ["spend", "months", "rewards"],
      "properties": {
        "spend": { "$ref": "common.schema.json#/$defs/money" },
        "months": { "type": "integer", "minimum": 1 },
        "rewards": { "type": "array", "minItems": 1, "items": { "$ref": "#/$defs/reward" } }
      },
      "additionalProperties": false
    },
    "reward": {
      "oneOf": [
        {
          "type": "object",
          "required": ["type", "points", "program"],
          "properties": {
            "type": { "const": "points" },
            "points": { "type": "integer", "minimum": 1 },
            "program": { "$ref": "common.schema.json#/$defs/id" }
          },
          "additionalProperties": false
        },
        {
          "type": "object",
          "required": ["type", "amount"],
          "properties": { "type": { "const": "statement-credit" }, "amount": { "$ref": "common.schema.json#/$defs/money" } },
          "additionalProperties": false
        },
        {
          "type": "object",
          "required": ["type", "label"],
          "properties": { "type": { "const": "certificate" }, "label": { "type": "string", "minLength": 1 } },
          "additionalProperties": false
        }
      ]
    }
  }
}
```

`schema/v0/program.state.schema.json`:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/program.state.schema.json",
  "type": "object",
  "required": ["name", "type", "operator", "pooling", "bookable", "links"],
  "properties": {
    "name": { "$ref": "common.schema.json#/$defs/localizedName" },
    "type": { "enum": ["bank", "airline", "hotel", "retail"] },
    "operator": { "anyOf": [{ "$ref": "common.schema.json#/$defs/id" }, { "$ref": "common.schema.json#/$defs/none" }] },
    "pooling": { "enum": ["own-cards", "household", "anyone", "none", null] },
    "bookable": { "anyOf": [{ "$ref": "#/$defs/bookable" }, { "$ref": "common.schema.json#/$defs/none" }] },
    "links": { "$ref": "common.schema.json#/$defs/links" }
  },
  "additionalProperties": false,
  "allOf": [
    {
      "if": { "properties": { "type": { "const": "airline" } }, "required": ["type"] },
      "then": {
        "properties": {
          "operator": { "$ref": "common.schema.json#/$defs/id" },
          "bookable": { "$ref": "#/$defs/bookable" }
        }
      },
      "else": {
        "properties": {
          "operator": { "$ref": "common.schema.json#/$defs/none" },
          "bookable": { "$ref": "common.schema.json#/$defs/none" }
        }
      }
    }
  ],
  "$defs": {
    "partners": {
      "anyOf": [
        {
          "type": "object",
          "propertyNames": { "$ref": "common.schema.json#/$defs/slug" },
          "additionalProperties": {
            "type": "object",
            "required": ["note"],
            "properties": { "note": { "type": ["string", "null"] } },
            "additionalProperties": false
          }
        },
        { "type": "null" }
      ]
    },
    "bookable": {
      "type": "object",
      "required": ["default", "exclude", "include"],
      "properties": {
        "default": { "enum": ["alliance", "none"] },
        "exclude": { "$ref": "#/$defs/partners" },
        "include": { "$ref": "#/$defs/partners" }
      },
      "additionalProperties": false
    }
  }
}
```

`schema/v0/issuer.state.schema.json`:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/issuer.state.schema.json",
  "type": "object",
  "required": ["name", "parent", "links"],
  "properties": {
    "name": { "$ref": "common.schema.json#/$defs/localizedName" },
    "parent": {
      "anyOf": [{ "$ref": "common.schema.json#/$defs/id" }, { "$ref": "common.schema.json#/$defs/none" }, { "type": "null" }]
    },
    "links": { "$ref": "common.schema.json#/$defs/links" }
  },
  "additionalProperties": false
}
```

`schema/v0/transfer.state.schema.json`:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/transfer.state.schema.json",
  "type": "object",
  "required": [
    "from", "to", "ratio", "block_bonus", "minimum", "increment", "fee", "annual_cap", "transfer_time", "requires_any_card", "status"
  ],
  "properties": {
    "from": { "$ref": "common.schema.json#/$defs/id" },
    "to": { "$ref": "common.schema.json#/$defs/id" },
    "ratio": {
      "type": "object",
      "required": ["from", "to"],
      "properties": { "from": { "type": "integer", "minimum": 1 }, "to": { "type": "integer", "minimum": 1 } },
      "additionalProperties": false
    },
    "block_bonus": {
      "anyOf": [
        {
          "type": "object",
          "required": ["every", "bonus"],
          "properties": { "every": { "type": "integer", "minimum": 1 }, "bonus": { "type": "integer", "minimum": 1 } },
          "additionalProperties": false
        },
        { "$ref": "common.schema.json#/$defs/none" },
        { "type": "null" }
      ]
    },
    "minimum": { "$ref": "#/$defs/optionalCount" },
    "increment": { "$ref": "#/$defs/optionalCount" },
    "fee": {
      "anyOf": [
        { "$ref": "common.schema.json#/$defs/none" },
        { "type": "null" },
        {
          "type": "object",
          "required": ["per_points", "amount", "cap"],
          "properties": {
            "per_points": { "type": "integer", "minimum": 1 },
            "amount": { "$ref": "common.schema.json#/$defs/money" },
            "cap": {
              "anyOf": [{ "$ref": "common.schema.json#/$defs/money" }, { "$ref": "common.schema.json#/$defs/none" }, { "type": "null" }]
            }
          },
          "additionalProperties": false
        },
        {
          "type": "object",
          "required": ["annual"],
          "properties": { "annual": { "$ref": "common.schema.json#/$defs/money" } },
          "additionalProperties": false
        }
      ]
    },
    "annual_cap": { "$ref": "#/$defs/optionalCount" },
    "transfer_time": {
      "anyOf": [
        {
          "type": "object",
          "required": ["min_hours", "max_hours"],
          "properties": { "min_hours": { "type": "integer", "minimum": 0 }, "max_hours": { "type": "integer", "minimum": 0 } },
          "additionalProperties": false
        },
        { "type": "null" }
      ]
    },
    "requires_any_card": {
      "anyOf": [{ "type": "array", "items": { "$ref": "common.schema.json#/$defs/id" } }, { "type": "null" }]
    },
    "status": { "enum": ["active", "ended"] }
  },
  "additionalProperties": false,
  "$defs": {
    "optionalCount": {
      "anyOf": [{ "type": "integer", "minimum": 1 }, { "$ref": "common.schema.json#/$defs/none" }, { "type": "null" }]
    }
  }
}
```

`schema/v0/carrier.state.schema.json`:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/carrier.state.schema.json",
  "type": "object",
  "required": ["name", "iata", "program"],
  "properties": {
    "name": { "$ref": "common.schema.json#/$defs/localizedName" },
    "iata": { "type": "string", "pattern": "^[A-Z0-9]{2}$" },
    "program": {
      "anyOf": [{ "$ref": "common.schema.json#/$defs/id" }, { "$ref": "common.schema.json#/$defs/none" }, { "type": "null" }]
    }
  },
  "additionalProperties": false
}
```

`schema/v0/alliance.state.schema.json`:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/alliance.state.schema.json",
  "type": "object",
  "required": ["name", "members"],
  "properties": {
    "name": { "$ref": "common.schema.json#/$defs/localizedName" },
    "members": {
      "type": "object",
      "propertyNames": { "$ref": "common.schema.json#/$defs/slug" },
      "additionalProperties": { "const": true }
    }
  },
  "additionalProperties": false
}
```

`schema/v0/transfer-bonus.schema.json`:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/transfer-bonus.schema.json",
  "type": "object",
  "required": ["$schema", "id", "transfer", "percent", "start", "end", "targeted", "sources"],
  "properties": {
    "$schema": { "const": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/transfer-bonus.schema.json" },
    "id": { "$ref": "common.schema.json#/$defs/id" },
    "transfer": { "$ref": "common.schema.json#/$defs/id" },
    "percent": { "type": "number", "exclusiveMinimum": 0 },
    "start": { "$ref": "common.schema.json#/$defs/fullDate" },
    "end": { "$ref": "common.schema.json#/$defs/fullDate" },
    "targeted": { "type": "boolean" },
    "sources": { "$ref": "common.schema.json#/$defs/sources" }
  },
  "additionalProperties": false
}
```

`schema/v0/categories.schema.json`:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/categories.schema.json",
  "type": "object",
  "required": ["$schema", "id", "categories"],
  "properties": {
    "$schema": { "const": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/categories.schema.json" },
    "id": { "const": "global/taxonomy/categories" },
    "categories": {
      "type": "object",
      "minProperties": 1,
      "propertyNames": { "$ref": "common.schema.json#/$defs/slug" },
      "additionalProperties": {
        "type": "object",
        "required": ["name"],
        "properties": { "name": { "$ref": "common.schema.json#/$defs/localizedName" } },
        "additionalProperties": false
      }
    }
  },
  "additionalProperties": false
}
```

- [ ] **Step 2: Write kinds, the validator, and test fixtures**

`src/kinds.ts`:

```ts
export type Kind = "card" | "program" | "issuer" | "transfer" | "carrier" | "alliance" | "transfer-bonus" | "categories";

export const KIND_BY_FOLDER: Readonly<Record<string, Kind>> = {
  cards: "card",
  programs: "program",
  issuers: "issuer",
  transfers: "transfer",
  carriers: "carrier",
  alliances: "alliance",
  "transfer-bonuses": "transfer-bonus",
  taxonomy: "categories",
};

export const TIMELINE_KINDS: ReadonlySet<Kind> = new Set<Kind>(["card", "program", "issuer", "transfer", "carrier", "alliance"]);

export function kindOfId(id: string): Kind | null {
  const segments = id.split("/");
  if (segments.length < 3) return null;
  const folder = segments[1];
  return Object.hasOwn(KIND_BY_FOLDER, folder) ? KIND_BY_FOLDER[folder] : null;
}
```

`src/schema.ts`:

```ts
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Kind } from "./kinds.js";

export const SCHEMA_DIR = join(import.meta.dirname, "..", "schema", "v0");
export const SCHEMA_BASE = "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/";

const FILE_SCHEMA: Record<Kind, string> = {
  card: "card.schema.json",
  program: "program.schema.json",
  issuer: "issuer.schema.json",
  transfer: "transfer.schema.json",
  carrier: "carrier.schema.json",
  alliance: "alliance.schema.json",
  "transfer-bonus": "transfer-bonus.schema.json",
  categories: "categories.schema.json",
};

const STATE_SCHEMA: Partial<Record<Kind, string>> = {
  card: "card.state.schema.json",
  program: "program.state.schema.json",
  issuer: "issuer.state.schema.json",
  transfer: "transfer.state.schema.json",
  carrier: "carrier.state.schema.json",
  alliance: "alliance.state.schema.json",
};

export interface SchemaIssue {
  path: string;
  message: string;
}

export type SchemaValidator = ReturnType<typeof createSchemaValidator>;

export function createSchemaValidator() {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  for (const file of readdirSync(SCHEMA_DIR).filter((f) => f.endsWith(".json"))) {
    ajv.addSchema(JSON.parse(readFileSync(join(SCHEMA_DIR, file), "utf-8")));
  }

  const run = (name: string, value: unknown): SchemaIssue[] => {
    const validate = ajv.getSchema(SCHEMA_BASE + name);
    if (!validate) throw new Error(`Schema ${name} not found in ${SCHEMA_DIR}`);
    if (validate(value)) return [];
    return (validate.errors ?? []).map((e) => ({ path: e.instancePath || "/", message: e.message ?? "is invalid" }));
  };

  return {
    validateFile: (kind: Kind, json: unknown): SchemaIssue[] => run(FILE_SCHEMA[kind], json),
    validateState: (kind: Kind, state: unknown): SchemaIssue[] => {
      const name = STATE_SCHEMA[kind];
      if (!name) throw new Error(`${kind} files are records, not timelines, so they have no state schema`);
      return run(name, state);
    },
  };
}
```

`src/test-fixtures.ts`:

```ts
import { SCHEMA_BASE } from "./schema.js";

export type TimelineJson = {
  $schema: string;
  id: string;
  initial: { effective: unknown; state: Record<string, any>; sources: unknown[] };
  events: unknown[];
};

export function source(overrides: Record<string, unknown> = {}) {
  return {
    url: "https://example.com/card",
    archive_url: null,
    type: "primary",
    kind: "official-page",
    accessed: "2026-11-30",
    quote: "Annual fee: $95",
    ...overrides,
  };
}

export function event(key: string, effective: unknown, changes: unknown[], overrides: Record<string, unknown> = {}) {
  return { key, announced: null, effective, audience: "all", changes, sources: [source()], note: null, ...overrides };
}

export function timeline(kind: string, id: string, state: Record<string, unknown>, events: unknown[] = []): TimelineJson {
  return {
    $schema: `${SCHEMA_BASE}${kind}.schema.json`,
    id,
    initial: { effective: "2020-01-01", state, sources: [source()] },
    events,
  };
}

export function cardState(overrides: Record<string, unknown> = {}) {
  return {
    name: { en: "Test Card" },
    issuer: "us/issuers/test-bank",
    network: "visa",
    segment: "personal",
    family: "none",
    status: "active",
    predecessor: "none",
    program: "us/programs/test-points",
    annual_fee: { amount: 9500, currency: "USD", tax_included: null, first_year_waived: false, waiver_condition: null },
    fx_fee_bps: 0,
    earn: {
      dining: {
        label: "3x points on dining",
        category: "dining",
        points: 3,
        per: { amount: 100, currency: "USD" },
        rounding: null,
        cap: "none",
        channel: "any",
        rotating: false,
        auto_top_category: false,
      },
    },
    credits: null,
    benefits: null,
    business: "none",
    requires_local_credit_history: null,
    offers: null,
    links: { official: "https://example.com/card", terms: null },
    ...overrides,
  };
}

export function programState(overrides: Record<string, unknown> = {}) {
  return {
    name: { en: "Test Points" },
    type: "bank",
    operator: "none",
    pooling: "own-cards",
    bookable: "none",
    links: { official: null },
    ...overrides,
  };
}

export function airlineProgramState(operator: string, overrides: Record<string, unknown> = {}) {
  return programState({
    name: { en: "Test Air Miles" },
    type: "airline",
    operator,
    pooling: null,
    bookable: { default: "alliance", exclude: null, include: null },
    ...overrides,
  });
}

export function transferState(from: string, to: string, overrides: Record<string, unknown> = {}) {
  return {
    from,
    to,
    ratio: { from: 1, to: 1 },
    block_bonus: "none",
    minimum: "none",
    increment: "none",
    fee: "none",
    annual_cap: "none",
    transfer_time: null,
    requires_any_card: [],
    status: "active",
    ...overrides,
  };
}

export function carrierState(iata: string, overrides: Record<string, unknown> = {}) {
  return { name: { en: `Carrier ${iata}` }, iata, program: "none", ...overrides };
}

export function allianceState(members: string[]) {
  return { name: { en: "Test Alliance" }, members: Object.fromEntries(members.map((slug) => [slug, true])) };
}

export function issuerState(overrides: Record<string, unknown> = {}) {
  return { name: { en: "Test Bank" }, parent: "none", links: { official: null }, ...overrides };
}

export function categoriesFile() {
  return {
    $schema: `${SCHEMA_BASE}categories.schema.json`,
    id: "global/taxonomy/categories",
    categories: { dining: { name: { en: "Dining" } }, other: { name: { en: "Everything else" } } },
  };
}

export function smallWorld(): Record<string, unknown> {
  return {
    "global/taxonomy/categories": categoriesFile(),
    "global/carriers/xa": timeline("carrier", "global/carriers/xa", carrierState("XA", { program: "global/programs/xa-miles" })),
    "global/carriers/xb": timeline("carrier", "global/carriers/xb", carrierState("XB")),
    "global/carriers/xc": timeline("carrier", "global/carriers/xc", carrierState("XC", { program: "global/programs/xc-miles" })),
    "global/alliances/test-alliance": timeline("alliance", "global/alliances/test-alliance", allianceState(["xa", "xb"])),
    "global/programs/xa-miles": timeline("program", "global/programs/xa-miles", airlineProgramState("global/carriers/xa")),
    "global/programs/xc-miles": timeline("program", "global/programs/xc-miles", airlineProgramState("global/carriers/xc")),
    "global/programs/hotel-points": timeline(
      "program",
      "global/programs/hotel-points",
      programState({ name: { en: "Hotel Points" }, type: "hotel" }),
    ),
    "global/transfers/hotel-points/xa-miles": timeline(
      "transfer",
      "global/transfers/hotel-points/xa-miles",
      transferState("global/programs/hotel-points", "global/programs/xa-miles", {
        ratio: { from: 3, to: 1 },
        block_bonus: { every: 60000, bonus: 5000 },
      }),
    ),
    "us/issuers/test-bank": timeline("issuer", "us/issuers/test-bank", issuerState()),
    "us/programs/test-points": timeline("program", "us/programs/test-points", programState()),
    "us/transfers/test-points/xa-miles": timeline(
      "transfer",
      "us/transfers/test-points/xa-miles",
      transferState("us/programs/test-points", "global/programs/xa-miles", { minimum: 1000, increment: 1000 }),
    ),
    "us/transfers/test-points/hotel-points": timeline(
      "transfer",
      "us/transfers/test-points/hotel-points",
      transferState("us/programs/test-points", "global/programs/hotel-points", { ratio: { from: 1, to: 2 } }),
    ),
    "us/cards/test-bank/test-card": timeline("card", "us/cards/test-bank/test-card", cardState()),
  };
}

export function tl(world: Record<string, unknown>, id: string): TimelineJson {
  const found = world[id];
  if (!found) throw new Error(`smallWorld has no entity "${id}"`);
  return found as TimelineJson;
}
```

- [ ] **Step 3: Write the failing tests**

`src/schema.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { kindOfId } from "./kinds.js";
import { createSchemaValidator, SCHEMA_BASE } from "./schema.js";
import { airlineProgramState, cardState, event, programState, smallWorld, source, timeline, tl, transferState } from "./test-fixtures.js";

const validator = createSchemaValidator();
const CARD = "us/cards/test-bank/test-card";

function cardWith(overrides: Record<string, unknown>) {
  return timeline("card", CARD, cardState(overrides));
}

function assertRejected(kind: Parameters<typeof validator.validateFile>[0], json: unknown) {
  assert.notDeepEqual(validator.validateFile(kind, json), [], "expected at least one schema issue");
}

test("every smallWorld file passes its schema", () => {
  for (const [id, json] of Object.entries(smallWorld())) {
    const kind = kindOfId(id);
    assert.ok(kind, `no kind for ${id}`);
    assert.deepEqual(validator.validateFile(kind, json), [], id);
  }
});

test("a secondary source may not carry a quote", () => {
  const json = cardWith({});
  json.initial.sources = [source({ type: "secondary", kind: "blog", quote: "copied text" })];
  assertRejected("card", json);
});

test("a secondary source must be a blog or forum", () => {
  const json = cardWith({});
  json.initial.sources = [source({ type: "secondary", kind: "official-page", quote: null })];
  assertRejected("card", json);
});

test("a secondary blog source without a quote is accepted", () => {
  const json = cardWith({});
  json.initial.sources = [source({ type: "secondary", kind: "blog", quote: null })];
  assert.deepEqual(validator.validateFile("card", json), []);
});

test("a file must declare its own kind's schema", () => {
  const json = cardWith({});
  json.$schema = `${SCHEMA_BASE}program.schema.json`;
  assertRejected("card", json);
});

test("a personal card cannot have business terms", () => {
  assertRejected("card", cardWith({ business: { reports_to_personal_credit: false, personal_guarantee: true, sole_proprietor_ok: true } }));
});

test("a business card can have business terms", () => {
  const json = cardWith({
    segment: "business",
    business: { reports_to_personal_credit: false, personal_guarantee: true, sole_proprietor_ok: true },
  });
  assert.deepEqual(validator.validateFile("card", json), []);
});

test("an every-n-years credit needs every_years", () => {
  const credit = {
    label: "Global Entry",
    amount: { amount: 12000, currency: "USD" },
    frequency: "every-n-years",
    every_years: null,
    reset: "cardmember",
    enrollment_required: false,
    merchants: null,
  };
  assertRejected("card", cardWith({ credits: { "global-entry": credit } }));
  assert.deepEqual(validator.validateFile("card", cardWith({ credits: { "global-entry": { ...credit, every_years: 4 } } })), []);
});

test("a bank program cannot list bookable partners", () => {
  const json = timeline("program", "us/programs/test-points", programState({ bookable: { default: "alliance", exclude: null, include: null } }));
  assertRejected("program", json);
});

test("an airline program must describe what it can book", () => {
  const json = timeline("program", "global/programs/xa-miles", airlineProgramState("global/carriers/xa", { bookable: "none" }));
  assertRejected("program", json);
});

test("a set change must include from", () => {
  const json = cardWith({});
  json.events = [event("fee-up", "2021-01-01", [{ op: "set", path: "/fx_fee_bps", to: 300 }])];
  assertRejected("card", json);
});

test("a fee priced per block of points is accepted", () => {
  const state = transferState("us/programs/test-points", "global/programs/xa-miles", {
    fee: { per_points: 1000, amount: { amount: 60, currency: "USD" }, cap: { amount: 9900, currency: "USD" } },
  });
  assert.deepEqual(validator.validateState("transfer", state), []);
});

test("a negative annual fee is rejected", () => {
  const world = smallWorld();
  tl(world, CARD).initial.state.annual_fee.amount = -1;
  assertRejected("card", world[CARD]);
});

test("an earn cap is a limit, \"none\" or null, and nothing else", () => {
  const withCap = (cap: unknown) => {
    const state = cardState();
    state.earn.dining.cap = cap as never;
    return timeline("card", CARD, state);
  };
  assert.deepEqual(validator.validateFile("card", withCap("none")), []);
  assert.deepEqual(validator.validateFile("card", withCap(null)), []);
  assertRejected("card", withCap("unknown"));
});

test("record kinds have no state schema", () => {
  assert.throws(() => validator.validateState("transfer-bonus", {}), /records, not timelines/);
});
```

- [ ] **Step 4: Run the tests**

The schemas are the implementation here, so Steps 1–2 come before the tests. To confirm the tests can fail, temporarily change `"network"` to `"networks"` in the `required` list of `card.state.schema.json`, run `npm test`, see "every smallWorld file passes its schema" fail, then revert.

Run: `npm test`
Expected: all tests pass. If "every smallWorld file passes its schema" fails, the printed `instancePath` names the wrong field. Fix the fixture or schema so both match the spec's §4.4.

Run: `npm run typecheck`
Expected: no output

- [ ] **Step 5: Commit**

```bash
git add schema src/kinds.ts src/schema.ts src/test-fixtures.ts src/schema.test.ts
git commit -m "feat: add v0 JSON Schemas and schema validator

The schemas are the contract consumers pin to. They encode the rules
that keep the data honest: unknown (null) vs known-absent (\"none\"),
quotes only on primary sources, business terms only on business cards.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Canonical format and dataset loading

**Files:**
- Create: `src/canonical.ts`, `src/dataset.ts`
- Modify: `src/test-fixtures.ts` (append `writeData`)
- Test: `src/canonical.test.ts`, `src/dataset.test.ts`

**Interfaces:**
- Consumes: `kindOfId`, `KIND_BY_FOLDER`, `TIMELINE_KINDS`, `Kind` (Task 4); `replay`, `asOf`, `Audience`, `Timeline` (Task 3)
- Produces:
  - `canonicalize(value: unknown): unknown`, `formatJson(value: unknown): string`
  - `interface Issue { file: string; message: string }`
  - `interface Entity { id: string; kind: Kind; file: string; text: string; json: unknown }`
  - `interface Dataset { entities: Map<string, Entity> }`
  - `loadDataset(dataDir: string): { dataset: Dataset; issues: Issue[] }`
  - `stateOf(entity: Entity, opts?: { asOf?: string; audience?: Audience }): Record<string, unknown> | null`
  - `writeData(files: Record<string, unknown>, raw?: Record<string, string>): string` (returns a temp `data/` dir)

- [ ] **Step 1: Write the failing tests**

`src/canonical.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { canonicalize, formatJson } from "./canonical.js";

test("$schema and id come first and the other keys are sorted", () => {
  assert.equal(
    formatJson({ zeta: 1, id: "x", alpha: 2, $schema: "s" }),
    '{\n  "$schema": "s",\n  "id": "x",\n  "alpha": 2,\n  "zeta": 1\n}\n',
  );
});

test("nested keys are sorted and arrays keep their order", () => {
  assert.equal(JSON.stringify(canonicalize({ b: { d: 1, c: 2 }, a: [3, 1] })), '{"a":[3,1],"b":{"c":2,"d":1}}');
});

test("formatting is stable", () => {
  const once = formatJson({ b: 1, a: { y: 2, x: 1 } });
  assert.equal(formatJson(JSON.parse(once)), once);
});
```

Append to `src/test-fixtures.ts`:

```ts
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { formatJson } from "./canonical.js";

function writeFile(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

export function writeData(files: Record<string, unknown>, raw: Record<string, string> = {}): string {
  const dataDir = join(mkdtempSync(join(tmpdir(), "open-points-")), "data");
  mkdirSync(dataDir, { recursive: true });
  for (const [id, json] of Object.entries(files)) writeFile(join(dataDir, `${id}.json`), formatJson(json));
  for (const [rel, text] of Object.entries(raw)) writeFile(join(dataDir, rel), text);
  return dataDir;
}
```

Move these new `import` lines to the top of the file next to the existing `SCHEMA_BASE` import.

`src/dataset.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadDataset, stateOf } from "./dataset.js";
import { smallWorld, writeData } from "./test-fixtures.js";

test("ids come from file paths and kinds come from folders", () => {
  const { dataset, issues } = loadDataset(writeData(smallWorld()));
  assert.deepEqual(issues, []);
  assert.equal(dataset.entities.get("us/cards/test-bank/test-card")?.kind, "card");
  assert.equal(dataset.entities.get("global/transfers/hotel-points/xa-miles")?.kind, "transfer");
  assert.equal(dataset.entities.get("us/cards/test-bank/test-card")?.file, "data/us/cards/test-bank/test-card.json");
});

test("a file with invalid JSON is reported by name and the rest still load", () => {
  const world = smallWorld();
  const { dataset, issues } = loadDataset(writeData(world, { "us/cards/test-bank/broken.json": "{ nope" }));
  assert.equal(issues.length, 1);
  assert.equal(issues[0].file, "data/us/cards/test-bank/broken.json");
  assert.match(issues[0].message, /invalid JSON/);
  assert.equal(dataset.entities.size, Object.keys(world).length);
});

test("a file outside a known folder is reported", () => {
  const { issues } = loadDataset(writeData(smallWorld(), { "us/widgets/thing.json": "{}" }));
  assert.equal(issues.length, 1);
  assert.match(issues[0].message, /cannot tell what kind of entity/);
});

test("stateOf replays timelines and returns records unchanged", () => {
  const { dataset } = loadDataset(writeData(smallWorld()));
  const card = dataset.entities.get("us/cards/test-bank/test-card")!;
  assert.equal(stateOf(card)?.network, "visa");
  assert.equal(stateOf(card, { asOf: "2019-06-01" }), null);
  const categories = dataset.entities.get("global/taxonomy/categories")!;
  assert.ok(stateOf(categories)?.categories);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test`
Expected: FAIL with `Cannot find module` for `./canonical.js` and `./dataset.js`

- [ ] **Step 3: Implement**

`src/canonical.ts`:

```ts
const FIRST_KEYS = ["$schema", "id"];

function rank(key: string): number {
  const index = FIRST_KEYS.indexOf(key);
  return index === -1 ? FIRST_KEYS.length : index;
}

function compareKeys(a: string, b: string): number {
  return rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0);
}

export function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value === null || typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(record)
      .sort(compareKeys)
      .map((key) => [key, canonicalize(record[key])]),
  );
}

export function formatJson(value: unknown): string {
  return `${JSON.stringify(canonicalize(value), null, 2)}\n`;
}
```

`src/dataset.ts`:

```ts
import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { KIND_BY_FOLDER, kindOfId, TIMELINE_KINDS, type Kind } from "./kinds.js";
import { asOf, replay, type Audience, type Timeline } from "./replay.js";

export interface Issue {
  file: string;
  message: string;
}

export interface Entity {
  id: string;
  kind: Kind;
  file: string;
  text: string;
  json: unknown;
}

export interface Dataset {
  entities: Map<string, Entity>;
}

export function loadDataset(dataDir: string): { dataset: Dataset; issues: Issue[] } {
  const entities = new Map<string, Entity>();
  const issues: Issue[] = [];
  const files = readdirSync(dataDir, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.split(sep).join("/"))
    .sort();

  for (const rel of files) {
    const id = rel.slice(0, -".json".length);
    const file = `data/${rel}`;
    const kind = kindOfId(id);
    if (!kind) {
      issues.push({
        file,
        message: `cannot tell what kind of entity this is from its path; files go in <country>/<folder>/..., where folder is one of: ${Object.keys(KIND_BY_FOLDER).join(", ")}`,
      });
      continue;
    }
    const text = readFileSync(join(dataDir, rel), "utf-8");
    try {
      entities.set(id, { id, kind, file, text, json: JSON.parse(text) });
    } catch (e) {
      issues.push({ file, message: `invalid JSON: ${(e as Error).message}` });
    }
  }
  return { dataset: { entities }, issues };
}

export function stateOf(
  entity: Entity,
  opts: { asOf?: string; audience?: Audience } = {},
): Record<string, unknown> | null {
  if (!TIMELINE_KINDS.has(entity.kind)) return entity.json as Record<string, unknown>;
  const timeline = entity.json as Timeline;
  const audience = opts.audience ?? "new";
  return opts.asOf ? asOf(timeline, opts.asOf, audience).state : replay(timeline, audience).state;
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test && npm run typecheck`
Expected: all tests pass

- [ ] **Step 5: Commit**

```bash
git add src/canonical.ts src/canonical.test.ts src/dataset.ts src/dataset.test.ts src/test-fixtures.ts
git commit -m "feat: load the dataset and define the canonical JSON format

A fixed key order keeps every history diff limited to what actually
changed, and loading reports bad files by name instead of aborting.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Identity, reference and scope checks

**Files:**
- Create: `src/checks.ts`
- Test: `src/checks.test.ts`

**Interfaces:**
- Consumes: `Dataset`, `Entity`, `Issue`, `loadDataset` (Task 5); `TIMELINE_KINDS`, `Kind` (Task 4); `replay`, `Timeline` (Task 3)
- Produces:
  - `checkIdentity(dataset: Dataset): Issue[]`
  - `checkReferences(dataset: Dataset): Issue[]`
  - `checkScope(dataset: Dataset): Issue[]`

- [ ] **Step 1: Write the failing tests**

`src/checks.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkIdentity, checkReferences, checkScope } from "./checks.js";
import { loadDataset } from "./dataset.js";
import { airlineProgramState, cardState, event, smallWorld, timeline, tl, writeData } from "./test-fixtures.js";

const CARD = "us/cards/test-bank/test-card";

function load(world: Record<string, unknown>) {
  return loadDataset(writeData(world)).dataset;
}

function messages(issues: { message: string }[]): string {
  return issues.map((i) => i.message).join("\n");
}

test("the small world has no identity, reference or scope issues", () => {
  const dataset = load(smallWorld());
  assert.deepEqual([...checkIdentity(dataset), ...checkReferences(dataset), ...checkScope(dataset)], []);
});

test("an id that does not match the file path is reported", () => {
  const world = smallWorld();
  tl(world, CARD).id = "us/cards/test-bank/other";
  assert.match(messages(checkIdentity(load(world))), /does not match its path/);
});

test("a repeated event key is reported", () => {
  const world = smallWorld();
  tl(world, CARD).events = [
    event("fx", "2021-01-01", [{ op: "set", path: "/fx_fee_bps", from: 0, to: 300 }]),
    event("fx", "2022-01-01", [{ op: "set", path: "/fx_fee_bps", from: 300, to: 0 }]),
  ];
  assert.match(messages(checkIdentity(load(world))), /event key "fx" is used more than once/);
});

test("a reference to a missing entity is reported", () => {
  const world = smallWorld();
  tl(world, CARD).initial.state.issuer = "us/issuers/nobody";
  assert.match(messages(checkReferences(load(world))), /issuer → "us\/issuers\/nobody": no such issuer/);
});

test("a reference to the wrong kind of entity is reported", () => {
  const world = smallWorld();
  tl(world, CARD).initial.state.program = "global/carriers/xa";
  assert.match(messages(checkReferences(load(world))), /is a carrier, expected a program/);
});

test("an earn category missing from the taxonomy is reported", () => {
  const world = smallWorld();
  tl(world, CARD).initial.state.earn.dining.category = "dinner";
  assert.match(messages(checkReferences(load(world))), /earn\.dining\.category "dinner" is not in global\/taxonomy\/categories/);
});

test("an alliance member without a carrier file is reported", () => {
  const world = smallWorld();
  tl(world, "global/alliances/test-alliance").initial.state.members.zz = true;
  assert.match(messages(checkReferences(load(world))), /members\.zz → "global\/carriers\/zz": no such carrier/);
});

test("a reference introduced by a later event is checked too", () => {
  const world = smallWorld();
  tl(world, CARD).events = [
    event("moved", "2022-01-01", [{ op: "set", path: "/program", from: "us/programs/test-points", to: "us/programs/gone" }]),
  ];
  assert.match(messages(checkReferences(load(world))), /no such program/);
});

test("a card whose points cannot reach an airline is out of scope", () => {
  const world = smallWorld();
  delete world["us/transfers/test-points/xa-miles"];
  delete world["us/transfers/test-points/hotel-points"];
  assert.match(messages(checkScope(load(world))), /out of scope/);
});

test("a card that earns airline miles directly is in scope", () => {
  const world = smallWorld();
  world["us/cards/test-bank/air-card"] = timeline(
    "card",
    "us/cards/test-bank/air-card",
    cardState({ program: "global/programs/xa-miles" }),
  );
  assert.deepEqual(checkScope(load(world)), []);
});

test("a transfer that has ended still counts if it was active earlier", () => {
  const world = smallWorld();
  delete world["us/transfers/test-points/hotel-points"];
  tl(world, "us/transfers/test-points/xa-miles").events = [
    event("ended", "2024-06-01", [{ op: "set", path: "/status", from: "active", to: "ended" }]),
  ];
  assert.deepEqual(checkScope(load(world)), []);
});

test("an airline program operated by a missing carrier is reported", () => {
  const world = smallWorld();
  world["global/programs/zz-miles"] = timeline("program", "global/programs/zz-miles", airlineProgramState("global/carriers/zz"));
  assert.match(messages(checkReferences(load(world))), /operator → "global\/carriers\/zz": no such carrier/);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test`
Expected: FAIL with `Cannot find module` for `./checks.js`

- [ ] **Step 3: Implement**

`src/checks.ts`:

```ts
import type { Dataset, Entity, Issue } from "./dataset.js";
import { TIMELINE_KINDS, type Kind } from "./kinds.js";
import { replay, type Timeline } from "./replay.js";

type State = Record<string, unknown>;

interface Ref {
  field: string;
  id: string;
  kind: Kind;
}

const CATEGORIES_ID = "global/taxonomy/categories";

function statesOf(entity: Entity): State[] {
  if (!TIMELINE_KINDS.has(entity.kind)) return [entity.json as State];
  const timeline = entity.json as Timeline;
  return [timeline.initial.state, replay(timeline, "new").state, replay(timeline, "existing").state];
}

function isRef(value: unknown): value is string {
  return typeof value === "string" && value !== "none";
}

function keysOf(value: unknown): string[] {
  return value !== null && typeof value === "object" ? Object.keys(value) : [];
}

function refsOf(kind: Kind, state: State): Ref[] {
  const refs: Ref[] = [];
  const add = (field: string, id: unknown, target: Kind) => {
    if (isRef(id)) refs.push({ field, id, kind: target });
  };
  switch (kind) {
    case "card": {
      add("issuer", state.issuer, "issuer");
      add("program", state.program, "program");
      add("predecessor", state.predecessor, "card");
      const offers = (state.offers ?? {}) as Record<string, { tiers: { rewards: { type: string; program?: string }[] }[] }>;
      for (const [channel, offer] of Object.entries(offers)) {
        offer.tiers.forEach((tier, i) =>
          tier.rewards.forEach((reward) => {
            if (reward.type === "points") add(`offers.${channel}.tiers[${i}].program`, reward.program, "program");
          }),
        );
      }
      break;
    }
    case "program": {
      add("operator", state.operator, "carrier");
      const bookable = state.bookable;
      if (bookable !== null && typeof bookable === "object") {
        const partners = bookable as { exclude: unknown; include: unknown };
        for (const list of ["exclude", "include"] as const) {
          for (const slug of keysOf(partners[list])) add(`bookable.${list}.${slug}`, `global/carriers/${slug}`, "carrier");
        }
      }
      break;
    }
    case "issuer":
      add("parent", state.parent, "issuer");
      break;
    case "transfer":
      add("from", state.from, "program");
      add("to", state.to, "program");
      for (const card of Array.isArray(state.requires_any_card) ? state.requires_any_card : []) add("requires_any_card", card, "card");
      break;
    case "carrier":
      add("program", state.program, "program");
      break;
    case "alliance":
      for (const slug of keysOf(state.members)) add(`members.${slug}`, `global/carriers/${slug}`, "carrier");
      break;
    case "transfer-bonus":
      add("transfer", state.transfer, "transfer");
      break;
    case "categories":
      break;
  }
  return refs;
}

export function checkIdentity(dataset: Dataset): Issue[] {
  const issues: Issue[] = [];
  for (const entity of dataset.entities.values()) {
    const json = entity.json as { id?: unknown; events?: { key: string }[] };
    if (json.id !== entity.id) {
      issues.push({ file: entity.file, message: `id "${String(json.id)}" does not match its path; expected "${entity.id}"` });
    }
    if (!TIMELINE_KINDS.has(entity.kind)) continue;
    const seen = new Set<string>();
    for (const { key } of json.events ?? []) {
      if (seen.has(key)) issues.push({ file: entity.file, message: `event key "${key}" is used more than once` });
      seen.add(key);
    }
  }
  return issues;
}

export function checkReferences(dataset: Dataset): Issue[] {
  const issues = new Map<string, Issue>();
  const report = (file: string, message: string) => issues.set(`${file}\u0000${message}`, { file, message });
  const categories = dataset.entities.get(CATEGORIES_ID)?.json as { categories?: unknown } | undefined;
  const categoryIds = new Set(keysOf(categories?.categories));

  for (const entity of dataset.entities.values()) {
    for (const state of statesOf(entity)) {
      for (const ref of refsOf(entity.kind, state)) {
        const target = dataset.entities.get(ref.id);
        if (!target) report(entity.file, `${ref.field} → "${ref.id}": no such ${ref.kind}`);
        else if (target.kind !== ref.kind) report(entity.file, `${ref.field} → "${ref.id}" is a ${target.kind}, expected a ${ref.kind}`);
      }
      if (entity.kind !== "card") continue;
      for (const [slug, rate] of Object.entries((state.earn ?? {}) as Record<string, { category: string }>)) {
        if (!categoryIds.has(rate.category)) report(entity.file, `earn.${slug}.category "${rate.category}" is not in ${CATEGORIES_ID}`);
      }
    }
  }
  return [...issues.values()];
}

function reachesAirline(start: string, edges: Map<string, Set<string>>, airline: Set<string>): boolean {
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length > 0) {
    const program = queue.shift() as string;
    if (airline.has(program)) return true;
    for (const next of edges.get(program) ?? []) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return false;
}

export function checkScope(dataset: Dataset): Issue[] {
  const entities = [...dataset.entities.values()];
  const airline = new Set(
    entities.filter((e) => e.kind === "program" && statesOf(e).some((s) => s.type === "airline")).map((e) => e.id),
  );
  const edges = new Map<string, Set<string>>();
  for (const transfer of entities.filter((e) => e.kind === "transfer")) {
    for (const state of statesOf(transfer)) {
      if (state.status !== "active" || typeof state.from !== "string" || typeof state.to !== "string") continue;
      if (!edges.has(state.from)) edges.set(state.from, new Set());
      edges.get(state.from)?.add(state.to);
    }
  }

  const issues: Issue[] = [];
  for (const card of entities.filter((e) => e.kind === "card")) {
    const programs = [...new Set(statesOf(card).map((s) => s.program).filter((p): p is string => typeof p === "string"))];
    if (!programs.some((p) => reachesAirline(p, edges, airline))) {
      issues.push({
        file: card.file,
        message: `program ${programs.join(", ")} cannot reach any airline program through transfers, so this card is out of scope`,
      });
    }
  }
  return issues;
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test && npm run typecheck`
Expected: all tests pass

- [ ] **Step 5: Commit**

```bash
git add src/checks.ts src/checks.test.ts
git commit -m "feat: check ids, cross-file references and the scope rule

Files reference each other by id, so a typo or a deleted entity must
fail CI. The scope rule keeps the dataset focused on cards whose points
can reach an airline.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Transfer routes and point conversion

**Files:**
- Create: `src/routes.ts`
- Test: `src/routes.test.ts`

**Interfaces:**
- Consumes: `Dataset`, `stateOf`, `loadDataset` (Task 5)
- Produces:
  - `interface TransferState` (the transfer state shape from the spec)
  - `interface Hop extends TransferState { transfer: string }`
  - `interface Route { hops: Hop[]; bookWith: string }`
  - `interface RouteOptions { asOf?: string; holding?: string[]; maxHops?: number }`
  - `routes(dataset: Dataset, fromProgram: string, toCarrier: string, opts?: RouteOptions): Route[]` (throws `Error` for an unknown program or carrier)
  - `convert(points: number, hops: Hop[]): number`

- [ ] **Step 1: Write the failing tests**

`src/routes.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadDataset } from "./dataset.js";
import { convert, routes, type Hop } from "./routes.js";
import { event, smallWorld, timeline, tl, transferState, writeData } from "./test-fixtures.js";

const POINTS = "us/programs/test-points";

function load(world: Record<string, unknown>) {
  return loadDataset(writeData(world)).dataset;
}

function paths(found: { hops: Hop[]; bookWith: string }[]): string[] {
  return found.map((r) => `${r.hops.map((h) => h.transfer).join(" > ")} => ${r.bookWith}`);
}

function hop(state: Record<string, unknown>): Hop {
  return { transfer: "test", ...(state as Omit<Hop, "transfer">) };
}

test("finds direct and two-hop routes to the operating carrier, shortest first", () => {
  assert.deepEqual(paths(routes(load(smallWorld()), POINTS, "global/carriers/xa")), [
    "us/transfers/test-points/xa-miles => global/programs/xa-miles",
    "us/transfers/test-points/hotel-points > global/transfers/hotel-points/xa-miles => global/programs/xa-miles",
  ]);
});

test("an alliance partner is bookable through an alliance member's program", () => {
  const found = routes(load(smallWorld()), POINTS, "global/carriers/xb");
  assert.equal(found.length, 2);
  assert.ok(found.every((r) => r.bookWith === "global/programs/xa-miles"));
});

test("an excluded alliance partner is not bookable", () => {
  const world = smallWorld();
  tl(world, "global/programs/xa-miles").initial.state.bookable.exclude = { xb: { note: null } };
  assert.deepEqual(routes(load(world), POINTS, "global/carriers/xb"), []);
});

test("a listed non-alliance partner is bookable", () => {
  const world = smallWorld();
  tl(world, "global/programs/xa-miles").initial.state.bookable.include = { xc: { note: null } };
  assert.equal(routes(load(world), POINTS, "global/carriers/xc").length, 2);
});

test("transfer cycles terminate without revisiting a program", () => {
  const world = smallWorld();
  world["global/transfers/xa-miles/hotel-points"] = timeline(
    "transfer",
    "global/transfers/xa-miles/hotel-points",
    transferState("global/programs/xa-miles", "global/programs/hotel-points"),
  );
  const found = routes(load(world), POINTS, "global/carriers/xa");
  assert.equal(found.length, 2);
  for (const route of found) {
    const visited = [POINTS, ...route.hops.map((h) => h.to)];
    assert.equal(new Set(visited).size, visited.length);
  }
});

test("holding filters out transfers that need a card you don't have", () => {
  const world = smallWorld();
  tl(world, "us/transfers/test-points/xa-miles").initial.state.requires_any_card = ["us/cards/test-bank/premium-card"];
  const dataset = load(world);
  const withoutCard = routes(dataset, POINTS, "global/carriers/xa", { holding: ["us/cards/test-bank/test-card"] });
  assert.deepEqual(paths(withoutCard), [
    "us/transfers/test-points/hotel-points > global/transfers/hotel-points/xa-miles => global/programs/xa-miles",
  ]);
  const unfiltered = routes(dataset, POINTS, "global/carriers/xa");
  assert.deepEqual(unfiltered[0].hops[0].requires_any_card, ["us/cards/test-bank/premium-card"]);
});

test("asOf uses the transfers that were active on that date", () => {
  const world = smallWorld();
  tl(world, "us/transfers/test-points/xa-miles").events = [
    event("ended", "2024-06-01", [{ op: "set", path: "/status", from: "active", to: "ended" }]),
  ];
  const dataset = load(world);
  assert.equal(routes(dataset, POINTS, "global/carriers/xa", { asOf: "2023-01-01" }).length, 2);
  assert.equal(routes(dataset, POINTS, "global/carriers/xa", { asOf: "2025-01-01" }).length, 1);
});

test("an unknown program is an error, not an empty result", () => {
  assert.throws(() => routes(load(smallWorld()), "us/programs/nope", "global/carriers/xa"), /Unknown program "us\/programs\/nope"/);
});

test("convert applies a block bonus", () => {
  const hotel = hop(transferState("a", "b", { ratio: { from: 3, to: 1 }, block_bonus: { every: 60000, bonus: 5000 } }));
  assert.equal(convert(60000, [hotel]), 25000);
});

test("convert rounds down to the transfer increment", () => {
  assert.equal(convert(1500, [hop(transferState("a", "b", { increment: 1000 }))]), 1000);
});

test("convert returns zero below the minimum", () => {
  assert.equal(convert(4000, [hop(transferState("a", "b", { minimum: 5000 }))]), 0);
});

test("convert chains hops", () => {
  const toHotel = hop(transferState("a", "b", { ratio: { from: 1, to: 2 } }));
  const toAir = hop(transferState("b", "c", { ratio: { from: 3, to: 1 }, block_bonus: { every: 60000, bonus: 5000 } }));
  assert.equal(convert(30000, [toHotel, toAir]), 25000);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test`
Expected: FAIL with `Cannot find module` for `./routes.js`

- [ ] **Step 3: Implement**

`src/routes.ts`:

```ts
import { stateOf, type Dataset } from "./dataset.js";
import type { Kind } from "./kinds.js";

type Money = { amount: number; currency: string };
type Optional<T> = T | "none" | null;

export interface TransferState {
  from: string;
  to: string;
  ratio: { from: number; to: number };
  block_bonus: Optional<{ every: number; bonus: number }>;
  minimum: Optional<number>;
  increment: Optional<number>;
  fee: Optional<{ per_points: number; amount: Money; cap: Optional<Money> } | { annual: Money }>;
  annual_cap: Optional<number>;
  transfer_time: { min_hours: number; max_hours: number } | null;
  requires_any_card: string[] | null;
  status: "active" | "ended";
}

export interface Hop extends TransferState {
  transfer: string;
}

export interface Route {
  hops: Hop[];
  bookWith: string;
}

export interface RouteOptions {
  asOf?: string;
  holding?: string[];
  maxHops?: number;
}

interface ProgramState {
  type: string;
  operator: string;
  bookable:
    | "none"
    | { default: "alliance" | "none"; exclude: Record<string, unknown> | null; include: Record<string, unknown> | null };
}

interface AllianceState {
  members: Record<string, true>;
}

const slugOf = (id: string): string => id.slice(id.lastIndexOf("/") + 1);
const routeKey = (route: Route): string => route.hops.map((h) => h.transfer).join(">");

function requireKind(dataset: Dataset, id: string, kind: Kind): void {
  const entity = dataset.entities.get(id);
  if (!entity || entity.kind !== kind) throw new Error(`Unknown ${kind} "${id}"`);
}

export function routes(dataset: Dataset, fromProgram: string, toCarrier: string, opts: RouteOptions = {}): Route[] {
  requireKind(dataset, fromProgram, "program");
  requireKind(dataset, toCarrier, "carrier");
  const at = { asOf: opts.asOf, audience: "new" as const };
  const targetSlug = slugOf(toCarrier);
  const entities = [...dataset.entities.values()].sort((a, b) => a.id.localeCompare(b.id));

  const alliances = entities
    .filter((e) => e.kind === "alliance")
    .map((e) => stateOf(e, at) as AllianceState | null)
    .filter((a): a is AllianceState => a !== null);

  const outgoing = new Map<string, Hop[]>();
  for (const entity of entities.filter((e) => e.kind === "transfer")) {
    const state = stateOf(entity, at) as TransferState | null;
    if (!state || state.status !== "active") continue;
    const list = outgoing.get(state.from) ?? [];
    list.push({ transfer: entity.id, ...state });
    outgoing.set(state.from, list);
  }

  const canBook = (programId: string): boolean => {
    const entity = dataset.entities.get(programId);
    const program = entity ? (stateOf(entity, at) as ProgramState | null) : null;
    if (!program || program.type !== "airline" || program.bookable === "none") return false;
    const { include, exclude } = program.bookable;
    if (include && Object.hasOwn(include, targetSlug)) return true;
    if (exclude && Object.hasOwn(exclude, targetSlug)) return false;
    if (program.operator === toCarrier) return true;
    if (program.bookable.default !== "alliance") return false;
    const operatorSlug = slugOf(program.operator);
    return alliances.some((a) => Object.hasOwn(a.members, operatorSlug) && Object.hasOwn(a.members, targetSlug));
  };

  const allowed = (hop: Hop): boolean =>
    !opts.holding ||
    hop.requires_any_card === null ||
    hop.requires_any_card.length === 0 ||
    hop.requires_any_card.some((card) => opts.holding?.includes(card));

  const maxHops = opts.maxHops ?? 3;
  const found: Route[] = [];
  const visited = new Set([fromProgram]);
  const walk = (program: string, hops: Hop[]): void => {
    if (canBook(program)) found.push({ hops, bookWith: program });
    if (hops.length >= maxHops) return;
    for (const hop of outgoing.get(program) ?? []) {
      if (visited.has(hop.to) || !allowed(hop)) continue;
      visited.add(hop.to);
      walk(hop.to, [...hops, hop]);
      visited.delete(hop.to);
    }
  };
  walk(fromProgram, []);

  return found.sort(
    (a, b) => a.hops.length - b.hops.length || a.bookWith.localeCompare(b.bookWith) || routeKey(a).localeCompare(routeKey(b)),
  );
}

export function convert(points: number, hops: Hop[]): number {
  let amount = points;
  for (const hop of hops) {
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

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test && npm run typecheck`
Expected: all tests pass

- [ ] **Step 5: Commit**

```bash
git add src/routes.ts src/routes.test.ts
git commit -m "feat: find transfer routes to a carrier and convert points

This is the question the dataset exists to answer: which ways can these
points become a seat on that airline, as of a given date and given the
cards someone holds. Unknown card requirements are kept, not dropped.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Validation pipeline, CLIs and CI

**Files:**
- Create: `src/validate.ts`, `scripts/validate.ts`, `scripts/format.ts`, `.github/workflows/validate.yml`
- Test: `src/validate.test.ts`

**Interfaces:**
- Consumes: `loadDataset`, `Dataset`, `Entity`, `Issue` (Task 5); `formatJson` (Task 5); `createSchemaValidator`, `SchemaValidator` (Task 4); `TIMELINE_KINDS` (Task 4); `replay`, `Timeline`, `Audience` (Task 3); `checkIdentity`, `checkReferences`, `checkScope` (Task 6)
- Produces: `validate(dataDir: string): Issue[]` (sorted by file, then message)

- [ ] **Step 1: Write the failing tests**

`src/validate.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { event, smallWorld, tl, writeData } from "./test-fixtures.js";
import { validate } from "./validate.js";

const CARD = "us/cards/test-bank/test-card";

function messages(world: Record<string, unknown>, raw: Record<string, string> = {}): string {
  return validate(writeData(world, raw))
    .map((i) => `${i.file}: ${i.message}`)
    .join("\n");
}

test("the small world validates cleanly", () => {
  assert.deepEqual(validate(writeData(smallWorld())), []);
});

test("a file that is not in canonical format is reported", () => {
  const world = smallWorld();
  const text = JSON.stringify(world["global/carriers/xb"]);
  delete world["global/carriers/xb"];
  assert.match(messages(world, { "global/carriers/xb.json": text }), /xb\.json: not in canonical format/);
});

test("a schema problem is reported with its location", () => {
  const world = smallWorld();
  delete tl(world, CARD).initial.state.network;
  assert.match(messages(world), /schema: \/initial\/state must have required property 'network'/);
});

test("a missing history event is reported with the event key", () => {
  const world = smallWorld();
  tl(world, CARD).events = [
    event("fee-up", "2021-01-01", [{ op: "set", path: "/annual_fee/amount", from: 55000, to: 79500 }]),
  ];
  assert.match(messages(world), /replay \(new\): event "fee-up": .*an earlier event may be missing/);
});

test("a state that becomes invalid after replay is reported", () => {
  const world = smallWorld();
  tl(world, CARD).events = [event("bad", "2021-01-01", [{ op: "set", path: "/network", from: "visa", to: "unknown-network" }])];
  assert.match(messages(world), /state after replay \(new\): \/network/);
});

test("integrity problems are included", () => {
  const world = smallWorld();
  tl(world, CARD).initial.state.issuer = "us/issuers/nobody";
  assert.match(messages(world), /no such issuer/);
});

test("a schema-invalid file is reported without crashing later checks", () => {
  const world = smallWorld();
  tl(world, CARD).initial.state.earn = "oops";
  const issues = validate(writeData(world));
  assert.ok(issues.some((i) => i.file === "data/us/cards/test-bank/test-card.json" && i.message.startsWith("schema:")));
});

test("a missing data directory is reported", () => {
  assert.deepEqual(validate("/nonexistent/open-points/data"), [
    { file: "/nonexistent/open-points/data", message: "data directory not found" },
  ]);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test`
Expected: FAIL with `Cannot find module` for `./validate.js`

- [ ] **Step 3: Implement**

`src/validate.ts`:

```ts
import { existsSync } from "node:fs";
import { formatJson } from "./canonical.js";
import { checkIdentity, checkReferences, checkScope } from "./checks.js";
import { loadDataset, type Entity, type Issue } from "./dataset.js";
import { TIMELINE_KINDS } from "./kinds.js";
import { replay, type Audience, type Timeline } from "./replay.js";
import { createSchemaValidator, type SchemaValidator } from "./schema.js";

const AUDIENCES: Audience[] = ["new", "existing"];

function structuralIssues(entity: Entity, schemas: SchemaValidator): Issue[] {
  const at = (message: string): Issue => ({ file: entity.file, message });
  const fileIssues = schemas.validateFile(entity.kind, entity.json);
  if (fileIssues.length > 0) return fileIssues.map((i) => at(`schema: ${i.path} ${i.message}`));
  if (!TIMELINE_KINDS.has(entity.kind)) return [];

  const issues: Issue[] = [];
  for (const audience of AUDIENCES) {
    const result = replay(entity.json as Timeline, audience);
    issues.push(...result.errors.map((e) => at(`replay (${audience}): event "${e.eventKey}": ${e.message}`)));
    issues.push(
      ...schemas.validateState(entity.kind, result.state).map((i) => at(`state after replay (${audience}): ${i.path} ${i.message}`)),
    );
  }
  return issues;
}

export function validate(dataDir: string): Issue[] {
  if (!existsSync(dataDir)) return [{ file: dataDir, message: "data directory not found" }];
  const { dataset, issues } = loadDataset(dataDir);
  const schemas = createSchemaValidator();
  const sound = new Map<string, Entity>();

  for (const entity of dataset.entities.values()) {
    if (entity.text !== formatJson(entity.json)) {
      issues.push({ file: entity.file, message: "not in canonical format; run `npm run format`" });
    }
    const found = structuralIssues(entity, schemas);
    issues.push(...found);
    if (found.length === 0) sound.set(entity.id, entity);
  }

  const checked = { entities: sound };
  issues.push(...checkIdentity(checked), ...checkReferences(checked), ...checkScope(checked));
  return issues.sort((a, b) => a.file.localeCompare(b.file) || a.message.localeCompare(b.message));
}
```

`scripts/validate.ts`:

```ts
import { join } from "node:path";
import { validate } from "../src/validate.js";

const issues = validate(join(import.meta.dirname, "..", "data"));
for (const issue of issues) console.error(`${issue.file}: ${issue.message}`);
if (issues.length > 0) {
  console.error(`\n${issues.length} issue(s) found.`);
  process.exit(1);
}
console.log("All data is valid.");
```

`scripts/format.ts`:

```ts
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { formatJson } from "../src/canonical.js";

const dataDir = join(import.meta.dirname, "..", "data");
if (!existsSync(dataDir)) {
  console.error("data/ not found");
  process.exit(1);
}

let changed = 0;
let failed = false;
for (const rel of readdirSync(dataDir, { recursive: true, encoding: "utf8" })) {
  if (!rel.endsWith(".json")) continue;
  const path = join(dataDir, rel);
  const text = readFileSync(path, "utf-8");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    console.error(`data/${rel}: invalid JSON (${(e as Error).message})`);
    failed = true;
    continue;
  }
  const formatted = formatJson(json);
  if (formatted !== text) {
    writeFileSync(path, formatted);
    console.log(`formatted data/${rel}`);
    changed += 1;
  }
}
console.log(`${changed} file(s) changed.`);
if (failed) process.exit(1);
```

`.github/workflows/validate.yml`:

```yaml
name: Validate

on:
  push:
    branches: [main]
  pull_request:
  workflow_dispatch:

permissions:
  contents: read

jobs:
  validate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npm test
      - run: npm run typecheck
      - run: npm run validate
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test && npm run typecheck`
Expected: all tests pass

Run: `npm run validate`
Expected: one line ending in `data: data directory not found`, and exit code 1. `data/` arrives in Task 9.

- [ ] **Step 5: Commit**

```bash
git add src/validate.ts src/validate.test.ts scripts/validate.ts scripts/format.ts .github/workflows/validate.yml
git commit -m "feat: validate the whole dataset in CI

One command runs format, schema, replay and integrity checks, so a PR
cannot merge with a missing history event, a broken reference or a
card outside the scope rule.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Seed dataset

The seed is small on purpose. It proves the format works on real data. It does not attempt history; Plan 2's backfill replaces each `initial` with the card's launch state and adds the events. Every value below must be checked against its source before you commit.

**Files:**
- Create: `data/global/taxonomy/categories.json`
- Create: `data/global/carriers/{ua,ac,nh}.json`
- Create: `data/global/alliances/star-alliance.json`
- Create: `data/global/programs/{united-mileageplus,aeroplan,ana-mileage-club}.json`
- Create: `data/us/issuers/chase.json`, `data/us/programs/chase-ur.json`
- Create: `data/us/transfers/chase-ur/{united-mileageplus,aeroplan}.json`
- Create: `data/us/cards/chase/sapphire-reserve.json`

**Interfaces:**
- Consumes: `npm run format`, `npm run validate` (Task 8)
- Produces: a valid `data/` tree that later plans extend

- [ ] **Step 1: Write the files**

Use `2026-11-30` for every `accessed` and `initial.effective` below. If you verify on a different day, use that day's date for both. `initial.effective` is the date we observed the state, not the date it began.

`data/global/taxonomy/categories.json`:

```json
{
  "$schema": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/categories.schema.json",
  "id": "global/taxonomy/categories",
  "categories": {
    "dining": { "name": { "en": "Dining", "ja": "飲食" } },
    "flights": { "name": { "en": "Flights", "ja": "航空券" } },
    "gas": { "name": { "en": "Gas", "ja": "ガソリン" } },
    "groceries": { "name": { "en": "Groceries", "ja": "スーパー" } },
    "hotels": { "name": { "en": "Hotels", "ja": "ホテル" } },
    "other": { "name": { "en": "Everything else", "ja": "その他" } },
    "travel": { "name": { "en": "Travel", "ja": "旅行" } }
  }
}
```

`data/global/carriers/ua.json`:

```json
{
  "$schema": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/carrier.schema.json",
  "id": "global/carriers/ua",
  "initial": {
    "effective": "2026-11-30",
    "state": { "name": { "en": "United Airlines" }, "iata": "UA", "program": "global/programs/united-mileageplus" },
    "sources": [
      { "url": "https://www.united.com/en/us", "archive_url": null, "type": "primary", "kind": "official-page", "accessed": "2026-11-30", "quote": null }
    ]
  },
  "events": []
}
```

`data/global/carriers/ac.json`:

```json
{
  "$schema": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/carrier.schema.json",
  "id": "global/carriers/ac",
  "initial": {
    "effective": "2026-11-30",
    "state": { "name": { "en": "Air Canada", "fr": "Air Canada" }, "iata": "AC", "program": "global/programs/aeroplan" },
    "sources": [
      { "url": "https://www.aircanada.com", "archive_url": null, "type": "primary", "kind": "official-page", "accessed": "2026-11-30", "quote": null }
    ]
  },
  "events": []
}
```

`data/global/carriers/nh.json`:

```json
{
  "$schema": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/carrier.schema.json",
  "id": "global/carriers/nh",
  "initial": {
    "effective": "2026-11-30",
    "state": {
      "name": { "en": "All Nippon Airways", "ja": "全日本空輸" },
      "iata": "NH",
      "program": "global/programs/ana-mileage-club"
    },
    "sources": [
      { "url": "https://www.ana.co.jp/en/us/", "archive_url": null, "type": "primary", "kind": "official-page", "accessed": "2026-11-30", "quote": null }
    ]
  },
  "events": []
}
```

`data/global/alliances/star-alliance.json`. The members list is partial on purpose: it only names carriers that have files. That's allowed in 0.x, and the backfill completes it.

```json
{
  "$schema": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/alliance.schema.json",
  "id": "global/alliances/star-alliance",
  "initial": {
    "effective": "2026-11-30",
    "state": { "name": { "en": "Star Alliance" }, "members": { "ac": true, "nh": true, "ua": true } },
    "sources": [
      {
        "url": "https://www.staralliance.com/en/member-airlines",
        "archive_url": null,
        "type": "primary",
        "kind": "official-page",
        "accessed": "2026-11-30",
        "quote": null
      }
    ]
  },
  "events": []
}
```

`data/global/programs/united-mileageplus.json`:

```json
{
  "$schema": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/program.schema.json",
  "id": "global/programs/united-mileageplus",
  "initial": {
    "effective": "2026-11-30",
    "state": {
      "name": { "en": "MileagePlus" },
      "type": "airline",
      "operator": "global/carriers/ua",
      "pooling": null,
      "bookable": { "default": "alliance", "exclude": null, "include": null },
      "links": { "official": "https://www.united.com/en/us/fly/mileageplus.html" }
    },
    "sources": [
      {
        "url": "https://www.united.com/en/us/fly/mileageplus.html",
        "archive_url": null,
        "type": "primary",
        "kind": "official-page",
        "accessed": "2026-11-30",
        "quote": null
      }
    ]
  },
  "events": []
}
```

`data/global/programs/aeroplan.json`:

```json
{
  "$schema": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/program.schema.json",
  "id": "global/programs/aeroplan",
  "initial": {
    "effective": "2026-11-30",
    "state": {
      "name": { "en": "Aeroplan" },
      "type": "airline",
      "operator": "global/carriers/ac",
      "pooling": null,
      "bookable": { "default": "alliance", "exclude": null, "include": null },
      "links": { "official": "https://www.aircanada.com/aeroplan" }
    },
    "sources": [
      {
        "url": "https://www.aircanada.com/aeroplan",
        "archive_url": null,
        "type": "primary",
        "kind": "official-page",
        "accessed": "2026-11-30",
        "quote": null
      }
    ]
  },
  "events": []
}
```

`data/global/programs/ana-mileage-club.json`:

```json
{
  "$schema": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/program.schema.json",
  "id": "global/programs/ana-mileage-club",
  "initial": {
    "effective": "2026-11-30",
    "state": {
      "name": { "en": "ANA Mileage Club", "ja": "ANAマイレージクラブ" },
      "type": "airline",
      "operator": "global/carriers/nh",
      "pooling": null,
      "bookable": { "default": "alliance", "exclude": null, "include": null },
      "links": { "official": "https://www.ana.co.jp/en/us/amc/" }
    },
    "sources": [
      {
        "url": "https://www.ana.co.jp/en/us/amc/",
        "archive_url": null,
        "type": "primary",
        "kind": "official-page",
        "accessed": "2026-11-30",
        "quote": null
      }
    ]
  },
  "events": []
}
```

`data/us/issuers/chase.json`:

```json
{
  "$schema": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/issuer.schema.json",
  "id": "us/issuers/chase",
  "initial": {
    "effective": "2026-11-30",
    "state": { "name": { "en": "Chase" }, "parent": "none", "links": { "official": "https://www.chase.com" } },
    "sources": [
      { "url": "https://www.chase.com", "archive_url": null, "type": "primary", "kind": "official-page", "accessed": "2026-11-30", "quote": null }
    ]
  },
  "events": []
}
```

`data/us/programs/chase-ur.json`:

```json
{
  "$schema": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/program.schema.json",
  "id": "us/programs/chase-ur",
  "initial": {
    "effective": "2026-11-30",
    "state": {
      "name": { "en": "Chase Ultimate Rewards" },
      "type": "bank",
      "operator": "none",
      "pooling": "household",
      "bookable": "none",
      "links": { "official": "https://www.chase.com/personal/credit-cards/ultimate-rewards" }
    },
    "sources": [
      {
        "url": "https://www.chase.com/personal/credit-cards/ultimate-rewards",
        "archive_url": null,
        "type": "primary",
        "kind": "official-page",
        "accessed": "2026-11-30",
        "quote": null
      }
    ]
  },
  "events": []
}
```

`data/us/transfers/chase-ur/united-mileageplus.json`. `requires_any_card` is `null` (unknown) until every Chase card that unlocks transfers has a file:

```json
{
  "$schema": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/transfer.schema.json",
  "id": "us/transfers/chase-ur/united-mileageplus",
  "initial": {
    "effective": "2026-11-30",
    "state": {
      "from": "us/programs/chase-ur",
      "to": "global/programs/united-mileageplus",
      "ratio": { "from": 1, "to": 1 },
      "block_bonus": "none",
      "minimum": 1000,
      "increment": 1000,
      "fee": "none",
      "annual_cap": "none",
      "transfer_time": null,
      "requires_any_card": null,
      "status": "active"
    },
    "sources": [
      {
        "url": "https://www.chase.com/personal/credit-cards/ultimate-rewards",
        "archive_url": null,
        "type": "primary",
        "kind": "official-page",
        "accessed": "2026-11-30",
        "quote": null
      }
    ]
  },
  "events": []
}
```

`data/us/transfers/chase-ur/aeroplan.json`: the same content with `"id": "us/transfers/chase-ur/aeroplan"` and `"to": "global/programs/aeroplan"`.

```json
{
  "$schema": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/transfer.schema.json",
  "id": "us/transfers/chase-ur/aeroplan",
  "initial": {
    "effective": "2026-11-30",
    "state": {
      "from": "us/programs/chase-ur",
      "to": "global/programs/aeroplan",
      "ratio": { "from": 1, "to": 1 },
      "block_bonus": "none",
      "minimum": 1000,
      "increment": 1000,
      "fee": "none",
      "annual_cap": "none",
      "transfer_time": null,
      "requires_any_card": null,
      "status": "active"
    },
    "sources": [
      {
        "url": "https://www.chase.com/personal/credit-cards/ultimate-rewards",
        "archive_url": null,
        "type": "primary",
        "kind": "official-page",
        "accessed": "2026-11-30",
        "quote": null
      }
    ]
  },
  "events": []
}
```

`data/us/cards/chase/sapphire-reserve.json`. The earn, credit, benefit and offer maps stay `null` (not yet recorded) until the backfill fills them with sourced values:

```json
{
  "$schema": "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/card.schema.json",
  "id": "us/cards/chase/sapphire-reserve",
  "initial": {
    "effective": "2026-11-30",
    "state": {
      "name": { "en": "Chase Sapphire Reserve" },
      "issuer": "us/issuers/chase",
      "network": "visa",
      "segment": "personal",
      "family": "sapphire",
      "status": "active",
      "predecessor": "none",
      "program": "us/programs/chase-ur",
      "annual_fee": { "amount": 79500, "currency": "USD", "tax_included": null, "first_year_waived": false, "waiver_condition": null },
      "fx_fee_bps": 0,
      "earn": null,
      "credits": null,
      "benefits": null,
      "business": "none",
      "requires_local_credit_history": null,
      "offers": null,
      "links": { "official": "https://creditcards.chase.com/rewards-credit-cards/sapphire/reserve", "terms": null }
    },
    "sources": [
      {
        "url": "https://creditcards.chase.com/rewards-credit-cards/sapphire/reserve",
        "archive_url": null,
        "type": "primary",
        "kind": "official-page",
        "accessed": "2026-11-30",
        "quote": "$795 Annual Fee"
      }
    ]
  },
  "events": []
}
```

- [ ] **Step 2: Verify every value against its source**

For each file, open every `url` in a browser and confirm:

1. The page loads (not a 404 and not a redirect to a generic home page). If it moved, replace `url` and `links.official` with the page that actually shows the fact.
2. **Sapphire Reserve:** the page shows the annual fee as $795 and no foreign transaction fee. Replace `quote` with the page's exact text for the fee, at most 200 characters. If the fee differs, use the page's value, since the page wins over this plan.
3. **Chase transfers:** the Ultimate Rewards page, or the transfer-partner page it links to, lists United MileagePlus and Air Canada Aeroplan at 1:1 in 1,000-point increments. Point `url` at the page that shows this. If the page doesn't state a minimum or increment, set those fields to `null` (unknown).
4. **Star Alliance:** the member page lists Air Canada, ANA and United.
5. **Chase pooling:** if no page you can cite says points can be combined with one household member, set `pooling` to `null`.

Save each source page to the Wayback Machine (`https://web.archive.org/save/<url>`) and put the resulting snapshot URL in `archive_url`.

- [ ] **Step 3: Format and validate**

Run: `npm run format && npm run validate`
Expected: `All data is valid.`

If validation reports a scope or reference issue, the message names the file and field. Fix the data, not the checks.

- [ ] **Step 4: Commit**

```bash
git add data
git commit -m "data: seed Star Alliance, three airlines and Chase Sapphire Reserve

A minimal, source-checked set that exercises every entity kind and the
transfer graph on real data. Values are today's observed state; the
backfill replaces each initial state with launch-day history.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: Build outputs

**Files:**
- Create: `src/build.ts`, `scripts/build.ts`
- Test: `src/build.test.ts`

**Interfaces:**
- Consumes: `Dataset`, `stateOf`, `loadDataset` (Task 5); `formatJson` (Task 5); `validate` (Task 8); `isValidFullDate` (Task 1)
- Produces: `buildOutputs(dataset: Dataset, today: string): Map<string, string>`, mapping paths relative to `build/` (`current/<id>.json`, `index.json`, `graph.json`) to file contents

- [ ] **Step 1: Write the failing tests**

`src/build.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildOutputs } from "./build.js";
import { loadDataset } from "./dataset.js";
import { event, smallWorld, tl, writeData } from "./test-fixtures.js";

const CARD = "us/cards/test-bank/test-card";

function build(world: Record<string, unknown>, today = "2026-11-30") {
  return buildOutputs(loadDataset(writeData(world)).dataset, today);
}

function readJson(files: Map<string, string>, path: string) {
  const text = files.get(path);
  assert.ok(text, `missing ${path}`);
  return JSON.parse(text);
}

test("current files hold each entity's state as of the build date", () => {
  const card = readJson(build(smallWorld()), `current/${CARD}.json`);
  assert.equal(card.as_of, "2026-11-30");
  assert.equal(card.state.network, "visa");
});

test("entities that were not known yet on the build date are left out", () => {
  const files = build(smallWorld(), "2019-06-01");
  assert.equal(files.has(`current/${CARD}.json`), false);
  assert.ok(readJson(files, "index.json").entities.every((e: { id: string }) => e.id !== CARD));
});

test("the index lists kind, country, English name and status", () => {
  const entry = readJson(build(smallWorld()), "index.json").entities.find((e: { id: string }) => e.id === CARD);
  assert.deepEqual(entry, { country: "us", id: CARD, kind: "card", name: "Test Card", status: "active" });
});

test("the graph lists only transfers that are active on the build date", () => {
  const world = smallWorld();
  tl(world, "us/transfers/test-points/xa-miles").events = [
    event("ended", "2024-06-01", [{ op: "set", path: "/status", from: "active", to: "ended" }]),
  ];
  const ids = readJson(build(world), "graph.json").transfers.map((t: { id: string }) => t.id);
  assert.equal(ids.includes("us/transfers/test-points/xa-miles"), false);
  assert.equal(ids.includes("us/transfers/test-points/hotel-points"), true);
});

test("alliance members are expanded to carrier ids", () => {
  const graph = readJson(build(smallWorld()), "graph.json");
  assert.deepEqual(graph.alliances[0].members, ["global/carriers/xa", "global/carriers/xb"]);
});

test("the build is deterministic", () => {
  assert.deepEqual([...build(smallWorld())], [...build(smallWorld())]);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test`
Expected: FAIL with `Cannot find module` for `./build.js`

- [ ] **Step 3: Implement**

`src/build.ts`:

```ts
import { formatJson } from "./canonical.js";
import { stateOf, type Dataset } from "./dataset.js";

type State = Record<string, unknown>;

function englishName(state: State): string | null {
  const name = state.name as { en?: string } | undefined;
  return name?.en ?? null;
}

export function buildOutputs(dataset: Dataset, today: string): Map<string, string> {
  const files = new Map<string, string>();
  const index: unknown[] = [];
  const graph = {
    as_of: today,
    programs: [] as unknown[],
    transfers: [] as unknown[],
    carriers: [] as unknown[],
    alliances: [] as unknown[],
  };

  for (const id of [...dataset.entities.keys()].sort()) {
    const entity = dataset.entities.get(id);
    if (!entity) continue;
    const state = stateOf(entity, { asOf: today, audience: "new" });
    if (!state) continue;

    files.set(`current/${id}.json`, formatJson({ id, as_of: today, state }));
    index.push({
      id,
      kind: entity.kind,
      country: id.split("/")[0],
      name: englishName(state),
      status: typeof state.status === "string" ? state.status : null,
    });

    if (entity.kind === "program") graph.programs.push({ id, type: state.type, operator: state.operator });
    if (entity.kind === "carrier") graph.carriers.push({ id, iata: state.iata, program: state.program });
    if (entity.kind === "alliance") {
      const members = Object.keys(state.members as object)
        .sort()
        .map((slug) => `global/carriers/${slug}`);
      graph.alliances.push({ id, members });
    }
    if (entity.kind === "transfer" && state.status === "active") {
      graph.transfers.push({
        id,
        from: state.from,
        to: state.to,
        ratio: state.ratio,
        block_bonus: state.block_bonus,
        requires_any_card: state.requires_any_card,
      });
    }
  }

  files.set("index.json", formatJson({ generated: today, entities: index }));
  files.set("graph.json", formatJson(graph));
  return files;
}
```

`scripts/build.ts`:

```ts
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { buildOutputs } from "../src/build.js";
import { loadDataset } from "../src/dataset.js";
import { isValidFullDate } from "../src/dates.js";
import { validate } from "../src/validate.js";

const root = join(import.meta.dirname, "..");
const dataDir = join(root, "data");
const flag = process.argv.indexOf("--today");
const today = flag >= 0 ? process.argv[flag + 1] : new Date().toISOString().slice(0, 10);
if (!today || !isValidFullDate(today)) {
  console.error(`--today must be a YYYY-MM-DD date, got "${today}"`);
  process.exit(1);
}

const issues = validate(dataDir);
if (issues.length > 0) {
  for (const issue of issues) console.error(`${issue.file}: ${issue.message}`);
  console.error("\nBuild stopped. Fix the issues above first.");
  process.exit(1);
}

const outDir = join(root, "build");
rmSync(outDir, { recursive: true, force: true });
const files = buildOutputs(loadDataset(dataDir).dataset, today);
for (const [rel, content] of files) {
  const path = join(outDir, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}
console.log(`Wrote ${files.size} files to build/ (as of ${today}).`);
```

- [ ] **Step 4: Run the tests and the real build**

Run: `npm test && npm run typecheck`
Expected: all tests pass

Run: `npm run build && cat build/current/us/cards/chase/sapphire-reserve.json | head -20`
Expected: `Wrote 15 files to build/ (as of <today>).`, then the Sapphire Reserve state with `"amount": 79500`. The count is 13 current files plus `index.json` and `graph.json`. If `initial.effective` in the seed is after today, those entities are left out and the count drops. That's correct behavior, not a bug.

Run: `git status --short build`
Expected: nothing, because `build/` is ignored

- [ ] **Step 5: Commit**

```bash
git add src/build.ts src/build.test.ts scripts/build.ts
git commit -m "feat: build current-state snapshots, an index and the transfer graph

Most consumers want 'what is this card now' and the graph, not raw
timelines. The release job (Plan 4) publishes these outputs.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```
