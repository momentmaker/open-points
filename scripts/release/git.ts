import { spawnSync } from "node:child_process";
import type { Tree } from "../../src/breaking.js";
import { refExists, treeFromGit, treeFromWorkingTree } from "../trees.js";

export { latestTag } from "../trees.js";

export interface RunOptions {
  cwd: string;
  env?: NodeJS.ProcessEnv;
}

export function run(cmd: string, args: string[], options: RunOptions): string {
  const result = spawnSync(cmd, args, {
    cwd: options.cwd,
    env: options.env ?? process.env,
    encoding: "utf-8",
    maxBuffer: 256 * 1024 * 1024,
  });
  if (result.error) throw new Error(`${cmd} ${args.join(" ")} could not start (in ${options.cwd}): ${result.error.message}`);
  if (result.status !== 0) {
    const stderr = result.stderr.trim() || result.stdout.trim() || "(no output)";
    throw new Error(`${cmd} ${args.join(" ")} failed with exit ${result.status ?? result.signal} (in ${options.cwd}):\n${stderr}`);
  }
  return result.stdout;
}

export function changedPaths(cwd: string, fromTag: string): string[] {
  return run("git", ["diff", "--name-only", `${fromTag}^`, "HEAD"], { cwd })
    .split("\n")
    .filter((line) => line !== "");
}

export function classifyPaths(paths: string[]): { dataChanged: boolean; schemaChanged: boolean } {
  return {
    dataChanged: paths.some((path) => path.startsWith("data/") || path === "redirects.json"),
    schemaChanged: paths.some((path) => path.startsWith("schema/") || path === "src/kinds.ts"),
  };
}

export function treeAt(cwd: string, ref: string | null): Tree {
  return ref === null ? treeFromWorkingTree(cwd) : treeFromGit(cwd, ref);
}

function idOf(dataPath: string): string {
  return dataPath.slice("data/".length, -".json".length);
}

export function changedEntityIds(before: Tree | null, after: Tree): string[] {
  const changed = [...after.dataFiles]
    .filter(([path, hash]) => path.startsWith("data/") && path.endsWith(".json") && before?.dataFiles.get(path) !== hash)
    .map(([path]) => idOf(path));
  return changed.sort();
}

export function utcDate(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) throw new Error(`"${iso}" is not a date`);
  return new Date(ms).toISOString().slice(0, 10);
}

export function committerDate(cwd: string, ref: string, path?: string): string {
  const args = ["log", "-1", "--format=%cI", ref, ...(path === undefined ? [] : ["--", path])];
  const iso = run("git", args, { cwd }).trim();
  if (iso === "") throw new Error(`git ${args.join(" ")} found no commit`);
  return utcDate(iso);
}

export function commitOf(cwd: string, ref: string): string {
  return run("git", ["rev-parse", "--verify", `${ref}^{commit}`], { cwd }).trim();
}

export function tagExists(cwd: string, tag: string): boolean {
  return refExists(cwd, `refs/tags/${tag}`);
}
