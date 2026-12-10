# open-points Releases Implementation Plan (Stage 4 A)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Versioned releases of open-points:
- `redirects.json` and its validation;
- `check-breaking`;
- the release version rules;
- a SQLite file and release notes;
- a release workflow that tags a commit carrying `build/` and publishes a GitHub Release (weekly automatic patches, plus manual minor and major releases);
- the Data page's Releases and CDN entries.

**Architecture:** The release logic is pure and tested, in `src/` (redirects, breaking changes, version decision) and `scripts/release/` (SQLite, notes). A thin runner, `scripts/release.ts`, does the git and GitHub steps and has a `--dry-run` mode that never tags or pushes. `.github/workflows/release.yml` calls it on a schedule and by hand. The site reads the latest tag at build time.

**Tech Stack:** TypeScript, node:test, `node:sqlite` (built in; Node ≥ 22.13), git, the `gh` CLI in Actions. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-10-open-points-releases-design.md`. Read it first; section numbers below refer to it.

## Global Constraints

- **Releases never alter data.** They package what's on `main`.
- **A failure before the tag push leaves no tag.** The job never pushes a branch, never force-pushes, and stops if the tag exists.
- **Semver per spec §2.** On 0.x a breaking change needs at least a minor bump; from 1.0 a major. A change `check-breaking` can't classify counts as breaking.
- **Weekly automatic patch** (owner decision, 2026-12-10): Monday 09:00 UTC, data-only changes, and only when `check-breaking` allows a patch. Anything else opens or updates one `release` issue instead.
- **Release notes** reuse the site's change wording (`site/src/model/changes.ts` and `listable.ts`). A note never words a change differently from op.iexj.com/changes.
- **`redirects.json`** starts as `{}`. An id moves only with its redirect in the same PR.
- **Boundaries:**
  - root-typechecked code never imports `astro` or `site/src/pages/**`;
  - root tests never import site-only packages (`src/site-import-boundary.test.ts` and `src/root-test-deps.test.ts` enforce both);
  - no new dependencies.
- American English. Pure functions take their inputs (dates, trees, events) as arguments, and are tested first with `node:test`.
- After every task: `npm test && npm run typecheck && npm run validate` pass. When the site is touched, also `npm run site:test && npm run site:build && npm run site:check && npm run site:smoke`.

## Calls this plan makes (for the owner's review)

1. **The site rebuild after a release is started by the release job** with `gh workflow run site.yml`, not by a `release: published` trigger. GitHub doesn't run other workflows for events created by the job's own token; `workflow_dispatch` is the exception.
2. **The changelog PR has no CI run.** It's opened by the job's token, so `validate.yml` doesn't run on it. It changes only `CHANGELOG.md` and `package.json`'s version, so that's acceptable. You merge it like any PR.
3. **One owner step before the first release:** in the repo settings, under Actions → General → Workflow permissions, turn on "Allow GitHub Actions to create and approve pull requests". Without it, the changelog PR step fails, after the tag and Release, which can be retried (spec §3).

## Review Focus

1. **A week where `data/` changed only by corrections** (events edited, no new listable event). The release goes out, and the notes say "Corrections to N entities", never an empty "What changed". (Task 5)
2. **A schema change on a weekly run.** No tag. The `release` issue is opened or updated with the report, never duplicated across weeks, and closed on the next successful release. (Tasks 3, 6)
3. **The job re-runs after a partial failure** (the tag pushed, then the Release or PR step failed). `retry: vX.Y.Z` finishes steps 8–9 without re-tagging. A plain re-run stops because the tag exists. (Task 6)
4. **An id removed with a redirect, an id removed without one, and a redirect chain or loop.** Respectively: non-breaking, breaking, and a validation error. (Tasks 1, 2)
5. **No tags yet.** `check-breaking` says "no previous release". The first release is `package.json`'s version. The site build works with `OP_RELEASE` unset (releases and CDN stay off). (Tasks 2, 3, 7)

---

### Task 1: redirects.json

**Files:**
- Create: `redirects.json` (`{}`), `src/redirects.ts` (+ test).
- Modify: `src/validate.ts`, to include redirect issues with the file `redirects.json`.

**Interfaces — produces:**
```ts
export type Redirects = Readonly<Record<string, string>>;
export function loadRedirects(root: string): Redirects;                 // reads <root>/redirects.json; throws with the file name on invalid JSON or non-string values
export function redirectIssues(redirects: Redirects, ids: ReadonlySet<string>): string[]; // target exists; old id not an entity; no chains (a target is never a key, which also rules out loops); ids follow the id rules (reuse kindOfId); keys sorted
export function resolveId(redirects: Redirects, id: string): string;  // target or id unchanged
```
- [ ] Write the tests first:
  - an empty file;
  - a valid redirect;
  - a target missing;
  - an old id still present;
  - a chain (a→b, b→c);
  - a loop (a→a);
  - an id that's not an entity id;
  - unsorted keys;
  - invalid JSON names the file;
  - `resolveId` both ways.
- [ ] Implement. Wire `redirectIssues` into `validate()` so `npm run validate` reports them.
- [ ] Gate, commit.

### Task 2: check-breaking

**Files:**
- Create: `src/breaking.ts` (+ test), `scripts/check-breaking.ts`.
- Modify: `package.json` (script `check-breaking`), `.github/workflows/validate.yml`. Check out with `fetch-depth: 0` and run `npm run check-breaking -- --summary` with output appended to `$GITHUB_STEP_SUMMARY`. It must never fail the job: the script exits 0 in `--summary` mode unless it crashes.

**Interfaces — produces:**
```ts
export type Bump = "none" | "patch" | "minor" | "major";
export interface Tree { schemas: Record<string, unknown>; ids: ReadonlySet<string>; redirects: Redirects; folders: Readonly<Record<string, string>>; dataFiles: ReadonlyMap<string, string> } // dataFiles: path → content hash
export interface BreakingChange { pointer: string; what: string; minimum: Bump }    // minimum already resolved for 0.x vs ≥1.0
export interface BreakingReport { previous: string | null; changes: BreakingChange[]; minimum: Bump }
export function compareTrees(before: Tree | null, after: Tree, previousVersion: string | null): BreakingReport; // before null → previous null, minimum "none", changes []
export function reportText(report: BreakingReport): string;                          // markdown
// scripts/check-breaking.ts: builds `after` from the working tree and `before` from the latest v* tag (git show <tag>:<path>, git ls-tree), prints reportText; flags --summary, --against <tag>
```
- Rules: every row of spec §4's table, each a test.
- Walk `properties`, `$defs`, `items`, `additionalProperties`, `oneOf`/`anyOf`, and `allOf` with `if`/`then`/`else`, keyed by JSON pointer. Resolve `$ref` into `common.schema.json`.
- Unknown keyword changes count as breaking, with a test.
- `folders` is `KIND_BY_FOLDER` as read from each tree's `src/kinds.ts`. A pure parser of the object literal is enough, and it throws if it can't parse.

- [ ] Write the tests first: one per table row, plus:
  - an unknown change;
  - an id removed with a valid redirect (non-breaking);
  - the 0.x versus ≥1.0 minimums;
  - no previous tree;
  - a data-only change → patch;
  - nothing changed → none.
- [ ] Implement. Run it locally against no tag ("no previous release").
- [ ] Wire `validate.yml`, gate, commit.

### Task 3: Version decision

**Files:**
- Create: `src/release-version.ts` (+ test).

**Interfaces — produces:**
```ts
export type Trigger = { kind: "weekly" } | { kind: "manual"; bump: "patch" | "minor" | "major" } | { kind: "retry"; tag: string };
export interface ReleaseInput { latestTag: string | null; packageVersion: string; dataChanged: boolean; schemaChanged: boolean; report: BreakingReport; trigger: Trigger }
export type ReleaseDecision =
  | { action: "release"; version: string; tag: string }
  | { action: "skip"; reason: string }
  | { action: "refuse"; reason: string; openIssue: boolean }   // openIssue true for weekly refusals
  | { action: "retry"; tag: string };
export function decideRelease(input: ReleaseInput): ReleaseDecision;
export function nextVersion(latest: string, bump: "patch" | "minor" | "major"): string;  // semver, "v" stripped
```
- **No tag:** the first release is `packageVersion` (a manual trigger is required; weekly with no tag is a refusal with reason "cut v0.1.0 by hand first").
- **Weekly:** skip when `!dataChanged`; refuse and open an issue when `schemaChanged` or `report.minimum` > patch; otherwise release the next patch.
- **Manual:** refuse when `report.minimum` > the bump.
- **Retry:** always `retry`.

- [ ] Tests first: every branch above, plus `nextVersion` for each bump and for 0.x/1.x. Implement, gate, commit.

### Task 4: SQLite file

**Files:**
- Create: `scripts/release/sqlite.ts` (+ `sqlite.test.ts`).

**Interfaces — produces:**
```ts
export function writeSqlite(path: string, dataset: Dataset, redirects: Redirects, meta: { version: string; dataDate: string; commit: string; builtAt: string; today: string }): { entities: number; events: number };
```
- Tables and indexes exactly as in spec §6.
- `entities.current` is the same JSON as `buildOutputs(dataset, today)`'s `current/<id>.json`; reuse `buildOutputs` rather than replaying again.
- Events come one row per timeline event, `seq` from 1, plus the `seq = 0` initial row. Non-timeline kinds (airports, taxonomy) get an entity row with `current` = their JSON and no events.
- Use `node:sqlite` `DatabaseSync`, in one transaction. Suppress nothing: if Node prints an experimental warning, say so in the report.

- [ ] Tests first: a fixture dataset round trip (counts, one entity's `current`, one event's `changes`), then the real dataset (entity count equals the build's `index.json` count, and one card's `current` equals `build/current`). Implement, gate, commit.

### Task 5: Release notes

**Files:**
- Create: `scripts/release/notes.ts` (+ `notes.test.ts`).

**Interfaces — produces:**
```ts
export interface NotesInput { version: string; date: string; previousDate: string | null; report: BreakingReport; changedEntityIds: string[] }
export function releaseNotes(dataset: Dataset, input: NotesInput): string;   // markdown
```
- **Contents:**
  - a header `## vX.Y.Z — <Mon D, YYYY>`;
  - a summary line: "Data only", or `reportText`'s change lines;
  - counts: entities added and events added, by kind;
  - "What changed": the site's listable change items effective after `previousDate` and up to `date`, newest first, each with its text from the site's change model and a link `https://op.iexj.com<path>`;
  - "Corrections to N entities" when entities changed but no listable item falls in the window.
- **Reuse:** the change items come from the same functions `/changes/` uses (read `site/src/model/changes.ts` and `listable.ts`). Root tests may import `site/src/model/**` (root-typechecked and boundary-tested).

- [ ] Tests first:
  - a fixture week with an offer change and a fee change (text equals the site's change text for the same event);
  - a corrections-only week;
  - the first release (`previousDate` null → "What changed" lists the last 30 days, with a line saying it's the first release).
- [ ] Implement, gate, commit.

### Task 6: Release runner and workflow

**Files:**
- Create: `scripts/release.ts`, `scripts/release/git.ts` (+ `git.test.ts` for the pure parts), `.github/workflows/release.yml`, `CHANGELOG.md` (a header and a one-line intro).
- Modify: `package.json` (script `release`), `.gitignore` (`release-dry-run/`).

**Interfaces — produces:**
```ts
// scripts/release/git.ts
export function latestTag(cwd: string): string | null;                    // git describe --tags --abbrev=0 --match 'v*', null when none
export function changedPaths(cwd: string, fromTag: string): string[];     // git diff --name-only <tag>..HEAD
export function classifyPaths(paths: string[]): { dataChanged: boolean; schemaChanged: boolean }; // pure, tested
export function treeAt(cwd: string, ref: string | null): Tree;             // ref null → working tree
```
**Runner** (`npm run release -- [--dry-run] [--bump patch|minor|major] [--weekly] [--retry vX.Y.Z]`), in spec §3's step order:
1. Gate.
2. `check-breaking`.
3. `decideRelease`.
4. On skip or refuse: print the reason. A weekly refusal opens or updates the `release` issue with `gh` (find it by the label and the exact title; never open a second one). Then exit 0.
5. On release:
   - build into the tree (`npm run build -- --today <date>`), and write the SQLite, tarball, `SHA256SUMS` and notes into a temp dir;
   - detach, set `package.json` version, `git add -f build/ package.json`, commit, tag (annotated, with the notes), `git push origin vX.Y.Z`;
   - `gh release create` with the notes and the files;
   - open the changelog PR: branch `changelog/vX.Y.Z` from `origin/main`, prepend the notes to `CHANGELOG.md`, set `package.json` version, push the branch, `gh pr create`;
   - close the `release` issue if it's open;
   - `gh workflow run site.yml`.
- **Retry:** only the `gh release create` (if missing), the PR (if missing) and the site run, for an existing tag.
- **`--dry-run`:** works in a temporary `git worktree` of HEAD, and writes everything to `release-dry-run/` (notes, files, the decision and what it would push). It never runs git push or `gh`.
- **Errors:** any error before the tag push removes the local tag and commit (the worktree is discarded) and exits 1. After the push, the error names the retry command.

**Workflow `release.yml`:**
- `on: schedule: cron "0 9 * * 1"` and `workflow_dispatch` with inputs `bump` (choice, default `patch`), `dry_run` (boolean, default true) and `retry` (string).
- `permissions: contents: write, pull-requests: write, issues: write, actions: write`. `concurrency: release`.
- Steps: checkout `fetch-depth: 0`, setup-node 22 (latest 22.x ≥ 22.13), `npm ci`, git identity `github-actions[bot]`, then `npm run release -- …` mapped from the trigger (schedule → `--weekly`).
- `GH_TOKEN: ${{ github.token }}`.

- [ ] Tests first for `classifyPaths` and for the runner's argument parsing (`parseReleaseArgs`).
- [ ] Implement.
- [ ] Run `npm run release -- --dry-run --bump patch` locally: with no tags, the dry run plans `v0.1.0`. Record the output and the file list in the report.
- [ ] Gate, commit.

### Task 7: Site — Releases and CDN go live

**Files:**
- `site/src/lib/distribution.ts` (+ test): channels take an optional release.
- `site/src/lib/data.ts`: reads `OP_RELEASE`.
- `site/src/pages/data/index.astro`.
- `site/src/lib/seo.ts` (`datasetJsonLd` gains `version` and a SQLite `DataDownload` when a release exists).
- `.github/workflows/site.yml`: a step that exports `OP_RELEASE` from `git describe --tags --abbrev=0 --match 'v*'`, empty when there's none. Checkout already has `fetch-depth: 0`; add `fetch-tags: true` if needed.
- `docs/site.md`.

**Interfaces — changes:**
```ts
export interface Release { tag: string; version: string }
export function channels(release: Release | null): readonly Channel[];  // releases → https://github.com/momentmaker/open-points/releases/tag/<tag>; cdn → https://cdn.jsdelivr.net/gh/momentmaker/open-points@<tag>/build/index.json; npm stays live:false; both live only with a release
```
- The Data page shows:
  - "Latest release: vX.Y.Z" with its link;
  - the jsDelivr pattern with the exact-tag example and the `@v0` floating form;
  - the caching note ("jsDelivr can take a few hours to pick up a new release under @v0; pin an exact version for reproducible results").
- Every existing test of `CHANNELS` moves to `channels(null)` and keeps passing.

- [ ] Tests first: `channels(null)` equals today's live set; `channels(release)` turns on releases and cdn with the right URLs; `datasetJsonLd` with and without a release. Implement, gate (site checks too), commit.

### Task 8: Docs and the first-release runbook

**Files:**
- Create: `docs/releases.md`.
- Modify: `IMPLEMENTATION_PLAN.md` (Stage 4 status: A in progress); spec §9 only if a detail changed.

`docs/releases.md`:
- **For consumers:**
  - what's in a release;
  - pinning (`@v0.1.0` versus `@v0`, git tags);
  - the SQLite tables;
  - the redirects policy;
  - semver for data.
- **For maintainers:**
  - the weekly job and the `release` issue;
  - cutting a minor or major release;
  - `--dry-run`;
  - retrying after a partial failure;
  - the owner settings step (Calls item 3);
  - the first-release runbook: run the workflow with `dry_run: true`, read the run summary, run with `dry_run: false` and `bump: patch` (which yields `v0.1.0`), then verify the jsDelivr URL and `SHA256SUMS`.

- [ ] Write the docs. Check every command and path in them against the code. Gate, commit.
