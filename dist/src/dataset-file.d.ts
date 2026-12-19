import type { Redirects } from "./redirect-ids.js";
import type { Dataset } from "./state.js";
export interface DatasetFile {
    version: string;
    today: string;
    entities: Record<string, unknown>;
    redirects: Redirects;
}
export declare function datasetFromFile(file: DatasetFile): Dataset;
export declare function datasetFileText(file: DatasetFile): string;
