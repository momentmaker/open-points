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

const VERSION_FILES = new Set(["package.json", "package-lock.json"]);
const SHIPS_NOTHING = [".github/", "docs/", "site/"];
const PACKAGED_SITE = ["site/src/model/", "site/src/lib/"];

function withoutVersion(text: string): string {
  const json = JSON.parse(text) as { version?: unknown; packages?: Record<string, { version?: unknown }> };
  delete json.version;
  if (json.packages?.[""] !== undefined) delete json.packages[""].version;
  return JSON.stringify(json);
}

function onlyVersionChanged(cwd: string, from: string, path: string): boolean {
  const at = (ref: string) => run("git", ["show", `${ref}:${path}`], { cwd });
  return withoutVersion(at(from)) === withoutVersion(at("HEAD"));
}

export function changedPaths(cwd: string, fromTag: string): string[] {
  const from = `${fromTag}^`;
  const fields = run("git", ["diff", "--name-status", "--no-renames", "-z", from, "HEAD"], { cwd }).split("\0");
  const paths: string[] = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const [status, path] = [fields[i], fields[i + 1]];
    if (status === "M" && VERSION_FILES.has(path) && onlyVersionChanged(cwd, from, path)) continue;
    paths.push(path);
  }
  return paths;
}

export function classifyPaths(paths: string[]): { dataChanged: boolean; schemaChanged: boolean; codeChanged: boolean } {
  const isData = (path: string) => path.startsWith("data/") || path === "redirects.json";
  const isSchema = (path: string) => path.startsWith("schema/") || path === "src/kinds.ts";
  const packaged = (path: string) => PACKAGED_SITE.some((dir) => path.startsWith(dir));
  const shipsNothing = (path: string) => path.endsWith(".md") || (SHIPS_NOTHING.some((dir) => path.startsWith(dir)) && !packaged(path));
  return {
    dataChanged: paths.some(isData),
    schemaChanged: paths.some(isSchema),
    codeChanged: paths.some((path) => !isData(path) && !isSchema(path) && !shipsNothing(path)),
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
