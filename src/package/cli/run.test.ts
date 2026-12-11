import { test } from "node:test";
import assert from "node:assert/strict";
import type { DatasetFile } from "../../dataset-file.js";
import { cardState, carrierState, chartWorld, event, ruleState, timeline, transferState } from "../../test-fixtures.js";
import { runCli, type CliDeps } from "./run.js";

const CARD = "us/cards/test-bank/test-card";
const OLD_CARD = "us/cards/test-bank/old-card";
const XA_PROGRAM = "global/programs/xa-miles";
const RULE = "us/rules/test-bank/five-24";

function world(): Record<string, unknown> {
  const entities = chartWorld();
  entities[CARD] = timeline("card", CARD, cardState(), [
    event("fee-up", "2026-03-01", [{ op: "set", path: "/annual_fee/amount", from: 9500, to: 12500 }]),
    event("fee-window", { not_before: "2026-12-05", not_after: "2026-12-20" }, [{ op: "set", path: "/fx_fee_bps", from: 0, to: 300 }]),
  ]);
  entities[RULE] = timeline("rule", RULE, ruleState());
  entities["us/transfers/test-points/xa-miles"] = timeline(
    "transfer",
    "us/transfers/test-points/xa-miles",
    transferState("us/programs/test-points", XA_PROGRAM, { ratio: { from: 1, to: 2 } }),
  );
  entities["us/transfers/test-points/hotel-points"] = timeline(
    "transfer",
    "us/transfers/test-points/hotel-points",
    transferState("us/programs/test-points", "global/programs/hotel-points", { ratio: null }),
  );
  return entities;
}

const file: DatasetFile = { version: "0.0.0-test", today: "2026-12-01", entities: world(), redirects: { [OLD_CARD]: CARD } };
const history = JSON.stringify(
  Array.from({ length: 5 }, () => ({ card: CARD, opened: "2026-06-01", closed: null, bonus_received: null, authorized_user: false })),
);

function deps(overrides: Partial<CliDeps> = {}): CliDeps {
  return {
    load: () => file,
    today: () => "2026-12-01",
    packageVersion: "9.9.9",
    readText: (path) => {
      if (path === "history.json") return history;
      if (path === "bad.json") return JSON.stringify([{ card: CARD, opened: "2026-13-01", closed: null, bonus_received: null, authorized_user: false }]);
      throw new Error(`ENOENT: ${path}`);
    },
    ...overrides,
  };
}

const run = (...argv: string[]) => runCli(argv, deps());
const lines = (text: string) => text.trimEnd().split("\n");

test("card prints its name, id, date, audience and verification, then each field", () => {
  const out = run("card", CARD);
  assert.equal(out.code, 0);
  assert.equal(out.stderr, "");
  const [name, id, asOf, verified] = lines(out.stdout);
  assert.deepEqual([name, id, asOf, verified], ["Test Card", CARD, "As of Dec 1, 2026 · new applicants", "Verified"]);
  assert.match(out.stdout, /^\/name\/en: Test Card$/m);
});

test("money prints in its currency and follows the date", () => {
  assert.match(run("card", CARD).stdout, /^\/annual_fee\/amount: \$125$/m);
  assert.match(run("card", CARD, "--as-of", "2026-02-01").stdout, /^\/annual_fee\/amount: \$95$/m);
});

test("null prints unknown and none prints none", () => {
  const out = run("card", CARD).stdout;
  assert.match(out, /^\/benefits: unknown$/m);
  assert.match(out, /^\/business: none$/m);
});

test("a field inside a date window is marked uncertain", () => {
  const out = run("card", CARD, "--as-of", "2026-12-10").stdout;
  assert.match(out, /^\/fx_fee_bps: 0 \(uncertain\)$/m);
  assert.doesNotMatch(out, /^\/network: visa \(uncertain\)$/m);
});

test("--audience changes the header", () => {
  assert.match(run("card", CARD, "--audience", "existing").stdout, /^As of Dec 1, 2026 · existing applicants$/m);
});

test("a redirected id prints where it moved from", () => {
  const out = run("card", OLD_CARD);
  assert.equal(out.code, 0);
  assert.match(out.stdout, new RegExp(`^${CARD}$`, "m"));
  assert.match(out.stdout, new RegExp(`^Moved from ${OLD_CARD}$`, "m"));
});

test("a date before the first recorded state prints the unknown line and exits 0", () => {
  const out = run("card", CARD, "--as-of", "2019-06-01");
  assert.equal(out.code, 0);
  assert.match(out.stdout, /^Unknown on Jun 1, 2019: open-points has no recorded state for this date\.$/m);
  assert.doesNotMatch(out.stdout, /Verified/);
});

test("program and entity answer like card", () => {
  assert.match(run("program", XA_PROGRAM).stdout, /^Test Air Miles$/m);
  assert.match(run("entity", "global/carriers/xa").stdout, /^global\/carriers\/xa$/m);
});

test("a card id given to program exits 1 and says what it is", () => {
  const out = run("program", CARD);
  assert.equal(out.code, 1);
  assert.match(out.stderr, /is a card, not a program/);
});

test("card --json prints the library's record", () => {
  const out = run("card", OLD_CARD, "--json");
  const found = JSON.parse(out.stdout);
  assert.equal(found.id, CARD);
  assert.equal(found.movedFrom, OLD_CARD);
  assert.equal(found.state.name.en, "Test Card");
  assert.equal(found.verified, true);
});

test("an unknown id exits 1 and suggests close ids", () => {
  const out = run("card", "us/cards/test-bank/test");
  assert.equal(out.code, 1);
  assert.equal(out.stdout, "");
  assert.match(out.stderr, /^No entity "us\/cards\/test-bank\/test"\.$/m);
  assert.match(out.stderr, new RegExp(`Did you mean: .*${CARD}.*\\?`));
});

test("an unknown id with no close match gives no suggestion line", () => {
  const out = run("card", "us/cards/zzz/qqqqqq");
  assert.equal(out.code, 1);
  assert.doesNotMatch(out.stderr, /Did you mean/);
});

test("routes prints each path with its ratios and the program it books with", () => {
  const out = run("routes", "us/programs/test-points", "global/carriers/xa");
  assert.equal(out.code, 0);
  assert.equal(lines(out.stdout)[0], "Test Points → Test Air Miles (1:2); book with Test Air Miles");
});

test("routes says when a ratio is not recorded", () => {
  const out = run("routes", "us/programs/test-points", "global/carriers/xa");
  assert.ok(lines(out.stdout).includes("Test Points → Hotel Points (ratio unknown) → Test Air Miles (3:1); book with Test Air Miles"));
});

test("routes --max-hops 1 keeps only the direct path", () => {
  const out = run("routes", "us/programs/test-points", "global/carriers/xa", "--max-hops", "1");
  assert.equal(lines(out.stdout).length, 1);
});

test("routes with no path says so", () => {
  const out = run("routes", XA_PROGRAM, "global/carriers/xc");
  assert.equal(out.code, 0);
  assert.equal(out.stdout.trimEnd(), "No routes found on Dec 1, 2026.");
});

test("routes takes an airline code and --json prints the routes", () => {
  const out = run("routes", "us/programs/test-points", "XA", "--json");
  const routes = JSON.parse(out.stdout);
  assert.equal(routes[0].bookWith, XA_PROGRAM);
});

test("routes with an unknown program exits 1", () => {
  const out = run("routes", "us/programs/nope", "XA");
  assert.equal(out.code, 1);
  assert.match(out.stderr, /No entity "us\/programs\/nope"\./);
});

test("award prints the program and price, details, when the chart was read and the chart label", () => {
  const out = run("award", XA_PROGRAM, "JFK", "HND", "--cabin", "business", "--carrier", "XA");
  assert.equal(out.code, 0);
  const text = lines(out.stdout);
  assert.match(text[0], /^Test Air Miles: 70,000 points$/);
  assert.ok(text.includes("One way"));
  assert.ok(text.includes("Last read from the program's own pages on Nov 30, 2026"));
  assert.equal(text.at(-1), "Chart price; check availability with the program. A price here doesn't mean a seat is available.");
});

test("award tags a chart with no primary source as unverified", () => {
  const entities = world();
  const chartId = "global/award-charts/xa-miles";
  const chart = entities[chartId] as { initial: { sources: Array<Record<string, unknown>> } };
  chart.initial.sources = chart.initial.sources.map((source) => ({ ...source, type: "secondary" }));
  const out = runCli(["award", XA_PROGRAM, "JFK", "HND", "--cabin", "business", "--carrier", "XA"], deps({ load: () => ({ ...file, entities }) }));
  assert.ok(lines(out.stdout).includes("unverified chart"));
  assert.doesNotMatch(out.stdout, /Last read/);
});

test("award --json prints the quote", () => {
  const out = run("award", XA_PROGRAM, "JFK", "HND", "--cabin", "business", "--carrier", "global/carriers/xa", "--json");
  const quote = JSON.parse(out.stdout);
  assert.equal(quote.status, "priced");
  assert.equal(quote.points, 70000);
});

test("award for a carrier the program does not book prints the reason without the chart label", () => {
  const out = run("award", XA_PROGRAM, "JFK", "HND", "--cabin", "business", "--carrier", "XC");
  assert.equal(out.code, 0);
  assert.match(out.stdout, /^Test Air Miles: Not bookable$/m);
  assert.doesNotMatch(out.stdout, /Chart price/);
});

test("award with an unknown airport exits 1 with the library's sentence", () => {
  const out = run("award", XA_PROGRAM, "JFK", "ZZZ", "--cabin", "business", "--carrier", "XA");
  assert.equal(out.code, 1);
  assert.match(out.stderr, /Unknown airport "ZZZ"/);
});

test("eligibility prints both verdicts, each reason and the label", () => {
  const out = run("eligibility", CARD, "--history", "history.json");
  assert.equal(out.code, 0);
  const text = lines(out.stdout);
  assert.equal(text[0], "Approval: blocked");
  assert.match(out.stdout, /^ {2}- Applications are usually denied/m);
  assert.doesNotMatch(out.stdout, /denied.*: Applications are usually denied/);
  assert.equal(text.at(-1), "Published rules only; issuers also decide case by case.");
});

test("eligibility with nothing blocking says so", () => {
  const empty = runCli(["eligibility", CARD, "--history", "empty.json"], deps({ readText: () => "[]" }));
  assert.equal(empty.code, 0);
  assert.match(empty.stdout, /^Approval: likely\n {2}- No published rule we track blocks this$/m);
});

test("eligibility --json prints the verdicts", () => {
  const verdicts = JSON.parse(run("eligibility", CARD, "--history", "history.json", "--json").stdout);
  assert.equal(verdicts.approval.status, "blocked");
});

test("a bad history file exits 1 naming the entry and field", () => {
  const out = run("eligibility", CARD, "--history", "bad.json");
  assert.equal(out.code, 1);
  assert.match(out.stderr, /entry 1/);
  assert.match(out.stderr, /opened/);
});

test("a history file that cannot be read exits 1", () => {
  const out = run("eligibility", CARD, "--history", "missing.json");
  assert.equal(out.code, 1);
  assert.match(out.stderr, /missing\.json/);
});

test("search prints id, kind and name", () => {
  const out = run("search", "test card");
  assert.equal(out.code, 0);
  assert.ok(lines(out.stdout).includes(`${CARD}  card  Test Bank Test Card`));
});

test("search --limit caps the lines and --json prints the results", () => {
  assert.equal(lines(run("search", "test", "--limit", "1").stdout).length, 1);
  assert.equal(JSON.parse(run("search", "test", "--limit", "1", "--json").stdout).length, 1);
});

test("changes prints date and the site's text", () => {
  const out = run("changes");
  assert.equal(out.code, 0);
  const line = lines(out.stdout).find((text) => text.startsWith("Mar 1, 2026"));
  assert.ok(line);
  assert.match(line, /^Mar 1, 2026 {2}\S/);
  assert.doesNotMatch(line, /Test Card.*Test Card/);
});

test("changes --since drops older ones and --json prints items", () => {
  assert.doesNotMatch(run("changes", "--since", "2026-06-01").stdout, /Mar 1, 2026/);
  assert.ok(Array.isArray(JSON.parse(run("changes", "--json").stdout)));
});

test("usage problems exit 2 with the problem and the help pointer", () => {
  for (const argv of [[], ["nope"], ["card"], ["card", CARD, "--as-of", "2026-02-30"], ["card", CARD, "--bogus"]]) {
    const out = runCli(argv, deps());
    assert.equal(out.code, 2, argv.join(" "));
    assert.equal(out.stdout, "");
    assert.match(out.stderr, /Run open-points --help for usage\.\n$/);
  }
});

test("--help prints usage to stdout and exits 0", () => {
  const out = run("--help");
  assert.equal(out.code, 0);
  assert.match(out.stdout, /^Usage: open-points <command>/);
  assert.equal(out.stderr, "");
});

test("--version prints the package and dataset versions", () => {
  const out = run("--version");
  assert.equal(out.code, 0);
  assert.equal(out.stdout, "open-points 9.9.9 (data 0.0.0-test)\n");
});

test("a dataset that cannot load exits 1 with the reason", () => {
  const out = runCli(["card", CARD], deps({ load: () => { throw new Error("build/dataset.json is missing; run npm run build"); } }));
  assert.equal(out.code, 1);
  assert.match(out.stderr, /build\/dataset\.json is missing/);
});

test("--dataset reaches the loader", () => {
  let asked: string | null = "unset";
  runCli(["card", CARD, "--dataset", "newer.json"], deps({ load: (path) => { asked = path; return file; } }));
  assert.equal(asked, "newer.json");
});

const withCarriers = (): DatasetFile => {
  const entities = world();
  entities["global/carriers/xa2"] = timeline("carrier", "global/carriers/xa2", carrierState("XA"));
  entities["global/carriers/xz"] = timeline("carrier", "global/carriers/xz", carrierState("XY"), [
    event("rebrand", "2026-06-01", [{ op: "set", path: "/iata", from: "XY", to: "XZ" }]),
  ]);
  return { ...file, entities };
};
const withCarrierFile = (...argv: string[]) => runCli(argv, deps({ load: withCarriers }));

test("an airline code nobody has exits 1", () => {
  const out = withCarrierFile("routes", "us/programs/test-points", "QQ");
  assert.equal(out.code, 1);
  assert.equal(out.stderr, 'No airline with code "QQ".\n');
});

test("an airline code shared by two carriers exits 1 and lists them", () => {
  const out = withCarrierFile("routes", "us/programs/test-points", "XA");
  assert.equal(out.code, 1);
  assert.equal(out.stderr, 'The code "XA" matches more than one airline: global/carriers/xa, global/carriers/xa2. Use the full id.\n');
});

test("an airline code resolves whatever date is asked for, including before the carrier's first state", () => {
  const out = withCarrierFile("routes", "us/programs/test-points", "XC", "--as-of", "2019-06-01");
  assert.equal(out.code, 0, out.stderr);
});

test("an airline code resolves through any iata the carrier has had", () => {
  assert.equal(withCarrierFile("routes", "us/programs/test-points", "XY").code, 0);
  assert.equal(withCarrierFile("routes", "us/programs/test-points", "XZ").code, 0);
});

test("a dataset that is not an object with the four fields exits 1 naming the missing one", () => {
  for (const [value, field] of [[{}, "version"], [{ version: "1" }, "today"], [{ version: "1", today: "2026-12-01" }, "entities"], [{ version: "1", today: "2026-12-01", entities: {} }, "redirects"]] as const) {
    for (const argv of [["card", CARD], ["--version"]]) {
      const out = runCli([...argv, "--dataset", "d.json"], deps({ load: () => value as unknown as DatasetFile }));
      assert.equal(out.code, 1);
      assert.equal(out.stderr, `d.json is not an open-points dataset.json (missing ${field}).\n`);
    }
  }
});

test("a dataset file that fails to load says which file and why", () => {
  const out = runCli(["card", CARD, "--dataset", "d.json"], deps({ load: () => { throw new Error("it is not valid JSON"); } }));
  assert.equal(out.stderr, "Could not read the dataset file d.json: it is not valid JSON\n");
});

test("USD prints as the site does and other currencies in their own digits", () => {
  const card = (annual_fee: Record<string, unknown>) => ({
    ...file,
    entities: { ...world(), [CARD]: timeline("card", CARD, cardState({ annual_fee })) },
  });
  const fee = (amount: number, currency: string) =>
    runCli(["card", CARD], deps({ load: () => card({ amount, currency, tax_included: null, first_year_waived: false, waiver_condition: null }) })).stdout;
  assert.match(fee(79500, "USD"), /^\/annual_fee\/amount: \$795$/m);
  assert.match(fee(79550, "USD"), /^\/annual_fee\/amount: \$795\.50$/m);
  assert.match(fee(30000, "JPY"), /^\/annual_fee\/amount: ¥30,000$/m);
});

const BEFORE_DATA = ["--as-of", "2019-06-01"];
const UNKNOWN_TOOLS: Array<[string, string[], string]> = [
  ["routes", ["routes", "us/programs/test-points", "XA"], "some of the programs, transfers, airlines and alliances"],
  ["award", ["award", XA_PROGRAM, "JFK", "HND", "--cabin", "business", "--carrier", "XA"], "the program, the airline, its award chart or an alliance"],
  ["eligibility", ["eligibility", CARD, "--history", "history.json"], "some of the rules, issuers and cards"],
];

for (const [name, argv, what] of UNKNOWN_TOOLS) {
  test(`${name} before the data's first record prints the unknown line and exits 0`, () => {
    const out = run(...argv, ...BEFORE_DATA);
    assert.equal(out.code, 0, out.stderr);
    assert.equal(out.stdout, `Unknown on Jun 1, 2019: open-points has no record of ${what} on this date.\n`);
  });

  test(`${name} --json before the data's first record prints null`, () => {
    const out = run(...argv, ...BEFORE_DATA, "--json");
    assert.equal(out.code, 0, out.stderr);
    assert.equal(out.stdout, "null\n");
  });
}

test("entity on a kind without names uses the id as its header", () => {
  const bonus = "us/transfer-bonuses/test-points/xa-miles-2026-11";
  const entities = {
    ...world(),
    [bonus]: { id: bonus, transfer: "us/transfers/test-points/xa-miles", percent: 30, start: "2026-11-01", end: "2026-11-30", targeted: false, sources: [] },
  };
  for (const id of ["global/taxonomy/categories", "global/geo/airports", bonus]) {
    const out = runCli(["entity", id], deps({ load: () => ({ ...file, entities }) }));
    assert.equal(out.code, 0, out.stderr);
    assert.deepEqual(lines(out.stdout).slice(0, 3), [id, id, "As of Dec 1, 2026 · new applicants"]);
  }
});
