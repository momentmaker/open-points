export type Run = (command: string, args: string[]) => Promise<string>;

export function branchFor(id: string, kind = "backfill"): string {
  return `${kind}/${id.replace(/\//g, "-")}`;
}

export async function ensureCleanBase(run: Run, base = "main"): Promise<void> {
  if ((await run("git", ["status", "--porcelain"])).trim() !== "") {
    throw new Error("The working tree has uncommitted changes; commit or stash them before opening a PR");
  }
  const branch = (await run("git", ["branch", "--show-current"])).trim();
  if (branch !== base) throw new Error(`A backfill PR must start on ${base}, not ${branch || "a detached HEAD"}`);
  await run("git", ["fetch", "origin", base]);
  const local = (await run("git", ["rev-parse", base])).trim();
  const remote = (await run("git", ["rev-parse", `origin/${base}`])).trim();
  if (local !== remote) throw new Error(`local ${base} is not the same as origin/${base}; run git pull and retry`);
}

export async function openPullRequest(
  run: Run,
  opts: { id: string; file?: string; files?: string[]; bodyFile: string; base?: string; kind?: string },
): Promise<string> {
  const files = opts.files ?? (opts.file ? [opts.file] : []);
  if (files.length === 0) throw new Error("openPullRequest needs at least one file to stage");
  const base = opts.base ?? "main";
  const kind = opts.kind ?? "backfill";
  const branch = branchFor(opts.id, kind);
  const title = `${kind}: ${opts.id}`;
  if ((await run("git", ["branch", "--list", branch])).trim() !== "") {
    throw new Error(`Branch ${branch} already exists from an earlier attempt; merge or delete it, then rerun`);
  }
  await run("git", ["switch", "-c", branch]);
  let committed = false;
  try {
    await run("git", ["add", ...files]);
    if ((await run("git", ["diff", "--cached", "--name-only"])).trim() === "") {
      throw new Error(`${files.join(", ")} is unchanged from ${base}; there is nothing to open a PR for`);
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
