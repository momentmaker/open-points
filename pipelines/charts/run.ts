import type { Airport } from "../../src/geo.js";
import { isValidFullDate } from "../../src/dates.js";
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

function notices(input: { existing: Timeline | null; skipped: SkippedPage[]; today: string }, pricing: string, dates: { effective: string | null; effective_future: string | null }): string[] {
  const before = input.existing ? (replay(input.existing, "new").state as { pricing?: string }).pricing : undefined;
  const lines = before === "chart" && pricing !== "chart" ? [`This replaces a fixed award chart with pricing ${pricing}; confirm the program really changed`] : [];
  if (dates.effective_future !== null && isValidFullDate(dates.effective_future) && dates.effective_future > input.today) lines.push(`A page announces a new chart from ${dates.effective_future}; rerun on or after that date`);
  if (dates.effective !== null && isValidFullDate(dates.effective) && dates.effective > input.today) lines.push(`The page's effective date ${dates.effective} is in the future; the record is dated today`);
  return [...lines, ...input.skipped.map((page) => `${page.url} could not be read: ${page.reason}`)];
}

export async function buildChart(input: {
  program: string;
  programName: string;
  kind: "award-chart" | "hotel-chart";
  pages: ReadPage[];
  ask: StructuredAsk;
  knownCarriers: Set<string>;
  airports?: Map<string, Airport>;
  existing: Timeline | null;
  skipped: SkippedPage[];
  today: string;
}): Promise<{ timeline: Timeline | null; markdown: string }> {
  const texts = input.pages.map((p) => p.text);
  const id = `global/${input.kind === "award-chart" ? "award-charts" : "hotel-charts"}/${input.program.slice(input.program.lastIndexOf("/") + 1)}`;
  if (input.kind === "award-chart") {
    const raw = await extractAward(input.ask, input.programName, input.today, input.pages);
    const priced = checkAwardPrices(raw, texts);
    const zoned = checkZones(priced.extraction, texts);
    const { state, dropped } = toAwardState(zoned.extraction, input.program, input.knownCarriers, input.airports, priced.unfound);
    if (state.pricing === "chart" && (state.tables ?? []).length === 0) throw new Error(`${input.programName}: no usable prices found on the pages`);
    const used = [...zoned.extraction.tables.flatMap((t) => t.rows.map((r) => r.page)), ...zoned.extraction.quotes.map((q) => q.page)];
    const sources = chartSources(used, zoned.extraction.quotes, input.pages, input.today);
    if (sources.length === 0) throw new Error(`${input.programName}: no page supports the chart; check the sources`);
    const findings = { notices: notices(input, state.pricing, raw), unfound: priced.unfound, removed: zoned.removed, dropped, disagreements: checkDisagreements(raw, texts) };
    return { timeline: chartTimeline({ kind: input.kind, id, existing: input.existing, state: state as never, sources, effective: raw.effective, today: input.today }), markdown: awardMarkdown(input.programName, input.pages, state, findings) };
  }
  const raw = await extractHotel(input.ask, input.programName, input.today, input.pages);
  const priced = checkHotelPrices(raw, texts);
  const { state, dropped } = toHotelState(priced.extraction, input.program);
  if (state.pricing === "chart" && state.categories === null) throw new Error(`${input.programName}: no category prices found on the pages`);
  const used = [...priced.extraction.categories.map((c) => c.page), ...priced.extraction.quotes.map((q) => q.page)];
  const sources = chartSources(used, priced.extraction.quotes, input.pages, input.today);
  if (sources.length === 0) throw new Error(`${input.programName}: no page supports the chart; check the sources`);
  const findings = { notices: notices(input, state.pricing, raw), unfound: priced.unfound, removed: [], dropped, disagreements: [] };
  return { timeline: chartTimeline({ kind: input.kind, id, existing: input.existing, state: state as never, sources, effective: raw.effective, today: input.today }), markdown: hotelMarkdown(input.programName, input.pages, state, findings) };
}
