import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { buildOutputs } from "../src/build.js";
import { loadDataset } from "../src/dataset.js";
import { isValidFullDate } from "../src/dates.js";
import { loadRedirects } from "../src/redirects.js";
import { validate } from "../src/validate.js";

const root = join(import.meta.dirname, "..");
const dataDir = join(root, "data");
const flag = process.argv.indexOf("--today");
const today = flag >= 0 ? process.argv[flag + 1] : new Date().toISOString().slice(0, 10);
if (!today || !isValidFullDate(today)) {
  console.error(`--today must be a YYYY-MM-DD date, got "${today}"`);
  process.exit(1);
}

const issues = validate(dataDir, { today });
if (issues.length > 0) {
  for (const issue of issues) console.error(`${issue.file}: ${issue.message}`);
  console.error("\nBuild stopped. Fix the issues above first.");
  process.exit(1);
}

const outDir = join(root, "build");
rmSync(outDir, { recursive: true, force: true });
const files = buildOutputs(loadDataset(dataDir).dataset, today, {
  version: (JSON.parse(readFileSync(join(root, "package.json"), "utf-8")) as { version: string }).version,
  redirects: loadRedirects(root),
});
for (const [rel, content] of files) {
  const path = join(outDir, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}
console.log(`Wrote ${files.size} files to build/ (as of ${today}).`);
