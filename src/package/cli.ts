#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { DatasetFile } from "../dataset-file.js";
import { localToday } from "../dates.js";
import { runCli } from "./cli/run.js";
import { bundledDataset, packageRoot } from "./node.js";

const { version } = JSON.parse(readFileSync(join(packageRoot(), "package.json"), "utf-8")) as { version: string };

const result = runCli(process.argv.slice(2), {
  load: (path) => (path === null ? bundledDataset() : (JSON.parse(readFileSync(path, "utf-8")) as DatasetFile)),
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
