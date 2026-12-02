import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Timeline } from "../src/replay.js";
import { collectEntries, toAtom, toJsonFeed } from "../pipelines/feeds/changes.js";

const root = join(import.meta.dirname, "..");
const dataDir = join(root, "data");
const timelines = readdirSync(dataDir, { recursive: true, encoding: "utf-8" })
  .filter((f) => f.endsWith(".json") && !f.startsWith("global/"))
  .sort()
  .map((f) => JSON.parse(readFileSync(join(dataDir, f), "utf-8")) as Timeline)
  .filter((t) => Array.isArray(t.events));
const entries = collectEntries(timelines);
mkdirSync(join(root, "feeds"), { recursive: true });
writeFileSync(join(root, "feeds/changes.atom"), toAtom(entries));
writeFileSync(join(root, "feeds/changes.json"), toJsonFeed(entries));
console.log(`${entries.length} entries written to feeds/`);
