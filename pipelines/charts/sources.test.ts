import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AskRequest, StructuredAsk } from "./ask.js";
import { findChartSources, loadTargets, parseChartArgs, readSource, saveTargets } from "./sources.js";

const scripted = (output: unknown): StructuredAsk & { seen: AskRequest<unknown>[] } => {
  const seen: AskRequest<unknown>[] = [];
  return {
    seen,
    ask: async <T>(req: AskRequest<T>) => {
      seen.push(req as AskRequest<unknown>);
      return req.schema.parse(output);
    },
    report: () => ({ calls: 0, inputTokens: 0, outputTokens: 0, usd: 0, apiEquivalentUsd: 0 }),
  };
};

test("the finder searches the web and keeps up to four https pages", async () => {
  const ask = scripted({ pages: [
    { url: "https://www.aircanada.com/aeroplan/chart", kind: "official-page", render: true },
    { url: "http://insecure.example/chart", kind: "blog", render: false },
    { url: "https://a.example/1", kind: "blog", render: false },
    { url: "https://a.example/2", kind: "blog", render: false },
    { url: "https://a.example/3", kind: "forum", render: false },
    { url: "https://a.example/4", kind: "blog", render: false },
  ] });
  const pages = await findChartSources(ask, "Aeroplan", "airline");
  assert.equal(ask.seen[0].tools, "WebSearch,WebFetch");
  assert.deepEqual(pages.map((p) => p.url), ["https://www.aircanada.com/aeroplan/chart", "https://a.example/1", "https://a.example/2", "https://a.example/3"]);
});

test("targets round-trip through disk with sorted keys", () => {
  const file = join(mkdtempSync(join(tmpdir(), "targets-")), "targets.json");
  saveTargets(file, { "global/programs/b": { name: "B", pages: [] }, "global/programs/a": { name: "A", pages: [] } });
  assert.match(readFileSync(file, "utf-8"), /^\{\n  "global\/programs\/a"/);
  assert.deepEqual(Object.keys(loadTargets(file)), ["global/programs/a", "global/programs/b"]);
});

test("PDF links are read as PDFs; other pages through the fetcher", async () => {
  const calls: string[] = [];
  const deps = {
    fetcher: { get: async (url: string) => (calls.push(`get ${url}`), { status: 200, body: "<p>Business 75,000</p>", url, fetchedAt: "x" }) },
    renderer: { renderUrl: async (url: string) => (calls.push(`render ${url}`), "<p>rendered</p>") },
    fetchBytes: async (url: string) => (calls.push(`pdf ${url}`), { status: 404, bytes: new Uint8Array() }),
  };
  assert.match(await readSource({ url: "https://a.example/chart", kind: "blog", render: false }, deps as never), /Business 75,000/);
  await assert.rejects(readSource({ url: "https://a.example/chart.pdf", kind: "official-page", render: false }, deps as never), /HTTP 404/);
  assert.deepEqual(calls, ["get https://a.example/chart", "pdf https://a.example/chart.pdf"]);
});

test("the program id is found with or without --via", () => {
  assert.deepEqual(parseChartArgs(["global/programs/aeroplan"]), { program: "global/programs/aeroplan", via: "session", dryRun: false });
  assert.deepEqual(parseChartArgs(["global/programs/aeroplan", "--dry-run", "--via", "api"]), { program: "global/programs/aeroplan", via: "api", dryRun: true });
  assert.equal(parseChartArgs(["--via", "api", "global/programs/aeroplan"]).program, "global/programs/aeroplan");
});

test("bad arguments print the usage", () => {
  assert.throws(() => parseChartArgs(["--via", "web", "global/programs/aeroplan"]), /Usage/);
  assert.throws(() => parseChartArgs(["global/programs/aeroplan", "--via"]), /Usage/);
  assert.throws(() => parseChartArgs([]), /Usage/);
});

const targetsWith = (zones: unknown) => {
  const file = join(mkdtempSync(join(tmpdir(), "targets-")), "targets.json");
  writeFileSync(file, JSON.stringify({ "global/programs/a": { name: "A", pages: [], zones } }));
  return file;
};

test("a curated zone loads with missing lists defaulted to empty", () => {
  const loaded = loadTargets(targetsWith({ europe: { countries: ["DE", "FR"], source: "https://a.example/zones", note: null } }));
  assert.deepEqual(loaded["global/programs/a"].zones?.europe, { countries: ["DE", "FR"], regions: [], regions_exclude: [], airports_include: [], airports_exclude: [], source: "https://a.example/zones", note: null });
});

test("a curated zone without a source throws naming the program and zone", () => {
  assert.throws(() => loadTargets(targetsWith({ europe: { countries: ["DE"] } })), /global\/programs\/a.*europe.*source/);
});

test("a curated zone with a non-list member field throws naming the program and zone", () => {
  assert.throws(() => loadTargets(targetsWith({ europe: { countries: "DE", source: "https://a.example/zones" } })), /global\/programs\/a.*europe/);
});

test("a curated zone with an unknown key throws naming the program, zone and key", () => {
  assert.throws(() => loadTargets(targetsWith({ europe: { countries: ["JP"], airport_exclude: ["NRT"], source: "https://a.example/zones" } })), /global\/programs\/a.*europe.*airport_exclude/);
});

test("a curated zone key that is not a slug throws naming the program and key", () => {
  assert.throws(() => loadTargets(targetsWith({ "Asia 1": { countries: ["JP"], source: "https://a.example/zones" } })), /global\/programs\/a.*"Asia 1"/);
});
