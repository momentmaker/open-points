import { loadDataset, type Dataset } from "./dataset.js";
import { chartWorld, TEST_AIRPORTS, timeline, writeData } from "./test-fixtures.js";

export const XA = "global/programs/xa-miles";
export const AWARD = "global/award-charts/xa-miles";
export const carrier = (slug: string) => `global/carriers/${slug}`;
export const at = (code: string) => TEST_AIRPORTS.find((a) => a.iata === code)!;

export function datasetWith(mutate: (world: Record<string, any>) => void = () => {}): Dataset {
  const world = chartWorld();
  mutate(world);
  return loadDataset(writeData(world)).dataset;
}

export const setChart = (world: Record<string, any>, state: Record<string, unknown>) => {
  world[AWARD] = timeline("award-chart", AWARD, state);
};
