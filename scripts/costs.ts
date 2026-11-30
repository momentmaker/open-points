import { join } from "node:path";
import { readCostLog, summarizeLog } from "../pipelines/cost/cost.js";

const entries = readCostLog(join(import.meta.dirname, "..", ".cache", "costs.jsonl"));
if (entries.length === 0) {
  console.log("No paid runs recorded yet (.cache/costs.jsonl is empty).");
} else {
  for (const line of summarizeLog(entries)) console.log(line);
}
