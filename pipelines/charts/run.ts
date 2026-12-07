import type { Airport } from "../../src/geo.js";
import { isValidFullDate } from "../../src/dates.js";
import { replay, type Timeline } from "../../src/replay.js";
import type { StructuredAsk } from "./ask.js";
import { compareAwardRuns, compareHotelRuns, unionZones } from "./compare.js";
import { chartSources, checkAwardPrices, checkDisagreements, checkHotelPrices, checkZones, type UnfoundPrice } from "./check.js";
import { extractAward, extractHotel, toAwardState, toHotelState, type AwardExtraction, type ReadPage } from "./extract.js";
import { chartTimeline } from "./records.js";
import { awardMarkdown, hotelMarkdown } from "./report.js";

export interface SkippedPage {
  url: string;
  reason: string;
}

function notices(input: { existing: Timeline | null; skipped: SkippedPage[]; today: string }, pricing: string, dates: { effective: string | null; effective_future: string | null }, dynamicCarriers: string[] = []): string[] {
  const before = input.existing ? (replay(input.existing, "new").state as { pricing?: string; dynamic_carriers?: string[] }) : undefined;
  const lines = before?.pricing === "chart" && pricing !== "chart" ? [`This replaces a fixed award chart with pricing ${pricing}; confirm the program really changed`] : [];
  for (const carrier of before?.dynamic_carriers ?? []) {
    if (!dynamicCarriers.includes(carrier)) lines.push(`${carrier} is no longer listed as priced dynamically; it will now be priced from the chart`);
  }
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
  runs?: number;
}): Promise<{ timeline: Timeline | null; markdown: string }> {
  const runs = input.runs ?? 1;
  const texts = input.pages.map((p) => p.text);
  const id = `global/${input.kind === "award-chart" ? "award-charts" : "hotel-charts"}/${input.program.slice(input.program.lastIndexOf("/") + 1)}`;
  if (input.kind === "award-chart") {
    const raw = await extractAward(input.ask, input.programName, input.today, input.pages);
    const priced = checkAwardPrices(raw, texts);
    const firstZoned = checkZones(priced.extraction, texts);
    const convert = (extraction: AwardExtraction, unfound: UnfoundPrice[]) => toAwardState(extraction, input.program, input.knownCarriers, input.airports, unfound);
    let zoned = firstZoned;
    let runNotices: string[] = [];
    if (runs >= 2) {
      const raw2 = await extractAward(input.ask, input.programName, input.today, input.pages);
      const priced2 = checkAwardPrices(raw2, texts);
      const zoned2 = checkZones(priced2.extraction, texts);
      const union = unionZones(firstZoned.extraction, zoned2.extraction);
      zoned = { ...firstZoned, extraction: union.extraction };
      runNotices = [...union.notices, ...compareAwardRuns(convert(firstZoned.extraction, priced.unfound).state, convert(zoned2.extraction, priced2.unfound).state)];
    }
    const { state, dropped } = convert(zoned.extraction, priced.unfound);
    if (state.pricing === "chart" && (state.tables ?? []).length === 0) throw new Error(`${input.programName}: no usable prices found on the pages`);
    const used = [...zoned.extraction.tables.flatMap((t) => t.rows.map((r) => r.page)), ...zoned.extraction.quotes.map((q) => q.page)];
    const sources = chartSources(used, zoned.extraction.quotes, input.pages, input.today);
    if (sources.length === 0) throw new Error(`${input.programName}: no page supports the chart; check the sources`);
    const findings = { notices: [...notices(input, state.pricing, raw, state.dynamic_carriers), ...runNotices], unfound: priced.unfound, removed: zoned.removed, dropped, disagreements: checkDisagreements(raw, texts) };
    return { timeline: chartTimeline({ kind: input.kind, id, existing: input.existing, state: state as never, sources, effective: raw.effective, today: input.today }), markdown: awardMarkdown(input.programName, input.pages, state, findings) };
  }
  const raw = await extractHotel(input.ask, input.programName, input.today, input.pages);
  const priced = checkHotelPrices(raw, texts);
  const { state, dropped } = toHotelState(priced.extraction, input.program);
  let runNotices: string[] = [];
  if (runs >= 2) {
    const raw2 = await extractHotel(input.ask, input.programName, input.today, input.pages);
    runNotices = compareHotelRuns(state, toHotelState(checkHotelPrices(raw2, texts).extraction, input.program).state);
  }
  if (state.pricing === "chart" && state.categories === null) throw new Error(`${input.programName}: no category prices found on the pages`);
  const used = [...priced.extraction.categories.map((c) => c.page), ...priced.extraction.quotes.map((q) => q.page)];
  const sources = chartSources(used, priced.extraction.quotes, input.pages, input.today);
  if (sources.length === 0) throw new Error(`${input.programName}: no page supports the chart; check the sources`);
  const findings = { notices: [...notices(input, state.pricing, raw), ...runNotices], unfound: priced.unfound, removed: [], dropped, disagreements: [] };
  return { timeline: chartTimeline({ kind: input.kind, id, existing: input.existing, state: state as never, sources, effective: raw.effective, today: input.today }), markdown: hotelMarkdown(input.programName, input.pages, state, findings) };
}
