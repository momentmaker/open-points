import { test } from "node:test";
import assert from "node:assert/strict";
import type { Timeline } from "../../src/replay.js";
import { awardChartState, timeline } from "../../src/test-fixtures.js";
import type { AskRequest, StructuredAsk } from "./ask.js";
import { extraction } from "./fixtures.js";
import { buildChart } from "./run.js";

const askReturning = (output: unknown): StructuredAsk => ({
  ask: async <T>(req: AskRequest<T>) => req.schema.parse(output),
  report: () => ({ calls: 1, inputTokens: 0, outputTokens: 0, usd: 0, apiEquivalentUsd: 0 }),
});

const pages = [{ url: "https://air.example/chart", kind: "official-page" as const, render: false, text: "North America to Japan. Economy 35,000. Business 75,000. Business 75,000 Canada" }];

test("buildChart checks, converts and writes a new chart with an official source", async () => {
  const { timeline, markdown } = await buildChart({
    program: "global/programs/aeroplan",
    programName: "Aeroplan",
    kind: "award-chart",
    pages,
    ask: askReturning(extraction()),
    knownCarriers: new Set(["global/carriers/lh"]),
    existing: null,
    skipped: [],
    today: "2026-12-08",
  });
  assert.equal(timeline?.id, "global/award-charts/aeroplan");
  assert.equal((timeline?.initial.state as any).tables[0].rows[0].prices.business, 75000);
  assert.deepEqual(timeline?.initial.sources.map((s) => s.type), ["primary"]);
  assert.match(markdown, /## Aeroplan award chart/);
});

test("buildChart refuses a chart no page supports", async () => {
  const base = extraction();
  const empty = extraction({ quotes: [], tables: [{ ...base.tables[0], rows: base.tables[0].rows.map((r) => ({ ...r, page: 7 })) }] });
  await assert.rejects(
    buildChart({ program: "global/programs/aeroplan", programName: "Aeroplan", kind: "award-chart", pages, ask: askReturning(empty), knownCarriers: new Set(), existing: null, skipped: [], today: "2026-12-08" }),
    /no page/,
  );
});

test("buildChart refuses a chart whose tables have no rows", async () => {
  const base = extraction();
  const rowless = extraction({ tables: [{ ...base.tables[0], rows: [] }] });
  await assert.rejects(
    buildChart({ program: "global/programs/aeroplan", programName: "Aeroplan", kind: "award-chart", pages, ask: askReturning(rowless), knownCarriers: new Set(), existing: null, skipped: [], today: "2026-12-08" }),
    /no usable prices/,
  );
});

const awardRun = (output: unknown, over: { existing?: Timeline | null; skipped?: { url: string; reason: string }[] } = {}) =>
  buildChart({ program: "global/programs/aeroplan", programName: "Aeroplan", kind: "award-chart", pages, ask: askReturning(output), knownCarriers: new Set(), existing: null, skipped: [], today: "2026-12-08", ...over });

test("replacing a fixed chart with unknown pricing is the first thing to check", async () => {
  const existing = timeline("award-chart", "global/award-charts/aeroplan", awardChartState({ program: "global/programs/aeroplan" })) as Timeline;
  const { markdown } = await awardRun(extraction({ pricing: "unknown" }), { existing });
  assert.match(markdown, /### Check these\n\n- This replaces a fixed award chart with pricing unknown; confirm the program really changed\n/);
});

test("source pages that could not be read are listed to check", async () => {
  const { markdown } = await awardRun(extraction(), { skipped: [{ url: "https://air.example/partners.pdf", reason: "HTTP 403" }] });
  assert.match(markdown, /- https:\/\/air\.example\/partners\.pdf could not be read: HTTP 403/);
});

test("a future effective date is dated today and flagged", async () => {
  const { timeline: written, markdown } = await awardRun(extraction({ effective: "2099-01-01" }));
  assert.equal(written?.initial.effective, "2026-12-08");
  assert.match(markdown, /- The page's effective date 2099-01-01 is in the future; the record is dated today/);
});

test("a page announcing a future chart is flagged to rerun from that date", async () => {
  const { markdown } = await awardRun(extraction({ effective_future: "2027-03-01" }));
  assert.match(markdown, /- A page announces a new chart from 2027-03-01; rerun on or after that date/);
});

test("an announced chart date that is not a full date is ignored", async () => {
  const { markdown } = await awardRun(extraction({ effective_future: "soon" }));
  assert.doesNotMatch(markdown, /announces a new chart/);
});

test("an announced chart date that is not after today is ignored", async () => {
  const { markdown } = await awardRun(extraction({ effective_future: "2020-01-01" }));
  assert.doesNotMatch(markdown, /announces a new chart/);
});

test("a hotel page announcing a future chart is flagged too", async () => {
  const hotel = { pricing: "chart", categories: [{ category: "1", prices: [{ season: "Standard", points: 35000 }], page: 0 }], dynamic_floor: null, dynamic_cap: null, notes: { free_night: null, other: null }, effective: null, effective_future: "2027-03-01", quotes: [] };
  const { markdown } = await buildChart({ program: "global/programs/hotel-points", programName: "Hotel Points", kind: "hotel-chart", pages, ask: askReturning(hotel), knownCarriers: new Set(), existing: null, skipped: [], today: "2026-12-08" });
  assert.match(markdown, /- A page announces a new chart from 2027-03-01; rerun on or after that date/);
});
