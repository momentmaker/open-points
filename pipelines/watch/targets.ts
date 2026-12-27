import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { replay, type Timeline } from "../../src/replay.js";

export interface WatchTarget {
  kind: "card" | "program" | "chart";
  id: string;
  file: string;
  name: string;
  url: string;
  render: boolean;
  program: string | null;
  secondary?: boolean;
}

export interface SkipEntry {
  host?: string;
  url?: string;
  reason: string;
  since: string;
}

export interface HostsConfig {
  render: string[];
  skip?: SkipEntry[];
}

export interface SkippedTarget {
  target: WatchTarget;
  skip: SkipEntry;
}

export interface TargetLoad {
  targets: WatchTarget[];
  skipped: SkippedTarget[];
  complete: boolean;
  keep: Set<string>;
}

interface ChartLoad {
  charts: WatchTarget[];
  complete: boolean;
  keep: string[];
}

function jsonFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf-8" })
    .filter((f) => f.endsWith(".json"))
    .map((f) => join(dir, f))
    .sort();
}

function kindOf(file: string): WatchTarget["kind"] | null {
  if (/\/data\/[a-z]+\/cards\//.test(file)) return "card";
  if (/\/data\/[a-z]+\/programs\/[^/]+\.json$/.test(file)) return "program";
  return null;
}

type ChartPageEntry = { url: string; kind: string; render: boolean };
type ChartTargetsFile = Record<string, { name: string; pages?: ChartPageEntry[] }>;

const MAX_BLOGS_PER_CHART = 2;

function parseablePages(targetsFile: string, program: string, pages: ChartPageEntry[]): { page: ChartPageEntry; host: string }[] {
  return pages.flatMap((page) => {
    try {
      return [{ page, host: new URL(page.url).host }];
    } catch {
      console.warn(`${targetsFile}: ${program} has a page URL that does not parse: ${page.url}; skipped`);
      return [];
    }
  });
}

function chartTargets(root: string, hosts: HostsConfig, skips: SkipEntry[]): ChartLoad {
  const targetsFile = join(root, "pipelines/charts/targets.json");
  if (!existsSync(targetsFile)) return { charts: [], complete: true, keep: [] };
  let entries: ChartTargetsFile;
  try {
    entries = JSON.parse(readFileSync(targetsFile, "utf-8")) as ChartTargetsFile;
  } catch (error) {
    console.warn(`${targetsFile}: chart pages are not watched, the file could not be read: ${(error as Error).message}`);
    return { charts: [], complete: false, keep: [] };
  }
  const charts: WatchTarget[] = [];
  const keep: string[] = [];
  let complete = true;
  for (const [program, entry] of Object.entries(entries).sort(([a], [b]) => a.localeCompare(b))) {
    if (!Array.isArray(entry?.pages)) {
      console.warn(`${targetsFile}: ${program} has no pages list; skipped`);
      complete = false;
      continue;
    }
    const slug = program.slice(program.lastIndexOf("/") + 1);
    const file = ["award-charts", "hotel-charts"].map((folder) => `data/global/${folder}/${slug}.json`).find((f) => existsSync(join(root, f)));
    if (!file) {
      keep.push(...entry.pages.map((p) => p.url));
      continue;
    }
    const official = parseablePages(targetsFile, program, entry.pages.filter((p) => p.kind === "official-page"));
    const readableOfficial = official.filter(({ page }) => !skipFor(page.url, skips));
    const blogs = readableOfficial.length > 0 ? [] : parseablePages(targetsFile, program, entry.pages.filter((p) => p.kind === "blog")).slice(0, MAX_BLOGS_PER_CHART);
    for (const { page, host } of [...official, ...blogs]) {
      const secondary = page.kind === "blog";
      charts.push({
        kind: "chart",
        id: file.slice("data/".length, -".json".length),
        file,
        name: `${entry.name} award chart`,
        url: page.url,
        render: page.render || hosts.render.includes(host),
        program: null,
        ...(secondary ? { secondary: true } : {}),
      });
    }
  }
  return { charts, complete, keep };
}

function checkedSkips(skips: SkipEntry[]): SkipEntry[] {
  for (const entry of skips) {
    if (!entry.host && !entry.url) throw new Error(`watch/hosts.json: a skip entry needs a host or a url: ${JSON.stringify(entry)}`);
    if (!entry.reason?.trim() || !entry.since) throw new Error(`watch/hosts.json: the skip entry for ${entry.host ?? entry.url} needs a reason and a since date`);
  }
  return skips;
}

function skipFor(url: string, skips: SkipEntry[]): SkipEntry | undefined {
  const host = new URL(url).host;
  return skips.find((entry) => entry.url === url || entry.host === host);
}

export function watchTargets(root: string, hosts: HostsConfig): WatchTarget[] {
  return loadWatchTargets(root, hosts).targets;
}

export function loadWatchTargets(root: string, hosts: HostsConfig): TargetLoad {
  const skips = checkedSkips(hosts.skip ?? []);
  const cards: WatchTarget[] = [];
  const programs: WatchTarget[] = [];
  for (const path of jsonFiles(join(root, "data"))) {
    const kind = kindOf(path);
    if (!kind) continue;
    const timeline = JSON.parse(readFileSync(path, "utf-8")) as Timeline;
    const state = replay(timeline, "new").state as { name?: { en: string }; program?: string; status?: string; links?: { official?: string | null; terms?: string | null } };
    if (kind === "card" && state.status !== undefined && state.status !== "active") continue;
    const urls = [state.links?.official, kind === "card" ? state.links?.terms : null].filter((u): u is string => typeof u === "string");
    for (const url of urls) {
      (kind === "card" ? cards : programs).push({
        kind,
        id: timeline.id,
        file: relative(root, path),
        name: state.name?.en ?? timeline.id,
        url,
        render: hosts.render.includes(new URL(url).host),
        program: kind === "card" ? (state.program ?? null) : null,
      });
    }
  }
  const earnedInto = new Set(cards.map((c) => c.program));
  const { charts, complete, keep } = chartTargets(root, hosts, skips);
  const targets: WatchTarget[] = [];
  const skipped: SkippedTarget[] = [];
  for (const target of [...cards, ...programs.filter((p) => earnedInto.has(p.id)), ...charts]) {
    const skip = skipFor(target.url, skips);
    if (skip) skipped.push({ target, skip });
    else targets.push(target);
  }
  return { targets, skipped, complete, keep: new Set(keep) };
}
