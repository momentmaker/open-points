# Award Charts Refinements Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Close three gaps the accuracy gate found before the bulk run: carriers a program prices dynamically inside an otherwise fixed chart, zone members that one extraction run drops, and zones the pages name only as continents.

**Architecture:** One new chart field (`dynamic_carriers`) honoured by `awardPrice`; `buildChart` extracts twice and unions page-supported zone members, flagging any table disagreement; `targets.json` may carry hand-curated zone memberships with a source, which replace the extracted members for that zone and are flagged in the PR.

**Tech Stack:** as the parent plan (TypeScript ESM, tsx, node:test, ajv, zod 4).

**Spec:** `docs/superpowers/specs/2026-12-07-open-points-award-charts-design.md` (each task adds its line to §11 and updates the section it changes). Approved by the owner on 2026-12-07 ("merge it and keep going" after the gate report recommended these three changes).

## Global Constraints

- Everything in the parent plan's Global Constraints still holds (`docs/superpowers/plans/2026-12-07-open-points-award-charts.md`).
- A wrong price is worse than `unknown`: every change here must fail toward `dynamic`/`unknown` or toward a "Check these" line, never toward a guessed number.
- No new dependencies. Never call the model, the session or live pages in tests.
- The three goldens in `pipelines/charts/golden/` must keep validating; update their `expected` only where a task adds a field.

## Review Focus

1. A carrier listed as dynamic that is also the program's operator (Air Canada on Aeroplan): `awardPrice` returns `dynamic`, not the own-flight table.
2. Two extraction runs whose tables disagree: the PR says so with the differing cells; the written chart is run 1's, never a mix of prices.
3. A curated zone slug that the extraction didn't produce: reported and ignored, never silently added.
4. A curated zone whose members overlap another zone: caught by the existing zone-overlap validation before any write.
5. `awardOptions` ordering with dynamic carriers: such programs sort with the other `dynamic` quotes.

---

### Task 1: Dynamic carriers inside a chart

**Files:** `schema/v0/award-chart.state.schema.json`, `src/awards.ts`, `src/checks.ts` (refs), `src/test-fixtures.ts` (`awardChartState` gets `dynamic_carriers: []`), `pipelines/charts/extract.ts` (schema, prompt, conversion), `pipelines/charts/report.ts`, the three golden `expected` states, the spec (§3.1 field table and example, §6.1 step list, §11), tests beside each.

Requirements:
- State gains a required field `dynamic_carriers`: an array of carrier ids (`common.schema.json#/$defs/id`), unique items, possibly empty. Required in every pricing mode; `[]` for dynamic/unknown charts.
- `refsOf` (award-chart): each `dynamic_carriers[i]` must be a carrier.
- `awardPrice`: after the `canBook` check and before table selection, if `state.pricing === "chart"` and `dynamic_carriers` includes the request's carrier → return `{ status: "dynamic", program, floor: null, cap: null, verified, sources }`. This applies to the operator too.
- Extraction schema gains `dynamic_carrier_codes: string[]` described as "Two-character IATA codes of airlines the pages say this program prices dynamically rather than from this chart (for example 'Select Partners' or the program's own flights)". Prompt adds one sentence saying the same and that those airlines' prices must not be put in any table. Conversion maps codes to ids like `surcharges_by_carrier`, dropping and reporting unknown ones; `[]` when pricing isn't "chart".
- Report: under the pricing line, "Priced dynamically: <ids>" when non-empty.
- Goldens: Aeroplan's `expected.dynamic_carriers` lists exactly the carriers its saved page text says are priced dynamically (read the text; cite line numbers in the report); ANA `[]`. Hotel charts are unchanged (field is airline-only).
- Tests: schema accepts `[]` and ids, rejects a non-id; validate reports an unknown carrier in `dynamic_carriers`; `awardPrice` returns dynamic for a listed partner and for a listed operator, still prices an unlisted partner; `awardOptions` sorts such a quote with the dynamic ones; conversion maps codes and drops unknown ones.

### Task 2: Two extraction runs, zone members unioned

**Files:** `pipelines/charts/run.ts`, `pipelines/charts/report.ts` (only if a findings field is needed), `scripts/charts.ts`, `scripts/eval-charts.ts`, the spec (§7.1 step 3, §11), `pipelines/charts/run.test.ts`.

Requirements:
- `buildChart` takes `runs?: number` (default 1 so existing tests keep their meaning); the CLI and the eval pass `runs: 2`.
- With 2 runs, extract twice (same pages, same prompt). Process each run through the existing price and zone checks independently. The written state is run 1's, with one change: for every zone slug present in both runs, each membership list (`countries`, `regions`, `regions_exclude`, `airports_include`, `airports_exclude`) becomes the sorted union of both runs' checked lists. Zones only in run 2 are not added; report them ("run 2 also found zone <slug>; not added").
- Compare the two runs' canonical `tables`, `seasons`, `one_way`, `distance_basis`, `dynamic_carriers` and `pricing`. Any difference adds one "Check these" line: "The two extractions disagree on <N> cells; the chart uses the first run" followed by up to 10 lines naming path, run-1 value and run-2 value.
- Hotels: compare categories the same way and flag differences; no union step.
- Union happens before validation, so a union that puts an airport in two zones fails validation and the run stops with the validator's message (no write).
- Tests (fake `StructuredAsk` returning two scripted extractions): a country found only in run 2 is added to that zone; a country run 2 adds that the page doesn't name is still removed by the zone check; a price that differs between runs produces the disagreement line and the state keeps run 1's price; a zone only in run 2 is reported, not added; `runs` omitted extracts once.

### Task 3: Curated zone memberships

**Files:** `pipelines/charts/sources.ts` (`Targets` type, `loadTargets` shape check), `pipelines/charts/run.ts`, `scripts/charts.ts`, `scripts/eval-charts.ts` (passes curated zones from the golden's program entry in targets.json, if any), the spec (§7.1, §11), tests.

Requirements:
- A `targets.json` entry may carry `zones: { "<slug>": { countries, regions, regions_exclude, airports_include, airports_exclude, source, note } }`. `source` is a URL (required), `note` a short string or null; membership lists as in the state schema (missing lists default to `[]`).
- `loadTargets` checks the shape and throws naming the program and slug on a malformed curated zone (this is a hand-edited file read by the CLI; failing loudly here is right — the watcher reads it separately and already tolerates bad entries).
- `buildChart` takes `curatedZones?`. After conversion (and after the Task 2 union), for each curated slug present in the extracted zones: replace that zone's membership lists with the curated ones (sorted, uppercased) and add a "Check these" line "Zone <slug> uses curated members from <source>[: <note>]". A curated slug not in the extracted zones adds "Curated zone <slug> is not in the extracted chart; ignored". Curated members skip the page-text zone check. Pricing still fails through validation if curated zones overlap.
- The CLI passes `targets[program].zones`.
- Tests: a curated zone replaces an extracted zone's members and adds the line; an unknown curated slug is reported and ignored; a malformed curated zone makes `loadTargets` throw naming it; curated members not named on the page are kept (not removed by the zone check).
