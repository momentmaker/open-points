# open-points

An open dataset of travel credit cards, points programs, transfer partners, airline alliances and award charts, with the dated history of every change.

**Browse it at [op.iexj.com](https://op.iexj.com).**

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

Code: MIT (`LICENSE`). Data: Open Database License v1.0 (`LICENSE-DATA`). Credit the data as "Data: open-points (ODbL)" with a link to this repository. Airports: [OurAirports](https://ourairports.com/data/) (public domain).
