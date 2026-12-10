import { join } from "node:path";
import { compareTrees, reportText } from "../src/breaking.js";
import { latestTag, treeFromGit, treeFromWorkingTree } from "./trees.js";

const USAGE = "usage: npm run check-breaking -- [--summary] [--against <tag>]";

function againstFrom(args: string[]): string | null {
  let against: string | null = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--summary") continue;
    if (args[i] === "--against" && args[i + 1] !== undefined && !args[i + 1].startsWith("--")) {
      against = args[++i];
      continue;
    }
    console.error(`unexpected argument "${args[i]}"\n${USAGE}`);
    process.exit(1);
  }
  return against;
}

const root = join(import.meta.dirname, "..");
const tag = againstFrom(process.argv.slice(2)) ?? latestTag(root);
const before = tag === null ? null : treeFromGit(root, tag);
process.stdout.write(reportText(compareTrees(before, treeFromWorkingTree(root), tag)));
