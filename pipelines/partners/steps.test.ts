import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Fetcher } from "../fetch/http.js";
import { loadOverrides, ScriptedProposer, type OverrideTable, type Proposal } from "./aliases.js";
import type { PartnerRow } from "./extract.js";
import { diskStore, buildWrites } from "./records.js";
import { pageText, resolveRows, restoreTree, validateWrites, validationSummary } from "./steps.js";

const dataDir = join(import.meta.dirname, "../../data");
const row = (partner: string): PartnerRow => ({ partner, kind: "airline", ratio_from: 1, ratio_to: 1, minimum: 1000, increment: 1000, fee: null, transfer_time: null, quote: `${partner} 1:1` });
const proposal: Proposal = { name: "Delta SkyMiles", kind: "airline", slug: "delta-skymiles", programName: "Delta SkyMiles", iata: "DL", carrierName: "Delta Air Lines" };

test("the same unknown name on two rows is proposed once and resolves to one program", async () => {
  const proposer = new ScriptedProposer([proposal]);
  const resolved = await resolveRows([{ row: row("Delta SkyMiles"), url: "https://a", sourceKind: "official-page" }, { row: row("delta skymiles"), url: "https://b", sourceKind: "official-page" }], {}, {}, proposer);
  assert.deepEqual(proposer.calls, ["Delta SkyMiles"]);
  assert.deepEqual(resolved.map((r) => r.to), ["global/programs/delta-skymiles", "global/programs/delta-skymiles"]);
  assert.deepEqual(resolved.map((r) => r.url), ["https://a", "https://b"]);
});

test("a name in the alias table resolves without a proposal", async () => {
  const proposer = new ScriptedProposer([]);
  const [r] = await resolveRows([{ row: row("Aeroplan"), url: "https://a", sourceKind: "official-page" }], { aeroplan: "global/programs/aeroplan" }, {}, proposer);
  assert.equal(r.to, "global/programs/aeroplan");
  assert.equal(r.proposal, null);
});

const overrides: OverrideTable = {
  "virgin atlantic": { kind: "airline", slug: "virgin-atlantic-flying-club", programName: "Flying Club", iata: "VS", carrierName: "Virgin Atlantic" },
};

test("a reviewed override is used instead of asking the proposer", async () => {
  const proposer = new ScriptedProposer([]);
  const [r] = await resolveRows([{ row: row("Virgin Atlantic"), url: "https://a", sourceKind: "official-page" }], {}, overrides, proposer);
  assert.deepEqual(proposer.calls, []);
  assert.equal(r.to, "global/programs/virgin-atlantic-flying-club");
  assert.deepEqual(r.proposal, { name: "Virgin Atlantic", ...overrides["virgin atlantic"] });
});

test("an alias wins over an override", async () => {
  const proposer = new ScriptedProposer([]);
  const [r] = await resolveRows([{ row: row("Virgin Atlantic"), url: "https://a", sourceKind: "official-page" }], { "virgin atlantic": "global/programs/flying-club" }, overrides, proposer);
  assert.equal(r.to, "global/programs/flying-club");
  assert.equal(r.proposal, null);
});

test("the shipped override table loads", () => {
  assert.deepEqual(loadOverrides(join(import.meta.dirname, "overrides.json")), {});
});

test("an override keyed by a name that isn't normalized is rejected", () => {
  const file = join(mkdtempSync(join(tmpdir(), "overrides-")), "overrides.json");
  writeFileSync(file, JSON.stringify({ "Virgin Atlantic": overrides["virgin atlantic"] }));
  assert.throws(() => loadOverrides(file), /"Virgin Atlantic".*"virgin atlantic"/);
});

test("a page that answers 403 is rejected before extraction", async () => {
  const fetcher: Fetcher = { get: async (url) => ({ url, status: 403, fetchedAt: "", body: "denied" }) };
  await assert.rejects(pageText({ url: "https://x/p", render: false }, fetcher, { renderUrl: async () => "" }), /https:\/\/x\/p returned HTTP 403/);
});

test("a rendered page is read through the renderer", async () => {
  const fetcher: Fetcher = { get: async () => assert.fail("not fetched") };
  const text = await pageText({ url: "https://x/p", render: true }, fetcher, { renderUrl: async () => "<main><p>Aeroplan 1:1</p></main>" });
  assert.match(text, /Aeroplan 1:1/);
});

test("validateWrites reports a broken record and leaves the source untouched", () => {
  const before = readdirSync(dataDir, { recursive: true }).length;
  const store = diskStore(dataDir);
  const { writes } = buildWrites({ source: "us/programs/amex-mr", rows: [{ row: row("Delta SkyMiles"), to: "global/programs/delta-skymiles", proposal, url: "https://x", sourceKind: "official-page" }], today: "2026-12-05", store });
  assert.deepEqual(validateWrites(dataDir, writes), []);
  const broken = structuredClone(writes.get("global/programs/delta-skymiles")!);
  (broken.initial.state as Record<string, unknown>).type = "not-a-kind";
  writes.set("global/programs/delta-skymiles", broken);
  assert.ok(validateWrites(dataDir, writes).length > 0);
  assert.equal(readdirSync(dataDir, { recursive: true }).length, before);
  assert.equal(diskStore(dataDir).read("global/programs/delta-skymiles"), null);
});

test("restoreTree restores tracked files from HEAD and unstages and deletes created ones", async () => {
  const dir = mkdtempSync(join(tmpdir(), "restore-"));
  mkdirSync(join(dir, "data"));
  const made = join(dir, "data/new.json");
  writeFileSync(made, "{}");
  const calls: string[] = [];
  const run = async (command: string, args: string[]) => (calls.push([command, ...args].join(" ")), "");
  await restoreTree(run, ["data/a.json"], ["data/new.json"], dir);
  assert.deepEqual(calls, ["git restore --source=HEAD --staged --worktree -- data/a.json", "git rm -q --cached --ignore-unmatch -- data/new.json"]);
  assert.equal(existsSync(made), false);
});

test("restoreTree with nothing to restore runs nothing", async () => {
  const calls: string[] = [];
  await restoreTree(async (c) => (calls.push(c), ""), [], [], "/nowhere");
  assert.deepEqual(calls, []);
});

test("the validation summary says the records pass or lists each issue", () => {
  assert.equal(validationSummary([]), "The new records pass validation.");
  assert.equal(validationSummary([{ file: "data/a.json", message: "bad" }, { file: "data/b.json", message: "worse" }]), "The new records fail validation:\ndata/a.json: bad\ndata/b.json: worse");
});

test("each resolved row keeps the kind of page it came from", async () => {
  const proposer = new ScriptedProposer([]);
  const resolved = await resolveRows([{ row: row("Aeroplan"), url: "https://bank", sourceKind: "official-page" }, { row: row("Aeroplan"), url: "https://blog", sourceKind: "blog" }], { aeroplan: "global/programs/aeroplan" }, {}, proposer);
  assert.deepEqual(resolved.map((r) => r.sourceKind), ["official-page", "blog"]);
});
