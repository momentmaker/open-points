import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { formatJson } from "../src/canonical.js";

const dataDir = join(import.meta.dirname, "..", "data");
if (!existsSync(dataDir)) {
  console.error("data/ not found");
  process.exit(1);
}

let changed = 0;
let failed = false;
for (const rel of readdirSync(dataDir, { recursive: true, encoding: "utf8" })) {
  if (!rel.endsWith(".json")) continue;
  const path = join(dataDir, rel);
  const text = readFileSync(path, "utf-8");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    console.error(`data/${rel}: invalid JSON (${(e as Error).message})`);
    failed = true;
    continue;
  }
  const formatted = formatJson(json);
  if (formatted !== text) {
    writeFileSync(path, formatted);
    console.log(`formatted data/${rel}`);
    changed += 1;
  }
}
console.log(`${changed} file(s) changed.`);
if (failed) process.exit(1);
