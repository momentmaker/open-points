import { join } from "node:path";
import { validate } from "../src/validate.js";

const issues = validate(join(import.meta.dirname, "..", "data"));
for (const issue of issues) console.error(`${issue.file}: ${issue.message}`);
if (issues.length > 0) {
  console.error(`\n${issues.length} issue(s) found.`);
  process.exit(1);
}
console.log("All data is valid.");
