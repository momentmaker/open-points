import { CABINS } from "../../awards.js";
import { isValidFullDate } from "../../dates.js";

export interface CliArgs {
  command: string;
  positionals: string[];
  flags: Record<string, string | true>;
}

interface CommandSpec {
  min: number;
  max: number;
  arguments: string;
  flags: string[];
  required: string[];
}

const COMMANDS: Record<string, CommandSpec> = {
  card: { min: 1, max: 1, arguments: "<id>", flags: [], required: [] },
  program: { min: 1, max: 1, arguments: "<id>", flags: [], required: [] },
  entity: { min: 1, max: 1, arguments: "<id>", flags: [], required: [] },
  routes: { min: 2, max: 2, arguments: "<from-program> <to-carrier>", flags: ["holding", "max-hops"], required: [] },
  award: { min: 3, max: 3, arguments: "<program> <from> <to>", flags: ["cabin", "carrier", "via", "date"], required: ["cabin", "carrier"] },
  eligibility: { min: 1, max: 1, arguments: "<card>", flags: ["history"], required: ["history"] },
  search: { min: 1, max: Infinity, arguments: "<text>", flags: ["limit"], required: [] },
  changes: { min: 0, max: 0, arguments: "", flags: ["since", "limit"], required: [] },
};

const SHARED_VALUE_FLAGS = ["as-of", "audience", "dataset"];
const BOOLEAN_FLAGS = ["json", "help", "version"];
const ALL_VALUE_FLAGS = new Set([...SHARED_VALUE_FLAGS, ...Object.values(COMMANDS).flatMap((spec) => spec.flags)]);

export const USAGE = `Usage: open-points <command> [flags]

Commands:
  card <id>                          A card's state on a date
  program <id>                       A points program's state on a date
  entity <id>                        Any entity's state on a date
  routes <from-program> <to-carrier> Transfer paths to a program that books the airline
        [--holding <card>,...] [--max-hops <n>]
  award <program> <from> <to>        The chart price for one itinerary
        --cabin economy|premium|business|first --carrier <XX>
        [--via <AAA>,...] [--date YYYY-MM-DD]
  eligibility <card>                 Approval and bonus verdicts for a card
        --history <file.json>
  search <text> [--limit <n>]        Ids, kinds and names
  changes [--since YYYY-MM-DD] [--limit <n>]
                                     Recent changes

Flags for every command:
  --as-of YYYY-MM-DD       Answer for that date (default: today)
  --audience new|existing  Applicants the answer is for (default: new)
  --json                   Print the answer as JSON
  --dataset <file.json>    Answer from this dataset.json instead of the bundled one
  --help                   Print this help
  --version                Print the package and dataset versions

Ids are full ids, such as us/cards/chase/sapphire-reserve. --carrier and the
<to-carrier> argument also take an airline code, such as NH.`;

type Usage = { usage: string };

function checkedValue(name: string, value: string): string | null {
  if (name === "as-of" || name === "since" || name === "date") {
    return isValidFullDate(value) ? null : `--${name} must be a real YYYY-MM-DD date, got "${value}".`;
  }
  if (name === "audience") return value === "new" || value === "existing" ? null : `--audience must be new or existing, got "${value}".`;
  if (name === "cabin") return (CABINS as readonly string[]).includes(value) ? null : `--cabin must be one of ${CABINS.join(", ")}, got "${value}".`;
  if (name === "limit" || name === "max-hops") return /^[1-9]\d*$/.test(value) ? null : `--${name} must be a positive whole number, got "${value}".`;
  if (name === "holding" || name === "via") return value.split(",").every((part) => part.trim() !== "") ? null : `--${name} needs a comma-separated list, got "${value}".`;
  return null;
}

export function parseCliArgs(argv: string[]): CliArgs | Usage {
  const positionals: string[] = [];
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith("--")) {
      positionals.push(token);
      continue;
    }
    const name = token.slice(2);
    if (BOOLEAN_FLAGS.includes(name)) {
      flags[name] = true;
      continue;
    }
    if (!ALL_VALUE_FLAGS.has(name)) return { usage: `Unknown flag ${token}.` };
    if (name in flags) return { usage: `--${name} is given more than once.` };
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) return { usage: `--${name} needs a value.` };
    const problem = checkedValue(name, value);
    if (problem) return { usage: problem };
    flags[name] = value;
    i++;
  }

  const [command = "", ...rest] = positionals;
  if (flags.help || flags.version) return { command, positionals: rest, flags };
  if (command === "") return { usage: "Missing command." };
  const spec = COMMANDS[command];
  if (!spec) return { usage: `Unknown command "${command}".` };
  for (const name of Object.keys(flags)) {
    if (SHARED_VALUE_FLAGS.includes(name) || BOOLEAN_FLAGS.includes(name)) continue;
    if (!spec.flags.includes(name)) return { usage: `--${name} does not apply to ${command}.` };
  }
  if (rest.length < spec.min) return { usage: `${command} needs ${spec.arguments}.` };
  if (rest.length > spec.max) return { usage: `Too many arguments for ${command}; it takes ${spec.arguments || "no arguments"}.` };
  for (const name of spec.required) {
    if (!(name in flags)) return { usage: `${command} needs --${name}.` };
  }
  return { command, positionals: rest, flags };
}
