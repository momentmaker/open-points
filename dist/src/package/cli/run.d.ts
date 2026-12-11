import { type DatasetFile } from "../../dataset-file.js";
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
export declare function runCli(argv: string[], deps: CliDeps): CliResult;
