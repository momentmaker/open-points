import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { formatJson } from "../../src/canonical.js";
import type { Issue } from "../../src/dataset.js";
import type { Timeline } from "../../src/replay.js";
import { validate } from "../../src/validate.js";
import type { Run } from "../backfill/pr.js";
import type { Fetcher } from "../fetch/http.js";
import { htmlToText } from "../text/text.js";
import { stripChrome } from "../watch/normalize.js";
import { normalizeName, resolveName, type AliasTable, type NameProposer, type OverrideTable, type Proposal } from "./aliases.js";
import type { PartnerRow } from "./extract.js";
import type { ResolvedRow, SourceKind } from "./records.js";

export async function resolveRows(rows: { row: PartnerRow; url: string; sourceKind: SourceKind }[], aliases: AliasTable, overrides: OverrideTable, proposer: NameProposer): Promise<ResolvedRow[]> {
  const proposals = new Map<string, Proposal>();
  const resolved: ResolvedRow[] = [];
  for (const { row, url, sourceKind } of rows) {
    const known = resolveName(row.partner, aliases);
    if (known) {
      resolved.push({ row, to: known, proposal: null, url, sourceKind });
      continue;
    }
    const key = normalizeName(row.partner);
    const override = overrides[key];
    if (override) {
      resolved.push({ row, to: `global/programs/${override.slug}`, proposal: { name: row.partner, ...override }, url, sourceKind });
      continue;
    }
    let proposal = proposals.get(key);
    if (!proposal) {
      proposal = await proposer.propose(row.partner, row.kind);
      proposals.set(key, proposal);
    }
    resolved.push({ row, to: `global/programs/${proposal.slug}`, proposal, url, sourceKind });
  }
  return resolved;
}

export async function pageText(
  page: { url: string; render: boolean },
  fetcher: Fetcher,
  renderer: { renderUrl(url: string): Promise<string> },
): Promise<string> {
  let html: string;
  if (page.render) {
    html = await renderer.renderUrl(page.url);
  } else {
    const response = await fetcher.get(page.url);
    if (response.status !== 200) throw new Error(`${page.url} returned HTTP ${response.status}`);
    html = response.body;
  }
  return htmlToText(stripChrome(html));
}

export function validateWrites(dataDir: string, writes: Map<string, Timeline>): Issue[] {
  const scratch = mkdtempSync(join(tmpdir(), "partners-validate-"));
  try {
    cpSync(dataDir, join(scratch, "data"), { recursive: true });
    for (const [id, timeline] of writes) {
      const path = join(scratch, "data", `${id}.json`);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, formatJson(timeline));
    }
    return validate(join(scratch, "data"));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

export function validationSummary(issues: Issue[]): string {
  if (issues.length === 0) return "The new records pass validation.";
  return `The new records fail validation:\n${issues.map((i) => `${i.file}: ${i.message}`).join("\n")}`;
}

export async function restoreTree(run: Run, tracked: string[], created: string[], root: string): Promise<void> {
  if (tracked.length > 0) await run("git", ["restore", "--source=HEAD", "--staged", "--worktree", "--", ...tracked]);
  if (created.length > 0) {
    await run("git", ["rm", "-q", "--cached", "--ignore-unmatch", "--", ...created]);
    for (const path of created) rmSync(join(root, path), { force: true });
  }
}
