import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Run } from "../backfill/pr.js";

export const WATCH_LABEL = "watcher";
export const LEAD_LABEL = "lead";

export interface IssueRef {
  number: number;
  title: string;
}

export interface PrInput {
  branch: string;
  file: string;
  content: string;
  title: string;
  body: string;
}

export interface Forge {
  openIssues(label: string): Promise<IssueRef[]>;
  createIssue(title: string, body: string, labels: string[]): Promise<number>;
  commentIssue(n: number, body: string): Promise<void>;
  closeIssue(n: number, comment: string): Promise<void>;
  openPrFile(branch: string, file: string): Promise<string | null>;
  upsertPr(input: PrInput): Promise<string>;
}

export async function upsertIssue(forge: Forge, title: string, body: string, labels: string[] = [WATCH_LABEL]): Promise<number> {
  const existing = (await forge.openIssues(WATCH_LABEL)).find((i) => i.title === title);
  if (existing) {
    await forge.commentIssue(existing.number, body);
    return existing.number;
  }
  return forge.createIssue(title, body, labels);
}

export async function closeIssueTitled(forge: Forge, title: string, comment: string): Promise<boolean> {
  const existing = (await forge.openIssues(WATCH_LABEL)).find((i) => i.title === title);
  if (!existing) return false;
  await forge.closeIssue(existing.number, comment);
  return true;
}

export class MemoryForge implements Forge {
  readonly issues: { number: number; title: string; body: string; labels: string[]; open: boolean; comments: string[] }[] = [];
  readonly prs = new Map<string, { content: string; title: string; bodies: string[] }>();

  async openIssues(label: string): Promise<IssueRef[]> {
    return this.issues.filter((i) => i.open && i.labels.includes(label)).map(({ number, title }) => ({ number, title }));
  }
  async createIssue(title: string, body: string, labels: string[]): Promise<number> {
    const number = this.issues.length + 1;
    this.issues.push({ number, title, body, labels, open: true, comments: [] });
    return number;
  }
  async commentIssue(n: number, body: string): Promise<void> {
    this.issues[n - 1].comments.push(body);
  }
  async closeIssue(n: number, comment: string): Promise<void> {
    this.issues[n - 1].comments.push(comment);
    this.issues[n - 1].open = false;
  }
  async openPrFile(branch: string, _file: string): Promise<string | null> {
    return this.prs.get(branch)?.content ?? null;
  }
  async upsertPr(input: PrInput): Promise<string> {
    const pr = this.prs.get(input.branch);
    if (pr) {
      pr.content = input.content;
      pr.bodies.push(input.body);
    } else {
      this.prs.set(input.branch, { content: input.content, title: input.title, bodies: [input.body] });
    }
    return `memory://${input.branch}`;
  }
}

type WriteFile = (path: string, content: string) => void;

const writeWithDirs: WriteFile = (path, content) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
};

export class GhForge implements Forge {
  constructor(
    private readonly run: Run,
    private readonly base = "main",
    private readonly write: WriteFile = writeWithDirs,
  ) {}

  async openIssues(label: string): Promise<IssueRef[]> {
    return JSON.parse(await this.run("gh", ["issue", "list", "--label", label, "--state", "open", "--limit", "500", "--json", "number,title"])) as IssueRef[];
  }

  async createIssue(title: string, body: string, labels: string[]): Promise<number> {
    const url = await this.run("gh", ["issue", "create", "--title", title, "--body", body, ...labels.flatMap((l) => ["--label", l])]);
    return Number(url.trim().split("/").at(-1));
  }

  async commentIssue(n: number, body: string): Promise<void> {
    await this.run("gh", ["issue", "comment", String(n), "--body", body]);
  }

  async closeIssue(n: number, comment: string): Promise<void> {
    await this.run("gh", ["issue", "close", String(n), "--comment", comment]);
  }

  private async openPr(branch: string): Promise<{ number: number; url: string } | null> {
    const list = JSON.parse(await this.run("gh", ["pr", "list", "--head", branch, "--state", "open", "--json", "number,url"])) as { number: number; url: string }[];
    return list[0] ?? null;
  }

  async openPrFile(branch: string, file: string): Promise<string | null> {
    if (!(await this.openPr(branch))) return null;
    await this.run("git", ["fetch", "origin", branch]);
    return this.run("git", ["show", `origin/${branch}:${file}`]);
  }

  async upsertPr(input: PrInput): Promise<string> {
    if ((await this.run("git", ["status", "--porcelain"])).trim()) {
      throw new Error("The working tree has uncommitted changes; the watcher can't open a PR from it");
    }
    const open = await this.openPr(input.branch);
    if (!open && (await this.run("git", ["ls-remote", "--heads", "origin", input.branch])).trim()) {
      throw new Error(`Branch ${input.branch} exists on origin without an open PR; delete it (git push origin --delete ${input.branch}) so the watcher can open a new one`);
    }
    await this.run("git", ["fetch", "origin", open ? input.branch : this.base]);
    await this.run("git", ["switch", "-C", input.branch, `origin/${open ? input.branch : this.base}`]);
    let failure: unknown;
    try {
      return await this.commitAndOpen(input, open);
    } catch (error) {
      failure = error;
      await this.run("git", ["reset", "--hard"]).catch(() => undefined);
      throw error;
    } finally {
      try {
        await this.run("git", ["switch", this.base]);
      } catch (switchError) {
        if (failure === undefined) throw switchError;
      }
    }
  }

  private async commitAndOpen(input: PrInput, open: { number: number; url: string } | null): Promise<string> {
    this.write(input.file, input.content);
    await this.run("git", ["add", input.file]);
    if (!(await this.run("git", ["diff", "--cached", "--name-only"])).trim()) {
      if (open) return open.url;
      throw new Error(`${input.file} is unchanged from ${this.base}; there is nothing to open a PR for`);
    }
    await this.run("git", ["commit", "-m", input.title]);
    await this.run("git", ["push", "-u", "origin", input.branch]);
    await this.run("gh", ["workflow", "run", "validate.yml", "--ref", input.branch]).catch(() => undefined);
    if (open) {
      await this.run("gh", ["pr", "comment", String(open.number), "--body", input.body]);
      return open.url;
    }
    try {
      const url = await this.run("gh", ["pr", "create", "--draft", "--base", this.base, "--head", input.branch, "--title", input.title, "--body", input.body, "--label", WATCH_LABEL]);
      return url.trim();
    } catch (error) {
      await this.run("git", ["push", "origin", "--delete", input.branch]).catch(() => undefined);
      throw error;
    }
  }
}
