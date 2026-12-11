import type { Dataset } from "../state.js";
import type { SearchResult } from "./open-points.js";
export declare function searchEntities(dataset: Dataset, today: string, text: string, limit: number): SearchResult[];
