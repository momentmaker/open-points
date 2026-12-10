import type { Bump, BreakingReport } from "./breaking.js";

export type Trigger =
  | { kind: "weekly" }
  | { kind: "manual"; bump: "patch" | "minor" | "major" }
  | { kind: "retry"; tag: string };

export interface ReleaseInput {
  latestTag: string | null;
  packageVersion: string;
  dataChanged: boolean;
  schemaChanged: boolean;
  report: BreakingReport;
  trigger: Trigger;
}

export type ReleaseDecision =
  | { action: "release"; version: string; tag: string }
  | { action: "skip"; reason: string }
  | { action: "refuse"; reason: string; openIssue: boolean }
  | { action: "retry"; tag: string };

const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const RANK: Record<Bump, number> = { none: 0, patch: 1, minor: 2, major: 3 };

function stripV(tag: string): string {
  return tag.startsWith("v") ? tag.slice(1) : tag;
}

function parseVersion(text: string): [number, number, number] {
  const match = VERSION.exec(stripV(text));
  if (!match) throw new Error(`Not a version of the form X.Y.Z: "${text}"`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function nextVersion(latest: string, bump: "patch" | "minor" | "major"): string {
  const [major, minor, patch] = parseVersion(latest);
  if (bump === "major") return `${major + 1}.0.0`;
  if (bump === "minor") return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

function released(version: string): ReleaseDecision {
  return { action: "release", version, tag: `v${version}` };
}

function weekly(input: ReleaseInput, latest: string): ReleaseDecision {
  if (!input.dataChanged) {
    return { action: "skip", reason: `No data changed since v${latest}, so there is nothing to release.` };
  }
  const needed = RANK[input.report.minimum] > RANK.patch ? input.report.minimum : "minor";
  if (input.schemaChanged || RANK[input.report.minimum] > RANK.patch) {
    const why = input.schemaChanged ? "the schema changed" : "a breaking change was found";
    return {
      action: "refuse",
      reason: `Needs a ${needed} release: ${why} since v${latest}. A weekly run only releases data-only patches.`,
      openIssue: true,
    };
  }
  return released(nextVersion(latest, "patch"));
}

function manual(input: ReleaseInput, latest: string, bump: "patch" | "minor" | "major"): ReleaseDecision {
  if (RANK[input.report.minimum] > RANK[bump]) {
    return {
      action: "refuse",
      reason: `Needs a ${input.report.minimum} release: the changes since v${latest} are too big for a ${bump} bump.`,
      openIssue: false,
    };
  }
  if (!input.dataChanged && !input.schemaChanged && input.report.minimum === "none") {
    return { action: "refuse", reason: `Nothing changed since v${latest}, so there is nothing to release.`, openIssue: false };
  }
  return released(nextVersion(latest, bump));
}

export function decideRelease(input: ReleaseInput): ReleaseDecision {
  const { trigger } = input;
  if (trigger.kind === "retry") {
    if (!VERSION.test(stripV(trigger.tag)) || !trigger.tag.startsWith("v")) {
      throw new Error(`Not a release tag of the form vX.Y.Z: "${trigger.tag}"`);
    }
    return { action: "retry", tag: trigger.tag };
  }

  if (input.latestTag === null) {
    parseVersion(input.packageVersion);
    if (trigger.kind === "weekly") {
      return {
        action: "refuse",
        reason: `No release exists yet: cut v${input.packageVersion} by hand first.`,
        openIssue: true,
      };
    }
    return released(input.packageVersion);
  }

  const latest = stripV(input.latestTag);
  parseVersion(latest);
  return trigger.kind === "weekly" ? weekly(input, latest) : manual(input, latest, trigger.bump);
}
