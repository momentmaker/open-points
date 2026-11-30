import Anthropic from "@anthropic-ai/sdk";
import type { Budget } from "./budget.js";
import { ClaudeCodeExtractor, runClaudeCli } from "./claude-code.js";
import { ClaudeExtractor, type CardExtractor } from "./claude.js";
import { DiskExtractionStore } from "./store.js";

export const VIA = ["session", "api"] as const;
export type Via = (typeof VIA)[number];

export function makeExtractor(via: Via, budget: Budget, storeDir: string): CardExtractor {
  const store = new DiskExtractionStore(storeDir);
  return via === "api" ? new ClaudeExtractor(new Anthropic(), budget, store) : new ClaudeCodeExtractor(runClaudeCli, store);
}
