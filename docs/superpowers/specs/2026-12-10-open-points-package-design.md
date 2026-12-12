# open-points npm package

Date: 2026-12-10. Stage 4, part B (see `IMPLEMENTATION_PLAN.md`). Builds on the v1 design (`2026-11-29-open-points-v1-design.md` §6), which named the package, its library and its CLI, and on the releases spec (`2026-12-10-open-points-releases-design.md`), which built the tags, the release workflow and `redirects.json`. This spec fixes the details. The README rewrite is Stage 4 D.

## 1. Purpose

People who build with the data want to `npm i open-points` and ask questions in code or from a terminal, without cloning the repository or re-implementing replay, routes, award pricing and issuer rules. iexj, the dataset's main consumer today, vendors the whole repository as a git submodule and imports raw source files. The package should be able to replace that submodule, in Node and in a Cloudflare Worker. Moving iexj over happens later, in iexj's own work, not here.

**Owner decisions (2026-12-10):**
- The package serves outside developers and iexj (the API covers everything iexj's adapter imports today).
- Node, plus a browser-safe core that runs in browsers and Workers.
- Publishing uses npm trusted publishing from the release workflow, after one first publish by hand.
- The CLI covers the v1 commands plus the site's tools.
- The repository root is the package.

**Success:**
- `npm i open-points` installs v0.2.0 or later. Provenance starts with the first release the workflow publishes; v0.2.0 is published by hand and has none.
- `import { card } from "open-points"` answers in Node with no setup and no network.
- `import { createOpenPoints } from "open-points/core"` answers in a browser or Worker from `build/dataset.json`.
- `npx open-points card us/cards/chase/sapphire-reserve` prints the card offline.
- Every weekly release after that reaches npm on its own.

The dataset's rule carries over: a wrong answer is worse than "unknown". The package never fills a gap the data leaves.

## 2. Package shape

The repository root is the package. Root `package.json` (already named `open-points`, already at the release version) gains:

- **`files`:** `dist/`, `build/`, `data/`, `schema/`, `redirects.json`, `LICENSE`, `LICENSE-DATA`, `CHANGELOG.md`. npm always includes `README.md` and `package.json`, but npm 11 no longer adds `CHANGELOG.md` on its own, so `files` lists it. Nothing else ships.
- **`exports`:**
  - `"."`: `{ "types": "./dist/src/package/node.d.ts", "default": "./dist/src/package/node.js" }`
  - `"./core"`: `{ "types": "./dist/src/package/core.d.ts", "default": "./dist/src/package/core.js" }`
  - `"./dataset.json"`: `"./build/dataset.json"`
  - `"./package.json"`: `"./package.json"`
- **`bin`:** `{ "open-points": "dist/src/package/cli.js" }`.
- **No runtime `dependencies`.** The library needs none; everything in `devDependencies` stays out of installs.

**Compiling.** `tsconfig.build.json` compiles `src/package/*.ts` and every file they import to `dist/`, with declarations, keeping paths relative to the repository root (so `dist/src/…` and, for wording shared with the site, `dist/site/src/…`). `npm run build:package` runs it. `dist/` is git-ignored like `build/`. A test fails the build if anything `src/package/` reaches lies outside `src/` and `site/src/{model,lib}/`, or imports a package that isn't a dev-only type.

**`build/dataset.json`.** `npm run build` (the existing build) also writes one file holding the whole dataset: `{ "version", "today", "entities": { "<id>": <the file's JSON>, … }, "redirects": { … } }`, minified, ids sorted. It's what `open-points/core` loads, and jsDelivr serves it at `https://cdn.jsdelivr.net/npm/open-points@<version>/build/dataset.json` (and under `gh/…@v<version>`). A test checks that it round-trips: every file under `data/` appears once, unchanged.

## 3. Library API

### 3.1 Two entry points, one API

- **`open-points/core`** never imports a `node:` module, directly or through anything it reaches (the existing `browser-safe` test extends to it). It exports `createOpenPoints(dataset: DatasetFile): OpenPoints`, where `DatasetFile` is the shape of `build/dataset.json`. A caller fetches that file from jsDelivr or bundles it at build time.
- **`open-points`** (Node) exports the same members as an `OpenPoints` bound to the package's own data, parsed once from `build/dataset.json` next to it. Its bound functions (`card`, `program`, `entity`, `list`, `search`, `changes`, `awardPrice`, `eligibility`, `routes`, `asOf`) answer for today's local date on each call; `openPoints()` returns the bound view. It also exports `readDatasetFile(root)` (reads a checkout's `data/` folder, `redirects.json` and `package.json` version into a `DatasetFile`), `createOpenPoints`, and the existing `loadDataset(dataDir)` with its current signature.

Modules shared with the site that import `src/dataset.ts` (which uses `node:fs`) switch to `src/state.ts` for `stateOf`, `Dataset` and `Entity`, so the core stays free of `node:`.

### 3.2 `OpenPoints`

```ts
interface OpenPoints {
  readonly version: string;            // dataset version, from DatasetFile
  readonly asOfDate: string;           // YYYY-MM-DD this view answers for
  readonly audience: "new" | "existing";
  asOf(date: string, opts?: { audience?: "new" | "existing" }): OpenPoints;
  entity(id: string): Found<EntityState> | null;
  card(id: string): Found<CardState> | null;
  program(id: string): Found<ProgramState> | null;
  list(kind: ListableKind): Array<{ id: string; name: string }>;
  routes(fromProgram: string, toCarrier: string, opts?: { holding?: string[]; maxHops?: number }): Route[] | null;
  awardPrice(request: AwardRequest): AwardQuote | null;
  eligibility(card: string, history: HistoryEntry[]): Eligibility | null;
  search(text: string, opts?: { limit?: number }): Array<{ id: string; kind: Kind; name: string }>;
  changes(opts?: { since?: string; limit?: number }): ChangeItem[];
}

interface Found<S> {
  id: string;                          // the id after following redirects.json
  movedFrom?: string;                  // the id asked for, when it was redirected
  kind: Kind;
  state: S | null;                     // null: the entity exists but is unknown on this date
  uncertain: string[];                 // JSON Pointer paths inside an event's date window
  verified: boolean;
  asOf: string;
  audience: "new" | "existing";
}
```

- **Default date and audience.** A fresh `OpenPoints` answers for today's local date (`YYYY-MM-DD` from the runtime's clock) and for new applicants. `asOf(date, { audience })` returns a new view; the old one doesn't change. A date that isn't a real `YYYY-MM-DD` throws, naming the bad value.
- **Lookups.**
  - `null` means no such id, after following `redirects.json` with `resolveId`.
  - `state: null` means the entity exists but is unknown on that date (before its initial state is known, v1 §4.3).
  - `card()` or `program()` on an id of another kind throws, naming its real kind.
  - Non-timeline kinds (`categories`, `airports`, `transfer-bonus`) return their file's JSON as `state` with `uncertain: []`.
- **The tools** (`routes`, `awardPrice`, `eligibility`) are the existing functions in `src/routes.ts`, `src/awards.ts` and `src/rules.ts`, called with the view's dataset and date. Every id argument follows `redirects.json` first.
  - The tools answer `null` (unknown) when something they depend on has no recorded state on the view's date, rather than a confident wrong answer. `routes` depends on every program, transfer, carrier and alliance; `awardPrice` on the program, the carrier, the program's award chart (when it has one) and every alliance; `eligibility` on every rule, every issuer, the card asked about and each card id in the history. The CLI prints `Unknown on <date>: open-points has no record of <what> on this date.` and exits 0 (`--json` prints `null`).
  - `routes`, `awardPrice` and `eligibility` describe the program side and answer for new applicants whatever the view's audience.
- **`search`** reuses the site's alias index (`site/src/lib/palette.ts`, `site/src/model/search.ts`) over the entities that have pages; site-only results (tools) are left out. Matching is on the normalized query: exact names, ids and codes first, then names and ids that start with it, then ones that contain it. Results are ids with kinds and English names, at most `limit` (default 10).
- **`changes`** lists dated changes that have happened by the view's date, newest first, in the site's wording (`site/src/model/listable.ts`), as `{ date, id, name, kind, audience, text, url }`, where `url` is the entity's op.iexj.com page (which lists the sources). `since` must be a real date.
- `list()` covers kinds with names; `categories`, `airports` and `transfer-bonus` have none, so `list()` throws for them (use `entity(id)`).
- **Replay errors.** The shipped data is validated, so replay errors shouldn't happen. If one does, the call throws with the entity id and the error, rather than return a state that might be wrong.

### 3.3 Low-level exports for iexj

`open-points/core` also exports, under the names iexj imports today: `stateOf`, `replay`, `asOf` (the timeline version), `isVerified`, `toWindow`, `airportIndex`, `awardPrice`, `routes`, `canBook`, `convert`, `eligibility`, `resolveId`, and their types (`Dataset`, `Entity`, `Audience`, `Source`, `Timeline`, `TimelineEvent`, `Change`, `AwardQuote`, `AwardRequest`, `Cabin`, `Level`, `Points`, `Route`, `Hop`, `HistoryEntry`, `Eligibility`). They keep their current signatures. They're on `core` only, so the timeline `asOf` never collides with `OpenPoints.asOf`. `open-points` (Node) adds `loadDataset` and `readDatasetFile`.

### 3.4 API guard

A test lists the exported names of both entry points and compares them with a committed list (`src/package/exports.json`). Removing or renaming an export fails the test until the list is updated on purpose. In 0.x that change ships in a minor release; from 1.0 it needs a major, and `docs/releases.md` says so.

## 4. Generated types

- `npm run types` reads `schema/v0/*.schema.json` with `json-schema-to-typescript` (dev dependency) and writes `src/types/schema.ts`: one committed file, one exported type per schema: the states (`CardState`, `ProgramState`, `IssuerState`, `TransferState`, `CarrierState`, `AllianceState`, `RuleState`, `AwardChartState`, `HotelChartState`), the per-kind files (`CardTimeline`, `ProgramTimeline`, `IssuerTimeline`, `TransferTimeline`, `CarrierTimeline`, `AllianceTimeline`, `RuleTimeline`, `AwardChartTimeline`, `HotelChartTimeline`), the generic `TimelineFile` (named so it never collides with the library's `Timeline`), and `TransferBonus`, `Categories`, `Airports`, with `common.schema.json`'s definitions (`Money`, date forms and the rest) written once.
- **Kept in step.** A test regenerates the file in memory and compares it with the committed one. A schema change without `npm run types` fails CI.
- **Looser, never stricter.** The generator ignores `if`/`then`/`else` (14 uses), so those spots come out a little wider than the schema. Valid data always type-checks. A test compiles a fixture that assigns real replayed states of every timeline kind to these types.
- **Unknown stays visible.** A field the schema allows to be unknown is `T | null`; a field that can be known-absent also allows `"none"`.
- **Use.** `card()` returns `Found<CardState>`, `program()` `Found<ProgramState>`, and `entity()` a union over kinds. `src/types/schema.ts` is exported from both entry points.
- **Versioning.** Types change only when a schema changes, and `check-breaking` already sets the bump for that.

## 5. CLI

`npx open-points <command> [flags]`. It never touches the network.

| Command | Prints |
|---|---|
| `card <id>`, `program <id>`, `entity <id>` | The state on the date, with "unknown" for `null`, "none" for known-absent, an "uncertain" mark on fields inside a date window, whether it's verified, and "moved from <id>" after a redirect |
| `routes <from-program> <to-carrier> [--holding <card>,…] [--max-hops <n>]` | Each path, its ratios and the program it books with |
| `award <program> <from> <to> --cabin <economy\|premium\|business\|first> --carrier <XX> [--via <AAA>,…] [--date YYYY-MM-DD]` | The chart price, a range, or "no chart price", with the chart's notes and the "unverified chart" tag where it applies |
| `eligibility <card> --history <file.json>` | Approval and bonus verdicts (`likely`, `blocked`, `uncertain`) with each rule's reason and date |
| `search <text> [--limit <n>]` | Ids, kinds and names |
| `changes [--since YYYY-MM-DD] [--limit <n>]` | Recent changes in the site's wording |

- **Shared flags:** `--as-of YYYY-MM-DD`, `--audience new|existing`, `--json` (prints the library's return value as JSON, for scripts), `--dataset <file.json>` (answer from that `dataset.json` instead of the bundled one, such as a newer copy from jsDelivr), `--help`, `--version` (the package version and the dataset version).
- **History file:** a JSON array of the library's `HistoryEntry` (`card`, `opened`, `closed`, `bonus_received`, `authorized_user`). The CLI validates it and names the first bad entry and field.
- **Wording.** Human output uses the site's wording modules (`site/src/model/`, `site/src/lib/format.ts`, `labels.ts`), so the CLI never contradicts the site. Dates print as `Dec 10, 2026`; points and money as the site prints them.
- **Exit codes:** `0` answered (even when the answer is "unknown"); `1` not found or a bad input file (an unknown id lists up to 3 close ids from `search`; a bad history file names the entry and field); `2` usage (an unknown command or flag, a missing argument, or a bad flag value such as `--as-of 2026-02-30`). Errors go to stderr in plain sentences.

## 6. Publishing

### 6.1 The release commit

The release job (`scripts/release/flow.ts`) already force-adds `build/` to the tag commit. It now also runs `npm run build:package` and force-adds `dist/`. `build/dataset.json` comes with `build/`. So the tag holds exactly what the npm tarball holds, and a git dependency on the tag works.

### 6.2 The publish step

- In `release.yml`, after the tag push and the GitHub Release: a step that runs only when the repository variable `NPM_PUBLISH` is `on`.
- The job gets `permissions: id-token: write`. The job stays on Node 22 (22.14 or newer) and, when `NPM_PUBLISH` is on, installs `npm@11.6.2` (trusted publishing needs npm 11.5.1 or newer). It runs `npm run check:package` in the release worktree before the tag, then `npm publish --access public` there after the GitHub Release. A tag whose worktree has no package build (v0.1.0) is skipped with "<tag> predates the npm package; not published." Provenance is attached automatically.
- **Idempotent.** It first runs `npm view open-points@<version> version`. If that version exists, it logs "open-points@<version> is already on npm." and skips. So the existing `retry` input covers a failed publish.
- **Failure.** A failed publish fails the job and names the retry command: the release workflow with `retry: vX.Y.Z`, because trusted publishing works only there (a local `--retry` skips npm). It never undoes the tag or the GitHub Release, which stay valid on GitHub and jsDelivr. The next weekly release checks only the GitHub Release, so a failed publish doesn't block it; retry before the next Monday, or a later retry may move npm's `latest` tag backwards.
- **Dry run.** With `--npm` (`NPM_PUBLISH` on), `--dry-run` runs `npm publish --dry-run` from the temporary worktree and writes the file list to `release-dry-run/package-files.txt`. Without `--npm`, a dry run does neither.
- **`package.json` check.** `repository.url` stays `git+https://github.com/momentmaker/open-points.git`; trusted publishing needs it to match the repository exactly. A test pins it.

### 6.3 Checks on the package

`scripts/check-package.ts` (`npm run check:package`) runs in `validate.yml` on every PR and in the release before publishing:

- **Contents.** `npm pack --dry-run --json` must include `dist/src/package/{node,core,cli}.js` and their `.d.ts`, `build/dataset.json`, `build/index.json`, `feeds/changes.json`, `data/`, `schema/`, `redirects.json`, `LICENSE`, `LICENSE-DATA`, `CHANGELOG.md`, and nothing under `scripts/`, `pipelines/`, `site/` (outside `dist/site/`), `eval/`, `watch/`, anything else under `feeds/`, `.github/`, or any `.env*` file.
  > **Changed 2026-12-12:** the package ships `feeds/changes.json`, because iexj's change list (with each change's verified mark) reads it now that iexj installs the package instead of a submodule. The Atom feed stays out.
- **Size.** Under 30 MB unpacked; it fails with the size and the largest folders.
- **A real install.** It packs the tarball, installs it in a temporary folder, and runs `node -e 'import("open-points")…'` (one card lookup), the same through `open-points/core` with the shipped `dataset.json`, and `npx open-points card us/cards/chase/sapphire-reserve --json`.
- In a PR, `dist/` and `build/` are built first; the check never runs against stale files.

### 6.4 The first publish (owner, by hand)

v0.1.0's tag has no `dist/` and no `exports`, so v0.2.0 is the first npm version, a minor bump cut by hand because it adds the library and `build/dataset.json`. A weekly release between the merge and step 1 cuts v0.1.x with the package but doesn't publish it. In `docs/releases.md`:

1. With `NPM_PUBLISH` unset, run the release workflow with `bump: minor` (dry run first). It cuts v0.2.0 as usual.
2. On your machine, from a clean worktree of the tag (a working checkout keeps ignored `build/` and `dist/` files that would ship): `git fetch --tags && git worktree add /tmp/op-v0.2.0 v0.2.0 && cd /tmp/op-v0.2.0 && npm publish --dry-run` (read the file list), then `npm login` if needed and `npm publish --access public`, then `cd - && git worktree remove /tmp/op-v0.2.0`.
3. On npmjs.com, in the package's settings, add a trusted publisher: GitHub Actions, `momentmaker`, `open-points`, workflow `release.yml`, no environment, and allow direct `npm publish`. A new trusted publisher expires unless a publish goes through it within 2 days, so do this on a Saturday or Sunday, before Monday's weekly release. If that week has no release, delete the setting and add it again before the next one.
4. Set the repository variable `NPM_PUBLISH` to `on`.

## 7. Testing

- Library tests (`node:test`, written first, against small fixture datasets): the three lookup outcomes; `movedFrom` after a redirect; the wrong-kind error; `asOf` returning a new view; the date check; each tool with redirected ids; each tool answering `null` when something it depends on has no state on the date; `search` ranking; `changes` with `since`.
- Core vs Node: the same answers from `createOpenPoints(dataset.json)` and from the Node entry over the real data.
- `browser-safe` covers everything `open-points/core` reaches.
- `dataset.json` round-trip.
- Generated types: freshness and the real-data fixture.
- Export list guard.
- CLI: each command as a child process against a fixture, text and `--json`, exit codes 0, 1 and 2; one smoke test against the real data.
- `check:package` in CI and in the release dry run.
- Release flow tests (existing `Effects` fakes): `dist/` force-added; publish skipped when `NPM_PUBLISH` is off; skipped when the version is already on npm; a publish failure fails the job without touching the tag.

## 8. Not in this spec

- Moving iexj onto the package (iexj's own work, after v0.2.0 is on npm).
- The README rewrite (Stage 4 D). This spec adds only the first-publish steps and a short "npm package" section to `docs/releases.md`. The site's Data page doesn't mention npm until v0.2.0 is actually on npm; that line comes with D.
- An MCP server, a `wallet.json` format and other v1 §10 items.
- Library API changes detected automatically by `check-breaking`; the export list guard is the check for now.
