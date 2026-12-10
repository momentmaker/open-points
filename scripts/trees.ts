import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { treeFrom, type Tree } from "../src/breaking.js";

const KINDS = "src/kinds.ts";
const REDIRECTS = "redirects.json";
const RELEASE_TAG = /^v\d+\.\d+\.\d+$/;

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf-8", maxBuffer: 256 * 1024 * 1024 });
}

export function refExists(cwd: string, ref: string): boolean {
  try {
    execFileSync("git", ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { cwd, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export function latestTag(cwd: string): string | null {
  const tags = git(cwd, ["tag", "--list", "v*", "--sort=-v:refname"]).split("\n");
  return tags.find((tag) => RELEASE_TAG.test(tag)) ?? null;
}

function blobHash(content: Buffer): string {
  return createHash("sha1").update(`blob ${content.length}\0`).update(content).digest("hex");
}

function jsonFilesUnder(root: string, dir: string): string[] {
  if (!existsSync(join(root, dir))) return [];
  return readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".json"))
    .map((f) => `${dir}/${f.split(sep).join("/")}`)
    .sort();
}

export function treeFromWorkingTree(root: string): Tree {
  const read = (path: string) => readFileSync(join(root, path));
  return treeFrom({
    schemas: Object.fromEntries(jsonFilesUnder(root, "schema").map((path) => [path, read(path).toString("utf-8")])),
    kinds: read(KINDS).toString("utf-8"),
    redirects: existsSync(join(root, REDIRECTS)) ? read(REDIRECTS).toString("utf-8") : null,
    dataFiles: new Map(jsonFilesUnder(root, "data").map((path) => [path, blobHash(read(path))])),
  });
}

function blobsAt(cwd: string, ref: string): Map<string, string> {
  const listing = git(cwd, ["ls-tree", "-r", "-z", ref, "--", "data", "schema", KINDS, REDIRECTS]);
  const blobs = new Map<string, string>();
  for (const entry of listing.split("\0")) {
    if (entry === "") continue;
    const [meta, path] = entry.split("\t");
    const [, type, hash] = meta.split(" ");
    if (type === "blob") blobs.set(path, hash);
  }
  return blobs;
}

export function treeFromGit(cwd: string, ref: string): Tree {
  const blobs = blobsAt(cwd, ref);
  const show = (path: string) => git(cwd, ["show", `${ref}:${path}`]);
  const json = (dir: string) => [...blobs.keys()].filter((path) => path.startsWith(`${dir}/`) && path.endsWith(".json")).sort();
  if (!blobs.has(KINDS)) throw new Error(`${ref} has no ${KINDS}`);
  return treeFrom({
    schemas: Object.fromEntries(json("schema").map((path) => [path, show(path)])),
    kinds: show(KINDS),
    redirects: blobs.has(REDIRECTS) ? show(REDIRECTS) : null,
    dataFiles: new Map(json("data").map((path) => [path, blobs.get(path)!])),
  });
}
