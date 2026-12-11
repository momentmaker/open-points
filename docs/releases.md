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

An npm package is planned (Stage 4 B). It is not published yet.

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

`.github/workflows/release.yml` runs on Mondays at 09:00 UTC (`0 9 * * 1`). It compares `main` with the latest release tag and does one of these:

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
- **Addition** (minor): a new schema file, a new optional property, a widened type, a new entity folder, a new country folder, and a new field that is required on a closed object that no conditional reaches (add it as required but nullable, so every file can hold it).
- **Data** (patch): changes under `data/` and in `redirects.json`, including an id moved with a valid redirect.

Notes on how it behaves:

- A new field added as required-but-nullable to a closed object counts as minor. An existing field made required counts as breaking. A new required field on an open, conditional or `$ref`-extending object counts as breaking.
- A new field inside a `oneOf` counts as breaking, because a value may now match two members. The same goes for fields reached from a conditional (`allOf`, `if`, `then`, `else`): the rule is conservative, so new fields in rule params, a card's business section and a program's bookable shapes count as breaking. Before 1.0, revisit this rule.
- A new entity folder counts as minor. A new timeline-kind folder reads as breaking, which is a safe over-bump.
- Annotation-only schema edits (`description`, `title`, `$comment`, `examples`) currently count as breaking ("unclassified change"); revisit before 1.0 together with the conditional-reach rule.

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

### Owner settings and caveats

- **Turn on workflow pull requests.** In the repository, Settings, Actions, General, Workflow permissions, check "Allow GitHub Actions to create and approve pull requests". Without it, the changelog PR step fails after the tag and the Release exist. Turn the setting on and retry.
- **The changelog PR has no CI run.** The workflow's token opened it, so `validate.yml` doesn't run on it. It changes only `CHANGELOG.md` and the version.
- **Merge each changelog PR before the next Monday.** Each is cut from `main`. If last week's is still open, the next one conflicts on `CHANGELOG.md` and the version. Merge them in order, or resolve by keeping both entries.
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
