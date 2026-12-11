#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { DatasetFile } from "../dataset-file.js";
import { localToday } from "../dates.js";
import { runCli } from "./cli/run.js";
import { bundledDataset, packageRoot } from "./node.js";

const { version } = JSON.parse(readFileSync(join(packageRoot(), "package.json"), "utf-8")) as { version: string };

function readDatasetPath(path: string): DatasetFile {
  let text: string;
  try {
    text = readFileSync(path, "utf-8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    throw new Error(code === "ENOENT" ? "no such file" : code === "EISDIR" ? "it is a directory" : (error as Error).message);
  }
  try {
    return JSON.parse(text) as DatasetFile;
  } catch {
    throw new Error("it is not valid JSON");
  }
}

const result = runCli(process.argv.slice(2), {
  load: (path) => (path === null ? bundledDataset() : readDatasetPath(path)),
  readText: (path) => readFileSync(path, "utf-8"),
  today: () => localToday(),
  packageVersion: version,
});

process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code !== "EPIPE") throw error;
});
process.stdout.write(result.stdout);
process.stderr.write(result.stderr);
process.exitCode = result.code;
