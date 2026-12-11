import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compareTrees, reportText } from "../src/breaking.js";
import { decideRelease, type ReleaseDecision } from "../src/release-version.js";
import { parseReleaseArgs, type ReleaseArgs } from "./release/args.js";
import { dryRunEffects, gitHubEffects } from "./release/effects.js";
import { NOTES } from "./release/files.js";
import { issueBody, runFlow } from "./release/flow.js";
import { changedEntityIds, changedPaths, classifyPaths, commitOf, committerDate, latestTag, run, treeAt } from "./release/git.js";

const root = join(import.meta.dirname, "..");
const DRY_RUN_DIR = join(root, "release-dry-run");
const GATE = ["test", "typecheck", "validate"];

function gate(): void {
  for (const script of GATE) {
    console.log(`\n> gate: npm run ${script}`);
    execFileSync("npm", ["run", "--silent", script], { cwd: root, stdio: "inherit" });
  }
}

function requireCleanTree(): void {
  const status = run("git", ["status", "--porcelain", "--untracked-files=no"], { cwd: root }).trim();
  if (status !== "") throw new Error(`The working tree has uncommitted changes, and a release packages HEAD exactly:\n${status}`);
}

function packageVersion(): string {
  return (JSON.parse(readFileSync(join(root, "package.json"), "utf-8")) as { version: string }).version;
}

function runUrl(): string | null {
  const { GITHUB_SERVER_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID } = process.env;
  return GITHUB_SERVER_URL && GITHUB_REPOSITORY && GITHUB_RUN_ID ? `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}` : null;
}

function decisionLine(decision: ReleaseDecision): string {
  switch (decision.action) {
    case "release":
      return `release ${decision.tag}`;
    case "retry":
      return `retry ${decision.tag}`;
    case "skip":
      return `skip: ${decision.reason}`;
    case "refuse":
      return `refuse: ${decision.reason}`;
  }
}

function writeSummary(args: ReleaseArgs, decision: ReleaseDecision, report: string, notes: string | null, errors: string[], exitCode: number): void {
  const path = process.env.GITHUB_STEP_SUMMARY;
  if (!path) return;
  const lines = [`## Release${args.dryRun ? " (dry run)" : ""}`, "", `**Decision:** ${decisionLine(decision)}`, "", `**Exit:** ${exitCode}`, ""];
  if (errors.length > 0) lines.push("### Problems", "", ...errors.map((e) => `> ${e.replace(/\n/g, "\n> ")}`), "");
  if (notes !== null) lines.push("### Notes", "", notes.replace(/^(#+) /gm, "#$1 "), "");
  lines.push(report.replace(/^## /m, "### "));
  appendFileSync(path, `${lines.join("\n")}\n`);
}

function main(): number {
  const args = parseReleaseArgs(process.argv.slice(2));
  if (!args.dryRun) requireCleanTree();
  if (args.trigger.kind !== "retry") gate();

  const previousTag = latestTag(root);
  const before = previousTag === null ? null : treeAt(root, `${previousTag}^`);
  const after = treeAt(root, "HEAD");
  const report = compareTrees(before, after, previousTag);
  const changed = previousTag === null ? { dataChanged: false, schemaChanged: false, codeChanged: false } : classifyPaths(changedPaths(root, previousTag));
  const decision = decideRelease({ latestTag: previousTag, packageVersion: packageVersion(), ...changed, report, trigger: args.trigger });
  const reportMarkdown = reportText(report);
  console.log(`\n${reportMarkdown}\nDecision: ${decisionLine(decision)}${args.dryRun ? " (dry run)" : ""}`);

  if (args.dryRun) {
    rmSync(DRY_RUN_DIR, { recursive: true, force: true });
    mkdirSync(DRY_RUN_DIR);
  }
  const outDir = args.dryRun ? DRY_RUN_DIR : mkdtempSync(join(tmpdir(), "open-points-release-files-"));
  const plan: string[] = [];
  const now = new Date();
  const real = gitHubEffects({
    root,
    outDir,
    today: now.toISOString().slice(0, 10),
    builtAt: now.toISOString(),
    commit: commitOf(root, "HEAD"),
    dataDate: committerDate(root, "HEAD", "data/"),
    previousDate: previousTag === null ? null : committerDate(root, previousTag),
    report,
    changedEntityIds: changedEntityIds(before, after),
    previousIds: before?.ids ?? null,
    repository: process.env.GITHUB_REPOSITORY ?? null,
    trace: (line) => (args.dryRun ? plan.push(`ran: ${line}`) : console.log(`$ ${line}`)),
  });
  const fx = args.dryRun ? dryRunEffects(real, plan) : real;
  const body = decision.action === "refuse" ? issueBody(decision.reason, reportMarkdown, runUrl()) : "";

  let exitCode = 1;
  const errors: string[] = [];
  try {
    exitCode = runFlow(
      { decision, trigger: args.trigger, issueBody: body },
      fx,
      (line) => console.log(line),
      (line) => {
        console.error(line);
        errors.push(line);
      },
    );
    if (exitCode === 0 && (decision.action === "release" || decision.action === "retry")) {
      console.log(args.dryRun ? `Dry run of ${decision.tag} finished.` : `${decision.action === "release" ? "Released" : "Finished"} ${decision.tag}.`);
    }
  } finally {
    const notesPath = join(outDir, NOTES);
    const notes = existsSync(notesPath) ? readFileSync(notesPath, "utf-8") : null;
    writeSummary(args, decision, reportMarkdown, notes, errors, exitCode);
    if (args.dryRun) {
      if (body !== "") writeFileSync(join(DRY_RUN_DIR, "issue.md"), body);
      writeFileSync(join(DRY_RUN_DIR, "plan.txt"), `${plan.join("\n")}\n`);
      writeFileSync(
        join(DRY_RUN_DIR, "decision.json"),
        `${JSON.stringify({ decision, trigger: args.trigger, previousTag, ...changed, report, exitCode: exitCode }, null, 2)}\n`,
      );
      console.log(`\nDry run: nothing was tagged or pushed, and gh was never called. See release-dry-run/ (plan.txt lists every git and gh step).`);
    } else {
      rmSync(outDir, { recursive: true, force: true });
    }
  }
  return exitCode;
}

try {
  process.exitCode = main();
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
}
