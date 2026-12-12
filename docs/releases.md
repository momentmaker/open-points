# Releases

open-points publishes versioned releases of the dataset. A release is a git tag, a GitHub Release with three files, and an entry in `CHANGELOG.md`. The design is in `docs/superpowers/specs/2026-12-10-open-points-releases-design.md`.

The first part is for people who use the data. The second is for the maintainer who runs the releases.

## For consumers

### What's in a release

A tag `vX.Y.Z` points at a release commit. It is `main` at the time of the release plus the built files: `build/` (current state of every entity, `index.json`, `graph.json`) is added to the commit even though `main` ignores it, and `package.json` carries the release version. The tag is annotated, and its message is the release notes. Release commits are not on `main`, so `build/` exists only at tags. `feeds/` is on `main` and at every tag.

The GitHub Release for a tag, titled with the tag, has three files:

| File | What it is |
|---|---|
| `open-points.sqlite` | The dataset as a SQLite database (tables below). |
| `open-points-build.tar.gz` | The `build/` and `feeds/` folders. |
| `SHA256SUMS` | SHA-256 checksums of the first two files. |

To check a download, put the three files in one folder and run `shasum -a 256 -c SHA256SUMS` (macOS) or `sha256sum -c SHA256SUMS` (Linux). It checks the two files and ignores the sums file itself.

The Release's notes list the release's version and date, whether it is data only or has format changes, counts, and every change that took effect since the previous release, each linked to its page on op.iexj.com. They are also the tag's message and the newest entry in `CHANGELOG.md`.

The counts are entities added, changed and moved since the previous release. A **Moved ids** section, present only when there is something to list, gives each id that moved (`` `old id` → `new id` ``) and each other change to `redirects.json`: a new redirect, a redirect whose target changed, a redirect removed. A moved id counts as moved, never as added or changed.

### Pinning

You can pin the data three ways:

- **A git tag.** Clone or download the repository at `vX.Y.Z`. This is exact and permanent.
- **jsDelivr, exact:** `https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0.1.0/build/index.json`. Any file at the tag works, such as `build/current/<id>.json`. An exact version never changes, so use it when you need reproducible results.
- **jsDelivr, floating:** `https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/build/index.json`. `@v0` follows the newest `v0.*` tag. jsDelivr can take a few hours to pick up a new release under a floating version, so a new release may not show at once. The Data page at op.iexj.com/data/ lists the latest release and these links.

`@main` has no `build/` folder, because only tags carry it.

The npm package (`open-points`) carries the same data. See "The npm package" below.

### The npm package

```
npm i open-points
```

It needs Node 22.13 or newer. The package is built from the release tag, so version `X.Y.Z` of the package holds the data of release `vX.Y.Z`. The first npm version is 0.2.1. v0.1.0 has no package, and 0.2.0 was published and then withdrawn (see "The first npm publish").

**In Node.** The functions answer from the bundled data, for today's local date and for new applicants:

```js
import { card, awardPrice, asOf } from "open-points";

const found = card("us/cards/chase/sapphire-reserve");
console.log(found?.state?.annual_fee);
const lastYear = asOf("2025-12-10").card("us/cards/chase/sapphire-reserve");
```

Other exports are `program`, `entity`, `list`, `search`, `changes`, `routes`, `eligibility`, `awardPrice`, `asOf` and `openPoints()` (the same view as an object). `loadDataset` and `readDatasetFile` read a checkout's `data/` folder.

**In a browser or a Worker.** `open-points/core` imports no `node:` module. Fetch the dataset and build a view:

```js
import { createOpenPoints } from "open-points/core";

const response = await fetch("https://cdn.jsdelivr.net/npm/open-points@0.2.1/build/dataset.json");
const op = createOpenPoints(await response.json());
op.card("us/cards/chase/sapphire-reserve");
```

Pin the version in the URL. The same file ships in the package as `open-points/dataset.json`.

**What the lookups return.**

- `card`, `program` and `entity` return `null` for an id that doesn't exist (ids follow `redirects.json`; `movedFrom` names the id you asked for). Otherwise they return `{ id, kind, state, uncertain, verified, asOf, audience }`.
- **`null` means unknown.** `state: null` means the entity exists but isn't known on that date. A field that is `null` inside a state means the data doesn't know it. A field that is known to be absent is `"none"`.
- `card()` on an id of another kind throws, naming the real kind.
- `list(kind)` returns `{ id, name }` for kinds with names. It throws for `categories`, `airports` and `transfer-bonus`; use `entity(id)` for those.
- `asOf(date, { audience })` returns a new view and leaves the old one alone.
- `routes`, `awardPrice` and `eligibility` return `null` (unknown) when something they depend on has no recorded state on the view's date, rather than answer as if it didn't exist. Programs, transfers, airlines, alliances, issuers and issuer rules are recorded from late 2026 (cards and award charts go back further), so for an earlier date these return `null`, and the CLI prints `Unknown on <date>: open-points has no record of … on this date.`
- `routes`, `awardPrice` and `eligibility` describe the program side and answer for new applicants, whatever the view's audience.

**CLI.** `npx open-points <command>` never touches the network. Every command takes `--as-of YYYY-MM-DD`, `--audience new|existing`, `--json`, `--dataset <file.json>` (answer from a newer `dataset.json`), `--help` and `--version`. Exit code 0 means answered (even "unknown"), 1 means not found or a bad input file, 2 means usage.

- `card <id>`, `program <id>`, `entity <id>`: a state on a date.
- `routes <from-program> <to-carrier> [--holding <card>,...] [--max-hops <n>]`: transfer paths to a program that books the airline.
- `award <program> <from> <to> --cabin <economy|premium|business|first> --carrier <XX> [--via <AAA>,...] [--date YYYY-MM-DD]`: the chart price for one itinerary.
- `eligibility <card> --history <file.json>`: approval and bonus verdicts.
- `search <text> [--limit <n>]`: ids, kinds and names.
- `changes [--since YYYY-MM-DD] [--limit <n>]`: recent changes, one `<date>  <text>` line each.

`--carrier` and the `<to-carrier>` argument take an airline code such as `NH`. The code is matched across each carrier's whole history; a code that two carriers share is refused.

**Types.** The package ships types generated from the schemas:

```ts
import type { CardState, Found } from "open-points";
```

The names are `<Kind>State` (`CardState`, `ProgramState`, ...), `<Kind>Timeline`, `TimelineFile`, `PartialDate`, `TransferBonus`, `Categories` and `AirportCodes`. They are a little wider than the schemas, so valid data always type-checks. `npm run types` regenerates `src/types/schema.ts`.

**Export-list policy.** A test compares each entry point's exported names with `src/package/exports.json`. Removing or renaming an export is a breaking change: a minor bump while the version is 0.x, a major bump from 1.0.0. Adding one is a minor bump.

### The SQLite tables

`open-points.sqlite` is built with Node's `node:sqlite`.

- **`meta(key, value)`.** Keys: `version`, `data_date` (the date of the last commit under `data/`), `commit` (the `main` commit that was released), `built_at`, and `license` (`ODbL-1.0`).
- **`entities(id, kind, country, name, status, path, current)`.** One row per entity. `id` is the primary key. `path` is the entity's file under `data/`. `current` is JSON text, the same as `build/current/<id>.json`, the state as of the release date. Indexed on `kind` and `country`.
- **`events(entity_id, seq, effective, audience, changes, sources)`.** One row per timeline event, for entities that have a timeline (cards, programs, issuers, transfers, carriers, alliances, rules, award charts and hotel charts). `seq` 0 is the entity's initial state, with a NULL `audience`. `seq` 1 and up are its events in order. `effective` is the event's date as written (a string, or JSON text when the date is not a plain string). `changes` and `sources` are JSON text. The primary key is `(entity_id, seq)`. Indexed on `effective`.
- **`redirects(old_id, new_id)`.** The contents of `redirects.json`.

### Redirects

`redirects.json` at the repository root maps an old entity id to its new id: `{ "<old id>": "<new id>" }`. It is sorted by key and empty today.

The policy: an id moves only together with a `redirects.json` entry, in the same change. `npm run validate` rejects a redirect whose target isn't an entity, an old id that still exists, a chain (a target that is itself redirected, which also covers loops), an id that isn't an entity id, and unsorted keys. `src/redirects.ts` has `resolveId(redirects, id)`, which returns the new id or the id unchanged. The release packages the redirects in the SQLite file and the repository. Public lookups that follow them come with the npm package.

### Semver for data

- **Major:** removing or renaming a field; changing a field's type, unit or meaning; removing an entity folder; changing the id or path rules; removing an id without a valid redirect; removing a redirect.
- **Minor:** a new optional field, a new schema file, a new entity folder, a new country folder.
- **Patch:** data only. Entities added, events added or corrected, ids moved with a redirect.

Before 1.0.0, a breaking change needs only a minor bump (`v0.2.0`); from 1.0.0 it needs a major one. A release never changes data. It packages what is on `main`.

## For maintainers

### The weekly job

`.github/workflows/release.yml` runs on Saturdays at 09:00 UTC (`0 9 * * 6`). It compares `main` with the latest release tag and does one of these:

- **The schema changed, or `check-breaking` needs more than a patch:** releases nothing, opens or updates one GitHub issue, and the run is green. This is checked first and holds with or without data changes. When `check-breaking` found nothing breaking, the reason reads "The schema changed; run a manual release with the bump check-breaking reports."
- **Otherwise, no change under `data/` or in `redirects.json`:** skips and says so in the run summary. The run is green.
- **Otherwise (data changed, the schema didn't, and a patch is enough):** releases the next patch version. This is the whole weekly path.
- **No release yet:** logs `No release yet; cut v<version> by hand first.` and opens no issue. See "The first release" below.
- **The previous release isn't finished:** if the latest tag's GitHub Release is missing or still a draft, the run stops before tagging with `vX.Y.Z was tagged but its Release isn't finished; run the release workflow with retry: vX.Y.Z first.` and exits 1, so the run is red. It opens no issue. A manual release checks the same. Retry that tag (below), then release.

The issue is titled "Release needs a minor or major bump" and carries the label `release`. The runner creates the label if it's missing. The issue holds the reason, the `check-breaking` report and a link to the run. A later weekly refusal edits the same issue instead of opening another. The next successful release closes it with the comment `Released vX.Y.Z.`

The latest tag is found with `git tag --list 'v*' --sort=-v:refname`, never `git describe`, because release tags sit on commits outside `main`. The breaking check, the entity counts, Moved ids and the changed paths compare HEAD with `<tag>^`, the `main` commit the tag was cut from, so the tag's own `build/` and version don't count. "What changed" is different: it lists the changes whose effective date falls after the previous release's date (the tag commit's UTC date) and on or before this release's date.

### Cutting a minor or major release

When the issue appears, run the workflow by hand: Actions, release, Run workflow, choose `bump` (`minor` or `major`) and set `dry_run` to false. From the command line:

```
gh workflow run release.yml -f bump=minor -f dry_run=false
```

A manual run refuses, and the run goes red (exit 1), when:

- `check-breaking` needs a bigger bump than you chose (the message says which);
- nothing a release ships changed since the latest tag: no path changed between `<tag>^` and HEAD outside `.github/`, `docs/`, `site/` and `*.md` files. A change only to `package.json`'s or `package-lock.json`'s version (what each changelog PR makes) doesn't count. So a code fix that changes `build/`, such as one in `src/build.ts`, can ship without a data change; the weekly job still releases data only;
- the version's tag already exists (use retry, below);
- the latest tag's GitHub Release is missing or a draft (retry that tag first).

Weekly skips and weekly refusals exit 0, except the stop for an unfinished previous release, which exits 1. A real release runs only from `main`; the workflow stops on any other branch, except for a dry run.

To see what `check-breaking` says without releasing, run `npm run check-breaking -- [--summary] [--against vX.Y.Z]`. It compares the working tree with the latest tag, or with the tag after `--against`. `--summary` prints a one-line message and exits 1 if the check can't run. `validate.yml` runs `npm run --silent check-breaking -- --summary` on pushes to `main`, on pull requests and by hand, and writes the report to the job summary. It never fails the job.

What `check-breaking` counts (`src/breaking.ts`). A change it can't classify counts as breaking.

- **Breaking** (minor before 1.0, major after): a schema file or a property removed; a type narrowed (an `enum` value or `anyOf`/`oneOf` member removed, a `const` changed, `null` no longer allowed, a bound tightened, a `pattern` changed); `additionalProperties` set to `false`; an existing field newly required; an entity folder removed, renamed or changed in kind; any change to the id or path rules in `src/kinds.ts`; an id removed without a valid redirect; a redirect removed or retargeted.
- **Addition** (minor): a new schema file, a new optional property, a widened type, a new entity folder, a new country folder, and a new field that is required on a closed object that no `if` or `not` reaches (add it as required but nullable, so every file can hold it). Annotation keywords (`title`, `description`, `$comment`, `examples`, `default`, `deprecated`, `readOnly`, `writeOnly`) don't count at all, since they don't change what data is valid.
- **Data** (patch): changes under `data/` and in `redirects.json`, including an id moved with a valid redirect.

Notes on how it behaves:

- A new field added as required-but-nullable to a closed object counts as minor. An existing field made required counts as breaking. A new required field on an open or `$ref`-extending object counts as breaking.
- A new field inside a `oneOf` counts as breaking, because a value may now match two members. A new required field on a closed object reached from an `if` or a `not` also counts as breaking, because those test data rather than constrain it, so existing data could switch branches. Reached from `allOf`, `then` or `else`, it is a constraint like any other: new fields in rule params, a card's business section and a program's bookable shapes count as minor.
- A new entity folder counts as minor. A new timeline-kind folder reads as breaking, which is a safe over-bump.
- An annotation-only schema edit gives `check-breaking` nothing to report, but a schema file still changed, so a weekly run still refuses to release it on its own (cut it by hand).

### Dry run

```
npm run release -- --dry-run --bump patch
```

A dry run runs the gate (`npm test`, `npm run typecheck`, `npm run validate`), the breaking check and the version decision, and really builds the release files and notes in a temporary worktree. It creates no tag, pushes nothing and never calls `gh`. It writes `release-dry-run/` (git-ignored):

- `notes.md`, `open-points.sqlite`, `open-points-build.tar.gz` and `SHA256SUMS`: what would be published;
- `plan.txt`: the steps of the run. `ran: ...` lines are steps that really ran in the temporary worktree (worktree add, build, `npm version`, `git add`, commit). `would run: ...` lines are the tag, push, `gh` and changelog steps that were skipped, some with a `# assumed ...` note where the run assumed what `gh` would have answered (the previous tag's Release published and complete, no Release for the new tag, no changelog PR). `would edit: ...` is the `CHANGELOG.md` change;
- `decision.json`: the decision, the trigger, the previous tag and the report;
- `issue.md`: the issue text, only when the decision is to refuse.

In the workflow, a `workflow_dispatch` run with `dry_run` true (the default) does this, from any branch. It puts the decision, the notes and the report in the run summary and uploads `release-dry-run/` as the `release-dry-run` artifact. The schedule never runs a dry run.

### Retry

If a run tags and pushes `vX.Y.Z` and then fails (the Release upload, the changelog PR, the site run), the run's error says so and prints the command. Fix the cause, then run:

```
gh workflow run release.yml -f retry=vX.Y.Z -f dry_run=false
```

or locally `npm run release -- --retry vX.Y.Z`. The `retry` input beats `bump`. `dry_run` defaults to true, so set it false or the retry only plans. A retry needs the tag to exist, skips the gate, and rebuilds the files from the tag (the notes come from the tag's message). It then repeats the steps that didn't finish:

- **No GitHub Release:** creates it.
- **A draft Release:** deletes it (the tag stays) and creates it again whole from one build. A retry never tops up a Release.
- **A published Release that is complete:** leaves it.
- **A published Release with a missing file, or a file that isn't `uploaded`:** refuses, exits 1 and names the bad files. Fix it by hand (delete the bad assets, upload the three files from one build), then retry. The runner never mixes builds.
- **The changelog PR:** opens it unless one exists for the branch `changelog/vX.Y.Z` in any state. It reuses the branch if it's already pushed.
- **The `release` issue:** closes it if open. **The site:** starts the site workflow.

A run that fails before the tag is pushed deletes its local tag and leaves nothing behind. An interrupted local run can leave a temporary worktree behind; `git worktree prune` removes it.

### What a release run does

For a real release (`npm run release -- --bump <bump>` or `--weekly`, which the workflow runs), in order:

1. Requires a clean working tree (a release packages HEAD exactly), then runs the gate.
2. Compares the trees, decides the version, and stops if the decision is to skip or refuse. Stops too if the new tag exists, or if the latest tag's GitHub Release is missing or a draft.
3. In a temporary worktree at HEAD: `npm run build -- --today <date>`, writes the three files and the notes, sets the version in `package.json` and `package-lock.json`, force-adds `build/`, and commits `release vX.Y.Z` as `github-actions[bot]`.
4. Tags the commit `vX.Y.Z`, annotated, with the notes as the message. Pushes only the tag. It never pushes a branch and never force-pushes.
5. Creates the GitHub Release with the notes and the three files.
6. Opens the changelog PR: branch `changelog/vX.Y.Z` cut from `main`, which prepends the notes to `CHANGELOG.md` and sets `package.json`'s version, titled "Changelog for vX.Y.Z". The release doesn't wait for it.
7. Closes the `release` issue if one is open.
8. Starts the site rebuild with `gh workflow run site.yml --ref main`. A release event can't start it, because GitHub doesn't run other workflows for events made with the job's own token (`workflow_dispatch` is the exception).

`concurrency: release` keeps two runs from overlapping.

### The npm package

`scripts/release/flow.ts` also builds the package: it runs `npm run build:package` (`tsc -p tsconfig.build.json`, writing `dist/`) in the release worktree and force-adds `dist/` with `build/`, so the tag holds exactly what npm gets. `npm run check:package` (`scripts/check-package.ts`) packs the tarball, checks its contents and size, installs it in a temporary folder and runs a lookup through each entry point and the CLI. `validate.yml` runs it on every PR, and the release runs it in the worktree before it tags.

Publishing is off until the repository variable `NPM_PUBLISH` is `on`. When it is on, the workflow installs `npm@11.6.2` (the job stays on Node 22) and passes `--npm`:

- After the GitHub Release, the run publishes from the release worktree with `npm publish --access public`. Provenance is attached automatically.
- A version already on npm (`npm view open-points@<version> version`) is logged and skipped.
- A tag whose worktree has no package build, such as v0.1.0, logs "<tag> predates the npm package; not published." and moves on.
- Never retry v0.2.0 with publishing on. It was unpublished, and npm refuses a version number that was ever published, so that publish fails.
- A dry run with `--npm` also runs `npm publish --dry-run` and writes `release-dry-run/package-files.txt`. Without it, a dry run does neither.
- `repository.url` in `package.json` must stay `git+https://github.com/momentmaker/open-points.git`, because trusted publishing matches it to the repository. A test pins it.

**A failed publish.** The tag and the GitHub Release stay valid. Run the workflow with `retry: vX.Y.Z` (`gh workflow run release.yml -f retry=vX.Y.Z -f dry_run=false`). A retry skips npm if the version is already there. A local `npm run release -- --retry vX.Y.Z` without `--npm` skips npm, because trusted publishing works only from the workflow. A failed publish does not block the next weekly release, which checks only the GitHub Release. Retry it before the next Saturday: a later retry of an older version may move npm's `latest` tag backwards.

**Check a publish.** `npm view open-points version` prints the newest version. On npmjs.com, the package page shows the "Built and signed on GitHub Actions" provenance badge, which links to the run.

### The first npm publish

npm's trusted publishing can't be set up for a package that doesn't exist yet, so the first publish is by hand.

v0.1.0 has no package build. v0.2.0 was the first release with one: it was published by hand on Dec 11, 2026 and unpublished the same day, to move the package to the `momentmaker` npm account. npm never reuses a version number and blocks a fully unpublished name for 24 hours, so the first npm version is 0.2.1, cut after the block lifted. The v0.2.0 tag and GitHub Release stay as they are.

1. **Cut v0.2.1** with `NPM_PUBLISH` unset. Run the release workflow with `bump: patch` as a dry run first (`gh workflow run release.yml -f bump=patch -f dry_run=true`), read the summary, then for real (`-f dry_run=false`). It tags v0.2.1 and makes the GitHub Release; the npm step logs that publishing is off. Merge the v0.2.0 changelog PR first, or the v0.2.1 one conflicts with it.
2. **Publish it from a clean worktree of the tag**, signed in to npm as `momentmaker`, not from your working checkout. A checkout keeps ignored files from other builds (`build/current/`, `dist/`), and they would ship. Make the worktree and look at what would be published:

   ```
   git fetch --tags && git worktree add /tmp/op-v0.2.1 v0.2.1 && cd /tmp/op-v0.2.1
   npm publish --dry-run
   ```

   Read the file list. Then publish (`npm login` first if you aren't signed in) and remove the worktree:

   ```
   npm publish --access public
   cd - && git worktree remove /tmp/op-v0.2.1
   ```

   A new package takes about 10 minutes to process. Until then the registry shows only a `0.0.0-stage` placeholder; that is normal, and nothing needs approving.
3. **Add the trusted publisher** on npmjs.com, in the package's settings: GitHub Actions, owner `momentmaker`, repository `open-points`, workflow `release.yml`, no environment, and allow direct `npm publish`. A new trusted publisher expires after 2 days unless a publish goes through it, so do this on a Thursday or Friday, before Saturday's weekly release. If that week has no release, delete the setting and add it again before the next one.
4. **Set `NPM_PUBLISH` to `on`:** Settings, Secrets and variables, Actions, Variables.

Then check it: `npm view open-points version` prints `0.2.1`, and in a scratch folder `npm i open-points && npx open-points card us/cards/chase/sapphire-reserve` answers. The next release publishes itself and shows the provenance badge; v0.2.1, published by hand, has none.

### Owner settings and caveats

- **Turn on workflow pull requests.** In the repository, Settings, Actions, General, Workflow permissions, check "Allow GitHub Actions to create and approve pull requests". Without it, the changelog PR step fails after the tag and the Release exist. Turn the setting on and retry.
- **The changelog PR has no CI run.** The workflow's token opened it, so `validate.yml` doesn't run on it. It changes only `CHANGELOG.md` and the version.
- **Merge each changelog PR before the next Saturday.** Each is cut from `main`. If last week's is still open, the next one conflicts on `CHANGELOG.md` and the version. Merge them in order, or resolve by keeping both entries.
- **The site may briefly show a tag before its files are up.** `site.yml` also runs on every push to `main` and daily, and reads the newest `vX.Y.Z` tag. A build between the tag push and the end of the Release upload can show the new version before the files exist. The run the release job starts after the upload corrects it.
- **First release notes.** With no previous release, "What changed" covers the 30 days before the release; earlier history is in each entity's timeline.

### The first release

No tag exists yet, so the first release is `package.json`'s version, `v0.1.0`, whichever `bump` you choose. The weekly job does nothing until then. Do this once.

0. **Merge the release workflow to `main` first**, so it can be dispatched from there.
1. **Check the owner setting** above: "Allow GitHub Actions to create and approve pull requests".
2. **Run a dry run.** Actions, release, Run workflow, `bump: patch`, `dry_run: true`. Or `gh workflow run release.yml -f bump=patch -f dry_run=true`. When it finishes, read the run summary (the decision should read `release v0.1.0`, with the notes) and download the `release-dry-run` artifact. Check `notes.md` and `plan.txt`. The dry run still runs the full gate and a real build, so it takes a few minutes.
3. **Run it for real**, from `main`: `bump: patch`, `dry_run: false`, or `gh workflow run release.yml -f bump=patch -f dry_run=false`. With no tag, it releases `package.json`'s version, `v0.1.0`.
4. **Check the result:**
   - the tag `v0.1.0` exists (`git ls-remote --tags origin v0.1.0`);
   - the GitHub Release has three files;
   - download them into one empty folder and run `shasum -a 256 -c SHA256SUMS` (or `sha256sum -c SHA256SUMS` on Linux);
   - `https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0.1.0/build/index.json` loads, and so does `https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/build/index.json` (the floating one can take a few hours);
   - the changelog PR "Changelog for v0.1.0" is open;
   - after the site run, the Data page at op.iexj.com/data/ shows v0.1.0.
5. **Merge the changelog PR.**

If a step after the tag fails, follow "Retry" above. Don't delete the tag.
