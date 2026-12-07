import { replay, type Timeline } from "../../src/replay.js";
import type { StructuredAsk } from "./ask.js";
import { chartSources, checkAwardPrices, checkDisagreements, checkHotelPrices, checkZones } from "./check.js";
import { extractAward, extractHotel, toAwardState, toHotelState, type ReadPage } from "./extract.js";
import { chartTimeline } from "./records.js";
import { awardMarkdown, hotelMarkdown } from "./report.js";

export interface SkippedPage {
  url: string;
  reason: string;
}

function notices(existing: Timeline | null, pricing: string, skipped: SkippedPage[]): string[] {
  const before = existing ? (replay(existing, "new").state as { pricing?: string }).pricing : undefined;
  const replaced = before === "chart" && pricing !== "chart" ? [`This replaces a fixed award chart with pricing ${pricing}; confirm the program really changed`] : [];
  return [...replaced, ...skipped.map((page) => `${page.url} could not be read: ${page.reason}`)];
}

export async function buildChart(input: {
  program: string;
  programName: string;
  kind: "award-chart" | "hotel-chart";
  pages: ReadPage[];
  ask: StructuredAsk;
  knownCarriers: Set<string>;
  existing: Timeline | null;
  skipped: SkippedPage[];
  today: string;
}): Promise<{ timeline: Timeline | null; markdown: string }> {
  const texts = input.pages.map((p) => p.text);
  const id = `global/${input.kind === "award-chart" ? "award-charts" : "hotel-charts"}/${input.program.slice(input.program.lastIndexOf("/") + 1)}`;
  if (input.kind === "award-chart") {
    const raw = await extractAward(input.ask, input.programName, input.pages);
    const priced = checkAwardPrices(raw, texts);
    const zoned = checkZones(priced.extraction, texts);
    const { state, dropped } = toAwardState(zoned.extraction, input.program, input.knownCarriers);
    if (state.pricing === "chart" && (state.tables ?? []).length === 0) throw new Error(`${input.programName}: no usable prices found on the pages`);
    const used = [...zoned.extraction.tables.flatMap((t) => t.rows.map((r) => r.page)), ...zoned.extraction.quotes.map((q) => q.page)];
    const sources = chartSources(used, zoned.extraction.quotes, input.pages, input.today);
    if (sources.length === 0) throw new Error(`${input.programName}: no page supports the chart; check the sources`);
    const findings = { notices: notices(input.existing, state.pricing, input.skipped), unfound: priced.unfound, removed: zoned.removed, dropped, disagreements: checkDisagreements(raw, texts) };
    return { timeline: chartTimeline({ kind: input.kind, id, existing: input.existing, state: state as never, sources, effective: raw.effective, today: input.today }), markdown: awardMarkdown(input.programName, input.pages, state, findings) };
  }
  const raw = await extractHotel(input.ask, input.programName, input.pages);
  const priced = checkHotelPrices(raw, texts);
  const { state, dropped } = toHotelState(priced.extraction, input.program);
  if (state.pricing === "chart" && state.categories === null) throw new Error(`${input.programName}: no category prices found on the pages`);
  const used = [...priced.extraction.categories.map((c) => c.page), ...priced.extraction.quotes.map((q) => q.page)];
  const sources = chartSources(used, priced.extraction.quotes, input.pages, input.today);
  if (sources.length === 0) throw new Error(`${input.programName}: no page supports the chart; check the sources`);
  const findings = { notices: notices(input.existing, state.pricing, input.skipped), unfound: priced.unfound, removed: [], dropped, disagreements: [] };
  return { timeline: chartTimeline({ kind: input.kind, id, existing: input.existing, state: state as never, sources, effective: raw.effective, today: input.today }), markdown: hotelMarkdown(input.programName, input.pages, state, findings) };
}
