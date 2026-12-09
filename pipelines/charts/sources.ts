import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import type { PageFetcher, Robots } from "../watch/live.js";
import { pageText } from "../partners/steps.js";
import type { StructuredAsk } from "./ask.js";
import type { ChartPage } from "./extract.js";
import { isPdfUrl, pdfText } from "./pdf.js";

export interface CuratedZone {
  countries: string[];
  regions: string[];
  regions_exclude: string[];
  airports_include: string[];
  airports_exclude: string[];
  source: string;
  note: string | null;
}

export type CuratedZones = Record<string, CuratedZone>;

export type Targets = Record<string, { name: string; pages: ChartPage[]; zones?: CuratedZones; zone_maps?: Record<string, CuratedZones> }>;

const curatedZoneSchema = z.strictObject({
  countries: z.array(z.string()).default([]),
  regions: z.array(z.string()).default([]),
  regions_exclude: z.array(z.string()).default([]),
  airports_include: z.array(z.string()).default([]),
  airports_exclude: z.array(z.string()).default([]),
  source: z.string().url(),
  note: z.string().nullable().default(null),
});

const ZONE_SLUG = /^[a-z0-9][a-z0-9-]*$/;

function checkCuratedZones(where: string, zones: CuratedZones): void {
  for (const [slug, zone] of Object.entries(zones)) {
    if (!ZONE_SLUG.test(slug)) throw new Error(`targets.json: ${where} curated zone key "${slug}" is not a slug (lower-case letters, digits and hyphens)`);
    const parsed = curatedZoneSchema.safeParse(zone);
    if (!parsed.success) throw new Error(`targets.json: ${where} curated zone "${slug}" is malformed: ${parsed.error.issues.map((i) => `${i.path.join(".") || "zone"} ${i.message}`).join("; ")}`);
    zones[slug] = parsed.data;
  }
}

const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function checkCuratedZoneMaps(program: string, maps: Record<string, CuratedZones>): void {
  for (const [name, zones] of Object.entries(maps)) {
    const where = `${program} zone map "${name}"`;
    if (!ZONE_SLUG.test(name)) throw new Error(`targets.json: ${where} is not a slug (lower-case letters, digits and hyphens), so no run's zone map name could match it`);
    if (!isPlainObject(zones)) throw new Error(`targets.json: ${where} must be an object of curated zones keyed by slug`);
    checkCuratedZones(where, zones);
  }
}

export function loadTargets(file: string): Targets {
  const targets = JSON.parse(readFileSync(file, "utf-8")) as Targets;
  for (const [program, entry] of Object.entries(targets)) {
    if (entry.zones !== undefined) checkCuratedZones(program, entry.zones);
    if (entry.zone_maps !== undefined) checkCuratedZoneMaps(program, entry.zone_maps);
  }
  return targets;
}

export function saveTargets(file: string, targets: Targets): void {
  const sorted = Object.fromEntries(Object.entries(targets).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(file, `${JSON.stringify(sorted, null, 2)}\n`);
}

export const SOURCE_SYSTEM_PROMPT = `You find pages that state one loyalty program's award prices. Use web search and web fetch.
Look first for the program's own award chart pages or PDFs, then established points-and-miles sites (for example One Mile at a Time, Frequent Miler, The Points Guy, Upgraded Points, View from the Wing).
Return up to 4 pages you fetched that state the prices themselves, not pages that only mention them. kind is "official-page" for the program's own site, "blog" for points sites, "forum" for forums such as FlyerTalk. render is true if the page shows its prices only after JavaScript runs.
If the program says it prices awards dynamically, return the page that says so.`;

const sourcesSchema = z.object({
  pages: z.array(z.object({ url: z.string(), kind: z.enum(["official-page", "blog", "forum"]), render: z.boolean() })),
});

export async function findChartSources(ask: StructuredAsk, programName: string, kind: "airline" | "hotel"): Promise<ChartPage[]> {
  const { pages } = await ask.ask({ system: SOURCE_SYSTEM_PROMPT, user: `Program: ${programName} (${kind})`, schema: sourcesSchema, where: `sources for ${programName}`, tools: "WebSearch,WebFetch" });
  return pages.filter((p) => p.url.startsWith("https://")).slice(0, 4);
}

export class RobotsSkip extends Error {}

async function checkRobots(robots: Robots, url: string): Promise<void> {
  let allowed: boolean;
  try {
    allowed = await robots.allowed(url);
  } catch (error) {
    throw new RobotsSkip(`robots.txt could not be checked: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!allowed) throw new RobotsSkip("robots.txt disallows it");
}

export async function readSource(page: ChartPage, deps: { fetcher: PageFetcher; renderer: { renderUrl(url: string): Promise<string> }; robots: Robots }): Promise<string> {
  await checkRobots(deps.robots, page.url);
  if (!isPdfUrl(page.url)) return pageText(page, deps.fetcher, deps.renderer);
  const response = await deps.fetcher.getBytes(page.url);
  if (response.status !== 200) throw new Error(`${page.url} returned HTTP ${response.status}`);
  return pdfText(response.bytes);
}

export function parseChartArgs(argv: string[]): { program: string; dryRun: boolean; via: "session" | "api" } {
  const usage = "Usage: npm run charts -- <program-id> [--dry-run] [--via session|api]";
  const viaIndex = argv.indexOf("--via");
  const via = viaIndex >= 0 ? argv[viaIndex + 1] : "session";
  if (via !== "session" && via !== "api") throw new Error(usage);
  const program = argv.find((a, i) => !a.startsWith("--") && (viaIndex < 0 || i !== viaIndex + 1));
  if (!program) throw new Error(usage);
  return { program, dryRun: argv.includes("--dry-run"), via };
}
