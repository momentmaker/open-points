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
}

export interface HostsConfig {
  render: string[];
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

export function watchTargets(root: string, hosts: HostsConfig): WatchTarget[] {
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
  const charts: WatchTarget[] = [];
  const targetsFile = join(root, "pipelines/charts/targets.json");
  const chartTargets = existsSync(targetsFile) ? (JSON.parse(readFileSync(targetsFile, "utf-8")) as Record<string, { name: string; pages: { url: string; kind: string; render: boolean }[] }>) : {};
  for (const [program, entry] of Object.entries(chartTargets).sort(([a], [b]) => a.localeCompare(b))) {
    const slug = program.slice(program.lastIndexOf("/") + 1);
    const file = ["award-charts", "hotel-charts"].map((folder) => `data/global/${folder}/${slug}.json`).find((f) => existsSync(join(root, f)));
    if (!file) continue;
    for (const page of entry.pages.filter((p) => p.kind === "official-page")) {
      charts.push({ kind: "chart", id: file.slice("data/".length, -".json".length), file, name: `${entry.name} award chart`, url: page.url, render: page.render || hosts.render.includes(new URL(page.url).host), program: null });
    }
  }
  return [...cards, ...programs.filter((p) => earnedInto.has(p.id)), ...charts];
}
