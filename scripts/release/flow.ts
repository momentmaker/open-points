import { basename } from "node:path";
import type { ReleaseDecision, Trigger } from "../../src/release-version.js";

export const ISSUE_TITLE = "Release needs a minor or major bump";

export interface Prepared {
  tag: string;
  version: string;
  notes: string;
  notesFile: string;
  files: string[];
}

export interface ReleaseState {
  isDraft: boolean;
  assets: string[];
}

export interface Effects {
  tagExists(tag: string): boolean;
  prepareRelease(tag: string, version: string): Prepared;
  prepareRetry(tag: string): Prepared;
  tagRelease(prepared: Prepared): void;
  pushTag(tag: string): void;
  abandon(tag: string): void;
  releaseState(tag: string): ReleaseState | null;
  createRelease(prepared: Prepared): void;
  uploadReleaseFiles(tag: string, files: string[]): void;
  publishRelease(tag: string): void;
  changelogPrExists(tag: string): boolean;
  openChangelogPr(prepared: Prepared): void;
  closeReleaseIssue(tag: string): void;
  updateReleaseIssue(body: string): void;
  runSiteWorkflow(): void;
  cleanUp(): void;
}

export interface FlowInput {
  decision: ReleaseDecision;
  trigger: Trigger;
  issueBody: string;
}

type Log = (line: string) => void;

export function issueBody(reason: string, report: string, runUrl: string | null): string {
  const lines = [reason, "", report.trimEnd(), ""];
  if (runUrl !== null) lines.push(`From the release run: ${runUrl}`, "");
  lines.push("Run the release workflow by hand with the bump it needs. This issue closes itself on the next successful release.");
  return `${lines.join("\n")}\n`;
}

export function retryHint(tag: string): string {
  return `Finish it with the release workflow and retry=${tag} (gh workflow run release.yml -f retry=${tag} -f dry_run=false), or locally: npm run release -- --retry ${tag}`;
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function cleanUp(fx: Effects, log: Log): boolean {
  try {
    fx.cleanUp();
    return true;
  } catch (e) {
    log(message(e));
    return false;
  }
}

function publishRelease(prepared: Prepared, fx: Effects, log: Log): void {
  const { tag } = prepared;
  const state = fx.releaseState(tag);
  if (state === null) {
    fx.createRelease(prepared);
    return;
  }
  const missing = prepared.files.filter((file) => !state.assets.includes(basename(file)));
  if (missing.length > 0) fx.uploadReleaseFiles(tag, missing);
  if (state.isDraft) fx.publishRelease(tag);
  if (missing.length === 0 && !state.isDraft) log(`The GitHub Release for ${tag} already exists with all its files.`);
}

function finish(prepared: Prepared, fx: Effects, log: Log): number {
  const { tag } = prepared;
  try {
    publishRelease(prepared, fx, log);
    if (fx.changelogPrExists(tag)) log(`The changelog PR for ${tag} already exists.`);
    else fx.openChangelogPr(prepared);
    fx.closeReleaseIssue(tag);
    fx.runSiteWorkflow();
  } catch (e) {
    cleanUp(fx, log);
    log(`${tag} is tagged and pushed, but a later step failed:\n${message(e)}\n${retryHint(tag)}`);
    return 1;
  }
  return cleanUp(fx, log) ? 0 : 1;
}

function release(tag: string, version: string, fx: Effects, log: Log): number {
  if (fx.tagExists(tag)) {
    log(`${tag} already exists, so this run stops. To finish its Release or changelog PR, use retry. ${retryHint(tag)}`);
    return 1;
  }
  let prepared: Prepared;
  try {
    prepared = fx.prepareRelease(tag, version);
    fx.tagRelease(prepared);
    fx.pushTag(tag);
  } catch (e) {
    log(`The release stopped before ${tag} was pushed:\n${message(e)}`);
    try {
      fx.abandon(tag);
      log(`No ${tag} tag is left behind.`);
    } catch (cleanup) {
      log(`Cleaning up failed too. Delete the local tag (git tag -d ${tag}) and run git worktree prune:\n${message(cleanup)}`);
    }
    return 1;
  }
  return finish(prepared, fx, log);
}

function retry(tag: string, fx: Effects, log: Log): number {
  if (!fx.tagExists(tag)) {
    log(`There is no tag ${tag} to retry. A retry only finishes a release whose tag was pushed.`);
    return 1;
  }
  let prepared: Prepared;
  try {
    prepared = fx.prepareRetry(tag);
  } catch (e) {
    cleanUp(fx, log);
    log(`Could not rebuild the release files for ${tag}:\n${message(e)}`);
    return 1;
  }
  return finish(prepared, fx, log);
}

export function runFlow(input: FlowInput, fx: Effects, log: Log): number {
  const { decision } = input;
  switch (decision.action) {
    case "skip":
      log(decision.reason);
      return 0;
    case "refuse":
      log(decision.reason);
      if (decision.openIssue) fx.updateReleaseIssue(input.issueBody);
      return input.trigger.kind === "manual" ? 1 : 0;
    case "release":
      return release(decision.tag, decision.version, fx, log);
    case "retry":
      return retry(decision.tag, fx, log);
  }
}
