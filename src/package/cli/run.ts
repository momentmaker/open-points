import { datasetFromFile, type DatasetFile } from "../../dataset-file.js";
import type { Timeline } from "../../replay.js";
import type { Dataset } from "../../state.js";
import { quoteRow } from "../../../site/src/model/award-tool.js";
import { createOpenPoints, type Found, type OpenPoints } from "../open-points.js";
import { parseCliArgs, USAGE, type CliArgs } from "./args.js";
import { awardLines, changeLines, eligibilityLines, foundLines, routeLines, searchLines, unknownToolLine } from "./format.js";
import { parseHistory } from "./history.js";

export interface CliDeps {
  load(datasetPath: string | null): DatasetFile;
  readText(path: string): string;
  today(): string;
  packageVersion: string;
}

export interface CliResult {
  stdout: string;
  stderr: string;
  code: 0 | 1 | 2;
}

class Failure extends Error {}

interface Context {
  op: OpenPoints;
  dataset: Dataset;
  args: CliArgs;
  deps: CliDeps;
}

const lastSegment = (id: string) => id.slice(id.lastIndexOf("/") + 1);
const list = (value: string | true | undefined) => (typeof value === "string" ? value.split(",").map((part) => part.trim()) : undefined);

function printed(lines: string[]): string {
  return `${lines.join("\n")}\n`;
}

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function notFound(op: OpenPoints, id: string): Failure {
  const close = op.search(lastSegment(id), { limit: 3 }).map((result) => result.id);
  const hint = close.length > 0 ? `\nDid you mean: ${close.join(", ")}?` : "";
  return new Failure(`No entity "${id}".${hint}`);
}

function known(op: OpenPoints, id: string): string {
  if (op.entity(id) === null) throw notFound(op, id);
  return id;
}

function iataCodes(timeline: Timeline): string[] {
  const initial = (timeline.initial.state as { iata?: unknown }).iata;
  const changed = timeline.events.flatMap((event) => event.changes.filter((change) => change.path === "/iata").map((change) => (change as { to?: unknown }).to));
  return [initial, ...changed].filter((code): code is string => typeof code === "string").map((code) => code.toUpperCase());
}

function carrierId({ op, dataset }: Context, asked: string): string {
  if (asked.includes("/")) return known(op, asked);
  const code = asked.toUpperCase();
  const matches = [...dataset.entities.values()]
    .filter((entity) => entity.kind === "carrier" && iataCodes(entity.json as Timeline).includes(code))
    .map((entity) => entity.id)
    .sort();
  if (matches.length === 0) throw new Failure(`No airline with code "${asked}".`);
  if (matches.length > 1) throw new Failure(`The code "${asked}" matches more than one airline: ${matches.join(", ")}. Use the full id.`);
  return matches[0];
}

function lookup(ctx: Context, find: (id: string) => Found<unknown> | null): string {
  const id = ctx.args.positionals[0];
  const found = find(id);
  if (found === null) throw notFound(ctx.op, id);
  return ctx.args.flags.json ? json(found) : printed(foundLines(ctx.dataset, found));
}

function routesCommand(ctx: Context): string {
  const { op, dataset, args } = ctx;
  const [from, to] = args.positionals;
  const holding = list(args.flags.holding)?.map((card) => known(op, card));
  const maxHops = typeof args.flags["max-hops"] === "string" ? Number(args.flags["max-hops"]) : undefined;
  const found = op.routes(known(op, from), carrierId(ctx, to), { holding, maxHops });
  if (args.flags.json) return json(found);
  if (found === null) return printed([unknownToolLine(op.asOfDate, "some of the programs, transfers, airlines and alliances")]);
  return printed(routeLines(dataset, found, op.asOfDate));
}

function awardCommand(ctx: Context): string {
  const { op, dataset, args } = ctx;
  const [program, from, to] = args.positionals;
  const via = list(args.flags.via);
  const date = typeof args.flags.date === "string" ? args.flags.date : undefined;
  const quote = op.awardPrice({
    program: known(op, program),
    from,
    to,
    cabin: args.flags.cabin as "economy" | "premium" | "business" | "first",
    carrier: carrierId(ctx, args.flags.carrier as string),
    ...(via ? { via } : {}),
    ...(date ? { date } : {}),
  });
  if (args.flags.json) return json(quote);
  if (quote === null) return printed([unknownToolLine(op.asOfDate, "the program, the airline, its award chart or an alliance")]);
  return printed(awardLines(quoteRow(dataset, quote, op.asOfDate, {}), quote));
}

function eligibilityCommand({ op, dataset, args, deps }: Context): string {
  const path = args.flags.history as string;
  let text: string;
  try {
    text = deps.readText(path);
  } catch (error) {
    throw new Failure(`Could not read the history file ${path}: ${(error as Error).message}`);
  }
  const history = parseHistory(text);
  if ("error" in history) throw new Failure(history.error);
  const result = op.eligibility(known(op, args.positionals[0]), history.entries);
  if (args.flags.json) return json(result);
  if (result === null) return printed([unknownToolLine(op.asOfDate, "some of the rules, issuers and cards")]);
  return printed(eligibilityLines(dataset, result, op.asOfDate));
}

function searchCommand({ op, args }: Context): string {
  const limit = typeof args.flags.limit === "string" ? Number(args.flags.limit) : undefined;
  const results = op.search(args.positionals.join(" "), { limit });
  return args.flags.json ? json(results) : printed(searchLines(results));
}

function changesCommand({ op, args }: Context): string {
  const since = typeof args.flags.since === "string" ? args.flags.since : undefined;
  const limit = typeof args.flags.limit === "string" ? Number(args.flags.limit) : undefined;
  const items = op.changes({ since, limit });
  return args.flags.json ? json(items) : printed(changeLines(items));
}

const COMMANDS: Record<string, (ctx: Context) => string> = {
  card: (ctx) => lookup(ctx, (id) => ctx.op.card(id)),
  program: (ctx) => lookup(ctx, (id) => ctx.op.program(id)),
  entity: (ctx) => lookup(ctx, (id) => ctx.op.entity(id)),
  routes: routesCommand,
  award: awardCommand,
  eligibility: eligibilityCommand,
  search: searchCommand,
  changes: changesCommand,
};

function loaded(deps: CliDeps, path: string | null): DatasetFile {
  let file: unknown;
  try {
    file = deps.load(path);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Failure(path === null ? reason : `Could not read the dataset file ${path}: ${reason}`);
  }
  const record = (file ?? {}) as Record<string, unknown>;
  const missing = [
    typeof record.version === "string" ? null : "version",
    typeof record.today === "string" ? null : "today",
    typeof record.entities === "object" && record.entities !== null ? null : "entities",
    typeof record.redirects === "object" && record.redirects !== null ? null : "redirects",
  ].find((field) => field !== null);
  if (missing) throw new Failure(`${path ?? "The bundled dataset"} is not an open-points dataset.json (missing ${missing}).`);
  return file as DatasetFile;
}

const fail = (message: string, code: 1 | 2): CliResult => ({ stdout: "", stderr: `${message}\n`, code });

export function runCli(argv: string[], deps: CliDeps): CliResult {
  const args = parseCliArgs(argv);
  if ("usage" in args) return fail(`${args.usage}\nRun open-points --help for usage.`, 2);
  if (args.flags.help) return { stdout: `${USAGE}\n`, stderr: "", code: 0 };
  try {
    const file = loaded(deps, typeof args.flags.dataset === "string" ? args.flags.dataset : null);
    if (args.flags.version) return { stdout: `open-points ${deps.packageVersion} (data ${file.version})\n`, stderr: "", code: 0 };
    const op = createOpenPoints(file, {
      asOf: typeof args.flags["as-of"] === "string" ? args.flags["as-of"] : undefined,
      audience: args.flags.audience === "existing" ? "existing" : args.flags.audience === "new" ? "new" : undefined,
      today: deps.today,
    });
    const stdout = COMMANDS[args.command]({ op, dataset: datasetFromFile(file), args, deps });
    return { stdout, stderr: "", code: 0 };
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error), 1);
  }
}
