import { appendFileSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DiskCache } from "../pipelines/fetch/cache.js";
import { PoliteFetcher } from "../pipelines/fetch/http.js";
import { RobotsGate } from "../pipelines/leads/robots.js";
import { PlaywrightRenderer } from "../pipelines/render/playwright.js";
import { LivePageReader } from "../pipelines/watch/live.js";
import { watchTargets, type HostsConfig } from "../pipelines/watch/targets.js";

const root = join(import.meta.dirname, "..");
const hosts = JSON.parse(readFileSync(join(root, "watch/hosts.json"), "utf-8")) as HostsConfig;
const fetcher = new PoliteFetcher({ cache: new DiskCache(mkdtempSync(join(tmpdir(), "watch-access-"))) });
const renderer = new PlaywrightRenderer();
const reader = new LivePageReader(fetcher, renderer, new RobotsGate(fetcher));
const rows = ["| Page | Rendered | Result | Characters |", "|---|---|---|---|"];
let failures = 0;
try {
  for (const target of watchTargets(root, hosts)) {
    const read = await reader.read(target);
    if (!read.ok) failures += 1;
    rows.push(`| ${target.url} | ${target.render ? "yes" : "no"} | ${read.ok ? "ok" : read.reason} | ${read.ok ? read.text.length : 0} |`);
  }
} finally {
  await renderer.close();
}
const report = rows.join("\n");
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report}\n`);
if (failures > 0) {
  console.error(`${failures} page(s) could not be read`);
  process.exitCode = 1;
}
