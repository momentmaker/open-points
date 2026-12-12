import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCliArgs } from "./args.js";

const usage = (argv: string[]) => {
  const parsed = parseCliArgs(argv);
  assert.ok("usage" in parsed, `expected usage for ${argv.join(" ")}`);
  return parsed.usage;
};

test("a command with its positionals and flags parses", () => {
  assert.deepEqual(parseCliArgs(["card", "us/cards/a/b", "--json", "--as-of", "2026-02-01"]), {
    command: "card",
    positionals: ["us/cards/a/b"],
    flags: { json: true, "as-of": "2026-02-01" },
  });
});

test("an unknown flag gives usage", () => {
  assert.match(usage(["card", "x", "--nope"]), /--nope/);
});

test("an unknown command gives usage", () => {
  assert.match(usage(["frobnicate"]), /frobnicate/);
});

test("no command gives usage", () => {
  assert.match(usage([]), /command/i);
});

test("a missing positional gives usage", () => {
  assert.match(usage(["card"]), /card/);
  assert.match(usage(["routes", "us/programs/a"]), /routes/);
});

test("an extra positional gives usage", () => {
  assert.match(usage(["card", "a", "b"]), /too many/i);
});

test("--as-of 2026-02-30 gives usage", () => {
  assert.match(usage(["card", "x", "--as-of", "2026-02-30"]), /--as-of/);
});

test("--audience other gives usage", () => {
  assert.match(usage(["card", "x", "--audience", "other"]), /--audience/);
});

test("a flag value missing at the end of argv gives usage", () => {
  assert.match(usage(["card", "x", "--as-of"]), /--as-of/);
});

test("a flag value that is another flag gives usage", () => {
  assert.match(usage(["card", "x", "--as-of", "--json"]), /--as-of/);
});

test("a flag that belongs to another command gives usage", () => {
  assert.match(usage(["card", "x", "--cabin", "business"]), /--cabin/);
});

test("award needs its cabin and carrier", () => {
  assert.match(usage(["award", "p", "JFK", "HND", "--carrier", "NH"]), /--cabin/);
  assert.match(usage(["award", "p", "JFK", "HND", "--cabin", "business"]), /--carrier/);
});

test("eligibility needs --history", () => {
  assert.match(usage(["eligibility", "c"]), /--history/);
});

test("a bad cabin, limit or max-hops gives usage", () => {
  assert.match(usage(["award", "p", "A", "B", "--cabin", "coach", "--carrier", "NH"]), /--cabin/);
  assert.match(usage(["search", "x", "--limit", "0"]), /--limit/);
  assert.match(usage(["routes", "a", "b", "--max-hops", "two"]), /--max-hops/);
});

test("--help and --version need no command", () => {
  assert.deepEqual(parseCliArgs(["--help"]), { command: "", positionals: [], flags: { help: true } });
  assert.deepEqual(parseCliArgs(["--version"]), { command: "", positionals: [], flags: { version: true } });
});

test("search takes several words as one text", () => {
  const parsed = parseCliArgs(["search", "chase", "sapphire"]);
  assert.ok(!("usage" in parsed));
  assert.deepEqual(parsed.positionals, ["chase", "sapphire"]);
});

test("a value flag given twice gives usage instead of keeping the last one", () => {
  assert.equal(usage(["card", "us/cards/a/b", "--as-of", "2026-01-01", "--as-of", "2026-02-01"]), "--as-of is given more than once.");
});

test("a boolean flag given twice is the same as once", () => {
  assert.deepEqual(parseCliArgs(["card", "us/cards/a/b", "--json", "--json"]), { command: "card", positionals: ["us/cards/a/b"], flags: { json: true } });
});
