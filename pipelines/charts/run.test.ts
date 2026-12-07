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
