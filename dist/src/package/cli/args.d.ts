export interface CliArgs {
    command: string;
    positionals: string[];
    flags: Record<string, string | true>;
}
export declare const USAGE = "Usage: open-points <command> [flags]\n\nCommands:\n  card <id>                          A card's state on a date\n  program <id>                       A points program's state on a date\n  entity <id>                        Any entity's state on a date\n  routes <from-program> <to-carrier> Transfer paths to a program that books the airline\n        [--holding <card>,...] [--max-hops <n>]\n  award <program> <from> <to>        The chart price for one itinerary\n        --cabin economy|premium|business|first --carrier <XX>\n        [--via <AAA>,...] [--date YYYY-MM-DD]\n  eligibility <card>                 Approval and bonus verdicts for a card\n        --history <file.json>\n  search <text> [--limit <n>]        Ids, kinds and names\n  changes [--since YYYY-MM-DD] [--limit <n>]\n                                     Recent changes\n\nFlags for every command:\n  --as-of YYYY-MM-DD       Answer for that date (default: today)\n  --audience new|existing  Applicants the answer is for (default: new)\n  --json                   Print the answer as JSON\n  --dataset <file.json>    Answer from this dataset.json instead of the bundled one\n  --help                   Print this help\n  --version                Print the package and dataset versions\n\nIds are full ids, such as us/cards/chase/sapphire-reserve. --carrier and the\n<to-carrier> argument also take an airline code, such as NH.";
type Usage = {
    usage: string;
};
export declare function parseCliArgs(argv: string[]): CliArgs | Usage;
export {};
