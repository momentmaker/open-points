import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AskRequest, StructuredAsk } from "./ask.js";
import { findChartSources, loadTargets, parseChartArgs, readSource, RobotsSkip, saveTargets } from "./sources.js";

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

const readDeps = (opts: { allowed?: (url: string) => boolean; robotsError?: boolean; pdfStatus?: number } = {}) => {
  const calls: string[] = [];
  const deps = {
    fetcher: {
      get: async (url: string) => (calls.push(`get ${url}`), { status: 200, body: "<p>Business 75,000</p>", url, fetchedAt: "x" }),
      getBytes: async (url: string) => (calls.push(`pdf ${url}`), { status: opts.pdfStatus ?? 404, bytes: new Uint8Array() }),
    },
    renderer: { renderUrl: async (url: string) => (calls.push(`render ${url}`), "<p>rendered</p>") },
    robots: {
      allowed: async (url: string) => {
        calls.push(`robots ${url}`);
        if (opts.robotsError) throw new Error("timeout");
        return (opts.allowed ?? (() => true))(url);
      },
    },
  };
  return { calls, deps };
};

const page = (url: string, render = false) => ({ url, kind: "blog" as const, render });

test("PDF links are read as PDFs through the polite fetcher; other pages through the fetcher", async () => {
  const { calls, deps } = readDeps();
  assert.match(await readSource(page("https://a.example/chart"), deps as never), /Business 75,000/);
  await assert.rejects(readSource(page("https://a.example/chart.pdf"), deps as never), /HTTP 404/);
  assert.deepEqual(calls, ["robots https://a.example/chart", "get https://a.example/chart", "robots https://a.example/chart.pdf", "pdf https://a.example/chart.pdf"]);
});

test("a rendered page is checked against robots.txt before it is rendered", async () => {
  const { calls, deps } = readDeps();
  await readSource(page("https://a.example/chart", true), deps as never);
  assert.deepEqual(calls, ["robots https://a.example/chart", "render https://a.example/chart"]);
});

test("a page robots.txt disallows is never fetched or rendered", async () => {
  for (const target of [page("https://a.example/chart"), page("https://a.example/chart", true), page("https://a.example/chart.pdf")]) {
    const { calls, deps } = readDeps({ allowed: () => false });
    await assert.rejects(readSource(target, deps as never), (error) => error instanceof RobotsSkip && error.message === "robots.txt disallows it");
    assert.deepEqual(calls, [`robots ${target.url}`]);
  }
});

test("a robots.txt lookup failure skips the page without fetching it", async () => {
  for (const target of [page("https://a.example/chart"), page("https://a.example/chart.pdf")]) {
    const { calls, deps } = readDeps({ robotsError: true });
    await assert.rejects(readSource(target, deps as never), (error) => error instanceof RobotsSkip && /robots\.txt could not be checked: timeout/.test(error.message));
    assert.deepEqual(calls, [`robots ${target.url}`]);
  }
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

const targetsWithMaps = (zoneMaps: unknown) => {
  const file = join(mkdtempSync(join(tmpdir(), "targets-")), "targets.json");
  writeFileSync(file, JSON.stringify({ "global/programs/a": { name: "A", pages: [], zone_maps: zoneMaps } }));
  return file;
};

test("a curated zone map loads with missing lists defaulted to empty", () => {
  const loaded = loadTargets(targetsWithMaps({ oneworld: { london: { airports_include: ["LHR"], source: "https://a.example/zones" } } }));
  assert.deepEqual(loaded["global/programs/a"].zone_maps?.oneworld.london, { countries: [], regions: [], regions_exclude: [], airports_include: ["LHR"], airports_exclude: [], source: "https://a.example/zones", note: null });
});

test("a malformed zone in a curated zone map throws naming the program, map and zone", () => {
  assert.throws(() => loadTargets(targetsWithMaps({ oneworld: { london: { airports_include: ["LHR"] } } })), /global\/programs\/a.*zone map "oneworld".*"london".*source/);
});

test("a curated zone map name that is not a slug throws naming the program and name", () => {
  assert.throws(() => loadTargets(targetsWithMaps({ Oneworld: { london: { airports_include: ["LHR"], source: "https://a.example/zones" } } })), /global\/programs\/a.*zone map "Oneworld".*slug/);
});

test("a zone key in a curated zone map that is not a slug throws naming the program, map and key", () => {
  assert.throws(() => loadTargets(targetsWithMaps({ oneworld: { London: { airports_include: ["LHR"], source: "https://a.example/zones" } } })), /global\/programs\/a.*zone map "oneworld".*"London".*slug/);
});

test("a curated zone map that is not an object of zones throws naming the program and map", () => {
  assert.throws(() => loadTargets(targetsWithMaps({ oneworld: ["london"] })), /global\/programs\/a.*zone map "oneworld"/);
});
