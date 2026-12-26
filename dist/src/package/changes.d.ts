import type { Dataset } from "../state.js";
import type { ChangeItem } from "./open-points.js";
export declare function changeItems(dataset: Dataset, today: string, opts: {
    since?: string;
    limit?: number;
}): ChangeItem[];
