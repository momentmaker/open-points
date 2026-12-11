import type { Trigger } from "../../src/release-version.js";
import { RELEASE_TAG } from "../trees.js";

export const USAGE = "usage: npm run release -- [--dry-run] [--npm] (--bump patch|minor|major | --weekly | --retry vX.Y.Z)";

export interface ReleaseArgs {
  dryRun: boolean;
  trigger: Trigger;
  npm: boolean;
}

const BUMPS = ["patch", "minor", "major"] as const;
type BumpArg = (typeof BUMPS)[number];

function isBump(value: string | undefined): value is BumpArg {
  return (BUMPS as readonly (string | undefined)[]).includes(value);
}

export function parseReleaseArgs(args: string[]): ReleaseArgs {
  let dryRun = false;
  let npm = false;
  const triggers: Trigger[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--npm") {
      npm = true;
    } else if (arg === "--weekly") {
      triggers.push({ kind: "weekly" });
    } else if (arg === "--bump") {
      const bump = args[++i];
      if (!isBump(bump)) throw new Error(`--bump must be patch, minor or major, got "${bump ?? ""}"\n${USAGE}`);
      triggers.push({ kind: "manual", bump });
    } else if (arg === "--retry") {
      const tag = args[++i];
      if (tag === undefined || !RELEASE_TAG.test(tag)) throw new Error(`--retry needs a release tag (vX.Y.Z), got "${tag ?? ""}"\n${USAGE}`);
      triggers.push({ kind: "retry", tag });
    } else {
      throw new Error(`unexpected argument "${arg}"\n${USAGE}`);
    }
  }
  if (triggers.length === 0) throw new Error(`a run needs one of --bump, --weekly or --retry\n${USAGE}`);
  if (triggers.length > 1) throw new Error(`a run takes only one of --bump, --weekly or --retry\n${USAGE}`);
  return { dryRun, npm, trigger: triggers[0]! };
}
