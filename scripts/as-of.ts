import { readFileSync } from "node:fs";
import { join } from "node:path";
import { asOf, type Audience, type Timeline } from "../src/replay.js";

const [id, date, audience = "new"] = process.argv.slice(2);
if (!id || !date || (audience !== "new" && audience !== "existing")) {
  console.error("Usage: npm run as-of -- <id> <YYYY-MM-DD> [new|existing]");
  process.exit(1);
}
const timeline = JSON.parse(readFileSync(join(import.meta.dirname, "..", "data", `${id}.json`), "utf-8")) as Timeline;
console.log(JSON.stringify(asOf(timeline, date, audience as Audience), null, 2));
