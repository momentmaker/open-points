import { datasetFromFile, type DatasetFile } from "../../dataset-file.js";
import type { Dataset } from "../../state.js";
import { quoteRow } from "../../../site/src/model/award-tool.js";
import { createOpenPoints, type Found, type OpenPoints } from "../open-points.js";
import { parseCliArgs, USAGE, type CliArgs } from "./args.js";
import { awardLines, changeLines, eligibilityLines, foundLines, routeLines, searchLines } from "./format.js";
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

function carrierId(op: OpenPoints, asked: string): string {
  if (asked.includes("/")) return known(op, asked);
  const code = asked.toUpperCase();
  const found = op.list("carrier").find(({ id }) => (op.entity(id)?.state as { iata?: string } | null)?.iata?.toUpperCase() === code);
  if (!found) throw new Failure(`No airline with code "${asked}".`);
  return found.id;
}

function lookup(ctx: Context, find: (id: string) => Found<unknown> | null): string {
  const id = ctx.args.positionals[0];
  const found = find(id);
  if (found === null) throw notFound(ctx.op, id);
  return ctx.args.flags.json ? json(found) : printed(foundLines(ctx.dataset, found));
}

function routesCommand({ op, dataset, args }: Context): string {
  const [from, to] = args.positionals;
  const holding = list(args.flags.holding)?.map((card) => known(op, card));
  const maxHops = typeof args.flags["max-hops"] === "string" ? Number(args.flags["max-hops"]) : undefined;
  const found = op.routes(known(op, from), carrierId(op, to), { holding, maxHops });
  return args.flags.json ? json(found) : printed(routeLines(dataset, found, op.asOfDate));
}

function awardCommand({ op, dataset, args }: Context): string {
  const [program, from, to] = args.positionals;
  const via = list(args.flags.via);
  const date = typeof args.flags.date === "string" ? args.flags.date : undefined;
  const quote = op.awardPrice({
    program: known(op, program),
    from,
    to,
    cabin: args.flags.cabin as "economy" | "premium" | "business" | "first",
    carrier: carrierId(op, args.flags.carrier as string),
    ...(via ? { via } : {}),
    ...(date ? { date } : {}),
  });
  return args.flags.json ? json(quote) : printed(awardLines(quoteRow(dataset, quote, op.asOfDate, {}), quote));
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
  return args.flags.json ? json(result) : printed(eligibilityLines(dataset, result, op.asOfDate));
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

const fail = (message: string, code: 1 | 2): CliResult => ({ stdout: "", stderr: `${message}\n`, code });

export function runCli(argv: string[], deps: CliDeps): CliResult {
  const args = parseCliArgs(argv);
  if ("usage" in args) return fail(`${args.usage}\nRun open-points --help for usage.`, 2);
  if (args.flags.help) return { stdout: `${USAGE}\n`, stderr: "", code: 0 };
  try {
    const file = deps.load(typeof args.flags.dataset === "string" ? args.flags.dataset : null);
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
