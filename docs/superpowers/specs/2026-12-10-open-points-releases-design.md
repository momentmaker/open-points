# open-points releases

Date: 2026-12-10. Stage 4, part A (see `IMPLEMENTATION_PLAN.md`). Builds on the v1 design (`2026-11-29-open-points-v1-design.md` §3, §4.7, §6), which already chose semver, tag-only build commits, a SQLite asset and `redirects.json`. This spec fixes the details. npm publishing is Stage 4 B; the README rewrite is Stage 4 D.

## 1. Purpose

People who use the data rather than the site need a stable, versioned copy they can pin to, by git tag, by jsDelivr URL and later by npm version. Today the repository has no tags, no releases, no `CHANGELOG.md`, no `redirects.json` and no `check-breaking`. `scripts/build.ts` writes a git-ignored `build/` (current state, index, graph).

**Success:**
- `v0.1.0` is tagged and published as a GitHub Release.
- `https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/build/index.json` serves it.
- After that, a patch release goes out on its own every week that `data/` changed.
- A release that would break consumers can't go out at too small a version.

The dataset's rule carries over: a wrong answer is worse than "unknown". Releases never alter data. They package what's on `main`.

## 2. Versions

- **Semver, as v1 §4.7 says:**
  - MAJOR: removing or renaming a field; changing a field's type, unit or meaning; changing the id or path rules.
  - MINOR: a new optional field, a new entity kind, a new country.
  - PATCH: data only.
- **0.x:** a breaking change needs at least a minor bump. From 1.0.0 it needs a major.
- **The first release is `v0.1.0`**, the version already in `package.json`. It's cut by hand. Until it exists, the weekly run only logs "No release yet; cut v<version> by hand first." and opens no issue.
- **Weekly patch (owner decision, 2026-12-10; moved from Mondays to Saturdays on 2026-12-12).** Every Saturday at 09:00 UTC, the release workflow compares `main` with the latest tag:
  - **No change under `data/` or `redirects.json`:** skip, with a line in the run summary.
  - **`data/` changed and nothing under `schema/` did, and `check-breaking` (§4) allows a patch:** release the next patch automatically.
  - **`schema/` changed, or `check-breaking` needs more than a patch:** don't release. Open or update one GitHub issue, labeled `release`, titled "Release needs a minor or major bump", with the `check-breaking` report. The issue closes itself on the next successful release.
- **Manual releases:** `workflow_dispatch` takes `bump` (`patch` | `minor` | `major`). The job refuses if `check-breaking` needs more than the chosen bump, or if nothing a release ships changed since `<tag>^` (any path outside `.github/`, `docs/`, `site/` and `*.md` counts, except a version-only change to `package.json` or `package-lock.json`). Any release that isn't a retry, weekly or manual, also refuses (exit 1) while the latest tag's GitHub Release is missing or a draft, and names the retry for that tag. When no tag exists yet, the first release uses `package.json`'s version as is.
- **Versions on `main`.** The tagged commit's `package.json` carries the release version. `main`'s `package.json` is updated by the changelog PR (§5), so it always shows the last release.

## 3. Release commits and tags

The tagged tree is `main` plus the built files. Tags point at commits that aren't on `main`, as v1 §3 says (`build/` exists only in tagged release commits).

The release job:
1. Checks out `main` at the commit being released, with full history and tags.
2. Runs the gate: `npm ci`, `npm test`, `npm run typecheck`, `npm run validate`.
3. Runs `check-breaking` against the latest tag (§4) and decides the version (§2).
4. Runs `npm run build -- --today <release date>`, the existing build: `build/current/…`, `build/index.json`, `build/graph.json`. `feeds/` is already committed.
5. Builds the release files (§6) into a temporary folder, outside the tree.
6. Detaches HEAD, sets `package.json` `version`, force-adds `build/` (it's git-ignored), and commits `release vX.Y.Z` as `github-actions[bot]`.
7. Tags `vX.Y.Z` (annotated, with the release notes) and pushes **only the tag**. It never pushes a branch and never force-pushes.
8. Creates the GitHub Release for the tag, with the notes (§5) and the files (§6).
9. Opens the changelog PR (§5).

**Safety:**
- Any failure before step 7 leaves no tag.
- If the tag already exists, the job stops.
- Steps 8 and 9 can be re-run by hand for an existing tag (`workflow_dispatch` with `retry: vX.Y.Z`) without re-tagging.
- `concurrency: release` keeps two runs from overlapping.
- The job needs `contents: write`, for tags and releases, and `pull-requests: write`, for the changelog PR. It also needs `issues: write`, for the §2 issue.

**jsDelivr:**
- `@v0` resolves to the newest `v0.*` tag, and `@v0.1.0` pins one release.
- Docs tell consumers to pin an exact version for reproducible results and use `@v0` to follow updates.
- jsDelivr may cache a floating `@v0` for several hours. The Data page says so.

## 4. check-breaking

`scripts/check-breaking.ts`, with pure logic in `src/breaking.ts`, tested. It compares two trees, the latest tag and the working tree, and reports changes, each with a minimum bump.

| Change | Minimum bump (0.x / ≥1.0) |
|---|---|
| An entity id removed, without a `redirects.json` entry pointing it to an existing id | minor / major |
| A schema file removed, or a property removed from a schema | minor / major |
| A property added to `required` | minor / major |
| A type narrowed: an `anyOf`/`oneOf` member removed, an `enum` value removed, a `const` changed, `null` no longer allowed, a `minimum` raised or a `maximum` lowered, a `pattern` changed | minor / major |
| `additionalProperties` changed from allowed to `false` | minor / major |
| An entity folder removed or renamed in `src/kinds.ts` (`KIND_BY_FOLDER`), or an id/path rule changed | minor / major |
| A new schema file, a new optional property, a widened type, a new entity folder or a new country folder | minor / minor |
| Only files under `data/` changed (entities added, events added or edited) | patch / patch |
| Nothing changed | none |

- The comparison walks each schema's `properties`, `$defs`, `items`, `additionalProperties`, `oneOf`/`anyOf` and `allOf` `if`/`then`/`else`, keyed by JSON pointer. It resolves `$ref` into `common.schema.json`.
- A change it can't classify counts as breaking. It never guesses "compatible".
- The report lists every change with its pointer, what changed and the minimum bump, followed by the overall minimum.
- **On every PR**, `validate.yml` runs `check-breaking` against the latest tag and writes the report to the job summary. It never fails a PR, because a breaking change can be fine with the right release. It's a warning, not a gate.
- **In the release job**, it's a gate (§2).
- Before the first tag exists, it reports "no previous release" and allows any bump.

## 5. Release notes and CHANGELOG

- **Notes for `vX.Y.Z`:**
  - a header with the version and date;
  - the `check-breaking` summary: "Data only", or each format change;
  - counts (entities added, changed and moved; changes, by kind);
  - "Moved ids", when there are any: each id moved with its redirect (old id → new id) and each other `redirects.json` change. A moved id is never counted as added or changed;
  - "What changed": every listable change event effective since the previous tag's release date, newest first, in the same words as op.iexj.com/changes. Reuse the site's change model (`site/src/model/changes.ts`, `listable.ts`) so a release note can't word a change differently from the site.
  - Each item links its entity page on op.iexj.com.
  - An empty week can't happen, because there's no release without a change under `data/`. A data change with no listable event (a correction) is summarized as "Corrections to N entities".
- **`CHANGELOG.md`.** The release job opens a PR, from branch `changelog/vX.Y.Z`, that prepends the same notes to `CHANGELOG.md` and sets `main`'s `package.json` `version` to the release. The owner merges it like any other PR. The release itself doesn't wait for this PR.

## 6. Release files

Attached to each GitHub Release, built in the job, never committed:
- **`open-points.sqlite`,** built with Node's built-in `node:sqlite` (no new dependency; the job uses Node ≥ 22.13). Tables:
  - `meta(key TEXT PRIMARY KEY, value TEXT)`: `version`, `data_date`, `commit`, `built_at`, `license` (ODbL-1.0).
  - `entities(id TEXT PRIMARY KEY, kind TEXT, country TEXT, name TEXT, status TEXT, path TEXT, current TEXT)`. `current` is the replayed state as of the release date for new applicants (the same as `build/current/<id>.json`), as JSON text.
  - `events(entity_id TEXT, seq INTEGER, effective TEXT, audience TEXT, changes TEXT, sources TEXT, PRIMARY KEY(entity_id, seq))`. One row per timeline event, plus a `seq = 0` row for the initial state; `changes` and `sources` are JSON text, and `effective` is the event's date spec as written.
  - `redirects(old_id TEXT PRIMARY KEY, new_id TEXT)`.
  - Indexes on `entities(kind)`, `entities(country)` and `events(effective)`.
  - A test round-trips the real dataset: entity count, event count and one entity's `current` equal `build/current`.
- **`open-points-build.tar.gz`:** `build/` and `feeds/`.
- **`SHA256SUMS`:** checksums of the two files above.

## 7. redirects.json

- **Location and contents:** at the repository root, `{ "<old id>": "<new id>" }`, sorted by key, and empty (`{}`) today.
- **Validation** (in `npm run validate`, with tests):
  - every target is an existing entity id;
  - no old id still exists as an entity;
  - no chains: a target is never itself a key;
  - ids follow the id rules.
- **Library:** `src/redirects.ts` exports `loadRedirects(root)` and `resolveId(redirects, id)`, which returns the target or the id unchanged. Stage 4 B wires it into the package's public lookups. The site and the release job don't follow redirects; they only package them.
- **Policy:** an id ever moves only together with a `redirects.json` entry in the same PR. `check-breaking` treats a removed id with a valid redirect as non-breaking.

## 8. Site

- `site.yml` checks out with tags (`fetch-depth: 0`) and passes the latest release tag to the build as `OP_RELEASE`, read with `git tag --list 'v*' --sort=-v:refname` (release tags sit on commits outside `main`, which `git describe` can't reach) and left unset when there's no tag.
- The Data page's `releases` and `cdn` channels go live when `OP_RELEASE` is set:
  - **Releases:** "Latest: vX.Y.Z", linking the GitHub Release.
  - **CDN:** the jsDelivr pattern `https://cdn.jsdelivr.net/gh/momentmaker/open-points@vX.Y.Z/<path>`, with an example (`build/index.json`), plus the `@v0` floating form and its caching note.
- `npm` stays off until Stage 4 B.
- The Dataset JSON-LD gains `version` and a `DataDownload` for the SQLite file when a release exists.
- The release job starts a site rebuild with `gh workflow run site.yml --ref main`, so the Data page shows the new version. A `release: published` trigger would not work: GitHub doesn't start other workflows for events made with the job's own token, and `workflow_dispatch` is the exception.

## 9. Testing

- **Unit tests (node:test, written first):**
  - `src/breaking.ts`: every row of the §4 table, plus an unknown change counted as breaking, `$ref` into common, and if/then/else;
  - the version decision of §2: weekly skip, weekly patch, weekly refusal, manual bump too small, first release;
  - redirect validation;
  - release-notes building: a known week of events, a corrections-only week;
  - the SQLite builder: the real-dataset round trip.
- **Dry run:** `npm run release -- --dry-run --bump <bump>` does steps 2–6 and the notes in a temporary worktree. It prints the check-breaking report and the decision, writes the notes and the files to `release-dry-run/` (git-ignored; the notes are `release-dry-run/notes.md`, and the workflow also puts them in the step summary), and tags and pushes nothing. The workflow's first run is a dry run by hand.
- **First release:** the owner runs `workflow_dispatch` for `v0.1.0`. Afterwards, the jsDelivr URL serves `build/index.json`, and the Release has the three files with matching checksums.

## 10. Not in this spec

- npm package, CLI, generated types, and redirects in public lookups: Stage 4 B.
- The README rewrite: Stage 4 D.
- Quarterly "State of Points" editions: after 1.0.0.
- Signing releases (sigstore or GPG): later, if consumers ask.
