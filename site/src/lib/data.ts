import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadDataset, type Dataset } from "../../../src/dataset.js";
import { parseRelease, type Release } from "./distribution.js";
import { isValidFullDate } from "../../../src/dates.js";

export interface SiteData {
  dataset: Dataset;
  today: string;
  commit: string;
  dataDate: string;
  release: Release | null;
}

export const REPO_ROOT = process.env.OP_REPO_ROOT ?? fileURLToPath(new URL("../../../", import.meta.url));

export function buildInfo(
  env: Record<string, string | undefined>,
  git: (args: string[]) => string,
  now: Date,
): { today: string; commit: string; dataDate: string; release: Release | null } {
  const today = env.OP_TODAY ?? now.toISOString().slice(0, 10);
  if (!isValidFullDate(today)) throw new Error(`OP_TODAY must be a real YYYY-MM-DD date, got "${today}"`);
  const commit = env.OP_COMMIT ?? git(["rev-parse", "--short", "HEAD"]).trim();
  const dataDate = env.OP_DATA_DATE ?? git(["log", "-1", "--format=%cs", "--", "data"]).trim();
  return { today, commit, dataDate, release: parseRelease(env.OP_RELEASE) };
}

let cached: SiteData | undefined;

export function siteData(): SiteData {
  if (cached) return cached;
  const git = (args: string[]) => execFileSync("git", args, { cwd: REPO_ROOT, encoding: "utf8" });
  const { dataset, issues } = loadDataset(join(REPO_ROOT, "data"));
  if (issues.length > 0) throw new Error(`The dataset has issues; run npm run validate:\n${issues.map((i) => `${i.file}: ${i.message}`).join("\n")}`);
  cached = { dataset, ...buildInfo(process.env, git, new Date()) };
  return cached;
}
