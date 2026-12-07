import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Kind } from "./kinds.js";

export const SCHEMA_DIR = join(import.meta.dirname, "..", "schema", "v0");
export const SCHEMA_BASE = "https://cdn.jsdelivr.net/gh/momentmaker/open-points@v0/schema/v0/";

const FILE_SCHEMA: Record<Kind, string> = {
  card: "card.schema.json",
  program: "program.schema.json",
  issuer: "issuer.schema.json",
  transfer: "transfer.schema.json",
  carrier: "carrier.schema.json",
  alliance: "alliance.schema.json",
  rule: "rule.schema.json",
  "transfer-bonus": "transfer-bonus.schema.json",
  categories: "categories.schema.json",
  airports: "airports.schema.json",
  "award-chart": "award-chart.schema.json",
  "hotel-chart": "hotel-chart.schema.json",
};

const STATE_SCHEMA: Partial<Record<Kind, string>> = {
  card: "card.state.schema.json",
  program: "program.state.schema.json",
  issuer: "issuer.state.schema.json",
  transfer: "transfer.state.schema.json",
  carrier: "carrier.state.schema.json",
  alliance: "alliance.state.schema.json",
  rule: "rule.state.schema.json",
  "award-chart": "award-chart.state.schema.json",
  "hotel-chart": "hotel-chart.state.schema.json",
};

export interface SchemaIssue {
  path: string;
  message: string;
}

export type SchemaValidator = ReturnType<typeof createSchemaValidator>;

export function createSchemaValidator() {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  for (const file of readdirSync(SCHEMA_DIR).filter((f) => f.endsWith(".json"))) {
    ajv.addSchema(JSON.parse(readFileSync(join(SCHEMA_DIR, file), "utf-8")));
  }

  const run = (name: string, value: unknown): SchemaIssue[] => {
    const validate = ajv.getSchema(SCHEMA_BASE + name);
    if (!validate) throw new Error(`Schema ${name} not found in ${SCHEMA_DIR}`);
    if (validate(value)) return [];
    return (validate.errors ?? []).map((e) => ({ path: e.instancePath || "/", message: e.message ?? "is invalid" }));
  };

  return {
    validateFile: (kind: Kind, json: unknown): SchemaIssue[] => run(FILE_SCHEMA[kind], json),
    validateState: (kind: Kind, state: unknown): SchemaIssue[] => {
      const name = STATE_SCHEMA[kind];
      if (!name) throw new Error(`${kind} files are records, not timelines, so they have no state schema`);
      return run(name, state);
    },
  };
}
