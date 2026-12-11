import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BreakingReport } from "../../src/breaking.js";
import { loadDataset } from "../../src/dataset.js";
import { prependChangelog, tagMessageNotes, writeReleaseFiles } from "./files.js";
import { ISSUE_TITLE, type Effects, type Prepared, type ReleaseState } from "./flow.js";
import { commitOf, committerDate, run, tagExists } from "./git.js";
import { releaseNotes } from "./notes.js";

export interface ReleaseContext {
  root: string;
  outDir: string;
  today: string;
  builtAt: string;
  commit: string;
  dataDate: string;
  previousDate: string | null;
  report: BreakingReport;
  codeChanged: boolean;
  changedEntityIds: string[];
  previousIds: ReadonlySet<string> | null;
  repository: string | null;
  trace: (line: string) => void;
  runner?: Runner;
}

type Runner = (cmd: string, args: string[], cwd: string) => string;

export interface ReleaseEffects extends Effects {
  publishDryRun(prepared: Prepared): string[];
}

type Command = readonly [cmd: string, args: readonly string[]];

const BOT_NAME = "github-actions[bot]";
const BOT_EMAIL = "41898282+github-actions[bot]@users.noreply.github.com";
const AS_BOT = ["-c", `user.name=${BOT_NAME}`, "-c", `user.email=${BOT_EMAIL}`, "-c", "commit.gpgsign=false", "-c", "tag.gpgSign=false"];
const VERSION_FILES = ["package.json", "package-lock.json"];
const RELEASE_LABEL = "release";
const PACKAGE = "open-points";
const PACKAGE_ENTRY = "dist/src/package/node.js";

export const changelogBranch = (tag: string) => `changelog/${tag}`;

export const commands = {
  worktreeAdd: (dir: string, ref: string): Command => ["git", ["worktree", "add", "--detach", dir, ref]],
  worktreeRemove: (dir: string): Command => ["git", ["worktree", "remove", "--force", dir]],
  build: (today: string): Command => ["npm", ["run", "--silent", "build", "--", "--today", today]],
  buildPackage: (): Command => ["npm", ["run", "--silent", "build:package"]],
  checkPackage: (): Command => ["npm", ["run", "--silent", "check:package"]],
  setVersion: (version: string): Command => ["npm", ["version", version, "--no-git-tag-version", "--allow-same-version"]],
  addRelease: (): Command => ["git", ["add", "-f", "build/", "dist/", ...VERSION_FILES]],
  commitRelease: (tag: string): Command => ["git", [...AS_BOT, "commit", "-q", "-m", `release ${tag}`]],
  tag: (tag: string, notesFile: string): Command => ["git", [...AS_BOT, "tag", "-a", tag, "--cleanup=verbatim", "-F", notesFile, "HEAD"]],
  tagNotes: (tag: string): Command => ["git", ["tag", "--list", "--format=%(contents)", tag]],
  deleteTag: (tag: string): Command => ["git", ["tag", "-d", tag]],
  pushTag: (tag: string): Command => ["git", ["push", "origin", `refs/tags/${tag}:refs/tags/${tag}`]],
  releaseView: (tag: string): Command => ["gh", ["release", "view", tag, "--json", "isDraft,assets"]],
  releaseDelete: (tag: string): Command => ["gh", ["release", "delete", tag, "--yes"]],
  releaseCreate: (p: Prepared): Command => ["gh", ["release", "create", p.tag, "--verify-tag", "--title", p.tag, "--notes-file", p.notesFile, ...p.files]],
  fetchMain: (): Command => ["git", ["fetch", "--no-tags", "origin", "+refs/heads/main:refs/remotes/origin/main"]],
  remoteBranch: (tag: string): Command => ["git", ["ls-remote", "--heads", "origin", `refs/heads/${changelogBranch(tag)}`]],
  addChangelog: (): Command => ["git", ["add", "CHANGELOG.md", ...VERSION_FILES]],
  commitChangelog: (tag: string): Command => ["git", [...AS_BOT, "commit", "-q", "-m", `Changelog for ${tag}`]],
  pushChangelog: (tag: string): Command => ["git", ["push", "origin", `HEAD:refs/heads/${changelogBranch(tag)}`]],
  prList: (tag: string): Command => ["gh", ["pr", "list", "--head", changelogBranch(tag), "--state", "all", "--json", "number"]],
  prCreate: (tag: string, bodyFile: string): Command => [
    "gh",
    ["pr", "create", "--base", "main", "--head", changelogBranch(tag), "--title", `Changelog for ${tag}`, "--body-file", bodyFile],
  ],
  labelList: (): Command => ["gh", ["label", "list", "--search", RELEASE_LABEL, "--json", "name", "--limit", "100"]],
  labelCreate: (): Command => ["gh", ["label", "create", RELEASE_LABEL, "--color", "B60205", "--description", "A release that needs a person"]],
  issueList: (): Command => ["gh", ["issue", "list", "--label", "release", "--state", "open", "--search", `in:title "${ISSUE_TITLE}"`, "--json", "number,title"]],
  issueCreate: (bodyFile: string): Command => ["gh", ["issue", "create", "--title", ISSUE_TITLE, "--label", "release", "--body-file", bodyFile]],
  issueEdit: (issue: number | string, bodyFile: string): Command => ["gh", ["issue", "edit", String(issue), "--body-file", bodyFile]],
  issueClose: (issue: number | string, tag: string): Command => ["gh", ["issue", "close", String(issue), "--comment", `Released ${tag}.`]],
  siteRun: (): Command => ["gh", ["workflow", "run", "site.yml", "--ref", "main"]],
  npmView: (version: string): Command => ["npm", ["view", `${PACKAGE}@${version}`, "version"]],
  npmPublish: (): Command => ["npm", ["publish", "--access", "public"]],
  npmPublishDryRun: (): Command => ["npm", ["publish", "--access", "public", "--dry-run", "--json"]],
};

interface PublishedPackage {
  files?: { path: string }[];
}

export function packedPaths(publishJson: string): string[] {
  const parsed = JSON.parse(publishJson) as PublishedPackage & { [PACKAGE]?: PublishedPackage };
  const files = parsed.files ?? parsed[PACKAGE]?.files;
  if (files === undefined) throw new Error(`npm publish --dry-run --json printed no file list:\n${publishJson.slice(0, 500)}`);
  return files.map((file) => file.path);
}

export function formatCommand([cmd, args]: Command): string {
  const quote = (arg: string) => (/^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`);
  return [cmd, ...args].map(quote).join(" ");
}

function changelogPrBody(prepared: Prepared, repository: string | null): string {
  const lines = [
    `Adds ${prepared.tag}'s notes to \`CHANGELOG.md\` and sets \`package.json\`'s version to ${prepared.version}, so \`main\` shows the last release.`,
    "",
    "The release job opened this PR with its own token, so no CI runs on it. It changes only `CHANGELOG.md` and the version.",
  ];
  if (repository !== null) lines.push("", `Release: https://github.com/${repository}/releases/tag/${prepared.tag}`);
  return `${lines.join("\n")}\n`;
}

export function gitHubEffects(ctx: ReleaseContext): ReleaseEffects {
  const worktrees: string[] = [];
  let releaseDir: string | null = null;

  const runner: Runner = ctx.runner ?? ((cmd, args, cwd) => run(cmd, args, { cwd }));
  const runCommand = (command: Command, cwd: string): string => {
    ctx.trace(formatCommand(command));
    return runner(command[0], [...command[1]], cwd);
  };

  const newWorktree = (ref: string): string => {
    const dir = mkdtempSync(join(tmpdir(), "open-points-release-"));
    worktrees.push(dir);
    runCommand(commands.worktreeAdd(dir, ref), ctx.root);
    return dir;
  };

  const findIssue = (): number | null => {
    const issues = JSON.parse(runCommand(commands.issueList(), ctx.root)) as { number: number; title: string }[];
    return issues.find((issue) => issue.title === ISSUE_TITLE)?.number ?? null;
  };

  const writeOut = (name: string, text: string): string => {
    const path = join(ctx.outDir, name);
    writeFileSync(path, text);
    return path;
  };

  const releaseState = (tag: string): ReleaseState | null => {
    let text: string;
    try {
      text = runCommand(commands.releaseView(tag), ctx.root);
    } catch (e) {
      if (/release not found/i.test((e as Error).message)) return null;
      throw e;
    }
    const view = JSON.parse(text) as { isDraft: boolean; assets: { name: string; state: string }[] };
    return { isDraft: view.isDraft, assets: view.assets.map(({ name, state }) => ({ name, state })) };
  };

  const cleanUp = (): void => {
    const failures: string[] = [];
    for (const dir of worktrees.splice(0)) {
      try {
        runCommand(commands.worktreeRemove(dir), ctx.root);
      } catch (e) {
        failures.push((e as Error).message);
      }
      rmSync(dir, { recursive: true, force: true });
    }
    releaseDir = null;
    if (failures.length > 0) throw new Error(`Could not remove a temporary worktree (git worktree prune clears it):\n${failures.join("\n")}`);
  };

  return {
    tagExists: (tag) => tagExists(ctx.root, tag),

    prepareRelease(tag, version) {
      const dir = newWorktree(ctx.commit);
      releaseDir = dir;
      const modules = join(dir, "node_modules");
      symlinkSync(join(ctx.root, "node_modules"), modules);
      runCommand(commands.setVersion(version), dir);
      runCommand(commands.build(ctx.today), dir);
      runCommand(commands.buildPackage(), dir);
      runCommand(commands.checkPackage(), dir);
      rmSync(modules);
      runCommand(commands.addRelease(), dir);
      runCommand(commands.commitRelease(tag), dir);
      const notes = releaseNotes(loadDataset(join(dir, "data")).dataset, {
        version,
        date: ctx.today,
        previousDate: ctx.previousDate,
        report: ctx.report,
        codeChanged: ctx.codeChanged,
        changedEntityIds: ctx.changedEntityIds,
        previousIds: ctx.previousIds,
      });
      const meta = { version, dataDate: ctx.dataDate, commit: ctx.commit, builtAt: ctx.builtAt, today: ctx.today };
      const { notesFile, files } = writeReleaseFiles(ctx.outDir, dir, meta, notes);
      return { tag, version, notes, notesFile, files, worktree: dir };
    },

    prepareRetry(tag) {
      const dir = newWorktree(tag);
      const version = tag.slice(1);
      const notes = tagMessageNotes(runCommand(commands.tagNotes(tag), ctx.root), tag);
      const meta = {
        version,
        dataDate: committerDate(ctx.root, `${tag}^`, "data/"),
        commit: commitOf(ctx.root, `${tag}^`),
        builtAt: ctx.builtAt,
        today: committerDate(ctx.root, tag),
      };
      const { notesFile, files } = writeReleaseFiles(ctx.outDir, dir, meta, notes);
      return { tag, version, notes, notesFile, files, worktree: dir };
    },

    tagRelease(prepared) {
      if (releaseDir === null) throw new Error(`No release commit to tag for ${prepared.tag}`);
      runCommand(commands.tag(prepared.tag, prepared.notesFile), releaseDir);
    },

    pushTag: (tag) => void runCommand(commands.pushTag(tag), ctx.root),

    abandon(tag) {
      if (tagExists(ctx.root, tag)) runCommand(commands.deleteTag(tag), ctx.root);
      cleanUp();
    },

    releaseState,

    previousReleaseState: releaseState,

    createRelease: (prepared) => void runCommand(commands.releaseCreate(prepared), ctx.root),

    deleteDraftRelease: (tag) => void runCommand(commands.releaseDelete(tag), ctx.root),

    changelogPrExists: (tag) => (JSON.parse(runCommand(commands.prList(tag), ctx.root)) as unknown[]).length > 0,

    openChangelogPr(prepared) {
      const { tag } = prepared;
      runCommand(commands.fetchMain(), ctx.root);
      if (runCommand(commands.remoteBranch(tag), ctx.root).trim() === "") {
        const dir = newWorktree("origin/main");
        const path = join(dir, "CHANGELOG.md");
        writeFileSync(path, prependChangelog(existsSync(path) ? readFileSync(path, "utf-8") : null, prepared.notes));
        runCommand(commands.setVersion(prepared.version), dir);
        runCommand(commands.addChangelog(), dir);
        runCommand(commands.commitChangelog(tag), dir);
        runCommand(commands.pushChangelog(tag), dir);
      }
      runCommand(commands.prCreate(tag, writeOut("changelog-pr.md", changelogPrBody(prepared, ctx.repository))), ctx.root);
    },

    closeReleaseIssue(tag) {
      const issue = findIssue();
      if (issue !== null) runCommand(commands.issueClose(issue, tag), ctx.root);
    },

    updateReleaseIssue(body) {
      const bodyFile = writeOut("issue.md", body);
      const labels = JSON.parse(runCommand(commands.labelList(), ctx.root)) as { name: string }[];
      if (!labels.some((label) => label.name === RELEASE_LABEL)) runCommand(commands.labelCreate(), ctx.root);
      const issue = findIssue();
      runCommand(issue === null ? commands.issueCreate(bodyFile) : commands.issueEdit(issue, bodyFile), ctx.root);
    },

    runSiteWorkflow: () => void runCommand(commands.siteRun(), ctx.root),

    npmHasVersion(version) {
      try {
        return runCommand(commands.npmView(version), ctx.root).trim() === version;
      } catch (e) {
        if (/E404|is not in this registry/.test((e as Error).message)) return false;
        throw e;
      }
    },

    packageProblem(prepared) {
      const pkg = JSON.parse(readFileSync(join(prepared.worktree, "package.json"), "utf-8")) as { version?: string; files?: unknown; exports?: unknown };
      if (pkg.files === undefined || pkg.exports === undefined) return "Its package.json has no files or exports.";
      if (!existsSync(join(prepared.worktree, PACKAGE_ENTRY))) return `It has no ${PACKAGE_ENTRY}.`;
      if (pkg.version !== prepared.version) throw new Error(`package.json in ${prepared.tag} says ${pkg.version}, not ${prepared.version}; not publishing.`);
      return null;
    },

    publishPackage: (prepared) => void runCommand(commands.npmPublish(), prepared.worktree),

    publishDryRun: (prepared) => packedPaths(runCommand(commands.npmPublishDryRun(), prepared.worktree)),

    cleanUp,
  };
}

export function dryRunEffects(real: ReleaseEffects, plan: string[], packageFiles: string[]): Effects {
  const would = (command: Command | string, note = "") => {
    plan.push(`would run: ${typeof command === "string" ? command : formatCommand(command)}${note}`);
  };
  const CHANGELOG_WORKTREE = "<worktree of origin/main>";
  return {
    tagExists: (tag) => real.tagExists(tag),
    prepareRelease: (tag, version) => real.prepareRelease(tag, version),
    prepareRetry: (tag) => real.prepareRetry(tag),
    tagRelease: (prepared) => would(commands.tag(prepared.tag, prepared.notesFile), "   # in the release worktree"),
    pushTag: (tag) => would(commands.pushTag(tag)),
    abandon: () => real.cleanUp(),
    releaseState(tag) {
      would(commands.releaseView(tag), "   # assumed missing; a draft is deleted (tag kept) and created fresh");
      return null;
    },
    previousReleaseState(tag) {
      would(commands.releaseView(tag), "   # the previous Release; assumed published and complete");
      return { isDraft: false, assets: [] };
    },
    createRelease: (prepared) => would(commands.releaseCreate(prepared)),
    deleteDraftRelease: (tag) => would(commands.releaseDelete(tag)),
    changelogPrExists(tag) {
      would(commands.prList(tag), "   # assumed none");
      return false;
    },
    openChangelogPr(prepared) {
      const { tag } = prepared;
      would(commands.fetchMain());
      would(commands.remoteBranch(tag), "   # the rest assumes the branch is missing");
      would(commands.worktreeAdd(CHANGELOG_WORKTREE, "origin/main"));
      plan.push(`would edit: ${CHANGELOG_WORKTREE}/CHANGELOG.md, prepending notes.md under the header`);
      for (const command of [commands.setVersion(prepared.version), commands.addChangelog(), commands.commitChangelog(tag), commands.pushChangelog(tag)]) {
        would(command, `   # in ${CHANGELOG_WORKTREE}`);
      }
      would(commands.prCreate(tag, "<changelog-pr.md>"));
    },
    closeReleaseIssue(tag) {
      would(commands.issueList());
      would(commands.issueClose("<number>", tag), "   # only when an open issue has the exact title");
    },
    updateReleaseIssue() {
      would(commands.labelList());
      would(commands.labelCreate(), "   # only when no label is named exactly release");
      would(commands.issueList());
      would(commands.issueEdit("<number>", "<issue.md>"), "   # when the issue is open");
      would(commands.issueCreate("<issue.md>"), "   # otherwise");
    },
    runSiteWorkflow: () => would(commands.siteRun()),
    packageProblem: (prepared) => real.packageProblem(prepared),
    npmHasVersion(version) {
      would(commands.npmView(version));
      return false;
    },
    publishPackage(prepared) {
      packageFiles.push(...real.publishDryRun(prepared));
      would(commands.npmPublish(), "   # in the release worktree");
    },
    cleanUp: () => real.cleanUp(),
  };
}
