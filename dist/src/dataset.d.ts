import type { DatasetFile } from "./dataset-file.js";
import type { Dataset } from "./state.js";
export { stateOf, type Dataset, type Entity } from "./state.js";
export interface Issue {
    file: string;
    message: string;
}
export declare function loadDataset(dataDir: string): {
    dataset: Dataset;
    issues: Issue[];
};
export declare function readDatasetFile(root: string): DatasetFile;
