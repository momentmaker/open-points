import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { packageProblems, type PackedFile } from "./package-check.js";

const CARD_ID = "us/cards/chase/sapphire-reserve";
const CARD_NAME = "Chase Sapphire Reserve";

const NODE_ENTRY = `import { card } from 'open-points'; const found = card('${CARD_ID}'); console.log(found.state.name.en);`;
const CORE_ENTRY =
  `import { createOpenPoints } from 'open-points/core'; ` +
  `import data from 'open-points/dataset.json' with { type: 'json' }; ` +
  `const op = createOpenPoints(data); const found = op.card('${CARD_ID}'); console.log(found.state.name.en);`;

interface Step {
  name: string;
  command: string;
  args: string[];
  expect: string;
}

function npm(args: string[], cwd: string): string {
  return execFileSync("npm", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function packedFiles(root: string): PackedFile[] {
  const out = npm(["pack", "--dry-run", "--json", "--ignore-scripts"], root);
  const [pack] = JSON.parse(out) as { files: PackedFile[] }[];
  return pack.files;
}

function runStep(step: Step, cwd: string): string | null {
  const result = spawnSync(step.command, step.args, { cwd, encoding: "utf8" });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
  if (result.status !== 0) return `${step.name} exited ${result.status}:\n${output}`;
  if (!output.includes(step.expect)) return `${step.name} did not print "${step.expect}":\n${output}`;
  console.log(`${step.name}: ok, printed "${step.expect}"`);
  return null;
}

export function checkPackage(root: string): number {
  const files = packedFiles(root);
  const unpacked = files.reduce((sum, f) => sum + f.size, 0);
  console.log(`tarball: ${files.length} files, ${(unpacked / 1024 / 1024).toFixed(1)} MB unpacked`);
  const problems = packageProblems(files);
  if (problems.length > 0) {
    for (const problem of problems) console.error(`check:package: ${problem}`);
    return 1;
  }

  const tmp = mkdtempSync(join(tmpdir(), "open-points-check-"));
  try {
    const packDir = join(tmp, "pack");
    const installDir = join(tmp, "install");
    mkdirSync(packDir);
    mkdirSync(installDir);
    npm(["pack", "--ignore-scripts", "--pack-destination", packDir], root);
    const tarball = join(packDir, readdirSync(packDir).find((f) => f.endsWith(".tgz")) ?? "missing.tgz");
    writeFileSync(join(installDir, "package.json"), JSON.stringify({ name: "open-points-check", private: true, type: "module" }));
    npm(["install", "--no-audit", "--no-fund", "--ignore-scripts", tarball], installDir);

    const steps: Step[] = [
      { name: "node entry", command: "node", args: ["--input-type=module", "-e", NODE_ENTRY], expect: CARD_NAME },
      { name: "core entry", command: "node", args: ["--input-type=module", "-e", CORE_ENTRY], expect: CARD_NAME },
      {
        name: "cli",
        command: join(installDir, "node_modules", ".bin", "open-points"),
        args: ["card", CARD_ID, "--json"],
        expect: CARD_ID,
      },
    ];
    for (const step of steps) {
      const failure = runStep(step, installDir);
      if (failure) {
        console.error(`check:package: ${failure}`);
        return 1;
      }
    }
    return 0;
  } catch (error) {
    const err = error as { message: string; stderr?: string };
    console.error(`check:package: ${err.message}\n${err.stderr ?? ""}`);
    return 1;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exit(checkPackage(join(import.meta.dirname, "..")));
}
