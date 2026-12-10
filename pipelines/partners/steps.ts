import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { formatJson } from "../../src/canonical.js";
import type { Issue } from "../../src/dataset.js";
import { replay, type Timeline } from "../../src/replay.js";
import { validate } from "../../src/validate.js";
import type { Run } from "../backfill/pr.js";
import type { Fetcher } from "../fetch/http.js";
import { htmlToText } from "../text/text.js";
import { stripChrome } from "../watch/normalize.js";
import { normalizeName, resolveCardName, resolveName, type AliasTable, type NameProposer, type OverrideTable, type Proposal } from "./aliases.js";
import type { PartnerRow } from "./extract.js";
import type { CardRatio, ResolvedRow, SourceKind } from "./records.js";

export interface Card {
  id: string;
  name: string;
}

export function cardsIn(dataDir: string, program: string): Card[] {
  const cards: Card[] = [];
  for (const country of readdirSync(dataDir)) {
    const dir = join(dataDir, country, "cards");
    if (!existsSync(dir)) continue;
    for (const file of readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith(".json")).sort()) {
      const timeline = JSON.parse(readFileSync(join(dir, file), "utf-8")) as Timeline;
      const state = replay(timeline, "new").state as { name?: { en?: string }; program?: unknown } | null;
      const name = state?.name?.en;
      if (name && state.program === program) cards.push({ id: timeline.id, name });
    }
  }
  return cards;
}

function resolveCardRatios(row: PartnerRow, cards: Card[], conflicts: string[]): CardRatio[] {
  const resolved: CardRatio[] = [];
  const namedAs = new Map<string, string>();
  for (const cardRatio of row.card_ratios) {
    const card = resolveCardName(cardRatio.card, cards);
    const earlier = card && namedAs.get(card);
    if (!card) conflicts.push(`${row.partner}: card '${cardRatio.card}' not found; its ratio was left out`);
    else if (earlier) conflicts.push(`${row.partner}: cards '${earlier}' and '${cardRatio.card}' are both ${card}; kept the first`);
    else {
      namedAs.set(card, cardRatio.card);
      resolved.push({ card, ratio: { from: cardRatio.ratio_from, to: cardRatio.ratio_to } });
    }
  }
  return resolved;
}

export async function resolveRows(
  rows: { row: PartnerRow; url: string; sourceKind: SourceKind }[],
  aliases: AliasTable,
  overrides: OverrideTable,
  proposer: NameProposer,
  cards: Card[],
): Promise<{ rows: ResolvedRow[]; conflicts: string[] }> {
  const proposals = new Map<string, Proposal>();
  const resolved: ResolvedRow[] = [];
  const conflicts: string[] = [];
  for (const { row, url, sourceKind } of rows) {
    const cardRatios = resolveCardRatios(row, cards, conflicts);
    const known = resolveName(row.partner, aliases);
    if (known) {
      resolved.push({ row, to: known, proposal: null, url, sourceKind, cardRatios });
      continue;
    }
    const key = normalizeName(row.partner);
    const override = overrides[key];
    if (override) {
      resolved.push({ row, to: `global/programs/${override.slug}`, proposal: { name: row.partner, ...override }, url, sourceKind, cardRatios });
      continue;
    }
    let proposal = proposals.get(key);
    if (!proposal) {
      proposal = await proposer.propose(row.partner, row.kind);
      proposals.set(key, proposal);
    }
    resolved.push({ row, to: `global/programs/${proposal.slug}`, proposal, url, sourceKind, cardRatios });
  }
  return { rows: resolved, conflicts };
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
    const redirects = join(dirname(dataDir), "redirects.json");
    if (existsSync(redirects)) cpSync(redirects, join(scratch, "redirects.json"));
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
