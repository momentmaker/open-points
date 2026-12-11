import { join } from "node:path";
import { compareTrees, reportText } from "../src/breaking.js";
import { latestTag, refExists, RELEASE_TAG, treeFromGit, treeFromWorkingTree } from "./trees.js";

const USAGE = "usage: npm run check-breaking -- [--summary] [--against vX.Y.Z]";

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function parseArgs(args: string[]): { summary: boolean; against: string | null } {
  let summary = false;
  let against: string | null = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--summary") summary = true;
    else if (args[i] === "--against") against = args[++i] ?? fail(`--against needs a tag\n${USAGE}`);
    else fail(`unexpected argument "${args[i]}"\n${USAGE}`);
  }
  return { summary, against };
}

function report(root: string, against: string | null): string {
  if (against !== null && !RELEASE_TAG.test(against)) fail(`--against: "${against}" is not a release tag (vX.Y.Z)`);
  if (against !== null && !refExists(root, against)) fail(`--against: there is no tag "${against}" in this repository`);
  const tag = against ?? latestTag(root);
  const before = tag === null ? null : treeFromGit(root, tag);
  return reportText(compareTrees(before, treeFromWorkingTree(root), tag));
}

const root = join(import.meta.dirname, "..");
const { summary, against } = parseArgs(process.argv.slice(2));
try {
  process.stdout.write(report(root, against));
} catch (e) {
  if (!summary) throw e;
  console.log(`check-breaking could not run: ${(e as Error).message.split("\n")[0]}`);
  process.exit(1);
}
