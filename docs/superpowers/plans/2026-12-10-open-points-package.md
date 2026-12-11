# open-points npm Package Implementation Plan (Stage 4 B)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Publish open-points to npm:
- a Node entry (`open-points`) bound to the package's own data;
- a browser-safe entry (`open-points/core`) built from `build/dataset.json`;
- TypeScript types generated from the schemas;
- a CLI (`npx open-points …`);
- a publish step in the release workflow, using npm trusted publishing after one first publish by hand.

**Architecture:** The library is a thin layer in `src/package/` over the existing pure modules (`src/state.ts`, `src/replay.ts`, `src/routes.ts`, `src/awards.ts`, `src/rules.ts`) and the site's pure wording modules (`site/src/model/`, `site/src/lib/`). The data ships as one file, `build/dataset.json`, written by the existing build. `tsc -p tsconfig.build.json` compiles the package layer and everything it imports to `dist/`. The release job force-adds `dist/` to the tag commit next to `build/`, checks the packed tarball by installing it, and publishes from the tag's worktree.

**Tech Stack:**
- TypeScript (the repo's `typescript` 7.0.2 for `tsc`), node:test, tsx;
- `json-schema-to-typescript` ^16.0.0 as a new dev dependency, the only new dependency;
- npm 11.6.2 in the release job (trusted publishing needs npm 11.5.1 or newer);
- the existing release runner (`scripts/release.ts`, `scripts/release/*`).

**Spec:** `docs/superpowers/specs/2026-12-10-open-points-package-design.md`. Read it first; section numbers below refer to it.

## Global Constraints

- **A wrong answer is worse than "unknown".** The package never fills a gap the data leaves. `null` is unknown; `state: null` means the entity exists but is unknown on that date; `"none"` is known-absent.
- **`open-points/core` never reaches a `node:` module**, directly or through anything it imports (the `browser-safe` test enforces this from Task 4 on).
- **No runtime `dependencies`.** `json-schema-to-typescript` is a dev dependency only.
- **Don't add `prepare`, `prepack`, `prepublish` or `prepublishOnly` scripts.** The release publishes from a worktree with no `node_modules`.
- **`repository.url` stays exactly `git+https://github.com/momentmaker/open-points.git`.** Trusted publishing needs the match.
- **Low-level exports keep their current names and signatures** (spec §3.3), so iexj only changes import paths.
- **Default date** is today's *local* date (`YYYY-MM-DD` from the runtime clock), and the default audience is `new`.
- **The CLI never touches the network.**
- **Wording.** The CLI's human output reuses the site's wording modules and never words a thing differently from op.iexj.com.
- **Boundaries:**
  - root-typechecked code never imports `astro` or `site/src/pages/**`;
  - root tests never import site-only packages (`src/site-import-boundary.test.ts` and `src/root-test-deps.test.ts`);
  - everything `src/package/` reaches lies in `src/` or `site/src/{model,lib}/` (Task 5).
- American English. Tests first, with `node:test`.
- After every task: `npm test && npm run typecheck && npm run validate` pass. When `site/` files change (Task 1), also `npm run site:test && npm run site:build && npm run site:check && npm run site:smoke`.

## Calls this plan makes (for the owner's review)

1. **`readDatasetFile(root)` is the new loader's name.** The existing `loadDataset(dataDir)` keeps its signature for iexj. The spec now says so (§3.1).
2. **`changes()` items carry `url`, not `sources`.** The site's change items group events and don't keep sources; the op.iexj.com page they link to lists them. The spec now says so (§3.2).
3. **Generated timeline types are named `TimelineFile` and `<Kind>Timeline`**, so they never collide with the library's `Timeline` (spec §4).
4. **The CLI gets `--dataset <file.json>`.** Tests use it, and it lets someone answer from a newer `dataset.json`. Bad flag values exit `2` (usage), and a bad history file exits `1` (spec §5).
5. **The package check runs inside `prepareRelease`, before the tag.** A broken package stops the release with no tag left behind, the same as a failed build.

## Review Focus

1. **A redirected id through every door.** Once `redirects.json` maps `a → b`, the id `a` reaches `b` everywhere: `card()`, `routes()` arguments, `awardPrice()`'s `program`, and the `card` field of eligibility history entries. The lookup reports `movedFrom: "a"`, and the CLI prints "moved from a". (Tasks 4, 6)
2. **A date before an entity's initial state.** The lookup is a found record with `state: null`, never `null`, and the CLI prints that it's unknown on that date and exits `0`. (Tasks 4, 6)
3. **A caller mutates a returned `state`, or a non-timeline `state` such as categories.** The next lookup on the same view returns the original values. (Task 4)
4. **The Node entry from a real install, and from a checkout with no `build/`.** From the installed tarball, `dist/src/package/node.js` finds `build/dataset.json`. In a checkout without `build/`, the first call throws "build/dataset.json is missing; run npm run build". (Tasks 5, 7)
5. **The publish step re-run.** The version is already on npm, so retry logs "already on npm" and finishes the changelog PR. With `NPM_PUBLISH` off, it logs that publishing is off. A dry run never calls `npm publish` without `--dry-run`. (Task 8)

---

### Task 1: Site's shared modules stop importing `src/dataset.ts`

The site's pure modules import `stateOf`, `Dataset` and `Entity` from `src/dataset.ts`, which imports `node:fs`. The package's core will reach these modules, so they must import from `src/state.ts` instead. This is a mechanical change with a guard.

**Files:**
- Modify: every non-test file under `site/src/model/` and `site/src/lib/` that imports from `"../../../src/dataset.js"` (23 files; find them with `grep -ln 'src/dataset.js"' site/src/model/*.ts site/src/lib/*.ts | grep -v test`). Change the specifier to `"../../../src/state.js"`. `src/state.ts` already exports `stateOf`, `Dataset` and `Entity`.
- Create: `src/site-shared-imports.test.ts`.

**Interfaces:** none new.

- [ ] **Step 1: Write the failing test.**

`src/site-shared-imports.test.ts`: for each non-test `.ts` file in `site/src/model/` and `site/src/lib/` except `site/src/model/schema-ref.ts` (it reads schema files at build time on purpose), assert that the file text contains no import from a path ending in `src/dataset.js`. Collect every offender into one list and `assert.deepEqual(offenders, [])`, so the failure names them all.

- [ ] **Step 2: Run it.**

Run: `node --import tsx --test src/site-shared-imports.test.ts`
Expected: FAIL, listing 23 files.

- [ ] **Step 3: Change the import specifiers** in those files (`sed -i '' 's#"../../../src/dataset.js"#"../../../src/state.js"#'` on the listed files, then check that no file imported `loadDataset` or `Issue` from it; if one did, keep that one import on `dataset.js` and add the file to the test's allow list with a comment naming why).

- [ ] **Step 4: Run the gate.**

Run: `node --import tsx --test src/site-shared-imports.test.ts && npm test && npm run typecheck && npm run validate && npm run site:test && npm run site:build && npm run site:check && npm run site:smoke`
Expected: all pass, and the site builds unchanged.

- [ ] **Step 5: Commit.**

```bash
git add src/site-shared-imports.test.ts site/src/model site/src/lib
git commit -m "Site's shared modules import state.ts, not dataset.ts

The npm package's browser-safe core reaches these modules; dataset.ts pulls in node:fs."
```

### Task 2: `build/dataset.json` and `DatasetFile`

**Files:**
- Create: `src/dataset-file.ts` (browser-safe) and `src/dataset-file.test.ts`.
- Modify: `src/dataset.ts` (add `readDatasetFile`), `src/build.ts` (add the `dataset.json` output), `scripts/build.ts` (pass the version and redirects), `src/build.test.ts`.

**Interfaces — produces:**
```ts
// src/dataset-file.ts (no node: imports)
export interface DatasetFile {
  version: string;                          // package.json version at build time
  today: string;                            // the build's --today
  entities: Record<string, unknown>;        // id → the file's parsed JSON, keys sorted
  redirects: Record<string, string>;
}
export function datasetFromFile(file: DatasetFile): Dataset; // Entity per id: kind from kindOfId (throws naming the id when unknown), file `data/<id>.json`, text formatJson(json), json
export function datasetFileText(file: DatasetFile): string; // JSON.stringify(file) with keys of `entities` and `redirects` sorted; minified; ends with "\n"

// src/dataset.ts (Node)
export function readDatasetFile(root: string): DatasetFile; // loadDataset(join(root,"data")) (throws listing issues if any), loadRedirects(root), version from root package.json, today: localToday()

// src/dates.ts
export function localToday(now?: Date): string;            // YYYY-MM-DD in the runtime's local time zone

// src/build.ts
export function buildOutputs(dataset: Dataset, today: string, extra?: { version: string; redirects: Redirects }): Map<string, string>;
// when `extra` is given, the map also has "dataset.json" → datasetFileText({ version, today, entities, redirects })
```

- [ ] **Step 1: Write the failing tests.**
  - `src/dataset-file.test.ts`:
    - **Round trip.** Over `smallWorld()` (from `src/test-fixtures.ts`), `datasetFromFile({ version: "0.0.0", today: "2026-12-01", entities: smallWorld(), redirects: {} })` has one entity per id. Each one's `kind` equals `kindOfId(id)` and its `json` deep-equals the input.
    - **Unknown kind.** An id with an unknown folder throws a message naming the id.
    - **Sorted keys.** `datasetFileText` sorts entity and redirect keys and ends with `\n`, and `JSON.parse` of it deep-equals the input.
    - **`localToday`.** With a fixed `Date` built from local parts (`new Date(2026, 11, 31, 23, 30)`), it returns `"2026-12-31"`.
  - `src/build.test.ts`: with `extra`, `buildOutputs` has `dataset.json`, and `datasetFromFile(JSON.parse(it))` gives back every entity of the input dataset unchanged. Without `extra`, there's no `dataset.json`, so existing callers are unchanged.
  - **Real data,** in `src/dataset.test.ts`: `readDatasetFile(repoRoot)` has as many entities as there are `.json` files under `data/`, and `version` equals `package.json`'s.
- [ ] **Step 2: Run them.** Run `node --import tsx --test src/dataset-file.test.ts src/build.test.ts src/dataset.test.ts`. Expected: FAIL (the module is missing).
- [ ] **Step 3: Implement.**
  - **`src/dataset-file.ts`** imports only `./kinds.js`, `./canonical.js`, `./state.js` and `./redirects.js` types. If `src/redirects.ts`'s `Redirects` type import would pull in `node:fs` at runtime, use `import type`.
  - **`localToday`** goes in `src/dates.ts`: `` `${y}-${pad(m+1)}-${pad(d)}` `` from `getFullYear/getMonth/getDate`.
  - **`scripts/build.ts`** passes `{ version: <package.json version>, redirects: loadRedirects(root) }`.
- [ ] **Step 4: Run them.** Run `node --import tsx --test src/dataset-file.test.ts src/build.test.ts src/dataset.test.ts && npm run build -- --today 2026-12-10 && ls -l build/dataset.json`. Expected: tests pass, and the file exists (roughly 4–6 MB).
- [ ] **Step 5: Gate, then commit** `src/dataset-file.ts`, `src/dataset-file.test.ts`, `src/dataset.ts`, `src/dataset.test.ts`, `src/dates.ts`, `src/build.ts`, `src/build.test.ts` and `scripts/build.ts` with the message "build/dataset.json: the whole dataset in one file for the package".

### Task 3: Generated types

**Files:**
- Create: `scripts/types.ts` (the CLI wrapper), `src/types/generate.ts` (pure: schemas in, TypeScript text out), `src/types/schema.ts` (generated, committed), `src/types/generate.test.ts`, `src/types/schema-fit.test.ts`.
- Modify: `package.json` (devDependency `"json-schema-to-typescript": "^16.0.0"`, script `"types": "tsx scripts/types.ts"`), `package-lock.json`.

**Interfaces — produces:**
```ts
// src/types/generate.ts
export async function generateTypes(schemaDir: string): Promise<string>; // the full text of src/types/schema.ts
// src/types/schema.ts exports (at least): CardState, ProgramState, IssuerState, TransferState, CarrierState,
// AllianceState, RuleState, AwardChartState, HotelChartState, CardTimeline, ProgramTimeline, IssuerTimeline,
// TransferTimeline, CarrierTimeline, AllianceTimeline, RuleTimeline, AwardChartTimeline, HotelChartTimeline,
// TimelineFile, TransferBonus, Categories, Airports, and common.schema.json's $defs as PascalCase types
// (Money, LocalizedName, DateSpec, Source, …), each declared exactly once.
```

**How to generate (recommended; the tests decide):**
- Load every `schema/v0/*.schema.json`.
- Give each a `title` equal to its export name: `card.state.schema.json` → `CardState`, `card.schema.json` → `CardTimeline`, `timeline.schema.json` → `TimelineFile`, `transfer-bonus.schema.json` → `TransferBonus`, `categories.schema.json` → `Categories`, `airports.schema.json` → `Airports`. Give each `common.schema.json` `$defs` entry a `title` in PascalCase of its key.
- Compile one in-memory root schema whose `properties` `$ref` every file. Use `json-schema-to-typescript`'s `compile` with `cwd: schemaDir`, `bannerComment` set to `"// Generated by npm run types from schema/v0. Do not edit.\n"`, `additionalProperties` left at its default (looser, never stricter), `unreachableDefinitions: true`, `strictIndexSignatures: true`, and `format: false`. Drop the root wrapper type from the output.
- Format the output with the repo's own formatting: the file is checked in, and a later `npm run types` must reproduce it byte for byte.

- [ ] **Step 1: Write the failing tests.**
  - `src/types/generate.test.ts`:
    - **Freshness.** `await generateTypes("schema/v0")` equals the committed `src/types/schema.ts` exactly. The failure message says "run npm run types".
    - **Export names.** Every name in the interface list above appears exactly once as `export interface <Name>` or `export type <Name>`.
    - **One `Money`.** `Money` is declared once.
    - **Literal unions.** The `ProgramState` text contains the `"bank"`, `"airline"`, `"hotel"`, `"retail"` union. This proves enums come through as literal unions.
  - `src/types/schema-fit.test.ts`, the spec §4 real-data fixture:
    - For each timeline kind, take the 3 largest files under `data/` of that kind. Replay each to `localToday()` for `new` with `stateOf`.
    - Write a temp `.ts` file that imports the types from the absolute path of `src/types/schema.ts` and declares, for each one, `const s_<n>: <Kind>State = <JSON literal of the state>;` and `const t_<n>: <Kind>Timeline = <JSON literal of the file>;`. Do the same for `global/taxonomy/categories` (`Categories`) and `global/geo/airports` (`Airports`).
    - Run `npx tsc --noEmit --strict --target ES2022 --module ESNext --moduleResolution bundler --skipLibCheck <file>`.
    - Assert exit 0, and print tsc's output on failure.
    - Object literals are contextually typed, so string enums check as literals.
- [ ] **Step 2: Run them.** Run `node --import tsx --test src/types/*.test.ts`. Expected: FAIL (`generate.ts` is missing).
- [ ] **Step 3: Implement** `generate.ts` and `scripts/types.ts`, which writes `src/types/schema.ts`. Then run `npm i -D json-schema-to-typescript@^16.0.0` and `npm run types`.
- [ ] **Step 4: Check the output.** Run `node --import tsx --test src/types/*.test.ts && npm run typecheck`. Expected: pass. Open `src/types/schema.ts` and check that `CardState`'s `annual_fee` (or the equivalent money field) reads `Money | null` (or with `"none"` where the schema allows it). Record one such line in the report.
- [ ] **Step 5: Gate, then commit** `scripts/types.ts`, `src/types/`, `package.json` and `package-lock.json` with the message "Generated TypeScript types from the schemas (npm run types)".

### Task 4: The core library (`createOpenPoints`)

**Files:**
- Create:
  - `src/package/open-points.ts`: `createOpenPoints`, the views and lookups.
  - `src/package/search.ts`.
  - `src/package/changes.ts`.
  - `src/package/core.ts`: the `open-points/core` entry, with the low-level re-exports.
  - Tests: `src/package/open-points.test.ts`, `search.test.ts`, `changes.test.ts`.
- Modify: `src/browser-safe.test.ts` (add `package/core.ts` to `ENTRY_POINTS`, and make the walk follow `../../site/...` relative imports too; it already resolves relative paths, so check it reaches site files).

**Interfaces — consumes:** `DatasetFile` and `datasetFromFile` (Task 2), the types from `src/types/schema.ts` (Task 3), and `resolveId` (`src/redirects.ts`; `resolveId` must not pull `node:fs` into core. If `src/redirects.ts` imports `node:fs` at the top, move `resolveId` and `parseRedirects` into `src/redirect-ids.ts` and re-export them from `src/redirects.ts`.)

**Interfaces — produces:**
```ts
// src/package/open-points.ts
import type { Kind } from "../kinds.js";
export type Audience = "new" | "existing";
export interface StateByKind {
  card: CardState; program: ProgramState; issuer: IssuerState; transfer: TransferState; carrier: CarrierState;
  alliance: AllianceState; rule: RuleState; "award-chart": AwardChartState; "hotel-chart": HotelChartState;
  "transfer-bonus": TransferBonus; categories: Categories; airports: Airports;
}
export interface Found<S> { id: string; movedFrom?: string; kind: Kind; state: S | null; uncertain: string[]; verified: boolean; asOf: string; audience: Audience }
export type AnyFound = { [K in Kind]: Found<StateByKind[K]> & { kind: K } }[Kind];
export interface ChangeItem { date: string; id: string; name: string; kind: EventKind; audience: DatedEvent["audience"]; text: string; url: string } // EventKind, DatedEvent from site/src/model/events.ts
export interface SearchResult { id: string; kind: Kind; name: string }
export interface OpenPoints {
  readonly version: string;
  readonly asOfDate: string;
  readonly audience: Audience;
  asOf(date: string, opts?: { audience?: Audience }): OpenPoints;
  entity(id: string): AnyFound | null;
  card(id: string): Found<CardState> | null;
  program(id: string): Found<ProgramState> | null;
  list(kind: Kind): Array<{ id: string; name: string }>;
  routes(fromProgram: string, toCarrier: string, opts?: { holding?: string[]; maxHops?: number }): Route[];
  awardPrice(request: AwardRequest): AwardQuote;
  eligibility(card: string, history: HistoryEntry[]): Eligibility;
  search(text: string, opts?: { limit?: number }): SearchResult[];
  changes(opts?: { since?: string; limit?: number }): ChangeItem[];
}
export function createOpenPoints(file: DatasetFile, opts?: { asOf?: string; audience?: Audience; today?: () => string }): OpenPoints;
// today defaults to localToday; asOf defaults to today()

// src/package/search.ts
export function searchEntities(dataset: Dataset, today: string, text: string, limit: number): SearchResult[];
// src/package/changes.ts
export function changeItems(dataset: Dataset, today: string, opts: { since?: string; limit?: number }): ChangeItem[];

// src/package/core.ts
export { createOpenPoints, type OpenPoints, type Found, type AnyFound, type ChangeItem, type SearchResult, type StateByKind } from "./open-points.js";
export type { DatasetFile } from "../dataset-file.js";
export type * from "../types/schema.js";
export { stateOf, type Dataset, type Entity } from "../state.js";
export { replay, asOf, isVerified, type Audience, type Source, type Timeline, type TimelineEvent } from "../replay.js";
export { toWindow } from "../dates.js";
export { airportIndex } from "../geo.js";
export type { Change } from "../pointer.js";
export { awardPrice, type AwardQuote, type AwardRequest, type Cabin, type Level, type Points } from "../awards.js";
export { routes, canBook, convert, type Route, type Hop } from "../routes.js";
export { eligibility, type HistoryEntry, type Eligibility } from "../rules.js";
export { resolveId } from "../redirect-ids.js"; // or ../redirects.js if it stays browser-safe
export { datasetFromFile } from "../dataset-file.js";
```
(If `Audience` is exported from both `open-points.ts` and `replay.ts`, export it once, from `replay.ts`, and have `open-points.ts` import it.)

**Behavior (spec §3.2):**
- **Lookups.**
  - `resolveId` first, with `movedFrom` set when the id changed.
  - An unknown id gives `null`.
  - `card()` or `program()` on another kind throws: `` `${id} is a ${kind}, not a card` ``.
  - For timeline kinds, use `asOf(timeline, date, audience)` from `src/replay.ts` (the `{ state, uncertain, errors }` form). Non-empty `errors` throw `` `${id}: ${errors[0].message}` ``. `verified` comes from `isVerifiedAsOf`.
  - Non-timeline kinds get `state: structuredClone(json)`, `uncertain: []` and `verified: false`.
- **Dates.** `asOf(date)` checks the date with `isValidFullDate` and throws `` `"${date}" is not a real YYYY-MM-DD date` ``. It returns a new view that shares the parsed dataset.
- **Tools.** `routes`, `awardPrice` and `eligibility` resolve every id argument through `resolveId`: `fromProgram`, `toCarrier`, `holding[]`, `request.program`, `card`, and each history entry's string `card`. Then they call the `src/` function with `{ asOf: view date }`.
- **`list(kind)`** gives ids of that kind, sorted, with `entityName(dataset, id, date, id)` from `site/src/model/names.ts`.
- **`search`** (`src/package/search.ts`) builds `aliasIndex(searchEntries(dataset, today, entityPages(dataset, today)))` without tools. It maps `target.path` to an id through `entityPages`, and normalizes the query with `normalize`. The tiers come in this order, de-duplicated:
  1. `index.codes[raw]`, then `index.aliases[key]`;
  2. alias keys that start with `key`;
  3. alias keys that contain `key` anywhere else.

  Within tiers 2 and 3, order is the index's target order. The function returns at most `limit` results (default 10). An empty query returns `[]`.
- **`changes`** (`src/package/changes.ts`) maps `allPastItems(dataset, today)` (`site/src/model/listable.ts`, already newest first) to `ChangeItem`:
  - `date` is `item.date`, `id` is `item.entityId` and `name` is `entityName(...)`;
  - `kind`, `audience` and `text` copy the item;
  - `url` is `` `https://op.iexj.com${item.path}` ``.

  `since` must be a real date (otherwise it throws) and keeps items with `date >= since`. `limit` defaults to 50.

- [ ] **Step 1: Write the failing tests** against `smallWorld()` plus small additions built with the `src/test-fixtures.ts` helpers. Build the `DatasetFile` with `{ version: "0.0.0-test", today: "2026-12-01", entities, redirects }`.
  - `open-points.test.ts`:
    - **Unknown id.** It gives `null`.
    - **Found record.** A card has `state` and `verified`.
    - **Before the initial state.** A date earlier than `initial.effective` gives a found record with `state: null` (Review Focus 2).
    - **Redirects.** With `redirects: { "us/cards/test-bank/old-card": "us/cards/test-bank/test-card" }`, `card("us/cards/test-bank/old-card")` has `id` set to the target and `movedFrom` set to the old id (Review Focus 1).
    - **Wrong kind.** `card()` on a program throws, naming "program".
    - **New views.** `asOf("2025-01-01")` returns a view whose `asOfDate` is `"2025-01-01"` while the original's is unchanged.
    - **Bad dates.** `asOf("2026-02-30")` throws.
    - **Default date.** It comes from the injected `today: () => "2026-06-15"`.
    - **Audience.** `existing` changes the result on a fixture with an `existing`-only event.
    - **Mutation.** Mutating `card(id).state` (and `entity("global/taxonomy/categories").state`), then looking up again, gives the original values (Review Focus 3).
    - **Uncertain.** An event whose window spans the view date puts its path in `uncertain`.
    - **Tools with redirects.** `routes` with a redirected `fromProgram` equals `routes` with the target. `awardPrice` with a redirected `request.program` equals the target's. `eligibility` with a redirected history `card` equals the target's.
    - **`list`.** `list("carrier")` is sorted, with names.
  - `search.test.ts`:
    - an exact name hit ranks first;
    - a carrier's IATA code finds the carrier;
    - a prefix hit ranks before a substring hit;
    - `limit` is respected;
    - an empty query gives `[]`.
  - `changes.test.ts`:
    - newest first;
    - `since` filters;
    - a bad `since` throws;
    - `url` starts with `https://op.iexj.com/`.
  - **Real data,** in `open-points.test.ts`. Build with `createOpenPoints(readDatasetFile(repoRoot), { today: () => "2026-12-10" })`.
    - `card("us/cards/chase/sapphire-reserve")` has a non-null state.
    - `search("sapphire reserve")[0].id` is that card.
    - `changes({ limit: 5 })` has 5 items.
  - `src/browser-safe.test.ts` includes `package/core.ts` and passes.
- [ ] **Step 2: Run them.** Run `node --import tsx --test src/package/*.test.ts src/browser-safe.test.ts`. Expected: FAIL (the modules are missing).
- [ ] **Step 3: Implement.** If `browser-safe` names a `node:` import reached through a site module, fix it at the source (as in Task 1) rather than allow-listing it.
- [ ] **Step 4: Run them.** Run the same command. Expected: PASS.
- [ ] **Step 5: Gate, then commit** `src/package/` (the core files and tests), `src/browser-safe.test.ts`, and `src/redirect-ids.ts` and `src/redirects.ts` if split, with the message "Package core: createOpenPoints over DatasetFile, browser-safe".

### Task 5: Node entry, compiled `dist/`, and the package manifest

**Files:**
- Create:
  - `src/package/node.ts`, the `open-points` entry;
  - `src/package/node.test.ts`;
  - `src/package/exports.json`, the export-list guard;
  - `src/package/exports.test.ts`;
  - `src/package/reach.test.ts`, the package import boundary;
  - `tsconfig.build.json`.
- Modify:
  - `package.json`: `files`, `exports`, and the script `"build:package": "tsc -p tsconfig.build.json"` (`bin` comes in Task 6, with the file it points at);
  - `.gitignore`: add `dist/`.

**Interfaces — produces:**
```ts
// src/package/node.ts
export { loadDataset } from "../dataset.js";         // existing signature
export { readDatasetFile } from "../dataset.js";
export function packageRoot(from?: string): string;  // walks up from import.meta.url's directory to the first package.json whose name is "open-points"; throws if none
export function bundledDataset(root?: string): DatasetFile; // reads <root>/build/dataset.json; throws "build/dataset.json is missing; run npm run build" when absent
```
The Node entry's bound API, so `import { card } from "open-points"` works:
```ts
const view = lazy(() => createOpenPoints(bundledDataset()));
export const card: OpenPoints["card"] = (id) => view().card(id);
export const program: OpenPoints["program"] = (id) => view().program(id);
export const entity: OpenPoints["entity"] = (id) => view().entity(id);
export const list: OpenPoints["list"] = (kind) => view().list(kind);
export const search: OpenPoints["search"] = (text, opts) => view().search(text, opts);
export const changes: OpenPoints["changes"] = (opts) => view().changes(opts);
export const awardPrice: OpenPoints["awardPrice"] = (request) => view().awardPrice(request);
export const eligibility: OpenPoints["eligibility"] = (card, history) => view().eligibility(card, history);
export const routes: OpenPoints["routes"] = (from, to, opts) => view().routes(from, to, opts);
export const asOf: OpenPoints["asOf"] = (date, opts) => view().asOf(date, opts);
export function openPoints(): OpenPoints { return view(); }
```
These bound names (`asOf`, `routes`, `awardPrice`, `eligibility`) shadow core's low-level names of the same spelling on the Node entry. Don't `export *` core in `node.ts`: list core's other names explicitly, leaving those four out. Spec §3.3 already puts the low-level ones on `open-points/core` only. Also export `createOpenPoints`, `datasetFromFile` and all the types.

**`tsconfig.build.json`:**
```json
{
  "extends": "./tsconfig.json",
  "compilerOptions": { "noEmit": false, "declaration": true, "outDir": "dist", "rootDir": ".", "sourceMap": false, "types": ["node"] },
  "include": [],
  "files": ["src/package/core.ts", "src/package/node.ts"]
}
```
(Task 6 adds `src/package/cli.ts` to `files`.)

**`package.json` additions:**
```json
"files": ["dist/", "build/", "data/", "schema/", "redirects.json", "LICENSE", "LICENSE-DATA"],
"exports": {
  ".": { "types": "./dist/src/package/node.d.ts", "default": "./dist/src/package/node.js" },
  "./core": { "types": "./dist/src/package/core.d.ts", "default": "./dist/src/package/core.js" },
  "./dataset.json": "./build/dataset.json",
  "./package.json": "./package.json"
},
```

- [ ] **Step 1: Write the failing tests.**
  - `node.test.ts`:
    - **`packageRoot`.** From this test file's directory, it returns the repo root.
    - **Missing build.** `bundledDataset(tmpDirWithPackageJsonOnly)` throws the exact "build/dataset.json is missing; run npm run build" message (Review Focus 4).
    - **Real data.** `bundledDataset(root)` works after `npm run build`. Skip with `t.skip("needs npm run build")` when `build/dataset.json` is absent, so a fresh checkout's `npm test` stays green; CI's check-package covers it.
    - **Core and Node agree.** When the build exists, `createOpenPoints(readDatasetFile(root), { today: () => "2026-12-10" }).card("us/cards/chase/sapphire-reserve")` deep-equals `createOpenPoints(bundledDataset(root), { today: () => "2026-12-10" }).card(…)` for the same id.
  - `exports.test.ts`: `Object.keys(await import("./node.ts")).sort()` and the same for `./core.ts` equal `exports.json`'s `node` and `core` arrays. The failure message says "update src/package/exports.json on purpose; removing an export needs a minor bump in 0.x, a major from 1.0".
  - `exports.test.ts` also pins the manifest: `repository.url` is exactly `git+https://github.com/momentmaker/open-points.git` (trusted publishing needs it), `dependencies` is absent or empty, and `scripts` has no `prepare`, `prepack`, `prepublish` or `prepublishOnly`.
  - `reach.test.ts`: walk relative imports from `src/package/node.ts` and `core.ts`. Every file reached must lie under `src/` or `site/src/model/` or `site/src/lib/`. Every bare specifier must be a `node:` module, and only for files reached from `node.ts` but not from `core.ts`.
  - **Compile check,** in `reach.test.ts`, skipped when `SKIP_TSC_BUILD=1`: run `npx tsc -p tsconfig.build.json --outDir <tmp>`, exit 0, and `<tmp>/src/package/{node,core}.{js,d.ts}` exist.
- [ ] **Step 2: Run them.** Run `node --import tsx --test src/package/node.test.ts src/package/exports.test.ts src/package/reach.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Write `exports.json` from the real export lists once the code is in. Check `npm run build:package` writes `dist/src/package/node.js`, then `node -e 'import("./dist/src/package/node.js").then(m => console.log(m.card("us/cards/chase/sapphire-reserve").state.name.en))'` (after `npm run build`) prints the card's name.
- [ ] **Step 4: Run** `npm run build && npm run build:package && node --import tsx --test src/package/*.test.ts`. Expected: PASS.
- [ ] **Step 5: Gate, then commit** `src/package/node.ts`, `node.test.ts`, `exports.json`, `exports.test.ts`, `reach.test.ts`, `tsconfig.build.json`, `package.json` and `.gitignore` with the message "Package: Node entry, compiled dist/, exports and files".

### Task 6: CLI

**Files:**
- Create:
  - `src/package/cli.ts`: the bin, a shebang plus a call to `runCli`, writing out and setting `process.exitCode`;
  - `src/package/cli/run.ts`: pure `runCli`;
  - `src/package/cli/args.ts`;
  - `src/package/cli/format.ts`;
  - `src/package/cli/history.ts`;
  - tests: `src/package/cli/run.test.ts`, `args.test.ts`, `history.test.ts`, `src/package/cli.test.ts` (child process).
- Modify:
  - `package.json`: `"bin": { "open-points": "dist/src/package/cli.js" }`;
  - `tsconfig.build.json`: add `src/package/cli.ts` to `files`;
  - `src/package/reach.test.ts`: include `cli.ts`;
  - `src/package/exports.json` if needed (the CLI exports nothing).

**Interfaces — produces:**
```ts
// src/package/cli/run.ts
export interface CliDeps { load(datasetPath: string | null): DatasetFile; today(): string; packageVersion: string }
export interface CliResult { stdout: string; stderr: string; code: 0 | 1 | 2 }
export function runCli(argv: string[], deps: CliDeps): CliResult;
// src/package/cli/history.ts
export function parseHistory(text: string): { entries: HistoryEntry[] } | { error: string }; // error names the entry (1-based) and field
// src/package/cli/args.ts
export interface CliArgs { command: string; positionals: string[]; flags: Record<string, string | true> }
export function parseCliArgs(argv: string[]): CliArgs | { usage: string };
```
`cli.ts` sets up the dependencies:
- `load(path)` returns `path ? JSON.parse(readFileSync(path)) as DatasetFile : bundledDataset()`;
- `today` is `localToday`;
- `packageVersion` comes from `packageRoot()`'s `package.json`.

**Commands, output and exits:** spec §5's table, with the shared flags `--as-of`, `--audience`, `--json`, `--dataset`, `--help` and `--version`.
- **Text output:**
  - **`card`, `program`, `entity`.**
    - The header lines are the name (from `list`/`entityName`), the id, `As of <date(asOf)> · <audience> applicants`, `Verified` or `Not verified`, and `Moved from <id>` when redirected.
    - Then the state flattened to one line per leaf, as `<json pointer>: <value>`:
      - `null` prints `unknown` and `"none"` prints `none`;
      - money objects (`{ amount, currency }`) print with `Intl.NumberFormat("en-US", { style: "currency", currency })` over `amount / 10 ** fractionDigits`;
      - a leaf whose pointer starts with any `uncertain` path gets ` (uncertain)`.
    - With `state: null`, it prints `Unknown on <date>: open-points has no recorded state for this date.` and exits 0.
  - **`routes`.** One line per route: `<names joined by " → " with each hop's ratio "(from:to)" or "(ratio unknown)">; book with <program name>`. With no routes, it prints `No routes found on <date>.`
  - **`award`.** `quoteRow(dataset, quote, asOf, {})` from `site/src/model/award-tool.ts`. It prints `program.name: price`, then each `detail` line, then `verified`, or `unverified chart` when a priced quote's `verified` is null, then `CHART_PRICE_LABEL`.
  - **`eligibility`.**
    - `Approval: <status>` and `Bonus: <status>` (`likely`, `blocked` or `uncertain`).
    - Each reason on its own line: `  - <rule name>: <summary>`, plus ` (until <date(until)>)` when there is one and ` [not verified]` when unverified.
    - When a verdict has no reasons and the status is `likely`, the line `  - No published rule we track blocks this`.
    - Then `RESULT_LABEL`.
  - **`search`.** `<id>  <kind>  <name>` per line.
  - **`changes`.** `<date(date)>  <name>: <text>` per line.
- **`--json`** prints `JSON.stringify(result, null, 2)` of the library return value. For `card`/`program`/`entity` that's the `Found` record.
- **Exits:**
  - **1 for an unknown id.** stderr gets `No entity "<id>".` plus up to 3 suggestions from `search(lastSegment(id))`, as `Did you mean: a, b, c?`. A bad history file is also 1.
  - **2 for usage.** stderr gets the problem, then `Run open-points --help for usage.`
  - **0 otherwise.** `--help` prints usage to stdout and exits 0. `--version` prints `open-points <packageVersion> (data <dataset version>)`.

- [ ] **Step 1: Write the failing tests.**
  - `args.test.ts`:
    - an unknown flag gives usage;
    - a missing positional gives usage;
    - `--as-of 2026-02-30` gives usage;
    - `--audience other` gives usage;
    - a flag value missing at the end of argv gives usage.
  - `history.test.ts`:
    - a valid file parses;
    - a non-array is an error;
    - entry 2's bad `opened` gives an error containing `entry 2` and `opened`;
    - `card` as an object passes;
    - a bad `bonus_received` names the field.
  - `run.test.ts`, with `deps.load` returning the smallWorld `DatasetFile` plus a redirect:
    - each command's text and `--json`;
    - exit codes 0, 1 and 2;
    - a redirected id prints `Moved from` (Review Focus 1);
    - a date before the initial state prints the unknown line with exit 0 (Review Focus 2);
    - an unknown id lists suggestions;
    - `--version`.
  - `cli.test.ts`, a child process: `node --import tsx src/package/cli.ts card us/cards/test-bank/test-card --dataset <tmp dataset.json> --json` exits 0 with the id in its output. With no args it exits 2. A smoke run against the real data through `--dataset <tmp from readDatasetFile(root)>` exits 0.
- [ ] **Step 2: Run them.** Run `node --import tsx --test src/package/cli/*.test.ts src/package/cli.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run them.** Run the same command, then `npm run build && npm run build:package && node dist/src/package/cli.js card us/cards/chase/sapphire-reserve | head -5` and `node dist/src/package/cli.js award <a real program id> JFK HND --cabin business --carrier NH`. Expected: tests pass. The card prints its name and fields; the award prints a price or a reason. Put both outputs in the report.
- [ ] **Step 5: Gate, then commit** `src/package/cli.ts`, `src/package/cli/`, `src/package/cli.test.ts`, `src/package/reach.test.ts`, `tsconfig.build.json` and `package.json` with the message "CLI: npx open-points card, program, entity, routes, award, eligibility, search, changes".

### Task 7: `check:package` and CI

**Files:**
- Create: `scripts/check-package.ts`, `scripts/package-check.ts` (pure: the file-list rules) and `scripts/package-check.test.ts`.
- Modify: `package.json` (script `"check:package": "tsx scripts/check-package.ts"`, and add `\"scripts/*.test.ts\"` to the `test` script's globs; today they cover `scripts/release/**` only, and no `scripts/*.test.ts` exists yet), `.github/workflows/validate.yml`.

**Interfaces — produces:**
```ts
// scripts/package-check.ts (pure)
export const REQUIRED: readonly string[];      // ["dist/src/package/node.js","dist/src/package/node.d.ts","dist/src/package/core.js","dist/src/package/core.d.ts","dist/src/package/cli.js","build/dataset.json","build/index.json","redirects.json","LICENSE","LICENSE-DATA","package.json"] plus at least one file under data/ and schema/
export const MAX_UNPACKED_BYTES = 30 * 1024 * 1024;
export function packageProblems(files: { path: string; size: number }[]): string[]; // missing required; forbidden paths (scripts/, pipelines/, site/, eval/, watch/, feeds/, .github/, any segment starting ".env", src/ outside dist/); total size over the cap with the 5 largest top-level folders
// scripts/check-package.ts — main(root): runs `npm pack --dry-run --json` in root → packageProblems; then `npm pack --pack-destination <tmp>` → `npm install --no-audit --no-fund --ignore-scripts <tgz>` in another tmp dir with a minimal package.json → runs:
//   node --input-type=module -e "import { card } from 'open-points'; …"       (prints the Sapphire Reserve's name)
//   node --input-type=module -e "import { createOpenPoints } from 'open-points/core'; import data from 'open-points/dataset.json' with { type: 'json' }; …"
//   ./node_modules/.bin/open-points card us/cards/chase/sapphire-reserve --json
// Each must exit 0 and print the expected id/name; any failure exits 1 naming the step and showing its output.
export function checkPackage(root: string): number;
```

- [ ] **Step 1: Write the failing tests.**
  - `scripts/package-check.test.ts`:
    - a complete list gives no problems;
    - missing `dist/src/package/cli.js` is named;
    - `scripts/release.ts` is forbidden;
    - `.env` is forbidden;
    - `dist/site/src/model/names.js` is allowed;
    - `site/src/model/names.ts` is forbidden;
    - over 30 MB gives a size problem listing folders.
- [ ] **Step 2: Run them.** Run `node --import tsx --test scripts/package-check.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement both files.** In `validate.yml`, after `npm run validate`, add `npm run build`, `npm run build:package` and `npm run check:package` (in that order, so the check never sees stale files).
- [ ] **Step 4: Run them.** Run `npm run build && npm run build:package && npm run check:package` locally. Expected: exit 0. It lists the tarball's file count and unpacked size and prints the three smoke outputs; put them in the report. Make sure `npm pack` honours `files` even though `dist/` and `build/` are git-ignored (it does, since `files` overrides ignores).
- [ ] **Step 5: Gate, then commit** `scripts/check-package.ts`, `scripts/package-check.ts`, `scripts/package-check.test.ts`, `package.json` and `.github/workflows/validate.yml` with the message "check:package: the tarball's files, size, and a real install, in CI".

### Task 8: Release integration and trusted publishing

**Files:**
- Modify:
  - `scripts/release/flow.ts`: `Prepared.worktree`; `FlowInput.npm`; the npm step in `finish`;
  - `scripts/release/effects.ts`: commands and effects;
  - `scripts/release/args.ts`: `--npm`;
  - `scripts/release.ts`: pass `npm`; write `package-files.txt` on a dry run;
  - `.github/workflows/release.yml`;
  - tests: `flow.test.ts`, `effects.test.ts`, `args.test.ts`.

**Interfaces — changes:**
```ts
// flow.ts
export interface Prepared { tag: string; version: string; notes: string; notesFile: string; files: string[]; worktree: string }
export interface Effects { /* existing … */ npmHasVersion(version: string): boolean; publishPackage(prepared: Prepared): void }
export interface FlowInput { /* existing … */ npm: boolean }
// args.ts
export interface ReleaseArgs { dryRun: boolean; trigger: Trigger; npm: boolean } // --npm sets npm: true; USAGE gains [--npm]
// effects.ts commands
buildPackage: (): Command => ["npm", ["run", "--silent", "build:package"]],
checkPackage: (): Command => ["npm", ["run", "--silent", "check:package"]],
addRelease: (): Command => ["git", ["add", "-f", "build/", "dist/", ...VERSION_FILES]],
npmView: (version: string): Command => ["npm", ["view", `open-points@${version}`, "version"]],
npmPublish: (): Command => ["npm", ["publish", "--access", "public"]],
npmPublishDryRun: (): Command => ["npm", ["publish", "--access", "public", "--dry-run", "--json"]],
```
**Behavior:**
- **`prepareRelease`.** The order in the release worktree is `setVersion`, then `build`, `buildPackage` and `checkPackage` (with `node_modules` still symlinked), then `rmSync(modules)`, `addRelease` (now with `dist/`) and the commit. `setVersion` moves first so `build/dataset.json`'s `version` and the packed version are the release's, not the previous one. A failure here happens before the tag, so `abandon` cleans up as today.
- **`prepareRetry`.** It returns `worktree` set to its tag worktree. `prepareRelease` returns the release dir.
- **`finish`.** After `ensureRelease` and before the changelog PR:
  - if `input.npm` is false, log `npm publishing is off (NPM_PUBLISH isn't on); skipped.`;
  - else if `fx.npmHasVersion(version)`, log `open-points@<version> is already on npm.`;
  - else `fx.publishPackage(prepared)`.

  A publish error goes through the existing "tagged and pushed, but a later step failed … retry" path.
- **`npmHasVersion`.** It runs `npmView`; output equal to the version means true. An error containing `E404` or `is not in this registry` means false; any other error throws.
- **`publishPackage`.** It runs `npmPublish` in `prepared.worktree`. In the dry run, `publishPackage` runs `npmPublishDryRun` for real in the worktree, writes the `files[].path` list to `release-dry-run/package-files.txt`, and adds `would run: npm publish --access public   # in the release worktree` to the plan. `npmHasVersion` in the dry run records `would run: npm view …` and returns false.
- **`release.yml`:**
  - add `id-token: write` to `permissions`;
  - add `registry-url: https://registry.npmjs.org` to setup-node;
  - after `npm ci`, add a step `if: vars.NPM_PUBLISH == 'on'` running `npm install -g npm@11.6.2`;
  - in the Release step's env, `NPM_PUBLISH: ${{ vars.NPM_PUBLISH }}`, and in the script, `if [ "$NPM_PUBLISH" = "on" ]; then args+=(--npm); fi`;
  - update the `retry` input description: "finish its Release, npm publish, changelog PR and site run".

- [ ] **Step 1: Write the failing tests** with the existing `Effects` fakes in `flow.test.ts`:
  - with `npm: false`, there's no `publishPackage` call and the "off" line is logged;
  - with `npm: true` and `npmHasVersion` true, there's no publish and the "already on npm" line is logged (Review Focus 5);
  - with `npm: true` and the version missing, `publishPackage` is called once, after `createRelease` and before `openChangelogPr`;
  - a `publishPackage` throw gives exit 1, the retry hint, and no `openChangelogPr`;
  - a retry with `npm: true` publishes when missing.

  In `effects.test.ts`, using the `runner` fake:
  - `prepareRelease` runs `setVersion` before `build:package` and `check:package`, and `addRelease` includes `dist/`;
  - `npmHasVersion` handles the 404 text and rethrows other errors;
  - `dryRunEffects.publishPackage` never runs `npm publish` without `--dry-run`.

  In `args.test.ts`, `--npm` parses.
- [ ] **Step 2: Run them.** Run `node --import tsx --test scripts/release/*.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement,** including the workflow edits.
- [ ] **Step 4: Run** `node --import tsx --test scripts/release/*.test.ts`. Expected: PASS. Then run the local dry run with `npm run release -- --dry-run --bump minor --npm`. Expected:
  - it plans `v0.2.0`;
  - `release-dry-run/plan.txt` shows `npm run build:package`, `npm run check:package`, `git add -f build/ dist/ …`, `would run: npm view open-points@0.2.0 version` and `would run: npm publish --access public`;
  - `release-dry-run/package-files.txt` lists `dist/src/package/node.js`.

  Put the plan's npm lines in the report.
- [ ] **Step 5: Gate, then commit** `scripts/release/`, `scripts/release.ts` and `.github/workflows/release.yml` with the message "Release: build and check the package before the tag, publish to npm when NPM_PUBLISH is on".

### Task 9: Docs and the first-publish runbook

**Files:**
- Modify:
  - `docs/releases.md`: an "npm package" section for consumers and the first-publish runbook for maintainers;
  - `IMPLEMENTATION_PLAN.md`: Stage 4 status, B built and waiting for v0.2.0;
  - the spec, only if a detail changed during the build.

`docs/releases.md` gets the following.
- **For consumers:**
  - `npm i open-points`;
  - the Node example (`import { card } from "open-points"`);
  - the core example (fetch `https://cdn.jsdelivr.net/npm/open-points@<version>/build/dataset.json`, then `createOpenPoints(data)`);
  - the CLI commands, one line each;
  - the types (`import type { CardState } from "open-points"`);
  - "`null` means unknown";
  - the export-list policy (0.x minor, 1.0+ major).
- **For maintainers:** spec §6.4's four steps, verbatim in substance:
  1. Run the workflow with `bump: minor`, as a dry run first, with `NPM_PUBLISH` unset.
  2. Run `git fetch --tags && git checkout v0.2.0 && npm login && npm publish --access public`, then `git checkout main`.
  3. Add the trusted publisher on npmjs.com (GitHub Actions, `momentmaker`, `open-points`, `release.yml`, no environment, allow direct `npm publish`). Do it on a Saturday or Sunday; it expires after 2 days without a publish.
  4. Set the repo variable `NPM_PUBLISH` to `on` (Settings → Secrets and variables → Actions → Variables).

  Also cover what a retry does now, and how to check a publish: `npm view open-points version` and the provenance badge on npmjs.com.

- [ ] Write the docs. Check every command, path, flag and export name in them against the code (`grep` each one). Gate, then commit `docs/releases.md` and `IMPLEMENTATION_PLAN.md` with the message "Docs: the npm package and its first publish".
