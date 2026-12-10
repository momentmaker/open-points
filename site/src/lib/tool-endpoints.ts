import { AIRPORTS_ID } from "../../../src/kinds.js";
import type { Dataset } from "../../../src/state.js";
import { compareCards } from "../model/compare";
import { pointsIndex, reachIndex } from "../model/points-index";
import { readVerified } from "./status";
import { toRaw } from "./tool-data";

const AWARD_KINDS = new Set(["award-chart", "program", "carrier", "alliance"]);
const RULES_KINDS = new Set(["rule", "card", "issuer"]);

export const TOOL_ENDPOINTS = ["award", "cards", "points", "reach", "rules"] as const;
export type ToolEndpoint = (typeof TOOL_ENDPOINTS)[number];

export function toolEndpointBody(name: ToolEndpoint, dataset: Dataset, today: string): unknown {
  switch (name) {
    case "award":
      return { today, entities: toRaw(dataset, (e) => AWARD_KINDS.has(e.kind) || e.id === AIRPORTS_ID) };
    case "rules":
      return { today, entities: toRaw(dataset, (e) => RULES_KINDS.has(e.kind)) };
    case "points":
      return pointsIndex(dataset, today);
    case "reach":
      return { today, reach: reachIndex(dataset, today) };
    case "cards":
      return { today, cards: compareCards(dataset, today, readVerified(process.env.OP_STATUS_DIR)) };
  }
}

export function toolEndpointResponse(name: ToolEndpoint, dataset: Dataset, today: string): Response {
  return new Response(JSON.stringify(toolEndpointBody(name, dataset, today)), {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}
