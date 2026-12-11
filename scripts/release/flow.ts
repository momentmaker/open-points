import { basename } from "node:path";
import type { ReleaseDecision, Trigger } from "../../src/release-version.js";

export const ISSUE_TITLE = "Release needs a minor or major bump";

export interface Prepared {
  tag: string;
  version: string;
  notes: string;
  notesFile: string;
  files: string[];
  worktree: string;
}

export interface ReleaseAsset {
  name: string;
  state: string;
}

export interface ReleaseState {
  isDraft: boolean;
  assets: ReleaseAsset[];
}

export interface Effects {
  tagExists(tag: string): boolean;
  prepareRelease(tag: string, version: string): Prepared;
  prepareRetry(tag: string): Prepared;
  tagRelease(prepared: Prepared): void;
  pushTag(tag: string): void;
  abandon(tag: string): void;
  releaseState(tag: string): ReleaseState | null;
  previousReleaseState(tag: string): ReleaseState | null;
  createRelease(prepared: Prepared): void;
  deleteDraftRelease(tag: string): void;
  changelogPrExists(tag: string): boolean;
  openChangelogPr(prepared: Prepared): void;
  closeReleaseIssue(tag: string): void;
  updateReleaseIssue(body: string): void;
  runSiteWorkflow(): void;
  packageProblem(prepared: Prepared): string | null;
  npmHasVersion(version: string): boolean;
  publishPackage(prepared: Prepared): void;
  cleanUp(): void;
}

export interface FlowInput {
  decision: ReleaseDecision;
  trigger: Trigger;
  issueBody: string;
  previousTag: string | null;
  npm: boolean;
}

type Log = (line: string) => void;

interface Logs {
  info: Log;
  error: Log;
}

class IncompleteRelease extends Error {}

export function issueBody(reason: string, report: string, runUrl: string | null): string {
  const lines = [reason, "", report.trimEnd(), ""];
  if (runUrl !== null) lines.push(`From the release run: ${runUrl}`, "");
  lines.push("Run the release workflow by hand with the bump it needs. This issue closes itself on the next successful release.");
  return `${lines.join("\n")}\n`;
}

export function retryHint(tag: string, npm: boolean): string {
  const workflow = `Finish it with the release workflow and retry=${tag} (gh workflow run release.yml -f retry=${tag} -f dry_run=false)`;
  if (npm) return `${workflow}; npm's trusted publishing works only there, so a local retry would skip npm.`;
  return `${workflow}, or locally: npm run release -- --retry ${tag}`;
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function cleanUp(fx: Effects, logs: Logs): boolean {
  try {
    fx.cleanUp();
    return true;
  } catch (e) {
    logs.error(message(e));
    return false;
  }
}

function problemsWith(state: ReleaseState, prepared: Prepared): string[] {
  return prepared.files.map((file) => basename(file)).flatMap((name) => {
    const asset = state.assets.find((a) => a.name === name);
    if (asset === undefined) return [`${name} (missing)`];
    return asset.state === "uploaded" ? [] : [`${name} (${asset.state})`];
  });
}

function ensureRelease(prepared: Prepared, fx: Effects, logs: Logs): void {
  const { tag } = prepared;
  const state = fx.releaseState(tag);
  if (state === null) {
    fx.createRelease(prepared);
    return;
  }
  if (state.isDraft) {
    logs.info(`The GitHub Release for ${tag} is a draft, so it is deleted (the tag stays) and created again from this run's files.`);
    fx.deleteDraftRelease(tag);
    fx.createRelease(prepared);
    return;
  }
  const problems = problemsWith(state, prepared);
  if (problems.length > 0) {
    throw new IncompleteRelease(
      `Release ${tag} is public but its files are incomplete; fix it by hand (delete the bad assets and upload a matched set from one build) — the runner won't mix builds. Bad or missing: ${problems.join(", ")}.`,
    );
  }
  logs.info(`The GitHub Release for ${tag} already exists with all its files.`);
}

function publishToNpm(prepared: Prepared, npm: boolean, fx: Effects, logs: Logs): void {
  if (!npm) {
    logs.info("npm publishing is off (NPM_PUBLISH isn't on); skipped.");
    return;
  }
  const problem = fx.packageProblem(prepared);
  if (problem !== null) {
    logs.info(`${prepared.tag} predates the npm package; not published.`);
    logs.info(problem);
  } else if (fx.npmHasVersion(prepared.version)) {
    logs.info(`open-points@${prepared.version} is already on npm.`);
  } else {
    fx.publishPackage(prepared);
  }
}

function finish(prepared: Prepared, npm: boolean, fx: Effects, logs: Logs): number {
  const { tag } = prepared;
  try {
    ensureRelease(prepared, fx, logs);
    publishToNpm(prepared, npm, fx, logs);
    if (fx.changelogPrExists(tag)) logs.info(`The changelog PR for ${tag} already exists.`);
    else fx.openChangelogPr(prepared);
    fx.closeReleaseIssue(tag);
    fx.runSiteWorkflow();
  } catch (e) {
    cleanUp(fx, logs);
    if (e instanceof IncompleteRelease) logs.error(e.message);
    else logs.error(`${tag} is tagged and pushed, but a later step failed:\n${message(e)}\n${retryHint(tag, npm)}`);
    return 1;
  }
  return cleanUp(fx, logs) ? 0 : 1;
}

function unfinishedPrevious(previousTag: string | null, fx: Effects): string | null {
  if (previousTag === null) return null;
  const state = fx.previousReleaseState(previousTag);
  return state === null || state.isDraft ? previousTag : null;
}

function release(tag: string, version: string, input: FlowInput, fx: Effects, logs: Logs): number {
  if (fx.tagExists(tag)) {
    logs.error(`${tag} already exists, so this run stops. To finish its Release or changelog PR, use retry. ${retryHint(tag, input.npm)}`);
    return 1;
  }
  const unfinished = unfinishedPrevious(input.previousTag, fx);
  if (unfinished !== null) {
    logs.error(`${unfinished} was tagged but its Release isn't finished; run the release workflow with retry: ${unfinished} first.\n${retryHint(unfinished, input.npm)}`);
    return 1;
  }
  let prepared: Prepared;
  try {
    prepared = fx.prepareRelease(tag, version);
    fx.tagRelease(prepared);
    fx.pushTag(tag);
  } catch (e) {
    logs.error(`The release stopped before ${tag} was pushed:\n${message(e)}`);
    try {
      fx.abandon(tag);
      logs.info(`No ${tag} tag is left behind.`);
    } catch (cleanup) {
      logs.error(`Cleaning up failed too. Delete the local tag (git tag -d ${tag}) and run git worktree prune:\n${message(cleanup)}`);
    }
    return 1;
  }
  return finish(prepared, input.npm, fx, logs);
}

function retry(tag: string, npm: boolean, fx: Effects, logs: Logs): number {
  if (!fx.tagExists(tag)) {
    logs.error(`There is no tag ${tag} to retry. A retry only finishes a release whose tag was pushed.`);
    return 1;
  }
  let prepared: Prepared;
  try {
    prepared = fx.prepareRetry(tag);
  } catch (e) {
    cleanUp(fx, logs);
    logs.error(`Could not rebuild the release files for ${tag}:\n${message(e)}`);
    return 1;
  }
  return finish(prepared, npm, fx, logs);
}

function decide(input: FlowInput, fx: Effects, logs: Logs): number {
  const { decision } = input;
  switch (decision.action) {
    case "skip":
      logs.info(decision.reason);
      return 0;
    case "refuse": {
      const manual = input.trigger.kind === "manual";
      (manual ? logs.error : logs.info)(decision.reason);
      if (decision.openIssue) fx.updateReleaseIssue(input.issueBody);
      return manual ? 1 : 0;
    }
    case "release":
      return release(decision.tag, decision.version, input, fx, logs);
    case "retry":
      return retry(decision.tag, input.npm, fx, logs);
  }
}

export function runFlow(input: FlowInput, fx: Effects, log: Log, error: Log = log): number {
  const logs = { info: log, error };
  try {
    return decide(input, fx, logs);
  } catch (e) {
    error(`The release run stopped:\n${message(e)}`);
    return 1;
  }
}
