import { existsSync } from "node:fs";
import { formatJson } from "./canonical.js";
import { checkIdentity, checkReferences, checkScope } from "./checks.js";
import { loadDataset, type Entity, type Issue } from "./dataset.js";
import { TIMELINE_KINDS } from "./kinds.js";
import { replay, type Audience, type Timeline } from "./replay.js";
import { createSchemaValidator, type SchemaValidator } from "./schema.js";

const AUDIENCES: Audience[] = ["new", "existing"];

function structuralIssues(entity: Entity, schemas: SchemaValidator): Issue[] {
  const at = (message: string): Issue => ({ file: entity.file, message });
  const fileIssues = schemas.validateFile(entity.kind, entity.json);
  if (fileIssues.length > 0) return fileIssues.map((i) => at(`schema: ${i.path} ${i.message}`));
  if (!TIMELINE_KINDS.has(entity.kind)) return [];

  const issues: Issue[] = [];
  for (const audience of AUDIENCES) {
    const result = replay(entity.json as Timeline, audience);
    issues.push(...result.errors.map((e) => at(`replay (${audience}): event "${e.eventKey}": ${e.message}`)));
    issues.push(
      ...schemas.validateState(entity.kind, result.state).map((i) => at(`state after replay (${audience}): ${i.path} ${i.message}`)),
    );
  }
  return issues;
}

export function validate(dataDir: string): Issue[] {
  if (!existsSync(dataDir)) return [{ file: dataDir, message: "data directory not found" }];
  const { dataset, issues } = loadDataset(dataDir);
  const schemas = createSchemaValidator();
  const sound = new Map<string, Entity>();

  for (const entity of dataset.entities.values()) {
    if (entity.text !== formatJson(entity.json)) {
      issues.push({ file: entity.file, message: "not in canonical format; run `npm run format`" });
    }
    const found = structuralIssues(entity, schemas);
    issues.push(...found);
    if (found.length === 0) sound.set(entity.id, entity);
  }

  const checked = { entities: sound };
  issues.push(...checkIdentity(checked), ...checkReferences(checked), ...checkScope(checked));
  return issues.sort((a, b) => a.file.localeCompare(b.file) || a.message.localeCompare(b.message));
}
