import type { DatasetFile } from "../dataset-file.js";
import { createOpenPoints, type OpenPoints } from "./open-points.js";

export function boundView(load: () => DatasetFile, today: () => string): () => OpenPoints {
  let base: OpenPoints | undefined;
  let cached: OpenPoints | undefined;
  return () => {
    const date = today();
    base ??= createOpenPoints(load(), { today: () => date });
    if (cached?.asOfDate !== date) cached = base.asOfDate === date ? base : base.asOf(date);
    return cached;
  };
}
