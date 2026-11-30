export type Run = (command: string, args: string[]) => Promise<string>;

export function branchFor(id: string): string {
  return `backfill/${id.replace(/\//g, "-")}`;
}

export async function ensureCleanBase(run: Run, base = "main"): Promise<void> {
  if ((await run("git", ["status", "--porcelain"])).trim() !== "") {
    throw new Error("The working tree has uncommitted changes; commit or stash them before opening a backfill PR");
  }
  const branch = (await run("git", ["branch", "--show-current"])).trim();
  if (branch !== base) throw new Error(`A backfill PR must start on ${base}, not ${branch || "a detached HEAD"}`);
}

export async function openPullRequest(
  run: Run,
  opts: { id: string; file: string; bodyFile: string; base?: string },
): Promise<string> {
  const base = opts.base ?? "main";
  const branch = branchFor(opts.id);
  const title = `backfill: ${opts.id}`;
  if ((await run("git", ["branch", "--list", branch])).trim() !== "") {
    throw new Error(`Branch ${branch} already exists from an earlier attempt; merge or delete it, then rerun`);
  }
  await run("git", ["switch", "-c", branch]);
  let committed = false;
  try {
    await run("git", ["add", opts.file]);
    if ((await run("git", ["diff", "--cached", "--name-only"])).trim() === "") {
      throw new Error(`${opts.file} is unchanged from ${base}; there is nothing to open a PR for`);
    }
    await run("git", ["commit", "-m", title]);
    committed = true;
    await run("git", ["push", "-u", "origin", branch]);
    const url = await run("gh", ["pr", "create", "--base", base, "--head", branch, "--title", title, "--body-file", opts.bodyFile]);
    return url.trim();
  } finally {
    await run("git", ["switch", base]);
    if (!committed) await run("git", ["branch", "-D", branch]);
  }
}
