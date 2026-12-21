# open-points

An open dataset of travel credit cards, points programs, transfer partners, airline alliances and award charts, with the dated history of every change and the sources behind it.

Most points data tells you what a card or program looks like today. open-points also tells you what it looked like on any past date, and why we think so: the Chase Sapphire Reserve's fee for new applicants was $450, became $550 on January 12, 2020, and $795 in June 2025, and each of those changes cites Chase's own page or press release.

**Browse it at [op.iexj.com](https://op.iexj.com).**

**Status: 0.x.** The format can still change and coverage is incomplete. 1.0.0 will be the first stable release.

## Use it

### In Node

```
npm i open-points
```

```js
import { card, asOf } from "open-points";

const id = "us/cards/chase/sapphire-reserve";
card(id).state.annual_fee.amount;                    // 79500 (cents: $795)
asOf("2019-06-01").card(id).state.annual_fee.amount; // 45000
```

Lookups answer from the data bundled in the package, for today's date and new applicants unless you ask otherwise. Other exports include `program`, `entity`, `search`, `changes`, `routes`, `awardPrice` and `eligibility`, and the package ships TypeScript types generated from the schemas. Node 22.13 or newer.

### From the command line

```
$ npx open-points search sapphire --limit 3
us/cards/chase/sapphire-preferred  card  Chase Sapphire Preferred
us/cards/chase/sapphire-reserve  card  Chase Sapphire Reserve
us/cards/chase/sapphire-reserve-business  card  Chase Sapphire Reserve for Business

$ npx open-points award global/programs/aeroplan JFK HND --cabin business --carrier NH
Aeroplan: 85,000 points
One way
Zones: north-america → pacific
...
```

Commands: `card`, `program`, `entity`, `routes`, `award`, `eligibility`, `search` and `changes`. Every command takes `--as-of YYYY-MM-DD` and `--json`. The CLI never touches the network.

### In a browser or a Worker

`open-points/core` has no Node imports. Fetch the dataset for a pinned version and build a view:

```js
import { createOpenPoints } from "open-points/core";

const response = await fetch("https://cdn.jsdelivr.net/npm/open-points@0.2.1/build/dataset.json");
const op = createOpenPoints(await response.json());
op.card("us/cards/chase/sapphire-reserve");
```

### Without JavaScript

Each [GitHub release](https://github.com/momentmaker/open-points/releases) has the dataset as a SQLite database (`open-points.sqlite`), the built JSON files, and checksums. Every file at a release tag is also on jsDelivr, such as `https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0.2.1/build/index.json`. Or clone the repository and read `data/` directly.

The full reference for all of this (every export, CLI flag, SQLite table and pinning option) is in [docs/releases.md](https://github.com/momentmaker/open-points/blob/main/docs/releases.md#for-consumers).

## What's in it

- **Credit cards** issued in the US: fees, welcome offers, earning rates, which points they earn.
- **Points programs**: bank and card programs, airline and hotel programs worldwide.
- **Transfers** between programs: ratios, minimums and which cards they need.
- **Airlines and alliances**: each airline's program and each alliance's members, over time.
- **Award charts**: zones and points prices for airline programs, categories and prices for hotel programs.
- **Issuer rules**: approval limits and welcome-offer eligibility, such as how many new cards an issuer approves in a period.

[op.iexj.com](https://op.iexj.com) lists everything currently covered. Coverage grows over time; anything not covered yet is simply missing, never guessed.

## How the data works

Each entity is one JSON file under [`data/`](https://github.com/momentmaker/open-points/tree/main/data), and its path is its id: `data/us/cards/chase/sapphire-reserve.json` is `us/cards/chase/sapphire-reserve`. A file holds the entity's first known state and then every change as a dated event (shortened here):

```
{
  "effective": "2020-01-12",
  "audience": "new",
  "changes": [{ "op": "set", "path": "/annual_fee", "from": { "amount": 45000, ... }, "to": { "amount": 55000, ... } }],
  "sources": [{ "type": "primary", "kind": "press-release", "quote": "The annual fee for the Chase Sapphire Reserve card will be $550 beginning January 12, 2020.", ... }]
}
```

- **`null` means unknown. `"none"` means known to be absent.** A value nobody has confirmed stays `null` rather than a guess.
- **Every value has sources.** Primary sources are the issuer's or program's own words (pages, terms, press releases), with a short quote where possible and a link to an archived copy. Secondary sources, such as travel blogs, fill in history issuers don't keep public, and are marked as secondary.
- **Changes can apply to new applicants, existing cardholders, or both,** and an event whose exact day isn't known records the window it falls in.
- **Ids are stable.** When one has to move, [`redirects.json`](https://github.com/momentmaker/open-points/blob/main/redirects.json) maps the old id to the new one, and the library follows it.
- **The format is defined by JSON Schemas** in [`schema/v0/`](https://github.com/momentmaker/open-points/tree/main/schema/v0), with a field-by-field reference at [op.iexj.com/data](https://op.iexj.com/data/).
- **Versions follow semver for data.** A data-only release is a patch, a new optional field is a minor, and a breaking format change is a major (a minor while the version is 0.x). See [Semver for data](https://github.com/momentmaker/open-points/blob/main/docs/releases.md#semver-for-data).

## How it's kept current

- History was backfilled from archived copies of issuer pages on the Internet Archive, with dates checked against press releases and announcements where they exist.
- A watcher reads each watched card's issuer page once a week and proposes a dated event when the terms change. Every day it also reads travel blog feeds for posts that report a change and turns them into leads to check.
- Every data change, the watcher's included, goes in through a pull request and must pass validation: each file matches its schema, every event leads to a valid state, and every reference points at an entity that exists.
- A new release goes out each Saturday when the data has changed. Recent changes are on [op.iexj.com/changes](https://op.iexj.com/changes/) and in the [Atom feed](https://op.iexj.com/feed.xml).

To report a wrong or missing value, open an [issue](https://github.com/momentmaker/open-points/issues) with a source for the right one.

## Working on it

Needs Node 22.13 or newer.

```
npm ci
npm test          # tests
npm run validate  # check every data file
npm run format    # rewrite data files in canonical form
npm run build     # write build/ (current states, index, graph, dataset)
```

The design is in [the v1 spec](https://github.com/momentmaker/open-points/blob/main/docs/superpowers/specs/2026-11-29-open-points-v1-design.md), the release process in [docs/releases.md](https://github.com/momentmaker/open-points/blob/main/docs/releases.md#for-maintainers), and the site in [docs/site.md](https://github.com/momentmaker/open-points/blob/main/docs/site.md).

## License

Code: MIT ([LICENSE](https://github.com/momentmaker/open-points/blob/main/LICENSE)). Data: Open Database License v1.0 ([LICENSE-DATA](https://github.com/momentmaker/open-points/blob/main/LICENSE-DATA)). Credit the data as "Data: open-points (ODbL)" with a link to this repository. Airports: [OurAirports](https://ourairports.com/data/) (public domain).
