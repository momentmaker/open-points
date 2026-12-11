import type { DatasetFile } from "../dataset-file.js";
import { type OpenPoints } from "./open-points.js";
export declare function boundView(load: () => DatasetFile, today: () => string): () => OpenPoints;
